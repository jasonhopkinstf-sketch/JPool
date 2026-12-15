import * as THREE from 'three';
import { PRESETS } from './dims.js';
import { createWorld } from './world.js';
import { tableGeometry, simulate, strike, paramsFor, cloneBalls } from './physics/engine.js';
import { GAMES, newFrame, judge, summarise, legalTargets, placeAllowed, ballOnText, pointsRemaining, spots, isRed, COLOUR_NAME } from './game/rules.js';
import { planShot, LEVELS } from './game/ai.js';
import { createStroke, createTipDisc, createAimWheel, applyErrors, MAX_PULL } from './stroke.js';
import * as sound from './sound.js';
import SimWorker from './sim.worker.js?worker&inline';

const $ = (id) => document.getElementById(id);
const loading = $('loading');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- settings, kept on this phone ----------
const DEFAULTS = {
  forgiveness: 'club', focusWindow: 1, aimLines: 'object', ballInHand: 'anywhere', cameraHold: 1.5,
  lights: 'on', sound: 'on', haptics: 'on', hand: 'right', fps: 'off', game: 'eight', opp: 'club',
};
const KEY = 'jpool.settings.v1';
let S = { ...DEFAULTS };
try {
  S = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
} catch {
  /* storage can be blocked in an embedded view: the defaults still work */
}
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(S));
  } catch {
    /* not saved, still applied */
  }
};

function buzz(p) {
  if (S.haptics !== 'on' || !navigator.vibrate) return false;
  try {
    return navigator.vibrate(p);
  } catch {
    return false;
  }
}

// ---------- the 3D world ----------
let world;
try {
  world = createWorld($('stage'));
} catch (err) {
  loading.textContent = 'This browser could not start 3D graphics (WebGL).';
  throw err;
}
world.onFirstDraw(() => loading.classList.add('done'));
world.renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  loading.textContent = 'The graphics were interrupted. Reload the page to carry on.';
  loading.classList.remove('done');
});

// ---------- simulation, in a worker where the page allows one ----------
let worker = null;
let workerOk = false;
let seq = 0;
const pending = new Map();
function call(type, payload, timeout = 0) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    let timer = null;
    if (timeout) {
      timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('timeout'));
      }, timeout);
    }
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    worker.postMessage({ id, type, payload });
  });
}
try {
  worker = new SimWorker();
  worker.onmessage = (e) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data.result);
    else p.reject(new Error(e.data.error));
  };
  worker.onerror = () => {
    workerOk = false;
    for (const p of pending.values()) p.reject(new Error('worker failed'));
    pending.clear();
  };
  call('ping', {}, 2000)
    .then(() => (workerOk = true))
    .catch(() => (workerOk = false));
} catch {
  worker = null;
}
function simLocal(balls, geom, P, shot) {
  const bs = cloneBalls(balls);
  strike(bs.find((b) => b.id === 0), shot, P, geom.R);
  return simulate(bs, geom, P, { record: true });
}
async function runSim(balls, shot) {
  if (workerOk) {
    try {
      return await call('sim', { balls, geom: G.geom, P: G.P, shot });
    } catch {
      workerOk = false;
    }
  }
  return simLocal(balls, G.geom, G.P, shot);
}
async function runPlan(ctx) {
  if (workerOk) {
    try {
      return await call('plan', ctx);
    } catch {
      workerOk = false;
    }
  }
  return planShot(ctx);
}

// ---------- game state ----------
const G = {
  kind: 'eight', d: null, geom: null, P: null, fs: null, players: [], frames: [0, 0], phase: 'menu',
  aim: 0, tip: { side: 0, height: 0 }, pull: 0, last: null, token: 0, previewSpeed: 2.5, pots: 0, shots: 0, inGame: false,
};
const isSnooker = () => G.kind === 'snooker' || G.kind === 'practiceSnooker';
const isPractice = () => G.kind === 'practice' || G.kind === 'practiceSnooker';
const rulesOpt = () => ({ ballInHand: isSnooker() ? (S.ballInHand === 'behind' ? 'D' : 'anywhere') : S.ballInHand });
const cueBall = () => G.fs.balls.find((b) => b.id === 0);
const human = () => G.players[G.fs.turn]?.human;

