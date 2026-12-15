// The stroke, as the spec describes it. The right thumb works a tall pad like a cue arm:
// pull down to draw the cue back, push up through the start line to strike. Practice
// strokes (feathering) are measured for length, tempo and straightness. Holding still for
// the focus window locks focus with a click; holding much longer loses it. The backswing
// sets the range of power and the speed of the push sets how much of it is used.
// The left thumb sets where the tip meets the cue ball on a small disc.

const now = () => performance.now();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const FORGIVENESS = {
  learner: { name: 'Learner', err: 0.3 },
  club: { name: 'Club', err: 0.65 },
  real: { name: 'Real', err: 1 },
};

export const MAX_PULL = 0.3; // metres of backswing at the bottom of the pad
const MIN_SPEED = 0.35; // m/s, the softest touch
const MAX_SPEED = 9.5; // m/s, a hard break
const LINE_PX = 14; // the strike line sits this far above where the thumb lands

// Range of cue speed for a backswing of b (0..1 of the pad).
export const rangeFor = (b) => MIN_SPEED + (MAX_SPEED - MIN_SPEED) * Math.pow(clamp(b, 0, 1), 1.2);

export function createStroke(o) {
  const { pad, knob, gauge, gaugeRange, gaugeFill, focusRing, settings, buzz } = o;
  let s = null; // the stroke in progress
  let enabled = false;

  const padW = () => pad.clientWidth || 90;
  // Thumb travel for a full backswing: a short, comfortable thumb stroke.
  const travel = () => Math.min((pad.clientHeight || 220) * 0.4, 75);
  const lineP = () => LINE_PX / travel();
  // The strike line sits a little above where the thumb lands, so practice strokes that
  // come back to the start do not fire the shot by accident.
  const anchor = (px) => {
    for (const el of [knob, focusRing]) el.style.top = px == null ? '' : `${px}px`;
    line.style.top = px == null ? '' : `${px - LINE_PX}px`;
  };
  const line = pad.querySelector('.pad-line');

  function reset() {
    s = null;
    pad.classList.remove('active', 'focused', 'lost');
    knob.style.transform = 'translateY(0px)';
    focusRing.className = 'focus-ring';
    anchor(null);
    o.onHold?.(null);
    setGauge(0, 0);
    o.onPull?.(0, 0);
  }
  function setGauge(range, value) {
    gaugeRange.style.height = `${(range / MAX_SPEED) * 100}%`;
    gaugeFill.style.height = `${(value / MAX_SPEED) * 100}%`;
    gauge.dataset.value = value ? `${value.toFixed(1)} m/s` : range ? `up to ${range.toFixed(1)}` : '';
  }

  pad.addEventListener('pointerdown', (e) => {
    if (!enabled || s) return;
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    const t = now();
    s = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      samples: [{ t, x: e.clientX, y: e.clientY, p: 0 }],
      turns: [], // turning points {t, p, x, kind:'back'|'fwd'}
      dir: 1, // the first move is taken as going back
      ext: { t, p: 0, x: e.clientX }, // furthest point in the current direction
      lastTickP: 0,
      stillSince: t,
      stillX: e.clientX,
      stillY: e.clientY,
      focus: false,
      lost: false,
      maxBack: 0,
      lastMoveT: t,
    };
    pad.classList.add('active');
    // the strike line starts where the thumb lands
    anchor(e.clientY - pad.getBoundingClientRect().top);
    buzz(14); // the thumb is on the cue
    o.onStart?.();
  });

  pad.addEventListener('pointermove', (e) => {
    if (!s || e.pointerId !== s.id) return;
    const t = now();
    const T = travel();
    const p = (e.clientY - s.y0) / T; // 0 at the start, 1 at full backswing
    const prev = s.samples[s.samples.length - 1];
    s.samples.push({ t, x: e.clientX, y: e.clientY, p });
    if (s.samples.length > 400) s.samples.splice(0, 100);

    // Sliding the thumb off the side of the pad cancels the shot.
    const r = pad.getBoundingClientRect();
    if (e.clientX < r.left - padW() * 0.6 || e.clientX > r.right + padW() * 0.6) {
      buzz([20, 40, 20]);
      o.onCancel?.('Slid off the pad: shot cancelled.');
      reset();
      return;
    }

    // Turning points mark the ends of each practice stroke. A small dead band keeps a
    // shaky thumb from counting as a turn.
    const HYST = 0.025;
    if (s.dir > 0) {
      if (p >= s.ext.p) s.ext = { t, p, x: e.clientX };
      else if (s.ext.p - p > HYST) {
        if (s.ext.p > 0.02) s.turns.push({ ...s.ext, kind: 'back' });
        s.dir = -1;
        s.ext = { t, p, x: e.clientX };
      }
    } else {
      if (p <= s.ext.p) s.ext = { t, p, x: e.clientX };
      else if (p - s.ext.p > HYST) {
        s.turns.push({ ...s.ext, kind: 'fwd' });
        s.dir = 1;
        s.ext = { t, p, x: e.clientX };
      }
    }
    if (p > s.maxBack) s.maxBack = p;

    // Ticks as the cue goes back, like the feel of a cue sliding through the bridge.
    // Phone motors barely register pulses under about 10 ms, so each tick is a firm 12 ms.
    if (Math.abs(p - s.lastTickP) > 0.12) {
      s.lastTickP = p;
      if (p > 0) buzz(12);
    }

    // Holding still: focus.
    if (Math.hypot(e.clientX - s.stillX, e.clientY - s.stillY) > 4) {
      s.stillX = e.clientX;
      s.stillY = e.clientY;
      s.stillSince = t;
      if (s.lost) {
        s.lost = false;
        pad.classList.remove('lost');
        focusRing.classList.remove('lost');
      }
    }

    const back = Math.max(0, p);
    const lastBack = lastBackDepth(s, p);
    setGauge(rangeFor(lastBack), 0);
    knob.style.transform = `translateY(${clamp(p, -0.15, 1.1) * T}px)`;
    o.onPull?.(clamp(back, 0, 1.1) * MAX_PULL, rangeFor(lastBack));

    // Crossing the start line going forward, after a real backswing, is the strike.
    s.lastMoveT = t;
    if (p < -lineP() && prev.p >= -lineP() && lastBack > 0.03) {
      deliver(t, p);
      return;
    }
    // Once the aim circle has closed (focus), a quick flick forward is enough: the thumb
    // need not reach the line.
    if (s.focus && s.dir < 0 && lastBack > 0.05 && lastBack - p > Math.min(0.2, lastBack * 0.5)) {
      const rec = s.samples.filter((q) => q.t >= t - 45);
      const v0 = rec[0] || prev;
      const vf = (v0.p - p) / Math.max(0.008, (t - v0.t) / 1000);
      if (vf > 2.5) deliver(t, p);
    }
  });

  // Focus is timed even while the thumb does not move, so it runs on a clock.
  setInterval(() => {
    if (!s) return;
    // Easing the thumb back up and pausing lowers the power to where the thumb rests.
    const last = s.samples[s.samples.length - 1];
    if (s.dir < 0 && now() - s.lastMoveT >= 220 && last.p > 0.03 && last.p < lastBackDepth(s, last.p) - 0.04) {
      s.turns.push({ t: last.t, p: last.p, x: last.x, kind: 'fwd' });
      s.dir = 1;
      s.ext = { t: last.t, p: last.p, x: last.x };
      setGauge(rangeFor(last.p), 0);
      o.onPull?.(clamp(last.p, 0, 1.1) * MAX_PULL, rangeFor(last.p));
      buzz(14);
    }
    const held = (now() - s.stillSince) / 1000;
    const win = settings().focusWindow;
    if (!s.focus && !s.lost && held >= win && s.maxBack > 0.03) {
      s.focus = true;
      pad.classList.add('focused');
      focusRing.classList.add('on');
      buzz([35, 45, 35]); // the aim circle has closed: flick forward

      o.onFocus?.(true);
    }
    if (s.focus && held >= win * 2.5) {
      s.focus = false;
      s.lost = true;
      pad.classList.remove('focused');
      pad.classList.add('lost');
      focusRing.classList.remove('on');
      focusRing.classList.add('lost');
      buzz([20, 60, 20]);
      o.onFocus?.(false, true);
    }
    // How far the aim circle has closed: 0 as the thumb settles back, 1 at focus.
    o.onHold?.(s.focus ? 1 : s.maxBack > 0.03 && !s.lost ? clamp(held / win, 0, 1) : 0, s.focus, s.lost);
  }, 50);

  const end = (e) => {
    if (!s || e.pointerId !== s.id) return;
    // A thumb that lifts while pushing forward fast, most of the way to the line, is a
    // flick through the ball: strike. A slow lift, or a lift while still, cancels.
    const t = now();
    const last = s.samples[s.samples.length - 1];
    const back = lastBackDepth(s, last.p);
    const recent = s.samples.filter((q) => q.t >= t - 60);
    const v = recent.length > 1 ? (recent[0].p - last.p) / Math.max(0.016, (last.t - recent[0].t) / 1000) : 0;
    const flick = s.focus ? back > 0.05 && last.p < back * 0.85 && v > 1.5 : back > 0.08 && last.p < back * 0.5 && v > 2;
    if (e.type === 'pointerup' && s.dir < 0 && flick && t - s.lastMoveT < 60) {
      deliver(t, Math.min(last.p, -lineP() - 0.001));
      return;
    }
    const pulled = back > 0.08;
    reset();
    o.onCancel?.(pulled ? 'Push your thumb up past the line to strike. Lift off to cancel.' : null);
  };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);

  // The deepest point of the final backswing (the last back turning point, or the
  // current depth if the thumb is still going back).
  function lastBackDepth(st, p) {
    const backs = st.turns.filter((x) => x.kind === 'back');
    if (st.dir > 0) return Math.max(0, st.ext.p, p);
    return backs.length ? Math.max(0, backs[backs.length - 1].p) : Math.max(0, st.maxBack);
  }

  function deliver(t, p) {
    const st = s;
    const backs = st.turns.filter((x) => x.kind === 'back');
    const lastBack = backs.length ? backs[backs.length - 1] : { t: st.ext.t, p: st.maxBack, x: st.ext.x };
    const b = Math.max(0.03, lastBack.p);
    const range = rangeFor(b);
    // Push speed near the line (last 45 ms) and over the whole delivery.
    const recent = st.samples.filter((q) => q.t >= t - 45);
    const first = recent[0] || st.samples[st.samples.length - 2];
    const vInst = (first.p - p) / Math.max(0.008, (t - first.t) / 1000); // pad-heights per second
    const vAvg = (lastBack.p - p) / Math.max(0.03, (t - lastBack.t) / 1000);
    const ref = b / 0.13; // delivering the backswing in 0.13 s uses the full range
    let frac = clamp(vInst / ref, 0.06, 1.15);
    const smooth = clamp((vAvg * 1.45) / ref, 0.06, 1.15);
    // Focus damps a jerky finish toward the pace of the whole delivery.
    if (st.focus) frac = frac + (smooth - frac) * 0.6;
    const speed = range * frac;

    // Straightness of the delivery: sideways drift per unit of push.
    const dx = st.samples[st.samples.length - 1].x - lastBack.x;
    const dyPx = (lastBack.p - p) * travel();
    const drift = clamp(dx / Math.max(20, dyPx), -0.6, 0.6);

    // Settle: how even the practice strokes were.
    const recentTurns = st.turns.filter((x) => x.t > t - 4000);
    const backsR = recentTurns.filter((x) => x.kind === 'back');
    const fwdsR = recentTurns.filter((x) => x.kind === 'fwd');
    let settle = 0.35; // a stab with no practice strokes
    let feathers = backsR.length;
    if (backsR.length >= 2) {
      const lens = backsR.map((x, i) => x.p - (fwdsR[i] ? fwdsR[i].p : 0));
      const gaps = backsR.slice(1).map((x, i) => x.t - backsR[i].t);
      const cv = (a) => {
        const m = a.reduce((u, v) => u + v, 0) / a.length;
        const sd = Math.sqrt(a.reduce((u, v) => u + (v - m) ** 2, 0) / a.length);
        return m > 0 ? sd / m : 1;
      };
      const xs = recentTurns.map((x) => x.x);
      const wobble = (Math.max(...xs) - Math.min(...xs)) / padW();
      settle = clamp(1 - cv(lens) * 1.1 - (gaps.length > 1 ? cv(gaps) : 0.25) * 0.9 - wobble * 0.8, 0, 1);
    } else if (backsR.length === 1) settle = 0.55;

    const out = { speed, range, frac, drift, settle, focus: st.focus, feathers, pull: b * MAX_PULL };
    buzz(Math.round(20 + 50 * clamp(speed / MAX_SPEED, 0, 1)));
    reset();
    o.onShot?.(out);
  }

  return {
    enable(on) {
      enabled = on;
      pad.classList.toggle('disabled', !on);
      if (!on && s) reset();
    },
    get busy() {
      return !!s;
    },
    cancel: reset,
  };
}

