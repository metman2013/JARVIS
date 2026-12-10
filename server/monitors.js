'use strict';
// Status checks beyond "is this web page up": TCP ports, ICMP ping, and status read from
// Uptime Kuma, Proxmox and Home Assistant. Used by app tiles and the Services widget.
const net = require('net');
const { execFile } = require('child_process');
const { request, cached, lookup } = require('./net');

// ---------- web
async function checkHttp(url) {
  let first;
  try {
    const r = await request(url, { method: 'HEAD', timeout: 6000 });
    if (r.status < 400) return { up: true, code: r.status, ms: r.ms };
    first = { up: r.status < 500, code: r.status, ms: r.ms };
  } catch (e) {
    first = { up: false, error: e.message };
  }
  // Some apps reject or hang on HEAD — try a normal GET before calling it down.
  try {
    const r = await request(url, { timeout: 8000, maxBytes: 2e5 });
    return { up: r.status < 500, code: r.status, ms: r.ms };
  } catch (e) {
    return first.code ? first : { up: false, error: e.message };
  }
}

// ---------- targets: "host", "host:port", "tcp://host:port", or a full URL
const SAFE_HOST = /^[a-z0-9_]([a-z0-9._-]*[a-z0-9_])?$|^\[?[0-9a-f:.]+\]?$/i;
function parseTarget(target, fallbackUrl) {
  let t = String(target || '').trim() || String(fallbackUrl || '').trim();
  if (!t) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = `tcp://${t}`;
  let u;
  try { u = new URL(t); } catch { return null; }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || !SAFE_HOST.test(host)) return null;
  const port = +u.port || ({ 'https:': 443, 'http:': 80, 'ssh:': 22, 'smb:': 445, 'mqtt:': 1883, 'ftp:': 21, 'rdp:': 3389 }[u.protocol] || 0);
  return { host, port };
}

// ---------- TCP port
function checkTcp(target, fallbackUrl) {
  const t = parseTarget(target, fallbackUrl);
  if (!t) return Promise.resolve({ up: false, error: 'enter a host:port to check' });
  if (!t.port) return Promise.resolve({ up: false, error: 'no port: use host:port' });
  return new Promise((resolve) => {
    const started = Date.now();
    const sock = net.connect({ host: t.host, port: t.port, lookup });
    const done = (r) => { sock.destroy(); resolve(r); };
    sock.setTimeout(5000, () => done({ up: false, error: `port ${t.port}: timed out` }));
    sock.once('connect', () => done({ up: true, ms: Date.now() - started, detail: `port ${t.port} open` }));
    sock.once('error', (e) => {
      const why = { ECONNREFUSED: 'refused', EHOSTUNREACH: 'host unreachable', ENOTFOUND: 'host not found', ETIMEDOUT: 'timed out', EAI_AGAIN: 'DNS lookup failed' }[e.code] || e.code || e.message;
      done({ up: false, error: `port ${t.port}: ${why}` });
    });
  });
}

// ---------- ICMP ping (busybox / iputils ping; Docker's default capabilities allow it for root)
function checkPing(target, fallbackUrl) {
  const t = parseTarget(target, fallbackUrl);
  if (!t) return Promise.resolve({ up: false, error: 'enter a host or IP to ping' });
  return new Promise((resolve) => {
    execFile('ping', ['-c', '1', '-W', '2', t.host], { timeout: 5000 }, (err, stdout, stderr) => {
      const out = `${stdout || ''}${stderr || ''}`;
      const m = /time[=<]\s*([\d.]+)\s*ms/i.exec(out);
      if (!err) return resolve({ up: true, ms: m ? Math.round(+m[1]) : undefined, detail: 'ping ok' });
      if (/permission|operation not permitted|socket:/i.test(out)) return resolve({ up: false, error: 'ping not allowed: add cap_add: [NET_RAW] to the stack' });
      if (err.code === 'ENOENT') return resolve({ up: false, error: 'ping is not installed in this image' });
      if (/bad address|unknown host|not known/i.test(out)) return resolve({ up: false, error: 'host not found' });
      resolve({ up: false, error: 'no reply' });
    });
  });
}

