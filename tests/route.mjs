// Auto shot's route planner: it pots a ball, says which balls come next, and keeps a run
// going on a nine-ball table. A generous time budget keeps the result the same on any machine.
import { PRESETS } from '../src/dims.js';
import { GAMES, judge, summarise, legalTargets, newFrame } from '../src/game/rules.js';
import { tableGeometry, simulate, strike, paramsFor, cloneBalls, seeded } from '../src/physics/engine.js';
import { practiceFrame } from '../src/game/layouts.js';
import { planRun, routeScore, laterTargets } from '../src/game/run.js';

let pass = 0;
let fail = 0;
const check = (name, ok, info = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`);
  if (ok) pass++;
  else fail++;
};
const BUDGET = 1e9;

function setup(kind) {
  const d = PRESETS[GAMES[kind].table];
  return { d, geom: tableGeometry(d), P: paramsFor(d) };
}
function play(fs, shot, t) {
  const balls = cloneBalls(fs.balls);
  strike(balls.find((b) => b.id === 0), shot, t.P, t.geom.R);
  const r = simulate(balls, t.geom, t.P, { record: false });
  return judge(fs, summarise(r.events), r.balls, t.d, {});
}

// look-ahead targets
{
  const t = setup('nine');
  const fs = newFrame('nine', t.d, { rand: seeded(1) });
  check('nine-ball looks ahead to the lowest ball left', laterTargets(fs, [1, 2]).join() === '3');
  const bih = { ...fs, balls: fs.balls.map((b) => (b.id === 0 ? { ...b, on: false } : b)) };
  const r = routeScore(bih, t.geom);
  check('ball in hand scores as a fair leave', r.score === 0.4 && Array.isArray(r.route));
}

// a spread: one planned shot pots on the full table and names what comes next
{
  const t = setup('practice');
  const fs = { ...practiceFrame('practice', 'spread', t.d, seeded(3)), ballInHand: false };
  const res = planRun({ fs, geom: t.geom, P: t.P, d: t.d, rulesOpt: {}, budgetMs: BUDGET });
  check('plans a shot on a spread', res.ok, res.ok ? `the ${res.objId}, then ${res.route.join(', ')}` : res.reason);
  if (res.ok) {
    const { res: out } = play(fs, res.shot, t);
    check('the planned shot pots on the full table', !out.foul && out.continues);
    check('it names the balls after it', res.route.length >= 2);
  }
  const picked = planRun({ fs, geom: t.geom, P: t.P, d: t.d, rulesOpt: {}, objId: res.objId === 1 ? 2 : 1, budgetMs: BUDGET });
  check('a picked ball is the one it plays', !picked.ok || picked.objId === (res.objId === 1 ? 2 : 1));
}

// nine-ball after a break: keeps a run going
{
  const t = setup('nine');
  const rand = seeded(106);
  let fs = newFrame('nine', t.d, { rand });
  const cue = fs.balls.find((b) => b.id === 0);
  const one = fs.balls.find((b) => b.id === 1);
  const balls = cloneBalls(fs.balls);
  strike(balls.find((b) => b.id === 0), { angle: Math.atan2(one.y - cue.y, one.x - cue.x) + (rand() - 0.5) * 0.004, speed: 8, side: 0, height: 0 }, t.P, t.geom.R);
  const r = simulate(balls, t.geom, t.P, { record: false });
  fs = { ...fs, balls: r.balls, isBreak: false };
  for (const b of fs.balls) Object.assign(b, { vx: 0, vy: 0, wx: 0, wy: 0, wz: 0 });
  const c = fs.balls.find((b) => b.id === 0);
  if (!c.on) Object.assign(c, { on: true, x: -t.d.playLength / 4, y: 0 });
  let pots = 0;
  for (let k = 0; k < 3 && legalTargets(fs).length; k++) {
    const p = planRun({ fs, geom: t.geom, P: t.P, d: t.d, rulesOpt: {}, budgetMs: BUDGET });
    if (!p.ok) break;
    const { next, res } = play(fs, p.shot, t);
    if (res.foul || !(res.continues || res.frameOver)) break;
    pots++;
    fs = next;
  }
  check('runs three balls in a row in nine-ball after a break', pots === 3, `${pots} potted`);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
