/* Firebase Cloud Messaging background support.
   Keep this worker at the existing service-worker.js path. */

importScripts(
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js',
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
var CACHE_NAME = 'lecturecast-shell-v7';

// Cache the complete local route shell at install time. Remote data remains
// online-only, while a previously installed app can still open its routes and
// render cached Firestore/IndexedDB data without downloading the whole app.
var SHELL = [
  './', './index.html', './login.html', './signup.html', './check.html',
  './admin.html', './ai-assistant.html', './analytics.html',
  './attendance-history.html', './broadcaster.html',
  './join.html', './start.html',
  './lecturer-attendance.html', './lecturer-dashboard.html', './library.html',
  './lecturer-rooms.html', './listening-room.html', './live-notes.html',
  './live-now.html', './live-qa.html', './profile.html', './report.html',
  './schedule.html', './student-classes.html', './student-dashboard.html',
  './main.css', './auth.css', './dashboard.css', './dropdown-styles.css',
  './compact.css', './live.css', './offline.css', './redesign.css',
  './responsive.css', './app.js', './auth.js', './firebase-config.js',
  './offline-store.js', './offline-ui.js', './install.js', './universities.js',
  './admin.js', './analytics.js', './attendance.js', './audio-engine.js',
  './broadcast-host.js', './broadcast.js', './enrollment-manager.js',
  './lecturer-attendance.js', './lecturer-dashboard.js', './lecturer-rooms.js',
  './listening.js', './live-host.js', './live-now.js', './location-service.js', './downloads.js', './library.js', './share.js',
  './vendor/qrcodejs/qrcode.min.js', './og/lecturecast-share.png',
  './notes.js', './notifications.js', './profile.js', './qa.js', './recording.js',
  './report.js', './rooms.js', './schedule.js', './student-classes.js',
  './student-dashboard.js', './upcoming.js', './webrtc.js',
  './manifest.json', './service-worker.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      // Cache entries independently so one optional route cannot prevent the
      // rest of the app shell from being installed.
      return Promise.all(SHELL.map(function (url) {
        return cache.add(url).catch(function (error) {
          console.warn('[LectureCast] Shell asset skipped:', url, error);
        });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== CACHE_NAME;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isStatic(request) {
  return /\.(?:css|js|json|png|jpg|jpeg|svg|webp|ico|woff2?)$/i.test(new URL(request.url).pathname);
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  var url = new URL(request.url);
  var sameOrigin = url.origin === self.location.origin;
  var cacheableRemote = url.origin === 'https://www.gstatic.com' ||
    url.origin === 'https://cdn.jsdelivr.net';

  if (request.method !== 'GET' || (!sameOrigin && !cacheableRemote)) return;

  if (sameOrigin && isStatic(request)) {
    event.respondWith(caches.match(request).then(function (cached) {
      if (cached) return cached;
      return fetch(request).then(function (response) {
        if (response && response.ok) {
          caches.open(CACHE_NAME).then(function (cache) { cache.put(request, response.clone()); });
        }
        return response;
      });
    }));
    return;
  }

  // Documents prefer a fresh copy while online, but always fall back to the
  // installed route shell when the device is offline.
  event.respondWith(
    fetch(request).then(function (response) {
      if (response && response.ok) {
        caches.open(CACHE_NAME).then(function (cache) { cache.put(request, response.clone()); });
      }
      return response;
    }).catch(function () {
      return caches.match(request).then(function (cached) {
        return cached || (request.mode === 'navigate' ? caches.match('./index.html') : Response.error());
      });
    })
  );
});
