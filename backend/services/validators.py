# backend/services/validators.py
from utils.errors import ValidationError

def validate_transcript(transcript):
    """Validate transcript"""
    if not transcript or not isinstance(transcript, str):
        raise ValidationError("No lecture speech has been captured yet. Keep speaking for 20-30 seconds, then try again.")
    if len(transcript) < 10:
        raise ValidationError("Transcript not available yet. Please speak more to generate content!")
    if len(transcript) > 50000:
        raise ValidationError("Transcript exceeds maximum length")
    return True

def validate_question(question):
    """Validate question"""
    if not question or not isinstance(question, str):
        raise ValidationError("Question must be a non-empty string")
    if len(question) < 3:
        raise ValidationError("Question must be at least 3 characters")
    if len(question) > 500:
        raise ValidationError("Question exceeds maximum length")
    if question.count(" ") == 0 or len(question.split()) < 2:
        raise ValidationError("Question must contain at least 2 words")
    return True

def validate_lecture_id(lecture_id):
    """Validate lecture ID"""
    if not lecture_id or not isinstance(lecture_id, str):
        raise ValidationError("lecture_id must be a non-empty string")
    if len(lecture_id) < 5:
        raise ValidationError("lecture_id is invalid")
    return True

def validate_title(title):
    """Validate title"""
    if not title or not isinstance(title, str):
        raise ValidationError("Title must be a non-empty string")
    if len(title) < 3:
        raise ValidationError("Title must be at least 3 characters")
    if len(title) > 200:
        raise ValidationError("Title exceeds maximum length")
    return True
