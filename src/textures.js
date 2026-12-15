import * as THREE from 'three';

// All textures are drawn in code, so the page ships no image files.

function makeCanvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

// Small seeded random so the table looks the same on every load and every phone.
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

// Ball colours, standard American set. Index = ball number.
export const BALL_COLOURS = [
  0xf3efe2, // cue ball, slightly ivory
  0xf2b90f, 0x1a3a9c, 0xc8231b, 0x46267e, 0xeb6a12, 0x0f6a3a, 0x761a1c, 0x101010,
  0xf2b90f, 0x1a3a9c, 0xc8231b, 0x46267e, 0xeb6a12, 0x0f6a3a, 0x761a1c,
];

// Equirectangular ball skin: 2:1, wraps a SphereGeometry. Near the equator one pixel
// covers the same angle both ways, so circles drawn there stay round on the ball.
export const SNOOKER_COLOURS = {
  0: 0xf3efe2, 16: 0xf2c21a, 17: 0x0f6b3a, 18: 0x6a3a1c, 19: 0x1846b8, 20: 0xf2899f, 21: 0x0c0c0c,
};
export const SNOOKER_RED = 0xb3121c;

// Snooker balls are plain. The cue ball keeps two small dots so its spin shows in replays.
export function snookerTexture(id, maxAniso = 8) {
  const W = 256;
  const H = 128;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const col = id >= 1 && id <= 15 ? SNOOKER_RED : SNOOKER_COLOURS[id];
  g.fillStyle = hex(col);
  g.fillRect(0, 0, W, H);
  if (id === 0) cueDots(g, W, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

function cueDots(g, W, H) {
  g.fillStyle = '#b3121c';
  for (const u of [W * 0.25, W * 0.75]) {
    g.beginPath();
    g.arc(u, H / 2, H * 0.035, 0, Math.PI * 2);
    g.fill();
  }
}

export function ballTexture(n, maxAniso = 8) {
  const W = 1024;
  const H = 512;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const ivory = '#f4f0e4';
  const colour = hex(BALL_COLOURS[n]);
  const stripe = n >= 9;

  g.fillStyle = stripe || n === 0 ? ivory : colour;
  g.fillRect(0, 0, W, H);
  if (stripe) {
    const band = 0.6 * (H / Math.PI); // stripe covers about +-0.6 rad of latitude
    g.fillStyle = colour;
    g.fillRect(0, H / 2 - band, W, band * 2);
  }

  if (n === 0) cueDots(g, W, H);
  if (n > 0) {
    const r = 0.42 * (H / Math.PI); // number circle, about 0.42 rad across its radius
    for (const u of [W * 0.25, W * 0.75]) {
      g.fillStyle = ivory;
      g.beginPath();
      g.arc(u, H / 2, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#111';
      g.font = `700 ${Math.round(r * (n > 9 ? 1.05 : 1.2))}px "Helvetica Neue", Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(n), u, H / 2 + r * 0.06);
      if (n === 6 || n === 9) {
        // underline so 6 and 9 can be told apart
        g.fillRect(u - r * 0.28, H / 2 + r * 0.62, r * 0.56, r * 0.09);
      }
    }
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

// Smooth value noise on a wrapping grid, for cloth variation at several scales.
function valueNoise(S, cell, r) {
  const n = Math.max(1, Math.round(S / cell));
  const grid = new Float32Array(n * n);
  for (let i = 0; i < grid.length; i++) grid[i] = r();
  const out = new Float32Array(S * S);
  const sm = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < S; y++) {
    const gy = (y / S) * n;
    const y0 = Math.floor(gy) % n;
    const y1 = (y0 + 1) % n;
    const fy = sm(gy - Math.floor(gy));
    for (let x = 0; x < S; x++) {
      const gx = (x / S) * n;
      const x0 = Math.floor(gx) % n;
      const x1 = (x0 + 1) % n;
      const fx = sm(gx - Math.floor(gx));
      const a = grid[y0 * n + x0] + (grid[y0 * n + x1] - grid[y0 * n + x0]) * fx;
      const b = grid[y1 * n + x0] + (grid[y1 * n + x1] - grid[y1 * n + x0]) * fx;
      out[y * S + x] = a + (b - a) * fy;
    }
  }
  return out;
}

// Cloth. Real baize is a woven worsted with a short nap: up close it is a mass of fine
// fibres lying roughly one way, with soft patches where the nap lies differently. So the
// colour map mixes fibres with noise at three sizes, and the bump map carries the fibres.
// A separate large, smooth map (macroTexture) breaks up the repeat across the whole bed.
export function feltTextures(baseHex, maxAniso = 8) {
  const S = 1024;
  const r = rng(7);
  const base = new THREE.Color(baseHex);
  const br = base.r * 255;
  const bg = base.g * 255;
  const bb = base.b * 255;
  const n1 = valueNoise(S, 96, r);
  const n2 = valueNoise(S, 24, r);
  const n3 = valueNoise(S, 6, r);

  // Fibres: many short strokes, mostly along x (the nap runs from baulk to the top).
  const fib = makeCanvas(S, S);
  const gf = fib.getContext('2d');
  gf.fillStyle = '#808080';
  gf.fillRect(0, 0, S, S);
  for (let i = 0; i < 26000; i++) {
    const x = r() * S;
    const y = r() * S;
    const len = 3 + r() * 11;
    const ang = (r() - 0.5) * 0.7;
    const light = r() < 0.5;
    gf.strokeStyle = light ? `rgba(255,255,255,${0.05 + r() * 0.12})` : `rgba(0,0,0,${0.05 + r() * 0.14})`;
    gf.lineWidth = 0.6 + r() * 0.8;
    gf.beginPath();
    gf.moveTo(x, y);
    gf.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    gf.stroke();
  }
  const fd = gf.getImageData(0, 0, S, S).data;

  const colour = makeCanvas(S, S);
  const bump = makeCanvas(S, S);
  const gc = colour.getContext('2d');
  const gb = bump.getContext('2d');
  const ci = gc.createImageData(S, S);
  const bi = gb.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const f = (fd[i * 4] - 128) / 128; // -1..1 fibre
    const k = 1 + (n1[i] - 0.5) * 0.06 + (n2[i] - 0.5) * 0.05 + (n3[i] - 0.5) * 0.04 + f * 0.05;
    // the nap catches a touch of yellow where it stands up
    ci.data[i * 4] = Math.min(255, br * k + f * 2);
    ci.data[i * 4 + 1] = Math.min(255, bg * k);
    ci.data[i * 4 + 2] = Math.min(255, bb * k * 0.985);
    ci.data[i * 4 + 3] = 255;
    const v = 128 + f * 70 + (n3[i] - 0.5) * 50;
    bi.data[i * 4] = bi.data[i * 4 + 1] = bi.data[i * 4 + 2] = Math.max(0, Math.min(255, v));
    bi.data[i * 4 + 3] = 255;
  }
  gc.putImageData(ci, 0, 0);
  gb.putImageData(bi, 0, 0);
  const map = new THREE.CanvasTexture(colour);
  map.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(bump);
  for (const t of [map, bumpMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
  }
  return { map, bumpMap };
}

// Large soft patches over the whole bed (no repeat), plus the faint lighter track that a
// real cloth gets down the middle from the break and the cue ball's usual paths.
export function macroTexture(seed = 11) {
  const W = 256;
  const H = 128;
  const r = rng(seed);
  const a = valueNoise(W, 40, r);
  const b = valueNoise(W, 14, r);
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const track = Math.exp(-(((y - H / 2) / (H * 0.09)) ** 2)) * 0.035;
      const v = 1 + (a[y * W + x] - 0.5) * 0.08 + (b[y * W + x] - 0.5) * 0.035 + track;
      const p = Math.max(0, Math.min(255, v * 200));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = p;
      img.data[i * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// Varnished wood: long wavy grain lines along the canvas width.
export function woodTexture(baseHex, seed = 3, maxAniso = 8) {
  const W = 1024;
  const H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const r = rng(seed);
  const base = new THREE.Color(baseHex);
  g.fillStyle = '#' + base.getHexString();
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 160; i++) {
    const y0 = r() * H;
    const amp = 1 + r() * 5;
    const freq = 0.002 + r() * 0.01;
    const phase = r() * 10;
    const dark = r() < 0.6;
    g.strokeStyle = dark ? `rgba(30,10,4,${0.08 + r() * 0.22})` : `rgba(160,80,40,${0.05 + r() * 0.12})`;
    g.lineWidth = 0.6 + r() * 2.4;
    g.beginPath();
    for (let x = 0; x <= W; x += 8) {
      const y = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.1 + phase) * amp * 0.3;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  return t;
}

// Soft round contact shadow that sits under each ball on the cloth.
export function contactShadowTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.25, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.15)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}
