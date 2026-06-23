// LectureCast Recording Module
// Captures lecture audio stream and saves directly to phone
// Works with existing Listener WebRTC stream - NO modifications needed

class LectureRecorder {
  constructor() {
    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.isRecording = false;
    this.startTime = null;
    this.timerInterval = null;
    this.audioStream = null;
    this.listeningStarted = false;
    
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
    this.startBtn.addEventListener('click', () => this.startRecording());
    this.stopBtn.addEventListener('click', () => this.stopRecording());
    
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

  // Monitor for Listener stream becoming available
  monitorListenerStream() {
    const checkInterval = setInterval(() => {
      // Check if Listener exists and has a remote audio stream
      if (window.Listener && window.Listener.remoteAudio && window.Listener.remoteAudio.srcObject) {
        this.audioStream = window.Listener.remoteAudio.srcObject;
        console.log('[Recording] Lecture stream detected and ready');
        clearInterval(checkInterval);
      }
    }, 500);
    
    // Stop checking after 30 seconds
    setTimeout(() => clearInterval(checkInterval), 30000);
  }

  async startRecording() {
    try {
      // Check if stream is available
      if (!this.audioStream) {
        // Try one more time to get the stream
        if (window.Listener && window.Listener.remoteAudio && window.Listener.remoteAudio.srcObject) {
          this.audioStream = window.Listener.remoteAudio.srcObject;
        }
      }

      if (!this.audioStream) {
        this.showStatus('Lecture stream not ready. Please ensure lecture is playing.', 'error');
        return;
      }

      this.recordedChunks = [];

      // Determine best MIME type
      const mimeType = this.getOptimalMimeType();
      
      // Create MediaRecorder with the lecture stream
      this.mediaRecorder = new MediaRecorder(this.audioStream, { mimeType });

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      this.mediaRecorder.onerror = (event) => {
        console.error('[Recording] Recorder error:', event.error);
        this.showStatus('Recording error: ' + event.error, 'error');
      };

      this.mediaRecorder.start();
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

      console.log('[Recording] Started recording lecture');

    } catch (err) {
      console.error('[Recording] Start error:', err);
      this.showStatus('Could not start recording: ' + err.message, 'error');
    }
  }

  stopRecording() {
    if (!this.mediaRecorder || !this.isRecording) return;

    this.mediaRecorder.stop();
    this.isRecording = false;

    // Clear timer
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
    }

    // Update UI
    this.startBtn.style.display = 'block';
    this.stopBtn.style.display = 'none';
    this.statusDisplay.textContent = '⏳ Processing recording...';
    this.statusDisplay.style.background = 'rgba(59, 130, 246, 0.1)';
    this.statusDisplay.style.color = '#3b82f6';

    // Save file after chunks are processed
    setTimeout(() => {
      this.saveRecordingToPhone();
    }, 300);
  }

  saveRecordingToPhone() {
    if (this.recordedChunks.length === 0) {
      this.showStatus('No audio recorded', 'error');
      return;
    }

    try {
      const mimeType = this.getOptimalMimeType();
      const blob = new Blob(this.recordedChunks, { type: mimeType });
      
      // Determine file extension
      const fileExtension = mimeType.includes('webm') ? 'webm' : 'mp4';
      
      // Create descriptive filename
      const now = new Date();
      const dateStr = now.toLocaleDateString('en-NG').replace(/\//g, '-');
      const timeStr = now.toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' }).replace(/:/g, '-');
      const filename = `Lecture-${dateStr}-${timeStr}.${fileExtension}`;

      // Create download link
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      // Reset
      this.recordedChunks = [];
      this.timerDisplay.textContent = '00:00';
      
      console.log('[Recording] Saved:', filename, 'Size:', (blob.size / 1024 / 1024).toFixed(2) + 'MB');
      this.showStatus(`✓ Recording saved: ${filename}`, 'success');
    } catch (err) {
      console.error('[Recording] Save error:', err);
      this.showStatus('Error saving recording: ' + err.message, 'error');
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
    // Prefer WebM
    if (MediaRecorder.isTypeSupported('audio/webm')) {
      return 'audio/webm';
    }
    // Fallback to MP4
    if (MediaRecorder.isTypeSupported('audio/mp4')) {
      return 'audio/mp4';
    }
    // Last resort
    return 'audio/webm;codecs=opus';
  }

  showStatus(message, type = 'info') {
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
