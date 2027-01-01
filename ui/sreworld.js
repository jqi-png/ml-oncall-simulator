/* Area XVI · SRE deck world: the live system graph (SysGraph.build) as a 3D archipelago.
 * One floating rock island per cluster (edge, serving, GPUs, training, lake, features, security, alerting, agents,
 * incidents), shaped with mesh processing (ui/meshops.js) and textured procedurally (ui/texgen.js). Each node is a
 * mesh whose kind follows its cluster; colour and pulse follow its status. Traffic edges are arcs carrying request
 * packets (red ones failed); the error-budget ring around the world drains as the budget burns.
 * Picking a node selects it in the page inspector, and the inspector's selection flies the camera there.
 */
import { THREE, createWorld, esc, hash, glow, stars } from './world3d.js';
import { islandGeo } from './meshops.js';
import { texSet, nebulaSky } from './texgen.js';

const BAD = '#ff3b30', WARN = '#ffb020', OFF = '#5a6270';
const TIER = { edge: 0, path: 1, gpu: 1, live: 1, train: 2, lake: 3, model: 4, sec: 5, obs: 5, agents: 6, pm: 6 };
let W = null, G = null, S = () => null;
// soft additive star points with per-point size and colour (brightness is baked into the colour)
const STAR_V = `attribute float size; attribute vec3 color; varying vec3 vC; uniform float px; void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = size*px*(320./max(1., -mv.z)); gl_Position = projectionMatrix*mv; }`;
const STAR_F = `varying vec3 vC; void main(){ vec2 d = gl_PointCoord - .5; float r2 = dot(d, d)*4.; float a = exp(-r2*9.)*1.3 + exp(-r2*2.2)*.25; vec2 ax = abs(d); float spike = exp(-ax.x*60.)*exp(-ax.y*5.) + exp(-ax.y*60.)*exp(-ax.x*5.); a += spike*.35; if (a < .01) discard; gl_FragColor = vec4(vC*a, 1.); }`;
function starCloud(scene, n) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-1e5), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { px: { value: Math.min(devicePixelRatio || 1, 2) } }, vertexShader: STAR_V, fragmentShader: STAR_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); m.frustumCulled = false; scene.add(m); return m; }
const TRAIL = 7;
const isl = new Map(), nodes = new Map();
const tmpC = new THREE.Color(), _p = new THREE.Vector3();

// node meshes by cluster: shared geometry, a material per node
const GEO = {};
function geoFor(cl) { if (GEO[cl]) return GEO[cl]; let g;
  if (cl === 'edge' || cl === 'path') { g = new THREE.CylinderGeometry(.55, .8, 3.2, 8, 6); g.translate(0, 1.6, 0); }
  else if (cl === 'gpu' || cl === 'train') { g = new THREE.OctahedronGeometry(1, 1); g.scale(.75, 1.5, .75); g.translate(0, 1.7, 0); }
  else if (cl === 'lake') { g = new THREE.CylinderGeometry(1.1, 1.1, .6, 32, 1); g.translate(0, .3, 0); }
  else if (cl === 'model') { g = new THREE.BoxGeometry(1.4, 1.4, 1.4, 3, 3, 3); g.translate(0, .9, 0); }
  else if (cl === 'sec') { g = new THREE.SphereGeometry(1.2, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2); }
  else if (cl === 'obs') { g = new THREE.ConeGeometry(.6, 2.6, 16, 4); g.translate(0, 1.3, 0); }
  else if (cl === 'agents') { g = new THREE.TorusKnotGeometry(.6, .2, 96, 12); g.translate(0, 2, 0); }
  else if (cl === 'pm') { g = new THREE.CylinderGeometry(.18, .6, 3.6, 4, 4); g.translate(0, 1.8, 0); }
  else { g = new THREE.BoxGeometry(1.2, 1, 1.6, 2, 2, 2); g.translate(0, .5, 0); }
  return (GEO[cl] = g); }
