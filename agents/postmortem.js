/* Postmortem feedback loop: every resolved incident is reviewed, and what it teaches is fed
 * back into the other loops as lessons they enforce from then on.
 *
 * Review (when the orchestrator has written the incident report):
 *   went well   autodetection before the page, fixes that worked, replays that worked
 *   went badly  detected only by the page, blind spots, actions that made it worse or did
 *               nothing, failed verifications, regressions the guard undid, fixes the
 *               orchestrator held up, escalations, long time to resolve
 * Lessons (proposed; adopted on approval in Advise, at once in Auto):
 *   avoid           an agent action that made it worse: held next time the same signals fire
 *   needs approval  an agent action that did nothing, failed its check or was undone: it waits
 *                   for a human next time
 *   learned fix     the on-call's fix, when the incident had a specific signal: added to the
 *                   incident's watch loop so the orchestrator replays it on a recurrence
 *   detection       rules that fired but were not paging when the page had to find the
 *                   incident: switched on for good
 *   exempt          a fix the orchestrator held up although it worked: skips the holds next time
 *   for on-call     what the human should do differently (the loops cannot enforce these)
 * Gate: while this loop is not Off, active avoid / needs-approval lessons hold matching
 * automated changes. A lesson matches when 60% of its signals are part of the current incident.
 */
