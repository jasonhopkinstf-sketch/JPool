import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildTable } from './table.js';
import { buildBallSet, buildCue } from './balls.js';
import { cueLift, eyeHeight } from './cuelift.js';
import { buildEnvironmentMaps, buildRoom } from './environment.js';

// Everything on screen: renderer, room, table, balls, cue, aim marks and the camera.
// Physics points (x, y) are drawn at world (x, height, -y).

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

export function createWorld(stage) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // drawn again only when something moved
  stage.appendChild(renderer.domElement);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0b0d);
  const env = buildEnvironmentMaps(renderer);
  scene.environment = env.on;
  scene.environmentIntensity = 0.6;

  const camera = new THREE.PerspectiveCamera(40, 1, 0.02, 60);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.9;
  controls.panSpeed = 0.8;
  controls.screenSpacePanning = true;
  controls.minDistance = 0.12;
  controls.maxDistance = 7;
  controls.maxPolarAngle = 1.5;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  let d = null;
  let table = null;
  let room = null;
  let ballSet = null;
  let ext = { x: 1.5, z: 0.8 };
  const cue = buildCue(0.028575);
  scene.add(cue.cue);

  // ---------- aim marks ----------
  const marks = new THREE.Group();
  scene.add(marks);
  const ghost = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 24),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }),
  );
  const ghostRing = new THREE.Mesh(
    new THREE.RingGeometry(0.93, 1, 48),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }),
  );
  ghostRing.rotation.x = -Math.PI / 2;
  marks.add(ghost, ghostRing);
  // Where the cue ball is predicted to stop: a dashed-looking double ring on the cloth.
  const landRing = new THREE.Group();
  for (const [a, b, o] of [[0.95, 1.12, 0.85], [0.35, 0.5, 0.6]]) {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(a, b, 48),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: o, depthWrite: false }),
    );
    m.rotation.x = -Math.PI / 2;
    landRing.add(m);
  }
  landRing.visible = false;
  marks.add(landRing);
  const handRing = new THREE.Mesh(
    new THREE.RingGeometry(1.25, 1.45, 48),
    new THREE.MeshBasicMaterial({ color: 0x7fe08a, transparent: true, opacity: 0.85, depthWrite: false }),
  );
  handRing.rotation.x = -Math.PI / 2;
  scene.add(handRing);
  // The spot the player wants the cue ball to finish on, in position play.
  const targetRing = new THREE.Mesh(
    new THREE.RingGeometry(1.6, 2.1, 48),
    new THREE.MeshBasicMaterial({ color: 0x6fc3ff, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  targetRing.rotation.x = -Math.PI / 2;
  targetRing.visible = false;
  scene.add(targetRing);
  function setTargetRing(pos) {
    targetRing.visible = !!pos;
    if (pos) {
      targetRing.scale.setScalar(d.ballRadius);
      targetRing.position.set(pos[0], 0.0025, -pos[1]);
    }
    dirty = true;
  }
  // While the cue is held back: the point on the object ball the cue ball will strike,
  // and a circle that closes in on it over the focus pause. Sprites, so they face the
  // camera and show over the ball from any view.
  const ringTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    // a thin target: a fine circle with four ticks pointing in at the contact point
    g.strokeStyle = '#fff';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(64, 64, 60, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 2;
    g.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      g.moveTo(64 + dx * 60, 64 + dy * 60);
      g.lineTo(64 + dx * 44, 64 + dy * 44);
    }
    g.stroke();
    return new THREE.CanvasTexture(c);
  })();
  const dotTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(32, 32, 26, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#111';
    g.lineWidth = 5;
    g.stroke();
    return new THREE.CanvasTexture(c);
  })();
  const mk = (tex) => new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
  const focusRingS = mk(ringTex);
  const contactDot = mk(dotTex);
  focusRingS.renderOrder = contactDot.renderOrder = 10;
  focusRingS.visible = contactDot.visible = false;
  scene.add(focusRingS, contactDot);
  // pt: [x, y] on the object ball's equator, toward the cue ball; k: 0 (wide) to 1 (closed).
  function setFocusAim(pt, k = 0, state = '') {
    const on = !!pt && k != null;
    focusRingS.visible = contactDot.visible = on;
    if (on) {
      const R = d.ballRadius;
      contactDot.position.set(pt[0], R, -pt[1]);
      focusRingS.position.copy(contactDot.position);
      contactDot.scale.setScalar(R * 0.42);
      // eased so the circle closes quickly at first and settles onto the point
      const e = 1 - (1 - k) * (1 - k);
      focusRingS.scale.setScalar(R * (7 - 6.2 * e));
      const col = state === 'lost' ? 0xff6b5b : state === 'focus' ? 0x7fe08a : 0xe8c36a;
      focusRingS.material.color.setHex(col);
      contactDot.material.color.setHex(state === 'focus' ? 0x7fe08a : 0xff5a3c);
      focusRingS.material.opacity = 0.55 + 0.45 * e;
    }
    dirty = true;
  }
  const ribbons = [];
  const ribbonMat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false });
  const mats = { cue: ribbonMat(0xffffff, 0.55), obj: ribbonMat(0xf5d76e, 0.7), cue2: ribbonMat(0xffffff, 0.3), obj2: ribbonMat(0xf5d76e, 0.35) };
  function ribbon(points, mat, w) {
    // a flat strip on the cloth through the points [x, y] (physics)
    if (points.length < 2) return;
    const pos = [];
    const idx = [];
    for (let i = 0; i < points.length; i++) {
      const [x, y] = points[i];
      const [x0, y0] = points[Math.max(0, i - 1)];
      const [x1, y1] = points[Math.min(points.length - 1, i + 1)];
      let tx = x1 - x0;
      let ty = y1 - y0;
      const l = Math.hypot(tx, ty) || 1;
      tx /= l;
      ty /= l;
      // world: (x, h, -y); normal across the strip in physics is (-ty, tx)
      pos.push(x - ty * w, 0.0012, -(y + tx * w), x + ty * w, 0.0012, -(y - tx * w));
      if (i > 0) {
        const a = (i - 1) * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat);
    m.renderOrder = 2;
    marks.add(m);
    ribbons.push(m);
  }
  function clearRibbons() {
    for (const m of ribbons) {
      marks.remove(m);
      m.geometry.dispose();
    }
    ribbons.length = 0;
  }

  // ---------- table ----------
  function setTable(preset, ids, snooker) {
    if (table) {
      scene.remove(table.group);
      scene.remove(room.group);
    }
    if (ballSet) {
      scene.remove(ballSet.group);
      ballSet.dispose();
    }
    d = preset;
    table = buildTable(d, maxAniso);
    scene.add(table.group);
    room = buildRoom(d);
    scene.add(room.group);
    room.setLights(lightsOn);
    ext = table.extent;
    ballSet = buildBallSet(d, ids, snooker, maxAniso);
    scene.add(ballSet.group);
    const R = d.ballRadius;
    ghost.scale.setScalar(R);
    ghostRing.scale.setScalar(R);
    handRing.scale.setScalar(R);
    shadowsDirty = true;
    dirty = true;
  }

  // ---------- balls ----------
  function setBalls(balls) {
    for (const b of balls) ballSet.set(b.id, b.x, b.y, b.q, b.on);
    shadowsDirty = true;
    dirty = true;
  }
  function setBall(id, x, y, q, on, drop) {
    ballSet.set(id, x, y, q, on, drop);
  }

  // ---------- cue and aim marks ----------
  const tmpV = new THREE.Vector3();
  const dirV = new THREE.Vector3();
  function showCue(on) {
    cue.cue.visible = on;
    dirty = shadowsDirty = true;
  }
  // the other balls on the table, in table coordinates
  function otherBalls(cx, cy) {
    const out = [];
    const R = d.ballRadius;
    for (const [, b] of ballSet.balls) {
      if (!b.shadow.visible) continue; // off the table or dropping into a pocket
      const p = b.mesh.position;
      if (Math.hypot(p.x - cx, -p.z - cy) < R * 0.5) continue; // the cue ball itself
      out.push({ x: p.x, y: -p.z });
    }
    return out;
  }
  function placeCue(cx, cy, angle, side, height, pull) {
    const R = d.ballRadius;
    // raise the butt over any ball in the way, worked out at rest so the stroke keeps one line
    const lift = cueLift({ x: cx, y: cy }, angle, side, height, R, otherBalls(cx, cy));
    tmpV.set(cx, R, -cy);
    dirV.set(Math.cos(angle), 0, -Math.sin(angle));
    cue.place(tmpV, dirV, side, height, 0.012 + pull, R, lift);
    dirty = shadowsDirty = true;
  }
  // eye position behind the cue ball for the close-up views: high enough to see over a ball
  // in between and to stay above a raised cue, and closer in when the cue is steep
  function eyeBehind(back, base) {
    const R = d.ballRadius;
    const cb = { x: aimInfo.x, y: aimInfo.y };
    const balls = otherBalls(cb.x, cb.y);
    const lift = cueLift(cb, aimInfo.angle, 0, 0, R, balls);
    let h = eyeHeight(cb, aimInfo.angle, R, balls, back, base, lift);
    if (h > 0.45) {
      back = Math.max(0.2, (back * 0.45) / h);
      h = eyeHeight(cb, aimInfo.angle, R, balls, back, base, lift);
    }
    return { back, h };
  }
  function setMarks(m) {
    clearRibbons();
    ghost.visible = ghostRing.visible = landRing.visible = false;
    if (!m) {
      dirty = true;
      return;
    }
    const R = d.ballRadius;
    if (m.ghost) {
      ghost.visible = ghostRing.visible = true;
      ghost.position.set(m.ghost[0], R, -m.ghost[1]);
      ghostRing.position.set(m.ghost[0], 0.0015, -m.ghost[1]);
    }
    const w = R * 0.08;
    if (m.cueLine) ribbon(m.cueLine, mats.cue, w);
    if (m.objLine) ribbon(m.objLine, mats.obj, w);
    if (m.cueAfter) ribbon(m.cueAfter, mats.cue2, w * 0.8);
    if (m.objAfter) ribbon(m.objAfter, mats.obj2, w * 0.8);
    if (m.land) {
      landRing.visible = true;
      landRing.scale.setScalar(R);
      landRing.position.set(m.land[0], 0.002, -m.land[1]);
      for (const c of landRing.children) c.material.color.setHex(m.landBad ? 0xff6b5b : 0xffffff);
    }
    dirty = true;
  }
  function setHandRing(pos, ok) {
    handRing.visible = !!pos;
    if (pos) {
      handRing.position.set(pos[0], 0.0015, -pos[1]);
      handRing.material.color.setHex(ok ? 0x7fe08a : 0xff6b5b);
    }
    dirty = true;
  }

  // ---------- lights ----------
  let lightsOn = true;
  function setLights(on) {
    lightsOn = on;
    scene.environment = on ? env.on : env.off;
    scene.environmentIntensity = on ? 0.6 : 0.85;
    if (room) room.setLights(on);
    dirty = shadowsDirty = true;
  }

  // ---------- picking ----------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const cloth = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  function rayFrom(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  }
  function pickCloth(clientX, clientY, h = 0) {
    rayFrom(clientX, clientY);
    cloth.constant = -h;
    const p = ray.ray.intersectPlane(cloth, tmpV);
    return p ? [p.x, -p.z] : null;
  }
  function pickBall(clientX, clientY, extra = 1.4) {
    // nearest ball to the ray, with a little extra radius so small balls are easy to tap
    rayFrom(clientX, clientY);
    const R = d.ballRadius;
    let best = null;
    let bestT = Infinity;
    for (const [id, b] of ballSet.balls) {
      if (!b.mesh.visible) continue;
      const c = b.mesh.position;
      const t = tmpV.copy(c).sub(ray.ray.origin).dot(ray.ray.direction);
      if (t < 0) continue;
      const dist = ray.ray.distanceToPoint(c);
      if (dist < R * extra && t < bestT) {
        bestT = t;
        best = id;
      }
    }
    return best;
  }

  // ---------- camera views ----------
  function fitDistance(halfW, halfH) {
    const v = THREE.MathUtils.degToRad(camera.fov) / 2;
    const h = Math.atan(Math.tan(v) * camera.aspect);
    return Math.max(halfH / Math.tan(v), halfW / Math.tan(h));
  }
  let aimInfo = { x: 0, y: 0, angle: 0 };
  // A glance turns the head left or right from the cue and shot views: the eye stays put
  // and only the direction it looks in turns (radians, positive is to the left).
  let glance = 0;
  const UP = new THREE.Vector3(0, 1, 0);
  function turnHead(v) {
    if (glance) v.target.sub(v.position).applyAxisAngle(UP, glance).add(v.position);
    return v;
  }
  const EYE = 0.74; // standing eye height above the cloth
  const views = {
    overview() {
      const target = new THREE.Vector3(0.1 * ext.x / 1.5, -0.05, 0);
      const offset = new THREE.Vector3(-1.05, 0.72, 0.95).normalize();
      const dist = fitDistance(ext.x * 0.92, ext.z * 1.55) * 1.02;
      return { target, position: target.clone().addScaledVector(offset, dist) };
    },
    top() {
      const target = new THREE.Vector3(0, 0, 0);
      const wide = camera.aspect >= 1;
      // on a tall screen the table runs up the screen, so the camera sits just off the x axis
      const dist = (wide ? fitDistance(ext.x * 1.06, ext.z * 1.06) : fitDistance(ext.z * 1.06, ext.x * 1.06)) + d.railTop;
      return { target, position: wide ? new THREE.Vector3(0, dist, 0.0001) : new THREE.Vector3(-0.0001, dist, 0) };
    },
    cue() {
      const a = aimInfo.angle;
      const dx = Math.cos(a);
      const dz = -Math.sin(a);
      const cb = new THREE.Vector3(aimInfo.x, d.ballRadius, -aimInfo.y);
      const target = cb.clone().add(new THREE.Vector3(dx, 0, dz).multiplyScalar(0.75)).setY(0);
      const eye = eyeBehind(0.62, 0.17);
      const position = cb.clone().add(new THREE.Vector3(-dx, 0, -dz).multiplyScalar(eye.back)).setY(eye.h);
      return turnHead({ target, position });
    },
    shot() {
      // down the cue: the eye a little above the cue, half a metre behind the cue ball,
      // looking along the line of the shot
      const a = aimInfo.angle;
      const dx = Math.cos(a);
      const dz = -Math.sin(a);
      const cb = new THREE.Vector3(aimInfo.x, d.ballRadius, -aimInfo.y);
      const target = cb.clone().add(new THREE.Vector3(dx, 0, dz).multiplyScalar(0.55)).setY(d.ballRadius * 0.6);
      const eye = eyeBehind(0.5, 0.135);
      const position = cb.clone().add(new THREE.Vector3(-dx, 0, -dz).multiplyScalar(eye.back)).setY(eye.h);
      return turnHead({ target, position });
    },
    stand() {
      // stand at the rail nearest the cue ball, looking across the table
      const { x, y } = aimInfo;
      const az = Math.hypot(x, y) < 0.05 ? Math.PI : Math.atan2(-y, x);
      return { target: new THREE.Vector3(0, 0, 0), position: standPoint(az) };
    },
  };
  function standPoint(az) {
    // az: angle in the world x-z plane; walk a rounded box around the table
    const hx = ext.x + 0.55;
    const hz = ext.z + 0.55;
    const dx = Math.cos(az);
    const dz = Math.sin(az);
    const t = Math.min(hx / Math.max(1e-6, Math.abs(dx)), hz / Math.max(1e-6, Math.abs(dz)));
    return new THREE.Vector3(dx * t, EYE, dz * t);
  }

  let currentView = 'overview';
  let tween = null;
  let dirty = true;
  let shadowsDirty = true;
  const onViewChange = [];

  function setStandMode(on) {
    controls.enableZoom = !on;
    controls.enablePan = !on;
    controls.enableDamping = !on;
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = 1.5;
  }

  function goTo(name, animate = true) {
    currentView = name;
    setStandMode(name === 'stand');
    for (const f of onViewChange) f(name);
    const to = views[name]();
    if (!animate || reduceMotion) {
      camera.position.copy(to.position);
      controls.target.copy(to.target);
      tween = null;
      controls.update();
      dirty = true;
      return;
    }
    tween = { start: performance.now(), ms: 850, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), to };
    controls.enabled = false;
  }
  function follow() {
    // keep the cue view or the standing view in step with the aim
    if (currentView === 'cue' || currentView === 'shot') goTo(currentView, false);
  }

  // A touch that only taps (to aim) must not end the cue view, so the view only changes
  // once the camera actually moves under the finger.
  let interacting = false;
  const onUserMove = [];
  controls.addEventListener('start', () => {
    interacting = true;
  });
  controls.addEventListener('end', () => {
    interacting = false;
  });
  controls.addEventListener('change', () => {
    if (interacting) {
      tween = null;
      for (const f of onUserMove) f();
      if (currentView !== 'stand' && currentView !== 'free') {
        currentView = 'free';
        for (const f of onViewChange) f('free');
      }
    }
    if (currentView === 'stand' && !tween) {
      // walking round: keep the eye at standing height on a path outside the rails
      const off = camera.position.clone().sub(controls.target);
      const az = Math.atan2(off.z, off.x);
      const p = standPoint(az);
      camera.position.copy(p);
      controls.target.set(0, 0, 0);
    }
    const t = controls.target;
    t.x = THREE.MathUtils.clamp(t.x, -ext.x, ext.x);
    t.z = THREE.MathUtils.clamp(t.z, -ext.z, ext.z);
    t.y = THREE.MathUtils.clamp(t.y, -0.2, 0.6);
    dirty = true;
  });

  // ---------- sizing ----------
  function resize() {
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = camera.aspect >= 1 ? 40 : 52;
    camera.updateProjectionMatrix();
    if (d && currentView !== 'free' && currentView !== 'stand') goTo(currentView, false);
    dirty = true;
  }
  new ResizeObserver(resize).observe(stage);

  // ---------- frame loop ----------
  const tickers = new Set();
  let animating = 0;
  const fps = { last: 0, avg: 16.7, slowFor: 0, el: null };
  function setFpsMeter(el) {
    fps.el = el;
  }
  let firstDraw = null;
  renderer.setAnimationLoop((now) => {
    if (tween) {
      const k = Math.max(0, Math.min(1, (now - tween.start) / tween.ms));
      const e = ease(k);
      camera.position.lerpVectors(tween.fromPos, tween.to.position, e);
      controls.target.lerpVectors(tween.fromTarget, tween.to.target, e);
      if (k >= 1) {
        tween = null;
        controls.enabled = true;
      }
      dirty = true;
    }
    // One failing animation must never stop the drawing loop (that froze the game).
    for (const f of tickers) {
      try {
        if (f(now)) dirty = shadowsDirty = true;
      } catch (err) {
        tickers.delete(f);
        setTimeout(() => {
          throw err;
        });
      }
    }
    if (controls.update()) dirty = true;
    if (!dirty && !animating) {
      fps.last = 0;
      return;
    }
    if (fps.last) {
      const dt = now - fps.last;
      fps.avg += (dt - fps.avg) * 0.05;
      // Keep the game smooth: if frames run slow for a while, draw fewer pixels.
      if (animating && fps.avg > 24 && pixelRatio > 1.01) {
        fps.slowFor += dt;
        if (fps.slowFor > 1500) {
          pixelRatio = Math.max(1, pixelRatio - 0.25);
          renderer.setPixelRatio(pixelRatio);
          resize();
          fps.slowFor = 0;
        }
      } else fps.slowFor = 0;
      if (fps.el) fps.el.textContent = `${Math.round(1000 / fps.avg)} fps · ${pixelRatio.toFixed(2)}x`;
    }
    fps.last = now;
    dirty = false;
    if (room) room.lamp.visible = camera.position.y < room.topY - 0.05;
    renderer.shadowMap.needsUpdate = shadowsDirty;
    shadowsDirty = false;
    renderer.render(scene, camera);
    if (firstDraw) {
      firstDraw();
      firstDraw = null;
    }
  });

  return {
    renderer,
    camera,
    controls,
    get view() {
      return currentView;
    },
    get d() {
      return d;
    },
    setTable,
    setBalls,
    setBall,
    showCue,
    placeCue,
    setMarks,
    setTargetRing,
    setFocusAim,
    setHandRing,
    setLights,
    pickCloth,
    pickBall,
    goTo,
    follow,
    // Where a point on the table shows on screen (client pixels) once the camera has
    // settled in a view: x, y on the cloth plane, h above it.
    screenIn(name, x, y, h) {
      // measured with the head straight, since a glance always springs back
      const g = glance;
      glance = 0;
      const to = views[name]();
      glance = g;
      const cam = camera.clone();
      cam.position.copy(to.position);
      cam.lookAt(to.target);
      cam.updateMatrixWorld(true);
      const p = new THREE.Vector3(x, h, -y).project(cam);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
    },
    setGlance(a, apply = true) {
      glance = a;
      if (!apply || (currentView !== 'cue' && currentView !== 'shot')) return;
      if (tween) tween.to = views[currentView]();
      else goTo(currentView, false);
    },
    get glance() {
      return glance;
    },
    setAim(x, y, angle) {
      aimInfo = { x, y, angle };
    },
    onViewChange: (f) => onViewChange.push(f),
    onUserMove: (f) => onUserMove.push(f),
    addTicker: (f) => tickers.add(f),
    removeTicker: (f) => tickers.delete(f),
    setAnimating(on) {
      animating = Math.max(0, animating + (on ? 1 : -1));
      dirty = true;
    },
    touch() {
      dirty = shadowsDirty = true;
    },
    setFpsMeter,
    onFirstDraw(f) {
      firstDraw = f;
    },
    resize,
  };
}
