/* Area XVI · DATA deck feature engineering engine.
 *
 * Datasets: gold.customer_360 → churn features (2,400 customers, binary target churned_90d), gold.daily_signals
 * (240 days of social, support, web and billing series; numeric target churn_events) and any folder you mounted.
 * The built-in data is generated with known structure, so every tool has something true to find: exact and
 * near duplicates, a U-shaped effect Pearson misses, a threshold, a confounder that flips a sign (Simpson),
 * two post-outcome leaks, a constant, an ID, mostly-missing columns, a spurious shared trend, and lagged effects.
 *
 * For each column: profile, association with the target (AUC or r, mutual information, a test p and its
 * Benjamini–Hochberg q), max correlation with another column, VIF, flags and an automatic keep/drop decision
 * with its reason. A human decision overrides it. Engineered features (transforms, ratios, encodings, date parts,
 * lags and rolling means) join the candidates and inherit lineage. The model check fits regularised logistic
 * regression (or OLS) with stratified (or forward-chaining) cross-validation.
 *
 * Feature sets are versioned in localStorage 'area16-features-v1': the features, the recipe for each engineered
 * one, the target, the CV metric, who saved it and why; one version per dataset is in production. Agents act on
 * it through DataSim.act('feat:…'). window.DataFeat
 */
