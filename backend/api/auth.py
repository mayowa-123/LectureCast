# ============================================================
# LectureCast — api/auth.py
# Authentication endpoints
# ============================================================

from flask import Blueprint, request
from backend.services.firebase import (
    get_firestore, get_auth, verify_token, init_firebase
)
from backend.utils.helpers import (
    success_response, error_response,
    validate_required_fields, validate_email,
    require_auth, now_timestamp
)

auth_bp = Blueprint('auth', __name__)


# ── POST /api/auth/register ───────────────────────────────
@auth_bp.route('/register', methods=['POST'])
def register():
    """
    Save user profile to Firestore after Firebase signup
    Frontend creates the Firebase account then calls this
    to save the full profile
    """
    try:
        data = request.get_json()

        # Validate required fields
        error = validate_required_fields(data, [
            'uid', 'email', 'fullName',
            'role', 'university', 'faculty', 'department'
        ])
        if error:
            return error_response(error, 400)

        # Validate role
        if data['role'] not in ['lecturer', 'student']:
            return error_response('Role must be lecturer or student', 400)

        # Validate email
        if not validate_email(data['email']):
            return error_response('Invalid email address', 400)

        db = get_firestore()

        # Check if user already exists
        user_ref = db.collection('users').document(data['uid'])
        if user_ref.get().exists:
            return error_response('User already registered', 409)

        # Build profile
        profile = {
            'uid':        data['uid'],
            'email':      data['email'].lower().strip(),
            'fullName':   data['fullName'].strip(),
            'role':       data['role'],
            'university': data['university'],
            'faculty':    data['faculty'],
            'department': data['department'],
            'studentId':  data.get('studentId', ''),
            'staffId':    data.get('staffId', ''),
            'photoURL':   data.get('photoURL', ''),
            'provider':   data.get('provider', 'email'),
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

        # Save to Firestore
        user_ref.set(profile)

        return success_response(
            data={'uid': data['uid'], 'role': data['role']},
            message='Account created successfully',
            status=201
        )

    except Exception as e:
        return error_response(f'Registration failed: {str(e)}', 500)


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
        return error_response(f'Login failed: {str(e)}', 500)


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
        return error_response(f'Could not get profile: {str(e)}', 500)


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
        return error_response(f'Update failed: {str(e)}', 500)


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
        return error_response(f'Delete failed: {str(e)}', 500)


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
        return error_response(f'Verification failed: {str(e)}', 500)
