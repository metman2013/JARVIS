import { $, $$, el, svg, api, iconSrc, safeUrl, fmtBytes, fmtUptime, debounce, newId, toast, modal, confirmBox, field, toggle, select, pickFile, ICONS, weatherInfo, popover, announce, applyReduceMotion, registerApp, isOffline, isInstalled, canInstall, installApp, clearOfflineCache } from './common.js';
import { openSettings, searchSettings } from './settings.js';
import { shouldRunWizard, runWizard } from './wizard.js';
import { currentLook, customCss, barColor } from './themes.js';
import { assistantOn, assistantName, openAssistant, refreshAssistant } from './assistant.js';

const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean)[0] || '');
export const S = {
  slug, cfg: null, me: null, info: null, editing: false, status: {}, drag: null,
  weather: null, calendar: null, stats: null, docker: null, services: null, svcHealth: null, cal: { offset: 0, day: null }, timers: [],
};

// ------------------------------------------------------------------ boot
async function boot() {
  try {
    [S.me, S.info] = await Promise.all([api('GET', `/api/u/${slug}/me`), api('GET', '/api/info')]);
  } catch (e) {
    document.body.classList.remove('loading');
    const lost = !e.status; // no answer at all (offline, Tailscale off) vs. a real "no such page"
    $('#app').replaceChildren(el('div', { class: 'center-msg' },
      el('h1', {}, lost ? 'Can’t reach the dashboard' : 'Page not found'),
      lost ? el('p', { class: 'muted' }, 'Check that you’re on the home network or Tailscale is connected.') : null,
      lost ? el('button', { class: 'btn primary', onclick: () => location.reload() }, 'Try again') : el('a', { href: '/' }, 'Back to all pages')));
    return;
  }
  if (!S.me.canView) {
    applyTheme({ theme: S.me.theme, appearance: {} });
    document.body.classList.remove('loading');
    return loginScreen();
  }
  S.cfg = await api('GET', `/api/u/${slug}`);
  applyTheme(S.cfg);
  render();
  bootSequence();
  startTimers();
  document.body.classList.remove('loading');
  if (shouldRunWizard()) setTimeout(runWizard, 700);
  else if (S.me.promptPassword) setTimeout(firstPasswordPrompt, 600);
  // Home-screen shortcuts: ?edit=1 / ?settings=1
  const q = new URLSearchParams(location.search);
  if (q.has('edit') && S.me.canEdit && !S.editing) toggleEdit();
  if (q.has('settings') && S.me.canEdit) openSettings();
  if (q.has('notice')) showNotice(q.get('notice'));
  if (q.has('edit') || q.has('settings') || q.has('app') || q.has('notice')) history.replaceState(null, '', location.pathname);
}
registerApp();
// Offline banner: shown while answers come from the saved copy
window.addEventListener('jarvis-offline', () => renderOfflineBar());
window.addEventListener('online', () => { reloadWidgets(); });
function renderOfflineBar() {
  let bar = $('#offline-bar');
  if (!isOffline()) { if (bar) bar.remove(); return; }
  if (bar) return;
  bar = el('div', { id: 'offline-bar', class: 'offline-bar', role: 'status' },
    el('span', {}, 'Offline — showing the last saved view. Connect to home Wi-Fi or Tailscale to update.'),
    el('button', { class: 'btn small', onclick: () => location.reload() }, 'Retry'));
  document.body.append(bar);
}

// First visit to a page with no password (PAGE_PASSWORD_PROMPT=true): ask its owner to lock it.
function firstPasswordPrompt() {
  const pw = el('input', { type: 'password', placeholder: 'New password', autocomplete: 'new-password' });
  const pw2 = el('input', { type: 'password', placeholder: 'Type it again', autocomplete: 'new-password' });
  let priv = false;
  const go = async () => {
    if (pw.value.length < 4) return toast('Use at least 4 characters', 'warn');
    if (pw.value !== pw2.value) { toast('The passwords don’t match', 'warn'); return pw2.select(); }
    try {
      await api('POST', `/api/u/${slug}/password`, { password: pw.value });
      if (priv) { await api('PUT', `/api/u/${slug}`, { private: true }); S.cfg.private = true; }
      Object.assign(S.me, { hasPassword: true, loggedIn: true, promptPassword: false });
      toast('Page locked — only you can change it now', 'ok'); m.close();
    } catch (e) { toast(e.message, 'error'); }
  };
  pw2.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  const m = modal({
    title: `Lock ${S.me.name}’s page`, className: 'small',
    body: [
      el('p', { class: 'muted' }, 'This page has no password yet, so anyone who opens it can change it. Create one now. You’ll use it with the 🔒 button to make changes, and you can change it later in Settings → Account.'),
      el('div', { style: { display: 'grid', gap: '10px', margin: '12px 0' } }, pw, pw2),
      toggle('Private: also need the password just to view this page', false, (v) => (priv = v)),
    ],
    actions: [
      el('button', { class: 'btn', onclick: () => m.close() }, 'Not now'),
      el('button', { class: 'btn primary', onclick: go }, 'Set password'),
    ],
  });
}

function loginScreen() {
  const pw = el('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
  const go = async (e) => {
    e && e.preventDefault();
    try { await api('POST', '/api/login', { slug, password: pw.value }); location.reload(); } catch (err) { toast(err.message, 'error'); pw.select(); }
  };
  $('#app').replaceChildren(el('div', { class: 'center-msg' },
    el('form', { class: 'panel login-card', onsubmit: go },
      el('div', { class: 'login-lock' }, svg(ICONS.lock)),
      el('h1', {}, S.me.name), el('p', { class: 'muted' }, 'This page is private.'),
      pw, el('button', { class: 'btn primary', type: 'submit' }, 'Unlock'))));
  pw.focus();
}

export function applyTheme(cfg) {
  const a = cfg.appearance || {};
  const look = currentLook(cfg, S.info && S.info.savedThemes, sunTimes());
  S.look = look;
  const href = `/themes/${encodeURIComponent(look.theme || 'midnight')}.css`;
  if ($('#theme-css').getAttribute('href') !== href) $('#theme-css').href = href;
  document.body.className = `theme-${look.theme} tiles-${a.tileStyle || 'phone'}${S.editing ? ' editing' : ''}${a.showLabels === false ? ' no-labels' : ''}${look.night ? ' is-night' : ''}`;
  $('#theme-vars').textContent = customCss(look.theme, look.custom);
  document.documentElement.style.setProperty('--icon', `${a.iconSize || 64}px`);
  document.documentElement.style.setProperty('--bg-dim', a.bgDim ?? 0.35);
  document.documentElement.style.setProperty('--bg-blur', `${a.bgBlur || 0}px`);
  $('#custom-css').textContent = a.customCss || '';
  document.title = a.title || cfg.name || 'Dashboard';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = barColor(look);
  setBackground(cfg);
}
// Today's sunrise and sunset from the weather forecast, if it has loaded
function sunTimes() {
  const d = S.weather && S.weather.daily && S.weather.daily[0];
  return d ? { sunrise: d.sunrise, sunset: d.sunset } : null;
}
// Day/night switching: look again every minute, when the weather arrives and when the device's dark mode changes
let lookKey = '';
export function checkLook() {
  if (!S.cfg) return;
  const l = currentLook(S.cfg, S.info && S.info.savedThemes, sunTimes());
  const k = JSON.stringify(l);
  if (k !== lookKey) { lookKey = k; if (S.look && JSON.stringify(S.look) !== k) applyTheme(S.cfg); }
}
setInterval(checkLook, 60 * 1000);
if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', checkLook);

let bgIndex = -1, bgLayer = 0, bgTimer = null;
function setBackground(cfg) {
  const list = (cfg.appearance && cfg.appearance.backgrounds) || [];
  const layers = $$('#bg .bg-layer');
  clearInterval(bgTimer);
  document.body.classList.toggle('has-bg', list.length > 0);
  if (!list.length) { layers.forEach((l) => (l.style.backgroundImage = '')); return; }
  const show = (i) => {
    bgIndex = i % list.length;
    const next = layers[bgLayer ^ 1];
    const img = new Image();
    img.onload = () => {
      next.style.backgroundImage = `url(${JSON.stringify(list[bgIndex])})`;
      next.classList.add('on'); layers[bgLayer].classList.remove('on'); bgLayer ^= 1;
    };
    img.src = list[bgIndex];
  };
  const mins = +cfg.appearance.bgRotateMinutes || 0;
  show(list.length > 1 ? Math.floor(Math.random() * list.length) : 0);
  if (mins > 0 && list.length > 1) bgTimer = setInterval(() => show(bgIndex + 1), mins * 60000);
}

// ------------------------------------------------------------------ save
let saveState = null;
const doSave = debounce(async () => {
  const { slug: _s, hasPassword, updatedAt, ...body } = S.cfg;
  try {
    await api('PUT', `/api/u/${slug}`, body);
    setSaved('saved');
  } catch (e) {
    setSaved('error');
    toast(`Save failed: ${e.message}`, 'error');
  }
}, 400);
export function save() { setSaved('saving'); doSave(); }
function setSaved(state) {
  saveState = state;
  const b = $('#save-ind');
  if (b) { b.dataset.state = state; b.textContent = state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : 'Not saved!'; }
}

// ------------------------------------------------------------------ render
export function render() {
  const cfg = S.cfg, a = cfg.appearance, w = cfg.widgets;
  applyTheme(cfg);
  refreshAssistant();
  const left = [], right = [];
  const place = (key, node) => (w[key].side === 'right' ? right : left).push(node);
  if (w.weather.enabled) place('weather', panel('weather', 'Weather', weatherBody()));
  if (w.stats.enabled && (w.stats.public || S.me.canEdit)) place('stats', panel('stats', 'System', statsBody()));
  if (w.calendar.enabled) place('calendar', panel('calendar', 'Calendar', calendarBody()));
  if (w.docker.enabled && (w.docker.public || S.me.canEdit)) place('docker', panel('docker', 'Containers', dockerBody()));
  if (w.services && w.services.enabled) place('services', panel('services', w.services.title || 'Services', el('div', { class: 'sv-body' }, loadingNode())));
  if (w.notices && w.notices.enabled) place('notices', panel('notices', w.notices.title || 'Notices', el('div', { class: 'nt-body' }, loadingNode())));
  const hm = w.ham || {};
  if (hm.enabled && hm.panel !== false) place('ham', panel('ham', hm.title || 'Amateur Radio', el('div', { class: 'hr-body' }, loadingNode())));

  // Widgets keep the order they were dragged into (Settings keeps the column)
  const order = Array.isArray(a.widgetOrder) ? a.widgetOrder : [];
  const rank = (n) => { const i = order.indexOf(n.id.replace(/^w-/, '')); return i < 0 ? 999 : i; };
  for (const col of [left, right]) col.sort((x, y) => rank(x) - rank(y));
  const dragCols = S.editing && S.me.canEdit && !window.matchMedia('(max-width: 720px)').matches;
  const colNode = (side, list) => (list.length || dragCols
    ? el('aside', { class: `col col-${side}${list.length ? '' : ' col-empty'}`, 'data-side': side, 'aria-label': side === 'left' ? 'Widgets, left column' : 'Widgets, right column' }, list.length ? list : el('div', { class: 'col-drop muted small' }, 'Drag a widget here'),
      dragCols && list.length ? el('div', { class: 'col-resize', 'aria-hidden': 'true', title: 'Drag to change the column width · double-click for automatic', onpointerdown: (e) => colResize(e, side), ondblclick: () => { if (a.colWidth) delete a.colWidth[side]; save(); render(); } }) : null)
    : null);
  const cw = a.colWidth || {};

  const tabs = a.phoneLayout !== 'scroll';
  document.body.classList.toggle('phone-tabs', tabs && (left.length + right.length) > 0);
  const hasL = left.length || dragCols, hasR = right.length || dragCols;
  const layout = el('main', { id: 'main', tabindex: '-1', class: `layout${hasL ? '' : ' no-left'}${hasR ? '' : ' no-right'}${dragCols ? ' widget-drag' : ''}`, 'data-view': 'home',
    style: [cw.left ? `--cl: ${cw.left}px` : '', cw.right ? `--cr: ${cw.right}px` : ''].filter(Boolean).join('; ') || null },
    colNode('left', left),
    el('section', { class: 'center' }, el('div', { class: 'hero-row' }, hero(), S.cfg.appearance.briefing !== false ? el('div', { class: 'briefing', id: 'briefing' }) : null), el('div', { id: 'suggest' }), el('div', { class: 'apps-grid', id: 'apps' })),
    colNode('right', right));

  const shown = [...left, ...right].map((n) => n.id.replace(/^w-/, ''));
  $('#app').replaceChildren(...[topbar(), hamTickerBar(), layout, statusbar(), tabs ? phoneNav(shown) : null].filter(Boolean));
  setView(validView(sessionStorage.getItem(`view:${slug}`)), false);
  renderApps();
  renderWeather(); renderStats(); renderCalendar(); renderDocker(); renderNotices(); renderHam(); applyStatus(); tickClock();
}

function topbar() {
  const a = S.cfg.appearance;
  const canEdit = S.me.canEdit;
  return el('header', { class: 'topbar' },
    el('div', { class: 'brand' },
      el('div', { class: 'brand-title', role: 'heading', 'aria-level': '1' }, a.title || S.cfg.name),
      a.subtitle ? el('div', { class: 'brand-sub' }, a.subtitle) : null),
    S.cfg.widgets.search.enabled ? searchBox() : el('div'),
    el('div', { class: 'top-actions' },
      !S.editing && S.cfg.appearance.statusDots !== false ? el('button', { class: 'sb-status top-status', type: 'button', hidden: true, onclick: (e) => showDownList(e.currentTarget) },
        el('span', { class: 'ts-long' }), el('span', { class: 'ts-short' })) : null,
      !S.editing && assistantOn() ? el('button', { class: 'icon-btn ai-open', title: `Ask ${assistantName()}  (Ctrl+J)`, onclick: () => openAssistant() }, svg(ICONS.chat)) : null,
      S.editing ? el('span', { id: 'save-ind', class: 'save-ind', 'data-state': saveState || 'saved' }, saveState === 'error' ? 'Not saved!' : 'Saved') : null,
      S.editing ? el('button', { class: 'btn small add-b', title: 'Add app', onclick: () => editApp(null) }, svg(ICONS.plus), el('span', { class: 'lbl' }, 'App')) : null,
      S.editing ? el('button', { class: 'btn small add-b', title: 'Add folder', onclick: addFolder }, svg(ICONS.folder), el('span', { class: 'lbl' }, 'Folder')) : null,
      canEdit ? el('button', { class: `icon-btn${S.editing ? ' active' : ''}`, title: S.editing ? 'Done editing' : 'Edit dashboard', onclick: toggleEdit }, svg(S.editing ? ICONS.check : ICONS.edit)) : null,
      canEdit ? el('button', { class: 'icon-btn', title: 'Settings', onclick: () => openSettings() }, svg(ICONS.gear)) : null,
      !canEdit ? el('button', { class: 'icon-btn', title: 'Log in to edit', onclick: loginModal }, svg(ICONS.lock)) : null,
      profileButton()));
}

// ---- profile switcher: avatar of the current page, opens a menu of all pages
const initial = (u) => (u.name || u.slug || '?').trim().slice(0, 1).toUpperCase();
const avatar = (u, cls = '') => el('span', { class: `pav t-${u.theme} ${cls}`, 'aria-hidden': 'true' }, initial(u));
function profileButton() {
  const me = { name: S.cfg.name, slug, theme: S.cfg.theme };
  const btn = el('button', { class: 'profile-btn', title: `${S.cfg.name} — switch profile`, 'aria-label': `${S.cfg.name}: switch profile`, 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, avatar(me));
  btn.addEventListener('click', (e) => { e.stopPropagation(); toggleProfileMenu(btn); });
  return el('div', { class: 'profile-wrap' }, btn);
}
function toggleProfileMenu(btn) {
  const existing = $('.profile-menu');
  if (existing) { existing.__close(); return; }
  const users = (S.info && S.info.users) || [];
  const rm = document.documentElement.classList.contains('reduce-motion');
  const menu = el('div', { class: 'profile-menu panel', role: 'menu', 'aria-label': 'Profiles' },
    el('div', { class: 'pm-h muted small', role: 'presentation' }, 'Switch profile'),
    users.map((u) => el('a', { class: `pm-item${u.slug === slug ? ' current' : ''}`, href: `/${u.slug}`, role: 'menuitem', 'aria-current': u.slug === slug ? 'page' : null },
      avatar(u, 'small'), el('span', { class: 'grow' }, el('b', {}, u.name), el('span', { class: 'muted small' }, ` /${u.slug}`)),
      u.private ? el('span', { class: 'sr-only' }, ', private') : null,
      u.private ? svg(ICONS.lock) : null, u.slug === slug ? svg(ICONS.check) : null)),
    el('a', { class: 'pm-item pm-all', href: '/', role: 'menuitem' }, svg(ICONS.grid), el('span', {}, 'All profiles')),
    el('button', { class: 'pm-item pm-all', role: 'menuitemcheckbox', 'aria-checked': rm ? 'true' : 'false', onclick: () => {
      localStorage.setItem('reduce-motion', rm ? 'off' : 'on'); applyReduceMotion(); close(true); render();
      toast(rm ? 'Animations on for this device' : 'Animations reduced on this device', 'ok');
    } }, svg(ICONS.pulse), el('span', {}, 'Reduce motion'), rm ? svg(ICONS.check) : null),
    !isInstalled() ? el('button', { class: 'pm-item pm-all', role: 'menuitem', onclick: () => { close(); installPrompt(); } }, svg(ICONS.install), el('span', {}, 'Install as app')) : null);
  btn.parentElement.append(menu);
  btn.setAttribute('aria-expanded', 'true');
  const items = () => [...menu.querySelectorAll('.pm-item')];
  const close = (refocus) => {
    menu.remove(); btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', off); document.removeEventListener('keydown', esc);
    if (refocus) { const b = $('.profile-btn'); if (b) b.focus(); }
  };
  menu.__close = () => close(false);
  const off = (e) => { if (!menu.contains(e.target)) close(false); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(true); } };
  menu.addEventListener('keydown', (e) => {
    const l = items(), i = l.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); l[(i + (e.key === 'ArrowDown' ? 1 : l.length - 1)) % l.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); l[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); l[l.length - 1].focus(); }
    else if (e.key === 'Tab') close(false);
  });
  setTimeout(() => { document.addEventListener('click', off); document.addEventListener('keydown', esc); (menu.querySelector('.pm-item.current') || items()[0]).focus(); }, 0);
}

