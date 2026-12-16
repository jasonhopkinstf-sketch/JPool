import * as THREE from 'three';
import { PRESETS } from './dims.js';
import { createWorld } from './world.js';
import { tableGeometry, simulate, strike, paramsFor, cloneBalls } from './physics/engine.js';
import { practiceFrame, layoutsFor } from './game/layouts.js';
import { autoShot, firstOnLine, cleanPace } from './game/auto.js';
import { planRun } from './game/run.js';
import { GAMES, newFrame, judge, summarise, legalTargets, placeAllowed, ballOnText, pointsRemaining, spots, isRed, COLOUR_NAME } from './game/rules.js';
import { planShot, LEVELS, potCandidates } from './game/ai.js';
import { potAim, positionSearch, describeShot } from './game/position.js';
import { createStroke, createTipDisc, createAimWheel, applyErrors, MAX_PULL } from './stroke.js';
import * as sound from './sound.js';
import { createShotMode, assistPower } from './shotmode.js';
import { createFeel, onBack, leaveApp } from './haptics.js';
import SimWorker from './sim.worker.js?worker&inline';
import { version as VERSION } from '../package.json';
import { checkForUpdate } from './update.js';

const $ = (id) => document.getElementById(id);
const loading = $('loading');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- settings, kept on this phone ----------
const DEFAULTS = {
  forgiveness: 'club', focusWindow: 1, aimLines: 'object', ballInHand: 'anywhere', cameraHold: 1.5,
  lights: 'on', sound: 'on', haptics: 'on', padSide: 'left', aimSide: 'right', fps: 'off', game: 'eight', opp: 'club',
  poolLayout: 'spread', snookerLayout: 'spread',
  // Training wheels, all on to start: the down-the-cue stroke, power help toward a clean
  // pace, a steadier aim, and the target marks (power band and the closing ring).
  strokeMode: 'cue', aidPower: 'on', aidAim: 'on', aidMarks: 'on',
  // Tapping a ball picks its best pocket and lines up a clean pot ('pot'), or just aims at it.
  tapBall: 'pot',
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

const feel = createFeel(() => S.haptics === 'on');
function buzz(p) {
  if (S.haptics !== 'on' || !navigator.vibrate) return false;
  try {
    return navigator.vibrate(p);
  } catch {
    return false;
  }
}

// ---------- the first-time hint on the stroke pad ----------
let hinted = false;
try {
  hinted = localStorage.getItem('jpool.strokeHint') === 'done';
} catch {
  /* no storage: show the hint each visit */
}
function showHint() {
  if (!hinted) $('padHint').hidden = false;
}
function hideHint() {
  $('padHint').hidden = true;
  if (hinted) return;
  hinted = true;
  try {
    localStorage.setItem('jpool.strokeHint', 'done');
  } catch {
    /* fine */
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
      return await call('sim', { balls, geom: G.geom, P: G.P, shot }, 6000);
    } catch {
      workerOk = false;
    }
  }
  return simLocal(balls, G.geom, G.P, shot);
}
async function runPosition(ctx) {
  if (workerOk) {
    try {
      return await call('position', ctx, 20000);
    } catch {
      workerOk = false;
    }
  }
  await wait(30); // let the screen show the "working" line first
  return positionSearch(ctx);
}
async function runAuto(ctx) {
  if (workerOk) {
    try {
      return await call('auto', ctx, 30000);
    } catch {
      workerOk = false;
    }
  }
  await wait(30);
  return autoShot(ctx);
}
async function runRoute(ctx) {
  if (workerOk) {
    try {
      return await call('run', ctx, 30000);
    } catch {
      workerOk = false;
    }
  }
  await wait(30);
  return planRun(ctx);
}
async function runPlan(ctx) {
  if (workerOk) {
    try {
      return await call('plan', ctx, 30000);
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
  exitShot(false);
  setupTable(kind);
  if (!keepScore) G.frames = [0, 0];
  const breaker = keepScore ? (G.frames[0] + G.frames[1]) % 2 : 0;
  G.fs = isPractice() ? practiceFrame(kind, currentLayout(), G.d) : newFrame(kind, G.d, { breaker });
  G.layoutsOpen = false;
  if (isPractice()) G.players = [{ name: 'You', human: true }];
  else if (opp === 'friend') G.players = [{ name: 'Player 1', human: true }, { name: 'Player 2', human: true }];
  else G.players = [{ name: 'You', human: true }, { name: `Computer · ${LEVELS[opp].name}`, human: false, level: opp }];
  G.pots = 0;
  G.shots = 0;
  G.last = null;
  G.undoPt = null;
  G.undone = false;
  G.power = false;
  G.powerSet = false;
  hideStrokeCard();
  G.pos = null;
  G.lastMark = null;
  G.inGame = true;
  world.setTable(G.d, G.fs.balls.map((b) => b.id), isSnooker());
  world.setBalls(G.fs.balls);
  $('scorebar').hidden = false;
  $('controls').hidden = false;
  $('p1').hidden = isPractice();
  world.goTo('overview', false);
  nextTurn();
  if (isPractice()) {
    const tip = layoutsFor(kind).find((l) => l.id === G.fs.layout)?.tip;
    if (tip) toast(`${tip} Drag the white to place it.`);
  }
}

// ---------- practice layouts ----------
const layoutKey = () => (G.kind === 'practiceSnooker' ? 'snookerLayout' : 'poolLayout');
function currentLayout() {
  const list = layoutsFor(G.kind);
  return list.some((l) => l.id === S[layoutKey()]) ? S[layoutKey()] : list[0].id;
}
function chooseLayout(id) {
  S[layoutKey()] = id;
  save();
  startGame(G.kind, S.opp);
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
  if (previewTimer) return;
  previewTimer = setTimeout(() => {
    previewTimer = null;
    preview();
  }, 120);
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
  G.contact = gh.obj
    ? (() => {
        const ux = gh.ghost[0] - gh.obj.x;
        const uy = gh.ghost[1] - gh.obj.y;
        const n = Math.hypot(ux, uy) || 1;
        return [gh.obj.x + (ux / n) * R * 1.02, gh.obj.y + (uy / n) * R * 1.02];
      })()
    : null;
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
    const pred = predict(gh.obj ? gh.obj.id : null, sd, ht);
    if (pred.arrive) line += ` · arrives ${pred.arrive}`;
    if (S.aimLines === 'object' || S.aimLines === 'full') {
      if (pred.cueBefore.length > 1) marks.cueLine = pred.cueBefore;
      if (pred.cueAfter.length > 1) marks.cueAfter = pred.cueAfter;
      if (pred.objPath.length > 1) marks.objLine = pred.objPath;
      if (pred.land) {
        marks.land = pred.land;
        marks.landBad = pred.inOff || pred.blocked;
      }
      if (pred.inOff) line += ' · white goes in-off';
      else if (pred.blocked) line += ' · white runs into another ball';
      if (pred.objPotted) line += ` · ${ballName(gh.obj.id)} goes in`;
    }
  } catch (err) {
    console.warn(err); /* the preview is a help, never a blocker */
  }
  $('shotline').textContent = line;
  world.setMarks(marks);
}

// Where the cue ball (and the first ball it meets) will go, with the current spin and
// power, played out with only those two balls on the table. Paths stop where they would
// run into another ball, since after that any prediction is off.
function predict(objId, side, height) {
  const R = G.d.ballRadius;
  const all = cloneBalls(G.fs.balls);
  const two = all.filter((b) => b.id === 0 || (objId != null && b.id === objId));
  const others = all.filter((b) => b.on && b.id !== 0 && b.id !== objId);
  const cb = two.find((b) => b.id === 0);
  const start = [cb.x, cb.y];
  strike(cb, { angle: G.aim, speed: G.previewSpeed, side, height }, G.P, R);
  let arrive = null;
  const ids = objId != null ? [0, objId] : [0];
  const r = simulate(two, G.geom, G.P, {
    record: false,
    trace: ids,
    traceStride: 0.012,
    maxTime: 14,
    onContact(A) {
      const v = Math.hypot(A.vx, A.vy);
      if (v > 1e-4) {
        // forward roll compared with natural roll: 1 rolling, 0 stun, below 0 backspin
        const roll = ((A.wy * A.vx - A.wx * A.vy) * R) / (v * v);
        arrive = roll > 0.8 ? 'rolling' : roll > 0.25 ? 'part rolling' : roll > -0.2 ? 'stunned' : isSnooker() ? 'with screw' : 'with draw';
      }
    },
  });
  const end = (id) => r.balls.find((b) => b.id === id);
  // A path with its end point, cut where it first comes within two radii of another ball.
  const path = (id) => {
    const tr = (r.traces[id] || []).map((p) => [p[0], p[1], p[2]]);
    const b = end(id);
    if (b) tr.push([r.duration, b.x, b.y]);
    for (let i = 0; i < tr.length; i++) {
      for (const o of others) {
        if (Math.hypot(tr[i][1] - o.x, tr[i][2] - o.y) < 2 * R) return { pts: tr.slice(0, i + 1), blocked: true, at: [tr[i][1], tr[i][2]] };
      }
    }
    return { pts: tr, blocked: false };
  };
  const first = r.events.find((e) => e.type === 'ball');
  const tHit = first ? first.t : Infinity;
  const cue = path(0);
  const cueBefore = [start, ...cue.pts.filter((p) => p[0] < tHit).map((p) => [p[1], p[2]])];
  const cueAfter = cue.pts.filter((p) => p[0] >= tHit).map((p) => [p[1], p[2]]);
  if (first && cueBefore.length) {
    const g = cue.pts.find((p) => p[0] >= tHit);
    if (g) cueBefore.push([g[1], g[2]]);
  }
  const cueEnd = end(0);
  const inOff = r.events.some((e) => e.type === 'pocket' && e.i === 0);
  let land = cue.blocked ? cue.at : cueEnd ? [cueEnd.x, cueEnd.y] : null;
  if (inOff) {
    const pe = r.events.find((e) => e.type === 'pocket' && e.i === 0);
    const pk = G.geom.pockets[pe.pocket];
    land = pk ? [pk.x, pk.y] : land;
  }
  let objPath = [];
  let objPotted = false;
  if (objId != null) {
    const op = path(objId);
    objPath = op.pts.filter((p) => p[0] >= tHit).map((p) => [p[1], p[2]]);
    const ob = G.fs.balls.find((b) => b.id === objId);
    if (objPath.length) objPath.unshift([ob.x, ob.y]);
    objPotted = !op.blocked && r.events.some((e) => e.type === 'pocket' && e.i === objId);
  }
  return { arrive, cueBefore, cueAfter, objPath, land, inOff, blocked: cue.blocked, objPotted };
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
    if (range && Math.abs(range * 0.7 - G.previewSpeed) > 0.06) {
      G.previewSpeed = range * 0.7;
      schedulePreview();
    }
    if (!G.inGame) return;
    const c = cueBall();
    world.placeCue(c.x, c.y, G.aim, G.tip.side, G.tip.height, pull);
  },
  onHold(k, focus, lost) {
    if (k == null || !G.inGame || G.phase !== 'aim' || !human() || !G.contact) {
      world.setFocusAim(null);
      return;
    }
    world.setFocusAim(G.contact, k, lost ? 'lost' : focus ? 'focus' : '');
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
    hideHint();
    const helped = helpStroke(st);
    const { shot, miscue } = applyErrors(helped, G.aim, G.tip, errCfg());
    G.previewSpeed = clamp(helped.speed, 0.6, 6);
    if (miscue) toast('Miscue', true);
    execShot(shot, { pull: st.pull, focus: st.focus });
  },
});

