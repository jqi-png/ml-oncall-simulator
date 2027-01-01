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
import { NOISE, PLASMA, coronaPlane, lensFlare } from '../ui/sunfx.js';
import { texSet } from '../ui/texgen.js';
// a procedural texture set with its own tiling
const TSC = {}, TS = (kind, rx, ry = rx) => { const key = kind + rx + ':' + ry; if (TSC[key]) return TSC[key]; const s = texSet(kind), o = TSC[key] = {}; for (const k in s) { const t = s[k].clone(); t.repeat.set(rx, ry); t.needsUpdate = true; o[k] = t; } return o; };
import { RoomEnvironment } from '../vendor/three/environments/RoomEnvironment.js';
import { EffectComposer } from '../vendor/three/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/three/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/three/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/three/postprocessing/OutputPass.js';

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
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.25; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#040a12'); scene.fog = new THREE.FogExp2('#06121b', .0026);
  const camera = new THREE.PerspectiveCamera(48, 1, .1, 4000); camera.position.set(0, 64, 100);
  const controls = new OrbitControls(camera, renderer.domElement); Object.assign(controls, { enableDamping: true, dampingFactor: .08, maxPolarAngle: Math.PI * .47, minDistance: 12, maxDistance: 260, autoRotate: !matchMedia('(prefers-reduced-motion: reduce)').matches, autoRotateSpeed: .35, screenSpacePanning: false });
  controls.target.set(0, 4, 0);
  scene.add(new THREE.HemisphereLight('#9fd4f0', '#0c1220', .8)); const sun = new THREE.DirectionalLight('#ffe7c4', 1.6); sun.position.set(-120, 130, -160); scene.add(sun);
  const core = new THREE.PointLight('#6cf0ff', 60, 90, 1.6); core.position.set(0, 16, 0); scene.add(core);
  const tex = glowTex();
  // stars
  const sp = []; for (let i = 0; i < 1800; i++) { const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = 700 + Math.random() * 300, s = Math.sqrt(1 - u * u); sp.push(Math.cos(a) * s * r, Math.abs(u) * r * .9 + 20, Math.sin(a) * s * r); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.2, map: tex, color: '#9fc9ff', transparent: true, opacity: .75, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })));
  // water ring around the lake island: a ripple shader (see mkWater)
  const lake = mkWater(scene), water = lake.m;
  const env = environment(scene, renderer, tex), composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera)); const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), .75, .5, .82); composer.addPass(bloom); composer.addPass(new OutputPass());
  const pickable = [], labels = document.createElement('div'); labels.className = 'dwl';
  W = { lake, renderer, composer, env, strips: stripTex(), scene, camera, controls, tex, water, core, pickable, labels, src: new Map(), tab: new Map(), drones: new Map(), streams: [], links: [], key: '', t0: performance.now(), last: 0, sync: 0, fly: null, tour: null, hover: null, sel: null, showLabels: true, keys: {}, gl: {} };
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
  el.addEventListener('pointerup', e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return; ray.setFromCamera(mouse, camera); const h = ray.intersectObjects(pickable, false)[0]; if (!h) { const wh = ray.intersectObject(W.water, false)[0]; if (wh && inLake(wh.point.x, wh.point.z)) ripple(W.lake, wh.point.x, wh.point.z, 1.3); } select(h ? h.object.userData.ref : null, true); });
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  addEventListener('keydown', e => { if (!W.container || !W.container.isConnected || !W.container.offsetParent || /INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName)) return; const k = e.key.toLowerCase(); if ('wasd'.includes(k) || k.startsWith('arrow')) { W.keys[k] = true; controls.autoRotate = false; stopTour(); e.preventDefault(); } if (k === 'escape') select(null); });
  addEventListener('keyup', e => { W.keys[e.key.toLowerCase()] = false; });
  W.pick = () => { if (!W.mouse || !W.mouse.dirty) return; W.mouse.dirty = false; ray.setFromCamera(mouse, camera); const h = ray.intersectObjects(pickable, false)[0]; setHover(h ? h.object.userData.ref : null); };
}

// ------------------------------------------------------------------ water: ripple trains from drops, Fresnel reflection, crest highlights
const RIPN = 32;
const WAVE = `uniform float t; uniform vec4 rip[${RIPN}];
  // height and gradient of the lake at world (x,z): gentle wind chop plus ripple trains (a leading front with trailing rings) from every drop
  vec3 wave(vec2 x){ float h = 0.; vec2 g = vec2(0.);
    const int NW = 4; vec3 W[NW]; W[0] = vec3(.8, .6, .9); W[1] = vec3(-.5, .85, 1.3); W[2] = vec3(.2, -1., 2.1); W[3] = vec3(-.9, -.3, 3.2);
    for (int i = 0; i < NW; i++) { vec2 d = normalize(W[i].xy); float k = W[i].z, a = .018/k, ph = dot(d, x)*k + t*sqrt(9.8*k)*.55; h += a*sin(ph); g += a*k*cos(ph)*d; }
    for (int i = 0; i < ${RIPN}; i++) { vec4 r = rip[i]; float age = t - r.z; if (r.w <= 0. || age < 0. || age > 12.) continue;
      vec2 dv = x - r.xy; float d = length(dv) + 1e-4, c = 2.6, front = c*age, k = 5.2 - min(2.4, age*.45), s = d - front;
      float env = exp(-s*s/(.5 + age*1.6))*(1. - smoothstep(0., .9, s))*exp(-age*.32)/sqrt(1. + d*.35), A = r.w*env*.16, ph = k*s;
      h += A*sin(ph); g += A*k*cos(ph)*(dv/d); }
    return vec3(h, g); }`;
