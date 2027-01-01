/* Area XVI · ML deck: the fraud model as a sun (three.js via ui/world3d.js).
 * Every flare is one probabilistic outcome: a transaction the production model just scored (MLSim.M.live.last).
 * Flare height follows the predicted fraud probability, its class (B/C/M/X) is read off the same scale, and its
 * colour says how the outcome turned out against the alert threshold: caught fraud, false alarm, missed fraud or
 * a correct pass. Click one to investigate it: its probability, the features that made it unusual, and how often
 * transactions scored like it really were fraud (calibration). The spectrum panel counts all 3,000 live scores.
 * Active regions (sunspots) are the subsystems; they flare up with the deck's alerts. HPO trials rise as magnetic
 * loops over their region (their outcome is probabilistic too: finish, prune or diverge), training ranks hold
 * loops over theirs, and feature drift blows a solar wind. window.MLWorld = { mount }
 */
import { THREE, createWorld, esc, hash, glow, stars } from '../ui/world3d.js';
import { NOISE, PLASMA, coronaPlane } from '../ui/sunfx.js';
import { texSet, nebulaSky } from '../ui/texgen.js';

const R = 24, PTS = 96, MAXA = 190, BN = 1200;
const OUT = { tp: { c: '#fff1c2', n: 'Caught fraud', d: 'scored over the threshold, and it was fraud' }, fp: { c: '#ff9a3c', n: 'False alarm', d: 'scored over the threshold, but it was legitimate' },
  fn: { c: '#d46bff', n: 'Missed fraud', d: 'scored under the threshold, but it was fraud' }, tn: { c: '#ff5a2a', n: 'Correct pass', d: 'scored under the threshold, and it was legitimate' } };
const cls = p => p >= .5 ? 'X' : p >= .1 ? 'M' : p >= .01 ? 'C' : 'B';
const REG = [['models', 'Serving model', 'Models', 14, 0, 'The production fraud model scoring live traffic. Its flares are the transactions.'],
  ['train', 'Training run', 'Training', -22, 58, 'The risk-encoder run. Each loop is one data-parallel rank.'],
  ['hpo', 'HPO study', 'HPO', 30, -52, 'Each loop is a trial; its height is progress, its colour the outcome.'],
  ['feat', 'Feature store', 'Feature store', -12, -26, 'Online features. Drift here blows the solar wind.'],
  ['ingest', 'Ingestion & ETL', 'Ingestion & ETL', -38, -72, 'Streams and ETL jobs feeding the lake and the features.'],
  ['lake', 'Data lake', 'Data lake', -46, 22, 'Raw, curated and gold tables, checkpoints.'],
  ['llm', 'LLM serving', 'LLM', 42, 48, 'The MoE assistant model and its serving pool.'],
  ['compute', 'Compute & fleets', 'Compute & fleets', -4, 112, 'GPU pools, quotas and the scheduler.']];
