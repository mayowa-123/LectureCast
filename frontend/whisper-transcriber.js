// frontend/js/whisper-transcriber.js
// Records the lecturer's microphone in ~15 second pieces and sends each piece
// to the server, which transcribes it with Whisper (Groq). It reads the SAME
// microphone stream LiveKit publishes, so there is no second microphone and
// no fight with LiveKit. It works in any modern browser (Chrome, Edge,
// Firefox, Safari), unlike the browser's built-in speech recognition.
(function () {
  var CHUNK_MS = 15000;      // length of each recording piece
  var MIN_BYTES = 2500;      // smaller than this cannot hold speech
  var SILENCE_RMS = 0.006;   // quieter than this = nobody is talking
  var MAX_QUEUE = 6;         // drop the oldest pieces if the network is slow

  function pickMime() {
    if (!window.MediaRecorder) return '';
    var list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {}
    }
    return '';
  }

  var T = {
    _running: false,
    _roomId: null,
    _getStream: null,
    _rec: null,
    _timer: null,
    _mime: '',
    _queue: [],
    _busy: false,
    _fails: 0,
    _ctx: null,
    _src: null,
    _analyser: null,
    _levelTimer: null,
    _peak: -1,
    _flushResolve: null,

    supported: function () { return !!(window.MediaRecorder && navigator.mediaDevices); },

    // getStream: a function that returns the lecturer's current mic MediaStream
    start: function (roomId, getStream) {
      if (this._running || !this.supported()) return false;
      this._running = true;
      this._roomId = roomId;
      this._getStream = getStream;
      this._mime = pickMime();
      this._queue = [];
      this._fails = 0;
      console.log('[Whisper] started, format:', this._mime || 'browser default');
      this._cycle();
      return true;
    },

    stop: function () {
      if (!this._running) return;
      this._running = false;                       // the last piece is still sent
      if (this._timer) { clearTimeout(this._timer); this._timer = null; }
      try { if (this._rec && this._rec.state !== 'inactive') this._rec.stop(); } catch (e) {}
      this._stopLevel();
      try { if (this._ctx) this._ctx.close(); } catch (e) {}
      this._ctx = null;
      console.log('[Whisper] stopped');
    },

    // Send what has been said so far and wait until its text is ready.
    // The AI buttons call this, so they never run on an empty transcript.
    flush: function () {
      var self = this;
      return new Promise(function (resolve) {
        if (!self._running) return resolve();
        var rec = self._rec;
        if (rec && rec.state === 'recording') {
          self._flushResolve = resolve;
          try { rec.stop(); } catch (e) { self._flushResolve = null; self._drain(resolve); }
        } else {
          self._drain(resolve);
        }
      });
    },

    _drain: function (done) {
      var self = this, waited = 0;
      (function check() {
        if ((!self._busy && !self._queue.length) || waited >= 12000) return done();
        waited += 200;
        setTimeout(check, 200);
      })();
    },

    _cycle: function () {
      var self = this;
      if (!this._running) return;

      var stream = null;
      try { stream = this._getStream && this._getStream(); } catch (e) {}
      var live = stream && stream.getAudioTracks().some(function (t) { return t.readyState === 'live'; });
      if (!live) {                                  // mic not ready or muted/restarting: look again soon
        this._timer = setTimeout(function () { self._cycle(); }, 3000);
        return;
      }

      var rec;
      try {
        rec = this._mime
          ? new MediaRecorder(stream, { mimeType: this._mime, audioBitsPerSecond: 24000 })
          : new MediaRecorder(stream);
      } catch (e) {
        console.warn('[Whisper] recorder failed, retrying:', e);
        this._timer = setTimeout(function () { self._cycle(); }, 3000);
        return;
      }

      var parts = [];
      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) parts.push(ev.data); };
      rec.onstop = function () {
        var peak = self._stopLevel();
        var blob = new Blob(parts, { type: rec.mimeType || self._mime || 'audio/webm' });
        // skip silence: saves your Groq quota and avoids made-up words
        if (blob.size >= MIN_BYTES && (peak < 0 || peak >= SILENCE_RMS)) self._enqueue(blob);
        if (self._running) self._cycle();
        if (self._flushResolve) { var done = self._flushResolve; self._flushResolve = null; self._drain(done); }
      };
      rec.onerror = function () { try { rec.stop(); } catch (e) {} };

      this._startLevel(stream);
      try { rec.start(); } catch (e) {
        this._timer = setTimeout(function () { self._cycle(); }, 3000);
        return;
      }
      this._rec = rec;
      this._timer = setTimeout(function () {
        try { if (rec.state !== 'inactive') rec.stop(); } catch (e) {}
      }, CHUNK_MS);
    },

    // ── loudness meter (to skip silent pieces) ──────────────
    _startLevel: function (stream) {
      var self = this;
      this._peak = -1;
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!this._ctx) this._ctx = new AC();
        if (this._ctx.state === 'suspended') this._ctx.resume();
        if (this._src) { try { this._src.disconnect(); } catch (e) {} }
        this._src = this._ctx.createMediaStreamSource(stream);
        this._analyser = this._ctx.createAnalyser();
        this._analyser.fftSize = 1024;
        this._src.connect(this._analyser);
        var buf = new Float32Array(this._analyser.fftSize);
        this._peak = 0;
        this._levelTimer = setInterval(function () {
          if (!self._analyser) return;
          self._analyser.getFloatTimeDomainData(buf);
          var sum = 0;
          for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          var rms = Math.sqrt(sum / buf.length);
          if (rms > self._peak) self._peak = rms;
        }, 200);
      } catch (e) { this._peak = -1; }            // cannot measure: send everything
    },

    _stopLevel: function () {
      if (this._levelTimer) { clearInterval(this._levelTimer); this._levelTimer = null; }
      if (this._src) { try { this._src.disconnect(); } catch (e) {} this._src = null; }
      this._analyser = null;
      return this._peak;
    },

    // ── upload queue (one at a time, in order) ──────────────
    _enqueue: function (blob) {
      this._queue.push(blob);
      while (this._queue.length > MAX_QUEUE) this._queue.shift();
      this._pump();
    },

    _pump: async function () {
      if (this._busy) return;
      this._busy = true;
      while (this._queue.length) {
        var blob = this._queue.shift();
        try {
          await this._send(blob);
          this._fails = 0;
        } catch (e) {
          this._fails++;
          console.warn('[Whisper] upload failed (' + this._fails + '):', e && e.message);
          if (this._fails === 3 && typeof Toast !== 'undefined') {
            try { Toast.error(userFriendlyError(e, 'Live transcription is temporarily unavailable. Your class audio is not affected.')); } catch (x) {}
          }
        }
      }
      this._busy = false;
    },

    _send: async function (blob) {
      var user = (typeof auth !== 'undefined' && auth.currentUser) || null;
      if (!user) throw new Error('not signed in');
      var token = await user.getIdToken();
      var t = blob.type || '';
      var ext = t.indexOf('mp4') >= 0 ? 'mp4' : (t.indexOf('ogg') >= 0 ? 'ogg' : 'webm');
      var fd = new FormData();
      fd.append('audio', blob, 'chunk.' + ext);
      fd.append('lecture_id', this._roomId);
      fd.append('timestamp', String(Date.now()));

      var res = await fetch('/api/ai/transcribe-chunk', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token },
        body: fd
      });
      if (!res.ok) {
        var msg = 'HTTP ' + res.status;
        try { var j = await res.json(); if (j && j.error) msg += ': ' + j.error; } catch (e) {}
        throw new Error(msg);
      }
      var data = await res.json();
      if (data && data.text) this._addText(data.text);
    },

    // The AI buttons read speechToText.transcript, so keep it filled
    _addText: function (text) {
      try {
        if (typeof speechToText !== 'undefined') {
          speechToText.transcript = (speechToText.transcript || '') + text + ' ';
          if (typeof speechToText.updateDisplay === 'function') speechToText.updateDisplay();
        }
      } catch (e) {}
    }
  };

  window.whisperTranscriber = T;
})();
