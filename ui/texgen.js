// Procedural texture sets generated once at runtime (no image assets): albedo, normal and roughness maps,
// tiled, for surfaces that would otherwise read as flat low-poly facets.
import * as THREE from 'three';

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
// tileable value-noise fBm on an n×n grid
function fbmField(n, { oct = 6, base = 8, seed = 1, ridge = 0 } = {}) { const r = rng(seed), f = new Float32Array(n * n); let amp = 1, tot = 0;
  for (let o = 0, g = base; o < oct; o++, g *= 2, amp *= .5) { const lat = new Float32Array(g * g).map(() => r()); tot += amp;
    for (let y = 0; y < n; y++) { const fy = y / n * g, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < n; x++) { const fx = x / n * g, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % g, y1 = (y0 + 1) % g;
        let v = (lat[y0 * g + x0] * (1 - sx) + lat[y0 * g + x1] * sx) * (1 - sy) + (lat[y1 * g + x0] * (1 - sx) + lat[y1 * g + x1] * sx) * sy;
        if (ridge) v = 1 - Math.abs(v * 2 - 1); f[y * n + x] += v * amp; } } }
  for (let i = 0; i < f.length; i++) f[i] /= tot; return f; }
function canvasOf(n, fill) { const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n); fill(im.data); g.putImageData(im, 0, 0); return c; }
function tex(c, srgb, rep) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; }
// normal map from a height field (Sobel, tileable)
function normalsOf(h, n, k) { return canvasOf(n, d => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const H = (a, b) => h[((y + b + n) % n) * n + (x + a + n) % n];
  const dx = (H(1, -1) + 2 * H(1, 0) + H(1, 1) - H(-1, -1) - 2 * H(-1, 0) - H(-1, 1)) * k, dy = (H(-1, 1) + 2 * H(0, 1) + H(1, 1) - H(-1, -1) - 2 * H(0, -1) - H(1, -1)) * k, l = Math.hypot(dx, dy, 1), i = (y * n + x) * 4;
  d[i] = (-dx / l * .5 + .5) * 255; d[i + 1] = (dy / l * .5 + .5) * 255; d[i + 2] = (1 / l * .5 + .5) * 255; d[i + 3] = 255; } }); }
const gray = (h, n, f) => canvasOf(n, d => { for (let i = 0; i < n * n; i++) { const v = f(h[i], i) * 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; } });

