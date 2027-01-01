/* Area XVI · NET deck: the anycast edge on a spinning globe (three.js), for the Overview and Edge & BGP tabs.
 * The tabs re-render their HTML often, so one persistent globe (canvas, labels, tooltip, card) is moved into
 * whichever .nglobe placeholder is on screen; the SVG map inside the placeholder stays as the fallback.
 * Drawn live from NetSim.M: a dotted Earth, POPs as light pillars sized by load and coloured by state, client
 * regions, anycast catchment arcs (width = share, red when clients land far from home) with requests travelling
 * along them, POP → origin links, origins, and attack traffic in red. Drag to turn it, scroll to zoom; it keeps
 * spinning when left alone. Click a POP for its numbers and Drain / Withdraw. export attach(host)
 */
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';

const R = 10, ORIG = { 'us-east': [37.5, -78], 'us-west': [45.6, -121], 'eu-west': [53.3, -6.3] }, CLIENT = { na: [40, -95], eu: [50, 10], ap: [25, 118] };
const PREF = { na: ['us-east', 'us-west'], eu: ['eu-west'], ap: ['us-west'] };
// coarse land mask: per latitude band (centre), longitude spans
const LAND = { 82.5: [[-70, -20], [-90, -65]], 77.5: [[-120, -70], [-72, -18], [10, 25], [55, 105]], 72.5: [[-165, -150], [-125, -75], [-55, -20], [18, 30], [60, 180]],
  67.5: [[-165, -140], [-140, -60], [-52, -30], [-22, -14], [12, 30], [30, 180]], 62.5: [[-165, -140], [-140, -65], [-50, -42], [5, 30], [22, 180]], 57.5: [[-160, -135], [-130, -95], [-78, -60], [-7, -2], [6, 18], [25, 160]],
  52.5: [[-128, -56], [-10, 2], [0, 140], [155, 162]], 47.5: [[-125, -53], [-5, 143]], 42.5: [[-124, -70], [-9, 28], [41, 132], [140, 145]], 37.5: [[-123, -76], [-9, -1], [12, 27], [26, 122], [126, 129], [132, 141]],
  32.5: [[-118, -80], [-9, 32], [35, 122], [130, 134]], 27.5: [[-113, -81], [-15, 34], [36, 56], [56, 120]], 22.5: [[-106, -97], [-84, -75], [-16, 37], [39, 59], [68, 90], [92, 120]], 17.5: [[-100, -88], [-16, 40], [42, 54], [73, 84], [95, 110]],
  12.5: [[-88, -83], [-17, 44], [75, 80], [98, 109], [120, 125]], 7.5: [[-80, -60], [-13, 48], [80, 82], [98, 103], [122, 126]], 2.5: [[-80, -50], [9, 42], [95, 118]], '-2.5': [[-80, -38], [10, 41], [100, 140], [132, 150]],
  '-7.5': [[-79, -35], [12, 40], [105, 115], [140, 150]], '-12.5': [[-77, -38], [13, 41], [43, 50], [130, 142]], '-17.5': [[-71, -39], [12, 38], [44, 50], [122, 146]], '-22.5': [[-70, -41], [14, 35], [43, 48], [114, 150]],
  '-27.5': [[-71, -48], [15, 32], [114, 153]], '-32.5': [[-72, -52], [18, 28], [116, 152]], '-37.5': [[-73, -57], [140, 150], [174, 178]], '-42.5': [[-74, -63], [145, 148], [170, 174]], '-47.5': [[-75, -66], [167, 170]], '-52.5': [[-74, -68]],
  '-67.5': [[-70, -55], [40, 160]], '-72.5': [[-180, 180]], '-77.5': [[-180, 180]], '-82.5': [[-180, 180]] };
const v3 = (lat, lon, r = R) => { const a = lat * Math.PI / 180, b = -lon * Math.PI / 180; return new THREE.Vector3(Math.cos(a) * Math.cos(b) * r, Math.sin(a) * r, Math.cos(a) * Math.sin(b) * r); };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const M = () => window.NetSim.M;
let G = null;

