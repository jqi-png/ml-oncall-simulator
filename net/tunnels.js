/* Area XVI · NET deck: tunnels and the edge reverse proxy.
 * Tunnels: the Marlow IPsec site-to-site (mirrors the mh-vpn feed), WireGuard between origin regions (cache fill
 * and replication from us-east), a GRE tunnel to the DDoS scrubbing centre (standby until traffic is diverted),
 * a VXLAN segment stretching the ingest VLAN to the origin fabric, and the on-call WireGuard remote-access VPN.
 * Each has endpoints, inner networks, encapsulation overhead and the MTU that leaves, keepalives and keys.
 * Reverse proxy: edge-proxy sits between the CDN and the origins: TLS termination, routing by host and path to an
 * upstream pool, header rewriting (Host, X-Forwarded-For / real IP), WebSocket upgrade and timeouts per route.
 * Incidents: a one-sided WireGuard key rotation, a proxy migration that drops WebSocket upgrade headers, and a
 * template that stops forwarding client IPs. window.NetTun = { init, act, cmd, fail, origins, T }
 */
(() => {
  const N = () => window.NetSim, M = () => N().M;
  const TUN = () => [
    { id: 'mh-ipsec', proto: 'IPsec', mode: 'IKEv2 site-to-site', peer: 'Marlow Health firewall', a: 'vgw-area16 · 203.0.113.2', b: '198.51.100.77', inner: '10.40.20.0/24 ↔ 172.20.0.0/16', cipher: 'AES-256 · DH group 14 (see proposal)', overhead: 73, st: 'up', use: 'HL7 messages from Marlow\'s hospitals', feed: 'mh-vpn', u: 'marlow' },
    { id: 'wg-eu', proto: 'WireGuard', mode: 'site-to-site', peer: 'eu-west origin', a: 'wg0 · us-east 203.0.113.20:51820', b: 'wg0 · eu-west 203.0.113.60:51820', inner: '10.200.0.1/30 ↔ 10.200.0.2/30', cipher: 'ChaCha20-Poly1305 · Curve25519', overhead: 60, keepalive: 25, key: 'Kx4f…9Qa=', peerHas: 'Kx4f…9Qa=', prevKey: null, hs: 12, st: 'up', use: 'eu-west fills its cache and reads the primary database in us-east' },
    { id: 'gre-scrub', proto: 'GRE', mode: 'clean-traffic return', peer: 'DDoS scrubbing centre', a: 'wan-r1 Tunnel0 · 203.0.113.2', b: '192.0.2.200', inner: '169.254.10.1/30 ↔ 169.254.10.2/30', cipher: 'none (GRE carries, scrubbing filters)', overhead: 24, keepalive: 10, st: 'standby', use: 'during a flood, traffic is announced via the scrubber and returned clean over this tunnel' },
    { id: 'vxlan-ingest', proto: 'VXLAN', mode: 'L2 overlay', peer: 'origin fabric', a: 'VTEP core-sw1 · 10.40.0.1', b: 'VTEP origin-leaf · 10.40.0.2', inner: 'VNI 5020 = VLAN 20 (10.40.20.0/24)', cipher: 'none (inside the DC)', overhead: 50, st: 'up', use: 'stretches the ingest VLAN so sftp-1 and kafka-1 reach the origin fabric' },
    { id: 'ops-vpn', proto: 'WireGuard', mode: 'remote access', peer: '12 on-call laptops', a: 'wg1 · jump-1 198.51.100.5:51821', b: 'per-user peers', inner: '10.40.30.0/24 (management)', cipher: 'ChaCha20-Poly1305 · per-user keys, MFA to enrol', overhead: 60, keepalive: 25, peers: 12, st: 'up', use: 'how engineers reach the management network' }];
  const RP = () => ({ name: 'edge-proxy', nodes: 6, ver: 'edge-proxy 3.4', tls: 'terminates TLS from the CDN, re-encrypts to origins',
    routes: [{ id: 'nw', cust: 'northwind', host: 'api.northwind-bank.example', path: '/', up: 'api-gw (us-east, us-west, eu-west)', host_: 'preserve', xff: true, ws: false, timeout: 30 },
      { id: 'hp', cust: 'helios', host: 'api.helios-pay.example', path: '/', up: 'api-gw (us-east, us-west, eu-west)', host_: 'preserve', xff: true, ws: false, timeout: 30 },
      { id: 'kr', cust: 'kestrel', host: 'www.kestrel-retail.example', path: '/', up: 'storefront', host_: 'preserve', xff: true, ws: false, timeout: 60 },
      { id: 'oa', cust: 'orbital', host: 'book.orbital-air.example', path: '/', up: 'booking', host_: 'preserve', xff: true, ws: false, timeout: 60 },
      { id: 'mh', cust: 'marlow', host: 'portal.marlow-health.example', path: '/', up: 'portal', host_: 'preserve', xff: true, ws: false, timeout: 30 },
      { id: 'qg', cust: 'quanta', host: 'play.quanta-games.example', path: '/', up: 'game-api', host_: 'preserve', xff: true, ws: false, timeout: 30 },
      { id: 'qg-ws', cust: 'quanta', host: 'play.quanta-games.example', path: '/ws', up: 'matchmaking', host_: 'preserve', xff: true, ws: true, timeout: 3600 }], bypass: {} });
  const T = id => M().tun.find(t => t.id === id), Rt = id => M().rp.routes.find(r => r.id === id);
  const mtu = t => 1500 - t.overhead;
  function init(m) { m.tun = TUN(); m.rp = RP(); m.scrub = false; }
  // ------------------------------------------------------------ effects on the traffic model
  function origins(m) { if (!m.tun) return; const wg = m.tun.find(t => t.id === 'wg-eu'), eu = m.origins.find(o => o.id === 'eu-west'); if (wg.st !== 'up' && !wg.bypass && eu) { eu.err = Math.max(eu.err, .62); eu.lat += 180; } }
  function fail(c) { const m = M(); if (!m.rp) return 0; let f = 0; for (const r of m.rp.routes) { if (r.cust !== c.id) continue;
      if (r.path === '/ws' && !r.ws) f += .34; // matchmaking is a third of Quanta's requests: the handshake gets 400
      if (!r.xff && c.id === 'northwind') f += .58; // their gateway rate-limits per client IP, and now sees only 6 proxy IPs
      if (r.host_ === 'upstream') f += .9; if (r.timeout < 10 && r.path === '/ws') f += .2; }
    if (m.scrub && c.id === 'quanta') c.atk *= .985; return f; }
  function tick() { const m = M(); if (!m || !m.tun) return;
    for (const t of m.tun) {
      if (t.feed) { const f = m.feeds.find(x => x.id === t.feed); t.st = f.tunnels && f.tunnels[0] === 'down' ? 'down' : 'up'; t.cipher = { both: 'AES-256-CBC/DH14 or AES-256-GCM/DH20', g14: 'AES-256-CBC · DH group 14', g20: 'AES-256-GCM · DH group 20' }[f.proposal] || t.cipher; }
      if (t.proto === 'WireGuard' && t.key) { const ok = t.peerHas === t.key; if (ok) { t.hs = t.st === 'up' ? (t.hs + 1) % 120 : 0; t.st = 'up'; t.why = ''; } else { t.hs += 1; t.st = 'down'; t.why = `no handshake for ${t.hs} min: peer rejects our public key`; if (m.t % 5 === 0) N().log(t.id, 'err', `wg0: Handshake for peer 203.0.113.60:51820 did not complete after 5 seconds, retrying (try ${t.hs})`); } }
      if (t.id === 'gre-scrub') t.st = m.scrub ? 'up' : 'standby'; }
    if (m.scrub) { const q = m.cust.find(c => c.id === 'quanta'); if (q) q.atk *= .9; } }
  // ------------------------------------------------------------ actions
  function act(id, arg) { const m = M(), p = id.split(':'), k = p[2], t = k && T(k), r = k && Rt(k); let label = id, gid = id.split(':').slice(0, 2).join(':');
    switch (p[0] + ':' + p[1]) {
      case 'tun:restart': if (!t) return; label = `${t.id}: restarted the tunnel`; N().log(t.id, 'info', `${t.id}: interface bounced, renegotiating`); if (t.hs != null && t.peerHas === t.key) t.hs = 0; break;
      case 'tun:pushkey': if (!t || !t.key) return; t.peerHas = t.key; label = `${t.id}: pushed our new public key to ${t.peer}`; N().log(t.id, 'info', `${t.id}: peer config on eu-west updated (PublicKey = ${t.key}); handshake completes within one keepalive`); break;
      case 'tun:rollback': if (!t || !t.prevKey) return; t.key = t.prevKey; t.prevKey = null; label = `${t.id}: rolled back to the previous key pair`; N().log(t.id, 'warn', `${t.id}: reverted to the old private key; SEC-1250 rotation undone`); break;
      case 'tun:bypass': if (!t) return; t.bypass = !t.bypass; label = `${t.id}: ${t.bypass ? 'send the traffic over the public internet instead (unencrypted)' : 'bypass removed'}`; N().log(t.id, t.bypass ? 'err' : 'info', label); break;
      case 'tun:keepalive': if (!t) return; t.keepalive = +arg; label = `${t.id}: keepalive ${arg}s`; gid = 'tun:keepalive'; break;
      case 'tun:scrub': m.scrub = !m.scrub; label = m.scrub ? 'Diverted Quanta\'s prefix through the scrubbing centre (clean traffic back over GRE)' : 'Stopped diverting to the scrubbing centre'; N().log('bgp', 'info', label); break;
      case 'rp:ws': if (!r) return; r.ws = !r.ws; label = `edge-proxy ${r.host}${r.path}: WebSocket upgrade ${r.ws ? 'on (forward Upgrade and Connection headers)' : 'off'}`; break;
      case 'rp:xff': if (!r) return; r.xff = !r.xff; label = `edge-proxy ${r.host}: ${r.xff ? 'forward the client IP (X-Forwarded-For, X-Real-IP)' : 'stop forwarding the client IP'}`; break;
      case 'rp:host': if (!r) return; r.host_ = arg; label = `edge-proxy ${r.host}: Host header → ${arg === 'preserve' ? 'the client\'s host' : 'the upstream pool name'}`; break;
      case 'rp:timeout': if (!r) return; r.timeout = +arg; label = `edge-proxy ${r.host}${r.path}: read timeout ${arg}s`; break;
      case 'rp:bypass': if (!r) return; m.rp.bypass[r.id] = !m.rp.bypass[r.id]; label = `${r.host}${r.path}: ${m.rp.bypass[r.id] ? 'pointed straight at the origin, skipping the proxy and the WAF' : 'back behind the proxy'}`; N().log('edge', m.rp.bypass[r.id] ? 'err' : 'info', label); if (m.rp.bypass[r.id]) { if (r.path === '/ws') r.ws = true; r.xff = true; } break;
      case 'rp:reload': label = 'edge-proxy: reloaded the configuration on all 6 nodes'; N().log('edge-proxy', 'info', 'config reloaded (no change)'); break;
      default: return;
    }
    N().record(gid, label); }
  // ------------------------------------------------------------ console
  function cmd(a, out, line) { const m = M(), c0 = a[0];
    if (c0 === 'wg' || (c0 === 'sudo' && a[1] === 'wg')) { N().record('con:wg', 'wg show'); const wg = T('wg-eu'), ops = T('ops-vpn');
      out(['interface: wg0 (us-east)', `  public key: ${wg.key}`, '  listening port: 51820', '', 'peer: eu-west', '  endpoint: 203.0.113.60:51820', '  allowed ips: 10.200.0.2/32, 10.60.0.0/16',
        wg.st === 'up' ? `  latest handshake: ${wg.hs} seconds ago` : '  latest handshake: (none) — eu-west has not accepted a handshake since the key change', `  transfer: ${wg.st === 'up' ? '38.2 GiB received, 41.9 GiB sent' : '0 B received, 92 KiB sent'}`, `  persistent keepalive: every ${wg.keepalive} seconds`,
        ...(wg.peerHas !== wg.key ? ['', 'eu-west# wg show wg0 peers', `  ${wg.peerHas}   ← eu-west still expects the OLD us-east public key`] : []), '', `interface: wg1 (jump-1, remote access) · ${ops.peers} peers · latest handshakes 0–90 s`]); return true; }
    if (c0 === 'tunnels') { N().record('con:tunnels', 'tunnels'); out(['ID            PROTO      STATE    MTU   PEER', ...m.tun.map(t => `${t.id.padEnd(13)} ${t.proto.padEnd(10)} ${t.st.padEnd(8)} ${String(mtu(t)).padEnd(5)} ${t.peer}`)]); return true; }
    if (c0 === 'proxy' && a[1] === 'routes') { N().record('con:proxy', 'proxy routes'); out(['HOST                          PATH  UPSTREAM        HOST-HDR  XFF  WS   TIMEOUT', ...m.rp.routes.map(r => `${r.host.padEnd(29)} ${r.path.padEnd(5)} ${r.up.split(' ')[0].padEnd(15)} ${r.host_.padEnd(9)} ${r.xff ? 'yes' : 'NO '}  ${r.ws ? 'yes' : 'no '}  ${r.timeout}s`)]); return true; }
    if (c0 === 'proxy-log') { const cu = a[1] || 'quanta'; N().record('con:proxy', 'proxy log ' + cu); const rs = m.rp.routes.filter(r => r.cust === cu); if (!rs.length) { out(['usage: proxy-log <customer id>']); return true; }
      const L = []; for (const r of rs) { if (r.path === '/ws') L.push(r.ws ? `GET /ws 101 Switching Protocols upstream=matchmaking-3 t=0.004` : `GET /ws 400 Bad Request upstream=matchmaking-3 t=0.002 "missing Upgrade: websocket" (hop-by-hop headers stripped by the proxy)`);
        else L.push(`GET ${r.path} ${!r.xff && cu === 'northwind' ? '429' : '200'} client=${r.xff ? '81.2.69.' + (m.t % 200) : '—'} xff=${r.xff ? '81.2.69.' + (m.t % 200) : '(not set)'} upstream-saw=${r.xff ? '81.2.69.' + (m.t % 200) : '10.70.0.' + (11 + m.t % 6) + ' (edge-proxy node)'} host=${r.host_ === 'preserve' ? r.host : 'api-gw.internal'}`); }
      out(L.map(x => '[edge-proxy] ' + x)); return true; }
    if (c0 === 'curl' && /websocket/i.test(line)) { N().record('con:proxy', 'websocket handshake'); const r = Rt('qg-ws'); out(['> GET /ws HTTP/1.1', '> Host: play.quanta-games.example', '> Upgrade: websocket', '> Connection: Upgrade', '> Sec-WebSocket-Version: 13', ...(r.ws ? ['< HTTP/1.1 101 Switching Protocols', '< Upgrade: websocket', '< Connection: Upgrade'] : ['< HTTP/1.1 400 Bad Request', '< server: matchmaking', '< content-length: 34', '', 'Can "Upgrade" only to "WebSocket".', '(the origin never received the Upgrade header)'])]); return true; }
    return false; }
  // ------------------------------------------------------------ incidents
  function addScenarios() { const SC = N().SC; if (SC.wgkey) return;
    SC.wgkey = { name: 'Europe 5xx on cache misses', group: 'Tunnels & proxy', chg: 'us-east wg0: rotated the WireGuard key pair (SEC-1250, quarterly rotation)',
      page: 'European users get 502s on anything not in cache. eu-west origin: "upstream 10.200.0.1 unreachable". Nothing changed in Europe.',
      setup() { const t = T('wg-eu'); t.prevKey = t.key; t.key = 'Rb7e…2Lw='; t.hs = 0; N().log('wg-eu', 'err', 'eu-west: upstream 10.200.0.1:5432 unreachable (no route over wg0)'); },
      fixed: () => T('wg-eu').peerHas === T('wg-eu').key,
      hints: ['The eu-west origin reaches us-east over a WireGuard tunnel. Run wg show: when was the latest handshake?', 'us-east rotated its key pair, but eu-west\'s peer entry still holds the old public key. Push the new key to eu-west (or roll the rotation back).'],
      root: 'The quarterly key rotation changed us-east\'s WireGuard key pair but only one side was updated. eu-west still listed the old public key for its peer, so every handshake was silently dropped and the tunnel carrying cache fill and database reads went dark.',
      ideal: 'Push the new public key to the peer (or roll back), then rotate keys in one change that updates both peers, and alert when a tunnel\'s latest handshake is older than three keepalives.',
      v: { 'tun:pushkey': 'fix', 'tun:rollback': 'fix', 'tun:restart': 'noop', 'tun:bypass': 'harm', 'tun:keepalive': 'noop', 'con:wg': 'help', 'con:tunnels': 'help' } };
    SC.wsupgrade = { name: 'Quanta matchmaking disconnects', group: 'Tunnels & proxy', chg: 'edge-proxy: migrated route templates to 3.4 (NET-2219)',
      page: 'Quanta Games: players can browse but nobody can join a match. The game client says "socket closed (400)". Downloads and the API are fine.',
      setup() { Rt('qg-ws').ws = false; N().log('edge-proxy', 'warn', 'route play.quanta-games.example/ws migrated from legacy template'); },
      fixed: () => Rt('qg-ws').ws && !M().rp.bypass['qg-ws'],
      hints: ['Only the WebSocket path fails. Try the handshake yourself: curl with Upgrade: websocket, or read proxy-log quanta.', 'Upgrade and Connection are hop-by-hop headers: a reverse proxy drops them unless the route is told to forward them. Turn WebSocket upgrade back on for /ws.'],
      root: 'The route migration rebuilt /ws from the default template, which does not forward the hop-by-hop Upgrade and Connection headers. The origin saw plain HTTP requests on /ws and answered 400, so no WebSocket ever opened.',
      ideal: 'Re-enable WebSocket upgrade on the /ws route (and keep a long read timeout), then add a synthetic WebSocket handshake check to the proxy\'s deploy tests.',
      v: { 'rp:ws': 'fix', 'rp:timeout': 'noop', 'rp:reload': 'noop', 'rp:bypass': 'harm', 'con:proxy': 'help', 'cache:purge': 'noop', 'waf:mode': 'noop' } };
    SC.xff = { name: 'Northwind customers rate-limited', group: 'Tunnels & proxy', chg: 'edge-proxy: shared header policy "minimal" applied to API routes (NET-2231)',
      page: 'Northwind Bank: 58% of API calls return 429 Too Many Requests. Their gateway says a handful of IPs are flooding it. Traffic volume is normal.',
      setup() { Rt('nw').xff = false; N().log('northwind-gw', 'warn', '429: 10.70.0.11 exceeded 300 req/min (per-client limit)'); },
      fixed: () => Rt('nw').xff && !M().rp.bypass.nw,
      hints: ['Who does Northwind\'s gateway think the clients are? Read proxy-log northwind.', 'The proxy stopped forwarding X-Forwarded-For, so Northwind\'s per-client limiter sees six proxy IPs. Forward the client IP again.'],
      root: 'A shared "minimal" header policy removed X-Forwarded-For and X-Real-IP from the API routes. Northwind\'s gateway rate-limits per client IP and trusted those headers from our proxies, so every customer appeared to come from one of six proxy addresses and the limiter tripped.',
      ideal: 'Forward the client IP again, pin the header policy per route with a test, and agree with customers which header carries the client address.',
      v: { 'rp:xff': 'fix', 'rp:bypass': 'harm', 'rp:reload': 'noop', 'waf:rl': 'noop', 'con:proxy': 'help' } };
    if (SC.ddos) SC.ddos.v['tun:scrub'] = 'help'; if (SC.vpn) { SC.vpn.v['tun:restart'] = 'noop'; SC.vpn.v['tun:bypass'] = 'harm'; }
  }
  window.NetTun = { init, act, cmd, fail, origins, T: () => M().tun, R: () => M().rp, mtu };
  const boot = () => { if (!window.NetSim) return setTimeout(boot, 50); addScenarios(); if (M() && !M().tun) init(M()); N().onTick(tick); };
  boot();
})();
