'use strict';
// Amateur radio: solar & band conditions (N0NBH / HamQSL), VHF outlook (NOAA) and ham news feeds.
// Ported from Ham Radio Banner (github.com/KD2YFY/HamRadioBanner, android/core).
const { request, cached } = require('./net');

// KD2YFY.net keeps an edge-cached copy (kinder to HamQSL); HamQSL itself is the fallback.
const SOLAR_URLS = ['https://kd2yfy.net/api/hamqsl', 'https://www.hamqsl.com/solarxml.php'];
const AURORA_URL = 'https://kd2yfy.net/api/aurora';
const KP_FORECAST_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
const HF_GROUPS = ['80m-40m', '30m-20m', '17m-15m', '12m-10m'];
const ES_ITEMS = [['6m', '6m Es EU'], ['4m', '4m Es EU'], ['2m_na', '2m Es NA'], ['2m_eu', '2m Es EU'], ['aurora', 'Aurora']];
const DEFAULT_FEEDS = 'ARRL | https://www.arrl.org/arrl.rss\nNewsline | https://www.arnewsline.org\nDX-World | https://www.dx-world.net';

const solarCache = cached(15 * 60 * 1000);
const vhfCache = cached(15 * 60 * 1000);
const feedCache = cached(30 * 60 * 1000);

// ---- tiny XML helpers (the feeds we read are simple and flat)
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescape = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m));
const tagText = (xml, tag) => { const m = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i').exec(xml); return m ? unescape(m[1]).trim() : ''; };
const attr = (tag, name) => { const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag); return m ? unescape(m[2] ?? m[3]) : ''; };

function parseSolar(xml) {
  xml = String(xml);
  const m = /<solardata\b[^>]*>([\s\S]*?)<\/solardata>/i.exec(xml);
  if (!m) throw new Error('not a HamQSL report');
  const d = m[1];
  const t = (tag) => tagText(d, tag);
  const num = (tag) => { const v = parseFloat(t(tag)); return isFinite(v) ? v : null; };
  const solar = [];
  const add = (label, value, rating) => solar.push({ label, value, rating });
  let v;
  if ((v = num('solarflux')) != null) add('SFI', String(Math.trunc(v)), v >= 120 ? 'good' : v >= 90 ? 'fair' : 'poor');
  if (t('sunspots')) add('SSN', t('sunspots'), 'plain');
  if ((v = num('aindex')) != null) add('A', String(Math.trunc(v)), v < 10 ? 'good' : v < 30 ? 'fair' : 'poor');
  if ((v = num('kindex')) != null) add('K', String(Math.trunc(v)), v <= 2 ? 'good' : v <= 4 ? 'fair' : 'poor');
  if (t('xray')) { const x = t('xray'); add('X-ray', x, 'AB'.includes(x[0]) ? 'good' : x[0] === 'C' ? 'fair' : 'poor'); }
  if ((v = num('solarwind')) != null) add('Wind', `${Math.trunc(v)} km/s`, v < 500 ? 'good' : v < 700 ? 'fair' : 'poor');
  if ((v = num('magneticfield')) != null) add('Bz', `${v >= 0 ? '+' : ''}${v.toFixed(1)}`, v > -5 ? 'good' : v > -10 ? 'fair' : 'poor');
  if (t('geomagfield')) {
    const g = t('geomagfield').toUpperCase();
    add('Geomag', g.charAt(0) + g.slice(1).toLowerCase(), g.includes('STORM') ? 'poor' : g.includes('ACTIVE') || g.includes('UNSET') ? 'fair' : 'good');
  }
  if (t('signalnoise')) add('Noise', t('signalnoise'), 'plain');

  const rate = (s) => ({ good: 'good', fair: 'fair', poor: 'poor' }[String(s).toLowerCase()] || 'dim');
  const bands = new Map();
  for (const b of d.matchAll(/<band\b([^>]*)>([\s\S]*?)<\/band>/gi)) {
    const name = attr(b[1], 'name').toLowerCase();
    if (!name) continue;
    if (!bands.has(name)) bands.set(name, {});
    bands.get(name)[attr(b[1], 'time').toLowerCase()] = unescape(b[2]).trim();
  }
  const hf = [...bands].map(([name, times]) => {
    const day = times.day || '?', night = times.night || '?';
    return { key: name, day: { value: day, rating: rate(day) }, night: { value: night, rating: rate(night) } };
  });

  const NAMES = { 'vhf-aurora|northern_hemi': 'aurora', 'e-skip|north_america': '2m_na', 'e-skip|europe': '2m_eu', 'e-skip|europe_6m': '6m', 'e-skip|europe_4m': '4m' };
  const labels = Object.fromEntries(ES_ITEMS);
  const es = {};
  for (const p of d.matchAll(/<phenomenon\b([^>]*)>([\s\S]*?)<\/phenomenon>/gi)) {
    const key = NAMES[`${attr(p[1], 'name').toLowerCase()}|${attr(p[1], 'location').toLowerCase()}`];
    if (!key) continue;
    const value = unescape(p[2]).trim();
    const open = value && !value.toLowerCase().includes('closed');
    es[key] = { label: labels[key], value: open ? value : 'Closed', rating: open ? 'good' : 'dim' };
  }
  return { solar, hf, es, updated: t('updated'), sfi: num('solarflux'), kIndex: num('kindex'), wind: num('solarwind') };
}