// One check for an app tile or a Services entry: { type: 'http'|'tcp'|'ping', target }
function runCheck(type, target, url) {
  if (type === 'tcp') return checkTcp(target, url);
  if (type === 'ping') return checkPing(target, url);
  const u = String(target || '').trim() || url;
  if (!/^https?:\/\//i.test(u || '')) return Promise.resolve({ up: false, error: 'needs an http(s):// address' });
  return checkHttp(u);
}

// ---------- integrations
const base = (u) => String(u || '').trim().replace(/\/+$/, '');
async function json(url, headers) {
  const r = await request(url, { headers: { Accept: 'application/json', ...headers }, timeout: 8000 });
  if (r.status === 401 || r.status === 403) throw new Error(`HTTP ${r.status}: check the token / permissions`);
  if (r.status === 404) throw new Error('HTTP 404: check the address' );
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  try { return JSON.parse(r.body.toString('utf8')); } catch { throw new Error('not a JSON response: check the address'); }
}

// Uptime Kuma: reads a public status page (no login needed). url = http://kuma:3001, slug = status page slug.
async function kuma({ url, slug, only }) {
  if (!base(url) || !slug) throw new Error('set the Uptime Kuma address and status page slug');
  const b = base(url), s = encodeURIComponent(String(slug).trim());
  const [page, beats] = await Promise.all([json(`${b}/api/status-page/${s}`), json(`${b}/api/status-page/heartbeat/${s}`)]);
  const want = names(only);
  const rows = [];
  for (const g of page.publicGroupList || []) {
    for (const m of g.monitorList || []) {
      if (want && !want.has(m.name.toLowerCase())) continue;
      const list = (beats.heartbeatList || {})[m.id] || [];
      const last = list[list.length - 1];
      const st = !last ? '' : last.status === 1 ? 'up' : last.status === 0 ? 'down' : last.status === 3 ? 'maint' : 'warn';
      const up = (beats.uptimeList || {})[`${m.id}_24`];
      rows.push({ name: m.name, state: st, ms: last && last.ping != null ? last.ping : undefined,
        detail: st === 'maint' ? 'maintenance' : st === 'down' ? (last.msg || 'down') : up != null ? `${(up * 100).toFixed(up === 1 ? 0 : 1)}% 24h` : '' });
    }
  }
  return rows;
}

// Proxmox VE: url = https://pve:8006, token = "user@pam!tokenid=secret-uuid" (a read-only PVEAuditor token is enough).
async function proxmox({ url, token, only, nodes = true, stopped = true }) {
  if (!base(url) || !token) throw new Error('set the Proxmox address and API token');
  const tok = String(token).trim().replace(/^PVEAPIToken=/i, '');
  const r = await json(`${base(url)}/api2/json/cluster/resources`, { Authorization: `PVEAPIToken=${tok}` });
  const want = names(only);
  const rows = [];
  for (const x of r.data || []) {
    if (x.type === 'node' && nodes) {
      rows.push({ name: x.node, kind: 'node', state: x.status === 'online' ? 'up' : 'down', value: x.status === 'online' ? `CPU ${Math.round((x.cpu || 0) * 100)}% · RAM ${pct(x.mem, x.maxmem)}` : 'offline', detail: x.status === 'online' ? `node · CPU ${Math.round((x.cpu || 0) * 100)}% · RAM ${pct(x.mem, x.maxmem)}` : 'node offline' });
    } else if (x.type === 'qemu' || x.type === 'lxc') {
      const name = x.name || `${x.type} ${x.vmid}`;
      if (want && !want.has(name.toLowerCase()) && !want.has(String(x.vmid))) continue;
      if (!stopped && x.status !== 'running' && !want) continue;
      if (x.template) continue;
      rows.push({ name, kind: x.type === 'lxc' ? 'LXC' : 'VM', state: x.status === 'running' ? 'up' : x.status === 'stopped' ? 'down' : 'warn',
        value: x.status === 'running' ? `CPU ${Math.round((x.cpu || 0) * 100)}% · RAM ${pct(x.mem, x.maxmem)}` : x.status,
        detail: x.status === 'running' ? `${x.type === 'lxc' ? 'LXC' : 'VM'} ${x.vmid} · ${x.node} · CPU ${Math.round((x.cpu || 0) * 100)}% · RAM ${pct(x.mem, x.maxmem)}` : `${x.type === 'lxc' ? 'LXC' : 'VM'} ${x.vmid} · ${x.status}` });
    }
  }
  return rows.sort((a, b) => (a.kind === 'node' ? -1 : 0) - (b.kind === 'node' ? -1 : 0) || a.name.localeCompare(b.name));
}

// Home Assistant: url = http://ha:8123, token = long-lived access token, entities = comma/line separated ids.
const HA_DOWN = new Set(['unavailable', 'unknown']);
async function homeassistant({ url, token, entities, down }) {
  if (!base(url) || !token) throw new Error('set the Home Assistant address and token');
  const ids = String(entities || '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  if (!ids.length) throw new Error('list at least one entity id (e.g. sensor.ups_load)');
  const downStates = new Set(String(down || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
  const all = await json(`${base(url)}/api/states`, { Authorization: `Bearer ${String(token).trim()}` });
  const byId = new Map((Array.isArray(all) ? all : []).map((e) => [e.entity_id, e]));
  return ids.map((id) => {
    const e = byId.get(id);
    if (!e) return { name: id, state: 'down', detail: 'entity not found' };
    const a = e.attributes || {};
    const s = String(e.state);
    const state = HA_DOWN.has(s) || downStates.has(s.toLowerCase()) ? 'down' : 'up';
    return { name: a.friendly_name || id, state, value: `${s}${a.unit_of_measurement ? ` ${a.unit_of_measurement}` : ''}`, detail: id };
  });
}

const names = (s) => { const l = String(s || '').split(/[,\n]+/).map((x) => x.trim().toLowerCase()).filter(Boolean); return l.length ? new Set(l) : null; };
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');

// ---------- Services widget: one entry → { rows } or { error }
const SECRET_KEYS = ['token'];
const cache = cached(30 * 1000);
async function runService(m, fresh) {
  const key = JSON.stringify(m);
  const go = async () => {
    try {
      if (m.type === 'kuma') return { rows: await kuma(m) };
      if (m.type === 'proxmox') return { rows: await proxmox(m) };
      if (m.type === 'ha') return { rows: await homeassistant(m) };
      const r = await runCheck(m.type || 'http', m.target);
      return { rows: [{ name: m.name || m.target, state: r.up ? 'up' : 'down', ms: r.ms, detail: r.error || (r.code ? `HTTP ${r.code}` : r.detail || '') }] };
    } catch (e) {
      return { error: e.message };
    }
  };
  return fresh ? go() : cache(key, go);
}

module.exports = { checkHttp, checkTcp, checkPing, runCheck, runService, SECRET_KEYS };
