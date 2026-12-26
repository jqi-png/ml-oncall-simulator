/* Ask the fleet: the fleet prompt. Talk to the fleet in plain English from the console dock.
 *
 * Questions ("what's wrong?", "how is the training fleet?", "show the data lake", "what do the agents suggest?")
 * are answered from the live simulator state. Requests that change something ("drain batch B7", "scale to 2000",
 * "roll back", "rotate the data-lake credentials") are turned into the same terminal command or runbook lever you
 * would use yourself, shown first, and run only after you confirm, so they are graded like any other action.
 * No language model is involved: it is a small intent parser, so it runs offline and in the artifact.
 *
 * window.Ask = { mount(el, env{ S, alerts, click(id), approve(agent,key), setMode(mode), select(id), openTab }) }
 */
(() => {
  let env, out, inp, pend = null, hist = [], hi = 0;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const S = () => env.S();
  const pct = x => (x * 100).toFixed(x < .01 ? 2 : 1) + '%';
  const N = x => Math.round(x).toLocaleString('en-US');

  function say(html, cls) {
    const d = document.createElement('div'); d.className = 'am ' + (cls || 'bot'); d.innerHTML = html; out.append(d);
    while (out.children.length > 120) out.firstChild.remove();
    out.scrollTop = out.scrollHeight; return d;
  }
  const pre = t => `<pre>${esc(t.length > 4000 ? t.slice(0, 4000) + '\n…' : t)}</pre>`;
  const chips = list => `<div class="achips">${list.map(t => `<button type="button" data-ask="${esc(t)}">${esc(t)}</button>`).join('')}</div>`;

  // ---------- what the failing nodes share ----------
  function unhealthy(s) { return s.nodes.map((n, i) => ({ n, i })).filter(({ n }) => !n.cord && (!n.ok || n.slow > 1 || n.mine)); }
  function shared(list) {
    if (!list.length) return null;
    for (const k of ['batch', 'rack', 'zone']) {
      const c = {}; for (const { n } of list) c[n[k]] = (c[n[k]] || 0) + 1;
      const [v, cnt] = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
      if (cnt >= list.length * .8 && (k !== 'zone' || list.length > 4)) return { k, v, cnt };
    }
    return null;
  }
  function why(n) { return !n.ok ? 'GPU errors (Xid)' : n.slow > 1 ? 'thermal throttling' : n.mine ? 'unexpected GPU processes' : 'unhealthy'; }

  // ---------- answers ----------
  function status() {
    const s = S(), m = s.m || {}, al = env.alerts(s) || [], bad = unhealthy(s), sh = shared(bad), inc = s.orch && s.orch.inc;
    const L = [];
    L.push(`<b>${s.scen && !s.pm ? (s.paged ? 'Paged.' : 'Something is brewing.') : 'Quiet.'}</b> ${N(m.rps || 0)} req/s, errors ${pct(m.err || 0)}, p99 ${N(m.p99 || 0)} ms, error-budget burn ${(m.burn || 0).toFixed(1)}×, estimated AUC ${(m.auc || 0).toFixed(3)}.`);
    L.push(`Serving: ${m.good ?? '?'} of ${s.pods.length} replicas healthy on ${s.nodes.length} GPU nodes (${s.nodes.filter(n => n.cord).length} cordoned).`);
    if (bad.length) L.push(`<b>${bad.length} unhealthy node${bad.length > 1 ? 's' : ''}</b>, mostly ${why(bad[0].n)}${sh ? `; ${sh.cnt} of them share <code>${sh.k}=${esc(sh.v)}</code>` : ''}.`);
    if (inc) L.push(`Orchestrator: incident ${esc(inc.id)}, domain <b>${esc(inc.dom)}</b>, commander <b>${esc(agentName(inc.cmd))}</b>.`);
    if (al.length) L.push('Alerts: ' + al.slice(0, 5).map(a => `<span class="${a[0] === 'crit' ? 'abad' : ''}">${esc(a[1])}</span>`).join(' · '));
    const P = proposals(); if (P.length) L.push(`${P.length} agent proposal${P.length > 1 ? 's' : ''} waiting; say <i>proposals</i> to see them.`);
    const next = [];
    if (sh && sh.k !== 'zone') next.push(`drain ${sh.k} ${sh.v}`);
    if (s.creds) next.push('rotate the data-lake credentials');
    if (s.etl) next.push('revert the feature ETL');
    if (s.canary && s.canary.hold) next.push('what do the agents suggest?');
    if ((m.u || 0) > .85) next.push('scale up');
    next.push('how is the training fleet?', 'show the data lake');
    say(L.join('<br>') + chips(next.slice(0, 4)));
  }
  function training() {
    const s = S(), fleet = s.K > 1, pods = fleet ? 2 : 1, nodes = pods * (fleet ? 64 : 4);
    const L = [`<b>Training fleet:</b> ${nodes} nodes (${nodes * 8} H100 GPUs) in ${pods} pod${pods > 1 ? 's' : ''}, on its own InfiniBand fabric, separate from the inference fleet.`];
    L.push(s.train ? `Pod A: <b>train_daily</b> running, ${s.train.tm} min left${s.train.fail ? ' · <span class="abad">failing: it cannot read the data lake (expired credentials)</span>' : ''}.`
      : s.creds ? 'Pod A: <span class="abad">train_daily has failed its last 3 runs: the data-lake credentials expired.</span>'
      : 'Pod A: idle until the nightly <b>train_daily</b> run.');
    if (fleet) L.push('Pod B: <b>hpo-sweep-fraud</b> (24 trials) on racks tb1–tb2 and <b>eval-harness</b> backtests on tb3–tb4.');
    L.push(`Serving model ${esc(s.ver)} is ${s.fresh < 1 ? 'under an hour' : Math.round(s.fresh) + ' h'} old${s.fresh > 48 ? ' (stale)' : ''}; registry: ${Object.keys(s.reg || {}).join(', ')}.`);
    say(L.join('<br>') + chips([s.creds ? 'rotate the data-lake credentials' : 'retrain now', 'show the data lake', 'select training pod A']));
  }
  function lake() {
    const s = S(), fleet = s.K > 1;
    const L = [`<b>Data lake:</b> Kafka ingest (card-auth-events, chargebacks, merchant-updates) lands in <b>raw</b>, Spark cleans it into <b>silver</b> and curates <b>gold</b> tables on an object store (${fleet ? '48 storage nodes, 3.1 PB of 4.5 PB' : '3 storage nodes, 62 TB of 96 TB'}) behind an Iceberg catalog.`];
    const issues = [];
    if (s.etl) issues.push('<span class="abad">silver.merchants_enriched: 38% null merchant_category since merchant-enrichment v3.2 renamed the column</span>');
    if (s.creds) issues.push('<span class="abad">gold.risk-feature-lake and training_snapshots: unreadable by train_daily (expired credentials)</span>');
    if (s.skew) issues.push('<span class="abad">EU amount_usd values skewed against the training distribution</span>');
    L.push(issues.length ? 'Problems: ' + issues.join('; ') + '.' : 'All tables fresh and passing schema checks.');
    say(L.join('<br>') + chips([s.etl ? 'revert the feature ETL' : s.creds ? 'rotate the data-lake credentials' : 'what is wrong?', 'select the Iceberg catalog', 'how is the training fleet?']));
  }
  function agentName(id) { const m = window.Agents && Agents.get(id); return m ? m.name : id; }
  function proposals() { const s = S(), P = []; for (const [id, A] of Object.entries(s.ag || {})) for (const p of A.props) P.push({ id, p }); return P; }
  function listProps() {
    const P = proposals();
    if (!P.length) return say('No agent proposals are waiting. With the agents on <b>advise</b>, they propose changes here for you to approve.' + chips(['agents auto', 'what is wrong?']));
    say(`<b>${P.length} waiting:</b><ol>${P.map(({ id, p }) => `<li><b>${esc(p.label)}</b> <span class="asub">(${esc(agentName(id))})</span><br><span class="asub">${esc(p.why || '')}</span></li>`).join('')}</ol>` + chips(['approve 1', ...(P.length > 1 ? ['approve all'] : []), 'dismiss 1']));
  }

  // ---------- requests that change something: shown, then confirmed ----------
  function propose(desc, run) { pend = { desc, run }; say(`I'll ${desc}. Run it?` + chips(['yes', 'no']), 'bot ask'); }
  const cmd = c => async () => { const r = await Term.capture(c); say(`<span class="asub">$ ${esc(c)}</span>` + (r ? pre(r) : '')); };
  const lever = (id, what) => () => { const b = document.getElementById(id); if (!b || b.disabled) return say(`The <b>${esc(what)}</b> lever isn't available right now.`); b.click(); say(`Done: ${esc(what)}.`); };

  function selector(t) {
    const s = S(), m = t.match(/\b(gpu-[a-z]\d{2}-\d{2}|gpu-node-\d+)\b/); if (m) return { sel: m[1], name: m[1] };
    let r = t.match(/\bbatch\s*=?\s*(b\d{1,2})\b/i); if (r) return { sel: '-l batch=' + r[1].toUpperCase(), name: 'batch ' + r[1].toUpperCase() };
    r = t.match(/\brack\s*=?\s*([a-d]\d{2}|r\d)\b/i); if (r) return { sel: '-l rack=' + r[1].toLowerCase(), name: 'rack ' + r[1].toLowerCase() };
    r = t.match(/\bzone\s*=?\s*(us-east-1[a-d]|[a-d])\b/i); if (r) { const z = r[1].length === 1 ? 'us-east-1' + r[1] : r[1]; return { sel: '-l zone=' + z, name: 'zone ' + z }; }
    if (/\b(bad|unhealthy|failing|broken|sick)\b/.test(t)) { const sh = shared(unhealthy(s)); if (sh) return { sel: `-l ${sh.k}=${sh.v}`, name: `${sh.k} ${sh.v} (what the unhealthy nodes share)` }; }
    return null;
  }
  function count(sel) { const s = S(); if (!sel.startsWith('-l ')) return 1; const [k, v] = sel.slice(3).split('='); return s.nodes.filter(n => n[k] === v).length; }

  // ---------- the parser ----------
  async function handle(raw) {
    const t = raw.trim().toLowerCase().replace(/[?!.]+$/, ''); if (!t) return;
    say(esc(raw), 'you');
    if (pend) { const p = pend; pend = null; if (/^(y|yes|ok|okay|do it|go|run it|confirm|sure)\b/.test(t)) return p.run(); if (/^(n|no|cancel|stop|nope)\b/.test(t)) return say('Cancelled.'); }
    const s = S();
    if (/^(help|\?|what can you do)/.test(t)) return say('Ask about the fleet or tell it what to do, in plain English. For example:' + chips(['what is wrong?', 'how is the training fleet?', 'show the data lake', 'what do the agents suggest?', 'drain the unhealthy nodes', 'scale to 2000', 'roll back', 'agents auto', 'describe gpu-b03-23']) + '<span class="asub">Changes are shown first and run only when you say yes. Anything starting with kubectl, ssh or nvidia-smi runs as a terminal command.</span>');
    if (/^(kubectl|ssh|nvidia-smi|dmesg)\b/.test(t)) return cmd(raw.trim())();
    let m;
    if ((m = t.match(/^approve\s+(all|\d+)/))) { const P = proposals(); if (!P.length) return say('Nothing is waiting for approval.'); const pick = m[1] === 'all' ? P : [P[+m[1] - 1]].filter(Boolean); if (!pick.length) return say(`There are only ${P.length}.`); for (const { id, p } of pick) env.approve(id, p.key); return say(`Approved ${pick.map(({ p }) => '<b>' + esc(p.label) + '</b>').join(', ')}.`); }
    if ((m = t.match(/^dismiss\s+(\d+)/))) { const P = proposals(), x = P[+m[1] - 1]; if (!x) return say('No such proposal.'); env.dismiss(x.id, x.p.key); return say(`Dismissed <b>${esc(x.p.label)}</b>.`); }
    if ((m = t.match(/\bagents?\b.*\b(auto|advise|off)\b|\b(let|have) the agents (handle|fix|take)/))) { const mode = m[1] || 'auto'; env.setMode(mode); return say(`All agent loops set to <b>${mode}</b>.${mode === 'auto' ? ' They act on their own, gated by the orchestrator.' : mode === 'advise' ? ' They propose; you approve.' : ''}`); }
    if (/\b(propos|suggest|recommend|waiting|pending)/.test(t)) return listProps();
    if ((m = t.match(/\bselect (?:the )?(.+)/))) { const id = { 'training pod a': 'tp:A', 'training pod b': 'tp:B', 'iceberg catalog': 'catalog', 'catalog': 'catalog', 'data lake': 'catalog', 'training fleet': 'tsched' }[m[1]] || m[1]; env.select(id); return say(`Selected <b>${esc(m[1])}</b> in the graph.`); }
    if (/\b(train(ing)?( fleet| cluster| pods?| jobs?)?|hpo|sweep)\b/.test(t) && !/\bretrain|train now|start train/.test(t)) return training();
    if (/\b(data ?lake|lake|tables?|bronze|silver|gold|ingest|kafka|etl status)\b/.test(t) && !/\brevert\b/.test(t)) return lake();
    if (/\b(drain|cordon|uncordon|quarantine|isolate)\b/.test(t)) {
      const sel = selector(t); if (!sel) return say('Which nodes? Name one (gpu-b03-23), a <code>rack b03</code>, a <code>batch B7</code>, a <code>zone b</code>, or say <i>the unhealthy nodes</i>.');
      const verb = /uncordon/.test(t) ? 'uncordon' : /quarantine|isolate/.test(t) ? 'quarantine' : /cordon/.test(t) && !/drain/.test(t) ? 'cordon' : 'drain';
      const c = verb === 'quarantine' ? `kubectl label nodes ${sel.sel} sim.quarantine=true` : `kubectl ${verb} ${sel.sel.startsWith('-l') ? sel.sel : 'node ' + sel.sel}`.replace('node -l', '-l');
      const n = count(sel.sel), real = verb === 'quarantine' ? () => { const b = document.getElementById('nsel'); if (b) { b.value = sel.sel.replace(/^-l /, ''); b.dispatchEvent(new Event('input')); } lever('quar', 'quarantine ' + sel.name)(); } : cmd(c);
      return propose(`${verb} ${esc(sel.name)} (${n} node${n > 1 ? 's' : ''}): <code>${esc(verb === 'quarantine' ? 'Quarantine lever, ' + sel.sel : c)}</code>`, real);
    }
    if ((m = t.match(/\bscale\b.*?\b(?:to\s*)?(\d[\d,]*)\b/)) || (m = t.match(/\b(\d[\d,]*)\s*replicas\b/))) { const n = +m[1].replace(/,/g, ''), c = `kubectl scale deploy/fraud-score --replicas=${n}`; return propose(`scale fraud-score from ${s.target} to ${n} replicas: <code>${esc(c)}</code>`, cmd(c)); }
    if (/\b(scale up|scale out|more replicas|add (capacity|replicas))\b/.test(t)) { const n = s.target + 4 * s.K, c = `kubectl scale deploy/fraud-score --replicas=${n}`; return propose(`add ${4 * s.K} replicas (${s.target} → ${n}): <code>${esc(c)}</code>`, cmd(c)); }
    if (/\b(scale down|scale in|fewer replicas)\b/.test(t)) { const n = Math.max(s.K, s.target - 2 * s.K), c = `kubectl scale deploy/fraud-score --replicas=${n}`; return propose(`remove ${s.target - n} replicas (${s.target} → ${n}): <code>${esc(c)}</code>`, cmd(c)); }
    if (/\b(rolling restart|restart)\b/.test(t)) return propose('do a rolling restart of fraud-score: <code>kubectl rollout restart deploy/fraud-score</code>', cmd('kubectl rollout restart deploy/fraud-score'));
    if (/\b(roll ?back|undo the (deploy|release)|abort the canary)\b/.test(t)) return propose('roll back to the previous model version (Roll back lever)', lever('rollback', 'roll back'));
    if (/\bpromote\b/.test(t)) return propose('promote the canary (Promote canary lever)', lever('promote', 'promote the canary'));
    const T = [[/\bshed/, 'shed', 'load shedding', 'shed'], [/\bretry budget|retries\b/, 'rbud', 'gateway retry budget', 'retryCap'], [/\b(feature )?cache\b/, 'cache', 'local feature cache', 'cache'], [/\bimpute\b/, 'impute', 'impute bad features', 'impute']];
    for (const [re, id, what, key] of T) if (re.test(t)) { const off = /\b(off|disable|stop|turn off)\b/.test(t), on = !!s[key]; if (off !== on) return say(`${what} is already ${on ? 'on' : 'off'}.`); return propose(`turn ${off ? 'off' : 'on'} ${what}`, lever(id, (off ? 'turned off ' : 'turned on ') + what)); }
    if (/\brevert\b.*\betl\b|\betl\b.*\brevert/.test(t)) return propose('revert merchant-enrichment to v3.1 (Revert feature ETL lever)', lever('etl', 'reverted the feature ETL'));
    if (/\b(rotate|renew|fix)\b.*\b(cred|lake|data-lake)/.test(t)) return propose('rotate the data-lake credentials so train_daily can read the lake again', lever('creds', 'rotated the data-lake credentials'));
    if (/\b(retrain|train now|start training|kick off training)\b/.test(t)) return propose('trigger train_daily on training pod A (Retrain now lever)', lever('retrain', 'triggered train_daily'));
    if (/\brate ?limit\b/.test(t)) return propose('turn on the per-key rate limit at the gateway', lever('rlim', 'per-key rate limit on'));
    if (/\brotate\b.*\b(api )?key\b/.test(t)) return propose('rotate the partner API key', lever('rotkey', 'rotated the partner API key'));
    if (/\bhttp\/?2\b/.test(t)) return propose('disable HTTP/2 on the frontend', lever('noh2', 'disabled HTTP/2'));
    if ((m = t.match(/\b(gpu-[a-z]\d{2}-\d{2}|gpu-node-\d+)\b/))) { env.select('n:' + m[1]); return cmd(`kubectl describe node ${m[1]}`)(); }
    if ((m = t.match(/\b(score-[a-z0-9]{5})\b/))) { env.select('p:' + m[1]); return cmd(`kubectl describe pod ${m[1]}`)(); }
    if (/\b(fail|crash|pending|broken) ?(ing)? ?pods?\b|\bpods? (failing|crashing|pending)\b/.test(t)) return cmd('kubectl get pods | grep -v Running | head -n 40')();
    if (/\b(status|health|how are|how is|what'?s (wrong|up|happening|going on)|what is (wrong|happening)|why|diagnos|overview|summary|incident)\b/.test(t)) return status();
    say("I didn't catch that. Try one of these, or type <i>help</i>." + chips(['what is wrong?', 'how is the training fleet?', 'show the data lake', 'what do the agents suggest?']));
  }

  function mount(el, e) {
    env = e;
    el.innerHTML = '<div class="ask" role="log" aria-live="polite"></div><form class="arow"><span class="ap" aria-hidden="true">›</span><input id="ain" aria-label="Ask the fleet" placeholder="Ask the fleet: what is wrong? drain the unhealthy nodes, how is training?" autocomplete="off" spellcheck="false"><button type="submit">Send</button></form>';
    out = el.querySelector('.ask'); inp = el.querySelector('#ain');
    say('The fleet is listening. Ask how it\'s doing or tell it what to change, in plain English. Changes are shown first and run only when you say yes.' + chips(['what is wrong?', 'how is the training fleet?', 'show the data lake', 'help']));
    el.querySelector('form').addEventListener('submit', ev => { ev.preventDefault(); const v = inp.value; inp.value = ''; if (v.trim()) { hist.push(v); hi = hist.length; } handle(v); });
    inp.addEventListener('keydown', ev => { if (ev.key === 'ArrowUp' && hi > 0) { inp.value = hist[--hi]; ev.preventDefault(); } else if (ev.key === 'ArrowDown') { inp.value = hi < hist.length - 1 ? hist[++hi] : (hi = hist.length, ''); ev.preventDefault(); } });
    out.addEventListener('click', ev => { const b = ev.target.closest('[data-ask]'); if (b) { handle(b.dataset.ask); inp.focus(); } });
  }
  window.Ask = { mount, handle };
})();
