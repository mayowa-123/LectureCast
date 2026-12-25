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

function bcEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function bcAgo(ts) {
  if (!ts) return '';
  var m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1)  return 'just now';
  if (m < 60) return m + 'm ago';
  var h = Math.floor(m / 60);
  return h < 24 ? h + 'h ago' : Math.floor(h / 24) + 'd ago';
}

var BroadcastScreen = {
  roomId:       null,
  roomData:     null,
  startTime:    null,
  peakStudents: 0,
  _listeners:   [],
  _lecturerLocation: null,
  _locationError: '',
  _uiReady: false,
  _activationUnsub: null,
  _activationRequested: false,
  _startInProgress: false,

  init: async function() {
    // Opened inside the overlay while a class is already live? Never start a second broadcast.
    if (window.self !== window.top) {
      try {
        var p0 = new URLSearchParams(window.location.search);
        var rid = p0.get('id');
        if (rid && window.top.LectureCastBroadcastHost && window.top.LectureCastBroadcastHost.openRoom(rid)) return;
      } catch (e) {}
    }

    // Get room ID from URL
    var params = new URLSearchParams(window.location.search);
    this.roomId = params.get('id');
    if (!this.roomId) { window.location.href = 'lecturer-dashboard.html'; return; }

    if (navigator.onLine === false) {
      Toast.error('No internet connection. Connect before starting this class.', 3500);
      return;
    }

    var loaded = await this._loadRoom();
    if (!loaded) return;
    this._activationRequested = this.roomData && this.roomData.status === 'waiting_for_location';
    this._bindActivationListener();
    if (this.roomData && (this.roomData.status === 'live' || this.roomData.status === 'active')) {
      this._locationSaved = typeof this.roomData.roomLat === 'number' && typeof this.roomData.roomLng === 'number';
      this._lecturerLocation = this._locationSaved ? { lat: this.roomData.roomLat, lng: this.roomData.roomLng, accuracy: this.roomData.roomLocationAccuracy } : null;
      this._goLive();
    }
    else this._showPreLiveSetup();
  },

  _showPreLiveSetup: function() {
    var self = this;
    var modal = document.getElementById('preLiveSetupModal');
    var select = document.getElementById('preLiveRadius');
    var start = document.getElementById('startClassSetupBtn');
    if (!modal || !select || !start) { this._beginPhoneActivation(); return; }
    var options = LocationService.RADIUS_OPTIONS || [];
    select.innerHTML = options.map(function(o) { return '<option value="' + o.value + '">' + o.label + ' — ' + o.help + '</option>'; }).join('') + '<option value="custom">Custom</option>';
    select.value = String(this.roomData.geofenceRadiusKm || 1);
    if (!select.value || select.value === '1') select.value = '1';
    var customWrap = document.getElementById('customRadiusWrap');
    select.onchange = function() { if (customWrap) customWrap.style.display = select.value === 'custom' ? '' : 'none'; };
    start.onclick = async function() {
      var radius = select.value === 'custom' ? Number(document.getElementById('customRadiusKm').value) : Number(select.value);
      radius = LocationService.normalizeRadius(radius);
      if (!isFinite(radius) || radius < 0.1 || radius > 5) { Toast.error('Choose a location range between 100 metres and 5 kilometres.'); return; }
      start.disabled = true; start.textContent = 'Please wait…';
      var label = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'Use my location and start' : 'Show phone activation QR';
      try {
        var saving = RoomsModule.updateLiveControls(self.roomId, { geofenceRadiusKm: radius });
        self.roomData.geofenceRadiusKm = radius;
        Modal.close('preLiveSetupModal');
        var done = await Promise.all([saving, self._beginPhoneActivation()]);
        start.disabled = false; start.textContent = label;
        if (!done[1]) Modal.open('preLiveSetupModal');
      } catch (e) {
        Toast.error(userFriendlyError(e, 'We could not save the class settings. Please try again.'));
        start.disabled = false; start.textContent = label; Modal.open('preLiveSetupModal');
      }
    };
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) start.textContent = 'Use my location and start';
    Modal.open('preLiveSetupModal');
  },

  _beginPhoneActivation: async function() {
    try {
      if (navigator.onLine === false) throw new Error('Reconnect before preparing the phone activation QR.');
      // A phone has its own GPS, so it does not need to scan a QR code
      var onPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent), here = null;
      if (onPhone) {
        Toast.info('Getting your location…');
        here = await LocationService.getCurrentLocation();
        if (!(here.accuracy <= LocationService.MAX_ACCURACY_METERS)) throw new Error('GPS is not accurate enough. Turn on precise location and try near a window or outside.');
      }
      this._activationRequested = true;
      var activation = await RoomsModule.beginPhoneActivation(this.roomId);
      if (!activation || !activation.ticket || !activation.roomCode) throw new Error('The phone activation QR could not be prepared.');
      if (onPhone) await RoomsModule.activatePhoneLocation(this.roomId, { code: activation.roomCode, ticket: activation.ticket, lat: here.lat, lng: here.lng, accuracy: here.accuracy });
      else this._showPhoneActivation(activation);
      return true;
    } catch (error) {
      this._activationRequested = false;
      Toast.error(userFriendlyError(error, 'Could not prepare phone activation. Please try again.'));
      return false;
    }
  },

  _showPhoneActivation: function(activation) {
    var self = this;
    var modal = document.getElementById('phoneActivationModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'phoneActivationModal';
      modal.className = 'modal-overlay';
      modal.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(4,25,31,.82);';
      modal.innerHTML = '<section style="width:min(100%,420px);padding:24px;border-radius:18px;background:#fff;text-align:center;box-shadow:0 22px 70px rgba(0,0,0,.25)">' +
        '<h2 style="margin:0 0 8px">Use your phone for class location</h2>' +
        '<p style="margin:0 0 16px;color:#52656a">Scan this QR with your phone camera, sign in as the lecturer if asked, then confirm the GPS location.</p>' +
        '<div id="phoneActivationQr" style="display:inline-flex;justify-content:center;align-items:center;min-height:248px;min-width:248px;padding:12px;background:#fff;border:1px solid #d7e4e7;border-radius:12px"></div>' +
        '<div id="phoneActivationCode" style="margin:12px 0;font-size:1.15rem;letter-spacing:.18em;font-weight:800;color:#0b7186"></div>' +
        '<p id="phoneActivationStatus" role="status" aria-live="polite" style="margin:0 0 16px;color:#52656a">Waiting for your phone · QR expires in 8 minutes</p>' +
        '<button type="button" id="closePhoneActivationBtn" class="btn btn-full" style="background:#e3f2f5;color:#0b5666;border:2px solid #0b7186">Close — keep waiting</button></section>';
      document.body.appendChild(modal);
      document.getElementById('closePhoneActivationBtn').onclick = function() { modal.style.display = 'none'; };
    }
    modal.style.display = 'flex';
    document.getElementById('phoneActivationCode').textContent = activation.roomCode;
    document.getElementById('phoneActivationStatus').textContent = 'Waiting for your phone · QR expires in 8 minutes';
    var qrHost = document.getElementById('phoneActivationQr');
    qrHost.innerHTML = '';
    var qrUrl = window.location.origin + '/start/' + encodeURIComponent(activation.roomCode) + '#ticket=' + encodeURIComponent(activation.ticket);
    if (window.QRCode) {
      new QRCode(qrHost, { text: qrUrl, width: 224, height: 224, colorDark: '#0b2630', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
    } else {
      var link = document.createElement('a');
      link.href = qrUrl; link.textContent = 'Open the phone activation link'; link.target = '_blank'; link.rel = 'noopener';
      qrHost.appendChild(link);
    }
  },

  _bindActivationListener: function() {
    var self = this;
    if (this._activationUnsub) this._activationUnsub();
    this._activationUnsub = db.collection(Collections.ROOMS).doc(this.roomId).onSnapshot(function(snapshot) {
      if (!snapshot.exists) return;
      var data = snapshot.data() || {};
      self.roomData = Object.assign({}, self.roomData, data);
      if (data.status === 'active' && self._activationRequested) {
        self._activationRequested = false;
        self._locationSaved = typeof data.roomLat === 'number' && typeof data.roomLng === 'number';
        self._lecturerLocation = self._locationSaved ? { lat: data.roomLat, lng: data.roomLng, accuracy: data.roomLocationAccuracy } : null;
        var activationModal = document.getElementById('phoneActivationModal');
        var activationStatus = document.getElementById('phoneActivationStatus');
        if (activationStatus) activationStatus.textContent = 'Phone location confirmed. Starting the live class on this laptop…';
        if (activationModal) setTimeout(function() { activationModal.style.display = 'none'; }, 900);
        self._goLive();
      }
      self._renderClassControls();
    }, function(error) {
      console.warn('[Broadcast] Phone activation listener failed:', error);
    });
  },

  /** Start only after the phone has completed the authenticated location handshake. */
  _goLive: async function() {
    if (this._startInProgress) return;
    if (navigator.onLine === false) {
      Toast.error('No internet connection. Reconnect before starting the class.', 3500);
      return;
    }
    if (!this._locationSaved || !this._lecturerLocation) {
      this._locationError = 'Use the phone QR on this laptop and confirm GPS from the lecturer phone.';
      this._showLocationBlocker();
      return;
    }
    this._startInProgress = true;
    try {
      this._hideLocationBlocker();
      var started = await this._startBroadcast();
      if (!started) { this._showStartFailure(); return; }
      this._hideStartFailure();
      this._showEngineNote();
      if (window.LectureCastBroadcastHost) LectureCastBroadcastHost.start(this.roomData || {}, this.roomId);
      if (window.ScreenAwake) ScreenAwake.enableIfPreferred();

      if (!this._uiReady) {
        this._uiReady = true;
        this._listenStudents();
        this._listenQuestions();
        this._bindUI();
        this._bindClassControls();
        initTabs('broadcastTabs');
        this._startRoster();
      }
    } finally {
      this._startInProgress = false;
    }
  },

  /** Starting can fail after the page already says ON AIR. Say so clearly, and let the lecturer retry. */
  _showStartFailure: function() {
    var self = this;
    if (navigator.onLine === false || /failed to fetch|network|offline|internet/i.test(this._startError || '')) {
      Toast.error('No internet connection. Reconnect before starting the class.', 3500);
      return;
    }
    var el = document.getElementById('startFailure');
    if (!el) {
      el = document.createElement('div');
      el.id = 'startFailure';
      el.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:9999;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:20px;';
      el.innerHTML =
        '<div style="background:#fff;color:#111;border-radius:16px;padding:24px;max-width:360px;width:100%;text-align:center;">' +
          '<div style="font-size:40px;">⚠️</div>' +
          '<h3 style="margin:8px 0;">The class did not go live</h3>' +
          '<p style="font-size:14px;color:#444;margin:0 0 8px;">Students cannot join yet.</p>' +
          '<p id="startFailureMsg" style="font-size:13px;color:#b00020;margin:0 0 16px;word-break:break-word;"></p>' +
          '<button id="startRetryBtn" style="width:100%;padding:12px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-size:16px;margin-bottom:8px;">Try again</button>' +
          '<button id="startBackBtn" style="width:100%;padding:12px;border:0;border-radius:10px;background:#e5e7eb;color:#111;font-size:16px;">Back to rooms</button>' +
        '</div>';
      document.body.appendChild(el);
      document.getElementById('startBackBtn').onclick = function() { window.location.href = 'lecturer-rooms.html'; };
      document.getElementById('startRetryBtn').onclick = function() {
        var btn = document.getElementById('startRetryBtn');
        btn.disabled = true;
        btn.textContent = 'Starting...';
        self._goLive();
      };
    }
    document.getElementById('startFailureMsg').textContent = this._startError || '';
    var retry = document.getElementById('startRetryBtn');
    retry.disabled = false;
    retry.textContent = 'Try again';
    el.style.display = 'flex';
  },

  _hideStartFailure: function() {
    var el = document.getElementById('startFailure');
    if (el) el.style.display = 'none';
  },

  /** Which audio engine is running, so the lecturer (and we) can see it at a glance. */
  _showEngineNote: function() {
    var bar = document.getElementById('onAirBar');
    if (!bar) return;
    var note = document.getElementById('engineNote');
    if (!note) {
      note = document.createElement('div');
      note.id = 'engineNote';
      note.style.cssText = 'padding:6px 16px; font-size:0.75rem;';
      bar.insertAdjacentElement('afterend', note);
    }
    if (Broadcaster.engine === 'livekit') {
      note.style.color = '#16a34a';
      note.textContent = 'Audio: media server';
    } else {
      note.style.color = '#d97706';
      note.textContent = 'Audio: direct mode (small classes only)' + (Broadcaster.fallbackReason ? ' · ' + Broadcaster.fallbackReason : '');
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
          '<p style="font-size:13px;color:#444;margin:0 0 16px;">Scan the activation QR with your phone, allow precise location, and confirm the class location there.</p>' +
          '<button id="locationRetryBtn" style="width:100%;padding:12px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-size:16px;margin-bottom:8px;">Show phone QR again</button>' +
          '<button id="locationBackBtn" style="width:100%;padding:12px;border:0;border-radius:10px;background:#e5e7eb;color:#111;font-size:16px;">Back to dashboard</button>' +
        '</div>';
      document.body.appendChild(el);
      document.getElementById('locationBackBtn').onclick = function() {
        window.location.href = 'lecturer-dashboard.html';
      };
      document.getElementById('locationRetryBtn').onclick = function() {
        var btn = document.getElementById('locationRetryBtn');
        btn.disabled = true;
        btn.textContent = 'Preparing QR...';
        self._beginPhoneActivation().finally(function() { btn.disabled = false; btn.textContent = 'Show phone QR again'; });
      };
    }
    document.getElementById('locationBlockerMsg').textContent = this._locationError || '';
    var retry = document.getElementById('locationRetryBtn');
    retry.disabled = false;
    retry.textContent = 'Show phone QR again';
    el.style.display = 'flex';
  },

  _hideLocationBlocker: function() {
    var el = document.getElementById('locationBlocker');
    if (el) el.style.display = 'none';
  },

  _loadRoom: async function() {
    try {
      var snap = await db.collection(Collections.ROOMS).doc(this.roomId).get();
      if (!snap.exists) {
        Toast.error('This class could not be found. Please return to My Rooms.');
        return false;
      }
      this.roomData = snap.data();

      // An ended class is final. It cannot be opened for broadcasting again.
      if (this.roomData.status === 'ended') {
        if (window.Toast && Toast.error) Toast.error('This class has ended. Create the next class from My Rooms.');
        setTimeout(function() { window.location.href = 'lecturer-rooms.html'; }, 1200);
        return false;
      }

      var codeEl = document.getElementById('barCourseCode');
      var nameEl = document.getElementById('barCourseName');
      if (codeEl) codeEl.textContent = this.roomData.courseCode  || '';
      if (nameEl) nameEl.textContent = this.roomData.courseTitle || '';
      document.title = (this.roomData.courseCode || '') + ' — Broadcasting';
      return true;
    } catch(e) {
      console.error('Load room failed:', e);
      Toast.error(userFriendlyError(e, 'This class is not available right now. Please try again when you are connected.'), 3500);
      return false;
    }
  },

  _renderClassControls: function() {
    var r = this.roomData || {};
    var panel = document.getElementById('classControls');
    if (panel) panel.style.display = r.status === 'live' ? '' : 'none';
    var join = document.getElementById('toggleJoiningBtn');
    var att = document.getElementById('toggleAttendanceBtn');
    var chat = document.getElementById('toggleChatBtn');
    if (join) { join.textContent = r.joiningOpen === false ? 'Allow new students' : 'Stop accepting students'; join.className = 'btn ' + (r.joiningOpen === false ? 'btn-primary' : 'btn-secondary'); }
    if (att) { att.textContent = r.attendanceOpen === false ? 'Open attendance' : 'Close attendance'; att.className = 'btn ' + (r.attendanceOpen === false ? 'btn-primary' : 'btn-secondary'); }
    if (chat) { chat.textContent = r.chatOpen === false ? 'Resume class chat' : 'Pause class chat'; chat.className = 'btn ' + (r.chatOpen === false ? 'btn-primary' : 'btn-secondary'); }
    var loc = document.getElementById('classLocationSummary');
    if (loc && window.LocationService) loc.textContent = 'Location range: ' + LocationService.radiusLabel(r.geofenceRadiusKm || 1) + (typeof r.roomLocationAccuracy === 'number' ? ' · Location captured' : '');
  },

  _bindClassControls: function() {
    var self = this;
    this._renderClassControls();
    this._controlUnsub = db.collection(Collections.ROOMS).doc(this.roomId).onSnapshot(function(snap) {
      if (snap.exists) { self.roomData = Object.assign({}, self.roomData, snap.data()); self._renderClassControls(); }
    });
    var join = document.getElementById('toggleJoiningBtn');
    var att = document.getElementById('toggleAttendanceBtn');
    var chat = document.getElementById('toggleChatBtn');
    if (join) join.onclick = function() { self._saveClassControl({ joiningOpen: self.roomData.joiningOpen === false }); };
    if (att) att.onclick = function() { self._saveClassControl({ attendanceOpen: self.roomData.attendanceOpen === false }); };
    if (chat) chat.onclick = function() { self._saveClassControl({ chatOpen: self.roomData.chatOpen === false }); };
  },

  _saveClassControl: async function(changes) {
    try {
      await RoomsModule.updateLiveControls(this.roomId, changes);
      if (changes.hasOwnProperty('joiningOpen')) Toast.success(changes.joiningOpen ? 'New students can join this class.' : 'New student access is closed. Students already connected remain in class.');
      if (changes.hasOwnProperty('attendanceOpen')) Toast.success(changes.attendanceOpen ? 'Attendance is open.' : 'Attendance is closed. Students can continue listening.');
      if (changes.hasOwnProperty('chatOpen')) Toast.success(changes.chatOpen ? 'Class chat is open. Students can post again.' : 'Class chat is paused. Students can still read messages.');
    } catch (e) { Toast.error(userFriendlyError(e, 'We could not update this class control.')); }
  },

  _startBroadcast: async function() {
    try {
      if (typeof RoomsModule === 'undefined') {
        throw new Error('RoomsModule not loaded. Please refresh the page.');
      }
      await Broadcaster.start(this.roomId);
      await RoomsModule.startBroadcast(this.roomId);
      this.startTime = Date.now();
      this._startGuard();
      
      // AI transcription. Preferred: Whisper on the same mic stream LiveKit uses
      // (works in any browser, no second microphone). Fallback: browser speech recognition.
      if (typeof aiAssistant !== 'undefined') {
        aiAssistant.lectureId = this.roomId;
      }
      if (typeof speechToText !== 'undefined') {
        speechToText.transcript = '';
      }
      if (window.whisperTranscriber && window.whisperTranscriber.supported()) {
        console.log('[Broadcast] Using Whisper transcription');
        window.whisperTranscriber.start(this.roomId, function() { return Broadcaster.getMicStream(); });
      } else if (typeof speechToText !== 'undefined') {
        const stream = Broadcaster.getMicStream();
        console.log('[Broadcast] Sharing mic stream with browser STT');
        speechToText.startListening(this.roomId, stream);
      }

      Toast.success('Broadcasting started! Students can now join.');
      return true;
    } catch(err) {
      console.error('[Broadcast] start failed:', err);
      this._startError = (err && err.message) || 'Could not start the broadcast. Check microphone permission.';
      try { await Broadcaster.stop(); } catch (e) {}   // leave nothing half-started
      return false;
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
      this._locationSaved = true;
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
      self._rawStudents = snap.val() || {};
      self._updateCounts();
    });
    this._listeners.push({ ref: ref, event: 'value' });
  },

  _rawStudents: {},                 // uid -> presence value, exactly as stored
  _GHOST_MS: 3 * 60 * 1000,         // see _isGhost

  /**
   * A presence entry that has NO live connection and is older than a few minutes is a leftover
   * (for example from an old join), not a student in class. Brand-new entries are kept because a
   * student's presence is written a moment before their audio finishes connecting.
   */
  _isGhost: function(uid, presence) {
    if (this._peerReport[uid]) return false;                       // really connected
    var t = presence && typeof presence.joinedAt === 'number' ? presence.joinedAt : 0;
    return !!t && (Date.now() - t) > this._GHOST_MS;
  },

  /** The "N students" numbers shown to the lecturer (and the peak saved to analytics). */
  _updateCounts: function() {
    var self = this;
    var raw = this._rawStudents || {};
    var count = Object.keys(raw).filter(function(uid) { return !self._isGhost(uid, raw[uid]); }).length;
    var countEl   = document.getElementById('studentCount');
    var confirmEl = document.getElementById('confirmStudentCount');
    if (countEl)   countEl.textContent   = count;
    if (confirmEl) confirmEl.textContent = count;
    this._studentCount = count;
    if (count > this.peakStudents) this.peakStudents = count;
  },

  /* ============================================================
     LIVE ROSTER: who is in class, their matric number and connection
     ============================================================ */

  _liveUids:   {},      // uid -> RTDB presence value (students currently connected)
  _attendance: [],      // attendance records for this room
  _peerReport: {},      // uid -> { state, rttMs, lossPct, jitterMs }
  _userCache:  {},      // uid -> users doc data
  _rosterStarted: false,

  _startRoster: function() {
    if (this._rosterStarted) return;
    this._rosterStarted = true;
    var self = this;

    // Who is connected right now (removed automatically when a student disconnects)
    var ref = rtdb.ref(RTPaths.roomStudents(this.roomId));
    ref.on('value', function(snap) {
      var live = {};
      snap.forEach(function(c) { live[c.key] = c.val() || {}; });
      self._liveUids = live;
      self._renderRoster();
    });
    this._listeners.push({ ref: ref, event: 'value' });

    // Names, matric numbers and who has left (single equality filter, no index needed)
    var rosterUid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    this._unsubRoster = db.collection(Collections.ATTENDANCE)
      .where('roomId', '==', this.roomId)
      .where('lecturerId', '==', rosterUid)
      .onSnapshot(function(snap) {
        self._attendance = snap.docs.map(function(d) { return Object.assign({ id: d.id }, d.data()); });
        self._renderRoster();
      }, function(err) { console.warn('[Roster] attendance listener failed:', err); });

    // Connection quality, measured from this device
    this._statsTimer = setInterval(async function() {
      try { self._peerReport = await Broadcaster.getConnectionReport(); } catch(e) {}
      self._renderRoster();
    }, 4000);

    var search = document.getElementById('studentSearch');
    if (search) search.addEventListener('input', function() { self._renderRoster(); });

    var link = document.getElementById('fullAttendanceLink');
    if (link) link.href = 'lecturer-attendance.html?room=' + encodeURIComponent(this.roomId);

    // Tapping the "N Students Connected" bar opens the Students tab
    var bar = document.getElementById('onAirStudents');
    var openTab = function() {
      var tab = document.getElementById('tabStudents');
      if (tab) tab.click();
      window.scrollTo(0, 0);
    };
    if (bar) {
      bar.addEventListener('click', openTab);
      bar.addEventListener('keydown', function(e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTab(); } });
    }
  },

  _stopRoster: function() {
    if (this._statsTimer) { clearInterval(this._statsTimer); this._statsTimer = null; }
    if (this._unsubRoster) { this._unsubRoster(); this._unsubRoster = null; }
    this._rosterStarted = false;
  },

  _toDate: function(ts) {
    if (!ts) return null;
    if (ts.toDate) return ts.toDate();
    if (typeof ts === 'number') return new Date(ts);
    return null;
  },

  _timeStr: function(d) {
    return d ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
  },

  /** How well is this student connected? rank: lower = needs attention first */
  _quality: function(peer) {
    if (!peer) return { key: 'connecting', label: 'Connecting…', rank: 1 };
    if (peer.quality) {   // reported by the media server
      if (peer.quality === 'excellent') return { key: 'good', label: 'Excellent', rank: 3.5 };
      if (peer.quality === 'good')      return { key: 'good', label: 'Good', rank: 3 };
      if (peer.quality === 'poor')      return { key: 'bad', label: 'Poor', rank: 0.5 };
      if (peer.quality === 'lost')      return { key: 'bad', label: 'Disconnected', rank: 0 };
      // The media server has not measured this student yet (listen-only students often stay at
      // "unknown"), but they ARE in the room, so they are connected.
      if (peer.quality === 'unknown' && peer.state === 'connected') return { key: 'good', label: 'Connected', rank: 2.5 };
      return { key: 'connecting', label: 'Connecting…', rank: 1 };
    }
    var st = peer.state;
    if (st === 'failed' || st === 'disconnected' || st === 'closed') return { key: 'bad', label: 'Disconnected', rank: 0 };
    if (st !== 'connected') return { key: 'connecting', label: 'Connecting…', rank: 1 };
    var rtt = peer.rttMs, loss = peer.lossPct;
    if ((rtt !== null && rtt > 800) || (loss !== null && loss > 15)) return { key: 'bad', label: 'Poor', rank: 0.5 };
    if ((rtt !== null && rtt > 300) || (loss !== null && loss > 5))  return { key: 'fair', label: 'Fair', rank: 2 };
    return { key: 'good', label: 'Good', rank: 3 };
  },

  /** Look up profiles for students we have no attendance record for yet. */
  _ensureUsers: function(uids) {
    var self = this;
    var missing = uids.filter(function(u) { return !self._userCache[u]; });
    if (!missing.length) return;
    missing.forEach(function(u) { self._userCache[u] = {}; });   // mark as requested
    Promise.all(missing.map(function(u) {
      return db.collection(Collections.USERS).doc(u).get().then(function(s) {
        self._userCache[u] = s.exists ? s.data() : {};
      }).catch(function() {});
    })).then(function() {
      self._renderRoster();
      self._renderQuestions(self._lastQuestions || []);
    });
  },

  _renderRoster: function() {
    var self = this;
    this._updateCounts();
    var list = document.getElementById('studentsList');
    if (!list) return;

    // This session's attendance records only
    var since = (this.startTime || 0) - 2 * 60 * 1000;
    var latest = {};   // uid -> newest record this session
    this._attendance.forEach(function(r) {
      var j = self._toDate(r.joinedAt);
      if (!j || j.getTime() < since) return;
      var prev = latest[r.studentId];
      if (!prev || j > self._toDate(prev.joinedAt)) latest[r.studentId] = r;
    });

    var liveIds = Object.keys(this._liveUids).filter(function(u) { return !self._isGhost(u, self._liveUids[u]); });
    this._ensureUsers(liveIds.filter(function(u) { return !latest[u]; }));

    var q = ((document.getElementById('studentSearch') || {}).value || '').trim().toLowerCase();
    var matches = function(row) {
      return !q || row.name.toLowerCase().indexOf(q) !== -1 || row.matric.toLowerCase().indexOf(q) !== -1;
    };

    var rows = liveIds.map(function(uid) {
      var rec = latest[uid] || {};
      var user = self._userCache[uid] || {};
      return {
        uid: uid,
        name: rec.studentName || user.fullName || 'Student',
        matric: rec.matricNumber || user.studentId || '',
        joined: self._toDate(rec.joinedAt) || self._toDate((self._liveUids[uid] || {}).joinedAt),
        peer: self._peerReport[uid],
        q: self._quality(self._peerReport[uid])
      };
    });

    // Counts for the summary line (before search filtering)
    var counts = { good: 0, fair: 0, bad: 0, connecting: 0 };
    rows.forEach(function(r) { counts[r.q.key]++; });
    var summary = document.getElementById('rosterSummary');
    if (summary) {
      summary.innerHTML = rows.length
        ? '<strong>' + rows.length + '</strong> in class · <span style="color:#16a34a">' + counts.good + ' good</span> · <span style="color:#d97706">' + counts.fair + ' fair</span> · <span style="color:#dc2626">' + counts.bad + ' poor</span>' + (counts.connecting ? ' · ' + counts.connecting + ' connecting' : '')
        : '';
    }

    rows = rows.filter(matches).sort(function(a, b) { return (a.q.rank - b.q.rank) || a.name.localeCompare(b.name); });

    var colors = { good: '#16a34a', fair: '#d97706', bad: '#dc2626', connecting: '#6b7280' };

    if (!rows.length) {
      list.innerHTML = '<div class="empty-state"><p>' + (liveIds.length ? 'No student matches your search.' : 'No students connected yet.') + '</p></div>';
    } else {
      list.innerHTML = rows.map(function(r) {
        var p = r.peer || {};
        var detail = [];
        if (p.rttMs !== null && p.rttMs !== undefined) detail.push(p.rttMs + ' ms');
        if (p.lossPct !== null && p.lossPct !== undefined) detail.push(p.lossPct + '% loss');
        var c = colors[r.q.key];
        return '<div class="attendance-item" style="align-items:center">' +
          '<div class="attendance-item-body">' +
            '<div class="attendance-item-code">' + bcEsc(r.name) + '</div>' +
            '<div class="attendance-item-name">' + (r.matric ? 'Matric: ' + bcEsc(r.matric) : '<span class="text-muted">No matric number</span>') + '</div>' +
            (r.joined ? '<div class="text-muted" style="font-size:0.75rem">Joined ' + bcEsc(self._timeStr(r.joined)) + '</div>' : '') +
          '</div>' +
          '<div style="text-align:right; white-space:nowrap">' +
            '<div style="font-weight:600; font-size:0.8125rem; color:' + c + '"><span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:' + c + '; margin-right:6px"></span>' + bcEsc(r.q.label) + '</div>' +
            (detail.length ? '<div class="text-muted" style="font-size:0.75rem">' + bcEsc(detail.join(' · ')) + '</div>' : '') +
          '</div>' +
        '</div>';
      }).join('');
    }

    // Students who were in this class session but are no longer connected
    var leftRows = Object.keys(latest).filter(function(uid) { return !self._liveUids[uid]; }).map(function(uid) {
      var rec = latest[uid];
      var user = self._userCache[uid] || {};
      return { name: rec.studentName || user.fullName || 'Student', matric: rec.matricNumber || user.studentId || '', left: self._toDate(rec.leftAt) };
    }).filter(matches).sort(function(a, b) { return a.name.localeCompare(b.name); });

    var wrap = document.getElementById('leftStudentsWrap');
    if (wrap) {
      wrap.innerHTML = leftRows.length
        ? '<details><summary class="body-sm font-semibold" style="cursor:pointer">Left the class (' + leftRows.length + ')</summary>' +
          '<div class="flex flex-col gap-8" style="margin-top:8px">' + leftRows.map(function(r) {
            return '<div class="attendance-item"><div class="attendance-item-body">' +
              '<div class="attendance-item-code">' + bcEsc(r.name) + '</div>' +
              '<div class="attendance-item-name">' + (r.matric ? 'Matric: ' + bcEsc(r.matric) : 'No matric number') + '</div>' +
              '<div class="text-muted" style="font-size:0.75rem">' + (r.left ? 'Left ' + bcEsc(self._timeStr(r.left)) : 'Disconnected') + '</div>' +
            '</div></div>';
          }).join('') + '</div></details>'
        : '';
    }
  },

  _listenQuestions: function() {
    var self    = this;
    var ref     = rtdb.ref(RTPaths.roomQuestions(this.roomId));
    var isFirst = true;

    ref.on('value', function(snap) {
      if (isFirst) { isFirst = false; }

      var questions = [];
      self._questionsById = {};
      snap.forEach(function(child) {
        var item = Object.assign({ id: child.key }, child.val());
        questions.push(item);
        self._questionsById[child.key] = item;
      });
      questions.sort(function(a, b) { return (b.timestamp || 0) - (a.timestamp || 0); });
      self._lastQuestions = questions;
      self._ensureUsers(questions.map(function(q) { return q.studentId; }).filter(function(uid) { return uid && !self._userCache[uid]; }));
      self._renderQuestions(questions);

      var badge = document.getElementById('qBadge');
      if (badge) {
        badge.textContent = questions.length;
        badge.classList.toggle('hidden', questions.length === 0);
      }
    });
    this._listeners.push({ ref: ref, event: 'value' });
  },

  _renderQuestions: function(questions) {
    var container = document.getElementById('questionsList');
    var empty     = document.getElementById('questionsEmpty');
    var self      = this;
    if (!container) return;

    if (!questions.length) {
      container.innerHTML = '';
      if (empty) empty.classList.remove('hidden');
      return;
    }
    if (empty) empty.classList.add('hidden');

    container.innerHTML = questions.map(function(q) {
      var initials = (q.studentName || 'ST').split(' ').map(function(w){return w[0]||'';}).slice(0,2).join('').toUpperCase();
      var colors   = ['#3b82f6','#8b5cf6','#f97316','#ef4444','#22c55e','#06b6d4','#f59e0b','#ec4899'];
      var color    = colors[Math.abs(q.studentName ? q.studentName.charCodeAt(0) : 0) % colors.length];
      var id       = bcEsc(q.id);
      var profile  = (self._userCache || {})[q.studentId] || {};
      var matricNo = q.matricNumber || profile.studentId || '';
      var matric   = matricNo ? '<div class="text-muted" style="font-size:.75rem; margin:-4px 0 8px">Matric: ' + bcEsc(matricNo) + '</div>' : '';

      return '<div class="lecturer-q-card" id="q_' + id + '">' +
        '<div class="lecturer-q-header">' +
          '<div class="avatar" style="background:' + color + ';width:36px;height:36px;font-size:0.8125rem">' + bcEsc(initials) + '</div>' +
          '<span class="lecturer-q-name">' + bcEsc(q.studentName || 'Student') + '</span>' +
          '<span class="lecturer-q-time">' + bcEsc(bcAgo(q.timestamp)) + '</span>' +
          (q.answered ? '<span class="badge badge-success">Answered</span>' : '') +
        '</div>' +
        matric +
        '<p class="lecturer-q-text">' + bcEsc(q.text || '') + '</p>' +
        ((q.likes || 0) > 0 ? '<div class="text-muted" style="font-size:0.75rem; margin-bottom:8px">👍 ' + (q.likes || 0) + ' student' + (q.likes === 1 ? '' : 's') + ' want this answered</div>' : '') +
        (q.lecturerAnswer ? '<div style="background:var(--surface); border-radius:var(--radius); padding:10px; margin-bottom:8px; font-size:0.8125rem"><strong>Your answer:</strong> ' + bcEsc(q.lecturerAnswer) + '</div>' : '') +
        '<div class="lecturer-q-actions">' +
          '<button class="btn btn-primary btn-sm" data-qaction="answer" data-qid="' + id + '">' + (q.lecturerAnswer ? 'Edit Answer' : 'Answer') + '</button>' +
          '<button class="btn btn-success btn-sm" data-qaction="done" data-qid="' + id + '" ' + (q.answered ? 'disabled' : '') + '>Mark Answered</button>' +
          '<button class="btn btn-outline-danger btn-sm" data-qaction="delete" data-qid="' + id + '">Delete</button>' +
        '</div>' +
      '</div>';
    }).join('');
  },

  answerQuestion: function(qId) {
    var self = this;
    var q = (this._questionsById || {})[qId] || {};

    var old = document.getElementById('answerOverlay');
    if (old) old.remove();

    var overlay = document.createElement('div');
    overlay.id = 'answerOverlay';
    overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:9999;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;';
    overlay.innerHTML =
      '<div style="background:#fff;color:#111;border-radius:16px 16px 0 0;padding:20px;width:100%;max-width:480px;box-sizing:border-box;">' +
        '<div style="font-size:13px;color:#666;margin-bottom:4px;">' + bcEsc(q.studentName || 'Student') + ' asked:</div>' +
        '<div style="font-size:15px;font-weight:600;margin-bottom:12px;">' + bcEsc(q.text || '') + '</div>' +
        '<textarea id="answerText" maxlength="500" rows="4" placeholder="Type your answer…" style="width:100%;box-sizing:border-box;padding:12px;border:1px solid #ccc;border-radius:10px;font-size:16px;"></textarea>' +
        '<div style="display:flex;gap:8px;margin-top:12px;">' +
          '<button id="answerCancel" style="flex:1;padding:12px;border:0;border-radius:10px;background:#e5e7eb;color:#111;font-size:16px;">Cancel</button>' +
          '<button id="answerSend" style="flex:1;padding:12px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-size:16px;">Send answer</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    var box = document.getElementById('answerText');
    box.value = q.lecturerAnswer || '';
    box.focus();

    document.getElementById('answerCancel').onclick = function() { overlay.remove(); };
    document.getElementById('answerSend').onclick = async function() {
      var text = box.value.trim();
      if (!text) { Toast.error('Type your answer first.'); return; }
      this.disabled = true;
      try {
        await rtdb.ref(RTPaths.roomQuestions(self.roomId) + '/' + qId).update({
          answered:       true,
          lecturerAnswer: text,
          answeredAt:     firebase.database.ServerValue.TIMESTAMP,
        });
        overlay.remove();
        Toast.success('Answer sent to students.');
      } catch(e) {
        this.disabled = false;
        Toast.error('Could not send the answer. Check your connection.');
      }
    };
  },

  markAnswered: function(qId) {
    rtdb.ref(RTPaths.roomQuestions(this.roomId) + '/' + qId).update({ answered: true });
    Toast.success('Marked as answered.');
  },

  deleteQuestion: async function(qId) {
    if (!confirm('Remove this message from the class chat?')) return;
    try {
      await RoomsModule.callApi('/' + encodeURIComponent(this.roomId) + '/questions/' + encodeURIComponent(qId), 'DELETE');
      Toast.success('Message removed from class chat.');
    } catch (e) {
      Toast.error(userFriendlyError(e, 'Could not remove this message.'));
    }
  },

  _bindUI: function() {
    var self = this;

    // Question buttons (set with data attributes, so nothing user-written is ever used as code)
    var qlist = document.getElementById('questionsList');
    if (qlist) qlist.addEventListener('click', function(e) {
      var btn = e.target.closest('[data-qaction]');
      if (!btn) return;
      if (btn.dataset.qaction === 'answer') self.answerQuestion(btn.dataset.qid);
      if (btn.dataset.qaction === 'done')   self.markAnswered(btn.dataset.qid);
      if (btn.dataset.qaction === 'delete') self.deleteQuestion(btn.dataset.qid);
    });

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
      // Stay live: show the dashboard on top of the broadcast. Only fall back to the stop question if the host is missing.
      if (window.LectureCastBroadcastHost && LectureCastBroadcastHost.open('lecturer-dashboard.html')) return;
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

  /* ============================================================
     GHOST-ROOM GUARD
     - Sends a heartbeat every 30s so the server knows we are alive.
       If it stops for 5 minutes the server ends the class and closes
       the audio room (saves LiveKit minutes).
     - With no students for 25 minutes, asks "Still teaching?".
       No answer by 30 minutes: the class ends automatically.
     ============================================================ */
  _studentCount: 0,
  _lastStudentMs: 0,
  _warned: false,
  _stopping: false,
  _guardTimer: null,
  _guardUnsub: null,
  _guardVis: null,

  _startGuard: function() {
    var self = this;
    var ref = db.collection(Collections.ROOMS).doc(this.roomId);
    this._lastStudentMs = Date.now();
    this._warned = false;

    var beat = function() {
      if (self._stopping) return;
      var count = self._studentCount || 0;
      var data = {
        lastHeartbeat: serverTimestamp(),
        studentCount:  count,
        peakStudents:  self.peakStudents || 0,
      };
      if (count > 0) {
        self._lastStudentMs = Date.now();
        self._warned = false;
        data.lastStudentAt = serverTimestamp();
        var bar = document.getElementById('stillTeachingBar');
        if (bar) bar.remove();
      }
      ref.update(data).catch(function(e) { console.warn('[Guard] heartbeat failed:', e); });

      var idleMin = (Date.now() - self._lastStudentMs) / 60000;
      if (idleMin >= 25 && !self._warned) {
        self._warned = true;
        self._showStillTeaching(ref);
      }
    };

    this._guardBeat = beat;
    beat();
    this._guardTimer = setInterval(beat, 30000);
    this._guardVis = function() { if (!document.hidden) beat(); };
    document.addEventListener('visibilitychange', this._guardVis);

    // If the server ended this class (we were offline too long), shut down cleanly
    this._guardUnsub = ref.onSnapshot(function(snap) {
      var d = snap.data();
      if (d && d.status === 'ended' && !self._stopping) self._onServerEnded(d.endReason);
    }, function() {});
  },

  _stopGuard: function() {
    if (this._guardTimer) { clearInterval(this._guardTimer); this._guardTimer = null; }
    if (this._guardUnsub) { try { this._guardUnsub(); } catch(e) {} this._guardUnsub = null; }
    if (this._guardVis) { document.removeEventListener('visibilitychange', this._guardVis); this._guardVis = null; }
    var bar = document.getElementById('stillTeachingBar');
    if (bar) bar.remove();
  },

  _showStillTeaching: function(ref) {
    var self = this;
    if (document.getElementById('stillTeachingBar')) return;
    var bar = document.createElement('div');
    bar.id = 'stillTeachingBar';
    bar.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:9999;' +
      'background:#fff8e1;border:1px solid #f0c36d;border-radius:12px;padding:12px 14px;' +
      'box-shadow:0 6px 24px rgba(0,0,0,.18);font-size:.9rem;color:#5a4300;' +
      'display:flex;gap:12px;align-items:center;justify-content:space-between;';
    bar.innerHTML = '<span><b>Still teaching?</b> No students for 25 minutes. ' +
      'This class ends automatically in 5 minutes.</span>' +
      '<button id="keepClassBtn" style="flex:none;border:0;border-radius:8px;padding:8px 12px;' +
      'background:#0a6aa8;color:#fff;font-weight:600;cursor:pointer;">Keep open</button>';
    document.body.appendChild(bar);
    if (navigator.vibrate) { try { navigator.vibrate([200, 100, 200]); } catch(e) {} }
    document.getElementById('keepClassBtn').addEventListener('click', function() {
      self._lastStudentMs = Date.now();
      self._warned = false;
      ref.update({ lastStudentAt: serverTimestamp() }).catch(function() {});
      bar.remove();
    });
  },

  _onServerEnded: async function(reason) {
    this._stopping = true;
    this._stopGuard();
    var msg = reason === 'no_students'
      ? 'Class ended: no students joined for 30 minutes.'
      : reason === 'max_duration'
        ? 'Class ended: the 4 hour limit was reached.'
        : 'Class ended automatically because your connection was lost.';
    try { if (typeof speechToText !== 'undefined') speechToText.stopListening(); } catch(e) {}
    try { if (window.whisperTranscriber) window.whisperTranscriber.stop(); } catch(e) {}
    try { await Broadcaster.stop(); } catch(e) {}
    try { if (window.LectureCastBroadcastHost) LectureCastBroadcastHost.stop(); } catch(e) {}
    Toast.error(msg);
    setTimeout(function() { window.location.href = 'lecturer-dashboard.html'; }, 2500);
  },

  _stopBroadcast: async function() {
    Modal.close('confirmStopModal');
    this._stopping = true;
    this._stopGuard();
    var duration = Math.round((Date.now() - (this.startTime || Date.now())) / 1000);
    try {
      // Stop AI Speech-to-Text
      if (window.whisperTranscriber) window.whisperTranscriber.stop();
      if (typeof speechToText !== 'undefined') {
        speechToText.stopListening();
      }

      await Broadcaster.stop();
      if (window.LectureCastBroadcastHost) LectureCastBroadcastHost.stop();
      await RoomsModule.stopBroadcast(this.roomId, {
        peakStudents:    this.peakStudents,
        durationSeconds: duration,
        avgAttendance:   0,
      });
      await this._saveAnalytics(duration);
      Toast.success('Broadcast ended.');
      setTimeout(function() { window.location.href = 'lecturer-dashboard.html'; }, 800);
    } catch(err) {
      console.error('[Broadcast] end failed:', err);
      Toast.error(userFriendlyError(err, 'The class could not be ended right now. Please try again.'));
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
    this._stopGuard();
    this._stopRoster();
    if (this._activationUnsub) { try { this._activationUnsub(); } catch (e) {} this._activationUnsub = null; }
    if (this._controlUnsub) { try { this._controlUnsub(); } catch (e) {} this._controlUnsub = null; }
    this._listeners.forEach(function(l) { l.ref.off(l.event); });
    this._listeners = [];
  },
};

document.addEventListener('DOMContentLoaded', function() { BroadcastScreen.init(); });
window.addEventListener('beforeunload', function() { BroadcastScreen.destroy(); });
window.BroadcastScreen = BroadcastScreen;
