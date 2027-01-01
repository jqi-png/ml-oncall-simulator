/* Area XVI · DATA deck: the lake as a 3D world (three.js, vendored in vendor/three).
 * Fifteen sources float on islands around a terraced lake, grouped by platform family; each streams its records as
 * particles into its bronze table (red particles = records failing the contract). Bronze, silver and gold are
 * terraces; every table is a tower whose height follows its row count and whose cap shows its health; lineage arcs
 * link the tiers. The eight agent loops fly as drones to whatever they last changed. Everything is read from
 * DataSim.M on every sync, so incidents, fixes and agent actions show up in the world as they happen.
 * Orbit (drag), zoom (scroll / pinch), pan (right-drag or WASD), click anything to fly there and inspect it; the
 * inspector carries the same actions as the classic tabs. window.DataWorld = { mount }
 */
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { rpg } from '../ui/rpg.js';

const COL = { ok: '#58d6c9', degraded: '#ffc46b', drift: '#ffc46b', paused: '#7d8ba0', failing: '#ff6b7f', quota: '#ff6b7f', warn: '#ffc46b', bad: '#ff6b7f' };
const ZONE = { bronze: { r: 30, y: 1.5, col: '#c98a54', label: 'Bronze · raw, per source' }, silver: { r: 18.5, y: 4.5, col: '#b9cbe0', label: 'Silver · one model per kind' }, gold: { r: 7.5, y: 7.5, col: '#f2c75c', label: 'Gold · business tables' } };
const GROUPS = ['Social', 'Documents', 'Media', 'Support', 'Business', 'Web', 'Mounted'];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const big = v => v >= 1e9 ? (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : String(Math.round(v));
const stOf = s => s.paused ? 'paused' : s.blocked ? 'quota' : s.conf < .8 ? 'failing' : s.conf < .98 ? 'degraded' : s.last && s.last.missing && s.last.missing.length ? 'drift' : 'ok';
const issuesOf = t => [t.dupes > 0 && 'duplicates', t.pii > 0 && 'PII', (t.small || 0) > .3 && 'small files', (t.fresh || 0) > 90 && 'stale'].filter(Boolean);
const tabSt = t => { const i = issuesOf(t); return i.includes('PII') || i.includes('duplicates') ? 'bad' : i.length ? 'warn' : 'ok'; };
const bronzeOf = id => 'bronze.' + id.replace(/-/g, '_');
const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };

let W = null; // one world, reused across mounts

function glowTex() { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.25, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }

