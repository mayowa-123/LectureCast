/* ============================================================
   LectureCast — audio-engine.js
   Chooses how class audio travels:

     "livekit"  the lecturer uploads ONE stream to a media server, which
                sends it to every student. Scales to large classes.
     "mesh"     the original peer-to-peer engine (webrtc.js), used only if
                the media server is not set up or cannot be reached.

   The lecturer decides when the class starts and records the choice in
   the room (rooms/<id>/audioEngine). Students follow it, so both sides
   always use the same engine.

   Pages keep using the same Broadcaster / Listener objects as before.
   ============================================================ */

(function () {
  var auth        = window.LectureCastFirebase.auth;
  var rtdb        = window.LectureCastFirebase.rtdb;
  var RTPaths     = window.LectureCastFirebase.RTPaths;
  var rtdbTimestamp = window.LectureCastFirebase.rtdbTimestamp;

  function engineError(code, message, status) {
    var e = new Error(message);
    e.code = code;
    e.status = status || 0;
    return e;
  }

  // ── Timeout helper: a step that hangs now fails after `ms` instead of waiting forever ──
  function lcTimeout(promise, ms, label) {
    return Promise.race([
      promise,
      new Promise(function (_, reject) {
        setTimeout(function () { reject(new Error(label + ' timed out')); }, ms);
      })
    ]);
  }

  // ── Safe Sentry helpers: never break the app, even if Sentry fails to load ──
  function lcTrack(msg) { try { window.Sentry && Sentry.addBreadcrumb({ message: msg }); } catch (e) {} }
  function lcReport(err) { try { window.Sentry && Sentry.captureException(err); } catch (e) {} }

  /** Ask our server for a pass into the class (see backend/api/livekit.py). */
  async function fetchToken(roomId, extra) {
    var user = auth.currentUser;
    if (!user) throw engineError('unauthorized', 'Please sign in again.', 401);

    var idToken;
    try {
      idToken = await lcTimeout(user.getIdToken(), 10000, 'Sign-in check');
    } catch (e) {
      lcReport(e);
      throw engineError('network', 'Could not verify your sign-in. Check your connection.', 0);
    }

    // Give up on the server after 15 seconds instead of waiting forever
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 15000);
    var res;
    try {
      lcTrack('audio: requesting token');
      res = await fetch('/api/livekit/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
        body: JSON.stringify(Object.assign({ roomId: roomId }, extra || {})),
        signal: ctrl.signal
      });
    } catch (e) {
      clearTimeout(timer);
      lcReport(e);
      throw engineError(
        'network',
        ctrl.signal.aborted ? 'The audio server took too long to answer.' : 'Could not reach the audio server.',
        0
      );
    }

    var data = {};
    try { data = await res.json(); } catch (e) {}
    clearTimeout(timer);
    lcTrack('audio: token response ' + res.status);
    if (!res.ok) throw engineError(data.error || 'failed', data.message || ('Audio server error (' + res.status + ').'), res.status);
    return data;
  }

  /** Problems on our side (not set up, offline server) allow the old engine. Real refusals do not. */
  function canFallBack(err) {
    return err.code === 'network' || err.status >= 500;
  }

  /* ============================================================
     LECTURER
     ============================================================ */
  var Broadcaster = {
    engine: null,        // 'livekit' | 'mesh'
    roomId: null,
    _room: null,
    _micStream: null,

    fallbackReason: '',

    async start(roomId) {
      this.roomId = roomId;
      this.fallbackReason = '';

      if (window.LivekitClient) {
        try {
          var info = await fetchToken(roomId);
          this.engine = 'livekit';
          await this._startLiveKit(roomId, info);
          Toast.success('Live on the media server.');
          return true;
        } catch (err) {
          // A denied microphone would fail the old engine too, so tell the lecturer right away
          if (err.code === 'mic_denied') throw err;
          // Anything else: the class must still go live, so use the older engine
          console.warn('[Audio] Media server failed, using direct mode:', err);
          lcReport(err);
          this.fallbackReason = err.message || 'unknown problem';
          await this._abandonLiveKit();
        }
      } else {
        this.fallbackReason = 'the audio library did not load';
        console.warn('[Audio] LiveKit library not loaded, using direct mode.');
      }

      this.engine = 'mesh';
      var ok = await window.MeshBroadcaster.start(roomId);
      await rtdb.ref(RTPaths.room(roomId)).update({ audioEngine: 'mesh' });
      Toast.warning('Media server unavailable (' + this.fallbackReason + '). Using direct mode, which suits small classes only.');
      return ok;
    },

    async _abandonLiveKit() {
      var room = this._room;
      this._room = null;
      this._micStream = null;
      if (room) { try { await room.disconnect(); } catch (e) {} }
    },

    async _startLiveKit(roomId, info) {
      var LK = window.LivekitClient;
      var room = new LK.Room({
        audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        publishDefaults: { audioPreset: LK.AudioPresets.speech, dtx: true }
      });
      this._room = room;

      room.on(LK.RoomEvent.Reconnecting, function () { Toast.warning('Your connection dropped. Reconnecting...'); });
      room.on(LK.RoomEvent.Reconnected,  function () { Toast.success('Reconnected.'); });
      room.on(LK.RoomEvent.Disconnected, function () {
        if (Broadcaster.engine === 'livekit' && Broadcaster._room === room) Toast.error('Disconnected from the audio server.');
      });

      try {
        lcTrack('audio: lecturer connecting to livekit');
        await room.connect(info.url, info.token);
        lcTrack('audio: lecturer connected');
      } catch (e) {
        this._room = null;
        console.error('[Audio] Could not connect to the media server:', e);
        lcReport(e);
        throw new Error('Could not connect to the audio server. Check your internet and try again.');
      }

      try {
        await room.localParticipant.setMicrophoneEnabled(true);
      } catch (e) {
        try { await room.disconnect(); } catch (x) {}
        this._room = null;
        var micErr = new Error('Microphone access denied.');
        micErr.code = 'mic_denied';
        throw micErr;
      }

      this._refreshMicStream();
      if (this._micStream && window.AudioAnalyser) window.AudioAnalyser.start(this._micStream);

      // Same flags the rest of the app already reads, plus the engine for students to follow
      await rtdb.ref(RTPaths.room(roomId)).update({
        isLive: true,
        startedAt: rtdbTimestamp(),
        audioEngine: 'livekit'
      });
    },

    _refreshMicStream() {
      var LK = window.LivekitClient;
      var pub = this._room && this._room.localParticipant.getTrackPublication(LK.Track.Source.Microphone);
      var track = pub && pub.track && pub.track.mediaStreamTrack;
      this._micStream = track ? new MediaStream([track]) : null;
    },

    async stop() {
      if (this.engine === 'mesh') return window.MeshBroadcaster.stop();

      var room = this._room;
      this._room = null;
      if (room) { try { await room.disconnect(); } catch (e) {} }
      this._micStream = null;
      if (this.roomId) {
        try { await rtdb.ref(RTPaths.room(this.roomId)).update({ isLive: false }); } catch (e) {}
      }
      if (window.AudioAnalyser) window.AudioAnalyser.stop();
    },

    getMicStream() {
      return this.engine === 'mesh' ? window.MeshBroadcaster.getMicStream() : this._micStream;
    },

    toggleMic(muted) {
      if (this.engine === 'mesh') return window.MeshBroadcaster.toggleMic(muted);
      if (!this._room) return;
      var self = this;
      this._room.localParticipant.setMicrophoneEnabled(!muted).then(function () { self._refreshMicStream(); }).catch(function () {});
    },

    /** uid -> connection info, for the lecturer's live roster */
    async getConnectionReport() {
      if (this.engine === 'mesh') return window.MeshBroadcaster.getConnectionReport();
      var report = {};
      if (!this._room) return report;
      this._room.remoteParticipants.forEach(function (p) {
        report[p.identity] = { state: 'connected', quality: String(p.connectionQuality || 'unknown'), rttMs: null, lossPct: null, jitterMs: null };
      });
      return report;
    }
  };

  /* ============================================================
     STUDENT
     ============================================================ */
  var Listener = {
    engine: null,
    roomId: null,
    remoteAudio: null,
    _room: null,
    _track: null,
    _lkCtx: null,
    _latency: 0,
    _statsTimer: null,
    _studentsRef: null,
    _presenceRef: null,
    _leaving: false,
    listenLive: false,   // silent by default; the student taps "Listen live" to hear the lecturer

    // recording.js reads these two
    get _audioContext() { return this.engine === 'mesh' ? window.MeshListener._audioContext : this._lkCtx; },
    get latencyMs()     { return this.engine === 'mesh' ? window.MeshListener.latencyMs : this._latency; },

    /** Called from a tap, so the browser allows sound later. */
    initAudioElement() {
      if (this.remoteAudio) return;
      this.remoteAudio = new Audio();
      this.remoteAudio.autoplay = true;
      this.remoteAudio.playsInline = true;
      // Joining a class connects the student but never starts audible playback.
      // The speaker button is the explicit action that enables listening.
      this.listenLive = false;
      this.remoteAudio.muted = true;
      this.remoteAudio.volume = 0.7;
      this.remoteAudio.style.display = 'none';
      this.remoteAudio.style.pointerEvents = 'none';
      document.body.appendChild(this.remoteAudio);
    },

    async join(roomId, uid) {
      this.roomId = roomId;
      this.listenLive = false;
      this.initAudioElement();

      // Follow the engine the lecturer started the class with
      lcTrack('audio: reading engine');
      var snap = await lcTimeout(
        rtdb.ref(RTPaths.room(roomId) + '/audioEngine').once('value'),
        8000, 'Class info'
      );
      this.engine = snap.val() === 'livekit' ? 'livekit' : 'mesh';
      lcTrack('audio: engine is ' + this.engine);

      if (this.engine === 'mesh') {
        window.MeshListener.remoteAudio = this.remoteAudio;   // share the element we created on the tap
        this.remoteAudio.muted = true;
        return window.MeshListener.join(roomId, uid);
      }

      if (!window.LivekitClient) {
        throw new Error('The audio library did not load. Check your connection and reload the page.');
      }

      // The server re-checks that the student is at the class, using their location
      var extra = {};
      var loc = window.LocationService && LocationService.getRecentLocation && LocationService.getRecentLocation(10 * 60 * 1000);
      if (loc) { extra.lat = loc.lat; extra.lng = loc.lng; }

      var info = await fetchToken(roomId, extra);
      await this._joinLiveKit(roomId, uid, info);
      return true;
    },

    async _joinLiveKit(roomId, uid, info) {
      var self = this;
      var LK = window.LivekitClient;
      var setStatus = function (t) { var el = document.getElementById('connectionStatus'); if (el) el.textContent = t; };

      // Presence: the lecturer's roster and student counts read these.
      // Only the roster needs them, so the student never waits for these writes.
      var data = { uid: uid, role: 'student', joinedAt: rtdbTimestamp(), online: true };
      this._studentsRef = rtdb.ref(RTPaths.roomStudents(roomId) + '/' + uid);
      this._studentsRef.set(data).catch(function (e) { console.warn('[Audio] Presence write failed:', e); });
      this._studentsRef.onDisconnect().remove().catch(function () {});
      this._presenceRef = rtdb.ref(RTPaths.studentPresence(roomId, uid));
      this._presenceRef.set(data).catch(function (e) { console.warn('[Audio] Presence write failed:', e); });
      this._presenceRef.onDisconnect().remove().catch(function () {});

      var room = new LK.Room({ adaptiveStream: false, dynacast: false });
      this._room = room;
      this._leaving = false;

      room.on(LK.RoomEvent.TrackSubscribed, function (track) {
        if (track.kind === 'audio') self._onAudioTrack(track);
      });

      room.on(LK.RoomEvent.AudioPlaybackStatusChanged, function () {
        if (room.canPlaybackAudio) return;
        Toast.warning('Tap the screen to enable audio');
        var resume = function () {
          room.startAudio().catch(function () {});
          window.removeEventListener('click', resume);
          window.removeEventListener('touchstart', resume);
        };
        window.addEventListener('click', resume);
        window.addEventListener('touchstart', resume);
      });

      room.on(LK.RoomEvent.Reconnecting, function () { setStatus('reconnecting'); Toast.warning('Connection lost. Reconnecting...'); });
      var restorePresence = function (ref) {
        if (!ref) return;
        ref.set(data).then(function() { return ref.onDisconnect().remove(); })
          .catch(function(e) { console.warn('[Audio] Presence restore failed:', e); });
      };
      room.on(LK.RoomEvent.Reconnected,  function () {
        setStatus('connected');
        restorePresence(self._studentsRef);
        restorePresence(self._presenceRef);
        if (window.ListeningScreen && window.ListeningScreen.onTransportState) window.ListeningScreen.onTransportState('connected');
      });
      room.on(LK.RoomEvent.Disconnected, function () {
        setStatus('disconnected');
        if (!self._leaving) {
          Toast.error('Disconnected from the class.');
          if (window.ListeningScreen && window.ListeningScreen.onTransportState) window.ListeningScreen.onTransportState('disconnected');
        }
      });

      try {
        lcTrack('audio: student connecting to livekit');
        await room.connect(info.url, info.token, { autoSubscribe: true });
        lcTrack('audio: student connected');
      } catch (e) {
        console.error('[Audio] Could not connect to the media server:', e);
        lcReport(e);
        await this._cleanupLiveKit();
        throw new Error('Could not connect to the class audio. Check your internet and try again.');
      }

      setStatus('connected');
      try { await room.startAudio(); } catch (e) {}

      this._statsTimer = setInterval(function () { self._pollLatency(); }, 3000);
    },

    _onAudioTrack(track) {
      this._track = track;
      if (!this.remoteAudio) this.initAudioElement();
      track.attach(this.remoteAudio);
      this.remoteAudio.muted = !this.listenLive;

      // Audio context used by the recorder
      try {
        if (!this._lkCtx) this._lkCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (this._lkCtx.state === 'suspended') this._lkCtx.resume().catch(function () {});
      } catch (e) {}

      var p = this.remoteAudio.play();
      if (p && p.then) {
        p.then(function () {
          if (window.lectureRecorder) window.lectureRecorder.onAudioReady();
        }).catch(function () { /* the "tap to enable audio" prompt handles this */ });
      }
      if (window.AudioAnalyser && this.remoteAudio.srcObject) window.AudioAnalyser.start(this.remoteAudio.srcObject);
    },

    async _pollLatency() {
      var ms = 0;
      try {
        if (this._track && this._track.getRTCStatsReport) {
          var report = await this._track.getRTCStatsReport();
          report.forEach(function (r) {
            if (r.type === 'candidate-pair' && r.state === 'succeeded' && typeof r.currentRoundTripTime === 'number' && r.currentRoundTripTime > 0) {
              ms = Math.round(r.currentRoundTripTime * 1000);
            }
          });
        }
      } catch (e) {}
      if (ms) {
        this._latency = ms;
        var el = document.getElementById('latencyValue');
        if (el) el.textContent = ms + 'ms';
      }
    },

    setVolume(pct) {
      if (this.remoteAudio) this.remoteAudio.volume = pct / 100;
    },

    /** Turn the speaker on (true) or back to silent (false). Recording is not affected. */
    setListenLive(on) {
      this.listenLive = !!on;
      var a = this.remoteAudio;
      if (!a) return;
      a.muted = !this.listenLive;
      if (this.listenLive) {
        var p = a.play();
        if (p && p.catch) p.catch(function () {});
        try { if (this._room && this._room.startAudio) this._room.startAudio().catch(function () {}); } catch (e) {}
      } else {
        a.pause();
      }
    },

    async _cleanupLiveKit() {
      if (this._statsTimer) { clearInterval(this._statsTimer); this._statsTimer = null; }
      var studentsRef = this._studentsRef;
      var presenceRef = this._presenceRef;
      this._studentsRef = null;
      this._presenceRef = null;
      var room = this._room;
      this._room = null;
      if (room) { try { room.disconnect(); } catch (e) {} }
      this._track = null;
      if (this._lkCtx) { try { this._lkCtx.close(); } catch (e) {} this._lkCtx = null; }
      if (studentsRef) studentsRef.remove().catch(function(e) { console.warn('[Audio] Presence cleanup failed:', e); });
      if (presenceRef) presenceRef.remove().catch(function(e) { console.warn('[Audio] Presence cleanup failed:', e); });
    },

    async leave() {
      if (this.engine === 'mesh') {
        window.MeshListener.leave();   // local teardown is synchronous; RTDB cleanup remains best effort
        this.remoteAudio = null;
        this.engine = null;
        return;
      }

      this._leaving = true;
      await this._cleanupLiveKit();
      if (this.remoteAudio) {
        this.remoteAudio.srcObject = null;
        if (this.remoteAudio.parentNode) this.remoteAudio.parentNode.removeChild(this.remoteAudio);
        this.remoteAudio = null;
      }
      if (window.AudioAnalyser) window.AudioAnalyser.stop();
      this.engine = null;
      this._leaving = false;
    }
  };

  window.Broadcaster = Broadcaster;
  window.Listener = Listener;
})();
