/* Capacity loop: keeps serving capacity ahead of demand.
 * observe  offered load vs. the capacity of the healthy replicas (utilisation), queueing (p99 vs. p50),
 *          crash-looping and Pending pods, load shedding
 * decide   scale out when demand outruns capacity (sized to bring utilisation back to ~65%),
 *          shed low-priority traffic as a bridge while new GPU nodes come up, switch shedding off
 *          once capacity has caught up, scale in after a long quiet spell (never during an incident)
 * guard    never scales to fix crashes or dead GPUs: more replicas of a broken pod only add broken pods
 */
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const pct = x => Math.round(x * 100) + '%';
  Agents.register({
    id: 'cap', name: 'Capacity loop', short: 'Capacity', file: 'agents/capacity.js', every: 2, defaultMode: 'advise', order: 5,
    blurb: 'Watches demand against the capacity of healthy replicas, scales out ahead of queues, sheds low-priority traffic while new GPU nodes come up, and scales back in when it is quiet. It will not scale its way out of crashes or broken GPUs.',
    init(S) { S.cap = { hi: 0, lo: 0, hist: [] }; },
    post(S) {
      const C = S.cap || (S.cap = { hi: 0, lo: 0, hist: [] }), m = S.m; if (!m) return;
      C.hist.push([S.t, m.u || 0]); if (C.hist.length > 60) C.hist.shift();
    },
    observe(S, api) {
      const m = S.m, K = S.K || 1, crash = S.pods.filter(p => p.st === 'crash').length, pend = S.pods.filter(p => p.st === 'pend').length;
      const badNodes = S.nodes.filter(n => !n.ok && !n.cord).length, queue = m.p50 > 0 ? m.p99 / m.p50 : 1;
      const prov = S.nodes.filter(n => n.prov > 0).length;
      // utilisation hides demand while shedding (it is capped at 85%): size on demand before shedding
      const d = (m.u || 0) / Math.max(.05, 1 - (m.shedF || 0));
      return { u: m.u || 0, d, rps: m.rps, capG: m.capG, p99: m.p99, queue, crash, pend, badNodes, prov, K, shed: S.shed, shedF: m.shedF || 0,
        summary: `utilisation ${pct(m.u || 0)} of healthy capacity · ${S.target.toLocaleString('en-US')} replicas${pend ? ` · ${pend} Pending` : ''}${prov ? ` · ${prov} node${prov > 1 ? 's' : ''} provisioning` : ''}${S.shed ? ' · shedding' : ''}` };
    },
    decide(S, o, api) {
      const P = [], C = S.cap, max = 16 * o.K, broken = o.crash > S.pods.length * .1 || o.badNodes > 0;
      C.hi = o.d > .85 ? C.hi + 1 : 0; C.lo = o.u < .3 ? C.lo + 1 : 0;
      if (C.hi >= 2 && !broken && S.target < max) {
        const want = Math.min(max, Math.max(S.target + o.K, Math.ceil(S.target * o.d / .65 / o.K) * o.K));
        P.push({ key: 'scale:' + want, kind: 'scale', arg: want, verdict: 'up', label: `Scale out to ${want.toLocaleString('en-US')} replicas`, verifyIn: 16,
          why: `Demand is at ${pct(o.d)} of what the healthy replicas can serve${o.shedF > .005 ? ` (${pct(o.shedF)} of it being shed)` : ''} and p99 is ${Math.round(o.p99)} ms (${o.queue.toFixed(1)}× p50: queueing). Sized for about 65% utilisation; new GPU nodes take about 12 min.` });
      }
      if (o.d > 1 && !S.shed && S.m.burn >= 6 && !broken)
        P.push({ key: 'shed:on', kind: 'shed', arg: true, verdict: 'shedOn', label: 'Turn on load shedding', verifyIn: 3,
          why: `Demand is ${pct(o.d)} of capacity and the error budget is burning at ${Math.round(S.m.burn)}×. Shed low-priority traffic above 85% of capacity until the new replicas are serving.` });
      if (S.shed && o.prov === 0 && o.d < .75 && !broken)
        P.push({ key: 'shed:off', kind: 'shed', arg: false, verdict: 'shedOff', neutral: 'agent', label: 'Turn off load shedding', verifyIn: 4,
          why: `Capacity has caught up: demand is ${pct(o.d)} of capacity. Shedding drops real authorisations, so turn it off.` });
      if (C.lo >= 15 && !api.incidentOpen(S) && S.target > 6 * o.K && !S.shed)
        P.push({ key: 'scale:in', kind: 'scale', arg: Math.max(6 * o.K, S.target - 2 * o.K), verdict: 'down', label: `Scale in to ${Math.max(6 * o.K, S.target - 2 * o.K).toLocaleString('en-US')} replicas`, verifyIn: 10,
          why: `Utilisation has been under 30% for ${C.lo * 2} min with no incident open; each idle GPU node costs about $${Math.round(api.nodeHr || 7)}/h.` });
      return P;
    },
    stillValid(S, p) { if (p.kind === 'scale') return p.arg !== S.target && (p.verdict === 'up' ? p.arg > S.target : p.arg < S.target); if (p.kind === 'shed') return S.shed !== p.arg; return true; },
    apply(S, p, api) {
      if (p.kind === 'scale') { S.target = p.arg; api.log(S, 'capacity', 'info', `kubectl scale deploy/fraud-score --replicas=${p.arg} (capacity loop)`); }
      if (p.kind === 'shed') { S.shed = p.arg; api.log(S, 'gateway', 'info', `load shedding ${p.arg ? 'on: reject low-priority above 85% of capacity' : 'off'} (capacity loop)`); }
    },
    undoable: r => r.kind === 'shed',
    undo(S, r, api) { if (r.kind === 'shed') { S.shed = !r.prop.arg; api.log(S, 'capacity', 'info', `undo: ${r.label}`); } },
    verify(S, r) {
      if (r.kind === 'scale' && r.prop.verdict === 'up') return S.m.u / Math.max(.05, 1 - (S.m.shedF || 0)) < .9 || S.m.p99 < r.base.p99 * .8 || (S.t - r.at < 20 ? null : false);
      if (r.kind === 'shed' && r.prop.arg) return S.m.err < r.base.err * .8 || S.m.err < .01 || (S.t - r.at < 14 ? null : false);
      return S.m.err <= r.base.err + .01;
    },
    panel(S) {
      const C = S.cap || { hist: [] }, m = S.m || {}, h = C.hist.slice(-40), w = 220, hh = 36;
      const pts = h.map(([, u], i) => `${(i / Math.max(1, h.length - 1) * w).toFixed(1)},${(hh - Math.min(1.4, u) / 1.4 * hh).toFixed(1)}`).join(' ');
      return `<div class="kv"><span>utilisation</span><b class="${(m.u || 0) > .85 ? 'hi' : ''}">${pct(m.u || 0)} of healthy capacity</b><span>replicas</span><b>${S.target.toLocaleString('en-US')} (max ${(16 * (S.K || 1)).toLocaleString('en-US')})</b><span>shedding</span><b>${S.shed ? 'on' : 'off'}</b></div>
        <svg viewBox="0 0 ${w} ${hh}" width="100%" height="${hh}" role="img" aria-label="Utilisation, last 40 minutes"><line x1="0" x2="${w}" y1="${hh - .85 / 1.4 * hh}" y2="${hh - .85 / 1.4 * hh}" stroke="currentColor" stroke-dasharray="3 3" opacity=".4"/><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
        <p class="sub" style="margin:2px 0 0">Dashed line: 85%, where it scales out.</p>`;
    },
    tools: [['capacity', 'capacity report (demand vs. healthy capacity)', S => {
      const m = S.m, good = S.pods.filter(p => p.st === 'ok').length;
      return `demand            ${Math.round(m.rps).toLocaleString('en-US')} req/s\nhealthy capacity  ${Math.round(m.capG).toLocaleString('en-US')} req/s across ${good.toLocaleString('en-US')} serving replicas\nutilisation       ${pct(m.u)}\np99 / p50         ${Math.round(m.p99)} / ${Math.round(m.p50)} ms\nreplicas          ${S.target.toLocaleString('en-US')} wanted, ${S.pods.filter(p => p.st === 'pend').length} Pending\nnodes             ${S.nodes.length.toLocaleString('en-US')} (${S.nodes.filter(n => n.prov).length} provisioning, ${S.nodes.filter(n => n.cord).length} cordoned)\nshedding          ${S.shed ? 'on, ' + pct(m.shedF) + ' of requests' : 'off'}`;
    }]],
    sourceTitle: 'Capacity policy',
    source: `# agents/capacity.js, every 2 min
scale out:  utilisation > 85% for 2 checks, and no crash loop or dead GPU in rotation
            target = replicas x utilisation / 0.65, rounded to whole racks of pods
shed:       utilisation > 100% and burn rate >= 6x: shed low-priority above 85% of capacity
unshed:     nothing provisioning, < 0.5% shed, utilisation < 75%
scale in:   utilisation < 30% for 30 min, no incident open, never below 6 replicas per 4 nodes
verify:     utilisation < 90% or p99 down 20% within 20 min`,
  });
})();
