/* Live mode: when the page is served by the Docker stack (docker/compose.yml), talk to its control
 * API. Shows the real HAProxy backend, lets you drain, weight and break real containers, runs the
 * live health-check agent loop, adds the containers to the system graph, and gives the terminal
 * real `docker ps` and `docker exec`. On GitHub Pages or in a Claude artifact /api/health is
 * missing, so none of this appears. */
(() => {
  const L = window.LiveStack = { on: false, state: null };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  let box;
  const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  L.docker = async w => {
    if (w[1] === 'ps') return (await post('/api/docker', { cmd: 'ps' })).out;
    if (w[1] === 'exec') { const a = w.slice(2).filter(x => !/^-(it|i|t)$/.test(x)); const [c, ...cmd] = a; if (!c || !cmd.length) return 'usage: docker exec <container> <command>   e.g. docker exec score-3 nvidia-smi'; return (await post('/api/docker', { container: c, exec: cmd.join(' ') })).out || '(no output)'; }
    if (w[1] === 'logs') return 'docker logs: run it on your machine (docker compose -f docker/compose.yml logs ' + (w[2] || '') + ')';
    return 'docker: ps and exec are available here';
  };
  async function poll() {
    try { L.state = await (await fetch('/api/state', { cache: 'no-store' })).json(); render(); } catch { /* stack restarting */ }
    setTimeout(poll, 2000);
  }
  function render() {
    const s = L.state; if (!s || !box) return;
    const ld = s.load || {}, a = s.agent || {};
    const open = box.querySelector('details') && box.querySelector('details').open;
    box.querySelector('#lsum').innerHTML = `<b>${esc(ld.rps ?? 0)}</b> req/s through HAProxy · <b>${esc(((ld.err || 0) * 100).toFixed(1))}%</b> errors · p99 <b>${esc(ld.p99 ?? 0)} ms</b> · load generator at ${esc(ld.rate ?? 0)} req/s`;
    box.querySelector('#lrows').innerHTML = (s.servers || []).map(v => `<tr class="${/MAINT|DOWN/.test(v.status) ? 'x' : v.fault ? 'w' : ''}">
      <td>${esc(v.name)}</td><td>${esc(v.status)}</td><td>${esc(v.weight ?? '–')}</td><td>${esc(v.check)}</td><td>${esc(v.rate)}</td><td>${esc((v.err * 100).toFixed(0))}%</td><td>${esc(v.p99)}</td>
      <td><select data-fault="${esc(v.name)}" aria-label="Fault on ${esc(v.name)}">${[['', 'healthy'], ['xid', 'dead GPU (Xid 79)'], ['throttle', 'thermal throttle'], ['miner', 'cryptominer'], ['oom', 'OOM crashes'], ['crash', 'crash now']].map(([k, l]) => `<option value="${k}" ${(v.fault || '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td class="lact"><button data-op="maint" data-s="${esc(v.name)}">MAINT</button><button data-op="ready" data-s="${esc(v.name)}">Ready</button><button data-op="weight" data-v="25" data-s="${esc(v.name)}">wt 25</button><button data-op="weight" data-v="100" data-s="${esc(v.name)}">wt 100</button></td></tr>`).join('');
    for (const b of box.querySelectorAll('#lmode button')) b.setAttribute('aria-pressed', b.dataset.m === a.mode);
    box.querySelector('#lprops').innerHTML = (a.props || []).length ? a.props.map(p => `<li><span>${esc(p.op === 'maint' ? 'Put ' + p.server + ' in MAINT' : 'Return ' + p.server + ' to rotation')}: ${esc(p.why)}</span><button data-approve="${esc(p.key)}">Approve</button></li>`).join('') : `<li class="sub">${a.mode === 'off' ? 'Agent loop off.' : 'No proposals: every server passes the deep probe.'}</li>`;
    box.querySelector('#ltrace').textContent = (a.trace || []).map(x => `${x.t}  ${x.m}`).join('\n') || 'no agent actions yet';
    if (open) box.querySelector('details').open = true;
  }
  async function init() {
    let ok = false; try { const r = await fetch('/api/health', { cache: 'no-store' }); ok = r.ok && (await r.json()).ok; } catch { ok = false; }
    if (!ok) return;
    L.on = true; box = document.getElementById('lstack'); if (!box) return; box.hidden = false;
    box.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Live Docker stack</h2><a href="/haproxy/stats" target="_blank" rel="noopener">HAProxy stats page</a></div>
      <p class="sub">Real containers on this machine: HAProxy 2.9 in front of six mock model servers, a load generator and a control service. The CPU-only <code>/healthz</code> check misses a dead GPU; the live agent loop's deep probe does not.</p>
      <p id="lsum"></p>
      <div class="row"><label for="lrate" class="sub">Load</label><input id="lrate" type="range" min="0" max="600" step="10" value="60" style="flex:1 1 200px"><span class="sub" id="lratev">60 req/s</span>
        <span class="sub" style="margin-left:12px">Agent loop</span><div class="seg" id="lmode" role="group" aria-label="Live agent mode"><button data-m="off">Off</button><button data-m="advise">Advise</button><button data-m="auto">Auto</button></div></div>
      <div class="scroll"><table class="mini ltab"><thead><tr><th>server</th><th>HAProxy</th><th>wt</th><th>check</th><th>req/s</th><th>err</th><th>p99 ms</th><th>fault</th><th>runtime API</th></tr></thead><tbody id="lrows"></tbody></table></div>
      <h3 style="margin-top:12px">Agent proposals</h3><ul class="lprops" id="lprops"></ul>
      <details><summary>Agent loop trace</summary><pre id="ltrace"></pre></details>`;
    box.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.op) await post('/api/action', { op: b.dataset.op, server: b.dataset.s, value: b.dataset.v });
      else if (b.dataset.m) await post('/api/action', { op: 'agent', value: b.dataset.m });
      else if (b.dataset.approve) await post('/api/action', { op: 'approve', key: b.dataset.approve });
      L.state = await (await fetch('/api/state', { cache: 'no-store' })).json(); render();
    });
    box.addEventListener('change', async e => { const f = e.target.dataset && e.target.dataset.fault; if (f != null) await post('/api/action', { op: 'fault', server: f, value: e.target.value }); });
    const rate = box.querySelector('#lrate'); let rt;
    rate.addEventListener('input', () => { box.querySelector('#lratev').textContent = rate.value + ' req/s'; clearTimeout(rt); rt = setTimeout(() => post('/api/action', { op: 'rate', value: +rate.value }), 250); });
    poll();
  }
  init();
})();
