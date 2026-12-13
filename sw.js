// Toolkit App · sw.js: lets Chrome install the app and open it without a connection.
// Only the app's own files are kept here. Nothing from Google, nothing about students, is ever kept by this file (the
// locked copy of your Hub is kept by the app itself: vault.js).
// 0.6: the newest copy of each file when the network answers within 2.5 seconds, otherwise the one kept here (and the
// newest is kept for next time), so a slow or missing connection never holds the app up.
const CACHE = 'toolkit-app-1.3';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'actions.js', 'planner_ui.js', 'tools_ui.js', 'host_ui.js', 'shell.js', 'vault.js', 'draw.js', 'dialog.html', 'dialog.js', 'worker.js', 'engine/sheets.js', 'engine/services.js', 'engine/grid.js', 'engine/run.js', 'engine/formula.js', 'engine/views.js', 'engine/journal.js', 'engine/act.js', 'engine/planner.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'fonts/atkinson-hyperlegible-latin-400-normal.woff2', 'fonts/atkinson-hyperlegible-latin-700-normal.woff2'];
const WAIT_MS = 2500;
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;   // Google, the helper: never touched
  const page = e.request.mode === 'navigate';
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); cache.put(page ? 'index.html' : e.request, copy).catch(() => {}); } return r; });
    net.catch(() => { /* offline: the kept copy answers */ });
    const kept = await (page ? cache.match('index.html') : cache.match(e.request));
    if (!kept) return net.catch(() => cache.match('index.html'));
    const late = new Promise(resolve => setTimeout(() => resolve(null), WAIT_MS));
    try { return (await Promise.race([net, late])) || kept; } catch (err) { return kept; }
  })());
});
