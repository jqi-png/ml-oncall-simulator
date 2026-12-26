// The KWOK fleet: a real Kubernetes API server (KWOK fakes the kubelets) with the simulator's
// 1,024 GPU nodes and the fraud-score Deployment. The control service seeds it, serves a compact
// view of it to the page, mirrors the simulator's node state into it, and runs kubectl for the
// page's terminal.
'use strict';
const http = require('http'), { execFile } = require('child_process');
const KUBE = new URL(process.env.KUBE || 'http://kwok:8080'), NS = 'fraud';

function req(method, path, body, type = 'application/json') {
  return new Promise((res, rej) => {
    const data = body == null ? null : JSON.stringify(body);
    const r = http.request({ host: KUBE.hostname, port: KUBE.port || 80, path, method, timeout: 15000, headers: { accept: 'application/json', ...(data ? { 'content-type': type, 'content-length': Buffer.byteLength(data) } : {}) } }, rs => {
      const ch = []; rs.on('data', c => ch.push(c)); rs.on('end', () => { const t = Buffer.concat(ch).toString(); let j = null; try { j = JSON.parse(t); } catch { } res({ status: rs.statusCode, body: j, text: t }); });
    });
    r.on('timeout', () => r.destroy(new Error('kube timeout'))); r.on('error', rej); if (data) r.write(data); r.end();
  });
}
const merge = (path, body) => req('PATCH', path, body, 'application/merge-patch+json');
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; try { await fn(x); } catch { } } })); }

/* the simulator's fleet, generated the same way as mkNodes() in index.html */
const ZONES = ['a', 'b', 'c', 'd'], p2 = n => String(n).padStart(2, '0');
function fleet() {
  const N = []; let h = 2463534242; const rnd32 = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return h >>> 0; };
  for (const rs of [[1, 6], [7, 8]]) for (let r = rs[0]; r <= rs[1]; r++) for (const z of ZONES) for (let k = 1; k <= 32; k++) {
    const hh = rnd32() >>> 8; N.push({ id: `gpu-${z}${p2(r)}-${p2(k)}`, zone: 'us-east-1' + z, rack: z + p2(r), batch: 'B' + (1 + hh % 12), role: r <= 6 ? 'serving' : 'spare' });
  }
  return N;
}
function nodeObj(n) {
  return {
    apiVersion: 'v1', kind: 'Node',
    metadata: { name: n.id, annotations: { 'kwok.x-k8s.io/node': 'fake', 'node.alpha.kubernetes.io/ttl': '0' },
      labels: { 'type': 'kwok', 'sim.managed': 'true', 'kubernetes.io/hostname': n.id, 'kubernetes.io/role': 'gpu', 'topology.kubernetes.io/zone': n.zone, zone: n.zone, rack: n.rack, batch: n.batch, 'sim.role': n.role || 'serving', 'nvidia.com/gpu.product': 'A100-SXM4-40GB' } },
    spec: {},
    status: { allocatable: { cpu: '96', memory: '1056Gi', pods: '110', 'nvidia.com/gpu': '2' }, capacity: { cpu: '96', memory: '1056Gi', pods: '110', 'nvidia.com/gpu': '2' }, nodeInfo: { kubeletVersion: 'fake', architecture: 'amd64', operatingSystem: 'linux' }, phase: 'Running' },
  };
}
const deploy = replicas => ({
  apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'fraud-score', namespace: NS, labels: { app: 'fraud-score' } },
  spec: { replicas, selector: { matchLabels: { app: 'fraud-score' } }, strategy: { type: 'RollingUpdate', rollingUpdate: { maxSurge: '10%', maxUnavailable: '5%' } },
    template: { metadata: { labels: { app: 'fraud-score', version: 'v41' } },
      spec: { nodeSelector: { type: 'kwok' }, tolerations: [{ key: 'kwok.x-k8s.io/node', operator: 'Exists', effect: 'NoSchedule' }],
        affinity: { nodeAffinity: { preferredDuringSchedulingIgnoredDuringExecution: [{ weight: 100, preference: { matchExpressions: [{ key: 'sim.role', operator: 'In', values: ['serving'] }] } }] } },
        containers: [{ name: 'model-server', image: 'registry.internal/fraud-score:v41', env: [{ name: 'MAX_BATCH_SIZE', value: '16' }],
          resources: { requests: { cpu: '1', memory: '8Gi', 'nvidia.com/gpu': '1' }, limits: { 'nvidia.com/gpu': '1' } } }] } } },
});

