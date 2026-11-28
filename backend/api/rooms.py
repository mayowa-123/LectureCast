# ============================================================
# LectureCast — api/rooms.py
# Room management endpoints
# ============================================================

import logging
import os
import time
from datetime import datetime, timezone

import requests
from flask import Blueprint, request
from jose import jwt
from backend.services.firebase import get_firestore, get_realtime_db
from backend.services.notifications import create_notification
from backend.utils.helpers import (
    success_response, error_response, safe_error,
    require_auth, require_lecturer, require_student,
    validate_required_fields, generate_room_code,
    now_timestamp, format_duration
)

rooms_bp = Blueprint('rooms', __name__)
logger = logging.getLogger(__name__)


# ── POST /api/rooms/create ────────────────────────────────
@rooms_bp.route('/create', methods=['POST'])
@require_lecturer
def create_room():
    """
    Lecturer creates a new room
    Saves to Firestore and Realtime DB
    """
    try:
        data = request.get_json()

        # Validate required fields
        error = validate_required_fields(data, [
            'courseCode', 'courseTitle',
            'university', 'faculty', 'department'
        ])
        if error:
            return error_response(error, 400)

        uid     = request.current_user['uid']
        profile = request.current_profile

        db       = get_firestore()
        rtdb     = get_realtime_db()

        # Generate unique room code
        # Keep trying until we get one that doesn't exist
        max_attempts = 10
        room_code    = None

        for _ in range(max_attempts):
            candidate = generate_room_code()
            code_ref  = rtdb.child(f'roomCodes/{candidate}')
            if code_ref.get() is None:
                room_code = candidate
                break

        if not room_code:
            return error_response(
                'Could not generate unique room code', 500
            )

        # Build room data
        room_data = {
            'code':         room_code,
            'courseCode':   data['courseCode'].upper().strip(),
            'courseTitle':  data['courseTitle'].strip(),
            'university':   data['university'],
            'faculty':      data['faculty'],
            'department':   data['department'],
            'lecturerId':   uid,
            'lecturerName': profile.get('fullName', ''),
            'status':       'idle',
            'studentCount': 0,
            'createdAt':    now_timestamp(),
            'updatedAt':    now_timestamp(),
        }

        # Save to Firestore
        room_ref = db.collection('rooms').add(room_data)
        room_id  = room_ref[1].id

        # Mirror to Realtime DB for fast discovery
        rtdb_room = dict(room_data)
        rtdb_room['id']     = room_id
        rtdb_room['isLive'] = False
        rtdb.child(f'rooms/{room_id}').set(rtdb_room)

        # Index by room code for fast lookup
        rtdb.child(f'roomCodes/{room_code}').set(room_id)

        return success_response(
            data={
                'roomId':   room_id,
                'roomCode': room_code,
                'room':     room_data
            },
            message=f'Room created successfully. Code: {room_code}',
            status=201
        )

    except Exception as e:
        return safe_error(e, 'Could not create room')


# ── GET /api/rooms/my-rooms ───────────────────────────────
@rooms_bp.route('/my-rooms', methods=['GET'])
@require_lecturer
def get_my_rooms():
    """
    Get all rooms created by the logged-in lecturer
    """
    try:
        uid = request.current_user['uid']
        db  = get_firestore()

        rooms_ref = db.collection('rooms')\
            .where('lecturerId', '==', uid)\
            .order_by('createdAt', direction='DESCENDING')\
            .stream()

        rooms = []
        for room in rooms_ref:
            room_data     = room.to_dict()
            room_data['id'] = room.id
            rooms.append(room_data)

        return success_response(data={'rooms': rooms, 'total': len(rooms)})

    except Exception as e:
        return safe_error(e, 'Could not get rooms')


# ── GET /api/rooms/live ───────────────────────────────────
@rooms_bp.route('/live', methods=['GET'])
@require_auth
def get_live_rooms():
    """
    Get all currently live rooms
    Optional filters: university, faculty, department
    """
    try:
        db = get_firestore()

        # End any ghost rooms first so students never see them
        _sweep_stale_rooms(db, get_realtime_db())

        # Start with live rooms only
        query = db.collection('rooms').where('status', '==', 'live')

        # Apply optional filters
        university = request.args.get('university')
        faculty    = request.args.get('faculty')
        department = request.args.get('department')

        if university:
            query = query.where('university', '==', university)
        if faculty:
            query = query.where('faculty', '==', faculty)
        if department:
            query = query.where('department', '==', department)

        rooms_ref = query.stream()

        rooms = []
        for room in rooms_ref:
            room_data       = room.to_dict()
            room_data['id'] = room.id
            rooms.append(room_data)

        return success_response(
            data={'rooms': rooms, 'total': len(rooms)}
        )

    except Exception as e:
        return safe_error(e, 'Could not get live rooms')


