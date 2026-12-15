import * as THREE from 'three';
import { ballTexture, contactShadowTexture, rng } from './textures.js';

// Standard 8-ball rack: 1 at the apex, 8 in the middle, a solid and a stripe in the back corners.
const RACK = [[1], [9, 2], [10, 8, 3], [11, 7, 14, 4], [5, 13, 15, 6, 12]];

export function buildBalls(d, maxAniso = 8) {
  const group = new THREE.Group();
  const R = d.ballRadius;
  const geom = new THREE.SphereGeometry(R, 64, 48);
  const shadowTex = contactShadowTexture();
  const shadowGeom = new THREE.PlaneGeometry(R * 3.4, R * 3.4);
  shadowGeom.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    map: shadowTex,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const random = rng(42);

  const makeBall = (n, x, z) => {
    const mat = new THREE.MeshPhysicalMaterial({
      map: ballTexture(n, maxAniso),
      roughness: 0.06,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      ior: 1.5,
      specularIntensity: 1,
    });
    const ball = new THREE.Mesh(geom, mat);
    ball.position.set(x, R, z);
    // Numbers sit on the sphere's equator; tip them roughly upward, each at its own angle.
    ball.rotation.set(-Math.PI / 2 + (random() - 0.5) * 1.1, random() * Math.PI * 2, (random() - 0.5) * 0.6, 'YXZ');
    ball.castShadow = true;
    ball.receiveShadow = true;
    ball.name = n === 0 ? 'cue-ball' : `ball-${n}`;
    group.add(ball);
    const shadow = new THREE.Mesh(shadowGeom, shadowMat);
    shadow.position.set(x, 0.0008, z);
    shadow.renderOrder = 1;
    group.add(shadow);
    return ball;
  };

  const footX = d.playLength / 4;
  const headX = -d.playLength / 4;
  const gap = 1.0006; // racked balls almost touching
  const rowStep = 2 * R * Math.cos(Math.PI / 6) * gap;
  RACK.forEach((row, i) => {
    row.forEach((n, j) => {
      const x = footX + i * rowStep;
      const z = (j - i / 2) * 2 * R * gap;
      makeBall(n, x, z);
    });
  });

  const cueBall = makeBall(0, headX - 0.04, 0.09);
  const apex = new THREE.Vector3(footX, R, 0);
  return { group, cueBall, apex };
}

// A two-piece cue built tip to butt along +x, then laid behind the cue ball aiming at the rack.
export function buildCue(cueBallPos, aimAt, R) {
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

  // Shot line along the cloth, from the cue ball to the target.
  const dir = new THREE.Vector3(aimAt.x - cueBallPos.x, 0, aimAt.z - cueBallPos.z).normalize();
  // Shown just raised enough to clear the rail. The game treats the cue as level.
  const lift = THREE.MathUtils.degToRad(3.5);
  const back = new THREE.Vector3(-dir.x * Math.cos(lift), Math.sin(lift), -dir.z * Math.cos(lift));
  cue.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), back);
  const tipGap = 0.018;
  cue.position.copy(cueBallPos).addScaledVector(dir, -(R + tipGap));
  return { cue, dir };
}