function setupTable(kind) {
  G.kind = kind;
  G.d = PRESETS[GAMES[kind].table];
  G.geom = tableGeometry(G.d);
  G.P = paramsFor(G.d);
  sound.setBallWeight(isSnooker() ? 0.9 : 1.05);
}

function startGame(kind, opp, keepScore = false) {
  G.token++;
  setupTable(kind);
  if (!keepScore) G.frames = [0, 0];
  const breaker = keepScore ? (G.frames[0] + G.frames[1]) % 2 : 0;
  G.fs = newFrame(kind, G.d, { breaker });
  if (isPractice()) G.players = [{ name: 'You', human: true }];
  else if (opp === 'friend') G.players = [{ name: 'Player 1', human: true }, { name: 'Player 2', human: true }];
  else G.players = [{ name: 'You', human: true }, { name: `Computer · ${LEVELS[opp].name}`, human: false, level: opp }];
  G.pots = 0;
  G.shots = 0;
  G.last = null;
  G.inGame = true;
  world.setTable(G.d, G.fs.balls.map((b) => b.id), isSnooker());
  world.setBalls(G.fs.balls);
  $('scorebar').hidden = false;
  $('controls').hidden = false;
  $('p1').hidden = isPractice();
  world.goTo('overview', false);
  nextTurn();
}

// ---------- aiming ----------
function nearestTarget() {
  const c = cueBall();
  const ids = legalTargets(G.fs);
  let best = null;
  let bd = Infinity;
  for (const b of G.fs.balls) {
    if (!b.on || !ids.includes(b.id)) continue;
    const dd = Math.hypot(b.x - c.x, b.y - c.y);
    if (dd < bd) {
      bd = dd;
      best = b;
    }
  }
  return best;
}
function aimAtBall(b) {
  const c = cueBall();
  setAim(Math.atan2(b.y - c.y, b.x - c.x));
}
function setAim(a) {
  G.aim = Math.atan2(Math.sin(a), Math.cos(a));
  const c = cueBall();
  world.setAim(c.x, c.y, G.aim);
  world.placeCue(c.x, c.y, G.aim, G.tip.side, G.tip.height, G.pull || 0);
  world.follow();
  schedulePreview();
}

function ghostFor(cx, cy, a) {
  const R = G.d.ballRadius;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  let best = null;
  let bt = Infinity;
  for (const b of G.fs.balls) {
    if (!b.on || b.id === 0) continue;
    const ox = cx - b.x;
    const oy = cy - b.y;
    const bq = ox * dx + oy * dy;
    const c = ox * ox + oy * oy - 4 * R * R;
    const disc = bq * bq - c;
    if (disc < 0) continue;
    const t = -bq - Math.sqrt(disc);
    if (t > 0 && t < bt) {
      bt = t;
      best = b;
    }
  }
  const L = G.geom.L2 - R;
  const W = G.geom.W2 - R;
  const tx = dx > 0 ? (L - cx) / dx : dx < 0 ? (-L - cx) / dx : Infinity;
  const ty = dy > 0 ? (W - cy) / dy : dy < 0 ? (-W - cy) / dy : Infinity;
  const tc = Math.max(0, Math.min(tx, ty));
  if (best && bt < tc) return { obj: best, t: bt, ghost: [cx + bt * dx, cy + bt * dy] };
  return { obj: null, t: tc, end: [cx + tc * dx, cy + tc * dy] };
}

function ballName(id) {
  if (isSnooker()) return isRed(id) ? 'red' : COLOUR_NAME[id];
  return `${id}`;
}

