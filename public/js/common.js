// Shared helpers for the dashboard and landing page.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// Safe element builder: text children are always text nodes.
export function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else if (k === 'checked') e.checked = !!v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  // Icon-only buttons and links: screen readers get the tooltip as the name
  if ((tag === 'button' || tag === 'a') && attrs && attrs.title && !attrs['aria-label'] && e.childNodes.length && !e.textContent.trim()) e.setAttribute('aria-label', attrs.title.split('\n')[0]);
  return e;
}

// Only for trusted, static SVG markup defined in this codebase.
export function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  const n = t.content.firstElementChild;
  // Icons are decoration: the button or label around them carries the words
  if (n && n.tagName.toLowerCase() === 'svg' && !n.hasAttribute('role') && !n.hasAttribute('aria-label')) { n.setAttribute('aria-hidden', 'true'); n.setAttribute('focusable', 'false'); }
  return n;
}

// ------------------------------------------------------------------ accessibility helpers
export const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),summary';
const visible = (n) => !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length) && getComputedStyle(n).visibility !== 'hidden';
// Keep Tab inside a dialog while it's open; give focus back to where it was when it closes.
export function trapFocus(box) {
  const before = document.activeElement;
  const onKey = (e) => {
    if (e.key !== 'Tab') return;
    const list = [...box.querySelectorAll(FOCUSABLE)].filter((n) => visible(n) && !n.closest('[inert]'));
    if (!list.length) { e.preventDefault(); box.focus(); return; }
    const first = list[0], last = list[list.length - 1];
    if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  box.addEventListener('keydown', onKey);
  return () => {
    box.removeEventListener('keydown', onKey);
    if (before && before.isConnected && typeof before.focus === 'function' && (!document.activeElement || document.activeElement === document.body || box.contains(document.activeElement))) before.focus({ preventScroll: true });
  };
}
// Read a short message aloud to screen readers without showing anything.
let liveN = 0;
export function announce(msg, urgent = false) {
  let r = document.getElementById(urgent ? 'sr-alert' : 'sr-status');
  if (!r) { r = el('div', { id: urgent ? 'sr-alert' : 'sr-status', class: 'sr-only', role: urgent ? 'alert' : 'status', 'aria-live': urgent ? 'assertive' : 'polite' }); document.body.append(r); }
  // a fresh node each time so repeating the same words is still read
  r.replaceChildren(el('span', { 'data-n': ++liveN }, msg));
}
// Per-device "Reduce motion" (also on automatically when the device asks for it)
export const reduceMotionPref = () => localStorage.getItem('reduce-motion') || 'auto';
export function applyReduceMotion() {
  const v = reduceMotionPref();
  const on = v === 'on' || (v === 'auto' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  document.documentElement.classList.toggle('reduce-motion', on);
  return on;
}
applyReduceMotion();
window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', applyReduceMotion);

export async function api(method, url, body, { raw = false, headers = {} } = {}) {
  const opts = { method, headers: { ...headers }, credentials: 'same-origin' };
  if (body !== undefined) {
    if (raw) opts.body = body;
    else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  }
  const r = await fetch(url, opts);
  // The service worker marks answers it served from its offline copy
  if (method === 'GET') setOffline(r.headers.get('X-From-Cache') === '1');
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) {
    const e = new Error((data && data.error) || r.statusText);
    e.status = r.status;
    throw e;
  }
  return data;
}

export const DI_BASE = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/';
export function iconSrc(icon) {
  if (!icon) return '';
  if (icon.startsWith('di:')) return DI_BASE + icon.slice(3) + '.png';
  return icon;
}
export function safeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '#';
  if (/^(javascript|data|vbscript):/i.test(s)) return '#';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('/')) return s;
  return 'http://' + s;
}

