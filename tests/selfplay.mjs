// Computer against computer: plays whole frames and checks the referee never reaches an
// impossible state (overlapping balls, a ball off the table, a frame that never ends).
// Usage: node tests/selfplay.mjs [eight|nine|snooker] [frames] [level]
import { PRESETS } from '../src/dims.js';
import { GAMES, newFrame, judge, summarise, placeAllowed } from '../src/game/rules.js';
import { tableGeometry, simulate, strike, paramsFor, cloneBalls, seeded } from '../src/physics/engine.js';
import { planShot } from '../src/game/ai.js';

const kind = process.argv[2] || 'eight';
const frames = Number(process.argv[3] || 2);
const level = process.argv[4] || 'club';
const d = PRESETS[GAMES[kind].table];
const geom = tableGeometry(d);
const P = paramsFor(d);
const rand = seeded(7);
let problems = 0;
const stats = { shots: 0, pots: 0, safeties: 0, fouls: 0, wins: [0, 0] };
for (let f = 0; f < frames; f++) {
  let fs = newFrame(kind, d, { rand, breaker: f % 2 });
  let shots = 0;
  const t0 = performance.now();
  while (shots++ < 250) {
    const plan = await planShot({ fs, geom, P, d, rulesOpt: {}, level, seed: f * 1000 + shots });
    let balls = cloneBalls(fs.balls);
    if (plan.place) {
      if (!placeAllowed(fs, d, plan.place.x, plan.place.y)) problems++;
      Object.assign(balls.find((b) => b.id === 0), { on: true, ...plan.place, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0 });
    }
    const pre = { ...fs, balls: cloneBalls(balls) };
    strike(balls.find((b) => b.id === 0), plan.shot, P, geom.R);
    const r = simulate(balls, geom, P, { record: false });
    const sum = summarise(r.events);
    const { next, res } = judge(pre, sum, r.balls, d, {});
    stats.shots++;
    if (plan.kind === 'safety') stats.safeties++;
    if (res.foul) stats.fouls++;
    if (sum.potted.length && !res.foul) stats.pots++;
    const on = next.balls.filter((b) => b.on);
    for (let i = 0; i < on.length; i++) {
      if (Math.abs(on[i].x) > geom.Xi || Math.abs(on[i].y) > geom.Zi) { problems++; console.log("off", on[i].id, on[i].x.toFixed(3), on[i].y.toFixed(3), JSON.stringify(sum)); }
      for (let j = i + 1; j < on.length; j++) if (Math.hypot(on[i].x - on[j].x, on[i].y - on[j].y) < 2 * geom.R - 0.001) { problems++; console.log("overlap", on[i].id, on[j].id, Math.hypot(on[i].x - on[j].x, on[i].y - on[j].y).toFixed(4), plan.kind, JSON.stringify(sum), JSON.stringify(plan.place)); }
    }
    fs = next;
    if (fs.ballInHand && !fs.balls.find((b) => b.id === 0).on) {
      // put it somewhere legal; the planner moves it again
      const c = fs.balls.find((b) => b.id === 0);
      for (let k = 0; k < 500; k++) {
        const x = (rand() - 0.5) * d.playLength * 0.9, y = (rand() - 0.5) * d.playWidth * 0.9;
        if (placeAllowed(fs, d, x, y)) { Object.assign(c, { on: true, x, y }); break; }
      }
    }
    if (res.frameOver) {
      stats.wins[res.winner]++;
      console.log(`frame ${f + 1}: player ${res.winner + 1} wins in ${shots} shots (${((performance.now() - t0) / 1000).toFixed(1)} s)${fs.scores ? ' ' + fs.scores.join('-') : ''}`);
      break;
    }
  }
  if (shots > 250) { problems++; console.log(`frame ${f + 1}: did not finish`); }
}
console.log(JSON.stringify(stats), 'problems', problems);
process.exit(problems ? 1 : 0);
