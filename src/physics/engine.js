// J Pool physics engine. Standalone: no graphics, no DOM, so it runs in tests and on any phone.
//
// Units are metres, seconds and radians. Physics frame: x along the table, y across it,
// z up. The cloth is the plane z = 0 and ball centres sit at z = R.
//
// Model (after Leckie & Greenspan and pooltool by Evan Kiefl):
//  - each ball slides, then rolls, then stops; side spin (about z) wears off on its own
//  - cue strike is an instant impulse at the tip contact point, with squirt and a small
//    effective cue elevation that gives swerve with side (the cue is level for the player)
//  - ball to ball and ball to cushion contacts are impulses with friction, so cut throw,
//    spin transfer and side off the cushion come out of the same equations
// Time advances in fixed small steps; inside each step collisions are found exactly
// (time of impact for straight-line motion), so the result is deterministic.

import TUNED from './tuned.js';

export const DEFAULT_PARAMS = {
  g: 9.81,
  mass: 0.17, // kg, American ball
  muSlide: 0.2, // cloth sliding friction
  muRoll: 0.01, // rolling resistance
  muSpin: 0.0127, // spinning (side spin about the vertical) friction
  eBall: 0.95, // ball to ball restitution
  muBall: 0.06, // ball to ball friction (gives throw)
  eCushion: 0.9, // cushion restitution along the true contact normal
  muCushion: 0.2, // cushion friction
  cueMass: 0.54, // kg
  eTip: 0.75, // tip restitution
  squirt: 0.035, // radians of cue ball deflection per unit of side (side measured in R)
  swerveDeg: 3, // effective cue elevation used for swerve only
  pocketForgive: 0, // metres added to the drop radius (forgiveness setting)
  dt: 1 / 2000,
  frameDt: 1 / 120,
  maxTime: 40,
};

const EPS = 1e-9;

export function makeBall(id, x, y, extra = {}) {
  return { id, x, y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0, q: [0, 0, 0, 1], on: true, ...extra };
}

export function cloneBalls(balls) {
  return balls.map((b) => ({ ...b, q: b.q.slice() }));
}

// ---------- table collision geometry ----------
// Built from a table preset (see src/dims.js). Cushion noses and jaws are line segments
// treated as capsules of radius R for the ball centre; jaw tips are the segment ends.
export function tableGeometry(d) {
  const L2 = d.playLength / 2;
  const W2 = d.playWidth / 2;
  const cw = d.cushionWidth;
  const Xi = L2 + cw;
  const Zi = W2 + cw;
  const a = d.cornerMouth / Math.SQRT2;
  const jaw = cw * (d.jawLean ?? 0.6);
  const sideBack = d.sideMouth / 2 + (d.sideJawFlare ?? 0.006);
  const seg = [];
  const add = (ax, ay, bx, by, kind) => seg.push(segment(ax, ay, bx, by, kind));
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      add(sx * (d.sideMouth / 2), sy * W2, sx * (L2 - a), sy * W2, 'nose');
      add(sx * (L2 - a), sy * W2, sx * (L2 - a + jaw), sy * Zi, 'jaw');
      add(sx * (d.sideMouth / 2), sy * W2, sx * sideBack, sy * Zi, 'jaw');
      add(sx * L2, sy * (W2 - a), sx * Xi, sy * (W2 - a + jaw), 'jaw');
    }
    add(sx * L2, -(W2 - a), sx * L2, W2 - a, 'nose');
  }
  const co = d.cornerOffset ?? 0.02;
  const so = d.sideOffset ?? 0.065;
  const pockets = [];
  for (const sy of [1, -1]) {
    pockets.push({ x: -(L2 + co), y: sy * (W2 + co), r: d.cornerHole, kind: 'corner' });
    pockets.push({ x: 0, y: sy * (W2 + so), r: d.sideHole, kind: 'side' });
    pockets.push({ x: L2 + co, y: sy * (W2 + co), r: d.cornerHole, kind: 'corner' });
  }
  // Points a little inside each mouth, for aiming at a pocket.
  for (const p of pockets) {
    if (p.kind === 'corner') {
      p.aimX = Math.sign(p.x) * (L2 - 0.25 * a);
      p.aimY = Math.sign(p.y) * (W2 - 0.25 * a);
    } else {
      p.aimX = 0;
      p.aimY = Math.sign(p.y) * (W2 + 0.01);
    }
  }
  return {
    L2,
    W2,
    Xi,
    Zi,
    R: d.ballRadius,
    nose: d.noseHeight ?? d.cushionHeight * 0.9,
    segments: seg,
    pockets,
  };
}

