// How far Auto shot gets running the table with perfect strokes: the route planner against
// the old Auto shot (easiest pot, centre ball, clean pace). Prints balls potted in a row.
// Usage: node tests/runout.mjs [practice|nine|eight] [tables]
import { PRESETS } from '../src/dims.js';
import { GAMES, judge, summarise, legalTargets, newFrame } from '../src/game/rules.js';
import { tableGeometry, simulate, strike, paramsFor, cloneBalls, seeded } from '../src/physics/engine.js';
import { practiceFrame } from '../src/game/layouts.js';
import { planRun } from '../src/game/run.js';
import { autoShot } from '../src/game/auto.js';
import { potCandidates } from '../src/game/ai.js';

const kind = process.argv[2] || 'practice';
const tables = Number(process.argv[3] || 8);
const d = PRESETS[GAMES[kind].table];
const geom = tableGeometry(d);
const P = paramsFor(d);

function play(fs, shot) {
  const balls = cloneBalls(fs.balls);
  strike(balls.find((b) => b.id === 0), shot, P, geom.R);
  const r = simulate(balls, geom, P, { record: false });
  return judge(fs, summarise(r.events), r.balls, d, {});
}

function run(fs0, chooser) {
  let fs = fs0;
  let pots = 0;
  let ms = 0;
  for (let k = 0; k < 20; k++) {
    const t = Date.now();
    const p = chooser(fs);
    ms += Date.now() - t;
    if (!p || !p.ok) { if (process.env.WHY && chooser === planner) console.log('   stop: no plan', p && p.reason, 'targets', legalTargets(fs).join(','), 'tries', p && p.tries); break; }
    const { next, res } = play(fs, p.shot);
    if (res.foul || !(res.continues || res.frameOver)) { if (process.env.WHY && chooser === planner) console.log('   stop: shot', res.foul || 'no pot'); break; }
    pots++;
    fs = next;
    if (res.frameOver || !legalTargets(fs).length) return { pots, cleared: true, ms: ms / (k + 1) };
  }
  return { pots, cleared: false, ms: ms / Math.max(1, pots + 1) };
}

const ctx = (fs) => ({ fs, geom, P, d, rulesOpt: {} });
const greedy = (fs) => {
  const cue = fs.balls.find((b) => b.id === 0);
  const c = potCandidates(fs.balls, legalTargets(fs), geom, cue.x, cue.y)[0];
  if (!c) return null;
  return autoShot({ ...ctx(fs), aim: c.angle, side: 0, height: 0 });
};
const planner = (fs) => planRun(ctx(fs));

const tot = { old: 0, new: 0, oldClear: 0, newClear: 0, ms: 0 };
for (let i = 0; i < tables; i++) {
  const rand = seeded(100 + i);
  let fs;
  if (kind === 'practice') fs = practiceFrame('practice', 'spread', d, rand);
  else {
    // a break, then run from wherever the balls stopped
    fs = newFrame(kind, d, { rand });
    const cue = fs.balls.find((b) => b.id === 0);
    const one = fs.balls.find((b) => b.id === 1);
    const balls = cloneBalls(fs.balls);
    strike(balls.find((b) => b.id === 0), { angle: Math.atan2(one.y - cue.y, one.x - cue.x) + (rand() - 0.5) * 0.004, speed: 8, side: 0, height: 0 }, P, geom.R);
    const r = simulate(balls, geom, P, { record: false });
    fs = { ...fs, balls: r.balls, isBreak: false, open: true };
    const c = fs.balls.find((b) => b.id === 0);
    if (!c.on) Object.assign(c, { on: true, x: -d.playLength / 4, y: 0, vx: 0, vy: 0 });
    for (const b of fs.balls) Object.assign(b, { vx: 0, vy: 0, wx: 0, wy: 0, wz: 0 });
    if (!legalTargets(fs).length) continue;
  }
  // ball in hand: leave the white where the layout put it
  fs.ballInHand = false;
  const a = run(fs, greedy);
  const b = run(fs, planner);
  tot.old += a.pots;
  tot.new += b.pots;
  tot.oldClear += a.cleared ? 1 : 0;
  tot.newClear += b.cleared ? 1 : 0;
  tot.ms += b.ms;
  console.log(`table ${i + 1}: old ${a.pots}${a.cleared ? ' (cleared)' : ''} ${a.ms.toFixed(0)} ms, route ${b.pots}${b.cleared ? ' (cleared)' : ''} ${b.ms.toFixed(0)} ms a shot`);
}
console.log(`balls in a row: old ${(tot.old / tables).toFixed(1)}, route ${(tot.new / tables).toFixed(1)}; tables cleared: old ${tot.oldClear}/${tables}, route ${tot.newClear}/${tables}; ${(tot.ms / tables).toFixed(0)} ms a shot`);