const K = { up: false, seeded: false, seeding: '', cache: null, at: 0, syncing: false, last: '' };
async function ping() { try { const r = await req('GET', '/api/v1/namespaces/default'); K.up = r.status === 200; } catch { K.up = false; } return K.up; }
async function seed() {
  if (!(await ping())) return false;
  const have = await req('GET', '/api/v1/nodes?labelSelector=sim.managed%3Dtrue&limit=1');
  if (have.body && have.body.items && have.body.items.length) { K.seeded = true; return true; }
  K.seeding = 'nodes';
  await req('POST', '/api/v1/namespaces', { apiVersion: 'v1', kind: 'Namespace', metadata: { name: NS } });
  const F = fleet(); let done = 0;
  await pool(F, 24, async n => { await req('POST', '/api/v1/nodes', nodeObj(n)); K.seeding = `nodes ${++done}/${F.length}`; });
  K.seeding = 'deployment';
  await req('POST', `/apis/apps/v1/namespaces/${NS}/deployments`, deploy(1536));
  K.seeding = ''; K.seeded = true; console.log(`kwok: seeded ${F.length} nodes and deploy/fraud-score (1,536 replicas)`);
  return true;
}
// keep trying: KWOK takes a few seconds to start
(async function boot() { try { if (await seed()) return; } catch (e) { } setTimeout(boot, 3000); })();

async function refresh() {
  if (Date.now() - K.at < 1500 && K.cache) return K.cache;
  const [N, P, D] = await Promise.all([req('GET', '/api/v1/nodes'), req('GET', `/api/v1/namespaces/${NS}/pods`), req('GET', `/apis/apps/v1/namespaces/${NS}/deployments/fraud-score`)]);
  const ready = o => ((o.status || {}).conditions || []).some(c => c.type === 'Ready' && c.status === 'True');
  const nodes = ((N.body || {}).items || []).map(n => { const l = n.metadata.labels || {}; return [n.metadata.name, l.zone || '', l.rack || '', l.batch || '', n.spec.unschedulable ? 1 : 0, l['sim.fault'] || '', ready(n) ? 1 : 0, l['sim.quarantine'] ? 1 : 0]; });
  const pods = ((P.body || {}).items || []).map(p => [p.metadata.name, p.spec.nodeName || '', p.metadata.deletionTimestamp ? 'Terminating' : (p.status || {}).phase || 'Pending', ready(p) ? 1 : 0]);
  const d = D.body || {};
  K.cache = { up: true, seeding: K.seeding, nodes, pods, deploy: { replicas: (d.spec || {}).replicas || 0, ready: (d.status || {}).readyReplicas || 0, updated: (d.status || {}).updatedReplicas || 0 }, last: K.last };
  K.at = Date.now(); return K.cache;
}
async function state() { if (!K.up && !(await ping())) return { up: false }; try { return await refresh(); } catch (e) { K.up = false; return { up: false, error: e.message }; } }

