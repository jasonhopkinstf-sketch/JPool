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

export function createShotMode(o) {
  const { el, meter, buzz, settings } = o;
  const band = meter.querySelector('.m-band');
  const tgt = meter.querySelector('.m-target');
  const fill = meter.querySelector('.m-fill');
  const marks = meter.querySelector('.m-marks');
  const read = meter.querySelector('.m-read');
  let active = false;
  let target = null;
  let u = SHOT.GAP; // cue position: metres behind the ball
  let touch = null; // {id, y0, u0}
  let samples = [];
  let turns = []; // {t, u, x, kind}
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

  const H = () => el.clientHeight || window.innerHeight || 800;
  const gain = () => SHOT.BACK / (SHOT.SWING * H()); // metres of cue per pixel of hand
  const pct = (v) => `${clamp(v / SHOT.MAX, 0, 1) * 100}%`;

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
    steady = clamp(k, 0, 1);
    if (steady >= 1 && !focusSent) {
      focusSent = true;
      buzz([30, 40, 30]);
    }
    if (steady < 1) focusSent = false;
    o.onSteady?.(steady, steady >= 1 ? 'focus' : state);
  }

  function reset() {
    touch = null;
    samples = [];
    turns = [];
    dir = 0;
    ext = null;
    lastBackLen = null;
    peak = 0;
    feathers = [];
    focusSent = false;
    setU(SHOT.GAP);
    startU = u;
    lastTickU = u;
    steadyTo(0);
    drawMeter(0);
  }

  // A completed back turn: one practice stroke. Even length and a straight line close
  // the target; an uneven or crooked one opens it again.
  function onBackTurn(turn) {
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
    }
    peak = 0;
    drawMeter(0);
  }

  function strike(tc) {
    // straightness of the final push: sideways drift per unit of push
    const backs = turns.filter((x) => x.kind === 'back');
    const lb = backs.length ? backs[backs.length - 1] : { t: samples[0].t, u: Math.max(...samples.map((s) => s.u)), x: samples[0].x };
    // Power: the hand's speed through the last part of the final push. The window never
    // reaches back past the start of that push, so a short fast push is not averaged with
    // the moment the hand turned round.
    const raw = clamp(speedAt(samples, tc, clamp(tc - lb.t, 12, SHOT.WINDOW)), 0, SHOT.MAX * 1.1);
    const pushPx = Math.max(20, (lb.u - 0) / gain());
    const drift = clamp((samples[samples.length - 1].x - lb.x) / pushPx, -0.6, 0.6);
    const out = {
      raw,
      speed: Math.min(SHOT.MAX, raw),
      drift,
      settle: steady,
      focus: steady >= 1,
      feathers: backs.length,
      pull: Math.max(0.03, lb.u),
    };
    buzz(Math.round(22 + 45 * clamp(raw / SHOT.MAX, 0, 1)));
    o.onStrike?.(out);
  }

  el.addEventListener('pointerdown', (e) => {
    if (!active || touch) return;
    if (e.target.closest('button')) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    touch = { id: e.pointerId, y0: e.clientY, u0: u };
    const t = now();
    samples.push({ t, u, x: e.clientX });
    lastMoveT = t;
    buzz(12); // the hand is on the cue
    el.classList.add('held');
  });

  el.addEventListener('pointermove', (e) => {
    if (!active || !touch || e.pointerId !== touch.id) return;
    const t = now();
    const prev = samples[samples.length - 1];
    let nu = clamp(touch.u0 + (e.clientY - touch.y0) * gain(), -0.05, SHOT.BACK);
    lastMoveT = t;

    // Through the ball: the tip reaches it going forward.
    if (prev && prev.u > 0 && nu <= 0) {
      const tc = prev.t + (prev.u / Math.max(1e-6, prev.u - nu)) * (t - prev.t);
      samples.push({ t: tc, u: 0, x: e.clientX });
      const lb = turns.filter((x) => x.kind === 'back').pop();
      const v = speedAt(samples, tc, lb ? clamp(tc - lb.t, 12, SHOT.WINDOW) : SHOT.WINDOW);
      if (v >= SHOT.MIN_STRIKE) {
        setU(0);
        active = false;
        touch = null;
        el.classList.remove('held');
        strike(tc);
        return;
      }
      // too slow to strike: the tip comes to rest against the ball
      touch = { id: touch.id, y0: e.clientY, u0: 0 };
      nu = 0;
    }
    if (nu < 0) {
      // the tip cannot pass through the ball without striking it
      touch = { id: touch.id, y0: e.clientY, u0: 0 };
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

    // live speed while coming forward
    const live = dir < 0 ? Math.max(0, speedAt(samples, t, 50)) : 0;
    if (live > peak) peak = live;
    drawMeter(live);

    // the feel of the cue sliding through the bridge
    if (Math.abs(nu - lastTickU) > 0.04) {
      lastTickU = nu;
      buzz(12);
    }
    setU(nu);
  });

  const lift = (e) => {
    if (!touch || e.pointerId !== touch.id) return;
    touch = null;
    el.classList.remove('held');
    drawMeter(0);
  };
  el.addEventListener('pointerup', lift);
  el.addEventListener('pointercancel', lift);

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
    get active() {
      return active;
    },
  };
}
