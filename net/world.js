/* Area XVI · NET deck: three universes of solar systems (three.js via ui/world3d.js).
 * Office network: every subnet in IPAM is a solar system; its gateway is the star, each address in use a planet
 * on an orbit set by its host number, coloured by interface state and by whether the reachability probes to it pass.
 * Edge: one system per anycast region (198.51.100.0/24 is announced from every POP); the region is the star, its
 * POPs and origins are planets; the edge reverse proxy is a ring station between the POPs and the origins, one beam
 * per route. Customers: one system per customer; its distribution, certificate, WAF, proxy routes and data feeds orbit it.
 * Tunnels are wormholes between systems, in the same universe or across them: IPsec, WireGuard, GRE, VXLAN.
 * Everything is read from NetSim.M, NetDev and NetTun on every sync. window.NetWorld = { mount }
 */
import { THREE, createWorld, esc, hash, glow, stars } from '../ui/world3d.js';
import { NOISE, PLASMA, coronaPlane, lensFlare } from '../ui/sunfx.js';

const UNI = { lan: { name: 'Office network', c: new THREE.Vector3(0, 0, 0), neb: '#2a6cff', star: '#8fd8ff' }, edge: { name: 'Edge & origins', c: new THREE.Vector3(1100, 80, -200), neb: '#ff5aa0', star: '#ffc46b' }, cust: { name: 'Customers', c: new THREE.Vector3(480, -60, -1050), neb: '#3ce0a0', star: '#c9f5ff' } };
const OK = '#58d6c9', WARN = '#ffc46b', BAD = '#ff5a6e', OFF = '#7d8ba0';
const CUSTC = { northwind: '#6cf0ff', helios: '#9b8cff', kestrel: '#7ee0a1', orbital: '#ffc46b', marlow: '#ff8ab4', quanta: '#ff9a5c' };
const REGN = { na: 'North America', eu: 'Europe', ap: 'Asia-Pacific' };
const Net = () => window.NetSim, M = () => window.NetSim.M, D = () => window.NetDev, Tn = () => window.NetTun;
const abbr = n => n.replace(/^([A-Z][a-z])[A-Za-z-]*/, '$1');
let W = null;

function build() {
  const tU = { value: 0 };
  W = createWorld({ id: 'nw', title: 'Network universes', bg: '#02030a', exposure: 1.2, far: 9000, bloom: { strength: .9, radius: .5, threshold: .72 }, home: { p: new THREE.Vector3(520, 760, 560), q: new THREE.Vector3(520, -40, -400) }, minD: 10, maxD: 2600, spin: .15, freeFly: true, moveSpeed: 60,
    find: 'Find a subnet, host, POP, customer or tunnel', card, tip, fn,
    buttons: Object.entries(UNI).map(([k, u]) => `<button type="button" class="sm" data-wfn="uni" data-arg="${k}">${esc(u.name)}</button>`).join(''),
    legend: `<span><i class="p" style="background:#d8fff6"></i>cache hit returning</span><span><i class="p" style="background:${ATK}"></i>attack</span><span><i style="background:${OK}"></i>up / healthy</span><span><i style="background:${WARN}"></i>degraded</span><span><i style="background:${BAD}"></i>down</span><span><i style="background:${OFF}"></i>standby / shut</span><span>tubes between systems are tunnels</span>`,
    help: 'Drag to orbit · scroll to zoom · W A S D to fly your ship · E inspect · F scan (runs the real console tool) · pick a universe above',
    rpg: { deck: 'net', noun: 'Netrunner', hue: '#7fe8ff', size: 2.2, reach: 26, scaleRef: 90, sim: () => ({ M: M(), SC: Net().SC, hint: () => Net().hint() }),
      objects: () => W.objs.filter(x => x.name && x.ref.kind !== 'host' || (x.ref.kind === 'host' && x.st !== 'ok')).map(x => ({ key: x.ref.kind + ':' + x.ref.id, name: x.name, pos: x.focus().q, hot: isHot(x), o: x })),
      scan: o => scanNet(o) },
    tour: [['Three universes', 'The office network, the edge with its origins, and the customers each live in their own universe. Tunnels are the wormholes between them.', () => ({ p: new THREE.Vector3(560, 900, 900), q: new THREE.Vector3(520, 0, -420) })],
      ['Subnets are solar systems', 'In the office network every subnet is a system: the gateway is the star, every address in use is a planet, and its orbit is its host number.', () => uniView('lan')],
      ['Tunnels', 'WireGuard, IPsec, GRE and VXLAN tunnels are wormholes. A down tunnel flickers red; the scrubbing tunnel waits grey until traffic is diverted.', () => ({ p: new THREE.Vector3(700, 260, 260), q: new THREE.Vector3(600, 20, -300) })],
      ['The edge', 'Each anycast region is a system with its POPs and origins as planets. The ring station is the reverse proxy: every beam is a route from a customer\'s host to an upstream pool.', () => uniView('edge')],
      ['Customers', 'Each customer is a star with its distribution, certificate, WAF, proxy routes and data feeds in orbit.', () => uniView('cust')]] });
  const { scene, tex } = W;
  scene.add(new THREE.AmbientLight('#ffffff', .55));
  W.gal = []; for (const [k, u] of Object.entries(UNI)) { stars(scene, tex, 500, 420, u.star, u.c); W.gal.push(galaxy(scene, tex, u.c, u.neb, k === 'edge' ? 420 : 330, k === 'lan' ? 2 : k === 'edge' ? 3 : 4, hash(k) * 6)); const n1 = glow(tex, u.neb, 900, .16), n2 = glow(tex, u.neb, 420, .12); n1.position.copy(u.c).add(new THREE.Vector3(-60, -40, -120)); n2.position.copy(u.c).add(new THREE.Vector3(120, 30, 60)); scene.add(n1, n2);
    const L = W.label('grp', u.name, u.c.clone().add(new THREE.Vector3(0, 170, 0)), { far: 4000 }); }
  for (let i = 0; i < 14; i++) { const d = new THREE.Vector3().randomDirection().multiplyScalar(2600 + Math.random() * 1200), gx = glow(tex, ['#9b8cff', '#6cf0ff', '#ff8ab4', '#ffd28a'][i % 4], 120 + Math.random() * 260, .18); gx.position.copy(d).add(new THREE.Vector3(520, 0, -420)); gx.scale.y *= .35; scene.add(gx); }
  stars(scene, tex, 2600, 3600, '#9fb4ff');
  Object.assign(W, { tU, lanes: [], sys: new Map(), tubes: new Map(), key: '', sync: 0, st: {} });
  const PN = 1400, pp = new Float32Array(PN * 3).fill(-1e5), pc = new Float32Array(PN * 3), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pp, 3)); g.setAttribute('color', new THREE.BufferAttribute(pc, 3));
  W.pk = new THREE.Points(g, new THREE.PointsMaterial({ size: 11, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); W.pk.frustumCulled = false; scene.add(W.pk);
  W.pkt = Array.from({ length: PN }, () => ({ on: false })); W.spawn = 0; W.flash = [];
  W.onFrame(frame);
}
// ------------------------------------------------------------ galaxies, heliospheres, hyperlanes
const STAR_V = 'varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }';
// each star: the shared plasma photosphere, re-tinted to the star's status colour (luminance keeps the ramp's contrast)
const STAR_F = `uniform vec3 col; uniform float t; uniform float seed; varying vec3 vP; varying vec3 vN; varying vec3 vV; ${NOISE} ${PLASMA}
  void main(){ vec3 p = normalize(vP); float mu = max(dot(vN, vV), 0.); vec3 c = plasma(p, t, mu, seed); float L = dot(c, vec3(.3, .55, .15));
    vec3 k = col; gl_FragColor = vec4(mix(k*L*2.2, vec3(1., .95, .85)*L*1.4, smoothstep(.45, .9, L)), 1.); }`;
const BUB_F = `uniform vec3 col; uniform float a; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.-abs(dot(vN,vV)), 2.6); gl_FragColor = vec4(col*f*a, f*a); }`;
const BUB_V = 'varying vec3 vN; varying vec3 vV; void main(){ vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }';
function galaxy(scene, tex, c, color, R, arms, seed) { const n = 9000, p = new Float32Array(n * 3), cl = new Float32Array(n * 3), base = new THREE.Color(color), core = new THREE.Color('#fff4e0'), tmp = new THREE.Color();
  for (let i = 0; i < n; i++) { const k = Math.pow(Math.random(), .7), r = 30 + k * R, arm = Math.floor(Math.random() * arms), a = arm / arms * Math.PI * 2 + r / R * 3.4 + (Math.random() - .5) * (.55 + .4 * (1 - k)) + seed, y = (Math.random() - .5) * (40 * (1 - k) + 8);
    p.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3); tmp.copy(core).lerp(base, Math.min(1, k * 1.6)).multiplyScalar(.5 + Math.random() * .6); cl.set([tmp.r, tmp.g, tmp.b], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 3.2, map: tex, vertexColors: true, transparent: true, opacity: .55, depthWrite: false, blending: THREE.AdditiveBlending })); pts.position.copy(c).add(new THREE.Vector3(0, -30, 0)); pts.rotation.x = .08; scene.add(pts);
  const core1 = glow(tex, '#fff1d6', 160, .35); core1.position.copy(pts.position); scene.add(core1); return pts; }