let previewTimer = null;
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(preview, 70);
}
function preview() {
  if (G.phase !== 'aim' || !human()) {
    world.setMarks(null);
    $('shotline').textContent = '';
    return;
  }
  const c = cueBall();
  const R = G.d.ballRadius;
  const gh = ghostFor(c.x, c.y, G.aim);
  const marks = {};
  let line = '';
  if (gh.obj) {
    const n = [(gh.obj.x - gh.ghost[0]) / (2 * R), (gh.obj.y - gh.ghost[1]) / (2 * R)];
    const dd = [Math.cos(G.aim), Math.sin(G.aim)];
    const cut = (Math.acos(clamp(n[0] * dd[0] + n[1] * dd[1], -1, 1)) * 180) / Math.PI;
    line = cut < 1 ? `Full ball on the ${ballName(gh.obj.id)}` : `${Math.round(cut)}° cut on the ${ballName(gh.obj.id)}`;
    if (!legalTargets(G.fs).includes(gh.obj.id)) line += ' · not a ball you can hit first';
    if (S.aimLines !== 'off') {
      marks.ghost = gh.ghost;
      marks.cueLine = [[c.x, c.y], gh.ghost];
    }
    if (S.aimLines === 'object') {
      marks.objLine = [[gh.obj.x, gh.obj.y], [gh.obj.x + n[0] * 0.4, gh.obj.y + n[1] * 0.4]];
      // the tangent line: where a stun shot sends the cue ball
      const dn = dd[0] * n[0] + dd[1] * n[1];
      const tg = [dd[0] - n[0] * dn, dd[1] - n[1] * dn];
      const tl = Math.hypot(tg[0], tg[1]);
      if (tl > 0.05) marks.cueAfter = [gh.ghost, [gh.ghost[0] + (tg[0] / tl) * 0.3, gh.ghost[1] + (tg[1] / tl) * 0.3]];
    }
  } else {
    line = 'Aiming at the cushion';
    if (S.aimLines !== 'off') marks.cueLine = [[c.x, c.y], gh.end];
  }

  // The tip, and how the cue ball will arrive, from a quick run of the real physics.
  const sd = G.tip.side;
  const ht = G.tip.height;
  const spinWords = [];
  if (ht > 0.15) spinWords.push('top');
  else if (ht < -0.15) spinWords.push(isSnooker() ? 'screw' : 'draw');
  if (Math.abs(sd) > 0.15) spinWords.push(`${sd > 0 ? 'right' : 'left'} side`);
  if (spinWords.length) line += ` · ${spinWords.join(' with ')}`;
  try {
    const bs = cloneBalls(G.fs.balls);
    const cb = bs.find((b) => b.id === 0);
    strike(cb, { angle: G.aim, speed: G.previewSpeed, side: sd, height: ht }, G.P, R);
    let arrive = null;
    const full = S.aimLines === 'full' && gh.obj;
    const objId = gh.obj ? gh.obj.id : null;
    const r = simulate(bs, G.geom, G.P, {
      record: false,
      trace: full ? [0, objId] : undefined,
      traceStride: 0.008,
      maxTime: full ? 3 : 2,
      onContact(A) {
        const v = Math.hypot(A.vx, A.vy);
        if (v > 1e-4) {
          // forward roll compared with natural roll: 1 rolling, 0 stun, below 0 backspin
          const roll = ((A.wy * A.vx - A.wx * A.vy) * R) / (v * v);
          arrive = roll > 0.8 ? 'rolling' : roll > 0.25 ? 'part rolling' : roll > -0.2 ? 'stunned' : isSnooker() ? 'with screw' : 'with draw';
        }
      },
      stopAt(ev) {
        if (!full) return ev.some((e) => e.type === 'ball');
        const cueEvents = ev.filter((e) => e.i === 0 || e.j === 0).length;
        return cueEvents >= 3 || ev.filter((e) => e.i === objId || e.j === objId).length >= 3;
      },
    });
    if (arrive) line += ` · arrives ${arrive}`;
    if (full && r.traces[0]) {
      const tr = r.traces[0];
      const first = r.events.find((e) => e.type === 'ball');
      const tHit = first ? first.t : Infinity;
      marks.cueLine = tr.filter((p) => p[0] <= tHit).map((p) => [p[1], p[2]]);
      if (first) marks.cueLine.push(marks.ghost);
      marks.cueAfter = tr.filter((p) => p[0] >= tHit).map((p) => [p[1], p[2]]);
      if (r.traces[objId]) marks.objLine = r.traces[objId].filter((p) => p[0] >= tHit).map((p) => [p[1], p[2]]);
    }
  } catch {
    /* the preview is a help, never a blocker */
  }
  $('shotline').textContent = line;
  world.setMarks(marks);
}