async function fetchSolar() {
  return solarCache('solar', async () => {
    let last;
    for (const url of SOLAR_URLS) {
      try {
        const r = await request(url, { timeout: 10000, maxBytes: 1e6, insecure: false });
        if (r.status < 400) return parseSolar(r.body.toString('utf8'));
        last = new Error(`HTTP ${r.status} from ${new URL(url).host}`);
      } catch (e) { last = e; }
    }
    throw last || new Error('no solar data');
  });
}

// ---- VHF outlook (same rules as KD2YFY.net/solar and the banner)
function sunElevation(date, lat, lon) {
  const rad = Math.PI / 180;
  const d = date.getTime() / 86400000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) / rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = (gmst * 15 + lon - ra) * rad;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
}

function vhfStatus({ k, sfi, wind, bz30, north, kpForecast, isDay, now }) {
  const kk = k ?? 0, bz = bz30 ?? Infinity, n = north ?? -1, fc = kpForecast ?? 0;
  if (kk >= 6 || n >= 20 || (kk >= 5 && bz <= -10)) return ['AURORA LIKELY - beam north on 6m/2m', 'aurora'];
  if (kk >= 5 || n >= 5 || bz <= -8 || (bz <= -5 && (wind ?? 0) >= 500) || fc >= 6) return ['AURORA WATCH - monitor 6m/2m to the north', 'aurora-watch'];
  const m = now.getUTCMonth() + 1, day = now.getUTCDate();
  if ((m >= 9 || m <= 4) && (sfi ?? 0) >= 150 && isDay) return ['POSSIBLE 6M F2 - check 50.313 FT8', 'good'];
  if (m >= 5 && m <= 8) return ['E-SKIP SEASON - watch 6m & 10m', 'es-season'];
  if ((m === 12 && day >= 15) || (m === 1 && day <= 15)) return ['FLAT / TROPO - winter Es peak, short 6m openings', 'dim'];
  return ['FLAT / TROPO', 'dim'];
}

async function kpForecastMax(now) {
  const r = await request(KP_FORECAST_URL, { timeout: 10000, maxBytes: 2e6, insecure: false });
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  const arr = JSON.parse(r.body.toString('utf8'));
  let rows = arr;
  if (Array.isArray(arr[0])) { const h = arr[0].map((x) => String(x).toLowerCase()); rows = arr.slice(1).map((row) => Object.fromEntries(h.map((k, i) => [k, row[i]]))); }
  else rows = arr.map((o) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k.toLowerCase(), x])));
  let best = null;
  for (const row of rows) {
    if (String(row.observed) !== 'predicted') continue;
    const kp = parseFloat(row.kp);
    const t = new Date(String(row.time_tag || '').slice(0, 19).replace(' ', 'T') + 'Z');
    if (!isFinite(kp) || isNaN(t)) continue;
    if (t < now - 3 * 3600e3 || t > +now + 24 * 3600e3) continue;
    if (!best || kp > best.kp) best = { kp, at: t };
  }
  return best;
}

async function vhfOutlook(report, lat, lon) {
  const hasPlace = isFinite(lat) && isFinite(lon) && lat !== null && lon !== null;
  const key = hasPlace ? `${(+lat).toFixed(1)},${(+lon).toFixed(1)}` : '-';
  const extra = await vhfCache(key, async () => {
    const out = { bz30: null, north: null, fc: null };
    await Promise.allSettled([
      (async () => {
        const q = hasPlace ? `?lat=${(+lat).toFixed(1)}&lon=${(+lon).toFixed(1)}` : '';
        const r = await request(AURORA_URL + q, { timeout: 10000, maxBytes: 1e6, insecure: false });
        if (r.status >= 400) return;
        const a = JSON.parse(r.body.toString('utf8'));
        if (a.bz30 && a.bz30.avg != null) out.bz30 = +a.bz30.avg;
        if (a.aurora && a.aurora.north != null) out.north = +a.aurora.north;
      })(),
      (async () => { out.fc = await kpForecastMax(new Date()); })(),
    ]);
    return out;
  });
  const now = new Date();
  const isDay = hasPlace ? sunElevation(now, +lat, +lon) > 0 : now.getUTCHours() >= 6 && now.getUTCHours() <= 17;
  const [text, rating] = vhfStatus({ k: report.kIndex, sfi: report.sfi, wind: report.wind, bz30: extra.bz30, north: extra.north, kpForecast: extra.fc && extra.fc.kp, isDay, now });
  const detail = [
    report.kIndex != null ? `Kp ${report.kIndex.toFixed(1)}` : null,
    extra.bz30 != null ? `Bz 30m avg ${extra.bz30 >= 0 ? '+' : ''}${extra.bz30.toFixed(1)} nT` : null,
    extra.north != null ? `Aurora N ${Math.trunc(extra.north)}%` : null,
    extra.fc ? `Kp fcst max ${extra.fc.kp.toFixed(1)} @ ${String(extra.fc.at.getUTCHours()).padStart(2, '0')}Z` : null,
  ].filter(Boolean).join(' · ');
  return { text, rating, detail };
}

