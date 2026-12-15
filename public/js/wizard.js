// First-run guide for a new, empty page: name & theme → weather → apps → lock (if wanted) → done.
import { el, svg, api, toast, modal, field, toggle, newId, ICONS } from './common.js';
import { S, save, render, renderApps, applyTheme, reloadWidgets, quickAdd, installPrompt, iconNode } from './dash.js';
import { THEME_INFO, openSettings } from './settings.js';


export function shouldRunWizard() {
  return S.me.canEdit && !S.cfg.items.length && !S.cfg.appearance.setupDone;
}

export function runWizard() {
  const steps = ['look', 'weather', 'apps', ...(S.me.promptPassword ? ['lock'] : []), 'done'];
  let i = 0;
  const picked = new Set();
  let containers = null;
  const body = el('div', { class: 'wiz' });
  const dots = el('div', { class: 'wiz-dots' });
  const back = el('button', { class: 'btn', onclick: () => { i = Math.max(0, i - 1); draw(); } }, 'Back');
  const next = el('button', { class: 'btn primary', onclick: () => go() }, 'Next');
  const skip = el('button', { class: 'btn left', onclick: () => { i++; draw(); } }, 'Skip');

  const finish = () => {
    S.cfg.appearance.setupDone = true;
    save(); m.close();
  };
  const m = modal({ title: 'Set up your page', className: 'wizard', body: [dots, body], actions: [skip, back, next], onClose: () => { if (!S.cfg.appearance.setupDone) { S.cfg.appearance.setupDone = true; save(); } } });

  // Each step: draw() fills the body; leave() runs on Next and may return false to stay.
  const STEPS = {
    look: {
      draw: () => {
        const nameIn = el('input', { value: S.cfg.name, oninput: (e) => (S.cfg.name = e.target.value) });
        return [
          el('p', { class: 'muted' }, 'A few quick choices. Everything here can be changed later in Settings.'),
          field('Whose page is this?', nameIn, 'Shown on the profile picker and in the greeting.'),
          el('div', { class: 'field-l' }, 'Pick a look'),
          el('div', { class: 'theme-cards' }, S.info.themes.map((t) => {
            const [name, desc, sw] = THEME_INFO[t] || [t, 'Custom theme', ['#222', '#888', '#bbb']];
            return el('button', { class: `theme-card${S.cfg.theme === t ? ' on' : ''}`, onclick: () => { S.cfg.theme = t; applyTheme(S.cfg); render(); draw(); } },
              el('div', { class: 'sw' }, sw.map((c) => el('i', { style: { background: c } }))), el('b', {}, name), el('small', {}, desc));
          })),
        ];
      },
      leave: () => {
        const n = S.cfg.name.trim();
        if (!n) { toast('Give the page a name', 'warn'); return false; }
        const a = S.cfg.appearance;
        if (S.cfg.theme !== 'jarvis') { if (!a.greetingName || a.greetingName === 'sir') a.greetingName = n; if (!a.title || a.title === 'J.A.R.V.I.S.') { a.title = n; a.subtitle = ''; } }
        S.cfg.name = n; save(); render();
        return true;
      },
    },
    weather: {
      draw: () => {
        const w = S.cfg.widgets.weather;
        const q = el('input', { placeholder: 'City, e.g. Madison, WI', value: w.lat != null ? w.name : '' });
        const results = el('div', { class: 'geo-results' });
        const chosen = el('div', { class: 'ok small' }, w.lat != null ? `✓ ${w.name}` : '');
        const set = (name, lat, lon) => { Object.assign(w, { enabled: true, name, lat, lon }); save(); reloadWidgets(); chosen.textContent = `✓ ${name}`; results.replaceChildren(); };
        const search = async () => {
          if (!q.value.trim()) return;
          try {
            const list = await api('GET', `/api/geocode?q=${encodeURIComponent(q.value)}`);
            results.replaceChildren(...(list.length ? list.slice(0, 5).map((r) => el('button', { class: 'geo', onclick: () => { q.value = r.name; set(r.name, r.lat, r.lon); } }, r.name)) : [el('div', { class: 'muted small' }, 'No matches')]));
          } catch (e) { results.replaceChildren(el('div', { class: 'err small' }, e.message)); }
        };
        q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); search(); } });
        return [
          el('p', { class: 'muted' }, 'Where are you? The weather and the daily briefing use this.'),
          el('div', { class: 'inline' }, q, el('button', { class: 'btn', onclick: search }, 'Find')),
          results,
          navigator.geolocation && window.isSecureContext ? el('button', { class: 'btn small', onclick: () => navigator.geolocation.getCurrentPosition((p) => set('My location', +p.coords.latitude.toFixed(4), +p.coords.longitude.toFixed(4)), (e) => toast(e.message, 'error')) }, 'Use my location') : null,
          chosen,
        ];
      },
    },
    apps: {
      draw: () => {
        const list = el('div', { class: 'wiz-docker' }, el('div', { class: 'muted small' }, 'Looking for Docker containers…'));
        const fill = () => {
          const web = (containers || []).filter((c) => c.url && c.state === 'running');
          if (!web.length) return list.replaceChildren(el('div', { class: 'muted small' }, containers && containers.length ? 'No running containers with a web page.' : 'Docker isn’t connected, so there is nothing to pick here.'));
          list.replaceChildren(
            el('div', { class: 'inline wiz-dh' }, el('b', {}, 'Your Docker containers'), el('button', { class: 'btn small', onclick: () => { const all = web.every((c) => picked.has(c.name)); web.forEach((c) => (all ? picked.delete(c.name) : picked.add(c.name))); fill(); } }, web.every((c) => picked.has(c.name)) ? 'None' : 'All')),
            el('div', { class: 'wiz-grid' }, ...web.map((c) => el('button', { class: `wiz-c${picked.has(c.name) ? ' on' : ''}`, onclick: () => { picked.has(c.name) ? picked.delete(c.name) : picked.add(c.name); fill(); } },
              el('span', { class: 'wiz-ci tile-icon' }, iconNode({ name: c.title, icon: c.icon })), el('span', { class: 'wiz-cn' }, c.title), el('span', { class: 'wiz-ck' }, svg(ICONS.check))))));
        };
        if (containers) fill();
        else api('GET', '/api/docker/containers').then((d) => { containers = d.available ? d.containers : []; S.dockerAll = containers; fill(); }).catch(() => { containers = []; fill(); });
        STEPS.apps.links = el('textarea', { rows: 3, placeholder: 'One per line, e.g.\n192.168.1.20:8123\ngmail.com', autocapitalize: 'off', spellcheck: 'false' });
        return [
          el('p', { class: 'muted' }, 'Pick what goes on the page. Names and icons fill in by themselves.'),
          list,
          field('Other addresses', STEPS.apps.links, 'Home addresses become apps with an online dot; anything else becomes a plain website link.'),
          el('button', { class: 'btn small', onclick: () => { finish(); openSettings('import'); } }, 'Import from Heimdall instead'),
        ];
      },
      leave: () => {
        const web = (containers || []).filter((c) => picked.has(c.name));
        for (const c of web) S.cfg.items.push({ id: newId(), type: 'app', name: c.title, url: c.url, icon: c.icon || '', color: '', description: '', container: c.name, ping: true, kind: 'app' });
        if (web.length) { save(); renderApps(); }
        const lines = (STEPS.apps.links ? STEPS.apps.links.value : '').split(/\s*\n\s*/).map((x) => x.trim()).filter(Boolean);
        (async () => { for (const l of lines) await quickAdd(l); })();
        picked.clear();
        return true;
      },
    },
    lock: {
      draw: () => {
        STEPS.lock.pw = el('input', { type: 'password', placeholder: 'New password', autocomplete: 'new-password' });
        STEPS.lock.pw2 = el('input', { type: 'password', placeholder: 'Type it again', autocomplete: 'new-password' });
        STEPS.lock.priv = false;
        return [
          el('p', { class: 'muted' }, 'This page has no password yet, so anyone who opens it can change it. Set one so only you can.'),
          el('div', { style: { display: 'grid', gap: '10px', margin: '12px 0' } }, STEPS.lock.pw, STEPS.lock.pw2),
          toggle('Private: also need the password just to view this page', false, (v) => (STEPS.lock.priv = v)),
        ];
      },
      leave: async () => {
        const { pw, pw2, priv } = STEPS.lock;
        if (!pw.value) return true; // left empty = skip
        if (pw.value.length < 4) { toast('Use at least 4 characters', 'warn'); return false; }
        if (pw.value !== pw2.value) { toast('The passwords don’t match', 'warn'); pw2.select(); return false; }
        try {
          await api('POST', `/api/u/${S.slug}/password`, { password: pw.value });
          if (priv) { S.cfg.private = true; save(); }
          Object.assign(S.me, { hasPassword: true, loggedIn: true, promptPassword: false });
          return true;
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    },
    done: {
      draw: () => [
        el('h3', { class: 'wiz-done' }, 'You’re set.'),
        el('ul', { class: 'wiz-tips' },
          el('li', {}, el('b', {}, 'Hold an app'), ' for a menu: edit, move to a folder, check it, delete. Hold and drag to rearrange; drop on another app to make a folder.'),
          el('li', {}, el('b', {}, 'Tap a red dot'), ' to see why an app looks offline and how to fix it.'),
          el('li', {}, el('b', {}, 'Paste an address'), ' while editing to add it straight away.'),
          el('li', {}, el('b', {}, 'Type in the search box'), ' to find apps, settings and actions.'),
          el('li', {}, el('b', {}, 'The gear on each widget'), ' opens its settings.')),
        el('button', { class: 'btn small', onclick: () => installPrompt() }, svg(ICONS.install), 'Install as an app on this device'),
      ],
    },
  };

  async function go() {
    const st = STEPS[steps[i]];
    if (st.leave) { next.disabled = true; const ok = await st.leave(); next.disabled = false; if (!ok) return; }
    if (steps[i] === 'done') return finish();
    i++; draw();
  }
  function draw() {
    const k = steps[i];
    dots.replaceChildren(...steps.map((_, j) => el('i', { class: j === i ? 'on' : j < i ? 'past' : '' })));
    body.replaceChildren(...STEPS[k].draw().filter(Boolean));
    back.style.visibility = i ? '' : 'hidden';
    skip.style.display = k === 'look' || k === 'done' ? 'none' : '';
    next.textContent = k === 'done' ? 'Start' : k === 'lock' ? 'Set password' : 'Next';
  }
  draw();
}
