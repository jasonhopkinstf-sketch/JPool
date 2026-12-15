// Table presets in metres. Starting values from the spec, to check against real tables.
const IN = 0.0254;

export const PRESETS = {
  american9: {
    name: 'American 9 ft',
    playLength: 100 * IN, // 2.54 m playing surface, nose to nose
    playWidth: 50 * IN, // 1.27 m
    ballRadius: (2.25 * IN) / 2, // 57.15 mm balls
    cushionWidth: 2 * IN, // nose to the back of the rubber
    cushionHeight: 0.0405, // top of the cushion above the cloth
    railWidth: 5 * IN, // wooden rail top, cushion back to outer edge
    railTop: 0.046, // top of the wooden rail above the cloth
    cornerMouth: 4.6 * IN, // across the jaw noses
    sideMouth: 5.1 * IN,
    cornerHole: 0.062, // radius of the drop hole in the slate
    sideHole: 0.066,
    cornerCut: 0.074, // radius of the pocket cut through the rail
    sideCut: 0.07,
    bedHeight: 0.78, // cloth above the floor
    cloth: 0x1d6b3c,
    wood: 0x5a2512,
  },
};

export const DEFAULT_PRESET = 'american9';