function glowTex() { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.3, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); }
function build() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 2, .1, 500); camera.position.set(0, 10, 44);
  const controls = new OrbitControls(camera, renderer.domElement); Object.assign(controls, { enableDamping: true, dampingFactor: .08, enablePan: false, minDistance: 16, maxDistance: 60, autoRotate: !matchMedia('(prefers-reduced-motion: reduce)').matches, autoRotateSpeed: .9, rotateSpeed: .6 });
  controls.addEventListener('start', () => { controls.autoRotate = false; clearTimeout(G && G.spinT); }); controls.addEventListener('end', () => { clearTimeout(G.spinT); G.spinT = setTimeout(() => { controls.autoRotate = !matchMedia('(prefers-reduced-motion: reduce)').matches; }, 4000); });
  const tex = glowTex(), earth = new THREE.Group(); scene.add(earth);
  earth.add(new THREE.Mesh(new THREE.SphereGeometry(R * .995, 64, 48), new THREE.MeshBasicMaterial({ color: '#06142a' })));
  const atm = new THREE.Mesh(new THREE.SphereGeometry(R * 1.07, 64, 48), new THREE.ShaderMaterial({ transparent: true, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec3 n; void main(){ n = normalize(normalMatrix*normal); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec3 n; void main(){ float i = pow(max(0., .6 - dot(n, vec3(0,0,1.))), 4.); gl_FragColor = vec4(.3,.7,1.,1.)*i*2.2; }' })); scene.add(atm);
  const dots = []; for (const [lat, spans] of Object.entries(LAND)) for (let la = +lat - 2.5 + .45; la < +lat + 2.5; la += .9) for (const [a, b] of spans) for (let lo = a; lo <= b; lo += .9 / Math.max(.25, Math.cos(la * Math.PI / 180))) { const p = v3(la + (Math.random() - .5) * .5, lo, R * 1.002); dots.push(p.x, p.y, p.z); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3)); earth.add(new THREE.Points(dg, new THREE.PointsMaterial({ size: .11, color: '#5cc4ff', transparent: true, opacity: .8 })));
  const gr = []; for (let lat = -60; lat <= 60; lat += 30) for (let lo = -180; lo < 180; lo += 4) { const p = v3(lat, lo, R * 1.001), q = v3(lat, lo + 4, R * 1.001); gr.push(p.x, p.y, p.z, q.x, q.y, q.z); } for (let lo = -180; lo < 180; lo += 30) for (let la = -80; la < 80; la += 4) { const p = v3(la, lo, R * 1.001), q = v3(la + 4, lo, R * 1.001); gr.push(p.x, p.y, p.z, q.x, q.y, q.z); }
  const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gr, 3)); earth.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: '#6cf0ff', transparent: true, opacity: .07 })));
  // live layer, rebuilt when the topology changes
  const live = new THREE.Group(); earth.add(live);
  const PN = 500, pp = new Float32Array(PN * 3).fill(0), pc = new Float32Array(PN * 3), pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pp, 3)); pg.setAttribute('color', new THREE.BufferAttribute(pc, 3));
  const pk = new THREE.Points(pg, new THREE.PointsMaterial({ size: .32, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); pk.frustumCulled = false; earth.add(pk);
  const wrap = document.createElement('div'); wrap.className = 'ngw'; wrap.innerHTML = '<div class="ngl"></div><div class="ngtip" hidden></div><div class="ngcard" hidden></div><div class="nghelp">Drag to turn · scroll to zoom · click a POP</div>';
  wrap.prepend(renderer.domElement);
  G = { renderer, scene, camera, controls, earth, live, pk, pkt: Array.from({ length: PN }, () => ({ on: false })), tex, wrap, labels: wrap.querySelector('.ngl'), tip: wrap.querySelector('.ngtip'), cardEl: wrap.querySelector('.ngcard'), pops: new Map(), arcs: [], key: '', sync: 0, spawn: 0, sel: null, t0: performance.now(), last: performance.now(), hits: [] };
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
  const hitAt = e => { const r = renderer.domElement.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, camera); const h = ray.intersectObjects(G.hits, false)[0]; return h ? h.object.userData.pop : null; };
  renderer.domElement.addEventListener('pointermove', e => { const id = hitAt(e), r = wrap.getBoundingClientRect(); G.hover = id; renderer.domElement.style.cursor = id ? 'pointer' : ''; if (!id) { G.tip.hidden = true; return; } const P = M().pops.find(x => x.id === id); G.tip.hidden = false; G.tip.innerHTML = `<b>${esc(P.id.toUpperCase())} · ${esc(P.city)}</b><span>${Math.round(P.load).toLocaleString('en-US')} req/s · ${Math.round(P.util * 100)}%${P.announce ? '' : ' · withdrawn'}${P.drained ? ' · drained' : ''}</span>`; G.tip.style.transform = `translate(${e.clientX - r.left + 12}px,${e.clientY - r.top + 12}px)`; });
  renderer.domElement.addEventListener('pointerleave', () => { G.hover = null; G.tip.hidden = true; });
  renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return; G.sel = hitAt(e); card(); });
  wrap.addEventListener('click', e => { if (e.target.closest('[data-ngx]')) { G.sel = null; card(); } if (e.target.closest('button[data-act]')) setTimeout(card, 60); });
  frame();
}
function popCol(P) { return !P.announce ? '#ff6b7f' : P.drained ? '#8aa0b4' : P.err > .02 || P.util > 1 ? '#ff6b7f' : P.util > .85 ? '#ffc46b' : '#6cf0ff'; }
function layout() { const m = M(), L = G.live; L.clear(); G.pops.clear(); G.hits = []; G.labels.replaceChildren();
  for (const P of m.pops) { const base = v3(P.lat, P.lon, R), n = base.clone().normalize(), g = new THREE.Group(); g.position.copy(base); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n); L.add(g);
    const mat = new THREE.MeshBasicMaterial({ color: '#6cf0ff', transparent: true, opacity: .85 }), pil = new THREE.Mesh(new THREE.CylinderGeometry(.07, .12, 1, 10), mat); pil.position.y = .5; g.add(pil);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: G.tex, color: '#6cf0ff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); halo.scale.setScalar(1.4); g.add(halo);
    const ring = new THREE.Mesh(new THREE.RingGeometry(.3, .38, 32), new THREE.MeshBasicMaterial({ color: '#6cf0ff', transparent: true, opacity: .6, side: THREE.DoubleSide })); ring.rotation.x = Math.PI / 2; ring.position.y = .02; g.add(ring);
    const hit = new THREE.Mesh(new THREE.SphereGeometry(.6, 8, 6), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = .5; hit.userData.pop = P.id; g.add(hit); G.hits.push(hit);
    const lab = document.createElement('div'); lab.className = 'nglab'; lab.textContent = P.id.toUpperCase(); G.labels.append(lab); G.pops.set(P.id, { g, pil, mat, halo, ring, lab, n, base }); }
  for (const [id, [la, lo]] of Object.entries(ORIG)) { const p = v3(la, lo, R * 1.01), box = new THREE.Mesh(new THREE.BoxGeometry(.42, .42, .42), new THREE.MeshBasicMaterial({ color: '#7ee0a1', wireframe: true })); box.position.copy(p); box.lookAt(0, 0, 0); box.userData.origin = id; L.add(box);
    const lab = document.createElement('div'); lab.className = 'nglab o'; lab.textContent = id; G.labels.append(lab); G.pops.set('o:' + id, { box, lab, n: p.clone().normalize(), base: p }); }
  for (const [r, [la, lo]] of Object.entries(CLIENT)) { const p = v3(la, lo, R * 1.004), disc = new THREE.Mesh(new THREE.RingGeometry(.2, 2.2, 48), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .06, side: THREE.DoubleSide, depthWrite: false })); disc.position.copy(p); disc.lookAt(p.clone().multiplyScalar(2)); L.add(disc); G.pops.set('c:' + r, { disc, n: p.clone().normalize(), base: p }); }
  G.arcs = []; }
