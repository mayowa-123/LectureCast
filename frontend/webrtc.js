/* ============================================================
   LectureCast — webrtc.js (FIXED)
   WebRTC audio broadcasting (lecturer) and receiving (student)
   BUGFIX: Listen to studentPresence in addition to roomStudents
   ============================================================ */


var rtdb = window.LectureCastFirebase.rtdb;
var RTPaths = window.LectureCastFirebase.RTPaths;
var rtdbTimestamp = window.LectureCastFirebase.rtdbTimestamp;

// ── ICE server config ─────────────────────────────────────────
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

// ── BROADCASTER — sends audio to all students ─────────────────
const Broadcaster = {
  roomId:       null,
  localStream:  null,
  peers:        {},          // uid → RTCPeerConnection
  _unsubStudents: null,
  _unsubPresence: null,
  _connectedStudents: new Set(),

  async start(roomId) {
    this.roomId = roomId;
    this._connectedStudents.clear();

    // Request microphone
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl:  true,
        },
        video: false,
      });
    } catch (err) {
      console.error('Mic access denied:', err);
      throw new Error('Microphone access denied. Please allow mic access and try again.');
    }

    // Mark room as live in RTDB
    const roomRef = rtdb.ref(RTPaths.room(roomId));
    await roomRef.update({
      isLive:    true,
      startedAt: rtdbTimestamp(),
    });

    // ✅ FIX: Listen for new students joining via roomStudents
    const studentsRef = rtdb.ref(RTPaths.roomStudents(roomId));
    
    this._unsubStudents = studentsRef.on('child_added', async (snap) => {
      const studentUid  = snap.key;
      const studentData = snap.val();
      if (!studentData || studentData.role !== 'student') return;
      if (this._connectedStudents.has(studentUid)) return;
      this._connectedStudents.add(studentUid);
      console.log('[Broadcaster] Student joined via roomStudents:', studentUid);
      await this._connectToStudent(studentUid);
    });

    // ✅ FIX: ALSO listen for students via studentPresence (where they actually register!)
    const presenceRef = rtdb.ref(RTPaths.room(roomId) + '/students');
    this._unsubPresence = presenceRef.on('child_added', async (snap) => {
      const studentUid = snap.key;
      const studentData = snap.val();
      if (!studentData || studentData.role !== 'student') return;
      if (this._connectedStudents.has(studentUid)) return;
      this._connectedStudents.add(studentUid);
      console.log('[Broadcaster] Student joined via studentPresence:', studentUid);
      await this._connectToStudent(studentUid);
    });

    // Ensure tracks are enabled
    this.localStream.getAudioTracks().forEach(track => {
      track.enabled = true;
      console.log('[Broadcaster] Audio track enabled:', track.label);
    });

    // Start audio level monitoring
    AudioAnalyser.start(this.localStream);

    console.log('[Broadcaster] Started for room:', roomId);
    return true;
  },

  async _connectToStudent(studentUid) {
    if (this.peers[studentUid]) {
        this._removePeer(studentUid);
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.peers[studentUid] = pc;

    const iceBuffer = [];

    // Add local audio tracks
    this.localStream.getTracks().forEach(track => {
      pc.addTrack(track, this.localStream);
    });

    const roomPath = RTPaths.room(this.roomId);
    const offerPath = `${roomPath}/offer_to_${studentUid}`;
    const answerPath = `${roomPath}/answer_from_${studentUid}`;
    const myIcePath = `${roomPath}/ice_broadcaster_to_${studentUid}`;
    const studentIcePath = `${roomPath}/ice_${studentUid}_to_broadcaster`;

    // Clear signaling data
    await Promise.all([
      rtdb.ref(offerPath).remove(),
      rtdb.ref(answerPath).remove(),
      rtdb.ref(myIcePath).remove(),
      rtdb.ref(studentIcePath).remove(),
    ]);

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        rtdb.ref(myIcePath).push(candidate.toJSON());
      }
    };

    pc.onconnectionstatechange = () => {
      console.log(`[Broadcaster] PC state for ${studentUid}:`, pc.connectionState);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this._removePeer(studentUid);
      }
    };

    // Listen for answer
    rtdb.ref(answerPath).on('value', async (snap) => {
      const answer = snap.val();
      if (answer && (pc.signalingState === 'have-local-offer' || pc.signalingState === 'stable')) {
        try {
          if (pc.signalingState === 'stable') return;
          
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
          console.log(`[Broadcaster] Remote desc set for ${studentUid}`);
          while (iceBuffer.length > 0) {
            const cand = iceBuffer.shift();
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(e => {});
          }
        } catch (err) {
          console.error('[Broadcaster] Error setting remote desc:', err);
        }
      }
    });

    // Listen for student ICE
    rtdb.ref(studentIcePath).on('child_added', async (snap) => {
      const candidate = snap.val();
      if (!candidate) return;
      if (pc.remoteDescription && pc.remoteDescription.type) {
        pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(e => {});
      } else {
        iceBuffer.push(candidate);
      }
    });

    // Create offer
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await rtdb.ref(offerPath).set({ type: offer.type, sdp:  offer.sdp });
      console.log(`[Broadcaster] Offer sent to ${studentUid}`);
    } catch (err) {
      console.error('[Broadcaster] Offer creation failed:', err);
    }
  },

  _removePeer(uid) {
    const pc = this.peers[uid];
    if (pc) { 
      pc.close(); 
      delete this.peers[uid]; 
    }
    this._connectedStudents.delete(uid);
    const roomPath = RTPaths.room(this.roomId);
    rtdb.ref(`${roomPath}/answer_from_${uid}`).off();
    rtdb.ref(`${roomPath}/ice_${uid}_to_broadcaster`).off();
  },

  async stop() {
    if (this._unsubStudents) {
      rtdb.ref(RTPaths.roomStudents(this.roomId)).off('child_added');
      this._unsubStudents = null;
    }
    if (this._unsubPresence) {
      rtdb.ref(RTPaths.room(this.roomId) + '/students').off('child_added');
      this._unsubPresence = null;
    }
    Object.keys(this.peers).forEach(uid => this._removePeer(uid));
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    if (this.roomId) {
      await rtdb.ref(RTPaths.room(this.roomId)).update({ isLive: false, endedAt: rtdbTimestamp() });
    }
    AudioAnalyser.stop();
  },

  getMicStream() { return this.localStream; },
  toggleMic(muted) {
    if (!this.localStream) return;
    this.localStream.getAudioTracks().forEach(t => { t.enabled = !muted; });
  },
};

