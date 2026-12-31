// One small Node program (no dependencies) for the mock stack's three roles, chosen by ROLE:
//   score    a mock fraud-score model server: /healthz (CPU only), /v1/score, /metrics, /admin/*
//   loadgen  sends scoring requests to HAProxy at an adjustable rate and counts the answers
//   control  the page's API: HAProxy stats and runtime API, the live agent loop, fault injection,
//            docker ps / docker exec for the page's terminal (only this stack's containers)
'use strict';
const http = require('http'), net = require('net'), fs = require('fs');
const ROLE = process.env.ROLE || 'score', NAME = process.env.NAME || require('os').hostname();
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const readBody = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); }); req.on('end', () => { try { r(b ? JSON.parse(b) : {}); } catch { r({}); } }); });
const get = (host, port, path, opt = {}) => new Promise((res, rej) => {
  const rq = http.request({ host, port, path, method: opt.method || 'GET', headers: opt.headers || {}, timeout: opt.timeout || 1500 }, r => { let b = ''; r.on('data', c => b += c); r.on('end', () => res({ status: r.statusCode, body: b, headers: r.headers })); });
  rq.on('timeout', () => rq.destroy(new Error('timeout'))); rq.on('error', rej); if (opt.body) rq.write(opt.body); rq.end();
});

/* ---------------- score: mock model server ---------------- */
if (ROLE === 'score') {
  const st = { name: NAME, fault: null, started: Date.now(), req: { 200: 0, 500: 0 }, lat: [], batch: 16, mem: 22 + .35 * 16, inflight: 0 };
  const save = () => fs.writeFile('/tmp/state.json', JSON.stringify(st), () => {});
  setInterval(save, 1000);
  const pct = (a, q) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
  http.createServer(async (req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/healthz') return st.fault === 'crash' ? json(res, 503, { status: 'down' }) : json(res, 200, { status: 'ok', model: 'v41', uptime_s: Math.round((Date.now() - st.started) / 1000) });
    if (url === '/v1/score') {
      st.inflight++;
      const slow = st.fault === 'throttle' ? 1.25 : st.fault === 'miner' ? 1.8 : 1, base = (35 + 2.2 * st.batch) * slow, q = Math.max(0, st.inflight - 3) * 12 * slow;
      const ms = Math.round(base + q + Math.random() * 15 + (st.fault === 'miner' ? 120 : st.fault === 'throttle' ? 80 : 0));
      setTimeout(() => {
        st.inflight--;
        const fail = st.fault === 'xid';
        st.req[fail ? 500 : 200]++; st.lat.push(ms); if (st.lat.length > 500) st.lat.shift();
        res.setHeader('x-server', NAME);
        if (fail) return json(res, 500, { error: 'CUDA error: unspecified launch failure', server: NAME });
        json(res, 200, { score: +(Math.random() * .1).toFixed(3), model: 'v41', server: NAME, latency_ms: ms });
        if (st.fault === 'oom' && Math.random() < .02) { console.error(`${NAME}: torch.OutOfMemoryError: CUDA out of memory`); process.exit(137); }
      }, Math.min(ms, 2500));
      return;
    }
    if (url === '/metrics') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`fraud_score_requests_total{code="200"} ${st.req[200]}\nfraud_score_requests_total{code="500"} ${st.req[500]}\nfraud_score_latency_ms{quantile="0.99"} ${pct(st.lat, .99)}\nfraud_score_gpu_memory_bytes ${Math.round(st.mem * 2 ** 30)}\n`); }
    if (url === '/admin/state') return json(res, 200, { ...st, lat: undefined, p99: pct(st.lat, .99), p50: pct(st.lat, .5) });
    if (url === '/admin/fault' && req.method === 'POST') {
      const b = await readBody(req), f = ['xid', 'throttle', 'miner', 'oom', 'crash'].includes(b.fault) ? b.fault : null;
      st.fault = f; save(); console.log(`${NAME}: fault ${f || 'cleared'}`);
      if (f === 'crash') setTimeout(() => process.exit(1), 300);
      return json(res, 200, { ok: true, fault: f });
    }
    json(res, 404, { error: 'not found' });
  }).listen(8080, () => console.log(`${NAME} serving on :8080`));
}

