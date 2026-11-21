from flask import Blueprint, request, jsonify
from functools import wraps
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

try:
    from backend.services.firebase import verify_token, get_firestore
    from backend.utils.ratelimit import rate_limit
except ImportError:
    from services.firebase import verify_token, get_firestore
    from utils.ratelimit import rate_limit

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
    """Require a valid Firebase login token (verified with Firebase, not just present)."""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        auth_header = request.headers.get('Authorization', '')
        if not auth_header.startswith('Bearer '):
            return jsonify({'error': 'Missing or invalid authorization token'}), 401
        user = verify_token(auth_header[7:])
        if not user:
            return jsonify({'error': 'Invalid or expired login. Please sign in again.'}), 401
        request.current_user = user
        return f(*args, **kwargs)
    return decorated_function


def caller_owns_room(lecture_id):
    """True only if the signed-in user is the lecturer who owns this room."""
    try:
        snap = get_firestore().collection('rooms').document(str(lecture_id)).get()
        return bool(snap.exists and snap.to_dict().get('lecturerId') == request.current_user['uid'])
    except Exception as e:
        logger.error(f"Room ownership check failed: {e}")
        return False


def lecture_access(lecture_id):
    """
    Work out what the signed-in user may do with this lecture's saved AI data.
    Returns (exists, can_read, is_owner):
      exists    - lecture_id is a real class (room). If False it is a scratch id that belongs to nobody.
      can_read  - the class's lecturer, a student enrolled in it, or a student who attended it
      is_owner  - the lecturer who owns the class
    Fails closed: if the check itself breaks, nothing is allowed.
    """
    try:
        db = get_firestore()
        uid = request.current_user['uid']
        room_ref = db.collection('rooms').document(str(lecture_id))
        snap = room_ref.get()
        if not snap.exists:
            return False, False, False
        if (snap.to_dict() or {}).get('lecturerId') == uid:
            return True, True, True
        if room_ref.collection('enrollments').document(uid).get().exists:
            return True, True, False
        attended = list(db.collection('attendance')
                        .where('studentId', '==', uid)
                        .where('roomId', '==', str(lecture_id))
                        .limit(1).stream())
        return True, bool(attended), False
    except Exception as e:
        logger.error(f"Lecture access check failed: {e}")
        return True, False, False


@ai_bp.route('/summarize', methods=['POST'])
@require_auth
@rate_limit(10, 60, 'summarize')
def summarize():
    """Summarize lecture transcript."""
    try:
        groq_service = get_groq_service()
        if not groq_service:
            return jsonify({'error': 'AI service not initialized'}), 503
            
        data = request.get_json(silent=True) or {}
        transcript = (data.get('transcript') or '').strip()
        lecture_id = data.get('lecture_id')

        # Who is allowed to use this lecture's saved data?
        may_read = may_store = False
        if lecture_id:
            validate_lecture_id(lecture_id)
            exists, can_read, is_owner = lecture_access(lecture_id)
            if exists and not can_read:
                return jsonify({'error': 'You do not have access to this class'}), 403
            may_read  = exists and can_read
            may_store = exists and is_owner      # only the class's own lecturer may save a summary
        
        # If transcript is missing, try to get it from Firebase
        context_service = get_context_service()
        if not transcript and lecture_id and may_read and context_service:
            logger.info(f"Transcript missing in request, fetching from Firebase for {lecture_id}")
            transcript = context_service.get_full_transcript(lecture_id)
        
        # Validate inputs
        validate_transcript(transcript)
        
        logger.info(f"Summarizing lecture {lecture_id}: {len(transcript)} chars")
        
        # Call Groq API
        summary = groq_service.summarize_lecture(transcript)
        
        # Store in Firebase only for the lecture's own lecturer
        context_service = get_context_service()
        if lecture_id and may_store and context_service:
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
        return jsonify({'error': 'The AI service is temporarily unavailable. Please try again.'}), 503
    except Exception as e:
        logger.error(f"Summarize error: {str(e)}")
        return jsonify({'error': 'Internal server error'}), 500

@ai_bp.route('/ask-question', methods=['POST'])
@require_auth
@rate_limit(20, 60, 'ask')
def ask_question():
    """Answer student question."""
    try:
        groq_service = get_groq_service()
        if not groq_service:
            return jsonify({'error': 'AI service not initialized'}), 503
            
        data = request.get_json(silent=True) or {}
        question = (data.get('question') or '').strip()
        lecture_id = data.get('lecture_id')
        
        # Validate inputs
        validate_question(question)
        may_use = False
        if lecture_id:
            validate_lecture_id(lecture_id)
            exists, can_read, _is_owner = lecture_access(lecture_id)
            if exists and not can_read:
                return jsonify({'error': 'You do not have access to this class'}), 403
            may_use = exists and can_read
        
        logger.info(f"Answering question for lecture {lecture_id}")
        
        # Get lecture context if available
        lecture_context = None
        context_service = get_context_service()
        if lecture_id and may_use and context_service:
            lecture_context = context_service.get_full_context(lecture_id)
        
        # Call Groq API
        answer = groq_service.answer_question(question, lecture_context)
        
        # Store Q&A in Firebase only for people who belong to this class
        context_service = get_context_service()
        if lecture_id and may_use and context_service:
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
        return jsonify({'error': 'The AI service is temporarily unavailable. Please try again.'}), 503
    except Exception as e:
        logger.error(f"Ask question error: {str(e)}")
        return jsonify({'error': 'Internal server error'}), 500

