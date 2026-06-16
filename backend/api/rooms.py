# ============================================================
# LectureCast — api/rooms.py
# Room management endpoints
# ============================================================

from flask import Blueprint, request
from backend.services.firebase import get_firestore, get_realtime_db
from backend.utils.helpers import (
    success_response, error_response,
    require_auth, require_lecturer, require_student,
    validate_required_fields, generate_room_code,
    now_timestamp, format_duration
)

rooms_bp = Blueprint('rooms', __name__)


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
        return error_response(f'Could not create room: {str(e)}', 500)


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
        return error_response(f'Could not get rooms: {str(e)}', 500)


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
        return error_response(f'Could not get live rooms: {str(e)}', 500)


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

        return success_response(data={'room': room_data})

    except Exception as e:
        return error_response(f'Search failed: {str(e)}', 500)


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

        return success_response(
            data={'roomId': room_id, 'status': 'live'},
            message='Broadcast started successfully'
        )

    except Exception as e:
        return error_response(f'Could not start broadcast: {str(e)}', 500)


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
        return error_response(f'Could not stop broadcast: {str(e)}', 500)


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
        return error_response(f'Could not delete room: {str(e)}', 500)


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
        return error_response(f'Could not join room: {str(e)}', 500)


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
        duration      = data.get('durationSeconds', 0)

        if attendance_id:
            db.collection('attendance')\
                .document(attendance_id)\
                .update({
                    'leftAt':          now_timestamp(),
                    'durationSeconds': duration,
                })

        return success_response(message='Left room successfully')

    except Exception as e:
        return error_response(f'Could not record leave: {str(e)}', 500)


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
        return error_response(f'Could not get room: {str(e)}', 500)
