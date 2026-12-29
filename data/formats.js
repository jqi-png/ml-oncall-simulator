/* Area XVI · DATA deck formats: real parsers and inference, no libraries.
 *
 * parseFile(File|Blob, name) → { format, mime, size, kind, records?, doc?, media?, image?, preview, warnings }
 *   PDF (pages, info, text from plain and Flate streams, scanned detection), MP4/MOV (brand, duration, codecs,
 *   size, fps, VFR), MP3 (ID3, bitrate), WAV, WebM/MKV, PNG/JPEG/GIF (size, EXIF GPS), DOCX/XLSX/PPTX (zip +
 *   deflate-raw), Parquet (thrift footer: schema, rows), Avro OCF (schema), CSV/TSV (delimiter, quotes,
 *   encoding incl. Windows-1252), JSON / NDJSON (records path, X archive tweets.js, Reddit listings),
 *   EML, WebVTT/SRT, RSS/XML, HTML, plain text.
 * infer(records) → per-field stats: type, format (ISO with or without offset, epoch s/ms/us, RFC 2822, X v1.1,
 *   compact numbers like 1.2K), nulls, uniqueness, PII (email, phone), examples.
 * propose(stats, hint) → canonical model + mapping (source path → canonical field + transform) with confidence.
 * apply(record, mapping, cfg) → { row, errs } with real parsing, so conformance is measured, not assumed.
 *
 * window.DF = { parseFile, sniff, infer, propose, apply, CANON, TRANSFORMS, get, flatten }
 */