function segment(ax, ay, bx, by, kind) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  return { ax, ay, bx, by, kind, dx: dx / len, dy: dy / len, len, nx: -dy / len, ny: dx / len };
}

// ---------- the cue strike ----------
// shot: { angle (rad, direction of aim in the table plane), speed (m/s a centre hit would
// give), side (-1..1 of R, + is right), height (-1..1 of R, + is top) }
export function strike(ball, shot, P = DEFAULT_PARAMS, R) {
  const A = (shot.side || 0) * R;
  const B = (shot.height || 0) * R;
  const th = ((P.swerveDeg || 0) * Math.PI) / 180;
  const m = P.mass;
  const M = P.cueMass;
  const I = 0.4 * m * R * R;
  // Squirt: side sends the cue ball slightly the other way (right side, ball goes left).
  const phi = shot.angle + P.squirt * (shot.side || 0);
  const fx = Math.cos(phi);
  const fy = Math.sin(phi);
  const sx = fy; // right of forward: f x z
  const sy = -fx;
  const V0 = (shot.speed * m * (1 / M + 1 / m)) / (1 + P.eTip);
  // Torque arm per unit impulse, Q x d, with the elevation's own draw term left out.
  const ca = Math.cos(th);
  const sa = Math.sin(th);
  const tz = A * ca;
  const tf = A * sa;
  const ts = -B * ca;
  const arm2 = tz * tz + tf * tf + ts * ts;
  const J = ((1 + P.eTip) * V0) / (1 / M + 1 / m + arm2 / I);
  const v = (J / m) * ca;
  ball.vx = v * fx;
  ball.vy = v * fy;
  ball.wx = (J / I) * (tf * fx + ts * sx);
  ball.wy = (J / I) * (tf * fy + ts * sy);
  ball.wz = (J / I) * tz;
  return ball;
}

// ---------- friction over a short time ----------
function friction(b, dt, R, P) {
  const g = P.g;
  const ux = b.vx - R * b.wy;
  const uy = b.vy + R * b.wx;
  const u = Math.hypot(ux, uy);
  if (u > 1e-6) {
    const du = 3.5 * P.muSlide * g * dt;
    if (u <= du) {
      // Slide ends within this step: carry the ball to pure rolling.
      const ts = u / (3.5 * P.muSlide * g);
      b.vx -= P.muSlide * g * (ux / u) * ts;
      b.vy -= P.muSlide * g * (uy / u) * ts;
      b.wx = -b.vy / R;
      b.wy = b.vx / R;
    } else {
      const k = P.muSlide * g * dt;
      const kw = (2.5 * P.muSlide * g * dt) / R;
      b.vx -= k * (ux / u);
      b.vy -= k * (uy / u);
      b.wx -= kw * (uy / u);
      b.wy += kw * (ux / u);
    }
  } else {
    const s = Math.hypot(b.vx, b.vy);
    if (s > 0) {
      const ns = Math.max(0, s - P.muRoll * g * dt);
      if (ns < 0.002) {
        b.vx = b.vy = 0;
      } else {
        b.vx *= ns / s;
        b.vy *= ns / s;
      }
    }
    b.wx = -b.vy / R;
    b.wy = b.vx / R;
  }
  if (b.wz !== 0) {
    const dw = ((2.5 * P.muSpin * g) / R) * dt;
    b.wz = Math.abs(b.wz) <= dw ? 0 : b.wz - Math.sign(b.wz) * dw;
  }
}

function isActive(b) {
  return b.on && (b.vx !== 0 || b.vy !== 0 || b.wx !== 0 || b.wy !== 0 || b.wz !== 0);
}

// ---------- time of impact ----------
function ballBallTOI(A, B, T, R) {
  const px = B.x - A.x;
  const py = B.y - A.y;
  const vx = B.vx - A.vx;
  const vy = B.vy - A.vy;
  const b = 2 * (px * vx + py * vy);
  if (b >= 0) return Infinity; // not closing
  const c = px * px + py * py - 4 * R * R;
  if (c <= 0) return 0;
  const a = vx * vx + vy * vy;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Infinity;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t <= T ? Math.max(0, t) : Infinity;
}

