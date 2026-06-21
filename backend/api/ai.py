from flask import Blueprint, request, jsonify
import sys
import os

# Fix import paths for Vercel
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    from services.groq import GroqService
    from services.lecture_context import LectureContextService
    from services.validators import validate_transcript, validate_question, validate_lecture_id
    from utils.errors import APIError, ValidationError, GroqError
    from utils.logger import logger
    from config import Config
except ImportError as e:
    print(f"Import error: {e}")
    # Fallback for Vercel
    from backend.services.groq import GroqService
    from backend.services.lecture_context import LectureContextService
    from backend.services.validators import validate_transcript, validate_question, validate_lecture_id
    from backend.utils.errors import APIError, ValidationError, GroqError
    from backend.utils.logger import logger
    from backend.config import Config

ai_bp = Blueprint('ai', __name__, url_prefix='/api/ai')

# Global service instances
_groq_service = None
_context_service = None

def get_groq_service():
    """Lazy initialize GroqService."""
    global _groq_service
    if _groq_service is None:
        try:
            if not Config.GROQ_API_KEY:
                logger.error("GROQ_API_KEY is missing in Config")
                return None
            _groq_service = GroqService(Config.GROQ_API_KEY)
            logger.info("✅ GroqService initialized")
        except Exception as e:
            logger.error(f"Failed to initialize GroqService: {e}")
    return _groq_service

def get_context_service():
    """Lazy initialize LectureContextService."""
    global _context_service
    if _context_service is None:
        try:
            _context_service = LectureContextService()
            logger.info("✅ LectureContextService initialized")
        except Exception as e:
            logger.error(f"Failed to initialize LectureContextService: {e}")
    return _context_service

def require_auth(f):
    """Decorator to require Firebase auth token."""
    def decorated_function(*args, **kwargs):
        auth_header = request.headers.get('Authorization', '')
        if not auth_header.startswith('Bearer '):
            return jsonify({'error': 'Missing or invalid authorization token'}), 401
        return f(*args, **kwargs)
    decorated_function.__name__ = f.__name__
    return decorated_function

@ai_bp.route('/summarize', methods=['POST'])
@require_auth
def summarize():
    """Summarize lecture transcript."""
    try:
        groq_service = get_groq_service()
        if not groq_service:
            return jsonify({'error': 'AI service not initialized'}), 503
            
        data = request.get_json()
        transcript = data.get('transcript', '').strip()
        lecture_id = data.get('lecture_id')
        
        # If transcript is missing, try to get it from Firebase
        context_service = get_context_service()
        if not transcript and lecture_id and context_service:
            logger.info(f"Transcript missing in request, fetching from Firebase for {lecture_id}")
            transcript = context_service.get_full_transcript(lecture_id)
        
        # Validate inputs
        validate_transcript(transcript)
        if lecture_id:
            validate_lecture_id(lecture_id)
        
        logger.info(f"Summarizing lecture {lecture_id}: {len(transcript)} chars")
        
        # Call Groq API
        summary = groq_service.summarize_lecture(transcript)
        
        # Store in Firebase if lecture_id provided
        context_service = get_context_service()
        if lecture_id and context_service:
            context_service.store_summary(lecture_id, summary)
            logger.info(f"Stored summary for lecture {lecture_id}")
        
        return jsonify({
            'success': True,
            'summary': summary,
            'lecture_id': lecture_id
        }), 200
        
    except ValidationError as e:
        logger.warning(f"Validation error: {str(e)}")
        return jsonify({'error': str(e)}), 400
    except GroqError as e:
        logger.error(f"Groq API error: {str(e)}")
        return jsonify({'error': f'AI service error: {str(e)}'}), 503
    except Exception as e:
        logger.error(f"Summarize error: {str(e)}")
        return jsonify({'error': 'Internal server error', 'detail': str(e)}), 500

@ai_bp.route('/ask-question', methods=['POST'])
@require_auth
def ask_question():
    """Answer student question."""
    try:
        groq_service = get_groq_service()
        if not groq_service:
            return jsonify({'error': 'AI service not initialized'}), 503
            
        data = request.get_json()
        question = data.get('question', '').strip()
        lecture_id = data.get('lecture_id')
        
        # Validate inputs
        validate_question(question)
        if lecture_id:
            validate_lecture_id(lecture_id)
        
        logger.info(f"Answering question for lecture {lecture_id}")
        
        # Get lecture context if available
        lecture_context = None
        context_service = get_context_service()
        if lecture_id and context_service:
            lecture_context = context_service.get_full_context(lecture_id)
        
        # Call Groq API
        answer = groq_service.answer_question(question, lecture_context)
        
        # Store Q&A in Firebase if lecture_id provided
        context_service = get_context_service()
        if lecture_id and context_service:
            context_service.store_qa(lecture_id, question, answer)
            logger.info(f"Stored Q&A for lecture {lecture_id}")
        
        return jsonify({
            'success': True,
            'question': question,
            'answer': answer,
            'lecture_id': lecture_id
        }), 200
        
    except ValidationError as e:
        logger.warning(f"Validation error: {str(e)}")
        return jsonify({'error': str(e)}), 400
    except GroqError as e:
        logger.error(f"Groq API error: {str(e)}")
        return jsonify({'error': f'AI service error: {str(e)}'}), 503
    except Exception as e:
        logger.error(f"Ask question error: {str(e)}")
        return jsonify({'error': 'Internal server error', 'detail': str(e)}), 500

