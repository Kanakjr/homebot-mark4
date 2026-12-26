// HomeBot High-Performance Service Worker
const CACHE_NAME = 'homebot-shell-v3';
const STATIC_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];

// URLs/patterns that must NEVER be intercepted or cached
function shouldBypassCache(url, request) {
  const pathname = url.pathname;
  
  // Everything HomeBot says is live. An old answer must never pass for a new one: not an old lamp, timer,
  // cooking step or "playing now". So the API is never cached, and no WebSocket ticket is kept.
  if (pathname.startsWith('/api/')) {
    return true;
  }

  // Media streams
  if (request.destination === 'video' || request.destination === 'audio') {
    return true;
  }

  // Cache-busting queries
  if (url.searchParams.has('t') || url.searchParams.has('ts')) {
    return true;
  }

  return false;
}

// Install Event - Pre-cache core shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('[SW] Core pre-cache error (tolerated):', err);
      });
    }).then(() => self.skipWaiting())
  );
});

// Activate Event - Clean old caches and claim clients immediately
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            console.log('[SW] Deleting stale cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch Event - Strategic routing for sub-second mobile speeds
self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Only handle GET requests
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Bypass external origins (unless static fonts or CDNs)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Explicit bypass for live feeds and real-time sockets
  if (shouldBypassCache(url, request)) {
    return;
  }

  // 1. Navigation requests (Page loads) - Network-first with cache fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => {
          return caches.match(request).then((cached) => {
            return cached || caches.match('/');
          });
        })
    );
    return;
  }

  // 2. Next.js files carry a hash of what is in them, so a kept copy is never out of date.
  const hashed = url.pathname.startsWith('/_next/static/');

  // 3. Those, fonts and images: the kept copy at once; the others are fetched again behind it.
  if (
    hashed ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.ico')
  ) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (hashed && cachedResponse) return cachedResponse;
        const fetchPromise = fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchPromise;
      })
    );
    return;
  }
});
