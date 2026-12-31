/* Area XVI · ML deck: Snapshots tab. Timeline of metadata snapshots by training stage, the delta each one stored,
 * the state rebuilt at any snapshot (run, config, optimizer, data cursor, weight reference, per-tensor stats),
 * a comparison of any two, a search for the first bad snapshot with the checkpoint to resume from, storage
 * accounting against saving the weights, settings and NDJSON export. window.MLSnapUI = { render, ui, sel }
 */
(() => {
  const N = () => window.MLSnap; let K;
  const V = { sel: null, follow: true, a: null, b: null, find: 'nonfinite', sess: null, lay: 'changed', sec: 'all' };
  const esc = s => K.esc(s), num = v => K.num(v);
  const SC = { data: '#58d6c9', train: '#6cf0ff', eval: '#9b8cff', ckpt: '#7ee0a1', config: '#ffc46b', event: '#ff6b7f' };
  const SN = { data: 'Data', train: 'Train', eval: 'Eval', ckpt: 'Checkpoint', config: 'Config', event: 'Event' };
  const bytes = b => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b >= 1e3 ? (b / 1e3).toFixed(1) + ' KB' : Math.round(b) + ' B';
  const fv = v => v == null ? '∅' : typeof v === 'number' ? (!isFinite(v) ? `<span class="tr">${v !== v ? 'NaN' : v > 0 ? 'Inf' : '−Inf'}</span>` : Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(3) : String(+v.toPrecision(5))) : typeof v === 'boolean' ? String(v) : esc(String(v));
  const b = (a, label, o = {}) => `<button type="button" data-sui="${esc(a)}"${o.arg != null ? ` data-arg="${esc(o.arg)}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.pressed != null ? ` aria-pressed="${!!o.pressed}"` : ''}${o.dis ? ' disabled' : ''}>${label}</button>`;
  const fsel = (name, val, opts, label) => `<label class="ms">${label ? `<span>${esc(label)}</span>` : ''}<select data-ssel="${esc(name)}">${opts.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(val) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const section = p => p.split('.')[0];
  const download = (name, text, type) => { const u = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000); };

  function timeline(s, sel) {
    const n = s.snaps.length, W = 920, top = 70, lane = 20, H = top + N().STAGES.length * lane + 22, L = 78, iw = W - L - 12, X = i => L + (n < 2 ? iw / 2 : i / (n - 1) * iw);
    let g = ''; const loss = s.snaps.map((x, i) => [i, N().state(s, i)['metrics.loss']]).filter(p => isFinite(p[1])), lo0 = Math.min(...loss.map(p => p[1])), hi0 = Math.max(...loss.map(p => p[1])), pad = Math.max(0, hi0 * .2 - (hi0 - lo0)) / 2, lo = lo0 - pad, hi = hi0 + pad;
    if (loss.length > 1) { const Y = v => 8 + (1 - (v - lo) / Math.max(1e-9, hi - lo)) * (top - 22); g += `<text x="${L - 8}" y="16" class="sxl">loss</text><text x="${L - 8}" y="30" class="sxl">${hi0.toFixed(2)}</text><text x="${L - 8}" y="${top - 12}" class="sxl">${lo0.toFixed(2)}</text><path d="${loss.map((p, k) => (k ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('')}" class="sxp"/>`; }
    s.snaps.forEach((x, i) => { if (x.stage === 'event' && /NaN\)|non-finite/.test(x.why)) g += `<line x1="${X(i)}" x2="${X(i)}" y1="4" y2="${H - 18}" class="sxnan"/>`; if (x.kf) g += `<line x1="${X(i)}" x2="${X(i)}" y1="${top - 6}" y2="${H - 18}" class="sxkf"/>`; });
    N().STAGES.forEach((st, k) => { const y = top + k * lane + lane / 2; g += `<text x="${L - 8}" y="${y + 4}" class="sxl">${SN[st]}</text><line x1="${L}" x2="${W - 12}" y1="${y}" y2="${y}" class="sxg"/>`; });
    s.snaps.forEach((x, i) => { const y = top + N().STAGES.indexOf(x.stage) * lane + lane / 2, r = Math.max(3, Math.min(8, 2 + Math.sqrt(x.bytes) / 22));
      g += `<circle cx="${X(i).toFixed(1)}" cy="${y}" r="${r.toFixed(1)}" fill="${SC[x.stage]}" class="sxd${i === sel ? ' on' : ''}${x.kf ? ' kf' : ''}" data-sui="pick" data-arg="${i}"><title>#${i} ${SN[x.stage]} · step ${x.step} · ${x.kf ? 'keyframe' : 'delta'} ${bytes(x.bytes)} · ${esc(x.why)}</title></circle>`; });
    if (n) g += `<text x="${L}" y="${H - 4}" class="sxl l">#0 · step ${num(s.snaps[0].step)}</text><text x="${W - 12}" y="${H - 4}" class="sxl">#${n - 1} · step ${num(s.snaps[n - 1].step)}</text>`;
    return `<div class="sxtw"><svg class="sxt" viewBox="0 0 ${W} ${H}" role="img" aria-label="Snapshot timeline by stage">${g}</svg></div>`;
  }
  function render(k, M) { K = k; const Sn = N(); if (!Sn) return '<p class="msub">Loading…</p>';
    const all = Sn.S.sessions, s = (V.sess && Sn.sess(V.sess)) || Sn.cur(); if (!s || !s.snaps.length) return '<p class="msub">Waiting for the first snapshot (the run must be ticking).</p>';
    const n = s.snaps.length; if (V.follow || V.sel == null || V.sel >= n) V.sel = n - 1; const i = V.sel, x = s.snaps[i], st = Sn.state(s, i), pst = i ? Sn.state(s, i - 1) : {}, z = Sn.sizes(s.id), cfg = Sn.S.cfg, live = s === Sn.cur();
    const head = `<div class="mlh"><h2>Snapshots</h2><p>Every stage of the training loop leaves a snapshot of its metadata: the data cursor, each block of training steps, evaluations, checkpoint writes, config changes and events. Weights are never copied: a snapshot points to the checkpoint that holds them. Each snapshot stores only what changed since the one before; a keyframe every ${cfg.keyEvery} holds the full state, and any snapshot is rebuilt by replaying deltas from its keyframe.</p></div>`;
    const kp = `<div class="mkg sxk">${K.kpi('Snapshots', num(n), { sub: `${z.kf} keyframe${z.kf === 1 ? '' : 's'}${z.dropped ? ` · ${num(z.dropped)} rolled off` : ''}` })}${K.kpi('Stored', bytes(z.stored), { sub: `${z.paths} tracked fields` })}${K.kpi('Avg delta', bytes(z.avgDelta), { sub: `kf ${bytes(z.fullEach)} · ${z.fullEach ? (z.fullEach / Math.max(1, z.avgDelta)).toFixed(1) : '–'}× less` })}${K.kpi('Without deltas', bytes(z.asFull), { sub: `saves ${z.asFull ? K.pct(1 - z.stored / z.asFull, 0) : '–'}` })}${K.kpi('Weights equiv.', bytes(z.asWeights), { sub: `${bytes(Sn.CKPT_BYTES)} / copy · unstored` })}${K.kpi('Model', `${(Sn.PARAMS / 1e6).toFixed(0)}M params`, { sub: `${Sn.TENSORS.length} tensors · bf16 + Adam` })}</div>`;
    const ctl = `<div class="mrow sxc">${fsel('sess', s.id, all.slice().reverse().map(q => [q.id, `${q.id} · ${q.scen} · ${q.snaps.length} snapshots${q === Sn.cur() ? ' (live)' : ''}`]), 'Session')}${fsel('every', cfg.every, [[200, '200 steps'], [400, '400 steps'], [1000, '1,000 steps'], [2000, '2,000 steps']], 'Train snapshot every')}${fsel('keyEvery', cfg.keyEvery, [[5, '5'], [10, '10'], [20, '20'], [50, '50']], 'Keyframe every')}${fsel('thr', cfg.thr, [[0, 'exact'], [.001, '0.1%'], [.01, '1%'], [.05, '5%']], 'Record a number when it moves')}${fsel('maxSnaps', cfg.maxSnaps, [[200, '200'], [600, '600'], [1500, '1,500']], 'Keep last')}
      ${b('follow', 'Follow latest', { pressed: V.follow, cls: 'mtog' })}${live ? b('mark', 'Snapshot now', { cls: 'sm' }) : ''}${b('ndjson', 'Export log (NDJSON)', { cls: 'sm' })}${b('state', 'Export this state (JSON)', { cls: 'sm' })}${live ? b('clear', 'Clear log', { cls: 'sm danger' }) : ''}</div>`;
    const stageCounts = Sn.STAGES.map(k => `<span class="sxs"><i style="background:${SC[k]}"></i>${SN[k]} ${z.byStage[k]}</span>`).join('');
    // delta of the selected snapshot
    const dl = Object.entries(x.d), drows = (x.kf ? [] : dl).map(([p, v]) => { const o = pst[p], nv = st[p], rel = typeof o === 'number' && typeof nv === 'number' && isFinite(o) && isFinite(nv) && o ? (nv - o) / Math.abs(o) : null; return `<tr><td class="mono">${esc(p)}</td><td class="num">${fv(o)}</td><td class="num">${fv(nv)}</td><td class="num">${rel == null ? '' : (rel >= 0 ? '+' : '') + (rel * 100).toFixed(1) + '%'}</td></tr>`; });
    const bySec = {}; dl.forEach(([p]) => bySec[section(p)] = (bySec[section(p)] || 0) + 1);
    const insp = `<div class="sxh"><b class="mono">#${i}</b>${K.chip(SN[x.stage], '')}<span style="color:${SC[x.stage]}">●</span><span>step ${num(x.step)} · ${esc(x.clock)}</span>${K.chip(x.kf ? 'keyframe' : 'delta', x.kf ? 'v' : 'c')}<span class="msub">${bytes(x.bytes)} · ${dl.length} field${dl.length === 1 ? '' : 's'}${x.rm && x.rm.length ? ` · ${x.rm.length} removed` : ''}</span>
      <span class="sxnav">${b('step', '← prev', { arg: -1, cls: 'sm', dis: i === 0 })}${b('step', 'next →', { arg: 1, cls: 'sm', dis: i === n - 1 })}${b('setA', 'Compare from here', { arg: i, cls: 'sm' })}</span></div><p>${esc(x.why)}</p>
      <p class="msub">${Object.entries(bySec).map(([k2, c]) => `${esc(k2)} ${c}`).join(' · ')}</p>
      ${x.kf ? `<p class="msub">Keyframe: every field stored (${dl.length}). Deltas after it replay on top of this.</p>` : drows.length ? `<div class="sxdl">${K.tbl(['Field', 'Before', 'After', 'Δ'], drows)}</div>` : '<p class="msub">Nothing moved past the threshold.</p>'}`;
    // rebuilt state
    const grp = sec => Object.entries(st).filter(([p]) => section(p) === sec).map(([p, v]) => `<dt>${esc(p.slice(sec.length + 1))}</dt><dd class="${p in x.d && !x.kf ? 'chg' : ''}">${fv(v)}</dd>`).join('');
    const w = st['weights.ckpt_step'] != null ? `<p>Weights for this point: <b class="mono">${esc(st['weights.uri'])}</b> · ${st['weights.shards']}/8 shards · manifest <span class="mono">${esc(st['weights.manifest'])}</span> · ${st['weights.complete'] ? K.chip('restorable', 'g') : K.chip('not restorable', 'r')}<br><span class="msub">${bytes(st['weights.bytes_not_stored'])} of weights and optimizer state live in the checkpoint; the snapshot keeps ${bytes(JSON.stringify(st).length)} of metadata. Steps since that checkpoint: ${num(st['run.step'] - st['weights.ckpt_step'])}.</span></p>` : '<p class="msub">No checkpoint yet.</p>';
    const state = `${w}<div class="sxg2">${['run', 'config', 'metrics', 'optim', 'data'].map(sec => `<div><h4 class="sxh4">${sec}</h4><dl class="sxdlist">${grp(sec)}</dl></div>`).join('')}</div>`;
    // layers
    const Ls = Sn.layersOf(st), Lp = i ? Sn.layersOf(pst) : null, lrows = Ls.map((l, j) => ({ l, p: Lp && Lp[j], chg: !Lp || Lp[j].fp !== l.fp })).filter(o => V.lay === 'all' || (V.lay === 'changed' ? o.chg || !isFinite(o.l.wnorm) : V.lay === 'flags' ? (!isFinite(o.l.wnorm) || o.l.update > 1e-2 || o.l.nonfinite) : true));
    const lt = K.tbl(['Tensor', 'Shape', 'Params', '‖W‖', '‖∇‖', 'Update ‖ΔW‖/‖W‖', 'Non-finite', 'Fingerprint', ''], lrows.map(({ l, p, chg }) => `<tr class="${!isFinite(l.wnorm) || l.nonfinite ? 'hot' : ''}"><td class="mono">${esc(l.name)}</td><td class="mono">[${l.shape.join('×')}]</td><td class="num">${num(l.params)}</td><td class="num">${fv(l.wnorm)}</td><td class="num">${fv(l.gnorm)}</td><td class="num ${l.update > 1e-2 ? 'tr' : ''}">${l.frozen ? '<small>frozen</small>' : fv(l.update)}</td><td class="num ${l.nonfinite ? 'tr' : ''}">${l.nonfinite ? num(l.nonfinite) : 0}</td><td class="mono ${chg && p ? 'tg' : ''}">${esc(l.fp || '')}${p && !chg ? ' <small>same</small>' : ''}</td><td>${l.frozen ? K.chip('frozen', 'm') : !isFinite(l.wnorm) ? K.chip('NaN', 'r') : l.update > 1e-2 ? K.chip('large update', 'a') : ''}</td></tr>`));
    const lay = `<div class="mrow">${K.seg('x', V.lay, [['changed', 'Changed since previous'], ['flags', 'Flagged'], ['all', `All ${Ls.length}`]], 'Show').replace(/data-act="x"/g, 'data-sui="lay"')}</div>${lt}<p class="msub">Per-tensor metadata, not values: the fingerprint is a digest of the tensor's contents, so an unchanged fingerprint proves the weights did not move without storing them. ${lrows.length} of ${Ls.length} shown.</p>`;
    // compare
    const A = V.a != null && V.a < n ? V.a : Math.max(0, i - 1), B = V.b != null && V.b < n ? V.b : i, cd = Sn.diff(Sn.state(s, A), Sn.state(s, B)).filter(([p]) => V.sec === 'all' || section(p) === V.sec), opts = s.snaps.map(q => [q.i, `#${q.i} ${SN[q.stage]} · step ${q.step}`]).reverse();
    const secs = ['all', 'run', 'config', 'metrics', 'optim', 'data', 'weights', 'layers'];
    const cmp = `<div class="mrow">${fsel('a', A, opts, 'From')}${fsel('b', B, opts, 'To')}${fsel('sec', V.sec, secs.map(q => [q, q]), 'Section')}</div><p class="msub">${cd.length} field${cd.length === 1 ? '' : 's'} differ between #${A} (step ${num(s.snaps[A].step)}) and #${B} (step ${num(s.snaps[B].step)}).</p>
      <div class="sxdl">${K.tbl(['Field', `#${A}`, `#${B}`, 'Δ'], cd.slice(0, 120).map(([p, u, v, r]) => `<tr><td class="mono">${esc(p)}</td><td class="num">${fv(u)}</td><td class="num">${fv(v)}</td><td class="num">${r == null ? '' : (r >= 0 ? '+' : '') + (r * 100).toFixed(1) + '%'}</td></tr>`))}</div>${cd.length > 120 ? `<p class="msub">First 120 of ${cd.length}.</p>` : ''}`;
    // find
    const f = Sn.find(V.find, s.id), fr = !f ? '' : f.hit == null ? `<p class="msub">No snapshot in ${esc(s.id)} matches “${esc(f.label)}”.</p>` : `<dl class="sxdlist wide"><dt>First match</dt><dd>${b('pick', `#${f.hit} · ${SN[f.hitSnap.stage]} · step ${num(f.hitSnap.step)}`, { arg: f.hit, cls: 'sm' })} ${esc(f.hitSnap.why)}</dd><dt>Last healthy before it</dt><dd>${f.goodSnap ? b('pick', `#${f.good} · step ${num(f.goodSnap.step)}`, { arg: f.good, cls: 'sm' }) : 'none in this session'}</dd>
      <dt>Restore from</dt><dd>${f.ck ? (() => { const liveCk = live ? M.run.ckpts.find(c => c.step === f.ck.step) : null, canRes = liveCk && !liveCk.gone && liveCk.shards === 8 && !liveCk.nan; return `checkpoint step ${num(f.ck.step)} <span class="mono">${esc(f.ck.uri)}</span> · manifest ${esc(f.ck.manifest)} ${canRes ? K.btn('run:resume', `Resume from step ${num(f.ck.step)}`, { arg: f.ck.step, cls: 'sm pri' }) : liveCk && liveCk.gone ? '<span class="tr">(deleted from storage)</span>' : ''}`; })() : '<span class="tr">no complete checkpoint before the last healthy snapshot</span>'}</dd></dl>
      ${f.why.length ? `<h4 class="sxh4">What changed between them</h4><div class="sxdl">${K.tbl(['Field', 'Healthy', 'First bad'], f.why.map(([p, u, v]) => `<tr><td class="mono">${esc(p)}</td><td class="num">${fv(u)}</td><td class="num">${fv(v)}</td></tr>`))}</div>` : ''}
      ${(() => { const cfgSnaps = s.snaps.filter(q => q.stage === 'config' && q.i <= f.hit); return cfgSnaps.length ? `<p class="msub">Config changes before it: ${cfgSnaps.map(q => `#${q.i} ${esc(q.why)}`).join(' · ')}. Fix the config before resuming, or the run diverges again.</p>` : ''; })()}`;
    const findC = `<div class="mrow">${fsel('find', V.find, Object.entries(Sn.FIND).map(([k2, v]) => [k2, v[0]]), 'Find the')}</div>${fr}`;
    return `${head}${kp}${K.card('Timeline', ctl + `<div class="sxleg">${stageCounts}<span class="msub">dot size = bytes stored · tall line = keyframe · red line = NaN</span></div>` + timeline(s, i), { cls: 'wide' })}
      <div class="mgrid2">${K.card('Snapshot', insp)}${K.card('Rebuilt state', state, { sub: `Replayed from keyframe #${(() => { let q = i; while (q > 0 && !s.snaps[q].kf) q--; return q; })()} through #${i}. Highlighted: stored in this snapshot.` })}</div>
      ${K.card('Tensors at this snapshot', lay, { cls: 'wide' })}
      <div class="mgrid2">${K.card('Find', findC, { sub: 'Search the snapshots, not the weights: the first one that went wrong, the last healthy one, and the newest complete checkpoint before it.' })}${K.card('Compare', cmp)}</div>`;
  }
  function ui(a, arg) { const Sn = N(), s = (V.sess && Sn.sess(V.sess)) || Sn.cur();
    if (a === 'pick') { V.sel = +arg; V.follow = false; V.b = +arg; }
    if (a === 'step') { V.sel = Math.max(0, Math.min(s.snaps.length - 1, V.sel + +arg)); V.follow = false; V.b = V.sel; }
    if (a === 'follow') { V.follow = !V.follow; if (V.follow) { V.a = V.b = null; } }
    if (a === 'setA') { V.a = +arg; V.follow = false; }
    if (a === 'lay') V.lay = arg;
    if (a === 'mark') Sn.act('snap:mark', 'requested from the Snapshots tab');
    if (a === 'clear') { Sn.act('snap:clear'); V.sel = null; V.a = V.b = null; V.follow = true; }
    if (a === 'ndjson') download(`${s.run}-${s.id}-snapshots.ndjson`, Sn.ndjson(s.id), 'application/x-ndjson');
    if (a === 'state') { const st = Sn.state(s, V.sel), o = {}; Object.entries(st).forEach(([p, v]) => { const ks = p.split('.'), last = ks.pop(); let c = o; ks.forEach(q => c = c[q] = c[q] || {}); c[last] = typeof v === 'number' && !isFinite(v) ? String(v) : v; }); download(`${s.run}-${s.id}-snap${V.sel}.json`, JSON.stringify({ session: s.id, snapshot: V.sel, step: s.snaps[V.sel].step, stage: s.snaps[V.sel].stage, state: o }, null, 2), 'application/json'); } }
  function sel(name, v) { const Sn = N();
    if (['every', 'keyEvery', 'thr', 'maxSnaps'].includes(name)) Sn.act('snap:cfg', { [name]: +v });
    if (name === 'sess') { V.sess = v === (Sn.cur() || {}).id ? null : v; V.sel = null; V.a = V.b = null; V.follow = !V.sess; }
    if (name === 'a') { V.a = +v; V.follow = false; } if (name === 'b') { V.b = +v; V.follow = false; }
    if (name === 'find') V.find = v; if (name === 'sec') V.sec = v; }
  window.MLSnapUI = { render, ui, sel, V };
})();
