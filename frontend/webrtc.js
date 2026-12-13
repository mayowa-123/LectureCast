/* ============================================================
   LectureCast — webrtc.js (peer-to-peer engine, kept as a fallback; see audio-engine.js)
   WebRTC audio: FORCES tracks to be sent and received
   ============================================================ */

var rtdb = window.LectureCastFirebase.rtdb;
var RTPaths = window.LectureCastFirebase.RTPaths;
var rtdbTimestamp = window.LectureCastFirebase.rtdbTimestamp;

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
  ],
  iceCandidatePoolSize: 10,
};

// ── BROADCASTER ───────────────────────────────────────────
const MeshBroadcaster = {
  roomId:       null,
  localStream:  null,
  peers:        {},
  _unsubStudents: null,
  _unsubPresence: null,
  _connectedStudents: new Set(),
  _connectingStudents: new Set(),

  async start(roomId) {
    this.roomId = roomId;
    this._connectedStudents.clear();
    this._connectingStudents.clear();

    console.log('[Broadcaster] Getting microphone...');

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      console.error('[Broadcaster] Mic error:', err);
      throw new Error('Microphone access denied.');
    }

    // ✅ CRITICAL: Ensure all audio tracks are ENABLED
    this.localStream.getAudioTracks().forEach(track => {
      track.enabled = true;
      console.log('[Broadcaster] ✅ Audio track enabled:', track.label, 'Ready:', track.readyState);
    });

    console.log('[Broadcaster] ✅ Microphone ready. Total tracks:', this.localStream.getTracks().length);

    // Mark room as live
    const roomRef = rtdb.ref(RTPaths.room(roomId));
    await roomRef.update({
      isLive: true,
      startedAt: rtdbTimestamp(),
    });

    // Listen for students joining (single source of truth)
    const studentsRef = rtdb.ref(RTPaths.roomStudents(roomId));
    this._unsubStudents = studentsRef.on('child_added', async (snap) => {
      const studentUid = snap.key;
      const studentData = snap.val();
      if (!studentData || studentData.role !== 'student') return;
      if (this._connectedStudents.has(studentUid) || this._connectingStudents.has(studentUid)) return;
      console.log('[Broadcaster] Student joined:', studentUid);
      await this._connectToStudent(studentUid);
    });

    // Also listen for value changes to detect reconnections
    this._unsubPresence = studentsRef.on('child_changed', async (snap) => {
      const studentUid = snap.key;
      const studentData = snap.val();
      if (!studentData || studentData.role !== 'student') return;
      // If student reconnects, reset connection
      if (this._connectedStudents.has(studentUid)) {
        console.log('[Broadcaster] Student reconnecting:', studentUid);
        this._removePeer(studentUid);
        await this._connectToStudent(studentUid);
      }
    });

    AudioAnalyser.start(this.localStream);
    return true;
  },

  async _connectToStudent(studentUid) {
    // Prevent duplicate simultaneous connection attempts
    if (this._connectingStudents.has(studentUid)) {
      console.log('[Broadcaster] Connection already in progress for:', studentUid);
      return;
    }

    if (this._connectedStudents.has(studentUid)) {
      console.log('[Broadcaster] Connection already exists for:', studentUid);
      return;
    }

    this._connectingStudents.add(studentUid);

    try {
      if (this.peers[studentUid]) {
        this._removePeer(studentUid);
      }

      const pc = new RTCPeerConnection(ICE_SERVERS);
      this.peers[studentUid] = pc;

      console.log('[Broadcaster] Creating connection for:', studentUid);

      const iceBuffer = [];
      let offerSent = false;

      // ✅ CRITICAL: Add ALL tracks from local stream
      console.log('[Broadcaster] Adding', this.localStream.getTracks().length, 'tracks to peer');
      this.localStream.getTracks().forEach((track, idx) => {
        console.log(`[Broadcaster] Adding track ${idx}:`, track.kind, 'enabled:', track.enabled);
        pc.addTrack(track, this.localStream);
      });

      const roomPath = RTPaths.room(this.roomId);
      const offerPath = `${roomPath}/offer_to_${studentUid}`;
      const answerPath = `${roomPath}/answer_from_${studentUid}`;
      const myIcePath = `${roomPath}/ice_broadcaster_to_${studentUid}`;
      const studentIcePath = `${roomPath}/ice_${studentUid}_to_broadcaster`;

      await Promise.all([
        rtdb.ref(offerPath).remove(),
        rtdb.ref(answerPath).remove(),
        rtdb.ref(myIcePath).remove(),
        rtdb.ref(studentIcePath).remove(),
      ]);

      pc.onicecandidate = ({ candidate }) => {
        if (candidate && offerSent) {
          rtdb.ref(myIcePath).push(candidate.toJSON());
        }
      };

      pc.onconnectionstatechange = () => {
        console.log(`[Broadcaster] Connection state for ${studentUid}:`, pc.connectionState);
        if (pc.connectionState === 'failed') {
          console.warn(`[Broadcaster] Connection FAILED for ${studentUid}, will retry on reconnect`);
          this._removePeer(studentUid);
        } else if (pc.connectionState === 'closed') {
          this._removePeer(studentUid);
        } else if (pc.connectionState === 'connected') {
          console.log(`[Broadcaster] ✅ Connection ESTABLISHED for ${studentUid}`);
        }
      };

      rtdb.ref(answerPath).on('value', async (snap) => {
        const answer = snap.val();
        if (answer && pc.signalingState === 'have-local-offer') {
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(answer));
            console.log(`[Broadcaster] ✅ Answer received from ${studentUid}`);
            while (iceBuffer.length > 0) {
              const cand = iceBuffer.shift();
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(e => {});
            }
          } catch (err) {
            console.error('[Broadcaster] Error setting remote:', err);
          }
        }
      });

      rtdb.ref(studentIcePath).on('child_added', async (snap) => {
        const candidate = snap.val();
        if (!candidate) return;
        if (pc.remoteDescription && pc.remoteDescription.type) {
          pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(e => {});
        } else {
          iceBuffer.push(candidate);
        }
      });

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await rtdb.ref(offerPath).set({ type: offer.type, sdp: offer.sdp });
        offerSent = true;
        this._connectedStudents.add(studentUid);
        console.log(`[Broadcaster] ✅ Offer sent to ${studentUid}`);
      } catch (err) {
        console.error('[Broadcaster] Offer failed:', err);
        this._removePeer(studentUid);
      }
    } finally {
      this._connectingStudents.delete(studentUid);
    }
  },

  /**
   * Connection quality of every student, measured from the lecturer's side.
   * Returns { [uid]: { state, rttMs, lossPct, jitterMs } }
   */
  async getConnectionReport() {
    const report = {};
    await Promise.all(Object.keys(this.peers).map(async (uid) => {
      const pc = this.peers[uid];
      const entry = { state: pc.connectionState, rttMs: null, lossPct: null, jitterMs: null };
      try {
        const stats = await pc.getStats();
        stats.forEach((s) => {
          if (s.type === 'remote-inbound-rtp' && (s.kind === 'audio' || s.mediaType === 'audio')) {
            if (typeof s.roundTripTime === 'number') entry.rttMs = Math.round(s.roundTripTime * 1000);
            if (typeof s.fractionLost === 'number')  entry.lossPct = Math.round(s.fractionLost * 1000) / 10;
            if (typeof s.jitter === 'number')        entry.jitterMs = Math.round(s.jitter * 1000);
          }
          if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' &&
              entry.rttMs === null && typeof s.currentRoundTripTime === 'number') {
            entry.rttMs = Math.round(s.currentRoundTripTime * 1000);
          }
        });
      } catch (e) { /* stats unavailable; state alone is still shown */ }
      report[uid] = entry;
    }));
    return report;
  },

  _removePeer(uid) {
    const pc = this.peers[uid];
    if (pc) {
      pc.close();
      delete this.peers[uid];
    }
    this._connectedStudents.delete(uid);
    this._connectingStudents.delete(uid);
  },

  async stop() {
    if (this._unsubStudents) {
      rtdb.ref(RTPaths.roomStudents(this.roomId)).off('child_added');
    }
    if (this._unsubPresence) {
      rtdb.ref(RTPaths.roomStudents(this.roomId)).off('child_changed');
    }
    Object.keys(this.peers).forEach(uid => this._removePeer(uid));
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    if (this.roomId) {
      await rtdb.ref(RTPaths.room(this.roomId)).update({ isLive: false });
    }
    AudioAnalyser.stop();
  },

  getMicStream() {
    return this.localStream;
  },

  toggleMic(muted) {
    if (!this.localStream) return;
    this.localStream.getAudioTracks().forEach(t => {
      t.enabled = !muted;
      console.log('[Broadcaster] Mic toggled:', !muted);
    });
  },
};