const WATER_V = `${WAVE} varying vec3 vW; void main(){ vec4 wp = modelMatrix*vec4(position, 1.); wp.y += wave(wp.xz).x; vW = wp.xyz; gl_Position = projectionMatrix*viewMatrix*wp; }`;
const WATER_F = `${WAVE} uniform vec3 sunD; uniform vec3 core; varying vec3 vW;
  void main(){ vec3 w = wave(vW.xz); vec3 n = normalize(vec3(-w.y*1.6, 1., -w.z*1.6)), V = normalize(cameraPosition - vW), R = reflect(-V, n);
    float mu = max(dot(n, V), 0.), F = .04 + .96*pow(1. - mu, 5.);
    vec3 sky = mix(vec3(.05,.2,.38), vec3(.003,.015,.04), smoothstep(0., .6, R.y)) + vec3(.35,.6,.85)*pow(max(0., 1. - abs(R.y - .1)*3.5), 4.)*.3;
    vec3 deep = mix(vec3(.0,.02,.06), vec3(.004,.08,.18), smoothstep(36., 50., length(vW.xz))), body = deep*(.6 + .4*mu);
    vec3 col = mix(body, sky, F);
    vec3 L1 = normalize(sunD), L2 = normalize(core - vW); float s1 = pow(max(dot(R, L1), 0.), 380.), s2 = pow(max(dot(R, L2), 0.), 120.);
    float sl = length(w.yz), rim = smoothstep(.06, .45, sl), under = smoothstep(.05, .3, sl)*step(0., -w.x);
    col += vec3(1.,.93,.8)*s1*1.6 + vec3(.6,.95,1.)*s2*1.1 + vec3(.55,.85,1.)*rim*(.25 + .75*pow(1. - mu, 2.))*.9 - body*under*.35;
    col += vec3(.05,.3,.5)*clamp(w.x*6., 0., 1.)*.3; gl_FragColor = vec4(col, 1.); }`;
function mkWater(scene) { const geo = new THREE.RingGeometry(35.6, 52.6, 360, 96), rip = Array.from({ length: RIPN }, () => new THREE.Vector4(0, 0, -99, 0));
  const mat = new THREE.ShaderMaterial({ uniforms: { t: { value: 0 }, rip: { value: rip }, sunD: { value: new THREE.Vector3(-120, 130, -160) }, core: { value: new THREE.Vector3(0, 16, 0) } }, vertexShader: WATER_V, fragmentShader: WATER_F });
  const m = new THREE.Mesh(geo, mat); m.rotation.x = -Math.PI / 2; m.position.y = .1; scene.add(m);
  const dg = new THREE.SphereGeometry(.18, 20, 14), dm = new THREE.MeshPhysicalMaterial({ color: '#cfefff', roughness: 0, metalness: 0, transmission: .9, thickness: .4, ior: 1.33, emissive: '#5fb7d6', emissiveIntensity: .25 });
  const drops = Array.from({ length: 8 }, () => { const d = new THREE.Mesh(dg, dm); d.visible = false; scene.add(d); return { m: d, on: false }; });
  const jg = new THREE.CylinderGeometry(.05, .14, 1, 12, 1, true); jg.translate(0, .5, 0); const jets = Array.from({ length: 8 }, () => { const j = new THREE.Mesh(jg, dm); j.visible = false; scene.add(j); return { m: j, on: false }; });
  return { m, mat, rip, ri: 0, drops, jets, acc: 0, fallAcc: 0, wake: 0 }; }
function ripple(Wt, x, z, a) { const r = Wt.rip[Wt.ri]; r.set(x, z, Wt.mat.uniforms.t.value, a); Wt.ri = (Wt.ri + 1) % RIPN;
  const j = Wt.jets.find(q => !q.on); if (j && a > .6) { j.on = true; j.age = 0; j.m.position.set(x, .1, z); j.m.visible = true; } }
