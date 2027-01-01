/* Area XVI · the RPG layer shared by the deck worlds (DATA World, ML Sun, NET Universe).
 * You pilot a small ship (it sits where the camera looks; W A S D flies it). Near anything you can press E to
 * inspect it or F to scan it; scans run the world's real diagnostics. The live incident is a quest: reach the
 * trouble, gather clues (scans of the glowing objects, helpful actions, the oracle's hint), resolve it. Glowing
 * objects carry quest markers, with an edge arrow when they're off screen. XP comes from discoveries, clues and
 * graded actions (fixes and helpful moves earn it, harmful ones cost it) and from the final grade; levels and the
 * codex of discovered objects persist per deck in localStorage. Each world passes an adapter:
 *   { deck, noun, scene, camera, controls, container, ui, sim: () => ({ M, SC, hint }), objects: () => [{ key, name, pos, hot, o }],
 *     inspect(o), scan(o) -> { title, lines }, clamp(v), reach, size, hue }
 */
import * as THREE from 'three';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const KEY = 'area16-rpg', TITLES = ['Rookie', 'Apprentice', 'Operator', 'Specialist', 'Veteran', 'Warden', 'Archon', 'Legend'];
const GXP = { fix: 60, help: 25, noop: 0, harm: -40 }, RXP = { A: 200, B: 140, C: 80, D: 40, F: 0 };
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
const lvlOf = xp => Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1, xpFor = l => (l - 1) ** 2 * 100;

