/* Area XVI · DATA deck: the data engineer's view.
 * Overview · Sources · Mount your data · Auto-config · Consistency · Lake · Quality · Agents · Simulate
 * Built on the ML deck's kit; state lives in window.DataSim (world), window.DataMount (your files) and window.DataAgents.
 */
(() => {
  let K, root, pane, tab = 'world', view = { src: 'x-stream', feed: null, file: null, zone: 'all' }, lastHtml = '', lastT = 0, fadeNext = true, down = false, started = false, prevSpeed = 1, mountInit = false;
  const S = () => window.DataSim, DM = () => window.DataMount;
  const GC = { Social: '#6cf0ff', Documents: '#ffc46b', Media: '#ff9bd2', Support: '#9b8cff', Business: '#7ee0a1', Web: '#58d6c9', Mounted: '#e9f27a' };
  const MC = { social_post: '#6cf0ff', document: '#ffc46b', media_asset: '#ff9bd2', transcript: '#ff9bd2', ticket: '#9b8cff', event: '#7ee0a1', record: '#58d6c9' };
  const TABS = [
    ['world', 'World', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9M12 3c-2.5 2.5-3.8 5.5-3.8 9s1.3 6.5 3.8 9'],
    ['overview', 'Overview', 'M3 12h4l3-8 4 16 3-8h4'],
    ['src', 'Sources', 'M4 6h16M4 12h16M4 18h16M8 3v18'],
    ['mount', 'Mount your data', 'M12 3v12M7 8l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4'],
    ['fmt', 'Auto-config', 'M4 7h9M4 17h5M17 7h3M13 17h7M13 4v6M9 14v6'],
    ['cons', 'Consistency', 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
    ['lake', 'Lake', 'M3 7c3-2 6 2 9 0s6-2 9 0M3 12c3-2 6 2 9 0s6-2 9 0M3 17c3-2 6 2 9 0s6-2 9 0'],
    ['qual', 'Quality', 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4'],
    ['explore', 'Explore', 'M4 20V10M10 20V4M16 20v-7M22 20H2'],
    ['feat', 'Features', 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4'],
    ['lab', 'Lab', 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3M7.5 15h9'],
    ['agents', 'Agents', 'M12 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM5 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM19 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM12 10v3M12 13l-6 3M12 13l6 3'],
    ['sim', 'Simulate', 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6']];
  const esc = s => K.esc(s), pc = (v, d = 0) => K.pct(v, d), n = v => K.num(v);
  const big = v => v >= 1e9 ? (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e4 ? (v / 1e3).toFixed(0) + 'k' : n(v);
  const gb = v => v >= 1000 ? (v / 1000).toFixed(1) + ' TB' : v >= 1 ? v.toFixed(1) + ' GB' : (v * 1000).toFixed(0) + ' MB';
  const uib = (name, label, o = {}) => `<button type="button" data-ui="${esc(name)}"${o.arg != null ? ` data-arg="${esc(o.arg)}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.pressed != null ? ` aria-pressed="${!!o.pressed}"` : ''}${o.dis ? ' disabled' : ''}>${label}</button>`;
  const tg = (act, on, label) => `<button type="button" class="mtog" data-act="${esc(act)}" data-arg="${!on}" aria-pressed="${!!on}"><i></i>${esc(label)}</button>`;
  const stOf = s => s.paused ? 'paused' : s.blocked ? 'quota' : s.conf < .8 ? 'failing' : s.conf < .98 ? 'degraded' : s.last && s.last.missing.length ? 'drift' : 'ok';
  const st = s => K.chip(s, { ok: 'g', degraded: 'a', drift: 'a', paused: 'a', failing: 'r', quota: 'r', high: 'r', med: 'a', low: '' }[s] || '');
  const agg = M => { const live = M.sources.filter(s => !s.mount), R = live.reduce((a, s) => a + s.rate, 0); return { rate: M.hist.rows[M.hist.rows.length - 1] || 0, conf: live.reduce((a, s) => a + s.conf * s.rate, 0) / R, q: M.sources.reduce((a, s) => a + s.quarantine, 0), gb: M.tables.reduce((a, t) => a + t.gb, 0), files: M.tables.reduce((a, t) => a + t.files, 0) }; };
  const confH = M => M.hist.conf.map((v, i) => [i, v]);

  // ------------------------------------------------------------ flow: sources → bronze → silver → gold
  function flow(M) {
    const src = M.sources, models = [...new Set(M.tables.filter(t => t.zone === 'silver').map(t => t.model))], gold = M.tables.filter(t => t.zone === 'gold');
    const rh = 19, H = Math.max(src.length, models.length * 2, gold.length * 2) * rh + 30, W = 860, xs = 8, xb = 300, xsv = 520, xg = 680;
    const ys = i => 22 + i * rh, ym = i => 22 + (i + .5) * (H - 30) / models.length - rh / 2, yg = i => 22 + (i + .5) * (H - 30) / gold.length - rh / 2;
    let g = `<text x="${xs}" y="12" class="dfh">SOURCES</text><text x="${xb}" y="12" class="dfh">BRONZE · raw</text><text x="${xsv}" y="12" class="dfh">SILVER · canonical</text><text x="${xg}" y="12" class="dfh">GOLD · products</text>`;
    src.forEach((s, i) => { const m = models.indexOf(s.model), y1 = ys(i) + 6, y2 = ym(m) + 6, bad = s.conf < .98 || s.paused || s.blocked, w = .6 + Math.log10(1 + s.rate) * .7;
      g += `<path d="M${xb + 70} ${y1}C${xb + 140} ${y1} ${xsv - 70} ${y2} ${xsv - 4} ${y2}" class="dfl${bad ? ' bad' : ''}" style="stroke:${MC[s.model]};stroke-width:${w.toFixed(1)}"/>`; });
    models.forEach((m, i) => gold.forEach((t, j) => { if (t.model === m || (t.id === 'gold.customer_360' && ['ticket', 'record'].includes(m))) { const y1 = ym(i) + 6, y2 = yg(j) + 6; g += `<path d="M${xsv + 130} ${y1}C${xsv + 150} ${y1} ${xg - 30} ${y2} ${xg - 4} ${y2}" class="dfl${t.gaps || t.pii ? ' bad' : ''}" style="stroke:${MC[m]}"/>`; } }));
    src.forEach((s, i) => { const y = ys(i), c = GC[s.group] || '#9ab', bad = stOf(s) !== 'ok';
      g += `<g class="dfn" data-src="${esc(s.id)}"><circle cx="${xs + 5}" cy="${y + 6}" r="4" fill="${bad ? '#ff6b7f' : c}"${bad ? ' class="pulse"' : ''}/><text x="${xs + 15}" y="${y + 10}" class="dft">${esc(s.id)}</text><text x="${xs + 132}" y="${y + 10}" class="dfs">${esc(s.fmt.split(/[ (]/)[0])}</text><text x="${xb - 10}" y="${y + 10}" class="dfs r${bad ? ' bad' : ''}">${pc(s.conf)}</text>`;
      g += `<rect x="${xb}" y="${y}" width="70" height="13" rx="3" class="dfb${s.paused ? ' off' : ''}"/><text x="${xb + 4}" y="${y + 10}" class="dfs">${big((M.tables.find(t => t.zone === 'bronze' && t.src[0] === s.id) || s).rows)}</text></g>`; });
    models.forEach((m, i) => { const t = M.tables.find(x => x.id === 'silver.' + m), y = ym(i), bad = t.dupes > 5 || t.moj > 1;
      g += `<g class="dfn" data-go="lake"><rect x="${xsv}" y="${y - 2}" width="130" height="17" rx="4" class="dfm${bad ? ' bad' : ''}" style="stroke:${MC[m]}"/><text x="${xsv + 7}" y="${y + 10}" class="dft">${esc(m)}</text><text x="${xsv + 124}" y="${y + 10}" class="dfs r">${big(t.rows)}</text></g>`; });
    gold.forEach((t, i) => { const y = yg(i), bad = t.gaps || t.pii;
      g += `<g class="dfn" data-go="lake"><rect x="${xg}" y="${y - 2}" width="172" height="17" rx="4" class="dfg${bad ? ' bad' : ''}"/><text x="${xg + 7}" y="${y + 10}" class="dft">${esc(t.id.replace('gold.', ''))}</text>${bad ? `<text x="${xg + 166}" y="${y + 10}" class="dfs r bad">${t.pii ? 'PII' : 'gaps'}</text>` : ''}</g>`; });
    return `<svg class="dflow" viewBox="0 0 ${W} ${H}" role="img" aria-label="Data flow from sources through bronze and silver to gold tables">${g}</svg>`;
  }

  // ------------------------------------------------------------ tabs
  function overview(M) {
    const A = agg(M), F = M.findings.filter(f => f.sev !== 'low'), hi = F.filter(f => f.sev === 'high').length, worst = M.sources.reduce((a, b) => b.conf < a.conf ? b : a), mounts = M.sources.filter(s => s.mount);
    const k = [K.kpi('Conformance', pc(A.conf, 1), { bad: A.conf < .9, warn: A.conf < .98, sub: 'records matching their canonical model, weighted by volume', spark: K.spark(confH(M), A.conf < .9 ? K.C.rd : K.C.gr), tab: 'qual' }),
      K.kpi('Ingest', big(A.rate) + ' rows/min', { sub: `${M.sources.filter(s => !s.paused && !s.blocked).length} of ${M.sources.length} sources flowing`, spark: K.spark(M.hist.rows.map((v, i) => [i, v]), K.C.cy), tab: 'src' }),
      K.kpi('Worst source', `${worst.id} ${pc(worst.conf)}`, { bad: worst.conf < .8, warn: worst.conf < .98, sub: worst.last && Object.keys(worst.last.codes).length ? Object.keys(worst.last.codes).join(', ') : 'all clean', tab: 'src' }),
      K.kpi('Open findings', String(F.length), { bad: hi > 0, warn: F.length > 0, sub: hi ? `${hi} high severity` : 'checks passing', tab: 'qual' }),
      K.kpi('Quarantine', big(A.q) + ' rows', { warn: A.q > 1000, sub: 'rejected by the contract, replayable', tab: 'qual' }),
      K.kpi('Lake', gb(A.gb), { sub: `${M.tables.length} tables · ${big(A.files)} files`, warn: M.tables.some(t => t.small > .4), tab: 'lake' }),
      K.kpi('YouTube quota', `${n(M.quota.used)} / ${n(M.quota.limit)}`, { bad: S().S('youtube').blocked, warn: M.quota.proj > M.quota.limit, sub: `projected ${n(M.quota.proj)} by reset`, tab: 'src' }),
      K.kpi('Your data', mounts.length ? `${mounts.length} feed${mounts.length > 1 ? 's' : ''}` : 'none yet', { sub: mounts.length ? n(mounts.reduce((a, s) => a + s.pool.length, 0)) + ' records mounted' : 'drop files or mount a folder', tab: 'mount' })];
    const top = F.slice(0, 5).map(f => `<li class="dq ${f.sev}"><b>${esc(f.where)}</b> ${esc(f.check.replace(/_/g, ' '))}: ${esc(f.msg)}</li>`).join('');
    return `<div class="mkg">${k.join('')}</div>${K.card('Data flow', flow(M), { cls: 'wide', sub: 'Every source lands raw in bronze, is mapped to a canonical model in silver, and feeds the gold data products. Red lines carry failing records. Click a source.' })}
      <div class="mgrid2">${K.card('Conformance over time', K.chart([{ name: 'conformance', data: confH(M), color: K.C.gr, fill: true }], { y1: 1, ref: .98, refl: '98% target', fmt: v => pc(v) }))}${K.card('Top findings', F.length ? `<ul class="dql">${top}</ul>${F.length > 5 ? `<p class="msub">${F.length - 5} more on the Quality tab.</p>` : ''}` : '<p class="msub">No open findings. Every check passes.</p>', { right: uib('go:qual', 'All findings', { cls: 'sm' }) })}</div>`;
  }

  function sources(M) {
    const rows = M.sources.map(s => `<tr data-src="${esc(s.id)}" class="${view.src === s.id ? 'sel' : ''}"><td title="${esc(s.name)}"><i class="ddot" style="background:${GC[s.group]}"></i>${esc(s.id)}</td><td>${esc(s.group)}</td><td>${esc(s.fmt)}</td><td>${esc(s.mode)}</td><td>${K.chip(s.model)}</td><td class="r">${s.mount ? n(s.pool.length) + ' rec' : n(s.rate) + '/min'}</td><td>${K.spark(s.h.conf.map((v, i) => [i, v]), s.conf < .98 ? K.C.rd : K.C.gr, { w: 90, h: 22, y0: 0, y1: 1 })}</td><td class="r">${pc(s.conf)}</td><td>${st(stOf(s))}</td></tr>`);
    return `${detail(M, S().S(view.src) || M.sources[0])}${K.card('All sources', K.tbl(['Source', 'Group', 'Format', 'Delivery', 'Model', 'Volume', 'Conformance', '', 'Status'], rows, { cls: 'click dsrc' }), { cls: 'wide', sub: 'Shaped like the real APIs and stores, plus the feeds you mount. Click one to open it above.' })}`;
  }
  const CODECS = ['h264', 'hevc', 'vp9', 'av1', 'aac', 'mp3', 'opus'];
  function detail(M, s) {
    const L = s.last || { raw: [], out: [], stats: [], codes: {}, missing: [], fresh: [] }, c = s.cfg, canon = DF.CANON[s.model], paths = L.stats.filter(x => !/\[\d+ objects\]/.test(String(x.ex[0]))).map(x => x.path);
    const mrows = Object.entries(canon.fields).map(([f, d]) => { const m = s.map.map[f] || {}, miss = m.from && m.from.split('+').some(p => L.missing.includes(p.trim()));
      const opts = [['', '(not mapped)'], ...(m.from && !paths.includes(m.from) ? [[m.from, m.from + (miss ? ' (gone)' : '')]] : []), ...(m.tf === 'const' ? [['=' + m.value, `constant "${m.value}"`]] : []), ...paths.map(p => [p, p])];
      const cur = m.tf === 'const' ? '=' + m.value : m.from || '', errs = L.out.reduce((a, o) => a + o.errs.filter(e => e.f === f).length, 0), ex = L.out[0] ? L.out[0].row[f] : null;
      return `<tr class="${miss ? 'bad' : ''}"><td><b>${esc(f)}</b>${d.req ? '<sup>req</sup>' : ''}<span class="msub">${esc(d.t)}</span></td><td><select data-map="${esc(s.id)}" data-f="${esc(f)}" data-k="from">${opts.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></td><td><select data-map="${esc(s.id)}" data-f="${esc(f)}" data-k="tf">${Object.entries(DF.TRANSFORMS).map(([v, t]) => `<option value="${v}"${v === (m.tf || 'none') ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></td><td class="mono">${ex == null ? '<span class="msub">null</span>' : esc(String(ex).slice(0, 46))}</td><td class="r">${errs ? `<span class="tr">${errs}</span>` : ''}</td></tr>`; });
    const ctl = [K.sel(`cfg:${s.id}:encoding`, c.encoding, ['utf-8', 'windows-1252', 'utf-16le', 'iso-8859-1'], 'Encoding'), K.sel(`cfg:${s.id}:pii`, c.pii, [['redact', 'redact emails and phones'], ['off', 'off (keep raw)']], 'PII'), K.sel(`cfg:${s.id}:batch`, c.batch, [['5min', 'every 5 min / 128 MB'], ['1min', 'every minute'], ['message', 'per message']], 'Writer'), tg(`cfg:${s.id}:dedupe`, c.dedupe, `Dedupe on ${s.map.key || 'key'}`)];
    if (s.model === 'document') ctl.push(tg(`cfg:${s.id}:ocr`, c.ocr, 'OCR fallback (Textract)'));
    if (s.model === 'media_asset') ctl.push(`<div class="mseg" role="group" aria-label="Decoders"><span>Decoders</span>${CODECS.map(x => `<button type="button" data-act="cfg:${esc(s.id)}:decoders" data-arg="${x}" aria-pressed="${c.decoders.includes(x)}">${x}</button>`).join('')}</div>`, tg(`cfg:${s.id}:cfr`, c.cfr, 'Normalise to constant frame rate'));
    if (s.id === 'youtube') ctl.push(tg('cfg:youtube:backfill', c.backfill, 'Comments backfill'), K.sel('cfg:youtube:cursor', c.cursor, [['incremental', 'incremental (playlistItems · 1 unit)'], ['full', 'full search.list (100 units)']], 'Polling'), K.sel('cfg:youtube:poll', c.poll, [[5, '5 min'], [15, '15 min'], [30, '30 min'], [60, '60 min']], 'Every'));
    const head = `<div class="dsh"><i class="ddot" style="background:${GC[s.group]}"></i><b>${esc(s.id)}</b><span class="msub">${esc(s.name)} · ${esc(s.fmt)} · ${esc(s.mode)}</span>${st(stOf(s))}<label class="ms"><span>Source</span><select data-ui-sel="src">${M.sources.map(x => `<option value="${esc(x.id)}"${x.id === s.id ? ' selected' : ''}>${esc(x.id)}</option>`).join('')}</select></label></div>`;
    const required = Object.entries(canon.fields).filter(([, d]) => d.req).map(([f]) => [f, f]);
    const quota = s.id === 'youtube' ? `<div class="dquota"><div class="mrow"><b>Daily quota</b><span class="msub">${n(M.quota.used)} of ${n(M.quota.limit)} units · ${(M.quota.rate || 0).toFixed(1)} units/min · projected ${n(M.quota.proj)}</span></div>${K.bar(M.quota.used, M.quota.limit, M.quota.proj > M.quota.limit ? K.C.rd : K.C.gr)}<p class="msub">search.list costs 100 units, videos.list and playlistItems.list cost 1. Quota resets at midnight Pacific.</p><div class="mrow">${K.btn('quota:keys', 'Add more API keys', { cls: 'danger sm' })}</div></div>` : '';
    const errs = Object.entries(L.codes);
    return `${head}<div class="mgrid2">${K.card(`Mapping to ${esc(s.model)}`, `${K.tbl(['Canonical field', 'From payload path', 'Transform', 'First record', 'Errors'], mrows, { cls: 'dmap' })}<div class="mrow">${K.btn('auto:' + s.id, 'Re-run auto-config', { cls: 'sm pri' })}${K.btn('src:replay:' + s.id, `Replay quarantine (${big(s.quarantine)})`, { cls: 'sm' })}${K.btn('src:pause:' + s.id, s.paused ? 'Resume' : 'Pause', { cls: 'sm' })}${K.sel(`cfg:${s.id}:relax`, '', [['', 'Stop validating…'], ...required], '')}</div>`, { sub: `${esc(s.name)} · ${esc(s.auth)} · freshness SLA ${s.sla} min.${L.missing.length ? ` <span class="tr">Paths no longer sent: ${esc(L.missing.join(', '))}.</span>` : ''}${L.fresh.length ? ` New paths: ${esc(L.fresh.slice(0, 4).join(', '))}.` : ''}` })}
      <div>${K.card('Last batch', `<div class="mrow">${st(stOf(s))}<span class="msub">${L.n || 0} records sampled · ${L.bad || 0} rejected${L.dups ? ` · ${L.dups} duplicates` : ''}${L.pii ? ` · ${L.pii} with PII` : ''}</span></div>${errs.length ? `<div class="mrow chips">${errs.map(([c, k]) => K.chip(`${c} ×${k}`, 'r')).join('')}</div>` : ''}<pre class="mcon dpay">${esc(JSON.stringify(L.raw[0] || {}, null, 2).slice(0, 1400))}</pre>${L.out.find(o => o.errs.length) ? `<p class="msub">First rejected record: <span class="tr">${esc(L.out.find(o => o.errs.length).errs.map(e => `${e.f}: ${e.code}`).join(', '))}</span></p>` : ''}`, { sub: 'A raw payload as the platform sends it.' })}
      ${K.card('Settings', `<div class="mctl dctl">${ctl.join('')}</div>${quota}`)}</div></div>`;
  }

  // ------------------------------------------------------------ mount your data
  function mountTab(M) {
    const D = DM().S, files = [...D.files.values()], G = DM().groups();
    const src = D.server ? (D.server.ok ? `repository mount/ · ${D.server.n} files${D.server.manifest ? ' (from mount/index.json: this server does not list folders)' : ''}` : 'repository mount/ not reachable') : 'not scanned yet';
    const head = `<div class="dzone" id="dzone"><div><b>Drop files or a folder here</b><p class="msub">PDF, DOCX, XLSX, PPTX, CSV, JSON, NDJSON, X/Twitter archives (tweets.js), Reddit and YouTube API JSON, Avro, Parquet, MP4/MOV, MP3/WAV, PNG/JPEG/GIF, VTT/SRT, RSS, EML, HTML. Everything is parsed in your browser; nothing is uploaded.</p></div>
      <div class="mrow">${uib('m:scan', D.scanning ? 'Scanning…' : 'Scan repo mount/', { cls: 'pri', dis: D.scanning })}${uib('m:pick', 'Mount a folder…')}${uib('m:files', 'Choose files…')}${uib('m:watch', D.watch ? 'Watching every 5 s' : 'Watch off', { pressed: D.watch })}</div>
      <input type="file" id="dmfiles" multiple hidden><p class="msub">Source: ${esc(src)}${D.dir ? ` · folder <b>${esc(D.dir.name)}</b>` : ''}${D.lastScan ? ` · last scan ${D.lastScan.toLocaleTimeString()}` : ''}${D.err ? ` · <span class="tr">${esc(D.err)}</span>` : ''}</p></div>`;
    const how = K.card('Mount a folder from your machine', `<ol class="dhow"><li>Put files in <code>mount/&lt;feed-name&gt;/</code> in the repository (each sub-folder becomes a feed), or point Docker at any folder: <code>DATA_DIR=~/exports docker compose up</code>.</li><li>Serve the repo: <code>python3 -m http.server</code> or the Docker stack; this tab lists the folder and re-checks it every 5 seconds.</li><li>Or click <b>Mount a folder…</b> (Chrome and Edge) to read any folder directly; it is watched while this page is open.</li><li>Check the proposed model and mapping below, change anything, then <b>Ingest</b>. New or changed files are re-ingested automatically.</li></ol>`, { sub: 'Files you add under mount/ are ignored by git, so your data stays on your machine.' });
    const feeds = G.map(g => { const sel = view.feed === g.key, codes = Object.entries(g.codes);
      return `<div class="dfeed${sel ? ' sel' : ''}${g.ingested ? ' on' : ''}"><div class="dfh2" data-ui="m:feed" data-arg="${esc(g.key)}"><i class="ddot" style="background:${MC[g.map.model] || '#9ab'}"></i><b>${esc(g.folder)}/</b>${K.chip(g.map.model)}<span class="msub">${g.files.length > 1 ? g.files.length + ' files' : esc(g.files[0].path.split('/').pop())} · ${esc(g.fmts.join(', '))} · ${g.schemaOnly ? 'schema only' : n(g.recs.length) + ' records'} · ${esc(DF.fmtBytes(g.bytes))}</span><span class="r">${g.schemaOnly ? '' : `${pc(g.conf)} conform`}</span>${g.ingested ? K.chip('ingested', 'g') : ''}</div>
        ${sel ? feedDetail(g) : ''}</div>`; }).join('');
    const flist = files.length ? K.tbl(['File', 'Detected', 'Kind', 'Size', 'Notes'], files.sort((a, b) => a.path.localeCompare(b.path)).map(f => { const p = f.parsed || {}; return `<tr data-ui="m:file" data-arg="${esc(f.path)}" class="${view.file === f.path ? 'sel' : ''}"><td class="mono">${esc(f.path)}</td><td>${K.chip(p.format || '…')}</td><td>${esc(p.kind || '')}</td><td class="r">${esc(p.sizeH || DF.fmtBytes(f.size || 0))}</td><td>${(p.warnings || []).map(w => `<span class="tr">${esc(w)}</span>`).join('<span class="tr">; </span>')}${p.encoding && p.encoding !== 'utf-8' ? (p.warnings && p.warnings.length ? ' ' : '') + K.chip(p.encoding, 'a') : ''}</td></tr>`; }), { cls: 'click' }) : '<p class="msub">No files yet. Scan the repo folder, mount one, or drop files above.</p>';
    const fd = view.file && D.files.get(view.file), fdet = fd ? K.card(esc(fd.path), `<pre class="mcon dpay">${esc(JSON.stringify(Object.fromEntries(Object.entries(fd.parsed || {}).filter(([k]) => !['records', 'preview', 'blob'].includes(k))), null, 2).slice(0, 2400))}</pre>${fd.parsed && fd.parsed.preview ? `<p class="msub">Preview</p><pre class="mcon dpay">${esc(fd.parsed.preview.slice(0, 1200))}</pre>` : ''}`, { sub: 'What the parser found in the file.' }) : '';
    return `${head}${G.length ? K.card('Proposed feeds', feeds, { cls: 'wide', sub: 'Files are grouped by folder and record shape. Each group gets a proposed canonical model and mapping. Click one to review and ingest.', right: G.some(g => !g.ingested && !g.schemaOnly) ? uib('m:ingestall', 'Ingest all', { cls: 'sm pri' }) : '' }) : how}${K.card('Files', flist, { cls: 'wide', sub: `${files.length} file${files.length === 1 ? '' : 's'}. Click one to see what was parsed.` })}${fdet || (G.length ? how : '')}`;
  }
  function feedDetail(g) {
    const canon = DF.CANON[g.map.model], paths = g.stats.map(x => x.path).filter(p => !/\[\d+ objects\]/.test(p));
    const rows = Object.entries(canon.fields).map(([f, d]) => { const m = g.map.map[f] || {}, cur = m.tf === 'const' ? '=' + m.value : m.from || '';
      const opts = [['', '(not mapped)'], ...(m.tf === 'const' ? [['=' + m.value, `constant "${m.value}"`]] : []), ...paths.map(p => [p, p])], ex = g.res[0] && g.res[0].row[f];
      return `<tr><td><b>${esc(f)}</b>${d.req ? '<sup>req</sup>' : ''}</td><td><select data-mmap="${esc(g.key)}" data-f="${esc(f)}" data-k="from">${opts.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></td><td><select data-mmap="${esc(g.key)}" data-f="${esc(f)}" data-k="tf">${Object.entries(DF.TRANSFORMS).map(([v, t]) => `<option value="${v}"${v === (m.tf || 'none') ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></td><td>${m.conf != null ? pc(m.conf) : ''}</td><td class="mono">${ex == null ? '<span class="msub">null</span>' : esc(String(ex).slice(0, 40))}</td></tr>`; });
    const codes = Object.entries(g.codes);
    return `<div class="dfb2"><div class="mrow"><label class="ms"><span>Model</span><select data-mmap="${esc(g.key)}" data-f="__model">${Object.entries(DF.CANON).map(([k, v]) => `<option value="${k}"${k === g.map.model ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label><span class="msub">auto-config confidence ${pc(g.auto.conf)}${g.auto.why ? ' · ' + esc(g.auto.why) : ''}</span></div>
      ${g.schemaOnly ? `<p class="msub">This file holds a schema but no rows the browser can decode (${esc(g.fmts.join(', '))}). Its fields are listed in the file details; use it to check a contract, or export rows as JSON or CSV.</p>` : K.tbl(['Field', 'From', 'Transform', 'Confidence', 'First record'], rows, { cls: 'dmap' })}
      ${codes.length ? `<div class="mrow chips">${codes.map(([c, k]) => K.chip(`${c} ×${k}`, 'r')).join('')}</div>` : ''}
      <div class="mrow">${g.schemaOnly ? '' : g.ingested ? uib('m:ingest', 'Re-ingest', { arg: g.key, cls: 'sm' }) + uib('m:unmount', 'Remove from the lake', { arg: g.key, cls: 'sm' }) + uib('m:open', 'Open as a source', { arg: g.key, cls: 'sm' }) : uib('m:ingest', `Ingest as source ${esc(g.id)}`, { arg: g.key, cls: 'sm pri' })}${uib('m:reset', 'Reset to auto-config', { arg: g.key, cls: 'sm' })}</div></div>`;
  }

  // ------------------------------------------------------------ auto-config
  function fmtTab(M) {
    const rows = M.sources.filter(s => !(s.id === 'youtube' && s.blocked)).map(s => { const p = S().propose(s.id), ch = Object.entries(p.map).filter(([f, m]) => { const b = s.map.map[f]; return !b || b.from !== m.from || b.tf !== m.tf; });
      return `<tr class="${ch.length ? 'warn' : ''}"><td>${esc(s.id)}</td><td>${K.chip(s.model)}</td><td class="r">${pc(p.conf)}</td><td class="r">${pc(s.conf)}</td><td>${ch.length ? ch.map(([f, m]) => { const b = s.map.map[f]; return `<div class="ddiff"><b>${esc(f)}</b> <s>${esc(b ? `${b.from || b.value} · ${DF.TRANSFORMS[b.tf] || b.tf}` : 'unmapped')}</s> → ${esc(`${m.from || m.value} · ${DF.TRANSFORMS[m.tf] || m.tf}`)}</div>`; }).join('') : '<span class="msub">matches the current mapping</span>'}</td><td>${ch.length ? K.btn('auto:' + s.id, 'Apply', { cls: 'sm pri' }) : ''}</td></tr>`; });
    const tf = Object.entries(DF.TRANSFORMS).map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td>${esc(v)}</td></tr>`);
    return `<div class="mlh"><h2>Auto-config</h2><p>For every source the latest payloads are profiled field by field (types, timestamp and number notation, encodings, languages, ids), matched against the canonical models with a synonym table and suffix heuristics, and turned into a mapping with transforms. Below: what auto-config would change now, compared with what is running.</p></div>
      ${K.card('Proposals', K.tbl(['Source', 'Model', 'Confidence', 'Conforming now', 'Proposed changes', ''], rows), { cls: 'wide', right: K.btn('autoall', 'Apply all', { cls: 'sm' }) })}
      <div class="mgrid2">${K.card('Canonical models', Object.entries(DF.CANON).map(([k, c]) => `<p><b>${esc(c.label)}</b> <span class="msub">key ${esc(c.key)}</span><br>${Object.entries(c.fields).map(([f, d]) => `<code>${esc(f)}${d.req ? '*' : ''}</code>`).join(' ')}</p>`).join(''), { sub: '* required. A record missing a required field or failing a transform goes to quarantine.' })}${K.card('Transforms', K.tbl(['Id', 'Meaning'], tf))}</div>`;
  }

  // ------------------------------------------------------------ consistency across platforms
  function consTab(M) {
    const soc = M.sources.filter(s => s.model === 'social_post' && s.last), F = Object.keys(DF.CANON.social_post.fields);
    const cell = (s, f) => { const out = s.last.out, m = s.map.map[f]; if (!out.length) return '<td></td>'; const fill = out.filter(o => o.row[f] != null).length / out.length, err = out.some(o => o.errs.some(e => e.f === f)), cls = err ? 'r' : !m ? 'n' : fill < .5 ? 'a' : 'g';
      return `<td class="dcell ${cls}" title="${esc(m ? `${m.from || m.value} · ${DF.TRANSFORMS[m.tf] || m.tf}` : 'not mapped')}">${m ? pc(fill) : '—'}<span>${esc(m ? (m.tf || '').replace(/^(ts|num|lang):/, '') : '')}</span></td>`; };
    const matrix = K.tbl(['Source', ...F.map(f => esc(f))], soc.map(s => `<tr><td>${esc(s.id)}</td>${F.map(f => cell(s, f)).join('')}</tr>`), { cls: 'dmx' });
    const all = M.sources.filter(s => s.last && s.last.out.length), ts = all.map(s => { const f = Object.entries(DF.CANON[s.model].fields).find(([, d]) => d.t === 'timestamp'); if (!f) return null; const m = s.map.map[f[0]] || {}, raw = s.last.raw[0] ? DF.get(s.last.raw[0], (m.from || '').split('+')[0].trim()) : null, out = s.last.out[0] && s.last.out[0].row[f[0]], bad = s.last.out.some(o => o.errs.some(e => e.f === f[0]));
      return `<tr class="${bad ? 'bad' : ''}"><td>${esc(s.id)}</td><td class="mono">${esc(m.from || '—')}</td><td class="mono">${esc(String(raw ?? '').slice(0, 30))}</td><td>${esc(DF.TRANSFORMS[m.tf] || m.tf || '')}</td><td class="mono">${esc(String(out ?? '—'))}</td></tr>`; }).filter(Boolean);
    const langs = {}; soc.forEach(s => s.last.out.forEach(o => { const l = o.row.lang; if (l) langs[l] = (langs[l] || 0) + 1; }));
    const eng = ['likes', 'shares', 'replies', 'views'].map(f => [f, soc.map(s => { const v = s.last.out.map(o => o.row[f]).filter(x => x != null); return [s.platform, v.length ? v.reduce((a, b) => a + b, 0) / v.length : null]; })]);
    return `<div class="mlh"><h2>Consistency across platforms</h2><p>The same canonical field has to mean the same thing everywhere: one time zone, one number notation, one language code standard, the same engagement counters. Cells show the share of records with a value; red cells have parse errors, amber ones are mostly empty, grey ones are not mapped.</p></div>
      ${K.card('Social posts · field coverage by platform', matrix, { cls: 'wide' })}
      ${K.card('Timestamps → UTC', K.tbl(['Source', 'Path', 'As sent', 'Interpreted as', 'Stored (UTC)'], ts), { cls: 'wide', sub: 'Every source sends time differently: ISO with Z, ISO with offsets, no offset, epoch seconds, milliseconds, microseconds, RFC 2822.' })}
      <div class="mgrid2">${K.card('Engagement per post (mean)', K.tbl(['Metric', ...soc.map(s => esc(s.platform))], eng.map(([f, r]) => `<tr><td>${f}</td>${r.map(([, v]) => `<td class="r">${v == null ? '<span class="tr">none</span>' : big(v)}</td>`).join('')}</tr>`)), { sub: 'A platform with "none" makes cross-platform totals under-count.' })}${K.card('Languages (BCP-47)', `<div class="mrow chips">${Object.entries(langs).sort((a, b) => b[1] - a[1]).map(([l, k]) => K.chip(`${l} ${k}`, /^[a-z]{2,3}(-[A-Z]{2})?$/.test(l) ? '' : 'r')).join('')}</div>`, { sub: 'Normalised to ISO 639 language plus optional region.' })}</div>`;
  }

  // ------------------------------------------------------------ lake
  function lakeTab(M) {
    const z = view.zone, T = M.tables.filter(t => z === 'all' || t.zone === z);
    const rows = T.map(t => { const bad = t.small > .4 || t.dupes > 5 || t.pii > 0 || t.moj > 1 || t.gaps;
      const acts = [K.btn('lake:compact:' + t.id, t.compactT ? 'Compacting…' : 'Compact', { cls: 'sm', dis: !!t.compactT }), t.zone !== 'bronze' ? K.btn('lake:dedupe:' + t.id, 'Dedupe', { cls: 'sm' }) : '', t.zone !== 'bronze' ? K.btn('lake:rebuild:' + t.id, 'Rebuild', { cls: 'sm' }) : '', t.pii ? K.btn('lake:purge:' + t.id, 'Purge PII', { cls: 'sm pri' }) : '', K.btn('lake:tier:' + t.id, t.cold ? 'Hot tier' : 'Cold tier', { cls: 'sm' }), K.btn('lake:drop:' + t.id, 'Drop', { cls: 'sm danger' })].join('');
      return `<tr class="${bad ? 'warn' : ''}"><td>${K.chip(t.zone, { bronze: 'a', silver: '', gold: 'g' }[t.zone])} <span class="mono">${esc(t.id)}</span>${t.desc ? `<span class="msub">${esc(t.desc)}</span>` : ''}</td><td class="r">${big(t.rows)}</td><td class="r">${big(t.files)}</td><td class="r${t.small > .4 ? ' tr' : ''}">${pc(t.small)}</td><td class="r">${gb(t.gb)}</td><td class="r">${t.fresh ? t.fresh + ' min' : 'live'}</td><td class="r${t.dupes > 5 ? ' tr' : ''}">${t.zone === 'bronze' ? '—' : t.dupes.toFixed(1)}</td><td class="r${t.pii ? ' tr' : ''}">${t.pii ? big(t.pii) : '0'}</td><td>${[t.moj > 1 ? K.chip('mojibake', 'r') : '', t.gaps ? K.chip(`${t.gaps} gaps`, 'a') : '', t.cold ? K.chip('cold') : ''].join('')}</td><td class="dacts">${acts}</td></tr>`; });
    const zs = ['bronze', 'silver', 'gold'].map(zz => { const ts = M.tables.filter(t => t.zone === zz); return K.kpi(zz[0].toUpperCase() + zz.slice(1), gb(ts.reduce((a, t) => a + t.gb, 0)), { sub: `${ts.length} tables · ${big(ts.reduce((a, t) => a + t.rows, 0))} rows`, warn: ts.some(t => t.small > .4 || t.dupes > 5 || t.moj > 1), bad: ts.some(t => t.pii > 0) }); });
    return `<div class="mkg">${zs.join('')}${K.kpi('Small files', big(M.tables.reduce((a, t) => a + t.files * t.small, 0)), { sub: 'under 1 MB, lake-wide', warn: M.tables.some(t => t.small > .4) })}</div>
      ${K.card('Tables', `${K.seg('dz', z, [['all', 'All'], ['bronze', 'Bronze'], ['silver', 'Silver'], ['gold', 'Gold']], 'Zone')}${K.tbl(['Table', 'Rows', 'Files', 'Small', 'Size', 'Fresh', 'Dupes / 1k', 'PII rows', '', ''], rows, { cls: 'dlake' })}`, { cls: 'wide', sub: 'Iceberg tables on object storage. Bronze keeps raw payloads (replayable), silver holds one table per canonical model, gold the data products.' })}`;
  }

  // ------------------------------------------------------------ quality
  function qualTab(M) {
    const F = M.findings, sv = { high: 0, med: 1, low: 2 }, list = [...F].sort((a, b) => sv[a.sev] - sv[b.sev]);
    const rows = list.map(f => `<tr class="${f.sev === 'high' ? 'bad' : ''}"><td>${st(f.sev)}</td><td class="mono">${esc(f.where)}</td><td>${esc(f.check.replace(/_/g, ' '))}</td><td>${esc(f.msg)}</td><td>${f.fix.map(([a, v]) => K.btn(a, fixLabel(a, v), { arg: v, cls: 'sm' })).join('')}</td></tr>`);
    const q = M.sources.filter(s => s.quarantine > 0.5).sort((a, b) => b.quarantine - a.quarantine).map(s => `<tr><td>${esc(s.id)}</td><td class="r">${big(s.quarantine)}</td><td>${s.last ? Object.keys(s.last.codes).map(c => K.chip(c, 'r')).join('') : ''}</td><td>${K.btn('src:replay:' + s.id, 'Replay', { cls: 'sm', dis: s.conf < .97 })}</td></tr>`);
    const log = M.log.slice(-60).reverse().map(l => `<div class="dl ${l.lvl}"><time>${l.t}</time><b>${esc(l.src)}</b> ${esc(l.msg)}</div>`).join('');
    const checks = [['conformance', 'Records conform to the canonical model'], ['schema_drift', 'Mapped paths still sent'], ['new_fields', 'New paths in payloads'], ['duplicates', 'Duplicate keys in batches and silver'], ['freshness', 'Data within the source SLA'], ['timestamps', 'Timestamps normalise to UTC'], ['cross_platform', 'Engagement comparable across platforms'], ['pii', 'No PII in gold, redaction on'], ['encoding', 'No mojibake in silver'], ['small_files', 'Small-file share under 40%'], ['completeness', 'Gold inputs complete'], ['quota', 'API quota lasts the day']].map(([c, d]) => { const k = F.filter(f => f.check === c).length; return `<li class="${k ? 'bad' : ''}">${k ? K.chip(String(k), 'r') : K.chip('pass', 'g')} ${esc(d)}</li>`; }).join('');
    return `${K.card('Findings', rows.length ? K.tbl(['Severity', 'Where', 'Check', 'Detail', 'Fix'], rows) : '<p class="msub">Every check passes.</p>', { cls: 'wide', sub: 'Checks run every minute on the sampled records of every source and on every lake table.' })}
      <div class="mgrid2">${K.card('Checks', `<ul class="dchk">${checks}</ul>`)}${K.card('Quarantine', q.length ? K.tbl(['Source', 'Rows', 'Why', ''], q) : '<p class="msub">Empty.</p>', { sub: 'Rejected records stay in bronze; replay them once the source is fixed.' })}</div>${K.card('Pipeline log', `<div class="dlog">${log}</div>`, { cls: 'wide' })}`;
  }
  const fixLabel = (a, v) => a.startsWith('auto:') ? 'Re-run auto-config' : a.startsWith('lake:') ? a.split(':')[1][0].toUpperCase() + a.split(':')[1].slice(1) : a.startsWith('cfg:') ? `${a.split(':')[2]} → ${v}` : a;

  const agentsTab = () => window.DataAgents ? `<div class="mlh"><h2>Agent loops</h2><p>Eight agents keep formats consistent across platforms, the lake clean and the production feature set honest. Each one reads what the checks measure on real sampled records, proposes a change with the reason, and in <b>auto</b> applies it, waits for the next batches and undoes it if conformance did not recover. Purging data from gold always waits for a human; dropping tables, relaxing contracts and adding API keys are never automated.</p></div>${DataAgents.loops.render(K)}` : '<p class="msub">Loading…</p>';
  const simTab = () => window.DataAgents ? `<div class="mlh"><h2>Simulate</h2><p>Break the sources the way real platforms break: renamed fields, new timestamp units, compact numbers, encoding changes, scanned PDFs, new video codecs, retry storms, surges, backfills, redaction switched off. Inject now or later, stack them, or run a game day. Nothing here is graded.</p></div>${DataAgents.sim.render(K)}` : '<p class="msub">Loading…</p>';
  const FU = () => window.DataFeatUI, wait = '<p class="msub">Loading…</p>';
  let worldP = null; const worldTab = () => '<div class="dworld" id="dworld"><p class="dwload">Loading the data world…</p></div>';
  function mountWorld() { const host = pane.querySelector('#dworld'); if (!host || host.dataset.on) return; host.dataset.on = 1;
    worldP = worldP || import('./world.js'); worldP.then(m => { if (host.isConnected) m.mount(host); }).catch(e => { host.innerHTML = `<p class="dwload">The 3D world could not start here (${esc(e.message || e)}). The other tabs work without it.</p>`; }); }
  const R = { world: worldTab, overview, src: sources, mount: mountTab, fmt: fmtTab, cons: consTab, lake: lakeTab, qual: qualTab, explore: M => FU() ? FU().explore(K, M) : wait, feat: M => FU() ? FU().features(K, M) : wait, lab: M => FU() ? FU().lab(K, M) : wait, agents: agentsTab, sim: simTab };
  function badge(M, t) {
    if (t === 'src') return M.sources.some(s => stOf(s) !== 'ok');
    if (t === 'qual') return M.findings.some(f => f.sev === 'high');
    if (t === 'lake') return M.tables.some(t => t.small > .4 || t.dupes > 5 || t.pii > 0 || t.moj > 1);
    if (t === 'cons') return M.findings.some(f => f.check === 'cross_platform' || f.check === 'timestamps');
    if (t === 'agents') return !!(window.DataAgents && DataAgents.loops.waiting());
    if (t === 'feat') return !!(FU() && FU().badge('feat'));
    return false;
  }
  function topbar(M) {
    root.querySelector('#datclock').textContent = S().now();
    root.querySelectorAll('[data-dsp]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.dsp === (M.running ? M.speed : 0))));
    const pg = root.querySelector('#datpage'), s = M.scen && S().SC[M.scen]; let h;
    if (M.resolved) { const r = M.resolved; h = `<div class="mpm"><div class="mpg g-${r.grade}">${r.grade}</div><div><b>Resolved: ${esc(r.name)}</b> in ${r.mins} min · ${r.acts.length} actions${r.harm ? ` · <span class="tr">${r.harm} harmful</span>` : ''}<p><b>Root cause.</b> ${esc(r.root)}</p><p><b>Ideal response.</b> ${esc(r.ideal)}</p><ol>${r.acts.map(x => `<li class="v-${x.v}"><time>${x.t}</time>${esc(x.label)} <em>${x.v}</em></li>`).join('')}</ol></div></div>`; }
    else if (s) h = `<div class="mpp"><b>PAGE · ${esc(s.name)}.</b> ${esc(s.page)}${view.hint ? `<p class="mhint">${esc(view.hint)}</p>` : ''}</div><button type="button" class="sm" data-ui="hint">Hint</button>`;
    else h = `<div class="mpq"><b>QUIET DAY.</b> Fifteen sources flowing into the lake. Mount your own data, or break something.</div>`;
    if (pg.dataset.h !== h) { pg.innerHTML = h; pg.dataset.h = h; }
    root.querySelectorAll('.mlnav [data-tab]').forEach(b => b.classList.toggle('alert', badge(M, b.dataset.tab)));
  }
  function render(force) {
    const M = S().M; if (!root || root.hidden) return; topbar(M);
    const a = document.activeElement; if (!force && (down || (a && pane.contains(a) && /^(SELECT|INPUT|TEXTAREA)$/.test(a.tagName)))) return;
    const t = performance.now(); if (!force && t - lastT < (tab === 'fmt' || tab === 'mount' ? 1500 : /^(explore|feat|lab)$/.test(tab) ? 2000 : 300)) return; lastT = t;
    const html = R[tab](M); if (html === lastHtml) return; lastHtml = html;
    const sc = pane.scrollTop, keep = window.Loops ? Loops.keep(pane) : () => {}; pane.innerHTML = `<div class="mpi${fadeNext ? ' fade' : ''}">${html}</div>`; fadeNext = false; keep(); pane.scrollTop = sc;
    pane.classList.toggle('isworld', tab === 'world'); if (tab === 'world') mountWorld();
  }
  function go(t) { tab = t; fadeNext = true; lastHtml = ''; root.querySelectorAll('.mlnav [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t))); if (t === 'mount') initMount(); render(true); pane.scrollTop = 0; requestAnimationFrame(() => { pane.scrollTop = 0; }); }
  function initMount() { if (mountInit || !DM()) return; mountInit = true; DM().scanServer(); DM().setWatch(true); }
  function uiAct(a, arg) {
    const M = S().M, D = DM();
    if (a.startsWith('go:')) return go(a.slice(3));
    if (a === 'hint') view.hint = S().hint();
    else if (a === 'src') { view.src = arg; if (tab !== 'src') return go('src'); pane.scrollTop = 0; }
    else if (a === 'm:scan') D.scanServer();
    else if (a === 'm:pick') D.pickFolder();
    else if (a === 'm:files') return root.querySelector('#dmfiles').click();
    else if (a === 'm:watch') D.setWatch(!D.S.watch);
    else if (a === 'm:feed') view.feed = view.feed === arg ? null : arg;
    else if (a === 'm:file') view.file = view.file === arg ? null : arg;
    else if (a === 'm:ingest') { const s = D.ingest(arg); if (s) view.src = s.id; }
    else if (a === 'm:ingestall') D.groups().filter(g => !g.ingested && !g.schemaOnly).forEach(g => D.ingest(g.key));
    else if (a === 'm:unmount') D.unmount(arg);
    else if (a === 'm:open') { view.src = D.S.ingested[arg]; return go('src'); }
    else if (a === 'm:reset') { delete D.S.maps[arg]; }
    lastHtml = ''; render(true);
  }
  function mount(el) {
    K = MLDeck.kit; root = el;
    const groups = {}; Object.entries(S().SC).forEach(([k, s]) => (groups[s.group] = groups[s.group] || []).push([k, s.name]));
    el.innerHTML = `<div class="mlbar"><div class="mlt"><b>DATA DECK</b><span>ingestion · formats · consistency · lake</span></div>
      <div class="mlctl"><label class="sr" for="datscen">Data incident</label><select id="datscen"><option value="">Quiet day (no incident)</option>${Object.entries(groups).map(([g, a]) => `<optgroup label="${g}">${a.map(([k, nm]) => `<option value="${k}">${K.esc(nm)}</option>`).join('')}</optgroup>`).join('')}</select>
      <button type="button" id="datgo" class="mgo">Start</button><button type="button" id="datrand">Surprise me</button>
      <div class="mseg" role="group" aria-label="Speed"><button type="button" data-dsp="0">Pause</button><button type="button" data-dsp="1">1×</button><button type="button" data-dsp="3">3×</button><button type="button" data-dsp="10">10×</button></div><span id="datclock" class="mclock">09:00</span></div></div>
      <div class="mlpage" id="datpage"></div>
      <nav class="mlnav" role="tablist" aria-label="DATA deck">${TABS.map(([k, nm, d]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}">${K.ico(d)}<span>${nm}</span></button>`).join('')}</nav>
      <div class="mlpane" id="datpane" role="tabpanel"></div>`;
    pane = el.querySelector('#datpane');
    el.querySelector('#datgo').onclick = () => { view.hint = null; S().start(el.querySelector('#datscen').value || null); lastHtml = ''; render(true); };
    el.querySelector('#datrand').onclick = () => { const k = Object.keys(S().SC); el.querySelector('#datscen').value = k[Math.floor(Math.random() * k.length)]; el.querySelector('#datgo').click(); };
    el.querySelectorAll('[data-dsp]').forEach(b => b.onclick = () => S().setSpeed(+b.dataset.dsp));
    el.querySelector('.mlnav').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); });
    el.querySelector('.mlnav').addEventListener('keydown', e => { if (!/Arrow(Up|Down|Left|Right)/.test(e.key)) return; const bs = [...el.querySelectorAll('.mlnav [data-tab]')], i = bs.findIndex(b => b.dataset.tab === tab), nx = bs[(i + (/Down|Right/.test(e.key) ? 1 : -1) + bs.length) % bs.length]; e.preventDefault(); go(nx.dataset.tab); nx.focus(); });
    el.addEventListener('pointerdown', () => down = true); addEventListener('pointerup', () => setTimeout(() => down = false, 60));
    el.addEventListener('click', e => {
      const fu = e.target.closest('[data-fui]'); if (fu && FU()) { pane.querySelectorAll('[data-touched]').forEach(x => delete x.dataset.touched); FU().ui(fu.dataset.fui, fu.dataset.arg); lastHtml = ''; render(true); return; }
      const b0 = e.target.closest('button[data-loop],button[data-sim]'); if (b0) { if (b0.dataset.loop) DataAgents.loops.ui(b0.dataset.loop, b0.dataset.arg); else DataAgents.sim.ui(b0.dataset.sim, b0.dataset.arg); lastHtml = ''; render(true); return; }
      const z = e.target.closest('button[data-act="dz"]'); if (z) { view.zone = z.dataset.arg; lastHtml = ''; render(true); return; }
      const u = e.target.closest('[data-ui]'); if (u && !e.target.closest('select')) { uiAct(u.dataset.ui, u.dataset.arg); return; }
      const b = e.target.closest('button[data-act]'); if (b) { const a = b.dataset.act; if (a === 'autoall') S().M.sources.forEach(s => !(s.id === 'youtube' && s.blocked) && S().act('auto:' + s.id)); else S().act(a, b.dataset.arg); lastHtml = ''; setTimeout(() => render(true), 0); return; }
      const g = e.target.closest('[data-go]'); if (g) { go(g.dataset.go); return; }
      const r = e.target.closest('[data-src]'); if (r) { uiAct('src', r.dataset.src); }
    });
    el.addEventListener('change', e => { const t = e.target;
      if (t.matches('select[data-fsel]') && FU()) { FU().sel(t.dataset.fsel, t.value); t.blur(); lastHtml = ''; render(true); return; }
      if (t.matches('input[type=file][data-fload]')) return;
      const ff = t.closest('form[data-fform]'); if (ff && FU()) { if (FU().formChange(ff.dataset.fform, Object.fromEntries(new FormData(ff)))) { ff.querySelectorAll('[data-touched]').forEach(x => delete x.dataset.touched); t.blur(); lastHtml = ''; render(true); } return; }
      if (t.matches('#dmfiles')) { DM().addFiles([...t.files]); t.value = ''; return; }
      if (t.matches('select[data-map]')) { const s = S().S(t.dataset.map), f = t.dataset.f, cur = s.map.map[f] || {}, v = t.value; let m;
        if (t.dataset.k === 'tf') m = { from: cur.from, tf: v, value: cur.value }; else if (v === '') m = null; else if (v.startsWith('=')) m = { from: null, tf: 'const', value: v.slice(1) }; else { const stt = s.last.stats.find(x => x.path === v); m = { from: v, tf: cur.from === v ? cur.tf : (stt ? DF.propose([stt], { model: s.model }).map[f]?.tf : null) || cur.tf || 'str' }; }
        S().act('map:' + s.id, JSON.stringify({ [f]: m })); }
      else if (t.matches('select[data-mmap]')) { const k = t.dataset.mmap, f = t.dataset.f; if (f === '__model') DM().setMap(k, '__model', t.value); else { const g = DM().groups().find(x => x.key === k), cur = g.map.map[f] || {}; if (t.dataset.k === 'tf') DM().setMap(k, f, cur.tf === 'const' ? '=' + cur.value : cur.from || '', t.value); else DM().setMap(k, f, t.value); } }
      else if (t.matches('select[data-ui-sel]')) { view.src = t.value; }
      else if (t.matches('select[data-act]')) { if (t.value !== '') S().act(t.dataset.act, t.value); }
      else if (t.matches('form[data-simform] *')) return;
      else return; t.blur(); lastHtml = ''; render(true); });
    el.addEventListener('submit', e => { const ff = e.target.closest('form[data-fform]'); if (ff && FU()) { e.preventDefault(); const data = Object.fromEntries(new FormData(ff)); ff.querySelectorAll('[data-touched]').forEach(x => delete x.dataset.touched); FU().form(ff.dataset.fform, data); if (document.activeElement && pane.contains(document.activeElement)) document.activeElement.blur(); lastHtml = ''; render(true); return; } });
    el.addEventListener('submit', e => { const f = e.target.closest('form[data-simform]'); if (!f) return; e.preventDefault(); DataAgents.sim.ui('inject', f.dataset.simform, Object.fromEntries(new FormData(f))); lastHtml = ''; render(true); });
    el.addEventListener('dragover', e => { const z = e.target.closest('.dzone'); if (!z) return; e.preventDefault(); z.classList.add('over'); });
    el.addEventListener('dragleave', e => { const z = e.target.closest('.dzone'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('over'); });
    el.addEventListener('drop', e => { const z = e.target.closest('.dzone'); if (!z) return; e.preventDefault(); z.classList.remove('over'); const it = e.dataTransfer.items; if (it && it.length && it[0].webkitGetAsEntry) DM().addEntries(it); else DM().addFiles([...e.dataTransfer.files]); });
    S().on(() => render()); if (DM()) DM().on(() => { if (tab === 'mount' || tab === 'src') { lastHtml = ''; render(true); } });
  }
  function show(on) {
    if (!root) return; const was = !root.hidden; root.hidden = !on;
    if (on) { if (!started) { started = true; S().start(null); S().setSpeed(1); } else if (!was) S().setSpeed(prevSpeed); lastHtml = ''; render(true); }
    else if (was) { prevSpeed = S().M.running ? S().M.speed : 0; S().setSpeed(0); }
  }
  window.DataDeck = { mount, show, go: t => go(t), refresh: () => { lastHtml = ''; render(true); } };
})();
