/* Live system graph: every service, pod, GPU, alert rule, security layer, finding, agent loop,
 * incident, watch and lesson in the simulator, as one force-directed network.
 *
 * Layout: a force simulation (pairwise repulsion, springs, a pull toward each cluster's anchor,
 * collisions) in a Web Worker, so the page never waits on it; positions persist by id, so the
 * graph only shifts where the system changed. Falls back to the main thread if workers are blocked.
 * Render: canvas, additive glow sprites, request particles along the traffic path (red ones are
 * errors), pulsing rings on anything failing or firing.
 * Explore: 3D with a perspective camera (or 2D, or one depth layer per tier). Drag the background to
 * rotate, Shift-drag to pan, wheel or pinch to zoom, arrow keys rotate; hover for details; click to
 * select (the page's inspector drills down from there); search (text, type:pod, cluster:security, status:bad).
 */
(() => {
  const CL = {
    edge: { name: 'Edge traffic', c: '#ffe08a' }, path: { name: 'Serving path', c: '#ffd166' }, gpu: { name: 'Inference fleet', c: '#ff8a3d' },
    train: { name: 'Training fleet', c: '#7ee0a1' }, lake: { name: 'Data lake', c: '#58d6c9' }, model: { name: 'Features and pipelines', c: '#9fb4ff' },
    sec: { name: 'Security', c: '#5ec8f2' }, obs: { name: 'Alert rules', c: '#c3a6ff' }, agents: { name: 'Agent loops', c: '#f4efe9' }, pm: { name: 'Incidents and lessons', c: '#ff7eb6' },
    live: { name: 'Docker stack', c: '#9be7ff' }
  };
  const CK = Object.keys(CL), BAD = '#ff3b30', WARN = '#ffb020';
  // which component each alert rule watches, and what each security layer or finding sits on (N = every GPU node)
  const RM = { burn_fast: 'gateway', burn_slow: 'gateway', burn1h: 'gateway', p99: 'gateway', err: 'gateway', traffic: 'clients', retry: 'gateway', keyspike: 'gateway', smallamt: 'gateway', crash: 'svc', oom: 'svc', pend: 'svc', spread: 'haproxy', lbdown: 'haproxy', body: 'haproxy', clte: 'haproxy', reload: 'svc', auc: 'reg', psi: 'fstore', age: 'reg', fs: 'fstore', redis8: 'redis', evict: 'redis', null: 'fstore', eu: 'fstore', cscore: 'reg', cmix: 'reg', train: 'train', gpu: 'N', xid: 'N', throttle: 'N', gpumis: 'N', egress: 'N', secf: 'ag:harden', appr: 'ag:orch' };
  const LM = { netpol: 'redis', redis: 'redis', sshd: 'N', ssh: 'N', kubelet: 'N', falco: 'N', runtime: 'N', quarantine: 'n:gpu-node-3', miner: 'N', stats: 'haproxy', waf: 'haproxy', vpatch: 'haproxy', h2: 'haproxy', cveh2: 'haproxy', mtls: 'haproxy', plain: 'haproxy', ratelimit: 'gateway', rotkey: 'gateway', botkey: 'gateway', gwssl: 'gateway', cvessl: 'gateway', podsec: 'svc', root: 'svc', repatch: 'svc', cve31337: 'svc', torch: 'svc', cvetorch: 'svc', cosign: 'svc', unsigned: 'svc', reglock: 'reg' };
  const FILE = { 'agents/haproxy.js': 'haproxy', 'agents/hardening.js': 'harden', 'agents/observability.js': 'obs', 'agents/orchestrator.js': 'orch', 'agents/runtime.js': 'orch', 'agents/postmortem.js': 'pm', 'agents/capacity.js': 'cap', 'agents/release.js': 'rel' };

  /* ---------- layout (worker body; also runs on the main thread as a fallback) ----------
   * 3D: x, y, z. View '2d' flattens z; 'layers' pulls each cluster onto its own depth plane. */
  function layoutCore() {
    let ids = [], X = new Float32Array(0), Y = X, Z = X, VX = X, VY = X, VZ = X, C = [], R = [], E = [], P = {}, alpha = 1, nc = 8, AX = [], AY = [], AZ = [], view = 'layers', tier = [];
    const keep = {};
    // a cluster holding most of the graph (the GPU fleet) sits in the middle; the rest orbit it, above and below
    function anchors() {
      const sz = new Array(nc).fill(0); for (const c of C) sz[c]++;
      const n = C.length, big = sz.findIndex(v => v > n * .5), ring = big >= 0 ? 230 + 9 * Math.sqrt(sz[big]) : 0;
      const others = [...Array(nc).keys()].filter(c => c !== big && sz[c]);
      for (let c = 0; c < nc; c++) {
        const k = others.indexOf(c), a = -Math.PI / 2 + 2 * Math.PI * (k < 0 ? c : k) / (big >= 0 ? Math.max(1, others.length) : nc);
        if (c === big) { AX[c] = 0; AY[c] = 0; AZ[c] = 0; }
        else if (big >= 0) { AX[c] = Math.cos(a) * ring * 1.35; AY[c] = Math.sin(a) * ring; AZ[c] = (k % 2 ? 1 : -1) * ring * .45; }
        else { AX[c] = Math.cos(a) * 340; AY[c] = Math.sin(a) * 235; AZ[c] = (k % 2 ? 1 : -1) * 150; }
        // layers: one horizontal floor per tier, stacked top to bottom; clusters spread out across their floor
        if (view === 'layers') { const t = tier[c] ?? c, x = AX[c], y = AY[c]; AX[c] = x * .45; AZ[c] = y * .45; AY[c] = (t - 3) * (big >= 0 ? 370 : 160); }
        if (view === '2d') AZ[c] = 0;
      }
    }
    const kz = () => view === '2d' ? 1 : .035, ky = () => view === 'layers' ? .12 : .035;
    function topo(d) {
      for (let i = 0; i < ids.length; i++) keep[ids[i]] = [X[i], Y[i], Z[i]];
      ids = d.ids; C = d.cl; R = d.r; E = d.e; nc = d.nc; tier = d.tier || tier; P = {}; anchors();
      const n = ids.length; X = new Float32Array(n); Y = new Float32Array(n); Z = new Float32Array(n); VX = new Float32Array(n); VY = new Float32Array(n); VZ = new Float32Array(n);
      const set = new Uint8Array(n), j = () => (Math.random() - .5) * 40;
      for (let i = 0; i < n; i++) if (keep[ids[i]]) { [X[i], Y[i], Z[i]] = keep[ids[i]]; set[i] = 1; }
      for (let pass = 0; pass < 3; pass++) for (const [a, b] of E) for (const [s, t] of [[a, b], [b, a]]) if (set[s] && !set[t]) { X[t] = X[s] + j(); Y[t] = Y[s] + j(); Z[t] = view === '2d' ? 0 : Z[s] + j(); set[t] = 1; }
      for (let i = 0; i < n; i++) if (!set[i]) { const c = C[i]; X[i] = AX[c] + j() * 3; Y[i] = AY[c] + j() * 3; Z[i] = view === '2d' ? 0 : AZ[c] + j() * 3; }
      alpha = Math.max(alpha, d.heat == null ? .35 : d.heat);
    }
    function step() {
      const n = ids.length; if (!n) return 0;
      const t0 = performance.now(), FX = new Float32Array(n), FY = new Float32Array(n), FZ = new Float32Array(n);
      if (n > 400) grid(n, FX, FY, FZ); else for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        let dx = X[j] - X[i], dy = Y[j] - Y[i], dz = Z[j] - Z[i], d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < .01) { dx = Math.random() - .5; dy = Math.random() - .5; dz = Math.random() - .5; d2 = .75; }
        if (d2 > 160000) continue;
        const d = Math.sqrt(d2), same = C[i] === C[j];
        let f = (same ? 650 : 2400) / d2;
        const m = R[i] + R[j] + 5; if (d < m) f += (m - d) / d * .6;
        FX[i] -= dx * f; FY[i] -= dy * f; FZ[i] -= dz * f; FX[j] += dx * f; FY[j] += dy * f; FZ[j] += dz * f;
      }
      for (const [a, b, len, s0] of E) {
        const s = C[a] === C[b] ? s0 : s0 * .3, dx = X[b] - X[a], dy = Y[b] - Y[a], dz = Z[b] - Z[a], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, f = (d - len) / d * s;
        FX[a] += dx * f; FY[a] += dy * f; FZ[a] += dz * f; FX[b] -= dx * f; FY[b] -= dy * f; FZ[b] -= dz * f;
      }
      const z0 = kz(), y0 = ky();
      for (let i = 0; i < n; i++) {
        if (P[i]) { [X[i], Y[i], Z[i]] = P[i]; VX[i] = VY[i] = VZ[i] = 0; continue; }
        const c = C[i];
        FX[i] += (AX[c] - X[i]) * .035; FY[i] += (AY[c] - Y[i]) * y0; FZ[i] += (AZ[c] - Z[i]) * z0;
        VX[i] = (VX[i] + FX[i] * alpha) * .62; VY[i] = (VY[i] + FY[i] * alpha) * .62; VZ[i] = (VZ[i] + FZ[i] * alpha) * .62;
        const v = Math.hypot(VX[i], VY[i], VZ[i]); if (v > 30) { VX[i] *= 30 / v; VY[i] *= 30 / v; VZ[i] *= 30 / v; }
        X[i] += VX[i]; Y[i] += VY[i]; Z[i] = view === '2d' ? Z[i] * .8 : Z[i] + VZ[i];
        // layers: each node stays in a thin band at its floor's height, whatever links pull it toward
        if (view === 'layers') { const dy = Y[i] - AY[c], hb = 22; if (dy > hb || dy < -hb) { Y[i] = AY[c] + (dy > 0 ? hb : -hb); VY[i] = 0; } }
      }
      alpha = Math.max(.035, alpha * .992);
      return performance.now() - t0;
    }
    // repulsion for big graphs: a grid over x and y; exact (3D distance) within neighbouring cells, cell centroids beyond
    function grid(n, FX, FY, FZ) {
      const G = 60, Q = view === 'layers' ? Z : Y; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < n; i++) { if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i]; if (Q[i] < y0) y0 = Q[i]; if (Q[i] > y1) y1 = Q[i]; }
      const cols = Math.min(120, Math.floor((x1 - x0) / G) + 1), rows = Math.min(120, Math.floor((y1 - y0) / G) + 1), M = cols * rows;
      const head = new Int32Array(M).fill(-1), next = new Int32Array(n), cnt = new Float32Array(M), sx = new Float32Array(M), sy = new Float32Array(M), sz = new Float32Array(M), gx = new Int16Array(n), gy = new Int16Array(n);
      for (let i = 0; i < n; i++) { const a = Math.min(cols - 1, Math.floor((X[i] - x0) / G)), b = Math.min(rows - 1, Math.floor((Q[i] - y0) / G)), c = b * cols + a; gx[i] = a; gy[i] = b; next[i] = head[c]; head[c] = i; cnt[c]++; sx[c] += X[i]; sy[c] += Y[i]; sz[c] += Z[i]; }
      const occ = []; for (let c = 0; c < M; c++) if (cnt[c]) occ.push(c);
      const kS = 9, kX = 40;
      for (let i = 0; i < n; i++) {
        let fx = 0, fy = 0, fz = 0;
        for (const c of occ) {
          const a = c % cols, b = (c - a) / cols;
          if (Math.abs(a - gx[i]) <= 1 && Math.abs(b - gy[i]) <= 1 && cnt[c] <= 80) {
            for (let j = head[c]; j >= 0; j = next[j]) { if (j === i) continue;
              let dx = X[j] - X[i], dy = Y[j] - Y[i], dz = Z[j] - Z[i], d2 = dx * dx + dy * dy + dz * dz; if (d2 < .01) { dx = Math.random() - .5; dy = Math.random() - .5; dz = Math.random() - .5; d2 = .75; }
              const d = Math.sqrt(d2); let f = (C[i] === C[j] ? kS : kX) / d2 * 6; const m = R[i] + R[j] + 3; if (d < m) f += (m - d) / d * .6; fx -= dx * f; fy -= dy * f; fz -= dz * f; }
          } else { const dx = sx[c] / cnt[c] - X[i], dy = sy[c] / cnt[c] - Y[i], dz = sz[c] / cnt[c] - Z[i], d2 = dx * dx + dy * dy + dz * dz + 1; const f = kS * cnt[c] / d2; fx -= dx * f; fy -= dy * f * (view === 'layers' ? .3 : 1); fz -= dz * f * (view === 'layers' ? 1 : .5); }
        }
        FX[i] += fx; FY[i] += fy; FZ[i] += fz;
      }
    }
    return {
      topo, step, get: () => ({ X, Y, Z }), heat(v) { alpha = Math.max(alpha, v); },
      pin(i, x, y, z) { P[i] = [x, y, z]; alpha = Math.max(alpha, .25); }, unpin(i) { delete P[i]; },
      view(v) { view = v; anchors(); alpha = Math.max(alpha, .6); }, calm: () => alpha <= .036 && !Object.keys(P).length
    };
  }

  /* ---------- graph model built from the simulator state ---------- */
  function build(S, api) {
    const N = [], E = [], ix = {};
    const add = (id, label, cl, r, st, info, extra) => { if (ix[id] != null) return; ix[id] = N.length; N.push({ id, label, cl, r: r * 1.5, st: st || 'ok', info: info || [], ...extra }); };
    const link = (a, b, len, s, k, w) => { if (ix[a] == null || ix[b] == null || a === b) return; E.push({ a: ix[a], b: ix[b], len: len || 70, s: s || .04, k: k || 'link', w: w || 0 }); };
    const m = S.m || {}, sv = S.lb ? Object.values(S.lb.srv) : [], up = sv.filter(x => x.st === 'UP' && !x.maint).length;
    const live = window.LiveStack && LiveStack.on && LiveStack.state, fleet = S.K > 1, K = S.K || 1;
    // request path
    add('clients', 'Card clients', 'edge', 10, m.rps / K > 700 ? 'warn' : 'ok', [`${Math.round(m.rps || 0).toLocaleString('en-US')} req/s, card authorisations`]);
    add('gateway', 'API gateway', 'edge', 10, m.err > .01 ? 'bad' : m.p99 > 300 ? 'warn' : 'ok', [`errors and timeouts ${((m.err || 0) * 100).toFixed(2)}%`, `p99 ${Math.round(m.p99 || 0)} ms`, S.shed ? 'load shedding on' : '']);
    add('haproxy', 'HAProxy', 'path', 10, up < sv.length ? 'warn' : 'ok', [`${up}/${sv.length} servers UP`, S.lb ? `${S.lb.chk} health check · ${S.lb.algo}` : '']);
    add('svc', 'fraud-score service', 'path', 8, (S.pods || []).some(p => p.st === 'crash') ? 'bad' : 'ok', [`${(S.pods || []).filter(p => p.st === 'ok').length} of ${S.target} replicas serving`, `model ${S.ver} · batch ${S.batch}`]);
    add('fstore', 'Feature store', 'path', 8, S.etl ? 'bad' : m.fs > 100 ? 'warn' : 'ok', [`p99 ${Math.round(m.fs || 0)} ms`, S.cache ? 'serving from local cache' : '', S.etl ? 'merchant_category 38% null' : '']);
    add('redis', 'redis-features', 'path', 6, m.fs > 100 ? 'warn' : 'ok', ['online feature lookups']);
    const rps = (m.rps || 0) / K;
    const SRC = [['eu', 'EU merchants', S.skew ? 'warn' : 'ok', .28], ['us', 'US merchants', 'ok', .41], ['apac', 'APAC merchants', 'ok', .19], ['partner', 'Partner API keys', S.bot && !S.keyRot ? 'bad' : 'ok', .12]];
    for (const [k, l, st, f] of SRC) { add('src:' + k, l, 'edge', 5, st, [`about ${Math.round(rps * K * f).toLocaleString('en-US')} req/s`]); link('src:' + k, 'clients', 45, .08, 'flow', rps * f); }
    link('clients', 'gateway', 90, .05, 'flow', rps); link('gateway', 'haproxy', 80, .05, 'flow', rps * (S.shed ? 1 - (m.shedF || 0) : 1));
    link('haproxy', 'svc', 60, .04);
    // GPU cluster: every node and pod; in a fleet, grouped zone → rack → node → pod
    const nst = n => n.prov ? 'off' : n.quar || !n.ok ? 'bad' : n.cord ? 'off' : n.mine && S.miner ? 'bad' : (n.slow || 1) > 1 ? 'warn' : 'ok';
    if (fleet) {
      const zr = {}, zs = {}, rs = {};
      (S.nodes || []).forEach((n, i) => { const st = nst(n); (zr[n.zone] = zr[n.zone] || new Set()).add(n.rack); rs[n.rack] = rs[n.rack] || { z: n.zone, n: 0, bad: 0 }; rs[n.rack].n++; if (st === 'bad' || st === 'warn') rs[n.rack].bad++; });
      for (const z of Object.keys(zr).sort()) { const bad = [...zr[z]].some(r => rs[r].bad); add('z:' + z, z, 'gpu', 9, bad ? 'warn' : 'ok', [`${zr[z].size} racks`]); }
      for (const [r, v] of Object.entries(rs)) { add('rk:' + r, 'rack ' + r, 'gpu', 5.5, v.bad > v.n / 2 ? 'bad' : v.bad ? 'warn' : 'ok', [`${v.n} nodes in ${v.z}`, v.bad ? `${v.bad} unhealthy` : 'all healthy']); link('z:' + v.z, 'rk:' + r, 55, .08); }
      (S.nodes || []).forEach(n => { add('n:' + n.id, n.id, 'gpu', 2.4, nst(n), [`${n.zone} · rack ${n.rack} · GPU batch ${n.batch}`, n.prov ? `provisioning, ${n.prov} min` : n.quar ? 'quarantined' : n.cord ? 'cordoned' : !n.ok ? 'Xid 79: GPU fell off the bus' : (n.slow || 1) > 1 ? 'GPU clocks throttled' : 'Ready']); link('rk:' + n.rack, 'n:' + n.id, 16, .3); });
    } else (S.nodes || []).forEach((n, i) => {
      const st = n.prov ? 'off' : n.quar || !n.ok ? 'bad' : n.cord ? 'off' : n.mine && S.miner ? 'bad' : 'ok';
      add('n:' + n.id, n.id, 'gpu', 8, st, [n.prov ? `provisioning, ${n.prov} min` : n.quar ? 'quarantined' : n.cord ? 'cordoned' : !n.ok ? 'Xid 79: GPU fell off the bus' : 'Ready', '2× A100 40 GB']);
      for (const g of [0, 1]) { add(`g:${n.id}:${g}`, `${n.id} gpu${g}`, 'gpu', 3.5, st === 'ok' ? 'ok' : st, ['NVIDIA A100 40 GB']); link('n:' + n.id, `g:${n.id}:${g}`, 20, .2); }
    });
    const per = {}, zflow = {}, rflow = {}, wsum = (S.pods || []).reduce((a, p) => { const s = S.lb && S.lb.srv[p.id]; return a + (p.st === 'ok' && s && s.st === 'UP' && !s.maint ? s.w : 0); }, 0) || 1;
    for (const p of S.pods || []) {
      const n = S.nodes[p.node], s = S.lb && S.lb.srv[p.id], sick = p.st === 'ok' && n && !n.ok;
      const st = p.st === 'crash' || sick ? 'bad' : p.st !== 'ok' || (s && (s.maint || s.st !== 'UP')) ? 'warn' : 'ok';
      const k = per[p.node] = (per[p.node] || 0) + 1;
      add('p:' + p.id, p.id, 'gpu', fleet ? 1.6 : 5, st, [`${p.ver} · batch ${p.b}`, p.st === 'crash' ? `crashed, restart ${p.tr || 1}` : p.st === 'pend' ? 'Pending: no free GPU' : p.st === 'start' ? 'starting' : sick ? 'CUDA errors' : 'serving', s ? `HAProxy: ${s.maint ? 'MAINT' : s.st}${s.w < 100 ? ', weight ' + s.w : ''}` : '']);
      const share = p.st === 'ok' && s && s.st === 'UP' && !s.maint ? s.w / wsum : 0;
      if (fleet) { if (n) { link('n:' + n.id, 'p:' + p.id, 5, .5); zflow[n.zone] = (zflow[n.zone] || 0) + share; rflow[n.rack] = (rflow[n.rack] || 0) + share; } else link('svc', 'p:' + p.id, 60, .01); continue; }
      if (n) link(`g:${n.id}:${(k - 1) % 2}`, 'p:' + p.id, 16, .25); else link('svc', 'p:' + p.id, 40, .05);
      link('haproxy', 'p:' + p.id, 85, .02, 'flow', rps * share);
      link('p:' + p.id, 'fstore', 95, .006, 'flow', rps * share * .6);
    }
    if (fleet) {
      // requests flow down the hierarchy to each rack; the link from rack to node is structural
      for (const z of Object.keys(zflow)) { link('haproxy', 'z:' + z, 120, .02, 'flow', rps * zflow[z]); link('z:' + z, 'fstore', 160, .004, 'flow', rps * zflow[z] * .6); }
      for (const r of Object.keys(rflow)) E.forEach(e => { if (e.b === ix['rk:' + r] && e.k === 'link' && N[e.a].id.startsWith('z:')) { e.k = 'flow'; e.w = rps * rflow[r]; } });
    }
    link('fstore', 'redis', 50, .06, 'flow', S.cache ? 0 : rps * .6);
    for (const f of ['amount_usd', 'merchant_category', 'device_id', 'card_velocity_1h', 'ip_risk', 'country', 'mcc_fraud_rate', 'account_age']) {
      const bad = (f === 'merchant_category' && S.etl) || (f === 'amount_usd' && S.skew);
      add('feat:' + f, f, 'model', 3, bad ? 'bad' : 'ok', [bad ? (S.etl ? '38% null since the ETL rename' : 'EU values skewed vs training') : 'model input feature']); link('fstore', 'feat:' + f, 34, .1); link('feat:' + f, 'v:' + S.ver, 60, .01);
    }
    // model lifecycle
    add('reg', 'Model registry', 'train', 7, m.auc < .905 ? 'bad' : 'ok', [`serving ${S.ver}`, `AUC estimate ${(m.auc || 0).toFixed(3)}`]);
    for (const v of Object.keys(S.reg || {})) { add('v:' + v, 'fraud-score:' + v, 'train', v === S.ver ? 5.5 : 4, S.reg[v].corrupt ? 'bad' : 'ok', [v === S.ver ? 'serving' : v === (S.canary && S.canary.ver) ? 'canary' : 'in registry', `offline AUC ${S.reg[v].auc}`]); link('reg', 'v:' + v, 30, .12); }
    link('v:' + S.ver, 'svc', 70, .04);
    for (const n of N) if (n.id.startsWith('feat:')) link(n.id, 'v:' + S.ver, 60, .01);
    add('train', 'train_daily', 'train', 6, S.creds ? 'bad' : S.train ? 'warn' : 'ok', [S.train ? `running, ${S.train.tm} min left` : S.creds ? 'failing: expired credentials' : 'nightly, last run ok']);
    add('etl', 'merchant-enrichment', 'model', 5, S.etl ? 'bad' : 'ok', [S.etl ? 'v3.2 renamed mcc → merchant_category_code' : 'v3.1']);
    add('val', 'feature-validator', 'model', 4.5, S.etl && !S.impute ? 'warn' : 'ok', [S.impute ? 'action=impute' : 'action=warn']);
    // training fleet: its own GPU cluster (pods of racks of 8×H100 nodes on InfiniBand), separate from inference.
    // train_daily (the fraud model) runs on pod A when it runs; a hyperparameter sweep and an eval harness keep pod B busy.
    const run = !!S.train, tfail = !!S.creds, TPODS = fleet ? ['A', 'B'] : ['A'], TR = fleet ? 4 : 1, TN = fleet ? 16 : 4;
    add('tsched', 'Training scheduler', 'train', 6, tfail ? 'warn' : 'ok', ['gang-schedules jobs onto whole racks', `${TPODS.length * TR * TN} nodes · ${TPODS.length * TR * TN * 8} H100 GPUs`]);
    add('ib', 'InfiniBand fabric', 'train', 4.5, 'ok', ['400 Gb/s per GPU, rail-optimised', 'all-reduce traffic between training nodes']);
    add('job:hpo', 'hpo-sweep-fraud', 'train', 5, 'ok', ['hyperparameter sweep, 24 trials', 'Bayesian search over depth, lr, class weights']);
    add('job:eval', 'eval-harness', 'train', 4, 'ok', ['offline evaluation of candidates', 'backtests on the last 30 days of labels']);
    add('ckpt', 'Checkpoint store', 'train', 4.5, 'ok', ['model checkpoints every 15 min', 'feeds the model registry']);
    link('tsched', 'train', 40, .1); link('tsched', 'job:hpo', 40, .1); link('tsched', 'job:eval', 40, .1); link('train', 'ckpt', 40, .08); link('job:hpo', 'ckpt', 50, .05); link('ckpt', 'reg', 60, .05); link('job:eval', 'reg', 60, .05);
    for (const pd of TPODS) {
      const busy = pd === 'A' ? run : true;
      add('tp:' + pd, 'training pod ' + pd, 'train', 6, pd === 'A' && run && S.train.fail ? 'bad' : 'ok', [pd === 'A' ? (run ? `train_daily: ${S.train.tm} min left` : tfail ? 'idle: train_daily cannot read the data lake' : 'idle until the nightly run') : 'hpo-sweep-fraud and eval-harness', `${TR} racks × ${TN} nodes`]);
      link('tsched', 'tp:' + pd, 60, .06); link('ib', 'tp:' + pd, 60, .05);
      for (let r = 1; r <= TR; r++) {
        const rk = `t${pd.toLowerCase()}${r}`, rid = 'trk:' + rk, jb = pd === 'A' ? 'train' : r <= Math.max(1, TR / 2) ? 'job:hpo' : 'job:eval';
        add(rid, 'rack ' + rk, 'train', 4, 'ok', [`${TN} training nodes`, busy ? `running ${pd === 'A' ? 'train_daily' : jb === 'job:hpo' ? 'hpo-sweep-fraud' : 'eval-harness'}` : 'idle']);
        link('tp:' + pd, rid, fleet ? 55 : 30, .1);
        if (busy) link(jb, rid, 90, .01, 'flow', 4);
        for (let k = 1; k <= TN; k++) { const nm = `${rk}-${String(k).padStart(2, '0')}`, st = !busy ? 'off' : pd === 'A' && S.train.fail ? 'bad' : 'ok';
          add('tn:' + nm, nm, 'train', fleet ? 2.4 : 4, st, [busy ? (pd === 'A' ? `train_daily · ${S.train.tm} min left${S.train.fail ? ' · failing on data-lake credentials' : ''}` : jb === 'job:hpo' ? 'hpo-sweep-fraud trial' : 'eval-harness') : tfail ? 'idle: train_daily cannot read the data lake' : 'idle until the nightly run', '8× H100 80 GB · NVLink · InfiniBand']);
          link(rid, 'tn:' + nm, fleet ? 24 : 26, .14); }
      }
    }
    // data lake: ingestion topics land in raw (bronze), are cleaned into silver and curated into gold tables,
    // all on an object store with an Iceberg catalog; gold feeds training, the feature store and the evaluation backtests
    const etlBad = !!S.etl, creds = !!S.creds;
    add('catalog', 'Iceberg catalog', 'lake', 6, creds ? 'warn' : 'ok', ['table metadata, schemas, snapshots', creds ? 'training service account credentials expired' : 'all readers authorised']);
    add('kafka', 'Kafka ingest', 'lake', 6, 'ok', [`about ${Math.round(rps * K * .9).toLocaleString('en-US')} events/s`, '3 topics, 7-day retention']);
    add('objstore', 'Object store', 'lake', 6, 'ok', [fleet ? '48 storage nodes · 3.1 PB used of 4.5 PB' : '3 storage nodes · 62 TB used of 96 TB', 'erasure coded 8+3']);
    link('catalog', 'objstore', 60, .06); link('kafka', 'catalog', 80, .03);
    const ZONES = [['raw', 'Raw (bronze)', 'append-only copies of every source'], ['silver', 'Cleaned (silver)', 'deduplicated, typed, joined'], ['gold', 'Curated (gold)', 'tables models train and serve from']];
    for (const [z, l, d] of ZONES) { add('lz:' + z, l, 'lake', 5.5, z === 'silver' && etlBad ? 'bad' : z === 'gold' && creds ? 'warn' : 'ok', [d]); link('catalog', 'lz:' + z, 60, .06); }
    link('lz:raw', 'lz:silver', 70, .05, 'flow', 30); link('lz:silver', 'lz:gold', 70, .05, 'flow', 24);
    for (const [t, l] of [['auth', 'card-auth-events'], ['cb', 'chargebacks'], ['merch', 'merchant-updates']]) { add('kt:' + t, l, 'lake', 3.5, 'ok', ['Kafka topic']); link('kafka', 'kt:' + t, 34, .1); link('kt:' + t, 'lz:raw', 70, .02, 'flow', t === 'auth' ? 20 : 4); }
    const DS = { raw: [['auth_events', 'ok'], ['chargebacks', 'ok'], ['merchant_feed', 'ok'], ['device_signals', 'ok']],
      silver: [['transactions_clean', 'ok'], ['merchants_enriched', etlBad ? 'bad' : 'ok'], ['devices', 'ok']],
      gold: [['training_snapshots', creds ? 'warn' : 'ok'], ['labels_30d', 'ok'], ['backtest_windows', 'ok']] };
    for (const [z, list] of Object.entries(DS)) for (const [d, st] of list) { add('ds:' + d, d, 'lake', 3.2, st, [`${z} table`, st === 'bad' ? '38% null merchant_category since the v3.2 rename' : st === 'warn' ? 'unreadable by train_daily: expired credentials' : 'fresh, schema checks passing']); link('lz:' + z, 'ds:' + d, 32, .12); }
    add('lake', 'risk-feature-lake', 'lake', 5.5, creds ? 'warn' : 'ok', ['gold table: the training data for fraud-score', creds ? 'train_daily cannot read it: expired credentials' : 'refreshed hourly']); link('lz:gold', 'lake', 32, .12);
    const SR = fleet ? 3 : 1, SN = fleet ? 16 : 3;
    for (let r = 1; r <= SR; r++) { const rid = 'srk:s' + r; add(rid, 'storage rack s' + r, 'lake', 3.8, 'ok', [`${SN} storage nodes`]); link('objstore', rid, 50, .08);
      for (let k = 1; k <= SN; k++) { const nm = `stor-s${r}-${String(k).padStart(2, '0')}`; add('st:' + nm, nm, 'lake', fleet ? 2.2 : 3.5, 'ok', ['24 × 22 TB drives', 'object storage node']); link(rid, 'st:' + nm, 22, .14); } }
    // Spark workers run the ETL jobs between the lake zones (features and pipelines floor)
    add('spark', 'Spark ETL cluster', 'model', 6, etlBad ? 'warn' : 'ok', [fleet ? '24 workers' : '2 workers', 'runs merchant-enrichment and the silver and gold builds']);
    for (let k = 1; k <= (fleet ? 24 : 2); k++) { const nm = 'spark-w' + String(k).padStart(2, '0'); add('sw:' + nm, nm, 'model', fleet ? 2.4 : 3.5, 'ok', ['Spark executor, 32 cores']); link('spark', 'sw:' + nm, 26, .12); }
    link('spark', 'etl', 40, .08); link('spark', 'lz:silver', 120, .01); link('lz:gold', 'fstore', 160, .006, 'flow', 10); link('ds:labels_30d', 'job:eval', 160, .004);
    link('etl', 'lake', 45, .08); link('lake', 'train', 45, .08); link('train', 'reg', 50, .08); link('etl', 'fstore', 110, .02, 'flow', S.etl ? 40 : 15); link('val', 'fstore', 60, .04);
    // security: layers in force, open findings
    const H = Agents.get('harden');
    if (H && S.sec) {
      const on = (tgt, id) => tgt === 'N' ? (fleet ? Object.keys(ix).filter(k => k.startsWith('z:')).forEach(z => link(id, z, 140, .004)) : S.nodes.forEach(n => link(id, 'n:' + n.id, 95, .008))) : link(id, tgt.startsWith('n:') && fleet ? 'svc' : tgt, 70, .03);
      for (const [k, L] of Object.entries(H.layers)) { const f = !!S.sec.layers[k]; add('l:' + k, L.name, 'sec', f ? 4.5 : 3.2, f ? 'ok' : 'off', [f ? 'security layer in force' : 'not applied yet', L.restart ? 'needs a rolling restart' : L.human ? 'needs a human' : 'hitless']); if (f) on(LM[k] || 'svc', 'l:' + k); link('ag:harden', 'l:' + k, f ? 75 : 55, f ? .02 : .05); }
      for (const f of H.findings) if (S.sec.known[f.id] === 'open') { add('f:' + f.id, f.title, 'sec', 4 + f.cvss / 2.5, f.cvss >= 7 ? 'bad' : 'warn', [`CVSS ${f.cvss}`, `found by ${f.target}`]); on(LM[f.id] || 'svc', 'f:' + f.id); link('ag:harden', 'f:' + f.id, 75, .02); }
    }
    // agent loops
    for (const a of Agents.mods) { const A = S.ag[a.id]; add('ag:' + a.id, a.short + ' loop', 'agents', 9, A.mode === 'off' ? 'off' : A.props.length ? 'warn' : 'ok', [`mode: ${A.mode}`, A.props.length ? `${A.props.length} proposal${A.props.length > 1 ? 's' : ''} waiting` : '', a.file]); }
    for (const a of Agents.mods) if (a.id !== 'orch') link('ag:orch', 'ag:' + a.id, 70, .05);
    link('ag:haproxy', 'haproxy', 110, .02); link('ag:cap', 'svc', 120, .015); link('ag:rel', 'reg', 120, .015); link('ag:rel', 'etl', 140, .01);
    // alert rules
    if (S.obs) for (const [id, r] of Object.entries(S.obs.rules)) {
      if (!r.on && !r.firing) continue;
      add('r:' + id, api.ruleName(id), 'obs', r.firing ? 5 : 3.2, r.firing ? (r.sev === 'crit' ? 'bad' : 'warn') : r.pend ? 'warn' : 'ok', [r.firing ? `firing (${r.sev})` : 'quiet', `threshold ${r.th}${r.for ? `, for ${r.for} min` : ''}`, r.origin !== 'base' ? `added by ${r.origin}` : '']);
      link('ag:obs', 'r:' + id, 70, .012);
      const t = RM[id] || 'svc'; if (t === 'N') (fleet ? Object.keys(ix).filter(k => k.startsWith('z:')) : S.nodes.map(n => 'n:' + n.id)).forEach(k => link('r:' + id, k, 160, .003)); else link('r:' + id, t, 140, .006);
    }
    // incidents, watches, lessons
    const A = S.orch && S.orch.arc;
    if (A) {
      const i = S.orch.inc;
      if (i) { add('i:open', `${i.id} (open)`, 'pm', 9, 'bad', [`${i.sev} ${i.dom} incident`, i.cmd ? `led by the ${Agents.get(i.cmd).short} loop` : 'led by the on-call']); link('ag:orch', 'i:open', 70, .04); for (const id of Object.keys(i.first)) link('i:open', 'r:' + id, 90, .015); }
      for (const r of A.reports.slice(0, 10)) { add('rep:' + r.id, `${r.id} ${r.title}`, 'pm', 6, 'ok', [`${r.sev} · ${r.dom}`, r.when || '']); link('ag:orch', 'rep:' + r.id, 90, .015); }
      for (const w of A.watches) { add('w:' + w.id, `${w.id} watch`, 'pm', 4.5, w.last != null && S.t - w.last < 10 ? 'warn' : 'ok', [w.name, `${w.hits} match${w.hits === 1 ? '' : 'es'}`]); link('rep:' + w.inc, 'w:' + w.id, 35, .08); for (const id of w.sig) link('w:' + w.id, 'r:' + id, 120, .004); }
      for (const l of A.lessons.filter(l => l.status !== 'rejected').slice(-14)) {
        add('les:' + l.id, `${l.id} ${l.text}`, 'pm', 3.8, l.status === 'proposed' ? 'warn' : 'ok', [`${l.type} · ${l.status}`, l.used ? `applied ${l.used}×` : '']);
        link('rep:' + l.src, 'les:' + l.id, 30, .1); link('les:' + l.id, 'ag:' + (l.agent || FILE[l.where] || 'pm'), 150, .003); link('ag:pm', 'les:' + l.id, 120, .004);
      }
    }
    // the Docker stack, when the page is served by it
    if (live) for (const s of live.servers || []) {
      add('x:' + s.name, s.name + ' (container)', 'live', 5, s.status === 'UP' ? (s.fault ? 'warn' : 'ok') : 'bad', [`HAProxy: ${s.status}${s.weight != null ? ', weight ' + s.weight : ''}`, `${s.rate || 0} req/s · p99 ${s.p99 || 0} ms`, s.fault ? `fault: ${s.fault}` : '']);
      link('haproxy', 'x:' + s.name, 120, .01, 'flow', s.rate || 0);
    }
    return { N, E, ix };
  }

  /* ---------- render: a perspective camera that orbits a target ----------
   * cam: target (x, y, z), yaw and pitch (radians), k (zoom). Drag the background to orbit
   * (Shift-drag or right-drag to pan), wheel or pinch to zoom, arrow keys rotate, drag a node to move it. */
  let cv, cx, box, root, tip, W = 0, H = 0, dpr = 1, cam = { x: 0, y: 0, z: 0, yaw: -.6, pitch: .3, k: .9 }, moved = false, hover = -1, focus = -1, depth = 2, q = '', labels = 'near', drag = null,
    belts3d = false, sprites = {}, stars = null, parts = [], last = 0, errRate = 0, hl = null, view = 'layers', spin = true, spinHold = 0, onSel = null;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) spin = false;
  // layers, top to bottom: edge traffic, serving and inference, training fleet, data lake, features and pipelines, security and alerting, control plane
  const TIER = { edge: 0, path: 1, gpu: 1, live: 1, train: 2, lake: 3, model: 4, sec: 5, obs: 5, agents: 6, pm: 6 };
  const TIERNAME = ['Edge traffic', 'Serving and inference', 'Training fleet', 'Data lake', 'Features and pipelines', 'Security and alerting', 'Control plane: agents and incidents'];
  // camera distance: grows with the graph so the near side is never blown up (perspective stays mild)
  let FOC = 1100;
  let SX = new Float32Array(0), SY = SX, SS = SX, SZ = SX, zmin = 0, zmax = 1, order = [];
  function send(msg) { if (worker) worker.postMessage(msg); else if (msg.t === 'topo') core.topo(msg); else if (msg.t === 'pin') core.pin(msg.i, msg.x, msg.y, msg.z); else if (msg.t === 'unpin') core.unpin(msg.i); else if (msg.t === 'view') core.view(msg.v); }
  function sprite(c) {
    if (sprites[c]) return sprites[c];
    const s = document.createElement('canvas'); s.width = s.height = 64; const g = s.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, c); r.addColorStop(.18, c + 'cc'); r.addColorStop(.45, c + '33'); r.addColorStop(1, c + '00');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); return sprites[c] = s;
  }
  function starfield() {
    stars = document.createElement('canvas'); stars.width = W * dpr; stars.height = H * dpr; const g = stars.getContext('2d');
    const bg = g.createRadialGradient(W * dpr * .5, H * dpr * .45, 0, W * dpr * .5, H * dpr * .5, Math.max(W, H) * dpr * .75);
    bg.addColorStop(0, '#0b1430'); bg.addColorStop(.5, '#050a1a'); bg.addColorStop(1, '#010309'); g.fillStyle = bg; g.fillRect(0, 0, stars.width, stars.height);
    // faint dust that never moves, under the star sphere
    for (let i = 0; i < W * H / 1800; i++) { g.fillStyle = `rgba(190,215,255,${Math.random() * .12})`; const r = Math.random() * dpr; g.fillRect(Math.random() * stars.width, Math.random() * stars.height, r, r); }
  }
  // ---------- deep space: a star sphere around the camera that turns with it, plus nebulae ----------
  // Stars sit at infinity, so only the camera's rotation moves them: spinning the graph feels like drifting through a cluster.
  let SKY = null, NEB = null;
  function makeSky() {
    SKY = []; const COL = ['#d7e6ff', '#ffffff', '#fff1d6', '#b4ccff', '#ffd9ec', '#c8fff6'];
    const pole = [Math.sin(.5), Math.cos(.5), 0]; // the galactic plane is tilted a little
    for (let i = 0; i < 5200; i++) {
      let u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u), x = s * Math.cos(th), y = u, z = s * Math.sin(th);
      if (i % 5 < 2) { const d = x * pole[0] + y * pole[1] + z * pole[2], k = d * (1 - .12); x -= pole[0] * k; y -= pole[1] * k; z -= pole[2] * k; const n = Math.hypot(x, y, z); x /= n; y /= n; z /= n; }
      const m = Math.random() ** 4; SKY.push([x, y, z, .35 + m * 1.9, Math.random() * 6.283, COL[i % COL.length], .25 + m * .75]);
    }
    const blob = (c1, c2) => { const S = 256, cv2 = document.createElement('canvas'); cv2.width = cv2.height = S; const g = cv2.getContext('2d'), gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
      gr.addColorStop(0, c1); gr.addColorStop(.45, c2); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, S, S); return cv2; };
    const P = [blob('rgba(140,90,255,.30)', 'rgba(70,40,160,.10)'), blob('rgba(60,220,255,.24)', 'rgba(20,90,160,.08)'), blob('rgba(255,90,170,.20)', 'rgba(120,30,90,.07)'), blob('rgba(255,170,90,.16)', 'rgba(120,60,30,.05)')];
    NEB = [];
    for (let i = 0; i < 14; i++) { const th = i / 14 * Math.PI * 2 + Math.random() * .4, x = Math.cos(th), z = Math.sin(th), y = (Math.random() - .5) * .25 - x * .4;
      const n = Math.hypot(x, y, z); NEB.push([x / n, y / n, z / n, .35 + Math.random() * .55, P[i % P.length]]); }
  }
  function drawSky(ts) {
    if (!SKY) makeSky();
    const cy = Math.cos(cam.yaw * .6), sy = Math.sin(cam.yaw * .6), cp = Math.cos(cam.pitch * .6 - .15), sp = Math.sin(cam.pitch * .6 - .15), F = Math.max(W, H) * .8, ox = W / 2, oy = H / 2, t = ts / 1000;
    const pr = (x, y, z) => { const x1 = cy * x - sy * z, z1 = sy * x + cy * z, y2 = cp * y - sp * z1, z2 = sp * y + cp * z1; return z2 > .08 ? [ox + x1 / z2 * F, oy + y2 / z2 * F, z2] : null; };
    cx.globalCompositeOperation = 'lighter';
    for (const [x, y, z, sc, img] of NEB) { const p = pr(x, y, z); if (!p) continue; const r = F * sc / p[2]; if (p[0] < -r || p[0] > W + r || p[1] < -r || p[1] > H + r) continue; cx.globalAlpha = .9; cx.drawImage(img, p[0] - r, p[1] - r, r * 2, r * 2); }
    // warp: when the camera swings or zooms fast, stars streak along the motion
    const wy = reduce ? 0 : WARP.y * .6, wk = reduce ? 0 : WARP.k, wi = Math.max(Math.abs(wy) / .02, Math.abs(wk) / .05), warp = wi > .3;
    if (warp) { const c2 = Math.cos(cam.yaw * .6 - wy * 9), s2 = Math.sin(cam.yaw * .6 - wy * 9), zs = Math.exp(-wk * 14);
      cx.lineWidth = 1; cx.lineCap = 'round';
      for (let j = 0; j < SKY.length; j += 2) { const [x, y, z, r, , c, a] = SKY[j], p = pr(x, y, z); if (!p || p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) continue;
        const x1 = c2 * x - s2 * z, z1 = s2 * x + c2 * z, y2 = cp * y - sp * z1, z2 = sp * y + cp * z1; if (z2 <= .08) continue;
        const qx = ox + (x1 / z2 * F) * zs, qy = oy + (y2 / z2 * F) * zs; cx.globalAlpha = Math.min(.8, a * .9 * Math.min(1, (wi - .3) * 1.6)); cx.strokeStyle = c; cx.beginPath(); cx.moveTo(qx, qy); cx.lineTo(p[0], p[1]); cx.stroke(); } }
    for (const [x, y, z, r, ph, c, a] of SKY) { const p = pr(x, y, z); if (!p || p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) continue;
      const tw = reduce ? 1 : .7 + .3 * Math.sin(t * (1.2 + ph % 1.7) + ph); cx.globalAlpha = a * tw; cx.fillStyle = c;
      if (r > 1.5) { cx.beginPath(); cx.arc(p[0], p[1], r * .8, 0, 7); cx.fill(); cx.globalAlpha = a * tw * .35; cx.fillRect(p[0] - r * 3, p[1] - .4, r * 6, .8); cx.fillRect(p[0] - .4, p[1] - r * 3, .8, r * 6); }
      else cx.fillRect(p[0] - r / 2, p[1] - r / 2, r, r); }
    cx.globalAlpha = 1; cx.globalCompositeOperation = 'source-over';
  }
  function resize() { const r = box.getBoundingClientRect(); W = r.width; H = r.height; dpr = Math.min(2, devicePixelRatio || 1); cv.width = W * dpr; cv.height = H * dpr; starfield(); }
  // world → camera space (rotate about the target by yaw, then pitch)
  function rot(x, y, z) {
    const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const x1 = cy * dx - sy * dz, z1 = sy * dx + cy * dz;
    return [x1, cp * dy - sp * z1, sp * dy + cp * z1];
  }
  function unrot(x1, y2, z2) {
    const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const dy = cp * y2 + sp * z2, z1 = -sp * y2 + cp * z2;
    return [cam.x + cy * x1 + sy * z1, cam.y + dy, cam.z - sy * x1 + cy * z1];
  }
  const persp = z => FOC / Math.max(FOC * .25, FOC + z);
  // insets: the parts of the canvas covered by floating panels, so the view centres in what is left
  let IL = 0, IR = 0, IT = 0, IB = 0, inset = 0; const CXs = () => (IL + W - IR) / 2, CYs = () => (IT + H - IB) / 2;
  function toS(x, y, z) { const [a, b, c] = rot(x, y, z), f = persp(c) * cam.k; return [CXs() + a * f, CYs() + b * f, f, c]; }
  // a screen point at a given camera depth → world
  function toW(sx, sy, c) { const f = persp(c) * cam.k; return unrot((sx - CXs()) / f, (sy - CYs()) / f, c); }
  function project() {
    const n = G.N.length; if (SX.length !== n) { SX = new Float32Array(n); SY = new Float32Array(n); SS = new Float32Array(n); SZ = new Float32Array(n); }
    zmin = 1e9; zmax = -1e9;
    const cxs = CXs(); for (let i = 0; i < n; i++) { const [a, b, f, c] = toS(X[i], Y[i], Z[i] || 0); SX[i] = a; SY[i] = b; SS[i] = f; SZ[i] = c; if (c < zmin) zmin = c; if (c > zmax) zmax = c; }
    order = [...Array(n).keys()].sort((a, b) => SZ[b] - SZ[a]); // far first
  }
  const fogOf = i => view === '2d' || zmax - zmin < 1 ? 1 : 1 - .62 * (SZ[i] - zmin) / (zmax - zmin);
  function pick(sx, sy) { for (let j = LH.length - 1; j >= 0; j--) { const r = LH[j]; if (sx >= r[0] && sx <= r[0] + r[2] && sy >= r[1] && sy <= r[1] + r[3]) return r[4]; } let b = -1, bz = 1e9; for (let i = 0; i < G.N.length; i++) { const d = Math.hypot(SX[i] - sx, SY[i] - sy); if (d < G.N[i].r * SS[i] + 6 && SZ[i] < bz) { bz = SZ[i]; b = i; } } return b; }
  let adj = [], hc = { k: '', v: null };
  function hood(i, d) {
    const key = i + ':' + d + ':' + sig.length; if (hc.k === key) return hc.v;
    const s = new Map([[i, 0]]); let f = [i];
    for (let k = 1; k <= d; k++) { const nx = []; for (const a of f) for (const b of adj[a] || []) if (!s.has(b)) { s.set(b, k); nx.push(b); } f = nx; }
    hc = { k: key, v: s }; return s;
  }
  function match(n) {
    if (!q) return true;
    return q.split(/\s+/).every(t => { const [k, v] = t.includes(':') ? t.split(':') : [null, t]; if (!v) return true;
      if (k === 'cluster') return n.cl.startsWith(v) || CL[n.cl].name.toLowerCase().includes(v);
      if (k === 'status') return n.st === v || (v === 'bad' && n.st === 'bad');
      if (k === 'type') return n.id.split(':')[0].startsWith(v) || ({ pod: 'p', node: 'n', gpu: 'g', rule: 'r', layer: 'l', finding: 'f', agent: 'ag', lesson: 'les', report: 'rep', watch: 'w', version: 'v', rack: 'rk', zone: 'z' }[v] === n.id.split(':')[0]);
      return (n.label + ' ' + n.info.join(' ')).toLowerCase().includes(t); });
  }
  function fit(lerp) {
    if (!G.N.length || !W) return;
    // centre on the middle of the bounding box (not the mean, which the big fleet floor would drag), then size to the open area
    const n = G.N.length; let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) { const z = Z[i] || 0; if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i]; if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, mz = (z0 + z1) / 2;
    const rad = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2; WR = Math.max(x1 - x0, z1 - z0) / 2 + 40; FOC += (Math.max(1100, rad * 2.6) - FOC) * (lerp ? .06 : 1);
    // measured after perspective, so near nodes (drawn larger and further out) still fit
    let rx = 1, ry = 1; for (let i = 0; i < n; i++) { const [a, b, c] = rot(X[i] - mx + cam.x, Y[i] - my + cam.y, (Z[i] || 0) - mz + cam.z), f = persp(c); rx = Math.max(rx, Math.abs(a * f)); ry = Math.max(ry, Math.abs(b * f)); }
    const k = Math.min(2.2, Math.max(.06, Math.min((W - IL - IR) / (2 * rx + 140), (H - IT - IB) / (2 * ry + 150)) * .86)), t = lerp ? .06 : 1;
    cam.x += (mx - cam.x) * t; cam.y += (my - cam.y) * t; cam.z += (mz - cam.z) * t; cam.k += (k - cam.k) * t;
  }
  const flyTo = i => { focus = i; moved = 'fly'; };

  function draw(ts) {
    requestAnimationFrame(draw);
    if (belts3d) return;
    if (!W || !G.N.length || X.length !== G.N.length) return;
    const dt = Math.min(.05, (ts - last) / 1000 || 0); last = ts;
    if (!worker) { core.step(); ({ X, Y, Z } = core.get()); }
    if (spin && view !== '2d' && !drag && hover < 0 && ts > spinHold) cam.yaw += dt * .09 * Math.min(1, (ts - spinHold) / 1500);
    if (!moved && focus < 0) fit(true);
    if (focus >= 0 && moved === 'fly') { cam.x += (X[focus] - cam.x) * .08; cam.y += (Y[focus] - cam.y) * .08; cam.z += ((Z[focus] || 0) - cam.z) * .08; cam.k += (Math.max(cam.k, 1.4) - cam.k) * .06; }
    project();
    const sel = focus >= 0 ? hood(focus, depth) : hover >= 0 ? hood(hover, 1) : null;
    hl = sel; const sq = q ? G.N.map(match) : null;
    const vis = i => sel ? sel.has(i) : sq ? sq[i] : true;
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.globalCompositeOperation = 'source-over'; cx.globalAlpha = 1;
    motion(); cx.drawImage(stars, 0, 0, W, H); drawSky(ts);
    // cluster halos (world centroids, projected)
    const cs = {}; G.N.forEach((n, i) => { const c = cs[n.cl] = cs[n.cl] || { x: 0, y: 0, z: 0, n: 0, r: 0 }; c.x += X[i]; c.y += Y[i]; c.z += Z[i] || 0; c.n++; });
    for (const [k, c] of Object.entries(cs)) { c.x /= c.n; c.y /= c.n; c.z /= c.n; G.N.forEach((n, i) => { if (n.cl === k) c.r += Math.hypot(X[i] - c.x, Y[i] - c.y, (Z[i] || 0) - c.z) / c.n; }); const [sx, sy, f] = toS(c.x, c.y, c.z); c.sx = sx; c.sy = sy; c.f = f; }
    cx.globalCompositeOperation = 'lighter';
    for (const [k, c] of Object.entries(cs)) { const r = (c.r * 2 + 40) * c.f, g = cx.createRadialGradient(c.sx, c.sy, 0, c.sx, c.sy, Math.max(1, r)); g.addColorStop(0, CL[k].c + '14'); g.addColorStop(1, CL[k].c + '00'); cx.fillStyle = g; cx.beginPath(); cx.arc(c.sx, c.sy, Math.max(1, r), 0, 7); cx.fill(); }
    // floors in layer view: one ring per tier, labelled at its left edge
    const floors = [];
    if (view === 'layers') {
      const T = {}; for (const [k, c] of Object.entries(cs)) { const t = TIER[k]; if (t == null) continue; const f = T[t] = T[t] || { x: 0, y: 0, z: 0, n: 0, r: 0, k }; f.x += c.x * c.n; f.y += c.y * c.n; f.z += c.z * c.n; f.n += c.n; }
      for (const f of Object.values(T)) { f.x /= f.n; f.y /= f.n; f.z /= f.n; }
      G.N.forEach((n, i) => { const f = T[TIER[n.cl]]; if (f) f.r = Math.max(f.r, Math.hypot(X[i] - f.x, (Z[i] || 0) - f.z)); });
      cx.globalCompositeOperation = 'source-over';
      for (const [t, f] of Object.entries(T)) {
        const R0 = Math.max(120, f.r + 30), col = CL[f.k].c; let lx = 1e9, lp = null;
        cx.beginPath(); for (let a = 0; a <= 72; a++) { const th = a / 72 * Math.PI * 2, [sx, sy] = toS(f.x + Math.cos(th) * R0, f.y, f.z + Math.sin(th) * R0); a ? cx.lineTo(sx, sy) : cx.moveTo(sx, sy); if (sx < lx) { lx = sx; lp = [sx, sy]; } }
        cx.globalAlpha = .05; cx.fillStyle = col; cx.fill(); cx.globalAlpha = .3; cx.strokeStyle = col; cx.lineWidth = 1; cx.stroke();
        // orbital ticks, turning slowly, every tenth one long
        const rot0 = reduce ? 0 : ts / 1000 * .05 * (+t % 2 ? 1 : -1); cx.globalAlpha = .28; cx.beginPath();
        for (let a = 0; a < 60; a++) { const th = a / 60 * Math.PI * 2 + rot0, o = a % 10 ? 1.03 : 1.07, [x1, y1] = toS(f.x + Math.cos(th) * R0, f.y, f.z + Math.sin(th) * R0), [x2, y2] = toS(f.x + Math.cos(th) * R0 * o, f.y, f.z + Math.sin(th) * R0 * o); cx.moveTo(x1, y1); cx.lineTo(x2, y2); }
        cx.stroke();
        floors.push({ t: +t, lp, col, n: f.n, one: Object.keys(cs).filter(k => TIER[k] == t).length === 1 });
      }
    }
    // edges
    cx.globalCompositeOperation = 'source-over'; cx.lineCap = 'round';
    const lw = Math.sqrt(cam.k);
    for (const e of G.E) {
      const on = vis(e.a) && vis(e.b), fl = e.k === 'flow' && e.w > 0, fog = Math.min(fogOf(e.a), fogOf(e.b));
      cx.strokeStyle = fl ? CL[G.N[e.a].cl === 'path' || G.N[e.a].cl === 'edge' ? 'path' : G.N[e.b].cl].c : '#fff';
      cx.globalAlpha = (on ? (fl ? .32 : sel || sq ? .35 : .09) : .025) * fog; cx.lineWidth = (fl ? Math.min(3.2, .6 + Math.sqrt(e.w) / 10) : .7) * lw * (SS[e.a] + SS[e.b]) / (2 * cam.k);
      cx.globalCompositeOperation = fl ? 'lighter' : 'source-over'; cx.beginPath(); cx.moveTo(SX[e.a], SY[e.a]); cx.lineTo(SX[e.b], SY[e.b]); cx.stroke();
    }
    cx.globalCompositeOperation = 'source-over';
    // request particles
    cx.globalCompositeOperation = 'lighter';
    if (!reduce) {
      for (const e of G.E) if (e.k === 'flow' && e.w > 0 && Math.random() < e.w * .014 * dt * (window.__simSpeed || 1)) parts.push({ e, t: 0, bad: Math.random() < Math.min(1, errRate * 6) });
      if (parts.length > 900) parts.splice(0, parts.length - 900);
      parts = parts.filter(p => (p.t += dt / 1.25) < 1 && p.e.a < SX.length && p.e.b < SX.length);
      for (const p of parts) { const { a, b } = p.e, x = SX[a] + (SX[b] - SX[a]) * p.t, y = SY[a] + (SY[b] - SY[a]) * p.t, s = (p.bad ? 16 : 11) * lw * (SS[a] + SS[b]) / (2 * cam.k);
        cx.globalAlpha = (vis(a) && vis(b) ? .95 : .1) * Math.sin(p.t * Math.PI) * fogOf(a); cx.drawImage(sprite(p.bad ? BAD : '#fff3d6'), x - s / 2, y - s / 2, s, s); }
    }
    // nodes, far to near: glow, sphere, status ring
    const pulse = reduce ? .5 : .5 + .5 * Math.sin(ts / 260);
    for (const i of order) {
      const n = G.N[i], on = vis(i), c = n.st === 'bad' ? BAD : CL[n.cl].c, r = n.r * SS[i], g = r * (n.st === 'bad' ? 7 + 3 * pulse : n.st === 'off' ? 2.6 : 5.2), fog = fogOf(i), x = SX[i], y = SY[i];
      if (x < -60 || x > W + 60 || y < -60 || y > H + 60) continue;
      cx.globalCompositeOperation = 'lighter'; cx.globalAlpha = (on ? (n.st === 'off' ? .22 : .9) : .06) * fog; cx.drawImage(sprite(c), x - g / 2, y - g / 2, g, g);
      cx.globalCompositeOperation = 'source-over'; cx.globalAlpha = (on ? (n.st === 'off' ? .45 : 1) : .12) * (.35 + .65 * fog);
      if (r > 2.2) { const gr = cx.createRadialGradient(x - r * .35, y - r * .35, r * .1, x, y, r); gr.addColorStop(0, '#fff'); gr.addColorStop(.35, n.st === 'off' ? '#7a6a64' : c); gr.addColorStop(1, n.st === 'off' ? '#2a201d' : shade(c)); cx.fillStyle = gr; }
      else cx.fillStyle = n.st === 'off' ? '#5a4a44' : c;
      cx.beginPath(); cx.arc(x, y, Math.max(.6, r), 0, 7); cx.fill();
      if (on && r > 4.5 && n.st !== 'off') { cx.globalCompositeOperation = 'lighter'; const L = r * 5.5, a2 = .32 * fog; cx.globalAlpha = a2; cx.fillStyle = c; cx.fillRect(x - L, y - .5, L * 2, 1); cx.fillRect(x - .5, y - L, 1, L * 2); cx.globalAlpha = a2 * .45; cx.save(); cx.translate(x, y); cx.rotate(Math.PI / 4); cx.fillRect(-L * .55, -.4, L * 1.1, .8); cx.fillRect(-.4, -L * .55, .8, L * 1.1); cx.restore(); cx.globalAlpha = .85 * fog; cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(x, y, r * .28, 0, 7); cx.fill(); cx.globalCompositeOperation = 'source-over'; }
      if (on && (n.st === 'bad' || n.st === 'warn')) { cx.strokeStyle = n.st === 'bad' ? BAD : WARN; cx.globalAlpha = (n.st === 'bad' ? .4 + .6 * (1 - pulse) : .7) * fog; cx.lineWidth = 1.4; cx.beginPath(); cx.arc(x, y, r + (3 + (n.st === 'bad' ? 5 * pulse : 1.5)) * SS[i] / cam.k * .8 + 1, 0, 7); cx.stroke(); }
      if (i === focus || i === hover) { cx.strokeStyle = '#fff'; cx.globalAlpha = 1; cx.lineWidth = 1.8; cx.beginPath(); cx.arc(x, y, r + 5, 0, 7); cx.stroke(); }
    }
    // labels: chosen nearest first (a near label wins a collision with a far one), then simulated as small bodies
    cx.globalCompositeOperation = 'source-over'; cx.textBaseline = 'middle';
    const want = [];
    const solo = new Set(floors.filter(f => f.one).map(f => f.t));
    for (const [k, c] of Object.entries(cs)) { const ly = view === 'layers' ? c.sy - 16 : c.sy - (c.r * 1.5 + 14) * c.f; c.lab = [-999, -999];
      if (view === 'layers' && solo.has(TIER[k])) continue; // the floor label names it
      if ((sel || q) && (c.sx < LL || c.sx > W - IR || ly < IT + 8 || ly > H - IB - 30)) continue;
      const lx = Math.max(LL + 80, Math.min(W - IR - 80, c.sx)), ly2 = Math.max(IT + 14, Math.min(H - IB - 30, ly)); c.lab = [lx, ly2];
      want.push({ key: 'c' + k, ax: c.sx, ay: c.sy, rx: lx, ry: ly2, text: `${CL[k].name} · ${c.n}`, font: '600 13px "Chakra Petch","Instrument Sans",system-ui,sans-serif', fs: 13, align: 'center', color: CL[k].c, a: sel || sq ? .35 : .92, k: .08 }); }
    for (const f of floors) { if (!f.lp) continue; cx.font = '600 12.5px "Chakra Petch","Sofia Sans Condensed",system-ui,sans-serif';
      const tx = TIERNAME[f.t].toUpperCase() + (f.one ? ` · ${f.n.toLocaleString('en-US')}` : ''), x = Math.max(LL + 8 + cx.measureText(tx).width + tx.length, f.lp[0] - 10), y = f.lp[1]; if (y < IT + 10 || y > H - IB - 8 || f.lp[0] > W - IR) continue;
      want.push({ key: 'f' + f.t, ax: x, ay: y, rx: x, ry: y, text: tx, font: '600 12.5px "Chakra Petch","Sofia Sans Condensed",system-ui,sans-serif', fs: 13, align: 'right', color: f.col, a: sel || sq ? .4 : .95, k: .22, track: 1 }); }
    const taken = Object.values(cs).map(c => [c.lab[0] - 70, c.lab[1] - 10, 140, 20]);
    const near = zmin + (zmax - zmin) * (view === '2d' ? 1 : .42);
    let shown = 0; const cap = labels === 'all' ? 400 : sel ? 60 : 28;
    const L = [...order].reverse().sort((a, b) => (G.N[b].st === 'bad') - (G.N[a].st === 'bad') || (SZ[a] - SZ[b]) * .002 - (G.N[a].r - G.N[b].r));
    for (const i of L) {
      const n = G.N[i];
      const base = labels === 'all' ? true : labels === 'near' ? SZ[i] <= near && (n.r * SS[i] >= 5.5 || (n.r >= 5 && SS[i] > 1.1)) : false;
      if (shown >= cap && i !== focus && i !== hover) continue;
      const show = i === focus || i === hover || (sel && sel.has(i) && (sel.get(i) <= 1 || n.r >= 6)) || (sq && sq[i] && q) || (!sel && !q && (base || (labels !== 'off' && n.st === 'bad' && n.r >= 3 && (labels === 'all' || SZ[i] <= near) && n.r * SS[i] >= 3.2)));
      if (!show) continue; const sx = SX[i], sy = SY[i]; if (sx < -50 || sx > W + 10 || sy < -10 || sy > H + 10) continue;
      const fs = view === '2d' ? 12 : Math.round(Math.max(10, Math.min(14, 11 * SS[i] / cam.k + 1))), font = `600 ${fs}px "Instrument Sans",system-ui,sans-serif`;
      cx.font = font;
      const t = n.label.length > 42 ? n.label.slice(0, 40) + '…' : n.label, ox = n.r * SS[i] + 7, w = cx.measureText(t).width, rc = [sx + ox - 4, sy - fs * .75, w + 8, fs * 1.5];
      // a little overlap is fine now: the bodies push apart; a lot means the label would only be shoved far from its node
      if (i !== focus && i !== hover && taken.some(r => { const ox2 = Math.min(rc[0] + rc[2], r[0] + r[2]) - Math.max(rc[0], r[0]), oy2 = Math.min(rc[1] + rc[3], r[1] + r[3]) - Math.max(rc[1], r[1]); return ox2 > 0 && oy2 > 0 && ox2 * oy2 > rc[2] * rc[3] * .35; })) continue;
      taken.push(rc); shown++;
      const fog = i === focus || i === hover ? 1 : .45 + .55 * fogOf(i);
      want.push({ key: 'n' + n.id, i, ax: sx, ay: sy, rx: sx + ox, ry: sy, text: t, font, fs, align: 'left', color: n.st === 'bad' ? '#ffb3ad' : '#e6f3ff', a: fog, k: .15, box: true, line: true });
    }
    if (hover >= 0 && hover !== focus) reticle(hover, ts, false); if (focus >= 0) reticle(focus, ts, true);
    ripples(ts);
    floatLabels(want, ts);
    instruments();
    radar(ts);
    cx.globalAlpha = 1;
  }
  // ---------- flight-deck effects: reticles, ripples, warp streaks, instruments ----------
  const RIP = []; let PY = 0, PK = 1, WARP = { y: 0, k: 0 };
  const HF = '"Chakra Petch","Instrument Sans",system-ui,sans-serif';
  function ripple(x, y, col) { if (!reduce) RIP.push({ x, y, t0: performance.now(), col: col || '#6cf0ff' }); if (RIP.length > 8) RIP.shift(); }
  function motion() { // camera angular and zoom speed this frame, smoothed; drives the warp streaks
    const dy = cam.yaw - PY, dk = moved ? Math.log(cam.k / (PK || cam.k)) : 0; PY = cam.yaw; PK = cam.k;
    WARP.y = WARP.y * .7 + dy * .3; WARP.k = WARP.k * .7 + dk * .3;
  }
  function reticle(i, ts, lock) {
    const x = SX[i], y = SY[i]; if (!(x > -50 && x < W + 50 && y > -50 && y < H + 50)) return;
    const n = G.N[i], r = n.r * SS[i] + (lock ? 14 : 9), t = ts / 1000, col = n.st === 'bad' ? '#ff6b7a' : n.st === 'warn' ? '#ffc65c' : '#6cf0ff';
    cx.save(); cx.globalCompositeOperation = 'lighter'; cx.strokeStyle = col; cx.fillStyle = col; cx.shadowColor = col; cx.shadowBlur = 8;
    // four rotating brackets
    const a0 = (reduce ? 0 : t * (lock ? .9 : 1.6)) % (Math.PI * 2); cx.lineWidth = 1.6; cx.globalAlpha = lock ? .95 : .8;
    for (let q = 0; q < 4; q++) { const a = a0 + q * Math.PI / 2; cx.beginPath(); cx.arc(x, y, r, a - .38, a + .38); cx.stroke(); }
    if (lock) {
      // a counter-rotating dashed ring, tick marks, a breathing scan and a readout
      cx.globalAlpha = .55; cx.lineWidth = 1; cx.setLineDash([3, 5]); cx.lineDashOffset = reduce ? 0 : -t * 22; cx.beginPath(); cx.arc(x, y, r + 7, 0, 7); cx.stroke(); cx.setLineDash([]);
      cx.globalAlpha = .9; for (let q = 0; q < 4; q++) { const a = q * Math.PI / 2 + Math.PI / 4; cx.beginPath(); cx.moveTo(x + Math.cos(a) * (r + 11), y + Math.sin(a) * (r + 11)); cx.lineTo(x + Math.cos(a) * (r + 17), y + Math.sin(a) * (r + 17)); cx.stroke(); }
      if (!reduce) { const p = (t * .6) % 1; cx.globalAlpha = .5 * (1 - p); cx.lineWidth = 1.2; cx.beginPath(); cx.arc(x, y, r + p * 46, 0, 7); cx.stroke(); }
      cx.shadowBlur = 0; cx.globalAlpha = .95; cx.font = `600 10.5px ${HF}`; cx.textAlign = 'left'; cx.textBaseline = 'alphabetic';
      if ('letterSpacing' in cx) cx.letterSpacing = '1.5px';
      const lx = x + r + 22, ly = y - r - 10; cx.beginPath(); cx.moveTo(x + (r + 17) * .7071, y - (r + 17) * .7071); cx.lineTo(lx - 4, ly + 4); cx.lineTo(lx + 110, ly + 4); cx.globalAlpha = .55; cx.lineWidth = 1; cx.stroke();
      cx.globalAlpha = .95; cx.fillText(`LOCK · ${n.st === 'bad' ? 'FAULT' : n.st === 'warn' ? 'CAUTION' : n.st === 'off' ? 'IDLE' : 'NOMINAL'}`, lx, ly);
      cx.globalAlpha = .6; cx.fillText((CL[n.cl] ? CL[n.cl].name : n.cl).toUpperCase(), lx, ly + 16);
      if ('letterSpacing' in cx) cx.letterSpacing = '0px';
    }
    cx.restore();
  }
  function ripples(ts) {
    for (let j = RIP.length - 1; j >= 0; j--) { const R = RIP[j], p = (ts - R.t0) / 900; if (p >= 1) { RIP.splice(j, 1); continue; }
      cx.save(); cx.globalCompositeOperation = 'lighter'; cx.strokeStyle = R.col; cx.shadowColor = R.col; cx.shadowBlur = 10;
      for (const [d, w] of [[0, 1.8], [.18, 1]]) { const q = Math.max(0, p - d); if (!q) continue; cx.globalAlpha = (1 - q) ** 2 * .8; cx.lineWidth = w; cx.beginPath(); cx.arc(R.x, R.y, 6 + q * 90, 0, 7); cx.stroke(); }
      cx.restore(); }
  }
  // instruments: a heading tape along the bottom of the graph, with pitch, zoom and target readouts
  // the free width between the sidebar and the inspector (if the inspector reaches down to the instruments); the tape and scope sit centred in it
  const deckRight = () => W - (RB > H - IB - 200 ? RR : 0), deckX = () => { const l = LL, r = deckRight(); return (l + r) / 2 - (r - l > 640 ? 60 : 0); };
  function instruments() {
    if (view === '2d' || W < 700) return;
    const y = H - IB - 46, half = 150, cxm = deckX(), deg = ((cam.yaw * 180 / Math.PI) % 360 + 360) % 360;
    cx.save(); cx.globalCompositeOperation = 'source-over'; cx.font = `600 10px ${HF}`; cx.textAlign = 'center'; cx.textBaseline = 'alphabetic';
    if ('letterSpacing' in cx) cx.letterSpacing = '1px';
    const g = cx.createLinearGradient(cxm - half, 0, cxm + half, 0); g.addColorStop(0, 'rgba(108,240,255,0)'); g.addColorStop(.5, 'rgba(108,240,255,.9)'); g.addColorStop(1, 'rgba(108,240,255,0)');
    cx.strokeStyle = g; cx.fillStyle = g; cx.lineWidth = 1;
    cx.beginPath(); cx.moveTo(cxm - half, y); cx.lineTo(cxm + half, y); cx.globalAlpha = .5; cx.stroke(); cx.globalAlpha = 1;
    for (let d = Math.ceil((deg - 60) / 5) * 5; d <= deg + 60; d += 5) { const px = cxm + (d - deg) / 60 * half, big = d % 30 === 0;
      cx.beginPath(); cx.moveTo(px, y); cx.lineTo(px, y - (big ? 8 : d % 10 === 0 ? 5 : 3)); cx.stroke();
      if (big) { const v = ((d % 360) + 360) % 360; cx.fillText(v === 0 ? 'N' : v === 90 ? 'E' : v === 180 ? 'S' : v === 270 ? 'W' : String(v).padStart(3, '0'), px, y - 12); } }
    cx.fillStyle = '#6cf0ff'; cx.shadowColor = '#6cf0ff'; cx.shadowBlur = 8; cx.beginPath(); cx.moveTo(cxm, y + 2); cx.lineTo(cxm - 5, y + 9); cx.lineTo(cxm + 5, y + 9); cx.closePath(); cx.fill(); cx.shadowBlur = 0;
    cx.font = `600 10.5px ${HF}`; cx.fillStyle = 'rgba(200,236,255,.85)';
    cx.textAlign = 'right'; cx.fillText(`HDG ${String(Math.round(deg)).padStart(3, '0')}°`, cxm - half - 14, y + 4);
    cx.textAlign = 'center'; cx.fillStyle = 'rgba(160,200,230,.65)'; cx.fillText(`PITCH ${cam.pitch >= 0 ? '+' : '−'}${Math.abs(Math.round(cam.pitch * 180 / Math.PI))}°  ·  ZOOM ${cam.k.toFixed(2)}×  ·  ${G.N.length.toLocaleString('en-US')} CONTACTS`, cxm, y + 22);
    if ('letterSpacing' in cx) cx.letterSpacing = '0px';
    cx.restore();
  }
  // ---------- radar: a top-down scope of the whole system around the camera target ----------
  let WR = 800, RR = 0, RB = 0, RAD = null; // world radius on the scope; inspector width; last scope geometry for hit tests
  function radar(ts) {
    if (W < 700 || !G.N.length) { RAD = null; return; }
    const R = 60, oy = H - IB - R - 26, ox = Math.min(deckRight() - R - 24, deckX() + 150 + R + 40), t = ts / 1000, cy = Math.cos(-cam.yaw), sy = Math.sin(-cam.yaw), sc = R / (WR * 1.05);
    RAD = { ox, oy, R, sc, cy, sy };
    cx.save();
    // glass disc, rings, crosshair
    const bg = cx.createRadialGradient(ox, oy, 0, ox, oy, R); bg.addColorStop(0, 'rgba(10,40,64,.55)'); bg.addColorStop(1, 'rgba(3,10,24,.7)');
    cx.globalCompositeOperation = 'source-over'; cx.fillStyle = bg; cx.beginPath(); cx.arc(ox, oy, R, 0, 7); cx.fill();
    cx.strokeStyle = 'rgba(108,240,255,.55)'; cx.lineWidth = 1; cx.shadowColor = '#6cf0ff'; cx.shadowBlur = 8; cx.beginPath(); cx.arc(ox, oy, R, 0, 7); cx.stroke(); cx.shadowBlur = 0;
    cx.strokeStyle = 'rgba(108,240,255,.16)'; for (const f of [.33, .66]) { cx.beginPath(); cx.arc(ox, oy, R * f, 0, 7); cx.stroke(); }
    cx.beginPath(); cx.moveTo(ox - R, oy); cx.lineTo(ox + R, oy); cx.moveTo(ox, oy - R); cx.lineTo(ox, oy + R); cx.stroke();
    // what the camera is looking at: a wedge pointing up the scope
    cx.fillStyle = 'rgba(108,240,255,.07)'; cx.beginPath(); cx.moveTo(ox, oy); cx.arc(ox, oy, R, -Math.PI / 2 - .5, -Math.PI / 2 + .5); cx.closePath(); cx.fill();
    // the sweep and its fading trail
    if (!reduce && cx.createConicGradient) { const a = t * 1.3 % (Math.PI * 2), cg = cx.createConicGradient(a - Math.PI / 2 * 0, ox, oy);
      cg.addColorStop(0, 'rgba(108,240,255,.0)'); cg.addColorStop(.86, 'rgba(108,240,255,.0)'); cg.addColorStop(.995, 'rgba(108,240,255,.35)'); cg.addColorStop(1, 'rgba(108,240,255,0)');
      cx.fillStyle = cg; cx.beginPath(); cx.arc(ox, oy, R, 0, 7); cx.fill(); }
    // blips: everything faint, faults bright, the locked target ringed
    cx.beginPath(); cx.arc(ox, oy, R - 1, 0, 7); cx.clip();
    cx.globalCompositeOperation = 'lighter';
    const n = G.N.length, step = n > 1500 ? 2 : 1;
    for (let i = 0; i < n; i += step) { const nd = G.N[i]; if (nd.st === 'bad') continue; const dx = X[i] - cam.x, dz = (Z[i] || 0) - cam.z, px = ox + (cy * dx - sy * dz) * sc, py = oy - (sy * dx + cy * dz) * sc;
      cx.globalAlpha = .35; cx.fillStyle = CL[nd.cl].c; cx.fillRect(px - .6, py - .6, 1.2, 1.2); }
    for (let i = 0; i < n; i++) { const nd = G.N[i]; if (nd.st !== 'bad' && i !== focus) continue; const dx = X[i] - cam.x, dz = (Z[i] || 0) - cam.z, px = ox + (cy * dx - sy * dz) * sc, py = oy - (sy * dx + cy * dz) * sc;
      if (i === focus) { cx.globalAlpha = 1; cx.strokeStyle = '#6cf0ff'; cx.lineWidth = 1.2; cx.beginPath(); cx.arc(px, py, 4, 0, 7); cx.stroke(); }
      else { cx.globalAlpha = .6 + .4 * Math.sin(t * 5 + i); cx.fillStyle = '#ff6b7a'; cx.beginPath(); cx.arc(px, py, 1.8, 0, 7); cx.fill(); } }
    cx.restore();
    // caption and heading marks
    cx.save(); cx.font = `600 9.5px ${HF}`; cx.fillStyle = 'rgba(160,220,255,.8)'; cx.textAlign = 'center'; if ('letterSpacing' in cx) cx.letterSpacing = '1.5px';
    const bad = G.N.reduce((a, nd) => a + (nd.st === 'bad'), 0);
    cx.fillText(bad ? `SCOPE · ${bad} FAULT${bad > 1 ? 'S' : ''}` : 'SCOPE · CLEAR', ox, oy + R + 14);
    for (const [lab, a] of [['N', 0], ['E', Math.PI / 2], ['S', Math.PI], ['W', -Math.PI / 2]]) { const aa = a - cam.yaw - Math.PI / 2; cx.fillStyle = lab === 'N' ? '#6cf0ff' : 'rgba(160,220,255,.55)'; cx.fillText(lab, ox + Math.cos(aa) * (R + 9), oy + Math.sin(aa) * (R + 9) + 3); }
    if ('letterSpacing' in cx) cx.letterSpacing = '0px'; cx.restore();
  }
  // a click on the scope selects the nearest node there
  function radarHit(sx, sy) {
    if (!RAD) return false; const { ox, oy, R, sc, cy, sy: s } = RAD, dx = sx - ox, dy = sy - oy; if (dx * dx + dy * dy > R * R) return false;
    const u = dx / sc, v = -dy / sc, wx = cam.x + cy * u + s * v, wz = cam.z - s * u + cy * v; let best = -1, bd = 1e18;
    for (let i = 0; i < G.N.length; i++) { const d = (X[i] - wx) ** 2 + ((Z[i] || 0) - wz) ** 2 - (G.N[i].st === 'bad' ? 4e3 : 0); if (d < bd) { bd = d; best = i; } }
    if (best >= 0) { ripple(sx, sy); setFocus(best); }
    return true;
  }
  // ---------- floating labels ----------
  // Each label is a body: a spring pulls it to its place beside its node, it drifts a little so it never looks pinned,
  // overlapping labels push each other apart, and a moving cursor blows them aside (a resting cursor doesn't, so you
  // can hover and click one). When a label is pushed off its spot, a thin leader line ties it back to its node.
  const LB = new Map(); let LH = [];
  const M = { x: -1e4, y: -1e4, vx: 0, vy: 0, on: false, t: 0 };
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) % 6283 / 1000; };
  function floatLabels(want, ts) {
    const seen = new Set();
    for (const w of want) { let b = LB.get(w.key);
      if (!b) { b = { x: w.rx, y: w.ry, vx: 0, vy: 0, o: 0, s: 1, ph: hash(w.key) }; LB.set(w.key, b); }
      if (b.text !== w.text || b.font !== w.font) { cx.font = w.font; if ('letterSpacing' in cx) cx.letterSpacing = w.track ? '1px' : '0px'; b.w = cx.measureText(w.text).width; b.text = w.text; b.font = w.font; }
      b.d = w; seen.add(w.key); }
    const bodies = [];
    for (const [key, b] of LB) { const on = seen.has(key); b.o += ((on ? 1 : 0) - b.o) * (reduce ? 1 : on ? .14 : .24); if (!on && b.o < .03) { LB.delete(key); continue; } bodies.push(b); }
    const rect = b => { const d = b.d, w = (b.w + (d.box ? 8 : 0)) * b.s, h = d.fs * 1.5 * b.s, x = d.align === 'center' ? b.x - w / 2 : d.align === 'right' ? b.x - w : b.x - (d.box ? 4 * b.s : 0); return [x, b.y - h / 2, w, h]; };
    M.vx *= .86; M.vy *= .86;
    if (reduce) for (const b of bodies) { b.x = b.d.rx; b.y = b.d.ry; }
    else {
      const t = ts / 1000, sp = Math.hypot(M.vx, M.vy), R = 110;
      for (const b of bodies) { const d = b.d;
        // a slow two-frequency drift, so each label bobs on its own
        const hx = d.rx + Math.sin(t * .45 + b.ph) * 2.6 + Math.sin(t * 1.1 + b.ph * 2.1) * .8, hy = d.ry + Math.cos(t * .55 + b.ph * 1.3) * 2.2 + Math.sin(t * 1.3 + b.ph * .7) * .6;
        b.vx += (hx - b.x) * d.k; b.vy += (hy - b.y) * d.k;
        // the cursor: labels lean away as it comes near (unless it's on the label, so you can click it), and a moving cursor shoves harder
        if (M.on) { const [x0, y0, w, h] = rect(b), inside = M.x >= x0 - 4 && M.x <= x0 + w + 4 && M.y >= y0 - 4 && M.y <= y0 + h + 4;
          const nx = Math.max(x0, Math.min(x0 + w, M.x)), ny = Math.max(y0, Math.min(y0 + h, M.y)), dx = (x0 + w / 2) - M.x, dy = (y0 + h / 2) - M.y, dd = Math.hypot(nx - M.x, ny - M.y), dc = Math.hypot(dx, dy) || 1;
          if (!inside && dd < R) { const f = (1 - dd / R) ** 2, g = Math.min(1, sp / 12), m = d.k > .2 ? .3 : 1; b.vx += (dx / dc * (1.6 + 6 * g) + M.vx * .3 * g) * f * m; b.vy += (dy / dc * (1.6 + 6 * g) + M.vy * .3 * g) * f * m; } }
      }
      for (let a = 0; a < bodies.length; a++) for (let c = a + 1; c < bodies.length; c++) {
        const A = bodies[a], B = bodies[c]; if (A.o < .3 || B.o < .3) continue; const ra = rect(A), rb = rect(B);
        const ox = Math.min(ra[0] + ra[2], rb[0] + rb[2]) - Math.max(ra[0], rb[0]), oy = Math.min(ra[1] + ra[3], rb[1] + rb[3]) - Math.max(ra[1], rb[1]);
        if (ox <= 0 || oy <= 0) continue;
        const wa = A.d.k > .2 ? .15 : 1, wb = B.d.k > .2 ? .15 : 1;
        if (oy < ox) { const s = (ra[1] + ra[3] / 2 < rb[1] + rb[3] / 2 ? -1 : 1) * oy * .14; A.vy += s * wa; B.vy -= s * wb; }
        else { const s = (ra[0] + ra[2] / 2 < rb[0] + rb[2] / 2 ? -1 : 1) * ox * .14; A.vx += s * wa; B.vx -= s * wb; }
      }
      for (const b of bodies) { b.vx *= .84; b.vy *= .84; b.x += b.vx; b.y += b.vy;
        const dx = b.x - b.d.rx, dy = b.y - b.d.ry, dd = Math.hypot(dx, dy); if (dd > 150) { b.x = b.d.rx + dx / dd * 150; b.y = b.d.ry + dy / dd * 150; b.vx *= .5; b.vy *= .5; } }
    }
    for (const b of bodies) b.s += ((b.d.i != null && (b.d.i === hover || b.d.i === focus) ? 1.1 : 1) - b.s) * (reduce ? 1 : .22);
    LH = [];
    for (const b of bodies) {
      const d = b.d, [x, y, w, h] = rect(b), al = d.a * b.o, hot = d.i != null && d.i === hover;
      if (d.line && Math.hypot(b.x - d.rx, b.y - d.ry) > 9) { const px = Math.max(x, Math.min(x + w, d.ax)), py = Math.max(y, Math.min(y + h, d.ay));
        cx.globalAlpha = .45 * al; cx.strokeStyle = d.color; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(d.ax, d.ay); cx.lineTo(px, py); cx.stroke(); }
      if (d.box) { cx.globalAlpha = (hot ? .95 : .78) * al; cx.fillStyle = hot ? 'rgba(8,26,46,.95)' : 'rgba(3,9,22,.72)'; cx.beginPath(); if (cx.roundRect) cx.roundRect(x, y, w, h, 5 * b.s); else cx.rect(x, y, w, h); cx.fill();
        if (hot) { cx.globalAlpha = .9 * al; cx.strokeStyle = '#6cf0ff'; cx.lineWidth = 1; cx.stroke(); } }
      cx.globalAlpha = al; cx.fillStyle = d.color; cx.font = d.font; cx.textAlign = d.align; if ('letterSpacing' in cx) cx.letterSpacing = d.track ? '1px' : '0px';
      if (b.s !== 1) { cx.save(); cx.translate(b.x, b.y); cx.scale(b.s, b.s); cx.fillText(d.text, 0, 0); cx.restore(); } else cx.fillText(d.text, b.x, b.y);
      if (d.i != null && b.o > .5) LH.push([x, y, w, h, d.i]);
    }
    if ('letterSpacing' in cx) cx.letterSpacing = '0px'; cx.textAlign = 'left';
  }

  const shade = c => { const v = parseInt(c.slice(1), 16), f = .38; return `rgb(${((v >> 16) & 255) * f | 0},${((v >> 8) & 255) * f | 0},${(v & 255) * f | 0})`; };
  // orientation gizmo, bottom right
  function drawGizmo() {
    if (view === '2d') return;
    const ox = W - IR - 44, oy = H - IB - 30, L = 18;
    for (const [v, c, t] of [[[1, 0, 0], '#ff8a3d', 'x'], [[0, 1, 0], '#7ee0a1', 'y'], [[0, 0, 1], '#5ec8f2', 'z']]) {
      const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), x1 = cy * v[0] - sy * v[2], z1 = sy * v[0] + cy * v[2], y2 = cp * v[1] - sp * z1;
      cx.strokeStyle = c; cx.globalAlpha = .8; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(ox, oy); cx.lineTo(ox + x1 * L, oy + y2 * L); cx.stroke();
      cx.fillStyle = c; cx.font = '600 11px "Instrument Sans",system-ui,sans-serif'; cx.fillText(t, ox + x1 * (L + 6) - 3, oy + y2 * (L + 6));
    }
    cx.globalAlpha = 1;
  }

  /* ---------- model ---------- */
  let G = { N: [], E: [], ix: {} }, sig = '', X = new Float32Array(0), Y = X, Z = X, worker = null, core = null, ms = 0;
  function showTip(i, sx, sy) {
    if (i < 0) { tip.hidden = true; return; }
    const n = G.N[i], deg = adj[i] ? adj[i].length : 0;
    tip.replaceChildren();
    const h = document.createElement('b'); h.textContent = n.label; tip.append(h);
    const s = document.createElement('span'); s.className = 'gk'; s.textContent = `${CL[n.cl].name} · ${deg} link${deg === 1 ? '' : 's'}${n.st === 'bad' ? ' · failing' : n.st === 'warn' ? ' · needs attention' : n.st === 'off' ? ' · out of service' : ''}`; tip.append(s);
    for (const l of n.info.filter(Boolean)) { const d = document.createElement('span'); d.textContent = l; tip.append(d); }
    const c = document.createElement('span'); c.className = 'gk'; c.textContent = i === focus ? 'Selected: details in the inspector' : 'Click to inspect'; tip.append(c);
    tip.hidden = false; const r = tip.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(W - r.width - 8, sx + 14)) + 'px'; tip.style.top = Math.max(8, Math.min(H - r.height - 8, sy + 14)) + 'px';
  }
  function setFocus(i) { focus = i; if (i >= 0) moved = 'fly'; status(); if (onSel) onSel(i >= 0 ? G.N[i].id : null); }
  function setView(v) {
    // 3D is a three.js world (asteroid belts you fly through with W A S D) on the same force layout; 2D and Layers stay on the canvas
    const gx = root.closest('.gx') || root; belts3d = v === '3d'; gx.classList.toggle('wmode', belts3d); if (belts3d) { const host = root.querySelector('#gworld'); if (host && !host.dataset.on) { host.dataset.on = 1; import('./sreworld.js').then(m => m.mount(host, () => window.__S && window.__S())); } else if (window.SreWorld) setTimeout(SreWorld.grab, 50); }
    view = v; send({ t: 'view', v }); moved = false;
    if (v === '2d') { cam.yaw = 0; cam.pitch = 0; } else if (v === 'layers') { cam.yaw = -.6; cam.pitch = .3; } else { cam.yaw = -.5; cam.pitch = .32; }
    for (const b of root.querySelectorAll('#gview button')) b.setAttribute('aria-pressed', b.dataset.v === v);
    root.querySelector('#gspin').hidden = v === '2d'; status();
  }

  function mount(sec) {
    root = sec; const el = box = sec.querySelector('.gxc'); cv = el.querySelector('canvas'); cx = cv.getContext('2d'); tip = el.querySelector('.gtip');
    const gro = new ResizeObserver(resize); gro.observe(el); resize();
    try {
      const url = URL.createObjectURL(new Blob([`const L=(${layoutCore})();let ms=0;onmessage=e=>{const d=e.data;if(d.t==='topo')L.topo(d);else if(d.t==='pin')L.pin(d.i,d.x,d.y,d.z);else if(d.t==='unpin')L.unpin(d.i);else if(d.t==='heat')L.heat(d.v);else if(d.t==='view')L.view(d.v)};let tk=0;setInterval(()=>{if(L.calm()&&tk++%3)return;ms=ms*.9+L.step()*.1;const g=L.get();postMessage({X:g.X.slice(),Y:g.Y.slice(),Z:g.Z.slice(),ms})},16);`], { type: 'text/javascript' }));
      worker = new Worker(url); worker.onmessage = e => { if (e.data.X.length === G.N.length) { X = e.data.X; Y = e.data.Y; Z = e.data.Z; ms = e.data.ms; } }; worker.onerror = () => { worker = null; core = layoutCore(); core.view(view); sig = ''; };
    } catch (e) { worker = null; core = layoutCore(); }
    if (!worker) core = layoutCore();
    let pts = new Map(), pinch = 0, down = null;
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('pointerdown', e => {
      if (e.button === 0 && radarHit(e.offsetX, e.offsetY)) return;
      cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); drag = null; return; }
      const i = pick(e.offsetX, e.offsetY); down = [e.offsetX, e.offsetY, i];
      const pan = view === '2d' || e.shiftKey || e.button === 2;
      drag = i >= 0 && !e.shiftKey ? { i, z: SZ[i] } : pan ? { pan: [e.offsetX, e.offsetY, cam.x, cam.y, cam.z] } : { orbit: [e.offsetX, e.offsetY, cam.yaw, cam.pitch] };
      cv.style.cursor = drag.orbit ? 'grabbing' : drag.pan ? 'move' : 'grabbing';
    });
    cv.addEventListener('pointermove', e => {
      { const now = performance.now(), dt = Math.max(8, now - M.t); if (M.on && now - M.t < 120) { M.vx = M.vx * .4 + (e.offsetX - M.x) / dt * 16 * .6; M.vy = M.vy * .4 + (e.offsetY - M.y) / dt * 16 * .6; } M.x = e.offsetX; M.y = e.offsetY; M.on = true; M.t = now; }
      if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(d / pinch); pinch = d; return; }
      const far = down && Math.hypot(e.offsetX - down[0], e.offsetY - down[1]) > 4;
      if (drag && drag.i != null && far) { const [x, y, z] = toW(e.offsetX, e.offsetY, drag.z); X[drag.i] = x; Y[drag.i] = y; if (Z.length) Z[drag.i] = z; send({ t: 'pin', i: drag.i, x, y, z }); moved = moved || true; drag.moved = true; }
      else if (drag && drag.orbit && far) { const [sx, sy, y0, p0] = drag.orbit; cam.yaw = y0 + (e.offsetX - sx) * .006; cam.pitch = Math.max(-1.45, Math.min(1.45, p0 + (e.offsetY - sy) * .006)); drag.moved = true; spinOff(); }
      else if (drag && drag.pan && far) { const [sx, sy, x0, y0, z0] = drag.pan, f = cam.k, [wx, wy, wz] = unrot(-(e.offsetX - sx) / f, -(e.offsetY - sy) / f, 0); cam.x = x0 + (wx - cam.x); cam.y = y0 + (wy - cam.y); cam.z = z0 + (wz - cam.z); moved = true; drag.moved = true; }
      if (!drag) { hover = pick(e.offsetX, e.offsetY); cv.style.cursor = hover >= 0 ? 'pointer' : view === '2d' ? 'move' : 'grab'; showTip(hover, e.offsetX, e.offsetY); }
    });
    const up = e => {
      pts.delete(e.pointerId); if (pts.size < 2) pinch = 0;
      if (drag && drag.i != null) send({ t: 'unpin', i: drag.i });
      if (drag && !drag.moved && down) { const i = down[2]; ripple(i >= 0 ? SX[i] : e.offsetX, i >= 0 ? SY[i] : e.offsetY, i >= 0 && G.N[i].st === 'bad' ? '#ff6b7a' : '#6cf0ff'); setFocus(i >= 0 && i !== focus ? i : -1); showTip(focus, e.offsetX, e.offsetY); }
      drag = null; down = null; cv.style.cursor = view === '2d' ? 'move' : 'grab';
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { M.on = false; if (!drag) { hover = -1; if (focus < 0) tip.hidden = true; } });
    const zoom = f => { cam.k = Math.min(8, Math.max(.12, cam.k * f)); if (moved !== 'fly') moved = true; };
    cv.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .0015)); }, { passive: false });
    cv.addEventListener('dblclick', e => { const i = pick(e.offsetX, e.offsetY); if (i >= 0) { setFocus(i); cam.k = Math.max(cam.k, 2.2); } });
    cv.tabIndex = 0;
    cv.addEventListener('keydown', e => {
      const a = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, -.1], ArrowDown: [0, .1] }[e.key];
      if (a && view !== '2d') { e.preventDefault(); cam.yaw += a[0]; cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch + a[1])); spinOff(); }
      else if (e.key === '+' || e.key === '=') zoom(1.15); else if (e.key === '-') zoom(1 / 1.15);
    });
    // touching the graph pauses the spin; it picks up again a few seconds after you let go (the Spin button turns it off for good)
    const spinOff = () => { spinHold = performance.now() + 5000; };
    root.querySelector('#gq').addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); setFocus(-1); });
    root.querySelector('#gq').addEventListener('keydown', e => { if (e.key === 'Enter') { const i = G.N.findIndex(match); if (i >= 0) { const v = q; setFocus(i); q = v; } } });
    root.querySelector('#gdepth').addEventListener('click', e => { const d = +e.target.dataset.d; if (d) { depth = d; status(); } });
    root.querySelector('#gfit').addEventListener('click', () => { setFocus(-1); moved = false; tip.hidden = true; });
    root.querySelector('#glab').addEventListener('click', e => { labels = { near: 'all', all: 'off', off: 'near' }[labels]; e.target.textContent = 'Labels: ' + labels; e.target.setAttribute('aria-pressed', labels !== 'off'); });
    root.querySelector('#gview').addEventListener('click', e => { const v = e.target.dataset.v; if (v) setView(v); });
    root.querySelector('#gspin').addEventListener('click', e => { spin = !spin; e.target.setAttribute('aria-pressed', spin); });
    root.querySelector('#gspin').setAttribute('aria-pressed', spin);
    addEventListener('keydown', e => { if (e.key === 'Escape' && focus >= 0 && !e.target.closest('input,textarea,select')) { setFocus(-1); tip.hidden = true; } });
    requestAnimationFrame(draw);
  }
  function status() {
    if (!box) return;
    for (const b of root.querySelectorAll('#gdepth button')) b.setAttribute('aria-pressed', +b.dataset.d === depth);
    const n = q ? G.N.filter(match).length : 0, f = focus >= 0 ? G.N[focus] : null;
    root.querySelector('#gst').textContent = `${G.N.length.toLocaleString('en-US')} nodes · ${G.E.length.toLocaleString('en-US')} links · ${view === '2d' ? '2D' : view === 'layers' ? '3D, one floor per tier' : '3D'} · layout ${ms ? ms.toFixed(1) + ' ms a step in a Web Worker' : worker ? 'in a Web Worker' : 'on the main thread'}` +
      (f ? ` · focus: ${f.label.slice(0, 40)}, ${depth} hop${depth > 1 ? 's' : ''} (${hl ? hl.size : 0} nodes; Esc clears)` : q ? ` · ${n} match${n === 1 ? '' : 'es'} (Enter to inspect the first)` : view === '2d' ? ' · drag to pan, scroll to zoom' : ' · drag to rotate, Shift-drag to pan, scroll to zoom');
  }
  function update(S, api) {
    if (!box) return;
    const prev = focus >= 0 ? G.N[focus].id : null, oldIx = {}; G.N.forEach((n, i) => oldIx[n.id] = i); const oX = X, oY = Y, oZ = Z;
    G = build(S, api); adj = G.N.map(() => []); for (const e of G.E) { adj[e.a].push(e.b); adj[e.b].push(e.a); } hc.k = ''; errRate = S.m ? S.m.err || 0 : 0; window.__simSpeed = S.speed || 1;
    const s = G.N.map(n => n.id).join() + '|' + G.E.map(e => e.a + '-' + e.b).join();
    if (s !== sig) {
      const heat = sig ? .3 : 1; sig = s;
      // keep every surviving node where it was until the worker answers, so the camera and the picture don't jump
      if (X.length !== G.N.length) { X = new Float32Array(G.N.length); Y = new Float32Array(G.N.length); Z = new Float32Array(G.N.length);
        G.N.forEach((n, i) => { const j = oldIx[n.id]; if (j != null && j < oX.length) { X[i] = oX[j]; Y[i] = oY[j]; Z[i] = oZ[j] || 0; } }); }
      send({ t: 'topo', ids: G.N.map(n => n.id), cl: G.N.map(n => CK.indexOf(n.cl)), tier: CK.map(k => TIER[k]), r: G.N.map(n => n.r), e: G.E.map(e => [e.a, e.b, e.len, e.s]), nc: CK.length, heat });
      parts = [];
    }
    const nf = prev && G.ix[prev] != null ? G.ix[prev] : -1; if (nf !== focus) { focus = nf; if (nf < 0 && onSel) onSel(null); } if (hover >= G.N.length) hover = -1;
    status();
  }
  // for the inspector: a node, its neighbours, and programmatic selection
  function info(id) { const i = G.ix[id]; if (i == null) return null; return { ...G.N[i], nbrs: (adj[i] || []).map(j => G.N[j]) }; }
  function select(id) { const i = id == null ? -1 : G.ix[id]; if (i == null) return false; setFocus(i); if (i >= 0) cam.k = Math.max(cam.k, 1.6); return true; }
  function setInset(px) { IR = px; }
  let LL = 0; function setInsets(o) { IL = o.l || 0; IR = o.r || 0; IT = o.t || 0; IB = o.b || 0; LL = o.ll ?? IL; RR = o.rr || 0; RB = o.rb || 0; }
  window.SysGraph = { get graph() { return G; }, get pos() { return { X, Y, Z }; }, get layout() { return view; }, get insets() { return { l: LL, t: IT, r: RR || IR, b: IB }; }, get cam() { return { ...cam }; }, mount, setInset, setInsets, update, build, layoutCore, clusters: CL, info, select, set onSelect(f) { onSel = f; }, get focus() { return focus >= 0 ? G.N[focus].id : null; } };
})();
