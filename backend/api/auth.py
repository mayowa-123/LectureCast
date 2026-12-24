# ============================================================
# LectureCast — api/auth.py
# Authentication endpoints
# ============================================================

from flask import Blueprint, request
from backend.services.firebase import (
    get_firestore, get_auth, verify_token, init_firebase
)
from backend.utils.helpers import (
    success_response, error_response, safe_error,
    validate_required_fields, validate_email,
    require_auth, require_lecturer, now_timestamp
)

auth_bp = Blueprint('auth', __name__)


# ── POST /api/auth/register ───────────────────────────────
@auth_bp.route('/register', methods=['POST'])
@require_auth
def register():
    """
    Save a student profile after Firebase signup.
    The identity comes from the verified login token, NOT from the request body,
    and every account created here is a student. Lecturer access is granted
    separately by an administrator.
    """
    try:
        data = request.get_json(silent=True) or {}
        uid = request.current_user['uid']

        error = validate_required_fields(data, [
            'fullName', 'university', 'faculty', 'department'
        ])
        if error:
            return error_response(error, 400)

        email = request.current_user.get('email') or data.get('email') or ''
        if not validate_email(email):
            return error_response('Invalid email address', 400)

        db = get_firestore()

        # Check if user already exists
        user_ref = db.collection('users').document(uid)
        if user_ref.get().exists:
            return error_response('User already registered', 409)

        # Build profile (role is always student here)
        profile = {
            'uid':        uid,
            'email':      email.lower().strip(),
            'fullName':   str(data['fullName']).strip()[:100],
            'role':       'student',
            'university': str(data['university'])[:120],
            'faculty':    str(data['faculty'])[:120],
            'department': str(data['department'])[:120],
            'studentId':  str(data.get('studentId', ''))[:40],
            'staffId':    '',
            'photoURL':   str(data.get('photoURL', ''))[:500],
            'provider':   str(data.get('provider', 'email'))[:20],
            'createdAt':  now_timestamp(),
            'updatedAt':  now_timestamp(),
            'preferences': {
                'darkMode':       False,
                'screenAwake':    True,
                'notifications':  True,
                'audioQuality':   'high',
                'micVolume':      70,
                'speakerVolume':  80,
            }
        }

        user_ref.set(profile)

        return success_response(
            data={'uid': uid, 'role': 'student'},
            message='Account created successfully',
            status=201
        )

    except Exception as e:
        return safe_error(e, 'Registration failed')


# ── POST /api/auth/login ──────────────────────────────────
@auth_bp.route('/login', methods=['POST'])
def login():
    """
    Verify Firebase token and return user profile
    Called after Firebase login on frontend
    """
    try:
        data  = request.get_json()
        token = data.get('token', '')

        if not token:
            return error_response('No token provided', 400)

        # Verify token with Firebase
        decoded = verify_token(token)
        if not decoded:
            return error_response('Invalid or expired token', 401)

        uid = decoded['uid']

        # Get profile from Firestore
        db       = get_firestore()
        user_doc = db.collection('users').document(uid).get()

        if not user_doc.exists:
            return error_response('User profile not found', 404)

        profile = user_doc.to_dict()

        return success_response(
            data={
                'uid':        uid,
                'role':       profile.get('role'),
                'fullName':   profile.get('fullName'),
                'email':      profile.get('email'),
                'university': profile.get('university'),
                'faculty':    profile.get('faculty'),
                'department': profile.get('department'),
            },
            message='Login successful'
        )

    except Exception as e:
        return safe_error(e, 'Login failed')


# ── GET /api/auth/profile ─────────────────────────────────
@auth_bp.route('/profile', methods=['GET'])
@require_auth
def get_profile():
    """
    Get current user profile
    Requires valid Firebase token in Authorization header
    """
    try:
        uid      = request.current_user['uid']
        db       = get_firestore()
        user_doc = db.collection('users').document(uid).get()

        if not user_doc.exists:
            return error_response('Profile not found', 404)

        profile = user_doc.to_dict()

        # Remove sensitive fields
        profile.pop('preferences', None)

        return success_response(data=profile)

    except Exception as e:
        return safe_error(e, 'Could not get profile')


# ── PUT /api/auth/profile ─────────────────────────────────
@auth_bp.route('/profile', methods=['PUT'])
@require_auth
def update_profile():
    """
    Update user profile
    """
    try:
        uid  = request.current_user['uid']
        data = request.get_json()

        # Only allow safe fields to be updated
        allowed = [
            'fullName', 'university', 'faculty',
            'department', 'studentId', 'staffId',
            'photoURL', 'preferences'
        ]

        updates = {}
        for field in allowed:
            if field in data:
                updates[field] = data[field]

        if not updates:
            return error_response('No valid fields to update', 400)

        updates['updatedAt'] = now_timestamp()

        db = get_firestore()
        db.collection('users').document(uid).update(updates)

        return success_response(message='Profile updated successfully')

    except Exception as e:
        return safe_error(e, 'Update failed')


# ── DELETE /api/auth/account ──────────────────────────────
@auth_bp.route('/account', methods=['DELETE'])
@require_auth
def delete_account():
    """
    Delete user account from Firebase Auth and Firestore
    """
    try:
        uid        = request.current_user['uid']
        firebase_auth = get_auth()
        db         = get_firestore()

        # Delete from Firestore
        db.collection('users').document(uid).delete()

        # Delete from Firebase Auth
        firebase_auth.delete_user(uid)

        return success_response(message='Account deleted successfully')

    except Exception as e:
        return safe_error(e, 'Delete failed')


# ── POST /api/auth/verify ─────────────────────────────────
@auth_bp.route('/verify', methods=['POST'])
def verify():
    """
    Verify a Firebase token is valid
    Used by frontend to check if session is still active
    """
    try:
        data  = request.get_json()
        token = data.get('token', '')

        if not token:
            return error_response('No token provided', 400)

        decoded = verify_token(token)

        if not decoded:
            return error_response('Token is invalid or expired', 401)

        return success_response(
            data={'uid': decoded['uid'], 'valid': True},
            message='Token is valid'
        )

    except Exception as e:
        return safe_error(e, 'Verification failed')


# ── POST /api/auth/lecturer-sync ──────────────────────────
@auth_bp.route('/lecturer-sync', methods=['POST'])
@require_lecturer
def lecturer_sync():
    """
    require_lecturer approves a verified institutional lecturer who is still
    marked pending. The app calls this so that approval is saved before the
    lecturer creates a class (the database rules read the saved value).
    """
    return success_response(data={'approved': True})
