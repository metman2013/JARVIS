// JARVIS dashboard service worker: makes the page installable, shows the last-seen view when
// the server can't be reached (e.g. Tailscale off), and shows push notifications.
// Everything is network-first: when the server answers you always get live data.
const CACHE = 'jarvis-v2';
const TIMEOUT = 5000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Only these are kept for offline use. Never: POST/PUT, logins, uploads, editor-only lists.
const CACHEABLE = (url) => {
  if (url.origin === self.location.origin) {
    const p = url.pathname;
    if (/^\/(hook|hooks)\//.test(p) || /^\/api\/(login|logout|users|icons|heimdall|docker\/containers|geocode)/.test(p) || /\/(export|password|upload|uploads|services\/test|assistant\/usage)$/.test(p) || /\/hooks(-out)?(\/|$)/.test(p)) return false;
    return true;
  }
  // Fonts and icon CDN
  return /^(fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)$/.test(url.hostname);
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!CACHEABLE(url) || url.searchParams.get('fresh') === '1') return;
  const thirdParty = url.origin !== self.location.origin;
  e.respondWith(thirdParty ? cacheFirst(req) : networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await withTimeout(fetch(req), TIMEOUT);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (!hit) throw err;
    // Mark it so the page can say "offline — showing the last saved view"
    const headers = new Headers(hit.headers);
    headers.set('X-From-Cache', '1');
    return new Response(await hit.blob(), { status: hit.status, statusText: hit.statusText, headers });
  }
}
async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

// The page asks us to forget everything (log out)
self.addEventListener('message', (e) => {
  if (e.data === 'clear-cache') e.waitUntil(caches.delete(CACHE));
});

// ---------- push notifications
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Dashboard', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'Dashboard', {
      body: d.body || '',
      tag: d.tag || undefined,
      renotify: !!d.tag,
      icon: d.icon || '/app-icons/midnight-192.png',
      badge: d.badge || undefined,
      data: { url: d.url || '/' },
    }),
    // Also show it inside any open dashboard, in case the computer hides the browser's pop-ups
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => wins.forEach((w) =>
      w.postMessage({ type: 'push', title: d.title || 'Dashboard', body: d.body || '', url: d.url || '/', level: d.level || '' }))),
  ]));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = wins.find((w) => w.url.split('?')[0] === target.split('?')[0]);
    if (same) { await same.focus(); return same.navigate(target).catch(() => {}); }
    return self.clients.openWindow(target);
  })());
});
