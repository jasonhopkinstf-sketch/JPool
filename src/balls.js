import * as THREE from 'three';
import { ballTexture, snookerTexture, contactShadowTexture, rng } from './textures.js';

// Ball meshes for one game. Pool balls carry numbers; snooker balls are plain.
// Physics uses x along the table, y across it; the world uses x, z with y up, so a
// physics point (x, y) sits at world (x, R, -y).
export function buildBallSet(d, ids, snooker, maxAniso = 8) {
  const group = new THREE.Group();
  const R = d.ballRadius;
  const geom = new THREE.SphereGeometry(R, 64, 48);
  const shadowTex = contactShadowTexture();
  const shadowGeom = new THREE.PlaneGeometry(R * 3.4, R * 3.4);
  shadowGeom.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, map: shadowTex, transparent: true, opacity: 0.75, depthWrite: false });
  const random = rng(42);
  const texCache = new Map();
  const tex = (id) => {
    const key = snooker ? (id >= 1 && id <= 15 ? 'red' : id) : id;
    if (!texCache.has(key)) texCache.set(key, snooker ? snookerTexture(id, maxAniso) : ballTexture(id, maxAniso));
    return texCache.get(key);
  };
  const balls = new Map();
  for (const id of ids) {
    const mat = new THREE.MeshPhysicalMaterial({
      map: tex(id),
      roughness: 0.06,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      ior: 1.5,
      specularIntensity: 1,
      transparent: false,
    });
    const mesh = new THREE.Mesh(geom, mat);
    // Numbers sit on the sphere's equator; tip them roughly upward, each at its own angle.
    mesh.rotation.set(-Math.PI / 2 + (random() - 0.5) * 1.1, random() * Math.PI * 2, (random() - 0.5) * 0.6, 'YXZ');
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.q0 = mesh.quaternion.clone();
    mesh.userData.id = id;
    group.add(mesh);
    const shadow = new THREE.Mesh(shadowGeom, shadowMat);
    shadow.renderOrder = 1;
    group.add(shadow);
    balls.set(id, { mesh, shadow });
  }

  // Physics orientation q (in physics axes) turned into world axes: Qc q Qc^-1, then the
  // ball's own starting turn so the numbers do not all face the same way.
  const Qc = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const QcInv = Qc.clone().invert();
  const qp = new THREE.Quaternion();
  const set = (id, x, y, q, on, drop = 0) => {
    const b = balls.get(id);
    if (!b) return;
    b.mesh.visible = on || drop > 0;
    b.shadow.visible = on;
    b.mesh.position.set(x, R - drop, -y);
    b.shadow.position.set(x, 0.0008, -y);
    if (q) {
      qp.set(q[0], q[1], q[2], q[3]);
      b.mesh.quaternion.copy(Qc).multiply(qp).multiply(QcInv).multiply(b.mesh.userData.q0);
    }
  };
  const dispose = () => {
    geom.dispose();
    shadowGeom.dispose();
    for (const t of texCache.values()) t.dispose();
    for (const b of balls.values()) b.mesh.material.dispose();
  };
  return { group, balls, set, dispose };
}

// A two-piece cue built tip to butt along +x. place() lays it behind the cue ball.
export function buildCue(R) {
  const parts = [
    // length, tip-end radius, butt-end radius, material
    [0.012, 0.0061, 0.0062, new THREE.MeshStandardMaterial({ color: 0x3b6fb6, roughness: 0.95 })],
    [0.022, 0.0063, 0.0063, new THREE.MeshPhysicalMaterial({ color: 0xf1ece0, roughness: 0.3, clearcoat: 0.6 })],
    [0.7, 0.0064, 0.0099, new THREE.MeshPhysicalMaterial({ color: 0xe0bf8a, roughness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.1 })],
    [0.02, 0.0105, 0.0105, new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 1, roughness: 0.25 })],
    [0.25, 0.0105, 0.0124, new THREE.MeshPhysicalMaterial({ color: 0x24110a, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 })],
    [0.25, 0.0125, 0.0137, new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 })],
    [0.2, 0.0138, 0.0147, new THREE.MeshPhysicalMaterial({ color: 0x24110a, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 })],
    [0.012, 0.0146, 0.0144, new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.8 })],
  ];
  const cue = new THREE.Group();
  let x = 0;
  for (const [len, r0, r1, mat] of parts) {
    const g = new THREE.CylinderGeometry(r1, r0, len, 40); // top (+y) is the butt end
    g.rotateZ(-Math.PI / 2); // +y -> +x
    const m = new THREE.Mesh(g, mat);
    m.position.x = x + len / 2;
    m.castShadow = true;
    cue.add(m);
    x += len;
  }
  const LIFT = THREE.MathUtils.degToRad(3.5); // shown just raised enough to clear the rail
  const back = new THREE.Vector3();
  const X = new THREE.Vector3(1, 0, 0);
  // dir: world unit vector of the shot on the cloth. tip: world point of the tip offset on
  // the ball (side and height in ball radii). gap: distance of the tip behind the ball.
  // lift: how far the butt is raised, in radians (3.5 degrees unless a ball is in the way)
  // The tip offset is measured across the cue, as on a real ball: the cue's line passes
  // through the point side and height radii from the centre, and the tip sits gap behind
  // the ball's surface along that line. With the cue raised steeply over another ball this
  // puts the tip on the upper back of the ball, where a real tip would land.
  const up = new THREE.Vector3();
  const right = new THREE.Vector3();
  const place = (cueBall, dir, side, height, gap, Rb = R, lift = LIFT) => {
    const c = Math.cos(lift);
    const s = Math.sin(lift);
    back.set(-dir.x * c, s, -dir.z * c);
    up.set(dir.x * s, c, dir.z * s);
    right.set(-dir.z, 0, dir.x);
    cue.quaternion.setFromUnitVectors(X, back);
    cue.position
      .copy(cueBall)
      .addScaledVector(right, side * Rb)
      .addScaledVector(up, height * Rb)
      .addScaledVector(back, Math.sqrt(Math.max(0, 1 - side * side - height * height)) * Rb + gap);
  };
  return { cue, place, LIFT };
}
