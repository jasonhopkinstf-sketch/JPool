// Auto shot: plays the pot the player is lined up on as if the stroke were perfect.
// It keeps the player's spin, picks the pocket nearest to the current aim, and searches
// the real physics for the aim that drops the ball most surely, at a pace for a clean pot.
import { simulate, strike, cloneBalls } from '../physics/engine.js';
import { judge, summarise, legalTargets } from './rules.js';
import { potCandidates } from './ai.js';

const DEG = Math.PI / 180;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// The first ball the cue ball would touch along the aim line, or null.
export function firstOnLine(balls, R, angle) {
  const c = balls.find((b) => b.id === 0);
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  let best = null;
  for (const b of balls) {
    if (!b.on || b.id === 0) continue;
    const dx = b.x - c.x;
    const dy = b.y - c.y;
    const along = dx * ux + dy * uy;
    if (along <= 0) continue;
    const off = Math.abs(dx * uy - dy * ux);
    if (off >= 2 * R) continue;
    const t = along - Math.sqrt(4 * R * R - off * off);
    if (!best || t < best.t) best = { id: b.id, t };
  }
  return best ? best.id : null;
}

// Pace for the object ball to reach the pocket with some to spare (cue speed, m/s).
export function cleanPace(c) {
  const need = Math.sqrt(2 * 0.12 * (c.od + 0.3)) + 0.3;
  return Math.min(6, Math.max(1.0, need / Math.max(0.35, Math.cos(c.cut)) + 0.3 * c.cd));
}

const still = (b) => !b || !b.on || (b.vx === 0 && b.vy === 0);

function tryShot(fs, shot, geom, P, d, rulesOpt, objId, pocket) {
  const balls = cloneBalls(fs.balls);
  strike(balls.find((b) => b.id === 0), shot, P, geom.R);
  // Stop once the white and the object ball are both down or no longer rolling: nothing
  // after that changes whether this pot works, and a ball spinning on the spot changes nothing.
  const cueB = balls.find((b) => b.id === 0);
  const objB = balls.find((b) => b.id === objId);
  const r = simulate(balls, geom, P, { record: false, maxTime: 20, stopAt: () => still(cueB) && still(objB) });
  const sum = summarise(r.events);
  const { res } = judge(fs, sum, r.balls, d, rulesOpt);
  const inPocket = r.events.some((e) => e.type === 'pocket' && e.i === objId && (pocket == null || e.pocket === pocket));
  return { ok: inPocket && !res.foul && !sum.cuePotted, sum, res };
}

// ctx: { fs, geom, P, d, rulesOpt, aim, side, height, speed? }
// speed: keep this pace (a position-play shot); otherwise one is chosen.
export function autoShot(ctx) {
  const { fs, geom, P, d, rulesOpt, aim } = ctx;
  const R = geom.R;
  const side = ctx.side || 0;
  const height = ctx.height || 0;
  const cue = fs.balls.find((b) => b.id === 0);
  const legal = legalTargets(fs);
  const lined = firstOnLine(fs.balls, R, aim);
  const ids = lined != null && legal.includes(lined) ? [lined] : legal;
  let cands = potCandidates(fs.balls, ids, geom, cue.x, cue.y);
  if (!cands.length && ids !== legal) cands = potCandidates(fs.balls, legal, geom, cue.x, cue.y);
  if (!cands.length) return { ok: false, reason: lined != null && legal.includes(lined) ? 'noPocket' : 'noPot', objId: lined };
  // The pocket the player is aiming closest to; ease only breaks near ties.
  const key = (c) => Math.abs(wrap(c.angle - aim)) - c.ease * 0.05;
  cands.sort((a, b) => key(a) - key(b));
  let sims = 0;
  const pots = (c, speed, off) => {
    sims++;
    return tryShot(fs, { angle: c.angle + off, speed, side, height }, geom, P, d, rulesOpt, c.id, c.pocket).ok;
  };
  const spun = Math.abs(side) > 0.05 || height < -0.1;
  for (const c of cands.slice(0, 3)) {
    // Draw and side cost pace on the way to the object ball, so try firmer paces too.
    const base = cleanPace(c);
    const paces = ctx.speed ? [ctx.speed] : spun ? [base, base * 1.4, base * 2] : [base, base * 1.35, base * 0.8];
    for (const speed of paces) {
      // Find a potting aim: the ghost-ball line first, then outward either side.
      // Side spin pushes the white off line, so look further when it is on.
      const step = 0.3 * DEG;
      const span = (spun ? 7 : 4) * DEG;
      let hit = null;
      for (let k = 0; k * step <= span && hit == null; k++) {
        for (const off of k ? [k * step, -k * step] : [0]) {
          if (pots(c, speed, off)) {
            hit = off;
            break;
          }
        }
      }
      if (hit == null) continue;
      // Widen to the edges of the potting window, then aim at its middle:
      // the shot with the most room either side.
      const edge = (dir) => {
        let inside = hit;
        let outside = hit + dir * step;
        while (pots(c, speed, outside) && Math.abs(outside - hit) < 3 * DEG) {
          inside = outside;
          outside += dir * step;
        }
        for (let i = 0; i < 4; i++) {
          const mid = (inside + outside) / 2;
          if (pots(c, speed, mid)) inside = mid;
          else outside = mid;
        }
        return inside;
      };
      const lo = edge(-1);
      const hi = edge(1);
      const off = (lo + hi) / 2;
      if (!pots(c, speed, off)) continue;
      const shot = { angle: c.angle + off, speed, side, height };
      return { ok: true, shot, objId: c.id, pocket: c.pocket, pocketKind: geom.pockets[c.pocket].kind, window: (hi - lo) / DEG, sims };
    }
  }
  return { ok: false, reason: 'noPot', objId: cands[0].id, sims };
}