export function fmtBytes(b, digits = 1) {
  if (!b && b !== 0) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i ? digits : 0)} ${u[i]}`;
}
export function fmtUptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const newId = () => Math.random().toString(16).slice(2, 14);

// toast('Saved', 'ok') — or with a button: toast('Deleted Plex', 'info', 7000, { label: 'Undo', run: fn })
export function toast(msg, type = 'info', ms = 3200, action = null) {
  let box = $('#toasts');
  if (!box) { box = el('div', { id: 'toasts' }); document.body.append(box); }
  const hide = () => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); };
  const t = el('div', { class: `toast toast-${type}${action ? ' has-action' : ''}` }, el('span', {}, msg),
    action ? el('button', { class: 'toast-btn', onclick: () => { hide(); action.run(); } }, action.label) : null);
  box.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  // Screen readers hear it too (errors interrupt, the rest waits its turn)
  announce(action ? `${msg}. ${action.label} button available, press Alt+Z.` : msg, type === 'error');
  if (action) lastAction = { run: () => { hide(); action.run(); }, t };
  // Stays while the pointer or keyboard focus is on it, and longer when there's a button to press
  let timer = setTimeout(hide, action ? Math.max(ms, 10000) : ms);
  const pause = () => clearTimeout(timer), resume = () => { clearTimeout(timer); timer = setTimeout(hide, 2500); };
  t.addEventListener('pointerenter', pause); t.addEventListener('pointerleave', resume);
  t.addEventListener('focusin', pause); t.addEventListener('focusout', resume);
}
// Alt+Z presses the button of the newest toast (e.g. Undo) without hunting for it
let lastAction = null;
document.addEventListener('keydown', (e) => {
  if (e.altKey && (e.key === 'z' || e.key === 'Z') && lastAction && lastAction.t.isConnected) { e.preventDefault(); const a = lastAction; lastAction = null; a.run(); }
});

// Small menu/popover next to an element. items: [{ label, icon, run, danger, sub: [...] }] or a node.
export function popover(anchor, content, { className = '' } = {}) {
  document.querySelectorAll('.pop').forEach((p) => p.__close && p.__close());
  const isMenu = Array.isArray(content) && content.some((it) => it && !it.node);
  const pop = el('div', { class: `pop panel ${className}`, role: isMenu ? 'menu' : 'dialog', 'aria-label': anchor.getAttribute('aria-label') || anchor.getAttribute('title') || null });
  let fill = (c) => pop.replaceChildren(...(Array.isArray(c) ? c.filter(Boolean).map((it) => it.node || el('button', {
    class: `pop-i${it.danger ? ' danger' : ''}${it.disabled ? ' disabled' : ''}`, role: 'menuitem', disabled: it.disabled || null, 'aria-haspopup': it.sub ? 'menu' : null,
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); if (it.sub) return fill([{ label: '‹ Back', run: () => fill(c), keep: true }, ...it.sub]); if (!it.keep) close(); it.run && it.run(); },
  }, it.icon ? svg(it.icon) : el('i'), el('span', {}, it.label), it.sub ? el('span', { class: 'pop-more', 'aria-hidden': 'true' }, '›') : null)) : [c]));
  fill(content);
  document.body.append(pop);
  // place below the anchor, inside the screen
  const r = anchor.getBoundingClientRect(), pw = Math.min(280, window.innerWidth - 16);
  pop.style.width = `${pw}px`;
  const left = Math.max(8, Math.min(window.innerWidth - pw - 8, r.left + r.width / 2 - pw / 2));
  pop.style.left = `${left}px`;
  const ph = pop.offsetHeight;
  const below = r.bottom + 8 + ph < window.innerHeight;
  pop.style.top = `${below ? r.bottom + 8 : Math.max(8, r.top - ph - 8)}px`;
  requestAnimationFrame(() => pop.classList.add('open'));
  // Keyboard: focus goes into the menu, arrows move, Escape returns to where you were
  const back = document.activeElement;
  const items = () => [...pop.querySelectorAll(FOCUSABLE)].filter((n) => !n.disabled);
  const focusFirst = () => { const f = pop.querySelector('.pop-i:not(.disabled)') || items()[0]; if (f) f.focus({ preventScroll: true }); };
  setTimeout(focusFirst, 0);
  const fillKeep = fill;
  fill = (c) => { fillKeep(c); setTimeout(focusFirst, 0); };
  pop.addEventListener('keydown', (e) => {
    const list = [...pop.querySelectorAll('.pop-i:not(.disabled)')];
    const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!list.length || (i < 0 && document.activeElement.matches('input,select,textarea'))) return; e.preventDefault(); list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length].focus(); }
    else if (e.key === 'Home' && list.length && i >= 0) { e.preventDefault(); list[0].focus(); }
    else if (e.key === 'End' && list.length && i >= 0) { e.preventDefault(); list[list.length - 1].focus(); }
    else if (e.key === 'Tab') { const all = items(); if (all.length < 2) { e.preventDefault(); return; } const j = all.indexOf(document.activeElement); if (!e.shiftKey && j === all.length - 1) { e.preventDefault(); all[0].focus(); } else if (e.shiftKey && j <= 0) { e.preventDefault(); all[all.length - 1].focus(); } }
  });
  const close = () => {
    const had = pop.contains(document.activeElement);
    pop.remove(); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', close, true);
    if (had && back && back.isConnected && back.focus) back.focus({ preventScroll: true });
  };
  const off = (e) => { if (!pop.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', esc); window.addEventListener('scroll', close, true); }, 0);
  pop.__close = close;
  return { root: pop, close, fill };
}

// Modal dialog. Returns { root, close }.
export function modal({ title, label, body, actions = [], className = '', onClose } = {}) {
  let closed = false;
  const close = () => { if (closed) return; closed = true; wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 200); document.removeEventListener('keydown', onKey); release(); onClose && onClose(); };
  // Only the top-most dialog answers Escape
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.pop') && [...document.querySelectorAll('.modal-wrap')].pop() === wrap) close(); };
  const hid = `mh-${newId()}`;
  const box = el('div', { class: `modal panel ${className}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': title ? hid : null, 'aria-label': title ? null : (label || 'Dialog'), tabindex: '-1' },
    el('div', { class: 'modal-h' }, el('h2', { id: hid }, title || ''), el('button', { class: 'icon-btn', title: 'Close', onclick: close }, svg(ICONS.x))),
    el('div', { class: 'modal-b' }, body),
    actions.length ? el('div', { class: 'modal-f' }, actions) : null);
  const wrap = el('div', { class: 'modal-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, box);
  document.body.append(wrap);
  document.addEventListener('keydown', onKey);
  const release = trapFocus(box);
  requestAnimationFrame(() => wrap.classList.add('open'));
  const first = box.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=color]):not([readonly]),textarea,select');
  setTimeout(() => { if (box.contains(document.activeElement)) return; (first || box).focus({ preventScroll: !first }); }, 50);
  return { root: box, close };
}

