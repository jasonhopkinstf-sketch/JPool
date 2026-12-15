// Run the reference shots and print a table. Exit code 1 if any shot is outside tolerance.
import { runSuite } from './reference.mjs';
const t0 = performance.now();
const { results, score } = runSuite();
for (const r of results) {
  const v = Number.isFinite(r.value) ? r.value.toFixed(3) : 'error';
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id.padEnd(26)} ${v.padStart(8)}  target ${r.target} ± ${r.tol} ${r.unit}`);
}
console.log(`score ${score.toFixed(3)} (lower is better), ${(performance.now() - t0).toFixed(0)} ms`);
process.exit(results.every((r) => r.pass) ? 0 : 1);
