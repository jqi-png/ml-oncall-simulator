/* Server hardening agent.
 *
 * Component: a rotating set of scanners (nmap, trivy, kube-bench, lynis, config audits) and a
 * catalogue of security layers that can be switched on. Findings exist in the simulated estate
 * whether or not anyone has scanned for them; the agent only knows about what it has scanned.
 * New CVEs are published against the stack every couple of hours of cluster time.
 *
 * Agent loop (every 2 minutes):
 *   observe  scan the next target (a recent change or CVE moves its target to the front)
 *   decide   rank open findings by CVSS; one change per loop. A layer that needs a rolling
 *            restart is deferred during an incident (change freeze); if a compensating control
 *            exists (WAF virtual patch, registry lock) it applies that instead.
 *   verify   rescan the target: the finding must be gone.
 */
(() => {
  const esc = Agents.esc;
  const TARGETS = ['gateway config audit', 'trivy image fraud-score', 'kube-bench cluster', 'lynis gpu nodes', 'redis-features audit', 'trivy image haproxy', 'nmap external surface'];
  const LAYERS = {
    netpol: { name: 'NetworkPolicy default-deny + Redis ACL', log: 'NetworkPolicy fraud/default-deny applied; redis-features: ACL user fraud-score only, protected-mode yes' },
    sshd: { name: 'sshd keys only, no root login, fail2ban', log: 'gpu-node-*: PasswordAuthentication no, PermitRootLogin no; fail2ban sshd jail active (Ansible, no reboot)' },
    stats: { name: 'HAProxy stats on localhost with auth', log: 'haproxy: stats socket and :8404 bound to 127.0.0.1, stats auth enabled; reloaded hitless' },
    kubelet: { name: 'kubelet read-only port closed', log: 'kubelet --read-only-port=0 on all nodes (config drift fixed)' },
    ratelimit: { name: 'Per-API-key rate limit (20 req/s)', log: 'haproxy: stick-table per x-api-key; http-request deny deny_status 429 if { sc_http_req_rate(1) gt 20 }' },
    rotkey: { name: 'Rotate partner-ledgerly API key', human: true, v: 'rotkey', log: 'partner-ledgerly API key revoked and reissued through the partner portal; old key returns 401' },
    quarantine: { name: 'Quarantine the miner\'s nodes (cordon, deny egress, wipe model cache)', v: 'isolate:gpu-node-3', log: 'gpu-node-3: cordoned, egress NetworkPolicy deny-all, disk snapshot taken for forensics, /var/cache/models wiped' },
    waf: { name: 'HAProxy WAF: CRS + 16 KB body limit', v: 'waf', lat: .6, log: 'haproxy: filter spoe ModSecurity CRS 4 enabled; http-request deny status 413 if { req.body_size gt 16384 } for every client' },
    vpatch: { name: 'WAF virtual patch for CVE-2026-31337', lat: .1, log: 'haproxy WAF: deny Content-Type image/* and multipart to /v1/* (virtual patch for libjpeg CVE-2026-31337)' },
    falco: { name: 'Falco runtime detection', log: 'falco DaemonSet ready on 4 nodes; rules: shell in container, unexpected outbound, write below /etc' },
    cosign: { name: 'Admission: cosign-signed images only', log: 'Kyverno policy verify-images enforced: ghcr.io/fraud/* must be signed by the release key' },
    reglock: { name: 'Model registry writes locked to CI', log: 'model-registry: write access limited to the release pipeline identity; torch.load inputs now signed artifacts only' },
    h2: { name: 'HAProxy 2.9.7 → 2.9.8', log: 'haproxy upgraded to 2.9.8 with seamless reload (-x socket transfer); no dropped connections' },
    gwssl: { name: 'Gateway OpenSSL 3.2.3', log: 'gateway fleet patched to OpenSSL 3.2.3, connection draining per instance' },
    mtls: { name: 'mTLS gateway ↔ HAProxy ↔ pods', lat: 1.2, restart: true, log: 'SPIFFE identities issued; HAProxy "ssl verify required"; fraud-score sidecars injected (rolling restart)' },
    podsec: { name: 'Pod Security restricted profile', restart: true, log: 'fraud-score: runAsNonRoot, readOnlyRootFilesystem, seccomp RuntimeDefault, drop ALL caps (rolling restart)' },
    repatch: { name: 'Re-patch model-server base image', restart: true, log: 'model-server base image with patched libjpeg rolled out again (rolling restart)' },
    torch: { name: 'model-server image with torch 2.6.1', restart: true, log: 'model-server rebuilt on torch 2.6.1 (weights_only default); rolling restart' }
  };
  const F = [
    { id: 'redis', target: 'redis-features audit', cvss: 8.1, title: 'redis-features: no AUTH, protected-mode off, reachable from every namespace', fix: 'netpol' },
    { id: 'ssh', target: 'lynis gpu nodes', cvss: 7.5, title: 'gpu-node-*: sshd allows password and root login', fix: 'sshd' },
    { id: 'stats', target: 'nmap external surface', cvss: 5.3, title: 'HAProxy stats page on :8404 open without auth', fix: 'stats' },
    { id: 'kubelet', target: 'kube-bench cluster', cvss: 5.3, title: 'kubelet read-only port 10255 open (CIS 4.2.4)', fix: 'kubelet' },
    { id: 'plain', target: 'kube-bench cluster', cvss: 5.9, title: 'Gateway → HAProxy → pods traffic is plaintext HTTP', fix: 'mtls' },
    { id: 'root', target: 'trivy image fraud-score', cvss: 6.8, title: 'model-server runs as root with a writable root filesystem', fix: 'podsec' },
    { id: 'unsigned', target: 'kube-bench cluster', cvss: 6.1, title: 'Unsigned images are admitted to the cluster', fix: 'cosign' },
    { id: 'runtime', target: 'kube-bench cluster', cvss: 4.0, title: 'No runtime threat detection on GPU nodes', fix: 'falco' },
    { id: 'nowaf', target: 'nmap external surface', cvss: 5.0, title: 'No WAF or body-size limit in front of /v1/score', fix: 'waf' },
    { id: 'bypass', target: 'gateway config audit', cvss: 7.5, title: 'partner-ledgerly bypasses the request size limit: unbounded bodies reach the model (DoS)', fix: 'waf', active: S => S.poison },
    { id: 'botkey', target: 'gateway config audit', cvss: 8.2, title: 'partner-ledgerly API key used from 1,900 IPs for $1 authorisations: leaked key, card testing', fix: 'rotkey', mit: 'ratelimit', active: S => S.bot },
    { id: 'miner', target: 'lynis gpu nodes', cvss: 9.6, title: 'GPU nodes running an unknown process kdevtmpfsi, outbound to a mining pool', fix: 'quarantine', active: S => S.miner },
    { id: 'cve31337', target: 'trivy image fraud-score', cvss: 9.8, title: 'CVE-2026-31337 libjpeg heap overflow reopened by the base-image revert', fix: 'repatch', mit: 'vpatch', active: S => S.sec.cveOpen },
    { id: 'cveh2', target: 'trivy image haproxy', cvss: 8.6, title: 'CVE-2026-44710 HAProxy HTTP/2 request smuggling', fix: 'h2', feed: 1 },
    { id: 'cvetorch', target: 'trivy image fraud-score', cvss: 8.8, title: 'CVE-2026-39021 torch.load pickle RCE in model-server', fix: 'torch', mit: 'reglock', feed: 1 },
    { id: 'cvessl', target: 'nmap external surface', cvss: 7.4, title: 'CVE-2026-50133 OpenSSL TLS 1.3 DoS in gateway', fix: 'gwssl', feed: 1 }
  ];
  const sev = c => c >= 9 ? 'crit' : c >= 7 ? 'high' : c >= 4 ? 'med' : 'low';
  const W = { crit: 25, high: 12, med: 5, low: 2 };
  const present = (S, f) => (f.feed ? S.sec.pub[f.id] : f.active ? f.active(S) : true) && !S.sec.layers[f.fix];
  const mitigated = (S, f) => f.mit && S.sec.layers[f.mit];
  const open = S => F.filter(f => S.sec.known[f.id] === 'open');

  function score(S) {
    return Math.max(0, Math.round(100 - open(S).reduce((a, f) => a + W[sev(f.cvss)] * (mitigated(S, f) ? .4 : 1), 0)));
  }

  Agents.register({
    id: 'harden', name: 'Server hardening loop', short: 'Hardening', file: 'agents/hardening.js', every: 2, defaultMode: 'advise', layers: LAYERS, findings: F,
    blurb: 'Scans the estate one target at a time, ranks findings by CVSS and adds one security layer per loop. Defers anything that needs a restart while an incident is open.',
    init(S) { S.sec = { layers: {}, known: {}, pub: {}, i: 0, q: [], nextCve: 90 + Math.floor(Math.random() * 60), chg: '', cveOpen: false, defer: {}, scans: 0, last: '' }; },

    sim(S, api) {
      const C = S.sec;
      // CVE feed
      if (S.t >= C.nextCve) {
        const f = F.find(x => x.feed && !C.pub[x.id]);
        if (f) { C.pub[f.id] = 1; C.q.unshift(f.target); api.log(S, 'cve-feed', 'warn', `NVD: ${f.title.split(' ').slice(0, 1)} published, CVSS ${f.cvss}; affects ${f.target.replace(/^\S+ (image )?/, '')}`); }
        C.nextCve = S.t + 100 + Math.floor(Math.random() * 80);
      }
      // a change to the estate triggers a rescan of the targets it touches
      const sig = S.changes.map(c => c.id + c.rev).join();
      if (sig !== C.chg) { if (C.chg) C.q.unshift('gateway config audit', 'trivy image fraud-score'); C.chg = sig; }
      // WAF at HAProxy stops oversized bodies even when the gateway lets them through
      // Falco reports runtime compromise at once; without it, only the next lynis scan finds it
      if (C.layers.falco && S.miner && C.known.miner !== 'open') { C.known.miner = 'open'; api.log(S, 'falco', 'err', 'Outbound connection to stratum+tcp://pool.minexmr.example:4444 from fraud-score container (proc=kdevtmpfsi, node=gpu-node-3)'); Agents.trace(S, 'harden', 'observe', 'falco: runtime alert on gpu-node-3, unexpected outbound connection from a model-server container'); }
      C.score = score(S);
      if (C.layers.waf && S.poison && S.t % 4 === 0) api.log(S, 'haproxy-waf', 'info', 'partner-ledgerly POST /v1/score 48.2 KB → 413 Payload Too Large (rule body_size gt 16384)');
    },
    latency: S => Object.keys(S.sec.layers).reduce((a, k) => a + (S.sec.layers[k] && LAYERS[k].lat || 0), 0),

    observe(S, api) {
      const C = S.sec;
      const tgt = C.q.length ? C.q.shift() : TARGETS[C.i++ % TARGETS.length];
      C.last = tgt; C.scans++;
      const found = [], gone = [];
      for (const f of F.filter(x => x.target === tgt)) {
        const p = present(S, f), k = C.known[f.id];
        if (p && k !== 'open') { C.known[f.id] = 'open'; found.push(f); api.log(S, tgt.split(' ')[0], sev(f.cvss) === 'crit' || sev(f.cvss) === 'high' ? 'warn' : 'info', `${sev(f.cvss).toUpperCase()} ${f.cvss}: ${f.title}`); }
        else if (!p && k === 'open') { C.known[f.id] = 'fixed'; gone.push(f); }
      }
      for (const f of found) Agents.trace(S, 'harden', 'observe', `scan ${tgt}: ${sev(f.cvss)} ${f.cvss} ${f.title}`);
      for (const f of gone) Agents.trace(S, 'harden', 'verify', `rescan ${tgt}: ${f.title.split(':')[0]} is gone`);
      const o = open(S);
      return { o, freeze: api.incidentOpen(S) || S.m.burn > 2, summary: `posture ${score(S)}/100 · ${o.length} open finding${o.length === 1 ? '' : 's'}${o.length ? ': ' + o.map(f => f.cvss).sort((a, b) => b - a).join(', ') : ''}` };
    },

    decide(S, ob) {
      const C = S.sec, A = S.ag.harden, busy = k => A.props.some(p => p.key === k) || A.pend.some(p => p.key === k);
      const vd = k => LAYERS[k].v || (LAYERS[k].restart ? 'restart' : 'sec:' + k);
      // findings tied to something happening right now (an attack, a reverted patch) go first
      for (const f of ob.o.slice().sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0) || b.cvss - a.cvss)) {
        const L = LAYERS[f.fix], crit = f.cvss >= 9;
        if (busy('layer:' + f.fix)) continue;
        // a fix that needs a person (it breaks a partner, say): mitigate automatically first
        if (L.human) {
          if (f.mit && !C.layers[f.mit]) { if (busy('layer:' + f.mit)) continue; return [{ key: 'layer:' + f.mit, kind: 'layer', arg: f.mit, finding: f.id, verdict: vd(f.mit), neutral: 'sec', crit: true, label: `Add ${LAYERS[f.mit].name}`, why: `Mitigates ${sev(f.cvss)} ${f.cvss}: ${f.title}. Hitless; the full fix needs a person.`, verifyIn: 3 }]; }
          return [{ key: 'layer:' + f.fix, kind: 'layer', arg: f.fix, finding: f.id, verdict: vd(f.fix), neutral: 'sec', human: true, label: L.name, why: `Fixes ${sev(f.cvss)} ${f.cvss}: ${f.title}. Needs a person: it affects a partner integration.` }];
        }
        if (f.mit && busy('layer:' + f.mit)) continue;
        if (ob.freeze && !L.restart && f.cvss < 7) {
          if (!C.defer[f.fix]) { C.defer[f.fix] = 1; Agents.trace(S, 'harden', 'guard', `change freeze: ${L.name} (CVSS ${f.cvss}) waits until the incident is resolved`); }
          continue;
        }
        if (L.restart && ob.freeze) {
          if (f.mit && !C.layers[f.mit]) return [{ key: 'layer:' + f.mit, kind: 'layer', arg: f.mit, finding: f.id, verdict: vd(f.mit), neutral: 'sec', crit, label: `Add ${LAYERS[f.mit].name}`, why: `Compensating control for ${f.title.split(':')[0]} (CVSS ${f.cvss}). The real fix needs a rolling restart, and an incident is open.` }];
          if (!C.defer[f.fix]) { C.defer[f.fix] = 1; Agents.trace(S, 'harden', 'guard', `change freeze: deferring ${L.name} (needs a rolling restart) until the incident is resolved`); }
          continue;
        }
        return [{ key: 'layer:' + f.fix, kind: 'layer', arg: f.fix, finding: f.id, verdict: vd(f.fix), neutral: 'sec', crit,
          label: `Add ${L.name}`, why: `Fixes ${sev(f.cvss)} ${f.cvss}: ${f.title}.${L.restart ? ' Needs a rolling restart of fraud-score.' : ' Hitless.'}${L.lat ? ` Adds about ${L.lat} ms per request.` : ''}`, human: !!L.restart && sev(f.cvss) !== 'crit', verifyIn: 3 }];
      }
      return [];
    },
    task(S, kind) { if (kind === 'rescan') S.sec.q.unshift('gateway config audit', 'lynis gpu nodes', 'trivy image haproxy', 'trivy image fraud-score'); },
    stillValid: (S, p) => !S.sec.layers[p.arg] && S.sec.known[p.finding] === 'open' && !(LAYERS[p.arg].restart && (S.m.burn > 2)),

    apply(S, p, api) {
      const L = LAYERS[p.arg];
      S.sec.layers[p.arg] = true;
      if (p.arg === 'repatch') S.sec.cveOpen = false;
      if (p.arg === 'rotkey') S.keyRot = true;
      if (p.arg === 'quarantine') { for (const i of S.minerNodes || [2]) if (S.nodes[i]) { api.drain(S, i); S.nodes[i].quar = true; } S.miner = false; }
      if (L.restart) api.rolling(S, {});
      api.log(S, 'hardening', 'info', L.log);
      const f = F.find(x => x.id === p.finding);
      if (f) S.sec.q.unshift(f.target);
    },
    verify(S, r) { const f = F.find(x => x.fix === r.arg || x.mit === r.arg); return f && S.sec.known[f.id] === 'open' && !mitigated(S, f) && present(S, f) ? null : true; },

    panel(S) {
      const C = S.sec, s = score(S);
      const ly = Object.keys(LAYERS).filter(k => C.layers[k] || F.some(f => (f.fix === k || f.mit === k) && C.known[f.id] === 'open')).map(k => `<span class="tag ${C.layers[k] ? 'on' : ''}">${esc(LAYERS[k].name)}</span>`).join('');
      const o = open(S).sort((a, b) => b.cvss - a.cvss).slice(0, 4).map(f => `<li><span class="chip sv-${sev(f.cvss)}">${f.cvss}</span> ${esc(f.title)}${mitigated(S, f) ? ' <i>(mitigated)</i>' : ''}</li>`).join('');
      return `<div class="kv"><span>posture</span><b class="${s < 60 ? 'hi' : ''}">${s}/100</b><span>scans</span><b>${C.scans}, last ${esc(C.last || '–')}</b></div>
        <ul class="finds">${o || '<li class="sub">No open findings.</li>'}</ul>${ly ? `<div class="sub">Layers: dark ones are on</div><div class="layers">${ly}</div>` : ''}`;
    },

    tools: [['sec', 'security findings (trivy, lynis, kube-bench)', S => {
      const C = S.sec, pad = (x, n) => String(x).padEnd(n);
      const rows = F.filter(f => C.known[f.id]).sort((a, b) => b.cvss - a.cvss).map(f => pad(f.cvss, 6) + pad(sev(f.cvss), 6) + pad(C.known[f.id] === 'open' ? mitigated(S, f) ? 'mitig.' : 'OPEN' : 'fixed', 8) + pad(f.target, 26) + f.title);
      return pad('cvss', 6) + pad('sev', 6) + pad('status', 8) + pad('scanner', 26) + 'finding\n' + (rows.join('\n') || '(nothing scanned yet)') +
        `\n\nlayers on: ${Object.keys(C.layers).filter(k => C.layers[k]).map(k => LAYERS[k].name).join('; ') || 'none'}\nposture ${score(S)}/100; ${TARGETS.length} scan targets, one every 2 min when the loop runs`;
    }]],

    sourceTitle: 'Scanner jobs and the hardening playbook',
    source: `# scanners the loop rotates through (one per loop; a change or a new CVE jumps the queue)
nmap -Pn -sV --top-ports 200 fraud-score.example.com
trivy image --severity HIGH,CRITICAL --format json ghcr.io/fraud/model-server:$(kubectl get deploy fraud-score -o jsonpath='{..image}' | cut -d: -f2)
trivy image --severity HIGH,CRITICAL haproxy:2.9.7
kube-bench run --targets node,policies --json
ansible gpu_nodes -m shell -a 'lynis audit system --quick --no-colors | grep -E "warning|suggestion"'
redis-cli -h redis-features CONFIG GET protected-mode; redis-cli ACL LIST
python3 audit_gateway.py --check size-limit-bypass --check tls

# agents/hardening.js loop, every 2 minutes
observe: run the next scan, diff findings against the last result
decide:  rank by CVSS (exposure-weighted); one change per loop
         hitless layer               -> apply (auto)
         needs a restart             -> human approval, and never during an incident
         incident open + crit + mitigation exists -> compensating control (WAF virtual patch)
verify:  rescan the same target; the finding must be gone

# layers it can add
NetworkPolicy default-deny, Redis ACLs        sshd keys-only + fail2ban
HAProxy stats on localhost                    kubelet --read-only-port=0
ModSecurity CRS + 16 KB body limit in HAProxy Falco runtime rules
cosign image verification (Kyverno)           registry write lock
mTLS via SPIFFE (restart)                     Pod Security "restricted" (restart)`
  });
})();
