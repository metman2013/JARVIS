'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const store = require('./store');
const auth = require('./auth');
const docker = require('./docker');
const stats = require('./stats');
const weather = require('./weather');
const calendar = require('./calendar');
const icons = require('./icons');
const heimdall = require('./heimdall');
const { request, cached, isOverridden } = require('./net');
const monitors = require('./monitors');
const push = require('./push');
const notices = require('./notices');
const ham = require('./ham');
const outbound = require('./outbound');
const assistant = require('./assistant');
const themes = require('./themes');
const pkg = require('../package.json');

const PORT = +process.env.PORT || 80;
const PUBLIC = path.join(__dirname, '..', 'public');
const DEFAULT_USER = process.env.DEFAULT_USER || '';
const HOST_IP = process.env.HOST_IP || '';
const BUILD = { number: process.env.BUILD_NUMBER || 'dev', sha: (process.env.BUILD_SHA || 'dev').slice(0, 7) };

store.seed();
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '25mb' }));

// ---------- static
const noScript = (res) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
};
const revalidate = (res) => res.setHeader('Cache-Control', 'no-cache');
app.use('/static', express.static(PUBLIC, { setHeaders: revalidate }));
app.use('/uploads', express.static(store.DIRS.uploads, { maxAge: '30d', setHeaders: noScript }));
app.use('/icons', express.static(store.DIRS.icons, { maxAge: '30d', setHeaders: noScript }));
app.use('/themes', express.static(store.DIRS.themes, { setHeaders: revalidate }), express.static(path.join(PUBLIC, 'themes'), { setHeaders: revalidate }));
app.use('/app-icons', express.static(path.join(PUBLIC, 'app-icons'), { maxAge: '7d' }));
// Service worker: served from the root so it can control every page (offline view + push notifications)
app.get('/sw.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Service-Worker-Allowed', '/');
  res.sendFile(path.join(PUBLIC, 'sw.js'));
});
app.get('/health', (req, res) => res.json({ ok: true, build: BUILD.number, commit: BUILD.sha }));
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(PUBLIC, 'favicon.svg')));

// ---------- helpers
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  console.error('[error]', req.method, req.path, e.message);
  res.status(500).json({ error: e.message });
});
function loadUser(req, res, next) {
  const u = store.getUser(req.params.slug);
  if (!u) return res.status(404).json({ error: 'No such page' });
  req.user = u;
  next();
}
const requireView = (req, res, next) => (auth.canView(req, req.user) ? next() : res.status(401).json({ error: 'login required' }));
const requireEdit = (req, res, next) => (auth.canEdit(req, req.user) ? next() : res.status(401).json({ error: 'login required' }));
const requireAdmin = (req, res, next) => (auth.isAdmin(req) ? next() : res.status(401).json({ error: 'admin login required' }));
// Any editor of any page (used for docker list, icon caching)
const requireAnyEditor = (req, res, next) => {
  if (auth.isAdmin(req) || store.listUsers().some((u) => auth.canEdit(req, u))) return next();
  res.status(401).json({ error: 'login required' });
};
const publicUser = (u) => { const { passwordHash, ...rest } = u; return { ...rest, hasPassword: !!passwordHash }; };
// Viewers who can't edit never receive API keys stored in the page.
function forViewer(req, u) {
  const out = publicUser(u);
  if (!auth.canEdit(req, u)) {
    out.widgets = JSON.parse(JSON.stringify(out.widgets));
    const st = out.widgets.weather.station;
    if (st) { st.apiKey = st.apiKey ? '•' : ''; st.appKey = st.appKey ? '•' : ''; }
    for (const m of (out.widgets.services && out.widgets.services.items) || []) for (const k of monitors.SECRET_KEYS) if (m[k]) m[k] = '•';
  }
  return out;
}
const themeList = () => {
  const names = new Set();
  for (const dir of [path.join(PUBLIC, 'themes'), store.DIRS.themes]) {
    try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.css')) names.add(f.slice(0, -4)); } catch {}
  }
  return [...names].sort();
};

// ---------- global info
app.get('/api/info', (req, res) => {
  res.json({
    version: pkg.version,
    build: BUILD,
    themes: themeList(),
    savedThemes: themes.all(),
    docker: docker.available(),
    hostIp: HOST_IP,
    adminConfigured: auth.adminConfigured(),
    isAdmin: auth.isAdmin(req),
    trusted: auth.trusted(req),
    clientIp: auth.clientIp(req),
    users: store.listUsers().map((u) => ({ slug: u.slug, name: u.name, theme: u.theme, private: u.private, title: u.appearance.title })),
  });
});

app.post('/api/login', (req, res) => {
  const user = req.body.slug ? store.getUser(req.body.slug) : null;
  if (auth.login(req, res, user, String(req.body.password || ''))) return res.json({ ok: true, admin: auth.getSession(req).admin });
  setTimeout(() => res.status(401).json({ error: 'Wrong password' }), 600);
});
app.post('/api/logout', (req, res) => { auth.clearSession(res); res.json({ ok: true }); });

