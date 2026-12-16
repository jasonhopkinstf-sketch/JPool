// Running the table: Auto shot chooses which ball to pot and how to play it so the white
// finishes in a good place for the next pot, and the one after that.
//
// For each pot it could play it tries a spread of pace and top or draw with just the white
// and that ball on the table (quick), scores where the white stops by how good the next few
// pots look from there, then checks the most promising few on the full table with the
// referee, and plays the best that works.
import { simulate, strike, cloneBalls } from '../physics/engine.js';
import { judge, summarise, legalTargets } from './rules.js';
import { potCandidates } from './ai.js';
import { cleanPace, autoShot } from './auto.js';

const DEG = Math.PI / 180;
const PACES = [0.75, 1.1, 1.7];
const HEIGHTS = [-0.6, -0.2, 0.25, 0.6];
const SIDES = [0, -0.45, 0.45];

// Which balls would be on later in the run, with some already potted. Snooker alternates
// reds and colours, so its look-ahead stops at the next shot.
export function laterTargets(fs, removed) {
  const on = fs.balls.filter((b) => b.on && b.id !== 0 && !removed.includes(b.id)).map((b) => b.id);
  if (fs.kind === 'practice' || fs.kind === 'practiceSnooker') return on;
  if (fs.kind === 'nine') return on.length ? [Math.min(...on)] : [];
  if (fs.kind === 'eight') {
    const g = fs.groups && fs.groups[fs.turn];
    if (fs.open || !g) return on.filter((id) => id !== 8);
    const mine = on.filter((id) => (g === 'solids' ? id >= 1 && id <= 7 : id >= 9 && id <= 15));
    return mine.length ? mine : on.includes(8) ? [8] : [];
  }
  return null;
}

// How good a pot is for keeping a run going: its ease, with a gentle cut preferred, since
// a dead straight pot leaves little control of the white and a thin cut is easy to miss.
function routeEase(c) {
  const cut = c.cut / DEG;
  const shape = cut < 3 ? 0.9 : cut <= 35 ? 1.15 : cut <= 55 ? 1 : 0.7;
  return c.ease * shape;
}

// How good a leave is: the best next pot, then the best after that from roughly where the
// white would stop (the ghost-ball spot), and so on, worth less each step out.
export function routeScore(fs, geom, depth = 3) {
  const cue = fs.balls.find((b) => b.id === 0);
  if (!cue || !cue.on) return { score: 0.4, route: [] }; // ball in hand: most spots will do
  let x = cue.x;
  let y = cue.y;
  const removed = [];
  const balls = fs.balls.map((b) => ({ ...b }));
  let score = 0;
  let w = 1;
  const route = [];
  for (let k = 0; k < depth; k++) {
    const targets = k === 0 ? legalTargets(fs) : laterTargets(fs, removed);
    if (!targets || !targets.length) break;
    const cands = potCandidates(balls, targets, geom, x, y);
    if (!cands.length) {
      if (k === 0) return { score: -0.3, route };
      break;
    }
    let best = cands[0];
    for (const c of cands) if (routeEase(c) > routeEase(best)) best = c;
    score += w * routeEase(best);
    route.push(best.id);
    const T = balls.find((b) => b.id === best.id);
    // the white stops near where it met the ball
    const pk = geom.pockets[best.pocket];
    const od = Math.hypot(pk.aimX - T.x, pk.aimY - T.y);
    x = T.x - ((pk.aimX - T.x) / od) * 2 * geom.R;
    y = T.y - ((pk.aimY - T.y) / od) * 2 * geom.R;
    T.on = false;
    removed.push(best.id);
    w *= 0.5;
  }
  return { score, route };
}

