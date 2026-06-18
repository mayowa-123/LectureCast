/* ============================================================
   LectureCast — webrtc.js
   WebRTC audio broadcasting (lecturer) and receiving (student)
   Uses Firebase Realtime DB for signalling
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
    // Add TURN servers for production:
    // { urls: 'turn:YOUR_TURN_SERVER', username: '...', credential: '...' }
  ],
};

// ── BROADCASTER — sends audio to all students ─────────────────
const Broadcaster = {
  roomId:       null,
  localStream:  null,
  peers:        {},          // uid → RTCPeerConnection
  _unsubStudents: null,

  async start(roomId) {
    this.roomId = roomId;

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

    // Listen for new students joining and initiate offers
    const studentsRef = rtdb.ref(RTPaths.roomStudents(roomId));
    // Clear old students to ensure fresh connections
    await studentsRef.remove();

    this._unsubStudents = studentsRef.on('child_added', async (snap) => {
      const studentUid  = snap.key;
      const studentData = snap.val();
      if (!studentData || studentData.role !== 'student') return;
      console.log('[Broadcaster] Student joined:', studentUid);
      await this._connectToStudent(studentUid);
    });

    // Start audio level monitoring
    AudioAnalyser.start(this.localStream);

    console.log('[Broadcaster] Started for room:', roomId);
    return true;
  },

  async _connectToStudent(studentUid) {
    // If already connecting/connected, close old one
    if (this.peers[studentUid]) {
      this._removePeer(studentUid);
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.peers[studentUid] = pc;

    // Buffer for ICE candidates received before remote description is set
    const iceBuffer = [];

    // Add local audio tracks
    this.localStream.getTracks().forEach(track => {
      pc.addTrack(track, this.localStream);
    });

    // Paths for signaling
    const roomPath = RTPaths.room(this.roomId);
    const offerPath = `${roomPath}/offer_to_${studentUid}`;
    const answerPath = `${roomPath}/answer_from_${studentUid}`;
    const myIcePath = `${roomPath}/ice_broadcaster_to_${studentUid}`;
    const studentIcePath = `${roomPath}/ice_${studentUid}_to_broadcaster`;

    // 1. Clear old signaling data for this student
    await Promise.all([
      rtdb.ref(offerPath).remove(),
      rtdb.ref(answerPath).remove(),
      rtdb.ref(myIcePath).remove(),
      rtdb.ref(studentIcePath).remove(),
    ]);

    // ICE candidates → RTDB
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        rtdb.ref(myIcePath).push(candidate.toJSON());
      }
    };

    // Handle connection state
    pc.onconnectionstatechange = () => {
      console.log(`[Broadcaster] PC state for ${studentUid}:`, pc.connectionState);
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this._removePeer(studentUid);
      }
    };

    // Listen for student's answer
    rtdb.ref(answerPath).off(); // Remove old listeners
    rtdb.ref(answerPath).on('value', async (snap) => {
      const answer = snap.val();
      if (answer && !pc.remoteDescription) {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
          console.log(`[Broadcaster] Remote desc set for ${studentUid}`);
          // Process buffered ICE candidates
          while (iceBuffer.length > 0) {
            const cand = iceBuffer.shift();
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(e => console.warn('Buffered ICE error:', e));
          }
        } catch (err) {
          console.error('[Broadcaster] Error setting remote desc:', err);
        }
      }
    });

    // Listen for student's ICE candidates
    rtdb.ref(studentIcePath).off();
    rtdb.ref(studentIcePath).on('child_added', async (snap) => {
      const candidate = snap.val();
      if (!candidate) return;
      
      if (pc.remoteDescription) {
        pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(e => console.warn('ICE error:', e));
      } else {
        iceBuffer.push(candidate);
      }
    });

    // Create offer
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      
      // Send offer to student via RTDB
      await rtdb.ref(offerPath).set({
        type: offer.type,
        sdp:  offer.sdp,
      });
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
    // Cleanup listeners
    const roomPath = RTPaths.room(this.roomId);
    rtdb.ref(`${roomPath}/answer_from_${uid}`).off();
    rtdb.ref(`${roomPath}/ice_${uid}_to_broadcaster`).off();
  },

  async stop() {
    // Unsubscribe from student listener first
    if (this._unsubStudents) {
      rtdb.ref(RTPaths.roomStudents(this.roomId)).off('child_added');
      this._unsubStudents = null;
    }

    // Close all peer connections
    Object.keys(this.peers).forEach(uid => this._removePeer(uid));

    // Stop local stream
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }

    // Mark room as ended
    if (this.roomId) {
      await rtdb.ref(RTPaths.room(this.roomId)).update({
        isLive:  false,
        endedAt: rtdbTimestamp(),
      });
    }

    AudioAnalyser.stop();
    console.log('[Broadcaster] Stopped');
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

  async join(roomId, studentUid) {
    this.roomId = roomId;

    if (this.pc) this.leave();

    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.pc   = pc;

    const iceBuffer = [];

    // Register presence in RTDB
    this._presenceRef = rtdb.ref(RTPaths.studentPresence(roomId, studentUid));
    await this._presenceRef.set({
      uid:      studentUid,
      role:     'student',
      joinedAt: rtdbTimestamp(),
      online:   true,
    });

    // Disconnect on page unload
    this._presenceRef.onDisconnect().remove();

    // Handle incoming audio tracks
    pc.ontrack = (event) => {
      console.log('[Listener] ontrack event received');
      const [stream] = event.streams;
      if (!this.remoteAudio) {
        this.remoteAudio = new Audio();
        this.remoteAudio.autoplay = true;
        this.remoteAudio.style.display = 'none';
        document.body.appendChild(this.remoteAudio);
      }
      this.remoteAudio.srcObject = stream;
      
      // Attempt to play (handles autoplay restrictions)
      this.remoteAudio.play().catch(err => {
        console.warn('[Listener] Autoplay blocked, waiting for user interaction:', err);
        // We'll resume AudioContext later on user interaction
      });

      AudioAnalyser.start(stream);
      console.log('[Listener] Receiving audio stream');
    };

    // ICE candidates → RTDB
    const icePath = `${RTPaths.room(roomId)}/ice_${studentUid}_to_broadcaster`;
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) rtdb.ref(icePath).push(candidate.toJSON());
    };

    // Connection state monitoring
    pc.onconnectionstatechange = () => {
      console.log('[Listener] Connection state:', pc.connectionState);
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
    };

    // Wait for offer from broadcaster
    const offerPath = `${RTPaths.room(roomId)}/offer_to_${studentUid}`;
    rtdb.ref(offerPath).off();
    rtdb.ref(offerPath).on('value', async (snap) => {
      const offer = snap.val();
      if (!offer || pc.remoteDescription) return;

      console.log('[Listener] Offer received');
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        // Send answer back
        const answerPath = `${RTPaths.room(roomId)}/answer_from_${studentUid}`;
        await rtdb.ref(answerPath).set({ type: answer.type, sdp: answer.sdp });
        console.log('[Listener] Answer sent');

        // Process buffered ICE candidates
        while (iceBuffer.length > 0) {
          const cand = iceBuffer.shift();
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(e => console.warn('Buffered ICE error:', e));
        }
      } catch (err) {
        console.error('[Listener] Signaling error:', err);
      }
    });

    // Listen for broadcaster's ICE candidates
    const bcIcePath = `${RTPaths.room(roomId)}/ice_broadcaster_to_${studentUid}`;
    rtdb.ref(bcIcePath).off();
    rtdb.ref(bcIcePath).on('child_added', async (snap) => {
      const candidate = snap.val();
      if (!candidate) return;
      
      if (pc.remoteDescription) {
        pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(e => console.warn('ICE error:', e));
      } else {
        iceBuffer.push(candidate);
      }
    });

    // Start latency ping
    this._startLatencyCheck();

    console.log('[Listener] Joined room:', roomId);
    return true;
  },

  setVolume(pct) {
    if (this.remoteAudio) this.remoteAudio.volume = pct / 100;
  },

  async leave() {
    if (this._presenceRef) {
      await this._presenceRef.remove();
      this._presenceRef = null;
    }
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
    
    // Cleanup listeners
    if (this.roomId) {
      const uid = window.AuthState ? window.AuthState.userProfile?.uid : null;
      if (uid) {
        rtdb.ref(`${RTPaths.room(this.roomId)}/offer_to_${uid}`).off();
        rtdb.ref(`${RTPaths.room(this.roomId)}/ice_broadcaster_to_${uid}`).off();
      }
    }

    AudioAnalyser.stop();
    console.log('[Listener] Left room');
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

            // Update quality label
            const qualEl = document.getElementById('connectionQuality');
            if (qualEl) {
              if (this.latencyMs < 100)      { qualEl.textContent = 'Excellent'; qualEl.className = 'info-row-value quality-excellent'; }
              else if (this.latencyMs < 200) { qualEl.textContent = 'Good';      qualEl.className = 'info-row-value quality-good'; }
              else if (this.latencyMs < 400) { qualEl.textContent = 'Fair';      qualEl.className = 'info-row-value quality-fair'; }
              else                           { qualEl.textContent = 'Poor';      qualEl.className = 'info-row-value quality-poor'; }
            }
          }
        });
      });
    }, 3000);
  },
};

// ── AUDIO ANALYSER — visualises audio levels ──────────────────
const AudioAnalyser = {
  ctx:         null,
  analyser:    null,
  source:      null,
  animFrame:   null,
  SEGMENTS:    20,

  async start(stream) {
    try {
      if (this.ctx) this.stop();
      
      this.ctx      = new (window.AudioContext || window.webkitAudioContext)();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize     = 256;
      this.analyser.smoothingTimeConstant = 0.8;
      this.source   = this.ctx.createMediaStreamSource(stream);
      this.source.connect(this.analyser);
      
      // If suspended (autoplay policy), it will need a resume call on user gesture
      if (this.ctx.state === 'suspended') {
        console.log('[AudioAnalyser] AudioContext suspended, waiting for interaction');
        const resume = () => {
          if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume();
            console.log('[AudioAnalyser] AudioContext resumed');
          }
          window.removeEventListener('click', resume);
          window.removeEventListener('touchstart', resume);
        };
        window.addEventListener('click', resume);
        window.addEventListener('touchstart', resume);
      }

      this._render();
    } catch (e) {
      console.warn('AudioAnalyser unavailable:', e);
    }
  },

  _render() {
    const buf   = new Uint8Array(this.analyser.frequencyBinCount);
    const bars  = document.getElementById('audioLevelBar');

    const draw = () => {
      this.animFrame = requestAnimationFrame(draw);
      if (!this.analyser) return;

      this.analyser.getByteFrequencyData(buf);
      const avg = buf.reduce((s, v) => s + v, 0) / buf.length;
      const pct = avg / 255;

      if (!bars) return;

      // Build bar HTML if empty
      if (!bars.children.length) {
        bars.innerHTML = '';
        for (let i = 0; i < this.SEGMENTS; i++) {
          const div = document.createElement('div');
          div.className = 'audio-bar-segment';
          const maxH = bars.offsetHeight || 28;
          const h = ((i / this.SEGMENTS) * 0.6 + 0.2) * maxH;
          div.style.height = `${h}px`;
          bars.appendChild(div);
        }
      }

      const filled = Math.round(pct * this.SEGMENTS);
      [...bars.children].forEach((seg, i) => {
        seg.className = 'audio-bar-segment';
        if (i < filled) {
          if (i < this.SEGMENTS * 0.6)      seg.classList.add('active-low');
          else if (i < this.SEGMENTS * 0.85) seg.classList.add('active-medium');
          else                               seg.classList.add('active-high');
        }
      });

      // Update quality label on broadcaster screen
      const qLabel = document.getElementById('audioQualityLabel');
      if (qLabel) {
        if (pct > 0.6)       qLabel.textContent = 'Excellent';
        else if (pct > 0.3)  qLabel.textContent = 'Good';
        else if (pct > 0.1)  qLabel.textContent = 'Low';
        else                  qLabel.textContent = 'Muted';
      }
    };

    draw();
  },

  stop() {
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    if (this.source)    this.source.disconnect();
    if (this.ctx)       this.ctx.close();
    this.ctx = this.analyser = this.source = this.animFrame = null;
  },
};

// ── Expose ────────────────────────────────────────────────────
window.Broadcaster   = Broadcaster;
window.Listener      = Listener;
window.AudioAnalyser = AudioAnalyser;
