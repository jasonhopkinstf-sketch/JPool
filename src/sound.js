// Table sounds. Cue strikes and ball-on-ball clicks come from Jason's own recording of real
// hits (src/sounds, cut from one phone recording on Dec 16, 2026), and the cushion sound
// from his second recording that day, of a ball hitting the rail (rail1.wav). The pocket
// sound comes from his two recordings of a single shot going into a pocket (pocket1.wav,
// pocket2.wav). Each of those holds the cue strike, then cue ball on object ball, then the
// pocket, so the strike and the click are cut out as extra takes too (cue4-5, ball6-7).
// The jaw rattle and cloth roll are still synthesised with Web Audio. Until the clips have
// loaded, or if they cannot be decoded, the synthesised versions play instead.
import cue1 from './sounds/cue1.wav?inline';
import cue2 from './sounds/cue2.wav?inline';
import cue3 from './sounds/cue3.wav?inline';
import cue4 from './sounds/cue4.wav?inline';
import cue5 from './sounds/cue5.wav?inline';
import ball1 from './sounds/ball1.wav?inline';
import ball2 from './sounds/ball2.wav?inline';
import ball3 from './sounds/ball3.wav?inline';
import ball4 from './sounds/ball4.wav?inline';
import ball5 from './sounds/ball5.wav?inline';
import ball6 from './sounds/ball6.wav?inline';
import ball7 from './sounds/ball7.wav?inline';
import rail1 from './sounds/rail1.wav?inline';
import pocket1 from './sounds/pocket1.wav?inline';
import pocket2 from './sounds/pocket2.wav?inline';

const SAMPLE_URLS = {
  cue: [cue1, cue2, cue3, cue4, cue5],
  ball: [ball1, ball2, ball3, ball4, ball5, ball6, ball7],
  cushion: [rail1],
  pocket: [pocket1, pocket2],
};
const samples = { cue: [], ball: [], cushion: [], pocket: [] };
let loading = false;
function loadSamples() {
  if (loading || !ctx) return;
  loading = true;
  for (const [kind, urls] of Object.entries(SAMPLE_URLS)) {
    for (const url of urls) {
      fetch(url)
        .then((r) => r.arrayBuffer())
        .then((b) => ctx.decodeAudioData(b))
        .then((buf) => samples[kind].push(buf))
        .catch(() => {
          /* this clip stays synthesised */
        });
    }
  }
}
let lastPick = {};
// Plays one of the recorded clips: a different take from last time, pitch varied a few
// per cent, louder and brighter for harder hits. Returns false when none is loaded.
function playSample(kind, v, pan, when, rate = 1) {
  const list = samples[kind];
  if (!list || !list.length) return false;
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && i === lastPick[kind]) i = (i + 1) % list.length;
  lastPick[kind] = i;
  const src = ctx.createBufferSource();
  src.buffer = list[i];
  src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * 0.04);
  // Soft hits are duller as well as quieter.
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 1800 + 18000 * Math.pow(v, 0.7);
  f.Q.value = 0.5;
  const g = out(pan, when);
  g.gain.value = Math.pow(v, 0.8) * 0.95;
  src.connect(f).connect(g);
  src.start(when);
  return true;
}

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
  loadSamples();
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
      if (playSample('cue', Math.max(0.04, v), pan, when, 1)) break;
      noise('bandpass', 1400 * vary(), 0.9, 0.014, 0.45 * v + 0.06, pan, when);
      knock(520 * vary(), 300, 0.04, 0.3 * v + 0.05, pan, when);
      break;
    case 'ball': // ball on ball: a crack, harder hits brighter
      if (playSample('ball', Math.max(0.04, v), pan, when, 1 / heavy)) break;
      noise('bandpass', (1700 + 900 * v) / heavy * vary(0.1), 0.7, 0.007 + 0.004 * v, 0.9 * v + 0.03, pan, when);
      noise('highpass', 3500, 0.5, 0.003, 0.35 * v, pan, when);
      knock((820 / heavy) * vary(0.08), 520 / heavy, 0.03, 0.4 * v + 0.02, pan, when);
      knock(210 * vary(0.1), 140, 0.05, 0.25 * v, pan, when);
      break;
    case 'cushion': // ball into rubber: a soft dull thud
      if (playSample('cushion', Math.max(0.04, v), pan, when, 1)) break;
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
      // Only a firm pot cracks into the back of the pocket: the level rises steeply with the
      // ball's speed at the pocket, so a ball rolled in is quiet and dull.
      const k = Math.max(0.06, Math.pow(Math.min(1, speed / 3), 1.4));
      if (playSample('pocket', k, pan, when, 1)) break;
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
