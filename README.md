# J Pool

A 3D pool game for a foldable phone (Samsung Galaxy Z Fold 7, inner screen), built around the feel of a real shot. The same build runs in a web browser so friends on iPhones can play too. The full design is in the J Pool spec.

## Where it is now

Milestone 2, first piece: a static 3D preview of an American 9 ft table with a full 8-ball rack, the cue ball and a cue. No physics or gameplay yet.

- Glossy balls with clear-coat reflections of the table lamp and the room.
- Cloth with a fine fibre texture and sheen, varnished wood rails with pearl diamond sights, leather-lined pockets.
- Soft shadows from three lights in the lamp, plus a contact shadow under each ball.
- Touch camera: one finger orbits, pinch zooms, two fingers move. Buttons switch between Overview, Top and Behind cue.

All textures are drawn in code, so there are no image files.

## Run it

```
npm install
npm run dev            # local server, open the printed address on the phone (same Wi-Fi)
npm run build          # production build in dist/
npm run build:single   # also writes dist/jpool-preview.html, one self-contained file
```

## Layout

- `src/dims.js` table presets in metres (American 9 ft now; English 7 ft next)
- `src/table.js` bed, cushions, rails, pockets, diamonds, body and legs
- `src/balls.js` ball skins, the rack and the cue
- `src/environment.js` lamp, lights, reflection map and floor
- `src/textures.js` cloth, wood and ball textures drawn on canvas
- `src/main.js` renderer, camera views and touch controls

## Next

Physics engine as a standalone module with no graphics (milestone 1 in the spec), then aim and a simple strike on this table. Later the web build is wrapped in a Capacitor shell for Android haptics.