function arc(a, b, lift) { const mid = a.clone().add(b).multiplyScalar(.5), d = a.distanceTo(b); mid.normalize().multiplyScalar(R + lift + d * .28); return new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone()); }
function syncArcs() { const m = M(); for (const x of G.arcs) x.line.removeFromParent(); G.arcs = [];
  for (const r of Object.keys(CLIENT)) { const a = G.pops.get('c:' + r).base; for (const s of window.NetSim.popShares(r)) { const P = m.pops.find(p => p.id === s.p); if (!P) continue; const b = G.pops.get(P.id).base, c = arc(a, b, .3), far = P.reg !== r;
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(c.getPoints(40)), new THREE.LineBasicMaterial({ color: far ? '#ff6b7f' : '#6cf0ff', transparent: true, opacity: .25 + s.w * .6, blending: THREE.AdditiveBlending, depthWrite: false })); G.live.add(line); G.arcs.push({ line, c, w: s.w, reg: r, pop: P.id, kind: 'any', far }); } }
  for (const P of m.pops) { if (!P.announce) continue; for (const o of PREF[P.reg]) { const O = m.origins.find(x => x.id === o), c = arc(G.pops.get(P.id).base, G.pops.get('o:' + o).base, .15), bad = !O.up || O.err > .01;
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(c.getPoints(30)), new THREE.LineBasicMaterial({ color: bad ? '#ff6b7f' : '#7ee0a1', transparent: true, opacity: .22, blending: THREE.AdditiveBlending, depthWrite: false })); G.live.add(line); G.arcs.push({ line, c, w: .3, pop: P.id, origin: o, kind: 'orig', bad }); } } }
function sync() { const m = M(); if (!m) return; const key = m.pops.map(p => p.id + (p.announce ? 1 : 0) + (p.drained ? 1 : 0)).join() + '|' + Object.keys(CLIENT).map(r => window.NetSim.popShares(r).map(s => s.p + s.w.toFixed(2)).join()).join('/') + '|' + m.origins.map(o => o.up + ':' + (o.err > .01)).join();
  if (!G.pops.size) layout(); if (key !== G.key) { G.key = key; syncArcs(); }
  for (const P of m.pops) { const o = G.pops.get(P.id); if (!o) continue; const c = popCol(P), h = .5 + Math.min(3.2, Math.sqrt(P.load / 500)); o.mat.color.set(c); o.halo.material.color.set(c); o.ring.material.color.set(c); o.h = h; o.st = P; }
  for (const O of m.origins) { const o = G.pops.get('o:' + O.id); if (o) o.box.material.color.set(!O.up ? '#ff6b7f' : O.util > .85 ? '#ffc46b' : '#7ee0a1'); }
  if (G.sel) card(); }