@ai_bp.route('/generate-notes', methods=['POST'])
@require_auth
@rate_limit(10, 60, 'notes')
def generate_notes():
    """Generate study notes from transcript."""
    try:
        groq_service = get_groq_service()
        if not groq_service:
            return jsonify({'error': 'AI service not initialized'}), 503
            
        data = request.get_json(silent=True) or {}
        transcript = (data.get('transcript') or '').strip()
        lecture_id = data.get('lecture_id')

        # Who is allowed to use this lecture's saved data?
        may_read = may_store = False
        if lecture_id:
            validate_lecture_id(lecture_id)
            exists, can_read, is_owner = lecture_access(lecture_id)
            if exists and not can_read:
                return jsonify({'error': 'You do not have access to this class'}), 403
            may_read  = exists and can_read
            may_store = exists and is_owner      # only the class's own lecturer may save notes
        
        # If transcript is missing, try to get it from Firebase
        context_service = get_context_service()
        if not transcript and lecture_id and may_read and context_service:
            logger.info(f"Transcript missing in request, fetching from Firebase for {lecture_id}")
            transcript = context_service.get_full_transcript(lecture_id)
        
        # Validate inputs
        validate_transcript(transcript)
        
        logger.info(f"Generating notes for lecture {lecture_id}: {len(transcript)} chars")
        
        # Call Groq API
        notes = groq_service.generate_notes(transcript)
        
        # Store notes in Firebase only for the lecture's own lecturer
        context_service = get_context_service()
        if lecture_id and may_store and context_service:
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
        return jsonify({'error': 'The AI service is temporarily unavailable. Please try again.'}), 503
    except Exception as e:
        logger.error(f"Generate notes error: {str(e)}")
        return jsonify({'error': 'Internal server error'}), 500

@ai_bp.route('/transcript-chunk', methods=['POST'])
@require_auth
@rate_limit(60, 60, 'chunk')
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
        if not caller_owns_room(lecture_id):
            return jsonify({'error': 'Only the lecturer of this class can add to its transcript'}), 403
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
        return jsonify({'error': 'Internal server error'}), 500

@ai_bp.route('/transcribe-chunk', methods=['POST'])
@require_auth
@rate_limit(12, 60, 'transcribe')
def transcribe_chunk():
    """Receive ~15s of lecturer audio, transcribe it with Whisper and store the text."""
    try:
        groq_service = get_groq_service()
        if not groq_service:
            return jsonify({'error': 'AI service not initialized'}), 503

        lecture_id = request.form.get('lecture_id')
        timestamp = request.form.get('timestamp')
        audio_file = request.files.get('audio')
        validate_lecture_id(lecture_id)
        if not caller_owns_room(lecture_id):
            return jsonify({'error': 'Only the lecturer of this class can transcribe its audio'}), 403
        if not audio_file:
            raise ValidationError("No audio received")

        audio = audio_file.read()
        if len(audio) < 1500:
            return jsonify({'success': True, 'text': ''}), 200      # too short to hold speech
        if len(audio) > 3 * 1024 * 1024:
            return jsonify({'error': 'Audio chunk too large'}), 413

        text = groq_service.transcribe(
            audio, audio_file.filename or 'chunk.webm', audio_file.mimetype)

        # Whisper sometimes invents these on near-silence
        cleaned = ' '.join(text.split())
        phantom = {'', '.', 'you', 'thank you', 'thank you.', 'thanks.', 'bye.',
                   'thanks for watching.', 'thank you for watching.',
                   'thank you for watching!', 'subtitles by the amara.org community'}
        if cleaned.lower() in phantom or len(cleaned) < 2:
            return jsonify({'success': True, 'text': ''}), 200

        context_service = get_context_service()
        if context_service:
            try:
                ts = int(float(timestamp)) if timestamp else None
            except ValueError:
                ts = None
            context_service.add_transcript_chunk(lecture_id, cleaned, ts)

        logger.info(f"Transcribed {len(audio)} bytes -> {len(cleaned)} chars for {lecture_id}")
        return jsonify({'success': True, 'text': cleaned, 'lecture_id': lecture_id}), 200

    except ValidationError as e:
        logger.warning(f"Validation error: {str(e)}")
        return jsonify({'error': str(e)}), 400
    except GroqError as e:
        logger.error(f"Transcribe error: {str(e)}")
        return jsonify({'error': 'The AI service is temporarily unavailable. Please try again.'}), 503
    except Exception as e:
        logger.error(f"Transcribe chunk error: {str(e)}")
        return jsonify({'error': 'Internal server error'}), 500


@ai_bp.route('/lecture-context/<lecture_id>', methods=['GET'])
@require_auth
@rate_limit(30, 60, 'context')
def get_lecture_context(lecture_id):
    """Get full lecture context (transcript, summary, notes, Q&A)."""
    try:
        context_service = get_context_service()
        if not context_service:
            return jsonify({'error': 'Database service not initialized'}), 503
            
        validate_lecture_id(lecture_id)
        exists, can_read, _is_owner = lecture_access(lecture_id)
        if not (exists and can_read):
            return jsonify({'error': 'You do not have access to this class'}), 403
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
        return jsonify({'error': 'Internal server error'}), 500

@ai_bp.errorhandler(404)
def not_found(error):
    return jsonify({'error': 'Endpoint not found'}), 404

@ai_bp.errorhandler(500)
def server_error(error):
    return jsonify({'error': 'Server error'}), 500

logger.info("✅ AI API Blueprint loaded successfully")