// ── LISTENER — receives audio from broadcaster ────────────────
const Listener = {
  roomId:        null,
  pc:            null,
  remoteAudio:   null,
  _presenceRef:  null,
  latencyMs:     0,
  _iceBuffer:    [],

  async join(roomId, studentUid) {
    this.roomId = roomId;
    if (this.pc) {
      if (this.pc.connectionState !== 'closed') this.pc.close();
      this.pc = null;
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.pc   = pc;
    this._iceBuffer = [];

    // ✅ CRITICAL: Register student in both locations
    console.log('[Listener] Registering student in both locations...');
    
    // Location 1: roomStudents (for broadcaster to detect)
    const roomStudentsRef = rtdb.ref(RTPaths.roomStudents(roomId) + '/' + studentUid);
    await roomStudentsRef.set({ uid: studentUid, role: 'student', joinedAt: rtdbTimestamp(), online: true });
    roomStudentsRef.onDisconnect().remove();
    
    // Location 2: studentPresence (for attendance tracking)
    this._presenceRef = rtdb.ref(RTPaths.studentPresence(roomId, studentUid));
    await this._presenceRef.set({ uid: studentUid, role: 'student', joinedAt: rtdbTimestamp(), online: true });
    this._presenceRef.onDisconnect().remove();

    console.log('[Listener] ✅ Student registered, waiting for offer...');

    pc.ontrack = (event) => {
      console.log('[Listener] ontrack event: tracks received', event.streams);
      const [stream] = event.streams;
      
      if (!this.remoteAudio) {
        console.log('[Listener] Creating audio element...');
        this.remoteAudio = new Audio();
        this.remoteAudio.autoplay = true;
        this.remoteAudio.playsInline = true; 
        this.remoteAudio.style.display = 'none';
        document.body.appendChild(this.remoteAudio);
      }
      
      this.remoteAudio.srcObject = stream;
      this.remoteAudio.volume = 1.0; 
      
      const playPromise = this.remoteAudio.play();
      if (playPromise !== undefined) {
        playPromise.then(() => {
          console.log('[Listener] ✅ Audio playback started successfully');
        }).catch(err => {
          console.error('[Listener] Play blocked or failed:', err);
          Toast.warning('Audio playback blocked. Please click anywhere to enable sound.');
          const resumeAudio = () => {
            this.remoteAudio.play();
            window.removeEventListener('click', resumeAudio);
          };
          window.addEventListener('click', resumeAudio);
        });
      }
      
      AudioAnalyser.start(stream);
    };

    const icePath = `${RTPaths.room(roomId)}/ice_${studentUid}_to_broadcaster`;
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) rtdb.ref(icePath).push(candidate.toJSON());
    };

    pc.onconnectionstatechange = () => {
      console.log('[Listener] State:', pc.connectionState);
      const statusEl = document.getElementById('connectionStatus');
      const qualEl   = document.getElementById('connectionQuality');
      const stateMap = {
        connected:    { text: 'Connected',     quality: 'Excellent', cls: 'quality-excellent' },
        connecting:   { text: 'Connecting…',   quality: 'Connecting', cls: '' },
        disconnected: { text: 'Disconnected', quality: 'Poor',      cls: 'quality-poor' },
        failed:       { text: 'Failed',         quality: 'Failed',    cls: 'quality-poor' },
        closed:       { text: 'Closed',         quality: 'Ended',     cls: '' },
      };
      const s = stateMap[pc.connectionState] || { text: pc.connectionState, quality: '', cls: '' };
      if (statusEl) statusEl.textContent = s.text;
      if (qualEl)   { qualEl.textContent = s.quality; qualEl.className = `info-row-value ${s.cls}`; }
      
      if (pc.connectionState === 'failed') {
        console.log('[Listener] Connection failed, attempting to reconnect...');
        setTimeout(() => {
          if (this.roomId && this.pc === pc) {
            this.join(this.roomId, studentUid);
          }
        }, 3000);
      }
    };

    const offerPath = `${RTPaths.room(roomId)}/offer_to_${studentUid}`;
    rtdb.ref(offerPath).on('value', async (snap) => {
      const offer = snap.val();
      if (!offer || pc.signalingState !== 'stable') return;
      try {
        console.log('[Listener] ✅ Received offer, setting remote description...');
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const answerPath = `${RTPaths.room(roomId)}/answer_from_${studentUid}`;
        await rtdb.ref(answerPath).set({ type: answer.type, sdp: answer.sdp });
        console.log('[Listener] ✅ Answer sent back to broadcaster');
        
        while (this._iceBuffer.length > 0) {
          const cand = this._iceBuffer.shift();
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(e => {});
        }
      } catch (err) {
        console.error('[Listener] Error handling offer:', err);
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

  setVolume(pct) { if (this.remoteAudio) this.remoteAudio.volume = pct / 100; },

  async leave() {
    if (this._presenceRef) { await this._presenceRef.remove(); this._presenceRef = null; }
    if (this.pc) { this.pc.close(); this.pc = null; }
    if (this.remoteAudio) { 
      this.remoteAudio.srcObject = null; 
      if (this.remoteAudio.parentNode) this.remoteAudio.parentNode.removeChild(this.remoteAudio);
      this.remoteAudio = null; 
    }
    if (this._latencyInterval) clearInterval(this._latencyInterval);
    if (this.roomId) {
        const uid = window.AuthState ? window.AuthState.userProfile?.uid : null;
        if (uid) {
            rtdb.ref(`${RTPaths.room(this.roomId)}/offer_to_${uid}`).off();
            rtdb.ref(`${RTPaths.room(this.roomId)}/ice_broadcaster_to_${uid}`).off();
        }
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
            const qualEl = document.getElementById('connectionQuality');
            if (qualEl) {
              if (this.latencyMs < 100)      { qualEl.textContent = 'Excellent'; qualEl.className = 'info-row-value quality-excellent'; }
              else if (this.latencyMs < 200) { qualEl.textContent = 'Good';      qualEl.className = 'info-row-value quality-good'; }
              else                           { qualEl.textContent = 'Fair';      qualEl.className = 'info-row-value quality-fair'; }
            }
          }
        });
      });
    }, 3000);
  },
};

const AudioAnalyser = {
  ctx: null, analyser: null, source: null, animFrame: null, SEGMENTS: 20,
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
          div.style.height = `${((i / this.SEGMENTS) * 0.6 + 0.2) * (bars.offsetHeight || 28)}px`;
          bars.appendChild(div);
        }
      }
      const filled = Math.round(pct * this.SEGMENTS);
      [...bars.children].forEach((seg, i) => {
        seg.className = 'audio-bar-segment' + (i < filled ? (i < this.SEGMENTS * 0.6 ? ' active-low' : (i < this.SEGMENTS * 0.85 ? ' active-medium' : ' active-high')) : '');
      });
    };
    draw();
  },
  stop() {
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    if (this.source) this.source.disconnect();
    if (this.ctx) this.ctx.close();
    this.ctx = this.analyser = this.source = this.animFrame = null;
  },
};

window.Broadcaster = Broadcaster;
window.Listener = Listener;
window.AudioAnalyser = AudioAnalyser;
