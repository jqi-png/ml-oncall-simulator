/* Observability agent: tunes alerts and watches the other agents.
 *
 * Component: the alert rule engine. Each rule is a signal, a comparison, a threshold, a "for"
 * duration and a severity (crit pages, warn shows, ticket only files a ticket). Rules that are
 * off still run in shadow mode, so the agent knows how they would have done. For every rule it
 * keeps the last 60 minutes of (firing, users impacted) pairs, which gives precision, recall and
 * flapping without anyone labelling anything.
 *
 * Agent loop (every 5 minutes):
 *   observe  per-rule precision, flaps and detection delay; agent health (failed verifications,
 *            oscillation, stale loops, approvals waiting)
 *   decide   flapping rule → add a "for" window; noisy rule → raise threshold to baseline p99,
 *            then demote to ticket; blind spot (impact with nothing firing) or a shadow rule that
 *            would have caught impact with no false positives → turn it on; misbehaving agent in
 *            auto → downgrade it to advise. SLO burn-rate rules are protected.
 *   verify   the tuned rule's false-positive rate fell.
 */
(() => {
  const esc = Agents.esc;
  const fc = S => 420 * (S.K || 1) * (1 + .08 * Math.sin(S.t / 37));
  const p = (n, d = 0) => v => (+v).toFixed(d) + n;
  const SIG = [
    { id: 'burn_fast', name: 'SLO fast burn', v: S => S.m.burn, th: 14.4, sev: 'crit', f: v => `${Math.round(v)}× budget rate over 5 min`, prot: 1 },
    { id: 'burn_slow', name: 'SLO slow burn', v: S => S.m.burn, th: 6, sev: 'warn', f: v => `${v.toFixed(1)}× budget rate`, prot: 1 },
    { id: 'crash', name: 'Pods OOMKilled / CrashLoopBackOff', v: S => S.pods.filter(p => p.st === 'crash').length, th: 0, sev: 'crit', f: p(' pods') },
    { id: 'p99', name: 'p99 latency', v: S => S.m.p99, th: 300, sev: 'warn', f: p(' ms') },
    { id: 'err', name: '5xx and timeouts', v: S => S.m.err * 100, th: 1, sev: 'warn', f: p('%', 1) },
    { id: 'auc', name: 'Estimated AUC below quality SLO', v: S => S.m.auc, op: '<', th: .9, sev: 'crit', f: p('', 3), prot: 1 },
    { id: 'psi', name: 'Input drift PSI', v: S => S.m.psi, th: .2, sev: 'warn', f: p('', 2) },
    { id: 'age', name: 'Model age', v: S => S.fresh, th: 48, sev: 'warn', f: p(' h') },
    { id: 'fs', name: 'Feature store p99', v: S => S.m.fs, th: 100, sev: 'warn', f: p(' ms') },
    { id: 'pend', name: 'Pods Pending for GPU', v: S => S.pods.filter(p => p.st === 'pend').length, th: 0, sev: 'warn', f: p(' pods') },
    { id: 'traffic', name: 'Traffic vs forecast', v: S => S.m.rps / fc(S), th: 1.5, sev: 'warn', f: p('×', 1) },
    // two noisy rules someone added after an old incident
    { id: 'gpu', name: 'GPU utilisation high', v: S => S.m.u * 100, th: 62, sev: 'warn', f: p('%') },
    { id: 'redis8', name: 'Redis GET p99 above 8 ms', v: S => S.m.fs, th: 8, sev: 'warn', f: p(' ms', 1) },
    // shadow candidates: off until the agent (or you) turns them on
    { id: 'xid', name: 'DCGM Xid errors', v: S => S.nodes.filter(n => !n.ok && !n.cord && !n.prov).length, th: 0, sev: 'crit', f: p(' nodes'), off: 1 },
    { id: 'throttle', name: 'GPU clock throttling', v: S => S.nodes.filter(n => (n.slow || 1) > 1 && !n.cord).length, th: 0, sev: 'warn', f: p(' nodes'), off: 1 },
    { id: 'spread', name: 'Per-pod latency outlier', v: S => { const l = Object.values(S.m.lat || {}).sort((a, b) => a - b); return l.length > 1 ? l[l.length - 1] / l[Math.floor(l.length / 2)] : 1; }, th: 1.8, sev: 'warn', f: p('× median', 1), off: 1 },
    { id: 'retry', name: 'Retry share of traffic', v: S => S.retry ? (1 - 1 / S.amp) * 100 : 0, th: 20, sev: 'crit', f: p('%'), off: 1 },
    { id: 'oom', name: 'CUDA OOM rate', v: S => S.crashes.filter(c => c.t > S.t - 10).length, th: 2, sev: 'crit', f: p(' in 10 min'), off: 1 },
    { id: 'eu', name: 'EU amount_usd vs training', v: S => S.skew ? 100 : 1, th: 3, sev: 'crit', f: p('×'), off: 1 },
    { id: 'cscore', name: 'Canary score shift', v: S => S.canary ? Math.abs((S.reg[S.canary.ver].bad ? .61 : .08) - .08) : 0, th: .15, sev: 'crit', f: p('', 2), off: 1 },
    { id: 'cmix', name: 'Canary traffic mix imbalance', v: S => S.canary && S.canary.sticky ? 3.6 : 1, th: 1.5, sev: 'warn', f: p('× high-risk share', 1), off: 1 },
    { id: 'null', name: 'merchant_category null rate', v: S => S.etl ? 38.2 : .9, th: 5, sev: 'crit', f: p('%', 1), off: 1 },
    { id: 'evict', name: 'Redis evictions', v: S => S.brown && !S.retry ? 45 : 0, th: 1, sev: 'warn', f: p('k/s'), off: 1 },
    { id: 'train', name: 'train_daily consecutive failures', v: S => S.creds ? 3 : 0, th: 0, sev: 'crit', f: p(' runs'), off: 1 },
    { id: 'body', name: 'Requests over 16 KB reaching model', v: S => S.poison && !(S.sec && S.sec.layers.waf) ? 1 : 0, th: 0, sev: 'warn', f: p('/min'), off: 1 },
    // security signals
    { id: 'keyspike', name: 'API key request rate vs 7-day baseline', v: S => S.bot && !S.keyRot ? (S.sec.layers.ratelimit ? 3 : 58) : 1, th: 5, sev: 'crit', f: p('×'), off: 1 },
    { id: 'smallamt', name: 'Share of $1.00 authorisations', v: S => S.bot && !S.keyRot && !S.sec.layers.ratelimit ? 31 : .4, th: 5, sev: 'warn', f: p('%', 1), off: 1 },
    { id: 'gpumis', name: 'GPU power high while traffic is normal', v: S => S.miner ? S.nodes.filter(n => n.mine && !n.cord).length : 0, th: 0, sev: 'crit', f: p(' nodes'), off: 1 },
    { id: 'egress', name: 'Falco: unexpected outbound connection', v: S => S.miner && S.sec.layers.falco ? 1 : 0, th: 0, sev: 'crit', f: p(' containers'), off: 1 },
    { id: 'clte', name: 'HAProxy CL/TE mismatch requests', v: S => S.smug && !S.noh2 && !S.sec.layers.h2 ? 40 : 0, th: 1, sev: 'crit', f: p('/min'), off: 1 },
    { id: 'reload', name: 'Model reloads via admin API', v: S => (S.reloads || []).filter(t => t > S.t - 10).length, th: 2, sev: 'warn', f: p(' in 10 min'), off: 1 },
    { id: 'burn1h', name: 'SLO burn over 1 h', v: S => { const e = S.hist.err.slice(-60); return e.length ? e.reduce((a, b) => a + b, 0) / e.length * 10 : 0; }, th: 2, sev: 'warn', f: p('× budget rate', 1), off: 1 },
    { id: 'lbdown', name: 'HAProxy backends out of rotation', v: S => S.lb ? Object.values(S.lb.srv).filter(s => s.maint || s.st !== 'UP').length : 0, th: 0, sev: 'warn', f: p(' servers'), off: 1 },
    { id: 'secf', name: 'Open security findings', v: S => S.sec ? Object.keys(S.sec.known).filter(k => S.sec.known[k] === 'open').length : 0, th: 0, sev: 'ticket', f: p(' findings'), off: 1, nonImpact: 1 },
    { id: 'appr', name: 'Agent proposals waiting', v: S => Math.max(0, ...Object.values(S.ag || {}).flatMap(a => a.props.map(q => S.t - q.at))), th: 5, sev: 'warn', f: p(' min'), off: 1, nonImpact: 1 }
  ];
  const sig = id => SIG.find(s => s.id === id);
  Agents.ruleName = id => (sig(id) || { name: id }).name;
  const cmp = (r, v) => (sig(r.id).op === '<' ? v < r.th : v > r.th);

  function stats(r) {
    const R = r.ring; let fire = 0, tp = 0, fp = 0, imp = 0, hit = 0, flips = 0;
    for (let i = 0; i < R.length; i++) {
      const [f, m] = R[i]; if (f) { fire++; m ? tp++ : fp++; } if (m) { imp++; if (f) hit++; }
      if (i && R[i][0] !== R[i - 1][0]) flips++;
    }
    return { n: R.length, fire, tp, fp, imp, flips, prec: fire ? tp / fire : null, rec: imp ? hit / imp : null };
  }
  function pctl(a, q) { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; }

  Agents.register({
    id: 'obs', name: 'Observability and alert-tuning loop', short: 'Observability', file: 'agents/observability.js', every: 5, defaultMode: 'advise',
    blurb: 'Scores every alert rule against real user impact, tunes noisy or flapping rules, turns on shadow rules that would have caught an incident, and downgrades agents that misbehave.',
    init(S) {
      S.obs = { rules: {}, imp0: -1, blind: 0, seen: {}, notes: [] };
      for (const s of SIG) S.obs.rules[s.id] = { id: s.id, th: s.th, for: 0, sev: s.sev, on: !s.off, origin: 'base', pend: 0, firing: false, ring: [], vals: [], det: null };
    },

    post(S, api) {
      const O = S.obs, impact = api.impact(S);
      if (impact && O.imp0 < 0) O.imp0 = S.t; else if (!impact) O.imp0 = -1;
      for (const s of SIG) {
        const r = O.rules[s.id], v = s.v(S, api);
        r.v = v;
        r.pend = cmp(r, v) ? r.pend + 1 : 0;
        const was = r.firing;
        r.firing = r.pend > r.for;
        if (r.firing && !was && impact && r.det == null) r.det = S.t - O.imp0;
        if (!impact) r.det = null;
        r.ring.push([r.firing ? 1 : 0, impact && !s.nonImpact ? 1 : 0]); if (r.ring.length > 60) r.ring.shift();
        if (!impact) { r.vals.push(v); if (r.vals.length > 60) r.vals.shift(); }
      }
      // fleet-wide alert precision over the window, for the SLO panel
      let f = 0, tp = 0;
      for (const s of SIG) { const r = O.rules[s.id]; if (!r.on || s.nonImpact) continue; for (const [a, m] of r.ring) if (a) { f++; if (m) tp++; } }
      O.prec = f ? tp / f : null;
    },
    alerts(S) {
      const O = S.obs, out = [];
      for (const s of SIG) { const r = O.rules[s.id]; if (r.on && r.firing) out.push([r.sev, `${s.name}: ${s.f(r.v)}${r.origin === 'agent' ? ' · added by agent' : ''}`]); }
      const ord = { crit: 0, warn: 1, ticket: 2 };
      return out.sort((a, b) => ord[a[0]] - ord[b[0]]);
    },

    observe(S, api) {
      const O = S.obs, impact = api.impact(S);
      const on = SIG.filter(s => O.rules[s.id].on), firing = on.filter(s => O.rules[s.id].firing && !s.prot);
      O.blind = impact && !on.some(s => O.rules[s.id].firing) ? O.blind + 5 : 0;
      // agent health
      for (const [id, A] of Object.entries(S.ag)) {
        if (id === 'obs') continue;
        const m = Agents.get(id), seen = O.seen[id] || (O.seen[id] = { fail: 0 });
        const recent = A.hist.filter(h => h.t > S.t - 30), keys = {};
        recent.forEach(h => keys[h.key] = (keys[h.key] || 0) + 1);
        const osc = Object.values(keys).some(c => c >= 3);
        const newFail = A.fail - seen.fail;
        A.health = osc ? 'oscillating' : newFail >= 2 ? 'failing verifications' : A.mode !== 'off' && S.t - A.last > 3 * (m.every || 1) + 1 ? 'stale loop' : 'ok';
      }
      const noisy = on.filter(s => { const st = stats(O.rules[s.id]); return !s.prot && !s.nonImpact && st.fp >= 8; }).length;
      return { impact, firing, summary: `${on.length} rules on, ${firing.length} firing${noisy ? `, ${noisy} noisy` : ''}${impact ? ` · users impacted ${S.t - O.imp0} min` : ''}${O.blind >= 5 ? ' · BLIND SPOT: nothing firing' : ''}` };
    },

    decide(S, ob) {
      const O = S.obs, P = [];
      for (const s of SIG) {
        const r = O.rules[s.id], st = stats(r);
        if (r.on && !s.prot && !s.nonImpact && st.n >= 20 && st.fp >= 8 && (st.prec ?? 0) < .35) {
          const why = `${st.fp} of the last ${st.n} min firing with no user impact (precision ${st.prec == null ? '–' : Math.round(st.prec * 100) + '%'}, ${st.flips} state changes).`;
          if (st.flips >= 6 && r.for < 5) P.push({ key: 'for:' + s.id, kind: 'for', arg: s.id, val: 5, label: `Add "for: 5m" to ${s.name}`, why: why + ' A for-window stops the flapping.', verifyIn: 15 });
          else if (!r.tuned && s.op !== '<') { const nt = +(pctl(r.vals, .99) * 1.1).toPrecision(2); if (nt > r.th) P.push({ key: 'th:' + s.id, kind: 'th', arg: s.id, val: nt, label: `Raise ${s.name} threshold ${r.th} → ${nt}`, why: why + ` ${nt} is 10% above the p99 of quiet-time values.`, verifyIn: 15 }); }
          else if (r.sev !== 'ticket') P.push({ key: 'sev:' + s.id, kind: 'sev', arg: s.id, val: 'ticket', label: `Demote ${s.name} to a ticket`, why: why + ' Still noisy after tuning; it should not page anyone.', verifyIn: 15 });
        }
        if (!r.on && !s.nonImpact && st.tp >= 3 && st.fp <= 1 && ob.impact)
          P.push({ key: 'add:' + s.id, kind: 'add', arg: s.id, label: `Turn on rule: ${s.name} ${s.op || '>'} ${s.th} (${s.sev})`, why: `In shadow it caught ${st.tp} impacted minutes with ${st.fp} false positive${st.fp === 1 ? '' : 's'}${r.det != null ? `, ${r.det} min after impact began` : ''}.${O.blind >= 5 ? ` Nothing else has fired for ${O.blind} min.` : ''}` });
      }
      if (O.blind >= 10 && !P.some(q => q.kind === 'add') && !O.notes.includes(S.scen)) { O.notes.push(S.scen); Agents.trace(S, 'obs', 'guard', `blind spot: users impacted for ${O.blind} min and no rule or shadow rule matches. Needs a new signal; noted for the post-incident review.`); }
      // watch the other agents
      for (const [id, A] of Object.entries(S.ag)) {
        if (id === 'obs' || A.mode !== 'auto' || A.health === 'ok' || A.health === 'stale loop') continue;
        P.push({ key: 'down:' + id, kind: 'down', arg: id, label: `Downgrade ${Agents.get(id).short} agent to advise`, why: `It is ${A.health} (${A.fail} failed verifications, ${A.hist.filter(h => h.t > S.t - 30).length} actions in 30 min). A human should approve its next steps.` });
      }
      if (Object.values(S.ag).some(a => a.props.some(q => S.t - q.at > 5)) && !O.rules.appr.on)
        P.push({ key: 'add:appr', kind: 'add', arg: 'appr', label: 'Turn on rule: Agent proposals waiting > 5 min', why: 'Agents have proposals nobody has looked at for over 5 minutes.' });
      return P;
    },
    stillValid(S, q) { const r = S.obs.rules[q.arg]; if (q.kind === 'add') return r && !r.on; if (q.kind === 'down') return S.ag[q.arg].mode === 'auto'; return true; },

    apply(S, q, api) {
      const r = S.obs.rules[q.arg], s = sig(q.arg);
      if (['for', 'th', 'sev'].includes(q.kind)) { r.ring = []; r.tAt = S.t; }   // new rule version: score it afresh
      if (q.kind === 'for') { r.for = q.val; r.origin = r.origin === 'base' ? 'tuned' : r.origin; }
      if (q.kind === 'th') { r.th = q.val; r.tuned = 1; r.origin = r.origin === 'base' ? 'tuned' : r.origin; }
      if (q.kind === 'sev') { r.sev = q.val; r.origin = r.origin === 'base' ? 'tuned' : r.origin; }
      if (q.kind === 'add') { r.on = true; r.origin = 'agent'; r.for = Math.max(r.for, 1); }
      if (q.kind === 'down') { Agents.setMode(S, q.arg, 'advise', 'downgraded by the observability agent'); S.ag[q.arg].health = 'ok'; S.obs.seen[q.arg].fail = S.ag[q.arg].fail; }
      if (s) api.log(S, 'alertmanager', 'info', `rule ${q.arg}: ${q.kind === 'add' ? 'enabled' : q.kind === 'for' ? 'for ' + q.val + 'm' : q.kind === 'th' ? 'threshold ' + q.val : q.kind === 'sev' ? 'severity ' + q.val : ''} (observability agent)`);
    },
    verify(S, rec) {
      if (!['for', 'th', 'sev'].includes(rec.kind)) return true;
      const r = S.obs.rules[rec.arg], last = r.ring.slice(-12);
      if (last.length < 12) return null;
      return last.filter(([f, m]) => f && !m).length <= 3;
    },

    panel(S) {
      const O = S.obs;
      const rows = SIG.filter(s => O.rules[s.id].on || stats(O.rules[s.id]).tp).map(s => {
        const r = O.rules[s.id], st = stats(r);
        return `<tr class="${r.firing && r.on ? 'x' : ''} ${r.on ? '' : 'shadow'}"><td>${esc(s.name)}</td><td>${s.op || '>'} ${r.th}${r.for ? ` for ${r.for}m` : ''}</td><td>${r.on ? r.sev : 'shadow'}</td><td>${st.prec == null ? '–' : Math.round(st.prec * 100) + '%'}</td><td>${st.flips}</td><td>${r.origin === 'base' ? '' : r.origin}</td></tr>`;
      }).join('');
      return `<table class="mini"><thead><tr><th>rule</th><th>when</th><th>sev</th><th>prec</th><th>flips</th><th></th></tr></thead><tbody>${rows}</tbody></table>
        <p class="sub" style="margin:4px 0 0">Precision and flips over the last 60 min. Shadow rules are listed once they have caught impact.</p>`;
    },

    tools: [['rules', 'alert rule stats (precision, recall, flaps)', S => {
      const O = S.obs, pad = (x, n) => String(x).padEnd(n);
      return pad('rule', 36) + pad('when', 18) + pad('sev', 8) + pad('state', 8) + pad('prec', 6) + pad('recall', 8) + pad('flips', 7) + 'origin\n' + SIG.map(s => {
        const r = O.rules[s.id], st = stats(r);
        return pad(s.name, 36) + pad(`${s.op || '>'} ${r.th}${r.for ? ' for ' + r.for + 'm' : ''}`, 18) + pad(r.on ? r.sev : 'shadow', 8) + pad(r.firing ? 'FIRING' : '-', 8) + pad(st.prec == null ? '-' : Math.round(st.prec * 100) + '%', 6) + pad(st.rec == null ? '-' : Math.round(st.rec * 100) + '%', 8) + pad(st.flips, 7) + r.origin;
      }).join('\n') + '\n\nUser impact = an unresolved incident, SLO burn at 2× or more, or AUC under 0.905. Window: last 60 min.';
    }]],

    sourceTitle: 'Alert rules and the tuning playbook',
    source: `# Prometheus rules (excerpt). The agent edits thresholds, "for" and severity labels,
# and flips rules between shadow (recording only) and enabled.
groups:
- name: fraud-score
  rules:
  - alert: SLOFastBurn            # protected: the agent never tunes SLO burn alerts
    expr: slo:error_ratio:rate5m / 0.001 > 14.4
    labels: {severity: page}
  - alert: GPUUtilisationHigh     # noisy: fires on normal daily traffic
    expr: avg(DCGM_FI_DEV_GPU_UTIL{deploy="fraud-score"}) > 62
  - alert: RedisGetP99            # noisy and duplicates FeatureStoreP99
    expr: histogram_quantile(0.99, rate(redis_cmd_duration_seconds_bucket{cmd="get"}[1m])) > 0.008
  - record: shadow:dcgm_xid       # shadow rule: evaluated, never routed
    expr: count(DCGM_FI_DEV_XID_ERRORS > 0 unless on(node) kube_node_spec_unschedulable == 1)

# agents/observability.js loop, every 5 minutes
label:   impact = incident open OR burn >= 2x OR AUC < 0.905   (no human labelling)
score:   per rule over 60 min: precision, recall, flips, detection delay
decide:  flips >= 6 and precision < 35%      -> for: 5m
         still noisy                          -> threshold = 1.1 x p99(quiet-time values)
         still noisy after tuning             -> severity ticket
         shadow rule: >= 3 impacted minutes caught, <= 1 false positive -> enable
         impact with nothing firing           -> blind-spot note for the review
         agent in auto oscillating or failing -> downgrade to advise
verify:  false positives in the next 12 min <= 3`
  });
})();
