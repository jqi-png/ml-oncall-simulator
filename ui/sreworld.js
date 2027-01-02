/* Area XVI · SRE deck world: the live system graph as asteroid belts to float through.
 * Nodes keep the force layout of the 3D / Layers graph (SysGraph.pos), so the map is the one you know; each node is a
 * small tumbling asteroid (mesh-processed rock variants, ui/meshops.js, drawn instanced) with a glow in its status
 * colour, and each cluster trails a belt of dust around it. Requests are shooting stars with fading tails (red ones
 * failed); a Geminid-like shower streams from one radiant, heavier while something fails; a ring drains with the
 * error budget. Fly with W A S D (the way you face), drag to look around. Picking a rock selects it in the inspector,
 * and the inspector's selection flies the camera there.
 */
import { THREE, createWorld, esc, hash, glow, stars } from './world3d.js';
import { weld, subdivide, displace, relax, sphericalUV, fbm3 } from './meshops.js';
import { texSet, nebulaSky } from './texgen.js';

const BAD = '#ff3b30', WARN = '#ffb020', OFF = '#5a6270', SC = .3, VAR = 6, CAP = 3200, DUST = 7000, TRAIL = 7, DEB = 900;
let W = null, G = null, S = () => null;
const nodes = new Map(), belts = new Map();
const tmpC = new THREE.Color(), rockC = new THREE.Color('#8a8580'), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _m = new THREE.Matrix4(), _ax = new THREE.Vector3();

// soft additive star points with per-point size and colour (brightness baked into the colour)
const STAR_V = `attribute float size; attribute vec3 color; varying vec3 vC; uniform float px; void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = size*px*(320./max(1., -mv.z)); gl_Position = projectionMatrix*mv; }`;
const STAR_F = `varying vec3 vC; void main(){ vec2 d = gl_PointCoord - .5; float r2 = dot(d, d)*4.; float a = exp(-r2*9.)*1.3 + exp(-r2*2.2)*.25; vec2 ax = abs(d); float spike = exp(-ax.x*60.)*exp(-ax.y*5.) + exp(-ax.y*60.)*exp(-ax.x*5.); a += spike*.35; if (a < .01) discard; gl_FragColor = vec4(vC*a, 1.); }`;
function starCloud(scene, n) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-1e5), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { px: { value: Math.min(devicePixelRatio || 1, 2) } }, vertexShader: STAR_V, fragmentShader: STAR_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); m.frustumCulled = false; scene.add(m); return m; }

// a few asteroid shapes: a subdivided icosahedron, noise-displaced, relaxed (Taubin) and stretched
function rockGeo(k) { let g = subdivide(weld(new THREE.IcosahedronGeometry(1, 1)), 2); const cr = Array.from({ length: 5 }, (_, i) => new THREE.Vector3().randomDirection());
  // lumpy body, then a few impact craters (a bowl with a raised rim), then a light relax
  displace(g, (x, y, z) => { const p = new THREE.Vector3(x, y, z).normalize(); let d = fbm3(x * 1.4 + k * 7, y * 1.4, z * 1.4, 4) * .7 + fbm3(x * 6 + k, y * 6, z * 6, 2) * .07; for (const c of cr) { const a = p.angleTo(c) / (.35 + (k % 3) * .08); if (a < 1.4) d += a < 1 ? -.16 * (1 - a * a) : .06 * Math.sin((a - 1) / .4 * Math.PI); } return d; }); relax(g, 1);
  g.scale(1, .65 + .3 * ((k * .37) % 1), .8 + .2 * ((k * .61) % 1)); sphericalUV(g, .6); g.computeVertexNormals(); return g; }

