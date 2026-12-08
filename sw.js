// Network-first cache so the site shell keeps opening offline. Fresh files are always preferred when online.
// Only same-origin GET requests are handled: Supabase API/auth calls (another origin) are never cached.
const CACHE = 'elasal-v7';
const PRECACHE = [
  './', './index.html', './training.html', './topics.html', './gallery.html', './contact.html', './admin.html', './account.html', './404.html',
  './app.js?v=7', './events.js?v=7', './model.js?v=7', './storage.js?v=7', './finance.js?v=7',
  './db.js?v=7', './messages.js?v=7', './demo-supabase.js?v=7', './backup.js?v=7', './supabase-config.js?v=7', './account.js?v=7', './assets/vendor/supabase.js?v=7', './gallery.js?v=7', './site.js?v=7', './theme.js?v=7', './content.js?v=7', './content-format.js?v=7', './site-admin.js?v=7', './assets/content.json?v=7',
  './assets/base.css?v=7', './assets/brand.css?v=7', './assets/site.css?v=7', './assets/qrcode.min.js?v=7',
  './assets/elasal-logo.webp', './assets/elasal-logo-600.webp', './assets/coach.webp', './assets/coach-720.webp',
  './assets/coach-training.webp', './assets/coach-training-720.webp', './assets/atmos-gloves-640.webp',
  './assets/atmos-bag-640.webp', './assets/atmos-wraps-640.webp', './assets/avatar.svg', './assets/noise.svg', './assets/zoom.svg',
  './assets/favicon.svg', './assets/whatsapp.svg', './assets/phone.svg', './assets/icon-192.png', './manifest.webmanifest',
  './assets/fonts/plex-arabic-400.woff2', './assets/fonts/plex-arabic-700.woff2',
  './assets/fonts/plex-latin-400.woff2', './assets/fonts/plex-latin-700.woff2',
  './assets/fonts/alexandria-arabic-800.woff2', './assets/fonts/alexandria-latin-800.woff2'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request).then(response => {
    if (response.ok && response.type === 'basic') {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(request, copy));
    }
    return response;
  }).catch(async () => (await caches.match(request)) ||
    (request.mode === 'navigate' ? caches.match('./404.html') : Response.error())));
});
