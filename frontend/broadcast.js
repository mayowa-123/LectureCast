/* ============================================================
   LectureCast — broadcast.js (WITH AUTO LOCATION)
   Lecturer live broadcast: WebRTC mic, Q&A, notes, stop
   + Auto-capture lecturer location for geofencing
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

var BroadcastScreen = {
  roomId:       null,
  roomData:     null,
  startTime:    null,
  peakStudents: 0,
  _listeners:   [],
  _lecturerLocation: null,
  _locationError: '',
  _uiReady: false,

  init: async function() {
    // Get room ID from URL
    var params = new URLSearchParams(window.location.search);
    this.roomId = params.get('id');
    if (!this.roomId) { window.location.href = 'lecturer-dashboard.html'; return; }

    await this._loadRoom();
    await this._goLive();
  },

  /**
   * Gate: the class cannot go live until the lecturer's location is captured and saved.
   * Without it, geofencing (and therefore reliable attendance) would be impossible.
   */
  _goLive: async function() {
    if (typeof Toast.info === 'function') Toast.info('Getting your location...');
    var ok = await this._captureAndSaveLecturerLocation();
    if (!ok) {
      this._showLocationBlocker();
      return;
    }
    this._hideLocationBlocker();

    await this._startBroadcast();
    if (window.ScreenAwake) ScreenAwake.enableIfPreferred();

    if (!this._uiReady) {
      this._uiReady = true;
      this._listenStudents();
      this._listenQuestions();
      this._bindUI();
      initTabs('broadcastTabs');
    }
  },

  _showLocationBlocker: function() {
    var self = this;
    var el = document.getElementById('locationBlocker');
    if (!el) {
      el = document.createElement('div');
      el.id = 'locationBlocker';
      el.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:9999;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:20px;';
      el.innerHTML =
        '<div style="background:#fff;color:#111;border-radius:16px;padding:24px;max-width:360px;width:100%;text-align:center;">' +
          '<div style="font-size:40px;">📍</div>' +
          '<h3 style="margin:8px 0;">Location needed to start class</h3>' +
          '<p style="font-size:14px;color:#444;margin:0 0 8px;">Students are checked against your location for attendance, so the class can\'t go live without it.</p>' +
          '<p id="locationBlockerMsg" style="font-size:13px;color:#b00020;margin:0 0 16px;"></p>' +
          '<p style="font-size:13px;color:#444;margin:0 0 16px;">Turn on your phone\'s location (GPS), allow location for this site, then try again.</p>' +
          '<button id="locationRetryBtn" style="width:100%;padding:12px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-size:16px;margin-bottom:8px;">Try again</button>' +
          '<button id="locationBackBtn" style="width:100%;padding:12px;border:0;border-radius:10px;background:#e5e7eb;color:#111;font-size:16px;">Back to dashboard</button>' +
        '</div>';
      document.body.appendChild(el);
      document.getElementById('locationBackBtn').onclick = function() {
        window.location.href = 'lecturer-dashboard.html';
      };
      document.getElementById('locationRetryBtn').onclick = function() {
        var btn = document.getElementById('locationRetryBtn');
        btn.disabled = true;
        btn.textContent = 'Getting location...';
        self._goLive();
      };
    }
    document.getElementById('locationBlockerMsg').textContent = this._locationError || '';
    var retry = document.getElementById('locationRetryBtn');
    retry.disabled = false;
    retry.textContent = 'Try again';
    el.style.display = 'flex';
  },

  _hideLocationBlocker: function() {
    var el = document.getElementById('locationBlocker');
    if (el) el.style.display = 'none';
  },

  _loadRoom: async function() {
    try {
      var snap = await db.collection(Collections.ROOMS).doc(this.roomId).get();
      if (!snap.exists) { window.location.href = 'lecturer-dashboard.html'; return; }
      this.roomData = snap.data();

      var codeEl = document.getElementById('barCourseCode');
      var nameEl = document.getElementById('barCourseName');
      if (codeEl) codeEl.textContent = this.roomData.courseCode  || '';
      if (nameEl) nameEl.textContent = this.roomData.courseTitle || '';
      document.title = (this.roomData.courseCode || '') + ' — Broadcasting';
    } catch(e) {
      console.error('Load room failed:', e);
      window.location.href = 'lecturer-dashboard.html';
    }
  },

  _startBroadcast: async function() {
    try {
      if (typeof RoomsModule === 'undefined') {
        throw new Error('RoomsModule not loaded. Please refresh the page.');
      }
      await Broadcaster.start(this.roomId);
      await RoomsModule.startBroadcast(this.roomId);
      this.startTime = Date.now();
      
      // Initialize AI Speech-to-Text with the same stream to avoid mic contention
      if (typeof speechToText !== 'undefined') {
        const stream = Broadcaster.getMicStream();
        console.log('[Broadcast] Sharing mic stream with STT module');
        speechToText.startListening(this.roomId, stream);
        if (typeof aiAssistant !== 'undefined') {
          aiAssistant.lectureId = this.roomId;
        }
      }

      Toast.success('Broadcasting started! Students can now join.');
    } catch(err) {
      Toast.error(err.message || 'Could not start broadcast. Check microphone permission.');
    }
  },

  /**
   * ✅ NEW: Capture lecturer's location and save to room
   */
  _captureAndSaveLecturerLocation: async function() {
    this._locationError = '';

    if (typeof LocationService === 'undefined') {
      this._locationError = 'Location services are not available on this device.';
      return false;
    }

    var location = null;

    // Always try a FRESH reading first: this is a NEW class, possibly in a
    // different room than wherever the lecturer was at login.
    try {
      console.log('[Location] Requesting fresh GPS location for this class...');
      location = await LocationService.getCurrentLocation();
      console.log('[Location] Got fresh location:', location.lat, location.lng);
    } catch (freshErr) {
      console.warn('[Location] Fresh location failed:', freshErr.message);

      // Backup only: a recent reading (under 15 min) from the dashboard warm-up
      var cached = LocationService.getRecentLocation(15 * 60 * 1000);
      if (cached) {
        console.warn('[Location] Falling back to recent saved location.');
        location = cached;
        Toast.warning('Using your recent location, could not get a fresh GPS fix.');
      } else {
        this._locationError = freshErr.message;
        return false;
      }
    }

    this._lecturerLocation = {
      lat: location.lat,
      lng: location.lng,
      accuracy: location.accuracy
    };

    try {
      await db.collection(Collections.ROOMS).doc(this.roomId).update({
        roomLat: location.lat,
        roomLng: location.lng,
        roomLocationCapturedAt: serverTimestamp(),
        roomLocationAccuracy: location.accuracy || 0
      });
      console.log('[Location] Saved to room. Geofencing active.');
      Toast.success('Location captured (accuracy about ' + Math.round(location.accuracy || 0) + 'm). Geofencing is active.');
      return true;
    } catch (saveErr) {
      console.error('[Location] Failed to save location to room:', saveErr.message);
      this._locationError = 'Got your location but could not save it: ' + saveErr.message;
      return false;
    }
  },

  _listenStudents: function() {
    var self = this;
    var ref  = rtdb.ref(RTPaths.roomStudents(this.roomId));
    ref.on('value', function(snap) {
      var count = snap.numChildren ? snap.numChildren() : 0;
      var countEl   = document.getElementById('studentCount');
      var confirmEl = document.getElementById('confirmStudentCount');
      if (countEl)   countEl.textContent   = count;
      if (confirmEl) confirmEl.textContent = count;
      if (count > self.peakStudents) self.peakStudents = count;
    });
    this._listeners.push({ ref: ref, event: 'value' });
  },

  _listenQuestions: function() {
    var self    = this;
    var ref     = rtdb.ref(RTPaths.roomQuestions(this.roomId));
    var isFirst = true;

    ref.on('value', function(snap) {
      if (isFirst) { isFirst = false; }

      var questions = [];
      snap.forEach(function(child) {
        questions.push(Object.assign({ id: child.key }, child.val()));
      });
      questions.sort(function(a, b) { return (b.timestamp || 0) - (a.timestamp || 0); });
      self._renderQuestions(questions);

      var unanswered = questions.filter(function(q) { return !q.answered; }).length;
      var badge = document.getElementById('qBadge');
      if (badge) {
        badge.textContent = unanswered;
        badge.classList.toggle('hidden', unanswered === 0);
      }
    });
    this._listeners.push({ ref: ref, event: 'value' });
  },

  _renderQuestions: function(questions) {
    var container = document.getElementById('questionsList');
    var empty     = document.getElementById('questionsEmpty');
    if (!container) return;

    if (!questions.length) {
      if (empty) empty.classList.remove('hidden');
      return;
    }
    if (empty) empty.classList.add('hidden');

    container.innerHTML = questions.map(function(q) {
      var initials = (q.studentName || 'ST').split(' ').map(function(w){return w[0]||'';}).slice(0,2).join('').toUpperCase();
      var colors   = ['#3b82f6','#8b5cf6','#f97316','#ef4444','#22c55e','#06b6d4','#f59e0b','#ec4899'];
      var color    = colors[Math.abs(q.studentName ? q.studentName.charCodeAt(0) : 0) % colors.length];
      var timeAgo  = q.timestamp ? Math.round((Date.now() - q.timestamp) / 60000) + 'm ago' : '';

      return '<div class="lecturer-q-card" id="q_' + q.id + '">' +
        '<div class="lecturer-q-header">' +
          '<div class="avatar" style="background:' + color + ';width:36px;height:36px;font-size:0.8125rem">' + initials + '</div>' +
          '<span class="lecturer-q-name">' + (q.studentName || 'Student') + '</span>' +
          '<span class="lecturer-q-time">' + timeAgo + '</span>' +
          (q.answered ? '<span class="badge badge-success">Answered</span>' : '') +
        '</div>' +
        '<p class="lecturer-q-text">' + (q.text || '') + '</p>' +
        '<div class="lecturer-q-actions">' +
          '<button class="btn btn-primary btn-sm" onclick="BroadcastScreen.answerQuestion(\'' + q.id + '\',\'' + (q.studentName||'').replace(/'/g,"\\'") + '\')">' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg> Answer</button>' +
          '<button class="btn btn-success btn-sm" onclick="BroadcastScreen.markAnswered(\'' + q.id + '\')" ' + (q.answered ? 'disabled' : '') + '>' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Mark Answered</button>' +
        '</div>' +
      '</div>';
    }).join('');
  },

  answerQuestion: function(qId, studentName) {
    var text = window.prompt('Your answer to ' + (studentName || 'student') + '\'s question:');
    if (!text || !text.trim()) return;
    rtdb.ref(RTPaths.roomQuestions(this.roomId) + '/' + qId).update({
      answered:       true,
      lecturerAnswer: text.trim(),
      answeredAt:     firebase.database.ServerValue.TIMESTAMP,
    });
    Toast.success('Answer sent to students.');
  },

  markAnswered: function(qId) {
    rtdb.ref(RTPaths.roomQuestions(this.roomId) + '/' + qId).update({ answered: true });
    Toast.success('Marked as answered.');
  },

  _bindUI: function() {
    var self = this;

    // Notes textarea auto-resize
    var textarea = document.getElementById('notesTextarea');
    if (textarea) {
      textarea.addEventListener('input', function() {
        textarea.style.height = 'auto';
        textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
      });
    }

    // Update notes
    var notesBtn = document.getElementById('updateNotesBtn');
    if (notesBtn) notesBtn.addEventListener('click', function() { self._updateNotes(); });

    // Stop broadcast buttons
    ['stopBroadcastTopBtn','stopBroadcastBtn'].forEach(function(id) {
      var btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', function() { Modal.open('confirmStopModal'); });
    });
    var cancelBtn = document.getElementById('cancelStopBtn');
    if (cancelBtn) cancelBtn.addEventListener('click', function() { Modal.close('confirmStopModal'); });

    var confirmBtn = document.getElementById('confirmStopBtn');
    if (confirmBtn) confirmBtn.addEventListener('click', function() { self._stopBroadcast(); });

    Modal.closeOnOverlay('confirmStopModal');

    var backBtn = document.getElementById('backBtn');
    if (backBtn) backBtn.addEventListener('click', function(e) {
      e.preventDefault();
      Modal.open('confirmStopModal');
    });
  },

  _updateNotes: async function() {
    var textarea = document.getElementById('notesTextarea');
    var text = textarea ? textarea.value.trim() : '';
    if (!text) { Toast.error('Notes cannot be empty.'); return; }

    var btn = document.getElementById('updateNotesBtn');
    var path = RTPaths.roomNotes(this.roomId);
    var payload = { content: text, updatedAt: Date.now() };
    setLoading(btn, true);
    try {
      if (window.LectureCastOfflineUI) {
        await window.LectureCastOfflineUI.cacheRtdbSnapshot('notes:' + this.roomId, payload, this.roomId, path);
      }
      if (navigator.onLine === false) {
        if (!window.LectureCastOfflineUI) throw new Error('Offline storage unavailable');
        await window.LectureCastOfflineUI.queueRtdbSet(path, payload, 'notes:' + this.roomId);
        Toast.success('Notes saved on this device. They will publish when online.');
      } else {
        try {
          await rtdb.ref(path).set(payload);
          Toast.success('Notes updated for all students.');
        } catch (networkError) {
          if (!window.LectureCastOfflineUI) throw networkError;
          await window.LectureCastOfflineUI.queueRtdbSet(path, payload, 'notes:' + this.roomId);
          Toast.success('Notes saved locally. They will publish when online.');
        }
      }
    } catch(e) {
      Toast.error('Could not save notes on this device.');
    } finally {
      setLoading(btn, false);
    }
  },

  _stopBroadcast: async function() {
    Modal.close('confirmStopModal');
    var duration = Math.round((Date.now() - (this.startTime || Date.now())) / 1000);
    try {
      // Stop AI Speech-to-Text
      if (typeof speechToText !== 'undefined') {
        speechToText.stopListening();
      }

      await Broadcaster.stop();
      await RoomsModule.stopBroadcast(this.roomId, {
        peakStudents:    this.peakStudents,
        durationSeconds: duration,
        avgAttendance:   0,
      });
      await this._saveAnalytics(duration);
      Toast.success('Broadcast ended.');
      setTimeout(function() { window.location.href = 'lecturer-dashboard.html'; }, 800);
    } catch(err) {
      Toast.error('Error ending broadcast: ' + (err.message || 'unknown'));
    }
  },

  _saveAnalytics: async function(durationSeconds) {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid || !this.roomData) return;
    try {
      await db.collection(Collections.ANALYTICS).add({
        lecturerId:      uid,
        roomId:          this.roomId,
        courseCode:      this.roomData.courseCode,
        courseTitle:     this.roomData.courseTitle,
        university:      this.roomData.university,
        faculty:         this.roomData.faculty,
        department:      this.roomData.department,
        peakStudents:    this.peakStudents,
        durationSeconds: durationSeconds,
        date:            serverTimestamp(),
      });
    } catch(e) { console.warn('Analytics save failed:', e); }
  },

  destroy: function() {
    this._listeners.forEach(function(l) { l.ref.off(l.event); });
    this._listeners = [];
  },
};

document.addEventListener('DOMContentLoaded', function() { BroadcastScreen.init(); });
window.addEventListener('beforeunload', function() { BroadcastScreen.destroy(); });
window.BroadcastScreen = BroadcastScreen;
