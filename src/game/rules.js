// Rules and scoring for 8-ball, 9-ball and snooker. Pure functions over plain objects,
// so the computer opponent can try a shot and ask "what would the referee say?".
import { makeBall } from '../physics/engine.js';

export const GAMES = {
  eight: { name: '8-ball', table: 'american9' },
  nine: { name: '9-ball', table: 'american9' },
  snooker: { name: 'Snooker', table: 'snooker12' },
  practice: { name: 'Practice', table: 'american9' },
  practiceSnooker: { name: 'Snooker practice', table: 'snooker12' },
};

// Snooker ball ids: 0 cue, 1-15 reds, then the colours.
export const SNK = { yellow: 16, green: 17, brown: 18, blue: 19, pink: 20, black: 21 };
export const SNK_VALUE = { 16: 2, 17: 3, 18: 4, 19: 5, 20: 6, 21: 7 };
const COLOUR_BY_VALUE = { 2: 16, 3: 17, 4: 18, 5: 19, 6: 20, 7: 21 };
export const COLOUR_NAME = { 16: 'yellow', 17: 'green', 18: 'brown', 19: 'blue', 20: 'pink', 21: 'black' };
export const isRed = (id) => id >= 1 && id <= 15;
const snkValue = (id) => (isRed(id) ? 1 : SNK_VALUE[id] || 0);

// ---------- table spots ----------
export function spots(kind, d) {
  const L2 = d.playLength / 2;
  if (kind === 'snooker' || kind === 'practiceSnooker') {
    const xb = -L2 + d.baulk;
    return {
      baulkX: xb,
      dRadius: d.dRadius,
      [SNK.brown]: [xb, 0],
      [SNK.yellow]: [xb, -d.dRadius],
      [SNK.green]: [xb, d.dRadius],
      [SNK.blue]: [0, 0],
      [SNK.pink]: [L2 / 2, 0],
      [SNK.black]: [L2 - d.blackFromTop, 0],
    };
  }
  return { head: [-L2 / 2, 0], foot: [L2 / 2, 0], headX: -L2 / 2 };
}

function rackPositions(d, rows, apexX) {
  const R = d.ballRadius;
  const gap = 1.0006;
  const step = 2 * R * Math.cos(Math.PI / 6) * gap;
  const out = [];
  rows.forEach((row, i) => row.forEach((n, j) => out.push([n, apexX + i * step, (j - i / 2) * 2 * R * gap])));
  return out;
}

// A little random shuffle of the non-fixed rack balls, from a seed.
function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newFrame(kind, d, opts = {}) {
  const rand = opts.rand || Math.random;
  const breaker = opts.breaker ?? 0;
  const sp = spots(kind, d);
  const L2 = d.playLength / 2;
  const balls = [];
  let fs;
  if (kind === 'eight' || kind === 'practice') {
    // 8 in the middle, a solid and a stripe in the back corners, the rest mixed.
    const solids = shuffle([2, 3, 4, 5, 6, 7], rand);
    const stripes = shuffle([9, 10, 11, 12, 13, 14, 15], rand);
    const back = [solids.pop(), stripes.pop()];
    if (rand() < 0.5) back.reverse();
    const rest = shuffle([...solids, ...stripes], rand);
    const rows = [[1], [rest[0], rest[1]], [rest[2], 8, rest[3]], [rest[4], rest[5], rest[6], rest[7]], [back[0], rest[8], rest[9], rest[10], back[1]]];
    for (const [n, x, y] of rackPositions(d, rows, sp.foot[0])) balls.push(makeBall(n, x, y));
    balls.unshift(makeBall(0, sp.head[0] - 0.05, 0.08));
    fs = { kind, turn: breaker, open: true, groups: [null, null], isBreak: true, ballInHand: kind === 'practice' ? 'anywhere' : 'kitchen' };
  } else if (kind === 'nine') {
    const mid = shuffle([2, 3, 4, 5, 6, 7, 8], rand);
    const rows = [[1], [mid[0], mid[1]], [mid[2], 9, mid[3]], [mid[4], mid[5]], [mid[6]]];
    // Diamond: rows 4 and 5 are offset like a triangle's, then narrow again.
    const R = d.ballRadius;
    const gap = 1.0006;
    const step = 2 * R * Math.cos(Math.PI / 6) * gap;
    const widths = [1, 2, 3, 2, 1];
    rows.forEach((row, i) => row.forEach((n, j) => balls.push(makeBall(n, sp.foot[0] + i * step, (j - (widths[i] - 1) / 2) * 2 * R * gap))));
    balls.unshift(makeBall(0, sp.head[0] - 0.05, 0.08));
    fs = { kind, turn: breaker, isBreak: true, ballInHand: 'kitchen' };
  } else {
    const R = d.ballRadius;
    for (const id of [SNK.yellow, SNK.green, SNK.brown, SNK.blue, SNK.pink, SNK.black]) balls.push(makeBall(id, sp[id][0], sp[id][1]));
    const rows = [[1], [2, 3], [4, 5, 6], [7, 8, 9, 10], [11, 12, 13, 14, 15]];
    for (const [n, x, y] of rackPositions(d, rows, sp[SNK.pink][0] + 2 * R + 0.002)) balls.push(makeBall(n, x, y));
    balls.unshift(makeBall(0, sp.baulkX - d.dRadius * 0.45, -d.dRadius * 0.4));
    fs = { kind, turn: breaker, scores: [0, 0], breakPts: 0, highBreak: [0, 0], ballOn: 'red', isBreak: true, ballInHand: 'D', lastPotted: null };
  }
  fs.balls = balls;
  fs.message = '';
  return fs;
}

