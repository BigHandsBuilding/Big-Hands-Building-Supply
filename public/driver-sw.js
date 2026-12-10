// Offline support for the driver app (/driver). Pages and files are fetched fresh when there's signal and
// fall back to the last saved copy when there isn't. The delivery list itself is saved by the page.
const CACHE = 'bh-driver-v11';
const FILES = ['/driver', '/styles.css', '/app.js', '/auth.js', '/vendor/supabase.js', '/img/logo.png', '/img/icon-192.png', '/driver.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const key = url.pathname === '/driver' || url.pathname === '/driver.html' ? '/driver' : url.pathname;
  if (!FILES.includes(key)) return;
  // Network first, but with weak signal don't leave the driver staring at a blank screen: after 4s use the saved copy
  // (the fresh copy still lands in the cache for next time).
  const net = fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
    return res;
  });
  e.respondWith(caches.match(key).then((cached) => {
    if (!cached) return net;
    const slow = new Promise((r) => setTimeout(() => r(cached), 4000));
    return Promise.race([net.catch(() => cached), slow]);
  }));
});