function pointTOI(px, py, vx, vy, cx, cy, r, T) {
  const dx = px - cx;
  const dy = py - cy;
  const b = 2 * (dx * vx + dy * vy);
  if (b >= 0) return Infinity;
  const c = dx * dx + dy * dy - r * r;
  if (c <= 0) return 0;
  const a = vx * vx + vy * vy;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Infinity;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t <= T ? Math.max(0, t) : Infinity;
}

function ballSegTOI(ball, s, T, R) {
  let best = Infinity;
  const s0 = (ball.x - s.ax) * s.nx + (ball.y - s.ay) * s.ny;
  const sv = ball.vx * s.nx + ball.vy * s.ny;
  if (s0 * sv < 0) {
    const side = Math.sign(s0);
    let t = Math.abs(s0) <= R ? 0 : (s0 - side * R) / -sv;
    if (t <= T) {
      const u = (ball.x + ball.vx * t - s.ax) * s.dx + (ball.y + ball.vy * t - s.ay) * s.dy;
      if (u >= 0 && u <= s.len) best = t;
    }
  }
  best = Math.min(best, pointTOI(ball.x, ball.y, ball.vx, ball.vy, s.ax, s.ay, R, T));
  best = Math.min(best, pointTOI(ball.x, ball.y, ball.vx, ball.vy, s.bx, s.by, R, T));
  return best;
}

// ---------- contact responses ----------
function cross(ax, ay, az, bx, by, bz) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function resolveBallBall(A, B, R, P) {
  let nx = B.x - A.x;
  let ny = B.y - A.y;
  const d = Math.hypot(nx, ny) || EPS;
  nx /= d;
  ny /= d;
  const vn = (A.vx - B.vx) * nx + (A.vy - B.vy) * ny;
  if (vn <= 0) return 0;
  const m = P.mass;
  const I = 0.4 * m * R * R;
  const Jn = ((1 + P.eBall) / 2) * m * vn;
  // Contact point velocities (3D); A's contact point is at +R n, B's at -R n.
  const wa = cross(A.wx, A.wy, A.wz, R * nx, R * ny, 0);
  const wb = cross(B.wx, B.wy, B.wz, -R * nx, -R * ny, 0);
  const rx = A.vx + wa[0] - (B.vx + wb[0]);
  const ry = A.vy + wa[1] - (B.vy + wb[1]);
  const rz = wa[2] - wb[2];
  const rn = rx * nx + ry * ny;
  let tx = rx - rn * nx;
  let ty = ry - rn * ny;
  let tz = rz;
  const ts = Math.hypot(tx, ty, tz);
  A.vx -= (Jn / m) * nx;
  A.vy -= (Jn / m) * ny;
  B.vx += (Jn / m) * nx;
  B.vy += (Jn / m) * ny;
  if (ts > 1e-9) {
    tx /= ts;
    ty /= ts;
    tz /= ts;
    const Jt = Math.min(P.muBall * Jn, (ts * m) / 7);
    // A gets -Jt t at +R n; B gets +Jt t at -R n.
    A.vx -= (Jt / m) * tx;
    A.vy -= (Jt / m) * ty;
    B.vx += (Jt / m) * tx;
    B.vy += (Jt / m) * ty;
    const ta = cross(R * nx, R * ny, 0, -Jt * tx, -Jt * ty, -Jt * tz);
    const tb = cross(-R * nx, -R * ny, 0, Jt * tx, Jt * ty, Jt * tz);
    A.wx += ta[0] / I;
    A.wy += ta[1] / I;
    A.wz += ta[2] / I;
    B.wx += tb[0] / I;
    B.wy += tb[1] / I;
    B.wz += tb[2] / I;
  }
  return vn;
}

