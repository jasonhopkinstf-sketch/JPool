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

export function play(kind, speed = 1, pan = 0, delay = 0) {
  if (!enabled || !ctx) return;
  const when = ctx.currentTime + delay;
  const v = lvl(speed, kind === 'cue' ? 7 : 5);
  switch (kind) {
    case 'cue': // tip on ball: short woody click
      ping(1800 * vary(), 0.025, 0.35 * v + 0.05, pan, when, 'triangle');
      noise('bandpass', 2600 * vary(), 1.2, 0.03, 0.4 * v + 0.05, pan, when);
      ping(420 * vary(), 0.05, 0.15 * v, pan, when);
      break;
    case 'ball': // ball on ball: bright clack, deeper for the bigger American balls
      ping((3100 / heavy) * vary(0.08), 0.045 + 0.02 * v, 0.55 * v + 0.02, pan, when);
      ping((5300 / heavy) * vary(0.08), 0.02, 0.25 * v, pan, when);
      noise('highpass', 2500, 0.7, 0.025, 0.35 * v, pan, when);
      break;
    case 'cushion':
      ping(140 * vary(0.1), 0.09, 0.5 * v + 0.02, pan, when);
      noise('lowpass', 500, 0.8, 0.07, 0.35 * v, pan, when);
      break;
    case 'jaw': // rattle in the jaws: a few quick knocks
      for (let i = 0; i < 3; i++) {
        const t = when + i * (0.028 + Math.random() * 0.02);
        ping(220 * vary(0.2), 0.05, (0.4 * v + 0.05) / (i + 1), pan, t);
        noise('bandpass', 900 * vary(0.2), 1, 0.04, (0.3 * v) / (i + 1), pan, t);
      }
      break;
    case 'pocket': // clean drop: a solid thump, then the roll along the return
      ping(95 * vary(), 0.18, 0.6, pan, when);
      noise('lowpass', 380, 0.7, 0.16, 0.45, pan, when);
      ping(160 * vary(), 0.08, 0.25, pan, when + 0.09);
      noise('bandpass', 260, 2, 0.6, 0.08, pan, when + 0.15);
      break;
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