function build() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.45; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#040914'); scene.fog = new THREE.FogExp2('#040914', .0045);
  const camera = new THREE.PerspectiveCamera(48, 1, .1, 2500); camera.position.set(0, 64, 100);
  const controls = new OrbitControls(camera, renderer.domElement); Object.assign(controls, { enableDamping: true, dampingFactor: .08, maxPolarAngle: Math.PI * .47, minDistance: 12, maxDistance: 260, autoRotate: !matchMedia('(prefers-reduced-motion: reduce)').matches, autoRotateSpeed: .35, screenSpacePanning: false });
  controls.target.set(0, 4, 0);
  scene.add(new THREE.HemisphereLight('#a8e2ff', '#1a2238', 1.5)); const sun = new THREE.DirectionalLight('#ffffff', 1.1); sun.position.set(50, 90, 40); scene.add(sun);
  const core = new THREE.PointLight('#6cf0ff', 60, 90, 1.6); core.position.set(0, 16, 0); scene.add(core);
  const tex = glowTex();
  // ground, polar grid, stars
  const ground = new THREE.Mesh(new THREE.CircleGeometry(240, 96), new THREE.MeshStandardMaterial({ color: '#060d1a', roughness: .95, metalness: .1 })); ground.rotation.x = -Math.PI / 2; ground.position.y = -.6; scene.add(ground);
  const gp = []; for (let r = 50; r <= 230; r += 20) for (let i = 0; i < 128; i++) { const a = i / 128 * Math.PI * 2, b = (i + 1) / 128 * Math.PI * 2; gp.push(Math.cos(a) * r, -.5, Math.sin(a) * r, Math.cos(b) * r, -.5, Math.sin(b) * r); }
  for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; gp.push(Math.cos(a) * 50, -.5, Math.sin(a) * 50, Math.cos(a) * 230, -.5, Math.sin(a) * 230); }
  const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3)); scene.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: '#6cf0ff', transparent: true, opacity: .07 })));
  const sp = []; for (let i = 0; i < 1800; i++) { const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = 700 + Math.random() * 300, s = Math.sqrt(1 - u * u); sp.push(Math.cos(a) * s * r, Math.abs(u) * r * .9 + 20, Math.sin(a) * s * r); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.2, map: tex, color: '#9fc9ff', transparent: true, opacity: .75, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })));
  // water ring around the lake island
  const water = new THREE.Mesh(new THREE.RingGeometry(35.5, 52, 128, 10), new THREE.MeshStandardMaterial({ color: '#0b3550', emissive: '#052236', metalness: .7, roughness: .22, transparent: true, opacity: .92, side: THREE.DoubleSide }));
  water.rotation.x = -Math.PI / 2; water.position.y = .1; scene.add(water); water.userData.base = Float32Array.from(water.geometry.attributes.position.array);
  // terraces
  const terr = {}; [['bronze', 36, 1.5, 0], ['silver', 24, 3, 1.5], ['gold', 12.5, 3, 4.5]].forEach(([z, r, h, y0]) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r + .6, h, 96), new THREE.MeshStandardMaterial({ color: new THREE.Color(ZONE[z].col).multiplyScalar(.22), roughness: .7, metalness: .45, emissive: new THREE.Color(ZONE[z].col).multiplyScalar(.04) }));
    m.position.y = y0 + h / 2; scene.add(m);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r + .05, .12, 8, 160), new THREE.MeshBasicMaterial({ color: ZONE[z].col, transparent: true, opacity: .85 })); rim.rotation.x = Math.PI / 2; rim.position.y = y0 + h + .02; scene.add(rim); terr[z] = { m, rim }; });
  const pickable = [], labels = document.createElement('div'); labels.className = 'dwl';
  W = { renderer, scene, camera, controls, tex, water, core, pickable, labels, src: new Map(), tab: new Map(), drones: new Map(), streams: [], links: [], key: '', t0: performance.now(), last: 0, sync: 0, fly: null, tour: null, hover: null, sel: null, showLabels: true, keys: {}, gl: {} };
  W.game = rpg({ deck: 'data', noun: 'Lakewalker', hue: '#8fd8ff', size: 1.1, reach: 10, scaleRef: 60, scene, camera, controls, get container() { return W.container; },
    sim: () => ({ M: G().M, SC: G().SC, hint: () => window.DataSim.hint && window.DataSim.hint() }), clamp: p => { p.y = Math.max(p.y, 3); return p; },
    inspect: o => select({ kind: o.kind, id: o.id }, true), selected: () => W.sel, focusPos: () => W.sel ? (W.sel.kind === 'src' ? W.sel.pos.clone().setY(W.sel.top) : W.sel.kind === 'tab' ? W.sel.pos.clone().setY(W.sel.pos.y + W.sel.h) : W.sel.g.position.clone()) : null,
    objects: () => [...[...W.src.values()].map(o => ({ key: 'src:' + o.id, name: o.s.name.split(' · ')[0], pos: o.pos.clone().setY(o.top), hot: !!(o.bad || o.warn), o })), ...[...W.tab.values()].map(o => ({ key: 'tab:' + o.id, name: o.id, pos: o.pos.clone().setY(o.pos.y + o.h), hot: o.st !== 'ok', o })), ...[...W.drones.values()].map(d => ({ key: 'agent:' + d.id, name: d.a.name, pos: d.g.position.clone(), hot: false, o: d }))],
    scan: o => { if (o.kind === 'src') { const s = o.s, last = s.last || {}; return { title: s.name, clue: `${s.name.split(' · ')[0]}: ${o.st}${last.missing && last.missing.length ? ', missing ' + last.missing.join(', ') : ''}`, lines: [`status ${o.st}   conformance ${Math.round((s.conf ?? 1) * 1000) / 10}%   quarantined ${s.quarantine || 0}`, `${s.mode} · ${s.fmt} · ${s.rate.toLocaleString('en-US')} rec/min`, ...(last.missing && last.missing.length ? ['✗ mapped fields missing from payloads: ' + last.missing.join(', ')] : []), ...(last.errs || last.errors || []).slice(0, 4).map(e => '✗ ' + (e.msg || e)), ...Object.entries(s.cfg || {}).filter(([, v]) => v != null).map(([k, v]) => `  cfg.${k} = ${Array.isArray(v) ? v.join('/') : v}`)].slice(0, 14) }; }
      if (o.kind === 'tab') { const t = o.t, is = issuesOf(t); return { title: t.id, clue: `${t.id}: ${is.join(', ') || 'healthy'}`, lines: [`${t.zone}   ${big(t.rows)} rows   ${big(t.files)} files${t.small ? ` (${Math.round(t.small * 100)}% small)` : ''}`, `duplicates ${big(t.dupes || 0)}   PII rows ${big(t.pii || 0)}   freshness ${Math.round(t.fresh || 0)} min`, is.length ? '✗ ' + is.join(', ') : '✓ healthy', 'sources: ' + (t.src || []).join(', ')] }; }
      return { title: o.a.name, lines: [o.a.does || '', 'now: ' + (o.a.now || 'watching'), `${o.a.n.prop} proposed · ${o.a.n.applied} applied · ${o.a.n.ok} verified`] }; } });
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let down = null;
  const el = renderer.domElement; el.tabIndex = 0; el.setAttribute('aria-label', 'Data world: drag to orbit, scroll to zoom, click an object to inspect it');
  el.addEventListener('pointermove', e => { const r = el.getBoundingClientRect(); mouse.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); W.mouse = { x: e.clientX - r.left, y: e.clientY - r.top, dirty: true }; });
  el.addEventListener('pointerleave', () => { W.mouse = null; setHover(null); });
  el.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; stopTour(); W.fly = null; });
  el.addEventListener('pointerup', e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return; ray.setFromCamera(mouse, camera); const h = ray.intersectObjects(pickable, false)[0]; select(h ? h.object.userData.ref : null, true); });
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  addEventListener('keydown', e => { if (!W.container || !W.container.isConnected || !W.container.offsetParent || /INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName)) return; const k = e.key.toLowerCase(); if ('wasd'.includes(k) || k.startsWith('arrow')) { W.keys[k] = true; controls.autoRotate = false; stopTour(); e.preventDefault(); } if (k === 'escape') select(null); });
  addEventListener('keyup', e => { W.keys[e.key.toLowerCase()] = false; });
  W.pick = () => { if (!W.mouse || !W.mouse.dirty) return; W.mouse.dirty = false; ray.setFromCamera(mouse, camera); const h = ray.intersectObjects(pickable, false)[0]; setHover(h ? h.object.userData.ref : null); };
}

