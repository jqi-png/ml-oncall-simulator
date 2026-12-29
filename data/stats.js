/* Area XVI · DATA deck statistics kernel. No dependencies; runs in the browser and in Node.
 * Distributions (normal, t, F, chi-square via regularised incomplete beta and gamma), correlation (Pearson,
 * Spearman, mutual information, Cramér's V, correlation ratio), tests (Welch t, Mann–Whitney U, chi-square,
 * one-way ANOVA, Kolmogorov–Smirnov, Jarque–Bera, permutation, bootstrap, Granger), multiple-testing correction
 * (Bonferroni, Benjamini–Hochberg), linear algebra (solve, inverse, Jacobi eigen), OLS, logistic regression
 * (Newton/IRLS with a small ridge), ROC AUC, cross-correlation, PCA and hierarchical ordering.
 * window.DStat
 */
(() => {
  const S = {};
  // ------------------------------------------------------------------ random
  S.rng = seed => { let a = seed >>> 0 || 1; const f = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    let spare = null; f.norm = () => { if (spare != null) { const s = spare; spare = null; return s; } let u = 0, v = 0; while (!u) u = f(); v = f(); const r = Math.sqrt(-2 * Math.log(u)); spare = r * Math.sin(2 * Math.PI * v); return r * Math.cos(2 * Math.PI * v); };
    f.pois = l => { if (l > 40) return Math.max(0, Math.round(l + Math.sqrt(l) * f.norm())); let k = 0, p = 1; const L = Math.exp(-l); do { k++; p *= f(); } while (p > L); return k - 1; };
    f.pick = a => a[Math.floor(f() * a.length)]; f.wpick = (a, w) => { let r = f() * w.reduce((x, y) => x + y, 0); for (let i = 0; i < a.length; i++) { r -= w[i]; if (r <= 0) return a[i]; } return a[a.length - 1]; };
    return f; };

  // ------------------------------------------------------------------ descriptive
  const ok = v => v != null && v === v && isFinite(v);
  S.ok = ok;
  S.clean = x => x.filter(ok);
  S.mean = x => { let s = 0, n = 0; for (const v of x) if (ok(v)) { s += v; n++; } return n ? s / n : NaN; };
  S.var = x => { const m = S.mean(x); let s = 0, n = 0; for (const v of x) if (ok(v)) { s += (v - m) ** 2; n++; } return n > 1 ? s / (n - 1) : NaN; };
  S.sd = x => Math.sqrt(S.var(x));
  S.sorted = x => S.clean(x).sort((a, b) => a - b);
  S.q = (s, p) => { if (!s.length) return NaN; const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
  S.median = x => S.q(S.sorted(x), .5);
  S.skew = x => { const c = S.clean(x), n = c.length, m = S.mean(c), sd = Math.sqrt(c.reduce((a, v) => a + (v - m) ** 2, 0) / n); return n > 2 && sd ? c.reduce((a, v) => a + ((v - m) / sd) ** 3, 0) / n : 0; };
  S.kurt = x => { const c = S.clean(x), n = c.length, m = S.mean(c), sd = Math.sqrt(c.reduce((a, v) => a + (v - m) ** 2, 0) / n); return n > 3 && sd ? c.reduce((a, v) => a + ((v - m) / sd) ** 4, 0) / n - 3 : 0; };
  S.ranks = x => { const idx = x.map((v, i) => [v, i]).filter(p => ok(p[0])).sort((a, b) => a[0] - b[0]), r = new Array(x.length).fill(null); let i = 0;
    while (i < idx.length) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const rk = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = rk; i = j + 1; } return r; };
  S.hist = (x, bins = 20, lo, hi) => { const c = S.clean(x); lo = lo ?? Math.min(...c); hi = hi ?? Math.max(...c); if (hi === lo) hi = lo + 1; const h = new Array(bins).fill(0); for (const v of c) h[Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / (hi - lo) * bins)))]++; return { h, lo, hi, w: (hi - lo) / bins }; };

  // ------------------------------------------------------------------ special functions
  S.erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + .3275911 * x), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x); return s * y; };
  S.ncdf = z => { if (z < -8) return 0; if (z > 8) return 1; // higher-precision normal CDF (Hart / West)
    const a = Math.abs(z); let p; if (a > 37) p = 0; else { const e = Math.exp(-a * a / 2); if (a < 7.07106781186547) { const n = ((((((.0352624965998911 * a + .700383064443688) * a + 6.37396220353165) * a + 33.912866078383) * a + 112.079291497871) * a + 221.213596169931) * a + 220.206867912376), d = (((((((.0883883476483184 * a + 1.75566716318264) * a + 16.064177579207) * a + 86.7807322029461) * a + 296.564248779674) * a + 637.333633378831) * a + 793.826512519948) * a + 440.413735824752); p = e * n / d; } else { const b = a + 1 / (a + 2 / (a + 3 / (a + 4 / (a + .65)))); p = e / b / 2.506628274631; } }
    return z > 0 ? 1 - p : p; };
  S.nppf = p => { if (p <= 0) return -Infinity; if (p >= 1) return Infinity; // Acklam
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572], c = [-.007784894002430293, -.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], d = [.007784695709041462, .3224671290700398, 2.445134137142996, 3.754408661907416];
    const pl = .02425; let q, r; if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - pl) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - .5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); };
  S.lgamma = x => { const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, .1208650973866179e-2, -.5395239384953e-5]; let y = x, t = x + 5.5; t -= (x + .5) * Math.log(t); let s = 1.000000000190015; for (const c of g) s += c / ++y; return -t + Math.log(2.5066282746310005 * s / x); };
  function betacf(a, b, x) { const MAXIT = 300, EPS = 3e-14, FP = 1e-300; let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < FP) d = FP; d = 1 / d; let h = d;
    for (let m = 1; m <= MAXIT; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < FP) d = FP; c = 1 + aa / c; if (Math.abs(c) < FP) c = FP; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < FP) d = FP; c = 1 + aa / c; if (Math.abs(c) < FP) c = FP; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break; } return h; }
  S.betai = (a, b, x) => { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(S.lgamma(a + b) - S.lgamma(a) - S.lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)); return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b; };
  S.gammp = (a, x) => { if (x <= 0) return 0; const gln = S.lgamma(a);
    if (x < a + 1) { let ap = a, sum = 1 / a, del = sum; for (let n = 0; n < 500; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 3e-14) break; } return sum * Math.exp(-x + a * Math.log(x) - gln); }
    let b = x + 1 - a, c = 1e300, d = 1 / b, h = d; for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-14) break; } return 1 - Math.exp(-x + a * Math.log(x) - gln) * h; };
  S.tp2 = (t, df) => df > 0 && isFinite(t) ? S.betai(df / 2, .5, df / (df + t * t)) : isFinite(t) ? 1 : 0; // two-sided p
  S.tppf = (p, df) => { let lo = 0, hi = 1e3; for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; (1 - S.tp2(m, df) / 2) < p ? lo = m : hi = m; } return (lo + hi) / 2; };
  S.fp = (F, d1, d2) => F > 0 ? S.betai(d2 / 2, d1 / 2, d2 / (d2 + d1 * F)) : 1; // upper tail
  S.chip = (x, k) => x > 0 ? 1 - S.gammp(k / 2, x / 2) : 1; // upper tail

  // ------------------------------------------------------------------ association
  S.pearson = (x, y) => { let n = 0, sx = 0, sy = 0; for (let i = 0; i < x.length; i++) if (ok(x[i]) && ok(y[i])) { n++; sx += x[i]; sy += y[i]; } if (n < 3) return { r: NaN, n };
    const mx = sx / n, my = sy / n; let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < x.length; i++) if (ok(x[i]) && ok(y[i])) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
    const r = sxx && syy ? Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))) : NaN; return { r, n }; };
  S.rP = (r, n) => { if (!isFinite(r) || n < 4) return NaN; if (Math.abs(r) >= 1) return 0; const t = r * Math.sqrt((n - 2) / (1 - r * r)); return S.tp2(t, n - 2); };
  S.rCI = (r, n, a = .05) => { if (n < 4 || !isFinite(r)) return [NaN, NaN]; const z = Math.atanh(Math.max(-.999999, Math.min(.999999, r))), se = 1 / Math.sqrt(n - 3), k = S.nppf(1 - a / 2); return [Math.tanh(z - k * se), Math.tanh(z + k * se)]; };
  S.spearman = (x, y) => { const m = x.map((v, i) => ok(v) && ok(y[i])), xr = S.ranks(x.map((v, i) => m[i] ? v : null)), yr = S.ranks(y.map((v, i) => m[i] ? v : null)); return S.pearson(xr, yr); };
  // discretise: numeric → quantile bins, categorical → codes. null → -1 (excluded)
  S.codes = (x, kind, bins = 10) => { if (kind === 'num') { const s = S.sorted(x); if (!s.length) return x.map(() => -1); const cuts = []; for (let i = 1; i < bins; i++) cuts.push(S.q(s, i / bins)); const u = [...new Set(cuts)];
      return x.map(v => { if (!ok(v)) return -1; let k = 0; while (k < u.length && v > u[k]) k++; return k; }); }
    const m = new Map(); return x.map(v => v == null || v === '' ? -1 : (m.has(v) ? m.get(v) : (m.set(v, m.size), m.size - 1))); };
  S.mi = (a, b) => { const n0 = a.length, J = new Map(), A = new Map(), B = new Map(); let n = 0; for (let i = 0; i < n0; i++) { if (a[i] < 0 || b[i] < 0) continue; n++; const k = a[i] * 4096 + b[i]; J.set(k, (J.get(k) || 0) + 1); A.set(a[i], (A.get(a[i]) || 0) + 1); B.set(b[i], (B.get(b[i]) || 0) + 1); }
    if (!n) return { mi: 0, ha: 0, hb: 0, n: 0 }; let mi = 0; J.forEach((c, k) => { const ai = Math.floor(k / 4096), bi = k % 4096; mi += c / n * Math.log(c * n / (A.get(ai) * B.get(bi))); });
    const H = M => { let h = 0; M.forEach(c => h -= c / n * Math.log(c / n)); return h; };
    // Miller–Madow bias correction so pure noise reads ≈ 0
    const bias = ((J.size - 1) - (A.size - 1) - (B.size - 1)) / (2 * n); return { mi: Math.max(0, mi - bias), raw: mi, ha: H(A), hb: H(B), n }; };
  S.ic = mi => Math.sqrt(1 - Math.exp(-2 * mi)); // Linfoot information coefficient: comparable to |r|
  S.table = (a, b) => { const ka = [...new Set(a.filter(v => v >= 0))].sort((x, y) => x - y), kb = [...new Set(b.filter(v => v >= 0))].sort((x, y) => x - y), ia = new Map(ka.map((k, i) => [k, i])), ib = new Map(kb.map((k, i) => [k, i])), t = ka.map(() => kb.map(() => 0));
    for (let i = 0; i < a.length; i++) if (a[i] >= 0 && b[i] >= 0) t[ia.get(a[i])][ib.get(b[i])]++; return t; };
  S.chi2 = t => { const R = t.map(r => r.reduce((a, b) => a + b, 0)), C = t[0].map((_, j) => t.reduce((a, r) => a + r[j], 0)), n = R.reduce((a, b) => a + b, 0); let x = 0, low = 0;
    t.forEach((r, i) => r.forEach((o, j) => { const e = R[i] * C[j] / n; if (e > 0) x += (o - e) ** 2 / e; if (e < 5) low++; })); const df = (t.length - 1) * (t[0].length - 1), k = Math.min(t.length, t[0].length);
    return { x2: x, df, p: S.chip(x, df), v: k > 1 && n ? Math.sqrt(x / (n * (k - 1))) : 0, n, lowE: low / (t.length * t[0].length) }; };
  S.cramer = (a, b) => S.chi2(S.table(a, b)).v;
  S.eta = (cat, y) => { const g = new Map(); let n = 0, s = 0; for (let i = 0; i < y.length; i++) if (cat[i] >= 0 && ok(y[i])) { n++; s += y[i]; const e = g.get(cat[i]) || [0, 0]; e[0]++; e[1] += y[i]; g.set(cat[i], e); }
    const m = s / n; let ssb = 0, sst = 0; g.forEach(([c, t]) => ssb += c * (t / c - m) ** 2); for (let i = 0; i < y.length; i++) if (cat[i] >= 0 && ok(y[i])) sst += (y[i] - m) ** 2; return sst ? Math.sqrt(ssb / sst) : 0; };
  S.auc = (score, y) => { const idx = []; for (let i = 0; i < y.length; i++) if (ok(score[i]) && (y[i] === 0 || y[i] === 1)) idx.push(i); const r = S.ranks(idx.map(i => score[i])); let np = 0, sp = 0; idx.forEach((i, k) => { if (y[i] === 1) { np++; sp += r[k]; } }); const nn = idx.length - np; return np && nn ? (sp - np * (np + 1) / 2) / (np * nn) : NaN; };
  S.roc = (score, y, pts = 60) => { const idx = [...score.keys()].filter(i => ok(score[i])).sort((a, b) => score[b] - score[a]), P = idx.filter(i => y[i] === 1).length, N = idx.length - P, out = [[0, 0]]; let tp = 0, fp = 0, step = Math.max(1, Math.floor(idx.length / pts));
    idx.forEach((i, k) => { y[i] === 1 ? tp++ : fp++; if (k % step === 0 || k === idx.length - 1) out.push([fp / N, tp / P]); }); return out; };

  // ------------------------------------------------------------------ tests
  const split = (x, g) => { const a = [], b = []; for (let i = 0; i < x.length; i++) if (ok(x[i])) { if (g[i] === 1) a.push(x[i]); else if (g[i] === 0) b.push(x[i]); } return [a, b]; };
  S.welch = (a, b) => { const na = a.length, nb = b.length, ma = S.mean(a), mb = S.mean(b), va = S.var(a), vb = S.var(b), se = Math.sqrt(va / na + vb / nb), t = (ma - mb) / se, df = (va / na + vb / nb) ** 2 / ((va / na) ** 2 / (na - 1) + (vb / nb) ** 2 / (nb - 1));
    const sp = Math.sqrt(((na - 1) * va + (nb - 1) * vb) / (na + nb - 2)), d = (ma - mb) / sp, k = S.tppf(.975, df), dse = Math.sqrt((na + nb) / (na * nb) + d * d / (2 * (na + nb)));
    return { t, df, p: S.tp2(t, df), diff: ma - mb, ci: [ma - mb - k * se, ma - mb + k * se], d, dci: [d - 1.96 * dse, d + 1.96 * dse], ma, mb, na, nb, vr: Math.max(va, vb) / Math.min(va, vb) }; };
  S.mannwhitney = (a, b) => { const all = [...a, ...b], r = S.ranks(all), na = a.length, nb = b.length; let ra = 0; for (let i = 0; i < na; i++) ra += r[i]; const U = ra - na * (na + 1) / 2, mu = na * nb / 2;
    const tie = new Map(); all.forEach(v => tie.set(v, (tie.get(v) || 0) + 1)); let tc = 0; tie.forEach(t => tc += t ** 3 - t); const N = na + nb, sd = Math.sqrt(na * nb / 12 * ((N + 1) - tc / (N * (N - 1))));
    const z = sd ? (U - mu - .5 * Math.sign(U - mu)) / sd : 0; return { U, z, p: 2 * (1 - S.ncdf(Math.abs(z))), auc: U / (na * nb), rbc: 2 * U / (na * nb) - 1 }; };
  S.anova = groups => { const g = groups.filter(x => x.length > 1), all = g.flat(), m = S.mean(all), k = g.length, n = all.length; let ssb = 0, ssw = 0; g.forEach(x => { const mi = S.mean(x); ssb += x.length * (mi - m) ** 2; x.forEach(v => ssw += (v - mi) ** 2); });
    const F = (ssb / (k - 1)) / (ssw / (n - k)); return { F, d1: k - 1, d2: n - k, p: S.fp(F, k - 1, n - k), eta2: ssb / (ssb + ssw), omega2: (ssb - (k - 1) * ssw / (n - k)) / (ssb + ssw + ssw / (n - k)) }; };
  S.ks = (a, b) => { const x = [...a].sort((p, q) => p - q), y = [...b].sort((p, q) => p - q); let i = 0, j = 0, D = 0; while (i < x.length && j < y.length) { const v = Math.min(x[i], y[j]); while (i < x.length && x[i] <= v) i++; while (j < y.length && y[j] <= v) j++; D = Math.max(D, Math.abs(i / x.length - j / y.length)); }
    const ne = x.length * y.length / (x.length + y.length), l = (Math.sqrt(ne) + .12 + .11 / Math.sqrt(ne)) * D; let p = 0; for (let k = 1; k < 100; k++) p += 2 * (-1) ** (k - 1) * Math.exp(-2 * k * k * l * l); return { D, p: Math.max(0, Math.min(1, p)) }; };
  S.jb = x => { const c = S.clean(x), n = c.length, s = S.skew(c), k = S.kurt(c), JB = n / 6 * (s * s + k * k / 4); return { JB, p: S.chip(JB, 2), skew: s, kurt: k }; };
  S.psi = (ref, cur, bins = 10) => { const s = S.sorted(ref), cuts = []; for (let i = 1; i < bins; i++) cuts.push(S.q(s, i / bins)); const cnt = arr => { const h = new Array(bins).fill(0); let n = 0; arr.forEach(v => { if (!ok(v)) return; let k = 0; while (k < cuts.length && v > cuts[k]) k++; h[k]++; n++; }); return h.map(c => Math.max(1e-4, c / Math.max(1, n))); };
    const a = cnt(ref), b = cnt(cur); return a.reduce((t, p, i) => t + (b[i] - p) * Math.log(b[i] / p), 0); };
  S.bonferroni = ps => ps.map(p => Math.min(1, p * ps.length));
  S.bh = ps => { const m = ps.length, o = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), q = new Array(m); let min = 1; for (let k = m - 1; k >= 0; k--) { min = Math.min(min, o[k][0] * m / (k + 1)); q[o[k][1]] = Math.min(1, min); } return q; };
  S.perm = (x, y, B = 1000, seed = 7) => { const pr = x.map((v, i) => ok(v) && ok(y[i]) ? [v, y[i]] : null).filter(Boolean), a = pr.map(p => p[0]), b = pr.map(p => p[1]), r0 = S.pearson(a, b).r, rnd = S.rng(seed), dist = []; let ge = 0;
    const bb = [...b]; for (let k = 0; k < B; k++) { for (let i = bb.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [bb[i], bb[j]] = [bb[j], bb[i]]; } const r = S.pearson(a, bb).r; dist.push(r); if (Math.abs(r) >= Math.abs(r0)) ge++; } return { r: r0, p: (ge + 1) / (B + 1), dist }; };
  S.boot = (n, stat, B = 1000, seed = 11) => { const rnd = S.rng(seed), out = [], idx = new Array(n); for (let k = 0; k < B; k++) { for (let i = 0; i < n; i++) idx[i] = Math.floor(rnd() * n); const v = stat(idx); if (ok(v)) out.push(v); } const s = [...out].sort((a, b) => a - b); return { dist: out, ci: [S.q(s, .025), S.q(s, .975)], se: S.sd(out) }; };
  S.powerN = (d, a = .05, pw = .8) => Math.ceil(2 * ((S.nppf(1 - a / 2) + S.nppf(pw)) / d) ** 2);
  S.powerOf = (d, n, a = .05) => S.ncdf(Math.abs(d) * Math.sqrt(n / 2) - S.nppf(1 - a / 2));
  S.powerP = (p1, p2, a = .05, pw = .8) => { const pb = (p1 + p2) / 2, za = S.nppf(1 - a / 2), zb = S.nppf(pw); return Math.ceil((za * Math.sqrt(2 * pb * (1 - pb)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p1 - p2) ** 2); };

  // ------------------------------------------------------------------ linear algebra
  S.solve = (A, b) => { const n = A.length, M = A.map((r, i) => [...r, b[i]]); for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; if (Math.abs(M[p][c]) < 1e-12) return null; [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } } return M.map((r, i) => r[n] / r[i]); };
  S.inv = A => { const n = A.length, M = A.map((r, i) => [...r, ...r.map((_, j) => +(i === j))]); for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; if (Math.abs(M[p][c]) < 1e-10) return null; [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c]; for (let k = 0; k < 2 * n; k++) M[c][k] /= d;
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f) for (let k = 0; k < 2 * n; k++) M[r][k] -= f * M[c][k]; } } return M.map(r => r.slice(n)); };
  S.jacobi = A0 => { const n = A0.length, A = A0.map(r => [...r]), V = A.map((r, i) => r.map((_, j) => +(i === j)));
    for (let sweep = 0; sweep < 60; sweep++) { let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] ** 2; if (off < 1e-18) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) { if (Math.abs(A[p][q]) < 1e-15) continue; const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; } for (let k = 0; k < n; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < n; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; } } }
    const ev = A.map((r, i) => [r[i], V.map(row => row[i])]).sort((a, b) => b[0] - a[0]); return { values: ev.map(e => e[0]), vectors: ev.map(e => e[1]) }; };
  // OLS with intercept: X rows (no intercept column), returns beta (intercept first), rss, r2
  S.ols = (X, y) => { const n = y.length, p = X[0] ? X[0].length + 1 : 1, A = Array.from({ length: p }, () => new Array(p).fill(0)), b = new Array(p).fill(0);
    for (let i = 0; i < n; i++) { const r = [1, ...X[i]]; for (let j = 0; j < p; j++) { b[j] += r[j] * y[i]; for (let k = j; k < p; k++) A[j][k] += r[j] * r[k]; } } for (let j = 0; j < p; j++) for (let k = 0; k < j; k++) A[j][k] = A[k][j];
    for (let j = 1; j < p; j++) A[j][j] += 1e-9; const beta = S.solve(A, b); if (!beta) return null; let rss = 0, my = S.mean(y), tss = 0; for (let i = 0; i < n; i++) { const r = [1, ...X[i]]; let f = 0; for (let j = 0; j < p; j++) f += r[j] * beta[j]; rss += (y[i] - f) ** 2; tss += (y[i] - my) ** 2; }
    return { beta, rss, r2: tss ? 1 - rss / tss : 0, n, p }; };
  // logistic regression by Newton/IRLS with ridge lambda on standardized inputs
  S.logit = (X, y, o = {}) => { const n = y.length, p = (X[0] || []).length + 1, lam = o.lambda ?? 1e-2, w = new Array(p).fill(0), it = o.iter || 12; const pr = new Float64Array(n);
    const m0 = Math.min(.99, Math.max(.01, S.mean(y))); w[0] = Math.log(m0 / (1 - m0));
    for (let t = 0; t < it; t++) { const H = Array.from({ length: p }, () => new Float64Array(p)), g = new Float64Array(p);
      for (let i = 0; i < n; i++) { const xi = X[i]; let z = w[0]; for (let j = 1; j < p; j++) z += w[j] * xi[j - 1]; const pi = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))), wi = Math.max(1e-6, pi * (1 - pi)), e = pi - y[i]; pr[i] = pi;
        g[0] += e; H[0][0] += wi; for (let j = 1; j < p; j++) { const xj = xi[j - 1]; g[j] += e * xj; H[0][j] += wi * xj; for (let k = j; k < p; k++) H[j][k] += wi * xj * xi[k - 1]; } }
      for (let j = 0; j < p; j++) for (let k = 0; k < j; k++) H[j][k] = H[k][j]; for (let j = 1; j < p; j++) { H[j][j] += lam * n / 100; g[j] += lam * n / 100 * w[j]; }
      const d = S.solve(H.map(r => [...r]), [...g]); if (!d) break; let mx = 0; for (let j = 0; j < p; j++) { const s = Math.max(-5, Math.min(5, d[j])); w[j] -= s; mx = Math.max(mx, Math.abs(s)); } if (mx < 1e-6) break; }
    const predict = Z => Z.map(xi => { let z = w[0]; for (let j = 1; j < p; j++) z += w[j] * xi[j - 1]; return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))); }); return { w, predict }; };
  S.logloss = (pr, y) => { let s = 0; for (let i = 0; i < y.length; i++) { const p = Math.min(1 - 1e-12, Math.max(1e-12, pr[i])); s -= y[i] ? Math.log(p) : Math.log(1 - p); } return s / y.length; };
  S.folds = (y, k = 5, seed = 3) => { const rnd = S.rng(seed), f = new Array(y.length); [0, 1].forEach(c => { const idx = [...y.keys()].filter(i => y[i] === c); for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; } idx.forEach((i, r) => f[i] = r % k); }); return f; };

  // ------------------------------------------------------------------ time series
  S.ccf = (x, y, L) => { const out = []; for (let k = -L; k <= L; k++) { const a = [], b = []; for (let t = 0; t < x.length; t++) { const u = t + k; if (u < 0 || u >= y.length) continue; if (ok(x[t]) && ok(y[u])) { a.push(x[t]); b.push(y[u]); } } out.push([k, S.pearson(a, b).r, a.length]); } return out; };
  S.acf = (x, L) => S.ccf(x, x, L).filter(([k]) => k >= 0);
  S.diff = (x, d = 1) => x.map((v, i) => i >= d && ok(v) && ok(x[i - d]) ? v - x[i - d] : null);
  S.deseason = (x, period = 7) => { const t = x.map((_, i) => i), c = x.map((v, i) => ok(v) ? i : -1).filter(i => i >= 0), fit = S.ols(c.map(i => [i]), c.map(i => x[i])); if (!fit) return x;
    const r = x.map((v, i) => ok(v) ? v - fit.beta[0] - fit.beta[1] * i : null), m = new Array(period).fill(0).map((_, k) => S.mean(r.filter((v, i) => i % period === k))); return r.map((v, i) => ok(v) ? v - m[i % period] : null); };
  S.granger = (x, y, p) => { const rows = []; for (let t = p; t < y.length; t++) { const ly = [], lx = []; let good = ok(y[t]); for (let k = 1; k <= p; k++) { ly.push(y[t - k]); lx.push(x[t - k]); good = good && ok(y[t - k]) && ok(x[t - k]); } if (good) rows.push([y[t], ly, lx]); }
    const R = S.ols(rows.map(r => r[1]), rows.map(r => r[0])), U = S.ols(rows.map(r => [...r[1], ...r[2]]), rows.map(r => r[0])); if (!R || !U) return null; const n = rows.length, d2 = n - 2 * p - 1, F = ((R.rss - U.rss) / p) / (U.rss / d2);
    const aic = m => n * Math.log(m.rss / n) + 2 * m.p; return { F, d1: p, d2, p: S.fp(F, p, d2), n, aicR: aic(R), aicU: aic(U), r2R: R.r2, r2U: U.r2 }; };

  // ------------------------------------------------------------------ structure
  S.pca = cols => { const k = cols.length, n = cols[0].length, Z = cols.map(c => { const m = S.mean(c), s = S.sd(c) || 1; return c.map(v => ok(v) ? (v - m) / s : 0); }), C = Z.map(a => Z.map(b => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s / (n - 1); }));
    const e = S.jacobi(C), tot = e.values.reduce((a, b) => a + Math.max(0, b), 0), score = j => { const v = e.vectors[j]; const out = new Array(n); for (let i = 0; i < n; i++) { let s = 0; for (let q = 0; q < k; q++) s += Z[q][i] * v[q]; out[i] = s; } return out; };
    return { values: e.values, vectors: e.vectors, ratio: e.values.map(v => Math.max(0, v) / tot), score }; };
  S.order = D => { const n = D.length; if (n < 3) return [...Array(n).keys()]; let cl = [...Array(n).keys()].map(i => ({ m: [i], ord: [i] }));
    const dist = (a, b) => { let s = 0; for (const i of a.m) for (const j of b.m) s += D[i][j]; return s / (a.m.length * b.m.length); };
    while (cl.length > 1) { let bi = 0, bj = 1, bd = Infinity; for (let i = 0; i < cl.length; i++) for (let j = i + 1; j < cl.length; j++) { const d = dist(cl[i], cl[j]); if (d < bd) { bd = d; bi = i; bj = j; } }
      const a = cl[bi], b = cl[bj], ends = (x, y) => D[x.ord[x.ord.length - 1]][y.ord[0]]; const opts = [[a.ord, b.ord], [a.ord, [...b.ord].reverse()], [[...a.ord].reverse(), b.ord], [[...a.ord].reverse(), [...b.ord].reverse()]]; let best = opts[0], bv = Infinity; opts.forEach(o => { const v = D[o[0][o[0].length - 1]][o[1][0]]; if (v < bv) { bv = v; best = o; } });
      const nc = { m: [...a.m, ...b.m], ord: [...best[0], ...best[1]] }; cl = cl.filter((_, i) => i !== bi && i !== bj); cl.push(nc); void ends; } return cl[0].ord; };

  // ------------------------------------------------------------------ formatting
  S.fp3 = p => !isFinite(p) ? '–' : p < 1e-16 ? '<10⁻¹⁶' : p < 1e-4 ? p.toExponential(1).replace('e-', '×10⁻').replace(/⁻(\d+)/, (_, d) => '⁻' + [...d].map(c => '⁰¹²³⁴⁵⁶⁷⁸⁹'[c]).join('')) : p < .001 ? p.toFixed(4) : p.toFixed(3);
  S.split = split;
  if (typeof window !== 'undefined') window.DStat = S; if (typeof module !== 'undefined') module.exports = S;
})();