// ---------- the stroke ----------
const stroke = createStroke({
  pad: $('pad'),
  knob: $('knob'),
  gauge: $('gauge'),
  gaugeRange: $('gRange'),
  gaugeFill: $('gFill'),
  focusRing: $('focusRing'),
  settings: () => S,
  buzz,
  onStart() {
    sound.unlockAudio();
    world.showCue(true);
  },
  onPull(pull, range) {
    G.pull = pull;
    if (range) G.previewSpeed = range * 0.7;
    if (!G.inGame) return;
    const c = cueBall();
    world.placeCue(c.x, c.y, G.aim, G.tip.side, G.tip.height, pull);
  },
  onCancel(msg) {
    G.pull = 0;
    if (!G.inGame) return;
    const c = cueBall();
    world.placeCue(c.x, c.y, G.aim, G.tip.side, G.tip.height, 0);
    if (msg) toast(msg);
  },
  onShot(st) {
    if (G.phase !== 'aim' || !human()) return;
    const { shot, miscue } = applyErrors(st, G.aim, G.tip, S);
    G.previewSpeed = clamp(st.speed, 0.6, 6);
    if (miscue) toast('Miscue', true);
    execShot(shot, { pull: st.pull, focus: st.focus });
  },
});
createTipDisc($('tip'), $('tipDot'), (side, height) => {
  G.tip = { side, height };
  if (!G.inGame || G.phase !== 'aim') return;
  const c = cueBall();
  world.placeCue(c.x, c.y, G.aim, side, height, 0);
  schedulePreview();
});
createAimWheel(
  $('wheel'),
  $('ribs'),
  $('fine'),
  $('nudgeL'),
  $('nudgeR'),
  (deg) => {
    if (G.phase === 'aim' && human()) setAim(G.aim + (deg * Math.PI) / 180);
  },
  buzz,
);

// ---------- taps on the table: aim, and ball in hand ----------
const canvas = world.renderer.domElement;
let tapStart = null;
let placing = null;
$('stage').addEventListener(
  'pointerdown',
  (e) => {
    sound.unlockAudio();
    tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (G.phase === 'aim' && human() && G.fs.ballInHand && world.pickBall(e.clientX, e.clientY, 2.2) === 0) {
      placing = e.pointerId;
      world.controls.enabled = false;
      canvas.setPointerCapture(e.pointerId);
      e.stopPropagation();
    }
  },
  true,
);
canvas.addEventListener('pointermove', (e) => {
  if (placing !== e.pointerId) return;
  const p = world.pickCloth(e.clientX, e.clientY, G.d.ballRadius);
  if (!p) return;
  const ok = placeAllowed(G.fs, G.d, p[0], p[1]);
  if (ok) {
    const c = cueBall();
    c.x = p[0];
    c.y = p[1];
    c.on = true;
    world.setBall(0, c.x, c.y, c.q, true);
    world.placeCue(c.x, c.y, G.aim, G.tip.side, G.tip.height, 0);
    world.touch();
  }
  world.setHandRing(ok ? [cueBall().x, cueBall().y] : p, ok);
});
canvas.addEventListener('pointerup', (e) => {
  if (placing === e.pointerId) {
    placing = null;
    world.controls.enabled = true;
    const c = cueBall();
    world.setHandRing([c.x, c.y], true);
    setAim(G.aim);
    return;
  }
  if (!tapStart) return;
  const moved = Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y);
  const quick = performance.now() - tapStart.t < 350;
  tapStart = null;
  if (moved > 8 || !quick || G.phase !== 'aim' || !human()) return;
  const id = world.pickBall(e.clientX, e.clientY);
  if (id === 0) return;
  if (id != null) {
    aimAtBall(G.fs.balls.find((b) => b.id === id));
    buzz(4);
    return;
  }
  const p = world.pickCloth(e.clientX, e.clientY, G.d.ballRadius);
  if (p) {
    const c = cueBall();
    setAim(Math.atan2(p[1] - c.y, p[0] - c.x));
  }
});

// ---------- turns ----------
function nextTurn() {
  renderScore();
  world.setHandRing(null);
  if (G.fs.ballInHand) ensureCueOnTable();
  const c = cueBall();
  world.setBall(0, c.x, c.y, c.q, true);
  if (human()) humanTurn();
  else computerTurn();
}

