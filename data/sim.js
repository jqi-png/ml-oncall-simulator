/* Area XVI · DATA deck world: heterogeneous ingestion into one lake.
 *
 * Fifteen sources shaped like the real ones (X API v2 filtered stream, Reddit listings, Instagram Graph, YouTube
 * Data API v3 with its daily quota, TikTok Research API, S3 PDF contracts with OCR fallback, SharePoint via
 * Microsoft Graph, S3 video uploads through a transcode + transcription stage, podcast RSS, Zendesk incremental
 * export, Stripe webhooks, Salesforce Bulk API CSV, Debezium CDC in Avro, a partner SFTP CSV, GA4's BigQuery
 * export). Each tick every source emits real sample payloads; they go through the source's configuration
 * (encoding, OCR, decoders, dedupe, PII redaction) and its mapping to a canonical model using data/formats.js,
 * so conformance, drift and errors are measured on the records, not assumed. Bronze → silver → gold tables
 * track rows, files, freshness, duplicates, PII and quarantine; quality checks raise findings.
 * Your own data joins through the mount (see data/mount.js) as additional sources.
 *
 * window.DataSim = { M, start, setSpeed, act, on, onTick, SC, now, hint, autoConfig, addMount, sample, emit, log }
 */
(() => {
  const DF = () => window.DF, rnd = Math.random, pick = a => a[Math.floor(rnd() * a.length)], ri = (a, b) => a + Math.floor(rnd() * (b - a + 1)), num = v => Math.round(v).toLocaleString('en-US');
  const BR = ['Northwind Bank', 'Helios Pay', 'Kestrel Retail', 'Orbital Air', 'Quanta Games', 'Marlow Health'];
  const SAY = ['app is down again, cannot log in', 'love the new checkout flow', 'my card got declined twice', 'support was fast today', 'is anyone else seeing errors?', 'that refund took 9 days', 'great rewards this month', 'booking failed at the airport kiosk'];
  const PII = ['email me at jo.rivera@example.com', 'call me 415-555-0137', 'my number is (212) 555-0199', 'reach ops at help.desk@example.org'];
  const LANG = ['en', 'en', 'en', 'es', 'de', 'fr', 'pt-BR'];
  const t0 = 1798448400; // 2026-12-27 09:00 UTC
  const iso = s => new Date(s * 1000).toISOString();
  const moj = s => { const b = new TextEncoder().encode(s); let o = ''; const T = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'; b.forEach(x => o += x >= 128 && x < 160 ? T[x - 128] : String.fromCharCode(x)); return o; };
  const VEND = [['Café Müller GmbH', 'München'], ['Société Générale Dépôt', 'Paris'], ['Øresund Logistik', 'Malmö'], ['Crème & Co', 'Lyon'], ['Señor Pago SL', 'Bilbao'], ['Zürich Treuhand AG', 'Zürich']];
  const eu = v => v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const compact = v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : String(v);

  // payload generators: what each platform actually sends, mutated by the incident truth flags (T)
  const GEN = {
    'x-stream': (T, i, ts) => { const txt = `${pick(BR)} ${pick(SAY)}${rnd() < .12 ? ' ' + pick(PII) : ''}`; const pm = T.repost ? { repost_count: ri(0, 40), reply_count: ri(0, 12), like_count: ri(0, 300), quote_count: ri(0, 6), bookmark_count: ri(0, 9), impression_count: ri(100, 20000) } : { retweet_count: ri(0, 40), reply_count: ri(0, 12), like_count: ri(0, 300), quote_count: ri(0, 6), impression_count: ri(100, 20000) };
      return { id: '1872' + ts + String(i).padStart(6, '0'), text: txt, author_id: String(ri(1e4, 9e4)), created_at: iso(ts) .replace(/\.\d+Z/, '.000Z'), lang: pick(LANG), public_metrics: pm, edit_history_tweet_ids: ['1872' + ts + String(i).padStart(6, '0')] }; },
    reddit: (T, i, ts) => ({ id: '1hz' + i.toString(36), name: 't3_1hz' + i.toString(36), subreddit: pick(['fintech', 'banking', 'personalfinance']), author: 'user_' + ri(1, 9999), title: `${pick(BR)}: ${pick(SAY)}`, selftext: rnd() < .4 ? (rnd() < .2 ? pick(PII) : pick(SAY)) : '', created_utc: ts, ups: ri(0, 900), num_comments: ri(0, 140), permalink: `/r/fintech/comments/1hz${i}/` }),
    instagram: (T, i, ts) => ({ id: '179' + ts + i, caption: `${pick(SAY)} @${pick(BR).split(' ')[0].toLowerCase()}`, media_type: pick(['IMAGE', 'VIDEO', 'CAROUSEL_ALBUM']), timestamp: T.naive ? iso(ts).replace(/\.\d+Z$/, '') : iso(ts).replace(/\.\d+Z$/, '+0000'), like_count: ri(0, 4000), comments_count: ri(0, 200), permalink: `https://www.instagram.com/p/C${ts % 99999}${i}/`, username: 'ig_' + ri(1, 9999) }),
    youtube: (T, i, ts) => { const v = ri(1000, 2e6), l = ri(10, 40000), c = ri(0, 900); return { id: 'v' + (ts % 99999).toString(36) + i, snippet: { publishedAt: iso(ts).replace(/\.\d+Z/, 'Z'), channelId: 'UC' + ri(1e5, 9e5), title: `${pick(BR)} review`, description: pick(SAY), defaultLanguage: pick(LANG) }, statistics: T.compact ? { viewCount: compact(v), likeCount: compact(l), commentCount: String(c) } : { viewCount: String(v), likeCount: String(l), commentCount: String(c) } }; },
    tiktok: (T, i, ts) => ({ id: '73' + ts + i, video_description: `${pick(SAY)} #${pick(BR).split(' ')[0].toLowerCase()}`, create_time: T.ms ? ts * 1000 + ri(0, 999) : ts, username: 'tt_' + ri(1, 9999), region_code: pick(['US', 'GB', 'DE', 'BR']), like_count: ri(0, 9e4), share_count: ri(0, 900), comment_count: ri(0, 2000), view_count: ri(1e3, 2e6) }),
    'contracts-pdf': (T, i, ts) => { const sc = rnd() < (T.scanned || 0); return { key: `contracts/2026/12/${pick(['MSA', 'NDA', 'DPA', 'SOW'])}-${ts % 9999}-${i}.pdf`, bucket: 'acme-legal-contracts', mime: 'application/pdf', pages: ri(2, 40), title: sc ? null : `${pick(['Master Services Agreement', 'Mutual NDA', 'Data Processing Addendum', 'Statement of Work'])} — ${pick(BR)}`, author: sc ? 'Scanner FX-3000' : 'Legal Ops', created: iso(ts - ri(0, 86400)).replace(/\.\d+Z/, 'Z'), scanned: sc, text: sc ? '' : `This agreement between ${pick(BR)} and Area XVI Inc. ... (${ri(4, 60)}k chars)`, producer: sc ? 'FX-3000 scan driver' : 'Microsoft Word' }; },
    sharepoint: (T, i, ts) => ({ id: '01ABCD' + ts + i, name: `${pick(['Board minutes', 'Risk policy', 'Vendor review', 'Q4 forecast'])} ${i}.${pick(['docx', 'pdf', 'xlsx'])}`, file: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, createdDateTime: iso(ts - 3600).replace(/\.\d+Z/, 'Z'), lastModifiedDateTime: iso(ts).replace(/\.\d+Z/, 'Z'), createdBy: { user: { displayName: pick(['A. Chen', 'R. Okafor', 'M. Rossi']) } }, size: ri(2e4, 9e6), text: 'Extracted via Graph /content and the DOCX parser ...' }),
    'media-uploads': (T, i, ts) => { const h = rnd() < (T.hevc || 0); return { key: `uploads/${ts % 9999}-${i}.${h ? 'mov' : 'mp4'}`, container: h ? 'qt' : 'isom', video_codec: h ? 'hevc' : 'h264', audio_codec: 'aac', duration: +(ri(8, 600) + rnd()).toFixed(2), width: h ? 3840 : 1920, height: h ? 2160 : 1080, fps: h ? 59.94 : 30, vfr: h && rnd() < .8, created: iso(ts).replace(/\.\d+Z/, 'Z') }; },
    podcasts: (T, i, ts) => ({ guid: 'ep-' + ts + i, title: `Risk Radio ${i}: ${pick(['card testing', 'synthetic IDs', 'chargebacks'])}`, pubDate: new Date((ts - 86400) * 1000).toUTCString().replace('GMT', '+0000'), enclosure_url: `https://cdn.example/rr/${i}.mp3`, enclosure_type: 'audio/mpeg', duration: `00:${ri(20, 59)}:${String(ri(0, 59)).padStart(2, '0')}`, audio_codec: 'mp3', container: 'mp3' }),
    zendesk: (T, i, ts) => ({ id: 4500000 + i, subject: pick(['Card declined at POS', 'Webhook signature errors', 'Cannot export statement', 'Duplicate charge']), status: pick(['new', 'open', 'pending', 'solved']), requester_id: ri(900, 99999), created_at: iso(ts - ri(0, 3600)).replace(/\.\d+Z/, 'Z'), updated_at: iso(ts).replace(/\.\d+Z/, 'Z'), via: { channel: pick(['email', 'web', 'api']) } }),
    stripe: (T, i, ts) => ({ id: `evt_${(ts * 100 + i).toString(36)}`, object: 'event', type: pick(['charge.succeeded', 'charge.succeeded', 'charge.refunded', 'invoice.paid']), created: ts, data: { object: { id: `ch_${(ts + i).toString(36)}`, amount: ri(500, 90000), currency: 'usd', customer: 'cus_' + ri(1000, 1200) } } }),
    salesforce: (T, i, ts) => ({ Id: '006Q' + i.toString(36).toUpperCase().padStart(6, '0'), Name: `${pick(BR)} renewal`, Amount: String(ri(10, 900) * 100), StageName: pick(['Prospecting', 'Negotiation', 'Closed Won']), CreatedDate: iso(ts - 86400).replace(/\.\d+Z/, '.000+0000'), LastModifiedDate: iso(ts).replace(/\.\d+Z/, '.000+0000') }),
    'pg-cdc': (T, i, ts) => ({ op: pick(['c', 'u', 'u', 'd']), ts_ms: ts * 1000 + i, source: { db: 'core', table: 'customers', lsn: 2.4e10 + ts + i }, after: { id: ri(1, 400000), name: `${pick(['Jo', 'Sam', 'Ana', 'Lee'])} ${pick(['Rivera', 'Okafor', 'Chen'])}`, updated_at: ts * 1000 + i } }),
    'vendor-sftp': (T, i, ts) => { const [n, c] = pick(VEND), w = s => T.decode === 'moj' ? moj(s) : T.decode === 'repl' ? s.replace(/[^\x00-\x7f]/g, '\ufffd') : s; return { payout_id: 'PO-' + i, vendor_id: 'V' + ri(100, 999), vendor_name: w(n), city: w(c), amount_eur: eu(ri(100, 90000) / 10), updated: iso(ts).replace('T', ' ').replace(/\.\d+Z/, '') }; },
    ga4: (T, i, ts) => ({ event_name: pick(['page_view', 'session_start', 'purchase', 'add_to_cart']), event_timestamp: ts * 1e6 + i, user_pseudo_id: `${ri(1e8, 9e8)}.${ts}`, event_value_in_usd: rnd() < .2 ? +(rnd() * 200).toFixed(2) : null, geo: { country: pick(['United States', 'Germany', 'Brazil']) }, event_params: [{ key: 'page_location', value: { string_value: 'https://shop.example/' } }] })
  };
  const SRC = [
    ['x-stream', 'X API v2 · filtered stream', 'x', 'Social', 'stream', 'NDJSON over HTTP/2', 'social_post', 2400, 'OAuth 2.0 app bearer token', 2],
    ['reddit', 'Reddit Data API · /r/{fintech,banking}/new', 'reddit', 'Social', 'poll 2 min', 'JSON listing', 'social_post', 180, 'OAuth2 script app', 6],
    ['instagram', 'Instagram Graph API · mentions and tags', 'instagram', 'Social', 'poll 5 min', 'JSON (paged)', 'social_post', 300, 'Facebook system-user token', 10],
    ['youtube', 'YouTube Data API v3 · videos and comments', 'youtube', 'Social', 'poll 15 min', 'JSON', 'social_post', 60, 'API key · 10,000 units/day', 30],
    ['tiktok', 'TikTok Research API · video query', 'tiktok', 'Social', 'poll 10 min', 'JSON', 'social_post', 120, 'client credentials', 20],
    ['contracts-pdf', 'S3 · s3://acme-legal-contracts (PDF)', 'contracts', 'Documents', 'S3 event → SQS', 'PDF → text (Textract OCR fallback)', 'document', 6, 'IAM role', 15],
    ['sharepoint', 'Microsoft Graph · SharePoint Legal drive', 'sharepoint', 'Documents', 'delta query 15 min', 'DOCX / PDF / XLSX', 'document', 3, 'Entra ID app (Sites.Selected)', 30],
    ['media-uploads', 'S3 · s3://acme-media-uploads → MediaConvert + Whisper', 'media', 'Media', 'S3 event → Step Functions', 'MP4 / MOV → H.264 + transcript', 'media_asset', 4, 'IAM role', 20],
    ['podcasts', 'RSS · partner podcast feeds', 'podcasts', 'Media', 'poll 60 min', 'RSS 2.0 + MP3', 'media_asset', 1, 'public', 120],
    ['zendesk', 'Zendesk · incremental ticket export', 'zendesk', 'Support', 'cursor 1 min', 'JSON', 'ticket', 40, 'OAuth token', 5],
    ['stripe', 'Stripe · webhooks (at-least-once)', 'stripe', 'Business', 'push', 'JSON (signed)', 'event', 900, 'webhook secret', 2],
    ['salesforce', 'Salesforce · Bulk API 2.0 query', 'salesforce', 'Business', 'every 15 min', 'CSV', 'record', 50, 'JWT bearer (connected app)', 30],
    ['pg-cdc', 'Postgres → Debezium → Kafka', 'core-db', 'Business', 'CDC stream', 'Avro + schema registry', 'record', 1200, 'mTLS', 2],
    ['vendor-sftp', 'Partner SFTP · vendor payouts', 'vendor', 'Business', 'daily 06:00 + hourly deltas', 'CSV (; delimited)', 'record', 20, 'SSH key', 90],
    ['ga4', 'GA4 · BigQuery export', 'ga4', 'Web', 'daily + intraday tables', 'Parquet (nested)', 'event', 3000, 'service account', 60]];
  const GOLD = [['gold.brand_mentions_daily', 'social_post', 'Mentions per brand per day, all platforms'], ['gold.engagement_by_platform', 'social_post', 'Likes, shares, replies, views per platform per hour'], ['gold.doc_search_index', 'document', 'Full-text index of contracts and drive documents'], ['gold.media_catalog', 'media_asset', 'Every asset with codec, duration and transcript'], ['gold.customer_360', 'event', 'Tickets, payments, CRM and CDC joined per customer']];

  let M, listeners = [], hooks = [], timer = null;
  const now = () => { const t = M.t, h = 9 + Math.floor(t / 60), m = t % 60; return `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
  const log = (src, lvl, msg) => { M.log.push({ t: now(), src, lvl, msg }); if (M.log.length > 300) M.log.shift(); };
  const push = (a, v, n = 120) => { a.push(v); if (a.length > n) a.shift(); };
  const S = id => M.sources.find(s => s.id === id), T = id => M.tables.find(t => t.id === id);
  const CFG0 = m => ({ encoding: 'utf-8', ocr: false, decoders: ['h264', 'aac', 'mp3', 'vp9', 'av1'], cfr: false, dedupe: m === 'event', pii: 'redact', batch: '5min', poll: null, backfill: false, cursor: 'incremental' });

  function sample(s, n = 24) { if (s.mount) return s.pool.slice(0, 60); if (s.id === 'vendor-sftp') { const f = s.truth.fileEnc || 'windows-1252'; s.truth.decode = f === s.cfg.encoding ? 'ok' : f === 'utf-8' ? 'moj' : 'repl'; } const ts = t0 + M.t * 60; const out = []; for (let i = 0; i < n; i++) out.push(GEN[s.id](s.truth, ++M.seq, ts - ri(0, 50))); if (s.truth.dup) for (let i = 0; i < n * s.truth.dup; i++) out.push(JSON.parse(JSON.stringify(out[i % n]))); return out; }
  // preprocessing stages before mapping: OCR, transcode, dedupe
  function pre(s, recs) { const errs = recs.map(() => []), cfg = s.cfg; let dups = 0;
    recs.forEach((r, i) => {
      if (s.model === 'document' && r.scanned) { if (cfg.ocr) { r.text = `[OCR ${r.pages || 1}p] ${r.title || 'Scanned document'} ...`; r.ocr = true; } else r.text = ''; }
      if (s.model === 'media_asset' && r.video_codec !== undefined) { if (r.video_codec && !cfg.decoders.includes(r.video_codec)) errs[i].push({ f: 'video_codec', code: 'unsupported_codec' }); else if (r.vfr && !cfg.cfr) errs[i].push({ f: 'transcript', code: 'vfr_unaligned' }); else r.transcript = true; } });
    let keep = recs.map((_, i) => i);
    const key = s.map && s.map.key; if (key) { const seen = new Map(); recs.forEach((r, i) => { const k = DF().get(r, key); if (seen.has(k)) { dups++; if (cfg.dedupe) keep[i] = -1; } else seen.set(k, i); }); }
    keep = keep.filter(i => i >= 0); return { recs: keep.map(i => recs[i]), errs: keep.map(i => errs[i]), dups, raw: recs.length }; }
  function run(s) {
    const raw = sample(s), p = pre(s, raw.map(r => JSON.parse(JSON.stringify(r)))), out = p.recs.map((r, i) => { const a = DF().apply(r, s.map, s.cfg); return { rec: r, row: a.row, errs: [...p.errs[i], ...a.errs] }; });
    const bad = out.filter(o => o.errs.length), codes = {}; bad.forEach(o => o.errs.forEach(e => codes[e.code] = (codes[e.code] || 0) + 1));
    const stats = DF().infer(raw), present = Object.fromEntries(stats.map(x => [x.path, x.present])), mapped = Object.values(s.map.map).filter(m => m.from).flatMap(m => m.from.split('+').map(x => x.trim()));
    const missing = mapped.filter(pth => (present[pth] || 0) < .5), fresh = stats.filter(x => x.present > .5 && !s.known.has(x.path) && !/\[\d+ objects\]/.test(String(x.ex[0]))).map(x => x.path);
    s.last = { raw: raw.slice(0, 6), out: out.slice(0, 12), stats, n: out.length, bad: bad.length, codes, dups: p.dups, dupRate: p.dups / p.raw, missing, fresh, pii: out.filter(o => o.row.__pii).length, moj: out.filter(o => o.errs.some(e => e.code === 'mojibake')).length };
    s.conf = out.length ? 1 - bad.length / out.length : 1;
  }
  function fresh() {
    M = { seq: 1000, t: 0, speed: 1, running: false, scen: null, acts: [], resolved: null, hintN: 0, log: [], started: 0, quota: { used: 7050, limit: 10000 }, mounted: [], findings: [], hist: { rows: [], conf: [] },
      sources: SRC.map(([id, name, platform, group, mode, fmt, model, rate, auth, sla]) => ({ id, name, platform, group, mode, fmt, model, rate, auth, sla, truth: {}, cfg: CFG0(model), paused: false, lastOk: 0, rows: 0, quarantine: 0, conf: 1, h: { conf: [], rate: [] }, last: null, known: new Set() })),
      tables: [] };
    M.sources.find(s => s.id === 'vendor-sftp').cfg.encoding = 'windows-1252';
    for (const s of M.sources) { autoConfig(s, true); s.known = new Set(s.last ? s.last.stats.map(x => x.path) : []); s.cfg.poll = s.id === 'youtube' ? 15 : null; }
    const models = [...new Set(M.sources.map(s => s.model))];
    M.tables = [...M.sources.map(s => ({ id: 'bronze.' + s.id.replace(/-/g, '_'), zone: 'bronze', src: [s.id], rows: s.rate * 60 * 24 * 30, files: Math.round(s.rate * 60 * 24 * 30 / 2e5) + 200, small: 0, gb: s.rate * 60 * 24 * 30 * (s.model === 'media_asset' ? 4e7 : s.model === 'document' ? 4e5 : 900) / 1e9, fresh: 0, dupes: 0, pii: 0 })),
      ...models.map(m => ({ id: 'silver.' + m, zone: 'silver', model: m, src: M.sources.filter(s => s.model === m).map(s => s.id), rows: 0, files: 800, small: .05, gb: 0, fresh: 0, dupes: 0, pii: 0, moj: 0 })),
      ...GOLD.map(([id, m, desc]) => ({ id, zone: 'gold', model: m, desc, src: M.sources.filter(s => s.model === m || (id === 'gold.customer_360' && ['ticket', 'record'].includes(s.model))).map(s => s.id), rows: 0, files: 120, small: .02, gb: 0, fresh: 0, dupes: 0, pii: 0, gaps: 0, built: 0 }))];
    M.tables.filter(t => t.zone !== 'bronze').forEach(t => { t.rows = t.src.reduce((a, id) => a + S(id).rate * 60 * 24 * 90, 0) * (t.zone === 'gold' ? .02 : 1); t.gb = t.rows * 500 / 1e9; });
  }
  // auto-config: infer from the latest payloads, propose a mapping and format settings, apply
  function autoConfig(s, quiet) {
    if (s.id === 'youtube' && M.quota.used >= M.quota.limit && !quiet) return null;
    const raw = sample(s), { st, p } = proposeFor(s, raw), before = s.map, ch = [];
    if (before) for (const [f, m] of Object.entries(p.map)) { const b = before.map[f]; if (!b || b.from !== m.from || b.tf !== m.tf) ch.push(`${f}: ${b ? `${b.from || b.value}·${b.tf}` : 'unmapped'} → ${m.from || m.value}·${m.tf}`); }
    const repl = raw.some(r => Object.values(DF().flatten(r)).some(v => typeof v === 'string' && v.includes('\ufffd'))), enc = st.some(x => x.moj > 0) ? 'utf-8' : repl ? 'windows-1252' : s.cfg.encoding; if (enc !== s.cfg.encoding) ch.push(`encoding: ${s.cfg.encoding} → ${enc}`);
    s.map = { ...p, map: p.map }; s.cfg.encoding = enc;
    s.known = new Set(st.map(x => x.path)); run(s);
    if (!quiet) log('autoconfig', 'info', `${s.id}: ${ch.length ? ch.join('; ') : 'no changes'} (model ${p.model}, confidence ${p.conf})`);
    return { changes: ch, proposal: p };
  }
  // the proposal for a source: profile its payloads, match a model; posts with a title and a body keep both as text
  function proposeFor(s, raw = sample(s)) { const st = DF().infer(raw), p = DF().propose(st, { model: s.model, platform: s.platform, source: s.id, kind: s.model === 'document' ? 'document' : s.model === 'media_asset' ? 'media' : null });
    const tx = p.map.text, ti = tx && (tx.from === 'selftext' ? 'title' : tx.from && tx.from.replace(/description$/, 'title'));
    if (s.model === 'social_post' && tx && /^(selftext|snippet\.description|description)$/.test(tx.from) && st.some(x => x.path === ti)) p.map.text = { ...tx, from: ti + ' + ' + tx.from, conf: .9 };
    return { st, p }; }
  // vendor encoding: the generator mojibakes when the file is UTF-8 but we decode as Windows-1252
  const encWrong = s => s.id === 'vendor-sftp' && (s.truth.fileEnc || 'windows-1252') !== s.cfg.encoding;

  function tick() {
    M.t++;
    // YouTube quota: search.list costs 100 units, playlistItems 1; a backfill burns ~9 units/min
    const yt = S('youtube'), perMin = (yt.cfg.cursor === 'full' ? 100 : 3) / (yt.cfg.poll || 15) * (yt.paused ? 0 : 1) + (yt.cfg.backfill ? 14 : 0);
    M.quota.used = Math.min(M.quota.limit, M.quota.used + perMin); M.quota.rate = perMin; M.quota.proj = M.quota.used + perMin * (24 * 60 - (9 * 60 + M.t) % 1440); yt.blocked = M.quota.used >= M.quota.limit;
    if (yt.blocked && M.t % 10 === 0) log('youtube', 'err', '403 quotaExceeded: The request cannot be completed because you have exceeded your quota.');
    for (const s of M.sources) {
      if (s.paused || (s.id === 'youtube' && yt.blocked)) { push(s.h.conf, s.conf); push(s.h.rate, 0); continue; }
      if (!s.mount || M.t % 2 === 0) run(s);
      const r = s.mount ? 0 : s.rate * (1 + (rnd() - .5) * .1) * (s.truth.vol ?? 1), ok = r * s.conf; s.rows += ok; s.quarantine += r - ok; s.lastOk = s.conf > 0 ? M.t : s.lastOk; push(s.h.conf, s.conf); push(s.h.rate, r);
      const b = T('bronze.' + s.id.replace(/-/g, '_')); if (b) { b.rows += r; const nf = s.cfg.batch === 'message' ? r : 1 / 5; b.files += nf; b.smallN = (b.smallN || 0) + (s.cfg.batch === 'message' ? r : 0); b.small = Math.min(.99, (b.smallN || 0) / b.files); b.fresh = 0; b.gb += r * 900 / 1e9; }
      const sv = T('silver.' + s.model); if (sv) { sv.rows += ok; sv.gb += ok * 500 / 1e9; if (!s.cfg.dedupe && s.last) sv.dupesN = (sv.dupesN || 0) + r * s.last.dupRate; sv.moj = (sv.moj || 0) + (s.last ? s.last.moj / Math.max(1, s.last.n) * ok : 0); }
      if (s.model === 'social_post' && s.cfg.pii !== 'redact' && s.last) { const g = T('gold.brand_mentions_daily'); g.pii += s.last.pii / Math.max(1, s.last.n) * ok * .02; }
    }
    M.tables.forEach(t => { if (t.zone !== 'bronze') { const src = t.src.map(S); t.fresh = Math.min(...src.map(s => M.t - s.lastOk)); t.dupes = (t.dupesN || 0) / Math.max(1, t.rows) * 1e3; }
      if (t.zone === 'gold') { t.rows += t.src.reduce((a, id) => a + S(id).rate * S(id).conf, 0) * .02; t.gaps = t.src.filter(id => { const s = S(id); return s.last && (s.last.missing.length || s.conf < .9 || (s.id === 'youtube' && s.blocked)); }).length; } });
    const b = T('bronze.x_stream'); if (b && b.compactT && --b.compactT === 0) { b.files = Math.round(b.rows / 4e5); b.smallN = 0; b.small = 0; log('lake', 'info', 'bronze.x_stream: compaction finished'); }
    findings();
    M.mounted.forEach(m => m.tick && m.tick());
    push(M.hist.rows, M.sources.reduce((a, s) => a + (s.h.rate[s.h.rate.length - 1] || 0), 0)); push(M.hist.conf, M.sources.reduce((a, s) => a + s.conf * s.rate, 0) / M.sources.reduce((a, s) => a + s.rate, 0));
    if (M.t % 7 === 0) log('lake', 'info', `${num(M.hist.rows[M.hist.rows.length - 1])} rows/min · conformance ${(M.hist.conf[M.hist.conf.length - 1] * 100).toFixed(1)}% · ${M.findings.length} open findings`);
    const sc = M.scen && SC[M.scen]; if (sc && !M.resolved && M.t > M.started + 1 && sc.fixed()) { M.resolved = summary(); log('pager', 'info', `${sc.name}: resolved at ${now()}`); }
    hooks.forEach(f => { try { f(M); } catch (e) { console.error(e); } }); emit();
  }
  // ---------------------------------------------------------------- quality checks → findings
  function findings() { const F = [], add = (sev, where, check, msg, fix) => F.push({ id: check + ':' + where, sev, where, check, msg, fix });
    for (const s of M.sources) { const L = s.last; if (!L) continue;
      if (s.conf < .98) add(s.conf < .8 ? 'high' : 'med', s.id, 'conformance', `${(s.conf * 100).toFixed(0)}% of records conform to ${s.model}; errors: ${Object.entries(L.codes).map(([k, v]) => `${k} ×${v}`).join(', ')}`, [['auto:' + s.id]]);
      if (L.missing.length) add('high', s.id, 'schema_drift', `mapped field${L.missing.length > 1 ? 's' : ''} no longer sent: ${L.missing.join(', ')}${L.fresh.length ? `; new fields: ${L.fresh.slice(0, 4).join(', ')}` : ''}`, [['auto:' + s.id]]);
      else if (L.fresh.length) add('low', s.id, 'new_fields', `new fields in the payload: ${L.fresh.slice(0, 5).join(', ')}`, [['auto:' + s.id]]);
      if (L.dupRate > .01 && !s.cfg.dedupe) add('med', s.id, 'duplicates', `${(L.dupRate * 100).toFixed(0)}% duplicate ${s.map.key || 'records'} in the last batch (retries); no dedupe configured`, [['cfg:' + s.id + ':dedupe', true]]);
      if (M.t - s.lastOk > s.sla) add('high', s.id, 'freshness', `no data for ${M.t - s.lastOk} min (SLA ${s.sla} min)${s.id === 'youtube' && s.blocked ? ': API quota exhausted' : ''}`, []);
      if (s.model === 'social_post' && s.cfg.pii !== 'redact' && L.pii) add('high', s.id, 'pii', `PII redaction is off: ${L.pii} of ${L.n} sampled posts contain emails or phone numbers`, [['cfg:' + s.id + ':pii', 'redact']]); }
    if (M.quota.proj > M.quota.limit && !S('youtube').blocked) add('med', 'youtube', 'quota', `YouTube quota at ${num(M.quota.used)} of ${num(M.quota.limit)} units, projected ${num(M.quota.proj)} by reset`, [['cfg:youtube:backfill', false]]);
    for (const t of M.tables) { if (t.small > .4) add('med', t.id, 'small_files', `${(t.small * 100).toFixed(0)}% of ${num(t.files)} files are under 1 MB`, [['lake:compact:' + t.id]]);
      if (t.zone === 'silver' && t.dupes > 5) add('med', t.id, 'duplicates', `${t.dupes.toFixed(1)} duplicate rows per 1,000`, [['lake:dedupe:' + t.id]]);
      if (t.pii > 0) add('high', t.id, 'pii', `${num(t.pii)} rows with unredacted emails or phone numbers`, [['lake:purge:' + t.id]]);
      if (t.zone === 'silver' && t.moj > 1) add('med', t.id, 'encoding', `${num(t.moj)} rows with mojibake (double-encoded text)`, [['lake:rebuild:' + t.id]]);
      if (t.zone === 'gold' && t.gaps) add('med', t.id, 'completeness', `${t.gaps} upstream source${t.gaps > 1 ? 's' : ''} incomplete or failing: the table under-counts`, []); }
    // cross-platform consistency
    const soc = M.sources.filter(s => s.model === 'social_post' && s.last && !s.mount), eng = ['likes', 'shares', 'replies', 'views'];
    const holes = soc.map(s => [s, eng.filter(f => s.map.map[f] && s.last.out.length && s.last.out.filter(o => o.row[f] == null).length / s.last.out.length > .5)]).filter(([, h]) => h.length);
    holes.forEach(([s, h]) => add('med', s.id, 'cross_platform', `${s.platform} has no ${h.join(', ')} while the other platforms do: engagement is not comparable`, [['auto:' + s.id]]));
    const tsBad = M.sources.filter(s => s.last && Object.keys(s.last.codes).some(c => /timestamp|timezone/.test(c))); tsBad.forEach(s => add('high', s.id, 'timestamps', `${s.id} timestamps do not normalise to UTC (${Object.keys(s.last.codes).filter(c => /timestamp|timezone/.test(c)).join(', ')})`, [['auto:' + s.id]]));
    M.findings = F; }

  // ---------------------------------------------------------------- incidents
  const SC = {
    xschema: { name: 'X engagement went blank', group: 'Schema',
      page: 'Brand team: shares for X dropped to zero overnight in gold.engagement_by_platform. Nothing changed on our side.',
      chg: 'X developer changelog: public_metrics.retweet_count renamed to repost_count; bookmark_count added', setup() { S('x-stream').truth.repost = true; },
      fixed: () => { const s = S('x-stream'); return s.map.map.shares && s.map.map.shares.from === 'public_metrics.repost_count' && !s.last.missing.length; },
      hints: ['Compare the payload with the mapping: which mapped path is no longer in the records?', 'retweet_count became repost_count. Re-run auto-config on x-stream or remap shares.'],
      root: 'X renamed public_metrics.retweet_count to repost_count. The mapping still read the old path, so shares were null for every post; nothing failed because shares is optional.',
      ideal: 'Treat a mapped path disappearing as drift, not as nulls. Re-infer the mapping (auto-config) and add a completeness check per platform so optional metrics cannot silently vanish.',
      v: { 'auto:x-stream': 'fix', 'map:x-stream': 'fix', 'src:pause:x-stream': 'noop', 'lake:drop': 'harm', 'cfg:x-stream:relax': 'harm' } },
    scanned: { name: 'Contracts search returns nothing', group: 'Documents',
      page: 'Legal: half the contracts uploaded this week cannot be found in search. The files are in the bucket.',
      chg: 'Procurement started scanning paper contracts on the FX-3000 (image-only PDFs)', setup() { S('contracts-pdf').truth.scanned = .55; },
      fixed: () => { const s = S('contracts-pdf'); return s.cfg.ocr && s.conf > .97; },
      hints: ['Open the contracts source: what do the failing records have in common?', 'The new PDFs have no text layer. Turn on OCR fallback (Textract) for the source.'],
      root: 'The scanner produces image-only PDFs. Text extraction returns nothing, so documents arrive with empty text and are rejected by the document contract.',
      ideal: 'Detect missing text layers at parse time and route them to OCR automatically; keep an empty-text rate check on every document source.',
      v: { 'cfg:contracts-pdf:ocr': 'fix', 'src:replay:contracts-pdf': 'help', 'cfg:contracts-pdf:relax': 'harm', 'lake:drop': 'harm' } },
    hevc: { name: 'Uploaded videos stuck in processing', group: 'Media',
      page: 'Marketing: new videos from the event crew never get transcripts, and half do not appear in the media catalog.',
      chg: 'Event crew switched to iPhone 16 Pro capture (HEVC, 4K60)', setup() { S('media-uploads').truth.hevc = .5; },
      fixed: () => { const s = S('media-uploads'); return s.cfg.decoders.includes('hevc') && s.cfg.cfr && s.conf > .97; },
      hints: ['Group the failing media records by codec and frame-rate mode.', 'Add an HEVC decoder to the transcode profile and normalise variable frame rate to CFR so transcripts align.'],
      root: 'Phones record HEVC with a variable frame rate. The transcode profile only decoded H.264, and VFR clips broke transcript alignment.',
      ideal: 'Probe every upload (codec, fps mode) and pick the profile from the probe; keep the profile list in config, not in code.',
      v: { 'cfg:media-uploads:decoders': 'fix', 'cfg:media-uploads:cfr': 'fix', 'src:replay:media-uploads': 'help', 'lake:drop': 'harm' } },
    epochms: { name: 'TikTok posts dated year 58,000', group: 'Formats',
      page: 'Analytics: TikTok rows are all rejected for out-of-range timestamps since the Research API upgrade.',
      chg: 'TikTok Research API v2.1: create_time now in milliseconds', setup() { S('tiktok').truth.ms = true; },
      fixed: () => { const s = S('tiktok'); return s.map.map.created_at.tf === 'ts:epoch_ms' && s.conf > .97; },
      hints: ['Look at create_time in a raw payload: how many digits?', 'It is epoch milliseconds now. Change the transform to epoch_ms, or re-run auto-config.'],
      root: 'The API switched create_time from seconds to milliseconds; parsed as seconds, every timestamp lands tens of thousands of years in the future.',
      ideal: 'Infer the epoch unit from magnitude on every batch; reject and alert on timestamps outside a sane range instead of loading them.',
      v: { 'auto:tiktok': 'fix', 'map:tiktok': 'fix', 'cfg:tiktok:relax': 'harm', 'src:pause:tiktok': 'noop' } },
    dupes: { name: 'Revenue double counted', group: 'Quality',
      page: 'Finance: yesterday\'s revenue in customer_360 is 18% above Stripe\'s dashboard.',
      chg: 'Stripe incident: elevated webhook retries (at-least-once delivery)', setup() { const s = S('stripe'); s.truth.dup = .18; s.cfg.dedupe = false; T('silver.event').dupesN = 2.6e5; },
      fixed: () => S('stripe').cfg.dedupe && T('silver.event').dupes < 1,
      hints: ['Count distinct event ids in a Stripe batch.', 'Webhooks are delivered at least once. Dedupe on event id at ingest, then dedupe silver.event.'],
      root: 'Stripe retried webhooks during their incident and dedupe on event id had been switched off, so retried events were loaded twice.',
      ideal: 'Every at-least-once source dedupes on its natural key, and a duplicate-rate check guards silver.',
      v: { 'cfg:stripe:dedupe': 'fix', 'lake:dedupe:silver.event': 'fix', 'src:pause:stripe': 'harm', 'lake:drop': 'harm' } },
    mojibake: { name: 'Vendor names full of Ã©', group: 'Formats',
      page: 'Accounts payable: vendor names in the payout report look like "CafÃ© MÃ¼ller".',
      chg: 'Partner moved its export from Windows-1252 to UTF-8 (no notice)', setup() { S('vendor-sftp').truth.fileEnc = 'utf-8'; },
      fixed: () => S('vendor-sftp').cfg.encoding === 'utf-8' && T('silver.record').moj < 1,
      hints: ['"Ã©" is what UTF-8 looks like when decoded as Windows-1252.', 'Set the source encoding to UTF-8 (auto-config detects it), then rebuild silver.record.'],
      root: 'The partner switched its CSV to UTF-8; we kept decoding it as Windows-1252, double-encoding every accented character.',
      ideal: 'Detect encoding per file (BOM, UTF-8 validity, mojibake patterns) instead of pinning it, and alert on mojibake in silver.',
      v: { 'auto:vendor-sftp': 'fix', 'cfg:vendor-sftp:encoding': 'fix', 'lake:rebuild:silver.record': 'fix', 'lake:drop': 'harm' } },
    quota: { name: 'YouTube quota about to run out', group: 'APIs',
      page: 'Data platform: the YouTube connector will exhaust its 10,000-unit daily quota within the hour. A comments backfill started this morning.',
      chg: 'Ticket DATA-912: backfill YouTube comments for 2025', setup() { const y = S('youtube'); y.cfg.backfill = true; y.cfg.cursor = 'full'; M.quota.used = 8900; },
      fixed: () => !S('youtube').blocked && M.quota.proj <= M.quota.limit,
      hints: ['Open the quota panel: what burns units fastest?', 'Stop the backfill and switch from search.list (100 units) to an incremental cursor on playlistItems (1 unit).'],
      root: 'A backfill plus full search.list polling burned 100 units per call; the daily quota would run out and stop all YouTube ingestion until reset.',
      ideal: 'Budget quota per job, run backfills from a separate project with its own quota, and poll incrementally.',
      v: { 'cfg:youtube:backfill': 'fix', 'cfg:youtube:cursor': 'fix', 'cfg:youtube:poll': 'help', 'quota:keys': 'harm', 'src:pause:youtube': 'noop' } },
    pii: { name: 'Phone numbers in the brand dashboard', group: 'Privacy',
      page: 'Privacy office: the public brand-mentions dashboard shows posts with personal emails and phone numbers.',
      chg: 'Sentiment v3 config: include replies, raw text (PII redaction off) for x-stream and reddit', setup() { ['x-stream', 'reddit'].forEach(id => S(id).cfg.pii = 'off'); T('gold.brand_mentions_daily').pii = 380; },
      fixed: () => ['x-stream', 'reddit'].every(id => S(id).cfg.pii === 'redact') && T('gold.brand_mentions_daily').pii === 0,
      hints: ['Which sources have PII redaction off?', 'Turn redaction back on for x-stream and reddit, then purge and rebuild gold.brand_mentions_daily.'],
      root: 'A config change for sentiment v3 turned PII redaction off on two social sources; emails and phone numbers flowed into a public gold table.',
      ideal: 'Redaction is a lake policy, not a per-job flag; a PII scan on gold blocks publishing.',
      v: { 'cfg:x-stream:pii': 'fix', 'cfg:reddit:pii': 'fix', 'lake:purge:gold.brand_mentions_daily': 'fix', 'lake:drop': 'harm' } },
    smallfiles: { name: 'Bronze queries take minutes', group: 'Lake',
      page: 'Analysts: queries on bronze.x_stream went from 4 s to 3 min; storage requests cost tripled.',
      chg: 'x-stream writer changed to flush per message (latency experiment)', setup() { const s = S('x-stream'); s.cfg.batch = 'message'; const b = T('bronze.x_stream'); b.smallN = b.files * 1.6; b.files *= 2.6; b.small = .62; },
      fixed: () => S('x-stream').cfg.batch !== 'message' && T('bronze.x_stream').small < .3,
      hints: ['Look at file counts and the share of small files.', 'Batch writes (5 min or 128 MB) and compact the table.'],
      root: 'Flushing every message wrote millions of tiny files; every query listed and opened them one by one.',
      ideal: 'Buffer streaming writes, run compaction on a schedule, alert on small-file share.',
      v: { 'cfg:x-stream:batch': 'fix', 'lake:compact:bronze.x_stream': 'fix', 'lake:drop': 'harm' } },
    units: { name: 'YouTube views will not parse', group: 'Formats',
      page: 'Analytics: YouTube rows are quarantined with bad_number since the connector moved to the fallback endpoint.',
      chg: 'youtube connector fallback: statistics from the public page (compact numbers)', setup() { S('youtube').truth.compact = true; },
      fixed: () => { const s = S('youtube'); return s.map.map.views && s.map.map.views.tf === 'num:compact' && s.conf > .97; },
      hints: ['Look at statistics.viewCount in a raw payload.', 'Values like 1.2M need the compact-number transform. Re-run auto-config or remap views and likes.'],
      root: 'The fallback returns compact numbers like "1.2M"; the integer parser rejected them.',
      ideal: 'Infer numeric formats per field and normalise them in one place.',
      v: { 'auto:youtube': 'fix', 'map:youtube': 'fix', 'cfg:youtube:relax': 'harm' } } };
  function grade(id) { const s = M.scen && SC[M.scen]; if (!s) return null; const v = s.v || {}; return v[id] ?? v[id.split(':').slice(0, 3).join(':')] ?? v[id.split(':').slice(0, 2).join(':')] ?? v[id.split(':')[0]] ?? null; }
  function record(id, label) { if (!M.scen || M.resolved) return; M.acts.push({ t: now(), id, label: (M.actor ? `[${M.actor}] ` : '') + label, v: grade(id) || 'noop', by: M.actor || 'you' }); }
  function summary() { const s = SC[M.scen], acts = M.acts, harm = acts.filter(a => a.v === 'harm').length, mins = M.t - M.started; let g = harm === 0 && mins <= 30 ? 'A' : harm <= 1 && mins <= 60 ? 'B' : harm <= 2 ? 'C' : 'D'; if (M.hintN >= 2 && g === 'A') g = 'B'; return { name: s.name, root: s.root, ideal: s.ideal, acts, harm, mins, grade: g }; }

  // ---------------------------------------------------------------- actions
  function act(id, arg) {
    if (id.startsWith('feat:') && window.DataFeat) { const r = DataFeat.act(id, arg); record(id, id.replace(/^feat:/, 'features: ')); emit(); return r; }
    const p = id.split(':'), a = p[0] + ':' + (p[1] || ''), k = p.slice(2).join(':'); let label = id, gid = id; const s = S(p[1]) || S(k);
    switch (p[0]) {
      case 'auto': { const r = autoConfig(S(p[1])); label = `${p[1]}: auto-config ${r ? `(${r.changes.length} change${r.changes.length === 1 ? '' : 's'})` : 'skipped: no payloads (quota)'}`; break; }
      case 'map': { const src = S(p[1]), o = typeof arg === 'string' ? JSON.parse(arg) : arg; Object.entries(o).forEach(([f, m]) => { if (m == null) delete src.map.map[f]; else src.map.map[f] = { ...src.map.map[f], ...m, conf: 1 }; }); src.known = new Set(src.last ? src.last.stats.map(x => x.path) : []); run(src); label = `${p[1]}: mapping ${Object.entries(o).map(([f, m]) => `${f} ← ${m ? (m.from || m.value) + ' · ' + m.tf : 'none'}`).join(', ')}`; log('mapping', 'info', label); break; }
      case 'cfg': { const src = S(p[1]), key = p[2]; if (!src) break; let v = arg;
        if (key === 'decoders') { const set = new Set(src.cfg.decoders); set.has(v) ? set.delete(v) : set.add(v); src.cfg.decoders = [...set]; label = `${src.id}: decoder ${v} ${set.has(v) ? 'on' : 'off'}`; }
        else if (key === 'relax') { const f = v; if (src.map && CANON()[src.model].fields[f]) { src.relaxed = (src.relaxed || []).concat(f); } label = `${src.id}: stopped validating ${f}`; }
        else { if (v === 'true' || v === true) v = true; else if (v === 'false' || v === false) v = false; else if (!isNaN(+v) && v !== '') v = +v; src.cfg[key] = v; label = `${src.id}: ${key} → ${v}`; }
        log('config', 'info', label); run(src); break; }
      case 'src': { const src = S(k); if (!src) break; if (p[1] === 'pause') { src.paused = !src.paused; label = `${src.id}: ${src.paused ? 'paused' : 'resumed'}`; } if (p[1] === 'replay') { const q = src.quarantine; src.quarantine *= (1 - src.conf); src.rows += q - src.quarantine; label = `${src.id}: replayed quarantine (${num(q - src.quarantine)} rows recovered)`; } log('source', 'info', label); break; }
      case 'lake': { const t = T(k); if (!t) break;
        if (p[1] === 'compact') { if (t.id === 'bronze.x_stream' && S('x-stream').cfg.batch === 'message') { t.files *= .5; t.smallN *= .5; t.small = t.smallN / t.files; label = `Compacted ${t.id} (the writer keeps producing small files)`; } else if (t.id === 'bronze.x_stream') { t.compactT = 3; label = `Compacting ${t.id} (about 3 min)`; } else { t.files = Math.max(10, Math.round(t.files * .2)); t.small = .02; t.smallN = 0; label = `Compacted ${t.id}`; } }
        if (p[1] === 'dedupe') { t.dupesN = 0; t.dupes = 0; label = `Deduplicated ${t.id}`; }
        if (p[1] === 'purge') { const srcs = t.src.map(S).filter(s => s.model === 'social_post'); if (srcs.every(s => s.cfg.pii === 'redact')) { t.pii = 0; label = `Purged PII and rebuilt ${t.id}`; } else { t.pii = Math.round(t.pii * .1); label = `Purged ${t.id}, but PII keeps arriving from sources with redaction off`; } }
        if (p[1] === 'rebuild') { t.moj = encWrong(S('vendor-sftp')) && t.id === 'silver.record' ? t.moj : 0; if (t.zone === 'gold') t.pii = T(t.id).src.map(S).some(s => s.cfg.pii !== 'redact') ? t.pii : 0; label = `Rebuilt ${t.id} from upstream`; }
        if (p[1] === 'drop') { t.rows = 0; t.gb = 0; label = `Dropped ${t.id}`; gid = 'lake:drop'; }
        if (p[1] === 'tier') { t.cold = !t.cold; label = `${t.id}: ${t.cold ? 'cold' : 'hot'} storage tier`; }
        log('lake', p[1] === 'drop' ? 'warn' : 'info', label); break; }
      case 'quota': label = 'Added extra API keys to spread YouTube quota (violates the YouTube API terms)'; M.quota.limit += 10000; log('youtube', 'warn', label); break;
    }
    record(gid, label); emit();
  }
  const CANON = () => DF().CANON;
  // mounted data: a folder from data/mount.js becomes a source with real parsed records
  function addMount(o) { let s = M.sources.find(x => x.id === o.id); const model = o.model;
    if (!s) { s = { id: o.id, name: o.name, platform: o.platform || 'mount', group: 'Mounted', mode: o.mode || 'watch', fmt: o.fmt, model, rate: 0, auth: 'local', sla: 9999, truth: {}, cfg: CFG0(model), paused: false, lastOk: M.t, rows: 0, quarantine: 0, conf: 1, h: { conf: [], rate: [] }, last: null, known: new Set(), mount: true, pool: [] }; M.sources.push(s);
      let sv = T('silver.' + model); if (!sv) { sv = { id: 'silver.' + model, zone: 'silver', model, src: [], rows: 0, files: 1, small: 0, gb: 0, fresh: 0, dupes: 0, pii: 0, moj: 0 }; M.tables.push(sv); } sv.src.push(s.id); M.tables.push({ id: 'bronze.' + s.id.replace(/[^a-z0-9]+/gi, '_'), zone: 'bronze', src: [s.id], rows: 0, files: 0, small: 0, gb: 0, fresh: 0, dupes: 0, pii: 0, mount: true }); }
    s.pool = o.records; s.files = o.files; s.fmt = o.fmt; if (o.map) s.map = o.map; else autoConfig(s, true); s.known = new Set(DF().infer(s.pool).map(x => x.path)); run(s);
    const b = M.tables.find(t => t.id === 'bronze.' + s.id.replace(/[^a-z0-9]+/gi, '_')); const add = o.records.length - (s.loaded || 0); if (add > 0) { b.rows += add; b.files += o.newFiles || 0; b.gb += (o.bytes || 0) / 1e9; const ok = add * s.conf; s.rows += ok; s.quarantine += add - ok; T('silver.' + s.model).rows += ok; } s.loaded = o.records.length; s.lastOk = M.t;
    log('mount', 'info', `${s.id}: ${o.records.length} records from ${o.files.length} file${o.files.length === 1 ? '' : 's'} · ${model} · conformance ${(s.conf * 100).toFixed(0)}%`); emit(); return s; }
  function removeMount(id) { M.sources = M.sources.filter(s => s.id !== id); M.tables = M.tables.filter(t => !(t.mount && t.src[0] === id)); M.tables.forEach(t => t.src = t.src.filter(x => x !== id)); emit(); }

  function start(id) { const sp = M ? M.speed : 1, run0 = M ? M.running : false, mounts = M ? M.sources.filter(s => s.mount) : []; fresh(); M.speed = sp; M.running = run0; M.scen = id || null; M.started = M.t;
    mounts.forEach(m => addMount({ id: m.id, name: m.name, model: m.model, fmt: m.fmt, records: m.pool, files: m.files, map: m.map, platform: m.platform }));
    if (id) { const s = SC[id]; if (s.chg) log('change', 'info', s.chg); s.setup(); M.sources.forEach(run); log('pager', 'err', `PAGE: ${s.page}`); } else log('deck', 'info', 'quiet day: fifteen sources flowing into the lake. Mount your own data or break something.');
    findings(); emit(); }
  function setSpeed(x) { M.speed = x; M.running = x > 0; clearInterval(timer); if (x > 0) timer = setInterval(tick, 1000 / x); emit(); }
  function emit() { listeners.forEach(f => { try { f(M); } catch (e) { console.error(e); } }); }
  function init() { if (!window.DF) return setTimeout(init, 20); fresh(); findings();
    window.DataSim = { get M() { return M; }, start, setSpeed, act, on: f => listeners.push(f), onTick: f => hooks.push(f), SC, now, emit, log: (a, b, c) => log(a, b, c), autoConfig: id => autoConfig(S(id)), propose: id => proposeFor(S(id)).p, addMount, removeMount, sample: id => sample(S(id)), run: id => run(S(id)), S, T, tick,
      hint() { const s = SC[M.scen]; if (!s) return null; const h = s.hints[Math.min(M.hintN, s.hints.length - 1)]; M.hintN++; record('hint', 'Asked for a hint'); return h; } }; }
  init();
})();