// Which balls the shooter may legally hit first.
export function legalTargets(fs) {
  const on = fs.balls.filter((b) => b.on && b.id !== 0).map((b) => b.id);
  if (fs.kind === 'practice' || fs.kind === 'practiceSnooker') return on;
  if (fs.kind === 'nine') return [Math.min(...on)];
  if (fs.kind === 'eight') {
    if (fs.open) return on.filter((id) => id !== 8);
    const g = fs.groups[fs.turn];
    const mine = on.filter((id) => inGroup(id, g));
    return mine.length ? mine : [8];
  }
  // snooker
  if (fs.ballOn === 'red') return on.filter(isRed);
  if (fs.ballOn === 'colour') return on.filter((id) => !isRed(id));
  return [COLOUR_BY_VALUE[fs.ballOn]];
}

// Balls the shooter may pot to keep the turn (used by the computer for position play).
export function pottable(fs) {
  return legalTargets(fs);
}

const inGroup = (id, g) => (g === 'solids' ? id >= 1 && id <= 7 : g === 'stripes' ? id >= 9 && id <= 15 : false);

// Summary of what happened, from the simulation's events.
export function summarise(events) {
  let firstHit = null;
  let firstT = Infinity;
  const potted = [];
  let rail = false;
  for (const e of events) {
    if (e.type === 'ball' && firstHit == null && (e.i === 0 || e.j === 0)) {
      firstHit = e.i === 0 ? e.j : e.i;
      firstT = e.t;
    }
    if (e.type === 'pocket') potted.push(e.i);
  }
  for (const e of events) {
    if (e.t < firstT) continue;
    if (e.type === 'cushion' || e.type === 'jaw' || (e.type === 'pocket' && e.i !== 0)) rail = true;
  }
  return { firstHit, potted, cuePotted: potted.includes(0), rail };
}

// Put a ball back on its spot, or the nearest free place toward the far cushion.
function respot(balls, id, pos, d, alt = []) {
  const R = d.ballRadius;
  const free = (x, y) => balls.every((b) => !b.on || b.id === id || Math.hypot(b.x - x, b.y - y) > 2 * R + 0.001);
  let [x, y] = pos;
  if (!free(x, y)) {
    const spot = alt.find((p) => free(p[0], p[1]));
    if (spot) [x, y] = spot;
    else {
      let k = 0;
      while (!free(x, y) && k++ < 400) x += 0.003;
      if (!free(x, y)) {
        [x, y] = pos;
        while (!free(x, y) && k++ < 800) x -= 0.003;
      }
    }
  }
  const b = balls.find((bb) => bb.id === id);
  Object.assign(b, { on: true, x, y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0, pocket: undefined });
}