function helio(S, rad) { const m = new THREE.ShaderMaterial({ uniforms: { col: { value: new THREE.Color(S.col) }, a: { value: .5 } }, vertexShader: BUB_V, fragmentShader: BUB_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide });
  const b = new THREE.Mesh(new THREE.SphereGeometry(rad, 48, 32), m); S.root.add(b); S.bub = b;
  const n = 420, p = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, r = rad * (.78 + Math.random() * .1); p.set([Math.cos(a) * r, (Math.random() - .5) * 1.6, Math.sin(a) * r], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); const belt = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.3, map: W.tex, color: '#b9c8e6', transparent: true, opacity: .55, depthWrite: false, blending: THREE.AdditiveBlending })); S.root.add(belt); S.belt = belt; }
function lane(A, B, col, rate, kind) { const a = A.root ? A.root.position : A, b = B.root ? B.root.position : B, d = a.distanceTo(b), mid = a.clone().lerp(b, .5).add(new THREE.Vector3(0, d * .12 + 8, 0)), curve = new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone());
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(64)), new THREE.LineDashedMaterial({ color: col, dashSize: 6, gapSize: 5, transparent: true, opacity: .28, blending: THREE.AdditiveBlending, depthWrite: false })); line.computeLineDistances(); W.scene.add(line);
  const N = 40, pk = new Float32Array(N * 3), pc = new Float32Array(N * 3), pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pk, 3)); pg.setAttribute('color', new THREE.BufferAttribute(pc, 3));
  const pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 5, map: W.tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); pts.frustumCulled = false; W.scene.add(pts);
  const L = { A, B, curve, line, pts, col: new THREE.Color(col), rate, kind, p: Array.from({ length: N }, () => ({ on: false })), acc: 0 }; W.lanes.push(L); return L; }
function laneFrame(dt, run) { const v = new THREE.Vector3(), red = new THREE.Color(ATK), amb = new THREE.Color(WARN);
  for (const L of W.lanes) { const r = typeof L.rate === 'function' ? L.rate() : L.rate; L.acc += dt * run * r.n; const pa = L.pts.geometry.attributes.position, ca = L.pts.geometry.attributes.color;
    while (L.acc > 1) { L.acc--; const q = L.p.find(x => !x.on); if (!q) break; Object.assign(q, { on: true, k: 0, dir: Math.random() < (r.back ?? .5) ? -1 : 1, sp: .18 + Math.random() * .12, c: Math.random() < (r.bad || 0) ? red : Math.random() < (r.warn || 0) ? amb : L.col }); }
    L.p.forEach((q, i) => { if (!q.on) { pa.setXYZ(i, 0, -1e5, 0); return; } q.k += dt * q.sp * run; if (q.k >= 1) { q.on = false; pa.setXYZ(i, 0, -1e5, 0); return; } L.curve.getPoint(q.dir > 0 ? q.k : 1 - q.k, v); pa.setXYZ(i, v.x, v.y, v.z); ca.setXYZ(i, q.c.r, q.c.g, q.c.b); });
    pa.needsUpdate = ca.needsUpdate = true; L.line.material.opacity = r.bad > .3 ? .5 : .24; L.line.material.color.copy(r.bad > .3 ? red : r.warn > .3 ? amb : L.col); } }

const uniView = k => { const c = UNI[k].c; return { p: c.clone().add(k === 'edge' ? new THREE.Vector3(0, 430, 560) : new THREE.Vector3(0, 240, 330)), q: c.clone() }; };

// the lens flare follows the star nearest the camera, fading with distance and when it leaves the view
const WHITE = new THREE.Color('#ffffff'), _v = new THREE.Vector3();
function lensNear() { if (!W.lens) W.lens = lensFlare(W.scene, { core: 300 }); let best = null, bd = 1e9; for (const S of W.sys.values()) { const d = S.root.position.distanceTo(W.camera.position); if (d < bd) { bd = d; best = S; } }
  if (!best) { W.lens.set(0, 0); return W.lens.frame(W.camera); } _v.copy(W.camera.position).sub(best.root.position).normalize().multiplyScalar(best.sr * 1.15).add(best.root.position); W.lens.lf.position.copy(_v);
  const k = Math.max(0, 1 - bd / 700); W.lens.set(.3 * k, .25 * k); W.lens.frame(W.camera, W.renderer ? W.renderer.domElement.clientHeight || 900 : 900); }
// ------------------------------------------------------------ systems
function mkSystem(key, uni, pos, o) { const root = new THREE.Group(); root.position.copy(pos); W.scene.add(root);
  const sr = o.r || 6, mat = new THREE.ShaderMaterial({ uniforms: { col: { value: new THREE.Color(o.col) }, t: W.tU, seed: { value: hash(key) * 50 } }, vertexShader: STAR_V, fragmentShader: STAR_F }); mat.color = mat.uniforms.col.value; const star = new THREE.Mesh(new THREE.SphereGeometry(sr, 64, 48), mat), halo = glow(W.tex, o.col, sr * 7, .6), halo2 = glow(W.tex, o.col, sr * 18, .12);
  const cor = coronaPlane(sr, { size: 2.8, c1: o.col, c2: o.col, amp: .8, seed: hash(key) * 20 }); cor.material.uniforms.t = W.tU; root.add(star, halo, halo2, cor);
  const S = W.add({ ref: { kind: 'sys', id: key }, name: o.name, uni, root, star, halo, mat, cor, sr, hit: star, data: o.data, planets: [], col: o.col, st: 'ok', sub: o.sub,
    focus: () => ({ q: root.position.clone(), p: root.position.clone().add(new THREE.Vector3(0, 40 + sr * 4, 70 + sr * 6)) }) });
  S.lab = W.label('src', o.name, root.position.clone().add(new THREE.Vector3(0, sr + 7, 0)), { far: 1500, hot: () => S.st !== 'ok' }); S.lab.obj = S;
  if (o.sub) { S.lab2 = W.label('tab', o.sub, root.position.clone().add(new THREE.Vector3(0, sr + 3, 0)), { far: 260 }); }
  W.sys.set(key, S); return S; }