// One shot with only the white and the object ball, judged as if the other balls had not
// moved. Quick, and good for finding where the white goes.
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1e-9)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// The white, the object ball, and any ball close to the lines the two of them travel
// first, since a near miss there can turn a pot into a kiss.
function nearLines(fs, geom, objId) {
  const cue = fs.balls.find((b) => b.id === 0);
  const T = fs.balls.find((b) => b.id === objId);
  const near = 3.2 * geom.R;
  return fs.balls.filter((b) => {
    if (b.id === 0 || b.id === objId) return true;
    if (!b.on) return false;
    if (segDist(b.x, b.y, cue.x, cue.y, T.x, T.y) < near) return true;
    return geom.pockets.some((pk) => segDist(b.x, b.y, T.x, T.y, pk.aimX, pk.aimY) < near && Math.hypot(pk.aimX - T.x, pk.aimY - T.y) > Math.hypot(b.x - T.x, b.y - T.y));
  });
}

function twoBall(fs, geom, P, d, rulesOpt, objId, shot, few) {
  const two = cloneBalls(few || fs.balls.filter((b) => b.id === 0 || b.id === objId));
  strike(two.find((b) => b.id === 0), shot, P, geom.R);
  const r = simulate(two, geom, P, { record: false, maxTime: 10 });
  const sum = summarise(r.events);
  const potted = r.events.some((e) => e.type === 'pocket' && e.i === objId);
  if (!potted || sum.cuePotted) return { ok: false };
  const after = fs.balls.map((b) => {
    const m = r.balls.find((x) => x.id === b.id);
    return m ? m : { ...b };
  });
  const { next, res } = judge(fs, sum, after, d, rulesOpt);
  return { ok: !res.foul && (res.continues || res.frameOver), next, res };
}

function fullTable(fs, geom, P, d, rulesOpt, objId, shot) {
  const balls = cloneBalls(fs.balls);
  strike(balls.find((b) => b.id === 0), shot, P, geom.R);
  const r = simulate(balls, geom, P, { record: false, maxTime: 20 });
  const sum = summarise(r.events);
  const { next, res } = judge(fs, sum, r.balls, d, rulesOpt);
  const potted = sum.potted.includes(objId);
  return { ok: potted && !res.foul && (res.continues || res.frameOver), next, res };
}

// The middle of the potting window for this pot at this pace, found with two balls.
// Does this shot pot the ball? Stops as soon as it drops or stops short, so it is quick.
// Whether the white survives is left to the full check.
function potsQuick(geom, P, objId, shot, few) {
  const bs = cloneBalls(few);
  strike(bs.find((b) => b.id === 0), shot, P, geom.R);
  const T = bs.find((b) => b.id === objId);
  const r = simulate(bs, geom, P, {
    record: false,
    maxTime: 10,
    stopAt: (ev, t) => {
      for (const e of ev) if (e.type === 'pocket' && e.i === objId) return true;
      return t > 0.25 && T.on && Math.hypot(T.vx, T.vy) < 1e-3 && T.x !== few.find((b) => b.id === objId).x;
    },
  });
  return r.events.some((e) => e.type === 'pocket' && e.i === objId);
}

function aimFor(fs, geom, P, d, rulesOpt, c, speed, side, few) {
  const pots = (off) => potsQuick(geom, P, c.id, { angle: c.angle + off, speed, side, height: 0 }, few);
  const step = 0.3 * DEG;
  const span = (side ? 7 : 4) * DEG;
  let hit = null;
  for (let k = 0; k * step <= span && hit == null; k++) {
    for (const off of k ? [k * step, -k * step] : [0]) {
      if (pots(off)) {
        hit = off;
        break;
      }
    }
  }
  if (hit == null) return null;
  const edge = (dir) => {
    let inside = hit;
    let outside = hit + dir * step;
    while (pots(outside) && Math.abs(outside - hit) < 3 * DEG) {
      inside = outside;
      outside += dir * step;
    }
    return inside;
  };
  return (edge(-1) + edge(1)) / 2;
}

