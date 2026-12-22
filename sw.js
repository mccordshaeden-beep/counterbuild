// Caches the app shell so it opens instantly and offline. Match data always comes fresh from the network.
const CACHE = 'counterbuild-v23';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'engine.js', 'rules.js', 'timer.js', 'timers.js', 'mystats.js', 'coach.js', 'assets.js', 'itemtip.js', 'mybuilds.js', 'builds.html', 'builds-page.js', 'meta.html', 'meta.js', 'meta-page.js', 'ranks.js', 'events.js', 'updates.js', 'patches.html', 'patches-page.js', 'stats.html', 'stats-page.js', 'icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});
