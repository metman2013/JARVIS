'use strict';
// Push notifications: phones/computers that installed the dashboard subscribe per page, and a
// background monitor alerts them when an app or service goes down (and when it's back).
// Delivery goes through the browser vendor's push service (Google for Chrome on Android), so alerts
// arrive even when the phone is away from home; only names and a short reason are sent.
const fs = require('fs');
const path = require('path');
const webpush = require('web-push');

const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const KEYS_FILE = path.join(DATA, '.vapid.json');
const SUBS_FILE = path.join(DATA, 'push.json');
const CONTACT = process.env.PUSH_CONTACT || 'https://github.com/metman2013/jarvis';

// ---------- keys (made once, kept in the data volume)
let keys;
function vapid() {
  if (keys) return keys;
  try { keys = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8')); } catch {}
  if (!keys || !keys.publicKey) {
    keys = webpush.generateVAPIDKeys();
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(KEYS_FILE, JSON.stringify(keys), { mode: 0o600 });
  }
  webpush.setVapidDetails(CONTACT, keys.publicKey, keys.privateKey);
  return keys;
}
const publicKey = () => vapid().publicKey;

// ---------- subscriptions: [{ slug, endpoint, keys, label, prefs, created }]
let subs = null;
function load() {
  if (subs) return subs;
  try { subs = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8')); } catch { subs = []; }
  if (!Array.isArray(subs)) subs = [];
  return subs;
}
function persist() {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = `${SUBS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(subs, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, SUBS_FILE);
}
const DEFAULT_PREFS = { apps: true, services: true, recovered: true, notices: 'important' };
function subscribe(slug, sub, label, prefs) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw new Error('invalid subscription');
  load();
  const i = subs.findIndex((x) => x.endpoint === sub.endpoint && x.slug === slug);
  const entry = {
    slug, endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
    label: String(label || 'Device').slice(0, 60), prefs: { ...DEFAULT_PREFS, ...(prefs || {}) },
    created: i >= 0 ? subs[i].created : new Date().toISOString(),
  };
  if (i >= 0) subs[i] = entry; else subs.push(entry);
  persist();
  return entry;
}
function unsubscribe(slug, endpoint) {
  load();
  const before = subs.length;
  subs = subs.filter((x) => !(x.slug === slug && x.endpoint === endpoint));
  if (subs.length !== before) persist();
  return before !== subs.length;
}
const forPage = (slug) => load().filter((x) => x.slug === slug);
const find = (slug, endpoint) => load().find((x) => x.slug === slug && x.endpoint === endpoint);
// When a page is renamed or deleted
function renamePage(oldSlug, newSlug) { load(); let n = 0; for (const x of subs) if (x.slug === oldSlug) { x.slug = newSlug; n++; } if (n) persist(); }
function dropPage(slug) { load(); const b = subs.length; subs = subs.filter((x) => x.slug !== slug); if (b !== subs.length) persist(); }

async function send(sub, payload) {
  vapid();
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload), { TTL: 6 * 3600, urgency: 'high', timeout: 10000 });
    return true;
  } catch (e) {
    // Gone: the device unsubscribed or the app was uninstalled
    if (e.statusCode === 404 || e.statusCode === 410) { unsubscribe(sub.slug, sub.endpoint); return false; }
    console.warn(`[jarvis] push to ${sub.label} failed: ${e.statusCode || ''} ${e.message}`);
    throw e;
  }
}

// ---------- monitor: compare each check with the last run
// state[slug][key] = { s: 'up'|'down', downs: n, alerted: bool, name, why }
const state = {};
const DOWN_AFTER = 2; // checks in a row before alerting (about 2 minutes) — avoids alerts for blips

function evaluate(slug, checks) {
  const st = (state[slug] = state[slug] || {});
  const first = !st.__init;
  st.__init = true;
  const events = [];
  for (const c of checks) {
    const prev = st[c.key] || { s: 'up', downs: 0, alerted: false };
    const cur = { ...prev, name: c.name, why: c.why, group: c.group };
    if (c.state === 'down') {
      cur.downs = prev.s === 'down' ? prev.downs + 1 : 1;
      cur.s = 'down';
      // Something already down when the server starts is announced once it's confirmed too
      if (!prev.alerted && cur.downs >= DOWN_AFTER) { cur.alerted = true; events.push({ type: 'down', ...c }); }
    } else if (c.state === 'up') {
      if (prev.alerted) events.push({ type: 'up', ...c });
      cur.s = 'up'; cur.downs = 0; cur.alerted = false;
    }
    st[c.key] = cur;
  }
  return first ? events.filter((e) => e.type === 'down') : events;
}

function message(slug, theme, events, group) {
  const down = events.filter((e) => e.type === 'down');
  const up = events.filter((e) => e.type === 'up');
  const icon = `/app-icons/${['jarvis', 'floral', 'midnight', 'daylight'].includes(theme) ? theme : 'midnight'}-192.png`;
  const list = (a) => (a.length <= 3 ? a.map((e) => e.name).join(', ') : `${a.slice(0, 3).map((e) => e.name).join(', ')} and ${a.length - 3} more`);
  const out = [];
  if (down.length === 1) out.push({ title: `${down[0].name} is down`, body: down[0].why || 'Not responding', tag: `${slug}:${down[0].key}` });
  else if (down.length > 1) out.push({ title: `${down.length} ${group} are down`, body: list(down), tag: `${slug}:down` });
  if (up.length === 1) out.push({ title: `${up[0].name} is back up`, body: up[0].why || 'Responding again', tag: `${slug}:${up[0].key}` });
  else if (up.length > 1) out.push({ title: `${up.length} ${group} are back up`, body: list(up), tag: `${slug}:up` });
  return out.map((m) => ({ ...m, url: `/${slug}`, icon }));
}

async function notify(slug, theme, events) {
  const targets = forPage(slug);
  if (!targets.length || !events.length) return;
  for (const sub of targets) {
    const mine = events.filter((e) => (e.group === 'services' ? sub.prefs.services : sub.prefs.apps) && (e.type === 'down' || sub.prefs.recovered));
    for (const m of message(slug, theme, mine, 'services')) await send(sub, m).catch(() => {});
  }
}

let timer = null;
// Other things that want the monitor's events (outgoing webhooks): which pages to watch, and a listener
let extraPages = () => [];
const listeners = [];
function watch(getSlugs, onEvents) { extraPages = getSlugs; listeners.push(onEvents); }
// getChecks(slug) → [{ key, name, state: 'up'|'down'|'', why, group: 'apps'|'services' }]
function start(getChecks, getPages, everyMs = 60e3) {
  if (timer) return;
  const tick = async () => {
    const pages = [...new Set([...load().map((s) => s.slug), ...extraPages()])];
    for (const slug of pages) {
      try {
        const page = getPages(slug);
        if (!page) { dropPage(slug); continue; }
        const events = evaluate(slug, await getChecks(page));
        for (const fn of listeners) { try { fn(slug, page, events); } catch (e) { console.warn(`[jarvis] ${e.message}`); } }
        await notify(slug, page.theme, events);
      } catch (e) { console.warn(`[jarvis] alert check for /${slug} failed: ${e.message}`); }
    }
  };
  timer = setInterval(tick, everyMs);
  setTimeout(tick, 15e3);
}

module.exports = { watch, publicKey, subscribe, unsubscribe, forPage, find, send, start, renamePage, dropPage, evaluate, message, DEFAULT_PREFS };
