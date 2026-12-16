// Shot mode: the view drops in behind the cue ball, as if down the cue, and the whole
// screen becomes the cue arm. Rub a finger up and down like a trackpad: down draws the cue
// back, up brings it forward, and the cue on screen moves with the hand. When the tip
// reaches the ball the shot is struck, with a haptic tick and the cue's sound at that
// moment. Power is the speed of the hand through the last part of the stroke at contact,
// averaged over a short window rather than read from a fling.
//
// Practice strokes (feathers) that stop short of the ball are free. Each one shows its
// peak speed against the target mark on the power bar, and even, straight feathers close
// the target on the object ball.

const now = () => performance.now();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const SHOT = {
  BACK: 0.32, // metres: the longest backswing
  GAP: 0.04, // metres: the tip rests this far behind the ball when you start
  SWING: 0.38, // a full backswing is this fraction of the screen height
  MIN_STRIKE: 0.25, // m/s: slower than this the tip just rests against the ball
  MAX: 9.5, // m/s: the hardest break
  WINDOW: 70, // ms of stroke before contact that sets the power
};

// Forward cue speed (m/s) at time t, from a straight-line fit to the cue position over the
// window before t. Positive when the cue is moving toward the ball.
export function speedAt(samples, t, win = SHOT.WINDOW) {
  const pts = samples.filter((s) => s.t <= t + 0.5 && s.t >= t - win);
  if (pts.length < 2) {
    const a = samples[samples.length - 2];
    const b = samples[samples.length - 1];
    if (!a || !b || b.t <= a.t) return 0;
    return -(b.u - a.u) / ((b.t - a.t) / 1000);
  }
  let st = 0;
  let su = 0;
  for (const p of pts) {
    st += p.t;
    su += p.u;
  }
  const mt = st / pts.length;
  const mu = su / pts.length;
  let num = 0;
  let den = 0;
  for (const p of pts) {
    num += (p.t - mt) * (p.u - mu);
    den += (p.t - mt) ** 2;
  }
  if (den < 1e-9) return 0;
  return -(num / den) * 1000;
}

// How far either side of the target pace the power help reaches, as a fraction of the
// target: wide at a normal pace, narrowing for hard shots.
export function bandFor(target) {
  const k = clamp((target - 2.5) / 4.5, 0, 1);
  return 0.3 - 0.18 * k;
}

// Power help: a stroke inside the band is drawn most of the way to the target pace.
export function assistPower(speed, target) {
  if (!target) return { speed, inBand: false };
  const w = bandFor(target);
  const rel = speed / target - 1;
  if (Math.abs(rel) > w) return { speed, inBand: false };
  return { speed: target * (1 + rel * 0.3), inBand: true };
}

// The tutorial's steps, in order. Each moves on when the player does it.
export const TUTORIAL = [
  { id: 'down', text: 'The dashed line sits on the white ball and stays there. Put a finger just below it: the gap between your finger and the line is the gap between the tip and the ball.' },
  { id: 'feather', text: 'Feather: slide down and back up a few times, stopping short of the line. You feel a tick at the back of each stroke and as the tip comes close to the ball.' },
  { id: 'pause', text: 'Draw back and hold still for a moment, until you feel a click. That is the pause at the back: you are set.' },
  { id: 'through', text: 'Now push up through the line in one smooth movement, speeding up as you go. A clean, sharp knock means a good stroke. Lift your finger any time to stop.' },
];
const TUT_KEY = 'jpool.shotTutorial';
const PAUSE_MS = 140; // held this still at the back counts as a pause
const NEAR = 0.015; // metres: a feather this close to the ball gets a tick