# ── GET /api/rooms/find/<code> ────────────────────────────
@rooms_bp.route('/find/<code>', methods=['GET'])
@require_auth
def find_room_by_code(code):
    """
    Find a room by its 6-character code
    Used when student enters room code manually
    """
    try:
        code = code.upper().strip()

        if len(code) != 6:
            return error_response('Room code must be 6 characters', 400)

        rtdb = get_realtime_db()
        db   = get_firestore()

        # Look up room ID from code index
        room_id = rtdb.child(f'roomCodes/{code}').get()

        if not room_id:
            # Try searching Firestore directly as fallback
            rooms_ref = db.collection('rooms')\
                .where('code', '==', code)\
                .limit(1)\
                .stream()

            rooms = list(rooms_ref)
            if not rooms:
                return error_response('Room not found', 404)

            room_doc  = rooms[0]
            room_data = room_doc.to_dict()
            room_data['id'] = room_doc.id

        else:
            room_doc = db.collection('rooms').document(room_id).get()

            if not room_doc.exists:
                return error_response('Room not found', 404)

            room_data       = room_doc.to_dict()
            room_data['id'] = room_doc.id

        # Send back only what a student needs to join. Never the whole record.
        public_fields = ['id', 'code', 'courseCode', 'courseTitle', 'lecturerName',
                         'university', 'faculty', 'department', 'status']
        public_room = {k: room_data.get(k) for k in public_fields}

        return success_response(data={'room': public_room})

    except Exception as e:
        return safe_error(e, 'Search failed')


def _notify_students_live(db, room_id, room):
    """Notify students of the room's university + department. Sent once per go-live."""
    try:
        started  = room.get('startedAt')
        notified = room.get('liveNotifiedAt')
        try:
            if notified and started and notified >= started:
                return 0
        except Exception:
            pass
        db.collection('rooms').document(room_id).update(
            {'liveNotifiedAt': datetime.now(timezone.utc)})
        students = (db.collection('users')
                    .where('role', '==', 'student')
                    .where('university', '==', room.get('university'))
                    .where('department', '==', room.get('department'))
                    .limit(500).stream())
        sent = 0
        name = room.get('courseCode') or room.get('courseTitle') or 'Your lecture'
        for stu in students:
            create_notification(
                stu.id, 'Class is live',
                f"{name} has just started.",
                notification_type='room_live',
                data={'roomId': room_id},
                link='student-dashboard.html',
            )
            sent += 1
        return sent
    except Exception:
        logger.exception('Live notifications failed for room %s', room_id)
        return 0


# ── POST /api/rooms/<room_id>/notify-live ─────────────────
@rooms_bp.route('/<room_id>/notify-live', methods=['POST'])
@require_lecturer
def notify_live(room_id):
    """Called by the lecturer page right after it sets the room live."""
    try:
        uid = request.current_user['uid']
        db  = get_firestore()
        doc = db.collection('rooms').document(room_id).get()
        if not doc.exists:
            return error_response('Room not found', 404)
        room = doc.to_dict()
        if room.get('lecturerId') != uid:
            return error_response('You can only notify for your own rooms', 403)
        if room.get('status') != 'live':
            return error_response('Room is not live', 400)
        sent = _notify_students_live(db, room_id, room)
        return success_response(data={'notified': sent})
    except Exception as e:
        return safe_error(e, 'Could not send notifications')


# ── POST /api/rooms/<room_id>/start ───────────────────────
@rooms_bp.route('/<room_id>/start', methods=['POST'])
@require_lecturer
def start_broadcast(room_id):
    """
    Lecturer starts broadcasting in a room
    Marks room as live in both Firestore and Realtime DB
    """
    try:
        uid = request.current_user['uid']
        db  = get_firestore()
        rtdb = get_realtime_db()

        # Get room and verify ownership
        room_ref = db.collection('rooms').document(room_id)
        room_doc = room_ref.get()

        if not room_doc.exists:
            return error_response('Room not found', 404)

        room = room_doc.to_dict()

        if room['lecturerId'] != uid:
            return error_response(
                'You can only start your own rooms', 403
            )

        if room['status'] == 'live':
            return error_response('Room is already live', 400)

        # Update Firestore
        room_ref.update({
            'status':    'live',
            'startedAt': now_timestamp(),
            'updatedAt': now_timestamp(),
        })

        # Update Realtime DB
        rtdb.child(f'rooms/{room_id}').update({
            'isLive':    True,
            'status':    'live',
            'startedAt': now_timestamp(),
        })

        _notify_students_live(db, room_id, room_ref.get().to_dict() or room)

        return success_response(
            data={'roomId': room_id, 'status': 'live'},
            message='Broadcast started successfully'
        )

    except Exception as e:
        return safe_error(e, 'Could not start broadcast')


