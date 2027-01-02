// Keeps the app, and the event a check-in station has open, usable when the venue loses its signal.
// Only the app itself and a few event reads are kept; check-ins made offline wait in the page, not here.
const SHELL = 'shell-v2';
const API = 'api-v1';
// What a check-in station reads to draw its screen. Nothing with people's details is kept.
const KEEP = [
  /^\/api\/v1\/auth\/me$/,
  /^\/api\/v1\/public\/settings$/,
  /^\/api\/v1\/events\/[^/]+$/,
  /^\/api\/v1\/events\/[^/]+\/dashboard$/,
];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== API).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

/** The network when it answers, else the last copy. */
async function networkFirst(request, cacheName, key = request) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(key, response.clone());
    else if (cacheName === API && response.status === 401) await caches.delete(API);
    return response;
  } catch (error) {
    const kept = await cache.match(key);
    if (kept) return kept;
    throw error;
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (KEEP.some((r) => r.test(url.pathname))) {
      const place = e.request.headers.get('X-Place') || '';
      const cacheKey = place
        ? `${url.origin}${url.pathname}${url.search}#place=${encodeURIComponent(place)}`
        : e.request;
      e.respondWith(networkFirst(e.request, API, cacheKey));
    }
    return;
  }
  // Every page is the same app, so one copy of it serves any address.
  if (e.request.mode === 'navigate') return e.respondWith(networkFirst(e.request, SHELL, '/'));
  if (url.pathname.startsWith('/assets/'))
    e.respondWith(
      caches.open(SHELL).then(async (cache) => {
        const kept = await cache.match(e.request);
        if (kept) return kept;
        const response = await fetch(e.request);
        if (response.ok) await cache.put(e.request, response.clone());
        return response;
      }),
    );
});