// ---------- training aids ----------
// Aim help plays as Learner forgiveness and halves the sideways push of a crooked stroke.
const errCfg = () => (S.aidAim === 'on' ? { ...S, forgiveness: 'learner' } : S);
function helpStroke(st) {
  let out = { ...st };
  if (S.aidAim === 'on') out.drift = (st.drift || 0) * 0.5;
  if (S.aidPower === 'on' && !st.power) {
    const t = targetPace();
    if (t) out.speed = assistPower(st.speed, t).speed;
  }
  return out;
}

// The pace to aim for on this shot: Position play's pace if one is set, otherwise a clean
// pot pace for the ball on the line of aim into the pocket that line points at.
function targetPace() {
  if (!G.inGame || !G.fs) return null;
  if (G.pos && G.pos.target) return G.previewSpeed;
  if (G.pos && G.pos.autoSpeed && G.pos.objId != null) return G.pos.autoSpeed;
  const planned = onPlan();
  if (planned) return planned.shot.speed;
  const c = cueBall();
  if (!c) return null;
  const id = firstOnLine(G.fs.balls, G.d.ballRadius, G.aim);
  if (id == null) return null;
  let best = null;
  for (const k of potCandidates(G.fs.balls, [id], G.geom, c.x, c.y)) {
    const da = Math.abs(Math.atan2(Math.sin(k.angle - G.aim), Math.cos(k.angle - G.aim)));
    if (da < (4 * Math.PI) / 180 && (!best || da < best.da)) best = { da, k };
  }
  return best ? cleanPace(best.k) : null;
}

