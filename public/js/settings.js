import { $, $$, el, svg, api, iconSrc, debounce, newId, toast, modal, confirmBox, field, toggle, select, pickFile, ICONS, clearOfflineCache, trapFocus, reduceMotionPref, applyReduceMotion } from './common.js';
import { THEME_INFO, FONTS, COLOR_KEYS, toHex, alphaOf, hasCustom, isNight } from './themes.js';
import { applyTheme, S, save, render, renderApps, reloadWidgets, iconNode, loginModal, loadServices, loadNotices } from './dash.js';

export { THEME_INFO };
const TABS = [['look', 'Look'], ['widgets', 'Widgets'], ['apps', 'Apps & Docker'], ['alerts', 'Alerts'], ['import', 'Import / Backup'], ['account', 'Security'], ['pages', 'Pages']];
let drawer = null, tab = 'look';

// Every settings section, with words people might search for. Used by the search box in Settings
// and by the dashboard's search box (type "weather" or "password" there to jump straight in).
export const SETTINGS_INDEX = [
  ['look', 'This page', 'name rename address slug url link page'],
  ['look', 'Theme', 'theme look colors colours jarvis floral cats dark light midnight daylight'],
  ['look', 'Customize colours & fonts', 'customize customise theme editor colors colours accent background panel text font rounded corners blur glass save theme my own create'],
  ['look', 'Day and night', 'day night automatic switch dark mode light mode sunrise sunset schedule auto theme evening morning'],
  ['look', 'Header', 'title subtitle greeting briefing good morning sir name'],
  ['look', 'App icons', 'icon icons style size shape labels hexagon round cards tiles new tab clock 24 seconds'],
  ['look', 'Phones', 'phone mobile tablet tabs layout swipe'],
  ['look', 'Background pictures', 'background wallpaper picture image photo dim blur rotate slideshow'],
  ['look', 'Custom CSS', 'css custom style code'],
  ['widgets', 'Search bar', 'search engine google duckduckgo bing brave'],
  ['widgets', 'Weather', 'weather location city zip forecast units fahrenheit celsius'],
  ['widgets', 'Personal weather station', 'ambient weather station mac api key backyard'],
  ['widgets', 'Calendar', 'calendar ics ical google outlook feed events agenda upcoming month collapse hide'],
  ['widgets', 'Server stats', 'server stats cpu memory ram disk temperature temp celsius fahrenheit load'],
  ['widgets', 'Docker containers', 'docker containers widget running stopped'],
  ['widgets', 'Services', 'services monitor uptime kuma proxmox home assistant port ping tcp http'],
  ['widgets', 'Notices', 'notices webhook webhooks hook sonarr radarr watchtower grafana alertmanager discord slack ntfy gotify curl quiet hours'],
  ['widgets', 'Amateur radio', 'ham amateur radio solar sunspots propagation band conditions hf vhf aurora sporadic e skip callsign utc ticker arrl news hamqsl n0nbh'],
  ['widgets', 'Ask JARVIS (AI assistant)', 'ai assistant claude anthropic chat ask jarvis talk voice speak spoken conversation questions presets buttons api key model'],
  ['look', 'Accessibility', 'accessibility a11y ada wcag reduce motion animation ticker keyboard screen reader shortcuts'],
  ['apps', 'Organize', 'sort a-z alphabetical missing icons store icons locally'],
  ['apps', 'Online status dots', 'status dots red green offline online check host overrides caddy'],
  ['apps', 'Docker containers', 'docker add containers labels all apps'],
  ['alerts', 'Alerts on this device', 'alerts notifications notify push phone down offline'],
  ['alerts', 'Devices getting alerts for this page', 'devices phones alerts remove'],
  ['alerts', 'Send to other apps', 'outgoing webhook webhooks send discord slack ntfy gotify telegram home assistant forward'],
  ['import', 'Import from Heimdall', 'heimdall import migrate'],
  ['import', 'Backup & restore', 'backup export restore json download'],
  ['account', 'Trusted network', 'trusted network home tailscale lan skip password', 'Who can edit this page'],
  ['account', 'Who can edit this page', 'password lock change password edit protect'],
  ['account', 'Privacy', 'private hide view password to view'],
  ['account', 'Session', 'log out logout sign out'],
  ['pages', 'All pages', 'pages profiles users people delete remove wife boss'],
  ['pages', 'Add a page', 'add page new page profile user'],
];
const words = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
export function searchSettings(q, limit = 8) {
  const w = words(q);
  if (!w.length) return [];
  const tabName = Object.fromEntries(TABS);
  return SETTINGS_INDEX.map(([t, title, kw, alt], i) => {
    const tw = words(title.replace(/[^\w ]/g, ' ')), kws = words(kw), all = [...tw, ...kws, ...words(tabName[t])];
    // every typed word must start some word of the entry ("add" finds "add a page", not "address")
    if (!w.every((x) => all.some((y) => y.startsWith(x)))) return null;
    const pos = kws.findIndex((y) => y.startsWith(w[0]));
    const score = (tw.some((y) => y.startsWith(w[0])) ? 10 : 0) + (pos < 0 ? 0 : 5 / (1 + pos)) - i / 1000;
    return { tab: t, tabName: tabName[t], title, alt, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, limit);
}

export function openSettings(which, focus, alt) {
  if (which) tab = which;
  if (drawer) { drawer.find.value = ''; drawTab(); focusSection(focus, alt); return; }
  setTimeout(() => focusSection(focus, alt), 60);
  const close = () => {
    if (!drawer) return;
    const w = drawer.wrap; // keep a reference: the timer must remove this exact overlay
    w.classList.remove('open');
    setTimeout(() => w.remove(), 250);
    drawer.release();
    drawer = null;
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape' && !$('.modal-wrap') && !$('.pop')) close(); };
  const nav = el('nav', { class: 'tabs', 'aria-label': 'Settings sections' });
  const body = el('div', { class: 'drawer-b' });
  const find = el('input', { type: 'search', class: 'set-find', placeholder: 'Find a setting…', 'aria-label': 'Find a setting', autocomplete: 'off', spellcheck: 'false' });
  find.addEventListener('input', () => drawFind());
  find.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const b = drawer.body.querySelector('.find-r'); if (b) b.click(); }
    if (e.key === 'Escape' && find.value) { e.stopPropagation(); find.value = ''; drawFind(); }
  });
  const aside = el('div', { class: 'drawer panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'set-h', tabindex: '-1' },
    el('div', { class: 'modal-h' }, el('h2', { id: 'set-h' }, 'Settings'), el('button', { class: 'icon-btn', title: 'Close settings', onclick: close }, svg(ICONS.x))),
    el('div', { class: 'set-find-w' }, svg(ICONS.search), find), nav, body);
  const wrap = el('div', { class: 'drawer-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, aside);
  document.body.append(wrap);
  document.addEventListener('keydown', onKey);
  requestAnimationFrame(() => wrap.classList.add('open'));
  drawer = { wrap, nav, body, close, find, release: trapFocus(aside) };
  drawTab();
  if (!focus) setTimeout(() => drawer && drawer.nav.querySelector('.tab.active')?.focus({ preventScroll: true }), 60);
}

// Search results replace the tab content while the "Find a setting" box has text
function drawFind() {
  const q = drawer.find.value.trim();
  if (!q) return drawTab();
  const hits = searchSettings(q, 20);
  drawer.nav.querySelectorAll('.tab').forEach((b) => { b.classList.remove('active'); b.removeAttribute('aria-current'); });
  drawer.body.replaceChildren(el('div', { class: 'find-list' },
    ...(hits.length ? hits.map((h) => el('button', { class: 'find-r', onclick: () => { drawer.find.value = ''; tab = h.tab; drawTab(); setTimeout(() => focusSection(h.title, h.alt), 30); } },
      el('b', {}, h.title), el('span', { class: 'muted small' }, h.tabName))) : [el('p', { class: 'muted' }, `Nothing matches “${q}”.`)])));
}

export function closeSettings() { if (drawer) drawer.close(); }

// Scroll to a section by its heading and flash it (widget ⚙ buttons, settings search)
function focusSection(title, alt) {
  if (!title || !drawer) return false;
  const h = [...drawer.body.querySelectorAll('.set-sec > h3')].find((x) => x.textContent.trim().toLowerCase() === String(title).toLowerCase());
  if (!h) return alt ? focusSection(alt) : false;
  const sec = h.parentElement;
  sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
  sec.classList.remove('flash'); void sec.offsetWidth; sec.classList.add('flash');
  return true;
}

function drawTab() {
  const had = drawer.nav.contains(document.activeElement);
  drawer.nav.replaceChildren(...TABS.map(([k, l]) => el('button', { class: `tab${k === tab ? ' active' : ''}`, type: 'button', 'aria-current': k === tab ? 'true' : null, onclick: () => { tab = k; drawer.find.value = ''; drawTab(); } }, l)));
  if (had) drawer.nav.querySelector('.tab.active').focus({ preventScroll: true });
  const fn = { look, widgets, apps, alerts, import: importTab, account, pages }[tab];
  drawer.body.replaceChildren(fn());
  drawer.body.scrollTop = 0;
}

const section = (title, ...kids) => el('section', { class: 'set-sec' }, el('h3', {}, title), ...kids);
const change = (fn, rerender = true) => (v) => { fn(v); save(); if (rerender) render(); };

// ------------------------------------------------------------------ Look
function look() {
  const a = S.cfg.appearance;
  const themes = S.info.themes;
  const bgList = el('div', { class: 'bg-gallery' });
  const drawBgs = async () => {
    let uploaded = [];
    try { uploaded = (await api('GET', `/api/u/${S.slug}/uploads`)).backgrounds; } catch {}
    const all = [...new Set([...a.backgrounds, ...uploaded])];
    bgList.replaceChildren(...all.map((url) => {
      const on = a.backgrounds.includes(url);
      const nameOf = decodeURIComponent(url.split('/').pop().split('?')[0]).replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
      return el('div', { class: 'bg-thumb-w' }, el('button', { type: 'button', class: `bg-thumb${on ? ' on' : ''}`, style: { backgroundImage: `url(${JSON.stringify(url)})` }, title: on ? 'In use — click to remove' : 'Click to use',
        'aria-pressed': on ? 'true' : 'false', 'aria-label': `Background picture ${nameOf}`,
        onclick: () => { a.backgrounds = on ? a.backgrounds.filter((x) => x !== url) : [...a.backgrounds, url]; save(); render(); drawBgs(); } },
        on ? el('span', { class: 'bg-check' }, svg(ICONS.check)) : null),
        url.startsWith('/uploads/') ? el('button', { class: 'bg-del', title: `Delete the picture ${nameOf}`, onclick: async (e) => {
          e.stopPropagation();
          if (!(await confirmBox('Delete this picture?'))) return;
          await api('DELETE', `/api/u/${S.slug}/uploads?url=${encodeURIComponent(url)}`);
          a.backgrounds = a.backgrounds.filter((x) => x !== url); save(); render(); drawBgs();
        } }, '×') : null);
    }), el('button', { class: 'bg-thumb add', onclick: uploadBg }, svg(ICONS.upload), el('span', {}, 'Upload')));
  };
  const uploadBg = async () => {
    const files = await pickFile('image/*', true);
    for (const f of files) {
      toast(`Uploading ${f.name}…`);
      try {
        const r = await api('POST', `/api/u/${S.slug}/upload?kind=background&name=${encodeURIComponent(f.name)}`, f, { raw: true, headers: { 'Content-Type': f.type || 'application/octet-stream' } });
        a.backgrounds.push(r.url);
      } catch (e) { toast(e.message, 'error'); }
    }
    save(); render(); drawBgs();
  };
  drawBgs();
  const urlIn = el('input', { placeholder: 'https://… image URL' });

  const nameIn = el('input', { value: S.cfg.name || '', placeholder: 'Adam' });
  const slugIn = el('input', { value: S.slug, placeholder: 'adam' });
  const saveName = () => {
    const v = nameIn.value.trim();
    if (!v || v === S.cfg.name) return;
    if (a.title === S.cfg.name) a.title = v; // the title was just the old name: keep them in step
    S.cfg.name = v; save(); render(); drawTab(); toast('Name saved', 'ok');
  };
  const saveSlug = async () => {
    const v = slugIn.value.trim().toLowerCase();
    if (!v || v === S.slug) return;
    if (!(await confirmBox(`Move this page from ${location.host}/${S.slug} to ${location.host}/${v}? Old bookmarks and links to /${S.slug} will stop working.`, 'Change address'))) return;
    try { await api('POST', `/api/users/${S.slug}/rename`, { slug: v }); location.href = `/${v}`; } catch (e) { toast(e.message, 'error'); }
  };
  nameIn.addEventListener('keydown', (e) => e.key === 'Enter' && saveName());
  slugIn.addEventListener('keydown', (e) => e.key === 'Enter' && saveSlug());

  return el('div', {},
    section('This page',
      field('Name', el('div', { class: 'inline' }, nameIn, el('button', { class: 'btn small', onclick: saveName }, 'Save')), 'Shown on the profile picker and your avatar.'),
      field('Address', el('div', { class: 'inline' }, el('span', { class: 'muted small' }, `${location.host}/`), slugIn, el('button', { class: 'btn small', onclick: saveSlug }, 'Change')), 'Lowercase letters, numbers and dashes.')),
    el('button', { class: 'btn small', style: { margin: '-4px 0 14px' }, onclick: () => { closeSettings(); import('./wizard.js').then((w) => w.runWizard()); } }, 'Run the setup guide again'),
    themeSection(drawTab),
    customizeSection(drawTab),
    dayNightSection(),
    section('Header',
      field('Title', el('input', { value: a.title, oninput: debounce((e) => change((v) => (a.title = v))(e.target.value), 300) })),
      field('Subtitle', el('input', { value: a.subtitle, oninput: debounce((e) => change((v) => (a.subtitle = v))(e.target.value), 300) })),
      toggle('Show greeting', a.greeting, change((v) => (a.greeting = v))),
      toggle('Daily briefing under the greeting (weather, calendar, services)', a.briefing !== false, change((v) => (a.briefing = v))),
      field('Greeting name', el('input', { value: a.greetingName, placeholder: 'sir', oninput: debounce((e) => change((v) => (a.greetingName = v))(e.target.value), 300) }), '“Good evening, sir.”'),
      el('div', { class: 'grid2' }, toggle('24-hour clock', a.clock24, change((v) => (a.clock24 = v))), toggle('Show seconds', a.showSeconds, change((v) => (a.showSeconds = v))))),
    section('App icons',
      field('Icon style', select([['phone', 'Phone (rounded squares)'], ['round', 'Round'], ['hex', 'Hexagon'], ['card', 'Cards (Heimdall-style)'], ['minimal', 'Minimal (no background)']], a.tileStyle, change((v) => (a.tileStyle = v)))),
      field(`Icon size: ${a.iconSize}px`, el('input', { type: 'range', min: 40, max: 110, step: 2, value: a.iconSize, oninput: (e) => { a.iconSize = +e.target.value; e.target.previousSibling.textContent = `Icon size: ${a.iconSize}px`; document.documentElement.style.setProperty('--icon', `${a.iconSize}px`); }, onchange: () => save() })),
      el('div', { class: 'grid2' }, toggle('Show names', a.showLabels !== false, change((v) => (a.showLabels = v))), toggle('Open apps in new tab', a.openInNewTab, change((v) => (a.openInNewTab = v))))),
    section('Phones',
      field('Layout on phones', select([['tabs', 'Tabs: Home and one tab per widget'], ['scroll', 'One long page']], a.phoneLayout || 'tabs', change((v) => (a.phoneLayout = v))), 'With tabs, swipe left or right to switch. Pull down from the top to refresh.')),
    section('Background pictures',
      el('p', { class: 'muted small' }, 'Pick one or more. With several, they rotate (or a random one shows on each visit).'),
      bgList,
      el('div', { class: 'inline' }, urlIn, el('button', { class: 'btn small', onclick: () => { const u = urlIn.value.trim(); if (u) { a.backgrounds.push(u); urlIn.value = ''; save(); render(); drawBgs(); } } }, 'Add URL')),
      field('Rotate every', select([[0, 'Random on each visit'], [1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [1440, 'Daily']], a.bgRotateMinutes, change((v) => (a.bgRotateMinutes = +v)))),
      field('Darken', el('input', { type: 'range', min: 0, max: 0.9, step: 0.05, value: a.bgDim, oninput: (e) => { a.bgDim = +e.target.value; document.documentElement.style.setProperty('--bg-dim', a.bgDim); }, onchange: () => save() })),
      field('Blur', el('input', { type: 'range', min: 0, max: 20, step: 1, value: a.bgBlur, oninput: (e) => { a.bgBlur = +e.target.value; document.documentElement.style.setProperty('--bg-blur', `${a.bgBlur}px`); }, onchange: () => save() }))),
    accessSection(),
    section('Custom CSS',
      el('p', { class: 'muted small', id: 'css-hint' }, 'Tweak anything live, e.g. :root { --accent: #ff4fd8 }'),
      el('textarea', { class: 'code', rows: 6, spellcheck: 'false', 'aria-label': 'Custom CSS', 'aria-describedby': 'css-hint', value: a.customCss, oninput: debounce((e) => { a.customCss = e.target.value; $('#custom-css').textContent = a.customCss; save(); }, 400) })));
}

// ------------------------------------------------------------------ themes
const themeOrder = () => [...Object.keys(THEME_INFO).filter((t) => S.info.themes.includes(t)), ...S.info.themes.filter((t) => !THEME_INFO[t])];
const themeName = (t) => (THEME_INFO[t] || [t])[0];
const saved = () => S.info.savedThemes || [];
async function refreshSaved() { try { S.info.savedThemes = await api('GET', '/api/saved-themes'); } catch {} }

function themeCard({ name, desc, sw, on, onclick, onDelete }) {
  const card = el('button', { class: `theme-card${on ? ' on' : ''}`, type: 'button', 'aria-pressed': on ? 'true' : 'false', onclick },
    el('div', { class: 'sw', 'aria-hidden': 'true' }, sw.map((c) => el('i', { style: { background: c } }))), el('b', {}, name), el('small', {}, desc));
  if (!onDelete) return card;
  return el('div', { class: 'tc-wrap' }, card, el('button', { class: 'tc-del', type: 'button', title: `Delete the saved theme ${name}`, onclick: (e) => { e.stopPropagation(); onDelete(); } }, '×'));
}
function themeSection(redraw) {
  const a = S.cfg.appearance;
  const pick = (theme, custom, savedId) => {
    const prev = { theme: S.cfg.theme, custom: a.themeCustom, savedId: a.savedTheme };
    const lost = hasCustom(a.themeCustom) && !a.savedTheme && !savedId;
    S.cfg.theme = theme; a.themeCustom = { ...(custom || {}) }; a.savedTheme = savedId || '';
    save(); render(); redraw();
    if (lost) toast('Your colour tweaks were cleared', 'info', 6000, { label: 'Undo', run: () => { S.cfg.theme = prev.theme; a.themeCustom = prev.custom; a.savedTheme = prev.savedId; save(); render(); redraw(); } });
  };
  const builtIn = themeOrder().map((t) => {
    const [name, desc, sw] = THEME_INFO[t] || [t, 'Custom theme file', ['#222', '#888', '#bbb']];
    return themeCard({ name, desc, sw, on: S.cfg.theme === t && !a.savedTheme, onclick: () => pick(t, {}, '') });
  });
  const mine = saved().map((st) => {
    const base = THEME_INFO[st.base] || [st.base, '', ['#222', '#888', '#bbb']];
    const c = st.custom || {};
    return themeCard({
      name: st.name, desc: `Based on ${base[0]}`, sw: [c.bg || base[2][0], c.accent || base[2][1], c.accent2 || base[2][2]], on: a.savedTheme === st.id,
      onclick: () => pick(st.base, st.custom, st.id),
      onDelete: async () => {
        if (!(await confirmBox(`Delete the saved theme “${st.name}”? Pages using it keep their colours.`))) return;
        try { await api('DELETE', `/api/saved-themes/${st.id}`); await refreshSaved(); if (a.savedTheme === st.id) { a.savedTheme = ''; save(); } redraw(); } catch (e) { toast(e.message, 'error'); }
      },
    });
  });
  return section('Theme',
    el('div', { class: 'theme-cards' }, builtIn),
    mine.length ? el('h4', { class: 'sub-h' }, 'Saved themes') : null,
    mine.length ? el('div', { class: 'theme-cards' }, mine) : null);
}

// Per-device: each phone or computer keeps its own choice
function accessSection() {
  return section('Accessibility',
    field('Motion on this device', select([['auto', 'Follow the device setting'], ['on', 'Reduce motion: no animations or scrolling ticker'], ['off', 'Full motion']], reduceMotionPref(), (v) => { localStorage.setItem('reduce-motion', v); applyReduceMotion(); render(); }),
      'Calms the theme animations, the clock effects and the radio ticker. Anyone can also change this from the profile menu.'),
    el('p', { class: 'muted small' }, 'Keyboard: Tab moves between items, Enter opens, the menu key or Shift+F10 on an app shows its actions (move, edit, why it’s offline), Ctrl+K searches, Ctrl+J asks the assistant, Alt+Z presses Undo on the last message, Escape closes.'));
}
function customizeSection(redraw) {
  const a = S.cfg.appearance;
  if (!a.themeCustom || typeof a.themeCustom !== 'object') a.themeCustom = {};
  const c = a.themeCustom;
  const showing = S.look && (S.look.theme !== S.cfg.theme || JSON.stringify(S.look.custom || {}) !== JSON.stringify(c));
  const cs = getComputedStyle(document.body);
  // Warn when a colour choice makes text hard to read (WCAG AA: 4.5 to 1 for normal text)
  const warn = el('p', { class: 'warn small', role: 'status' });
  const checkContrast = () => {
    const now = getComputedStyle(document.body);
    const rgba = (v) => { const d = el('i', { style: `color: ${v}` }); document.body.append(d); const m = getComputedStyle(d).color.match(/[\d.]+/g).map(Number); d.remove(); return [m[0], m[1], m[2], m[3] ?? 1]; };
    const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
    const lumi = (x) => { const q = x.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]; };
    const ratio = (x, y) => { const p = lumi(x), q = lumi(y); return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); };
    const bg = rgba(now.getPropertyValue('--bg')), panel = over(rgba(now.getPropertyValue('--panel')), bg);
    const bad = [['Text', '--text'], ['Faded text', '--muted'], ['Accent', '--accent']].filter(([, v]) => ratio(over(rgba(now.getPropertyValue(v)), panel), panel) < 4.5).map(([n]) => n);
    warn.textContent = bad.length ? `Hard to read: ${bad.join(', ').toLowerCase()} doesn’t stand out enough from the panels. Pick a lighter or darker shade so everyone can read it.` : '';
    warn.hidden = !bad.length;
  };
  const live = () => { applyTheme(S.cfg); checkContrast(); };
  setTimeout(checkContrast, 0);
  const commit = debounce(() => save(), 500);
  const rows = COLOR_KEYS.map(([k, label, prop]) => {
    const inp = el('input', { type: 'color', value: c[k] || toHex(cs.getPropertyValue(prop)) });
    const reset = el('button', { class: 'ce-reset', type: 'button', title: 'Back to the theme’s colour', hidden: !c[k] || null, onclick: () => { delete c[k]; if (k === 'panel') delete c.panelAlpha; reset.hidden = true; applyTheme(S.cfg); inp.value = toHex(getComputedStyle(document.body).getPropertyValue(prop)); save(); } }, '↺');
    inp.addEventListener('input', () => { c[k] = inp.value; if (k === 'panel' && c.panelAlpha == null) c.panelAlpha = +alphaOf(cs.getPropertyValue('--panel')).toFixed(2); reset.hidden = false; live(); commit(); });
    return el('label', { class: 'ce-row' }, inp, el('span', { class: 'grow' }, label), reset);
  });
  const slider = (label, key, min, max, step, cur, unit, onSet) => {
    const out = el('span', { class: 'muted small' });
    const show = (v) => (out.textContent = `${v}${unit}`);
    const inp = el('input', { type: 'range', min, max, step, value: c[key] ?? cur });
    show(c[key] ?? cur);
    inp.addEventListener('input', () => { c[key] = +inp.value; if (onSet) onSet(); show(inp.value); live(); commit(); });
    return el('label', { class: 'field' }, el('span', { class: 'field-l' }, label, ' ', out), inp);
  };
  const panelAlpha = slider('Panel see-through', 'panelAlpha', 0.2, 1, 0.02, +alphaOf(cs.getPropertyValue('--panel')).toFixed(2), '', () => { if (!c.panel) c.panel = toHex(cs.getPropertyValue('--panel')); });
  const nameIn = el('input', { placeholder: 'e.g. Sunset Blossom', 'aria-label': 'Name for the saved theme', maxlength: 40, value: (saved().find((x) => x.id === a.savedTheme) || {}).name || '' });
  const saveAs = async () => {
    const name = nameIn.value.trim();
    if (!name) { nameIn.focus(); return toast('Give the theme a name first', 'error'); }
    try {
      const t = await api('POST', '/api/saved-themes', { name, base: S.cfg.theme, custom: c });
      await refreshSaved(); a.savedTheme = t.id; save(); redraw(); toast(`Saved “${t.name}” — every page can use it now`, 'ok');
    } catch (e) { toast(e.message, 'error'); }
  };
  return section('Customize colours & fonts',
    el('p', { class: 'muted small' }, `Start from ${themeName(S.cfg.theme)} and make it yours. Changes show as you go.`),
    showing ? el('p', { class: 'warn small' }, 'Day/night switching is showing a different theme right now, so you won’t see these changes until it switches back.') : null,
    el('div', { class: 'ce-grid' }, rows),
    warn,
    c.bg || c.bg2 ? el('p', { class: 'muted small' }, 'A new background colour replaces the theme’s background pattern. Reset both background colours to bring it back.') : null,
    panelAlpha,
    field('Font', select(FONTS, c.font || '', (v) => { if (v) c.font = v; else delete c.font; live(); save(); })),
    slider('Rounded corners', 'radius', 0, 32, 1, parseInt(cs.getPropertyValue('--radius')) || 18, 'px'),
    slider('Glass blur', 'blur', 0, 30, 1, parseInt(cs.getPropertyValue('--panel-blur')) || 0, 'px'),
    el('div', { class: 'inline ce-actions' },
      el('button', { class: 'btn small', type: 'button', onclick: () => { a.themeCustom = {}; a.savedTheme = ''; applyTheme(S.cfg); save(); redraw(); } }, 'Reset to the theme')),
    el('h4', { class: 'sub-h' }, 'Save as a theme'),
    el('p', { class: 'muted small' }, 'Saved themes show up for every page on this dashboard, and can be used for day/night switching. Saving with an existing name updates it.'),
    el('div', { class: 'inline' }, nameIn, el('button', { class: 'btn small primary', type: 'button', onclick: saveAs }, 'Save theme')));
}

function dayNightSection() {
  const a = S.cfg.appearance;
  const n = (a.autoTheme ||= { enabled: false, mode: 'sun', day: 'page', night: 'midnight', dayAt: '07:00', nightAt: '19:00' });
  const opts = [['page', `This page’s theme (${themeName(S.cfg.theme)}${hasCustom(a.themeCustom) ? ', with your tweaks' : ''})`],
    ...themeOrder().map((t) => [t, themeName(t)]), ...saved().map((st) => [`saved:${st.id}`, `${st.name} (saved)`])];
  const upd = () => { save(); applyTheme(S.cfg); drawNow(); };
  const now = el('p', { class: 'muted small' });
  const sun = S.weather && S.weather.daily && S.weather.daily[0];
  const fmt = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const drawNow = () => {
    if (!n.enabled) { now.textContent = ''; return; }
    const night = isNight(n, sun ? { sunrise: sun.sunrise, sunset: sun.sunset } : null);
    now.textContent = `Right now it’s ${night ? 'night' : 'day'}, so the ${night ? 'night' : 'day'} theme is showing.`;
  };
  const times = el('div', { class: 'grid2' },
    field('Day starts', el('input', { type: 'time', value: n.dayAt || '07:00', onchange: (e) => { n.dayAt = e.target.value || '07:00'; upd(); } })),
    field('Night starts', el('input', { type: 'time', value: n.nightAt || '19:00', onchange: (e) => { n.nightAt = e.target.value || '19:00'; upd(); } })));
  const sunNote = el('p', { class: 'muted small' }, sun && sun.sunrise ? `Today: sunrise ${fmt(sun.sunrise)}, sunset ${fmt(sun.sunset)} (from the weather location).` : 'No weather location yet, so it uses the times below until one is set.');
  const showMode = () => { times.hidden = n.mode === 'device' || (n.mode === 'sun' && sun && sun.sunrise) ? true : null; sunNote.hidden = n.mode !== 'sun' || null; };
  const body = el('div', { class: n.enabled ? '' : 'ham-off' },
    el('div', { class: 'grid2' },
      field('Day theme', select(opts, n.day || 'page', (v) => { n.day = v; upd(); })),
      field('Night theme', select(opts, n.night || 'midnight', (v) => { n.night = v; upd(); }))),
    field('Switch', select([['sun', 'At sunrise and sunset'], ['times', 'At set times'], ['device', 'With the device’s dark mode']], n.mode || 'sun', (v) => { n.mode = v; showMode(); upd(); })),
    sunNote, times, now);
  showMode(); drawNow();
  return section('Day and night',
    el('p', { class: 'muted small' }, 'Use a light theme by day and a dark one at night, for example Blossom by day and Moonlit Garden at night.'),
    toggle('Switch themes automatically', !!n.enabled, (v) => { n.enabled = v; body.classList.toggle('ham-off', !v); upd(); }),
    body);
}

// ------------------------------------------------------------------ Widgets
function widgets() {
  const w = S.cfg.widgets;
  const side = (o) => field('Column', select([['left', 'Left'], ['right', 'Right']], o.side, change((v) => (o.side = v))));
  const reload = (fn) => (v) => { fn(v); save(); render(); reloadWidgets(); };

  // weather location search
  const results = el('div', { class: 'geo-results' });
  const q = el('input', { placeholder: 'City or ZIP, e.g. Springfield, IL', value: w.weather.name || '' });
  const doSearch = async () => {
    results.replaceChildren(el('div', { class: 'muted small' }, 'Searching…'));
    try {
      const list = await api('GET', `/api/geocode?q=${encodeURIComponent(q.value)}`);
      results.replaceChildren(...(list.length ? list.map((r) => el('button', { class: 'geo', onclick: () => { Object.assign(w.weather, { name: r.name, lat: r.lat, lon: r.lon }); q.value = r.name; results.replaceChildren(); save(); render(); reloadWidgets(); toast(`Weather set to ${r.name}`, 'ok'); } }, r.name, el('small', { class: 'muted' }, ` ${r.lat.toFixed(2)}, ${r.lon.toFixed(2)}`))) : [el('div', { class: 'muted small' }, 'No matches')]));
    } catch (e) { results.replaceChildren(el('div', { class: 'err small' }, e.message)); }
  };
  q.addEventListener('keydown', (e) => e.key === 'Enter' && doSearch());
  const geoBtn = el('button', { class: 'btn small', onclick: () => {
    if (!navigator.geolocation) return toast('Location not available in this browser', 'warn');
    navigator.geolocation.getCurrentPosition((p) => {
      Object.assign(w.weather, { name: 'My location', lat: +p.coords.latitude.toFixed(4), lon: +p.coords.longitude.toFixed(4) });
      save(); render(); reloadWidgets(); toast('Location set', 'ok');
    }, (e) => toast(e.message, 'error'));
  } }, 'Use my location');

  // calendar feeds
  const feeds = el('div', { class: 'feeds' });
  const drawFeeds = () => feeds.replaceChildren(...w.calendar.feeds.map((f, i) => el('div', { class: 'feed' },
    el('input', { type: 'color', 'aria-label': `Colour for ${f.name || 'this calendar'}`, value: f.color || '#00e5ff', onchange: (e) => { f.color = e.target.value; save(); reloadWidgets(); } }),
    el('input', { class: 'feed-name', 'aria-label': 'Calendar name', value: f.name, placeholder: 'Name', onchange: (e) => { f.name = e.target.value; save(); reloadWidgets(); } }),
    el('input', { class: 'feed-url', 'aria-label': 'Calendar address (iCal link)', value: f.url, placeholder: 'https://calendar.google.com/calendar/ical/…/basic.ics', onchange: (e) => { f.url = e.target.value.trim(); save(); reloadWidgets(); } }),
    el('button', { class: 'icon-btn tiny', title: `Remove ${f.name || 'this calendar'}`, onclick: () => { w.calendar.feeds.splice(i, 1); save(); drawFeeds(); reloadWidgets(); } }, svg(ICONS.x)))));
  drawFeeds();

  return el('div', {},
    section('Search bar',
      toggle('Show search bar', w.search.enabled, change((v) => (w.search.enabled = v))),
      field('Web search engine', select([['google', 'Google'], ['ddg', 'DuckDuckGo'], ['bing', 'Bing'], ['brave', 'Brave'], ['startpage', 'Startpage'], ['youtube', 'YouTube'], ['custom', 'Custom…']], w.search.engine, change((v) => (w.search.engine = v)))),
      w.search.engine === 'custom' ? field('Custom search URL', el('input', { value: w.search.customUrl, placeholder: 'https://search.example.com/?q=%s', onchange: (e) => { w.search.customUrl = e.target.value; save(); } })) : null),
    section('Weather',
      toggle('Show weather', w.weather.enabled, reload((v) => (w.weather.enabled = v))),
      el('div', { class: 'inline' }, q, el('button', { class: 'btn small', onclick: doSearch }, 'Search'), geoBtn),
      results,
      el('div', { class: 'grid2' },
        field('Units', select([['imperial', '°F, mph'], ['metric', '°C, km/h']], w.weather.units, reload((v) => (w.weather.units = v)))),
        side(w.weather))),
    stationSection(w.weather),
    section('Calendar',
      toggle('Show calendar', w.calendar.enabled, reload((v) => (w.calendar.enabled = v))),
      el('p', { class: 'muted small' }, 'Add iCal (.ics) links. Google Calendar: Settings → your calendar → “Secret address in iCal format”. iCloud: share calendar → Public. Outlook: Publish calendar → ICS link.'),
      feeds,
      el('button', { class: 'btn small', onclick: () => { w.calendar.feeds.push({ name: '', url: '', color: ['#00e5ff', '#ff9f1c', '#e07a9b', '#7bd88f', '#b392f0'][w.calendar.feeds.length % 5] }); save(); drawFeeds(); } }, svg(ICONS.plus), 'Add calendar'),
      field('Show', select([['month', 'Month and upcoming events'], ['agenda', 'Upcoming events only']], w.calendar.view || 'month', reload((v) => (w.calendar.view = v))),
        'With the month showing, the ▾ button next to it folds the month away on that device.'),
      el('div', { class: 'grid2' },
        field('Agenda shows next', select([[3, '3 days'], [7, '7 days'], [14, '14 days'], [30, '30 days'], [60, '60 days']], w.calendar.days, reload((v) => (w.calendar.days = +v)))),
        side(w.calendar))),
    section('Server stats',
      toggle('Show CPU / RAM / disk / network', w.stats.enabled, reload((v) => (w.stats.enabled = v))),
      toggle('Visible without logging in', w.stats.public, reload((v) => (w.stats.public = v)), 'Off = only shown when you are logged in.'),
      field('CPU temperature', select([['auto', `Same as the weather (${w.weather.units === 'metric' ? '°C' : '°F'})`], ['F', '°F'], ['C', '°C']], w.stats.tempUnit || 'auto', change((v) => (w.stats.tempUnit = v)))),
      side(w.stats)),
    servicesSection(w, side),
    noticesSection(w, side),
    hamSection(w, side),
    assistantSection(w),
    section('Docker containers',
      S.info.docker ? null : el('p', { class: 'warn small' }, 'Docker socket is not mounted in the container — see README.'),
      toggle('Show container list', w.docker.enabled, reload((v) => (w.docker.enabled = v))),
      toggle('Hide stopped containers', w.docker.hideStopped, reload((v) => (w.docker.hideStopped = v))),
      toggle('Visible without logging in', w.docker.public, reload((v) => (w.docker.public = v))),
      side(w.docker)));
}

// ------------------------------------------------------------------ Services widget
const SV_TYPES = {
  http: ['Web page', 'globe'], tcp: ['Port', 'plug'], ping: ['Ping', 'wifi'],
  kuma: ['Uptime Kuma', ''], proxmox: ['Proxmox', ''], ha: ['Home Assistant', ''],
};
const svSummary = (m) => ({
  http: m.target, tcp: m.target, ping: m.target,
  kuma: `${m.url || '—'} · status page “${m.slug || '?'}”${m.only ? ` · only: ${m.only}` : ''}`,
  proxmox: `${m.url || '—'}${m.only ? ` · only: ${m.only}` : ''}`,
  ha: `${m.url || '—'} · ${String(m.entities || '').split(/[\s,]+/).filter(Boolean).length} entities`,
}[m.type] || '');

function servicesSection(w, side) {
  if (!w.services) w.services = { enabled: false, side: 'left', title: 'Services', items: [] };
  const sv = w.services;
  const list = el('div', { class: 'sv-edit-list' });
  const apply = () => { save(); render(); setTimeout(() => loadServices(true), 900); };
  const draw = () => list.replaceChildren(...(sv.items.length ? sv.items.map((m, i) => el('div', { class: `sv-edit${m.enabled === false ? ' off' : ''}` },
    el('span', { class: 'sv-type' }, SV_TYPES[m.type] ? SV_TYPES[m.type][0] : m.type),
    el('div', { class: 'grow' }, el('b', {}, m.name || SV_TYPES[m.type][0]), el('div', { class: 'muted small' }, svSummary(m))),
    el('button', { class: 'icon-btn tiny', title: 'Move up', disabled: i === 0, onclick: () => { sv.items.splice(i - 1, 0, sv.items.splice(i, 1)[0]); draw(); apply(); } }, '↑'),
    el('button', { class: 'btn small', onclick: () => editService(m, (nm) => { sv.items[i] = nm; draw(); apply(); }) }, 'Edit'),
    el('button', { class: 'icon-btn tiny', title: 'Remove', onclick: async () => { if (!(await confirmBox(`Remove “${m.name || SV_TYPES[m.type][0]}”?`, 'Remove'))) return; sv.items.splice(i, 1); draw(); apply(); } }, svg(ICONS.x))))
    : [el('div', { class: 'muted small' }, 'Nothing added yet.')]));
  draw();
  const add = (type) => editService({ id: newId(), type, enabled: true }, (nm) => { sv.items.push(nm); if (!sv.enabled) sv.enabled = true; draw(); apply(); drawTab(); });
  return section('Services',
    el('p', { class: 'muted small' }, 'Watch things that aren’t app tiles: devices, ports, other servers, or status from Uptime Kuma, Proxmox and Home Assistant. Checks run from the dashboard’s server.'),
    toggle('Show services widget', sv.enabled, (v) => { sv.enabled = v; apply(); }),
    el('div', { class: 'grid2' },
      field('Title', el('input', { value: sv.title || 'Services', onchange: (e) => { sv.title = e.target.value; apply(); } })),
      side(sv)),
    list,
    el('div', { class: 'btn-row' },
      el('button', { class: 'btn small', onclick: () => add('http') }, svg(ICONS.plus), 'Check'),
      el('button', { class: 'btn small', onclick: () => add('kuma') }, svg(ICONS.plus), 'Uptime Kuma'),
      el('button', { class: 'btn small', onclick: () => add('proxmox') }, svg(ICONS.plus), 'Proxmox'),
      el('button', { class: 'btn small', onclick: () => add('ha') }, svg(ICONS.plus), 'Home Assistant')));
}

// ---- Notices: webhook addresses other apps post to
const HOOK_SOURCES = {
  kuma: ['Uptime Kuma', (u) => [
    'Settings → Notifications → Setup Notification.',
    'Notification Type: Webhook. Post URL: the address above. Request Body: “Preset – application/json”.',
    'Turn it on for your monitors (or tick “Default enabled” and “Apply on all existing monitors”).',
    '“Down” and “Up” pair up: the notice closes itself when the monitor recovers.']],
  arr: ['Sonarr / Radarr / Lidarr / Prowlarr', (u) => [
    'Settings → Connect → + → Webhook.',
    'URL: the address above. Method: POST.',
    'Pick the events: On Grab, On Import, On Upgrade, On Health Issue, On Health Restored, On Manual Interaction Required…',
    'Health issues show as warnings and close when restored; downloads show as news (pushed only to devices set to “Everything”).']],
  ha: ['Home Assistant', (u) => [
    'Add to configuration.yaml, then restart Home Assistant:',
    { code: `rest_command:\n  jarvis_notice:\n    url: "${u}"\n    method: POST\n    content_type: "application/json"\n    payload: >-\n      {"title": {{ title | tojson }}, "message": {{ message | default('') | tojson }},\n       "severity": "{{ severity | default('info') }}", "key": "{{ key | default('') }}"}` },
    'In an automation, call the action rest_command.jarvis_notice with title, message, severity (info, warning or error) and a key such as garage_door.',
    'Send the same key with severity: ok when it’s fixed, and the notice closes itself.']],
  proxmox: ['Proxmox VE', (u) => [
    'Datacenter → Notifications → Add → Webhook.',
    'Method: POST. URL: the address above. Header: Content-Type = application/json.',
    { code: '{"title": "{{ escape title }}", "message": "{{ escape message }}", "severity": "{{ severity }}"}' },
    'Then add or edit a Notification Matcher so it sends to this target (for example, everything at warning and above).']],
  watchtower: ['Watchtower', (u) => [
    'Add this to Watchtower’s environment and recreate it:',
    { code: `WATCHTOWER_NOTIFICATION_URL=generic+${u}?template=json` },
    'Each update run shows as one notice.']],
  grafana: ['Grafana / Alertmanager', (u) => [
    'Grafana: Alerting → Contact points → Add contact point → Integration: Webhook, URL: the address above.',
    'Alertmanager: a receiver with webhook_configs: - url: the address above, send_resolved: true.',
    'Firing and resolved alerts pair up; severity labels (critical, warning) are used.']],
  discord: ['Anything that offers Discord or Slack', (u) => [
    'Many apps can only send to Discord or Slack. Paste the address above where they ask for the Discord (or Slack) webhook URL: those formats are understood too.']],
  other: ['Scripts, curl, anything else', (u) => [
    'Plain text works: the first line is the title.',
    { code: `curl -d "Backup finished" ${u}\ncurl -H "Title: UPS on battery" -H "Priority: 5" -d "Runtime 20 min" ${u}\ncurl -H "Content-Type: application/json" \\\n  -d '{"title":"Backup failed","message":"disk full","severity":"error","key":"backup"}' ${u}` },
    'Or open it with ?title=…&message=…&level=warning (a GET works too).',
    'severity / level: error, warning, info or ok. Notices with the same key (or the same subject, like “Plex is down” and “Plex is back up”) are merged, and an ok one closes the open problem.']],
};
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); }
  catch { const ta = el('textarea', { style: { position: 'fixed', opacity: '0' } }, t); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  toast('Copied', 'ok');
}
function noticesSection(w, side) {
  if (!w.notices) w.notices = { enabled: false, side: 'right', title: 'Notices', quiet: { enabled: false, from: '22:00', to: '07:00' } };
  const nt = w.notices;
  if (!nt.quiet) nt.quiet = { enabled: false, from: '22:00', to: '07:00' };
  const list = el('div', { class: 'hook-list' }, el('div', { class: 'muted small' }, 'Loading…'));
  const apply = () => { save(); render(); };
  const urlRow = (label, u) => el('div', { class: 'hook-url' }, el('span', { class: 'muted small' }, label),
    el('input', { value: u, readonly: true, 'aria-label': label || 'Webhook address', onfocus: (e) => e.target.select() }), el('button', { class: 'btn small', onclick: () => copyText(u) }, 'Copy'));
  const draw = async () => {
    let hooks;
    try { hooks = await api('GET', `/api/u/${S.slug}/hooks`); } catch (e) { return list.replaceChildren(el('div', { class: 'err small' }, e.message)); }
    list.replaceChildren(...(hooks.length ? hooks.map((h) => {
      const src = HOOK_SOURCES[h.source] || HOOK_SOURCES.other;
      const main = `${location.origin}/hook/${h.token}`;
      const lan = S.info.hostIp && !location.host.startsWith(S.info.hostIp) ? `http://${S.info.hostIp}/hook/${h.token}` : '';
      const steps = src[1](lan || main);
      return el('div', { class: 'hook' },
        el('div', { class: 'hook-h' }, svg(ICONS.bolt), el('div', { class: 'grow' }, el('b', {}, h.name), el('div', { class: 'muted small' }, `${src[0]} · ${h.last ? `last notice ${new Date(h.last).toLocaleString()} · ${h.count} so far` : 'nothing received yet'}`))),
        urlRow(lan ? 'Address' : '', main),
        lan ? urlRow('From the server', lan) : null,
        lan ? el('p', { class: 'muted small' }, 'Apps running on the same server usually can’t reach the https name from inside Docker; give them the “From the server” address.') : null,
        el('details', { class: 'hook-how' }, el('summary', {}, `How to set this up in ${src[0]}`),
          el('ol', {}, steps.map((x) => el('li', {}, typeof x === 'string' ? x : el('pre', {}, x.code))))),
        el('div', { class: 'btn-row' },
          el('button', { class: 'btn small', onclick: async (e) => { e.currentTarget.disabled = true; try { await api('POST', `/api/u/${S.slug}/hooks/${h.id}/test`); toast('Test notice sent: look at the Notices widget', 'ok'); loadNotices(); draw(); } catch (err) { toast(err.message, 'error'); } } }, 'Send a test'),
          el('button', { class: 'btn small', title: 'Make a new secret address; the old one stops working', onclick: async () => { if (!(await confirmBox(`Make a new address for “${h.name}”? The old one stops working, so update ${src[0]} afterwards.`, 'New address'))) return; await api('PATCH', `/api/u/${S.slug}/hooks/${h.id}`, { newToken: true }); draw(); } }, 'New address'),
          el('button', { class: 'btn small danger', onclick: async () => { if (!(await confirmBox(`Delete the webhook “${h.name}”? Anything still posting to it is ignored.`, 'Delete'))) return; await api('DELETE', `/api/u/${S.slug}/hooks/${h.id}`); draw(); } }, 'Delete')));
    }) : [el('div', { class: 'muted small' }, 'No webhooks yet.')]));
  };
  draw();
  let srcSel = 'kuma';
  const nameIn = el('input', { value: HOOK_SOURCES.kuma[0], placeholder: 'Name', 'aria-label': 'Webhook name' });
  const add = async (btn) => {
    btn.disabled = true;
    try {
      await api('POST', `/api/u/${S.slug}/hooks`, { name: nameIn.value.trim() || HOOK_SOURCES[srcSel][0], source: srcSel });
      if (!nt.enabled) { nt.enabled = true; apply(); }
      toast('Webhook made: copy its address into the app', 'ok');
      await draw();
      const last = list.querySelector('.hook:last-child details'); if (last) { last.open = true; last.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    } catch (e) { toast(e.message, 'error'); }
    btn.disabled = false;
  };
  const q = nt.quiet;
  return section('Notices',
    el('p', { class: 'muted small' }, 'Let other apps tell you things: Uptime Kuma, Sonarr and Radarr, Home Assistant, Proxmox, Watchtower, Grafana, anything that can send to Discord, or your own scripts. Each gets a secret address. Notices are sorted by how serious they are, repeats are counted instead of piling up, and a “back up” or “resolved” closes the matching problem. Errors and warnings are pushed to devices with alerts on (Settings → Alerts).'),
    toggle('Show notices widget', nt.enabled, (v) => { nt.enabled = v; apply(); reloadWidgets(); }),
    el('div', { class: 'grid2' },
      field('Title', el('input', { value: nt.title || 'Notices', onchange: (e) => { nt.title = e.target.value; apply(); } })),
      side(nt)),
    toggle('Quiet hours: only errors are pushed', !!q.enabled, (v) => { q.enabled = v; save(); }),
    el('div', { class: 'inline quiet-row' }, el('span', { class: 'muted small' }, 'from'),
      el('input', { type: 'time', 'aria-label': 'Quiet hours start', value: q.from, onchange: (e) => { q.from = e.target.value; save(); } }),
      el('span', { class: 'muted small' }, 'to'),
      el('input', { type: 'time', 'aria-label': 'Quiet hours end', value: q.to, onchange: (e) => { q.to = e.target.value; save(); } })),
    el('h4', { class: 'sub-h' }, 'Webhooks'),
    list,
    el('div', { class: 'hook-add' },
      ((n) => { n.setAttribute('aria-label', 'Sending app'); return n; })(select(Object.entries(HOOK_SOURCES).map(([k, v]) => [k, v[0]]), srcSel, (v) => { if (nameIn.value === HOOK_SOURCES[srcSel][0] || !nameIn.value.trim()) nameIn.value = HOOK_SOURCES[v][0]; srcSel = v; })),
      nameIn,
      el('button', { class: 'btn small primary', onclick: (e) => add(e.currentTarget) }, svg(ICONS.plus), 'Add webhook')));
}

// ------------------------------------------------------------------ Amateur radio
const HAM_HF = [['80m-40m', '80m-40m'], ['30m-20m', '30m-20m'], ['17m-15m', '17m-15m'], ['12m-10m', '12m-10m']];
const HAM_ES = [['6m', '6m Es EU'], ['4m', '4m Es EU'], ['2m_na', '2m Es NA'], ['2m_eu', '2m Es EU'], ['aurora', 'Aurora']];
function hamSection(w, side) {
  if (!w.ham) w.ham = { enabled: false };
  const h = w.ham;
  const apply = (fn, refetch) => (v) => { fn(v); save(); render(); if (refetch) reloadWidgets(); };
  const checks = (list, key) => el('div', { class: 'ham-checks' }, list.map(([k, label]) => el('label', { class: 'ham-chk' },
    el('input', { type: 'checkbox', checked: (h[key] || []).includes(k), onchange: (e) => { const s = new Set(h[key] || []); e.target.checked ? s.add(k) : s.delete(k); h[key] = list.map(([x]) => x).filter((x) => s.has(x)); save(); render(); } }),
    el('span', {}, label))));
  const body = el('div', { class: h.enabled ? '' : 'ham-off' },
    field('Callsign', el('input', { value: h.callsign || '', placeholder: 'e.g. KD2YFY', maxlength: 12, autocapitalize: 'characters', style: { textTransform: 'uppercase' }, onchange: (e) => { h.callsign = e.target.value.trim().toUpperCase(); save(); render(); } }), 'Shown on the ticker and the panel, next to the UTC clock.'),
    el('h4', { class: 'sub-h' }, 'Ticker bar'),
    toggle('Scrolling solar & band-conditions ticker under the header', h.ticker !== false, apply((v) => (h.ticker = v))),
    field('Ticker speed', select([['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']], h.tickerSpeed || 'normal', apply((v) => (h.tickerSpeed = v)))),
    el('h4', { class: 'sub-h' }, 'Amateur radio panel'),
    toggle('Show the Amateur Radio panel', h.panel !== false, apply((v) => (h.panel = v), true), 'UTC clock, solar numbers, an HF band table, VHF outlook and news. On phones it gets its own Radio tab.'),
    el('div', { class: 'grid2' },
      field('Title', el('input', { value: h.title || 'Amateur Radio', onchange: (e) => { h.title = e.target.value; save(); render(); } })),
      side(h)),
    toggle('Mention band conditions in the briefing', h.briefing !== false, apply((v) => (h.briefing = v))),
    el('h4', { class: 'sub-h' }, 'What to show'),
    toggle('Solar numbers: SFI, sunspots, A/K, X-ray, solar wind, Bz, geomag, noise', h.solar !== false, apply((v) => (h.solar = v))),
    field('HF bands (day / night)', checks(HAM_HF, 'hf')),
    toggle('VHF outlook: aurora, 6m F2, sporadic-E season', h.vhf !== false, apply((v) => (h.vhf = v), true), 'Uses your weather location to tell day from night.'),
    field('VHF openings', checks(HAM_ES, 'es')),
    el('h4', { class: 'sub-h' }, 'Ham news'),
    toggle('Show ham radio news headlines', !!h.news, apply((v) => (h.news = v), true)),
    toggle('Also scroll the headlines on the ticker bar', h.newsTicker !== false, apply((v) => (h.newsTicker = v))),
    field('News feeds', el('textarea', { rows: 4, spellcheck: 'false', placeholder: 'ARRL | https://www.arrl.org/arrl.rss', onchange: (e) => { h.feeds = e.target.value; save(); reloadWidgets(); } }, h.feeds || ''),
      'One per line: “Name | address”, or just an address. A website’s homepage works too if it has a feed.'),
    field('Headlines per feed', select([[3, '3'], [5, '5'], [8, '8'], [10, '10']], h.newsItems || 5, apply((v) => (h.newsItems = +v), true))),
    el('p', { class: 'muted small' }, 'Solar and band data: N0NBH (hamqsl.com) through the KD2YFY.net cache, updated every 15 minutes; aurora and Kp forecast from NOAA SWPC.'));
  return section('Amateur radio',
    el('p', { class: 'muted small' }, 'Band conditions for the shack, like Ham Radio Banner: a scrolling solar ticker across the top, and an optional panel with the details.'),
    toggle('Turn on the amateur radio section', !!h.enabled, (v) => { h.enabled = v; body.classList.toggle('ham-off', !v); save(); render(); reloadWidgets(); }),
    body);
}

// ---- Ask JARVIS: an optional chat assistant on the Claude API
const AI_MODELS = [['claude-opus-5-5', 'Claude Opus 5.5 — smartest (a few cents a question)'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5 — balanced (about half that)'], ['claude-haiku-5-5', 'Claude Haiku 5.5 — fastest (well under a cent)']];
function assistantSection(w) {
  if (!w.assistant) w.assistant = { enabled: false };
  const a = w.assistant;
  const set = (fn) => (v) => { fn(v); save(); render(); };
  const info = el('div', { class: 'ai-usage small' }, 'Checking…');
  api('GET', `/api/u/${S.slug}/assistant/usage`).then((r) => {
    const u = r.usage;
    info.replaceChildren(
      r.keySet ? el('p', { class: 'ok' }, '✓ ANTHROPIC_API_KEY is set on the server.')
        : el('p', { class: 'warn' }, 'No ANTHROPIC_API_KEY on the server yet. Create a key in the Claude Console (platform.claude.com → API keys), add ANTHROPIC_API_KEY to the stack’s environment in Portainer and redeploy. The key stays on the server; browsers never see it.'),
      el('p', { class: 'muted' }, `This month: ${u.questions} question${u.questions === 1 ? '' : 's'}, about $${u.cost.toFixed(u.cost < 1 ? 3 : 2)} (${Math.round((u.input + u.output) / 1000)}k tokens). Today: ${u.today}.`));
  }).catch(() => info.replaceChildren());
  const body = el('div', { class: a.enabled ? '' : 'ham-off' },
    el('div', { class: 'grid2' },
      field('Name', el('input', { value: a.name || 'JARVIS', maxlength: 30, onchange: (e) => { a.name = e.target.value.trim() || 'JARVIS'; save(); render(); } })),
      field('Calls you', el('input', { value: a.address || '', maxlength: 40, placeholder: S.cfg.appearance.greetingName || (S.cfg.theme === 'jarvis' ? 'sir' : S.cfg.name), onchange: (e) => { a.address = e.target.value.trim(); save(); } }), 'Empty = the greeting name.')),
    field('Personality notes', el('textarea', { rows: 2, maxlength: 500, placeholder: S.cfg.theme === 'jarvis' ? 'e.g. Dry British humour. Keep it brief.' : 'e.g. Cheerful, loves cat puns.', onchange: (e) => { a.style = e.target.value; save(); } }, a.style || ''), 'Optional. The theme already sets the tone: butler for JARVIS, friendly for the others.'),
    field('Model', el('select', { onchange: (e) => { a.model = e.target.value; save(); } }, AI_MODELS.map(([v, l]) => el('option', { value: v, selected: (a.model || 'claude-opus-5-5') === v || null }, l)))),
    field('Question buttons', el('textarea', { rows: 5, maxlength: 1000, onchange: (e) => { a.presets = e.target.value; save(); render(); } }, a.presets ?? ''),
      'One per line. They appear above the text box; tap one to ask it. Lines about bands or propagation only show when the amateur radio section is on.'),
    toggle('Speak the replies out loud', a.voice !== false, set((v) => (a.voice = v)), 'Uses the browser’s built-in voices. Each device can pick its own voice and mute it from the chat window.'),
    toggle('Let visitors who aren’t logged in ask too', !!a.viewers, set((v) => (a.viewers = v)), 'Off = only people who can edit this page see the button. Questions cost money on your Anthropic account.'),
    field('Daily question limit', select([[0, 'No limit'], [25, '25'], [50, '50'], [100, '100'], [250, '250']], +a.dailyLimit || 0, set((v) => (a.dailyLimit = +v)))),
    info,
    el('p', { class: 'muted small' }, 'It can read this page’s weather, calendar, app and service status, notices, server stats, Docker and band conditions, and answer general questions. It can’t change anything. Questions and the data it looks up are sent to Anthropic’s API to get the answer.'));
  return section('Ask JARVIS (AI assistant)',
    el('p', { class: 'muted small' }, 'A chat button in the header (or Ctrl+J, or type a question in the search bar). Talks back with spoken replies.'),
    toggle('Turn on the assistant', !!a.enabled, (v) => { a.enabled = v; body.classList.toggle('ham-off', !v); save(); render(); }),
    body);
}

function editService(orig, onSave) {
  const m = JSON.parse(JSON.stringify(orig));
  const isNew = !orig.name && !orig.target && !orig.url;
  const inp = (key, attrs = {}) => el('input', { value: m[key] || '', ...attrs, oninput: (e) => (m[key] = e.target.value.trim()) });
  const area = (key, attrs = {}) => el('textarea', { rows: 3, ...attrs, oninput: (e) => (m[key] = e.target.value) }, m[key] || '');
  const result = el('div', { class: 'sv-test small' });
  const fields = el('div', {});
  const drawFields = () => {
    const T = m.type;
    const PH = { http: 'http://192.168.1.20:8080', tcp: '192.168.1.20:445', ping: '192.168.1.20' };
    const HELP = {
      http: 'Up when the page answers with any HTTP code below 500. Self-signed certificates are fine.',
      tcp: 'Up when a TCP connection to host:port opens. SSH 22, SMB 445, RDP 3389, MQTT 1883, Postgres 5432…',
      ping: 'Up when the host answers ping. Printers, switches, access points, cameras, UPS cards.',
    };
    if (['http', 'tcp', 'ping'].includes(T)) {
      fields.replaceChildren(
        field('Check by', select([['http', 'Web page (HTTP)'], ['tcp', 'Port (TCP)'], ['ping', 'Ping (ICMP)']], T, (v) => { m.type = v; drawFields(); })),
        el('div', { class: 'grid2' },
          field('Name', inp('name', { placeholder: 'Printer' })),
          field(T === 'http' ? 'Address' : T === 'tcp' ? 'Host and port' : 'Host or IP', inp('target', { placeholder: PH[T] }))),
        el('p', { class: 'muted small' }, HELP[T]));
    } else if (T === 'kuma') {
      fields.replaceChildren(
        el('p', { class: 'muted small' }, 'Reads one of your Uptime Kuma status pages, so no login is needed. Create one in Uptime Kuma under Status Pages, add the monitors you want, and use its slug (the last part of its address).'),
        el('div', { class: 'grid2' },
          field('Uptime Kuma address', inp('url', { placeholder: 'http://192.168.1.12:3001' })),
          field('Status page slug', inp('slug', { placeholder: 'home' }))),
        el('div', { class: 'grid2' },
          field('Heading', inp('name', { placeholder: 'Uptime Kuma' })),
          field('Only these monitors (optional)', inp('only', { placeholder: 'Plex, NAS, Router' }))));
    } else if (T === 'proxmox') {
      if (m.nodes === undefined) m.nodes = true;
      if (m.stopped === undefined) m.stopped = true;
      fields.replaceChildren(
        el('p', { class: 'muted small' }, 'Shows nodes, VMs and LXC containers, read-only.'),
        el('details', { class: 'pve-steps small', open: isNew || null },
          el('summary', {}, 'How to make the token in Proxmox'),
          el('ol', {},
            el('li', {}, 'Datacenter → Permissions → API Tokens → Add.'),
            el('li', {}, 'User: root@pam (or your own user). Token ID: dashboard.'),
            el('li', {}, 'Untick “Privilege Separation”, then Add.'),
            el('li', {}, 'Copy the Token ID (like root@pam!dashboard) and the Secret into the boxes below. The secret is shown only once.'),
            el('li', {}, 'Left “Privilege Separation” ticked? Also go to Datacenter → Permissions → Add → API Token Permission: path /, your token, role PVEAuditor.'))),
        el('div', { class: 'grid2' },
          field('Proxmox address', inp('url', { placeholder: 'https://192.168.1.10:8006' }), 'What you open Proxmox with. https and port 8006 are added if missing.'),
          field('Heading', inp('name', { placeholder: 'Proxmox' }))),
        (() => {
          // Legacy entries kept "user@realm!name=secret" in one secret box
          const old = !m.tokenId && /^(?:PVEAPIToken=)?([^\s=]+![^\s=]+)=(.+)$/i.exec(m.token || '');
          if (old) { m.tokenId = old[1]; m.token = old[2]; }
          const legacy = !m.tokenId && m.token === '•';
          const idIn = inp('tokenId', { placeholder: 'root@pam!dashboard', autocomplete: 'off', spellcheck: 'false' });
          const secIn = inp('token', { type: 'password', autocomplete: 'off', placeholder: legacy ? 'saved (ID and secret together)' : 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx' });
          // Pasted the whole thing into one box: split it
          const split = (e) => {
            const v = e.target.value.trim().replace(/^PVEAPIToken=/i, '');
            const mm = /^([^\s=]+![^\s=]+)\s*[=:\s]\s*([0-9a-f-]{20,})$/i.exec(v);
            if (!mm) return;
            m.tokenId = idIn.value = mm[1]; m.token = secIn.value = mm[2];
          };
          idIn.addEventListener('input', split); secIn.addEventListener('input', split);
          return el('div', { class: 'grid2' },
            field('Token ID', idIn, 'user@realm!tokenname'),
            field('Secret', secIn, legacy ? 'Saved. Type a new secret only to change it.' : 'The long code shown once when the token was made.'));
        })(),
        field('Only these VMs / LXCs (optional)', inp('only', { placeholder: 'names or IDs: plex, 101, homeassistant' })),
        el('div', { class: 'grid2' },
          toggle('Show nodes', m.nodes !== false, (v) => (m.nodes = v)),
          toggle('Show stopped VMs / LXCs', m.stopped !== false, (v) => (m.stopped = v))));
    } else if (T === 'ha') {
      fields.replaceChildren(
        el('p', { class: 'muted small' }, 'Shows the state of Home Assistant entities, such as a UPS, sensors or switches. Create a token in Home Assistant: your profile → Security → Long-lived access tokens.'),
        el('div', { class: 'grid2' },
          field('Home Assistant address', inp('url', { placeholder: 'http://192.168.1.12:8123' })),
          field('Heading', inp('name', { placeholder: 'Home Assistant' }))),
        field('Long-lived access token', inp('token', { type: 'password', autocomplete: 'off' })),
        field('Entities', area('entities', { placeholder: 'sensor.ups_load\nsensor.ups_battery_charge\nbinary_sensor.front_door' }), 'One per line (Settings → Entities in Home Assistant shows the IDs).'),
        field('Also count as down when the state is (optional)', inp('down', { placeholder: 'off, on_battery' }), '“unavailable” and “unknown” always count as down.'));
    }
  };
  drawFields();
  const test = async (btn) => {
    btn.disabled = true; result.className = 'sv-test small muted'; result.textContent = 'Checking…';
    try {
      const r = await api('POST', `/api/u/${S.slug}/services/test`, m);
      if (r.error) { result.className = 'sv-test small err'; result.textContent = r.error; }
      else {
        result.className = 'sv-test small';
        result.replaceChildren(...(r.rows.length ? r.rows.map((x) => el('div', { class: 'sv', 'data-state': x.state || '' }, el('i', { class: 'dk-dot' }), el('span', { class: 'dk-n' }, x.name), el('span', { class: 'dk-s muted' }, [x.value, x.state === 'down' ? x.detail : x.ms != null ? `${x.ms} ms` : x.detail].filter(Boolean).join(' · ')))) : [el('div', { class: 'muted' }, 'Connected, but nothing matched.')]));
      }
    } catch (e) { result.className = 'sv-test small err'; result.textContent = e.message; }
    btn.disabled = false;
  };
  const md = modal({
    title: isNew ? `Add ${SV_TYPES[m.type][0].toLowerCase() === 'web page' ? 'a check' : SV_TYPES[m.type][0]}` : `Edit ${orig.name || SV_TYPES[orig.type][0]}`,
    body: [fields, toggle('Enabled', m.enabled !== false, (v) => (m.enabled = v)), result],
    actions: [
      el('button', { class: 'btn left', onclick: (e) => test(e.currentTarget) }, 'Test'),
      el('button', { class: 'btn', onclick: () => md.close() }, 'Cancel'),
      el('button', { class: 'btn primary', onclick: () => {
        if (['http', 'tcp', 'ping'].includes(m.type) && !m.target) return toast('Enter what to check', 'warn');
        if (['kuma', 'proxmox', 'ha'].includes(m.type) && !m.url) return toast('Enter the address', 'warn');
        if (['http', 'tcp', 'ping'].includes(m.type) && !m.name) m.name = m.target;
        onSave(m); md.close();
      } }, isNew ? 'Add' : 'Save'),
    ],
  });
}

function stationSection(wx) {
  const st = wx.station;
  const out = el('div', { class: 'small' });
  const reloadSt = () => { save(); reloadWidgets(); };
  const test = async () => {
    out.replaceChildren(el('span', { class: 'muted' }, 'Contacting Ambient Weather…'));
    await new Promise((r) => setTimeout(r, 500)); // let the save land first
    try {
      const r = await api('GET', `/api/u/${S.slug}/station`);
      if (r.error) throw new Error(r.error);
      const pick = r.devices.length > 1 ? field('Stations on this account', select(r.devices.map((d) => [d.mac, `${d.name} — ${d.mac}`]), r.mac, (v) => { st.mac = v; macIn.value = v; reloadSt(); test(); }), 'Pick one to fill in its MAC address.') : null;
      out.replaceChildren(el('div', { class: 'ok' }, `Connected to “${r.name}” — ${r.data.temp}°F, updated ${r.updated ? new Date(r.updated).toLocaleTimeString() : '?'}.`), pick,
        r.coords && (wx.lat == null || !wx.name) ? el('button', { class: 'btn small', onclick: () => { Object.assign(wx, { lat: r.coords.lat, lon: r.coords.lon, name: r.name }); reloadSt(); toast('Forecast location set to the station', 'ok'); } }, 'Use station location for the forecast') : null);
      if (!st.mac) { st.mac = r.mac; macIn.value = r.mac; }
      reloadSt();
    } catch (e) { out.replaceChildren(el('div', { class: 'err' }, e.message)); }
  };
  const fmtMac = (m) => { const h = String(m || '').replace(/[^0-9a-f]/gi, '').toUpperCase(); return h.length === 12 ? h.replace(/(..)(?!$)/g, '$1:') : String(m || '').trim(); };
  const macIn = el('input', { value: st.mac || '', placeholder: '00:0E:C6:20:0F:7B', autocomplete: 'off', spellcheck: false,
    onchange: (e) => { st.mac = fmtMac(e.target.value); e.target.value = st.mac; save(); test(); } });
  return section('Personal weather station',
    el('p', { class: 'muted small' }, 'Show live readings from your Ambient Weather station (the forecast still comes from Open-Meteo). Create both keys at ambientweather.net → Account → API Keys: an “API Key” and an “Application Key”.'),
    toggle('Use my Ambient Weather station', st.enabled, (v) => { st.enabled = v; reloadSt(); render(); }),
    st.enabled ? el('div', {},
      el('div', { class: 'grid2' },
        field('API key', el('input', { type: 'password', autocomplete: 'off', value: st.apiKey, placeholder: 'API key', onchange: (e) => { st.apiKey = e.target.value.trim(); save(); } })),
        field('Application key', el('input', { type: 'password', autocomplete: 'off', value: st.appKey, placeholder: 'Application key', onchange: (e) => { st.appKey = e.target.value.trim(); save(); } }))),
      field('Station MAC address', macIn, 'Which station to show when your account has more than one. Find it on ambientweather.net → Devices, or use Connect & test. Empty = the first station.'),
      toggle('Show indoor temperature', st.showIndoor !== false, (v) => { st.showIndoor = v; save(); render(); reloadWidgets(); }),
      el('button', { class: 'btn small', onclick: test }, 'Connect & test'), out) : null);
}

// ------------------------------------------------------------------ Apps & Docker
function allAppObjs() {
  const out = [];
  for (const it of S.cfg.items) { if (it.type === 'folder') out.push(...it.items); else out.push(it); }
  return out;
}
function apps() {
  const list = el('div', { class: 'dk-add-list' }, el('div', { class: 'muted small' }, 'Loading containers…'));
  const draw = async () => {
    let d;
    try { d = await api('GET', '/api/docker/containers'); } catch (e) { return list.replaceChildren(el('div', { class: 'err small' }, e.message)); }
    if (!d.available) return list.replaceChildren(el('p', { class: 'warn small' }, 'Docker is not connected. Mount /var/run/docker.sock (read-only) into the container.'));
    S.dockerAll = d.containers;
    const linked = new Set(allAppObjs().map((a) => a.container).filter(Boolean));
    list.replaceChildren(
      !d.hostIp ? el('p', { class: 'warn small' }, 'Tip: set HOST_IP in the stack so container links can be built automatically (e.g. http://192.168.1.12:8989).') : null,
      ...d.containers.map((c) => el('div', { class: `dk-add ${c.state}` },
        el('div', { class: 'tile-icon mini-ic' }, iconNode({ name: c.title, icon: c.icon })),
        el('div', { class: 'grow' }, el('b', {}, c.title), el('div', { class: 'muted small' }, `${c.state} · ${c.image}`), c.url ? el('div', { class: 'small' }, c.url) : el('div', { class: 'muted small' }, 'no published web port')),
        linked.has(c.name) ? el('span', { class: 'muted small' }, 'Added ✓') : el('button', { class: 'btn small', onclick: () => {
          S.cfg.items.push({ id: newId(), type: 'app', name: c.title, url: c.url || '', icon: c.icon || '', color: '', description: '', container: c.name, ping: true });
          save(); renderApps(); draw(); toast(`${c.title} added`, 'ok');
        } }, svg(ICONS.plus), 'Add'))));
  };
  draw();
  const addAll = async () => {
    const linked = new Set(allAppObjs().map((a) => a.container).filter(Boolean));
    const add = (S.dockerAll || []).filter((c) => c.url && !linked.has(c.name));
    if (!add.length) return toast('Nothing new with a web port', 'info');
    const folder = { id: newId(), type: 'folder', name: 'Docker', items: add.map((c) => ({ id: newId(), type: 'app', name: c.title, url: c.url, icon: c.icon, color: '', description: '', container: c.name, ping: true })) };
    S.cfg.items.push(folder); save(); renderApps(); draw(); toast(`Added ${add.length} apps in a “Docker” folder`, 'ok');
  };
  const fixIcons = async (btn) => {
    btn.disabled = true;
    let n = 0;
    for (const a of allAppObjs().filter((x) => !x.icon)) {
      try { const r = await api('GET', `/api/icons/guess?name=${encodeURIComponent(a.name)}&url=${encodeURIComponent(a.url)}`); if (r.icon) { a.icon = r.icon; n++; } } catch {}
    }
    save(); renderApps(); btn.disabled = false; toast(`Found ${n} icons`, 'ok');
  };
  const localize = async (btn) => {
    btn.disabled = true;
    let n = 0;
    for (const a of allAppObjs().filter((x) => x.icon && !x.icon.startsWith('/'))) {
      try { a.icon = (await api('POST', '/api/icons/cache', { url: a.icon })).url; n++; } catch {}
    }
    save(); renderApps(); btn.disabled = false; toast(`Saved ${n} icons locally`, 'ok');
  };
  return el('div', {},
    section('Organize',
      el('p', { class: 'muted small' }, 'Tip: hold an app for its menu. Hold and drag to rearrange; drop it on another app to make a folder (like a phone). While editing you can also paste a web address to add it.'),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn small', onclick: () => { S.cfg.items.sort((x, y) => (x.type === y.type ? x.name.localeCompare(y.name) : x.type === 'folder' ? -1 : 1)); S.cfg.items.forEach((f) => f.type === 'folder' && f.items.sort((x, y) => x.name.localeCompare(y.name))); save(); renderApps(); toast('Sorted', 'ok'); } }, 'Sort A–Z'),
        el('button', { class: 'btn small', onclick: (e) => fixIcons(e.currentTarget) }, 'Find missing icons'),
        el('button', { class: 'btn small', onclick: (e) => localize(e.currentTarget) }, 'Store all icons locally'))),
    statusSection(),
    section('Docker containers',
      el('p', { class: 'muted small' }, 'Add running containers as apps. Linked tiles show live container state. Labels jarvis.name / jarvis.url / jarvis.icon on a container override the guesses.'),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn small', onclick: draw }, svg(ICONS.refresh), 'Refresh'), el('button', { class: 'btn small', onclick: addAll }, 'Add all with web ports')),
      list));
}

function statusSection() {
  const a = S.cfg.appearance;
  const list = el('div', { class: 'status-list' });
  const run = async (btn) => {
    btn.disabled = true;
    list.replaceChildren(el('div', { class: 'muted small' }, 'Checking every app from the dashboard server…'));
    let st = {};
    try { st = await api('GET', `/api/u/${S.slug}/status?fresh=1`); } catch (e) { list.replaceChildren(el('div', { class: 'err small' }, e.message)); btn.disabled = false; return; }
    const rows = [];
    for (const app of allAppObjs()) {
      const r = st[app.id] || {};
      if (r.kind === 'link') {
        rows.push({ down: false, checked: false, node: el('div', { class: 'status-row' }, el('i'), el('div', { class: 'grow' }, el('b', {}, app.name), el('div', { class: 'muted small' }, app.url || '')), el('div', { class: 'why muted' }, app.kind === 'link' ? 'website — not checked' : 'website (detected) — not checked')) });
        continue;
      }
      const checked = 'up' in r || r.container;
      const down = r.container ? r.container.state !== 'running' : ('up' in r && !r.up);
      const why = r.container
        ? `container “${r.container.name}” ${r.container.state}${r.container.auto ? ' (matched by name)' : ''}`
        : 'up' in r ? (r.code ? `HTTP ${r.code}${r.ms != null ? ` · ${r.ms} ms` : ''}` : r.error || '') : app.ping === false ? 'check off' : 'no http(s) link';
      rows.push({ down, checked, node: el('div', { class: `status-row ${checked ? (down ? 'down' : 'up') : ''}` },
        el('i'), el('div', { class: 'grow' }, el('b', {}, app.name), el('div', { class: 'muted small' }, app.url || '')),
        el('div', { class: 'why' }, why,
          'up' in r ? el('button', { class: 'btn small', style: { marginLeft: '8px' }, title: 'Treat this as a website: no status dot', onclick: (e) => { app.kind = 'link'; app.ping = false; save(); e.currentTarget.replaceWith(document.createTextNode(' · now a website')); } }, 'It’s a website') : null)) });
    }
    rows.sort((x, y) => y.down - x.down);
    const n = rows.filter((r) => r.down).length;
    list.replaceChildren(el('div', { class: 'small' }, n ? `${n} app(s) look offline from inside the container:` : 'Everything answered ✓'), ...rows.map((r) => r.node));
    btn.disabled = false;
  };
  return section('Online status dots',
    toggle('Show online/offline dots on apps', a.statusDots !== false, (v) => { a.statusDots = v; save(); render(); }),
    el('p', { class: 'muted small' }, 'Apps that match a Docker container (linked in the app editor, or matched by name) use the container’s state. Others are checked over the web from the dashboard container. If a domain like app.example.com works for you but shows red, the container probably can’t resolve it or reach Caddy: set HOST_OVERRIDES=example.com:<Caddy IP> in the stack.'),
    el('button', { class: 'btn small', onclick: (e) => run(e.currentTarget) }, 'Check all apps now'),
    list);
}

// ------------------------------------------------------------------ Import / Backup
function importTab() {
  const opts = { mode: 'append', tagsAsFolders: true, onlyPinned: false, heimdallUrl: '', userId: '' };
  const out = el('div', { class: 'import-out' });
  const mountedBox = el('div', {}, el('div', { class: 'muted small' }, 'Checking for a mounted Heimdall folder…'));
  const run = async (btn, payload) => {
    btn.disabled = true;
    out.replaceChildren(el('div', { class: 'muted small' }, 'Importing and fetching icons… this can take a minute.'));
    try {
      const r = await api('POST', `/api/u/${S.slug}/import/heimdall`, { ...opts, ...payload });
      S.cfg = await api('GET', `/api/u/${S.slug}`);
      render();
      out.replaceChildren(el('div', { class: 'ok small' }, `Found ${r.found} apps (${r.folders} folders), added ${r.added}. ${r.withIcon} have icons.`));
      toast('Heimdall import done', 'ok');
    } catch (e) { out.replaceChildren(el('div', { class: 'err small' }, e.message)); }
    btn.disabled = false;
  };
  api('GET', '/api/heimdall/status').then((st) => {
    if (!st.mounted) return mountedBox.replaceChildren(el('p', { class: 'muted small' }, `Best option: mount your Heimdall config folder at ${st.dir} (read-only) to import with the exact icons — see README.`));
    mountedBox.replaceChildren(
      el('p', { class: 'ok small' }, st.error ? `Found Heimdall at ${st.dir} but could not read it: ${st.error}` : `Found Heimdall data: ${st.items} apps, ${st.tags} tags.`),
      st.users && st.users.length > 1 ? field('Heimdall user', select([['', 'All users'], ...st.users.map((u) => [u.id, u.username])], '', (v) => (opts.userId = v))) : null,
      el('button', { class: 'btn primary', onclick: (e) => run(e.currentTarget, { source: 'mounted' }) }, 'Import from Heimdall folder'));
  }).catch(() => mountedBox.replaceChildren());

  return el('div', {},
    section('Import from Heimdall',
      el('div', { class: 'grid2' },
        field('Mode', select([['append', 'Add to my apps (skip duplicates)'], ['replace', 'Replace all my apps']], opts.mode, (v) => (opts.mode = v))),
        el('div', {}, toggle('Heimdall tags → folders', true, (v) => (opts.tagsAsFolders = v)), toggle('Only pinned items', false, (v) => (opts.onlyPinned = v)))),
      mountedBox,
      el('hr'),
      el('p', { class: 'small' }, 'Or upload the JSON file from Heimdall (Settings → Export / “Export items”).'),
      field('Heimdall address (optional, used to fetch its icons)', el('input', { placeholder: 'http://192.168.1.12:8080', oninput: (e) => (opts.heimdallUrl = e.target.value.trim()) }), 'If Heimdall is still running, its icons are copied from it. Otherwise icons are matched by app name.'),
      el('button', { class: 'btn', onclick: async (e) => {
        const btn = e.currentTarget;
        const [f] = await pickFile('.json,application/json');
        if (f) run(btn, { data: await f.text() });
      } }, svg(ICONS.upload), 'Upload Heimdall JSON'),
      out),
    section('Backup & restore',
      el('p', { class: 'muted small' }, 'Download everything on this page (apps, folders, widgets, look) as a file, or restore one.'),
      el('div', { class: 'btn-row' },
        el('a', { class: 'btn small', href: `/api/u/${S.slug}/export`, download: '' }, 'Download backup'),
        el('button', { class: 'btn small', onclick: async () => {
          const [f] = await pickFile('.json,application/json');
          if (!f) return;
          try {
            const d = JSON.parse(await f.text());
            if (!d.jarvisExport || !Array.isArray(d.items)) throw new Error('Not a dashboard backup file');
            if (!(await confirmBox('Replace this page’s apps and settings with the backup?', 'Restore'))) return;
            for (const k of ['theme', 'appearance', 'widgets', 'items']) if (d[k]) S.cfg[k] = d[k];
            save(); render(); reloadWidgets(); toast('Restored', 'ok');
          } catch (e) { toast(e.message, 'error'); }
        } }, 'Restore backup'))));
}

// ------------------------------------------------------------------ Alerts (push notifications)
const b64ToBytes = (b64) => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
function deviceName() {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? (/mobile/i.test(ua) ? 'Android phone' : 'Android tablet') : /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /windows/i.test(ua) ? 'Windows PC' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux PC' : 'Device';
  const br = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : '';
  return br ? `${os} (${br})` : os;
}
async function currentSub() {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
}

function alerts() {
  const box = el('div', {});
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const deviceBox = el('div', {});
  const othersBox = el('div', { class: 'sv-edit-list' });

  const drawDevice = async () => {
    if (!window.isSecureContext) return deviceBox.replaceChildren(el('p', { class: 'warn small' }, 'Alerts need a secure address. Open the dashboard through your https domain (for example home.koeble.dev), not an IP address.'));
    if (!supported) return deviceBox.replaceChildren(el('p', { class: 'warn small' }, ios && !standalone ? 'On iPhone and iPad, first add the dashboard to your Home Screen (Share → Add to Home Screen), then open it from there to turn on alerts.' : 'This browser can’t receive push alerts.'));
    deviceBox.replaceChildren(el('div', { class: 'muted small' }, 'Checking…'));
    const sub = await currentSub().catch(() => null);
    const me = sub ? await api('POST', `/api/u/${S.slug}/push/me`, { endpoint: sub.endpoint }).catch(() => ({ subscribed: false })) : { subscribed: false };
    if (Notification.permission === 'denied') {
      return deviceBox.replaceChildren(el('p', { class: 'warn small' }, 'Notifications are blocked for this site. Allow them in the browser’s site settings (the icon left of the address, or Android Settings → Apps → Chrome → Notifications), then come back here.'));
    }
    if (!me.subscribed) {
      const name = el('input', { value: deviceName(), placeholder: 'Adam’s phone' });
      return deviceBox.replaceChildren(
        el('p', { class: 'small' }, 'This device doesn’t get alerts yet.'),
        field('Name for this device', name),
        el('button', { class: 'btn primary', onclick: async (e) => {
          const btn = e.currentTarget; btn.disabled = true;
          try {
            if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications weren’t allowed');
            const reg = await navigator.serviceWorker.ready;
            const { publicKey } = await api('GET', '/api/push/key');
            let s2 = await reg.pushManager.getSubscription();
            if (!s2) s2 = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
            await api('POST', `/api/u/${S.slug}/push/subscribe`, { subscription: s2.toJSON(), label: name.value.trim() || deviceName() });
            toast('Alerts turned on for this device', 'ok');
            await api('POST', `/api/u/${S.slug}/push/test`, { endpoint: s2.endpoint }).catch(() => {});
            drawDevice(); drawOthers();
          } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
        } }, svg(ICONS.bell), 'Turn on alerts'));
    }
    const prefs = { ...me.prefs };
    const update = async () => { await api('POST', `/api/u/${S.slug}/push/subscribe`, { subscription: sub.toJSON(), label: me.label, prefs }); toast('Saved', 'ok'); };
    deviceBox.replaceChildren(
      el('p', { class: 'ok small' }, `This device (${me.label}) gets alerts for this page.`),
      toggle('When an app tile goes down', prefs.apps, (v) => { prefs.apps = v; update(); }),
      toggle('When something in the Services widget goes down', prefs.services, (v) => { prefs.services = v; update(); }),
      toggle('When it’s back up', prefs.recovered, (v) => { prefs.recovered = v; update(); }),
      field('Webhook notices (Settings → Widgets → Notices)', select([['important', 'Errors and warnings'], ['errors', 'Errors only'], ['all', 'Everything, including news like downloads'], ['off', 'None']], prefs.notices || 'important', (v) => { prefs.notices = v; update(); })),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn small', onclick: async () => { try { await api('POST', `/api/u/${S.slug}/push/test`, { endpoint: sub.endpoint }); toast('Test alert sent', 'ok'); } catch (e) { toast(e.message, 'error'); } } }, 'Send a test alert'),
        el('button', { class: 'btn small danger', onclick: async () => { await api('POST', `/api/u/${S.slug}/push/unsubscribe`, { endpoint: sub.endpoint }); toast('Alerts turned off for this device', 'ok'); drawDevice(); drawOthers(); } }, 'Turn off')));
  };
  const drawOthers = async () => {
    let list = [];
    try { list = await api('GET', `/api/u/${S.slug}/push/devices`); } catch { return othersBox.replaceChildren(); }
    othersBox.replaceChildren(...(list.length ? list.map((d) => el('div', { class: 'sv-edit' },
      svg(ICONS.bell), el('div', { class: 'grow' }, el('b', {}, d.label), el('div', { class: 'muted small' }, `since ${new Date(d.created).toLocaleDateString()} · ${[d.prefs.apps && 'apps', d.prefs.services && 'services', d.prefs.recovered && 'recoveries', (d.prefs.notices || 'important') !== 'off' && `notices (${{ important: 'errors + warnings', errors: 'errors', all: 'all' }[d.prefs.notices || 'important']})`].filter(Boolean).join(', ') || 'nothing'}`)),
      el('button', { class: 'icon-btn tiny', title: 'Stop alerts to this device', onclick: async () => { await api('DELETE', `/api/u/${S.slug}/push/devices/${d.id}`); drawOthers(); drawDevice(); } }, svg(ICONS.x))))
      : [el('div', { class: 'muted small' }, 'No devices yet.')]));
  };
  drawDevice(); drawOthers();
  box.append(
    section('Alerts on this device', el('p', { class: 'muted small' }, 'Get a notification when an app or service goes down (after it fails two checks in a row, about 2 minutes) and when it’s back, and for webhook notices from your other apps. Alerts reach your phone anywhere, even away from home: they’re delivered through your browser’s push service, and only the name and a short reason are sent.'), deviceBox),
    section('Devices getting alerts for this page', othersBox),
    outgoingSection());
  return box;
}

// ---- Outgoing webhooks: send the same alerts to Discord, Slack, ntfy, Gotify, Telegram, Home Assistant…
const OUT_TYPES = {
  discord: ['Discord', 'Webhook URL', 'https://discord.com/api/webhooks/…', 'In Discord: Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.'],
  slack: ['Slack', 'Webhook URL', 'https://hooks.slack.com/services/…', 'In Slack: create an app with Incoming Webhooks turned on, add one for a channel and copy its URL.'],
  ntfy: ['ntfy', 'Topic URL', 'https://ntfy.sh/my-secret-topic', 'The full address of the topic, on ntfy.sh or your own server. Pick a hard-to-guess topic name on ntfy.sh. Errors arrive as urgent, warnings as high priority.', 'Access token (optional)'],
  gotify: ['Gotify', 'Server URL', 'http://192.168.1.12:8080', 'In Gotify: Apps → Create Application, copy its token.', 'Application token'],
  telegram: ['Telegram', '', '', 'Make a bot with @BotFather and copy its token. Send your bot a message, then open api.telegram.org/bot<token>/getUpdates to find your chat ID (for a group, add the bot and use the negative ID).', 'Bot token'],
  ha: ['Home Assistant', 'Webhook URL', 'http://192.168.1.10:8123/api/webhook/jarvis_alert', 'Make an automation with a Webhook trigger (ID e.g. jarvis_alert) and use the address shown. The data has title, message, level (error, warning, info, ok), source, url and items, e.g. {{ trigger.json.title }}.'],
  json: ['Other (JSON webhook)', 'URL', 'https://example.com/hooks/alerts', 'Gets a POST with JSON: title, message, level, source, page, url, kind, time and items. Or write your own body below.', 'Authorization (optional)'],
};
const NOTICE_LEVELS = [['important', 'Errors and warnings'], ['errors', 'Errors only'], ['all', 'Everything, including news'], ['off', 'None']];
function outSummary(d) {
  const p = d.prefs || {};
  const bits = [p.apps && 'apps', p.services && 'services', p.recovered && 'recoveries', p.notices !== 'off' && `notices: ${(NOTICE_LEVELS.find((x) => x[0] === p.notices) || NOTICE_LEVELS[0])[1].toLowerCase()}`].filter(Boolean);
  return bits.length ? bits.join(', ') : 'nothing';
}
function outgoingSection() {
  const listBox = el('div', { class: 'sv-edit-list' }, el('div', { class: 'muted small' }, 'Loading…'));
  const draw = async () => {
    let list;
    try { list = await api('GET', `/api/u/${S.slug}/hooks-out`); } catch (e) { return listBox.replaceChildren(el('div', { class: 'err small' }, e.message)); }
    listBox.replaceChildren(...(list.length ? list.map((d) => el('div', { class: `sv-edit${d.enabled ? '' : ' off'}` },
      el('span', { class: 'sv-type' }, OUT_TYPES[d.type][0]),
      el('div', { class: 'grow' }, el('b', {}, d.name),
        el('div', { class: 'muted small' }, outSummary(d)),
        d.last ? el('div', { class: `small ${d.last.ok ? 'ok' : 'err'}` }, `${d.last.ok ? 'Last sent' : 'Last try failed'} ${new Date(d.last.at).toLocaleString()}${d.last.ok ? '' : `: ${d.last.error || ''}`}`) : null),
      el('button', { class: 'btn small', onclick: () => editOutgoing(d, draw) }, 'Edit'),
      el('button', { class: 'icon-btn tiny', title: 'Delete', onclick: async () => { if (!(await confirmBox(`Stop sending alerts to “${d.name}”?`, 'Delete'))) return; await api('DELETE', `/api/u/${S.slug}/hooks-out/${d.id}`); draw(); } }, svg(ICONS.x))))
      : [el('div', { class: 'muted small' }, 'Nothing yet.')]));
  };
  draw();
  return section('Send to other apps',
    el('p', { class: 'muted small' }, 'Send the same alerts to Discord, Slack, ntfy, Gotify, Telegram, Home Assistant or any webhook: apps and services going down and coming back, and webhook notices (Settings → Widgets → Notices). Each destination picks what it gets. They’re sent from the dashboard’s server, so it works whether or not a browser is open.'),
    listBox,
    el('div', { class: 'btn-row' }, ...Object.entries(OUT_TYPES).map(([k, v]) => el('button', { class: 'btn small', onclick: () => editOutgoing({ type: k, prefs: { apps: true, services: true, recovered: true, notices: 'important' }, quiet: true, enabled: true }, draw) }, svg(ICONS.plus), v[0]))));
}
function editOutgoing(orig, onDone) {
  const d = JSON.parse(JSON.stringify(orig));
  d.prefs = { apps: true, services: true, recovered: true, notices: 'important', ...(d.prefs || {}) };
  const T = OUT_TYPES[d.type];
  const isNew = !d.id;
  const inp = (key, attrs = {}) => el('input', { value: d[key] || '', oninput: (e) => (d[key] = e.target.value.trim()), autocapitalize: 'off', spellcheck: 'false', ...attrs });
  const result = el('div', { class: 'small' });
  const body = el('div', { class: 'form' },
    el('p', { class: 'muted small' }, T[3]),
    field('Name', inp('name', { placeholder: T[0] })),
    T[1] ? field(T[1], inp('url', { placeholder: T[2], inputmode: 'url' })) : null,
    T[4] ? field(T[4], inp('token', { type: 'password', autocomplete: 'off', placeholder: d.token === '•' ? 'Saved (type to replace)' : d.type === 'json' ? 'Bearer … or Basic …' : '' }),
      d.token === '•' ? 'Leave as it is to keep the saved one.' : null) : null,
    d.type === 'telegram' ? field('Chat ID', inp('chatId', { placeholder: '123456789' })) : null,
    d.type === 'json' ? field('Custom body (optional)', el('textarea', { rows: 4, placeholder: '{"text": "{{emoji}} {{title}}: {{message}}"}', oninput: (e) => (d.template = e.target.value), spellcheck: 'false' }, d.template || ''),
      'Placeholders: {{title}} {{message}} {{level}} {{source}} {{url}} {{page}} {{time}} {{emoji}}. Starting with { or [ sends JSON (values are escaped); anything else is sent as text.') : null,
    el('h4', { class: 'sub-h' }, 'What to send'),
    toggle('When an app tile goes down', d.prefs.apps, (v) => (d.prefs.apps = v)),
    toggle('When something in the Services widget goes down', d.prefs.services, (v) => (d.prefs.services = v)),
    toggle('When it’s back up / resolved', d.prefs.recovered, (v) => (d.prefs.recovered = v)),
    field('Webhook notices', select(NOTICE_LEVELS, d.prefs.notices, (v) => (d.prefs.notices = v))),
    toggle('Follow quiet hours (only errors then)', d.quiet !== false, (v) => (d.quiet = v)),
    toggle('On', d.enabled !== false, (v) => (d.enabled = v)),
    el('div', { class: 'inline' }, el('button', { class: 'btn small', onclick: async (e) => {
      const btn = e.currentTarget; btn.disabled = true; result.className = 'small muted'; result.textContent = 'Sending…';
      try { const r = await api('POST', `/api/u/${S.slug}/hooks-out-test`, d); result.className = `small ${r.ok ? 'ok' : 'err'}`; result.textContent = r.ok ? 'Sent ✓ — check it arrived' : `Failed: ${r.error}`; }
      catch (err) { result.className = 'small err'; result.textContent = err.message; }
      btn.disabled = false;
    } }, 'Send a test'), result));
  const m = modal({
    title: isNew ? `Send alerts to ${T[0]}` : `Edit ${d.name || T[0]}`, body,
    actions: [
      el('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
      el('button', { class: 'btn primary', onclick: async () => {
        try {
          await api(isNew ? 'POST' : 'PUT', `/api/u/${S.slug}/hooks-out${isNew ? '' : `/${d.id}`}`, d);
          toast(isNew ? `Alerts will go to ${d.name || T[0]}` : 'Saved', 'ok'); m.close(); onDone();
        } catch (e) { toast(e.message, 'error'); }
      } }, isNew ? 'Add' : 'Save'),
    ],
  });
}

// ------------------------------------------------------------------ Security
function account() {
  const pw1 = el('input', { type: 'password', placeholder: 'New password', autocomplete: 'new-password' });
  const pw2 = el('input', { type: 'password', placeholder: 'Repeat password', autocomplete: 'new-password' });
  const me = S.me;
  return el('div', {},
    S.info.trusted ? section('Trusted network',
      el('p', { class: 'ok small' }, `Your address (${S.info.clientIp}) is in TRUSTED_NETWORKS, so you can edit every page without a password.`)) : null,
    section('Who can edit this page',
      !S.info.trusted ? el('p', { class: 'muted small' }, `Tip: set TRUSTED_NETWORKS in the stack (e.g. 192.168.0.0/16,100.64.0.0/10 for LAN + Tailscale) to skip passwords at home. Your address right now: ${S.info.clientIp}.`) : null,
      el('p', { class: 'muted small' }, me.adminConfigured
        ? 'The admin password (ADMIN_PASSWORD) can always edit. Give this page its own password so its owner can edit it too.'
        : 'No ADMIN_PASSWORD is set, so pages without a password can be edited by anyone who can open them. Set ADMIN_PASSWORD in the stack if this is reachable from the internet.'),
      el('p', { class: 'small' }, me.hasPassword ? 'This page has its own password.' : 'This page has no password of its own.'),
      field('Page password', el('div', { class: 'stack' }, pw1, pw2)),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn primary small', onclick: async () => {
          if (!pw1.value || pw1.value !== pw2.value) return toast('Passwords are empty or do not match', 'warn');
          await api('POST', `/api/u/${S.slug}/password`, { password: pw1.value });
          S.me = await api('GET', `/api/u/${S.slug}/me`); S.cfg.hasPassword = true; toast('Password set', 'ok'); drawTab();
        } }, 'Set password'),
        me.hasPassword ? el('button', { class: 'btn small danger', onclick: async () => {
          if (!(await confirmBox('Remove this page’s password?', 'Remove'))) return;
          await api('POST', `/api/u/${S.slug}/password`, { password: '' });
          S.me = await api('GET', `/api/u/${S.slug}/me`); S.cfg.private = false; toast('Password removed', 'ok'); drawTab();
        } }, 'Remove password') : null)),
    section('Privacy',
      toggle('Private page (password needed to even view it)', S.cfg.private, (v) => {
        if (v && !me.hasPassword && !me.adminConfigured) { toast('Set a page password or ADMIN_PASSWORD first', 'warn'); drawTab(); return; }
        S.cfg.private = v; save();
      })),
    section('Session',
      el('button', { class: 'btn small', onclick: async () => { await api('POST', '/api/logout'); await clearOfflineCache(); location.reload(); } }, svg(ICONS.logout), 'Log out')));
}