(() => {
  const td8 = new TextDecoder('utf-8'), td8f = (() => { try { return new TextDecoder('utf-8', { fatal: true }); } catch (e) { return td8; } })();
  const W1252 = (() => { try { return new TextDecoder('windows-1252'); } catch (e) { return null; } })();
  const ascii = (u, a, b) => { let s = ''; for (let i = a; i < b && i < u.length; i++) s += String.fromCharCode(u[i]); return s; };
  const u32 = (u, o) => ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0, u16 = (u, o) => (u[o] << 8) | u[o + 1];
  const le32 = (u, o) => (u[o] | (u[o + 1] << 8) | (u[o + 2] << 16) | (u[o + 3] << 24)) >>> 0, le16 = (u, o) => u[o] | (u[o + 1] << 8);
  async function inflate(bytes, raw) { if (typeof DecompressionStream === 'undefined') throw new Error('no DecompressionStream'); const ds = new DecompressionStream(raw ? 'deflate-raw' : 'deflate'); const s = new Blob([bytes]).stream().pipeThrough(ds); return new Uint8Array(await new Response(s).arrayBuffer()); }
  const fmtBytes = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';

  // ---------------------------------------------------------------- sniffing
  function sniff(u, name = '') {
    const ext = (name.split('.').pop() || '').toLowerCase(), h = ascii(u, 0, 16);
    if (h.startsWith('%PDF')) return 'pdf';
    if (ascii(u, 4, 8) === 'ftyp') { const b = ascii(u, 8, 12); return b === 'qt  ' ? 'mov' : /^M4A|^M4B/.test(b) ? 'm4a' : 'mp4'; }
    if (h.startsWith('ID3') || (u[0] === 0xff && (u[1] & 0xe0) === 0xe0 && ext === 'mp3')) return 'mp3';
    if (h.startsWith('RIFF') && ascii(u, 8, 12) === 'WAVE') return 'wav';
    if (h.startsWith('RIFF') && ascii(u, 8, 12) === 'WEBP') return 'webp';
    if (u[0] === 0x1a && u[1] === 0x45 && u[2] === 0xdf && u[3] === 0xa3) return ext === 'mkv' ? 'mkv' : 'webm';
    if (h.startsWith('OggS')) return 'ogg';
    if (h.startsWith('\x89PNG')) return 'png';
    if (u[0] === 0xff && u[1] === 0xd8) return 'jpeg';
    if (h.startsWith('GIF8')) return 'gif';
    if (h.startsWith('PAR1')) return 'parquet';
    if (h.startsWith('Obj\x01')) return 'avro';
    if (h.startsWith('PK\x03\x04')) return ['docx', 'xlsx', 'pptx'].includes(ext) ? ext : 'zip';
    const t = td8.decode(u.subarray(0, 4096)).replace(/^\ufeff/, ''), ts = t.trimStart();
    if (/^window\.YTD\./.test(ts)) return 'x-archive';
    if (/^WEBVTT/.test(ts)) return 'vtt';
    if (/^\d+\r?\n\d{2}:\d{2}:\d{2},\d{3} --> /.test(ts)) return 'srt';
    if (/^<\?xml[^>]*>\s*<rss|^<rss/i.test(ts)) return 'rss';
    if (/^<!doctype html|^<html/i.test(ts)) return 'html';
    if (/^<\?xml/.test(ts)) return 'xml';
    if (/^(From|Received|Return-Path|Message-ID|MIME-Version|Subject|Date): /m.test(ts.slice(0, 600)) && /\r?\n\r?\n/.test(ts)) return 'eml';
    if (/^[\[{]/.test(ts)) { const lines = ts.split('\n').filter(l => l.trim()); return lines.length > 1 && lines.slice(0, 3).every(l => /^\s*\{.*\}\s*,?\s*$/.test(l)) ? 'ndjson' : 'json'; }
    if (['csv', 'tsv'].includes(ext)) return ext;
    const first = ts.split(/\r?\n/).slice(0, 5); if (first.length > 1 && first.every(l => (l.match(/,/g) || []).length === (first[0].match(/,/g) || []).length && /,/.test(l))) return 'csv';
    if (first.length > 1 && first.every(l => /\t/.test(l))) return 'tsv';
    if (['md', 'txt', 'log'].includes(ext)) return ext === 'md' ? 'markdown' : 'text';
    return /[\x00-\x08\x0e-\x1f]/.test(t.slice(0, 512)) ? 'binary' : 'text';
  }
  const KIND = { pdf: 'document', docx: 'document', pptx: 'document', html: 'document', markdown: 'document', text: 'document', eml: 'document', xlsx: 'table', csv: 'table', tsv: 'table', parquet: 'table', avro: 'table', json: 'records', ndjson: 'records', 'x-archive': 'records', rss: 'records', xml: 'records', mp4: 'media', mov: 'media', m4a: 'media', mp3: 'media', wav: 'media', webm: 'media', mkv: 'media', ogg: 'media', png: 'image', jpeg: 'image', gif: 'image', webp: 'image', vtt: 'transcript', srt: 'transcript', zip: 'archive', binary: 'binary' };
  const MIME = { pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', webm: 'video/webm', png: 'image/png', jpeg: 'image/jpeg', csv: 'text/csv', json: 'application/json', ndjson: 'application/x-ndjson', parquet: 'application/vnd.apache.parquet', avro: 'application/avro', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', eml: 'message/rfc822', vtt: 'text/vtt' };

  // ---------------------------------------------------------------- text decoding
  function decodeText(u) {
    let enc = 'utf-8', s;
    if (u[0] === 0xef && u[1] === 0xbb && u[2] === 0xbf) { enc = 'utf-8 (BOM)'; s = td8.decode(u.subarray(3)); }
    else if (u[0] === 0xff && u[1] === 0xfe) { enc = 'utf-16le'; s = new TextDecoder('utf-16le').decode(u.subarray(2)); }
    else { try { s = td8f.decode(u); } catch (e) { enc = 'windows-1252'; s = W1252 ? W1252.decode(u) : td8.decode(u); } }
    const moj = (s.match(/Ã[\u0080-\u00bf]|Â[\u0080-\u00bf]|â€[\u0080-\u00bf™œ]/g) || []).length;
    return { text: s, encoding: enc, mojibake: moj };
  }

  // ---------------------------------------------------------------- CSV
  function parseCSV(s, delim) {
    const lines = s.slice(0, 20000); delim = delim || [',', '\t', ';', '|'].map(d => [d, (lines.split('\n')[0].match(new RegExp('\\' + d, 'g')) || []).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < s.length; i++) { const c = s[i];
      if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
      if (c === '"') q = true; else if (c === delim) { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; if (rows.length > 5000) break; } else f += c; }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    const head = rows.shift() || [], recs = rows.map(r => Object.fromEntries(head.map((h, i) => [h.trim() || 'col_' + i, r[i] === '' || r[i] == null ? null : r[i]])));
    return { delim, header: head, records: recs };
  }

  // ---------------------------------------------------------------- JSON records
  function findRecords(v, depth = 0) {
    if (Array.isArray(v)) { const objs = v.filter(x => x && typeof x === 'object' && !Array.isArray(x)); if (objs.length) { const un = objs.every(o => Object.keys(o).length <= 2 && o.data && typeof o.data === 'object') ? objs.map(o => o.data) : objs.every(o => Object.keys(o).length === 1 && typeof Object.values(o)[0] === 'object') ? objs.map(o => Object.values(o)[0]) : objs; return { path: '$[*]', records: un }; } return null; }
    if (v && typeof v === 'object' && depth < 4) { let best = null; for (const [k, x] of Object.entries(v)) { const r = findRecords(x, depth + 1); if (r && (!best || r.records.length > best.records.length)) best = { path: k + (r.path === '$[*]' ? '[*]' : '.' + r.path), records: r.records }; } return best; }
    return null;
  }
  function parseJSONish(s, fmt) {
    if (fmt === 'ndjson') { const recs = []; let bad = 0; s.split(/\r?\n/).forEach(l => { const t = l.trim().replace(/,$/, ''); if (!t) return; try { recs.push(JSON.parse(t)); } catch (e) { bad++; } }); return { path: 'one object per line', records: recs.map(r => r && r.data && Object.keys(r).length <= 3 && typeof r.data === 'object' && !Array.isArray(r.data) ? { ...r.data, ...(r.includes ? { includes: r.includes } : {}) } : r), bad }; }
    if (fmt === 'x-archive') s = s.replace(/^\s*window\.YTD\.[\w.]+\s*=\s*/, '');
    const v = JSON.parse(s); if (v && !Array.isArray(v) && typeof v === 'object' && !findRecords(v)) return { path: '$', records: [v] };
    const r = findRecords(v) || { path: '$', records: [v] }; if (fmt === 'x-archive') r.records = r.records.map(x => x.tweet || x); return r;
  }

  // ---------------------------------------------------------------- PDF
  function pdfString(s, i) { // literal string starting at s[i] === '('
    let d = 0, o = ''; for (; i < s.length; i++) { const c = s[i];
      if (c === '\\') { const n = s[++i]; if (n === 'n') o += '\n'; else if (n === 'r') o += '\r'; else if (n === 't') o += '\t'; else if (n === 'b' || n === 'f') {} else if (/[0-7]/.test(n)) { let k = n; while (k.length < 3 && /[0-7]/.test(s[i + 1])) k += s[++i]; o += String.fromCharCode(parseInt(k, 8)); } else if (n === '\r' || n === '\n') {} else o += n; continue; }
      if (c === '(') { if (d++) o += c; continue; } if (c === ')') { if (--d === 0) return [o, i]; o += c; continue; } o += c; }
    return [o, i]; }
  function pdfText(content) { // text-showing operators inside BT ... ET
    let out = '', i = 0; const s = content;
    while (i < s.length) { const bt = s.indexOf('BT', i); if (bt < 0) break; const et = s.indexOf('ET', bt + 2); const blk = s.slice(bt + 2, et < 0 ? s.length : et); i = et < 0 ? s.length : et + 2;
      for (let j = 0; j < blk.length; j++) { const c = blk[j];
        if (c === '(') { const [str, e] = pdfString(blk, j); out += str; j = e; }
        else if (c === '<' && blk[j + 1] !== '<') { const e = blk.indexOf('>', j); const hx = blk.slice(j + 1, e).replace(/\s/g, ''); if (hx.length % 2 === 0 && hx.length <= 4000) { let t = ''; for (let k = 0; k < hx.length; k += 2) { const ch = parseInt(hx.slice(k, k + 2), 16); if (ch >= 32 && ch < 127) t += String.fromCharCode(ch); } out += t; } j = e; }
        else if ((c === 'T' && (blk[j + 1] === '*' || blk[j + 1] === 'd' || blk[j + 1] === 'D')) || c === "'" || c === '"') out += ' '; }
      out += '\n'; }
    return out.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim(); }
  async function parsePDF(u) {
    const s = ascii(u, 0, u.length), warnings = [];
    const pages = (s.match(/\/Type\s*\/Page(?![s\w])/g) || []).length, enc = /\/Encrypt\s/.test(s), ver = (s.match(/^%PDF-(\d\.\d)/) || [])[1];
    const info = {}; const im = s.match(/\/Info\s+(\d+)\s+0\s+R/); const infoObj = im ? (s.match(new RegExp('(?:^|\\s)' + im[1] + '\\s+0\\s+obj([\\s\\S]*?)endobj')) || [])[1] : (s.match(/<<[^>]*\/Producer[\s\S]*?>>/) || [])[0];
    if (infoObj) for (const k of ['Title', 'Author', 'Subject', 'Producer', 'Creator', 'CreationDate', 'ModDate']) { const p = infoObj.indexOf('/' + k); if (p >= 0) { const q = infoObj.slice(p + k.length + 1).trimStart(); if (q[0] === '(') info[k] = pdfString(q, 0)[0]; } }
    if (info.CreationDate) { const m = info.CreationDate.match(/D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?([Z+-])?(\d{2})?'?(\d{2})?/); if (m) info.created = `${m[1]}-${m[2]}-${m[3]}T${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}${m[7] === 'Z' || !m[7] ? 'Z' : m[7] + (m[8] || '00') + ':' + (m[9] || '00')}`; }
    let text = '', streams = 0, images = 0, fails = 0; const re = /stream\r?\n/g; let m;
    while ((m = re.exec(s)) && streams < 400) { const st = m.index + m[0].length, en = s.indexOf('endstream', st); if (en < 0) break; const dict = s.slice(Math.max(0, m.index - 400), m.index), d = dict.slice(dict.lastIndexOf('<<'));
      streams++; re.lastIndex = en + 9; if (/\/Subtype\s*\/Image/.test(d)) { images++; continue; } if (/\/Type\s*\/(XRef|ObjStm|Metadata)|\/Length1|\/FontFile/.test(d)) continue;
      const L = d.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/); let body = u.subarray(st, L && st + +L[1] <= en ? st + +L[1] : en); while (body.length && (body[body.length - 1] === 10 || body[body.length - 1] === 13)) body = body.subarray(0, body.length - 1); if (/\/FlateDecode/.test(d)) { try { body = await inflate(body); } catch (e) { fails++; continue; } } else if (/\/Filter/.test(d)) continue;
      const c = ascii(body, 0, Math.min(body.length, 2e6)); if (/\bBT\b/.test(c)) text += pdfText(c) + '\n'; }
    text = text.trim(); const scanned = !text && (images > 0 || pages > 0);
    if (enc) warnings.push('encrypted: text extraction may fail'); if (scanned) warnings.push('no text layer (scanned): needs OCR'); if (fails) warnings.push(`${fails} stream(s) failed to inflate`);
    return { doc: { pages, version: ver, info, text, chars: text.length, images, scanned, encrypted: enc }, preview: text.slice(0, 1200) || '(no extractable text)', warnings };
  }

  // ---------------------------------------------------------------- ISO-BMFF (MP4/MOV)
  function boxes(u, a, b, out = [], depth = 0) { let o = a; while (o + 8 <= b) { let size = u32(u, o); const type = ascii(u, o + 4, o + 8); let hdr = 8; if (size === 1) { size = u32(u, o + 8) * 4294967296 + u32(u, o + 12); hdr = 16; } else if (size === 0) size = b - o; if (size < 8) break; out.push({ type, o, size, hdr, depth }); if (['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta'].includes(type) && o + size <= u.length) boxes(u, o + hdr, Math.min(o + size, u.length), out, depth + 1); o += size; } return out; }
  async function parseMP4(file, u) {
    let head = u; const all = boxes(u, 0, u.length); let moov = all.find(x => x.type === 'moov' && x.o + x.size <= u.length);
    if (!moov) { const top = boxes(u, 0, u.length).filter(x => x.depth === 0), mv = top.find(x => x.type === 'moov'); let off = mv ? mv.o : null; if (off == null) { let o = 0; for (const t of top) o = t.o + t.size; off = o; }
      if (file && off < file.size) { const chunk = new Uint8Array(await file.slice(off, Math.min(file.size, off + 32 * 1048576)).arrayBuffer()); head = chunk; moov = boxes(chunk, 0, chunk.length).find(x => x.type === 'moov'); } }
    const B = moov ? boxes(head, moov.o + moov.hdr, moov.o + moov.size) : [], media = { container: ascii(u, 8, 12).trim(), tracks: [] };
    const mvhd = B.find(x => x.type === 'mvhd'); if (mvhd) { const p = mvhd.o + mvhd.hdr, v = head[p]; const ts = v === 1 ? u32(head, p + 20) : u32(head, p + 12), du = v === 1 ? u32(head, p + 24) * 4294967296 + u32(head, p + 28) : u32(head, p + 16); media.duration = ts ? du / ts : null; }
    B.filter(x => x.type === 'trak').forEach(t => { const tb = B.filter(x => x.o > t.o && x.o < t.o + t.size), hd = tb.find(x => x.type === 'hdlr'), sd = tb.find(x => x.type === 'stsd'), tk = tb.find(x => x.type === 'tkhd'), mh = tb.find(x => x.type === 'mdhd'), st = tb.find(x => x.type === 'stts');
      const tr = { kind: hd ? ascii(head, hd.o + hd.hdr + 8, hd.o + hd.hdr + 12) : '?', codec: sd ? ascii(head, sd.o + sd.hdr + 12, sd.o + sd.hdr + 16) : '?' };
      if (tk) { const p = tk.o + tk.hdr, v = head[p], q = p + (v === 1 ? 88 : 76); tr.width = u32(head, q) / 65536; tr.height = u32(head, q + 4) / 65536; }
      if (mh && st) { const p = mh.o + mh.hdr, v = head[p], scale = v === 1 ? u32(head, p + 20) : u32(head, p + 12), n = u32(head, st.o + st.hdr + 4); const deltas = []; let cnt = 0; for (let i = 0; i < Math.min(n, 64); i++) { const c = u32(head, st.o + st.hdr + 8 + i * 8), d = u32(head, st.o + st.hdr + 12 + i * 8); deltas.push(d); cnt += c; }
        if (tr.kind === 'vide' && deltas.length) { tr.fps = +(scale / deltas[0]).toFixed(3); tr.vfr = new Set(deltas).size > 1; } }
      media.tracks.push(tr); });
    const v = media.tracks.find(t => t.kind === 'vide'), a = media.tracks.find(t => t.kind === 'soun');
    Object.assign(media, { video_codec: v ? ({ avc1: 'h264', avc3: 'h264', hvc1: 'hevc', hev1: 'hevc', av01: 'av1', vp09: 'vp9', mp4v: 'mpeg4' }[v.codec] || v.codec) : null, audio_codec: a ? ({ mp4a: 'aac', 'ac-3': 'ac3', 'ec-3': 'eac3', Opus: 'opus', alac: 'alac' }[a.codec] || a.codec) : null, width: v && v.width, height: v && v.height, fps: v && v.fps, vfr: !!(v && v.vfr) });
    const w = []; if (!moov) w.push('moov box not found (truncated or fragmented file)'); if (media.video_codec === 'hevc') w.push('HEVC video: needs an H.265 decoder in the transcode profile'); if (media.vfr) w.push('variable frame rate: normalise to CFR before transcription alignment');
    return { media, preview: `${media.container} · ${media.duration ? media.duration.toFixed(1) + ' s' : '?'} · ${media.video_codec || 'no video'}${media.width ? ` ${media.width}×${media.height}` : ''}${media.fps ? ` @ ${media.fps} fps${media.vfr ? ' (VFR)' : ''}` : ''} · ${media.audio_codec || 'no audio'}`, warnings: w };
  }
  function parseMP3(u) { const media = { container: 'mp3', tracks: [] }, tags = {}; let o = 0;
    if (ascii(u, 0, 3) === 'ID3') { const sz = ((u[6] & 127) << 21) | ((u[7] & 127) << 14) | ((u[8] & 127) << 7) | (u[9] & 127), ver = u[3]; let p = 10; while (p < 10 + sz - 10) { const id = ascii(u, p, p + 4), fs = ver === 4 ? ((u[p + 4] & 127) << 21) | ((u[p + 5] & 127) << 14) | ((u[p + 6] & 127) << 7) | (u[p + 7] & 127) : u32(u, p + 4); if (!/^[A-Z0-9]{4}$/.test(id) || !fs) break; if (/^T/.test(id)) { const e = u[p + 10], b = u.subarray(p + 11, p + 10 + fs); tags[id] = (e === 1 || e === 2 ? new TextDecoder('utf-16').decode(b) : e === 3 ? td8.decode(b) : ascii(b, 0, b.length)).replace(/\0/g, ''); } p += 10 + fs; } o = 10 + sz; }
    while (o < u.length - 4 && !(u[o] === 0xff && (u[o + 1] & 0xe0) === 0xe0)) o++;
    const br = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][(u[o + 2] >> 4) & 15], sr = [44100, 48000, 32000][(u[o + 2] >> 2) & 3];
    Object.assign(media, { audio_codec: 'mp3', bitrate_kbps: br, sample_rate: sr, duration: br ? (u.length - o) * 8 / (br * 1000) : null, title: tags.TIT2, artist: tags.TPE1 });
    return { media, preview: `mp3 · ${br} kbps · ${sr} Hz · ~${media.duration ? media.duration.toFixed(0) + ' s' : '?'}${tags.TIT2 ? ` · “${tags.TIT2}”` : ''}`, warnings: [] }; }
  function parseWAV(u) { let o = 12; const m = { container: 'wav', audio_codec: 'pcm' }; while (o < u.length - 8) { const id = ascii(u, o, o + 4), sz = le32(u, o + 4); if (id === 'fmt ') { m.channels = le16(u, o + 10); m.sample_rate = le32(u, o + 12); m.bits = le16(u, o + 22); } if (id === 'data') { m.duration = sz / (m.sample_rate * m.channels * m.bits / 8); break; } o += 8 + sz + (sz & 1); } return { media: m, preview: `wav · ${m.channels} ch · ${m.sample_rate} Hz · ${m.bits}-bit · ${m.duration ? m.duration.toFixed(1) + ' s' : '?'}`, warnings: [] }; }
  function parseImage(u, fmt) { const im = { format: fmt }; const w = [];
    if (fmt === 'png') { im.width = u32(u, 16); im.height = u32(u, 20); }
    if (fmt === 'gif') { im.width = le16(u, 6); im.height = le16(u, 8); }
    if (fmt === 'jpeg') { let o = 2; while (o < u.length - 9) { if (u[o] !== 0xff) { o++; continue; } const mk = u[o + 1], len = u16(u, o + 2); if (mk === 0xe1 && ascii(u, o + 4, o + 8) === 'Exif') { im.exif = true; const seg = ascii(u, o + 4, o + 2 + len); if (/GPS/.test(seg) || u.subarray(o, o + len).some((b, i, a) => b === 0x88 && a[i + 1] === 0x25)) { im.gps = true; w.push('EXIF GPS location present: strip before publishing (PII)'); } } if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) { im.height = u16(u, o + 5); im.width = u16(u, o + 7); break; } o += 2 + len; } }
    return { image: im, preview: `${fmt} · ${im.width || '?'}×${im.height || '?'}${im.exif ? ' · EXIF' : ''}${im.gps ? ' · GPS' : ''}`, warnings: w }; }

  // ---------------------------------------------------------------- ZIP (Office Open XML)
  async function unzip(u, want) { let e = u.length - 22; while (e > 0 && u32(u, e) !== 0x504b0506) e--; if (e <= 0) throw new Error('zip: no central directory'); const n = le16(u, e + 10); let c = le32(u, e + 16); const out = {}, names = [];
    for (let i = 0; i < n; i++) { if (u32(u, c) !== 0x504b0102) break; const meth = le16(u, c + 10), csz = le32(u, c + 20), nl = le16(u, c + 28), xl = le16(u, c + 30), cl = le16(u, c + 32), lo = le32(u, c + 42), name = td8.decode(u.subarray(c + 46, c + 46 + nl)); names.push(name);
      if (want(name)) { const ln = le16(u, lo + 26), lx = le16(u, lo + 28), d = u.subarray(lo + 30 + ln + lx, lo + 30 + ln + lx + csz); out[name] = meth === 0 ? d : await inflate(d, true); } c += 46 + nl + xl + cl; }
    return { files: out, names }; }
  const xmlText = (x, tag) => [...x.matchAll(new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, 'g'))].map(m => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
  async function parseOOXML(u, fmt) { const z = await unzip(u, n => /^(word\/document\.xml|xl\/sharedStrings\.xml|xl\/worksheets\/sheet1\.xml|docProps\/core\.xml|ppt\/slides\/slide\d+\.xml)$/.test(n)); const f = n => z.files[n] ? td8.decode(z.files[n]) : ''; const core = f('docProps/core.xml'), info = { title: xmlText(core, 'dc:title')[0], author: xmlText(core, 'dc:creator')[0], created: xmlText(core, 'dcterms:created')[0] };
    if (fmt === 'zip') { const k = z.names.some(n => n.startsWith('word/')) ? 'docx' : z.names.some(n => n.startsWith('xl/')) ? 'xlsx' : z.names.some(n => n.startsWith('ppt/')) ? 'pptx' : 'zip'; if (k === 'zip') return { format: 'zip', preview: `zip · ${z.names.length} entries: ${z.names.slice(0, 8).join(', ')}`, warnings: [] }; fmt = k; }
    if (fmt === 'docx') { const x = f('word/document.xml'), text = x.split(/<\/w:p>/).map(p => xmlText(p, 'w:t').join('')).filter(Boolean).join('\n'); return { format: fmt, doc: { pages: null, info, text, chars: text.length, scanned: !text }, preview: text.slice(0, 1200), warnings: [] }; }
    if (fmt === 'pptx') { const sl = Object.keys(z.files).filter(n => n.startsWith('ppt/slides/')).sort(), text = sl.map(n => xmlText(f(n), 'a:t').join(' ')).join('\n'); return { format: fmt, doc: { pages: sl.length, info, text, chars: text.length }, preview: text.slice(0, 1200), warnings: [] }; }
    const ss = xmlText(f('xl/sharedStrings.xml'), 't'), sh = f('xl/worksheets/sheet1.xml'), rows = [...sh.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].slice(0, 2000).map(r => [...r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(c => { const v = (c[3] || '').match(/<v>([^<]*)<\/v>/), t = (c[2].match(/t="(\w+)"/) || [])[1]; const is = (c[3] || '').match(/<t[^>]*>([^<]*)<\/t>/); return [c[1], t === 's' && v ? ss[+v[1]] : t === 'inlineStr' && is ? is[1] : v ? v[1] : null]; }));
    const col = s => [...s].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1, head = rows.shift() || [], H = []; head.forEach(([c, v]) => H[col(c)] = v || c);
    const records = rows.map(r => { const o = {}; H.forEach((h, i) => o[h || 'col_' + i] = null); r.forEach(([c, v]) => o[H[col(c)] || 'col_' + col(c)] = v); return o; });
    return { format: fmt, records, table: { sheet: 'sheet1', header: H }, preview: `xlsx · ${records.length} rows · ${H.filter(Boolean).length} columns`, warnings: [] }; }

  // ---------------------------------------------------------------- Parquet footer (thrift compact) and Avro header
  function thrift(u, o) { // minimal compact-protocol struct reader → { fields: {id: value}, o }
    const varint = () => { let r = 0, s = 0, b; do { b = u[o++]; r += (b & 127) * 2 ** s; s += 7; } while (b & 128); return r; }, zz = n => (n % 2 ? -(n + 1) / 2 : n / 2);
    function val(t) { switch (t) { case 1: return true; case 2: return false; case 3: return u[o++]; case 4: case 5: case 6: return zz(varint()); case 7: o += 8; return null; case 8: { const n = varint(), s = td8.decode(u.subarray(o, o + n)); o += n; return s; } case 9: case 10: { const h = u[o++]; let n = h >> 4; const et = h & 15; if (n === 15) n = varint(); const a = []; for (let i = 0; i < n; i++) a.push(et === 1 || et === 2 ? u[o++] === 1 : val(et)); return a; } case 11: { const n = varint(); if (!n) return {}; const kv = u[o++]; const m = {}; for (let i = 0; i < n; i++) { const k = val(kv >> 4); m[k] = val(kv & 15); } return m; } case 12: return struct(); default: throw new Error('thrift type ' + t); } }
    function struct() { const f = {}; let last = 0; for (;;) { const b = u[o++]; if (b === 0) return f; const t = b & 15, d = b >> 4, id = d ? last + d : zz(varint()); last = id; f[id] = val(t); } }
    const r = struct(); return { fields: r, o }; }
  async function parseParquet(file, u) { const tail = file && file.size > u.length ? new Uint8Array(await file.slice(Math.max(0, file.size - 8)).arrayBuffer()) : u.subarray(u.length - 8); const len = le32(tail, 0); if (ascii(tail, 4, 8) !== 'PAR1') throw new Error('parquet: bad footer');
    const meta = file && file.size > u.length ? new Uint8Array(await file.slice(file.size - 8 - len, file.size - 8).arrayBuffer()) : u.subarray(u.length - 8 - len, u.length - 8);
    const { fields } = thrift(meta, 0), T = ['BOOLEAN', 'INT32', 'INT64', 'INT96', 'FLOAT', 'DOUBLE', 'BYTE_ARRAY', 'FIXED_LEN_BYTE_ARRAY'], CT = { 0: 'UTF8', 5: 'DECIMAL', 6: 'DATE', 9: 'TIMESTAMP_MILLIS', 10: 'TIMESTAMP_MICROS' };
    const schema = (fields[2] || []).slice(1).map(e => ({ name: e[4], type: e[1] != null ? T[e[1]] : 'group', logical: CT[e[6]] || null, optional: e[3] === 1 })), rows = fields[3], created = fields[6];
    return { table: { schema, rows, created_by: created, row_groups: (fields[4] || []).length }, preview: `parquet · ${rows?.toLocaleString('en-US')} rows · ${schema.length} columns · ${created || ''}`, warnings: [] }; }
  function parseAvro(u) { let o = 4; const varint = () => { let r = 0, s = 0, b; do { b = u[o++]; r |= (b & 127) << s; s += 7; } while (b & 128); return (r >>> 1) ^ -(r & 1); }; const meta = {}; let n = varint(); while (n) { if (n < 0) { n = -n; varint(); } for (let i = 0; i < n; i++) { const kl = varint(), k = td8.decode(u.subarray(o, o + kl)); o += kl; const vl = varint(); meta[k] = td8.decode(u.subarray(o, o + vl)); o += vl; } n = varint(); }
    let schema = null; try { schema = JSON.parse(meta['avro.schema']); } catch (e) {} return { table: { schema: (schema && schema.fields || []).map(f => ({ name: f.name, type: JSON.stringify(f.type) })), codec: meta['avro.codec'] || 'null', record: schema && schema.name }, preview: `avro · record ${schema && schema.name} · ${(schema && schema.fields || []).length} fields · codec ${meta['avro.codec'] || 'null'}`, warnings: [] }; }

  // ---------------------------------------------------------------- text formats
  function parseEML(s) { const i = s.search(/\r?\n\r?\n/), head = s.slice(0, i).replace(/\r?\n[ \t]+/g, ' '), body = s.slice(i).trim(), H = {}; head.split(/\r?\n/).forEach(l => { const m = l.match(/^([\w-]+):\s*(.*)$/); if (m) H[m[1].toLowerCase()] = m[2]; });
    const text = /^content-type:\s*multipart/im.test(head) ? (body.split(/--[^\r\n]+/).find(p => /text\/plain/i.test(p)) || body).replace(/^[\s\S]*?\r?\n\r?\n/, '') : body;
    return { records: [{ message_id: H['message-id'] || null, from: H.from || null, to: H.to || null, subject: H.subject || null, date: H.date || null, body: text.slice(0, 20000) }], doc: { info: { title: H.subject, author: H.from, created: H.date }, text, chars: text.length }, preview: `${H.subject || '(no subject)'} — ${H.from || ''}\n\n${text.slice(0, 900)}`, warnings: [] }; }
  function parseCues(s, fmt) { const re = /(\d{2}:)?(\d{2}):(\d{2})[.,](\d{3}) --> (\d{2}:)?(\d{2}):(\d{2})[.,](\d{3})[^\n]*\n([\s\S]*?)(?=\n\s*\n|$)/g; const cues = []; let m; const t = (h, mm, ss, ms) => (+(h || '0:').slice(0, -1) || 0) * 3600 + +mm * 60 + +ss + +ms / 1000;
    while ((m = re.exec(s))) cues.push({ start: t(m[1], m[2], m[3], m[4]), end: t(m[5], m[6], m[7], m[8]), text: m[9].replace(/<[^>]+>/g, '').trim() });
    const text = cues.map(c => c.text).join(' '); return { records: cues, doc: { text, chars: text.length }, transcript: { cues: cues.length, duration: cues.length ? cues[cues.length - 1].end : 0, words: text.split(/\s+/).filter(Boolean).length }, preview: cues.slice(0, 8).map(c => `[${c.start.toFixed(1)}s] ${c.text}`).join('\n'), warnings: [] }; }
  function parseRSS(s) { const items = [...s.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => { const g = t => ((m[1].match(new RegExp(`<${t}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`)) || [])[1] || null); const enc = m[1].match(/<enclosure[^>]*url="([^"]+)"[^>]*type="([^"]+)"/); return { guid: g('guid'), title: g('title'), link: g('link'), pubDate: g('pubDate'), description: g('description'), enclosure_url: enc && enc[1], enclosure_type: enc && enc[2], duration: g('itunes:duration') }; });
    return { records: items, preview: `RSS · ${items.length} items: ${items.slice(0, 5).map(i => i.title).join(' · ')}`, warnings: [] }; }
  const stripHTML = s => s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

  // ---------------------------------------------------------------- entry point
  async function parseFile(file, name) {
    name = name || file.name || 'file'; const size = file.size, cap = 64 * 1048576;
    const u = new Uint8Array(await (size > cap ? file.slice(0, 8 * 1048576) : file).arrayBuffer());
    const format = sniff(u, name), base = { name, size, sizeH: fmtBytes(size), format, mime: MIME[format] || file.type || 'application/octet-stream', kind: KIND[format] || 'binary', warnings: [] };
    try {
      if (format === 'pdf') return { ...base, ...(await parsePDF(u)) };
      if (['mp4', 'mov', 'm4a'].includes(format)) return { ...base, ...(await parseMP4(size > cap ? file : null, u)) };
      if (format === 'mp3') return { ...base, ...parseMP3(u) };
      if (format === 'wav') return { ...base, ...parseWAV(u) };
      if (['webm', 'mkv', 'ogg'].includes(format)) return { ...base, media: { container: format }, preview: `${format} container (duration from the browser player)`, warnings: [] };
      if (['png', 'jpeg', 'gif', 'webp'].includes(format)) return { ...base, ...parseImage(u, format) };
      if (['docx', 'xlsx', 'pptx', 'zip'].includes(format)) { const r = await parseOOXML(u, format); return { ...base, ...r, kind: KIND[r.format] || 'archive' }; }
      if (format === 'parquet') return { ...base, ...(await parseParquet(size > cap ? file : null, u)) };
      if (format === 'avro') return { ...base, ...parseAvro(u) };
      if (format === 'binary') return { ...base, preview: '(binary: unknown format)', warnings: ['unrecognised binary format'] };
      const d = decodeText(u), s = d.text, w = []; base.encoding = d.encoding; if (d.mojibake) w.push(`${d.mojibake} mojibake sequences (text was double-encoded or mis-decoded)`); if (d.encoding === 'windows-1252') w.push('not valid UTF-8: decoded as Windows-1252');
      if (format === 'csv' || format === 'tsv') { const r = parseCSV(s, format === 'tsv' ? '\t' : null); return { ...base, records: r.records, table: { delim: r.delim === '\t' ? 'tab' : r.delim, header: r.header }, preview: s.slice(0, 1200), warnings: w }; }
      if (['json', 'ndjson', 'x-archive'].includes(format)) { const r = parseJSONish(s, format); if (r.bad) w.push(`${r.bad} line(s) are not valid JSON`); return { ...base, records: r.records, recordsPath: r.path, preview: JSON.stringify(r.records.slice(0, 2), null, 2).slice(0, 1600), warnings: w }; }
      if (format === 'eml') return { ...base, ...parseEML(s), warnings: w };
      if (format === 'vtt' || format === 'srt') return { ...base, ...parseCues(s, format), warnings: w };
      if (format === 'rss') return { ...base, ...parseRSS(s), warnings: w };
      const text = format === 'html' || format === 'xml' ? stripHTML(s) : s; const title = format === 'html' ? ((s.match(/<title>([^<]*)/i) || [])[1] || null) : (s.match(/^#\s+(.+)$/m) || [])[1] || null;
      return { ...base, doc: { info: { title }, text, chars: text.length }, preview: text.slice(0, 1200), warnings: w };
    } catch (e) { return { ...base, preview: '(could not parse)', warnings: ['parse error: ' + e.message] }; }
  }

  // ---------------------------------------------------------------- inference
  const RE = { iso: /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/, date: /^\d{4}-\d{2}-\d{2}$/, rfc: /^[A-Z][a-z]{2}, \d{1,2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}(:\d{2})? ([+-]\d{4}|GMT|UTC|[A-Z]{3})$/, xv1: /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{2}:\d{2}:\d{2} [+-]\d{4} \d{4}$/,
    compact: /^\d+(\.\d+)?\s*[KMB]$/i, num: /^-?\d+(\.\d+)?$/, email: /[\w.+-]+@[\w-]+\.[\w.-]+/, phone: /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/, url: /^https?:\/\//, uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, lang: /^[a-z]{2,3}(-[A-Z]{2})?$/, money: /^[$€£]\s?\d/ };
  function flatten(o, p = '', out = {}, d = 0) { if (o == null || typeof o !== 'object' || d > 4) { out[p] = o; return out; } if (Array.isArray(o)) { out[p] = o.length && typeof o[0] === 'object' ? `[${o.length} objects]` : o; return out; } for (const [k, v] of Object.entries(o)) flatten(v, p ? p + '.' + k : k, out, d + 1); return out; }
  const get = (o, path) => path.split('.').reduce((a, k) => a == null ? a : a[k], o);
  function classify(v) {
    if (v == null || v === '') return ['null'];
    if (typeof v === 'boolean') return ['bool']; if (Array.isArray(v)) return ['array'];
    if (typeof v === 'number') { if (Number.isInteger(v) && v > 9.4e8 && v < 2.2e9) return ['timestamp', 'epoch_s']; if (Number.isInteger(v) && v > 9.4e11 && v < 2.2e12) return ['timestamp', 'epoch_ms']; if (Number.isInteger(v) && v > 9.4e14 && v < 2.2e15) return ['timestamp', 'epoch_us']; return [Number.isInteger(v) ? 'int' : 'float']; }
    const s = String(v).trim(); let m;
    if ((m = s.match(RE.iso))) return ['timestamp', m[8] ? (m[8] === 'Z' ? 'iso_z' : 'iso_offset') : 'iso_naive'];
    if (RE.date.test(s)) return ['date', 'iso_date']; if (RE.rfc.test(s)) return ['timestamp', 'rfc2822']; if (RE.xv1.test(s)) return ['timestamp', 'x_v1'];
    if (/^(true|false)$/i.test(s)) return ['bool', 'string'];
    if (RE.num.test(s)) { if (/^\d{10}$/.test(s) && +s > 9.4e8 && +s < 2.2e9) return ['timestamp', 'epoch_s_str']; if (/^\d{13}$/.test(s)) return ['timestamp', 'epoch_ms_str']; if (s.length > 15) return ['id']; return [s.includes('.') ? 'float' : 'int', 'string']; }
    if (RE.compact.test(s)) return ['int', 'compact'];
    if (/^-?\d{1,3}(\.\d{3})*,\d+$/.test(s) || /^-?\d+,\d{1,2}$/.test(s)) return ['float', 'eu_decimal'];
    if (/^-?[\d,]+(\.\d+)?$/.test(s) && s.includes(',')) return ['int', 'thousands'];
    if (RE.money.test(s)) return ['float', 'money'];
    if (RE.url.test(s)) return ['url']; if (RE.uuid.test(s)) return ['id', 'uuid'];
    if (RE.lang.test(s) && s.length <= 6) return ['lang'];
    return ['string'];
  }
  function infer(records, max = 400) {
    const S = {}, n = Math.min(records.length, max);
    for (let i = 0; i < n; i++) { const f = flatten(records[i]); for (const [k, v] of Object.entries(f)) { const st = S[k] || (S[k] = { path: k, n: 0, nulls: 0, types: {}, fmts: {}, ex: [], vals: new Set(), pii: 0, moj: 0 }); st.n++; const [t, fm] = classify(v); if (t === 'null') { st.nulls++; continue; } st.types[t] = (st.types[t] || 0) + 1; if (fm) st.fmts[fm] = (st.fmts[fm] || 0) + 1; if (st.ex.length < 3 && !st.ex.includes(v)) st.ex.push(v); if (st.vals.size < 500) st.vals.add(typeof v === 'object' ? JSON.stringify(v) : v);
      if (typeof v === 'string') { if (RE.email.test(v) || (RE.phone.test(v) && !/^\d+$/.test(v))) st.pii++; if (/Ã[\u0080-\u00bf]|â€/.test(v)) st.moj++; } } }
    return Object.values(S).map(st => { const top = Object.entries(st.types).sort((a, b) => b[1] - a[1])[0], fm = Object.entries(st.fmts).sort((a, b) => b[1] - a[1])[0], nn = st.n - st.nulls;
      return { path: st.path, type: top ? top[0] : 'null', fmt: fm ? fm[0] : null, mixed: Object.keys(st.types).length > 1, nullRate: (st.nulls + (n - st.n)) / n, unique: nn ? st.vals.size / nn : 0, ex: st.ex, pii: st.pii / Math.max(1, nn), moj: st.moj, present: st.n / n }; }).sort((a, b) => a.path.localeCompare(b.path));
  }

  // ---------------------------------------------------------------- canonical models
  const CANON = {
    social_post: { label: 'Social post', key: 'post_id', fields: { post_id: { t: 'string', req: 1 }, platform: { t: 'string', req: 1 }, author_id: { t: 'string' }, text: { t: 'text' }, created_at: { t: 'timestamp', req: 1 }, lang: { t: 'lang' }, likes: { t: 'int' }, shares: { t: 'int' }, replies: { t: 'int' }, views: { t: 'int' }, url: { t: 'url' } } },
    document: { label: 'Document', key: 'doc_id', fields: { doc_id: { t: 'string', req: 1 }, source: { t: 'string', req: 1 }, title: { t: 'string' }, mime: { t: 'string' }, pages: { t: 'int' }, text: { t: 'text', req: 1 }, author: { t: 'string' }, created_at: { t: 'timestamp' }, ocr: { t: 'bool' } } },
    media_asset: { label: 'Media asset', key: 'asset_id', fields: { asset_id: { t: 'string', req: 1 }, source: { t: 'string', req: 1 }, container: { t: 'string' }, video_codec: { t: 'string' }, audio_codec: { t: 'string' }, duration_s: { t: 'float', req: 1 }, width: { t: 'int' }, height: { t: 'int' }, fps: { t: 'float' }, created_at: { t: 'timestamp' }, transcript: { t: 'bool' } } },
    transcript: { label: 'Transcript cue', key: null, fields: { start_s: { t: 'float', req: 1 }, end_s: { t: 'float', req: 1 }, text: { t: 'text', req: 1 } } },
    ticket: { label: 'Support ticket', key: 'ticket_id', fields: { ticket_id: { t: 'string', req: 1 }, subject: { t: 'string' }, status: { t: 'string' }, requester: { t: 'string' }, created_at: { t: 'timestamp', req: 1 }, updated_at: { t: 'timestamp' } } },
    event: { label: 'Business event', key: 'event_id', fields: { event_id: { t: 'string', req: 1 }, type: { t: 'string', req: 1 }, created_at: { t: 'timestamp', req: 1 }, amount: { t: 'float' }, currency: { t: 'string' }, customer_id: { t: 'string' } } },
    record: { label: 'Generic record', key: 'id', fields: { id: { t: 'string', req: 1 }, name: { t: 'string' }, created_at: { t: 'timestamp' }, updated_at: { t: 'timestamp' }, amount: { t: 'float' } } } };
  const SYN = {
    post_id: ['id', 'id_str', 'post_id', 'name', 'video_id', 'media_id', 'tweet_id', 'guid'], author_id: ['author_id', 'author', 'user.id_str', 'user.id', 'owner.id', 'username', 'snippet.channelId', 'channel_id', 'user_id', 'creator'],
    text: ['text', 'full_text', 'body', 'selftext', 'caption', 'content', 'message', 'snippet.description', 'video_description', 'description', 'title', 'snippet.title'],
    created_at: ['created_at', 'created_utc', 'create_time', 'timestamp', 'snippet.publishedAt', 'published_at', 'publishedAt', 'date', 'time', 'posted_at', 'pubDate', 'created', 'created_date', 'createddate', 'createdDateTime', 'event_time', 'occurred_at', 'event_timestamp', 'ts_ms'],
    lang: ['lang', 'language', 'snippet.defaultLanguage', 'locale'], likes: ['public_metrics.like_count', 'like_count', 'likes', 'ups', 'score', 'favorite_count', 'statistics.likeCount', 'digg_count', 'likes_count', 'reactions'],
    shares: ['public_metrics.retweet_count', 'public_metrics.repost_count', 'retweet_count', 'repost_count', 'share_count', 'shares', 'num_crossposts'], replies: ['public_metrics.reply_count', 'reply_count', 'num_comments', 'comments_count', 'comment_count', 'statistics.commentCount'],
    views: ['public_metrics.impression_count', 'impression_count', 'view_count', 'views', 'play_count', 'statistics.viewCount', 'video_views'], url: ['url', 'permalink', 'link', 'share_url', 'permalink_url', 'expanded_url'],
    doc_id: ['doc_id', 'key', 'id', 'file', 'name', 'message_id', 'etag'], source: ['source', 'bucket', 'site'], title: ['title', 'subject', 'info.Title', 'name'], mime: ['mime', 'content_type', 'mimeType'], pages: ['pages', 'page_count'], author: ['author', 'from', 'info.Author', 'creator'], ocr: ['ocr'],
    asset_id: ['asset_id', 'id', 'key', 'video_id', 'guid'], container: ['container', 'format'], video_codec: ['video_codec', 'vcodec', 'codec'], audio_codec: ['audio_codec', 'acodec'], duration_s: ['duration_s', 'duration', 'length_seconds', 'itunes:duration'], width: ['width'], height: ['height'], fps: ['fps', 'frame_rate'], transcript: ['transcript', 'has_transcript'],
    start_s: ['start', 'start_s'], end_s: ['end', 'end_s'], ticket_id: ['id', 'ticket_id'], subject: ['subject', 'title'], status: ['status', 'state'], requester: ['requester_id', 'requester', 'submitter_id', 'email'], updated_at: ['updated_at', 'modified', 'lastmodifieddate', 'updated'],
    event_id: ['id', 'event_id', 'event.id'], type: ['type', 'event_name', 'event', 'op'], amount: ['amount', 'data.object.amount', 'total', 'value', 'event_value_in_usd', 'order_total', 'price'], currency: ['currency', 'data.object.currency'], customer_id: ['customer', 'customer_id', 'data.object.customer', 'user_pseudo_id', 'account_id'],
    id: ['id', 'Id', 'order_id', 'record_id', 'key', 'after.id', 'customer_id'], name: ['name', 'Name', 'title', 'after.name', 'customer_name', 'product']
  };
  const TRANSFORMS = { none: 'as is', 'ts:iso': 'ISO-8601 (offset or Z)', 'ts:iso_naive_utc': 'ISO without offset, assume UTC', 'ts:epoch_s': 'epoch seconds', 'ts:epoch_ms': 'epoch milliseconds', 'ts:epoch_us': 'epoch microseconds', 'ts:rfc2822': 'RFC 2822', 'ts:x_v1': 'X API v1.1 date', 'ts:date': 'date only', 'num:int': 'integer', 'num:float': 'decimal', 'num:compact': 'compact number (1.2K, 3.4M)', 'num:thousands': 'number with thousands separators', 'num:money': 'money string', 'num:minor': 'minor units → major (cents → dollars)', 'num:eu': 'European decimal (1.240,50)', 'bool': 'boolean', 'str': 'text', 'lang:bcp47': 'language code (BCP 47)', 'dur:hms': 'duration hh:mm:ss → seconds', 'const': 'constant' };
  const tsFor = fm => ({ iso_z: 'ts:iso', iso_offset: 'ts:iso', iso_naive: 'ts:iso_naive_utc', epoch_s: 'ts:epoch_s', epoch_s_str: 'ts:epoch_s', epoch_ms: 'ts:epoch_ms', epoch_ms_str: 'ts:epoch_ms', epoch_us: 'ts:epoch_us', rfc2822: 'ts:rfc2822', x_v1: 'ts:x_v1', iso_date: 'ts:date' })[fm] || 'ts:iso';
  function transformFor(ct, st) { if (ct === 'timestamp') return st.type === 'timestamp' || st.type === 'date' ? tsFor(st.fmt) : 'ts:iso';
    if (ct === 'float' && /^\d+:\d{2}(:\d{2})?$/.test(String(st.ex[0]))) return 'dur:hms';
    if (ct === 'int' || ct === 'float') return st.fmt === 'compact' ? 'num:compact' : st.fmt === 'eu_decimal' ? 'num:eu' : st.fmt === 'thousands' ? 'num:thousands' : st.fmt === 'money' ? 'num:money' : ct === 'int' ? 'num:int' : 'num:float';
    if (ct === 'bool') return 'bool'; if (ct === 'lang') return 'lang:bcp47'; if (ct === 'float' && /:/.test(String(st.ex[0]))) return 'dur:hms'; return 'str'; }
  function propose(stats, hint = {}) {
    const by = Object.fromEntries(stats.map(s => [s.path, s])), lower = Object.fromEntries(stats.map(s => [s.path.toLowerCase(), s]));
    const scoreModel = m => Object.keys(CANON[m].fields).reduce((a, f) => a + ((SYN[f] || []).some(p => by[p] || lower[p.toLowerCase()]) ? (CANON[m].fields[f].req ? 2 : 1) : 0), 0);
    let model = hint.model; if (!model) { const kinds = { document: 'document', media: 'media_asset', transcript: 'transcript' }; const best = Object.keys(CANON).filter(m => !['document', 'media_asset', 'transcript'].includes(m)).map(m => [m, scoreModel(m)]).sort((a, b) => b[1] - a[1])[0]; model = kinds[hint.kind] || (best[1] >= 4 ? best[0] : 'record'); }
    const used = new Set(), map = {};
    for (const [f, def] of Object.entries(CANON[model].fields)) {
      if (f === 'platform' && hint.platform) { map[f] = { from: null, tf: 'const', value: hint.platform, conf: 1 }; continue; } if (f === 'source' && hint.source) { map[f] = { from: null, tf: 'const', value: hint.source, conf: 1 }; continue; }
      const cand = (SYN[f] || []).map(p => by[p] || lower[p.toLowerCase()]).filter(s => s && !used.has(s.path) && s.present > .2);
      const fit = cand.find(s => def.t === 'timestamp' ? s.type === 'timestamp' || s.type === 'date' : def.t === 'int' || def.t === 'float' ? ['int', 'float'].includes(s.type) : true) || cand[0];
      const fit2 = fit || stats.find(s => !used.has(s.path) && s.present > .2 && (s.path.toLowerCase().endsWith('_' + f) || s.path.toLowerCase().startsWith(f + '_') || (f === 'id' && /(^|_)id$/i.test(s.path) && s.unique > .9) || (f === 'name' && /_name$/i.test(s.path)) || (f === 'created_at' && /(_at|_date|_time|^updated)$/i.test(s.path) && (s.type === 'timestamp' || s.type === 'date'))) && (def.t !== 'timestamp' || s.type === 'timestamp' || s.type === 'date'));
      if (!fit && fit2) { used.add(fit2.path); map[f] = { from: fit2.path, tf: transformFor(def.t, fit2), conf: .7 }; continue; }
      if (fit) { used.add(fit.path); const exact = (SYN[f] || [])[0] === fit.path; map[f] = { from: fit.path, tf: transformFor(def.t, fit), conf: +(exact ? .98 : fit.mixed ? .6 : .85).toFixed(2) }; }
    }
    if (model === 'event' && !map.event_id && by.user_pseudo_id && by.event_timestamp) { map.event_id = { from: 'user_pseudo_id + event_timestamp', tf: 'str', conf: .7, note: 'no natural id: composite of user and event time' }; }
    if (map.amount && map.amount.from && /amount$/.test(map.amount.from) && stats.some(s => s.path === map.amount.from.replace(/amount$/, 'currency')) && (by[map.amount.from] || {}).type === 'int') map.amount = { ...map.amount, tf: 'num:minor', conf: .75, note: 'integer amount next to a currency: minor units (Stripe style)' };
    const unmapped = stats.filter(s => !used.has(s.path) && s.present > .5 && !/\[\d+ objects\]/.test(String(s.ex[0]))).map(s => s.path);
    const pii = stats.filter(s => s.pii > .02).map(s => s.path), key = CANON[model].key && map[CANON[model].key] ? map[CANON[model].key].from : null;
    const miss = Object.entries(CANON[model].fields).filter(([f, d]) => d.req && !map[f]).map(([f]) => f);
    return { model, map, unmapped, pii, key, missingRequired: miss, conf: +(Object.values(map).reduce((a, m) => a + m.conf, 0) / Math.max(1, Object.keys(CANON[model].fields).length)).toFixed(2) };
  }

  // ---------------------------------------------------------------- applying a mapping (real parsing)
  const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  function parseTs(v, tf) {
    if (v == null || v === '') return null; let d;
    switch (tf) {
      case 'ts:epoch_s': d = new Date(+v * 1000); break; case 'ts:epoch_ms': d = new Date(+v); break; case 'ts:epoch_us': d = new Date(+v / 1000); break;
      case 'ts:iso': { const m = String(v).match(RE.iso); if (!m) throw 'bad_timestamp'; if (!m[8]) throw 'no_timezone'; d = new Date(String(v).replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2')); break; }
      case 'ts:iso_naive_utc': { const m = String(v).match(RE.iso); if (!m) throw 'bad_timestamp'; d = new Date(String(v).replace(' ', 'T').replace(/(Z|[+-]\d{2}:?\d{2})$/, '') + 'Z'); break; }
      case 'ts:rfc2822': d = new Date(String(v)); break;
      case 'ts:x_v1': { const m = String(v).match(/^\w{3} (\w{3}) (\d{2}) (\d{2}):(\d{2}):(\d{2}) ([+-]\d{4}) (\d{4})$/); if (!m) throw 'bad_timestamp'; d = new Date(`${m[7]}-${String(MON[m[1]] + 1).padStart(2, '0')}-${m[2]}T${m[3]}:${m[4]}:${m[5]}${m[6].slice(0, 3)}:${m[6].slice(3)}`); break; }
      case 'ts:date': d = new Date(String(v) + 'T00:00:00Z'); break; default: throw 'bad_transform'; }
    if (isNaN(d)) throw 'bad_timestamp'; const y = d.getUTCFullYear(); if (y < 2000 || y > 2035) throw 'timestamp_out_of_range'; return d.toISOString();
  }
  function parseNum(v, tf) { if (v == null || v === '') return null; if (typeof v === 'number' && tf !== 'num:minor') return tf === 'num:int' && !Number.isInteger(v) ? Math.round(v) : v; const s = String(v).trim();
    if (tf === 'num:compact') { const m = s.match(/^(\d+(?:\.\d+)?)\s*([KMB])?$/i); if (!m) throw 'bad_number'; return Math.round(+m[1] * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1)); }
    if (tf === 'num:thousands') { const x = +s.replace(/,/g, ''); if (isNaN(x)) throw 'bad_number'; return x; } if (tf === 'num:money') { const x = +s.replace(/[$€£,\s]/g, ''); if (isNaN(x)) throw 'bad_number'; return x; }
    if (tf === 'num:eu') { const x = +s.replace(/\./g, '').replace(',', '.'); if (isNaN(x)) throw 'bad_number'; return x; }
    if (tf === 'num:minor') { const x = +s; if (isNaN(x)) throw 'bad_number'; return x / 100; }
    if (!RE.num.test(s)) throw 'bad_number'; const x = +s; return tf === 'num:int' ? Math.round(x) : x; }
  function apply(rec, mapping, cfg = {}) {
    const row = {}, errs = [], model = CANON[mapping.model]; if (!model) return { row, errs: [{ f: '*', code: 'no_model' }] };
    for (const [f, def] of Object.entries(model.fields)) { const m = mapping.map[f]; if (!m) { if (def.req) errs.push({ f, code: 'unmapped_required' }); row[f] = null; continue; }
      let v = m.tf === 'const' ? m.value : m.from && m.from.includes('+') ? m.from.split('+').map(p => get(rec, p.trim())).filter(Boolean).join(' ') : get(rec, m.from);
      try {
        if (m.tf.startsWith('ts:')) v = parseTs(v, m.tf); else if (m.tf.startsWith('num:')) v = parseNum(v, m.tf);
        else if (m.tf === 'bool') v = v == null ? null : v === true || /^(true|1|yes)$/i.test(String(v));
        else if (m.tf === 'dur:hms') { if (v != null) { const p = String(v).split(':').map(Number); v = p.reduce((a, x) => a * 60 + x, 0); if (isNaN(v)) throw 'bad_duration'; } }
        else if (m.tf === 'lang:bcp47') { if (v != null && !RE.lang.test(String(v))) throw 'bad_lang'; }
        else if (v != null && typeof v === 'object') v = JSON.stringify(v);
        if (typeof v === 'string' && /Ã[\u0080-\u00bf]|â€[\u0080-\u00bf™œ]/.test(v)) errs.push({ f, code: 'mojibake' });
        if (typeof v === 'string' && v.includes('\ufffd')) errs.push({ f, code: 'bad_encoding' });
        if (typeof v === 'string' && cfg.pii === 'redact') v = v.replace(new RegExp(RE.email.source, 'g'), '[email]').replace(new RegExp(RE.phone.source, 'g'), '[phone]');
      } catch (e) { errs.push({ f, code: typeof e === 'string' ? e : 'parse_error' }); v = null; }
      if (v == null && def.req) { if (!errs.some(x => x.f === f)) errs.push({ f, code: m.from && get(rec, m.from) === undefined ? 'missing_field' : 'null_required' }); }
      if (def.t === 'text' && def.req && v === '') errs.push({ f, code: 'empty_text' });
      row[f] = v; }
    if (cfg.pii !== 'redact') for (const [f, v] of Object.entries(row)) if (typeof v === 'string' && model.fields[f].t === 'text' && (RE.email.test(v) || RE.phone.test(v))) { row.__pii = (row.__pii || 0) + 1; }
    return { row, errs };
  }
  window.DF = { parseFile, sniff, infer, propose, apply, CANON, TRANSFORMS, SYN, get, flatten, fmtBytes, classify, parseTs, decodeText };
})();
