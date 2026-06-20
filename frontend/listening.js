/* ============================================================
   LectureCast — listening.js (UPDATED)
   Student listening room: WITH ENROLLMENT CHECK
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

var ListeningScreen = {
  roomId:    null,
  roomData:  null,
  _listeners: [],
  _attendanceId: null,

  init: async function() {
    var params = new URLSearchParams(window.location.search);
    this.roomId = params.get('id') || params.get('code');
    if (!this.roomId) { window.location.href = 'student-dashboard.html'; return; }

    // Get current user ID
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) { Toast.error('Please sign in first.'); window.location.href = 'login.html'; return; }

    // If 6-char code, resolve to room
    if (this.roomId.length === 6) {
      var room = await RoomsModule.findRoomByCode(this.roomId);
      if (!room) { Toast.error('Room not found.'); window.location.href = 'student-dashboard.html'; return; }
      this.roomId   = room.id;
      this.roomData = room;
    } else {
      try {
        var snap = await db.collection(Collections.ROOMS).doc(this.roomId).get();
        if (!snap.exists) { Toast.error('Room not found.'); window.location.href = 'student-dashboard.html'; return; }
        this.roomData = snap.data();
      } catch(e) {
        Toast.error('Could not load room.');
        window.location.href = 'student-dashboard.html';
        return;
      }
    }

    // ✅ NEW: CHECK ENROLLMENT BEFORE ALLOWING JOIN
    console.log('[Access Control] Verifying enrollment...');
    var isEnrolled = await EnrollmentManager.isEnrolled(uid, this.roomId);
    
    if (!isEnrolled) {
      console.warn('[Access Control] Student NOT enrolled in this class');
      Toast.error('You are not enrolled in this class. Contact your lecturer to enroll.');
      setTimeout(function() {
        window.location.href = 'student-dashboard.html';
      }, 2000);
      return;
    }
    
    console.log('[Access Control] ✅ Enrollment verified. Proceeding...');

    this._updateUI();
    await this._joinRoom();
    this._listenStudentCount();
    this._listenRoomStatus();
    this._bindUI();
    await this._recordAttendance();
  },

  _updateUI: function() {
    var r = this.roomData || {};
    var s = function(id, v) { var e = document.getElementById(id); if(e) e.textContent = v; };
    s('barCourseCode',         r.courseCode  || '');
    s('barCourseName',         r.courseTitle || '');
    s('lecturerName',          r.lecturerName || 'Lecturer');
    s('universityBreadcrumb',  [r.university, r.faculty, r.department].filter(Boolean).join(' · '));
    s('roomCodeDisplay',       r.code || '');
    document.title = (r.courseCode || '') + ' — Listening';

    // Store for Q&A and Notes pages
    sessionStorage.setItem('lc_active_room', JSON.stringify({
      id:          this.roomId,
      code:        r.code,
      courseCode:  r.courseCode,
      courseTitle: r.courseTitle,
      lecturerName: r.lecturerName || 'Lecturer',
    }));
  },

  _joinRoom: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) { Toast.error('Please sign in first.'); return; }
    try {
      await Listener.join(this.roomId, uid);
      Toast.success('Joined! Audio will start playing.');
    } catch(err) {
      Toast.error('Could not connect: ' + (err.message || 'Check your connection.'));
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
    var ref = rtdb.ref(RTPaths.room(this.roomId) + '/isLive');
    ref.on('value', function(snap) {
      var isLive  = snap.val();
      var circle  = document.getElementById('listeningCircle');
      var label   = document.getElementById('listeningLabel');
      if (isLive === false) {
        if (circle) circle.classList.add('paused');
        if (label)  label.textContent = 'ENDED';
        Toast.info('The lecturer has ended this broadcast.');
      } else {
        if (circle) circle.classList.remove('paused');
        if (label)  label.textContent = 'LISTENING';
      }
    });
    this._listeners.push({ ref: ref, event: 'value' });
  },

  _bindUI: function() {
    var self   = this;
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

    ['leaveRoomBtn','leaveRoomTopBtn'].forEach(function(id) {
      var btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', function() { self._leave(); });
    });

    var qaBtn = document.getElementById('goToQABtn');
    if (qaBtn) qaBtn.addEventListener('click', function(e) {
      e.preventDefault();
      window.location.href = 'live-qa.html?id=' + self.roomId;
    });

    var notesBtn = document.getElementById('goToNotesBtn');
    if (notesBtn) notesBtn.addEventListener('click', function(e) {
      e.preventDefault();
      window.location.href = 'live-notes.html?id=' + self.roomId;
    });
  },

  _leave: async function() {
    await Listener.leave();
    await this._recordLeave();
    this._cleanup();
    window.location.href = 'student-dashboard.html';
  },

  _recordAttendance: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;

    try {
      var attendSnap = await db
        .collection(Collections.ATTENDANCE)
        .where('studentId', '==', uid)
        .where('roomId', '==', this.roomId)
        .orderBy('joinedAt', 'desc')
        .limit(1)
        .get();

      if (!attendSnap.empty && attendSnap.docs[0].data().leftAt === null) {
        this._attendanceId = attendSnap.docs[0].id;
        return;
      }

      var docRef = await db.collection(Collections.ATTENDANCE).add({
        studentId: uid,
        roomId:    this.roomId,
        joinedAt:  serverTimestamp(),
        leftAt:    null,
      });

      this._attendanceId = docRef.id;
      console.log('Attendance recorded:', this._attendanceId);
    } catch(e) {
      console.warn('Attendance recording failed:', e);
    }
  },

  _recordLeave: async function() {
    if (!this._attendanceId) return;
    try {
      await db.collection(Collections.ATTENDANCE)
        .doc(this._attendanceId)
        .update({ leftAt: serverTimestamp() });
    } catch(e) {
      console.warn('Leave recording failed:', e);
    }
  },

  _cleanup: function() {
    this._listeners.forEach(function(item) {
      if (item.ref && item.event) {
        item.ref.off(item.event);
      }
    });
    this._listeners = [];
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

window.ListeningScreen = ListeningScreen;