/* ---------------- loadgen ---------------- */
if (ROLE === 'loadgen') {
  let rate = +(process.env.RATE || 60); const win = [];
  const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
  const fire = () => {
    const t0 = Date.now(), rq = http.request({ host: 'haproxy', port: 8080, path: '/v1/score', method: 'POST', agent, headers: { 'content-type': 'application/json' }, timeout: 3000 }, r => {
      r.resume(); r.on('end', () => win.push({ t: Date.now(), code: r.statusCode, ms: Date.now() - t0, srv: r.headers['x-server'] || '-' }));
    });
    rq.on('timeout', () => rq.destroy()); rq.on('error', () => win.push({ t: Date.now(), code: 0, ms: Date.now() - t0, srv: '-' })); rq.end('{"amount_usd":42.1,"merchant_category":"5411"}');
  };
  let acc = 0; setInterval(() => { acc += rate / 20; while (acc >= 1) { fire(); acc--; } const cut = Date.now() - 10000; while (win.length && win[0].t < cut) win.shift(); }, 50);
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/rate') { const r = +u.searchParams.get('r'); if (r >= 0 && r <= 2000) rate = r; return json(res, 200, { rate }); }
    if (u.pathname === '/stats') {
      const by = {}, codes = {}; let ms = [];
      for (const w of win) { codes[w.code] = (codes[w.code] || 0) + 1; const s = by[w.srv] = by[w.srv] || { n: 0, e: 0, ms: [] }; s.n++; if (w.code !== 200) s.e++; s.ms.push(w.ms); ms.push(w.ms); }
      const p = (a, q) => { a = a.slice().sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0; };
      return json(res, 200, { rate, rps: +(win.length / 10).toFixed(1), codes, p50: p(ms, .5), p99: p(ms, .99), err: win.length ? +(win.filter(w => w.code !== 200).length / win.length).toFixed(4) : 0,
        servers: Object.fromEntries(Object.entries(by).map(([k, s]) => [k, { rps: +(s.n / 10).toFixed(1), err: +(s.e / s.n).toFixed(3), p99: p(s.ms, .99) }])) });
    }
    json(res, 404, {});
  }).listen(7100, () => console.log(`loadgen at ${rate} req/s → haproxy:8080`));
}

