# backend/services/lecture_context.py
from firebase_admin import db
from datetime import datetime
from utils.logger import logger
from utils.errors import APIError
import json

class LectureContextService:
    """Manages lecture data in Firebase"""
    
    def __init__(self):
        self.db = db.reference()
    
    def add_transcript_chunk(self, lecture_id, text, timestamp):
        """Store transcript chunk"""
        try:
            chunk_data = {
                "text": text,
                "timestamp": timestamp,
                "added_at": datetime.now().isoformat()
            }
            
            lecture_ref = self.db.child("lectures").child(lecture_id)
            chunks_ref = lecture_ref.child("transcript_chunks")
            
            try:
                existing = chunks_ref.get().val()
                if existing is None:
                    existing = []
                elif not isinstance(existing, list):
                    existing = [existing]
            except:
                existing = []
            
            existing.append(chunk_data)
            chunks_ref.set(existing)
            logger.info(f"Stored chunk for {lecture_id}")
            return True
        except Exception as e:
            logger.error(f"Error storing chunk: {str(e)}")
            raise APIError(f"Failed to store transcript chunk")
    
    def get_full_transcript(self, lecture_id):
        """Get complete transcript from Firebase (handles lists or dicts)"""
        try:
            chunks_ref = self.db.child("lectures").child(lecture_id).child("transcript_chunks")
            chunks_data = chunks_ref.get().val()
            
            if not chunks_data:
                logger.warning(f"No transcript chunks found for lecture {lecture_id}")
                return ""
            
            # If Firebase returns a dict (common when keys are numeric strings), convert to list
            if isinstance(chunks_data, dict):
                # Sort by key if they are timestamps or indices
                sorted_keys = sorted(chunks_data.keys())
                chunks_list = [chunks_data[k] for k in sorted_keys]
            elif isinstance(chunks_data, list):
                chunks_list = chunks_data
            else:
                chunks_list = [chunks_data]
            
            # Extract text from each chunk (handles chunks being strings or dicts)
            texts = []
            for chunk in chunks_list:
                if isinstance(chunk, dict):
                    texts.append(chunk.get("text") or chunk.get("chunk") or "")
                elif isinstance(chunk, str):
                    texts.append(chunk)
            
            transcript = " ".join([t for t in texts if t]).strip()
            logger.info(f"Retrieved full transcript for {lecture_id}: {len(transcript)} chars")
            return transcript
        except Exception as e:
            logger.error(f"Error retrieving transcript for {lecture_id}: {str(e)}")
            return ""
    
    def store_summary(self, lecture_id, summary, user_id=None):
        """Store summary"""
        try:
            summary_data = {
                **summary,
                "generated_by": user_id,
                "generated_at": datetime.now().isoformat()
            }
            self.db.child("lectures").child(lecture_id).child("summary").set(summary_data)
            logger.info(f"Stored summary for {lecture_id}")
            return True
        except Exception as e:
            logger.error(f"Error storing summary: {str(e)}")
            raise APIError("Failed to store summary")
    
    def get_lecture_summary(self, lecture_id):
        """Get stored summary"""
        try:
            summary_ref = self.db.child("lectures").child(lecture_id).child("summary")
            return summary_ref.get().val()
        except:
            return None
    
    def store_notes(self, lecture_id, notes, user_id=None):
        """Store notes"""
        try:
            notes_data = {
                "content": notes,
                "generated_by": user_id,
                "generated_at": datetime.now().isoformat()
            }
            self.db.child("lectures").child(lecture_id).child("notes").set(notes_data)
            logger.info(f"Stored notes for {lecture_id}")
            return True
        except Exception as e:
            logger.error(f"Error storing notes: {str(e)}")
            raise APIError("Failed to store notes")
    
    def get_notes(self, lecture_id):
        """Get stored notes"""
        try:
            notes_ref = self.db.child("lectures").child(lecture_id).child("notes")
            return notes_ref.get().val()
        except:
            return None
    
    def store_qa(self, lecture_id, question, answer_response, user_id=None):
        """Store Q&A"""
        try:
            qa_entry = {
                "question": question,
                "answer": answer_response.get("answer"),
                "confidence": answer_response.get("confidence", 0),
                "asked_by": user_id,
                "asked_at": datetime.now().isoformat()
            }
            
            try:
                qa_ref = self.db.child("lectures").child(lecture_id).child("qa_history")
                existing = qa_ref.get().val()
                if existing is None:
                    existing = []
                elif not isinstance(existing, list):
                    existing = [existing]
            except:
                existing = []
            
            existing.append(qa_entry)
            qa_ref.set(existing)
            logger.info(f"Stored Q&A for {lecture_id}")
            return True
        except Exception as e:
            logger.error(f"Error storing Q&A: {str(e)}")
            raise APIError("Failed to store Q&A")
    
    def get_qa_history(self, lecture_id):
        """Get Q&A history"""
        try:
            qa_ref = self.db.child("lectures").child(lecture_id).child("qa_history")
            qa_data = qa_ref.get().val()
            return qa_data if qa_data else []
        except:
            return []
    
    def get_full_context(self, lecture_id):
        """Get all lecture context"""
        try:
            context = {
                "lecture_id": lecture_id,
                "summary": self.get_lecture_summary(lecture_id),
                "notes": self.get_notes(lecture_id),
                "qa_history": self.get_qa_history(lecture_id),
                "transcript": self.get_full_transcript(lecture_id)
            }
            logger.info(f"Retrieved context for {lecture_id}")
            return context
        except Exception as e:
            logger.error(f"Error retrieving context: {str(e)}")
            raise APIError("Failed to retrieve lecture context")
    
    def create_lecture(self, lecture_id, title, lecturer_id):
        """Create new lecture"""
        try:
            lecture_data = {
                "title": title,
                "lecturer_id": lecturer_id,
                "created_at": datetime.now().isoformat(),
                "transcript_chunks": [],
                "summary": None,
                "notes": None,
                "qa_history": []
            }
            self.db.child("lectures").child(lecture_id).set(lecture_data)
            logger.info(f"Created lecture: {lecture_id}")
            return True
        except Exception as e:
            logger.error(f"Error creating lecture: {str(e)}")
            raise APIError("Failed to create lecture")
