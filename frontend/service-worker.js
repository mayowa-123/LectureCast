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
var CACHE_NAME = 'lecturecast-shell-v14';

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

['app', 'auth', 'firestore', 'database', 'storage', 'messaging'].forEach(function (name) {
  SHELL.push('https://www.gstatic.com/firebasejs/9.23.0/firebase-' + name + '-compat.js');
});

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
    url.origin === 'https://cdn.jsdelivr.net' ||
    url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com';

  if (request.method !== 'GET' || (!sameOrigin && !cacheableRemote)) return;
  if (sameOrigin && url.pathname.indexOf('/api/') === 0) return;

  if ((sameOrigin && isStatic(request)) || cacheableRemote) {
    event.respondWith(caches.match(request).then(function (cached) {
      if (cached) return cached;
      return fetch(request).then(function (response) {
        if (response && (response.ok || response.type === 'opaque')) {
          var copy = response.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(request, copy); });
        }
        return response;
      });
    }));
    return;
  }

  // Pages: wait 4 seconds for the network, then open the saved copy.
  // Mobile data with no bundle looks connected but never answers.
  var saved = function () {
    return caches.match(request, { ignoreSearch: true }).then(function (page) {
      if (page || !sameOrigin || url.pathname.indexOf('.') !== -1) return page;
      return caches.match('.' + url.pathname + '.html', { ignoreSearch: true });
    });
  };
  var network = fetch(request).then(function (response) {
    if (response && response.ok) {
      var copy = response.clone();
      caches.open(CACHE_NAME).then(function (cache) { cache.put(request, copy); });
    }
    return response;
  });
  event.waitUntil(network.catch(function () {}));
  event.respondWith(new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { saved().then(function (page) { if (page) resolve(page); }); }, 4000);
    network.then(function (response) { clearTimeout(timer); resolve(response); }, function (error) {
      clearTimeout(timer);
      saved().then(function (page) { return page || caches.match('./index.html'); })
        .then(function (page) { if (page) resolve(page); else reject(error); });
    });
  }));
});
