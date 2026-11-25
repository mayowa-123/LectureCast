
/* ============================================================
   LectureCast — firebase-config.js
   ============================================================ */

// Offline/preview shim
if (typeof firebase === 'undefined') {
  console.warn('[LectureCast] Firebase SDK not loaded yet');
}

// Firebase configuration
var firebaseConfig = {
  apiKey: "AIzaSyDGOlZVEg6XjEkbnI1ojUfqi_AtHlwVeXw",
  authDomain: "lecturecast-6a1de.firebaseapp.com",
  databaseURL: "https://lecturecast-6a1de-default-rtdb.firebaseio.com",
  projectId: "lecturecast-6a1de",
  storageBucket: "lecturecast-6a1de.firebasestorage.app",
  messagingSenderId: "16006981615",
  appId: "1:16006981615:web:fb6fcd575cb153fa05781a",
  measurementId: "G-TX0H2HJR2R"
};

// Initialize Firebase
if (!firebase.apps || !firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

// Service references
window._lcAuth = firebase.auth();
window._lcDb = firebase.firestore();
window._lcRtdb = firebase.database();
window._lcStorage = firebase.storage();

// Connection fix for weak mobile networks
window._lcDb.settings({
  experimentalAutoDetectLongPolling: true,
  merge: true
});

// Firestore persistence
window._lcDb.enablePersistence({
  synchronizeTabs: true
}).catch(function(error) {
  if (
    error &&
    error.code !== 'failed-precondition' &&
    error.code !== 'unimplemented'
  ) {
    console.warn(
      '[LectureCast] Firestore persistence unavailable:',
      error
    );
  }
});

// Authentication persistence
window._lcAuth.setPersistence(
  firebase.auth.Auth.Persistence.LOCAL
);

// Google provider
window._lcGoogleProvider =
  new firebase.auth.GoogleAuthProvider();

window._lcGoogleProvider.addScope('email');
window._lcGoogleProvider.addScope('profile');

// Firestore collection names
window._lcCollections = {
  USERS: 'users',
  ROOMS: 'rooms',
  QUESTIONS: 'questions',
  NOTES: 'notes',
  ATTENDANCE: 'attendance',
  UNIVERSITIES: 'universities',
  SCHEDULES: 'schedules',
  ANALYTICS: 'analytics',
  NOTIFICATIONS: 'notifications'
};

// Realtime Database path helpers
window._lcRTPaths = {
  room: function(roomId) {
    return 'rooms/' + roomId;
  },

  roomStudents: function(roomId) {
    return 'rooms/' + roomId + '/students';
  },

  roomQuestions: function(roomId) {
    return 'rooms/' + roomId + '/questions';
  },

  roomNotes: function(roomId) {
    return 'rooms/' + roomId + '/notes';
  },

  roomAudioState: function(roomId) {
    return 'rooms/' + roomId + '/audioState';
  },

  studentPresence: function(roomId, uid) {
    return 'rooms/' + roomId + '/students/' + uid;
  },

  liveRooms: function() {
    return 'liveRooms';
  }
};

// Timestamp helpers
window._lcServerTimestamp = function() {
  return firebase.firestore.FieldValue.serverTimestamp();
};

window._lcRtdbTimestamp = function() {
  return firebase.database.ServerValue.TIMESTAMP;
};

// Storage path helpers
window._lcStoragePaths = {
  avatar: function(uid) {
    return 'avatars/' + uid + '/profile.jpg';
  },

  notes: function(roomId) {
    return 'notes/' + roomId + '/notes.txt';
  }
};

// Firebase configured
window._lcFirebaseConfigured = true;

// Global export
window.LectureCastFirebase = {
  auth: window._lcAuth,
  db: window._lcDb,
  rtdb: window._lcRtdb,
  storage: window._lcStorage,
  googleProvider: window._lcGoogleProvider,
  Collections: window._lcCollections,
  RTPaths: window._lcRTPaths,
  StoragePaths: window._lcStoragePaths,
  serverTimestamp: window._lcServerTimestamp,
  rtdbTimestamp: window._lcRtdbTimestamp
};

console.log('[LectureCast] Firebase initialized ✓');
window.LC_FCM_VAPID_KEY = "BNuTcsxxOBJyUOZW_EgXPJq7ou4eHUgIhi9EK_K0rT-l8Y5ojFiU4rGxkABFG41qRlsBI2bok8W9B-ruYYiRnsM";
