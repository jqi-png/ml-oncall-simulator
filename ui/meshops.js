// Mesh processing in the spirit of MeshLib (which has no browser build): weld, midpoint subdivision,
// Taubin (shrink-free Laplacian) relaxation, displacement along normals and spherical UVs, on BufferGeometry.
import * as THREE from 'three';

// merge vertices that share a position (to ~1e-4) into an indexed geometry with position only
export function weld(geo, eps = 1e-4) { const p = geo.attributes.position, map = new Map(), pos = [], idx = [], src = geo.index;
  const n = src ? src.count : p.count; for (let k = 0; k < n; k++) { const i = src ? src.getX(k) : k, x = p.getX(i), y = p.getY(i), z = p.getZ(i), key = `${Math.round(x / eps)},${Math.round(y / eps)},${Math.round(z / eps)}`;
    let j = map.get(key); if (j == null) { j = pos.length / 3; map.set(key, j); pos.push(x, y, z); } idx.push(j); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g; }

// each triangle -> 4, sharing edge midpoints
export function subdivide(geo, times = 1) { let g = geo.index ? geo : weld(geo);
  for (let s = 0; s < times; s++) { const P = Array.from(g.attributes.position.array), I = g.index.array, mid = new Map(), out = [];
    const m = (a, b) => { const k = a < b ? a * 1e7 + b : b * 1e7 + a; let j = mid.get(k); if (j == null) { j = P.length / 3; P.push((P[a * 3] + P[b * 3]) / 2, (P[a * 3 + 1] + P[b * 3 + 1]) / 2, (P[a * 3 + 2] + P[b * 3 + 2]) / 2); mid.set(k, j); } return j; };
    for (let t = 0; t < I.length; t += 3) { const a = I[t], b = I[t + 1], c = I[t + 2], ab = m(a, b), bc = m(b, c), ca = m(c, a); out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); }
    g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(out); }
  return g; }

function neighbours(g) { const n = g.attributes.position.count, I = g.index.array, nb = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < I.length; t += 3) { const a = I[t], b = I[t + 1], c = I[t + 2]; nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b); } return nb.map(s => [...s]); }
// Taubin smoothing: a lambda step then a negative mu step, so the mesh relaxes without shrinking. pin(i) keeps a vertex fixed.
export function relax(g, iters = 4, lambda = .5, mu = -.53, pin = null) { const p = g.attributes.position.array, nb = neighbours(g), n = nb.length, tmp = new Float32Array(p.length);
  const step = f => { for (let i = 0; i < n; i++) { const L = nb[i]; if (!L.length || (pin && pin(i))) { tmp[i * 3] = p[i * 3]; tmp[i * 3 + 1] = p[i * 3 + 1]; tmp[i * 3 + 2] = p[i * 3 + 2]; continue; } let x = 0, y = 0, z = 0; for (const j of L) { x += p[j * 3]; y += p[j * 3 + 1]; z += p[j * 3 + 2]; }
    x /= L.length; y /= L.length; z /= L.length; tmp[i * 3] = p[i * 3] + f * (x - p[i * 3]); tmp[i * 3 + 1] = p[i * 3 + 1] + f * (y - p[i * 3 + 1]); tmp[i * 3 + 2] = p[i * 3 + 2] + f * (z - p[i * 3 + 2]); } p.set(tmp); };
  for (let k = 0; k < iters; k++) { step(lambda); step(mu); } g.attributes.position.needsUpdate = true; return g; }

// move each vertex by f(x, y, z, i) along its normal
export function displace(g, f) { g.computeVertexNormals(); const p = g.attributes.position, nr = g.attributes.normal;
  for (let i = 0; i < p.count; i++) { const d = f(p.getX(i), p.getY(i), p.getZ(i), i); p.setXYZ(i, p.getX(i) + nr.getX(i) * d, p.getY(i) + nr.getY(i) * d, p.getZ(i) + nr.getZ(i) * d); } p.needsUpdate = true; return g; }

// cylindrical-top / spherical UVs, scaled by k
export function sphericalUV(g, k = 1) { const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); if (y > -.5) { uv[i * 2] = x / 12 * k; uv[i * 2 + 1] = z / 12 * k; } else { uv[i * 2] = (Math.atan2(z, x) / Math.PI + 1) * 4 * k; uv[i * 2 + 1] = y / 8 * k; } }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g; }

// small tileable value noise for displacement
export function noise3(x, y, z) { const h = (a, b, c) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf), L = (a, b, t) => a + (b - a) * t;
  return L(L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v), L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w) * 2 - 1; }
export const fbm3 = (x, y, z, o = 4) => { let s = 0, a = .5; for (let i = 0; i < o; i++) { s += a * noise3(x, y, z); x *= 2.03; y *= 2.03; z *= 2.03; a *= .5; } return s; };

// A floating rock island: a flat plateau on top, a craggy stalactite underneath. radius r, seed s.
export function islandGeo(r, s = 0) { let g = weld(new THREE.IcosahedronGeometry(1, 3)); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i), z = p.getZ(i); if (y > -.05) { const k = Math.hypot(x, z) || 1, e = Math.min(1, k / .98); x = x / k * e; z = z / k * e; y = -.03 * (1 - e * e); } else { const d = -y; y = -Math.pow(d, .8) * 2.2; const sh = 1 - d * .55; x *= sh; z *= sh; } p.setXYZ(i, x * r, y * r * .9, z * r); }
  g = subdivide(g, 1); displace(g, (x, y, z) => y < -.02 * r ? fbm3(x / r * 3 + s, y / r * 3, z / r * 3) * r * .16 : fbm3(x / r * 6 + s, 0, z / r * 6) * r * .012);
  relax(g, 3);
  sphericalUV(g, 1); g.computeVertexNormals(); return g; }