const SPREAD = { models: [12, 0], train: [-24, 72], hpo: [44, -78], feat: [-34, -52], ingest: [-6, -128], lake: [-50, 150], llm: [46, 104], compute: [8, -176] };
const LAYOUT_KEY = 'area16-sun-layout', layoutOf = () => { try { return localStorage.getItem(LAYOUT_KEY) || 'spread'; } catch (e) { return 'spread'; } };
function relayout(mode) { W.layout = mode; try { localStorage.setItem(LAYOUT_KEY, mode); } catch (e) { }
  REG.forEach(([id, , , lat, lon], k) => { const r = W.regs.find(x => x.ref.id === id); if (!r) return; const [la, lo] = mode === 'spread' ? SPREAD[id] : [lat, lon];
    r.d.copy(dirOf(la, lo)); r.root.position.copy(r.d).multiplyScalar(R + .05); r.root.lookAt(r.d.clone().multiplyScalar(R * 2)); if (r.lab) r.lab.pos.copy(r.d).multiplyScalar(R + 5.5); if (k < 8) W.sunMat.uniforms.spots.value[k].set(r.d.x, r.d.y, r.d.z, r.bad ? 1 : 0); });
  for (const a of W.arcs) if (a.on) { a.on = false; a.dead = true; a.hit.visible = false; W.remove(x => x.arc === a); }
  W.trialArc.clear(); W.rankArc.clear(); W.zonesKey = null; W.feed = [];
  if (W.ui) W.ui.querySelectorAll('[data-wfn=layout]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.arg === mode))); }
const TAB = { models: 'models', train: 'train', hpo: 'hpo', feat: 'feat', ingest: 'ingest', lake: 'lake', llm: 'llm', compute: 'compute' };
const dirOf = (lat, lon) => { const a = lat * Math.PI / 180, b = lon * Math.PI / 180; return new THREE.Vector3(Math.cos(a) * Math.sin(b), Math.sin(a), Math.cos(a) * Math.cos(b)); };
const radial = (n, h, d) => { const u = n.clone().normalize(), side = new THREE.Vector3(0, 1, 0).cross(u); if (side.lengthSq() < .01) side.set(1, 0, 0); side.normalize(); return { q: u.clone().multiplyScalar(h), p: u.clone().multiplyScalar(h + d).addScaledVector(side, d * .35).addScaledVector(new THREE.Vector3(0, 1, 0), d * .2) }; };
const S = () => window.MLSim, M = () => window.MLSim.M;
let W = null;

const SUN_V = `varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`;

// Photosphere with light physics: granulation and spots set a temperature field; colour is the Planck blackbody ratio
// against the 5772 K photosphere at three wavelengths; limb darkening is a per-channel quadratic law in mu against the
// locally tilted surface; spots are Wilson depressions (parallax + normals) with Evershed-flowing penumbral filaments.
const behind = d => { const c = W.camera.position, l = c.length(); return d.dot(c) / l < R / l + .05 - 0; };
const SUN_F = `uniform float t; uniform float heat; uniform float mode; uniform vec4 spots[8]; varying vec3 vP; varying vec3 vN; varying vec3 vV; ${NOISE} ${PLASMA}
  const float T0 = 5772.;
  vec3 planck(float T){ vec3 lam = vec3(640e-9, 545e-9, 455e-9), x = .014388/(lam*T), x0 = .014388/(lam*T0); return (exp(x0)-1.)/(exp(x)-1.); }
  // sunspot groups: a leader and a follower spot east-west of the region centre plus smaller spots and pores; the group grows
  // with the region's activity (spots[k].w). Penumbrae merge (metaball field) into one ragged shared penumbra, as in AR 12192.
  float spotField(vec3 p, out float um, out float pen, out float fil, out float fac, out float bad){ float D = 0.; um = 0.; pen = 0.; fil = .5; fac = 0.; bad = 0.;
    for (int k = 0; k < 8; k++) { vec3 d = spots[k].xyz; float c = dot(p, d); if (c < .93) continue; float fk = float(k), act = spots[k].w;
      vec3 ax = normalize(cross(vec3(0.,1.,0.001), d)), ay = cross(d, ax); vec2 q = vec2(dot(p - d, ax), dot(p - d, ay));
      float P = 0., U = 0., nearA = 9., nth = 0.;
      for (int j = 0; j < 10; j++) { float fj = float(j); if (fj > 3. + act*6.) break;
        vec2 h2 = vec2(fract(sin(fk*17.3 + fj*7.1)*43758.5), fract(sin(fk*5.7 + fj*13.9)*24634.6));
        vec2 o = j == 0 ? vec2(-.05, .01) : j == 1 ? vec2(.055, -.012) : vec2((h2.x - .5)*.19, (h2.y - .5)*.075);
        float r = (j == 0 ? .034 : j == 1 ? .026 : .006 + .013*h2.x*h2.y)*(.85 + .35*act);
        vec2 dq = q - o; float a = length(dq), wob = n3(vec3(dq/max(a, 1e-4)*1.6, fk*3. + fj*5. + t*.02));
        U = max(U, 1. - smoothstep(r*(.72 + .14*wob), r*(.92 + .14*wob), a));
        if (r > .012) { P += r*1.55/max(a, 1e-4); if (a/r < nearA) { nearA = a/r; nth = atan(dq.y, dq.x); } } }
      float pn = smoothstep(.92, 1.12, P + .22*n3(vec3(q*70., fk)))*(1. - U);
      float f = n3(vec3(cos(nth)*30., sin(nth)*30., nearA*2.4 - t*.2 + fk))*.65 + n3(vec3(cos(nth)*75., sin(nth)*75., nearA*5. - t*.3))*.35;
      D = max(D, max(U, pn*.55)); um = max(um, U); if (pn > pen) { pen = pn; fil = f*.5 + .5; }
      float rq = length(q*vec2(.55, 1.15)); fac = max(fac, (1. - smoothstep(.08, .24, rq))*(1. - pn)*(1. - U)*(.5 + .5*n3(p*260. + fk)));
      bad = max(bad, act*(1. - smoothstep(.1, .3, rq))); }
    return D; }
  void main(){ vec3 p = normalize(vP), V = normalize(cameraPosition - vP), q = p*2.1; float mu0 = max(dot(p, V), .03);
    vec3 w = vec3(fbm(q+vec3(1.7,9.2,t*.035)), fbm(q+vec3(8.3,2.8,-t*.03)), fbm(q+vec3(4.1,6.5,t*.025)));
    float sg = fbm(p*4.2 + w*1.8 + vec3(0., 0., t*.02));
    float um, pen, fil, fac, bad, D = spotField(p, um, pen, fil, fac, bad);
    // Wilson depression: march the view ray into the pit (depth exaggerated for visibility)
    vec3 vt = V - p*dot(V, p), ps = p; if (D > 0.) for (int i = 0; i < 2; i++) { ps = normalize(p - vt*min(.006*D/mu0, .02)); D = spotField(ps, um, pen, fil, fac, bad); }
    vec3 n = p; if (D > 0. || fac > 0.) { vec3 ax = normalize(cross(p, vec3(0.,1.,.001))), ay = cross(p, ax); float e = .002, a1, a2, a3, a4, a5;
      float Dx = spotField(normalize(ps + ax*e), a1, a2, a3, a4, a5), Dy = spotField(normalize(ps + ay*e), a1, a2, a3, a4, a5); n = normalize(p + (ax*(Dx - D) + ay*(Dy - D))/e*.02); }
    // temperature field
    float g1 = n3(ps*70. + w*2.5 + vec3(0., t*.12, 0.))*.5+.5, g2 = n3(ps*170. + w*5. - vec3(t*.2))*.5+.5, gran = smoothstep(.25,.85,g1)*.7 + g2*.3;
    float T = T0 + (gran - .5)*40. + heat*90.*sin(t*2.7 + sg*9.);
    T = mix(T, mix(3950., 4900., smoothstep(.25, .8, fil)), pen);
    float dots = smoothstep(.62, .82, n3(ps*1100. + t*.05)); T = mix(T, 3200. + dots*500., um);
    T += fac*(1. - mu0)*650. + bad*fac*420.;
    // limb darkening against the tilted surface, per channel (stronger in blue)
    float mu = clamp(dot(n, V), 0., 1.), m1 = 1. - mu; vec3 limb = max(vec3(0.), 1. - vec3(.40,.50,.64)*m1 - vec3(.20,.18,.14)*m1*m1);
    vec3 col = plasma(ps, t, mu, 0.)*planck(T)*(.78 + .22*limb);
    if (mode > .5) { // extreme ultraviolet: dark disc, glowing active regions and loops, limb brightening (SDO/AIA look)
      vec3 ch = mode < 1.5 ? vec3(1., .66, .2) : vec3(.2, .92, .88); float net = fbm(p*9. + w)*.5 + .5, ar = 0.;
      for (int k = 0; k < 8; k++) { float a = acos(clamp(dot(p, spots[k].xyz), -1., 1.)); ar += exp(-a*a/(.008 + .012*spots[k].w))*(1.1 + 2.*spots[k].w); }
      float lp = pow(.5 + .5*n3(p*38. + vec3(0., t*.08, 0.) + w*2.), 4.)*2.2, I = .02 + .12*pow(net, 2.2) + ar*(.35 + lp) + heat*.1;
      I *= .55 + 1.1*pow(1. - mu0, 1.6); col = ch*I*1.5 + ch*pow(1. - mu0, 5.)*.9; }
    col += (hash12(gl_FragCoord.xy + fract(t)*97.) - .5)*(3./255.); gl_FragColor = vec4(col, 1.); }`;
const SH_V = 'varying vec3 vN; varying vec3 vV; varying vec2 vUv; void main(){ vUv = uv; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }';
const SH_F = 'uniform float a; uniform sampler2D hx; varying vec3 vN; varying vec3 vV; varying vec2 vUv; void main(){ float m = abs(dot(vN,vV)), f = pow(1.-m, 3.), g = texture2D(hx, vUv*vec2(24., 12.)).r*(.25 + .75*pow(1.-m, 1.5)); gl_FragColor = vec4(vec3(.45,.9,1.)*(f + g*.35)*a, (f + g*.35)*a); }';
const Hof = p => 1.2 + 26 * Math.sqrt(p);


function build() {
  W = createWorld({ id: 'mlw', title: 'Fraud model · live sun', bg: '#030208', exposure: 1.15, bloom: { strength: .85, radius: .6, threshold: .86 }, home: { p: new THREE.Vector3(0, 22, 92), q: new THREE.Vector3(0, 2, 0) }, minD: 30, maxD: 420, spin: .25, freeFly: true, moveSpeed: 35,
    find: 'Find a region', panel: true, card, tip, fn: panelFn,
    buttons: '<button type="button" class="sm" data-wfn="lambda" data-arg="0" title="Visible light: the turbulent plasma photosphere, sunspot groups and the filament corona">Visible</button><button type="button" class="sm" data-wfn="lambda" data-arg="1" title="171 Å extreme ultraviolet: the corona">171 Å</button><button type="button" class="sm" data-wfn="lambda" data-arg="2" title="131 Å extreme ultraviolet: flaring plasma">131 Å</button><button type="button" class="sm" data-wfn="layout" data-arg="spread" title="Spread the regions over the whole sphere">Whole sphere</button><button type="button" class="sm" data-wfn="layout" data-arg="face" title="Put every region on the side facing you, for screenshots">Facing view</button>',
    legend: Object.entries(OUT).map(([k, o]) => `<span><i class="p" style="background:${o.c}"></i>${o.n}</span>`).join('') + '<span>height = fraud probability</span>',
    help: 'Drag to orbit · scroll to zoom · W A S D to fly your ship · E inspect · F scan · click a flare to investigate the outcome, a sunspot for its subsystem',
    rpg: { deck: 'ml', noun: 'Heliophysicist', hue: '#ffd28a', size: 1.2, reach: 11, scaleRef: 70, sim: () => ({ M: M(), SC: S().SC, hint: () => S().hint() }),
      clamp: p => p.length() < R + 6 ? (p.lengthSq() < .01 ? p.set(0, 1, 0) : p).normalize().multiplyScalar(R + 6) : p,
      objects: () => [...W.regs.map(r => ({ key: 'reg:' + r.ref.id, name: r.name, pos: r.d.clone().multiplyScalar(R + 2), hot: r.bad, o: r })),
        ...W.arcs.filter(a => a.on && (a.tr || a.rk || (a.tx && a.tx.k !== 'tn'))).slice(0, 60).map(a => ({ key: a.ref.kind + ':' + a.ref.id, name: a.name, pos: a.hit.position.clone(), hot: !!(a.rk && a.rk.st !== 'ok') || (a.tr && (a.tr.div || a.tr.st === 'diverged')), o: W.objs.find(x => x.arc === a) })).filter(n => n.o)],
      scan: o => { const strip = h => String(h).replace(/<[^>]+>/g, '');
        if (o.arc && o.arc.tx) { const x = o.arc.tx, st = stats(); return { title: `${cls(x.p)}-class flare · transaction ${x.i}`, clue: OUT[x.k].n, lines: [`p(fraud) = ${x.p.toFixed(4)}   threshold ${x.thr.toFixed(4)}`, `decision: ${x.p >= x.thr ? 'ALERT' : 'pass'}   truth: ${x.y ? 'FRAUD' : 'legit'}   → ${OUT[x.k].n.toUpperCase()}`, ...x.cols.map((c, j) => `  ${c.padEnd(14)} ${String(x.row[j]).slice(0, 10).padStart(10)}   ${st ? (((+x.row[j] || 0) - st.mu[j]) / st.sd[j]).toFixed(1) + 'σ' : ''}`)] }; }
        if (o.arc && o.arc.tr) { const r = o.arc.tr; return { title: `HPO trial ${r.id}`, lines: [`status ${r.st}   progress ${Math.round((r.prog || 0) * 100)}%`, `optimizer ${r.opt}   lr ${r.lr ? r.lr.toExponential(2) : '—'}`, `objective ${isFinite(r.obj) ? r.obj.toFixed(4) : '—'}${r.div ? '   DIVERGED' : ''}`] }; }
        if (o.arc && o.arc.rk) { const r = o.arc.rk; return { title: o.arc.name, clue: `${o.arc.name} is ${r.st}`, lines: [`state ${r.st}${r.out ? ' (out of the ring)' : ''}`, `util ${r.util}%  mem ${r.mem}%  temp ${r.temp}°C  ECC ${r.ecc}`] }; }
        const L = regionLines(o.ref.id, M()), bad = L.filter(l => l[2] && /bad|warn/.test(l[2])); return { title: o.name, clue: bad.length ? `${o.name}: ${bad.map(l => l[0] + ' ' + strip(l[1])).join(', ')}` : o.name + ' looks quiet', lines: [...L.map(([k, v, c]) => `${c && /bad|warn/.test(c) ? '⚠' : ' '} ${k.padEnd(18)} ${strip(v)}`), bad.length ? '→ anomaly in this region' : '→ nothing abnormal here'] }; } },
    tour: [['The sun', 'This is the production fraud model. Every flare is one live transaction it scored: the higher the flare, the higher the predicted probability of fraud.', () => ({ p: new THREE.Vector3(0, 22, 92), q: new THREE.Vector3(0, 0, 0) })],
      ['Outcomes', 'Colour is what actually happened: pale gold caught fraud, orange false alarm, violet missed fraud, low red flares are correct passes. Each flare is one draw; the spectrum panel shows the distribution.', () => ({ p: new THREE.Vector3(18, 30, 62), q: dirOf(14, 0).multiplyScalar(R) })],
      ['Investigate', 'Click a flare to see its probability, its unusual features, and how often transactions scored like it really were fraud. The filters in the panel isolate one outcome.', () => ({ p: new THREE.Vector3(-10, 14, 56), q: dirOf(14, 0).multiplyScalar(R) })],
      ['Active regions', 'Sunspots are the subsystems: training, HPO, features, ingestion, the lake, LLM serving and compute. A region that needs attention flares red. HPO trials and training ranks rise as loops over their regions.', () => ({ p: new THREE.Vector3(70, 55, -20), q: new THREE.Vector3(0, 0, 0) })],
      ['Solar wind', 'Feature drift blows a wind off the sun: the stronger the drift (PSI), the denser and more amber it gets.', () => ({ p: new THREE.Vector3(-60, 20, 110), q: new THREE.Vector3(0, 0, 0) })]] });
  const { scene, tex } = W;
  stars(scene, tex, 2400, 1400, '#ffd9b8'); scene.background = nebulaSky(); scene.backgroundIntensity = .55;
  const sunMat = new THREE.ShaderMaterial({ uniforms: { t: { value: 0 }, heat: { value: 0 }, mode: { value: 0 }, spots: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -1, 0, 0)) } }, vertexShader: SUN_V, fragmentShader: SUN_F });
  const sun = new THREE.Mesh(new THREE.SphereGeometry(R, 192, 128), sunMat); scene.add(sun);
  const cor = coronaPlane(R, { size: 3.2 }), corMat = cor.material; scene.add(cor);
  const corona = [glow(tex, '#ff8a2a', R * 4.2, .32), glow(tex, '#ffd28a', R * 2.6, .28), glow(tex, '#ff5a1a', R * 9, .16)]; corona.forEach(c => scene.add(c));
  scene.add(new THREE.AmbientLight('#ffffff', .4)); const pl = new THREE.PointLight('#ffb070', 900, 0, 1.4); scene.add(pl);
  // arcs: flares, trial loops, rank loops share one points cloud
  const pos = new Float32Array(MAXA * PTS * 3), col = new Float32Array(MAXA * PTS * 3), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const fp = new Float32Array(MAXA * 2 * 3), fc = new Float32Array(MAXA * 2 * 3), fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(fp, 3)); fg.setAttribute('color', new THREE.BufferAttribute(fc, 3));
  const feet = new THREE.Points(fg, new THREE.PointsMaterial({ size: 3.6, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); feet.frustumCulled = false; scene.add(feet);
  const bp = new Float32Array(BN * 3), bc = new Float32Array(BN * 3), bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(bp, 3)); bg.setAttribute('color', new THREE.BufferAttribute(bc, 3));
  const burst = new THREE.Points(bg, new THREE.PointsMaterial({ size: 1.1, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); burst.frustumCulled = false; scene.add(burst);
  const cloud = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.55, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); cloud.frustumCulled = false; scene.add(cloud);
  const hitGeo = new THREE.SphereGeometry(1.6, 8, 6), hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const arcs = Array.from({ length: MAXA }, (_, i) => { const hit = new THREE.Mesh(hitGeo, hitMat); hit.visible = false; scene.add(hit); return { i, on: false, hit, A: new THREE.Vector3(), B: new THREE.Vector3(), up: new THREE.Vector3(), H: 0, age: 0, life: 1, c: new THREE.Color(), dead: true }; });
  // solar wind
  const WN = 700, wp = new Float32Array(WN * 3), wv = []; for (let i = 0; i < WN; i++) { const d = new THREE.Vector3().randomDirection(); wv.push({ d, r: R + Math.random() * 120, s: .6 + Math.random() }); }
  const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.BufferAttribute(wp, 3)); const wind = new THREE.Points(wg, new THREE.PointsMaterial({ size: 1.1, map: tex, color: '#ffc46b', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })); wind.frustumCulled = false; scene.add(wind);
  // active regions
  const regs = REG.map(([id, name, tabName, lat, lon, does]) => { const d = dirOf(lat, lon), root = new THREE.Group(); root.position.copy(d.clone().multiplyScalar(R + .05)); root.lookAt(d.clone().multiplyScalar(R * 2)); scene.add(root);
    
    const ring = new THREE.Mesh(new THREE.RingGeometry(4.6, 4.75, 160), new THREE.MeshBasicMaterial({ color: '#ffd28a', transparent: true, opacity: .3, depthWrite: false })); const halo = glow(tex, '#ff3b3b', 16, 0); halo.position.z = 1.5; root.add(ring, halo);
    const hit = new THREE.Mesh(new THREE.SphereGeometry(4.6, 10, 8), hitMat); root.add(hit);
    const o = W.add({ ref: { kind: 'reg', id }, name, tabName, does, d, root, hit, ring, halo, bad: false, focus: () => radial(d, R, 48) });
    o.lab = W.label('src', name, d.clone().multiplyScalar(R + 5.5), { occ: () => behind(d), far: 220, hot: () => o.bad }); o.lab.obj = o; return o; });
  Object.assign(W, { sun, sunMat, corMat, cor, feet, burst, bursts: Array.from({ length: BN }, () => ({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), c: new THREE.Color(), age: 0, life: 1 })), corona, arcs, cloud, wind, wv, regs, filt: { tp: true, fp: true, fn: true, tn: true }, spawnAcc: 0, trialArc: new Map(), rankArc: new Map(), sync: 0 });
  W.sunMat.uniforms.spots.value.forEach((v, k) => { const r = regs[k]; if (r) v.set(r.d.x, r.d.y, r.d.z, 0); });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), new THREE.ShaderMaterial({ uniforms: { a: { value: .5 }, hx: { value: texSet('hex').map } }, vertexShader: SH_V, fragmentShader: SH_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); scene.add(shell);
  Object.assign(W, { shell, zones: [], feed: [] }); W.cme = mkCME(scene, tex); W.shellLab = W.label('zone', 'alert threshold', new THREE.Vector3(), { far: 400 });
  W.onFrame(frame);
}
function zonesFor(cols) { if (W.zonesKey === cols.join()) return; W.zonesKey = cols.join(); W.zones.forEach(z => { z.g.removeFromParent(); W.dropLab(z.lab); }); W.zones = [];
  const d0 = W.regs[0].d, ax = new THREE.Vector3(0, 1, 0).cross(d0).normalize(), ay = d0.clone().cross(ax).normalize(), n = Math.min(8, cols.length);
  for (let j = 0; j < n; j++) { const a = j / n * Math.PI * 2, d = d0.clone().addScaledVector(ax, Math.cos(a) * .32).addScaledVector(ay, Math.sin(a) * .32).normalize(), g = glow(W.tex, '#ffe3a8', 5, 0); g.position.copy(d).multiplyScalar(R + .4); W.scene.add(g);
    W.zones.push({ j, col: cols[j], d, g, heat: 0, lab: W.label('tab', cols[j], d.clone().multiplyScalar(R + 1.6), { far: 120, occ: () => behind(d) }) }); } }


