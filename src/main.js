import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PRESETS, DEFAULT_PRESET } from './dims.js';
import { buildTable } from './table.js';
import { buildBalls, buildCue } from './balls.js';
import { buildEnvironmentMap, buildRoom } from './environment.js';

const stage = document.getElementById('stage');
const loading = document.getElementById('loading');
const hint = document.getElementById('hint');
const viewButtons = [...document.querySelectorAll('[data-view]')];
const fsButton = document.getElementById('fs');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function fail(message) {
  loading.textContent = message;
  loading.classList.remove('done');
}

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  fail('This browser could not start 3D graphics (WebGL).');
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // nothing moves yet, so shadows are drawn once
stage.appendChild(renderer.domElement);
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const d = PRESETS[DEFAULT_PRESET];
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0b0d);
scene.environment = buildEnvironmentMap(renderer);
scene.environmentIntensity = 0.6;

const table = buildTable(d, maxAniso);
scene.add(table.group);
const balls = buildBalls(d, maxAniso);
scene.add(balls.group);
const { cue, dir: aimDir } = buildCue(balls.cueBall.position, balls.apex, d.ballRadius);
scene.add(cue);
const room = buildRoom(d, table.extent);
scene.add(room.group);

// ---------- camera and touch controls ----------
const camera = new THREE.PerspectiveCamera(40, 1, 0.02, 60);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.09;
controls.rotateSpeed = 0.55;
controls.zoomSpeed = 0.9;
controls.panSpeed = 0.8;
controls.screenSpacePanning = true;
controls.minDistance = 0.15;
controls.maxDistance = 7;
controls.maxPolarAngle = 1.5; // stay above the cloth
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

const ext = table.extent;
function fitDistance(halfW, halfH) {
  const v = THREE.MathUtils.degToRad(camera.fov) / 2;
  const h = Math.atan(Math.tan(v) * camera.aspect);
  return Math.max(halfH / Math.tan(v), halfW / Math.tan(h));
}

const views = {
  overview() {
    const target = new THREE.Vector3(0.1, -0.05, 0);
    const offset = new THREE.Vector3(-1.05, 0.72, 0.95).normalize();
    const dist = fitDistance(ext.x * 0.92, ext.z * 1.55) * 1.02;
    return { target, position: target.clone().addScaledVector(offset, dist) };
  },
  top() {
    const target = new THREE.Vector3(0, 0, 0);
    const dist = fitDistance(ext.x * 1.06, ext.z * 1.06) + d.railTop;
    return { target, position: new THREE.Vector3(0, dist, 0.0001) };
  },
  cue() {
    const cb = balls.cueBall.position;
    const target = cb.clone().addScaledVector(aimDir, 0.9).setY(0.0);
    const position = cb.clone().addScaledVector(aimDir, -0.55).setY(0.16);
    return { target, position };
  },
};

let currentView = 'overview';
let tween = null;
let dirty = true;

function pressButtons(name) {
  for (const b of viewButtons) b.setAttribute('aria-pressed', String(b.dataset.view === name));
}

function goTo(name, animate = true) {
  currentView = name;
  pressButtons(name);
  const to = views[name]();
  if (!animate || reduceMotion) {
    camera.position.copy(to.position);
    controls.target.copy(to.target);
    tween = null;
    controls.update();
    dirty = true;
    return;
  }
  tween = {
    start: performance.now(),
    ms: 900,
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
    to,
  };
  controls.enabled = false;
}

for (const b of viewButtons) b.addEventListener('click', () => goTo(b.dataset.view));

controls.addEventListener('start', () => {
  tween = null;
  controls.enabled = true;
  currentView = 'free';
  pressButtons('');
  hint.classList.add('gone');
});
controls.addEventListener('change', () => {
  // keep the orbit centre over the table
  const t = controls.target;
  t.x = THREE.MathUtils.clamp(t.x, -ext.x, ext.x);
  t.z = THREE.MathUtils.clamp(t.z, -ext.z, ext.z);
  t.y = THREE.MathUtils.clamp(t.y, -0.2, 0.6);
  dirty = true;
});

// ---------- full screen ----------
if (document.fullscreenEnabled) {
  fsButton.hidden = false;
  fsButton.addEventListener('click', () => {
    const req = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    Promise.resolve(req).catch(() => {
      fsButton.hidden = true;
    });
  });
}

// ---------- sizing ----------
function resize() {
  const w = stage.clientWidth || window.innerWidth;
  const h = stage.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // a narrower lens on wide screens, a wider one when the screen is tall
  camera.fov = camera.aspect >= 1 ? 40 : 52;
  camera.updateProjectionMatrix();
  if (currentView !== 'free') goTo(currentView, false);
  dirty = true;
}
new ResizeObserver(resize).observe(stage);
resize();
goTo('overview', false);

// ---------- loop: draw only when something changed ----------
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
let first = true;
renderer.setAnimationLoop((now) => {
  if (tween) {
    const k = Math.min(1, (now - tween.start) / tween.ms);
    const e = ease(k);
    camera.position.lerpVectors(tween.fromPos, tween.to.position, e);
    controls.target.lerpVectors(tween.fromTarget, tween.to.target, e);
    if (k >= 1) {
      tween = null;
      controls.enabled = true;
    }
    dirty = true;
  }
  if (controls.update()) dirty = true;
  if (!dirty) return;
  dirty = false;
  // The lamp hangs in the way of high views, so it is only drawn from below its height.
  room.lamp.visible = camera.position.y < 0.95;
  renderer.shadowMap.needsUpdate = first;
  renderer.render(scene, camera);
  if (first) {
    first = false;
    loading.classList.add('done');
    setTimeout(() => hint.classList.add('gone'), 6000);
  }
});

renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  fail('The graphics were interrupted. Reload the page to see the table again.');
});
