# ============================================================
# LectureCast — api/rooms.py
# Room management endpoints
# ============================================================

import logging
import hashlib
import math
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone

import hmac

import requests
from firebase_admin import firestore as fb_firestore
from flask import Blueprint, jsonify, request
from jose import jwt
from backend.services.firebase import get_firestore, get_realtime_db
from backend.services.notifications import create_notification, notify_many, admin_uids
from backend.utils.helpers import (
    success_response, error_response, safe_error,
    require_auth, require_lecturer, require_student,
    validate_required_fields, generate_room_code,
    now_timestamp, format_duration
)

rooms_bp = Blueprint('rooms', __name__)
logger = logging.getLogger(__name__)

DEFAULT_GEOFENCE_RADIUS_KM = 1.0
MAX_GEOFENCE_RADIUS_KM = 5.0
PHONE_ACTIVATION_TTL_SECONDS = 8 * 60
PHONE_LOCATION_MAX_ACCURACY_METERS = 150


def _safe_radius(value):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return DEFAULT_GEOFENCE_RADIUS_KM
    return max(0.1, min(MAX_GEOFENCE_RADIUS_KM, round(value, 2)))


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
            'joiningOpen':  True,
            'attendanceOpen': True,
            'geofenceRadiusKm': _safe_radius(data.get('geofenceRadiusKm')),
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
    """Fan out live notices once per start; retries skip already-created records."""
    started = room.get('startedAt')
    if not started:
        result = {'status': 'failed', 'complete': False, 'notified': 0,
                  'skipped': 0, 'failed': 0, 'error': 'missing_started_at'}
        logger.error('Live notification cannot run without startedAt',
                     extra={'room_id': room_id})
        return result

    try:
        notified_at = _to_dt(room.get('liveNotifiedAt'))
        started_at = _to_dt(started)
        if notified_at and started_at and notified_at >= started_at:
            return {'status': 'complete', 'complete': True,
                    'notified': room.get('liveNotificationNotified', 0),
                    'skipped': room.get('liveNotificationSkipped', 0),
                    'failed': 0,
                    'push_failed': room.get('liveNotificationPushFailed', 0),
                    'no_active_tokens': room.get('liveNotificationNoActiveTokens', 0),
                    'already_complete': True}

        students = (db.collection('users')
                    .where('role', '==', 'student')
                    .where('university', '==', room.get('university'))
                    .where('department', '==', room.get('department'))
                    .limit(500).stream())
        sent = skipped = failed = push_failed = no_tokens = 0
        name = room.get('courseCode') or room.get('courseTitle') or 'Your lecture'
        start_key = started.isoformat() if isinstance(started, datetime) else str(started)
        for stu in students:
            try:
                notification_id = uuid.uuid5(
                    uuid.NAMESPACE_URL, f'lecturecast:room-live:{room_id}:{start_key}:{stu.id}'
                ).hex
                notification_id_result = create_notification(
                    stu.id, 'Class is live', f"{name} has just started.",
                    notification_type='room_live', data={'roomId': room_id},
                    link='student-dashboard.html', idempotency_key=notification_id,
                    return_details=True,
                )
                if notification_id_result is None:
                    skipped += 1  # category preference suppressed delivery
                else:
                    sent += 1
                    push_failed += int(notification_id_result['push_status'] in ('failed', 'partial'))
                    no_tokens += int(notification_id_result['push_status'] == 'no_tokens')
            except Exception:
                failed += 1
                logger.exception('Live notification recipient failed',
                                 extra={'room_id': room_id, 'student_id': stu.id})

        complete = failed == 0 and push_failed == 0 and no_tokens == 0
        result = {'status': 'complete' if complete else 'partial',
                  'complete': complete, 'notified': sent, 'skipped': skipped,
                  'failed': failed, 'push_failed': push_failed,
                  'no_active_tokens': no_tokens}
        update = {
            'liveNotificationStatus': result['status'],
            'liveNotificationNotified': sent,
            'liveNotificationSkipped': skipped,
            'liveNotificationFailed': failed,
            'liveNotificationPushFailed': push_failed,
            'liveNotificationNoActiveTokens': no_tokens,
            'liveNotificationUpdatedAt': datetime.now(timezone.utc),
        }
        if complete:
            update['liveNotifiedAt'] = datetime.now(timezone.utc)
        db.collection('rooms').document(room_id).update(update)
        logger.info('Live notification fan-out finished',
                    extra={'room_id': room_id, **result})
        return result
    except Exception as exc:
        logger.exception('Live notification fan-out failed',
                         extra={'room_id': room_id})
        return {'status': 'failed', 'complete': False, 'notified': 0,
                'skipped': 0, 'failed': 1, 'push_failed': 0,
                'no_active_tokens': 0, 'error': type(exc).__name__}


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
        outcome = _notify_students_live(db, room_id, room)
        if not outcome.get('complete'):
            return jsonify({'success': False,
                            'message': 'Some live notifications could not be processed; retry is safe.',
                            'data': outcome}), 503
        return success_response(data=outcome, message='Live notifications processed')
    except Exception as e:
        return safe_error(e, 'Could not send notifications')