const helioAll = () => { for (const S of W.sys.values()) if (!S.bub) helio(S, Math.max(22, ...S.planets.map(P => P.r)) + 10); };
function mkPlanet(S, key, o) { const r = o.orbit, a0 = hash(key) * Math.PI * 2, tilt = (hash(key + 't') - .5) * .5, size = o.size || 1.6;
  const ring = new THREE.Mesh(new THREE.RingGeometry(r - .1, r + .1, 160), new THREE.MeshBasicMaterial({ color: '#8fb4ff', transparent: true, opacity: .2, side: THREE.DoubleSide })); ring.rotation.x = Math.PI / 2 + tilt; S.root.add(ring);
  const mat = new THREE.MeshStandardMaterial({ color: o.col || OK, emissive: o.col || OK, emissiveIntensity: .35, roughness: .6, metalness: .2 }), body = new THREE.Mesh(o.geo || new THREE.SphereGeometry(size, 40, 28), mat), g = glow(W.tex, o.col || OK, size * 5, .35);
  const piv = new THREE.Group(); piv.rotation.x = tilt; S.root.add(piv); piv.add(body); body.add(g);
  const P = W.add({ ref: { kind: o.kind || 'planet', id: key }, name: o.name, sys: S, body, mat, g, piv, ring, r, a: a0, w: o.w || (.35 / Math.sqrt(r)), hit: body, data: o.data, col: o.col, st: 'ok',
    focus: () => { const p = body.getWorldPosition(new THREE.Vector3()); return { q: p, p: p.clone().add(new THREE.Vector3(0, 10 + size * 3, 18 + size * 6)) }; } });
  P.lab = W.label('tab', o.name, new THREE.Vector3(), { far: 160 }); P.lab.obj = P; S.planets.push(P); return P; }
