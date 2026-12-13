// LectureCast Recording Module - FIXED
// Captures lecture audio stream and saves inside LectureCast for offline playback
// Uses the analyzer stream which is recording-safe

class LectureRecorder {
  constructor() {
    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.isRecording = false;
    this.startTime = null;
    this.timerInterval = null;
    this.audioStream = null;
    this.listeningStarted = false;
    this.analyzerStream = null; // ✅ NEW: Use analyzer stream
    this._stopPromise = null;
    this._savePromise = null;
    this._recorderStopped = true;
    
    this.initElements();
    this.attachListeners();
    this.monitorListenerStream();
  }

  initElements() {
    this.recordingSection = document.getElementById('recordingSection');
    this.startBtn = document.getElementById('startRecordBtn');
    this.stopBtn = document.getElementById('stopRecordBtn');
    this.timerDisplay = document.getElementById('recordingTimer');
    this.statusDisplay = document.getElementById('recordingStatus');
  }

  attachListeners() {
    if (this.startBtn) {
      this.startBtn.addEventListener('click', () => this.startRecording());
    }
    if (this.stopBtn) {
      this.stopBtn.addEventListener('click', () => this.stopRecording());
    }
    
    // Show recording section when student starts listening
    const startListeningBtn = document.getElementById('startListeningBtn');
    if (startListeningBtn) {
      startListeningBtn.addEventListener('click', () => {
        this.listeningStarted = true;
        setTimeout(() => this.showRecordingSection(), 300);
      });
    }
  }

  showRecordingSection() {
    if (this.recordingSection) {
      this.recordingSection.style.display = 'block';
    }
  }

  // ✅ NEW: Called when audio is ready
  onAudioReady() {
    console.log('[Recording] Audio stream is ready');
    // Try to create analyzer stream
    this.createAnalyzerStream();
  }

  // ✅ NEW: Create a recordable stream using Web Audio API
  createAnalyzerStream() {
    try {
      if (window.Listener && window.Listener._audioContext && window.Listener.remoteAudio) {
        const ctx = window.Listener._audioContext;
        const audio = window.Listener.remoteAudio;

        // Create audio context if not exists
        if (!ctx || ctx.state === 'closed') return;

        // Create a destination to capture audio
        const destination = ctx.createMediaStreamDestination();
        
        // Connect the audio element to the destination
        // We need to create a source from the audio stream
        if (audio.srcObject) {
          const source = ctx.createMediaStreamSource(audio.srcObject);
          source.connect(destination);
          this.analyzerStream = destination.stream;
          console.log('[Recording] ✅ Analyzer stream created and ready to record');
        }
      }
    } catch (e) {
      console.warn('[Recording] Could not create analyzer stream:', e);
    }
  }

  // Monitor for Listener stream becoming available
  monitorListenerStream() {
    const checkInterval = setInterval(() => {
      // ✅ FIX: Check for analyzer stream first
      if (window.Listener && window.Listener._audioContext && !this.analyzerStream) {
        this.createAnalyzerStream();
      }
      // Fallback to old method for compatibility
      if (!this.audioStream && window.Listener && window.Listener.remoteAudio && window.Listener.remoteAudio.srcObject) {
        this.audioStream = window.Listener.remoteAudio.srcObject;
        console.log('[Recording] Lecture stream detected (fallback)');
      }
    }, 500);
    
    // Stop checking after 30 seconds
    setTimeout(() => clearInterval(checkInterval), 30000);
  }