# ── POST /api/rooms/<room_id>/stop ────────────────────────
@rooms_bp.route('/<room_id>/stop', methods=['POST'])
@require_lecturer
def stop_broadcast(room_id):
    """
    Lecturer stops broadcasting
    Saves session stats and marks room as ended
    """
    try:
        uid  = request.current_user['uid']
        data = request.get_json() or {}
        db   = get_firestore()
        rtdb = get_realtime_db()

        # Get room and verify ownership
        room_ref = db.collection('rooms').document(room_id)
        room_doc = room_ref.get()

        if not room_doc.exists:
            return error_response('Room not found', 404)

        room = room_doc.to_dict()

        if room['lecturerId'] != uid:
            return error_response(
                'You can only stop your own rooms', 403
            )

        # Get session stats from request
        peak_students     = data.get('peakStudents', 0)
        duration_seconds  = data.get('durationSeconds', 0)
        avg_attendance    = data.get('avgAttendance', 0)

        # Update Firestore
        room_ref.update({
            'status':    'ended',
            'endedAt':   now_timestamp(),
            'updatedAt': now_timestamp(),
            'lastSession': {
                'peakStudents':    peak_students,
                'durationSeconds': duration_seconds,
                'avgAttendance':   avg_attendance,
                'duration':        format_duration(duration_seconds),
            }
        })

        # Update Realtime DB
        rtdb.child(f'rooms/{room_id}').update({
            'isLive':  False,
            'status':  'ended',
            'endedAt': now_timestamp(),
        })

        # Save analytics record
        db.collection('analytics').add({
            'lecturerId':      uid,
            'roomId':          room_id,
            'courseCode':      room.get('courseCode'),
            'courseTitle':     room.get('courseTitle'),
            'university':      room.get('university'),
            'faculty':         room.get('faculty'),
            'department':      room.get('department'),
            'peakStudents':    peak_students,
            'durationSeconds': duration_seconds,
            'duration':        format_duration(duration_seconds),
            'date':            now_timestamp(),
        })

        return success_response(
            data={'roomId': room_id, 'status': 'ended'},
            message='Broadcast ended successfully'
        )

    except Exception as e:
        return safe_error(e, 'Could not stop broadcast')


# ── DELETE /api/rooms/<room_id> ───────────────────────────
@rooms_bp.route('/<room_id>', methods=['DELETE'])
@require_lecturer
def delete_room(room_id):
    """
    Delete a room permanently
    """
    try:
        uid  = request.current_user['uid']
        db   = get_firestore()
        rtdb = get_realtime_db()

        room_ref = db.collection('rooms').document(room_id)
        room_doc = room_ref.get()

        if not room_doc.exists:
            return error_response('Room not found', 404)

        room = room_doc.to_dict()

        if room['lecturerId'] != uid:
            return error_response(
                'You can only delete your own rooms', 403
            )

        if room['status'] == 'live':
            return error_response(
                'Cannot delete a live room. Stop broadcast first', 400
            )

        # Remove room code index
        room_code = room.get('code')
        if room_code:
            rtdb.child(f'roomCodes/{room_code}').delete()

        # Remove from Realtime DB
        rtdb.child(f'rooms/{room_id}').delete()

        # Remove from Firestore
        room_ref.delete()

        return success_response(message='Room deleted successfully')

    except Exception as e:
        return safe_error(e, 'Could not delete room')


# ── POST /api/rooms/<room_id>/join ────────────────────────
@rooms_bp.route('/<room_id>/join', methods=['POST'])
@require_student
def join_room(room_id):
    """
    Student joins a room
    Records attendance and validates room is live
    """
    try:
        uid     = request.current_user['uid']
        profile = request.current_profile
        db      = get_firestore()

        # Get room
        room_doc = db.collection('rooms').document(room_id).get()

        if not room_doc.exists:
            return error_response('Room not found', 404)

        room = room_doc.to_dict()

        if room['status'] != 'live':
            return error_response(
                'This room is not live right now', 400
            )

        # Record attendance
        attendance_ref = db.collection('attendance').add({
            'studentId':   uid,
            'studentName': profile.get('fullName', ''),
            'roomId':      room_id,
            'courseCode':  room.get('courseCode', ''),
            'courseTitle': room.get('courseTitle', ''),
            'university':  room.get('university', ''),
            'faculty':     room.get('faculty', ''),
            'department':  room.get('department', ''),
            'lecturerId':  room.get('lecturerId', ''),
            'joinedAt':    now_timestamp(),
            'leftAt':      None,
            'durationSeconds': 0,
        })

        return success_response(
            data={
                'roomId':       room_id,
                'attendanceId': attendance_ref[1].id,
                'room': {
                    'courseCode':   room.get('courseCode'),
                    'courseTitle':  room.get('courseTitle'),
                    'lecturerName': room.get('lecturerName'),
                    'university':   room.get('university'),
                    'code':         room.get('code'),
                }
            },
            message='Joined room successfully'
        )

    except Exception as e:
        return safe_error(e, 'Could not join room')


