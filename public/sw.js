const CACHE_PREFIX = 'super-chainsaw-app-';
const CACHE_NAME = `${CACHE_PREFIX}v3`;
const SHELL_URL = new URL('./', self.registration.scope).href;
const MAX_CACHED_RESPONSE_BYTES = 32 * 1024 * 1024;
const CACHEABLE_DESTINATIONS = new Set(['script', 'style', 'worker', 'font', 'image']);

async function precacheShell(cache) {
  const shellResponse = await fetch(new Request(SHELL_URL, { cache: 'reload' }));
  if (!shellResponse.ok || shellResponse.type !== 'basic') return;
  await cache.put(SHELL_URL, shellResponse.clone());
  const markup = await shellResponse.text();
  const references = [...markup.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => new URL(match[1], SHELL_URL))
    .filter((url) => !url.hash && url.origin === self.location.origin && url.href.startsWith(self.registration.scope));
  await Promise.all(references.map(async (url) => {
    try {
      const response = await fetch(new Request(url.href, { cache: 'reload' }));
      const length = Number(response.headers.get('content-length')) || 0;
      if (response.ok && response.type === 'basic' && length <= MAX_CACHED_RESPONSE_BYTES) {
        await cache.put(url.href, response);
      }
    } catch {
      // Optional icons/manifests should not block the core app shell.
    }
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      await precacheShell(cache);
    } catch {
      // Activation can still proceed; runtime caching warms the shell later.
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function cacheResponse(request, cache) {
  let response;
  try {
    response = await fetch(request);
  } catch {
    return null;
  }
  if (!response.ok || response.type !== 'basic') return response;
  const length = Number(response.headers.get('content-length')) || 0;
  if (length > MAX_CACHED_RESPONSE_BYTES) return response;
  try {
    await cache?.put(request, response.clone());
  } catch {
    // Quota limits must never break an otherwise successful network response.
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      let cache = null;
      try { cache = await caches.open(CACHE_NAME); } catch { /* Continue with the network. */ }
      const response = await cacheResponse(request, cache);
      if (response) return response;
      try { return (await cache?.match(request)) || (await cache?.match(SHELL_URL)) || Response.error(); } catch { return Response.error(); }
    })());
    return;
  }

  if (!CACHEABLE_DESTINATIONS.has(request.destination) && !url.pathname.endsWith('.wasm')) return;
  const cachePromise = caches.open(CACHE_NAME).catch(() => null);
  const networkPromise = cachePromise.then((cache) => cacheResponse(request, cache));
  event.waitUntil(networkPromise.then(() => undefined));
  event.respondWith((async () => {
    const cache = await cachePromise;
    try {
      const cached = await cache?.match(request);
      if (cached) return cached;
    } catch {
      // A blocked cache should degrade to the network, not stop image processing.
    }
    return (await networkPromise) || Response.error();
  })());
});
