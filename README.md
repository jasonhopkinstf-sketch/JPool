# J Pool

A 3D pool and snooker game for a foldable phone (Samsung Galaxy Z Fold 7, inner screen), built around the feel of a real shot. The same build runs in any modern web browser. The full design is in the J Pool spec.

## Where it is now

Version 0.2, the first playable game.

- **Games:** 8-ball and 9-ball on an American 9 ft table, snooker on a 12 ft table with full points scoring (breaks, high break, points left on the table, "snookers needed"), plus pool and snooker practice.
- **Opponents:** the computer at three levels (easy, club, pro), which plays safeties when a pot is unlikely, or a friend on the same phone.
- **Rules:** fouls, ball in hand (anywhere by default, or behind the line / in the D), 8-ball groups, 9-ball lowest-ball-first, snooker reds and colours, respotting, and the final black.
- **Physics:** a ball engine with sliding and rolling friction, spin, swerve, squirt, throw, cushion and pocket-jaw contacts, checked against the reference shots below.
- **Look:** woven cloth with fibre texture and slight wear patches, a three-shade light rack whose reflections show in the balls, and a switch to turn the rack off and light the room instead.
- **Sound:** cue, ball, cushion, jaw and pocket sounds and a rolling noise, all made in code.

## Controls

- **Aim:** tap a ball to aim at it, tap the cloth to aim at a point, or turn the aim wheel along the bottom. The arrows nudge by a tenth of a degree, and the Fine button slows the wheel down.
- **Spin:** drag the dot on the small cue-ball disc (bottom left). Double-tap the disc to centre it. Red means a miscue is possible.
- **Stroke:** put your thumb on the tall pad (right). Pull down to draw the cue back, push up through the line to strike. How far back sets the most you can hit; how fast you push sets how much of it you use. Practice strokes that stop short of the line do not fire the shot.
- **Focus:** hold still for a moment after a backswing and the ring turns green: the shot is steadier. Hold too long and it is lost.
- **Cancel:** slide your thumb off the side of the pad.
- **Ball in hand:** drag the cue ball.
- **Camera:** one finger orbits, pinch zooms. Buttons: Cue (behind the cue), Stand (walk round the table at standing height), Over (overview) and Top.

## Settings

Forgiveness (learner, club, real), focus pause, aim lines (off, ghost ball, object-ball line, full path), ball in hand after a foul, how long the camera holds after a shot, table lights, sound, vibration, left or right hand, and a frame-rate meter. Settings are kept on the phone.

Vibration uses the browser's vibration call. Inside an embedded view (such as a page shown inside another app) it may be blocked; it works when the game runs on its own page.

## Run it

```
npm install
npm run dev            # local server, open the printed address on the phone (same Wi-Fi)
npm run build          # production build in dist/
npm run build:single   # also writes dist/jpool-preview.html, one self-contained file
npm test               # the reference shots
npm run selfplay       # the computer plays itself and the referee checks every shot
npm run tune           # the test-and-improve loop on the physics settings
```

## Reference shots

`tests/reference.mjs` holds the shots the physics is scored against, each with a target, a tolerance and where the number comes from. `tests/loop.mjs` changes one physics setting at a time and keeps the change only if the total score improves; its log is `tests/loop-log.md` and its result is `src/physics/tuned.js`.

| Shot | Target | Source |
| --- | --- | --- |
| Stop shot | 2.5 ± 2 % of hit speed left in the cue ball | Alciatore, stop shot; ball restitution 0.92 to 0.98 |
| 90-degree rule (stun) | 86 ± 3 degrees | Alciatore TP 3.1; 86 is an estimate to check on a real table |
| 30-degree rule (rolling, half ball) | 32 ± 2.5 degrees | Alciatore TP 3.3 |
| Cut throw (slow stun, half ball) | 3.8 ± 1.5 degrees | Alciatore TP A.14 |
| Slide distance before rolling | 0.5 ± 0.08 m | 12 v² / (49 μ g), μ about 0.2 |
| Roll distance at 1 m/s | 5 ± 1.5 m | Marlow; rolling resistance about 0.01 |
| Cushion rebound | 0.75 ± 0.08 of speed kept | Mathavan et al. 2010; Alciatore |
| Draw, near against far | about 2 times more draw when close | Alciatore TP 4.2 |
| Running side | 8 ± 6 degrees wider off the cushion | estimate to check on a real table |
| Swerve, level cue, 2 m | 3 ± 2.5 cm of bend | estimate; the engine gives less than 1 cm at its current limit |
| Straight pot, break | sanity checks | no tunnelling, no stuck balls |

These targets need a real player's eye: if a target is wrong, the loop will learn it.

## Layout

- `src/physics/engine.js` the ball engine, with no graphics
- `src/game/rules.js` the referee for 8-ball, 9-ball and snooker; `src/game/ai.js` the computer opponent
- `src/stroke.js` the stroke pad, spin disc and aim wheel
- `src/world.js` the 3D scene, cameras and drawing; `src/main.js` the game itself
- `src/table.js`, `src/balls.js`, `src/environment.js`, `src/textures.js` the table, balls, light rack and textures, all drawn in code
- `src/sound.js` the sounds; `src/sim.worker.js` runs shots and the computer's thinking off the main thread

## Next

Feel testing on the phone, then online play. Later the web build is wrapped in a Capacitor shell for stronger Android haptics.

## On the phone

Every push to `main` builds J Pool as an Android app and puts it at one address that never changes:
<https://github.com/jasonhopkinstf-sketch/JPool/releases/download/phone/jpool.apk>. Open it on the Fold and install;
each new build installs over the last and keeps the settings. From 0.2.3 the app checks on opening and shows an
Update button when a newer build is there (`src/update.js`). The build is `.github/workflows/phone.yml`: the web game
inside a Capacitor shell (`capacitor.config.json`), signed with the debug key in the repository secret
`JPOOL_KEYSTORE_BASE64` (never in the repository). To build it on a PC
instead: `npm run build`, `npx cap add android` (Node 24 or newer), then `cd android` and `./gradlew assembleDebug`.
