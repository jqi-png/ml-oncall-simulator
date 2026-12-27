/* Area XVI · ML deck agent loops, the experimentation loop, and the ML scenario library.
 *
 * Agents (Loops runtime): training guardian, drift watcher, pipeline doctor, model monitor, compute steward,
 * LLM tuner. The drift watcher does not retrain by itself: it opens an experiment.
 *
 * Experiments: test → deploy → verify. Train a candidate in the browser, evaluate it offline on fresh holdout
 * data (AUC against production, every slice, calibration, a leakage check), pass or fail the gates, register,
 * canary it on live traffic, then promote it if it wins or roll it back if it does not. Sweeps train several
 * variants and deploy only the best. In "advise" the loop waits for you before the canary and before promoting.
 *
 * window.MLAgents = { loops, sim, exp }
 */
(() => {
  const S = () => window.MLSim, lib = () => MLSim.lib;
  const fx = v => v == null || isNaN(v) ? '—' : (+v).toFixed(3);
  const ck = M => [...M.run.ckpts].reverse().find(k => k.shards === 8 && !k.nan);

  // ---------------------------------------------------------------- experimentation loop
  const SLICES = [['Under $10', (x, j) => x[j('amount')] < 10], ['Over $100', (x, j) => x[j('amount')] > 100], ['High-risk merchants', (x, j) => x[j('mcc_risk')] >= .55], ['Card not present', (x, j) => !x[j('card_present')]], ['Night (00–06)', (x, j) => x[j('hour')] < 6], ['Card-testing pattern', (x, j) => x[j('amount')] < 15 && x[j('velocity_1h')] >= 4]];
  const DEF = { name: 'retrain', kind: 'boost', data: 'recent', n: 6000, rounds: 36, lr: .3, hidden: 16, leak: false, minDelta: -0.002, maxSlice: .04, maxEce: .03, pct: 10, mins: 10, minLift: .005 };
  const exp = { mode: 'advise', list: [], seq: 0, mRef: null, sel: null };
  function eReset() { exp.list = []; exp.seq = 0; exp.mRef = S().M; exp.sel = null; }
  const stage = (e, name, note, st = 'done') => { e.log.push({ name, note, st, t: S().now() }); e.stage = name; };
  function queue(cfg = {}, by = 'you') { const M = S().M; if (exp.mRef !== M) eReset(); const e = { id: 'exp-' + (++exp.seq), cfg: { ...DEF, ...cfg }, by, stage: 'queued', log: [], res: {}, t0: M.t, wait: 0 }; e.name = e.cfg.name; stage(e, 'queued', `${e.cfg.kind} on ${e.cfg.data === 'recent' ? 'the last 14 days' : e.cfg.data === 'train' ? 'the training snapshot' : 'snapshot + last 14 days'} (${e.cfg.n.toLocaleString('en-US')} rows)`); exp.list.unshift(e); exp.sel = e.id; S().log('experiments', 'info', `${e.id} queued: ${e.name}`); return e; }
  function sweep(cfg, key, values) { const g = 'sw-' + (exp.seq + 1); values.forEach(v => { const e = queue({ ...cfg, [key]: v, name: `${cfg.name || 'sweep'} · ${key}=${v}` }); e.group = g; }); }
  function train(e) {
    const L = lib(), M = S().M, c = e.cfg, seed = 900 + exp.seq * 13 + M.t;
    const old = c.data === 'train' || c.data === 'mixed' ? L.draw(c.data === 'mixed' ? c.n / 2 : c.n, undefined, L.rng(seed), c.leak) : null;
    const rec = c.data !== 'train' ? L.draw(c.data === 'mixed' ? c.n / 2 : c.n, M.world, L.rng(seed + 1), c.leak) : null;
    const f = old && rec ? L.frame(old.cols, [...old.X, ...rec.X], [...old.y, ...rec.y]) : old || rec;
    return c.kind === 'logreg' || c.leak ? L.logreg(f, { extra: c.leak, lr: c.lr }) : c.kind === 'mlp' ? L.mlp(f, { hidden: c.hidden }) : L.boost(f, { rounds: c.rounds, lr: c.lr });
  }
  function evaluate(e) {
    const L = lib(), M = S().M, te = L.draw(10000, M.world, L.rng(5150 + M.t), e.cfg.leak), prod = M.reg.find(r => r.v === M.prod).model, j = k => te.cols.indexOf(k);
    const pc = e.model.score(te), pp = prod.score(te), a = L.auc(te.y, pc), ap = L.auc(te.y, pp), cal = L.calib(te.y, pc);
    const sl = SLICES.map(([n, fn]) => { const ix = te.X.map((x, i) => fn(x, j) ? i : -1).filter(i => i >= 0), y = ix.map(i => te.y[i]), pos = y.reduce((s, v) => s + v, 0); if (pos < 30 || pos === y.length) return { n, d: 0, a: null, rows: ix.length, thin: true }; const ac = L.auc(y, ix.map(i => pc[i])), apr = L.auc(y, ix.map(i => pp[i])); return { n, a: ac, ap: apr, d: ac - apr, rows: ix.length }; });
    e.res = { auc: a, prodAuc: ap, delta: a - ap, ece: cal.ece, slices: sl, worst: Math.min(...sl.map(s => s.d)) };
  }
  function gates(e) { const r = e.res, c = e.cfg, fails = [];
    if (r.auc > .985) fails.push(`holdout AUC ${fx(r.auc)} is too good to be true: label leakage suspected`);
    if (r.delta < c.minDelta) fails.push(`AUC ${fx(r.auc)} vs production ${fx(r.prodAuc)} (Δ ${(r.delta * 1000).toFixed(1)}e-3, gate ≥ ${(c.minDelta * 1000).toFixed(1)}e-3)`);
    const bad = r.slices.filter(s => s.d < -c.maxSlice); if (bad.length) fails.push(`regresses on ${bad.map(s => `${s.n} (${(s.d * 1000).toFixed(0)}e-3)`).join(', ')}`);
    if (r.ece > c.maxEce) fails.push(`calibration error ${r.ece.toFixed(3)} > ${c.maxEce}`);
    return fails; }
  function eTick() {
    const M = S().M; if (exp.mRef !== M) eReset();
    for (const e of [...exp.list].reverse()) {
      if (['promoted', 'rolled back', 'rejected', 'not best', 'stopped'].includes(e.stage) || e.wait) continue;
      if (e.stage === 'queued') { if (exp.list.some(x => x !== e && x.stage === 'training')) continue; stage(e, 'training', 'training in the browser…', 'run'); e.tt = M.t + 2; continue; }
      if (e.stage === 'training' && M.t >= e.tt) { const t0 = performance.now(); e.model = train(e); e.ms = Math.round(performance.now() - t0); e.log[e.log.length - 1].st = 'done'; e.log[e.log.length - 1].note = `trained in ${e.ms} ms`; evaluate(e); stage(e, 'offline eval', `holdout AUC ${fx(e.res.auc)} vs production ${fx(e.res.prodAuc)} · worst slice Δ ${(e.res.worst * 1000).toFixed(0)}e-3 · ECE ${e.res.ece.toFixed(3)}`); continue; }
      if (e.stage === 'offline eval') { const f = gates(e); if (f.length) { stage(e, 'rejected', 'failed gates: ' + f.join('; '), 'fail'); S().log('experiments', 'warn', `${e.id} rejected at the gates`); continue; }
        if (e.group) { const g = exp.list.filter(x => x.group === e.group); if (g.some(x => ['queued', 'training'].includes(x.stage))) continue; const ok = g.filter(x => x.stage === 'offline eval'), best = ok.reduce((a, b) => b.res.auc > a.res.auc ? b : a); if (e !== best) { stage(e, 'not best', `${fx(e.res.auc)} < best in sweep ${best.id} (${fx(best.res.auc)})`, 'skip'); continue; } }
        stage(e, 'gates passed', 'leakage, AUC, slices and calibration all within gates'); const reg = S().register(e.model, { kind: e.model.kind, data: e.cfg.data === 'recent' ? 'recent-14d' : e.cfg.data === 'train' ? 'snap-2026-12-01' : 'snap + recent', notes: `${e.id}: ${e.name}`, quiet: true }); e.v = reg.v; stage(e, 'registered', `fraud-score@${reg.v}`); continue; }
      if (e.stage === 'registered') { if (M.canary) { if (e.log[e.log.length - 1].name !== 'waiting for canary slot') stage(e, 'registered', `waiting: ${M.canary.v} is already on canary`, 'run'); continue; }
        if (exp.mode === 'advise' && !e.okDeploy) { e.wait = 'deploy'; stage(e, 'registered', 'waiting for you to approve the canary', 'run'); continue; }
        M.actor = 'experiment loop'; S().act('reg:canary:' + e.v); M.actor = null; stage(e, 'canary', `${e.v} on ${e.cfg.pct}% of traffic for ${e.cfg.mins} min`, 'run'); e.ct = M.t + e.cfg.mins; continue; }
      if (e.stage === 'canary') { if (!M.canary || M.canary.v !== e.v) { stage(e, 'stopped', 'the canary was ended outside the loop', 'skip'); continue; }
        if (M.t < e.ct) continue; const lift = (M.live.cema ?? 0) - (M.live.ema ?? 0); e.res.lift = lift; e.res.cema = M.live.cema; e.res.ema = M.live.ema;
        if (lift >= e.cfg.minLift) { if (exp.mode === 'advise' && !e.okPromote) { e.wait = 'promote'; stage(e, 'verify', `live AUC ${fx(M.live.cema)} vs ${fx(M.live.ema)} (+${(lift * 1000).toFixed(1)}e-3): waiting for you to promote`, 'run'); continue; }
          M.actor = 'experiment loop'; S().act('reg:promote:' + e.v); M.actor = null; stage(e, 'promoted', `live AUC ${fx(e.res.cema)} vs ${fx(e.res.ema)}: +${(lift * 1000).toFixed(1)}e-3, promoted`); S().log('experiments', 'info', `${e.id}: ${e.v} promoted`); }
        else { M.actor = 'experiment loop'; S().act('reg:abort'); M.actor = null; stage(e, 'rolled back', `live lift ${(lift * 1000).toFixed(1)}e-3 below ${(e.cfg.minLift * 1000).toFixed(0)}e-3: canary rolled back, production unchanged`, 'fail'); }
        continue; }
      if (e.stage === 'verify' && e.okPromote) { e.okPromote = true; M.actor = 'experiment loop'; S().act('reg:promote:' + e.v); M.actor = null; stage(e, 'promoted', `promoted by you after +${(e.res.lift * 1000).toFixed(1)}e-3 live lift`); }
    }
  }
  function eUi(act, arg, data) {
    const e = exp.list.find(x => x.id === arg);
    if (act === 'mode') exp.mode = arg;
    if (act === 'run' || act === 'sweep') { const c = { name: data.name || 'experiment', kind: data.kind, data: data.data, n: +data.n, rounds: +data.rounds, lr: +data.lr, hidden: +data.hidden, leak: data.leak === 'on', minDelta: +data.minDelta, maxSlice: +data.maxSlice, maxEce: +data.maxEce, pct: +data.pct, mins: +data.mins, minLift: +data.minLift };
      if (act === 'run') queue(c); else { const key = c.kind === 'mlp' ? 'hidden' : c.kind === 'logreg' ? 'lr' : 'rounds', vals = key === 'hidden' ? [8, 16, 32] : key === 'lr' ? [.1, .3, 1] : [18, 36, 72]; sweep(c, key, vals); } }
    if (act === 'sel') exp.sel = arg;
    if (act === 'deploy' && e) { e.okDeploy = true; e.wait = 0; }
    if (act === 'promote' && e) { e.okPromote = true; e.wait = 0; }
    if (act === 'stop' && e) { if (e.stage === 'canary' && S().M.canary && S().M.canary.v === e.v) S().act('reg:abort'); e.wait = 0; stage(e, 'stopped', 'stopped by you', 'skip'); }
    S().emit();
  }

  // ---------------------------------------------------------------- agents
  const agents = [
    { id: 'train', name: 'Training guardian', does: 'Keeps the distributed run healthy: excludes bad GPUs, recovers from divergence, resumes from good checkpoints, fixes input bottlenecks.', watches: 'loss, grad norm, rank health and ECC counters, throughput, checkpoints', never: 'restarts from step 0 or deletes checkpoints',
      observe: M => `${M.run.id} ${M.run.status}${M.run.nan ? ' (NaN)' : ''} · step ${M.run.step.toLocaleString('en-US')} · ${M.run.tput.toFixed(2)} of ${M.run.ideal} steps/s`,
      detect(M) { const r = M.run, out = [], g = ck(M);
        const k = r.ranks.findIndex(x => x.ecc > 0 && !x.out); if (k >= 0) out.push({ key: 'ecc' + k, target: r.id, what: `Exclude ${r.ranks[k].node} and resume`, why: `its GPU reports uncorrectable ECC errors; every other rank waits on it in allreduce`, risk: 'med', steps: [['run:exclude:' + k], ['run:resume']], verify: M => M.run.status === 'running' && M.run.hang < 0, after: 4 });
        else if (r.nan && g) out.push({ key: 'nan', target: r.id, what: `Recover from NaN: resume from step ${g.step.toLocaleString('en-US')}${r.lr > 1e-3 ? ', lr 3e-4' : ''}${r.prec === 'fp16' ? ', bf16' : ''}${!r.clip ? ', clip 1.0' : ''}`, why: 'loss is NaN; the newest checkpoint is poisoned, so it goes back to the last clean one', risk: 'med', steps: [...(r.lr > 1e-3 ? [['run:lr', 3e-4]] : []), ...(r.prec === 'fp16' ? [['run:prec:bf16']] : []), ...(!r.clip ? [['run:clip']] : []), ['run:resume', String(g.step)]], verify: M => !M.run.nan && M.run.status === 'running', after: 5 });
        else if (r.status === 'crashed' && r.reclaimT == null && g) { const t = M.lake.find(x => x.id === 's3://train-ckpt'); out.push({ key: 'crash' + g.step, target: r.id, what: `Resume from the last complete checkpoint (step ${g.step.toLocaleString('en-US')})${t && t.ret < 14 ? ' and keep checkpoints 30 days' : ''}`, why: 'the job crashed and newer checkpoints are incomplete', risk: 'low', steps: [['run:resume', String(g.step)], ...(t && t.ret < 14 ? [['lake:ret:s3://train-ckpt', 30]] : [])], verify: M => M.run.status === 'running', after: 3 }); }
        const gold = M.lake.find(x => x.id === 'gold.training_snapshots');
        if (r.status === 'running' && !r.nan && r.tput < r.ideal * .6 && gold && gold.small > .5) out.push({ key: 'smallfiles', target: 'gold.training_snapshots', what: 'Compact gold.training_snapshots', why: `${Math.round(gold.small * 100)}% small files; GPUs wait on the data loader (${r.tput.toFixed(2)} of ${r.ideal} steps/s)`, risk: 'low', steps: [['lake:compact:gold.training_snapshots']], verify: M => M.run.tput > M.run.ideal * .8, after: 6 });
        return out; } },
    { id: 'drift', name: 'Drift watcher', does: 'Watches live quality and feature drift. When the model is falling behind it opens a retrain experiment; the experiment loop tests, deploys and verifies it.', watches: 'PSI per feature, live AUC, catch rate', never: 'promotes a model itself',
      observe: M => { const d = M.drift.reduce((a, b) => b.psi > a.psi ? b : a, { psi: 0, feature: '' }); return `live AUC ${fx(M.live.ema)} · max PSI ${d.psi.toFixed(2)} (${d.feature})`; },
      detect(M) { const d = M.drift.reduce((a, b) => b.psi > a.psi ? b : a, { psi: 0 }), bad = (d.psi > .25 || M.live.ema < .9) && !M.canary && !exp.list.some(e => !['promoted', 'rolled back', 'rejected', 'not best', 'stopped'].includes(e.stage));
        this._s = bad ? (this._s || 0) + 1 : 0; if (this._s < 3) return [];
        return [{ key: 'retrain', target: 'fraud-score', what: 'Open a retrain experiment (snapshot + last 14 days)', why: `live AUC ${fx(M.live.ema)}, ${d.feature} PSI ${d.psi.toFixed(2)}: production is behind current traffic`, risk: 'low', run: () => queue({ name: 'drift retrain (snapshot + 14 days)', data: 'mixed', n: 12000, rounds: 72 }, 'drift watcher'), verify: M => M.live.ema >= .9, after: 30 }]; } },
    { id: 'data', name: 'Pipeline doctor', does: 'Fixes data pipelines: repairs and backfills failing jobs, maps breaking schema changes, pins features with train/serve skew.', watches: 'ETL job health, source schema errors, feature freshness, skew between training and serving', never: 'drops data or deprecates a production feature',
      observe: M => { const b = M.data.etl.filter(e => e.status !== 'ok').length; return b ? `${b} job(s) unhealthy` : 'all jobs healthy'; },
      detect(M) { const out = [];
        M.data.etl.filter(e => (e.status === 'failing' || e.status === 'degraded') && e.id !== 'silver-merchants').forEach(e => out.push({ key: 'etl:' + e.id, target: e.id, what: `Repair ${e.id} and backfill the gap`, why: `${e.id} is ${e.status}`, risk: 'low', steps: [['etl:fix:' + e.id], ['etl:backfill:' + e.id]], verify: M => M.data.etl.find(x => x.id === e.id).status === 'ok', after: 4 }));
        M.data.sources.filter(s => s.err > 0 && !M.data.mapping[s.id]).forEach(s => { const j = M.data.etl.find(e => e.from === 'raw.' + s.id.replace(/-/g, '_')); out.push({ key: 'src:' + s.id, target: s.id, what: `Map the new ${s.id} schema${j ? ` and backfill ${j.to}` : ''}`, why: `${Math.round(s.err * 100)}% of ${s.id} records fail the contract after an upstream type change`, risk: 'med', steps: [['data:map:' + s.id], ...(j ? [['lake:backfill:' + j.to]] : [])], verify: M => !!M.data.mapping[s.id], after: 3 }); });
        if (M.serve.amountScale !== 1) out.push({ key: 'skew', target: 'txn_amount', what: 'Pin txn_amount to v3 (the version the model trained on)', why: `served amounts are ${M.serve.amountScale}× the training distribution`, risk: 'med', steps: [['feat:pin:txn_amount', 3]], verify: M => M.serve.amountScale === 1, after: 3 });
        return out; } },
    { id: 'model', name: 'Model monitor', does: 'Guards production models: zeroes a broken ensemble member, aborts a canary that is losing, flags a model that is too good offline and catches nothing live.', watches: 'member AUCs, canary vs production, offline vs live gap', never: 'promotes anything',
      observe: M => `${M.prod} live ${fx(M.live.ema)}${M.canary ? ` · canary ${M.canary.v} ${fx(M.live.cema)}` : ''}`,
      detect(M) { const out = [], ex = exp.list.find(e => e.stage === 'canary'), upstream = M.serve.amountScale !== 1 || M.serve.mccNull > 0 || M.serve.velStale > 0;
        M.ens.members.filter(m => { const o = M.ens.members.filter(x => x !== m && x.auc != null).map(x => x.auc); const bad = !upstream && m.w > 0 && m.auc != null && o.length && m.auc < Math.min(...o) - .05; this._m = this._m || {}; this._m[m.id] = bad ? (this._m[m.id] || 0) + 1 : 0; return this._m[m.id] >= 3; }).forEach(m => out.push({ key: 'mem:' + m.id, target: M.prod, what: `Set ${m.id}'s ensemble weight to 0`, why: `its live AUC is ${fx(m.auc)}, well below the other members (${M.ens.members.filter(x => x !== m).map(x => fx(x.auc)).join(', ')}); it drags the ensemble down`, risk: 'med', steps: [['ens:weight:' + m.id, 0]], verify: M => M.live.ema >= .9, after: 4 }));
        if (M.canary && !ex && M.live.cema != null && M.live.cema < M.live.ema - .02) out.push({ key: 'canary:' + M.canary.v, target: 'fraud-score', what: `Abort canary ${M.canary.v}`, why: `live AUC ${fx(M.live.cema)} vs production ${fx(M.live.ema)}`, risk: 'low', steps: [['reg:abort']], verify: M => !M.canary, after: 1 });
        M.reg.filter(r => r.stage === 'Staging' && r.offAuc > .985 && !(M.canary && M.canary.v === r.v && M.live.cema > .9)).forEach(r => out.push({ key: 'leakstg:' + r.v, target: 'fraud-score', what: `Archive ${r.v} before anyone promotes it`, why: `holdout AUC ${fx(r.offAuc)} is far above every other model (${fx(M.reg.find(x => x.v === M.prod).offAuc)} in production): almost always label leakage. ${r.notes}`, risk: 'med', steps: [['reg:archive:' + r.v]], verify: M => M.reg.find(x => x.v === r.v).stage === 'Archived', after: 1 }));
        const p = M.reg.find(r => r.v === M.prod); if (p && p.offAuc > .99 && (M.live.catch ?? 1) < .2) out.push({ key: 'leak:' + p.v, target: 'fraud-score', what: `Archive ${p.v} (falls back to the previous production model)`, why: `holdout AUC ${fx(p.offAuc)} but it catches ${Math.round((M.live.catch || 0) * 100)}% live: label leakage`, risk: 'high', steps: [['reg:archive:' + p.v]], verify: M => (M.live.catch ?? 0) > .4, after: 4 });
        return out; } },
    { id: 'compute', name: 'Compute steward', does: 'Keeps GPUs going to the work that matters: caps runaway HPO, unblocks pending production jobs, takes synchronous training off risky spot capacity.', watches: 'training-pool allocation, pending jobs, spot reclaims, HPO settings, job resources', never: 'deletes anyone\'s cluster or shrinks the pool',
      observe: M => { const A = M.fleet.alloc || {}; return `${(A.cap || 0) - (A.free || 0)} / ${A.cap} GPUs${A.pending ? ` · ${A.pending} pending` : ''}`; },
      detect(M) { const out = [], h = M.hpo, F = M.fleet;
        if (h.status === 'running' && (!h.early || h.hi > .1 || F.quota.hpo > 64)) out.push({ key: 'hpo', target: 'hpo', what: `Rein in HPO:${!h.early ? ' early stopping on,' : ''}${h.hi > .1 ? ' lr range ≤ 1e-2,' : ''}${F.quota.hpo > 64 ? ' quota 32 GPUs' : ''}`.replace(/,$/, ''), why: `${h.gpus} GPUs on a search that cannot stop bad trials`, risk: 'low', steps: [...(!h.early ? [['hpo:early']] : []), ...(h.hi > .1 ? [['hpo:range']] : []), ...(F.quota.hpo > 64 ? [['fleet:quota:hpo', 32]] : [])], verify: M => M.hpo.gpus <= 64, after: 3 });
        if (F.retrain.st === 'pending' && F.retrain.waited > 30) out.push({ key: 'pending', target: 'prod-retrain', what: 'Give prod-retrain priority 1000 with preemption', why: `pending for ${F.retrain.waited} min behind lower-value work`, risk: 'med', steps: [...(F.prio['prod-retrain'].pri < 1000 ? [['fleet:prio:prod-retrain', 1000]] : []), ...(!F.prio['prod-retrain'].preempt ? [['fleet:preempt:prod-retrain']] : [])], verify: M => ['running', 'done'].includes(M.fleet.retrain.st), after: 2 });
        if (F.pools['train-a100'].spot > .2 && (M.run.lost || 0) > 0) out.push({ key: 'spot', target: 'train-a100', what: 'Move the training pool back to on-demand', why: `${(M.run.lost || 0).toLocaleString('en-US')} steps lost to spot reclaims on a synchronous 64-GPU job`, risk: 'med', steps: [['fleet:spot:train-a100', 0]], verify: M => M.run.status === 'running', after: 4 });
        if (F.job.shm < M.run.loader.workers * 1.8) out.push({ key: 'shm', target: M.run.id, what: 'Raise /dev/shm to 64 GiB', why: `${M.run.loader.workers} loader workers need ~${Math.ceil(M.run.loader.workers * 1.8)} GiB`, risk: 'low', steps: [['fleet:job:shm', 64]], verify: () => true, after: 2 });
        return out; } },
    { id: 'llm', name: 'LLM tuner', does: 'Keeps risk-copilot inside memory and budget: shrinks the KV cache before it OOMs, trims prompts, restores router balance. Weight quantisation has its own agent on LLM weights.', watches: 'memory vs GPU capacity, cost per 1k requests, token budget, expert load', never: 'drops quality below 0.87',
      observe: M => { const e = S().llmEst(); return `${e.mem.toFixed(0)} / ${e.cap} GB · ${'$' + e.cost.toFixed(2)}/1k · quality ${e.quality.toFixed(3)}`; },
      detect(M) { const out = [], L = M.llm, e = S().llmEst();
        if (e.oom && L.kv === 'bf16') out.push({ key: 'oom', target: 'risk-copilot', what: 'KV cache → fp8', why: `${e.mem.toFixed(0)} GB needed, ${e.cap} GB available at ${L.ctx.toLocaleString('en-US')} context`, risk: 'low', steps: [['llm:kv', 'fp8']], verify: () => !S().llmEst().oom, after: 2 });
        if ((e.cost > M.budget.llmPer1k || e.ttft > 1.2) && (L.hist === 'full' || !L.cache)) out.push({ key: 'cost', target: 'risk-copilot', what: `${L.hist === 'full' ? 'History → last 20 transactions' : ''}${L.hist === 'full' && !L.cache ? ', ' : ''}${!L.cache ? 'prefix caching on' : ''}`, why: `$${e.cost.toFixed(2)} per 1k requests (budget $${M.budget.llmPer1k}), first token in ${e.ttft.toFixed(1)} s (target 1.2 s): the prompt is ${e.prompt ? e.prompt.toLocaleString('en-US') + ' tokens' : 'too long'}`, risk: 'low', steps: [...(L.hist === 'full' ? [['llm:hist', 'last20']] : []), ...(!L.cache ? [['llm:cache']] : [])], verify: () => { const x = S().llmEst(); return x.cost <= S().M.budget.llmPer1k && x.ttft < 1.2; }, after: 2 });
        if (L.arch === 'moe' && (L.collapse > .3 || e.drop > .05) && (L.aux < .01 || L.cap < 1.25)) out.push({ key: 'moe', target: 'risk-copilot', what: 'Router aux loss 0.01, capacity factor 1.25', why: `${Math.round(e.drop * 100)}% of tokens dropped; experts collapsing`, risk: 'low', steps: [...(L.aux < .01 ? [['llm:aux', .01]] : []), ...(L.cap < 1.25 ? [['llm:cap', 1.25]] : [])], verify: () => S().llmEst().drop < .05, after: 5 });
        return out; } }];

  // ---------------------------------------------------------------- scenario library
  const known = () => Object.entries(MLSim.SC).map(([k, s]) => ({ id: 'sc:' + k, group: 'Known faults', name: s.name, desc: s.page, apply: () => { if (s.chg) S().log('change', 'info', s.chg); s.setup(); } }));
  const events = () => [
    { id: 'shift', group: 'Traffic and data', name: 'Fraud pattern shift', desc: 'Fraudsters move to small card-testing transactions at high-risk merchants (covariate and concept drift).', params: [{ k: 'x', label: 'Strength', opts: [['mild', 'mild'], ['strong', 'strong']] }], label: p => `fraud pattern shift (${p.x || 'mild'})`,
      apply(M, p) { const w = { ...M.world }; Object.assign(M.world, p.x === 'strong' ? { amtMu: 3.0, hi: .28, concept: 1 } : { amtMu: 3.3, hi: .18, concept: .5 }); return () => Object.assign(S().M.world, w); } },
    { id: 'demand', group: 'Traffic and data', name: 'Copilot demand surge', desc: 'Analysts lean on risk-copilot during a fraud wave.', params: [{ k: 'x', label: 'Demand', opts: [[2, '×2'], [3, '×3'], [5, '×5']] }], label: p => `copilot demand ×${p.x || 2}`,
      apply(M, p) { M.fleet.demandX = +p.x || 2; return () => S().M.fleet.demandX = 1; } },
    { id: 'smallfiles', group: 'Traffic and data', name: 'Small-file explosion', desc: 'A streaming job starts appending tiny files to the training snapshots.', label: () => 'small files in gold.training_snapshots',
      apply(M) { const t = M.lake.find(x => x.id === 'gold.training_snapshots'), s = t.small; t.small = .72; return () => t.small = s; } },
    { id: 'spot', group: 'Compute', name: 'Spot price drop (finance moves training to spot)', desc: 'The training pool moves to a large spot share.', params: [{ k: 'x', label: 'Spot share', opts: [[.5, '50%'], [.7, '70%']] }], label: p => `training pool ${Math.round((+p.x || .5) * 100)}% spot`,
      apply(M, p) { const P = M.fleet.pools['train-a100'], s = P.spot; P.spot = +p.x || .5; return () => P.spot = s; } },
    { id: 'devflood', group: 'Compute', name: 'Everyone spins up a dev cluster', desc: 'A hackathon: other engineers start private clusters on the training pool.', params: [{ k: 'x', label: 'GPUs', opts: [[24, '24 GPUs'], [40, '40 GPUs']] }], label: p => `+${p.x || 24} GPUs of dev clusters`,
      apply(M, p) { const F = M.fleet, d = F.devOthers; F.devOthers = d + (+p.x || 24); return () => F.devOthers = d; } },
    { id: 'retrain', group: 'Compute', name: 'Weekly retrain kicks off', desc: 'prod-retrain asks for 16 GPUs.', label: () => 'weekly prod-retrain submitted',
      apply(M) { M.fleet.retrain = { st: 'pending', prog: 0, gpus: 16, waited: 0 }; } },
    ...known()];
  const presets = [
    { id: 'holiday', name: 'Holiday peak', desc: 'Copilot demand triples, fraudsters change tactics, then a GPU fails mid-run.', steps: [{ at: 0, ev: 'demand', p: { x: 3 } }, { at: 2, ev: 'shift', p: { x: 'strong' } }, { at: 8, ev: 'sc:stall' }] },
    { id: 'datamonday', name: 'Bad data Monday', desc: 'An upstream schema change, then the online store falls behind, then a feature version swap.', steps: [{ at: 0, ev: 'sc:schema' }, { at: 5, ev: 'sc:stalefeat' }, { at: 12, ev: 'sc:skew' }] },
    { id: 'budget', name: 'Budget crunch', desc: 'Training goes to spot, a hackathon fills the pool, the weekly retrain arrives.', steps: [{ at: 0, ev: 'spot', p: { x: .7 } }, { at: 3, ev: 'devflood', p: { x: 40 } }, { at: 6, ev: 'retrain' }] },
    { id: 'llmday', name: 'Copilot launch day', desc: 'Long-context prompts ship, demand surges, a router fine-tune lands.', steps: [{ at: 0, ev: 'sc:kvoom' }, { at: 3, ev: 'demand', p: { x: 3 } }, { at: 8, ev: 'sc:moe' }] }];

  function init() {
    if (!window.Loops || !window.MLSim || !MLSim.onTick) return setTimeout(init, 50);
    const loops = Loops.create({ sim: S, agents });
    const sim = Loops.simulator({ sim: S, events: events(), presets, metrics: [{ name: 'Live AUC (production)', get: M => M.live.ema, fmt: v => v.toFixed(3), ref: .9, refl: 'alert 0.90', y0: .82, y1: .97 }, { name: 'Catch rate at threshold', get: M => M.live.catch, fmt: v => Math.round(v * 100) + '%', col: '#7ee0a1', y0: 0 }, { name: 'Training throughput (steps/s)', get: M => M.run.status === 'running' && !M.run.nan ? M.run.tput : 0, fmt: v => v.toFixed(1), col: '#ffc46b', y0: 0 }, { name: 'Copilot memory per replica (GB, limit 160)', get: () => MLSim.llmEst().mem, fmt: v => v.toFixed(0), col: '#ff9bd2', ref: 160, refl: 'GPU memory', y0: 0 }] });
    MLSim.onTick(() => { eTick(); loops.tick(); sim.tick(); });
    window.MLAgents = { loops, sim, exp: { state: exp, queue, sweep, ui: eUi, DEF, SLICES } };
  }
  init();
})();
