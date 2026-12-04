// Toolkit App · sw.js: lets Chrome install the app and open it without a connection.
// Only the app's own files are kept (newest copy fetched first whenever online). Nothing from Google, nothing about
// students, is ever kept here.
const CACHE = 'toolkit-app-0.4';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'draw.js', 'worker.js', 'engine/sheets.js', 'engine/services.js', 'engine/grid.js', 'engine/run.js', 'engine/formula.js', 'engine/views.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'fonts/atkinson-hyperlegible-latin-400-normal.woff2', 'fonts/atkinson-hyperlegible-latin-700-normal.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;   // Google, the helper: never touched
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
