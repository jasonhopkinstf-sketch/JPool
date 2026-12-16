// Runs shots and the computer's thinking away from the drawing, so the game stays smooth.
import { simulate, strike, cloneBalls } from './physics/engine.js';
import { planShot } from './game/ai.js';
import { positionSearch } from './game/position.js';
import { autoShot } from './game/auto.js';
import { planRun } from './game/run.js';

self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    if (type === 'ping') {
      self.postMessage({ id, ok: true, result: 'pong' });
    } else if (type === 'sim') {
      const { balls, geom, P, shot, cueId = 0 } = payload;
      const bs = cloneBalls(balls);
      strike(bs.find((b) => b.id === cueId), shot, P, geom.R);
      const r = simulate(bs, geom, P, { record: true });
      self.postMessage({ id, ok: true, result: r }, r.frames.map((f) => f.buffer));
    } else if (type === 'position') {
      self.postMessage({ id, ok: true, result: positionSearch(payload) });
    } else if (type === 'auto') {
      self.postMessage({ id, ok: true, result: autoShot(payload) });
    } else if (type === 'run') {
      self.postMessage({ id, ok: true, result: planRun(payload) });
    } else if (type === 'plan') {
      const result = await planShot(payload);
      self.postMessage({ id, ok: true, result });
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.stack ? err.stack : err) });
  }
};