# ── POST /api/rooms/<room_id>/controls ────────────────────
@rooms_bp.route('/<room_id>/controls', methods=['POST'])
@require_lecturer
def update_live_controls(room_id):
    """Update only the lecturer's live access and attendance controls."""
    try:
        uid = request.current_user['uid']
        data = request.get_json(silent=True) or {}
        db = get_firestore()
        rtdb = get_realtime_db()
        ref = db.collection('rooms').document(room_id)
        snap = ref.get()
        if not snap.exists:
            return error_response('Room not found', 404)
        room = snap.to_dict() or {}
        if room.get('lecturerId') != uid:
            return error_response('You can only change controls for your own class', 403)
        if room.get('status') == 'ended':
            return error_response('This class has ended', 400)

        updates = {}
        if 'joiningOpen' in data:
            updates['joiningOpen'] = bool(data['joiningOpen'])
            if not data['joiningOpen']:
                updates['joiningClosedAt'] = now_timestamp()
        if 'attendanceOpen' in data:
            updates['attendanceOpen'] = bool(data['attendanceOpen'])
            if not data['attendanceOpen']:
                updates['attendanceClosedAt'] = now_timestamp()
        if 'chatOpen' in data:
            if not isinstance(data['chatOpen'], bool):
                return error_response('chatOpen must be true or false', 400)
            updates['chatOpen'] = data['chatOpen']
            updates['chatUpdatedAt'] = now_timestamp()
        if 'geofenceRadiusKm' in data:
            if room.get('status') == 'live':
                return error_response('The location range cannot be changed while the class is live', 400)
            updates['geofenceRadiusKm'] = _safe_radius(data['geofenceRadiusKm'])
        if not updates:
            return error_response('No class control was provided', 400)
        updates['updatedAt'] = now_timestamp()
        ref.update(updates)
        rtdb.child(f'rooms/{room_id}').update({k: v for k, v in updates.items() if k != 'updatedAt'})
        return success_response(data=updates, message='Class controls updated')
    except Exception as e:
        return safe_error(e, 'Could not update class controls')


# ── POST /api/rooms/<room_id>/messages ─────────────────────
@rooms_bp.route('/<room_id>/messages', methods=['POST'])
@require_student
def create_live_message(room_id):
    """Create a shared class message after checking room state and membership."""
    try:
        uid = request.current_user['uid']
        profile = request.current_profile
        db = get_firestore()
        room_doc = db.collection('rooms').document(room_id).get()
        if not room_doc.exists:
            return error_response('Room not found', 404)
        room = room_doc.to_dict() or {}
        if room.get('status') != 'live':
            return error_response('This class is not live right now.', 400)
        if room.get('chatOpen', True) is not True:
            return error_response('chat_closed', 403)

        attendance = list(db.collection('attendance')
            .where('studentId', '==', uid)
            .where('roomId', '==', room_id)
            .limit(10).stream())
        if not any((doc.to_dict() or {}).get('leftAt') is None for doc in attendance):
            return error_response('Join the live class before sending a message.', 403)

        body = request.get_json(silent=True) or {}
        text = body.get('text')
        if not isinstance(text, str) or not text.strip():
            return error_response('Message text is required.', 400)
        text = text.strip()
        if len(text) > 500:
            return error_response('Messages must be 500 characters or fewer.', 400)

        message_id = uuid.uuid4().hex
        payload = {
            'studentId': uid,
            'studentName': str(profile.get('fullName') or 'Student')[:120],
            'text': text,
            'timestamp': int(time.time() * 1000),
            'likes': 0,
            'likedBy': {},
            'answered': False,
        }
        get_realtime_db().child(f'rooms/{room_id}/questions/{message_id}').set(payload)
        return success_response(data={'id': message_id, 'message': payload}, message='Message sent')
    except Exception as e:
        return safe_error(e, 'Could not send the message')


# ── DELETE /api/rooms/<room_id>/questions/<message_id> ─────
@rooms_bp.route('/<room_id>/questions/<message_id>', methods=['DELETE'])
@require_lecturer
def delete_live_message(room_id, message_id):
    """Let only the room's lecturer remove a message from the shared feed."""
    try:
        uid = request.current_user['uid']
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', message_id):
            return error_response('Invalid message ID', 400)
        db = get_firestore()
        room_doc = db.collection('rooms').document(room_id).get()
        if not room_doc.exists:
            return error_response('Room not found', 404)
        if (room_doc.to_dict() or {}).get('lecturerId') != uid:
            return error_response('You can only moderate your own class.', 403)
        ref = get_realtime_db().child(f'rooms/{room_id}/questions/{message_id}')
        if ref.get() is None:
            return error_response('Message not found', 404)
        ref.delete()
        return success_response(message='Message removed from the class chat')
    except Exception as e:
        return safe_error(e, 'Could not remove the message')