// ------------------------------------------------------------------ Pages (admin)
function pages() {
  if (!S.me.isAdmin) {
    return el('div', {}, section('Pages', el('p', { class: 'muted small' }, 'Log in with the admin password to add or remove pages.'),
      el('button', { class: 'btn small', onclick: loginModal }, svg(ICONS.lock), 'Admin log in')));
  }
  const listBox = el('div', { class: 'page-list' });
  const draw = async () => {
    const info = await api('GET', '/api/info');
    listBox.replaceChildren(...info.users.map((u) => el('div', { class: 'page-row' },
      el('a', { href: `/${u.slug}`, class: 'grow' }, el('b', {}, u.name), el('span', { class: 'muted small' }, `  /${u.slug} · ${u.theme}${u.private ? ' · private' : ''}`)),
      el('button', { class: 'btn small', onclick: async () => {
        const ns = prompt(`New address for ${u.name} (letters, numbers, dashes):`, u.slug);
        if (!ns || ns === u.slug) return;
        try { await api('POST', `/api/users/${u.slug}/rename`, { slug: ns }); if (u.slug === S.slug) location.href = `/${ns}`; else draw(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Change address'),
      el('button', { class: 'btn small danger', onclick: async () => {
        if (!(await confirmBox(`Delete the page “${u.name}” (/${u.slug}) and all its pictures?`))) return;
        await api('DELETE', `/api/users/${u.slug}`);
        if (u.slug === S.slug) location.href = '/'; else draw();
      } }, 'Delete'))));
  };
  draw();
  const n = { slug: '', name: '', theme: 'floral', cloneFrom: '', password: '' };
  return el('div', {},
    section('All pages', listBox),
    section('Add a page',
      el('div', { class: 'grid2' },
        field('Address', el('input', { placeholder: 'wife', oninput: (e) => (n.slug = e.target.value.toLowerCase()) }), `${location.host}/<address>`),
        field('Name', el('input', { placeholder: 'Sarah', oninput: (e) => (n.name = e.target.value) }))),
      el('div', { class: 'grid2' },
        field('Theme', select(S.info.themes.map((t) => [t, (THEME_INFO[t] || [t])[0]]), n.theme, (v) => (n.theme = v))),
        field('Copy apps from', select([['', '— Start empty —'], ...S.info.users.map((u) => [u.slug, u.name])], '', (v) => (n.cloneFrom = v)))),
      field('Page password (optional)', el('input', { type: 'password', autocomplete: 'new-password', oninput: (e) => (n.password = e.target.value) })),
      el('button', { class: 'btn primary', onclick: async () => {
        try { await api('POST', '/api/users', n); toast(`Created /${n.slug}`, 'ok'); S.info = await api('GET', '/api/info'); drawTab(); } catch (e) { toast(e.message, 'error'); }
      } }, svg(ICONS.plus), 'Create page')));
}
