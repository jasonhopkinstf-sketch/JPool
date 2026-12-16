// Checks for the down-the-cue stroke: speed read at contact, and the power help band.
import { speedAt, bandFor, assistPower, SHOT } from '../src/shotmode.js';

let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) fails++;
};

// A steady push at 2 m/s sampled every 8 ms (about a phone's touch rate), from 0.2 m back.
const steady = [];
for (let t = 0; t <= 100; t += 8) steady.push({ t, u: 0.2 - 2 * (t / 1000) });
const v1 = speedAt(steady, 100);
check('steady 2 m/s push reads 2 m/s', Math.abs(v1 - 2) < 0.01, v1.toFixed(3));

// Jittery touch samples: the averaged reading stays close.
const jit = steady.map((s, i) => ({ t: s.t, u: s.u + (i % 2 ? 0.002 : -0.002) }));
const v2 = speedAt(jit, 100);
check('jittery 2 m/s push still reads near 2', Math.abs(v2 - 2) < 0.25, v2.toFixed(3));

// Accelerating through the ball: the reading is the speed over the last part of the stroke,
// not the average of the whole stroke and not one noisy pair of samples.
const acc = [];
for (let t = 0; t <= 200; t += 8) acc.push({ t, u: 0.3 - 0.5 * 30 * (t / 1000) ** 2 });
const v3 = speedAt(acc, 200);
const whole = (acc[0].u - acc[acc.length - 1].u) / 0.2;
check('accelerating stroke reads the late speed', v3 > whole * 1.4 && v3 < 6.2, `${v3.toFixed(2)} vs whole-stroke ${whole.toFixed(2)}`);

// A cue pulled back reads as negative (not a strike).
const back = steady.map((s) => ({ t: s.t, u: 0.4 - s.u }));
check('drawing back reads negative', speedAt(back, 100) < 0);

// Power help: wide band at normal pace, narrower when hard.
check('band is 30% at a normal pace', Math.abs(bandFor(2) - 0.3) < 1e-9);
check('band narrows to 12% for a hard shot', Math.abs(bandFor(8) - 0.12) < 1e-9);
const a = assistPower(2.4, 2.0);
check('a stroke 20% over at normal pace is pulled close', a.inBand && Math.abs(a.speed - 2.12) < 1e-9, a.speed.toFixed(2));
const b = assistPower(8.0, 6.5);
check('a stroke 23% over on a hard shot is left alone', !b.inBand && b.speed === 8.0);
const c = assistPower(3, null);
check('no target leaves the speed alone', c.speed === 3);
check('strike threshold is below a soft pot pace', SHOT.MIN_STRIKE < 0.5);

if (fails) {
  console.log(`${fails} failed`);
  process.exit(1);
}