# ── POST /api/rooms/<room_id>/leave ───────────────────────
@rooms_bp.route('/<room_id>/leave', methods=['POST'])
@require_auth
def leave_room(room_id):
    """
    Student leaves a room
    Updates attendance record with duration
    """
    try:
        uid  = request.current_user['uid']
        data = request.get_json() or {}
        db   = get_firestore()

        attendance_id = data.get('attendanceId')
        if not attendance_id:
            return error_response('attendanceId is required', 400)

        att_ref = db.collection('attendance').document(str(attendance_id))
        att_doc = att_ref.get()
        record  = att_doc.to_dict() if att_doc.exists else None

        # Only the student who owns this record, for this room, may close it
        if not record or record.get('studentId') != uid or record.get('roomId') != room_id:
            return error_response('Attendance record not found', 404)

        if record.get('leftAt'):
            return success_response(message='Left room successfully')

        # Duration is calculated here, never taken from the browser
        now    = datetime.now(timezone.utc)
        joined = _to_dt(record.get('joinedAt'))
        duration = int((now - joined).total_seconds()) if joined else 0
        duration = max(0, min(duration, MAX_LIVE_S))

        att_ref.update({
            'leftAt':          now_timestamp(),
            'durationSeconds': duration,
        })

        return success_response(message='Left room successfully')

    except Exception as e:
        return safe_error(e, 'Could not record leave')


# ── GET /api/rooms/<room_id> ──────────────────────────────
@rooms_bp.route('/<room_id>', methods=['GET'])
@require_auth
def get_room(room_id):
    """
    Get a single room by ID
    """
    try:
        db       = get_firestore()
        room_doc = db.collection('rooms').document(room_id).get()

        if not room_doc.exists:
            return error_response('Room not found', 404)

        room_data       = room_doc.to_dict()
        room_data['id'] = room_doc.id

        return success_response(data={'room': room_data})

    except Exception as e:
        return safe_error(e, 'Could not get room')


# ============================================================
# GHOST ROOM CLEANUP
# A room is "live" only while the lecturer's page keeps sending
# a heartbeat. If the lecturer swipes the app away, loses network
# or forgets to tap End, the room is ended automatically and the
# LiveKit room is deleted so it stops using audio minutes.
# ============================================================

HEARTBEAT_TIMEOUT_S = int(os.environ.get('ROOM_HEARTBEAT_TIMEOUT_S', 5 * 60))   # lecturer gone
EMPTY_TIMEOUT_S     = int(os.environ.get('ROOM_EMPTY_TIMEOUT_S', 30 * 60))      # no students
MAX_LIVE_S          = int(os.environ.get('ROOM_MAX_LIVE_S', 4 * 60 * 60))       # hard cap
LEGACY_GRACE_S      = 30 * 60   # rooms started before heartbeats existed
SWEEP_MIN_GAP_S     = 20

_last_sweep = {'at': 0.0}

END_MESSAGES = {
    'lecturer_gone': 'Lecturer disconnected',
    'no_students':   'No students joined for 30 minutes',
    'max_duration':  'Reached the 4 hour limit',
}


def _to_dt(value):
    """Firestore timestamp, datetime or ISO string -> timezone-aware UTC datetime."""
    if value is None:
        return None
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace('Z', '+00:00'))
        except ValueError:
            return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return None


def _stale_reason(room, now):
    """Return why a live room should be ended, or None if it is healthy."""
    started   = _to_dt(room.get('startedAt')) or _to_dt(room.get('startTime'))
    heartbeat = _to_dt(room.get('lastHeartbeat'))

    if started and (now - started).total_seconds() > MAX_LIVE_S:
        return 'max_duration'

    ref = heartbeat or started or _to_dt(room.get('updatedAt'))
    if ref is None:
        return 'lecturer_gone'
    limit = HEARTBEAT_TIMEOUT_S if heartbeat else LEGACY_GRACE_S
    if (now - ref).total_seconds() > limit:
        return 'lecturer_gone'

    if heartbeat:
        last_student = _to_dt(room.get('lastStudentAt')) or started
        if last_student and (now - last_student).total_seconds() > EMPTY_TIMEOUT_S:
            return 'no_students'
    return None


