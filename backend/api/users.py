# ============================================================
# LectureCast — api/users.py
# User profile and management endpoints
# ============================================================

from flask import Blueprint, request
from backend.services.firebase import get_firestore, get_auth
from backend.utils.helpers import (
    success_response, error_response,
    require_auth, require_lecturer,
    validate_required_fields, now_timestamp
)

users_bp = Blueprint('users', __name__)


# ── GET /api/users/profile ────────────────────────────────
@users_bp.route('/profile', methods=['GET'])
@require_auth
def get_profile():
    """
    Get current logged in user full profile
    """
    try:
        uid      = request.current_user['uid']
        db       = get_firestore()
        user_doc = db.collection('users').document(uid).get()

        if not user_doc.exists:
            return error_response('Profile not found', 404)

        profile       = user_doc.to_dict()
        profile['id'] = user_doc.id

        return success_response(data={'user': profile})

    except Exception as e:
        return error_response(f'Could not get profile: {str(e)}', 500)


# ── PUT /api/users/profile ────────────────────────────────
@users_bp.route('/profile', methods=['PUT'])
@require_auth
def update_profile():
    """
    Update current user profile
    Only allowed fields can be updated
    """
    try:
        uid  = request.current_user['uid']
        data = request.get_json()
        db   = get_firestore()

        # Only allow safe fields
        allowed_fields = [
            'fullName',
            'university',
            'faculty',
            'department',
            'studentId',
            'staffId',
            'photoURL',
        ]

        updates = {}
        for field in allowed_fields:
            if field in data:
                updates[field] = data[field]

        if not updates:
            return error_response('No valid fields to update', 400)

        updates['updatedAt'] = now_timestamp()

        db.collection('users').document(uid).update(updates)

        return success_response(
            message='Profile updated successfully'
        )

    except Exception as e:
        return error_response(f'Update failed: {str(e)}', 500)


# ── PUT /api/users/preferences ────────────────────────────
@users_bp.route('/preferences', methods=['PUT'])
@require_auth
def update_preferences():
    """
    Update user app preferences
    Dark mode, notifications, audio settings etc
    """
    try:
        uid  = request.current_user['uid']
        data = request.get_json()
        db   = get_firestore()

        # Only allow valid preference keys
        allowed_prefs = [
            'darkMode',
            'screenAwake',
            'notifications',
            'audioQuality',
            'micVolume',
            'speakerVolume',
        ]

        updates = {}
        for pref in allowed_prefs:
            if pref in data:
                updates[f'preferences.{pref}'] = data[pref]

        if not updates:
            return error_response('No valid preferences to update', 400)

        updates['updatedAt'] = now_timestamp()

        db.collection('users').document(uid).update(updates)

        return success_response(
            message='Preferences saved successfully'
        )

    except Exception as e:
        return error_response(f'Could not save preferences: {str(e)}', 500)


# ── GET /api/users/attendance ─────────────────────────────
@users_bp.route('/attendance', methods=['GET'])
@require_auth
def get_attendance():
    """
    Get attendance history for current student
    Returns all lectures they have attended
    """
    try:
        uid   = request.current_user['uid']
        db    = get_firestore()
        limit = int(request.args.get('limit', 50))

        records_ref = db.collection('attendance')\
            .where('studentId', '==', uid)\
            .order_by('joinedAt', direction='DESCENDING')\
            .limit(limit)\
            .stream()

        records = []
        total_seconds = 0

        for record in records_ref:
            data           = record.to_dict()
            data['id']     = record.id
            records.append(data)
            total_seconds += data.get('durationSeconds', 0)

        # Calculate stats
        total_classes = len(records)
        total_hours   = round(total_seconds / 3600, 1)

        # Calculate streak
        streak = calculate_streak(records)

        return success_response(data={
            'records':      records,
            'total':        total_classes,
            'totalHours':   total_hours,
            'streak':       streak,
        })

    except Exception as e:
        return error_response(
            f'Could not get attendance: {str(e)}', 500
        )


# ── GET /api/users/stats ──────────────────────────────────
@users_bp.route('/stats', methods=['GET'])
@require_auth
def get_student_stats():
    """
    Get overall stats for a student
    Total classes, hours, streak etc
    """
    try:
        uid = request.current_user['uid']
        db  = get_firestore()

        records_ref = db.collection('attendance')\
            .where('studentId', '==', uid)\
            .order_by('joinedAt', direction='DESCENDING')\
            .limit(100)\
            .stream()

        records       = [r.to_dict() for r in records_ref]
        total_seconds = sum(r.get('durationSeconds', 0) for r in records)
        streak        = calculate_streak(records)

        # This month count
        from datetime import datetime
        now         = datetime.utcnow()
        this_month  = sum(
            1 for r in records
            if r.get('joinedAt', '').startswith(
                now.strftime('%Y-%m')
            )
        )

        return success_response(data={
            'totalClasses': len(records),
            'totalHours':   round(total_seconds / 3600, 1),
            'thisMonth':    this_month,
            'streak':       streak,
        })

    except Exception as e:
        return error_response(f'Could not get stats: {str(e)}', 500)


# ── GET /api/users/lecturer-stats ─────────────────────────
@users_bp.route('/lecturer-stats', methods=['GET'])
@require_lecturer
def get_lecturer_stats():
    """
    Get overall stats for a lecturer
    Total lectures, students reached etc
    """
    try:
        uid = request.current_user['uid']
        db  = get_firestore()

        # Get all analytics records
        analytics_ref = db.collection('analytics')\
            .where('lecturerId', '==', uid)\
            .stream()

        records          = [r.to_dict() for r in analytics_ref]
        total_lectures   = len(records)
        total_students   = sum(r.get('peakStudents', 0) for r in records)
        total_seconds    = sum(r.get('durationSeconds', 0) for r in records)
        avg_students     = round(
            total_students / total_lectures, 1
        ) if total_lectures > 0 else 0

        # Get live rooms count
        rooms_ref = db.collection('rooms')\
            .where('lecturerId', '==', uid)\
            .where('status', '==', 'live')\
            .stream()

        live_count = len(list(rooms_ref))

        return success_response(data={
            'totalLectures':  total_lectures,
            'totalStudents':  total_students,
            'totalHours':     round(total_seconds / 3600, 1),
            'avgStudents':    avg_students,
            'liveRooms':      live_count,
        })

    except Exception as e:
        return error_response(
            f'Could not get lecturer stats: {str(e)}', 500
        )


# ── Helper: Calculate attendance streak ───────────────────
def calculate_streak(records):
    """
    Calculate how many consecutive days
    the student has attended at least one lecture
    """
    if not records:
        return 0

    from datetime import datetime, timedelta

    # Get unique attendance days
    days = set()
    for record in records:
        joined_at = record.get('joinedAt', '')
        if joined_at:
            # Extract just the date part YYYY-MM-DD
            day = joined_at[:10]
            days.add(day)

    # Count consecutive days from today backwards
    streak  = 0
    check   = datetime.utcnow().date()

    while str(check) in days:
        streak += 1
        check  -= timedelta(days=1)

    return streak
