/* First-run tour: a spotlight that walks a new visitor around the flight deck, one card per stop.
 *
 * Shown once, automatically, to first-time visitors (after the boot sequence). Visitors who have been here
 * before never get it forced on them: if they came before the tour existed, a small toast offers it once.
 * The ? button in the header replays it. Next/Back, arrow keys, Skip or Esc at any point.
 *
 * window.Tour = { start(), offer() }   needs window.AreaUI (tab, mini, panel, sheet) and SysGraph
 */
(() => {
  const KEY = 'area16-tour', mob = () => matchMedia('(max-width:760px)').matches, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const UI = () => window.AreaUI || {};
  const get = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  const set = v => { try { localStorage.setItem(KEY, v); } catch (e) { } };

  // each stop: what to light up (desktop and phone), what to say, and how to set the screen up for it
  const STEPS = [
    { title: 'Welcome aboard', body: 'You\'re on call for <b>fraud-score</b>, a fraud-detection model serving about 115,000 card payments a second on a fleet of 1,024 GPU nodes. Something will break. This deck is how you find it and fix it.<br><br>A quick tour takes about a minute.', center: true },
    { el: '.gxc', title: 'The whole system, in one graph', body: 'Every service, GPU node, model, data table, alert rule and agent is a star here, stacked as floors: <b>edge traffic</b>, <b>serving and inference</b>, the <b>training fleet</b>, the <b>data lake</b>, <b>features and pipelines</b>, <b>security</b> and the <b>control plane</b>.<br><br>Drag to rotate, scroll to zoom, Shift-drag to pan. Red stars are failing.', pad: -90, place: 'center' },
    { el: '.stage .gxbar', title: 'Graph controls', body: 'Search (try <code>status:bad</code>), switch between <b>Layers</b>, <b>3D</b> and <b>2D</b>, stop the spin, choose how many hops around a selection stay lit, and toggle labels. <b>Fit</b> brings everything back into view.' },
    { el: '#scen', also: '#go', m: '#scen', title: 'Start an incident', body: 'Pick a scenario, or <b>Surprise me</b>, then press <b>Start</b>. The speed buttons run the clock at 1×, 3× or 10×. A quiet shift is just the system running normally.' },
    { el: '#pager', title: 'The pager', body: 'When you\'re paged, the incident shows up here, with hints if you get stuck. Proposals from the agents waiting for your approval are linked here too.' },
    { el: '#side', m: '.mnav [data-sheet=side]', title: 'Panels', body: 'Status and SLOs, runbook levers, golden signals, the agent loops, incident reports, recent changes and investigation tools. Each icon opens its panel; the arrow at the top expands them all.', place: 'right' },
    { el: '#insp', m: '.mnav [data-sheet=insp]', title: 'Inspect anything', body: 'Click a star to lock on and inspect it here. Drill down zone › rack › node › pod, and use the buttons to look (<code>nvidia-smi</code>, logs, metrics) or act (drain, cordon, quarantine).', place: 'left', setup: () => { if (window.SysGraph) SysGraph.select('n:gpu-b03-23') || SysGraph.select('n:gpu-node-1'); }, done: () => { const f = document.getElementById('gfit'); if (f) f.click(); else if (window.SysGraph) SysGraph.select(null); } },
    { el: '#dock', m: '.mnav [data-sheet=dock]', title: 'The console', body: 'A real-feeling bastion <b>terminal</b> (kubectl, ssh, nvidia-smi), the <b>logs</b>, a rack <b>heatmap</b>, the agent <b>orchestration</b> view, and <b>your responses</b>, which get graded in the postmortem.', place: 'top', setup: () => { if (!mob()) UI().tab && UI().tab('term'); } },
    { el: '[data-t=ask]', m: '.mnav [data-sheet=dock]', title: 'Ask the fleet', body: 'Or just talk to it: <i>"what is wrong?"</i>, <i>"drain the unhealthy nodes"</i>, <i>"how is the training fleet?"</i>. It shows the exact command first and only runs it when you say yes.', place: 'top', setup: () => { if (!mob()) UI().tab && UI().tab('ask'); } },
    { el: '[data-rail=agents]', alt: '.sp[data-k=agents] summary', m: '.mnav [data-sheet=side]', title: 'Seven agent loops', body: 'Agents watch the system alongside you: HAProxy, hardening, observability, capacity, release, postmortem, and an orchestrator that coordinates them. Set each to <b>off</b>, <b>advise</b> (they propose, you approve) or <b>auto</b>.', place: 'right' },
    { el: '.deckseg', title: 'Four decks', body: 'This is the <b>SRE deck</b>: keeping the serving fleet up. The <b>ML deck</b> is the ML engineer\'s side: data, training, models, the LLM, a private cluster and a live notebook. The <b>NET deck</b> is the network engineer\'s: edge POPs and BGP, DNS, every customer\'s own CDN, TLS and WAF, and customer data coming in. The <b>DATA deck</b> is the data engineer\'s: ingestion feeds in every format (social APIs, PDFs, video, CSV, CDC), auto-config, cross-platform consistency and the lake, plus a mount for your own files. Each has its own incidents.', place: 'bottom' },
    { el: '#tourbtn', title: 'You\'re cleared for launch', body: 'That\'s the deck. You can replay this tour anytime with the <b>?</b> button.', final: true }
  ];

  let i = 0, root, hole, card, onKey, onResize, cleanup = [];
  const visible = el => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden'; };
  function target(s) {
    if (s.center) return null;
    const pick = sel => sel && document.querySelector(sel);
    let el = mob() ? pick(s.m) || pick(s.el) : pick(s.el); if (!visible(el)) el = pick(s.alt); return visible(el) ? el : null;
  }
  function rectOf(s, el) {
    const r = el.getBoundingClientRect(); let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    if (s.also) { const b = document.querySelector(s.also); if (visible(b)) { const q = b.getBoundingClientRect(); x0 = Math.min(x0, q.left); y0 = Math.min(y0, q.top); x1 = Math.max(x1, q.right); y1 = Math.max(y1, q.bottom); } }
    const p = s.pad ?? 8; x0 -= p; y0 -= p; x1 += p; y1 += p;
    x0 = Math.max(6, x0); y0 = Math.max(6, y0); x1 = Math.min(innerWidth - 6, x1); y1 = Math.min(innerHeight - 6, y1);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function place(s, R) {
    const cw = Math.min(380, innerWidth - 24), ch = card.offsetHeight || 220, m = 14; let x, y;
    if (!R || s.place === 'center') { x = (innerWidth - cw) / 2; y = R && s.place === 'center' ? R.y + R.h / 2 - ch / 2 : (innerHeight - ch) / 2; }
    else {
      const room = { bottom: innerHeight - (R.y + R.h), top: R.y, right: innerWidth - (R.x + R.w), left: R.x };
      let side = s.place || (room.bottom > ch + m ? 'bottom' : room.top > ch + m ? 'top' : room.right > cw + m ? 'right' : 'left');
      if (side === 'right' && room.right < cw + m) side = room.left > cw + m ? 'left' : 'bottom';
      if (side === 'left' && room.left < cw + m) side = room.right > cw + m ? 'right' : 'bottom';
      if (side === 'top' && room.top < ch + m) side = 'bottom';
      if (side === 'bottom' && room.bottom < ch + m) side = room.top > ch + m ? 'top' : 'center';
      if (side === 'bottom') { x = R.x + R.w / 2 - cw / 2; y = R.y + R.h + m; }
      else if (side === 'top') { x = R.x + R.w / 2 - cw / 2; y = R.y - ch - m; }
      else if (side === 'right') { x = R.x + R.w + m; y = R.y + R.h / 2 - ch / 2; }
      else if (side === 'left') { x = R.x - cw - m; y = R.y + R.h / 2 - ch / 2; }
      else { x = (innerWidth - cw) / 2; y = (innerHeight - ch) / 2; }
    }
    x = Math.max(12, Math.min(innerWidth - cw - 12, x)); y = Math.max(12, Math.min(innerHeight - ch - 12, y));
    card.style.width = cw + 'px'; card.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }
  function show(n) {
    const prev = STEPS[i]; if (prev && prev.done && n !== i) prev.done();
    i = Math.max(0, Math.min(STEPS.length - 1, n)); const s = STEPS[i];
    if (mob() && UI().sheet) UI().sheet('');
    if (s.setup) s.setup();
    // give the layout a moment to settle after a setup step, then light the target
    setTimeout(() => {
      const el = target(s), R = el ? rectOf(s, el) : null;
      root.classList.toggle('dim', !R);
      if (R) Object.assign(hole.style, { transform: `translate(${R.x}px,${R.y}px)`, width: R.w + 'px', height: R.h + 'px', opacity: 1 });
      else Object.assign(hole.style, { transform: `translate(${innerWidth / 2}px,${innerHeight / 2}px)`, width: '0px', height: '0px', opacity: 0 });
      card.querySelector('.tt-step').textContent = `${String(i + 1).padStart(2, '0')} / ${String(STEPS.length).padStart(2, '0')}`;
      card.querySelector('.tt-h').innerHTML = s.title; card.querySelector('.tt-b').innerHTML = s.body;
      card.querySelector('.tt-dots').innerHTML = STEPS.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'past' : ''}"></i>`).join('');
      const back = card.querySelector('[data-tt=back]'), next = card.querySelector('[data-tt=next]'), fin = card.querySelector('.tt-final');
      back.hidden = i === 0 || !!s.final; next.hidden = !!s.final; fin.hidden = !s.final; card.querySelector('[data-tt=skip]').hidden = !!s.final;
      next.textContent = i === 0 ? 'Begin' : 'Next';
      card.classList.remove('in'); void card.offsetWidth; card.classList.add('in');
      place(s, R);
      (s.final ? fin.querySelector('button') : next).focus({ preventScroll: true });
    }, s.setup ? 260 : 30);
  }
  function end(how) {
    const s = STEPS[i]; if (s && s.done) s.done();
    set(how); removeEventListener('keydown', onKey, true); removeEventListener('resize', onResize);
    root.classList.add('out'); setTimeout(() => { root && root.remove(); root = null; }, reduce ? 0 : 400);
    cleanup.forEach(f => f()); cleanup = [];
    const b = document.getElementById('tourbtn'); if (b) b.focus({ preventScroll: true });
  }
  function start() {
    if (root) return; document.querySelector('.tt-toast')?.remove();
    root = document.createElement('div'); root.className = 'tt'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Tour of the flight deck');
    root.innerHTML = `<div class="tt-block"></div><div class="tt-hole"></div>
      <div class="tt-card" aria-live="polite"><div class="tt-top"><span class="tt-step"></span><div class="tt-dots" aria-hidden="true"></div></div>
        <h3 class="tt-h"></h3><div class="tt-b"></div>
        <div class="tt-final" hidden><button type="button" data-tt="incident">Start a first incident</button><button type="button" data-tt="explore">Explore on my own</button></div>
        <div class="tt-nav"><button type="button" data-tt="skip" class="tt-skip">Skip tour</button><span></span><button type="button" data-tt="back">Back</button><button type="button" data-tt="next" class="tt-next">Next</button></div></div>`;
    document.body.append(root); hole = root.querySelector('.tt-hole'); card = root.querySelector('.tt-card');
    root.addEventListener('click', e => { const b = e.target.closest('[data-tt]'); if (!b) return; const a = b.dataset.tt;
      if (a === 'next') show(i + 1); else if (a === 'back') show(i - 1); else if (a === 'skip') end('skipped');
      else if (a === 'explore') end('done');
      else if (a === 'incident') { end('done'); const sc = document.getElementById('scen'), go = document.getElementById('go'); if (sc && go) { sc.value = 'xid'; sc.dispatchEvent(new Event('change')); go.click(); } } });
    onKey = e => { if (!root) return; if (e.key === 'Escape') { e.preventDefault(); end('skipped'); } else if (e.key === 'ArrowRight' && !STEPS[i].final) { e.preventDefault(); show(i + 1); } else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); show(i - 1); }
      else if (e.key === 'Tab') { const f = [...card.querySelectorAll('button:not([hidden])')].filter(b => !b.closest('[hidden]')); const k = f.indexOf(document.activeElement); if (f.length) { e.preventDefault(); f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); } } };
    addEventListener('keydown', onKey, true);
    onResize = () => show(i); addEventListener('resize', onResize);
    i = 0; requestAnimationFrame(() => show(0));
  }
  // returning visitors who never saw the tour get a small offer, once
  function offer() {
    if (document.querySelector('.tt-toast')) return;
    const t = document.createElement('div'); t.className = 'tt-toast'; t.setAttribute('role', 'status');
    t.innerHTML = '<span>New here? Take a one-minute tour of the deck.</span><button type="button" data-a="go">Take the tour</button><button type="button" data-a="no" aria-label="No thanks">✕</button>';
    document.body.append(t);
    t.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b) return; set(b.dataset.a === 'go' ? 'offered' : 'dismissed'); t.classList.add('out'); setTimeout(() => t.remove(), 300); if (b.dataset.a === 'go') start(); });
    setTimeout(() => { if (t.isConnected) { set('offered'); t.classList.add('out'); setTimeout(() => t.remove(), 300); } }, 14000);
  }
  // decide once the boot sequence has finished and the deck has slid in
  function auto() {
    if (get() || (document.body.dataset.deck || 'sre') !== 'sre') return; // seen, skipped, or already offered; never over the ML, NET or DATA deck
    const returning = !!window.__area16Returning;
    const go = () => (returning ? offer() : start());
    const wait = () => document.documentElement.classList.contains('booted') ? setTimeout(go, document.documentElement.classList.contains('instant') ? 400 : 1100) : setTimeout(wait, 200);
    wait();
  }
  window.Tour = { start, offer };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', auto); else setTimeout(auto, 0);
})();
