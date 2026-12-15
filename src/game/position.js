// Position play: the player picks the ball to pot and where the cue ball should finish;
// this works out the pocket, the aim, the spin and the pace that get closest, using the
// same physics as the game with only the cue ball and that object ball on the table.
import { simulate, strike, cloneBalls } from '../physics/engine.js';

const hyp = Math.hypot;

// The pocket that needs the thinnest cut, and the aim that sends the object ball there.
export function potAim(balls, geom, objId) {
  const R = geom.R;
  const c = balls.find((b) => b.id === 0);
  const o = balls.find((b) => b.id === objId);
  let best = null;
  geom.pockets.forEach((p, k) => {
    const tx = p.aimX ?? p.x;
    const ty = p.aimY ?? p.y;
    const ol = hyp(tx - o.x, ty - o.y);
    const ux = (tx - o.x) / ol;
    const uy = (ty - o.y) / ol;
    const gx = o.x - ux * 2 * R;
    const gy = o.y - uy * 2 * R;
    const cl = hyp(gx - c.x, gy - c.y);
    if (cl < 1e-6) return;
    const dx = (gx - c.x) / cl;
    const dy = (gy - c.y) / cl;
    const cut = Math.acos(Math.max(-1, Math.min(1, dx * ux + dy * uy)));
    if (cut > (80 * Math.PI) / 180) return;
    // thin cuts and long pots are harder: weigh both
    const cost = cut * 1.6 + ol * 0.25 + cl * 0.1;
    if (!best || cost < best.cost) best = { pocket: k, angle: Math.atan2(dy, dx), cut, cost };
  });
  return best;
}

// Play one shot with just the two balls and say where they end up.
export function twoBallShot(balls, geom, P, objId, shot) {
  const two = cloneBalls(balls.filter((b) => b.id === 0 || b.id === objId));
  const cue = two.find((b) => b.id === 0);
  strike(cue, shot, P, geom.R);
  const r = simulate(two, geom, P, { record: false, maxTime: 14 });
  const end = r.balls.find((b) => b.id === 0);
  const inOff = r.events.some((e) => e.type === 'pocket' && e.i === 0);
  const potted = r.events.some((e) => e.type === 'pocket' && e.i === objId);
  const firstHit = r.events.find((e) => e.type === 'ball');
  return { land: [end.x, end.y], inOff, potted, hitFirst: !!firstHit };
}

// Search spin and pace for the cue ball to finish nearest the target while the object
// ball still drops. A coarse sweep, then a finer one around the best.
export function positionSearch({ balls, geom, P, objId, angle, target }) {
  const score = (s) => {
    const r = twoBallShot(balls, geom, P, objId, s);
    const miss = hyp(r.land[0] - target[0], r.land[1] - target[1]);
    return { ...r, shot: s, miss, cost: miss + (r.potted ? 0 : 2) + (r.inOff ? 3 : 0) };
  };
  let best = null;
  const take = (r) => {
    if (!best || r.cost < best.cost) best = r;
  };
  for (const speed of [0.9, 1.4, 2, 2.8, 3.8, 5, 6.5, 8.5]) {
    for (const height of [-0.55, -0.25, 0, 0.3, 0.55]) take(score({ angle, speed, side: 0, height }));
  }
  const b0 = best.shot;
  for (const ds of [0.82, 1, 1.22]) {
    for (const dh of [-0.12, 0, 0.12]) {
      for (const side of [-0.4, -0.2, 0, 0.2, 0.4]) {
        const height = Math.max(-0.6, Math.min(0.6, b0.height + dh));
        if (Math.hypot(side, height) > 0.62) continue;
        take(score({ angle, speed: Math.min(10, b0.speed * ds), side, height }));
      }
    }
  }
  return best;
}

// Plain words for a shot: the spin and the pace.
export function describeShot(s, snooker) {
  const parts = [];
  const h = s.height;
  if (h > 0.4) parts.push('strong top');
  else if (h > 0.15) parts.push('a little top');
  else if (h < -0.4) parts.push(snooker ? 'deep screw' : 'deep draw');
  else if (h < -0.15) parts.push(snooker ? 'a little screw' : 'a little draw');
  else parts.push('stun (centre ball)');
  const sd = Math.abs(s.side);
  if (sd > 0.3) parts.push(`plenty of ${s.side > 0 ? 'right' : 'left'} side`);
  else if (sd > 0.1) parts.push(`a touch of ${s.side > 0 ? 'right' : 'left'} side`);
  const v = s.speed;
  const pace = v < 1.2 ? 'very soft' : v < 2.2 ? 'soft' : v < 3.6 ? 'medium' : v < 5.5 ? 'firm' : 'hard';
  return `${parts.join(' with ')}, ${pace} pace`;
}
