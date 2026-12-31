/* Area XVI · DATA deck mount: bring your own data from a local folder.
 *
 * Three ways in, all parsed in the browser by data/formats.js:
 *   1. the repository's mount/ folder, listed through the web server (python3 -m http.server's directory
 *      listing, or the Docker stack's nginx autoindex in JSON); changes are picked up with HEAD requests
 *   2. any folder you pick (File System Access API: Chrome, Edge), re-read while "watch" is on
 *   3. files or folders you drop or choose
 * Files are grouped into proposed feeds: same folder, same canonical model, same record shape. Each feed gets
 * an auto-config proposal (model, mapping, transforms) that you can edit, then ingest; ingested feeds become
 * sources in DataSim and are re-ingested when their files change.
 *
 * window.DataMount = { S, scanServer, pickFolder, addFiles, setWatch, groups, ingest, setMap, file, refresh }
 */
(() => {
  const S = { files: new Map(), watch: true, scanning: false, lastScan: null, err: null, server: null, dir: null, timer: null, maps: {}, ingested: {}, listeners: [], sel: null };
  const emit = () => S.listeners.forEach(f => { try { f(); } catch (e) { console.error(e); } });
  const folderOf = p => { const parts = p.replace(/^dropped\//, '').split('/'); return parts.length > 1 ? parts[0] : '(root)'; };
  async function put(path, size, mtime, origin, getBlob) {
    const old = S.files.get(path); if (old && old.size === size && old.mtime === mtime) { old.seen = true; return false; }
    const ent = { path, size, mtime, origin, folder: folderOf(path), parsed: null, seen: true, changed: !!old }; S.files.set(path, ent);
    try { const blob = await getBlob(); ent.blob = blob; ent.parsed = await DF.parseFile(blob, path.split('/').pop()); } catch (e) { ent.parsed = { name: path, format: 'error', kind: 'binary', size, sizeH: DF.fmtBytes(size || 0), preview: '', warnings: ['could not read: ' + e.message] }; }
    return true; }
  const prune = origin => { let n = 0; for (const [k, f] of S.files) if (f.origin === origin && !f.seen) { S.files.delete(k); n++; } return n; };
  // ---------------------------------------------------------------- 1. the repo's mount/ folder over HTTP
  async function list(url, base, depth, out) {
    const r = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/json, text/html' } }); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); const txt = await r.text();
    let ents; if (/^\s*\[/.test(txt)) ents = JSON.parse(txt).map(e => ({ name: e.name + (e.type === 'directory' ? '/' : ''), size: e.size, mtime: e.mtime }));
    else ents = [...txt.matchAll(/href="([^"?#]+)"/g)].map(m => ({ name: decodeURIComponent(m[1]) })).filter(e => !/^(\.\.?\/|\/|https?:)/.test(e.name));
    for (const e of ents) { if (e.name.startsWith('.')) continue; if (e.name.endsWith('/')) { if (depth < 4) await list(url + encodeURIComponent(e.name.slice(0, -1)) + '/', base + e.name, depth + 1, out); } else out.push({ path: base + e.name, url: url + encodeURIComponent(e.name), size: e.size, mtime: e.mtime }); }
    return out; }
  async function scanServer(silent) {
    const prevErr = S.err, prevOk = S.server && S.server.ok, prevN = S.server && S.server.n;
    S.scanning = true; S.err = null; if (!silent) emit();
    let changed = 0;
    try { let ents, manifest = false; try { ents = await list('mount/', '', 0, []); } catch (e) { const r = await fetch('mount/index.json', { cache: 'no-store' }); if (!r.ok) throw e; ents = (await r.json()).files.map(f => ({ path: f.path, url: 'mount/' + f.path.split('/').map(encodeURIComponent).join('/'), size: f.size, mtime: f.mtime })); manifest = true; }
      for (const f of S.files.values()) if (f.origin === 'server') f.seen = false;
      await Promise.all(ents.filter(e => !/^(README\.md|index\.json|\.gitignore)$/.test(e.path)).map(async e => { let size = e.size, mtime = e.mtime;
        if (size == null) { try { const h = await fetch(e.url, { method: 'HEAD', cache: 'no-store' }); size = +h.headers.get('content-length') || 0; mtime = h.headers.get('last-modified') || ''; } catch (x) {} }
        if (await put(e.path, size, mtime, 'server', async () => { const r = await fetch(e.url, { cache: 'no-store' }); return r.blob(); })) changed++; }));
      changed += prune('server'); S.server = { ok: true, n: [...S.files.values()].filter(f => f.origin === 'server').length, manifest }; }
    catch (e) { S.server = { ok: false }; S.err = /404/.test(e.message) ? 'No mount/ folder on this server. Start the page from the repository root (python3 -m http.server) or the Docker stack.' : e.message; }
    S.scanning = false; S.lastScan = new Date();
    if (!silent || changed || S.err !== prevErr || (S.server && S.server.ok) !== prevOk || (S.server && S.server.n) !== prevN) await refresh(); }
  // ---------------------------------------------------------------- 2. a picked folder (File System Access API)
  async function walk(dir, base, out) { for await (const [name, h] of dir.entries()) { if (name.startsWith('.')) continue; if (h.kind === 'directory') { if (base.split('/').length < 5) await walk(h, base + name + '/', out); } else out.push({ path: base + name, h }); } return out; }
  async function pickFolder() { if (!window.showDirectoryPicker) { S.err = 'This browser cannot mount a folder directly (Chrome or Edge can). Drop the folder here instead, or use the repo mount/ folder.'; emit(); return; }
    try { S.dir = await showDirectoryPicker({ mode: 'read' }); } catch (e) { return; } await scanDir(); }
  async function scanDir(silent) { if (!S.dir) return; const prevErr = S.err; S.scanning = true; if (!silent) emit(); const root = S.dir.name + '/'; let changed = 0;
    try { const ents = await walk(S.dir, root, []); for (const f of S.files.values()) if (f.origin === 'folder') f.seen = false;
      for (const e of ents) { const file = await e.h.getFile(); if (await put(e.path, file.size, file.lastModified, 'folder', async () => file)) changed++; } changed += prune('folder'); }
    catch (e) { S.err = 'Folder: ' + e.message; } S.scanning = false; S.lastScan = new Date(); if (!silent || changed || S.err !== prevErr) await refresh(); }
  // ---------------------------------------------------------------- 3. dropped or chosen files
  async function addFiles(list) { for (const f of list) { const p = 'dropped/' + (f.webkitRelativePath || f.name); await put(p, f.size, f.lastModified, 'drop', async () => f); } S.lastScan = new Date(); await refresh(); }
  async function addEntries(items) { const files = []; const rd = (ent, base) => new Promise(res => { if (ent.isFile) ent.file(f => { Object.defineProperty(f, 'webkitRelativePath', { value: base + f.name }); files.push(f); res(); }, res); else if (ent.isDirectory) { const r = ent.createReader(), all = []; const next = () => r.readEntries(es => { if (!es.length) Promise.all(all).then(res); else { es.forEach(x => all.push(rd(x, base + ent.name + '/'))); next(); } }, res); next(); } else res(); });
    await Promise.all([...items].map(it => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean).map(e => rd(e, ''))); await addFiles(files); }

  // ---------------------------------------------------------------- feeds: grouping, auto-config, ingest
  function recordsOf(f) { const p = f.parsed; if (!p) return { model: null, recs: [] };
    if (p.kind === 'document') return { model: 'document', recs: [{ doc_id: f.path, title: (p.doc && p.doc.info && (p.doc.info.Title || p.doc.info.title)) || f.path.split('/').pop(), author: p.doc && p.doc.info && (p.doc.info.Author || p.doc.info.author) || null, created: p.doc && p.doc.info && (p.doc.info.created || p.doc.info.CreationDate) || null, pages: p.doc && p.doc.pages, text: p.doc ? p.doc.text : '', scanned: !!(p.doc && p.doc.scanned), mime: p.mime }] };
    if (p.kind === 'media' || p.kind === 'image') { const m = p.media || p.image || {}; return { model: 'media_asset', recs: [{ asset_id: f.path, container: m.container || p.format, video_codec: m.video_codec || (p.kind === 'image' ? null : undefined) || null, audio_codec: m.audio_codec || null, duration: m.duration ?? (p.kind === 'image' ? 0 : null), width: m.width || null, height: m.height || null, fps: m.fps || null, vfr: !!m.vfr, created: null }] }; }
    if (p.kind === 'transcript') return { model: 'transcript', recs: p.records || [] };
    if (p.records) return { model: null, recs: p.records };
    return { model: null, recs: [] }; }
  function groups() {
    const G = new Map();
    for (const f of S.files.values()) { const { model, recs } = recordsOf(f); const sig = model || (recs.length ? Object.keys(DF.flatten(recs[0])).filter(k => !/\./.test(k)).sort().slice(0, 8).join(',') : 'schema:' + f.parsed?.format);
      const key = f.origin + '|' + f.folder + '|' + (model || DF.propose(DF.infer(recs.slice(0, 50)), {}).model) + '|' + sig; let g = G.get(key);
      if (!g) { g = { key, folder: f.folder, origin: f.origin, files: [], recs: [], model, fmts: new Set(), bytes: 0 }; G.set(key, g); } g.files.push(f); g.recs.push(...recs.slice(0, 2000)); g.fmts.add(f.parsed?.format); g.bytes += f.size || 0; }
    const out = [...G.values()].map(g => { const st = DF.infer(g.recs.slice(0, 400)), kind = g.model === 'document' ? 'document' : g.model === 'media_asset' ? 'media' : g.model === 'transcript' ? 'transcript' : null;
      const auto = DF.propose(st, { model: (S.maps[g.key] && S.maps[g.key].model) || g.model || undefined, kind, platform: platformOf(g), source: 'mount' }), map = S.maps[g.key] ? { ...auto, ...S.maps[g.key], map: Object.fromEntries(Object.entries({ ...(S.maps[g.key].model === auto.model ? auto.map : {}), ...S.maps[g.key].map }).filter(([, v]) => v)) } : auto;
      const res = g.recs.slice(0, 400).map(r => { const rr = JSON.parse(JSON.stringify(r)); if (map.model === 'document' && rr.scanned) rr.text = ''; const o = DF.apply(rr, map, { pii: 'off' }); if (map.model === 'media_asset' && rr.video_codec && !['h264', 'vp9', 'av1'].includes(rr.video_codec)) o.errs.push({ f: 'video_codec', code: 'unsupported_codec' }); return o; }), bad = res.filter(r => r.errs.length), codes = {}; bad.forEach(r => r.errs.forEach(e => codes[e.code] = (codes[e.code] || 0) + 1));
      const used = new Map(); const idOf = g.folder.toLowerCase().replace(/[^a-z0-9]+/g, '-') + (G.size > 1 ? '-' + map.model.replace('_', '-') : '');
      return { ...g, fmts: [...g.fmts], stats: st, auto, map, conf: res.length ? 1 - bad.length / res.length : 0, codes, res: res.slice(0, 8), id: 'mount-' + idOf + (out => '')(), schemaOnly: !g.recs.length };
    });
    const seen = {}; out.forEach(g => { seen[g.id] = (seen[g.id] || 0) + 1; if (seen[g.id] > 1) g.id += '-' + seen[g.id]; g.ingested = !!S.ingested[g.key]; });
    return out.sort((a, b) => a.folder.localeCompare(b.folder) || a.id.localeCompare(b.id)); }
  function platformOf(g) { const n = g.files.map(f => f.path.toLowerCase()).join(' '); return /x_|twitter|tweet/.test(n) ? 'x' : /reddit/.test(n) ? 'reddit' : /youtube/.test(n) ? 'youtube' : /tiktok/.test(n) ? 'tiktok' : /instagram|ig_/.test(n) ? 'instagram' : 'mount:' + g.folder; }
  function ingest(key) { const g = groups().find(x => x.key === key); if (!g || g.schemaOnly) return null; S.ingested[key] = g.id;
    const s = DataSim.addMount({ id: g.id, name: `Mounted · ${g.origin === 'server' ? 'mount/' : g.origin === 'folder' ? '' : 'dropped/'}${g.folder}/ (${g.fmts.join(', ')})`, model: g.map.model, fmt: g.fmts.join(', '), records: g.recs, files: g.files.map(f => f.path), newFiles: g.files.length, bytes: g.bytes, map: g.map, platform: g.map.map.platform && g.map.map.platform.value });
    emit(); return s; }
  function setMap(key, field, from, tf) { const g = groups().find(x => x.key === key); if (!g) return; const cur = S.maps[key] || { model: g.map.model, map: {} };
    if (field === '__model') { S.maps[key] = { model: from, map: {} }; } else cur.map[field] = from === '' ? null : { from: from.startsWith('=') ? null : from, tf: from.startsWith('=') ? 'const' : tf || (g.map.map[field] && g.map.map[field].tf) || 'str', value: from.startsWith('=') ? from.slice(1) : undefined, conf: 1 };
    if (field !== '__model') S.maps[key] = cur; emit(); }
  async function refresh() { // re-ingest feeds whose files changed
    for (const [key, id] of Object.entries(S.ingested)) { const g = groups().find(x => x.key === key); if (g && g.files.some(f => f.changed || !DataSim.S(id) || DataSim.S(id).loaded !== g.recs.length)) ingest(key); }
    for (const f of S.files.values()) f.changed = false; emit(); }
  function setWatch(on) { S.watch = on; clearInterval(S.timer); if (on) S.timer = setInterval(() => { const dd = document.getElementById('datadeck'); if (document.hidden || S.scanning || (dd && dd.hidden)) return; if (S.server && S.server.ok) scanServer(true); if (S.dir) scanDir(true); }, 5000); emit(); }
  window.DataMount = { S, scanServer, pickFolder, addFiles, addEntries, setWatch, groups, ingest, setMap, refresh, file: p => S.files.get(p), on: f => S.listeners.push(f), unmount: key => { const id = S.ingested[key]; delete S.ingested[key]; if (id) DataSim.removeMount(id); emit(); } };
})();
