/* Area XVI · ML deck: the ML engineer's view of the same world.
 * Overview · Training · Ingestion & ETL · Data lake · Feature store · Models · HPO · LLM · Debug · Notebook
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
    ['overview', 'Overview', 'M3 12h4l3-8 4 16 3-8h4'],
    ['train', 'Training', 'M4 18h16M6 18V9m4 9V5m4 13v-7m4 7V7'],
    ['ingest', 'Ingestion & ETL', 'M4 6h10M4 12h16M4 18h7m9-12-3 3 3 3'],
    ['lake', 'Data lake', 'M3 8c3-3 6 3 9 0s6 3 9 0M3 13c3-3 6 3 9 0s6 3 9 0M3 18c3-3 6 3 9 0s6 3 9 0'],
    ['feat', 'Feature store', 'M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z'],
    ['models', 'Models', 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5'],
    ['hpo', 'HPO', 'M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 15a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6.5 15.5 10.5 9.5M13.5 9.5l4 3'],
    ['llm', 'LLM', 'M4 6h16v10H8l-4 4zM8 10h8M8 13h5'],
    ['debug', 'Debug', 'M9 7V5a3 3 0 0 1 6 0v2M7 9h10v5a5 5 0 0 1-10 0zM4 11h3M17 11h3M4 17h3M17 17h3M12 9v10'],
    ['nb', 'Notebook', 'M6 3h10l3 3v15H6zM9 9h6M9 13h6M9 17h3M3 7h3M3 12h3M3 17h3']];
  let root, pane, tab = 'overview', down = false, lastT = 0, fadeNext = true, view = {}, lastHtml = '';
  const ico = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

  function overview(M) {
    const L = M.live, r = M.run, e = MLSim.llmEst(), maxD = M.drift.reduce((a, b) => b.psi > a.psi ? b : a, { psi: 0 }), stale = M.feats.filter(f => f.sla && f.fresh > f.sla && f.stage === 'production').length, etlBad = M.data.etl.filter(x => x.status !== 'ok').length;
    const k = [
      kpi('Live AUC · ' + M.prod, fx(L.ema), { bad: L.ema < .9, warn: L.ema < .925, sub: 'holdout ' + fx(M.reg.find(x => x.v === M.prod).offAuc), spark: spark(L.auc, L.ema < .9 ? C.rd : C.cy), tab: 'models' }),
      kpi('Catch rate at threshold', pct(L.catch || 0, 0), { bad: (L.catch || 0) < .42, warn: (L.catch || 0) < .47, sub: 'fraud blocked at the production threshold', spark: spark(L.catchH || [], C.gr), tab: 'debug' }),
      kpi('Decline rate', pct(L.flag || 0), { bad: (L.flag || 0) > .09, warn: (L.flag || 0) > .06, sub: 'share of all transactions declined', spark: spark(L.flagH || [], C.am), tab: 'debug' }),
      kpi('Max drift (PSI)', fx(maxD.psi, 2), { bad: maxD.psi > .25, warn: maxD.psi > .1, sub: maxD.feature + (maxD.psi > .25 ? ' · significant' : maxD.psi > .1 ? ' · moderate' : ' · stable'), tab: 'feat' }),
      kpi('Training · ' + r.id, r.status === 'running' && !r.nan ? r.tput.toFixed(2) + ' steps/s' : r.nan ? 'NaN loss' : r.status, { bad: r.nan || r.status === 'crashed' || (r.status === 'running' && r.tput < .3), warn: r.tput < r.ideal * .8, sub: `step ${num(r.step)} / ${num(r.total)}`, spark: spark(r.hist, C.gr, { y0: 0, y1: 2.3 }), tab: 'train' }),
      kpi('Training fleet GPUs', `${64 + M.hpo.gpus} / ${M.budget.gpu}`, { bad: 64 + M.hpo.gpus > M.budget.gpu, sub: `run 64 · HPO ${M.hpo.gpus}${64 + M.hpo.gpus > M.budget.gpu ? ' · retrain queued' : ''}`, tab: 'hpo' }),
      kpi('Feature freshness', stale ? `${stale} stale` : 'all fresh', { bad: stale > 0, sub: M.feats.filter(f => f.stage === 'production').length + ' production features', tab: 'feat' }),
      kpi('Pipelines', etlBad ? `${etlBad} unhealthy` : 'all green', { bad: etlBad > 0, sub: M.data.sources.length + ' sources · ' + M.data.etl.length + ' jobs', tab: 'ingest' }),
      kpi('Copilot cost / 1k req', money(e.cost), { bad: e.cost > M.budget.llmPer1k || e.oom, sub: e.oom ? 'OOM: pods crashing' : `TTFT ${e.ttft.toFixed(2)} s · quality ${fx(e.quality, 2)}`, tab: 'llm' })];
    const logs = M.log.slice(-16).reverse().map(l => `<li class="l-${l.lvl}"><time>${l.t}</time><b>${esc(l.src)}</b><span>${esc(l.msg)}</span></li>`).join('');
    const intro = M.scen ? '' : card('A quiet day on the ML deck', `<p>Nothing is broken. Everything here is live and real: the models are trained in your browser on synthetic card transactions, the training run advances with the clock, and every control changes the world. Pick an incident above, or:</p>
      <ul class="mul"><li><b>Notebook:</b> sample live data, train a model, and register it.</li><li><b>LLM:</b> switch dense and mixture-of-experts, quantise, and see memory, latency and cost.</li><li><b>Data lake:</b> compact, tier and expire tables to cut the bill.</li><li><b>Feature store:</b> move features through draft, staging, production and deprecation.</li></ul>`, { cls: 'wide' });
    return `<div class="mkg">${k.join('')}</div>${intro}<div class="mgrid2">${card('Live model quality', chart([{ name: 'live AUC ' + M.prod, data: L.auc, color: C.cy, fill: true }, ...(M.canary ? [{ name: 'canary ' + M.canary.v, data: L.canary, color: C.vi }] : [])], { ref: .9, refl: 'alert 0.90', xt: ['', 'now'], label: 'Live AUC over time' }))}${card('Event stream', `<ul class="mlog">${logs}</ul>`)}</div>`;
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
      <div class="mgrid2">${card('Ranks', ranks, { sub: 'NCCL busy-waits: 100% utilisation with zero throughput means ranks are waiting for a peer.' })}${card('Checkpoints', ck, { sub: `every ${num(r.ckptEvery)} steps to s3://train-ckpt` })}</div>`;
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
      <div class="mgrid2">${card('Canary', can)}${prod.kind === 'ensemble' ? card(`Ensemble · ${M.prod}`, ens + `<div class="mrow">${seg('ens:method', E.method, [['avg', 'Fixed weights'], ['stack', 'Stacking']], 'Combine')}</div>`, { sub: 'Members are combined by weighted log-odds. Stacking learns the weights from live labels.' }) : card('Ensemble', '<p class="msub">Production is not an ensemble right now.</p>')}</div>`;
  }

  function hpo(M) {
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
      ${card('risk-copilot · explains declines to fraud analysts', ctl + memBar, { sub: 'Served on 2× H100 80 GB (tensor parallel). Every setting moves memory, latency, cost and quality.' })}
      <div class="mgrid2">${moe}${card('Token budget per request', tok + `<div class="mlegx"><span>instructions${L.cache ? ' (cached)' : ''}</span><span>history + case</span><span>output</span></div>`, { sub: 'Prompt tokens are prefill compute; prefix caching skips the fixed instructions after the first request.' })}</div>`;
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
      ${card('What-if: score one transaction', wform, { sub: 'Edit any field. Scored through the live serving path, skew and all.' })}`;
  }
  // the serving path, for the what-if scorer
  function served(f) { const s = MLSim.M.serve; if (s.amountScale === 1) return f; return MLSim.lib.frame(f.cols, f.X.map(x => x.map((v, i) => f.cols[i] === 'amount' ? v * s.amountScale : v)), f.y); }

  const R = { overview, train: training, ingest, lake, feat: feats, models, hpo, llm, debug };
  function render(force) {
    const M = MLSim.M; if (!root || root.hidden) return;
    topbar(M);
    if (tab === 'nb') return;
    const a = document.activeElement;
    if (!force && (down || (a && pane.contains(a) && /^(SELECT|INPUT|TEXTAREA)$/.test(a.tagName)))) return;
    const t = performance.now(); if (!force && t - lastT < 250) return; lastT = t;
    const html = R[tab](M); if (html === lastHtml) return; lastHtml = html;
    const st = pane.scrollTop; pane.innerHTML = `<div class="mpi${fadeNext ? ' fade' : ''}">${html}</div>`; fadeNext = false; pane.scrollTop = st;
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
    if (t === 'hpo') return 64 + M.hpo.gpus > M.budget.gpu;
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
    MLSim.on(() => render());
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
    if (!root) return; root.hidden = !on;
    if (on) { if (!started) { started = true; MLSim.setSpeed(1); } else MLSim.setSpeed(prevSpeed); lastHtml = ''; render(true); }
    else { prevSpeed = MLSim.M.running ? MLSim.M.speed : 0; MLSim.setSpeed(0); }
  }
  window.MLDeck = { mount, show, chart, go: t => go(t) };
})();
