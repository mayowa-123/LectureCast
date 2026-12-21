# ============================================================
# LectureCast — utils/helpers.py
# Shared helper functions used across the backend
# ============================================================

import logging
import secrets
import string
from datetime import datetime
from functools import wraps

from backend.utils.lecturer_policy import trusted_lecturer_email
from flask import request, jsonify
from backend.services.firebase import verify_token, get_firestore

# ── Room code generator ───────────────────────────────────
def generate_room_code():
    """
    Generate a unique 6-character room code
    Example: ABC123, XY7Z9Q
    """
    characters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    return ''.join(secrets.choice(characters) for _ in range(6))


# ── Response helpers ──────────────────────────────────────
def success_response(data=None, message='Success', status=200):
    """Standard success response"""
    response = {
        'success': True,
        'message': message,
    }
    if data is not None:
        response['data'] = data
    return jsonify(response), status


def safe_error(e, message='Something went wrong', status=500):
    """Log the real error on the server; send the user a generic message."""
    logging.getLogger('lecturecast').error('%s: %s', message, e, exc_info=True)
    return error_response(f'{message}. Please try again.', status)


def error_response(message='An error occurred', status=400):
    """Standard error response"""
    return jsonify({
        'success': False,
        'message': message,
    }), status


# ── Auth decorator ────────────────────────────────────────
def require_auth(f):
    """
    Decorator that checks if request has valid Firebase token
    Usage: add @require_auth above any route that needs login
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        # Get token from request header
        auth_header = request.headers.get('Authorization', '')

        if not auth_header.startswith('Bearer '):
            return error_response('No authorization token provided', 401)

        token = auth_header.split('Bearer ')[1]

        # Verify with Firebase
        user = verify_token(token)
        if not user:
            return error_response('Invalid or expired token', 401)

        # Pass user data to the route
        request.current_user = user
        return f(*args, **kwargs)

    return decorated


def require_lecturer(f):
    """
    Decorator that checks user is a lecturer
    Usage: add @require_lecturer above lecturer-only routes
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        auth_header = request.headers.get('Authorization', '')

        if not auth_header.startswith('Bearer '):
            return error_response('No authorization token provided', 401)

        token = auth_header.split('Bearer ')[1]
        user  = verify_token(token)

        if not user:
            return error_response('Invalid or expired token', 401)

        # Check role in Firestore
        try:
            db        = get_firestore()
            user_doc  = db.collection('users').document(user['uid']).get()

            if not user_doc.exists:
                return error_response('User profile not found', 404)

            profile = user_doc.to_dict()

            if profile.get('role') != 'lecturer':
                return error_response('Only lecturers can do this', 403)
            if profile.get('suspended') is True:
                return error_response('This account has been suspended', 403)
            # Institutional lecturer accounts are trusted automatically. This
            # also upgrades older trusted-domain lecturer profiles the next
            # time they use a lecturer-only server feature. Deliberate admin
            # rejection/revocation still takes precedence.
            status = profile.get('lecturerStatus')
            trusted = trusted_lecturer_email(
                profile.get('email') or user.get('email'),
                email_verified=user.get('email_verified') is True,
            )
            if status in ('rejected', 'revoked'):
                return error_response('Your lecturer account is not approved', 403)
            if trusted and profile.get('lecturerApproved') is not True:
                try:
                    db.collection('users').document(user['uid']).update({
                        'lecturerApproved': True,
                        'lecturerStatus': 'approved',
                        'lecturerReviewNote': 'Approved automatically from institutional email domain',
                    })
                    profile['lecturerApproved'] = True
                    profile['lecturerStatus'] = 'approved'
                except Exception:
                    return error_response('Could not verify lecturer approval', 503)
            if profile.get('lecturerApproved') is False:
                return error_response('Your lecturer account is waiting for approval', 403)

            request.current_user    = user
            request.current_profile = profile
            return f(*args, **kwargs)

        except Exception as e:
            return safe_error(e, 'Auth check failed')

    return decorated


def require_student(f):
    """
    Decorator that checks user is a student
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        auth_header = request.headers.get('Authorization', '')

        if not auth_header.startswith('Bearer '):
            return error_response('No authorization token provided', 401)

        token = auth_header.split('Bearer ')[1]
        user  = verify_token(token)

        if not user:
            return error_response('Invalid or expired token', 401)

        try:
            db       = get_firestore()
            user_doc = db.collection('users').document(user['uid']).get()

            if not user_doc.exists:
                return error_response('User profile not found', 404)

            profile = user_doc.to_dict()

            if str(profile.get('role') or 'student').strip().lower() != 'student':
                return error_response('Only students can do this', 403)

            request.current_user    = user
            request.current_profile = profile
            return f(*args, **kwargs)

        except Exception as e:
            return safe_error(e, 'Auth check failed')

    return decorated


# ── Timestamp helpers ─────────────────────────────────────
def now_timestamp():
    """Get current timestamp as ISO string"""
    return datetime.utcnow().isoformat()


def format_duration(seconds):
    """
    Format seconds into readable duration
    Example: 3661 → 1h 1m
    """
    if seconds is None:
        return '0m'
    hours   = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)
    if hours > 0:
        return f'{hours}h {minutes}m'
    return f'{minutes}m'


# ── Validation helpers ────────────────────────────────────
def validate_required_fields(data, fields):
    """
    Check that all required fields exist in request data
    Returns error message if missing, None if all present
    """
    missing = []
    for field in fields:
        if field not in data or not data[field]:
            missing.append(field)
    if missing:
        return f"Missing required fields: {', '.join(missing)}"
    return None


def validate_email(email):
    """Basic email validation"""
    return '@' in email and '.' in email.split('@')[-1]