// ---------- admin: pages
app.post('/api/users', requireAdmin, (req, res) => {
  const slug = String(req.body.slug || '').toLowerCase().trim();
  if (!store.validSlug(slug)) return res.status(400).json({ error: 'Use 1-32 lowercase letters, numbers or dashes (not a reserved word).' });
  if (store.getUser(slug)) return res.status(409).json({ error: 'That page already exists' });
  const cfg = store.defaultConfig(slug, req.body.name || slug, req.body.theme || 'midnight');
  const src = req.body.cloneFrom && store.getUser(req.body.cloneFrom);
  if (src && auth.canView(req, src)) cfg.items = JSON.parse(JSON.stringify(src.items));
  if (req.body.password) cfg.passwordHash = auth.hashPassword(req.body.password);
  store.saveUser(cfg);
  res.json(publicUser(cfg));
});
// A page with its own password can only be deleted or renamed by someone logged in to it (or a real
// admin login / trusted network) — this matters when ADMIN_PASSWORD is unset and everyone counts as admin.
const requireOwnerIfLocked = (req, res, next) => (!req.user.passwordHash || auth.canEdit(req, req.user)
  ? next() : res.status(401).json({ error: `“${req.user.name || req.user.slug}” has its own password: log in to that page first` }));
app.delete('/api/users/:slug', requireAdmin, loadUser, requireOwnerIfLocked, (req, res) => { push.dropPage(req.user.slug); notices.dropPage(req.user.slug); outbound.dropPage(req.user.slug); assistant.dropPage(req.user.slug); res.json({ ok: store.deleteUser(req.user.slug) }); });
// Change a page's address. Anyone who can edit the page may (its owner, or the admin).
app.post('/api/users/:slug/rename', loadUser, requireEdit, (req, res) => {
  const oldSlug = req.user.slug;
  const nu = store.renameUser(oldSlug, String(req.body.slug || '').toLowerCase().trim());
  if (!nu) return res.status(400).json({ error: 'That address is invalid or already taken (use lowercase letters, numbers or dashes)' });
  push.renamePage(oldSlug, nu.slug);
  notices.renamePage(oldSlug, nu.slug);
  outbound.renamePage(oldSlug, nu.slug);
  assistant.renamePage(oldSlug, nu.slug);
  // Keep whoever was logged in to the page logged in at its new address
  const s = auth.getSession(req);
  if (s.users.includes(oldSlug)) auth.setSession(req, res, { ...s, users: s.users.map((x) => (x === oldSlug ? nu.slug : x)) });
  res.json(publicUser(nu));
});

