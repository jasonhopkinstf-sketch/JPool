// Computer opponent. It searches for pots the same way a player thinks (ghost ball, clear
// paths, cut angle), tries each with the real physics, checks the result with the referee,
// prefers shots that leave a next pot, and plays a safety when no pot is likely.
import { simulate, strike, cloneBalls, seeded, gauss } from '../physics/engine.js';
import { judge, summarise, legalTargets, placeAllowed } from './rules.js';

export const LEVELS = {
  easy: { name: 'Easy', aimDeg: 0.9, speedPct: 0.08, safety: 0.15, position: 0.3, candidates: 5 },
  club: { name: 'Club', aimDeg: 0.35, speedPct: 0.05, safety: 0.35, position: 0.7, candidates: 7 },
  pro: { name: 'Pro', aimDeg: 0.12, speedPct: 0.025, safety: 0.5, position: 1, candidates: 9 },
};

const yieldNow = () => new Promise((r) => setTimeout(r, 0));

function segClear(ax, ay, bx, by, balls, skip, clearance) {
  const dx = bx - ax;
  const dy = by - ay;
  const L2 = dx * dx + dy * dy;
  for (const b of balls) {
    if (!b.on || skip.includes(b.id)) continue;
    let t = ((b.x - ax) * dx + (b.y - ay) * dy) / (L2 || 1);
    t = Math.max(0, Math.min(1, t));
    if (Math.hypot(ax + dx * t - b.x, ay + dy * t - b.y) < clearance) return false;
  }
  return true;
}

// Every geometric pot from the cue ball position, with a rough ease score.
export function potCandidates(balls, targets, geom, cueX, cueY) {
  const R = geom.R;
  const out = [];
  for (const id of targets) {
    const T = balls.find((b) => b.id === id && b.on);
    if (!T) continue;
    for (let pi = 0; pi < geom.pockets.length; pi++) {
      const pk = geom.pockets[pi];
      const ox = pk.aimX - T.x;
      const oy = pk.aimY - T.y;
      const od = Math.hypot(ox, oy);
      if (od < 1e-6) continue;
      const gx = T.x - (2 * R * ox) / od;
      const gy = T.y - (2 * R * oy) / od;
      const cx = gx - cueX;
      const cy = gy - cueY;
      const cd = Math.hypot(cx, cy);
      if (cd < 1e-6) continue;
      const cos = (cx * ox + cy * oy) / (cd * od);
      if (cos < 0.26) continue; // cut over about 75 degrees
      // Side pockets accept only fairly square entries.
      if (pk.kind === 'side' && Math.abs(oy) / od < 0.55) continue;
      if (!segClear(cueX, cueY, gx, gy, balls, [0, id], 2 * R * 0.98)) continue;
      if (!segClear(T.x, T.y, pk.aimX, pk.aimY, balls, [0, id], 2 * R * 0.98)) continue;
      const ease = (cos * cos) / (1 + 0.7 * cd + 1.1 * od);
      out.push({ id, pocket: pi, angle: Math.atan2(cy, cx), cut: Math.acos(Math.min(1, cos)), cd, od, ease });
    }
  }
  return out.sort((a, b) => b.ease - a.ease);
}

function bestEase(fs, geom) {
  const cue = fs.balls.find((b) => b.id === 0);
  if (!cue || !cue.on) return 0.5; // ball in hand: assume a decent shot
  const c = potCandidates(fs.balls, legalTargets(fs), geom, cue.x, cue.y);
  return c.length ? c[0].ease : 0;
}

function runShot(fs, shot, geom, P) {
  const balls = cloneBalls(fs.balls);
  const cue = balls.find((b) => b.id === 0);
  strike(cue, shot, P, geom.R);
  const r = simulate(balls, geom, P, { record: false, maxTime: 20 });
  return { r, sum: summarise(r.events) };
}

function noisy(shot, lvl, rand) {
  return {
    ...shot,
    angle: shot.angle + (gauss(rand) * lvl.aimDeg * Math.PI) / 180,
    speed: shot.speed * (1 + gauss(rand) * lvl.speedPct),
  };
}

function speedFor(c) {
  // Enough for the object ball to reach the pocket with some to spare, scaled by the cut.
  const need = Math.sqrt(2 * 0.12 * (c.od + 0.35)) + 0.25;
  return Math.min(6.5, Math.max(0.9, need / Math.max(0.35, Math.cos(c.cut)) + 0.35 * c.cd));
}