export function createShotMode(o) {
  const { el, meter, settings } = o;
  const feel = o.feel || ((name) => o.buzz?.(name === 'strike' ? 40 : 12));
  const band = meter.querySelector('.m-band');
  const tgt = meter.querySelector('.m-target');
  const fill = meter.querySelector('.m-fill');
  const marks = meter.querySelector('.m-marks');
  const read = meter.querySelector('.m-read');
  const hint = o.hint || el.querySelector('.shot-hint');
  const hintText = hint ? hint.innerHTML : '';
  const skipBtn = o.skip || el.querySelector('.shot-skip');
  // the strike line: where the finger has to go up through to strike
  const line = document.createElement('div');
  line.className = 'shot-line';
  line.hidden = true;
  const lineTag = document.createElement('span');
  lineTag.textContent = 'ball';
  line.appendChild(lineTag);
  el.appendChild(line);
  // A live graph of cue speed through the stroke: forward above the middle, back below.
  const graph = document.createElement('canvas');
  graph.className = 'shot-graph';
  graph.setAttribute('aria-hidden', 'true');
  el.appendChild(graph);
  // Power mode makes the cue move faster than the hand, for breaks and hard shots.
  const pm = () => (typeof o.power === 'function' ? o.power() : 1);

  let active = false;
  let target = null;
  let u = SHOT.GAP; // cue position: metres behind the ball
  let touch = null; // {id, y0, u0}
  let lineY = null; // screen y of the strike line, once placed
  let samples = [];
  let turns = []; // {t, u, x, kind, paused}
  let dir = 0; // +1 going back, -1 going forward
  let ext = null;
  let lastTickU = u;
  let steady = 0;
  let lastBackLen = null;
  let lastMoveT = 0;
  let peak = 0;
  let feathers = [];
  let focusSent = false;
  let startU = SHOT.GAP;
  let still = { u, t: 0, fired: false };
  let setAt = null; // the pause at the back, until the next back turn takes it
  let nearSent = false;
  let tut = -1; // tutorial step, -1 when off

  const H = () => el.clientHeight || window.innerHeight || 800;
  // the line's place is measured from the top of the shot view; a finger is in page pixels
  const elTop = () => (el.getBoundingClientRect ? el.getBoundingClientRect().top || 0 : 0);
  // With the line fixed at the white, the room below it is the whole backswing.
  const fixed = () => lineY != null && typeof o.lineAt === 'function';
  const gain = () => SHOT.BACK / (fixed() ? Math.max(80, Math.min(SHOT.SWING * H(), H() - lineY - 28)) : SHOT.SWING * H()); // metres of cue per pixel of hand
  const pct = (v) => `${clamp(v / SHOT.MAX, 0, 1) * 100}%`;

  function drawLine() {
    if (lineY == null) {
      line.hidden = true;
      return;
    }
    line.hidden = false;
    line.style.top = `${lineY}px`;
  }
  function anchor(y, u0) {
    if (fixed()) {
      // the line stays at the white: the cue follows the finger's gap to it
      touch = { ...touch, y0: lineY + elTop(), u0: 0 };
      drawLine();
      return;
    }
    touch = { ...touch, y0: y, u0 };
    lineY = y - elTop() - u0 / gain();
    drawLine();
  }
  // The strike line sits on the white ball, where the shot view shows it.
  function placeLine() {
    const at = typeof o.lineAt === 'function' ? o.lineAt() : null;
    if (at == null || !isFinite(at)) return;
    lineY = clamp(at - elTop(), 60, H() - 110);
    drawLine();
  }

  function tutorialDone() {
    try {
      return localStorage.getItem(TUT_KEY) === 'done';
    } catch {
      return false;
    }
  }
  function showTut() {
    if (!hint) return;
    if (tut < 0) {
      hint.innerHTML = hintText;
      hint.classList.remove('tut');
      if (skipBtn) skipBtn.hidden = true;
      return;
    }
    hint.textContent = `${tut + 1} of ${TUTORIAL.length}. ${TUTORIAL[tut].text}`;
    hint.classList.add('tut');
    if (skipBtn) skipBtn.hidden = false;
  }
  function stepDone(id) {
    if (tut < 0 || TUTORIAL[tut].id !== id) return;
    tut++;
    if (tut >= TUTORIAL.length) endTutorial();
    else showTut();
  }
  function endTutorial() {
    tut = -1;
    try {
      localStorage.setItem(TUT_KEY, 'done');
    } catch {
      /* shown again next time */
    }
    showTut();
  }
  skipBtn?.addEventListener('click', (e) => {
    e?.stopPropagation?.();
    endTutorial();
  });

  function drawMeter(live) {
    const aids = settings().aidMarks === 'on';
    if (aids && target) {
      const w = bandFor(target);
      band.hidden = tgt.hidden = false;
      band.style.bottom = pct(target * (1 - w));
      band.style.height = `${(clamp(target * (1 + w), 0, SHOT.MAX) - target * (1 - w)) / SHOT.MAX * 100}%`;
      tgt.style.bottom = pct(target);
    } else band.hidden = tgt.hidden = true;
    fill.style.height = pct(Math.max(0, live || 0));
    marks.textContent = '';
    feathers.slice(-3).forEach((v, i, a) => {
      const m = document.createElement('div');
      m.className = 'm-mark';
      m.style.bottom = pct(v);
      m.style.opacity = String(0.35 + 0.65 * ((i + 1) / a.length));
      marks.appendChild(m);
    });
    const last = feathers[feathers.length - 1];
    const parts = [];
    if (aids && target) parts.push(`Target ${target.toFixed(1)}`);
    if (last != null) parts.push(`Last ${last.toFixed(1)}`);
    read.textContent = parts.length ? `${parts.join(' · ')} m/s` : '';
  }

  function setU(v) {
    u = v;
    o.onCue?.(Math.max(0, u));
  }

  function steadyTo(k, state = '') {
    const was = steady;
    steady = clamp(k, 0, 1);
    if (steady >= 1 && !focusSent) {
      focusSent = true;
      feel('focus');
    }
    if (steady < 1) focusSent = false;
    if (state === 'lost' && was >= 1) feel('lost');
    o.onSteady?.(steady, steady >= 1 ? 'focus' : state);
  }

  function reset() {
    touch = null;
    lineY = null;
    if (active) placeLine();
    samples = [];
    turns = [];
    dir = 0;
    ext = null;
    lastBackLen = null;
    peak = 0;
    feathers = [];
    focusSent = false;
    setAt = null;
    nearSent = false;
    setU(SHOT.GAP);
    startU = u;
    lastTickU = u;
    still = { u, t: now(), fired: false };
    line.classList.remove('set');
    drawLine();
    steadyTo(0);
    drawMeter(0);
  }

  // A completed back turn: one practice stroke. Even length and a straight line close
  // the target; an uneven or crooked one opens it again.
  function onBackTurn(turn) {
    turn.paused = !!(setAt && Math.abs(setAt.u - turn.u) < 0.012);
    setAt = null;
    nearSent = false;
    feel('back');
    const fwd = turns.filter((x) => x.kind === 'fwd');
    const start = fwd.length ? fwd[fwd.length - 1] : null;
    // the first draw from rest only sets up the stance: it earns nothing and sets no length
    if (!start) return;
    const len = turn.u - start.u;
    const strokeSamples = samples.filter((s) => s.t >= (start ? start.t : 0) && s.t <= turn.t);
    const xs = strokeSamples.map((s) => s.x);
    const drift = xs.length ? (Math.max(...xs) - Math.min(...xs)) * gain() / Math.max(0.03, Math.abs(len)) : 0;
    const even = lastBackLen == null ? true : Math.abs(len - lastBackLen) / Math.max(0.02, lastBackLen) < 0.35;
    if (len > 0.02 && even && drift < 0.35) steadyTo(steady + 0.4);
    else steadyTo(Math.max(0, steady - 0.45), 'lost');
    lastBackLen = len;
  }

  function onFwdTurn() {
    // the peak forward speed of the practice stroke that just ended
    if (peak > 0.1) {
      feathers.push(peak);
      if (feathers.length > 6) feathers.shift();
      o.onFeather?.(peak);
      if (feathers.length >= 2) stepDone('feather');
    }
    peak = 0;
    line.classList.remove('set');
    drawMeter(0);
  }

  // How the final push went: a pause at the back, straight, and still speeding up (or at
  // least not slowing) as the tip met the ball.
  // Cue speed (m/s, forward positive) every 16 ms from t0 to t1, as {t, v} with t in ms
  // relative to t1, from a short fit around each point so jitter in the touch doesn't show.
  // The cue's position at time t, between the touch samples either side of it (held still
  // where there are none, so a pause reads as zero speed).
  function uAt(t) {
    if (!samples.length) return u;
    if (t <= samples[0].t) return samples[0].u;
    for (let i = samples.length - 1; i >= 0; i--) {
      const a = samples[i];
      if (a.t <= t) {
        const b = samples[i + 1];
        if (!b || b.t <= a.t) return a.u;
        return a.u + ((b.u - a.u) * (t - a.t)) / (b.t - a.t);
      }
    }
    return samples[0].u;
  }
  function speedTrace(t0, t1) {
    const out = [];
    const k = pm();
    const W = 30; // ms each speed is taken over
    // shown up to the hardest shot the table plays, like the power bar
    const v = (t) => clamp((-(uAt(t) - uAt(t - W)) / (W / 1000)) * k, -SHOT.MAX, SHOT.MAX);
    for (let t = Math.max(t0, samples.length ? samples[0].t : t1); t < t1 - 0.5; t += 16) out.push({ t: Math.round(t - t1), v: v(t) });
    out.push({ t: 0, v: v(t1) });
    return out;
  }
  function drawGraph(t) {
    const w = graph.clientWidth || 260;
    const h = graph.clientHeight || 90;
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (graph.width !== Math.round(w * dpr)) graph.width = Math.round(w * dpr);
    if (graph.height !== Math.round(h * dpr)) graph.height = Math.round(h * dpr);
    const g = graph.getContext && graph.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const span = 1500;
    const pts = speedTrace(t - span, t);
    const top = Math.max(2, target ? target * 1.4 : 0, ...pts.map((p) => Math.abs(p.v)));
    const mid = h * 0.62;
    const yOf = (v) => mid - (v / top) * (v >= 0 ? mid - 4 : h - mid - 4);
    g.strokeStyle = 'rgba(255,255,255,0.25)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, mid);
    g.lineTo(w, mid);
    g.stroke();
    if (target) {
      g.strokeStyle = 'rgba(255,214,102,0.8)';
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(0, yOf(target));
      g.lineTo(w, yOf(target));
      g.stroke();
      g.setLineDash([]);
    }
    g.strokeStyle = '#7fe0a8';
    g.lineWidth = 2;
    g.beginPath();
    pts.forEach((p, i) => {
      const x = w * (1 + p.t / span);
      if (i) g.lineTo(x, yOf(p.v));
      else g.moveTo(x, yOf(p.v));
    });
    g.stroke();
  }

  function strokeQuality(tc, lb) {
    const push = samples.filter((s) => s.t >= lb.t && s.t <= tc);
    let through = true;
    if (push.length >= 4) {
      const vs = [];
      for (let i = 1; i < push.length; i++) {
        const dt = (push[i].t - push[i - 1].t) / 1000;
        if (dt > 0) vs.push((push[i - 1].u - push[i].u) / dt);
      }
      const top = Math.max(...vs);
      const end = vs.slice(-Math.max(1, Math.floor(vs.length * 0.3)));
      const endAvg = end.reduce((a, b) => a + b, 0) / end.length;
      through = endAvg >= top * 0.8;
    }
    return { through };
  }

  function strike(tc) {
    // straightness of the final push: sideways drift per unit of push
    const backs = turns.filter((x) => x.kind === 'back');
    const lb = backs.length ? backs[backs.length - 1] : { t: samples[0].t, u: Math.max(...samples.map((s) => s.u)), x: samples[0].x, paused: false };
    // Power: the hand's speed through the last part of the final push. The window never
    // reaches back past the start of that push, so a short fast push is not averaged with
    // the moment the hand turned round.
    const raw = clamp(speedAt(samples, tc, clamp(tc - lb.t, 12, SHOT.WINDOW)) * pm(), 0, SHOT.MAX * 1.1);
    const pushPx = Math.max(20, (lb.u - 0) / gain());
    const drift = clamp((samples[samples.length - 1].x - lb.x) / pushPx, -0.6, 0.6);
    const { through } = strokeQuality(tc, lb);
    const paused = !!lb.paused;
    const straight = Math.abs(drift) < 0.15;
    const good = paused && straight && through;
    const out = {
      raw,
      speed: Math.min(SHOT.MAX, raw),
      drift,
      settle: steady,
      focus: steady >= 1,
      feathers: backs.length,
      pull: Math.max(0.03, lb.u),
      paused,
      straight,
      through,
      good,
      power: pm() > 1,
      trace: speedTrace(lb.t - 250, tc),
      backAt: lb.t - tc,
    };
    feel('strike', clamp(raw / SHOT.MAX, 0, 1), good);
    stepDone('through');
    o.onStrike?.(out);
  }

  el.addEventListener('pointerdown', (e) => {
    if (!active || touch) return;
    if (e.target.closest('button')) return;
    if (o.blocked?.()) return; // looking round: no stroke until the head comes back
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    const y = e.clientY;
    // The first touch puts the line just above the finger, the tip resting a little behind
    // the ball. After that the line stays put and the finger's gap to it sets the cue.
    const yl = y - elTop();
    let u0 = lineY == null ? u : clamp((yl - lineY) * gain(), 0.004, SHOT.BACK);
    if (fixed() && yl <= lineY) {
      // a finger on or above the line starts with the tip resting just behind the ball
      u0 = 0.004;
    }
    // A finger that starts on or above the line does nothing until it comes below it, so a
    // stray touch high on the screen never plays a shot.
    touch = { id: e.pointerId, y0: y, u0, armed: !(fixed() && yl <= lineY) };
    anchor(y, u0);
    if (Math.abs(u0 - u) > 1e-6) setU(u0);
    if (dir === 0) startU = u0;
    const t = now();
    samples.push({ t, u, x: e.clientX });
    lastMoveT = t;
    still = { u, t, fired: false };
    feel('touch');
    el.classList.add('held');
    stepDone('down');
  });

  el.addEventListener('pointermove', (e) => {
    if (!active || !touch || e.pointerId !== touch.id) return;
    const t = now();
    const prev = samples[samples.length - 1];
    let nu = clamp(touch.u0 + (e.clientY - touch.y0) * gain(), -0.05, SHOT.BACK);
    lastMoveT = t;
    if (!touch.armed) {
      if (nu > 0.012) touch.armed = true;
      else nu = Math.max(nu, 0.004);
    }

    // Through the ball: the tip reaches it going forward.
    if (prev && prev.u > 0 && nu <= 0) {
      const tc = prev.t + (prev.u / Math.max(1e-6, prev.u - nu)) * (t - prev.t);
      samples.push({ t: tc, u: 0, x: e.clientX });
      const lb = turns.filter((x) => x.kind === 'back').pop();
      const v = speedAt(samples, tc, lb ? clamp(tc - lb.t, 12, SHOT.WINDOW) : SHOT.WINDOW);
      if (v >= SHOT.MIN_STRIKE) {
        // the push that struck is a back turn of its own if the hand never turned visibly
        if (dir >= 0 && ext && ext.u > 0.02) {
          const turn = { ...ext, kind: 'back' };
          turns.push(turn);
          turn.paused = !!(setAt && Math.abs(setAt.u - turn.u) < 0.012);
        }
        setU(0);
        active = false;
        touch = null;
        el.classList.remove('held');
        strike(tc);
        return;
      }
      // too slow to strike: the tip comes to rest against the ball
      anchor(e.clientY, 0);
      nu = 0;
    }
    if (nu < 0) {
      // the tip cannot pass through the ball without striking it
      anchor(e.clientY, 0);
      nu = 0;
    }
    samples.push({ t, u: nu, x: e.clientX });
    if (samples.length > 600) samples.splice(0, 200);

    // turning points, with a small dead band so a shaky finger is not a turn
    const HYST = 0.008;
    if (dir >= 0) {
      if (!ext || nu >= ext.u) ext = { t, u: nu, x: e.clientX };
      else if (ext.u - nu > HYST) {
        if (dir > 0) {
          const turn = { ...ext, kind: 'back' };
          turns.push(turn);
          onBackTurn(turn);
        }
        dir = -1;
        ext = { t, u: nu, x: e.clientX };
      }
      if (dir === 0 && nu - startU > HYST) dir = 1;
    } else {
      if (nu <= ext.u) ext = { t, u: nu, x: e.clientX };
      else if (nu - ext.u > HYST) {
        turns.push({ ...ext, kind: 'fwd' });
        onFwdTurn();
        dir = 1;
        ext = { t, u: nu, x: e.clientX };
      }
    }
    if (turns.length > 40) turns.splice(0, 10);

    // a feather's tip coming close to the ball
    if (dir < 0 && !nearSent && prev && prev.u > NEAR && nu <= NEAR) {
      nearSent = true;
      feel('near');
    }

    // holding still: the pause at the back is timed on a clock below
    if (Math.abs(nu - still.u) > 0.003) {
      still = { u: nu, t, fired: false };
      if (setAt && Math.abs(nu - setAt.u) > 0.012 && dir > 0) {
        setAt = null;
        line.classList.remove('set');
      }
    }

    // live speed while coming forward
    const live = dir < 0 ? Math.max(0, speedAt(samples, t, 50)) * pm() : 0;
    if (live > peak) peak = live;
    drawMeter(live);

    // the feel of the cue sliding through the bridge
    if (Math.abs(nu - lastTickU) > 0.03) {
      lastTickU = nu;
      feel('slide');
    }
    setU(nu);
    drawGraph(t);
  });

  const lift = (e) => {
    if (!touch || e.pointerId !== touch.id) return;
    touch = null;
    el.classList.remove('held');
    drawMeter(0);
  };
  el.addEventListener('pointerup', lift);
  el.addEventListener('pointercancel', lift);

  // The pause at the back: drawn back and held still for a moment gives a click, and the
  // stroke that follows counts as paused.
  function checkPause(t = now()) {
    if (!active || !touch || still.fired) return;
    if (dir === 1 && still.u > 0.03 && t - still.t >= PAUSE_MS) {
      still.fired = true;
      setAt = { u: still.u, t: still.t };
      line.classList.add('set');
      feel('set');
      stepDone('pause');
    }
  }
  setInterval(() => checkPause(), 30);

  // A hand left still loses focus slowly, as in a real stance held too long.
  setInterval(() => {
    if (!active || steady <= 0) return;
    if (now() - lastMoveT > 4000) steadyTo(steady - 0.05, 'lost');
  }, 250);

  return {
    open(t) {
      target = t || null;
      active = true;
      reset();
      el.hidden = false;
      placeLine();
      tut = tutorialDone() ? -1 : 0;
      showTut();
    },
    close() {
      active = false;
      touch = null;
      el.hidden = true;
      el.classList.remove('held');
    },
    setTarget(t) {
      target = t || null;
      drawMeter(0);
    },
    tutorial() {
      tut = 0;
      showTut();
    },
    get active() {
      return active;
    },
    get tutorialStep() {
      return tut < 0 ? null : TUTORIAL[tut].id;
    },
    checkPause,
  };
}
