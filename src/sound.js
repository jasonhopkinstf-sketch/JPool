// Table sounds, synthesised with Web Audio so the game ships no sample files yet.
// Each call varies pitch and level a little so no two hits sound the same. The spec's
// recorded samples can replace these later: the calls stay the same.

let ctx = null;
let master = null;
let enabled = true;
let noiseBuf = null;
let heavy = 1; // American balls are bigger and sound heavier

export function setSoundEnabled(on) {
  enabled = on;
}
export function setBallWeight(k) {
  heavy = k;
}

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    master.connect(comp).connect(ctx.destination);
    // A short, dark room echo so hits sound like they are in a room, not in the ear.
    try {
      const len = Math.floor(ctx.sampleRate * 0.35);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      }
      const room = ctx.createConvolver();
      room.buffer = ir;
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 2500;
      const wet = ctx.createGain();
      wet.gain.value = 0.18;
      master.connect(room).connect(tone).connect(wet).connect(comp);
    } catch {
      /* no convolver: dry sound only */
    }
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

function out(pan, when) {
  const g = ctx.createGain();
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (p) {
    p.pan.setValueAtTime(Math.max(-1, Math.min(1, pan || 0)), when);
    g.connect(p).connect(master);
  } else g.connect(master);
  return g;
}

function ping(freq, decay, level, pan, when, type = 'sine') {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, when);
  const g = out(pan, when);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(level, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
  o.connect(g);
  o.start(when);
  o.stop(when + decay + 0.02);
}

function noise(filterType, freq, q, decay, level, pan, when) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter();
  f.type = filterType;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = out(pan, when);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(level, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
  s.connect(f).connect(g);
  s.start(when, Math.random() * 0.3);
  s.stop(when + decay + 0.02);
}

const vary = (k = 0.06) => 1 + (Math.random() * 2 - 1) * k;
const lvl = (speed, full) => Math.min(1, Math.max(0.02, speed / full));

// A pitched tone that drops as it fades, so a hit thuds instead of ringing like a bell.
function knock(f0, f1, decay, level, pan, when) {
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(f0, when);
  o.frequency.exponentialRampToValueAtTime(f1, when + decay);
  const g = out(pan, when);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(level, when + 0.001);
  g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
  o.connect(g);
  o.start(when);
  o.stop(when + decay + 0.02);
}

// Real hits are short knocks with no sustained tone: a broadband crack of a few
// milliseconds, a woody body in the low mids, and a low thump underneath. The low mids
// carry the weight on a phone speaker, which plays little real bass.
export function play(kind, speed = 1, pan = 0, delay = 0) {
  if (!enabled || !ctx) return;
  const when = ctx.currentTime + delay;
  const v = lvl(speed, kind === 'cue' ? 7 : 5);
  switch (kind) {
    case 'cue': // leather tip on the ball: a dull tock
      noise('bandpass', 1400 * vary(), 0.9, 0.014, 0.45 * v + 0.06, pan, when);
      knock(520 * vary(), 300, 0.04, 0.3 * v + 0.05, pan, when);
      break;
    case 'ball': // ball on ball: a crack, harder hits brighter
      noise('bandpass', (1700 + 900 * v) / heavy * vary(0.1), 0.7, 0.007 + 0.004 * v, 0.9 * v + 0.03, pan, when);
      noise('highpass', 3500, 0.5, 0.003, 0.35 * v, pan, when);
      knock((820 / heavy) * vary(0.08), 520 / heavy, 0.03, 0.4 * v + 0.02, pan, when);
      knock(210 * vary(0.1), 140, 0.05, 0.25 * v, pan, when);
      break;
    case 'cushion': // ball into rubber: a soft dull thud
      knock(170 * vary(0.1), 90, 0.08, 0.5 * v + 0.02, pan, when);
      noise('lowpass', 600, 0.7, 0.05, 0.3 * v, pan, when);
      break;
    case 'jaw': // rattle in the jaws: a few quick knocks
      for (let i = 0; i < 3; i++) {
        const t = when + i * (0.028 + Math.random() * 0.02);
        knock(380 * vary(0.15), 220, 0.04, (0.45 * v + 0.05) / (i + 1), pan, t);
        noise('bandpass', 1100 * vary(0.2), 0.8, 0.012, (0.4 * v) / (i + 1), pan, t);
      }
      break;
    case 'pocket': { // a solid ball hitting the leather at the back of the pocket: a slap and a thump, then the roll away
      const k = Math.max(0.35, v);
      noise('bandpass', 1300 * vary(), 0.8, 0.012, 0.6 * k, pan, when);
      noise('highpass', 2800, 0.5, 0.004, 0.3 * k, pan, when);
      knock(130 * vary(), 60, 0.16, 0.75 * k, pan, when);
      noise('lowpass', 450, 0.7, 0.1, 0.4 * k, pan, when);
      knock(300 * vary(), 170, 0.05, 0.25 * k, pan, when + 0.11);
      noise('bandpass', 260, 2, 0.6, 0.08, pan, when + 0.15);
      break;
    }
    case 'click': // UI tick
      ping(1400, 0.02, 0.12, 0, when, 'square');
      break;
  }
}

// A soft roll on the cloth while balls are moving, scaled by total speed.
let rollSrc = null;
let rollGain = null;
export function setRoll(level) {
  if (!enabled || !ctx) return;
  if (!rollSrc) {
    rollSrc = ctx.createBufferSource();
    rollSrc.buffer = noiseBuf;
    rollSrc.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 320;
    rollGain = ctx.createGain();
    rollGain.gain.value = 0;
    rollSrc.connect(f).connect(rollGain).connect(master);
    rollSrc.start();
  }
  rollGain.gain.setTargetAtTime(Math.min(0.12, level * 0.04), ctx.currentTime, 0.05);
}
