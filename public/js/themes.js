// Theme helpers: the built-in themes, per-page colour/font tweaks, saved themes and day/night switching.

export const THEME_INFO = {
  jarvis: ['J.A.R.V.I.S.', 'Tron / Iron Man holographic command center', ['#020a12', '#00e5ff', '#ff9f1c'], 'dark'],
  floral: ['Blossom', 'Soft florals, pastels & cats', ['#fde2e4', '#e07a9b', '#b392f0'], 'light'],
  moonlit: ['Moonlit Garden', 'Blossom after dark: night flowers, stars & a sleepy cat', ['#1d1430', '#f08bb0', '#b9a3ff'], 'dark'],
  grid: ['Neon Grid', 'Tron-style light lines, glowing edges & racing light trails', ['#000308', '#3ff3ff', '#ff9d2e'], 'dark'],
  midnight: ['Midnight', 'Clean dark glass', ['#0b0f17', '#5aa9ff', '#a77bff'], 'dark'],
  daylight: ['Daylight', 'Bright and minimal', ['#eef2f7', '#2563eb', '#0ea5e9'], 'light'],
  nord: ['Nord', 'Calm arctic blues and frost', ['#2e3440', '#88c0d0', '#b48ead'], 'dark'],
  ocean: ['Nautical', 'Deep sea blues, rolling waves & a compass', ['#04213b', '#4fd1c5', '#f6c177'], 'dark'],
  forest: ['Cabin', 'Pine forest at dusk, warm wood & fireflies', ['#13241b', '#e0a96d', '#9ccc65'], 'dark'],
  synthwave: ['Synthwave', 'Neon sunset over an endless grid', ['#1a0933', '#ff4fd8', '#2de2e6'], 'dark'],
  terminal: ['Retro Terminal', 'Green phosphor CRT, scanlines & a blinking cursor', ['#020a04', '#33ff66', '#ffb000'], 'dark'],
  festive: ['Holiday', 'Falling snow, twinkling lights, red & gold', ['#0f2a1c', '#e63946', '#f4d35e'], 'dark'],
};

// Fonts the editor offers (all loaded by dash.html)
export const FONTS = [
  ['', 'Theme default'],
  ['Inter', 'Inter (clean)'],
  ['Nunito', 'Nunito (rounded)'],
  ['Quicksand', 'Quicksand (soft)'],
  ['Rajdhani', 'Rajdhani (technical)'],
  ['Orbitron', 'Orbitron (sci-fi)'],
  ['Audiowide', 'Audiowide (retro neon)'],
  ['Lora', 'Lora (bookish serif)'],
  ['VT323', 'VT323 (terminal)'],
  ['system', 'This device’s font'],
];
const FONT_STACK = (f) => (f === 'system' ? "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" : `'${f}', 'Inter', system-ui, sans-serif`);

export const COLOR_KEYS = [
  ['accent', 'Accent', '--accent'],
  ['accent2', 'Second accent', '--accent-2'],
  ['bg', 'Background', '--bg'],
  ['bg2', 'Background (gradient end)', '--bg-2'],
  ['panel', 'Panels', '--panel'],
  ['text', 'Text', '--text'],
  ['muted', 'Dim text', '--muted'],
];

