// frontend/js/ai-assistant.js
class AIAssistant {
    constructor() {
        this.apiBaseUrl = '/api/ai';
        this.lectureId = null;
        this.authToken = null;
        this.isProcessing = false;
        this.init();
    }
    
    async init() {
        await this._freshToken();
    }

    // Login tokens expire after about an hour, so get a fresh one before every request
    async _freshToken() {
        try {
            const user = firebase.auth().currentUser;
            if (user) {
                this.authToken = await user.getIdToken();
            }
        } catch (e) {
            console.warn('[AI] could not refresh login token:', e);
        }
        return this.authToken;
    }
    
    async summarizeLecture(transcript, context = null) {
        // Backend will fetch transcript from Firebase if needed, so we don't force the local transcript
        
        if (this.isProcessing) return;
        this.isProcessing = true;
        
        try {
            await this._freshToken();
            const response = await fetch(`${this.apiBaseUrl}/summarize`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    lecture_id: this.lectureId,
                    transcript: transcript || '',
                    existing_context: context
                })
            });
            
            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.error || 'Failed to summarize');
            }
            
            const data = await response.json();
            document.dispatchEvent(new CustomEvent('summaryReady', {
                detail: data.summary
            }));
            
            return data.summary;
        } catch (error) {
            throw new Error(error.message);
        } finally {
            this.isProcessing = false;
        }
    }
    
    async askQuestion(question) {
        if (!question || question.length < 3) {
            throw new Error('Question too short');
        }
        
        if (this.isProcessing) return;
        this.isProcessing = true;
        
        try {
            await this._freshToken();
            const response = await fetch(`${this.apiBaseUrl}/ask-question`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    lecture_id: this.lectureId,
                    question: question,
                    lecture_transcript: speechToText.transcript || ''
                })
            });
            
            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.error || 'Failed to answer');
            }
            
            const data = await response.json();
            return data.answer;
        } catch (error) {
            throw new Error(error.message);
        } finally {
            this.isProcessing = false;
        }
    }
    
    async generateNotes(transcript, title) {
        // Backend will fetch transcript from Firebase if needed, so we don't force the local transcript
        
        if (this.isProcessing) return;
        this.isProcessing = true;
        
        try {
            await this._freshToken();
            const response = await fetch(`${this.apiBaseUrl}/generate-notes`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    lecture_id: this.lectureId,
                    transcript: transcript || '',
                    title: title
                })
            });
            
            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.error || 'Failed to generate notes');
            }
            
            const data = await response.json();
            document.dispatchEvent(new CustomEvent('notesReady', {
                detail: data.notes
            }));
            
            return data.notes;
        } catch (error) {
            throw new Error(error.message);
        } finally {
            this.isProcessing = false;
        }
    }
    
    async storeTranscriptChunk(text, timestamp) {
        if (!this.lectureId) {
            console.warn('Cannot store transcript chunk: No lectureId set');
            return;
        }
        try {
            // Refresh token if needed
            const user = firebase.auth().currentUser;
            if (user) {
                this.authToken = await user.getIdToken();
            }

            await fetch(`${this.apiBaseUrl}/transcript-chunk`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    lecture_id: this.lectureId,
                    chunk: text,
                    timestamp: timestamp
                })
            });
        } catch (error) {
            console.error('Error storing chunk:', error);
        }
    }
}

let aiAssistant;
document.addEventListener('DOMContentLoaded', () => {
    aiAssistant = new AIAssistant();
});