// The referee. Returns the next frame state and what happened, without touching fs.
// fs is the state before the shot; after is the balls where the shot left them.
export function judge(fs, sum, after, d, rulesOpt = {}) {
  const balls = after.map((b) => ({ ...b, q: b.q.slice() }));
  const next = { ...fs, balls, isBreak: false, ballInHand: null };
  const other = 1 - fs.turn;
  const potted = sum.potted.filter((id) => id !== 0);
  const res = { foul: false, reason: '', continues: false, frameOver: false, winner: null, points: 0, message: '' };
  const handRule = rulesOpt.ballInHand || 'anywhere';
  const foul = (reason) => {
    res.foul = true;
    res.reason = reason;
  };

  if (fs.kind === 'practice' || fs.kind === 'practiceSnooker') {
    next.turn = fs.turn;
    if (sum.cuePotted) next.ballInHand = 'anywhere';
    res.continues = true;
    res.message = potted.length ? `Potted ${potted.length === 1 ? 'a ball' : potted.length + ' balls'}.` : '';
    if (fs.kind === 'practiceSnooker') {
      // As in a real break: colours go back on their spots while any red is left.
      const sp = spots('snooker', d);
      const colourSpots = [SNK.black, SNK.pink, SNK.blue, SNK.brown, SNK.green, SNK.yellow].map((id) => sp[id]);
      const redsLeft = balls.some((b) => b.on && isRed(b.id));
      if (redsLeft) for (const id of potted) if (!isRed(id)) respot(balls, id, sp[id], d, colourSpots);
    }
    if (potted.length && !balls.some((b) => b.on && b.id !== 0)) res.message = 'Table cleared. Pick a layout to go again.';
    next.message = res.message;
    return { next, res };
  }

  if (fs.kind === 'eight' || fs.kind === 'nine') {
    const targets = legalTargets(fs);
    if (sum.cuePotted) foul('Cue ball potted');
    else if (sum.firstHit == null) foul('No ball hit');
    else if (!targets.includes(sum.firstHit)) foul(fs.kind === 'nine' ? `Must hit the ${targets[0]} first` : sum.firstHit === 8 ? 'Hit the 8 first' : 'Hit the wrong group first');
    else if (!sum.rail && !potted.length) foul('No cushion after contact');

    if (fs.kind === 'nine') {
      if (potted.includes(9)) {
        if (!res.foul) {
          res.frameOver = true;
          res.winner = fs.turn;
          res.message = 'Nine ball potted. Rack over.';
        } else {
          const sp = spots('nine', d);
          respot(balls, 9, sp.foot, d);
        }
      }
      if (!res.frameOver) {
        if (res.foul) {
          next.turn = other;
          next.ballInHand = handRule === 'behind' ? 'kitchen' : 'anywhere';
          res.message = `Foul: ${res.reason}. Ball in hand.`;
        } else if (potted.length) {
          next.turn = fs.turn;
          res.continues = true;
          res.message = '';
        } else {
          next.turn = other;
        }
      }
    } else {
      // 8-ball
      const g = fs.groups[fs.turn];
      const clearedBefore = !fs.open && g && !fs.balls.some((b) => b.on && inGroup(b.id, g));
      if (potted.includes(8)) {
        if (fs.isBreak && !res.foul) {
          respot(balls, 8, spots('eight', d).foot, d);
          res.message = 'Eight ball potted on the break: it goes back on the spot.';
        } else {
          res.frameOver = true;
          const legal = clearedBefore && !res.foul;
          res.winner = legal ? fs.turn : other;
          res.message = legal ? 'Eight ball potted. Rack over.' : res.foul ? 'Eight ball potted on a foul: rack lost.' : 'Eight ball potted too early: rack lost.';
        }
      }
      if (!res.frameOver) {
        const pots = potted.filter((id) => id !== 8);
        if (!res.foul && fs.open && pots.length && !fs.isBreak) {
          const first = pots[0];
          const mine = first < 8 ? 'solids' : 'stripes';
          next.groups = fs.turn === 0 ? [mine, mine === 'solids' ? 'stripes' : 'solids'] : [mine === 'solids' ? 'stripes' : 'solids', mine];
          next.open = false;
          res.message = `${mine === 'solids' ? 'Solids' : 'Stripes'} for this player.`;
        }
        const gNow = next.groups[fs.turn];
        const potOwn = fs.open ? pots.length > 0 : pots.some((id) => inGroup(id, gNow));
        if (res.foul) {
          next.turn = other;
          next.ballInHand = handRule === 'behind' ? 'kitchen' : 'anywhere';
          res.message = `Foul: ${res.reason}. Ball in hand.`;
        } else if (potOwn) {
          next.turn = fs.turn;
          res.continues = true;
        } else {
          next.turn = other;
        }
      }
    }
    if (res.frameOver) next.turn = fs.turn;
    next.message = res.message;
    return { next, res };
  }

  // ---------- snooker ----------
  const sp = spots('snooker', d);
  const reds = fs.balls.filter((b) => b.on && isRed(b.id)).length;
  const colourSpots = [SNK.black, SNK.pink, SNK.blue, SNK.brown, SNK.green, SNK.yellow].map((id) => sp[id]);
  const respotColour = (id) => respot(balls, id, sp[id], d, colourSpots);
  next.scores = fs.scores.slice();
  next.highBreak = fs.highBreak.slice();
  let ballOnValue;
  let legalFirst;
  if (fs.ballOn === 'red') {
    ballOnValue = 1;
    legalFirst = (id) => isRed(id);
  } else if (fs.ballOn === 'colour') {
    ballOnValue = sum.firstHit && !isRed(sum.firstHit) ? snkValue(sum.firstHit) : 4;
    legalFirst = (id) => !isRed(id);
  } else {
    ballOnValue = fs.ballOn;
    legalFirst = (id) => id === COLOUR_BY_VALUE[fs.ballOn];
  }
  if (sum.cuePotted) foul('Cue ball potted');
  else if (sum.firstHit == null) foul('Missed all balls');
  else if (!legalFirst(sum.firstHit)) foul(`Hit the ${isRed(sum.firstHit) ? 'red' : COLOUR_NAME[sum.firstHit]} first`);
  let legalPots = [];
  if (!res.foul) {
    if (fs.ballOn === 'red') {
      if (potted.some((id) => !isRed(id))) foul('Potted a colour when a red was on');
      else legalPots = potted;
    } else if (fs.ballOn === 'colour') {
      const nominated = sum.firstHit;
      if (potted.some((id) => id !== nominated)) foul('Potted a ball that was not on');
      else legalPots = potted;
    } else {
      const want = COLOUR_BY_VALUE[fs.ballOn];
      if (potted.some((id) => id !== want)) foul('Potted a ball that was not on');
      else legalPots = potted;
    }
  }
  if (res.foul) {
    const involved = [ballOnValue, sum.firstHit ? snkValue(sum.firstHit) : 0, ...potted.map(snkValue)];
    const pen = Math.max(4, ...involved);
    next.scores[other] += pen;
    res.points = pen;
    res.message = `Foul: ${res.reason}. ${pen} points away.`;
    next.highBreak[fs.turn] = Math.max(next.highBreak[fs.turn], fs.breakPts);
    next.breakPts = 0;
    next.turn = other;
    if (sum.cuePotted) next.ballInHand = handRule === 'D' ? 'D' : 'anywhere';
    else next.ballInHand = handRule === 'anywhere' ? 'anywhere' : null;
    // Colours potted on a foul come back, unless the black was the last ball.
    const lastBlack = fs.ballOn === 7;
    for (const id of potted) if (!isRed(id) && !(lastBlack && id === SNK.black)) respotColour(id);
    if (lastBlack && potted.includes(SNK.black)) {
      res.frameOver = true;
    }
    const redsLeft = balls.filter((b) => b.on && isRed(b.id)).length;
    next.ballOn = redsLeft > 0 ? 'red' : lowestColour(balls);
  } else if (legalPots.length) {
    const pts = legalPots.reduce((a, id) => a + snkValue(id), 0);
    next.scores[fs.turn] += pts;
    next.breakPts = fs.breakPts + pts;
    res.points = pts;
    res.continues = true;
    next.turn = fs.turn;
    if (fs.ballOn === 'red') next.ballOn = 'colour';
    else if (fs.ballOn === 'colour') {
      respotColour(legalPots[0]);
      next.ballOn = reds > 0 ? 'red' : 2;
    } else {
      next.ballOn = fs.ballOn + 1;
      if (fs.ballOn === 7) res.frameOver = true;
    }
    res.message = `${pts} ${pts === 1 ? 'point' : 'points'}. Break ${next.breakPts}.`;
  } else {
    next.highBreak[fs.turn] = Math.max(next.highBreak[fs.turn], fs.breakPts);
    next.breakPts = 0;
    next.turn = other;
    const redsLeft = balls.filter((b) => b.on && isRed(b.id)).length;
    next.ballOn = fs.ballOn === 'colour' || fs.ballOn === 'red' ? (redsLeft > 0 ? 'red' : 2) : fs.ballOn;
    res.message = '';
  }
  if (res.frameOver) {
    next.highBreak[fs.turn] = Math.max(next.highBreak[fs.turn], next.breakPts);
    if (next.scores[0] === next.scores[1]) {
      // Tie on the black: it goes back on its spot and the frame goes on.
      respotColour(SNK.black);
      res.frameOver = false;
      next.ballOn = 7;
      next.turn = other;
      next.ballInHand = 'D';
      res.message = 'Scores level: the black is re-spotted.';
    } else {
      res.winner = next.scores[0] > next.scores[1] ? 0 : 1;
      res.message = 'Frame over.';
    }
  }
  next.message = res.message;
  return { next, res };
}

