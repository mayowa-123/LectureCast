/* ============================================================
   LectureCast — listening.js (FIXED - AUDIO WORKING)
   Lecturer can see all students currently in class
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var rtdb        = window.LectureCastFirebase.rtdb;
var Collections = window.LectureCastFirebase.Collections;
var RTPaths     = window.LectureCastFirebase.RTPaths;
var serverTimestamp = window.LectureCastFirebase.serverTimestamp;
var rtdbTimestamp   = window.LectureCastFirebase.rtdbTimestamp;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

function lcEscape(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// ── Timeout helper: a step that hangs now fails after `ms` instead of waiting forever ──
function withTimeout(promise, ms, label) {
  return new Promise(function(resolve, reject) {
    var timer = setTimeout(function() { reject(new Error(label + ' timed out')); }, ms);
    Promise.resolve(promise).then(function(value) {
      clearTimeout(timer);
      resolve(value);
    }, function(error) {
      clearTimeout(timer);
      reject(error);
    });
  });
}

// ── Safe Sentry helpers: never break the app, even if Sentry fails to load ──
function track(msg) { try { window.Sentry && Sentry.addBreadcrumb({ message: msg }); } catch (e) {} }
function report(err) { try { window.Sentry && Sentry.captureException(err); } catch (e) {} }

var ListeningScreen = {
  roomId:    null,
  roomData:  null,
  _listeners: [],
  _attendanceId: null,
  _isLecturer: false,
  _unsubAttendance: null,
  _isListening: false,
  _connecting: false,
  _leaveStarted: false,

  init: async function() {
    if (window.lcSweepStaleRooms) window.lcSweepStaleRooms();
    // Opened inside the overlay while a class is already playing? Hand it to the page that holds the audio.
    if (window.self !== window.top) {
      try {
        var p0  = new URLSearchParams(window.location.search);
        var rid = p0.get('roomId') || p0.get('id') || p0.get('code');
        if (rid && window.top.LectureCastHost && window.top.LectureCastHost.openRoom(rid)) return;
      } catch (e) {}
    }

    if (window.ScreenAwake) ScreenAwake.enableIfPreferred();
    this._showLoading();
    var params = new URLSearchParams(window.location.search);
    this.roomId = params.get('roomId') || params.get('id') || params.get('code');
    if (!this.roomId) { window.location.href = 'student-dashboard.html'; return; }

    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) { Toast.error('Please sign in first.'); window.location.href = 'login.html'; return; }

    if (this.roomId.length === 6) {
      console.log('[Listening] Resolving code:', this.roomId);
      var room;
      try {
        room = await withTimeout(RoomsModule.findRoomByCode(this.roomId), 15000, 'Room lookup');
      } catch (e) {
        report(e);
        Toast.error('Slow connection. Could not load the class. Please try again.');
        setTimeout(function() { window.location.href = 'student-dashboard.html'; }, 2500);
        return;
      }
      if (!room) { 
        Toast.error('Room code not found.'); 
        window.location.href = 'student-dashboard.html'; 
        return; 
      }
      this.roomId   = room.id;
      this.roomData = room;
      console.log('[Listening] ✅ Code resolved to room:', this.roomId);
    } else {
      try {
        var snap = await withTimeout(db.collection(Collections.ROOMS).doc(this.roomId).get(), 15000, 'Room load');
        if (!snap.exists) { 
          Toast.error('Room not found.'); 
          window.location.href = 'student-dashboard.html'; 
          return; 
        }
        this.roomData = snap.data();
        console.log('[Listening] ✅ Room found by ID:', this.roomId);
      } catch(e) {
        Toast.error('Could not load room.');
        console.error('[Listening] Error:', e);
        window.location.href = 'student-dashboard.html';
        return;
      }
    }

    // Check if current user is the lecturer
    this._isLecturer = (this.roomData.lecturerId === uid);
    console.log('[Listening] Is lecturer:', this._isLecturer);
    this._paintHeader();

    if (!this._isLecturer && this.roomData.joiningOpen === false) {
      Toast.error('This class is already in progress and is no longer accepting new students. Please contact the lecturer if you should be admitted.');
      setTimeout(function() { window.location.href = 'student-dashboard.html'; }, 2500);
      return;
    }

    // Geofence is enforced HERE so every way into a class (room code, class list, direct link) is covered.
    this._geo = { verified: false, distanceKm: null };
    var hasClassLocation = typeof this.roomData.roomLat === 'number' && typeof this.roomData.roomLng === 'number';
    if (!this._isLecturer && hasClassLocation) {
      Toast.info('Checking your location...');
      var prox = await withTimeout(
        LocationService.checkProximity(this.roomData.roomLat, this.roomData.roomLng, this.roomData.geofenceRadiusKm || LocationService.DEFAULT_RADIUS_KM),
        45000, 'Location check'
      ).catch(function(e) {
        report(e);
        return { allowed: false, message: e && e.message ? e.message : 'Could not get your location. Check GPS and precise location permission.' };
      });
      if (!prox.allowed) {
        Toast.error(prox.message || 'You must be at the class location to join.');
        setTimeout(function() { window.location.href = 'student-dashboard.html'; }, 2500);
        return;
      }
      this._geo = { verified: true, distanceKm: prox.distance };
    }

    this._updateUI();
    this._listenStudentCount();
    this._listenRoomStatus();
    this._bindUI();
    // Attendance is recorded only AFTER the student's audio connection succeeds
    // (see _startListening). Opening this page alone must not count as attending.
    
    // If lecturer, show attendance panel
    if (this._isLecturer) {
      this._setupAttendancePanel();
    }
  },

  // Replace the page's sample text with a loading state until the real class loads
  _showLoading: function() {
    var s = function(id, v) { var e = document.getElementById(id); if (e) e.textContent = v; };
    s('barCourseCode',        'Loading...');
    s('barCourseName',        '');
    s('lecturerName',         '...');
    s('universityBreadcrumb', '');
    s('roomCodeDisplay',      '------');
    s('listeningLabel',       'CONNECTING');
    s('studentsOnline',       '-');
    s('latencyValue',         '-');
    s('connectionStatus',     'Not connected');
  },

  // Text only, safe to call early
  _paintHeader: function() {
    var r = this.roomData || {};
    var s = function(id, v) { var e = document.getElementById(id); if(e) e.textContent = v; };
    s('barCourseCode',         r.courseCode  || '');
    s('barCourseName',         r.courseTitle || '');
    s('lecturerName',          r.lecturerName || 'Lecturer');
    s('universityBreadcrumb',  [r.university, r.faculty, r.department].filter(Boolean).join(' · '));
    s('roomCodeDisplay',       r.code || '');
    document.title = (r.courseCode || '') + ' — Listening';
  },

  _updateUI: function() {
    var r = this.roomData || {};
    this._paintHeader();

    sessionStorage.setItem('lc_active_room', JSON.stringify({
      id:          this.roomId,
      code:        r.code,
      courseCode:  r.courseCode,
      courseTitle: r.courseTitle,
      lecturerName: r.lecturerName || 'Lecturer',
    }));
    if (window.initDeskPanels) window.initDeskPanels(this.roomId);
  },

  _startListening: async function() {
    var self = this;
    if (self._connecting) return;
    self._connecting = true;

    var btn = document.getElementById('startListeningBtn');
    var oldHTML = btn ? btn.innerHTML : '';
    function reset() {
      self._connecting = false;
      if (btn) { btn.disabled = false; btn.innerHTML = oldHTML; }
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Connecting...'; }
    track('listen: tapped');

    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) { Toast.error('Please sign in first.'); reset(); return; }

    // Refresh the control state immediately before joining. This also protects the
    // fallback WebRTC path, which does not request a LiveKit token.
    try {
      var freshRoom = await withTimeout(db.collection(Collections.ROOMS).doc(self.roomId).get(), 8000, 'Class control check');
      if (freshRoom.exists) self.roomData = Object.assign({}, self.roomData, freshRoom.data());
      if (self.roomData.joiningOpen === false) {
        Toast.error('This class is already in progress and is no longer accepting new students. Please contact the lecturer if you should be admitted.');
        reset();
        return;
      }
    } catch (controlError) { console.warn('[Listening] Could not refresh class controls:', controlError); }

    // ✅ FIX: Pre-create audio element on user interaction (unlocks autoplay)
    console.log('[Listening] User clicked Start Listening - initializing audio');
    if (window.Listener && window.Listener.initAudioElement) {
      window.Listener.initAudioElement();
    }

    // The audio engine is chosen when the lecturer starts the class, so only join one that is on air
    try {
      track('listen: checking isLive');
      var liveSnap = await withTimeout(
        rtdb.ref(RTPaths.room(self.roomId) + '/isLive').once('value'),
        8000, 'Live check'
      );
      if (liveSnap.val() !== true) {
        Toast.warning('This class is not live yet. Please wait for the lecturer to start it.');
        reset();
        return;
      }
    } catch (e) {
      // if this check fails, let the join below report the real problem
      report(e);
    }

    try {
      console.log('[Listening] Joining WebRTC room...');
      track('listen: joining');
      await withTimeout(Listener.join(self.roomId, uid), 20000, 'Audio connection');
      track('listen: joined');
      // Joining confirms presence and connection, but must not start audible playback.
      Listener.setListenLive(false);
      self._isListening = true;
      self._connecting = false;
      // Connected for real: now (and only now) the student counts as present.
      // Not awaited so a slow network never delays the "You are in the class" screen.
      if (!self._isLecturer) self._recordAttendance();
      if (window.LectureCastHost) LectureCastHost.start(self.roomData || {}, self.roomId);
      if (btn) btn.classList.add('hidden');
      var lbl = document.getElementById('listeningLabel'); if (lbl) lbl.textContent = 'LIVE';
      var circ = document.getElementById('listeningCircle'); if (circ) circ.classList.remove('paused');
      var liveBtn = document.getElementById('listenLiveBtn'); if (liveBtn) liveBtn.style.display = 'flex';
      Toast.success('You are in the class and your phone is silent. Tap the speaker icon to hear the lecturer.');
    } catch(err) {
      report(err);
      console.error('[Listening] Error:', err);
      // Clean up a half-finished connection so the next tap starts fresh
      try { Promise.resolve(Listener.leave()).catch(function() {}); } catch (e) {}
      reset();
      // Remember what went wrong so "Report a problem" can attach it
      try {
        sessionStorage.setItem('lc_last_error', JSON.stringify({
          message: String((err && err.message) || 'Could not connect').slice(0, 200),
          roomId: self.roomId || '', at: Date.now()
        }));
      } catch (e) {}
      var joinMessage = err && err.code === 'joining_closed'
        ? 'This class is already in progress and is no longer accepting new students. Please contact the lecturer if you should be admitted.'
        : (err && err.code === 'location_required'
          ? 'Location could not be confirmed. Enable location access and retry.'
          : (err && err.code === 'too_far'
            ? 'You are outside the location range set for this class. Move closer to the classroom or contact the lecturer.'
            : userFriendlyError(err, 'We could not connect you to the class. Please check your connection and try again.')));
      Toast.error(joinMessage);
    }
  },

  onTransportState: function(state) {
    if (state === 'reconnecting' || this._leaveStarted) return;
    var status = document.getElementById('connectionStatus');
    var label = document.getElementById('listeningLabel');
    var circle = document.getElementById('listeningCircle');
    var startBtn = document.getElementById('startListeningBtn');
    var liveBtn = document.getElementById('listenLiveBtn');
    if (state === 'connected') {
      this._isListening = true;
      if (status) status.textContent = 'connected';
      if (label) label.textContent = 'LIVE';
      if (circle) circle.classList.remove('paused');
      if (startBtn) startBtn.classList.add('hidden');
      if (liveBtn) liveBtn.style.display = 'flex';
      return;
    }
    if (state !== 'disconnected') return;
    this._isListening = false;
    if (status) status.textContent = 'disconnected';
    if (label) label.textContent = 'DISCONNECTED';
    if (circle) circle.classList.add('paused');
    if (liveBtn) liveBtn.style.display = 'none';
    if (startBtn) { startBtn.classList.remove('hidden'); startBtn.disabled = false; startBtn.textContent = 'Reconnect'; }
    if (window.lectureRecorder && window.lectureRecorder.finishForRoomEnd) {
      window.lectureRecorder.finishForRoomEnd().catch(function(e) { console.error('[Recording] Final save failed:', e); });
    }
  },

  _listenStudentCount: function() {
    var ref = rtdb.ref(RTPaths.roomStudents(this.roomId));
    ref.on('value', function(snap) {
      var count = snap.numChildren ? snap.numChildren() : 0;
      var el = document.getElementById('studentsOnline');
      if (el) el.textContent = count;
    });
    this._listeners.push({ ref: ref, event: 'value' });
  },

  _listenRoomStatus: function() {
    var self = this;
    var wasLive = null;
    var ref = rtdb.ref(RTPaths.room(this.roomId) + '/isLive');
    ref.on('value', function(snap) {
      var isLive  = snap.val();
      var circle  = document.getElementById('listeningCircle');
      var label   = document.getElementById('listeningLabel');
      if (isLive === true) {
        // "LIVE" only once this student has actually joined; before that the circle says NOT JOINED
        if (circle) circle.classList.toggle('paused', !self._isListening);
        if (label)  label.textContent = self._isListening ? 'LIVE' : 'NOT JOINED';
        if (wasLive === false && !self._isListening) Toast.info('The class is live now. Tap Start Listening to join.');
      } else {
        // never started yet vs. finished
        if (window.LectureCastHost && self._isListening) LectureCastHost.close();
        var neverStarted = !self.roomData || self.roomData.status === 'idle';
        if (circle) circle.classList.add('paused');
        if (label)  label.textContent = neverStarted ? 'WAITING' : 'ENDED';
        Toast.info(neverStarted ? 'Waiting for the lecturer to start the class.' : 'The lecturer has ended this broadcast.');
        if (!neverStarted && window.lectureRecorder && window.lectureRecorder.finishForRoomEnd) {
          window.lectureRecorder.finishForRoomEnd().catch(function(e) { console.error('[Recording] Final save failed:', e); });
        }
      }
      wasLive = (isLive === true);
    });
    this._listeners.push({ ref: ref, event: 'value' });
  },

  _bindUI: function() {
    var self   = this;
    
    // ── Start Listening Button ──
    var startBtn = document.getElementById('startListeningBtn');
    if (startBtn) {
      startBtn.addEventListener('click', function() {
        self._startListening();
      });
    }

    // ── Listen live (silent by default) ──
    var liveBtn = document.getElementById('listenLiveBtn');
    if (liveBtn) liveBtn.addEventListener('click', function() {
      Listener.setListenLive(!Listener.listenLive);
      var on = Listener.listenLive;
      liveBtn.style.background = on ? '#16a34a' : '#374151';
      liveBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      liveBtn.setAttribute('aria-label', on ? 'Sound on. Tap to go silent' : 'Sound off. Tap to hear the lecturer');
      liveBtn.querySelector('.spk-on').style.display = on ? '' : 'none';
      liveBtn.querySelector('.spk-off').style.display = on ? 'none' : '';
      if (window.LectureCastHost && LectureCastHost.setListeningState) LectureCastHost.setListeningState(on);
      if (on) Toast.success('Sound on. You can hear the lecturer.'); else Toast.info('Silent. Tap the speaker to hear the lecturer again.');
    });

    // ── Volume Slider ──
    var slider = document.getElementById('volumeSlider');
    var pctEl  = document.getElementById('volumePct');
    if (slider) {
      slider.addEventListener('input', function() {
        var val = slider.value;
        if (pctEl) pctEl.textContent = val + '%';
        slider.style.setProperty('--vol', val + '%');
        Listener.setVolume(parseInt(val, 10));
      });
    }

    // ── Leave Room Buttons ──
    ['leaveRoomBtn','leaveRoomTopBtn'].forEach(function(id) {
      var btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', function() { self._leave(); });
    });

    // ── Back arrow: keep the class playing and open the app on top of it ──
    var backBtn = document.getElementById('backBtn');
    if (backBtn) backBtn.addEventListener('click', function(e) {
      if (window.LectureCastHost && LectureCastHost.open('student-dashboard.html')) e.preventDefault();
    });

    // ── Q&A Navigation ──
    var qaBtn = document.getElementById('goToQABtn');
    if (qaBtn) qaBtn.addEventListener('click', function(e) {
      e.preventDefault();
      var url = 'live-qa.html?id=' + self.roomId;
      if (!(window.LectureCastHost && LectureCastHost.open(url))) window.location.href = url;
    });

    // ── Notes Navigation ──
    var notesBtn = document.getElementById('goToNotesBtn');
    if (notesBtn) notesBtn.addEventListener('click', function(e) {
      e.preventDefault();
      var url = 'live-notes.html?id=' + self.roomId;
      if (!(window.LectureCastHost && LectureCastHost.open(url))) window.location.href = url;
    });
  },

  _leave: async function(dest) {
    if (this._leaveStarted) return;
    this._leaveStarted = true;
    var attendanceId = this._attendanceId;
    var joinedAtMs = this._joinedAtMs;
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    this._isListening = false;
    try { sessionStorage.removeItem('lc_active_room'); } catch(e) {}
    try { if (window.LectureCastHost) LectureCastHost.stop(); } catch(e) {}
    try { this._cleanup(); }
    catch(e) { console.warn('[Listening] Local listener cleanup failed:', e); }
    try { await withTimeout(Promise.resolve(Listener.leave()), 1200, 'Audio cleanup'); }
    catch(e) { console.warn('[Listening] Audio cleanup did not finish before navigation:', e); }
    if (attendanceId && uid) {
      try {
        await withTimeout(db.collection(Collections.ATTENDANCE).doc(attendanceId).update({
          leftAt: serverTimestamp(),
          durationSeconds: joinedAtMs ? Math.max(0, Math.round((Date.now() - joinedAtMs) / 1000)) : 0
        }), 1200, 'Attendance leave update');
      } catch(e) { console.warn('[Attendance] Leave update failed or timed out:', e); }
    }
    this._attendanceId = null;
    window.location.href = (typeof dest === 'string' && dest) ? dest : 'student-dashboard.html';
  },

  _recordAttendance: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;

    try {
      // Equality filters only (no orderBy), so Firestore needs no custom index.
      // A missing index used to make this throw and attendance was never saved.
      var attendSnap = await db
        .collection(Collections.ATTENDANCE)
        .where('studentId', '==', uid)
        .where('roomId', '==', this.roomId)
        .get();

      var openDoc = null;
      attendSnap.docs.forEach(function(d) {
        var x = d.data();
        if (x.leftAt !== null && x.leftAt !== undefined) return;
        var t = x.joinedAt && x.joinedAt.toMillis ? x.joinedAt.toMillis() : 0;
        if (!openDoc || t > openDoc.t) openDoc = { doc: d, t: t };
      });

      if (openDoc) {
        this._attendanceId = openDoc.doc.id;
        this._joinedAtMs = openDoc.t || Date.now();
        return;
      }

      var r = this.roomData || {};
      var me = (typeof _currentUser !== 'undefined' && _currentUser) || {};
      var geo = this._geo || { verified: false, distanceKm: null };
      this._joinedAtMs = Date.now();

      var result = await RoomsModule.callApi('/' + encodeURIComponent(this.roomId) + '/attendance', 'POST', {
        locationVerified: !!geo.verified,
        distanceKm: (typeof geo.distanceKm === 'number') ? Math.round(geo.distanceKm * 1000) / 1000 : null
      });
      this._attendanceId = result.attendanceId;
      console.log('[Attendance] Recorded:', this._attendanceId);
    } catch(e) {
      if (e && e.message === 'attendance_closed') Toast.info('Attendance for this class has ended. You may continue listening to the lecture.');
      else console.warn('[Attendance] Recording failed:', e);
    }
  },

  _recordLeave: async function() {
    if (!this._attendanceId) return;
    try {
      await db.collection(Collections.ATTENDANCE)
        .doc(this._attendanceId)
        .update({
          leftAt: serverTimestamp(),
          durationSeconds: this._joinedAtMs ? Math.max(0, Math.round((Date.now() - this._joinedAtMs) / 1000)) : 0
        });
      this._attendanceId = null;
    } catch(e) {
      console.warn('[Attendance] Leave recording failed:', e);
    }
  },

  // ========== ATTENDANCE PANEL FOR LECTURER ==========
  _setupAttendancePanel: function() {
    var self = this;
    console.log('[Attendance] Setting up attendance panel for lecturer');

    if (this._unsubAttendance) this._unsubAttendance();

    // Listen to all students in this room currently
    this._unsubAttendance = db.collection(Collections.ATTENDANCE)
      .where('roomId', '==', this.roomId)
      .where('lecturerId', '==', (this.roomData && this.roomData.lecturerId) || '')
      .where('leftAt', '==', null)
      .onSnapshot(function(snap) {
        var students = snap.docs.map(function(doc) {
          var data = doc.data();
          data.id = doc.id;
          return data;
        });

        console.log('[Attendance] Found', students.length, 'active students');
        self._renderAttendancePanel(students);
      }, function(err) {
        console.warn('[Attendance] Error:', err);
      });
  },

  _renderAttendancePanel: async function(attendanceRecords) {
    var container = document.getElementById('attendancePanelList');
    if (!container) {
      console.warn('[Attendance] Panel list container not found');
      return;
    }

    if (!attendanceRecords.length) {
      container.innerHTML = '<div style="padding: 12px; text-align: center; color: var(--text-muted); font-size: 14px;">No students in class yet</div>';
      return;
    }

    // Get student details for each attendance record
    var studentPromises = attendanceRecords.map(async function(record) {
      try {
        var studentSnap = await db.collection(Collections.USERS).doc(record.studentId).get();
        var studentData = studentSnap.exists ? studentSnap.data() : {};
        
        var joinedTime = record.joinedAt && record.joinedAt.toDate ? record.joinedAt.toDate() : new Date();
        var joinedStr = joinedTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

        return {
          name: record.studentName || studentData.fullName || 'Unknown student',
          studentId: record.matricNumber || studentData.studentId || '',
          uid: record.studentId,
          joinedAt: joinedStr
        };
      } catch(err) {
        console.warn('[Attendance] Error loading student:', err);
        return {
          name: record.studentName || 'Unknown student',
          studentId: record.matricNumber || '',
          uid: record.studentId,
          joinedAt: 'N/A'
        };
      }
    });

    var students = await Promise.all(studentPromises);

    container.innerHTML = students.map(function(student) {
      return `
        <div style="
          padding: 12px;
          border-bottom: 1px solid var(--surface-2);
          display: flex;
          justify-content: space-between;
          align-items: center;
        ">
          <div>
            <div style="font-weight: 600; font-size: 14px;">${lcEscape(student.name)}</div>
            <div style="font-size: 12px; color: var(--text-muted);">${student.studentId ? 'Matric: ' + lcEscape(student.studentId) : 'No matric number'}</div>
          </div>
          <div style="font-size: 12px; color: var(--text-muted); text-align: right;">
            <div>Joined</div>
            <div style="font-weight: 600; color: var(--primary);">${student.joinedAt}</div>
          </div>
        </div>
      `;
    }).join('');
  },

  _cleanup: function() {
    this._listeners.forEach(function(item) {
      if (item.ref && item.event) {
        item.ref.off(item.event);
      }
    });
    this._listeners = [];
    
    if (this._unsubAttendance) {
      this._unsubAttendance();
      this._unsubAttendance = null;
    }
  },

  destroy: function() {
    this._cleanup();
  },
};

document.addEventListener('DOMContentLoaded', function() {
  ListeningScreen.init();
});

window.addEventListener('beforeunload', function() {
  ListeningScreen.destroy();
});

// Tab closed or app swiped away: save the leave time so the lecturer does not see
// this student as "In class now" for hours. (Pages kept in the back/forward cache are skipped.)
window.addEventListener('pagehide', function(e) {
  if (e && e.persisted) return;
  if (ListeningScreen._attendanceId) ListeningScreen._recordLeave();
});

window.ListeningScreen = ListeningScreen;
