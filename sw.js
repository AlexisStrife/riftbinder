/* Keeps the app and the card images available offline. */
const APP = 'app-v14', PICS = 'pics-v1';
const SHELL = ['./', 'index.html', 'app.css', 'config.js', 'data.js', 'sync.js', 'import.js', 'filters.js', 'table.js', 'stores.js', 'app.js', 'scanner.js', 'manifest.webmanifest', 'icons/icon-192.png', 'fonts/saira-semi-condensed-latin-500-normal.woff2', 'fonts/saira-semi-condensed-latin-700-normal.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== APP && x !== PICS).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  if (u.host === 'images.rifthunt.com') { // images never change under the same address
    e.respondWith(caches.open(PICS).then(async c => { const hit = await c.match(u.href); if (hit) return hit; const r = await fetch(u.href, { mode: 'cors' }); if (r.ok) c.put(u.href, r.clone()).catch(() => {}); return r; }));
  } else if (u.origin === location.origin) { // newest version first, saved copy when offline
    e.respondWith(fetch(u.href, { cache: 'no-cache' }).then(r => { if (r.ok) { const k = r.clone(); caches.open(APP).then(c => c.put(e.request, k)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()))));
  }
});
