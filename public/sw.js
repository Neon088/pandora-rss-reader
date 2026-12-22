/* Pandora RSS Reader Service Worker
 * Caches static assets and recent API responses for offline reading.
 * Strategy: cache-first for static files, network-first with cache fallback for API.
 */
const CACHE_NAME = 'pandora-rss-v1';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/static/app.js',
  '/static/vendor/marked.umd.js',
  '/static/vendor/purify.min.js',
  /* pdf.js is large; it is fetched on demand by the library view rather than pre-cached, so it is
     deliberately absent from STATIC_ASSETS (the /static/ prefix rule below still caches it once
     fetched). */
  '/manifest.json'
];

/* Install: pre-cache static assets. */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

/* Activate: clean up old caches. */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

/* Fetch: cache-first for static, network-first for API with cache fallback. */
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  /* Skip non-GET and cross-origin requests. */
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  /* Static assets: cache-first. */
  if (STATIC_ASSETS.includes(url.pathname) || url.pathname.startsWith('/static/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      }))
    );
    return;
  }

  /* API calls: network-first, fall back to cache when offline. */
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }
});