// Install as an app: Chrome gives us a prompt; otherwise explain the browser menu route.
export async function installPrompt() {
  if (canInstall()) { if (await installApp()) toast('Installed — look for it on your home screen', 'ok'); return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  modal({
    title: 'Install as an app', className: 'small',
    body: [
      el('p', {}, ios
        ? 'In Safari, tap the Share button, then “Add to Home Screen”.'
        : 'Open your browser menu (⋮) and choose “Install app” or “Add to Home screen”. On a computer, use the install icon at the right of the address bar.'),
      window.isSecureContext ? null : el('p', { class: 'warn small' }, 'Installing needs a secure (https://) address. Open the dashboard through your https domain (for example home.koeble.dev), not an IP address.'),
      el('p', { class: 'muted small' }, 'The app opens full screen with its own icon, shows the last saved view when you’re away from home, and can send you alerts when something goes down.'),
    ],
  });
}

export function loginModal() {
  const pw = el('input', { type: 'password', placeholder: S.me.hasPassword ? 'Page or admin password' : 'Admin password', autocomplete: 'current-password' });
  const go = async () => {
    try { await api('POST', '/api/login', { slug, password: pw.value }); m.close(); S.me = await api('GET', `/api/u/${slug}/me`); S.cfg = await api('GET', `/api/u/${slug}`); render(); toast('Unlocked', 'ok'); } catch (e) { toast(e.message, 'error'); pw.select(); }
  };
  pw.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  const m = modal({ title: 'Log in to edit', className: 'small', body: [pw], actions: [el('button', { class: 'btn primary', onclick: go }, 'Log in')] });
}

function toggleEdit() {
  S.editing = !S.editing;
  if (S.editing) loadDockerList();
  render();
}

// While editing, a click on empty space (anything that isn't a tile or a control) or Esc means "done".
const INTERACTIVE = '.tile, button, a, input, select, textarea, label, .topbar, .widget, .modal-wrap, .drawer-wrap, .profile-menu, .toast, .drag-ghost';
document.addEventListener('click', (e) => {
  if (!S.editing || suppressClick || document.querySelector('.modal-wrap.open, .drawer-wrap.open')) return;
  if (e.target.closest(INTERACTIVE)) return;
  toggleEdit();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.editing && !document.querySelector('.modal-wrap.open, .drawer-wrap.open')) toggleEdit();
});

// ------------------------------------------------------------------ search
const ENGINES = {
  google: 'https://www.google.com/search?q=', ddg: 'https://duckduckgo.com/?q=', bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=', startpage: 'https://www.startpage.com/do/search?q=', youtube: 'https://www.youtube.com/results?search_query=',
};
function allApps() {
  const out = [];
  for (const it of S.cfg.items) { if (it.type === 'folder') (it.items || []).forEach((a) => out.push({ ...a, folder: it.name })); else out.push(it); }
  return out;
}
function searchBox() {
  const s = S.cfg.widgets.search;
  const input = el('input', { type: 'search', placeholder: 'Search apps, settings or the web…  ( / )', autocomplete: 'off', spellcheck: 'false' });
  const list = el('div', { class: 'search-results' });
  let sel = 0, results = [];
  const web = (q) => (s.engine === 'custom' && s.customUrl ? (s.customUrl.includes('%s') ? s.customUrl.replace('%s', encodeURIComponent(q)) : s.customUrl + encodeURIComponent(q)) : (ENGINES[s.engine] || ENGINES.google) + encodeURIComponent(q));
  const done = () => { input.value = ''; draw(); input.blur(); };
  const draw = () => {
    const raw = input.value.trim(), q = raw.toLowerCase();
    if (!q) { list.replaceChildren(); list.classList.remove('open'); return; }
    const apps = allApps().filter((a) => a.name.toLowerCase().includes(q) || (a.url || '').toLowerCase().includes(q) || (a.description || '').toLowerCase().includes(q)).slice(0, 6);
    apps.sort((x, y) => (y.name.toLowerCase().startsWith(q) ? 1 : 0) - (x.name.toLowerCase().startsWith(q) ? 1 : 0));
    const cmds = commands(raw).slice(0, apps.length ? 4 : 6);
    // A pasted address with no matching app: offer to add it first
    results = looksLikeUrl(raw) && !apps.length ? [...cmds, ...apps] : [...apps, ...cmds];
    results.push({ web: true, name: `Search the web for “${raw}”`, url: web(raw) });
    sel = Math.min(sel, results.length - 1);
    list.replaceChildren(...results.map((r, i) => el('a', {
      class: `sr${i === sel ? ' sel' : ''}${r.run ? ' sr-cmd' : ''}`, href: r.run ? '#' : safeUrl(r.url), target: r.run ? null : S.cfg.appearance.openInNewTab ? '_blank' : null, rel: 'noopener',
      onmousedown: r.run ? (e) => e.preventDefault() : null,
      onclick: r.run ? (e) => { e.preventDefault(); done(); r.run(); } : null,
    },
      el('span', { class: 'sr-icon' }, r.web ? svg(ICONS.search) : r.run ? svg(r.icon || ICONS.bolt) : iconNode(r)),
      el('span', { class: 'sr-name' }, r.name), r.folder ? el('span', { class: 'sr-folder' }, r.folder) : r.hint ? el('span', { class: 'sr-folder' }, r.hint) : null)));
    list.classList.add('open');
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, results.length - 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && input.value.trim()) {
      const r = results[sel];
      if (r && r.run) { done(); r.run(); }
      else { if (r) window.open(safeUrl(r.url), S.cfg.appearance.openInNewTab || r.web ? '_blank' : '_self', 'noopener'); input.value = ''; draw(); }
    }
    else if (e.key === 'Escape') { input.value = ''; draw(); input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(() => list.classList.remove('open'), 200));
  input.addEventListener('focus', draw);
  return el('div', { class: 'search' }, el('span', { class: 'search-ic' }, svg(ICONS.search)), input, list);
}
// The search box doubles as a command bar: actions and settings that match what was typed.
function commands(raw) {
  const q = raw.toLowerCase(), w = q.split(/\s+/).filter(Boolean);
  const edit = S.me.canEdit;
  const ensureEdit = () => { if (!S.editing) toggleEdit(); };
  const list = [
    edit && looksLikeUrl(raw) ? { name: `Add ${raw} to the page`, icon: ICONS.plus, keys: '*', run: () => quickAdd(raw) } : null,
    edit ? { name: 'Add an app', icon: ICONS.plus, keys: 'add app new link website tile', run: () => editApp(null) } : null,
    edit ? { name: 'Add a folder', icon: ICONS.folder, keys: 'add folder new group', run: () => { ensureEdit(); addFolder(); } } : null,
    edit ? { name: S.editing ? 'Done editing' : 'Edit the page', icon: ICONS.edit, keys: 'edit rearrange move arrange reorder done', run: toggleEdit } : null,
    { name: 'Check all apps now', icon: ICONS.refresh, keys: 'check status refresh reload update dots offline online', run: async () => { await refreshAll(); } },
    edit ? { name: 'Open settings', icon: ICONS.gear, keys: 'settings options preferences config', run: () => openSettings() } : null,
    !isInstalled() ? { name: 'Install as an app', icon: ICONS.install, keys: 'install app home screen pwa phone', run: installPrompt } : null,
    !edit ? { name: 'Log in to edit', icon: ICONS.lock, keys: 'login log in sign in password edit', run: loginModal } : null,
    ...(S.info.users || []).filter((u) => u.slug !== slug).map((u) => ({ name: `Go to ${u.name}’s page`, icon: ICONS.home, keys: `switch page profile go ${u.name} ${u.slug}`, run: () => (location.href = '/' + encodeURIComponent(u.slug)) })),
  ].filter(Boolean);
  const hits = list.filter((c) => c.keys === '*' || w.every((x) => `${c.name} ${c.keys}`.toLowerCase().includes(x)));
  // A question for the assistant: first when it reads like one, otherwise after the other matches
  if (assistantOn() && raw.trim().length > 2 && !looksLikeUrl(raw)) {
    const askIt = { name: `Ask ${assistantName()}: “${raw.trim()}”`, icon: ICONS.chat, run: () => openAssistant(raw.trim()) };
    if (/\?\s*$|^(what|when|where|who|why|how|is|are|do|does|did|can|will|should|tell|give|brief|any)\b/i.test(raw.trim())) hits.unshift(askIt); else hits.push(askIt);
  }
  if (edit) {
    for (const h of searchSettings(raw, 3)) hits.push({ name: h.title, hint: `Settings · ${h.tabName}`, icon: ICONS.gear, run: () => openSettings(h.tab, h.title, h.alt) });
  }
  return hits;
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { const i = $('.search input'); if (i) { e.preventDefault(); i.focus(); i.select(); } return; }
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$('.modal-wrap')) {
    const i = $('.search input'); if (i) { e.preventDefault(); i.focus(); }
  }
});

// ------------------------------------------------------------------ hero / clock
const REACTOR = `<svg class="reactor" viewBox="0 0 300 300" aria-hidden="true">
  <defs><radialGradient id="rg" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="currentColor" stop-opacity=".22"/><stop offset="70%" stop-color="currentColor" stop-opacity=".04"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs>
  <circle cx="150" cy="150" r="148" fill="url(#rg)"/>
  <g class="r r1"><circle cx="150" cy="150" r="140" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="2 6" opacity=".7"/></g>
  <g class="r r2"><circle cx="150" cy="150" r="126" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="60 18 8 18" opacity=".55"/></g>
  <g class="r r3"><circle cx="150" cy="150" r="112" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".35"/>
    <path d="M150 34 l5 9 h-10z M150 266 l5 -9 h-10z M34 150 l9 5 v-10z M266 150 l-9 5 v-10z" fill="currentColor" opacity=".8"/></g>
  <g class="r r4"><circle cx="150" cy="150" r="100" fill="none" stroke="currentColor" stroke-width="8" stroke-dasharray="4 10" opacity=".25"/></g>
  <g class="r r5"><circle cx="150" cy="150" r="88" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="120 40" opacity=".6"/></g>
</svg>`;
const CAT = `<svg class="hero-cat" viewBox="0 0 140 84" aria-hidden="true">
  <path d="M112 70 C132 64 136 44 126 34" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" class="tail"/>
  <path d="M28 84 C28 52 40 34 70 34 C100 34 112 52 112 84 Z" fill="currentColor"/>
  <path d="M36 52 L32 14 L62 36 Z M104 52 L108 14 L78 36 Z" fill="currentColor"/>
  <path d="M41 44 L38 24 L54 36 Z M99 44 L102 24 L86 36 Z" fill="#f9b8cb"/>
  <g class="eyes" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"><path d="M50 58 q7 -7 14 0"/><path d="M76 58 q7 -7 14 0"/></g>
  <path d="M66 64 h8 l-4 4.5z" fill="#f9b8cb"/>
  <g stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".85"><path d="M48 66 l-16 -2 M48 70 l-15 3 M92 66 l16 -2 M92 70 l15 3"/></g>
  <ellipse cx="54" cy="82" rx="11" ry="6" fill="currentColor" stroke="#fff" stroke-width="1.5"/><ellipse cx="86" cy="82" rx="11" ry="6" fill="currentColor" stroke="#fff" stroke-width="1.5"/>
</svg>`;

function hero() {
  return el('section', { class: 'hero' },
    el('div', { class: 'hero-art' }, svg(REACTOR), svg(CAT)),
    el('div', { class: 'clock' },
      el('div', { class: 'time' }, el('span', { class: 'hm' }), el('span', { class: 'sec' }), el('span', { class: 'ampm' })),
      el('div', { class: 'date' })),
    S.cfg.appearance.greeting ? el('div', { class: 'greeting' }) : null);
}
function tickClock() {
  const a = S.cfg.appearance, now = new Date();
  const h24 = now.getHours();
  const utc = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  $$('.ham-utc').forEach((n) => { if (n.textContent !== utc) n.textContent = utc; });
  const hm = $('.clock .hm');
  if (!hm) return;
  const h = a.clock24 ? String(h24).padStart(2, '0') : String(h24 % 12 || 12);
  hm.textContent = `${h}:${String(now.getMinutes()).padStart(2, '0')}`;
  $('.clock .sec').textContent = a.showSeconds ? `:${String(now.getSeconds()).padStart(2, '0')}` : '';
  $('.clock .ampm').textContent = a.clock24 ? '' : h24 < 12 ? 'AM' : 'PM';
  $('.clock .date').textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const g = $('.greeting');
  if (g) {
    const part = h24 >= 23 || h24 < 2 ? 'Good night' : h24 < 12 ? 'Good morning' : h24 < 17 ? 'Good afternoon' : 'Good evening';
    const name = a.greetingName ? `, ${a.greetingName}` : '';
    g.textContent = `${part}${name}.`;
  }
}