# ── POST /api/rooms/<room_id>/phone-activation ────────────
@rooms_bp.route('/<room_id>/phone-activation', methods=['POST'])
@require_lecturer
def begin_phone_activation(room_id):
    """Create a short-lived, single-use ticket for the lecturer's phone GPS fix."""
    try:
        uid = request.current_user['uid']
        db = get_firestore()
        room_ref = db.collection('rooms').document(room_id)
        room_doc = room_ref.get()
        if not room_doc.exists:
            return error_response('Room not found', 404)
        room = room_doc.to_dict() or {}
        if room.get('lecturerId') != uid:
            return error_response('You can only activate your own class', 403)
        if room.get('status') in ('live', 'ended'):
            return error_response('This class can no longer be activated', 409)

        ticket = secrets.token_urlsafe(32)
        expires_at = datetime.now(timezone.utc) + timedelta(seconds=PHONE_ACTIVATION_TTL_SECONDS)
        room_ref.update({
            'status': 'waiting_for_location',
            'phoneActivationTokenHash': hashlib.sha256(ticket.encode('utf-8')).hexdigest(),
            'phoneActivationExpiresAt': expires_at,
            'updatedAt': now_timestamp(),
        })
        try:
            get_realtime_db().child(f'rooms/{room_id}').update({
                'status': 'waiting_for_location', 'isLive': False, 'updatedAt': now_timestamp(),
            })
        except Exception:
            logger.exception('Could not mirror waiting-for-location state for room %s', room_id)

        return success_response(data={
            'ticket': ticket,
            'roomCode': str(room.get('code') or '').upper(),
            'expiresAt': expires_at.isoformat(),
        }, message='Waiting for the lecturer phone location')
    except Exception as e:
        return safe_error(e, 'Could not prepare phone location activation')


