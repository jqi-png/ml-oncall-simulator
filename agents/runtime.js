/* Agent runtime: the shared observe → decide → act → verify loop.
 *
 * Each agent module calls Agents.register({...}) with:
 *   id, name, short, every (ticks between loop runs), blurb
 *   init(S)                 create the component's state on a fresh cluster
 *   sim(S, api)             component behaviour each tick, before metrics
 *   post(S, api)            after metrics are computed each tick
 *   route(S, pod, api)      (optional) load-balancer weight multiplier 0..n
 *   latency(S)              (optional) ms added to every request
 *   alerts(S, api)          (optional) [[level, text], ...]
 *   observe(S, api)         returns an observation; obs.summary is traced when it changes
 *   decide(S, obs, api)     returns proposals: {key, label, why, verdict, neutral, kind, arg, human, verifyIn}
 *   apply(S, prop, api)     carries a proposal out
 *   verify(S, rec, api)     true / false / null (not yet) for an executed proposal
 *   panel(S, api)           HTML for the module's card
 *   tools                   [[id, label, fn(S, api)], ...] extra investigation commands
 *
 * Modes: off (loop does not run), advise (proposals wait for a human), auto (proposals run,
 * except ones marked human:true). Only data lives in S, so the state survives snapshots.
 */
window.Agents = (() => {
  const mods = [];
  const modes = {};
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

  function register(m) { mods.push(m); modes[m.id] = m.defaultMode || 'advise'; }
  const get = id => mods.find(m => m.id === id);

  function init(S) {
    S.ag = {};
    for (const m of mods) {
      S.ag[m.id] = { mode: modes[m.id], runs: 0, trace: [], props: [], pend: [], hist: [], done: 0, ok: 0, fail: 0,
        last: -1, ms: 0, sum: '', phase: 'idle', health: 'ok', why: '' };
      m.init && m.init(S);
    }
  }
  function trace(S, id, phase, msg) {
    const A = S.ag[id]; A.trace.push({ t: S.t, phase, msg }); if (A.trace.length > 60) A.trace.shift();
  }
  function setMode(S, id, mode, why) {
    modes[id] = mode; if (!S.ag[id]) return; const was = S.ag[id].mode; S.ag[id].mode = mode;
    if (was !== mode) trace(S, id, 'guard', `mode ${was} → ${mode}${why ? ': ' + why : ''}`);
    if (mode === 'off') S.ag[id].props = [];
  }
  const sim = (S, api) => mods.forEach(m => m.sim && m.sim(S, api));
  const post = (S, api) => mods.forEach(m => m.post && m.post(S, api));
  const route = (S, p, api) => mods.reduce((w, m) => m.route ? w * m.route(S, p, api) : w, 1);
  const latency = S => mods.reduce((a, m) => a + (m.latency ? m.latency(S) : 0), 0);
  const alerts = (S, api) => mods.flatMap(m => m.alerts ? m.alerts(S, api) : []);
  const tools = () => mods.flatMap(m => m.tools || []);
  // events: modules can listen with on(S, ev, data, api)
  const emit = (S, api, ev, data) => mods.forEach(m => m.on && m.on(S, ev, data, api));
  // the coordinator (a module with gate()) in auto can hold another agent's automated change
  // every other module with a gate() may hold the change; each gate decides when it is active
  function gate(S, api, m, p) {
    for (const g of mods) if (g.gate && g !== m && S.ag[g.id]) { const why = g.gate(S, m, p, api); if (why) return why; }
    return null;
  }
  function hold(S, m, p, why) {
    const A = S.ag[m.id], q = A.props.find(x => x.key === p.key);
    if (q) { if (q.held !== why) { q.held = why; trace(S, m.id, 'guard', `held by orchestrator: ${p.label}. ${why}`); } return; }
    A.props.push({ ...p, at: S.t, held: why }); trace(S, m.id, 'guard', `held by orchestrator: ${p.label}. ${why}`);
  }

  function exec(S, api, m, p, by) {
    const A = S.ag[m.id];
    A.phase = 'act';
    const who = by === 'human' ? `Approved ${m.short}` : `Agent ${m.short}`, label = `${who}: ${p.label}`;
    api.act(p.verdict || 'agent:' + p.kind, label, () => m.apply(S, p, api), m.id, p.neutral || 'agent');
    const last = S.acts[S.acts.length - 1], v = last && last.label === label ? last.v : null;
    trace(S, m.id, 'act', `${by === 'human' ? 'approved by on-call: ' : ''}${p.label}`);
    A.done++;
    A.hist.push({ t: S.t, key: p.key });
    const { held, ...clean } = p;
    A.pend.push({ key: p.key, kind: p.kind, arg: p.arg, label: p.label, at: S.t, due: S.t + (p.verifyIn || 4), base: api.snap(S), prop: clean, by });
    emit(S, api, 'exec', { agent: m.id, prop: clean, by, label: p.label, v });
  }

  /* one pass for every agent that is due; called once per simulated minute */
  function step(S, api) {
    for (const m of mods) {
      const A = S.ag[m.id];
      if (!A || A.mode === 'off') { if (A) A.phase = 'idle'; continue; }
      if (S.t % (m.every || 1)) continue;
      const t0 = performance.now();
      A.runs++; A.last = S.t;
      // VERIFY earlier actions
      for (const r of A.pend.slice()) {
        if (S.t < r.due) continue;
        // regression guard (lesson from PM-0001): a reversible action after which bad requests
        // jumped is undone at once and reported, whatever the module's own verify says
        if (m.undo && m.undoable && m.undoable(r) && S.m.bad > r.base.bad + .03 && S.m.bad > r.base.bad * 1.5) {
          A.pend.splice(A.pend.indexOf(r), 1); A.fail++;
          m.undo(S, r, api);
          trace(S, m.id, 'guard', `regression: bad requests ${(r.base.bad * 100).toFixed(1)}% → ${(S.m.bad * 100).toFixed(1)}% after "${r.label}"; undone`);
          api.log(S, m.id + '-agent', 'warn', `regression guard undid "${r.label}" (bad requests ${(r.base.bad * 100).toFixed(1)}% → ${(S.m.bad * 100).toFixed(1)}%)`);
          emit(S, api, 'regression', { agent: m.id, rec: r });
          continue;
        }
        const v = m.verify ? m.verify(S, r, api) : true;
        if (v === null && S.t < r.due + 10) continue;
        A.pend.splice(A.pend.indexOf(r), 1);
        if (v === false) { A.fail++; trace(S, m.id, 'verify', `FAILED: ${r.label} did not have the expected effect`); }
        else { A.ok++; trace(S, m.id, 'verify', `ok: ${r.label}`); }
        emit(S, api, 'verify', { agent: m.id, label: r.label, ok: v !== false });
      }
      // OBSERVE
      A.phase = 'observe';
      const obs = m.observe(S, api) || {};
      if (obs.summary && obs.summary !== A.sum) { A.sum = obs.summary; trace(S, m.id, 'observe', obs.summary); }
      // DECIDE
      A.phase = 'decide';
      const plan = (m.decide(S, obs, api) || []).filter(p => !A.props.some(q => q.key === p.key) && !A.pend.some(q => q.key === p.key));
      for (const p of plan) {
        trace(S, m.id, 'decide', `${p.label}. ${p.why}`);
        if (A.mode === 'auto' && !p.human) { const why = gate(S, api, m, p); if (why) hold(S, m, p, why); else exec(S, api, m, p, 'agent'); }
        else { A.props.push({ ...p, at: S.t }); if (A.props.length > 8) A.props.shift(); }
      }
      // proposals that no longer apply drop out
      if (m.stillValid) A.props = A.props.filter(p => m.stillValid(S, p, api));
      // switched to auto with proposals still queued from advise: run the ones that need no human
      // (held ones are re-checked against the orchestrator every loop)
      if (A.mode === 'auto') for (const p of A.props.filter(q => !q.human && !plan.includes(q))) {
        const why = gate(S, api, m, p); if (why) { hold(S, m, p, why); continue; }
        A.props.splice(A.props.indexOf(p), 1); exec(S, api, m, p, 'agent');
      }
      if (A.phase === 'decide') A.phase = plan.length ? 'act' : 'observe';
      A.ms = performance.now() - t0;
    }
  }
  function approve(S, api, id, key) {
    const m = get(id), A = S.ag[id], i = A.props.findIndex(p => p.key === key); if (i < 0) return;
    const [p] = A.props.splice(i, 1); exec(S, api, m, p, 'human');
  }
  function dismiss(S, api, id, key) {
    const A = S.ag[id], i = A.props.findIndex(p => p.key === key); if (i < 0) return;
    const [p] = A.props.splice(i, 1); trace(S, id, 'guard', `on-call dismissed: ${p.label}`);
    emit(S, api, 'dismiss', { agent: id, key });
  }

  /* ---------- UI ---------- */
  const PH = ['observe', 'decide', 'act', 'verify'];
  function card(S, api, m, clock) {
    const A = S.ag[m.id];
    const seg = ['off', 'advise', 'auto'].map(x => `<button data-mode="${x}" data-ag="${m.id}" aria-pressed="${A.mode === x}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('');
    const recentVerify = A.trace.length && A.trace[A.trace.length - 1].phase === 'verify';
    const ph = PH.map(x => `<span class="${A.mode !== 'off' && (A.phase === x || (x === 'verify' && recentVerify && A.last === S.t)) ? 'on' : ''}">${x}</span>`).join('<i>→</i>');
    const props = A.props.map(p => `<li class="${p.held ? 'held' : ''}"><div><b>${esc(p.label)}</b><br><span class="sub">${esc(p.why)}</span>${p.held ? `<br><span class="sub"><b>Held by orchestrator:</b> ${esc(p.held)}</span>` : ''}</div><div class="pb"><button data-approve="${esc(p.key)}" data-ag="${m.id}">Approve</button><button data-dismiss="${esc(p.key)}" data-ag="${m.id}">Dismiss</button></div></li>`).join('');
    const tr = A.trace.slice(-9).reverse().map(x => `<li class="${x.phase}"><time>${clock(x.t)}</time><b>${x.phase}</b>${esc(x.msg)}</li>`).join('') || '<li class="sub">Loop has not run yet.</li>';
    return `<article class="agent ${A.mode} ${A.health !== 'ok' ? 'degraded' : ''}" aria-label="${esc(m.name)}">
      <div class="ahd"><div><h3>${esc(m.name)}</h3><div class="sub">${esc(m.file)}</div></div><div class="seg" role="group" aria-label="${esc(m.name)} mode">${seg}</div></div>
      <p class="blurb">${esc(m.blurb)}</p>
      <div class="ooda">${ph}</div>
      <div class="stat">${A.mode === 'off' ? 'Loop stopped.' : `loop #${A.runs} · every ${m.every || 1} min · ${A.ms.toFixed(2)} ms`} · ${A.done} action${A.done === 1 ? '' : 's'} · ${A.ok} verified${A.fail ? `, <b class="hi">${A.fail} failed</b>` : ''}${A.health !== 'ok' ? ` · <b class="hi">${esc(A.health)}</b>` : ''}</div>
      ${m.panel ? m.panel(S, api) : ''}
      ${props ? `<h4>Waiting for your approval</h4><ul class="props">${props}</ul>` : A.mode === 'advise' ? '<p class="sub">No proposals waiting.</p>' : ''}
      <h4>Loop trace</h4><ul class="trace">${tr}</ul>
      ${m.source ? `<details><summary>${esc(m.sourceTitle || 'Scripts')}</summary><pre>${esc(m.source)}</pre></details>` : ''}
    </article>`;
  }
  function render(el, S, api, clock) {
    const html = [...mods].sort((a, b) => (a.order ?? 1) - (b.order ?? 1)).map(m => card(S, api, m, clock)).join('');
    if (el._h === html) return;
    // keep open <details> and trace scroll positions across re-renders
    const open = [...el.querySelectorAll('details')].map(d => d.open), sc = [...el.querySelectorAll('.trace')].map(t => t.scrollTop);
    el._h = html; el.innerHTML = html;
    el.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true; });
    el.querySelectorAll('.trace').forEach((t, i) => { if (sc[i]) t.scrollTop = sc[i]; });
  }
  function bind(el, getS, api, rerender) {
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return; const S = getS(), id = b.dataset.ag; if (!id || S.pm) return;
      if (b.dataset.mode) setMode(S, id, b.dataset.mode, 'set by on-call');
      else if (b.dataset.approve) approve(S, api, id, b.dataset.approve);
      else if (b.dataset.dismiss) dismiss(S, api, id, b.dataset.dismiss);
      rerender();
    });
  }
  return { register, init, sim, post, route, latency, alerts, tools, step, emit, gate, approve, dismiss, setMode, trace, render, bind, mods, get, esc };
})();