function ensureCueOnTable() {
  const c = cueBall();
  if (c.on && placeAllowed(G.fs, G.d, c.x, c.y)) return;
  const L2 = G.d.playLength / 2;
  let base = [-L2 / 2 - 0.12, 0];
  if (G.fs.ballInHand === 'D') {
    const sp = spots('snooker', G.d);
    base = [sp.baulkX - G.d.dRadius * 0.4, -G.d.dRadius * 0.35];
  }
  for (let k = 0; k < 400; k++) {
    const a = k * 2.399;
    const rr = 0.012 * Math.sqrt(k);
    const x = base[0] + Math.cos(a) * rr;
    const y = base[1] + Math.sin(a) * rr;
    if (placeAllowed(G.fs, G.d, x, y)) {
      Object.assign(c, { x, y, on: true, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0 });
      return;
    }
  }
}

function humanTurn() {
  G.phase = 'aim';
  G.pull = 0;
  const t = nearestTarget();
  if (t) aimAtBall(t);
  else setAim(0);
  world.showCue(true);
  stroke.enable(true);
  if (G.fs.ballInHand) {
    const c = cueBall();
    world.setHandRing([c.x, c.y], true);
    const where = { anywhere: 'anywhere', D: 'in the D', kitchen: 'behind the head string' }[G.fs.ballInHand];
    toast(`Ball in hand: drag the cue ball ${where}.`);
  }
  setActions();
}

async function computerTurn() {
  const token = G.token;
  G.phase = 'thinking';
  stroke.enable(false);
  world.setMarks(null);
  $('shotline').textContent = '';
  setActions();
  $('sub').textContent = 'Computer is thinking…';
  world.showCue(false);
  const p = G.players[G.fs.turn];
  const started = performance.now();
  let plan;
  try {
    plan = await runPlan({ fs: G.fs, geom: G.geom, P: G.P, d: G.d, rulesOpt: rulesOpt(), level: p.level, seed: (Math.random() * 1e9) | 0 });
  } catch (err) {
    toast('The computer could not plan a shot.', true);
    console.error(err);
    return;
  }
  if (token !== G.token) return;
  const left = 700 - (performance.now() - started); // a short pause so it does not feel instant
  if (left > 0) await wait(left);
  if (plan.place) {
    const c = cueBall();
    Object.assign(c, { x: plan.place.x, y: plan.place.y, on: true });
    world.setBall(0, c.x, c.y, c.q, true);
  }
  const c = cueBall();
  // Turn the cue onto the line, draw back, pause, strike.
  const a0 = G.aim;
  const da = Math.atan2(Math.sin(plan.shot.angle - a0), Math.cos(plan.shot.angle - a0));
  world.showCue(true);
  await animate(650, (k) => {
    G.aim = a0 + da * k;
    world.placeCue(c.x, c.y, G.aim, plan.shot.side, plan.shot.height, 0.05 * k);
  });
  if (token !== G.token) return;
  const pull = clamp(plan.shot.speed / 9.5, 0.08, 1) * MAX_PULL;
  await animate(550, (k) => world.placeCue(c.x, c.y, plan.shot.angle, plan.shot.side, plan.shot.height, 0.05 + (pull - 0.05) * k));
  await wait(250);
  if (token !== G.token) return;
  G.aim = plan.shot.angle;
  $('sub').textContent = plan.kind === 'safety' ? 'Playing safe' : '';
  execShot(plan.shot, { pull, computer: true, kind: plan.kind });
}

function animate(ms, f) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      f(k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
      if (k >= 1) {
        world.removeTicker(tick);
        world.setAnimating(false);
        resolve();
      }
      return true;
    };
    world.setAnimating(true);
    world.addTicker(tick);
  });
}

// ---------- playing a shot ----------
let userLooked = false;
world.onUserMove(() => {
  if (G.phase === 'playing' || G.phase === 'shooting') userLooked = true;
});