function build() {
  W = createWorld({ id: 'sworld', title: 'System belts', home: { p: new THREE.Vector3(0, 160, 520), q: new THREE.Vector3(0, 0, 0) }, bg: '#03050b', fog: .0009, maxD: 1400, minD: 6, spin: .2, exposure: 1.15, freeFly: true, moveSpeed: 60, pad: true,
    bloom: { strength: .85, radius: .6, threshold: .55 }, find: 'Find a service, pod, GPU or rule',
    help: 'W A S D (or the pad) to fly toward where you look · Q / E down and up · drag to look around · click a rock to inspect it',
    legend: '<span><i style="background:#ffd166"></i>healthy (cluster colour)</span><span><i style="background:#ffb020"></i>warning</span><span><i style="background:#ff3b30"></i>failing</span><span><i style="background:#fff3d6"></i>request</span><span><i style="background:#ff3b30"></i>failed request</span><span>ring = error budget left</span>',
    tip: o => `<b>${esc(o.name)}</b>${o.info ? '<br>' + esc(o.info) : ''}`, card: o => `<h4>${esc(o.name)}</h4>`,
    tour: [['Edge', 'Card clients and the API gateway: where every request starts.', () => focusOf('edge')], ['Serving and GPUs', 'The model servers and the inference fleet, the densest belt.', () => focusOf('gpu')],
      ['Training', 'The training fleet and its fabric.', () => focusOf('train')], ['Data', 'The lake and the feature pipelines feeding the model.', () => focusOf('lake')],
      ['Guards', 'Security layers and alert rules. A firing rule burns amber or red.', () => focusOf('obs')], ['Control plane', 'Agent loops and incidents.', () => focusOf('agents')]],
    onPick: h => { if (window.SysGraph) SysGraph.select(h ? h.ref.id : null); },
    // the same RPG layer as the ML sun: a ship where you look, E to inspect, F to scan, the live incident as a quest
    rpg: { deck: 'sre', noun: 'Belt Runner', hue: '#9fd8ff', size: 1, reach: 14, scaleRef: 70,
      sim: () => { const s = S() || {}; return { M: { scen: s.scen, started: s.sAt, resolved: s.pm ? { grade: s.pm.g, mins: Math.round(s.pm.mttr || 0) } : null, acts: s.acts || [] }, SC: window.__SC ? window.__SC() : {}, hint: () => window.__hint ? window.__hint() : '' }; },
      clamp: p => p,
      objects: () => { const out = []; for (const o of nodes.values()) if (o.dense < 2 || o.st === 'bad' || o.st === 'warn' || W.sel === o) out.push({ key: 'node:' + o.ref.id, name: o.name, pos: o.pos, hot: o.st === 'bad', o }); return out; },
      scan: o => { const i = window.SysGraph && SysGraph.info(o.ref.id); if (!i) return { title: o.name, lines: [o.st] }; const nb = (i.nbrs || []).filter(n => n.st !== 'ok');
        return { title: `${i.label} · ${SysGraph.clusters[i.cl] ? SysGraph.clusters[i.cl].name : i.cl}`, clue: o.st !== 'ok' ? `${i.label} is ${o.st === 'bad' ? 'failing' : 'warning'}` : '',
          lines: [`status ${i.st}`, ...(i.info || []).filter(Boolean).slice(0, 5), `${(i.nbrs || []).length} connections${nb.length ? `, ${nb.length} unhealthy: ${nb.slice(0, 3).map(n => n.label).join(', ')}` : ''}`] }; } } });
  const { scene, tex } = W; scene.background = nebulaSky({ seed: 9, tintA: [120, 170, 255], tintB: [255, 120, 90] }); scene.backgroundIntensity = .5; stars(scene, tex, 2200, 1100, '#cfe0ff');
  scene.add(new THREE.HemisphereLight('#8fb0ff', '#0a0810', .5)); const key = new THREE.DirectionalLight('#ffe4c0', 3); key.position.set(-300, 400, 200); scene.add(key); const rim = new THREE.DirectionalLight('#7fb0ff', 1.2); rim.position.set(300, -100, -300); scene.add(rim); scene.add(new THREE.AmbientLight('#ffffff', .12));
  // instanced asteroids, one mesh per shape
  const rock = texSet('rock'), mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, metalness: .05, map: rock.map, normalMap: rock.normalMap, normalScale: new THREE.Vector2(1.2, 1.2) });
  W.rocks = Array.from({ length: VAR }, (_, k) => { const m = new THREE.InstancedMesh(rockGeo(k + 1), mat, CAP); m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.setColorAt(0, rockC); m.userData.objs = []; scene.add(m); W.hits.push(m); return m; });
  // belts of dust, one per cluster
  W.debris = Array.from({ length: VAR }, (_, k) => { const m = new THREE.InstancedMesh(W.rocks[k].geometry, mat, DEB); m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.setColorAt(0, rockC); scene.add(m); return m; });
  W.dbs = Array.from({ length: DEB * VAR }, (_, i) => ({ v: i % VAR, a: Math.random() * Math.PI * 2, r: .55 + Math.random() * .75, h: (Math.random() - .5) * (Math.random() < .85 ? .14 : .35), s: .25 + Math.pow(Math.random(), 3) * 1.6, ax: new THREE.Vector3().randomDirection(), w: Math.random() * .6, sh: new THREE.Vector3(.7 + Math.random() * .6, .6 + Math.random() * .5, .7 + Math.random() * .6), g: .45 + Math.random() * .35 }));
  W.dust = starCloud(scene, DUST); W.dseed = Array.from({ length: DUST }, () => [Math.random() * Math.PI * 2, .75 + Math.random() * .6, (Math.random() - .5) * (Math.random() < .8 ? .12 : .4), .3 + Math.random() * .7, .02 + Math.random() * .05]);
  for (const [k, c] of Object.entries(SysGraph.clusters)) { const g = glow(tex, c.c, 60, .07); scene.add(g); belts.set(k, { c: new THREE.Vector3(), r: 20, n: 0, col: new THREE.Color(c.c), glow: g, tilt: new THREE.Quaternion().setFromEuler(new THREE.Euler((hash(k) - .5) * .9, hash(k + 'y') * 6, (hash(k + 'z') - .5) * .9)), lab: W.label('grp', c.name, new THREE.Vector3(), { far: 1400, when: () => true }), worst: 'ok' }); }
  // the error-budget ring
  W.track = new THREE.Mesh(new THREE.TorusGeometry(1, .0025, 8, 256), new THREE.MeshBasicMaterial({ color: '#27313d', transparent: true, opacity: .6 })); W.track.rotation.x = Math.PI / 2; scene.add(W.track);
  W.budget = { arcM: new THREE.MeshBasicMaterial({ color: '#58e0a0' }), arc: null, v: -1 }; W.budgetLab = W.label('zone', 'error budget', new THREE.Vector3(), { far: 2000, when: () => true });
  // traffic
  W.struct = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#8fb4ff', transparent: true, opacity: .08, blending: THREE.AdditiveBlending, depthWrite: false })); scene.add(W.struct);
  W.flowL = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ffd9a0', transparent: true, opacity: .14, blending: THREE.AdditiveBlending, depthWrite: false })); scene.add(W.flowL);
  const PK = 2000; W.pk = starCloud(scene, PK * TRAIL); W.PK = PK; W.pkt = []; W.nstar = starCloud(scene, CAP);
  // a meteor shower: all meteors travel parallel, away from one radiant, so they seem to burst from one point of the sky
  W.radiant = new THREE.Vector3(.35, .8, -.48).normalize(); W.met = starCloud(scene, 10 * 24); W.meteors = Array.from({ length: 10 }, () => ({ on: false, next: Math.random() * 3 }));
  W.fit = false; W.onFrame(frame);
}
function focusOf(cl) { const B = belts.get(cl) || belts.values().next().value; const q = B.c.clone(); return { q, p: q.clone().add(new THREE.Vector3(0, B.r * .6 + 20, B.r * 1.6 + 40)) }; }