function matFor(cl, col) { const hull = texSet('hull'), hex = texSet('hex');
  if (cl === 'gpu' || cl === 'train') return new THREE.MeshPhysicalMaterial({ color: col, emissive: col, emissiveIntensity: .5, roughness: .08, metalness: .1, transmission: .35, thickness: 1, clearcoat: 1, iridescence: .4, flatShading: true });
  if (cl === 'sec') return new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: .6, emissiveMap: hex.map, transparent: true, opacity: .55, side: THREE.DoubleSide, depthWrite: false });
  if (cl === 'lake') return new THREE.MeshPhysicalMaterial({ color: col, emissive: col, emissiveIntensity: .35, roughness: .05, metalness: 0, clearcoat: 1 });
  return new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: .35, metalness: .7, roughness: 1, normalMap: hull.normalMap, roughnessMap: hull.roughnessMap }); }

function layout(CL) { const ks = Object.keys(CL), byT = {}; ks.forEach(k => (byT[TIER[k] ?? 3] = byT[TIER[k] ?? 3] || []).push(k)); const pos = {};
  for (const [t, list] of Object.entries(byT)) list.forEach((k, j) => { const a = +t / 7 * Math.PI * 2 + (j - (list.length - 1) / 2) * .55, r = 170 + (j % 2) * 34; pos[k] = new THREE.Vector3(Math.cos(a) * r, (+t - 3) * 9 + (j % 2) * 6, Math.sin(a) * r); });
  return pos; }

