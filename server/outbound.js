'use strict';
// Outgoing webhooks: send the page's alerts (apps and services going down / coming back) and webhook
// notices to other apps: Discord, Slack, ntfy, Gotify, Telegram, Home Assistant, or any JSON endpoint.
// Destinations live in /data/outbound.json, never in the page config, because their URLs and tokens
// are secrets. Only people who can edit the page see or change them.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { request } = require('./net');

const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'outbound.json');
const TYPES = ['discord', 'slack', 'ntfy', 'gotify', 'telegram', 'ha', 'json'];
const LEVEL_COLOR = { error: 0xe5484d, warning: 0xf5a524, info: 0x3b82f6, ok: 0x30a46c };
const LEVEL_DOT = { error: '🔴', warning: '🟠', info: '🔵', ok: '🟢' };
// Marks what we send, so a dashboard never takes in its own messages (no loops)
let INSTANCE = '';
const instance = () => INSTANCE;
function setInstance(seed) { INSTANCE = crypto.createHash('sha256').update(String(seed)).digest('hex').slice(0, 16); }

let list = null;
function load() {
  if (list) return list;
  try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  return list;
}
function persist() {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}
const clip = (s, n) => { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const DEFAULT_PREFS = { apps: true, services: true, recovered: true, notices: 'important' };

// What editors get back: the token is never sent back, only whether one is set
const view = (d) => ({ id: d.id, name: d.name, type: d.type, url: d.url || '', chatId: d.chatId || '', template: d.template || '', token: d.token ? '•' : '', prefs: d.prefs, quiet: d.quiet !== false, enabled: d.enabled !== false, last: d.last || null, created: d.created });
const forPage = (slug) => load().filter((d) => d.slug === slug);
const listView = (slug) => forPage(slug).map(view);
const slugsWithDestinations = () => [...new Set(load().filter((d) => d.enabled !== false).map((d) => d.slug))];

// Check and tidy what the editor sent. prev: the stored destination (keeps its token when '•' comes back).
function clean(input, prev) {
  const b = input || {};
  const type = TYPES.includes(b.type) ? b.type : prev ? prev.type : null;
  if (!type) throw new Error('Pick a type');
  const d = {
    name: clip(b.name, 60) || ({ discord: 'Discord', slack: 'Slack', ntfy: 'ntfy', gotify: 'Gotify', telegram: 'Telegram', ha: 'Home Assistant', json: 'Webhook' })[type],
    type,
    url: clip(b.url, 1000),
    chatId: clip(b.chatId, 60),
    template: type === 'json' ? String(b.template || '').slice(0, 4000) : '',
    token: b.token === '•' ? (prev ? prev.token || '' : '') : clip(b.token, 500),
    prefs: { ...DEFAULT_PREFS, ...(prev ? prev.prefs : {}), ...(b.prefs && typeof b.prefs === 'object' ? b.prefs : {}) },
    quiet: b.quiet !== false,
    enabled: b.enabled !== false,
  };
  for (const k of ['apps', 'services', 'recovered']) d.prefs[k] = !!d.prefs[k];
  if (!['important', 'errors', 'all', 'off'].includes(d.prefs.notices)) d.prefs.notices = 'important';
  if (type === 'telegram') {
    if (!/^\d+:[\w-]{20,}$/.test(d.token)) throw new Error('Paste the bot token from @BotFather (it looks like 123456:ABC-DEF…)');
    if (!/^(-?\d+|@[\w]{4,})$/.test(d.chatId)) throw new Error('Chat ID: a number like 123456789 (or -100… for a group), or @channelname');
    d.url = '';
  } else {
    let u;
    try { u = new URL(d.url); } catch { throw new Error('Enter the full address, starting with https:// or http://'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('The address must start with https:// or http://');
    if (type === 'gotify' && !d.token && !u.searchParams.get('token')) throw new Error('Gotify needs an application token');
  }
  return d;
}
function create(slug, input, base) {
  load();
  const d = { id: crypto.randomBytes(6).toString('hex'), slug, ...clean(input), base: base || '', created: new Date().toISOString() };
  list.push(d); persist();
  return view(d);
}
function update(slug, id, input, base) {
  const d = load().find((x) => x.slug === slug && x.id === id);
  if (!d) return null;
  Object.assign(d, clean(input, d));
  if (base) d.base = base;
  persist();
  return view(d);
}
function remove(slug, id) { load(); const b = list.length; list = list.filter((x) => !(x.slug === slug && x.id === id)); if (b !== list.length) persist(); return b !== list.length; }
function renamePage(oldSlug, newSlug) { load(); let n = 0; for (const d of list) if (d.slug === oldSlug) { d.slug = newSlug; n++; } if (n) persist(); }
function dropPage(slug) { load(); const b = list.length; list = list.filter((d) => d.slug !== slug); if (b !== list.length) persist(); }

// ---------- formatting for each kind of destination
// msg: { kind: 'status' | 'notice' | 'test', title, body, level, source, page, link, time, items }
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const slackEsc = esc;
const NTFY = { error: [5, 'rotating_light'], warning: [4, 'warning'], info: [3, 'information_source'], ok: [3, 'white_check_mark'] };
const GOTIFY = { error: 8, warning: 5, info: 2, ok: 2 };
const isLocal = (u) => { try { const h = new URL(u).hostname; return !h.includes('.') || /\.(local|lan|home|internal|home\.arpa|ts\.net)$/.test(h) || /^(10|127)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h); } catch { return false; } };
const auth = (t) => (!t ? {} : { Authorization: /^(bearer|basic|token)\s/i.test(t) ? t : `Bearer ${t}` });
function plainJson(msg) {
  return { title: msg.title, message: msg.body, level: msg.level, source: msg.source, page: msg.page, url: msg.link, kind: msg.kind, time: msg.time, items: msg.items };
}
function fill(template, msg, json) {
  const vals = { title: msg.title, message: msg.body, body: msg.body, level: msg.level, source: msg.source || '', page: msg.page, url: msg.link || '', link: msg.link || '', kind: msg.kind, time: msg.time, emoji: LEVEL_DOT[msg.level] || '' };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in vals ? (json ? JSON.stringify(String(vals[k])).slice(1, -1) : String(vals[k])) : m));
}
function build(d, msg) {
  const H = { 'X-Jarvis-Out': INSTANCE };
  const json = (url, body, extra = {}) => ({ url, method: 'POST', headers: { ...H, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
  switch (d.type) {
    case 'discord':
      return json(d.url, { username: 'JARVIS', embeds: [{ title: clip(msg.title, 256), description: clip(msg.body, 4000) || undefined, color: LEVEL_COLOR[msg.level], url: msg.link || undefined, footer: { text: clip([msg.source, msg.page && `/${msg.page}`].filter(Boolean).join(' · '), 200) || 'JARVIS' }, timestamp: msg.time }] });
    case 'slack':
      return json(d.url, { text: `${LEVEL_DOT[msg.level] || ''} *${slackEsc(msg.title)}*${msg.body ? `\n${slackEsc(msg.body)}` : ''}${msg.source ? `\n_${slackEsc(msg.source)}_` : ''}${msg.link ? `\n<${msg.link}|Open dashboard>` : ''}` });
    case 'ntfy': {
      // Publish as JSON to the server root with the topic inside, so titles with any characters work
      const u = new URL(d.url), parts = u.pathname.split('/').filter(Boolean), topic = parts.pop() || 'jarvis';
      u.pathname = '/' + parts.join('/'); u.search = '';
      const [priority, tag] = NTFY[msg.level] || NTFY.info;
      return json(u.toString(), { topic, title: clip(msg.title, 250), message: clip(msg.body || msg.title, 4000), priority, tags: [tag], click: msg.link || undefined }, auth(d.token));
    }
    case 'gotify': {
      const u = new URL(d.url);
      if (!/\/message\/?$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/?$/, '/message');
      const extra = d.token ? { 'X-Gotify-Key': d.token } : {};
      return json(u.toString(), { title: clip(msg.title, 250), message: clip(msg.body || msg.title, 4000), priority: GOTIFY[msg.level] ?? 2, extras: msg.link ? { 'client::notification': { click: { url: msg.link } } } : undefined }, extra);
    }
    case 'telegram':
      return json(`https://api.telegram.org/bot${d.token}/sendMessage`, {
        chat_id: d.chatId, parse_mode: 'HTML', disable_web_page_preview: true,
        text: clip(`${LEVEL_DOT[msg.level] || ''} <b>${esc(msg.title)}</b>${msg.body ? `\n${esc(msg.body)}` : ''}${msg.source ? `\n<i>${esc(msg.source)}</i>` : ''}${msg.link ? `\n<a href="${esc(msg.link)}">Open dashboard</a>` : ''}`, 4000),
      });
    case 'ha':
      return json(d.url, plainJson(msg));
    case 'json':
    default: {
      if (d.template && d.template.trim()) {
        const isJson = /^[{[]/.test(d.template.trim());
        return { url: d.url, method: 'POST', headers: { ...H, 'Content-Type': isJson ? 'application/json' : 'text/plain; charset=utf-8', ...auth(d.token) }, body: fill(d.template, msg, isJson) };
      }
      return json(d.url, plainJson(msg), auth(d.token));
    }
  }
}

// ---------- delivery: one retry for network errors, 429 and 5xx
const short = (s) => clip(String(s || '').replace(/\s+/g, ' '), 160);
async function deliver(d, msg, { retry = true, record = true } = {}) {
  const r = build(d, msg);
  const go = () => request(r.url, { method: r.method, headers: r.headers, body: r.body, timeout: 10000, redirects: 0, insecure: isLocal(r.url), maxBytes: 2e5 });
  let res, err;
  try { res = await go(); } catch (e) { err = e; }
  if (retry && (err || res.status === 429 || res.status >= 500)) {
    await new Promise((ok) => setTimeout(ok, err ? 15000 : 20000));
    err = null;
    try { res = await go(); } catch (e) { err = e; }
  }
  const ok = !err && res.status >= 200 && res.status < 300;
  let why = err ? err.message : ok ? '' : `HTTP ${res.status}${res.body && res.body.length ? `: ${short(res.body.toString('utf8'))}` : ''}`;
  // Never echo a Telegram bot token back in an error
  if (d.token) why = why.split(d.token).join('•••');
  if (record) {
    const live = load().find((x) => x.id === d.id);
    if (live) { live.last = { at: new Date().toISOString(), ok, status: res ? res.status : null, error: why || undefined }; persist(); }
  }
  if (!ok) console.warn(`[jarvis] outgoing webhook “${d.name}” failed: ${why}`);
  return { ok, status: res ? res.status : null, error: why || undefined };
}

// ---------- turning events into messages
const linkFor = (d, slug, q = '') => (d.base ? `${d.base}/${encodeURIComponent(slug)}${q}` : '');
const lines = (arr, f) => arr.slice(0, 8).map(f).join('\n') + (arr.length > 8 ? `\n…and ${arr.length - 8} more` : '');
// Apps / services from the monitor: [{ type: 'down' | 'up', key, name, why, group }]
function statusMessages(slug, events) {
  const down = events.filter((e) => e.type === 'down'), up = events.filter((e) => e.type === 'up');
  const time = new Date().toISOString(), out = [];
  const what = (a) => (a.every((e) => e.group === 'apps') ? 'apps' : a.every((e) => e.group === 'services') ? 'services' : 'things');
  if (down.length) out.push({ kind: 'status', level: 'error', time, page: slug, source: 'JARVIS',
    title: down.length === 1 ? `${down[0].name} is down` : `${down.length} ${what(down)} are down`,
    body: down.length === 1 ? down[0].why || 'Not responding' : lines(down, (e) => `• ${e.name}${e.why ? ` — ${e.why}` : ''}`),
    items: down.map((e) => ({ name: e.name, state: 'down', why: e.why || '', group: e.group })) });
  if (up.length) out.push({ kind: 'status', level: 'ok', time, page: slug, source: 'JARVIS',
    title: up.length === 1 ? `${up[0].name} is back up` : `${up.length} ${what(up)} are back up`,
    body: up.length === 1 ? up[0].why || 'Responding again' : lines(up, (e) => `• ${e.name}`),
    items: up.map((e) => ({ name: e.name, state: 'up', group: e.group })) });
  return out;
}
async function sendStatus(slug, events) {
  for (const d of forPage(slug).filter((x) => x.enabled !== false)) {
    const mine = events.filter((e) => (e.group === 'services' ? d.prefs.services : d.prefs.apps) && (e.type === 'down' || d.prefs.recovered));
    for (const m of statusMessages(slug, mine)) deliver(d, { ...m, link: linkFor(d, slug) }).catch(() => {});
  }
}
// Webhook notices: [{ notice, why: 'new' | 'worse' | 'flapping' | 'resolved', quiet }]; wants() is notices.wants
function noticeMessage(slug, x) {
  const n = x.notice, resolved = x.why === 'resolved';
  return { kind: 'notice', level: resolved ? 'ok' : n.level, time: new Date().toISOString(), page: slug, source: n.source || '',
    title: resolved ? (n.resolvedText && n.resolvedText !== n.title ? n.resolvedText : `${n.title} — resolved`) : x.why === 'flapping' ? `${n.title} (keeps coming back)` : n.title,
    body: (resolved ? n.resolvedBody : n.body) || '', items: [{ id: n.id, title: n.title, level: n.level, count: n.count, source: n.source }], id: n.id };
}
async function sendNotices(slug, items, wants) {
  for (const d of forPage(slug).filter((x) => x.enabled !== false)) {
    const mine = items.filter((x) => wants(d.prefs, x.notice, x.why, x.quiet && d.quiet !== false));
    if (!mine.length) continue;
    if (mine.length <= 3) { for (const x of mine) { const m = noticeMessage(slug, x); deliver(d, { ...m, link: linkFor(d, slug, `?notice=${m.id}`) }).catch(() => {}); } continue; }
    const bad = mine.filter((x) => x.why !== 'resolved' && x.notice.level === 'error').length;
    const msgs = mine.map((x) => noticeMessage(slug, x));
    deliver(d, { kind: 'notice', level: bad ? 'error' : msgs.some((m) => m.level === 'warning') ? 'warning' : 'info', time: new Date().toISOString(), page: slug, source: 'JARVIS',
      title: `${mine.length} new notices${bad ? ` · ${bad} ${bad === 1 ? 'needs' : 'need'} attention` : ''}`,
      body: lines(msgs, (m) => `${LEVEL_DOT[m.level] || '•'} ${m.title}${m.source ? ` (${m.source})` : ''}`), items: msgs.flatMap((m) => m.items), link: linkFor(d, slug, '?notice=1') }).catch(() => {});
  }
}
// Test from Settings: input may be a saved destination's id plus edits, or a new one not saved yet
async function test(slug, input, base) {
  const prev = input && input.id ? forPage(slug).find((x) => x.id === input.id) : null;
  const d = { id: prev ? prev.id : null, ...clean(input, prev), base: base || (prev && prev.base) || '' };
  return deliver(d, { kind: 'test', level: 'info', time: new Date().toISOString(), page: slug, source: 'JARVIS', title: 'Test from your dashboard', body: `Alerts for /${slug} will arrive here.`, link: linkFor(d, slug), items: [] }, { retry: false, record: !!prev });
}

module.exports = { TYPES, listView, create, update, remove, renamePage, dropPage, slugsWithDestinations, sendStatus, sendNotices, test, setInstance, instance, build, statusMessages };
