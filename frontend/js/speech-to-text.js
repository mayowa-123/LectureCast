// frontend/js/speech-to-text.js
class SpeechToText {
    constructor() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        
        if (!SpeechRecognition) {
            console.error('Speech Recognition not supported');
            this.supported = false;
            return;
        }
        
        this.recognition = new SpeechRecognition();
        this.supported = true;
        this.isListening = false;
        this.transcript = '';
        this.interimTranscript = '';
        this.lectureId = null;
        this.authToken = null;
        this.lastChunkTime = 0;
        this.chunkPersistInterval = 5000; // Persist every 5 seconds
        
        this.recognition.continuous = true;
        this.recognition.interimResults = true;
        this.recognition.language = 'en-NG';
        
        this.setupHandlers();
    }
    
    setupHandlers() {
        this.recognition.onstart = () => {
            console.log('Listening started');
            this.isListening = true;
        };
        
        this.recognition.onresult = (event) => {
            this.interimTranscript = '';
            
            for (let i = event.resultIndex; i < event.results.length; i++) {
                const transcript = event.results[i][0].transcript;
                
                if (event.results[i].isFinal) {
                    this.transcript += transcript + ' ';
                    // Persist final transcript chunks to backend
                    this.persistTranscriptChunk(transcript);
                } else {
                    this.interimTranscript += transcript;
                }
            }
            
            this.updateDisplay();
        };
        
        this.recognition.onerror = (event) => {
            console.error('Speech error:', event.error);
            // Auto-restart on mobile network errors
            if (event.error === 'network' && this.isListening && this.lectureId) {
                console.log('Network error detected. Restarting speech recognition...');
                setTimeout(() => {
                    if (this.isListening) {
                        try {
                            this.recognition.start();
                        } catch (e) {
                            console.error('Failed to restart after network error:', e);
                        }
                    }
                }, 1000);
            }
        };
        
        this.recognition.onend = () => {
            console.log('Listening stopped');
            this.isListening = false;
            // Auto-restart if still supposed to be listening (mobile resilience)
            if (this.lectureId && this.mediaStream) {
                console.log('Speech recognition ended. Attempting to restart...');
                setTimeout(() => {
                    if (this.lectureId && this.mediaStream) {
                        try {
                            this.recognition.start();
                            this.isListening = true;
                        } catch (e) {
                            console.error('Failed to restart speech recognition:', e);
                        }
                    }
                }, 500);
            }
        };
    }
    
    async persistTranscriptChunk(text) {
        if (!this.lectureId || !text.trim()) {
            return;
        }
        
        const now = Date.now();
        // Throttle persistence to avoid too many requests
        if (now - this.lastChunkTime < 2000) {
            return;
        }
        this.lastChunkTime = now;
        
        try {
            // Use AIAssistant to store chunk if available, otherwise fallback to direct fetch
            if (window.aiAssistant) {
                await window.aiAssistant.storeTranscriptChunk(text.trim(), now);
            } else {
                const response = await fetch('/api/ai/transcript-chunk', {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${this.authToken}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        lecture_id: this.lectureId,
                        chunk: text.trim(),
                        timestamp: now
                    })
                });
                
                if (!response.ok) {
                    console.warn('Failed to persist transcript chunk:', response.status);
                }
            }
        } catch (error) {
            console.error('Error persisting transcript chunk:', error);
        }
    }
    
    async startListening(lectureId, existingStream = null) {
        if (!this.supported) {
            alert('Speech Recognition not supported. Use Chrome or Edge.');
            return false;
        }
        
        if (this.isListening) return false;
        
        try {
            // Get auth token from Firebase
            if (window.LectureCastFirebase && window.LectureCastFirebase.auth.currentUser) {
                this.authToken = await window.LectureCastFirebase.auth.currentUser.getIdToken();
            }
            
            if (existingStream) {
                console.log('[STT] Using existing stream provided by Broadcaster');
                this.mediaStream = existingStream;
                this._isExternalStream = true;
            } else {
                console.log('[STT] Requesting new microphone stream');
                this.mediaStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true
                    }
                });
                this._isExternalStream = false;
            }
            
            this.lectureId = lectureId;
            this.transcript = '';
            this.interimTranscript = '';
            this.lastChunkTime = 0;
            
            this.recognition.start();
            return true;
        } catch (error) {
            console.error('Microphone error:', error);
            if (!existingStream) {
                alert('Microphone access denied. Please allow microphone access to use speech recognition.');
            }
            return false;
        }
    }
    
    stopListening() {
        if (!this.isListening) return;
        this.lectureId = null;
        this.recognition.stop();
        // Only stop the stream if we created it ourselves
        if (this.mediaStream && !this._isExternalStream) {
            this.mediaStream.getTracks().forEach(track => track.stop());
        }
        this.mediaStream = null;
    }
    
    updateDisplay() {
        const display = document.getElementById('transcript-display');
        if (display) {
            const html = `
                <div>
                    <div style="color: #333; margin-bottom: 10px;">${this.transcript}</div>
                    ${this.interimTranscript ? `<div class="interim-text">${this.interimTranscript}</div>` : ''}
                </div>
            `;
            display.innerHTML = html;
        }

        // Also update the notes textarea if it's empty or the user hasn't typed much
        const notesTextarea = document.getElementById('notesTextarea');
        if (notesTextarea && (!notesTextarea.value || notesTextarea.value.length < 10)) {
            // We don't want to overwrite user typing, but providing a live transcript preview can be helpful
            // However, for now, let's just keep the transcript in the background for AI processing
        }
    }
}

let speechToText;
document.addEventListener('DOMContentLoaded', () => {
    speechToText = new SpeechToText();
});
