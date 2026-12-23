/* Pandora RSS Reader Service Worker
 * Caches static assets and recent API responses for offline reading.
 * Strategy: network-first for the app shell (index.html / app.js) and for the API, cache-first for
 * the large immutable vendor libraries.
 *
 * Why the app shell must NOT be cache-first: the panel URL carries a constant `?v=` build id, so a
 * cache-first app.js would keep serving a stale bundle after every rebuild — the reader would
 * silently run old code (and could stay stuck on "正在加载…" if that old bundle was broken).
 */
const CACHE_NAME = 'pandora-rss-v2';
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

/* The app shell is always fetched fresh, with the cache only as an offline fallback.
   The pattern allows a path prefix so it also matches DSH plugin mode, where the same files are
   served under /api/pandora-rss-reader/... */
const isAppShell = (pathname) => pathname === '/' || /(^|\/)(index\.html|static\/app\.js|sw\.js)$/.test(pathname);

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  /* Skip non-GET and cross-origin requests. */
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  /* App shell: network-first, cache fallback. */
  if (isAppShell(url.pathname)) {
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

  /* Vendor libraries (marked, DOMPurify, pdf.js): cache-first — they only change with a release. */
  if (url.pathname.startsWith('/static/')) {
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
