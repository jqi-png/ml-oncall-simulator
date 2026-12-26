/* Terminal: a bastion shell into the simulated cluster.
 *   oncall@bastion   kubectl (get/describe/logs/top/events/cordon/uncordon/drain/scale/rollout/set env/exec),
 *                    ssh <node>, quarantine, haproxy runtime API, the investigation tools as commands
 *   pod shell        ps, top, nvidia-smi, curl localhost:8080/{healthz,metrics}, logs, config, env, df, free, ss
 *   node shell       nvidia-smi [-q], dmesg, ipmitool sdr type fan, ps, ss, journalctl -u kubelet, crictl ps
 * Pipes: grep [-i -v -c -E], head [-n N], tail [-n N], wc -l, sort [-r], uniq [-c]. History with ↑ ↓, Tab completes.
 * Changes go through the same act() as the runbook levers, so they are graded the same way.
 * When the page is served by the Docker stack, `docker ps` and `docker exec <container> <cmd>` run for real.
 */
(() => {
  let out, inp, pr, env, hist = [], hi = 0, ctx = null, kctx = 'sim'; // ctx: null (bastion) | {kind:'pod'|'node', id}
  const pad = (x, n) => String(x).padEnd(n), num = n => n.toLocaleString('en-US');
  const S = () => env.S();

  function prompt() { return ctx ? (ctx.kind === 'pod' ? `root@${ctx.id}:/app# ` : `root@${ctx.id}:~# `) : kctx === 'kwok-fleet' ? 'oncall@bastion (kwok-fleet):~$ ' : 'oncall@bastion:~$ '; }
  function print(t, cls) { const d = document.createElement('div'); if (cls) d.className = cls; d.textContent = t; out.append(d); while (out.childElementCount > 1500) out.firstChild.remove(); out.scrollTop = out.scrollHeight; }
  function words(s) { const w = []; s.replace(/"([^"]*)"|'([^']*)'|(\S+)/g, (m, a, b, c) => { w.push(a ?? b ?? c); return ''; }); return w; }
  function split(line) { const parts = []; let cur = '', q = null; for (const ch of line) { if (q) { if (ch === q) q = null; cur += ch; } else if (ch === '"' || ch === "'") { q = ch; cur += ch; } else if (ch === '|') { parts.push(cur); cur = ''; } else cur += ch; } parts.push(cur); return parts.map(x => x.trim()).filter(Boolean); }

  /* ---------- filters ---------- */
  function filter(text, w) {
    let L = text.split('\n');
    const [cmd, ...a] = w, flags = a.filter(x => /^-[a-zA-Z]+$/.test(x)).join(''), args = a.filter(x => !/^-[a-zA-Z]+$/.test(x));
    const n = () => { const i = a.indexOf('-n'); return i >= 0 ? +a[i + 1] : +(a.find(x => /^-\d+$/.test(x)) || '-10').slice(1); };
    switch (cmd) {
      case 'grep': case 'egrep': {
        const pat = args[0] || '', ci = flags.includes('i'), re = (() => { try { return new RegExp(pat, ci ? 'i' : ''); } catch { return null; } })();
        const m = l => re ? re.test(l) : (ci ? l.toLowerCase().includes(pat.toLowerCase()) : l.includes(pat));
        L = L.filter(l => flags.includes('v') ? !m(l) : m(l)); return flags.includes('c') ? String(L.length) : L.join('\n');
      }
      case 'head': return L.slice(0, n()).join('\n');
      case 'tail': return L.slice(-n()).join('\n');
      case 'wc': return String(flags.includes('l') || !flags ? L.filter((l, i) => l || i < L.length - 1).length : text.length);
      case 'sort': L.sort((x, y) => flags.includes('n') ? parseFloat(x) - parseFloat(y) : x.localeCompare(y)); if (flags.includes('r')) L.reverse(); return L.join('\n');
      case 'uniq': { const r = []; for (const l of L) { const last = r[r.length - 1]; if (last && last[0] === l) last[1]++; else r.push([l, 1]); } return r.map(([l, c]) => flags.includes('c') ? `${String(c).padStart(7)} ${l}` : l).join('\n'); }
      case 'awk': { const m = (args[0] || '').match(/\{\s*print\s+\$(\d+)\s*\}/); return m ? L.map(l => l.trim().split(/\s+/)[+m[1] - 1] || '').join('\n') : 'awk: only {print $N} is supported here'; }
      case 'less': case 'more': case 'cat': return text;
    }
    return `${cmd}: not available in this shell (try grep, head, tail, wc, sort, uniq, awk '{print $N}')`;
  }

  /* ---------- objects ---------- */
  const podSt = p => p.st === 'pend' ? 'Pending' : p.st === 'crash' ? (p.rs > 1 ? 'CrashLoopBackOff' : 'OOMKilled') : p.st === 'start' && !p.surge ? 'ContainerCreating' : 'Running';
  const findPod = id => S().pods.find(p => p.id === id);
  const findNode = id => S().nodes.findIndex(n => n.id === id);
  const age = m => m < 60 ? m + 'm' : Math.floor(m / 60) + 'h';
  function nodeSt(n) { return n.prov ? 'NotReady' : 'Ready' + (n.cord ? ',SchedulingDisabled' : ''); }
  function selFrom(a) { const i = a.findIndex(x => x === '-l' || x === '--selector'); if (i >= 0) return a[i + 1]; const e = a.find(x => /^--selector=|^-l=/.test(x)); return e ? e.split('=').slice(1).join('=') : null; }
  function field(a) { const e = a.find(x => x.startsWith('--field-selector')); if (!e) return null; const v = e.includes('=') && !e.endsWith('selector') ? e.split('--field-selector=')[1] : a[a.indexOf(e) + 1]; return v; }
  function podsOf(sel, fs) {
    const s = S(); let P = s.pods;
    if (sel && !/^app=fraud-score$/.test(sel)) { const ix = new Set(env.selNodes(s, sel)); P = P.filter(p => ix.has(p.node)); }
    if (fs) for (const c of fs.split(',')) { const [k, v] = c.split(/!?=/), neg = c.includes('!=');
      const ok = p => k === 'spec.nodeName' ? (p.node >= 0 && s.nodes[p.node].id === v) : k === 'status.phase' ? (p.st === 'pend' ? 'Pending' : 'Running') === v : true; P = P.filter(p => neg ? !ok(p) : ok(p)); }
    return P;
  }
  function getPods(a) {
    const s = S(), wide = a.includes('-o') && a[a.indexOf('-o') + 1] === 'wide' || a.includes('-owide'), P = podsOf(selFrom(a), field(a));
    if (!P.length) return 'No resources found in fraud namespace.';
    return pad('NAME', 18) + pad('READY', 7) + pad('STATUS', 19) + pad('RESTARTS', 10) + pad('AGE', 6) + (wide ? pad('NODE', 14) + pad('IMAGE', 22) : '') + '\n' +
      P.map(p => pad(p.id, 18) + pad(p.st === 'ok' ? '1/1' : '0/1', 7) + pad(podSt(p), 19) + pad(p.tr || 0, 10) + pad(age(Math.max(1, p.up || 1)), 6) + (wide ? pad(p.node >= 0 ? s.nodes[p.node].id : '<none>', 14) + pad('fraud-score:' + p.ver, 22) : '')).join('\n');
  }
  function getNodes(a) {
    const s = S(), sel = selFrom(a), ix = sel ? env.selNodes(s, sel) : s.nodes.map((n, i) => i), lab = a.includes('--show-labels'), wide = a.includes('wide');
    if (!ix.length) return 'No resources found';
    const cnt = {}; for (const p of s.pods) if (p.node >= 0) cnt[p.node] = (cnt[p.node] || 0) + 1;
    return pad('NAME', 14) + pad('STATUS', 28) + pad('ROLES', 8) + pad('AGE', 6) + pad('VERSION', 10) + (wide ? pad('PODS', 6) + pad('GPU', 12) : '') + (lab ? 'LABELS' : '') + '\n' +
      ix.map(i => { const n = s.nodes[i]; return pad(n.id, 14) + pad(nodeSt(n), 28) + pad('gpu', 8) + pad(n.prov ? '1m' : '41d', 6) + pad('v1.30.4', 10) + (wide ? pad(cnt[i] || 0, 6) + pad('2x A100', 12) : '') + (lab ? `topology.kubernetes.io/zone=${n.zone},rack=${n.rack},gpu-batch=${n.batch},nvidia.com/gpu.product=A100-SXM4-40GB` : ''); }).join('\n');
  }
  function describeNode(id) {
    const s = S(), i = findNode(id); if (i < 0) return `Error from server (NotFound): nodes "${id}" not found`;
    const n = s.nodes[i], ps = s.pods.filter(p => p.node === i);
    return [`Name:               ${n.id}`, `Labels:             topology.kubernetes.io/zone=${n.zone}`, `                    rack=${n.rack}`, `                    gpu-batch=${n.batch}`, `                    nvidia.com/gpu.product=A100-SXM4-40GB`,
      `Taints:             ${n.quar ? 'security=quarantine:NoExecute, ' : ''}${n.cord ? 'node.kubernetes.io/unschedulable:NoSchedule' : '<none>'}`, `Unschedulable:      ${!!n.cord}`, 'Conditions:',
      `  Ready             ${n.prov ? 'False   KubeletNotReady (provisioning)' : 'True    KubeletReady'}`,
      `  GPUHealthy        ${!n.ok ? 'False   XidError (Xid 79 on GPU 0000:00:05.0)' : 'True    (condition from the NVIDIA device plugin; not used by the readiness probe)'}`,
      'Capacity:', '  nvidia.com/gpu:   2', '  memory:           1056Gi', `Non-terminated Pods: (${ps.length} in total)`, ...ps.map(p => `  fraud               ${p.id}    ${podSt(p)}`),
      'Events:', ...(!n.ok ? ['  Warning  XidError  dcgm-exporter  Xid 79 on GPU 0000:00:05.0 (GPU has fallen off the bus)'] : []), ...((n.slow || 1) > 1 ? ['  Warning  GPUThrottle  dcgm-exporter  clocks_throttle_reasons=0x48 (HW slowdown, thermal)'] : []), ...(n.cord ? ['  Normal   NodeNotSchedulable  kubelet  Node status is now: NodeNotSchedulable'] : []), ...(!n.ok || n.slow > 1 || n.cord ? [] : ['  <none>'])].join('\n');
  }
  function describePod(id) {
    const s = S(), p = findPod(id); if (!p) return `Error from server (NotFound): pods "${id}" not found`;
    const n = s.nodes[p.node], c = s.crashes.filter(x => x.pod === id).slice(-1)[0], sv = s.lb && s.lb.srv[id];
    return [`Name:         ${p.id}`, `Namespace:    fraud`, `Node:         ${n ? n.id : '<none>'}`, `Status:       ${podSt(p)}`, `Image:        registry.internal/fraud-score:${p.ver}`, `Limits:       nvidia.com/gpu: 1`,
      `Liveness:     http-get http://:8080/healthz delay=30s period=10s   (CPU only: it does not touch the GPU)`, `Readiness:    http-get http://:8080/healthz`,
      `Environment:  MAX_BATCH_SIZE=${p.b}  MODEL_VERSION=${p.ver}  FEATURE_STORE=redis-features:6379`, `Restart Count: ${p.tr || 0}`,
      ...(c ? [`Last State:   Terminated  Reason: OOMKilled  (${c.client}, body ${c.body}${c.note ? ', ' + c.note : ''})`] : []),
      `HAProxy:      ${sv ? (sv.maint ? 'MAINT' : sv.st) + ', weight ' + sv.w : 'not in rotation'}`].join('\n');
  }
  function podLogs(id, a) {
    const s = S(), p = findPod(id); if (!p) return `Error from server (NotFound): pods "${id}" not found`;
    const n = s.nodes[p.node], L = s.log.filter(l => l.msg.includes(id)).map(l => `${env.clock(l.t)} ${l.lvl.toUpperCase().padEnd(5)} ${l.msg}`), g = [];
    for (let k = 9; k >= 0; k--) { const t = env.clock(s.t - k);
      if (p.st === 'crash' && k === 0) g.push(`${t} ERROR torch.OutOfMemoryError: CUDA out of memory (batch ${p.b}, ${env.memOf(p).toFixed(1)} GiB allocated)`);
      else if (n && !n.ok) g.push(`${t} ERROR RuntimeError: CUDA error: unspecified launch failure (POST /v1/score → 500)`);
      else if (p.st === 'ok') g.push(`${t} INFO  POST /v1/score 200 · batch ${Math.max(1, Math.round(p.b * Math.min(1, s.m.pu[id] || .6)))}/${p.b} · ${s.m.lat[id] ?? '–'} ms`); }
    const tail = a.includes('--tail') ? +a[a.indexOf('--tail') + 1] : 20;
    return [...L, ...g].slice(-tail).join('\n') || '(no logs: container not started)';
  }
  function topPods(a) { const s = S(), P = podsOf(selFrom(a), field(a)).filter(p => p.st === 'ok'); return pad('NAME', 18) + pad('CPU', 8) + pad('MEMORY', 10) + pad('GPU%', 6) + 'GPU MEM\n' + P.map(p => pad(p.id, 18) + pad(Math.round(900 + 1200 * (s.m.pu[p.id] || .5)) + 'm', 8) + pad('9.6Gi', 10) + pad(Math.min(100, Math.round((s.m.pu[p.id] || 0) * 100)), 6) + env.memOf(p).toFixed(1) + 'Gi').join('\n'); }
  function topNodes(a) { const s = S(), sel = selFrom(a), ix = sel ? env.selNodes(s, sel) : s.nodes.map((n, i) => i); return pad('NAME', 14) + pad('CPU%', 6) + pad('GPU%', 6) + 'POWER\n' + ix.map(i => { const n = s.nodes[i], ps = s.pods.filter(p => p.node === i && p.st === 'ok'), u = n.mine && s.miner ? 100 : ps.length ? Math.round(ps.reduce((a, p) => a + (s.m.pu[p.id] || 0), 0) / 2 * 100) : 0; return pad(n.id, 14) + pad(ps.length ? 14 : 2, 6) + pad(Math.min(100, u), 6) + (n.mine && s.miner ? '796 W' : Math.round(120 + 2.6 * u) * 2 + ' W'); }).join('\n'); }

  function nodeSmi(i, q) {
    const s = S(), n = s.nodes[i], ps = s.pods.filter(p => p.node === i), hot = (n.slow || 1) > 1, mine = n.mine && s.miner;
    if (!n.ok) return `Unable to determine the device handle for GPU 0000:00:05.0: Unknown Error\n${q ? 'Xid 79 reported by the kernel; the GPU is no longer on the PCI bus. Reset requires a node reboot or RMA.' : ''}`;
    const rows = [0, 1].map(g => { const p = ps[g], ut = mine ? 100 : p && s.m.pu[p.id] != null ? Math.min(100, Math.round(s.m.pu[p.id] * 100)) : 0, mem = p ? env.memOf(p) : 0;
      return `|  ${g}  A100-SXM4-40GB   | ${hot ? 88 : p ? 62 : 33}C  P0  ${mine ? '398W' : Math.round(120 + 2.6 * ut) + 'W'} / 400W | ${String(Math.round(mem * 1024 + (mine ? 9800 : 0))).padStart(6)}MiB / 40960MiB | ${String(ut).padStart(3)}%  ${hot ? ' 880MHz' : '1410MHz'} |`; });
    const procs = ps.filter(p => p.st !== 'pend').map((p, g) => `|  ${g}   ${String(31000 + g * 7).padEnd(6)} C  python3 -m fraud_score.serve (${p.id})   ${Math.round(env.memOf(p) * 1024)}MiB |`);
    if (mine) procs.push('|  0   88412  C  ./kdevtmpfsi                                 4900MiB |', '|  1   88412  C  ./kdevtmpfsi                                 4900MiB |');
    const base = ['+-----------------------------------------------------------------------------+', '| NVIDIA-SMI 550.54.15    Driver Version: 550.54.15    CUDA Version: 12.4      |', ...rows, '| Processes:                                                                  |', ...procs, '+-----------------------------------------------------------------------------+'];
    if (q) base.push('', 'Clocks Throttle Reasons', `    HW Slowdown                 : ${hot ? 'Active' : 'Not Active'}`, `    HW Thermal Slowdown         : ${hot ? 'Active' : 'Not Active'}`, `    SW Power Cap                : ${mine ? 'Active' : 'Not Active'}`);
    return base.join('\n');
  }

  /* ---------- shells ---------- */
  function podShell(w, line) {
    const s = S(), p = findPod(ctx.id); if (!p) { ctx = null; return 'pod deleted; connection closed'; }
    const n = s.nodes[p.node], sv = s.lb && s.lb.srv[p.id], c = w[0];
    switch (c) {
      case 'ps': return 'USER   PID %CPU %MEM COMMAND\nroot     1  0.0  0.0 /usr/bin/tini -- python3 -m fraud_score.serve\nroot     7 ' + (p.st === 'ok' ? '96.1' : ' 0.4') + '  7.8 python3 -m fraud_score.serve --port 8080 --batch ' + p.b + '\nroot   212  0.0  0.0 bash' + (n && n.mine && s.miner ? '\nroot  8841 99.0  1.1 ./kdevtmpfsi -o stratum+tcp://51.15.x.x:4444 (deleted)' : '');
      case 'top': return podShell(['ps'], line);
      case 'nvidia-smi': return n ? nodeSmi(p.node, w.includes('-q')).split('\n').filter(l => !l.includes('python3') || l.includes(p.id) || !l.startsWith('|  ')).join('\n') : 'No devices were found';
      case 'curl': {
        const u = w.find(x => x.includes('localhost') || x.startsWith('/') || x.startsWith('http')) || '';
        if (u.includes('/healthz')) return p.st === 'ok' ? '{"status":"ok","model":"' + p.ver + '","uptime_s":' + p.up * 60 + '}   ← CPU only; says nothing about the GPU' : 'curl: (7) Failed to connect to localhost port 8080: Connection refused';
        if (u.includes('/metrics')) return [`fraud_score_requests_total{code="200"} ${Math.round(9e5 + s.t * 610)}`, `fraud_score_requests_total{code="500"} ${n && !n.ok ? Math.round(4e4 + s.t * 600) : 12}`, `fraud_score_latency_ms{quantile="0.99"} ${Math.round((s.m.lat[p.id] || 0) * 1.6)}`, `fraud_score_batch_fill ${(s.m.pu[p.id] || 0).toFixed(2)}`, `fraud_score_gpu_memory_bytes ${Math.round(env.memOf(p) * 2 ** 30)}`, `fraud_score_feature_fetch_ms{quantile="0.99"} ${Math.round(s.m.fs)}`, `fraud_score_model_reloads_total ${(s.reloads || []).length}`].join('\n');
        if (u.includes('/v1/score')) return n && !n.ok ? 'HTTP/1.1 500 Internal Server Error\n{"error":"CUDA error: unspecified launch failure"}' : p.st === 'ok' ? `HTTP/1.1 200 OK\n{"score":0.031,"model":"${p.ver}","latency_ms":${s.m.lat[p.id]}}` : 'curl: (7) Connection refused';
        if (u.includes('/admin')) return s.smug ? '{"reloaded":true}   ← unauthenticated admin endpoint' : '{"reloaded":true}';
        return 'usage here: curl -s localhost:8080/healthz | /metrics | /v1/score';
      }
      case 'cat': {
        const f = w[1] || '';
        if (/serving|config/.test(f)) return `# /etc/fraud-score/serving.yaml\nmodel_version: ${p.ver}\nmax_batch_size: ${p.b}\nbatch_timeout_ms: 4\nfeature_store: redis-features.fraud.svc:6379\nfeature_timeout_ms: 50\nadmin_api: { enabled: true, auth: none }   # /admin/reload-model\ninput_limits: { merchant_descriptor_chars: null }`;
        if (/meminfo/.test(f)) return 'MemTotal:       1056 GiB\nMemAvailable:    981 GiB';
        return `cat: ${f}: No such file or directory (try /etc/fraud-score/serving.yaml)`;
      }
      case 'tail': case 'less': return podLogs(p.id, ['--tail', w.includes('-n') ? w[w.indexOf('-n') + 1] : '20']);
      case 'env': return `HOSTNAME=${p.id}\nMODEL_VERSION=${p.ver}\nMAX_BATCH_SIZE=${p.b}\nNVIDIA_VISIBLE_DEVICES=GPU-${p.node}\nNODE_NAME=${n ? n.id : ''}\nFEATURE_STORE=redis-features:6379`;
      case 'ls': return 'fraud_score/  models/  serving.yaml -> /etc/fraud-score/serving.yaml  logs/';
      case 'df': return 'Filesystem      Size  Used Avail Use% Mounted on\noverlay         200G   41G  159G  21% /\n/dev/shm         64G  1.2G   63G   2% /dev/shm\nmodels           50G   22G   28G  44% /app/models';
      case 'free': return '              total   used   free\nMem:        1056Gi   75Gi  981Gi\nGPU:          40Gi ' + env.memOf(p).toFixed(1) + 'Gi';
      case 'ss': case 'netstat': return 'State  Local             Peer\nESTAB  10.2.' + (p.node & 255) + '.7:8080   10.0.4.2:41822 (haproxy)\nESTAB  10.2.' + (p.node & 255) + '.7:51114  10.4.1.9:6379 (redis-features)' + (n && n.mine && s.miner ? '\nESTAB  10.2.' + (p.node & 255) + '.7:40122  51.15.x.x:4444 (unknown, kdevtmpfsi)' : '');
      case 'hostname': return p.id;
      case 'python3': case 'python': return line.includes('torch.cuda') ? (n && !n.ok ? 'RuntimeError: CUDA error: unspecified launch failure' : 'True') : 'Python 3.11.9 (only one-liners with torch.cuda here)';
    }
    return `bash: ${c}: command not found (try ps, nvidia-smi, curl -s localhost:8080/metrics, cat /etc/fraud-score/serving.yaml, tail -n 20 logs, env, ss, exit)`;
  }
  function nodeShell(w) {
    const s = S(), i = findNode(ctx.id), n = s.nodes[i], c = w[0];
    switch (c) {
      case 'nvidia-smi': return nodeSmi(i, w.includes('-q'));
      case 'dmesg': return [`[    4.120] NVRM: loading NVIDIA UNIX x86_64 Kernel Module  550.54.15`, ...(!n.ok ? ['[38211.442] NVRM: Xid (PCI:0000:00:05): 79, pid=31007, GPU has fallen off the bus.', '[38211.443] NVRM: GPU 0000:00:05.0: GPU has fallen off the bus.'] : []), ...((n.slow || 1) > 1 ? ['[40102.913] mce: CPU0: Package temperature above threshold, cpu clock throttled'] : []), ...(n.mine && s.miner ? ['[41530.001] kdevtmpfsi[88412]: segfault at 0 ip 0000000000401a2e (deleted binary in /tmp)'] : []), '[41600.000] IPv4: martian source 10.2.0.1 from 10.2.0.9, on dev cali0 (harmless)'].join('\n');
      case 'ipmitool': case 'sensors': return (n.slow || 1) > 1 ? 'FAN1  | 0 RPM     | cr   (failed)\nFAN2  | 0 RPM     | cr   (failed)\nFAN3  | 11400 RPM | ok\nInlet Temp | 41 degrees C | nc\nGPU0 Temp  | 88 degrees C | cr' : 'FAN1  | 9600 RPM | ok\nFAN2  | 9640 RPM | ok\nFAN3  | 9580 RPM | ok\nInlet Temp | 24 degrees C | ok';
      case 'ps': return 'USER   PID %CPU COMMAND\nroot     1  0.0 /sbin/init\nroot   812  1.2 /usr/bin/kubelet\nroot   920  0.4 /usr/bin/containerd\n' + s.pods.filter(p => p.node === i && p.st !== 'pend').map((p, k) => `root  ${31000 + k * 7}  96.0 python3 -m fraud_score.serve (${p.id})`).join('\n') + (n.mine && s.miner ? '\nroot  88412  99.8 ./kdevtmpfsi    ← binary deleted from /tmp after start' : '');
      case 'ss': case 'netstat': return 'ESTAB 10.2.0.7:10250  10.0.0.2:51211 (apiserver)' + (n.mine && s.miner ? '\nESTAB 10.2.0.7:40122  51.15.x.x:4444 (kdevtmpfsi)' : '');
      case 'journalctl': return `kubelet: node status Ready${!n.ok ? '\nnvidia-device-plugin: GPU-0 unhealthy: Xid 79 (device plugin marks it, but the pods keep it)' : ''}${n.cord ? '\nkubelet: Node cordoned' : ''}`;
      case 'crictl': return 'CONTAINER  IMAGE                      STATE    NAME\n' + s.pods.filter(p => p.node === i && p.st !== 'pend').map(p => `${p.id.slice(-5)}9f2a  fraud-score:${p.ver}       ${p.st === 'crash' ? 'Exited ' : 'Running'}  model-server (${p.id})`).join('\n');
      case 'uptime': return ' 09:41:12 up 41 days,  load average: 12.1, 11.8, 11.9';
      case 'hostname': return n.id;
      case 'cat': return (w[1] || '').includes('os-release') ? 'PRETTY_NAME="Ubuntu 22.04.4 LTS"' : `cat: ${w[1] || ''}: Permission denied (try /etc/os-release)`;
    }
    return `bash: ${c}: command not found (try nvidia-smi [-q], dmesg, ipmitool sdr type fan, ps aux, ss -tnp, journalctl -u kubelet, crictl ps, exit)`;
  }

  /* ---------- bastion ---------- */
  function kubectl(w) {
    const s = S(), [, verb, kind, ...rest] = w, a = w.slice(2);
    const target = () => { const sel = selFrom(a); if (sel) return { sel, ix: env.selNodes(s, sel) }; const id = a.find(x => !x.startsWith('-') && x !== 'node' && x !== 'nodes'); return { sel: id || '', ix: id ? env.selNodes(s, id) : [] }; };
    switch (verb) {
      case 'get':
        if (/^(po|pod|pods)$/.test(kind)) return getPods(rest);
        if (/^(no|node|nodes)$/.test(kind)) return getNodes(rest);
        if (/^(ev|event|events)$/.test(kind)) return s.log.filter(l => /k8s|autoscaler|kernel|dcgm/.test(l.src)).slice(-25).map(l => `${env.clock(l.t)}  ${l.lvl === 'err' ? 'Warning' : 'Normal '}  ${l.src}  ${l.msg}`).join('\n') || 'No events.';
        if (/^(deploy|deployment|deployments)/.test(kind)) return `NAME          READY       UP-TO-DATE   AVAILABLE\nfraud-score   ${num(s.pods.filter(p => p.st === 'ok').length)}/${num(s.target)}   ${num(s.pods.filter(p => p.ver === s.ver && !p.nx).length)}         ${num(s.m.good)}`;
        return `error: the server doesn't have a resource type "${kind}" (try pods, nodes, events, deploy)`;
      case 'describe': return /^(no|node|nodes)$/.test(kind) ? describeNode(rest[0]) : /^(po|pod|pods)$/.test(kind) ? describePod(rest[0]) : `error: describe ${kind}: try node or pod`;
      case 'logs': return podLogs(kind, rest);
      case 'top': return /^(no|node|nodes)$/.test(kind) ? topNodes(rest) : topPods(rest);
      case 'cordon': case 'drain': case 'uncordon': {
        const { sel, ix } = target(); if (!ix.length) return `error: no nodes match "${sel || '(nothing)'}"`;
        if (verb === 'uncordon') env.act('uncordon', `Uncordon ${env.descSel(s, sel, ix)}`, () => { for (const i of ix) if (!s.nodes[i].quar) s.nodes[i].cord = false; env.log(s, 'you', 'info', `kubectl uncordon ${sel}`); });
        else if (verb === 'cordon') env.act('cordon:' + sel, `Cordon ${env.descSel(s, sel, ix)}`, () => { for (const i of ix) s.nodes[i].cord = true; env.log(s, 'you', 'info', `kubectl cordon ${sel}`); });
        else env.act('drain:' + sel, `Drain ${env.descSel(s, sel, ix)}`, () => { for (const i of ix) env.drain(i); });
        return ix.length > 6 ? `${ix.length} nodes ${verb === 'uncordon' ? 'uncordoned' : verb === 'cordon' ? 'cordoned' : 'cordoned and drained'} (${sel})` : ix.map(i => `node/${s.nodes[i].id} ${verb === 'uncordon' ? 'uncordoned' : verb === 'cordon' ? 'cordoned' : 'drained'}`).join('\n');
      }
      case 'scale': { const r = (a.find(x => x.startsWith('--replicas=')) || '').split('=')[1]; if (!r) return 'error: --replicas=N is required'; const n = Math.max(s.K, Math.min(16 * s.K, +r)); const up = n > s.target; env.act(up ? 'up' : 'down', `Scale to ${num(n)}`, () => { s.target = n; env.log(s, 'you', 'info', `kubectl scale deploy/fraud-score --replicas=${n}`); }); return `deployment.apps/fraud-score scaled to ${num(n)}${n !== +r ? ` (limit ${num(16 * s.K)})` : ''}`; }
      case 'rollout':
        if (kind === 'restart') { env.act('restart', 'Rolling restart', () => { env.rolling(s, {}); env.log(s, 'you', 'info', 'kubectl rollout restart deploy/fraud-score'); }); return 'deployment.apps/fraud-score restarted'; }
        if (kind === 'undo') { env.click('rollback'); return 'deployment.apps/fraud-score rolled back'; }
        if (kind === 'status') return `Waiting for deployment "fraud-score" rollout to finish: ${num(s.pods.filter(p => !p.nx && p.st === 'ok').length)} of ${num(s.target)} updated replicas are available...`;
        return 'usage: kubectl rollout restart|undo|status deploy/fraud-score';
      case 'set': { const e = a.find(x => /^MAX_BATCH_SIZE=\d+$/.test(x)); if (!e) return 'usage: kubectl set env deploy/fraud-score MAX_BATCH_SIZE=16'; const b = +e.split('=')[1]; if (![8, 16, 32, 64].includes(b)) return 'error: MAX_BATCH_SIZE must be 8, 16, 32 or 64'; env.click('batch', b); return `deployment.apps/fraud-score env updated (MAX_BATCH_SIZE=${b}); rolling update started`; }
      case 'exec': {
        const id = w.slice(2).find(x => !x.startsWith('-')), p = findPod(id); if (!p) return `Error from server (NotFound): pods "${id}" not found`;
        if (p.st !== 'ok' && p.st !== 'start') return `error: unable to upgrade connection: container not running (${podSt(p)})`;
        const dd = w.indexOf('--'), cmd = dd >= 0 ? w.slice(dd + 1) : ['bash'];
        if (/^(bash|sh)$/.test(cmd[0]) && cmd.length === 1) { ctx = { kind: 'pod', id }; return `(inside ${id} on ${s.nodes[p.node].id}; type exit to leave)`; }
        const save = ctx; ctx = { kind: 'pod', id }; const r = podShell(cmd, cmd.join(' ')); ctx = save; return r;
      }
      case 'debug': return 'use: ssh <node> (the bastion has node access)';
    }
    return 'kubectl: try get pods|nodes|events|deploy, describe node|pod, logs, top, cordon, uncordon, drain, scale, rollout, set env, exec';
  }
  function bastion(w, line) {
    const s = S(), c = w[0];
    switch (c) {
      case 'help': return HELP;
      case 'kubectl': case 'k': {
        if (w[1] === 'config') {
          const has = !!(env.kube && env.kube());
          if (w[2] === 'use-context') { if (w[3] === 'sim' || w[3] === 'simulator') { kctx = 'sim'; return 'Switched to context "sim" (the simulated cluster: incidents, grading, exec and ssh).'; } if (w[3] === 'kwok-fleet' || w[3] === 'kwok') { if (!has) return 'error: no context "kwok-fleet": start the Docker stack (see the README) to get a real Kubernetes API with KWOK'; kctx = 'kwok-fleet'; return 'Switched to context "kwok-fleet": a real Kubernetes API server (KWOK fakes the kubelets), mirrored from the simulator. Commands run real kubectl. exec and ssh stay simulated: KWOK pods have no containers.'; } return `error: no context exists with the name: "${w[3] || ''}"`; }
          if (w[2] === 'current-context') return kctx;
          if (w[2] === 'get-contexts') return `CURRENT   NAME         SERVER
${kctx === 'sim' ? '*' : ' '}         sim          (simulator, in this page)
${has ? (kctx === 'kwok-fleet' ? '*' : ' ') + '         kwok-fleet   http://kwok:8080 (Docker stack)' : '          kwok-fleet   (not running: start the Docker stack)'}`;
          return 'usage: kubectl config get-contexts | current-context | use-context sim|kwok-fleet';
        }
        if (kctx === 'kwok-fleet' && env.kube && env.kube() && !/^(exec|debug|attach|cp|port-forward)$/.test(w[1] || '')) return env.kube()(w.slice(1));
        return kubectl(['kubectl', ...w.slice(1)]);
      }
      case 'ssh': { const id = (w[1] || '').replace(/^.*@/, ''), i = findNode(id); if (i < 0) return `ssh: Could not resolve hostname ${id || '(none)'}`; if (s.nodes[i].prov) return `ssh: connect to host ${id} port 22: Connection refused (provisioning)`;
        const rest = w.slice(2).filter((x, k) => !(k === 0 && x === '--')); if (rest.length) { const save = ctx; ctx = { kind: 'node', id }; const r = nodeShell(rest); ctx = save; return r; }
        ctx = { kind: 'node', id }; return `Welcome to Ubuntu 22.04.4 LTS (${id}, ${s.nodes[i].zone}, rack ${s.nodes[i].rack})`; }
      case 'quarantine': { const sel = w[1] === '-l' ? w[2] : w[1], ix = env.selNodes(s, sel); if (!ix.length) return 'usage: quarantine <node> | quarantine -l rack=c05'; env.quarantine(sel, ix); return `${ix.length} node${ix.length > 1 ? 's' : ''} quarantined: cordoned, egress denied, disks snapshotted, model caches wiped`; }
      case 'echo': if (line.includes('socat')) { const t = env.tool('hastat'); return t || 'no stats'; } return w.slice(1).join(' ');
      case 'socat': return env.tool('hastat');
      case 'trace-requests': return env.tool('trace');
      case 'feature-stats': return env.tool('feat');
      case 'model-scores': return env.tool('scores');
      case 'crash-dumps': return env.tool('crash');
      case 'gateway-stats': return env.tool('gw');
      case 'findings': return env.tool('findings') || env.tool('sec');
      case 'alert-rules': return env.tool('rules');
      case 'lessons': return env.tool('lessons');
      case 'redis-cli': return s.brown ? '# Memory\nused_memory_human:63.81G\nmaxmemory_human:64.00G\nevicted_keys:48211933\nmaxmemory_policy:allkeys-lru' : '# Memory\nused_memory_human:41.20G\nmaxmemory_human:64.00G\nevicted_keys:0';
      case 'docker': return env.docker ? env.docker(w) : 'docker: this page is not served by the Docker stack (see "Run it locally with Docker" in the README)';
      case 'date': return `Sat Dec 26 ${env.clock(s.t)}:00 UTC 2026`;
      case 'whoami': return 'oncall';
      case 'hostname': return 'bastion';
      case 'history': return hist.slice(-30).map((h, i) => `${String(i + 1).padStart(5)}  ${h}`).join('\n');
      case 'ls': return 'runbooks/  scripts/';
    }
    return `${c}: command not found. Type help.`;
  }
  const HELP = `kubectl get pods [-o wide] [-l rack=b03] [--field-selector spec.nodeName=gpu-b03-07,status.phase=Pending]
kubectl get nodes [-l batch=B7] [--show-labels] [-o wide]      kubectl get events | deploy
kubectl describe node|pod <name>      kubectl logs <pod> [--tail N]      kubectl top pods|nodes [-l …]
kubectl cordon|uncordon|drain <node> | -l rack=b03 | -l batch=B7 | -l zone=c
kubectl scale deploy/fraud-score --replicas=N      kubectl rollout restart|undo|status deploy/fraud-score
kubectl set env deploy/fraud-score MAX_BATCH_SIZE=16
kubectl exec -it <pod> -- bash        (ps, nvidia-smi, curl -s localhost:8080/metrics, cat /etc/fraud-score/serving.yaml, env, ss)
ssh <node> [-- cmd]                   (nvidia-smi -q, dmesg, ipmitool sdr type fan, ps aux, ss -tnp, journalctl -u kubelet)
quarantine <node> | -l rack=c05       echo "show stat" | socat stdio /run/haproxy.sock
trace-requests · feature-stats · model-scores · crash-dumps · gateway-stats · findings · alert-rules · lessons · redis-cli info memory
docker ps · docker exec <container> <cmd>   (only when the page is served by the Docker stack)
kubectl config use-context kwok-fleet | sim   (kwok-fleet: real kubectl against the KWOK cluster in the Docker stack)
Pipes: | grep [-i -v -c] PATTERN | head [-n N] | tail [-n N] | wc -l | sort [-r] | uniq -c | awk '{print $N}'
Keys: ↑ ↓ history · Tab completes commands, pods and nodes · Ctrl+L clears · exit leaves a pod or node shell`;

  async function run(line) {
    print(prompt() + line, 'tc');
    if (!line.trim()) return;
    hist.push(line); hi = hist.length;
    if (line.trim() === 'clear') { out.replaceChildren(); return; }
    if (line.trim() === 'exit' || line.trim() === 'logout') { if (ctx) { print(`logout (${ctx.id})`); ctx = null; } else print('(the bastion stays open)'); pr.textContent = prompt(); return; }
    const parts = split(line), first = words(parts[0]);
    let r;
    try { r = ctx ? (ctx.kind === 'pod' ? podShell(first, parts[0]) : nodeShell(first)) : bastion(first, parts[0]); if (r && r.then) r = await r; }
    catch (e) { r = 'error: ' + e.message; }
    for (const f of parts.slice(1)) r = filter(String(r ?? ''), words(f));
    if (r != null && r !== '') { const L = String(r).split('\n'); print(L.length > 400 ? L.slice(0, 400).join('\n') + `\n… ${L.length - 400} more lines (add | grep or | head)` : String(r)); }
    pr.textContent = prompt();
    const s = S(); if (s.scen && !s.pm && env.look) env.look(line);
  }
  function complete() {
    const v = inp.value, w = v.split(/\s+/), last = w[w.length - 1], s = S();
    const pool = w.length === 1 ? (ctx ? (ctx.kind === 'pod' ? ['ps', 'nvidia-smi', 'curl', 'cat', 'tail', 'env', 'ss', 'df', 'free', 'exit'] : ['nvidia-smi', 'dmesg', 'ipmitool', 'ps', 'ss', 'journalctl', 'crictl', 'exit']) : ['kubectl', 'ssh', 'quarantine', 'help', 'clear', 'history', 'trace-requests', 'feature-stats', 'model-scores', 'crash-dumps', 'gateway-stats', 'findings', 'alert-rules', 'lessons', 'redis-cli', 'docker', 'echo'])
      : w[0] === 'kubectl' && w.length === 2 ? ['get', 'describe', 'logs', 'top', 'cordon', 'uncordon', 'drain', 'scale', 'rollout', 'set', 'exec']
      : w[0] === 'kubectl' && w.length === 3 && /get|describe|top/.test(w[1]) ? ['pods', 'nodes', 'events', 'deploy', 'node', 'pod']
      : [...s.pods.map(p => p.id), ...s.nodes.map(n => n.id), ...new Set(s.nodes.map(n => 'rack=' + n.rack)), ...new Set(s.nodes.map(n => 'batch=' + n.batch))];
    const m = pool.filter(x => x.startsWith(last));
    if (m.length === 1) { w[w.length - 1] = m[0]; inp.value = w.join(' ') + ' '; }
    else if (m.length > 1) { let k = last.length; while (m.every(x => x[k] && x[k] === m[0][k])) k++; w[w.length - 1] = m[0].slice(0, k); inp.value = w.join(' '); print(prompt() + v, 'tc'); print(m.slice(0, 60).join('  ') + (m.length > 60 ? `  … ${m.length - 60} more` : '')); }
  }
  function mount(el, e) {
    env = e;
    el.innerHTML = '<div class="term" role="log" aria-live="polite"></div><div class="trow"><span class="tp"></span><input id="tin" aria-label="Terminal input" autocomplete="off" autocapitalize="off" spellcheck="false"></div>';
    out = el.querySelector('.term'); inp = el.querySelector('#tin'); pr = el.querySelector('.tp'); pr.textContent = prompt();
    print('Bastion shell for the fraud-score cluster. Type help for commands; Tab completes pod and node names.');
    el.addEventListener('click', ev => { if (!getSelection().toString()) inp.focus(); });
    inp.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') { const v = inp.value; inp.value = ''; run(v); }
      else if (ev.key === 'ArrowUp') { if (hi > 0) inp.value = hist[--hi]; ev.preventDefault(); }
      else if (ev.key === 'ArrowDown') { inp.value = hi < hist.length - 1 ? hist[++hi] : (hi = hist.length, ''); ev.preventDefault(); }
      else if (ev.key === 'Tab') { ev.preventDefault(); complete(); }
      else if (ev.key === 'l' && ev.ctrlKey) { ev.preventDefault(); out.replaceChildren(); }
      else if (ev.key === 'c' && ev.ctrlKey && !getSelection().toString()) { print(prompt() + inp.value + '^C', 'tc'); inp.value = ''; }
    });
  }
  // run as if typed at the bastion in the simulator context (the inspector's buttons use this)
  async function exec(line) { const c = ctx, k = kctx; ctx = null; kctx = 'sim'; try { await run(line); } finally { ctx = c; kctx = k; pr.textContent = prompt(); } }
  // run as if typed at the bastion and return the output instead of printing it (the fleet prompt uses this)
  async function capture(line) {
    const c = ctx, k = kctx; ctx = null; kctx = 'sim';
    try { const parts = split(line), first = words(parts[0]); let r = bastion(first, parts[0]); if (r && r.then) r = await r;
      for (const f of parts.slice(1)) r = filter(String(r ?? ''), words(f)); const s = S(); if (s.scen && !s.pm && env.look) env.look(line); return String(r ?? ''); }
    catch (e) { return 'error: ' + e.message; } finally { ctx = c; kctx = k; }
  }
  window.Term = { mount, run: l => run(l), exec, capture, get ctx() { return ctx; }, get kctx() { return kctx; } };
})();
