/* Area XVI · weights, quantisation and computation traces.
 *
 * LLM (risk-copilot): a per-layer view of the checkpoint. Each layer has modules (attention, router, experts or
 * MLP) with real shapes and parameter counts. Quantisation error is computed, not assumed: we sample weights for
 * the layer (heavy-tailed where the layer has outlier channels), quantise them with the chosen precision, method
 * and group size, and measure the signal-to-noise ratio. Quality loss = layer sensitivity × noise.
 * Toggles: precision per layer, expert ablation, layer scale, layer skip, LoRA adapter.
 * Quantisation agent: observe → decide → act → verify toward a memory target above a quality floor.
 *
 * Fraud models (real): explain() traces one prediction through every number; quantize() and edit() make real
 * parameter copies you can evaluate and register.
 *
 * window.MLW = { est, setAll, layers, arch, setLayer, snr, agent, explain, quantizeModel, editLogreg, ... }
 */
(() => {
  const S = () => window.MLSim, M = () => S().M;
  const BYTES = { bf16: 2, fp8: 1, int8: 1, int4: .5 };
  const ARCH = {
    moe: { layers: 32, hidden: 4096, kv: 1024, ffn: 14336, experts: 8, vocab: 32000, base: .89 },
    dense: { layers: 40, hidden: 5120, kv: 5120, ffn: 13824, experts: 0, vocab: 32000, base: .86 }
  };
  // modules of one layer, with shapes
  function modules(a) {
    const A = ARCH[a], h = A.hidden, mods = [
      { id: 'q_proj', shape: [h, h] }, { id: 'k_proj', shape: [h, A.kv] }, { id: 'v_proj', shape: [h, A.kv] }, { id: 'o_proj', shape: [h, h] }];
    if (A.experts) { mods.push({ id: 'router', shape: [h, A.experts], tiny: true }); for (let e = 0; e < A.experts; e++) mods.push({ id: `expert_${e}`, shape: [3, h, A.ffn], expert: e }); }
    else mods.push({ id: 'gate_proj', shape: [h, A.ffn] }, { id: 'up_proj', shape: [h, A.ffn] }, { id: 'down_proj', shape: [A.ffn, h] });
    mods.forEach(m => m.params = m.shape.reduce((x, y) => x * y, 1)); return mods;
  }
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  const gauss = r => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  function init(a) {
    const A = ARCH[a], L = A.layers;
    return { arch: a, lora: false, method: 'AWQ', group: 128, layers: Array.from({ length: L }, (_, i) => {
      const r = rng(1000 + i * 7 + (a === 'dense' ? 500 : 0)), sens = 1 + 2.6 * Math.exp(-i / 2) + 2.2 * Math.exp(-(L - 1 - i) / 1.6) + (r() - .5) * .5;
      return { i, sens: +sens.toFixed(2), outlier: i <= 1 || i >= L - 2 || i === 15, prec: 'bf16', scale: 1, skip: false, off: Array(A.experts).fill(false), pinned: null };
    }) };
  }
  const W = () => { const m = M(); if (!m) return null; const a = m.llm.arch; m.llmw = m.llmw || {}; return m.llmw[a] || (m.llmw[a] = init(a)); };
  const layerParams = a => modules(a).reduce((x, m) => x + m.params, 0);
  const activeLayerParams = a => { const A = ARCH[a], mods = modules(a); return mods.filter(m => m.expert == null).reduce((x, m) => x + m.params, 0) + (A.experts ? 2 * mods.find(m => m.expert === 0).params : 0); };

  // ---------------------------------------------------------------- real quantisation of sampled weights
  const SNR = {};
  function sample(a, i, n = 4096) { const r = rng(77 + i * 13 + (a === 'dense' ? 9 : 0)), w = new Float32Array(n), l = W().layers[i] || { outlier: false };
    for (let k = 0; k < n; k++) { let v = gauss(r) * .02; if (l.outlier && r() < .012) v *= 18 + r() * 12; w[k] = v; } return w; }
  function quant(w, prec, method, group) {
    if (prec === 'bf16') return w.slice();
    const q = new Float32Array(w.length);
    if (prec === 'fp8') { for (let k = 0; k < w.length; k++) { const v = w[k]; if (!v) continue; const e = Math.floor(Math.log2(Math.abs(v))), m = Math.round(Math.abs(v) / 2 ** e * 8) / 8; q[k] = Math.sign(v) * m * 2 ** e; } return q; } // e4m3: 3 mantissa bits
    const bits = prec === 'int8' ? 8 : 4, qmax = 2 ** (bits - 1) - 1, g = group || w.length;
    const rnd = (v, sc) => Math.max(-qmax - 1, Math.min(qmax, Math.round(v / (sc || 1)))) * sc;
    for (let s = 0; s < w.length; s += g) {
      const end = Math.min(w.length, s + g); let amax = 0; for (let k = s; k < end; k++) amax = Math.max(amax, Math.abs(w[k]));
      // AWQ: protect the salient ~1% of weights (largest magnitude) and fit the scale to the rest.
      // GPTQ: search the clipping ratio per group that minimises squared error (stands in for its error-compensating rounding).
      // RTN: plain round-to-nearest with the group's absmax scale.
      if (method === 'AWQ') { const abs = Array.from(w.slice(s, end), Math.abs).sort((x, y) => x - y), keep = abs[Math.floor(abs.length * .99)] ?? amax, sc = keep / qmax;
        for (let k = s; k < end; k++) q[k] = Math.abs(w[k]) > keep ? w[k] : rnd(w[k], sc); }
      else if (method === 'GPTQ') { let best = null;
        for (const r of [1, .95, .9, .85, .8, .75, .7]) { const sc = amax * r / qmax; let e = 0; for (let k = s; k < end; k++) e += (w[k] - rnd(w[k], sc)) ** 2; if (!best || e < best.e) best = { e, sc }; }
        for (let k = s; k < end; k++) q[k] = rnd(w[k], best.sc); }
      else { const sc = amax / qmax; for (let k = s; k < end; k++) q[k] = rnd(w[k], sc); }
    }
    return q;
  }
  function snr(i, prec, method, group, a = M().llm.arch) {
    const key = `${a}|${i}|${prec}|${method}|${group}`; if (SNR[key] != null) return SNR[key];
    const w = sample(a, i), q = quant(w, prec, method, group); let sw = 0, se = 0; for (let k = 0; k < w.length; k++) { sw += w[k] * w[k]; se += (w[k] - q[k]) ** 2; }
    return SNR[key] = se ? 10 * Math.log10(sw / se) : 99;
  }
  const penalty = (l, prec, w = W()) => prec === 'bf16' ? 0 : l.sens * .035 * 10 ** (-snr(l.i, prec, w.method, w.group) / 10);

  // ---------------------------------------------------------------- estimate for the serving model
  function custom(w = W()) { return w && (w.lora || w.layers.some(l => l.prec !== w.layers[0].prec || l.scale !== 1 || l.skip || l.off.some(Boolean)) || w.method !== 'AWQ' || w.group !== 128); }
  function est(Lcfg) {
    const w = W(); if (!w || !custom(w)) return null;
    const a = w.arch, A = ARCH[a], lp = layerParams(a), ap = activeLayerParams(a), emb = 2 * A.vocab * A.hidden;
    let bytes = emb * 2, active = 0, abytes = 0, dq = 0;
    w.layers.forEach(l => { if (l.skip) { dq += l.sens * .006; return; }
      const offE = l.off.filter(Boolean).length, perE = A.experts ? modules(a).find(m => m.expert === 0).params : 0, p = lp - offE * perE;
      bytes += p * BYTES[l.prec]; active += ap; abytes += ap * BYTES[l.prec]; dq += penalty(l, l.prec, w) + offE * .0035 + Math.abs(l.scale - 1) * l.sens * .02; });
    if (w.lora) { bytes += 2 * 16 * A.hidden * 4 * A.layers * 2; dq -= .012; }
    const avgB = abytes / (active || 1);
    return { gb: bytes / 1e9, qs: Math.pow(2 / avgB, .38) * (1 + w.layers.filter(l => l.skip).length / A.layers * .9), dq };
  }
  function setAll(prec) { const w = W(); if (!w) return; w.layers.forEach(l => { l.prec = prec; l.pinned = null; }); }
  function setLayer(i, k, v) { const w = W(), l = w.layers[i]; if (k === 'prec') l.prec = v; else if (k === 'scale') l.scale = +v; else if (k === 'skip') l.skip = !l.skip; else if (k === 'expert') l.off[+v] = !l.off[+v]; M().llm.quant = w.layers.every(x => x.prec === w.layers[0].prec) ? w.layers[0].prec : M().llm.quant; }

  // ---------------------------------------------------------------- quantisation agent
  const NEXT = { bf16: 'int8', fp8: 'int4', int8: 'int4', int4: null };
  const agentOf = () => { const m = M(); return m.qagent || (m.qagent = { mode: 'off', target: 40, floor: .875, hist: [], prop: null, phase: 'observe', done: false }); };
  function observe() { const e = S().llmEst(); return { gb: e.weights, q: e.quality, mem: e.mem, cap: e.cap }; }
  function decide() {
    const w = W(), g = agentOf(), o = observe(); if (o.gb <= g.target) return { done: `Target met: weights ${o.gb.toFixed(1)} GB ≤ ${g.target} GB at quality ${o.q.toFixed(3)}.` };
    const A = ARCH[w.arch], lp = layerParams(w.arch);
    const c = w.layers.filter(l => !l.skip && NEXT[l.prec] && l.pinned !== l.prec).map(l => { const to = NEXT[l.prec], save = lp * (BYTES[l.prec] - BYTES[to]) / 1e9, dq = penalty(l, to, w) - penalty(l, l.prec, w); return { i: l.i, from: l.prec, to, save, dq, score: dq / save, snr: snr(l.i, to, w.method, w.group) }; }).sort((x, y) => x.score - y.score);
    if (!c.length) return { done: `No more layers can go lower without breaking the quality floor (${g.floor}). Weights ${o.gb.toFixed(1)} GB.` };
    return { ...c[0], why: `layer ${c[0].i}: ${c[0].from} → ${c[0].to} saves ${c[0].save.toFixed(2)} GB for an estimated −${(c[0].dq * 1000).toFixed(2)}e-3 quality (SNR ${c[0].snr.toFixed(1)} dB, sensitivity ${w.layers[c[0].i].sens})` };
  }
  function step(apply = true) {
    const g = agentOf(), w = W(), p = g.prop || decide();
    if (p.done) { g.done = true; g.prop = null; g.hist.unshift({ t: S().now(), act: 'done', msg: p.done }); S().log('quant-agent', 'info', p.done); return; }
    if (!apply) { g.prop = p; return; }
    const before = observe(), l = w.layers[p.i]; l.prec = p.to; S().M.llm.quant = w.layers.every(x => x.prec === l.prec) ? l.prec : 'mixed';
    const after = observe(), noise = (Math.random() - .5) * .0008, q = after.q + noise;
    if (q < g.floor) { l.prec = p.from; l.pinned = p.to; g.hist.unshift({ t: S().now(), act: 'revert', i: p.i, from: p.from, to: p.to, q0: before.q, q1: q, msg: `verify failed: quality ${q.toFixed(4)} < floor ${g.floor}; reverted layer ${p.i} to ${p.from} and pinned it` }); S().log('quant-agent', 'warn', `layer ${p.i} ${p.to} reverted (quality ${q.toFixed(4)})`); }
    else { g.hist.unshift({ t: S().now(), act: 'keep', i: p.i, from: p.from, to: p.to, q0: before.q, q1: q, gb: after.gb, msg: `calibrated layer ${p.i} → ${p.to} (${w.method}, group ${w.group}, 512 analyst cases): quality ${before.q.toFixed(4)} → ${q.toFixed(4)}, weights ${before.gb.toFixed(1)} → ${after.gb.toFixed(1)} GB` }); S().log('quant-agent', 'info', `layer ${p.i} → ${p.to}: weights ${after.gb.toFixed(1)} GB, quality ${q.toFixed(3)}`); }
    if (g.hist.length > 80) g.hist.length = 80; g.prop = null; S().record('qagent:step', `Quantisation agent: layer ${p.i} → ${p.to}`);
  }
  function agentTick() { const g = agentOf(); if (g.done || g.mode === 'off') return; if (g.mode === 'auto') step(true); else if (!g.prop) { step(false); } }
  function agentSet(k, v) { const g = agentOf(); if (k === 'mode') { g.mode = v; g.done = false; g.prop = null; } else if (k === 'target') { g.target = +v; g.done = false; g.prop = null; } else if (k === 'floor') { g.floor = +v; g.done = false; g.prop = null; } else if (k === 'approve') step(true); else if (k === 'reject') { const p = g.prop; if (p && !p.done) { W().layers[p.i].pinned = p.to; g.hist.unshift({ t: S().now(), act: 'reject', i: p.i, msg: `you rejected layer ${p.i} → ${p.to}; pinned` }); } g.prop = null; } else if (k === 'reset') { setAll('bf16'); g.hist = []; g.done = false; g.prop = null; S().M.llm.quant = 'bf16'; } }

  // ---------------------------------------------------------------- real models: trace, edit, quantise
  const FEATS = ['log1p(amount)', 'log1p(velocity_1h)', 'mcc_risk', 'log1p(geo_km)', 'log1p(device_age_d)', 'night (hour < 6)', 'card_present'];
  function explain(m, row, cols) {
    const L = S().lib, f = L.frame(cols, [row], [0]), z = L.fe(row, cols).slice(0, 7), n = z.map((v, j) => ((isNaN(v) ? m.mu?.[j] : v) - (m.mu?.[j] ?? 0)) / (m.sd?.[j] || 1)), p = m.score(f)[0];
    const base = { kind: m.kind, p, feats: FEATS.map((name, j) => ({ name, raw: row[j], eng: z[j], mu: m.mu?.[j], sd: m.sd?.[j], z: n[j] })) };
    if (m.kind === 'logreg') { const c = m.w.slice(0, 7).map((w, j) => ({ name: FEATS[j], w, z: n[j], c: w * n[j] })); return { ...base, b: m.b, terms: c, logit: m.b + c.reduce((a, t) => a + t.c, 0) }; }
    if (m.kind === 'mlp') { const pre = m.W1.map((row2, k) => m.b1[k] + row2.reduce((a, v, j) => a + v * n[j], 0)), act = pre.map(Math.tanh), out = act.map((a, k) => ({ k, pre: pre[k], act: a, w2: m.W2[k], c: a * m.W2[k], top: m.W1[k].map((w, j) => ({ j, c: w * n[j] })).sort((x, y) => Math.abs(y.c) - Math.abs(x.c))[0] }));
      return { ...base, hidden: out, b2: m.b2, logit: m.b2 + out.reduce((a, h) => a + h.c, 0) }; }
    if (m.kind === 'boost') { const st = m.stumps.map((s, k) => { const left = n[s.j] <= s.s; return { k, feat: FEATS[s.j], thr: s.s, z: n[s.j], left, v: left ? s.l : s.r, c: m.eta * (left ? s.l : s.r) }; });
      return { ...base, base: m.base, eta: m.eta, stumps: st, logit: m.base + st.reduce((a, s) => a + s.c, 0) }; }
    if (m.kind === 'ensemble') { const live = m.members.filter(x => x.w > 0), tot = live.reduce((a, x) => a + x.w, 0) || 1, mem = m.members.map(x => { const px = x.model.score(f)[0]; return { id: x.id, kind: x.kind, w: x.w, p: px, lo: Math.log(px / (1 - px + 1e-9) + 1e-9), masked: !!x.model.mask, sub: explain(x.model, row, cols) }; });
      return { ...base, method: m.method, members: mem, tot, logit: mem.filter(x => x.w > 0).reduce((a, x) => a + x.w * x.lo, 0) / tot }; }
    return base;
  }
  const qv = (v, bits, scale) => { const qmax = 2 ** (bits - 1) - 1; return Math.max(-qmax - 1, Math.min(qmax, Math.round(v / scale))) * scale; };
  const qarr = (a, bits) => { const amax = Math.max(...a.map(Math.abs)) || 1, sc = amax / (2 ** (bits - 1) - 1); return a.map(v => qv(v, bits, sc)); };
  function paramsOf(m) { if (m.kind === 'logreg') return { w: m.w.slice(), b: m.b }; if (m.kind === 'mlp') return { W1: m.W1.map(r => r.slice()), b1: m.b1.slice(), W2: m.W2.slice(), b2: m.b2 }; if (m.kind === 'boost') return { stumps: m.stumps.map(s => ({ ...s })), base: m.base }; return null; }
  function countParams(m) { if (m.kind === 'logreg') return m.w.length + 1; if (m.kind === 'mlp') return m.W1.length * m.W1[0].length + m.b1.length + m.W2.length + 1; if (m.kind === 'boost') return m.stumps.length * 3 + 1; if (m.kind === 'ensemble') return m.members.reduce((a, x) => a + countParams(x.model), 0); return 0; }
  function quantizeModel(m, bits) {
    const L = S().lib;
    if (m.kind === 'ensemble') { const e = L.ensemble(m.members.map(x => ({ ...x, model: quantizeModel(x.model, bits) })), m.method); e.qbits = bits; return e; }
    const P = paramsOf(m);
    if (m.kind === 'logreg') { P.w = qarr(P.w, bits); }
    else if (m.kind === 'mlp') { P.W1 = P.W1.map(r => qarr(r, bits)); P.W2 = qarr(P.W2, bits); } // per-row (per output channel) scales for W1
    else if (m.kind === 'boost') { const lv = P.stumps.flatMap(s => [s.l, s.r]), q = qarr(lv, bits); P.stumps.forEach((s, k) => { s.l = q[2 * k]; s.r = q[2 * k + 1]; }); }
    const out = L.rebuild(m, P); out.qbits = bits; return out;
  }
  function editLogreg(m, w, b) { const L = S().lib, out = L.rebuild(m, { w: w.slice(), b }); out.edited = true; return out; }
  function evalLive(m) { const L = S().lib, Lv = M().live.last; if (!Lv) return null; const p = m.score(Lv.sv); return { auc: L.auc(Lv.f.y, p), catch: L.confusion(Lv.f.y, p, M().thr).recall, decl: p.filter(v => v >= M().thr).length / p.length }; }

  window.MLW = { ARCH, BYTES, modules, layerParams, est, custom: () => custom(), setAll, setLayer, layers: () => W(), snr, penalty: (l, p) => penalty(l, p), sample, quant,
    agent: agentOf, agentSet, decide, explain, quantizeModel, editLogreg, evalLive, countParams, paramsOf, FEATS,
    setMethod: v => { W().method = v; }, setGroup: v => { W().group = +v; }, setLora: () => { W().lora = !W().lora; } };
  const hook = () => { if (window.MLSim && MLSim.onTick) MLSim.onTick(agentTick); else setTimeout(hook, 50); }; hook();
})();
