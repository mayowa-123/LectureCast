/* LectureCast offline app shell. Network is used when available; cached same-origin
   resources remain available when the connection is unavailable. */
var CACHE_NAME = 'lecturecast-shell-v1';
var SHELL = [
  './', './index.html', './login.html', './signup.html',
  './main.css', './auth.css', './dashboard.css', './responsive.css',
  './app.js', './firebase-config.js', './offline-store.js', './offline-ui.js',
  './manifest.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE_NAME).then(function (cache) {
    return cache.addAll(SHELL).catch(function () { return undefined; });
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (key) { return key !== CACHE_NAME; }).map(function (key) { return caches.delete(key); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request).then(function (response) {
    if (response && response.ok) {
      var copy = response.clone();
      caches.open(CACHE_NAME).then(function (cache) { cache.put(request, copy); });
    }
    return response;
  }).catch(function () {
    return caches.match(request).then(function (cached) {
      return cached || (request.mode === 'navigate' ? caches.match('./index.html') : Response.error());
    });
  }));
});