function layout() {
  W.remove(() => true); for (const S of W.sys.values()) if (S.lab2) W.dropLab(S.lab2); W.lanes.forEach(L => { L.line.removeFromParent(); L.pts.removeFromParent(); }); W.lanes = []; (W.beams || []).forEach(b => b.line.removeFromParent()); W.sys.clear(); W.tubes.clear();
  const m = M();
  // office network: one system per subnet
  const nets = D() ? D().ipam() : [], LC = UNI.lan.c;
  nets.forEach((n, i) => { const a = i / nets.length * Math.PI * 2 + .3, rr = 150, pos = LC.clone().add(new THREE.Vector3(Math.cos(a) * rr, (hash(n.net) - .5) * 40, Math.sin(a) * rr));
    const gw = Object.entries(n.used).find(([ip, nm]) => /Vl\d|Gi\d|Lo\d/.test(nm)) || Object.entries(n.used)[0], transit = n.len >= 30;
    const S = mkSystem('net:' + n.net + '/' + n.len, 'lan', pos, { name: `${n.net}/${n.len}`, sub: n.vlan ? `VLAN ${n.vlan} · ${vlanName(n)}` : transit ? transitName(n) : '', col: transit ? '#ffd28a' : UNI.lan.star, r: transit ? 4 : 6 + Math.log2(Math.max(2, n.usedN)), data: { net: n, gw } });
    Object.entries(n.used).forEach(([ip, nm]) => { if (gw && ip === gw[0]) { S.gwName = nm; S.gwIp = ip; return; } const host = +ip.split('.')[3], orbit = 14 + (n.len >= 30 ? 6 : Math.log2(host + 1) * 5.5);
      mkPlanet(S, 'ip:' + ip, { name: `${nm.replace(' (DHCP)', '')} · ${ip}`, orbit, size: /sw|wan|core/.test(nm) ? 2.2 : 1.6, data: { ip, nm, net: n }, kind: 'host' }); }); });
  // edge: one system per anycast region
  const EC = UNI.edge.c, regs = ['na', 'eu', 'ap'];
  regs.forEach((rg, i) => { const a = i / 3 * Math.PI * 2 - Math.PI / 2, pos = EC.clone().add(new THREE.Vector3(Math.cos(a) * 190, 0, Math.sin(a) * 190));
    const S = mkSystem('reg:' + rg, 'edge', pos, { name: REGN[rg], sub: 'anycast 198.51.100.0/24', col: UNI.edge.star, r: 8, data: { rg } });
    m.pops.filter(p => p.reg === rg).forEach((p, j) => mkPlanet(S, 'pop:' + p.id, { name: `${p.id.toUpperCase()} · ${p.city}`, orbit: 18 + j * 9, size: 1.2 + p.cap / 6000, data: { pop: p.id }, kind: 'pop' }));
    m.origins.filter(o => (o.id.startsWith('eu') ? 'eu' : o.id.startsWith('ap') ? 'ap' : 'na') === rg).forEach((o, j) => mkPlanet(S, 'origin:' + o.id, { name: `origin ${o.id} · ${o.ip}`, orbit: 52 + j * 10, size: 3.2, data: { origin: o.id }, kind: 'origin', geo: new THREE.IcosahedronGeometry(3.2, 1) })); });
  // users: one swarm per region, outside its system
  Object.values(W.clients || {}).forEach(c => { c.pts.removeFromParent(); W.dropLab(c.lab); }); W.clients = {};
  regs.forEach(rg => { const S = W.sys.get('reg:' + rg), dir = S.root.position.clone().sub(EC).setY(0).normalize(), pos = EC.clone().addScaledVector(dir, 330).add(new THREE.Vector3(0, 40, 0)), n = 260, a = new Float32Array(n * 3), seeds = [];
    for (let i = 0; i < n; i++) { const r = 8 + Math.random() * 26, t = Math.random() * Math.PI * 2, y = (Math.random() - .5) * 18; seeds.push([r, t, y, .2 + Math.random() * .5]); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 2, map: W.tex, color: '#cfe6ff', transparent: true, opacity: .8, depthWrite: false, blending: THREE.AdditiveBlending })); pts.position.copy(pos); pts.frustumCulled = false; W.scene.add(pts);
    W.clients[rg] = { pos, pts, seeds }; const L = W.label('zone', 'Users · ' + REGN[rg], pos.clone().add(new THREE.Vector3(0, 30, 0)), { far: 900 }); W.clients[rg].lab = L; });
  // the scrubbing centre, a small rogue system at the edge of the edge universe
  mkSystem('scrub', 'edge', EC.clone().add(new THREE.Vector3(0, 90, 260)), { name: 'DDoS scrubbing centre', sub: '192.0.2.200', col: '#c9b8ff', r: 3.5, data: {} });
  mkSystem('laptops', 'lan', LC.clone().add(new THREE.Vector3(-40, 120, -250)), { name: 'On-call laptops', sub: 'WireGuard remote access', col: '#b8ffd9', r: 3, data: {} });
  // reverse proxy station at the centre of the edge universe
  const st = new THREE.Group(); st.position.copy(EC); W.scene.add(st); const torus = new THREE.Mesh(new THREE.TorusGeometry(16, 2.2, 16, 80), new THREE.MeshStandardMaterial({ color: '#d9e6ff', emissive: '#6cf0ff', emissiveIntensity: .4, metalness: .8, roughness: .25 }));
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 10, 20), torus.material); st.add(torus, hub, glow(W.tex, '#6cf0ff', 90, .25)); torus.rotation.x = Math.PI / 2;
  const RPo = W.add({ ref: { kind: 'proxy', id: 'edge-proxy' }, name: 'edge-proxy (reverse proxy)', root: st, torus, hit: torus, focus: () => ({ q: EC.clone(), p: EC.clone().add(new THREE.Vector3(0, 60, 90)) }) }); RPo.lab = W.label('src', 'edge-proxy · reverse proxy', EC.clone().add(new THREE.Vector3(0, 24, 0)), { far: 700, hot: () => W.st.rpBad }); RPo.lab.obj = RPo; W.rpo = RPo;
  // customers
  const CC = UNI.cust.c; m.cust.forEach((c, i) => { const a = i / m.cust.length * Math.PI * 2, pos = CC.clone().add(new THREE.Vector3(Math.cos(a) * 170, (hash(c.id) - .5) * 50, Math.sin(a) * 170));
    const S = mkSystem('cust:' + c.id, 'cust', pos, { name: c.name, sub: c.domain, col: CUSTC[c.id] || '#fff', r: 5 + Math.log10(c.rps) * 1.4, data: { cust: c.id } }); let o = 14;
    mkPlanet(S, 'cdn:' + c.id, { name: `distribution ${c.cdn}`, orbit: o, size: 1.8, data: { cust: c.id, part: 'cdn' }, kind: 'cpart' }); o += 7;
    mkPlanet(S, 'cert:' + c.id, { name: 'certificate', orbit: o, size: 1.3, data: { cust: c.id, part: 'cert' }, kind: 'cpart', geo: new THREE.OctahedronGeometry(1.5, 0) }); o += 7;
    mkPlanet(S, 'waf:' + c.id, { name: 'WAF', orbit: o, size: 1.3, data: { cust: c.id, part: 'waf' }, kind: 'cpart', geo: new THREE.BoxGeometry(2, 2, 2) }); o += 7;
    (m.rp ? m.rp.routes.filter(r => r.cust === c.id) : []).forEach(r => { mkPlanet(S, 'route:' + r.id, { name: `proxy route ${r.path}`, orbit: o, size: 1.2, data: { route: r.id }, kind: 'route', geo: new THREE.TorusGeometry(1.2, .45, 8, 20) }); o += 6; });
    m.feeds.filter(f => f.cust === c.id).forEach(f => { mkPlanet(S, 'feed:' + f.id, { name: `${f.kind} feed ${f.id}`, orbit: o, size: 1.4, data: { feed: f.id }, kind: 'feed', geo: new THREE.TetrahedronGeometry(1.8, 0) }); o += 6; }); });
  // proxy beams: station → each customer's route planet, and station → origins
  W.beams = []; for (const P of W.objs.filter(x => x.ref.kind === 'route')) W.beams.push(mkBeam(EC, P, '#6cf0ff'));
  for (const P of W.objs.filter(x => x.ref.kind === 'origin')) W.beams.push(mkBeam(EC, P, '#ffd28a'));
  // tunnels
  const S = k => W.sys.get(k), sysOfIp = ip => [...W.sys.values()].find(s => s.data.net && D().inNet(ip, s.data.net.net, s.data.net.len));
  const ends = { 'mh-ipsec': [sysOfIp('10.40.20.10') || S('net:10.0.0.0/30'), S('cust:marlow')], 'wg-eu': [S('reg:na'), S('reg:eu')], 'gre-scrub': [sysOfIp('203.0.113.2'), S('scrub')], 'vxlan-ingest': [sysOfIp('10.40.20.10'), S('reg:na')], 'ops-vpn': [S('laptops'), sysOfIp('10.40.30.1')] };
  for (const t of (m.tun || [])) { const [a, b] = ends[t.id] || []; if (a && b) mkTube(t, a, b); }
  helioAll();
  // hyperlanes: routed traffic between every office subnet and the core, customers' traffic to the edge proxy, edge regions to each other
  const lanS = [...W.sys.values()].filter(x => x.uni === 'lan' && x.data.net), hubS = lanS.find(x => x.data.net.vlan === 10) || lanS[0];
  const stOf = x => () => ({ n: 3, bad: x.st === 'bad' ? .6 : 0, warn: x.st === 'warn' ? .5 : 0 });
  for (const x of lanS) if (x !== hubS) lane(x, hubS, '#8fd8ff', stOf(x), 'route'); if (W.sys.get('laptops') && hubS) lane(W.sys.get('laptops'), hubS, '#b8ffd9', { n: 1.2 }, 'vpn');
  for (const x of [...W.sys.values()].filter(x => x.uni === 'cust')) { const c = () => x.live || {}; lane(x, UNI.edge.c, CUSTC[x.data.cust] || '#fff', () => { const C = c(); return { n: 1 + Math.log10(1 + (C.rps || 100)) * 1.4, bad: C.atk ? Math.min(.8, C.atk / Math.max(1, C.atk + (C.rps || 1))) : C.live && C.live.ok < .95 ? .4 : 0, back: .45 }; }, 'cust'); }
  const rg = ['na', 'eu', 'ap'].map(k => W.sys.get('reg:' + k)); rg.forEach((x, i) => lane(x, rg[(i + 1) % 3], '#ffc46b', stOf(x), 'backbone'));
}
const vlanName = n => ({ 10: 'services', 20: 'ingest', 30: 'management' })[n.vlan] || 'vlan';
const transitName = n => Object.values(n.used).some(x => /ISP/.test(x)) ? 'ISP uplink' : Object.values(n.used).some(x => /Kestrel/.test(x)) ? 'Kestrel cross-connect' : 'router ↔ core transit';
function mkBeam(from, P, col) { const g = new THREE.BufferGeometry().setFromPoints([from.clone(), from.clone()]), line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: .22, blending: THREE.AdditiveBlending, depthWrite: false })); W.scene.add(line); return { line, P, from, col }; }
function mkTube(t, A, B) { const a = A.root.position, b = B.root.position, d = a.distanceTo(b), mid = a.clone().lerp(b, .5).add(new THREE.Vector3(0, d * .25 + 20, 0)), curve = new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone());
  const mat = new THREE.MeshBasicMaterial({ color: OK, transparent: true, opacity: .32, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 1.6 + (t.proto === 'VXLAN' ? .6 : 0), 10, false), mat); W.scene.add(tube);
  const core = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, .35, 6, false), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .5, blending: THREE.AdditiveBlending, depthWrite: false })); W.scene.add(core);
  const pk = new Float32Array(24 * 3), pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pk, 3)); const pkts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 4, map: W.tex, color: '#ffffff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); pkts.frustumCulled = false; W.scene.add(pkts);
  const root = new THREE.Group(); root.add(tube, core, pkts); W.scene.add(root);
  const T = W.add({ ref: { kind: 'tube', id: t.id }, name: `${t.proto} tunnel ${t.id}`, root, tube, core, mat, pkts, curve, hit: tube, A, B, ph: Array.from({ length: 24 }, (_, i) => i / 24),
    focus: () => { const p = curve.getPoint(.5); return { q: p, p: p.clone().add(new THREE.Vector3(0, d * .25 + 30, d * .35 + 40)) }; } });
  T.lab = W.label('agent', `${t.proto} · ${t.id}`, curve.getPoint(.5), { far: 900, hot: () => T.st === 'down' }); T.lab.obj = T; W.tubes.set(t.id, T); }

