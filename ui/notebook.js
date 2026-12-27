/* Area XVI · ML notebook. Jupyter-style cells wired to the live ML world.
 *
 * Kernels: JavaScript (built in, offline: variables persist across cells, `ml` reaches the live simulation)
 *          Python (Pyodide + numpy, loaded on demand from a CDN; `area16` bridges to the same world)
 * Shift+Enter runs a cell and moves on, Ctrl/Cmd+Enter runs in place, Esc leaves the editor.
 * window.Notebook = { mount(el) }
 */
(() => {
  const KEY = 'area16-nb', PYO = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const md = t => esc(t).replace(/^### (.*)$/gm, '<h4>$1</h4>').replace(/^## (.*)$/gm, '<h3>$1</h3>').replace(/^# (.*)$/gm, '<h2>$1</h2>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/^- (.*)$/gm, '<li>$1</li>').replace(/(<li>.*<\/li>\n?)+/g, m => `<ul>${m}</ul>`).replace(/\n{2,}/g, '<br><br>');

  const START = {
    js: [
      ['md', '# Drift lab (JavaScript kernel)\nEverything here touches the **live** ML world: `ml.sample()` draws fresh transactions from current traffic, models train in your browser, and `ml.register()` puts a new version in the registry where you can canary and promote it.\n\nTry it during the **Catch rate sliding** incident: measure the drift, retrain, ship.\n\n- `ml.sample(n, "recent" | "train")` returns a frame (`.X`, `.y`, `.cols`, `.describe()`, `.col(name)`)\n- `ml.train.logreg | mlp | boost(frame, opts)`, `ml.auc(y, p)`, `ml.psi(a, b)`, `ml.calib(y, p)`\n- `ml.prod`, `ml.model("v7")`, `ml.register(model, {notes})`, `ml.canary(v)`, `ml.promote(v)`\n- `ml.llm.estimate({ctx, kv, quant, arch, ...})`, `show(x)`, `plot(series, opts)`, `hist(values)`\n- `ml.explain("v7", row)` traces a prediction; `ml.quantize("v7", 4)` + `ml.evalLive(m)`; `ml.weights.sample(layer)` / `.quant(w, "int4", "AWQ")` / `.snr(...)` / `.agent("mode", "auto")`\n- `ml.dev("nvidia-smi")` runs a command on your private cluster; `ml.fleet()`'],
      ['code', 'const recent = ml.sample(4000, "recent")\nconst snap = ml.sample(4000, "train")\nshow(recent.describe())'],
      ['code', '// which features moved? PSI > 0.25 is significant\nshow(ml.psi(snap, recent))'],
      ['code', 'print(`production ${ml.prodVersion} on recent traffic: AUC ${ml.auc(recent.y, ml.prod.score(recent)).toFixed(3)}`)\nprint(`production ${ml.prodVersion} on its training window: AUC ${ml.auc(snap.y, ml.prod.score(snap)).toFixed(3)}`)'],
      ['code', '// retrain on recent traffic and check it on a fresh holdout\nconst train = ml.sample(6000, "recent")\nconst holdout = ml.sample(4000, "recent")\nconst m = ml.train.boost(train, { rounds: 40 })\nprint("new model holdout AUC:", ml.auc(holdout.y, m.score(holdout)).toFixed(3))'],
      ['code', '// quick sweep: logistic regression learning rate vs. AUC\nconst res = [0.03, 0.1, 0.3, 1].map(lr => [lr, ml.auc(holdout.y, ml.train.logreg(train, { lr, epochs: 40 }).score(holdout))])\nplot([{ name: "logreg AUC", data: res }], { xlog: true })'],
      ['md', '## Ship it\nRegister the model, send it to a 10% canary, watch the **Models** tab, then promote.'],
      ['code', 'const v = ml.register(m, { notes: "boosted stumps, recent window, from the notebook" })\nml.canary(v.v)\nv.v'],
      ['code', '// LLM sizing: where does the KV cache stop fitting?\nshow([4096, 8192, 16384, 32768].map(ctx => {\n  const e = ml.llm.estimate({ ctx, hist: "full", promptFull: ctx - 600 })\n  return { ctx, memGB: Math.round(e.mem), oom: e.oom, ttft_s: e.ttft.toFixed(2), costPer1k: e.cost.toFixed(2) }\n}))']],
    py: [
      ['md', '# Python kernel (Pyodide + numpy)\nReal CPython compiled to WebAssembly. The first run downloads about 10 MB. Helpers: `sample(n, window)`, `features(X)`, `auc(y, p)`, `prod_scores(X)`, `plot(*ys)`, `show(rows)`, `register_logistic(w, b, mu, sd, notes)`, `COLS`.'],
      ['code', 'X, y = sample(6000, "recent")\nF = features(X)\nmu, sd = F.mean(0), F.std(0)\nZ = (F - mu) / sd\nprint(Z.shape, "fraud rate", round(float(y.mean()), 4))'],
      ['code', '# logistic regression by hand, gradient descent in numpy\nw = np.zeros(Z.shape[1]); b = -3.5\nfor epoch in range(300):\n    p = 1 / (1 + np.exp(-(Z @ w + b)))\n    g = p - y\n    w -= 0.5 * (Z.T @ g / len(y) + 1e-3 * w)\n    b -= 1.5 * g.mean()\nXh, yh = sample(4000, "recent")\nph = 1 / (1 + np.exp(-(((features(Xh) - mu) / sd) @ w + b)))\nprint("holdout AUC", round(auc(yh, ph), 3), "| production", round(auc(yh, prod_scores(Xh)), 3))'],
      ['code', 'show([{"feature": c, "weight": round(float(v), 3)} for c, v in zip(COLS, w)])\nplot(np.sort(ph)[::20], title="holdout scores, sorted")'],
      ['code', 'register_logistic(w, b, mu, sd, notes="numpy logistic regression from the Python kernel")']]
  };
  let st = load(), el, kernel = st.kernel || 'js', scope = null, py = null, pyLoading = null, count = 0, out = null;
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function save() { const strip = C => C && C.map(c => ({ type: c.type, src: c.src })); try { localStorage.setItem(KEY, JSON.stringify({ kernel, js: strip(st.js), py: strip(st.py) })); } catch (e) { } }
  const cells = () => (st[kernel] = st[kernel] || START[kernel].map(([type, src]) => ({ type, src })));

  // ---------------------------------------------------------------- JS kernel
  function jsScope() {
    const S = window.MLSim, L = S.lib, s = Object.create(null);
    const prodE = () => S.M.reg.find(r => r.v === S.M.prod);
    s.ml = {
      sample: (n = 4000, w = 'recent') => L.draw(n, w === 'train' ? { amtMu: 3.6, hi: .1, concept: 0, b: -6.6 } : S.M.world),
      train: { logreg: (f, o) => L.logreg(f, o), mlp: (f, o) => L.mlp(f, o), boost: (f, o) => L.boost(f, o) },
      auc: L.auc, logloss: L.logloss, calib: L.calib, confusion: L.confusion, atFpr: L.atFpr,
      psi: (a, b) => L.COLS.map(c => { const v = L.psi(a.col(c), b.col(c)); return { feature: c, psi: +v.toFixed(3), verdict: v > .25 ? 'significant' : v > .1 ? 'moderate' : 'stable' }; }),
      get prod() { return prodE().model; }, get prodVersion() { return S.M.prod; }, model: v => (S.M.reg.find(r => r.v === v) || {}).model,
      get registry() { return S.M.reg.map(r => ({ version: r.v, kind: r.kind, stage: r.stage, holdoutAUC: +r.offAuc.toFixed(3), data: r.data, notes: r.notes })); },
      register: (m, o = {}) => { const e = S.register(m, { notes: o.notes, data: o.data || 'notebook' }); return { v: e.v, holdoutAUC: +e.offAuc.toFixed(3) }; },
      canary: v => { S.act('reg:canary:' + v); return `${v} on 10% canary`; }, promote: v => { S.act('reg:promote:' + v); return `${v} promoted`; },
      llm: { estimate: (o = {}) => S.llmEst({ ...S.M.llm, ...o }), get config() { return { ...S.M.llm }; } },
      weights: { layers: () => MLW.layers().layers, set: (i, k, v) => MLW.setLayer(i, k, v), snr: (i, prec, method = 'AWQ', group = 128) => MLW.snr(i, prec, method, group), sample: i => Array.from(MLW.sample(S.M.llm.arch, i)), quant: (w, prec, method = 'AWQ', group = 128) => Array.from(MLW.quant(Float32Array.from(w), prec, method, group)), agent: (k, v) => k ? MLW.agentSet(k, v) : MLW.agent() },
      explain: (m, row) => MLW.explain(typeof m === 'string' ? S.M.reg.find(r => r.v === m).model : m, row, S.lib.COLS),
      quantize: (m, bits = 8) => MLW.quantizeModel(typeof m === 'string' ? S.M.reg.find(r => r.v === m).model : m, bits),
      evalLive: m => MLW.evalLive(typeof m === 'string' ? S.M.reg.find(r => r.v === m).model : m),
      dev: cmd => { S.act('dev:cmd', cmd); const o = S.M.dev.out; return o.slice(o.lastIndexOf('$ ' + cmd) + 1).join('\n'); },
      fleet: () => ({ pools: S.M.fleet.pools, alloc: S.M.fleet.alloc, quota: S.M.fleet.quota }),
      get state() { return S.M; }, lib: L
    };
    s.show = x => emit(toTable(x)); s.print = (...a) => emit({ t: 'text', v: a.map(fmt).join(' ') }); s.display = s.show;
    s.plot = (series, o = {}) => { if (Array.isArray(series) && typeof series[0] === 'number') series = [{ name: o.name || 'y', data: series.map((v, i) => [i, v]) }]; if (Array.isArray(series) && Array.isArray(series[0])) series = [{ name: o.name || 'y', data: series }];
      const pal = ['#6cf0ff', '#9b8cff', '#7ee0a1', '#ffc46b', '#ff6b7f']; emit({ t: 'html', v: MLDeck.chart(series.map((q, i) => ({ color: pal[i % 5], ...q })), { w: 900, h: 240, ...o }) }); };
    s.hist = (vals, bins = 30) => { const v = vals.filter(x => x != null && isFinite(x)), lo = Math.min(...v), hi = Math.max(...v), w = (hi - lo) / bins || 1, h = Array(bins).fill(0); v.forEach(x => h[Math.min(bins - 1, Math.floor((x - lo) / w))]++); s.plot([{ name: 'count', kind: 'bars', data: h.map((c, i) => [lo + i * w, c]) }], { y0: 0 }); };
    s.console = { log: s.print, info: s.print, warn: s.print, error: s.print };
    s.sleep = ms => new Promise(r => setTimeout(r, ms));
    return s;
  }
  const fmt = v => v == null ? String(v) : typeof v === 'string' ? v : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : (+v.toPrecision(6)).toString()) : v && v.kind && v.score ? `<${v.kind} model>` : (() => { try { return JSON.stringify(v, (k, x) => typeof x === 'number' && !Number.isInteger(x) ? +x.toPrecision(5) : x, 2); } catch (e) { return String(v); } })();
  function toTable(x) {
    if (x && x.cols && x.X) { const h = x.head ? x.head(10) : x; return { t: 'table', head: [...h.cols, 'label'], rows: h.X.map((r, i) => [...r, h.y[i]]), note: `${x.n.toLocaleString('en-US')} rows × ${x.cols.length} columns` }; }
    if (Array.isArray(x) && x.length && typeof x[0] === 'object' && !Array.isArray(x[0])) { const head = [...new Set(x.flatMap(o => Object.keys(o)))]; return { t: 'table', head, rows: x.slice(0, 200).map(o => head.map(k => o[k])) }; }
    if (Array.isArray(x) && Array.isArray(x[0])) return { t: 'table', head: x[0].map((_, i) => i), rows: x.slice(0, 200) };
    if (x && typeof x === 'object' && !Array.isArray(x)) return { t: 'table', head: ['key', 'value'], rows: Object.entries(x).map(([k, v]) => [k, typeof v === 'object' ? fmt(v) : v]) };
    return { t: 'text', v: fmt(x) };
  }
  // top-level declarations become notebook variables, so they survive into later cells
  function rewrite(code) {
    const lines = code.split('\n').map(l => l.replace(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/, '$1 =').replace(/^(?:const|let|var)\s+(\[[^\]]*\])\s*=/, '$1 =').replace(/^(?:const|let|var)\s+(\{[^}]*\})\s*=(.*?);?\s*$/, '($1 =$2);').replace(/^(async\s+)?function\s*(\*?)\s*([A-Za-z_$][\w$]*)/, '$3 = $1function$2 $3').replace(/^class\s+([A-Za-z_$][\w$]*)/, '$1 = class $1'));
    let k = lines.length - 1; while (k >= 0 && !lines[k].trim()) k--;
    const last = k >= 0 ? lines[k] : '';
    const ret = k >= 0 && /^\S/.test(last) && !/^(if|for|while|do|return|throw|try|switch|import|export|\}|\/\/|\/\*|[A-Za-z_$][\w$]*\s*=[^=>])/.test(last) && !/[{,(\[]\s*$/.test(last) && !/^[A-Za-z_$][\w$.]*\s*[+\-*/]?=(?!=)/.test(last);
    const withRet = ret ? [...lines.slice(0, k), 'return (' + last.replace(/;\s*$/, '') + ')', ...lines.slice(k + 1)] : lines;
    return { a: withRet.join('\n'), b: lines.join('\n') };
  }
  const AsyncFunction = Object.getPrototypeOf(async function () { }).constructor;
  async function runJS(code) {
    if (!scope) { const s = jsScope(); scope = new Proxy(s, { has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)), get: (t, k) => k === Symbol.unscopables ? undefined : t[k], set: (t, k, v) => { t[k] = v; return true; } }); }
    const { a, b } = rewrite(code); let fn;
    try { fn = new AsyncFunction('__s', 'with (__s) {\n' + a + '\n}'); } catch (e) { fn = new AsyncFunction('__s', 'with (__s) {\n' + b + '\n}'); }
    const v = await fn(scope); if (v !== undefined) emit(toTable(v));
  }

  // ---------------------------------------------------------------- Python kernel (Pyodide)
  const PRELUDE = `import numpy as np, area16
from pyodide.ffi import to_js
from js import Object
def _js(x): return to_js(x, dict_converter=Object.fromEntries)
COLS = list(area16.COLS)
def sample(n=4000, window="recent"):
    d = area16.sample(n, window).to_py()
    return np.array(d["X"], dtype=float), np.array(d["y"], dtype=float)
def features(X):
    return np.column_stack([np.log1p(X[:, 0]), np.log1p(X[:, 1]), X[:, 2], np.log1p(X[:, 3]), np.log1p(X[:, 4]), (X[:, 5] < 6).astype(float), X[:, 6]])
def auc(y, p): return float(area16.auc(_js([float(v) for v in y]), _js([float(v) for v in p])))
def prod_scores(X): return np.array(area16.score_prod(_js(np.asarray(X, dtype=float).tolist())).to_py())
def plot(*ys, x=None, title=""): area16.plot(_js([[float(v) for v in y] for y in ys]), _js([float(v) for v in x]) if x is not None else None, title)
def show(rows): area16.show(_js(rows))
def register_logistic(w, b, mu, sd, notes=""): return area16.register_linear(_js([float(v) for v in w]), float(b), _js([float(v) for v in mu]), _js([float(v) for v in sd]), notes).to_py()
`;
  function loadPy() {
    if (py) return Promise.resolve(py); if (pyLoading) return pyLoading;
    status('loading Python (≈10 MB)…', 'busy');
    pyLoading = new Promise((res, rej) => { if (window.loadPyodide) return res(); const s = document.createElement('script'); s.src = PYO + 'pyodide.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load Pyodide from the CDN (offline, or blocked by this page\'s content policy). The JavaScript kernel works everywhere.')); document.head.append(s); })
      .then(() => loadPyodide({ indexURL: PYO })).then(async p => {
        await p.loadPackage('numpy');
        const S = window.MLSim, L = S.lib;
        p.registerJsModule('area16', {
          COLS: L.COLS, sample: (n, w) => { const f = L.draw(n, w === 'train' ? { amtMu: 3.6, hi: .1, concept: 0, b: -6.6 } : S.M.world); return { X: f.X, y: f.y }; },
          auc: (y, p2) => L.auc(Array.from(y), Array.from(p2)), score_prod: X => S.M.reg.find(r => r.v === S.M.prod).model.score(L.frame(L.COLS, Array.from(X, r => Array.from(r)), [])),
          plot: (ys, x, title) => { const arr = Array.from(ys, y => Array.from(y)), xs = x ? Array.from(x) : null, pal = ['#6cf0ff', '#9b8cff', '#7ee0a1', '#ffc46b']; emit({ t: 'html', v: (title ? `<div class="nbt">${esc(title)}</div>` : '') + MLDeck.chart(arr.map((y, i) => ({ name: 'series ' + (i + 1), color: pal[i % 4], data: y.map((v, k) => [xs ? xs[k] : k, v]) })), { w: 900, h: 240 }) }); },
          show: rows => emit(toTable(Array.from(rows, r => r instanceof Map ? Object.fromEntries(r) : r))),
          register_linear: (w, b, mu, sd, notes) => { const e = S.register(L.linear(Array.from(w), b, Array.from(mu), Array.from(sd)), { kind: 'logreg', notes, data: 'notebook (python)' }); return { v: e.v, holdoutAUC: +e.offAuc.toFixed(3) }; }
        });
        p.setStdout({ batched: t => emit({ t: 'text', v: t }) }); p.setStderr({ batched: t => emit({ t: 'err', v: t }) });
        await p.runPythonAsync(PRELUDE); py = p; status('Python ready', 'ok'); return p;
      }).catch(e => { pyLoading = null; status('Python unavailable', 'err'); throw e; });
    return pyLoading;
  }
  async function runPy(code) { const p = await loadPy(); const v = await p.runPythonAsync(code); if (v !== undefined && v !== null) { let t = v; if (v && v.toJs) { try { t = v.toJs({ dict_converter: Object.fromEntries }); } catch (e) { t = String(v); } v.destroy && v.destroy(); } emit(typeof t === 'object' ? toTable(t) : { t: 'text', v: String(t) }); } }

  // ---------------------------------------------------------------- UI
  function emit(o) { if (!out) return; out.push(o); paintOut(curEl, out); }
  let curEl = null, busy = false;
  function status(t, k) { const s = el && el.querySelector('.nbst'); if (s) { s.textContent = t; s.dataset.k = k || ''; } }
  function paintOut(cellEl, outs) {
    const o = cellEl.querySelector('.nbo'); if (!o) return;
    o.innerHTML = outs.map(x => x.t === 'text' ? `<pre>${esc(x.v)}</pre>` : x.t === 'err' ? `<pre class="nbe">${esc(x.v)}</pre>` : x.t === 'html' ? `<div class="nbh">${x.v}</div>` :
      `<div class="mtw"><table class="mt nbtb"><thead><tr>${x.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${x.rows.map(r => `<tr>${r.map(v => `<td>${esc(typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(5) : v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${x.note ? `<small>${esc(x.note)}</small>` : ''}`).join('');
    o.hidden = !outs.length;
  }
  async function run(i, advance) {
    const C = cells(), c = C[i]; if (!c) return; const ce = el.querySelectorAll('.nbc')[i];
    if (c.type === 'md') { c.edit = false; paint(); if (advance) focus(i + 1); return; }
    if (busy) return; busy = true; curEl = ce; out = c.out = []; ce.classList.add('run'); ce.querySelector('.nbn').textContent = '[*]'; paintOut(ce, out); status(kernel === 'py' && !py ? 'loading Python…' : 'busy', 'busy');
    await new Promise(r => setTimeout(r, 16));
    const t0 = performance.now();
    try { if (kernel === 'js') await runJS(c.src); else await runPy(c.src); c.ok = true; }
    catch (e) { c.ok = false; emit({ t: 'err', v: (e && (e.name === 'PythonError' ? e.message.split('\n').filter(Boolean).slice(-4).join('\n') : (e.name ? e.name + ': ' : '') + e.message)) || String(e) }); }
    c.n = ++count; c.ms = Math.round(performance.now() - t0); busy = false; out = null; ce.classList.remove('run');
    ce.querySelector('.nbn').textContent = `[${c.n}]`; ce.querySelector('.nbms').textContent = c.ms > 50 ? (c.ms / 1000).toFixed(2) + ' s' : '';
    status(kernel === 'py' ? (py ? 'Python ready' : 'Python unavailable') : 'idle', 'ok'); save();
    if (advance) { if (i === C.length - 1) { C.push({ type: 'code', src: '' }); paint(); } focus(i + 1); }
  }
  function focus(i) { const t = el.querySelectorAll('.nbc')[i]; if (!t) return; const ta = t.querySelector('textarea'); if (ta) { ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length; } else t.focus(); t.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  const grow = ta => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; };
  function paint() {
    const C = cells();
    el.querySelector('.nbcells').innerHTML = C.map((c, i) => `<div class="nbc ${c.type}" data-i="${i}" tabindex="-1">
      <div class="nbg"><span class="nbn">${c.type === 'md' ? '' : c.n ? `[${c.n}]` : '[ ]'}</span>${c.type === 'code' ? `<button type="button" class="nbrun" data-nb="run" title="Run (Shift+Enter)" aria-label="Run cell"><svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg></button>` : ''}<span class="nbms">${c.ms > 50 ? (c.ms / 1000).toFixed(2) + ' s' : ''}</span></div>
      <div class="nbb">${c.type === 'md' && !c.edit ? `<div class="nbmd" data-nb="edit" title="Double-click to edit">${md(c.src)}</div>` : `<textarea spellcheck="false" aria-label="${c.type === 'md' ? 'Markdown' : kernel === 'js' ? 'JavaScript' : 'Python'} cell ${i + 1}">${esc(c.src)}</textarea>`}<div class="nbo" hidden></div></div>
      <div class="nbtools"><button type="button" data-nb="up" title="Move up" aria-label="Move up">↑</button><button type="button" data-nb="down" title="Move down" aria-label="Move down">↓</button><button type="button" data-nb="type" title="Switch code / markdown">${c.type === 'md' ? 'code' : 'md'}</button><button type="button" data-nb="add" title="Insert a cell below" aria-label="Insert below">+</button><button type="button" data-nb="del" title="Delete cell" aria-label="Delete cell">✕</button></div></div>`).join('');
    el.querySelectorAll('.nbc').forEach((ce, i) => { const ta = ce.querySelector('textarea'); if (ta) grow(ta); if (C[i].out) paintOut(ce, C[i].out); });
    el.querySelector('.nbk').value = kernel;
  }
  function mount(target) {
    el = target;
    el.innerHTML = `<div class="nbbar"><b class="nbtitle">risk-lab.ipynb</b><label><span>Kernel</span><select class="nbk"><option value="js">JavaScript (built in)</option><option value="py">Python 3 · Pyodide + numpy</option></select></label>
      <button type="button" data-nbg="runall">Run all</button><button type="button" data-nbg="restart">Restart kernel</button><button type="button" data-nbg="code">+ Code</button><button type="button" data-nbg="md">+ Markdown</button><button type="button" data-nbg="reset" title="Replace this notebook with the example cells">Reset examples</button><span class="nbst" data-k="ok">idle</span></div>
      <p class="msub nbhelp">Shift+Enter runs a cell and moves on · Ctrl/⌘+Enter runs in place · Esc leaves the editor · double-click markdown to edit. Variables persist between cells.</p><div class="nbcells"></div>`;
    paint();
    el.addEventListener('input', e => { const ta = e.target.closest('textarea'); if (!ta) return; const i = +ta.closest('.nbc').dataset.i; cells()[i].src = ta.value; grow(ta); save(); });
    el.addEventListener('keydown', e => {
      const ta = e.target.closest('textarea'); if (!ta) return; const i = +ta.closest('.nbc').dataset.i;
      if (e.key === 'Enter' && (e.shiftKey || e.metaKey || e.ctrlKey)) { e.preventDefault(); run(i, e.shiftKey); }
      else if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); cells()[i].src = ta.value; }
      else if (e.key === 'Escape') { ta.blur(); ta.closest('.nbc').focus(); }
    });
    el.addEventListener('dblclick', e => { const m = e.target.closest('[data-nb=edit]'); if (!m) return; const i = +m.closest('.nbc').dataset.i; cells()[i].edit = true; paint(); focus(i); });
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return; const C = cells();
      const g = b.dataset.nbg; if (g) {
        if (g === 'runall') (async () => { for (let i = 0; i < C.length; i++) if (C[i].type === 'code') { await run(i); if (C[i].ok === false) break; } })();
        else if (g === 'restart') { scope = null; count = 0; C.forEach(c => { delete c.n; delete c.out; delete c.ms; }); if (kernel === 'py' && py) { py = null; pyLoading = null; } paint(); status('kernel restarted', 'ok'); }
        else if (g === 'code' || g === 'md') { C.push({ type: g, src: '', edit: true }); paint(); focus(C.length - 1); }
        else if (g === 'reset') { st[kernel] = null; scope = null; count = 0; paint(); save(); }
        return;
      }
      const ce = b.closest('.nbc'); if (!ce) return; const i = +ce.dataset.i, a = b.dataset.nb;
      if (a === 'run') run(i);
      else if (a === 'del') { C.splice(i, 1); if (!C.length) C.push({ type: 'code', src: '' }); paint(); save(); }
      else if (a === 'up' && i > 0) { [C[i - 1], C[i]] = [C[i], C[i - 1]]; paint(); save(); }
      else if (a === 'down' && i < C.length - 1) { [C[i + 1], C[i]] = [C[i], C[i + 1]]; paint(); save(); }
      else if (a === 'type') { C[i].type = C[i].type === 'md' ? 'code' : 'md'; C[i].edit = C[i].type === 'md'; delete C[i].out; paint(); save(); }
      else if (a === 'add') { C.splice(i + 1, 0, { type: 'code', src: '' }); paint(); focus(i + 1); }
    });
    el.querySelector('.nbk').addEventListener('change', e => { kernel = e.target.value; count = 0; paint(); save(); status(kernel === 'py' ? (py ? 'Python ready' : 'Python loads on first run (≈10 MB)') : 'idle', 'ok'); });
  }
  window.Notebook = { mount };
})();