const cache = {};
// kind: rock | hull | bark | hex. Returns { map, normalMap, roughnessMap } (map is a light multiplier over vertex/base colour).
export function texSet(kind, rep = 1) { const key = kind + rep; if (cache[key]) return cache[key]; const n = kind === 'bark' ? 256 : 512; let h, map, rough, nk = 6;
  if (kind === 'rock') { const a = fbmField(n, { base: 6, seed: 7 }), b = fbmField(n, { base: 16, seed: 11, ridge: 1, oct: 5 }); h = a.map((v, i) => v * .65 + b[i] * .35);
    map = canvasOf(n, d => { for (let i = 0; i < n * n; i++) { const v = .55 + (h[i] - .5) * 1.2 + (b[i] > .9 ? .25 : 0), s = Math.min(1, Math.max(.2, v)); d[i * 4] = s * 235; d[i * 4 + 1] = s * 240; d[i * 4 + 2] = s * 250; d[i * 4 + 3] = 255; } });
    rough = gray(h, n, v => .7 + (1 - v) * .3); nk = 9; }
  if (kind === 'hull') { const r = rng(5), no = fbmField(n, { base: 32, seed: 3, oct: 3 }); h = new Float32Array(n * n).fill(.6); const panel = new Uint8Array(n * n);
    const split = (x, y, w, hh, dep) => { if (dep > 4 || (dep > 1 && r() < .25)) { const id = 1 + Math.floor(r() * 250); for (let j = y + 2; j < y + hh - 2; j++) for (let i = x + 2; i < x + w - 2; i++) { panel[j * n + i] = id; h[j * n + i] = .6 + (r() < .02 ? 0 : 0); } for (let j = y; j < y + hh; j++) for (let i = x; i < x + w; i++) if (j < y + 2 || j >= y + hh - 2 || i < x + 2 || i >= x + w - 2) h[j * n + i] = .2; if (w > 40 && hh > 40) for (const [cx, cy] of [[x + 7, y + 7], [x + w - 8, y + 7], [x + 7, y + hh - 8], [x + w - 8, y + hh - 8]]) for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (i * i + j * j <= 5) h[(cy + j) * n + cx + i] = .85; return; }
      if ((w > hh) ^ (r() < .2)) { const s = Math.round(w * (.3 + r() * .4)); split(x, y, s, hh, dep + 1); split(x + s, y, w - s, hh, dep + 1); } else { const s = Math.round(hh * (.3 + r() * .4)); split(x, y, w, s, dep + 1); split(x, y + s, w, hh - s, dep + 1); } };
    split(0, 0, n, n, 0); for (let i = 0; i < n * n; i++) h[i] += (no[i] - .5) * .04;
    map = canvasOf(n, d => { for (let i = 0; i < n * n; i++) { const p = panel[i], s = p ? .82 + ((p * 37) % 17) / 17 * .18 + (no[i] - .5) * .12 : .45; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = s * 255; d[i * 4 + 3] = 255; } });
    rough = gray(h, n, (v, i) => panel[i] ? .25 + ((panel[i] * 13) % 11) / 11 * .35 + no[i] * .15 : .8); nk = 4; }
  if (kind === 'bark') { const a = fbmField(n, { base: 4, seed: 9, oct: 5 }); h = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = .5 + .5 * Math.sin((x / n * 24 + a[y * n + x] * 6) * Math.PI) * .6 + a[y * n + x] * .4;
    map = gray(h, n, v => .6 + v * .4); rough = gray(h, n, () => .85); nk = 5; }
  if (kind === 'hex') { h = new Float32Array(n * n); const s = n / 8, sq = Math.sqrt(3);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let px = x / s, py = y / s * 2 / sq; const q = [px - Math.floor(px), py - Math.floor(py)]; // distance to hex edge via axial rounding
      const ax = x / s, ay = y / (s * sq / 2), cx = Math.round(ax), cy = Math.round(ay); let best = 9; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const ox = cx + i + ((cy + j) & 1 ? .5 : 0), oy = cy + j, dx = ax - ox, dy = (ay - oy) * sq / 2; best = Math.min(best, Math.hypot(dx, dy)); } h[y * n + x] = best; q.length; }
    map = gray(h, n, v => Math.pow(Math.min(1, v / .58), 14)); rough = map; nk = 0; }
  const out = { map: tex(map, true, rep), roughnessMap: tex(rough, false, rep) }; if (nk) out.normalMap = tex(normalsOf(h, n, nk), false, rep); return (cache[key] = out); }

// An equirectangular nebula sky (for the sun deck background): dust lanes, emission clouds, a milky band and stars.
export function nebulaSky({ w = 2048, seed = 21, tintA = [255, 120, 60], tintB = [90, 60, 160] } = {}) { const hgt = w / 2, a = fbmField(512, { base: 4, seed, oct: 7 }), b = fbmField(512, { base: 8, seed: seed + 5, oct: 6, ridge: 1 }), r = rng(seed);
  const c = canvasOf(w, () => { }); c.height = hgt; const g = c.getContext('2d'), im = g.createImageData(w, hgt), d = im.data;
  for (let y = 0; y < hgt; y++) { const lat = (y / hgt - .5) * Math.PI; for (let x = 0; x < w; x++) { const u = Math.floor(x / w * 512) % 512, v = Math.floor(y / hgt * 512) % 512, A = a[v * 512 + u], B = b[v * 512 + u];
    const band = Math.exp(-Math.pow((lat - .35 * Math.sin(x / w * Math.PI * 2)) * 2.4, 2)), cl = Math.pow(Math.max(0, A - .45) * 2.2, 2) * (.35 + band), dust = Math.pow(B, 6) * band;
    const i = (y * w + x) * 4; d[i] = Math.min(255, 4 + cl * tintA[0] * .55 + band * 18 - dust * 20 + B * cl * tintB[0] * .3); d[i + 1] = Math.min(255, 4 + cl * tintA[1] * .5 + band * 14 - dust * 14 + B * cl * tintB[1] * .3); d[i + 2] = Math.min(255, 8 + cl * tintA[2] * .5 + band * 22 - dust * 10 + B * cl * tintB[2] * .5); d[i + 3] = 255; } }
  for (let k = 0; k < w * 3; k++) { const x = Math.floor(r() * w), y = Math.floor(r() * hgt), m = Math.pow(r(), 6) * 255 + 40, i = (y * w + x) * 4; d[i] = Math.min(255, d[i] + m); d[i + 1] = Math.min(255, d[i + 1] + m * .95); d[i + 2] = Math.min(255, d[i + 2] + m * .9); }
  g.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; return t; }
