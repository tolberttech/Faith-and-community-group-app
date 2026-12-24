/* global SHELL, VERSION */
// Only the app itself is cached here. Group content is private and is handled (and cleared at log out) by api.js.
const NAME = 'shell-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Every page is the same small shell, so it opens at once even with no signal.
  const key = e.request.mode === 'navigate' ? '/' : e.request;
  e.respondWith(caches.match(key).then((hit) => hit || fetch(e.request)));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch (err) { /* show the plain notice below */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Palava Hut', { body: d.body || 'You have a new message.', tag: d.tag, icon: '/icon-192.png', data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, location.origin);
  if (url.origin !== location.origin) return;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    if (!list.length) return self.clients.openWindow(url.href);
    list[0].postMessage({ go: url.pathname });
    return list[0].focus();
  }));
});