// ------------------------------------------------------------------ daily briefing
// A short "day ahead" summary under the greeting, written in the theme's voice.
const VOICES = {
  jarvis: { events: ['engagement', 'engagements'], clear: 'Your schedule is clear for the rest of the day', allOk: (n) => `All ${n} systems are online.`, someDown: (l) => `Be advised: ${l} ${l.includes(',') ? 'are' : 'is'} not responding.`, tomorrow: 'Tomorrow begins with', notices: (n, l) => `${n === 1 ? 'One report requires' : `${n} reports require`} your attention: ${l}.` },
  floral: { events: ['plan', 'plans'], clear: 'Nothing else on the calendar today — enjoy it', allOk: () => 'Everything is running smoothly.', someDown: (l) => `Heads up: ${l} ${l.includes(',') ? 'seem' : 'seems'} to be offline.`, tomorrow: 'Tomorrow starts with', notices: (n, l) => `${n === 1 ? 'One thing' : `${n} things`} to look at: ${l}.` },
  default: { events: ['event', 'events'], clear: 'Nothing else on the calendar today', allOk: (n) => `All ${n} services online.`, someDown: (l) => `Offline: ${l}.`, tomorrow: 'Tomorrow:', notices: (n, l) => `${n} open ${n === 1 ? 'notice' : 'notices'}: ${l}.` },
};
function renderBriefing() {
  const box = $('#briefing');
  if (!box) return;
  const v = VOICES[S.cfg.theme] || VOICES.default;
  const name = S.cfg.appearance.greetingName;
  const metric = S.cfg.widgets.weather.units === 'metric';
  const now = new Date();
  const fmtT = (d) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: !S.cfg.appearance.clock24 });
  const sentences = [];

  // Weather
  const d = S.weather && !S.weather.error && !S.weather.needsSetup ? S.weather : null;
  const st = S.station && !S.station.error && S.station.data && S.station.data.temp != null ? S.station : null;
  if (d || st) {
    let temp = d ? d.current.temp : null;
    if (st) temp = metric ? (st.data.temp - 32) * 5 / 9 : st.data.temp;
    const cond = d ? weatherInfo(d.current.code, d.current.isDay).label.toLowerCase() : '';
    let w = `It's ${Math.round(temp)}°${cond ? ` and ${cond}` : ''}${name && S.cfg.theme === 'jarvis' ? `, ${name}` : ''}`;
    if (d) {
      const today = d.daily[0];
      const evening = now.getHours() >= 17;
      const day = evening ? d.daily[1] : today;
      if (day) w += evening ? ` — tomorrow ${Math.round(day.max)}°/${Math.round(day.min)}°` : ` — high of ${Math.round(day.max)}°, low ${Math.round(day.min)}°`;
      // Next likely precipitation in the coming 12 hours
      const wet = d.hourly.find((h) => { const t = new Date(h.time); return t > now && t - now < 12 * 3600e3 && h.pop >= 50; });
      if (st && st.data.rainRate > 0) w += ', and it is raining now';
      else if (wet) {
        const snow = [71, 73, 75, 77, 85, 86].includes(+wet.code);
        w += `, ${snow ? 'snow' : 'rain'} likely around ${new Date(wet.time).toLocaleTimeString(undefined, { hour: 'numeric' })}`;
      } else if (!evening && today && today.pop < 20) w += ', no rain expected';
    }
    sentences.push(['cloud', w + '.']);
  }

  // Calendar
  const evs = (S.calendar && S.calendar.events) || [];
  const calFailed = S.calendar && (S.calendar.errors || []).length > 0;
  if (S.cfg.widgets.calendar.enabled && S.cfg.widgets.calendar.feeds.length && S.calendar && !(calFailed && !evs.length)) {
    const todayKey = ymd(now);
    const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
    const left = evs.filter((e) => (e.allDay ? e.start <= todayKey && e.end > todayKey : ymd(new Date(e.start)) === todayKey && new Date(e.end) > now));
    const timed = left.filter((e) => !e.allDay);
    if (left.length) {
      const next = timed.find((e) => new Date(e.start) > now) || timed[0];
      const n = left.length;
      let c = `You have ${n} ${n === 1 ? v.events[0] : v.events[1]} today`;
      if (next) c += `; next${new Date(next.start) <= now ? ' (now)' : ''}: ${next.title} at ${fmtT(new Date(next.start))}`;
      else c += `: ${left.map((e) => e.title).slice(0, 2).join(' and ')}`;
      sentences.push(['calendar', c + '.']);
    } else if (!calFailed) {
      const tKey = ymd(tomorrow);
      const first = evs.find((e) => (e.allDay ? e.start === tKey : ymd(new Date(e.start)) === tKey));
      sentences.push(['calendar', first && now.getHours() >= 15 ? `${v.clear}. ${v.tomorrow} ${first.title}${first.allDay ? '' : ` at ${fmtT(new Date(first.start))}`}.` : `${v.clear}.`]);
    }
  }

  // Services
  const th = S.health, sh = S.svcHealth;
  const h = th || sh ? { total: ((th && th.total) || 0) + ((sh && sh.total) || 0), down: [...((th && th.down) || []), ...((sh && sh.down) || [])] } : null;
  if (h && h.total) sentences.push(['pulse', h.down.length ? v.someDown(h.down.slice(0, 3).join(', ') + (h.down.length > 3 ? ` and ${h.down.length - 3} more` : '')) : v.allOk(h.total), h.down.length ? 'bad' : 'ok']);

  // Webhook notices still open
  const open = openNotices();
  if (open.length) sentences.push(['bell', v.notices(open.length, open.slice(0, 2).map((n) => n.title).join('; ') + (open.length > 2 ? ` and ${open.length - 2} more` : '')), 'warn']);

  // Band conditions (amateur radio)
  const hb = hamBriefing();
  if (hb) sentences.push(['antenna', hb]);

  // One line per topic, each with its own icon, so it reads as a list rather than one long sentence
  const text = sentences.map((x) => x[1]).join('\n');
  if (box.dataset.text === text) return;
  box.dataset.text = text;
  box.replaceChildren(...sentences.map(([ic, t, tone]) => el('div', { class: `br-line${tone ? ` br-${tone}` : ''}` },
    el('span', { class: 'br-ic', 'aria-hidden': 'true' }, svg(ICONS[ic] || ICONS.grid)), el('span', { class: 'br-t' }, t))));
  box.classList.toggle('empty', !text);
  box.classList.remove('typed'); void box.offsetWidth; box.classList.add('typed');
}

// ------------------------------------------------------------------ panels
const WIDGET_SECTION = { weather: 'Weather', calendar: 'Calendar', stats: 'Server stats', docker: 'Docker containers', services: 'Services', notices: 'Notices', ham: 'Amateur radio' };
function panel(key, title, body) {
  const ht = S.cfg.widgets[key] && +S.cfg.widgets[key].height;
  return el('section', { class: `panel widget widget-${key}${ht ? ' sized' : ''}`, id: `w-${key}`, style: ht ? `--wh: ${ht}px` : null },
    S.editing && S.me.canEdit ? el('div', { class: 'w-resize', 'aria-hidden': 'true', title: 'Drag to change the height · double-click for automatic', onpointerdown: (e) => widgetResize(e, key), ondblclick: () => { delete S.cfg.widgets[key].height; save(); render(); } }) : null,
    el('header', { class: 'panel-h', onpointerdown: (e) => widgetDrag(e, key) }, el('span', { class: 'panel-t', role: 'heading', 'aria-level': '2' }, title), el('span', { class: 'panel-x' }),
      S.editing && S.me.canEdit ? el('button', { class: 'panel-gear', title: `Move or resize ${title}`, onclick: (e) => widgetMoveMenu(e.currentTarget, key) }, svg(ICONS.grid)) : null,
      S.me.canEdit ? el('button', { class: 'panel-gear', title: `${title} settings`, 'aria-label': `${title} settings`, onclick: () => openSettings('widgets', WIDGET_SECTION[key]) }, svg(ICONS.gear)) : null),
    el('div', { class: 'panel-b' }, body));
}
// ---- resize in edit mode: a widget's height (bottom handle) and a side column's width (inner edge)
function dragResize(e, onMove, onDone) {
  e.preventDefault(); e.stopPropagation();
  document.body.classList.add('is-resizing');
  const move = (ev) => { ev.preventDefault(); onMove(ev); };
  const up = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    document.body.classList.remove('is-resizing');
    suppressClick = true; setTimeout(() => (suppressClick = false), 80);
    onDone();
  };
  window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}
function widgetResize(e, key) {
  const node = $(`#w-${key}`);
  const top = node.getBoundingClientRect().top;
  let h = null;
  dragResize(e, (ev) => {
    h = Math.round(Math.min(1600, Math.max(110, ev.clientY - top)));
    node.classList.add('sized'); node.style.setProperty('--wh', `${h}px`);
  }, () => { if (h) { S.cfg.widgets[key].height = h; save(); } });
}
function colResize(e, side) {
  const col = $(`.layout .col-${side}`), layout = $('.layout');
  const b = col.getBoundingClientRect();
  const handle = e.currentTarget; handle.classList.add('on');
  let wv = null;
  dragResize(e, (ev) => {
    wv = Math.round(Math.min(640, Math.max(220, side === 'left' ? ev.clientX - b.left : b.right - ev.clientX)));
    layout.style.setProperty(side === 'left' ? '--cl' : '--cr', `${wv}px`);
  }, () => {
    handle.classList.remove('on');
    if (wv) { S.cfg.appearance.colWidth = { ...(S.cfg.appearance.colWidth || {}), [side]: wv }; save(); render(); }
  });
}
// ---- the same moves without dragging (keyboard, switch access, one finger)
function widgetMoveMenu(btn, key) {
  const w = S.cfg.widgets, a = S.cfg.appearance;
  const cols = () => { const c = { left: [], right: [] }; for (const col of $$('.layout .col')) c[col.dataset.side] = [...col.querySelectorAll(':scope > .widget')].map((n) => n.id.replace(/^w-/, '')); return c; };
  const commit = (c, msg) => {
    for (const side of ['left', 'right']) for (const k of c[side]) if (w[k]) w[k].side = side;
    const list = [...c.left, ...c.right], prev = Array.isArray(a.widgetOrder) ? a.widgetOrder : [];
    a.widgetOrder = [...list, ...prev.filter((k) => !list.includes(k))];
    save(); render(); announce(msg);
    setTimeout(() => { const b = $(`#w-${key} .panel-gear`); if (b) b.focus(); }, 30);
  };
  const c = cols(), side = c.left.includes(key) ? 'left' : 'right', i = c[side].indexOf(key), other = side === 'left' ? 'right' : 'left';
  const title = btn.closest('.widget').querySelector('.panel-t').textContent;
  const height = (d) => () => {
    const node = $(`#w-${key}`), cur = +w[key].height || Math.round(node.getBoundingClientRect().height);
    if (d) w[key].height = Math.min(1600, Math.max(110, cur + d)); else delete w[key].height;
    save(); render(); announce(d ? `${title} is now ${w[key].height} pixels tall` : `${title} height is automatic`);
    setTimeout(() => { const b = $(`#w-${key} .panel-gear`); if (b) b.focus(); }, 30);
  };
  const width = (d) => () => {
    const cw = { ...(a.colWidth || {}) }, col = $(`.layout .col-${side}`);
    cw[side] = Math.min(640, Math.max(220, (cw[side] || Math.round(col.getBoundingClientRect().width)) + d));
    a.colWidth = cw; save(); render(); announce(`${side} column is ${cw[side]} pixels wide`);
  };
  popover(btn, [
    { node: el('div', { class: 'pop-h' }, title) },
    i > 0 ? { label: 'Move up', icon: ICONS.chevL, run: () => { c[side].splice(i, 1); c[side].splice(i - 1, 0, key); commit(c, `${title} moved up`); } } : null,
    i < c[side].length - 1 ? { label: 'Move down', icon: ICONS.chevR, run: () => { c[side].splice(i, 1); c[side].splice(i + 1, 0, key); commit(c, `${title} moved down`); } } : null,
    { label: `Move to the ${other} column`, icon: ICONS.grid, run: () => { c[side].splice(i, 1); c[other].push(key); commit(c, `${title} moved to the ${other} column`); } },
    { label: 'Taller', icon: ICONS.plus, run: height(60) },
    { label: 'Shorter', icon: ICONS.x, run: height(-60) },
    w[key].height ? { label: 'Automatic height', icon: ICONS.refresh, run: height(0) } : null,
    { label: 'Wider column', icon: ICONS.chevR, run: width(40) },
    { label: 'Narrower column', icon: ICONS.chevL, run: width(-40) },
  ]);
}
// ---- drag widgets by their title bar in edit mode: reorder, or move to the other column
function widgetDrag(e, key) {
  const layout = $('.layout.widget-drag');
  if (!layout || e.button > 0 || e.target.closest('button, a, input, select')) return;
  const node = $(`#w-${key}`);
  const r = node.getBoundingClientRect();
  const dx = e.clientX - r.left, dy = e.clientY - r.top, x0 = e.clientX, y0 = e.clientY;
  let ghost = null, ph = null;
  const move = (ev) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      ph = el('div', { class: 'widget-ph', style: { height: `${Math.min(r.height, 220)}px` } });
      node.before(ph);
      ghost = node; ghost.classList.add('widget-ghost'); ghost.style.width = `${r.width}px`;
      document.body.classList.add('is-dragging');
    }
    ev.preventDefault();
    ghost.style.transform = `translate(${ev.clientX - dx}px, ${ev.clientY - dy}px)`;
    // Column under the pointer, or the nearest one when between them
    const cols = $$('.layout .col');
    const mid = (c) => { const b = c.getBoundingClientRect(); return b.left + b.width / 2; };
    let col = cols.find((c) => { const b = c.getBoundingClientRect(); return ev.clientX >= b.left && ev.clientX <= b.right; });
    if (!col) col = cols.slice().sort((a, b) => Math.abs(mid(a) - ev.clientX) - Math.abs(mid(b) - ev.clientX))[0];
    if (!col) return;
    const others = [...col.querySelectorAll(':scope > .widget')].filter((w) => w !== ghost);
    const before = others.find((w) => { const b = w.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
    const hint = col.querySelector(':scope > .col-drop');
    if (hint) hint.hidden = true;
    if (before) before.before(ph); else col.append(ph);
  };
  const up = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    if (!ghost) return;
    suppressClick = true; setTimeout(() => (suppressClick = false), 80);
    document.body.classList.remove('is-dragging');
    ph.replaceWith(ghost);
    ghost.classList.remove('widget-ghost'); ghost.style.transform = ''; ghost.style.width = '';
    // Save every widget's column and the new order
    const w = S.cfg.widgets, orderList = [];
    for (const col of $$('.layout .col')) for (const n of col.querySelectorAll(':scope > .widget')) {
      const k = n.id.replace(/^w-/, '');
      if (w[k]) w[k].side = col.dataset.side;
      orderList.push(k);
    }
    const prev = Array.isArray(S.cfg.appearance.widgetOrder) ? S.cfg.appearance.widgetOrder : [];
    S.cfg.appearance.widgetOrder = [...orderList, ...prev.filter((k) => !orderList.includes(k))];
    save(); render();
  };
  window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}
const loadingNode = () => el('div', { class: 'muted small pad' }, 'Loading…');

// ---- weather
function weatherBody() { return el('div', { class: 'wx-body' }, loadingNode()); }
async function loadWeather() {
  const w = S.cfg.widgets.weather;
  if (!w.enabled) return;
  // No forecast location yet but a station with coordinates: use the station's location.
  if ((w.lat == null || w.lon == null) && S.station && S.station.coords) {
    Object.assign(w, { lat: S.station.coords.lat, lon: S.station.coords.lon, name: w.name || S.station.name });
    if (S.me.canEdit) save();
  }
  if (w.lat == null || w.lon == null) { S.weather = { needsSetup: true }; return renderWeather(); }
  try { S.weather = await api('GET', `/api/weather?lat=${w.lat}&lon=${w.lon}&units=${w.units}`); } catch (e) { S.weather = { error: e.message }; }
  renderWeather();
  checkLook();
}
async function loadStation() {
  const w = S.cfg.widgets.weather;
  if (!w.enabled || !(w.station && w.station.enabled)) { S.station = null; return; }
  const first = !S.station;
  try { S.station = await api('GET', `/api/u/${slug}/station`); } catch (e) { S.station = { error: e.message }; }
  renderWeather();
  if (first && S.station && S.station.coords && (w.lat == null || w.lon == null)) loadWeather();
}

// Ambient Weather reports imperial; convert when the page uses metric.
function stationUnits(metric) {
  const r = (v, n = 0) => (v == null ? '–' : (+v).toFixed(n));
  return metric
    ? { t: (f) => (f == null ? null : (f - 32) * 5 / 9), sp: (m) => r(m == null ? null : m * 1.609), spU: 'km/h', rain: (i) => `${r(i == null ? null : i * 25.4, 1)} mm`, pres: (i) => `${r(i == null ? null : i * 33.8639)} hPa` }
    : { t: (f) => f, sp: (m) => r(m), spU: 'mph', rain: (i) => `${r(i, 2)}″`, pres: (i) => `${r(i, 2)} inHg` };
}
const compass = (deg) => (deg == null ? '' : ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(deg / 22.5) % 16]);
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

