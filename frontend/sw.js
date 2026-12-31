const CACHE_NAME = 'bill-ledger-cache-v11';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.ico',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/vendor/bootstrap.min.css',
  '/vendor/gsap.min.js',
  '/css/style.css',
  '/js/auth.js',
  '/js/navbar.js',
  '/js/pwa.js',
  '/js/landing.js',
  '/js/dashboard.js',
  '/js/billing.js',
  '/js/history.js',
  '/js/products.js',
  '/js/inventory.js',
  '/js/customers.js',
  '/js/gst-reports.js',
  '/js/analytics.js',
  '/js/settings.js',
  '/js/pdfEngine.js',
  '/components/navbar.html',
  '/pages/login.html',
  '/pages/register.html',
  '/pages/dashboard.html',
  '/pages/billing.html',
  '/pages/history.html',
  '/pages/products.html',
  '/pages/inventory.html',
  '/pages/customers.html',
  '/pages/gst-reports.html',
  '/pages/analytics.html',
  '/pages/settings.html',
  '/pages/terms.html',
  '/pages/privacy.html',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keyList) =>
      Promise.all(
        keyList.map((key) => {
          if (key !== CACHE_NAME) return caches.delete(key);
        })
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;

  const reqUrl = new URL(e.request.url);
  if (reqUrl.origin !== self.location.origin) return;
  if (reqUrl.pathname.startsWith('/api/')) return;

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
