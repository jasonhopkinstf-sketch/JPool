import * as THREE from 'three';

// A dark pool hall with a three-shade light rack over the table. The rack's shades are
// real meshes, and the reflection map has three bright discs in the same places, so the
// balls and the varnish show the shades you would see on a real table. The lights can be
// switched off: then the room's ceiling lights take over and the reflections change too.

export const RACK_SHADES = [-0.78, 0, 0.78]; // shade centres along the table, metres
const SHADE_BOTTOM = 0.94; // bottom of each shade above the cloth
const SHADE_R = 0.2; // radius of the shade opening

function hdr(r, g, b) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide });
}

function envScene(on) {
  const env = new THREE.Scene();
  const k = on ? 1 : 3.2; // the room is brighter when the table lights are off
  const room = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 10), hdr(0.018 * k, 0.017 * k, 0.016 * k));
  room.geometry.translate(0, 1.5, 0);
  room.material.side = THREE.BackSide;
  env.add(room);
  // The rack bar and the shades' dark outsides block a strip of the ceiling.
  const bar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.05, 0.08), hdr(0.004, 0.004, 0.004));
  bar.position.set(0, SHADE_BOTTOM + 0.24, 0);
  env.add(bar);
  for (const x of RACK_SHADES) {
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.06, SHADE_R, 0.17, 40, 1, true), hdr(0.01, 0.025, 0.014));
    shade.position.set(x, SHADE_BOTTOM + 0.085, 0);
    env.add(shade);
    // The lit opening: a bright core with a softer ring, as a frosted bulb behind a diffuser looks.
    const core = new THREE.Mesh(new THREE.CircleGeometry(SHADE_R * 0.62, 48), on ? hdr(26, 24.5, 21.5) : hdr(0.03, 0.03, 0.028));
    core.rotation.x = Math.PI / 2;
    core.position.set(x, SHADE_BOTTOM + 0.006, 0);
    env.add(core);
    const ring = new THREE.Mesh(new THREE.RingGeometry(SHADE_R * 0.62, SHADE_R * 0.97, 48), on ? hdr(5.5, 5.1, 4.4) : hdr(0.06, 0.06, 0.055));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, SHADE_BOTTOM + 0.004, 0);
    env.add(ring);
  }
  if (!on) {
    // Room lights: two long ceiling panels well away from the table.
    for (const z of [-2.2, 2.2]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.35), hdr(3.2, 3.1, 2.9));
      p.rotation.x = Math.PI / 2;
      p.position.set(0, 3.0, z);
      env.add(p);
    }
  }
  // Soft glows on the walls: a warm bar on one side, a cool window on the other, a red sign.
  const barGlow = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.6), hdr(0.9, 0.55, 0.3));
  barGlow.position.set(0, 1.2, -4.95);
  env.add(barGlow);
  const windowGlow = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.4), hdr(0.25, 0.32, 0.45));
  windowGlow.rotation.y = -Math.PI / 2;
  windowGlow.position.set(5.95, 1.4, 1);
  env.add(windowGlow);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.5), hdr(0.7, 0.15, 0.12));
  sign.rotation.y = Math.PI / 2;
  sign.position.set(-5.95, 1.6, -1.5);
  env.add(sign);
  return env;
}

export function buildEnvironmentMaps(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const on = pmrem.fromScene(envScene(true), 0.012).texture;
  const off = pmrem.fromScene(envScene(false), 0.02).texture;
  pmrem.dispose();
  return { on, off };
}

export function buildRoom(d) {
  const group = new THREE.Group();

  // ---------- the light rack ----------
  const lamp = new THREE.Group();
  const enamel = new THREE.MeshPhysicalMaterial({ color: 0x173a24, metalness: 0.2, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08 });
  const inside = new THREE.MeshStandardMaterial({ color: 0xf3efe6, roughness: 0.6, side: THREE.BackSide });
  const brass = new THREE.MeshStandardMaterial({ color: 0xb08a4a, metalness: 1, roughness: 0.3 });
  const glowOn = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 3.2, 2.85) });
  const glowOff = new THREE.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 0.4 });
  const barY = SHADE_BOTTOM + 0.24;
  const bar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.045, 0.075), enamel);
  bar.position.y = barY;
  lamp.add(bar);
  for (const sx of [-1, 1]) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 24), brass);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(sx * 1.07, barY, 0);
    lamp.add(cap);
  }
  const bulbs = [];
  for (const x of RACK_SHADES) {
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.06, SHADE_R, 0.17, 48, 1, true), enamel);
    outer.position.set(x, SHADE_BOTTOM + 0.085, 0);
    lamp.add(outer);
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.058, SHADE_R * 0.985, 0.168, 48, 1, true), inside);
    inner.position.copy(outer.position);
    lamp.add(inner);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(SHADE_R, 0.004, 8, 64), brass);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(x, SHADE_BOTTOM, 0);
    lamp.add(rim);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.08, 12), brass);
    rod.position.set(x, SHADE_BOTTOM + 0.2, 0);
    lamp.add(rod);
    const bulb = new THREE.Mesh(new THREE.CircleGeometry(SHADE_R * 0.95, 48), glowOn);
    bulb.rotation.x = Math.PI / 2;
    bulb.position.set(x, SHADE_BOTTOM + 0.03, 0);
    lamp.add(bulb);
    bulbs.push(bulb);
  }
  const chainGeom = new THREE.CylinderGeometry(0.003, 0.003, 2.5, 8);
  const chainMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 1, roughness: 0.4 });
  for (const x of [-0.95, 0.95]) {
    const chain = new THREE.Mesh(chainGeom, chainMat);
    chain.position.set(x, barY + 1.27, 0);
    lamp.add(chain);
  }
  group.add(lamp);

  // ---------- lights ----------
  const spots = [];
  for (const x of RACK_SHADES) {
    const spot = new THREE.SpotLight(0xfff1dc, 4.6, 0, 1.08, 0.8, 2);
    spot.position.set(x, SHADE_BOTTOM + 0.02, 0);
    spot.target.position.set(x, 0, 0);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.camera.near = 0.3;
    spot.shadow.camera.far = 2.5;
    spot.shadow.bias = -0.0005;
    spot.shadow.normalBias = 0.002;
    spot.shadow.radius = 5;
    group.add(spot, spot.target);
    spots.push(spot);
  }
  const hemi = new THREE.HemisphereLight(0x3a4250, 0x120d08, 0.35);
  group.add(hemi);
  // Ceiling lights for when the table lights are off.
  const roomLight = new THREE.DirectionalLight(0xfff4e6, 0);
  roomLight.position.set(0.6, 3, 1.4);
  group.add(roomLight);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 30),
    new THREE.MeshStandardMaterial({ color: 0x2a2119, roughness: 0.85 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -d.bedHeight;
  floor.receiveShadow = true;
  group.add(floor);

  const setLights = (on) => {
    for (const s of spots) s.intensity = on ? 4.6 : 0;
    for (const b of bulbs) b.material = on ? glowOn : glowOff;
    hemi.intensity = on ? 0.35 : 1.1;
    roomLight.intensity = on ? 0 : 1.1;
  };
  return { group, lamp, setLights, topY: barY };
}