async function execShot(shot, info) {
  const token = G.token;
  G.phase = 'shooting';
  stroke.enable(false);
  world.setMarks(null);
  world.setHandRing(null);
  $('shotline').textContent = '';
  setActions();
  const pre = { ...G.fs, balls: cloneBalls(G.fs.balls) };
  const simP = runSim(pre.balls, shot);
  // The cue goes through: a quick push from the backswing to the ball.
  const c = cueBall();
  const from = info.pull || 0.05;
  const ms = clamp((from / Math.max(0.5, shot.speed)) * 1000 * 0.8, 40, 160);
  await animate(ms, (k) => world.placeCue(c.x, c.y, shot.angle, shot.side, shot.height, from * (1 - k) - 0.012 * k));
  sound.play('cue', shot.speed, panFor(c.x, c.y));
  const r = await simP;
  if (token !== G.token) return;
  const sum = summarise(r.events);
  const { next, res } = judge(pre, sum, r.balls, G.d, rulesOpt());
  G.shots++;
  const potted = sum.potted.filter((id) => id !== 0).length;
  if (potted && !res.foul) G.pots += potted;
  G.last = { pre, r, shot };
  G.phase = 'playing';
  userLooked = false;
  setTimeout(() => world.showCue(false), 380);
  await playback(r, pre.balls.map((b) => b.id));
  if (token !== G.token) return;
  G.fs = next;
  world.setBalls(G.fs.balls);
  afterShot(res);
}

function panFor(x, y) {
  const v = new THREE.Vector3(x, 0.03, -y).project(world.camera);
  return clamp(v.x, -1, 1) * 0.8;
}

function playback(r, ids) {
  return new Promise((resolve) => {
    const frames = r.frames;
    const n = ids.length;
    const dt = r.frameDt;
    const R = G.d.ballRadius;
    const events = r.events.slice().sort((a, b) => a.t - b.t);
    let ev = 0;
    let firstContact = true;
    // when each ball dropped: the first frame where it is off the table
    const offFrame = new Array(n).fill(Infinity);
    for (let j = 0; j < n; j++) {
      if (!frames[0][j * 7 + 6]) {
        offFrame[j] = -1;
        continue;
      }
      for (let i = 1; i < frames.length; i++) {
        if (!frames[i][j * 7 + 6]) {
          offFrame[j] = i;
          break;
        }
      }
    }
    const q = [0, 0, 0, 1];
    const t0 = performance.now();
    const end = r.duration + 0.4;
    world.setAnimating(true);
    const tick = (now) => {
      const t = (now - t0) / 1000;
      const fi = Math.min(t / dt, frames.length - 1);
      const i0 = Math.floor(fi);
      const i1 = Math.min(i0 + 1, frames.length - 1);
      const k = fi - i0;
      const f0 = frames[i0];
      const f1 = frames[i1];
      let speed = 0;
      for (let j = 0; j < n; j++) {
        const o = j * 7;
        if (offFrame[j] === -1) continue;
        if (fi < offFrame[j]) {
          const x = f0[o] + (f1[o] - f0[o]) * k;
          const y = f0[o + 1] + (f1[o + 1] - f0[o + 1]) * k;
          THREE.Quaternion.slerpFlat(q, 0, f0, o + 2, f1, o + 2, k);
          world.setBall(ids[j], x, y, q, true);
          speed += Math.hypot(f1[o] - f0[o], f1[o + 1] - f0[o + 1]) / dt;
        } else {
          // into the pocket: sink and disappear
          const kd = (t - offFrame[j] * dt) / 0.35;
          const f = frames[offFrame[j]];
          world.setBall(ids[j], f[o], f[o + 1], null, false, kd < 1 ? R * 2.4 * kd * kd : 0);
        }
      }
      sound.setRoll(speed);
      while (ev < events.length && events[ev].t <= t) {
        const e = events[ev++];
        const b = r.balls.find((x) => x.id === e.i);
        const pan = b ? panFor(b.x, b.y) : 0;
        if (e.type === 'ball') {
          sound.play('ball', e.speed, pan);
          if (firstContact && (e.i === 0 || e.j === 0)) {
            buzz(7);
            firstContact = false;
          }
        } else if (e.type === 'cushion') sound.play('cushion', e.speed, pan);
        else if (e.type === 'jaw') sound.play('jaw', e.speed, pan);
        else if (e.type === 'pocket') {
          sound.play('pocket', e.speed, pan);
          buzz(5);
        }
      }
      if (t >= end) {
        sound.setRoll(0);
        world.removeTicker(tick);
        world.setAnimating(false);
        resolve();
      }
      return true;
    };
    world.addTicker(tick);
  });
}