// ---------- page config
app.get('/api/u/:slug/me', loadUser, (req, res) => {
  const s = auth.getSession(req);
  res.json({
    canView: auth.canView(req, req.user),
    canEdit: auth.canEdit(req, req.user),
    isAdmin: auth.isAdmin(req),
    loggedIn: s.admin || s.users.includes(req.user.slug),
    adminConfigured: auth.adminConfigured(),
    hasPassword: !!req.user.passwordHash,
    // PAGE_PASSWORD_PROMPT=true: ask whoever opens a page that has no password yet to create one
    promptPassword: /^(1|true|yes|on)$/i.test(process.env.PAGE_PASSWORD_PROMPT || '') && !req.user.passwordHash && auth.canEdit(req, req.user),
    private: req.user.private,
    name: req.user.name,
    theme: req.user.theme,
    aiKey: assistant.keySet(),
  });
});
// ---------- saved themes (shared by all pages)
app.get('/api/saved-themes', (req, res) => res.json(themes.all()));
app.post('/api/saved-themes', requireAnyEditor, (req, res) => {
  try { res.json(themes.add(req.body || {}, '', (t) => themeList().includes(t))); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
app.delete('/api/saved-themes/:id', requireAnyEditor, (req, res) => res.json({ ok: themes.remove(req.params.id) }));

app.get('/api/u/:slug', loadUser, requireView, (req, res) => res.json(forViewer(req, req.user)));

const ALLOWED_KEYS = ['name', 'theme', 'private', 'appearance', 'widgets', 'items'];
app.put('/api/u/:slug', loadUser, requireEdit, (req, res) => {
  const body = req.body || {};
  const next = { ...req.user };
  for (const k of ALLOWED_KEYS) if (body[k] !== undefined) next[k] = body[k];
  if (!Array.isArray(next.items)) return res.status(400).json({ error: 'items must be an array' });
  // Never overwrite stored API keys with the masked placeholder a viewer receives
  const oldSt = req.user.widgets.weather.station || {}, newSt = next.widgets && next.widgets.weather && next.widgets.weather.station;
  if (newSt) for (const k of ['apiKey', 'appKey']) if (newSt[k] === '•') newSt[k] = oldSt[k] || '';
  keepSecrets(next.widgets && next.widgets.services && next.widgets.services.items, req.user);
  if (next.appearance && typeof next.appearance === 'object') {
    next.appearance.themeCustom = themes.cleanCustom(next.appearance.themeCustom);
    next.appearance.autoTheme = themes.cleanAuto(next.appearance.autoTheme);
  }
  next.slug = req.user.slug;
  next.passwordHash = req.user.passwordHash;
  next.updatedAt = new Date().toISOString();
  store.saveUser(store.withDefaults(next));
  res.json({ ok: true, updatedAt: next.updatedAt });
});

// A '•' placeholder (what viewers and the editor see) means "keep the stored secret" for that service entry.
function keepSecrets(items, user) {
  const prev = new Map(((user.widgets.services && user.widgets.services.items) || []).map((m) => [m.id, m]));
  for (const m of items || []) for (const k of monitors.SECRET_KEYS) if (m[k] === '•') m[k] = (prev.get(m.id) || {})[k] || '';
}

app.post('/api/u/:slug/password', loadUser, requireEdit, (req, res) => {
  const u = req.user;
  u.passwordHash = req.body.password ? auth.hashPassword(String(req.body.password)) : null;
  if (!u.passwordHash) u.private = false;
  store.saveUser(u);
  if (u.passwordHash) auth.login(req, res, u, String(req.body.password));
  res.json({ ok: true, hasPassword: !!u.passwordHash });
});

app.get('/api/u/:slug/export', loadUser, requireEdit, (req, res) => {
  const { passwordHash, ...data } = req.user;
  res.setHeader('Content-Disposition', `attachment; filename="jarvis-${req.user.slug}-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ jarvisExport: 1, version: pkg.version, ...data });
});

// ---------- uploads (raw body; filename optional)
const UPLOAD_KINDS = { background: 'backgrounds', icon: 'icons' };
app.post('/api/u/:slug/upload', loadUser, requireEdit, express.raw({ type: () => true, limit: '40mb' }), (req, res) => {
  const kind = UPLOAD_KINDS[req.query.kind] || 'backgrounds';
  const ext = icons.extFrom(req.headers['content-type'], String(req.query.name || ''));
  if (!ext || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Please upload an image (png, jpg, webp, gif, svg, avif)' });
  const dir = path.join(store.DIRS.uploads, req.user.slug, kind);
  fs.mkdirSync(dir, { recursive: true });
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, name), req.body);
  res.json({ url: `/uploads/${req.user.slug}/${kind}/${name}` });
});
app.get('/api/u/:slug/uploads', loadUser, requireEdit, (req, res) => {
  const dir = path.join(store.DIRS.uploads, req.user.slug, 'backgrounds');
  let files = [];
  try { files = fs.readdirSync(dir).map((f) => `/uploads/${req.user.slug}/backgrounds/${f}`); } catch {}
  res.json({ backgrounds: files });
});
app.delete('/api/u/:slug/uploads', loadUser, requireEdit, (req, res) => {
  const url = String(req.query.url || '');
  const prefix = `/uploads/${req.user.slug}/`;
  if (!url.startsWith(prefix) || url.includes('..')) return res.status(400).json({ error: 'bad path' });
  fs.rmSync(path.join(store.DIRS.uploads, url.slice('/uploads/'.length)), { force: true });
  res.json({ ok: true });
});

// ---------- widgets data
app.get('/api/u/:slug/calendar', loadUser, requireView, wrap(async (req, res) => {
  const w = req.user.widgets.calendar;
  res.json(await calendar.eventsFor(w.feeds || [], w.days || 14));
}));

app.get('/api/weather', wrap(async (req, res) => {
  const { lat, lon, units } = req.query;
  if (!isFinite(lat) || !isFinite(lon)) return res.status(400).json({ error: 'lat/lon required' });
  res.json(await weather.forecast(lat, lon, units));
}));
app.get('/api/u/:slug/station', loadUser, requireView, wrap(async (req, res) => {
  const st = req.user.widgets.weather.station || {};
  if (!st.enabled) return res.json({ enabled: false });
  try { res.json({ enabled: true, ...(await weather.ambient(st)) }); } catch (e) { res.json({ enabled: true, error: e.message }); }
}));
app.get('/api/u/:slug/ham', loadUser, requireView, wrap(async (req, res) => {
  const h = req.user.widgets.ham || {};
  if (!h.enabled) return res.json({ enabled: false });
  const wx = req.user.widgets.weather || {};
  res.json({ enabled: true, ...(await ham.report(h, wx.lat, wx.lon)) });
}));
app.get('/api/geocode', wrap(async (req, res) => res.json(await weather.geocode(String(req.query.q || '').slice(0, 100)))));

app.get('/api/u/:slug/stats', loadUser, requireView, (req, res) => {
  if (!req.user.widgets.stats.public && !auth.canEdit(req, req.user)) return res.status(403).json({ error: 'hidden' });
  res.json(stats.getStats());
});

app.get('/api/u/:slug/docker', loadUser, requireView, wrap(async (req, res) => {
  if (!req.user.widgets.docker.public && !auth.canEdit(req, req.user)) return res.status(403).json({ error: 'hidden' });
  const list = await docker.listContainers();
  if (!list) return res.json({ available: false, containers: [] });
  res.json({ available: true, containers: list.map(({ id, name, title, state, status, health, url, icon, stack }) => ({ id, name, title, state, status, health, url, icon, stack })) });
}));
app.get('/api/docker/containers', requireAnyEditor, wrap(async (req, res) => {
  const list = await docker.listContainers();
  res.json({ available: !!list, hostIp: HOST_IP, containers: list || [] });
}));

// Status for each app: HTTP reachability (pinged from the server, so LAN addresses work) + linked container state
const pingCache = cached(45 * 1000);
// Any HTTP answer (even 401/403/404) means the service is up; only no answer or 5xx counts as down.
const ping = (url, fresh) => (fresh ? monitors.checkHttp(url) : pingCache(url, () => monitors.checkHttp(url)));
// A tile's own check: { type: 'http' | 'tcp' | 'ping', target } (target empty = the tile's address)
const CHECKS = new Set(['http', 'tcp', 'ping']);
const runTileCheck = (a, fresh) => {
  const go = () => monitors.runCheck(a.check.type, a.check.target, a.url);
  return fresh ? go() : pingCache(`${a.check.type}|${a.check.target || ''}|${a.url}`, go);
};
// App (self-hosted: gets an online dot) or website (just a link: never checked)?
// An explicit choice wins; when unset, anything on the home network counts as an app.
function isHomeHost(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return false; }
  if (!h.includes('.') || h === 'localhost') return true;
  if (/\.(local|lan|home|internal|localdomain|home\.arpa|ts\.net)$/.test(h)) return true;
  if (isOverridden(h)) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (m) { const a = +m[1], b = +m[2]; return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127); }
  return /^(fd|fc|fe80)/.test(h);
}
function kindOf(a) {
  if (a.kind === 'link' || a.kind === 'app') return a.kind;
  if (a.ping === false) return 'link';
  if (a.container || (a.check && CHECKS.has(a.check.type))) return 'app';
  return isHomeHost(a.url) ? 'app' : 'auto';
}

// Match an app to a container by name/title/image when it isn't linked explicitly.
const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function matchContainer(app, containers) {
  if (app.container) return containers.find((c) => c.name === app.container) || null;
  if (app.autoContainer === false) return null;
  const keys = new Set([norm(app.name)]);
  if (app.icon && app.icon.startsWith('di:')) keys.add(norm(app.icon.slice(3)));
  try { const h = new URL(app.url).hostname.split('.'); if (h.length > 2 && !/^\d+$/.test(h[0])) keys.add(norm(h[0])); } catch {}
  let best = null, score = 0;
  for (const c of containers) {
    const fields = [norm(c.name), norm(c.title), norm((c.image || '').split('@')[0].split(':')[0].split('/').pop())];
    for (const k of keys) {
      if (k.length < 3) continue;
      for (const f of fields) {
        const sc = f === k ? 3 : f.startsWith(k) || k.startsWith(f) && f.length >= 4 ? 2 : f.includes(k) ? 1 : 0;
        if (sc > score) { score = sc; best = c; }
      }
    }
  }
  return best;
}
// Status of every app on a page (also used by the push-alert monitor)
async function pageStatus(user, fresh) {
  const apps = [];
  for (const it of user.items) {
    if (it.type === 'folder') apps.push(...(it.items || [])); else apps.push(it);
  }
  const out = {};
  let containers = null;
  try { containers = await docker.listContainers(); } catch {}
  await Promise.all(apps.map(async (a) => {
    const s = {};
    let kind = kindOf(a);
    const own = a.check && CHECKS.has(a.check.type) && !a.container; // an explicit check beats guessing a container
    const c = kind !== 'link' && !own && containers ? matchContainer(a, containers) : null;
    // Unset and not on the home network: a public website, unless a container matches it.
    if (kind === 'auto') kind = c ? 'app' : 'link';
    s.kind = kind;
    if (kind === 'link') { out[a.id] = s; return; }
    if (c) {
      // A known container decides the status; no web request needed.
      s.container = { name: c.name, state: c.state, status: c.status, health: c.health, auto: !a.container };
    } else if (a.container && containers) {
      s.container = { name: a.container, state: 'missing' };
    } else if (own) {
      Object.assign(s, await runTileCheck(a, fresh), { via: a.check.type });
    } else if (/^https?:\/\//.test(a.url || '')) {
      Object.assign(s, await ping(a.url, fresh));
    }
    out[a.id] = s;
  }));
  return out;
}
app.get('/api/u/:slug/status', loadUser, requireView, wrap(async (req, res) => {
  res.json(await pageStatus(req.user, req.query.fresh === '1' && auth.canEdit(req, req.user)));
}));

// ---------- Services widget: standalone checks + Uptime Kuma / Proxmox / Home Assistant
app.get('/api/u/:slug/services', loadUser, requireView, wrap(async (req, res) => {
  const w = req.user.widgets.services || {};
  const fresh = req.query.fresh === '1' && auth.canEdit(req, req.user);
  const items = (w.items || []).filter((m) => m.enabled !== false);
  const out = await Promise.all(items.map(async (m) => ({ id: m.id, name: m.name || '', type: m.type, ...(await monitors.runService(m, fresh)) })));
  res.json(out);
}));
// Try an entry from the editor before saving it ('•' = use the stored token for that entry)
app.post('/api/u/:slug/services/test', loadUser, requireEdit, wrap(async (req, res) => {
  const m = { ...(req.body || {}) };
  keepSecrets([m], req.user);
  res.json(await monitors.runService(m, true));
}));

// ---------- Ask JARVIS (Claude). Streams server-sent events: text pieces, tool use, done or error.
const askAllowed = (req) => {
  const a = req.user.widgets.assistant || {};
  return a.enabled && (a.viewers || auth.canEdit(req, req.user));
};
app.post('/api/u/:slug/assistant', loadUser, requireView, async (req, res) => {
  if (!askAllowed(req)) return res.status(403).json({ error: 'The assistant is off for this page' });
  if (!assistant.keySet()) return res.status(503).json({ error: 'No ANTHROPIC_API_KEY is set on the server' });
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });
  const send = (ev) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`); };
  try {
    await assistant.converse({ user: req.user, canEdit: auth.canEdit(req, req.user), history: (req.body || {}).messages, timeZone: (req.body || {}).timeZone, pageStatus: (u) => pageStatus(u, false), send, signal: ac.signal });
  } catch (e) {
    if (!ac.signal.aborted) {
      if (!e.status || e.status >= 500) console.warn(`[jarvis] assistant: ${e.message}`);
      send({ t: 'error', message: assistant.errorText(e) });
    }
  }
  res.end();
});
app.get('/api/u/:slug/assistant/usage', loadUser, requireEdit, (req, res) => res.json({ keySet: assistant.keySet(), usage: assistant.usageFor(req.user.slug), models: assistant.MODELS }));

// ---------- push notifications (alerts when an app or service goes down)
// Everything the monitor watches on a page, as up/down checks
async function pageChecks(user) {
  const checks = [];
  const names = new Map();
  for (const it of user.items) for (const a of it.type === 'folder' ? it.items || [] : [it]) names.set(a.id, a.name);
  const st = await pageStatus(user, false);
  for (const [id, s] of Object.entries(st)) {
    let state = '', why = '';
    if (s.container) {
      const ok = s.container.state === 'running' && s.container.health !== 'unhealthy';
      state = ok ? 'up' : 'down';
      why = s.container.state === 'running' ? (ok ? 'container running' : 'container unhealthy') : s.container.state === 'missing' ? 'container not found' : `container ${s.container.state}`;
    } else if ('up' in s) {
      state = s.up ? 'up' : 'down';
      why = s.error || (s.code ? `HTTP ${s.code}` : s.detail || '');
    }
    if (state) checks.push({ key: `app:${id}`, name: names.get(id) || 'App', state, why, group: 'apps' });
  }
  const w = user.widgets.services || {};
  if (w.enabled) {
    for (const m of (w.items || []).filter((x) => x.enabled !== false)) {
      const r = await monitors.runService(m, false);
      if (r.error) { checks.push({ key: `svc:${m.id}`, name: m.name || m.type, state: 'down', why: r.error, group: 'services' }); continue; }
      checks.push({ key: `svc:${m.id}`, name: m.name || m.type, state: 'up', why: '', group: 'services' });
      for (const row of r.rows || []) if (row.state === 'up' || row.state === 'down') {
        checks.push({ key: `svc:${m.id}:${row.name}`, name: row.name, state: row.state, why: row.state === 'down' ? row.detail || row.value || '' : '', group: 'services' });
      }
    }
  }
  return checks;
}
outbound.setInstance(push.publicKey());
push.watch(outbound.slugsWithDestinations, (slug, page, events) => { if (events.length) outbound.sendStatus(slug, events); });
push.start(pageChecks, (slug) => store.getUser(slug));

app.get('/api/push/key', (req, res) => res.json({ publicKey: push.publicKey() }));
app.post('/api/u/:slug/push/subscribe', loadUser, requireView, (req, res) => {
  const b = req.body || {};
  try { const e = push.subscribe(req.user.slug, b.subscription, b.label, b.prefs); res.json({ ok: true, prefs: e.prefs }); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/u/:slug/push/unsubscribe', loadUser, requireView, (req, res) => res.json({ ok: push.unsubscribe(req.user.slug, String((req.body || {}).endpoint || '')) }));
// This device's settings (by its endpoint) — the endpoint is the device's own secret, so no edit rights needed
app.post('/api/u/:slug/push/me', loadUser, requireView, (req, res) => {
  const s = push.find(req.user.slug, String((req.body || {}).endpoint || ''));
  res.json(s ? { subscribed: true, prefs: s.prefs, label: s.label } : { subscribed: false });
});
app.post('/api/u/:slug/push/test', loadUser, requireView, wrap(async (req, res) => {
  const s = push.find(req.user.slug, String((req.body || {}).endpoint || ''));
  if (!s) return res.status(404).json({ error: 'This device is not signed up for alerts' });
  try {
    await push.send(s, { title: 'Alerts are working', body: `You’ll be told here when something on ${req.user.name || req.user.slug}’s dashboard goes down.`, url: `/${req.user.slug}`, icon: `/app-icons/${['jarvis', 'floral', 'midnight', 'daylight'].includes(req.user.theme) ? req.user.theme : 'midnight'}-192.png`, tag: `${req.user.slug}:test` });
    res.json({ ok: true });
  } catch (e) { res.status(502).json({ error: `The push service refused it: ${e.statusCode || ''} ${e.body || e.message}`.trim() }); }
}));
// Devices getting alerts for this page (for its owner to see and remove)
app.get('/api/u/:slug/push/devices', loadUser, requireEdit, (req, res) => {
  res.json(push.forPage(req.user.slug).map((s) => ({ id: s.endpoint.slice(-16), label: s.label, created: s.created, prefs: s.prefs })));
});
app.delete('/api/u/:slug/push/devices/:id', loadUser, requireEdit, (req, res) => {
  const s = push.forPage(req.user.slug).find((x) => x.endpoint.slice(-16) === req.params.id);
  res.json({ ok: !!s && push.unsubscribe(req.user.slug, s.endpoint) });
});

// ---------- webhook notices
// Other apps post to /hook/<secret>; anything is accepted: JSON in many dialects, form posts, plain text,
// or a GET with ?title=&message=. The secret in the address is the only key, so treat it like a password.
const hookRate = new Map(); // token → { n, t }
const hookBody = [express.urlencoded({ extended: false, limit: '256kb' }), express.text({ type: (req) => !req.is('application/json') && !req.is('application/x-www-form-urlencoded'), limit: '256kb' })];
app.all('/hook/:token', ...hookBody, (req, res) => {
  const hook = notices.byToken(req.params.token);
  if (!hook) return res.status(404).json({ error: 'Unknown webhook' });
  // Something this dashboard sent itself (an outgoing webhook pointed back here): ignore, or it would loop
  if (req.get('x-jarvis-out') && req.get('x-jarvis-out') === outbound.instance()) return res.json({ ok: true, ignored: 'sent by this dashboard' });
  const user = store.getUser(hook.slug);
  if (!user) return res.status(404).json({ error: 'Unknown webhook' });
  const r = hookRate.get(hook.token) || { n: 0, t: Date.now() };
  if (Date.now() - r.t > 60e3) { r.n = 0; r.t = Date.now(); }
  if (++r.n > 120) return res.status(429).json({ error: 'Too many notices, slow down' });
  hookRate.set(hook.token, r);
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'GET') return res.status(405).end();
  const q = Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v)]));
  const body = req.method === 'GET' ? '' : req.body;
  if (req.method === 'GET' && !q.title && !q.message) return res.json({ ok: true, hook: hook.name, hint: 'POST a notice here, or GET with ?title=…&message=…' });
  const out = takeNotices(user, hook, notices.parse(body, req.headers, q));
  notices.touchHook(hook);
  res.json({ ok: true, notices: out });
});
function takeNotices(user, hook, events) {
  const quiet = notices.inQuiet(user.widgets.notices && user.widgets.notices.quiet);
  return events.map((ev) => {
    const { notice, push: why } = notices.record(user.slug, hook, ev);
    if (why && !ev.test) queueNoticePush(user, notice, why, quiet);
    return { id: notice.id, title: notice.title, level: notice.level, count: notice.count, resolved: !!notice.resolved, alert: !!why && !ev.test };
  });
}
// Notices that arrive together (a backup run, a burst of alerts) go out as one notification per device.
const noticeQueue = new Map(); // slug → { items: [], timer }
function queueNoticePush(user, notice, why, quiet) {
  const q = noticeQueue.get(user.slug) || { items: [] };
  q.items = q.items.filter((x) => x.notice.id !== notice.id);
  q.items.push({ notice, why, quiet });
  clearTimeout(q.timer);
  q.timer = setTimeout(() => { noticeQueue.delete(user.slug); flushNotices(user.slug, q.items).catch((e) => console.warn(`[jarvis] notice push failed: ${e.message}`)); }, 4000);
  noticeQueue.set(user.slug, q);
}
async function flushNotices(slug, items) {
  const u = store.getUser(slug);
  if (!u) return;
  const icon = `/app-icons/${['jarvis', 'floral', 'midnight', 'daylight'].includes(u.theme) ? u.theme : 'midnight'}-192.png`;
  outbound.sendNotices(slug, items, notices.wants).catch((e) => console.warn(`[jarvis] outgoing webhooks: ${e.message}`));
  const sent = new Set();
  for (const sub of push.forPage(slug)) {
    const mine = items.filter((x) => notices.wants(sub.prefs, x.notice, x.why, x.quiet));
    if (!mine.length) continue;
    try { await push.send(sub, notices.pushMessage(slug, icon, mine)); mine.forEach((x) => sent.add(x.notice.id)); } catch {}
  }
  for (const id of sent) notices.markPushed(slug, id);
}