// ── LISTENER ──────────────────────────────────────────────
const MeshListener = {
  roomId: null,
  pc: null,
  remoteAudio: null,
  _studentsRef: null,
  _presenceRef: null,
  _presenceData: null,
  latencyMs: 0,
  _iceBuffer: [],
  _audioContext: null,

  // ✅ NEW: Pre-initialize audio element (called from listening.js on user click)
  initAudioElement() {
    if (this.remoteAudio) return; // Already created
    console.log('[Listener] 🎯 Pre-creating audio element for autoplay unlock');
    this.remoteAudio = new Audio();
    this.remoteAudio.autoplay = true;
    this.remoteAudio.playsInline = true;
    // Mesh mode follows the same rule as LiveKit: joining is silent until
    // the student explicitly turns the speaker on.
    this.remoteAudio.muted = true;
    this.remoteAudio.volume = 0.7;
    this.remoteAudio.style.display = 'none';
    this.remoteAudio.style.pointerEvents = 'none';
    document.body.appendChild(this.remoteAudio);
  },

  async join(roomId, studentUid) {
    this.roomId = roomId;
    if (this.pc) {
      if (this.pc.connectionState !== 'closed') this.pc.close();
      this.pc = null;
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.pc = pc;
    this._iceBuffer = [];

    console.log('[Listener] Joining room:', roomId);
    console.log('[Listener] Student UID:', studentUid);

    // Register student in both places
    this._presenceData = { uid: studentUid, role: 'student', joinedAt: rtdbTimestamp(), online: true };
    this._studentsRef = rtdb.ref(RTPaths.roomStudents(roomId) + '/' + studentUid);
    await this._studentsRef.set(this._presenceData);
    await this._studentsRef.onDisconnect().remove();

    this._presenceRef = rtdb.ref(RTPaths.studentPresence(roomId, studentUid));
    await this._presenceRef.set(this._presenceData);
    await this._presenceRef.onDisconnect().remove();

    console.log('[Listener] ✅ Registered in both locations');

    // ✅ CRITICAL: Handle incoming audio
    pc.ontrack = (event) => {
      console.log('[Listener] ✅✅✅ ONTRACK FIRED! Tracks received:', event.streams.length);
      const [stream] = event.streams;

      // �� FIX: Ensure audio element exists
      if (!this.remoteAudio) {
        console.log('[Listener] ⚠️ Audio element not pre-created! Creating now (may fail autoplay)');
        this.initAudioElement();
      }

      this.remoteAudio.srcObject = stream;
      this.remoteAudio.muted = true;
      this.remoteAudio.volume = 0.7;

      // ✅ FIX: Create audio context for recording
      try {
        if (!this._audioContext) {
          this._audioContext = new (window.AudioContext || window.webkitAudioContext)();
          console.log('[Listener] 🎤 Audio context created');
        }
        
        // Try to resume immediately
        if (this._audioContext.state === 'suspended') {
          this._audioContext.resume().then(() => {
            console.log('[Listener] ✅ Audio context resumed');
          }).catch(e => {
            console.log('[Listener] Audio context will resume on user interaction');
          });
        }
      } catch (e) {
        console.warn('[Listener] Could not create audio context:', e);
      }

      const playPromise = this.remoteAudio.play();
      if (playPromise !== undefined) {
        playPromise.then(() => {
          console.log('[Listener] ✅ Audio PLAYING');
          // Notify recording module that audio is ready
          if (window.lectureRecorder) {
            window.lectureRecorder.onAudioReady();
          }
        }).catch(err => {
          console.error('[Listener] Play error:', err);
          Toast.warning('Click screen to enable audio');
          const resume = () => {
            this.remoteAudio.play();
            window.removeEventListener('click', resume);
          };
          window.addEventListener('click', resume);
        });
      }

      AudioAnalyser.start(stream);
    };

    const icePath = `${RTPaths.room(roomId)}/ice_${studentUid}_to_broadcaster`;
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) rtdb.ref(icePath).push(candidate.toJSON());
    };

    pc.onconnectionstatechange = () => {
      console.log('[Listener] Connection state:', pc.connectionState);
      const statusEl = document.getElementById('connectionStatus');
      if (statusEl) statusEl.textContent = pc.connectionState;

      if (pc.connectionState === 'connected') this._restorePresence();
      if (window.ListeningScreen && window.ListeningScreen.onTransportState) {
        if (pc.connectionState === 'connected') window.ListeningScreen.onTransportState('connected');
        else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          window.ListeningScreen.onTransportState('disconnected');
        }
      }

      if (pc.connectionState === 'failed') {
        console.error('[Listener] Connection FAILED');
        Toast.error('Connection lost. Reconnecting...');
      }
    };

    const offerPath = `${RTPaths.room(roomId)}/offer_to_${studentUid}`;
    rtdb.ref(offerPath).on('value', async (snap) => {
      const offer = snap.val();
      if (!offer || pc.signalingState !== 'stable') {
        if (offer) console.log('[Listener] Ignoring offer - state:', pc.signalingState);
        return;
      }

      try {
        console.log('[Listener] ✅ OFFER RECEIVED');
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        console.log('[Listener] ✅ Remote description set');

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const answerPath = `${RTPaths.room(roomId)}/answer_from_${studentUid}`;
        await rtdb.ref(answerPath).set({ type: answer.type, sdp: answer.sdp });
        console.log('[Listener] ✅ ANSWER SENT');

        while (this._iceBuffer.length > 0) {
          const cand = this._iceBuffer.shift();
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(e => {});
        }
      } catch (err) {
        console.error('[Listener] Error:', err);
      }
    });

    const bcIcePath = `${RTPaths.room(roomId)}/ice_broadcaster_to_${studentUid}`;
    rtdb.ref(bcIcePath).on('child_added', async (snap) => {
      const candidate = snap.val();
      if (!candidate) return;
      if (pc.remoteDescription && pc.remoteDescription.type) {
        pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(e => {});
      } else {
        this._iceBuffer.push(candidate);
      }
    });

    this._startLatencyCheck();
    return true;
  },

  setVolume(pct) {
    if (this.remoteAudio) this.remoteAudio.volume = pct / 100;
  },

  _restorePresence() {
    [this._studentsRef, this._presenceRef].forEach(function(ref) {
      if (!ref) return;
      ref.set(MeshListener._presenceData)
        .then(function() { return ref.onDisconnect().remove(); })
        .catch(function(e) { console.warn('[Listener] Presence restore failed:', e); });
    });
  },

  leave() {
    [this._studentsRef, this._presenceRef].forEach(function(ref) {
      if (ref) ref.remove().catch(e => console.warn('[Listener] Presence cleanup failed:', e));
    });
    this._studentsRef = null;
    this._presenceRef = null;
    this._presenceData = null;
    if (this.pc) {
      this.pc.close();
      this.pc = null;
    }
    if (this.remoteAudio) {
      this.remoteAudio.srcObject = null;
      if (this.remoteAudio.parentNode) this.remoteAudio.parentNode.removeChild(this.remoteAudio);
      this.remoteAudio = null;
    }
    if (this._latencyInterval) clearInterval(this._latencyInterval);
    if (this._audioContext) {
      this._audioContext.close();
      this._audioContext = null;
    }
    AudioAnalyser.stop();
  },

  _startLatencyCheck() {
    if (this._latencyInterval) clearInterval(this._latencyInterval);
    this._latencyInterval = setInterval(() => {
      if (!this.pc) return;
      this.pc.getStats().then(stats => {
        stats.forEach(report => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            this.latencyMs = Math.round(report.currentRoundTripTime * 1000) || 0;
            const el = document.getElementById('latencyValue');
            if (el) el.textContent = `${this.latencyMs}ms`;
          }
        });
      });
    }, 3000);
  },
};