// ---------- shot mode: down the cue, the screen as the cue arm ----------
let shotView = null;
const shotMode = createShotMode({
  el: $('shotMode'),
  meter: $('shotMeter'),
  hint: $('shotHint'),
  skip: $('shotSkip'),
  feel,
  settings: () => S,
  // Power mode: the cue moves this many times faster than the hand
  power: () => (G.power ? POWER : 1),
  blocked: () => !!(glance.dir || glance.a),
  // the strike line sits where the shot view shows the back of the white
  lineAt() {
    const c = cueBall();
    if (!c || !world.screenIn) return null;
    const R = G.d.ballRadius;
    return world.screenIn('shot', c.x - Math.cos(G.aim) * R, c.y - Math.sin(G.aim) * R, R).y;
  },
  onCue(u) {
    if (!G.inGame) return;
    const c = cueBall();
    world.placeCue(c.x, c.y, G.aim, G.tip.side, G.tip.height, u);
  },
  onSteady(k, state) {
    if (S.aidMarks !== 'on' || !G.contact) {
      world.setFocusAim(null);
      return;
    }
    world.setFocusAim(G.contact, k, state);
  },
  onStrike(st) {
    if (G.phase !== 'aim' || !human()) return;
    const c = cueBall();
    // the tip meets the ball now: the cue's sound comes with the haptic tick
    sound.play('cue', st.speed, 0);
    const helped = helpStroke(st);
    const { shot, miscue } = applyErrors(helped, G.aim, G.tip, errCfg());
    G.previewSpeed = clamp(helped.speed, 0.6, 6);
    world.setFocusAim(null);
    exitShot(false);
    showStrokeCard(st);
    if (miscue) toast('Miscue', true);
    else toast(strokeNote(st));
    execShot(shot, { pull: st.pull, focus: st.focus, struck: true, cx: c.x, cy: c.y });
  },
});

// One line on how the stroke went, so the feel in the hand has words to go with it.
function strokeNote(st) {
  if (st.good) return 'Smooth stroke: paused, straight and through the ball';
  const miss = [];
  if (!st.paused) miss.push('no pause at the back');
  if (!st.straight) miss.push('the push drifted sideways');
  if (!st.through) miss.push('slowing down into the ball');
  return `Stroke: ${miss.join(', ')}`;
}

// ---------- the last stroke's speed, as a graph ----------
// After a stroke from the shot view: cue speed from the back of the final push to the ball,
// with the fastest point and the speed at the ball marked, and how much it fell away.
function strokeSummary(st) {
  const tr = (st.trace || []).filter((p) => p.t >= (st.backAt || -400));
  if (tr.length < 2) return null;
  const at = tr[tr.length - 1].v;
  let top = tr[0];
  for (const p of tr) if (p.v > top.v) top = p;
  const drop = top.v > 0.05 ? Math.max(0, (top.v - at) / top.v) : 0;
  return { tr, at, top, drop };
}
function showStrokeCard(st) {
  const m = strokeSummary(st);
  if (!m) return;
  const pct = Math.round(m.drop * 100);
  const msBefore = Math.round(-m.top.t);
  $('strokeText').textContent =
    pct >= 5
      ? `Fastest ${m.top.v.toFixed(1)} m/s, ${msBefore} ms before the ball. At the ball ${m.at.toFixed(1)} m/s: ${pct}% slower.`
      : `Still speeding up at the ball: ${m.at.toFixed(1)} m/s.${st.power ? ' Power mode.' : ''}`;
  $('strokeCard').hidden = false;
  drawStrokeCard(m);
}
function hideStrokeCard() {
  $('strokeCard').hidden = true;
}
$('strokeCard').addEventListener('click', hideStrokeCard);
function drawStrokeCard(m) {
  const cv = $('strokeCanvas');
  const w = cv.clientWidth || 240;
  const h = cv.clientHeight || 84;
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  const g = cv.getContext && cv.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const t0 = m.tr[0].t;
  const span = Math.max(60, -t0);
  const top = Math.max(0.5, m.top.v * 1.15);
  const xOf = (t) => 6 + ((t - t0) / span) * (w - 12);
  const yOf = (v) => h - 6 - (Math.max(0, v) / top) * (h - 14);
  // the ball, at the right
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.setLineDash([3, 3]);
  g.beginPath();
  g.moveTo(xOf(0), 2);
  g.lineTo(xOf(0), h);
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = '#7fe0a8';
  g.lineWidth = 2;
  g.beginPath();
  m.tr.forEach((p, i) => (i ? g.lineTo(xOf(p.t), yOf(p.v)) : g.moveTo(xOf(p.t), yOf(p.v))));
  g.stroke();
  // the fastest point and the speed at the ball
  const dot = (t, v, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(xOf(t), yOf(v), 4, 0, Math.PI * 2);
    g.fill();
  };
  if (m.drop >= 0.05) {
    g.strokeStyle = 'rgba(232,100,60,0.8)';
    g.beginPath();
    g.moveTo(xOf(m.top.t), yOf(m.top.v));
    g.lineTo(xOf(0), yOf(m.top.v));
    g.lineTo(xOf(0), yOf(m.at));
    g.stroke();
    dot(m.top.t, m.top.v, '#ffd666');
  }
  dot(0, m.at, m.drop >= 0.05 ? '#e8643c' : '#7fe0a8');
}