function renderWeather() {
  const box = $('#w-weather .wx-body');
  if (!box) return;
  const d = S.weather, w = S.cfg.widgets.weather, st = S.station;
  const live = st && !st.error && st.data && st.data.temp != null ? st : null;
  $('#w-weather .panel-x').textContent = live ? st.name : w.name ? w.name.split(',')[0] : '';
  const parts = [];
  const metric = w.units === 'metric';
  const speedU = metric ? 'km/h' : 'mph';
  const c = d && d.current;
  const info = c ? weatherInfo(c.code, c.isDay) : null;
  const round = (v) => (v == null ? '–' : Math.round(v));

  if (live) {
    const U = stationUnits(metric), x = live.data;
    const raining = x.rainRate > 0;
    const label = raining ? 'Raining' : info ? info.label : 'Live';
    const icon = raining ? weatherInfo(61, true) : info;
    parts.push(el('div', { class: 'wx-now' },
      el('div', { class: 'wx-icon' }, icon ? svg(icon.svg) : null),
      el('div', { class: 'wx-temp' }, `${round(U.t(x.temp))}°`),
      el('div', { class: 'wx-meta' },
        el('div', { class: 'wx-label' }, label, el('span', { class: 'wx-live', title: live.updated ? `Updated ${new Date(live.updated).toLocaleTimeString()}` : '' }, 'LIVE')),
        el('div', { class: 'muted small' }, `Feels ${round(U.t(x.feels))}° · ${round(x.humidity)}% humidity`),
        d && d.daily ? el('div', { class: 'muted small' }, `H ${Math.round(d.daily[0].max)}° L ${Math.round(d.daily[0].min)}°`) : null)),
    el('div', { class: 'wx-station' },
      el('div', {}, el('span', { class: 'muted' }, 'Wind'), el('b', {}, `${U.sp(x.wind)} ${U.spU}`), el('small', { class: 'muted' }, `${compass(x.windDir)} · gust ${U.sp(x.gust)}`)),
      el('div', {}, el('span', { class: 'muted' }, 'Rain today'), el('b', {}, U.rain(x.rainDay)), el('small', { class: 'muted' }, x.rainRate > 0 ? `${U.rain(x.rainRate)}/h` : x.lastRain ? `last ${ago(new Date(x.lastRain))}` : '')),
      el('div', {}, el('span', { class: 'muted' }, 'Pressure'), el('b', {}, U.pres(x.pressure).split(' ')[0]), el('small', { class: 'muted' }, `${U.pres(x.pressure).split(' ')[1]} · dew ${round(U.t(x.dewPoint))}°`)),
      el('div', {}, el('span', { class: 'muted' }, 'UV · Solar'), el('b', {}, `${x.uv ?? '–'}`), el('small', { class: 'muted' }, x.solar != null ? `${Math.round(x.solar)} W/m²` : '')),
      w.station.showIndoor && x.tempIn != null ? el('div', {}, el('span', { class: 'muted' }, 'Indoor'), el('b', {}, `${round(U.t(x.tempIn))}°`), el('small', { class: 'muted' }, x.humidityIn != null ? `${x.humidityIn}% hum` : '')) : null,
      el('div', {}, el('span', { class: 'muted' }, 'Updated'), el('b', {}, live.updated ? ago(live.updated) : '–'), el('small', {}, ''))));
  } else if (st && st.error && S.me.canEdit) {
    parts.push(el('div', { class: 'err small' }, `Station: ${st.error}`));
  }

  if (!d) parts.push(live ? null : loadingNode());
  else if (d.needsSetup) parts.push(live ? null : el('div', { class: 'muted small pad' }, 'Set your location in Settings → Widgets.'));
  else if (d.error) parts.push(el('div', { class: 'muted small pad' }, `Forecast unavailable: ${d.error}`));
  else {
    const day = (iso) => new Date(iso + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' });
    const hrs = d.hourly.filter((h) => new Date(h.time) >= new Date(Date.now() - 3600e3)).filter((_, i) => i % 3 === 0).slice(0, 6);
    if (!live) {
      parts.push(el('div', { class: 'wx-now' },
        el('div', { class: 'wx-icon' }, svg(info.svg)),
        el('div', { class: 'wx-temp' }, `${Math.round(c.temp)}°`),
        el('div', { class: 'wx-meta' },
          el('div', { class: 'wx-label' }, info.label),
          el('div', { class: 'muted small' }, `Feels ${Math.round(c.feels)}° · ${c.humidity}% hum`),
          el('div', { class: 'muted small' }, `Wind ${Math.round(c.wind)} ${speedU} · H ${Math.round(d.daily[0].max)}° L ${Math.round(d.daily[0].min)}°`))));
    }
    parts.push(
      el('div', { class: 'wx-hours' }, hrs.map((h) => el('div', { class: 'wx-h' },
        el('span', { class: 'muted small' }, new Date(h.time).toLocaleTimeString(undefined, { hour: 'numeric' })),
        svg(weatherInfo(h.code, h.isDay).svg), el('span', {}, `${Math.round(h.temp)}°`),
        el('span', { class: 'pop' }, h.pop >= 20 ? `${h.pop}%` : ' ')))),
      el('div', { class: 'wx-days' }, d.daily.slice(1, 6).map((x) => el('div', { class: 'wx-d' },
        el('span', { class: 'wx-dn' }, day(x.date)), svg(weatherInfo(x.code, true).svg),
        el('span', { class: 'wx-hl' }, el('b', {}, `${Math.round(x.max)}°`), ` ${Math.round(x.min)}°`),
        el('span', { class: 'pop' }, x.pop >= 20 ? `${x.pop}%` : ' ')))));
  }
  box.replaceChildren(...parts.filter(Boolean));
  renderBriefing();
}

// ---- system stats
function statsBody() { return el('div', { class: 'stats-body' }, loadingNode()); }
async function loadStats() {
  const w = S.cfg.widgets.stats;
  if (!w.enabled || !(w.public || S.me.canEdit)) return;
  try { S.stats = await api('GET', `/api/u/${slug}/stats`); } catch (e) { S.stats = { error: e.message }; }
  renderStats();
}
function ring(pct, label, value) {
  const r = 34, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct || 0));
  const level = p > 90 ? 'crit' : p > 75 ? 'warn' : 'ok';
  return el('div', { class: `gauge ${level}` },
    svg(`<svg viewBox="0 0 80 80"><circle class="g-bg" cx="40" cy="40" r="${r}"/><circle class="g-fg" cx="40" cy="40" r="${r}" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - p / 100)).toFixed(1)}" transform="rotate(-90 40 40)"/></svg>`),
    el('div', { class: 'g-val' }, value), el('div', { class: 'g-lbl' }, label));
}
function bar(label, pct, text) {
  const p = Math.max(0, Math.min(100, pct || 0));
  return el('div', { class: `bar-row ${p > 90 ? 'crit' : p > 75 ? 'warn' : 'ok'}` },
    el('div', { class: 'bar-top' }, el('span', {}, label), el('span', { class: 'muted' }, text)),
    el('div', { class: 'bar' }, el('i', { style: { width: `${p}%` } })));
}
// CPU temperature arrives in °C; show it in the weather units unless the stats widget says otherwise
function cpuTemp(c) {
  const w = S.cfg.widgets, pref = (w.stats && w.stats.tempUnit) || 'auto';
  const f = pref === 'F' || (pref === 'auto' && (w.weather || {}).units !== 'metric');
  return f ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`;
}
function renderStats() {
  const box = $('#w-stats .stats-body');
  if (!box) return;
  const s = S.stats;
  if (!s) return box.replaceChildren(loadingNode());
  if (s.error) return box.replaceChildren(el('div', { class: 'muted small pad' }, `Stats unavailable: ${s.error}`));
  $('#w-stats .panel-x').textContent = s.hostname || '';
  const memPct = s.memory.total ? (s.memory.used / s.memory.total) * 100 : 0;
  box.replaceChildren(
    el('div', { class: 'gauges' },
      ring(s.cpu, 'CPU', `${Math.round(s.cpu)}%`),
      ring(memPct, 'RAM', `${Math.round(memPct)}%`),
      s.temp != null ? ring(s.temp, 'TEMP', cpuTemp(s.temp)) : ring((s.load[0] / s.cores) * 100, 'LOAD', s.load[0].toFixed(2))),
    el('div', { class: 'stat-lines' },
      el('div', {}, el('span', { class: 'muted' }, 'Memory'), el('span', {}, `${fmtBytes(s.memory.used)} / ${fmtBytes(s.memory.total)}`)),
      el('div', {}, el('span', { class: 'muted' }, 'Network'), el('span', {}, `↓ ${fmtBytes(s.net.rx)}/s  ↑ ${fmtBytes(s.net.tx)}/s`)),
      el('div', {}, el('span', { class: 'muted' }, 'Load'), el('span', {}, s.load.map((x) => x.toFixed(2)).join('  '))),
      el('div', {}, el('span', { class: 'muted' }, 'Uptime'), el('span', {}, fmtUptime(s.uptime)))),
    ...s.disks.map((d) => bar(d.label, (d.used / d.total) * 100, `${fmtBytes(d.used, 0)} / ${fmtBytes(d.total, 0)}`)));
}

// ---- calendar
function calendarBody() { return el('div', { class: 'cal-body' }, loadingNode()); }
async function loadCalendar() {
  const w = S.cfg.widgets.calendar;
  if (!w.enabled) return;
  if (!w.feeds.length) { S.calendar = { events: [], errors: [] }; return renderCalendar(); }
  try { S.calendar = await api('GET', `/api/u/${slug}/calendar`); } catch (e) { S.calendar = { events: [], errors: [{ feed: 'Calendar', error: e.message }] }; }
  renderCalendar();
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function eventDays(ev) {
  // Local calendar days an event touches
  const days = [];
  const start = ev.allDay ? new Date(ev.start + 'T00:00') : new Date(ev.start);
  let end = ev.allDay ? new Date(ev.end + 'T00:00') : new Date(ev.end);
  if (ev.allDay) end = new Date(end.getTime() - 1);
  if (end < start) end = start;
  for (let d = new Date(start.getFullYear(), start.getMonth(), start.getDate()); d <= end && days.length < 60; d.setDate(d.getDate() + 1)) days.push(ymd(d));
  return days;
}
function renderCalendar() {
  setTimeout(renderBriefing, 0);
  const box = $('#w-calendar .cal-body');
  if (!box) return;
  const data = S.calendar || { events: [], errors: [] };
  // Month and upcoming events, or upcoming only; the month can also be folded away on this device
  const agendaOnly = S.cfg.widgets.calendar.view === 'agenda';
  const foldKey = `cal-folded:${slug}`;
  const folded = !agendaOnly && localStorage.getItem(foldKey) === '1';
  if (agendaOnly || folded) S.cal.day = null; // no month to pick a day from
  const today = new Date();
  const view = new Date(today.getFullYear(), today.getMonth() + S.cal.offset, 1);
  const byDay = new Map();
  for (const ev of data.events) for (const d of eventDays(ev)) { if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(ev); }
  const first = (view.getDay() + 7) % 7;
  const cells = [];
  const startDate = new Date(view); startDate.setDate(1 - first);
  for (let i = 0; i < 42; i++) {
    const d = new Date(startDate); d.setDate(startDate.getDate() + i);
    const key = ymd(d), evs = byDay.get(key) || [];
    if (i >= 35 && d.getMonth() !== view.getMonth()) break;
    cells.push(el('button', {
      class: `cal-d${d.getMonth() !== view.getMonth() ? ' other' : ''}${key === ymd(today) ? ' today' : ''}${key === S.cal.day ? ' sel' : ''}${evs.length ? ' has' : ''}`,
      onclick: () => { S.cal.day = S.cal.day === key ? null : key; renderCalendar(); },
    }, el('span', {}, d.getDate()), evs.length ? el('i', { class: 'cal-dots' }, evs.slice(0, 3).map((e) => el('b', { style: e.color ? { background: e.color } : null }))) : null));
  }
  const dow = [...Array(7)].map((_, i) => new Date(2024, 0, 7 + i).toLocaleDateString(undefined, { weekday: 'narrow' }));
  // agenda
  let agenda;
  if (S.cal.day) {
    agenda = [[S.cal.day, byDay.get(S.cal.day) || []]];
  } else {
    const limit = new Date(); limit.setDate(limit.getDate() + (S.cfg.widgets.calendar.days || 14));
    const groups = new Map();
    for (const ev of data.events) {
      const evEnd = ev.allDay ? new Date(ev.end + 'T00:00') : new Date(ev.end);
      const evStart = ev.allDay ? new Date(ev.start + 'T00:00') : new Date(ev.start);
      if (evEnd <= new Date() && !(ev.allDay && ev.start === ymd(today)) || evStart > limit) continue;
      const k = evStart < today ? ymd(today) : (ev.allDay ? ev.start : ymd(evStart));
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(ev);
    }
    agenda = [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, agendaOnly || folded ? 20 : 8);
  }
  const dayLabel = (k) => {
    const d = new Date(k + 'T12:00'), t = new Date(); t.setHours(12, 0, 0, 0);
    const diff = Math.round((d - t) / 86400000);
    return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  };
  const time = (ev) => ev.allDay ? 'All day' : new Date(ev.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: !S.cfg.appearance.clock24 });
  const fold = () => { localStorage.setItem(foldKey, folded ? '0' : '1'); if (!folded) { S.cal.day = null; S.cal.offset = 0; } renderCalendar(); };
  box.classList.toggle('cal-folded', folded);
  box.replaceChildren(...[
    agendaOnly ? null : folded
      ? el('div', { class: 'cal-head' },
        el('button', { class: 'cal-title', onclick: fold, title: 'Show the month' }, view.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
        el('button', { class: 'icon-btn tiny cal-fold folded', title: 'Show the month', 'aria-label': 'Show the month', onclick: fold }, svg(ICONS.chevR)))
      : el('div', { class: 'cal-head' },
        el('button', { class: 'icon-btn tiny', title: 'Previous month', onclick: () => { S.cal.offset--; renderCalendar(); } }, svg(ICONS.chevL)),
        el('button', { class: 'cal-title', onclick: () => { S.cal.offset = 0; S.cal.day = null; renderCalendar(); } }, view.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
        el('span', { class: 'inline' },
          el('button', { class: 'icon-btn tiny', title: 'Next month', onclick: () => { S.cal.offset++; renderCalendar(); } }, svg(ICONS.chevR)),
          el('button', { class: 'icon-btn tiny cal-fold', title: 'Hide the month', 'aria-label': 'Hide the month', onclick: fold }, svg(ICONS.chevR)))),
    agendaOnly || folded ? null : el('div', { class: 'cal-grid' }, dow.map((x) => el('span', { class: 'cal-dow' }, x)), cells),
    el('div', { class: 'agenda' },
      !S.cfg.widgets.calendar.feeds.length ? el('div', { class: 'muted small' }, 'Add calendar feeds (iCal / .ics links) in Settings → Widgets.') : null,
      agenda.length ? agenda.map(([k, evs]) => el('div', { class: 'ag-day' },
        el('div', { class: 'ag-date' }, dayLabel(k)),
        evs.length ? evs.map((ev) => el('div', { class: 'ag-ev', title: [ev.title, ev.location, ev.calendar].filter(Boolean).join('\n') },
          el('i', { class: 'ag-c', style: ev.color ? { background: ev.color } : null }),
          el('span', { class: 'ag-t' }, time(ev)), el('span', { class: 'ag-n' }, ev.title))) : el('div', { class: 'muted small' }, 'Nothing scheduled')))
        : (S.cfg.widgets.calendar.feeds.length && S.calendar ? el('div', { class: 'muted small' }, 'Nothing coming up.') : null),
      (data.errors || []).map((e) => el('div', { class: 'err small' }, `${e.feed}: ${e.error}`)))].filter(Boolean));
}

// ---- docker
function dockerBody() { return el('div', { class: 'docker-body' }, loadingNode()); }
async function loadDocker() {
  const w = S.cfg.widgets.docker;
  if (!w.enabled || !(w.public || S.me.canEdit)) return;
  try { S.docker = await api('GET', `/api/u/${slug}/docker`); } catch (e) { S.docker = { error: e.message }; }
  renderDocker();
}
function renderDocker() {
  const box = $('#w-docker .docker-body');
  if (!box) return;
  const d = S.docker;
  if (!d) return box.replaceChildren(loadingNode());
  if (d.error || !d.available) return box.replaceChildren(el('div', { class: 'muted small pad' }, d.error || 'Docker socket not mounted.'));
  const list = d.containers.filter((c) => !(S.cfg.widgets.docker.hideStopped && c.state !== 'running'));
  const running = d.containers.filter((c) => c.state === 'running').length;
  updateNavBadges();
  $('#w-docker .panel-x').textContent = `${running}/${d.containers.length} up`;
  box.replaceChildren(el('div', { class: 'dk-list' }, list.map((c) => el(c.url ? 'a' : 'div', {
    class: `dk ${c.state} ${c.health}`, href: c.url ? safeUrl(c.url) : null, target: c.url ? '_blank' : null, rel: 'noopener', title: `${c.name}\n${c.status}`,
  }, el('i', { class: 'dk-dot' }), el('span', { class: 'dk-n' }, c.title || c.name), el('span', { class: 'dk-s muted' }, c.status.replace(/\s*\(.*\)/, ''))))));
}

// ---- services (standalone checks + Uptime Kuma / Proxmox / Home Assistant)
export async function loadServices(fresh) {
  const w = S.cfg.widgets.services;
  if (!w || !w.enabled) { S.svcHealth = null; return; }
  try { S.services = await api('GET', `/api/u/${slug}/services${fresh ? '?fresh=1' : ''}`); } catch (e) { S.services = { error: e.message }; }
  renderServices();
}
function renderServices() {
  const box = $('#w-services .sv-body');
  const d = S.services;
  if (Array.isArray(d)) {
    const rows = d.flatMap((g) => g.rows || []);
    S.svcHealth = { total: rows.filter((r) => r.state && r.state !== 'maint').length, down: [...rows.filter((r) => r.state === 'down').map((r) => r.name), ...d.filter((g) => g.error).map((g) => g.name || g.type)] };
    renderBriefing();
    updateNavBadges();
  }
  if (!box) return;
  if (!d) return box.replaceChildren(loadingNode());
  if (d.error) return box.replaceChildren(el('div', { class: 'err small pad' }, d.error));
  if (!d.length) return box.replaceChildren(el('div', { class: 'muted small pad' }, S.me.canEdit ? 'Nothing to watch yet: add checks in Settings → Widgets → Services.' : 'Nothing to show.'));
  const rows = d.flatMap((g) => g.rows || []);
  const up = rows.filter((r) => r.state === 'up').length;
  $('#w-services .panel-x').textContent = `${up}/${rows.filter((r) => r.state && r.state !== 'maint').length} up`;
  const row = (r) => el('div', { class: 'sv', 'data-state': r.state || '', title: [r.detail, r.ms != null ? `${r.ms} ms` : ''].filter(Boolean).join(' · ') },
    el('i', { class: 'dk-dot' }), el('span', { class: 'dk-n' }, r.name),
    el('span', { class: 'dk-s muted' }, r.value || (r.state === 'down' ? (r.detail || 'down') : r.ms != null ? `${r.ms} ms` : r.detail || '')));
  // Plain checks share one list; each integration gets its own heading.
  const checks = d.filter((g) => !['kuma', 'proxmox', 'ha'].includes(g.type));
  const groups = d.filter((g) => ['kuma', 'proxmox', 'ha'].includes(g.type));
  box.replaceChildren(el('div', { class: 'dk-list sv-list' },
    checks.flatMap((g) => (g.error ? [el('div', { class: 'sv', 'data-state': 'down', title: g.error }, el('i', { class: 'dk-dot' }), el('span', { class: 'dk-n' }, g.name), el('span', { class: 'dk-s muted' }, g.error))] : (g.rows || []).map(row))),
    groups.map((g) => [
      el('div', { class: 'sv-h' }, g.name || { kuma: 'Uptime Kuma', proxmox: 'Proxmox', ha: 'Home Assistant' }[g.type]),
      g.error ? el('div', { class: 'err small', style: { padding: '2px 6px' } }, g.error) : null,
      ...(g.rows || []).map(row),
      !g.error && !(g.rows || []).length ? el('div', { class: 'muted small', style: { padding: '2px 6px' } }, 'Nothing matched.') : null,
    ])));
}

// ---- webhook notices
const openNotices = () => (S.notices || []).filter((n) => !n.resolved && (n.level === 'error' || n.level === 'warning'));
export async function loadNotices() {
  if (!S.cfg.widgets.notices || !S.cfg.widgets.notices.enabled) return;
  try { S.notices = (await api('GET', `/api/u/${slug}/notices`)).notices; } catch { return; }
  renderNotices(); renderBriefing(); updateNavBadges();
}
const sinceText = (iso) => ago(Date.parse(iso));
function renderNotices() {
  const box = $('#w-notices .nt-body');
  if (!box) return;
  if (!S.notices) { box.replaceChildren(loadingNode()); loadNotices(); return; }
  const open = openNotices();
  $('#w-notices .panel-x').textContent = open.length ? `${open.length} open` : '';
  if (!S.notices.length) {
    return box.replaceChildren(el('div', { class: 'muted small pad' }, S.me.canEdit ? 'All quiet. Other apps can post here: Settings → Widgets → Notices gives you a webhook address.' : 'All quiet.'));
  }
  const act = async (fn, msg) => { try { await fn(); await loadNotices(); if (msg) toast(msg, 'ok'); } catch (e) { toast(e.message, 'error'); } };
  const row = (n) => {
    const r = el('div', { class: `nt${n.resolved ? ' done' : ''}`, 'data-level': n.level, id: `nt-${n.id}`, tabindex: '0' },
      el('i', { class: 'dk-dot' }),
      el('div', { class: 'nt-main' },
        el('div', { class: 'nt-t' }, el('span', {}, n.resolved && n.resolvedText ? n.resolvedText : n.title), n.count > 1 ? el('span', { class: 'nt-c', title: `${n.count} times since ${new Date(n.first).toLocaleString()}` }, `×${n.count}`) : null),
        n.body ? el('div', { class: 'nt-b' }, n.resolved && n.resolvedBody ? n.resolvedBody : n.body) : null,
        el('div', { class: 'nt-m' }, [n.source, n.resolved ? `${n.handled ? 'handled' : 'resolved'} ${sinceText(n.resolved)}` : sinceText(n.last)].filter(Boolean).join(' · '),
          n.url ? el('a', { href: safeUrl(n.url), target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, ' · Open') : null)),
      S.me.canEdit ? el('div', { class: 'nt-a' },
        !n.resolved && n.level !== 'info' && n.level !== 'ok' ? el('button', { class: 'icon-btn tiny', title: 'Mark as handled', onclick: (e) => { e.stopPropagation(); act(() => api('POST', `/api/u/${slug}/notices/${n.id}/resolve`)); } }, svg(ICONS.check)) : null,
        el('button', { class: 'icon-btn tiny', title: 'Dismiss', onclick: (e) => { e.stopPropagation(); act(() => api('DELETE', `/api/u/${slug}/notices/${n.id}`)); } }, svg(ICONS.x))) : null);
    r.addEventListener('click', () => r.classList.toggle('open'));
    return r;
  };
  const done = S.notices.filter((n) => n.resolved || n.level === 'info' || n.level === 'ok');
  box.replaceChildren(...[el('div', { class: 'nt-list' }, S.notices.map(row)),
    S.me.canEdit && done.length > 1 ? el('button', { class: 'btn small nt-clear', onclick: () => act(() => api('POST', `/api/u/${slug}/notices-clear`, { which: 'done' }), 'Cleared') }, `Clear ${done.length} handled`) : null].filter(Boolean));
}
// Opened from a notification: show the Notices tab and point at the notice
function showNotice(id) {
  setTimeout(async () => {
    await loadNotices();
    if ($('#w-notices')) setView('notices');
    const r = id && id !== '1' ? $(`#nt-${CSS.escape(id)}`) : null;
    const target = r || $('#w-notices');
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (r) r.classList.add('open', 'flash');
  }, 400);
}

