
/* Firebase Cloud Messaging background support.
   Keep this worker at the existing service-worker.js path. */

importScripts(
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js'
);

importScripts(
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-messaging-compat.js'
);

firebase.initializeApp({
  apiKey: 'AIzaSyDGOlZVEg6XjEkbnI1ojUfqi_AtHlwVeXw',
  authDomain: 'lecturecast-6a1de.firebaseapp.com',
  databaseURL: 'https://lecturecast-6a1de-default-rtdb.firebaseio.com',
  projectId: 'lecturecast-6a1de',
  storageBucket: 'lecturecast-6a1de.firebasestorage.app',
  messagingSenderId: '16006981615',
  appId: '1:16006981615:web:fb6fcd575cb153fa05781a'
});

var lcMessaging = firebase.messaging();

/* LectureCast offline app shell */

var CACHE_NAME = 'lecturecast-shell-v1';

var SHELL = [
  './',
  './index.html',
  './login.html',
  './signup.html',
  './main.css',
  './auth.css',
  './dashboard.css',
  './responsive.css',
  './app.js',
  './firebase-config.js',
  './offline-store.js',
  './offline-ui.js',
  './manifest.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) {
        return cache.addAll(SHELL).catch(function () {
          return undefined;
        });
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (key) {
              return key !== CACHE_NAME;
            })
            .map(function (key) {
              return caches.delete(key);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;

  if (
    request.method !== 'GET' ||
    new URL(request.url).origin !== self.location.origin
  ) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then(function (response) {
        if (response && response.ok) {
          var copy = response.clone();

          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(request, copy);
          });
        }

        return response;
      })
      .catch(function () {
        return caches.match(request).then(function (cached) {
          return cached ||
            (
              request.mode === 'navigate'
                ? caches.match('./index.html')
                : Response.error()
            );
        });
      })
  );
});
