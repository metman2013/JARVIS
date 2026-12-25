'use strict';
// Minimal HTTP(S) client with redirects, timeouts, size limits and optional self-signed TLS.
const http = require('http');
const https = require('https');
const dns = require('dns');

// HOST_OVERRIDES="koeble.dev:192.168.1.12" — send a domain and all its subdomains to a fixed IP (e.g. your
// Caddy box) when the dashboard checks or fetches them. TLS still uses the real host name.
const OVERRIDES = (process.env.HOST_OVERRIDES || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
  const i = x.lastIndexOf(':');
  return { domain: x.slice(0, i).toLowerCase().replace(/^\*\./, ''), ip: x.slice(i + 1) };
}).filter((o) => o.domain && o.ip);
function lookup(hostname, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  const h = String(hostname).toLowerCase();
  const o = OVERRIDES.find((x) => h === x.domain || h.endsWith('.' + x.domain));
  if (!o) return dns.lookup(hostname, opts, cb);
  const family = o.ip.includes(':') ? 6 : 4;
  return opts && opts.all ? cb(null, [{ address: o.ip, family }]) : cb(null, o.ip, family);
}

function request(url, { method = 'GET', timeout = 8000, maxBytes = 5e6, insecure = true, headers = {}, redirects = 4, body = null } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url.replace(/^webcal:/i, 'https:')); } catch { return reject(new Error('bad url')); }
    if (!/^https?:$/.test(u.protocol)) return reject(new Error('unsupported protocol'));
    const lib = u.protocol === 'https:' ? https : http;
    const started = Date.now();
    const req = lib.request(u, {
      method,
      rejectUnauthorized: !insecure,
      lookup,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JarvisDashboard/1.0)', Accept: '*/*', ...headers },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        return resolve(request(next, { method, timeout, maxBytes, insecure, headers, redirects: redirects - 1, body }));
      }
      if (method === 'HEAD') { res.resume(); return resolve({ status: res.statusCode, headers: res.headers, body: Buffer.alloc(0), ms: Date.now() - started, url: u.toString() }); }
      const chunks = []; let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) { req.destroy(new Error('response too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode, statusMessage: res.statusMessage || '', headers: res.headers, body: Buffer.concat(chunks), ms: Date.now() - started, url: u.toString() }));
      res.on('error', reject);
    });
    req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
    req.on('error', (e) => {
      const why = { ECONNREFUSED: 'connection refused', ENOTFOUND: 'host name not found (DNS)', EHOSTUNREACH: 'host unreachable', ETIMEDOUT: 'timed out', ECONNRESET: 'connection reset', EAI_AGAIN: 'DNS lookup failed' }[e.code];
      if (why) e.message = `${why} (${e.code})`;
      reject(e);
    });
    req.end(body == null ? undefined : body);
  });
}

async function getJson(url, opts) {
  const r = await request(url, opts);
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  return JSON.parse(r.body.toString('utf8'));
}

// Small TTL cache for expensive lookups.
function cached(ttlMs) {
  const store = new Map();
  return async (key, fn) => {
    const hit = store.get(key);
    if (hit && hit.exp > Date.now()) return hit.value;
    const value = await fn();
    store.set(key, { value, exp: Date.now() + ttlMs });
    if (store.size > 500) store.delete(store.keys().next().value);
    return value;
  };
}

// True when a host is one of the HOST_OVERRIDES domains (or a subdomain of one), i.e. served at home.
const isOverridden = (host) => { const h = String(host || '').toLowerCase(); return OVERRIDES.some((x) => h === x.domain || h.endsWith('.' + x.domain)); };

module.exports = { request, getJson, cached, isOverridden, lookup };
