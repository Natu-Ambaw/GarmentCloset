/* Keeps a copy of the app on the device so it opens offline. Your closet itself is not stored here. */
const CACHE = 'closet-app-2';
const FILES = ['./', 'index.html', 'app.js', 'storage.js', 'config.js', 'supabase.js', 'cutout.js', 'instagram.js', 'backup.js', 'cutout-model.json', 'manifest.webmanifest', 'icons/icon-192.png'];
const LIBS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), own = u.origin === location.origin, big = u.pathname.endsWith('cutout-model.json');
  if (e.request.method !== 'GET' || !(own || LIBS.includes(u.host))) return;
  const net = () => fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; });
  const kept = () => caches.match(e.request, { ignoreSearch: own });
  e.respondWith(own && !big ? net().catch(async () => await kept() || Response.error()) : kept().then(r => r || net())); // app files: newest first. Libraries: saved copy first.
});