function inLake(x, z) { const r = Math.hypot(x, z); return r > 37 && r < 51.5; }
function waterFrame(Wt, dt, t, falls, ship) { if (!Wt) return; if (Wt.freeze != null) { Wt.mat.uniforms.t.value = Wt.freeze; return; } Wt.mat.uniforms.t.value = t;
  Wt.acc += dt; if (Wt.acc > .9 + Math.random() * .8) { Wt.acc = 0; const d = Wt.drops.find(q => !q.on); if (d) { const a = Math.random() * Math.PI * 2, r = 38 + Math.random() * 13; d.on = true; d.v = 0; d.m.position.set(Math.cos(a) * r, 7 + Math.random() * 3, Math.sin(a) * r); d.m.visible = true; } }
  for (const d of Wt.drops) { if (!d.on) continue; d.v += 9.8 * dt; d.m.position.y -= d.v * dt; d.m.scale.set(1, 1 + Math.min(.6, d.v * .05), 1); if (d.m.position.y <= .15) { d.on = false; d.m.visible = false; ripple(Wt, d.m.position.x, d.m.position.z, 1); } }
  for (const j of Wt.jets) { if (!j.on) continue; j.age += dt; const k = j.age / .7; if (k >= 1) { j.on = false; j.m.visible = false; continue; } j.m.scale.set(1, Math.sin(Math.PI * k) * 1.6, 1); }
  Wt.fallAcc += dt; if (Wt.fallAcc > .45 && falls && falls.length) { Wt.fallAcc = 0; const f = falls.filter(x => x.bot < .5); if (f.length) { const q = f[Math.floor(Math.random() * f.length)], r = q.r + 1.4; ripple(Wt, Math.cos(q.a) * r, Math.sin(q.a) * r, .45); } }
  if (ship) { Wt.wake += dt; const p = ship.position; if (Wt.wake > .22 && p.y < 8 && inLake(p.x, p.z) && (!Wt.lastShip || Wt.lastShip.distanceTo(p) > .4)) { Wt.wake = 0; ripple(Wt, p.x, p.z, .55); Wt.lastShip = p.clone(); } } }

// ------------------------------------------------------------------ the terraformed world around the lake
const GLN = `vec3 h3(vec3 p){ p = vec3(dot(p,vec3(127.1,311.7,74.7)), dot(p,vec3(269.5,183.3,246.1)), dot(p,vec3(113.5,271.9,124.6))); return -1.+2.*fract(sin(p)*43758.5453); }
  float n3(vec3 p){ vec3 i=floor(p), f=fract(p), u=f*f*(3.-2.*f); return mix(mix(mix(dot(h3(i),f),dot(h3(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),mix(dot(h3(i+vec3(0,1,0)),f-vec3(0,1,0)),dot(h3(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
    mix(mix(dot(h3(i+vec3(0,0,1)),f-vec3(0,0,1)),dot(h3(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),mix(dot(h3(i+vec3(0,1,1)),f-vec3(0,1,1)),dot(h3(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z); }
  float fbm(vec3 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*n3(p); p=p*2.03+vec3(1.7,-3.1,2.3); a*=.5; } return s; }`;
const vn = (() => { const P = new Uint8Array(512), p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = Math.floor(hash('n' + i) * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) P[i] = p[i & 255];
  const f = t => t * t * (3 - 2 * t), r = (i, j, k) => P[(P[(P[i & 255] + j) & 255] + k) & 255] / 255;
  return (x, y, z) => { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = f(x - i), v = f(y - j), w = f(z - k), L = (a, b, t) => a + (b - a) * t;
    return L(L(L(r(i, j, k), r(i + 1, j, k), u), L(r(i, j + 1, k), r(i + 1, j + 1, k), u), v), L(L(r(i, j, k + 1), r(i + 1, j, k + 1), u), L(r(i, j + 1, k + 1), r(i + 1, j + 1, k + 1), u), v), w) * 2 - 1; }; })();
const fb = (x, y, z, o = 5) => { let s = 0, a = .5; for (let i = 0; i < o; i++) { s += a * vn(x, y, z); x = x * 2.03 + 1.7; y = y * 2.03 - 3.1; z = z * 2.03 + 2.3; a *= .5; } return s; };
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function stripTex() { const c = document.createElement('canvas'); c.width = 64; c.height = 512; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 64, 512);
  for (let y = 6; y < 512; y += 16) { g.fillStyle = `rgba(255,255,255,${.35 + .65 * hash('s' + y)})`; g.fillRect(0, y, 64, 2); for (let x = 4; x < 64; x += 9) if (hash('w' + x + y) > .45) { g.fillStyle = `rgba(255,255,255,${.25 + .4 * hash('v' + x + y)})`; g.fillRect(x, y + 4, 5, 6); } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; }