const hexRe = /^#[0-9a-f]{6}$/i;
export const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex) => { const [r, g, b] = rgbOf(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

// Any CSS colour → #rrggbb (for colour pickers); alpha is dropped
export function toHex(css) {
  const c = document.createElement('canvas').getContext('2d');
  c.fillStyle = '#000'; c.fillStyle = String(css || '').trim() || '#000';
  const v = c.fillStyle;
  if (v.startsWith('#')) return v;
  const m = v.match(/[\d.]+/g) || [0, 0, 0];
  return '#' + m.slice(0, 3).map((x) => Math.round(+x).toString(16).padStart(2, '0')).join('');
}
export function alphaOf(css) { const m = String(css || '').match(/rgba?\([^)]*[,/]\s*([\d.]+)\s*\)/); return m ? +m[1] : 1; }

export const hasCustom = (c) => !!c && Object.entries(c).some(([, v]) => v !== '' && v != null);

// CSS for a theme plus tweaks. Scoped to the theme's body class so it wins over the theme file.
export function customCss(theme, c) {
  if (!hasCustom(c)) return '';
  const sel = `body.theme-${theme}`;
  const v = [];
  for (const [k, , prop] of COLOR_KEYS) {
    if (!hexRe.test(c[k] || '')) continue;
    if (k === 'panel') { const [r, g, b] = rgbOf(c.panel); v.push(`--panel: rgba(${r}, ${g}, ${b}, ${c.panelAlpha ?? 0.7})`); continue; }
    v.push(`${prop}: ${c[k]}`);
    if (k === 'accent') { v.push(`--accent-rgb: ${rgbOf(c.accent).join(' ')}`, `--on-accent: ${lum(c.accent) > 0.19 ? '#0b0f17' : '#ffffff'}` /* whichever reads better (WCAG contrast) */); }
    if (k === 'accent2') v.push(`--accent-2-rgb: ${rgbOf(c.accent2).join(' ')}`);
  }
  if (c.font) { const s = FONT_STACK(c.font); v.push(`--font: ${s}`, `--font-display: ${s}`, `--font-clock: ${s}`); }
  if (c.radius !== '' && c.radius != null && isFinite(c.radius)) v.push(`--radius: ${+c.radius}px`);
  if (c.blur !== '' && c.blur != null && isFinite(c.blur)) v.push(`--panel-blur: ${+c.blur}px`);
  let css = v.length ? `${sel} { ${v.join('; ')}; }\n` : '';
  // A new background colour replaces the theme's own background art
  if (hexRe.test(c.bg || '') || hexRe.test(c.bg2 || '')) {
    css += `${sel} { background: linear-gradient(160deg, var(--bg), var(--bg-2)) fixed !important; }\n`;
  }
  if (c.font) css += `${sel}, ${sel} .time, ${sel} .brand-title, ${sel} .panel-t { font-family: var(--font); }\n`;
  return css;
}

// ---- day / night
const minutes = (hhmm, dflt) => { const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || ''); return m ? +m[1] * 60 + +m[2] : dflt; };
const dayMinute = (d) => d.getHours() * 60 + d.getMinutes();
// sun: { sunrise, sunset } as local date-time strings from the weather forecast (optional)
export function isNight(auto, sun, now = new Date()) {
  if (auto.mode === 'device') return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  let day = minutes(auto.dayAt, 7 * 60), night = minutes(auto.nightAt, 19 * 60);
  if (auto.mode !== 'times' && sun && sun.sunrise && sun.sunset) {
    const r = new Date(sun.sunrise), s = new Date(sun.sunset);
    if (!isNaN(r) && !isNaN(s)) { day = dayMinute(r); night = dayMinute(s); }
  }
  const t = dayMinute(now);
  return day < night ? (t < day || t >= night) : (t >= night && t < day);
}

// The theme a page shows right now: { theme, custom, night }
export function currentLook(cfg, savedThemes, sun) {
  const a = cfg.appearance || {};
  const own = { theme: cfg.theme || 'midnight', custom: a.themeCustom || {} };
  const auto = a.autoTheme || {};
  if (!auto.enabled) return own;
  const night = isNight(auto, sun);
  const ref = night ? auto.night : auto.day;
  return { ...resolveRef(ref, own, savedThemes), night };
}
// 'page' (or empty) = the page's own theme with its tweaks; 'saved:<id>' = a saved theme; otherwise a built-in name
export function resolveRef(ref, own, savedThemes) {
  if (!ref || ref === 'page') return own;
  if (ref.startsWith('saved:')) {
    const s = (savedThemes || []).find((x) => x.id === ref.slice(6));
    return s ? { theme: s.base, custom: s.custom || {} } : own;
  }
  return ref === own.theme ? own : { theme: ref, custom: {} };
}

// Background colour for the browser bar / phone status bar
const BAR = { jarvis: '#03121c', floral: '#fff0f5', midnight: '#0d1020', daylight: '#f4f7fb', moonlit: '#1d1430', nord: '#2e3440', ocean: '#04213b', forest: '#13241b', synthwave: '#1a0933', terminal: '#020a04', festive: '#0f2a1c', grid: '#000308' };
export const barColor = (look) => (look.custom && hexRe.test(look.custom.bg || '') ? look.custom.bg : BAR[look.theme] || '#0d1020');
