# backend/api/ai.py
from flask import Blueprint, request, jsonify
from functools import wraps
import firebase_admin
from firebase_admin import auth
from services.groq import GroqService
from services.lecture_context import LectureContextService
from services.validators import validate_transcript, validate_question
from utils.errors import APIError, AuthError, ValidationError
from utils.logger import logger
from config import Config

ai_bp = Blueprint('ai', __name__, url_prefix='/api/ai')

# Initialize services
groq_service = GroqService(Config.GROQ_API_KEY)
context_service = LectureContextService()

# Auth decorator
def require_auth(f):
    """Verify Firebase token"""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer '):
            raise AuthError('Missing authorization token')
        
        token = auth_header.split(' ')[1]
        try:
            decoded_token = auth.verify_id_token(token)
            request.user_id = decoded_token['uid']
            request.email = decoded_token['email']
        except Exception as e:
            logger.error(f"Auth error: {str(e)}")
            raise AuthError(f'Invalid token')
        
        return f(*args, **kwargs)
    return decorated_function

# ============ ENDPOINTS ============

@ai_bp.route('/summarize', methods=['POST'])
@require_auth
def summarize_lecture():
    """Summarize lecture"""
    try:
        data = request.get_json()
        
        transcript = data.get('transcript', '').strip()
        lecture_id = data.get('lecture_id', '').strip()
        existing_context = data.get('existing_context', '')
        
        if not transcript or len(transcript) < 10:
            raise ValidationError('Transcript must be at least 10 characters')
        if not lecture_id:
            raise ValidationError('lecture_id is required')
        
        previous_summary = existing_context or context_service.get_lecture_summary(lecture_id)
        
        summary = groq_service.summarize_lecture(
            transcript=transcript,
            previous_context=previous_summary
        )
        
        context_service.store_summary(lecture_id, summary, request.user_id)
        
        logger.info(f"Summarized lecture {lecture_id}")
        
        return jsonify({
            'status': 'success',
            'summary': summary
        }), 200
        
    except ValidationError as e:
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        logger.error(f"Error: {str(e)}")
        return jsonify({'error': 'Failed to summarize lecture. Please try again.'}), 500

@ai_bp.route('/ask-question', methods=['POST'])
@require_auth
def ask_question():
    """Answer student question"""
    try:
        data = request.get_json()
        if data is None:
            raise ValidationError('Request body must be valid JSON')
        
        question = data.get('question', '').strip()
        lecture_id = data.get('lecture_id', '').strip()
        lecture_transcript = data.get('lecture_transcript', '').strip()
        previous_answers = data.get('previous_answers', [])
        
        validate_question(question)
        if not lecture_id:
            raise ValidationError('lecture_id is required')
        
        # If no transcript provided, try to get from stored context
        if not lecture_transcript:
            lecture_context = context_service.get_full_context(lecture_id)
            lecture_transcript = lecture_context.get('transcript', '') if lecture_context else ''
            if not lecture_transcript:
                raise ValidationError('No transcript available for this lecture. Please provide lecture_transcript or ensure transcript was captured during the lecture.')
        else:
            lecture_context = context_service.get_full_context(lecture_id)
        
        response = groq_service.answer_question(
            question=question,
            lecture_transcript=lecture_transcript,
            lecture_context=lecture_context,
            previous_qa=previous_answers
        )
        
        context_service.store_qa(lecture_id, question, response, request.user_id)
        
        logger.info(f"Answered question for lecture {lecture_id}")
        
        return jsonify({
            'status': 'success',
            'answer': response
        }), 200
        
    except ValidationError as e:
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        logger.error(f"Error: {str(e)}")
        return jsonify({'error': 'Failed to answer question. Please try again.'}), 500

@ai_bp.route('/generate-notes', methods=['POST'])
@require_auth
def generate_notes():
    """Generate notes"""
    try:
        data = request.get_json()
        
        transcript = data.get('transcript', '').strip()
        lecture_id = data.get('lecture_id', '').strip()
        title = data.get('title', '').strip()
        
        if not transcript or len(transcript) < 20:
            raise ValidationError('Transcript must be at least 20 characters')
        if not lecture_id:
            raise ValidationError('lecture_id is required')
        if not title:
            raise ValidationError('title is required')
        
        notes = groq_service.generate_notes(
            transcript=transcript,
            title=title
        )
        
        context_service.store_notes(lecture_id, notes, request.user_id)
        
        logger.info(f"Generated notes for lecture {lecture_id}")
        
        return jsonify({
            'status': 'success',
            'notes': notes
        }), 200
        
    except ValidationError as e:
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        logger.error(f"Error: {str(e)}")
        return jsonify({'error': 'Failed to generate notes. Please try again.'}), 500

@ai_bp.route('/transcript-chunk', methods=['POST'])
@require_auth
def store_transcript_chunk():
    """Store transcript chunk"""
    try:
        data = request.get_json()
        
        lecture_id = data.get('lecture_id', '').strip()
        text = data.get('text', '').strip()
        timestamp = data.get('timestamp', 0)
        
        if not lecture_id or not text:
            raise ValidationError('lecture_id and text are required')
        
        context_service.add_transcript_chunk(lecture_id, text, timestamp)
        
        return jsonify({
            'status': 'success',
            'message': 'Transcript chunk stored'
        }), 200
        
    except ValidationError as e:
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        logger.error(f"Error: {str(e)}")
        return jsonify({'error': 'Failed to store transcript chunk'}), 500

@ai_bp.route('/lecture-context/<lecture_id>', methods=['GET'])
@require_auth
def get_lecture_context(lecture_id):
    """Get lecture context"""
    try:
        context = context_service.get_full_context(lecture_id)
        return jsonify({
            'status': 'success',
            'context': context
        }), 200
    except Exception as e:
        logger.error(f"Error: {str(e)}")
        return jsonify({'error': 'Failed to fetch context'}), 500

# Error handlers
@ai_bp.errorhandler(ValidationError)
def handle_validation_error(e):
    return jsonify({'error': str(e)}), 400

@ai_bp.errorhandler(AuthError)
def handle_auth_error(e):
    return jsonify({'error': str(e)}), 401