function enterShot() {
  if (G.phase !== 'aim' || !human() || shotMode.active) return;
  sound.unlockAudio();
  hideHint();
  shotView = world.view;
  placeToggle(); // measured while Cue up is still on screen
  document.body.classList.add('in-shot');
  // the break wants a hard hit, so power mode comes on for it
  if (!G.powerSet) {
    G.power = !!(G.fs && G.fs.isBreak);
    if (G.power) toast('Power mode is on for the break. Tap Power to turn it off.');
  }
  setPowerButton();
  hideStrokeCard();
  world.showCue(true);
  endGlance();
  world.goTo('shot', true);
  const pace = G.fs && G.fs.isBreak ? BREAK_PACE : targetPace();
  shotMode.open(S.aidPower === 'on' || S.aidMarks === 'on' ? pace : null);
  if (S.aidMarks === 'on' && G.contact) world.setFocusAim(G.contact, 0, '');
}
function exitShot(back = true) {
  if (!shotMode.active && !document.body.classList.contains('in-shot')) return;
  endGlance();
  shotMode.close();
  document.body.classList.remove('in-shot');
  world.setFocusAim(null);
  if (back) {
    const c = cueBall();
    if (c) world.placeCue(c.x, c.y, G.aim, G.tip.side, G.tip.height, 0);
    world.goTo(shotView && shotView !== 'shot' ? shotView : 'overview', true);
  }
}
$('shotBack').addEventListener('click', () => exitShot(true));
// The Aim button sits exactly where Cue up was, so the one spot switches between them.
function placeToggle() {
  const b = $('shotBack');
  const r = $('cueUp').getBoundingClientRect ? $('cueUp').getBoundingClientRect() : null;
  if (r && r.width > 0 && r.height > 0) {
    Object.assign(b.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${Math.max(72, r.height)}px`, right: 'auto', bottom: 'auto' });
  } else {
    Object.assign(b.style, { left: 'auto', top: 'auto', width: '140px', height: '72px', right: '14px', bottom: 'calc(14px + var(--safe-b, 0px))' });
  }
}
// ---------- power mode ----------
const POWER = 2.5; // the cue moves this many times faster than the hand
const BREAK_PACE = 7; // m/s: a firm break, the target shown on the power bar
G.power = false;
G.powerSet = false; // set once you choose, so the break no longer turns it on for you
function setPowerButton() {
  $('shotPower').setAttribute('aria-pressed', String(!!G.power));
  $('shotPower').textContent = G.power ? 'Power on' : 'Power';
}
$('shotPower').addEventListener('click', () => {
  G.power = !G.power;
  G.powerSet = true;
  setPowerButton();
  toast(G.power ? 'Power mode: the cue moves faster than your hand, for breaks and hard shots.' : 'Power mode off: normal pace.');
});
$('shotHelp').addEventListener('click', () => shotMode.tutorial());
// ---------- glance ----------
// Holding Look turns the head that way from the shot view; letting go brings it back down
// the cue. It turns quickly at first and slows towards the limit, like a real look round.
const GLANCE_MAX = 1.4; // radians, about 80 degrees
const GLANCE_SPEED = 1.8; // radians a second at the start of the turn
const glance = { dir: 0, a: 0, last: 0, raf: 0 };
function glanceTick(t) {
  const dt = Math.min(0.05, glance.last ? (t - glance.last) / 1000 : 0.016);
  glance.last = t;
  if (glance.dir) {
    const room = 1 - Math.abs(glance.a) / GLANCE_MAX;
    const towards = Math.sign(glance.dir) === Math.sign(glance.a) || !glance.a;
    glance.a += glance.dir * GLANCE_SPEED * dt * (towards ? 0.25 + 0.75 * room : 2);
    glance.a = Math.max(-GLANCE_MAX, Math.min(GLANCE_MAX, glance.a));
  } else {
    glance.a *= Math.exp(-dt * 12);
    if (Math.abs(glance.a) < 0.004) glance.a = 0;
  }
  world.setGlance(glance.a);
  if (glance.dir || glance.a) glance.raf = requestAnimationFrame(glanceTick);
  else glance.raf = glance.last = 0;
}
function startGlance(dir) {
  if (!shotMode.active) return;
  glance.dir = dir;
  feel('tick');
  if (!glance.raf) glance.raf = requestAnimationFrame(glanceTick);
}
function stopGlance() {
  glance.dir = 0;
  if (!glance.raf && glance.a) glance.raf = requestAnimationFrame(glanceTick);
}
function endGlance() {
  if (glance.raf) cancelAnimationFrame(glance.raf);
  glance.dir = glance.a = glance.last = glance.raf = 0;
  world.setGlance(0, false);
}
for (const [id, dir] of [['glanceL', 1], ['glanceR', -1]]) {
  const b = $(id);
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    b.setPointerCapture?.(e.pointerId);
    startGlance(dir);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, stopGlance);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}
$('cueUp').addEventListener('click', enterShot);
const tipDisc = createTipDisc($('tip'), $('tipDot'), (side, height) => {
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
canvas.addEventListener('pointercancel', (e) => {
  if (placing !== e.pointerId) return;
  placing = null;
  world.controls.enabled = true;
});
canvas.addEventListener('pointerup', (e) => {
  if (placing === e.pointerId) {
    placing = null;
    world.controls.enabled = true;
    const c = cueBall();
    world.setHandRing([c.x, c.y], true);
    setAim(G.aim);
    lineUpPlan();
    return;
  }
  if (!tapStart) return;
  const moved = Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y);
  const quick = performance.now() - tapStart.t < 350;
  tapStart = null;
  if (moved > 8 || !quick || G.phase !== 'aim' || !human()) return;
  if (G.pos && !G.pos.quick) {
    positionTap(e);
    return;
  }
  const id = world.pickBall(e.clientX, e.clientY);
  if (id === 0) return;
  if (id != null) {
    buzz(4);
    if (S.tapBall === 'pot') pickPot(id);
    else aimAtBall(G.fs.balls.find((b) => b.id === id));
    return;
  }
  // with a pot picked, a tap on the cloth is where the white should go
  if (G.pos && G.pos.quick && G.pos.objId != null) {
    whiteTarget(e);
    return;
  }
  const p = world.pickCloth(e.clientX, e.clientY, G.d.ballRadius);
  if (p) {
    const c = cueBall();
    setAim(Math.atan2(p[1] - c.y, p[0] - c.x));
  }
});

// ---------- tap a ball to pot it ----------
// Tap a ball and the game picks its best pocket and lines up a clean pot as Auto shot would.
// Then tap where you'd like the white to go, and it sets the spin and pace and takes you
// down the cue; or tap Cue up to play the plain pot.
async function pickPot(id) {
  const b = G.fs.balls.find((x) => x.id === id);
  if (!legalTargets(G.fs).includes(id)) {
    aimAtBall(b);
    toast(`The ${ballName(id)} isn't a ball you can hit first.`, true);
    return;
  }
  const pa = potAim(G.fs.balls, G.geom, id);
  if (!pa) {
    aimAtBall(b);
    toast(`There's no pocket the ${ballName(id)} can go in from here.`, true);
    return;
  }
  const token = G.token;
  const ask = { objId: id };
  G.pos = { quick: true, objId: id, target: null, angle: pa.angle, autoSpeed: null };
  world.setTargetRing(null);
  $('gTarget').hidden = true;
  G.tip = { side: 0, height: 0 };
  tipDisc.set(0, 0);
  setAim(pa.angle);
  $('shotline').textContent = 'Lining up the pot…';
  let res = null;
  try {
    res = await runAuto({ fs: G.fs, geom: G.geom, P: G.P, d: G.d, rulesOpt: rulesOpt(), aim: pa.angle, side: 0, height: 0, speed: null });
  } catch (err) {
    console.error(err);
  }
  if (token !== G.token || G.phase !== 'aim' || !G.pos || G.pos.objId !== ask.objId) return;
  if (res && res.ok && res.objId === id) {
    G.pos.angle = res.shot.angle;
    G.pos.autoSpeed = res.shot.speed;
    G.previewSpeed = res.shot.speed;
    setAim(res.shot.angle);
  } else {
    G.pos.autoSpeed = null;
    schedulePreview();
  }
  const where = (res && res.ok && res.objId === id ? res.pocketKind : G.geom.pockets[pa.pocket].kind) === 'side' ? 'middle' : 'corner';
  toast(`The ${ballName(id)} into the ${where} pocket. Tap where you want the white to go, or Cue up to play it now.`);
  world.goTo('top');
  setActions();
}

async function whiteTarget(e) {
  const p = world.pickCloth(e.clientX, e.clientY, G.d.ballRadius);
  if (!p) return;
  const pos = G.pos;
  pos.target = p;
  world.setTargetRing(p);
  const token = G.token;
  $('shotline').textContent = 'Working out the spin and pace…';
  let res;
  try {
    res = await runPosition({ balls: G.fs.balls, geom: G.geom, P: G.P, objId: pos.objId, angle: pos.angle, target: p });
  } catch (err) {
    console.error(err);
    toast('Could not work that shot out.', true);
    return;
  }
  if (token !== G.token || G.pos !== pos || pos.target !== p || G.phase !== 'aim') return;
  const s = res.shot;
  G.tip = { side: s.side, height: s.height };
  tipDisc.set(s.side, s.height);
  G.previewSpeed = s.speed;
  setAim(s.angle);
  const how = describeShot(s, isSnooker());
  const note = !res.potted ? ' The pot is doubtful with that.' : res.inOff ? ' Careful: the white may go in-off.' : '';
  toast(`${how[0].toUpperCase()}${how.slice(1)}.${note}`);
  if (S.strokeMode === 'cue') {
    await wait(350);
    if (token === G.token && G.pos === pos && G.phase === 'aim') enterShot();
  } else {
    const g = $('gTarget');
    g.style.bottom = `${clamp(s.speed / 0.7 / 9.5, 0, 1) * 100}%`;
    g.hidden = false;
  }
}

// How close the white finished to where you asked for it.
function scoreWhite(mark) {
  const c = cueBall();
  if (!c || !c.on) return 'The white went in, so no position score.';
  const cm = Math.round(Math.hypot(c.x - mark[0], c.y - mark[1]) * 100);
  const grade = cm <= 10 ? 'Spot on' : cm <= 25 ? 'Good position' : cm <= 50 ? 'Close enough' : 'Well off';
  return `${grade}: the white finished ${cm} cm from your mark.`;
}

// ---------- position play ----------
// Pick the ball to pot, tap where the white should finish, and the game works out the
// spin and pace, sets the aim and the tip, and marks the power on the bar.
function togglePosition() {
  if (G.pos) {
    G.pos = null;
    clearPositionShot();
    toast('Position play off.');
  } else {
    G.pos = { objId: null, target: null };
    world.goTo('top');
    toast('Position play: tap the ball to pot, then tap where you want the white to finish.');
  }
  setActions();
}
function clearPositionShot() {
  world.setTargetRing(null);
  $('gTarget').hidden = true;
  if (G.pos) G.pos = { objId: null, target: null };
}
async function positionTap(e) {
  const id = world.pickBall(e.clientX, e.clientY);
  if (id != null && id !== 0) {
    const pa = potAim(G.fs.balls, G.geom, id);
    if (!pa) {
      toast(`There's no pocket the ${ballName(id)} can go in from here.`, true);
      return;
    }
    G.pos = { objId: id, target: null, angle: pa.angle };
    world.setTargetRing(null);
    $('gTarget').hidden = true;
    setAim(pa.angle);
    toast(`Potting the ${ballName(id)}. Now tap where the white should finish.`);
    return;
  }
  if (!G.pos.objId) {
    toast('Tap the ball you want to pot first.');
    return;
  }
  const p = world.pickCloth(e.clientX, e.clientY, G.d.ballRadius);
  if (!p) return;
  G.pos.target = p;
  world.setTargetRing(p);
  const token = G.token;
  const ask = { ...G.pos };
  $('shotline').textContent = 'Working out the shot…';
  let res;
  try {
    res = await runPosition({ balls: G.fs.balls, geom: G.geom, P: G.P, objId: ask.objId, angle: ask.angle, target: p });
  } catch (err) {
    console.error(err);
    toast('Could not work that shot out.', true);
    return;
  }
  if (token !== G.token || !G.pos || G.pos.target !== p || G.phase !== 'aim') return;
  const s = res.shot;
  G.tip = { side: s.side, height: s.height };
  tipDisc.set(s.side, s.height);
  G.previewSpeed = s.speed;
  setAim(s.angle);
  const g = $('gTarget');
  g.style.bottom = `${clamp(s.speed / 0.7 / 9.5, 0, 1) * 100}%`;
  g.hidden = false;
  const cm = Math.round(res.miss * 100);
  const how = describeShot(s, isSnooker());
  const note = !res.potted ? ' The pot is doubtful with that.' : res.inOff ? ' Careful: the white may go in-off.' : '';
  toast(`${how[0].toUpperCase()}${how.slice(1)}. Draw back until the power bar reaches the blue mark, then push smoothly. Finishes within about ${cm} cm.${note}`);
}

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

// ---------- the turn's planned shot ----------
// Each turn starts lined up on the shot Auto shot would play: its line, spin and pace. The
// plan is worked out away from the drawing; until it arrives the cue points at the nearest
// ball. If you have already started aiming, it leaves the cue alone but still keeps the plan
// so Auto shot can play it at once.
let planSeq = 0;
G.plan = null;
async function lineUpPlan() {
  const seq = ++planSeq;
  const token = G.token;
  const fs = G.fs;
  const c = cueBall();
  const cx = c.x;
  const cy = c.y;
  const aim0 = G.aim;
  const tip0 = { ...G.tip };
  G.plan = null;
  const p = runRoute({ fs, geom: G.geom, P: G.P, d: G.d, rulesOpt: rulesOpt() });
  G.planning = { fs, cx, cy, p };
  let res;
  try {
    res = await p;
  } catch (err) {
    console.error(err);
    return;
  }
  if (seq !== planSeq || token !== G.token || G.fs !== fs || G.phase !== 'aim' || !human()) return;
  const c2 = cueBall();
  if (!res || !res.ok || c2.x !== cx || c2.y !== cy) return;
  G.plan = { fs, cx, cy, res };
  if (G.pos || shotMode.active || G.pull || G.aim !== aim0 || G.tip.side !== tip0.side || G.tip.height !== tip0.height) return;
  G.tip = { side: res.shot.side, height: res.shot.height };
  tipDisc.set(res.shot.side, res.shot.height);
  G.previewSpeed = res.shot.speed;
  setAim(res.shot.angle);
  toast(autoLine(res).replace('Auto shot:', 'Lined up:'));
}
// The plan, if it still fits the table and the white has not moved.
function planFor() {
  const c = cueBall();
  const p = G.plan;
  return p && p.fs === G.fs && c && p.cx === c.x && p.cy === c.y ? p.res : null;
}
// The plan, if the cue is still lined up on it with its spin.
function onPlan() {
  const r = planFor();
  if (!r) return null;
  const da = Math.abs(Math.atan2(Math.sin(r.shot.angle - G.aim), Math.cos(r.shot.angle - G.aim)));
  return da < 0.002 && G.tip.side === r.shot.side && G.tip.height === r.shot.height ? r : null;
}

function humanTurn() {
  G.phase = 'aim';
  G.pull = 0;
  const t = nearestTarget();
  if (t) aimAtBall(t);
  else setAim(0);
  lineUpPlan();
  world.showCue(true);
  stroke.enable(true);
  showHint();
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
    console.error(err);
    try {
      plan = await planShot({ fs: G.fs, geom: G.geom, P: G.P, d: G.d, rulesOpt: rulesOpt(), level: p.level, seed: 1 });
    } catch {
      // last resort: a firm shot straight at the nearest ball it may hit
      const t = nearestTarget() || G.fs.balls.find((b) => b.on && b.id !== 0);
      const c = cueBall();
      plan = { shot: { angle: Math.atan2(t.y - c.y, t.x - c.x), speed: 3, side: 0, height: 0 }, kind: 'safety' };
    }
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
    if (token !== G.token) return; // undone while lining up
    G.aim = a0 + da * k;
    world.placeCue(c.x, c.y, G.aim, plan.shot.side, plan.shot.height, 0.05 * k);
  });
  if (token !== G.token) return;
  const pull = clamp(plan.shot.speed / 9.5, 0.08, 1) * MAX_PULL;
  await animate(550, (k) => token === G.token && world.placeCue(c.x, c.y, plan.shot.angle, plan.shot.side, plan.shot.height, 0.05 + (pull - 0.05) * k));
  await wait(250);
  if (token !== G.token) return;
  G.aim = plan.shot.angle;
  $('sub').textContent = plan.kind === 'safety' ? 'Playing safe' : '';
  execShot(plan.shot, { pull, computer: true, kind: plan.kind });
}

