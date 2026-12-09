'use strict';
// Import apps from Heimdall: its JSON export, its data folder (app.sqlite + icons), or its running web page.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { request, getJson } = require('./net');
const icons = require('./icons');
const { newId } = require('./store');

const HEIMDALL_DIR = process.env.HEIMDALL_DIR || '/heimdall';

function findDb(dir = HEIMDALL_DIR) {
  for (const f of ['www/app.sqlite', 'app.sqlite', 'database/app.sqlite', 'config/www/app.sqlite']) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function readDb(dbFile) {
  const { DatabaseSync } = require('node:sqlite');
  const tmp = path.join(os.tmpdir(), `heimdall-${Date.now()}.sqlite`);
  fs.copyFileSync(dbFile, tmp); // work on a copy so the mount can stay read-only
  const db = new DatabaseSync(tmp, { readOnly: true });
  try {
    const rows = db.prepare('SELECT * FROM items WHERE deleted_at IS NULL ORDER BY "order" ASC').all();
    let itemTag = [];
    try { itemTag = db.prepare('SELECT item_id, tag_id FROM item_tag').all(); } catch {}
    let users = [];
    try { users = db.prepare('SELECT id, username FROM users').all(); } catch {}
    return { rows, itemTag, users };
  } finally {
    db.close();
    fs.rmSync(tmp, { force: true });
  }
}

function status() {
  const db = findDb();
  if (!db) return { mounted: false, dir: HEIMDALL_DIR };
  try {
    const { rows, users } = readDb(db);
    return { mounted: true, dir: HEIMDALL_DIR, items: rows.filter((r) => +r.type !== 1).length, tags: rows.filter((r) => +r.type === 1).length, users };
  } catch (e) {
    return { mounted: true, dir: HEIMDALL_DIR, error: e.message };
  }
}

// Heimdall's list of supported apps (appid → icon)
let appList = null;
async function heimdallApps() {
  if (appList) return appList;
  try {
    const d = await getJson('https://appslist.heimdall.site/list.json', { timeout: 10000, insecure: false });
    appList = new Map((d.apps || []).map((a) => [a.appid, a]));
  } catch {
    appList = new Map();
  }
  return appList;
}

// Scrape a running Heimdall page for title → icon URL (follows tag pages too).
async function scrapeIcons(baseUrl) {
  const map = new Map();
  if (!baseUrl) return map;
  const base = baseUrl.replace(/\/+$/, '');
  const seen = new Set();
  const visit = async (url, depth) => {
    if (seen.has(url) || seen.size > 40) return;
    seen.add(url);
    let html;
    try { html = (await request(url, { timeout: 10000 })).body.toString('utf8'); } catch { return; }
    const re = /<section class="item-container[^"]*"[^>]*data-name="([^"]*)"[\s\S]*?(?:<img[^>]*class="app-icon"[^>]*src="([^"]+)")?[\s\S]*?<\/section>/g;
    let m;
    while ((m = re.exec(html))) {
      const title = m[1].replace(/&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"');
      const img = /<img[^>]*class="app-icon"[^>]*src="([^"]+)"/.exec(m[0]);
      if (img && !map.has(title.toLowerCase())) map.set(title.toLowerCase(), new URL(img[1], base + '/').toString());
    }
    if (depth < 1) {
      const tags = [...new Set([...html.matchAll(/href="([^"]*\/tag\/[^"]+)"/g)].map((x) => new URL(x[1], base + '/').toString()))];
      for (const t of tags) await visit(t, depth + 1);
    }
  };
  await visit(base + '/', 0);
  return map;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// Resolve an icon for a normalized Heimdall item. Order: local file → running Heimdall → Heimdall app list → dashboard-icons.
async function resolveIcon(it, ctx) {
  const icon = it.icon || '';
  try {
    if (/^https?:\/\//.test(icon)) return await icons.cacheRemote(icon);
    if (icon && ctx.dir) {
      const rel = icon.replace(/^\/?(storage\/)?/, '');
      for (const p of [path.join(ctx.dir, 'www', rel), path.join(ctx.dir, rel), path.join(ctx.dir, 'www', 'icons', path.basename(rel)), path.join(ctx.dir, 'storage', 'app', 'public', rel)]) {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          const ext = icons.extFrom('', p);
          if (ext) return icons.saveBuffer(fs.readFileSync(p), ext);
        }
      }
    }
    if (icon && ctx.url) return await icons.cacheRemote(`${ctx.url.replace(/\/+$/, '')}/storage/${icon.replace(/^\/?(storage\/)?/, '')}`);
  } catch {}
  const scraped = ctx.scraped && ctx.scraped.get(String(it.title).toLowerCase());
  if (scraped) { try { return await icons.cacheRemote(scraped); } catch {} }
  if (it.appid && ctx.apps) {
    const a = ctx.apps.get(it.appid);
    if (a && a.icon) { try { return await icons.cacheRemote(`https://appslist.heimdall.site/icons/${a.icon}`); } catch {} }
  }
  const cls = /\\([A-Za-z0-9]+)$/.exec(it.class || '');
  return (await icons.guessIcon(cls ? cls[1] : it.title, it.url)) || '';
}

const isHex = (c) => /^#[0-9a-f]{3,8}$/i.test(c || '');

function toApp(it, icon) {
  return {
    id: newId(), type: 'app', name: it.title || 'App', url: it.url || '', icon,
    color: isHex(it.colour) && !/^#(161b1f|222|222222)$/i.test(it.colour) ? it.colour : '',
    description: it.description || '',
  };
}

// Normalize either a JSON export or DB rows into { apps: [...], folders: [...] } in Heimdall's order.
function buildTree(rows, itemTag, { tagsAsFolders = true, onlyPinned = false, userId = null } = {}) {
  const live = rows.filter((r) => userId == null || r.user_id == null || +r.user_id === +userId);
  const tags = live.filter((r) => +r.type === 1);
  const apps = live.filter((r) => +r.type !== 1);
  const tagsOf = new Map();
  for (const { item_id, tag_id } of itemTag) {
    if (!tagsOf.has(item_id)) tagsOf.set(item_id, []);
    tagsOf.get(item_id).push(+tag_id);
  }
  const top = [];
  const folders = new Map();
  for (const t of tags) folders.set(+t.id, { tag: t, order: +t.order || 0, apps: [] });
  for (const a of apps) {
    const tIds = (tagsOf.get(a.id) || []).filter((id) => id !== 0 && folders.has(id));
    if (tagsAsFolders && tIds.length) folders.get(tIds[0]).apps.push(a);
    else if (!onlyPinned || +a.pinned === 1 || a.pinned === undefined) top.push({ order: +a.order || 0, app: a });
  }
  for (const f of folders.values()) if (f.apps.length) top.push({ order: f.order, folder: f });
  top.sort((x, y) => x.order - y.order);
  return top;
}

// Accept Heimdall's export (array of items) or variants with tags.
function fromExportJson(data) {
  let arr = typeof data === 'string' ? JSON.parse(data) : data;
  if (!Array.isArray(arr)) arr = arr.items || arr.data || arr.apps || [];
  const rows = [];
  const itemTag = [];
  const tagIds = new Map();
  let nextTag = 100000;
  arr.forEach((r, i) => {
    const id = r.id ?? i + 1;
    rows.push({
      id, type: r.type ?? 0, order: r.order ?? i, pinned: r.pinned ?? 1,
      title: r.title || r.name || '', url: r.url || r.link || r.href || '', colour: r.colour || r.color || '',
      icon: r.icon || '', appid: r.appid || '', class: r.class || '', description: r.description || r.appdescription || '',
    });
    for (const tg of Array.isArray(r.tags) ? r.tags : []) {
      const name = typeof tg === 'string' ? tg : tg.title || tg.name;
      if (!name || /^(app\.)?dashboard$/i.test(name)) continue;
      if (!tagIds.has(name)) { tagIds.set(name, nextTag); rows.push({ id: nextTag, type: 1, title: name, order: i, pinned: 1 }); nextTag++; }
      itemTag.push({ item_id: id, tag_id: tagIds.get(name) });
    }
  });
  return { rows, itemTag };
}

async function convert(top, ctx) {
  const flat = [];
  for (const t of top) if (t.app) flat.push(t.app); else flat.push(...t.folder.apps);
  const resolved = new Map();
  await pool(flat, 6, async (a) => resolved.set(a, await resolveIcon(a, ctx)));
  return top.map((t) => t.app
    ? toApp(t.app, resolved.get(t.app))
    : { id: newId(), type: 'folder', name: t.folder.tag.title || 'Folder', items: t.folder.apps.map((a) => toApp(a, resolved.get(a))) });
}

async function importExport(data, opts = {}) {
  const { rows, itemTag } = fromExportJson(data);
  const ctx = { url: opts.heimdallUrl || '', apps: await heimdallApps(), scraped: await scrapeIcons(opts.heimdallUrl) };
  const dbFile = findDb();
  if (dbFile) ctx.dir = HEIMDALL_DIR;
  return convert(buildTree(rows, itemTag, opts), ctx);
}

async function importMounted(opts = {}) {
  const dbFile = findDb();
  if (!dbFile) throw new Error(`No Heimdall app.sqlite found under ${HEIMDALL_DIR}. Mount your Heimdall /config folder there.`);
  const { rows, itemTag } = readDb(dbFile);
  return convert(buildTree(rows, itemTag, opts), { dir: HEIMDALL_DIR, apps: await heimdallApps() });
}

module.exports = { status, importExport, importMounted, fromExportJson, buildTree };