// ------------------------------------------------------------------ building from the data
function layout(M) {
  const S = W.scene, tex = W.tex;
  [...W.src.values(), ...W.tab.values()].forEach(o => o.g.removeFromParent()); W.streams.forEach(s => { s.line.removeFromParent(); }); W.links.forEach(l => l.line.removeFromParent());
  if (W.pts) W.pts.removeFromParent(); W.src.clear(); W.tab.clear(); W.streams = []; W.links = []; W.pickable.length = 0; W.labels.replaceChildren(); W.gl = {};
  // sources in sectors by group
  const srcs = M.sources, groups = GROUPS.filter(g => srcs.some(s => (s.mount ? 'Mounted' : s.group) === g)), per = groups.map(g => srcs.filter(s => (s.mount ? 'Mounted' : s.group) === g));
  const total = srcs.length + groups.length; let slot = 0;
  groups.forEach((g, gi) => { const list = per[gi], a0 = slot / total * Math.PI * 2; slot += .5;
    list.forEach(s => { const a = slot / total * Math.PI * 2; slot++; const r = 84 + (hash(s.id) - .5) * 10, pos = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r); W.src.set(s.id, mkSource(s, pos)); });
    const a1 = (slot - 1) / total * Math.PI * 2; slot += .5; const am = (a0 + a1) / 2; W.gl[g] = label(`grp`, g, new THREE.Vector3(Math.cos(am) * 112, 3, Math.sin(am) * 112)); });
  // tables on the terraces
  for (const z of ['bronze', 'silver', 'gold']) { const L = M.tables.filter(t => t.zone === z), Z = ZONE[z];
    L.forEach((t, i) => { let a = i / L.length * Math.PI * 2 + (z === 'silver' ? .3 : z === 'gold' ? .9 : 0);
      if (z === 'bronze') { const s = t.src[0] && W.src.get(t.src[0]); if (s) a = Math.atan2(s.pos.z, s.pos.x); }
      W.tab.set(t.id, mkTable(t, new THREE.Vector3(Math.cos(a) * Z.r, Z.y, Math.sin(a) * Z.r), Z)); });
    const la = Math.PI / 2 + { bronze: .5, silver: .28, gold: 0 }[z], lr = Z.r + (z === 'gold' ? 5.5 : 5.5); W.gl[z] = label('zone', Z.label, new THREE.Vector3(Math.cos(la) * lr, Z.y + 1.6, Math.sin(la) * lr)); }
  // spread bronze towers that collide (two sources in one direction)
  const bz = [...W.tab.values()].filter(o => o.t.zone === 'bronze').sort((a, b) => Math.atan2(a.pos.z, a.pos.x) - Math.atan2(b.pos.z, b.pos.x));
  for (let it = 0; it < 30; it++) bz.forEach((o, i) => { const n = bz[(i + 1) % bz.length]; let da = Math.atan2(n.pos.z, n.pos.x) - Math.atan2(o.pos.z, o.pos.x); if (da < 0) da += Math.PI * 2; if (da < .21) { const f = (.21 - da) / 2; rot(o, -f); rot(n, f); } });
  // streams: source → bronze
  const P = [];
  for (const [id, o] of W.src) { const b = W.tab.get(bronzeOf(id)) || [...W.tab.values()].find(x => x.t.zone === 'bronze' && x.t.src.includes(id)); if (!b) continue;
    const a = o.pos.clone().setY(o.top), c = b.pos.clone().setY(b.pos.y + b.h + .4), mid = a.clone().lerp(c, .5).setY(Math.max(a.y, c.y) + 18 + hash(id) * 6), curve = new THREE.QuadraticBezierCurve3(a, mid, c);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(48)), new THREE.LineBasicMaterial({ color: COL.ok, transparent: true, opacity: .16, blending: THREE.AdditiveBlending, depthWrite: false })); S.add(line);
    const n = Math.max(4, Math.min(26, Math.round(4 + Math.log10(o.s.rate + 1) * 6))), st = { id, o, b, curve, line, n, p0: P.length / 3 };
    for (let i = 0; i < n; i++) P.push(0, 0, 0); W.streams.push(st); }
  // lineage: bronze → silver → gold
  for (const t of M.tables) { if (t.zone === 'bronze') continue; const to = W.tab.get(t.id);
    const from = t.zone === 'silver' ? t.src.map(bronzeOf).map(x => W.tab.get(x)).filter(Boolean) : M.tables.filter(s => s.zone === 'silver' && (s.model === t.model || (t.id === 'gold.customer_360' && ['ticket', 'record'].includes(s.model)))).map(s => W.tab.get(s.id)).filter(Boolean);
    for (const f of from) { const a = f.pos.clone().setY(f.pos.y + f.h), c = to.pos.clone().setY(to.pos.y + to.h), mid = a.clone().lerp(c, .5).setY(Math.max(a.y, c.y) + 5), curve = new THREE.QuadraticBezierCurve3(a, mid, c);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(24)), new THREE.LineBasicMaterial({ color: ZONE[t.zone].col, transparent: true, opacity: .14, blending: THREE.AdditiveBlending, depthWrite: false })); S.add(line);
      const l = { from: f, to, curve, line, n: 2, p0: P.length / 3 }; P.push(0, 0, 0, 0, 0, 0); W.links.push(l); } }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); pg.setAttribute('color', new THREE.Float32BufferAttribute(new Array(P.length).fill(1), 3));
  W.pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 1.5, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); S.add(W.pts);
  W.phase = new Float32Array(P.length / 3).map((_, i) => hash('p' + i));
}
function rot(o, da) { const a = Math.atan2(o.pos.z, o.pos.x) + da, r = Math.hypot(o.pos.x, o.pos.z); o.pos.set(Math.cos(a) * r, o.pos.y, Math.sin(a) * r); o.g.position.copy(o.pos); }
const GEO = {
  Social: () => new THREE.IcosahedronGeometry(2.3, 0), Documents: () => new THREE.BoxGeometry(3.2, .7, 4), Media: () => new THREE.TorusGeometry(1.9, .62, 14, 36), Support: () => new THREE.OctahedronGeometry(2.4, 0),
  Business: () => new THREE.CylinderGeometry(1.9, 1.9, 3.2, 28), Web: () => new THREE.DodecahedronGeometry(2.2, 0), Mounted: () => new THREE.TetrahedronGeometry(2.5, 0) };
