/* ============================================================
   LectureCast — listening.js
   Student listening room: join WebRTC, volume, leave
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
  _isConnected: false,

  init: async function() {
    if (typeof RoomsModule === 'undefined') {
      Toast.error('RoomsModule not loaded. Please refresh the page.');
      window.location.href = 'student-dashboard.html';
      return;
    }
    var params = new URLSearchParams(window.location.search);
    this.roomId = params.get('id') || params.get('code');
    if (!this.roomId) { window.location.href = 'student-dashboard.html'; return; }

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

    this._updateUI();
    this._listenStudentCount();
    this._listenRoomStatus();
    this._bindUI();
    await this._recordAttendance();

    // Mobile-friendly joining logic
    var startBtn = document.getElementById('startListeningBtn');
    if (startBtn) {
        // Always show the button first to ensure user gesture
        startBtn.classList.remove('hidden');
        startBtn.addEventListener('click', async () => {
            if (this._isConnected) return;
            
            setLoading(startBtn, true);
            try {
                // 1. Resume AudioContext (crucial for mobile)
                if (window.AudioContext || window.webkitAudioContext) {
                    const tempCtx = new (window.AudioContext || window.webkitAudioContext)();
                    if (tempCtx.state === 'suspended') await tempCtx.resume();
                }
                
                // 2. Join the WebRTC room
                await this._joinRoom();
                
                // 3. Update UI
                this._isConnected = true;
                startBtn.classList.add('hidden');
                Toast.success('Audio connection established!');
            } catch (err) {
                console.error('[ListeningScreen] Start failed:', err);
                Toast.error('Failed to start audio. Please try again.');
            } finally {
                setLoading(startBtn, false);
            }
        });
    } else {
        // Fallback if button is missing (shouldn't happen with new HTML)
        await this._joinRoom();
    }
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
    } catch(err) {
      console.error('Join error:', err);
      throw err;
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
      var ref = await db.collection(Collections.ATTENDANCE).add({
        studentId:   uid,
        studentName: _currentUser ? _currentUser.fullName : '',
        roomId:      this.roomId,
        courseCode:  this.roomData.courseCode  || '',
        courseTitle: this.roomData.courseTitle || '',
        university:  this.roomData.university  || '',
        faculty:     this.roomData.faculty     || '',
        department:  this.roomData.department  || '',
        lecturerId:  this.roomData.lecturerId  || '',
        joinedAt:    serverTimestamp(),
        leftAt:      null,
        durationSeconds: 0,
      });
      this._attendanceId = ref.id;
    } catch(e) { console.warn('Attendance record failed:', e); }
  },

  _recordLeave: async function() {
    if (!this._attendanceId) return;
    try {
      await db.collection(Collections.ATTENDANCE).doc(this._attendanceId).update({
        leftAt: serverTimestamp(),
      });
    } catch(e) { console.warn('Leave record failed:', e); }
  },

  _cleanup: function() {
    this._listeners.forEach(function(l) { l.ref.off(l.event); });
    this._listeners = [];
    sessionStorage.removeItem('lc_active_room');
  },
};

document.addEventListener('DOMContentLoaded', function() { ListeningScreen.init(); });
window.addEventListener('beforeunload', function() {
  Listener.leave();
  ListeningScreen._cleanup();
});
window.ListeningScreen = ListeningScreen;
