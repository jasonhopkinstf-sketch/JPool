// Checks that the cue reaches over a ball behind the cue ball, and that the close-up
// cameras see over it. The clearance is measured here on its own, by walking along the cue.
import { cueLift, eyeHeight, cueRadiusAt, BASE_LIFT } from '../src/cuelift.js';

let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) fails++;
};
const deg = (r) => ((r * 180) / Math.PI).toFixed(1);

// smallest gap between the cue's surface and any ball, walking along the cue in 2 mm steps
function minGap(cb, angle, side, height, R, balls, lift, gap = 0.012) {
  // vectors in table coordinates: d along the shot, back up the cue, right and up across it
  const d = [Math.cos(angle), Math.sin(angle), 0];
  const back = [-d[0] * Math.cos(lift), -d[1] * Math.cos(lift), Math.sin(lift)];
  const right = [d[1], -d[0], 0];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const up = cross(right, back).map((v) => -v); // across the cue, pointing up
  const k = Math.sqrt(Math.max(0, 1 - side * side - height * height)) * R + gap;
  const t = [0, 1, 2].map((i) => [cb.x, cb.y, R][i] + right[i] * side * R + up[i] * height * R + back[i] * k);
  if (up[2] <= 0) throw new Error('up points down');
  let worst = Infinity;
  for (let L = 0; L <= 1.47; L += 0.002) {
    const p = [t[0] + back[0] * L, t[1] + back[1] * L, t[2] + back[2] * L];
    for (const b of balls) {
      const g = Math.hypot(p[0] - b.x, p[1] - b.y, p[2] - R) - R - cueRadiusAt(L);
      worst = Math.min(worst, g);
    }
  }
  return worst;
}

const POOL = 0.028575;
const SNK = 0.02625;
const cb = { x: 0.2, y: 0.1 };

check('no balls: cue stays at 3.5 degrees', cueLift(cb, 0.7, 0, 0, POOL, []) === BASE_LIFT);
const far = [{ x: 0.2, y: 0.6 }];
check('ball well off the line: no raise', cueLift(cb, 0, 0, 0, POOL, far) === BASE_LIFT);

const cases = [
  ['touching, straight behind', POOL, 0, 2 * POOL + 0.0005, 0, 0],
  ['touching, straight behind, snooker', SNK, 1.1, 2 * SNK + 0.0005, 0, 0],
  ['5 cm behind', POOL, 2.3, 0.05 + 2 * POOL, 0, 0],
  ['30 cm behind', POOL, -0.4, 0.3, 0, 0],
  ['touching, a little to one side, with side spin', POOL, 0.3, 2 * POOL, 0.02, 0.4],
  ['touching behind, low tip', POOL, 0.9, 2 * POOL + 0.001, 0, -0.5],
];
for (const [name, R, a, s, p, side, height = 0] of cases.map((c) => [...c, c[6]])) {
  const ball = {
    x: cb.x - Math.cos(a) * s + Math.sin(a) * p,
    y: cb.y - Math.sin(a) * s - Math.cos(a) * p,
  };
  const lift = cueLift(cb, a, side, height ?? 0, R, [ball]);
  const g = minGap(cb, a, side, height ?? 0, R, [ball], lift);
  check(`${name}: cue clears the ball`, g > 0, `raised ${deg(lift)} deg, ${(g * 1000).toFixed(1)} mm clear`);
  check(`${name}: raise is not more than needed`, lift === BASE_LIFT || minGap(cb, a, side, height ?? 0, R, [ball], lift - (1 * Math.PI) / 180) < 0.002);
}

// a ball 30 cm behind needs only a small raise, a touching one a steep one
const l30 = cueLift(cb, 0, 0, 0, POOL, [{ x: cb.x - 0.3, y: cb.y }]);
const lt = cueLift(cb, 0, 0, 0, POOL, [{ x: cb.x - 2 * POOL - 0.0005, y: cb.y }]);
check('farther ball needs a smaller raise', l30 < lt && l30 < (15 * Math.PI) / 180, `${deg(l30)} vs ${deg(lt)} deg`);

// the camera: looking over a touching ball at the cue ball, and above the raised cue
for (const [back, base] of [
  [0.62, 0.17],
  [0.5, 0.135],
]) {
  const ball = { x: cb.x - 2 * POOL - 0.0005, y: cb.y };
  const lift = cueLift(cb, 0, 0, 0, POOL, [ball]);
  const h = eyeHeight(cb, 0, POOL, [ball], back, base, lift);
  const s = 2 * POOL;
  const lineAt = POOL * 1.4 + (h - POOL * 1.4) * (s / back);
  check(`eye ${back} m back sees over the touching ball`, lineAt > 2 * POOL, `eye ${(h * 100).toFixed(1)} cm, sight ${(lineAt * 1000).toFixed(0)} mm over the cloth there`);
  const cueAt = POOL + back * Math.tan(lift);
  check(`eye ${back} m back sits above the raised cue`, h > cueAt + 0.02, `${(h * 100).toFixed(1)} vs ${(cueAt * 100).toFixed(1)} cm`);
  check(`eye ${back} m back unchanged with nothing in the way`, eyeHeight(cb, 0, POOL, [], back, base) === base);
}

if (fails) {
  console.log(`${fails} failed`);
  process.exit(1);
}