// ------------------------------------------------------------ live state
const col = s => ({ ok: OK, up: OK, warn: WARN, degraded: WARN, down: BAD, bad: BAD, standby: OFF, off: OFF })[s] || OK;
function setSt(o, s) { o.st = s; const c = col(s); if (o.mat) { o.mat.color.set(c); if (o.mat.emissive) o.mat.emissive.set(c); } if (o.g) o.g.material.color.set(c); }
function syncData() { const m = M(); if (!m) return; const key = (D() ? D().ipam().map(n => n.net + '/' + n.len + ':' + Object.keys(n.used).length).join() : '') + '|' + m.cust.length + '|' + (m.tun ? m.tun.length : 0);
  if (key !== W.key) { W.key = key; layout(); }
  let comp = null, probes = []; try { comp = D().compute(); probes = D().probes(); } catch (e) { }
  const failing = probes.filter(p => p.r && !p.r.ok), bad = [];
  for (const S of W.sys.values()) { if (S.data.net) { let worst = 'ok';
      for (const P of S.planets) { const nm = P.data.nm, [dev, ifn] = nm.split(' '); let s = 'ok';
        if (comp && ifn && comp.ifs) { const k = Object.keys(comp.ifs).find(k => k.startsWith(dev + '|') && abbr(k.split('|')[1]) === ifn); const f = k && comp.ifs[k]; if (f) s = !f.admin ? 'off' : f.proto ? 'ok' : 'down'; }
        const host = nm.replace(' (DHCP)', ''); if (failing.some(p => p.name.includes(host) || p.dst === P.data.ip)) s = s === 'off' ? s : 'down'; setSt(P, s); P.why = failing.filter(p => p.name.includes(host) || p.dst === P.data.ip).map(p => p.name);
        if (s === 'down') worst = 'bad'; }
      S.st = worst; } }
  for (const P of W.objs.filter(x => x.ref.kind === 'pop')) { const p = m.pops.find(x => x.id === P.data.pop); setSt(P, !p.announce ? 'off' : p.drained ? 'standby' : p.err > .02 ? 'down' : p.util > .85 ? 'warn' : 'ok'); P.live = p; }
  for (const P of W.objs.filter(x => x.ref.kind === 'origin')) { const o = m.origins.find(x => x.id === P.data.origin); setSt(P, !o.up ? 'down' : o.err > .1 ? 'down' : o.err > .01 || o.util > .85 ? 'warn' : 'ok'); P.live = o; }
  for (const S of [...W.sys.values()].filter(s => s.data.rg)) S.st = S.planets.some(p => p.st === 'down') ? 'bad' : S.planets.some(p => p.st === 'warn') ? 'warn' : 'ok';
  for (const P of W.objs.filter(x => x.ref.kind === 'cpart')) { const c = m.cust.find(x => x.id === P.data.cust); let s = 'ok';
    if (P.data.part === 'cdn') s = c.live.ok < .9 ? 'down' : c.live.ok < .985 ? 'warn' : 'ok'; if (P.data.part === 'cert') s = c.cert.st === 'valid' ? (c.cert.exp < 7 ? 'warn' : 'ok') : 'down'; if (P.data.part === 'waf') s = c.waf.nullroute ? 'down' : c.waf.mode === 'off' && c.atk ? 'warn' : c.atk > 0 && c.live.pass > c.rps * .2 ? 'warn' : 'ok'; setSt(P, s); }
  for (const P of W.objs.filter(x => x.ref.kind === 'route')) { const r = m.rp.routes.find(x => x.id === P.data.route), by = m.rp.bypass[r.id]; setSt(P, by ? 'warn' : (r.path === '/ws' && !r.ws) || !r.xff || r.host_ !== 'preserve' ? 'down' : 'ok'); P.live = r; }
  for (const P of W.objs.filter(x => x.ref.kind === 'feed')) { const f = m.feeds.find(x => x.id === P.data.feed); setSt(P, f.st === 'failing' ? 'down' : f.st === 'ok' ? 'ok' : 'warn'); P.live = f; }
  for (const S of [...W.sys.values()].filter(s => s.data.cust)) { const c = m.cust.find(x => x.id === S.data.cust); S.st = S.planets.some(p => p.st === 'down') || c.live.ok < .9 ? 'bad' : S.planets.some(p => p.st === 'warn') ? 'warn' : 'ok'; S.live = c; }
  for (const [id, T] of W.tubes) { const t = m.tun.find(x => x.id === id); T.t = t; T.st = t.bypass ? 'warn' : t.st; T.mat.color.set(col(T.st)); }
  W.st.rpBad = m.rp && m.rp.routes.some(r => (r.path === '/ws' && !r.ws) || !r.xff || r.host_ !== 'preserve');
  for (const b of W.beams) b.line.material.color.set(b.P.st === 'down' ? BAD : b.P.st === 'warn' ? WARN : b.col);
  let n = 0; for (const S of W.sys.values()) if (S.st !== 'ok') n++; n += [...W.tubes.values()].filter(T => T.st === 'down').length + (W.st.rpBad ? 1 : 0);
  const sc = m.scen && Net().SC[m.scen]; W.status(sc && !m.resolved ? `<b class="tr">PAGE · ${esc(sc.name)}</b> ${n} thing${n === 1 ? '' : 's'} glowing` : `${Math.round(m.cust.reduce((a, c) => a + c.live.rps, 0)).toLocaleString('en-US')} req/s · hit ${(m.cust.reduce((a, c) => a + c.live.hit * c.live.rps, 0) / Math.max(1, m.cust.reduce((a, c) => a + c.live.rps, 0)) * 100).toFixed(0)}% · ${W.tubes.size} tunnels · ${n ? n + ' need attention' : 'all healthy'}`);
  if (W.sel) W.card(); }
function frame(dt, t, now) { if (now - W.sync > 600) { W.sync = now; try { syncData(); } catch (e) { console.error(e); } }
  const run = M() && M().running ? 1 : .4;
  for (const S of W.sys.values()) { const pulse = S.st === 'bad' ? .5 + .5 * Math.sin(t * 5) : S.st === 'warn' ? .5 + .5 * Math.sin(t * 2.5) : 0; S.mat.color.set(S.st === 'bad' ? BAD : S.st === 'warn' ? WARN : S.col); S.halo.material.color.copy(S.mat.color); S.halo.material.opacity = .4 + pulse * .4; const cu = S.cor.material.uniforms; cu.c1.value.copy(S.mat.color).lerp(WHITE, .35); cu.c2.value.copy(S.mat.color); cu.heat.value = pulse; S.cor.quaternion.copy(W.camera.quaternion);
    S.star.scale.setScalar(1 + pulse * .12 + (W.sel === S || W.hover === S ? .15 : 0));
    for (const P of S.planets) { P.a += dt * P.w * run; P.body.position.set(Math.cos(P.a) * P.r, 0, Math.sin(P.a) * P.r); P.body.rotation.y += dt; const hl = W.sel === P || W.hover === P; P.mat.emissiveIntensity = hl ? 1.2 : P.st === 'down' ? .6 + .4 * Math.sin(t * 6) : .35; P.ring.material.opacity = hl ? .5 : .16;
      P.body.getWorldPosition(P.lab.pos); P.lab.pos.y += P.body.geometry.boundingSphere ? P.body.geometry.boundingSphere.radius + 2 : 3; } }
  for (const T of W.tubes.values()) { const down = T.st === 'down', sb = T.st === 'standby'; T.mat.opacity = down ? .15 + .25 * Math.abs(Math.sin(t * 7)) : sb ? .12 : .3; T.core.material.opacity = down || sb ? .08 : .5;
    const pa = T.pkts.geometry.attributes.position, v = new THREE.Vector3(), sp = down || sb ? 0 : .12 * run; T.ph.forEach((p, i) => { T.ph[i] = (p + dt * sp * (i % 2 ? 1 : -1) + 1) % 1; T.curve.getPoint(T.ph[i], v); if (down || sb) v.set(0, -1e5, 0); pa.setXYZ(i, v.x, v.y, v.z); }); pa.needsUpdate = true; T.pkts.material.color.set(T.st === 'warn' ? WARN : '#ffffff'); }
  lensNear();
  edgeFlow(dt, t, run); laneFrame(dt, run); W.tU.value = t; for (const gx of W.gal) gx.rotation.y += dt * .004;
  for (const S of W.sys.values()) if (S.bub) { S.bub.material.uniforms.col.value.set(S.st === 'bad' ? BAD : S.st === 'warn' ? WARN : S.col); S.bub.material.uniforms.a.value = (S.st === 'bad' ? .9 + .5 * Math.sin(t * 5) : S.st === 'warn' ? .75 : .42) * (W.sel === S || W.hover === S ? 1.6 : 1); S.belt.rotation.y += dt * .02 * run; }
  if (W.rpo) { W.rpo.torus.rotation.z += dt * .3; W.rpo.torus.material.emissive.set(W.st.rpBad ? BAD : '#6cf0ff'); W.rpo.torus.material.emissiveIntensity = W.st.rpBad ? .5 + .4 * Math.sin(t * 5) : .4; }
  for (const b of W.beams) { const pa = b.line.geometry.attributes.position; const p = b.P.body.getWorldPosition(new THREE.Vector3()); pa.setXYZ(1, p.x, p.y, p.z); pa.needsUpdate = true; b.line.material.opacity = b.P.st === 'down' ? .25 + .3 * Math.abs(Math.sin(t * 6)) : .18; } }