async function evict(node) {
  const P = await req('GET', `/api/v1/namespaces/${NS}/pods?fieldSelector=spec.nodeName%3D${encodeURIComponent(node)}`);
  for (const p of (P.body || {}).items || []) await req('POST', `/api/v1/namespaces/${NS}/pods/${p.metadata.name}/eviction`, { apiVersion: 'policy/v1', kind: 'Eviction', metadata: { name: p.metadata.name, namespace: NS } });
}
// desired: { nodes: [[id, zone, rack, batch, cord, quar, fault]], replicas }
async function sync(desired) {
  if (K.syncing || !K.seeded) return { ok: false, busy: true, seeding: K.seeding };
  K.syncing = true; const t0 = Date.now(), did = { created: 0, deleted: 0, cordoned: 0, uncordoned: 0, faults: 0, scaled: false };
  try {
    const cur = await refresh(), have = new Map(cur.nodes.map(n => [n[0], n])), want = new Map(desired.nodes.map(n => [n[0], n]));
    const create = [], patch = [], del = [];
    for (const [id, w] of want) {
      const h = have.get(id);
      if (!h) { create.push(w); continue; }
      const cord = !!w[4], quar = !!w[5], fault = w[6] || '';
      if (cord !== !!h[4] || quar !== !!h[7] || fault !== h[5]) patch.push({ w, h, cord, quar, fault });
    }
    for (const [id] of have) if (!want.has(id)) del.push(id);
    await pool(create, 16, async w => { await req('POST', '/api/v1/nodes', nodeObj({ id: w[0], zone: w[1], rack: w[2], batch: w[3], role: 'serving' })); did.created++; });
    await pool(del, 16, async id => { await req('DELETE', '/api/v1/nodes/' + id); did.deleted++; });
    await pool(patch, 16, async ({ w, h, cord, quar, fault }) => {
      await merge('/api/v1/nodes/' + w[0], { metadata: { labels: { 'sim.fault': fault || null, 'sim.quarantine': quar ? 'true' : null } }, spec: { unschedulable: cord || null } });
      if (fault !== h[5]) did.faults++;
      if (cord && !h[4]) { did.cordoned++; await evict(w[0]); } else if (!cord && h[4]) did.uncordoned++;
    });
    if (desired.replicas && desired.replicas !== cur.deploy.replicas) { await merge(`/apis/apps/v1/namespaces/${NS}/deployments/fraud-score/scale`, { spec: { replicas: desired.replicas } }); did.scaled = desired.replicas; }
    K.at = 0;
    const parts = [did.cordoned && `drained ${did.cordoned}`, did.uncordoned && `uncordoned ${did.uncordoned}`, did.faults && `faults on ${did.faults}`, did.created && `created ${did.created}`, did.deleted && `deleted ${did.deleted}`, did.scaled && `scaled to ${did.scaled}`].filter(Boolean);
    if (parts.length) { K.last = `${new Date().toISOString().slice(11, 19)} ${parts.join(', ')} (${Date.now() - t0} ms)`; console.log('kwok sync:', K.last); }
    return { ok: true, did };
  } finally { K.syncing = false; }
}
async function reset() { const F = fleet(); return sync({ nodes: F.map(n => [n.id, n.zone, n.rack, n.batch, 0, 0, '']), replicas: 1536 }); }

// kubectl for the page's terminal: no shell, a fixed set of verbs, always against the KWOK cluster
const VERBS = new Set(['get', 'describe', 'cordon', 'uncordon', 'drain', 'scale', 'rollout', 'label', 'annotate', 'logs', 'top', 'events', 'version', 'cluster-info', 'api-resources', 'explain', 'delete', 'set', 'taint', 'wait']);
function kubectl(args) {
  return new Promise(res => {
    if (!Array.isArray(args) || !args.length || args.some(a => typeof a !== 'string' || a.length > 200)) return res('error: bad arguments');
    if (!VERBS.has(args[0])) return res(`kubectl ${args[0]}: not available from the page (try get, describe, cordon, uncordon, drain, scale, rollout, label, delete pod)`);
    if (args[0] === 'delete' && !/^(po|pod|pods)$|^pod\//.test(args[1] || '')) return res('kubectl delete: only pods can be deleted from the page');
    const ns = args.some(a => a === '-n' || a === '-A' || a.startsWith('--namespace') || a === '--all-namespaces') ? [] : ['-n', NS];
    const extra = args[0] === 'drain' && !args.includes('--ignore-daemonsets') ? ['--ignore-daemonsets', '--delete-emptydir-data', '--timeout=60s'] : [];
    execFile('kubectl', ['-s', KUBE.href.replace(/\/$/, ''), ...ns, ...args, ...extra], { timeout: 90000, maxBuffer: 16 << 20 }, (e, out, err) => { K.at = 0; res((out || '') + (err ? (out ? '\n' : '') + err : '') || (e ? e.message : '')); });
  });
}
module.exports = { state, sync, reset, kubectl, ping, K, fleet };