// ---- amateur radio: solar & band conditions ticker + panel (from Ham Radio Banner)
const HAM_SPEED = { slow: 35, normal: 60, fast: 100 }; // pixels per second
const HF_LABELS = { '80m-40m': '80m-40m', '30m-20m': '30m-20m', '17m-15m': '17m-15m', '12m-10m': '12m-10m' };
export async function loadHam() {
  const h = S.cfg.widgets.ham;
  if (!h || !h.enabled) { S.ham = null; return; }
  try { S.ham = await api('GET', `/api/u/${slug}/ham`); } catch (e) { S.ham = { error: e.message }; }
  renderHam();
  renderBriefing();
}
const hamOn = () => { const h = S.cfg.widgets.ham; return h && h.enabled; };
const showTicker = (h) => h.enabled && (h.ticker !== false || (h.news && h.newsTicker !== false));
function hamTickerBar() {
  const h = S.cfg.widgets.ham || {};
  if (!showTicker(h)) return null;
  const paused = localStorage.getItem('ticker-paused') === '1';
  const pauseBtn = el('button', { class: 'ht-pause', type: 'button', 'aria-pressed': paused ? 'true' : 'false', title: paused ? 'Play the ticker' : 'Pause the ticker' }, svg(paused ? PLAY : PAUSE));
  pauseBtn.onclick = () => {
    const on = pauseBtn.getAttribute('aria-pressed') !== 'true';
    localStorage.setItem('ticker-paused', on ? '1' : '0');
    $('#ham-ticker').classList.toggle('paused', on);
    pauseBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    pauseBtn.title = on ? 'Play the ticker' : 'Pause the ticker';
    pauseBtn.setAttribute('aria-label', pauseBtn.title);
    pauseBtn.replaceChildren(svg(on ? PLAY : PAUSE));
  };
  return el('div', { class: `ham-ticker${paused ? ' paused' : ''}`, id: 'ham-ticker', role: 'region', 'aria-label': 'Amateur radio ticker' },
    pauseBtn,
    el('div', { class: 'ht-id' },
      h.callsign ? el('span', { class: 'ht-call' }, h.callsign.toUpperCase()) : null,
      el('span', { class: 'ht-utc-l' }, 'UTC'), el('span', { class: 'ham-utc ht-utc' }, '--:--')),
    el('div', { class: 'ht-lines' }));
}
const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5v14l12-7z"/></svg>';
const seg = (text, cls = '') => el('span', { class: `hs ${cls}` }, text);
const rated = (r) => `hr-${r || 'plain'}`;
// The propagation ticker as groups of coloured pieces, showing only what's chosen (same order as the banner)
function solarGroups(d, h) {
  const r = d.solar, groups = [];
  if (!r) return groups;
  if (h.solar !== false) r.solar.forEach((x) => groups.push([seg(x.label, 'hs-l'), seg(x.value, rated(x.rating))]));
  const hf = r.hf.filter((b) => (h.hf || []).includes(b.key));
  if (hf.length) groups.push([seg('HF day/night', 'hs-l hs-head'), ...hf.flatMap((b) => [seg(HF_LABELS[b.key] || b.key, 'hs-l'), seg(b.day.value, rated(b.day.rating)), seg('/', 'hr-dim hs-sl'), seg(b.night.value, rated(b.night.rating))])]);
  if (h.vhf !== false && d.vhf) groups.push([seg('VHF', 'hs-l hs-head'), seg(d.vhf.text, rated(d.vhf.rating)), d.vhf.detail ? seg(`(${d.vhf.detail})`, 'hr-dim') : null]);
  const es = (h.es || []).map((k) => r.es[k]).filter(Boolean);
  if (es.length) groups.push([seg('Es', 'hs-l hs-head'), ...es.flatMap((x) => [seg(x.label, 'hs-l'), seg(x.value, rated(x.rating))])]);
  return groups;
}
function marquee(cls, lead, items, speed) {
  const track = el('div', { class: 'ht-track' });
  const run = el('div', { class: 'ht-run' }, items);
  track.append(run, run.cloneNode(true));
  track.lastChild.setAttribute('aria-hidden', 'true');
  track.lastChild.inert = true; // the copy is only there for the endless scroll
  const line = el('div', { class: `ht-line ${cls}` }, lead, el('div', { class: 'ht-view' }, track));
  requestAnimationFrame(() => { const w = run.offsetWidth; if (w) track.style.animationDuration = `${Math.max(20, w / speed)}s`; });
  return line;
}
function renderHamTicker() {
  const box = $('#ham-ticker .ht-lines');
  if (!box) return;
  const h = S.cfg.widgets.ham, d = S.ham;
  const speed = HAM_SPEED[h.tickerSpeed] || HAM_SPEED.normal;
  const lines = [];
  if (!d) lines.push(el('div', { class: 'ht-line muted small' }, 'Loading band conditions…'));
  else if (d.error && !d.solar) { if (h.ticker !== false) lines.push(el('div', { class: 'ht-line hr-poor small' }, d.error)); }
  else {
    if (h.ticker !== false) {
      const groups = solarGroups(d, h);
      const items = [];
      groups.forEach((g) => items.push(el('span', { class: 'hg' }, g), seg('|', 'hs-sep')));
      if (d.solar.updated) items.push(seg(`Updated ${d.solar.updated} · N0NBH hamqsl.com`, 'hr-dim'), seg('|', 'hs-sep'));
      if (groups.length) lines.push(marquee('ht-solar', el('span', { class: 'ht-lead' }, '☀ ', el('b', {}, 'SOLAR')), items, speed));
    }
    if (h.news && h.newsTicker !== false && d.news && d.news.headlines.length) {
      const items = [];
      d.news.headlines.forEach((n) => items.push(el('span', { class: 'hn' }, seg(n.source, 'hn-src'), seg('▸', 'hn-arrow'),
        n.link ? el('a', { class: 'hs hn-t', href: n.link, target: '_blank', rel: 'noopener noreferrer' }, n.title) : seg(n.title, 'hn-t')), seg('•', 'hs-sep')));
      lines.push(marquee('ht-news', el('span', { class: 'ht-lead' }, '📰 ', el('b', {}, 'NEWS')), items, speed * 0.9));
    }
  }
  box.replaceChildren(...lines);
  tickClock();
}
function renderHam() {
  if (!hamOn()) return;
  renderHamTicker();
  const box = $('#w-ham .hr-body');
  if (!box) return;
  const h = S.cfg.widgets.ham, d = S.ham;
  $('#w-ham .panel-x').textContent = h.callsign ? h.callsign.toUpperCase() : '';
  if (!d) { box.replaceChildren(loadingNode()); loadHam(); return; }
  const parts = [];
  parts.push(el('div', { class: 'hr-clock' }, el('span', { class: 'muted small' }, 'UTC'), el('span', { class: 'ham-utc hr-utc' }, '--:--'),
    d.solar && d.vhf && /aurora/.test(d.vhf.rating) ? el('span', { class: `hr-flag ${rated(d.vhf.rating)}` }, d.vhf.rating === 'aurora' ? 'AURORA' : 'AURORA WATCH') : null));
  if (d.error && !d.solar) parts.push(el('div', { class: 'err small pad' }, d.error));
  const r = d.solar;
  if (r) {
    if (h.solar !== false) parts.push(el('div', { class: 'hr-grid' }, r.solar.map((x) => el('div', { class: 'hr-cell', title: x.label },
      el('span', { class: 'hr-k' }, x.label), el('span', { class: `hr-v ${rated(x.rating)}` }, x.value)))));
    const hf = r.hf.filter((b) => (h.hf || []).includes(b.key));
    if (hf.length) {
      const hour = new Date().getHours(), isDay = hour >= 6 && hour < 18;
      parts.push(el('table', { class: 'hr-bands' },
        el('thead', {}, el('tr', {}, el('th', {}, 'HF band'), el('th', { class: isDay ? 'now' : '' }, 'Day'), el('th', { class: isDay ? '' : 'now' }, 'Night'))),
        el('tbody', {}, hf.map((b) => el('tr', {}, el('td', {}, HF_LABELS[b.key] || b.key),
          el('td', {}, el('span', { class: `hr-pill ${rated(b.day.rating)}` }, b.day.value)),
          el('td', {}, el('span', { class: `hr-pill ${rated(b.night.rating)}` }, b.night.value)))))));
    }
    if (h.vhf !== false && d.vhf) parts.push(el('div', { class: 'hr-vhf' }, el('span', { class: 'hr-k' }, 'VHF'),
      el('div', {}, el('div', { class: rated(d.vhf.rating) }, d.vhf.text), d.vhf.detail ? el('div', { class: 'muted small' }, d.vhf.detail) : null)));
    const es = (h.es || []).map((k) => r.es[k]).filter(Boolean);
    if (es.length) parts.push(el('div', { class: 'hr-es' }, es.map((x) => el('span', { class: 'hr-es-i' }, el('span', { class: 'hr-k' }, x.label), el('span', { class: rated(x.rating) }, x.value)))));
  }
  if (h.news && d.news) {
    if (d.news.headlines.length) parts.push(el('div', { class: 'hr-news' }, el('div', { class: 'hr-k' }, 'Ham news'),
      d.news.headlines.slice(0, 8).map((n) => el('a', { class: 'hr-n', href: n.link || '#', target: '_blank', rel: 'noopener noreferrer', onclick: n.link ? null : (e) => e.preventDefault() },
        el('span', { class: 'hn-src' }, n.source), el('span', {}, n.title)))));
    if (d.news.errors.length) parts.push(el('div', { class: 'muted small' }, d.news.errors.join(' · ')));
  }
  if (r && r.updated) parts.push(el('div', { class: 'muted small hr-upd' }, `Updated ${r.updated} · data N0NBH hamqsl.com, NOAA SWPC`));
  box.replaceChildren(...parts);
  tickClock();
}
// One sentence for the briefing: solar flux, K and which HF bands are good right now
function hamBriefing() {
  const h = S.cfg.widgets.ham;
  if (!h || !h.enabled || h.briefing === false || !S.ham || !S.ham.solar) return '';
  const r = S.ham.solar, hour = new Date().getHours(), isDay = hour >= 6 && hour < 18;
  const good = r.hf.filter((b) => b[isDay ? 'day' : 'night'].rating === 'good').map((b) => b.key);
  const storm = r.solar.find((x) => x.label === 'Geomag' && x.rating === 'poor');
  let s = `Solar flux ${r.sfi != null ? Math.trunc(r.sfi) : '?'}, K ${r.kIndex != null ? Math.trunc(r.kIndex) : '?'}`;
  if (storm) s += `: geomagnetic ${storm.value.toLowerCase()}, HF is degraded`;
  else s += good.length ? `: ${good.join(', ')} ${good.length > 1 ? 'are' : 'is'} good ${isDay ? 'today' : 'tonight'}` : ': HF bands are poor';
  const v = S.ham.vhf;
  if (v && /aurora/.test(v.rating)) s += `. ${v.text.split(' - ')[0].toLowerCase().replace(/^./, (c) => c.toUpperCase())} on VHF`;
  return s + '.';
}

