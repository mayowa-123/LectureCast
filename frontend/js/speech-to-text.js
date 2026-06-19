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
                } else {
                    this.interimTranscript += transcript;
                }
            }
            
            this.updateDisplay();
        };
        
        this.recognition.onerror = (event) => {
            console.error('Speech error:', event.error);
        };
        
        this.recognition.onend = () => {
            console.log('Listening stopped');
            this.isListening = false;
        };
    }
    
    async startListening(lectureId) {
        if (!this.supported) {
            alert('Speech Recognition not supported. Use Chrome or Edge.');
            return false;
        }
        
        if (this.isListening) return false;
        
        try {
            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            });
            
            this.lectureId = lectureId;
            this.transcript = '';
            this.interimTranscript = '';
            
            this.recognition.start();
            return true;
        } catch (error) {
            console.error('Microphone error:', error);
            alert('Microphone access denied');
            return false;
        }
    }
    
    stopListening() {
        if (!this.isListening) return;
        this.recognition.stop();
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach(track => track.stop());
        }
    }
    
    updateDisplay() {
        const display = document.getElementById('transcript-display');
        if (!display) return;
        
        const html = `
            <div>
                <div style="color: #333; margin-bottom: 10px;">${this.transcript}</div>
                ${this.interimTranscript ? `<div class="interim-text">${this.interimTranscript}</div>` : ''}
            </div>
        `;
        display.innerHTML = html;
    }
}

let speechToText;
document.addEventListener('DOMContentLoaded', () => {
    speechToText = new SpeechToText();
});