// Turns a stroke into the shot actually played, with the errors the settings allow.
export function applyErrors(stroke, aim, tip, cfg, rand = Math.random) {
  const g = () => {
    let u = 0;
    let v = 0;
    while (!u) u = rand();
    while (!v) v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const k = FORGIVENESS[cfg.forgiveness]?.err ?? 0.65;
  const focusK = stroke.focus ? 0.45 : 1;
  const sigma = k * (0.12 + 0.32 * (1 - stroke.settle)) * focusK; // degrees
  const aimErr = g() * sigma + stroke.drift * 5 * k;
  let speed = stroke.speed * (1 + g() * 0.03 * k * focusK);
  let side = tip.side + g() * 0.025 * k * focusK;
  let height = tip.height + g() * 0.025 * k * focusK;
  let angle = aim + (aimErr * Math.PI) / 180;
  let miscue = false;
  const r = Math.hypot(tip.side, tip.height);
  if (r > 0.5) {
    const p = clamp((r - 0.5) / 0.12, 0, 1) * (0.3 + 0.7 * k) * (stroke.focus ? 0.7 : 1);
    if (rand() < p) {
      miscue = true;
      speed *= 0.3;
      angle += ((rand() - 0.5) * 8 * Math.PI) / 180;
      side *= 0.2;
      height *= 0.2;
    }
  }
  return { shot: { angle, speed, side, height }, aimErr, miscue };
}

// The tip disc: where on the cue ball the tip will strike. Double-tap centres it.
export function createTipDisc(el, dot, onChange) {
  let side = 0;
  let height = 0;
  let lastTap = 0;
  const MAX = 0.62;
  const draw = () => {
    dot.style.left = `${50 + side * 50}%`;
    dot.style.top = `${50 - height * 50}%`;
    el.classList.toggle('danger', Math.hypot(side, height) > 0.5);
  };
  const setFrom = (e) => {
    const r = el.getBoundingClientRect();
    let x = ((e.clientX - r.left) / r.width) * 2 - 1;
    let y = -(((e.clientY - r.top) / r.height) * 2 - 1);
    const m = Math.hypot(x, y);
    if (m > MAX) {
      x *= MAX / m;
      y *= MAX / m;
    }
    side = x;
    height = y;
    draw();
    onChange(side, height);
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const t = performance.now();
    if (t - lastTap < 300) {
      side = height = 0;
      draw();
      onChange(0, 0);
      lastTap = 0;
      return;
    }
    lastTap = t;
    setFrom(e);
  });
  el.addEventListener('pointermove', (e) => {
    if (el.hasPointerCapture(e.pointerId)) setFrom(e);
  });
  draw();
  return {
    get side() {
      return side;
    },
    get height() {
      return height;
    },
    set(sd, h) {
      side = sd;
      height = h;
      draw();
    },
  };
}

