<<<<<<< HEAD
const CACHE = 'ju-alap-v58';
const SHELL = ['/', '/styles.css?v=4', '/app.js?v=51', '/logo.png', '/manifest.webmanifest'];
=======
const CACHE = 'ju-alap-v55';
const SHELL = ['/', '/styles.css?v=4', '/app.js?v=55', '/logo.png', '/manifest.webmanifest'];
>>>>>>> 6feac6a (Separate premium chat per tab)
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || e.request.url.includes('/socket.io/') || e.request.url.includes('/api/') || e.request.url.includes('/health') || e.request.url.includes('/admin.html') || e.request.url.includes('/admin.js')) return;
  e.respondWith(fetch(e.request).then(res => {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request)));
});