export function confirmBox(message, okText = 'Delete') {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: 'Are you sure?', body: el('p', {}, message), className: 'small',
      onClose: () => { if (!done) resolve(false); },
      actions: [
        el('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        el('button', { class: 'btn danger', onclick: () => { done = true; resolve(true); m.close(); } }, okText),
      ],
    });
  });
}

// Form field helpers
export const field = (label, input, hint) => el('label', { class: 'field' }, el('span', { class: 'field-l' }, label), input, hint ? el('small', { class: 'hint' }, hint) : null);
export const toggle = (label, checked, onchange, hint) => el('label', { class: 'toggle' },
  el('input', { type: 'checkbox', checked, onchange: (e) => onchange(e.target.checked) }), el('span', { class: 'switch' }), el('span', {}, label), hint ? el('small', { class: 'hint' }, hint) : null);
export const select = (options, value, onchange) => el('select', { onchange: (e) => onchange(e.target.value) },
  options.map(([v, l]) => el('option', { value: v, selected: String(v) === String(value) ? true : null }, l)));

export function pickFile(accept = 'image/*', multiple = false) {
  return new Promise((resolve) => {
    const i = el('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    i.onchange = () => { resolve([...i.files]); i.remove(); };
    document.body.append(i);
    i.click();
  });
}

export const ICONS = {
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" stroke-width="2.6"/></svg>',
  speaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9 6 6M22 9l-6 6"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  install: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M12 7v7M9 11l3 3 3-3M10 18h4"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 20a1.9 1.9 0 0 0 3.4 0"/></svg>',
  undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>',
  antenna: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v13M8 22h8M12 9l-4 13M12 9l4 13"/><circle cx="12" cy="7" r="1.6"/><path d="M8.5 3.5a5 5 0 0 0 0 7M15.5 3.5a5 5 0 0 1 0 7M5.6 1.5a8.5 8.5 0 0 0 0 11M18.4 1.5a8.5 8.5 0 0 1 0 11"/></svg>',
  pulse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18h10a4 4 0 0 0 .6-8 6 6 0 0 0-11.4 1.5A3.3 3.3 0 0 0 7 18z"/></svg>',
  cpu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>',
  box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5"/></svg>',
  chevL: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg>',
  chevR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18l6-6-6-6"/></svg>',
  docker: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 4h2.5v2.3H13zM10.2 6.8h2.5v2.3h-2.5zM13 6.8h2.5v2.3H13zM7.4 9.6h2.5v2.3H7.4zm2.8 0h2.5v2.3h-2.5zm2.8 0h2.5v2.3H13zm2.8 0h2.5v2.3h-2.5zM4.6 9.6h2.5v2.3H4.6zM22.6 11c-.6-.4-1.9-.5-2.9-.3-.1-1-.7-1.9-1.6-2.6l-.5-.4-.4.5c-.5.8-.7 2.1-.6 3 .1.4.2.9.5 1.3-.6.3-1.4.4-2.1.4H1.6l-.1.6c-.1 1.6.1 3.2.8 4.6.8 1.5 2 2.6 3.7 3.1 1.9.6 4.9.6 7.6-.4 2.1-.8 3.9-2.2 5.1-4.8 1.6.1 2.9-.4 3.5-1.6l.3-.6z"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
};

// Weather condition icons (WMO codes), line-art so themes can color them.
const W = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 11 3.5 3.5 0 0 0 7 18z"/>',
  cloudHi: '<path d="M7 15h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 8 3.5 3.5 0 0 0 7 15z"/>',
  partSun: '<path d="M8 2.5V4M2.5 8H4M4.1 4.1l1 1M11.9 4.1l-1 1"/><path d="M5.3 10.4A3 3 0 0 1 10.6 7.3"/><path d="M9 20h9a3.5 3.5 0 0 0 .4-7A5 5 0 0 0 8.6 13 3.5 3.5 0 0 0 9 20z"/>',
  partMoon: '<path d="M10 9.5A4 4 0 0 1 5.5 4 4 4 0 1 0 10 9.5z"/><path d="M9 20h9a3.5 3.5 0 0 0 .4-7A5 5 0 0 0 8.6 13 3.5 3.5 0 0 0 9 20z"/>',
  rain: '<path d="M8 18.5l-1 2.5M12 18.5l-1 2.5M16 18.5l-1 2.5"/>',
  snow: '<path d="M8 19h.01M12 20h.01M16 19h.01M10 22h.01M14 22h.01" stroke-width="2.6"/>',
  bolt: '<path d="M12.5 15l-2 3.5h3l-2 3.5"/>',
  fog: '<path d="M4 9h16M6 13h12M4 17h16M8 21h8"/>',
};
export function weatherInfo(code, isDay = true) {
  const c = +code;
  const map = [
    [[0], 'Clear', isDay ? W.sun : W.moon],
    [[1], 'Mostly clear', isDay ? W.sun : W.moon],
    [[2], 'Partly cloudy', isDay ? W.partSun : W.partMoon],
    [[3], 'Overcast', W.cloud],
    [[45, 48], 'Fog', W.fog],
    [[51, 53, 55, 56, 57], 'Drizzle', W.cloudHi + W.rain],
    [[61, 63, 65, 66, 67, 80, 81, 82], c >= 80 ? 'Showers' : c === 65 ? 'Heavy rain' : 'Rain', W.cloudHi + W.rain],
    [[71, 73, 75, 77, 85, 86], c === 75 ? 'Heavy snow' : 'Snow', W.cloudHi + W.snow],
    [[95, 96, 99], 'Thunderstorm', W.cloudHi + W.bolt],
  ];
  const hit = map.find(([codes]) => codes.includes(c)) || [[], 'Unknown', W.cloud];
  return { label: hit[1], svg: `<svg class="wx" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${hit[2]}</svg>` };
}

