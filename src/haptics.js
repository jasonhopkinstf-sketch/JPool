// The feel of the cue in the hand. In the phone app this plays the phone's own click and
// tick effects at a set strength (plugins/jpool-haptics), which feel like a knock rather
// than a buzz. In a browser it falls back to short navigator.vibrate pulses.
import { Capacitor, registerPlugin } from '@capacitor/core';

const JH = registerPlugin('JHaptics');
let native = false;
try {
  native = !!(Capacitor.isNativePlatform?.() && Capacitor.isPluginAvailable?.('JHaptics'));
} catch {
  native = false;
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Each feel: steps for the phone's effects ({p: click | tick | lowtick | thud, s: 0..1,
// d: ms after the step before}) and a vibrate pattern for a browser.
export function feelSteps(name, k = 0, good = true) {
  switch (name) {
    case 'touch': // the hand settles on the cue
      return { steps: [{ p: 'tick', s: 0.45 }], web: 10 };
    case 'slide': // the cue sliding through the bridge, every few centimetres
      return { steps: [{ p: 'lowtick', s: 0.4 }], web: 8 };
    case 'back': // the end of a backswing
      return { steps: [{ p: 'tick', s: 0.75 }], web: 12 };
    case 'set': // held still at the back: ready to go through
      return { steps: [{ p: 'click', s: 0.6 }], web: 18 };
    case 'near': // a feather's tip arriving just short of the ball
      return { steps: [{ p: 'tick', s: 0.6 }], web: 10 };
    case 'focus': // even, straight feathers: the aim has closed
      return { steps: [{ p: 'click', s: 0.55 }, { p: 'click', s: 0.55, d: 70 }], web: [20, 50, 20] };
    case 'lost':
      return { steps: [{ p: 'lowtick', s: 0.5 }, { p: 'lowtick', s: 0.5, d: 40 }], web: [12, 40, 12] };
    case 'strike': {
      // the tip meeting the ball: one hard, short knock, harder for a harder shot. A smooth
      // stroke rings clean after it; a rushed or crooked one rattles.
      const s = clamp(0.8 + 0.2 * k, 0, 1);
      const steps = [{ p: 'click', s }];
      if (good) steps.push({ p: 'tick', s: 0.35, d: 60 });
      else steps.push({ p: 'lowtick', s: 0.55, d: 20 }, { p: 'lowtick', s: 0.45, d: 20 });
      return { steps, web: good ? [Math.round(18 + 22 * k), 50, 8] : [Math.round(18 + 22 * k), 15, 14, 15, 10] };
    }
    default:
      return { steps: [{ p: 'tick', s: 0.5 }], web: 10 };
  }
}

export function createFeel(enabled) {
  return function feel(name, k, good) {
    if (!enabled()) return false;
    const f = feelSteps(name, k, good);
    if (native) {
      JH.play({ steps: f.steps }).catch(() => {
        try {
          navigator.vibrate?.(f.web);
        } catch {
          /* no motor */
        }
      });
      return true;
    }
    try {
      return navigator.vibrate ? navigator.vibrate(f.web) : false;
    } catch {
      return false;
    }
  };
}

export const nativeHaptics = () => native;

// The phone's Back gesture. In the phone app the plugin passes it here instead of closing
// the app; the game steps back one level and calls leaveApp() only from the start menu.
export function onBack(fn) {
  if (!native) return false;
  try {
    JH.addListener('back', () => fn());
    return true;
  } catch {
    return false;
  }
}
export function leaveApp() {
  if (native) JH.leave().catch(() => {});
}