// ---------------------------------------------------------------- coronal mass ejections
const CMEN = 5, CMEP = 360;
function mkCME(scene, tex) { const n = CMEN * CMEP, p = new Float32Array(n * 3), c = new Float32Array(n * 3), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.5, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); pts.frustumCulled = false; scene.add(pts);
  const seeds = Array.from({ length: n }, () => { const r = Math.sqrt(Math.random()) * .5, a = Math.random() * Math.PI * 2, f = Math.random() < .55 ? .93 + Math.random() * .07 : .45 + Math.random() * .5; return [Math.cos(a) * r, Math.sin(a) * r, f, Math.random()]; });
  return { pts, seeds, slots: Array.from({ length: CMEN }, () => ({ on: false, age: 0 })) }; }
function launchCME(dir, col) { const C = W.cme; if (!C) return; const s = C.slots.find(x => !x.on) || C.slots.reduce((a, b) => (a.age > b.age ? a : b)); const ax = new THREE.Vector3(0, 1, 0).cross(dir); if (ax.lengthSq() < .01) ax.set(1, 0, 0); ax.normalize();
  Object.assign(s, { on: true, age: 0, d: dir.clone(), ax, ay: dir.clone().cross(ax).normalize(), v: 10 + Math.random() * 6, c: new THREE.Color(col).lerp(new THREE.Color('#fff6e0'), .5) }); }
