'use strict';
// Webhook notices: other apps (Uptime Kuma, Sonarr/Radarr, Home Assistant, Proxmox, Watchtower,
// Grafana/Alertmanager, anything that can post to Discord or Slack…) send events to a page's secret
// URL. Each event is read in the sender's own format, given a severity, matched to earlier events
// about the same thing (repeats are counted, "back up" closes the alert), shown on the page and,
// when it matters, pushed to the page's devices.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'notices.json');
const MAX_PER_PAGE = 200;
const REPEAT_WINDOW = 6 * 3600e3;   // an event about the same thing within 6 h counts as a repeat
const PUSH_COOLDOWN = 10 * 60e3;    // don't push the same thing again within 10 minutes
const KEEP = { info: 2 * 86400e3, ok: 86400e3, resolved: 3 * 86400e3, open: 14 * 86400e3 };
const SHOW = { info: 86400e3, ok: 6 * 3600e3, resolved: 6 * 3600e3 };
const LEVELS = ['ok', 'info', 'warning', 'error'];
const rank = (l) => LEVELS.indexOf(l);

// ---------- storage: { hooks: [{ id, slug, name, source, token, created, last, count }], items: { slug: [notice] } }
let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { db = null; }
  if (!db || typeof db !== 'object') db = {};
  if (!Array.isArray(db.hooks)) db.hooks = [];
  if (!db.items || typeof db.items !== 'object') db.items = {};
  return db;
}
function persist() {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}
const newId = () => crypto.randomBytes(6).toString('hex');
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\r/g, '').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };

// ---------- webhook URLs
const hookView = (h) => ({ id: h.id, name: h.name, source: h.source, token: h.token, created: h.created, last: h.last || null, count: h.count || 0 });
const hooksFor = (slug) => load().hooks.filter((h) => h.slug === slug).map(hookView);
function createHook(slug, name, source) {
  load();
  const h = { id: newId(), slug, name: clip(name || 'Webhook', 60), source: clip(source || 'other', 20), token: crypto.randomBytes(18).toString('base64url'), created: new Date().toISOString(), count: 0 };
  db.hooks.push(h); persist();
  return hookView(h);
}
function updateHook(slug, id, patch) {
  const h = load().hooks.find((x) => x.slug === slug && x.id === id);
  if (!h) return null;
  if (patch.name != null) h.name = clip(patch.name, 60) || h.name;
  if (patch.source != null) h.source = clip(patch.source, 20);
  if (patch.newToken) h.token = crypto.randomBytes(18).toString('base64url');
  persist();
  return hookView(h);
}
function deleteHook(slug, id) {
  load();
  const b = db.hooks.length;
  db.hooks = db.hooks.filter((h) => !(h.slug === slug && h.id === id));
  if (b !== db.hooks.length) persist();
  return b !== db.hooks.length;
}
function byToken(token) {
  if (typeof token !== 'string' || token.length < 16) return null;
  const t = Buffer.from(token);
  return load().hooks.find((h) => { const x = Buffer.from(h.token); return x.length === t.length && crypto.timingSafeEqual(x, t); }) || null;
}
function renamePage(oldSlug, newSlug) {
  load();
  for (const h of db.hooks) if (h.slug === oldSlug) h.slug = newSlug;
  if (db.items[oldSlug]) { db.items[newSlug] = db.items[oldSlug]; delete db.items[oldSlug]; }
  persist();
}
function dropPage(slug) { load(); db.hooks = db.hooks.filter((h) => h.slug !== slug); delete db.items[slug]; persist(); }

