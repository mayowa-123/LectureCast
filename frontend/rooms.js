/* ============================================================
   LectureCast — rooms.js
   Real Firestore room CRUD + Realtime DB live sync
   ============================================================ */

var auth            = window.LectureCastFirebase.auth;
var db              = window.LectureCastFirebase.db;
var rtdb            = window.LectureCastFirebase.rtdb;
var Collections     = window.LectureCastFirebase.Collections;
var RTPaths         = window.LectureCastFirebase.RTPaths;
var serverTimestamp = window.LectureCastFirebase.serverTimestamp;
var rtdbTimestamp   = window.LectureCastFirebase.rtdbTimestamp;

var RoomsModule = {

  // ── Generate 6-char room code ─────────────────────────────
  _generateCode: function() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var code = '';
    for (var i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  },

  // ── CREATE ROOM ───────────────────────────────────────────
  createRoom: async function(opts) {
    var user = auth.currentUser;
    if (!user) throw new Error('Not signed in');

    // Get lecturer name from Firestore
    var lecturerName = user.displayName || 'Lecturer';
    try {
      var userSnap = await db.collection(Collections.USERS).doc(user.uid).get();
      if (userSnap.exists) lecturerName = userSnap.data().fullName || lecturerName;
    } catch(e) {}

    var code = this._generateCode();

    // Save to Firestore
    var docRef = await db.collection(Collections.ROOMS).add({
      code:         code,
      courseCode:   opts.courseCode.toUpperCase().trim(),
      courseTitle:  opts.courseTitle.trim(),
      university:   opts.university,
      faculty:      opts.faculty,
      department:   opts.department,
      lecturerId:   user.uid,
      lecturerName: lecturerName,
      status:       'idle',
      joiningOpen:  true,
      attendanceOpen: true,
      chatOpen:     true,
      geofenceRadiusKm: (typeof LocationService !== 'undefined' ? LocationService.DEFAULT_RADIUS_KM : 1),
      studentCount: 0,
      createdAt:    serverTimestamp(),
      updatedAt:    serverTimestamp(),
      startTime:    null,
    });

    // Mirror to Realtime DB for fast student discovery
    await rtdb.ref(RTPaths.room(docRef.id)).set({
      id:           docRef.id,
      code:         code,
      courseCode:   opts.courseCode.toUpperCase().trim(),
      courseTitle:  opts.courseTitle.trim(),
      university:   opts.university,
      faculty:      opts.faculty,
      department:   opts.department,
      lecturerId:   user.uid,
      lecturerName: lecturerName,
      isLive:       false,
      joiningOpen:  true,
      attendanceOpen: true,
      chatOpen:     true,
      geofenceRadiusKm: (typeof LocationService !== 'undefined' ? LocationService.DEFAULT_RADIUS_KM : 1),
      studentCount: 0,
      createdAt:    rtdbTimestamp(),
    });

    // Index by code for fast lookup
    await rtdb.ref('roomCodes/' + code).set(docRef.id);

    return { id: docRef.id, code: code };
  },

  // ── LISTEN TO LECTURER'S ROOMS (real-time) ────────────────
  listenLecturerRooms: function(uid, callback) {
    return db.collection(Collections.ROOMS)
      .where('lecturerId', '==', uid)
      .orderBy('createdAt', 'desc')
      .onSnapshot(function(snap) {
        var rooms = snap.docs.map(function(d) {
          return Object.assign({ id: d.id }, d.data());
        });
        callback(rooms);
      }, function(err) {
        console.error('Room listen error:', err);
      });
  },

  // ── LISTEN TO LIVE ROOMS (student browse) ────────────────
  listenLiveRooms: function(filters, callback) {
    var query = db.collection(Collections.ROOMS).where('status', '==', 'live');
    if (filters && filters.university) query = query.where('university', '==', filters.university);
    return query.onSnapshot(function(snap) {
      var rooms = snap.docs.map(function(d) {
        return Object.assign({ id: d.id }, d.data());
      });
      callback(rooms);
    }, function(err) {
      console.warn('Live rooms listen error:', err);
      callback([]);
    });
  },

  // ── FIND ROOM BY CODE ─────────────────────────────────────
  findRoomByCode: async function(code) {
    var upperCode = code.toUpperCase().trim();
    var findInFirestore = async function() {
      var snap = await db.collection(Collections.ROOMS)
        .where('code', '==', upperCode).limit(1).get();
      if (snap.empty) return null;
      var doc = snap.docs[0];
      return Object.assign({ id: doc.id }, doc.data());
    };
    try {
      var idSnap = await rtdb.ref('roomCodes/' + upperCode).get();
      if (!idSnap.exists()) {
        return await findInFirestore();
      }
      var roomId  = idSnap.val();
      var docSnap = await db.collection(Collections.ROOMS).doc(roomId).get();
      if (!docSnap.exists) return await findInFirestore();
      return Object.assign({ id: roomId }, docSnap.data());
    } catch(e) {
      console.error('findRoomByCode error:', e);
      // The RTDB index can fail independently; Firestore is the canonical room store.
      try { return await findInFirestore(); }
      catch (fallbackError) {
        console.error('Firestore room-code fallback failed:', fallbackError);
        throw fallbackError;
      }
    }
  },

  // ── START BROADCAST ───────────────────────────────────────
  // Small authenticated call to our own backend
  callApi: async function(path, method, body) {
    var user = (typeof auth !== 'undefined' && auth.currentUser) ||
               (window.LectureCastFirebase && window.LectureCastFirebase.auth && window.LectureCastFirebase.auth.currentUser);
    if (!user) throw new Error('Please sign in again.');
    var token = await user.getIdToken();
    var request = fetch('/api/rooms' + path, {
      method: method || 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    var res = await Promise.race([
      request,
      new Promise(function(_, reject) {
        setTimeout(function() { reject(new Error('Request timed out while waiting for a connection.')); }, 10000);
      })
    ]);
    var json = await res.json().catch(function() { return {}; });
    if (!res.ok || json.success === false) throw new Error(json.message || 'Request failed.');
    return json.data || {};
  },

  updateLiveControls: async function(roomId, controls) {
    return this.callApi('/' + encodeURIComponent(roomId) + '/controls', 'POST', controls || {});
  },

  startBroadcast: async function(roomId) {
    // If this class was scheduled, mark the schedule as used
    var scheduledNow = false;
    try {
      var pre = await db.collection(Collections.ROOMS).doc(roomId).get();
      scheduledNow = !!(pre.exists && pre.data().scheduleStatus === 'scheduled');
    } catch (e) {}
    await db.collection(Collections.ROOMS).doc(roomId).update({
      status:    'live',
      startedAt: serverTimestamp(),
      startTime: serverTimestamp(), // Added for compatibility with live-now.js
      updatedAt: serverTimestamp(),
      // Ghost-room guard: the server ends the class if these stop updating
      lastHeartbeat: serverTimestamp(),
      lastStudentAt: serverTimestamp(),
      studentCount:  0,
      peakStudents:  0,
      endReason:     null,
      scheduleStatus: scheduledNow ? 'started' : firebase.firestore.FieldValue.delete(),
    });
    await rtdb.ref(RTPaths.room(roomId)).update({
      isLive:    true,
      startedAt: rtdbTimestamp(),
    });

    // Notify students after the live state is committed. This stays in the
    // background so fan-out latency cannot delay the lecturer's class start.
    var notifyLiveInBackground = async function() {
      var fb = window.LectureCastFirebase;
      var u  = fb && fb.auth && fb.auth.currentUser;
      if (!u) throw new Error('Lecturer session is unavailable for notification request.');
      var token = await u.getIdToken();
      var notifyResponse, notifyResult = {};
      for (var attempt = 0; attempt < 2; attempt++) {
        try {
          notifyResponse = await fetch('/api/rooms/' + encodeURIComponent(roomId) + '/notify-live', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }
          });
          notifyResult = await notifyResponse.json().catch(function() { return {}; });
          if (notifyResponse.ok && notifyResult.success !== false &&
              !(notifyResult.data && notifyResult.data.complete === false)) break;
          if (notifyResponse.status < 500 ||
              (notifyResult.data && notifyResult.data.no_active_tokens > 0) || attempt === 1) break;
        } catch (requestError) {
          if (attempt === 1) throw requestError;
        }
      }
      if (!notifyResponse || !notifyResponse.ok || notifyResult.success === false ||
          (notifyResult.data && notifyResult.data.complete === false)) {
        throw new Error(notifyResult.message || 'Live notifications were incomplete.');
      }
    };
    notifyLiveInBackground().catch(function(e) {
      console.warn('[Rooms] Class is live, but live notification processing failed:', e);
      if (window.Toast && Toast.warning) Toast.warning('Class is live, but student notifications could not be confirmed.');
    });
  },

  // ── STOP BROADCAST ────────────────────────────────────────
  stopBroadcast: async function(roomId, stats) {
    stats = stats || {};
    await db.collection(Collections.ROOMS).doc(roomId).update({
      status:    'ended',
      endedAt:   serverTimestamp(),
      updatedAt: serverTimestamp(),
      lastSession: {
        peakStudents:    stats.peakStudents    || 0,
        durationSeconds: stats.durationSeconds || 0,
        avgAttendance:   stats.avgAttendance   || 0,
      }
    });
    await rtdb.ref(RTPaths.room(roomId)).update({
      isLive:  false,
      endedAt: rtdbTimestamp(),
    });
    // The class is over, so nobody is "in class" any more. This also clears old leftover entries.
    // Best effort only: ending the class must never fail because of this.
    try { await rtdb.ref(RTPaths.roomStudents(roomId)).remove(); } catch (e) {}

    // Tell the backend so the lecturer gets a summary and students get their attendance result.
    // Never blocks or breaks ending the class.
    try { this.callApi('/' + encodeURIComponent(roomId) + '/notify-ended', 'POST').catch(function() {}); } catch (e) {}
  },

  // ── DELETE ROOM ───────────────────────────────────────────
  deleteRoom: async function(roomId) {
    try {
      var snap = await db.collection(Collections.ROOMS).doc(roomId).get();
      var info = snap.exists ? snap.data() : {};
      if (info.status === 'live')  { Toast.error('This class is live. End it first.'); return; }
      if (info.status === 'ended') { Toast.error('Ended classes are kept for attendance records.'); return; }
      var code = snap.exists ? snap.data().code : null;
      await db.collection(Collections.ROOMS).doc(roomId).delete();
      await rtdb.ref(RTPaths.room(roomId)).remove();
      if (code) await rtdb.ref('roomCodes/' + code).remove();
      Toast.success('Room deleted.');
    } catch(e) {
      Toast.error('Could not delete room.');
      console.error(e);
    }
  },

  confirmDeleteRoom: async function(roomId, courseName) {
    if (!window.confirm('Delete "' + courseName + '"? This cannot be undone.')) return;
    try {
      var snap = await db.collection(Collections.ROOMS).doc(roomId).get();
      if (snap.exists && snap.data().scheduleStatus === 'scheduled' && snap.data().status === 'idle') {
        await this.callApi('/' + encodeURIComponent(roomId) + '/unschedule', 'POST').catch(function() {});
      }
    } catch (e) {}
    this.deleteRoom(roomId);
  },

  // ── LISTEN STUDENT COUNT (live) ───────────────────────────
  listenStudentCount: function(roomId, callback) {
    return rtdb.ref(RTPaths.roomStudents(roomId)).on('value', function(snap) {
      var count = snap.numChildren ? snap.numChildren() : 0;
      callback(count);
      // Keep Firestore in sync
      db.collection(Collections.ROOMS).doc(roomId).update({
        studentCount: count,
        updatedAt:    serverTimestamp(),
      }).catch(function(){});
    });
  },

  // ── RENDER HELPERS ────────────────────────────────────────
  _scheduleLine: function(room) {
    if (room.status !== 'idle' || room.scheduleStatus !== 'scheduled' || !room.scheduledAt) return '';
    var ms = room.scheduledAt.toMillis ? room.scheduledAt.toMillis() : 0;
    if (!ms) return '';
    var when = new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
    var diff = ms - Date.now(), text;
    if (diff <= 0) text = 'Time to start';
    else {
      var mins = Math.floor(diff / 60000), d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
      text = d > 0 ? 'Starts in ' + d + 'd ' + h + 'h' : (h > 0 ? 'Starts in ' + h + 'h ' + m + 'm' : 'Starts in ' + Math.max(m, 1) + 'm');
    }
    return '<div class="lc-sched-line"><span>' + when + '</span><span class="lc-countdown" data-countdown="' + ms + '">' + text + '</span></div>';
  },

  renderActiveRoomCard: function(room) {
    return '<div class="room-card" data-room-id="' + room.id + '">' +
      '<div class="room-card-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg></div>' +
      '<div class="room-card-body">' +
        '<div class="room-card-title">' + (room.courseCode || '') + '</div>' +
        '<div class="room-card-subtitle">' + (room.courseTitle || '') + '</div>' +
        '<div class="room-card-meta">' +
          '<span class="room-code">' + (room.code || '') + '</span>' +
          '<span class="room-card-meta-item"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg> ' + (room.studentCount || 0) + ' students</span>' +
          (room.status === 'live' ? '<span class="badge badge-success" style="font-size:0.6875rem"><span class="dot dot-success" style="width:6px;height:6px"></span>LIVE</span>' : '') +
        '</div>' +
        RoomsModule._scheduleLine(room) +
      '</div>' +
      '<div class="room-card-actions">' +
        '<button class="btn btn-primary btn-sm" onclick="window.location.href=\'broadcaster.html?id=' + room.id + '\'">' +
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg> Start</button>' +
        (room.status === 'idle' ? '<button class="btn btn-secondary btn-sm" onclick="window.location.href=\'lecturer-rooms.html?schedule=' + room.id + '\'">' + (room.scheduleStatus === 'scheduled' ? 'Reschedule' : 'Schedule') + '</button>' : '') +
        '<button class="btn btn-secondary btn-sm" onclick="RoomsModule.confirmDeleteRoom(\'' + room.id + '\', \'' + (room.courseCode || '') + '\')">Delete</button>' +
      '</div>' +
    '</div>';
  },

  renderPastRoomCard: function(room) {
    var session = room.lastSession || {};
    var dur = session.durationSeconds
      ? Math.floor(session.durationSeconds / 3600) + 'h ' + Math.floor((session.durationSeconds % 3600) / 60) + 'm'
      : '—';
    return '<div class="room-card" data-room-id="' + room.id + '">' +
      '<div class="room-card-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg></div>' +
      '<div class="room-card-body">' +
        '<div class="room-card-title">' + (room.courseCode || '') + '</div>' +
        '<div class="room-card-subtitle">' + (room.courseTitle || '') + '</div>' +
        '<div class="room-card-meta"><span class="room-code">' + (room.code || '') + '</span></div>' +
        '<div class="room-stats-grid">' +
          '<div class="room-stat-item"><span class="room-stat-label">Duration</span><span class="room-stat-value">' + dur + '</span></div>' +
          '<div class="room-stat-item"><span class="room-stat-label">Peak Students</span><span class="room-stat-value">' + (session.peakStudents || 0) + '</span></div>' +
          '<div class="room-stat-item"><span class="room-stat-label">Avg Attendance</span><span class="room-stat-value">' + (session.avgAttendance || 0) + '%</span></div>' +
        '</div>' +
      '</div>' +
    '</div>';
  },

  renderAvailableRoomCard: function(room) {
    return '<div class="available-room-card">' +
      '<div class="available-room-info">' +
        '<div class="available-room-code-title">' + (room.courseCode || '') + '</div>' +
        '<div class="available-room-name">' + (room.courseTitle || '') + '</div>' +
        '<div class="available-room-meta">' + [room.university, room.faculty, room.department].filter(Boolean).join(' · ') + '</div>' +
        '<div style="font-size:0.75rem;color:var(--text-muted);display:flex;align-items:center;gap:4px;margin-top:4px">' +
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>' +
          (room.studentCount || 0) + ' students online</div>' +
      '</div>' +
      '<div class="available-room-actions">' +
        '<span class="room-code">' + (room.code || '') + '</span>' +
        '<button class="btn btn-primary btn-sm" onclick="window.location.href=\'listening-room.html?id=' + room.id + '\'">Join</button>' +
      '</div>' +
    '</div>';
  },
};

window.RoomsModule = RoomsModule;