function cmeFrame(dt) { const C = W.cme; if (!C) return; const P = C.pts.geometry.attributes.position, Cc = C.pts.geometry.attributes.color, q = new THREE.Vector3(), tint = W.lambda === 2 ? new THREE.Color('#7ff5ea') : W.lambda === 1 ? new THREE.Color('#ffd08a') : null;
  C.slots.forEach((s, k) => { const b = k * CMEP; if (s.on) { s.age += dt; if (s.age > 9) s.on = false; } if (!s.on) { for (let j = 0; j < CMEP; j++) P.setXYZ(b + j, 0, -9999, 0); return; }
    const fade = Math.max(0, 1 - s.age / 9) * Math.min(1, s.age * 3), rad = R + 1 + s.age * s.v, col = tint || s.c, spread = 1 + s.age * .12;
    for (let j = 0; j < CMEP; j++) { const [x, y, f, w] = C.seeds[b + j]; q.copy(s.d).addScaledVector(s.ax, x * spread).addScaledVector(s.ay, y * spread).normalize().multiplyScalar(R + (rad - R) * f + Math.sin(w * 30 + s.age * 2) * .4);
      P.setXYZ(b + j, q.x, q.y, q.z); const br = fade * (f > .92 ? 1.1 : .35) * (.6 + .4 * w); Cc.setXYZ(b + j, col.r * br, col.g * br, col.b * br); } });
  P.needsUpdate = Cc.needsUpdate = true; }
// ---------------------------------------------------------------- data
function live() { const L = M().live.last; if (!L || !L.p) return null; const F = L.sv || L.f; return { p: L.p, y: F.y, X: F.X, cols: F.cols, thr: M().thr }; }
const outOf = (p, y, thr) => p >= thr ? (y ? 'tp' : 'fp') : (y ? 'fn' : 'tn');
function stats() { const L = live(); if (!L) return null; if (W.statsFor === L.p) return W.st;
  const n = L.p.length, bins = 14, lo = -4, hist = Array.from({ length: bins }, () => ({ tp: 0, fp: 0, fn: 0, tn: 0 })), cnt = { tp: 0, fp: 0, fn: 0, tn: 0 }, rel = Array.from({ length: bins }, () => [0, 0, 0]);
  for (let i = 0; i < n; i++) { const p = L.p[i], k = outOf(p, L.y[i], L.thr), b = Math.max(0, Math.min(bins - 1, Math.floor((Math.log10(Math.max(p, 1e-6)) - lo) / -lo * bins))); hist[b][k]++; cnt[k]++; rel[b][0] += p; rel[b][1] += L.y[i]; rel[b][2]++; }
  const mu = L.cols.map((_, j) => L.X.reduce((a, r) => a + (+r[j] || 0), 0) / n), sd = L.cols.map((_, j) => Math.sqrt(L.X.reduce((a, r) => a + ((+r[j] || 0) - mu[j]) ** 2, 0) / n) || 1);
  const idx = { tp: [], fp: [], fn: [], tn: [] }; for (let i = 0; i < n; i++) idx[outOf(L.p[i], L.y[i], L.thr)].push(i);
  W.statsFor = L.p; W.st = { n, bins, lo, hist, cnt, rel, mu, sd, idx, thr: L.thr }; return W.st; }

// ---------------------------------------------------------------- arcs
function setArc(a, foot, spread, H, c, life, ref, name) { if (a.ref) { W.remove(x => x.arc === a); if (a.ref.kind === 'trial') W.trialArc.delete('trial:' + a.ref.id); if (a.ref.kind === 'rank') W.rankArc.delete('rank:' + a.ref.id); } a.tx = a.tr = a.rk = null; const t = new THREE.Vector3().randomDirection().cross(foot).normalize();
  a.A.copy(foot).addScaledVector(t, spread).normalize().multiplyScalar(R); a.B.copy(foot).addScaledVector(t, -spread).normalize().multiplyScalar(R); a.up.copy(foot).normalize();
  a.H = H; a.c.set(c); a.age = 0; a.life = life; a.on = true; a.ph = Math.random() * 6.28; a.burst = false; a.nrm = a.A.clone().sub(a.B).cross(a.up).normalize(); a.dead = false; a.ref = ref; a.name = name; a.hit.visible = true; dipole(a); return a; }
// Loop geometry from magnetostatics: a coronal loop traces a field line of the region's bipole, modelled as a
// horizontal dipole buried at depth D under the midpoint of the footpoints. A dipole field line obeys
// rho = L sin^2(theta) (theta from the dipole axis); through footpoints +-w on the surface, L = rho0^3 / D^2 with
// rho0 = sqrt(w^2 + D^2). D is solved so the apex height L - D equals the loop's height H (bisection; L - D falls
// monotonically with D). Shear (non-potential, twisted field) bends the loop out of its plane into an S-shaped
// sigmoid, the signature of a region about to flare; during a flare's impulsive phase reconnection above the loop
// top pinches it into a cusp.
function dipole(a) { const w = a.A.distanceTo(a.B) / 2 || .01, H = Math.max(.05, a.H), f = D => { const r0 = Math.hypot(w, D); return r0 * r0 * r0 / (D * D) - D - H; };
  let lo = 1e-3, hi = 1e4; for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (f(m) > 0) lo = m; else hi = m; } const D = Math.sqrt(lo * hi), r0 = Math.hypot(w, D);
  a.dip = { w, D, L: r0 * r0 * r0 / (D * D), th0: Math.atan2(D, w) }; a.shear = (Math.random() < .5 ? -1 : 1) * (a.ref && a.ref.kind === 'flare' ? .35 + Math.random() * .35 : .1 + Math.random() * .15); }