const AudioAnalyser = {
  ctx: null,
  analyser: null,
  source: null,
  animFrame: null,
  SEGMENTS: 20,

  async start(stream) {
    try {
      if (this.ctx) this.stop();
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.source = this.ctx.createMediaStreamSource(stream);
      this.source.connect(this.analyser);

      if (this.ctx.state === 'suspended') {
        const resume = () => {
          if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
          window.removeEventListener('click', resume);
          window.removeEventListener('touchstart', resume);
        };
        window.addEventListener('click', resume);
        window.addEventListener('touchstart', resume);
      }
      this._render();
    } catch (e) {
      console.warn('[AudioAnalyser] Start failed:', e);
    }
  },

  _render() {
    const buf = new Uint8Array(this.analyser.frequencyBinCount);
    const bars = document.getElementById('audioLevelBar');
    const draw = () => {
      this.animFrame = requestAnimationFrame(draw);
      if (!this.analyser || !bars) return;
      this.analyser.getByteFrequencyData(buf);
      const avg = buf.reduce((s, v) => s + v, 0) / buf.length;
      const pct = avg / 255;
      if (!bars.children.length) {
        bars.innerHTML = '';
        for (let i = 0; i < this.SEGMENTS; i++) {
          const div = document.createElement('div');
          div.className = 'audio-bar-segment';
          bars.appendChild(div);
        }
      }
      const filled = Math.round(pct * this.SEGMENTS);
      [...bars.children].forEach((seg, i) => {
        seg.style.opacity = i < filled ? '1' : '0.2';
      });
    };
    draw();
  },

  stop() {
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    if (this.source) this.source.disconnect();
    if (this.ctx) this.ctx.close();
    this.ctx = null;
    this.analyser = null;
    this.source = null;
  },
};

window.MeshBroadcaster = MeshBroadcaster;
window.MeshListener = MeshListener;
window.AudioAnalyser = AudioAnalyser;
