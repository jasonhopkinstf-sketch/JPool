// Table presets in metres. Starting values from the spec, to check against real tables.
const IN = 0.0254;

export const PRESETS = {
  american9: {
    id: 'american9',
    name: 'American 9 ft',
    playLength: 100 * IN, // 2.54 m playing surface, nose to nose
    playWidth: 50 * IN, // 1.27 m
    ballRadius: (2.25 * IN) / 2, // 57.15 mm balls
    ballMass: 0.17,
    cushionWidth: 2 * IN, // nose to the back of the rubber
    cushionHeight: 0.0405, // top of the cushion above the cloth
    noseHeight: 0.0363, // where the nose touches the ball (63.5% of a ball)
    railWidth: 5 * IN, // wooden rail top, cushion back to outer edge
    railTop: 0.046, // top of the wooden rail above the cloth
    cornerMouth: 4.6 * IN, // across the jaw noses
    sideMouth: 5.1 * IN,
    cornerHole: 0.062, // radius of the drop hole in the slate
    sideHole: 0.066,
    cornerCut: 0.074, // radius of the pocket cut through the rail
    sideCut: 0.07,
    cornerOffset: 0.02, // pocket centre outward from the playing corner
    sideOffset: 0.065,
    bedHeight: 0.78, // cloth above the floor
    cloth: 0x1d6b3c,
    wood: 0x5a2512,
    physics: {},
  },
  // Full-size snooker table, 12 ft. Pockets are tighter and the cloth slower.
  snooker12: {
    id: 'snooker12',
    name: 'Snooker 12 ft',
    playLength: 3.569,
    playWidth: 1.778,
    ballRadius: 0.02625, // 52.5 mm balls
    ballMass: 0.142,
    cushionWidth: 0.05,
    cushionHeight: 0.037,
    noseHeight: 0.0333,
    railWidth: 0.11,
    railTop: 0.042,
    cornerMouth: 0.088,
    sideMouth: 0.1,
    cornerHole: 0.05,
    sideHole: 0.052,
    cornerCut: 0.062,
    sideCut: 0.058,
    cornerOffset: 0.02,
    sideOffset: 0.05,
    jawLean: 0.45,
    diamonds: false,
    bedHeight: 0.86,
    cloth: 0x2b7a36,
    wood: 0x3c1a0b,
    physics: { muRoll: 0.0125, eCushion: 0.86 },
    // markings, measured from the baulk cushion (the -x end)
    baulk: 0.737,
    dRadius: 0.292,
    blackFromTop: 0.324,
  },
};

export const DEFAULT_PRESET = 'american9';