def _delete_livekit_room(room_id):
    """Close the LiveKit room (kicks everyone). Best effort, never raises."""
    try:
        api_key    = os.environ.get('LIVEKIT_API_KEY')
        api_secret = os.environ.get('LIVEKIT_API_SECRET')
        url        = os.environ.get('LIVEKIT_URL', '')
        if not (api_key and api_secret and url):
            return
        http_url = url.replace('wss://', 'https://').replace('ws://', 'http://').rstrip('/')
        now = int(time.time())
        token = jwt.encode(
            {'iss': api_key, 'nbf': now - 10, 'exp': now + 60,
             'video': {'roomCreate': True}},
            api_secret, algorithm='HS256')
        requests.post(
            http_url + '/twirp/livekit.RoomService/DeleteRoom',
            headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'},
            json={'room': 'room-' + room_id},
            timeout=4)
    except Exception as e:
        logger.warning('LiveKit room delete failed for %s: %s', room_id, e)


def _end_stale_room(db, rtdb, room_id, room, reason, now):
    """Mark one room ended (only if it is still live) and close its LiveKit room."""
    from firebase_admin import firestore as fb_firestore

    room_ref = db.collection('rooms').document(room_id)
    started   = _to_dt(room.get('startedAt')) or _to_dt(room.get('startTime'))
    heartbeat = _to_dt(room.get('lastHeartbeat'))
    end_at    = heartbeat or now
    duration  = int((end_at - started).total_seconds()) if started else 0
    duration  = max(duration, 0)
    peak      = room.get('peakStudents', 0) or 0

    @fb_firestore.transactional
    def _txn(txn):
        snap = room_ref.get(transaction=txn)
        if not snap.exists or snap.to_dict().get('status') != 'live':
            return False
        txn.update(room_ref, {
            'status':    'ended',
            'endedAt':   now_timestamp(),
            'updatedAt': now_timestamp(),
            'endReason': reason,
            'lastSession': {
                'peakStudents':    peak,
                'durationSeconds': duration,
                'avgAttendance':   0,
                'duration':        format_duration(duration),
            },
        })
        return True

    if not _txn(db.transaction()):
        return False   # someone else (the lecturer) already ended it

    try:
        rtdb.child(f'rooms/{room_id}').update({
            'isLive': False, 'status': 'ended',
            'endedAt': now_timestamp(), 'endReason': reason,
        })
    except Exception as e:
        logger.warning('RTDB update failed for %s: %s', room_id, e)

    try:
        db.collection('analytics').add({
            'lecturerId':      room.get('lecturerId'),
            'roomId':          room_id,
            'courseCode':      room.get('courseCode'),
            'courseTitle':     room.get('courseTitle'),
            'university':      room.get('university'),
            'faculty':         room.get('faculty'),
            'department':      room.get('department'),
            'peakStudents':    peak,
            'durationSeconds': duration,
            'duration':        format_duration(duration),
            'date':            now_timestamp(),
            'autoEnded':       True,
            'endReason':       reason,
        })
    except Exception as e:
        logger.warning('Analytics save failed for %s: %s', room_id, e)

    _delete_livekit_room(room_id)
    logger.info('Auto-ended room %s (%s)', room_id, reason)
    return True


def _sweep_stale_rooms(db, rtdb, force=False):
    """End every live room that has gone stale. Returns how many were ended."""
    if not force and time.time() - _last_sweep['at'] < SWEEP_MIN_GAP_S:
        return 0
    _last_sweep['at'] = time.time()

    now = datetime.now(timezone.utc)
    ended = 0
    for doc in db.collection('rooms').where('status', '==', 'live').stream():
        room = doc.to_dict()
        reason = _stale_reason(room, now)
        if reason and _end_stale_room(db, rtdb, doc.id, room, reason, now):
            ended += 1
    return ended


# ── POST /api/rooms/sweep ─────────────────────────────────
@rooms_bp.route('/sweep', methods=['POST'])
@require_auth
def sweep_rooms():
    """Any signed-in page can call this; it ends ghost rooms (safe to call often)."""
    try:
        ended = _sweep_stale_rooms(get_firestore(), get_realtime_db())
        return success_response(data={'ended': ended})
    except Exception as e:
        return safe_error(e, 'Sweep failed')