// ------------------------------------------------------------ edge traffic
const ORIG = { na: [['us-east', .6], ['us-west', .4]], eu: [['eu-west', 1]], ap: [['us-west', 1]] }, ATK = '#ff3b5c';
const pick = ws => { let r = Math.random() * ws.reduce((a, w) => a + w[1], 0); for (const w of ws) { r -= w[1]; if (r <= 0) return w[0]; } return ws[ws.length - 1][0]; };
const arcPt = (a, b, k, lift, out) => out.copy(a).lerp(b, k).add(new THREE.Vector3(0, Math.sin(Math.PI * k) * lift, 0));
const wpos = o => o.body ? o.body.getWorldPosition(new THREE.Vector3()) : o.root.position.clone();
function spawnPkt(c, reg, attack) { const m = M(), sh = Net().popShares(reg); if (!sh || !sh.length || !W.clients || !W.clients[reg]) return; const pid = pick(sh.map(x => [x.p, x.w])), P = W.find('pop', 'pop:' + pid); if (!P) return;
  const p = W.pkt.find(x => !x.on); if (!p) return; const pop = m.pops.find(x => x.id === pid), oid = pick(ORIG[pop.reg].map(([id, f]) => [id, f * Math.max(.01, m.origins.find(o => o.id === id).w)])), O = W.find('origin', 'origin:' + oid), o = m.origins.find(x => x.id === oid);
  const blocked = attack && Math.random() < (c.atk ? 1 - c.live.pass / Math.max(1, c.atk) : 0), hit = !attack && Math.random() < c.live.hit, fail = !hit && !blocked && (Math.random() < o.err || Math.random() < pop.err);
  Object.assign(p, { on: true, st: 0, k: 0, sp: .55 + Math.random() * .25, P, O, reg, hit, blocked, fail, attack, col: new THREE.Color(attack ? ATK : CUSTC[c.id] || '#fff'), cust: c.id, jit: new THREE.Vector3((Math.random() - .5) * 30, (Math.random() - .5) * 14, (Math.random() - .5) * 30) }); }
function edgeFlow(dt, t, run) { const m = M(); if (!m || !W.clients || !W.pk) return;
  for (const [rg, C] of Object.entries(W.clients)) { const a = C.pts.geometry.attributes.position; C.seeds.forEach(([r, th, y, w], i) => a.setXYZ(i, Math.cos(th + t * w * .3) * r, y + Math.sin(t * w + i) * 2, Math.sin(th + t * w * .3) * r)); a.needsUpdate = true; }
  W.spawn += dt * run; const tot = m.cust.reduce((a, c) => a + c.live.rps, 0), atk = m.cust.reduce((a, c) => a + c.atk, 0), rate = Math.min(140, tot / 110) + Math.min(160, atk / 180);
  while (W.spawn * rate > 1) { W.spawn -= 1 / Math.max(1, rate); const isA = Math.random() < (Math.min(160, atk / 180)) / Math.max(1e-6, rate), c = isA ? m.cust.filter(x => x.atk > 0).sort((x, y) => y.atk - x.atk)[0] : pick(m.cust.map(x => [x, x.live.rps])); if (!c) continue;
    const reg = isA ? pick(c.id === 'quanta' ? [['na', .15], ['eu', .35], ['ap', .5]] : [['na', 1]]) : pick(Object.entries(c.geo).filter(([, g]) => g > 0)); spawnPkt(c, reg, isA); }
  const P = W.pk.geometry.attributes.position, Cc = W.pk.geometry.attributes.color, v = new THREE.Vector3(), prox = W.rpo ? W.rpo.root.position : UNI.edge.c, OKC = new THREE.Color('#d8fff6'), BADC = new THREE.Color(BAD);
  W.pkt.forEach((p, i) => { if (!p.on) { P.setXYZ(i, 0, -1e5, 0); return; } p.k += dt * p.sp * run * (p.st === 0 ? .9 : 1.3);
    if (p.k >= 1) { p.k = 0; p.st++; if (p.st === 1 && p.blocked) { W.flash.push({ pos: wpos(p.P), c: '#ffb347', t: 0 }); p.on = false; } else if (p.st === 1 && p.hit) p.st = 10; else if (p.st === 11) p.on = false; else if (p.st === 3) { if (p.fail) { W.flash.push({ pos: wpos(p.O), c: BAD, t: 0 }); p.on = false; } else p.st = 10; } }
    if (!p.on) { P.setXYZ(i, 0, -1e5, 0); return; } const cl = W.clients[p.reg].pos.clone().add(p.jit);
    if (p.st === 0) arcPt(cl, wpos(p.P), p.k, 40, v); else if (p.st === 1) arcPt(wpos(p.P), prox, p.k, 18, v); else if (p.st === 2) { if (!p.O) { p.on = false; return; } arcPt(prox, wpos(p.O), p.k, 18, v); } else if (p.st === 10) arcPt(wpos(p.hit ? p.P : p.O), cl, p.k, p.hit ? 30 : 50, v);
    P.setXYZ(i, v.x, v.y, v.z); const c = p.st === 10 ? (p.hit ? OKC : p.col) : p.fail && p.st === 2 ? BADC.clone().lerp(p.col, .3) : p.col; Cc.setXYZ(i, c.r, c.g, c.b); });
  P.needsUpdate = Cc.needsUpdate = true;
  W.flash = W.flash.filter(f => { if (!f.s) { f.s = glow(W.tex, f.c, 6, .9); f.s.position.copy(f.pos); W.scene.add(f.s); } f.t += dt; f.s.scale.setScalar(6 + f.t * 30); f.s.material.opacity = Math.max(0, .9 - f.t * 1.8); if (f.t > .5) { f.s.removeFromParent(); return false; } return true; });
  for (const Pp of W.objs.filter(x => x.ref.kind === 'pop' && x.live)) { const u = Pp.live.util || 0; Pp.body.scale.setScalar(1 + Math.min(1.2, u) * .6 + (u > .85 ? .08 * Math.sin(t * 9) : 0)); Pp.g.material.opacity = .25 + Math.min(1, u) * .5; } }

// ------------------------------------------------------------ inspector
const pc = v => (v * 100).toFixed(1) + '%';
const dl = rows => `<dl>${rows.filter(Boolean).map(([k, v, c]) => `<dt>${esc(k)}</dt><dd${c ? ` class="${c}"` : ''}>${v}</dd>`).join('')}</dl>`;
const head = (c, t, s) => `<div class="dwch"><i style="background:${c}"></i><div><b>${esc(t)}</b><span>${esc(s)}</span></div></div>`;
const btn = (act, label, o = {}) => `<button type="button" class="sm${o.cls ? ' ' + o.cls : ''}" data-act="${esc(act)}"${o.arg != null ? ` data-arg="${esc(o.arg)}"` : ''}${o.dis ? ' disabled' : ''}${o.title ? ` title="${esc(o.title)}"` : ''}>${esc(label)}</button>`;
const go = (tab, label) => `<button type="button" class="sm" data-wgo="${tab}">${esc(label)}</button>`;
const stc = s => s === 'ok' || s === 'up' ? 'st-ok' : s === 'down' || s === 'bad' ? 'st-bad' : 'st-warn';
function tip(o) { const k = o.ref.kind; if (k === 'tube') return `<b>${esc(o.name)}</b><span>${esc(o.st)} · ${esc(o.t ? o.t.peer : '')}</span>`;
  if (k === 'sys') return `<b>${esc(o.name)}</b><span>${esc(o.sub || '')}${o.planets.length ? ` · ${o.planets.length} in orbit` : ''}</span>`; return `<b>${esc(o.name)}</b><span>${esc(o.st)}</span>`; }
