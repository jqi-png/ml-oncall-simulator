/* Live system graph: every service, pod, GPU, alert rule, security layer, finding, agent loop,
 * incident, watch and lesson in the simulator, as one force-directed network.
 *
 * Layout: a force simulation (pairwise repulsion, springs, a pull toward each cluster's anchor,
 * collisions) in a Web Worker, so the page never waits on it; positions persist by id, so the
 * graph only shifts where the system changed. Falls back to the main thread if workers are blocked.
 * Render: canvas, additive glow sprites, request particles along the traffic path (red ones are
 * errors), pulsing rings on anything failing or firing.
 * Explore: hover for details, click for an N-hop focus, search (text, type:pod, cluster:security,
 * status:bad), drag nodes, wheel or pinch to zoom, drag the background to pan.
 */
(() => {
  const CL = {
    path: { name: 'Request path', c: '#ffd166' }, gpu: { name: 'GPU cluster', c: '#ff8a3d' }, model: { name: 'Model lifecycle', c: '#7ee0a1' },
    sec: { name: 'Security', c: '#5ec8f2' }, obs: { name: 'Alert rules', c: '#c3a6ff' }, agents: { name: 'Agent loops', c: '#f4efe9' }, pm: { name: 'Incidents and lessons', c: '#ff7eb6' },
    live: { name: 'Docker stack', c: '#9be7ff' }
  };
  const CK = Object.keys(CL), BAD = '#ff3b30', WARN = '#ffb020';
  // which component each alert rule watches, and what each security layer or finding sits on (N = every GPU node)
  const RM = { burn_fast: 'gateway', burn_slow: 'gateway', burn1h: 'gateway', p99: 'gateway', err: 'gateway', traffic: 'clients', retry: 'gateway', keyspike: 'gateway', smallamt: 'gateway', crash: 'svc', oom: 'svc', pend: 'svc', spread: 'haproxy', lbdown: 'haproxy', body: 'haproxy', clte: 'haproxy', reload: 'svc', auc: 'reg', psi: 'fstore', age: 'reg', fs: 'fstore', redis8: 'redis', evict: 'redis', null: 'fstore', eu: 'fstore', cscore: 'reg', cmix: 'reg', train: 'train', gpu: 'N', xid: 'N', throttle: 'N', gpumis: 'N', egress: 'N', secf: 'ag:harden', appr: 'ag:orch' };
  const LM = { netpol: 'redis', redis: 'redis', sshd: 'N', ssh: 'N', kubelet: 'N', falco: 'N', runtime: 'N', quarantine: 'n:gpu-node-3', miner: 'N', stats: 'haproxy', waf: 'haproxy', vpatch: 'haproxy', h2: 'haproxy', cveh2: 'haproxy', mtls: 'haproxy', plain: 'haproxy', ratelimit: 'gateway', rotkey: 'gateway', botkey: 'gateway', gwssl: 'gateway', cvessl: 'gateway', podsec: 'svc', root: 'svc', repatch: 'svc', cve31337: 'svc', torch: 'svc', cvetorch: 'svc', cosign: 'svc', unsigned: 'svc', reglock: 'reg' };
  const FILE = { 'agents/haproxy.js': 'haproxy', 'agents/hardening.js': 'harden', 'agents/observability.js': 'obs', 'agents/orchestrator.js': 'orch', 'agents/runtime.js': 'orch', 'agents/postmortem.js': 'pm' };

  /* ---------- layout (worker body; also runs on the main thread as a fallback) ---------- */
  function layoutCore() {
    let api;
    let ids = [], X = new Float32Array(0), Y = X, VX = X, VY = X, C = [], R = [], E = [], P = {}, alpha = 1, nc = 8, AX = [], AY = [];
    const keep = {};
    // a cluster holding most of the graph (the GPU fleet) sits in the middle; the rest orbit it
    function anchors() {
      const sz = new Array(nc).fill(0); for (const c of C) sz[c]++;
      const n = C.length, big = sz.findIndex(v => v > n * .5), ring = big >= 0 ? 230 + 9 * Math.sqrt(sz[big]) : 0;
      const others = [...Array(nc).keys()].filter(c => c !== big && sz[c]);
      for (let c = 0; c < nc; c++) { const k = others.indexOf(c), a = -Math.PI / 2 + 2 * Math.PI * (k < 0 ? c : k) / (big >= 0 ? Math.max(1, others.length) : nc);
        if (c === big) { AX[c] = 0; AY[c] = 0; } else if (big >= 0) { AX[c] = Math.cos(a) * ring * 1.35; AY[c] = Math.sin(a) * ring; } else { AX[c] = Math.cos(a) * 340; AY[c] = Math.sin(a) * 235; } }
    }
    const anchor = c => [AX[c] || 0, AY[c] || 0];
    api = {
      topo(d) {
        for (let i = 0; i < ids.length; i++) keep[ids[i]] = [X[i], Y[i]];
        ids = d.ids; C = d.cl; R = d.r; E = d.e; nc = d.nc; P = {}; anchors();
        const n = ids.length; X = new Float32Array(n); Y = new Float32Array(n); VX = new Float32Array(n); VY = new Float32Array(n);
        const set = new Uint8Array(n);
        for (let i = 0; i < n; i++) if (keep[ids[i]]) { [X[i], Y[i]] = keep[ids[i]]; set[i] = 1; }
        for (let pass = 0; pass < 3; pass++) for (const [a, b] of E) for (const [s, t] of [[a, b], [b, a]]) if (set[s] && !set[t]) { X[t] = X[s] + (Math.random() - .5) * 40; Y[t] = Y[s] + (Math.random() - .5) * 40; set[t] = 1; }
        for (let i = 0; i < n; i++) if (!set[i]) { const [ax, ay] = anchor(C[i]); X[i] = ax + (Math.random() - .5) * 120; Y[i] = ay + (Math.random() - .5) * 120; }
        alpha = Math.max(alpha, d.heat == null ? .35 : d.heat);
      },
      pin(i, x, y) { P[i] = [x, y]; alpha = Math.max(alpha, .25); }, unpin(i) { delete P[i]; },
      step() {
        const n = ids.length; if (!n) return 0;
        const t0 = performance.now(), FX = new Float32Array(n), FY = new Float32Array(n);
        if (n > 400) grid(n, FX, FY); else for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          let dx = X[j] - X[i], dy = Y[j] - Y[i], d2 = dx * dx + dy * dy;
          if (d2 < .01) { dx = Math.random() - .5; dy = Math.random() - .5; d2 = .5; }
          if (d2 > 160000) continue;
          const d = Math.sqrt(d2), same = C[i] === C[j];
          let f = (same ? 650 : 2400) / d2;
          const m = R[i] + R[j] + 5; if (d < m) f += (m - d) / d * .6;
          FX[i] -= dx * f; FY[i] -= dy * f; FX[j] += dx * f; FY[j] += dy * f;
        }
        springs: for (const [a, b, len, s0] of E) {
          const s = C[a] === C[b] ? s0 : s0 * .3, dx = X[b] - X[a], dy = Y[b] - Y[a], d = Math.sqrt(dx * dx + dy * dy) || 1, f = (d - len) / d * s;
          FX[a] += dx * f; FY[a] += dy * f; FX[b] -= dx * f; FY[b] -= dy * f;
        }
        for (let i = 0; i < n; i++) {
          if (P[i]) { X[i] = P[i][0]; Y[i] = P[i][1]; VX[i] = VY[i] = 0; continue; }
          const [ax, ay] = anchor(C[i]);
          FX[i] += (ax - X[i]) * .035; FY[i] += (ay - Y[i]) * .035;
          VX[i] = (VX[i] + FX[i] * alpha) * .62; VY[i] = (VY[i] + FY[i] * alpha) * .62;
          const v = Math.hypot(VX[i], VY[i]); if (v > 30) { VX[i] *= 30 / v; VY[i] *= 30 / v; }
          X[i] += VX[i]; Y[i] += VY[i];
        }
        alpha = Math.max(.035, alpha * .992);
        return performance.now() - t0;
      },
      get: () => ({ X, Y }), heat(v) { alpha = Math.max(alpha, v); }
    };
    // repulsion for big graphs: exact within neighbouring grid cells, cell centroids beyond
    function grid(n, FX, FY) {
      const G = 60; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < n; i++) { if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i]; if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; }
      const cols = Math.min(120, Math.floor((x1 - x0) / G) + 1), rows = Math.min(120, Math.floor((y1 - y0) / G) + 1), M = cols * rows;
      const head = new Int32Array(M).fill(-1), next = new Int32Array(n), cnt = new Float32Array(M), sx = new Float32Array(M), sy = new Float32Array(M), gx = new Int16Array(n), gy = new Int16Array(n);
      for (let i = 0; i < n; i++) { const a = Math.min(cols - 1, Math.floor((X[i] - x0) / G)), b = Math.min(rows - 1, Math.floor((Y[i] - y0) / G)), c = b * cols + a; gx[i] = a; gy[i] = b; next[i] = head[c]; head[c] = i; cnt[c]++; sx[c] += X[i]; sy[c] += Y[i]; }
      const occ = []; for (let c = 0; c < M; c++) if (cnt[c]) occ.push(c);
      // weaker charge for big graphs, so 2,700 nodes settle into a galaxy rather than a 7,000 px disc
      const kS = 9, kX = 40;
      for (let i = 0; i < n; i++) {
        let fx = 0, fy = 0;
        for (const c of occ) {
          const a = c % cols, b = (c - a) / cols;
          if (Math.abs(a - gx[i]) <= 1 && Math.abs(b - gy[i]) <= 1 && cnt[c] <= 80) {
            for (let j = head[c]; j >= 0; j = next[j]) { if (j === i) continue;
              let dx = X[j] - X[i], dy = Y[j] - Y[i], d2 = dx * dx + dy * dy; if (d2 < .01) { dx = Math.random() - .5; dy = Math.random() - .5; d2 = .5; }
              const d = Math.sqrt(d2); let f = (C[i] === C[j] ? kS : kX) / d2 * 6; const m = R[i] + R[j] + 3; if (d < m) f += (m - d) / d * .6; fx -= dx * f; fy -= dy * f; }
          } else { const dx = sx[c] / cnt[c] - X[i], dy = sy[c] / cnt[c] - Y[i], d2 = dx * dx + dy * dy + 1; const f = kS * cnt[c] / d2; fx -= dx * f; fy -= dy * f; }
        }
        FX[i] += fx; FY[i] += fy;
      }
    }
    return {
      topo: api.topo, pin: api.pin, unpin: api.unpin, step: api.step, get: api.get, heat: api.heat, calm: () => alpha <= .036 && !Object.keys(P).length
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
    add('clients', 'Card clients', 'path', 10, m.rps / K > 700 ? 'warn' : 'ok', [`${Math.round(m.rps || 0).toLocaleString('en-US')} req/s, card authorisations`]);
    add('gateway', 'API gateway', 'path', 10, m.err > .01 ? 'bad' : m.p99 > 300 ? 'warn' : 'ok', [`errors and timeouts ${((m.err || 0) * 100).toFixed(2)}%`, `p99 ${Math.round(m.p99 || 0)} ms`, S.shed ? 'load shedding on' : '']);
    add('haproxy', 'HAProxy', 'path', 10, up < sv.length ? 'warn' : 'ok', [`${up}/${sv.length} servers UP`, S.lb ? `${S.lb.chk} health check · ${S.lb.algo}` : '']);
    add('svc', 'fraud-score service', 'path', 8, (S.pods || []).some(p => p.st === 'crash') ? 'bad' : 'ok', [`${(S.pods || []).filter(p => p.st === 'ok').length} of ${S.target} replicas serving`, `model ${S.ver} · batch ${S.batch}`]);
    add('fstore', 'Feature store', 'path', 8, S.etl ? 'bad' : m.fs > 100 ? 'warn' : 'ok', [`p99 ${Math.round(m.fs || 0)} ms`, S.cache ? 'serving from local cache' : '', S.etl ? 'merchant_category 38% null' : '']);
    add('redis', 'redis-features', 'path', 6, m.fs > 100 ? 'warn' : 'ok', ['online feature lookups']);
    const rps = (m.rps || 0) / K;
    const SRC = [['eu', 'EU merchants', S.skew ? 'warn' : 'ok', .28], ['us', 'US merchants', 'ok', .41], ['apac', 'APAC merchants', 'ok', .19], ['partner', 'Partner API keys', S.bot && !S.keyRot ? 'bad' : 'ok', .12]];
    for (const [k, l, st, f] of SRC) { add('src:' + k, l, 'path', 5, st, [`about ${Math.round(rps * K * f).toLocaleString('en-US')} req/s`]); link('src:' + k, 'clients', 45, .08, 'flow', rps * f); }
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
    add('reg', 'Model registry', 'model', 7, m.auc < .905 ? 'bad' : 'ok', [`serving ${S.ver}`, `AUC estimate ${(m.auc || 0).toFixed(3)}`]);
    for (const v of Object.keys(S.reg || {})) { add('v:' + v, 'fraud-score:' + v, 'model', v === S.ver ? 5.5 : 4, S.reg[v].corrupt ? 'bad' : 'ok', [v === S.ver ? 'serving' : v === (S.canary && S.canary.ver) ? 'canary' : 'in registry', `offline AUC ${S.reg[v].auc}`]); link('reg', 'v:' + v, 30, .12); }
    link('v:' + S.ver, 'svc', 70, .04);
    for (const n of N) if (n.id.startsWith('feat:')) link(n.id, 'v:' + S.ver, 60, .01);
    add('train', 'train_daily', 'model', 6, S.creds ? 'bad' : S.train ? 'warn' : 'ok', [S.train ? `running, ${S.train.tm} min left` : S.creds ? 'failing: expired credentials' : 'nightly, last run ok']);
    add('lake', 'risk-feature-lake', 'model', 5, S.creds ? 'warn' : 'ok', ['training data']);
    add('etl', 'merchant-enrichment', 'model', 5, S.etl ? 'bad' : 'ok', [S.etl ? 'v3.2 renamed mcc → merchant_category_code' : 'v3.1']);
    add('val', 'feature-validator', 'model', 4.5, S.etl && !S.impute ? 'warn' : 'ok', [S.impute ? 'action=impute' : 'action=warn']);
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
    link('ag:haproxy', 'haproxy', 110, .02);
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

  /* ---------- render ---------- */
  let G = { N: [], E: [], ix: {} }, sig = '', X = new Float32Array(0), Y = X, worker = null, core = null, ms = 0;
  let cv, cx, box, root, tip, W = 0, H = 0, dpr = 1, cam = { x: 0, y: 0, k: .9 }, moved = false, hover = -1, focus = -1, depth = 2, q = '', labels = true, drag = null, sprites = {}, stars = null, parts = [], last = 0, errRate = 0, hl = null;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function send(msg) { if (worker) worker.postMessage(msg); else if (msg.t === 'topo') core.topo(msg); else if (msg.t === 'pin') core.pin(msg.i, msg.x, msg.y); else if (msg.t === 'unpin') core.unpin(msg.i); }
  function sprite(c) {
    if (sprites[c]) return sprites[c];
    const s = document.createElement('canvas'); s.width = s.height = 64; const g = s.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, c); r.addColorStop(.18, c + 'cc'); r.addColorStop(.45, c + '33'); r.addColorStop(1, c + '00');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); return sprites[c] = s;
  }
  function starfield() {
    stars = document.createElement('canvas'); stars.width = W * dpr; stars.height = H * dpr; const g = stars.getContext('2d');
    const bg = g.createRadialGradient(W * dpr * .5, H * dpr * .45, 0, W * dpr * .5, H * dpr * .5, Math.max(W, H) * dpr * .75);
    bg.addColorStop(0, '#2a1712'); bg.addColorStop(.55, '#160e0b'); bg.addColorStop(1, '#0b0706'); g.fillStyle = bg; g.fillRect(0, 0, stars.width, stars.height);
    for (let i = 0; i < W * H / 2600; i++) { g.fillStyle = `rgba(255,240,230,${Math.random() * .35})`; const r = Math.random() * 1.1 * dpr; g.fillRect(Math.random() * stars.width, Math.random() * stars.height, r, r); }
  }
  function resize() { const r = box.getBoundingClientRect(); W = r.width; H = r.height; dpr = Math.min(2, devicePixelRatio || 1); cv.width = W * dpr; cv.height = H * dpr; starfield(); }
  const toW = (sx, sy) => [(sx - W / 2) / cam.k + cam.x, (sy - H / 2) / cam.k + cam.y];
  const toS = (x, y) => [(x - cam.x) * cam.k + W / 2, (y - cam.y) * cam.k + H / 2];
  function pick(sx, sy) { const [x, y] = toW(sx, sy); let b = -1, bd = 1e9; for (let i = 0; i < G.N.length; i++) { const d = Math.hypot(X[i] - x, Y[i] - y); if (d < G.N[i].r + 7 / cam.k && d < bd) { bd = d; b = i; } } return b; }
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
      if (k === 'type') return n.id.split(':')[0].startsWith(v) || ({ pod: 'p', node: 'n', gpu: 'g', rule: 'r', layer: 'l', finding: 'f', agent: 'ag', lesson: 'les', report: 'rep', watch: 'w', version: 'v' }[v] === n.id.split(':')[0]);
      return (n.label + ' ' + n.info.join(' ')).toLowerCase().includes(t); });
  }
  function fit(lerp) {
    if (!G.N.length || !W) return;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < G.N.length; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
    const k = Math.min(2.2, Math.max(.25, Math.min(W / (x1 - x0 + 120), H / (y1 - y0 + 110)))), t = lerp ? .08 : 1;
    cam.x += ((x0 + x1) / 2 - cam.x) * t; cam.y += ((y0 + y1) / 2 - cam.y) * t; cam.k += (k - cam.k) * t;
  }

  function draw(ts) {
    requestAnimationFrame(draw);
    if (!W || !G.N.length || X.length !== G.N.length) return;
    const dt = Math.min(.05, (ts - last) / 1000 || 0); last = ts;
    if (!worker) { core.step(); ({ X, Y } = core.get()); }
    if (!moved && focus < 0) fit(true);
    if (focus >= 0 && moved === 'fly') { cam.x += (X[focus] - cam.x) * .08; cam.y += (Y[focus] - cam.y) * .08; cam.k += (Math.max(cam.k, 1.3) - cam.k) * .05; }
    const sel = focus >= 0 ? hood(focus, depth) : hover >= 0 ? hood(hover, 1) : null;
    hl = sel; const sq = q ? G.N.map(match) : null;
    const vis = i => sel ? sel.has(i) : sq ? sq[i] : true;
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.globalCompositeOperation = 'source-over';
    cx.drawImage(stars, 0, 0, W, H);
    cx.setTransform(dpr * cam.k, 0, 0, dpr * cam.k, dpr * (W / 2 - cam.x * cam.k), dpr * (H / 2 - cam.y * cam.k));
    // cluster halos
    const cs = {}; G.N.forEach((n, i) => { const c = cs[n.cl] = cs[n.cl] || { x: 0, y: 0, n: 0, r: 0, top: 1e9 }; c.x += X[i]; c.y += Y[i]; c.n++; });
    for (const [k, c] of Object.entries(cs)) { c.x /= c.n; c.y /= c.n; G.N.forEach((n, i) => { if (n.cl === k) { c.r += Math.hypot(X[i] - c.x, Y[i] - c.y) / c.n; } }); }
    cx.globalCompositeOperation = 'lighter';
    for (const [k, c] of Object.entries(cs)) { const r = c.r * 2 + 40, g = cx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r); g.addColorStop(0, CL[k].c + '14'); g.addColorStop(1, CL[k].c + '00'); cx.fillStyle = g; cx.beginPath(); cx.arc(c.x, c.y, r, 0, 7); cx.fill(); }
    // edges
    cx.globalCompositeOperation = 'source-over'; cx.lineCap = 'round';
    for (const e of G.E) {
      const on = vis(e.a) && vis(e.b), fl = e.k === 'flow' && e.w > 0;
      cx.strokeStyle = fl ? CL[G.N[e.a].cl === 'path' ? 'path' : G.N[e.b].cl].c : '#fff';
      cx.globalAlpha = on ? (fl ? .32 : sel || sq ? .35 : .09) : .025; cx.lineWidth = (fl ? Math.min(3.2, .6 + Math.sqrt(e.w) / 10) : .7) / Math.sqrt(cam.k);
      cx.beginPath(); cx.moveTo(X[e.a], Y[e.a]); cx.lineTo(X[e.b], Y[e.b]); cx.stroke();
    }
    // request particles
    cx.globalCompositeOperation = 'lighter';
    if (!reduce) {
      for (const e of G.E) if (e.k === 'flow' && e.w > 0 && Math.random() < e.w * .014 * dt * (window.__simSpeed || 1)) parts.push({ e, t: 0, bad: Math.random() < Math.min(1, errRate * 6) });
      if (parts.length > 900) parts.splice(0, parts.length - 900);
      parts = parts.filter(p => (p.t += dt / 1.25) < 1 && p.e.a < X.length && p.e.b < X.length);
      for (const p of parts) { const { a, b } = p.e, x = X[a] + (X[b] - X[a]) * p.t, y = Y[a] + (Y[b] - Y[a]) * p.t, s = (p.bad ? 16 : 11) / Math.sqrt(cam.k);
        cx.globalAlpha = (vis(a) && vis(b) ? .95 : .1) * Math.sin(p.t * Math.PI); cx.drawImage(sprite(p.bad ? BAD : '#fff3d6'), x - s / 2, y - s / 2, s, s); }
    }
    // nodes: glow, core, status ring
    const pulse = reduce ? .5 : .5 + .5 * Math.sin(ts / 260);
    G.N.forEach((n, i) => {
      const on = vis(i), c = n.st === 'bad' ? BAD : CL[n.cl].c, g = n.r * (n.st === 'bad' ? 7 + 3 * pulse : n.st === 'off' ? 2.6 : 5.2);
      cx.globalCompositeOperation = 'lighter'; cx.globalAlpha = on ? (n.st === 'off' ? .22 : .9) : .06; cx.drawImage(sprite(c), X[i] - g / 2, Y[i] - g / 2, g, g);
      cx.globalCompositeOperation = 'source-over'; cx.globalAlpha = on ? (n.st === 'off' ? .45 : 1) : .12;
      cx.fillStyle = n.st === 'off' ? '#5a4a44' : c; cx.beginPath(); cx.arc(X[i], Y[i], n.r, 0, 7); cx.fill();
      cx.fillStyle = 'rgba(255,255,255,.75)'; cx.beginPath(); cx.arc(X[i] - n.r * .3, Y[i] - n.r * .3, n.r * .35, 0, 7); cx.fill();
      if (on && (n.st === 'bad' || n.st === 'warn')) { cx.strokeStyle = n.st === 'bad' ? BAD : WARN; cx.globalAlpha = n.st === 'bad' ? .4 + .6 * (1 - pulse) : .7; cx.lineWidth = 1.4 / cam.k; cx.beginPath(); cx.arc(X[i], Y[i], n.r + 3 + (n.st === 'bad' ? 5 * pulse : 1.5), 0, 7); cx.stroke(); }
      if (i === focus || i === hover) { cx.strokeStyle = '#fff'; cx.globalAlpha = 1; cx.lineWidth = 1.6 / cam.k; cx.beginPath(); cx.arc(X[i], Y[i], n.r + 4, 0, 7); cx.stroke(); }
    });
    // labels, in screen space so they stay readable at any zoom
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.globalCompositeOperation = 'source-over'; cx.textBaseline = 'middle';
    for (const [k, c] of Object.entries(cs)) { const [sx, sy] = toS(c.x, c.y - c.r * 1.6 - 18); c.lab = [sx, sy]; cx.globalAlpha = sel || sq ? .35 : .85; cx.fillStyle = CL[k].c; cx.font = '700 13px "Instrument Sans",system-ui,sans-serif'; cx.textAlign = 'center'; cx.fillText(`${CL[k].name} · ${c.n}`, sx, sy); }
    cx.textAlign = 'left'; cx.font = '600 12px "Instrument Sans",system-ui,sans-serif';
    const taken = Object.values(cs).map(c => [c.lab[0] - 70, c.lab[1] - 10, 140, 20]);
    const order = G.N.map((n, i) => i).sort((a, b) => (G.N[b].st === 'bad') - (G.N[a].st === 'bad') || G.N[b].r - G.N[a].r);
    order.forEach(i => { const n = G.N[i];
      const show = (sel && sel.has(i) && (sel.get(i) <= 1 || n.r >= 6)) || (sq && sq[i] && q) || (!sel && !q && labels && (n.r >= 8 || (cam.k > 1.5 && n.r >= 4.5) || n.st === 'bad'));
      if (!show) return; const [sx, sy] = toS(X[i], Y[i]); if (sx < -50 || sx > W + 10 || sy < -10 || sy > H + 10) return;
      const t = n.label.length > 42 ? n.label.slice(0, 40) + '…' : n.label, ox = n.r * cam.k + 6, w = cx.measureText(t).width, rc = [sx + ox - 3, sy - 9, w + 6, 18];
      if (i !== focus && i !== hover && taken.some(r => rc[0] < r[0] + r[2] && r[0] < rc[0] + rc[2] && rc[1] < r[1] + r[3] && r[1] < rc[1] + rc[3])) return; taken.push(rc);
      cx.globalAlpha = .9; cx.fillStyle = 'rgba(14,9,8,.72)'; cx.fillRect(...rc);
      cx.globalAlpha = 1; cx.fillStyle = n.st === 'bad' ? '#ffb3ad' : '#f6efe9'; cx.fillText(t, sx + ox, sy);
    });
    cx.globalAlpha = 1;
  }

  function showTip(i, sx, sy) {
    if (i < 0) { tip.hidden = true; return; }
    const n = G.N[i], deg = G.E.filter(e => e.a === i || e.b === i).length;
    tip.replaceChildren();
    const h = document.createElement('b'); h.textContent = n.label; tip.append(h);
    const s = document.createElement('span'); s.className = 'gk'; s.textContent = `${CL[n.cl].name} · ${deg} link${deg === 1 ? '' : 's'}${n.st === 'bad' ? ' · failing' : n.st === 'warn' ? ' · needs attention' : n.st === 'off' ? ' · out of service' : ''}`; tip.append(s);
    for (const l of n.info.filter(Boolean)) { const d = document.createElement('span'); d.textContent = l; tip.append(d); }
    tip.hidden = false; const r = tip.getBoundingClientRect(); tip.style.left = Math.min(W - r.width - 8, sx + 14) + 'px'; tip.style.top = Math.min(H - r.height - 8, sy + 14) + 'px';
  }

  function mount(sec) {
    root = sec; const el = box = sec.querySelector('.gxc'); cv = el.querySelector('canvas'); cx = cv.getContext('2d'); tip = el.querySelector('.gtip');
    const gro = new ResizeObserver(resize); gro.observe(el); resize();
    try {
      const url = URL.createObjectURL(new Blob([`const L=(${layoutCore})();let ms=0;onmessage=e=>{const d=e.data;if(d.t==='topo')L.topo(d);else if(d.t==='pin')L.pin(d.i,d.x,d.y);else if(d.t==='unpin')L.unpin(d.i);else if(d.t==='heat')L.heat(d.v)};let tk=0;setInterval(()=>{if(L.calm()&&tk++%3)return;ms=ms*.9+L.step()*.1;const g=L.get();postMessage({X:g.X.slice(),Y:g.Y.slice(),ms})},16);`], { type: 'text/javascript' }));
      worker = new Worker(url); worker.onmessage = e => { if (e.data.X.length === G.N.length) { X = e.data.X; Y = e.data.Y; ms = e.data.ms; } }; worker.onerror = () => { worker = null; core = layoutCore(); sig = ''; };
    } catch (e) { worker = null; core = layoutCore(); }
    if (!worker) core = layoutCore();
    let pts = new Map(), pinch = 0, down = null;
    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); drag = null; return; }
      const i = pick(e.offsetX, e.offsetY); down = [e.offsetX, e.offsetY, i];
      drag = i >= 0 ? { i } : { pan: [e.offsetX, e.offsetY, cam.x, cam.y] };
    });
    cv.addEventListener('pointermove', e => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = d; return; }
      if (drag && drag.i != null && down && Math.hypot(e.offsetX - down[0], e.offsetY - down[1]) > 4) { const [x, y] = toW(e.offsetX, e.offsetY); X[drag.i] = x; Y[drag.i] = y; send({ t: 'pin', i: drag.i, x, y }); moved = true; drag.moved = true; }
      else if (drag && drag.pan) { const [sx, sy, x0, y0] = drag.pan; if (Math.hypot(e.offsetX - sx, e.offsetY - sy) > 3) { cam.x = x0 - (e.offsetX - sx) / cam.k; cam.y = y0 - (e.offsetY - sy) / cam.k; moved = true; drag.moved = true; } }
      if (!drag) { hover = pick(e.offsetX, e.offsetY); cv.style.cursor = hover >= 0 ? 'pointer' : 'grab'; showTip(hover, e.offsetX, e.offsetY); }
    });
    const up = e => {
      pts.delete(e.pointerId); if (pts.size < 2) pinch = 0;
      if (drag && drag.i != null) send({ t: 'unpin', i: drag.i });
      if (drag && !drag.moved && down) { const i = down[2]; focus = i >= 0 && i !== focus ? i : -1; if (focus >= 0) moved = 'fly'; showTip(focus, e.offsetX, e.offsetY); status(); }
      drag = null; down = null;
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { if (!drag) { hover = -1; if (focus < 0) tip.hidden = true; } });
    const zoom = (f, sx, sy) => { const [x, y] = toW(sx, sy); cam.k = Math.min(5, Math.max(.2, cam.k * f)); cam.x = x - (sx - W / 2) / cam.k; cam.y = y - (sy - H / 2) / cam.k; if (moved !== 'fly') moved = true; };
    cv.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .0015), e.offsetX, e.offsetY); }, { passive: false });
    root.querySelector('#gq').addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); focus = -1; status(); });
    root.querySelector('#gdepth').addEventListener('click', e => { const d = +e.target.dataset.d; if (d) { depth = d; status(); } });
    root.querySelector('#gfit').addEventListener('click', () => { focus = -1; moved = false; tip.hidden = true; status(); });
    root.querySelector('#glab').addEventListener('click', e => { labels = !labels; e.target.setAttribute('aria-pressed', labels); });
    addEventListener('keydown', e => { if (e.key === 'Escape' && focus >= 0) { focus = -1; tip.hidden = true; status(); } });
    requestAnimationFrame(draw);
  }
  function status() {
    if (!box) return;
    for (const b of root.querySelectorAll('#gdepth button')) b.setAttribute('aria-pressed', +b.dataset.d === depth);
    const n = q ? G.N.filter(match).length : 0, f = focus >= 0 ? G.N[focus] : null;
    root.querySelector('#gst').textContent = `${G.N.length} nodes · ${G.E.length} links · layout ${ms ? ms.toFixed(2) + ' ms a step in a Web Worker' : worker ? 'in a Web Worker' : 'on the main thread'}` +
      (f ? ` · focus: ${f.label.slice(0, 40)}, ${depth} hop${depth > 1 ? 's' : ''} (${hl ? hl.size : 0} nodes; Esc clears)` : q ? ` · ${n} match${n === 1 ? '' : 'es'}` : '');
  }
  function update(S, api) {
    if (!box) return;
    const prev = focus >= 0 ? G.N[focus].id : null;
    G = build(S, api); adj = G.N.map(() => []); for (const e of G.E) { adj[e.a].push(e.b); adj[e.b].push(e.a); } hc.k = ''; errRate = S.m ? S.m.err || 0 : 0; window.__simSpeed = S.speed || 1;
    const s = G.N.map(n => n.id).join() + '|' + G.E.map(e => e.a + '-' + e.b).join();
    if (s !== sig) {
      const heat = sig ? .3 : 1; sig = s;
      if (X.length !== G.N.length) { X = new Float32Array(G.N.length).fill(0); Y = new Float32Array(G.N.length).fill(0); }
      send({ t: 'topo', ids: G.N.map(n => n.id), cl: G.N.map(n => CK.indexOf(n.cl)), r: G.N.map(n => n.r), e: G.E.map(e => [e.a, e.b, e.len, e.s]), nc: CK.length, heat });
      parts = [];
    }
    focus = prev && G.ix[prev] != null ? G.ix[prev] : -1; if (hover >= G.N.length) hover = -1;
    status();
  }
  window.SysGraph = { mount, update, build, layoutCore, clusters: CL };
})();