function resolveCushion(b, s, R, P, nose) {
  // Closest point on the segment gives the horizontal normal N, pointing to the ball.
  let u = (b.x - s.ax) * s.dx + (b.y - s.ay) * s.dy;
  u = Math.max(0, Math.min(s.len, u));
  let Nx = b.x - (s.ax + s.dx * u);
  let Ny = b.y - (s.ay + s.dy * u);
  const dN = Math.hypot(Nx, Ny) || EPS;
  Nx /= dN;
  Ny /= dN;
  const vN = b.vx * Nx + b.vy * Ny;
  if (vN >= 0) return 0;
  const m = P.mass;
  const I = 0.4 * m * R * R;
  // The cushion nose touches the ball above its centre: contact at r = R(-cos a N + sin a z).
  const sinA = Math.max(-0.9, Math.min(0.9, (nose - R) / R));
  const cosA = Math.sqrt(1 - sinA * sinA);
  const rx = -R * cosA * Nx;
  const ry = -R * cosA * Ny;
  const rz = R * sinA;
  // Normal along the line of centres (into the ball), n3 = cos a N - sin a z.
  const n3x = cosA * Nx;
  const n3y = cosA * Ny;
  const n3z = -sinA;
  const wr = cross(b.wx, b.wy, b.wz, rx, ry, rz);
  const cx = b.vx + wr[0];
  const cy = b.vy + wr[1];
  const cz = wr[2];
  const vn3 = b.vx * n3x + b.vy * n3y; // centre velocity along n3 (no vertical motion)
  // Restitution falls a little at high speed, as real rubber does.
  const e = P.eCushion - 0.025 * Math.min(4, Math.abs(vN));
  const Jn = -(1 + e) * m * vn3;
  const cn = cx * n3x + cy * n3y + cz * n3z;
  let tx = cx - cn * n3x;
  let ty = cy - cn * n3y;
  let tz = cz - cn * n3z;
  const ts = Math.hypot(tx, ty, tz);
  b.vx += (Jn / m) * n3x;
  b.vy += (Jn / m) * n3y;
  if (ts > 1e-9) {
    tx /= ts;
    ty /= ts;
    tz /= ts;
    const Jt = Math.min(P.muCushion * Jn, (2 * ts * m) / 7);
    b.vx -= (Jt / m) * tx;
    b.vy -= (Jt / m) * ty;
    const tq = cross(rx, ry, rz, -Jt * tx, -Jt * ty, -Jt * tz);
    b.wx += tq[0] / I;
    b.wy += tq[1] / I;
    b.wz += tq[2] / I;
  }
  return -vN;
}

// ---------- orientation ----------
function spinQuat(b, dt) {
  const [qx, qy, qz, qw] = b.q;
  const h = 0.5 * dt;
  const x = qx + h * (b.wx * qw + b.wy * qz - b.wz * qy);
  const y = qy + h * (b.wy * qw + b.wz * qx - b.wx * qz);
  const z = qz + h * (b.wz * qw + b.wx * qy - b.wy * qx);
  const w = qw + h * (-b.wx * qx - b.wy * qy - b.wz * qz);
  const n = Math.hypot(x, y, z, w);
  b.q[0] = x / n;
  b.q[1] = y / n;
  b.q[2] = z / n;
  b.q[3] = w / n;
}