  async startRecording() {
    try {
      if (this.recordedChunks.length) {
        await this.finishForRoomEnd();
        if (this.recordedChunks.length) {
          this.showStatus('The previous recording is still unsaved. Retry saving before starting another recording.', 'error');
          return;
        }
      }

      // ✅ FIX: Try analyzer stream first (safe for recording)
      if (!this.analyzerStream && window.Listener && window.Listener._audioContext) {
        this.createAnalyzerStream();
      }

      const streamToRecord = this.analyzerStream || this.audioStream;

      if (!streamToRecord) {
        this.showStatus('⏳ Lecture stream loading... Try again in a moment', 'error');
        console.warn('[Recording] No stream available. Waiting for lecturer...');
        return;
      }

      // Check if stream has audio tracks
      const audioTracks = streamToRecord.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) {
        this.showStatus('❌ No audio stream. Ensure lecturer is speaking.', 'error');
        return;
      }

      this.recordedChunks = [];

      // Determine best MIME type
      const mimeType = this.getOptimalMimeType();
      
      // Create MediaRecorder with the stream
      this.mediaRecorder = new MediaRecorder(streamToRecord, { mimeType });

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          this.recordedChunks.push(event.data);
          console.log('[Recording] Chunk received:', event.data.size, 'bytes');
        }
      };

      this.mediaRecorder.onerror = (event) => {
        console.error('[Recording] Recorder error:', event.error);
        this.showStatus('Recording error: ' + event.error, 'error');
      };

      this.mediaRecorder.onstop = () => {
        this._recorderStopped = true;
        this.isRecording = false;
        if (this.timerInterval) { clearInterval(this.timerInterval); this.timerInterval = null; }
      };

      this.mediaRecorder.start();
      this._recorderStopped = false;
      this.isRecording = true;
      this.startTime = Date.now();

      // Update UI
      this.startBtn.style.display = 'none';
      this.stopBtn.style.display = 'block';
      this.statusDisplay.style.display = 'block';
      this.statusDisplay.textContent = '🔴 Recording lecture...';
      this.statusDisplay.style.background = 'rgba(239, 68, 68, 0.1)';
      this.statusDisplay.style.color = '#ef4444';

      // Start timer
      this.startTimer();

      console.log('[Recording] Started recording with stream type:', this.analyzerStream ? 'analyzer' : 'fallback');

    } catch (err) {
      console.error('[Recording] Start error:', err);
      this.showStatus('Could not start recording: ' + err.message, 'error');
    }
  }

  stopRecording() {
    return this._finishRecording();
  }

  finishForRoomEnd() {
    return this._finishRecording();
  }

  async _finishRecording() {
    if (this._savePromise) return this._savePromise;
    var recorder = this.mediaRecorder;
    if (!recorder && !this.recordedChunks.length) return false;

    this._savePromise = (async () => {
      if (recorder && !this._recorderStopped) {
        await new Promise((resolve, reject) => {
          var finished = false;
          var priorStop = recorder.onstop;
          var priorError = recorder.onerror;
          var timeoutId = setTimeout(() => finish(new Error('Timed out waiting for the recording to stop.')), 5000);
          var finish = (error) => {
            if (finished) return;
            finished = true;
            clearTimeout(timeoutId);
            recorder.onstop = priorStop;
            recorder.onerror = priorError;
            if (error) reject(error); else resolve();
          };
          recorder.onstop = (event) => {
            if (priorStop) priorStop.call(recorder, event);
            finish();
          };
          recorder.onerror = (event) => {
            if (priorError) priorError.call(recorder, event);
            finish((event && event.error) || new Error('MediaRecorder failed while stopping'));
          };
          try { if (recorder.state !== 'inactive') recorder.stop(); }
          catch (error) { finish(error); }
        });
      }

      this.isRecording = false;
      if (this.timerInterval) { clearInterval(this.timerInterval); this.timerInterval = null; }
      if (this.startBtn) this.startBtn.style.display = 'block';
      if (this.stopBtn) this.stopBtn.style.display = 'none';
      if (!this.recordedChunks.length) return false;
      if (this.statusDisplay) {
        this.statusDisplay.textContent = '⏳ Processing recording...';
        this.statusDisplay.style.background = 'rgba(59, 130, 246, 0.1)';
        this.statusDisplay.style.color = '#3b82f6';
      }
      return await this.saveRecordingToLibrary();
    })().catch((err) => {
      console.error('[Recording] Finalize error:', err);
      this.showStatus('Could not finish saving this recording. It may not be available in the library.', 'error');
      return false;
    }).finally(() => {
      this._savePromise = null;
      this._stopPromise = null;
    });
    return this._savePromise;
  }

  saveRecordingToLibrary() {
    if (this.recordedChunks.length === 0) {
      this.showStatus('❌ No audio recorded. Try recording again.', 'error');
      return Promise.resolve(false);
    }

    try {
      const mimeType = this.getOptimalMimeType();
      const blob = new Blob(this.recordedChunks, { type: mimeType });
      
      if (blob.size < 1000) {
        this.showStatus('❌ Recording too short. Try again.', 'error');
        this.recordedChunks = [];
        return Promise.resolve(false);
      }

      // Determine file extension
      const fileExtension = mimeType.includes('webm') ? 'webm' : 'mp4';
      
      // Create descriptive filename
      const now = new Date();
      const dateStr = now.toLocaleDateString('en-NG').replace(/\//g, '-');
      const timeStr = now.toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' }).replace(/:/g, '-');
      const filename = `Lecture-${dateStr}-${timeStr}.${fileExtension}`;

      const room = window.ListeningScreen && window.ListeningScreen.roomData || {};
      const user = window.LectureCastFirebase && window.LectureCastFirebase.auth && window.LectureCastFirebase.auth.currentUser;
      let demoUser = null;
      try { demoUser = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null'); } catch (e) {}
      const durationSeconds = this.startTime ? Math.max(0, Math.round((Date.now() - this.startTime) / 1000)) : 0;
      const save = window.LectureCastDownloads && window.LectureCastDownloads.saveRecording;
      if (!save) throw new Error('LectureCast offline library is unavailable');

      return save(blob, {
        title: `${room.courseCode || 'Lecture'} recording`,
        filename: filename,
        roomId: window.ListeningScreen && window.ListeningScreen.roomId || null,
        courseCode: room.courseCode || '',
        courseTitle: room.courseTitle || '',
        lecturerName: room.lecturerName || 'Lecturer',
        studentName: (demoUser && (demoUser.fullName || demoUser.displayName)) || (user && user.displayName) || 'Student',
        attendanceAt: window.ListeningScreen && window.ListeningScreen._joinedAtMs || this.startTime || now.getTime(),
        recordedAt: now.getTime(),
        durationSeconds: durationSeconds
      }).then(() => {
        this.recordedChunks = [];
        this.timerDisplay.textContent = '00:00';
        const sizeMB = (blob.size / 1024 / 1024).toFixed(2);
        console.log('[Recording] Saved inside LectureCast:', filename, 'Size:', sizeMB + 'MB');
        this.showStatus(`✅ Saved in LectureCast for offline playback (${sizeMB}MB)`, 'success');
      }).catch((err) => {
        console.error('[Recording] Library save error:', err);
        this.showStatus('Could not save this recording in LectureCast. Please try again.', 'error');
        throw err;
      });
    } catch (err) {
      console.error('[Recording] Save error:', err);
      this.showStatus('Error saving recording: ' + err.message, 'error');
      return Promise.reject(err);
    }
  }

  startTimer() {
    this.timerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - this.startTime) / 1000);
      const minutes = Math.floor(elapsed / 60);
      const seconds = elapsed % 60;
      this.timerDisplay.textContent = 
        `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }, 1000);
  }

  getOptimalMimeType() {
    // Prefer WebM with Opus codec
    if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
      return 'audio/webm;codecs=opus';
    }
    if (MediaRecorder.isTypeSupported('audio/webm')) {
      return 'audio/webm';
    }
    // Fallback to MP4
    if (MediaRecorder.isTypeSupported('audio/mp4')) {
      return 'audio/mp4';
    }
    // Last resort
    return '';
  }

  showStatus(message, type = 'info') {
    if (!this.statusDisplay) return;
    
    this.statusDisplay.textContent = message;
    this.statusDisplay.style.display = 'block';
    
    if (type === 'error') {
      this.statusDisplay.style.background = 'rgba(239, 68, 68, 0.1)';
      this.statusDisplay.style.color = '#ef4444';
    } else if (type === 'success') {
      this.statusDisplay.style.background = 'rgba(34, 197, 94, 0.1)';
      this.statusDisplay.style.color = '#22c55e';
    }

    // Auto-hide success messages after 4 seconds
    if (type === 'success') {
      setTimeout(() => {
        this.statusDisplay.style.display = 'none';
      }, 4000);
    }
  }
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  window.lectureRecorder = new LectureRecorder();
});