function card() { const C = G.cardEl; if (!G.sel) { C.hidden = true; return; } const P = M().pops.find(x => x.id === G.sel); if (!P) { C.hidden = true; return; }
  const sh = Object.keys(CLIENT).map(r => [r, (window.NetSim.popShares(r).find(s => s.p === P.id) || {}).w || 0]).filter(x => x[1] > 0);
  const h = `<button type="button" class="ngx" data-ngx aria-label="Close">×</button><b>POP ${esc(P.id.toUpperCase())} · ${esc(P.city)}</b><dl><dt>Load</dt><dd>${Math.round(P.load).toLocaleString('en-US')} / ${P.cap.toLocaleString('en-US')} req/s (${Math.round(P.util * 100)}%)</dd><dt>Errors</dt><dd>${(P.err * 100).toFixed(1)}%</dd><dt>Anycast</dt><dd>${P.announce ? 'announcing' : 'WITHDRAWN'}${P.drained ? ' · drained' : ''}</dd><dt>Catches</dt><dd>${sh.map(([r, w]) => `${esc(window.NetSim.REGION[r])} ${Math.round(w * 100)}%`).join(', ') || 'nobody'}</dd><dt>Config</dt><dd>v${P.cfg}</dd></dl>
    <div class="mrow"><button type="button" class="sm" data-act="pop:drain:${esc(P.id)}">${P.drained ? 'Undrain' : 'Drain'}</button><button type="button" class="sm" data-act="bgp:announce:${esc(P.id)}">${P.announce ? 'Withdraw anycast' : 'Announce anycast'}</button></div>`;
  C.hidden = false; if (C.dataset.h !== h) { C.innerHTML = h; C.dataset.h = h; } }
function spawn() { const m = M(), anyc = G.arcs.filter(a => a.kind === 'any'); if (!anyc.length) return; const p = G.pkt.find(x => !x.on); if (!p) return;
  const tot = m.cust.reduce((a, c) => a + c.live.rps, 0), atk = m.cust.reduce((a, c) => a + c.atk, 0), isA = Math.random() < atk / Math.max(1, tot + atk);
  let r = Math.random(), reg = 'na'; const geo = { na: 0, eu: 0, ap: 0 }; for (const c of m.cust) for (const [k, g] of Object.entries(c.geo)) geo[k] += g * c.live.rps; const gs = geo.na + geo.eu + geo.ap; for (const k of ['na', 'eu', 'ap']) { r -= geo[k] / gs; if (r <= 0) { reg = k; break; } }
  if (isA) reg = Math.random() < .5 ? 'ap' : Math.random() < .7 ? 'eu' : 'na'; const cand = anyc.filter(a => a.reg === reg); if (!cand.length) return; let q = Math.random() * cand.reduce((a, x) => a + x.w, 0), A = cand[0]; for (const x of cand) { q -= x.w; if (q <= 0) { A = x; break; } }
  const P = m.pops.find(x => x.id === A.pop), miss = !isA && Math.random() > .7, O = miss && G.arcs.find(x => x.kind === 'orig' && x.pop === A.pop);
  Object.assign(p, { on: true, k: 0, a: A, o: O, st: 0, atk: isA, sp: .35 + Math.random() * .2, col: new THREE.Color(isA ? '#ff3b5c' : A.far ? '#ffb0b8' : '#bff6ff'), fail: P.err > Math.random() }); }
