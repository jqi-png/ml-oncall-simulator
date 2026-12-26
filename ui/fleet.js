/* Rack heatmap for the 1,024-node fleet: zones side by side, a column per rack, a row per node,
 * two cells per node (one per GPU / pod slot). Hover for details; click a node, a rack label or a
 * zone label to put it in the Cluster selector. */
(() => {
 function make() {
  let cv, cx, tip, W = 0, H = 0, dpr = 1, S0 = null, hit = [], onPick = null;
  let probe = null;
  const css = (el, v) => { if (!probe) { probe = document.createElement('span'); probe.hidden = true; el.parentElement.append(probe); } probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
  function mount(el, pick) {
    onPick = pick;
    el.innerHTML = '<div class="fv"><canvas role="img" aria-label="Heatmap of every GPU node by zone and rack"></canvas><div class="gtip fvtip" hidden></div></div><p class="fvkey"><i class="k0"></i>serving <i class="k1"></i>slow <i class="k2"></i>failing <i class="k3"></i>starting or pending <i class="k4"></i>empty slot · outlined: cordoned · red outline: quarantined · dashed: provisioning</p>';
    cv = el.querySelector('canvas'); cx = cv.getContext('2d'); tip = el.querySelector('.fvtip');
    const fro = new ResizeObserver(() => S0 && draw(S0)); fro.observe(el);
    cv.addEventListener('pointermove', e => { const h = find(e.offsetX, e.offsetY); cv.style.cursor = h ? 'pointer' : 'default'; show(h, e.offsetX, e.offsetY); });
    cv.addEventListener('pointerleave', () => { tip.hidden = true; });
    cv.addEventListener('click', e => { const h = find(e.offsetX, e.offsetY); if (h && onPick) onPick(h.sel); });
  }
  const find = (x, y) => hit.find(h => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h);
  function show(h, x, y) {
    if (!h) { tip.hidden = true; return; }
    tip.replaceChildren(); const b = document.createElement('b'); b.textContent = h.title; tip.append(b);
    for (const l of h.lines) { const s = document.createElement('span'); s.textContent = l; tip.append(s); }
    tip.hidden = false; const r = tip.getBoundingClientRect(); tip.style.left = Math.max(4, Math.min(W - r.width - 4, x + 12)) + 'px'; tip.style.top = Math.max(4, Math.min(H - r.height - 4, y + 12)) + 'px';
  }
  function draw(S) {
    S0 = S; if (!cv) return;
    const box = cv.parentElement.getBoundingClientRect(); W = box.width; if (!W) return;
    // racks by zone
    const Z = {}; S.nodes.forEach((n, i) => { const z = n.zone, r = n.rack; ((Z[z] = Z[z] || {})[r] = Z[z][r] || []).push(i); });
    const zones = Object.keys(Z).sort(), cols = zones.reduce((a, z) => a + Object.keys(Z[z]).length, 0), gapZ = 14, gapR = 3;
    const cw = Math.max(8, Math.floor((W - gapZ * (zones.length - 1) - gapR * (cols - zones.length)) / cols)), rows = 32, ch = Math.max(4, Math.min(7, Math.floor(cw / 3)));
    H = 34 + rows * (ch + 1) + 18; dpr = Math.min(2, devicePixelRatio || 1);
    cv.style.height = H + 'px'; cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H);
    const ink = css(cv, '--ink') || '#111', rule = css(cv, '--rule') || '#ccc', hot = css(cv, '--hot') || '#e23d12', mute = css(cv, '--mute') || '#777';
    const by = {}; for (const p of S.pods) if (p.node >= 0) (by[p.node] = by[p.node] || []).push(p);
    const lat = Object.values(S.m.lat || {}).sort((a, b) => a - b), med = lat.length ? lat[Math.floor(lat.length / 2)] : 0;
    hit = []; let x = 0;
    cx.font = '600 12px "Instrument Sans",system-ui,sans-serif'; cx.textBaseline = 'top';
    for (const z of zones) {
      const racks = Object.keys(Z[z]).sort(), zw = racks.length * cw + (racks.length - 1) * gapR;
      cx.fillStyle = ink; cx.textAlign = 'left'; cx.fillText(z, x, 0);
      hit.push({ x, y: 0, w: zw, h: 15, sel: 'zone=' + z, title: z, lines: [`${racks.length} racks · ${racks.reduce((a, r) => a + Z[z][r].length, 0)} nodes`, 'click to select the zone'] });
      racks.forEach((r, k) => {
        const rx = x + k * (cw + gapR);
        cx.fillStyle = mute; cx.font = '500 11px "Instrument Sans",system-ui,sans-serif'; cx.textAlign = 'center';
        if (cw >= 16 || k % 2 === 0) cx.fillText(r.slice(1), rx + cw / 2, 17);
        hit.push({ x: rx, y: 16, w: cw, h: 14, sel: 'rack=' + r, title: 'rack ' + r, lines: [`${Z[z][r].length} nodes`, 'click to select the rack'] });
        Z[z][r].forEach((i, j) => {
          const n = S.nodes[i], y = 34 + j * (ch + 1), ps = by[i] || [], half = (cw - 1) / 2;
          for (let g = 0; g < 2; g++) {
            const p = ps[g]; let c = rule, a = 1;
            if (p) {
              const s = S.lb && S.lb.srv[p.id];
              if (p.st === 'crash' || (p.st === 'ok' && !n.ok)) c = hot;
              else if (p.st !== 'ok') c = '#d98a00';
              else if ((n.slow || 1) > 1 || (n.mine && S.miner) || (med && S.m.lat[p.id] > 1.8 * med)) c = '#ff8a3d';
              else { c = ink; a = s && (s.maint || s.w < 100) ? .35 : .8; }
            } else a = n.prov ? .25 : .55;
            cx.globalAlpha = a; cx.fillStyle = c; cx.fillRect(rx + g * (half + 1), y, half, ch); cx.globalAlpha = 1;
          }
          if (n.quar || n.cord || n.prov) { cx.strokeStyle = n.quar ? hot : ink; cx.lineWidth = 1; cx.setLineDash(n.prov ? [2, 2] : []); cx.strokeRect(rx + .5, y + .5, cw - 1, ch - 1); cx.setLineDash([]); }
          hit.push({ x: rx, y, w: cw, h: ch + 1, sel: n.id, title: n.id, lines: [`${n.zone} · rack ${n.rack} · GPU batch ${n.batch}`, n.prov ? `provisioning, ${n.prov} min` : n.quar ? 'quarantined' : n.cord ? 'cordoned' : !n.ok ? 'Xid 79 on a GPU' : (n.slow || 1) > 1 ? 'GPU clocks throttled' : 'Ready',
            ...ps.map(p => `${p.id}: ${p.st === 'crash' ? 'crashed' : p.st === 'ok' ? (n.ok ? `serving, ${S.m.lat[p.id] ?? '–'} ms` : 'CUDA errors') : p.st}`), ps.length ? '' : 'no pods'].filter(Boolean) });
        });
      });
      x += zw + gapZ;
    }
    cx.fillStyle = mute; cx.textAlign = 'left'; cx.font = '500 12px "Instrument Sans",system-ui,sans-serif';
    const sv = S.pods.filter(p => p.st === 'ok').length;
    cx.fillText(`${S.nodes.length.toLocaleString('en-US')} nodes · ${(S.nodes.length * 2).toLocaleString('en-US')} A100s · ${sv.toLocaleString('en-US')} of ${S.target.toLocaleString('en-US')} pods serving`, 0, H - 14);
  }
  return { mount, draw };
 }
  const d = make();
  window.FleetView = { mount: d.mount, draw: d.draw, create: make };
})();