// ------------------------------------------------------------------ installable app
// Offline state: true while the server can't be reached and we're showing the last saved view.
let offline = false;
export function setOffline(v) {
  if (v === offline) return;
  offline = v;
  document.documentElement.classList.toggle('is-offline', v);
  window.dispatchEvent(new CustomEvent('jarvis-offline', { detail: v }));
}
export const isOffline = () => offline;

export function registerApp() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  // An alert arrived while this page is open: show it here too
  navigator.serviceWorker.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.type !== 'push' || document.hidden) return;
    const bad = /down|fail|error|offline|not responding/i.test(`${d.title} ${d.body}`) && !/back up|recovered|resolved/i.test(d.title);
    const go = d.url && new URL(d.url, location.origin).pathname !== location.pathname ? { label: 'Open', run: () => { location.href = d.url; } } : null;
    toast(d.body ? `${d.title}: ${d.body}` : d.title, bad ? 'error' : 'info', 8000, go);
  });
}
// Forget the offline copy (on log out, so a private page isn't left on the device)
export async function clearOfflineCache() {
  try {
    const reg = 'serviceWorker' in navigator && (await navigator.serviceWorker.getRegistration('/'));
    if (reg && reg.active) reg.active.postMessage('clear-cache');
    if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
  } catch {}
}

// "Install app": Chrome/Edge hand us a prompt we can show from our own button.
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; window.dispatchEvent(new Event('jarvis-installable')); });
window.addEventListener('appinstalled', () => { installEvt = null; window.dispatchEvent(new Event('jarvis-installable')); });
export const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
export const canInstall = () => !!installEvt;
export async function installApp() {
  if (installEvt) {
    installEvt.prompt();
    const r = await installEvt.userChoice.catch(() => null);
    installEvt = null;
    return r && r.outcome === 'accepted';
  }
  return false;
}
