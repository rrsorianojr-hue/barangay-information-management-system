// Offline-First Service Worker for Barangay Information Management System (Android, iOS & Laptop)
const CACHE_NAME = 'bims-offline-v4';
const PRECACHE_URLS = [
  '/offline-app',
  'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js',
  '/manifest.json',
  '/icon.svg',
  '/css/style.css',
  '/js/main.js',
  '/js/offline-sync.js',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never intercept auth, health, or live JSON API calls
  if (
    url.pathname.startsWith('/login') ||
    url.pathname.startsWith('/logout') ||
    url.pathname.startsWith('/health') ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  // Cache-first for static assets (CSS, JS, fonts, icons)
  if (
    url.pathname.startsWith('/css/') ||
    url.pathname.startsWith('/js/') ||
    url.pathname === '/manifest.json' ||
    url.pathname === '/icon.svg' ||
    url.hostname.includes('jsdelivr.net') ||
    url.hostname.includes('cloudflare.com') ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('gstatic.com')
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            // Opaque = a library loaded from a CDN without CORS; keep it too so it works offline.
            if (res && (res.status === 200 || res.type === 'opaque')) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
    return;
  }

  // Network-first with cache fallback for HTML pages (always caches /offline-app)
  event.respondWith(
    fetch(req)
      .then((res) => {
        // Do not cache redirects (e.g., 302 to /login)
        if (res && res.status === 200 && !res.redirected && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        // The same page with a different ?query (e.g. /events/scan?event=5) still works offline.
        const cached = (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true }));
        if (cached) return cached;
        const offlineApp = await caches.match('/offline-app');
        if (offlineApp) return offlineApp;
        return new Response(
          '<!doctype html><html><body style="font-family:sans-serif;padding:2rem;text-align:center;"><h2>Offline Mode</h2><p>Open the Offline Field App while connected once so it caches on this device.</p><button onclick="location.reload()">Retry</button></body></html>',
          { headers: { 'Content-Type': 'text/html' } }
        );
      })
  );
});