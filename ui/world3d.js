/* Area XVI · shared kit for the deck worlds (three.js, vendored in vendor/three).
 * One renderer, scene, orbit camera, DOM label layer, hover tip, inspector card, fly-to and guided tour per world,
 * reused across mounts. A world registers pickable objects ({ ref, hit, focus(), lab }) and supplies tip(o) and
 * card(o) HTML; buttons in the card with data-act go to the deck's act(), data-wgo to its go(tab), data-wsel picks
 * another object by "kind:id". The ML sun (ml/world.js) and NET universes (net/world.js) use it.
 */
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { rpg } from './rpg.js';
import { EffectComposer } from '../vendor/three/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/three/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/three/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/three/postprocessing/OutputPass.js';
export { THREE };
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
export function glowTex() { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.25, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
export function stars(scene, tex, n = 1800, r0 = 700, col = '#9fc9ff', center = new THREE.Vector3()) { const p = []; for (let i = 0; i < n; i++) { const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = r0 + Math.random() * r0 * .45, s = Math.sqrt(1 - u * u); p.push(center.x + Math.cos(a) * s * r, center.y + u * r, center.z + Math.sin(a) * s * r); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); const m = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, map: tex, color: col, transparent: true, opacity: .8, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); scene.add(m); return m; }
export const glow = (tex, col, s = 8, o = .6) => { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: col, transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending })); m.scale.setScalar(s); return m; };

