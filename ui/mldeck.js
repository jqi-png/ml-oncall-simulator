/* Area XVI · ML deck: the ML engineer's view of the same world.
 * Overview · Compute · My cluster · Training · Ingestion & ETL · Data lake · Feature store · Models · HPO · LLM · LLM weights · Debug · Notebook
 * window.MLDeck = { mount(root), show(on), chart }
 */
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (v, d = 1) => (v * 100).toFixed(d) + '%', fx = (v, d = 3) => v == null || isNaN(v) ? '—' : (+v).toFixed(d);
  const num = v => Math.round(v).toLocaleString('en-US'), money = v => '$' + (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v.toFixed(v < 10 ? 2 : 0));
  const sci = v => { const e = Math.floor(Math.log10(v)), m = v / 10 ** e; return (Math.abs(m - 1) < .05 ? '' : (+m.toFixed(1)) + '×') + '1e' + e; };
  const C = { cy: '#6cf0ff', vi: '#9b8cff', gr: '#7ee0a1', am: '#ffc46b', rd: '#ff6b7f', mu: 'rgba(170,205,230,.55)', tl: '#58d6c9' };

  // ------------------------------------------------------------ charts (SVG strings)
  function chart(series, o = {}) {
    const W = o.w || 520, H = o.h || 150, P = { l: o.yl === false ? 6 : 40, r: 10, t: 10, b: o.xl === false ? 8 : 20 }, iw = W - P.l - P.r, ih = H - P.t - P.b;
    const pts = series.flatMap(s => s.data.filter(d => d[1] != null && isFinite(d[1])));
    if (!pts.length) return `<svg class="ch" viewBox="0 0 ${W} ${H}"><text x="${W / 2}" y="${H / 2}" class="chn">no data yet</text></svg>`;
    const xs = pts.map(d => d[0]), ys = pts.map(d => o.ylog ? Math.log10(Math.max(1e-9, d[1])) : d[1]);
    let x0 = o.x0 ?? Math.min(...xs), x1 = o.x1 ?? Math.max(...xs), y0 = o.y0 ?? Math.min(...ys), y1 = o.y1 ?? Math.max(...ys);
    if (o.xlog) { x0 = Math.log10(x0); x1 = Math.log10(x1); } if (x1 === x0) x1 = x0 + 1; if (y1 === y0) { y1 += .5; y0 -= .5; } const pad = (y1 - y0) * .08; if (o.y0 == null) y0 -= pad; if (o.y1 == null) y1 += pad;
    const X = x => P.l + ((o.xlog ? Math.log10(x) : x) - x0) / (x1 - x0) * iw, Y = y => P.t + ih - ((o.ylog ? Math.log10(Math.max(1e-9, y)) : y) - y0) / (y1 - y0) * ih;
    const span = Math.abs(y1 - y0) / 3 || 1, dec = Math.max(0, Math.min(5, Math.ceil(-Math.log10(span)) + 1)), fmt = o.fmt || (v => Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : (+v).toFixed(dec));
    let g = '';
    for (let k = 0; k <= 3; k++) { const yv = y0 + (y1 - y0) * k / 3, yy = P.t + ih - ih * k / 3; g += `<line x1="${P.l}" x2="${W - P.r}" y1="${yy}" y2="${yy}" class="chg"/>`; if (o.yl !== false) g += `<text x="${P.l - 6}" y="${yy + 3}" class="chy">${esc(fmt(o.ylog ? 10 ** yv : yv))}</text>`; }
    if (o.ref != null) { const yy = Y(o.ref); g += `<line x1="${P.l}" x2="${W - P.r}" y1="${yy}" y2="${yy}" class="chr"/>${o.refl ? `<text x="${W - P.r - 4}" y="${yy - 4}" class="chrl">${esc(o.refl)}</text>` : ''}`; }
    if (o.xl !== false && o.xt) g += `<text x="${P.l}" y="${H - 4}" class="chx">${esc(o.xt[0])}</text><text x="${W - P.r}" y="${H - 4}" class="chx chxe">${esc(o.xt[1])}</text>`;
    const body = series.map(s => { const d = s.data.filter(p => p[1] != null && isFinite(p[1]));
      if (s.kind === 'dots' || o.kind === 'scatter') return d.map(p => `<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="${p[2] || 3}" fill="${p[3] || s.color}" opacity=".85"/>`).join('');
      if (s.kind === 'bars') { const bw = iw / d.length * .72; return d.map((p, i) => `<rect x="${(P.l + iw * (i + .14) / d.length).toFixed(1)}" y="${Y(p[1]).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, Y(y0 < 0 ? 0 : y0) - Y(p[1])).toFixed(1)}" fill="${p[3] || s.color}" rx="2"/>`).join(''); }
      const path = d.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('');
      const area = s.fill ? `<path d="${path}L${X(d[d.length - 1][0]).toFixed(1)} ${P.t + ih}L${X(d[0][0]).toFixed(1)} ${P.t + ih}Z" fill="${s.color}" opacity=".12"/>` : '';
      return area + `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="${s.w || 1.8}" ${s.dash ? 'stroke-dasharray="4 4"' : ''} style="filter:drop-shadow(0 0 4px ${s.color}66)"/>`; }).join('');
    const leg = series.length > 1 && o.legend !== false ? `<g class="chleg">${series.map((s, i) => `<g transform="translate(${P.l + 6 + i * 120},${P.t + 10})"><rect width="10" height="3" y="-3" fill="${s.color}"/><text x="14" y="1">${esc(s.name)}</text></g>`).join('')}</g>` : '';
    return `<svg class="ch${o.stretch ? ' st' : ''}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="${o.stretch ? 'none' : 'xMidYMid meet'}" role="img" aria-label="${esc(o.label || series.map(s => s.name).join(', '))}">${g}${body}${leg}</svg>`;
  }
  const spark = (data, color = C.cy, o = {}) => chart([{ data, color, fill: true, w: 1.6 }], { w: 200, h: 46, yl: false, xl: false, stretch: true, ...o });
  const bar = (v, max, col = C.cy) => `<span class="mb"><i style="width:${Math.max(0, Math.min(100, v / max * 100)).toFixed(1)}%;background:${col}"></i></span>`;
  const chip = (t, k) => `<span class="mc ${k || ''}">${esc(t)}</span>`;
  const stChip = s => chip(s, { ok: 'g', running: 'g', production: 'g', Production: 'g', done: 'g', finished: 'g', staging: 'c', Staging: 'c', draft: 'v', None: 'v', paused: 'a', degraded: 'a', deprecated: 'a', pruned: 'a', stopped: 'a', hung: 'r', crashed: 'r', failing: 'r', nan: 'r', diverged: 'r', excluded: 'a', Archived: 'm', archived: 'm' }[s] || '');
  const btn = (act, label, o = {}) => `<button type="button" data-act="${esc(act)}"${o.arg != null ? ` data-arg="${esc(o.arg)}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.dis ? ' disabled' : ''}${o.title ? ` title="${esc(o.title)}"` : ''}>${label}</button>`;
  const sel = (act, val, opts, label) => `<label class="ms">${label ? `<span>${esc(label)}</span>` : ''}<select data-act="${esc(act)}">${opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(val) ? ' selected' : ''}>${esc(t)}</option>`; }).join('')}</select></label>`;
  const seg = (act, val, opts, label) => `<div class="mseg" role="group" aria-label="${esc(label || act)}">${label ? `<span>${esc(label)}</span>` : ''}${opts.map(([v, t]) => `<button type="button" data-act="${esc(act)}${v === null ? '' : ''}" data-arg="${esc(v)}" aria-pressed="${String(v) === String(val)}">${esc(t)}</button>`).join('')}</div>`;
  const tog = (act, on, label) => `<button type="button" class="mtog" data-act="${esc(act)}" aria-pressed="${!!on}"><i></i>${esc(label)}</button>`;
  const card = (title, body, o = {}) => `<section class="mcard ${o.cls || ''}"${o.id ? ` id="${o.id}"` : ''}><div class="mch"><h3>${title}</h3>${o.right || ''}</div>${o.sub ? `<p class="msub">${o.sub}</p>` : ''}<div class="mcb">${body}</div></section>`;
  const kpi = (label, value, o = {}) => `<div class="mk ${o.bad ? 'bad' : o.warn ? 'warn' : ''}"${o.tab ? ` data-go="${o.tab}"` : ''}><span class="mkl">${esc(label)}</span><b>${value}</b>${o.sub ? `<span class="mks">${o.sub}</span>` : ''}${o.spark || ''}</div>`;
  const tbl = (head, rows, o = {}) => `<div class="mtw"><table class="mt ${o.cls || ''}"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;

  // ------------------------------------------------------------ tabs
  const TABS = [
    ['world', 'Sun', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'],
    ['overview', 'Overview', 'M3 12h4l3-8 4 16 3-8h4'],
    ['compute', 'Compute & fleets', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM16.5 13v7M13 16.5h7'],
    ['dev', 'My cluster', 'M4 5h16v10H4zM8 19h8M12 15v4M7 9l2 2-2 2M11 13h4'],
    ['train', 'Training', 'M4 18h16M6 18V9m4 9V5m4 13v-7m4 7V7'],
    ['snap', 'Snapshots', 'M4 7h3l2-3h6l2 3h3v12H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z'],
    ['ingest', 'Ingestion & ETL', 'M4 6h10M4 12h16M4 18h7m9-12-3 3 3 3'],
    ['lake', 'Data lake', 'M3 8c3-3 6 3 9 0s6 3 9 0M3 13c3-3 6 3 9 0s6 3 9 0M3 18c3-3 6 3 9 0s6 3 9 0'],
    ['feat', 'Feature store', 'M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z'],
    ['models', 'Models', 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5'],
    ['hpo', 'HPO', 'M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 15a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6.5 15.5 10.5 9.5M13.5 9.5l4 3'],
    ['llm', 'LLM', 'M4 6h16v10H8l-4 4zM8 10h8M8 13h5'],
    ['weights', 'LLM weights', 'M4 20V10M8 20V4M12 20v-7M16 20V8M20 20v-4'],
    ['agents', 'Agents', 'M12 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM5 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM19 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM12 10v3M12 13l-6 3M12 13l6 3'],
    ['exp', 'Experiments', 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 14h9'],
    ['sim', 'Simulate', 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6'],
    ['debug', 'Debug', 'M9 7V5a3 3 0 0 1 6 0v2M7 9h10v5a5 5 0 0 1-10 0zM4 11h3M17 11h3M4 17h3M17 17h3M12 9v10'],
    ['nb', 'Notebook', 'M6 3h10l3 3v15H6zM9 9h6M9 13h6M9 17h3M3 7h3M3 12h3M3 17h3']];
  let root, pane, tab = 'world', down = false, lastT = 0, fadeNext = true, view = {}, lastHtml = '';
  const ico = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

  function overview(M) {
    const L = M.live, r = M.run, e = MLSim.llmEst(), maxD = M.drift.reduce((a, b) => b.psi > a.psi ? b : a, { psi: 0 }), stale = M.feats.filter(f => f.sla && f.fresh > f.sla && f.stage === 'production').length, etlBad = M.data.etl.filter(x => x.status !== 'ok').length;
    const k = [
      kpi('Live AUC · ' + M.prod, fx(L.ema), { bad: L.ema < .9, warn: L.ema < .925, sub: 'holdout ' + fx(M.reg.find(x => x.v === M.prod).offAuc), spark: spark(L.auc, L.ema < .9 ? C.rd : C.cy), tab: 'models' }),
      kpi('Catch rate at threshold', pct(L.catch || 0, 0), { bad: (L.catch || 0) < .42, warn: (L.catch || 0) < .47, sub: 'fraud blocked at the production threshold', spark: spark(L.catchH || [], C.gr), tab: 'debug' }),
      kpi('Decline rate', pct(L.flag || 0), { bad: (L.flag || 0) > .09, warn: (L.flag || 0) > .06, sub: 'share of all transactions declined', spark: spark(L.flagH || [], C.am), tab: 'debug' }),
      kpi('Max drift (PSI)', fx(maxD.psi, 2), { bad: maxD.psi > .25, warn: maxD.psi > .1, sub: maxD.feature + (maxD.psi > .25 ? ' · significant' : maxD.psi > .1 ? ' · moderate' : ' · stable'), tab: 'feat' }),
      kpi('Training · ' + r.id, r.status === 'running' && !r.nan ? r.tput.toFixed(2) + ' steps/s' : r.nan ? 'NaN loss' : r.status, { bad: r.nan || r.status === 'crashed' || (r.status === 'running' && r.tput < .3), warn: r.tput < r.ideal * .8, sub: `step ${num(r.step)} / ${num(r.total)}`, spark: spark(r.hist, C.gr, { y0: 0, y1: 2.3 }), tab: 'train' }),
      kpi('Training pool GPUs', `${(M.fleet.alloc.cap || 0) - (M.fleet.alloc.free || 0)} / ${M.fleet.alloc.cap || M.budget.gpu}`, { bad: M.fleet.alloc.pending > 0, sub: M.fleet.alloc.pending ? `prod-retrain pending ${M.fleet.retrain.waited} min` : `run ${M.fleet.alloc.training} · retrain ${M.fleet.alloc.retrain} · HPO ${M.fleet.alloc.hpo} · dev ${(M.fleet.alloc.devYou || 0) + (M.fleet.alloc.devOthers || 0)}`, tab: 'compute' }),
      kpi('Feature freshness', stale ? `${stale} stale` : 'all fresh', { bad: stale > 0, sub: M.feats.filter(f => f.stage === 'production').length + ' production features', tab: 'feat' }),
      kpi('Pipelines', etlBad ? `${etlBad} unhealthy` : 'all green', { bad: etlBad > 0, sub: M.data.sources.length + ' sources · ' + M.data.etl.length + ' jobs', tab: 'ingest' }),
      kpi('Copilot cost / 1k req', money(e.cost), { bad: e.cost > M.budget.llmPer1k || e.oom, sub: e.oom ? 'OOM: pods crashing' : `TTFT ${e.ttft.toFixed(2)} s · quality ${fx(e.quality, 2)}`, tab: 'llm' })];
    const logs = M.log.slice(-16).reverse().map(l => `<li class="l-${l.lvl}"><time>${l.t}</time><b>${esc(l.src)}</b><span>${esc(l.msg)}</span></li>`).join('');
    const intro = M.scen ? '' : card('A quiet day on the ML deck', `<p>Nothing is broken. Everything here is live and real: the models are trained in your browser on synthetic card transactions, the training run advances with the clock, and every control changes the world. Pick an incident above, or:</p>
      <ul class="mul"><li><b>Notebook:</b> sample live data, train a model, and register it.</li><li><b>LLM:</b> switch dense and mixture-of-experts, quantise, and see memory, latency and cost.</li><li><b>Data lake:</b> compact, tier and expire tables to cut the bill.</li><li><b>Feature store:</b> move features through draft, staging, production and deprecation.</li></ul>`, { cls: 'wide' });
    return `<div class="mkg">${k.join('')}</div>${intro}<div class="mgrid2">${card('Live model quality', chart([{ name: 'live AUC ' + M.prod, data: L.auc, color: C.cy, fill: true }, ...(M.canary ? [{ name: 'canary ' + M.canary.v, data: L.canary, color: C.vi }] : [])], { ref: .9, refl: 'alert 0.90', xt: ['', 'now'], label: 'Live AUC over time' }))}${card('Event stream', `<ul class="mlog">${logs}</ul>`)}</div>
      ${card('Fleet', fleetMap(M, true), { sub: 'Every GPU you run on, coloured by utilisation. Click for Compute & fleets.', right: M.dev.st !== 'none' ? `<span class="msub">your cluster: ${esc(M.dev.st)}</span>` : ui('go:dev', 'Get a private cluster', { cls: 'sm' }) })}`;
  }

  function training(M) {
    const r = M.run, live = r.ranks.filter(x => !x.out).length;
    const head = `<div class="mrh"><div><h2>${esc(r.id)}</h2><p>${esc(r.desc)} · ${live} × 8 A100 · ${r.prec} · AdamW</p></div><div class="mrs">${stChip(r.nan ? 'nan' : r.status)}<b>${r.tput.toFixed(2)}</b><span>steps/s (ideal ${r.ideal})</span></div></div>
      <div class="mprog">${bar(r.step, r.total, C.gr)}<span>step ${num(r.step)} / ${num(r.total)} · ETA ${r.tput > 0 ? Math.round((r.total - r.step) / r.tput / 3600 * 10) / 10 + ' h' : '—'}</span></div>`;
    const loss = chart([{ name: 'train loss', data: r.loss.map(([s, l]) => [s, Math.min(l, 12)]), color: C.cy }, { name: 'val loss', data: r.val, color: C.vi, dash: true }], { xt: [num(r.loss[0]?.[0] || 0), num(r.step)], label: 'Loss' });
    const gn = chart([{ name: 'grad norm', data: r.gn.map(([s, g]) => [s, isFinite(g) ? g : 1e5]), color: C.am }], { ylog: true, ref: 1, refl: 'clip 1.0', xt: ['', 'step ' + num(r.step)], fmt: v => v >= 100 ? sci(v) : (+v.toFixed(2)) });
    const cfg = `<div class="mctl">${sel('run:lr', r.lr, [[1e-4, '1e-4'], [3e-4, '3e-4'], [1e-3, '1e-3'], [3e-3, '3e-3']], 'Learning rate')}${sel('run:warmup', r.warmup, [[0, 'none'], [500, '500 steps'], [2000, '2,000 steps']], 'Warmup')}
      ${tog('run:clip', r.clip, 'Grad clip 1.0')}${seg('run:prec', r.prec, [['bf16', 'bf16'], ['fp16', 'fp16'], ['fp32', 'fp32']], 'Precision').replace(/data-act="run:prec"(.*?)data-arg="(\w+)"/g, 'data-act="run:prec:$2"$1data-arg="$2"')}
      ${sel('run:workers', r.loader.workers, [4, 8, 16, 32].map(v => [v, v + ' workers']), 'Data loader')}${sel('run:timeout', r.ncclTimeout, [[30, '30 min'], [60, '60 min'], [5, '5 min']], 'NCCL timeout')}</div>
      <div class="mrow">${btn('run:pause', r.status === 'paused' ? 'Continue' : 'Pause')}${btn('run:restart', 'Restart job')}${btn('run:scratch', 'Restart from step 0', { cls: 'danger' })}</div>`;
    const ranks = tbl(['Rank', 'Node', 'GPU util', 'Mem', 'Temp', 'ECC', 'State', ''], r.ranks.map((x, i) => `<tr class="${x.st === 'hung' ? 'hot' : ''}"><td>${i}</td><td><code>${x.node}</code></td><td>${bar(x.out ? 0 : x.util, 100, x.util > 98 && r.tput === 0 ? C.am : C.gr)}${x.out ? 0 : x.util}%</td><td>${x.mem} GB</td><td class="${x.temp > 84 ? 'tr' : ''}">${x.temp}°C</td><td class="${x.ecc ? 'tr' : ''}">${x.ecc}</td><td>${stChip(x.st)}</td><td>${x.out ? '' : btn('run:exclude:' + i, 'Exclude', { cls: 'sm' })}</td></tr>`));
    const ck = tbl(['Checkpoint', 'Shards', 'Weights', ''], [...r.ckpts].reverse().map(c => `<tr><td>step ${num(c.step)}</td><td class="${c.shards < 8 ? 'tr' : ''}">${c.gone ? 'deleted' : c.shards + ' / 8'}</td><td>${c.nan ? '<span class="tr">NaN</span>' : c.shards === 8 ? 'ok' : 'incomplete'}</td><td>${c.gone ? '' : btn('run:resume', 'Resume here', { arg: c.step, cls: 'sm' })}</td></tr>`));
    return `${head}<div class="mgrid2">${card('Loss', loss)}${card('Gradient norm', gn, { sub: 'log scale. fp16 overflows past 65,504.' })}</div>
      <div class="mgrid2">${card('Config (hot-reloads)', cfg)}${card('Throughput', chart([{ name: 'steps/s', data: r.hist, color: C.gr, fill: true }], { y0: 0, y1: 2.4, ref: r.ideal, refl: 'ideal' }))}</div>
      <div class="mgrid2">${card('Ranks', ranks, { sub: 'NCCL busy-waits: 100% utilisation with zero throughput means ranks are waiting for a peer.' })}${card('Checkpoints', ck, { sub: `every ${num(r.ckptEvery)} steps to s3://train-ckpt. Metadata for every stage is kept separately, as deltas.`, right: `<button type="button" class="sm" data-ui="go:snap">Snapshots →</button>` })}</div>`;
  }

  function ingest(M) {
    const D = M.data;
    const src = tbl(['Source', 'Kind', 'Rate', 'Lag', 'Schema', 'Contract', 'Errors', 'PII', ''], D.sources.map(s => `<tr class="${s.err ? 'hot' : ''}"><td><b>${esc(s.id)}</b><small>${esc(s.owner)}</small></td><td>${esc(s.kind)}</td><td>${num(s.rate)}${esc(s.unit)}</td><td>${s.lag < 60 ? s.lag + ' s' : Math.round(s.lag / 60) + ' min'}</td><td>${esc(s.schema)}</td><td>${tog('data:contract:' + s.id, s.contract, s.contract ? 'enforced' : 'off')}</td><td class="${s.err ? 'tr' : ''}">${s.err ? s.err + '% rows' : '0'}</td><td>${esc(s.pii)}</td><td>${s.err && !D.mapping[s.id] ? btn('data:map:' + s.id, 'Add mapping', { cls: 'sm' }) : D.mapping[s.id] ? chip('mapped', 'g') : ''}</td></tr>`));
    const etl = tbl(['Job', 'From → to', 'Mode', 'Status', 'Last run', 'Checks', ''], D.etl.map(e => `<tr class="${e.status !== 'ok' && e.status !== 'paused' ? 'hot' : ''}"><td><b>${esc(e.id)}</b>${e.err ? `<small class="tr">${esc(e.err)}</small>` : ''}</td><td>${esc(e.from)} → ${esc(e.to)}</td><td>${esc(e.mode)}</td><td>${stChip(e.status)}</td><td>${esc(e.dur)} · ${esc(e.rows)}</td><td>${esc(e.checks)}</td><td class="mbtns">${btn('etl:run:' + e.id, 'Run', { cls: 'sm' })}${btn('etl:pause:' + e.id, e.status === 'paused' ? 'Resume' : 'Pause', { cls: 'sm' })}${btn('etl:backfill:' + e.id, 'Backfill', { cls: 'sm' })}${e.status === 'failing' ? btn('etl:fix:' + e.id, 'Scale store + TTL', { cls: 'sm hot' }) : ''}</td></tr>`));
    const flow = `<div class="mflow">${['Sources', 'raw (bronze)', 'silver', 'gold', 'Feature store', 'Model'].map((s, i, a) => `<div class="mfn ${i === 2 && D.etl.find(x => x.id === 'silver-merchants').status !== 'ok' ? 'bad' : i === 4 && D.etl.find(x => x.id === 'materialize-online').status !== 'ok' ? 'bad' : ''}"><b>${s}</b><small>${['5 feeds · 9.9B rows/day', 'append-only, 30 d', 'cleaned, deduped, typed', 'joined, labelled, aggregated', 'offline + online (Redis)', 'fraud-score@' + M.prod][i]}</small></div>${i < a.length - 1 ? '<i class="mfa"></i>' : ''}`).join('')}</div>`;
    const form = `<form class="mform" data-form="add-source"><input name="id" placeholder="source name, e.g. issuer-risk-feed" required pattern="[a-z0-9-]{3,40}" title="lowercase letters, digits and dashes"><select name="kind"><option>Kafka</option><option>REST pull</option><option>SFTP batch</option><option>CDC (Postgres)</option><option>Webhook</option></select><input name="rate" type="number" min="1" value="200" title="events per second"><select name="pii"><option value="none">no PII</option><option value="tokenized">tokenized PII</option><option value="raw PII">raw PII (needs review)</option></select><label class="mchk"><input type="checkbox" name="contract" checked> schema contract</label><button type="submit">Onboard source</button></form>`;
    return `${card('Data flow', flow, { cls: 'wide' })}${card('Sources', src + (D.quarantined.length ? `<p class="msub">Quarantined: ${D.quarantined.map(esc).join(', ')}</p>` : '') + `<div class="mrow">${btn('data:quarantine', 'Quarantine partitions since 06:10')}</div>`, { sub: 'Every feed lands in raw through the schema registry. A contract rejects incompatible schema changes instead of letting them through.' })}
      ${card('ETL and materialisation jobs', etl)}${card('Onboard a new source', form, { sub: 'Lands as a new raw table with a 30-day retention. Turn the contract on unless you like surprises.' })}`;
  }

  function lake(M) {
    const T = M.lake, tb = T.reduce((a, t) => a + t.tb, 0), cost = T.reduce((a, t) => a + t.cost, 0), zones = ['raw', 'silver', 'gold', 'artifacts'];
    const zb = `<div class="mzones">${zones.map(z => { const s = T.filter(t => t.zone === z), v = s.reduce((a, t) => a + t.tb, 0); return `<div><b>${z}</b><span>${v.toFixed(1)} TB · ${s.length} tables</span>${bar(v, tb, { raw: C.am, silver: C.mu, gold: C.am, artifacts: C.vi }[z])}</div>`; }).join('')}</div>`;
    const rows = T.map(t => `<tr class="${t.small > .5 ? 'hot' : ''}"><td><b>${esc(t.id)}</b>${t.orphan ? '<small class="ta">no reader for 412 days</small>' : ''}</td><td>${t.zone}</td><td>${t.tb.toFixed(1)} TB</td><td class="${t.small > .5 ? 'tr' : ''}">${num(t.files)}<small>${pct(t.small, 0)} small</small></td>
      <td>${sel('lake:part:' + t.id, t.part, ['none', 'date', 'date, entity', 'date, mcc', 'run/step'])}</td><td>${sel('lake:ret:' + t.id, t.ret, [[3, '3 d'], [7, '7 d'], [14, '14 d'], [30, '30 d'], [90, '90 d'], [365, '1 y'], [400, '400 d'], [730, '2 y'], [9999, 'forever']])}</td>
      <td>${t.tier}</td><td>${money(t.cost)}</td><td>${pct(t.q, 0)}</td><td class="mbtns">${btn('lake:compact:' + t.id, 'Compact', { cls: 'sm' })}${btn('lake:vacuum:' + t.id, 'Vacuum', { cls: 'sm' })}${btn('lake:dedupe:' + t.id, 'Dedupe', { cls: 'sm' })}${btn('lake:tier:' + t.id, t.tier === 'hot' ? 'To cold' : 'To hot', { cls: 'sm' })}${t.id === 'silver.merchants' ? btn('lake:backfill:' + t.id, 'Backfill', { cls: 'sm' }) : ''}${t.orphan ? btn('lake:drop:' + t.id, 'Drop', { cls: 'sm danger' }) : ''}</td></tr>`);
    const save = T.filter(t => t.orphan || (t.tier === 'hot' && t.zone === 'raw' && t.ret > 90)).reduce((a, t) => a + t.cost * .8, 0);
    return `<div class="mkg">${kpi('Lake size', tb.toFixed(1) + ' TB')}${kpi('Storage cost', money(cost) + '/mo', { warn: cost > 9000 })}${kpi('Small files', num(T.reduce((a, t) => a + t.files * t.small, 0)), { bad: T.some(t => t.small > .5) })}${kpi('Possible savings', money(save) + '/mo', { sub: 'orphans and old raw data on the hot tier' })}</div>
      ${card('Zones', zb)}${card('Tables', tbl(['Table', 'Zone', 'Size', 'Files', 'Partitioned by', 'Retention', 'Tier', 'Cost/mo', 'Quality', ''], rows), { sub: 'Cultivate: compact small files, partition by how it is read, expire what nobody needs, move cold data to cheap storage. Careful with retention on anything you might need to resume from.' })}`;
  }

  const F2C = { txn_amount: 'amount', velocity_1h: 'velocity_1h', mcc_risk: 'mcc_risk', geo_distance_km: 'geo_km', device_age_days: 'device_age_d', hour_of_day: 'hour', card_present: 'card_present' };
  function feats(M) {
    const L = M.live.last, psi = Object.fromEntries(M.drift.map(d => [d.feature, d.psi])), mean = (f, c) => { const v = f.col(c).filter(x => x != null); return v.reduce((a, b) => a + b, 0) / (v.length || 1); };
    const stages = ['draft', 'staging', 'production', 'deprecated', 'archived'];
    const life = `<div class="mlife">${stages.map((s, i) => `<div class="mls ${s}"><b>${M.feats.filter(f => f.stage === s).length}</b><span>${s}</span></div>${i < 4 ? '<i class="mfa"></i>' : ''}`).join('')}</div>`;
    const rows = M.feats.map(f => { const c = F2C[f.id], p = c ? psi[c] : null, skew = c && L ? mean(L.sv, c) / (mean(L.f, c) || 1) : null, stale = f.sla && f.fresh > f.sla;
      return `<tr class="${stale || (p != null && p > .25) || (skew && Math.abs(skew - 1) > .5) ? 'hot' : ''}"><td><b>${esc(f.id)}</b>${f.leak ? '<small class="tr">derived from chargebacks (label)</small>' : ''}<small>${esc(f.owner)}</small></td>
      <td>${f.vs.length > 1 ? sel('feat:pin:' + f.id, f.v, f.vs.map(v => [v, 'v' + v])) : 'v' + f.v}</td><td>${stChip(f.stage)}</td>
      <td class="${stale ? 'tr' : ''}">${f.sla ? (f.fresh >= 1440 ? Math.round(f.fresh / 1440) + ' d' : f.fresh + ' min') + ` <small>SLA ${f.sla >= 1440 ? f.sla / 1440 + ' d' : f.sla + ' min'}</small>` : 'request-time'}</td>
      <td class="${p > .25 ? 'tr' : p > .1 ? 'ta' : ''}">${p == null ? '—' : p.toFixed(2)}</td><td class="${skew && Math.abs(skew - 1) > .5 ? 'tr' : ''}">${skew == null ? '—' : skew.toFixed(2) + '×'}</td><td>${f.online ? 'online + offline' : 'offline'}</td><td>${f.users.map(esc).join(', ') || '<small>none registered</small>'}</td>
      <td class="mbtns">${['draft', 'staging'].includes(f.stage) ? btn('feat:promote:' + f.id, f.stage === 'draft' ? 'To staging' : 'To production', { cls: 'sm' }) : ''}${['production', 'staging', 'draft', 'deprecated'].includes(f.stage) ? btn('feat:deprecate:' + f.id, f.stage === 'deprecated' ? 'Archive' : 'Deprecate', { cls: 'sm' }) : ''}</td></tr>`; });
    const dr = chart([{ name: 'PSI', kind: 'bars', data: M.drift.map((d, i) => [i, d.psi, 0, d.psi > .25 ? C.rd : d.psi > .1 ? C.am : C.tl]), color: C.tl }], { y0: 0, y1: Math.max(.3, ...M.drift.map(d => d.psi)) * 1.1, ref: .25, refl: 'significant 0.25', xl: false, h: 130 });
    return `${card('Lifecycle', life, { sub: 'draft → staging (offline only, backfilled) → production (materialised online, SLA-monitored) → deprecated (readers warned) → archived.' })}
      <div class="mgrid2">${card('Drift: training snapshot vs. served now', dr + `<div class="mlegx">${M.drift.map(d => `<span>${esc(d.feature)}</span>`).join('')}</div>`, { sub: 'Population Stability Index per feature. Under 0.1 stable, 0.1–0.25 watch, over 0.25 act.' })}
      ${card('Train-serve skew', `<p>Skew compares the mean of each feature as served online with the same rows computed offline. 1.00× is perfect; anything far from it means online and offline disagree on the definition.</p>`)}</div>
      ${card('Features', tbl(['Feature', 'Version', 'Stage', 'Freshness', 'PSI', 'Skew', 'Store', 'Read by', ''], rows))}`;
  }

  function models(M) {
    const L = M.live, prod = M.reg.find(x => x.v === M.prod);
    const reg = tbl(['Version', 'Kind', 'Stage', 'Holdout AUC', 'Trained on', 'Features', 'Commit', 'Notes', ''], [...M.reg].reverse().map(r => `<tr class="${r.v === M.prod ? 'cur' : ''}"><td><b>${r.v}</b></td><td>${r.kind}</td><td>${stChip(r.stage)}${M.canary && M.canary.v === r.v ? chip('canary 10%', 'c') : ''}</td><td>${fx(r.offAuc)}</td><td>${esc(r.data)}</td><td>${esc(r.feats)}</td><td><code>${esc(r.commit)}</code></td><td><small>${esc(r.notes)}</small></td>
      <td class="mbtns">${r.v !== M.prod && !(M.canary && M.canary.v === r.v) && r.stage !== 'Archived' ? btn('reg:canary:' + r.v, 'Canary', { cls: 'sm' }) : ''}${r.v !== M.prod && r.stage !== 'Archived' ? btn('reg:promote:' + r.v, 'Promote', { cls: 'sm' }) : ''}${r.v !== M.prod && r.stage !== 'Archived' ? btn('reg:archive:' + r.v, 'Archive', { cls: 'sm' }) : ''}</td></tr>`));
    const can = M.canary ? `<div class="mcmp"><div><span>production ${M.prod}</span><b>${fx(L.ema)}</b></div><div><span>canary ${M.canary.v} · 10%</span><b class="${L.cema < L.ema - .01 ? 'tr' : L.cema > L.ema + .005 ? 'tg' : ''}">${fx(L.cema)}</b></div></div>${chart([{ name: 'prod', data: L.auc.slice(-L.canary.length || -1), color: C.cy }, { name: 'canary', data: L.canary, color: C.vi }], { h: 120 })}<div class="mrow">${btn('reg:promote', 'Promote canary')}${btn('reg:abort', 'Abort canary', { cls: 'danger' })}</div>` : '<p class="msub">No canary running. Send any registered version to 10% of traffic from the registry.</p>';
    const E = M.ens, ens = tbl(['Member', 'Kind', 'Live AUC', 'Weight', ''], E.members.map(m => `<tr class="${m.auc < .88 ? 'hot' : ''}"><td><b>${m.id}</b>${m.model.mask ? '<small class="tr">reads a reused feature id</small>' : ''}</td><td>${m.kind}</td><td class="${m.auc < .88 ? 'tr' : ''}">${fx(m.auc)}</td><td>${E.method === 'stack' ? m.w.toFixed(2) : sel('ens:weight:' + m.id, m.w, [0, .1, .2, .3, .4, .5, .6].map(v => [v, v.toFixed(1)]))}</td><td>${btn('ens:retrain:' + m.id, 'Retrain', { cls: 'sm' })}</td></tr>`));
    return `${card('Registry · fraud-score', reg, { right: btn('reg:rollback', 'Roll back production', { cls: 'sm' }) + btn('retrain', 'Retrain on last 14 days', { cls: 'sm hot' }), sub: `Production: ${M.prod} (${prod.kind}), lineage: data ${esc(prod.data)} → features ${esc(prod.feats)} → code ${esc(prod.commit)}. The notebook can register versions here too.` })}
      <div class="mgrid2">${card('Canary', can)}${prod.kind === 'ensemble' ? card(`Ensemble · ${M.prod}`, ens + `<div class="mrow">${seg('ens:method', E.method, [['avg', 'Fixed weights'], ['stack', 'Stacking']], 'Combine')}</div>`, { sub: 'Members are combined by weighted log-odds. Stacking learns the weights from live labels.' }) : card('Ensemble', '<p class="msub">Production is not an ensemble right now.</p>')}</div>
      ${modelWeights(M)}`;
  }

  function hpo(M) {
    if (window.MLHPOUI && window.MLHPO) return MLHPOUI.render(window.MLDeck.kit, M);
    const h = M.hpo, T = h.trials, div = T.filter(t => t.st === 'diverged').length, pr = T.filter(t => t.st === 'pruned').length, done = T.filter(t => t.st === 'done').length;
    const sc = chart([{ name: 'trials', kind: 'dots', color: C.cy, data: T.filter(t => t.st !== 'running' || t.prog > .2).map(t => [t.lr, t.div ? .86 : t.obj, t.st === 'running' ? 2.5 : 3.5, t.div ? C.rd : t.st === 'pruned' ? C.am : t.st === 'running' ? C.mu : C.gr]) }], { xlog: true, x0: 1e-6, x1: 1, y0: .85, y1: .94, kind: 'scatter', xt: ['lr 1e-6', '1'], label: 'Validation AUC by learning rate' });
    const cfg = `<div class="mctl">${seg('hpo:method', h.method, [['random', 'Random'], ['bayes', 'Bayesian'], ['grid', 'Grid']], 'Search')}${tog('hpo:early', h.early, 'Early stopping (ASHA)')}${sel('hpo:par', h.par, [4, 8, 16, 32, 48].map(v => [v, v + ' parallel']), 'Parallelism')}</div>
      <p class="msub">lr range [${sci(h.lo)}, ${sci(h.hi)}] log-uniform ${h.hi > .05 ? btn('hpo:range', 'Narrow to [1e-5, 1e-2]', { cls: 'sm' }) : ''}</p><div class="mrow">${h.status === 'running' ? btn('hpo:stop', 'Stop study', { cls: 'danger' }) : btn('hpo:start', 'Start study')}</div>`;
    return `<div class="mkg">${kpi('Study', h.status, { sub: 'risk-encoder-lr-sweep' })}${kpi('Trials', num(T.length), { sub: `${done} done · ${pr} pruned · ${div} diverged` })}${kpi('Diverged', T.length ? pct(div / T.length, 0) : '—', { bad: T.length && div / T.length > .3 })}${kpi('Best val AUC', fx(h.best, 4))}${kpi('GPUs in use', h.gpus, { bad: 64 + h.gpus > M.budget.gpu })}${kpi('Spent', num(h.gpuh) + ' GPU-h', { sub: money(h.gpuh * 2.4) })}</div>
      <div class="mgrid2">${card('Trials', sc, { sub: 'green finished · amber pruned early · red diverged · grey running' })}${card('Study config', cfg)}</div>
      ${card('Latest trials', tbl(['#', 'lr', 'Status', 'Progress', 'Val AUC'], [...T].reverse().slice(0, 12).map(t => `<tr><td>${t.id}</td><td>${sci(t.lr)}</td><td>${stChip(t.st)}</td><td>${bar(Math.min(1, t.prog), 1, t.div ? C.rd : C.gr)}</td><td>${t.div ? 'NaN' : fx(t.obj, 4)}</td></tr>`)))}`;
  }

  function llm(M) {
    const L = M.llm, e = MLSim.llmEst(), ex = MLSim.experts();
    const memBar = `<div class="mmem"><i style="width:${e.weights / e.cap * 100}%;background:${C.vi}" title="weights"></i><i style="width:${Math.min(100, e.kv / e.cap * 100)}%;background:${C.cy}" title="KV cache"></i><i style="width:${6 / e.cap * 100}%;background:${C.mu}" title="activations"></i></div><div class="mmeml"><span><b style="color:${C.vi}">■</b> weights ${e.weights.toFixed(0)} GB</span><span><b style="color:${C.cy}">■</b> KV cache ${e.kv.toFixed(1)} GB</span><span><b style="color:${C.mu}">■</b> activations 6 GB</span><span class="${e.oom ? 'tr' : ''}">${e.mem.toFixed(0)} / ${e.cap} GB ${e.oom ? '· OOM' : ''}</span></div>`;
    const ctl = `<div class="mctl">${seg('llm:arch', L.arch, [['dense', 'Dense 13B'], ['moe', 'MoE 8×7B (top-2)']], 'Architecture').replace(/data-act="llm:arch"(.*?)data-arg="(\w+)"/g, 'data-act="llm:arch:$2"$1data-arg="$2"')}
      ${seg('llm:quant', L.quant, [['bf16', 'bf16'], ['int8', 'int8'], ['int4', 'int4']], 'Weights').replace(/data-act="llm:quant"(.*?)data-arg="(\w+)"/g, 'data-act="llm:quant:$2"$1data-arg="$2"')}${seg('llm:kv', L.kv, [['bf16', 'bf16'], ['fp8', 'fp8'], ['int8', 'int8']], 'KV cache')}
      ${sel('llm:ctx', L.ctx, [[4096, '4k'], [8192, '8k'], [16384, '16k'], [32768, '32k']], 'Context window')}${sel('llm:hist', L.hist, [['full', 'full 90-day history'], ['last20', 'last 20 transactions'], ['none', 'none']], 'History in prompt')}
      ${sel('llm:maxout', L.maxOut, [128, 256, 400, 800].map(v => [v, v + ' tokens']), 'Max output')}${sel('llm:batch', L.batch, [4, 8, 16, 32].map(v => [v, v]), 'Batch')}
      ${tog('llm:cache', L.cache, 'Prefix caching')}${tog('llm:spec', L.spec, 'Speculative decoding')}${tog('llm:sparse', L.sparse, '2:4 structured sparsity')}</div>`;
    const moe = L.arch === 'moe' ? card('Experts (router load)', chart([{ name: 'share of tokens', kind: 'bars', data: ex.map((v, i) => [i, v, 0, v > .2 ? C.rd : C.cy]), color: C.cy }], { y0: 0, y1: Math.max(.3, ...ex) * 1.1, ref: .125, refl: 'even 12.5%', xl: false, h: 120, fmt: v => pct(v, 0) }) + `<div class="mctl">${sel('llm:aux', L.aux, [[0, '0 (off)'], [.001, '0.001'], [.01, '0.01'], [.05, '0.05']], 'Load-balancing aux loss')}${sel('llm:cap', L.cap, [[1, '1.0'], [1.25, '1.25'], [1.5, '1.5'], [2, '2.0']], 'Capacity factor')}</div><p class="msub">${e.drop > 0 ? `<span class="tr">${pct(e.drop, 0)} of tokens dropped at capacity</span>` : 'No tokens dropped.'} Active parameters per token: 13B of 47B.</p>`) : card('Dense', '<p class="msub">All 13B parameters run for every token. Simpler, no routing, more compute per token than a same-quality MoE.</p>');
    const tok = chart([{ name: 'tokens', kind: 'bars', color: C.cy, data: [[0, 900, 0, C.vi], [1, Math.max(0, e.prompt - 900), 0, C.cy], [2, L.maxOut * .55, 0, C.gr]] }], { y0: 0, h: 120, xl: false, fmt: v => num(v) });
    return `<div class="mkg">${kpi('Cost / 1k requests', money(e.cost), { bad: e.cost > M.budget.llmPer1k, sub: 'budget ' + money(M.budget.llmPer1k) })}${kpi('Tokens / request', num(e.tokReq), { warn: e.tokReq > 5000 })}${kpi('Time to first token', e.ttft.toFixed(2) + ' s', { bad: e.ttft > 1.5 })}${kpi('Time per output token', e.tpot.toFixed(0) + ' ms')}${kpi('Throughput / replica', e.rps.toFixed(1) + ' req/s')}${kpi('Eval quality', fx(e.quality, 3), { bad: e.quality < .85, warn: e.quality < .87, sub: 'analyst-rated explanations' })}</div>
      ${card('risk-copilot · explains declines to fraud analysts', ctl + memBar, { sub: `Served on ${e.replicas} replicas × ${M.fleet.pools['serve-h100'].gpn}× ${esc(e.gpu)} (tensor parallel), from Compute & fleets.`+' Every setting moves memory, latency, cost and quality.' })}
      <div class="mgrid2">${moe}${card('Token budget per request', tok + `<div class="mlegx"><span>instructions${L.cache ? ' (cached)' : ''}</span><span>history + case</span><span>output</span></div>`, { sub: 'Prompt tokens are prefill compute; prefix caching skips the fixed instructions after the first request.' })}</div>
      ${card('How these numbers are computed', llmMath(M), { sub: 'Every figure above, from the current settings and the serving pool. Per-layer precision lives in LLM weights.', right: ui('go:weights', 'Open LLM weights', { cls: 'sm' }) })}`;
  }

  function debug(M) {
    const Lv = M.live.last; if (!Lv) return '';
    const { f, sv, p } = Lv, j = c => f.cols.indexOf(c), lib = MLSim.lib, cp = M.canary ? MLSim.M.reg.find(r => r.v === M.canary.v).model.score(sv) : null;
    const slices = [['All traffic', () => true], ['Under $10', x => x[j('amount')] < 10], ['$10 – $100', x => x[j('amount')] >= 10 && x[j('amount')] <= 100], ['Over $100', x => x[j('amount')] > 100], ['High-risk merchants', x => x[j('mcc_risk')] >= .55], ['Card not present', x => !x[j('card_present')]], ['Night (00–06)', x => x[j('hour')] < 6], ['Card-testing pattern', x => x[j('amount')] < 15 && x[j('velocity_1h')] >= 4]];
    const rows = slices.map(([n, fn]) => { const ix = f.X.map((x, i) => fn(x) ? i : -1).filter(i => i >= 0), y = ix.map(i => f.y[i]), pos = y.reduce((a, b) => a + b, 0), a = pos && pos < y.length ? lib.auc(y, ix.map(i => p[i])) : null, ac = cp && a != null ? lib.auc(y, ix.map(i => cp[i])) : null;
      return `<tr><td>${n}</td><td>${num(ix.length)}</td><td>${pct(pos / (ix.length || 1))}</td><td class="${a != null && a < .85 ? 'tr' : ''}">${a == null ? '—' : fx(a)}</td>${cp ? `<td class="${ac != null && a != null && ac < a - .02 ? 'tr' : ac > a + .02 ? 'tg' : ''}">${ac == null ? '—' : fx(ac)}</td>` : ''}</tr>`; });
    const thr = view.thr ?? M.thr, cm = lib.confusion(f.y, p, thr), cal = lib.calib(f.y, p);
    const calc = chart([{ name: 'ideal', data: [[0, 0], [.6, .6]], color: C.mu, dash: true, w: 1 }, { name: 'model', data: cal.pts.map(q => [q.pred, q.obs]), color: C.cy }, { name: 'bins', kind: 'dots', color: C.cy, data: cal.pts.map(q => [q.pred, q.obs, 3]) }], { x0: 0, x1: .6, y0: 0, y1: .6, legend: false, xt: ['predicted 0', '0.6'], h: 170, label: 'Reliability diagram' });
    const imp = view.imp && view.imp.v === M.prod ? chart([{ name: 'AUC drop', kind: 'bars', color: C.vi, data: view.imp.d.map((d, i) => [i, d.drop, 0, C.vi]) }], { y0: 0, xl: false, h: 130, fmt: v => v.toFixed(3) }) + `<div class="mlegx">${view.imp.d.map(d => `<span>${esc(d.feature)}</span>`).join('')}</div>` : `<p class="msub">Shuffles one feature at a time on the live sample and measures how much AUC falls.</p>${btn('ui:imp', 'Compute permutation importance')}`;
    const wi = view.wi || { amount: 4.5, velocity_1h: 7, mcc_risk: .3, geo_km: 12, device_age_d: 3, hour: 3, card_present: 0 };
    const wf = lib.frame(lib.COLS, [lib.COLS.map(c => +wi[c])], [0]), ws = M.reg.find(r => r.v === M.prod).model.score(served(wf))[0], wc = M.canary ? M.reg.find(r => r.v === M.canary.v).model.score(served(wf))[0] : null;
    const wform = `<form class="mwi" data-form="whatif">${lib.COLS.map(c => `<label><span>${c}</span><input name="${c}" type="number" step="any" value="${esc(wi[c])}"></label>`).join('')}</form><div class="mwis"><div><span>${M.prod} score</span><b class="${ws >= M.thr ? 'tr' : 'tg'}">${fx(ws)}</b><small>${ws >= M.thr ? 'DECLINE' : 'approve'} (threshold ${fx(M.thr)})</small></div>${wc != null ? `<div><span>canary ${M.canary.v}</span><b>${fx(wc)}</b></div>` : ''}</div>`;
    return `<div class="mgrid2">${card('Performance by slice (live)', tbl(['Slice', 'Rows', 'Fraud rate', 'AUC ' + M.prod, ...(cp ? ['AUC ' + M.canary.v] : [])], rows), { sub: 'A model that is fine overall can fail a slice. Canary columns show where a candidate wins or loses.' })}
      ${card('Threshold and confusion', `<label class="mrange"><span>Decline threshold ${fx(thr)}</span><input type="range" min="0.01" max="0.6" step="0.005" value="${thr}" data-view="thr"></label><div class="mcm"><div class="tp"><b>${num(cm.tp)}</b><span>fraud caught</span></div><div class="fp"><b>${num(cm.fp)}</b><span>good declined</span></div><div class="fn"><b>${num(cm.fn)}</b><span>fraud missed</span></div><div class="tn"><b>${num(cm.tn)}</b><span>good approved</span></div></div><p class="msub">Precision ${pct(cm.precision, 0)} · recall ${pct(cm.recall, 0)} · declines ${pct((cm.tp + cm.fp) / f.n)}</p>`)}</div>
      <div class="mgrid2">${card('Calibration', calc, { sub: `Expected calibration error ${fx(cal.ece, 4)}. Points under the diagonal mean the model over-states risk.` })}${card('Feature importance · ' + M.prod, imp)}</div>
      ${card('What-if: score one transaction', wform, { sub: 'Edit any field. Scored through the live serving path, skew and all.', right: ui('trace:fraud', 'Load a live fraud case', { cls: 'sm' }) + ui('trace:good', 'Load a good one', { cls: 'sm' }) })}
      ${card('Show the math · ' + M.prod, `<div class="mtrace">${traceHtml(MLW.explain(M.reg.find(r => r.v === M.prod).model, served(wf).X[0], lib.COLS), 'tr')}</div>`, { sub: 'The same transaction, through every number the production model computes. Expand any step.' })}`;
  }
  // the serving path, for the what-if scorer
  function served(f) { const s = MLSim.M.serve; if (s.amountScale === 1) return f; return MLSim.lib.frame(f.cols, f.X.map(x => x.map((v, i) => f.cols[i] === 'amount' ? v * s.amountScale : v)), f.y); }

  // ============================================================ compute: fleet map, pools, quotas, job resources
  const ui = (name, label, o = {}) => `<button type="button" data-ui="${esc(name)}"${o.arg != null ? ` data-arg="${esc(o.arg)}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.pressed != null ? ` aria-pressed="${!!o.pressed}"` : ''}${o.title ? ` title="${esc(o.title)}"` : ''}>${label}</button>`;
  const usel = (name, val, opts, label) => `<label class="ms">${label ? `<span>${esc(label)}</span>` : ''}<select data-ui="${esc(name)}">${opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(val) ? ' selected' : ''}>${esc(t)}</option>`; }).join('')}</select></label>`;
  const nodeName = k => `tn:ta${Math.floor(k / 16) + 1}-${String(k % 16 + 1).padStart(2, '0')}`;
  // every node of every pool, with what runs on it and per-GPU state
  function fleetNodes(M) {
    const F = M.fleet, A = F.alloc || {}, TP = F.pools['train-a100'], r = M.run, e = MLSim.llmEst(), out = [], D = M.dev;
    const spotN = Math.round(TP.spot * TP.nodes);
    r.ranks.forEach((x, i) => out.push({ id: x.node, pool: 'train-a100', wl: 'risk-encoder-v4', wk: 'run', rank: i, st: x.st, spot: i < spotN, gpus: Array.from({ length: 8 }, (_, g) => ({ u: x.out ? 0 : x.util, bad: x.ecc && g === 3, mem: x.out ? 0 : x.mem, temp: x.temp, ecc: g === 3 ? x.ecc : 0 })) }));
    let k = 8; const add = (n, wl, wk, u) => { for (let i = 0; i < n; i++, k++) out.push({ id: wk === 'dev' ? `dev-you-${i}` : nodeName(k), pool: 'train-a100', wl, wk, spot: k < spotN, gpus: Array.from({ length: 8 }, (_, g) => ({ u: typeof u === 'function' ? u(g) : u, mem: u ? 52 : 0, temp: u ? 58 + (g % 3) : 31, ecc: 0 })) }); };
    add(Math.round((A.retrain || 0) / 8), 'prod-retrain', 'retrain', 95);
    add(Math.ceil((A.hpo || 0) / 8), 'HPO trials', 'hpo', g => g < ((A.hpo || 0) - 8 * Math.floor(((A.hpo || 0) - 1) / 8)) || (A.hpo || 0) % 8 === 0 ? 88 : 0);
    add(Math.round((A.devYou || 0) / 8), 'your private cluster', 'dev', D.repro && D.repro.st === 'running' ? Math.round((1 - (D.repro.prof?.data || 0)) * 96) : 6);
    add(Math.ceil((A.devOthers || 0) / 8), 'other engineers\' dev clusters', 'devo', g => g % 3 === 0 ? 0 : 40);
    while (k < TP.nodes) add(1, 'idle', 'idle', 0);
    const pend = Math.ceil((A.pending || 0) / 8); for (let i = 0; i < pend; i++) out.push({ id: `pending-${i}`, pool: 'train-a100', wl: 'prod-retrain (Pending)', wk: 'pending', ghost: true, gpus: Array.from({ length: 8 }, () => ({ u: 0 })) });
    const sp = F.pools['serve-h100'], su = Math.min(1, e.util) * 100;
    for (let i = 0; i < sp.nodes; i++) out.push({ id: `serve-${i}`, pool: 'serve-h100', wl: 'risk-copilot replica', wk: 'serve', gpus: Array.from({ length: sp.gpn }, () => ({ u: e.oom ? 0 : Math.round(su * (.9 + Math.random() * .1)), bad: e.oom, mem: Math.round(Math.min(e.mem, e.cap) / sp.gpn), temp: 55 + Math.round(su / 10), ecc: 0 })) });
    return out;
  }
  const gcol = g => g.bad ? '#ff6b7f' : g.u <= 0 ? 'rgba(160,200,230,.16)' : g.u > 97 ? '#ffc46b' : `hsl(${165 + (1 - g.u / 100) * 30},85%,${38 + g.u / 4}%)`;
  function fleetMap(M, compact) {
    const N = fleetNodes(M), pools = [['train-a100', 'Training pool'], ['serve-h100', 'LLM serving']];
    const WK = { run: 'risk-encoder-v4', retrain: 'prod-retrain', hpo: 'HPO', dev: 'you', devo: 'other dev', idle: 'idle', pending: 'pending', serve: 'copilot' };
    const tiles = (id) => N.filter(n => n.pool === id).map(n => `<button type="button" class="fn wk-${n.wk}${n.ghost ? ' ghost' : ''}${view.node === n.id && !compact ? ' sel' : ''}${n.st === 'hung' || n.gpus.some(g => g.bad) ? ' bad' : ''}" data-ui="${compact ? 'go:compute' : 'node'}" data-arg="${esc(n.id)}" title="${esc(n.id + ' · ' + n.wl + (n.spot ? ' · spot' : ''))}">${compact ? '' : `<span class="fnn">${esc(n.id.replace(/^tn:/, ''))}</span>`}<span class="fng">${n.gpus.map(g => `<i style="background:${gcol(g)}"></i>`).join('')}</span>${compact ? '' : `<span class="fnw">${WK[n.wk]}${n.spot ? ' · spot' : ''}</span>`}</button>`).join('');
    const cpu = M.fleet.pools['etl-cpu'];
    return `<div class="fmap${compact ? ' compact' : ''}">${pools.map(([id, t]) => `<div class="fpool"><div class="fph"><b>${t}</b><span>${esc(M.fleet.pools[id].gpu)} · ${M.fleet.pools[id].nodes} nodes</span></div><div class="fgrid ${id}">${tiles(id)}</div></div>`).join('')}
      ${compact ? '' : `<div class="fpool"><div class="fph"><b>ETL / Spark</b><span>${cpu.nodes} × ${cpu.cpu} vCPU · ${Math.round(cpu.spot * 100)}% spot</span></div>${bar(34, 40, C.tl)}</div>`}
      <div class="flegend"><span><i style="background:${gcol({ u: 60 })}"></i>busy</span><span><i style="background:${gcol({ u: 99 })}"></i>100% (check progress)</span><span><i style="background:${gcol({ u: 0 })}"></i>idle</span><span><i style="background:#ff6b7f"></i>fault</span><span><i class="gh"></i>pending</span></div></div>`;
  }
  function nodeInspector(M) {
    const n = fleetNodes(M).find(x => x.id === view.node); if (!n) return '<p class="msub">Select a node to see its GPUs and what runs on it.</p>';
    const gp = M.fleet.pools[n.pool], D = M.dev;
    const acts = n.wk === 'run' ? `${n.st !== 'excluded' ? btn('run:exclude:' + n.rank, 'Exclude from the job', { cls: 'sm' }) : ''}${ui('diag', 'GPU diagnostics', { arg: n.id, cls: 'sm', title: D.st === 'ready' ? 'Runs dcgmi diag from your cluster' : 'Needs your private cluster' })}` : n.wk === 'dev' ? ui('go:dev', 'Open my cluster', { cls: 'sm' }) : n.wk === 'pending' ? `<p class="msub">Waiting for 8 GPUs. See priority classes and quotas below.</p>` : '';
    return `<div class="fins"><b>${esc(n.id)}</b><span>${esc(gp.gpu)} · ${esc(n.wl)}${n.spot ? ' · spot' : ' · on-demand'}</span>${n.rank != null ? `<span>rank ${n.rank} of risk-encoder-v4 · ${stChip(n.st)}</span>` : ''}
      ${tbl(['GPU', 'Util', 'Mem', 'Temp', 'ECC'], n.gpus.map((g, i) => `<tr class="${g.bad ? 'hot' : ''}"><td>${i}</td><td>${bar(g.u, 100, gcol(g))}${g.u}%</td><td>${g.mem ?? 0} GB</td><td class="${g.temp > 84 ? 'tr' : ''}">${g.temp ?? '—'}°C</td><td class="${g.ecc ? 'tr' : ''}">${g.ecc ?? 0}</td></tr>`), { cls: 'tight' })}<div class="mrow">${acts}</div></div>`;
  }
  function compute(M) {
    const F = M.fleet, A = F.alloc || {}, P = F.pools, e = MLSim.llmEst(), cost = MLSim.fleetCost();
    const used = A.cap - A.free;
    const pools = tbl(['Pool', 'Role', 'GPU / CPU', 'Nodes', 'Autoscale', 'Spot', 'Cost / mo'], Object.entries(P).map(([id, p]) => { const g = MLSim.GPUS[p.gpu], c = p.gpu === 'none' ? p.nodes * p.cpu * .045 * 730 * (1 - .6 * p.spot) : p.nodes * p.gpn * g.price * 730 * (1 - .65 * p.spot);
      return `<tr><td><b>${id}</b></td><td>${p.role}</td><td>${p.gpu === 'none' ? p.cpu + ' vCPU' : sel('fleet:gpu:' + id, p.gpu, Object.keys(MLSim.GPUS)) + `<small>${p.gpn} per node</small>`}</td><td>${sel('fleet:nodes:' + id, p.nodes, [...new Set([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 32, 40, 60, 80, 120, p.nodes])].filter(v => id !== 'train-a100' || v >= 0).sort((a, b) => a - b).map(v => [v, v]))}</td>
        <td>${tog('fleet:auto:' + id, p.auto, p.auto ? `${p.min}–${p.max}` : 'off')}</td><td>${sel('fleet:spot:' + id, p.spot, [0, .2, .5, .7, 1].map(v => [v, Math.round(v * 100) + '%']))}</td><td>${money(c)}</td></tr>`; }));
    const seg2 = [['training', 'risk-encoder-v4', C.gr], ['retrain', 'prod-retrain', C.cy], ['hpo', 'HPO', C.vi], ['devYou', 'your cluster', C.am], ['devOthers', 'other dev clusters', '#c58cff'], ['free', 'free', 'rgba(255,255,255,.12)']];
    const allocBar = `<div class="mmem tall">${seg2.map(([k, n, c]) => `<i style="width:${(A[k] || 0) / A.cap * 100}%;background:${c}" title="${n}: ${A[k] || 0} GPUs"></i>`).join('')}</div><div class="mmeml">${seg2.map(([k, n, c]) => `<span><b style="color:${c}">■</b> ${n} ${A[k] || 0}</span>`).join('')}${A.pending ? `<span class="tr">pending: prod-retrain ${A.pending} GPUs (waited ${F.retrain.waited} min)</span>` : ''}</div>`;
    const prio = tbl(['PriorityClass', 'Priority', 'Can preempt lower', 'GPU quota', 'Holding now'], Object.entries(F.prio).map(([k, p]) => `<tr><td><b>${k}</b></td><td>${sel('fleet:prio:' + k, p.pri, [100, 300, 500, 800, 1000].map(v => [v, v]))}</td><td>${tog('fleet:preempt:' + k, p.preempt, p.preempt ? 'yes' : 'no')}</td><td>${F.quota[k] != null ? sel('fleet:quota:' + k, F.quota[k], [8, 16, 32, 48, 64, 96, 128].map(v => [v, v + ' GPUs'])) : '—'}</td><td>${{ 'prod-retrain': A.retrain, training: A.training, dev: (A.devYou || 0) + (A.devOthers || 0), hpo: A.hpo }[k] || 0} GPUs</td></tr>`));
    const j = F.job, r = M.run;
    const job = `<div class="mctl">${sel('fleet:job:cpu', j.cpu, [4, 8, 12, 16].map(v => [v, v + ' vCPU']), 'CPU per GPU')}${sel('fleet:job:mem', j.mem, [512, 1024, 1400, 1800].map(v => [v, v + ' GiB']), 'Memory per node')}${sel('fleet:job:shm', j.shm, [8, 16, 32, 64].map(v => [v, v + ' GiB']), '/dev/shm')}${sel('run:ckpt', r.ckptEvery, [[500, '500 steps'], [1000, '1,000 steps'], [2000, '2,000 steps'], [5000, '5,000 steps']], 'Checkpoint every')}${tog('fleet:autoresume', j.autoResume, 'Auto-resume after failure')}</div>
      <pre class="mspec">resources:\n  requests: { nvidia.com/gpu: 8, cpu: ${j.cpu * 8}, memory: ${j.mem}Gi }\n  limits:   { nvidia.com/gpu: 8, memory: ${j.mem}Gi }\nvolumes: [{ name: dshm, emptyDir: { medium: Memory, sizeLimit: ${j.shm}Gi } }]\npriorityClassName: training   # ${F.prio.training.pri}\nreplicas: 8 nodes × 8 GPUs, NCCL over InfiniBand${j.shm < r.loader.workers * 1.8 ? `\n# ⚠ ${r.loader.workers} loader workers need ~${Math.ceil(r.loader.workers * 1.8)}Gi of /dev/shm` : ''}</pre>`;
    return `<div class="mkg">${kpi('Training pool', `${used} / ${A.cap} GPUs`, { bad: A.pending > 0, sub: A.pending ? `${A.pending} GPUs pending` : `${A.free} free` })}${kpi('Fleet cost', money(cost) + '/mo', { sub: 'all pools + your cluster' })}${kpi('LLM replicas', `${e.replicas} × ${P['serve-h100'].gpn} ${P['serve-h100'].gpu.split(' ')[0]}`, { bad: e.util > 1 || e.oom, warn: e.util > .9, sub: `${pct(Math.min(9.99, e.util), 0)} utilised · ${M.fleet.demand.toFixed(1)} req/s demand` })}${kpi('Training spot share', pct(P['train-a100'].spot, 0), { warn: P['train-a100'].spot > .2, sub: M.run.lost ? `${num(M.run.lost)} steps lost to reclaims` : 'no reclaims' })}</div>
      ${card('Fleet map', `<div class="fwrap">${fleetMap(M)}${nodeInspector(M)}</div>`, { sub: 'Every node and GPU the ML org runs on. Colour is GPU utilisation; click a node to inspect it.', cls: 'wide' })}
      ${card('Node pools', pools, { sub: 'Change GPU type, size, autoscaling and spot share. Serving autoscales replicas to keep utilisation near 70%.' })}
      <div class="mgrid2">${card('Training pool allocation', allocBar, { sub: 'Who holds the pool\'s GPUs right now. New work waits (Pending) unless it fits or can preempt lower priorities.' })}${card('Priority classes and quotas', prio)}</div>
      ${card('Training job resources · risk-encoder-v4', job, { sub: 'What the job asks the scheduler for. Too little /dev/shm kills data-loader workers; spot needs frequent checkpoints.' })}`;
  }

  // ============================================================ my private cluster
  function devTab(M) {
    const D = M.dev, rate = MLSim.devRate();
    if (D.st === 'none') {
      const f = view.devf || { gpu: 'A100 80GB', nodes: 1, spot: true, idle: 60 };
      return `${card('Your private cluster', `<p>A sandbox of your own on the training pool for debugging: reproduce a production job from its last checkpoint, profile it, test NCCL, attach the notebook, try a fix before you touch prod.</p>
        <div class="mctl">${usel('devf:gpu', f.gpu, ['A100 80GB', 'H100 80GB', 'L4 24GB'], 'GPU')}${usel('devf:nodes', f.nodes, [[1, '1 node · 8 GPUs'], [2, '2 nodes · 16 GPUs']], 'Size')}${usel('devf:spot', String(f.spot), [['true', 'Spot (−65%)'], ['false', 'On-demand']], 'Capacity')}${usel('devf:idle', f.idle, [[30, '30 min'], [60, '1 hour'], [240, '4 hours'], [0, 'never']], 'Stop when idle')}</div>
        <p class="msub">≈ ${money(f.nodes * 8 * (MLSim.GPUS[f.gpu] || {}).price * (f.spot === true || f.spot === 'true' ? .35 : 1))}/hour while running · counts against the dev quota (${M.fleet.quota.dev} GPUs, ${M.fleet.alloc.devOthers || 0} in use by others)</p>
        <ul class="mul"><li>Own namespace <code>dev-you</code>, its own service account, no production credentials</li><li>Read-only, tokenized 1% samples of the lake, and read-only mirrors of complete checkpoints</li><li>Egress to the internet blocked; images from the internal registry only</li><li>Deleted after 7 days without use</li></ul>
        <div class="mrow">${ui('dev:create', 'Create my cluster', { cls: 'hot' })}</div>`, { cls: 'wide' })}`;
    }
    const R = D.repro, busy = R && R.st === 'running';
    const head = `<div class="mrh"><div><h2>dev-you</h2><p>${D.nodes}× node · ${D.nodes * 8}× ${esc(D.gpu)} · ${D.spot ? 'spot' : 'on-demand'} · ${esc(D.image)}</p></div><div class="mrs">${stChip(D.st === 'ready' ? (busy ? 'running' : 'ok') : D.st)}<b>${money(rate)}</b><span>/hour · ${money(D.spent)} so far${D.idle && D.st === 'ready' ? ` · idle stop in ${Math.max(0, D.idle - D.idleT)} min` : ''}</span></div></div>
      <div class="mrow">${D.st === 'stopped' ? btn('dev:start', 'Start') : btn('dev:stop', 'Stop', { dis: D.st !== 'ready' })}${tog('dev:attach', D.attached, 'Notebook runs here')}${btn('dev:delete', 'Delete cluster', { cls: 'danger' })}</div>`;
    const gp = Array.from({ length: D.nodes * 8 }, (_, i) => ({ u: D.st !== 'ready' ? 0 : busy ? Math.round((1 - (R.prof?.data || 0)) * 96) : 4 }));
    const gpus = `<div class="fgrid devg">${Array.from({ length: D.nodes }, (_, k) => `<div class="fn wk-dev"><span class="fnn">dev-you-${k}</span><span class="fng">${gp.slice(k * 8, k * 8 + 8).map(g => `<i style="background:${gcol(g)}"></i>`).join('')}</span><span class="fnw">${D.st}</span></div>`).join('')}</div>`;
    const con = `<pre class="mcon" id="mcon">${esc(D.out.slice(-160).join('\n'))}</pre><form class="mconf" data-form="devcmd"><span>dev-you $</span><input name="cmd" autocomplete="off" spellcheck="false" placeholder="help · nvidia-smi · repro risk-encoder-v4 --lr 3e-4 · profile · py-spy dump · nccl-tests · dcgmi diag -r 2 --host tn:ta1-06"><button type="submit">Run</button></form>
      <div class="mrow chips">${['nvidia-smi', 'repro risk-encoder-v4', 'repro risk-encoder-v4 --lr 3e-4 --prec bf16 --clip 1', 'profile', 'py-spy dump', 'nccl-tests', 'dcgmi diag -r 2 --host tn:ta1-06', 'kubectl get pods', 'df -h /dev/shm'].map(c => ui('dev:quick', esc(c), { arg: c, cls: 'sm' })).join('')}</div>`;
    const rp = R ? card(`Reproduction · risk-encoder-v4 from step ${num(R.base)}`, `<p class="msub">${stChip(R.nan ? 'nan' : R.st)} lr ${R.lr} · ${R.prec} · clip ${R.clip ? '1.0' : 'off'} · warmup ${R.warmup} · ${R.workers} loader workers · step ${num(R.step)} / 1,200</p>
      <div class="mgrid2">${chart([{ name: 'loss', data: R.loss.map(([s, l]) => [s, Math.min(l, 12)]), color: C.cy }], { h: 120, label: 'Repro loss' })}${chart([{ name: 'grad norm', data: R.gn.map(([s, g]) => [s, isFinite(g) ? g : 1e5]), color: C.am }], { h: 120, ylog: true, ref: 1, fmt: v => v >= 100 ? sci(v) : (+v.toFixed(2)) })}</div>
      ${R.prof ? `<div class="mprof">${[['data loading', R.prof.data, C.rd], ['forward', R.prof.fwd, C.cy], ['backward', R.prof.bwd, C.vi], ['all-reduce', R.prof.comm, C.gr], ['optimizer', R.prof.opt, C.am]].map(([n, v, c]) => `<i style="width:${v * 100}%;background:${c}" title="${n} ${pct(v)}"></i>`).join('')}</div><div class="mmeml">${[['data loading', R.prof.data, C.rd], ['forward', R.prof.fwd, C.cy], ['backward', R.prof.bwd, C.vi], ['all-reduce', R.prof.comm, C.gr], ['optimizer', R.prof.opt, C.am]].map(([n, v, c]) => `<span><b style="color:${c}">■</b> ${n} ${pct(v, 0)}</span>`).join('')}</div>` : ''}
      <div class="mrow">${btn('dev:apply', 'Apply these settings to production', { cls: 'hot', title: 'Hot-reloads lr, precision, clipping, warmup and loader workers on the production run' })}${ui('dev:quick', 'Stop repro', { arg: 'repro stop', cls: 'sm' })}</div>`) : '';
    return `${head}<div class="mgrid2">${card('GPUs', gpus)}${card('Isolation', '<ul class="mul"><li>namespace <code>dev-you</code>, no production credentials</li><li>read-only 1% tokenized samples and checkpoint mirrors</li><li>internet egress blocked</li></ul>')}</div>${card('Console', con, { cls: 'wide' })}${rp}`;
  }

  // ============================================================ LLM weights and the quantisation agent
  const PC = { bf16: '#9b8cff', fp8: '#6cf0ff', int8: '#7ee0a1', int4: '#ffc46b' };
  function weightsTab(M) {
    const W = MLW.layers(), A = MLW.ARCH[W.arch], e = MLSim.llmEst(), g = MLW.agent(), mix = W.layers.reduce((a, l) => (a[l.prec] = (a[l.prec] || 0) + 1, a), {});
    const bf = e.P.tot * 2;
    const prop = g.prop && !g.prop.done ? `<div class="qprop"><b>Proposal</b><span>${esc(g.prop.why)}</span><div class="mrow">${ui('qa:approve', 'Approve', { cls: 'hot' })}${ui('qa:reject', 'Reject')}</div></div>` : '';
    const agent = `<div class="mctl"><div class="mseg" role="group" aria-label="Agent mode"><span>Agent</span>${['off', 'advise', 'auto'].map(m => ui('qa:mode', m, { arg: m, pressed: g.mode === m })).join('')}</div>${usel('qa:target', g.target, [30, 40, 50, 60, 70, 80].map(v => [v, v + ' GB']), 'Target weights')}${usel('qa:floor', g.floor, [.86, .865, .87, .875, .88, .885].map(v => [v, v.toFixed(3)]), 'Quality floor')}${ui('qa:step', 'Step once', { cls: 'sm' })}${ui('qa:reset', 'Reset to bf16', { cls: 'sm danger' })}</div>
      <p class="msub">Loop: <b>observe</b> memory and quality → <b>decide</b> the layer whose next precision step costs the least quality per GB saved (from measured SNR × layer sensitivity) → <b>act</b>: quantise and calibrate on 512 analyst cases → <b>verify</b> on the eval set; below the floor it reverts and pins the layer. ${g.done ? '<b class="tg">Done.</b>' : g.mode === 'auto' ? 'Running: one layer per minute.' : ''}</p>${prop}
      <ol class="qhist">${g.hist.slice(0, 14).map(h => `<li class="q-${h.act}"><time>${h.t}</time>${esc(h.msg)}</li>`).join('') || '<li class="q-none">No steps yet.</li>'}</ol>`;
    const strip = `<div class="lstrip">${W.layers.map(l => { const s = MLW.snr(l.i, l.prec === 'bf16' ? 'int4' : l.prec, W.method, W.group); return `<button type="button" data-ui="layer" data-arg="${l.i}" class="${view.layer === l.i ? 'sel' : ''}${l.skip ? ' skip' : ''}${l.pinned ? ' pin' : ''}" title="layer ${l.i}: ${l.prec}, sensitivity ${l.sens}${l.outlier ? ', outlier channels' : ''}${l.pinned ? ', pinned (refused ' + l.pinned + ')' : ''}" style="--c:${PC[l.prec]}"><i style="height:${Math.min(100, l.sens * 22)}%"></i><span>${l.i}</span></button>`; }).join('')}</div><div class="flegend">${Object.entries(PC).map(([k, c]) => `<span><i style="background:${c}"></i>${k} ${mix[k] || 0}</span>`).join('')}<span>bar height = sensitivity</span></div>`;
    const method = `<div class="mctl"><div class="mseg" role="group" aria-label="Method"><span>Method</span>${['RTN', 'GPTQ', 'AWQ'].map(m => ui('qm', m, { arg: m, pressed: W.method === m })).join('')}</div>${usel('qg', W.group, [[32, '32'], [64, '64'], [128, '128'], [0, 'per-channel']], 'Group size')}<div class="mseg" role="group" aria-label="All layers"><span>All layers</span>${['bf16', 'fp8', 'int8', 'int4'].map(p => ui('qall', p, { arg: p })).join('')}</div>${ui('lora', 'LoRA adapter: fraud-explanations-r16', { pressed: W.lora, cls: 'mtogl' })}</div>`;
    const L = view.layer != null ? W.layers[view.layer] : null;
    let detail = '<p class="msub">Pick a layer above to see its tensors, the weight distribution and the measured quantisation error.</p>';
    if (L) {
      const mods = MLW.modules(W.arch), w = MLW.sample(W.arch, L.i, 4096), q = MLW.quant(w, L.prec, W.method, W.group), lim = .08, bins = 40, h = Array(bins).fill(0), hq = Array(bins).fill(0);
      for (let k = 0; k < w.length; k++) { const b = v => Math.max(0, Math.min(bins - 1, Math.floor((v + lim) / (2 * lim) * bins))); h[b(w[k])]++; hq[b(q[k])]++; }
      let mx = 0; for (let k = 0; k < w.length; k++) mx = Math.max(mx, Math.abs(w[k]));
      const err = tbl(['', 'RTN', 'GPTQ', 'AWQ'], ['fp8', 'int8', 'int4'].map(p => `<tr><td>${p}</td>${['RTN', 'GPTQ', 'AWQ'].map(m => { const s = MLW.snr(L.i, p, m, W.group); return `<td class="${s < 15 ? 'tr' : s < 20 ? 'ta' : ''}">${s.toFixed(1)} dB<small>−${(L.sens * .035 * 10 ** (-s / 10) * 1000).toFixed(2)}e-3 quality</small></td>`; }).join('')}</tr>`), { cls: 'tight' });
      detail = `<div class="mrh"><div><h2>Layer ${L.i}</h2><p>sensitivity ${L.sens}${L.outlier ? ' · <span class="ta">activation-outlier channels</span>' : ''} · ${(MLW.layerParams(W.arch) / 1e9).toFixed(2)}B params · ${(MLW.layerParams(W.arch) * MLW.BYTES[L.prec] / 1e9).toFixed(2)} GB at ${L.prec}</p></div></div>
        <div class="mctl"><div class="mseg" role="group" aria-label="Precision"><span>Precision</span>${['bf16', 'fp8', 'int8', 'int4'].map(p => ui('lprec', p, { arg: L.i + ':' + p, pressed: L.prec === p })).join('')}</div>${usel('lscale:' + L.i, L.scale, [0, .5, .8, .9, 1, 1.1, 1.25, 1.5].map(v => [v, '× ' + v]), 'Scale residual output')}${ui('lskip', L.skip ? 'Layer skipped' : 'Skip layer', { arg: L.i, pressed: L.skip })}</div>
        <div class="mgrid2">${card('Weight distribution (4,096 sampled weights)', chart([{ name: 'bf16', kind: 'bars', data: h.map((c, k) => [k, c, 0, 'rgba(155,140,255,.55)']), color: C.vi }, { name: L.prec, data: hq.map((c, k) => [k, c]), color: PC[L.prec] }], { h: 150, xl: false, y0: 0, legend: true }) + `<p class="msub">max |w| ${mx.toFixed(3)} · ${L.prec === 'bf16' ? 'not quantised' : `SNR ${MLW.snr(L.i, L.prec, W.method, W.group).toFixed(1)} dB with ${W.method}, group ${W.group || 'per-channel'}`}</p>`)}
        ${card('Measured error by method', err, { sub: 'Each cell quantises the same sample and measures signal-to-noise. Outlier layers punish RTN at int4; AWQ protects the salient weights.' })}</div>
        ${card('Tensors', tbl(['Module', 'Shape', 'Params', `Size at ${L.prec}`, ''], mods.map(m => `<tr class="${m.expert != null && L.off[m.expert] ? 'off' : ''}"><td><code>${m.id}</code></td><td>${m.shape.join(' × ')}</td><td>${(m.params / 1e6).toFixed(1)}M</td><td>${(m.params * MLW.BYTES[L.prec] / 1e6).toFixed(0)} MB</td><td>${m.expert != null ? ui('lexp', L.off[m.expert] ? 'Ablated' : 'Ablate', { arg: L.i + ':' + m.expert, pressed: L.off[m.expert], cls: 'sm' }) : ''}</td></tr>`), { cls: 'tight' }), { sub: A.experts ? 'Ablating an expert removes its weights; the router sends its tokens to the others.' : '' })}`;
    }
    return `<div class="mkg">${kpi('Checkpoint weights', e.weights.toFixed(1) + ' GB', { sub: `bf16 would be ${bf.toFixed(0)} GB` })}${kpi('Fits on 2 GPUs', e.oom ? 'no' : 'yes', { bad: e.oom, sub: `${e.mem.toFixed(0)} / ${e.cap} GB with KV cache` })}${kpi('Eval quality', fx(e.quality), { bad: e.quality < .85, warn: e.quality < g.floor })}${kpi('Time per output token', e.tpot.toFixed(0) + ' ms')}${kpi('Precision mix', Object.entries(mix).map(([k, v]) => `${v}×${k}`).join(' '), { sub: W.lora ? '+ LoRA adapter' : 'no adapter' })}</div>
      ${card('Self-quantisation agent', agent, { cls: 'wide' })}
      ${card(`Layers · risk-copilot (${W.arch === 'moe' ? 'MoE 8×7B, 32 layers' : 'dense 13B, 40 layers'})`, method + strip)}
      ${card(L ? '' : 'Layer detail', detail)}`;
  }

  // ============================================================ show the math
  const f4 = v => v == null || !isFinite(v) ? String(v) : Math.abs(v) >= 1000 ? num(v) : (+v).toFixed(4);
  const sigm = z => 1 / (1 + Math.exp(-z));
  function traceHtml(t, key, depth = 0) {
    const open = k => view.open && view.open[k];
    const det = (k, sum, body) => `<div class="tdet${open(k) ? ' open' : ''}"><button type="button" class="tsum" data-ui="tog" data-arg="${esc(k)}" aria-expanded="${!!open(k)}">${sum}</button>${open(k) ? `<div class="tbody">${body}</div>` : ''}</div>`;
    const sc = t.feats[0] && t.feats[0].mu != null;
    const feats = sc ? tbl(['Feature', 'Raw', 'Engineered', 'μ (train)', 'σ (train)', 'z = (x − μ) / σ'], t.feats.map(f => `<tr><td>${esc(f.name)}</td><td>${f4(f.raw)}</td><td>${f4(f.eng)}</td><td>${f4(f.mu)}</td><td>${f4(f.sd)}</td><td><b>${f4(f.z)}</b></td></tr>`), { cls: 'tight' })
      : tbl(['Feature', 'Raw', 'Engineered'], t.feats.map(f => `<tr><td>${esc(f.name)}</td><td>${f4(f.raw)}</td><td>${f4(f.eng)}</td></tr>`), { cls: 'tight' }) + '<p class="msub">Each member standardises with its own training statistics: open a member to see its z-scores.</p>';
    let body = '';
    if (t.kind === 'logreg') body = tbl(['Term', 'Weight w', '× z', '= contribution'], [`<tr><td>bias b</td><td>${f4(t.b)}</td><td></td><td>${f4(t.b)}</td></tr>`, ...t.terms.map(x => `<tr><td>${esc(x.name)}</td><td>${f4(x.w)}</td><td>${f4(x.z)}</td><td class="${x.c > 0 ? 'ta' : 'tg'}">${f4(x.c)}</td></tr>`)], { cls: 'tight' }) + `<p class="tmath">logit = b + Σ w·z = <b>${f4(t.logit)}</b> → p = 1 / (1 + e<sup>−${f4(t.logit)}</sup>) = <b>${f4(sigm(t.logit))}</b></p>`;
    else if (t.kind === 'mlp') body = tbl(['Hidden unit', 'pre = b₁ + Σ W₁·z', 'tanh(pre)', 'W₂', '= contribution', 'largest input'], t.hidden.map(h => `<tr><td>h${h.k}</td><td>${f4(h.pre)}</td><td>${f4(h.act)}</td><td>${f4(h.w2)}</td><td class="${h.c > 0 ? 'ta' : 'tg'}">${f4(h.c)}</td><td><small>${esc(MLW.FEATS[h.top.j])} ${f4(h.top.c)}</small></td></tr>`), { cls: 'tight' }) + `<p class="tmath">logit = b₂ (${f4(t.b2)}) + Σ tanh·W₂ = <b>${f4(t.logit)}</b> → p = <b>${f4(sigm(t.logit))}</b></p>`;
    else if (t.kind === 'boost') body = tbl(['Stump', 'Split (on z)', 'z', 'Branch', 'Leaf', '× η = contribution'], t.stumps.map(s => `<tr><td>${s.k}</td><td>${esc(s.feat)} ≤ ${f4(s.thr)}</td><td>${f4(s.z)}</td><td>${s.left ? 'left' : 'right'}</td><td>${f4(s.v)}</td><td class="${s.c > 0 ? 'ta' : 'tg'}">${f4(s.c)}</td></tr>`), { cls: 'tight' }) + `<p class="tmath">logit = base log-odds (${f4(t.base)}) + Σ η·leaf over ${t.stumps.length} stumps, η = ${t.eta} → <b>${f4(t.logit)}</b> → p = <b>${f4(sigm(t.logit))}</b></p>`;
    else if (t.kind === 'ensemble') body = tbl(['Member', 'p', 'log-odds = ln(p / (1 − p))', 'weight', '= weighted'], t.members.map(m => `<tr class="${m.masked ? 'hot' : ''}"><td>${esc(m.id)}${m.masked ? '<small class="tr">reads a reused feature id</small>' : ''}</td><td>${f4(m.p)}</td><td>${f4(m.lo)}</td><td>${f4(m.w)}</td><td>${f4(m.w * m.lo)}</td></tr>`), { cls: 'tight' }) + `<p class="tmath">logit = Σ w·log-odds / Σ w (${f4(t.tot)}) = <b>${f4(t.logit)}</b> → p = <b>${f4(sigm(t.logit))}</b></p>` + t.members.map(m => det(key + '/' + m.id, `Inside ${esc(m.id)} (${m.kind}) →`, traceHtml(m.sub, key + '/' + m.id, depth + 1))).join('');
    return det(key + '/feat', sc ? 'Features: raw → engineered → standardised' : 'Features: raw → engineered', feats) + body;
  }
  function llmMath(M) {
    const L = M.llm, e = MLSim.llmEst(), kvb = { bf16: 2, fp8: 1, int8: 1 }[L.kv], sp = M.fleet.pools['serve-h100'], G = MLSim.GPUS[sp.gpu], qb = { bf16: 2, int8: 1, int4: .5 }[L.quant] || 2;
    const kvTok = 32 * 2 * 8 * 128 * kvb, W = MLW.custom();
    return `<pre class="mspec math">weights   = ${W ? 'per-layer mixed precision (LLM weights tab)' : `${e.P.tot}e9 params × ${qb} bytes`}${L.sparse ? ' × 0.62 (2:4 sparsity)' : ''} = ${e.weights.toFixed(1)} GB
KV/token  = 32 layers × 2 (K,V) × 8 kv-heads × 128 dim × ${kvb} B = ${num(kvTok)} B (${(kvTok / 1024).toFixed(0)} KiB)
tokens    = min(ctx ${num(L.ctx)}, prompt ${num(e.prompt)} + max_out ${L.maxOut}) = ${num(e.used)}
KV cache  = batch ${L.batch} × ${num(e.used)} × ${num(kvTok)} B = ${e.kv.toFixed(1)} GB
memory    = ${e.weights.toFixed(1)} + ${e.kv.toFixed(1)} + 6.0 activations = ${e.mem.toFixed(1)} GB  vs  ${sp.gpn} × ${G.mem} GB = ${e.cap} GB ${e.oom ? '→ OOM' : '→ fits'}
TTFT      = prompt ${num(e.prompt)} × (1 − ${L.cache ? '0.80 cached' : '0'}) / (${num(e.P.pre)} tok/s × quant × ${G.speed} ${sp.gpu.split(' ')[0]}) + 0.08 s${e.util > .95 ? ` + queue ${((e.util - .95) * 6).toFixed(2)} s` : ''} = ${e.ttft.toFixed(3)} s
TPOT      = ${e.P.tpot} ms / ${G.speed} / quant${L.sparse ? ' / 1.3' : ''}${L.spec ? ' / 1.8 (speculative)' : ''} × (1 + ${L.batch}/64)${L.arch === 'moe' && L.collapse ? ` × (1 + ${L.collapse.toFixed(2)} × 1.6 collapse)` : ''} = ${e.tpot.toFixed(1)} ms
request   = TTFT + 0.55 × ${L.maxOut} out × TPOT = ${(e.ttft + .55 * L.maxOut * e.tpot / 1000).toFixed(2)} s → ${e.rps.toFixed(2)} req/s per replica (batch ${L.batch})
cost/1k   = 1000 × ${sp.gpn} GPUs × $${G.price}/GPU-h / 3600 / ${e.rps.toFixed(2)} = $${e.cost.toFixed(3)}
replicas  = ${e.replicas} → utilisation ${M.fleet.demand.toFixed(1)} / (${e.rps.toFixed(2)} × ${e.replicas}) = ${pct(e.util, 0)}</pre>`;
  }
  function modelWeights(M) {
    const v = view.wv || M.prod, ent = M.reg.find(r => r.v === v) || M.reg.find(r => r.v === M.prod), m = ent.model, n = MLW.countParams(m);
    const pick = `<div class="mctl">${usel('wv', ent.v, M.reg.map(r => [r.v, `${r.v} · ${r.kind}${r.v === M.prod ? ' (prod)' : ''}`]), 'Version')}<span class="msub">${num(n)} parameters · ${num(n * 4)} bytes fp32 · ${num(n)} bytes int8</span></div>`;
    let body = '';
    if (m.kind === 'logreg') { const ed = view.wedit && view.wedit.v === ent.v ? view.wedit : { v: ent.v, w: m.w.slice(0, 7), b: m.b };
      body = `<div class="wedit">${ed.w.map((w, j) => `<label><span>${esc(MLW.FEATS[j])}</span><input type="number" step="0.05" data-wedit="${j}" value="${(+w).toFixed(3)}"></label>`).join('')}<label><span>bias</span><input type="number" step="0.1" data-wedit="b" value="${(+ed.b).toFixed(3)}"></label></div><div class="mrow">${ui('w:eval', 'Evaluate the edit on live traffic', { cls: 'hot' })}${ui('w:reset', 'Reset')}</div>`; }
    else if (m.kind === 'mlp') { const mx = Math.max(...m.W1.flat().map(Math.abs));
      body = `<p class="msub">W₁: ${m.W1.length} hidden units × 7 inputs (colour = sign and size), W₂ on the right</p><div class="wheat">${m.W1.map((row, k) => `<div>${row.map(w => `<i title="${w.toFixed(4)}" style="background:${w > 0 ? `rgba(255,196,107,${Math.abs(w) / mx})` : `rgba(108,240,255,${Math.abs(w) / mx})`}"></i>`).join('')}<b title="W₂ ${m.W2[k].toFixed(4)}" style="background:${m.W2[k] > 0 ? '#ffc46b' : '#6cf0ff'};opacity:${Math.min(1, Math.abs(m.W2[k]) / 1.5)}"></b></div>`).join('')}</div><div class="mlegx">${MLW.FEATS.map(f => `<span>${esc(f)}</span>`).join('')}<span>W₂</span></div>`; }
    else if (m.kind === 'boost') body = tbl(['#', 'Split', 'Left leaf', 'Right leaf', 'Gain'], m.stumps.slice(0, 12).map((s, k) => `<tr><td>${k}</td><td>${esc(MLW.FEATS[s.j])} ≤ ${s.s.toFixed(3)}</td><td>${s.l.toFixed(4)}</td><td>${s.r.toFixed(4)}</td><td>${s.gain.toFixed(1)}</td></tr>`), { cls: 'tight' }) + `<p class="msub">first 12 of ${m.stumps.length} stumps</p>`;
    else if (m.kind === 'ensemble') body = tbl(['Member', 'Kind', 'Parameters', 'Weight'], m.members.map(x => `<tr><td>${esc(x.id)}</td><td>${x.kind}</td><td>${num(MLW.countParams(x.model))}</td><td>${x.w}</td></tr>`), { cls: 'tight' }) + '<p class="msub">Pick a member\'s own version, or quantise the whole ensemble below.</p>';
    const res = view.wres && view.wres.v === ent.v ? view.wres : null, base = MLW.evalLive(m);
    const resH = res ? `<div class="mcmp"><div><span>${ent.v} as is</span><b>${fx(base.auc)}</b><small>catch ${pct(base.catch, 0)} · declines ${pct(base.decl)}</small></div><div><span>${esc(res.label)}</span><b class="${res.ev.auc < base.auc - .005 ? 'tr' : 'tg'}">${fx(res.ev.auc)}</b><small>catch ${pct(res.ev.catch, 0)} · declines ${pct(res.ev.decl)}</small></div></div><div class="mrow">${ui('w:register', `Register as a new version`, { cls: 'hot' })}</div>` : '';
    return card('Model weights · fraud-score', pick + body + `<div class="mrow"><span class="msub">Post-training quantisation (symmetric, per-tensor; per-row for W₁):</span>${[8, 4, 2].map(b => ui('w:quant', 'int' + b, { arg: b, cls: 'sm' })).join('')}</div>` + resH, { sub: 'The real parameters of each registered model. Edit or quantise them, evaluate on live traffic, register the result.' });
  }

  // ---------------------------------------------------------------- agents, experiments, simulate
  const kitK = () => window.MLDeck.kit;
  function agentsTab() { const A = window.MLAgents; if (!A) return '<p class="msub">Loading agents…</p>'; return `<div class="mlh"><h2>Agent loops</h2><p>Six agents watch the ML platform. <b>advise</b> proposes a change and waits for you; <b>auto</b> applies it, verifies it a few minutes later and undoes it if it did not help. The orchestrator stops agents from piling onto the same target and caps the change rate.</p></div>${A.loops.render(kitK())}`; }
  const EST = ['queued', 'training', 'offline eval', 'gates passed', 'registered', 'canary', 'verify', 'promoted'];
  function expTab(M) {
    const A = window.MLAgents; if (!A) return '<p class="msub">Loading…</p>'; const X = A.exp.state, D = A.exp.DEF;
    const o = (v, t, d) => `<option value="${v}"${String(v) === String(d) ? ' selected' : ''}>${esc(t)}</option>`;
    const form = `<form class="mxf" data-expform="1"><label><span>Name</span><input name="name" value="retrain" maxlength="40"></label>
      <label><span>Model</span><select name="kind">${o('boost', 'gradient boosting', D.kind)}${o('mlp', 'MLP', D.kind)}${o('logreg', 'logistic regression', D.kind)}</select></label>
      <label><span>Training data</span><select name="data">${o('recent', 'last 14 days', D.data)}${o('mixed', 'snapshot + last 14 days', D.data)}${o('train', 'training snapshot only', D.data)}</select></label>
      <label><span>Rows</span><select name="n">${[3000, 6000, 12000].map(n => o(n, n.toLocaleString('en-US'), D.n)).join('')}</select></label>
      <label><span>Rounds (boost)</span><select name="rounds">${[18, 36, 72].map(n => o(n, n, D.rounds)).join('')}</select></label>
      <label><span>Hidden (MLP)</span><select name="hidden">${[8, 16, 32].map(n => o(n, n, D.hidden)).join('')}</select></label>
      <label><span>Learning rate</span><select name="lr">${[.1, .3, 1].map(n => o(n, n, D.lr)).join('')}</select></label>
      <label><span>Add cb_30d</span><select name="leak">${o('off', 'no', 'off')}${o('on', 'yes (leaks the label)', 'off')}</select></label>
      <fieldset><legend>Gates</legend><label><span>Min Δ AUC vs prod</span><select name="minDelta">${[[-0.005, '−0.005'], [-0.002, '−0.002'], [0, '0'], [.005, '+0.005']].map(([v, t]) => o(v, t, D.minDelta)).join('')}</select></label>
      <label><span>Max slice regression</span><select name="maxSlice">${[.02, .04, .08].map(n => o(n, n, D.maxSlice)).join('')}</select></label><label><span>Max ECE</span><select name="maxEce">${[.02, .03, .05].map(n => o(n, n, D.maxEce)).join('')}</select></label></fieldset>
      <fieldset><legend>Deploy</legend><label><span>Canary traffic</span><select name="pct">${[5, 10, 25].map(n => o(n, n + '%', D.pct)).join('')}</select></label><label><span>Canary for</span><select name="mins">${[5, 10, 20].map(n => o(n, n + ' min', D.mins)).join('')}</select></label><label><span>Promote if live lift ≥</span><select name="minLift">${[[0, '0'], [.005, '+0.005'], [.01, '+0.01']].map(([v, t]) => o(v, t, D.minLift)).join('')}</select></label></fieldset>
      <div class="mrow"><button type="submit" class="hot" name="go" value="run">Run experiment</button><button type="submit" name="go" value="sweep" title="Three variants of the model's main setting; only the best one that passes the gates is deployed">Run a sweep (×3)</button></div></form>`;
    const pipe = e => `<ol class="mxp">${EST.map(s => { const hit = e.log.find(l => l.name === s), cur = e.stage === s, end = ['rejected', 'rolled back', 'not best', 'stopped'].includes(e.stage); return `<li class="${hit ? 'd' : ''}${cur ? ' c' : ''}${cur && e.wait ? ' w' : ''}">${s}</li>`; }).join('')}${['rejected', 'rolled back', 'not best', 'stopped'].includes(e.stage) ? `<li class="x">${e.stage}</li>` : ''}</ol>`;
    const rows = X.list.map(e => `<tr class="${X.sel === e.id ? 'sel' : ''}"><td><button type="button" class="lnk" data-exp="sel" data-arg="${e.id}">${e.id}</button></td><td>${esc(e.name)}<small> · ${esc(e.by)}</small></td><td>${pipe(e)}</td><td class="num">${e.res.auc ? fx(e.res.auc, 3) : '—'}</td><td class="num ${e.res.delta > 0 ? 'tg' : e.res.delta < 0 ? 'tr' : ''}">${e.res.delta != null ? (e.res.delta >= 0 ? '+' : '') + (e.res.delta * 1000).toFixed(1) + 'e-3' : '—'}</td><td>${e.wait === 'deploy' ? `<button type="button" class="sm hot" data-exp="deploy" data-arg="${e.id}">Approve canary</button>` : e.wait === 'promote' ? `<button type="button" class="sm hot" data-exp="promote" data-arg="${e.id}">Promote</button>` : ''}${!['promoted', 'rolled back', 'rejected', 'not best', 'stopped'].includes(e.stage) ? `<button type="button" class="sm" data-exp="stop" data-arg="${e.id}">Stop</button>` : ''}</td></tr>`);
    const e = X.list.find(x => x.id === X.sel); let det = '';
    if (e) { const r = e.res; det = card(`${e.id} · ${esc(e.name)}`, `<ol class="lptl">${e.log.map(l => `<li class="k-${l.st === 'fail' ? 'fail' : l.st === 'run' ? 'propose' : l.st === 'skip' ? 'info' : 'ok'}"><time>${l.t}</time><b>${esc(l.name)}</b><span>${esc(l.note)}</span></li>`).join('')}</ol>
      ${r.slices ? tbl(['Slice', 'Rows', 'Candidate AUC', 'Production AUC', 'Δ'], r.slices.map(s => `<tr><td>${esc(s.n)}</td><td class="num">${(s.rows || 0).toLocaleString('en-US')}</td><td class="num">${s.thin ? '<small>under 30 frauds</small>' : fx(s.a, 3)}</td><td class="num">${s.thin ? '' : fx(s.ap, 3)}</td><td class="num ${s.d < -e.cfg.maxSlice ? 'tr' : s.d > 0 ? 'tg' : ''}">${s.thin ? '' : (s.d >= 0 ? '+' : '') + (s.d * 1000).toFixed(0) + 'e-3'}</td></tr>`)) : ''}
      ${r.lift != null ? `<p class="msub">Live: candidate ${fx(r.cema, 3)} vs production ${fx(r.ema, 3)} on the same traffic.</p>` : ''}`, { sub: `${e.cfg.kind} · ${e.cfg.data} · ${e.cfg.n.toLocaleString('en-US')} rows${e.ms ? ` · trained in ${e.ms} ms` : ''}${e.v ? ` · registered as ${e.v}` : ''}` }); }
    return `<div class="mlh"><h2>Experiments</h2><p>Test, deploy and verify in one loop: train a candidate, evaluate it on fresh holdout data against production (overall, per slice, calibration, leakage), register it if it passes the gates, canary it on live traffic, then promote it or roll it back. The drift watcher opens experiments here too.</p></div>
      <div class="mctl"><div class="mseg" role="group" aria-label="Experiment loop mode"><span>Loop</span>${['advise', 'auto'].map(m => `<button type="button" data-exp="mode" data-arg="${m}" aria-pressed="${X.mode === m}">${m === 'advise' ? 'ask before canary and promote' : 'fully automatic'}</button>`).join('')}</div>${M.canary ? chip(`canary ${M.canary.v} live`, 'a') : ''}</div>
      <div class="mgrid2">${card('New experiment', form)}${card('Experiments', X.list.length ? tbl(['Id', 'Name', 'Pipeline', 'Holdout AUC', 'vs prod', ''], rows, { cls: 'mxt' }) : '<p class="msub">None yet. Run one, or let the drift watcher open one when the model falls behind.</p>')}</div>${det}`;
  }
  function simTab() { const A = window.MLAgents; if (!A) return '<p class="msub">Loading…</p>'; return `<div class="mlh"><h2>Simulate</h2><p>Your own scenarios: inject faults and traffic changes now or later, stack them, run scripted game days, and watch how you and the agents cope. Nothing here is graded.</p></div>${A.sim.render(kitK())}`; }
  const snapTab = M => window.MLSnapUI ? MLSnapUI.render(window.MLDeck.kit, M) : '<p class="msub">Loading…</p>';
  let worldP = null; const worldTab = () => '<div class="dworld" id="mworld"><p class="dwload">Loading the sun…</p></div>';
  function mountWorld() { const host = pane.querySelector('#mworld'); if (!host || host.dataset.on) return; host.dataset.on = 1; worldP = worldP || import('../ml/world.js');
    worldP.then(m => { if (host.isConnected) m.mount(host, { go, act: (a, arg) => { MLSim.act(a, arg); lastHtml = ''; }, badge: t => badge(MLSim.M, t) }); }).catch(e => { host.innerHTML = `<p class="dwload">The 3D sun could not start here (${String(e.message || e).replace(/</g, '&lt;')}). The other tabs work without it.</p>`; }); }
  const R = { world: worldTab, overview, compute, dev: devTab, train: training, snap: snapTab, ingest, lake, feat: feats, models, hpo, llm, weights: weightsTab, agents: agentsTab, exp: expTab, sim: simTab, debug };
  function render(force) {
    const M = MLSim.M; if (!root || root.hidden) return;
    topbar(M);
    if (tab === 'nb') return;
    const a = document.activeElement;
    if (!force && (down || (a && pane.contains(a) && /^(SELECT|INPUT|TEXTAREA)$/.test(a.tagName)))) return;
    const t = performance.now(); if (!force && t - lastT < (tab === 'snap' || tab === 'hpo' ? 700 : 250)) return; lastT = t;
    const html = R[tab](M); if (html === lastHtml) return; lastHtml = html;
    const st = pane.scrollTop, keep = window.Loops.keep(pane); pane.innerHTML = `<div class="mpi${fadeNext ? ' fade' : ''}">${html}</div>`; fadeNext = false; keep(); pane.scrollTop = st; pane.classList.toggle('isworld', tab === 'world'); if (tab === 'world') mountWorld(); const con = pane.querySelector('#mcon'); if (con) con.scrollTop = con.scrollHeight;
  }
  function topbar(M) {
    root.querySelector('#mlclock').textContent = MLSim.now();
    root.querySelectorAll('[data-msp]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.msp === (M.running ? M.speed : 0))));
    const pg = root.querySelector('#mlpage'), s = M.scen && MLSim.SC[M.scen];
    let h = '';
    if (M.resolved) { const r = M.resolved; h = `<div class="mpm"><div class="mpg g-${r.grade}">${r.grade}</div><div><b>Resolved: ${esc(r.name)}</b> in ${r.mins} min · ${r.acts.length} actions${r.harm ? ` · <span class="tr">${r.harm} harmful</span>` : ''}<p><b>Root cause.</b> ${esc(r.root)}</p><p><b>Ideal response.</b> ${esc(r.ideal)}</p><ol>${r.acts.map(x => `<li class="v-${x.v}"><time>${x.t}</time>${esc(x.label)} <em>${x.v}</em></li>`).join('')}</ol></div></div>`; }
    else if (s) h = `<div class="mpp"><b>PAGE · ${esc(s.name)}.</b> ${esc(s.page)}${view.hint ? `<p class="mhint">${esc(view.hint)}</p>` : ''}</div>${btn('ui:hint', 'Hint', { cls: 'sm' })}`;
    else h = `<div class="mpq"><b>QUIET DAY.</b> No incident. Everything is live: train, ship, tune and break things freely.</div>`;
    if (pg.dataset.h !== h) { pg.innerHTML = h; pg.dataset.h = h; }
    root.querySelectorAll('.mlnav [data-tab]').forEach(b => { const bad = badge(M, b.dataset.tab); b.classList.toggle('alert', bad); });
  }
  function badge(M, t) {
    const r = M.run;
    if (t === 'train') return r.nan || r.status === 'crashed' || r.hang >= 0 || (r.status === 'running' && r.tput < r.ideal * .6);
    if (t === 'ingest') return M.data.etl.some(e => e.status === 'failing' || e.status === 'degraded') || M.data.sources.some(s => s.err);
    if (t === 'feat') return M.feats.some(f => f.stage === 'production' && f.sla && f.fresh > f.sla) || M.drift.some(d => d.psi > .25) || M.serve.amountScale !== 1;
    if (t === 'models') return M.live.ema < .9 || (M.canary && M.live.cema < M.live.ema - .02) || M.ens.members.some(m => m.auc < .85);
    if (t === 'hpo') return M.fleet.quota.hpo > 64 && M.hpo.status === 'running';
    if (t === 'compute') return M.fleet.alloc.pending > 0 || M.fleet.pools['train-a100'].spot > .2 || M.fleet.job.shm < M.run.loader.workers * 1.8 || MLSim.llmEst().util > 1;
    if (t === 'dev') return M.dev.repro && M.dev.repro.nan;
    if (t === 'agents') return !!(window.MLAgents && MLAgents.loops.waiting());
    if (t === 'exp') return !!(window.MLAgents && MLAgents.exp.state.list.some(e => e.wait));
    if (t === 'llm') { const e = MLSim.llmEst(); return e.oom || e.cost > M.budget.llmPer1k || e.drop > .05; }
    if (t === 'lake') return M.lake.some(x => x.small > .5 && x.zone === 'gold') || M.lake.some(x => x.id === 's3://train-ckpt' && x.ret < 14);
    return false;
  }

  function mount(el) {
    root = el;
    const groups = {}; Object.entries(MLSim.SC).forEach(([k, s]) => (groups[s.group] = groups[s.group] || []).push([k, s.name]));
    el.innerHTML = `<div class="mlbar"><div class="mlt"><b>ML DECK</b><span>fraud-score · risk-encoder · risk-copilot</span></div>
      <div class="mlctl"><label class="sr" for="mlscen">ML incident</label><select id="mlscen"><option value="">Quiet day (no incident)</option>${Object.entries(groups).map(([g, a]) => `<optgroup label="${g}">${a.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}</optgroup>`).join('')}</select>
      <button type="button" id="mlgo" class="mgo">Start</button><button type="button" id="mlrand">Surprise me</button>
      <div class="mseg" role="group" aria-label="Speed"><button type="button" data-msp="0">Pause</button><button type="button" data-msp="1">1×</button><button type="button" data-msp="3">3×</button><button type="button" data-msp="10">10×</button></div><span id="mlclock">09:00</span></div></div>
      <div class="mlpage" id="mlpage"></div>
      <nav class="mlnav" role="tablist" aria-label="ML deck">${TABS.map(([k, n, d]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}">${ico(d)}<span>${n}</span></button>`).join('')}</nav>
      <div class="mlpane" id="mlpane" role="tabpanel"></div>`;
    pane = el.querySelector('#mlpane');
    el.querySelector('#mlgo').onclick = () => { view = {}; MLSim.start(el.querySelector('#mlscen').value || null); lastHtml = ''; render(true); };
    el.querySelector('#mlrand').onclick = () => { const k = Object.keys(MLSim.SC), id = k[Math.floor(Math.random() * k.length)]; el.querySelector('#mlscen').value = id; el.querySelector('#mlgo').click(); };
    el.querySelectorAll('[data-msp]').forEach(b => b.onclick = () => MLSim.setSpeed(+b.dataset.msp));
    el.querySelector('.mlnav').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); });
    el.querySelector('.mlnav').addEventListener('keydown', e => { if (!/Arrow(Up|Down|Left|Right)/.test(e.key)) return; const bs = [...el.querySelectorAll('.mlnav [data-tab]')], i = bs.findIndex(b => b.dataset.tab === tab), n = bs[(i + (/Down|Right/.test(e.key) ? 1 : -1) + bs.length) % bs.length]; e.preventDefault(); go(n.dataset.tab); n.focus(); });
    el.addEventListener('pointerdown', () => down = true); addEventListener('pointerup', () => setTimeout(() => down = false, 60));
    el.addEventListener('click', e => {
      const g = e.target.closest('[data-go]'); if (g && !e.target.closest('button')) { go(g.dataset.go); return; }
      const b = e.target.closest('button[data-act]'); if (!b || b.tagName !== 'BUTTON') return;
      const a = b.dataset.act;
      if (a === 'ui:hint') { view.hint = MLSim.hint(); render(true); return; }
      if (a === 'ui:imp') { importance(); return; }
      MLSim.act(a, b.dataset.arg); lastHtml = ''; setTimeout(() => render(true), 0);
    });
    el.addEventListener('change', e => { const s = e.target.closest('select[data-act]'); if (s) { MLSim.act(s.dataset.act, s.value); s.blur(); lastHtml = ''; render(true); } });
    el.addEventListener('input', e => { const r = e.target.closest('[data-view]'); if (r) { view[r.dataset.view] = +r.value; lastHtml = ''; render(true); r.focus(); return; } const w = e.target.closest('form[data-form=whatif]'); if (w) { view.wi = Object.fromEntries(new FormData(w)); } });
    el.addEventListener('focusout', e => { if (e.target.closest('form[data-form=whatif]')) setTimeout(() => { lastHtml = ''; render(true); }, 0); });
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('form[data-form=whatif]')) { e.preventDefault(); view.wi = Object.fromEntries(new FormData(e.target.form)); lastHtml = ''; render(true); } });
    el.addEventListener('submit', e => { const f = e.target.closest('form[data-form=add-source]'); if (!f) return; e.preventDefault(); const d = Object.fromEntries(new FormData(f)); d.contract = !!d.contract; MLSim.act('data:add', d); lastHtml = ''; render(true); });
    el.addEventListener('click', e => { const b = e.target.closest('button[data-ui]'); if (b) { uiAct(b.dataset.ui, b.dataset.arg); } });
    el.addEventListener('click', e => { const b = e.target.closest('[data-hui]'); if (b && window.MLHPOUI) { MLHPOUI.ui(b.dataset.hui, b.dataset.arg); lastHtml = ''; render(true); } });
    el.addEventListener('click', e => { const b = e.target.closest('[data-sui]'); if (b && window.MLSnapUI) { MLSnapUI.ui(b.dataset.sui, b.dataset.arg); lastHtml = ''; render(true); } });
    el.addEventListener('change', e => { const s = e.target.closest('select[data-ssel]'); if (s && window.MLSnapUI) { MLSnapUI.sel(s.dataset.ssel, s.value); s.blur(); lastHtml = ''; render(true); } });
    el.addEventListener('change', e => { const s = e.target.closest('select[data-ui]'); if (s) { uiAct(s.dataset.ui, s.value); s.blur(); } });
    el.addEventListener('input', e => { const i = e.target.closest('[data-wedit]'); if (!i) return; const M = MLSim.M, ent = M.reg.find(r => r.v === (view.wv || M.prod)), m = ent.model; view.wedit = view.wedit && view.wedit.v === ent.v ? view.wedit : { v: ent.v, w: m.w.slice(0, 7), b: m.b }; if (i.dataset.wedit === 'b') view.wedit.b = +i.value; else view.wedit.w[+i.dataset.wedit] = +i.value; });
    el.addEventListener('submit', e => { const f = e.target.closest('form[data-form=devcmd]'); if (!f) return; e.preventDefault(); const c = f.cmd.value; f.cmd.value = ''; MLSim.act('dev:cmd', c); lastHtml = ''; render(true); const n = pane.querySelector('form[data-form=devcmd] input'); n && n.focus(); });
    el.addEventListener('click', e => { const b = e.target.closest('button[data-loop],button[data-sim],button[data-exp]'); if (!b || !window.MLAgents) return; const A = MLAgents;
      if (b.dataset.loop) A.loops.ui(b.dataset.loop, b.dataset.arg); else if (b.dataset.sim) A.sim.ui(b.dataset.sim, b.dataset.arg); else A.exp.ui(b.dataset.exp, b.dataset.arg, {}); lastHtml = ''; render(true); });
    el.addEventListener('submit', e => { const f = e.target.closest('form[data-simform],form[data-expform]'); if (!f || !window.MLAgents) return; e.preventDefault(); const d = Object.fromEntries(new FormData(f));
      if (f.dataset.simform) MLAgents.sim.ui('inject', f.dataset.simform, d); else MLAgents.exp.ui(e.submitter && e.submitter.value === 'sweep' ? 'sweep' : 'run', null, d); lastHtml = ''; fadeNext = false; render(true); });
    MLSim.on(() => render());
  }
  function uiAct(a, arg) {
    const M = MLSim.M, [k, sub] = [a.split(':')[0], a.split(':').slice(1).join(':')];
    const done = () => { lastHtml = ''; render(true); };
    if (k === 'go') return go(sub);
    switch (a.startsWith('devf:') ? 'devf' : a.startsWith('lscale:') ? 'lscale' : a) {
      case 'node': view.node = view.node === arg ? null : arg; break;
      case 'diag': if (M.dev.st === 'ready') MLSim.act('dev:cmd', `dcgmi diag -r 2 --host ${arg}`); return go('dev');
      case 'devf': view.devf = view.devf || { gpu: 'A100 80GB', nodes: 1, spot: true, idle: 60 }; view.devf[sub] = sub === 'spot' ? arg === 'true' : sub === 'gpu' ? arg : +arg; break;
      case 'dev:create': MLSim.act('dev:create', JSON.stringify(view.devf || { gpu: 'A100 80GB', nodes: 1, spot: true, idle: 60 })); break;
      case 'dev:quick': MLSim.act('dev:cmd', arg); break;
      case 'qa:mode': MLW.agentSet('mode', arg); MLSim.record('qagent:' + arg, `Quantisation agent → ${arg}`); break;
      case 'qa:target': MLW.agentSet('target', arg); break;
      case 'qa:floor': MLW.agentSet('floor', arg); break;
      case 'qa:approve': case 'qa:step': MLW.agentSet('approve'); break;
      case 'qa:reject': MLW.agentSet('reject'); break;
      case 'qa:reset': MLW.agentSet('reset'); break;
      case 'layer': view.layer = view.layer === +arg ? null : +arg; break;
      case 'lprec': { const [i, p] = arg.split(':'); MLW.setLayer(+i, 'prec', p); MLSim.record('w:layer', `Layer ${i} → ${p}`); break; }
      case 'lscale': MLW.setLayer(+sub, 'scale', arg); MLSim.record('w:scale', `Layer ${sub} residual × ${arg}`); break;
      case 'lskip': MLW.setLayer(+arg, 'skip'); MLSim.record('w:skip', `Toggled skip on layer ${arg}`); break;
      case 'lexp': { const [i, x] = arg.split(':'); MLW.setLayer(+i, 'expert', x); MLSim.record('w:expert', `Toggled expert ${x} in layer ${i}`); break; }
      case 'qm': MLW.setMethod(arg); break;
      case 'qg': MLW.setGroup(arg); break;
      case 'qall': MLSim.act('llm:quant:' + arg, arg); break;
      case 'lora': MLW.setLora(); MLSim.record('w:lora', 'Toggled the LoRA adapter'); break;
      case 'tog': view.open = view.open || {}; view.open[arg] = !view.open[arg]; break;
      case 'wv': view.wv = arg; view.wedit = null; view.wres = null; break;
      case 'w:reset': view.wedit = null; view.wres = null; break;
      case 'w:eval': { const ent = M.reg.find(r => r.v === (view.wv || M.prod)); if (ent.model.kind !== 'logreg') break; const ed = view.wedit || { w: ent.model.w.slice(0, 7), b: ent.model.b }, m = MLW.editLogreg(ent.model, ed.w, ed.b); view.wres = { v: ent.v, label: 'edited weights', model: m, ev: MLW.evalLive(m) }; break; }
      case 'w:quant': { const ent = M.reg.find(r => r.v === (view.wv || M.prod)), m = MLW.quantizeModel(ent.model, +arg); view.wres = { v: ent.v, label: `${ent.v} at int${arg}`, model: m, ev: MLW.evalLive(m), bits: +arg }; MLSim.record('w:quant', `Quantised ${ent.v} to int${arg}`); break; }
      case 'w:register': { const r = view.wres; if (!r) break; const e = MLSim.register(r.model, { kind: r.model.kind, notes: r.bits ? `int${r.bits} post-training quantisation of ${r.v}` : `hand-edited weights from ${r.v}`, data: 'from ' + r.v }); view.wv = e.v; view.wres = null; view.wedit = null; break; }
      case 'trace:fraud': case 'trace:good': { const L = M.live.last; if (!L) break; const want = a === 'trace:fraud' ? 1 : 0, ix = L.f.y.map((y, i) => y === want ? i : -1).filter(i => i >= 0), i = ix[Math.floor(Math.random() * ix.length)]; if (i == null) break; view.wi = Object.fromEntries(L.f.cols.map((c, j) => [c, +(+L.f.X[i][j]).toFixed(3)]).filter(([c]) => MLSim.lib.COLS.includes(c))); break; }
    }
    done();
  }
  function importance() {
    const M = MLSim.M, { f, sv } = M.live.last, m = M.reg.find(r => r.v === M.prod).model, base = MLSim.lib.auc(f.y, m.score(sv)), r = MLSim.lib.rng(5);
    const d = MLSim.lib.COLS.map((c, j) => { const X = sv.X.map(x => x.slice()), col = X.map(x => x[j]); for (let i = col.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [col[i], col[k]] = [col[k], col[i]]; } X.forEach((x, i) => x[j] = col[i]); return { feature: c, drop: Math.max(0, base - MLSim.lib.auc(f.y, m.score(MLSim.lib.frame(sv.cols, X, f.y)))) }; });
    view.imp = { v: M.prod, d }; lastHtml = ''; render(true);
  }
  function go(t) { tab = t; fadeNext = true; root.querySelectorAll('.mlnav [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t))); lastHtml = ''; pane.scrollTop = 0;
    const nb = pane.querySelector('.mnb'); if (t === 'nb') { pane.innerHTML = ''; if (nbEl) pane.append(nbEl); else { nbEl = document.createElement('div'); nbEl.className = 'mnb'; pane.append(nbEl); window.Notebook && Notebook.mount(nbEl); } } else { if (nb) nbEl = nb; render(true); } }
  let nbEl = null, prevSpeed = 1, started = false;
  function show(on) {
    if (!root) return; const was = !root.hidden; root.hidden = !on;
    if (on) { if (!started) { started = true; MLSim.setSpeed(1); } else if (!was) MLSim.setSpeed(prevSpeed); lastHtml = ''; render(true); }
    else if (was) { prevSpeed = MLSim.M.running ? MLSim.M.speed : 0; MLSim.setSpeed(0); }
  }
  window.MLDeck = { mount, show, chart, go: t => go(t), kit: { esc, pct, fx, num, money, sci, C, chart, spark, bar, chip, btn, sel, seg, tog, card, kpi, tbl, ico } };
})();
