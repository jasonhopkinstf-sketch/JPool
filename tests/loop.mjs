// Test-and-improve loop: nudge one physics setting at a time, run the reference shots,
// keep the change only if the total score improves, and log every kept change.
// Usage: node tests/loop.mjs [iterations]   (writes src/physics/tuned.js and appends tests/loop-log.md)
import { writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
import { runSuite } from './reference.mjs';
import { seeded } from '../src/physics/engine.js';

const BOUNDS = {
  muSlide: [0.15, 0.3],
  muRoll: [0.005, 0.015],
  muSpin: [0.005, 0.03],
  eBall: [0.9, 0.98],
  muBall: [0.03, 0.09],
  eCushion: [0.75, 0.98],
  muCushion: [0.1, 0.4],
  squirt: [0.01, 0.06],
  swerveDeg: [0, 9],
};
const here = new URL('.', import.meta.url).pathname;
const tunedPath = here + '../src/physics/tuned.js';
const logPath = here + 'loop-log.md';
const { default: tuned } = await import('../src/physics/tuned.js');
let best = { ...tuned };
let { score: bestScore } = runSuite(best);
const iterations = Number(process.argv[2] || 100);
const rand = seeded(Date.now() & 0xffff);
const keys = Object.keys(BOUNDS);
if (!existsSync(logPath)) appendFileSync(logPath, '# Physics tuning log\n\nEach line is a kept change: the setting, old and new value, and the score (lower is better).\n\n');
appendFileSync(logPath, `\n## Run ${new Date().toISOString()}, start score ${bestScore.toFixed(3)}\n`);
for (let i = 0; i < iterations; i++) {
  const k = keys[Math.floor(rand() * keys.length)];
  const [lo, hi] = BOUNDS[k];
  const { P } = runSuite(best);
  const cur = best[k] ?? P[k];
  const step = (hi - lo) * (0.02 + 0.15 * rand()) * (rand() < 0.5 ? -1 : 1);
  const next = Math.min(hi, Math.max(lo, cur + step));
  const trial = { ...best, [k]: +next.toFixed(5) };
  const { score } = runSuite(trial);
  if (score < bestScore - 1e-6) {
    appendFileSync(logPath, `- ${k}: ${(+cur).toFixed(4)} -> ${next.toFixed(4)}, score ${bestScore.toFixed(3)} -> ${score.toFixed(3)}\n`);
    best = trial;
    bestScore = score;
  }
}
writeFileSync(tunedPath, `// Written by tests/loop.mjs: physics settings tuned against the reference shots.\nexport default ${JSON.stringify(best, null, 2)};\n`);
const { results } = runSuite(best);
appendFileSync(logPath, `End score ${bestScore.toFixed(3)}; ${results.filter((r) => r.pass).length} of ${results.length} shots in tolerance.\n`);
console.log('score', bestScore.toFixed(3), best);