// keep rocks in step with the graph and its layout
function sync() { if (!window.SysGraph || !SysGraph.graph) return; G = SysGraph.graph; const L = SysGraph.pos; if (!G || !G.N || !L || L.X.length !== G.N.length) return; const seen = new Set(), per = {};
  G.N.forEach(n => { per[n.cl] = (per[n.cl] || 0) + 1; });
  G.N.forEach((n, i) => { seen.add(n.id); let o = nodes.get(n.id);
    if (!o) { const v = Math.floor(hash(n.id) * VAR); o = W.add({ ref: { kind: 'node', id: n.id }, name: n.label, cl: n.cl, col: new THREE.Color(SysGraph.clusters[n.cl] ? SysGraph.clusters[n.cl].c : '#ffffff'), v, pos: new THREE.Vector3(L.X[i] * SC, -L.Y[i] * SC, (L.Z[i] || 0) * SC), tgt: new THREE.Vector3(),
        spin: new THREE.Vector3(hash(n.id + 'a') - .5, hash(n.id + 'b') - .5, hash(n.id + 'c') - .5).normalize(), w: .2 + hash(n.id + 'w') * .8, ph: hash(n.id + 'p') * 6, focus: () => ({ q: o.pos.clone(), p: o.pos.clone().add(new THREE.Vector3(0, 4 + o.sz * 2, 8 + o.sz * 5)) }) });
      o.lab = W.label('tab', n.label, new THREE.Vector3(), { far: 90, hot: () => o.st === 'bad' && o.dense < 2, when: () => W.showLabels && o.dense < 1 }); o.lab.obj = o; nodes.set(n.id, o); }
    o.i = i; o.st = n.st; o.name = n.label; o.info = (n.info || []).filter(Boolean)[0] || ''; const tot = per[n.cl]; o.dense = tot > 400 ? 2 : tot > 60 ? 1 : 0;
    o.sz = Math.max(.9, Math.min(5, n.r / 3.5)) * (o.dense === 2 ? .75 : 1); o.tgt.set(L.X[i] * SC, -L.Y[i] * SC, (L.Z[i] || 0) * SC); });
  for (const [id, o] of nodes) if (!seen.has(id)) { W.remove(x => x === o); nodes.delete(id); }
  // belts: centre and spread of each cluster
  for (const B of belts.values()) { B.c.set(0, 0, 0); B.n = 0; B.r = 0; } for (const o of nodes.values()) { const B = belts.get(o.cl); if (B) { B.c.add(o.tgt); B.n++; } }
  for (const B of belts.values()) if (B.n) B.c.divideScalar(B.n); for (const o of nodes.values()) { const B = belts.get(o.cl); if (B) B.r += o.tgt.distanceTo(B.c); }
  let lo = new THREE.Vector3(1e9, 1e9, 1e9), hi = new THREE.Vector3(-1e9, -1e9, -1e9); for (const B of belts.values()) { if (!B.n) continue; B.r = Math.max(12, B.r / B.n * 1.5); B.glow.position.copy(B.c); B.glow.scale.setScalar(B.r * 3.2); B.lab.pos.copy(B.c).y += B.r * .5 + 8; lo.min(B.c); hi.max(B.c); }
  const ctr = lo.clone().add(hi).multiplyScalar(.5), rad = Math.max(120, lo.distanceTo(hi) * .62);
  if (!W.fit) { W.fit = true; W.home = { p: ctr.clone().add(new THREE.Vector3(0, rad * .3, rad * 1.05)), q: ctr.clone() }; W.camera.position.copy(W.home.p); W.controls.target.copy(W.home.q); }
  W.track.position.set(ctr.x, lo.y - rad * .8, ctr.z); W.track.scale.setScalar(rad * 1.1);
  // traffic arcs and structure lines
  const sp = [], fp = [], a = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Vector3(); W.flows = [];
  for (const e of G.E) { const A = nodes.get(G.N[e.a].id), B = nodes.get(G.N[e.b].id); if (!A || !B) continue; a.copy(A.tgt); b.copy(B.tgt);
    if (e.k === 'flow') { const d = a.distanceTo(b); m.copy(a).lerp(b, .5); m.y += 4 + d * .18; const curve = new THREE.QuadraticBezierCurve3(a.clone(), m.clone(), b.clone()), pts = curve.getPoints(16); for (let i = 0; i < pts.length - 1; i++) fp.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
      if (e.w > 0) W.flows.push({ curve, w: e.w, path: A.cl === 'edge' || A.cl === 'path' || B.cl === 'gpu' || B.cl === 'path' }); }
    else if ((A.cl !== B.cl || per[A.cl] <= 200) && sp.length < 30000) sp.push(a.x, a.y, a.z, b.x, b.y, b.z); }
  W.struct.geometry.dispose(); W.struct.geometry = new THREE.BufferGeometry(); W.struct.geometry.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  W.flowL.geometry.dispose(); W.flowL.geometry = new THREE.BufferGeometry(); W.flowL.geometry.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  const tw = W.flows.reduce((s, f) => s + Math.log10(1 + f.w), 0) || 1, old = W.pkt; W.pkt = []; for (const f of W.flows) { const n = Math.max(1, Math.round(Math.log10(1 + f.w) / tw * W.PK * .9)); for (let i = 0; i < n && W.pkt.length < W.PK; i++) { const k = old[W.pkt.length]; W.pkt.push({ f, t: k ? k.t : Math.random(), v: .18 + Math.random() * .2, bad: false }); } }
  // error budget
  const bt = (document.getElementById('budget') || {}).textContent || '', bv = Math.max(0, Math.min(100, parseFloat(bt))) / 100;
  if (!isNaN(bv) && Math.abs(bv - W.budget.v) > .002) { W.budget.v = bv; if (W.budget.arc) { W.budget.arc.geometry.dispose(); W.budget.arc.removeFromParent(); }
    const arc = new THREE.Mesh(new THREE.TorusGeometry(1, .005, 10, 256, Math.max(.001, bv) * Math.PI * 2), W.budget.arcM); arc.rotation.x = Math.PI / 2; W.scene.add(arc); W.budget.arc = arc;
    W.budget.arcM.color.set(bv > .5 ? '#58e0a0' : bv > .2 ? WARN : BAD); W.budgetLab.el.textContent = `error budget ${(bv * 100).toFixed(1)}% left`; }
  if (W.budget.arc) { W.budget.arc.position.copy(W.track.position); W.budget.arc.scale.copy(W.track.scale); W.budgetLab.pos.copy(W.track.position).add(new THREE.Vector3(W.track.scale.x, 6, 0)); }
}