// ctx: { fs, geom, P, d, rulesOpt, objId? } objId: pot this ball, choosing only how.
export function planRun(ctx) {
  const { fs, geom, P, d, rulesOpt } = ctx;
  const t0 = Date.now();
  const cue = fs.balls.find((b) => b.id === 0);
  const ids = ctx.objId != null ? [ctx.objId] : legalTargets(fs);
  const cands = potCandidates(fs.balls, ids, geom, cue.x, cue.y).slice(0, ctx.objId != null ? 3 : 4);
  if (!cands.length) return { ok: false, reason: ctx.objId != null ? 'noPocket' : 'noCandidate', objId: ctx.objId ?? null };
  const tries = [];
  const budget = ctx.budgetMs || 1500;
  for (const [ci, c] of cands.entries()) {
    if (ci > 0 && Date.now() - t0 > budget * 0.6) break;
    const base = cleanPace(c);
    const few = nearLines(fs, geom, c.id);
    // side only on the most promising pots, where it can save a run
    for (const side of ci < 1 ? SIDES : [0]) {
      let off = null;
      for (const pace of [base, base * 1.35]) {
        off = aimFor(fs, geom, P, d, rulesOpt, c, pace, side, few);
        if (off != null) break;
      }
      if (off == null) continue;
      for (const pm of PACES) {
        if (tries.length && Date.now() - t0 > budget * 0.75) break;
        for (const height of side ? [-0.35, 0.35] : HEIGHTS) {
          const shot = { angle: c.angle + off, speed: Math.min(8, base * pm), side, height };
          const r = twoBall(fs, geom, P, d, rulesOpt, c.id, shot, few);
          if (!r.ok) continue;
          const leave = r.res.frameOver ? { score: 5, route: [] } : routeScore(r.next, geom);
          // a softer, plainer shot is easier to judge, so it wins a near tie
          tries.push({ c, shot, geo: leave.score - 0.02 * pm - (side ? 0.03 : 0) });
        }
      }
    }
  }
  tries.sort((a, b) => b.geo - a.geo);
  // Check the best way to play each pot first, then the next best ways, so one pot that
  // only works with two balls can't use up all the checks.
  const seen = new Set();
  const firsts = [];
  const rest = [];
  for (const t of tries) {
    const key = `${t.c.id}:${t.c.pocket}`;
    (seen.has(key) ? rest : firsts).push(t);
    seen.add(key);
  }
  tries.splice(0, tries.length, ...firsts.slice(0, 3), ...rest.slice(0, 2), ...firsts.slice(3), ...rest.slice(2));
  let best = null;
  let checked = 0;
  for (const t of tries) {
    if (checked >= 8 || (checked >= 3 && Date.now() - t0 > budget)) break;
    checked++;
    const r = fullTable(fs, geom, P, d, rulesOpt, t.c.id, t.shot);
    if (!r.ok) continue;
    if (r.res.frameOver) {
      best = { t, score: 10, route: [] };
      break;
    }
    const leave = routeScore(r.next, geom);
    const score = leave.score - 0.02 * (t.shot.speed / cleanPace(t.c)) - (t.shot.side ? 0.03 : 0);
    if (!best || score > best.score) best = { t, score, route: leave.route };
  }
  if (!best) {
    // Nothing on the route worked out: play the surest plain pot, as Auto shot used to.
    const plain = autoShot({ fs, geom, P, d, rulesOpt, aim: cands[0].angle, side: 0, height: 0 });
    if (!plain.ok) return { ...plain, ms: Date.now() - t0, tries: tries.length };
    const r = fullTable(fs, geom, P, d, rulesOpt, plain.objId, plain.shot);
    const leave = r.ok && !r.res.frameOver ? routeScore(r.next, geom) : { score: 0, route: [] };
    return { ...plain, route: leave.route, leave: leave.score, plain: true, ms: Date.now() - t0 };
  }
  const { c, shot } = best.t;
  return {
    ok: true,
    shot,
    objId: c.id,
    pocket: c.pocket,
    pocketKind: geom.pockets[c.pocket].kind,
    route: best.route,
    leave: best.score,
    ms: Date.now() - t0,
  };
}
