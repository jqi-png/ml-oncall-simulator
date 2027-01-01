/* Area XVI · NET deck: the network engineer's view.
 * Overview · Customers & CDNs · Edge & BGP · DNS · Security · Customer data · Network (routers, switches, servers: net/netui.js) · Console
 * Built on the ML deck's kit (charts, cards, controls); state lives in window.NetSim.
 */
(() => {
  let K, root, pane, tab = 'world', view = { cust: 'northwind', zone: 'helios-pay.example', feed: 'nw-sftp' }, lastHtml = '', lastT = 0, fadeNext = true, down = false, started = false, prevSpeed = 1;
  const S = () => window.NetSim, CUSTC = { northwind: '#6cf0ff', helios: '#9b8cff', kestrel: '#7ee0a1', orbital: '#ffc46b', marlow: '#ff9bd2', quanta: '#58d6c9' };
  const TABS = [
    ['world', 'Universe', 'M12 12m-2 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 12m-6 0a6 3 0 1 0 12 0 6 3 0 1 0-12 0M19 5h.01M5 19h.01M20 17h.01'],
    ['overview', 'Overview', 'M3 12h4l3-8 4 16 3-8h4'],
    ['cust', 'Customers & CDNs', 'M4 20v-2a5 5 0 0 1 5-5h0a5 5 0 0 1 5 5v2M9 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 11a2.5 2.5 0 1 0 0-5M20 20v-1.5a4 4 0 0 0-3-3.9'],
    ['edge', 'Edge & BGP', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18'],
    ['dns', 'DNS', 'M4 6h16M4 12h16M4 18h10M18 16l2 2-2 2'],
    ['sec', 'Security', 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4'],
    ['tun', 'Tunnels & proxy', 'M3 12c3-5 15-5 18 0M3 12c3 5 15 5 18 0M7 12h10M17 9l3 3-3 3'],
    ['ingest', 'Customer data', 'M4 6h10M4 12h16M4 18h7m9-12-3 3 3 3'],
    ['net', 'Network', 'M5 5h4v4H5zM15 5h4v4h-4zM10 15h4v4h-4zM7 9v3h10V9M12 12v3'],
    ['deploy', 'Deploy', 'M12 3v12M7 10l5 5 5-5M4 15v4h16v-4'],
    ['agents', 'Agents', 'M12 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM5 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM19 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM12 10v3M12 13l-6 3M12 13l6 3'],
    ['sim', 'Simulate', 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6'],
    ['con', 'Console', 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5']];

  const pctS = (v, d = 1) => K.pct(v, d);
  const st = s => K.chip(s, { ok: 'g', valid: 'g', up: 'g', advertised: 'g', healthy: 'g', 'catching up': 'c', degraded: 'a', paused: 'a', drained: 'a', failing: 'r', expired: 'r', down: 'r', withdrawn: 'r', unhealthy: 'r', http: 'r', public: 'r' }[s] || '');
  const uib = (name, label, o = {}) => `<button type="button" data-ui="${K.esc(name)}"${o.arg != null ? ` data-arg="${K.esc(o.arg)}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.pressed != null ? ` aria-pressed="${!!o.pressed}"` : ''}>${label}</button>`;
  const usel = (name, val, opts, label) => `<label class="ms">${label ? `<span>${K.esc(label)}</span>` : ''}<select data-ui="${K.esc(name)}">${opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${K.esc(v)}"${String(v) === String(val) ? ' selected' : ''}>${K.esc(t)}</option>`; }).join('')}</select></label>`;
  const agg = M => { const L = M.cust.reduce((a, c) => a + c.live.rps, 0) || 1; return { rps: M.cust.reduce((a, c) => a + c.live.rps + c.atk, 0), ok: M.cust.reduce((a, c) => a + c.live.ok * c.live.rps, 0) / L, hit: M.cust.reduce((a, c) => a + c.live.hit * c.live.rps, 0) / L, p95: M.cust.reduce((a, c) => a + c.live.p95 * c.live.rps, 0) / L, blocked: M.cust.reduce((a, c) => a + c.live.blocked, 0) }; };
  const okH = M => { const n = M.cust[0].h.ok.length; return Array.from({ length: n }, (_, i) => [i, M.cust.reduce((a, c) => a + (c.h.ok[i] ?? 1) * c.rps, 0) / M.cust.reduce((a, c) => a + c.rps, 0)]); };

  // ------------------------------------------------------------ world map: POPs, origins, anycast catchments
  const ORIG = { 'us-east': [32, -84], 'us-west': [46, -124], 'eu-west': [54, -9] }, OLBL = { 'us-east': 'start', 'us-west': 'end', 'eu-west': 'end' }, PLBL = { lhr: ['end', -6], fra: ['start', 6], ord: ['end', -4], iad: ['start', 4], nrt: ['start', 6], syd: ['start', 6] };
  const CLIENT = { na: [42, -98], eu: [49, 12], ap: [20, 122] };
  function worldMap(M, h = 250) { return `<div class="nglobe" style="height:${Math.round(h * 1.5)}px">${worldMapSvg(M, h)}</div>`; }
  let globeP = null; function attachGlobe() { const host = pane.querySelector('.nglobe'); if (!host) return; globeP = globeP || import('./globe.js'); globeP.then(m => { const h2 = pane.querySelector('.nglobe'); if (h2) m.attach(h2); }).catch(() => {}); }
  function worldMapSvg(M, h = 250) {
    const W = 760, H = h, X = lon => (lon + 170) / 340 * W, Y = lat => (72 - lat) / 120 * H;
    let g = '';
    for (let lon = -150; lon <= 170; lon += 20) g += `<line x1="${X(lon)}" x2="${X(lon)}" y1="0" y2="${H}" class="ng"/>`;
    for (let lat = -40; lat <= 70; lat += 20) g += `<line x1="0" x2="${W}" y1="${Y(lat)}" y2="${Y(lat)}" class="ng"/>`;
    for (const [r, [la, lo]] of Object.entries(CLIENT)) g += `<circle cx="${X(lo)}" cy="${Y(la)}" r="${h / 5}" class="ncl"/><text x="${X(lo)}" y="${Y(la) - h / 5 - 4}" class="nct">${S().REGION[r]} clients</text>`;
    // catchment arcs: client region → POPs they land on
    for (const r of Object.keys(CLIENT)) { const [la, lo] = CLIENT[r]; for (const s of popShares(r)) { const P = M.pops.find(p => p.id === s.p), x1 = X(lo), y1 = Y(la), x2 = X(P.lon), y2 = Y(P.lat), mx = (x1 + x2) / 2, my = Math.min(y1, y2) - Math.abs(x2 - x1) * .18 - 6, far = P.reg !== r;
      g += `<path d="M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}" class="narc${far ? ' far' : ''}" style="stroke-width:${(.6 + s.w * 3).toFixed(1)}"/>`; } }
    // POP → origin
    for (const P of M.pops) { if (!P.announce) continue; const pref = { na: ['us-east', 'us-west'], eu: ['eu-west'], ap: ['us-west'] }[P.reg]; for (const o of pref) { const O = M.origins.find(x => x.id === o), [la, lo] = ORIG[o]; g += `<line x1="${X(P.lon)}" y1="${Y(P.lat)}" x2="${X(lo)}" y2="${Y(la)}" class="nol${O.err > .01 ? ' bad' : ''}"/>`; } }
    for (const O of M.origins) { const [la, lo] = ORIG[O.id], u = O.util, c = !O.up ? '#ff6b7f' : u > 1 ? '#ff6b7f' : u > .85 ? '#ffc46b' : '#7ee0a1';
      g += `<rect x="${X(lo) - 7}" y="${Y(la) - 7}" width="14" height="14" rx="2" fill="none" stroke="${c}" stroke-width="2"/><text x="${X(lo) + (OLBL[O.id] === 'end' ? -11 : 11)}" y="${Y(la) + 4}" class="nlbl o" text-anchor="${OLBL[O.id]}">${O.id} ${O.up ? Math.round(u * 100) + '%' : 'DOWN'}</text>`; }
    for (const P of M.pops) { const u = P.util || 0, r = 4 + Math.sqrt(P.load / 400), c = !P.announce ? '#ff6b7f' : P.drained ? '#8aa' : u > 1 ? '#ff6b7f' : u > .85 ? '#ffc46b' : '#6cf0ff';
      g += `<circle cx="${X(P.lon)}" cy="${Y(P.lat)}" r="${r.toFixed(1)}" fill="${P.announce ? c : 'none'}" fill-opacity=".85" stroke="${c}" stroke-width="${P.announce ? 1 : 2}" ${P.announce ? `style="filter:drop-shadow(0 0 6px ${c})"` : 'stroke-dasharray="3 2"'}/><text x="${X(P.lon) + (PLBL[P.id] ? PLBL[P.id][1] : 0)}" y="${Y(P.lat) - r - 4}" class="nlbl" text-anchor="${PLBL[P.id] ? PLBL[P.id][0] : 'middle'}">${P.id.toUpperCase()}${P.announce ? '' : ' ✕'}</text>`; }
    return `<svg class="nmap" viewBox="0 0 ${W} ${H}" role="img" aria-label="Edge map: POPs, client catchments and origin regions">${g}</svg>`;
  }
  const popShares = reg => S().popShares(reg);

  // ------------------------------------------------------------ tabs
  function overview(M) {
    const A = agg(M), certs = M.cust.filter(c => c.cert.st !== 'valid' || c.cert.exp < 14).length, feedsBad = M.feeds.filter(f => f.st === 'failing').length, sf = M.dnssec.broken ? .3 : 0, omax = M.origins.reduce((a, b) => b.util > a.util ? b : a);
    const k = [K.kpi('Edge availability', pctS(A.ok, 2), { bad: A.ok < .97, warn: A.ok < .995, sub: 'legit requests served, all customers', spark: K.spark(okH(M), A.ok < .97 ? K.C.rd : K.C.cy) }),
      K.kpi('Edge requests', K.num(A.rps) + '/s', { sub: `${M.pops.filter(p => p.announce).length} of 8 POPs announcing`, warn: A.blocked > 1000, tab: 'edge' }),
      K.kpi('Cache hit ratio', pctS(A.hit, 0), { warn: A.hit < .65, sub: 'weighted by requests', tab: 'cust' }),
      K.kpi('p95 latency', Math.round(A.p95) + ' ms', { bad: A.p95 > 250, warn: A.p95 > 150 }),
      K.kpi('Busiest origin', `${omax.id} ${Math.round(omax.util * 100)}%`, { bad: omax.util > 1 || M.origins.some(o => !o.up), warn: omax.util > .85, sub: M.origins.map(o => `${o.id} ${o.up ? Math.round(o.util * 100) + '%' : 'down'}`).join(' · '), tab: 'edge' }),
      K.kpi('Attack traffic blocked', K.num(A.blocked) + '/s', { warn: A.blocked > 0, sub: 'WAF, rate limits, bot rules', tab: 'sec' }),
      K.kpi('DNS', sf ? 'SERVFAIL 30%' : 'resolving', { bad: !!sf || M.cust.some(c => c.dnsWrong > .05), sub: M.cust.some(c => c.dnsWrong > .05) ? 'stale answers cached at resolvers' : 'DNSSEC ' + (M.dnssec.broken ? 'broken' : 'valid'), tab: 'dns' }),
      K.kpi('Certificates', certs ? `${certs} need attention` : 'all valid', { bad: M.cust.some(c => c.cert.st !== 'valid'), warn: certs > 0, sub: M.cust.length + ' customer domains', tab: 'sec' }),
      K.kpi('Customer data feeds', feedsBad ? `${feedsBad} failing` : 'all flowing', { bad: feedsBad > 0, sub: M.feeds.length + ' feeds into the lake', tab: 'ingest' })];
    const grid = M.cust.map(c => `<button type="button" class="ncu${c.live.ok < .97 ? ' bad' : c.live.ok < .995 || c.cert.st !== 'valid' ? ' warn' : ''}" data-ui="cust" data-arg="${c.id}" style="--cc:${CUSTC[c.id]}"><b>${K.esc(c.name)}</b><span>${K.esc(c.cdn)}</span><span class="ncum"><i>${pctS(c.live.ok, 1)}</i><i>${Math.round(c.live.p95)} ms</i><i>hit ${pctS(c.live.hit, 0)}</i></span>${K.spark(c.h.ok.map((v, i) => [i, v]), c.live.ok < .97 ? K.C.rd : CUSTC[c.id], { y0: Math.min(.9, ...c.h.ok), y1: 1 })}</button>`).join('');
    const logs = M.log.slice(-14).reverse().map(l => `<li class="l-${l.lvl}"><time>${l.t}</time><b>${K.esc(l.src)}</b><span>${K.esc(l.msg)}</span></li>`).join('');
    const intro = M.scen ? '' : K.card('A quiet day on the NET deck', `<p>You run the edge for six customers. Each has its own CDN distribution on the anycast network (their domain, certificate, cache rules and WAF), served from eight POPs, with cache misses going to three shared origin regions. You also own DNS and the pipes customers send data through.</p><ul class="mul"><li><b>Customers & CDNs</b>: every customer's distribution, and the portal view they see.</li><li><b>Console</b>: dig, curl, openssl, traceroute, the BGP looking glass, and the feed logs.</li><li>Pick an incident above, or change anything and watch what happens.</li></ul>`);
    return `<div class="mkg">${k.join('')}</div>${intro}${K.card('Edge', worldMap(M), { sub: 'Arcs show where each region\'s clients land by anycast (red: far from home). Circles are POPs (size = load), squares the origin regions.', cls: 'wide' })}<div class="mgrid2">${K.card('Customers', `<div class="ncug">${grid}</div>`)}${K.card('Event stream', `<ul class="mlog">${logs}</ul>`)}</div>`;
  }

  function customers(M) {
    const c = M.cust.find(x => x.id === view.cust) || M.cust[0], E = S().effTls(c), T = S().dnsTarget(c);
    const list = `<div class="nclist">${M.cust.map(x => `<button type="button" data-ui="cust" data-arg="${x.id}" aria-pressed="${x.id === c.id}" style="--cc:${CUSTC[x.id]}"><i></i>${K.esc(x.name)}<small>${pctS(x.live.ok, 1)}</small></button>`).join('')}</div>`;
    const head = `<div class="mrh"><div><h2 style="color:${CUSTC[c.id]}">${K.esc(c.name)}</h2><p>${K.esc(c.kind)} · ${c.plan}${c.reg ? ' · regulated' : ''}</p></div><div class="mrs">${st(c.live.ok > .995 ? 'ok' : c.live.ok > .97 ? 'degraded' : 'failing')}<b>${pctS(c.live.ok, 2)}</b><span>available · ${Math.round(c.live.p95)} ms p95 · ${K.num(c.live.rps)} req/s</span></div></div>`;
    const dist = K.tbl(['', ''], [['Custom domain', `<code>${c.domain}</code>`], ['CDN hostname', `<code>${c.cdn}</code> → anycast 198.51.100.10`], ['DNS', c.hosted ? `hosted by us (zone ${c.zone}) ${T.good ? st('ok') : st('failing')}` : 'hosted by the customer: CNAME to the CDN hostname'], ...(c.dnsWrong > .01 ? [['Resolvers with a stale answer', `<span class="tr">${pctS(c.dnsWrong, 0)}</span> (cached up to ${K.num(c.badTTL)} s)`]] : []), ['Origin', 'shared api-gw: us-east, us-west, eu-west (health-checked)'], ['Traffic by region', Object.entries(c.geo).filter(([, v]) => v).map(([r, v]) => `${S().REGION[r]} ${pctS(v, 0)}`).join(' · ')]].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`), { cls: 'tight nkv' });
    const tls = `${K.tbl(['', ''], [['Certificate', `${st(c.cert.st)} ${K.esc(c.cert.issuer)} · ${c.cert.st === 'valid' ? 'expires in ' + Math.round(c.cert.exp) + ' days' : c.cert.st === 'expired' ? 'expired' : 'TLS off'}${c.cert.pending ? ' · issuing…' : ''}${c.cert.upload ? ' · waiting for the customer\'s certificate' : ''}`], ...(c.cert.err ? [['Renewal', `<span class="tr">${K.esc(c.cert.err)}</span>`]] : []), ['Effective profile', `${E} (${S().PROFILES[E].min}+, grade ${S().PROFILES[E].grade})${c.tls.profile === 'default' ? ' · inherited from the edge default' : ''}`]].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`), { cls: 'tight nkv' })}
      <div class="mctl">${K.sel('tls:profile:' + c.id, c.tls.profile, [['default', `edge default (${M.edge.tlsDefault})`], ['strict', 'strict (TLS 1.3)'], ['modern', 'modern (TLS 1.2+)'], ['compat', 'compat (TLS 1.0+)']], 'TLS profile')}${K.tog('tls:hsts:' + c.id, c.tls.hsts, 'HSTS')}${K.tog('tls:mtls:' + c.id, c.tls.mtls, 'Client certificates (mTLS)')}</div>
      <div class="mrow">${K.btn('cert:renew:' + c.id, 'Renew certificate', { cls: 'sm' })}${K.btn('cert:upload:' + c.id, 'Ask for their own certificate', { cls: 'sm' })}${K.btn('cert:http:' + c.id, 'Serve over plain HTTP', { cls: 'sm danger' })}</div>`;
    const cache = `<div class="mctl">${K.sel('cache:ttl:' + c.id, c.cache.ttl, [[0, 'no caching'], [30, '30 s'], [60, '1 min'], [300, '5 min'], [600, '10 min'], [3600, '1 hour'], [86400, '1 day']], 'Default TTL')}${K.tog('cache:ignoreqs:' + c.id, c.cache.ignoreQs, 'Ignore query strings in the cache key')}${K.tog('cache:bypassauth:' + c.id, c.cache.bypassAuth, 'Bypass cache for authenticated requests')}${K.tog('cache:shield:' + c.id, c.cache.shield, 'Origin shield')}</div>
      <p class="msub">Cache key: <code>host + path${c.cache.ignoreQs ? '' : ' + full query string'}${c.cache.bypassAuth ? '' : ' (cookies and Authorization not in the key)'}</code>${c.leaked > 0 ? ` · <span class="tr">${K.num(c.leaked)} personal responses served from cache</span>` : ''}${c.priv > 0 && c.cache.bypassAuth ? ` · <span class="ta">cached private objects expire in ${Math.ceil(c.priv)} min</span>` : ''}</p>
      ${K.chart([{ name: 'hit ratio', data: c.h.hit.map((v, i) => [i, v]), color: K.C.gr, fill: true }], { h: 90, y0: 0, y1: 1, xl: false, fmt: v => pctS(v, 0) })}<div class="mrow">${K.btn('cache:purge:' + c.id, 'Purge this distribution', { cls: 'sm' })}</div>`;
    const atk = c.atk > 0, sig = c.waf.sigs.includes('matchmake-flood');
    const waf = `<div class="mctl">${K.seg('waf:mode:' + c.id, c.waf.mode, [['off', 'off'], ['detect', 'detect'], ['block', 'block']], 'WAF')}${K.sel('waf:rl:' + c.id, c.waf.rl, [[0, 'off'], [2000, '2,000 / min / IP'], [600, '600 / min / IP'], [300, '300 / min / IP']], 'Rate limit')}${K.sel('waf:bot:' + c.id, c.waf.bot, [['off', 'off'], ['managed', 'managed (score-based)'], ['challenge', 'JavaScript challenge']], 'Bot management')}${K.tog('waf:ua:' + c.id, c.waf.ua, 'Under-attack mode')}</div>
      ${K.tbl(['Top request signatures', 'Share', ''], [...(atk ? [`<tr class="hot"><td><code>GET /api/v2/matchmake?x=&lt;random&gt;</code> · UA Go-http-client/1.1 · no cookies · 3,900 IPs</td><td>${pctS(c.atk / (c.atk + c.live.rps), 0)}</td><td>${sig ? K.chip('blocked', 'g') : K.btn('waf:sig:' + c.id, 'Block signature', { arg: 'matchmake-flood', cls: 'sm hot' })}</td></tr>`] : []), `<tr><td><code>GET /*</code> browsers and apps</td><td>${atk ? pctS(c.live.rps / (c.atk + c.live.rps), 0) : '100%'}</td><td></td></tr>`], { cls: 'tight' })}
      <p class="msub">${atk ? `Attack ${K.num(c.atk)}/s · blocked ${K.num(c.live.blocked)}/s · reaching origin ${K.num(c.live.pass)}/s · ` : ''}legit requests lost to WAF rules: <span class="${c.live.fp > .01 ? 'tr' : ''}">${pctS(c.live.fp, 1)}</span></p>
      <div class="mrow">${K.btn('waf:nullroute:' + c.id, c.waf.nullroute ? 'Remove null route' : 'Null-route this customer', { cls: 'sm danger' })}${K.btn('notify:' + c.id, 'Notify the customer', { cls: 'sm' })}</div>`;
    const portal = `<div class="nportal"><div class="nph"><b>portal.area16.net</b><span>signed in as ${K.esc(c.name)} admin · API token scoped to <code>${c.cdn.split('.')[0]}</code>: cdn:purge, analytics:read, logs:read</span></div>
      <div class="mkg nsm">${K.kpi('Requests', K.num(c.live.rps) + '/s')}${K.kpi('Served from cache', pctS(c.live.hit, 0))}${K.kpi('Errors', pctS(1 - c.live.ok, 2), { bad: c.live.ok < .97 })}${K.kpi('Bandwidth', (c.live.rps * (c.id === 'quanta' ? 2.4 : c.id === 'kestrel' ? .9 : .06) * 8 / 1000).toFixed(1) + ' Gbps')}</div>
      <p class="msub">Setup: point <code>${c.domain}</code> at <code>${c.cdn}</code> (CNAME). Certificates renew automatically by DNS-01 through <code>_acme-challenge</code>. Logs stream to their bucket every 60 s.</p><div class="mrow">${K.btn('cache:purge:' + c.id, 'Purge (as the customer)', { cls: 'sm' })}</div></div>`;
    const feeds = M.feeds.filter(f => f.cust === c.id).map(f => `<tr><td>${f.kind}</td><td><code>${K.esc(f.ep)}</code></td><td>${st(f.st)}</td><td>${uib('feed', 'Open', { arg: f.id, cls: 'sm' })}</td></tr>`);
    return `<div class="nsplit">${list}<div>${head}
      <div class="mgrid2">${K.card('Distribution', dist)}${K.card('TLS and certificate', tls)}</div>
      <div class="mgrid2">${K.card('Cache', cache)}${K.card('WAF and rate limits', waf)}</div>
      <div class="mgrid2">${K.card('What ' + K.esc(c.name) + ' sees', portal, { sub: 'Each customer manages their own CDN through the portal and a scoped API token.' })}${K.card('Their data feeds', feeds.length ? K.tbl(['Kind', 'Endpoint', 'Status', ''], feeds, { cls: 'tight' }) : '<p class="msub">No feeds.</p>')}</div></div></div>`;
  }

  function edge(M) {
    const pops = K.tbl(['POP', 'City', 'BGP', 'Load', 'Utilisation', 'Router config', ''], M.pops.map(p => `<tr class="${!p.announce || p.util > 1 ? 'hot' : ''}"><td><b>${p.id.toUpperCase()}</b></td><td>${p.city}</td><td>${st(p.announce ? (p.drained ? 'drained' : 'advertised') : 'withdrawn')}</td><td>${K.num(p.load)}/s</td><td>${K.bar(p.util * 100, 100, p.util > 1 ? K.C.rd : p.util > .85 ? K.C.am : K.C.cy)} ${Math.round(p.util * 100)}%</td><td>v${p.cfg}${p.cfg > 42 ? ' <span class="ta">(today)</span>' : ''}</td><td>${p.cfg > 42 ? K.btn('bgp:rollback:' + p.id, 'Roll back to v42', { cls: 'sm hot' }) : ''}${K.btn('pop:drain:' + p.id, p.drained ? 'Undrain' : 'Drain', { cls: 'sm' })}${K.btn('bgp:announce:' + p.id, p.announce ? 'Withdraw' : 'Announce', { cls: 'sm' })}</td></tr>`), { cls: 'tight' });
    const org = K.tbl(['Origin', 'State', 'Health check', 'Weight', 'Load', 'Capacity', ''], M.origins.map(o => `<tr class="${!o.up || o.util > 1 ? 'hot' : ''}"><td><b>${o.id}</b> <small>${o.ip}</small></td><td>${st(o.up ? (o.util > 1 ? 'degraded' : 'healthy') : 'down')}</td><td>${K.tog('origin:hc:' + o.id, o.hc, o.hc ? (o.up ? 'passing' : 'failing: removed') : 'PAUSED')}</td><td>${K.sel('origin:w:' + o.id, o.w, [[0, '0 (drained)'], [.5, '0.5'], [1, '1']])}</td><td>${K.bar(Math.min(150, o.util * 100), 150, o.util > 1 ? K.C.rd : o.util > .85 ? K.C.am : K.C.gr)} ${Math.round(o.util * 100)}%</td><td>${K.num(o.cap)}/s</td><td>${K.btn('origin:scale:' + o.id, 'Scale +50%', { cls: 'sm' })}</td></tr>`), { cls: 'tight' });
    const lat = K.chart(M.origins.map((o, i) => ({ name: o.id, data: o.hist.map((v, j) => [j, v]), color: [K.C.cy, K.C.vi, K.C.gr][i] })), { h: 120, y0: 0, ref: 1, refl: 'capacity', xl: false, fmt: v => pctS(v, 0) });
    return `${K.card('Anycast edge', worldMap(M, 300), { sub: `Every POP announces ${'198.51.100.0/24'}; each region\'s clients land on the nearest announcing POP. Withdraw or drain one and watch them move.`, cls: 'wide' })}
      ${K.card('POPs and BGP', pops)}<div class="mgrid2">${K.card('Origin regions', org, { sub: 'Shared by every customer. Cache misses and uncacheable attack traffic land here.' })}${K.card('Origin utilisation', lat)}</div>`;
  }

  function dns(M) {
    const zs = Object.keys(M.zones), Z = M.zones[view.zone] || M.zones[zs[0]];
    const rows = Z.records.map(r => `<tr data-rid="${r.id}"><td><code>${K.esc(r.name)}</code></td><td>${r.type}</td><td><input class="nin" data-f="value" value="${K.esc(r.value)}" aria-label="value of ${K.esc(r.name)} ${r.type}"></td><td><select data-f="ttl" aria-label="TTL">${[60, 300, 3600, 86400].concat([r.ttl]).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b).map(v => `<option value="${v}"${v === r.ttl ? ' selected' : ''}>${v}</option>`).join('')}</select></td><td><small>${K.esc(r.note)}</small></td><td>${uib('dns:save', 'Save', { arg: r.id, cls: 'sm' })}${K.btn('dns:del:' + r.id, 'Delete', { cls: 'sm danger' })}</td></tr>`);
    const add = `<form class="nadd" data-form="dns-add"><label><span>Name</span><input name="name" placeholder="@ or www" required></label><label><span>Type</span><select name="type">${['A', 'CNAME', 'TXT', 'CAA', 'MX'].map(t => `<option>${t}</option>`).join('')}</select></label><label class="grow"><span>Value</span><input name="value" placeholder='0 issue "letsencrypt.org"' required></label><label><span>TTL</span><select name="ttl"><option>60</option><option selected>300</option><option>3600</option></select></label><button type="submit">Add record</button></form>`;
    const ch = M.changes.slice().reverse().map(x => `<tr class="${x.reverted ? 'off' : ''}"><td>${x.id}</td><td>${x.t}</td><td>${K.esc(x.zone)}</td><td>${K.esc(x.who)}</td><td>${K.esc(x.desc)}</td><td>${x.reverted ? 'reverted' : K.btn('dns:revert:' + x.id, 'Revert', { cls: 'sm' })}</td></tr>`);
    const D = M.dnssec, sec = `${K.tbl(['', ''], [['Status', D.broken ? `<span class="tr">BROKEN: validating resolvers return SERVFAIL</span>` : D.off ? 'unsigned' : st('valid')], ['DNSKEY (KSK) in zone', D.ksk.join(', ')], ['DS at the registrar', D.off ? 'removed' : D.ds + (D.dsPending ? ' (update in progress)' : '') + (D.seen !== D.ds ? ` · resolvers still cache ${D.seen}` : '')]].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`), { cls: 'tight nkv' })}
      <div class="mrow">${K.btn('dnssec:oldksk', 'Re-publish old KSK 31337', { cls: 'sm' })}${K.btn('dnssec:ds', 'Submit new DS to registrar', { cls: 'sm' })}${K.btn('dnssec:off', 'Remove DS (unsign zone)', { cls: 'sm danger' })}</div>`;
    const prop = K.tbl(['Customer domain', 'Points to', 'Resolvers with a stale answer'], M.cust.filter(c => c.hosted).map(c => { const t = S().dnsTarget(c); return `<tr class="${!t.good || c.dnsWrong > .05 ? 'hot' : ''}"><td><code>${c.domain}</code></td><td><code>${K.esc(t.target || '—')}</code> ${t.good ? '' : '<span class="tr">wrong</span>'}</td><td>${K.bar(c.dnsWrong * 100, 100, K.C.rd)} ${pctS(c.dnsWrong, 0)}</td></tr>`; }), { cls: 'tight' });
    return `<div class="mrow">${zs.map(z => uib('zone', z, { arg: z, pressed: z === Z.name })).join('')}</div>
      ${K.card(`Zone ${Z.name}${Z.dnssec ? ' · DNSSEC signed' : ''}`, K.tbl(['Name', 'Type', 'Value', 'TTL', 'Note', ''], rows, { cls: 'tight' }) + add, { sub: Z.owner ? `Hosted for ${K.esc(M.cust.find(c => c.id === Z.owner).name)}. Changes apply at once; resolvers keep old answers until their TTL runs out.` : 'Our zone: every CDN hostname lives under cdn.area16.net.' })}
      <div class="mgrid2">${K.card('What resolvers see', prop + `<div class="mrow">${K.btn('lb:legacy', M.legacy === 'proxy' ? 'Legacy LB proxying' : 'Restore 192.0.2.14 as a proxy to Helios', { cls: 'sm', dis: M.legacy === 'proxy' })}${K.btn('resolver:flush', 'Flush public resolvers', { cls: 'sm' })}</div>`)}${K.card('DNSSEC · area16.net', sec)}</div>
      ${K.card('Change history', ch.length ? K.tbl(['Change', 'Time', 'Zone', 'By', 'What', ''], ch, { cls: 'tight' }) : '<p class="msub">No changes today.</p>')}`;
  }

  function security(M) {
    const certs = K.tbl(['Domain', 'Issuer', 'Status', 'Expires', 'Renewal', ''], M.cust.map(c => `<tr class="${c.cert.st !== 'valid' ? 'hot' : ''}"><td><code>${c.domain}</code></td><td>${K.esc(c.cert.issuer)}</td><td>${st(c.cert.st)}</td><td class="${c.cert.exp < 14 ? 'tr' : ''}">${c.cert.st === 'valid' ? Math.round(c.cert.exp) + ' days' : '—'}</td><td>${c.cert.err ? `<span class="tr">${K.esc(c.cert.err)}</span>` : 'automatic (ACME DNS-01)'}</td><td>${K.btn('cert:renew:' + c.id, 'Renew', { cls: 'sm' })}</td></tr>`), { cls: 'tight' });
    const tls = `<div class="mctl">${K.sel('tls:global', M.edge.tlsDefault, [['strict', 'strict (TLS 1.3)'], ['modern', 'modern (TLS 1.2+)'], ['compat', 'compat (TLS 1.0+)']], 'Edge default profile')}</div>` + K.tbl(['Customer', 'Profile', 'Effective', 'Grade', 'Why'], M.cust.map(c => { const e = S().effTls(c), P = S().PROFILES[e]; return `<tr class="${c.reg && e === 'compat' ? 'hot' : ''}"><td>${K.esc(c.name)}</td><td>${K.sel('tls:profile:' + c.id, c.tls.profile, [['default', 'edge default'], ['strict', 'strict'], ['modern', 'modern'], ['compat', 'compat']])}</td><td>${P.min}+</td><td class="${P.grade === 'C' ? 'tr' : 'tg'}">${P.grade}</td><td><small>${c.id === 'orbital' ? 'airport kiosks speak TLS 1.0 only' : c.reg ? 'regulated: TLS 1.2+ required' : ''}</small></td></tr>`; }), { cls: 'tight' });
    const waf = K.tbl(['Customer', 'WAF', 'Rate limit', 'Bots', 'Attack', 'Blocked', 'Legit lost'], M.cust.map(c => `<tr class="${c.atk > 0 && c.live.pass > 1000 ? 'hot' : ''}"><td>${K.esc(c.name)}</td><td>${c.waf.mode}</td><td>${c.waf.rl || 'off'}</td><td>${c.waf.bot}</td><td>${c.atk ? K.num(c.atk) + '/s' : '—'}</td><td>${K.num(c.live.blocked)}/s</td><td class="${c.live.fp > .01 ? 'tr' : ''}">${pctS(c.live.fp, 1)}</td></tr>`), { cls: 'tight' });
    const f = M.feeds.find(x => x.id === 'kr-s3'), posture = [
      ['Kestrel ingest bucket', f.deleted ? st('failing') + ' deleted' : f.bpa ? st('ok') + ' Block Public Access on' : st('public') + ` <span class="tr">publicly readable · ${f.pub} anonymous reads</span>`, K.btn('s3:bpa', f.bpa ? 'Turn BPA off' : 'Turn Block Public Access on', { cls: 'sm' + (f.bpa ? '' : ' hot') })],
      ['Marlow cached private responses', M.cust.find(c => c.id === 'marlow').priv > 0 ? `<span class="tr">${K.num(M.cust.find(c => c.id === 'marlow').leaked)} served to the wrong user</span>` : st('ok'), K.btn('notify:marlow', 'Notify Marlow', { cls: 'sm' })],
      ['Under-attack mode (all customers)', M.edge.ua ? '<span class="ta">ON: JavaScript challenge for every customer</span>' : 'off', K.btn('waf:ua:all', M.edge.ua ? 'Turn off' : 'Turn on for everyone', { cls: 'sm danger' })]];
    return `${K.card('Certificates', certs)}<div class="mgrid2">${K.card('TLS profiles', tls, { sub: 'Customers on "edge default" inherit the profile above.' })}${K.card('WAF across customers', waf)}</div>${K.card('Posture', K.tbl(['Control', 'State', ''], posture.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`), { cls: 'tight' }))}`;
  }

  function ingest(M) {
    const F = M.feeds, f = F.find(x => x.id === view.feed) || F[0];
    const tbl = K.tbl(['Feed', 'Customer', 'Kind', 'Auth', 'Status', 'Backlog', 'Lands in'], F.map(x => `<tr class="${x.st === 'failing' ? 'hot' : ''}${x.id === f.id ? ' selrow' : ''}"><td>${uib('feed', x.id, { arg: x.id, cls: 'sm', pressed: x.id === f.id })}</td><td>${K.esc(M.cust.find(c => c.id === x.cust).name)}</td><td>${x.kind}</td><td><small>${K.esc(x.auth)}</small></td><td>${st(x.st)}${x.why ? `<small class="tr">${K.esc(x.why)}</small>` : ''}</td><td>${x.backlog ? K.num(x.backlog) + ' ' + x.unit.split('/')[0] : '—'}</td><td><code>${x.land}</code></td></tr>`), { cls: 'tight' });
    let det = '';
    if (f.kind === 'SFTP') det = `<p class="msub">Endpoint <code>${f.ep}</code> · ${K.esc(f.auth)}</p>${K.tbl(['Allowed source', ''], f.allow.map(a => `<tr><td><code>${a}</code></td><td>${K.btn('sftp:rm', 'Remove', { arg: a, cls: 'sm' })}</td></tr>`), { cls: 'tight' })}<form class="nadd" data-form="sftp-allow"><label class="grow"><span>Allow CIDR</span><input name="cidr" placeholder="203.0.113.0/32" required></label><button type="submit">Add to allowlist</button></form><p class="msub">Auth log: <code>sftp-log northwind</code> in the Console. ${M.ticket ? 'Ticket: ' + K.esc(M.ticket) : ''}</p>`;
    if (f.kind === 'Webhook') det = `${K.tbl(['Signing secrets accepted', ''], f.secrets.map(s => `<tr><td><code>${s}</code></td><td></td></tr>`), { cls: 'tight' })}<div class="mrow">${K.btn('webhook:add', 'Add Helios\'s current secret (from their key endpoint)', { cls: 'sm' })}${K.btn('webhook:replay', 'Ask Helios to replay', { cls: 'sm' })}${K.btn('webhook:noverify', f.verify ? 'Turn signature verification off' : 'Turn verification back on', { cls: 'sm danger' })}</div>`;
    if (f.kind === 'S3 drop') det = `<div class="mctl">${K.tog('s3:bpa', f.bpa, 'Block Public Access')}${K.sel('s3:pii', f.pii, [['tokenize', 'tokenize PII on landing'], ['mask', 'mask PII'], ['none', 'keep raw']], 'PII')}</div><p class="msub">Encryption ${f.sse} · anonymous reads today: <span class="${f.pub ? 'tr' : ''}">${f.pub}</span></p><div class="mrow">${K.btn('notify:kestrel', 'Notify Kestrel', { cls: 'sm' })}${K.btn('s3:delete', 'Delete the bucket', { cls: 'sm danger' })}</div>`;
    if (f.kind === 'IPsec VPN') det = `${K.tbl(['Tunnel', 'State'], f.tunnels.map((t, i) => `<tr><td>tunnel ${i + 1} · vgw-area16 ↔ 198.51.100.77</td><td>${st(t)}</td></tr>`), { cls: 'tight' })}<div class="mctl">${K.sel('vpn:proposal', f.proposal, [['g14', 'AES-256-CBC / SHA-256 / DH 14'], ['g20', 'AES-256-GCM / PRF-SHA384 / DH 20'], ['both', 'both (transition)']], 'IKEv2 proposals we accept')}</div><div class="mrow">${K.btn('vpn:restart', 'Restart tunnels', { cls: 'sm' })}${K.btn('vpn:public', 'Move the feed to the public internet', { cls: 'sm danger' })}</div><p class="msub">IKE log: <code>ike-log marlow</code></p>`;
    if (f.kind === 'PrivateLink') det = `<p class="msub">Path MTU over the link: 1,400 bytes (encapsulation overhead). See Network for the security group and MSS clamp.</p>${uib('go:net', 'Open Network', { cls: 'sm' })}`;
    if (f.kind === 'Kafka' || f.kind === 'HTTPS API') det = `<p class="msub">${K.esc(f.ep)} · ${K.esc(f.auth)} · ${K.num(f.rate)} ${f.unit}. Healthy.</p>`;
    return `${K.card('Customer data feeds', tbl, { sub: 'Customer data coming in. Each lands in the raw zone of the lake (see the ML deck\'s Data lake) with its own encryption key.' })}${K.card(`${f.id} · ${K.esc(M.cust.find(c => c.id === f.cust).name)} · ${f.kind}`, det)}`;
  }

  const network = M => window.NetUI ? NetUI.render(K, M) : '<p class="msub">Loading…</p>';

  function consoleTab(M) {
    const quick = ['dig api.helios-pay.example @eu', 'dig area16.net DNSKEY', 'dig area16.net DS', 'dig kestrel-retail.example CAA', 'curl -sv https://book.orbital-air.example/app.js', 'curl -sv https://portal.marlow-health.example/api/me -H "Cookie: session=bob"', 'openssl s_client -connect api.northwind-bank.example:443 -tls1', 'traceroute www.kestrel-retail.example --from eu', 'bgp show 198.51.100.0/24', 'show router fra', 'waf top quanta', 'acme-log kestrel', 'sftp-log northwind', 'webhook-log helios', 'ike-log marlow', 's3 status area16-ingest-kestrel', 'ping -M do -s 1472 uploads.ingest.area16.net', 'tcpdump -i link-kestrel icmp'];
    return K.card('Network console', `<pre class="mcon tall" id="ncon">${K.esc(M.out.slice(-220).join('\n'))}</pre><form class="mconf" data-form="ncmd"><span>netops $</span><input name="cmd" autocomplete="off" spellcheck="false" placeholder="help · dig · curl · openssl · traceroute · bgp show · waf top · *-log"><button type="submit">Run</button></form><div class="mrow chips">${quick.map(c => uib('ncq', K.esc(c), { arg: c, cls: 'sm' })).join('')}</div>`, { cls: 'wide', sub: 'Read-only tools against the live world. Click one to run it.' });
  }

  const deployTab = () => window.NetDeploy ? NetDeploy.render(K) : '<p class="msub">Loading…</p>';
  const agentsTab = () => window.NetAgents ? `<div class="mlh"><h2>Agent loops</h2><p>Eight agents watch the edge, DNS, certificates, customer feeds and, on the routers and switches, the configs (config steward) and reachability (network doctor). <b>advise</b> proposes a change and waits for you; <b>auto</b> applies it, verifies it a few minutes later and undoes it if it did not help. Edge-wide moves (global under-attack mode, the global TLS default, purge-all, null routes) are never automated.</p></div>${NetAgents.loops.render(K)}` : '<p class="msub">Loading…</p>';
  const simTab = () => window.NetAgents ? `<div class="mlh"><h2>Simulate</h2><p>Your own scenarios: floods, surges, POP and origin failures, certificate and TLS drift, plus every known fault. Inject them now or later, stack them, or run a game day. Nothing here is graded.</p></div>${NetAgents.sim.render(K)}` : '<p class="msub">Loading…</p>';
  function tunTab(M) { if (!window.NetTun || !M.tun) return '<p class="msub">Loading…</p>';
    const tun = K.tbl(['Tunnel', 'Protocol', 'State', 'Endpoints', 'Inner network', 'Overhead → MTU', 'Carries', ''], M.tun.map(t => `<tr class="${t.st === 'down' ? 'hot' : ''}"><td><b>${K.esc(t.id)}</b><div class="msub">${K.esc(t.peer)}</div></td><td>${K.esc(t.proto)}<div class="msub">${K.esc(t.mode)}</div></td><td>${st(t.st)}${t.bypass ? ' ' + K.chip('bypassed', 'r') : ''}${t.why ? `<div class="msub tr">${K.esc(t.why)}</div>` : t.proto === 'WireGuard' && t.hs != null && t.st === 'up' ? `<div class="msub">handshake ${t.hs}s ago</div>` : ''}</td>
      <td><code>${K.esc(t.a)}</code><br><code>${K.esc(t.b)}</code></td><td><code>${K.esc(t.inner)}</code><div class="msub">${K.esc(t.cipher)}</div></td><td>${t.overhead} B → ${NetTun.mtu(t)}</td><td class="msub">${K.esc(t.use)}</td>
      <td><div class="mrow">${t.feed ? K.sel('vpn:proposal', M.feeds.find(f => f.id === t.feed).proposal, [['g14', 'accept AES-CBC / DH14'], ['g20', 'accept AES-GCM / DH20'], ['both', 'offer both']], 'IKE proposal') : ''}${t.id === 'gre-scrub' ? K.btn('tun:scrub', M.scrub ? 'Stop diverting' : 'Divert to scrubbing', { cls: 'sm' + (M.scrub ? ' pri' : '') }) : K.btn('tun:restart:' + t.id, 'Restart', { cls: 'sm' })}${t.key ? K.btn('tun:pushkey:' + t.id, 'Push our key to peer', { cls: 'sm', dis: t.peerHas === t.key }) + K.btn('tun:rollback:' + t.id, 'Roll back key', { cls: 'sm', dis: !t.prevKey }) : ''}${t.keepalive ? K.sel('tun:keepalive:' + t.id, String(t.keepalive), [['10', '10 s'], ['25', '25 s'], ['60', '60 s']], 'Keepalive') : ''}${t.id === 'wg-eu' || t.feed ? K.btn('tun:bypass:' + t.id, t.bypass ? 'Remove bypass' : 'Bypass over internet', { cls: 'sm', title: 'Send the traffic unencrypted over the public internet' }) : ''}</div></td></tr>`), { cls: 'tight' });
    const P = M.rp, rt = K.tbl(['Host', 'Path', 'Upstream', 'Host header', 'Client IP', 'WebSocket', 'Read timeout', ''], P.routes.map(r => { const bad = (r.path === '/ws' && !r.ws) || !r.xff || r.host_ !== 'preserve'; return `<tr class="${bad ? 'hot' : ''}"><td><code>${K.esc(r.host)}</code></td><td><code>${K.esc(r.path)}</code></td><td>${K.esc(r.up)}</td>
      <td>${K.sel('rp:host:' + r.id, r.host_, [['preserve', 'client host'], ['upstream', 'upstream name']], 'Host header')}</td><td>${K.tog('rp:xff:' + r.id, r.xff, 'X-Forwarded-For')}</td><td>${K.tog('rp:ws:' + r.id, r.ws, 'Upgrade')}</td><td>${K.sel('rp:timeout:' + r.id, String(r.timeout), [['5', '5 s'], ['30', '30 s'], ['60', '60 s'], ['3600', '1 h']], 'Timeout')}</td>
      <td>${K.btn('rp:bypass:' + r.id, P.bypass[r.id] ? 'Back behind proxy' : 'Bypass proxy', { cls: 'sm', title: 'Point DNS straight at the origin, skipping the proxy and the WAF' })}</td></tr>`; }), { cls: 'tight' });
    return `<div class="mlh"><h2>Tunnels & reverse proxy</h2><p>Encrypted tunnels join our sites, origins, the scrubbing centre and the on-call laptops; ${K.esc(P.name)} (${P.nodes} nodes, ${K.esc(P.ver)}) ${K.esc(P.tls)} and routes every customer's requests to an upstream pool.</p></div>
      ${K.card('Tunnels', tun, { sub: 'Encapsulation costs bytes: the MTU inside a tunnel is 1,500 minus the overhead, which is why MSS clamping and ICMP "fragmentation needed" matter. Console: wg show, tunnels, ike-log marlow.' })}
      ${K.card('Reverse proxy routes', rt + `<div class="mrow">${K.btn('rp:reload', 'Reload config', { cls: 'sm' })}${uib('go:con', 'Console: proxy routes · proxy-log <customer>', { cls: 'sm' })}</div>`, { sub: 'A reverse proxy terminates the client connection and opens its own to the upstream. Hop-by-hop headers (Upgrade, Connection) are dropped unless a route forwards them, and the upstream only sees the client\'s IP if the proxy passes it on in X-Forwarded-For.' })}`; }
  let worldP = null; const worldTab = () => '<div class="dworld" id="nworld"><p class="dwload">Loading the universes…</p></div>';
  function mountWorld() { const host = pane.querySelector('#nworld'); if (!host || host.dataset.on) return; host.dataset.on = 1; worldP = worldP || import('./world.js');
    worldP.then(m => { if (host.isConnected) m.mount(host, { go, act: (a, arg) => { S().act(a, arg); lastHtml = ''; } }); }).catch(e => { host.innerHTML = `<p class="dwload">The 3D universes could not start here (${K.esc(e.message || String(e))}). The other tabs work without it.</p>`; }); }
  const R = { world: worldTab, tun: tunTab, overview, cust: customers, edge, dns, sec: security, ingest, net: network, deploy: deployTab, agents: agentsTab, sim: simTab, con: consoleTab };
  function badge(M, t) {
    if (t === 'cust') return M.cust.some(c => c.live.ok < .97);
    if (t === 'edge') return M.pops.some(p => !p.announce || p.util > 1) || M.origins.some(o => !o.up || o.util > 1);
    if (t === 'dns') return M.dnssec.broken || M.cust.some(c => c.dnsWrong > .05);
    if (t === 'sec') return M.cust.some(c => c.cert.st !== 'valid' || (c.reg && S().effTls(c) === 'compat') || c.priv > 0 && c.id === 'marlow' && c.leaked > 0) || !M.feeds.find(f => f.id === 'kr-s3').bpa;
    if (t === 'ingest') return M.feeds.some(f => f.st === 'failing');
    if (t === 'net') return M.feeds.find(f => f.id === 'kr-link').st === 'failing' || !!(window.NetUI && NetUI.badge());
    if (t === 'agents') return !!(window.NetAgents && NetAgents.loops.waiting());
    if (t === 'tun') return !!(M.tun && (M.tun.some(x => x.st === 'down') || M.rp.routes.some(r => (r.path === '/ws' && !r.ws) || !r.xff || r.host_ !== 'preserve')));
    if (t === 'deploy') return !!(window.NetDeploy && NetDeploy.D.rollouts.some(r => r.st === 'halted' || r.st === 'paused'));
    return false;
  }
  function topbar(M) {
    root.querySelector('#netclock').textContent = S().now();
    root.querySelectorAll('[data-nsp]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.nsp === (M.running ? M.speed : 0))));
    const pg = root.querySelector('#netpage'), s = M.scen && S().SC[M.scen], esc = K.esc; let h;
    if (M.resolved) { const r = M.resolved; h = `<div class="mpm"><div class="mpg g-${r.grade}">${r.grade}</div><div><b>Resolved: ${esc(r.name)}</b> in ${r.mins} min · ${r.acts.length} actions${r.harm ? ` · <span class="tr">${r.harm} harmful</span>` : ''}<p><b>Root cause.</b> ${esc(r.root)}</p><p><b>Ideal response.</b> ${esc(r.ideal)}</p><ol>${r.acts.map(x => `<li class="v-${x.v}"><time>${x.t}</time>${esc(x.label)} <em>${x.v}</em></li>`).join('')}</ol></div></div>`; }
    else if (s) h = `<div class="mpp"><b>PAGE · ${esc(s.name)}.</b> ${esc(s.page)}${view.hint ? `<p class="mhint">${esc(view.hint)}</p>` : ''}</div><button type="button" class="sm" data-ui="hint">Hint</button>`;
    else h = `<div class="mpq"><b>QUIET DAY.</b> Six customers, eight POPs, every feed flowing. Change anything.</div>`;
    if (pg.dataset.h !== h) { pg.innerHTML = h; pg.dataset.h = h; }
    root.querySelectorAll('.mlnav [data-tab]').forEach(b => b.classList.toggle('alert', badge(M, b.dataset.tab)));
  }
  function render(force) {
    const M = S().M; if (!root || root.hidden) return; topbar(M);
    const a = document.activeElement; if (!force && (down || (a && pane.contains(a) && /^(SELECT|INPUT|TEXTAREA)$/.test(a.tagName)))) return;
    const t = performance.now(); if (!force && t - lastT < 250) return; lastT = t;
    const html = R[tab](M); if (html === lastHtml) return; lastHtml = html;
    const sc = pane.scrollTop, keep = window.Loops ? Loops.keep(pane) : () => {}; pane.innerHTML = `<div class="mpi${fadeNext ? ' fade' : ''}">${html}</div>`; fadeNext = false; keep(); pane.scrollTop = sc; pane.classList.toggle('isworld', tab === 'world'); if (tab === 'world') mountWorld(); attachGlobe();
    const con = pane.querySelector('#ncon'); if (con) con.scrollTop = con.scrollHeight; const cl = pane.querySelector('#ncli'); if (cl) cl.scrollTop = cl.scrollHeight;
  }
  function go(t) { tab = t; fadeNext = true; lastHtml = ''; pane.scrollTop = 0; root.querySelectorAll('.mlnav [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t))); render(true); }
  function uiAct(a, arg) {
    const M = S().M;
    if (a.startsWith('go:')) return go(a.slice(3));
    if (a === 'cust') { view.cust = arg; if (tab !== 'cust') return go('cust'); }
    else if (a === 'zone') view.zone = arg;
    else if (a === 'feed') { view.feed = arg; if (tab !== 'ingest') return go('ingest'); }
    else if (a === 'hint') view.hint = S().hint();
    else if (a === 'ncq') S().cmd(arg);
    else if (a === 'dns:save') { const tr = pane.querySelector(`tr[data-rid="${arg}"]`); if (!tr) return; S().act('dns:edit:' + arg, JSON.stringify({ value: tr.querySelector('[data-f=value]').value.trim(), ttl: +tr.querySelector('[data-f=ttl]').value })); }
    lastHtml = ''; render(true);
  }
  function mount(el) {
    K = MLDeck.kit; root = el;
    const groups = {}; Object.entries(S().SC).forEach(([k, s]) => (groups[s.group] = groups[s.group] || []).push([k, s.name]));
    el.innerHTML = `<div class="mlbar"><div class="mlt"><b>NET DECK</b><span>edge · DNS · customer CDNs · customer data</span></div>
      <div class="mlctl"><label class="sr" for="netscen">Network incident</label><select id="netscen"><option value="">Quiet day (no incident)</option>${Object.entries(groups).map(([g, a]) => `<optgroup label="${g}">${a.map(([k, n]) => `<option value="${k}">${K.esc(n)}</option>`).join('')}</optgroup>`).join('')}</select>
      <button type="button" id="netgo" class="mgo">Start</button><button type="button" id="netrand">Surprise me</button>
      <div class="mseg" role="group" aria-label="Speed"><button type="button" data-nsp="0">Pause</button><button type="button" data-nsp="1">1×</button><button type="button" data-nsp="3">3×</button><button type="button" data-nsp="10">10×</button></div><span id="netclock" class="mclock">09:00</span></div></div>
      <div class="mlpage" id="netpage"></div>
      <nav class="mlnav" role="tablist" aria-label="NET deck">${TABS.map(([k, n, d]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}">${K.ico(d)}<span>${n}</span></button>`).join('')}</nav>
      <div class="mlpane" id="netpane" role="tabpanel"></div>`;
    pane = el.querySelector('#netpane');
    el.querySelector('#netgo').onclick = () => { view.hint = null; S().start(el.querySelector('#netscen').value || null); lastHtml = ''; render(true); };
    el.querySelector('#netrand').onclick = () => { const k = Object.keys(S().SC); el.querySelector('#netscen').value = k[Math.floor(Math.random() * k.length)]; el.querySelector('#netgo').click(); };
    el.querySelectorAll('[data-nsp]').forEach(b => b.onclick = () => S().setSpeed(+b.dataset.nsp));
    el.querySelector('.mlnav').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); });
    el.querySelector('.mlnav').addEventListener('keydown', e => { if (!/Arrow(Up|Down|Left|Right)/.test(e.key)) return; const bs = [...el.querySelectorAll('.mlnav [data-tab]')], i = bs.findIndex(b => b.dataset.tab === tab), n = bs[(i + (/Down|Right/.test(e.key) ? 1 : -1) + bs.length) % bs.length]; e.preventDefault(); go(n.dataset.tab); n.focus(); });
    el.addEventListener('pointerdown', () => down = true); addEventListener('pointerup', () => setTimeout(() => down = false, 60));
    el.addEventListener('click', e => {
      const g = e.target.closest('[data-go]'); if (g && !e.target.closest('button')) { go(g.dataset.go); return; }
      const u = e.target.closest('button[data-ui]'); if (u) { uiAct(u.dataset.ui, u.dataset.arg); return; }
      const b = e.target.closest('button[data-act]'); if (!b) return; S().act(b.dataset.act, b.dataset.arg); lastHtml = ''; setTimeout(() => render(true), 0);
    });
    el.addEventListener('change', e => { const s = e.target.closest('select[data-act]'); if (s) { S().act(s.dataset.act, s.value); s.blur(); lastHtml = ''; render(true); } });
    el.addEventListener('submit', e => { const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault(); const d = Object.fromEntries(new FormData(f));
      if (f.dataset.form === 'ncmd') { S().cmd(d.cmd); f.cmd.value = ''; lastHtml = ''; render(true); pane.querySelector('form[data-form=ncmd] input')?.focus(); return; }
      if (f.dataset.form === 'dns-add') S().act('dns:add', JSON.stringify({ zone: view.zone, name: d.name.trim(), type: d.type, value: d.value.trim(), ttl: +d.ttl }));
      if (f.dataset.form === 'sftp-allow') S().act('sftp:allow', d.cidr.trim());
      lastHtml = ''; render(true); });
    // agents, simulator and deploy
    el.addEventListener('click', e => { const b = e.target.closest('button[data-loop],button[data-sim],button[data-dep]'); if (!b) return;
      if (b.dataset.loop && window.NetAgents) NetAgents.loops.ui(b.dataset.loop, b.dataset.arg); else if (b.dataset.sim && window.NetAgents) NetAgents.sim.ui(b.dataset.sim, b.dataset.arg); else if (b.dataset.dep && window.NetDeploy) { NetDeploy.ui(b.dataset.dep, b.dataset.arg); if (b.dataset.dep === 'use') pane.scrollTop = 0; } lastHtml = ''; render(true); });
    el.addEventListener('change', e => { const t = e.target; if (!window.NetDeploy) return;
      if (t.matches('select[data-depsel]')) { const v = t.value; NetDeploy.ui('sel', null, { [t.dataset.depsel]: isNaN(+v) || t.dataset.depsel === 'tpl' || t.dataset.depsel === 'group' || t.dataset.depsel === 'pg' ? v : +v, ack: false }); }
      else if (t.matches('select[data-depbind]')) NetDeploy.ui('bind', t.dataset.depbind + '|' + t.value);
      else if (t.matches('input[data-depack]')) NetDeploy.ui('sel', null, { ack: t.checked });
      else return; t.blur(); lastHtml = ''; render(true); });
    el.addEventListener('submit', e => { const f = e.target.closest('form[data-simform],form[data-depform]'); if (!f) return; e.preventDefault(); const d = Object.fromEntries(new FormData(f));
      if (f.dataset.simform && window.NetAgents) NetAgents.sim.ui('inject', f.dataset.simform, d); else if (f.dataset.depform && window.NetDeploy) NetDeploy.ui(f.dataset.depform, null, d); lastHtml = ''; render(true); });
    // Network tab (routers, switches, servers): NetUI buttons, forms, selects, history keys, file import
    const untouch = f => f.querySelectorAll('[name]').forEach(x => delete x.dataset.touched);
    const nui = t => { if (!window.NetUI) return; const n = t.dataset.nui; if (!/^(cliq|flash:x)$/.test(n)) pane.querySelectorAll('form').forEach(untouch); NetUI.ui(n, t.dataset.arg); lastHtml = ''; render(true); if (n === 'cli' || n === 'cliq' || n === 'clidev') pane.querySelector('#nclin')?.focus(); };
    el.addEventListener('click', e => { const t = e.target.closest('[data-nui]'); if (t && !t.disabled) nui(t); });
    el.addEventListener('keydown', e => { const t = e.target.closest('g[data-nui]'); if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); nui(t); return; } if (window.NetUI && e.target.id === 'nclin') NetUI.key(e); });
    el.addEventListener('submit', e => { const f = e.target.closest('form[data-nform]'); if (!f || !window.NetUI) return; e.preventDefault(); const d = {}; for (const [k, x] of new FormData(f)) d[k] = x; untouch(f); const n = f.dataset.nform; if (n === 'cli') f.line.value = '';
      NetUI.form(n, d); lastHtml = ''; render(true); if (n === 'cli') { const i = pane.querySelector('#nclin'); i && i.focus(); const t = pane.querySelector('#ncli'); if (t) t.scrollTop = t.scrollHeight; } });
    el.addEventListener('change', e => { const t = e.target; if (!window.NetUI) return; if (t.matches('select[data-nsel]')) { NetUI.sel(t.dataset.nsel, t.value); t.blur(); lastHtml = ''; render(true); } else if (t.matches('input[data-nfile]')) NetUI.file(t); });
    S().on(() => render());
  }
  function show(on) {
    if (!root) return; const was = !root.hidden; root.hidden = !on;
    if (on) { if (!started) { started = true; S().start(null); S().setSpeed(1); } else if (!was) S().setSpeed(prevSpeed); lastHtml = ''; render(true); }
    else if (was) { prevSpeed = S().M.running ? S().M.speed : 0; S().setSpeed(0); }
  }
  window.NetDeck = { mount, show, go: t => go(t), refresh: () => { lastHtml = ''; render(true); } };
})();
