'use strict';
// Stateless signed-cookie sessions. Admin password from env, optional per-page passwords.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DIRS } = require('./store');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const COOKIE = 'jarvis_session';
const MAX_AGE = 1000 * 60 * 60 * 24 * 180; // 180 days

function loadSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(DIRS.root, '.secret');
  try { return fs.readFileSync(f, 'utf8').trim(); } catch {}
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 32).toString('hex');
  return `scrypt:${salt}:${hash}`;
}
function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [, salt, hash] = stored.split(':');
  const test = crypto.scryptSync(String(pw), salt, 32);
  const want = Buffer.from(hash, 'hex');
  return want.length === test.length && crypto.timingSafeEqual(want, test);
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const sign = (data) => crypto.createHmac('sha256', SECRET).update(data).digest('base64url');

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function getSession(req) {
  if (req._session !== undefined) return req._session;
  req._session = { admin: false, users: [] };
  const raw = parseCookies(req)[COOKIE];
  if (raw) {
    const [data, sig] = raw.split('.');
    if (data && sig && sig === sign(data)) {
      try {
        const s = JSON.parse(Buffer.from(data, 'base64url').toString());
        if (s.exp > Date.now()) req._session = { admin: !!s.admin, users: s.users || [] };
      } catch {}
    }
  }
  return req._session;
}

function setSession(req, res, sess) {
  const data = Buffer.from(JSON.stringify({ ...sess, exp: Date.now() + MAX_AGE })).toString('base64url');
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${data}.${sign(data)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE / 1000}${secure}`);
  req._session = sess;
}
function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

const adminConfigured = () => !!ADMIN_PASSWORD;
// TRUSTED_NETWORKS="192.168.0.0/16,100.64.0.0/10" — requests from these addresses can edit without a password.
// "*" trusts everyone. The client address comes from X-Forwarded-For when behind a proxy like Caddy.
const TRUSTED = (process.env.TRUSTED_NETWORKS || '').split(',').map((s) => s.trim()).filter(Boolean);
function ipv4ToInt(ip) {
  const p = ip.split('.').map(Number);
  return p.length === 4 && p.every((n) => n >= 0 && n <= 255) ? ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] : null;
}
function inCidr(ip, cidr) {
  if (cidr === '*') return true;
  const [net, bitsStr] = cidr.split('/');
  if (ip.includes(':') || net.includes(':')) return ip === net; // IPv6: exact match only
  const a = ipv4ToInt(ip), b = ipv4ToInt(net);
  if (a === null || b === null) return false;
  const bits = bitsStr === undefined ? 32 : +bitsStr;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}
function clientIp(req) {
  return String(req.ip || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}
const trusted = (req) => TRUSTED.length > 0 && TRUSTED.some((c) => inCidr(clientIp(req), c));

const isAdmin = (req) => !ADMIN_PASSWORD || getSession(req).admin || trusted(req);

// Can this request change the given page?
function canEdit(req, user) {
  if (!user) return false;
  const s = getSession(req);
  if (s.admin || trusted(req)) return true;
  if (user.passwordHash) return s.users.includes(user.slug);
  return !ADMIN_PASSWORD; // no page password: open only when no admin password is set
}
const canView = (req, user) => !!user && (!user.private || canEdit(req, user));

// Login: accepts the page's own password or the admin password.
function login(req, res, user, password) {
  const s = { ...getSession(req) };
  let ok = false;
  if (ADMIN_PASSWORD && safeEqual(password, ADMIN_PASSWORD)) { s.admin = true; ok = true; }
  if (user && user.passwordHash && verifyPassword(password, user.passwordHash)) {
    s.users = [...new Set([...s.users, user.slug])];
    ok = true;
  }
  if (ok) setSession(req, res, s);
  return ok;
}

module.exports = { trusted, clientIp, hashPassword, verifyPassword, getSession, setSession, clearSession, canEdit, canView, isAdmin, adminConfigured, login };