// Choose a shot. ctx: { fs, geom, P, d, rulesOpt, level, seed }
export async function planShot(ctx) {
  const { fs, geom, P, d, rulesOpt } = ctx;
  const lvl = LEVELS[ctx.level] || LEVELS.club;
  const rand = seeded(ctx.seed || 1);
  const me = fs.turn;
  let sims = 0;
  const tick = async () => {
    if (++sims % 6 === 0) await yieldNow();
  };

  // Ball in hand: try spots behind the easiest pots.
  let place = null;
  let state = fs;
  if (fs.ballInHand) {
    const targets = legalTargets(fs);
    const spots = [];
    for (const id of targets) {
      const T = fs.balls.find((b) => b.id === id && b.on);
      if (!T) continue;
      for (const pk of geom.pockets) {
        const ox = pk.aimX - T.x;
        const oy = pk.aimY - T.y;
        const od = Math.hypot(ox, oy);
        for (const back of [0.25, 0.45]) {
          for (const skew of [0, 0.25, -0.25]) {
            const ux = ox / od;
            const uy = oy / od;
            const x = T.x - ux * (2 * geom.R + back) - uy * skew * back;
            const y = T.y - uy * (2 * geom.R + back) + ux * skew * back;
            if (placeAllowed(fs, d, x, y)) spots.push([x, y]);
          }
        }
      }
    }
    if (!spots.length) {
      // Fall back to any legal spot along the table.
      for (let i = 0; i < 200 && spots.length < 5; i++) {
        const x = (rand() - 0.5) * (d.playLength - 0.2);
        const y = (rand() - 0.5) * (d.playWidth - 0.2);
        if (placeAllowed(fs, d, x, y)) spots.push([x, y]);
      }
    }
    let bestS = null;
    for (const [x, y] of spots) {
      const balls = cloneBalls(fs.balls);
      const cue = balls.find((b) => b.id === 0);
      Object.assign(cue, { on: true, x, y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0 });
      const c = potCandidates(balls, targets, geom, x, y);
      const e = c.length ? c[0].ease : 0;
      if (!bestS || e > bestS.e) bestS = { x, y, e };
    }
    if (bestS) {
      place = { x: bestS.x, y: bestS.y };
      const balls = cloneBalls(fs.balls);
      Object.assign(balls.find((b) => b.id === 0), { on: true, x: place.x, y: place.y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0 });
      state = { ...fs, balls };
    }
  }

  const cue = state.balls.find((b) => b.id === 0);
  const targets = legalTargets(state);
  const cands = potCandidates(state.balls, targets, geom, cue.x, cue.y).slice(0, lvl.candidates);

  // 1. Pots: try a few speeds and spins on the real physics.
  let best = null;
  for (const c of cands) {
    const base = speedFor(c);
    for (const sMul of [0.8, 1, 1.35]) {
      for (const height of [-0.35, 0, 0.3]) {
        const shot = { angle: c.angle, speed: base * sMul, side: 0, height };
        const { r, sum } = runShot(state, shot, geom, P);
        await tick();
        const { next, res } = judge(state, sum, r.balls, d, rulesOpt);
        if (res.foul || !sum.potted.includes(c.id)) continue;
        if (res.frameOver && res.winner !== me) continue;
        const pos = res.frameOver ? 1 : res.continues ? Math.min(1, bestEase(next, geom) * 4) : 0;
        const score = 1 + lvl.position * pos;
        if (!best || score > best.score) best = { shot, score, c, pos };
      }
    }
  }

  // 2. How often does the best pot go in with this level's own error?
  let potChance = 0;
  if (best) {
    let ok = 0;
    const tries = 5;
    for (let i = 0; i < tries; i++) {
      const { r, sum } = runShot(state, noisy(best.shot, lvl, rand), geom, P);
      await tick();
      const { res } = judge(state, sum, r.balls, d, rulesOpt);
      if (!res.foul && sum.potted.includes(best.c.id)) ok++;
    }
    potChance = ok / tries;
  }

  // 3. Safety when the pot is unlikely: legal contact that leaves the opponent nothing easy.
  let safety = null;
  if (potChance < lvl.safety + 0.25) {
    for (const id of targets) {
      const T = state.balls.find((b) => b.id === id && b.on);
      if (!T) continue;
      const base = Math.atan2(T.y - cue.y, T.x - cue.x);
      const dist = Math.hypot(T.x - cue.x, T.y - cue.y);
      for (const frac of [-0.85, -0.5, -0.2, 0.2, 0.5, 0.85]) {
        const off = Math.asin(Math.max(-1, Math.min(1, (frac * 2 * geom.R) / Math.max(dist, 2 * geom.R))));
        for (const speed of [0.9, 1.4, 2.1]) {
          const shot = { angle: base + off, speed, side: 0, height: -0.1 };
          const { r, sum } = runShot(state, shot, geom, P);
          await tick();
          const { next, res } = judge(state, sum, r.balls, d, rulesOpt);
          if (res.foul || (res.frameOver && res.winner !== me)) continue;
          if (res.continues) {
            // A pot by accident is fine, score it like a pot.
            continue;
          }
          const leave = bestEase(next, geom);
          if (!safety || leave < safety.leave) safety = { shot, leave };
        }
      }
      if (sims > 160) break;
    }
  }

  let shot;
  let kind;
  if (best && (potChance >= lvl.safety || !safety)) {
    shot = best.shot;
    kind = 'pot';
  } else if (safety) {
    shot = safety.shot;
    kind = 'safety';
  } else {
    // Nothing found: roll softly at a legal ball.
    const T = state.balls.find((b) => targets.includes(b.id) && b.on);
    shot = { angle: T ? Math.atan2(T.y - cue.y, T.x - cue.x) : 0, speed: 1.6, side: 0, height: 0 };
    kind = 'hit';
  }
  return { shot: noisy(shot, lvl, rand), place, kind, potChance, sims };
}
