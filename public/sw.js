/* ClayPen service worker: makes the studio open and work with no network at all.
 *
 * No libraries. Every URL is RELATIVE to this file (or to the registration scope), so the exact
 * same worker runs at `/` (local preview) and at `/claypen/` (GitHub Pages).
 *
 *  - install:  pre-caches the app shell, then quietly crawls the built bundle so the hashed
 *              scripts, styles and the geometry worker are cached too (a first visit is enough).
 *  - activate: removes older `claypen-*` caches and takes over open pages.
 *  - fetch:    GET + same-origin only.
 *                navigations      -> network first, cached `./index.html` when offline
 *                /assets/, icons, manifest -> cache first, refreshed in the background
 */

const CACHE_NAME = 'claypen-v1';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
];

/** Upper bound for the bundle crawl, so a surprise never turns install into a download marathon. */
const MAX_CRAWLED_FILES = 80;
const ASSET_PATTERN = /assets\/[A-Za-z0-9_.-]+\.(?:js|css|wasm|woff2?|svg|png|webp)/g;
const STATIC_FILE_PATTERN = /\.(?:png|svg|ico|webmanifest|woff2?)$/i;

function scopeUrl(path) {
  return new URL(path, self.registration.scope).href;
}

/** Caches `url`, ignoring any failure (one missing file must not break the install). */
async function cacheOne(cache, url) {
  try {
    const response = await fetch(url, { cache: 'reload' });
    if (response && response.ok) {
      await cache.put(url, response.clone());
      return response;
    }
  } catch (err) {
    // Offline or blocked: the runtime handler will fill this in later.
  }
  return null;
}

/** Follows `assets/...` references through index.html and the bundles they load. */
async function crawlBundle(cache) {
  const seen = new Set();
  const queue = [scopeUrl('./index.html')];
  let fetched = 0;
  while (queue.length > 0 && fetched < MAX_CRAWLED_FILES) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    let response = await cache.match(url);
    if (!response) {
      response = await cacheOne(cache, url);
      fetched += 1;
    }
    if (!response) continue;
    const isText = /\.(?:html|js|css)(?:$|\?)/.test(url);
    if (!isText) continue;
    let text = '';
    try {
      text = await response.clone().text();
    } catch (err) {
      continue;
    }
    const matches = text.match(ASSET_PATTERN) || [];
    for (const match of matches) {
      const next = new URL(match, self.registration.scope).href;
      if (!seen.has(next)) queue.push(next);
    }
  }
}

async function precache() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(PRECACHE_URLS.map((path) => cacheOne(cache, scopeUrl(path))));
  try {
    await crawlBundle(cache);
  } catch (err) {
    // The shell is cached; the rest fills in as the app is used.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('claypen-') && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      // Keep the offline fallback fresh whenever the app shell itself was just loaded.
      const url = new URL(request.url);
      const scopePath = new URL(self.registration.scope).pathname;
      if (url.pathname === scopePath || url.pathname === scopePath + 'index.html') {
        await cache.put(scopeUrl('./index.html'), response.clone());
      }
    }
    return response;
  } catch (err) {
    const fallback = (await cache.match(scopeUrl('./index.html'))) || (await cache.match(scopeUrl('./')));
    return fallback || Response.error();
  }
}

async function cacheFirst(event, request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (response && response.status === 200 && response.type === 'basic') {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);
  if (cached) {
    event.waitUntil(refresh);
    return cached;
  }
  return (await refresh) || Response.error();
}

function isStaticAsset(url) {
  return url.pathname.includes('/assets/') || STATIC_FILE_PATTERN.test(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(event, request));
  }
});