// ---- phone tab bar: Home (clock, briefing, apps) + one tab per widget
const VIEWS = [
  ['weather', 'Weather', 'cloud'], ['calendar', 'Calendar', 'calendar'], ['services', 'Services', 'pulse'],
  ['notices', 'Notices', 'bell'], ['ham', 'Radio', 'antenna'], ['stats', 'System', 'cpu'], ['docker', 'Docker', 'box'],
];
const validView = (v) => (v && v !== 'home' && $(`#w-${v}`) ? v : 'home');
function phoneNav(shown) {
  const items = [['home', 'Home', 'home'], ...VIEWS.filter(([k]) => shown.includes(k))];
  if (items.length < 2) return null;
  return el('nav', { class: 'phone-nav', 'aria-label': 'Sections' }, items.map(([k, label, ic]) => el('button', {
    class: 'pn-b', 'data-view': k, onclick: () => setView(k),
  }, el('span', { class: 'pn-ic' }, svg(ICONS[ic] || ICONS.grid), el('i', { class: 'pn-badge', 'aria-hidden': 'true' })), el('span', { class: 'pn-l' }, k === 'services' ? (S.cfg.widgets.services.title || label) : label))));
}
function setView(v, scroll = true) {
  const layout = $('.layout');
  if (!layout) return;
  v = validView(v);
  layout.dataset.view = v;
  $$('.layout .widget').forEach((p) => p.classList.toggle('pv-on', p.id === `w-${v}`));
  $$('.phone-nav .pn-b').forEach((b) => { b.classList.toggle('on', b.dataset.view === v); if (b.dataset.view === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  sessionStorage.setItem(`view:${slug}`, v);
  if (scroll && window.matchMedia('(max-width: 720px)').matches) window.scrollTo({ top: 0 });
}
// Red badge on a tab when something in it is down
function updateNavBadges() {
  const set = (k, n) => {
    const b = $(`.phone-nav [data-view="${k}"] .pn-badge`);
    if (!b) return;
    b.textContent = n ? String(n) : ''; b.classList.toggle('on', !!n);
    const btn = b.closest('.pn-b');
    let sr = btn.querySelector('.pn-sr');
    if (!sr) { sr = el('span', { class: 'sr-only pn-sr' }); btn.append(sr); }
    sr.textContent = n ? `, ${n} need${n === 1 ? 's' : ''} attention` : '';
  };
  set('home', S.health ? S.health.down.length : 0);
  set('services', S.svcHealth ? S.svcHealth.down.length : 0);
  set('notices', openNotices().length);
  set('docker', S.docker && S.docker.containers ? S.docker.containers.filter((c) => c.state !== 'running' && !S.cfg.widgets.docker.hideStopped).length : 0);
}
// Swipe left/right between tabs; pull down from the top to refresh (phones)
(function touchGestures() {
  let x0 = 0, y0 = 0, t0 = 0, pulling = false, ind = null;
  const phone = () => window.matchMedia('(max-width: 720px)').matches;
  const busy = () => S.editing || document.querySelector('.modal-wrap.open, .drawer-wrap.open, .profile-menu') || document.body.classList.contains('is-dragging');
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || !phone() || busy()) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
    pulling = window.scrollY <= 0 && !e.target.closest('input, textarea, select, .dk-list, .cal-agenda');
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!pulling || !phone()) return;
    const dy = e.touches[0].clientY - y0;
    if (dy < 8 || window.scrollY > 0) { if (ind) ind.style.opacity = 0; return; }
    if (!ind) { ind = el('div', { class: 'ptr' }, svg(ICONS.refresh || ICONS.undo)); document.body.append(ind); }
    const d = Math.min(dy, 120);
    ind.style.opacity = Math.min(1, d / 70);
    ind.style.transform = `translate(-50%, ${d * 0.6}px) rotate(${d * 3}deg)`;
    ind.classList.toggle('ready', dy > 80);
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - x0, dy = t.clientY - y0;
    if (ind) {
      const go = ind.classList.contains('ready');
      const node = ind; ind = null;
      if (go) { node.classList.add('spin'); refreshAll().finally(() => node.remove()); } else node.remove();
      pulling = false;
      return;
    }
    pulling = false;
    if (!phone() || busy() || Date.now() - t0 > 600) return;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    const tabs = $$('.phone-nav .pn-b').map((b) => b.dataset.view);
    if (tabs.length < 2) return;
    const i = tabs.indexOf($('.layout').dataset.view);
    const next = tabs[Math.max(0, Math.min(tabs.length - 1, i + (dx < 0 ? 1 : -1)))];
    if (next !== tabs[i]) setView(next);
  }, { passive: true });
})();
async function refreshAll() {
  S.station = null;
  await Promise.allSettled([loadWeather(), loadStation(), loadCalendar(), loadStats(), loadDocker(), loadServices(true), loadStatus(true), loadNotices(), loadHam()]);
  toast('Updated', 'ok');
}

// ---- status bar
// Click the status at the top: list what's offline
function showDownList(anchor) {
  const h = S.health || { down: [], total: 0, up: 0 };
  popover(anchor, el('div', { class: 'down-list' },
    el('div', { class: 'muted small' }, h.down.length ? `${h.down.length} of ${h.total} offline` : `All ${h.total} apps online`),
    h.down.map((n) => el('div', { class: 'down-i' }, el('i', { class: 'dot', 'data-state': 'down' }), n))));
}
function statusbar() {
  return el('footer', { class: 'statusbar', 'aria-label': 'Status' }, el('span', { class: 'sb-status' }), el('span', { class: 'sb-right muted', title: `Commit ${S.info.build.sha}` }, `build ${S.info.build.number}`));
}

// ------------------------------------------------------------------ apps
export function iconNode(item, cls = '') {
  const letter = () => el('span', { class: 'letter' }, (item.name || '?').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).replace(/^(.)(.?)/, (m, a, b) => a.toUpperCase() + b.toLowerCase()) || '?');
  if (!item.icon) return letter();
  const img = el('img', { src: iconSrc(item.icon), alt: '', loading: 'lazy', draggable: 'false', class: cls });
  img.onerror = () => img.replaceWith(letter());
  return img;
}

function find(id) {
  const top = S.cfg.items;
  for (let i = 0; i < top.length; i++) {
    if (top[i].id === id) return { item: top[i], arr: top, index: i, folder: null };
    if (top[i].type === 'folder') {
      const f = top[i];
      const j = (f.items || []).findIndex((x) => x.id === id);
      if (j >= 0) return { item: f.items[j], arr: f.items, index: j, folder: f };
    }
  }
  return null;
}
function removeById(id) {
  const f = find(id);
  if (!f) return null;
  f.arr.splice(f.index, 1);
  return f.item;
}

function tile(item, ctx = 'top') {
  const isFolder = item.type === 'folder';
  const openNew = item.newTab ?? S.cfg.appearance.openInNewTab;
  const t = el(isFolder ? 'button' : 'a', {
    class: `tile${isFolder ? ' folder' : ''}`, 'data-id': item.id, title: item.description ? `${item.name}\n${item.description}` : item.name,
    href: isFolder ? null : safeUrl(item.url), target: !isFolder && openNew ? '_blank' : null, rel: isFolder ? null : 'noopener noreferrer',
    draggable: 'false', // our own drag, not the browser's link drag (which would cancel a held touch)
  });
  const ic = el('div', { class: 'tile-icon' });
  if (item.color) ic.style.setProperty('--tile-color', item.color);
  if (isFolder) {
    ic.append(el('div', { class: 'mini-grid' }, (item.items || []).slice(0, 9).map((a) => el('div', { class: 'mini', style: a.color ? { '--tile-color': a.color } : null }, iconNode(a)))));
  } else ic.append(iconNode(item));
  t.append(ic, el('span', { class: 'dot', 'data-dot': item.id }),
    el('div', { class: 'tile-text' }, el('div', { class: 'tile-label' }, item.name), item.description ? el('div', { class: 'tile-desc' }, item.description) : null,
      isFolder ? el('div', { class: 'tile-desc' }, `${(item.items || []).length} apps`) : null));
  if (S.editing) {
    t.append(el('span', { class: 'tile-del', title: 'Delete', 'aria-hidden': 'true', onclick: (e) => {
      e.preventDefault(); e.stopPropagation();
      deleteItem(item.id);
    } }, '×'));
    t.style.setProperty('--jiggle-delay', `${-Math.random()}s`);
  }
  t.addEventListener('click', (e) => {
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
    // Tapping a red/amber dot explains it instead of opening the app
    if (!S.editing && e.target.classList.contains('dot') && ['down', 'warn'].includes(e.target.dataset.state)) { e.preventDefault(); e.stopPropagation(); dotInfo(item.id, e.target); return; }
    if (S.editing) { e.preventDefault(); isFolder ? openFolder(item.id) : editApp(item.id); }
    else if (isFolder) { e.preventDefault(); openFolder(item.id); }
  });
  longPress(t);
  if (S.editing) dnd(t, item);
  // Keyboard (menu key or Shift+F10), and right-click while editing: the same quick actions
  t.addEventListener('contextmenu', (e) => {
    const keyboard = !e.pointerType || (e.pointerType !== 'mouse' && e.pointerType !== 'touch' && e.pointerType !== 'pen');
    if (!keyboard && !(S.editing && e.pointerType === 'mouse')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const st = ($(`[data-dot="${CSS.escape(item.id)}"]`, t) || {}).dataset || {};
    if (S.me.canEdit) tileMenu(t, item.id);
    else if (['down', 'warn'].includes(st.state)) dotInfo(item.id, t);
  });
  return t;
}

// Hold a tile (mouse, trackpad or finger) to enter edit mode, like a phone — and keep dragging it.
function longPress(t) {
  if (!S.me.canEdit || S.editing) return;
  let timer = null, sx = 0, sy = 0, held = false;
  const cancel = () => { clearTimeout(timer); timer = null; t.classList.remove('holding'); };
  // After a hold, moving the finger drags the app instead of scrolling the page. This has to be
  // a listener on the tile from the start: Chrome decides at touch-start whether it may block scrolling.
  t.addEventListener('touchmove', (ev) => { if ((held || S.drag) && ev.cancelable) ev.preventDefault(); }, { passive: false });
  let touchId = null;
  t.addEventListener('touchstart', (e) => { touchId = e.changedTouches[0].identifier; }, { passive: true });
  t.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    sx = e.clientX; sy = e.clientY;
    const pid = e.pointerId, id = t.dataset.id, isTouch = e.pointerType === 'touch';
    t.classList.add('holding');
    timer = setTimeout(() => {
      timer = null;
      t.classList.remove('holding');
      // The release after a hold must not open the app
      suppressClick = true;
      const clear = () => { setTimeout(() => (suppressClick = false), 80); window.removeEventListener('pointerup', clear); window.removeEventListener('pointercancel', clear); };
      window.addEventListener('pointerup', clear);
      window.addEventListener('pointercancel', clear);
      if (navigator.vibrate) navigator.vibrate(15);
      // Show quick actions. If they keep holding and move, it turns into a drag instead.
      const menu = tileMenu(t, id);
      const go = (x, y) => {
        if (Math.hypot(x - sx, y - sy) < 14) return;
        stop();
        if (menu) menu.close();
        // Drag this same tile: redrawing the grid now would take the element under the finger
        // away and the browser would stop sending us its moves.
        const found = find(id);
        if (found) startDrag({ clientX: x, clientY: y, pointerId: pid, touchId: isTouch ? touchId : null }, t, found.item);
      };
      const onMove = (ev) => { if (ev.pointerId === pid) go(ev.clientX, ev.clientY); };
      const onTouch = (ev) => { const p = [...ev.changedTouches].find((x) => x.identifier === touchId); if (p) go(p.clientX, p.clientY); };
      held = true;
      const stop = () => {
        held = false;
        window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', stop);
        window.removeEventListener('touchmove', onTouch); window.removeEventListener('touchend', stop); window.removeEventListener('touchcancel', stop);
      };
      if (isTouch) {
        window.addEventListener('touchmove', onTouch, { passive: true });
        window.addEventListener('touchend', stop);
        window.addEventListener('touchcancel', stop);
      } else {
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', stop);
      }
    }, 500);
  });
  t.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) cancel(); });
  ['pointerup', 'pointerleave', 'pointercancel', 'dragstart'].forEach((ev) => t.addEventListener(ev, () => timer && cancel()));
  t.addEventListener('contextmenu', (e) => {
    if (!e.pointerType || (e.pointerType !== 'mouse' && e.pointerType !== 'touch' && e.pointerType !== 'pen')) return; // keyboard: handled in tile()
    if (timer || e.pointerType !== 'mouse') { e.preventDefault(); return; }
    // Right-click on a computer: same quick actions
    if (!e.shiftKey) { e.preventDefault(); tileMenu(t, t.dataset.id); }
  });
}

export function renderApps() {
  const grid = $('#apps');
  if (!grid) return;
  const items = S.cfg.items;
  grid.replaceChildren(...items.map((it) => tile(it)));
  if (S.editing) {
    grid.append(el('button', { class: 'tile add-tile', onclick: () => editApp(null) }, el('div', { class: 'tile-icon' }, svg(ICONS.plus)), el('div', { class: 'tile-text' }, el('div', { class: 'tile-label' }, 'Add app'))));
  }
  if (!items.length && !S.editing) {
    grid.append(el('div', { class: 'empty panel' }, el('h2', { class: 'h3' }, 'No apps yet'),
      el('p', { class: 'muted' }, S.me.canEdit ? 'Tap the pencil, then paste a web address or pick one of your Docker containers. You can also import Heimdall from Settings → Import.' : 'Log in to add apps.')));
  }
  renderSuggestions();
  applyStatus();
}

// ---- Docker suggestions: while editing, containers with a web page that aren't on the page yet
const normName = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const hostPort = (u) => { try { const x = new URL(u); return `${x.hostname}:${x.port || (x.protocol === 'https:' ? 443 : 80)}`; } catch { return ''; } };
function suggestions() {
  const hidden = new Set(S.cfg.appearance.hiddenSuggestions || []);
  const apps = allApps();
  const names = new Set(apps.flatMap((a) => [normName(a.name), normName(a.container)]).filter(Boolean));
  const urls = new Set(apps.map((a) => hostPort(a.url)).filter(Boolean));
  return (S.dockerAll || []).filter((c) => c.url && c.state === 'running' && !hidden.has(c.name)
    && !names.has(normName(c.name)) && !names.has(normName(c.title)) && !urls.has(hostPort(c.url)));
}
function renderSuggestions() {
  const box = $('#suggest');
  if (!box) return;
  const list = S.editing ? suggestions() : [];
  if (!list.length) return box.replaceChildren();
  box.replaceChildren(el('div', { class: 'suggest' },
    el('span', { class: 'suggest-h' }, svg(ICONS.box), 'From Docker'),
    el('div', { class: 'suggest-list' }, ...list.slice(0, S.suggestAll ? list.length : 12).map((c) => el('div', { class: 'chip' },
      el('button', { class: 'chip-add', title: `Add ${c.title} (${c.url})`, onclick: () => undoable(`Added “${c.title}”`, () => {
        S.cfg.items.push({ id: newId(), type: 'app', name: c.title, url: c.url, icon: c.icon || '', color: '', description: '', container: c.name, ping: true, kind: 'app' });
      }) }, el('span', { class: 'chip-ic tile-icon' }, iconNode({ name: c.title, icon: c.icon })), el('span', {}, c.title), svg(ICONS.plus)),
      el('button', { class: 'chip-x', title: 'Don’t suggest this one', onclick: () => {
        S.cfg.appearance.hiddenSuggestions = [...(S.cfg.appearance.hiddenSuggestions || []), c.name];
        save(); renderSuggestions(); toast(`Won’t suggest ${c.title} again`, 'info', 5000, { label: 'Undo', run: () => { S.cfg.appearance.hiddenSuggestions = S.cfg.appearance.hiddenSuggestions.filter((x) => x !== c.name); save(); renderSuggestions(); } });
      } }, '×'))),
      list.length > 12 && !S.suggestAll ? el('button', { class: 'chip chip-more', type: 'button', onclick: () => { S.suggestAll = true; renderSuggestions(); } }, `+${list.length - 12} more`) : null)));
}

const hostOf = (u) => { try { return new URL(safeUrl(u)).hostname; } catch { return 'that address'; } };
// Look for a site's icon by loading it in this browser (it can reach names the server can't)
function browserSiteIcon(url) {
  let base;
  try { base = new URL(url); } catch { return Promise.resolve(''); }
  if (!/^https?:$/.test(base.protocol)) return Promise.resolve('');
  const cands = ['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png', '/favicon.svg', '/favicon.png', '/favicon.ico', '/favicon-32x32.png'].map((p) => new URL(p, base.origin).toString());
  const tryOne = (src) => new Promise((res) => {
    const img = new Image(); const t = setTimeout(() => { img.src = ''; res(false); }, 4000);
    img.onload = () => { clearTimeout(t); res(img.naturalWidth > 0); };
    img.onerror = () => { clearTimeout(t); res(false); };
    img.src = src;
  });
  return (async () => { for (const c of cands) if (await tryOne(c)) return c; return ''; })();
}