async function afterShot(res) {
  const token = G.token;
  renderScore();
  if (res.message) toast(res.message, res.foul);
  if (res.frameOver) {
    G.frames[res.winner]++;
    renderScore();
    await wait(900);
    if (token !== G.token) return;
    showOver(res);
    return;
  }
  const hold = S.cameraHold;
  if (hold < 50 && !userLooked && world.view !== 'stand') {
    await wait(hold * 1000);
    if (token !== G.token) return;
    if (!userLooked && world.view !== 'overview') world.goTo('overview');
  }
  nextTurn();
}

function showOver(res) {
  G.phase = 'over';
  stroke.enable(false);
  const w = G.players[res.winner];
  const vsComputer = G.players.some((p) => !p.human);
  $('overTitle').textContent = vsComputer ? (w.human ? 'You win the frame' : 'The computer wins the frame') : `${w.name} wins the frame`;
  let text = res.message || '';
  if (G.fs.scores) text += ` Final score ${G.fs.scores[0]} to ${G.fs.scores[1]}.`;
  text += ` Frames ${G.frames[0]} to ${G.frames[1]}.`;
  $('overText').textContent = text.trim();
  $('over').hidden = false;
}
$('nextRack').addEventListener('click', () => {
  $('over').hidden = true;
  startGame(G.kind, S.opp, true);
});
$('toMenu').addEventListener('click', () => {
  $('over').hidden = true;
  openMenu();
});

// ---------- practice and replay buttons ----------
function setActions() {
  const box = $('actions');
  box.textContent = '';
  if (G.phase !== 'aim' || !human()) return;
  const add = (label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', fn);
    box.appendChild(b);
  };
  if (G.last) add('Replay', replay);
  if (isPractice()) {
    if (G.last) {
      add('Again', () => {
        const keep = G.aim;
        G.fs = { ...G.last.pre, balls: cloneBalls(G.last.pre.balls) };
        world.setBalls(G.fs.balls);
        nextTurn();
        setAim(keep);
      });
    }
    add('Re-rack', () => startGame(G.kind, S.opp));
  }
}

async function replay() {
  if (G.phase !== 'aim' || !G.last) return;
  const token = G.token;
  G.phase = 'replay';
  stroke.enable(false);
  world.setMarks(null);
  world.setHandRing(null);
  world.showCue(false);
  setActions();
  world.setBalls(G.last.pre.balls);
  await wait(300);
  await playback(G.last.r, G.last.pre.balls.map((b) => b.id));
  await wait(400);
  if (token !== G.token) return;
  world.setBalls(G.fs.balls);
  nextTurn();
}

// ---------- score bar ----------
function renderScore() {
  const fs = G.fs;
  for (let i = 0; i < 2; i++) {
    const el = $(`p${i}`);
    const p = G.players[i];
    if (!p) continue;
    el.querySelector('.pname').textContent = p.name;
    el.classList.toggle('active', fs.turn === i && G.players.length > 1);
    let score = '';
    let info = '';
    if (G.kind === 'snooker') {
      score = fs.scores[i];
      info = `frames ${G.frames[i]} · high break ${Math.max(fs.highBreak[i], fs.turn === i ? fs.breakPts : 0)}`;
    } else if (isPractice()) {
      score = G.pots;
      info = `${G.pots === 1 ? 'pot' : 'pots'} in ${G.shots} ${G.shots === 1 ? 'shot' : 'shots'}`;
    } else {
      score = G.frames[i];
      if (G.kind === 'eight' && fs.groups && fs.groups[i]) {
        const g = fs.groups[i];
        const left = fs.balls.filter((b) => b.on && (g === 'solids' ? b.id >= 1 && b.id <= 7 : b.id >= 9 && b.id <= 15)).length;
        info = `${g} · ${left} left`;
      } else info = 'racks';
    }
    el.querySelector('.pscore').textContent = score;
    el.querySelector('.pinfo').textContent = info;
  }
  $('ballOn').textContent = isPractice() ? GAMES[G.kind].name : ballOnText(fs);
  let sub = '';
  if (G.kind === 'snooker') {
    const rem = pointsRemaining(fs);
    const me = fs.turn;
    const behind = fs.scores[1 - me] - fs.scores[me];
    sub = `Break ${fs.breakPts} · ${rem} left on the table`;
    if (behind > rem) sub += ' · snookers needed';
  } else if (G.players.length > 1) {
    sub = `${G.players[fs.turn].name} to play`;
  }
  $('sub').textContent = sub;
}

