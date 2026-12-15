// Practice layouts: ways to start a practice frame without breaking a rack.
// Pure functions over the table dimensions, so tests can check them.
//
// Pool drills are drawn from well-known practice routines:
// - Spread: Dr Dave's progressive scatter drill (balls thrown out at random,
//   ball in hand, clear them). https://drdavepoolinfo.com/faq/drill/3-ball/
// - Line, Ladder and Rail: the UWW Billiards Club drill pages.
//   https://sites.google.com/uww.edu/uwwbilliardsclub/drills/d
// - L: the "L drill" (balls in an L shape, all into one corner).
// Snooker:
// - Line-up: the classic reds-on-the-spot-line break-building routine.
// - Colours: the colours on their spots, cleared in order.
import { makeBall } from '../physics/engine.js';
import { spots, SNK, newFrame } from './rules.js';

export const POOL_LAYOUTS = [
  { id: 'spread', name: 'Spread', tip: 'Balls spread out, ball in hand. Clear them in any order.' },
  { id: 'line', name: 'Line', tip: 'Line drill: five balls across the middle. Pot each one into a corner pocket, playing from behind the head string.' },
  { id: 'ladder', name: 'Ladder', tip: 'Ladder drill: pot the balls on the diagonal in order, 1 first, without touching a cushion with the white.' },
  { id: 'l', name: 'L', tip: 'L drill: pot every ball into the far corner pocket near the L, in any order.' },
  { id: 'rail', name: 'Rail', tip: 'Rail drill: pot each ball along the cushion into the nearest corner pocket.' },
  { id: 'rack', name: 'Break', tip: '' },
];

export const SNOOKER_LAYOUTS = [
  { id: 'spread', name: 'Spread', tip: 'Reds spread out, colours on their spots. Make a break: red, colour, red.' },
  { id: 'lineup', name: 'Line-up', tip: 'Line-up: reds in a line on the middle of the table. Red, colour, red, and keep the white near the line.' },
  { id: 'colours', name: 'Colours', tip: 'Colours: clear yellow, green, brown, blue, pink and black in order.' },
  { id: 'rack', name: 'Break', tip: '' },
];

export const layoutsFor = (kind) => (kind === 'practiceSnooker' ? SNOOKER_LAYOUTS : POOL_LAYOUTS);

// Where a potted ball aims at: the middle of each pocket mouth.
export function pocketTargets(d) {
  const L2 = d.playLength / 2;
  const W2 = d.playWidth / 2;
  const out = [];
  for (const sy of [-1, 1]) {
    out.push({ x: -L2, y: sy * W2, side: false });
    out.push({ x: 0, y: sy * W2, side: true });
    out.push({ x: L2, y: sy * W2, side: false });
  }
  return out;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Is there a pocket this ball can roll straight into without touching another ball?
// Side pockets only count when the ball comes in at a sensible angle.
export function hasClearPocket(b, others, d) {
  const R = d.ballRadius;
  for (const p of pocketTargets(d)) {
    const dx = p.x - b.x;
    const dy = p.y - b.y;
    const dist = Math.hypot(dx, dy);
    if (p.side && Math.abs(dy) / dist < 0.55) continue; // more than about 57° off square
    let clear = true;
    for (const o of others) {
      if (o === b) continue;
      if (distToSegment(o.x, o.y, b.x, b.y, p.x, p.y) < 2 * R + 0.004) {
        clear = false;
        break;
      }
    }
    if (clear) return true;
  }
  return false;
}

// Random spots with room around each ball, kept off the cushions and out of the pockets.
// Tries a few times for a layout where nearly every ball has a pocket.
function scatter(ids, d, rand, fixed, opts = {}) {
  const R = d.ballRadius;
  const L2 = d.playLength / 2;
  const W2 = d.playWidth / 2;
  const margin = opts.margin ?? 2.6 * R;
  const pockets = pocketTargets(d);
  let best = null;
  let bestBlocked = Infinity;
  for (let attempt = 0; attempt < 40; attempt++) {
    let gap = opts.gap ?? 7 * R;
    const placed = [];
    for (const id of ids) {
      let ok = false;
      for (let tries = 0; tries < 400 && !ok; tries++) {
        if (tries > 0 && tries % 100 === 0) gap *= 0.85; // crowded: allow a little closer
        const x = -L2 + margin + rand() * (2 * (L2 - margin));
        const y = -W2 + margin + rand() * (2 * (W2 - margin));
        if (pockets.some((p) => Math.hypot(p.x - x, p.y - y) < 0.16)) continue;
        if ([...fixed, ...placed].some((o) => Math.hypot(o.x - x, o.y - y) < Math.max(gap, o.keep || 0))) continue;
        placed.push({ id, x, y });
        ok = true;
      }
      if (!ok) placed.push(null);
    }
    if (placed.includes(null)) continue;
    const all = [...fixed, ...placed];
    const blocked = placed.filter((b) => !hasClearPocket(b, all, d)).length;
    if (blocked < bestBlocked) {
      best = placed;
      bestBlocked = blocked;
    }
    if (blocked <= (opts.allowBlocked ?? 1)) break;
  }
  return best || [];
}

// An open spot for the white, as near to `want` as it can be.
function placeCue(want, balls, d) {
  const R = d.ballRadius;
  const free = (x, y) => balls.every((b) => Math.hypot(b.x - x, b.y - y) > 4 * R);
  for (let r = 0; r < 0.6; r += 0.03) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
      const x = want[0] + r * Math.cos(a);
      const y = want[1] + r * Math.sin(a);
      if (Math.abs(x) < d.playLength / 2 - 2 * R && Math.abs(y) < d.playWidth / 2 - 2 * R && free(x, y)) return [x, y];
      if (r === 0) break;
    }
  }
  return want;
}