function animate(ms, f) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      world.removeTicker(tick);
      world.setAnimating(false);
      resolve();
    };
    const tick = (now) => {
      const k = Math.max(0, Math.min(1, (now - t0) / ms));
      try {
        f(k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
      } catch (err) {
        console.warn(err);
      }
      if (k >= 1) finish();
      return true;
    };
    world.setAnimating(true);
    world.addTicker(tick);
    setTimeout(() => {
      try {
        f(1);
      } catch {
        /* drawn already */
      }
      finish();
    }, ms + 400);
  });
}

// ---------- playing a shot ----------
let userLooked = false;
world.onUserMove(() => {
  if (G.phase === 'playing' || G.phase === 'shooting') userLooked = true;
});

async function execShot(shot, info) {
  const token = G.token;
  const before = { ...G.fs, balls: cloneBalls(G.fs.balls) };
  try {
    await execShotInner(shot, info, token);
  } catch (err) {
    console.error(err);
    if (token !== G.token) return;
    toast(`That shot hit a problem and was not played (${String(err && err.message ? err.message : err).slice(0, 80)}). Try again.`, true);
    G.fs = before;
    world.setBalls(G.fs.balls);
    G.phase = 'aim';
    nextTurn();
  }
}

async function execShotInner(shot, info, token) {
  const mark = G.pos && G.pos.target ? G.pos.target : null;
  if (G.pos && G.pos.quick) G.pos = null;
  clearPositionShot();
  if (mark) world.setTargetRing(mark);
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
  if (info.struck) {
    // struck in shot mode: the cue is already at the ball and its sound has played
    world.placeCue(c.x, c.y, shot.angle, shot.side, shot.height, -0.012);
  } else {
    const from = info.pull || 0.05;
    const ms = clamp((from / Math.max(0.5, shot.speed)) * 1000 * 0.8, 40, 160);
    await animate(ms, (k) => world.placeCue(c.x, c.y, shot.angle, shot.side, shot.height, from * (1 - k) - 0.012 * k));
    sound.play('cue', shot.speed, panFor(c.x, c.y));
  }
  const r = await simP;
  if (token !== G.token) return;
  const sum = summarise(r.events);
  const { next, res } = judge(pre, sum, r.balls, G.d, rulesOpt());
  G.shots++;
  const potted = sum.potted.filter((id) => id !== 0).length;
  const counted = potted && !res.foul ? potted : 0;
  G.pots += counted;
  G.last = { pre, r, shot, counted, potted };
  // the point Undo goes back to: before your own last shot
  if (G.players[pre.turn] && G.players[pre.turn].human) {
    G.undoPt = { pre, shot, shots: G.shots - 1, pots: G.pots - counted };
    G.undone = false;
  }
  G.phase = 'playing';
  userLooked = false;
  setTimeout(() => world.showCue(false), 380);
  await playback(r, pre.balls.map((b) => b.id));
  if (token !== G.token) return;
  G.fs = next;
  world.setBalls(G.fs.balls);
  G.lastMark = mark;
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
    let pulledBack = false; // the camera goes to the whole table once a ball has dropped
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
    // End the replay once the balls have visibly stopped. The physics runs on until every
    // ball has also stopped spinning on the spot, which can be many seconds later and
    // changes nothing you can see.
    const last = frames[frames.length - 1];
    let settle = 0;
    for (let i = frames.length - 1; i > 0 && !settle; i--) {
      const f = frames[i];
      for (let j = 0; j < n; j++) {
        const o = j * 7;
        if (!last[o + 6] || !f[o + 6]) continue;
        if (Math.hypot(f[o] - last[o], f[o + 1] - last[o + 1]) > 0.0004) {
          settle = (i + 1) * dt;
          break;
        }
      }
    }
    let lastDrop = 0;
    for (const fr of offFrame) if (fr > 0 && fr !== Infinity) lastDrop = Math.max(lastDrop, fr * dt + 0.4);
    const end = Math.min(r.duration + 0.4, Math.max(settle, lastDrop) + 0.25);
    const q = [0, 0, 0, 1];
    const t0 = performance.now();
    world.setAnimating(true);
    let finished = false;
    const stop = () => {
      if (finished) return;
      finished = true;
      sound.setRoll(0);
      world.removeTicker(tick);
      world.setAnimating(false);
      resolve();
    };
    const tick = (now) => {
      try {
        return step(now);
      } catch (err) {
        console.error(err);
        stop();
        return true;
      }
    };
    const step = (now) => {
      // The frame clock can run a hair behind performance.now(), so never go below 0:
      // a negative time read frame -1 and froze the game on the first frame of a shot.
      const t = Math.max(0, (now - t0) / 1000);
      const fi = Math.max(0, Math.min(t / dt, frames.length - 1));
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
          // A ball other than the white went down: pull back to the whole table straight
          // away, while the rest are still rolling, so you see where everything ends up.
          if (e.i !== 0 && !pulledBack) {
            pulledBack = true;
            setTimeout(() => {
              if ((!finished || G.phase === 'playing') && world.view !== 'top') world.goTo('top');
            }, 350);
          }
        }
      }
      if (t >= end) stop();
      return true;
    };
    world.addTicker(tick);
  });
}