// point s in [0,1] along the field line -> chord position u in [0,1] and height h
function fieldLine(a, s, out) { const d = a.dip, th = d.th0 + (Math.PI - 2 * d.th0) * s, sn = Math.sin(th), rho = d.L * sn * sn; out.u = (d.w - rho * Math.cos(th)) / (2 * d.w); out.h = Math.max(0, rho * sn - d.D); return out; }
const FL = { u: 0, h: 0 };
const freeArc = () => W.arcs.find(a => !a.on) || W.arcs.filter(a => a.ref.kind === 'flare').sort((x, y) => (y.age / y.life) - (x.age / x.life))[0];
function spawnFlare(st, L) { const pick = Math.random(), pool = pick < .12 ? st.idx.fn : pick < .3 ? st.idx.tp : pick < .5 ? st.idx.fp : st.idx.tn, live = Object.keys(W.filt).filter(k => W.filt[k]);
  let arr = pool; const k0 = pool === st.idx.fn ? 'fn' : pool === st.idx.tp ? 'tp' : pool === st.idx.fp ? 'fp' : 'tn'; if (!W.filt[k0]) { if (!live.length) return; arr = st.idx[live[Math.floor(Math.random() * live.length)]]; }
  if (W.band) arr = arr.filter(i => L.p[i] >= W.band[0] && L.p[i] < W.band[1]); if (!arr.length) return; const i = arr[Math.floor(Math.random() * arr.length)], p = L.p[i], k = outOf(p, L.y[i], L.thr);
  zonesFor(L.cols); const row = L.X[i]; let jb = 0, zb = 0; W.zones.forEach(Z => { const z = ((+row[Z.j] || 0) - st.mu[Z.j]) / st.sd[Z.j]; if (Math.abs(z) > Math.abs(zb)) { zb = z; jb = Z.j; } });
  const Z = W.zones.find(x => x.j === jb), foot = (Z ? Z.d.clone() : W.regs[0].d.clone()).add(new THREE.Vector3().randomDirection().multiplyScalar(.035)).normalize(); if (Z && p >= L.thr) Z.heat = Math.min(3, Z.heat + 1);
  const a = freeArc(); if (!a) return; setArc(a, foot, .04 + Math.sqrt(p) * .16, Hof(p), OUT[k].c, 4 + Math.sqrt(p) * 6, { kind: 'flare', id: String(i) }, `Transaction ${i}`);
  a.tx = { i, p, y: L.y[i], k, row: L.X[i], cols: L.cols, thr: L.thr, drv: Z ? Z.col : null, dz: zb }; if (k !== 'tn') { W.feed.unshift(a.tx); W.feed.length = Math.min(W.feed.length, 6); } W.add({ ref: a.ref, arc: a, hit: a.hit, get dead() { return a.dead; }, focus: () => radial(a.up, R + a.H * .5, 34 + a.H * 1.2) }); }
function eject(a) { if (a.tx && a.tx.p >= .5) launchCME(a.A.clone().lerp(a.B, .5).normalize(), a.c); const apex = a.A.clone().lerp(a.B, .5).normalize(), n = Math.round(22 + a.tx.p * 60), base = apex.clone().multiplyScalar(R + a.H);
  for (let i = 0; i < n; i++) { const b = W.bursts.find(x => !x.on); if (!b) return; const dir = apex.clone().addScaledVector(new THREE.Vector3().randomDirection(), .55).normalize();
    Object.assign(b, { on: true, age: 0, life: 1.6 + Math.random() * 1.8 }); b.p.copy(base).addScaledVector(new THREE.Vector3().randomDirection(), .6); b.v.copy(dir).multiplyScalar(6 + Math.random() * 16 * (.4 + a.tx.p)); b.c.copy(a.c).lerp(new THREE.Color('#fff4d6'), Math.random() * .5); } }
function syncLoops() { const m = M(), H = m.hpo, reg = W.regs.find(r => r.ref.id === 'hpo').d, trials = (H.trials || []).slice(-24);
  const keep = new Set(); trials.forEach(tr => { const key = 'trial:' + tr.id; keep.add(key); let a = W.trialArc.get(key); const c = tr.st === 'diverged' || tr.div ? '#ff3b5c' : tr.st === 'pruned' ? '#8a8fa6' : tr.st === 'done' ? '#ffe08a' : '#7fe8ff';
    if (!a) { a = freeArc(); if (!a) return; const foot = reg.clone().add(new THREE.Vector3((hash(key) - .5) * .5, (hash(key + 'y') - .5) * .5, (hash(key + 'z') - .5) * .5)).normalize(); setArc(a, foot, .07, 3, c, 1e9, { kind: 'trial', id: String(tr.id) }, `Trial ${tr.id}`); a.grow = 1; W.trialArc.set(key, a);
      W.add({ ref: a.ref, arc: a, hit: a.hit, get dead() { return a.dead; }, focus: () => radial(a.up, R + a.H * .5, 40) }); }
    a.c.set(c); a.tr = tr; a.H = 2 + 14 * Math.min(1, tr.prog || 0) * (tr.st === 'pruned' ? .5 : 1); });
  for (const [k, a] of W.trialArc) if (!keep.has(k)) { a.on = false; a.dead = true; a.hit.visible = false; W.trialArc.delete(k); W.remove(x => x.arc === a); }
  const rg = W.regs.find(r => r.ref.id === 'train').d; (m.run.ranks || []).forEach((rk, j) => { const key = 'rank:' + j; let a = W.rankArc.get(key); const bad = rk.st !== 'ok' || rk.out, c = bad ? '#ff3b5c' : m.run.status === 'running' ? '#ffd28a' : '#8a8fa6';
    if (!a) { a = freeArc(); if (!a) return; const ang = j / m.run.ranks.length * Math.PI * 2, t1 = new THREE.Vector3(0, 1, 0).cross(rg).normalize(), t2 = rg.clone().cross(t1); const foot = rg.clone().addScaledVector(t1, Math.cos(ang) * .12).addScaledVector(t2, Math.sin(ang) * .12).normalize();
      setArc(a, foot, .05, 5, c, 1e9, { kind: 'rank', id: String(j) }, `Rank ${j} · ${rk.node}`); W.rankArc.set(key, a); W.add({ ref: a.ref, arc: a, hit: a.hit, get dead() { return a.dead; }, focus: () => radial(a.up, R + 4, 40) }); }
    a.c.set(c); a.rk = rk; a.H = bad ? 9 + Math.sin(performance.now() / 300) : 4 + rk.util / 40; });
  for (const [k, a] of W.rankArc) if (+k.split(':')[1] >= (m.run.ranks || []).length) { a.on = false; a.dead = true; W.rankArc.delete(k); W.remove(x => x.arc === a); } }

