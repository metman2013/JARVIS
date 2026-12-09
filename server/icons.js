'use strict';
// Icon helpers: dashboard-icons CDN lookup and local caching of remote icons.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { request } = require('./net');
const { DIRS } = require('./store');

const DI_BASE = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/';
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico' };

const slugify = (s) => String(s || '').toLowerCase().replace(/\+/g, 'plus').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function extFrom(contentType, name) {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (EXT[ct]) return EXT[ct];
  const m = /\.(png|jpe?g|webp|gif|svg|avif|ico)$/i.exec(name || '');
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : null;
}

function saveBuffer(buf, ext) {
  const name = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '.' + ext;
  const file = path.join(DIRS.icons, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return '/icons/' + name;
}

async function cacheRemote(url) {
  const r = await request(url, { timeout: 10000, maxBytes: 3e6 });
  if (r.status >= 400 || !r.body.length) throw new Error(`HTTP ${r.status}`);
  const ext = extFrom(r.headers['content-type'], new URL(r.url).pathname);
  if (!ext) throw new Error('not an image');
  return saveBuffer(r.body, ext);
}

const diCache = new Map();
async function diExists(slug) {
  if (!slug) return false;
  if (diCache.has(slug)) return diCache.get(slug);
  let ok = false;
  try { ok = (await request(DI_BASE + slug + '.png', { method: 'HEAD', timeout: 6000, insecure: false })).status === 200; } catch {}
  diCache.set(slug, ok);
  return ok;
}

// Try a few name variants against dashboard-icons, e.g. "Home Assistant" → home-assistant
async function guessIcon(name, url) {
  const variants = new Set([slugify(name), slugify(name).replace(/-/g, ''), slugify(String(name).split(/\s+/)[0])]);
  try { const host = new URL(url).hostname.split('.'); if (host.length > 1 && !/^\d+$/.test(host[0])) variants.add(slugify(host[0])); } catch {}
  for (const v of variants) if (v && (await diExists(v))) return 'di:' + v;
  return '';
}

module.exports = { DI_BASE, slugify, extFrom, saveBuffer, cacheRemote, diExists, guessIcon };
