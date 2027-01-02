const cacheName = 'snagly-studio-3';
const shell = ['/', '/app.js','/styles.css','/studio.js','/media.bundle.js','/manifest.webmanifest','/crab.svg','/nunito.woff2'];
self.addEventListener('install', event => event.waitUntil(
  caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting())
));
self.addEventListener('activate',event => event.waitUntil((async () => {
  await Promise.all(['snagly-studio-1','snagly-studio-2'].map(key => caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !shell.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(url.pathname,response.clone());
      return response;
    } catch {
      return await cache.match(url.pathname) || Response.error();
    }
  })());
});