// ---- news feeds
function parseFeedLines(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).slice(0, 12).map((line) => {
    const i = line.lastIndexOf('|');
    const name = i >= 0 ? line.slice(0, i).trim() : '';
    let url = (i >= 0 ? line.slice(i + 1) : line).trim();
    if (!url.includes('://')) url = 'https://' + url;
    return { name, url };
  }).filter((f) => /^https?:\/\//i.test(f.url));
}
const clean = (s) => { const p = unescape(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); return p.length <= 160 ? p : p.slice(0, 157).trimEnd() + '…'; };
const absUrl = (u, base) => { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.toString() : ''; } catch { return ''; } };

async function fetchFeed(url, max) {
  const get = (u) => request(u, { timeout: 10000, maxBytes: 3e6, headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' } });
  let r = await get(url);
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  let body = r.body.toString('utf8');
  const head = body.slice(0, 2048).trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.includes('<html')) {
    // A website's homepage: follow its <link rel="alternate" type="application/rss+xml">
    const tag = (body.match(/<link\b[^>]*>/gi) || []).find((x) => /rel=["']?alternate/i.test(x) && /(rss|atom)\+xml/i.test(x));
    if (!tag) throw new Error('no news feed found on that page');
    const href = absUrl(attr(tag, 'href'), r.url);
    if (!href) throw new Error('no news feed found on that page');
    r = await get(href);
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    body = r.body.toString('utf8');
  }
  const ch = /<(channel|feed)\b[^>]*>([\s\S]*?)(<item\b|<entry\b|<\/channel>|<\/feed>)/i.exec(body);
  const title = ch ? clean(tagText(ch[2], 'title')) : '';
  const items = [];
  for (const it of body.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const x = it[2];
    const t = clean(tagText(x, 'title'));
    let link = '';
    for (const l of x.matchAll(/<link\b([^>]*?)(\/>|>([\s\S]*?)<\/link>)/gi)) {
      const href = attr(l[1], 'href');
      const rel = attr(l[1], 'rel') || 'alternate';
      if (href && rel === 'alternate') { link = href; break; }
      if (l[3] && l[3].trim()) { link = unescape(l[3]).trim(); break; }
    }
    if (!link) { const g = /<guid\b([^>]*)>([\s\S]*?)<\/guid>/i.exec(x); if (g && attr(g[1], 'isPermaLink') !== 'false') link = unescape(g[2]).trim(); }
    link = link ? absUrl(link, r.url) : '';
    if (t) items.push({ title: t, link });
    if (items.length >= max) break;
  }
  if (!items.length && !/<(rss|feed|rdf:RDF)\b/i.test(body)) throw new Error('not an RSS or Atom feed');
  return { title, items };
}

async function fetchNews(feedText, perFeed = 5) {
  const feeds = parseFeedLines(feedText);
  const lists = [], errors = [];
  await Promise.all(feeds.map(async (f, idx) => {
    let label = f.name || f.url.replace(/^\w+:\/\//, '').split('/')[0].replace(/^www\./, '');
    try {
      const { title, items } = await feedCache(`${f.url}|${perFeed}`, () => fetchFeed(f.url, perFeed));
      if (!f.name && title) label = title.split(/ - | \| /)[0].slice(0, 24);
      if (items.length) lists[idx] = { label, items }; else errors.push(`${label}: no headlines`);
    } catch { errors.push(`${label}: couldn't load`); }
  }));
  // Take turns between feeds so sources mix
  const present = lists.filter(Boolean);
  const out = [];
  const longest = Math.max(0, ...present.map((l) => l.items.length));
  for (let i = 0; i < longest; i++) for (const l of present) if (i < l.items.length) out.push({ source: l.label, ...l.items[i] });
  return { headlines: out, errors };
}

async function report(cfg, lat, lon) {
  const out = { solar: null, vhf: null, news: null, error: null };
  try {
    out.solar = await fetchSolar();
    if (cfg.vhf !== false) out.vhf = await vhfOutlook(out.solar, lat, lon);
  } catch (e) { out.error = `Solar data unavailable: ${e.message}`; }
  if (cfg.news) out.news = await fetchNews(cfg.feeds || DEFAULT_FEEDS, Math.min(10, Math.max(1, +cfg.newsItems || 5)));
  return out;
}

module.exports = { report, parseSolar, vhfStatus, sunElevation, parseFeedLines, fetchFeed, fetchNews, HF_GROUPS, ES_ITEMS, DEFAULT_FEEDS, SOLAR_URLS };