app.get('/api/u/:slug/notices', loadUser, requireView, (req, res) => res.json({ notices: notices.visible(req.user.slug), canEdit: auth.canEdit(req, req.user) }));
app.delete('/api/u/:slug/notices/:id', loadUser, requireEdit, (req, res) => res.json({ ok: notices.dismiss(req.user.slug, req.params.id) }));
app.post('/api/u/:slug/notices/:id/resolve', loadUser, requireEdit, (req, res) => res.json({ ok: notices.resolve(req.user.slug, req.params.id) }));
app.post('/api/u/:slug/notices-clear', loadUser, requireEdit, (req, res) => { notices.clear(req.user.slug, req.body && req.body.which === 'all' ? 'all' : 'done'); res.json({ ok: true }); });
// Webhook addresses: only people who can edit the page see them
app.get('/api/u/:slug/hooks', loadUser, requireEdit, (req, res) => res.json(notices.hooksFor(req.user.slug)));
app.post('/api/u/:slug/hooks', loadUser, requireEdit, (req, res) => {
  const h = notices.createHook(req.user.slug, String((req.body || {}).name || ''), String((req.body || {}).source || ''));
  // The first webhook turns the Notices widget on
  const u = req.user;
  if (!u.widgets.notices || !u.widgets.notices.enabled) { u.widgets.notices = { ...(u.widgets.notices || {}), enabled: true }; store.saveUser(store.withDefaults(u)); }
  res.json(h);
});
app.patch('/api/u/:slug/hooks/:id', loadUser, requireEdit, (req, res) => {
  const h = notices.updateHook(req.user.slug, req.params.id, req.body || {});
  h ? res.json(h) : res.status(404).json({ error: 'Not found' });
});
app.delete('/api/u/:slug/hooks/:id', loadUser, requireEdit, (req, res) => res.json({ ok: notices.deleteHook(req.user.slug, req.params.id) }));
// Try a hook from Settings: either a sample for its source, or what was typed
app.post('/api/u/:slug/hooks/:id/test', loadUser, requireEdit, (req, res) => {
  const hook = notices.hooksFor(req.user.slug).find((h) => h.id === req.params.id);
  if (!hook) return res.status(404).json({ error: 'Not found' });
  const ev = notices.parse({ title: `Test from ${hook.name}`, message: 'If your devices have alerts on, they get this too.', severity: 'warning', key: `test-${Date.now()}` }, {}, {});
  res.json({ ok: true, notices: takeNotices(req.user, hook, ev) });
});

