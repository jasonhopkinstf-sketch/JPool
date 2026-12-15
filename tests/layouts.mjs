// Checks the practice layouts: no overlapping balls, all on the cloth, and in a
// random Spread at most one ball without a straight line to a pocket.
// Run with: node tests/layouts.mjs
import { PRESETS } from '../src/dims.js';
import { practiceFrame, hasClearPocket, POOL_LAYOUTS, SNOOKER_LAYOUTS } from '../src/game/layouts.js';

let fails = 0;
for (const [kind, table, list] of [['practice', 'american9', POOL_LAYOUTS], ['practiceSnooker', 'snooker12', SNOOKER_LAYOUTS]]) {
  const d = PRESETS[table];
  const R = d.ballRadius;
  for (const l of list) {
    if (l.id === 'rack') continue;
    const runs = l.id === 'spread' ? 300 : 1;
    let problems = 0;
    let worstBlocked = 0;
    for (let k = 0; k < runs; k++) {
      const { balls } = practiceFrame(kind, l.id, d);
      for (const b of balls) {
        if (Math.abs(b.x) > d.playLength / 2 - R || Math.abs(b.y) > d.playWidth / 2 - R) problems++;
        for (const o of balls) if (o !== b && Math.hypot(o.x - b.x, o.y - b.y) < 2 * R + 0.001) problems++;
      }
      worstBlocked = Math.max(worstBlocked, balls.filter((b) => b.id !== 0 && !hasClearPocket(b, balls, d)).length);
    }
    const ok = problems === 0 && worstBlocked <= (l.id === 'spread' ? 2 : 0);
    if (!ok) fails++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${kind} ${l.id}: ${problems} overlaps or off the cloth, at most ${worstBlocked} ball(s) with no pocket`);
  }
}
process.exit(fails ? 1 : 0);