export function createWorld(o) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = o.exposure || 1.3; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(o.bg || '#03060f'); if (o.fog) scene.fog = new THREE.FogExp2(o.bg || '#03060f', o.fog);
  const camera = new THREE.PerspectiveCamera(50, 1, .1, o.far || 6000), controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, { enableDamping: true, dampingFactor: .08, minDistance: o.minD || 8, maxDistance: o.maxD || 400, autoRotate: !matchMedia('(prefers-reduced-motion: reduce)').matches, autoRotateSpeed: o.spin ?? .3 });
  camera.position.copy(o.home.p); controls.target.copy(o.home.q);
  let composer = null, bloom = null; if (o.bloom) { composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera)); bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), o.bloom.strength, o.bloom.radius, o.bloom.threshold); composer.addPass(bloom); composer.addPass(new OutputPass()); }
  const labels = document.createElement('div'); labels.className = 'dwl';
  const W = { THREE, composer, bloom, renderer, scene, camera, controls, labels, tex: glowTex(), objs: [], hits: [], labs: [], frames: [], hover: null, sel: null, fly: null, tour: null, keys: {}, showLabels: true, mouse: null, t0: performance.now(), last: 0, home: o.home, opts: o, deck: {} };
  if (o.rpg) W.game = rpg(Object.assign(Object.defineProperty(o.rpg, 'container', { get: () => W.container }), { scene, camera, controls, inspect: x => W.select(x, true), selected: () => W.sel, focusPos: () => W.sel && W.sel.focus ? W.sel.focus().q : null }));
  W.add = obj => { W.objs.push(obj); if (obj.hit) { obj.hit.userData.obj = obj; W.hits.push(obj.hit); } return obj; };
  W.remove = pred => { W.objs = W.objs.filter(x => { if (!pred(x)) return true; if (x.hit) W.hits.splice(W.hits.indexOf(x.hit), 1); if (x.lab) dropLab(x.lab); if (x.root) x.root.removeFromParent(); if (W.sel === x) W.select(null); if (W.hover === x) W.hover = null; return false; }); };
  W.find = (kind, id) => W.objs.find(x => x.ref.kind === kind && x.ref.id === id);
  W.label = (cls, text, pos, opt = {}) => { const d = document.createElement('div'); d.className = 'dwlab ' + cls; d.textContent = text; labels.append(d); const L = { el: d, pos, occ: opt.occ, on: false, far: opt.far || 150, when: opt.when || (() => W.showLabels), hot: opt.hot || (() => false) }; W.labs.push(L); return L; };
  const dropLab = L => { L.el.remove(); W.labs.splice(W.labs.indexOf(L), 1); };
  W.dropLab = dropLab;
  W.onFrame = f => W.frames.push(f);
  W.flyTo = (p, q, dur = 1100) => { W.fly = { t0: performance.now(), dur, p0: camera.position.clone(), q0: controls.target.clone(), p1: p.clone(), q1: q.clone() }; controls.autoRotate = false; };
  W.focus = obj => { const f = obj.focus(); if (f.p) return W.flyTo(f.p, f.q); const dir = camera.position.clone().sub(controls.target); if (dir.lengthSq() < .01) dir.set(0, .5, 1); dir.normalize(); W.flyTo(f.q.clone().add(dir.multiplyScalar(f.d)), f.q); };
  W.select = (obj, fly) => { if (obj && !obj.ref) obj = W.find(obj.kind, obj.id); W.sel = obj || null; if (obj && fly) W.focus(obj); W.card(); };
  W.card = () => { const C = W.cardEl; if (!C) return; const s = W.sel; if (!s) { C.hidden = true; return; } const h = `<button type="button" class="dwx" data-wui="close" aria-label="Close">×</button>` + o.card(s); C.hidden = false; if (C.dataset.h !== h) { C.innerHTML = h; C.dataset.h = h; } };
  W.status = h => { if (W.stEl && W.stEl.dataset.h !== h) { W.stEl.innerHTML = h; W.stEl.dataset.h = h; } };
  W.stopTour = () => { if (!W.tour) return; W.tour = null; if (W.tourEl) W.tourEl.hidden = true; };
  // input
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null; ray.params.Points = { threshold: 1 }; ray.params.Line = { threshold: 1.2 };
  const el = renderer.domElement; el.tabIndex = 0; el.setAttribute('aria-label', o.aria || '3D world: drag to orbit, scroll to zoom, click an object to inspect it');
  const hitAt = () => { ray.setFromCamera(ndc, camera); const of = x => x.object.userData.objs ? x.object.userData.objs[x.instanceId] : x.object.userData.obj, h = ray.intersectObjects(W.hits, false).find(x => x.object.visible !== false && of(x) && !of(x).dead); return h ? of(h) : null; };
  el.addEventListener('pointermove', e => { const r = el.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); W.mouse = { x: e.clientX - r.left, y: e.clientY - r.top, dirty: true }; });
  el.addEventListener('pointerleave', () => { W.mouse = null; setHover(null); });
  el.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; W.stopTour(); W.fly = null; if (document.activeElement && document.activeElement !== el && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) document.activeElement.blur(); el.focus({ preventScroll: true }); });
  el.addEventListener('pointerup', e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return; const h = hitAt(); W.select(h, true); if (o.onPick) o.onPick(h); });
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  addEventListener('keydown', e => { if (!W.container || !W.container.isConnected || !W.container.offsetParent || /INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName)) return; const k = e.key.toLowerCase();
    if ('wasdqe'.includes(k) && k.length === 1 || k.startsWith('arrow')) { W.keys[k] = true; controls.autoRotate = false; W.stopTour(); e.preventDefault(); } if (k === 'escape') W.select(null); });
  addEventListener('keyup', e => { W.keys[e.key.toLowerCase()] = false; });
  function setHover(h) { if (h === W.hover) { tip(); return; } W.hover = h; el.style.cursor = h ? 'pointer' : ''; tip(); }
  function tip() { const T = W.tipEl; if (!T) return; const h = W.hover; if (!h || !W.mouse) { T.hidden = true; return; } T.hidden = false; const s = o.tip(h); if (T.dataset.h !== s) { T.innerHTML = s; T.dataset.h = s; }
    const cw = W.container.clientWidth, x = Math.min(W.mouse.x + 14, cw - T.offsetWidth - 8); T.style.transform = `translate(${x}px,${W.mouse.y + 14}px)`; }
  // frame loop
  const v = new THREE.Vector3();
  function frame() {
    if (!W.container || !W.container.isConnected) { W.raf = 0; return; } W.raf = requestAnimationFrame(frame); if (!W.container.offsetParent || document.hidden) return;
    const now = performance.now(), dt = Math.min(.05, (now - W.last) / 1000 || .016), t = (now - W.t0) / 1000; W.last = now;
    for (const f of W.frames) f(dt, t, now);
    if (Object.values(W.keys).some(Boolean)) { const f = new THREE.Vector3(); camera.getWorldDirection(f); if (!o.freeFly) f.y = 0; f.normalize(); const r = new THREE.Vector3().crossVectors(f, camera.up).normalize(), m = new THREE.Vector3(), s = dt * (o.moveSpeed || 45) * Math.max(.3, camera.position.distanceTo(controls.target) / 80);
      if (W.keys.w || W.keys.arrowup) m.add(f); if (W.keys.s || W.keys.arrowdown) m.sub(f); if (W.keys.d || W.keys.arrowright) m.add(r); if (W.keys.a || W.keys.arrowleft) m.sub(r); if (W.keys.e) m.y += 1; if (W.keys.q) m.y -= 1; m.multiplyScalar(s); camera.position.add(m); controls.target.add(m); }
    if (W.tour) tourStep(now);
    if (W.fly) { const F = W.fly, k = Math.min(1, (now - F.t0) / F.dur), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; camera.position.lerpVectors(F.p0, F.p1, e); controls.target.lerpVectors(F.q0, F.q1, e); if (k >= 1) W.fly = null; }
    controls.update(); if (W.game) W.game.frame(dt); if (W.ui) W.ui.querySelectorAll('.dwpad [data-k]').forEach(b => b.classList.toggle('on', !!W.keys[b.dataset.k])); if (W.mouse && W.mouse.dirty) { W.mouse.dirty = false; setHover(hitAt()); }
    if (composer) composer.render(); else renderer.render(scene, camera);
    const w = W.container.clientWidth, h = W.container.clientHeight;
    for (const L of W.labs) { const hot = L.hot(), force = L.obj && (L.obj === W.hover || L.obj === W.sel), on = (force || L.when() || hot) && !(L.occ && L.occ());
      if (!on) { if (L.on) { L.el.style.opacity = 0; L.on = false; } continue; } v.copy(L.pos).project(camera); if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) { if (L.on) { L.el.style.opacity = 0; L.on = false; } continue; }
      const d = camera.position.distanceTo(L.pos), op = force ? 1 : Math.max(0, Math.min(1, 1.6 - d / L.far)); L.el.style.transform = `translate(${((v.x * .5 + .5) * w).toFixed(1)}px,${((-v.y * .5 + .5) * h).toFixed(1)}px) translate(-50%,-100%)`; L.el.style.opacity = op.toFixed(2); L.el.classList.toggle('hot', !!hot); L.on = true; }
  }
  function tourStep(now) { const T = W.tour; if (now < T.next) return; T.i++; if (T.i >= o.tour.length) { W.stopTour(); return; } const [n, txt, f] = o.tour[T.i], s = f();
    W.flyTo(s.p, s.q, 2200); T.next = now + 7000; W.tourEl.hidden = false; W.tourEl.innerHTML = `<b>${T.i + 1}/${o.tour.length} · ${esc(n)}</b> ${esc(txt)} <button type="button" class="sm" data-wui="tourstop">End tour</button>`; }
  // mount into a deck pane
  W.mount = (container, deck = {}) => {
    W.container = container; W.deck = deck; container.replaceChildren();
    const ui = document.createElement('div'); ui.className = 'dwui';
    ui.innerHTML = `<div class="dwhud"><div class="dwt"><b>${esc(o.title)}</b><span class="dwst"></span></div><div class="dwb">${o.buttons || ''}<button type="button" class="sm" data-wui="home">Overview</button>${o.tour ? '<button type="button" class="sm" data-wui="tour">Tour</button>' : ''}<button type="button" class="sm mtog" data-wui="labels" aria-pressed="${W.showLabels}"><i></i>Labels</button>${o.find ? `<input type="search" class="dwq" list="${o.id}-list" placeholder="${esc(o.find)}" aria-label="${esc(o.find)}"><datalist id="${o.id}-list"></datalist>` : ''}</div><p class="dwh">${esc(o.help || 'Drag to orbit · scroll or pinch to zoom · W A S D to fly your ship · E inspect · F scan · click anything')}</p></div>
      ${o.panel ? '<div class="dwpanel"></div>' : ''}<div class="dwtour" hidden></div><aside class="dwcard" hidden></aside><div class="dwtip" hidden></div>${o.legend ? `<div class="dwleg">${o.legend}</div>` : ''}${o.pad ? '<div class="dwpad" aria-label="Fly"><button type="button" data-k="q" title="Down (Q)">Q</button><button type="button" data-k="w" title="Forward (W)">W</button><button type="button" data-k="e" title="Up (E)">E</button><button type="button" data-k="a" title="Left (A)">A</button><button type="button" data-k="s" title="Back (S)">S</button><button type="button" data-k="d" title="Right (D)">D</button></div>' : ''}`;
    container.append(renderer.domElement, labels, ui);
    ui.querySelectorAll('.dwpad [data-k]').forEach(b => { const on = v => e => { e.preventDefault(); W.keys[b.dataset.k] = v; if (v) { controls.autoRotate = false; W.stopTour(); b.setPointerCapture && e.pointerId != null && b.setPointerCapture(e.pointerId); } };
      b.addEventListener('pointerdown', on(true)); b.addEventListener('pointerup', on(false)); b.addEventListener('pointercancel', on(false)); b.addEventListener('lostpointercapture', on(false)); });
    Object.assign(W, { ui, cardEl: ui.querySelector('.dwcard'), tipEl: ui.querySelector('.dwtip'), stEl: ui.querySelector('.dwst'), tourEl: ui.querySelector('.dwtour'), panelEl: ui.querySelector('.dwpanel') });
    const q = ui.querySelector('.dwq'); if (q) { const fill = () => { ui.querySelector('datalist').innerHTML = W.objs.filter(x => x.name).map(x => `<option value="${esc(x.name)}">`).join(''); }; q.addEventListener('focus', fill); fill();
      q.addEventListener('change', () => { const s = q.value.trim().toLowerCase(), x = W.objs.find(x => x.name && x.name.toLowerCase() === s) || W.objs.find(x => x.name && x.name.toLowerCase().includes(s)); if (x) W.select(x, true); q.blur(); }); }
    ui.addEventListener('click', e => { const b = e.target.closest('[data-wui],[data-wsel],[data-wgo],[data-act],[data-wfn]'); if (!b) return; e.stopPropagation();
      if (b.dataset.wsel) { const i = b.dataset.wsel.indexOf(':'); return W.select({ kind: b.dataset.wsel.slice(0, i), id: b.dataset.wsel.slice(i + 1) }, true); }
      if (b.dataset.wgo) return deck.go && deck.go(b.dataset.wgo);
      if (b.dataset.act) { deck.act && deck.act(b.dataset.act, b.dataset.arg); setTimeout(() => W.card(), 80); return; }
      if (b.dataset.wfn) return o.fn && o.fn(b.dataset.wfn, b.dataset.arg, b);
      const a = b.dataset.wui; if (a === 'close') W.select(null); if (a === 'home') { W.stopTour(); W.flyTo(W.home.p, W.home.q, 1200); } if (a === 'tour') { W.tour = { i: -1, next: 0 }; } if (a === 'tourstop') W.stopTour();
      if (a === 'labels') { W.showLabels = !W.showLabels; b.setAttribute('aria-pressed', W.showLabels); } });
    const rs = () => { const w = container.clientWidth, h = container.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); } el.style.width = w + 'px'; el.style.height = h + 'px'; camera.aspect = w / h; camera.updateProjectionMatrix(); };
    if (W.ro) W.ro.disconnect(); W.ro = new ResizeObserver(rs); W.ro.observe(container); rs();
    if (W.game) W.game.mount(ui); W.last = performance.now(); if (o.onMount) o.onMount(); W.card(); if (!W.raf) W.raf = requestAnimationFrame(frame);
  };
  return W;
}