// Outgoing webhooks (Settings → Alerts → Send to other apps). Editors only: URLs and tokens are secrets.
const baseOf = (req) => `${req.protocol}://${req.get('host')}`;
function notOwnHook(body) {
  const m = /\/hook\/([\w-]{16,})/.exec(String((body && body.url) || ''));
  if (m && notices.byToken(m[1])) throw Object.assign(new Error('That is one of this dashboard’s own webhook addresses: sending there would loop'), { status: 400 });
}
const outRoute = (fn) => (req, res) => { try { notOwnHook(req.body); res.json(fn(req)); } catch (e) { res.status(e.status || 400).json({ error: e.message }); } };
app.get('/api/u/:slug/hooks-out', loadUser, requireEdit, (req, res) => res.json(outbound.listView(req.user.slug)));
app.post('/api/u/:slug/hooks-out', loadUser, requireEdit, outRoute((req) => outbound.create(req.user.slug, req.body, baseOf(req))));
app.put('/api/u/:slug/hooks-out/:id', loadUser, requireEdit, outRoute((req) => {
  const d = outbound.update(req.user.slug, req.params.id, req.body, baseOf(req));
  if (!d) throw Object.assign(new Error('Not found'), { status: 404 });
  return d;
}));
app.delete('/api/u/:slug/hooks-out/:id', loadUser, requireEdit, (req, res) => res.json({ ok: outbound.remove(req.user.slug, req.params.id) }));
app.post('/api/u/:slug/hooks-out-test', loadUser, requireEdit, wrap(async (req, res) => {
  try { notOwnHook(req.body); res.json(await outbound.test(req.user.slug, req.body, baseOf(req))); }
  catch (e) { res.status(e.status || 400).json({ error: e.message }); }
}));