function frame() { G.raf = requestAnimationFrame(frame); const host = G.wrap.parentElement; if (!host || !host.isConnected || !host.offsetParent || document.hidden) return;
  const now = performance.now(), dt = Math.min(.05, (now - G.last) / 1000), t = (now - G.t0) / 1000; G.last = now;
  if (now - G.sync > 700) { G.sync = now; try { sync(); } catch (e) { console.error(e); } }
  const m = M(), run = m.running ? Math.min(3, m.speed || 1) : .4;
  G.spawn += dt * run * 60; while (G.spawn > 1) { G.spawn--; spawn(); }
  const pa = G.pk.geometry.attributes.position, ca = G.pk.geometry.attributes.color, v = new THREE.Vector3();
  G.pkt.forEach((p, i) => { if (!p.on) { pa.setXYZ(i, 0, 0, 0); ca.setXYZ(i, 0, 0, 0); return; } p.k += dt * p.sp * run; if (p.k >= 1) { if (p.st === 0 && p.o && !p.fail) { p.st = 1; p.k = 0; } else { p.on = false; return; } }
    (p.st === 0 ? p.a.c : p.o.c).getPoint(p.k, v); pa.setXYZ(i, v.x, v.y, v.z); const c = p.st === 1 ? (p.o.bad ? new THREE.Color('#ff6b7f') : new THREE.Color('#9dffc0')) : p.col; ca.setXYZ(i, c.r, c.g, c.b); });
  pa.needsUpdate = ca.needsUpdate = true;
  for (const [id, o] of G.pops) { if (!o.pil) continue; const h = o.h || 1; o.pil.scale.y += (h - o.pil.scale.y) * Math.min(1, dt * 3); o.pil.position.y = o.pil.scale.y / 2; o.halo.position.y = o.pil.scale.y; const bad = o.st && (o.st.err > .02 || !o.st.announce);
    o.halo.scale.setScalar((G.sel === id || G.hover === id ? 2.2 : 1.3) + (bad ? .5 * Math.sin(t * 6) : 0)); o.ring.scale.setScalar(1 + ((t * .8 + o.base.x) % 1) * 1.6); o.ring.material.opacity = .6 * (1 - ((t * .8 + o.base.x) % 1)); }
  for (const k of Object.keys(CLIENT)) { const o = G.pops.get('c:' + k); if (o) o.disc.material.opacity = .05 + .03 * Math.sin(t * 2 + o.base.x); }
  G.controls.update(); G.renderer.render(G.scene, G.camera);
  const w = G.wrap.clientWidth, h = G.wrap.clientHeight, cam = G.camera.position.clone().normalize(), tmp = new THREE.Vector3();
  for (const [id, o] of G.pops) { if (!o.lab) continue; tmp.copy(o.base).applyMatrix4(G.earth.matrixWorld); const facing = tmp.clone().normalize().dot(cam); if (facing < .15) { o.lab.style.opacity = 0; continue; }
    const top = o.pil ? tmp.clone().addScaledVector(tmp.clone().normalize(), o.pil.scale.y + .35) : tmp.clone().addScaledVector(tmp.clone().normalize(), .6); top.project(G.camera); o.lab.style.opacity = Math.min(1, (facing - .15) * 4).toFixed(2); o.lab.style.transform = `translate(${((top.x * .5 + .5) * w).toFixed(0)}px,${((-top.y * .5 + .5) * h).toFixed(0)}px) translate(-50%,-100%)`; } }
export function attach(host) { if (!host) return; if (!G) { try { build(); } catch (e) { console.error(e); return; } }
  if (G.wrap.parentElement !== host) { host.append(G.wrap); host.classList.add('on'); }
  const w = host.clientWidth, h = host.clientHeight; if (w && h && (w !== G.w || h !== G.h)) { G.w = w; G.h = h; G.renderer.setSize(w, h, false); G.renderer.domElement.style.width = w + 'px'; G.renderer.domElement.style.height = h + 'px'; G.camera.aspect = w / h; G.camera.updateProjectionMatrix(); }
  card(); }
