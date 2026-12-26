/* Orchestration view: how the agent loops coordinate, as a graph and a timeline.
 * Left: who talks to whom right now — signals into the orchestrator, the commander it named for the
 *   open incident, the changes it is holding, escalations to the on-call, each loop's changes to the
 *   system, and the postmortem loop's lessons flowing back into the loops (counts are the last 60 min).
 * Right: one lane per loop, each observe → decide → act → verify step as a mark, holds and
 *   escalations as arrows between lanes. Hover a mark for its message; click to pin it below. */
(() => {
  let el, env, svg, det, pinned = null, W = 900, H = 260, last = 0;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const PH = { observe: ['#a8968c', 'circle', 3], decide: ['#ffd166', 'circle', 4.5], act: ['#ff8a3d', 'rect', 5], verify: ['#7ee0a1', 'circle', 4.5], guard: ['#5ec8f2', 'diamond', 5.5] };

  function mount(node, e) {
    el = node; env = e;
    el.innerHTML = `<div class="ov"><svg class="ovs" role="img" aria-label="Agent orchestration: graph and timeline"></svg><p class="ovd" id="ovd" aria-live="polite">Hover a mark on the timeline for what that loop did; click to pin it here.</p></div>`;
    svg = el.querySelector('svg'); det = el.querySelector('#ovd');
    new ResizeObserver(() => { const r = el.getBoundingClientRect(); if (r.width) { W = r.width; H = Math.max(200, r.height - 30); draw(env.S(), true); } }).observe(el);
    svg.addEventListener('pointerover', ev => { const m = ev.target.closest('[data-msg]'); if (m && !pinned) det.textContent = m.dataset.msg; });
    svg.addEventListener('click', ev => { const m = ev.target.closest('[data-msg]'); pinned = m ? m.dataset.msg : null; det.textContent = pinned || 'Hover a mark on the timeline for what that loop did; click to pin it here.'; if (m) { const g = m.dataset.agent; if (g && window.SysGraph) SysGraph.select('ag:' + g); } });
  }
  const count = (L, t0, f) => L.filter(x => x.t >= t0 && f(x)).length;

  function draw(S, force) {
    if (!el || !S || !S.ag || el.offsetParent === null) return;
    if (!force && Date.now() - last < 700) return; last = Date.now();
    const mods = Agents.mods, O = S.orch || {}, inc = O.inc, t0 = S.t - 60, lessons = (O.arc && O.arc.lessons) || [];
    const gw = Math.max(380, Math.min(620, W * .42)), tx = gw + 24, tw = W - tx - 12;
    const workers = mods.filter(m => m.id !== 'orch' && m.id !== 'pm');
    const al = env.alerts ? env.alerts(S) : [];
    // ---------- graph ----------
    const P = { sig: [40, H / 2 - 10], orch: [gw * .36, H / 2 - 14], call: [gw * .36, 22], pm: [gw * .36, H - 48], sys: [gw - 36, H / 2 - 10] };
    workers.forEach((m, i) => { P[m.id] = [gw * .7, 26 + (H - 86) * (workers.length === 1 ? .5 : i / (workers.length - 1))]; });
    const nodeC = id => { const A = S.ag[id]; if (!A) return '#a8968c'; return A.mode === 'off' ? '#5a4a44' : A.props.some(p => p.held) ? '#5ec8f2' : A.props.length ? '#ffb020' : '#7ee0a1'; };
    const E = [];
    const edge = (a, b, label, o = {}) => E.push({ a, b, label, ...o });
    edge('sig', 'orch', al.length ? `${al.length} alert${al.length > 1 ? 's' : ''}` : 'quiet', { hot: al.length > 0 });
    for (const m of workers) {
      const A = S.ag[m.id], holds = (O.holds || []).filter(h => h.agent === m.id && h.t >= t0).length, cmd = inc && inc.cmd === m.id;
      const acts = count(A.hist, t0, () => true), vf = count(A.trace, t0, x => x.phase === 'verify' && x.msg.startsWith('FAILED'));
      edge('orch', m.id, [cmd ? 'commander' : '', holds ? `${holds} held` : ''].filter(Boolean).join(' · '), { hot: cmd, cmd, hold: holds > 0 });
      edge(m.id, 'sys', acts ? `${acts} change${acts > 1 ? 's' : ''}${vf ? `, ${vf} failed` : ''}` : '', { hot: count(A.hist, S.t - 5, () => true) > 0, bad: vf > 0 });
      const ln = lessons.filter(l => (l.agent || '') === m.id && l.status !== 'rejected').length;
      if (ln) edge('pm', m.id, `${ln} lesson${ln > 1 ? 's' : ''}`, { dash: true });
    }
    const appr = mods.reduce((a, m) => a + count(S.ag[m.id].trace, t0, x => x.msg.startsWith('approved by on-call')), 0);
    edge('orch', 'call', inc && inc.esc != null ? 'escalated' : appr ? `${appr} approved` : 'pages if stuck', { hot: !!(inc && inc.esc != null), up: true });
    edge('pm', 'orch', lessons.length ? `${lessons.filter(l => l.status !== 'rejected').length} lessons` : '', { dash: true });
    const RR = { sig: 22, sys: 22, call: 16, orch: 30, pm: 16 }; workers.forEach(m => RR[m.id] = 20);
    const path = (a, b, bend) => { let [x1, y1] = P[a], [x2, y2] = P[b]; const mx = (x1 + x2) / 2, my = (y1 + y2) / 2 + (bend || 0);
      const cut = (x, y, tx, ty, r) => { const d = Math.hypot(tx - x, ty - y) || 1; return [x + (tx - x) / d * r, y + (ty - y) / d * r]; };
      [x1, y1] = cut(x1, y1, mx, my, RR[a] + 2); [x2, y2] = cut(x2, y2, mx, my, RR[b] + 4); return `M${x1},${y1} Q${mx},${my} ${x2},${y2}`; };
    let g = `<defs><marker id="oar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="#c9b8af"/></marker><marker id="oarh" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="#ff8a3d"/></marker></defs>`;
    g += `<rect x="0" y="0" width="${gw}" height="${H}" fill="#140e0c" rx="8"/>`;
    for (const e of E) {
      const bend = e.a === 'pm' && e.b !== 'orch' ? 40 : 0, d = path(e.a, e.b, bend), c = e.bad ? '#ff3b30' : e.cmd ? '#ff8a3d' : e.hold ? '#5ec8f2' : e.hot ? '#ffd166' : '#6a5a54';
      g += `<path d="${d}" fill="none" stroke="${c}" stroke-width="${e.cmd ? 3 : 1.5}" ${e.dash ? 'stroke-dasharray="4 4"' : ''} marker-end="url(#${e.cmd || e.hot ? 'oarh' : 'oar'})" opacity="${e.label ? 1 : .5}"/>`;
      if (e.hot && !reduce) g += `<path d="${d}" fill="none" stroke="#fff3d6" stroke-width="2" stroke-dasharray="2 14" class="ovflow"/>`;
      if (e.label) { const [x1, y1] = P[e.a], [x2, y2] = P[e.b], lx = (x1 + x2) / 2, ly = (y1 + y2) / 2 + bend / 2 - 6; g += `<text x="${lx}" y="${ly}" class="ovl" text-anchor="middle">${esc(e.label)}</text>`; }
    }
    const node = (id, label, sub, c, r) => { const [x, y] = P[id]; return `<g class="ovn" data-agent="${['sig', 'sys', 'call'].includes(id) ? '' : id}" data-msg="${esc(label + (sub ? ': ' + sub : ''))}"><circle cx="${x}" cy="${y}" r="${r}" fill="${c}" fill-opacity=".18" stroke="${c}" stroke-width="2"/><text x="${x}" y="${y + r + 13}" text-anchor="middle" class="ovt ovlab">${esc(label)}</text>${sub ? `<text x="${x}" y="${y + r + 26}" text-anchor="middle" class="ovsub">${esc(sub)}</text>` : ''}</g>`; };
    g += node('sig', 'Signals', '', al.length ? '#ff3b30' : '#a8968c', 22);
    g += node('sys', 'System', '', '#ffd166', 22);
    g += node('call', 'On-call', S.pagedAt != null && S.scen ? 'paged' : '', inc && inc.esc != null ? '#ff3b30' : '#f4efe9', 16);
    g += node('orch', 'Orchestrator', inc ? `${inc.id} · ${inc.dom}` : 'no incident', inc ? '#ff8a3d' : nodeC('orch'), 30);
    g += node('pm', 'Postmortem', '', nodeC('pm'), 16);
    for (const m of workers) { const A = S.ag[m.id]; g += node(m.id, m.short, `${A.mode}${A.props.length ? ` · ${A.props.length} proposed` : ''}`, nodeC(m.id), 20); }
    // ---------- timeline ----------
    const lanes = [mods.find(m => m.id === 'orch'), ...workers, mods.find(m => m.id === 'pm')].filter(Boolean), lh = (H - 30) / lanes.length, X = t => tx + 70 + (t - t0) / 60 * (tw - 80);
    let tl = `<rect x="${tx}" y="0" width="${tw}" height="${H}" fill="#140e0c" rx="8"/>`;
    for (let m = 0; m <= 60; m += 10) { const x = X(t0 + m); tl += `<line x1="${x}" x2="${x}" y1="6" y2="${H - 22}" stroke="#2e221e"/><text x="${x}" y="${H - 8}" text-anchor="middle" class="ovsub">${esc(env.clock(t0 + m))}</text>`; }
    if (inc) { const x = Math.max(X(t0), X(inc.t0)); tl += `<rect x="${x}" y="4" width="${X(S.t) - x}" height="${H - 26}" fill="#ff3b30" opacity=".08"/><text x="${x + 4}" y="14" class="ovsub" fill="#ff8a70">${esc(inc.id)} open</text>`; }
    const laneY = {};
    lanes.forEach((m, i) => { const y = 6 + lh * (i + .5); laneY[m.id] = y; tl += `<line x1="${tx + 70}" x2="${tx + tw - 8}" y1="${y}" y2="${y}" stroke="#3a2d28"/><text x="${tx + 8}" y="${y + 4}" class="ovt" style="font-size:12px">${esc(m.short)}</text>`; });
    for (const m of lanes) {
      const A = S.ag[m.id]; if (!A) continue; const y = laneY[m.id];
      for (const x of A.trace) {
        if (x.t < t0) continue; const [c0, shape, r] = PH[x.phase] || PH.observe, c = x.phase === 'verify' && x.msg.startsWith('FAILED') ? '#ff3b30' : c0, px = X(x.t);
        const msg = `${env.clock(x.t)} · ${m.short} · ${x.phase}: ${x.msg}`;
        tl += `<g data-msg="${esc(msg)}" data-agent="${m.id}" class="ovm"><title>${esc(msg)}</title>${shape === 'rect' ? `<rect x="${px - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" fill="${c}"/>` : shape === 'diamond' ? `<path d="M${px},${y - r} L${px + r},${y} L${px},${y + r} L${px - r},${y} z" fill="${c}"/>` : `<circle cx="${px}" cy="${y}" r="${r}" fill="${c}"/>`}</g>`;
        // a hold or escalation: an arrow from the orchestrator's lane to the loop it acted on
        if (m.id !== 'orch' && x.phase === 'guard' && x.msg.startsWith('held by orchestrator') && laneY.orch != null) tl += `<path d="M${px},${laneY.orch + 6} L${px},${y - 7}" stroke="#5ec8f2" stroke-width="1.2" marker-end="url(#oar)" opacity=".8"/>`;
        if (m.id === 'pm' && x.phase === 'act' && laneY.orch != null) tl += `<path d="M${px},${y - 6} L${px},${laneY.orch + 6}" stroke="#ff7eb6" stroke-width="1" stroke-dasharray="3 3" marker-end="url(#oar)" opacity=".6"/>`;
      }
    }
    const lg = Object.entries(PH).map(([k, [c]], i) => `<g transform="translate(${tx + tw - 395 + i * 78},16)"><circle cx="0" cy="-4" r="4" fill="${c}"/><text x="8" y="0" class="ovsub">${k}</text></g>`).join('');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
    svg.innerHTML = g + tl + `<g opacity=".9">${lg}</g>`;
  }
  window.OrchView = { mount, draw };
})();
