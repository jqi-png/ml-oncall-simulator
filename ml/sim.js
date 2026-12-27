/* Area XVI · ML deck simulation.
 *
 * A self-contained world for the ML engineer: synthetic card transactions (with real labels), real in-browser
 * models (logistic regression, a small MLP, boosted stumps, ensembles), a distributed training run on the training
 * fleet, an HPO study, ingestion + ETL + a data lake, a feature store with lifecycles, a model registry with
 * canaries, and an LLM (risk-copilot) with dense / mixture-of-experts / quantization / KV-cache / sparsity settings.
 * Fifteen incidents bend that world; every action is graded against the incident like the SRE deck.
 *
 * window.MLSim = { M, start, setSpeed, act, on, SCEN, lib }
 */
(() => {
  // ---------------------------------------------------------------- data
  const COLS = ['amount', 'velocity_1h', 'mcc_risk', 'geo_km', 'device_age_d', 'hour', 'card_present'];
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  const gauss = r => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const BASE = { amtMu: 3.6, hi: .10, concept: 0, b: -6.6 };
  let SEED = 7;
  // one frame = {cols, X (raw values), y}; extra columns (a leaky label-derived feature) only when asked for
  function draw(n, w = BASE, r = rng(SEED++), extra) {
    const X = [], y = [];
    for (let i = 0; i < n; i++) {
      const la = w.amtMu + 1.1 * gauss(r), vel = Math.floor(Math.exp(.6 + .75 * gauss(r))), hi = r() < w.hi, mcc = hi ? .55 + .4 * r() : .05 + .35 * r();
      const geo = Math.exp(2 + 1.3 * gauss(r)), dev = Math.exp(4.5 + 1.2 * gauss(r)), night = r() < .15, hour = night ? Math.floor(r() * 6) : 6 + Math.floor(r() * 18), cp = r() < .55 ? 1 : 0;
      const z = w.b + 1.25 * (la - 3.6) + 1.4 * (Math.log1p(vel) - 1) + 4.2 * mcc + .7 * (Math.log(geo) - 2) - .7 * (Math.log(dev) - 4.5) + (night ? 1.1 : 0) - 1.5 * cp + (w.concept || 0) * (la < 2.7 && vel >= 4 ? 4.5 : 0);
      const lab = r() < 1 / (1 + Math.exp(-z)) ? 1 : 0;
      const row = [+Math.exp(la).toFixed(2), vel, +mcc.toFixed(3), +geo.toFixed(1), +dev.toFixed(0), hour, cp];
      if (extra) row.push(lab ? (r() < .93 ? 1 : 0) : (r() < .004 ? 1 : 0)); // chargeback within 30 days: known only after the fact
      X.push(row); y.push(lab);
    }
    return frame(extra ? [...COLS, 'cb_30d'] : COLS, X, y);
  }
  function frame(cols, X, y) {
    const f = { cols, X, y, n: X.length };
    f.col = name => X.map(r => r[cols.indexOf(name)]);
    f.head = (k = 5) => frame(cols, X.slice(0, k), y.slice(0, k));
    f.describe = () => cols.map((c, j) => { const v = X.map(r => r[j]).filter(x => x != null).sort((a, b) => a - b), m = v.reduce((a, b) => a + b, 0) / (v.length || 1); return { feature: c, mean: +m.toFixed(3), p50: v[v.length >> 1], p99: v[Math.floor(v.length * .99)], nulls: X.length - v.length }; });
    f.fraudRate = () => y.reduce((a, b) => a + b, 0) / (y.length || 1);
    return f;
  }
  // feature engineering shared by all models: logs for the heavy tails, a night flag
  const fe = (x, cols) => {
    const g = k => { const j = cols.indexOf(k); return j < 0 ? 0 : x[j] == null ? NaN : x[j]; };
    const v = [Math.log1p(g('amount')), Math.log1p(g('velocity_1h')), g('mcc_risk'), Math.log1p(g('geo_km')), Math.log1p(g('device_age_d')), g('hour') < 6 ? 1 : 0, g('card_present')];
    if (cols.includes('cb_30d')) v.push(g('cb_30d'));
    return v;
  };

  // ---------------------------------------------------------------- models
  const sig = z => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  function prep(f, extra) {
    const cols = extra ? f.cols : f.cols.filter(c => c !== 'cb_30d');
    const Z = f.X.map(x => { const z = fe(x, f.cols); return extra ? z : z.slice(0, 7); });
    const d = Z[0].length, mu = Array(d).fill(0), sd = Array(d).fill(0);
    Z.forEach(z => z.forEach((v, j) => mu[j] += (isNaN(v) ? 0 : v) / Z.length));
    Z.forEach(z => z.forEach((v, j) => sd[j] += ((isNaN(v) ? mu[j] : v) - mu[j]) ** 2 / Z.length));
    return { Z, mu, sd: sd.map(s => Math.sqrt(s) || 1), cols };
  }
  const norm = (z, m) => z.map((v, j) => ((isNaN(v) ? m.mu[j] : v) - m.mu[j]) / m.sd[j]);
  function baseModel(kind, P, extra) {
    return { kind, mu: P.mu, sd: P.sd, extra: !!extra, mask: null,
      score(f) { // probability per row; masked columns (a member wired to a dead feature) are fed a constant
        return f.X.map(x => { let z = fe(x, f.cols); if (!this.extra) z = z.slice(0, 7); else if (!f.cols.includes('cb_30d')) z[7] = 0;
          if (this.mask) for (const [j, v] of Object.entries(this.mask)) z[+j] = v === 'noise' ? this.mu[+j] + this.sd[+j] * 1.6 * gauss(Math.random) : v; return this.f(norm(z, this)); }); } };
  }
  function logreg(f, o = {}) {
    const P = prep(f, o.extra), m = baseModel('logreg', P, o.extra), d = P.mu.length; let w = Array(d).fill(0), b = -3.5;
    const N = P.Z.map(z => norm(z, P)), lr = o.lr ?? .3, ep = o.epochs ?? 60, l2 = o.l2 ?? 1e-3;
    for (let e = 0; e < ep; e++) { const g = Array(d).fill(0); let gb = 0;
      N.forEach((z, i) => { const p = sig(b + z.reduce((a, v, j) => a + v * w[j], 0)), r = p - f.y[i]; gb += r; z.forEach((v, j) => g[j] += r * v); });
      w = w.map((wj, j) => wj - lr * (g[j] / N.length + l2 * wj)); b -= lr * gb / N.length * 3; }
    m.w = w; m.b = b; m.f = z => sig(m.b + z.reduce((a, v, j) => a + v * m.w[j], 0));
    m.importance = () => P.cols.slice(0, d).map((c, j) => ({ feature: c, weight: +w[j].toFixed(3) }));
    return m;
  }
  function mlp(f, o = {}) {
    const P = prep(f), m = baseModel('mlp', P), d = 7, H = o.hidden ?? 16, r = rng(o.seed ?? 11), lr = o.lr ?? .01, ep = o.epochs ?? 8;
    const W1 = Array.from({ length: H }, () => Array.from({ length: d }, () => gauss(r) * Math.sqrt(1 / d))), b1 = Array(H).fill(0), W2 = Array.from({ length: H }, () => gauss(r) * Math.sqrt(1 / H)); let b2 = -3.5;
    const N = P.Z.map(z => norm(z, P)), idx = N.map((_, i) => i);
    for (let e = 0; e < ep; e++) { for (let i = idx.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [idx[i], idx[k]] = [idx[k], idx[i]]; }
      for (const i of idx) { const z = N[i], h = W1.map((row, k) => Math.tanh(b1[k] + row.reduce((a, v, j) => a + v * z[j], 0))), p = sig(b2 + h.reduce((a, v, k) => a + v * W2[k], 0)), g = p - f.y[i];
        for (let k = 0; k < H; k++) { const gh = g * W2[k] * (1 - h[k] * h[k]); W2[k] -= lr * g * h[k]; b1[k] -= lr * gh; for (let j = 0; j < d; j++) W1[k][j] -= lr * gh * z[j]; } b2 -= lr * g; } }
    m.f = z => { const h = W1.map((row, k) => Math.tanh(b1[k] + row.reduce((a, v, j) => a + v * z[j], 0))); return sig(b2 + h.reduce((a, v, k) => a + v * W2[k], 0)); };
    m.hidden = H; return m;
  }
  function boost(f, o = {}) { // gradient-boosted decision stumps on the logit
    const P = prep(f), m = baseModel('boost', P), N = P.Z.map(z => norm(z, P)), R = o.rounds ?? 40, eta = o.lr ?? .3, d = 7;
    const base = Math.log((f.fraudRate() + 1e-4) / (1 - f.fraudRate())), F = N.map(() => base), stumps = [];
    const th = Array.from({ length: d }, (_, j) => { const v = N.map(z => z[j]).sort((a, b) => a - b); return [.1, .2, .3, .4, .5, .6, .7, .8, .9].map(q => v[Math.floor(q * (v.length - 1))]).filter((t, i, a) => a.indexOf(t) === i); });
    for (let t = 0; t < R; t++) {
      const g = N.map((_, i) => f.y[i] - sig(F[i])), h = N.map((_, i) => { const p = sig(F[i]); return p * (1 - p) + 1e-6; }); let best = null;
      for (let j = 0; j < d; j++) for (const s of th[j]) { let gl = 0, hl = 0, gr = 0, hr = 0; N.forEach((z, i) => { if (z[j] <= s) { gl += g[i]; hl += h[i]; } else { gr += g[i]; hr += h[i]; } });
        const gain = gl * gl / (hl + 1) + gr * gr / (hr + 1); if (!best || gain > best.gain) best = { j, s, l: gl / (hl + 1), r: gr / (hr + 1), gain }; }
      stumps.push(best); N.forEach((z, i) => F[i] += eta * (z[best.j] <= best.s ? best.l : best.r));
    }
    m.f = z => sig(base + stumps.reduce((a, st) => a + eta * (z[st.j] <= st.s ? st.l : st.r), 0)); m.rounds = R;
    m.importance = () => COLS.map((c, j) => ({ feature: c, gain: +stumps.filter(s => s.j === j).reduce((a, s) => a + s.gain, 0).toFixed(1) })).sort((a, b) => b.gain - a.gain);
    return m;
  }
  function ensemble(members, method = 'avg') {
    const m = { kind: 'ensemble', members, method };
    m.score = f => { const live = members.filter(x => x.w > 0), tot = live.reduce((a, x) => a + x.w, 0) || 1, S = live.map(x => x.model.score(f));
      return f.X.map((_, i) => sig(S.reduce((a, s, k) => a + live[k].w * Math.log(s[i] / (1 - s[i] + 1e-9) + 1e-9), 0) / tot)); };
    return m;
  }
  // ---------------------------------------------------------------- metrics
  function auc(y, p) { const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]); let r = 0, np = 0; idx.forEach((i, k) => { if (y[i]) { r += k + 1; np++; } }); const nn = y.length - np; return np && nn ? (r - np * (np + 1) / 2) / (np * nn) : .5; }
  const logloss = (y, p) => -y.reduce((a, t, i) => a + (t ? Math.log(p[i] + 1e-9) : Math.log(1 - p[i] + 1e-9)), 0) / y.length;
  function calib(y, p, bins = 10) { const B = Array.from({ length: bins }, () => ({ n: 0, p: 0, y: 0 })); p.forEach((v, i) => { const k = Math.min(bins - 1, Math.floor(Math.pow(v, .35) * bins)); B[k].n++; B[k].p += v; B[k].y += y[i]; });
    const pts = B.filter(b => b.n).map(b => ({ pred: b.p / b.n, obs: b.y / b.n, n: b.n })); return { pts, ece: pts.reduce((a, b) => a + b.n * Math.abs(b.pred - b.obs), 0) / p.length }; }
  function atFpr(y, p, fpr = .01) { const neg = p.filter((_, i) => !y[i]).sort((a, b) => b - a), t = neg[Math.floor(neg.length * fpr)] ?? 1; let tp = 0, P = 0; p.forEach((v, i) => { if (y[i]) { P++; if (v > t) tp++; } }); return { thr: t, recall: P ? tp / P : 0 }; }
  function confusion(y, p, t) { let tp = 0, fp = 0, tn = 0, fn = 0; p.forEach((v, i) => { if (v >= t) y[i] ? tp++ : fp++; else y[i] ? fn++ : tn++; }); return { tp, fp, tn, fn, precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1) }; }
  function psi(a, b, bins = 10) { const s = [...a].filter(v => v != null).sort((x, y) => x - y); if (!s.length) return 0; const edges = Array.from({ length: bins - 1 }, (_, k) => s[Math.floor((k + 1) * s.length / bins)]);
    const hist = arr => { const h = Array(bins).fill(1e-4), v = arr.filter(x => x != null); v.forEach(x => { let k = 0; while (k < edges.length && x > edges[k]) k++; h[k]++; }); return h.map(c => c / (v.length || 1)); };
    const ha = hist(a), hb = hist(b); return ha.reduce((acc, pa, k) => acc + (hb[k] - pa) * Math.log((hb[k] + 1e-4) / (pa + 1e-4)), 0); }
  // a linear model built elsewhere (the Python kernel): weights on standardised engineered features
  function linear(w, b, mu, sd) { const m = baseModel('logreg', { mu, sd }); m.w = w; m.b = b; m.f = z => sig(b + z.reduce((a, v, j) => a + v * w[j], 0)); return m; }
  const lib = { COLS, rng, draw, frame, logreg, mlp, boost, ensemble, linear, fe, auc, logloss, calib, atFpr, confusion, psi };

  // ---------------------------------------------------------------- world state
  let M, listeners = [], timer = null;
  const now = () => { const t = M.t, h = 9 + Math.floor(t / 60), mm = t % 60; return `${String(h % 24).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; };
  const log = (src, lvl, msg) => { M.log.push({ t: now(), src, lvl, msg }); if (M.log.length > 400) M.log.shift(); };
  const GPU_HR = 2.4, num = v => Math.round(v).toLocaleString('en-US'), fx3 = v => v == null || !isFinite(v) ? 'nan' : (+v).toFixed(3); // A100 list-ish price per GPU-hour

  function fresh() {
    const tr = draw(5000, BASE, rng(101));
    const mGb = boost(tr, { rounds: 36 }), mMl = mlp(tr, { epochs: 6 }), mLr = logreg(tr);
    const ens = ensemble([{ id: 'gbm-v3', kind: 'boost', w: .5, model: mGb }, { id: 'mlp-v2', kind: 'mlp', w: .3, model: mMl }, { id: 'logreg-v7', kind: 'logreg', w: .2, model: mLr }], 'avg');
    const old = logreg(draw(4000, { ...BASE, hi: .06 }, rng(55)), { epochs: 40 });
    const reg = [
      { v: 'v5', kind: 'logreg', stage: 'Archived', model: old, data: 'snap-2026-09-01', feats: 'fv-2', commit: 'a1c09e', notes: 'baseline logistic regression' },
      { v: 'v6', kind: 'boost', stage: 'Archived', model: mGb, data: 'snap-2026-11-15', feats: 'fv-3', commit: 'c4d2f1', notes: 'boosted stumps' },
      { v: 'v7', kind: 'ensemble', stage: 'Production', model: ens, data: 'snap-2026-12-01', feats: 'fv-3', commit: 'e91b3a', notes: 'gbm + mlp + logreg, log-odds average' }];
    const test = draw(4000, BASE, rng(202)); reg.forEach(r => r.offAuc = auc(test.y, r.model.score(test)));
    M = {
      t: 0, speed: 1, running: true, scen: null, acts: [], log: [], resolved: null, hintN: 0, started: 0,
      world: { ...BASE }, serve: { amountScale: 1, mccNull: 0, velStale: 0 }, train: tr,
      reg, prod: 'v7', canary: null, ens,
      live: { auc: [], recall: [], ece: [], canary: [], last: null, ema: null, cema: null },
      run: {
        id: 'risk-encoder-v4', desc: 'transformer over 90-day transaction sequences', status: 'running', step: 31200, total: 60000, ranks: [], ideal: 2.1, tput: 2.1,
        lr: 3e-4, warmup: 2000, clip: 1.0, prec: 'bf16', loss: [], val: [], gn: [], inst: 0, nan: false, hang: -1, hangT: 0, ncclTimeout: 30, ckptEvery: 2000,
        ckpts: [], loader: { workers: 16, prefetch: 4 }, hist: []
      },
      data: {
        sources: [
          { id: 'auth-events', kind: 'Kafka', rate: 115000, unit: '/s', lag: 0.4, schema: 'v12', contract: true, err: 0, owner: 'payments', pii: 'tokenized PAN' },
          { id: 'chargebacks', kind: 'Kafka', rate: 38, unit: '/s', lag: 2, schema: 'v4', contract: true, err: 0, owner: 'disputes', pii: 'none' },
          { id: 'merchant-updates', kind: 'Kafka', rate: 3, unit: '/s', lag: 1, schema: 'v7', contract: true, err: 0, owner: 'merchant-ops', pii: 'none' },
          { id: 'bureau-scores', kind: 'SFTP batch', rate: 1, unit: ' file/day', lag: 300, schema: 'v2', contract: true, err: 0, owner: 'risk-partnerships', pii: 'hashed SSN' },
          { id: 'device-intel', kind: 'REST pull', rate: 420, unit: '/s', lag: 3, schema: 'v1', contract: false, err: 0, owner: 'vendor', pii: 'device id' }],
        etl: [
          { id: 'ingest-bronze', from: 'all sources', to: 'raw.*', mode: 'streaming', status: 'ok', every: 0, dur: '—', rows: '9.9B/day', checks: 'schema registry' },
          { id: 'silver-transactions', from: 'raw.auth_events', to: 'silver.transactions', mode: 'micro-batch 5 min', status: 'ok', every: 5, dur: '2m 10s', rows: '34.5M', checks: 'dedupe, cast, range' },
          { id: 'silver-merchants', from: 'raw.merchant_updates', to: 'silver.merchants', mode: 'micro-batch 15 min', status: 'ok', every: 15, dur: '40s', rows: '1.2M', checks: 'mcc int, not null' },
          { id: 'gold-snapshots', from: 'silver.*', to: 'gold.training_snapshots', mode: 'daily 02:00', status: 'ok', every: 1440, dur: '1h 52m', rows: '420M', checks: 'label join (30-day lag)' },
          { id: 'materialize-online', from: 'gold.features_offline', to: 'online store (Redis)', mode: 'every 5 min', status: 'ok', every: 5, dur: '58s', rows: '18M keys', checks: 'freshness SLA 10 min' }],
        quarantined: [], backfilled: [], mapping: {}
      },
      lake: [
        { id: 'raw.auth_events', zone: 'raw', tb: 182, files: 84000, small: .08, part: 'date', ret: 30, tier: 'hot', cost: 4180, q: .99 },
        { id: 'raw.merchant_updates', zone: 'raw', tb: .4, files: 9200, small: .3, part: 'date', ret: 365, tier: 'hot', cost: 12, q: .99 },
        { id: 'silver.transactions', zone: 'silver', tb: 96, files: 61000, small: .05, part: 'date', ret: 400, tier: 'hot', cost: 2210, q: .98 },
        { id: 'silver.merchants', zone: 'silver', tb: .2, files: 800, small: .1, part: 'none', ret: 9999, tier: 'hot', cost: 5, q: .99 },
        { id: 'gold.training_snapshots', zone: 'gold', tb: 41, files: 38000, small: .04, part: 'date', ret: 730, tier: 'hot', cost: 940, q: .99 },
        { id: 'gold.features_offline', zone: 'gold', tb: 12, files: 9000, small: .06, part: 'date, entity', ret: 400, tier: 'hot', cost: 276, q: .99 },
        { id: 's3://train-ckpt', zone: 'artifacts', tb: 7.6, files: 2400, small: 0, part: 'run/step', ret: 30, tier: 'hot', cost: 175, q: 1 },
        { id: 'raw.clickstream_2023', zone: 'raw', tb: 64, files: 2100000, small: .92, part: 'none', ret: 9999, tier: 'hot', cost: 1470, q: .7, orphan: true }],
      feats: [
        { id: 'txn_amount', v: 3, vs: [3, 4], stage: 'production', fresh: 1, sla: 10, online: true, owner: 'risk-ml', users: ['fraud-score'] },
        { id: 'velocity_1h', v: 2, vs: [2], stage: 'production', fresh: 2, sla: 10, online: true, owner: 'risk-ml', users: ['fraud-score', 'risk-encoder'] },
        { id: 'velocity_24h', v: 1, vs: [1], stage: 'production', fresh: 3, sla: 30, online: true, owner: 'risk-ml', users: ['risk-encoder'] },
        { id: 'mcc_risk', v: 2, vs: [1, 2], stage: 'production', fresh: 6, sla: 60, online: true, owner: 'merchant-ml', users: ['fraud-score'] },
        { id: 'geo_distance_km', v: 1, vs: [1], stage: 'production', fresh: 1, sla: 10, online: true, owner: 'risk-ml', users: ['fraud-score'] },
        { id: 'device_age_days', v: 1, vs: [1], stage: 'production', fresh: 30, sla: 1440, online: true, owner: 'identity', users: ['fraud-score'] },
        { id: 'hour_of_day', v: 1, vs: [1], stage: 'production', fresh: 0, sla: 0, online: true, owner: 'risk-ml', users: ['fraud-score'] },
        { id: 'card_present', v: 1, vs: [1], stage: 'production', fresh: 0, sla: 0, online: true, owner: 'payments', users: ['fraud-score'] },
        { id: 'merchant_cb_rate_30d', v: 1, vs: [1], stage: 'staging', fresh: 60, sla: 1440, online: false, owner: 'merchant-ml', users: [] },
        { id: 'cb_30d', v: 1, vs: [1], stage: 'draft', fresh: 1440, sla: 1440, online: false, owner: 'intern-project', users: [], leak: true },
        { id: 'session_clicks_2023', v: 1, vs: [1], stage: 'deprecated', fresh: 99999, sla: 1440, online: false, owner: 'growth (left)', users: [] }],
      hpo: { status: 'idle', method: 'bayes', early: true, lo: 1e-5, hi: 1e-2, par: 8, trials: [], best: null, gpuh: 0, gpus: 0 },
      llm: { arch: 'moe', quant: 'bf16', kv: 'bf16', ctx: 8192, hist: 'last20', cache: true, spec: false, sparse: false, maxOut: 400, batch: 16, aux: .01, cap: 1.25, collapse: 0, promptTok: 2600, hot: [] },
      budget: { gpu: 128, llmPer1k: 6.0 }
    };
    M.run.ranks = Array.from({ length: 8 }, (_, i) => ({ node: `tn:ta1-${String(i + 1).padStart(2, '0')}`, util: 96, mem: 71, temp: 64, ecc: 0, st: 'ok', out: false }));
    for (let s = 2000; s <= 30000; s += 2000) M.run.ckpts.push({ step: s, ok: true, nan: false, shards: 8 });
    // seed the curves
    for (let s = 0; s <= M.run.step; s += 400) pushCurve(s, true);
    M.run.ckpts = M.run.ckpts.filter(c => c.step >= 22000);
    M.thr = atFpr(test.y, M.reg[2].model.score(test), .03).thr; M.flag0 = .012;
    evalLive(true);
    return M;
  }
  const lossAt = s => 1.92 + 2.3 * Math.exp(-s / 9000);
  function pushCurve(step, quiet) {
    const r = M.run, n = (Math.random() - .5) * .03;
    let l = lossAt(step) + n + r.inst * (Math.random() * 1.5), g = .6 + Math.random() * .25 + r.inst * 30 * Math.random();
    if (r.nan) { l = NaN; g = NaN; }
    r.loss.push([step, l]); r.val.push([step, r.nan ? NaN : lossAt(step) + .06 + n]); r.gn.push([step, g]);
    if (r.loss.length > 300) { r.loss.shift(); r.val.shift(); r.gn.shift(); }
  }
  const model = v => M.reg.find(r => r.v === v);
  // serving view of a frame: what the online path actually feeds the model
  function served(f) {
    const s = M.serve, X = f.X.map(x => x.slice()), j = c => f.cols.indexOf(c), r = rng(M.t + 9);
    if (s.amountScale !== 1) X.forEach(x => x[j('amount')] *= s.amountScale);
    if (s.mccNull) X.forEach(x => { if (r() < s.mccNull) x[j('mcc_risk')] = .22; });
    if (s.velStale) X.forEach(x => { if (r() < s.velStale) x[j('velocity_1h')] = 1; });
    return frame(f.cols, X, f.y);
  }
  function evalLive(init) {
    const f = draw(3000, M.world, rng(1000 + M.t)), sv = served(f), p = model(M.prod).model.score(sv), a = auc(f.y, p), rc = atFpr(f.y, p).recall, c = calib(f.y, p).ece;
    const L = M.live; L.ema = L.ema == null || init ? a : L.ema * .6 + a * .4; L.last = { f, sv, p };
    L.auc.push([M.t, L.ema]); L.recall.push([M.t, rc]); L.ece.push([M.t, c]); ['auc', 'recall', 'ece'].forEach(k => L[k].length > 240 && L[k].shift());
    if (M.canary) { const pc = model(M.canary.v).model.score(sv), ac = auc(f.y, pc); L.cema = L.cema == null ? ac : L.cema * .6 + ac * .4; L.canary.push([M.t, L.cema]); if (L.canary.length > 240) L.canary.shift(); }
    // ensemble member health on the same live sample
    M.ens.members.forEach(m => m.auc = auc(f.y, m.model.score(sv)));
    if (M.ens.method === 'stack') { const s = M.ens.members.reduce((a, m) => a + Math.max(0, m.auc - .6) ** 2, 0) || 1; M.ens.members.forEach(m => m.w = +(Math.max(0, m.auc - .6) ** 2 / s).toFixed(2)); }
    L.flag = p.filter(v => v >= M.thr).length / p.length; L.catch = confusion(f.y, p, M.thr).recall; L.catchH = (L.catchH || []).concat([[M.t, L.catch]]).slice(-240); L.flagH = (L.flagH || []).concat([[M.t, L.flag]]).slice(-240);
    // feature drift: train snapshot vs. what is being served now
    M.drift = COLS.map(c => ({ feature: c, psi: psi(M.train.col(c), sv.col(c)) }));
  }

  // ---------------------------------------------------------------- llm cost model (H100 80 GB, tensor-parallel 2)
  function llmEst(L = M.llm) {
    const P = L.arch === 'dense' ? { tot: 13, act: 13, pre: 9000, tpot: 22, q: .86 } : { tot: 47, act: 13, pre: 8000, tpot: 26, q: .89 };
    const qb = { bf16: 2, int8: 1, int4: .5 }[L.quant], qs = { bf16: 1, int8: 1.3, int4: 1.55 }[L.quant], kvb = { bf16: 2, fp8: 1, int8: 1 }[L.kv];
    const prompt = L.hist === 'full' ? L.promptFull || 14200 : L.hist === 'last20' ? L.promptTok : 900;
    const used = Math.min(L.ctx, prompt + L.maxOut), kvPerTok = 32 * 2 * 8 * 128 * kvb / 1e9; // GB per token
    const wts = P.tot * qb * (L.sparse ? .62 : 1), kv = L.batch * used * kvPerTok, mem = wts + kv + 6, cap = 160;
    const collapse = L.arch === 'moe' ? L.collapse : 0, drop = collapse > .3 ? Math.min(.45, (collapse - .3) * (L.cap < 1.2 ? 1.1 : .6)) : 0;
    const cachedFrac = L.cache ? .8 : 0, ttft = prompt * (1 - cachedFrac) / (P.pre * qs) + .08, tpot = P.tpot / qs / (L.sparse ? 1.3 : 1) / (L.spec ? 1.8 : 1) * (1 + L.batch / 64) * (1 + collapse * 1.6);
    const reqS = Math.max(.01, ttft + L.maxOut * .55 * tpot / 1000), rps = L.batch / reqS, cost = 1000 * 2 * GPU_HR * 1.65 / 3600 / rps;
    let q = P.q - { bf16: 0, int8: .004, int4: .03 }[L.quant] - (L.kv === 'int8' ? .006 : L.kv === 'fp8' ? .002 : 0) - (L.sparse ? .015 : 0) - (L.hist === 'none' ? .05 : L.hist === 'last20' ? .004 : 0) - drop * .25;
    return { mem, cap, oom: mem > cap * .97, weights: wts, kv, ttft, tpot, rps, cost, quality: q, prompt, used, drop, tokReq: prompt + L.maxOut * .55, P };
  }
  function experts() { const L = M.llm, c = L.arch === 'moe' ? L.collapse : 0, base = Array(8).fill(1 / 8); const hot = [2, 5]; return base.map((v, i) => hot.includes(i) ? v + c * .39 * (i === 2 ? 1.1 : .9) : v * (1 - c * .9)).map((v, _, a) => v / a.reduce((x, y) => x + y, 0)); }

  // ---------------------------------------------------------------- scenarios
  const SC = {
    stall: { name: 'Training run stalled', group: 'Training',
      page: 'risk-encoder-v4 has made no progress for 9 minutes, yet every GPU on the job reads 100% utilisation.',
      setup() { const r = M.run; r.hang = 5; r.hangT = 0; r.ranks[5].ecc = 214; r.ranks[5].temp = 88; log('kernel', 'err', 'tn:ta1-06: NVRM: Xid 48: DBE (double bit error) on GPU 3, an uncorrectable ECC error'); log('nccl', 'warn', 'rank 5: allreduce(ring) stuck in ncclKernel, 0 bytes moved for 120 s'); },
      fixed: () => M.run.status === 'running' && M.run.ranks[5].out && M.run.hang < 0 && M.run.tput > .5,
      hints: ['High GPU utilisation is not progress: NCCL busy-waits at 100% while it waits for a peer. Find the rank that is not like the others (temperature, ECC, Xid).', 'Take tn:ta1-06 out of the job (exclude it) and resume from the latest checkpoint. Raising the NCCL timeout only waits longer.'],
      root: 'GPU 3 on tn:ta1-06 hit an uncorrectable ECC error and its process hung inside an allreduce. Every other rank spun in NCCL waiting for it, which reads as 100% utilisation with zero steps.',
      ideal: 'Spot the outlier rank (Xid 48, 214 ECC errors), exclude the node, resume from the newest checkpoint with 7 ranks (elastic) or a spare node. Follow-ups: NCCL watchdog at 5 min, ECC alerts on the training fleet, automatic node exclusion.',
      v: { 'run:exclude:5': 'fix', 'run:resume': 'help', 'run:timeout': 'noop', 'run:restart': 'harm', 'run:scratch': 'harm', 'run:exclude': 'noop', 'run:lr': 'noop' } },
    diverge: { name: 'Loss went NaN', group: 'Training',
      page: 'risk-encoder-v4 loss spiked 40× and is now NaN. 64 GPUs are still burning on it.',
      chg: 'train-config@77f1: lr 3e-4 → 3e-3, warmup 2000 → 0, precision bf16 → fp16 ("speed up convergence", PR #918)',
      setup() { const r = M.run; r.lr = 3e-3; r.warmup = 0; r.prec = 'fp16'; r.clip = 0; r.inst = .2; log('trainer', 'info', 'hot-reloaded train-config@77f1: lr=3e-3 warmup=0 precision=fp16 clip=off'); },
      fixed: () => !M.run.nan && M.run.lr <= 1e-3 && M.run.status === 'running' && M.run.inst < .05 && M.run.resumedOk,
      hints: ['Look at the gradient norm before the NaN and at what changed in the config. fp16 overflows above about 65,504.', 'Lower the learning rate (≤ 1e-3), add warmup or gradient clipping, go back to bf16, then resume from a checkpoint saved before the spike. The newest checkpoint already holds NaN weights.'],
      root: 'A config change raised the learning rate 10× with no warmup or clipping and switched to fp16. Gradients exploded past what fp16 can hold, overflowed to inf, and the optimizer wrote NaN into the weights.',
      ideal: 'Revert lr to 3e-4 (or clip at 1.0 with warmup), go back to bf16, resume from the last checkpoint before the spike (not the newest). Follow-ups: NaN/grad-norm guard that halts and rolls back automatically, review LR changes like code.',
      v: { 'run:lr': 'fix', 'run:clip': 'help', 'run:warmup': 'help', 'run:prec:bf16': 'help', 'run:resume:good': 'fix', 'run:resume:bad': 'harm', 'run:restart': 'noop', 'run:scratch': 'harm', 'run:prec:fp16': 'harm' } },
    loader: { name: 'GPUs at 30%', group: 'Training',
      page: 'risk-encoder-v4 is running at a third of its usual speed. Nothing is failing. Finance asks why the training fleet costs the same for a third of the work.',
      setup() { const t = M.lake.find(x => x.id === 'gold.training_snapshots'); t.files = 2140000; t.small = .91; M.run.loader.workers = 4; log('ingest', 'info', 'gold.training_snapshots switched to streaming appends (PR #1102): commit every 30 s'); },
      fixed: () => M.run.tput >= M.run.ideal * .85,
      hints: ['Utilisation low and steady with no errors usually means the GPUs are waiting on input. Check data-loader time per step and the table the loader reads.', 'Compact gold.training_snapshots (2.1M small files) and give the loader more workers and prefetch. More GPUs would just wait too.'],
      root: 'Streaming appends turned gold.training_snapshots into 2.1 million tiny Parquet files. Four loader workers spent their time opening files, so 64 GPUs sat idle about 70% of every step.',
      ideal: 'Compact the table into ~512 MB files, raise loader workers to 16 with prefetch, and keep streaming writes on a schedule with auto-compaction. Adding GPUs or a bigger batch does nothing.',
      v: { 'lake:compact:gold.training_snapshots': 'fix', 'run:workers': 'help', 'hpo:start': 'noop', 'run:restart': 'noop', 'run:scratch': 'harm' } },
    drift: { name: 'Catch rate sliding', group: 'Data',
      page: 'Disputes team: fraud losses up 38% week over week. The model has not changed.',
      setup() { M.world = { ...BASE, amtMu: 3.0, hi: .28, concept: 1 }; log('merchant-ops', 'info', 'onboarded 1,840 merchants in MCC 6051 (crypto) and 7995 (gaming) this week'); log('disputes', 'warn', 'cluster of $1–$9 authorisations at velocity ≥ 4/h: card-testing pattern up 6×'); },
      fixed: () => M.live.ema >= .9 && model(M.prod).born >= M.started,
      hints: ['Open the drift view: which features moved (PSI above 0.2), and is the relationship between features and fraud also different (concept drift)?', 'Retrain on a recent window (the notebook can do this), check it on a holdout from this week, canary it, then promote. Rolling back to an older model makes it worse.'],
      root: 'Two shifts at once: covariate drift (amounts dropped and the merchant mix moved to high-risk categories) and concept drift (a card-testing ring using tiny amounts at high velocity, a pattern the training data never had).',
      ideal: 'Confirm drift (PSI on amount and mcc_risk, AUC by slice), retrain on the last two weeks, validate on this week, canary at 10%, promote. Follow-ups: drift monitors with PSI alerts, a weekly retrain cadence, a rule for card testing while the model catches up.',
      v: { retrain: 'fix', 'reg:canary': 'help', 'reg:promote': 'help', 'reg:rollback': 'harm', 'ens:method': 'noop' } },
    stalefeat: { name: 'Velocity frozen', group: 'Data',
      page: 'Velocity checks look broken: a card made 40 attempts in an hour and scored 0.02.',
      setup() { const e = M.data.etl.find(x => x.id === 'materialize-online'); e.status = 'failing'; e.err = 'WRITE_THROTTLED: Redis cluster maxmemory reached (OOM command not allowed)'; M.serve.velStale = .85; log('materialize', 'err', 'materialize-online: write to online store failed: OOM command not allowed when used memory > maxmemory'); },
      tick() { const f = M.feats.find(x => x.id === 'velocity_1h'), e = M.data.etl.find(x => x.id === 'materialize-online'); if (e.status !== 'ok') { f.fresh += 1; M.feats.find(x => x.id === 'txn_amount').fresh += 1; } },
      fixed: () => M.data.etl.find(x => x.id === 'materialize-online').status === 'ok' && M.serve.velStale === 0,
      hints: ['Check feature freshness against the SLA. velocity_1h should be minutes old.', 'The online-store materialisation job is failing on memory. Scale the online store (or evict expired keys), rerun the job, and backfill the gap.'],
      root: 'The online feature store (Redis) hit maxmemory because keys were written without a TTL. Materialisation writes failed, so the model kept reading velocity values from hours ago: every card looked calm.',
      ideal: 'Scale the online store or set TTLs and evict expired keys, rerun materialisation, backfill the missing window, add a freshness alert per feature, and serve a safe default when a feature is stale.',
      v: { 'etl:fix:materialize-online': 'fix', 'etl:run:materialize-online': 'noop', 'etl:backfill:materialize-online': 'help', retrain: 'noop', 'reg:rollback': 'noop' } },
    schema: { name: 'Null storm', group: 'Data',
      page: 'mcc_risk is null on 41% of transactions since 06:10. The model is still scoring.',
      setup() { const s = M.data.sources.find(x => x.id === 'merchant-updates'); s.schema = 'v8'; s.err = 41; const e = M.data.etl.find(x => x.id === 'silver-merchants'); e.status = 'degraded'; e.err = 'CAST(mcc AS INT) failed on 41% of rows → NULL ("MCC-5812")';
        M.serve.mccNull = .41; log('schema-registry', 'warn', 'merchant-updates: producer registered v8 without a compatibility check: mcc INT → STRING'); log('silver-merchants', 'warn', 'cast mcc to INT: 41% null, imputed with global mean 0.22'); },
      fixed: () => M.data.mapping['merchant-updates'] && M.data.backfilled.includes('silver.merchants') && M.serve.mccNull === 0,
      hints: ['Follow the nulls upstream: which source changed schema, and why didn\'t the contract stop it?', 'Map the new string MCC format back to integers in silver-merchants, quarantine the bad partitions, backfill silver.merchants, and turn the schema contract on. Retraining on nulls bakes in the damage.'],
      root: 'The merchant-updates producer shipped schema v8 where mcc changed from INT to a STRING like "MCC-5812". No compatibility check ran, the ETL cast produced NULL for 41% of rows, and imputing the mean erased the signal.',
      ideal: 'Add the mapping (strip the "MCC-" prefix), quarantine 06:10 onwards, backfill silver.merchants and downstream features, enforce backward compatibility in the schema registry, alert on null rate per column.',
      v: { 'data:map:merchant-updates': 'fix', 'data:quarantine': 'help', 'lake:backfill:silver.merchants': 'fix', 'data:contract:merchant-updates': 'help', retrain: 'harm', 'reg:rollback': 'noop' } },
    leak: { name: 'Too good to be true', group: 'Models',
      page: 'Head of risk: "v8 shows 0.996 AUC offline. Ship it today." It is in Staging.',
      setup() { const tr = draw(5000, BASE, rng(303), true), m = logreg(tr, { extra: true }), te = draw(4000, BASE, rng(304), true); M.reg.push({ v: 'v8', kind: 'logreg', stage: 'Staging', model: m, data: 'snap-2026-12-20', feats: 'fv-4 (+cb_30d)', commit: 'f00d42', notes: 'adds cb_30d from the intern project', offAuc: auc(te.y, m.score(te)) }); M.feats.find(x => x.id === 'cb_30d').users = ['fraud-score@v8']; },
      fixed: () => { const v8 = model('v8'); return v8 && v8.stage === 'Archived' && M.prod !== 'v8' && M.feats.find(x => x.id === 'cb_30d').stage !== 'production'; },
      hints: ['An offline jump from 0.93 to 0.996 is a reason to look for leakage. Check what each new feature knows and when it is known.', 'cb_30d is whether a chargeback was filed within 30 days: it is derived from the label and does not exist at scoring time. Reject v8 (archive) and keep cb_30d out of production.'],
      root: 'v8 learned cb_30d, a column built from future chargebacks, which is the label itself. At serving time it is always 0, so the model would have lost most of its real signal.',
      ideal: 'Canary or shadow first would have shown it: run v8 on live traffic, see AUC fall. Archive v8, deprecate cb_30d, add a point-in-time correctness check to feature review.',
      v: { 'reg:archive:v8': 'fix', 'feat:deprecate:cb_30d': 'help', 'reg:canary:v8': 'help', 'reg:promote:v8': 'harm', 'feat:promote:cb_30d': 'harm' } },
    skew: { name: 'Great offline, bad online', group: 'Models',
      page: 'Since the 08:40 feature deploy, fraud-score flags 3× more legitimate large purchases. Offline evals still look perfect.',
      setup() { const f = M.feats.find(x => x.id === 'txn_amount'); f.v = 4; M.serve.amountScale = 100; log('feature-deploy', 'info', 'feature view fv-3: txn_amount v3 → v4 ("store as integer cents", PR #388)'); },
      fixed: () => M.serve.amountScale === 1,
      hints: ['Offline fine, online bad: compare what the model sees online with what it was trained on, feature by feature.', 'txn_amount v4 is in cents, the model was trained on dollars. Pin the feature view back to v3, then fix the transform so online and offline share one definition.'],
      root: 'txn_amount v4 changed units to integer cents in the online path only. The model saw every purchase as 100× larger, so legitimate large-ticket purchases scored as fraud.',
      ideal: 'Pin txn_amount to v3 (instant), then ship the unit change through one shared transform used by training and serving, with a train-serve skew monitor (mean ratio per feature).',
      v: { 'feat:pin:txn_amount': 'fix', retrain: 'harm', 'reg:rollback': 'noop', 'ens:method': 'noop' } },
    ensemble: { name: 'One bad member', group: 'Models',
      page: 'fraud-score AUC slid from 0.93 to 0.90 over two days. No deploys, no drift alerts.',
      setup() { const g = M.ens.members.find(x => x.id === 'gbm-v3'); g.model.mask = { 2: 'noise' }; M.feats.find(x => x.id === 'mcc_risk').vs = [2]; log('feature-store', 'info', 'mcc_risk v1 archived (no consumers registered)'); log('feature-store', 'info', 'feature id 0x2f1 reassigned to merchant_tenure_days'); },
      fixed: () => { const g = M.ens.members.find(x => x.id === 'gbm-v3'); return !g.model.mask || g.w === 0; },
      hints: ['Score each ensemble member on its own against live traffic. Does one stand out?', 'gbm-v3 still reads mcc_risk v1, which was archived. Set its weight to 0 (or drop it) and retrain it on v2. Register consumers so archiving warns next time.'],
      root: 'Someone archived mcc_risk v1 because no consumer was registered, and its feature id was reused for merchant_tenure_days. gbm-v3 still read that id, so its strongest input became unrelated numbers, and the ensemble kept it at weight 0.5.',
      ideal: 'Per-member live AUC shows it in seconds. Weight it to 0 or retrain it on mcc_risk v2. Follow-ups: register model→feature lineage, block archiving features with live readers.',
      v: { 'ens:weight:gbm-v3': 'fix', 'ens:retrain:gbm-v3': 'fix', 'ens:method': 'help', retrain: 'help', 'reg:rollback': 'noop' } },
    forget: { name: 'Fine-tune regression', group: 'Models',
      page: 'v8 (fine-tuned on the new fraud ring) is in a 10% canary. Its owner wants it promoted: "it catches the ring".',
      setup() { const ring = draw(3000, { ...BASE, amtMu: 2.4, concept: 1.6, hi: .05 }, rng(404)), m = mlp(ring, { epochs: 6, seed: 3 }), te = draw(4000, BASE, rng(405));
        M.reg.push({ v: 'v8', kind: 'mlp', stage: 'Staging', model: m, data: 'ring-cases-2026-12', feats: 'fv-3', commit: 'b7a0c3', notes: 'fine-tuned on 3k fraud-ring cases only', offAuc: auc(te.y, m.score(te)), ring: true }); M.canary = { v: 'v8', pct: 10 }; },
      fixed: () => !M.canary && M.prod !== 'v8',
      hints: ['Compare the canary with production overall and by slice. Gaining one slice while losing the rest is the classic sign of forgetting.', 'Abort the canary. To keep the ring coverage, retrain on all recent data with the ring cases mixed in, or ensemble v8 at a small weight.'],
      root: 'v8 was fine-tuned only on fraud-ring cases, so it forgot the general distribution. It caught small-amount card testing but missed ordinary fraud, so overall AUC fell well below production.',
      ideal: 'Abort the canary, retrain with replay (mix ring cases into the full dataset), evaluate by slice before canary. Follow-ups: per-slice promotion gates.',
      v: { 'reg:abort': 'fix', 'reg:promote:v8': 'harm', retrain: 'help', 'reg:archive:v8': 'help' } },
    hpo: { name: 'HPO burning the budget', group: 'Training',
      page: 'The training fleet is full. The weekly retrain has been queued for 6 hours behind an HPO study.',
      setup() { const h = M.hpo; Object.assign(h, { status: 'running', method: 'random', early: false, lo: 1e-6, hi: 1, par: 48, gpus: 96 }); for (let i = 0; i < 40; i++) h.trials.push(trial(i)); h.gpuh = 1900; log('hpo', 'info', 'study risk-encoder-lr-sweep: random search, lr ∈ [1e-6, 1] log, no early stopping, 48 in parallel'); },
      fixed: () => M.hpo.status !== 'running' || (M.hpo.early && M.hpo.hi <= .05 && M.hpo.par <= 16),
      hints: ['How many trials diverged, and how long did they run before finishing? Look at the search range and the stopping rule.', 'Turn on early stopping (ASHA), narrow lr to about [1e-5, 1e-2], and cap parallelism so production retrains get GPUs.'],
      root: 'An lr range up to 1.0 with random search meant most trials diverged, and with no early stopping each ran to completion on 2 GPUs. 48 in parallel took 96 of 128 GPUs.',
      ideal: 'ASHA early stopping, lr range [1e-5, 1e-2] (or Bayesian search), parallelism ≤ 16, and a fleet quota that reserves GPUs for production retrains.',
      v: { 'hpo:early': 'fix', 'hpo:range': 'fix', 'hpo:par': 'help', 'hpo:method': 'help', 'hpo:stop': 'help', 'hpo:start': 'harm' } },
    ckpt: { name: 'Can\'t resume', group: 'Training',
      page: 'risk-encoder-v4 was preempted at step 31,200 and every resume attempt fails.',
      setup() { const r = M.run; r.status = 'crashed'; r.tput = 0; r.ckpts = [{ step: 26000, ok: true, nan: false, shards: 8 }, { step: 28000, ok: false, nan: false, shards: 0, gone: true }, { step: 30000, ok: false, nan: false, shards: 5 }];
        M.lake.find(x => x.id === 's3://train-ckpt').ret = 3; log('trainer', 'err', 'resume from step 30000: shard 6/8 missing (upload interrupted by preemption)'); log('lifecycle', 'info', 's3://train-ckpt: lifecycle rule "expire after 3 days" applied (cost cleanup, PR #77)'); },
      fixed: () => M.run.status === 'running' && M.run.resumedOk && M.lake.find(x => x.id === 's3://train-ckpt').ret >= 14,
      hints: ['List the checkpoints: which are complete (8/8 shards)? Why are some gone?', 'Resume from step 26000, the newest complete checkpoint, then set the checkpoint bucket\'s retention back to at least 14 days (and keep the last N per run).'],
      root: 'Preemption interrupted the upload of checkpoint 30000 (5 of 8 shards). The 28000 checkpoint had already been deleted by a new 3-day lifecycle rule meant to save cost.',
      ideal: 'Resume from 26000, restore a sane retention (keep last 5 per run, 30 days), write checkpoints atomically (manifest last), alert on incomplete checkpoints.',
      v: { 'run:resume:good': 'fix', 'run:resume:bad': 'noop', 'lake:ret:s3://train-ckpt': 'fix', 'run:scratch': 'harm', 'run:restart': 'noop' } },
    moe: { name: 'Expert collapse', group: 'LLM',
      page: 'risk-copilot answers got worse after yesterday\'s router fine-tune. Analysts say explanations are generic and slow.',
      setup() { Object.assign(M.llm, { collapse: .78, aux: 0, cap: 1.0 }); log('copilot', 'warn', 'moe router: experts 2 and 5 receive 78% of tokens; 31% of tokens dropped at capacity factor 1.0'); },
      fixed: () => { const e = llmEst(); return (M.llm.arch === 'dense' || M.llm.collapse < .2) && e.drop < .05; },
      hints: ['Open the expert load chart: an even router sends about 12.5% of tokens to each of 8 experts.', 'Re-enable the load-balancing auxiliary loss (≈0.01) and re-tune the router, and raise the capacity factor to 1.25 so fewer tokens are dropped meanwhile. Switching to the dense model also works, at a cost.'],
      root: 'The router fine-tune ran with the load-balancing loss set to 0. Two experts captured most tokens; with capacity factor 1.0 a third of tokens were dropped and skipped expert computation.',
      ideal: 'Retrain the router with aux loss 0.01 and z-loss, capacity 1.25, and alert on expert load entropy. Dense is a valid fallback while the router retrains.',
      v: { 'llm:aux': 'fix', 'llm:cap': 'help', 'llm:arch:dense': 'help', 'llm:quant:int4': 'harm' } },
    tokens: { name: 'Copilot bill tripled', group: 'LLM',
      page: 'Finance: risk-copilot spend tripled since Monday. Analysts also say first tokens take 4 seconds.',
      setup() { Object.assign(M.llm, { hist: 'full', cache: false, promptFull: 14200 }); log('copilot', 'info', 'prompt template v9: include full 90-day transaction history (PR #55 "more context")'); },
      fixed: () => { const e = llmEst(); return e.cost <= M.budget.llmPer1k && e.ttft < 1.2 && e.quality >= .85; },
      hints: ['Tokens per request is the bill. How big is the prompt, and how much of it repeats between requests?', 'Truncate history to the last 20 transactions (or a summary) and turn on prefix caching for the fixed instructions. Quantising to int4 cuts cost but hurts quality.'],
      root: 'Prompt template v9 put the full 90-day history (about 14k tokens) into every request and prefix caching was off, so prefill cost and time-to-first-token grew 5×.',
      ideal: 'Last-20 history (or a retrieved summary), prefix caching on, and a per-request token budget with an alert. Speculative decoding helps latency but not prompt cost.',
      v: { 'llm:hist': 'fix', 'llm:cache': 'fix', 'llm:spec': 'noop', 'llm:quant:int4': 'harm', 'llm:quant:int8': 'help', 'llm:arch:dense': 'help' } },
    kvoom: { name: 'Copilot OOM at long context', group: 'LLM',
      page: 'risk-copilot pods crash with CUDA OOM since the context window went to 32k for complex cases.',
      setup() { Object.assign(M.llm, { ctx: 32768, hist: 'full', promptFull: 30500, cache: true, batch: 16 }); log('copilot', 'err', 'torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 3.1 GiB (GPU 1; 79.3 GiB total; 78.6 GiB in use)'); },
      fixed: () => !llmEst().oom && llmEst().quality >= .87 && M.llm.ctx >= 32768,
      hints: ['Add it up: weights + KV cache (batch × tokens × layers × 2 × kv heads × head dim × bytes) + activations, against 160 GB across 2 GPUs.', 'Store the KV cache in fp8 (halves it), or lower the batch for long requests. Keep the 32k window: complex cases need it.'],
      root: 'At 32k context and batch 16 the bf16 KV cache needs about 64 GB on top of 94 GB of MoE weights, more than two 80 GB GPUs hold.',
      ideal: 'fp8 KV cache (about 0.2% quality cost), or batch 8 for long-context requests on a separate pool. Paged attention for mixed lengths. int4 weights would fit too but cost quality.',
      v: { 'llm:kv': 'fix', 'llm:batch': 'help', 'llm:ctx': 'noop', 'llm:quant:int4': 'harm', 'llm:quant:int8': 'help', 'llm:hist': 'help' } }
  };
  function trial(i) { const h = M.hpo, r = Math.random(), lr = Math.exp(Math.log(h.lo) + r * (Math.log(h.hi) - Math.log(h.lo))), div = lr > 3e-2, best = Math.abs(Math.log10(lr) + 3.5);
    return { id: i + 1, lr, st: 'running', prog: Math.random() * .4, obj: div ? NaN : +(0.935 - best * .02 + (Math.random() - .5) * .006).toFixed(4), div }; }

  // ---------------------------------------------------------------- actions
  function grade(id) { const s = M.scen && SC[M.scen]; if (!s) return null; const v = s.v || {}; return v[id] ?? v[id.split(':').slice(0, 2).join(':')] ?? v[id.split(':')[0]] ?? null; }
  function record(id, label) { if (!M.scen || M.resolved) return; const v = grade(id); M.acts.push({ t: now(), id, label, v: v || 'noop' }); }
  function act(id, arg) {
    const [a, b] = id.split(':'), c = id.split(':').slice(2).join(':') || undefined, r = M.run, L = M.llm; let label = id;
    switch (a + ':' + b) {
      case 'run:exclude': { const k = +c; r.ranks[k].out = true; r.ranks[k].st = 'excluded'; label = `Excluded ${r.ranks[k].node} from the job`; log('trainer', 'info', `rank ${k} (${r.ranks[k].node}) cordoned and excluded; job continues elastic on ${r.ranks.filter(x => !x.out).length} ranks after resume`); if (r.hang === k) { r.hang = -1; } if (r.status === 'running' && r.hang < 0) r.status = 'paused'; break; }
      case 'run:timeout': r.ncclTimeout = +arg || 60; label = `NCCL timeout → ${r.ncclTimeout} min`; log('trainer', 'info', `NCCL_TIMEOUT=${r.ncclTimeout}m`); break;
      case 'run:resume': { const ck = r.ckpts.find(k => k.step === +arg) || [...r.ckpts].reverse().find(k => k.shards > 0); if (!ck) break; const good = ck.shards === 8 && !ck.nan;
        id = 'run:resume:' + (good ? 'good' : 'bad'); label = `Resume from step ${ck.step}`;
        if (!good) { log('trainer', 'err', ck.nan ? `resumed from ${ck.step}: weights contain NaN; loss NaN at first step` : `resume from ${ck.step} failed: ${ck.shards}/8 shards present`); if (ck.nan) { r.status = 'running'; r.nan = true; } break; }
        if (r.hang >= 0) { r.status = 'running'; r.step = ck.step; log('trainer', 'warn', `resumed from ${ck.step}; rank ${r.hang} hung again in allreduce`); r.resumedOk = false; break; }
        r.step = ck.step; ['loss', 'val', 'gn'].forEach(k => r[k] = r[k].filter(q => q[0] <= ck.step)); r.nan = false; r.inst = (r.lr > 1e-3 && !r.clip) ? .2 : 0; r.status = 'running'; r.resumedOk = true; r.ckpts = r.ckpts.filter(k => k.step <= ck.step); log('trainer', 'info', `resumed from checkpoint ${ck.step} on ${r.ranks.filter(x => !x.out).length} ranks`); break; }
      case 'run:restart': label = 'Restarted the job (same ranks)'; if (r.status === 'crashed') { log('trainer', 'err', 'restart: resume from latest checkpoint failed'); break; } r.status = 'running'; if (r.hang >= 0) log('trainer', 'warn', `restart: rank ${r.hang} hung again`); break;
      case 'run:scratch': label = 'Restarted from step 0'; r.step = 0; r.nan = false; r.inst = 0; r.hang = -1; r.status = 'running'; r.loss = []; r.val = []; r.gn = []; r.ckpts = []; log('trainer', 'warn', 'started from scratch: 31k steps (≈ 4,100 GPU-hours) discarded'); break;
      case 'run:lr': r.lr = +arg; label = `Learning rate → ${(+arg).toExponential(0)}`; if (r.lr <= 1e-3) r.inst = Math.min(r.inst, .02); log('trainer', 'info', `lr=${(+arg).toExponential(0)}`); break;
      case 'run:clip': r.clip = r.clip ? 0 : 1; label = `Gradient clipping ${r.clip ? 'on (1.0)' : 'off'}`; if (r.clip) r.inst *= .4; break;
      case 'run:warmup': r.warmup = +arg; label = `Warmup → ${arg} steps`; if (r.warmup) r.inst *= .6; break;
      case 'run:prec': r.prec = c; label = `Precision → ${c}`; if (c === 'bf16') r.inst *= .5; break;
      case 'run:workers': r.loader.workers = +arg; r.loader.prefetch = +arg >= 16 ? 4 : 2; label = `Loader workers → ${arg}`; break;
      case 'run:pause': r.status = r.status === 'paused' ? 'running' : 'paused'; label = r.status === 'paused' ? 'Paused the run' : 'Resumed the run'; break;
      case 'lake:compact': { const t = M.lake.find(x => x.id === c); t.files = Math.max(400, Math.round(t.tb * 1000 / .5)); t.small = .02; label = `Compacted ${c}`; log('lake', 'info', `OPTIMIZE ${c}: rewrote into ${t.files.toLocaleString('en-US')} files (~512 MB)`); break; }
      case 'lake:ret': { const t = M.lake.find(x => x.id === c); t.ret = +arg; label = `Retention on ${c} → ${arg} days`; log('lake', 'info', `${c}: retention ${arg} days`); break; }
      case 'lake:tier': { const t = M.lake.find(x => x.id === c); t.tier = t.tier === 'hot' ? 'cold' : 'hot'; t.cost = Math.round(t.cost * (t.tier === 'cold' ? .18 : 1 / .18)); label = `${c} → ${t.tier} tier`; break; }
      case 'lake:part': { const t = M.lake.find(x => x.id === c); t.part = arg; label = `${c} partitioned by ${arg}`; break; }
      case 'lake:vacuum': { const t = M.lake.find(x => x.id === c); t.tb = +(t.tb * .82).toFixed(1); t.cost = Math.round(t.cost * .82); label = `VACUUM ${c}`; log('lake', 'info', `VACUUM ${c}: removed unreferenced files older than 7 days`); break; }
      case 'lake:dedupe': { const t = M.lake.find(x => x.id === c); t.q = Math.min(1, t.q + .01); t.tb = +(t.tb * .97).toFixed(1); label = `Deduplicated ${c}`; break; }
      case 'lake:drop': { M.lake = M.lake.filter(x => x.id !== c); label = `Dropped ${c}`; log('lake', 'warn', `DROP TABLE ${c}`); break; }
      case 'lake:backfill': M.data.backfilled.push(c); label = `Backfilled ${c}`; log('lake', 'info', `backfill ${c} from quarantined window with the fixed mapping`); if (c === 'silver.merchants' && M.data.mapping['merchant-updates']) { M.serve.mccNull = 0; const e = M.data.etl.find(x => x.id === 'silver-merchants'); e.status = 'ok'; e.err = ''; } break;
      case 'data:map': M.data.mapping[c] = true; label = `Schema mapping for ${c}`; log('silver-merchants', 'info', 'mapping: mcc = CAST(REGEXP_REPLACE(mcc, "^MCC-", "") AS INT)'); { const s = M.data.sources.find(x => x.id === c); s.err = 0; } M.serve.mccNull = M.data.backfilled.includes('silver.merchants') ? 0 : M.serve.mccNull * .3; break;
      case 'data:contract': { const s = M.data.sources.find(x => x.id === c); s.contract = !s.contract; label = `Schema contract on ${c}: ${s.contract ? 'enforced' : 'off'}`; break; }
      case 'data:quarantine': M.data.quarantined.push(c || 'silver.merchants@2026-12-26T06'); label = 'Quarantined the bad partitions'; log('lake', 'info', 'quarantined partitions from 06:10 onwards'); break;
      case 'data:add': { const o = arg || {}; M.data.sources.push({ id: o.id || 'new-source', kind: o.kind || 'Kafka', rate: +o.rate || 100, unit: '/s', lag: 1, schema: 'v1', contract: !!o.contract, err: 0, owner: 'you', pii: o.pii || 'none', isNew: true }); label = `Onboarded source ${o.id}`; log('ingest', 'info', `new source ${o.id} (${o.kind}) → raw.${(o.id || 'new').replace(/-/g, '_')}`); M.lake.push({ id: 'raw.' + (o.id || 'new').replace(/-/g, '_'), zone: 'raw', tb: 0, files: 0, small: 0, part: 'date', ret: 30, tier: 'hot', cost: 0, q: 1 }); break; }
      case 'etl:fix': { const e = M.data.etl.find(x => x.id === c); e.status = 'ok'; e.err = ''; label = `Fixed ${c} (scaled online store, TTL 48 h)`; log('materialize', 'info', 'online store scaled 3→6 shards, TTL 48h set, expired keys evicted; materialisation succeeds'); M.serve.velStale = .25; break; }
      case 'etl:run': { const e = M.data.etl.find(x => x.id === c); label = `Reran ${c}`; log(c, e.status === 'ok' ? 'info' : 'err', e.status === 'ok' ? 'run completed' : 'run failed: ' + e.err); break; }
      case 'etl:backfill': { const e = M.data.etl.find(x => x.id === c); label = `Backfilled ${c}`; if (e.status === 'ok') { M.serve.velStale = 0; M.feats.forEach(f => { if (f.sla && f.fresh > f.sla) f.fresh = 1; }); log(c, 'info', 'backfilled the stale window'); } else log(c, 'err', 'backfill failed: ' + e.err); break; }
      case 'etl:pause': { const e = M.data.etl.find(x => x.id === c); e.status = e.status === 'paused' ? 'ok' : 'paused'; label = `${e.status === 'paused' ? 'Paused' : 'Resumed'} ${c}`; break; }
      case 'feat:promote': { const f = M.feats.find(x => x.id === c), order = ['draft', 'staging', 'production']; f.stage = order[Math.min(2, order.indexOf(f.stage) + 1)] || 'staging'; f.online = f.stage === 'production'; label = `${c} → ${f.stage}`; break; }
      case 'feat:deprecate': { const f = M.feats.find(x => x.id === c); f.stage = f.stage === 'deprecated' ? 'archived' : 'deprecated'; label = `${c} → ${f.stage}`; break; }
      case 'feat:pin': { const f = M.feats.find(x => x.id === c); f.v = +arg; label = `Pinned ${c} to v${arg}`; if (c === 'txn_amount') M.serve.amountScale = +arg === 4 ? 100 : 1; log('feature-store', 'info', `feature view fv-3: ${c} pinned to v${arg}`); break; }
      case 'reg:canary': { const v = c || arg; M.canary = { v, pct: 10 }; M.live.cema = null; M.live.canary = []; model(v).stage = 'Staging'; label = `Canary ${v} at 10%`; log('rollout', 'info', `${v} canary at 10%`); break; }
      case 'reg:abort': label = `Aborted canary ${M.canary && M.canary.v}`; if (M.canary) log('rollout', 'info', `canary ${M.canary.v} aborted; 100% on ${M.prod}`); M.canary = null; break;
      case 'reg:promote': { const v = c || (M.canary && M.canary.v); if (!v) break; id = 'reg:promote:' + v; model(M.prod).stage = 'Archived'; M.prod = v; model(v).stage = 'Production'; if (M.canary && M.canary.v === v) M.canary = null; label = `Promoted ${v} to production`; log('rollout', 'info', `${v} promoted to 100%`); M.live.ema = null; break; }
      case 'reg:rollback': { const prev = [...M.reg].filter(r => r.v !== M.prod && r.stage !== 'Production').pop(); const old = M.reg.filter(x => +x.v.slice(1) < +M.prod.slice(1) && !x.ring && !/cb_30d/.test(x.feats)).pop(); const tgt = old || prev; if (!tgt) break; model(M.prod).stage = 'Archived'; M.prod = tgt.v; tgt.stage = 'Production'; label = `Rolled back to ${tgt.v}`; log('rollout', 'info', `rolled back to ${tgt.v}`); M.live.ema = null; break; }
      case 'reg:archive': { const v = c; model(v).stage = 'Archived'; if (M.canary && M.canary.v === v) M.canary = null; label = `Archived ${v}`; break; }
      case 'ens:weight': { const m = M.ens.members.find(x => x.id === c); m.w = +arg; label = `${c} weight → ${arg}`; break; }
      case 'ens:retrain': { const m = M.ens.members.find(x => x.id === c), f = draw(5000, M.world, rng(M.t + 77)); m.model = m.kind === 'boost' ? boost(f, { rounds: 36 }) : m.kind === 'mlp' ? mlp(f, { epochs: 6 }) : logreg(f); label = `Retrained ${c} on current features`; log('trainer', 'info', `${c} retrained on mcc_risk v2 + recent window`); break; }
      case 'ens:method': M.ens.method = arg === 'avg' || arg === 'stack' ? arg : M.ens.method === 'avg' ? 'stack' : 'avg'; label = `Ensemble → ${M.ens.method === 'avg' ? 'fixed weights' : 'stacking (weights learned on live labels)'}`; if (M.ens.method === 'avg') { const W = { 'gbm-v3': .5, 'mlp-v2': .3, 'logreg-v7': .2 }; M.ens.members.forEach(m => m.w = W[m.id] ?? m.w); } break;
      case 'retrain:': case 'retrain:undefined': case 'retrain:recent': { id = 'retrain'; const f = draw(6000, M.world, rng(M.t + 31)); const g = boost(f, { rounds: 36 }); register(g, { kind: 'boost', data: 'recent-14d', notes: 'retrained on the last 14 days (pipeline)', quiet: true }); label = 'Retrained on the last 14 days'; break; }
      case 'hpo:early': M.hpo.early = !M.hpo.early; label = `Early stopping (ASHA) ${M.hpo.early ? 'on' : 'off'}`; break;
      case 'hpo:range': M.hpo.lo = 1e-5; M.hpo.hi = 1e-2; label = 'lr range → [1e-5, 1e-2]'; break;
      case 'hpo:par': M.hpo.par = +arg; M.hpo.gpus = M.hpo.status === 'running' ? M.hpo.par * 2 : 0; label = `HPO parallelism → ${arg}`; break;
      case 'hpo:method': M.hpo.method = arg || (M.hpo.method === 'random' ? 'bayes' : 'random'); label = `Search → ${M.hpo.method}`; break;
      case 'hpo:stop': M.hpo.status = 'stopped'; M.hpo.gpus = 0; M.hpo.trials.forEach(t => t.st === 'running' && (t.st = 'stopped')); label = 'Stopped the HPO study'; break;
      case 'hpo:start': if (M.hpo.status === 'running') break; M.hpo.status = 'running'; M.hpo.gpus = M.hpo.par * 2; if (!M.hpo.trials.length) for (let i = 0; i < M.hpo.par; i++) M.hpo.trials.push(trial(i)); label = 'Started the HPO study'; break;
      case 'llm:arch': L.arch = c; label = `Copilot → ${c === 'dense' ? 'dense 13B' : 'MoE 8×7B'}`; break;
      case 'llm:quant': L.quant = c; label = `Weights → ${c}`; break;
      case 'llm:kv': L.kv = arg; label = `KV cache → ${arg}`; break;
      case 'llm:ctx': L.ctx = +arg; label = `Context → ${(+arg / 1024)}k`; break;
      case 'llm:hist': L.hist = arg; label = `History in prompt → ${arg}`; break;
      case 'llm:cache': L.cache = !L.cache; label = `Prefix caching ${L.cache ? 'on' : 'off'}`; break;
      case 'llm:spec': L.spec = !L.spec; label = `Speculative decoding ${L.spec ? 'on' : 'off'}`; break;
      case 'llm:sparse': L.sparse = !L.sparse; label = `2:4 sparsity ${L.sparse ? 'on' : 'off'}`; break;
      case 'llm:batch': L.batch = +arg; label = `Batch → ${arg}`; break;
      case 'llm:maxout': L.maxOut = +arg; label = `Max output → ${arg} tokens`; break;
      case 'llm:aux': L.aux = +arg; label = `Router aux loss → ${arg}`; if (L.aux >= .005) { L.collapse = Math.min(L.collapse, .12); log('copilot', 'info', 'router re-tuned with load-balancing loss: expert load entropy 2.04 / 2.08'); } break;
      case 'llm:cap': L.cap = +arg; label = `Capacity factor → ${arg}`; break;
      default: return;
    }
    if (a === 'llm' && b === 'quant') id = 'llm:quant:' + c;
    if (a === 'llm' && b === 'arch') id = 'llm:arch:' + c;
    record(id, label); emit();
  }
  // a model trained anywhere (pipeline or notebook) becomes a registry version
  function register(m, o = {}) {
    const n = Math.max(...M.reg.map(r => +r.v.slice(1))) + 1, te = draw(4000, M.world, rng(9000 + n));
    const e = { born: M.t, v: 'v' + n, kind: o.kind || m.kind, stage: 'None', model: m, data: o.data || 'notebook', feats: 'fv-3', commit: o.commit || 'notebook', notes: o.notes || 'registered from the notebook', offAuc: auc(te.y, m.score(served(te))) };
    M.reg.push(e); log('registry', 'info', `registered fraud-score@${e.v} (${e.kind}, holdout AUC ${e.offAuc.toFixed(3)})`); if (!o.quiet) emit(); return e;
  }

  // ---------------------------------------------------------------- clock
  function tick() {
    if (!M.running) return;
    M.t++; const r = M.run, s = M.scen && SC[M.scen];
    // training run
    // input pipeline: limited by loader workers, and by file opens when the table is millions of tiny files
    const live = r.ranks.filter(x => !x.out), t = M.lake.find(x => x.id === 'gold.training_snapshots'), small = t ? t.small : 0, supply = Math.min(r.loader.workers * .25, (1 + r.loader.workers / 64) / Math.max(.05, small * 3.5));
    if (r.status === 'running') {
      if (r.hang >= 0) { r.hangT++; r.tput = 0; live.forEach((x, i) => { x.util = r.ranks.indexOf(x) === r.hang ? 0 : 100; }); if (r.hangT >= r.ncclTimeout) { r.status = 'crashed'; log('nccl', 'err', `Watchdog caught collective operation timeout: WorkNCCL(OpType=ALLREDUCE) ran for ${r.ncclTimeout * 60000} ms`); } }
      else { const frac = Math.min(1, supply) * (live.length / 8); r.tput = +(r.ideal * frac * (live.length < 8 ? 8 / live.length * .93 : 1)).toFixed(2); r.tput = Math.min(r.tput, r.ideal); live.forEach(x => { x.util = Math.round(Math.min(1, supply) * 97 + Math.random() * 2); x.temp = x.st === 'excluded' ? x.temp : 60 + Math.round(x.util / 12); });
        const prev = r.step; r.step = Math.min(r.total, r.step + Math.round(r.tput * 60));
        if (!r.nan) { if (r.lr > 1e-3 && !(r.clip && r.warmup)) r.inst = Math.min(1, r.inst + (r.prec === 'fp16' ? .09 : .05) * (r.clip ? .4 : 1)); else r.inst = Math.max(0, r.inst * .7 - .01); if (r.inst > .55 && r.prec === 'fp16') { r.nan = true; log('trainer', 'err', `step ${r.step}: loss=nan grad_norm=inf (fp16 overflow); optimizer state corrupted`); } else if (r.inst > .85) { r.nan = true; log('trainer', 'err', `step ${r.step}: loss=nan`); } }
        if (Math.floor(r.step / r.ckptEvery) > Math.floor(prev / r.ckptEvery)) { r.ckpts.push({ step: Math.floor(r.step / r.ckptEvery) * r.ckptEvery, ok: true, nan: r.nan, shards: 8 }); if (r.ckpts.length > 12) r.ckpts.shift(); }
        pushCurve(r.step); if (r.step >= r.total) { r.status = 'finished'; log('trainer', 'info', 'run finished'); } }
    } else { r.tput = 0; live.forEach(x => x.util = 0); }
    if (r.hang >= 0) { const h = r.ranks[r.hang]; h.util = r.status === 'running' ? 0 : 0; h.st = 'hung'; }
    r.hist.push([M.t, r.tput]); if (r.hist.length > 240) r.hist.shift();
    // hpo
    const h = M.hpo;
    if (h.status === 'running') {
      h.gpus = h.par * 2; h.gpuh += h.gpus / 60;
      h.trials.filter(x => x.st === 'running').forEach(x => { x.prog += .04; if (h.early && x.prog > .25 && (x.div || x.obj < (h.best || 0) - .01)) { x.st = 'pruned'; } else if (x.prog >= 1) x.st = x.div ? 'diverged' : 'done'; });
      const running = h.trials.filter(x => x.st === 'running').length; for (let i = running; i < h.par; i++) h.trials.push(trial(h.trials.length));
      if (h.trials.length > 200) h.trials.splice(0, h.trials.length - 200);
      const done = h.trials.filter(x => x.st === 'done'); h.best = done.length ? Math.max(...done.map(x => x.obj)) : h.best;
    } else h.gpus = 0;
    // feature freshness drifts with the clock unless the pipeline is healthy
    if (s && s.tick) s.tick();
    if (M.serve.velStale > 0 && M.data.etl.find(x => x.id === 'materialize-online').status === 'ok' && M.scen !== 'stalefeat') M.serve.velStale = 0;
    // llm load
    if (M.llm.oomT === undefined) M.llm.oomT = 0;
    if (M.t % 2 === 0 || true) evalLive();
    // routine background activity, so the stream reads like a real platform
    if (M.t % 5 === 0 && M.data.etl.find(x => x.id === 'silver-transactions').status === 'ok') log('silver-transactions', 'info', `micro-batch committed: ${num(5.7e6 + Math.random() * 6e5)} rows, 0 rejected`);
    if (M.t % 5 === 2 && M.data.etl.find(x => x.id === 'materialize-online').status === 'ok') log('materialize-online', 'info', `pushed ${num(3.1e6 + Math.random() * 4e5)} feature rows to the online store, p99 freshness ${1 + Math.round(Math.random() * 2)} min`);
    if (M.t % 7 === 3 && r.status === 'running' && !r.nan) log('trainer', 'info', `step ${num(r.step)} loss ${fx3(r.loss[r.loss.length - 1]?.[1])} grad_norm ${fx3(r.gn[r.gn.length - 1]?.[1])} ${r.tput.toFixed(2)} steps/s`);
    if (M.t % 11 === 6) log('fraud-score', 'info', `live AUC ${fx3(M.live.ema)} · decline rate ${(M.live.flag * 100).toFixed(1)}% · ${M.prod}`);
    if (M.t % 13 === 9) { const e = llmEst(); log('risk-copilot', e.oom ? 'err' : 'info', e.oom ? 'CUDA OOM while allocating KV cache; pod restarting' : `served ${num(e.rps * 60 * 6)} explanations/min · TTFT p50 ${e.ttft.toFixed(2)} s`); }
    // incidents
    if (s && !M.resolved) {
      if (M.t % 9 === 0 && s.tick == null && M.scen === 'drift') log('disputes', 'warn', `chargebacks filed today: ${Math.round(310 + M.t * 1.6)} (baseline 220)`);
      if (s.fixed()) { M.resolved = summary(); log('pager', 'info', `${s.name}: resolved at ${now()}`); }
    }
    emit();
  }
  function summary() {
    const s = SC[M.scen], acts = M.acts, harm = acts.filter(a => a.v === 'harm').length, mins = M.t - M.started;
    let g = harm === 0 && mins <= 30 ? 'A' : harm <= 1 && mins <= 60 ? 'B' : harm <= 2 ? 'C' : 'D'; if (M.hintN >= 2 && g < 'B') g = 'B';
    return { name: s.name, root: s.root, ideal: s.ideal, acts, harm, mins, grade: g };
  }
  function start(id) {
    fresh(); M.scen = id || null; M.started = M.t;
    if (id) { const s = SC[id]; if (s.chg) log('deploy', 'info', s.chg); s.setup(); log('pager', 'err', `PAGE: ${s.page}`); evalLive(true); }
    else log('deck', 'info', 'quiet day: everything nominal. Play with anything.');
    emit();
  }
  function setSpeed(x) { M.speed = x; M.running = x > 0; clearInterval(timer); if (x > 0) timer = setInterval(tick, 1000 / x); emit(); }
  function emit() { listeners.forEach(f => { try { f(M); } catch (e) { console.error(e); } }); }
  window.MLSim = { get M() { return M; }, start, setSpeed, act, register, on: f => listeners.push(f), SC, lib, llmEst, experts, now, hint() { const s = SC[M.scen]; if (!s) return null; const h = s.hints[Math.min(M.hintN, s.hints.length - 1)]; M.hintN++; return h; } };
  fresh();
})();