@ai_bp.route('/generate-notes', methods=['POST'])
@require_auth
def generate_notes():
    """Generate study notes from transcript."""
    try:
        groq_service = get_groq_service()
        if not groq_service:
            return jsonify({'error': 'AI service not initialized'}), 503
            
        data = request.get_json()
        transcript = data.get('transcript', '').strip()
        lecture_id = data.get('lecture_id')
        
        # If transcript is missing, try to get it from Firebase
        context_service = get_context_service()
        if not transcript and lecture_id and context_service:
            logger.info(f"Transcript missing in request, fetching from Firebase for {lecture_id}")
            transcript = context_service.get_full_transcript(lecture_id)
        
        # Validate inputs
        validate_transcript(transcript)
        if lecture_id:
            validate_lecture_id(lecture_id)
        
        logger.info(f"Generating notes for lecture {lecture_id}: {len(transcript)} chars")
        
        # Call Groq API
        notes = groq_service.generate_notes(transcript)
        
        # Store notes in Firebase if lecture_id provided
        context_service = get_context_service()
        if lecture_id and context_service:
            context_service.store_notes(lecture_id, notes)
            logger.info(f"Stored notes for lecture {lecture_id}")
        
        return jsonify({
            'success': True,
            'notes': notes,
            'lecture_id': lecture_id
        }), 200
        
    except ValidationError as e:
        logger.warning(f"Validation error: {str(e)}")
        return jsonify({'error': str(e)}), 400
    except GroqError as e:
        logger.error(f"Groq API error: {str(e)}")
        return jsonify({'error': f'AI service error: {str(e)}'}), 503
    except Exception as e:
        logger.error(f"Generate notes error: {str(e)}")
        return jsonify({'error': 'Internal server error', 'detail': str(e)}), 500

@ai_bp.route('/transcript-chunk', methods=['POST'])
@require_auth
def store_transcript_chunk():
    """Store transcript chunk during live lecture."""
    try:
        context_service = get_context_service()
        if not context_service:
            return jsonify({'error': 'Database service not initialized'}), 503
            
        data = request.get_json()
        lecture_id = data.get('lecture_id')
        chunk = data.get('chunk', '').strip()
        timestamp = data.get('timestamp')
        
        # Validate inputs
        validate_lecture_id(lecture_id)
        if not chunk:
            raise ValidationError("Transcript chunk cannot be empty")
        
        logger.info(f"Storing transcript chunk for lecture {lecture_id}: {len(chunk)} chars")
        
        # Store chunk in Firebase
        context_service.add_transcript_chunk(lecture_id, chunk, timestamp)
        
        return jsonify({
            'success': True,
            'message': 'Transcript chunk stored',
            'lecture_id': lecture_id
        }), 200
        
    except ValidationError as e:
        logger.warning(f"Validation error: {str(e)}")
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        logger.error(f"Store transcript error: {str(e)}")
        return jsonify({'error': 'Internal server error', 'detail': str(e)}), 500

@ai_bp.route('/lecture-context/<lecture_id>', methods=['GET'])
@require_auth
def get_lecture_context(lecture_id):
    """Get full lecture context (transcript, summary, notes, Q&A)."""
    try:
        context_service = get_context_service()
        if not context_service:
            return jsonify({'error': 'Database service not initialized'}), 503
            
        validate_lecture_id(lecture_id)
        logger.info(f"Retrieving context for lecture {lecture_id}")
        
        context = context_service.get_full_context(lecture_id)
        
        return jsonify({
            'success': True,
            'lecture_id': lecture_id,
            'context': context
        }), 200
        
    except ValidationError as e:
        logger.warning(f"Validation error: {str(e)}")
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        logger.error(f"Get context error: {str(e)}")
        return jsonify({'error': 'Internal server error', 'detail': str(e)}), 500

@ai_bp.errorhandler(404)
def not_found(error):
    return jsonify({'error': 'Endpoint not found'}), 404

@ai_bp.errorhandler(500)
def server_error(error):
    return jsonify({'error': 'Server error'}), 500

logger.info("✅ AI API Blueprint loaded successfully")
