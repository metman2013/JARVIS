'use strict';
// Simple JSON-file storage. One file per user page in DATA_DIR/users.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const DIRS = {
  root: DATA,
  users: path.join(DATA, 'users'),
  uploads: path.join(DATA, 'uploads'),
  icons: path.join(DATA, 'icons'),
  themes: path.join(DATA, 'themes'),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

const RESERVED = new Set(['api', 'static', 'uploads', 'icons', 'themes', 'health', 'favicon.ico', 'robots.txt', 'admin', 'login', 'hook', 'hooks', 'sw.js', 'app-icons']);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

function validSlug(slug) {
  return typeof slug === 'string' && SLUG_RE.test(slug) && !RESERVED.has(slug);
}

const newId = () => crypto.randomBytes(6).toString('hex');

function defaultConfig(slug, name, theme) {
  const jarvis = theme === 'jarvis';
  return {
    slug,
    name: name || slug,
    theme: theme || 'midnight',
    private: false,
    passwordHash: null,
    appearance: {
      title: jarvis ? 'J.A.R.V.I.S.' : (name || slug),
      subtitle: jarvis ? 'Just A Rather Very Intelligent System' : '',
      greeting: true,
      briefing: true,
      greetingName: jarvis ? 'sir' : (name || ''),
      tileStyle: theme === 'jarvis' ? 'hex' : 'phone',
      themeCustom: {}, savedTheme: '',
      autoTheme: { enabled: false, mode: 'sun', day: 'page', night: theme === 'floral' ? 'moonlit' : 'midnight', dayAt: '07:00', nightAt: '19:00' },
      iconSize: 64,
      showLabels: true,
      statusDots: true,
      openInNewTab: true,
      clock24: false,
      showSeconds: jarvis,
      backgrounds: [],
      bgRotateMinutes: 0,
      bgDim: 0.35,
      bgBlur: 0,
      customCss: '',
    },
    widgets: {
      search: { enabled: true, engine: 'google', customUrl: '' },
      weather: { enabled: true, side: 'left', name: '', lat: null, lon: null, units: 'imperial', station: { enabled: false, provider: 'ambient', apiKey: '', appKey: '', mac: '', showIndoor: true } },
      stats: { enabled: jarvis, side: 'left', public: false, tempUnit: 'auto' },
      calendar: { enabled: true, side: 'right', days: 14, feeds: [], view: 'month' },
      docker: { enabled: jarvis, side: 'right', public: false, hideStopped: false },
      services: { enabled: false, side: 'left', title: 'Services', items: [] },
      notices: { enabled: false, side: 'right', title: 'Notices', quiet: { enabled: false, from: '22:00', to: '07:00' } },
      ham: {
        enabled: false, callsign: '', ticker: true, tickerSpeed: 'normal', panel: true, side: 'right', title: 'Amateur Radio',
        solar: true, hf: ['80m-40m', '30m-20m', '17m-15m', '12m-10m'], vhf: true, es: ['6m', '4m', '2m_na', '2m_eu', 'aurora'],
        news: false, newsTicker: true, feeds: 'ARRL | https://www.arrl.org/arrl.rss\nNewsline | https://www.arnewsline.org\nDX-World | https://www.dx-world.net', newsItems: 5,
        briefing: true,
      },
      assistant: {
        enabled: false, name: 'JARVIS', address: '', style: '', model: 'claude-opus-5-5', viewers: false, dailyLimit: 100, voice: true,
        presets: 'Brief me\nWhat\'s down?\nWeather today\nWhat\'s on my calendar?\nHow are the bands?',
      },
    },
    items: [],
  };
}

// Deep-merge saved config over defaults so new options appear after upgrades.
function withDefaults(cfg) {
  const d = defaultConfig(cfg.slug, cfg.name, cfg.theme);
  const merge = (a, b) => {
    if (Array.isArray(a) || typeof a !== 'object' || a === null) return b === undefined ? a : b;
    const out = { ...a };
    for (const k of Object.keys(b || {})) out[k] = merge(a[k], b[k]);
    return out;
  };
  return merge(d, cfg);
}

const file = (slug) => path.join(DIRS.users, slug + '.json');

function getUser(slug) {
  if (!validSlug(slug)) return null;
  try {
    return withDefaults(JSON.parse(fs.readFileSync(file(slug), 'utf8')));
  } catch {
    return null;
  }
}

function saveUser(cfg) {
  if (!validSlug(cfg.slug)) throw new Error('invalid slug');
  const tmp = file(cfg.slug) + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, file(cfg.slug));
  return cfg;
}

function listUsers() {
  return fs.readdirSync(DIRS.users)
    .filter((f) => f.endsWith('.json'))
    .map((f) => getUser(f.slice(0, -5)))
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function deleteUser(slug) {
  if (!validSlug(slug)) return false;
  try { fs.unlinkSync(file(slug)); } catch { return false; }
  fs.rmSync(path.join(DIRS.uploads, slug), { recursive: true, force: true });
  return true;
}

function renameUser(oldSlug, newSlug) {
  const u = getUser(oldSlug);
  if (!u || !validSlug(newSlug) || getUser(newSlug)) return null;
  const oldUp = path.join(DIRS.uploads, oldSlug);
  const newUp = path.join(DIRS.uploads, newSlug);
  let json = JSON.stringify(u).split(`/uploads/${oldSlug}/`).join(`/uploads/${newSlug}/`);
  const nu = JSON.parse(json);
  nu.slug = newSlug;
  saveUser(nu);
  if (fs.existsSync(oldUp)) fs.renameSync(oldUp, newUp);
  fs.unlinkSync(file(oldSlug));
  return nu;
}

// Create initial pages on first run, e.g. INITIAL_USERS="tony:Tony:jarvis,pepper:Pepper:floral"
function seed() {
  if (listUsers().length) return;
  const spec = process.env.INITIAL_USERS || 'home:Home:jarvis';
  for (const part of spec.split(',')) {
    const [slug, name, theme] = part.split(':').map((s) => (s || '').trim());
    if (validSlug(slug)) {
      saveUser(defaultConfig(slug, name || slug, theme || 'midnight'));
      console.log(`[store] created page /${slug}`);
    }
  }
}

module.exports = { DIRS, validSlug, newId, defaultConfig, withDefaults, getUser, saveUser, listUsers, deleteUser, renameUser, seed };