// Balls for a practice layout, or null for the normal rack.
export function layoutBalls(kind, layout, d, rand = Math.random) {
  const R = d.ballRadius;
  const L2 = d.playLength / 2;
  const W2 = d.playWidth / 2;
  const sp = spots(kind, d);
  const out = [];
  const add = (id, x, y) => out.push({ id, x, y });
  let cueAt;
  if (kind === 'practiceSnooker') {
    const colours = [SNK.yellow, SNK.green, SNK.brown, SNK.blue, SNK.pink, SNK.black];
    if (layout === 'spread') {
      // Keep the colour spots free so every colour can go back on its spot.
      const fixed = colours.map((id) => ({ id, x: sp[id][0], y: sp[id][1], keep: 5 * R }));
      fixed.forEach((b) => add(b.id, b.x, b.y));
      const reds = scatter([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], d, rand, fixed, { gap: 6 * R, allowBlocked: 2 });
      reds.forEach((b) => add(b.id, b.x, b.y));
      cueAt = [sp.baulkX - 0.1, 0.05];
    } else if (layout === 'lineup') {
      colours.forEach((id) => add(id, sp[id][0], sp[id][1]));
      // Reds evenly between the colours on the spot line: 6 brown-blue, 5 blue-pink, 4 pink-black.
      const legs = [
        [sp[SNK.brown][0], sp[SNK.blue][0], 6],
        [sp[SNK.blue][0], sp[SNK.pink][0], 5],
        [sp[SNK.pink][0], sp[SNK.black][0], 4],
      ];
      let id = 1;
      for (const [a, b, n] of legs) for (let i = 1; i <= n; i++) add(id++, a + ((b - a) * i) / (n + 1), 0);
      cueAt = [sp[SNK.blue][0] - 0.25, 0.18];
    } else if (layout === 'colours') {
      colours.forEach((id) => add(id, sp[id][0], sp[id][1]));
      cueAt = [sp.baulkX - 0.12, -0.15];
    } else return null;
  } else {
    if (layout === 'spread') {
      scatter([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], d, rand, [], { allowBlocked: 1 }).forEach((b) => add(b.id, b.x, b.y));
      cueAt = [sp.head[0], 0];
    } else if (layout === 'line') {
      // Five balls across the centre line, about 7 inches apart.
      const gap = 0.18;
      for (let i = 0; i < 5; i++) add(i + 1, 0.0, (i - 2) * gap);
      cueAt = [sp.head[0] - 0.05, 0];
    } else if (layout === 'ladder') {
      // Five balls evenly along the corner-to-corner diagonal.
      for (let i = 1; i <= 5; i++) {
        const t = i / 6;
        add(i, -L2 + 2 * L2 * t, -W2 + 2 * W2 * t);
      }
      cueAt = [-L2 / 2, W2 / 2];
    } else if (layout === 'l') {
      // An L of seven balls, about 2 inches apart, all to go in the top right corner.
      const step = 2 * R + 0.05;
      const cx = L2 / 2;
      const cy = W2 - 0.12;
      let id = 1;
      for (let i = 0; i < 4; i++) add(id++, cx - i * step, cy);
      for (let i = 1; i <= 3; i++) add(id++, cx, cy - i * step);
      cueAt = [0, -W2 / 2];
    } else if (layout === 'rail') {
      // Six balls along one long cushion, about 3 inches off it, three near each corner.
      const y = W2 - R - 0.075;
      const xs = [0.32, 0.55, 0.78];
      let id = 1;
      for (const x of xs) add(id++, -(L2 - x), y);
      for (const x of xs) add(id++, L2 - x, y);
      cueAt = [0, -W2 / 3];
    } else return null;
  }
  const [cx, cy] = placeCue(cueAt, out, d);
  return [makeBall(0, cx, cy), ...out.map((b) => makeBall(b.id, b.x, b.y))];
}

// A practice frame laid out with one of the layouts above ('rack' keeps the normal break).
export function practiceFrame(kind, layout, d, rand = Math.random) {
  const fs = newFrame(kind, d, { rand });
  const balls = layout && layout !== 'rack' ? layoutBalls(kind, layout, d, rand) : null;
  if (balls) {
    fs.balls = balls;
    fs.isBreak = false;
    fs.ballInHand = 'anywhere';
  }
  fs.layout = balls ? layout : 'rack';
  return fs;
}