function frame(dt, t, now) {
  const m = M(); if (!m) return; const run = m.running ? Math.min(3, m.speed || 1) : .35;
  if (now - W.sync > 500) { W.sync = now; try { syncSlow(); } catch (e) { console.error(e); } }
  W.sunMat.uniforms.t.value = t; W.corMat.uniforms.t.value = t; W.corMat.uniforms.heat.value = W.sunMat.uniforms.heat.value; W.cor.quaternion.copy(W.camera.quaternion); 
  const cd = W.camera.position.length(); if (W.bloom) W.bloom.strength = .25 + .6 * Math.min(1, Math.max(0, (cd - 45) / 70)); W.corona[2].material.opacity = (W.corAmp ?? 1) * .16 * Math.min(1, Math.max(0, (cd - 70) / 80)); W.corona[0].scale.setScalar(R * Math.min(4.2, Math.max(2.2, cd / 24))); W.corona[0].material.opacity = (W.corAmp ?? 1) * (.3 + .05 * Math.sin(t * .8)) * Math.min(1, Math.max(.2, (cd - 40) / 60));
  const st = stats(), L = live(); if (st && L) { W.spawnAcc += dt * 7 * run; while (W.spawnAcc > 1) { W.spawnAcc--; spawnFlare(st, L); } }
  const P = W.cloud.geometry.attributes.position, C = W.cloud.geometry.attributes.color, FP = W.feet.geometry.attributes.position, FC = W.feet.geometry.attributes.color, v = new THREE.Vector3(), up = new THREE.Vector3();
  for (const a of W.arcs) { const base = a.i * PTS; if (!a.on) { for (let j = 0; j < PTS; j++) P.setXYZ(base + j, 0, 0, -9999); FP.setXYZ(a.i * 2, 0, 0, -9999); FP.setXYZ(a.i * 2 + 1, 0, 0, -9999); continue; }
    const isF = a.ref.kind === 'flare'; a.age += dt * (isF ? run : 1); const k = a.age / a.life; if (isF && k >= 1) { a.on = false; a.dead = true; a.hit.visible = false; W.remove(x => x.arc === a); continue; }
    const grow = isF ? 1 - Math.pow(1 - Math.min(1, a.age / 1.1), 3) : 1, fade = isF ? (k > .65 ? Math.max(0, 1 - (k - .65) / .35) : 1) : 1, sel = W.sel && W.sel.arc === a, hov = W.hover && W.hover.arc === a, boost = sel || hov ? 2.2 : 1;
    const flash = isF ? 1 + 2.2 * Math.exp(-a.age * 2.2) : 1, drain = isF && k > .65 ? (k - .65) / .35 : 0, tw = .12 + a.H * .035, dim = isF && a.tx && a.tx.k === 'tn' ? .6 : 1;
    const cusp = isF && k < .35 ? 1 - k / .35 : 0;
    for (let j = 0; j < PTS; j++) { const s = j / (PTS - 1) * grow, strand = j % 2 ? 1 : -1; fieldLine(a, s, FL); const u = FL.u, hn = FL.h / Math.max(.05, a.H), sn = Math.min(1, hn * 1.2 + Math.sin(Math.PI * s) * .2);
      const h = FL.h * (1 - drain * .35) + cusp * a.H * .22 * Math.exp(-Math.pow((u - .5) / .06, 2));
      v.copy(a.A).lerp(a.B, u).normalize(); up.copy(v); v.multiplyScalar(R + .2 + h);
      // sigmoid shear out of the loop plane, plus thin twisted strands (the flux rope) that wind around the axis
      v.addScaledVector(a.nrm, a.shear * a.dip.w * Math.sin(2 * Math.PI * u) * (.35 + hn) + strand * tw * .7 * Math.sin(s * Math.PI * 9 + t * 3.1 + a.ph) * sn);
      v.addScaledVector(up, strand * tw * .45 * Math.cos(s * Math.PI * 9 + t * 3.1 + a.ph) * sn);
      P.setXYZ(base + j, v.x, v.y, v.z);
      const flow = (.4 + .6 * Math.pow(.5 + .5 * Math.sin(s * 26 - t * 6.5 * (isF ? 1 : .6) + a.ph), 3)) * (1 - drain * .7), rain = drain > 0 ? Math.pow(.5 + .5 * Math.sin(Math.abs(s - .5) * 40 - t * 7 + a.ph), 10) * Math.min(1, drain * 2.2) * 1.6 : 0, f = fade * boost * (flow + rain) * flash * dim * (.55 + .45 * sn); C.setXYZ(base + j, a.c.r * f, a.c.g * f, a.c.b * f); }
    const ff = (isF ? .45 + 1.6 * Math.exp(-a.age * 1.8) : .35) * fade * dim; for (const [n, X] of [[0, a.A], [1, a.B]]) { v.copy(X).normalize().multiplyScalar(R + .35); FP.setXYZ(a.i * 2 + n, v.x, v.y, v.z); FC.setXYZ(a.i * 2 + n, Math.min(1, a.c.r * ff + .15 * ff), a.c.g * ff, a.c.b * ff); }
    if (isF && !a.burst && a.age > .8 && a.tx && a.tx.p >= a.tx.thr) { a.burst = true; eject(a); }
    v.copy(a.A).lerp(a.B, .5 * grow).normalize().multiplyScalar(R + a.H * Math.sin(Math.PI * .5 * grow)); a.hit.position.copy(v); a.hit.scale.setScalar(isF ? .7 + a.H / 14 : 1); }
  P.needsUpdate = C.needsUpdate = FP.needsUpdate = FC.needsUpdate = true;
  cmeFrame(dt * run);
  for (const Z of W.zones) { Z.heat = Math.max(0, Z.heat - dt * .35 * run); Z.g.material.opacity = Math.min(.95, .12 + Z.heat * .3); Z.g.scale.setScalar(4 + Z.heat * 2.5); } W.shell.material.uniforms.a.value = .32 + .06 * Math.sin(t * 1.3);
  const BP = W.burst.geometry.attributes.position, BC = W.burst.geometry.attributes.color; W.bursts.forEach((b, i) => { if (!b.on) { BP.setXYZ(i, 0, 0, -9999); return; } b.age += dt * run; if (b.age > b.life) { b.on = false; BP.setXYZ(i, 0, 0, -9999); return; }
    b.v.multiplyScalar(1 - dt * .35); b.p.addScaledVector(b.v, dt * run); const f = Math.pow(1 - b.age / b.life, 1.6); BP.setXYZ(i, b.p.x, b.p.y, b.p.z); BC.setXYZ(i, b.c.r * f, b.c.g * f, b.c.b * f); }); BP.needsUpdate = BC.needsUpdate = true;
  const wp = W.wind.geometry.attributes.position, drift = Math.max(0, ...(m.drift || []).map(d => d.psi)); W.wind.material.opacity = Math.min(.9, drift * 3.2); W.wind.material.color.set(drift > .25 ? '#ffb347' : drift > .1 ? '#ffd28a' : '#fff2d8');
  W.wv.forEach((q, i) => { q.r += dt * q.s * (8 + drift * 90); if (q.r > R + 140) { q.r = R + 1; q.d.randomDirection(); } wp.setXYZ(i, q.d.x * q.r, q.d.y * q.r, q.d.z * q.r); }); wp.needsUpdate = true;
  for (const r of W.regs) { r.halo.material.opacity = r.bad ? .35 + .35 * Math.sin(t * 5) : 0; r.ring.material.color.set(r.bad ? '#ff4b4b' : W.sel === r || W.hover === r ? '#ffffff' : '#ffd28a'); r.ring.material.opacity = (r.bad ? .9 : W.sel === r || W.hover === r ? .7 : .22) * .35; }
}
function syncSlow() { const m = M(), b = W.deck.badge || (() => false); let bad = 0; for (const r of W.regs) { r.bad = !!b(TAB[r.ref.id]); bad += r.bad; }
  W.sunMat.uniforms.heat.value = W.regs[0].bad ? 1 : 0; W.regs.forEach((r, k) => { if (k < 8) W.sunMat.uniforms.spots.value[k].w = r.bad ? 1 : 0; });
  { const rr = R + .2 + Hof(m.thr || .1); W.shell.scale.setScalar(rr); W.shellLab.pos.set(0, rr + 1.2, 0); W.shellLab.el.textContent = `alert threshold · p ≥ ${(m.thr || 0).toFixed(3)}`; } syncLoops(); panel(); if (W.sel) W.card();
  const sc = m.scen && S().SC[m.scen], st = stats(); W.status(sc && !m.resolved ? `<b class="tr">PAGE · ${esc(sc.name)}</b> ${bad} region${bad === 1 ? '' : 's'} flaring` : `${m.prod} serving · ${st ? st.n.toLocaleString('en-US') : 0} live outcomes · ${bad ? bad + ' region' + (bad === 1 ? '' : 's') + ' flaring' : 'quiet sun'}`); }