/* ---------------- control: the page's API ---------------- */
if (ROLE === 'control') {
  const kube = require('./kube.js');
  const SERVERS = (process.env.SERVERS || 'score-1,score-2,score-3,score-4,score-5,score-6').split(',');
  const PROJECT = process.env.COMPOSE_PROJECT || 'mlops-sre-playground', SOCK = '/var/run/docker.sock';
  const ALLOWED = new Set([...SERVERS, 'haproxy', 'loadgen', 'web', 'control']);
  // HAProxy runtime API over TCP (stats socket ipv4@0.0.0.0:9999 level admin)
  const rt = cmd => new Promise((res, rej) => { const s = net.connect(9999, 'haproxy'); let b = ''; s.setTimeout(2000, () => s.destroy(new Error('timeout'))); s.on('data', d => b += d); s.on('end', () => res(b)); s.on('error', rej); s.write(cmd + '\n'); });
  const stat = async () => {
    const csv = (await rt('show stat')).split('\n'), head = csv[0].replace(/^# /, '').split(',');
    return csv.slice(1).filter(Boolean).map(l => Object.fromEntries(l.split(',').map((v, i) => [head[i], v]))).filter(r => r.pxname === 'fraud_score' && r.svname !== 'BACKEND' && r.svname !== 'FRONTEND');
  };
  // live HAProxy agent loop: deep-probe every server, MAINT the ones failing 3 probes, restore after 2 good ones
  const agent = { mode: process.env.AGENT_MODE || 'advise', fail: {}, ok: {}, props: [], trace: [], recent: {} };
  const tr = m => { agent.trace.push({ t: new Date().toISOString().slice(11, 19), m }); if (agent.trace.length > 40) agent.trace.shift(); };
  async function loop() {
    let S = []; try { S = await stat(); } catch { return; }
    for (const name of SERVERS) {
      let good = false;
      try { const r = await get(name, 8080, '/v1/score', { method: 'POST', headers: { 'x-probe': '1', 'content-type': 'application/json' }, body: '{"probe":true}', timeout: 800 }); good = r.status === 200; } catch { good = false; }
      agent.fail[name] = good ? 0 : (agent.fail[name] || 0) + 1; agent.ok[name] = good ? (agent.ok[name] || 0) + 1 : 0;
      const row = S.find(x => x.svname === name), maint = row && /MAINT/.test(row.status);
      const out = SERVERS.filter(n => { const r = S.find(x => x.svname === n); return r && /MAINT|DOWN/.test(r.status); }).length;
      let p = null;
      if (agent.fail[name] >= 3 && !maint && out < Math.floor(SERVERS.length / 2)) p = { key: 'maint:' + name, op: 'maint', server: name, why: `deep probe failed ${agent.fail[name]}× in a row (/v1/score)` };
      if (agent.ok[name] >= 2 && maint && agent.props.every(x => x.key !== 'maint:' + name)) p = { key: 'ready:' + name, op: 'ready', server: name, why: 'deep probe passes again' };
      if (!p || Date.now() - (agent.recent[p.key] || 0) < 10000) continue;
      if (agent.mode === 'auto') { agent.recent[p.key] = Date.now(); await action(p); tr(`act: ${p.op} ${name} (${p.why})`); }
      else if (agent.mode === 'advise' && !agent.props.some(x => x.key === p.key)) { agent.props.push(p); tr(`propose: ${p.op} ${name} (${p.why})`); }
    }
    agent.props = agent.props.filter(p => { const r = S.find(x => x.svname === p.server); return r && (p.op === 'maint' ? !/MAINT/.test(r.status) : /MAINT/.test(r.status)); });
  }
  setInterval(() => { if (agent.mode !== 'off') loop().catch(() => {}); }, 2000);
  async function action(a) {
    const s = a.server;
    if (a.op !== 'rate' && a.op !== 'agent' && !SERVERS.includes(s)) throw new Error('unknown server');
    switch (a.op) {
      case 'maint': return rt(`set server fraud_score/${s} state maint`);
      case 'ready': return rt(`set server fraud_score/${s} state ready`);
      case 'drain': return rt(`set server fraud_score/${s} state drain`);
      case 'weight': return rt(`set server fraud_score/${s} weight ${Math.max(0, Math.min(256, +a.value || 0))}`);
      case 'fault': return (await get(s, 8080, '/admin/fault', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fault: a.value || null }) })).body;
      case 'rate': return (await get('loadgen', 7100, '/rate?r=' + Math.max(0, Math.min(2000, +a.value || 0)))).body;
      case 'agent': if (['off', 'advise', 'auto'].includes(a.value)) { agent.mode = a.value; tr('mode → ' + a.value); } return agent.mode;
    }
    throw new Error('unknown op');
  }
  // Docker Engine API over the socket, limited to this stack's containers
  const dk = (method, path, body) => new Promise((res, rej) => {
    const rq = http.request({ socketPath: SOCK, method, path, headers: { 'content-type': 'application/json' }, timeout: 8000 }, r => { const ch = []; r.on('data', c => ch.push(c)); r.on('end', () => res({ status: r.statusCode, buf: Buffer.concat(ch) })); });
    rq.on('timeout', () => rq.destroy(new Error('docker timeout'))); rq.on('error', rej); if (body) rq.write(JSON.stringify(body)); rq.end();
  });
  const demux = b => { let o = '', i = 0; while (i + 8 <= b.length) { const n = b.readUInt32BE(i + 4); o += b.slice(i + 8, i + 8 + n).toString(); i += 8 + n; } return o || b.toString(); };
  async function dockerPs() {
    const r = await dk('GET', '/containers/json?all=1&filters=' + encodeURIComponent(JSON.stringify({ label: ['com.docker.compose.project=' + PROJECT] })));
    const L = JSON.parse(r.buf.toString() || '[]');
    return 'NAMES        IMAGE                         STATUS\n' + L.map(c => `${c.Names[0].slice(1).padEnd(13)}${c.Image.slice(0, 29).padEnd(30)}${c.Status}`).sort().join('\n');
  }
  async function dockerExec(name, cmd) {
    if (!ALLOWED.has(name)) return `error: ${name} is not a container in this stack (${[...ALLOWED].join(', ')})`;
    if (!cmd || cmd.length > 300) return 'error: give a command of at most 300 characters';
    const c = await dk('POST', `/containers/${name}/exec`, { AttachStdout: true, AttachStderr: true, Cmd: ['sh', '-c', cmd] });
    if (c.status >= 300) return `error: ${c.buf.toString()}`;
    const id = JSON.parse(c.buf.toString()).Id, r = await dk('POST', `/exec/${id}/start`, { Detach: false, Tty: false });
    return demux(r.buf).replace(/\s+$/, '');
  }
  http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    try {
      if (u.pathname === '/api/health') return json(res, 200, { ok: true, stack: 'mlops-sre-playground mock stack', servers: SERVERS, kwok: await kube.ping() });
      if (u.pathname === '/api/kube/state') return json(res, 200, await kube.state());
      if (u.pathname === '/api/kube/sync' && req.method === 'POST') { const a = await readBody(req); if (!Array.isArray(a.nodes) || a.nodes.length > 20000) return json(res, 400, { error: 'nodes: an array of at most 20,000' }); return json(res, 200, await kube.sync({ nodes: a.nodes, replicas: Math.max(0, Math.min(20000, +a.replicas || 0)) })); }
      if (u.pathname === '/api/kube/reset' && req.method === 'POST') return json(res, 200, await kube.reset());
      if (u.pathname === '/api/kubectl' && req.method === 'POST') { const a = await readBody(req); return json(res, 200, { out: await kube.kubectl(a.args) }); }
      if (u.pathname === '/api/state') {
        const [S, L, H] = await Promise.all([stat().catch(() => []), get('loadgen', 7100, '/stats').then(r => JSON.parse(r.body)).catch(() => ({})),
          Promise.all(SERVERS.map(n => get(n, 8080, '/admin/state', { timeout: 600 }).then(r => JSON.parse(r.body)).catch(() => ({ name: n, down: true }))))]);
        return json(res, 200, { t: Date.now(), load: L, agent: { mode: agent.mode, props: agent.props, trace: agent.trace.slice(-12) },
          servers: SERVERS.map((n, i) => { const r = S.find(x => x.svname === n) || {}, h = H[i] || {}, l = (L.servers || {})[n] || {};
            return { name: n, status: r.status || 'unknown', weight: r.weight != null ? +r.weight : null, check: r.check_status || '', chkdur: r.check_duration || '', hrsp5xx: +(r.hrsp_5xx || 0), fault: h.fault || null, down: !!h.down, rate: l.rps || 0, err: l.err || 0, p99: l.p99 || h.p99 || 0 }; }) });
      }
      if (u.pathname === '/api/action' && req.method === 'POST') { const a = await readBody(req); if (a.op === 'approve') { const p = agent.props.find(x => x.key === a.key); if (!p) return json(res, 404, { error: 'no such proposal' }); agent.props = agent.props.filter(x => x !== p); agent.recent[p.key] = Date.now(); await action(p); tr(`approved: ${p.op} ${p.server}`); return json(res, 200, { ok: true }); } const r = await action(a); return json(res, 200, { ok: true, result: String(r).trim() }); }
      if (u.pathname === '/api/docker' && req.method === 'POST') { const a = await readBody(req); if (!fs.existsSync(SOCK)) return json(res, 200, { out: 'docker: off. The terminal can run docker ps / docker exec only if you start the stack with docker/compose.docker-exec.yml (it mounts the Docker socket).' }); return json(res, 200, { out: a.cmd === 'ps' ? await dockerPs() : await dockerExec(a.container, a.exec) }); }
      if (u.pathname === '/api/haproxy' && req.method === 'POST') { const a = await readBody(req); const cmd = typeof a.cmd === 'string' ? a.cmd.trim() : ''; if (!/^(show (stat|servers state|info|backend|errors)|help)(?: [a-zA-Z0-9_./-]+)*$/.test(cmd)) return json(res, 400, { error: 'read-only runtime API commands only: show stat, show servers state, show info' }); return json(res, 200, { out: await rt(cmd) }); }
      json(res, 404, { error: 'not found' });
    } catch (e) { json(res, 502, { error: e.message }); }
  }).listen(7000, () => console.log('control API on :7000'));
}
