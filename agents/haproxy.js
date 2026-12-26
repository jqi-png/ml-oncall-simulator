/* HAProxy availability agent.
 *
 * Component: an HAProxy tier between the gateway and the fraud-score pods. Every pod is a server
 * in backend fraud_score with a health check (tcp, httpchk GET /healthz, or the external
 * gpu_infer_probe.sh that runs one real inference on the GPU), rise 2 / fall 3, and a weight.
 * Balance is roundrobin or leastconn. Servers that are DOWN or in MAINT get no traffic.
 *
 * Agent loop (every minute):
 *   observe  run gpu_infer_probe.sh against every backend itself, read show stat, retry share
 *   decide   playbook: shallow check missing GPU faults → deep check; failing server → MAINT;
 *            a node whose servers keep failing → cordon & drain; latency outlier → weight 25,
 *            then nvidia-smi on its node; retry storm → stick-table retry budget;
 *            healed server → restore. Guardrail: never take more than half the backends out.
 *   verify   5xx down after an eject, p99 down after a weight change, node empty after a drain.
 */
(() => {
  const esc = Agents.esc;
  const running = p => p.node >= 0 && (p.st === 'ok' || (p.st === 'start' && p.surge));
  const CHK = { tcp: 'check (TCP connect)', http: 'option httpchk GET /healthz', deep: 'external-check gpu_infer_probe.sh' };

  function probe(S, p, api) {
    const n = S.nodes[p.node];
    if (!running(p)) return { ok: false, code: 'L4CON', ms: 0 };
    if (!n.ok) return { ok: false, code: 'L7STS 500', ms: 4, gpu: false };
    const idle = 5 + (S.m.fs || 7) + api.baseL(p.b) * (n.slow || 1);
    // the probe rides a priority lane (x-probe: 1), so it measures the GPU, not the request queue;
    // ms is what real requests see on that server, from HAProxy's per-server timers
    const ms = S.m.lat && S.m.lat[p.id] != null ? S.m.lat[p.id] : idle;
    return { ok: idle < 800, code: idle < 800 ? 'L7OK' : 'L7TOUT', ms, idle, gpu: true };
  }

  Agents.register({
    id: 'haproxy', name: 'HAProxy availability loop', short: 'HAProxy', file: 'agents/haproxy.js', every: 1, defaultMode: 'advise',
    blurb: 'Runs a GPU inference probe against every backend, takes failing or slow servers out of rotation, and escalates to a node drain when a node keeps failing.',
    init(S) { S.lb = { algo: 'roundrobin', chk: 'http', srv: {}, out: {}, badN: {}, diag: {} }; },

    sim(S, api) {
      const L = S.lb, seen = new Set();
      for (const p of S.pods) {
        if (p.node < 0) continue;
        seen.add(p.id);
        const r = probe(S, p, api);
        const pass = L.chk === 'deep' ? r.ok : running(p);
        let s = L.srv[p.id];
        if (!s || s.node !== p.node) s = L.srv[p.id] = { st: pass ? 'UP' : 'DOWN', f: 0, r: 0, w: 100, maint: false, chk: '', node: p.node };
        s.chk = L.chk === 'deep' ? r.code : running(p) ? 'L7OK' : 'L4CON';
        s.ms = Math.round(L.chk === 'deep' ? r.idle || 0 : 1);
        if (pass) { s.f = 0; if (++s.r >= 2 && s.st === 'DOWN') { s.st = 'UP'; api.log(S, 'haproxy', 'info', `Server fraud_score/${p.id} is UP, reason: Layer7 check passed, check duration: ${s.ms}ms`); } }
        else { s.r = 0; if (++s.f >= 3 && s.st === 'UP') { s.st = 'DOWN'; api.log(S, 'haproxy', 'warn', `Server fraud_score/${p.id} is DOWN, reason: ${r.code === 'L7STS 500' ? 'Layer7 wrong status, code: 500, info: "CUDA error"' : 'Layer4 connection problem'}`); } }
      }
      for (const k of Object.keys(L.srv)) if (!seen.has(k)) delete L.srv[k];
    },

    route(S, p) {
      const s = S.lb.srv[p.id];
      if (!s) return 1;
      if (s.maint || s.st !== 'UP') return 0;
      let w = s.w / 100;
      // leastconn: fast-failing servers finish "requests" quickly and attract more of them
      if (S.lb.algo === 'leastconn') w *= S.nodes[p.node].ok ? 1 / (S.nodes[p.node].slow || 1) : 2.5;
      return w;
    },

    observe(S, api) {
      const L = S.lb, B = S.pods.filter(p => p.node >= 0 && L.srv[p.id]);
      const res = B.map(p => ({ p, s: L.srv[p.id], r: probe(S, p, api) }));
      const healthy = res.filter(x => x.r.ok && x.r.gpu);
      const ms = healthy.map(x => x.r.ms).sort((a, b) => a - b), med = ms.length ? ms[Math.floor(ms.length / 2)] : 0;
      for (const x of res) L.out[x.p.id] = x.r.gpu && med && x.r.ms > 1.8 * med ? (L.out[x.p.id] || 0) + 1 : 0;
      const failing = res.filter(x => running(x.p) && x.r.gpu === false);
      const byNode = {};
      for (const x of failing) byNode[x.p.node] = 1;
      S.nodes.forEach((n, i) => { L.badN[i] = byNode[i] && !n.cord ? (L.badN[i] || 0) + 1 : 0; });
      const retry = S.retry ? 1 - 1 / S.amp : 0;
      const up = res.filter(x => x.s.st === 'UP' && !x.s.maint).length;
      return { res, med, failing, retry, up, total: res.length,
        summary: `${up}/${res.length} backends in rotation · ${failing.length} failing GPU probe · ${res.filter(x => L.out[x.p.id] > 0).length} latency outliers${retry > .05 ? ` · ~${Math.round(retry * 20) * 5}% of traffic is retries` : ''}` };
    },

    decide(S, o, api) {
      const L = S.lb, P = [], out = o.res.filter(x => x.s.maint || x.s.st !== 'UP').length;
      const room = () => out + P.filter(p => p.kind === 'eject').length < Math.floor(o.total / 2);
      if (o.retry > .25 && !S.retryCap && S.m.burn > 2)
        P.push({ key: 'rbud', kind: 'rbud', verdict: 'rbudOn', label: 'Enable stick-table retry budget', why: `${Math.round(o.retry * 100)}% of requests carry x-retry-attempt. Retries above 10% of traffic get a 429 at HAProxy so the loop can drain.`, verifyIn: 5 });
      if (o.failing.length && L.algo === 'leastconn')
        P.push({ key: 'algo:rr', kind: 'algo', arg: 'roundrobin', verdict: 'lb:roundrobin', label: 'Switch balance to roundrobin', why: 'Failing servers answer fast with 500s, so leastconn sends them more traffic than healthy ones.' });
      if (o.failing.length && L.chk !== 'deep')
        P.push({ key: 'chk', kind: 'chk', verdict: 'chk:deep', label: 'Use gpu_infer_probe.sh as the health check', why: `${o.failing.length} server(s) fail a real GPU inference but pass httpchk /healthz, which never touches the GPU.` });
      // a fleet acts per failure domain: one change for every failing server, node or rack, not one each
      const fleet = S.K > 1, groups = ix => fleet ? (ix.length ? [api.cover(S, ix)] : []) : ix.map(i => ({ sel: S.nodes[i].id, ix: [i] }));
      if (fleet) {
        const ej = o.failing.filter(x => !x.s.maint).slice(0, Math.max(0, Math.floor(o.total / 2) - out)).map(x => x.p.id);
        if (ej.length) P.push({ key: 'eject:bulk', kind: 'eject', arg: ej, verdict: 'lb:eject', label: `Put ${ej.length} servers failing the GPU probe in MAINT`, why: `gpu_infer_probe.sh fails on ${o.failing.length} servers (${new Set(o.failing.map(x => x.p.node)).size} nodes); together they serve 500s to about ${(o.failing.length / Math.max(1, o.up) * 100).toFixed(1)}% of traffic.` });
      } else for (const x of o.failing) if (!x.s.maint && room())
        P.push({ key: 'eject:' + x.p.id, kind: 'eject', arg: x.p.id, verdict: 'lb:eject', label: `Put ${x.p.id} (${S.nodes[x.p.node].id}) in MAINT`, why: `gpu_infer_probe.sh → ${x.r.code}; it is serving 500s to about ${Math.round(100 / Math.max(1, o.up))}% of traffic.` });
      const badN = S.nodes.map((n, i) => L.badN[i] >= 3 && !n.cord && n.prov === 0 ? i : -1).filter(i => i >= 0);
      for (const g of groups(badN)) {
        const d = api.descSel(S, g.sel, g.ix);
        P.push({ key: 'drain:' + g.sel, kind: 'drain', arg: g.ix, verdict: 'drain:' + g.sel, label: `Cordon and drain ${d}`, why: g.ix.length > 1 ? `${badN.length} nodes have failed the GPU probe on every pod for 3+ loops, and ${g.sel} covers them: a failure domain, not ${badN.length} separate faults. One drain, one change.` : `Every pod on ${g.sel} has failed the GPU probe for ${L.badN[g.ix[0]]} loops: a node fault, not a pod fault. Its pods reschedule on healthy GPUs.`, verifyIn: 3 });
      }
      if (fleet) {
        // latency outliers, grouped
        const on = [...new Set(o.res.filter(x => (L.out[x.p.id] || 0) >= 3 && x.s.w === 100 && !x.s.maint).map(x => x.p.node))];
        for (const g of groups(on)) {
          const ids = o.res.filter(y => g.ix.includes(y.p.node) && y.s.w === 100 && !y.s.maint).map(y => y.p.id), set = new Set(ids);
          const rest = o.res.filter(y => !set.has(y.p.id) && y.s.st === 'UP' && !y.s.maint && y.r.gpu).reduce((a, y) => a + api.capOf(y.p) * y.s.w / 100, 0);
          const after = S.m.rps / (rest + .25 * o.res.filter(y => set.has(y.p.id)).reduce((a, y) => a + api.capOf(y.p), 0));
          if (!ids.length) continue;
          if (after > .85) { if (!(S.t - (L.diag['cap' + g.sel] ?? -99) < 10)) { L.diag['cap' + g.sel] = S.t; Agents.trace(S, 'haproxy', 'guard', `not cutting weight on ${g.sel}: the other servers would run at ${Math.round(after * 100)}% and start queueing`); } }
          else P.push({ key: 'weight:' + g.sel, kind: 'weight', arg: ids, verdict: 'lb:weight', label: `Set weight 25 on the ${ids.length} servers in ${api.descSel(S, g.sel, g.ix)}`, why: `Latency outliers vs fleet median ${Math.round(o.med)} ms for 3+ loops. All of them sit in ${g.sel}.` });
        }
        const hot = [...new Set(o.res.filter(x => (x.s.w < 100 || (L.out[x.p.id] || 0) >= 3) && S.nodes[x.p.node].slow > 1 && !S.nodes[x.p.node].cord).map(x => x.p.node))];
        for (const g of groups(hot)) {
          if (!L.diag[g.sel]) { L.diag[g.sel] = 1; Agents.trace(S, 'haproxy', 'observe', `diagnose: node_gpu_check.sh on ${S.nodes[g.ix[0]].id} (${g.sel}) → Clocks: HW Slowdown Active (thermal), ~880 MHz`); }
          P.push({ key: 'drain:' + g.sel, kind: 'drain', arg: g.ix, verdict: 'drain:' + g.sel, label: `Cordon and drain ${api.descSel(S, g.sel, g.ix)}`, why: 'Its GPUs are thermally throttled, so the outliers will not recover on their own. The spare racks can take its pods.', verifyIn: 3 });
        }
        const back = o.res.filter(x => (x.s.maint || x.s.w < 100) && x.r.gpu && S.nodes[x.p.node].ok && (S.nodes[x.p.node].slow || 1) === 1 && !S.nodes[x.p.node].cord).map(x => x.p.id);
        if (back.length) P.push({ key: 'restore:bulk', kind: 'restore', arg: back, verdict: 'lb:restore', neutral: 'agent', label: `Restore ${back.length} healed servers to full weight`, why: 'GPU probe passes and their idle latency matches the fleet again.' });
      }
      if (!fleet) for (const x of o.res) {
        const c = L.out[x.p.id] || 0, n = S.nodes[x.p.node];
        if (c >= 3 && x.s.w === 100 && !x.s.maint) {
          // act per node: cutting one server's weight just pushes its load onto a slow sibling
          const sib = o.res.filter(y => y.p.node === x.p.node && (L.out[y.p.id] || 0) >= 1 && y.s.w === 100).map(y => y.p.id);
          // capacity guard: the rest of the fleet must absorb the load at under 85% utilisation
          const rest = o.res.filter(y => y.p.node !== x.p.node && y.s.st === 'UP' && !y.s.maint && y.r.gpu).reduce((a, y) => a + api.capOf(y.p) * y.s.w / 100, 0);
          const after = S.m.rps / (rest + .25 * sib.reduce((a, id) => a + api.capOf(S.pods.find(q => q.id === id)), 0));
          if (after > .85) { if (!(S.t - (L.diag['cap' + n.id] ?? -99) < 10)) { L.diag['cap' + n.id] = S.t; Agents.trace(S, 'haproxy', 'guard', `not cutting weight on ${n.id}: the other servers would run at ${Math.round(after * 100)}% and start queueing`); } }
          else P.push({ key: 'weight:' + n.id, kind: 'weight', arg: sib, node: x.p.node, verdict: 'lb:weight', label: `Set weight 25 on ${sib.length > 1 ? 'both servers' : sib[0]} on ${n.id}`, why: `Latency outlier: ${Math.round(x.r.ms)} ms vs fleet median ${Math.round(o.med)} ms for ${c} loops. All outliers share ${n.id}.` });
        }
        if ((x.s.w < 100 || c >= 3) && n.slow > 1 && !n.cord) {
          if (!L.diag[n.id]) { L.diag[n.id] = 1; Agents.trace(S, 'haproxy', 'observe', `diagnose: nvidia-smi on ${n.id} → Clocks: HW Slowdown Active (thermal), ~880 MHz`); }
          P.push({ key: 'drain:' + n.id, kind: 'drain', arg: [x.p.node], verdict: 'drain:' + n.id, label: `Cordon and drain ${n.id}`, why: `Its GPUs are thermally throttled, so the outlier will not recover on its own. A spare node can take its pods.`, verifyIn: 3 });
        }
        if ((x.s.maint || x.s.w < 100) && x.r.gpu && n.ok && (n.slow || 1) === 1 && !n.cord)
          P.push({ key: 'restore:' + x.p.id, kind: 'restore', arg: x.p.id, verdict: 'lb:restore', neutral: 'agent', label: `Restore ${x.p.id} to full weight`, why: 'GPU probe passes and its idle latency matches the fleet again.' });
      }
      const seen = new Set();
      return P.filter(p => !seen.has(p.key) && seen.add(p.key));
    },

    stillValid(S, p) {
      const s = S.lb.srv[p.arg];
      switch (p.kind) {
        case 'eject': return Array.isArray(p.arg) ? p.arg.some(id => S.lb.srv[id] && !S.lb.srv[id].maint) : s && !s.maint;
        case 'weight': return p.arg.some(id => S.lb.srv[id] && S.lb.srv[id].w === 100);
        case 'restore': return Array.isArray(p.arg) ? p.arg.some(id => S.lb.srv[id] && (S.lb.srv[id].maint || S.lb.srv[id].w < 100)) : s && (s.maint || s.w < 100);
        case 'drain': return [].concat(p.arg).some(i => S.nodes[i] && !S.nodes[i].cord);
        case 'chk': return S.lb.chk !== 'deep';
        case 'rbud': return !S.retryCap;
        case 'algo': return S.lb.algo !== p.arg;
      }
      return true;
    },

    apply(S, p, api) {
      const L = S.lb, s = L.srv[p.arg];
      switch (p.kind) {
        case 'chk': L.chk = 'deep'; api.log(S, 'haproxy', 'info', 'backend fraud_score: option external-check, external-check command /etc/haproxy/checks/gpu_infer_probe.sh; reloaded (hitless, -sf)'); break;
        case 'eject': if (Array.isArray(p.arg)) { for (const id of p.arg) if (L.srv[id]) L.srv[id].maint = true; api.log(S, 'haproxy', 'info', `for s in ${p.arg[0]} … (${p.arg.length} servers); do echo "set server fraud_score/$s state maint"; done | socat stdio /run/haproxy.sock`); } else { if (s) s.maint = true; api.log(S, 'haproxy', 'info', `echo "set server fraud_score/${p.arg} state maint" | socat stdio /run/haproxy.sock`); } break;
        case 'weight': for (const id of p.arg) if (L.srv[id]) L.srv[id].w = 25; api.log(S, 'haproxy', 'info', p.arg.length > 2 ? `set server fraud_score/<${p.arg.length} servers> weight 25 via the runtime API` : p.arg.map(id => `echo "set server fraud_score/${id} weight 25" | socat stdio /run/haproxy.sock`).join('; ')); break;
        case 'restore': for (const id of [].concat(p.arg)) if (L.srv[id]) { L.srv[id].maint = false; L.srv[id].w = 100; } api.log(S, 'haproxy', 'info', Array.isArray(p.arg) ? `set server fraud_score/<${p.arg.length} servers> state ready; weight 100` : `set server fraud_score/${p.arg} state ready; weight 100`); break;
        case 'drain': for (const i of [].concat(p.arg)) api.drain(S, i); break;
        case 'rbud': S.retryCap = true; api.log(S, 'haproxy', 'info', 'http-request deny deny_status 429 if { req.hdr(x-retry-attempt) -m found } { sc0_http_req_rate(retries) gt 10pct }'); break;
        case 'algo': L.algo = p.arg; api.log(S, 'haproxy', 'info', `backend fraud_score: balance ${p.arg}; reloaded`); break;
      }
    },

    undoable: r => ['eject', 'weight', 'algo', 'chk'].includes(r.kind),
    undo(S, r, api) {
      const L = S.lb, p = r.prop;
      if (r.kind === 'eject') for (const id of [].concat(p.arg)) if (L.srv[id]) L.srv[id].maint = false;
      if (r.kind === 'weight') for (const id of p.arg) if (L.srv[id]) L.srv[id].w = 100;
      if (r.kind === 'algo') L.algo = p.arg === 'roundrobin' ? 'leastconn' : 'roundrobin';
      if (r.kind === 'chk') L.chk = 'http';
      api.log(S, 'haproxy', 'info', `undo: ${r.label}`);
    },
    verify(S, r) {
      switch (r.kind) {
        case 'eject': return S.m.err < .01 || S.m.err < r.base.err * .75;
        case 'weight': return S.m.p99 < r.base.p99 * .95 || S.m.p99 < 300;
        case 'drain': { const ix = [].concat(r.arg).filter(i => typeof i === 'number' && S.nodes[i]); return ix.every(i => S.nodes[i].cord) && !S.pods.some(p => ix.includes(p.node)); }
        case 'rbud': return S.amp < r.base.amp * .9 || S.amp < 1.2;
        case 'restore': return S.m.err <= r.base.err + .01;
      }
      return true;
    },

    panel(S) {
      const L = S.lb, all = S.pods.filter(p => p.node >= 0 && L.srv[p.id]);
      const odd = p => { const s = L.srv[p.id]; return s.maint || s.st !== 'UP' || s.w < 100; };
      const list = S.K > 1 ? all.filter(odd).slice(0, 10) : all;
      const sum = S.K > 1 ? `<div class="kv"><span>servers</span><b>${all.length.toLocaleString('en-US')} · ${all.filter(p => !odd(p)).length.toLocaleString('en-US')} UP at full weight · ${all.filter(p => L.srv[p.id].maint).length} MAINT · ${all.filter(p => L.srv[p.id].st !== 'UP').length} DOWN · ${all.filter(p => L.srv[p.id].w < 100).length} reduced</b></div>` : '';
      const rows = list.map(p => {
        const s = L.srv[p.id], st = s.maint ? 'MAINT' : s.st;
        return `<tr class="${st !== 'UP' ? 'x' : s.w < 100 ? 'w' : ''}"><td>${esc(p.id)}</td><td>${esc(S.nodes[p.node].id.replace('gpu-node-', 'n').replace('gpu-', ''))}</td><td>${st}</td><td>${s.w}</td><td>${esc(s.chk)}</td></tr>`;
      }).join('');
      return `<div class="kv"><span>check</span><b>${esc(CHK[L.chk])}</b><span>balance</span><b>${L.algo}</b></div>${sum}
        ${S.K > 1 && !list.length ? '' : `<table class="mini"><thead><tr><th>server</th><th>node</th><th>state</th><th>wt</th><th>check</th></tr></thead><tbody>${rows}</tbody></table>`}`;
    },

    tools: [['hastat', 'echo "show stat" | socat haproxy.sock', (S, api) => {
      const L = S.lb, pad = (x, n) => String(x).padEnd(n);
      const all = S.pods.filter(p => p.node >= 0 && L.srv[p.id]);
      const rows = all.map(p => {
        const s = L.srv[p.id], r = probe(S, p, api), bad = !S.nodes[p.node].ok && running(p);
        return pad('fraud_score', 13) + pad(p.id, 13) + pad(s.maint ? 'MAINT' : s.st, 8) + pad(s.w, 7) + pad(s.chk, 11) + pad(L.chk === 'deep' ? Math.round(r.ms) : 1, 8) + pad(S.nodes[p.node].id, 12) + (bad && !s.maint && s.st === 'UP' ? 'rising' : '0');
      });
      return pad('pxname', 13) + pad('svname', 13) + pad('status', 8) + pad('weight', 7) + pad('check', 11) + pad('chk_ms', 8) + pad('node', 12) + 'hrsp_5xx\n' + rows.join('\n') +
        `\n\nbalance ${L.algo} · ${CHK[L.chk]} · inter 2s fall 3 rise 2${S.retryCap ? ' · retry budget stick-table ON' : ''}`;
    }]],

    sourceTitle: 'haproxy.cfg and health check scripts',
    source: `# /etc/haproxy/haproxy.cfg (backend section)
backend fraud_score
    balance roundrobin                 # agent may switch to leastconn
    option httpchk GET /healthz        # CPU-only: misses dead GPUs
    # option external-check            # what the agent switches to:
    # external-check command /etc/haproxy/checks/gpu_infer_probe.sh
    default-server inter 2s fall 3 rise 2 slowstart 30s
    stick-table type string len 32 size 1k expire 1m store http_req_rate(1m)
    http-request track-sc0 req.hdr(x-retry-attempt) table retries
    server-template score- 16 _score._tcp.fraud-score.svc resolvers k8s check

# /etc/haproxy/checks/gpu_infer_probe.sh
#!/usr/bin/env bash
# Called by HAProxy as: <proxy_addr> <proxy_port> <server_addr> <server_port>
set -euo pipefail
addr=$3 port=$4
t0=$(date +%s%3N)
body=$(curl -sf -m 0.8 -X POST "http://$addr:$port/v1/score" \\
  -H 'content-type: application/json' -H 'x-probe: 1' \\
  --data @/etc/haproxy/checks/probe_txn.json) || exit 2   # CUDA error → 500 → fail
jq -e '.score >= 0 and .score <= 1' <<<"$body" >/dev/null || exit 3
echo $(( $(date +%s%3N) - t0 )) > "/run/haproxy/probe/$addr.ms"   # read by the agent
exit 0

# /etc/haproxy/checks/node_gpu_check.sh  (run by the agent when a server misbehaves)
#!/usr/bin/env bash
node=$1
kubectl debug node/"$node" -q --image=nvidia/dcgm -- \\
  nvidia-smi --query-gpu=index,clocks.sm,temperature.gpu,clocks_throttle_reasons.active \\
  --format=csv,noheader
dcgmi health -c -j | jq -r '.body.GPU[] | select(.health != "Healthy")'

# agents/haproxy.js loop, every minute
observe: probe every backend; read "show stat"; retry share from x-retry-attempt
decide:  shallow check + GPU failures     -> switch to external-check
         server fails probe               -> set server ... state maint
         node fails for 3 loops           -> kubectl cordon + drain
         p(latency) > 1.8x median, 3 loops -> weight 25, then node_gpu_check.sh
         retries > 25% and SLO burning     -> stick-table retry budget
         healed                           -> state ready, weight 100
guard:   at most half the backends out of rotation; never leastconn while servers 500
verify:  5xx, p99 or amplification lower than before the action`
  });
})();
