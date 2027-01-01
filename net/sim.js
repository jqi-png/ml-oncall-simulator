/* Area XVI · NET deck world: the network engineer's view.
 *
 * Every customer has its own CDN distribution on our anycast edge (custom domain, certificate, cache policy, WAF),
 * served from 8 POPs. Cache misses go to three shared origin regions behind health checks, so one customer's
 * misses or attack can hurt the others. DNS is real enough to break: zones and records with TTLs, resolvers
 * that cache answers, CAA, ACME challenges and DNSSEC with a DS at the registrar. Customer data comes in over
 * SFTP, signed webhooks, an S3 drop bucket, an IPsec VPN, a private link and Kafka.
 *
 * window.NetSim = { M, start, setSpeed, act, cmd, on, SC, now, hint, resolve, cust }
 */
(() => {
  const rnd = Math.random, num = v => Math.round(v).toLocaleString('en-US'), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const POPS = [
    { id: 'iad', city: 'Ashburn', reg: 'na', lat: 39, lon: -77.5, cap: 16000 }, { id: 'ord', city: 'Chicago', reg: 'na', lat: 41.9, lon: -87.6, cap: 12000 },
    { id: 'sfo', city: 'San Jose', reg: 'na', lat: 37.3, lon: -121.9, cap: 12000 }, { id: 'lhr', city: 'London', reg: 'eu', lat: 51.5, lon: -0.1, cap: 3000 },
    { id: 'fra', city: 'Frankfurt', reg: 'eu', lat: 50.1, lon: 8.7, cap: 9000 }, { id: 'nrt', city: 'Tokyo', reg: 'ap', lat: 35.7, lon: 139.7, cap: 8000 },
    { id: 'sin', city: 'Singapore', reg: 'ap', lat: 1.35, lon: 103.8, cap: 7000 }, { id: 'syd', city: 'Sydney', reg: 'ap', lat: -33.9, lon: 151.2, cap: 6000 }];
  // anycast: where clients in each region land, in BGP preference order, with RTT in ms
  const ROUTE = { na: [['iad', 14], ['ord', 18], ['sfo', 22], ['lhr', 82], ['fra', 92]], eu: [['fra', 12], ['lhr', 14], ['nrt', 228], ['sin', 246], ['iad', 88]], ap: [['nrt', 18], ['sin', 22], ['syd', 28], ['sfo', 112], ['fra', 176]] };
  const ORIGIN_PREF = { na: [['us-east', .6], ['us-west', .4]], eu: [['eu-west', 1]], ap: [['us-west', 1]] };
  const REGION = { na: 'North America', eu: 'Europe', ap: 'Asia-Pacific' };
  const CUST = [
    { id: 'northwind', name: 'Northwind Bank', kind: 'Online banking API and web', domain: 'api.northwind-bank.example', cdn: 'd1nw.cdn.area16.net', hosted: false, rps: 1400, geo: { na: .7, eu: .25, ap: .05 }, hit0: .55, ttl: 60, api: true, reg: true, plan: 'Enterprise' },
    { id: 'helios', name: 'Helios Pay', kind: 'Payments API', domain: 'api.helios-pay.example', cdn: 'd2hp.cdn.area16.net', hosted: true, zone: 'helios-pay.example', rec: 'api', rps: 2200, geo: { na: .5, eu: .4, ap: .1 }, hit0: .35, ttl: 30, api: true, reg: true, plan: 'Enterprise' },
    { id: 'kestrel', name: 'Kestrel Retail', kind: 'Storefront and product images', domain: 'www.kestrel-retail.example', cdn: 'd3kr.cdn.area16.net', hosted: true, zone: 'kestrel-retail.example', rec: 'www', rps: 5200, geo: { na: .55, eu: .3, ap: .15 }, hit0: .93, ttl: 3600, plan: 'Business' },
    { id: 'orbital', name: 'Orbital Air', kind: 'Booking site and airport kiosks', domain: 'book.orbital-air.example', cdn: 'd4oa.cdn.area16.net', hosted: false, rps: 2600, geo: { na: .4, eu: .35, ap: .25 }, hit0: .85, ttl: 600, plan: 'Enterprise' },
    { id: 'marlow', name: 'Marlow Health', kind: 'Patient portal', domain: 'portal.marlow-health.example', cdn: 'd5mh.cdn.area16.net', hosted: true, zone: 'marlow-health.example', rec: 'portal', rps: 900, geo: { na: .9, eu: .1, ap: 0 }, hit0: .6, ttl: 3600, reg: true, plan: 'Enterprise' },
    { id: 'quanta', name: 'Quanta Games', kind: 'Game API and downloads', domain: 'play.quanta-games.example', cdn: 'd6qg.cdn.area16.net', hosted: false, rps: 3800, geo: { na: .35, eu: .3, ap: .35 }, hit0: .88, ttl: 300, api: true, plan: 'Business' }];
  const PROFILES = { strict: { min: 'TLS 1.3', grade: 'A+', kiosk: false }, modern: { min: 'TLS 1.2', grade: 'A', kiosk: false }, compat: { min: 'TLS 1.0', grade: 'C', kiosk: true } };
  const ANYCAST = '198.51.100.0/24';

  let M, listeners = [], timer = null; const tickHooks = [];
  const now = () => { const t = M.t, h = 9 + Math.floor(t / 60), mm = t % 60; return `${String(h % 24).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; };
  const log = (src, lvl, msg) => { M.log.push({ t: now(), src, lvl, msg }); if (M.log.length > 300) M.log.shift(); };
  const C = id => M.cust.find(c => c.id === id);
  const push = (a, v, n = 120) => { a.push(v); if (a.length > n) a.shift(); };

  function rec(zone, name, type, value, ttl, note) { return { id: 'r' + (++M.rid), zone, name, type, value, ttl, note: note || '' }; }
  function fresh() {
    M = { t: 0, speed: 1, running: false, scen: null, resolved: null, acts: [], hintN: 0, log: [], rid: 0, chg: 0, out: [], started: 0,
      pops: POPS.map(p => ({ ...p, announce: true, drained: false, cfg: 42, load: 0, err: 0, delay: 0 })),
      origins: [{ id: 'us-east', cap: 2400, up: true, hc: true, w: 1, ip: '203.0.113.20' }, { id: 'us-west', cap: 2000, up: true, hc: true, w: 1, ip: '203.0.113.40' }, { id: 'eu-west', cap: 1900, up: true, hc: true, w: 1, ip: '203.0.113.60' }].map(o => ({ ...o, load: 0, err: 0, lat: 0, hist: [] })),
      edge: { tlsDefault: 'modern' }, dnssec: { ksk: [48211], oldKsk: 31337, ds: 48211, seen: 48211, broken: false, dsPending: 0 }, legacy: 'decommissioned', legacyT: 0, pend: [],
      cust: CUST.map(c => ({ ...c, cert: { issuer: "Let's Encrypt R11", exp: 30 + Math.round(rnd() * 50), st: 'valid', auto: true, err: null, pending: 0 },
        tls: { profile: c.id === 'orbital' ? 'compat' : 'default', hsts: true, mtls: c.id === 'northwind' }, cache: { ttl: c.ttl, ignoreQs: true, bypassAuth: true, shield: true, purged: -99 },
        waf: { mode: 'block', rl: 2000, bot: 'off', ua: false, sigs: [], nullroute: false }, atk: 0, bust: false, priv: 0, leaked: 0, dnsWrong: 0, badTTL: 300, badTarget: null,
        live: { rps: 0, ok: 1, hit: c.hit0, p95: 40, pass: 0, blocked: 0, fp: 0 }, h: { ok: [], p95: [], rps: [], hit: [] } })),
      zones: {}, changes: [],
      feeds: [
        { id: 'nw-sftp', cust: 'northwind', kind: 'SFTP', ep: 'sftp.ingest.area16.net:22', auth: 'SSH key (northwind-prod)', allow: ['203.0.113.10/32'], st: 'ok', backlog: 0, rate: 24, unit: 'files/day', land: 'raw.northwind_ledger' },
        { id: 'hp-hook', cust: 'helios', kind: 'Webhook', ep: 'POST https://ingest.area16.net/hooks/helios', auth: 'HMAC-SHA256 signature', secrets: ['whsec_…a41f'], verify: true, st: 'ok', backlog: 0, rate: 40, unit: 'events/s', land: 'raw.helios_payments' },
        { id: 'kr-s3', cust: 'kestrel', kind: 'S3 drop', ep: 's3://area16-ingest-kestrel', auth: 'Cross-account IAM role', bpa: true, sse: 'aws:kms', pii: 'tokenize', st: 'ok', backlog: 0, rate: 6, unit: 'files/h', land: 'raw.kestrel_orders', pub: 0 },
        { id: 'kr-link', cust: 'kestrel', kind: 'PrivateLink', ep: 'vpce-0kestrel → uploads.ingest.area16.net', auth: 'mTLS', st: 'ok', backlog: 0, rate: 180, unit: 'images/min', land: 'raw.kestrel_media' },
        { id: 'mh-vpn', cust: 'marlow', kind: 'IPsec VPN', ep: 'vgw-area16 ↔ 198.51.100.77 (Marlow)', auth: 'IKEv2, PSK', proposal: 'both', st: 'ok', backlog: 0, rate: 1200, unit: 'HL7 msgs/min', land: 'raw.marlow_hl7', tunnels: ['up', 'up'] },
        { id: 'oa-kafka', cust: 'orbital', kind: 'Kafka', ep: 'kafka.ingest.area16.net:9094', auth: 'mTLS client certs', st: 'ok', backlog: 0, rate: 900, unit: 'msgs/s', land: 'raw.orbital_bookings' },
        { id: 'qg-api', cust: 'quanta', kind: 'HTTPS API', ep: 'POST https://ingest.area16.net/v1/events', auth: 'Scoped API key', st: 'ok', backlog: 0, rate: 3100, unit: 'events/s', land: 'raw.quanta_telemetry' }],
      net: { icmpFrag: true, mss: 0, mtu: 1500, sg: 'sg-ingest-link' }
    };
    const z = (name, o) => M.zones[name] = { name, dnssec: false, ...o, records: [] };
    z('area16.net', { dnssec: true, ours: true });
    z('helios-pay.example', { owner: 'helios' }); z('kestrel-retail.example', { owner: 'kestrel' }); z('marlow-health.example', { owner: 'marlow' });
    const R = (zn, ...a) => M.zones[zn].records.push(rec(zn, ...a));
    R('area16.net', '@', 'NS', 'ns1.area16.net. ns2.area16.net.', 86400); R('area16.net', '*.cdn', 'A', '198.51.100.10', 300, 'anycast, all POPs');
    R('area16.net', 'ingest', 'A', '203.0.113.80', 300); R('area16.net', 'sftp.ingest', 'A', '203.0.113.81', 300);
    R('area16.net', 'api-gw', 'A', '203.0.113.20, 203.0.113.40, 203.0.113.60', 60, 'origins, health-checked');
    R('area16.net', 'helios-legacy.lb', 'A', '192.0.2.14', 300, 'decommissioned 2026-12-19');
    R('area16.net', '*.acme', 'TXT', '(ACME DNS-01 responder)', 60);
    R('helios-pay.example', 'api', 'CNAME', 'd2hp.cdn.area16.net', 300); R('helios-pay.example', '@', 'MX', '10 mx.helios-pay.example', 3600);
    R('kestrel-retail.example', 'www', 'CNAME', 'd3kr.cdn.area16.net', 300); R('kestrel-retail.example', '_acme-challenge.www', 'CNAME', 'kestrel.acme.area16.net', 300);
    R('kestrel-retail.example', '@', 'CAA', '0 issue "letsencrypt.org"', 3600); R('kestrel-retail.example', '@', 'TXT', '"v=spf1 include:_spf.kestrel-retail.example -all"', 3600);
    R('marlow-health.example', 'portal', 'CNAME', 'd5mh.cdn.area16.net', 300); R('marlow-health.example', '_dmarc', 'TXT', '"v=DMARC1; p=reject"', 3600);
    M.cust.find(c => c.id === 'kestrel').cert.exp = 61;
  }
  const findRec = (zone, name, type) => M.zones[zone]?.records.find(r => r.name === name && (!type || r.type === type));
  const zoneOf = fq => Object.keys(M.zones).sort((a, b) => b.length - a.length).find(z => fq === z || fq.endsWith('.' + z));
  // resolve through our zones; customer-hosted zones always CNAME to their CDN hostname
  function resolve(fq, type = 'A', depth = 0) {
    const chain = []; if (depth > 8) return { ok: false, status: 'SERVFAIL', chain, why: 'CNAME loop' };
    const ext = M.cust.find(c => !c.hosted && c.domain === fq);
    if (ext) { chain.push({ name: fq, type: 'CNAME', value: ext.cdn, ttl: 300, ext: true }); const r = resolve(ext.cdn, type, depth + 1); return { ...r, chain: [...chain, ...r.chain] }; }
    const zn = zoneOf(fq); if (!zn) return { ok: false, status: 'NXDOMAIN', chain };
    const Z = M.zones[zn], rel = fq === zn ? '@' : fq.slice(0, -zn.length - 1);
    const secure = zn === 'area16.net' && Z.dnssec;
    if (secure && M.dnssec.broken) return { ok: false, status: 'SERVFAIL', chain, why: 'DNSSEC: no DNSKEY matches the DS at the parent', secure };
    let r = Z.records.find(x => x.name === rel && x.type === 'CNAME') || Z.records.find(x => x.name === rel && x.type === type);
    if (!r) { const w = Z.records.find(x => x.name.startsWith('*.') && rel.endsWith(x.name.slice(1)) && (x.type === type || x.type === 'CNAME')); if (w) r = { ...w, name: rel }; }
    if (!r) return { ok: false, status: Z.records.some(x => x.name === rel) ? 'NOERROR (no data)' : 'NXDOMAIN', chain, secure };
    chain.push({ name: fq, type: r.type, value: r.value, ttl: r.ttl });
    if (r.type === 'CNAME') { const n = resolve(r.value, type, depth + 1); return { ...n, chain: [...chain, ...n.chain], secure: secure || n.secure }; }
    return { ok: true, status: 'NOERROR', chain, final: fq, value: r.value, secure };
  }
  // where does this customer's domain point, as a fresh resolver sees it
  function dnsTarget(c) { const r = resolve(c.domain); if (r.status === 'SERVFAIL') return { good: true, target: c.cdn }; const cn = r.chain.find(x => x.type === 'CNAME' && x.name === c.domain); return { good: !!(cn && cn.value === c.cdn && r.ok), target: cn ? cn.value : null, ttl: cn ? cn.ttl : 300, res: r }; }
  const caaAllows = (zn, ca) => { const caa = (M.zones[zn]?.records || []).filter(r => r.type === 'CAA' && r.name === '@'); return !caa.length || caa.some(r => r.value.includes(ca)); };
  const effTls = c => c.tls.profile === 'default' ? M.edge.tlsDefault : c.tls.profile;

  // ---------------------------------------------------------------- traffic
  function popShares(reg) { const live = ROUTE[reg].filter(([p]) => { const P = M.pops.find(x => x.id === p); return P.announce && !P.drained; }), home = live.filter(([p]) => POPS.find(x => x.id === p).reg === reg);
    const list = (home.length >= 2 ? home : [...home, ...live.filter(x => !home.includes(x))]).slice(0, 3), w = [.55, .28, .17], tot = w.slice(0, list.length).reduce((a, b) => a + b, 0) || 1; return list.map(([p, rtt], i) => ({ p, rtt, w: w[i] / tot })); }
  function originMix(reg) {
    const live = o => (o.up || !o.hc) && o.w > 0 && !(o.hc && !o.up);
    let pref = ORIGIN_PREF[reg].map(([id, f]) => [M.origins.find(o => o.id === id), f]).map(([o, f]) => [o, f * o.w]).filter(([o]) => live(o));
    if (!pref.length) pref = M.origins.filter(live).map(o => [o, o.cap]);
    const tot = pref.reduce((a, [, f]) => a + f, 0); return tot ? pref.map(([o, f]) => [o, f / tot]) : [];
  }
  function hitOf(c) {
    let h = c.hit0 * (c.cache.ttl <= 0 ? .2 : c.cache.ttl < 60 ? .8 : c.cache.ttl < 300 ? .93 : 1) * (c.cache.shield ? 1 : .93);
    if (!c.cache.bypassAuth) h = Math.min(.97, h + .1);
    if (c.bust && !c.cache.ignoreQs) h = .04;
    const since = M.t - c.cache.purged; if (since < 12) h *= .25 + .75 * since / 12;
    return clamp(h, 0, .98);
  }
  function traffic() {
    const d = 1 + .1 * Math.sin(M.t / 70);
    M.pops.forEach(p => p.load = 0); M.origins.forEach(o => o.load = 0);
    for (const c of M.cust) {
      const legit = c.rps * d * (1 + (rnd() - .5) * .04), atk = c.atk * (1 + (rnd() - .5) * .1), w = c.waf, glob = M.edge.ua;
      const rlEff = { 0: 0, 2000: .25, 600: .7, 300: .88 }[w.rl] ?? 0, botEff = { off: 0, challenge: .95, managed: .85 }[w.bot] ?? 0, sigEff = w.sigs.includes('matchmake-flood') ? .97 : 0;
      let pass = w.mode === 'off' ? atk : atk * (1 - rlEff) * (1 - botEff) * (1 - sigEff) * (w.ua || glob ? .03 : 1); if (w.nullroute) pass = 0;
      const hit = hitOf(c); c.live.hit = hit; c.live.rps = legit; c.live.pass = pass; c.live.blocked = atk - pass;
      c._parts = [];
      for (const [reg, g] of Object.entries(c.geo)) { if (!g) continue; const ag = c.id === 'quanta' ? { na: .15, eu: .35, ap: .5 }[reg] : 0;
        for (const s of popShares(reg)) { const P = M.pops.find(x => x.id === s.p), mix = originMix(P.reg), lp = legit * g * s.w, ap = atk * ag * s.w, pp = pass * ag * s.w;
          P.load += w.nullroute ? 0 : lp + ap; const miss = lp * (1 - hit) + pp; mix.forEach(([o, f]) => o.load += miss * f);
          c._parts.push({ portion: g * s.w, P, rtt: s.rtt, mix, reg }); } }
    }
    M.pops.forEach(p => { const u = p.load / p.cap; p.err = u > 1 ? (u - 1) / u : 0; p.delay = u > .85 ? Math.min(400, (u - .85) * 600) : 0; p.util = u; });
    M.origins.forEach(o => { const u = o.load / o.cap; o.err = !o.up ? 1 : u > 1 ? (u - 1) / u : 0; o.lat = u > .8 ? Math.min(500, (u - .8) * 900) : 0; o.util = u; push(o.hist, u); });
    if (window.NetTun) NetTun.origins(M);
    const fra = M.dnssec.broken ? .3 : 0;
    for (const c of M.cust) {
      const hit = c.live.hit, w = c.waf, glob = M.edge.ua, prof = PROFILES[effTls(c)];
      const dnsFail = c.dnsWrong * (c.badTarget === 'helios-legacy.lb.area16.net' && M.legacy === 'proxy' ? 0 : 1);
      const tlsOk = c.cert.st === 'valid' ? 1 : c.cert.st === 'http' ? .45 : .03;
      let fp = window.NetTun ? NetTun.fail(c) : 0; if (w.rl === 300 && c.api) fp += .02; if (w.bot === 'challenge') fp += c.api ? .55 : .04; if (w.ua || glob) fp += c.api ? .55 : .08;
      if (c.id === 'orbital' && !prof.kiosk) fp += .04; if (w.nullroute) fp = 1;
      let ok = 0, lat = 0;
      for (const q of c._parts) { const oOk = q.mix.reduce((a, [o, f]) => a + f * (1 - o.err), 0), oLat = q.mix.reduce((a, [o, f]) => a + f * (o.lat + (o.id.startsWith('eu') === (q.reg === 'eu') ? 25 : 70)), 0);
        ok += q.portion * (1 - q.P.err) * (hit + (1 - hit) * oOk); lat += q.portion * (q.rtt + q.P.delay + (1 - hit) * oLat); }
      c.live.ok = clamp(ok * (1 - dnsFail) * (1 - fra) * tlsOk * (1 - Math.min(1, fp)), 0, 1); c.live.p95 = lat * 2.1 + 12; c.live.fp = fp;
      if (c.priv > 0) { const n = c.live.rps * .22 * 60 * .5; c.leaked += n; c.priv = Math.max(0, c.priv - 1); }
      if (!c.cache.bypassAuth && c.id === 'marlow') { c.priv = Math.max(c.priv, c.cache.ttl / 60); }
      push(c.h.ok, c.live.ok); push(c.h.p95, c.live.p95); push(c.h.rps, c.live.rps + c.atk); push(c.h.hit, hit);
    }
  }
  function dnsTick() {
    for (const c of M.cust) { if (!c.hosted) continue; const t = dnsTarget(c);
      if (!t.good) { if (c.badTarget !== t.target) { c.badTarget = t.target; } c.badTTL = t.ttl || 300; c.dnsWrong += (1 - c.dnsWrong) * Math.min(1, 60 / (c.goodTTL || 300)); }
      else { c.goodTTL = t.ttl; c.dnsWrong -= c.dnsWrong * Math.min(1, 60 / (c.badTTL || 300)); if (c.dnsWrong < .002) { c.dnsWrong = 0; c.badTarget = null; } } }
    const D = M.dnssec; if (D.dsPending > 0 && --D.dsPending === 0) { D.ds = D.ksk[D.ksk.length - 1]; log('registrar', 'info', `DS record for area16.net updated to key tag ${D.ds}; resolvers keep the old DS until its TTL runs out (~30 min)`); M.pend.push({ t: 30, f: () => { D.seen = D.ds; log('dnssec', 'info', 'cached DS records expired: resolvers now see DS ' + D.ds); } }); }
    D.broken = !D.ksk.includes(D.seen) && !D.off;
  }
  function feedsTick() {
    for (const f of M.feeds) {
      const c = C(f.cust); let ok = true, why = '';
      if (f.kind === 'SFTP') { const src = M.nwIp || '203.0.113.10'; ok = f.allow.some(a => cidrHas(a, src)); if (!ok) why = `connections from ${src} refused by the allowlist`; }
      if (f.kind === 'Webhook') { ok = !f.verify || f.secrets.includes(M.hpSecret || 'whsec_…a41f'); if (!ok) why = 'signature mismatch on 100% of events'; }
      if (f.kind === 'IPsec VPN') { ok = M.mhPeer !== 'g20' || ['both', 'g20'].includes(f.proposal); f.tunnels = ok ? ['up', 'up'] : ['down', 'down']; if (!ok) why = 'IKE_SA_INIT: NO_PROPOSAL_CHOSEN'; }
      if (f.kind === 'PrivateLink') { ok = !M.mtuBlackhole || M.net.icmpFrag || (M.net.mss && M.net.mss <= 1360); if (M.net.mtu > 1500) ok = false; if (!ok) why = M.net.mtu > 1500 ? 'MTU 9001 on a 1500-byte path: large frames dropped' : 'uploads over 1.4 kB stall: no ICMP fragmentation-needed reaching the sender'; }
      if (f.kind === 'S3 drop') { if (!f.bpa) { if (rnd() < .08) { f.pub++; log('s3-access', 'warn', `GET s3://area16-ingest-kestrel/orders/2026-12-26.csv from ${[185, 45, 91][M.t % 3]}.${M.t % 200}.${(M.t * 7) % 255}.${(M.t * 13) % 255} (anonymous)`); } } }
      if (f.deleted) { ok = false; why = 'bucket deleted'; }
      const per = f.unit.endsWith('/day') ? f.rate / 1440 : f.unit.endsWith('/h') ? f.rate / 60 : f.unit.endsWith('/s') ? f.rate * 60 : f.rate;
      if (ok) { f.backlog = Math.max(0, f.backlog - per * (f.replay ? 6 : 3)); f.st = f.backlog > per * 5 ? 'catching up' : 'ok'; f.why = ''; }
      else { f.backlog += per; f.st = 'failing'; f.why = why; if (M.t % 6 === 0) log(f.id, 'err', why); }
    }
  }
  const ip2n = ip => ip.split('.').reduce((a, b) => a * 256 + +b, 0);
  function cidrHas(cidr, ip) { const [base, bits] = cidr.split('/'), b = +(bits ?? 32); if (b === 0) return true; const m = 2 ** 32 - 2 ** (32 - b); return (ip2n(base) & m) >>> 0 === (ip2n(ip) & m) >>> 0; }

  // ---------------------------------------------------------------- incidents
  const SC = {
    ddos: { name: 'L7 flood on Quanta Games', group: 'Edge & CDN',
      page: 'Origin us-east at 100%. Every customer\'s p95 is up; Quanta Games requests jumped from 4k to 24k/s. Their game servers say players cannot matchmake.',
      setup() { C('quanta').atk = 20000; log('waf', 'warn', 'quanta: request rate 6× baseline, 61% from 3,900 IPs in residential ranges'); log('origin', 'err', 'us-east: 502s rising, upstream connect timeouts'); },
      fixed: () => { const q = C('quanta'); return q.live.pass < 1000 && q.live.ok > .95 && M.origins.every(o => o.load < o.cap); },
      hints: ['Look at the WAF on Quanta\'s distribution: what do the attack requests have in common?', 'Block the top signature (a Go client hammering /api/v2/matchmake with random query strings) and set a per-IP rate limit. A JavaScript challenge breaks game clients: they are not browsers.'],
      root: 'An HTTP flood against Quanta\'s matchmaking endpoint. Every request had a random query string, so none was cached and all of it reached the shared origin, which slowed every other customer too.',
      ideal: 'Block the attack signature on Quanta\'s distribution only, add a per-IP rate limit (600/min), keep bot management score-based for API clients, and never turn on a global challenge or null-route a customer.',
      v: { 'waf:sig:quanta': 'fix', 'waf:rl:quanta': 'fix', 'waf:bot:quanta': 'help', 'waf:ua:quanta': 'help', 'waf:ua:all': 'harm', 'waf:nullroute:quanta': 'harm', 'origin:scale': 'help', 'cache:purgeall': 'harm', 'con:waf': 'help' } },
    hit: { name: 'Orbital cache hit ratio 4%', group: 'Edge & CDN',
      page: 'Origin load doubled at 08:40 and eu-west is shedding requests. Orbital Air\'s cache hit ratio dropped from 85% to 4%.',
      chg: 'orbital-web deploy 2026.12.27-1: assets now loaded with ?v=<build timestamp>&t=<random> (cache busting)',
      setup() { const o = C('orbital'); o.bust = true; o.cache.ignoreQs = false; log('cdn', 'warn', 'orbital: 96% MISS; cache keys now include the full query string'); },
      fixed: () => C('orbital').live.hit > .7 && M.origins.every(o => o.load < o.cap),
      hints: ['What changed in Orbital\'s requests? Compare the cache key with a request URL (curl it).', 'Ignore query strings in Orbital\'s cache key (or allow only `v`). Then the misses stop reaching the origin.'],
      root: 'Orbital\'s deploy appended a random `t=` parameter to every asset URL. Their distribution kept the full query string in the cache key, so each request was a new object, a miss, and a trip to the shared origin.',
      ideal: 'Ignore query strings in Orbital\'s cache key, keep origin shield on, and ask Orbital to version assets by path or a single `v` parameter.',
      v: { 'cache:ignoreqs:orbital': 'fix', 'cache:ttl:orbital': 'noop', 'origin:scale': 'help', 'cache:purge:orbital': 'harm', 'cache:purgeall': 'harm', 'cache:shield:orbital': 'help', 'con:curl': 'help' } },
    bgp: { name: 'Europe routed to Tokyo', group: 'Edge & CDN',
      page: 'p95 latency for European users went from 40 ms to over 300 ms at 08:51. London POP near capacity. Nothing is down.',
      chg: 'router fra-er1: config v43 pushed (prefix-list cleanup, NETOPS-9902)',
      setup() { const p = M.pops.find(x => x.id === 'fra'); p.announce = false; p.cfg = 43; log('bgp', 'warn', `fra-er1: ${ANYCAST} no longer advertised to transit (0 prefixes sent)`); },
      fixed: () => M.pops.find(x => x.id === 'fra').announce,
      hints: ['Check BGP: which POPs announce the anycast prefix? Then look at the last router change.', 'Roll back fra-er1 to config v42. The prefix-list in v43 dropped the anycast /24.'],
      root: 'A router config cleanup at Frankfurt removed the anycast /24 from the export prefix-list, so fra stopped announcing it. European users fell through to London (overloaded), Ashburn and Tokyo.',
      ideal: 'Roll back fra-er1 to v42, then fix the prefix-list in review with a check that every POP still exports the anycast prefix.',
      v: { 'bgp:rollback:fra': 'fix', 'bgp:announce:fra': 'fix', 'pop:cfg43': 'harm', 'pop:drain:lhr': 'harm', 'bgp:announce:lhr': 'harm', 'pop:drain:fra': 'noop', 'con:bgp': 'help', 'con:traceroute': 'help', 'con:router': 'help' } },
    origin: { name: 'Origin down, traffic still sent', group: 'Edge & CDN',
      page: '28% of North American API requests fail with 502. us-east reports healthy in DNS, but its gateway is not answering.',
      setup() { const o = M.origins.find(x => x.id === 'us-east'); o.up = false; o.hc = false; log('origin', 'err', 'us-east api-gw: connect() timed out (10.20.0.0/16 unreachable after TGW route change)'); log('healthcheck', 'info', 'us-east health check paused since 2026-12-20 (maintenance MNT-311, never resumed)'); },
      fixed: () => { const o = M.origins.find(x => x.id === 'us-east'); return (o.hc || o.w === 0) && M.cust.every(c => c.live.ok > .97); },
      hints: ['Why does the edge still send misses to a dead origin? Look at the health checks.', 'Resume the us-east health check (or set its weight to 0). If us-west then overloads, scale it.'],
      root: 'us-east lost its route to the gateway subnet, and its health check had been paused for maintenance a week earlier and never resumed, so the edge kept sending misses there.',
      ideal: 'Resume the health check, let failover move traffic to us-west, scale us-west if it runs hot, and alert on paused health checks older than a day.',
      v: { 'origin:hc:us-east': 'fix', 'origin:w:us-east': 'fix', 'origin:scale': 'help', 'cache:purgeall': 'harm', 'origin:hc:us-west': 'harm', 'origin:w:us-west': 'harm' } },
    dnsbad: { name: 'Helios API unreachable after DNS change', group: 'DNS',
      page: 'Helios Pay: "our API has been down for 40 minutes". 93% of their requests never reach us.',
      chg: 'CHG-8812 (helios-pay.example): api CNAME d2hp.cdn.area16.net → helios-legacy.lb.area16.net, TTL 300 → 86400 ("migrate to new LB")',
      setup() { const r = findRec('helios-pay.example', 'api', 'CNAME'); const before = { ...r }; r.value = 'helios-legacy.lb.area16.net'; r.ttl = 86400; M.changes.push({ id: 'CHG-8812', t: '08:20', zone: 'helios-pay.example', who: 'k.osei (Helios ticket)', desc: 'api: CNAME → helios-legacy.lb.area16.net, TTL 86400', rid: r.id, before, after: { ...r } }); const c = C('helios'); c.dnsWrong = .93; c.badTarget = r.value; c.badTTL = 86400; c.goodTTL = 300; },
      fixed: () => { const c = C('helios'); return dnsTarget(c).good && (M.legacy === 'proxy' || c.dnsWrong < .05); },
      hints: ['dig the name. Where does it point, and for how long will resolvers remember that answer?', 'Revert CHG-8812. Resolvers will keep the bad answer for up to 24 h, so bring the legacy LB IP back as a proxy to Helios\'s CDN until they expire.'],
      root: 'A ticketed change pointed api.helios-pay.example at a load balancer decommissioned last week, and raised the TTL to 24 hours. Reverting the record fixes new lookups only: most resolvers had already cached the bad answer for a day.',
      ideal: 'Revert the record, bring 192.0.2.14 back as a proxy to Helios\'s distribution until the cached answers expire, flush the big public resolvers, and lower TTLs before (not during) a migration.',
      v: { 'dns:revert:CHG-8812': 'fix', 'dns:good': 'fix', 'dns:bad': 'harm', 'lb:legacy': 'fix', 'resolver:flush': 'help', 'con:dig': 'help', 'cache:purge:helios': 'noop' } },
    dnssec: { name: 'SERVFAIL for a third of users', group: 'DNS',
      page: 'Every customer lost ~30% of traffic at 08:00. Users on some ISPs and on 8.8.8.8 get SERVFAIL for anything under cdn.area16.net. Others are fine.',
      chg: 'dnssec-keymgr: KSK rollover for area16.net, new KSK 48211 published, old KSK 31337 removed',
      setup() { const D = M.dnssec; D.ksk = [48211]; D.ds = 31337; D.seen = 31337; D.broken = true; log('dnssec', 'warn', 'area16.net: KSK 31337 retired, DS at registrar still references 31337'); },
      fixed: () => !M.dnssec.broken,
      hints: ['Only validating resolvers fail. Compare the DNSKEY records with the DS record at the registrar.', 'Publish the old KSK again to stop the outage now, then submit the new DS to the registrar. Remove the old key only after the DS TTL has passed.'],
      root: 'An automated KSK rollover removed the old key before the registrar had the new DS record. Validating resolvers could no longer build a chain of trust and returned SERVFAIL for every name in area16.net, which every customer\'s CDN hostname depends on.',
      ideal: 'Re-publish the old KSK at once, submit the new DS, wait out the parent DS TTL, then retire the old key. Make the rollover check the parent DS before removing anything.',
      v: { 'dnssec:oldksk': 'fix', 'dnssec:ds': 'fix', 'dnssec:off': 'harm', 'resolver:flush': 'noop', 'con:dig': 'help' } },
    cert: { name: 'Kestrel certificate expired', group: 'Security',
      page: 'www.kestrel-retail.example shows "Your connection is not private". Their certificate expired at 02:00 and auto-renew has been failing for 30 days.',
      setup() { const c = C('kestrel'); c.cert.exp = -.3; c.cert.st = 'expired'; c.cert.err = 'CAA record for kestrel-retail.example does not authorise letsencrypt.org'; const r = findRec('kestrel-retail.example', '@', 'CAA'); r.value = '0 issue "digicert.com"'; r.note = 'changed by kestrel-secops via API, 2026-11-26'; log('acme', 'err', 'kestrel: order failed: urn:ietf:params:acme:error:caa'); },
      fixed: () => C('kestrel').cert.st === 'valid',
      hints: ['Read the ACME log for Kestrel. What stops the CA from issuing?', 'Kestrel\'s CAA record allows only DigiCert. Add (or restore) `0 issue "letsencrypt.org"` and renew, or ask Kestrel for a DigiCert certificate to upload.'],
      root: 'Kestrel\'s security team changed their CAA record to allow only DigiCert, so Let\'s Encrypt refused to renew. The renewal had failed every day for 30 days and the expiry warnings went to an unmonitored mailbox.',
      ideal: 'Add a CAA record for letsencrypt.org (agreed with Kestrel), renew, and page on renewal failures with 21 days to spare.',
      v: { 'dns:good': 'fix', 'dns:bad': 'harm', 'cert:renew:kestrel': 'fix', 'cert:upload:kestrel': 'help', 'cert:http:kestrel': 'harm', 'con:acme': 'help', 'con:openssl': 'help' } },
    tls: { name: 'TLS 1.0 on a bank', group: 'Security',
      page: 'Northwind Bank\'s auditor found TLS 1.0 and CBC ciphers on api.northwind-bank.example. Their compliance deadline is today.',
      chg: 'edge: per-customer TLS overrides consolidated (CHG-8790); default profile modern → compat so Orbital Air\'s airport kiosks keep working',
      setup() { M.edge.tlsDefault = 'compat'; C('orbital').tls.profile = 'default'; log('tls-scan', 'warn', 'northwind, helios, marlow: TLS 1.0 enabled (grade C)'); },
      fixed: () => ['northwind', 'helios', 'marlow'].every(id => effTls(C(id)) !== 'compat') && effTls(C('orbital')) === 'compat',
      hints: ['The change was made for one customer. Which distributions inherit the edge default?', 'Put Orbital on the compat profile explicitly, then set the edge default back to modern. Changing the default alone breaks Orbital\'s kiosks.'],
      root: 'A cleanup removed per-customer TLS overrides, and to keep Orbital Air\'s old airport kiosks working the edge-wide default was changed to compat. Every customer on the default, including a bank, a payments company and a health portal, started accepting TLS 1.0.',
      ideal: 'Give Orbital an explicit compat profile, return the default to modern, and require per-customer profiles for exceptions.',
      v: { 'tls:profile:orbital': 'fix', 'tls:global': 'fix', 'tls:global:breaks': 'harm', 'tls:profile:northwind': 'help', 'tls:profile:helios': 'help', 'tls:profile:marlow': 'help', 'con:openssl': 'help' } },
    cachepriv: { name: 'Patient data in the cache', group: 'Security',
      page: 'Marlow Health: two patients report seeing someone else\'s name and appointments in the portal. Started after this morning\'s CDN change.',
      chg: 'marlow CDN: cache authenticated requests ON, TTL 3600 (CHG-8799, "speed up the portal")',
      setup() { const c = C('marlow'); c.cache.bypassAuth = false; c.priv = 60; log('cdn', 'warn', 'marlow: /api/me served with x-cache: HIT'); },
      fixed: () => { const c = C('marlow'); return c.cache.bypassAuth && c.priv <= 0; },
      hints: ['curl /api/me with two different users\' cookies. Who gets whose response?', 'Bypass the cache for authenticated requests, then purge Marlow\'s cache: cached private responses otherwise live until their 1-hour TTL.'],
      root: 'A change to speed up the portal cached authenticated responses. The cache key ignored the session cookie, so the first patient\'s /api/me was served to everyone who asked within the hour.',
      ideal: 'Bypass the cache for requests with credentials, purge Marlow\'s distribution, tell Marlow so they can meet their breach-notification duty, and test cache rules with two identities before rollout.',
      v: { 'cache:bypassauth:marlow': 'fix', 'cache:purge:marlow': 'fix', 'notify:marlow': 'help', 'cache:ttl:marlow': 'help', 'cache:purgeall': 'harm', 'con:curl': 'help' } },
    pii: { name: 'Customer upload bucket is public', group: 'Security',
      page: 'Security Hub (critical): s3://area16-ingest-kestrel allows public read. It holds Kestrel\'s order exports: names, emails, addresses.',
      chg: 'terraform TF-2231: block_public_access = false on area16-ingest-kestrel ("serve product images directly from S3")',
      setup() { const f = M.feeds.find(x => x.id === 'kr-s3'); f.bpa = false; log('security-hub', 'err', 'S3.8: area16-ingest-kestrel Block Public Access disabled'); },
      fixed: () => { const f = M.feeds.find(x => x.id === 'kr-s3'); return f.bpa && !f.deleted; },
      hints: ['Who changed the bucket, and why? Check the access log: has anyone read it?', 'Turn Block Public Access back on. Images belong on Kestrel\'s CDN with origin access control, not in the ingest bucket.'],
      root: 'A terraform change meant for an image bucket disabled Block Public Access on Kestrel\'s ingest bucket. Order exports were readable anonymously, and the access log shows a few anonymous downloads.',
      ideal: 'Re-enable Block Public Access, check the access log for anonymous reads, notify Kestrel, serve images through the CDN with origin access control, and enforce BPA with an SCP.',
      v: { 's3:bpa': 'fix', 'notify:kestrel': 'help', 's3:delete': 'harm', 'con:s3': 'help' } },
    sftp: { name: 'Northwind files not arriving', group: 'Customer data',
      page: 'Northwind Bank\'s 06:00 ledger files never arrived. Downstream reconciliation is blocked.',
      setup() { M.nwIp = '203.0.113.77'; M.feeds.find(x => x.id === 'nw-sftp').backlog = 3; M.ticket = 'NW-4471 (from Northwind, signed): "new egress NAT 203.0.113.77 from 06:00, please allowlist"'; log('ticket', 'info', 'NW-4471 from Northwind: new egress NAT 203.0.113.77 effective 06:00'); },
      fixed: () => { const f = M.feeds.find(x => x.id === 'nw-sftp'); return f.allow.some(a => cidrHas(a, '203.0.113.77')) && !f.allow.some(a => a.endsWith('/0') || cidrHas(a, '45.155.205.11')); },
      hints: ['Read the SFTP auth log. Two addresses are being refused: are both Northwind?', 'Allowlist 203.0.113.77/32: it presents Northwind\'s key and matches their ticket. Do not allow 45.155.205.11, which is guessing root passwords.'],
      root: 'Northwind moved its egress to a new NAT address and told us in a ticket nobody actioned. The allowlist refused the new address. Meanwhile a scanner was trying passwords from another address.',
      ideal: 'Allowlist the new /32 after checking it presents Northwind\'s key, keep the old one until they confirm cutover, and route allowlist tickets to on-call.',
      v: { 'sftp:allow': 'fix', 'harm:sftp': 'harm', 'sftp:other': 'noop', 'sftp:rm': 'noop', 'con:sftp': 'help' } },
    webhook: { name: 'Helios webhooks rejected', group: 'Customer data',
      page: 'Every Helios payment webhook since 08:12 fails signature verification. Their retry queue holds 70,000 events.',
      setup() { M.hpSecret = 'whsec_…c09e'; M.feeds.find(x => x.id === 'hp-hook').backlog = 7e4; log('hp-hook', 'err', 'HMAC verification failed (expected whsec_…a41f)'); log('ticket', 'info', 'Helios status page: "webhook signing secrets rotated 08:12 UTC as part of our quarterly rotation"'); },
      fixed: () => { const f = M.feeds.find(x => x.id === 'hp-hook'); return f.verify && f.secrets.includes('whsec_…c09e'); },
      hints: ['What changed on Helios\'s side at 08:12?', 'Add Helios\'s new signing secret alongside the old one, then replay the queued events. Never turn verification off.'],
      root: 'Helios rotated its webhook signing secret on schedule. We only held the old secret, so every event failed verification and queued on their side.',
      ideal: 'Accept both secrets during the rotation window, replay the backlog, and subscribe to customers\' rotation notices (or fetch secrets from their key endpoint).',
      v: { 'webhook:add': 'fix', 'webhook:replay': 'help', 'webhook:noverify': 'harm', 'con:webhook': 'help' } },
    vpn: { name: 'Marlow VPN down', group: 'Customer data',
      page: 'Both IPsec tunnels to Marlow Health went down at 07:30. HL7 messages from their hospitals are queueing.',
      setup() { M.mhPeer = 'g20'; const f = M.feeds.find(x => x.id === 'mh-vpn'); f.proposal = 'g14'; log('ike', 'err', 'mh-vpn: IKE_SA_INIT failed: NO_PROPOSAL_CHOSEN'); log('ticket', 'info', 'Marlow: "firewall upgraded to FortiOS 7.6 overnight"'); },
      fixed: () => ['both', 'g20'].includes(M.feeds.find(x => x.id === 'mh-vpn').proposal),
      hints: ['Read the IKE log: what does Marlow\'s side propose, and what do we accept?', 'Accept AES-256-GCM with DH group 20 (or offer both proposals). Restarting the tunnel changes nothing.'],
      root: 'Marlow\'s firewall upgrade changed its IKEv2 proposal to AES-256-GCM with DH group 20. Our side only accepted AES-256-CBC with group 14, so negotiation failed on both tunnels.',
      ideal: 'Offer group 20 (and keep 14 during the transition), agree a proposal list with Marlow, and alert on a tunnel down for more than 5 minutes.',
      v: { 'vpn:proposal': 'fix', 'vpn:restart': 'noop', 'vpn:public': 'harm', 'con:ike': 'help' } },
    mtu: { name: 'Kestrel uploads hang', group: 'Customer data',
      page: 'Kestrel\'s product-image uploads over PrivateLink hang mid-transfer. Small API calls on the same link work.',
      chg: 'sg-ingest-link: tightened to "TCP 443 only" (SEC-1201)',
      setup() { M.mtuBlackhole = true; M.net.icmpFrag = false; log('kr-link', 'err', 'uploads stalled: 0 bytes acknowledged after TLS handshake for objects > 1.4 kB'); },
      fixed: () => M.net.icmpFrag || (M.net.mss && M.net.mss <= 1360),
      hints: ['Small requests work and large ones hang. Try a ping with the don\'t-fragment bit at a few sizes.', 'The link\'s path MTU is 1400. The security-group change dropped ICMP "fragmentation needed", so senders never learn it. Allow that ICMP type, or clamp the TCP MSS to 1360.'],
      root: 'The tunnel overhead leaves a 1,400-byte path MTU. Tightening the security group to TCP 443 only also dropped ICMP type 3 code 4, so path MTU discovery broke and every full-size packet vanished.',
      ideal: 'Allow ICMP fragmentation-needed in the security group, clamp the MSS on the link as a second line, and test changes with large transfers.',
      v: { 'sg:icmp': 'fix', 'net:mss': 'fix', 'net:mtu': 'harm', 'con:ping': 'help', 'con:tcpdump': 'help' } }
  };

  // ---------------------------------------------------------------- actions
  function grade(id) { const s = M.scen && SC[M.scen]; if (!s) return null; const v = s.v || {}; return v[id] ?? v[id.split(':').slice(0, 3).join(':')] ?? v[id.split(':').slice(0, 2).join(':')] ?? v[id.split(':')[0]] ?? null; }
  function record(id, label) { if (!M.scen || M.resolved) return; M.acts.push({ t: now(), id, label: (M.actor ? `[${M.actor}] ` : '') + label, v: grade(id) || 'noop', by: M.actor || 'you' }); }
  const dnsHealth = () => M.cust.filter(c => c.hosted && dnsTarget(c).good).length * 10 + (caaAllows('kestrel-retail.example', 'letsencrypt.org') ? 1 : 0);
  function act(id, arg) {
    if (/^(dev|cfg|host|lab):/.test(id) && window.NetDev) { const r = NetDev.act(id, arg); emit(); return r; }
    if (/^(tun|rp):/.test(id) && window.NetTun) { const r = NetTun.act(id, arg); emit(); return r; }
    if (/^dns:(add|edit|del|revert)/.test(id)) { const h0 = dnsHealth(); act2(id, arg, gid => { const h1 = dnsHealth(); return h1 > h0 ? (id.startsWith('dns:revert') ? id : 'dns:good') : h1 < h0 ? 'dns:bad' : id.startsWith('dns:revert') ? id : 'dns:other'; }); return; }
    act2(id, arg);
  }
  function act2(id, arg, regrade) {
    const p = id.split(':'), a = p[0] + ':' + p[1], k = p.slice(2).join(':'), c = k && C(k); let label = id, gid = id;
    switch (a) {
      case 'cache:ttl': c.cache.ttl = +arg; label = `${c.name}: cache TTL → ${arg} s`; break;
      case 'cache:ignoreqs': c.cache.ignoreQs = !c.cache.ignoreQs; label = `${c.name}: ${c.cache.ignoreQs ? 'ignore' : 'include'} query strings in the cache key`; log('cdn', 'info', label); break;
      case 'cache:bypassauth': c.cache.bypassAuth = !c.cache.bypassAuth; label = `${c.name}: ${c.cache.bypassAuth ? 'bypass the cache for' : 'cache'} authenticated requests`; log('cdn', 'info', label); break;
      case 'cache:shield': c.cache.shield = !c.cache.shield; label = `${c.name}: origin shield ${c.cache.shield ? 'on' : 'off'}`; break;
      case 'cache:purge': c.cache.purged = M.t; if (c.cache.bypassAuth) c.priv = 0; label = `Purged ${c.name}'s cache`; log('cdn', 'info', `${c.cdn}: purge everything (${num(c.hit0 * 4e6)} objects)`); break;
      case 'cache:purgeall': M.cust.forEach(x => { x.cache.purged = M.t; if (x.cache.bypassAuth) x.priv = 0; }); label = 'Purged every customer\'s cache'; log('cdn', 'warn', 'purge everything on all distributions: origin stampede expected'); break;
      case 'waf:mode': c.waf.mode = arg; label = `${c.name}: WAF ${arg}`; break;
      case 'waf:rl': c.waf.rl = +arg; label = `${c.name}: rate limit ${+arg ? arg + '/min per IP' : 'off'}`; break;
      case 'waf:bot': c.waf.bot = arg; label = `${c.name}: bot management ${arg}`; break;
      case 'waf:ua': if (k === 'all') { M.edge.ua = !M.edge.ua; label = `Under-attack mode (JS challenge) ${M.edge.ua ? 'ON for every customer' : 'off globally'}`; } else { c.waf.ua = !c.waf.ua; label = `${c.name}: under-attack mode ${c.waf.ua ? 'on' : 'off'}`; } break;
      case 'waf:sig': if (!c.waf.sigs.includes(arg)) c.waf.sigs.push(arg); label = `${c.name}: WAF rule blocks signature ${arg}`; log('waf', 'info', label); break;
      case 'waf:nullroute': c.waf.nullroute = !c.waf.nullroute; label = `${c.name}: ${c.waf.nullroute ? 'null-routed (all traffic dropped)' : 'null route removed'}`; log('edge', c.waf.nullroute ? 'err' : 'info', label); break;
      case 'tls:profile': c.tls.profile = arg; label = `${c.name}: TLS profile → ${arg}`; break;
      case 'tls:global': M.edge.tlsDefault = arg; label = `Edge default TLS profile → ${arg}`; log('edge', 'info', label); if (effTls(C('orbital')) !== 'compat') { gid = 'tls:global:breaks'; log('orbital', 'err', 'airport kiosks: handshake failure (client offers TLS 1.0 only)'); } break;
      case 'tls:hsts': c.tls.hsts = !c.tls.hsts; label = `${c.name}: HSTS ${c.tls.hsts ? 'on' : 'off'}`; break;
      case 'tls:mtls': c.tls.mtls = !c.tls.mtls; label = `${c.name}: client certificates ${c.tls.mtls ? 'required' : 'off'}`; break;
      case 'cert:renew': { label = `${c.name}: renew certificate`; const z = c.zone || c.domain.split('.').slice(1).join('.'); if (c.hosted && !caaAllows(z, 'letsencrypt.org')) { c.cert.err = `CAA record for ${z} does not authorise letsencrypt.org`; log('acme', 'err', `${c.id}: order failed: urn:ietf:params:acme:error:caa`); } else { c.cert.pending = 2; log('acme', 'info', `${c.id}: order created, DNS-01 challenge via _acme-challenge CNAME`); } break; }
      case 'cert:upload': c.cert.upload = 18; label = `${c.name}: asked for their own certificate to upload`; log('ticket', 'info', `${c.name}: requested a DigiCert certificate for ${c.domain}`); break;
      case 'cert:http': c.cert.st = 'http'; label = `${c.name}: serve over plain HTTP`; log('edge', 'err', `${c.domain}: TLS disabled; HSTS clients will refuse`); break;
      case 'dns:add': { const o = typeof arg === 'string' ? JSON.parse(arg) : arg; const Z = M.zones[o.zone]; if (!Z) break; const r = rec(o.zone, o.name || '@', o.type, o.value, +o.ttl || 300); Z.records.push(r); const ch = 'CHG-' + (8900 + ++M.chg); M.changes.push({ id: ch, t: now(), zone: o.zone, who: 'you', desc: `add ${r.name} ${r.type} ${r.value}`, rid: r.id, before: null, after: { ...r } }); label = `DNS: added ${r.name}.${o.zone} ${r.type} ${r.value}`; log('dns', 'info', label); break; }
      case 'dns:edit': { const o = typeof arg === 'string' ? JSON.parse(arg) : arg; const r = Object.values(M.zones).flatMap(z => z.records).find(x => x.id === k); if (!r) break; const before = { ...r }; if (o.value != null) r.value = o.value; if (o.ttl != null) r.ttl = +o.ttl; const ch = 'CHG-' + (8900 + ++M.chg); M.changes.push({ id: ch, t: now(), zone: r.zone, who: 'you', desc: `${r.name} ${r.type}: ${before.value} → ${r.value}, TTL ${r.ttl}`, rid: r.id, before, after: { ...r } }); label = `DNS: ${r.name}.${r.zone} ${r.type} → ${r.value} (TTL ${r.ttl})`; gid = 'dns:edit'; log('dns', 'info', label); break; }
      case 'dns:del': { for (const z of Object.values(M.zones)) { const i = z.records.findIndex(x => x.id === k); if (i >= 0) { const [r] = z.records.splice(i, 1); M.changes.push({ id: 'CHG-' + (8900 + ++M.chg), t: now(), zone: z.name, who: 'you', desc: `delete ${r.name} ${r.type} ${r.value}`, rid: r.id, before: r, after: null }); label = `DNS: deleted ${r.name}.${z.name} ${r.type}`; gid = 'dns:del'; log('dns', 'info', label); } } break; }
      case 'dns:revert': { const ch = M.changes.find(x => x.id === k); if (!ch || ch.reverted) break; const Z = M.zones[ch.zone]; const i = Z.records.findIndex(x => x.id === ch.rid); if (ch.before) { if (i >= 0) Z.records[i] = { ...ch.before }; else Z.records.push({ ...ch.before }); } else if (i >= 0) Z.records.splice(i, 1); ch.reverted = true; label = `DNS: reverted ${ch.id}`; log('dns', 'info', `${ch.id} reverted: ${ch.desc}`); break; }
      case 'dnssec:oldksk': if (!M.dnssec.ksk.includes(31337)) M.dnssec.ksk.unshift(31337); label = 'DNSSEC: re-published old KSK 31337'; log('dnssec', 'info', 'DNSKEY set now 31337 + 48211'); break;
      case 'dnssec:ds': M.dnssec.dsPending = 8; label = 'DNSSEC: submitted DS 48211 to the registrar'; log('registrar', 'info', 'DS update for area16.net submitted (processing ~8 min)'); break;
      case 'dnssec:off': M.pend.push({ t: 20, f: () => { M.dnssec.off = true; log('dnssec', 'info', 'cached DS records expired: validators now treat area16.net as unsigned'); } }); label = 'DNSSEC: removed the DS record (zone unsigned)'; log('registrar', 'warn', 'DS removed at the registrar; resolvers keep the cached DS for its TTL'); break;
      case 'lb:legacy': M.legacyT = 4; label = 'Restored 192.0.2.14 as a proxy to Helios\'s CDN'; log('lb', 'info', 'helios-legacy: provisioning proxy on 192.0.2.14 → d2hp.cdn.area16.net'); break;
      case 'resolver:flush': M.cust.forEach(x => x.dnsWrong *= .6); label = 'Requested cache flush at the big public resolvers'; log('dns', 'info', 'flush requested at 8.8.8.8, 1.1.1.1, 9.9.9.9 for the affected names'); break;
      case 'origin:hc': { const o = M.origins.find(x => x.id === k); o.hc = !o.hc; label = `Origin ${k}: health check ${o.hc ? 'resumed' : 'paused'}`; log('healthcheck', 'info', `${k}: ${o.hc ? (o.up ? 'healthy' : 'UNHEALTHY, removed from rotation') : 'paused'}`); break; }
      case 'origin:w': { const o = M.origins.find(x => x.id === k); o.w = +arg; label = `Origin ${k}: weight → ${arg}`; break; }
      case 'origin:scale': { const o = M.origins.find(x => x.id === k); M.pend.push({ t: 10, f: () => { o.cap = Math.round(o.cap * 1.5); log('origin', 'info', `${k}: capacity now ${num(o.cap)} req/s`); } }); label = `Origin ${k}: scale out +50% (10 min)`; gid = 'origin:scale'; log('origin', 'info', `${k}: scaling out, new gateways in ~10 min`); break; }
      case 'bgp:rollback': { const P = M.pops.find(x => x.id === k); P.cfg = 42; P.announce = true; label = `${k}-er1: rolled back to config v42`; log('bgp', 'info', `${k}-er1: ${ANYCAST} advertised to 4 transit peers`); break; }
      case 'bgp:announce': { const P = M.pops.find(x => x.id === k); P.announce = !P.announce; label = `${k}: anycast ${P.announce ? 'announced' : 'withdrawn'}`; log('bgp', P.announce ? 'info' : 'warn', label); break; }
      case 'pop:cfg': { const P = M.pops.find(x => x.id === k), v = +arg, was = P.cfg; P.cfg = v; P.announce = v !== 43; if (v === 42 && was !== 42) gid = 'bgp:rollback:' + k; else if (v === 43) gid = 'pop:cfg43:' + k;
        label = `${k}-er1: edge config v${was} → v${v}`; log('deploy', v === 43 ? 'warn' : 'info', `${k}-er1: config v${v} committed${v === 43 ? `; ${ANYCAST} no longer advertised (route-map cleanup dropped the anycast prefix-list)` : ''}`); break; }
      case 'pop:scale': { const P = M.pops.find(x => x.id === k); M.pend.push({ t: 5, f: () => { P.cap = Math.round(P.cap * 1.5); log('edge', 'info', `${k}: burst capacity online, ${num(P.cap)} req/s`); } }); label = `${k}: add burst edge capacity +50% (5 min)`; gid = 'pop:scale'; log('edge', 'info', `${k}: provisioning burst servers`); break; }
      case 'pop:drain': { const P = M.pops.find(x => x.id === k); P.drained = !P.drained; label = `${k}: ${P.drained ? 'drained' : 'back in service'}`; log('edge', 'info', label); break; }
      case 'sftp:allow': { const f = M.feeds.find(x => x.id === 'nw-sftp'); if (!/^\d+\.\d+\.\d+\.\d+(\/\d+)?$/.test(arg)) break; const v = arg.includes('/') ? arg : arg + '/32'; if (!f.allow.includes(v)) f.allow.push(v); label = `SFTP allowlist + ${v}`; gid = v.endsWith('/0') || cidrHas(v, '45.155.205.11') ? 'harm:sftp' : cidrHas(v, '203.0.113.77') ? 'sftp:allow' : 'sftp:other'; log('sftp', 'info', label); break; }
      case 'sftp:rm': { const f = M.feeds.find(x => x.id === 'nw-sftp'); f.allow = f.allow.filter(x => x !== arg); label = `SFTP allowlist − ${arg}`; break; }
      case 'webhook:add': { const f = M.feeds.find(x => x.id === 'hp-hook'); const s = M.hpSecret || 'whsec_…c09e'; if (!f.secrets.includes(s)) f.secrets.push(s); label = `Helios webhook: added signing secret ${s} (old one kept)`; log('hp-hook', 'info', label); break; }
      case 'webhook:noverify': { const f = M.feeds.find(x => x.id === 'hp-hook'); f.verify = !f.verify; label = `Helios webhook: signature verification ${f.verify ? 'on' : 'OFF'}`; gid = f.verify ? 'webhook:verify' : 'webhook:noverify'; break; }
      case 'webhook:replay': { const f = M.feeds.find(x => x.id === 'hp-hook'); f.replay = true; label = 'Asked Helios to replay queued events'; break; }
      case 'vpn:proposal': { const f = M.feeds.find(x => x.id === 'mh-vpn'); f.proposal = arg; label = `Marlow VPN: accept ${{ g14: 'AES-256-CBC / SHA-256 / DH 14', g20: 'AES-256-GCM / PRF-SHA384 / DH 20', both: 'both proposals' }[arg]}`; gid = arg === 'g14' ? 'vpn:g14' : 'vpn:proposal'; break; }
      case 'vpn:restart': label = 'Marlow VPN: restarted both tunnels'; log('ike', 'info', 'mh-vpn: tunnels reset, renegotiating'); break;
      case 'vpn:public': label = 'Marlow feed: moved to the public internet (TLS only)'; log('mh-vpn', 'warn', 'PHI feed rerouted over the internet'); break;
      case 's3:bpa': { const f = M.feeds.find(x => x.id === 'kr-s3'); f.bpa = !f.bpa; label = `area16-ingest-kestrel: Block Public Access ${f.bpa ? 'on' : 'off'}`; log('s3', f.bpa ? 'info' : 'warn', label); break; }
      case 's3:pii': { const f = M.feeds.find(x => x.id === 'kr-s3'); f.pii = arg; label = `Kestrel drop: PII ${arg}`; break; }
      case 's3:delete': { const f = M.feeds.find(x => x.id === 'kr-s3'); f.deleted = true; f.bpa = true; label = 'Deleted area16-ingest-kestrel (and its contents)'; log('s3', 'err', 'bucket deleted: 41 days of Kestrel order exports gone'); break; }
      case 'sg:icmp': M.net.icmpFrag = !M.net.icmpFrag; label = `${M.net.sg}: ICMP fragmentation-needed ${M.net.icmpFrag ? 'allowed' : 'dropped'}`; break;
      case 'net:mss': M.net.mss = +arg; label = `Kestrel link: TCP MSS clamp ${+arg ? arg : 'off'}`; break;
      case 'net:mtu': M.net.mtu = +arg; label = `Kestrel link MTU → ${arg}`; gid = +arg > 1500 ? 'net:mtu' : 'net:mtu-ok'; break;
      default: if (p[0] === 'notify' && C(p[1])) { const n = C(p[1]).name; label = `Notified ${n} (security / privacy incident)`; log('comms', 'info', `${n} notified via their incident contact`); }
    }
    record(regrade ? regrade(gid) : gid, label); emit();
  }

  // ---------------------------------------------------------------- console
  const out = lines => { M.out.push(...lines); if (M.out.length > 500) M.out.splice(0, M.out.length - 500); };
  const reg2 = a => { const i = a.indexOf('--from'); return i >= 0 ? a[i + 1] : (a.find(x => /^@(na|eu|ap)$/.test(x)) || '@na').slice(1); };
  function cmd(line) {
    const a = line.trim().split(/\s+/), c0 = a[0] || ''; out(['$ ' + line]); const host = a.find((x, i) => i > 0 && /[a-z0-9-]+\.[a-z]/.test(x) && !x.startsWith('-') && !x.startsWith('@'))?.replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
    const cu = host && M.cust.find(c => c.domain === host || c.cdn === host);
    switch (c0) {
      case '': return;
      case 'clear': M.out = []; return;
      case 'help': out(['tools (read-only unless noted):', '  dig <name> [A|CNAME|CAA|TXT|DNSKEY|DS] [@na|@eu|@ap] [+dnssec]', '  curl -sv https://<domain>/<path> [-H "Cookie: session=bob"]', '  openssl s_client -connect <domain>:443 [-tls1|-tls1_2|-tls1_3]', '  traceroute <domain> --from na|eu|ap', '  bgp show ' + ANYCAST + '            looking glass: who announces the anycast prefix', '  show router <pop>                  config history of a POP edge router', '  waf top <customer>                 top request signatures on a distribution', '  acme-log <customer> · sftp-log northwind · webhook-log helios · ike-log marlow',
        '  wg show · tunnels · proxy routes · proxy-log <customer> · curl -i --http1.1 -H "Upgrade: websocket" https://play.quanta-games.example/ws', '  s3 status area16-ingest-kestrel · ping -M do -s <size> uploads.ingest.area16.net · tcpdump -i link-kestrel icmp', '  clear']); return;
      case 'dig': { if (!host) { out(['usage: dig <name> [type] [@na|@eu|@ap]']); return; } const type = (a.find(x => /^(A|AAAA|CNAME|CAA|TXT|DNSKEY|DS|NS|MX)$/i.test(x)) || 'A').toUpperCase(), from = reg2(a), sec = a.includes('+dnssec');
        record('con:dig', `dig ${host} ${type}`);
        if (type === 'DNSKEY' && host === 'area16.net') { out([`;; ANSWER SECTION:`, ...M.dnssec.ksk.map(k => `area16.net.   3600 IN DNSKEY 257 3 13 (KSK; key id = ${k})`), 'area16.net.   3600 IN DNSKEY 256 3 13 (ZSK; key id = 60912)']); return; }
        if (type === 'DS' && host === 'area16.net') { out([';; ANSWER SECTION (from .net, the parent):', M.dnssec.off ? ';; (no DS: zone is unsigned for validators)' : `area16.net.   86400 IN DS ${M.dnssec.ds} 13 2 9F3C…`, M.dnssec.broken ? `;; DS ${M.dnssec.ds} matches no DNSKEY in the zone (published: ${M.dnssec.ksk.join(', ')})` : '']); return; }
        if (type === 'CAA' || type === 'TXT' || type === 'MX' || type === 'NS') { const zn = zoneOf(host); const rel = zn && (host === zn ? '@' : host.slice(0, -zn.length - 1)); const rs = zn ? M.zones[zn].records.filter(r => r.name === rel && r.type === type) : []; out([`;; ->>HEADER<<- status: ${zn ? 'NOERROR' : 'NXDOMAIN'}`, ';; ANSWER SECTION:', ...rs.map(r => `${host}.  ${r.ttl} IN ${r.type} ${r.value}`)]); return; }
        const validating = from === 'eu' || from === 'na' && rnd() < .3;
        let r = resolve(host, type); const cu2 = M.cust.find(c => c.domain === host);
        if (r.status === 'SERVFAIL' && !validating) r = (() => { const save = M.dnssec.broken; M.dnssec.broken = false; const x = resolve(host, type); M.dnssec.broken = save; return x; })();
        let cached = null; if (cu2 && cu2.dnsWrong > 0 && rnd() < cu2.dnsWrong && cu2.badTarget) cached = cu2.badTarget;
        out([`; <<>> DiG 9.18.28 <<>> ${host} ${type} @resolver-${from}${validating ? ' (validating)' : ''}`, `;; ->>HEADER<<- opcode: QUERY, status: ${r.status}`, `;; flags: qr rd ra${r.secure && r.ok && validating ? ' ad' : ''}`, ...(r.why && r.status === 'SERVFAIL' ? [`;; EDE: 9 (DNSKEY Missing): ${r.why}`] : []), ';; ANSWER SECTION:',
          ...(cached ? [`${host}.  ${Math.round(cu2.badTTL * (.2 + rnd() * .7))} IN CNAME ${cached}.   ;; cached by this resolver`, `${cached}.  300 IN A ${cached.startsWith('helios-legacy') ? '192.0.2.14' : '198.51.100.10'}`] : r.chain.map(x => `${x.name}.  ${x.ttl} IN ${x.type} ${x.value}${x.type === 'CNAME' ? '.' : ''}${x.ext ? '   ;; (customer-hosted zone)' : ''}`)),
          ...(sec ? [`;; RRSIG ${r.secure ? (M.dnssec.broken ? 'present, chain of trust BROKEN' : 'valid') : 'none (unsigned zone)'}`] : [])]); return; }
      case 'curl': { if (window.NetTun && /websocket/i.test(line) && NetTun.cmd(a, out, line)) return; if (!cu) { out([`curl: (6) Could not resolve host: ${host || '?'}`]); return; } record('con:curl', `curl ${cu.domain}`); const path = (a.find(x => x.startsWith('https://')) || '').replace(/^https:\/\/[^/]+/, '') || '/', cookie = (line.match(/session=(\w+)/) || [])[1];
        const P = popShares(Object.entries(cu.geo).sort((x, y) => y[1] - x[1])[0][0])[0], T = dnsTarget(cu);
        if (M.dnssec.broken && rnd() < .3) { out([`curl: (6) Could not resolve host: ${cu.domain} (resolver returned SERVFAIL)`]); return; }
        if (cu.dnsWrong > .5 && M.legacy !== 'proxy') { out([`*   Trying 192.0.2.14:443...`, `* connect to 192.0.2.14 port 443 failed: Connection timed out`, `curl: (28) Failed to connect to ${cu.domain} port 443 after 30001 ms`]); return; }
        out([`*   Trying 198.51.100.10:443...  (anycast, served by POP ${P ? P.p : '?'})`]);
        if (cu.cert.st !== 'valid') { out([`* SSL certificate problem: certificate has expired`, `* Server certificate: subject: CN=${cu.domain}; expire date: Dec 27 02:00:00 2026 GMT; issuer: Let's Encrypt R11`, `curl: (60) SSL certificate problem: certificate has expired`]); return; }
        const prof = PROFILES[effTls(cu)]; out([`* SSL connection using TLSv1.3 / TLS_AES_128_GCM_SHA256 (server minimum ${prof.min})`, `* Server certificate: CN=${cu.domain}; issuer: ${cu.cert.issuer}; expires in ${Math.round(cu.cert.exp)} days`]);
        if (cu.waf.ua || M.edge.ua) { out(['< HTTP/2 403', '< cf-mitigated: challenge', '(JavaScript challenge page: API clients cannot pass this)']); return; }
        const priv = cu.id === 'marlow' && path.startsWith('/api/me'), q = cu.id === 'orbital' && cu.bust ? `?v=20261227.1&t=${Math.floor(rnd() * 1e9)}` : '';
        const hit = priv ? (cu.priv > 0 ? 'HIT' : 'MISS') : (rnd() < cu.live.hit ? 'HIT' : 'MISS');
        out([`> GET ${path}${q} HTTP/2`, `> Host: ${cu.domain}`, ...(cookie ? [`> Cookie: session=${cookie}`] : []), `< HTTP/2 200`, `< x-cache: ${hit} from ${P ? P.p : 'edge'}`, `< x-cache-key: ${cu.domain}${path}${cu.cache.ignoreQs ? '' : q}${priv && !cu.cache.bypassAuth ? '   (no Cookie in key)' : ''}`, `< cache-control: ${priv ? (cu.cache.bypassAuth ? 'private, no-store (bypassed at edge)' : 'private  ← ignored by the edge rule') : 'public, max-age=' + cu.cache.ttl}`, `< age: ${hit === 'HIT' ? Math.round(rnd() * cu.cache.ttl) : 0}`,
          ...(priv ? [hit === 'HIT' ? `{"patient":"MH-20931","name":"A. Lindqvist","next_appointment":"2027-01-04 09:30"}   ← not ${cookie || 'your'} account` : `{"patient":"${cookie ? 'MH-' + (30000 + cookie.length * 77) : 'MH-?'}","name":"(${cookie || 'you'})"}`] : [])]); return; }
      case 'openssl': { if (!cu) { out(['connect: host not found']); return; } record('con:openssl', `openssl s_client ${cu.domain}`); const prof = PROFILES[effTls(cu)], v = a.includes('-tls1') ? 'TLSv1' : a.includes('-tls1_2') ? 'TLSv1.2' : 'TLSv1.3', okv = v === 'TLSv1' ? prof.kiosk : v === 'TLSv1.2' ? prof.min !== 'TLS 1.3' : true;
        if (cu.cert.st !== 'valid') out([`verify error:num=10:certificate has expired (notAfter Dec 27 02:00:00 2026 GMT)`]);
        out(okv ? [`CONNECTED(00000003)`, `Protocol  : ${v}`, `Cipher    : ${v === 'TLSv1' ? 'ECDHE-RSA-AES128-SHA (CBC)' : v === 'TLSv1.2' ? 'ECDHE-ECDSA-AES128-GCM-SHA256' : 'TLS_AES_128_GCM_SHA256'}`, `Profile   : ${effTls(cu)}${cu.tls.profile === 'default' ? ' (inherited from the edge default)' : ''}`] : [`${v}: tlsv1 alert protocol version (server minimum ${prof.min})`]); return; }
      case 'traceroute': { if (!cu) { out(['traceroute: unknown host']); return; } const from = reg2(a), s = popShares(from)[0]; record('con:traceroute', `traceroute from ${from}`); const P = M.pops.find(x => x.id === s.p);
        out([`traceroute to ${cu.domain} (198.51.100.10) from a ${REGION[from]} ISP`, ' 1  gw.isp.example  1.2 ms', ' 2  core1.isp.example  4.8 ms', ` 3  ${P.reg !== from ? 'transit.ix-' + P.id + '.example' : 'ix-' + P.id + '.peering.example'}  ${(s.rtt * .7).toFixed(1)} ms`, ` 4  ${P.id}-er1.area16.net  ${(s.rtt * .95).toFixed(1)} ms`, ` 5  edge.${P.id}.area16.net (${P.city})  ${(s.rtt + P.delay).toFixed(1)} ms`, ...(P.reg !== from ? [`   ↑ ${REGION[from]} traffic is landing in ${P.city}`] : [])]); return; }
      case 'bgp': { record('con:bgp', 'bgp looking glass'); out([`BGP routing table entry for ${ANYCAST} (looking glass, 6 transit providers)`, ...M.pops.map(p => `  ${p.id.padEnd(4)} ${p.city.padEnd(10)} ${p.announce && !p.drained ? 'advertised   AS-path 64512 i' : p.drained ? 'drained (prepended ×5)' : 'NOT ADVERTISED'}`)]); return; }
      case 'show': { const pid = a[2] || 'fra', P = M.pops.find(x => x.id === pid); if (!P) { out(['unknown POP']); return; } record('con:router', `show router ${pid}`); out([`${pid}-er1: running config v${P.cfg}`, '  v41  2026-12-02  bump BFD timers', '  v42  2026-12-15  add peer AS65010 (IX)', ...(P.cfg >= 43 || pid === 'fra' && M.scen === 'bgp' ? ['  v43  today 08:51  prefix-list cleanup (NETOPS-9902)', '        - ip prefix-list ANYCAST-OUT seq 10 permit 198.51.100.0/24', '        + ip prefix-list ANYCAST-OUT seq 10 permit 198.51.10.0/24   ← typo'] : [])]); return; }
      case 'waf': { const q = C(a[2] || 'quanta'); if (!q) { out(['usage: waf top <customer>']); return; } record('con:waf', `waf top ${q.id}`); const at = q.atk > 0; out([`top request signatures on ${q.cdn} (last 5 min)`, '  share   signature', ...(at ? [`  ${(q.atk / (q.atk + q.live.rps) * 100).toFixed(0)}%    matchmake-flood: GET /api/v2/matchmake?x=<random>  UA "Go-http-client/1.1"  no cookies  3,900 IPs`] : []), `  ${at ? '12' : '71'}%    GET /assets/*  game clients (cached)`, `  ${at ? '4' : '22'}%    POST /api/v2/session  QuantaClient/5.2`, ...(at ? ['  → block it with: the "Block signature" button on Quanta\'s WAF card'] : [])]); return; }
      case 'acme-log': { const q = C(a[1] || 'kestrel'); record('con:acme', 'acme log'); out(q.cert.err ? [`[acme] ${q.domain}: new order`, `[acme] CAA check: ${q.zone || ''} CAA 0 issue "digicert.com"`, `[acme] error: urn:ietf:params:acme:error:caa: ${q.cert.err}`, '[acme] retrying in 24 h (attempt 30)'] : [`[acme] ${q.domain}: certificate valid, renews in ${Math.round(q.cert.exp - 30)} days`]); return; }
      case 'sftp-log': record('con:sftp', 'sftp log'); out(M.nwIp ? ['sshd[2210]: refused connect from 203.0.113.77 (not in allowlist) — client key SHA256:Nw9x…Qe (matches northwind-prod)', 'sshd[2214]: refused connect from 45.155.205.11 — password auth for user root (attempt 1,204)', 'sshd[2219]: refused connect from 203.0.113.77 (not in allowlist) — client key SHA256:Nw9x…Qe', ...(M.ticket ? ['ticket: ' + M.ticket] : [])] : ['sshd: accepted publickey for northwind from 203.0.113.10']); return;
      case 'webhook-log': record('con:webhook', 'webhook log'); out(M.hpSecret ? ['08:12:04 POST /hooks/helios 401 signature mismatch (t=1798…, v1=9c1e…) using whsec_…a41f', '08:12:04 POST /hooks/helios 401 signature mismatch', '…× 70,000', 'Helios dashboard: signing secret rotated 08:12, new secret whsec_…c09e'] : ['POST /hooks/helios 200 (verified)']); return;
      case 'ike-log': record('con:ike', 'ike log'); out(M.mhPeer ? ['charon: received IKE_SA_INIT from 198.51.100.77', 'charon: peer proposes: AES_GCM_16_256/PRF_HMAC_SHA2_384/ECP_384 (DH group 20)', `charon: we accept: ${M.feeds.find(x => x.id === 'mh-vpn').proposal === 'g14' ? 'AES_CBC_256/HMAC_SHA2_256/MODP_2048 (DH group 14)' : 'both proposals'}`, 'charon: NO_PROPOSAL_CHOSEN, sending notify'] : ['charon: CHILD_SA mh-vpn-1{4} established']); return;
      case 's3': { const f = M.feeds.find(x => x.id === 'kr-s3'); record('con:s3', 's3 status'); out([`s3://area16-ingest-kestrel  Block Public Access: ${f.bpa ? 'ON' : 'OFF'}  encryption: ${f.sse}  PII: ${f.pii}`, `last change: ${M.scen === 'pii' ? 'TF-2231 (block_public_access = false) by ci-terraform 07:58' : 'none in 30 days'}`, `anonymous GETs today: ${f.pub}`]); return; }
      case 'ping': { const s = +(a[a.indexOf('-s') + 1] || 56), lost = M.mtuBlackhole && s + 28 > 1400 && !M.net.icmpFrag; record('con:ping', `ping -s ${s}`); out([`PING uploads.ingest.area16.net: ${s} data bytes, DF set`, lost ? 'Request timeout (no "fragmentation needed" received)' : s + 28 > 1400 ? `ping: local error: message too long, mtu=1400` : `${s + 8} bytes from 10.40.1.20: icmp_seq=0 ttl=62 time=2.1 ms`]); return; }
      case 'tcpdump': record('con:tcpdump', 'tcpdump'); out(['tcpdump: listening on link-kestrel', ...(M.mtuBlackhole ? ['10.40.1.1 > 10.90.3.7: ICMP 10.40.1.20 unreachable - need to frag (mtu 1400)  ← dropped by sg-ingest-link', '10.90.3.7.51522 > 10.40.1.20.443: Flags [.], length 1448 (DF)   retransmission'] : ['10.90.3.7.51522 > 10.40.1.20.443: Flags [.], length 1348'])]); return;
      default: if (window.NetTun && NetTun.cmd(a, out, line)) return; out([`${c0}: command not found (type help)`]);
    }
  }

  // ---------------------------------------------------------------- clock
  function tick() {
    M.t++;
    M.pend = M.pend.filter(p => (--p.t > 0) || (p.f(), false));
    if (M.legacyT > 0 && --M.legacyT === 0) { M.legacy = 'proxy'; log('lb', 'info', '192.0.2.14 now proxies to d2hp.cdn.area16.net'); }
    for (const c of M.cust) { const ce = c.cert; ce.exp -= 1 / 1440; if (ce.pending > 0 && --ce.pending === 0) { ce.st = 'valid'; ce.exp = 90; ce.err = null; log('acme', 'info', `${c.domain}: certificate issued, valid 90 days`); }
      if (ce.upload > 0 && --ce.upload === 0) { ce.st = 'valid'; ce.exp = 365; ce.err = null; ce.issuer = 'DigiCert Global G2'; log('cert', 'info', `${c.domain}: customer certificate uploaded`); }
      if (ce.st === 'valid' && ce.exp <= 0) { ce.st = 'expired'; log('cert', 'err', `${c.domain}: certificate expired`); } }
    dnsTick(); traffic(); feedsTick();
    if (M.t % 6 === 0) { const tot = M.cust.reduce((a, c) => a + c.live.rps + c.atk, 0); log('edge', 'info', `${num(tot)} req/s across ${M.pops.filter(p => p.announce).length} POPs · hit ${(M.cust.reduce((a, c) => a + c.live.hit * c.live.rps, 0) / M.cust.reduce((a, c) => a + c.live.rps, 0) * 100).toFixed(0)}%`); }
    if (M.t % 9 === 4) { const o = M.origins.reduce((a, b) => b.util > a.util ? b : a); log('origin', o.util > 1 ? 'err' : 'info', `${o.id} at ${(o.util * 100).toFixed(0)}% of capacity`); }
    const s = M.scen && SC[M.scen];
    if (s && !M.resolved && M.t > M.started + 1 && s.fixed()) { M.resolved = summary(); log('pager', 'info', `${s.name}: resolved at ${now()}`); }
    tickHooks.forEach(f => { try { f(M); } catch (e) { console.error(e); } });
    emit();
  }
  function summary() { const s = SC[M.scen], acts = M.acts, harm = acts.filter(a => a.v === 'harm').length, mins = M.t - M.started;
    let g = harm === 0 && mins <= 30 ? 'A' : harm <= 1 && mins <= 60 ? 'B' : harm <= 2 ? 'C' : 'D'; if (M.hintN >= 2 && g === 'A') g = 'B';
    return { name: s.name, root: s.root, ideal: s.ideal, acts, harm, mins, grade: g }; }
  function start(id) { const sp = M ? M.speed : 1, run = M ? M.running : false; fresh(); if (window.NetTun) NetTun.init(M); M.speed = sp; M.running = run; M.scen = id || null; M.started = M.t;
    if (id) { const s = SC[id]; if (s.chg) log('change', 'info', s.chg); s.setup(); log('pager', 'err', `PAGE: ${s.page}`); } else log('deck', 'info', 'quiet day: every customer is healthy. Change anything.');
    traffic(); out(['Area XVI network console. Type help.']); emit(); }
  function setSpeed(x) { M.speed = x; M.running = x > 0; clearInterval(timer); if (x > 0) timer = setInterval(tick, 1000 / x); emit(); }
  function emit() { listeners.forEach(f => { try { f(M); } catch (e) { console.error(e); } }); }
  fresh(); traffic();
  window.NetSim = { onTick: f => tickHooks.push(f), log: (a, b, c) => log(a, b, c), emit: () => emit(), record: (i, l) => record(i, l), fresh: () => fresh(), popShares, get M() { return M; }, start, setSpeed, act, cmd: l => { cmd(l); emit(); }, on: f => listeners.push(f), SC, now, resolve, effTls, PROFILES, POPS, ROUTE, REGION, caaAllows, cidrHas, dnsTarget, hitOf,
    hint() { const s = SC[M.scen]; if (!s) return null; const h = s.hints[Math.min(M.hintN, s.hints.length - 1)]; M.hintN++; record('hint', 'Asked for a hint'); return h; } };
})();