function environment(scene, renderer, tex) {
  const E = { falls: [], rings: [] };
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; scene.environmentIntensity = .35; pm.dispose();
  // sky: dark nebula with a teal horizon band
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 64, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { t: { value: 0 } },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `${GLN} uniform float t; varying vec3 vD; void main(){ float h = vD.y; vec3 c = mix(vec3(.02,.07,.1), vec3(.004,.008,.02), smoothstep(-.02,.55,h));
      float n = fbm(vD*2.6 + vec3(0., t*.003, 0.)), n2 = fbm(vD*6. - n*1.5); c += vec3(.03,.18,.24)*pow(max(0., n2+.25), 2.)*smoothstep(-.05,.5,h)*(1.-smoothstep(.55,1.,h));
      c += vec3(.28,.08,.36)*pow(max(0., n-.02), 2.6)*1.8*smoothstep(.08,.8,h); c += vec3(.08,.42,.48)*exp(-abs(h-.03)*16.)*.4; gl_FragColor = vec4(c,1.); }` }));
  sky.renderOrder = -2; scene.add(sky); E.sky = sky;
  // the system's star: the shared plasma photosphere with a filament corona and a lens flare (occluded by terrain)
  const sunP = new THREE.Vector3(-120, 130, -160).normalize().multiplyScalar(1250), star = new THREE.Mesh(new THREE.SphereGeometry(42, 96, 64), new THREE.ShaderMaterial({ uniforms: { t: { value: 0 } }, fog: false,
    vertexShader: 'varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }',
    fragmentShader: `uniform float t; varying vec3 vP; varying vec3 vN; varying vec3 vV; ${NOISE} ${PLASMA} void main(){ gl_FragColor = vec4(plasma(normalize(vP), t, max(dot(vN, vV), 0.), 3.)*1.2, 1.); }` }));
  star.position.copy(sunP); scene.add(star); const scor = coronaPlane(42, { size: 3.4, amp: 1.1 }); scor.position.copy(sunP); scene.add(scor);
  const shalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: '#ff9a40', transparent: true, opacity: .45, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); shalo.scale.setScalar(42 * 9); shalo.position.copy(sunP); scene.add(shalo);
  const lens = lensFlare(scene, { core: 420 }); lens.lf.position.copy(sunP); lens.set(.16, .4); Object.assign(E, { star, scor, lens });
  // a ringed gas giant on the horizon
  const planet = new THREE.Mesh(new THREE.SphereGeometry(150, 96, 64), new THREE.ShaderMaterial({ uniforms: { t: { value: 0 } }, fog: false,
    vertexShader: 'varying vec3 vN; varying vec3 vP; varying vec3 vV; void main(){ vP = position; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }',
    fragmentShader: `${GLN} uniform float t; varying vec3 vN; varying vec3 vP; varying vec3 vV; void main(){ vec3 p = normalize(vP); float b = p.y*9. + fbm(p*3. + vec3(t*.01,0.,0.))*2.2;
      vec3 c = mix(vec3(.16,.36,.44), vec3(.55,.42,.62), .5+.5*sin(b)); c = mix(c, vec3(.9,.78,.6), smoothstep(.75,1.,sin(b*.37+1.))*.5);
      float l = max(0., dot(vN, normalize(vec3(.6,.35,.7)))); float rim = pow(1.-max(0.,dot(vN,vV)), 3.); gl_FragColor = vec4(c*(.05+.75*l) + vec3(.35,.7,.9)*rim*.6, 1.); }` }));
  planet.position.set(-620, 300, -980); planet.rotation.z = .35; scene.add(planet);
  const ringG = new THREE.RingGeometry(190, 330, 256, 1), rp = ringG.attributes.position, uv = ringG.attributes.uv; for (let i = 0; i < rp.count; i++) uv.setXY(i, (Math.hypot(rp.getX(i), rp.getY(i)) - 190) / 140, 0);
  const ring = new THREE.Mesh(ringG, new THREE.ShaderMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec2 vU; void main(){ float r = vU.x; float a = (.35+.35*sin(r*90.)+.3*sin(r*23.+1.))*smoothstep(0.,.08,r)*(1. - smoothstep(.85, 1., r))*(r>.55&&r<.6?.15:1.); gl_FragColor = vec4(vec3(.75,.68,.6)*a*.55, a*.55); }' }));
  ring.position.copy(planet.position); ring.rotation.set(Math.PI / 2 - .3, .25, .35); scene.add(ring);
  // terraformed ground: the lake sits on a plateau, the source islands float over a misty basin, ridged ranges beyond
  const geo = new THREE.PlaneGeometry(1100, 1100, 360, 360); geo.rotateX(-Math.PI / 2); const gp = geo.attributes.position, cols = new Float32Array(gp.count * 3);
  const hAt = (x, z) => { const r = Math.hypot(x, z), rid = 1 - Math.abs(fb(x * .012, 0, z * .012, 5)), m = Math.pow(rid, 2.2) * 95 + fb(x * .03, 4, z * .03, 3) * 14;
    const plateau = ss(50, 55, r) * 1.4 - ss(58, 72, r) * 10.5, rise = ss(135, 300, r); return r < 53 ? -.6 : plateau - .6 + fb(x * .06, 9, z * .06, 3) * 2 * ss(60, 80, r) + rise * (m + 10); };
  for (let i = 0; i < gp.count; i++) gp.setY(i, hAt(gp.getX(i), gp.getZ(i))); geo.computeVertexNormals(); const nr = geo.attributes.normal;
  const rock = new THREE.Color('#141b26'), moss = new THREE.Color('#0b2d2e'), pale = new THREE.Color('#7f9fb0'), sand = new THREE.Color('#2a2a32'), abyss = new THREE.Color('#03070d'), c = new THREE.Color();
  for (let i = 0; i < gp.count; i++) { const y = gp.getY(i), up = nr.getY(i); c.copy(rock).lerp(moss, ss(.78, .93, up) * (1 - ss(40, 70, y))).lerp(sand, ss(-.4, .4, -Math.abs(y + 0.2)) * .3).lerp(pale, ss(55, 90, y) * ss(.55, .8, up)).lerp(abyss, ss(-2, -9, y)); cols.set([c.r, c.g, c.b], i * 3); }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const gm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: .05, envMapIntensity: .25, ...TS('rock', 38), normalScale: new THREE.Vector2(1.4, 1.4) });
  gm.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float rr = length(vWp.xz), cl = abs(fract(vWp.y*.22)-.5)*2.; totalEmissiveRadiance += vec3(.06,.7,.85)*(1. - smoothstep(.0, .09, cl))*.5*smoothstep(62.,110.,rr)*(1.-smoothstep(330.,520.,rr));
      float fld = abs(fract(rr*.18)-.5)*2.; totalEmissiveRadiance += vec3(.05,.35,.3)*(1. - smoothstep(0., .06, fld))*.35*step(rr,52.5)*step(36.,rr);`); };
  const ground = new THREE.Mesh(geo, gm); ground.position.y = -.01; scene.add(ground);
  // the mist basin under the floating islands
  const MN = 2600, mp = new Float32Array(MN * 3), ms = []; for (let i = 0; i < MN; i++) { const a = Math.random() * Math.PI * 2, r = 62 + Math.random() * 80; ms.push({ a, r, y: -9 + Math.random() * 6, s: (.01 + Math.random() * .02) * (Math.random() < .5 ? 1 : -1) }); }
  const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.BufferAttribute(mp, 3)); E.mist = new THREE.Points(mg, new THREE.PointsMaterial({ size: 3.2, map: tex, color: '#2f8da3', transparent: true, opacity: .22, depthWrite: false, blending: THREE.AdditiveBlending })); E.mist.userData.s = ms; scene.add(E.mist);
  // terraces: lathe-carved cliffs with strata, field bands on top, habitat lights in the walls, groves and waterfalls
  const terr = {}, trees = [], lights = [];
  [['bronze', 36, 1.5, 0, 24], ['silver', 24, 3, 1.5, 12.5], ['gold', 12.5, 3, 4.5, 0]].forEach(([z, r, h, y0, rin]) => {
    const prof = [new THREE.Vector2(r + 1.5, y0 - .7)]; for (let k = 0; k <= 28; k++) { const f = k / 28; prof.push(new THREE.Vector2(r + 1.1 * Math.pow(1 - f, 1.4) + .12 * Math.sin(f * 20), y0 - .7 + (h + .7) * f)); }
    prof.push(new THREE.Vector2(r - .25, y0 + h + .1)); for (let q = r - .6; q > Math.max(.01, rin - 1); q -= .5) prof.push(new THREE.Vector2(q, y0 + h + .1)); prof.push(new THREE.Vector2(Math.max(.01, rin - 1.4), y0 + h + .1));
    const lg = new THREE.LatheGeometry(prof, 320), lp = lg.attributes.position, zc = new THREE.Color(ZONE[z].col), cl = new Float32Array(lp.count * 3), cc = new THREE.Color();
    for (let i = 0; i < lp.count; i++) { const x = lp.getX(i), y = lp.getY(i), zz = lp.getZ(i), rr = Math.hypot(x, zz), a = Math.atan2(zz, x), wall = y < y0 + h + .05 && rr > r - .3;
      if (wall) { const d = fb(Math.cos(a) * 9, y * 1.6, Math.sin(a) * 9, 4) * .55 + .08 * Math.sin(y * 9 + fb(a * 3, 0, 0, 2) * 4); lp.setX(i, x * (1 + d / rr)); lp.setZ(i, zz * (1 + d / rr)); cc.copy(zc).multiplyScalar(.16 + .1 * (.5 + .5 * Math.sin(y * 7 + d * 6))).lerp(new THREE.Color('#1a222d'), .45); }
      else { const band = .5 + .5 * Math.sin(rr * 2.2 + fb(a * 4, rr * .2, 0, 2) * 3); cc.copy(zc).multiplyScalar(.2).lerp(new THREE.Color('#0f4a44'), z === 'gold' ? .15 : .55 * band).lerp(zc, .08); }
      cl.set([cc.r, cc.g, cc.b], i * 3); }
    lg.setAttribute('color', new THREE.BufferAttribute(cl, 3)); lg.computeVertexNormals();
    const m = new THREE.Mesh(lg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: .25, emissive: zc, emissiveIntensity: .02, ...TS('rock', 28, 3), normalScale: new THREE.Vector2(1.2, 1.2) })); scene.add(m);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r - .2, .09, 12, 360), new THREE.MeshBasicMaterial({ color: ZONE[z].col, transparent: true, opacity: .9 })); rim.rotation.x = Math.PI / 2; rim.position.y = y0 + h + .14; scene.add(rim);
    const rail = new THREE.Mesh(new THREE.TorusGeometry(r + .6, .04, 8, 360), new THREE.MeshBasicMaterial({ color: '#6cf0ff', transparent: true, opacity: .5 })); rail.rotation.x = Math.PI / 2; rail.position.y = y0 + h * .45; scene.add(rail);
    terr[z] = { m, rim };
    for (let i = 0; i < 260 * (r / 24); i++) { const a = Math.random() * Math.PI * 2, y = y0 - .2 + Math.random() * h * .9; lights.push(Math.cos(a) * (r + .9 + .4 * (1 - (y - y0) / h)), y, Math.sin(a) * (r + .9 + .4 * (1 - (y - y0) / h))); }
    const zr = ZONE[z].r; for (let i = 0; i < 200 * (r / 24); i++) { const rr = rin + .8 + Math.random() * (r - rin - 1.6); if (Math.abs(rr - zr) < 3.4 || rr < 4.5) continue; const a = Math.random() * Math.PI * 2; trees.push([Math.cos(a) * rr, y0 + h + .1, Math.sin(a) * rr, .5 + Math.random() * .9]); }
    for (let k = 0; k < (z === 'gold' ? 4 : 7); k++) E.falls.push({ a: (k + hash(z + k)) / (z === 'gold' ? 4 : 7) * Math.PI * 2, r: r + .3, top: y0 + h + .1, bot: z === 'bronze' ? .1 : y0 + .1 }); });
  const lg2 = new THREE.BufferGeometry(); lg2.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3)); const lc = []; for (let i = 0; i < lights.length / 3; i++) { const w = hash('l' + i); lc.push(...(w > .82 ? [1, .72, .4] : w > .55 ? [.45, .95, 1] : [.9, .95, 1])); } lg2.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
  scene.add(new THREE.Points(lg2, new THREE.PointsMaterial({ size: .55, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
  const treeG = new THREE.ConeGeometry(.26, 1.5, 24, 8); treeG.translate(0, .8, 0); const treeM = new THREE.MeshStandardMaterial({ color: '#1fb59c', emissive: '#13c2a4', emissiveIntensity: .55, roughness: 1, metalness: .1, ...TS('bark', 2, 1) }); treeM.map = null;
  const grove = new THREE.InstancedMesh(treeG, treeM, trees.length), mx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(); trees.forEach(([x, y, zz, s], i) => { sc.set(s, s * (.8 + hash('t' + i) * .9), s); mx.compose(new THREE.Vector3(x, y, zz), q, sc); grove.setMatrixAt(i, mx); grove.setColorAt(i, new THREE.Color().setHSL(.45 + hash('h' + i) * .12, .7, .45 + hash('k' + i) * .2)); }); scene.add(grove);
  // waterfalls between tiers
  const FN = E.falls.length * 60, fp = new Float32Array(FN * 3); E.fallP = Array.from({ length: FN }, (_, i) => ({ f: E.falls[i % E.falls.length], k: Math.random(), da: (Math.random() - .5) * .05, v: .5 + Math.random() * .6 }));
  const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(fp, 3)); E.fall = new THREE.Points(fg, new THREE.PointsMaterial({ size: .7, map: tex, color: '#9be9ff', transparent: true, opacity: .8, depthWrite: false, blending: THREE.AdditiveBlending })); E.fall.frustumCulled = false; scene.add(E.fall);
  for (const f of E.falls) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: '#8fe6ff', transparent: true, opacity: .35, depthWrite: false, blending: THREE.AdditiveBlending })); s.scale.set(4, 2, 1); s.position.set(Math.cos(f.a) * (f.r + .8), f.bot + .5, Math.sin(f.a) * (f.r + .8)); scene.add(s); }
  // the spire at the heart of gold, with orbiting rings and a beam to the sky
  const sp = []; for (let k = 0; k <= 40; k++) { const f = k / 40; sp.push(new THREE.Vector2(.02 + 2.2 * Math.pow(1 - f, 2.4) + .25 * Math.max(0, Math.sin(f * 30)) * (1 - f), 7.6 + f * 24)); } sp.push(new THREE.Vector2(0, 31.8));
  const spire = new THREE.Mesh(new THREE.LatheGeometry(sp, 160), new THREE.MeshStandardMaterial({ color: '#c8d7e6', metalness: .95, roughness: 1, normalMap: TS('hull', 6, 4).normalMap, roughnessMap: TS('hull', 6, 4).roughnessMap, emissive: '#f2c75c', emissiveIntensity: .06 })); scene.add(spire);
  [[5.5, .08, 14, .4], [7.8, .06, 18, -.25], [4, .05, 23, .6]].forEach(([r, w, y, s], i) => { const g = new THREE.Mesh(new THREE.TorusGeometry(r, w, 10, 200), new THREE.MeshBasicMaterial({ color: i === 1 ? '#6cf0ff' : '#f2c75c', transparent: true, opacity: .85 })); g.position.y = y; g.rotation.x = Math.PI / 2 + (i - 1) * .35; scene.add(g); E.rings.push({ g, s }); });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.25, .7, 260, 24, 1, true), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { t: { value: 0 } },
    vertexShader: 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'uniform float t; varying vec2 vU; void main(){ float a = pow(1.-vU.y, 2.)*(.5+.5*sin(vU.y*160.-t*6.))*.5 + pow(1.-vU.y,6.)*.6; gl_FragColor = vec4(vec3(1.,.85,.5)*a, a); }' }));
  beam.position.y = 31 + 130; scene.add(beam); E.beam = beam;
  return E; }
function envFrame(E, dt, t, cam) { if (!E) return; E.sky.material.uniforms.t.value = t; E.star.material.uniforms.t.value = t; E.scor.material.uniforms.t.value = t; if (cam) { E.scor.quaternion.copy(cam.quaternion); E.lens.frame(cam, W.renderer.domElement.clientHeight || 900); } E.beam.material.uniforms.t.value = t; for (const r of E.rings) r.g.rotation.z += dt * r.s;
  const mp = E.mist.geometry.attributes.position; E.mist.userData.s.forEach((m, i) => { m.a += m.s * dt; mp.setXYZ(i, Math.cos(m.a) * m.r, m.y + Math.sin(t * .3 + i) * .4, Math.sin(m.a) * m.r); }); mp.needsUpdate = true;
  const fp = E.fall.geometry.attributes.position; E.fallP.forEach((p, i) => { p.k += dt * p.v; if (p.k > 1) p.k -= 1; const f = p.f, y = f.top - (f.top - f.bot) * p.k * p.k, r = f.r + .35 + p.k * .9; fp.setXYZ(i, Math.cos(f.a + p.da) * r, y, Math.sin(f.a + p.da) * r); }); fp.needsUpdate = true; }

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
  Social: () => new THREE.IcosahedronGeometry(2.3, 1), Documents: () => new THREE.BoxGeometry(3.2, .7, 4), Media: () => new THREE.TorusGeometry(1.9, .62, 32, 96), Support: () => new THREE.OctahedronGeometry(2.4, 0),
  Business: () => new THREE.CylinderGeometry(1.9, 1.9, 3.2, 64), Web: () => new THREE.DodecahedronGeometry(2.2, 0), Mounted: () => new THREE.TetrahedronGeometry(2.5, 0) };
function island(id) { const prof = [new THREE.Vector2(.01, 1.75)]; for (let k = 0; k <= 8; k++) prof.push(new THREE.Vector2(.6 * k, 1.75)); prof.push(new THREE.Vector2(5.2, 1.6), new THREE.Vector2(5.5, 1.2));
  for (let k = 1; k <= 22; k++) { const f = k / 22; prof.push(new THREE.Vector2(5.5 * Math.pow(1 - f, 1.35) + .02, 1.2 - f * 9)); }
  const g = new THREE.LatheGeometry(prof, 96), p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color(), o = hash(id) * 40;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z), a = Math.atan2(z, x);
    if (y < 1.3) { const d = fb(Math.cos(a) * 2.5 + o, y * .7, Math.sin(a) * 2.5, 4) * 1.6 * Math.min(1, r / 2); if (r > .05) { p.setX(i, x * (1 + d / r)); p.setZ(i, z * (1 + d / r)); } p.setY(i, y + fb(x * .5 + o, z * .5, 3, 2) * 1.2 * ss(1.2, -2, y)); c.set('#222c3b').lerp(new THREE.Color('#4a3a40'), .5 + .5 * Math.sin(y * 3 + d * 4)); }
    else c.set('#0f4a44').lerp(new THREE.Color('#1d8a78'), .5 + .5 * fb(x * .6 + o, 0, z * .6, 2)); col.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: .1, ...TS('rock', 10, 3) })), rim = new THREE.Mesh(new THREE.TorusGeometry(5.1, .06, 8, 120), new THREE.MeshBasicMaterial({ color: '#6cf0ff', transparent: true, opacity: .6 }));
  rim.rotation.x = Math.PI / 2; rim.position.y = 1.8; m.add(rim); return m; }
function mkSource(s, pos) {
  const g = new THREE.Group(); g.position.copy(pos); W.scene.add(g); const grp = s.mount ? 'Mounted' : s.group;
  const isl = island(s.id); isl.position.y = .4; g.add(isl);
  const top = 5 + Math.log10(s.rate + 1) * 1.6, mat = new THREE.MeshPhysicalMaterial({ color: COL.ok, emissive: COL.ok, emissiveIntensity: .45, metalness: .3, roughness: .18, clearcoat: 1, clearcoatRoughness: .08, iridescence: .6, flatShading: true });
  const body = new THREE.Group(); body.position.y = top; g.add(body);
  if (grp === 'Documents') for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(GEO.Documents(), mat); m.position.y = i * .9 - .9; m.rotation.y = i * .18; body.add(m); } else body.add(new THREE.Mesh(GEO[grp](), mat));
  const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(3.4, 2), new THREE.MeshBasicMaterial({ color: '#bff6ff', wireframe: true, transparent: true, opacity: .09, blending: THREE.AdditiveBlending, depthWrite: false })); body.add(shell);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.14, .14, top - 1.5, 8), new THREE.MeshBasicMaterial({ color: COL.ok, transparent: true, opacity: .45 })); beam.position.y = 1.5 + (top - 1.5) / 2; g.add(beam);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: W.tex, color: COL.ok, transparent: true, opacity: .55, depthWrite: false, blending: THREE.AdditiveBlending })); halo.scale.setScalar(11); halo.position.y = top; g.add(halo);
  const ring = new THREE.Mesh(new THREE.RingGeometry(5.6, 6.2, 48), new THREE.MeshBasicMaterial({ color: COL.bad, transparent: true, opacity: 0, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = -.45; g.add(ring);
  const hit = new THREE.Mesh(new THREE.SphereGeometry(4.2, 10, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = top; g.add(hit);
  const ref = { kind: 'src', id: s.id }; hit.userData.ref = ref; W.pickable.push(hit);
  const o = { kind: 'src', id: s.id, s, g, pos, top, body, mat, beam, halo, ring, lab: label('src', s.name.split(' · ')[0], pos.clone().setY(top + 4.2)), st: 'ok' };
  return o; }
const TG = new Map(); function towerGeo(w, h = 1) { const k = w + ':' + h; if (TG.has(k)) return TG.get(k); const r = Math.min(.45, w * .2), s = new THREE.Shape(), a = w / 2 - r;
  s.moveTo(-a, -w / 2); s.lineTo(a, -w / 2); s.absarc(a, -a, r, -Math.PI / 2, 0); s.lineTo(w / 2, a); s.absarc(a, a, r, 0, Math.PI / 2); s.lineTo(-a, w / 2); s.absarc(-a, a, r, Math.PI / 2, Math.PI); s.lineTo(-w / 2, -a); s.absarc(-a, -a, r, Math.PI, Math.PI * 1.5);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 16 }); g.rotateX(-Math.PI / 2); g.translate(0, -h / 2, 0);
  const uv = g.attributes.uv, p = g.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, (Math.atan2(p.getZ(i), p.getX(i)) / Math.PI + 1) * 2, p.getY(i) + .5); g.computeVertexNormals(); TG.set(k, g); return g; }
function mkTable(t, pos, Z) {
  const g = new THREE.Group(); g.position.copy(pos); W.scene.add(g); const w = t.zone === 'gold' ? 2.6 : t.zone === 'silver' ? 2.4 : 1.9;
  const h = hOf(t), mat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(Z.col).multiplyScalar(.5), emissive: Z.col, emissiveMap: W.strips, emissiveIntensity: .12, metalness: .75, roughness: 1, normalMap: TS('hull', 1, 3).normalMap, roughnessMap: TS('hull', 1, 3).roughnessMap, normalScale: new THREE.Vector2(.8, .8), clearcoat: 1, clearcoatRoughness: .05, transparent: true, opacity: .95 });
  const geo = towerGeo(w), body = new THREE.Mesh(geo, mat); body.scale.y = h; body.position.y = h / 2; g.add(body);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 40), new THREE.LineBasicMaterial({ color: Z.col, transparent: true, opacity: .55 })); edges.scale.y = h; edges.position.y = h / 2; g.add(edges);
  const cap = new THREE.Mesh(towerGeo(w + .3, .22), new THREE.MeshBasicMaterial({ color: COL.ok })); cap.position.y = h + .11; g.add(cap);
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
  envFrame(W.env, dt, t, W.camera);
  // water
  waterFrame(W.lake, dt, t, W.env && W.env.falls, W.game && W.game.ship);
  // sources
  for (const o of W.src.values()) { o.body.rotation.y += dt * (o.st === 'paused' ? .05 : .45); o.body.position.y = o.top + Math.sin(t * 1.1 + hash(o.id) * 6) * .35;
    const pulse = o.bad ? .5 + .5 * Math.sin(t * 6) : o.warn ? .5 + .5 * Math.sin(t * 3) : 0; o.halo.material.opacity = .38 + pulse * .45; o.halo.scale.setScalar(10 + pulse * 5); o.ring.material.opacity = o.bad ? .25 + .5 * pulse : o.warn ? .15 * pulse : 0;
    o.mat.emissiveIntensity = (W.hover && W.hover.id === o.id) || (W.sel && W.sel.id === o.id) ? 1.1 : .45; }
  for (const o of W.tab.values()) { if (o.hT != null && Math.abs(o.hT - o.h) > .01) { o.h += (o.hT - o.h) * Math.min(1, dt * 2); o.body.scale.y = o.edges.scale.y = o.h; o.body.position.y = o.edges.position.y = o.h / 2; o.cap.position.y = o.h + .11; o.halo.position.y = o.h + 1; o.lab.pos.y = o.pos.y + o.h + 2.2; }
    const p = o.st === 'bad' ? .5 + .5 * Math.sin(t * 5) : o.st === 'warn' ? .5 + .5 * Math.sin(t * 2.5) : 0; o.halo.material.opacity = o.st === 'ok' ? 0 : .25 + .5 * p; o.body.material.emissiveIntensity = (W.hover && W.hover.id === o.id) || (W.sel && W.sel.id === o.id) ? 1.4 : .6 + p * .4; }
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
  c.update(); if (W.game) W.game.frame(dt); W.pick(); W.composer.render(); placeLabels();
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
  const rs = () => { const w = container.clientWidth, h = container.clientHeight; if (!w || !h) return; W.renderer.setSize(w, h, false); W.composer.setPixelRatio(W.renderer.getPixelRatio()); W.composer.setSize(w, h); W.renderer.domElement.style.width = w + 'px'; W.renderer.domElement.style.height = h + 'px'; W.camera.aspect = w / h; W.camera.updateProjectionMatrix(); };
  if (W.ro) W.ro.disconnect(); W.ro = new ResizeObserver(rs); W.ro.observe(container); rs();
  if (W.game) W.game.mount(ui); W.key = ''; W.sync = 0; W.last = performance.now(); if (W.sel) card(); if (!W.raf) W.raf = requestAnimationFrame(frame);
}
export const api = { select: (kind, id) => W && select({ kind, id }, true), overview: () => W && overview(), get state() { return W && { src: W.src.size, tab: W.tab.size, drones: W.drones.size, sel: W.sel && W.sel.id, hover: W.hover && W.hover.id, cam: W.camera.position.toArray().map(v => +v.toFixed(1)) }; } };
window.DataWorld = { mount, ...api, W: () => W, ripple: (x, z, a = 1) => ripple(W.lake, x, z, a) };