// ---------------------------------------------------------------- panel, tip, card
const last = a => a && a.length ? a[a.length - 1][1] : NaN, pc = (v, d = 1) => isFinite(v) ? (v * 100).toFixed(d) + '%' : '—';
function panel() { const E = W.panelEl, st = stats(); if (!E || !st) return; const m = M(), w = 300, h = 96, bw = w / st.bins, mx = Math.max(1, ...st.hist.map(b => b.tp + b.fp + b.fn + b.tn));
  const yv = c => h - Math.log10(1 + c) / Math.log10(1 + mx) * (h - 4); let bars = '';
  st.hist.forEach((b, i) => { let acc = 0; for (const k of ['tn', 'fp', 'fn', 'tp']) { if (!b[k]) continue; const y0 = yv(acc), y1 = yv(acc + b[k]); acc += b[k]; bars += `<rect x="${(i * bw + 1).toFixed(1)}" y="${y1.toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${Math.max(.8, y0 - y1).toFixed(1)}" fill="${OUT[k].c}" opacity="${W.filt[k] ? .9 : .18}"/>`; } });
  const tx = (Math.log10(st.thr) - st.lo) / -st.lo * w, inB = W.band ? [((Math.log10(W.band[0]) - st.lo) / -st.lo * w), ((Math.log10(W.band[1]) - st.lo) / -st.lo * w)] : null;
  const hits = st.hist.map((b, i) => `<rect x="${i * bw}" y="0" width="${bw}" height="${h}" fill="transparent" data-wfn="band" data-arg="${i}" style="cursor:pointer"><title>${(10 ** (st.lo + i * -st.lo / st.bins)).toExponential(0)}–${(10 ** (st.lo + (i + 1) * -st.lo / st.bins)).toExponential(0)}: ${b.tp + b.fp + b.fn + b.tn} transactions</title></rect>`).join('');
  const rel = st.rel.filter(r => r[2] >= 20).map(r => [r[0] / r[2], r[1] / r[2]]), relSvg = rel.map(([x, y]) => `<circle cx="${(x * 90).toFixed(1)}" cy="${(90 - y * 90).toFixed(1)}" r="2.6" fill="#fff1c2"/>`).join('');
  const prec = st.cnt.tp / Math.max(1, st.cnt.tp + st.cnt.fp), rec = st.cnt.tp / Math.max(1, st.cnt.tp + st.cnt.fn);
  const h2 = `<div class="dwph"><b>Flare spectrum</b><span>${st.n.toLocaleString('en-US')} live scores, log scale</span></div>
    <svg viewBox="0 -2 ${w} ${h + 16}" class="dwspec" role="img" aria-label="Histogram of predicted fraud probability by outcome">${inB ? `<rect x="${inB[0]}" y="0" width="${inB[1] - inB[0]}" height="${h}" fill="#7fe8ff" opacity=".12"/>` : ''}${bars}<line x1="${tx}" x2="${tx}" y1="0" y2="${h}" stroke="#fff" stroke-dasharray="3 3"/><text x="${Math.min(w - 60, tx + 4)}" y="10" fill="#fff" font-size="10">alert ≥ ${st.thr.toFixed(3)}</text>
      <text x="0" y="${h + 12}" fill="#9aa8bb" font-size="10">0.0001</text><text x="${w / 2 - 10}" y="${h + 12}" fill="#9aa8bb" font-size="10">0.01</text><text x="${w - 8}" y="${h + 12}" fill="#9aa8bb" font-size="10" text-anchor="end">1</text>${hits}</svg>
    <div class="dwchips">${Object.entries(OUT).map(([k, o]) => `<button type="button" class="dwchip" data-wfn="filt" data-arg="${k}" aria-pressed="${W.filt[k]}"><i style="background:${o.c}"></i>${o.n} <b>${st.cnt[k].toLocaleString('en-US')}</b></button>`).join('')}${W.band ? `<button type="button" class="dwchip" data-wfn="band" data-arg="-1">Clear band ×</button>` : ''}</div>
    <div class="dwrow"><svg viewBox="-4 -4 98 98" class="dwrel" role="img" aria-label="Calibration: predicted against observed fraud rate"><rect x="0" y="0" width="90" height="90" fill="none" stroke="#33405a"/><line x1="0" y1="90" x2="90" y2="0" stroke="#5a6a88" stroke-dasharray="2 3"/>${relSvg}</svg>
      <dl><dt>Precision</dt><dd>${pc(prec)}</dd><dt>Recall</dt><dd>${pc(rec)}</dd><dt>AUC</dt><dd>${isFinite(last(m.live.auc)) ? last(m.live.auc).toFixed(3) : '—'}</dd><dt>ECE</dt><dd>${pc(last(m.live.ece), 2)}</dd><dd class="dwsub" style="grid-column:1/-1">Dots on the diagonal mean a flare's height is an honest probability.</dd></dl></div>`;
  const feed = W.feed.length ? `<div class="dwph" style="margin-top:8px"><b>Latest eruptions</b><span>the zone it rose from</span></div><div class="dwfeed">${W.feed.map(f => `<button type="button" class="dwfi" data-wsel="flare:${f.i}"><i style="background:${OUT[f.k].c}"></i><b>${cls(f.p)} ${f.p.toFixed(3)}</b> ${OUT[f.k].n}${f.drv ? ` · ${esc(f.drv)} ${f.dz >= 0 ? '+' : ''}${f.dz.toFixed(1)}σ` : ''}</button>`).join('')}</div>` : '';
  const h3 = h2 + feed; if (E.dataset.h !== h3) { E.innerHTML = h3; E.dataset.h = h3; } }
function setLambda(m, save) { m = +m || 0; W.lambda = m; if (save) try { localStorage.setItem('area16-sun-view', m); } catch (e) { } W.sunMat.uniforms.mode.value = m; const cu = W.corMat.uniforms; cu.c1.value.set(m === 1 ? '#ffc870' : m === 2 ? '#8ffff2' : '#ffb347'); cu.c2.value.set(m === 1 ? '#c07010' : m === 2 ? '#0f9aa8' : '#ff4a0a'); cu.amp.value = m ? .9 : 1;
  const gc = m === 1 ? ['#ffb347', '#ffd28a', '#ff8a2a'] : m === 2 ? ['#3fe8dc', '#9ffff4', '#1bb5c0'] : ['#ff8a2a', '#ffd28a', '#ff5a1a']; W.corona.forEach((c, i) => c.material.color.set(gc[i])); W.corAmp = m ? 1 : .6;
  if (W.ui) W.ui.querySelectorAll('[data-wfn=lambda]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.arg === m))); }
function panelFn(fn, arg) { if (fn === 'lambda') return setLambda(arg, true); if (fn === 'layout') { relayout(arg); if (arg === 'face') W.flyTo(new THREE.Vector3(0, 22, 92), new THREE.Vector3(0, 2, 0), 1200); return; } const st = stats(); if (fn === 'filt1') { for (const k in W.filt) W.filt[k] = k === arg; } if (fn === 'filt') { W.filt[arg] = !W.filt[arg]; if (!Object.values(W.filt).some(Boolean)) W.filt[arg] = true; }
  if (fn === 'band') { const i = +arg; W.band = i < 0 || !st || (W.band && W.band.i === i) ? null : Object.assign([10 ** (st.lo + i * -st.lo / st.bins), 10 ** (st.lo + (i + 1) * -st.lo / st.bins)], { i }); }
  W.arcs.forEach(a => { if (a.on && a.tx && (!W.filt[a.tx.k] || (W.band && (a.tx.p < W.band[0] || a.tx.p >= W.band[1])))) a.age = Math.max(a.age, a.life * .7); }); panel(); }
function tip(o) { if (o.arc && o.arc.tx) { const x = o.arc.tx; return `<b>${cls(x.p)}-class flare · p = ${x.p < .001 ? x.p.toExponential(1) : x.p.toFixed(3)}</b><span>${OUT[x.k].n} · transaction ${x.i}${x.drv ? ` · driven by ${esc(x.drv)} (${x.dz >= 0 ? '+' : ''}${x.dz.toFixed(1)}σ)` : ''}</span>`; }
  if (o.arc && o.arc.tr) { const r = o.arc.tr; return `<b>Trial ${r.id} · ${esc(r.st)}</b><span>${esc(r.opt || '')} · lr ${r.lr ? r.lr.toExponential(1) : '—'} · ${Math.round((r.prog || 0) * 100)}% done</span>`; }
  if (o.arc && o.arc.rk) { const r = o.arc.rk; return `<b>${esc(o.arc.name)}</b><span>${esc(r.st)} · util ${r.util}% · ${r.temp}°C</span>`; }
  return `<b>${esc(o.name)}</b><span>${o.bad ? 'needs attention' : 'quiet'} · click to inspect</span>`; }
function card(o) { const m = M();
  if (o.arc && o.arc.tx) { const x = o.arc.tx, st = stats(), L = live(), lo = x.p / 1.6, hi = x.p * 1.6; let n = 0, f = 0; if (L) for (let i = 0; i < L.p.length; i++) if (L.p[i] >= lo && L.p[i] <= hi) { n++; f += L.y[i]; }
    const z = x.cols.map((c, j) => ({ c, v: x.row[j], z: st ? ((+x.row[j] || 0) - st.mu[j]) / st.sd[j] : 0 })).sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 5);
    const fmt = v => typeof v === 'number' ? (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3)) : esc(v);
    return `<div class="dwch"><i style="background:${OUT[x.k].c}"></i><div><b>${cls(x.p)}-class flare · transaction ${x.i}</b><span>${OUT[x.k].n}: ${OUT[x.k].d}</span></div></div>
      <dl><dt>Predicted</dt><dd><b>${(x.p * 100).toFixed(x.p < .01 ? 3 : 1)}%</b> chance of fraud</dd><dt>Decision</dt><dd>${x.p >= x.thr ? 'alert' : 'pass'} (threshold ${(x.thr * 100).toFixed(1)}%)</dd><dt>Erupted from</dt><dd>${x.drv ? `the <b>${esc(x.drv)}</b> zone: its most unusual feature (${x.dz >= 0 ? '+' : ''}${x.dz.toFixed(1)}σ)` : '—'}</dd><dt>Actually</dt><dd class="${x.y ? 'st-bad' : 'st-ok'}">${x.y ? 'fraud' : 'legitimate'}</dd>
      <dt>Like it</dt><dd>${n ? `${f} of ${n} transactions scored ${(lo * 100).toFixed(lo < .01 ? 3 : 1)}–${(hi * 100).toFixed(hi < .01 ? 3 : 1)}% were fraud (<b>${pc(f / n)}</b>)` : '—'}</dd></dl>
      <p class="dwsub">${n >= 20 ? (Math.abs(f / n - x.p) < Math.max(.02, x.p * .5) ? 'The probability is honest here: observed fraud matches the prediction.' : f / n > x.p ? 'Under-confident here: more transactions like this are fraud than the model says.' : 'Over-confident here: fewer transactions like this are fraud than the model says.') : 'Too few transactions score like this to judge calibration.'}</p>
      <b class="dwsub">Most unusual features</b><table class="dwtbl">${z.map(r => `<tr><td>${esc(r.c)}</td><td>${fmt(r.v)}</td><td class="${Math.abs(r.z) > 2 ? 'st-warn' : ''}">${r.z >= 0 ? '+' : ''}${r.z.toFixed(1)}σ</td></tr>`).join('')}</table>
      <div class="dwca"><button type="button" class="sm" data-wfn="filt1" data-arg="${x.k}">Show only ${OUT[x.k].n.toLowerCase()}</button><button type="button" class="sm" data-wgo="models">Open in Models</button><button type="button" class="sm" data-wgo="feat">Feature store</button></div>`; }
  if (o.arc && o.arc.tr) { const r = o.arc.tr, H = m.hpo; return `<div class="dwch"><i style="background:#7fe8ff"></i><div><b>HPO trial ${r.id}</b><span>${esc(H.method)} search · ${esc(r.st)}</span></div></div>
      <dl><dt>Optimizer</dt><dd>${esc(r.opt)}</dd><dt>Learning rate</dt><dd>${r.lr ? r.lr.toExponential(2) : '—'}</dd>${r.wd != null ? `<dt>Weight decay</dt><dd>${(+r.wd).toExponential(1)}</dd>` : ''}<dt>Progress</dt><dd>${Math.round((r.prog || 0) * 100)}%</dd><dt>Objective</dt><dd>${isFinite(r.obj) ? r.obj.toFixed(4) : '—'}</dd><dt>Best so far</dt><dd>${H.best != null && isFinite(H.best) ? (+H.best).toFixed(4) : '—'}</dd></dl>
      <p class="dwsub">Each trial is a draw from the search: it can finish, be pruned early or diverge. Loop height is progress.</p><div class="dwca"><button type="button" class="sm" data-wgo="hpo">Open HPO</button></div>`; }
  if (o.arc && o.arc.rk) { const r = o.arc.rk, run = m.run; return `<div class="dwch"><i style="background:${r.st === 'ok' ? '#ffd28a' : '#ff3b5c'}"></i><div><b>${esc(o.arc.name)}</b><span>${esc(run.id)} · ${esc(run.status)}</span></div></div>
      <dl><dt>State</dt><dd class="${r.st === 'ok' ? 'st-ok' : 'st-bad'}">${esc(r.st)}</dd><dt>GPU util</dt><dd>${r.util}%</dd><dt>Memory</dt><dd>${r.mem}%</dd><dt>Temp</dt><dd>${r.temp}°C</dd><dt>ECC errors</dt><dd>${r.ecc}</dd><dt>Step</dt><dd>${run.step.toLocaleString('en-US')} / ${run.total.toLocaleString('en-US')}</dd><dt>Throughput</dt><dd>${run.tput.toFixed(2)} of ${run.ideal.toFixed(2)} ideal</dd></dl>
      <div class="dwca"><button type="button" class="sm" data-wgo="train">Open Training</button><button type="button" class="sm" data-wgo="compute">Compute & fleets</button></div>`; }
  const id = o.ref.id, lines = regionLines(id, m);
  return `<div class="dwch"><i style="background:${o.bad ? '#ff4b4b' : '#ffd28a'}"></i><div><b>${esc(o.name)}</b><span>${o.bad ? 'needs attention' : 'quiet'}</span></div></div><p>${esc(o.does)}</p><dl>${lines.map(([k, v, c]) => `<dt>${esc(k)}</dt><dd${c ? ` class="${c}"` : ''}>${v}</dd>`).join('')}</dl>
    <div class="dwca"><button type="button" class="sm" data-wgo="${TAB[id]}">Open ${esc(o.tabName)}</button></div>`; }
