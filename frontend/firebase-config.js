/* ============================================================
   LectureCast — firebase-config.js
   Real Firebase configuration — DO NOT share publicly
   ============================================================ */

// ── Offline/preview shim (runs if Firebase SDK not yet loaded) ─
if (typeof firebase === 'undefined') {
  console.warn('[LectureCast] Firebase SDK not loaded yet');
}

// ── Firebase config ───────────────────────────────────────────
var firebaseConfig = {
  apiKey:            "AIzaSyDGOlZVEg6XjEkbnI1ojUfqi_AtHlwVeXw",
  authDomain:        "lecturecast-6a1de.firebaseapp.com",
  databaseURL:       "https://lecturecast-6a1de-default-rtdb.firebaseio.com",
  projectId:         "lecturecast-6a1de",
  storageBucket:     "lecturecast-6a1de.firebasestorage.app",
  messagingSenderId: "16006981615",
  appId:             "1:16006981615:web:fb6fcd575cb153fa05781a",
  measurementId:     "G-TX0H2HJR2R"
};

// ── Initialize Firebase (guard against double-init) ───────────
if (!firebase.apps || !firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

// ── Service references ────────────────────────────────────────
window._lcAuth    = firebase.auth();
window._lcDb      = firebase.firestore();
window._lcRtdb    = firebase.database();
window._lcStorage = firebase.storage();

// ── Connection fix for weak mobile networks ───────────────────
// Lets Firestore switch to long-polling when its normal connection
// stalls. Must run before any other Firestore call, including
// enablePersistence below.
window._lcDb.settings({ experimentalAutoDetectLongPolling: true, merge: true });

// ── Durable browser persistence ───────────────────────────────
// Firestore keeps synchronized data available across reloads and brief
// connection loss. The IndexedDB outbox handles actions that must replay.
window._lcDb.enablePersistence({ synchronizeTabs: true }).catch(function(error) {
  if (error && error.code !== 'failed-precondition' && error.code !== 'unimplemented') {
    console.warn('[LectureCast] Firestore persistence unavailable:', error);
  }
});

// ── Auth persistence ──────────────────────────────────────────
window._lcAuth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);

// ── Google provider ───────────────────────────────────────────
window._lcGoogleProvider = new firebase.auth.GoogleAuthProvider();
window._lcGoogleProvider.addScope('email');
window._lcGoogleProvider.addScope('profile');

// ── Firestore collection names ────────────────────────────────
window._lcCollections = {
  USERS:        'users',
  ROOMS:        'rooms',
  QUESTIONS:    'questions',
  NOTES:        'notes',
  ATTENDANCE:   'attendance',
  UNIVERSITIES: 'universities',
  SCHEDULES:    'schedules',
  ANALYTICS:    'analytics',
};

// ── Realtime DB path helpers ──────────────────────────────────
window._lcRTPaths = {
  room:            function(roomId) { return 'rooms/' + roomId; },
  roomStudents:    function(roomId) { return 'rooms/' + roomId + '/students'; },
  roomQuestions:   function(roomId) { return 'rooms/' + roomId + '/questions'; },
  roomNotes:       function(roomId) { return 'rooms/' + roomId + '/notes'; },
  roomAudioState:  function(roomId) { return 'rooms/' + roomId + '/audioState'; },
  studentPresence: function(roomId, uid) { return 'rooms/' + roomId + '/students/' + uid; },
  liveRooms:       function() { return 'liveRooms'; },
};

// ── Timestamp helpers ─────────────────────────────────────────
window._lcServerTimestamp = function() {
  return firebase.firestore.FieldValue.serverTimestamp();
};
window._lcRtdbTimestamp = function() {
  return firebase.database.ServerValue.TIMESTAMP;
};

// ── Storage path helpers ──────────────────────────────────────
window._lcStoragePaths = {
  avatar: function(uid)    { return 'avatars/' + uid + '/profile.jpg'; },
  notes:  function(roomId) { return 'notes/' + roomId + '/notes.txt'; },
};

// ── Firebase is fully configured ─────────────────────────────
window._lcFirebaseConfigured = true;

// ── Global export ─────────────────────────────────────────────
window.LectureCastFirebase = {
  auth:            window._lcAuth,
  db:              window._lcDb,
  rtdb:            window._lcRtdb,
  storage:         window._lcStorage,
  googleProvider:  window._lcGoogleProvider,
  Collections:     window._lcCollections,
  RTPaths:         window._lcRTPaths,
  StoragePaths:    window._lcStoragePaths,
  serverTimestamp: window._lcServerTimestamp,
  rtdbTimestamp:   window._lcRtdbTimestamp,
};

console.log('[LectureCast] Firebase initialized ✓');
