/* Area XVI · ML deck: training snapshots (metadata only, stored as deltas).
 *
 * While risk-encoder-v4 trains, every stage of the loop is captured as a snapshot of its metadata:
 *   data     the loader cursor moved to a new shard (epoch, shard, offset, samples and tokens seen, dataset version)
 *   train    every N steps: loss, grad norm, effective LR, loss scale, optimizer moments, and per-tensor stats
 *            (weight norm, grad norm, update ratio, non-finite count, a fingerprint of the weights)
 *   eval     validation loss at each eval interval
 *   ckpt     a weight checkpoint was written: a reference (URI, shards, manifest digest), never the weights
 *   config   a hot-reloaded setting changed (LR, warmup, clip, precision, loader, NCCL timeout, checkpoint interval)
 *   event    status change, NaN, rank excluded, resume (step goes back), restart, finish
 *
 * Nothing stores the model. A snapshot is a flat map of paths → values. Every K-th snapshot is a keyframe with
 * the whole map; the others keep only the paths that changed since the previous snapshot (numbers count as
 * changed when they moved more than the relative threshold from the last recorded value, so error never
 * accumulates). Any snapshot is rebuilt by replaying deltas from the keyframe before it.
 *
 * Saved in localStorage 'area16-snapshots-v1' (last 5 sessions; a session starts whenever the deck restarts).
 * window.MLSnap
 */
