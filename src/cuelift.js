// Keeping the cue and the close-up cameras out of the other balls.
//
// When a ball sits behind the cue ball on the line of the shot, a player raises the butt of
// the cue to reach over it. cueLift finds the smallest raise that clears every ball, and
// eyeHeight lifts the close-up cameras so they look over that ball at the cue ball, above the
// raised cue. Table coordinates: x along the table, y across it, z up from the cloth.

// Radius of the cue L metres back from the tip (it tapers from about 6 mm to 15 mm).
export function cueRadiusAt(L) {
  return 0.0063 + 0.0058 * Math.max(0, Math.min(1.47, L));
}

export const BASE_LIFT = (3.5 * Math.PI) / 180;
const MAX_LIFT = (80 * Math.PI) / 180;
const STEP = (0.5 * Math.PI) / 180;
const MARGIN = 0.002; // metres of air between the cue and a ball

// balls: [{x, y}] of the other balls on the table (not the cue ball).
// Returns the lift in radians, from 3.5 degrees up to 80.
export function cueLift(cb, angle, side, height, R, balls, gap = 0.012) {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const depth = Math.sqrt(Math.max(0, 1 - side * side - height * height)) * R + gap;
  // only balls near the line behind the cue ball can touch the cue
  const near = balls.filter((b) => {
    const wx = b.x - cb.x;
    const wy = b.y - cb.y;
    const along = -(wx * ca + wy * sa);
    const across = Math.abs(-wx * sa + wy * ca);
    return along > -R && across < 2 * R + 0.02;
  });
  if (!near.length) return BASE_LIFT;
  for (let lift = BASE_LIFT; lift < MAX_LIFT; lift += STEP) {
    const t = cueTip(cb, angle, side, height, R, lift, depth);
    let clear = true;
    for (const b of near) {
      const wx = b.x - t.x;
      const wy = b.y - t.y;
      const wz = R - t.z;
      const L = Math.max(0, Math.min(1.47, wx * t.bx + wy * t.by + wz * t.bz));
      const dx = wx - L * t.bx;
      const dy = wy - L * t.by;
      const dz = wz - L * t.bz;
      if (Math.hypot(dx, dy, dz) < R + cueRadiusAt(L) + MARGIN) {
        clear = false;
        break;
      }
    }
    if (clear) return lift;
  }
  return MAX_LIFT;
}

// Where the tip sits and which way the cue runs back from it, for a cue raised by lift.
// Matches buildCue's place(): the tip offset is measured across the cue.
export function cueTip(cb, angle, side, height, R, lift, depth) {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const c = Math.cos(lift);
  const s = Math.sin(lift);
  const bx = -ca * c;
  const by = -sa * c;
  const bz = s;
  // across the cue: right is (sa, -ca, 0) on the table, up is (ca s, sa s, c)
  return {
    x: cb.x + sa * side * R + ca * s * height * R + bx * depth,
    y: cb.y - ca * side * R + sa * s * height * R + by * depth,
    z: R + c * height * R + bz * depth,
    bx,
    by,
    bz,
  };
}

// The eye sits `back` metres behind the cue ball on the line of the shot. Returns the height
// it needs (at least `base`) to see the cue ball over any ball in between and to stay above
// the cue raised by `lift`.
export function eyeHeight(cb, angle, R, balls, back, base, lift = BASE_LIFT) {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  let h = Math.max(base, R + back * Math.tan(lift) + 0.05);
  for (const b of balls) {
    const wx = b.x - cb.x;
    const wy = b.y - cb.y;
    const s = -(wx * ca + wy * sa); // distance behind the cue ball
    const p = Math.abs(-wx * sa + wy * ca);
    const r = R * 1.15;
    if (s <= 0 || s >= back || p >= r) continue;
    // the sight line from the eye to the top half of the cue ball must pass over this ball
    const over = Math.sqrt(r * r - p * p);
    h = Math.max(h, R * 1.4 + (over - R * 0.4) * (back / s));
  }
  return h;
}