function mkSource(s, pos) {
  const g = new THREE.Group(); g.position.copy(pos); W.scene.add(g); const grp = s.mount ? 'Mounted' : s.group;
  const isl = new THREE.Mesh(new THREE.CylinderGeometry(5, 3.6, 2.2, 7), new THREE.MeshStandardMaterial({ color: '#2a3c58', roughness: .8, metalness: .3, flatShading: true })); isl.position.y = .4; g.add(isl);
  const top = 5 + Math.log10(s.rate + 1) * 1.6, mat = new THREE.MeshStandardMaterial({ color: COL.ok, emissive: COL.ok, emissiveIntensity: .45, metalness: .35, roughness: .35, flatShading: true });
  const body = new THREE.Group(); body.position.y = top; g.add(body);
  if (grp === 'Documents') for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(GEO.Documents(), mat); m.position.y = i * .9 - .9; m.rotation.y = i * .18; body.add(m); } else body.add(new THREE.Mesh(GEO[grp](), mat));
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.14, .14, top - 1.5, 8), new THREE.MeshBasicMaterial({ color: COL.ok, transparent: true, opacity: .45 })); beam.position.y = 1.5 + (top - 1.5) / 2; g.add(beam);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: W.tex, color: COL.ok, transparent: true, opacity: .55, depthWrite: false, blending: THREE.AdditiveBlending })); halo.scale.setScalar(11); halo.position.y = top; g.add(halo);
  const ring = new THREE.Mesh(new THREE.RingGeometry(5.6, 6.2, 48), new THREE.MeshBasicMaterial({ color: COL.bad, transparent: true, opacity: 0, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = -.45; g.add(ring);
  const hit = new THREE.Mesh(new THREE.SphereGeometry(4.2, 10, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = top; g.add(hit);
  const ref = { kind: 'src', id: s.id }; hit.userData.ref = ref; W.pickable.push(hit);
  const o = { kind: 'src', id: s.id, s, g, pos, top, body, mat, beam, halo, ring, lab: label('src', s.name.split(' · ')[0], pos.clone().setY(top + 4.2)), st: 'ok' };
  return o; }
function mkTable(t, pos, Z) {
  const g = new THREE.Group(); g.position.copy(pos); W.scene.add(g); const w = t.zone === 'gold' ? 2.6 : t.zone === 'silver' ? 2.4 : 1.9;
  const h = hOf(t), mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(Z.col).multiplyScalar(.55), emissive: Z.col, emissiveIntensity: .12, metalness: .6, roughness: .3, transparent: true, opacity: .93 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, 1, w), mat); body.scale.y = h; body.position.y = h / 2; g.add(body);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 1, w)), new THREE.LineBasicMaterial({ color: Z.col, transparent: true, opacity: .55 })); edges.scale.y = h; edges.position.y = h / 2; g.add(edges);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(w + .25, .22, w + .25), new THREE.MeshBasicMaterial({ color: COL.ok })); cap.position.y = h + .11; g.add(cap);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: W.tex, color: COL.bad, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })); halo.scale.setScalar(8); halo.position.y = h + 1; g.add(halo);
  body.userData.ref = { kind: 'tab', id: t.id }; W.pickable.push(body);
  return { kind: 'tab', id: t.id, t, g, pos, h, body, edges, cap, halo, w, lab: label('tab', t.id.split('.')[1], pos.clone().setY(pos.y + h + 2.2)), st: 'ok' }; }
const hOf = t => Math.max(1.2, Math.min(11, 1 + 1.35 * Math.log10(Math.max(1, t.rows) / 1e5)));
function label(cls, text, pos) { const d = document.createElement('div'); d.className = 'dwlab ' + cls; d.textContent = text; W.labels.append(d); return { el: d, pos, cls, on: true }; }

// ------------------------------------------------------------------ live sync from DataSim
function syncData() {
  const M = G().M, key = M.sources.map(s => s.id).join() + '|' + M.tables.map(t => t.id).join(); if (key !== W.key) { W.key = key; layout(M); syncDrones(true); }
  const sev = new Set();
  for (const s of M.sources) { const o = W.src.get(s.id); if (!o) continue; o.s = s; const st = stOf(s), c = COL[st]; o.st = st;
    o.mat.color.set(c); o.mat.emissive.set(c); o.beam.material.color.set(c); o.halo.material.color.set(c); o.bad = st === 'failing' || st === 'quota'; o.warn = !o.bad && st !== 'ok' && st !== 'paused'; if (o.bad || o.warn) sev.add(s.id); }
  for (const t of M.tables) { const o = W.tab.get(t.id); if (!o) continue; o.t = t; o.st = tabSt(t); o.cap.material.color.set(COL[o.st]); o.halo.material.color.set(COL[o.st]); o.hT = hOf(t); }
  for (const st of W.streams) st.line.material.color.set(COL[st.o.st]);
  W.hot = sev; syncDrones(); if (W.sel) card(); hud();
}
function syncDrones(rebuild) {
  const A = G().A && G().A.loops; if (!A) return;
  if (rebuild) { for (const d of W.drones.values()) { d.g.removeFromParent(); d.trail.removeFromParent(); } W.drones.clear(); }
  A.agents.forEach((a, i) => { let d = W.drones.get(a.id);
    if (!d) { const g = new THREE.Group(), m = new THREE.Mesh(new THREE.OctahedronGeometry(.9, 0), new THREE.MeshStandardMaterial({ color: a.col, emissive: a.col, emissiveIntensity: .9, flatShading: true }));
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: W.tex, color: a.col, transparent: true, opacity: .7, depthWrite: false, blending: THREE.AdditiveBlending })); halo.scale.setScalar(5); g.add(m, halo);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(.06, .5, 1, 10, 1, true), new THREE.MeshBasicMaterial({ color: a.col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); g.add(beam);
      const tr = new Float32Array(40 * 3), trail = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(tr, 3)), new THREE.LineBasicMaterial({ color: a.col, transparent: true, opacity: .35, blending: THREE.AdditiveBlending, depthWrite: false }));
      const ph = i / A.agents.length * Math.PI * 2; g.position.set(Math.cos(ph) * 60, 22, Math.sin(ph) * 60); tr.fill(0).forEach((_, k) => { tr[k] = [g.position.x, g.position.y, g.position.z][k % 3]; });
      W.scene.add(g, trail); m.userData.ref = { kind: 'agent', id: a.id }; W.pickable.push(m); d = { id: a.id, a, g, m, beam, trail, ph, lab: label('agent', a.name, g.position) }; d.lab.pos = g.position; W.drones.set(a.id, d); }
    d.a = a; const tc = Object.entries(A.orch.touched || {}).filter(([, v]) => v.a === a.name && G().M.t - v.t < 12).sort((x, y) => y[1].t - x[1].t)[0];
    d.target = tc ? (W.src.get(tc[0]) || W.tab.get(tc[0]) || W.tab.get(bronzeOf(tc[0])) || null) : null; d.tname = tc ? tc[0] : null; });
}