// ---- Quick add: paste a web address (anywhere while editing) and it becomes an app
const looksLikeUrl = (t) => /^(https?:\/\/\S+|[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?|[a-z0-9-]+:\d+(\/\S*)?)$/i.test(t);
export async function quickAdd(text) {
  const t = toast('Looking it up…', 'info', 15000);
  let info;
  try { info = await api('GET', `/api/link-info?url=${encodeURIComponent(text)}`); } catch (e) { return toast(e.message, 'error'); }
  document.querySelectorAll('.toast').forEach((x) => x.textContent.startsWith('Looking it up') && x.remove());
  const a = { id: newId(), type: 'app', name: info.name, url: info.url, icon: info.icon || '', color: '', description: '', ping: info.kind !== 'link', kind: info.kind };
  undoable(`Added “${a.name}” as ${a.kind === 'link' ? 'a website' : 'an app'}`, () => {
    if (openFolderId && find(openFolderId)) find(openFolderId).item.items.push(a); else S.cfg.items.push(a);
  });
  return a;
}
document.addEventListener('paste', (e) => {
  if (!S.editing || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.querySelector('.drawer-wrap.open') || [...document.querySelectorAll('.modal-wrap.open')].some((w) => !w.querySelector('.folder-modal'))) return;
  const text = (e.clipboardData.getData('text') || '').trim();
  if (!looksLikeUrl(text)) return;
  e.preventDefault();
  quickAdd(text);
});

// Drag & drop with pointer events (mouse, trackpad and touch alike — no native HTML5 drag).
// Drop over another app's icon → make a folder (or join it); drop beside a tile → reorder.
let suppressClick = false;
function dnd(t, item) {
  t.draggable = false;
  t.addEventListener('dragstart', (e) => e.preventDefault()); // stop the browser dragging the link/image
  t.addEventListener('pointerdown', (e) => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || e.target.closest('.tile-del')) return;
    startDrag(e, t, item);
  });
}

function startDrag(e, t, item) {
  const sx = e.clientX, sy = e.clientY, pid = e.pointerId;
  let ghost = null, offX = 0, offY = 0, overEl = null, zone = null;
  const clearMarks = () => $$('.drop-before,.drop-after,.drop-merge,.folder-dropout.over').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-merge', 'over'));
  const begin = () => {
    S.drag = { id: item.id };
    const ic = t.querySelector('.tile-icon');
    const r = ic.getBoundingClientRect();
    offX = sx - r.left; offY = sy - r.top;
    const clone = ic.cloneNode(true);
    Object.assign(clone.style, { width: `${r.width}px`, height: `${r.height}px` });
    ghost = el('div', { class: 'apps-grid drag-ghost' }, clone);
    document.body.append(ghost);
    t.classList.add('dragging');
    document.body.classList.add('is-dragging');
    $$('.folder-dropout').forEach((x) => x.classList.add('show'));
  };
  const locate = (x, y) => {
    clearMarks(); overEl = null; zone = null;
    const hit = document.elementFromPoint(x, y);
    if (!hit) return;
    const out = hit.closest('.folder-dropout');
    if (out) { out.classList.add('over'); zone = 'out'; return; }
    const tt = hit.closest('.tile[data-id]');
    if (tt) {
      if (tt.dataset.id === item.id) return;
      overEl = tt; zone = dropZone(tt, item, x, y);
      tt.classList.add(`drop-${zone}`);
      return;
    }
    const grid = hit.closest('.apps-grid');
    if (grid && !hit.closest('.tile')) { overEl = grid; zone = 'end'; }
  };
  const move = (ev) => {
    if (ev.pointerId !== pid) return;
    if (!ghost) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return;
      begin();
    }
    ev.preventDefault();
    ghost.style.transform = `translate(${ev.clientX - offX}px, ${ev.clientY - offY}px)`;
    locate(ev.clientX, ev.clientY);
    if (ev.clientY < 60) window.scrollBy(0, -14); else if (ev.clientY > innerHeight - 60) window.scrollBy(0, 14);
  };
  const end = (ev) => {
    if (ev.pointerId !== pid) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('touchmove', tmove);
    window.removeEventListener('touchend', tend);
    window.removeEventListener('touchcancel', tend);
    if (!ghost) return; // it was a plain click/tap
    suppressClick = true; setTimeout(() => (suppressClick = false), 80);
    ghost.remove();
    t.classList.remove('dragging');
    document.body.classList.remove('is-dragging');
    $$('.folder-dropout').forEach((x) => x.classList.remove('show', 'over'));
    clearMarks();
    S.drag = null;
    if (ev.type !== 'pointercancel') applyDrop(item.id, overEl, zone);
  };
  // Touch drags started from a hold follow touch events: Chrome cancels the pointer as soon as the
  // finger moves (it expected a scroll), but keeps sending touch events.
  const tid = e.touchId;
  const pick = (ev) => [...ev.changedTouches].find((x) => x.identifier === tid);
  const tmove = (ev) => { const p = pick(ev); if (p) move({ pointerId: pid, clientX: p.clientX, clientY: p.clientY, preventDefault: () => ev.cancelable && ev.preventDefault() }); };
  const tend = (ev) => { const p = pick(ev); if (p) end({ pointerId: pid, type: ev.type === 'touchcancel' ? 'pointercancel' : 'pointerup' }); };
  if (tid != null) {
    window.addEventListener('touchmove', tmove, { passive: false });
    window.addEventListener('touchend', tend);
    window.addEventListener('touchcancel', tend);
  } else {
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
}

function dropZone(tt, dragged, x, y) {
  const target = find(tt.dataset.id);
  const r = tt.getBoundingClientRect();
  // Only an app can go into a folder, and folders live on the main grid (no folders inside folders)
  if (target && !target.folder && dragged.type === 'app') {
    const ic = tt.querySelector('.tile-icon').getBoundingClientRect();
    const pad = Math.min(ic.width, 64) * 0.1;
    if (x > ic.left + pad && x < ic.right - pad && y > ic.top - pad && y < ic.bottom + pad) return 'merge';
  }
  return x < r.left + r.width / 2 ? 'before' : 'after';
}

function applyDrop(dragId, overEl, zone) {
  if (!zone) return;
  const from = find(dragId);
  if (!from) return;
  if (zone === 'out') {
    if (!from.folder) return;
    const folderId = from.folder.id;
    const it = removeById(dragId);
    S.cfg.items.splice(S.cfg.items.findIndex((x) => x.id === folderId) + 1, 0, it);
  } else if (zone === 'end') {
    const it = removeById(dragId);
    const f = overEl.classList.contains('folder-grid') && it.type === 'app' ? find(openFolderId) : null;
    (f ? f.item.items : S.cfg.items).push(it);
  } else {
    const targetId = overEl.dataset.id;
    const moved = removeById(dragId);
    const target = find(targetId);
    if (!target) { S.cfg.items.push(moved); }
    else if (zone === 'merge') {
      if (target.item.type === 'folder') { target.item.items.push(moved); toast(`Moved into ${target.item.name}`, 'ok'); }
      else { target.arr[target.index] = { id: newId(), type: 'folder', name: 'New Folder', items: [target.item, moved] }; toast('Folder created — click it to rename', 'ok'); }
    } else {
      const arr = moved.type === 'folder' && target.folder ? S.cfg.items : target.arr;
      const idx = arr === target.arr ? target.index + (zone === 'after' ? 1 : 0) : arr.length;
      arr.splice(idx, 0, moved);
    }
  }
  save(); renderApps(); refreshFolder();
}

// ------------------------------------------------------------------ folders
let openFolderId = null, folderModal = null;
function openFolder(id) {
  openFolderId = id;
  const f = find(id);
  if (!f) return;
  const title = S.editing
    ? el('input', { class: 'folder-name-input', value: f.item.name, oninput: (e) => { f.item.name = e.target.value; save(); }, onchange: renderApps })
    : f.item.name;
  folderModal = modal({ title: '', label: `Folder: ${f.item.name}`, className: 'folder-modal', body: el('div', {}, el('div', { class: 'folder-title' }, title), el('div', { class: 'apps-grid folder-grid' }),
    S.editing ? el('div', { class: 'folder-dropout' }, 'Drop here to move out of the folder') : null),
  onClose: () => { openFolderId = null; folderModal = null; renderApps(); } });
  refreshFolder();
}
function refreshFolder() {
  if (!folderModal) return;
  const f = find(openFolderId);
  if (!f) return folderModal.close();
  const grid = $('.folder-grid', folderModal.root);
  grid.replaceChildren(...f.item.items.map((a) => tile(a, f.item.id)));
  // Anyone who can edit can add straight into the open folder, in or out of edit mode
  if (S.me.canEdit) grid.append(el('button', { class: 'tile add-tile', onclick: () => editApp(null, f.item.id) }, el('div', { class: 'tile-icon' }, svg(ICONS.plus)), el('div', { class: 'tile-text' }, el('div', { class: 'tile-label' }, 'Add app'))));
  applyStatus();
}
// Undo: keep a copy of the apps before a change, offer to put it back
function undoable(msg, change) {
  const before = JSON.parse(JSON.stringify(S.cfg.items));
  change();
  save(); renderApps(); refreshFolder(); loadStatus();
  toast(msg, 'info', 7000, { label: 'Undo', run: () => { S.cfg.items = before; save(); renderApps(); refreshFolder(); loadStatus(); toast('Undone', 'ok'); } });
}
function deleteItem(id) {
  const f = find(id);
  if (!f) return;
  undoable(`Deleted “${f.item.name}”${f.item.type === 'folder' && f.item.items.length ? ` and ${f.item.items.length} apps` : ''}`, () => removeById(id));
}
function moveItem(id, folderId) {
  const f = find(id);
  if (!f) return;
  const dest = folderId === '__new' ? null : folderId ? find(folderId) : null;
  undoable(folderId === '__new' ? `Made a folder for “${f.item.name}”` : folderId ? `Moved “${f.item.name}” into ${dest.item.name}` : `Moved “${f.item.name}” to the main screen`, () => {
    const it = removeById(id);
    if (folderId === '__new') { const nf = { id: newId(), type: 'folder', name: 'New Folder', items: [it] }; S.cfg.items.splice(f.folder ? S.cfg.items.length : f.index, 0, nf); setTimeout(() => openFolder(nf.id), 300); }
    else if (dest) dest.item.items.push(it);
    else S.cfg.items.push(it);
  });
}
function setKind(id, kind) {
  const f = find(id);
  if (!f) return;
  undoable(kind === 'link' ? `“${f.item.name}” is now a website: no status dot` : `“${f.item.name}” is now an app: it gets a status dot`, () => { f.item.kind = kind; f.item.ping = kind === 'app'; });
}
// Check one app right now (skips the 45 s cache) and say what happened
async function checkNow(id, anchor) {
  const f = find(id);
  if (!f) return;
  toast(`Checking ${f.item.name}…`);
  await loadStatus(true);
  const s = S.status[id] || {};
  if (anchor && anchor.isConnected) dotInfo(id, anchor);
  else toast(`${f.item.name}: ${statusText(s)}`, s.up === false || (s.container && s.container.state !== 'running') ? 'error' : 'ok');
}
function statusText(s) {
  if (!s || s.kind === 'link') return 'website — not checked';
  if (s.container) return `container ${s.container.name} ${s.container.state === 'running' ? (s.container.health === 'unhealthy' ? 'running but unhealthy' : 'running') : s.container.state === 'missing' ? 'not found' : s.container.state}`;
  if ('up' in s) return `${s.up ? 'up' : 'down'}${s.via && s.via !== 'http' ? ` (${s.via === 'tcp' ? 'port check' : 'ping'})` : ''}${s.code ? ` · HTTP ${s.code}` : ''}${s.error ? ` · ${s.error}` : ''}${s.ms != null ? ` · ${s.ms} ms` : ''}`;
  return 'not checked';
}

// Hold a tile: quick actions. Keep holding and move to drag it instead.
function tileMenu(t, id) {
  const f = find(id);
  if (!f) return null;
  const it = f.item, isFolder = it.type === 'folder';
  const folders = S.cfg.items.filter((x) => x.type === 'folder' && x.id !== (f.folder && f.folder.id));
  const st = S.status[id] || {};
  const isLink = st.kind === 'link' || it.kind === 'link';
  const move = (d) => () => {
    const j = f.index + d;
    if (j < 0 || j >= f.arr.length) return;
    f.arr.splice(f.index, 1); f.arr.splice(j, 0, it);
    save(); if (f.folder) refreshFolder(); else renderApps();
    announce(`${it.name} moved ${d < 0 ? 'earlier' : 'later'}, position ${j + 1} of ${f.arr.length}`);
    setTimeout(() => { const n = $(`.tile[data-id="${CSS.escape(id)}"]`); if (n) n.focus(); }, 30);
  };
  const down = ['down', 'warn'].includes((t.querySelector('.dot') || { dataset: {} }).dataset.state);
  return popover(t, [
    { node: el('div', { class: 'pop-h' }, it.name) },
    down ? { label: 'Why is it offline?', icon: ICONS.pulse, run: () => dotInfo(id, t) } : null,
    f.index > 0 ? { label: 'Move earlier', icon: ICONS.chevL, run: move(-1) } : null,
    f.index < f.arr.length - 1 ? { label: 'Move later', icon: ICONS.chevR, run: move(1) } : null,
    !isFolder ? { label: 'Edit', icon: ICONS.edit, run: () => editApp(id) } : { label: 'Open folder', icon: ICONS.folder, run: () => openFolder(id) },
    !isFolder ? { label: 'Move to folder', icon: ICONS.folder, sub: [
      f.folder ? { label: 'Main screen', icon: ICONS.grid, run: () => moveItem(id, '') } : null,
      ...folders.map((x) => ({ label: x.name, icon: ICONS.folder, run: () => moveItem(id, x.id) })),
      { label: 'Make a new folder', icon: ICONS.plus, run: () => moveItem(id, '__new') },
    ] } : null,
    !isFolder && !isLink ? { label: 'Check now', icon: ICONS.refresh, run: () => checkNow(id) } : null,
    !isFolder ? (isLink ? { label: 'Treat as an app (status dot)', icon: ICONS.pulse, run: () => setKind(id, 'app') } : { label: 'It’s a website (no dot)', icon: ICONS.globe, run: () => setKind(id, 'link') }) : null,
    { label: 'Rearrange apps', icon: ICONS.grid, run: () => { if (!S.editing) toggleEdit(); } },
    { label: 'Delete', icon: ICONS.x, danger: true, run: () => deleteItem(id) },
  ], { className: 'tile-pop' });
}

// Tap a red/amber dot: why, and how to fix it
function dotInfo(id, anchor) {
  const f = find(id);
  if (!f) return;
  const s = S.status[id] || {};
  const down = s.container ? s.container.state !== 'running' || s.container.health === 'unhealthy' : s.up === false;
  const tips = [];
  if (!s.container && s.error && /refused|unreachable|timed out|DNS|not found/i.test(s.error)) tips.push('The dashboard’s server couldn’t reach it. If it opens fine for you, it may only be reachable by a name or address the container can’t see: try the LAN IP, a port or ping check, or HOST_OVERRIDES.');
  if (s.container && s.container.state === 'missing') tips.push('The linked container wasn’t found: it may have been renamed. Pick it again in the app’s editor.');
  popover(anchor, [
    { node: el('div', { class: 'pop-h' }, el('i', { class: `pop-dot ${down ? 'down' : 'ok'}` }), f.item.name) },
    { node: el('div', { class: 'pop-txt' }, statusText(s)) },
    ...tips.map((x) => ({ node: el('div', { class: 'pop-txt muted small' }, x) })),
    { label: 'Check again', icon: ICONS.refresh, run: () => checkNow(id, anchor) },
    S.me.canEdit && !s.container ? { label: 'It’s a website — hide the dot', icon: ICONS.globe, run: () => setKind(id, 'link') } : null,
    S.me.canEdit ? { label: 'Change how it’s checked', icon: ICONS.edit, run: () => editApp(id) } : null,
  ], { className: 'dot-pop' });
}

function addFolder() {
  const f = { id: newId(), type: 'folder', name: 'New Folder', items: [] };
  S.cfg.items.push(f);
  save(); renderApps(); openFolder(f.id);
}