function lowestColour(balls) {
  for (let v = 2; v <= 7; v++) if (balls.some((b) => b.on && b.id === COLOUR_BY_VALUE[v])) return v;
  return 7;
}

// Points still on the table, for the snooker scoreboard.
export function pointsRemaining(fs) {
  if (fs.kind !== 'snooker') return 0;
  const reds = fs.balls.filter((b) => b.on && isRed(b.id)).length;
  if (fs.ballOn === 'red') return reds * 8 + 27;
  if (fs.ballOn === 'colour') return reds * 8 + 7 + 27;
  let s = 0;
  for (let v = fs.ballOn; v <= 7; v++) s += v;
  return s;
}

// Where the cue ball may be placed with ball in hand.
export function placeAllowed(fs, d, x, y) {
  const R = d.ballRadius;
  const L2 = d.playLength / 2;
  const W2 = d.playWidth / 2;
  if (Math.abs(x) > L2 - R || Math.abs(y) > W2 - R) return false;
  if (fs.balls.some((b) => b.on && b.id !== 0 && Math.hypot(b.x - x, b.y - y) < 2 * R + 0.001)) return false;
  if (fs.ballInHand === 'kitchen') return x <= -L2 / 2;
  if (fs.ballInHand === 'D') {
    const sp = spots('snooker', d);
    return x <= sp.baulkX && Math.hypot(x - sp.baulkX, y) <= sp.dRadius;
  }
  return true;
}

export function ballOnText(fs) {
  if (fs.kind === 'snooker') {
    if (fs.ballOn === 'red') return 'Ball on: red';
    if (fs.ballOn === 'colour') return 'Ball on: any colour';
    return `Ball on: ${COLOUR_NAME[COLOUR_BY_VALUE[fs.ballOn]]}`;
  }
  if (fs.kind === 'nine') return `Ball on: ${legalTargets(fs)[0]}`;
  if (fs.kind === 'eight') {
    if (fs.open) return fs.isBreak ? 'Break' : 'Open table';
    const g = fs.groups[fs.turn];
    const left = fs.balls.filter((b) => b.on && inGroup(b.id, g)).length;
    return left ? `${g === 'solids' ? 'Solids' : 'Stripes'}: ${left} left` : 'On the 8';
  }
  return 'Practice';
}