(() => {
  const G = typeof window !== 'undefined' ? window : globalThis, St = () => G.DStat, KEY = 'area16-features-v1', TODAY = Date.UTC(2026, 11, 28);
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  // ------------------------------------------------------------------ built-in datasets
  function customers() {
    const R = St().rng(42), n = 2400, C = {}, cols = [
      ['customer_id', 'id', ['pg-cdc'], 'Primary key from the core database'],
      ['signup_ts', 'ts', ['pg-cdc'], 'Account creation date (UTC)'],
      ['plan', 'cat', ['salesforce'], 'Subscription plan'],
      ['region', 'cat', ['salesforce'], 'Billing region'],
      ['platform_primary', 'cat', ['ga4'], 'Most used client in the last 30 days'],
      ['tenure_days', 'num', ['pg-cdc'], 'Days since signup', 'd'],
      ['tenure_months', 'num', ['pg-cdc'], 'Months since signup (derived upstream)', 'mo'],
      ['sessions_30d', 'num', ['ga4'], 'Sessions in the last 30 days'],
      ['events_30d', 'num', ['ga4'], 'Analytics events in the last 30 days'],
      ['avg_session_min', 'num', ['ga4'], 'Mean session length', 'min'],
      ['days_since_login', 'num', ['pg-cdc'], 'Days since the last login', 'd'],
      ['seats', 'num', ['salesforce'], 'Licensed seats'],
      ['seat_utilization', 'num', ['pg-cdc'], 'Active users ÷ licensed seats'],
      ['discount_pct', 'num', ['stripe'], 'Discount on the current invoice', '%'],
      ['revenue_30d_usd', 'num', ['stripe'], 'Net revenue, last 30 days', '$'],
      ['revenue_30d_eur', 'num', ['stripe'], 'Net revenue, last 30 days, converted at 0.92', '€'],
      ['support_tickets_90d', 'num', ['zendesk'], 'Tickets opened in the last 90 days'],
      ['support_wait_min', 'num', ['zendesk'], 'Median first-response wait (customers with tickets)', 'min'],
      ['social_mentions_30d', 'num', ['x-stream', 'reddit'], 'Public mentions matched to the account'],
      ['sentiment_mean', 'num', ['x-stream', 'reddit'], 'Mean sentiment of those mentions (−1…1)'],
      ['nps_score', 'num', ['salesforce'], 'Last NPS survey answer (0–10)'],
      ['is_test_account', 'bin', ['pg-cdc'], 'Internal test account'],
      ['schema_version', 'num', ['pg-cdc'], 'Row schema version'],
      ['ab_bucket', 'num', ['ga4'], 'Experiment bucket (hash of the id, 0–99)'],
      ['refund_issued_after_cancel', 'bin', ['stripe'], 'Refund issued after the cancellation request', null, true],
      ['account_closed_at', 'ts', ['pg-cdc'], 'When the account was closed', null, true],
      ['churned_90d', 'bin', ['pg-cdc'], 'Target: cancelled within 90 days of the snapshot']];
    cols.forEach(c => C[c[0]] = []);
    const sig = z => 1 / (1 + Math.exp(-z)), PR = { free: 0, pro: 29, team: 19, enterprise: 15 }, PE = { free: .95, pro: .2, team: -.35, enterprise: -1.25 };
    for (let i = 0; i < n; i++) {
      const plan = R.wpick(['free', 'pro', 'team', 'enterprise'], [.38, .32, .2, .1]), region = R.wpick(['na', 'eu', 'apac', 'latam'], [.42, .31, .18, .09]), eng = R.norm();
      const tenure = Math.min(2400, Math.round(20 + Math.exp(4.7 + .8 * R.norm()) + (plan === 'enterprise' ? 250 : 0)));
      const sessions = R.pois(Math.exp(2.3 + .55 * eng + (plan === 'free' ? -.4 : 0))), events = Math.max(0, Math.round(sessions * (11 + 2 * R.norm()) + R.pois(4)));
      const seats = plan === 'free' ? 1 : plan === 'pro' ? 1 + R.pois(1) : plan === 'team' ? 3 + R.pois(8) : 20 + R.pois(80);
      const disc = R() < { free: .85, pro: .45, team: .1, enterprise: .04 }[plan] ? 5 * (1 + Math.floor(R() * 8)) : 0;
      const usd = plan === 'free' ? (R() < .12 ? Math.round(Math.exp(2.2 + R.norm()) * 100) / 100 : 0) : Math.round(seats * PR[plan] * (1 - disc / 100) * Math.exp(.15 * R.norm()) * 100) / 100;
      const util = Math.max(.04, Math.min(1.6, .78 + .04 * eng + .32 * R.norm())), dsl = Math.round(Math.exp(1.3 - .8 * eng + .7 * R.norm()));
      const tickets = R.pois(Math.exp(-.3 + (plan === 'team' || plan === 'enterprise' ? .35 : 0) - .25 * eng)), wait = tickets ? Math.round(Math.exp(3.05 + .55 * R.norm()) * 10) / 10 : null;
      const mentions = R.pois(.7), sent = mentions ? Math.max(-1, Math.min(1, Math.tanh(.45 * eng + .5 * R.norm()))) : null, nps = R() < .3 ? Math.max(0, Math.min(10, Math.round(7 + 1.6 * eng + 1.5 * R.norm()))) : null;
      const z = -2.05 + PE[plan] - .65 * eng + .3 * (Math.log1p(dsl) - 1.6) + (util < .35 ? 1.5 : 0) + (util > 1.15 ? 1.35 : 0) + (wait != null && wait > 45 ? .95 : 0) + .22 * tickets - .014 * disc - (tenure > 365 ? .3 : 0) - .3 * (sent || 0) + (region === 'latam' ? .2 : 0);
      const churn = R() < sig(z) ? 1 : 0;
      const row = { customer_id: 'cus_' + (1e5 + i * 7919 % 9e5).toString(36), signup_ts: iso(TODAY - tenure * 864e5), plan, region, platform_primary: R.wpick(['web', 'ios', 'android'], [.5, .28, .22]),
        tenure_days: tenure, tenure_months: Math.round(tenure / 30.44 * 10) / 10, sessions_30d: sessions, events_30d: events, avg_session_min: Math.round(Math.exp(2.1 + .25 * eng + .35 * R.norm()) * 10) / 10,
        days_since_login: dsl, seats, seat_utilization: Math.round(util * 100) / 100, discount_pct: disc, revenue_30d_usd: usd, revenue_30d_eur: Math.round(usd * 92) / 100, support_tickets_90d: tickets, support_wait_min: wait,
        social_mentions_30d: mentions, sentiment_mean: sent == null ? null : Math.round(sent * 100) / 100, nps_score: nps, is_test_account: R() < .003 ? 1 : 0, schema_version: 2, ab_bucket: Math.floor(R() * 100),
        refund_issued_after_cancel: churn ? (R() < .8 ? 1 : 0) : (R() < .012 ? 1 : 0), account_closed_at: churn && R() < .9 ? iso(TODAY + Math.floor(R() * 80) * 864e5) : null, churned_90d: churn };
      cols.forEach(c => C[c[0]].push(row[c[0]]));
    }
    return { id: 'customers', name: 'gold.customer_360 → churn features', table: 'gold.customer_360', kind: 'table', n, target: 'churned_90d', unit: 'customer',
      about: 'One row per customer at the snapshot date, joined from the core database (CDC), Salesforce, Stripe, Zendesk, GA4 and the social sources. Target: cancelled within 90 days.',
      cols: cols.map(([name, type, src, desc, unit, after]) => ({ name, type, src, desc, unit, after: !!after, v: C[name] })) };
  }
  function signals() {
    const R = St().rng(7), n = 240, t0 = TODAY - n * 864e5, C = { date: [], dow: [], sentiment_index: [], mentions: [], tickets: [], marketing_spend: [], web_sessions: [], signups: [], churn_events: [], oss_repo_stars: [] };
    let s = 0, stars = 1200; const sent = [], tick = [], spend = [], web = [];
    for (let t = 0; t < n; t++) {
      const shock = (t >= 60 && t < 70 ? -1.2 * Math.exp(-(t - 60) / 4) : 0) + (t >= 150 && t < 165 ? -1.4 * Math.exp(-(t - 150) / 5) : 0) + (t >= 200 && t < 206 ? .8 : 0);
      s = .78 * s + .22 * R.norm() + shock * .6; sent.push(s); const d = new Date(t0 + t * 864e5), dw = (d.getUTCDay() + 6) % 7, wk = dw >= 5;
      const camp = (t >= 40 && t < 55) || (t >= 120 && t < 140) || (t >= 190 && t < 210) ? 6000 : 0; spend.push(8000 + camp + 600 * R.norm());
      const tk = Math.max(20, Math.round((120 + 35 * t / n - 55 * (t >= 3 ? sent[t - 3] : 0)) * (wk ? .62 : 1.08) + 9 * R.norm())); tick.push(tk);
      const w = Math.round((20000 + 9000 * t / n + .85 * ((t >= 2 ? spend[t - 2] : 8000) - 8000)) * (wk ? .8 : 1.06) + 700 * R.norm()); web.push(w);
      stars += Math.max(0, Math.round(6 + 3 * t / n * 10 + 4 * R.norm()));
      C.date.push(iso(t0 + t * 864e5)); C.dow.push(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'][dw]); C.sentiment_index.push(Math.round(s * 1000) / 1000);
      C.mentions.push(Math.max(0, Math.round((2400 + 900 * Math.abs(shock) + 300 * Math.abs(s)) * (wk ? 1.15 : 1) + 160 * R.norm()))); C.tickets.push(tk); C.marketing_spend.push(Math.round(spend[t]));
      C.web_sessions.push(w); C.signups.push(Math.max(0, Math.round(.0045 * (t >= 1 ? web[t - 1] : w) + 5 * R.norm()))); C.churn_events.push(Math.max(0, Math.round(6 + .07 * (t >= 7 ? tick[t - 7] : 120) + 2.2 * R.norm()))); C.oss_repo_stars.push(stars);
    }
    const meta = [['date', 'ts', ['ga4'], 'Calendar day (UTC)'], ['dow', 'cat', ['ga4'], 'Day of week'], ['sentiment_index', 'num', ['x-stream', 'reddit', 'instagram'], 'Mean sentiment of all brand mentions'], ['mentions', 'num', ['x-stream', 'reddit', 'instagram', 'tiktok'], 'Brand mentions across platforms'],
      ['tickets', 'num', ['zendesk'], 'Support tickets opened'], ['marketing_spend', 'num', ['salesforce'], 'Paid media spend', '$'], ['web_sessions', 'num', ['ga4'], 'Website sessions'], ['signups', 'num', ['stripe'], 'New paid signups'],
      ['churn_events', 'num', ['stripe'], 'Target: subscriptions cancelled that day'], ['oss_repo_stars', 'num', ['ga4'], 'Cumulative stars on the open-source SDK (unrelated to customers)']];
    return { id: 'signals', name: 'gold.daily_signals → daily churn', table: 'gold.daily_signals', kind: 'ts', n, target: 'churn_events', time: 'date', unit: 'day',
      about: 'One row per day for the last 240 days: social sentiment and mentions, support tickets, paid spend, web sessions, signups and cancellations. Target: cancellations that day.',
      cols: meta.map(([name, type, src, desc, unit]) => ({ name, type, src, desc, unit, v: C[name] })) };
  }
  // mounted folders: flatten one level, infer types
  function fromMount(g) {
    const recs = (g.recs || []).slice(0, 5000); if (recs.length < 8) return null; const keys = new Map();
    recs.slice(0, 400).forEach(r => Object.entries(r || {}).forEach(([k, v]) => { if (v && typeof v === 'object' && !Array.isArray(v)) Object.keys(v).forEach(k2 => keys.set(k + '.' + k2, 1)); else keys.set(k, 1); }));
    const get = (r, k) => { if (k in (r || {})) return r[k]; const [a, b] = k.split('.'); return r && r[a] && typeof r[a] === 'object' ? r[a][b] : undefined; };
    const cols = [...keys.keys()].slice(0, 40).map(k => { const raw = recs.map(r => get(r, k)), nn = raw.filter(v => v != null && v !== ''), toN = v => typeof v === 'number' ? v : +String(v).trim().replace(/^([-+]?)[$€£¥]\s?/, '$1').replace(/%$/, '').replace(/,/g, ''), num = nn.filter(v => typeof v === 'number' || (typeof v === 'string' && /^[-+]?[$€£¥]?\s?-?[\d.,]+(e-?\d+)?\s?%?$/i.test(v.trim()) && Number.isFinite(toN(v)))), u = new Set(nn.map(String)), avgLen = nn.reduce((a, x) => a + String(x).length, 0) / Math.max(1, nn.length);
      let type = 'text', v = raw.map(x => x == null || x === '' ? null : x);
      if (nn.length && [...u].every(x => /^(0|1|true|false)$/i.test(x))) { type = 'bin'; v = raw.map(x => x == null || x === '' ? null : /^(1|true)$/i.test(String(x)) ? 1 : 0); }
      else if (nn.length && num.length / nn.length > .9) { type = 'num'; v = raw.map(x => x == null || x === '' ? null : toN(x)).map(x => Number.isFinite(x) ? x : null); }
      else if (nn.length && nn.filter(x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x)).length / nn.length > .9) type = 'ts';
      else if (u.size / Math.max(1, nn.length) > .95 && nn.length >= 8 && !nn.every(x => typeof x === 'string' && x.length > 40)) type = 'id';
      else if (avgLen > 40) type = 'text';
      else if (u.size <= 60) { type = 'cat'; v = v.map(x => x == null ? null : String(x)); }
      return { name: k, type, src: [g.id || 'mount'], desc: `${g.folder || 'mounted'} · inferred ${type}`, v }; }).filter(c => c.type !== 'text');
    const bins = cols.filter(c => c.type === 'bin'), hint = g.files && g.files.length === 1 ? g.files[0].path.split('/').pop().replace(/\.[^.]+$/, '') : (g.id || '').replace(/^mount-/, ''); return { id: 'm:' + g.key, name: `mounted · ${g.folder || g.key}${hint && hint !== g.folder ? ' · ' + hint : ''}`, table: 'bronze.' + (g.id || g.key), kind: 'table', n: recs.length, target: bins.length ? bins[bins.length - 1].name : null, unit: 'record', about: `Your files: ${(g.fmts || []).join(', ')}. Columns flattened one level; types inferred.`, cols, mount: true };
  }

  // ------------------------------------------------------------------ state
  let W = null; const cache = new Map(), DS = {};
  const load = () => { try { return JSON.parse(G.localStorage && G.localStorage.getItem(KEY)) || null; } catch (e) { return null; } };
  const save = () => { try { G.localStorage && G.localStorage.setItem(KEY, JSON.stringify({ ...W, ver: 1 })); } catch (e) { /* storage full or blocked */ } };
  const fresh = () => ({ ds: 'customers', target: {}, dec: {}, eng: {}, sets: [], prod: {}, nb: [], fallback: {}, seq: 0, nbSeq: 0, tests: 0, prereg: null, log: [] });
  function getW() { if (W) return W; W = Object.assign(fresh(), load() || {}); return W; }
  function ds(id) { getW(); id = id || W.ds; if (!DS.customers) { DS.customers = customers(); DS.signals = signals(); }
    if (id.startsWith('m:') && !DS[id]) { const g = G.DataMount && G.DataMount.groups().find(x => 'm:' + x.key === id); const d = g && fromMount(g); if (d) DS[id] = d; }
    return DS[id] || DS.customers; }
  function datasets() { ds('customers'); const out = [DS.customers, DS.signals]; if (G.DataMount) G.DataMount.groups().forEach(g => { const id = 'm:' + g.key; if (!DS[id]) { const d = fromMount(g); if (d) DS[id] = d; } if (DS[id]) out.push(DS[id]); }); return out; }
  const tgt = d => (W.target[d.id] !== undefined ? W.target[d.id] : d.target);
  const say = (who, msg) => { W.log.unshift({ at: new Date().toISOString(), who, msg }); if (W.log.length > 60) W.log.length = 60; };

  // ------------------------------------------------------------------ engineered features
  const OPS = {
    log1p: { n: 'log1p(a)', k: 'num', args: 'a', f: (a) => a.map(x => x == null ? null : Math.log1p(Math.max(0, x))), why: 'compresses a right-skewed count or amount' },
    sqrt: { n: 'sqrt(a)', k: 'num', args: 'a', f: a => a.map(x => x == null ? null : Math.sqrt(Math.max(0, x))), why: 'milder compression for counts' },
    z: { n: 'z(a)', k: 'num', args: 'a', f: a => { const m = St().mean(a), s = St().sd(a) || 1; return a.map(x => x == null ? null : (x - m) / s); }, why: 'standard score' },
    winsor: { n: 'winsor(a)', k: 'num', args: 'a', f: a => { const s = St().sorted(a), lo = St().q(s, .01), hi = St().q(s, .99); return a.map(x => x == null ? null : Math.max(lo, Math.min(hi, x))); }, why: 'clips the 1% tails' },
    sq: { n: 'sq(a)', k: 'num', args: 'a', f: a => { const m = St().mean(a); return a.map(x => x == null ? null : (x - m) ** 2); }, why: 'squared distance from the mean: lets a linear model see a U shape' },
    absdev: { n: 'absdev(a)', k: 'num', args: 'a', f: a => { const m = St().median(a); return a.map(x => x == null ? null : Math.abs(x - m)); }, why: 'distance from the median: a U shape as one number' },
    bin: { n: 'bin_k(a)', k: 'cat', args: 'ak', f: (a, b, k) => { const c = St().codes(a, 'num', k || 5); return c.map(x => x < 0 ? null : 'q' + (x + 1)); }, why: 'quantile bins, one-hot encoded: any shape, at the cost of resolution' },
    missing: { n: 'is_missing(a)', k: 'bin', args: 'a', f: a => a.map(x => x == null ? 1 : 0), why: 'missingness can itself carry signal' },
    ratio: { n: 'a_per_b', k: 'num', args: 'ab', f: (a, b) => a.map((x, i) => x == null || b[i] == null || !b[i] ? null : x / b[i]), why: 'a rate or intensity' },
    prod: { n: 'a_x_b', k: 'num', args: 'ab', f: (a, b) => a.map((x, i) => x == null || b[i] == null ? null : x * b[i]), why: 'an interaction' },
    diff: { n: 'a_minus_b', k: 'num', args: 'ab', f: (a, b) => a.map((x, i) => x == null || b[i] == null ? null : x - b[i]), why: 'a difference' },
    freq: { n: 'freq(a)', k: 'num', args: 'a', f: a => { const m = new Map(); a.forEach(x => m.set(x, (m.get(x) || 0) + 1)); return a.map(x => x == null ? null : m.get(x) / a.length); }, why: 'how common the category is' },
    te: { n: 'te(a)', k: 'num', args: 'a', needsY: true, f: (a, b, k, y, folds) => { const prior = St().mean(y), out = new Array(a.length).fill(null), K = 5;
      for (let f = 0; f < K; f++) { const m = new Map(); a.forEach((x, i) => { if (folds[i] !== f && x != null && St().ok(y[i])) { const e = m.get(x) || [0, 0]; e[0] += y[i]; e[1]++; m.set(x, e); } }); a.forEach((x, i) => { if (folds[i] === f && x != null) { const e = m.get(x) || [0, 0]; out[i] = (e[0] + 20 * prior) / (e[1] + 20); } }); } return out; }, why: 'target mean per category, out-of-fold (5 folds) with smoothing so a row never sees its own label' },
    te_naive: { n: 'te_insample(a)', k: 'num', args: 'a', needsY: true, leaky: true, f: (a, b, k, y) => { const m = new Map(); a.forEach((x, i) => { if (x != null) { const e = m.get(x) || [0, 0]; e[0] += y[i]; e[1]++; m.set(x, e); } }); return a.map(x => x == null ? null : m.get(x)[0] / m.get(x)[1]); }, why: 'target mean per category computed on all rows, including the row itself: leaks the label' },
    age: { n: 'age_days(a)', k: 'num', args: 'a', f: a => a.map(x => x == null ? null : Math.round((TODAY - Date.parse(x)) / 864e5)), why: 'days before the snapshot' },
    dow: { n: 'dow(a)', k: 'cat', args: 'a', f: a => a.map(x => x == null ? null : ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(x).getUTCDay()]), why: 'weekly pattern' },
    month: { n: 'month(a)', k: 'cat', args: 'a', f: a => a.map(x => x == null ? null : 'm' + String(new Date(x).getUTCMonth() + 1).padStart(2, '0')), why: 'seasonality' },
    lag: { n: 'lag_k(a)', k: 'num', args: 'ak', ts: true, f: (a, b, k) => a.map((_, i) => i - (k || 1) >= 0 ? a[i - (k || 1)] : null), why: 'the value k rows earlier: known at prediction time' },
    roll: { n: 'roll_k(a)', k: 'num', args: 'ak', ts: true, f: (a, b, k) => { k = k || 7; return a.map((_, i) => { if (i < k) return null; let s = 0; for (let j = i - k; j < i; j++) s += a[j]; return s / k; }); }, why: 'mean of the previous k rows (excludes today)' },
    d1: { n: 'diff1(a)', k: 'num', args: 'a', ts: true, f: a => a.map((x, i) => i && x != null && a[i - 1] != null ? x - a[i - 1] : null), why: 'change since the previous row (removes trend)' },
    pct: { n: 'pct(a)', k: 'num', args: 'a', ts: true, f: a => a.map((x, i) => i && x != null && a[i - 1] ? (x - a[i - 1]) / a[i - 1] : null), why: 'relative change' }};
  const engName = e => (e.name || OPS[e.op].n.replace('_k', e.k != null ? String(e.k) : '').replace('a_per_b', `${e.a}_per_${e.b}`).replace('a_x_b', `${e.a}_x_${e.b}`).replace('a_minus_b', `${e.a}_minus_${e.b}`).replace('(a)', `(${e.a})`));
  function cols(d) {
    const key = 'cols:' + d.id + ':' + JSON.stringify(W.eng[d.id] || []); if (cache.has(key)) return cache.get(key);
    const base = d.cols.map(c => ({ ...c })), by = Object.fromEntries(base.map(c => [c.name, c])), t = tgt(d), y = t && by[t] ? by[t].v : null, folds = y && d.kind !== 'ts' ? St().folds(y.map(v => v === 1 ? 1 : 0), 5, 99) : null;
    for (const e of W.eng[d.id] || []) { const o = OPS[e.op], A = by[e.a], B = by[e.b]; if (!o || !A || (o.args.includes('b') && !B)) continue; if (o.needsY && !y) continue;
      const name = engName(e); if (by[name]) continue; const v = o.f(A.v, B && B.v, e.k, y, folds);
      const c = { name, type: o.k, src: [...new Set([...A.src, ...(B ? B.src : [])])], desc: `${o.n.replace('a', e.a)}: ${o.why}`, after: A.after || (B && B.after) || !!o.leaky, eng: e, v, leakyOp: !!o.leaky }; base.push(c); by[name] = c; }
    const r = { list: base, by }; cache.set(key, r); return r;
  }

  // ------------------------------------------------------------------ analysis
  const numeric = c => c.type === 'num' || c.type === 'bin';
  const codesOf = c => c._codes || (c._codes = St().codes(c.v, c.type === 'num' ? 'num' : 'cat', 10));
  function analyze(dsId) {
    getW(); const d = ds(dsId), C = cols(d), t = tgt(d), key = 'an:' + d.id + ':' + t + ':' + JSON.stringify(W.eng[d.id] || []) + ':' + JSON.stringify(W.dec[d.id] || {}); if (cache.has(key)) return cache.get(key);
    const T = t ? C.by[t] : null, y = T ? T.v : null, ybin = T && T.type === 'bin', feats = C.list.filter(c => c.name !== t), n = d.n;
    const prof = c => { const v = c.v, nn = v.filter(x => x != null && x !== ''), miss = 1 - nn.length / n, cnt = new Map(); nn.forEach(x => cnt.set(x, (cnt.get(x) || 0) + 1)); const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
      const o = { miss, uniq: cnt.size, topShare: top.length ? top[0][1] / n : 0, top: top.slice(0, 6).map(([k, m]) => [k, m / n]) };
      if (c.type === 'num') { const s = St().sorted(v); Object.assign(o, { mean: St().mean(v), sd: St().sd(v), min: s[0], max: s[s.length - 1], p50: St().q(s, .5), p01: St().q(s, .01), p99: St().q(s, .99), skew: St().skew(v), kurt: St().kurt(v), hist: St().hist(v, 24, St().q(s, .005), St().q(s, .995)).h }); }
      if (c.type === 'ts') { const s = nn.map(x => Date.parse(x)).filter(Number.isFinite).sort((a, b) => a - b); o.min = s.length ? iso(s[0]) : null; o.max = s.length ? iso(s[s.length - 1]) : null; } return o; };
    const rows = feats.map(c => { const r = { name: c.name, c, pr: prof(c), type: c.type };
      if (T && ['num', 'bin', 'cat'].includes(c.type)) {
        r.mi = St().mi(codesOf(c), codesOf(T)).mi / Math.LN2; // bits
        if (ybin) { if (numeric(c)) { const a = St().auc(c.v, y); r.auc = a; r.dir = a >= .5 ? '+' : '−'; r.aucAbs = Math.max(a, 1 - a); const [g1, g0] = St().split(c.v, y); r.p = g1.length > 1 && g0.length > 1 ? (c.type === 'bin' ? St().chi2(St().table(codesOf(c), codesOf(T))).p : St().mannwhitney(g1, g0).p) : 1; }
          else { const ch = St().chi2(St().table(codesOf(c), codesOf(T))); r.p = ch.p; r.v = ch.v; const rate = new Map(); c.v.forEach((x, i) => { if (x == null) return; const e = rate.get(x) || [0, 0]; e[0] += y[i]; e[1]++; rate.set(x, e); }); const sc = c.v.map(x => x == null ? null : rate.get(x)[0] / rate.get(x)[1]); r.auc = St().auc(sc, y); r.aucAbs = r.auc; r.dir = '·'; } }
        else { if (numeric(c)) { const pr = St().pearson(c.v, y); r.r = pr.r; r.rho = St().spearman(c.v, y).r; r.p = St().rP(pr.r, pr.n); } else { r.eta = St().eta(codesOf(c), y); const g = new Map(); c.v.forEach((x, i) => { if (x != null && St().ok(y[i])) (g.get(x) || g.set(x, []).get(x)).push(y[i]); }); r.p = St().anova([...g.values()]).p; } }
      } return r; });
    // BH across everything we tested
    const tested = rows.filter(r => r.p != null && isFinite(r.p)), q = St().bh(tested.map(r => r.p)); tested.forEach((r, i) => r.q = q[i]);
    // pairwise among numeric for redundancy and VIF
    const num = rows.filter(r => numeric(r.c) && r.pr.uniq > 1), M = num.map(() => new Array(num.length).fill(0));
    for (let i = 0; i < num.length; i++) for (let j = i; j < num.length; j++) { const v = i === j ? 1 : St().pearson(num[i].c.v, num[j].c.v).r; M[i][j] = M[j][i] = isFinite(v) ? v : 0; }
    num.forEach((r, i) => { let b = -1, bv = 0; M[i].forEach((v, j) => { if (j !== i && Math.abs(v) > Math.abs(bv)) { bv = v; b = j; } }); r.maxr = bv; r.maxWith = b >= 0 ? num[b].name : null; });
    const strength = r => r.aucAbs != null ? r.aucAbs - .5 : r.r != null ? Math.abs(r.r) : r.eta != null ? r.eta : 0;
    // flags and auto decisions
    rows.forEach(r => { const f = [], c = r.c, p = r.pr; let auto = 'keep', why = 'carries signal';
      const sig = r.q != null && r.q < .05;
      if (c.after) f.push(['leak', c.leakyOp ? 'computed with the label' : 'recorded after the outcome']);
      if (r.aucAbs > .93 || (r.r != null && Math.abs(r.r) > .95)) f.push(['leak?', 'too predictive on its own']);
      if (c.type === 'id' || (c.type === 'cat' && p.uniq > .9 * n)) f.push(['id', 'identifier']);
      if (c.type === 'ts') f.push(['raw time', 'raw timestamp']);
      if (p.topShare > .995) f.push(['constant', `${(p.topShare * 100).toFixed(1)}% one value`]);
      if (p.miss > .6) f.push(['missing', `${(p.miss * 100).toFixed(0)}% missing`]); else if (p.miss > .2) f.push(['gaps', `${(p.miss * 100).toFixed(0)}% missing`]);
      if (c.type === 'num' && Math.abs(p.skew) > 2) f.push(['skewed', `skew ${p.skew.toFixed(1)}`]);
      if (r.mi != null && numeric(c) && c.type === 'num' && ybin && r.aucAbs < .56 && r.mi > .012) f.push(['nonlinear', 'information without rank order']);
      if (r.maxr != null && Math.abs(r.maxr) > .95) f.push(['redundant', `r ${r.maxr.toFixed(3)} with ${r.maxWith}`]);
      if (d.kind === 'ts' && c.type === 'num' && T && T.type === 'num') { const idx = c.v.map((_, i) => i), tr = St().pearson(idx, c.v).r, rd = St().pearson(St().diff(c.v), St().diff(T.v)); r.rdiff = rd.r; r.pdiff = St().rP(rd.r, rd.n);
        if (Math.abs(tr) > .8) f.push(['trend', `r ${tr.toFixed(2)} with time`]); r.trendOnly = Math.abs(tr) > .8 && Math.abs(r.r || 0) > .2 && (Math.abs(rd.r) < .1 || r.pdiff > .05); }
      const up = upstream(c.src); if (up.length) f.push(['upstream', up.map(s => `${s.id} ${Math.round(s.conf * 100)}%`).join(', ')]);
      if (c.after) { auto = 'drop'; why = c.leakyOp ? 'uses the label of its own row' : 'only known after the outcome: a leak'; }
      else if (f.some(x => x[0] === 'leak?')) { auto = 'drop'; why = 'suspiciously predictive; check how it is computed'; }
      else if (f.some(x => x[0] === 'id')) { auto = 'drop'; why = 'an identifier: memorises rows, does not generalise'; }
      else if (c.type === 'ts') { auto = 'drop'; why = 'raw timestamp: engineer an age or date part instead'; }
      else if (c.type === 'text') { auto = 'drop'; why = 'free text'; }
      else if (p.topShare > .995) { auto = 'drop'; why = 'constant or nearly constant'; }
      else if (p.miss > .6) { auto = 'drop'; why = `${(p.miss * 100).toFixed(0)}% missing${r.mi > .01 ? '; the missingness itself is informative, try is_missing()' : ''}`; }
      else if (r.trendOnly) { auto = 'drop'; why = `correlated only through a shared trend: after differencing r ${r.rdiff.toFixed(2)}`; }
      else if (T && !sig && (r.mi == null || r.mi < .006)) { auto = 'drop'; why = `no detectable signal (BH q ${r.q != null ? r.q.toFixed(2) : '–'})`; }
      r.flags = f; r.auto = auto; r.why = why; r.s = strength(r); });
    // redundancy: within each |r|>.95 group keep the strongest
    const kept = () => rows.filter(r => decide(d, r) === 'keep');
    num.forEach((r, i) => { if (r.auto !== 'keep') return; M[i].forEach((v, j) => { const o = num[j]; if (j === i || Math.abs(v) <= .95 || o.auto !== 'keep') return; const loser = (o.s > r.s || (o.s === r.s && o.name < r.name)) ? r : o, win = loser === r ? o : r; if (loser.auto === 'keep') { loser.auto = 'drop'; loser.why = `duplicates ${win.name} (r ${v.toFixed(3)}), which carries more signal`; } }); });
    // VIF among kept numeric
    const kn = num.filter(r => decide(d, r) === 'keep'), idx = kn.map(r => num.indexOf(r)), R = idx.map(i => idx.map(j => M[i][j] + (i === j ? 1e-6 : 0))), inv = kn.length > 1 ? St().inv(R) : null;
    kn.forEach((r, k) => r.vif = inv ? inv[k][k] : 1);
    const out = { d, T, t, y, ybin, rows, num, M, kept, n }; cache.set(key, out); return out;
  }
  const upSig = () => { const D = G.DataSim; return D && D.M ? D.M.sources.filter(s => s.conf < .9 || s.paused).map(s => s.id).join(',') : ''; };
  function upstream(src) { const D = G.DataSim; if (!D || !D.M) return []; return (src || []).map(id => D.M.sources.find(s => s.id === id)).filter(s => s && (s.conf < .9 || s.paused)); }
  const decide = (d, r) => { const x = (W.dec[d.id] || {})[r.name]; return x === 'keep' || x === 'drop' ? x : r.auto; };
  const selected = dsId => { const A = analyze(dsId); return A.rows.filter(r => decide(A.d, r) === 'keep' && ['num', 'bin', 'cat'].includes(r.type)).map(r => r.name); };

  // ------------------------------------------------------------------ design matrix and model check
  function design(d, names, rowsIdx, fit) { const C = cols(d), parts = [];
    for (const nm of names) { const c = C.by[nm]; if (!c) continue;
      if (c.type === 'cat') { const lv = fit[nm + ':lv'] || (fit[nm + ':lv'] = (() => { const m = new Map(); rowsIdx.forEach(i => { const x = c.v[i]; if (x != null) m.set(x, (m.get(x) || 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 9).map(e => e[0]).slice(1); })()); lv.forEach(l => parts.push({ name: `${nm}=${l}`, of: nm, get: i => c.v[i] === l ? 1 : 0 })); }
      else { const st = fit[nm] || (fit[nm] = (() => { const v = rowsIdx.map(i => c.v[i]).filter(St().ok), m = St().mean(v), med = St().median(v), s = St().sd(v) || 1, miss = 1 - v.length / rowsIdx.length; return { m, med: isFinite(med) ? med : 0, s, miss }; })());
        parts.push({ name: nm, of: nm, get: i => { const x = c.v[i]; return ((St().ok(x) ? x : st.med) - st.m) / st.s; } }); if (st.miss > .05) parts.push({ name: `${nm}·missing`, of: nm, get: i => St().ok(c.v[i]) ? 0 : 1 }); } }
    return parts; }
  function evaluate(dsId, names, o = {}) {
    getW(); const d = ds(dsId), C = cols(d), t = tgt(d), T = t && C.by[t]; if (!T || !names.length) return null;
    const key = 'ev:' + d.id + ':' + t + ':' + names.join('|') + ':' + JSON.stringify(W.eng[d.id] || []) + ':' + (o.k || 5) + (o.full ? 'f' : ''); if (cache.has(key)) return cache.get(key);
    const bin = T.type === 'bin', ok = [...Array(d.n).keys()].filter(i => St().ok(T.v[i])), y = T.v, K = o.k || 5;
    const foldOf = d.kind === 'ts' ? (() => { const f = new Array(d.n).fill(-1), start = Math.floor(ok.length * .4), sz = Math.floor((ok.length - start) / K); ok.forEach((i, r) => f[i] = r < start ? -1 : Math.min(K - 1, Math.floor((r - start) / sz))); return f; })() : St().folds(y.map(v => v === 1 ? 1 : 0), K, 3);
    const res = [], oof = new Array(d.n).fill(null); let trainM = [], lastParts = null, lastModel = null;
    for (let f = 0; f < K; f++) { const tr = ok.filter(i => d.kind === 'ts' ? (foldOf[i] < f && foldOf[i] >= -1 && (foldOf[i] === -1 || foldOf[i] < f)) : foldOf[i] !== f), te = ok.filter(i => foldOf[i] === f); if (tr.length < 20 || te.length < 5) continue;
      const fit = {}, parts = design(d, names, tr, fit), X = idx => idx.map(i => parts.map(p => p.get(i)));
      if (bin) { const m = St().logit(X(tr), tr.map(i => y[i]), { iter: 10, lambda: .02 }), pr = m.predict(X(te)), ptr = m.predict(X(tr)); te.forEach((i, k) => oof[i] = pr[k]); res.push({ auc: St().auc(pr, te.map(i => y[i])), ll: St().logloss(pr, te.map(i => y[i])) }); trainM.push(St().auc(ptr, tr.map(i => y[i]))); lastParts = parts; lastModel = m; }
      else { const fitm = St().ols(X(tr), tr.map(i => y[i])); if (!fitm) continue; const pr = X(te).map(r => fitm.beta[0] + r.reduce((a, v, j) => a + v * fitm.beta[j + 1], 0)), yt = te.map(i => y[i]), my = St().mean(tr.map(i => y[i])); te.forEach((i, k) => oof[i] = pr[k]);
        const sse = yt.reduce((a, v, k) => a + (v - pr[k]) ** 2, 0), sst = yt.reduce((a, v) => a + (v - my) ** 2, 0); res.push({ r2: 1 - sse / sst, rmse: Math.sqrt(sse / yt.length) }); trainM.push(fitm.r2); lastParts = parts; lastModel = { w: fitm.beta }; } }
    if (!res.length) return null; const mk = bin ? 'auc' : 'r2', vals = res.map(r => r[mk]);
    const out = { metric: mk, mean: St().mean(vals), sd: St().sd(vals) || 0, folds: vals, train: St().mean(trainM), ll: bin ? St().mean(res.map(r => r.ll)) : null, rmse: bin ? null : St().mean(res.map(r => r.rmse)), names, k: K, ts: d.kind === 'ts',
      roc: bin ? St().roc(oof, y) : null, oof, coefs: lastParts ? lastParts.map((p, j) => [p.name, lastModel.w[j + 1], p.of]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])) : [], p: lastParts ? lastParts.length : 0 };
    cache.set(key, out); return out;
  }
  // permutation importance on the out-of-fold predictions' last split
  function importance(dsId, names) { const d = ds(dsId), key = 'imp:' + d.id + ':' + names.join('|') + JSON.stringify(W.eng[d.id] || []); if (cache.has(key)) return cache.get(key);
    const C = cols(d), T = C.by[tgt(d)], y = T.v, bin = T.type === 'bin', ok = [...Array(d.n).keys()].filter(i => St().ok(y[i])), cut = Math.floor(ok.length * .7), rnd = St().rng(5);
    const order = d.kind === 'ts' ? ok : [...ok].sort(() => rnd() - .5), tr = order.slice(0, cut), te = order.slice(cut), fit = {}, parts = design(d, names, tr, fit), X = idx => idx.map(i => parts.map(p => p.get(i)));
    const score = Z => { if (bin) { return St().auc(m.predict(Z), te.map(i => y[i])); } const pr = Z.map(r => m.w[0] + r.reduce((a, v, j) => a + v * m.w[j + 1], 0)), yt = te.map(i => y[i]), my = St().mean(yt); return 1 - yt.reduce((a, v, k) => a + (v - pr[k]) ** 2, 0) / yt.reduce((a, v) => a + (v - my) ** 2, 0); };
    const m = bin ? St().logit(X(tr), tr.map(i => y[i]), { iter: 10, lambda: .02 }) : (() => { const o = St().ols(X(tr), tr.map(i => y[i])); return { w: o.beta }; })(), Xte = X(te), base = score(Xte);
    const out = names.map(nm => { const cols_ = parts.map((p, j) => p.of === nm ? j : -1).filter(j => j >= 0), drops = []; for (let rep = 0; rep < 3; rep++) { const perm = [...te.keys()].sort(() => rnd() - .5), Z = Xte.map((r, k) => r.map((v, j) => cols_.includes(j) ? Xte[perm[k]][j] : v)); drops.push(base - score(Z)); } return [nm, St().mean(drops), St().sd(drops) || 0]; }).sort((a, b) => b[1] - a[1]);
    const r = { base, list: out }; cache.set(key, r); return r; }
  // greedy forward selection, one step at a time so the UI stays responsive
  function forwardStep(dsId, state) { const A = analyze(dsId), pool = A.rows.filter(r => ['num', 'bin', 'cat'].includes(r.type) && !r.c.after && !r.flags.some(f => f[0] === 'id' || f[0] === 'leak?')).map(r => r.name).filter(nm => !state.chosen.includes(nm));
    let best = null; for (const nm of pool) { const e = evaluate(dsId, [...state.chosen, nm], { k: 3 }); if (e && (!best || e.mean > best.m)) best = { nm, m: e.mean, sd: e.sd }; }
    if (!best || (state.steps.length && best.m - state.steps[state.steps.length - 1].m < .002) || state.chosen.length >= 14) { state.done = true; return state; }
    state.chosen.push(best.nm); state.steps.push({ add: best.nm, m: best.m, sd: best.sd }); return state; }

  // ------------------------------------------------------------------ registry
  function snapshot(dsId, by, note, names) { const d = ds(dsId), feats = names || selected(dsId), e = evaluate(dsId, feats), used = (W.eng[d.id] || []).filter(x => feats.includes(engName(x)));
    const v = W.sets.filter(s => s.ds === d.id).reduce((a, s) => Math.max(a, s.v), 0) + 1, set = { id: d.id + '@v' + v, v, ds: d.id, table: d.table, target: tgt(d), features: feats, recipes: used.map(x => ({ ...x, name: engName(x) })), metric: e ? { name: e.metric, mean: +e.mean.toFixed(4), sd: +e.sd.toFixed(4), train: +e.train.toFixed(4), k: e.k } : null, at: new Date().toISOString(), by: by || 'you', note: note || '' };
    W.sets.push(set); save(); return set; }
  const prodSet = dsId => W.sets.find(s => s.id === W.prod[dsId || W.ds]);
  function promote(id, by) { const s = W.sets.find(x => x.id === id); if (!s) return null; const prev = W.prod[s.ds]; W.prod[s.ds] = s.id; say(by || 'you', `promoted ${s.id} to production${prev ? ` (was ${prev})` : ''}`); save(); return prev; }
  function ensureProd() { getW(); if (!W.prod.customers) { const s = snapshot('customers', 'bootstrap', 'Initial set from the automatic decisions'); W.prod.customers = s.id; save(); } }
  function spec(s) { // feature-view style export
    const d = ds(s.ds), C = cols(d); return { kind: 'FeatureSet', name: s.id, version: s.v, source: s.table, entity: d.unit, target: s.target, features: s.features.map(nm => { const c = C.by[nm] || {}; return { name: nm, dtype: c.type === 'cat' ? 'string' : c.type === 'bin' ? 'bool' : 'float64', lineage: c.src, transform: c.eng ? { op: c.eng.op, inputs: [c.eng.a, c.eng.b].filter(Boolean), k: c.eng.k } : null }; }),
      validation: s.metric, created: s.at, created_by: s.by, note: s.note, serving: { fallback_sources: Object.keys(W.fallback).filter(k => W.fallback[k]) } }; }
  function flagsOfSet(s) { const A = analyze(s.ds), out = []; s.features.forEach(nm => { const r = A.rows.find(x => x.name === nm); if (!r) return out.push([nm, 'missing', 'no longer in the dataset']); r.flags.filter(f => ['leak', 'leak?', 'id', 'constant'].includes(f[0]) || (f[0] === 'redundant' && s.features.includes(r.maxWith) && Math.abs(r.maxr) > .98 && r.s <= (A.rows.find(x => x.name === r.maxWith) || {}).s)).forEach(f => out.push([nm, f[0], f[0] === 'redundant' ? `r ${r.maxr.toFixed(3)} with ${r.maxWith}, also in the set` : f[1]])); }); return out; }

  // ------------------------------------------------------------------ notebook
  function note(entry) { getW(); entry.id = 'EXP-' + String(++W.nbSeq).padStart(4, '0'); entry.at = new Date().toISOString(); if (W.prereg && entry.kind === 'test' && W.prereg.test === entry.test) { entry.prereg = W.prereg; W.prereg = null; } W.nb.unshift(entry); if (W.nb.length > 200) W.nb.length = 200; save(); return entry; }

  // ------------------------------------------------------------------ actions (also the agents' entry point)
  function act(id, arg) { getW(); const p = id.split(':'), who = (G.DataSim && G.DataSim.M && G.DataSim.M.actor) || 'you'; let r = null;
    const dsId = W.ds;
    switch (p[1]) {
      case 'ds': W.ds = arg || 'customers'; break;
      case 'target': W.target[W.ds] = arg || null; break;
      case 'dec': { const d = W.dec[p[3] || W.ds] = W.dec[p[3] || W.ds] || {}; if (!arg || arg === 'auto') delete d[p[2]]; else d[p[2]] = arg; say(who, `${p[2]} → ${arg || 'auto'}`); break; }
      case 'decreset': W.dec[W.ds] = {}; say(who, 'all decisions back to automatic'); break;
      case 'eng': { const e = typeof arg === 'string' ? JSON.parse(arg) : arg; if (!OPS[e.op]) break; (W.eng[W.ds] = W.eng[W.ds] || []); const nm = engName(e); if (!W.eng[W.ds].some(x => engName(x) === nm)) { W.eng[W.ds].push(e); say(who, `engineered ${nm}`); } r = nm; break; }
      case 'uneng': W.eng[W.ds] = (W.eng[W.ds] || []).filter(x => engName(x) !== arg); if (W.dec[W.ds]) delete W.dec[W.ds][arg]; break;
      case 'save': r = snapshot(p[2] || W.ds, who, arg); say(who, `saved ${r.id}`); break;
      case 'promote': r = promote(arg, who); break;
      case 'load': { const s = W.sets.find(x => x.id === arg); if (!s) break; W.ds = s.ds; W.eng[s.ds] = s.recipes.map(x => ({ op: x.op, a: x.a, b: x.b, k: x.k })); const A = analyze(s.ds); W.dec[s.ds] = {}; A.rows.forEach(row => { const want = s.features.includes(row.name) ? 'keep' : 'drop'; if (decide(A.d, row) !== want) W.dec[s.ds][row.name] = want; }); say(who, `loaded ${s.id} into the editor`); break; }
      case 'fixprod': { const cur = prodSet(p[2]); if (!cur) break; const drop = typeof arg === 'string' ? JSON.parse(arg) : arg, feats = cur.features.filter(f => !drop.includes(f)); const s = snapshot(cur.ds, who, `${cur.id} without ${drop.join(', ')}`, feats); promote(s.id, who); r = s; break; }
      case 'ship': { const names = typeof arg === 'string' ? JSON.parse(arg) : arg, base = prodSet(p[2]) || { features: [] }; const s = snapshot(p[2] || 'customers', who, `added ${names.join(', ')}`, [...new Set([...base.features, ...names])]); promote(s.id, who); r = s; break; }
      case 'fallback': W.fallback[p[2]] = arg === 'on' || arg === true; say(who, `serving fallback for ${p[2]} ${W.fallback[p[2]] ? 'on (last good snapshot)' : 'off'}`); break;
      case 'note': r = note(typeof arg === 'string' ? JSON.parse(arg) : arg); break;
      case 'unnote': W.nb = W.nb.filter(x => x.id !== arg); break;
      case 'prereg': W.prereg = arg ? (typeof arg === 'string' ? JSON.parse(arg) : arg) : null; break;
      case 'tested': W.tests = (W.tests || 0) + 1; break;
      case 'reset': { const nb = W.nb; W = fresh(); W.nb = nb; cache.clear(); ensureProd(); break; }
    }
    save(); if (G.DataSim && G.DataSim.log && !/^(ds|target|note|tested|prereg|unnote)$/.test(p[1]) && who !== 'you') G.DataSim.log('features', 'info', `[${who}] ${id.replace(/^feat:/, '')}${arg && typeof arg === 'string' && arg.length < 80 ? ' ' + arg : ''}`);
    void dsId; return r; }

  G.DataFeat = { get W() { return getW(); }, ds, datasets, cols, analyze, evaluate, importance, forwardStep, selected, decide: (d, r) => (getW(), decide(d, r)), tgt: d => (getW(), tgt(d)), OPS, engName, act, prodSet: id => (getW(), prodSet(id)), ensureProd, spec, flagsOfSet, upstream, numeric, codesOf, save, clearCache: () => cache.clear(), TODAY };
  if (typeof module !== 'undefined') module.exports = G.DataFeat;
})();