// ------------------------------------------------------------------ app editor
async function loadDockerList() {
  try { const d = await api('GET', '/api/docker/containers'); S.dockerAll = d.available ? d.containers : []; } catch { S.dockerAll = []; }
  renderSuggestions();
}
export async function editApp(id, intoFolder = null) {
  const existing = id ? find(id) : null;
  const a = existing ? { ...existing.item } : { id: newId(), type: 'app', name: '', url: '', icon: '', color: '', description: '', container: '', ping: true };
  const cur = existing && existing.folder ? existing.folder.id : intoFolder || '';
  if (!S.dockerAll) await loadDockerList();

  const preview = el('div', { class: 'icon-preview tile-icon' });
  const drawPreview = () => {
    preview.replaceChildren(iconNode({ ...a }));
    a.color ? preview.style.setProperty('--tile-color', a.color) : preview.style.removeProperty('--tile-color');
  };
  const nameI = el('input', { value: a.name, placeholder: existing ? 'Plex' : 'Plex  (or leave it: the address fills it in)', oninput: (e) => (a.name = e.target.value) });
  const urlI = el('input', { value: a.url, placeholder: existing ? 'http://192.168.1.12:32400' : 'Paste an address: name and icon fill in', inputmode: 'url', autocapitalize: 'off', oninput: (e) => (a.url = e.target.value.trim()) });
  // New app: once an address is typed or pasted, fill in the name, icon and type from the site
  let filledFor = '', filling = null;
  const fillFromUrl = () => {
    const u = a.url;
    if (existing || !u || !looksLikeUrl(u)) return Promise.resolve();
    if (u === filledFor) return filling || Promise.resolve(); // already looked up, or still on its way
    filledFor = u;
    urlI.classList.add('busy');
    filling = (async () => {
      try {
        const info = await api('GET', `/api/link-info?url=${encodeURIComponent(u)}`);
        if (a.url !== u) return;
        a.url = info.url; urlI.value = info.url;
        if (!a.name.trim()) { a.name = info.name; nameI.value = info.name; }
        if (!a.icon && info.icon) setIcon(info.icon);
        if (!a.kind) { a.kind = info.kind; a.ping = info.kind !== 'link'; if (typeSel) typeSel.value = info.kind; }
      } catch {} finally { urlI.classList.remove('busy'); }
    })();
    return filling;
  };
  urlI.addEventListener('change', fillFromUrl);
  urlI.addEventListener('paste', () => setTimeout(fillFromUrl, 0));
  let typeSel = null;
  const iconI = el('input', { value: a.icon, placeholder: 'di:plex  or  https://…/icon.png', oninput: debounce((e) => { a.icon = e.target.value.trim(); drawPreview(); }, 300) });
  const setIcon = (v) => { a.icon = v; iconI.value = v; drawPreview(); };
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { toast(e.message, 'error'); } btn.disabled = false; };
  // The site's own icon: fetched by the server (stored locally), else loaded from this browser
  const useSiteIcon = async (quiet) => {
    let err;
    try { const r = await api('GET', `/api/icons/favicon?url=${encodeURIComponent(safeUrl(a.url))}`); setIcon(r.url); return true; } catch (x) { err = x; }
    const found = await browserSiteIcon(safeUrl(a.url));
    if (found) { setIcon(found); toast('Using the icon straight from the site. The dashboard server can’t reach it, so it isn’t stored locally.', 'info', 7000); return true; }
    if (quiet) return false;
    const dns = /ENOTFOUND|EAI_AGAIN|DNS/i.test(err.message);
    toast(dns ? `The dashboard server can’t look up ${hostOf(a.url)}, and this browser found no icon there either. Upload one, or set HOST_OVERRIDES so the server can reach your home names.` : `No site icon found: ${err.message}`, 'error', 9000);
    return false;
  };
  const colorI = el('input', { type: 'color', value: a.color || '#222222', oninput: (e) => { a.color = e.target.value; drawPreview(); } });
  const folders = S.cfg.items.filter((x) => x.type === 'folder');
  let folderSel = cur;
  const containers = S.dockerAll || [];

  const body = el('div', { class: 'form' },
    el('div', { class: 'icon-row' }, preview, el('div', { class: 'grow' },
      field('Name', nameI),
      field('Address', urlI))),
    field('Icon', iconI, 'Use di:name for dashboard-icons (e.g. di:sonarr), a URL, or upload your own.'),
    el('div', { class: 'btn-row' },
      el('button', { class: 'btn small', onclick: (e) => busy(e.currentTarget, async () => {
        const [f] = await pickFile('image/*'); if (!f) return;
        const r = await api('POST', `/api/u/${slug}/upload?kind=icon&name=${encodeURIComponent(f.name)}`, f, { raw: true, headers: { 'Content-Type': f.type || 'application/octet-stream' } });
        setIcon(r.url);
      }) }, svg(ICONS.upload), 'Upload'),
      el('button', { class: 'btn small', onclick: (e) => busy(e.currentTarget, async () => {
        const r = await api('GET', `/api/icons/guess?name=${encodeURIComponent(a.name)}&url=${encodeURIComponent(a.url)}`);
        if (r.icon) return setIcon(r.icon);
        if (!a.url) return toast('No matching icon in dashboard-icons. Add the address to try the site’s own icon.', 'warn');
        if (!(await useSiteIcon(true))) toast(`No icon found for “${a.name}”: not in dashboard-icons, and the site has none we could load. Upload one instead.`, 'warn', 8000);
      }) }, 'Find icon'),
      el('button', { class: 'btn small', onclick: (e) => busy(e.currentTarget, () => useSiteIcon(false)) }, 'Use site icon'),
      el('button', { class: 'btn small', title: 'Download the icon into the dashboard so it works offline', onclick: (e) => busy(e.currentTarget, async () => {
        if (!a.icon || a.icon.startsWith('/')) return toast('Icon is already stored locally', 'info');
        const r = await api('POST', '/api/icons/cache', { url: a.icon }); setIcon(r.url); toast('Icon saved locally', 'ok');
      }) }, 'Save locally')),
    el('div', { class: 'grid2' },
      field('Tile color', el('div', { class: 'inline' }, colorI, el('button', { class: 'btn small', onclick: () => { a.color = ''; drawPreview(); } }, 'None'))),
      field('Folder', select([['', '— None (main grid) —'], ...folders.map((f) => [f.id, f.name])], cur, (v) => (folderSel = v)))),
    field('Description', el('input', { value: a.description || '', placeholder: 'Optional subtitle / tooltip', oninput: (e) => (a.description = e.target.value) })),
    containers.length ? field('Status from Docker container', select([['', 'Automatic — match by name'], ['__none', 'None — check the web address'], ...containers.map((c) => [c.name, `${c.name}  (${c.state})`])], a.container || (a.autoContainer === false ? '__none' : ''), (v) => {
      a.autoContainer = v !== '__none';
      a.container = v === '__none' ? '' : v;
      const c = containers.find((x) => x.name === v);
      if (c) {
        if (!a.name) { a.name = c.title; nameI.value = c.title; }
        if (!a.url && c.url) { a.url = c.url; urlI.value = c.url; }
        if (!a.icon && c.icon) setIcon(c.icon);
      }
    }), 'A running container shows as online. “Automatic” picks a container whose name matches this app.') : null,
    el('div', { class: 'grid2' },
      field('Type', typeSel = select([['', 'Automatic — detect'], ['app', 'App — show online / offline'], ['link', 'Website — no status dot']], a.kind || (a.ping === false ? 'link' : ''), (v) => {
        if (v) a.kind = v; else delete a.kind;
        a.ping = v !== 'link';
      }), 'Apps you host get a green / red dot. Websites (Gemini, Gmail…) never do. Automatic treats home-network addresses as apps and anything else as a website.'),
      checkField(a),
      field('Open in', select([['', 'Default'], ['new', 'New tab'], ['same', 'Same tab']], a.newTab === true ? 'new' : a.newTab === false ? 'same' : '', (v) => { if (v === '') delete a.newTab; else a.newTab = v === 'new'; }))));
  drawPreview();

  const commit = async () => {
    if (!a.name.trim() && a.url && !existing) await fillFromUrl();
    if (!a.name.trim()) return toast('Give it a name', 'warn');
    if (existing) removeById(a.id);
    if (!existing && !a.icon) autoIcon(a);
    if (folderSel) {
      const f = find(folderSel);
      if (f && existing && existing.folder && existing.folder.id === folderSel) f.item.items.splice(existing.index, 0, a);
      else if (f) f.item.items.push(a);
    } else if (existing && !existing.folder) S.cfg.items.splice(existing.index, 0, a);
    else S.cfg.items.push(a);
    save(); renderApps(); refreshFolder(); m.close();
    setTimeout(loadStatus, 1500);
  };
  const m = modal({
    title: existing ? `Edit ${a.name}` : 'Add app', body,
    actions: [
      existing ? el('button', { class: 'btn danger left', onclick: () => { m.close(); deleteItem(a.id); } }, 'Delete') : null,
      el('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
      el('button', { class: 'btn primary', onclick: commit }, existing ? 'Save' : 'Add'),
    ],
  });
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { commit(); } });
  if (!existing && !matchMedia('(pointer: coarse)').matches) setTimeout(() => nameI.focus(), 50);
}
// How an app's online dot is worked out: automatic (container, else the web address), or an explicit check.
function checkField(a) {
  const c = a.check || {};
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { toast(e.message, 'error'); } btn.disabled = false; };
  const HINT = {
    '': 'A matching Docker container, otherwise the web address above.',
    http: 'Web page: up when it answers (any HTTP code below 500).',
    tcp: 'Port: up when a TCP connection opens. For things without a web page: SSH 22, SMB 445, MQTT 1883, databases…',
    ping: 'Ping: up when the host answers ICMP ping. Good for printers, switches, access points, cameras.',
  };
  const PH = { '': '', http: 'Leave empty to check the address above, or http://192.168.1.20:8080/health', tcp: '192.168.1.20:445   (empty = host and port of the address above)', ping: '192.168.1.20   (empty = host of the address above)' };
  const target = el('input', { value: c.target || '', placeholder: PH[c.type || ''], oninput: (e) => { a.check = { ...(a.check || {}), target: e.target.value.trim() }; } });
  const hint = el('div', { class: 'muted small' }, HINT[c.type || '']);
  const targetRow = el('div', { style: { display: c.type ? '' : 'none' } }, target);
  const result = el('div', { class: 'small' });
  return field('Online check', el('div', { class: 'stack' },
    el('div', { class: 'inline' },
      select([['', 'Automatic'], ['http', 'Web page (HTTP)'], ['tcp', 'Port (TCP)'], ['ping', 'Ping (ICMP)']], c.type || '', (v) => {
        if (v) a.check = { ...(a.check || {}), type: v }; else delete a.check;
        target.placeholder = PH[v]; hint.textContent = HINT[v]; targetRow.style.display = v ? '' : 'none'; result.textContent = '';
      }),
      el('button', { class: 'btn small', type: 'button', onclick: (e) => busy(e.currentTarget, async () => {
        const ch = a.check || {};
        const r = await api('POST', `/api/u/${slug}/services/test`, { type: ch.type || 'http', target: ch.target || a.url, name: a.name });
        const row = r.rows && r.rows[0];
        result.className = `small ${row && row.state === 'up' ? 'ok' : 'err'}`;
        result.textContent = r.error || (row ? `${row.state === 'up' ? 'Up' : 'Down'}${row.ms != null ? ` · ${row.ms} ms` : ''}${row.detail ? ` · ${row.detail}` : ''}` : '');
      }) }, 'Test')),
    targetRow, hint, result));
}

// Fill in an icon in the background for new apps without one
async function autoIcon(a) {
  try {
    const r = await api('GET', `/api/icons/guess?name=${encodeURIComponent(a.name)}&url=${encodeURIComponent(a.url)}`);
    if (r.icon && !a.icon) { a.icon = r.icon; save(); renderApps(); refreshFolder(); }
  } catch {}
}

// ------------------------------------------------------------------ status dots
async function loadStatus(fresh) {
  try { S.status = await api('GET', `/api/u/${slug}/status${fresh && S.me.canEdit ? '?fresh=1' : ''}`); } catch { return; }
  applyStatus();
}
function applyStatus() {
  const st = S.status || {};
  let up = 0, total = 0, down = [];
  for (const a of allApps()) {
    const s = st[a.id];
    if (!s) continue;
    let state = '';
    if (s.container) state = s.container.state === 'running' ? (s.container.health === 'unhealthy' ? 'warn' : 'up') : 'down';
    else if ('up' in s) state = s.up ? 'up' : 'down';
    if (!state) continue;
    total++;
    if (state === 'up') up++; else down.push(a.name);
    if (S.cfg.appearance.statusDots === false) continue;
    $$(`[data-dot="${CSS.escape(a.id)}"]`).forEach((d) => {
      d.dataset.state = state;
      d.replaceChildren(el('span', { class: 'sr-only' }, state === 'up' ? ', online' : state === 'down' ? ', offline' : ', needs attention'));
      d.title = [s.via && s.via !== 'http' ? (s.via === 'tcp' ? 'port check' : 'ping') : '', s.code ? `HTTP ${s.code}` : s.error || s.detail || '', s.ms != null ? `${s.ms} ms` : '', s.container ? `container ${s.container.name}: ${s.container.status || s.container.state}` : ''].filter(Boolean).join(' · ');
    });
  }
  // Folder dot: warn if anything inside is down
  for (const f of S.cfg.appearance.statusDots === false ? [] : S.cfg.items.filter((x) => x.type === 'folder')) {
    const anyDown = (f.items || []).some((a) => down.includes(a.name));
    $$(`[data-dot="${CSS.escape(f.id)}"]`).forEach((d) => { d.dataset.state = anyDown ? 'down' : ''; d.replaceChildren(anyDown ? el('span', { class: 'sr-only' }, ', something inside is offline') : ''); });
  }
  const sb = $('.statusbar .sb-status');
  const jarvis = S.cfg.theme === 'jarvis';
  if (sb) {
    if (!total) sb.textContent = jarvis ? 'SYSTEMS ONLINE' : '';
    else if (!down.length) sb.textContent = jarvis ? `ALL SYSTEMS NOMINAL · ${up}/${total} SERVICES ONLINE` : `All ${total} services online`;
    else sb.textContent = jarvis ? `WARNING · ${down.length} SERVICE${down.length > 1 ? 'S' : ''} OFFLINE: ${down.join(', ').toUpperCase()}` : `${up}/${total} online — offline: ${down.join(', ')}`;
    sb.dataset.state = down.length ? 'down' : 'ok';
  }
  // The same status at the top right, shortened to fit (the full list is a click away)
  const ts = $('.top-status');
  if (ts) {
    ts.hidden = !total;
    const long = !down.length
      ? (jarvis ? `ALL SYSTEMS NOMINAL · ${up}/${total} SERVICES ONLINE` : `All ${total} services online`)
      : (jarvis ? `WARNING · ${down.length} SERVICE${down.length > 1 ? 'S' : ''} OFFLINE` : `${down.length} offline · ${up}/${total} online`);
    const short = !down.length ? (jarvis ? `NOMINAL · ${up}/${total}` : `${up}/${total} online`) : (jarvis ? `${down.length} OFFLINE` : `${down.length} offline`);
    ts.querySelector('.ts-long').textContent = long;
    ts.querySelector('.ts-short').textContent = short;
    ts.title = down.length ? `Offline: ${down.join(', ')}` : `${up} of ${total} online`;
    ts.setAttribute('aria-label', `${down.length ? `${down.length} offline: ${down.join(', ')}` : `All ${total} online`}. Show the list`);
    ts.dataset.state = down.length ? 'down' : 'ok';
  }
  // Tell screen-reader users when something goes down or comes back (not on the first load)
  if (S.health && total) {
    const was = S.health.down || [];
    const gone = down.filter((n) => !was.includes(n)), back = was.filter((n) => !down.includes(n) && allApps().some((x) => x.name === n));
    if (gone.length) announce(`${gone.join(', ')} ${gone.length > 1 ? 'are' : 'is'} offline`, true);
    if (back.length) announce(`${back.join(', ')} ${back.length > 1 ? 'are' : 'is'} back online`);
  }
  S.health = { up, total, down };
  renderBriefing();
  updateNavBadges();
}

// ------------------------------------------------------------------ timers / boot animation
function startTimers() {
  S.timers.forEach(clearInterval);
  const every = (ms, fn) => { fn(); S.timers.push(setInterval(() => { if (!document.hidden) fn(); }, ms)); };
  S.timers.push(setInterval(tickClock, 1000));
  S.timers.push(setInterval(renderBriefing, 60e3));
  every(15 * 60e3, loadWeather);
  every(60e3, loadStation);
  every(10 * 60e3, loadCalendar);
  every(5e3, loadStats);
  every(15e3, loadDocker);
  every(60e3, () => loadServices());
  every(60e3, loadStatus);
  every(30e3, loadNotices);
  every(15 * 60e3, loadHam);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadStatus(); loadStats(); loadServices(); loadNotices(); } });
}
export function reloadWidgets() { S.station = null; loadStation(); loadWeather(); loadCalendar(); loadStats(); loadDocker(); loadStatus(); loadServices(); loadNotices(); loadHam(); }

function bootSequence() {
  if (S.cfg.theme !== 'jarvis' || sessionStorage.getItem('booted-' + slug) || document.documentElement.classList.contains('reduce-motion')) return;
  sessionStorage.setItem('booted-' + slug, '1');
  const lines = ['INITIALIZING J.A.R.V.I.S. INTERFACE', 'ESTABLISHING SECURE LINK…', 'LOADING SUBSYSTEMS', `${allApps().length} MODULES ONLINE`, 'WELCOME BACK'];
  const box = el('div', { class: 'boot', 'aria-hidden': 'true' }, el('div', { class: 'boot-ring' }), el('div', { class: 'boot-lines' }));
  document.body.append(box);
  lines.forEach((l, i) => setTimeout(() => $('.boot-lines', box).append(el('div', {}, '> ' + l)), 150 + i * 230));
  setTimeout(() => box.classList.add('done'), 1500);
  setTimeout(() => box.remove(), 2200);
}

boot();