(() => {
  const G = typeof window !== 'undefined' ? window : globalThis, KEY = 'area16-snapshots-v1';
  // ------------------------------------------------------------------ the model's tensors (architecture is metadata too)
  const D = 1024, BLOCKS = 12, VOCAB = 8192, CTX = 512, BATCH = 512;
  const TENSORS = [['embed.tok', [VOCAB, D]], ['embed.pos', [CTX, D], 'frozen']];
  for (let b = 0; b < BLOCKS; b++) TENSORS.push([`blocks.${b}.ln1`, [D]], [`blocks.${b}.attn.qkv`, [D, 3 * D]], [`blocks.${b}.attn.out`, [D, D]], [`blocks.${b}.ln2`, [D]], [`blocks.${b}.mlp.up`, [D, 4 * D]], [`blocks.${b}.mlp.down`, [4 * D, D]]);
  TENSORS.push(['ln_f', [D]], ['head', [D, 2]]);
  const numel = s => s.reduce((a, b) => a * b, 1), PARAMS = TENSORS.reduce((a, t) => a + numel(t[1]), 0);
  const CKPT_BYTES = PARAMS * (2 + 4 + 8); // bf16 weights + fp32 master copy + Adam m and v
  const STAGES = ['data', 'train', 'eval', 'ckpt', 'config', 'event'];

  // ------------------------------------------------------------------ helpers
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); };
  const noise = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x) - .5; };
  const sig = v => typeof v === 'number' && isFinite(v) ? (v === 0 ? 0 : +v.toPrecision(5)) : v;
  const isNum = v => typeof v === 'number';
  function flat(o, pre = '', out = {}) { for (const [k, v] of Object.entries(o)) { const p = pre ? pre + '.' + k : k; if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, p, out); else out[p] = Array.isArray(v) ? JSON.stringify(v) : sig(v); } return out; }
  const nonFinite = v => isNum(v) && !isFinite(v);
  const enc = v => nonFinite(v) ? (v !== v ? 'NaN' : v > 0 ? 'Inf' : '-Inf') : v; // JSON has no NaN
  const dec = v => v === 'NaN' ? NaN : v === 'Inf' ? Infinity : v === '-Inf' ? -Infinity : v;

  // ------------------------------------------------------------------ what the training loop looks like right now
  const lrAt = (r, step) => { const w = r.warmup || 0, peak = r.lr, warm = w && step < w ? step / w : 1, cos = .5 * (1 + Math.cos(Math.PI * Math.min(1, step / r.total))); return peak * warm * (.1 + .9 * cos); };
  function observe(M) {
    const r = M.run, step = r.step, lastL = r.loss[r.loss.length - 1], lastV = r.val[r.val.length - 1], lastG = r.gn[r.gn.length - 1], ck = [...r.ckpts].reverse().find(c => !c.gone);
    const g = lastG ? lastG[1] : NaN, lr = lrAt(r, step), nan = !!r.nan, t = M.lake ? M.lake.find(x => x.id === 'gold.training_snapshots') : null, shardRows = 1500 * BATCH;
    const samples = step * BATCH, epochRows = 48 * shardRows, epoch = Math.floor(samples / epochRows), inEpoch = samples % epochRows;
    const firstBad = nan ? `blocks.${BLOCKS - 1}.attn.qkv` : null;
    const layers = {};
    TENSORS.forEach(([name, shape, flag], i) => { const n = numel(shape), base = Math.sqrt(n) * (name.includes('ln') ? 1 : .02) * (name.startsWith('embed') ? 1.4 : 1), grow = flag === 'frozen' ? 1 : 1 + .22 * (1 - Math.exp(-step / 20000));
      const share = name.includes('ln') ? .01 : name.includes('qkv') ? .09 : name.includes('mlp') ? .07 : .05, late = name.startsWith('blocks.') && +name.split('.')[1] >= 8 ? 1 + r.inst * 6 : 1;
      const bad = nan && flag !== 'frozen'; // a NaN loss back-propagates everywhere; the optimizer step then writes NaN into every trainable tensor
      const gn = flag === 'frozen' ? 0 : bad ? NaN : g * share * late * (1 + .15 * noise(step, i)), wn = bad ? NaN : base * grow, upd = flag === 'frozen' ? 0 : bad ? NaN : lr * (gn / Math.max(1e-9, g || 1)) * 40 * (1 + .1 * noise(i, step)); // ‖ΔW‖/‖W‖ ≈ 1e-3 when healthy
      layers[name] = { wnorm: wn, gnorm: gn, update: upd, nonfinite: bad ? Math.round(n * (name === firstBad ? .41 : name.startsWith(`blocks.${BLOCKS - 1}.`) ? .08 : .003)) : 0, fp: flag === 'frozen' ? hash(name + ':init') : bad ? hash(name + ':nan') : hash(name + ':' + Math.floor(step)) }; });
    return {
      run: { id: r.id, status: r.status, step, total: r.total, ranks: r.ranks.filter(x => !x.out).length, excluded: r.ranks.map((x, i) => x.out ? i : -1).filter(i => i >= 0), tput: r.tput, image: 'risk-ml:cuda12.4-torch2.5', commit: 'a7c19e2', seed: 1337, rng: hash('rng:' + step) },
      config: { lr: r.lr, warmup: r.warmup, clip: r.clip, precision: r.prec, loader_workers: r.loader.workers, prefetch: r.loader.prefetch, nccl_timeout_min: r.ncclTimeout, ckpt_every: r.ckptEvery, batch: BATCH, optimizer: (G.MLSim && G.MLSim.getOpt ? G.MLSim.getOpt(r.opt).spec : 'AdamW(β1=0.9, β2=0.95, wd=0.1)'), schedule: r.sched || 'cosine' },
      metrics: { loss: lastL ? lastL[1] : NaN, val_loss: lastV ? lastV[1] : NaN, grad_norm: g, nonfinite: nan, nan_origin: nan ? `${firstBad} (${r.prec === 'fp16' ? 'fp16 overflow in the attention logits' : 'exploding update'})` : null },
      optim: { step, lr_eff: lr, loss_scale: r.prec === 'fp16' ? (nan ? 1 : 65536 / (1 + Math.round(r.inst * 8))) : 1, skipped: r.prec === 'fp16' ? Math.round(r.inst * 40) : 0, m_norm: nan ? NaN : g * .31, v_norm: nan ? NaN : g * g * .0021 },
      data: { dataset: 'gold.training_snapshots@' + (t && t.small > .5 ? 'v41-streaming' : 'v41'), epoch, shard: Math.floor(inEpoch / shardRows), offset: inEpoch % shardRows, samples, tokens: samples * CTX },
      weights: ck ? { stored: false, ckpt_step: ck.step, uri: `s3://train-ckpt/${r.id}/step-${ck.step}/`, shards: ck.shards, complete: ck.shards === 8 && !ck.nan, manifest: hash('manifest:' + ck.step + ':' + ck.shards + ':' + ck.nan), bytes_not_stored: PARAMS * (2 + 4 + (G.MLSim && G.MLSim.getOpt ? G.MLSim.getOpt(r.opt).stateB : 8)) } : { stored: false, ckpt_step: null },
      layers };
  }

  // ------------------------------------------------------------------ store
  let S = null, saveT = null, lastM = null, prev = null;
  const fresh = () => ({ ver: 1, cfg: { every: 400, keyEvery: 20, thr: .01, maxSnaps: 600 }, sessions: [], seq: 0 });
  const load = () => { try { const v = JSON.parse(G.localStorage && G.localStorage.getItem(KEY)); return v && v.ver === 1 ? v : null; } catch (e) { return null; } };
  function getS() { if (!S) S = load() || fresh(); return S; }
  function persist(now) { if (!G.localStorage) return; const w = () => { saveT = null; try { G.localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { // quota: drop old sessions and retry once
      while (S.sessions.length > 1) { S.sessions.shift(); try { G.localStorage.setItem(KEY, JSON.stringify(S)); return; } catch (e2) { /* keep dropping */ } } } };
    if (now) { clearTimeout(saveT); w(); } else if (!saveT) saveT = setTimeout(w, 3000); }
  const cur = () => getS().sessions[getS().sessions.length - 1];
  function newSession(M) { const s = { id: 'S' + String(++getS().seq).padStart(3, '0'), run: M.run.id, scen: M.scen || 'quiet', started: new Date().toISOString(), snaps: [], last: null }; getS().sessions.push(s); while (S.sessions.length > 5) S.sessions.shift(); return s; }

  function capture(stage, why, M) {
    const s = cur(); if (!s) return null; const st = flat(observe(M)), cfg = S.cfg, last = s.last, k = s.snaps.length, kf = !last || k % cfg.keyEvery === 0;
    let d = {}, rm = [];
    if (kf) d = Object.fromEntries(Object.entries(st).map(([p, v]) => [p, enc(v)]));
    else { for (const [p, v] of Object.entries(st)) { const o = last[p]; if (!(p in last)) { d[p] = enc(v); continue; } if (isNum(v) && isNum(o) && isFinite(v) && isFinite(o)) { if (Math.abs(v - o) > cfg.thr * Math.max(Math.abs(o), 1e-12)) d[p] = v; } else if (!(v === o || (v !== v && o !== o))) d[p] = enc(v); }
      rm = Object.keys(last).filter(p => !(p in st)); }
    const snap = { i: k, t: M.t, clock: G.MLSim ? G.MLSim.now() : '', step: M.run.step, stage, why, kf, d, rm };
    snap.bytes = JSON.stringify(snap).length;
    // the recorded state is what a reader would rebuild, not the exact observation
    const rec = kf ? { ...st } : { ...last }; if (!kf) { Object.entries(d).forEach(([p, v]) => rec[p] = dec(v)); rm.forEach(p => delete rec[p]); }
    s.last = rec; s.snaps.push(snap);
    if (s.snaps.length > cfg.maxSnaps) compact(s);
    persist(); return snap;
  }
  // drop the oldest snapshots, turning the new first one into a keyframe
  function compact(s) { const cut = s.snaps.length - S.cfg.maxSnaps; if (cut <= 0) return; const base = state(s, cut); s.snaps = s.snaps.slice(cut); const f = s.snaps[0]; f.kf = true; f.d = Object.fromEntries(Object.entries(base).map(([p, v]) => [p, enc(v)])); f.rm = []; f.bytes = JSON.stringify(f).length; s.snaps.forEach((x, i) => x.i = i); s.dropped = (s.dropped || 0) + cut; }
  // rebuild the full flat state at snapshot index i
  // rebuilt states are cached per session and extended as snapshots append (reset when the log is compacted)
  const CACHE = new WeakMap();
  function state(s, i) { if (!s || !s.snaps.length) return {}; i = Math.max(0, Math.min(i, s.snaps.length - 1)); let c = CACHE.get(s); if (!c || c.first !== s.snaps[0]) { c = { first: s.snaps[0], st: [] }; CACHE.set(s, c); }
    for (let j = c.st.length; j <= i; j++) { const x = s.snaps[j], out = x.kf || !j ? {} : { ...c.st[j - 1] }; Object.entries(x.d).forEach(([p, v]) => out[p] = dec(v)); (x.rm || []).forEach(p => delete out[p]); c.st.push(out); }
    return c.st[i]; }
  const FC = new Map();
  function diff(a, b) { const keys = new Set([...Object.keys(a), ...Object.keys(b)]), out = []; keys.forEach(p => { const x = a[p], y = b[p]; if (x === y || (x !== x && y !== y)) return; out.push([p, x, y, isNum(x) && isNum(y) && isFinite(x) && isFinite(y) && x ? (y - x) / Math.abs(x) : null]); }); return out.sort((p, q) => p[0] < q[0] ? -1 : 1); }
  const layersOf = st => TENSORS.map(([name, shape, flag]) => ({ name, shape, params: numel(shape), frozen: flag === 'frozen', wnorm: st[`layers.${name}.wnorm`], gnorm: st[`layers.${name}.gnorm`], update: st[`layers.${name}.update`], nonfinite: st[`layers.${name}.nonfinite`], fp: st[`layers.${name}.fp`] }));

  // ------------------------------------------------------------------ queries
  const FIND = {
    nonfinite: ['first non-finite loss or weights', st => st['metrics.nonfinite'] === true || nonFinite(st['metrics.loss'])],
    gspike: ['first grad-norm spike (> 5× the run median)', (st, med) => st['metrics.grad_norm'] > 5 * med],
    update: ['first tensor with update ratio > 1e-2', st => TENSORS.some(([n]) => st[`layers.${n}.update`] > 1e-2)],
    config: ['first config change', (st, med, x) => x.stage === 'config'],
    lossup: ['first train loss 10% above the previous snapshot', (st, med, x, pst) => pst && isFinite(st['metrics.loss']) && st['metrics.loss'] > pst['metrics.loss'] * 1.1] };
  function find(kind, sid) { const s = sess(sid); if (!s || !s.snaps.length) return null; const f = FIND[kind]; if (!f) return null; const ck0 = `${s.id}:${s.gen || 0}:${s.dropped || 0}:${kind}:${s.snaps.length}:${s.snaps[0].step}:${s.snaps[s.snaps.length - 1].step}`; if (FC.has(ck0)) return FC.get(ck0); const res = find0(s, kind, f); FC.clear(); FC.set(ck0, res); return res; }
  function find0(s, kind, f) {
    const all = s.snaps.map((x, i) => state(s, i)), gs = all.map(x => x['metrics.grad_norm']).filter(v => isFinite(v)).sort((a, b) => a - b), med = gs[Math.floor(gs.length / 2)] || 1;
    let hit = -1; for (let i = 0; i < all.length; i++) if (f[1](all[i], med, s.snaps[i], all[i - 1])) { hit = i; break; } if (hit < 0) return { kind, label: f[0], hit: null };
    let good = -1; for (let i = hit - 1; i >= 0; i--) if (!FIND.nonfinite[1](all[i]) && !(all[i]['metrics.grad_norm'] > 5 * med)) { good = i; break; }
    const gst = good >= 0 ? all[good] : null, stepGood = gst ? gst['run.step'] : null;
    // newest complete weight checkpoint at or before the last healthy step, from the ckpt snapshots
    let ck = null; for (let i = (good >= 0 ? good : hit); i >= 0; i--) { const x = all[i]; if (x['weights.complete'] === true && x['weights.ckpt_step'] != null && x['weights.ckpt_step'] <= (stepGood ?? Infinity)) { ck = { step: x['weights.ckpt_step'], uri: x['weights.uri'], manifest: x['weights.manifest'] }; break; } }
    return { kind, label: f[0], hit, hitSnap: s.snaps[hit], good, goodSnap: good >= 0 ? s.snaps[good] : null, ck, why: diff(good >= 0 ? all[good] : {}, all[hit]).filter(([p]) => /^(config|metrics|optim)\./.test(p)).slice(0, 10) }; }
  const sess = sid => sid ? getS().sessions.find(x => x.id === sid) : cur();
  function sizes(sid) { const s = sess(sid); if (!s) return null; const n = s.snaps.length, kf = s.snaps.filter(x => x.kf), stored = s.snaps.reduce((a, x) => a + x.bytes, 0), full = kf.length ? kf.reduce((a, x) => a + x.bytes, 0) / kf.length : 0, deltas = s.snaps.filter(x => !x.kf);
    return { n, kf: kf.length, stored, fullEach: full, avgDelta: deltas.length ? deltas.reduce((a, x) => a + x.bytes, 0) / deltas.length : 0, asFull: full * n, asWeights: CKPT_BYTES * n, paths: kf.length ? Object.keys(kf[kf.length - 1].d).length : 0, byStage: Object.fromEntries(STAGES.map(k => [k, s.snaps.filter(x => x.stage === k).length])), dropped: s.dropped || 0 }; }
  function ndjson(sid) { const s = sess(sid); return [JSON.stringify({ session: s.id, run: s.run, scen: s.scen, started: s.started, params: PARAMS, tensors: TENSORS.length, ckpt_bytes: CKPT_BYTES, cfg: S.cfg }), ...s.snaps.map(x => JSON.stringify(x))].join('\n') + '\n'; }

  // ------------------------------------------------------------------ the hook on the training loop
  const watch = M => { const r = M.run; return { step: r.step, status: r.status, nan: !!r.nan, out: r.ranks.map(x => x.out ? 1 : 0).join(''), ck: r.ckpts.length ? r.ckpts[r.ckpts.length - 1].step + ':' + r.ckpts.length : '', cfg: { opt: r.opt || 'adamw', sched: r.sched || 'cosine', lr: r.lr, warmup: r.warmup, clip: r.clip, prec: r.prec, workers: r.loader.workers, timeout: r.ncclTimeout, ckptEvery: r.ckptEvery } }; };
  const DEF = { opt: 'adamw', sched: 'cosine', lr: 3e-4, warmup: 2000, clip: 1, prec: 'bf16', loader: { workers: 16, prefetch: 4 }, ncclTimeout: 30, ckptEvery: 2000 };
  const CFGN = { opt: 'optimizer', sched: 'schedule', lr: 'lr', warmup: 'warmup', clip: 'clip', prec: 'precision', workers: 'loader workers', timeout: 'NCCL timeout', ckptEvery: 'checkpoint every' };
  function tick(M) { getS(); const r = M.run;
    if (M !== lastM) { lastM = M; newSession(M); prev = watch(M);
      // the deployed config the session started from; an incident's hot reload then shows up as its own delta
      const base = { ...M, run: { ...r, ...DEF, loader: { ...r.loader, ...DEF.loader } } }, bw = watch(base), ch = Object.keys(bw.cfg).filter(k => bw.cfg[k] !== prev.cfg[k]);
      capture('event', `session start: ${M.scen ? 'incident ' + M.scen : 'quiet day'} at step ${r.step}`, ch.length ? base : M);
      if (ch.length) capture('config', ch.map(k => `${CFGN[k]} ${bw.cfg[k]} → ${prev.cfg[k]}`).join(', ') + ' (hot reload)', M); return; }
    const w = watch(M), p = prev; prev = w; const every = S.cfg.every;
    const ch = Object.keys(w.cfg).filter(k => w.cfg[k] !== p.cfg[k]); if (ch.length) capture('config', ch.map(k => `${CFGN[k]} ${p.cfg[k]} → ${w.cfg[k]}`).join(', '), M);
    const ev = []; if (w.status !== p.status) ev.push(`status ${p.status} → ${w.status}`); if (w.nan && !p.nan) ev.push('non-finite loss (NaN)'); if (!w.nan && p.nan) ev.push('NaN cleared');
    if (w.out !== p.out) { const k = [...w.out].map((c, i) => c === '1' && p.out[i] !== '1' ? i : -1).filter(i => i >= 0); if (k.length) ev.push(`rank ${k.join(', ')} excluded`); }
    if (w.step < p.step) ev.push(w.step === 0 ? 'restarted from step 0' : `resumed from step ${w.step} (was ${p.step})`); if (ev.length) capture('event', ev.join('; '), M);
    if (w.step > p.step) { const shard = x => Math.floor(x / 1500); if (shard(w.step) > shard(p.step)) capture('data', `loader reached shard ${shard(w.step) % 48} (${w.step.toLocaleString('en-US')} steps)`, M);
      if (Math.floor(w.step / every) > Math.floor(p.step / every)) capture('train', `every ${every} steps`, M);
      if (Math.floor(w.step / 2000) > Math.floor(p.step / 2000)) capture('eval', 'validation pass', M); }
    if (w.ck !== p.ck && r.ckpts.length && w.step >= p.step) { const c = r.ckpts[r.ckpts.length - 1]; capture('ckpt', `weights written at step ${c.step}: ${c.shards}/8 shards${c.nan ? ', contain NaN' : ''} (referenced, not copied)`, M); }
  }
  function act(id, arg) { getS(); const [, k] = id.split(':');
    if (k === 'cfg') { const o = typeof arg === 'string' ? JSON.parse(arg) : arg; Object.entries(o).forEach(([a, v]) => { if (a in S.cfg) { const nv = +v; if (isFinite(nv)) S.cfg[a] = a === 'thr' ? Math.max(0, nv) : Math.max(1, Math.round(nv)); } }); const s = cur(); if (s && s.snaps.length > S.cfg.maxSnaps) compact(s); FC.clear(); persist(true); }
    if (k === 'mark') { const M = G.MLSim && G.MLSim.M; if (M) capture('event', 'manual: ' + (arg || 'snapshot'), M); }
    if (k === 'clear') { S.sessions = S.sessions.filter(s => s === cur()); const s = cur(); if (s) { s.snaps = []; s.last = null; s.dropped = 0; s.gen = (s.gen || 0) + 1; const M = G.MLSim && G.MLSim.M; if (M) capture('event', 'log cleared; new keyframe', M); } FC.clear(); persist(true); } }
  function init() { if (!G.MLSim) return setTimeout(init, 30); G.MLSim.onTick(M => { try { tick(M); } catch (e) { console.error('snapshots', e); } }); }
  if (typeof window !== 'undefined') init();
  G.MLSnap = { get S() { return getS(); }, cur, sess, state, diff, find, FIND, sizes, ndjson, layersOf, act, tick, observe, flat, TENSORS, PARAMS, CKPT_BYTES, STAGES, persist };
  if (typeof module !== 'undefined') module.exports = G.MLSnap;
})();
