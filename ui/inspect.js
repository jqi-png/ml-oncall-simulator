/* Inspector: what you clicked in the system graph, with a path to drill down through
 * zone → rack → node → pod (or GPU), its live state, its neighbours, and actions. Actions run as
 * terminal commands (shown in the console), so they go through the same act() as the levers and
 * are graded the same way. */
(() => {
  let el, env, cur = null, collapsed = true, note = ''; // minimized until something is selected
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const num = n => Number(n || 0).toLocaleString('en-US');
  const chip = st => `<span class="chip ${st}">${{ ok: 'healthy', warn: 'needs attention', bad: 'failing', off: 'out of service' }[st] || esc(st)}</span>`;
  const nodeSt = (S, n) => n.prov ? 'off' : n.quar || !n.ok ? 'bad' : n.cord ? 'off' : n.mine && S.miner ? 'bad' : (n.slow || 1) > 1 ? 'warn' : 'ok';
  const podSt = (S, p) => { const n = S.nodes[p.node], s = S.lb && S.lb.srv[p.id]; return p.st === 'crash' || (p.st === 'ok' && n && !n.ok) ? 'bad' : p.st !== 'ok' || (s && (s.maint || s.st !== 'UP')) ? 'warn' : 'ok'; };
  const nodeWhy = (S, n) => n.prov ? `provisioning, ${n.prov} min left` : n.quar ? 'quarantined' : n.cord ? 'cordoned: no new pods' : !n.ok ? 'Xid 79: a GPU fell off the bus; pods on it return 500s' : n.mine && S.miner ? 'GPUs busy with an unknown process' : (n.slow || 1) > 1 ? 'GPU clocks throttled (thermal)' : 'Ready';
  const podWhy = (S, p) => { const n = S.nodes[p.node]; return p.st === 'crash' ? `crashed (restart ${p.tr || 1})` : p.st === 'pend' ? 'Pending: no free GPU' : p.st === 'start' ? 'starting' : n && !n.ok ? 'CUDA errors on every request' : 'serving'; };

  const act = (label, cmd, danger) => `<button data-cmd="${esc(cmd)}"${danger ? ' class="danger"' : ''}>${esc(label)}</button>`;
  const go = (id, label, right, st) => `<li><button data-go="${esc(id)}"><span>${st ? `<i class="dot ${st}"></i>` : ''}${esc(label)}</span><span class="st">${esc(right || '')}</span></button></li>`;

  function crumbs(S, parts) {
    return `<nav class="crumb" aria-label="Path">${parts.map((p, i) => i < parts.length - 1 ? `<button data-go="${esc(p[0])}">${esc(p[1])}</button><span aria-hidden="true">›</span>` : `<span>${esc(p[1])}</span>`).join('')}</nav>`;
  }
  const has = id => !!SysGraph.info(id);
  function path(S, n, extra) {
    const P = [['', 'System']];
    if (S.K > 1) { if (has('z:' + n.zone)) P.push(['z:' + n.zone, n.zone]); if (has('rk:' + n.rack)) P.push(['rk:' + n.rack, 'rack ' + n.rack]); }
    P.push(['n:' + n.id, n.id]); if (extra) P.push(extra);
    return P;
  }

  function viewNode(S, id) {
    const i = S.nodes.findIndex(n => n.id === id); if (i < 0) return null;
    const n = S.nodes[i], st = nodeSt(S, n), ps = S.pods.filter(p => p.node === i);
    const sel = id;
    return { crumb: path(S, n), kind: 'GPU node', title: n.id, st, body: `
      <dl><dt>State</dt><dd>${esc(nodeWhy(S, n))}</dd><dt>Zone</dt><dd>${esc(n.zone)}</dd><dt>Rack</dt><dd>${esc(n.rack)}</dd><dt>GPU batch</dt><dd>${esc(n.batch)}</dd><dt>GPUs</dt><dd>2× A100 40 GB</dd></dl>
      <div><h4>Pods on this node (${ps.length})</h4><ul class="list">${ps.map(p => go('p:' + p.id, p.id, podWhy(S, p), podSt(S, p))).join('') || '<li class="hint">No pods.</li>'}</ul></div>
      <div><h4>Look</h4><div class="acts">${act('nvidia-smi', `ssh ${sel} -- nvidia-smi`)}${act('dmesg | grep xid', `ssh ${sel} -- dmesg | grep -i xid`)}${act('Fans', `ssh ${sel} -- ipmitool sdr type fan`)}${act('Processes', `ssh ${sel} -- ps aux`)}${act('Describe', `kubectl describe node ${sel}`)}${act('Open a shell', `ssh ${sel}`)}</div></div>
      <div><h4>Change</h4><div class="acts">${n.cord ? act('Uncordon', `kubectl uncordon ${sel}`) : act('Cordon and drain', `kubectl drain ${sel}`, 1) + act('Cordon only', `kubectl cordon ${sel}`)}${n.quar ? '' : act('Quarantine', `quarantine ${sel}`, 1)}${S.K > 1 ? act(`Drain rack ${n.rack}`, `kubectl drain -l rack=${n.rack}`, 1) + act(`Drain batch ${n.batch}`, `kubectl drain -l batch=${n.batch}`, 1) : ''}</div></div>` };
  }
  function viewPod(S, id) {
    const p = S.pods.find(x => x.id === id); if (!p) return null;
    const n = S.nodes[p.node], st = podSt(S, p), sv = S.lb && S.lb.srv[p.id], lat = S.m && S.m.lat && S.m.lat[p.id];
    return { crumb: n ? path(S, n, ['p:' + id, id]) : [['', 'System'], ['p:' + id, id]], kind: 'Pod · fraud-score', title: id, st, body: `
      <dl><dt>State</dt><dd>${esc(podWhy(S, p))}</dd><dt>Node</dt><dd>${n ? `<button class="lnk" data-go="n:${esc(n.id)}">${esc(n.id)}</button>` : 'none (Pending)'}</dd><dt>Model</dt><dd>${esc(p.ver)} · batch ${esc(p.b)}</dd><dt>Latency</dt><dd>${lat != null ? esc(lat) + ' ms' : '–'}</dd><dt>HAProxy</dt><dd>${sv ? esc((sv.maint ? 'MAINT' : sv.st) + ', weight ' + sv.w) : 'not in rotation'}</dd><dt>GPU memory</dt><dd>${env.memOf ? esc(env.memOf(p).toFixed(1)) + ' GiB of 40' : '–'}</dd><dt>Restarts</dt><dd>${esc(p.tr || 0)}</dd></dl>
      <div><h4>Look</h4><div class="acts">${act('Logs', `kubectl logs ${id} --tail 15`)}${act('Metrics', `kubectl exec ${id} -- curl -s localhost:8080/metrics`)}${act('Health check', `kubectl exec ${id} -- curl -s localhost:8080/healthz`)}${act('nvidia-smi', `kubectl exec ${id} -- nvidia-smi`)}${act('Describe', `kubectl describe pod ${id}`)}${act('Open a shell', `kubectl exec -it ${id} -- bash`)}</div></div>
      ${n ? `<div><h4>Change</h4><div class="acts">${act(`Drain its node`, `kubectl drain ${n.id}`, 1)}${act('Rolling restart (all pods)', 'kubectl rollout restart deploy/fraud-score')}</div></div>` : ''}` };
  }
  function viewRack(S, r) {
    const ix = S.nodes.map((n, i) => i).filter(i => S.nodes[i].rack === r); if (!ix.length) return null;
    const n0 = S.nodes[ix[0]], sts = ix.map(i => nodeSt(S, S.nodes[i])), bad = sts.filter(x => x === 'bad' || x === 'warn').length, pods = S.pods.filter(p => ix.includes(p.node));
    return { crumb: [['', 'System'], ['z:' + n0.zone, n0.zone], ['rk:' + r, 'rack ' + r]], kind: 'Rack', title: 'rack ' + r, st: bad > ix.length / 2 ? 'bad' : bad ? 'warn' : 'ok', body: `
      <dl><dt>Nodes</dt><dd>${ix.length} in ${esc(n0.zone)}${bad ? `, <b>${bad} unhealthy</b>` : ', all healthy'}</dd><dt>Pods</dt><dd>${num(pods.filter(p => p.st === 'ok').length)} serving of ${num(pods.length)}</dd><dt>Role</dt><dd>${/0[78]$/.test(r) ? 'spare capacity' : 'serving'}</dd></dl>
      <div><h4>Nodes: click one</h4><div class="cells">${ix.map((i, k) => `<button data-go="n:${esc(S.nodes[i].id)}" class="${sts[k]}" title="${esc(S.nodes[i].id + ': ' + nodeWhy(S, S.nodes[i]))}" aria-label="${esc(S.nodes[i].id + ', ' + nodeWhy(S, S.nodes[i]))}"></button>`).join('')}</div></div>
      ${bad ? `<div><h4>Unhealthy</h4><ul class="list">${ix.filter((i, k) => sts[k] === 'bad' || sts[k] === 'warn').slice(0, 12).map(i => go('n:' + S.nodes[i].id, S.nodes[i].id, nodeWhy(S, S.nodes[i]), nodeSt(S, S.nodes[i]))).join('')}</ul></div>` : ''}
      <div><h4>Look</h4><div class="acts">${act('List nodes', `kubectl get nodes -l rack=${r} -o wide`)}${act('Top', `kubectl top nodes -l rack=${r}`)}${act('Pods', `kubectl get pods -o wide -l rack=${r}`)}</div></div>
      <div><h4>Change</h4><div class="acts">${act('Drain the rack', `kubectl drain -l rack=${r}`, 1)}${act('Uncordon the rack', `kubectl uncordon -l rack=${r}`)}${act('Quarantine the rack', `quarantine -l rack=${r}`, 1)}</div></div>` };
  }
  function viewZone(S, z) {
    const ix = S.nodes.map((n, i) => i).filter(i => S.nodes[i].zone === z); if (!ix.length) return null;
    const racks = {}; for (const i of ix) { const n = S.nodes[i], r = racks[n.rack] = racks[n.rack] || { n: 0, bad: 0 }; r.n++; const s = nodeSt(S, n); if (s === 'bad' || s === 'warn') r.bad++; }
    const bad = Object.values(racks).reduce((a, r) => a + r.bad, 0);
    return { crumb: [['', 'System'], ['z:' + z, z]], kind: 'Availability zone', title: z, st: bad ? 'warn' : 'ok', body: `
      <dl><dt>Nodes</dt><dd>${ix.length} in ${Object.keys(racks).length} racks${bad ? `, <b>${bad} unhealthy</b>` : ''}</dd></dl>
      <div><h4>Racks: click one</h4><div class="bars">${Object.entries(racks).sort().map(([r, v]) => `<button class="bar lnk" data-go="rk:${esc(r)}" style="all:unset;cursor:pointer;display:grid;grid-template-columns:52px 1fr 64px;gap:8px;align-items:center;font-size:13px;min-height:26px"><span>${esc(r)}</span><i style="--b:${(v.bad / v.n * 100).toFixed(0)}%;display:block;height:8px;border-radius:4px;background:linear-gradient(90deg,#ff3b30 var(--b),#f6efe9aa var(--b))"></i><span class="st">${v.bad ? v.bad + ' bad' : 'healthy'}</span></button>`).join('')}</div></div>
      <div><h4>Look</h4><div class="acts">${act('List nodes', `kubectl get nodes -l zone=${z}`)}${act('Unhealthy nodes', `kubectl get nodes -l zone=${z} -o wide | grep -v " Ready "`)}</div></div>` };
  }
  function viewGeneric(S, id) {
    const g = SysGraph.info(id); if (!g) return null;
    const by = {}; for (const n of g.nbrs) (by[n.cl] = by[n.cl] || []).push(n);
    const CL = SysGraph.clusters, kind = CL[g.cl] ? CL[g.cl].name : '';
    const open = { 'ag:': 'agents', 'r:': 'agents', 'l:': 'agents', 'f:': 'agents', 'rep:': 'reports', 'les:': 'reports', 'w:': 'reports', 'i:': 'reports', 'v:': 'levers', 'reg': 'levers' };
    const k = Object.keys(open).find(p => id.startsWith(p));
    const tools = { gateway: [['Gateway stats', 'gateway-stats'], ['Trace requests', 'trace-requests']], haproxy: [['show stat', 'echo "show stat" | socat stdio /run/haproxy.sock']], fstore: [['Feature stats', 'feature-stats'], ['redis memory', 'redis-cli info memory']], redis: [['redis memory', 'redis-cli info memory']], svc: [['Pods', 'kubectl get pods | head -20'], ['Crash dumps', 'crash-dumps'], ['Events', 'kubectl get events']], reg: [['Model scores', 'model-scores']], clients: [['Gateway stats', 'gateway-stats']] }[id];
    return { crumb: [['', 'System'], [id, g.label]], kind, title: g.label, st: g.st, body: `
      ${g.info.filter(Boolean).length ? `<dl>${g.info.filter(Boolean).map(l => `<dd style="grid-column:1/-1">${esc(l)}</dd>`).join('')}</dl>` : ''}
      ${tools ? `<div><h4>Look</h4><div class="acts">${tools.map(([l, c]) => act(l, c)).join('')}</div></div>` : ''}
      ${k ? `<div class="acts"><button data-panel="${open[k]}">Open the ${open[k] === 'agents' ? 'Agent loops' : open[k] === 'reports' ? 'Incident reports' : 'Runbook levers'} panel</button>${id.startsWith('ag:') ? '<button data-tab="orch">Show in the orchestration view</button>' : ''}</div>` : ''}
      <div><h4>Connected to (${g.nbrs.length})</h4>${Object.entries(by).map(([c, L]) => `<p class="kind" style="margin:6px 0 2px">${esc(CL[c].name)} · ${L.length}</p><ul class="list">${L.slice(0, 14).map(n => go(n.id, n.label.length > 44 ? n.label.slice(0, 42) + '…' : n.label, '', n.st)).join('')}${L.length > 14 ? `<li class="hint">and ${L.length - 14} more</li>` : ''}</ul>`).join('')}</div>` };
  }
  function viewNone(S) {
    const bad = S.nodes.filter(n => { const s = nodeSt(S, n); return s === 'bad' || s === 'warn'; }), cr = S.pods.filter(p => podSt(S, p) === 'bad');
    const racks = {}; for (const n of bad) racks[n.rack] = (racks[n.rack] || 0) + 1;
    const top = Object.entries(racks).sort((a, b) => b[1] - a[1]).slice(0, 6);
    return { crumb: null, kind: 'Inspector', title: 'Nothing selected', st: bad.length || cr.length ? 'warn' : 'ok', body: `
      <p class="hint">Click anything in the graph to inspect it, then drill down: zone › rack › node › pod. Drag to rotate, <kbd>Shift</kbd>-drag to pan, scroll to zoom, double-click to zoom in on a node, <kbd>Esc</kbd> to clear.</p>
      <dl><dt>GPU nodes</dt><dd>${num(S.nodes.length)}${bad.length ? `, <b>${num(bad.length)} unhealthy</b>` : ', all healthy'}</dd><dt>Pods</dt><dd>${num(S.pods.filter(p => p.st === 'ok').length)} serving of ${num(S.target)}${cr.length ? `, <b>${num(cr.length)} failing</b>` : ''}</dd></dl>
      ${top.length && S.K > 1 ? `<div><h4>Racks with unhealthy nodes</h4><ul class="list">${top.map(([r, c]) => go('rk:' + r, 'rack ' + r, c + ' unhealthy', 'warn')).join('')}</ul></div>` : ''}
      ${bad.length ? `<div><h4>Unhealthy nodes</h4><ul class="list">${bad.slice(0, 8).map(n => go('n:' + n.id, n.id, nodeWhy(S, n), nodeSt(S, n))).join('')}${bad.length > 8 ? `<li class="hint">and ${bad.length - 8} more: search <code>status:bad</code></li>` : ''}</ul></div>` : ''}
      ${S.K > 1 ? `<div><h4>Zones</h4><ul class="list">${[...new Set(S.nodes.map(n => n.zone))].sort().map(z => go('z:' + z, z, S.nodes.filter(n => n.zone === z).length + ' nodes')).join('')}</ul></div>` : `<div><h4>Nodes</h4><ul class="list">${S.nodes.map(n => go('n:' + n.id, n.id, nodeWhy(S, n), nodeSt(S, n))).join('')}</ul></div>`}` };
  }
  function view(S, id) {
    if (!id) return viewNone(S);
    if (id.startsWith('n:')) return viewNode(S, id.slice(2));
    if (id.startsWith('p:')) return viewPod(S, id.slice(2));
    if (id.startsWith('rk:')) return viewRack(S, id.slice(3));
    if (id.startsWith('z:')) return viewZone(S, id.slice(2));
    if (id.startsWith('g:')) { const nid = id.split(':')[1], r = viewNode(S, nid); if (r) { r.kind = 'GPU · ' + id.split(':')[2]; r.crumb = path(S, S.nodes.find(n => n.id === nid), [id, 'gpu' + id.split(':')[2]]); } return r; }
    return viewGeneric(S, id);
  }
  function render() {
    if (!el) return; const S = env.S(); if (!S) return;
    const v = view(S, cur) || viewNone(S);
    const keep = el.querySelector('.ib') ? el.querySelector('.ib').scrollTop : 0, same = el.dataset.id === (cur || '');
    el.classList.toggle('min', collapsed);
    const html = `<div class="ih"><div style="flex:1;min-width:0"><div class="kind">${esc(v.kind)}</div><h3>${esc(v.title)}</h3><div style="margin-top:4px">${chip(v.st)}</div></div><button data-min aria-expanded="${!collapsed}" title="Collapse the inspector">${collapsed ? 'Show' : 'Hide'}</button>${cur ? '<button data-go="" title="Clear the selection">Clear</button>' : ''}</div>
      ${collapsed ? '' : (v.crumb ? crumbs(S, v.crumb) : '') + `<div class="ib">${note ? `<p class="done" role="status">${esc(note)}</p>` : ''}${v.body}</div>`}`;
    if (same && el._h === html) return; el._h = html; el.innerHTML = html;
    if (!same && el.querySelector('.ib')) el.querySelector('.ib').classList.add('anim');
    el.dataset.id = cur || '';

    if (same && el.querySelector('.ib')) el.querySelector('.ib').scrollTop = keep;
  }
  function select(id, fromGraph) {
    cur = id || null; note = ''; if (cur) collapsed = false;
    dispatchEvent(new CustomEvent('inspect', { detail: cur }));
    if (!fromGraph) { if (cur) { if (!SysGraph.select(cur)) { /* not in the graph (e.g. a pod hidden in 4-node view): still inspect */ } } else SysGraph.select(null); }
    render();
  }
  function mount(node, e) {
    el = node; env = e;
    SysGraph.onSelect = id => select(id, true);
    el.addEventListener('click', ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.go != null) return select(b.dataset.go || null);
      if (b.dataset.min != null) { collapsed = !collapsed; return render(); }
      if (b.dataset.panel) return env.openPanel(b.dataset.panel);
      if (b.dataset.tab) return env.openTab(b.dataset.tab);
      if (b.dataset.cmd) { env.run(b.dataset.cmd); note = `Ran: ${b.dataset.cmd} (output in the Terminal tab)`; render(); }
    });
    render();
  }
  let lt = 0;
  // on each simulator tick: refresh, but not while the pointer or keyboard focus is inside (so buttons don't move under you), at most every 1.2 s
  function tick() { const busy = el && (el.matches(':hover') || el.contains(document.activeElement)); if (Date.now() - lt > (busy ? 5000 : 1200)) { lt = Date.now(); render(); } }
  window.Inspector = { mount, render, select, tick, get id() { return cur; } };
})();
