# ============================================================
# LectureCast — backend/api/livekit.py
# Issues short-lived LiveKit access tokens (the "pass" to a live class).
#
# Why this is on the server:
#   * the LiveKit API secret must never reach the browser
#   * only the lecturer who owns a room may publish audio
#   * students only get a pass if the class is live AND they are
#     physically at the class (geofence checked here, so it cannot
#     be skipped by editing the page's JavaScript)
#
# Needs these environment variables (set them in Vercel):
#   LIVEKIT_URL         e.g. wss://your-project.livekit.cloud
#   LIVEKIT_API_KEY
#   LIVEKIT_API_SECRET
#   FIREBASE_CREDENTIALS   (service account JSON, already used by the backend)
# Optional:
#   GEOFENCE_KM         fallback default 1.0 for older rooms without a saved radius
#   GEOFENCE_REQUIRED   default off. Set to "true" in Vercel once class locations save reliably:
#                       a class with no saved location then refuses students instead of letting
#                       anyone join from anywhere.
# ============================================================

import math
import os
import time

from flask import Blueprint, request, jsonify
from jose import jwt
from firebase_admin import auth as fb_auth

from backend.services.firebase import init_firebase, get_firestore
from backend.utils.ratelimit import _allow
from backend.utils.lecturer_policy import trusted_lecturer_email

livekit_bp = Blueprint('livekit', __name__, url_prefix='/api/livekit')

TOKEN_TTL_SECONDS = 4 * 60 * 60   # a class never needs a pass longer than this


def _err(code, message, status):
    return jsonify({'error': code, 'message': message}), status


def _haversine_km(lat1, lng1, lat2, lng2):
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (math.sin(d_lat / 2) ** 2 +
         math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2)
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


@livekit_bp.route('/token', methods=['POST'])
def create_token():
    api_key = os.environ.get('LIVEKIT_API_KEY')
    api_secret = os.environ.get('LIVEKIT_API_SECRET')
    livekit_url = os.environ.get('LIVEKIT_URL')
    if not (api_key and api_secret and livekit_url):
        return _err('livekit_not_configured', 'The audio server is not configured yet.', 503)

    # ── Who is asking? ───────────────────────────────────────
    header = request.headers.get('Authorization', '')
    if not header.startswith('Bearer '):
        return _err('unauthorized', 'Please sign in.', 401)

    if init_firebase() is None:
        return _err('server_error', 'The server could not reach Firebase.', 500)

    try:
        decoded = fb_auth.verify_id_token(header.split('Bearer ', 1)[1])
    except Exception:
        return _err('unauthorized', 'Your session has expired. Please sign in again.', 401)
    uid = decoded['uid']

    # Per signed-in user (not per IP: a whole campus can share one IP). Generous, so a student
    # whose network keeps dropping can still reconnect, but a script cannot hammer the server.
    allowed, wait = _allow('livekit-token:' + uid, 20, 60)
    if not allowed:
        resp = jsonify({'error': 'rate_limited',
                        'message': 'Too many attempts. Please wait %d seconds and try again.' % wait})
        resp.status_code = 429
        resp.headers['Retry-After'] = str(wait)
        return resp

    body = request.get_json(silent=True) or {}
    room_id = body.get('roomId')
    if not isinstance(room_id, str) or not room_id or '/' in room_id:
        return _err('bad_request', 'Missing class.', 400)

    # ── Look up the class and the person ─────────────────────
    try:
        db = get_firestore()
        room_snap = db.collection('rooms').document(room_id).get()
        user_snap = db.collection('users').document(uid).get()
    except Exception:
        return _err('server_error', 'Could not read class details.', 500)

    if not room_snap.exists:
        return _err('not_found', 'This class does not exist.', 404)
    room = room_snap.to_dict() or {}
    user = user_snap.to_dict() if user_snap.exists else {}
    name = (user.get('fullName') or decoded.get('name') or 'Participant')[:60]

    if user.get('suspended') is True:
        return _err('suspended', 'This account has been suspended.', 403)

    # ── Decide what this person may do ───────────────────────
    if room.get('lecturerId') == uid:
        status = user.get('lecturerStatus')
        trusted = trusted_lecturer_email(
            user.get('email') or decoded.get('email'),
            email_verified=decoded.get('email_verified') is True,
        )
        if status in ('rejected', 'revoked'):
            return _err('not_approved', 'Your lecturer account is not approved.', 403)
        if trusted and user.get('lecturerApproved') is not True:
            try:
                db.collection('users').document(uid).update({
                    'lecturerApproved': True,
                    'lecturerStatus': 'approved',
                    'lecturerReviewNote': 'Approved automatically from institutional email domain',
                })
                user['lecturerApproved'] = True
                user['lecturerStatus'] = 'approved'
            except Exception:
                return _err('server_error', 'Could not verify lecturer approval.', 503)
        if user.get('lecturerApproved') is False:
            return _err('not_approved', 'Your lecturer account is not approved.', 403)
        role = 'lecturer'
        can_publish = True
    else:
        # Same rule as the rest of the app: an account with no role saved counts as a student.
        account_role = str(user.get('role') or 'student').strip().lower()
        if account_role != 'student':
            return _err('forbidden',
                        'Only students can join this class. This account is set as "%s".' % account_role[:20], 403)
        if room.get('status') != 'live':
            return _err('not_live', 'This class is not live right now.', 403)
        if room.get('joiningOpen', True) is not True:
            return _err('joining_closed',
                        'This class is already in progress and is no longer accepting new students. Please contact the lecturer if you should be admitted.', 403)

        role = 'student'
        can_publish = False

        # Geofence: if the lecturer's location is saved, the student must be near it
        room_lat, room_lng = room.get('roomLat'), room.get('roomLng')
        if _is_number(room_lat) and _is_number(room_lng):
            lat, lng = body.get('lat'), body.get('lng')
            if not (_is_number(lat) and _is_number(lng)):
                return _err('location_required', 'Location is required to join this class.', 403)
            try:
                limit_km = float(room.get('geofenceRadiusKm', os.environ.get('GEOFENCE_KM', '1.0')))
            except (TypeError, ValueError):
                limit_km = 1.0
            limit_km = max(0.1, min(5.0, limit_km))
            distance = _haversine_km(lat, lng, room_lat, room_lng)
            if distance > limit_km:
                return _err('too_far',
                            'You are outside the location range set for this class. Move closer to the classroom or contact the lecturer.', 403)
        elif os.environ.get('GEOFENCE_REQUIRED', '').strip().lower() == 'true':
            return _err('location_not_set',
                        'The lecturer has not set the class location yet. Please ask them to restart the class.', 403)

    # ── Build the LiveKit pass (a signed JWT) ────────────────
    now = int(time.time())
    claims = {
        'iss': api_key,
        'sub': uid,
        'name': name,
        'nbf': now - 10,
        'exp': now + TOKEN_TTL_SECONDS,
        'video': {
            'room': 'room-' + room_id,
            'roomJoin': True,
            'canPublish': can_publish,
            'canSubscribe': True,
            'canPublishData': False,
        },
    }
    token = jwt.encode(claims, api_secret, algorithm='HS256')

    return jsonify({'token': token, 'url': livekit_url, 'role': role, 'identity': uid,
                    'attendanceOpen': room.get('attendanceOpen', True),
                    'geofenceRadiusKm': room.get('geofenceRadiusKm', 1.0)})
