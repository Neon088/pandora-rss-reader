/* Pandora RSS Reader Service Worker
 * Caches static assets and recent API responses for offline reading.
 * Strategy: network-first for the app shell (index.html / app.js) and for the API, cache-first for
 * the large immutable vendor libraries.
 *
 * Why the app shell must NOT be cache-first: the panel URL carries a constant `?v=` build id, so a
 * cache-first app.js would keep serving a stale bundle after every rebuild — the reader would
 * silently run old code (and could stay stuck on "正在加载…" if that old bundle was broken).
 */
const CACHE_NAME = 'pandora-rss-v5';
/* 只缓存离线阅读所需的小接口，绝不带备份、PDF 原件和整份目录，并限制条数。 */
const CACHEABLE_API = new Set([
  '/api/state', '/api/sources', '/api/folders', '/api/feed',
  '/api/reading-state', '/api/starred', '/api/history', '/api/presets'
]);
const MAX_API_ENTRIES = 80;
async function trimApiCache(cache) {
  const keys = await cache.keys();
  const apiKeys = keys.filter((req) => CACHEABLE_API.has(new URL(req.url).pathname));
  for (const req of apiKeys.slice(0, Math.max(0, apiKeys.length - MAX_API_ENTRIES))) {
    await cache.delete(req);
  }
}
/* Core assets: the app shell and small vendor libs. A failure here means the app cannot run,
   so install aborts if any of them cannot be cached. */
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/static/app.js',
  '/static/vendor/marked.umd.js',
  '/static/vendor/purify.min.js',
  '/manifest.json'
];
/* Optional assets: large or on-demand libraries (pdf.js). Caching them makes PDF reading
   work offline, but a failure here must NOT block install — the app still runs online and fetches
   them lazily. Each is cached individually and failures are logged, not thrown. */
const OPTIONAL_ASSETS = [
  /* pdf.js stays out of core: it is fetched on demand by the library view. Listed here so it is
     pre-cached when possible, but its absence never breaks install. */
  '/static/vendor/pdf-loader.mjs',
  '/static/vendor/pdf.min.mjs',
  '/static/vendor/pdf.worker.min.mjs'
];

/* Install: cache core assets (abort on failure), then best-effort cache optional assets. */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(CORE_ASSETS).then(() =>
        Promise.all(
          OPTIONAL_ASSETS.map((url) =>
            cache.add(url).catch((err) => {
              /* Optional asset missing or failed: log and continue. Install must not fail because
                 a large library could not be cached. */
              console.warn('[sw] optional asset not cached:', url, err && err.message);
            })
          )
        )
      )
    ).then(() => self.skipWaiting())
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

  /* Whitelisted API calls: network-first, fall back to cache when offline. */
  if (url.pathname.startsWith('/api/') && CACHEABLE_API.has(url.pathname)) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(async (cache) => {
              await cache.put(event.request, clone);
              await trimApiCache(cache);
            });
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }
});