// ---------- the simulation ----------
// Runs until every ball is still (or maxTime). Returns events and, when asked, frames for
// playback: one Float32Array per frame with [x, y, qx, qy, qz, qw, on] per ball.
export function simulate(balls, geom, P = DEFAULT_PARAMS, opts = {}) {
  const R = geom.R;
  const dt = P.dt;
  const record = opts.record !== false;
  const frameDt = opts.frameDt || P.frameDt;
  const maxTime = opts.maxTime || P.maxTime;
  const trace = opts.trace; // ball id to trace (array of [t, x, y])
  const traceStride = opts.traceStride || 0.01;
  const stopAt = opts.stopAt; // (events, t) => true to stop early
  const n = balls.length;
  const events = [];
  const frames = [];
  const snap = () => {
    const f = new Float32Array(n * 7);
    for (let i = 0; i < n; i++) {
      const b = balls[i];
      f.set([b.x, b.y, b.q[0], b.q[1], b.q[2], b.q[3], b.on ? 1 : 0], i * 7);
    }
    frames.push(f);
  };
  if (record) snap();
  let t = 0;
  let nextFrame = frameDt;
  let nextTrace = 0;
  // trace: one ball id, or an array of ids (then result.traces[id] holds each path).
  const traceIds = trace == null ? [] : Array.isArray(trace) ? trace : [trace];
  const traceBalls = traceIds.map((id) => balls.find((b) => b.id === id)).filter(Boolean);
  const traces = {};
  const tracePush = (tt) => {
    for (const b of traceBalls) (traces[b.id] ||= []).push([tt, b.x, b.y]);
  };
  if (traceBalls.length) tracePush(0);
  const traceBall = traceBalls[0];
  let steps = 0;
  const maxSteps = Math.ceil(maxTime / dt);
  const segs = geom.segments;
  const pockets = geom.pockets;
  const forgive = P.pocketForgive || 0;

  while (steps++ < maxSteps) {
    let any = false;
    for (const b of balls) {
      if (isActive(b)) {
        any = true;
        friction(b, dt, R, P);
      }
    }
    if (!any) break;

    // Sweep through this step, stopping at each contact in time order.
    let rem = dt;
    for (let iter = 0; iter < 64 && rem > 0; iter++) {
      let tBest = rem;
      let hit = null;
      for (let i = 0; i < n; i++) {
        const A = balls[i];
        if (!A.on) continue;
        const moving = A.vx !== 0 || A.vy !== 0;
        if (moving) {
          for (const s of segs) {
            const tc = ballSegTOI(A, s, tBest, R);
            if (tc < tBest || (!hit && tc <= tBest)) {
              tBest = tc;
              hit = { kind: 'cushion', A, s };
            }
          }
        }
        for (let j = i + 1; j < n; j++) {
          const B = balls[j];
          if (!B.on) continue;
          if (!moving && B.vx === 0 && B.vy === 0) continue;
          const tc = ballBallTOI(A, B, tBest, R);
          if (tc < tBest || (!hit && tc <= tBest)) {
            tBest = tc;
            hit = { kind: 'ball', A, B };
          }
        }
      }
      for (const b of balls) {
        if (b.on && (b.vx !== 0 || b.vy !== 0)) {
          b.x += b.vx * tBest;
          b.y += b.vy * tBest;
        }
      }
      rem -= tBest;
      if (!hit) break;
      if (hit.kind === 'ball') {
        if (opts.onContact && !events.some((e) => e.type === 'ball')) opts.onContact(hit.A, hit.B);
        const sp = resolveBallBall(hit.A, hit.B, R, P);
        if (sp > 0) events.push({ type: 'ball', t: t + dt - rem, i: hit.A.id, j: hit.B.id, speed: sp });
      } else {
        const sp = resolveCushion(hit.A, hit.s, R, P, geom.nose);
        if (sp > 0) events.push({ type: hit.s.kind === 'jaw' ? 'jaw' : 'cushion', t: t + dt - rem, i: hit.A.id, speed: sp });
      }
    }
    t += dt;

    // Pockets, and a guard for anything that slipped behind the cushions.
    for (const b of balls) {
      if (!b.on || (b.vx === 0 && b.vy === 0)) continue;
      let k = -1;
      for (let p = 0; p < pockets.length; p++) {
        const pk = pockets[p];
        const dx = b.x - pk.x;
        const dy = b.y - pk.y;
        if (dx * dx + dy * dy < (pk.r + forgive) ** 2) {
          k = p;
          break;
        }
      }
      if (k < 0 && (Math.abs(b.x) > geom.Xi || Math.abs(b.y) > geom.Zi)) {
        let best = Infinity;
        pockets.forEach((pk, p) => {
          const dd = Math.hypot(b.x - pk.x, b.y - pk.y);
          if (dd < best) {
            best = dd;
            k = p;
          }
        });
      }
      if (k >= 0) {
        const sp = Math.hypot(b.vx, b.vy);
        b.on = false;
        b.pocket = k;
        b.x = pockets[k].x;
        b.y = pockets[k].y;
        b.vx = b.vy = b.wx = b.wy = b.wz = 0;
        events.push({ type: 'pocket', t, i: b.id, pocket: k, speed: sp });
      }
    }
    for (const b of balls) if (b.on && (b.wx || b.wy || b.wz)) spinQuat(b, dt);

    if (record && t >= nextFrame) {
      snap();
      nextFrame += frameDt;
    }
    if (traceBall && t >= nextTrace) {
      tracePush(t);
      nextTrace += traceStride;
    }
    if (stopAt && stopAt(events, t, balls)) break;
  }
  if (record) snap();
  if (traceBall) tracePush(t);
  return { events, frames, frameDt, duration: t, balls, trace: traceBall ? traces[traceBall.id] : [], traces };
}

// Small seeded random, so a shot with the same inputs and seed plays the same everywhere.
export function seeded(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export function gauss(rand) {
  const u = Math.max(1e-12, rand());
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Physics settings for a table preset, with any overrides (forgiveness, tuning).
export function paramsFor(d, overrides = {}) {
  return { ...DEFAULT_PARAMS, ...TUNED, mass: d.ballMass || DEFAULT_PARAMS.mass, ...(d.physics || {}), ...overrides };
}