// ---------- icons
app.get('/api/icons/guess', requireAnyEditor, wrap(async (req, res) => res.json({ icon: await icons.guessIcon(req.query.name, req.query.url) })));
app.post('/api/icons/cache', requireAnyEditor, wrap(async (req, res) => {
  let url = String(req.body.url || '');
  if (url.startsWith('di:')) url = icons.DI_BASE + url.slice(3) + '.png';
  res.json({ url: await icons.cacheRemote(url) });
}));
// A site's own icon: apple-touch-icon / icon links, then /favicon.ico. r is a fetched page.
async function siteIcon(r) {
  const html = r.body.toString('utf8');
  const links = [...html.matchAll(/<link[^>]+>/gi)].map((m) => m[0]).filter((l) => /rel=["'][^"']*(apple-touch-icon|icon)[^"']*["']/i.test(l));
  links.sort((a, b) => (/apple-touch/i.test(b) ? 1 : 0) - (/apple-touch/i.test(a) ? 1 : 0));
  const cands = links.map((l) => (/href=["']([^"']+)["']/i.exec(l) || [])[1]).filter(Boolean).map((h) => new URL(h.replace(/&amp;/g, '&'), r.url).toString());
  cands.push(new URL('/favicon.ico', r.url).toString());
  for (const c of cands) { try { return await icons.cacheRemote(c); } catch {} }
  return '';
}
app.get('/api/icons/favicon', requireAnyEditor, wrap(async (req, res) => {
  const r = await request(String(req.query.url || ''), { timeout: 8000, maxBytes: 1e6 });
  const url = await siteIcon(r);
  url ? res.json({ url }) : res.status(404).json({ error: 'No icon found' });
}));

// Quick add: turn a pasted address into a name, an icon and app-or-website.
const decodeEntities = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n));
function pageName(html, url) {
  const meta = (attr, val) => {
    const tag = [...html.matchAll(/<meta[^>]+>/gi)].map((m) => m[0]).find((t) => new RegExp(`${attr}=["']${val}["']`, 'i').test(t));
    return tag ? (/content=["']([^"']*)["']/i.exec(tag) || [])[1] : '';
  };
  let n = meta('property', 'og:site_name') || meta('name', 'application-name') || meta('name', 'apple-mobile-web-app-title');
  if (!n) {
    const t = (/<title[^>]*>([^<]*)<\/title>/i.exec(html) || [])[1] || '';
    // "Inbox (3) - Gmail" → the part that looks like the product: the shortest piece around - | · — :
    const parts = decodeEntities(t).split(/\s+[-|·—:]\s+/).map((x) => x.trim()).filter(Boolean);
    n = parts.length > 1 ? parts.sort((a, b) => a.length - b.length)[0] : parts[0] || '';
  }
  n = decodeEntities(n || '').replace(/\s+/g, ' ').trim();
  if (!n || n.length > 40 || /^(home|index|login|sign in|dashboard|welcome)$/i.test(n)) {
    const h = new URL(url).hostname.split('.');
    const label = /^\d+$/.test(h[h.length - 1]) ? new URL(url).hostname : h.length > 2 && /^(www|app|my)$/.test(h[0]) ? h[1] : h[0];
    n = n && n.length <= 40 && !/^\d/.test(label) ? n : /^[\d.:]+$/.test(label) ? label : label.split(/[-_]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }
  return n;
}
app.get('/api/link-info', requireAnyEditor, wrap(async (req, res) => {
  let url = String(req.query.url || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = (isHomeHost('http://' + url) ? 'http://' : 'https://') + url;
  try { url = new URL(url).toString(); } catch { return res.status(400).json({ error: 'That is not a web address' }); }
  const out = { url, name: '', icon: '', kind: isHomeHost(url) ? 'app' : 'link' };
  let r = null;
  try { r = await request(url, { timeout: 8000, maxBytes: 1e6 }); } catch {}
  out.name = pageName(r ? r.body.toString('utf8') : '', url);
  out.reachable = !!r && r.status < 500;
  out.icon = await icons.guessIcon(out.name, url);
  if (!out.icon && r) out.icon = await siteIcon(r);
  res.json(out);
}));

// ---------- heimdall import
app.get('/api/heimdall/status', requireAnyEditor, (req, res) => res.json(heimdall.status()));
function mergeItems(user, imported, mode) {
  if (mode === 'replace') { user.items = imported; return imported.length; }
  const key = (a) => `${(a.name || '').toLowerCase()}|${(a.url || '').toLowerCase()}`;
  const existing = new Set();
  for (const it of user.items) { if (it.type === 'folder') (it.items || []).forEach((a) => existing.add(key(a))); else existing.add(key(it)); }
  let added = 0;
  for (const it of imported) {
    if (it.type === 'folder') {
      it.items = it.items.filter((a) => !existing.has(key(a)));
      const same = user.items.find((x) => x.type === 'folder' && x.name.toLowerCase() === it.name.toLowerCase());
      if (same) { same.items.push(...it.items); added += it.items.length; } else if (it.items.length) { user.items.push(it); added += it.items.length; }
    } else if (!existing.has(key(it))) { user.items.push(it); added++; }
  }
  return added;
}
app.post('/api/u/:slug/import/heimdall', loadUser, requireEdit, wrap(async (req, res) => {
  const { data, mode, heimdallUrl, tagsAsFolders = true, onlyPinned = false, source, userId } = req.body;
  const opts = { heimdallUrl, tagsAsFolders, onlyPinned, userId: userId === '' || userId == null ? null : +userId };
  let items;
  try {
    items = source === 'mounted' ? await heimdall.importMounted(opts) : await heimdall.importExport(data, opts);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const user = store.getUser(req.user.slug);
  const added = mergeItems(user, items, mode);
  store.saveUser(user);
  const count = (arr) => arr.reduce((n, i) => n + (i.type === 'folder' ? i.items.length : 1), 0);
  const withIcon = items.flatMap((i) => (i.type === 'folder' ? i.items : [i])).filter((i) => i.icon).length;
  res.json({ ok: true, found: count(items), added, withIcon, folders: items.filter((i) => i.type === 'folder').length });
}));

// ---------- pages
const sendPage = (file) => (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC, file));
};

// ---------- installable app (PWA): one installable app per page
const APP_COLORS = { jarvis: ['#03121c', '#03121c'], floral: ['#fff0f5', '#fff0f5'], midnight: ['#0d1020', '#0d1020'], daylight: ['#f4f7fb', '#f4f7fb'] };
const appTheme = (u) => (APP_COLORS[u.theme] ? u.theme : u.theme === 'moonlit' ? 'floral' : 'midnight'); // newer themes borrow an icon set
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
app.get('/:slug/manifest.webmanifest', (req, res) => {
  const u = store.getUser(req.params.slug);
  if (!u) return res.status(404).json({ error: 'No such page' });
  const t = appTheme(u), [bg, theme] = APP_COLORS[t];
  const title = (u.appearance && u.appearance.title) || u.name || u.slug;
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'no-cache');
  res.json({
    id: `/${u.slug}`,
    name: title === u.name ? title : `${u.name} · ${title}`,
    short_name: u.name || u.slug,
    description: 'Home dashboard',
    start_url: `/${u.slug}?app=1`,
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: bg,
    theme_color: theme,
    icons: [
      { src: `/app-icons/${t}-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `/app-icons/${t}-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `/app-icons/${t}-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Edit dashboard', url: `/${u.slug}?edit=1`, icons: [{ src: `/app-icons/${t}-192.png`, sizes: '192x192' }] },
      { name: 'Settings', url: `/${u.slug}?settings=1`, icons: [{ src: `/app-icons/${t}-192.png`, sizes: '192x192' }] },
    ],
  });
});
let dashHtml = null;
const dashPage = (req, res) => {
  const u = store.getUser(req.params.slug);
  if (!dashHtml || process.env.NODE_ENV === 'development') dashHtml = fs.readFileSync(path.join(PUBLIC, 'dash.html'), 'utf8');
  const t = appTheme(u);
  const tags = [
    `<link rel="manifest" href="/${esc(u.slug)}/manifest.webmanifest">`,
    `<link rel="apple-touch-icon" href="/app-icons/${t}-apple-180.png">`,
    `<meta name="theme-color" content="${APP_COLORS[t][1]}">`,
    `<meta name="mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-title" content="${esc(u.name || u.slug)}">`,
  ].join('\n  ');
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(dashHtml.replace('<!--app-->', tags));
};
app.get('/', (req, res, next) => {
  if (DEFAULT_USER && store.getUser(DEFAULT_USER)) return res.redirect(302, '/' + DEFAULT_USER);
  next();
}, sendPage('index.html'));
app.get('/:slug', (req, res, next) => (store.getUser(req.params.slug) ? next() : res.status(404).sendFile(path.join(PUBLIC, 'index.html'))), dashPage);
app.get('/:slug/', (req, res) => res.redirect(301, '/' + req.params.slug));
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

// Bad request bodies (broken JSON, too large): a short answer, never a stack trace
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.warn(`[jarvis] ${req.method} ${req.path}: ${err.message}`);
  res.status(status).json({ error: status === 400 && err.type === 'entity.parse.failed' ? 'The body is not valid JSON' : status === 413 ? 'Too large' : status >= 500 ? 'Server error' : err.message });
});

app.listen(PORT, () => {
  console.log(`[jarvis] build ${BUILD.number} (${BUILD.sha}) listening on :${PORT}`);
  console.log(`[jarvis] pages: ${store.listUsers().map((u) => '/' + u.slug).join(', ')}`);
  if (!auth.adminConfigured()) console.log('[jarvis] WARNING: ADMIN_PASSWORD not set — all pages without their own password are editable by anyone.');
  console.log(`[jarvis] docker: ${docker.available() ? 'connected' : 'not available'}; heimdall import folder: ${heimdall.status().mounted ? 'found' : 'not mounted'}`);
});