// ------------------------------------------------------------------ frame
function frame() {
  if (!W.container || !W.container.isConnected) { W.raf = 0; return; }
  W.raf = requestAnimationFrame(frame); if (!W.container.offsetParent) return;
  const now = performance.now(), dt = Math.min(.05, (now - W.last) / 1000 || .016), t = (now - W.t0) / 1000; W.last = now;
  if (now - W.sync > 450) { W.sync = now; try { syncData(); } catch (e) { console.error(e); } }
  const M = G().M, run = M.running ? 1 : .25;
  // water
  const pa = W.water.geometry.attributes.position, b = W.water.userData.base; for (let i = 0; i < pa.count; i++) { const x = b[i * 3], y = b[i * 3 + 1]; pa.array[i * 3 + 2] = Math.sin(x * .22 + t * 1.3) * .22 + Math.cos(y * .19 + t * 1.1) * .2; } pa.needsUpdate = true;
  // sources
  for (const o of W.src.values()) { o.body.rotation.y += dt * (o.st === 'paused' ? .05 : .45); o.body.position.y = o.top + Math.sin(t * 1.1 + hash(o.id) * 6) * .35;
    const pulse = o.bad ? .5 + .5 * Math.sin(t * 6) : o.warn ? .5 + .5 * Math.sin(t * 3) : 0; o.halo.material.opacity = .38 + pulse * .45; o.halo.scale.setScalar(10 + pulse * 5); o.ring.material.opacity = o.bad ? .25 + .5 * pulse : o.warn ? .15 * pulse : 0;
    o.mat.emissiveIntensity = (W.hover && W.hover.id === o.id) || (W.sel && W.sel.id === o.id) ? 1.1 : .45; }
  for (const o of W.tab.values()) { if (o.hT != null && Math.abs(o.hT - o.h) > .01) { o.h += (o.hT - o.h) * Math.min(1, dt * 2); o.body.scale.y = o.edges.scale.y = o.h; o.body.position.y = o.edges.position.y = o.h / 2; o.cap.position.y = o.h + .11; o.halo.position.y = o.h + 1; o.lab.pos.y = o.pos.y + o.h + 2.2; }
    const p = o.st === 'bad' ? .5 + .5 * Math.sin(t * 5) : o.st === 'warn' ? .5 + .5 * Math.sin(t * 2.5) : 0; o.halo.material.opacity = o.st === 'ok' ? 0 : .25 + .5 * p; o.body.material.emissiveIntensity = (W.hover && W.hover.id === o.id) || (W.sel && W.sel.id === o.id) ? .7 : .12 + p * .2; }
  // particles
  const P = W.pts.geometry.attributes.position, C = W.pts.geometry.attributes.color, v = new THREE.Vector3(), cOk = new THREE.Color(COL.ok), cBad = new THREE.Color(COL.bad), cq = new THREE.Color();
  for (const st of W.streams) { const s = st.o.s, sp = (.06 + .05 * Math.log10(s.rate + 1)) * run, bad = 1 - (s.conf ?? 1);
    for (let i = 0; i < st.n; i++) { const k = st.p0 + i; if (!s.paused && !s.blocked) W.phase[k] = (W.phase[k] + dt * sp) % 1; st.curve.getPoint(W.phase[k], v); if (s.paused || s.blocked) v.set(0, -50, 0);
      P.setXYZ(k, v.x, v.y, v.z); const isBad = hash(st.id + i + Math.floor(t * .5 + i)) < bad; cq.copy(isBad ? cBad : cOk); C.setXYZ(k, cq.r, cq.g, cq.b); } }
  for (const l of W.links) { const cz = new THREE.Color(ZONE[l.to.t.zone].col); for (let i = 0; i < l.n; i++) { const k = l.p0 + i; W.phase[k] = (W.phase[k] + dt * .07 * run) % 1; l.curve.getPoint(W.phase[k], v); P.setXYZ(k, v.x, v.y, v.z); C.setXYZ(k, cz.r, cz.g, cz.b); } }
  P.needsUpdate = C.needsUpdate = true;
  // drones
  for (const d of W.drones.values()) { let goal;
    if (d.target) { const tp = d.target.kind === 'src' ? d.target.pos.clone().setY(d.target.top + 7) : d.target.pos.clone().setY(d.target.pos.y + d.target.h + 6); goal = tp.add(new THREE.Vector3(Math.cos(t * 1.6 + d.ph) * 2.2, Math.sin(t * 2 + d.ph) * .6, Math.sin(t * 1.6 + d.ph) * 2.2)); }
    else { const a = d.ph + t * .09, r = 58 + Math.sin(t * .3 + d.ph * 3) * 10; goal = new THREE.Vector3(Math.cos(a) * r, 21 + Math.sin(t * .7 + d.ph) * 4, Math.sin(a) * r); }
    d.g.position.lerp(goal, Math.min(1, dt * (d.target ? 1.4 : .6))); d.m.rotation.y += dt * 2; d.m.rotation.x += dt * .7;
    const bh = d.target ? Math.max(0, d.g.position.y - (d.target.kind === 'src' ? d.target.top : d.target.pos.y + d.target.h)) : 0; d.beam.material.opacity = d.target ? .18 + .12 * Math.sin(t * 7) : 0; d.beam.scale.y = Math.max(.01, bh); d.beam.position.y = -bh / 2;
    const tr = d.trail.geometry.attributes.position; tr.array.copyWithin(3, 0, tr.array.length - 3); tr.setXYZ(0, d.g.position.x, d.g.position.y, d.g.position.z); tr.needsUpdate = true; }
  // camera: keys, fly-to, tour
  const c = W.controls, cam = W.camera; if (Object.values(W.keys).some(Boolean)) { const f = new THREE.Vector3(); cam.getWorldDirection(f); f.y = 0; f.normalize(); const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)), m = new THREE.Vector3(), s = dt * 45;
    if (W.keys.w || W.keys.arrowup) m.add(f); if (W.keys.s || W.keys.arrowdown) m.sub(f); if (W.keys.d || W.keys.arrowright) m.add(r); if (W.keys.a || W.keys.arrowleft) m.sub(r); m.multiplyScalar(s); cam.position.add(m); c.target.add(m);
    if (W.keys.q) c.rotateLeft?.(dt); if (W.keys.e) c.rotateLeft?.(-dt); }
  if (W.tour) tourStep(now);
  if (W.fly) { const f = W.fly, k = Math.min(1, (now - f.t0) / f.dur), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; cam.position.lerpVectors(f.p0, f.p1, e); c.target.lerpVectors(f.q0, f.q1, e); if (k >= 1) W.fly = null; }
  c.update(); if (W.game) W.game.frame(dt); W.pick(); W.renderer.render(W.scene, cam); placeLabels();
}
function placeLabels() {
  const w = W.container.clientWidth, h = W.container.clientHeight, v = new THREE.Vector3(), cam = W.camera, dist = cam.position.distanceTo(W.controls.target);
  const show = (L, on, o = {}) => { if (!L) return; if (!on) { if (L.on) { L.el.style.opacity = 0; L.on = false; } return; } v.copy(L.pos).project(cam); if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) { if (L.on) { L.el.style.opacity = 0; L.on = false; } return; }
    const x = (v.x * .5 + .5) * w, y = (-v.y * .5 + .5) * h, d = cam.position.distanceTo(L.pos), op = o.op != null ? o.op : Math.max(0, Math.min(1, 1.6 - d / (o.far || 150)));
    L.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`; L.el.style.opacity = op.toFixed(2); L.el.classList.toggle('hot', !!o.hot); L.on = true; };
  for (const [g, L] of Object.entries(W.gl)) show(L, W.showLabels, { far: 400 });
  for (const o of W.src.values()) show(o.lab, W.showLabels || o.bad || o.warn || W.hover === o || W.sel === o, { far: 170, hot: o.bad || o.warn, op: W.hover === o || W.sel === o ? 1 : undefined });
  for (const o of W.tab.values()) show(o.lab, (W.showLabels && dist < 70) || o.st !== 'ok' || W.hover === o || W.sel === o, { far: 95, hot: o.st !== 'ok', op: W.hover === o || W.sel === o ? 1 : undefined });
  for (const d of W.drones.values()) show(d.lab, W.hover === d || W.sel === d || (W.showLabels && d.target), { far: 160, op: W.hover === d || W.sel === d ? 1 : undefined });
}

// ------------------------------------------------------------------ interaction
const objOf = ref => !ref ? null : ref.kind === 'src' ? W.src.get(ref.id) : ref.kind === 'tab' ? W.tab.get(ref.id) : W.drones.get(ref.id);
function setHover(ref) { const o = objOf(ref); if (o === W.hover) return; W.hover = o; W.renderer.domElement.style.cursor = o ? 'pointer' : ''; tip(); }
function tip() { const T = W.tipEl, o = W.hover; if (!o || !W.mouse) { T.hidden = true; return; } T.hidden = false;
  T.innerHTML = o.kind === 'src' ? `<b>${esc(o.s.name)}</b><span>${esc(o.st)} · ${o.s.rate.toLocaleString('en-US')} rec/min · ${Math.round((o.s.conf ?? 1) * 100)}% conform</span>` : o.kind === 'tab' ? `<b>${esc(o.t.id)}</b><span>${big(o.t.rows)} rows${issuesOf(o.t).length ? ' · ' + issuesOf(o.t).join(', ') : ' · healthy'}</span>` : `<b>${esc(o.a.name)}</b><span>${esc(o.a.mode)}${o.tname ? ' · working on ' + esc(o.tname) : ' · patrolling'}</span>`;
  T.style.transform = `translate(${W.mouse.x + 14}px,${W.mouse.y + 12}px)`; }
function flyTo(o, far) { const c = W.controls, cam = W.camera; const p = o.kind === 'src' ? o.pos.clone().setY(o.top) : o.kind === 'tab' ? o.pos.clone().setY(o.pos.y + o.h / 2) : o.g.position.clone();
  const dir = cam.position.clone().sub(c.target).setY(0).normalize(); if (!isFinite(dir.x) || dir.lengthSq() < .1) dir.set(0, 0, 1); const d = far || (o.kind === 'src' ? 38 : o.kind === 'tab' ? 30 : 24);
  W.fly = { t0: performance.now(), dur: 1100, p0: cam.position.clone(), q0: c.target.clone(), q1: p, p1: p.clone().add(dir.multiplyScalar(d)).setY(p.y + d * .75) }; c.autoRotate = false; }
function select(ref, fly) { const o = ref && ref.kind ? objOf(ref) : ref; W.sel = o || null; if (o && fly) flyTo(o); card(); }
function card() { const C = W.cardEl, o = W.sel; if (!o) { C.hidden = true; return; } C.hidden = false; const M = G().M; let h = '';
  const touched = Object.entries((G().A && G().A.loops.orch.touched) || {}).filter(([k]) => k === o.id || (o.kind === 'tab' && k === (o.t.src || [])[0])).map(([, v]) => `${esc(v.a)} ${M.t - v.t} min ago`);
  if (o.kind === 'src') { const s = o.s, cf = s.cfg || {}, miss = s.last && s.last.missing || [];
    h = `<div class="dwch"><i style="background:${COL[o.st]}"></i><div><b>${esc(s.name)}</b><span>${esc(s.mount ? 'Mounted' : s.group)} · ${esc(s.mode)} · ${esc(s.fmt)}</span></div></div>
      <dl><dt>Status</dt><dd class="st-${o.st}">${esc(o.st)}</dd><dt>Rate</dt><dd>${s.rate.toLocaleString('en-US')} records/min</dd><dt>Conformance</dt><dd>${Math.round((s.conf ?? 1) * 1000) / 10}%</dd><dt>Quarantined</dt><dd>${big(s.quarantine || 0)}</dd><dt>Model</dt><dd>${esc(s.model)}</dd><dt>Auth</dt><dd>${esc(s.auth || '—')}</dd>
      ${miss.length ? `<dt>Missing fields</dt><dd class="st-drift">${miss.map(esc).join(', ')}</dd>` : ''}<dt>Config</dt><dd>${esc(Object.entries(cf).filter(([, v]) => v != null && v !== false && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('/') : v}`).join(' · '))}</dd>
      <dt>Lands in</dt><dd><button type="button" class="lnk" data-wsel="tab:${esc(bronzeOf(s.id))}">${esc(bronzeOf(s.id))}</button></dd>${touched.length ? `<dt>Agents</dt><dd>${touched.join(' · ')}</dd>` : ''}</dl>
      <div class="dwca"><button type="button" class="sm" data-act="src:pause:${esc(s.id)}">${s.paused ? 'Resume' : 'Pause'}</button><button type="button" class="sm" data-act="src:replay:${esc(s.id)}">Replay quarantine</button><button type="button" class="sm" data-ui="go:src">Open in Sources</button><button type="button" class="sm" data-ui="go:fmt">Auto-config</button></div>`; }
  else if (o.kind === 'tab') { const t = o.t, is = issuesOf(t), ups = t.zone === 'bronze' ? t.src.map(id => `<button type="button" class="lnk" data-wsel="src:${esc(id)}">${esc(id)}</button>`) : [...W.links.filter(l => l.to === o).map(l => `<button type="button" class="lnk" data-wsel="tab:${esc(l.from.id)}">${esc(l.from.id)}</button>`)];
    const downs = W.links.filter(l => l.from === o).map(l => `<button type="button" class="lnk" data-wsel="tab:${esc(l.to.id)}">${esc(l.to.id)}</button>`);
    h = `<div class="dwch"><i style="background:${COL[o.st]}"></i><div><b>${esc(t.id)}</b><span>${esc(t.zone)}${t.desc ? ' · ' + esc(t.desc) : t.model ? ' · ' + esc(t.model) : ''}</span></div></div>
      <dl><dt>Rows</dt><dd>${big(t.rows)}</dd><dt>Size</dt><dd>${t.gb >= 1000 ? (t.gb / 1000).toFixed(1) + ' TB' : t.gb.toFixed(1) + ' GB'} · ${big(t.files)} files${t.small ? ` · ${Math.round(t.small * 100)}% small` : ''}</dd><dt>Health</dt><dd class="st-${o.st}">${is.length ? is.map(esc).join(', ') : 'healthy'}</dd>
      ${t.dupes ? `<dt>Duplicates</dt><dd>${big(t.dupes)}</dd>` : ''}${t.pii ? `<dt>PII rows</dt><dd class="st-bad">${big(t.pii)}</dd>` : ''}<dt>Upstream</dt><dd>${ups.join(' ') || '—'}</dd><dt>Downstream</dt><dd>${downs.join(' ') || '—'}</dd>${touched.length ? `<dt>Agents</dt><dd>${touched.join(' · ')}</dd>` : ''}</dl>
      <div class="dwca"><button type="button" class="sm" data-act="lake:compact:${esc(t.id)}">Compact</button><button type="button" class="sm" data-act="lake:dedupe:${esc(t.id)}">Dedupe</button><button type="button" class="sm" data-act="lake:purge:${esc(t.id)}">Purge PII</button><button type="button" class="sm" data-act="lake:rebuild:${esc(t.id)}">Rebuild</button><button type="button" class="sm" data-ui="go:lake">Open in Lake</button></div>`; }
  else { const a = o.a; h = `<div class="dwch"><i style="background:${a.col}"></i><div><b>${esc(a.name)}</b><span>agent loop · ${esc(a.mode)}</span></div></div><p>${esc(a.does || '')}</p><dl><dt>Now</dt><dd>${esc(a.now || 'watching')}</dd><dt>Target</dt><dd>${o.tname ? `<button type="button" class="lnk" data-wsel="${W.src.has(o.tname) ? 'src' : 'tab'}:${esc(o.tname)}">${esc(o.tname)}</button>` : 'patrolling'}</dd><dt>Record</dt><dd>${a.n.prop} proposed · ${a.n.applied} applied · ${a.n.ok} verified</dd></dl><div class="dwca"><button type="button" class="sm" data-ui="go:agents">Open in Agents</button></div>`; }
  h = `<button type="button" class="dwx" data-wui="close" aria-label="Close">×</button>` + h; if (C.dataset.h !== h) { C.innerHTML = h; C.dataset.h = h; } }
function hud() { const M = G().M, S = G().SC, sc = M.scen && S[M.scen], bad = [...W.src.values()].filter(o => o.bad || o.warn).length + [...W.tab.values()].filter(o => o.st !== 'ok').length;
  const h = sc && !M.resolved ? `<b class="tr">PAGE · ${esc(sc.name)}</b> ${bad} object${bad === 1 ? '' : 's'} glowing` : `${M.sources.length} sources · ${M.tables.length} tables · ${bad ? bad + ' need attention' : 'all healthy'}`; if (W.stEl.dataset.h !== h) { W.stEl.innerHTML = h; W.stEl.dataset.h = h; } }
// guided tour
const TOUR = [['Sources', 'Fifteen sources on islands, grouped by platform family. Shape is the kind (social, documents, media, support, business, web); colour is health.', () => ({ p: new THREE.Vector3(60, 38, 120), q: new THREE.Vector3(55, 6, 40) })],
  ['Streams', 'Each source streams records to its bronze table. Cyan particles conform to the contract, red ones fail it and go to quarantine.', () => { const s = [...W.src.values()].sort((a, b) => b.s.rate - a.s.rate)[0]; return { p: s.pos.clone().multiplyScalar(.55).setY(34), q: s.pos.clone().multiplyScalar(.3).setY(10) }; }],
  ['Bronze', 'Bronze keeps raw records per source. Tower height follows row count; the cap turns amber or red for small files, duplicates, staleness or PII.', () => ({ p: new THREE.Vector3(0, 30, 58), q: new THREE.Vector3(0, 2, 24) })],
  ['Silver and gold', 'Lineage arcs climb the terraces: silver unifies each record kind across platforms, gold builds the business tables.', () => ({ p: new THREE.Vector3(-26, 32, 30), q: new THREE.Vector3(0, 7, 0) })],
  ['Agents', 'The eight agent loops fly as drones. When one changes something, it flies there and holds a beam over it while the change is verified.', () => ({ p: new THREE.Vector3(0, 95, 95), q: new THREE.Vector3(0, 10, 0) })]];
function startTour() { W.tour = { i: -1, next: 0 }; W.controls.autoRotate = false; }
function stopTour() { if (!W.tour) return; W.tour = null; W.tourEl.hidden = true; }
function tourStep(now) { const T = W.tour; if (now < T.next) return; T.i++; if (T.i >= TOUR.length) { stopTour(); return; } const [n, txt, f] = TOUR[T.i], w = f();
  W.fly = { t0: now, dur: 2200, p0: W.camera.position.clone(), q0: W.controls.target.clone(), p1: w.p, q1: w.q }; T.next = now + 6500; W.tourEl.hidden = false; W.tourEl.innerHTML = `<b>${T.i + 1}/${TOUR.length} · ${esc(n)}</b> ${esc(txt)} <button type="button" class="sm" data-wui="tourstop">End tour</button>`; }
function overview() { stopTour(); W.fly = { t0: performance.now(), dur: 1200, p0: W.camera.position.clone(), q0: W.controls.target.clone(), p1: new THREE.Vector3(0, 64, 100), q1: new THREE.Vector3(0, 4, 0) }; }

const G = () => ({ M: window.DataSim.M, SC: window.DataSim.SC, A: window.DataAgents });
export function mount(container) {
  if (!W) build();
  W.container = container; container.replaceChildren();
  const ui = document.createElement('div'); ui.className = 'dwui';
  ui.innerHTML = `<div class="dwhud"><div class="dwt"><b>Data world</b><span class="dwst"></span></div><div class="dwb"><button type="button" class="sm" data-wui="overview">Overview</button><button type="button" class="sm" data-wui="tour">Tour</button><button type="button" class="sm mtog" data-wui="labels" aria-pressed="true"><i></i>Labels</button><input type="search" class="dwq" list="dwlist" placeholder="Find a source or table" aria-label="Find a source or table"><datalist id="dwlist"></datalist></div><p class="dwh">Drag to orbit · scroll or pinch to zoom · W A S D to fly your ship · E inspect · F scan · click anything to inspect</p></div>
    <div class="dwtour" hidden></div><aside class="dwcard" hidden></aside><div class="dwtip" hidden></div>
    <div class="dwleg"><span><i style="background:${COL.ok}"></i>healthy</span><span><i style="background:${COL.warn}"></i>degraded</span><span><i style="background:${COL.bad}"></i>failing</span><span><i style="background:${COL.paused}"></i>paused</span><span class="dwlp"><i class="p" style="background:${COL.ok}"></i>conforming record <i class="p" style="background:${COL.bad}"></i>failing record</span></div>`;
  container.append(W.renderer.domElement, W.labels, ui);
  W.cardEl = ui.querySelector('.dwcard'); W.tipEl = ui.querySelector('.dwtip'); W.stEl = ui.querySelector('.dwst'); W.tourEl = ui.querySelector('.dwtour');
  const q = ui.querySelector('.dwq'), dl = ui.querySelector('#dwlist'); dl.innerHTML = [...G().M.sources.map(s => s.name), ...G().M.tables.map(t => t.id)].map(n => `<option value="${esc(n)}">`).join('');
  q.addEventListener('change', () => { const v = q.value.trim().toLowerCase(), s = G().M.sources.find(x => x.name.toLowerCase() === v || x.id === v), t = G().M.tables.find(x => x.id.toLowerCase() === v); if (s) select({ kind: 'src', id: s.id }, true); else if (t) select({ kind: 'tab', id: t.id }, true); q.blur(); });
  ui.addEventListener('click', e => { const b = e.target.closest('[data-wui],[data-wsel]'); if (!b) return; e.stopPropagation();
    if (b.dataset.wsel) { const [k, ...id] = b.dataset.wsel.split(':'); return select({ kind: k, id: id.join(':') }, true); }
    const a = b.dataset.wui; if (a === 'close') select(null); if (a === 'overview') overview(); if (a === 'tour') startTour(); if (a === 'tourstop') stopTour(); if (a === 'labels') { W.showLabels = !W.showLabels; b.setAttribute('aria-pressed', W.showLabels); } });
  const rs = () => { const w = container.clientWidth, h = container.clientHeight; if (!w || !h) return; W.renderer.setSize(w, h, false); W.renderer.domElement.style.width = w + 'px'; W.renderer.domElement.style.height = h + 'px'; W.camera.aspect = w / h; W.camera.updateProjectionMatrix(); };
  if (W.ro) W.ro.disconnect(); W.ro = new ResizeObserver(rs); W.ro.observe(container); rs();
  if (W.game) W.game.mount(ui); W.key = ''; W.sync = 0; W.last = performance.now(); if (W.sel) card(); if (!W.raf) W.raf = requestAnimationFrame(frame);
}
export const api = { select: (kind, id) => W && select({ kind, id }, true), overview: () => W && overview(), get state() { return W && { src: W.src.size, tab: W.tab.size, drones: W.drones.size, sel: W.sel && W.sel.id, hover: W.hover && W.hover.id, cam: W.camera.position.toArray().map(v => +v.toFixed(1)) }; } };
window.DataWorld = { mount, ...api };
