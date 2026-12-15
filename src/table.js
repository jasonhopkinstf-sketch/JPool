import * as THREE from 'three';
import { feltTextures, woodTexture, macroTexture } from './textures.js';

// World axes: x along the table's length, z across it, y up. The cloth is at y = 0.
// "Plan" points are [x, z] pairs seen from above.

const TAU = Math.PI * 2;

// Turn plan polygons into an extruded solid that rises from y = 0 to y = depth (+ bevel).
function extrudePlan(outer, holes, options) {
  const toV = ([x, z]) => new THREE.Vector2(x, -z);
  const shape = new THREE.Shape(outer.map(toV));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map(toV)));
  const geom = new THREE.ExtrudeGeometry(shape, { curveSegments: 1, ...options });
  geom.rotateX(-Math.PI / 2); // shape (x, y, depth) -> world (x, depth, -y)
  return geom;
}

function circle(cx, cz, r, n = 48) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return pts;
}

// Points along an arc from p0 to p1 around c, turning anticlockwise in plan.
function arcPoints(c, p0, p1, steps = 20) {
  const a0 = Math.atan2(p0[1] - c[1], p0[0] - c[0]);
  let a1 = Math.atan2(p1[1] - c[1], p1[0] - c[0]);
  while (a1 <= a0) a1 += TAU;
  const r = Math.hypot(p0[0] - c[0], p0[1] - c[1]);
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    pts.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
  }
  return { pts, a0, a1 };
}