// The aim wheel: drag sideways to turn the aim. Fine mode turns it a fifth as fast.
export function createAimWheel(el, ribs, fineBtn, nudgeL, nudgeR, onDelta, buzz) {
  let fine = false;
  let last = null;
  let acc = 0;
  let offset = 0;
  fineBtn.addEventListener('click', () => {
    fine = !fine;
    fineBtn.setAttribute('aria-pressed', String(fine));
  });
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    last = e.clientX;
  });
  el.addEventListener('pointermove', (e) => {
    if (last == null || !el.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - last;
    last = e.clientX;
    const deg = dx * (fine ? 0.012 : 0.07);
    onDelta(-deg);
    offset += dx;
    ribs.style.backgroundPositionX = `${offset}px`;
    acc += Math.abs(dx);
    if (acc > 14) {
      acc = 0;
      buzz(6);
    }
  });
  const up = () => {
    last = null;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  const repeat = (btn, deg) => {
    let timer = null;
    const go = () => onDelta(deg * (fine ? 0.25 : 1));
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      go();
      buzz(8);
      let n = 0;
      timer = setInterval(() => {
        n++;
        if (n > 5) go();
      }, 60);
    });
    const stop = () => clearInterval(timer);
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointerleave', stop);
    btn.addEventListener('pointercancel', stop);
  };
  repeat(nudgeL, 0.1);
  repeat(nudgeR, -0.1);
}