async function afterShot(res) {
  const token = G.token;
  renderScore();
  if (G.lastMark) {
    const line = scoreWhite(G.lastMark);
    toast(res.message ? `${line} ${res.message}` : line, res.foul);
    setTimeout(() => {
      if (token === G.token && !(G.pos && G.pos.target)) world.setTargetRing(null);
    }, 2500);
  } else if (res.message) toast(res.message, res.foul);
  if (res.frameOver) {
    G.frames[res.winner]++;
    renderScore();
    await wait(900);
    if (token !== G.token) return;
    showOver(res);
    return;
  }
  const hold = S.cameraHold;
  if (G.last && G.last.potted) {
    // A ball went down: the view pulled back to the whole table as it dropped. Make sure it
    // is there for the next shot, whatever the camera setting or where the view was moved to.
    if (world.view !== 'top') world.goTo('top');
  } else if (hold < 50 && !userLooked && world.view !== 'stand' && world.view !== 'overview') {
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

// ---------- auto shot ----------
// Plays the pot you are lined up on as if the stroke were perfect: the pocket nearest your
// aim, your spin, the surest aim the physics finds and a clean pace (or the position-play
// pace when you have set one). No stroke error is added.
// "Auto shot: the 3 into the corner, then the 5, 1 and 7."
function autoLine(res) {
  const where = res.pocketKind === 'side' ? 'middle' : 'corner';
  let line = `Auto shot: the ${ballName(res.objId)} into the ${where}`;
  const next = (res.route || []).map((id) => ballName(id));
  if (next.length === 1) line += `, then the ${next[0]}`;
  else if (next.length > 1) line += `, then the ${next.slice(0, -1).join(', ')} and ${next[next.length - 1]}`;
  return `${line}.`;
}

async function playAuto() {
  if (G.phase !== 'aim' || !human()) return;
  const token = G.token;
  const posSpeed = G.pos && G.pos.target ? G.previewSpeed : null;
  G.phase = 'thinking';
  stroke.enable(false);
  setActions();
  // With a white target set, play the pot you lined up with that spin and pace. Otherwise
  // plan the run: the picked ball if there is one, else whichever pot leaves the best route.
  const planned = !(G.pos && G.pos.target);
  $('shotline').textContent = planned ? 'Planning the route…' : 'Lining up the shot…';
  let res;
  try {
    // Use the turn's plan: ready, or still being worked out for this same table.
    let ready = planned && !G.pos ? planFor() : null;
    const c0 = cueBall();
    const w = G.planning;
    if (planned && !G.pos && !ready && w && w.fs === G.fs && w.cx === c0.x && w.cy === c0.y) ready = await w.p.catch(() => null);
    if (ready && !ready.ok) ready = null;
    res = ready
      ? ready
      : planned
      ? await runRoute({ fs: G.fs, geom: G.geom, P: G.P, d: G.d, rulesOpt: rulesOpt(), objId: G.pos && G.pos.quick ? G.pos.objId : undefined })
      : await runAuto({ fs: G.fs, geom: G.geom, P: G.P, d: G.d, rulesOpt: rulesOpt(), aim: G.aim, side: G.tip.side, height: G.tip.height, speed: posSpeed });
    res = res || { ok: false, reason: 'error' };
  } catch (err) {
    console.error(err);
    res = { ok: false, reason: 'error' };
  }
  if (token !== G.token) return;
  if (!res.ok) {
    G.phase = 'aim';
    stroke.enable(true);
    setActions();
    schedulePreview();
    const name = res.objId != null ? `the ${ballName(res.objId)}` : 'a ball';
    toast(res.reason === 'error' ? 'Could not work out an auto shot.' : planned ? (res.objId != null && G.pos && G.pos.quick ? `No clean pot on ${name} from here.` : 'No clean pot from here. This one needs a safety or a kick, which Auto shot does not play yet.') : `No clean pot on ${name} from here with this spin. Try another ball or less spin.`, true);
    return;
  }
  hideHint();
  const c = cueBall();
  const s = res.shot;
  G.tip = { side: s.side, height: s.height };
  tipDisc.set(s.side, s.height);
  const a0 = G.aim;
  const da = Math.atan2(Math.sin(s.angle - a0), Math.cos(s.angle - a0));
  await animate(300, (k) => {
    G.aim = a0 + da * k;
    world.placeCue(c.x, c.y, G.aim, s.side, s.height, 0.05 * k);
  });
  if (token !== G.token) return;
  const pull = clamp(s.speed / 9.5, 0.08, 1) * MAX_PULL;
  await animate(450, (k) => world.placeCue(c.x, c.y, s.angle, s.side, s.height, 0.05 + (pull - 0.05) * k));
  if (token !== G.token) return;
  G.aim = s.angle;
  G.previewSpeed = s.speed;
  toast(autoLine(res));
  execShot(s, { pull, auto: true });
}

// ---------- practice and replay buttons ----------
function setActions() {
  const box = $('actions');
  box.textContent = '';
  const add = (label, fn, on = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (on) b.classList.add('on');
    b.addEventListener('click', fn);
    box.appendChild(b);
  };
  if (G.phase === 'thinking' && canUndo()) add('Undo my shot', undoShot, true);
  if (G.phase !== 'aim' || !human()) return;
  if (canUndo()) add('Undo shot', undoShot, true);
  add('Auto shot', playAuto);
  if (S.tapBall !== 'pot' || (G.pos && !G.pos.quick)) add(G.pos && !G.pos.quick ? 'Exit position play' : 'Position play', togglePosition, !!(G.pos && !G.pos.quick));
  if (G.pos && G.pos.quick) add('Clear pick', () => {
    G.pos = null;
    clearPositionShot();
    setActions();
  });
  if (G.last) add('Replay', replay);
  if (isPractice()) {
    const list = layoutsFor(G.kind);
    const cur = list.find((l) => l.id === currentLayout());
    add(cur.id === 'spread' ? 'New spread' : cur.id === 'rack' ? 'Re-rack' : 'Reset', () => startGame(G.kind, S.opp));
    add(`Layout: ${cur.name}`, () => {
      G.layoutsOpen = !G.layoutsOpen;
      setActions();
    }, G.layoutsOpen);
    if (G.layoutsOpen) {
      const row = document.createElement('div');
      row.className = 'layouts';
      for (const l of list) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = l.name;
        if (l.id === cur.id) b.classList.add('on');
        b.addEventListener('click', () => chooseLayout(l.id));
        row.appendChild(b);
      }
      box.appendChild(row);
    }
  }
}

// Undo: put the table back as it was before your last shot, with the same aim and spin,
// so an accidental shot costs nothing. In practice always; in a game only while it is
// still the same player's turn, or against a friend on this phone.
// Against the computer it takes back its reply too: press Undo while it lines up, or when
// your turn comes round again.
function canUndo() {
  const u = G.undoPt;
  if (!u || G.undone) return false;
  const vsComputer = G.players.some((p) => !p.human);
  if (G.phase === 'thinking') return vsComputer;
  return G.phase === 'aim' && human();
}
function undoShot() {
  if (!canUndo()) return;
  const { pre, shot, shots, pots } = G.undoPt;
  G.token++; // stops the computer's turn if it is lining up
  G.fs = { ...pre, balls: cloneBalls(pre.balls) };
  G.undone = true;
  G.lastMark = null;
  G.shots = shots;
  G.pots = pots;
  $('sub').textContent = '';
  world.setTargetRing(null);
  world.setBalls(G.fs.balls);
  nextTurn();
  G.tip = { side: shot.side, height: shot.height };
  tipDisc.set(shot.side, shot.height);
  setAim(shot.angle);
  toast('Shot undone. The balls are back where they were, with the same aim.');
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
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200 + Math.max(0, msg.length - 60) * 45);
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
  exitShot(false);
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

// ---------- the phone's Back gesture: one level back, never straight out of the app ----------
// Shot view → aiming; a settings or help page → the menu; the game → the start menu; the
// start menu → back to the game if one is going, else a second Back closes the app.
let backArmed = 0;
function goBack() {
  if (shotMode.active || document.body.classList.contains('in-shot')) {
    exitShot(true);
    return 'aim';
  }
  if (!$('help').hidden) {
    $('help').hidden = true;
    return 'help';
  }
  if (!$('settings').hidden) {
    $('settings').hidden = true;
    return 'settings';
  }
  if (!$('over').hidden) {
    $('over').hidden = true;
    openMenu();
    return 'menu';
  }
  if ($('menu').hidden) {
    openMenu();
    return 'menu';
  }
  if (performance.now() - backArmed < 2500) {
    leaveApp();
    return 'leave';
  }
  backArmed = performance.now();
  toast('Swipe back again to close J Pool.');
  return 'armed';
}
onBack(goBack);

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
  // The stroke pad sits on its chosen side and the spin disc on the other; the aim wheel
  // sits toward its own chosen side, so both can be under one thumb or one under each.
  document.body.classList.toggle('lefty', S.padSide === 'left');
  document.body.classList.toggle('cue-mode', S.strokeMode === 'cue');
  document.body.classList.toggle('aim-left', S.aimSide === 'left');
  document.body.classList.toggle('aim-right', S.aimSide !== 'left');
  $('fps').hidden = S.fps !== 'on';
  world.setFpsMeter(S.fps === 'on' ? $('fps') : null);
  if (G.inGame) schedulePreview();
}

// ---------- errors: say so on screen rather than stop silently ----------
window.addEventListener('error', (e) => toast(`Something went wrong: ${String(e.message || e.error).slice(0, 90)}`, true));
window.addEventListener('unhandledrejection', (e) => toast(`Something went wrong: ${String(e.reason && e.reason.message ? e.reason.message : e.reason).slice(0, 90)}`, true));

// ---------- version, shown small in the corner ----------
$('ver').textContent = `v${VERSION}`;
$('menuVer').textContent = `Version ${VERSION}`;
checkForUpdate();

// ---------- start: a racked table behind the menu ----------
applySettings();
setupTable(GAMES[S.game] ? S.game : 'eight');
G.fs = newFrame(G.kind, G.d, {});
world.setTable(G.d, G.fs.balls.map((b) => b.id), isSnooker());
world.setBalls(G.fs.balls);
world.showCue(false);
world.goTo('overview', false);
openMenu();
window.jpool = { G, S, world, targetPace, shotMode, goBack, undoShot, canUndo }; // for checks from the browser console
