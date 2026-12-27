/* Area XVI · NET deck config deployment: groups, templates, auto-config, health-gated rollouts, policy drift.
 *
 * Groups: sets of customers (built-in by plan, regulation, API or hosted DNS, plus your own).
 * Templates: a partial edge config (TLS profile, HSTS, WAF, rate limit, bot management, cache TTL, cache key,
 *   authenticated-request caching, origin shield). Auto-config recommends one per customer from what it is.
 * Plan: a per-customer diff with risk checks (things that break clients, leak data or load the origins) and an
 *   origin-load forecast. High-risk changes need an explicit override.
 * Rollouts: in waves (canary first, one at a time, or all at once), each wave baked for a few minutes behind a
 *   health gate (success ratio and p95 against the baseline). A failed gate halts the rollout and, if enabled,
 *   rolls back every wave already applied.
 * Policies: bind a template to a group to see drift; enforce it and drift is corrected by a canary rollout
 *   (high-risk corrections still wait for a human).
 * Edge config: push router/edge config versions to POP groups in waves, with the same gate.
 *
 * window.NetDeploy = { D, plan, rollout, edgeRollout, render, ui, rec }
 */
(() => {
  const S = () => window.NetSim, num = v => Math.round(v).toLocaleString('en-US');
  const KEYS = [['tls', 'TLS profile', ['default', 'strict', 'modern', 'compat']], ['hsts', 'HSTS', ['on', 'off']], ['waf', 'WAF', ['block', 'log', 'off']], ['rl', 'Rate limit (/min per IP)', [0, 2000, 600, 300]], ['bot', 'Bot management', ['off', 'managed', 'challenge']],
    ['ttl', 'Cache TTL (s)', [0, 30, 60, 300, 600, 3600]], ['qs', 'Query string in cache key', ['ignore', 'include']], ['auth', 'Authenticated requests', ['bypass', 'cache']], ['shield', 'Origin shield', ['on', 'off']]];
  const KL = Object.fromEntries(KEYS.map(k => [k[0], k[1]]));
  const CUST0 = {}; // the original TTL per customer, for auto-config
  const D = { groups: [
      { id: 'all', name: 'All customers', f: () => true, b: 1 }, { id: 'reg', name: 'Regulated (bank, payments, health)', f: c => c.reg, b: 1 }, { id: 'api', name: 'API customers', f: c => c.api, b: 1 },
      { id: 'web', name: 'Web and media', f: c => !c.api, b: 1 }, { id: 'ent', name: 'Enterprise plan', f: c => c.plan === 'Enterprise', b: 1 }, { id: 'dns', name: 'DNS hosted by us', f: c => c.hosted, b: 1 }],
    tpls: [
      { id: 'regbase', name: 'Regulated baseline', v: { tls: 'modern', hsts: 'on', waf: 'block', rl: 600, auth: 'bypass' }, b: 1, note: 'PCI DSS / HIPAA: TLS 1.2+, HSTS, WAF blocking, tighter rate limit, never cache authenticated responses' },
      { id: 'apiedge', name: 'API edge', v: { waf: 'block', rl: 600, bot: 'off', auth: 'bypass' }, b: 1, note: 'APIs cannot run a JS challenge, so rate limits instead of bot challenges' },
      { id: 'static', name: 'Static site', v: { ttl: 3600, qs: 'ignore', shield: 'on', bot: 'managed' }, b: 1, note: 'Long TTLs, query strings out of the cache key, origin shield' },
      { id: 'attack', name: 'Under attack', v: { waf: 'block', rl: 300, bot: 'challenge' }, b: 1, note: 'Aggressive: 300/min per IP and a JS challenge on everything' },
      { id: 'strict', name: 'TLS 1.3 only', v: { tls: 'strict', hsts: 'on' }, b: 1, note: 'Drops TLS 1.2 clients' }],
    bind: { reg: 'regbase', api: 'apiedge' }, enforce: {}, rollouts: [], seq: 0, mRef: null, lastEnf: {},
    sel: { group: 'reg', tpl: 'regbase', strat: 'canary', bake: 3, gate: .01, rb: 'on', ack: false, ev: 44, pg: 'all', es: 'canary' } };
  const EDGE_V = { 42: 'v42 · stable (route-maps r17, cipher order 2025-10)', 43: 'v43 · route-map cleanup: removes unused prefix-lists (r18)', 44: 'v44 · HTTP/3 on, cipher order 2026-12' };
  const C = id => S().M.cust.find(c => c.id === id);
  const members = g => S().M.cust.filter(c => g.ids ? g.ids.includes(c.id) : g.f(c));
  const cur = (c, k) => ({ tls: c.tls.profile, hsts: c.tls.hsts ? 'on' : 'off', waf: c.waf.mode, rl: c.waf.rl, bot: c.waf.bot, ttl: c.cache.ttl, qs: c.cache.ignoreQs ? 'ignore' : 'include', auth: c.cache.bypassAuth ? 'bypass' : 'cache', shield: c.cache.shield ? 'on' : 'off' })[k];
  const same = (a, b) => String(a) === String(b);
  function stepsFor(c, k, v) { const id = c.id; return ({ tls: [['tls:profile:' + id, v]], hsts: [['tls:hsts:' + id]], waf: [['waf:mode:' + id, v]], rl: [['waf:rl:' + id, String(v)]], bot: [['waf:bot:' + id, v]], ttl: [['cache:ttl:' + id, String(v)]], qs: [['cache:ignoreqs:' + id]], auth: [['cache:bypassauth:' + id]], shield: [['cache:shield:' + id]] })[k]; }
  function risk(c, k, v) { const M = S().M, eff = k === 'tls' ? (v === 'default' ? M.edge.tlsDefault : v) : null;
    if (k === 'tls') { if (c.id === 'orbital' && eff !== 'compat') return ['high', "Orbital's airport kiosks only speak TLS 1.0: every kiosk would fail the handshake"]; if (c.reg && eff === 'compat') return ['high', 'TLS 1.0 on a regulated customer (PCI DSS / HIPAA finding)']; if (eff === 'strict') return ['low', 'TLS 1.3 only: about 3% of clients (old Android, Java 8) fail']; }
    if (k === 'hsts' && v === 'off') return ['med', 'browsers stop forcing HTTPS for this domain'];
    if (k === 'waf' && v !== 'block') return [v === 'off' ? 'med' : 'low', v === 'off' ? 'no WAF protection at all' : 'log only: attacks are recorded, not stopped'];
    if (k === 'rl') { if (+v === 300 && c.api) return ['med', '300/min per IP throttles busy API clients behind NAT (about 2% false positives)']; if (+v === 0) return ['med', 'no rate limit: floods go straight to origin']; }
    if (k === 'bot' && v === 'challenge') return c.api ? ['high', 'a JS challenge breaks API clients: about 55% of calls would fail'] : ['low', 'a JS challenge adds a short interstitial for about 4% of visitors'];
    if (k === 'ttl') { if (+v === 0) return ['high', 'TTL 0: every request goes to origin']; if (+v < 60 && !c.api) return ['med', 'short TTL: more misses reach the origins']; }
    if (k === 'qs' && v === 'include' && !c.api) return ['med', 'query strings in the cache key: cache-busting clients defeat the cache'];
    if (k === 'auth' && v === 'cache') return ['high', "caches authenticated responses: one user can be served another user's data"];
    if (k === 'shield' && v === 'off') return ['low', 'without the shield, every POP misses to origin separately'];
    return null; }
  // auto-config: what each customer should run, from what it is
  function rec(c) { const t0 = CUST0[c.id] ?? c.ttl;
    return { v: { tls: c.id === 'orbital' ? 'compat' : c.reg ? 'modern' : 'default', hsts: 'on', waf: 'block', rl: c.api ? 600 : 2000, bot: c.api ? 'off' : 'managed', ttl: t0, qs: 'ignore', auth: 'bypass', shield: 'on' },
      why: { tls: c.id === 'orbital' ? 'kiosks need TLS 1.0; move them to their own hostname to retire it' : c.reg ? 'regulated: TLS 1.2 minimum' : 'follows the edge default', rl: c.api ? 'API: rate limit instead of challenges' : 'web: generous per-IP limit', bot: c.api ? 'API clients cannot solve a JS challenge' : 'managed bot rules, no interstitial', ttl: `the TTL ${c.name} set for its content`, auth: 'never cache authenticated responses' } }; }
  function plan(groupId, tplId) {
    const g = D.groups.find(x => x.id === groupId), auto = tplId === 'auto', t = !auto && D.tpls.find(x => x.id === tplId); if (!g || (!auto && !t)) return null;
    const rows = members(g).map(c => { const want = auto ? rec(c).v : t.v, why = auto ? rec(c).why : {}; const diffs = Object.entries(want).filter(([k, v]) => !same(cur(c, k), v)).map(([k, v]) => ({ k, from: cur(c, k), to: v, risk: risk(c, k, v), why: why[k] }));
      const cache = { ...c.cache }; diffs.forEach(d => { if (d.k === 'ttl') cache.ttl = +d.to; if (d.k === 'qs') cache.ignoreQs = d.to === 'ignore'; if (d.k === 'auth') cache.bypassAuth = d.to === 'bypass'; if (d.k === 'shield') cache.shield = d.to === 'on'; });
      const h0 = S().hitOf(c), h1 = S().hitOf({ ...c, cache }), dMiss = c.live.rps * (h0 - h1);
      return { c, diffs, dMiss, steps: diffs.flatMap(d => stepsFor(c, d.k, d.to)), undo: diffs.flatMap(d => stepsFor(c, d.k, d.from)) }; });
    const high = rows.flatMap(r => r.diffs.filter(d => d.risk && d.risk[0] === 'high').map(d => `${r.c.name}: ${d.risk[1]}`));
    return { g, t, auto, rows, high, changes: rows.reduce((a, r) => a + r.diffs.length, 0), dMiss: rows.reduce((a, r) => a + r.dMiss, 0) };
  }
  const log = (r, msg, st = 'info') => r.log.push({ t: S().now(), msg, st });
  function waves(list, strat, size = x => x.live ? x.live.rps : x.cap) { if (!list.length) return []; if (strat === 'all') return [list]; if (strat === 'one') return list.map(x => [x]);
    const s = [...list].sort((a, b) => size(a) - size(b)); return s.length > 1 ? [[s[0]], s.slice(1)] : [s]; }
  function reset() { D.rollouts = []; D.seq = 0; D.mRef = S().M; D.lastEnf = {}; }
  function rollout(p, o = {}) { if (D.mRef !== S().M) reset(); const rows = p.rows.filter(r => r.steps.length); if (!rows.length) return null;
    const r = { id: 'RO-' + (++D.seq), kind: 'cust', name: `${p.auto ? 'Auto-config' : p.t.name} → ${p.g.name}`, gid: p.g.id, by: o.by || 'you', strat: o.strat || 'canary', bake: +o.bake || 3, gate: +o.gate || .01, rb: o.rb !== false, wv: waves(rows.map(x => x.c), o.strat || 'canary').map(w => w.map(c => rows.find(x => x.c === c))), wi: 0, st: 'applying', applied: [], log: [], t0: S().M.t, base: {} };
    log(r, `${rows.length} customers, ${rows.reduce((a, x) => a + x.diffs.length, 0)} changes, ${r.wv.length} wave${r.wv.length > 1 ? 's' : ''}: ${r.wv.map(w => w.map(x => x.c.name).join(', ')).join(' → ')}`);
    D.rollouts.unshift(r); S().log('deploy', 'info', `${r.id} ${r.name}: started (${r.strat})`); return r; }
  function edgeRollout(v, pg, o = {}) { if (D.mRef !== S().M) reset(); const M = S().M, pops = M.pops.filter(p => (pg === 'all' || p.reg === pg) && p.cfg !== +v); if (!pops.length) return null;
    const r = { id: 'RO-' + (++D.seq), kind: 'edge', name: `Edge config v${v} → ${pg === 'all' ? 'all POPs' : S().REGION[pg] + ' POPs'}`, by: o.by || 'you', strat: o.strat || 'canary', bake: +o.bake || 3, gate: +o.gate || .01, rb: o.rb !== false, v: +v,
      wv: waves(pops, o.strat || 'canary').map(w => w.map(p => ({ pop: p.id, prev: p.cfg }))), wi: 0, st: 'applying', applied: [], log: [], t0: M.t, base: {} };
    log(r, `${pops.length} POPs, ${r.wv.length} wave${r.wv.length > 1 ? 's' : ''}: ${r.wv.map(w => w.map(x => x.pop).join(', ')).join(' → ')}`); D.rollouts.unshift(r); S().log('deploy', 'info', `${r.id} ${r.name}: started`); return r; }
  const health = M => { const t = M.cust.reduce((a, c) => a + c.live.rps, 0); return { ok: M.cust.reduce((a, c) => a + c.live.ok * c.live.rps, 0) / t, per: Object.fromEntries(M.cust.map(c => [c.id, { ok: c.live.ok, p95: c.live.p95 }])) }; };
  function doSteps(r, steps) { const M = S().M; M.actor = 'rollout ' + r.id; try { steps.forEach(([id, a]) => S().act(id, a)); } finally { M.actor = null; } }
  function rollback(r, why) { const M = S().M; [...r.applied].reverse().forEach(x => { if (r.kind === 'edge') doSteps(r, [['pop:cfg:' + x.pop, String(x.prev)]]); else doSteps(r, x.undo); });
    r.st = 'rolled back'; log(r, `rolled back ${r.applied.length} ${r.kind === 'edge' ? 'POP' : 'customer'}${r.applied.length === 1 ? '' : 's'}${why ? ': ' + why : ''}`, 'fail'); S().log('deploy', 'warn', `${r.id}: rolled back`); }
  function gateFail(r, M) { const h = health(M);
    if (r.kind === 'edge') { for (const x of r.applied) { const P = M.pops.find(p => p.id === x.pop); if (!P.announce) return `${P.id} stopped announcing the anycast prefix after v${r.v}`; if (P.err > .02) return `${P.id} is failing ${(P.err * 100).toFixed(1)}% of requests`; } if (h.ok < r.base.ok - r.gate) return `success ratio ${(h.ok * 100).toFixed(2)}% vs ${(r.base.ok * 100).toFixed(2)}% before`; return null; }
    for (const x of r.applied) { const b = r.base.per[x.c.id], n = h.per[x.c.id]; if (n.ok < b.ok - r.gate) return `${x.c.name}: success ${(n.ok * 100).toFixed(1)}% vs ${(b.ok * 100).toFixed(1)}% before (gate −${(r.gate * 100).toFixed(0)} pt)`; if (n.p95 > b.p95 * 1.5 + 20) return `${x.c.name}: p95 ${Math.round(n.p95)} ms vs ${Math.round(b.p95)} ms before`; }
    return null; }
  function tick() {
    const M = S().M; if (D.mRef !== M) reset();
    for (const r of D.rollouts) {
      if (r.st === 'applying') { const w = r.wv[r.wi]; r.base = health(M); if (r.kind === 'edge') { w.forEach(x => { doSteps(r, [['pop:cfg:' + x.pop, String(r.v)]]); r.applied.push(x); }); log(r, `wave ${r.wi + 1}/${r.wv.length}: ${w.map(x => x.pop).join(', ')} → v${r.v}`); }
        else { w.forEach(x => { doSteps(r, x.steps); r.applied.push(x); }); log(r, `wave ${r.wi + 1}/${r.wv.length}: ${w.map(x => `${x.c.name} (${x.diffs.map(d => `${d.k} ${d.from}→${d.to}`).join(', ')})`).join('; ')}`); }
        r.st = 'baking'; r.until = M.t + r.bake; continue; }
      if (r.st === 'baking') { const f = gateFail(r, M); if (f) { r.st = 'halted'; log(r, `health gate failed: ${f}`, 'fail'); S().log('deploy', 'err', `${r.id}: halted, ${f}`); if (r.rb) rollback(r, 'automatic'); continue; }
        if (M.t >= r.until) { log(r, `wave ${r.wi + 1} healthy after ${r.bake} min`, 'ok'); r.wi++; if (r.wi >= r.wv.length) { r.st = 'done'; log(r, 'rollout complete', 'ok'); S().log('deploy', 'info', `${r.id}: complete`); } else r.st = r.pause ? 'paused' : 'applying'; } }
    }
    // policy enforcement: correct drift with a canary rollout, every 3 minutes per group
    for (const [gid, on] of Object.entries(D.enforce)) { if (!on || !D.bind[gid]) continue; if (D.rollouts.some(r => r.gid === gid && ['applying', 'baking', 'paused'].includes(r.st))) continue; if ((D.lastEnf[gid] || -9) > M.t - 3) continue;
      const p = plan(gid, D.bind[gid]); if (!p || !p.changes) continue; const risky = p.rows.flatMap(x => x.diffs.filter(d => d.risk && d.risk[0] === 'high')); if (risky.length) { p.rows.forEach(x => { const keep = x.diffs.filter(d => !(d.risk && d.risk[0] === 'high')); x.steps = keep.flatMap(d => stepsFor(x.c, d.k, d.to)); x.undo = keep.flatMap(d => stepsFor(x.c, d.k, d.from)); x.diffs = keep; }); }
      D.lastEnf[gid] = M.t; const r = rollout(p, { by: 'policy enforcer', strat: 'canary', bake: 2 }); if (r) { r.name = `Enforce ${p.t.name} → ${p.g.name}`; if (risky.length) log(r, `${risky.length} high-risk correction${risky.length > 1 ? 's' : ''} left for a human`, 'info'); } }
  }
  function ui(a, arg, data) { const M = S().M; if (D.mRef !== M) reset(); const r = D.rollouts.find(x => x.id === arg);
    if (a === 'sel') Object.assign(D.sel, data);
    if (a === 'deploy') { const p = plan(D.sel.group, D.sel.tpl); if (p && (!p.high.length || D.sel.ack)) { rollout(p, { strat: D.sel.strat, bake: D.sel.bake, gate: D.sel.gate, rb: D.sel.rb !== 'off' }); D.sel.ack = false; } }
    if (a === 'edge') edgeRollout(D.sel.ev, D.sel.pg, { strat: D.sel.es, bake: D.sel.bake, gate: D.sel.gate, rb: D.sel.rb !== 'off' });
    if (a === 'rollback' && r && ['baking', 'paused', 'done', 'halted'].includes(r.st)) rollback(r, 'by you');
    if (a === 'pause' && r) { r.pause = !r.pause; if (!r.pause && r.st === 'paused') r.st = 'applying'; }
    if (a === 'continue' && r && r.st === 'paused') r.st = 'applying';
    if (a === 'bind') { const [g, t] = arg.split('|'); if (t) D.bind[g] = t; else { delete D.bind[g]; delete D.enforce[g]; } }
    if (a === 'enforce') D.enforce[arg] = !D.enforce[arg];
    if (a === 'newgroup') { const ids = M.cust.map(c => c.id).filter(id => data['c_' + id]); if (data.name && ids.length) D.groups.push({ id: 'g' + Date.now().toString(36), name: data.name.slice(0, 40), ids }); }
    if (a === 'newtpl') { const v = {}; KEYS.forEach(([k]) => { if (data[k] != null && data[k] !== '') v[k] = isNaN(+data[k]) || k === 'tls' ? data[k] : +data[k]; }); if (data.name && Object.keys(v).length) D.tpls.push({ id: 't' + Date.now().toString(36), name: data.name.slice(0, 40), v, note: 'your template' }); }
    if (a === 'delgroup') { D.groups = D.groups.filter(g => g.b || g.id !== arg); delete D.bind[arg]; delete D.enforce[arg]; }
    if (a === 'deltpl') { D.tpls = D.tpls.filter(t => t.b || t.id !== arg); Object.keys(D.bind).forEach(g => D.bind[g] === arg && delete D.bind[g]); }
    if (a === 'use') { const [g, t] = arg.split('|'); D.sel.group = g; D.sel.tpl = t; }
    S().emit(); }

  // ---------------------------------------------------------------- view
  function render(K) {
    const M = S().M; if (D.mRef !== M) reset(); const s = D.sel, esc = K.esc, chip = K.chip;
    const o = (v, t, d) => `<option value="${esc(v)}"${same(v, d) ? ' selected' : ''}>${esc(t)}</option>`;
    const rk = r => r ? chip(r[0] + ' risk', r[0] === 'high' ? 'r' : r[0] === 'med' ? 'a' : '') : '';
    const fmtV = (k, v) => k === 'rl' ? (+v ? v + '/min' : 'off') : k === 'ttl' ? v + ' s' : v;
    // groups
    const gRows = D.groups.map(g => { const ms = members(g), tb = D.bind[g.id], p = tb && plan(g.id, tb), drift = p ? p.changes : 0;
      return `<tr><td><b>${esc(g.name)}</b>${g.b ? '' : ` <button type="button" class="lnk" data-dep="delgroup" data-arg="${g.id}">delete</button>`}<div class="dpm">${ms.map(c => `<span>${esc(c.name)}</span>`).join('')}</div></td>
        <td><select data-depbind="${g.id}" aria-label="Policy for ${esc(g.name)}"><option value="">none</option>${D.tpls.map(t => o(t.id, t.name, tb)).join('')}</select></td>
        <td>${tb ? (drift ? `<span class="tr">${drift} setting${drift > 1 ? 's' : ''} drifted</span><br><small>${p.rows.filter(r => r.diffs.length).map(r => esc(r.c.name)).join(', ')}</small>` : '<span class="tg">in policy</span>') : '<small>—</small>'}</td>
        <td>${tb ? `<button type="button" class="mtog" data-dep="enforce" data-arg="${g.id}" aria-pressed="${!!D.enforce[g.id]}"><i></i>Enforce</button> ${drift ? `<button type="button" class="sm" data-dep="use" data-arg="${g.id}|${tb}">Plan</button>` : ''}` : ''}</td></tr>`; });
    const newG = `<form class="dpf" data-depform="newgroup"><label><span>New group</span><input name="name" placeholder="e.g. EU customers" maxlength="40"></label><fieldset><legend>Members</legend>${M.cust.map(c => `<label class="ck"><input type="checkbox" name="c_${c.id}"> ${esc(c.name)}</label>`).join('')}</fieldset><button type="submit" class="sm">Create group</button></form>`;
    // templates
    const tRows = D.tpls.map(t => `<tr><td><b>${esc(t.name)}</b>${t.b ? '' : ` <button type="button" class="lnk" data-dep="deltpl" data-arg="${t.id}">delete</button>`}<br><small>${esc(t.note || '')}</small></td><td>${Object.entries(t.v).map(([k, v]) => `<span class="dpkv"><i>${esc(KL[k])}</i> ${esc(fmtV(k, v))}</span>`).join('')}</td></tr>`);
    const newT = `<form class="dpf" data-depform="newtpl"><label><span>New template</span><input name="name" placeholder="e.g. Holiday peak" maxlength="40"></label>${KEYS.map(([k, n, vs]) => `<label><span>${esc(n)}</span><select name="${k}"><option value="">keep</option>${vs.map(v => o(v, fmtV(k, v), null)).join('')}</select></label>`).join('')}<button type="submit" class="sm">Create template</button></form>`;
    // plan
    const p = plan(s.group, s.tpl);
    const pTbl = p ? (p.changes ? K.tbl(['Customer', 'Setting', 'Now', 'After', 'Risk'], p.rows.flatMap(r => r.diffs.map((d, i) => `<tr><td>${i ? '' : `<b>${esc(r.c.name)}</b>${r.dMiss > 1 ? `<br><small class="ta">+${num(r.dMiss)} misses/s to origin</small>` : r.dMiss < -1 ? `<br><small class="tg">${num(r.dMiss)} misses/s</small>` : ''}`}</td><td>${esc(KL[d.k])}</td><td>${esc(fmtV(d.k, d.from))}</td><td><b>${esc(fmtV(d.k, d.to))}</b>${d.why ? `<br><small>${esc(d.why)}</small>` : ''}</td><td>${rk(d.risk)}${d.risk ? `<br><small>${esc(d.risk[1])}</small>` : ''}</td></tr>`))) : `<p class="msub">Nothing to change: every customer in ${esc(p.g.name)} already matches.</p>`) : '';
    const wv = p && p.changes ? waves(p.rows.filter(r => r.steps.length).map(r => r.c), s.strat) : [];
    const deployBox = p && p.changes ? `<div class="dpsum"><span><b>${p.changes}</b> change${p.changes > 1 ? 's' : ''} on <b>${p.rows.filter(r => r.diffs.length).length}</b> customer${p.rows.filter(r => r.diffs.length).length > 1 ? 's' : ''}</span><span>origin misses ${p.dMiss >= 0 ? '+' : ''}${num(p.dMiss)} req/s</span><span>waves: ${wv.map(w => w.map(c => esc(c.name)).join(', ')).join(' → ')}</span></div>
      ${p.high.length ? `<div class="dphi"><b>Guardrail: ${p.high.length} high-risk change${p.high.length > 1 ? 's' : ''}</b><ul>${p.high.map(h => `<li>${esc(h)}</li>`).join('')}</ul><label class="ck"><input type="checkbox" data-depack="1"${s.ack ? ' checked' : ''}> I understand; deploy anyway</label></div>` : ''}
      <div class="mrow"><button type="button" class="hot" data-dep="deploy"${p.high.length && !s.ack ? ' disabled' : ''}>Deploy ${p.auto ? 'auto-config' : esc(p.t.name)} to ${esc(p.g.name)}</button></div>` : '';
    const ctl = `<div class="dpctl"><label><span>Group</span><select data-depsel="group">${D.groups.map(g => o(g.id, g.name, s.group)).join('')}</select></label><label><span>Config</span><select data-depsel="tpl">${o('auto', 'Auto-config (recommended per customer)', s.tpl)}${D.tpls.map(t => o(t.id, t.name, s.tpl)).join('')}</select></label>
      <label><span>Strategy</span><select data-depsel="strat">${o('canary', 'canary: smallest first, then the rest', s.strat)}${o('one', 'one customer at a time', s.strat)}${o('all', 'all at once', s.strat)}</select></label><label><span>Bake each wave</span><select data-depsel="bake">${[1, 3, 5, 10].map(n => o(n, n + ' min', s.bake)).join('')}</select></label>
      <label><span>Health gate</span><select data-depsel="gate">${[[.005, 'success −0.5 pt'], [.01, 'success −1 pt'], [.03, 'success −3 pt']].map(([v, t]) => o(v, t, s.gate)).join('')}</select></label><label><span>On failure</span><select data-depsel="rb">${o('on', 'roll back automatically', s.rb)}${o('off', 'halt and wait for me', s.rb)}</select></label></div>`;
    // edge config
    const popT = K.tbl(['POP', 'Region', 'Config', 'Anycast', 'Load'], M.pops.map(P => `<tr><td><b>${P.id}</b> <small>${esc(P.city)}</small></td><td>${esc(S().REGION[P.reg])}</td><td>v${P.cfg}</td><td>${P.announce ? '<span class="tg">announced</span>' : '<span class="tr">withdrawn</span>'}</td><td class="num">${Math.round(P.util * 100)}%</td></tr>`));
    const edge = `<div class="dpctl"><label><span>Version</span><select data-depsel="ev">${Object.entries(EDGE_V).map(([v, t]) => o(v, t, s.ev)).join('')}</select></label><label><span>POPs</span><select data-depsel="pg">${o('all', 'all POPs', s.pg)}${Object.entries(S().REGION).map(([k, n]) => o(k, n, s.pg)).join('')}</select></label><label><span>Strategy</span><select data-depsel="es">${o('canary', 'canary POP first, then the rest', s.es)}${o('one', 'one POP at a time', s.es)}${o('all', 'all at once', s.es)}</select></label><button type="button" class="hot" data-dep="edge">Push v${s.ev}</button></div>${popT}`;
    // rollouts
    const ro = D.rollouts.map(r => { const done = r.wi, tot = r.wv.length;
      return `<div class="dpro st-${r.st.replace(' ', '-')}"><div class="dproh"><b>${r.id}</b><span>${esc(r.name)}</span>${chip(r.st, r.st === 'done' ? 'g' : /halted|rolled/.test(r.st) ? 'r' : 'a')}<small>by ${esc(r.by)} · ${r.strat} · bake ${r.bake} min</small>
        <span class="dprb">${['baking', 'applying', 'paused'].includes(r.st) ? `<button type="button" class="sm" data-dep="pause" data-arg="${r.id}">${r.pause ? 'Resume auto-advance' : 'Pause between waves'}</button>` : ''}${r.st === 'paused' ? `<button type="button" class="sm hot" data-dep="continue" data-arg="${r.id}">Next wave</button>` : ''}${['baking', 'paused', 'done', 'halted'].includes(r.st) && r.applied.length ? `<button type="button" class="sm danger" data-dep="rollback" data-arg="${r.id}">Roll back</button>` : ''}</span></div>
        <ol class="dpw">${r.wv.map((w, i) => `<li class="${i < done ? 'd' : i === done && r.st === 'baking' ? 'c' : ''}${/halted|rolled/.test(r.st) && i === Math.min(done, tot - 1) ? ' x' : ''}">${w.map(x => esc(x.c ? x.c.name : x.pop)).join(', ')}${i === done && r.st === 'baking' ? ` <small>${Math.max(0, r.until - M.t)} min</small>` : ''}</li>`).join('')}</ol>
        <ol class="lptl">${r.log.map(l => `<li class="k-${l.st}"><time>${l.t}</time><b>${r.id}</b><span>${esc(l.msg)}</span></li>`).join('')}</ol></div>`; }).join('') || '<p class="msub">No rollouts yet.</p>';
    return `<div class="mlh"><h2>Deploy</h2><p>Change edge config for many customers at once. Pick a group and a template (or let auto-config recommend settings per customer), read the plan and its risks, then roll it out in waves: each wave bakes behind a health gate and a failure rolls everything back. Bind a template to a group as a policy to see drift, and turn on Enforce to correct drift automatically.</p></div>
      ${K.card('Plan and deploy', ctl + pTbl + deployBox, { cls: 'wide' })}
      ${K.card('Rollouts', ro)}
      <div class="mgrid2">${K.card('Groups and policies', K.tbl(['Group', 'Policy', 'Drift', ''], gRows) + newG)}${K.card('Templates', K.tbl(['Template', 'Settings'], tRows) + newT)}</div>
      ${K.card('Edge config (routers and edge software, per POP)', edge, { sub: 'Pushes go through the same waves and health gate. A POP that stops announcing anycast or starts failing requests halts the rollout.' })}`;
  }
  function init() { if (!window.NetSim || !NetSim.onTick) return setTimeout(init, 50); NetSim.M.cust.forEach(c => CUST0[c.id] = c.cache.ttl); NetSim.onTick(tick); window.NetDeploy = { D, plan, rollout, edgeRollout, render, ui, rec, tick, EDGE_V, KEYS }; }
  init();
})();
