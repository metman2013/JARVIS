'use strict';
// Saved themes: a built-in theme plus colour/font tweaks, named and shared by every page on this server.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const FILE = path.join(store.DIRS.root, 'saved-themes.json');
const COLORS = ['accent', 'accent2', 'bg', 'bg2', 'panel', 'text', 'muted'];
const FONTS = new Set(['Inter', 'Nunito', 'Quicksand', 'Rajdhani', 'Orbitron', 'Audiowide', 'Lora', 'VT323', 'system']);

// Keep only known keys with sane values
function cleanCustom(c) {
  const out = {};
  if (!c || typeof c !== 'object') return out;
  for (const k of COLORS) if (/^#[0-9a-f]{6}$/i.test(c[k] || '')) out[k] = c[k].toLowerCase();
  const num = (k, lo, hi) => { if (c[k] !== '' && c[k] != null && isFinite(c[k])) out[k] = Math.min(hi, Math.max(lo, +c[k])); };
  num('panelAlpha', 0, 1); num('radius', 0, 40); num('blur', 0, 30);
  if (FONTS.has(c.font)) out.font = c.font;
  return out;
}
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;
const REF = /^(page|saved:[0-9a-f]{12}|[a-z0-9-]{1,40})$/;
function cleanAuto(a) {
  if (!a || typeof a !== 'object') return { enabled: false };
  return {
    enabled: !!a.enabled,
    mode: ['sun', 'times', 'device'].includes(a.mode) ? a.mode : 'sun',
    day: REF.test(a.day || '') ? a.day : 'page',
    night: REF.test(a.night || '') ? a.night : 'midnight',
    dayAt: TIME.test(a.dayAt || '') ? a.dayAt : '07:00',
    nightAt: TIME.test(a.nightAt || '') ? a.nightAt : '19:00',
  };
}

let list = null;
const load = () => { if (!list) { try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { list = []; } } return list; };
const persist = () => fs.writeFileSync(FILE, JSON.stringify(list, null, 1));

const all = () => load().map(({ id, name, base, custom }) => ({ id, name, base, custom }));
function add({ name, base, custom }, by, validTheme) {
  name = String(name || '').trim().slice(0, 40);
  if (!name) throw Object.assign(new Error('Give the theme a name'), { status: 400 });
  if (!validTheme(base)) throw Object.assign(new Error('Unknown base theme'), { status: 400 });
  if (load().length >= 100) throw Object.assign(new Error('Too many saved themes'), { status: 400 });
  const existing = list.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const t = existing || { id: crypto.randomBytes(6).toString('hex'), createdBy: by, createdAt: new Date().toISOString() };
  Object.assign(t, { name, base, custom: cleanCustom(custom), updatedAt: new Date().toISOString() });
  if (!existing) list.push(t);
  persist();
  return { id: t.id, name: t.name, base: t.base, custom: t.custom };
}
function remove(id) { const n = load().length; list = list.filter((t) => t.id !== id); persist(); return list.length < n; }

module.exports = { all, add, remove, cleanCustom, cleanAuto };