// ---------- reading what senders post
// Words that say how bad something is, in order of checking.
const WORDS = [
  ['ok', /\b(resolved|recovered|restored|back (up|online)|is up|online again|healthy again|cleared|fixed|ok again|success(ful(ly)?)?|completed?|succeeded)\b/i],
  ['error', /\b(down|offline|unreachable|not responding|fail(ed|ure|ing)?|error|critical|crit|fatal|emergency|panic|unhealthy|crash(ed)?|dead|lost|timeout|timed out|expired|outage|degraded performance)\b/i],
  ['warning', /\b(warn(ing)?|degraded|low|high (temp|load|usage)|almost full|nearly full|expir(es|ing)|retry(ing)?|slow|pending|stalled|unknown|update available)\b/i],
];
const RESOLVE = /\b(resolved|recovered|restored|back (up|online)|is up|online again|healthy again|cleared|fixed|ok again)\b/i;
function levelWord(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d+$/.test(String(v))) return null;
  const s = String(v).toLowerCase();
  if (/^(crit|critical|fatal|emerg|emergency|alert|error|err|high|urgent|max|severe|major|down|failed|failure|firing|danger|red|p1|sev1)$/.test(s)) return 'error';
  if (/^(warn|warning|notice|degraded|medium|moderate|minor|orange|yellow|amber|p2|p3|sev2|sev3)$/.test(s)) return 'warning';
  if (/^(info|information|informational|low|min|debug|default|normal|none|unknown|green|blue|p4|p5|test)$/.test(s)) return 'info';
  if (/^(ok|resolved|up|success|succeeded|recovered|healthy|cleared|good)$/.test(s)) return 'ok';
  return null;
}
function guessLevel(text) {
  if (RESOLVE.test(text)) return 'ok';
  if (WORDS[1][1].test(text)) return 'error';
  if (WORDS[2][1].test(text)) return 'warning';
  if (WORDS[0][1].test(text)) return 'ok';
  return 'info';
}
// Turns a title into a "what is this about" key: "Plex is down" and "[RESOLVED] Plex is back up" → "plex"
function subject(s) {
  return String(s || '').toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(is|are|was|has|have|been|went|now|again|the|a|an|currently|just)\b/g, ' ')
    .replace(new RegExp(`${WORDS.map(([, re]) => re.source).join('|')}`, 'gi'), ' ')
    .replace(/\b(up|online|available|alert|alarm|notification|status|event|health)\b/g, ' ')
    .replace(/\d{1,4}[-/:.]\d{1,2}([-/:.]\d{1,4})*|\b\d+(\.\d+)?\s*(%|ms|s|sec|min|gb|mb|°)?/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean).slice(0, 6).join(' ');
}
const text = (v) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
const firstLine = (s) => String(s || '').split('\n').map((x) => x.trim()).find(Boolean) || '';
const rest = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(1).join('\n');
const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\*\*|__|`{1,3}|~~/g, '').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1');
const ep = (e) => (e && e.seasonNumber != null ? `S${String(e.seasonNumber).padStart(2, '0')}E${String(e.episodeNumber).padStart(2, '0')}` : '');

// Each parser returns [{ source, title, body, level, key, url, resolve }] or null if it doesn't recognise the post.
const PARSERS = [
  // Grafana / Prometheus Alertmanager: a list of alerts, each firing or resolved
  ['Alertmanager', (b) => {
    if (!b || !Array.isArray(b.alerts) || !(b.receiver || b.groupKey || b.alerts.some((a) => a && a.labels))) return null;
    return b.alerts.filter(Boolean).map((a) => {
      const l = a.labels || {}, n = a.annotations || {};
      const name = l.alertname || n.title || b.title || 'Alert';
      const where = l.instance || l.host || l.job || '';
      const resolved = (a.status || b.status) === 'resolved';
      return {
        source: b.receiver && /grafana/i.test(JSON.stringify(b).slice(0, 2000)) ? 'Grafana' : 'Alertmanager',
        title: where ? `${name} on ${where}` : name,
        body: strip(n.summary || n.description || n.message || b.message || ''),
        level: resolved ? 'ok' : levelWord(l.severity) || 'error',
        key: `am:${a.fingerprint || `${name}|${where}`}`,
        url: a.generatorURL || a.silenceURL || b.externalURL || '', resolve: resolved,
      };
    });
  }],
  // Uptime Kuma (notification type "Webhook", JSON): heartbeat.status 0 = down, 1 = up, 2 = pending, 3 = maintenance
  ['Uptime Kuma', (b) => {
    if (!b || !('heartbeat' in b || ('monitor' in b && 'msg' in b))) return null;
    const m = b.monitor || {}, h = b.heartbeat || null;
    if (!h) return [{ source: 'Uptime Kuma', title: m.name ? `${m.name}: test` : 'Uptime Kuma test', body: clip(b.msg, 300), level: 'info', key: `kuma:test`, test: true }];
    const name = m.name || firstLine(b.msg) || 'Monitor';
    const st = Number(h.status);
    const level = st === 1 ? 'ok' : st === 0 ? 'error' : st === 3 ? 'info' : 'warning';
    return [{
      source: 'Uptime Kuma',
      title: st === 1 ? `${name} is back up` : st === 0 ? `${name} is down` : st === 3 ? `${name}: maintenance` : `${name} is pending`,
      body: clip(h.msg || '', 300) + (h.ping != null && st === 1 ? ` (${h.ping} ms)` : ''),
      level, key: `kuma:${m.id || name}`, url: m.url && m.url !== 'https://' ? m.url : '', resolve: st === 1,
    }];
  }],
  // Sonarr, Radarr, Lidarr, Readarr, Prowlarr (Settings → Connect → Webhook)
  ['Arr', (b) => {
    if (!b || typeof b.eventType !== 'string' || !(b.series || b.movie || b.artist || b.author || b.instanceName || b.applicationUrl || /^(Test|Health|HealthRestored|ApplicationUpdate)$/.test(b.eventType))) return null;
    const app = b.instanceName || (b.series ? 'Sonarr' : b.movie ? 'Radarr' : b.artist ? 'Lidarr' : b.author ? 'Readarr' : 'Arr');
    const what = b.series ? `${b.series.title}${b.episodes && b.episodes.length ? ` ${b.episodes.map(ep).filter(Boolean).slice(0, 3).join(', ')}` : ''}`
      : b.movie ? `${b.movie.title}${b.movie.year ? ` (${b.movie.year})` : ''}`
      : b.album ? `${b.artist ? `${b.artist.name} – ` : ''}${b.album.title}` : b.artist ? b.artist.name
      : b.book ? b.book.title : b.author ? b.author.name : '';
    const quality = (b.release && b.release.quality) || (b.episodeFile && b.episodeFile.quality) || (b.movieFile && b.movieFile.quality) || '';
    const E = {
      Test: ['info', 'Test from ' + app, 'Webhook works.'],
      Grab: ['info', `Grabbed ${what}`, quality],
      Download: ['info', `${b.isUpgrade ? 'Upgraded' : 'Downloaded'} ${what}`, quality],
      Rename: ['info', `Renamed ${what}`, ''],
      SeriesAdd: ['info', `Added ${what}`, ''], MovieAdded: ['info', `Added ${what}`, ''], ArtistAdd: ['info', `Added ${what}`, ''], AuthorAdded: ['info', `Added ${what}`, ''],
      SeriesDelete: ['info', `Removed ${what}`, ''], MovieDelete: ['info', `Removed ${what}`, ''],
      EpisodeFileDelete: ['info', `Deleted file for ${what}`, b.deleteReason || ''], MovieFileDelete: ['info', `Deleted file for ${what}`, b.deleteReason || ''],
      ApplicationUpdate: ['info', `${app} updated`, b.newVersion ? `${b.previousVersion || '?'} → ${b.newVersion}` : b.message || ''],
      ManualInteractionRequired: ['warning', `${what || 'A download'} needs attention`, b.downloadStatusMessages ? b.downloadStatusMessages.map((m) => m.title).join('; ') : b.message || 'Manual import needed'],
      Health: [levelWord(b.level) === 'error' ? 'error' : 'warning', `${app}: ${b.type || 'health check'}`, b.message || ''],
      HealthRestored: ['ok', `${app}: ${b.type || 'health check'} fixed`, b.message || ''],
    }[b.eventType] || ['info', `${app}: ${b.eventType}${what ? ` – ${what}` : ''}`, b.message || ''];
    const healthKey = `arr:${app}:health:${b.type || b.message || ''}`;
    return [{
      source: app, title: clip(E[1], 140), body: clip(E[2], 300), level: E[0],
      key: /^Health/.test(b.eventType) ? healthKey : b.eventType === 'Test' ? `arr:${app}:test` : `arr:${app}:${b.eventType}:${what}`,
      url: b.applicationUrl || '', resolve: b.eventType === 'HealthRestored', test: b.eventType === 'Test',
    }];
  }],
  // Jellyfin webhook plugin; Jellyseerr / Overseerr
  ['Jellyfin', (b) => {
    if (b && typeof b.NotificationType === 'string') {
      const who = b.NotificationUsername || b.Username || '';
      const name = [b.SeriesName, b.Name].filter(Boolean).join(' – ') || b.ItemType || '';
      const T = { ItemAdded: `Added ${name}`, PlaybackStart: `${who || 'Someone'} is watching ${name}`, PlaybackStop: `${who || 'Someone'} stopped ${name}`, AuthenticationFailure: `Failed sign-in${who ? ` for ${who}` : ''}`, AuthenticationSuccess: `${who} signed in`, UserLockedOut: `${who} locked out`, PluginInstalled: `Plugin installed: ${b.PluginName || name}`, TaskCompleted: `${b.TaskName || 'Task'} finished` };
      const level = /AuthenticationFailure|UserLockedOut/.test(b.NotificationType) ? 'warning' : /TaskCompleted/.test(b.NotificationType) && /fail/i.test(b.ResultStatus || '') ? 'warning' : 'info';
      return [{ source: b.ServerName || 'Jellyfin', title: clip(T[b.NotificationType] || `${b.NotificationType}${name ? `: ${name}` : ''}`, 140), body: clip(b.Overview || '', 300), level, key: `jf:${b.NotificationType}:${name}:${who}`, url: b.ServerUrl || '' }];
    }
    if (b && typeof b.notification_type === 'string' && 'subject' in b) {
      return [{ source: 'Requests', title: clip(b.event || b.subject, 140), body: clip([b.event ? b.subject : '', b.message].filter(Boolean).join(' – '), 300), level: /FAILED|ISSUE_CREATED/.test(b.notification_type) ? 'warning' : 'info', key: `seerr:${b.notification_type}:${b.subject}`, test: b.notification_type === 'TEST_NOTIFICATION' }];
    }
    return null;
  }],
  // Discord-style (many apps only offer "Discord"): { content, username, embeds: [{ title, description, fields, color }] }
  ['Discord', (b) => {
    if (!b || !(Array.isArray(b.embeds) || (typeof b.content === 'string' && ('username' in b || 'avatar_url' in b || 'tts' in b || Object.keys(b).length <= 3)))) return null;
    const e = (b.embeds || [])[0] || {};
    const fields = (e.fields || []).map((f) => `${strip(f.name)}: ${strip(f.value)}`).join('\n');
    const content = strip(b.content || '');
    const title = strip(e.title || (e.author && e.author.name) || firstLine(content) || b.username || 'Notice');
    const body = [e.title ? content : rest(content), strip(e.description || ''), fields].filter(Boolean).join('\n');
    // Embed colour: red-ish → error, amber → warning, green → ok
    let level = null;
    if (typeof e.color === 'number') { const r = (e.color >> 16) & 255, g = (e.color >> 8) & 255, bl = e.color & 255; level = r > 180 && g < 110 ? 'error' : r > 180 && g > 120 && bl < 100 ? 'warning' : g > 150 && r < 120 ? 'ok' : null; }
    return [{ source: b.username || 'Discord-style', title, body, level, url: e.url || '' }];
  }],
  // Slack-style: { text, attachments: [{ title, text, color }], blocks }
  ['Slack', (b) => {
    if (!b || !(Array.isArray(b.attachments) || Array.isArray(b.blocks) || (typeof b.text === 'string' && ('channel' in b || 'icon_emoji' in b || 'mrkdwn' in b || Object.keys(b).length === 1)))) return null;
    const a = (b.attachments || [])[0] || {};
    const blockText = (b.blocks || []).map((x) => (x.text && x.text.text) || '').filter(Boolean).join('\n');
    const all = strip([b.text, a.pretext, a.title, a.text, blockText].filter(Boolean).join('\n'));
    const level = a.color === 'danger' ? 'error' : a.color === 'warning' ? 'warning' : a.color === 'good' ? 'ok' : null;
    return [{ source: b.username || 'Slack-style', title: strip(a.title || firstLine(all)) || 'Notice', body: a.title ? strip(a.text || b.text || '') : rest(all), level, url: a.title_link || '' }];
  }],
];

// Anything else: Home Assistant, Proxmox, Watchtower (shoutrrr), Gotify/ntfy style, curl, or plain text.
const pick = (o, ...ks) => { for (const k of ks) { const v = o && o[k]; if (v != null && v !== '') return v; } return undefined; };
function generic(b, h, q) {
  const o = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
  const raw = typeof b === 'string' ? b : '';
  const msgObj = o.message && typeof o.message === 'object' ? o.message : null;
  let title = text(pick(o, 'title', 'subject', 'name', 'summary', 'event', 'alert', 'heading') || (msgObj && pick(msgObj, 'title')) || h['x-title'] || h.title || h.t || q.title || '');
  let body = text(pick(o, 'message', 'msg', 'text', 'body', 'description', 'details', 'content', 'value', 'state_message') || (msgObj && pick(msgObj, 'message', 'text')) || q.message || q.body || '');
  if (!body && !title && raw) { title = firstLine(raw); body = rest(raw); }
  else if (!body && raw) body = raw;
  if (!title) { title = firstLine(body); body = rest(body); }
  if (!title && Object.keys(o).length) { // unknown JSON: show its fields
    title = 'Notice';
    body = Object.entries(o).filter(([, v]) => typeof v !== 'object').slice(0, 6).map(([k, v]) => `${k}: ${v}`).join('\n');
  }
  // Severity from the sender: words, ntfy 1–5, Gotify 0–10, HTTP-ish status
  const sev = pick(o, 'severity', 'level', 'priority', 'status', 'state', 'type', 'urgency') ?? h['x-priority'] ?? h.priority ?? h.p ?? q.level ?? q.priority ?? q.severity;
  let level = levelWord(sev);
  if (!level && sev != null && /^\d+$/.test(String(sev))) {
    const n = +sev, ntfy = 'x-priority' in h || 'priority' in h || 'p' in h || 'x-tags' in h || 'tags' in h;
    level = ntfy || n <= 5 ? (n >= 5 ? 'error' : n === 4 ? 'warning' : 'info') : n >= 8 ? 'error' : n >= 5 ? 'warning' : 'info';
  }
  const tags = String(o.tags || h['x-tags'] || h.tags || q.tags || '');
  if (!level && /rotating_light|warning|skull|x\b|red_circle|no_entry/.test(tags)) level = /warning/.test(tags) ? 'warning' : 'error';
  if (!level && /white_check_mark|heavy_check_mark|green_circle|tada/.test(tags)) level = 'ok';
  return [{
    source: text(pick(o, 'source', 'app', 'application', 'host', 'hostname', 'sender', 'from')) || q.source || '',
    title: strip(title), body: strip(body), level,
    key: text(pick(o, 'key', 'id', 'dedup_key', 'dedupKey', 'tag', 'group', 'entity_id', 'monitor')) || q.key || '',
    url: text(pick(o, 'url', 'link', 'click', 'href')) || h.click || h['x-click'] || q.url || '',
    resolve: o.resolved === true || /^(resolved|ok|up|recovered)$/i.test(String(o.status || o.state || '')),
  }];
}

function parse(body, headers = {}, query = {}) {
  let b = body;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') { const t = b.trim(); if (/^[{[]/.test(t)) { try { b = JSON.parse(t); } catch {} } }
  // Home Assistant's rest_command and some tools wrap the payload once more
  if (b && typeof b === 'object' && typeof b.payload === 'string' && /^[{[]/.test(b.payload.trim())) { try { b = JSON.parse(b.payload); } catch {} }
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  let events = null, kind = 'Other';
  for (const [name, fn] of PARSERS) { try { events = fn(b); } catch { events = null; } if (events && events.length) { kind = name; break; } }
  if (!events || !events.length) events = generic(b, h, query);
  return events.map((e) => {
    const title = clip(e.title, 140) || 'Notice', bodyT = clip(e.body, 600);
    let level = e.level || levelWord(query.level) || guessLevel(`${title}\n${bodyT}`);
    const resolve = !!e.resolve || (level === 'ok' && RESOLVE.test(`${title} ${bodyT}`));
    if (resolve) level = 'ok';
    return { kind, source: clip(e.source, 40), title, body: bodyT, level, url: /^https?:\/\//i.test(e.url || '') ? clip(e.url, 500) : '', key: clip(e.key, 200), resolve, test: !!e.test };
  });
}

// ---------- the page's notice list
const list = (slug) => (load().items[slug] = load().items[slug] || []);
function prune(slug) {
  const now = Date.now();
  const arr = list(slug).filter((n) => {
    const age = now - Date.parse(n.last);
    if (n.resolved) return now - Date.parse(n.resolved) < KEEP.resolved;
    if (n.level === 'info' || n.level === 'ok') return age < KEEP[n.level];
    return age < KEEP.open;
  });
  arr.sort((a, b) => Date.parse(b.last) - Date.parse(a.last));
  db.items[slug] = arr.slice(0, MAX_PER_PAGE);
}
// What the dashboard shows: open problems first, then recent news; old info and old resolved ones drop off.
function visible(slug) {
  load(); prune(slug);
  const now = Date.now();
  const shown = list(slug).filter((n) => {
    if (n.dismissed) return false;
    if (n.resolved) return now - Date.parse(n.resolved) < SHOW.resolved;
    if (n.level === 'info' || n.level === 'ok') return now - Date.parse(n.last) < SHOW[n.level];
    return true;
  });
  const open = (n) => !n.resolved && (n.level === 'error' || n.level === 'warning');
  shown.sort((a, b) => (open(b) - open(a)) || (open(a) && open(b) ? rank(b.level) - rank(a.level) : 0) || Date.parse(b.last) - Date.parse(a.last));
  return shown.slice(0, 50).map(({ pushedAt, ...n }) => n);
}

// Take one event in. Returns { notice, push: 'new' | 'worse' | 'resolved' | null }
function record(slug, hook, ev) {
  load();
  const now = new Date(), iso = now.toISOString();
  const source = ev.source || (hook && hook.name) || ev.kind;
  const key = `${hook ? hook.id : 'test'}|${ev.key || `${ev.kind}:${subject(ev.title) || subject(ev.body) || ev.title.toLowerCase()}`}`;
  const arr = list(slug);
  const same = arr.find((n) => n.key === key && !n.dismissed && (!n.resolved || now - Date.parse(n.resolved) < PUSH_COOLDOWN || ev.resolve) && now - Date.parse(n.last) < REPEAT_WINDOW);

  if (ev.resolve) {
    // Closes the open problem about the same thing; a lone "all good" is kept as quiet news.
    if (same && !same.resolved && same.level !== 'ok' && same.level !== 'info') {
      Object.assign(same, { resolved: iso, last: iso, resolvedText: ev.title, resolvedBody: ev.body });
      persist();
      return { notice: same, push: same.pushedAt ? 'resolved' : null };
    }
    if (same && (same.level === 'ok' || same.resolved)) { same.count = (same.count || 1) + 1; same.last = iso; persist(); return { notice: same, push: null }; }
  }
  if (same && !ev.resolve) {
    const worse = rank(ev.level) > rank(same.level);
    const reopened = !!same.resolved;
    same.count = (same.count || 1) + 1;
    same.last = iso;
    same.title = ev.title; same.body = ev.body || same.body; if (ev.url) same.url = ev.url;
    if (worse || reopened) same.level = rank(ev.level) > rank(same.level) || reopened ? ev.level : same.level;
    if (reopened) { same.resolved = null; same.flaps = (same.flaps || 0) + 1; }
    persist();
    const cool = same.pushedAt && now - Date.parse(same.pushedAt) < PUSH_COOLDOWN;
    return { notice: same, push: (worse || reopened) && !cool ? (same.flaps >= 3 ? 'flapping' : 'worse') : null };
  }
  const n = { id: newId(), key, hook: hook ? hook.id : null, source, kind: ev.kind, title: ev.title, body: ev.body, level: ev.level, url: ev.url, count: 1, first: iso, last: iso, resolved: null, test: ev.test || undefined };
  arr.unshift(n);
  prune(slug);
  persist();
  return { notice: n, push: 'new' };
}
function markPushed(slug, id) { const n = list(slug).find((x) => x.id === id); if (n) { n.pushedAt = new Date().toISOString(); persist(); } }
function dismiss(slug, id) { const n = list(slug).find((x) => x.id === id); if (!n) return false; n.dismissed = true; persist(); return true; }
function resolve(slug, id) { const n = list(slug).find((x) => x.id === id); if (!n || n.resolved) return false; n.resolved = new Date().toISOString(); n.handled = true; persist(); return true; }
function clear(slug, which) {
  load();
  for (const n of list(slug)) if (which === 'all' || n.resolved || n.level === 'info' || n.level === 'ok') n.dismissed = true;
  persist();
}
function touchHook(hook) { const h = load().hooks.find((x) => x.id === hook.id); if (h) { h.last = new Date().toISOString(); h.count = (h.count || 0) + 1; persist(); } }

// ---------- should a device hear about it?
// prefs.notices: 'important' (errors and warnings, the default) | 'all' | 'errors' | 'off'
// Quiet hours (page setting): only errors get through.
function inQuiet(q, d = new Date()) {
  if (!q || !q.enabled || !/^\d\d:\d\d$/.test(q.from || '') || !/^\d\d:\d\d$/.test(q.to || '')) return false;
  const m = d.getHours() * 60 + d.getMinutes(), [fh, fm] = q.from.split(':').map(Number), [th, tm] = q.to.split(':').map(Number);
  const f = fh * 60 + fm, t = th * 60 + tm;
  return f <= t ? m >= f && m < t : m >= f || m < t;
}
function wants(prefs, notice, why, quiet) {
  const p = (prefs && prefs.notices) || 'important';
  if (p === 'off') return false;
  if (why === 'resolved') return prefs.recovered !== false && p !== 'errors' ? true : p === 'errors' && notice.level === 'error';
  if (quiet && notice.level !== 'error') return false;
  if (p === 'all') return true;
  if (p === 'errors') return notice.level === 'error';
  return notice.level === 'error' || notice.level === 'warning';
}
function pushMessage(slug, icon, items) {
  const head = (x) => (x.why === 'resolved' ? `✓ ${x.notice.resolvedText && x.notice.resolvedText !== x.notice.title ? x.notice.resolvedText : `${x.notice.title} — resolved`}` : x.why === 'flapping' ? `${x.notice.title} (keeps coming back)` : x.notice.title);
  if (items.length === 1) {
    const { notice: n, why } = items[0];
    const mark = why === 'resolved' ? '' : n.level === 'error' ? '⛔ ' : n.level === 'warning' ? '⚠️ ' : '';
    return { title: mark + head(items[0]), body: [n.source, why === 'resolved' ? n.resolvedBody : n.body].filter(Boolean).join(' · ').slice(0, 240), tag: `${slug}:n:${n.id}`, url: `/${slug}?notice=${n.id}`, icon };
  }
  const bad = items.filter((x) => x.why !== 'resolved' && x.notice.level === 'error').length;
  return {
    title: `${items.length} new notices${bad ? ` · ${bad} ${bad === 1 ? 'needs' : 'need'} attention` : ''}`,
    body: items.slice(0, 4).map(head).join('\n') + (items.length > 4 ? `\n…and ${items.length - 4} more` : ''),
    tag: `${slug}:notices`, url: `/${slug}?notice=1`, icon,
  };
}

module.exports = { hooksFor, createHook, updateHook, deleteHook, byToken, touchHook, parse, record, visible, markPushed, dismiss, resolve, clear, renamePage, dropPage, wants, inQuiet, pushMessage, subject };