function regionLines(id, m) { const r = m.run, H = m.hpo;
  if (id === 'models') return [['Production', esc(m.prod)], ['Canary', m.canary ? esc(m.canary.v || m.canary.ver || 'yes') : 'none'], ['AUC', last(m.live.auc).toFixed(3)], ['Recall', pc(last(m.live.recall))], ['ECE', pc(last(m.live.ece), 2)], ['Threshold', m.thr.toFixed(3)]];
  if (id === 'train') return [['Run', esc(r.id)], ['Status', esc(r.status), r.nan || r.status === 'crashed' ? 'st-bad' : ''], ['Step', `${r.step.toLocaleString('en-US')} / ${r.total.toLocaleString('en-US')}`], ['Throughput', `${r.tput.toFixed(2)} of ${r.ideal.toFixed(2)}`, r.tput < r.ideal * .6 ? 'st-warn' : ''], ['Ranks', `${r.ranks.filter(x => x.st !== 'ok' || x.out).length} unhealthy of ${r.ranks.length}`]];
  if (id === 'hpo') return [['Status', esc(H.status)], ['Method', esc(H.method)], ['Trials', String(H.trials.length)], ['GPU-hours', (H.gpuh || 0).toFixed(1)], ['Best', H.best != null && isFinite(H.best) ? (+H.best).toFixed(4) : '—']];
  if (id === 'feat') { const d = [...m.drift].sort((a, b) => b.psi - a.psi)[0], stale = m.feats.filter(f => f.stage === 'production' && f.sla && f.fresh > f.sla).length; return [['Most drifted', d ? `${esc(d.feature)} · PSI ${d.psi.toFixed(3)}` : '—', d && d.psi > .25 ? 'st-bad' : d && d.psi > .1 ? 'st-warn' : ''], ['Stale features', String(stale), stale ? 'st-warn' : ''], ['Features', String(m.feats.length)]]; }
  if (id === 'ingest') { const bad = m.data.etl.filter(e => e.status !== 'ok' && e.status !== 'succeeded'); return [['Sources', String(m.data.sources.length)], ['Source errors', String(m.data.sources.filter(s => s.err).length)], ['ETL jobs', `${m.data.etl.length} · ${bad.length} not ok`, bad.length ? 'st-warn' : '']]; }
  if (id === 'lake') return [['Tables', String(m.lake.length)], ['Small-file tables', String(m.lake.filter(x => x.small > .5).length)], ['Size', `${Math.round(m.lake.reduce((a, x) => a + (x.tb || 0), 0))} TB`]];
  if (id === 'llm') { const e = S().llmEst(); return [['Arch', esc(m.llm.arch)], ['Utilisation', pc(e.util, 0), e.util > 1 ? 'st-bad' : ''], ['Cost / 1k', '$' + (+e.cost).toFixed(2)], ['Dropped', pc(e.drop), e.drop > .05 ? 'st-bad' : ''], ['Out of memory', e.oom ? 'yes' : 'no', e.oom ? 'st-bad' : '']]; }
  if (id === 'compute') { const f = m.fleet; return [['Pending pods', String(f.alloc ? f.alloc.pending : 0), f.alloc && f.alloc.pending ? 'st-warn' : ''], ['Train spot share', pc(f.pools['train-a100'].spot, 0)], ['Pools', Object.keys(f.pools).join(', ')]]; }
  return []; }

export function mount(container, deck) { const first = !W; if (!W) build(); W.mount(container, deck); W.sync = 0; if (first) { W.ui = container; relayout(layoutOf()); let l = 2; try { const v = localStorage.getItem('area16-sun-view'); if (v != null) l = +v || 0; } catch (e) { } setLambda(l); } }
window.MLWorld = { mount, get state() { return W && { arcs: W.arcs.filter(a => a.on).length, flares: W.arcs.filter(a => a.on && a.tx).length, trials: W.trialArc.size, ranks: W.rankArc.size, sel: W.sel && W.sel.ref, bad: W.regs.filter(r => r.bad).map(r => r.ref.id) }; }, select: (k, id) => W && W.select({ kind: k, id }, true), W: () => W };
