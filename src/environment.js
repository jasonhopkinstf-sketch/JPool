import * as THREE from 'three';

// A dark pool hall: one lamp over the table, a few dim glows around the room for
// reflections in the balls, and a floor to catch the table's shadow.

function hdr(r, g, b) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide });
}

export function buildEnvironmentMap(renderer) {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 10), hdr(0.018, 0.017, 0.016));
  room.geometry.translate(0, 1.5, 0);
  room.material.side = THREE.BackSide;
  env.add(room);
  // Three bright shade openings over the table: the main highlights on every ball.
  for (const x of [-0.8, 0, 0.8]) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.36), hdr(14, 13.3, 11.9));
    panel.rotation.x = Math.PI / 2;
    panel.position.set(x, 0.98, 0);
    env.add(panel);
  }
  // Soft glows on the walls: a warm bar on one side, a cool window on the other.
  const bar = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.6), hdr(0.9, 0.55, 0.3));
  bar.position.set(0, 1.2, -4.95);
  env.add(bar);
  const windowGlow = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.4), hdr(0.25, 0.32, 0.45));
  windowGlow.rotation.y = -Math.PI / 2;
  windowGlow.position.set(5.95, 1.4, 1);
  env.add(windowGlow);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.5), hdr(0.7, 0.15, 0.12));
  sign.rotation.y = Math.PI / 2;
  sign.position.set(-5.95, 1.6, -1.5);
  env.add(sign);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.015);
  pmrem.dispose();
  return target.texture;
}

export function buildRoom(d, extent) {
  const group = new THREE.Group();

  // Lamp: a long canopy whose glowing underside matches the panels in the reflection map.
  const lampY = 1.03;
  const metal = new THREE.MeshStandardMaterial({ color: 0x17321f, metalness: 0.7, roughness: 0.35 });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.05, 2.75) });
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.09, 0.46), [metal, metal, metal, glow, metal, metal]);
  lamp.position.set(0, lampY, 0);
  group.add(lamp);
  const chainGeom = new THREE.CylinderGeometry(0.004, 0.004, 2.5, 8);
  const chainMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 1, roughness: 0.4 });
  for (const x of [-0.85, 0.85]) {
    const chain = new THREE.Mesh(chainGeom, chainMat);
    chain.position.set(x, 1.25, 0); // relative to the lamp
    lamp.add(chain);
  }

  const lights = [];
  for (const x of [-0.8, 0, 0.8]) {
    const spot = new THREE.SpotLight(0xfff3e0, 4.5, 0, 1.05, 0.85, 2);
    spot.position.set(x, lampY - 0.05, 0);
    spot.target.position.set(x, 0, 0);
    spot.castShadow = true;
    spot.shadow.mapSize.set(2048, 2048);
    spot.shadow.camera.near = 0.3;
    spot.shadow.camera.far = 2.5;
    spot.shadow.bias = -0.0004;
    spot.shadow.normalBias = 0.0015;
    spot.shadow.radius = 4;
    group.add(spot, spot.target);
    lights.push(spot);
  }
  group.add(new THREE.HemisphereLight(0x3a4250, 0x120d08, 0.35));

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 30),
    new THREE.MeshStandardMaterial({ color: 0x2a2119, roughness: 0.85 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -d.bedHeight;
  floor.receiveShadow = true;
  group.add(floor);

  return { group, lamp, lights, extent };
}
