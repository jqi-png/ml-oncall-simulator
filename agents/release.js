/* Release and change loop: ties symptoms to what changed, and guards releases.
 * observe  recent changes (deploys, config, data pipelines, routing), canary analysis, model score
 *          distributions, GPU memory slope per version, feature null rates and regional drift,
 *          training pipeline health, feature-fetch latency
 * decide   one rule per signature, each tied to the change it implicates:
 *            canary scores far from the baseline   → abort the canary
 *            canary gate failed on sticky routing  → re-run the gate on a random split, then promote if it passes
 *            memory creeping since a model deploy  → roll back the model
 *            OOMKilled right after a config change → revert that change
 *            null-rate jump after an ETL change    → revert the ETL
 *            one region drifting after a feature-view change → revert the feature view
 *            training failing on credentials       → rotate them, then retrain
 *            requests waiting on the feature store → serve features from the local cache
 *          it reports other recent changes as suspects but does not revert on a hunch
 * It is the orchestrator's commander for model and data incidents. */
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const open = S => (S.changes || []).filter(c => !c.rev);
  const find = (S, re) => open(S).find(c => re.test(c.what));
  const since = (S, c) => c.ago + (S.t - (S.sAt || S.t));
  Agents.register({
    id: 'rel', name: 'Release and change loop', short: 'Release', file: 'agents/release.js', every: 2, defaultMode: 'advise', order: 6,
    blurb: 'Correlates symptoms with recent deploys, config pushes, data-pipeline and routing changes, and guards canaries: it checks score distributions and segment mix, not just latency and errors. Commander for model and data incidents.',
    init(S) { S.rel = { mem: [], sus: [] }; },
    post(S, api) {
      const R = S.rel || (S.rel = { mem: [], sus: [] }), ok = S.pods.filter(p => p.st === 'ok');
      const avg = ok.length ? ok.reduce((a, p) => a + api.memOf(p), 0) / ok.length : 0;
      R.mem.push([S.t, avg, S.ver, S.batch]); if (R.mem.length > 40) R.mem.shift();
    },
    observe(S, api) {
      const R = S.rel, m = S.m, cv = S.canary, reg = S.reg || {};
      // GPU memory slope over the last 12 min at a fixed version and batch size
      const w = R.mem.filter(x => x[0] > S.t - 12 && x[2] === S.ver && x[3] === S.batch), slope = w.length > 5 ? (w[w.length - 1][1] - w[0][1]) / (w[w.length - 1][0] - w[0][0]) : 0;
      const oom = S.pods.filter(p => p.st === 'crash' || (p.tr || 0) > 0).length;
      const o = {
        canaryBad: !!(cv && reg[cv.ver] && reg[cv.ver].bad), canaryHold: !!(cv && cv.hold), sticky: !!(cv && cv.sticky),
        canaryBetter: !!(cv && reg[cv.ver] && reg[S.ver] && reg[cv.ver].auc >= reg[S.ver].auc && !reg[cv.ver].bad),
        slope, oom, p50: m.p50, nulls: !!S.etl, skew: !!S.skew, creds: !!S.creds, train: !!S.train, fs: m.fs, u: m.u, p99: m.p99, auc: m.auc, fresh: S.fresh,
      };
      R.sus = open(S).filter(c => c.ago < 3000).map(c => ({ id: c.id, what: c.what, who: c.who, ago: since(S, c) })).sort((a, b) => a.ago - b.ago);
      o.summary = [cv ? `canary ${cv.ver} at ${Math.round(cv.w * 100)}%${o.canaryHold ? ', gate held' : ''}` : 'no canary', `GPU memory ${slope > .02 ? '+' + slope.toFixed(2) + ' GiB/min' : 'flat'}`, `${R.sus.length} recent change${R.sus.length === 1 ? '' : 's'}`].join(' · ');
      return o;
    },
    decide(S, o, api) {
      const P = [], cv = S.canary, rev = (c, why, extra) => P.push({ key: 'rev:' + c.id, kind: 'rev', arg: c.id, verdict: 'rev:' + c.id, label: `Revert: ${c.what}`, why, verifyIn: 8, ...extra });
      if (o.canaryBad) P.push({ key: 'abort:' + cv.ver, kind: 'rollback', verdict: 'rollback', label: `Abort canary ${cv.ver}`, verifyIn: 5, crit: true,
        why: `Canary ${cv.ver}'s score distribution is far from the baseline (mean fraud score 0.61 vs 0.08; 34% of its traffic declined). The gate passes because it checks only latency and errors. Abort before it auto-promotes.` });
      if (o.canaryHold && o.sticky) { const c = find(S, /sticky|merchant_id hash/i); if (c) rev(c, `The gate compares populations, not models: routing is sticky by merchant, so the canary got 64% high-risk merchants vs 18% for the baseline. Within every segment ${cv.ver} scores better. Re-run the gate on a random split before deciding.`, { verdict: 'rev:' + c.id }); }
      if (o.canaryHold && !o.sticky && o.canaryBetter) P.push({ key: 'promote:' + cv.ver, kind: 'promote', verdict: 'promote', label: `Promote ${cv.ver}`, verifyIn: 6, why: `On a random split the gate passes (${cv.ver} AUC ${S.reg[cv.ver].auc.toFixed(3)} vs ${S.reg[S.ver].auc.toFixed(3)}), and it is better in every segment.` });
      if (o.slope > .04 && !cv) { const c = open(S).find(x => x.id === S.ver || new RegExp('→ ' + S.ver).test(x.what)); if (c) P.push({ key: 'rollback:' + S.ver, kind: 'rollback', verdict: 'rollback', label: `Roll back ${S.ver} to ${S.prev}`, verifyIn: 15,
        why: `GPU memory is climbing ${o.slope.toFixed(2)} GiB/min at a fixed batch size, and pods are OOMKilled and restart (${o.oom} so far). It started with "${c.what}", ${Math.round(since(S, c) / 60)} h ago. A restart only resets the clock.` }); }
      if (o.oom >= Math.max(2, S.pods.length * .2)) { const c = find(S, /max_batch_size|batch/i); if (c && since(S, c) < 120) rev(c, `${o.oom} pods OOMKilled since "${c.what}" ${since(S, c)} min ago: weights plus activations for that batch size need more than the 40 GB on an A100.`); }
      if (o.nulls) { const c = find(S, /column|rename|enrichment/i); if (c) rev(c, `merchant_category went from 0.9% to 38% null right after "${c.what}" (${since(S, c)} min ago). The model sees a missing feature on a third of requests.`); }
      if (o.skew) { const c = find(S, /feature view|source/i); if (c) rev(c, `Only EU traffic drifted (PSI 0.41 on txn_amount); it started after "${c.what}" ${since(S, c)} min ago, which changed the feature's source and its currency handling.`); }
      if (o.creds) P.push({ key: 'creds', kind: 'lever', arg: 'creds', verdict: 'creds', label: 'Rotate the data-lake credentials', verifyIn: 3, why: 'train_daily has failed its last 3 runs with 403 from risk-feature-lake: the service credentials expired. The model is getting stale.' });
      if (!o.creds && !o.train && !o.nulls && S.rel.rotated && S.fresh > 48) P.push({ key: 'retrain', kind: 'lever', arg: 'retrain', verdict: 'retrain', label: 'Retrain now', verifyIn: 30, why: `Credentials are fixed; the serving model is ${Math.round(S.fresh)} h old. Trigger train_daily now instead of waiting for tonight.` });
      if (o.fs > 100 && o.fs > .4 * o.p50 && o.p99 > 300 && o.u < .9 && !S.cache) P.push({ key: 'cache', kind: 'lever', arg: 'cacheOn', verdict: 'cacheOn', label: 'Serve features from the local cache', verifyIn: 4, why: `Feature fetch p99 is ${Math.round(o.fs)} ms against a ${Math.round(o.p50)} ms median request, with GPUs ${Math.round(o.u * 100)}% busy: requests are waiting on redis-features, not on the model. More GPUs will not help.` });
      return P;
    },
    stillValid(S, p) {
      if (p.kind === 'rev') return open(S).some(c => c.id === p.arg);
      if (p.kind === 'rollback') return p.key.startsWith('abort:') ? !!S.canary : S.ver === p.key.split(':')[1];
      if (p.kind === 'promote') return !!S.canary;
      if (p.arg === 'creds') return !!S.creds; if (p.arg === 'retrain') return !S.train; if (p.arg === 'cacheOn') return !S.cache;
      return true;
    },
    apply(S, p, api) {
      if (p.kind === 'rev') api.replay(S, 'rev:' + p.arg);
      else if (p.kind === 'rollback') api.replay(S, 'rollback');
      else if (p.kind === 'promote') api.replay(S, 'promote');
      else { api.replay(S, p.arg); if (p.arg === 'creds') S.rel.rotated = true; }
      api.log(S, 'release', 'info', `release loop: ${p.label}`);
    },
    verify(S, r) {
      if (r.kind === 'rev' || r.kind === 'rollback' || r.kind === 'promote') return S.m.bad <= r.base.bad + .005 && S.m.auc >= r.base.auc - .01;
      return true;
    },
    panel(S) {
      const R = S.rel || { sus: [] };
      const rows = R.sus.slice(0, 6).map(c => `<tr><td>${c.ago < 120 ? c.ago + ' min' : Math.round(c.ago / 60) + ' h'}</td><td>${esc(c.who)}</td><td>${esc(c.what)}</td></tr>`).join('');
      return `<div class="kv"><span>canary</span><b>${S.canary ? esc(`${S.canary.ver} at ${Math.round(S.canary.w * 100)}%${S.canary.hold ? ', gate held' : ''}${S.canary.sticky ? ', sticky routing' : ''}`) : 'none'}</b><span>serving</span><b>${esc(S.ver)} (previous ${esc(S.prev)})</b></div>
        ${rows ? `<table class="mini"><thead><tr><th>ago</th><th>who</th><th>recent change (suspect list)</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="sub">No recent changes.</p>'}`;
    },
    tools: [['suspects', 'recent changes ranked against the symptoms', S => {
      const R = S.rel || { sus: [] }; return R.sus.length ? R.sus.map(c => `${String(c.ago < 120 ? c.ago + 'm' : Math.round(c.ago / 60) + 'h').padStart(5)} ago  ${c.who.padEnd(16)} ${c.what}`).join('\n') : 'no changes in the last two days';
    }]],
    sourceTitle: 'Release and change rules',
    source: `# agents/release.js, every 2 min. One rule per signature; no revert on a hunch.
canary scores far from baseline          -> abort the canary (critical: before auto-promote)
canary gate failed, routing sticky        -> revert sticky routing, re-run the gate on a random split
gate passes on a random split, better     -> promote
GPU memory > +0.04 GiB/min, fixed batch   -> roll back the model version deployed with it
>= 20% of pods OOMKilled < 2 h after a batch-size change -> revert that change
null-rate jump after an ETL rename        -> revert the ETL change
one region drifting after a feature-view source change -> revert the feature view
training failing on expired credentials   -> rotate them; then retrain if the model is > 48 h old
feature fetch p99 > 100 ms and > 40% of the median request, p99 > 300 ms -> serve features from the local cache`,
  });
})();
