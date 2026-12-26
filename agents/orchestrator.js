/* Orchestrator: coordinates the other agent loops and writes incident reports.
 *
 * Loop (every minute):
 *   observe  user impact, every alert rule including shadow rules, security signals,
 *            and which post-incident watches match
 *   decide   open an incident (after 2 minutes of impact or any security signal), classify it
 *            (availability, security, model and data), name a commander agent, task agents
 *            (hardening rescans at once on a security incident), page the on-call if nothing
 *            has helped after 8 minutes or no agent owns the domain; on a watch match, propose
 *            replaying the remediation that fixed the earlier incident
 *   arbitrate (gate, in Auto) every automated production change the other agents want to make:
 *            at most 5 in 10 minutes, no disruptive change within 5 minutes of another, and
 *            hardening waits during a non-security incident unless the finding is critical
 *   report   when the incident resolves: timeline, detection, the loop that handled it,
 *            remediation tasks, impact, root cause, follow-ups, and a new post-incident watch
 *            loop that looks for the same signal signature from then on
 */
(() => {
  const esc = Agents.esc;
  const SEC = ['body', 'keyspike', 'smallamt', 'gpumis', 'egress', 'clte', 'reload'];
  const MODEL = ['auc', 'psi', 'null', 'eu', 'cscore', 'cmix', 'train', 'age'];
  const GENERIC = ['burn_fast', 'burn_slow', 'p99', 'err', 'burn1h', 'gpu', 'redis8', 'traffic', 'appr', 'secf', 'lbdown', 'pend'];
  const CMD = { security: 'harden', availability: 'haproxy', model: null };
  const REPLAYABLE = ['chk', 'rbud', 'algo', 'layer'];
  const firing = (S, id) => !!(S.obs.rules[id] && S.obs.rules[id].firing);

  /* ---------- sample reports from earlier in the week (written for the simulator) ---------- */
  const SAMPLES = [
    { id: 'INC-2041', sample: 1, title: 'Card testing through a leaked partner API key', sev: 'SEV2', dom: 'security', when: 'Sat 19 Dec, 02:14–02:51',
      summary: 'A partner committed its production API key to a public repository. Within 40 minutes a bot used the key from about 1,900 residential IP addresses to test stolen card numbers with $1.00 authorisations. Traffic rose 45% and p99 crossed 300 ms. The observability loop flagged the key 6 minutes before any latency alert; the hardening loop rate-limited it without breaking the partner, and the on-call approved the key rotation.',
      figs: [['37 min', 'duration'], ['4.1 min', 'error budget burned'], ['6 min', 'detected before the SLO alert'], ['2,380', 'card numbers tested']],
      detect: 'Autodetected at 02:14 by the observability loop. A shadow rule it had been scoring, "API key request rate vs 7-day baseline", jumped to 58× for partner-ledgerly with no false positives in the previous 60 minutes, so the loop turned it on. The SLO slow-burn alert fired at 02:20; the orchestrator had already opened the incident and paged security.',
      timeline: [['02:08', 'gateway', 'partner-ledgerly traffic starts climbing from new IP ranges'], ['02:14', 'Observability loop', 'turns on shadow rule keyspike: 58× baseline, 31% of requests are $1.00'], ['02:14', 'Orchestrator', 'opens INC-2041, SEV2 security; commander: hardening loop; tasks a rescan of the gateway'], ['02:16', 'Hardening loop', 'gateway audit: key used from 1,900 IPs, finding CVSS 8.2'], ['02:16', 'Hardening loop', 'adds per-API-key rate limit (20 req/s), hitless'], ['02:19', 'Hardening loop', 'verify: bot traffic down 95%, p99 back to 140 ms'], ['02:20', 'Alert rule', 'SLO slow burn fires (lagging), auto-resolves at 02:26'], ['02:31', 'On-call', 'approves the key rotation after reaching the partner'], ['02:33', 'Hardening loop', 'old key returns 401; rescan clean'], ['02:51', 'Orchestrator', 'resolves; writes this report; starts watch W-2041']],
      loop: 'Hardening loop as commander, HAProxy loop assisting. Observe: gateway audit and per-key stick-table counters. Decide: CVSS 8.2, but rotation breaks the partner integration, so mitigate first and ask a human for the fix. Act: per-key rate limit. Verify: rescan plus the keyspike rule falling below 5×. Act (approved): rotate the key. Verify: old key rejected.',
      tasks: [['Per-API-key rate limit at HAProxy', 'Hardening loop', 'done, verified'], ['Rotate partner-ledgerly key', 'On-call (approved)', 'done'], ['Report the 41 approved test transactions to issuers', 'Fraud ops', 'done'], ['Push-protection secret scanning for partner keys', 'Partnerships', 'open'], ['Bind partner keys to mTLS client certificates', 'Platform', 'open']],
      root: 'Partner keys were bearer tokens with no rate limit and no binding to the partner\'s network or certificate, so anyone holding one could send unlimited traffic. The partner\'s CI configuration with the key was pushed to a public repository.',
      follow: ['Per-key rate limits on by default for every partner (done as part of the fix).', 'Bind partner keys to client certificates.', 'Join GitHub secret scanning partner programme so leaked keys are revoked automatically.', 'Keep keyspike and smallamt enabled; both had 100% precision during the incident.'],
      watch: { id: 'W-2041', name: 'Card-testing recurrence watch', sig: ['keyspike', 'smallamt'], remedy: [{ agent: 'harden', label: 'Add per-API-key rate limit (20 req/s)', verdict: 'sec:ratelimit', prop: { kind: 'layer', arg: 'ratelimit', finding: 'botkey' } }] } },
    { id: 'INC-2044', sample: 1, title: 'Cryptominer in model-server pods via a poisoned model file', sev: 'SEV1', dom: 'security', when: 'Mon 21 Dec, 15:02–15:24',
      summary: 'An attacker with a stolen CI runner token uploaded a model file to the registry that carried a pickle payload (CVE-2026-39021 in torch.load). Only gpu-node-3 had pulled it into its local model cache. Its two pods started a cryptominer that shared their GPUs, so their latency rose and p99 went over target. Falco, which the hardening loop had added on 17 Dec, caught the outbound connection to a mining pool within a minute.',
      figs: [['22 min', 'duration'], ['1 min', 'compromise to detection'], ['3 min', 'detection to egress blocked'], ['12 MB', 'sent to the mining pool, no data']],
      detect: 'Autodetected at 15:03 by Falco ("unexpected outbound connection from a fraud-score container"), a runtime layer the hardening loop had switched on four days earlier. The shadow rule "GPU power high while traffic is normal" also fired. No human alert existed for either signal.',
      timeline: [['14:41', 'model-registry', 'fraud-score-v42.pt overwritten by the ci-runner-07 identity from an unusual IP'], ['15:02', 'gpu-node-3', 'pods reload the model from cache; payload starts kdevtmpfsi'], ['15:03', 'Falco', 'outbound to stratum+tcp://pool…:4444 from fraud-score container'], ['15:03', 'Orchestrator', 'opens INC-2044, SEV1 security; pages security on-call; commander: hardening loop'], ['15:04', 'HAProxy loop', 'wants to cut weight on gpu-node-3; holds: the other servers would run at 95%'], ['15:05', 'Hardening loop', 'quarantines gpu-node-3: cordon, egress deny-all, disk snapshot, cache wipe'], ['15:06', 'Hardening loop', 'verify: no outbound connections, pods rescheduled on clean nodes'], ['15:10', 'Hardening loop', 'locks model-registry writes to the release pipeline identity'], ['15:24', 'Orchestrator', 'resolves; writes this report; starts watch W-2044']],
      loop: 'Hardening loop as commander. Observe: Falco events and a lynis scan of gpu-node-3. Decide: CVSS 9.6 and critical, so it may act during the incident; quarantine is a drain, so the orchestrator checked that no other disruptive change was in flight. Act: quarantine the node. Verify: egress flow logs empty, kdevtmpfsi gone. Act: registry write lock as the compensating control, with the torch 2.6.1 rebuild deferred to the change window.',
      tasks: [['Quarantine gpu-node-3 and snapshot its disk', 'Hardening loop', 'done, verified'], ['Lock registry writes to the release identity', 'Hardening loop', 'done'], ['Revoke the ci-runner-07 token, rotate all runner tokens', 'Security on-call', 'done'], ['Rebuild model-server on torch 2.6.1 (weights_only)', 'ML platform', 'done 22 Dec'], ['cosign-verify every model artifact at load time', 'ML platform', 'open']],
      root: 'The model registry accepted writes from any CI identity, and the model server loaded artifacts with torch.load, which runs pickled code. Model files were treated as data when they are executable.',
      follow: ['Sign model artifacts and verify the signature before loading.', 'Load with weights_only=True (torch 2.6.1).', 'Keep Falco on every GPU node; it was the only signal that caught this.', 'Keep the gpumis and egress rules enabled.'],
      watch: { id: 'W-2044', name: 'Runtime-compromise watch', sig: ['gpumis', 'egress'], any: 1, remedy: [{ agent: 'harden', label: 'Quarantine the node running the miner', verdict: 'isolate:gpu-node-3', prop: { kind: 'layer', arg: 'quarantine', finding: 'miner' } }] } },
    { id: 'INC-2047', sample: 1, title: 'HTTP/2 request smuggling against HAProxy (CVE-2026-44710)', sev: 'SEV2', dom: 'security', when: 'Wed 23 Dec, 11:37–12:05',
      summary: 'Two days after CVE-2026-44710 was published, someone smuggled requests through HAProxy\'s HTTP/2 frontend to the model servers\' internal /admin/reload-model endpoint. Each reload took a pod out for three minutes and dropped its in-flight requests, so 5xx came in bursts. The HAProxy loop first saw servers flapping; the orchestrator classified it as security because the reloads came from HAProxy\'s own address with smuggled headers.',
      figs: [['28 min', 'duration'], ['6.4 min', 'error budget burned'], ['17', 'forced model reloads'], ['0', 'data accessed']],
      detect: 'Autodetected at 11:39 by the HAProxy availability loop: servers going DOWN and UP with no deploy. The observability loop then turned on the shadow rule "HAProxy CL/TE mismatch requests". The orchestrator correlated both with an open CVE on the HAProxy image and assigned the hardening loop.',
      timeline: [['11:37', 'haproxy', 'first BADREQ with conflicting Content-Length and Transfer-Encoding'], ['11:39', 'HAProxy loop', 'servers flapping DOWN/UP; trace shows POST /admin/reload-model'], ['11:40', 'Orchestrator', 'opens INC-2047; CVE-2026-44710 open on haproxy:2.9.7; commander: hardening loop'], ['11:41', 'Hardening loop', 'upgrade to 2.9.8 is hitless (seamless reload); critical path, allowed during incident'], ['11:43', 'Hardening loop', 'haproxy 2.9.8 live; verify: CL/TE mismatches drop to 0'], ['11:44', 'On-call', 'blocks /admin/* at the frontend'], ['12:05', 'Orchestrator', 'resolves; writes this report; starts watch W-2047']],
      loop: 'Hardening loop as commander, HAProxy loop steering traffic away from reloading servers. Observe: trivy on the HAProxy image and HAProxy error logs. Decide: CVSS 8.6, the fix is a seamless reload with no dropped connections, so it is safe mid-incident. Act: upgrade. Verify: rescan clean and the clte rule back to 0.',
      tasks: [['Upgrade HAProxy to 2.9.8', 'Hardening loop', 'done, verified'], ['Deny /admin/* at the frontend', 'On-call', 'done'], ['Admin API on a separate port with mTLS only', 'ML platform', 'open'], ['Patch SLA: critical CVEs on edge components within 24 h', 'Security', 'open']],
      root: 'HAProxy 2.9.7 parsed some HTTP/2 to HTTP/1.1 downgrades inconsistently, so a smuggled second request reached the backend. The model server exposed an unauthenticated admin endpoint on the same port as inference.',
      follow: ['Separate the admin API: own port, mTLS, never routed by HAProxy.', 'Patch edge components within 24 h of a critical CVE.', 'Keep clte and reload enabled.'],
      watch: { id: 'W-2047', name: 'Request-smuggling watch', sig: ['clte', 'reload'], any: 1, remedy: [{ agent: 'harden', label: 'Upgrade HAProxy to 2.9.8 (seamless reload)', verdict: 'sec:h2', prop: { kind: 'layer', arg: 'h2', finding: 'cveh2' } }] } }
  ];

  /* PM-0001: the postmortem of this agent system's own failures in pre-production testing */
  const PM0001 = { id: 'PM-0001', title: 'Agent loops misbehaving in pre-production testing', sev: 'SEV3', dom: 'agents', when: 'Sat 26 Dec, build and test of the agent loops',
    summary: 'While the HAProxy, hardening, observability and orchestrator loops were being built, scenario sweeps in Auto and Advise and a browser click-through found nine defects in which an agent made an incident worse, stalled, or misreported it. In the worst, the HAProxy loop turned 2 failing servers into 6 by measuring its health probe through the request queue it had just overloaded. None reached users: every one was caught by the test harness before release. Most share one cause: agents acted on signals that their own actions changed, and nobody checked what an action did to the system as a whole.',
    figs: [['9', 'agent defects found'], ['0', 'reached users'], ['17 × 2', 'scenarios × modes swept per change'], ['5', 'lessons now enforced by the loops']],
    detect: 'All nine were found by the headless scenario sweep (every scenario, every agent in Auto, then in Advise, graded by the same postmortem engine players see) and one Chrome DevTools click-through that approved proposals by hand. Advise mode was never affected: every defect needed an agent acting on its own, or a human approving a partial plan.',
    timeline: [
      ['sweep 1', 'HAProxy loop', 'Intermittent 5xx: ejects 2 failing servers, then all 6 go DOWN and errors reach 100%. The GPU probe timed requests through the queue, which the ejection had overloaded'],
      ['sweep 1', 'HAProxy loop', 'after the drain, MAINT state follows the rescheduled pods to a healthy node, keeping them out of rotation'],
      ['sweep 1', 'Observability loop', 'raises a threshold, then demotes the same rule minutes later, judging the new rule on the old rule\'s history; also scores "approvals waiting" against user impact'],
      ['sweep 2', 'Hardening loop', 'a restart-only proposal waiting for approval sits at the head of its queue; hitless high-CVSS fixes behind it never run'],
      ['click-through', 'HAProxy loop', 'on-call approves a weight cut on one of two throttled pods; its sibling on the same node takes the load and starts timing out'],
      ['click-through', 'HAProxy loop', 'weight cut on the throttled node at peak traffic: the four remaining servers run at 97% and p99 hits 2 s'],
      ['click-through', 'Runtime', 'proposals queued in Advise never run after the switch to Auto; the drain that would fix Tail latency waits forever'],
      ['sweep 3', 'Hardening + orchestrator', 'Rolling crashes goes from 3 to 17 min: the WAF fix queues behind an unrelated SSH fix with the same CVSS, and the rescan task scans nodes before the gateway'],
      ['sweep 3', 'Orchestrator', 'escalates a contained SEV1 because it ignored its own replayed fix; reports credit "the page" because the first signal was recorded a minute late']],
    loop: 'Each defect was fixed and the sweep re-run until all agent-handled scenarios resolved and Advise changed nothing. Five of the fixes generalise, so they are now lessons the loops enforce for every action, not patches to one playbook.',
    tasks: [['Probe on a priority lane; outlier detection on real request latency', 'agents/haproxy.js', 'done'], ['Server state keyed by pod and node', 'agents/haproxy.js', 'done'], ['Weight cuts per node, with a capacity guard (under 85% after the cut)', 'agents/haproxy.js', 'done'], ['Skip findings already waiting for approval', 'agents/hardening.js', 'done'], ['Run queued proposals when an agent switches to Auto, through the gate', 'agents/runtime.js', 'done'], ['Reset the scoring window after tuning; never score non-impact rules', 'agents/observability.js', 'done'], ['Active-attack findings first; gateway audit first on rescan', 'agents/hardening.js', 'done'], ['Count the orchestrator\'s own actions; credit the first signal from when it started', 'agents/orchestrator.js', 'done'], ['Regression guard: undo a reversible action that makes bad requests jump', 'agents/runtime.js', 'done'], ['Postmortem loop: every incident review feeds lessons back into the agents', 'agents/postmortem.js', 'done']],
    root: 'Three patterns. (1) Agents judged an action by a signal the action itself changed (probe latency, per-target latency, a rule\'s own history), so a harmful step looked like confirmation. (2) Actions were planned per target, not per failure domain or for the fleet as a whole: one pod instead of the node, one node without checking the others\' headroom. (3) The loop machinery had untested paths: mode changes, queue ordering, and self-accounting.',
    follow: ['Every reversible action is checked against fleet-wide bad requests after it runs, and undone if they jump (regression guard, now in the runtime).', 'Every incident gets a postmortem review whose lessons are fed back into the loops: avoid, needs approval, learn the on-call\'s fix, keep detection rules, exempt from holds.', 'Keep the Auto and Advise scenario sweep as the release gate for any agent change.', 'Test mode transitions and human partial approvals explicitly; both found defects that sweeps alone missed.'],
    lessons: [
      { id: 'L-1', src: 'PM-0001', type: 'guard', status: 'active', used: 0, text: 'Probe health on a priority lane: never judge a server by latency your own ejection just caused.', where: 'agents/haproxy.js' },
      { id: 'L-2', src: 'PM-0001', type: 'guard', status: 'active', used: 0, text: 'Act per failure domain: cut weight for every slow server on a node, never one of them.', where: 'agents/haproxy.js' },
      { id: 'L-3', src: 'PM-0001', type: 'guard', status: 'active', used: 0, text: 'Before taking capacity out, check the rest of the fleet stays under 85% utilisation.', where: 'agents/haproxy.js' },
      { id: 'L-4', src: 'PM-0001', type: 'guard', status: 'active', used: 0, text: 'After a tuning change, score the rule afresh; never judge the new rule by the old rule\'s history.', where: 'agents/observability.js' },
      { id: 'L-5', src: 'PM-0001', type: 'guard', status: 'active', used: 0, text: 'Regression guard: undo a reversible action if fleet-wide bad requests jump after it, and record why.', where: 'agents/runtime.js' }] };

  /* reports and watches outlive a single scenario */
  let archive = null;
  function boot(S) {
    if (!archive) archive = { reports: [{ ...PM0001 }, ...SAMPLES.map(r => ({ ...r }))], watches: SAMPLES.map(r => ({ ...r.watch, inc: r.id, title: r.title, hits: 0, last: null, made: 'sample' })), n: 2051, lessons: PM0001.lessons.map(l => ({ ...l })), ln: PM0001.lessons.length + 1 };
    S.orch.arc = archive;
  }

  function newInc(S, api, dom, why) {
    const O = S.orch, A = O.arc;
    const inc = O.inc = { id: 'INC-' + A.n++, t0: S.t, dom, cmd: CMD[dom], first: {}, cnt: {}, ev: [], peak: 0, u0: S.used, a0: S.acts.length, mit: null, esc: null, recur: null, calm: 0, sev: 'SEV2' };
    // rules already firing when the incident opens: credit them with when they started
    for (const [id, r] of Object.entries(S.obs.rules)) if (r.firing) { inc.first[id] = S.t - Math.max(0, r.pend - 1 - r.for); inc.cnt[id] = r.pend; }
    ev(S, 'Orchestrator', `opens ${inc.id} (${dom}): ${why}; commander: ${inc.cmd ? Agents.get(inc.cmd).name : 'on-call (no agent owns this domain)'}`);
    Agents.trace(S, 'orch', 'decide', `open ${inc.id} · ${dom} · ${why} · commander ${inc.cmd ? Agents.get(inc.cmd).short : 'on-call'}`);
    if (dom === 'security') { const h = Agents.get('harden'); h.task && h.task(S, 'rescan'); ev(S, 'Orchestrator', 'tasks the hardening loop with an immediate rescan'); Agents.trace(S, 'orch', 'act', 'task hardening: rescan gateway, nodes and images now'); }
    if (!inc.cmd) {
      const w = A.watches.find(x => x.on && x.remedy.length);
      if (w) { ev(S, 'Orchestrator', `no agent owns ${dom} incidents, but watch ${w.id} has a learned fix: trying it before paging`); Agents.trace(S, 'orch', 'decide', `${inc.id}: learned fix available from ${w.inc}; replay before escalating`); }
      else escalate(S, api, 'no agent playbook covers model and data incidents');
    }
    return inc;
  }
  function ev(S, who, text) { const i = S.orch.inc; if (i) i.ev.push([S.t, who, text]); }
  function escalate(S, api, why) {
    const i = S.orch.inc; if (!i || i.esc != null) return;
    i.esc = S.t; ev(S, 'Orchestrator', `escalates to the on-call: ${why}`);
    Agents.trace(S, 'orch', 'guard', `escalate ${i.id} to on-call: ${why}`);
    api.page(S, `Orchestrator escalated ${i.id}: ${why}.`);
  }

  function signature(S, inc) {
    return Object.keys(inc.cnt).filter(id => inc.cnt[id] >= 1 && !GENERIC.includes(id));
  }

  function report(S, api, inc, pm) {
    const A = S.orch.arc, clk = api.clock, sc = pm || {};
    const dur = S.t - inc.t0, burned = S.used - inc.u0;
    // alert-tuning housekeeping stays out of the report; turning a rule on stays in
    const acts = S.acts.slice(inc.a0).filter(a => !(a.who === 'obs' && !/Turn on rule/.test(a.label)));
    const sig = signature(S, inc);
    const firsts = Object.entries(inc.first).filter(([id]) => !GENERIC.includes(id)).sort((a, b) => a[1] - b[1]);
    const any = Object.entries(inc.first).filter(([id]) => !['gpu', 'redis8', 'appr', 'secf'].includes(id)).sort((a, b) => a[1] - b[1]);
    const d0 = (firsts[0] || any[0] || [null, inc.t0]);
    const R = S.obs.rules, how = id => !id ? 'the page' : R[id].origin === 'watch' ? `the post-incident watch rule "${api.ruleName(id)}"` : !R[id].on || R[id].origin === 'agent' ? `the observability loop's shadow rule "${api.ruleName(id)}"` : `alert rule "${api.ruleName(id)}"`;
    const paged = S.pagedAt != null && S.pagedAt >= inc.t0 - 30 ? S.pagedAt : null;
    const auto = d0[0] && (paged == null || d0[1] < paged);
    const agentActs = acts.filter(a => a.who && a.who !== 'you' && a.v !== 'look');
    const fixedBy = agentActs.filter(a => a.v === 'fix'), humanFix = acts.filter(a => a.who === 'you' && a.v === 'fix');
    const cmd = inc.cmd ? Agents.get(inc.cmd) : null;
    const steps = cmd ? S.ag[inc.cmd].trace.filter(x => x.t >= inc.t0 && x.phase !== 'observe' && !/^mode |^change freeze/.test(x.msg)).slice(-6).map(x => `${x.phase}: ${x.msg}`) : [];
    const fu = (sc.ideal || '').split('Follow-ups:')[1];
    const added = Object.values(R).filter(r => r.on && r.origin === 'agent' && r.ring.length && !GENERIC.includes(r.id)).map(r => api.ruleName(r.id));
    const r = {
      id: inc.id, title: sc.name || `${inc.dom[0].toUpperCase() + inc.dom.slice(1)} incident: ${api.ruleName(d0[0] || 'burn_slow')}`, sev: inc.sev, dom: inc.dom, when: `Today, ${clk(inc.t0)}–${clk(S.t)}`,
      summary: `${sc.name ? sc.name + '. ' : ''}Users were affected for ${inc.mit != null ? inc.mit - inc.t0 : dur} min and ${burned.toFixed(1)} min of error budget burned. ${auto ? `Autodetected by ${how(d0[0])}${paged != null ? `, ${paged - d0[1]} min before the on-call was paged` : ''}.` : 'Detected by the page.'} ${fixedBy.length ? `Fixed by ${[...new Set(fixedBy.map(a => a.who === 'orch' ? `the orchestrator, replaying the fix from ${inc.recur || 'an earlier incident'}` : `the ${Agents.get(a.who).short} loop`))].join(' and ')}${humanFix.length ? ', with the on-call' : ''}.` : humanFix.length ? 'Fixed by the on-call.' : 'Resolved without a recorded fix.'}${inc.recur ? ` Recurrence of ${inc.recur}, recognised by its post-incident watch.` : ''}`,
      figs: [[dur + ' min', 'duration'], [burned.toFixed(1) + ' min', 'error budget burned'], [auto ? `${Math.max(0, d0[1] - (pm ? S.sAt : inc.t0))} min` : '–', 'start to detection'], [String(agentActs.length), 'agent actions']],
      detect: auto ? `Autodetected at ${clk(d0[1])} by ${how(d0[0])}.${firsts.length > 1 ? ` Also fired: ${firsts.slice(1, 4).map(([id]) => api.ruleName(id)).join(', ')}.` : ''}${paged != null ? ` The on-call was paged at ${clk(paged)}.` : ''}` : `Detected when the on-call was paged at ${clk(paged ?? inc.t0)}.`,
      timeline: [...inc.ev, ...acts.map(a => [S.sAt + a.t, a.who === 'you' ? 'On-call' : Agents.get(a.who).name, a.label.replace(/^(Agent|Approved) [^:]+: /, a.label.startsWith('Approved') ? 'approved: ' : '') + (a.v !== 'look' && a.v !== 'agent' && a.v !== 'sec' ? ` (${({ fix: 'fixed it', help: 'mitigated', noop: 'no effect', harm: 'made it worse' })[a.v] || a.v})` : '')])]
        .sort((a, b) => a[0] - b[0]).slice(0, 40).map(([t, w, x]) => [clk(t), w, x]),
      loop: cmd ? `${cmd.name} as commander. ${steps.length ? steps.join(' · ') : 'It had nothing to do: no finding or probe matched.'}` : 'No agent owns this domain, so the orchestrator escalated to the on-call at once and the agents only assisted.',
      tasks: acts.filter(a => a.v !== 'look').map(a => [a.label.replace(/^(Agent|Approved) [^:]+: /, ''), a.who === 'you' ? 'On-call' : (a.label.startsWith('Approved') ? 'On-call approved, ' : '') + Agents.get(a.who).short + ' loop', ({ fix: 'done, fixed it', help: 'done, mitigated', noop: 'done, no effect', harm: 'made it worse', agent: 'done', sec: 'done' })[a.v] || 'done']),
      root: sc.root || 'Not determined: there was no scenario behind this incident.',
      follow: [...(fu ? fu.split(/,(?![^(]*\))|\. /).map(x => x.trim().replace(/\.$/, '')).filter(Boolean).map(x => x[0].toUpperCase() + x.slice(1) + '.') : []), ...added.map(n => `Keep "${n}" on: the observability loop enabled it during this incident.`)]
    };
    if (inc.recur) {
      const w = A.watches.find(x => x.inc === inc.recur);
      r.watch = w ? { id: w.id, name: w.name, sig: w.sig, remedy: w.remedy } : null;
      r.follow.push(`No new watch: ${w ? w.id : 'the existing watch'} recognised this as a recurrence of ${inc.recur} and stays on. Two incidents with the same signature: fix the cause, not just the symptom.`);
    } else if (sig.length) {
      const remedy = [];
      for (const [id, A2] of Object.entries(S.ag)) for (const h of (A2.done ? S.orch.done.filter(d => d.agent === id && d.t >= inc.t0) : [])) if (REPLAYABLE.includes(h.prop.kind) && (h.v === 'fix' || h.v === 'help') && !remedy.some(x => x.prop.arg === h.prop.arg)) remedy.push({ agent: id, label: h.label, verdict: h.prop.verdict, prop: h.prop });
      r.watch = { id: 'W-' + inc.id.slice(4), name: `${r.title} recurrence watch`, sig, any: sig.length > 2 ? 0 : 1, remedy };
      A.watches.push({ ...r.watch, inc: r.id, title: r.title, hits: 0, last: null, made: 'live', t0: S.t });
      for (const id of sig) if (!R[id].on) { R[id].on = true; R[id].origin = 'watch'; }
      r.follow.push(`Post-incident watch ${r.watch.id} started: it watches for ${sig.map(id => api.ruleName(id)).join(' + ')}${remedy.length ? ` and proposes replaying: ${remedy.map(x => x.label).join('; ')}` : ''}.`);
    } else r.follow.push('No post-incident watch: no specific signal separated this incident from normal traffic. The observability loop logged it as a blind spot.');
    r.ctx = { sig, all: Object.keys(inc.first), dom: inc.dom, a0: inc.a0, t0: inc.t0, paged, auto: !!auto, recur: inc.recur, esc: inc.esc, scen: S.scen || null, burned, dur };
    A.reports.unshift(r);
    Agents.trace(S, 'orch', 'act', `report ${r.id} written${inc.recur ? `; existing watch ${r.watch ? r.watch.id : ''} caught the recurrence` : r.watch ? `; watch ${r.watch.id} started on ${sig.join(' + ')}` : ''}`);
    return r;
  }

  Agents.register({
    id: 'orch', order: 0, name: 'Orchestrator', short: 'Orchestrator', file: 'agents/orchestrator.js', every: 1, defaultMode: 'advise',
    blurb: 'Opens and classifies incidents, names a commander agent, holds conflicting or excessive automated changes, escalates to you, writes the incident report and starts a watch loop for the same signature.',
    init(S) { S.orch = { inc: null, pre: 0, chg: [], dis: null, done: [] }; boot(S); for (const w of S.orch.arc.watches) for (const id of w.sig) if (S.obs.rules[id] && !S.obs.rules[id].on) { S.obs.rules[id].on = true; S.obs.rules[id].origin = 'watch'; } },

    on(S, e, d, api) {
      const O = S.orch;
      if (e === 'exec') {
        O.done.push({ t: S.t, agent: d.agent, prop: d.prop, label: d.label, v: d.v });
        if (d.agent !== 'obs' && d.by !== 'human') { O.chg.push(S.t); if (/^(drain|isolate|restart|rollback)/.test(d.prop.verdict || '')) O.dis = { t: S.t, label: d.label }; }
      }
      if (e === 'resolved' && S.ag.orch.mode !== 'off') {
        const inc = O.inc || newInc(S, api, 'availability', 'opened at the page');
        inc.t0 = Math.min(inc.t0, S.sAt);
        ev(S, 'Orchestrator', `resolves ${inc.id}: stable for 10 min`);
        const r = report(S, api, inc, d); d.report = r.id; O.inc = null;
      }
    },

    post(S, api) {
      if (!S.orch || S.ag.orch.mode === 'off') return;
      const O = S.orch, i = O.inc; if (!i) return;
      for (const [id, r] of Object.entries(S.obs.rules)) if (r.firing) { i.cnt[id] = (i.cnt[id] || 0) + 1; if (i.first[id] == null) { i.first[id] = S.t; if (!GENERIC.includes(id)) ev(S, r.on ? 'Alert rule' : 'Shadow rule', `${api.ruleName(id)} fires`); } }
      i.peak = Math.max(i.peak, S.m.burn);
    },

    alerts(S, api) {
      if (!S.orch || S.ag.orch.mode === 'off') return [];
      const a = S.orch.arc.watches.filter(w => w.on).map(w => ['crit', `Recurrence of ${w.inc} suspected (${w.title}): ${w.sig.map(id => api.ruleName(id)).join(' + ')} · ${w.id}`]);
      const i = S.orch.inc;
      if (i && i.esc != null) a.push(['warn', `${i.id} escalated to you by the orchestrator`]);
      return a;
    },

    observe(S, api) {
      const O = S.orch, impact = api.impact(S), sec = SEC.filter(id => firing(S, id)), model = MODEL.filter(id => firing(S, id));
      // post-incident watch loops
      const matched = [];
      for (const w of O.arc.watches) {
        const hit = w.sig.filter(id => firing(S, id)).length, on = w.any ? hit >= 1 : hit === w.sig.length;
        if (on && !w.on) { w.hits++; w.last = S.t; matched.push(w); Agents.trace(S, 'orch', 'observe', `watch ${w.id} matched: ${w.sig.filter(id => firing(S, id)).join(' + ')} looks like ${w.inc}`); }
        w.on = on;
      }
      // incident lifecycle
      const wOn = O.arc.watches.filter(w => w.on);
      O.pre = impact || sec.length || wOn.length ? O.pre + 1 : 0;
      let i = O.inc;
      // a matching watch opens the incident at once, so its replay is part of the record
      if (!i && O.pre >= (sec.length || wOn.length ? 1 : 2)) {
        const dom = sec.length ? 'security' : model.length ? 'model' : 'availability';
        i = newInc(S, api, dom, !sec.length && wOn.length ? `watch ${wOn[0].id} matched (${wOn[0].title})` : sec.length ? sec.map(id => api.ruleName(id)).join(', ') : model.length ? model.map(id => api.ruleName(id)).join(', ') : `user impact (burn ${S.m.burn.toFixed(0)}×)`);
      }
      if (i) {
        if (sec.length && i.dom !== 'security') { i.dom = 'security'; i.cmd = 'harden'; ev(S, 'Orchestrator', 'reclassifies as security; commander: hardening loop'); Agents.trace(S, 'orch', 'decide', `${i.id} reclassified as security (${sec.join(', ')}); commander Hardening`); const h = Agents.get('harden'); h.task && h.task(S, 'rescan'); }
        const w = matched[0] || O.arc.watches.find(x => x.on);
        if (w && !i.recur) { i.recur = w.inc; ev(S, `Watch ${w.id}`, `matches: this looks like ${w.inc} (${w.title})`); }
        i.sev = (i.dom === 'security' && impact) || i.peak >= 50 ? 'SEV1' : impact ? 'SEV2' : 'SEV3';
        if (impact) i.calm = 0; else { if (i.mit == null) { i.mit = S.t; ev(S, 'Orchestrator', 'user impact has stopped'); } i.calm++; }
        if (impact) i.mit = null;
        const helped = O.done.some(d => d.t >= i.t0 && (d.v === 'fix' || d.v === 'help'));
        if (impact && S.t - i.t0 >= 8 && !helped) escalate(S, api, 'nothing the agents did has helped after 8 min');
        if (i.dom === 'security' && i.sev === 'SEV1' && S.t - i.t0 >= 3 && !helped) escalate(S, api, 'SEV1 security incident with no containment after 3 min');
        // incidents with no scenario behind them close on their own
        if (!api.incidentOpen(S) && i.calm >= 5 && !sec.length) { ev(S, 'Orchestrator', `resolves ${i.id}: 5 calm minutes`); report(S, api, i, null); O.inc = null; i = null; }
      }
      const n = O.chg.filter(t => t > S.t - 10).length;
      return { matched, summary: i ? `${i.id} ${i.sev} ${i.dom} · commander ${i.cmd ? Agents.get(i.cmd).short : 'on-call'}${i.recur ? ' · recurrence of ' + i.recur : ''}` : `no open incident · ${O.arc.watches.length} watch loops running` };
    },

    decide(S, o) {
      const P = [];
      for (const w of S.orch.arc.watches.filter(x => x.on)) for (const [k, r] of w.remedy.entries()) {
        if (r.prop && r.prop.kind === 'layer' && S.sec.layers[r.prop.arg]) continue;
        if (w.done && w.done[k] != null && S.t - w.done[k] < 30) continue;
        P.push({ key: `replay:${w.id}:${k}`, kind: 'replay', arg: w.id, idx: k, verdict: r.verdict, neutral: 'agent', crit: true, label: `Replay ${w.inc} fix: ${r.label}`, why: `Watch ${w.id} matched the signature of ${w.inc} (${w.title}). ${r.lever ? `The on-call fixed it this way last time; the postmortem loop learned it (${r.lesson}).` : 'This fixed it last time.'}`, verifyIn: 4 });
      }
      return P;
    },
    stillValid(S, p) { const w = S.orch.arc.watches.find(x => x.id === p.arg), r = w && w.remedy[p.idx]; return !!(w && w.on && r && !(r.prop && r.prop.kind === 'layer' && S.sec.layers[r.prop.arg]) && !(w.done && w.done[p.idx] != null && S.t - w.done[p.idx] < 30)); },
    apply(S, p, api) {
      const w = S.orch.arc.watches.find(x => x.id === p.arg), r = w.remedy[p.idx];
      (w.done = w.done || {})[p.idx] = S.t;
      if (r.lever) { api.log(S, 'orchestrator', 'info', `replaying the on-call's fix from ${w.inc} (learned in ${r.lesson}): ${r.label}`); api.replay(S, r.lever); }
      else { const m = Agents.get(r.agent); api.log(S, 'orchestrator', 'info', `replaying ${w.inc} remediation through the ${m.short} loop: ${r.label}`); m.apply(S, { ...r.prop }, api); }
      ev(S, 'Orchestrator', `replays ${w.inc} remediation: ${r.label}`);
    },
    // a replay worked if the signature went away or bad requests clearly fell
    verify(S, rec) {
      const w = S.orch.arc.watches.find(x => x.id === rec.arg);
      if (!w || !w.on || S.m.bad < .01 || S.m.bad < rec.base.bad * .7) return true;
      return S.t - rec.at >= 12 ? false : null;
    },

    gate(S, m, p) {
      if (m.id === 'obs' || S.ag.orch.mode !== 'auto') return null;
      const O = S.orch, i = O.inc, n = O.chg.filter(t => t > S.t - 10).length;
      const why = this.why(S, m, p, O, i, n);
      const ex = why && Agents.lessonFor && Agents.lessonFor(S, 'exempt', m.id, p);
      if (ex) { ex.hits = ex.hits || {}; if (!ex.hits[p.key]) { ex.hits[p.key] = 1; ex.used++; Agents.trace(S, 'orch', 'guard', `lesson ${ex.id}: letting "${p.label}" through (${why.split('.')[0].toLowerCase()})`); } return null; }
      if (why) { O.holds = O.holds || []; if (!O.holds.some(h => h.key === p.key && h.t > S.t - 30)) O.holds.push({ t: S.t, key: p.key, agent: m.id, verdict: p.verdict, kind: p.kind, label: p.label, why }); }
      return why;
    },
    why(S, m, p, O, i, n) {
      const dis = /^(drain|isolate|restart|rollback)/.test(p.verdict || '');
      if (dis && O.dis && S.t - O.dis.t < 5) return `Another disruptive change ("${O.dis.label}") went out ${S.t - O.dis.t} min ago; waiting for it to settle.`;
      if (n >= 5) return 'Change budget spent: 5 automated production changes in the last 10 min.';
      if (i && i.dom !== 'security' && m.id === 'harden' && !p.crit) return `${i.id} is an ${i.dom} incident; hardening changes wait unless critical.`;
      return null;
    },

    panel(S, api) {
      const O = S.orch, i = O.inc, n = O.chg.filter(t => t > S.t - 10).length;
      const inc = i ? `<div class="incbox"><b>${esc(i.id)}</b> <span class="chip sv-${i.sev === 'SEV1' ? 'crit' : 'high'}">${i.sev}</span> ${esc(i.dom)} · open ${S.t - i.t0} min<br>commander: ${esc(i.cmd ? Agents.get(i.cmd).name : 'on-call')}${i.recur ? `<br>recurrence of <b>${esc(i.recur)}</b>` : ''}${i.esc != null ? '<br><b class="hi">escalated to you</b>' : ''}${i.mit != null ? `<br>impact stopped ${S.t - i.mit} min ago` : ''}</div>` : '<p class="sub" style="margin:0">No open incident.</p>';
      const held = Object.values(S.ag).reduce((a, x) => a + x.props.filter(p => p.held).length, 0);
      const ws = O.arc.watches.slice().reverse().map(w => `<li class="${w.on ? 'on' : ''}"><b>${esc(w.id)}</b> ${esc(w.title)}<br><span class="sub">${w.sig.map(id => esc(api.ruleName(id))).join(' + ')} · ${w.on ? '<b class="hi">MATCHING NOW</b>' : w.hits ? `matched ${w.hits}×` : 'watching, no match'}</span></li>`).join('');
      return `${inc}<div class="kv"><span>change budget</span><b class="${n >= 5 ? 'hi' : ''}">${n}/5 in 10 min</b><span>held changes</span><b>${held}</b><span>reports</span><b>${O.arc.reports.length}, see below</b></div>
        <h4>Post-incident watch loops</h4><ul class="watches">${ws}</ul>`;
    },

    sourceTitle: 'Orchestrator policy',
    source: `# agents/orchestrator.js, every minute
open:      2 min of user impact, or any security signal (keyspike, smallamt, gpumis, egress, clte, reload, body)
classify:  security signal -> security, commander hardening loop (rescan at once)
           AUC / drift / data rules -> model, commander on-call (escalate at once)
           otherwise -> availability, commander HAProxy loop
gate:      every automated change from another agent, when the orchestrator is in Auto
           - at most 5 production changes in 10 min (alert tuning exempt)
           - no disruptive change (drain, quarantine, restart, rollback) within 5 min of another
           - hardening waits during a non-security incident unless the finding is critical
escalate:  page the on-call if nothing has helped after 8 min,
           or after 3 min of an uncontained SEV1 security incident
resolve:   scenario stable for 10 min, or 5 calm min with no scenario
report:    timeline, detection, commander loop trace, tasks, impact, root cause, follow-ups
watch:     a new loop on the incident's specific signal signature; its rules are switched on;
           on a match it raises "Recurrence of INC-..." and proposes replaying the fix
           (only replayable kinds: health-check switch, retry budget, balance, security layer)`
  });

  /* ---------- the Incident reports section ---------- */
  function md(r) {
    const L = [`# ${r.id}: ${r.title}`, '', `${r.sev} · ${r.dom} · ${r.when}${r.sample ? ' · sample report' : ''}`, '', r.summary, '', r.figs.map(f => `- **${f[0]}** ${f[1]}`).join('\n'), '', '## Detection', r.detect, '', '## Timeline', ...r.timeline.map(x => `- ${x[0]} **${x[1]}**: ${x[2]}`), '', '## Agentic loop and remediation', r.loop, '', '| Task | Owner | Status |', '| --- | --- | --- |', ...r.tasks.map(t => `| ${t.join(' | ')} |`), '', '## Root cause', r.root, '', '## Follow-ups', ...r.follow.map(f => `- ${f}`)];
    if (r.review) L.push('', '## Postmortem review', '**Went well**', ...r.review.good.map(x => `- ${x}`), '', '**Went badly**', ...r.review.bad.map(x => `- ${x}`));
    const les = archive ? archive.lessons.filter(l => l.src === r.id) : [];
    if (les.length) L.push('', '## Lessons fed back into the agent loops', ...les.map(l => `- ${l.id} (${TYPES[l.type] || l.type}, ${l.status}): ${l.text}`));
    if (r.watch) L.push('', '## Observability loop added', `${r.watch.id} ${r.watch.name}: watches ${r.watch.sig.join(' + ')}${r.watch.remedy.length ? `; on a match proposes ${r.watch.remedy.map(x => x.label).join('; ')}` : ''}.`);
    return L.join('\n');
  }
  function reviewHTML(S, r) {
    const L = S.orch.arc.lessons.filter(l => l.src === r.id), v = r.review;
    if (!v && !L.length) return '';
    const st = { active: 'in force', proposed: 'waiting for approval', rejected: 'rejected' };
    return `<h4>Postmortem review, fed back into the loops</h4>${v ? `<div class="rv"><div><b>Went well</b><ul>${v.good.map(x => `<li>${esc(x)}</li>`).join('') || '<li>Nothing stood out.</li>'}</ul></div><div><b>Went badly</b><ul>${v.bad.map(x => `<li>${esc(x)}</li>`).join('') || '<li>Nothing stood out.</li>'}</ul></div></div>` : ''}
      <ul class="lessons">${L.map(l => `<li><span class="chip lt-${l.type}">${esc(TYPES[l.type] || l.type)}</span> <b>${esc(l.id)}</b> ${esc(l.text)} <span class="sub">· ${esc(st[l.status] || l.status)}${l.where ? ' · ' + esc(l.where) : ''}${l.used ? ` · applied ${l.used}×` : ''}</span></li>`).join('') || '<li class="sub">No lessons: nothing to change in the loops.</li>'}</ul>`;
  }
  const TYPES = { guard: 'guardrail', avoid: 'avoid', approve: 'needs approval', learn: 'learned fix', detect: 'detection', exempt: 'exempt from holds', note: 'for on-call' };
  function html(S, api, r) {
    const w = S.orch.arc.watches.find(x => x.id === (r.watch && r.watch.id));
    return `<details class="rep" data-id="${esc(r.id)}"><summary><span class="chip sv-${r.sev === 'SEV1' ? 'crit' : r.sev === 'SEV2' ? 'high' : 'low'}">${r.sev}</span> <b>${esc(r.id)}</b> <span class="rt">${esc(r.title)}</span> <span class="sub">${esc(r.dom)} · ${esc(r.when)}${r.sample ? ' · sample report' : ''}</span></summary>
      <div class="rb"><p class="lede">${esc(r.summary)}</p>
      <div class="rk">${r.figs.map(f => `<div><b>${esc(f[0])}</b><span>${esc(f[1])}</span></div>`).join('')}</div>
      <div class="rc"><div><h4>Detection</h4><p>${esc(r.detect)}</p>
      <h4>Agentic loop and remediation</h4><p>${esc(r.loop)}</p>
      <table class="mini"><thead><tr><th>task</th><th>owner</th><th>status</th></tr></thead><tbody>${r.tasks.map(t => `<tr><td>${esc(t[0])}</td><td>${esc(t[1])}</td><td>${esc(t[2])}</td></tr>`).join('') || '<tr><td colspan="3">No actions recorded.</td></tr>'}</tbody></table>
      <h4>Root cause</h4><p>${esc(r.root)}</p>
      <h4>Follow-ups</h4><ul>${r.follow.map(f => `<li>${esc(f)}</li>`).join('')}</ul>
      ${reviewHTML(S, r)}
      ${r.watch ? `<h4>Observability loop added</h4><p><b>${esc(r.watch.id)} ${esc(r.watch.name)}.</b> Watches ${r.watch.sig.map(id => `"${esc(api.ruleName(id))}"`).join(' + ')} from now on${r.watch.remedy.length ? `; on a match it raises a recurrence alert and proposes: ${esc(r.watch.remedy.map(x => x.label).join('; '))}` : '; on a match it raises a recurrence alert'}. Status: ${w ? (w.on ? '<b class="hi">matching now</b>' : w.hits ? `matched ${w.hits}× this session` : 'watching, no match yet') : 'not running'}.</p>` : ''}</div>
      <div><h4>Timeline</h4><ol class="tl">${r.timeline.map(x => `<li><time>${esc(x[0])}</time><b>${esc(x[1])}</b> ${esc(x[2])}</li>`).join('')}</ol></div></div>
      <button data-copyrep="${esc(r.id)}">Copy as Markdown</button></div></details>`;
  }
  window.Orchestrator = {
    render(el, S, api) {
      const h = S.orch.arc.reports.map(r => html(S, api, r)).join('');
      if (el._h === h) return;
      const open = new Set([...el.querySelectorAll('details[open]')].map(d => d.dataset.id));
      el._h = h; el.innerHTML = h;
      el.querySelectorAll('details').forEach(d => { if (open.has(d.dataset.id)) d.open = true; });
    },
    bind(el, getS) {
      el.addEventListener('click', e => {
        const b = e.target.closest('button[data-copyrep]'); if (!b) return;
        const r = getS().orch.arc.reports.find(x => x.id === b.dataset.copyrep); if (!r) return;
        navigator.clipboard?.writeText(md(r)).then(() => { b.textContent = 'Copied'; setTimeout(() => b.textContent = 'Copy as Markdown', 1500); }, () => { b.textContent = 'Copy blocked'; });
      });
    },
    restore(S) { if (S.orch && S.orch.arc) archive = S.orch.arc; }
  };
})();
