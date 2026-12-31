/* Area XVI · ML deck: hyperparameter search engine. window.MLHPO
 * Trials train along a learning curve and are only ever seen through noisy intermediate evaluations; schedulers
 * prune, promote or clone from those, never from the hidden final score.
 *  samplers   random · grid · Sobol (Joe–Kuo, digitally shifted) · GP-BO (Matérn-5/2 ARD, marginal-likelihood fit,
 *             EI/UCB/PI/joint Thompson, kriging believer for pending trials) · SMAC (random-forest surrogate, EI,
 *             local search, 20% random interleaving) · TPE (Optuna-style γ split, Parzen l/g, constant liar) ·
 *             CMA-ES (full covariance, CSA step size; categoricals from elite frequencies)
 *  schedulers none · median pruning · ASHA · HyperBand (brackets of successive halving) · BOHB (TPE on the largest
 *             budget with enough data + HyperBand) · PBT (exploit/explore with weight inheritance)
 *  analysis   optimizer leaderboard, binned first-order importance, Pareto front, regret benchmark against the
 *             known optimum of the simulated response surface
 */
(() => {
  const G = typeof window !== 'undefined' ? window : globalThis;
  const SIM = () => G.MLSim, getOpt = id => SIM().getOpt(id);
  // ------------------------------------------------------------------ randomness (seedable for benchmarks)
  const mkR = s => { let a = s >>> 0; const u = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; return { u }; };
  let R = { u: Math.random };
  const U = () => R.u(), N = () => { let x = 0; while (!x) x = U(); return Math.sqrt(-2 * Math.log(x)) * Math.cos(2 * Math.PI * U()); }, ri = k => Math.floor(U() * k), pick = a => a[ri(a.length)];
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  const quant = (a, q) => { const s = [...a].sort((x, y) => x - y); if (!s.length) return NaN; const i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); };
  const erf = x => { const s = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + .3275911 * a); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-a * a)); };
  const pdf = z => Math.exp(-.5 * z * z) / 2.5066282746, cdf = z => .5 * (1 + erf(z / Math.SQRT2));

  // ------------------------------------------------------------------ search space
  const BATCH = [128, 256, 512, 1024, 2048], WARM = [0, 500, 2000, 5000];
  const B2SET = new Set(['adamw', 'adam', 'nadam', 'radam', 'amsgrad', 'adopt', 'schedulefree', 'lamb', 'sophia', 'soap', 'prodigy', 'rmsprop']);
  const ROBUST = new Set(['radam', 'adopt', 'schedulefree', 'prodigy']);
  const DIMS = [
    { k: 'opt', name: 'optimizer', kind: 'cat' },
    { k: 'lr', name: 'learning rate', kind: 'log' },
    { k: 'wd', name: 'weight decay', kind: 'log', lo: 1e-4, hi: .5, def: .05 },
    { k: 'batch', name: 'batch size', kind: 'ord', vals: BATCH, def: 512 },
    { k: 'sched', name: 'LR schedule', kind: 'cat', def: 'cosine', when: c => c.opt !== 'schedulefree' },
    { k: 'warmup', name: 'warmup steps', kind: 'ord', vals: WARM, def: 2000 },
    { k: 'b2', name: '1 − β₂', kind: 'log', lo: 1e-4, hi: .1, def: .05, when: c => B2SET.has(c.opt) }];
  const DIM = Object.fromEntries(DIMS.map(d => [d.k, d]));
  function ensure(h) {
    h.tune = h.tune || { opt: true, lr: true, wd: true, batch: false, sched: true, warmup: false, b2: false };
    if (h.pruner == null) h.pruner = 'asha'; if (!h.eta) h.eta = 3; if (!h.optCustom) h.optCustom = ['adamw', 'lion', 'muon', 'sgd', 'soap'];
    if (!h.obs) h.obs = []; if (!h.curve) h.curve = []; if (h.seq == null) h.seq = h.trials.reduce((m, t) => Math.max(m, t.id || 0), 0);
    if (!h.gainBins) h.gainBins = Array.from({ length: 10 }, () => []); if (!h.acq) h.acq = 'ei'; if (!h.optSpace) h.optSpace = 'all'; return h; }
  const pool = h => h.optSpace === 'custom' ? (h.optCustom.length ? h.optCustom : ['adamw']) : SIM().OPT_POOLS[h.optSpace] ? SIM().OPT_POOLS[h.optSpace].ids : SIM().OPTIMIZERS[h.optSpace] ? [h.optSpace] : SIM().OPT_POOLS.all.ids;
  const bounds = (h, d) => d.k === 'lr' ? [h.lo, h.hi] : [d.lo, d.hi];
  const catVals = (h, d) => d.k === 'opt' ? pool(h) : SIM().SCHEDULES;
  const dims = h => DIMS.filter(d => d.k === 'opt' ? pool(h).length > 1 && h.tune.opt !== false : h.tune[d.k]);
  const active = (d, c) => !d.when || d.when(c);
  function fixed(h) { const p = pool(h); return { opt: p.includes('adamw') ? 'adamw' : p[0], lr: clamp(3e-4, h.lo, h.hi), wd: .05, batch: 512, sched: 'cosine', warmup: 2000, b2: .05 }; }
  function complete(h, c) { const f = fixed(h), o = { ...f, ...c }; if (o.opt === 'schedulefree') o.sched = 'none'; else if (o.sched === 'none') o.sched = 'cosine';
    o.lr = +(+o.lr).toPrecision(3); o.wd = +(+o.wd).toPrecision(2); o.b2 = +(+o.b2).toPrecision(2); return o; }
  const toU = (h, d, v) => d.kind === 'log' ? (([lo, hi]) => clamp((Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo)), 0, 1))(bounds(h, d)) : d.vals.indexOf(v) / (d.vals.length - 1);
  const fromU = (h, d, u) => { u = clamp(u, 0, 1); if (d.kind === 'log') { const [lo, hi] = bounds(h, d); return Math.exp(Math.log(lo) + u * (Math.log(hi) - Math.log(lo))); } return d.vals[Math.round(u * (d.vals.length - 1))]; };
  // one coordinate per numeric dimension, one-hot (scaled to unit distance) per categorical
  function vec(h, c, D = dims(h)) { const v = []; for (const d of D) { if (d.kind === 'cat') { const on = active(d, c); catVals(h, d).forEach(x => v.push(on && c[d.k] === x ? .7071 : 0)); } else v.push(active(d, c) ? toU(h, d, c[d.k]) : .5); } return v; }
  const catMask = (h, D = dims(h)) => D.flatMap(d => d.kind === 'cat' ? catVals(h, d).map(() => 1) : [0]);
  function randomCfg(h) { const c = {}; for (const d of dims(h)) c[d.k] = d.kind === 'cat' ? pick(catVals(h, d)) : fromU(h, d, U()); return complete(h, c); }
  function fromUnit(h, us, D = dims(h)) { const c = {}; D.forEach((d, i) => { c[d.k] = d.kind === 'cat' ? catVals(h, d)[Math.min(catVals(h, d).length - 1, Math.floor(us[i] * catVals(h, d).length))] : fromU(h, d, us[i]); }); return complete(h, c); }
  function gridSize(h) { return dims(h).reduce((n, d) => n * (d.kind === 'cat' ? catVals(h, d).length : d.k === 'lr' ? 6 : d.kind === 'ord' ? Math.min(3, d.vals.length) : 3), 1); }

  // ------------------------------------------------------------------ the simulated response surface (hidden from samplers)
  const ANNEAL = { cosine: p => (1 - Math.cos(Math.PI * p)) / 2, linear: p => p, wsd: p => p < .85 ? 0 : (p - .85) / .15, onecycle: p => p < .3 ? 0 : (1 - Math.cos(Math.PI * (p - .3) / .7)) / 2 };
  const SBON = { cosine: 0, wsd: .0008, onecycle: .0006, linear: -.0005, constant: -.0022 };
  function target(c) {
    const o = getOpt(c.opt), bs = c.batch / 512, sc = o.id === 'sgd' ? 1 : .5, ideal = Math.log10(3e-4 * o.lrMul * bs ** sc), d = Math.log10(c.lr) - ideal, dist = (d > 0 ? d * 1.25 : -d) / o.lrTol;
    const wf = { 0: .55, 500: .8, 2000: 1, 5000: 1.08 }[c.warmup] || 1, b2f = B2SET.has(o.id) ? clamp(1 + .15 * Math.log10(c.b2 / .05), .6, 1.1) : 1;
    const thr = o.lrMul * .035 * (c.batch >= 512 ? 1.15 : 1) * bs ** sc * (ROBUST.has(o.id) ? Math.sqrt(wf) : wf) * b2f;
    const div = o.id !== 'prodigy' && (c.lr > thr || (dist > 2.3 && d > 0));
    const wdPen = .003 * Math.min(2, Math.abs(Math.log10(Math.max(1e-5, c.wd)) - Math.log10(o.wdBest)));
    const bPen = o.id === 'lamb' ? (c.batch >= 512 ? -.0012 : .002) : Math.abs(Math.log2(bs)) * .0008;
    const sBon = o.id === 'schedulefree' ? .0005 : SBON[c.sched] || 0, warmPen = c.warmup === 0 ? (ROBUST.has(o.id) ? .0004 : .0015) : c.warmup === 5000 ? .0006 : c.warmup === 500 ? .0003 : 0;
    const b2Pen = B2SET.has(o.id) ? .0008 * Math.log10(c.b2 / .05) ** 2 : 0;
    const final = clamp(.933 + o.gain - .014 * dist - wdPen - bPen + sBon - warmPen - b2Pen, .82, .948);
    return { final, div, thr, k: clamp((10 ** d) ** .2, .6, 1.5) * (o.id === 'sgd' ? .8 : 1), A: ANNEAL[c.sched] ? .003 : 0 };
  }
  const TC = new Map(), tk = c => `${c.opt}|${c.lr}|${c.wd}|${c.batch}|${c.sched}|${c.warmup}|${c.b2}`;
  const T = c => { const k = tk(c); let v = TC.get(k); if (!v) { if (TC.size > 5000) TC.clear(); v = target(c); TC.set(k, v); } return v; };
  const fullGpuh = c => 2 * 25 / getOpt(c.opt).speed / 60; // 2 GPUs, 25 sim-minutes at speed 1

  // ------------------------------------------------------------------ trials
  function newTrial(h, c, how, why, budget = 1, extra = {}) {
    const t = { id: ++h.seq, cfg: c, lr: c.lr, opt: c.opt, wd: c.wd, batch: c.batch, sched: c.sched, warmup: c.warmup, how, why, st: 'running', prog: 0, budget, q: .70, noise: N() * .001, obj: NaN, div: false, dead: false, hist: [[0, .70]], gpuh: 0, ...extra };
    h.trials.push(t); return t; }
  function advance(h, t, dp) {
    const p1 = Math.min(t.budget, t.prog + dp), step = p1 - t.prog; if (step <= 0) return; const tg = T(t.cfg);
    t.gpuh += fullGpuh(t.cfg) * step;
    if (tg.div && !t.dead && U() < 1 - Math.exp(-step * (t.cfg.lr > tg.thr * 3 ? 30 : 9))) t.dead = true;
    t.prog = p1;
    if (t.dead) { t.q = NaN; t.obj = NaN; t.div = true; t.st = 'diverged'; t.hist.push([p1, NaN]); return; }
    const an = ANNEAL[t.cfg.sched], goal = tg.final + t.noise - tg.A * (1 - (an ? an(p1) : 1));
    t.q += (goal - t.q) * (1 - Math.exp(-9 * tg.k * step));
    t.obj = +(t.q + N() * .0006).toFixed(4);
    const last = t.hist[t.hist.length - 1]; if (p1 - last[0] >= .02 || p1 >= t.budget) t.hist.push([+p1.toFixed(3), t.obj]);
  }
  const valAt = (t, p) => { let v = NaN; for (const [x, y] of t.hist) { if (x > p + 1e-9) break; v = y; } return v; };
  function observe(h, t) {
    h.obs.push({ id: t.id, c: t.cfg, y: t.div ? NaN : t.obj, p: t.prog, st: t.st, how: t.how }); if (h.obs.length > 600) h.obs.splice(0, h.obs.length - 600);
    if (t.st === 'done' && !t.div) for (let b = 0; b < 10; b++) { const v = valAt(t, b / 10 + .05); if (isFinite(v)) { const L = h.gainBins[b]; L.push(t.obj - v); if (L.length > 60) L.shift(); } }
  }
  // what a partial result would have reached at full budget: the median remaining gain of finished trials
  const gainFrom = (h, p) => { const L = h.gainBins[Math.min(9, Math.floor(p * 10))]; return L.length >= 3 ? quant(L, .5) : .025 * (1 - p); };
  function modelData(h, minP = 0) { const ok = h.obs.filter(o => o.p >= minP); const fin = ok.filter(o => isFinite(o.y)).map(o => o.y + (o.p < .999 ? gainFrom(h, o.p) : 0)), worst = fin.length ? Math.min(...fin) - .01 : .85;
    // a pruned trial was judged worse than its peers: never let its extrapolation rank above the lower quartile of finished trials
    const full = ok.filter(o => o.p >= .999 && isFinite(o.y)).map(o => o.y), cap = full.length >= 3 ? quant(full, .25) : Infinity;
    return ok.map(o => ({ c: o.c, y: isFinite(o.y) ? (o.p < .999 ? Math.min(o.y + gainFrom(h, o.p), cap) : o.y) : worst, bad: !isFinite(o.y) })); }

  // ------------------------------------------------------------------ Sobol (Joe–Kuo direction numbers, first 10 dimensions)
  const JK = [[1, 0, [1]], [2, 1, [1, 3]], [3, 1, [1, 3, 1]], [3, 2, [1, 1, 1]], [4, 1, [1, 1, 3, 3]], [4, 4, [1, 3, 5, 13]], [5, 2, [1, 1, 5, 5, 17]], [5, 4, [1, 1, 5, 5, 5]], [5, 7, [1, 1, 7, 11, 19]]];
  const SOBV = (() => { const B = 30, V = [Array.from({ length: B }, (_, i) => 1 << (B - 1 - i))];
    for (const [s, a, m] of JK) { const v = []; for (let i = 0; i < B; i++) { if (i < s) v.push(m[i] << (B - 1 - i)); else { let x = v[i - s] ^ (v[i - s] >>> s); for (let k = 1; k < s; k++) if ((a >>> (s - 1 - k)) & 1) x ^= v[i - k]; v.push(x); } } V.push(v); } return V; })();
  function sobol(h, n, d) { if (!h.sobShift || h.sobShift.length < d) h.sobShift = Array.from({ length: 10 }, () => Math.floor(U() * 2 ** 30)); const x = [];
    for (let j = 0; j < d; j++) { let r = 0, i = n, b = 0; while (i) { if (i & 1) r ^= SOBV[j % 10][b]; i >>>= 1; b++; } x.push(((r ^ h.sobShift[j]) >>> 0) / 2 ** 30); } return x; }

  // ------------------------------------------------------------------ Gaussian process
  function chol(A, n) { const L = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = A[i * n + j]; for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k]; if (i === j) { if (s <= 1e-12) return null; L[i * n + i] = Math.sqrt(s); } else L[i * n + j] = s / L[j * n + j]; } return L; }
  const fwd = (L, n, b) => { const x = new Float64Array(n); for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i * n + k] * x[k]; x[i] = s / L[i * n + i]; } return x; };
  const bwd = (L, n, b) => { const x = new Float64Array(n); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k]; x[i] = s / L[i * n + i]; } return x; };
  const matern = r => { const s = 2.2360679775 * r; return (1 + s + s * s / 3) * Math.exp(-s); };
  const kern = (a, b, mask, ln, lc) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = (a[i] - b[i]) / (mask[i] ? lc : ln); s += d * d; } return matern(Math.sqrt(s)); };
  function gpFit(X, y, mask, fix) {
    const n = X.length, my = mean(y), sy = Math.sqrt(mean(y.map(v => (v - my) ** 2))) || 1e-3, ys = y.map(v => (v - my) / sy); let best = null;
    for (const ln of fix ? [fix.ln] : [.12, .25, .5, 1]) for (const lc of fix ? [fix.lc] : [.5, 1, 2]) for (const nz of fix ? [fix.nz] : [1e-3, 1e-2, .1]) {
      const K = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { const k = kern(X[i], X[j], mask, ln, lc) + (i === j ? nz : 0); K[i * n + j] = K[j * n + i] = k; }
      const L = chol(K, n); if (!L) continue; const al = bwd(L, n, fwd(L, n, ys)); let nll = 0; for (let i = 0; i < n; i++) nll += .5 * ys[i] * al[i] + Math.log(L[i * n + i]);
      if (!best || nll < best.nll) best = { nll, L, al, ln, lc, nz }; }
    return best && { ...best, X, n, my, sy, mask };
  }
  function gpPred(m, x) { const ks = m.X.map(xi => kern(x, xi, m.mask, m.ln, m.lc)); let mu = 0; for (let i = 0; i < m.n; i++) mu += ks[i] * m.al[i]; const v = fwd(m.L, m.n, ks); let s = 1; for (let i = 0; i < m.n; i++) s -= v[i] * v[i];
    return { mu: m.my + m.sy * mu, sd: m.sy * Math.sqrt(Math.max(1e-9, s)), ks }; }
  function acqVal(acq, mu, sd, best, sy) { const xi = .01 * sy; if (acq === 'ucb') return mu + 2 * sd; if (acq === 'pi') return cdf((mu - best - xi) / sd); const z = (mu - best - xi) / sd; return (mu - best - xi) * cdf(z) + sd * pdf(z); }
  function candidates(h, top, nR, nL) { const D = dims(h), out = []; for (let i = 0; i < nR; i++) out.push(randomCfg(h));
    for (let i = 0; i < nL && top.length; i++) { const b = pick(top), c = { ...b }; for (const d of D) if (U() < .5) c[d.k] = d.kind === 'cat' ? (U() < .2 ? pick(catVals(h, d)) : b[d.k]) : fromU(h, d, toU(h, d, b[d.k]) + N() * .08); out.push(complete(h, c)); } return out; }
  function suggestGP(h, data, pend) {
    const D = dims(h), mask = catMask(h, D), recent = data.slice(-60), X = recent.map(o => vec(h, o.c, D)), y = recent.map(o => o.y);
    const hk = D.map(d => d.k).join() + pool(h).length, reuse = h.gpHyp && h.gpHyp.key === hk && (h.gpHyp.age = (h.gpHyp.age || 0) + 1) % 6;
    let m = gpFit(X, y, mask, reuse ? h.gpHyp : null) || gpFit(X, y, mask); if (!m) return null; if (!reuse) h.gpHyp = { key: hk, ln: m.ln, lc: m.lc, nz: m.nz, age: 0 }; const bestY = Math.max(...y), top = [...recent].sort((a, b) => b.y - a.y).slice(0, 5).map(o => o.c);
    if (pend.length) { const px = pend.slice(0, 16).map(c => vec(h, c, D)), py = px.map(x => gpPred(m, x).mu); const m2 = gpFit([...X, ...px], [...y, ...py], mask, m); if (m2) m = { ...m2, my: m.my, sy: m.sy, ...((() => { const ys = [...y, ...py].map(v => (v - m.my) / m.sy); return { al: bwd(m2.L, m2.n, fwd(m2.L, m2.n, ys)) }; })()) }; }
    const acq = h.acq || 'ei', C = candidates(h, top, acq === 'ts' ? 96 : 240, acq === 'ts' ? 32 : 80); let bi = 0, bv = -Infinity, info = null;
    if (acq === 'ts') { // one joint posterior draw over the candidate set
      const P = C.map(c => gpPred(m, vec(h, c, D))), n = C.length, Kc = new Float64Array(n * n), Xc = C.map(c => vec(h, c, D)), V = P.map(p => fwd(m.L, m.n, p.ks));
      for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = kern(Xc[i], Xc[j], mask, m.ln, m.lc); for (let k = 0; k < m.n; k++) s -= V[i][k] * V[j][k]; Kc[i * n + j] = Kc[j * n + i] = s * m.sy * m.sy + (i === j ? 1e-8 + 1e-6 * m.sy * m.sy : 0); }
      const L = chol(Kc, n); const z = Array.from({ length: n }, N); P.forEach((p, i) => { let s = p.mu; if (L) for (let k = 0; k <= i; k++) s += L[i * n + k] * z[k]; else s += p.sd * z[i]; if (s > bv) { bv = s; bi = i; info = p; } });
    } else C.forEach((c, i) => { const p = gpPred(m, vec(h, c, D)), a = acqVal(acq, p.mu, p.sd, bestY, m.sy); if (a > bv) { bv = a; bi = i; info = p; } });
    h.model = { kind: 'gp', n: m.n, ln: m.ln, lc: m.lc, nz: m.nz, best: bestY, acq, mu: info.mu, sd: info.sd, a: bv, pend: pend.length };
    return { c: C[bi], why: `GP ${acq.toUpperCase()}: μ ${info.mu.toFixed(4)} ± ${info.sd.toFixed(4)}, ${acq === 'ts' ? 'posterior draw' : acq} ${bv.toExponential(2)} over ${C.length} candidates · n=${m.n}, ℓ ${m.ln}/${m.lc}${pend.length ? `, ${pend.length} pending as kriging believers` : ''}` };
  }
  // ------------------------------------------------------------------ random forest (SMAC)
  function grow(X, y, idx, depth) { const ys = idx.map(i => y[i]), m = mean(ys), v = mean(ys.map(x => (x - m) ** 2)); if (idx.length <= 3 || depth > 9 || v < 1e-10) return { m, v };
    const d = X[0].length; let best = null; for (let f = 0; f < d; f++) { if (U() > .75) continue; for (let t = 0; t < 5; t++) { const thr = X[pick(idx)][f]; const L = idx.filter(i => X[i][f] <= thr), Rr = idx.filter(i => X[i][f] > thr); if (!L.length || !Rr.length) continue;
      const sse = a => { const mm = mean(a.map(i => y[i])); return a.reduce((s, i) => s + (y[i] - mm) ** 2, 0); }, s = sse(L) + sse(Rr); if (!best || s < best.s) best = { s, f, thr, L, Rr }; } }
    return best ? { f: best.f, thr: best.thr, l: grow(X, y, best.L, depth + 1), r: grow(X, y, best.Rr, depth + 1) } : { m, v }; }
  const leaf = (t, x) => t.l ? leaf(x[t.f] <= t.thr ? t.l : t.r, x) : t;
  function suggestSMAC(h, data) {
    if (U() < .2) return { c: randomCfg(h), why: 'SMAC random interleave (20% of proposals, keeps the forest honest)' };
    const D = dims(h), X = data.map(o => vec(h, o.c, D)), y = data.map(o => o.y), trees = Array.from({ length: 12 }, () => grow(X, y, X.map(() => ri(X.length)), 0));
    const pred = x => { const ls = trees.map(t => leaf(t, x)), mu = mean(ls.map(l => l.m)); return { mu, sd: Math.sqrt(Math.max(1e-10, mean(ls.map(l => l.v + l.m * l.m)) - mu * mu)) }; };
    const bestY = Math.max(...y), sy = Math.sqrt(mean(y.map(v => (v - mean(y)) ** 2))) || 1e-3, ei = c => { const p = pred(vec(h, c, D)); return [acqVal('ei', p.mu, p.sd, bestY, sy), p]; };
    let C = candidates(h, [], 160, 0), top = [...data].sort((a, b) => b.y - a.y).slice(0, 5).map(o => o.c);
    for (const s of top) { let cur = s, [cv] = ei(cur); for (let it = 0; it < 12; it++) { const nb = candidates(h, [cur], 0, 6); let mv = cv, mc = null; for (const c of nb) { const [v] = ei(c); if (v > mv) { mv = v; mc = c; } } if (!mc) break; cur = mc; cv = mv; } C.push(cur); }
    let bc = null, bv = -Infinity, bp = null; for (const c of C) { const [v, p] = ei(c); if (v > bv) { bv = v; bc = c; bp = p; } }
    h.model = { kind: 'rf', trees: 12, n: data.length, best: bestY, mu: bp.mu, sd: bp.sd, a: bv };
    return { c: bc, why: `SMAC forest EI ${bv.toExponential(2)} (μ ${bp.mu.toFixed(4)} ± ${bp.sd.toFixed(4)}) after local search from the top 5 · 12 trees, n=${data.length}` };
  }
  // ------------------------------------------------------------------ TPE
  function suggestTPE(h, data, pend, tag = 'TPE') {
    const D = dims(h), sorted = [...data].sort((a, b) => b.y - a.y), g = Math.min(Math.ceil(.1 * sorted.length), 25), good = sorted.slice(0, Math.max(1, g)).map(o => o.c), bad = [...sorted.slice(Math.max(1, g)).map(o => o.c), ...pend];
    const dens = (pts, d, v) => { if (d.kind === 'cat') { const vs = catVals(h, d), on = pts.filter(c => active(d, c)); return (on.filter(c => c[d.k] === v).length + 1 / vs.length) / (on.length + 1); }
      const us = pts.filter(c => active(d, c)).map(c => toU(h, d, c[d.k])), m = mean(us), sd = Math.sqrt(mean(us.map(u => (u - m) ** 2))) || .25, bw = clamp(1.06 * sd * Math.max(1, us.length) ** -.2, .04, .4), x = toU(h, d, v);
      return (us.reduce((s, u) => s + pdf((x - u) / bw) / bw, 0) + 1) / (us.length + 1); };
    const draw = (d) => { if (d.kind === 'cat') { const vs = catVals(h, d), on = good.filter(c => active(d, c)); const w = vs.map(v => on.filter(c => c[d.k] === v).length + 1 / vs.length); let r = U() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < vs.length; i++) { r -= w[i]; if (r <= 0) return vs[i]; } return vs[vs.length - 1]; }
      const us = good.filter(c => active(d, c)).map(c => toU(h, d, c[d.k])); if (!us.length || U() < 1 / (us.length + 1)) return fromU(h, d, U()); const m = mean(us), sd = Math.sqrt(mean(us.map(u => (u - m) ** 2))) || .25; return fromU(h, d, pick(us) + N() * clamp(1.06 * sd * us.length ** -.2, .04, .4)); };
    let bc = null, bs = -Infinity; for (let i = 0; i < 24; i++) { const c0 = {}; for (const d of D) c0[d.k] = draw(d); const c = complete(h, c0); let s = 0; for (const d of D) if (active(d, c)) s += Math.log(dens(good, d, c[d.k])) - Math.log(dens(bad, d, c[d.k])); if (s > bs) { bs = s; bc = c; } }
    h.model = { kind: 'tpe', n: data.length, good: good.length, bad: bad.length, lg: bs, pend: pend.length };
    return { c: bc, why: `${tag}: best log l/g ${bs.toFixed(2)} of 24 draws from l(x) · γ split ${good.length} good / ${data.length - good.length} bad${pend.length ? ` + ${pend.length} pending as constant liars` : ''}` };
  }
  // ------------------------------------------------------------------ CMA-ES
  function cmaInit(h) { const D = dims(h).filter(d => d.kind !== 'cat'), d = D.length, lam = 4 + Math.floor(3 * Math.log(Math.max(1, d))), mu = Math.floor(lam / 2);
    let w = Array.from({ length: mu }, (_, i) => Math.log(mu + .5) - Math.log(i + 1)); const sw = w.reduce((a, b) => a + b, 0); w = w.map(x => x / sw); const mueff = 1 / w.reduce((a, b) => a + b * b, 0);
    const I = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => +(i === j)));
    return { key: D.map(x => x.k).join(','), D: D.map(x => x.k), d, lam, mu, w, mueff, cc: (4 + mueff / d) / (d + 4 + 2 * mueff / d), cs: (mueff + 2) / (d + mueff + 5), c1: 2 / ((d + 1.3) ** 2 + mueff), cmu: Math.min(1 - 2 / ((d + 1.3) ** 2 + mueff), 2 * (mueff - 2 + 1 / mueff) / ((d + 2) ** 2 + mueff)),
      damps: 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (d + 1)) - 1) + (mueff + 2) / (d + mueff + 5), chiN: Math.sqrt(d) * (1 - 1 / (4 * d) + 1 / (21 * d * d)), m: Array(d).fill(.5), sigma: .3, C: I, A: I.map(r => [...r]), pc: Array(d).fill(0), ps: Array(d).fill(0), gen: 0, told: [], elite: [] }; }
  function suggestCMA(h) {
    const key = dims(h).filter(d => d.kind !== 'cat').map(x => x.k).join(','); if (!h.cma || h.cma.key !== key) h.cma = cmaInit(h); const S = h.cma, z = Array.from({ length: S.d }, N);
    const x = S.m.map((m, i) => clamp(m + S.sigma * S.A[i].reduce((s, a, j) => s + a * z[j], 0), 0, 1)), c = {};
    S.D.forEach((k, i) => c[k] = fromU(h, DIM[k], x[i]));
    for (const d of dims(h).filter(d => d.kind === 'cat')) { const el = S.elite.filter(e => active(d, e)); c[d.k] = el.length && U() < .8 ? pick(el)[d.k] : pick(catVals(h, d)); }
    return { c: complete(h, c), x, why: `CMA-ES gen ${S.gen} · σ ${S.sigma.toFixed(3)} · λ ${S.lam}, μ ${S.mu} over ${S.d} continuous dims; categoricals from the elite (80%)` };
  }
  function cmaTell(h, x, c, y) { const S = h.cma; if (!S || !x || x.length !== S.d) return; S.told.push({ x, c, y }); if (S.told.length < S.lam) return;
    const sel = S.told.sort((a, b) => b.y - a.y).slice(0, S.mu), d = S.d, Y = sel.map(o => o.x.map((v, i) => (v - S.m[i]) / S.sigma)), yw = Array(d).fill(0); Y.forEach((y, k) => y.forEach((v, i) => yw[i] += S.w[k] * v));
    S.m = S.m.map((m, i) => clamp(m + S.sigma * yw[i], 0, 1));
    const Ainv = (() => { const n = d, L = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) L[i * n + j] = S.A[i][j]; return fwd(L, n, yw); })();
    S.ps = S.ps.map((p, i) => (1 - S.cs) * p + Math.sqrt(S.cs * (2 - S.cs) * S.mueff) * Ainv[i]); const psn = Math.sqrt(S.ps.reduce((s, v) => s + v * v, 0));
    const hs = psn / Math.sqrt(1 - (1 - S.cs) ** (2 * (S.gen + 1))) / S.chiN < 1.4 + 2 / (d + 1);
    S.pc = S.pc.map((p, i) => (1 - S.cc) * p + (hs ? Math.sqrt(S.cc * (2 - S.cc) * S.mueff) * yw[i] : 0));
    S.C = S.C.map((row, i) => row.map((cij, j) => (1 - S.c1 - S.cmu) * cij + S.c1 * (S.pc[i] * S.pc[j] + (hs ? 0 : S.cc * (2 - S.cc) * cij)) + S.cmu * Y.reduce((s, y, k) => s + S.w[k] * y[i] * y[j], 0)));
    S.sigma = clamp(S.sigma * Math.exp((S.cs / S.damps) * (psn / S.chiN - 1)), .02, .6);
    const n = d, Cf = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) Cf[i * n + j] = S.C[i][j] + (i === j ? 1e-10 : 0); const L = chol(Cf, n);
    if (L) S.A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => j <= i ? L[i * n + j] : 0)); S.elite = sel.map(o => o.c); S.gen++; S.told = []; }

  // ------------------------------------------------------------------ proposing a configuration
  function propose(h, minP = 0) {
    const m = h.method, D = dims(h), data = modelData(h, minP), pend = h.trials.filter(t => t.st === 'running' || t.st === 'queued').map(t => t.cfg), n0 = Math.max(6, D.length + 2);
    if (m === 'grid') { const n = gridSize(h), i = (h.gridI = (h.gridI || 0) + 1) - 1; let r = i % n; const c = {};
      for (const d of D) { const vs = d.kind === 'cat' ? catVals(h, d) : d.k === 'lr' ? [0, .2, .4, .6, .8, 1].map(u => fromU(h, d, u)) : d.kind === 'ord' ? [d.vals[1], d.vals[Math.floor(d.vals.length / 2)], d.vals[d.vals.length - 2]] : [0, .5, 1].map(u => fromU(h, d, u)); c[d.k] = vs[r % vs.length]; r = Math.floor(r / vs.length); }
      return { c: complete(h, c), why: `grid cell ${i % n + 1} of ${n}${i >= n ? ' (second pass)' : ''}` }; }
    if (m === 'sobol' || ((m === 'bayes' || m === 'smac') && data.length < n0)) { const i = (h.sobI = (h.sobI || 0) + 1); const us = sobol(h, i, D.length); return { c: fromUnit(h, us, D), why: `${m === 'sobol' ? 'Sobol' : 'initial design: Sobol'} point ${i} (scrambled, ${D.length}-d)` }; }
    if (m === 'bayes') return suggestGP(h, data, pend) || { c: randomCfg(h), why: 'GP fit failed; random' };
    if (m === 'smac') return suggestSMAC(h, data);
    if ((m === 'tpe' || m === 'bohb') && data.length >= (m === 'bohb' ? D.length + 1 : 10)) return suggestTPE(h, data, pend, m === 'bohb' ? `BOHB-TPE on budget ≥ ${(+minP).toFixed(2)}` : 'TPE');
    if (m === 'cmaes') return suggestCMA(h);
    return { c: randomCfg(h), why: m === 'tpe' || m === 'bohb' ? `random startup (${data.length} of ${m === 'bohb' ? D.length + 1 : 10} observations)` : 'random draw' };
  }

  // ------------------------------------------------------------------ schedulers
  const mode = h => h.method === 'hyperband' || h.method === 'bohb' ? 'hb' : h.method === 'pbt' ? 'pbt' : h.early ? (h.pruner || 'asha') : 'none';
  const rungs = h => { const out = []; for (let b = 1 / 27; b < .999; b *= h.eta) out.push(b); return out; };
  const smax = h => Math.max(1, Math.floor(Math.log(27) / Math.log(h.eta) + 1e-9));
  function hbOpen(h) { const S = h.hb, s = S.next, n = Math.ceil((smax(h) + 1) / (s + 1) * h.eta ** s); S.next = s > 0 ? s - 1 : smax(h); const b = { id: ++S.seq, s, rung: 0, n, r: h.eta ** -s, members: [], launched: 0 }; S.br.push(b); return b; }
  function hbStep(h) { const S = h.hb; for (const b of S.br) { if (b.done) continue; const ms = b.members.map(id => h.trials.find(t => t.id === id)).filter(Boolean);
      if (b.launched < b.n || ms.some(t => t.st === 'running' || t.st === 'queued')) continue;
      if (b.rung >= b.s) { b.done = true; continue; }
      const alive = ms.filter(t => t.st === 'paused').sort((x, y) => y.obj - x.obj), k = Math.max(1, Math.floor(alive.length / h.eta)), nb = Math.min(1, b.r * h.eta ** (b.rung + 1));
      alive.forEach((t, i) => { if (i < k) { t.st = 'queued'; t.budget = nb; t.why = `HB bracket ${b.id} (s=${b.s}): promoted to rung ${b.rung + 1}, budget ${fmtB(nb)} (top ${k} of ${alive.length})`; } else { t.st = 'pruned'; observe(h, t); } });
      b.members = alive.slice(0, k).map(t => t.id); b.rung++; }
    S.br = S.br.filter(b => !b.done || S.br.indexOf(b) > S.br.length - 6); }
  const fmtB = b => b >= .999 ? 'full' : '1/' + Math.round(1 / b);
  function hbNext(h) { const q = h.trials.find(t => t.st === 'queued'); if (q) { q.st = 'running'; return q; }
    let b = h.hb.br.find(x => !x.done && x.rung === 0 && x.launched < x.n) || hbOpen(h);
    const minP = h.method === 'bohb' ? bohbBudget(h) : 0, p = h.method === 'bohb' ? propose(h, minP) : { c: randomCfg(h), why: 'random draw' };
    const t = newTrial(h, p.c, h.method === 'bohb' ? 'BOHB' : 'HB', `${p.why} · bracket ${b.id} (s=${b.s}) rung 0, budget ${fmtB(b.r)}`, b.r, { bracket: b.id }); b.members.push(t.id); b.launched++; return t; }
  function bohbBudget(h) { const D = dims(h).length; for (const b of [1, 1 / 3, 1 / 9, 1 / 27]) if (h.obs.filter(o => o.p >= b - 1e-6).length >= D + 1) return b - 1e-6; return 0; }
  // PBT: a population trains concurrently; at every ready interval the bottom quartile copies a top-quartile member's weights and perturbs its hyperparameters
  function pbtStart(h, n) { const S = h.pbtS = { gen: (h.pbtS ? h.pbtS.gen + 1 : 1), members: [], ready: {}, events: [] }, prev = h.trials.filter(t => t.st === 'done' && !t.div).sort((a, b) => b.obj - a.obj).slice(0, 4);
    for (let i = 0; i < n; i++) { const p = prev.length && i < n / 2 ? { c: explore(h, pick(prev).cfg), why: 'seeded from the previous population, perturbed' } : propose(h); const t = newTrial(h, p.c, 'PBT', `PBT population ${S.gen}, member ${i + 1}: ${p.why}`, 1, { member: i + 1 }); S.members.push(t.id); S.ready[t.id] = 0; } }
  function explore(h, c) { const o = { ...c }; for (const k of ['lr', 'wd']) if (dims(h).some(d => d.k === k)) o[k] = U() < .2 ? fromU(h, DIM[k], U()) : clamp(o[k] * (U() < .5 ? .8 : 1.2), ...bounds(h, DIM[k])); return complete(h, o); }
  function pbtStep(h) { const S = h.pbtS; if (!S) return; const ms = S.members.map(id => h.trials.find(t => t.id === id)).filter(Boolean); if (!ms.length) return;
    const rank = [...ms].sort((a, b) => (isFinite(b.obj) ? b.obj : -1) - (isFinite(a.obj) ? a.obj : -1)), q = Math.max(1, Math.floor(ms.length / 4)), top = rank.slice(0, q).filter(t => !t.dead), bottom = new Set(rank.slice(-q).map(t => t.id));
    for (const t of ms) { const ready = t.st === 'diverged' || (t.st === 'running' && t.prog - S.ready[t.id] >= .1); if (!ready) continue; S.ready[t.id] = t.prog;
      if ((bottom.has(t.id) || t.dead) && top.length && !top.includes(t)) { const d = pick(top), nc = explore(h, d.cfg), ch = ['lr', 'wd'].filter(k => nc[k] !== t.cfg[k]).map(k => `${k} ${(nc[k] / d.cfg[k]).toFixed(2)}×`).join(', ');
        S.events.push({ at: +d.prog.toFixed(2), from: d.id, to: t.id, was: t.dead ? 'diverged' : fx4(t.obj), lr: nc.lr }); if (S.events.length > 60) S.events.shift();
        Object.assign(t, { cfg: nc, lr: nc.lr, wd: nc.wd, opt: nc.opt, batch: nc.batch, sched: nc.sched, warmup: nc.warmup, q: d.q, prog: d.prog, obj: d.obj, dead: false, div: false, st: 'running', parent: d.id, why: `PBT: exploited #${d.id} at ${(d.prog * 100).toFixed(0)}% (copied weights), explored ${ch || 'same values'}` });
        t.hist.push([d.prog, NaN]); t.hist.push([d.prog, d.obj]); S.ready[t.id] = d.prog; } }
    if (ms.every(t => t.st === 'done' || t.st === 'diverged')) { ms.forEach(t => t.st === 'diverged' || observe(h, t)); return 'restart'; } }
  const fx4 = v => isFinite(v) ? v.toFixed(4) : 'NaN';

  // ------------------------------------------------------------------ one sim minute of the study
  function tick(h, workers) {
    ensure(h); const md = mode(h), W = workers != null ? workers : Math.floor(h.gpus / 2), rg = rungs(h);
    if (md === 'hb' && !h.hb) h.hb = { br: [], next: smax(h), seq: 0 };
    for (const t of h.trials.filter(t => t.st === 'running')) {
      const before = t.prog; advance(h, t, .04 * getOpt(t.opt).speed);
      if (t.st === 'diverged') { if (md !== 'pbt') observe(h, t); if (h.cma && t.x) cmaTell(h, t.x, t.cfg, modelData(h).reduce((a, o) => Math.min(a, o.y), .9) - .01); continue; }
      if (md === 'asha' && !t.bracket && !t.member) for (const b of rg) if (before < b - 1e-9 && t.prog >= b - 1e-9) { h.asha = h.asha || {}; const L = h.asha[b.toFixed(4)] = h.asha[b.toFixed(4)] || []; const v = t.obj, cut = L.length >= h.eta ? quant(L, 1 - 1 / h.eta) : -1; L.push(v); if (L.length > 300) L.shift();
        if (v < cut) { t.st = 'pruned'; t.why += ` · ASHA stopped it at rung ${fmtB(b)}: ${fx4(v)} below the top-1/${h.eta} cut ${fx4(cut)}`; observe(h, t); break; } }
      if (md === 'median' && !t.bracket && !t.member && t.prog >= .2 && Math.floor(before * 10) !== Math.floor(t.prog * 10)) { const p = Math.floor(t.prog * 10) / 10, others = h.trials.filter(o => o !== t && o.prog >= p && !o.div).map(o => valAt(o, p)).filter(isFinite);
        if (others.length >= 5 && t.obj < quant(others, .5)) { t.st = 'pruned'; t.why += ` · median pruner at ${(p * 100).toFixed(0)}%: ${fx4(t.obj)} < median ${fx4(quant(others, .5))}`; observe(h, t); } }
      if (t.st !== 'running') { if (h.cma && t.x && t.st === 'pruned') cmaTell(h, t.x, t.cfg, t.obj + gainFrom(h, t.prog)); continue; }
      if (t.prog >= t.budget - 1e-9) { if (t.budget >= .999) { t.st = 'done'; if (md !== 'pbt') observe(h, t); if (h.cma && t.x) cmaTell(h, t.x, t.cfg, t.obj); } else { t.st = 'paused'; observe(h, t); } }
    }
    if (md === 'hb') hbStep(h);
    if (md === 'pbt') { if (!h.pbtS || !h.pbtS.members.some(id => h.trials.some(t => t.id === id))) pbtStart(h, Math.max(4, Math.min(W, h.par))); else if (pbtStep(h) === 'restart') pbtStart(h, Math.max(4, Math.min(W, h.par))); }
    let run = h.trials.filter(t => t.st === 'running').length;
    if (md !== 'pbt') while (run < W) { if (md === 'hb') hbNext(h); else { const p = propose(h); const t = newTrial(h, p.c, LABEL[h.method] || h.method, p.why); if (p.x) t.x = p.x; } run++; }
    else if (run > W) h.trials.filter(t => t.st === 'running').slice(W).forEach(t => t.st = 'queued');
    else h.trials.filter(t => t.st === 'queued' && t.member).slice(0, W - run).forEach(t => t.st = 'running');
    // incumbent and trimming
    const done = h.trials.filter(t => t.st === 'done' && !t.div); for (const t of done) if (h.best == null || t.obj > h.best) { h.best = t.obj; h.bestTrial = t; }
    h.spent = (h.spent || 0) + h.trials.filter(t => t.st === 'running').length * 2 / 60; if (h.best != null && (!h.curve.length || h.curve[h.curve.length - 1][1] !== h.best || h.clock % 10 === 0)) h.curve.push([+h.spent.toFixed(2), h.best]); if (h.curve.length > 400) h.curve.splice(0, h.curve.length - 400);
    h.clock = (h.clock || 0) + 1;
    if (h.trials.length > 260) { const keep = new Set([...(h.hb ? h.hb.br.flatMap(b => b.members) : []), ...(h.pbtS ? h.pbtS.members : []), h.bestTrial && h.bestTrial.id]); const fin = h.trials.filter(t => !keep.has(t.id) && !['running', 'queued', 'paused'].includes(t.st)); const drop = new Set(fin.slice(0, h.trials.length - 240).map(t => t.id)); h.trials = h.trials.filter(t => !drop.has(t.id)); }
  }
  const LABEL = { random: 'Random', grid: 'Grid', sobol: 'Sobol', bayes: 'GP', smac: 'SMAC', tpe: 'TPE', cmaes: 'CMA-ES' };
  // a trial for the incident setups (already part-way through training)
  function make(h) { ensure(h); const p = propose(h), t = newTrial(h, p.c, LABEL[h.method] || h.method, p.why); if (p.x) t.x = p.x; h.trials.pop(); advance(h, t, U() * .3); if (t.st === 'diverged') { t.st = 'running'; t.dead = false; t.div = false; t.q = .7; t.obj = NaN; } return t; }
  function reset(h) { Object.assign(h, { trials: [], obs: [], curve: [], best: null, bestTrial: null, hb: null, pbtS: null, cma: null, asha: null, gridI: 0, sobI: 0, spent: 0, model: null, gainBins: Array.from({ length: 10 }, () => []) }); }
  function act(b, c, arg, M) { const h = ensure(M.hpo);
    if (b === 'optx') { if (h.optSpace !== 'custom') h.optCustom = [...pool(h)]; h.optSpace = 'custom'; const s = new Set(h.optCustom); s.has(arg) ? s.delete(arg) : s.add(arg); if (!s.size) s.add(arg); h.optCustom = [...s]; return `Optimizer space: ${s.has(arg) ? 'added' : 'removed'} ${getOpt(arg).name} (${s.size} in the sweep)`; }
    if (b === 'tune') { h.tune[c] = !h.tune[c]; h.cma = null; return `${h.tune[c] ? 'Tune' : 'Fix'} ${DIM[c].name}`; }
    if (b === 'pruner') { h.pruner = arg; h.early = arg !== 'none'; return `Early stopping → ${arg === 'none' ? 'off' : arg === 'asha' ? 'ASHA' : 'median pruner'}`; }
    if (b === 'eta') { h.eta = +arg; h.hb = null; return `Reduction factor η → ${arg}`; }
    if (b === 'reset') { reset(h); return 'Cleared the study history'; }
  }
  function onMethod(h) { ensure(h); h.hb = null; h.pbtS = null; h.cma = null; h.trials.forEach(t => { if (t.st === 'running' || t.st === 'queued' || t.st === 'paused') { t.budget = 1; t.st = 'running'; t.bracket = t.member = undefined; } }); }

  // ------------------------------------------------------------------ analysis
  function leaderboard(h) { const by = {}; for (const t of h.trials) (by[t.opt] = by[t.opt] || []).push(t);
    return SIM().OPT_LIST.filter(o => pool(h).includes(o.id) || by[o.id]).map(o => { const ts = by[o.id] || [], fin = ts.filter(t => t.st === 'done' && !t.div), dv = ts.filter(t => t.div).length, b = fin.reduce((a, t) => !a || t.obj > a.obj ? t : a, null);
      return { o, n: ts.length, done: fin.length, best: b ? b.obj : null, bestLr: b ? b.lr : null, med: fin.length ? quant(fin.map(t => t.obj), .5) : null, div: ts.length ? dv / ts.length : 0, gpuh: ts.reduce((s, t) => s + t.gpuh, 0) }; }); }
  function importance(h) { const data = modelData(h).filter(o => !o.bad); if (data.length < 12) return null; const y = data.map(o => o.y), m = mean(y), tot = y.reduce((s, v) => s + (v - m) ** 2, 0) || 1e-12;
    return dims(h).map(d => { const groups = {}; data.forEach((o, i) => { if (!active(d, o.c)) return; const key = d.kind === 'cat' ? o.c[d.k] : Math.min(4, Math.floor(toU(h, d, o.c[d.k]) * 5)); (groups[key] = groups[key] || []).push(y[i]); });
      return { d, share: Object.values(groups).reduce((s, g) => s + g.length * (mean(g) - m) ** 2, 0) / tot }; }).sort((a, b) => b.share - a.share); }
  function pareto(h) { const pts = h.trials.filter(t => t.st === 'done' && !t.div).map(t => ({ t, y: t.obj, cost: fullGpuh(t.cfg), mem: getOpt(t.opt).stateB })); const front = pts.filter(p => !pts.some(q => q !== p && q.y >= p.y && q.cost <= p.cost && (q.y > p.y || q.cost < p.cost))).sort((a, b) => a.cost - b.cost); return { pts, front }; }
  const OPTC = new Map();
  function optimum(h) { const key = [pool(h).join(','), h.lo, h.hi, JSON.stringify(h.tune)].join('|'); if (OPTC.has(key)) return OPTC.get(key); let best = null; const f = fixed(h), D = dims(h), has = k => D.some(d => d.k === k);
    for (const opt of has('opt') ? pool(h) : [f.opt]) for (const batch of has('batch') ? BATCH : [f.batch]) for (const sched of has('sched') && opt !== 'schedulefree' ? SIM().SCHEDULES : [f.sched]) for (const warmup of has('warmup') ? WARM : [f.warmup]) for (const b2 of has('b2') && B2SET.has(opt) ? [1e-4, 1e-3, .01, .05, .1] : [f.b2]) for (let i = 0; i <= 24; i++) for (let j = 0; j <= (has('wd') ? 12 : 0); j++) {
      const c = complete(h, { opt, batch, sched, warmup, b2, lr: Math.exp(Math.log(h.lo) + i / 24 * (Math.log(h.hi) - Math.log(h.lo))), wd: has('wd') ? Math.exp(Math.log(1e-4) + j / 12 * (Math.log(.5) - Math.log(1e-4))) : f.wd }), tg = target(c); if (!tg.div && (!best || tg.final > best.final)) best = { final: tg.final, c }; }
    OPTC.set(key, best); return best; }
  // the same space and budget, every method, several seeds; regret of the recommended configuration against the true optimum
  const BENCH = ['random', 'sobol', 'grid', 'bayes', 'smac', 'tpe', 'cmaes', 'random+asha', 'hyperband', 'bohb', 'pbt'];
  function benchRun(h0, method, seed, budget) { const saved = R; R = mkR(seed * 7919 + BENCH.indexOf(method) * 104729); const [m, pr] = method.split('+');
    const h = ensure({ status: 'running', method: m, acq: h0.acq, optSpace: h0.optSpace, optCustom: [...(h0.optCustom || [])], tune: { ...h0.tune }, early: pr === 'asha', pruner: pr || 'none', eta: h0.eta, lo: h0.lo, hi: h0.hi, par: 4, trials: [], gpus: 8 });
    const opt = optimum(h), pts = []; let inc = null;
    try { for (let k = 0; k < 4000 && (h.spent || 0) < budget; k++) { tick(h, 4); const b = h.bestTrial; if (b && b !== inc) inc = b; if (k % 5 === 0) pts.push([+(h.spent || 0).toFixed(2), inc ? Math.max(1e-5, opt.final - target(inc.cfg).final) : null]); } }
    finally { R = saved; }
    return { method, seed, pts, regret: inc ? Math.max(1e-5, opt.final - target(inc.cfg).final) : null, trials: h.seq, inc: inc && inc.cfg }; }

  G.MLHPO = { DIMS, DIM, BATCH, WARM, B2SET, ensure, pool, dims, gridSize, tick, make, act, onMethod, reset, mode, rungs, smax, fmtB, valAt, leaderboard, importance, pareto, optimum, target, fullGpuh, BENCH, benchRun, LABEL, gainFrom };
  if (typeof module !== 'undefined') module.exports = G.MLHPO;
})();