(() => {
  const esc = Agents.esc;
  const NOISE = ['gpu', 'redis8', 'appr', 'secf', 'lbdown', 'burn1h'];
  const TYPES = { guard: 'guardrail', avoid: 'avoid', approve: 'needs approval', learn: 'learned fix', detect: 'detection', exempt: 'exempt from holds', note: 'for on-call' };
  const arc = S => S.orch.arc;
  const names = (api, ids) => ids.map(id => api.ruleName(id)).join(' + ');
  const strip = l => l.replace(/^(Agent|Approved) [^:]+: /, '');

  function current(S) {
    const i = S.orch && S.orch.inc;
    return i ? Object.keys(i.first) : Object.entries(S.obs.rules).filter(([, r]) => r.firing).map(([id]) => id);
  }
  function sigMatch(S, sig) {
    if (!sig || !sig.length) return false;
    const cur = new Set(current(S));
    return sig.filter(id => cur.has(id)).length / sig.length >= .6;
  }
  Agents.lessonFor = (S, type, agent, p) => S.orch && arc(S).lessons.find(l => l.status === 'active' && l.type === type && l.agent === agent &&
    (l.verdict ? l.verdict === p.verdict : l.kind === p.kind) && sigMatch(S, l.sig));

  function add(S, api, L, src) {
    const A = arc(S);
    const same = A.lessons.find(x => x.type === L.type && x.status !== 'rejected' && (x.verdict || null) === (L.verdict || null) && (x.lever || null) === (L.lever || null) && (x.agent || null) === (L.agent || null) && x.text === L.text);
    if (same) { same.seen = (same.seen || 1) + 1; return same; }
    const l = { id: 'L-' + A.ln++, src, status: 'proposed', used: 0, ...L };
    A.lessons.push(l);
    Agents.trace(S, 'pm', 'decide', `lesson ${l.id} (${TYPES[l.type]}): ${l.text}`);
    if (S.ag.pm.mode === 'auto' && l.type !== 'note') adopt(S, api, l);
    if (l.type === 'note') l.status = 'active';
    return l;
  }

  function adopt(S, api, l) {
    l.status = 'active';
    if (l.type === 'detect') for (const id of l.rules) { const r = S.obs.rules[id]; if (r && !r.on) { r.on = true; r.origin = 'lesson'; r.for = Math.max(r.for, 1); } }
    if (l.type === 'learn') {
      const A = arc(S);
      let w = A.watches.find(x => x.id === l.watch);
      if (!w) { w = { id: 'W-' + l.id.slice(2), name: `${l.title} recurrence watch`, sig: l.sig, any: l.sig.length > 2 ? 0 : 1, remedy: [], inc: l.src, title: l.title, hits: 0, last: null, made: 'lesson' }; A.watches.push(w); l.watch = w.id; for (const id of l.sig) { const r = S.obs.rules[id]; if (r && !r.on) { r.on = true; r.origin = 'watch'; } } }
      if (!w.remedy.some(x => x.lever === l.lever)) w.remedy.push({ lever: l.lever, label: l.label, verdict: l.lever, lesson: l.id });
    }
    Agents.trace(S, 'pm', 'act', `adopted ${l.id}: ${l.text}`);
    api.log(S, 'postmortem', 'info', `lesson ${l.id} in force (${TYPES[l.type]}): ${l.text}`);
  }

  function review(S, api, r) {
    const c = r.ctx, A = arc(S), P = S.pmx;
    const acts = S.acts.slice(c.a0).filter(a => a.v !== 'look');
    const good = [], bad = [], sig = c.sig.length ? c.sig : c.all.filter(id => !NOISE.includes(id));
    const L = x => add(S, api, x, r.id);
    // detection
    if (c.auto) good.push(r.detect.split('.')[0] + '.');
    else {
      bad.push(`Detected only by the page${c.paged != null ? ` at ${api.clock(c.paged)}` : ''}.`);
      const shadow = c.sig.filter(id => !S.obs.rules[id].on || S.obs.rules[id].origin === 'agent');
      if (shadow.length) L({ type: 'detect', rules: shadow, sig, text: `Keep ${names(api, shadow)} switched on: ${shadow.length > 1 ? 'they' : 'it'} fired during ${r.id} but did not page anyone.` });
    }
    if (!c.sig.length) { bad.push('No specific signal separated this incident from normal traffic: a blind spot.'); L({ type: 'note', sig, text: `${r.title}: add a metric that is specific to this failure; today only generic latency and error alerts fire.` }); }
    // actions
    for (const a of acts) {
      const agent = a.who && a.who !== 'you' ? a.who : null, label = strip(a.label);
      if (a.v === 'fix' || a.v === 'help') {
        good.push(`${label}: ${a.v === 'fix' ? 'fixed it' : 'mitigated'} (${agent ? Agents.get(agent).short + (a.label.startsWith('Approved') ? ', approved by the on-call' : ' loop') : 'on-call'}).`);
        if (!agent && api.canReplay(a.id)) {
          if (c.sig.length) L({ type: 'learn', lever: a.id, label, sig: c.sig, watch: r.watch && r.watch.id, title: r.title, text: `When ${names(api, c.sig)} fire${c.sig.length > 1 ? '' : 's'}, replay the on-call's fix: ${label}.` });
          else bad.push(`The on-call's fix (${label}) cannot be learned: no specific signal to trigger it.`);
        }
      }
      if (a.v === 'harm') {
        bad.push(`${label} made it worse (${agent ? Agents.get(agent).short + ' loop' : 'on-call'}).`);
        if (agent) L({ type: 'avoid', agent, verdict: a.id, sig, text: `${Agents.get(agent).short}: do not "${label}" when ${names(api, sig)} fire; it made ${r.id} worse.` });
        else L({ type: 'note', sig, text: `On-call: "${label}" made ${r.title} worse.` });
      }
      if (a.v === 'noop' && agent) {
        bad.push(`${label} had no effect (${Agents.get(agent).short} loop).`);
        L({ type: 'approve', agent, verdict: a.id, sig, text: `${Agents.get(agent).short}: ask before "${label}" when ${names(api, sig)} fire; it did nothing in ${r.id}.` });
      }
    }
    for (const v of P.ver.filter(x => x.t >= c.t0 && !x.ok)) {
      const d = S.orch.done.find(x => x.label === v.label && x.agent === v.agent);
      bad.push(`${v.label} failed its verification (${Agents.get(v.agent).short} loop).`);
      if (d) L({ type: 'approve', agent: v.agent, verdict: d.prop.verdict, kind: d.prop.kind, sig, text: `${Agents.get(v.agent).short}: ask before "${v.label}" when ${names(api, sig)} fire; it failed its check in ${r.id}.` });
    }
    for (const g of P.reg.filter(x => x.t >= c.t0)) bad.push(`The regression guard undid "${g.label}" (bad requests ${g.from}% → ${g.to}%).`);
    // holds that delayed a fix
    for (const h of (S.orch.holds || []).filter(x => x.t >= c.t0)) {
      const later = acts.find(a => a.id === h.verdict && (a.v === 'fix' || a.v === 'help') && S.sAt + a.t >= h.t);
      if (later) {
        const wait = S.sAt + later.t - h.t;
        bad.push(`The orchestrator held "${h.label}" for ${wait} min (${h.why.split(':')[0].split(';')[0]}), and it then ${later.v === 'fix' ? 'fixed' : 'mitigated'} the incident.`);
        L({ type: 'exempt', agent: h.agent, verdict: h.verdict, sig, text: `Orchestrator: let "${h.label}" through the change budget and locks when ${names(api, sig)} fire.` });
      }
    }
    if (c.esc != null) bad.push(`Escalated to the on-call after ${c.esc - c.t0} min: no agent playbook contained it.`);
    if (c.dur > 25) bad.push(`Took ${c.dur} min to resolve.`);
    if (c.recur) good.push(`Recognised as a recurrence of ${c.recur} by its watch loop.`);
    r.review = { good, bad };
    const n = A.lessons.filter(l => l.src === r.id).length;
    Agents.trace(S, 'pm', 'observe', `reviewed ${r.id}: ${good.length} went well, ${bad.length} went badly, ${n} lesson${n === 1 ? '' : 's'}`);
    api.log(S, 'postmortem', 'info', `${r.id} reviewed: ${n} lesson${n === 1 ? '' : 's'} for the agent loops`);
    return n;
  }

  Agents.register({
    id: 'pm', order: 2, name: 'Postmortem feedback loop', short: 'Postmortem', file: 'agents/postmortem.js', every: 1, defaultMode: 'advise',
    blurb: 'Reviews every resolved incident and turns what went wrong into lessons the other loops follow: actions to avoid or to ask about first, the on-call\'s fix to replay, alert rules to keep, holds to skip.',
    init(S) {
      S.pmx = { ver: [], reg: [] };
      for (const l of arc(S).lessons) if (l.status === 'active' && l.type === 'detect') for (const id of l.rules) { const r = S.obs.rules[id]; if (r && !r.on) { r.on = true; r.origin = 'lesson'; } }
    },
    on(S, e, d, api) {
      if (e === 'verify') S.pmx.ver.push({ t: S.t, agent: d.agent, label: d.label, ok: d.ok });
      if (e === 'dismiss' && d.agent === 'pm') { const l = arc(S).lessons.find(x => 'adopt:' + x.id === d.key); if (l) { l.status = 'rejected'; Agents.trace(S, 'pm', 'guard', `on-call rejected ${l.id}`); } }
      if (e === 'regression') {
        const r = d.rec, P = S.pmx;
        P.reg.push({ t: S.t, label: r.label, from: (r.base.bad * 100).toFixed(1), to: (S.m.bad * 100).toFixed(1) });
        if (S.ag.pm.mode === 'off') return;
        const sig = current(S).filter(id => !NOISE.includes(id)), i = S.orch.inc;
        add(S, api, { type: 'approve', agent: d.agent, kind: r.kind, verdict: r.prop.verdict, sig, text: `${Agents.get(d.agent).short}: ask before "${r.label.replace(/ on score-\w+| score-\w+/g, ' …')}" when ${names(api, sig)} fire; the regression guard had to undo it.` }, i ? i.id : 'live');
      }
      if (e === 'resolved' && S.ag.pm.mode !== 'off') {
        const r = arc(S).reports.find(x => x.id === d.report);
        if (r && r.ctx) d.lessons = review(S, api, r);
      }
    },
    gate(S, m, p) {
      if (S.ag.pm.mode === 'off') return null;
      const l = Agents.lessonFor(S, 'avoid', m.id, p) || Agents.lessonFor(S, 'approve', m.id, p);
      if (!l) return null;
      l.hits = l.hits || {}; if (!l.hits[p.key]) { l.hits[p.key] = 1; l.used++; }
      return `Lesson ${l.id} from ${l.src}: ${l.text}`;
    },
    observe(S) {
      const L = arc(S).lessons, act = L.filter(l => l.status === 'active').length, pro = L.filter(l => l.status === 'proposed').length;
      return { summary: `${act} lessons in force${pro ? `, ${pro} waiting for approval` : ''}` };
    },
    decide(S) {
      return arc(S).lessons.filter(l => l.status === 'proposed').map(l => ({ key: 'adopt:' + l.id, kind: 'adopt', arg: l.id, verdict: 'agent:adopt', neutral: 'agent', label: `Adopt ${l.id} (${TYPES[l.type]})`, why: `${l.text} From ${l.src}.` }));
    },
    stillValid: (S, p) => { const l = arc(S).lessons.find(x => x.id === p.arg); return !!l && l.status === 'proposed'; },
    apply(S, p, api) { const l = arc(S).lessons.find(x => x.id === p.arg); if (l) adopt(S, api, l); },
    panel(S) {
      const L = arc(S).lessons.slice().reverse().filter(l => l.status !== 'rejected');
      const cnt = Object.keys(TYPES).map(t => [t, L.filter(l => l.type === t && l.status === 'active').length]).filter(x => x[1]);
      return `<div class="kv"><span>in force</span><b>${cnt.map(([t, n]) => `${n} ${TYPES[t]}`).join(', ') || 'none'}</b></div>
        <ul class="lessons">${L.slice(0, 7).map(l => `<li class="${l.status}"><span class="chip lt-${l.type}">${esc(TYPES[l.type])}</span> <b>${esc(l.id)}</b> ${esc(l.text)} <span class="sub">· from ${esc(l.src)}${l.status === 'proposed' ? ' · waiting' : ''}${l.used ? ` · applied ${l.used}×` : ''}${l.seen > 1 ? ` · seen ${l.seen}×` : ''}</span></li>`).join('')}</ul>
        ${L.length > 7 ? `<p class="sub" style="margin:0">${L.length - 7} more in the postmortem lessons command.</p>` : ''}`;
    },
    tools: [['lessons', 'postmortem lessons (all)', (S, api) => {
      const pad = (x, n) => String(x).padEnd(n);
      return pad('id', 6) + pad('type', 18) + pad('status', 10) + pad('from', 10) + pad('used', 6) + 'lesson\n' + arc(S).lessons.map(l => pad(l.id, 6) + pad(TYPES[l.type], 18) + pad(l.status, 10) + pad(l.src, 10) + pad(l.used || 0, 6) + l.text + (l.sig && l.sig.length ? `  [signals: ${l.sig.join(', ')}]` : '')).join('\n');
    }]],
    sourceTitle: 'Review rules and how lessons are enforced',
    source: `# agents/postmortem.js, on every resolved incident (needs the orchestrator's report)
went well:  autodetected before the page · fixes and mitigations · recurrence recognised
went badly: page found it · blind spot · harm / no-effect actions · failed verifications
            regressions undone by the guard · fixes the orchestrator held · escalation · > 25 min

lesson           made from                               enforced by
avoid            agent action graded "made it worse"     postmortem gate: hold the same action
needs approval   agent action with no effect, a failed   postmortem gate: hold until a human
                 verification, or a regression undo      approves it
learned fix      on-call fix or mitigation, when the     added to the incident's watch loop;
                 incident had a specific signal          the orchestrator replays it on a match
detection        specific rules that fired but were      switched on for good (also on reload)
                 not paging when the page found it
exempt           a held change that then fixed it        orchestrator gate lets it through
for on-call      human harm, blind spots                 shown in the report; not enforceable

match: a lesson applies when 60% of its signals are part of the current incident
modes: Advise -> lessons wait for Adopt; Auto -> adopted at once; Off -> no reviews, no gate`
  });
})();
