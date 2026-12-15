// Reference shots the physics is scored against. Each has a target from real tables or
// from billiards physics, a tolerance, and where the number comes from. The loop in
// tests/loop.mjs tunes the engine's settings to lower the total score, so these targets
// need a real player's eye: if a target is wrong, the loop will happily learn it.
import { PRESETS } from '../src/dims.js';
import { tableGeometry, makeBall, simulate, strike, paramsFor, cloneBalls } from '../src/physics/engine.js';

const d = PRESETS.american9;
const geom = tableGeometry(d);
const R = geom.R;
const deg = (r) => (r * 180) / Math.PI;
const ang = (x, y) => Math.atan2(y, x);

function firstEvent(res, type, i) {
  return res.events.find((e) => e.type === type && (i == null || e.i === i || e.j === i));
}

// Velocity of a ball just after the first ball-ball contact: re-run and stop there.
function afterContact(balls, P, extraTime = 0) {
  let tHit = null;
  const res = simulate(cloneBalls(balls), geom, P, {
    record: false,
    stopAt: (ev, t) => {
      if (tHit == null && ev.some((e) => e.type === 'ball')) tHit = t;
      return tHit != null && t >= tHit + extraTime;
    },
  });
  return res;
}

export const SHOTS = [
  {
    id: 'stop-shot',
    name: 'Stop shot: a sliding cue ball with no spin hits a ball full and stops dead',
    source: 'Billiards physics (Alciatore, "The Illustrated Principles of Pool and Billiards", stop shot). Residual speed is about (1-e)/2 of the hit speed, e = 0.92-0.98 for phenolic balls.',
    unit: '% of hit speed left',
    target: 2.5,
    tol: 2,
    run(P) {
      const cue = makeBall(0, 0.1 - 2 * R - 0.005, 0, { vx: 2 });
      const ob = makeBall(1, 0.1, 0);
      const res = afterContact([cue, ob], P, 0.0005);
      const c = res.balls[0];
      return (100 * Math.hypot(c.vx, c.vy)) / 2;
    },
  },
  {
    id: 'ninety-rule',
    name: '90 degree rule: stun half-ball hit, cue ball and object ball part at about 90 degrees',
    source: 'Alciatore TP 3.1. Exactly 90 with perfectly elastic, frictionless balls; restitution and throw make real balls part a few degrees under (Alciatore TP A.4 and A.14). Target 86 is my estimate to check on a real table.',
    unit: 'degrees',
    target: 86,
    tol: 3,
    run(P) {
      const cue = makeBall(0, 0.1 - Math.sqrt(3) * R - 0.005, 0, { vx: 2 });
      const ob = makeBall(1, 0.1, R); // half-ball: centre offset by R
      const res = afterContact([cue, ob], P, 0.0005);
      const [c, o] = res.balls;
      let a = Math.abs(deg(ang(c.vx, c.vy) - ang(o.vx, o.vy)));
      if (a > 180) a = 360 - a;
      return a;
    },
  },
  {
    id: 'thirty-rule',
    name: '30 degree rule: rolling cue ball, half-ball hit, deflects about 30 degrees once it rolls again',
    source: 'Alciatore TP 3.3: about 30 degrees over a wide range of cut angles, 33.7 at an exact half-ball hit with ideal balls.',
    unit: 'degrees',
    target: 32,
    tol: 2.5,
    run(P) {
      const cue = makeBall(0, -0.6, 0, { vx: 1.5, wy: 1.5 / R }); // rolling
      const ob = makeBall(1, 0.1, R);
      const res = afterContact([cue, ob], P, 0.35);
      const c = res.balls[0];
      return Math.abs(deg(ang(c.vx, c.vy)));
    },
  },
  {
    id: 'cut-throw',
    name: 'Cut-induced throw: slow stun half-ball cut throws the object ball off line by a few degrees',
    source: 'Alciatore TP A.14 and his throw videos: about 3-5 degrees for a slow stun half-ball hit.',
    unit: 'degrees',
    target: 3.8,
    tol: 1.5,
    run(P) {
      const cue = makeBall(0, 0.1 - Math.sqrt(3) * R - 0.005, 0, { vx: 1 });
      const ob = makeBall(1, 0.1, R);
      const res = afterContact([cue, ob], P, 0.0005);
      const o = res.balls[1];
      // Without throw the object ball leaves along the line of centres, 30 degrees off;
      // throw pulls it toward the cue ball's line, so it leaves at less than 30.
      return 30 - Math.abs(deg(ang(o.vx, o.vy)));
    },
  },
  {
    id: 'slide-distance',
    name: 'Centre-ball hit at 2 m/s slides before it rolls',
    source: 'Physics: slide distance = 12 v^2 / (49 mu g) with cloth sliding friction mu about 0.2 (Marlow; Alciatore TP 4.1), about 0.5 m.',
    unit: 'm',
    target: 0.5,
    tol: 0.08,
    run(P) {
      const cue = makeBall(0, -1, 0);
      strike(cue, { angle: 0, speed: 2, side: 0, height: 0 }, P, R);
      const x0 = cue.x;
      const res = simulate([cue], geom, P, {
        record: false,
        stopAt: (ev, t, balls) => {
          const b = balls[0];
          return Math.abs(b.vx - R * b.wy) < 1e-4;
        },
      });
      return res.balls[0].x - x0;
    },
  },
  {
    id: 'roll-distance',
    name: 'A ball rolling at 1 m/s on a fast American cloth rolls about 5 m before stopping',
    source: 'Rolling resistance about 0.005-0.015 (Marlow, "The Physics of Pocket Billiards"; Alciatore). 0.01 gives 5.1 m. Check against your own table: a ball that just reaches the far cushion from the head string.',
    unit: 'm',
    target: 5,
    tol: 1.5,
    run(P) {
      // Measured in open space so cushions do not interfere: no table geometry.
      const g2 = { ...geom, segments: [], pockets: [], Xi: 1e9, Zi: 1e9 };
      const b = makeBall(0, 0, 0, { vx: 1, wy: 1 / R });
      const res = simulate([b], g2, P, { record: false });
      return res.balls[0].x;
    },
  },
  {
    id: 'cushion-rebound',
    name: 'Rolling ball straight into a cushion at 1.5 m/s comes back at about three quarters of its speed',
    source: 'Cushion restitution about 0.7-0.85 on a modern rail (Mathavan et al. 2010 measured cushion impacts; Alciatore quotes 0.7-0.8). Check: a firm ball should travel about 3 lengths on a good table.',
    unit: 'ratio',
    target: 0.75,
    tol: 0.08,
    run(P) {
      const b = makeBall(0, 0.5, 0, { vx: 1.5, wy: 1.5 / R });
      let done = false;
      const res = simulate([b], geom, P, {
        record: false,
        stopAt: (ev) => (done = ev.some((e) => e.type === 'cushion')),
      });
      const c = res.balls[0];
      return Math.abs(c.vx) / 1.5;
    },
  },
  {
    id: 'draw-falls-with-distance',
    name: 'Same draw stroke draws back less when the object ball is further away',
    source: 'Spec section 9; backspin wears off on the way to the object ball (Alciatore TP 4.2).',
    unit: 'near / far draw ratio',
    target: 2,
    tol: 1.2,
    run(P) {
      const draw = (gap) => {
        const cue = makeBall(0, -1, 0);
        const ob = makeBall(1, -1 + gap, 0);
        strike(cue, { angle: 0, speed: 4.5, side: 0, height: -0.5 }, P, R);
        const open = { ...geom, segments: [], pockets: [], Xi: 1e9, Zi: 1e9 }; // no cushions in the way
        const res = simulate([cue, ob], open, P, { record: false, trace: 0, traceStride: 0.005, maxTime: 8 });
        const hit = firstEvent(res, 'ball');
        if (!hit) return 0;
        // Furthest the cue ball comes back from the contact point.
        const back = Math.min(...res.trace.filter((p) => p[0] > hit.t).map((p) => p[1]));
        return Math.max(0, -1 + gap - 2 * R - back);
      };
      const near = draw(0.3);
      const far = draw(0.9);
      return far > 0.001 ? near / far : 10;
    },
  },
  {
    id: 'running-side',
    name: 'Running side widens the angle off a cushion (45 degrees in, half a tip of side)',
    source: 'Any player: running side lengthens the angle out of the cushion. The size (8 degrees, measured as the ball leaves the cushion) is my estimate to check on a real table.',
    unit: 'degrees wider',
    target: 8,
    tol: 6,
    run(P) {
      const out = (side) => {
        const cue = makeBall(0, -1.2, 0);
        // 45 degrees into the far long cushion (+y); for a ball going up and right,
        // right side is running side.
        strike(cue, { angle: Math.PI / 4, speed: 1.6, side, height: 0.3 }, P, R);
        let after = null;
        simulate([cue], geom, P, {
          record: false,
          stopAt: (ev, t, balls) => {
            const hit = ev.find((e) => e.type === 'cushion');
            if (hit && t > hit.t + 0.002) {
              after = balls[0];
              return true;
            }
            return false;
          },
        });
        return after ? deg(Math.atan2(after.vx, -after.vy)) : 0; // angle from the cushion normal
      };
      return out(0.5) - out(0);
    },
  },
  {
    id: 'swerve',
    name: 'Strong side with a level cue bends the cue ball gently over a long shot',
    source: 'Spec section 9 (swerve modelled in full). Real level-cue swerve is a few centimetres over a table length; this checks it curves at all and not wildly.',
    unit: 'cm of bend over 2 m',
    target: 3,
    tol: 2.5,
    run(P) {
      const g2 = { ...geom, segments: [], pockets: [], Xi: 1e9, Zi: 1e9 };
      const cue = makeBall(0, 0, 0);
      strike(cue, { angle: 0, speed: 2.5, side: 0.6, height: 0 }, P, R);
      const res = simulate([cue], g2, P, { record: false, trace: 0, traceStride: 0.002, maxTime: 3 });
      const pts = res.trace.filter((p) => p[1] <= 2);
      const end = pts[pts.length - 1];
      // Bend = how far the middle of the path sits off the straight line start to end.
      const mid = pts[Math.floor(pts.length / 2)];
      const lx = end[1];
      const ly = end[2];
      const L = Math.hypot(lx, ly);
      return Math.abs((mid[1] * ly - mid[2] * lx) / L) * 100;
    },
  },
  {
    id: 'straight-pot',
    name: 'Straight pot into a corner pocket from 1 m at medium pace goes in',
    source: 'Sanity check.',
    unit: 'potted (1 = yes)',
    target: 1,
    tol: 0.5,
    run(P) {
      const pk = geom.pockets.find((p) => p.x > 0 && p.y > 0);
      const ox = pk.aimX - 0.5;
      const oy = pk.aimY - 0.5;
      const cue = makeBall(0, ox - 0.5, oy - 0.5);
      const ob = makeBall(1, ox, oy);
      strike(cue, { angle: Math.PI / 4, speed: 2, side: 0, height: 0 }, P, R);
      const res = simulate([cue, ob], geom, P, { record: false });
      return res.events.some((e) => e.type === 'pocket' && e.i === 1) ? 1 : 0;
    },
  },
  {
    id: 'break-sanity',
    name: 'Hard break: everything stays on the table or in a pocket, nothing overlaps at rest',
    source: 'Sanity check of the engine (no tunneling or stuck balls).',
    unit: 'problems',
    target: 0,
    tol: 0.5,
    run(P) {
      const balls = rack9ft();
      strike(balls[0], { angle: 0, speed: 8, side: 0, height: 0.1 }, P, R);
      const res = simulate(balls, geom, P, { record: false });
      let bad = 0;
      const on = res.balls.filter((b) => b.on);
      for (const b of on) if (Math.abs(b.x) > geom.L2 + 0.001 || Math.abs(b.y) > geom.W2 + 0.001) bad++;
      for (let i = 0; i < on.length; i++)
        for (let j = i + 1; j < on.length; j++)
          if (Math.hypot(on[i].x - on[j].x, on[i].y - on[j].y) < 2 * R - 0.001) bad++;
      return bad;
    },
  },
];

export function rack9ft() {
  const footX = d.playLength / 4;
  const rows = [[1], [9, 2], [10, 8, 3], [11, 7, 14, 4], [5, 13, 15, 6, 12]];
  const gap = 1.0006;
  const step = 2 * R * Math.cos(Math.PI / 6) * gap;
  const balls = [makeBall(0, -d.playLength / 4, 0)];
  rows.forEach((row, i) => row.forEach((n, j) => balls.push(makeBall(n, footX + i * step, (j - i / 2) * 2 * R * gap))));
  return balls;
}

export function runSuite(overrides = {}) {
  const P = paramsFor(d, overrides);
  const results = SHOTS.map((s) => {
    let value;
    try {
      value = s.run(P);
    } catch (e) {
      value = NaN;
    }
    const err = Number.isFinite(value) ? (value - s.target) / s.tol : 10;
    return { id: s.id, name: s.name, unit: s.unit, target: s.target, tol: s.tol, value, pass: Math.abs(err) <= 1, err };
  });
  const score = results.reduce((a, r) => a + Math.min(100, r.err * r.err), 0);
  return { results, score, P };
}