function card(o) { const m = M(), k = o.ref.kind;
  if (k === 'tube') { const t = o.t; if (!t) return ''; return head(col(o.st), `${t.proto} tunnel · ${t.id}`, `${t.mode} · ${t.peer}`) + dl([['State', `${esc(t.st)}${t.bypass ? ' · bypassed over the internet' : ''}`, stc(t.st)], t.why && ['Why', esc(t.why), 'st-bad'], ['Local end', `<code>${esc(t.a)}</code>`], ['Remote end', `<code>${esc(t.b)}</code>`], ['Inner', `<code>${esc(t.inner)}</code>`], ['Crypto', esc(t.cipher)], ['Overhead', `${t.overhead} bytes → inner MTU ${Tn().mtu(t)}`], t.keepalive && ['Keepalive', `${t.keepalive} s`], t.key && ['Our public key', `<code>${esc(t.key)}</code>`], t.key && ['Peer expects', `<code>${esc(t.peerHas)}</code>`, t.peerHas === t.key ? '' : 'st-bad'], t.peers && ['Peers', String(t.peers)], ['Carries', esc(t.use)], ['Joins', `<button type="button" class="lnk" data-wsel="sys:${esc(o.A.ref.id)}">${esc(o.A.name)}</button> ↔ <button type="button" class="lnk" data-wsel="sys:${esc(o.B.ref.id)}">${esc(o.B.name)}</button>`]])
      + `<div class="dwca">${t.id === 'gre-scrub' ? btn('tun:scrub', m.scrub ? 'Stop diverting' : 'Divert to scrubbing') : btn('tun:restart:' + t.id, 'Restart')}${t.key ? btn('tun:pushkey:' + t.id, 'Push our key to peer', { dis: t.peerHas === t.key }) + btn('tun:rollback:' + t.id, 'Roll back key', { dis: !t.prevKey }) : ''}${t.feed ? btn('vpn:proposal', 'Offer both IKE proposals', { arg: 'both' }) : ''}${t.id === 'wg-eu' || t.feed ? btn('tun:bypass:' + t.id, t.bypass ? 'Remove bypass' : 'Bypass over internet', { title: 'Unencrypted, over the public internet' }) : ''}${go('tun', 'Open Tunnels & proxy')}</div>`; }
  if (k === 'proxy') { const P = m.rp; return head(W.st.rpBad ? BAD : '#6cf0ff', 'edge-proxy · reverse proxy', `${P.nodes} nodes · ${P.ver}`) + `<p>${esc(P.tls)}. Each beam is a route from a customer's host to an upstream pool.</p>`
      + `<table class="dwtbl">${P.routes.map(r => `<tr><td><button type="button" class="lnk" data-wsel="route:route:${esc(r.id)}">${esc(r.host.split('.')[1] || r.host)}${esc(r.path)}</button></td><td>${r.xff ? 'XFF' : '<span class="st-bad">no XFF</span>'}</td><td>${r.path === '/ws' ? (r.ws ? 'WS' : '<span class="st-bad">no WS</span>') : ''}</td><td>${r.timeout}s</td></tr>`).join('')}</table><div class="dwca">${btn('rp:reload', 'Reload config')}${go('tun', 'Open Tunnels & proxy')}</div>`; }
  if (k === 'route') { const r = o.live; if (!r) return ''; const by = m.rp.bypass[r.id]; return head(col(o.st), `Proxy route ${r.host}${r.path}`, `→ ${r.up}`) + dl([['Host header', r.host_ === 'preserve' ? 'client\'s host' : 'upstream pool name', r.host_ === 'preserve' ? '' : 'st-bad'], ['Client IP', r.xff ? 'forwarded (X-Forwarded-For, X-Real-IP)' : 'not forwarded: upstream sees the proxy\'s IP', r.xff ? '' : 'st-bad'], ['WebSocket', r.ws ? 'Upgrade and Connection forwarded' : 'hop-by-hop headers dropped', r.path === '/ws' && !r.ws ? 'st-bad' : ''], ['Read timeout', r.timeout + ' s'], by && ['Bypass', 'DNS points straight at the origin: no proxy, no WAF', 'st-bad']])
      + `<div class="dwca">${btn('rp:ws:' + r.id, r.ws ? 'Turn WebSocket off' : 'Forward WebSocket upgrade')}${btn('rp:xff:' + r.id, r.xff ? 'Stop forwarding client IP' : 'Forward client IP')}${btn('rp:host:' + r.id, r.host_ === 'preserve' ? 'Host → upstream name' : 'Host → client host', { arg: r.host_ === 'preserve' ? 'upstream' : 'preserve' })}${btn('rp:bypass:' + r.id, by ? 'Back behind proxy' : 'Bypass proxy')}${go('con', 'Console')}</div>`; }
  if (k === 'sys' && o.data.net) { const n = o.data.net; return head(o.st === 'ok' ? OK : BAD, `Subnet ${n.net}/${n.len}`, o.sub || '') + dl([['Gateway', `${esc(o.gwName || '—')} · ${esc(o.gwIp || '')}`], ['VLAN', n.vlan ?? '—'], ['In use', `${n.usedN} of ${n.size}`], n.pool && ['DHCP pool', esc(JSON.stringify(n.pool))], n.next && ['Next free', `<code>${esc(n.next)}</code>`], ['Interfaces', esc(n.ifs.join(', '))]])
      + `<table class="dwtbl">${o.planets.map(P => `<tr><td><button type="button" class="lnk" data-wsel="host:${esc(P.ref.id)}">${esc(P.data.nm)}</button></td><td>${esc(P.data.ip)}</td><td class="${stc(P.st)}">${esc(P.st)}</td></tr>`).join('')}</table><div class="dwca">${go('net', 'Open Network')}${go('con', 'Console')}</div>`; }
  if (k === 'host') { const d = o.data, h = D() && D().W.hosts && D().W.hosts[d.nm.replace(' (DHCP)', '')]; return head(col(o.st), d.nm, `${d.ip}/${d.net.len} on ${d.net.net}`) + dl([['State', esc(o.st), stc(o.st)], h && ['Role', esc(h.role)], h && ['Gateway', esc(h.gw)], h && ['DNS', esc(h.dns)], h && h.svc && ['Services', esc(h.svc.join(', '))], o.why && o.why.length && ['Failing probes', esc(o.why.join('; ')), 'st-bad']]) + `<div class="dwca">${go('net', 'Open Network')}</div>`; }
  if (k === 'sys' && o.data.rg) { const pops = m.pops.filter(p => p.reg === o.data.rg); return head(col(o.st === 'bad' ? 'down' : o.st), REGN[o.data.rg], 'anycast 198.51.100.0/24') + dl([['POPs', pops.map(p => p.id).join(', ')], ['Load', Math.round(pops.reduce((a, p) => a + p.load, 0)).toLocaleString('en-US') + ' req/s']]) + `<div class="dwca">${go('edge', 'Open Edge & BGP')}</div>`; }
  if (k === 'pop') { const p = o.live; if (!p) return ''; return head(col(o.st), `POP ${p.id.toUpperCase()} · ${p.city}`, REGN[p.reg]) + dl([['Announcing', p.announce ? 'yes' : 'no', p.announce ? '' : 'st-bad'], ['Load', `${Math.round(p.load).toLocaleString('en-US')} of ${p.cap.toLocaleString('en-US')} req/s (${pc(p.util)})`, p.util > .85 ? 'st-warn' : ''], ['Errors', pc(p.err), p.err > .02 ? 'st-bad' : ''], ['Config', 'v' + p.cfg]]) + `<div class="dwca">${btn('pop:drain:' + p.id, p.drained ? 'Undrain' : 'Drain')}${go('edge', 'Open Edge & BGP')}</div>`; }
  if (k === 'origin') { const x = o.live; if (!x) return ''; return head(col(o.st), `Origin ${x.id}`, x.ip) + dl([['Up', x.up ? 'yes' : 'no', x.up ? '' : 'st-bad'], ['Health check', x.hc ? 'on' : 'PAUSED', x.hc ? '' : 'st-warn'], ['Load', `${Math.round(x.load).toLocaleString('en-US')} of ${x.cap.toLocaleString('en-US')} req/s`], ['Errors', pc(x.err), x.err > .05 ? 'st-bad' : ''], ['Added latency', Math.round(x.lat) + ' ms']]) + `<div class="dwca">${btn('origin:hc:' + x.id, x.hc ? 'Pause health check' : 'Resume health check')}${btn('origin:scale:' + x.id, 'Scale out')}${go('edge', 'Open Edge & BGP')}</div>`; }
  if (k === 'sys' && o.data.cust) { const c = o.live || m.cust.find(x => x.id === o.data.cust); return head(CUSTC[c.id], c.name, c.kind) + dl([['Domain', `<code>${esc(c.domain)}</code>`], ['Served OK', pc(c.live.ok), c.live.ok < .985 ? 'st-warn' : ''], ['p95', Math.round(c.live.p95) + ' ms'], ['Requests', Math.round(c.live.rps).toLocaleString('en-US') + '/s'], ['Cache hit', pc(c.live.hit)], ['Plan', esc(c.plan)]]) + `<div class="dwca">${go('cust', 'Open Customers & CDNs')}${go('sec', 'Security')}</div>`; }
  if (k === 'cpart') { const c = m.cust.find(x => x.id === o.data.cust), p = o.data.part;
    const rows = p === 'cdn' ? [['Distribution', `<code>${esc(c.cdn)}</code>`], ['Cache TTL', c.cache.ttl + ' s'], ['Hit ratio', pc(c.live.hit)], ['Shield', c.cache.shield ? 'on' : 'off']] : p === 'cert' ? [['Status', esc(c.cert.st), stc(c.cert.st === 'valid' ? 'ok' : 'down')], ['Issuer', esc(c.cert.issuer)], ['Expires in', Math.round(c.cert.exp) + ' days'], ['Auto-renew', c.cert.auto ? 'yes' : 'no'], c.cert.err && ['Error', esc(c.cert.err), 'st-bad']] : [['Mode', esc(c.waf.mode)], ['Rate limit', c.waf.rl ? c.waf.rl + '/min per IP' : 'off'], ['Bots', esc(c.waf.bot)], ['Attack', Math.round(c.atk).toLocaleString('en-US') + ' req/s'], ['Blocked', Math.round(c.live.blocked || 0).toLocaleString('en-US') + ' req/s']];
    return head(col(o.st), `${c.name} · ${o.name}`, c.domain) + dl(rows) + `<div class="dwca">${p === 'cert' ? btn('cert:renew:' + c.id, 'Renew') : ''}${p === 'cdn' ? btn('cache:purge:' + c.id, 'Purge cache') : ''}${go(p === 'waf' || p === 'cert' ? 'sec' : 'cust', p === 'waf' || p === 'cert' ? 'Security' : 'Customers & CDNs')}</div>`; }
  if (k === 'feed') { const f = o.live; if (!f) return ''; return head(col(o.st), `${f.kind} feed · ${f.id}`, f.ep) + dl([['Status', esc(f.st), stc(f.st === 'ok' ? 'ok' : f.st === 'failing' ? 'down' : 'warn')], f.why && ['Why', esc(f.why), 'st-bad'], ['Auth', esc(f.auth)], ['Backlog', Math.round(f.backlog).toLocaleString('en-US')], ['Lands in', `<code>${esc(f.land)}</code>`]]) + `<div class="dwca">${go('ingest', 'Open Customer data')}</div>`; }
  if (k === 'sys') return head(o.col, o.name, o.sub || '') + `<div class="dwca">${go('tun', 'Open Tunnels & proxy')}</div>`;
  return ''; }
