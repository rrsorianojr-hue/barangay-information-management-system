// Offline-First Service Worker for Barangay Information Management System (Android, iOS & Laptop)
const CACHE_NAME = 'bims-offline-v11';
const PRECACHE_URLS = [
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
      Promise.all(keys.filter((k) => k.startsWith('bims-offline-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

const staticUrls = new Set(PRECACHE_URLS.map((path) => new URL(path, self.location.origin).href));
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !staticUrls.has(request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request, { credentials: 'omit' });
    if (!response.redirected && (response.ok || response.type === 'opaque')
      && !/private|no-store/i.test(response.headers.get('Cache-Control') || '')) {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