function roundedRect(hx, hz, r, seg = 6) {
  const pts = [];
  const corners = [
    [hx - r, hz - r, 0],
    [-hx + r, hz - r, Math.PI / 2],
    [-hx + r, -hz + r, Math.PI],
    [hx - r, -hz + r, (3 * Math.PI) / 2],
  ];
  for (const [cx, cz, start] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = start + (Math.PI / 2) * (i / seg);
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  return pts;
}

export function buildTable(d, maxAniso = 8) {
  const group = new THREE.Group();
  const L2 = d.playLength / 2;
  const W2 = d.playWidth / 2;
  const cw = d.cushionWidth;
  const Xi = L2 + cw; // back of the cushions = inner edge of the wooden rail
  const Zi = W2 + cw;
  const Xo = Xi + d.railWidth; // outer edge of the rail
  const Zo = Zi + d.railWidth;
  const skirtBottom = -0.095;

  // ---------- materials ----------
  const felt = feltTextures(d.cloth, maxAniso);
  // Bed UVs are in units of 0.6 m, so this repeats the fibre map about every 35 cm.
  felt.map.repeat.set(1.7, 1.7);
  felt.bumpMap.repeat.set(1.7, 1.7);
  const cloth = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: felt.map,
    bumpMap: felt.bumpMap,
    bumpScale: 0.35,
    roughness: 0.97,
    sheen: 0.28,
    sheenRoughness: 0.9,
    sheenColor: new THREE.Color(d.cloth).lerp(new THREE.Color(0xd8e8c0), 0.22),
  });
  // A large soft map over the whole bed so the fibre repeat never lines up into a pattern.
  const macro = macroTexture(d.id === 'snooker12' ? 23 : 11);
  const bedU = (2 * (L2 + cw + d.railWidth)) / 0.6;
  const bedV = (2 * (W2 + cw + d.railWidth)) / 0.6;
  cloth.onBeforeCompile = (shader) => {
    shader.uniforms.macroMap = { value: macro };
    shader.uniforms.macroScale = { value: new THREE.Vector2(1 / bedU, 1 / bedV) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 macroScale;\nvarying vec2 vMacroUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMacroUv = (uv - 0.5) * macroScale + 0.5;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D macroMap;\nvarying vec2 vMacroUv;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= texture2D(macroMap, vMacroUv).r * 1.275;');
  };
  cloth.customProgramCacheKey = () => 'cloth-macro';
  // Cushion cloth: same cloth with the texture at a finer scale for small faces.
  const clothCushion = cloth.clone();
  clothCushion.onBeforeCompile = () => {};
  clothCushion.customProgramCacheKey = () => 'cloth-plain';
  clothCushion.map = felt.map.clone();
  clothCushion.bumpMap = felt.bumpMap.clone();
  clothCushion.map.repeat.set(9, 9);
  clothCushion.bumpMap.repeat.set(9, 9);

  const woodMap = woodTexture(d.wood, 3, maxAniso);
  woodMap.repeat.set(0.9, 2.5);
  const wood = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: woodMap,
    roughness: 0.42,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
  });
  const bodyMap = woodTexture(new THREE.Color(d.wood).multiplyScalar(0.7).getHex(), 9, maxAniso);
  bodyMap.repeat.set(1.5, 1);
  const bodyWood = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: bodyMap,
    roughness: 0.5,
    clearcoat: 0.6,
    clearcoatRoughness: 0.2,
  });
  const leather = new THREE.MeshStandardMaterial({ color: 0x15110e, roughness: 0.55, side: THREE.DoubleSide });
  const pocketDark = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 1 });
  const pearl = new THREE.MeshPhysicalMaterial({
    color: 0xf2eee4,
    roughness: 0.25,
    clearcoat: 1,
    iridescence: 0.7,
    iridescenceIOR: 1.4,
  });

  // ---------- pockets ----------
  const a = d.cornerMouth / Math.SQRT2; // corner cushion noses sit this far back from the corner
  const co = d.cornerOffset ?? 0.02; // corner pocket centre, outward from the playing corner
  const so = d.sideOffset ?? 0.065; // side pocket centre, outward from the nose line
  const rc = d.cornerCut;
  const rs = d.sideCut;
  const cx = L2 + co;
  const cz = W2 + co;
  const h1 = Math.sqrt(rc * rc - (Xi - cx) ** 2);
  const h2 = Math.sqrt(rc * rc - (Zi - cz) ** 2);
  const hs = Math.sqrt(rs * rs - (Zi - (W2 + so)) ** 2);

  const pockets = [];
  const corner = (sx, sz) => {
    const c = [sx * cx, sz * cz];
    const v = [sx * Xi, sz * (cz - h1)];
    const h = [sx * (cx - h2), sz * Zi];
    const arc = sx * sz > 0 ? arcPoints(c, v, h) : arcPoints(c, h, v);
    pockets.push({ kind: 'corner', centre: c, r: rc, a0: arc.a0, a1: arc.a1 });
    return arc.pts;
  };
  const side = (sz) => {
    const c = [0, sz * (W2 + so)];
    const arc = sz > 0 ? arcPoints(c, [hs, Zi], [-hs, Zi]) : arcPoints(c, [-hs, -Zi], [hs, -Zi]);
    pockets.push({ kind: 'side', centre: c, r: rs, a0: arc.a0, a1: arc.a1 });
    return arc.pts;
  };
  // Walk the rail's inner edge anticlockwise, bulging out round each pocket.
  const railHole = [
    ...corner(1, -1),
    ...corner(1, 1),
    ...side(1),
    ...corner(-1, 1),
    ...corner(-1, -1),
    ...side(-1),
  ];

  // ---------- bed (slate under cloth) ----------
  const bedDepth = 0.03;
  const bedGeom = extrudePlan(
    roundedRect(Xo - 0.01, Zo - 0.01, 0.02),
    pockets.map((p) => circle(p.centre[0], p.centre[1], p.r)),
    { depth: bedDepth, bevelEnabled: false },
  );
  bedGeom.translate(0, -bedDepth, 0);
  // Planar UVs in metres for the cloth texture on the top face.
  const uv = bedGeom.attributes.uv;
  const pos = bedGeom.attributes.position;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / 0.6 + 0.5, pos.getZ(i) / 0.6 + 0.5);
  const bed = new THREE.Mesh(bedGeom, cloth);
  bed.receiveShadow = true;
  group.add(bed);

  // ---------- wooden rails ----------
  const bevel = 0.006;
  const railGeom = extrudePlan(roundedRect(Xo, Zo, 0.035), [railHole], {
    depth: d.railTop - skirtBottom - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
  });
  railGeom.translate(0, skirtBottom + bevel, 0);
  const rails = new THREE.Mesh(railGeom, wood);
  rails.castShadow = true;
  rails.receiveShadow = true;
  group.add(rails);

  // ---------- cushions ----------
  const cb = 0.005; // cushion bevel
  const jawCorner = cw * (d.jawLean ?? 0.6); // how far the corner jaw leans in toward the pocket at the back
  const sideBack = d.sideMouth / 2 + 0.006;
  const cushionPolys = [];
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      // long cushions, between a corner pocket and a side pocket
      cushionPolys.push(
        [
          [d.sideMouth / 2 + cb, W2 + cb],
          [L2 - a - cb * 0.4, W2 + cb],
          [L2 - a + jawCorner, Zi - cb],
          [sideBack + cb, Zi - cb],
        ].map(([x, z]) => [sx * x, sz * z]),
      );
    }
    // short cushions at each end
    cushionPolys.push(
      [
        [L2 + cb, -(W2 - a - cb * 0.4)],
        [L2 + cb, W2 - a - cb * 0.4],
        [Xi - cb, W2 - a + jawCorner],
        [Xi - cb, -(W2 - a + jawCorner)],
      ].map(([x, z]) => [sx * x, z]),
    );
  }
  for (const poly of cushionPolys) {
    const g = extrudePlan(poly, [], {
      depth: d.cushionHeight - 2 * cb,
      bevelEnabled: true,
      bevelThickness: cb,
      bevelSize: cb,
      bevelSegments: 4,
    });
    g.translate(0, cb, 0);
    const m = new THREE.Mesh(g, clothCushion);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // ---------- pocket liners, leather rims and drops ----------
  for (const p of pockets) {
    const [px, pz] = p.centre;
    const span = p.a1 - p.a0;
    // Liner up the face of the rail cut (outer arc only; the inner side is open to the table).
    const upper = new THREE.Mesh(
      new THREE.CylinderGeometry(p.r * 0.998, p.r * 0.998, d.railTop, 40, 1, true, Math.PI / 2 - p.a1, span),
      leather,
    );
    upper.position.set(px, d.railTop / 2, pz);
    group.add(upper);
    // Leather crescent on top of the rail.
    const rim = new THREE.Mesh(new THREE.RingGeometry(p.r, p.r + 0.016, 40, 1, -p.a1, span), leather);
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(px, d.railTop + 0.0004, pz);
    group.add(rim);
    // The drop below the cloth.
    const depth = 0.06;
    const drop = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.998, p.r * 0.9, depth, 40, 1, true), leather);
    drop.position.set(px, -depth / 2 - 0.0005, pz);
    group.add(drop);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(p.r * 0.9, 40), pocketDark);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(px, -depth, pz);
    group.add(floor);
  }

  // ---------- diamond sights ----------
  const diamondShape = new THREE.Shape([
    new THREE.Vector2(0.012, 0),
    new THREE.Vector2(0, 0.006),
    new THREE.Vector2(-0.012, 0),
    new THREE.Vector2(0, -0.006),
  ]);
  const diamondGeom = new THREE.ShapeGeometry(diamondShape);
  diamondGeom.rotateX(-Math.PI / 2);
  const railMid = cw + d.railWidth * 0.5;
  const addDiamond = (x, z, alongX) => {
    const m = new THREE.Mesh(diamondGeom, pearl);
    m.position.set(x, d.railTop + 0.0006, z);
    if (!alongX) m.rotation.y = Math.PI / 2;
    group.add(m);
  };
  if (d.diamonds !== false) for (const k of [-3, -2, -1, 1, 2, 3]) {
    for (const sz of [1, -1]) addDiamond((k * d.playLength) / 8, sz * (W2 + railMid), true);
  }
  if (d.diamonds !== false) for (const k of [-1, 0, 1]) {
    for (const sx of [1, -1]) addDiamond(sx * (L2 + railMid), (k * d.playWidth) / 4, false);
  }

  // ---------- snooker markings: baulk line, the D and the spots ----------
  if (d.baulk) {
    const chalk = new THREE.MeshBasicMaterial({ color: 0xf4f1e8, transparent: true, opacity: 0.5, depthWrite: false });
    const xb = -L2 + d.baulk;
    const w = 0.0016;
    const line = new THREE.Mesh(new THREE.PlaneGeometry(w, 2 * W2), chalk);
    line.rotation.x = -Math.PI / 2;
    line.position.set(xb, 0.0005, 0);
    group.add(line);
    const D = new THREE.Mesh(new THREE.RingGeometry(d.dRadius - w / 2, d.dRadius + w / 2, 96, 1, Math.PI / 2, Math.PI), chalk);
    D.rotation.x = -Math.PI / 2;
    D.position.set(xb, 0.0005, 0);
    group.add(D);
    const spotGeom = new THREE.CircleGeometry(0.0045, 20);
    for (const [x, z] of [[xb, d.dRadius], [xb, 0], [xb, -d.dRadius], [0, 0], [L2 / 2, 0], [L2 - d.blackFromTop, 0]]) {
      const s = new THREE.Mesh(spotGeom, chalk);
      s.rotation.x = -Math.PI / 2;
      s.position.set(x, 0.0005, z);
      group.add(s);
    }
  }

  // ---------- body and legs ----------
  const bodyH = 0.17;
  const body = new THREE.Mesh(new THREE.BoxGeometry(2 * (Xo - 0.03), bodyH, 2 * (Zo - 0.03)), bodyWood);
  body.position.y = skirtBottom - bodyH / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);
  const legTop = skirtBottom - bodyH;
  const legH = d.bedHeight + legTop; // down to the floor
  const legGeom = new THREE.CylinderGeometry(0.075, 0.055, legH, 32);
  const footGeom = new THREE.CylinderGeometry(0.085, 0.09, 0.04, 32);
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      const leg = new THREE.Mesh(legGeom, bodyWood);
      leg.position.set(sx * (Xo - 0.2), legTop - legH / 2, sz * (Zo - 0.17));
      leg.castShadow = true;
      group.add(leg);
      const foot = new THREE.Mesh(footGeom, bodyWood);
      foot.position.set(sx * (Xo - 0.2), -d.bedHeight + 0.02, sz * (Zo - 0.17));
      group.add(foot);
    }
  }

  return { group, pockets, extent: { x: Xo, z: Zo } };
}