const isHot = x => x.ref.kind === 'sys' ? x.st === 'bad' || x.st === 'warn' : x.ref.kind === 'proxy' ? !!W.st.rpBad : ['down', 'bad', 'warn'].includes(x.st);
function run(line) { const m = M(), n = m.out.length; Net().cmd(line); return m.out.slice(n).slice(0, 14); }
function scanNet(o) { const m = M(), k = o.ref.kind, d = o.data || {};
  const FEEDCMD = { SFTP: 'sftp-log northwind', Webhook: 'webhook-log helios', 'IPsec VPN': 'ike-log marlow', 'S3 drop': 's3 status area16-ingest-kestrel', PrivateLink: 'ping -M do -s 1472 uploads.ingest.area16.net' };
  let line = null;
  if (k === 'tube') line = { 'wg-eu': 'wg show', 'ops-vpn': 'wg show', 'mh-ipsec': 'ike-log marlow' }[o.ref.id] || 'tunnels';
  if (k === 'proxy') line = 'proxy routes'; if (k === 'route') { const r = o.live; line = r.path === '/ws' ? 'curl -i --http1.1 -H "Upgrade: websocket" https://play.quanta-games.example/ws' : 'proxy-log ' + r.cust; }
  if (k === 'pop') line = 'show router ' + d.pop; if (k === 'sys' && d.cust) line = 'curl -sv https://' + m.cust.find(c => c.id === d.cust).domain + '/';
  if (k === 'cpart') { const c = m.cust.find(x => x.id === d.cust); line = d.part === 'cert' ? 'openssl s_client -connect ' + c.domain + ':443' : d.part === 'waf' ? 'waf top ' + c.id : 'curl -sv https://' + c.domain + '/'; }
  if (k === 'feed') line = FEEDCMD[o.live.kind] || null; if (k === 'sys' && d.rg) line = 'bgp show 198.51.100.0/24';
  if (line) { const out = run(line); return { title: '$ ' + line, clue: `${o.name}: ${o.st}`, lines: out }; }
  if (k === 'origin') { const x = o.live; return { title: 'origin ' + x.id, clue: `origin ${x.id} ${x.up ? 'up' : 'DOWN'}${x.hc ? '' : ', health check paused'}`, lines: [`up: ${x.up}   health check: ${x.hc ? 'on' : 'PAUSED'}   weight ${x.w}`, `load ${Math.round(x.load)} / ${x.cap} req/s   errors ${(x.err * 100).toFixed(1)}%   +${Math.round(x.lat)} ms`] }; }
  if (k === 'sys' && d.net) { const n = d.net; return { title: `subnet ${n.net}/${n.len}`, clue: `subnet ${n.net}/${n.len}`, lines: [`gateway ${o.gwName} ${o.gwIp}   vlan ${n.vlan ?? '—'}`, ...o.planets.map(P => `  ${P.data.ip.padEnd(14)} ${P.data.nm.padEnd(22)} ${P.st}${P.why && P.why.length ? '   ✗ ' + P.why[0] : ''}`)] }; }
  if (k === 'host') return { title: o.name, clue: o.name + ' ' + o.st, lines: [`state ${o.st}`, ...(o.why || []).map(w => '✗ probe failing: ' + w)] };
  return { title: o.name, lines: [o.sub || ''] }; }
function fn(f, arg) { if (f === 'uni') { W.stopTour(); const v = uniView(arg); W.flyTo(v.p, v.q, 1800); } }

export function mount(container, deck) { if (!W) build(); W.mount(container, deck); W.sync = 0; }
window.NetWorld = { mount, W: () => W, get state() { return W && { sys: W.sys.size, tubes: [...W.tubes.values()].map(t => t.ref.id + ':' + t.st), planets: W.objs.filter(x => x.sys).length, sel: W.sel && W.sel.ref }; }, select: (k, id) => W && W.select({ kind: k, id }, true) };