# ── POST /api/rooms/<room_id>/activate-phone-location ─────
@rooms_bp.route('/<room_id>/activate-phone-location', methods=['POST'])
@require_lecturer
def activate_phone_location(room_id):
    """Validate ownership, room code, expiry and one-time ticket before storing phone GPS."""
    try:
        uid = request.current_user['uid']
        payload = request.get_json(silent=True) or {}
        code = str(payload.get('code') or '').strip().upper()
        ticket = str(payload.get('ticket') or '')
        try:
            lat = float(payload.get('lat'))
            lng = float(payload.get('lng'))
            accuracy = float(payload.get('accuracy'))
        except (TypeError, ValueError):
            return error_response('A valid phone GPS location is required', 400)
        if not re.fullmatch(r'[A-Z0-9]{6}', code) or not ticket or len(ticket) > 256:
            return error_response('The activation link is invalid or expired', 400)
        if not all(math.isfinite(value) for value in (lat, lng, accuracy)) or not (-90 <= lat <= 90) or not (-180 <= lng <= 180):
            return error_response('The phone GPS coordinates are invalid', 400)
        if accuracy < 0 or accuracy > PHONE_LOCATION_MAX_ACCURACY_METERS:
            return error_response('GPS accuracy is too low. Enable precise location and try again.', 400)

        db = get_firestore()
        room_ref = db.collection('rooms').document(room_id)
        ticket_hash = hashlib.sha256(ticket.encode('utf-8')).hexdigest()
        captured_at = datetime.now(timezone.utc)
        location = {'lat': lat, 'lng': lng, 'accuracy': accuracy, 'capturedAt': captured_at}

        @fb_firestore.transactional
        def commit_activation(transaction):
            snapshot = transaction.get(room_ref)
            if not snapshot.exists:
                return 'not_found'
            room = snapshot.to_dict() or {}
            if room.get('lecturerId') != uid:
                return 'forbidden'
            if str(room.get('code') or '').upper() != code:
                return 'code_mismatch'
            if room.get('status') != 'waiting_for_location':
                return 'not_waiting'
            expected_hash = str(room.get('phoneActivationTokenHash') or '')
            if not expected_hash or not hmac.compare_digest(expected_hash, ticket_hash):
                return 'invalid_ticket'
            expiry = room.get('phoneActivationExpiresAt')
            try:
                expiry_ts = expiry.timestamp()
            except (AttributeError, TypeError, ValueError):
                return 'expired'
            if expiry_ts <= captured_at.timestamp():
                return 'expired'
            transaction.update(room_ref, {
                'status': 'active',
                'roomLat': lat,
                'roomLng': lng,
                'roomLocationCapturedAt': captured_at,
                'roomLocationAccuracy': accuracy,
                'lecturerLocation': location,
                'activationSource': 'phone',
                'activatedAt': captured_at,
                'phoneActivationTokenHash': None,
                'phoneActivationExpiresAt': None,
                'updatedAt': now_timestamp(),
            })
            return 'ok'

        result = commit_activation(db.transaction())
        status_by_result = {
            'not_found': (404, 'Room not found'),
            'forbidden': (403, 'You can only activate your own class'),
            'code_mismatch': (400, 'The room code does not match this activation request'),
            'not_waiting': (409, 'This class is no longer waiting for a phone location'),
            'invalid_ticket': (403, 'This activation link has already been used or is invalid'),
            'expired': (410, 'This activation link has expired. Request a fresh QR code on the laptop.'),
        }
        if result != 'ok':
            status, message = status_by_result.get(result, (409, 'Could not activate this class'))
            return error_response(message, status)

        try:
            get_realtime_db().child(f'rooms/{room_id}').update({
                'status': 'active', 'isLive': False, 'roomLat': lat, 'roomLng': lng,
                'roomLocationAccuracy': accuracy,
                'lecturerLocation': {'lat': lat, 'lng': lng, 'accuracy': accuracy},
                'updatedAt': now_timestamp(),
            })
        except Exception:
            logger.exception('Could not mirror phone location for room %s', room_id)
        return success_response(data={'roomId': room_id, 'roomCode': code, 'status': 'active'},
                                message='Phone location confirmed')
    except Exception as e:
        return safe_error(e, 'Could not save phone location')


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

        if room.get('status') == 'live':
            return error_response('Room is already live', 400)
        if room.get('status') != 'active' or not isinstance(room.get('roomLat'), (int, float)) or not isinstance(room.get('roomLng'), (int, float)):
            return error_response('Confirm this class location from the lecturer phone before going live', 409)

        # Update Firestore
        room_ref.update({
            'status':    'live',
            'joiningOpen': room.get('joiningOpen', True),
            'attendanceOpen': room.get('attendanceOpen', True),
            'chatOpen': room.get('chatOpen', True),
            'geofenceRadiusKm': _safe_radius(room.get('geofenceRadiusKm')),
            'startedAt': now_timestamp(),
            'startTime': now_timestamp(),
            'lastHeartbeat': now_timestamp(),
            'lastStudentAt': now_timestamp(),
            'studentCount': 0,
            'peakStudents': 0,
            'scheduleStatus': 'started' if room.get('scheduleStatus') == 'scheduled' else room.get('scheduleStatus'),
            'updatedAt': now_timestamp(),
        })

        # Update Realtime DB
        rtdb.child(f'rooms/{room_id}').update({
            'isLive':    True,
            'status':    'live',
            'chatOpen': room.get('chatOpen', True),
            'startedAt': now_timestamp(),
            'startTime': now_timestamp(),
        })

        notification_outcome = _notify_students_live(
            db, room_id, room_ref.get().to_dict() or room)

        return success_response(
            data={'roomId': room_id, 'status': 'live',
                  'notification': notification_outcome},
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

        if room['status'] == 'ended':
            return error_response(
                'Ended classes are kept for attendance records', 400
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


# ── POST /api/rooms/<room_id>/attendance ──────────────────
@rooms_bp.route('/<room_id>/attendance', methods=['POST'])
@require_student
def create_attendance(room_id):
    """Create attendance only while the lecturer has attendance open."""
    try:
        uid = request.current_user['uid']
        profile = request.current_profile
        db = get_firestore()
        snap = db.collection('rooms').document(room_id).get()
        if not snap.exists:
            return error_response('This class could not be found.', 404)
        room = snap.to_dict() or {}
        if room.get('status') != 'live':
            return error_response('This class is not live right now.', 400)
        if room.get('attendanceOpen', True) is not True:
            return error_response('attendance_closed', 403)
        data = request.get_json(silent=True) or {}
        ref = db.collection('attendance').add({
            'studentId': uid, 'studentName': profile.get('fullName', ''),
            'matricNumber': profile.get('studentId', ''), 'roomId': room_id,
            'courseCode': room.get('courseCode', ''), 'courseTitle': room.get('courseTitle', ''),
            'university': room.get('university', ''), 'faculty': room.get('faculty', ''),
            'department': room.get('department', ''), 'lecturerId': room.get('lecturerId', ''),
            'joinedAt': now_timestamp(), 'leftAt': None, 'durationSeconds': 0,
            'locationVerified': bool(data.get('locationVerified')), 'distanceKm': data.get('distanceKm')
        })
        return success_response(data={'attendanceId': ref[1].id}, message='Attendance recorded')
    except Exception as e:
        return safe_error(e, 'Could not record attendance')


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
        if room.get('joiningOpen', True) is not True:
            return error_response('joining_closed', 403)
        if room.get('attendanceOpen', True) is not True:
            return error_response('attendance_closed', 403)

        # Record attendance
        attendance_ref = db.collection('attendance').add({
            'studentId':   uid,
            'studentName': profile.get('fullName', ''),
            'matricNumber': profile.get('studentId', ''),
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
    try:
        _notify_class_ended(db, room_id, room, reason, peak=peak, duration=duration)
    except Exception:
        logger.exception('Class-ended notifications failed for %s', room_id)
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



# ══════════════════════════════════════════════════════════
#  Scheduling, class-ended notifications and the scheduled tick
# ══════════════════════════════════════════════════════════
MISSED_GRACE_S = int(os.environ.get('SCHEDULE_MISSED_GRACE_S', 30 * 60))
MAX_AHEAD_DAYS = 180


def _room_label(room):
    return (room.get('courseCode') or room.get('courseTitle') or 'Your class')


def _fmt_when(dt, tz_min):
    """Readable local time, e.g. 'Mon 30 Nov, 10:00 AM'."""
    try:
        local = dt + timedelta(minutes=int(tz_min if tz_min is not None else 60))
        hour = local.strftime('%I').lstrip('0') or '12'
        return '%s %d %s, %s:%s %s' % (local.strftime('%a'), local.day, local.strftime('%b'),
                                       hour, local.strftime('%M'), local.strftime('%p'))
    except Exception:
        return dt.isoformat()


def _student_ids_for(db, room):
    """Students in the room's university + department."""
    q = (db.collection('users')
         .where('role', '==', 'student')
         .where('university', '==', room.get('university'))
         .where('department', '==', room.get('department'))
         .limit(1000))
    return [d.id for d in q.stream()]


def _new_room_code(rtdb):
    for _ in range(10):
        candidate = generate_room_code()
        if rtdb.child(f'roomCodes/{candidate}').get() is None:
            return candidate
    return None


def _spawn_next_week(db, rtdb, room_id, room, at):
    """Weekly repeat: make next week's room (a new, separate class)."""
    code = _new_room_code(rtdb)
    if not code:
        return None
    next_at = at + timedelta(days=7)
    data = {
        'code':         code,
        'courseCode':   room.get('courseCode', ''),
        'courseTitle':  room.get('courseTitle', ''),
        'university':   room.get('university', ''),
        'faculty':      room.get('faculty', ''),
        'department':   room.get('department', ''),
        'lecturerId':   room.get('lecturerId', ''),
        'lecturerName': room.get('lecturerName', ''),
        'status':       'idle',
        'studentCount': 0,
        'startTime':    None,
        'scheduledAt':  next_at,
        'scheduleStatus': 'scheduled',
        'repeatWeekly': True,
        'tzOffsetMin':  room.get('tzOffsetMin', 60),
        'scheduleReminders': {},
        'createdAt':    fb_firestore.SERVER_TIMESTAMP,
        'updatedAt':    fb_firestore.SERVER_TIMESTAMP,
    }
    ref = db.collection('rooms').add(data)
    new_id = ref[1].id
    rtdb.child(f'rooms/{new_id}').set({
        'id': new_id, 'code': code,
        'courseCode': data['courseCode'], 'courseTitle': data['courseTitle'],
        'university': data['university'], 'faculty': data['faculty'],
        'department': data['department'], 'lecturerId': data['lecturerId'],
        'lecturerName': data['lecturerName'], 'isLive': False, 'studentCount': 0,
    })
    rtdb.child(f'roomCodes/{code}').set(new_id)
    return new_id


# ── POST /api/rooms/<room_id>/schedule ────────────────────
@rooms_bp.route('/<room_id>/schedule', methods=['POST'])
@require_lecturer
def schedule_room(room_id):
    """Schedule (or reschedule) a class that has not started."""
    try:
        uid  = request.current_user['uid']
        body = request.get_json(silent=True) or {}
        db   = get_firestore()
        ref  = db.collection('rooms').document(room_id)
        snap = ref.get()
        if not snap.exists:
            return error_response('Room not found', 404)
        room = snap.to_dict() or {}
        if room.get('lecturerId') != uid:
            return error_response('You can only schedule your own rooms', 403)
        if room.get('status') != 'idle':
            return error_response('Only a class that has not started can be scheduled', 400)

        when = _to_dt(body.get('scheduledAt'))
        if when is None:
            return error_response('Choose a valid date and time', 400)
        now = datetime.now(timezone.utc)
        if when < now + timedelta(minutes=2):
            return error_response('Pick a time at least a few minutes from now', 400)
        if when > now + timedelta(days=MAX_AHEAD_DAYS):
            return error_response('That date is too far ahead', 400)

        try:
            tz_min = int(body.get('tzOffsetMin', 60))
            tz_min = max(-720, min(tz_min, 840))
        except (TypeError, ValueError):
            tz_min = 60

        was_scheduled = room.get('scheduleStatus') == 'scheduled'
        ref.update({
            'scheduledAt':       when,
            'scheduleStatus':    'scheduled',
            'repeatWeekly':      bool(body.get('repeatWeekly')),
            'tzOffsetMin':       tz_min,
            'scheduleReminders': {},
            'updatedAt':         fb_firestore.SERVER_TIMESTAMP,
        })

        notified = 0
        try:
            room['tzOffsetMin'] = tz_min
            title = 'Class rescheduled' if was_scheduled else 'New class scheduled'
            text  = '%s is set for %s.' % (_room_label(room), _fmt_when(when, tz_min))
            notified = notify_many(_student_ids_for(db, room), title, text,
                                   category='classes', notification_type='class_scheduled',
                                   data={'roomId': room_id}, link='student-dashboard.html')
        except Exception:
            logger.exception('Schedule notifications failed for %s', room_id)

        return success_response(data={'roomId': room_id, 'notified': notified},
                                message='Class scheduled')
    except Exception as e:
        return safe_error(e, 'Could not schedule the class')


# ── POST /api/rooms/<room_id>/unschedule ──────────────────
@rooms_bp.route('/<room_id>/unschedule', methods=['POST'])
@require_lecturer
def unschedule_room(room_id):
    """Cancel a scheduled class (it goes back to 'Not started')."""
    try:
        uid  = request.current_user['uid']
        db   = get_firestore()
        ref  = db.collection('rooms').document(room_id)
        snap = ref.get()
        if not snap.exists:
            return error_response('Room not found', 404)
        room = snap.to_dict() or {}
        if room.get('lecturerId') != uid:
            return error_response('You can only change your own rooms', 403)
        if room.get('status') != 'idle':
            return error_response('This class has already started', 400)

        was_scheduled = room.get('scheduleStatus') == 'scheduled'
        at = _to_dt(room.get('scheduledAt'))
        tz = room.get('tzOffsetMin', 60)
        ref.update({
            'scheduledAt':       fb_firestore.DELETE_FIELD,
            'scheduleStatus':    fb_firestore.DELETE_FIELD,
            'repeatWeekly':      fb_firestore.DELETE_FIELD,
            'scheduleReminders': fb_firestore.DELETE_FIELD,
            'updatedAt':         fb_firestore.SERVER_TIMESTAMP,
        })

        if was_scheduled:
            try:
                when = (' (' + _fmt_when(at, tz) + ')') if at else ''
                notify_many(_student_ids_for(db, room), 'Class cancelled',
                            '%s%s has been cancelled.' % (_room_label(room), when),
                            category='classes', notification_type='class_cancelled',
                            data={'roomId': room_id}, link='student-dashboard.html')
            except Exception:
                logger.exception('Cancel notifications failed for %s', room_id)

        return success_response(message='Schedule removed')
    except Exception as e:
        return safe_error(e, 'Could not remove the schedule')


# ── Class-ended notifications ─────────────────────────────
_END_TEXT = {
    'lecturer_gone': ('Your class ended automatically',
                      '%s was closed because your connection was lost for several minutes.'),
    'no_students':   ('Your class ended automatically',
                      '%s was closed because no students were in it for 30 minutes.'),
    'max_duration':  ('Your class reached the time limit',
                      '%s ran for the maximum time and was closed automatically.'),
    'admin_ended':   ('An admin ended your class',
                      '%s was ended by a LectureCast admin.'),
}


def _fmt_minutes(seconds):
    m = int(seconds // 60)
    if m >= 60:
        return '%dh %dm' % (m // 60, m % 60)
    return '%d min' % max(m, 1)


def _notify_class_ended(db, room_id, room, reason, peak=None, duration=None):
    """Tell the lecturer how the class ended and each student their attendance was recorded."""
    ref = db.collection('rooms').document(room_id)
    fresh = ref.get().to_dict() or {}
    if fresh.get('endNotifiedAt'):
        return
    ref.update({'endNotifiedAt': datetime.now(timezone.utc)})

    label = _room_label(room)
    session = fresh.get('lastSession') or {}
    peak = peak if peak is not None else session.get('peakStudents', 0)
    duration = duration if duration is not None else session.get('durationSeconds', 0)

    records = list(db.collection('attendance').where('roomId', '==', room_id).stream())
    students = {}
    for rec in records:
        d = rec.to_dict() or {}
        sid = d.get('studentId')
        if sid:
            students[sid] = max(students.get(sid, 0), int(d.get('durationSeconds') or 0))

    lecturer = room.get('lecturerId')
    skip_lecturer = bool(reason and reason.startswith('admin_') and reason != 'admin_ended')
    if lecturer and not skip_lecturer:
        title, text = _END_TEXT.get(reason, ('Class summary', '%s has ended.'))
        text = text % label
        facts = []
        if students:
            facts.append('%d student%s attended' % (len(students), '' if len(students) == 1 else 's'))
        if peak:
            facts.append('peak %s' % peak)
        if duration:
            facts.append(_fmt_minutes(duration))
        if facts:
            text += ' ' + ', '.join(facts).capitalize() + '. Attendance was saved.'
        create_notification(lecturer, title, text, notification_type='class_ended',
                            data={'roomId': room_id}, link='lecturer-attendance.html?room=' + room_id,
                            category='classes')

    for sid, secs in students.items():
        stayed = (' You stayed %s.' % _fmt_minutes(secs)) if secs >= 60 else ''
        create_notification(sid, 'Attendance recorded',
                            'Your attendance for %s was recorded.%s' % (label, stayed),
                            notification_type='attendance',
                            data={'roomId': room_id}, link='attendance-history.html',
                            category='attendance')


# ── POST /api/rooms/<room_id>/notify-ended ────────────────
@rooms_bp.route('/<room_id>/notify-ended', methods=['POST'])
@require_lecturer
def notify_ended(room_id):
    """Called by the lecturer page right after a class is ended normally."""
    try:
        uid  = request.current_user['uid']
        db   = get_firestore()
        snap = db.collection('rooms').document(room_id).get()
        if not snap.exists:
            return error_response('Room not found', 404)
        room = snap.to_dict() or {}
        if room.get('lecturerId') != uid:
            return error_response('You can only do this for your own rooms', 403)
        if room.get('status') != 'ended':
            return error_response('Room has not ended', 400)
        _notify_class_ended(db, room_id, room, None)
        return success_response(message='Done')
    except Exception as e:
        return safe_error(e, 'Could not send notifications')


# ── Scheduled tick (run every ~5 minutes by GitHub Actions) ──
def _tick_schedules(db, rtdb, now):
    out = {'reminders': 0, 'missed': 0, 'spawned': 0}
    for doc in db.collection('rooms').where('scheduleStatus', '==', 'scheduled').stream():
        try:
            room = doc.to_dict() or {}
            at = _to_dt(room.get('scheduledAt'))
            if not at:
                continue
            rid = doc.id
            label = _room_label(room)
            lecturer = room.get('lecturerId')
            mins = (at - now).total_seconds() / 60.0
            flags = dict(room.get('scheduleReminders') or {})
            changed = False

            if room.get('status') != 'idle':        # it started (or ended): nothing to remind
                doc.reference.update({'scheduleStatus': 'started'})
                if room.get('repeatWeekly') and not room.get('repeatSpawned'):
                    _spawn_next_week(db, rtdb, rid, room, at)
                    doc.reference.update({'repeatSpawned': True})
                    out['spawned'] += 1
                continue

            if 0 < mins <= 20 and not flags.get('stu'):
                flags['stu'] = True; changed = True
                notify_many(_student_ids_for(db, room), 'Class starting soon',
                            '%s starts in about %d minutes.' % (label, max(int(round(mins)), 1)),
                            category='classes', notification_type='class_reminder',
                            data={'roomId': rid}, link='student-dashboard.html')
                out['reminders'] += 1
            if 0 < mins <= 20 and not flags.get('lec15') and lecturer:
                flags['lec15'] = True; changed = True
                create_notification(lecturer, 'Your class starts soon',
                                    '%s is scheduled in about %d minutes.' % (label, max(int(round(mins)), 1)),
                                    notification_type='class_reminder', data={'roomId': rid},
                                    link='lecturer-rooms.html', category='classes')
                out['reminders'] += 1
            if 0 < mins <= 7 and not flags.get('lec5') and lecturer:
                flags['lec5'] = True; changed = True
                create_notification(lecturer, '5 minutes to go',
                                    '%s starts in 5 minutes. Open it and tap Start.' % label,
                                    notification_type='class_reminder', data={'roomId': rid},
                                    link='lecturer-rooms.html', category='classes')
                out['reminders'] += 1
            if mins <= 0 and not flags.get('lec0') and lecturer:
                flags['lec0'] = True; changed = True
                create_notification(lecturer, 'Time to start your class',
                                    "It's time for %s. Open it and tap Start." % label,
                                    notification_type='class_due', data={'roomId': rid},
                                    link='lecturer-rooms.html', category='classes')
                out['reminders'] += 1

            if mins <= -(MISSED_GRACE_S / 60.0):
                doc.reference.update({'scheduleStatus': 'missed', 'scheduleReminders': flags})
                if lecturer:
                    create_notification(lecturer, 'Class not started',
                                        '%s was not started and has been marked as missed.' % label,
                                        notification_type='class_missed', data={'roomId': rid},
                                        link='lecturer-rooms.html', category='classes')
                notify_many(_student_ids_for(db, room), 'Class did not start',
                            '%s did not start at the scheduled time.' % label,
                            category='classes', notification_type='class_missed',
                            data={'roomId': rid}, link='student-dashboard.html')
                out['missed'] += 1
                if room.get('repeatWeekly') and not room.get('repeatSpawned'):
                    _spawn_next_week(db, rtdb, rid, room, at)
                    doc.reference.update({'repeatSpawned': True})
                    out['spawned'] += 1
                continue

            if mins <= 0 and room.get('repeatWeekly') and not room.get('repeatSpawned'):
                _spawn_next_week(db, rtdb, rid, room, at)
                flags['spawned'] = True; changed = True
                doc.reference.update({'repeatSpawned': True})
                out['spawned'] += 1

            if changed:
                doc.reference.update({'scheduleReminders': flags})
        except Exception:
            logger.exception('Tick failed for scheduled room %s', doc.id)
    return out


def _tick_live_warnings(db, now):
    """Warn the lecturer ~5 minutes before a live class is closed automatically."""
    warned = 0
    for doc in db.collection('rooms').where('status', '==', 'live').stream():
        try:
            room = doc.to_dict() or {}
            lecturer = room.get('lecturerId')
            started = _to_dt(room.get('startedAt')) or _to_dt(room.get('startTime'))
            heartbeat = _to_dt(room.get('lastHeartbeat'))
            flags = dict(room.get('endWarned') or {})
            before = dict(flags)
            label = _room_label(room)

            if started:
                left = MAX_LIVE_S - (now - started).total_seconds()
                if 0 < left <= 6 * 60 and not flags.get('max') and lecturer:
                    flags['max'] = True
                    create_notification(lecturer, 'Class ending soon',
                                        '%s will end automatically in about 5 minutes (time limit).' % label,
                                        notification_type='class_ending', data={'roomId': doc.id},
                                        link='broadcaster.html?id=' + doc.id, category='classes')
                    warned += 1

            if heartbeat:
                last_student = _to_dt(room.get('lastStudentAt')) or started
                if last_student:
                    left = EMPTY_TIMEOUT_S - (now - last_student).total_seconds()
                    if 0 < left <= 6 * 60 and not flags.get('empty') and lecturer:
                        flags['empty'] = True
                        create_notification(lecturer, 'Class ending soon',
                                            '%s has had no students for a while and will end in about 5 minutes.' % label,
                                            notification_type='class_ending', data={'roomId': doc.id},
                                            link='broadcaster.html?id=' + doc.id, category='classes')
                        warned += 1
                    elif left > 6 * 60 and flags.get('empty'):
                        flags.pop('empty', None)

            if flags != before:
                doc.reference.update({'endWarned': flags})
        except Exception:
            logger.exception('Live warning failed for %s', doc.id)
    return warned


def _tick_pending_lecturers(db):
    """Tell admins about lecturers waiting for approval (once each)."""
    admins = admin_uids()
    if not admins:
        return 0
    count = 0
    q = db.collection('users').where('role', '==', 'lecturer').where('lecturerApproved', '==', False)
    for doc in q.stream():
        d = doc.to_dict() or {}
        if d.get('adminAlerted') or d.get('lecturerStatus') in ('rejected', 'revoked'):
            continue
        notify_many(admins, 'Lecturer waiting for approval',
                    '%s signed up as a lecturer.' % (d.get('fullName') or 'A new lecturer'),
                    category='admin', notification_type='admin_lecturer',
                    link='admin.html')
        doc.reference.update({'adminAlerted': True})
        count += 1
    return count


# ── POST /api/rooms/tick ──────────────────────────────────
@rooms_bp.route('/tick', methods=['POST'])
def tick():
    """Runs reminders and housekeeping. Protected by the CRON_SECRET header."""
    secret = os.environ.get('CRON_SECRET', '')
    given  = request.headers.get('X-Cron-Secret', '')
    if not secret or not hmac.compare_digest(given.encode(), secret.encode()):
        return error_response('Not allowed', 401)
    try:
        db, rtdb = get_firestore(), get_realtime_db()
        now = datetime.now(timezone.utc)
        result = {}
        result['liveWarnings'] = _tick_live_warnings(db, now)
        result['sweptRooms']   = _sweep_stale_rooms(db, rtdb, force=True)
        result['schedules']    = _tick_schedules(db, rtdb, now)
        result['pendingLecturers'] = _tick_pending_lecturers(db)
        return success_response(data=result, message='Tick complete')
    except Exception as e:
        return safe_error(e, 'Tick failed')