function insets() { const I = SysGraph.insets || {}, k = [I.l, I.t, I.r, I.b].join(); if (k === W.insK || !W.ui) return; W.insK = k; const h = W.ui.querySelector('.dwhud'), L = W.ui.querySelector('.dwleg'); if (h) { h.style.left = (I.l || 0) + 12 + 'px'; h.style.top = (I.t || 0) + 58 + 'px'; h.style.right = (I.r || 0) + 12 + 'px'; } if (L) { L.style.left = (I.l || 0) + 12 + 'px'; L.style.bottom = (I.b || 0) + 8 + 'px'; } const pd = W.ui.querySelector('.dwpad'); if (pd) pd.style.bottom = (I.b || 0) + 10 + 'px'; const rq = W.ui.querySelector('.rq'), rx = W.ui.querySelector('.rxp'); if (rq) { rq.style.left = (I.l || 0) + 12 + 'px'; rq.style.top = (I.t || 0) + 140 + 'px'; } if (rx) rx.style.bottom = (I.b || 0) + 104 + 'px'; }

function frame(dt, t, now) { insets(); if (!W.sync || now - W.sync > 700) { W.sync = now; try { sync(); } catch (e) { console.error(e); } }
  const s = S() || {}, err = s.m ? s.m.err || 0 : 0, speed = s.speed === 0 ? .3 : 1, k = Math.min(1, dt * 2.5);
  for (const B of belts.values()) B.worst = 'ok';
  // asteroids: drift to their layout position, tumble, take the status colour
  const cnt = new Array(VAR).fill(0); let si = 0; const NS = W.nstar.geometry.attributes;
  for (const o of nodes.values()) { o.pos.lerp(o.tgt, k); const bad = o.st === 'bad', warn = o.st === 'warn', off = o.st === 'off' || o.st === 'idle', pulse = bad ? .5 + .5 * Math.sin(t * 6) : warn ? .5 + .5 * Math.sin(t * 2.6) : 0, hl = W.sel === o || W.hover === o;
    const R = W.rocks[o.v], j = cnt[o.v]++; if (j >= CAP) continue; _q.setFromAxisAngle(o.spin, t * o.w + o.ph); o.sh = o.sh || new THREE.Vector3(.75 + hash(o.ref.id + 'x') * .6, .6 + hash(o.ref.id + 'y') * .5, .75 + hash(o.ref.id + 'z') * .5); _s.copy(o.sh).multiplyScalar(o.sz * (hl ? 1.25 : 1)); _m.compose(o.pos, _q, _s); R.setMatrixAt(j, _m); R.userData.objs[j] = o;
    tmpC.set(bad ? BAD : warn ? WARN : off ? OFF : o.col); o.stc = o.stc || new THREE.Color(); o.stc.copy(tmpC); R.setColorAt(j, rockC.clone().lerp(tmpC, bad || warn ? .55 + pulse * .3 : off ? .05 : .3));
    // a glow at the rock in its status colour: faint for healthy rocks, burning for failing ones
    const tw = .7 + .3 * Math.sin(t * (1.3 + (o.i % 7) * .37) + o.i), g = (bad ? 1.5 + .8 * Math.sin(t * 6) : warn ? 1 : off ? 0 : .09) * tw * (hl ? 6 : 1);
    if (si < CAP) { NS.position.setXYZ(si, o.pos.x, o.pos.y, o.pos.z); NS.color.setXYZ(si, tmpC.r * g, tmpC.g * g, tmpC.b * g); NS.size.setX(si, o.sz * (bad ? 5 : warn ? 3.6 : 2.2)); si++; }
    o.lab.pos.copy(o.pos).y += o.sz * 1.6 + .8; const B = belts.get(o.cl); if (B) { if (bad) B.worst = 'bad'; else if (warn && B.worst !== 'bad') B.worst = 'warn'; } }
  W.rocks.forEach((R, v) => { R.count = Math.min(CAP, cnt[v]); R.instanceMatrix.needsUpdate = true; if (R.instanceColor) R.instanceColor.needsUpdate = true; R.userData.objs.length = R.count; });
  for (; si < CAP; si++) NS.position.setXYZ(si, 0, -1e5, 0); NS.position.needsUpdate = NS.color.needsUpdate = NS.size.needsUpdate = true;
  // debris asteroids filling each belt (not data, just the belt): tumbling, slowly orbiting the cluster
  { const list = [...belts.values()].filter(B => B.n), dc = new Array(VAR).fill(0), per = Math.floor(W.dbs.length / Math.max(1, list.length));
    list.forEach((B, bi) => { for (let j = 0; j < per; j++) { const d = W.dbs[bi * per + j], M = W.debris[d.v], n = dc[d.v]++; if (n >= DEB) continue; const a = d.a + t * .03 / d.r;
      _p.set(Math.cos(a) * d.r * B.r, d.h * B.r, Math.sin(a) * d.r * B.r).applyQuaternion(B.tilt).add(B.c); _q.setFromAxisAngle(d.ax, t * d.w); _s.copy(d.sh).multiplyScalar(d.s * Math.max(.6, B.r / 40)); _m.compose(_p, _q, _s); M.setMatrixAt(n, _m); M.setColorAt(n, tmpC.copy(rockC).multiplyScalar(d.g).lerp(B.col, .12)); } });
    W.debris.forEach((M, v) => { M.count = Math.min(DEB, dc[v]); M.instanceMatrix.needsUpdate = true; if (M.instanceColor) M.instanceColor.needsUpdate = true; }); }
  // belt dust orbiting each cluster, tinted by the belt's worst status
  { const A = W.dust.geometry.attributes, list = [...belts.values()].filter(B => B.n), per = Math.floor(DUST / Math.max(1, list.length));
    list.forEach((B, bi) => { tmpC.copy(B.worst === 'bad' ? new THREE.Color(BAD) : B.worst === 'warn' ? new THREE.Color(WARN) : B.col);
      for (let j = 0; j < per; j++) { const i = bi * per + j, [a0, rr, hh, br, sz] = W.dseed[i], a = a0 + t * .05 / rr; _p.set(Math.cos(a) * rr * B.r, hh * B.r, Math.sin(a) * rr * B.r).applyQuaternion(B.tilt).add(B.c); A.position.setXYZ(i, _p.x, _p.y, _p.z); const f = br * (B.worst === 'ok' ? .4 : .7); A.color.setXYZ(i, tmpC.r * f, tmpC.g * f, tmpC.b * f); A.size.setX(i, sz * B.r * .08 + .6); } });
    for (let i = list.length * per; i < DUST; i++) A.position.setXYZ(i, 0, -1e5, 0); A.position.needsUpdate = A.color.needsUpdate = A.size.needsUpdate = true; }
  // requests as shooting stars along their arcs
  { const A = W.pk.geometry.attributes, P = A.position, C = A.color, Z = A.size, v = new THREE.Vector3();
    for (let i = 0; i < W.PK; i++) { const q = W.pkt[i], b = i * TRAIL; if (!q) { for (let j = 0; j < TRAIL; j++) P.setXYZ(b + j, 0, -1e5, 0); continue; } q.t += dt * q.v * speed; if (q.t >= 1) { q.t -= 1; q.bad = q.f.path && Math.random() < err * 3; }
      const cr = q.bad ? [1, .22, .16] : [1, .93, .8];
      for (let j = 0; j < TRAIL; j++) { const tt = q.t - j * .012; if (tt < 0) { P.setXYZ(b + j, 0, -1e5, 0); continue; } q.f.curve.getPoint(tt, v); P.setXYZ(b + j, v.x, v.y, v.z); const f = Math.pow(1 - j / TRAIL, 1.6) * (q.bad ? 1.2 : .55); C.setXYZ(b + j, cr[0] * f, cr[1] * f, cr[2] * f); Z.setX(b + j, (j ? .8 : 1.6) * (1 - j / TRAIL * .6) * (q.bad ? 1.4 : 1)); } }
    P.needsUpdate = C.needsUpdate = Z.needsUpdate = true; }
  // the shower: meteors start up-radiant of the camera and streak away from the radiant
  { const A = W.met.geometry.attributes, P = A.position, C = A.color, Z = A.size, anyBad = [...belts.values()].some(B => B.worst === 'bad'), cam = W.camera.position, u = _ax.set(0, 1, 0).cross(W.radiant).normalize(), w2 = W.radiant.clone().cross(u);
    W.meteors.forEach((m, n) => { const b = n * 24; if (!m.on) { m.next -= dt * (anyBad ? 2.5 : 1); if (m.next <= 0) { const a = Math.random() * Math.PI * 2, d = 40 + Math.random() * 260;
          m.p = cam.clone().addScaledVector(W.radiant, 160 + Math.random() * 200).addScaledVector(u, Math.cos(a) * d).addScaledVector(w2, Math.sin(a) * d); m.v = W.radiant.clone().multiplyScalar(-(320 + Math.random() * 220)); m.age = 0; m.life = .6 + Math.random() * .7; m.on = true; } }
      if (!m.on) { for (let j = 0; j < 24; j++) P.setXYZ(b + j, 0, -1e5, 0); return; } m.age += dt; if (m.age > m.life) { m.on = false; m.next = .8 + Math.random() * 3.5; return; } const fade = Math.sin(m.age / m.life * Math.PI);
      for (let j = 0; j < 24; j++) { _p.copy(m.p).addScaledVector(m.v, m.age - j * .006); P.setXYZ(b + j, _p.x, _p.y, _p.z); const f = fade * Math.pow(1 - j / 24, 1.4); C.setXYZ(b + j, .85 * f, .92 * f, f); Z.setX(b + j, 3 * (1 - j / 30)); } });
    P.needsUpdate = C.needsUpdate = Z.needsUpdate = true; }
  // selection both ways: a pick here (click, or E on the ship) opens the page inspector, and the inspector's choice flies the camera
  // the layout keeps settling, so the camera rides along with the selected rock instead of losing it
  if (W.sel && W.sel.pos && W.sel === W.lastSel && W.selAt) { const d = W.sel.pos.clone().sub(W.selAt); if (d.lengthSq() > 1e-6 && d.lengthSq() < 400) { if (W.fly) { W.fly.p1.add(d); W.fly.q1.add(d); } else { W.camera.position.add(d); W.controls.target.add(d); } } }
  W.selAt = W.sel && W.sel.pos ? W.sel.pos.clone() : null;
  if (W.sel !== W.lastSel) { W.lastSel = W.sel; if (W.sel && W.sel.ref && window.SysGraph && SysGraph.focus !== W.sel.ref.id) { SysGraph.select(W.sel.ref.id); W.lastF = W.sel.ref.id; } }
  const f = window.SysGraph && SysGraph.focus; if (f !== W.lastF) { W.lastF = f; const o = f && nodes.get(f); if (o && W.sel !== o) W.select(o, true); else if (!f && W.sel) W.select(null); }
  let bad = 0, warn = 0; for (const o of nodes.values()) { if (o.st === 'bad') bad++; else if (o.st === 'warn') warn++; }
  W.status(`${nodes.size} rocks · ${bad ? `<b class="tr">${bad} failing</b>` : 'none failing'}${warn ? ` · ${warn} warning` : ''} · ${(err * 100).toFixed(2)}% errors`);
}

// take the keyboard, so W A S D fly instead of typing into the console
function grab() { if (!W) return; const a = document.activeElement; if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) a.blur(); W.renderer.domElement.focus({ preventScroll: true }); }
export function mount(container, sim) { if (sim) S = sim; if (!W) build(); W.mount(container, {}); W.sync = 0; setTimeout(grab, 50); }
window.SreWorld = { mount, grab, W: () => W };