function build() {
  const CL = SysGraph.clusters, P = layout(CL);
  W = createWorld({ id: 'sworld', title: 'System world', home: { p: new THREE.Vector3(0, 260, 360), q: new THREE.Vector3(0, -10, 0) }, bg: '#04060c', fog: .0011, maxD: 900, minD: 10, spin: .25, exposure: 1.15,
    bloom: { strength: .85, radius: .6, threshold: .55 }, find: 'Find a service, pod, GPU or rule',
    help: 'Drag to orbit · scroll to zoom · W A S D to fly · click anything to inspect it (the inspector on the right follows)',
    legend: '<span><i style="background:#ffd166"></i>healthy (cluster colour)</span><span><i style="background:#ffb020"></i>warning</span><span><i style="background:#ff3b30"></i>failing</span><span><i style="background:#fff3d6"></i>request</span><span><i style="background:#ff3b30"></i>failed request</span><span>ring = error budget left</span>',
    tip: o => `<b>${esc(o.name)}</b>${o.info ? '<br>' + esc(o.info) : ''}`, card: o => `<h4>${esc(o.name)}</h4>`,
    tour: [['Edge', 'Card clients and the API gateway: the start of every request.', () => focusOf('edge')], ['Serving and GPUs', 'The model servers and the inference fleet. Crystals are GPUs; red means failing.', () => focusOf('gpu')],
      ['Training', 'The training fleet and its fabric.', () => focusOf('train')], ['Data', 'The lake and the feature pipelines feeding the model.', () => focusOf('lake')],
      ['Guards', 'Security layers (domes) and alert rules (beacons). A firing rule glows.', () => focusOf('obs')], ['Control plane', 'Agent loops and incidents.', () => focusOf('agents')]],
    onPick: h => { if (window.SysGraph) SysGraph.select(h ? h.ref.id : null); } });
  const { scene, tex } = W; scene.background = nebulaSky({ seed: 9, tintA: [120, 170, 255], tintB: [255, 120, 90] }); scene.backgroundIntensity = .5; stars(scene, tex, 1800, 800, '#cfe0ff');
  scene.add(new THREE.HemisphereLight('#8fb0ff', '#0a0810', .45)); const key = new THREE.DirectionalLight('#ffe4c0', 1.4); key.position.set(-200, 260, 120); scene.add(key); scene.add(new THREE.AmbientLight('#ffffff', .25));
  const rock = texSet('rock');
  const cnt = {}; try { for (const n of SysGraph.graph.N) cnt[n.cl] = (cnt[n.cl] || 0) + 1; } catch (e) { }
  for (const [k, c] of Object.entries(CL)) { const r = Math.min(46, 20 + Math.sqrt(cnt[k] || 10) * .8), g = islandGeo(r, hash(k) * 30), col = new THREE.Color(c.c);
    const m = new THREE.Mesh(g, ditherMat(new THREE.MeshStandardMaterial({ color: '#2c2a2e', roughness: 1, metalness: .05, map: rock.map, normalMap: rock.normalMap, normalScale: new THREE.Vector2(1, 1) })));
    const root = new THREE.Group(); root.position.copy(P[k]); root.add(m); scene.add(root);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r * .99, .22, 8, 160), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .8 })); rim.rotation.x = Math.PI / 2; rim.position.y = .3; root.add(rim);
    const deck = new THREE.Mesh(new THREE.CircleGeometry(r * .93, 96), ditherMat(new THREE.MeshStandardMaterial({ color: '#151b24', metalness: .6, roughness: 1, normalMap: texSet('hull').normalMap, roughnessMap: texSet('hull').roughnessMap, normalScale: new THREE.Vector2(.6, .6), emissive: col, emissiveIntensity: .04 }), .8)); deck.rotation.x = -Math.PI / 2; deck.position.y = .12; root.add(deck);
    const gl = glow(tex, c.c, r * 3.2, .12); gl.position.y = -8; root.add(gl);
    const lab = W.label('grp', c.name, root.position.clone().add(new THREE.Vector3(0, 14, 0)), { far: 900, when: () => true });
    isl.set(k, { root, rim, col, r, lab, ph: hash(k) * 6, n: 0 }); }
  // the error-budget ring: a full torus track and a bright arc whose length is the budget left
  const track = new THREE.Mesh(new THREE.TorusGeometry(250, .6, 8, 256), new THREE.MeshBasicMaterial({ color: '#27313d', transparent: true, opacity: .6 })); track.rotation.x = Math.PI / 2; track.position.y = -34; scene.add(track);
  const arcM = new THREE.MeshBasicMaterial({ color: '#58e0a0' }); W.budget = { arcM, arc: null, v: -1, y: -34 }; W.budgetLab = W.label('zone', 'error budget', new THREE.Vector3(250, -30, 0), { far: 900, when: () => true });
  // edges: one line-segments object for structure, arcs + packets for traffic
  W.struct = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#8fb4ff', transparent: true, opacity: .1, blending: THREE.AdditiveBlending, depthWrite: false })); scene.add(W.struct);
  W.flowL = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ffd9a0', transparent: true, opacity: .35, blending: THREE.AdditiveBlending, depthWrite: false })); scene.add(W.flowL);
  const PK = 2000; W.pk = starCloud(scene, PK * TRAIL); W.PK = PK; W.pkt = [];
  W.nstar = starCloud(scene, 4000);
  W.met = starCloud(scene, 6 * 24); W.meteors = Array.from({ length: 6 }, () => ({ on: false, next: Math.random() * 4 }));
  W.onFrame(frame);
}
// islands stay in the background: an ordered (Bayer) dither dissolves them with distance and toward their underside,
// so the stars and traffic above read first and the rock is only a hint
function ditherMat(m, k = 1) { m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
    { vec2 q = mod(floor(gl_FragCoord.xy), 4.); int i = int(q.x) + int(q.y)*4; float b = 0.;
      for (int j = 0; j < 16; j++) if (j == i) b = float(int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5)[j])/16.;
      float dist = length(vViewPosition), keep = clamp(1.15 - dist/520., .18, .62)*${k.toFixed(2)};
      if (b > keep) discard; gl_FragColor.rgb *= .75; }`); }; m.customProgramCacheKey = () => 'dither' + k; return m; }
function focusOf(cl) { const I = isl.get(cl) || isl.values().next().value; const q = I.root.position.clone(); return { q, p: q.clone().add(new THREE.Vector3(0, 46, 70)) }; }

// keep meshes in step with the graph
function sync() { if (!window.SysGraph || !SysGraph.graph) return; G = SysGraph.graph; if (!G || !G.N) return; const seen = new Set(), per = {};
  G.N.forEach(n => { per[n.cl] = (per[n.cl] || 0) + 1; });
  const idx = {}; G.N.forEach((n, i) => { const I = isl.get(n.cl); if (!I) return; seen.add(n.id); const j = idx[n.cl] = (idx[n.cl] || 0) + 1, tot = per[n.cl], r = Math.min(I.r * .9, 2.5 + (I.r * .86 - 2.5) * Math.sqrt(j / tot)), a = j * 2.39996;
    let o = nodes.get(n.id); if (!o) { const col = new THREE.Color(SysGraph.clusters[n.cl].c), mat = matFor(n.cl, col), mesh = new THREE.Mesh(geoFor(n.cl), mat); I.root.add(mesh);
      o = W.add({ ref: { kind: 'node', id: n.id }, name: n.label, mesh, mat, hit: mesh, cl: n.cl, col, I, lab: null, focus: () => { const q = new THREE.Vector3(); mesh.getWorldPosition(q); return { q, p: q.clone().add(new THREE.Vector3(0, 14, 22)) }; } });
      o.lab = W.label('tab', n.label, new THREE.Vector3(), { far: 110, hot: () => o.st === 'bad' && o.dense < 2, when: () => W.showLabels && o.dense < 1 }); o.lab.obj = o; nodes.set(n.id, o); }
    o.i = i; o.st = n.st; o.dense = tot > 400 ? 2 : tot > 60 ? 1 : 0; o.info = (n.info || []).filter(Boolean)[0] || ''; o.name = n.label; const sc = Math.max(.3, Math.min(2.2, n.r / 9)) * (tot > 400 ? .6 : tot > 60 ? .75 : 1); o.mesh.scale.setScalar(sc);
    o.mesh.position.set(Math.cos(a) * r, .12, Math.sin(a) * r); o.home = o.mesh.position.clone(); });
  for (const [id, o] of nodes) if (!seen.has(id)) { o.mesh.removeFromParent(); W.remove(x => x === o); nodes.delete(id); }
  // edges
  const sp = [], fp = [], wp = (id, v) => { const o = nodes.get(id); if (!o) return false; o.mesh.getWorldPosition(v); v.y += 1.5; return true; }, a = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Vector3(), q = new THREE.Vector3();
  W.flows = [];
  for (const e of G.E) { const A = G.N[e.a], B = G.N[e.b]; if (!wp(A.id, a) || !wp(B.id, b)) continue;
    if (e.k === 'flow') { const d = a.distanceTo(b); m.copy(a).lerp(b, .5); m.y += 6 + d * .22; const curve = new THREE.QuadraticBezierCurve3(a.clone(), m.clone(), b.clone()), pts = curve.getPoints(18); for (let i = 0; i < pts.length - 1; i++) fp.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
      if (e.w > 0) W.flows.push({ curve, w: e.w, path: A.cl === 'edge' || A.cl === 'path' || B.cl === 'gpu' || B.cl === 'path' }); }
    else if ((A.cl !== B.cl || per[A.cl] <= 200) && sp.length < 30000) sp.push(a.x, a.y, a.z, b.x, b.y, b.z); }
  W.struct.geometry.dispose(); W.struct.geometry = new THREE.BufferGeometry(); W.struct.geometry.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  W.flowL.geometry.dispose(); W.flowL.geometry = new THREE.BufferGeometry(); W.flowL.geometry.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  // packets per flow ~ log of its rate
  const tot = W.flows.reduce((s, f) => s + Math.log10(1 + f.w), 0) || 1; W.pkt = []; for (const f of W.flows) { const n = Math.max(1, Math.round(Math.log10(1 + f.w) / tot * W.PK * .9)); for (let i = 0; i < n && W.pkt.length < W.PK; i++) W.pkt.push({ f, t: Math.random(), v: .18 + Math.random() * .2, bad: false }); }
  // error budget ring
  const bt = (document.getElementById('budget') || {}).textContent || '', bv = Math.max(0, Math.min(100, parseFloat(bt))) / 100; if (!isNaN(bv) && Math.abs(bv - W.budget.v) > .002) { W.budget.v = bv; if (W.budget.arc) { W.budget.arc.geometry.dispose(); W.budget.arc.removeFromParent(); }
    const arc = new THREE.Mesh(new THREE.TorusGeometry(250, 1.1, 10, 256, Math.max(.001, bv) * Math.PI * 2), W.budget.arcM); arc.rotation.x = Math.PI / 2; arc.position.y = W.budget.y; W.scene.add(arc); W.budget.arc = arc;
    W.budget.arcM.color.set(bv > .5 ? '#58e0a0' : bv > .2 ? WARN : BAD); W.budgetLab.el.textContent = `error budget ${(bv * 100).toFixed(1)}% left`; }
}

function insets() { const I = SysGraph.insets || {}, k = [I.l, I.t, I.r, I.b].join(); if (k === W.insK || !W.ui) return; W.insK = k; const h = W.ui.querySelector('.dwhud'), L = W.ui.querySelector('.dwleg'); if (h) { h.style.left = (I.l || 0) + 12 + 'px'; h.style.top = (I.t || 0) + 58 + 'px'; h.style.right = (I.r || 0) + 12 + 'px'; } if (L) { L.style.left = (I.l || 0) + 12 + 'px'; L.style.bottom = (I.b || 0) + 8 + 'px'; } }
function frame(dt, t, now) { insets(); if (!W.sync || now - W.sync > 700) { W.sync = now; try { sync(); } catch (e) { console.error(e); } }
  const s = S() || {}, err = s.m ? s.m.err || 0 : 0, speed = s.speed === 0 ? .3 : 1;
  for (const I of isl.values()) { I.root.position.y += Math.sin(t * .4 + I.ph) * .01; I.lab.pos.copy(I.root.position).y += 14; I.worst = 'ok'; }
  for (const o of nodes.values()) { const bad = o.st === 'bad', warn = o.st === 'warn', off = o.st === 'off' || o.st === 'idle', pulse = bad ? .5 + .5 * Math.sin(t * 6) : warn ? .5 + .5 * Math.sin(t * 2.6) : 0;
    tmpC.set(bad ? BAD : warn ? WARN : off ? OFF : o.col); o.mat.color.copy(tmpC); o.mat.emissive.copy(tmpC); o.mat.emissiveIntensity = (off ? .05 : o.dense === 2 ? .12 : .3) + pulse * 1.2 + (W.sel === o || W.hover === o ? .6 : 0);
    if (o.cl === 'agents') o.mesh.rotation.y += dt * 1.2; if (o.cl === 'gpu' || o.cl === 'train') o.mesh.rotation.y += dt * .4; if (o.home) o.mesh.position.y = o.home.y + (o.cl === 'agents' ? Math.sin(t * 1.5 + o.i) * .6 : 0);
    o.mesh.getWorldPosition(o.lab.pos); o.lab.pos.y += 4.5 * o.mesh.scale.y;
    if (bad) o.I.worst = 'bad'; else if (warn && o.I.worst !== 'bad') o.I.worst = 'warn'; }
  for (const I of isl.values()) { I.rim.material.color.set(I.worst === 'bad' ? BAD : I.worst === 'warn' ? WARN : I.col); I.rim.material.opacity = I.worst === 'ok' ? .6 : .6 + .4 * Math.sin(t * 5); }
  // requests as shooting stars: a bright head with a fading tail along its arc (red ones failed)
  { const A = W.pk.geometry.attributes, P = A.position, C = A.color, Z = A.size, v = new THREE.Vector3();
    for (let i = 0; i < W.PK; i++) { const k = W.pkt[i], b = i * TRAIL; if (!k) { for (let j = 0; j < TRAIL; j++) P.setXYZ(b + j, 0, -1e5, 0); continue; } k.t += dt * k.v * speed; if (k.t >= 1) { k.t -= 1; k.bad = k.f.path && Math.random() < err * 3; }
      const cr = k.bad ? [1, .22, .16] : [1, .93, .8];
      for (let j = 0; j < TRAIL; j++) { const tt = k.t - j * .012; if (tt < 0) { P.setXYZ(b + j, 0, -1e5, 0); continue; } k.f.curve.getPoint(tt, v); P.setXYZ(b + j, v.x, v.y, v.z); const f = Math.pow(1 - j / TRAIL, 1.6) * (k.bad ? 1.3 : 1); C.setXYZ(b + j, cr[0] * f, cr[1] * f, cr[2] * f); Z.setX(b + j, (j ? 1.3 : 2.4) * (1 - j / TRAIL * .6) * (k.bad ? 1.3 : 1)); } }
    P.needsUpdate = C.needsUpdate = Z.needsUpdate = true; }
  // every node is also a star above its mesh, twinkling; failing ones flare
  { const A = W.nstar.geometry.attributes, P = A.position, C = A.color, Z = A.size; let i = 0;
    for (const o of nodes.values()) { if (i >= 4000) break; o.mesh.getWorldPosition(_p); _p.y += 2.6 * o.mesh.scale.y + .6; P.setXYZ(i, _p.x, _p.y, _p.z); const c = o.mat.color, bad = o.st === 'bad', warn = o.st === 'warn', tw = .75 + .25 * Math.sin(t * (1.3 + (o.i % 7) * .37) + o.i),
        k = (bad ? 1.6 + .8 * Math.sin(t * 6) : warn ? 1.1 : o.dense === 2 ? .45 : .8) * tw * (W.sel === o || W.hover === o ? 1.8 : 1); C.setXYZ(i, c.r * k, c.g * k, c.b * k); Z.setX(i, (o.dense === 2 ? 1.4 : 2.6) * (bad ? 1.8 : 1) * Math.max(.6, o.mesh.scale.y)); i++; }
    for (; i < 4000; i++) P.setXYZ(i, 0, -1e5, 0); P.needsUpdate = C.needsUpdate = Z.needsUpdate = true; }
  // meteors: real shooting stars crossing the sky now and then, more of them while something is failing
  { const A = W.met.geometry.attributes, P = A.position, C = A.color, Z = A.size, anyBad = [...nodes.values()].some(o => o.st === 'bad');
    W.meteors.forEach((m, k) => { const b = k * 24; if (!m.on) { m.next -= dt * (anyBad ? 2 : 1); if (m.next <= 0) { const a = Math.random() * Math.PI * 2, el = .25 + Math.random() * .5, R = 520 + Math.random() * 200;
          m.p = new THREE.Vector3(Math.cos(a) * Math.cos(el) * R, Math.sin(el) * R, Math.sin(a) * Math.cos(el) * R); m.v = new THREE.Vector3(-Math.sin(a), -.35 - Math.random() * .3, Math.cos(a)).normalize().multiplyScalar(260 + Math.random() * 200); m.age = 0; m.life = .9 + Math.random() * .8; m.on = true; } }
      if (!m.on) { for (let j = 0; j < 24; j++) P.setXYZ(b + j, 0, -1e5, 0); return; } m.age += dt; if (m.age > m.life) { m.on = false; m.next = 1.5 + Math.random() * 5; return; } const fade = Math.sin(m.age / m.life * Math.PI);
      for (let j = 0; j < 24; j++) { _p.copy(m.p).addScaledVector(m.v, m.age - j * .006); P.setXYZ(b + j, _p.x, _p.y, _p.z); const f = fade * Math.pow(1 - j / 24, 1.4); C.setXYZ(b + j, .85 * f, .92 * f, f); Z.setX(b + j, 3.2 * (1 - j / 30)); } });
    P.needsUpdate = C.needsUpdate = Z.needsUpdate = true; }
  // follow the page inspector's selection
  const f = window.SysGraph && SysGraph.focus; if (f !== W.lastF) { W.lastF = f; const o = f && nodes.get(f); if (o && W.sel !== o) W.select(o, true); else if (!f && W.sel) W.select(null); }
  const bad = [...nodes.values()].filter(o => o.st === 'bad').length, warn = [...nodes.values()].filter(o => o.st === 'warn').length;
  W.status(`${nodes.size} things · ${bad ? `<b class="tr">${bad} failing</b>` : 'none failing'}${warn ? ` · ${warn} warning` : ''} · ${(err * 100).toFixed(2)}% errors`);
}

export function mount(container, sim) { if (sim) S = sim; if (!W) build(); W.mount(container, {}); W.sync = 0; }
window.SreWorld = { mount, W: () => W };
