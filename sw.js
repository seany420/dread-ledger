// Offline support: serve the app's own files from cache when there's no signal.
// Network first, so updates pushed to GitHub show up on the next open.
const CACHE = 'dread-ledger-v11';
const SHELL = ['./', 'index.html', 'css/styles.css', 'js/seed.js', 'js/lenses.js', 'js/db.js', 'js/sources.js', 'js/export.js', 'js/sync.js', 'js/app.js', 'js/dictation.js', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});
