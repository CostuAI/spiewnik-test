// Service worker PWA: zawsze najpierw sieć z kontrolą świeżości (no-cache → 304, gdy bez zmian), a bez internetu pamięć podręczna.
// Build GitHub Pages dopisuje wersję do nazwy pamięci i adresów plików.
const CACHE = 'spiewnik-shell-v1';
const SHELL = [
  './', './index.html', './style.css', './section-nav.css', './reader.css',
  './app.js', './parser.js', './editor.js', './music.js', './config.js',
  './icon.svg', './icon-180.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png',
  './manifest.webmanifest'
];
const scopeUrl = path => new URL(path, self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(SHELL.map(scopeUrl))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then(response => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request) || await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const shell = await caches.match(scopeUrl('./index.html'));
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});
