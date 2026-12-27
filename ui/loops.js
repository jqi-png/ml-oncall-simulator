/* Area XVI · agent loops and scenario simulator, shared by the ML and NET decks.
 *
 * Loops.create({ sim, agents }) runs agents on the sim's clock. Each agent observes the world and proposes
 * changes; a proposal has steps (sim actions), a risk, a verification check and an optional undo. In "advise"
 * a human approves each proposal; in "auto" the orchestrator applies it unless a guardrail holds it:
 *   change budget (5 changes in 10 min), one change per target every 5 min, high-risk changes always need a
 *   human, and a freeze switch. Every applied change is verified after a few minutes; a failed one is undone.
 *
 * Loops.simulator({ sim, events, presets, metrics }) injects events (now or later), runs game-day presets,
 * keeps the impact on a timeline, and can clear what it injected.
 */
(() => {
  const AG_COL = ['#6cf0ff', '#9b8cff', '#7ee0a1', '#ffc46b', '#ff9bd2', '#58d6c9', '#c7a6ff', '#a6e3ff'];
  function create(cfg) {
    const L = { cfg, agents: cfg.agents.map((a, i) => ({ ...a, col: AG_COL[i % AG_COL.length], mode: a.mode || 'advise', n: { prop: 0, applied: 0, ok: 0, fail: 0 }, now: '' })),
      props: [], tl: [], orch: { gate: true, freeze: false, budget: 5, win: 10, recent: [], touched: {} }, cool: {}, seq: 0, mRef: null };
    const S = cfg.sim, M = () => S().M;
    const ev = (a, kind, msg) => { L.tl.unshift({ t: S().now(), a: a ? a.name : 'orchestrator', col: a ? a.col : '#ffd28a', kind, msg }); if (L.tl.length > 120) L.tl.length = 120; };
    function reset() { L.props = []; L.tl = []; L.cool = {}; L.orch.recent = []; L.orch.touched = {}; L.agents.forEach(a => { a.n = { prop: 0, applied: 0, ok: 0, fail: 0 }; }); L.mRef = M(); }
    function hold(p) {
      const o = L.orch, t = M().t; if (!o.gate) return null;
      if (o.freeze) return 'changes frozen by you';
      if (p.risk === 'high') return 'high risk: needs a human';
      o.recent = o.recent.filter(x => t - x < o.win); if (o.recent.length >= o.budget) return `change budget spent (${o.budget} per ${o.win} min)`;
      const last = o.touched[p.target]; if (p.target && last && t - last.t < 5 && last.a !== p.a) return `${last.a} changed ${p.target} ${t - last.t} min ago`;
      return null;
    }
    function apply(p, who) {
      const a = L.agents.find(x => x.id === p.a), m = M(); m.actor = who === 'you' ? null : a.name;
      try { (p.steps || []).forEach(([id, arg]) => S().act(id, arg)); if (p.run) p.run(m); } catch (e) { console.error(e); } finally { m.actor = null; }
      p.st = 'verifying'; p.at = m.t + (p.after || 4); p.by = who; a.n.applied++; L.orch.recent.push(m.t); if (p.target) L.orch.touched[p.target] = { t: m.t, a: a.name };
      ev(a, 'act', `${who === 'you' ? 'approved by you: ' : ''}${p.what}`);
    }
    function tick() {
      const m = M(); if (L.mRef !== m) reset();
      for (const a of L.agents) {
        if (a.observe) try { a.now = a.observe(m) || ''; } catch (e) { a.now = ''; }
        if (a.mode === 'off') continue;
        let found = []; try { found = a.detect(m) || []; } catch (e) { console.error(a.id, e); }
        const keys = new Set(found.map(f => f.key));
        L.props.filter(p => p.a === a.id && p.st === 'waiting' && !keys.has(p.key)).forEach(p => { p.st = 'cleared'; ev(a, 'info', `no longer needed: ${p.what}`); });
        for (const f of found) {
          if (L.props.some(p => p.a === a.id && p.key === f.key && (p.st === 'waiting' || p.st === 'verifying'))) continue;
          if ((L.cool[a.id + f.key] || -1) > m.t) continue;
          const p = { ...f, id: ++L.seq, a: a.id, st: 'waiting', t: S().now(), t0: m.t }; L.props.unshift(p); a.n.prop++;
          ev(a, 'propose', `${f.what} — ${f.why}`);
          if (a.mode === 'auto') { const h = hold(p); if (h) { p.held = h; ev(null, 'hold', `held ${a.name}: ${h}`); } else apply(p, 'auto'); }
        }
        // re-try held proposals in auto once the guardrail clears
        if (a.mode === 'auto') L.props.filter(p => p.a === a.id && p.st === 'waiting' && p.held && p.held !== 'high risk: needs a human').forEach(p => { const h = hold(p); if (!h) { p.held = null; apply(p, 'auto'); } else p.held = h; });
      }
      for (const p of L.props) if (p.st === 'verifying' && m.t >= p.at) {
        const a = L.agents.find(x => x.id === p.a); let ok = true; try { ok = p.verify ? !!p.verify(m) : true; } catch (e) { ok = false; }
        if (ok) { p.st = 'verified'; a.n.ok++; L.cool[a.id + p.key] = m.t + 6; ev(a, 'ok', `verified: ${p.what}`); }
        else { a.n.fail++; L.cool[a.id + p.key] = m.t + 15; if (p.undo && p.undo.length) { m.actor = a.name; try { p.undo.forEach(([id, arg]) => S().act(id, arg)); } finally { m.actor = null; } p.st = 'reverted'; ev(a, 'fail', `did not help, undone: ${p.what}`); } else { p.st = 'failed'; ev(a, 'fail', `did not help: ${p.what}. Escalating to you.`); } }
      }
      if (L.props.length > 80) L.props.length = 80;
    }
    function ui(act, arg) {
      if (L.mRef !== M()) reset();
      if (act === 'mode') { const [id, md] = arg.split(':'); const a = L.agents.find(x => x.id === id); if (a) { a.mode = md; ev(a, 'info', `mode → ${md}`); } }
      if (act === 'all') L.agents.forEach(a => a.mode = arg);
      if (act === 'gate') L.orch.gate = !L.orch.gate;
      if (act === 'freeze') L.orch.freeze = !L.orch.freeze;
      if (act === 'approve') { const p = L.props.find(x => x.id === +arg); if (p && p.st === 'waiting') { p.held = null; apply(p, 'you'); } }
      if (act === 'reject') { const p = L.props.find(x => x.id === +arg); if (p && p.st === 'waiting') { p.st = 'rejected'; L.cool[p.a + p.key] = M().t + 20; ev(L.agents.find(x => x.id === p.a), 'info', `rejected by you: ${p.what}`); } }
      S().emit && S().emit();
    }
    function graph(K) {
      const W = 560, H = 300, cx = W / 2, cy = H / 2, n = L.agents.length, RX = 205, RY = 105;
      let g = `<circle cx="${cx}" cy="${cy}" r="44" class="lpo${L.orch.freeze ? ' frz' : ''}"/><text x="${cx}" y="${cy - 3}" class="lpt">orchestrator</text><text x="${cx}" y="${cy + 12}" class="lps">${L.orch.freeze ? 'FROZEN' : L.orch.gate ? `${L.orch.recent.filter(x => M().t - x < L.orch.win).length}/${L.orch.budget} changes` : 'gating off'}</text>`;
      L.agents.forEach((a, i) => { const ang = -Math.PI / 2 + i / n * Math.PI * 2, x = cx + Math.cos(ang) * RX, y = cy + Math.sin(ang) * RY, ps = L.props.filter(p => p.a === a.id), st = ps.some(p => p.st === 'verifying') ? 'vf' : ps.some(p => p.st === 'waiting') ? 'wt' : ps.some(p => p.st === 'failed' || p.st === 'reverted') && ps.find(p => p.st !== 'cleared')?.st.match(/fail|rev/) ? 'fl' : '';
        g += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" class="lpl ${st}" style="--c:${a.col}"/><circle cx="${x}" cy="${y}" r="9" fill="${a.mode === 'off' ? 'none' : a.col}" stroke="${a.col}" stroke-width="1.5" opacity="${a.mode === 'off' ? .5 : .9}"/><text x="${x}" y="${y + (y > cy + 1 ? 24 : -25)}" class="lpt">${K.esc(a.name)}</text><text x="${x}" y="${y + (y > cy + 1 ? 36 : -13)}" class="lps">${a.mode}${ps.some(p => p.st === 'waiting') ? ' · waiting' : ps.some(p => p.st === 'verifying') ? ' · verifying' : ''}</text>`; });
      return `<svg class="lpg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Agent orchestration">${g}</svg>`;
    }
    function render(K) {
      const o = L.orch, waiting = L.props.filter(p => p.st === 'waiting');
      const top = `<div class="mctl"><div class="mseg" role="group" aria-label="All agents"><span>All agents</span>${['off', 'advise', 'auto'].map(m => `<button type="button" data-loop="all" data-arg="${m}">${m}</button>`).join('')}</div><button type="button" class="mtog" data-loop="gate" aria-pressed="${o.gate}"><i></i>Orchestrator guardrails</button><button type="button" class="mtog" data-loop="freeze" aria-pressed="${o.freeze}"><i></i>Freeze all changes</button></div>
        <p class="msub">Guardrails: at most ${o.budget} automatic changes per ${o.win} min, one change per target every 5 min across agents, high-risk changes always wait for you, and every change is verified after a few minutes and undone if it did not help.</p>`;
      const cards = L.agents.map(a => `<div class="lpa" style="--c:${a.col}"><div class="lpah"><b>${K.esc(a.name)}</b><div class="mseg" role="group" aria-label="${K.esc(a.name)} mode">${['off', 'advise', 'auto'].map(m => `<button type="button" data-loop="mode" data-arg="${a.id}:${m}" aria-pressed="${a.mode === m}">${m}</button>`).join('')}</div></div>
        <p>${K.esc(a.does)}</p><dl><dt>Watches</dt><dd>${K.esc(a.watches)}</dd><dt>Never</dt><dd>${K.esc(a.never || '—')}</dd><dt>Now</dt><dd>${K.esc(a.now || 'nothing to do')}</dd></dl>
        <div class="lpn"><span>${a.n.prop} proposed</span><span>${a.n.applied} applied</span><span class="tg">${a.n.ok} verified</span><span class="${a.n.fail ? 'tr' : ''}">${a.n.fail} failed</span></div></div>`).join('');
      const q = waiting.map(p => { const a = L.agents.find(x => x.id === p.a); return `<div class="lpq${p.risk === 'high' ? ' high' : ''}" style="--c:${a.col}"><div><b>${K.esc(a.name)}</b> <span class="mc ${p.risk === 'high' ? 'r' : p.risk === 'med' ? 'a' : 'g'}">${p.risk || 'low'} risk</span>${p.held ? ` <span class="msub">held: ${K.esc(p.held)}</span>` : ''}</div><p><b>${K.esc(p.what)}</b> ${K.esc(p.why)}</p>${p.steps && p.steps.length ? `<code>${p.steps.map(([i, v]) => K.esc(i + (v != null ? ' ' + (typeof v === 'string' ? v : JSON.stringify(v)) : ''))).join(' → ')}</code>` : ''}<div class="mrow"><button type="button" class="sm hot" data-loop="approve" data-arg="${p.id}">Approve</button><button type="button" class="sm" data-loop="reject" data-arg="${p.id}">Reject</button></div></div>`; }).join('') || '<p class="msub">Nothing waiting for you.</p>';
      const tl = `<ol class="lptl">${L.tl.slice(0, 40).map(e => `<li class="k-${e.kind}"><time>${e.t}</time><b style="color:${e.col}">${K.esc(e.a)}</b><span>${K.esc(e.msg)}</span></li>`).join('') || '<li class="k-info"><span>No agent activity yet. Set an agent to advise or auto, then inject an event on Simulate or start an incident.</span></li>'}</ol>`;
      return `${K.card('Orchestrator', top + `<div class="lpgw">${graph(K)}<div><h4 class="lph">Waiting for you</h4>${q}</div></div>`, { cls: 'wide' })}<div class="lpgrid">${cards}</div>${K.card('Agent timeline', tl)}`;
    }
    L.tick = tick; L.ui = ui; L.render = render; L.waiting = () => L.props.filter(p => p.st === 'waiting').length;
    return L;
  }

  function simulator(cfg) {
    const Sm = { cfg, active: [], queue: [], series: cfg.metrics.map(() => []), marks: [], mRef: null, uid: 0 };
    const S = cfg.sim, M = () => S().M;
    const evById = id => cfg.events.find(e => e.id === id);
    function reset() { Sm.active = []; Sm.queue = []; Sm.series = cfg.metrics.map(() => []); Sm.marks = []; Sm.mRef = M(); }
    function fire(id, p) { const e = evById(id), m = M(); if (Sm.mRef !== m) reset(); if (!e) return; let undo; try { undo = e.apply(m, p || {}); } catch (x) { console.error(x); return; }
      const label = e.label ? e.label(p || {}) : e.name; Sm.active.unshift({ uid: ++Sm.uid, id, p, t: S().now(), t0: m.t, undo, label }); Sm.marks.push({ t: m.t, label });
      S().log && S().log('simulate', 'warn', `injected: ${label}`); }
    function tick() { const m = M(); if (Sm.mRef !== m) reset();
      Sm.queue = Sm.queue.filter(q => { if (m.t >= q.at) { fire(q.id, q.p); return false; } return true; });
      cfg.metrics.forEach((x, i) => { const v = x.get(m); if (v != null && isFinite(v)) { Sm.series[i].push([m.t, v]); if (Sm.series[i].length > 300) Sm.series[i].shift(); } }); }
    function ui(act, arg, data) {
      const m = M(); if (Sm.mRef !== m) reset();
      if (act === 'inject') { const delay = +(data && data.delay) || 0, p = { ...(data || {}) }; delete p.delay; if (delay) Sm.queue.push({ at: m.t + delay, id: arg, p }); else fire(arg, p); }
      if (act === 'preset') { const pr = cfg.presets.find(x => x.id === arg); if (pr) pr.steps.forEach(s => s.at ? Sm.queue.push({ at: m.t + s.at, id: s.ev, p: s.p || {} }) : fire(s.ev, s.p || {})); S().log && S().log('simulate', 'info', `game day started: ${pr.name}`); }
      if (act === 'clear') { const i = Sm.active.findIndex(x => x.uid === +arg); if (i >= 0) { const a = Sm.active[i]; if (a.undo) { a.undo(); Sm.active.splice(i, 1); Sm.marks.push({ t: m.t, label: 'cleared: ' + a.label }); } } }
      if (act === 'clearall') { Sm.active.filter(a => a.undo).forEach(a => a.undo()); Sm.active = Sm.active.filter(a => !a.undo); Sm.queue = []; }
      if (act === 'fresh') { S().start(null); }
      S().emit && S().emit();
    }
    function render(K, extra = '') {
      const groups = {}; cfg.events.forEach(e => (groups[e.group] = groups[e.group] || []).push(e));
      const evCard = e => `<form class="lpe" data-simform="${e.id}"><b>${K.esc(e.name)}</b><p>${K.esc(e.desc || '')}</p><div class="lpef">${(e.params || []).map(p => `<label><span>${K.esc(p.label)}</span><select name="${p.k}">${p.opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${K.esc(v)}">${K.esc(t)}</option>`; }).join('')}</select></label>`).join('')}<label><span>When</span><select name="delay"><option value="0">now</option><option value="3">in 3 min</option><option value="10">in 10 min</option><option value="20">in 20 min</option></select></label><button type="submit" class="sm hot">Inject</button></div></form>`;
      const pick = Object.entries(groups).map(([g, es]) => `<details class="lpd"${g === Object.keys(groups)[0] ? ' open' : ''}><summary>${K.esc(g)} <small>${es.length}</small></summary><div class="lpeg">${es.map(evCard).join('')}</div></details>`).join('');
      const pre = cfg.presets.map(p => `<div class="lpp"><b>${K.esc(p.name)}</b><p>${K.esc(p.desc)}</p><ol>${p.steps.map(s => `<li><time>+${s.at || 0} min</time>${K.esc((evById(s.ev) && evById(s.ev).label ? evById(s.ev).label(s.p || {}) : evById(s.ev)?.name) || s.ev)}</li>`).join('')}</ol><button type="button" class="sm hot" data-sim="preset" data-arg="${p.id}">Run game day</button></div>`).join('');
      const act = Sm.active.map(a => `<li><time>${a.t}</time><span>${K.esc(a.label)}</span>${a.undo ? `<button type="button" class="sm" data-sim="clear" data-arg="${a.uid}">Clear</button>` : '<small>start a fresh world to clear</small>'}</li>`).join('') + Sm.queue.map(q => `<li class="q"><time>+${q.at - M().t} min</time><span>${K.esc(evById(q.id).label ? evById(q.id).label(q.p) : evById(q.id).name)}</span><small>scheduled</small></li>`).join('');
      const charts = cfg.metrics.map((x, i) => { const d = Sm.series[i]; if (d.length < 2) return ''; const hi = Math.max(...d.map(p => p[1])); return `<div><h4 class="lph">${K.esc(x.name)}</h4>${K.chart([{ name: x.name, data: d, color: x.col || K.C.cy, fill: true }, { name: 'events', kind: 'dots', color: K.C.am, data: Sm.marks.filter(mk => mk.t >= d[0][0] - 1).map(mk => [Math.max(mk.t, d[0][0]), hi, 4]) }], { h: 120, legend: false, ref: x.ref, refl: x.refl, xt: ['', 'now'], fmt: x.fmt, y0: x.y0, y1: x.y1 })}</div>`; }).join('');
      return `${extra}<div class="mgrid2">${K.card('Running now', `<ul class="lpact">${act || '<li><span class="msub">Nothing injected. Pick an event below or run a game day.</span></li>'}</ul><div class="mrow"><button type="button" class="sm" data-sim="clearall">Clear everything I injected</button><button type="button" class="sm danger" data-sim="fresh">Fresh world</button></div>`)}${K.card('Impact', `<div class="lpch">${charts || '<p class="msub">Charts fill in as the clock runs. Amber dots mark injected events.</p>'}</div>`)}</div>
        ${K.card('Game days', `<div class="lppg">${pre}</div>`, { sub: 'Scripted sequences of events. Turn agents to auto first to see them handle it, or handle it yourself.' })}
        ${K.card('Inject an event', pick, { sub: 'Sandbox: nothing here is graded. Agents react to it just like to an incident.' })}`;
    }
    Sm.tick = tick; Sm.ui = ui; Sm.render = render; Sm.fire = fire;
    return Sm;
  }
  // keep form values and <details> open state across innerHTML re-renders
  function keep(root) {
    const vals = {}, open = {};
    root.querySelectorAll('form').forEach((f, i) => { const k = f.dataset.simform || f.dataset.expform || f.dataset.form || 'f' + i; f.querySelectorAll('[name]').forEach(x => { if (x.dataset.touched) vals[k + '|' + x.name] = x.value; }); });
    root.querySelectorAll('details').forEach((d, i) => open[(d.querySelector('summary') || {}).textContent || i] = d.open);
    return () => { root.querySelectorAll('form').forEach((f, i) => { const k = f.dataset.simform || f.dataset.expform || f.dataset.form || 'f' + i; f.querySelectorAll('[name]').forEach(x => { const v = vals[k + '|' + x.name]; if (v != null) { x.value = v; x.dataset.touched = 1; } }); });
      root.querySelectorAll('details').forEach((d, i) => { const k = (d.querySelector('summary') || {}).textContent || i; if (k in open) d.open = open[k]; }); };
  }
  if (typeof document !== 'undefined') document.addEventListener('input', e => { if (e.target.name && e.target.closest('form')) e.target.dataset.touched = 1; }, true);
  if (typeof document !== 'undefined') document.addEventListener('change', e => { if (e.target.name && e.target.closest('form')) e.target.dataset.touched = 1; }, true);
  window.Loops = { create, simulator, keep };
})();