// ---------- messages ----------
let toastTimer = null;
function toast(msg, bad = false) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('foul', !!bad);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

// ---------- camera buttons ----------
const viewButtons = [...document.querySelectorAll('[data-view]')];
for (const b of viewButtons) b.addEventListener('click', () => world.goTo(b.dataset.view));
world.onViewChange((name) => {
  for (const b of viewButtons) b.setAttribute('aria-pressed', String(b.dataset.view === name));
});

// ---------- menu and settings ----------
function pick(groupId, attr, value) {
  for (const b of document.querySelectorAll(`#${groupId} [data-${attr}]`)) b.setAttribute('aria-pressed', String(b.dataset[attr] === value));
}
function openMenu() {
  if (G.phase === 'aim') stroke.enable(false);
  $('resumeBtn').hidden = !G.inGame || G.phase === 'over';
  pick('gameChoice', 'game', S.game);
  pick('oppChoice', 'opp', S.opp);
  const practice = S.game.startsWith('practice');
  $('oppChoice').hidden = practice;
  $('oppLabel').hidden = practice;
  $('menu').hidden = false;
}
document.querySelectorAll('#gameChoice [data-game]').forEach((b) =>
  b.addEventListener('click', () => {
    S.game = b.dataset.game;
    save();
    openMenu();
  }),
);
document.querySelectorAll('#oppChoice [data-opp]').forEach((b) =>
  b.addEventListener('click', () => {
    S.opp = b.dataset.opp;
    save();
    pick('oppChoice', 'opp', S.opp);
  }),
);
$('startBtn').addEventListener('click', () => {
  sound.unlockAudio();
  $('menu').hidden = true;
  startGame(S.game, S.opp);
});
$('resumeBtn').addEventListener('click', () => {
  $('menu').hidden = true;
  if (G.phase === 'aim' && human()) stroke.enable(true);
});
$('menuBtn').addEventListener('click', openMenu);
$('settingsBtn').addEventListener('click', () => {
  renderSettings();
  $('settings').hidden = false;
});
$('settingsDone').addEventListener('click', () => ($('settings').hidden = true));
$('helpBtn').addEventListener('click', () => ($('help').hidden = false));
$('helpDone').addEventListener('click', () => ($('help').hidden = true));

function renderSettings() {
  for (const g of document.querySelectorAll('[data-set]')) {
    const key = g.dataset.set;
    for (const b of g.querySelectorAll('[data-v]')) b.setAttribute('aria-pressed', String(String(S[key]) === b.dataset.v));
  }
}
for (const g of document.querySelectorAll('[data-set]')) {
  const key = g.dataset.set;
  for (const b of g.querySelectorAll('[data-v]')) {
    b.addEventListener('click', () => {
      const v = b.dataset.v;
      S[key] = typeof DEFAULTS[key] === 'number' ? Number(v) : v;
      save();
      applySettings();
      renderSettings();
    });
  }
}
$('hapticTest').addEventListener('click', () => {
  const was = S.haptics;
  S.haptics = 'on';
  const ok = buzz([40, 80, 40, 80, 120]);
  S.haptics = was;
  $('hapticStatus').textContent = ok
    ? 'Sent three pulses. If you felt nothing, this view blocks vibration; it works when the game runs on its own page.'
    : 'Vibration is blocked in this view. It works when the game runs on its own page.';
});

function applySettings() {
  world.setLights(S.lights === 'on');
  sound.setSoundEnabled(S.sound === 'on');
  document.body.classList.toggle('lefty', S.hand === 'left');
  $('fps').hidden = S.fps !== 'on';
  world.setFpsMeter(S.fps === 'on' ? $('fps') : null);
  if (G.inGame) schedulePreview();
}

// ---------- start: a racked table behind the menu ----------
applySettings();
setupTable(GAMES[S.game] ? S.game : 'eight');
G.fs = newFrame(G.kind, G.d, {});
world.setTable(G.d, G.fs.balls.map((b) => b.id), isSnooker());
world.setBalls(G.fs.balls);
world.showCue(false);
world.goTo('overview', false);
openMenu();
window.jpool = { G, S, world }; // for checks from the browser console