export function rpg(A) {
  const st = load(), me = st[A.deck] = st[A.deck] || { xp: 0, codex: [], done: {} }, save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { } };
  // ship
  const ship = new THREE.Group(), hue = new THREE.Color(A.hue || '#7fe8ff'), s = A.size || 1;
  const hull = new THREE.Mesh(new THREE.ConeGeometry(.55 * s, 2 * s, 12), new THREE.MeshStandardMaterial({ color: '#e8f4ff', emissive: hue, emissiveIntensity: .6, metalness: .6, roughness: .3 })); hull.rotation.x = Math.PI / 2;
  const wing = new THREE.Mesh(new THREE.BoxGeometry(2.4 * s, .08 * s, .7 * s), hull.material); wing.position.z = .35 * s;
  const eng = new THREE.Mesh(new THREE.SphereGeometry(.32 * s, 10, 8), new THREE.MeshBasicMaterial({ color: hue })); eng.position.z = 1.05 * s;
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.6 * s, 1.8 * s, 40), new THREE.MeshBasicMaterial({ color: hue, transparent: true, opacity: .35, side: THREE.DoubleSide })); ring.rotation.x = Math.PI / 2;
  ship.add(hull, wing, eng, ring); A.scene.add(ship); ship.position.copy(A.controls.target);
  const trailN = 48, tp = new Float32Array(trailN * 3).fill(0), trail = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(tp, 3)), new THREE.LineBasicMaterial({ color: hue, transparent: true, opacity: .45, blending: THREE.AdditiveBlending, depthWrite: false }));
  trail.frustumCulled = false; A.scene.add(trail); for (let i = 0; i < trailN; i++) tp.set(ship.position.toArray(), i * 3);
  // DOM
  let root, q, xpEl, prompt, marks, floats, scanEl, toastEl; const markEls = new Map();
  const R = { near: null, lastNear: 0, quest: null, seenActs: 0, scanned: new Set(), reached: false, hinted: 0, lastScen: undefined, prevPos: ship.position.clone(), collapsed: false };
  function mount(ui) { root = document.createElement('div'); root.className = 'rpg';
    root.innerHTML = `<section class="rq" aria-live="polite"></section><div class="rxp"></div><div class="rprompt" hidden></div><div class="rmarks"></div><div class="rfloats"></div><div class="rscan" hidden></div><div class="rtoast" aria-live="polite"></div>`;
    ui.append(root); [q, xpEl, prompt, marks, floats, scanEl, toastEl] = ['.rq', '.rxp', '.rprompt', '.rmarks', '.rfloats', '.rscan', '.rtoast'].map(x => root.querySelector(x));
    root.addEventListener('click', e => { const b = e.target.closest('[data-rpg]'); if (!b) return; e.stopPropagation(); const a = b.dataset.rpg;
      if (a === 'inspect' && R.near) A.inspect(R.near.o); if (a === 'scan' && R.near) doScan(R.near); if (a === 'hint') hint(); if (a === 'fold') { R.collapsed = !R.collapsed; quest(true); } if (a === 'closescan') scanEl.hidden = true; });
    markEls.clear(); R.seenActs = (A.sim().M.acts || []).length; xpBar(); quest(true); }
  const onKey = e => { if (!root || !root.isConnected || !A.container || !A.container.offsetParent || /INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName)) return; const k = e.key.toLowerCase();
    if (k === 'e' && R.near) { A.inspect(R.near.o); e.preventDefault(); } if (k === 'f' && R.near) { doScan(R.near); e.preventDefault(); } if (k === 'h') hint(); };
  addEventListener('keydown', onKey);
  // XP
  function gain(n, why, at) { if (!n) return; const l0 = lvlOf(me.xp); me.xp = Math.max(0, me.xp + n); save(); xpBar(); float(`${n > 0 ? '+' : ''}${n} XP${why ? ' · ' + why : ''}`, n > 0 ? 'good' : 'bad', at);
    const l1 = lvlOf(me.xp); if (l1 > l0) toast(`Level ${l1} · ${TITLES[Math.min(TITLES.length - 1, l1 - 1)]} ${A.noun}`, 'lvl'); }
  function xpBar() { if (!xpEl) return; const l = lvlOf(me.xp), a = xpFor(l), b = xpFor(l + 1), n = A.objects().length;
    xpEl.innerHTML = `<b>Lv ${l}</b><span>${TITLES[Math.min(TITLES.length - 1, l - 1)]} ${esc(A.noun)}</span><i><u style="width:${((me.xp - a) / (b - a) * 100).toFixed(1)}%"></u></i><em>${me.xp - a} / ${b - a} XP · codex ${Math.min(me.codex.length, n)}/${n}</em>`; }
  const v = new THREE.Vector3();
  function scr(p) { v.copy(p).project(A.camera); const w = A.container.clientWidth, h = A.container.clientHeight; return { x: (v.x * .5 + .5) * w, y: (-v.y * .5 + .5) * h, on: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1, v: v.clone() }; }
  function float(text, cls, at) { if (!floats) return; const p = scr(at || ship.position), d = document.createElement('div'); d.className = 'rfl ' + (cls || ''); d.textContent = text; d.style.left = p.x + 'px'; d.style.top = p.y + 'px'; floats.append(d); setTimeout(() => d.remove(), 1900); }
  function toast(text, cls) { if (!toastEl) return; const d = document.createElement('div'); d.className = 'rt ' + (cls || ''); d.textContent = text; toastEl.append(d); setTimeout(() => d.classList.add('out'), 2600); setTimeout(() => d.remove(), 3200); }
  // scanning
  async function doScan(n) { const r = await A.scan(n.o); if (!r) return; scanEl.hidden = false; const lines = (r.lines || []).slice(0, 14);
    scanEl.innerHTML = `<div class="rsh"><b>SCAN · ${esc(r.title || n.name)}</b><button type="button" class="dwx" data-rpg="closescan" aria-label="Close scan">×</button></div><pre></pre>`; const pre = scanEl.querySelector('pre'); let i = 0;
    const type = () => { if (i >= lines.length || scanEl.hidden) return; pre.textContent += (i ? '\n' : '') + lines[i++]; setTimeout(type, 70); }; type();
    const sc = A.sim().M.scen, key = (sc || '') + '|' + n.key; if (!R.scanned.has(key)) { R.scanned.add(key); gain(n.hot ? 20 : 5, n.hot ? 'clue found' : 'scanned', n.pos); if (n.hot) toast('Clue: ' + (r.clue || r.title || n.name), 'clue'); quest(true); } }
  function hint() { const S = A.sim(); if (!S.M.scen || S.M.resolved || !S.hint) return; const h = S.hint(); R.hinted++; gain(-10, 'asked the oracle'); toast('Oracle: ' + (typeof h === 'string' ? h : (A.hintText ? A.hintText() : 'see the page banner')), 'clue'); quest(true); }
  // quest
  function quest(force) { const S = A.sim(), M = S.M, sc = M.scen && S.SC[M.scen]; if (!q) return;
    if (M.scen !== R.lastScen) { R.lastScen = M.scen; R.reached = false; R.hinted = 0; R.seenActs = (M.acts || []).length; if (sc) toast(`Quest accepted · ${sc.name}`, 'quest'); }
    if (M.resolved && sc && !me.done[M.scen + '@' + M.started]) { const g = M.resolved.grade; me.done[M.scen + '@' + M.started] = g; gain(RXP[g] ?? 0, `quest complete · grade ${g}`); toast(`Quest complete · ${sc.name} · grade ${g}`, 'quest'); }
    let h;
    if (!sc) h = `<div class="rqh"><b>No active quest</b><button type="button" class="rqf" data-rpg="fold" aria-expanded="${!R.collapsed}">${R.collapsed ? '+' : '−'}</button></div>${R.collapsed ? '' : `<p>Explore: fly with W A S D, press E near anything to inspect it and F to scan it. Start an incident (or Surprise me) to get a quest.</p>`}`;
    else { const acts = M.acts || [], helps = acts.filter(a => a.v === 'help').length, hotScans = [...R.scanned].filter(k => k.startsWith(M.scen + '|')).length, clues = Math.min(2, helps + hotScans + R.hinted), harm = acts.filter(a => a.v === 'harm').length;
      const obj = [['Reach the trouble', R.reached], [`Gather clues (${clues}/2)`, clues >= 2], ['Resolve the incident', !!M.resolved]];
      h = `<div class="rqh"><b>${M.resolved ? 'Quest complete' : 'Quest'} · ${esc(sc.name)}</b><button type="button" class="rqf" data-rpg="fold" aria-expanded="${!R.collapsed}">${R.collapsed ? '+' : '−'}</button></div>${R.collapsed ? '' : `<ul>${obj.map(([t, d]) => `<li class="${d ? 'done' : ''}">${d ? '✓' : '◇'} ${esc(t)}</li>`).join('')}</ul>
        ${harm ? `<p class="rbad">${harm} harmful action${harm > 1 ? 's' : ''} so far</p>` : ''}${M.resolved ? `<p>Grade <b>${esc(M.resolved.grade)}</b> in ${M.resolved.mins} min.</p>` : `<button type="button" class="sm" data-rpg="hint" title="Costs 10 XP">Ask the oracle (H) · −10 XP</button>`}`}`; }
    if (force || q.dataset.h !== h) { q.innerHTML = h; q.dataset.h = h; } }
  // frame
  let acc = 0, qacc = 0;
  function frame(dt) { const nowT = performance.now(); if (!root) return; const tgt = A.clamp ? A.clamp(A.controls.target.clone()) : A.controls.target.clone(); ship.position.lerp(tgt, Math.min(1, dt * 5));
    const mv = ship.position.clone().sub(R.prevPos); if (mv.lengthSq() > 1e-4) { const look = ship.position.clone().add(mv); ship.lookAt(look); ship.rotateY(Math.PI); } R.prevPos.copy(ship.position);
    ring.rotation.z += dt; eng.scale.setScalar(1 + .25 * Math.sin(performance.now() / 90)); ship.scale.setScalar(Math.min(2.2, Math.max(1, A.camera.position.distanceTo(ship.position) / (A.scaleRef || 60))));
    tp.copyWithin(3, 0, tp.length - 3); tp.set(ship.position.toArray(), 0); trail.geometry.attributes.position.needsUpdate = true;
    if (nowT - acc > 150) { acc = nowT; const objs = A.objects(), sel = A.selected && A.selected(); let best = null, bd = Infinity; for (const n of objs) { const d = n.pos.distanceTo(ship.position); if (d < bd) { bd = d; best = n; } }
      const reach = (A.reach || 12) * Math.max(1, ship.scale.x * .6), sn = sel && objs.find(n => n.o === sel); if (sn && sn.pos.distanceTo(A.controls.target) < reach * 2.5) { best = sn; bd = 0; } R.near = best && bd < reach ? best : null;
      if (R.near) { if (!me.codex.includes(R.near.key)) { me.codex.push(R.near.key); gain(5, 'discovered ' + R.near.name, R.near.pos); }
        if (R.near.hot && !R.reached && A.sim().M.scen) { R.reached = true; toast('Objective: you reached the trouble', 'quest'); quest(true); } }
      markers(objs); }
    if (R.near) { const p = scr(R.near.pos); prompt.hidden = !p.on; const h = `<b>${esc(R.near.name)}</b><span><button type="button" data-rpg="inspect"><kbd>E</kbd> Inspect</button><button type="button" data-rpg="scan"><kbd>F</kbd> Scan</button></span>`; if (prompt.dataset.h !== h) { prompt.innerHTML = h; prompt.dataset.h = h; } prompt.style.transform = `translate(${p.x.toFixed(0)}px,${(p.y - 18).toFixed(0)}px) translate(-50%,-100%)`; } else prompt.hidden = true;
    if (nowT - qacc > 500) { qacc = nowT; quest(); const acts = A.sim().M.acts || []; for (let i = R.seenActs; i < acts.length; i++) { const a = acts[i], g = GXP[a.v]; if (a.v) { gain(g, a.v === 'fix' ? 'FIX' : a.v === 'help' ? 'helpful' : a.v === 'harm' ? 'HARM' : 'no effect', A.focusPos && A.focusPos()); } else float('action logged', '', A.focusPos && A.focusPos()); } R.seenActs = acts.length; } }
  function markers(objs) { const hot = objs.filter(n => n.hot).sort((a, b) => a.pos.distanceTo(ship.position) - b.pos.distanceTo(ship.position)).slice(0, 6), keep = new Set(), w = A.container.clientWidth, h = A.container.clientHeight;
    for (const n of hot) { keep.add(n.key); let el = markEls.get(n.key); if (!el) { el = document.createElement('button'); el.type = 'button'; el.className = 'rmk'; el.innerHTML = '<i>!</i>'; el.title = n.name; el.onclick = () => A.inspect(n.o); marks.append(el); markEls.set(n.key, el); }
      const p = scr(n.pos); let x = p.x, y = p.y - 26, off = !p.on; if (off) { let dx = p.v.x, dy = -p.v.y; if (p.v.z > 1) { dx = -dx; dy = -dy; } const m = Math.max(Math.abs(dx), Math.abs(dy)) || 1; x = (dx / m * .5 + .5) * (w - 60) + 30; y = (dy / m * .5 + .5) * (h - 60) + 30; }
      el.classList.toggle('off', off); el.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px) translate(-50%,-50%)${off ? ` rotate(${Math.atan2(y - h / 2, x - w / 2)}rad)` : ''}`; }
    for (const [k, el] of markEls) if (!keep.has(k)) { el.remove(); markEls.delete(k); } }
  return { mount, frame, gain, ship };
}
