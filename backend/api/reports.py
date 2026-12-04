# ============================================================
# LectureCast — backend/api/reports.py
# "Report a problem": any signed-in user can send a report and see their own reports
# (with the reply, if support has written one).
#
#   POST /api/reports        send a report
#   GET  /api/reports/mine   my reports and their status / reply
#
# Reports are saved in the Firestore "reports" collection. Browsers cannot read or write that
# collection directly (the rules deny it); everything goes through here, so who sent a report
# (name, email, role, university) always comes from the database and cannot be faked.
# Admins read and answer reports from the admin page (see admin.py).
# ============================================================

import logging

from flask import Blueprint, request
from firebase_admin import firestore as fb_firestore

from backend.services.firebase import get_firestore
from backend.utils.helpers import require_auth, success_response, error_response, safe_error
from backend.utils.ratelimit import _allow
from backend.services.notifications import notify_many, admin_uids

logger = logging.getLogger('lecturecast')
reports_bp = Blueprint('reports', __name__)

CATEGORIES = {
    'join':       "Can't join a class",
    'audio':      'Audio problem',
    'attendance': 'Attendance problem',
    'login':      'Login or account',
    'academic':   'Change my university, faculty or department',
    'bug':        'Something is broken',
    'idea':       'Suggestion',
    'other':      'Other',
}
MIN_MESSAGE = 10
MAX_MESSAGE = 1000


def _short(value, limit):
    return str(value or '').strip()[:limit]


def _iso(value):
    if value is None:
        return None
    return value.isoformat() if hasattr(value, 'isoformat') else str(value)


@reports_bp.route('', methods=['POST'])
@require_auth
def create_report():
    try:
        uid = request.current_user['uid']

        body = request.get_json(silent=True) or {}
        category = body.get('category')
        if category not in CATEGORIES:
            category = 'other'

        message = _short(body.get('message'), MAX_MESSAGE)
        if len(message) < MIN_MESSAGE:
            return error_response('Please describe the problem in a few words (at least %d characters).' % MIN_MESSAGE, 400)

        # 5 reports an hour per person is plenty for a real problem and stops spam.
        # (Checked after the message is validated, so a typo does not use up an attempt.)
        allowed, wait = _allow('report:' + uid, 5, 3600)
        if not allowed:
            return error_response('You have sent several reports already. Please wait a while before sending another.', 429)

        db = get_firestore()

        # Who is this? Taken from the database, never from the request.
        profile = {}
        try:
            snap = db.collection('users').document(uid).get()
            profile = snap.to_dict() or {} if snap.exists else {}
        except Exception:
            pass

        # Optional: which class was the person in?
        room_id = body.get('roomId')
        room_label = ''
        if isinstance(room_id, str) and room_id and '/' not in room_id and len(room_id) <= 80:
            try:
                rsnap = db.collection('rooms').document(room_id).get()
                if rsnap.exists:
                    room_label = _short((rsnap.to_dict() or {}).get('courseCode'), 40)
            except Exception:
                pass
        else:
            room_id = ''

        # Small, fixed set of device details (each one short text)
        info_in = body.get('clientInfo') if isinstance(body.get('clientInfo'), dict) else {}
        client_info = {k: _short(info_in.get(k), 60) for k in ('viewport', 'language', 'online', 'installed', 'page')}

        db.collection('reports').add({
            'userId':        uid,
            'userName':      _short(profile.get('fullName'), 80),
            'email':         _short(profile.get('email') or request.current_user.get('email'), 120),
            'role':          _short(profile.get('role') or 'student', 20),
            'university':    _short(profile.get('university'), 120),
            'category':      category,
            'categoryLabel': CATEGORIES[category],
            'message':       message,
            'roomId':        room_id or '',
            'roomLabel':     room_label,
            'lastError':     _short(body.get('lastError'), 300),
            'clientInfo':    client_info,
            'userAgent':     _short(request.headers.get('User-Agent'), 250),
            'status':        'new',
            'adminNote':     '',
            'createdAt':     fb_firestore.SERVER_TIMESTAMP,
            'updatedAt':     fb_firestore.SERVER_TIMESTAMP,
        })
        try:
            notify_many(admin_uids(), 'New problem report',
                        '%s: %s' % (CATEGORIES[category], message[:80]),
                        category='admin', notification_type='admin_report', link='admin.html')
        except Exception:
            pass
        return success_response(message='Thank you. Your report was sent.')
    except Exception as e:
        return safe_error(e, 'Could not send your report. Please try again.')


@reports_bp.route('/mine', methods=['GET'])
@require_auth
def my_reports():
    try:
        uid = request.current_user['uid']
        db = get_firestore()
        rows = []
        for doc in db.collection('reports').where('userId', '==', uid).limit(50).stream():
            d = doc.to_dict() or {}
            rows.append({
                'id':        doc.id,
                'category':  d.get('categoryLabel') or CATEGORIES.get(d.get('category'), 'Other'),
                'message':   d.get('message') or '',
                'roomLabel': d.get('roomLabel') or '',
                'status':    d.get('status') or 'new',
                'reply':     d.get('adminNote') or '',
                'createdAt': _iso(d.get('createdAt')),
                'updatedAt': _iso(d.get('updatedAt')),
            })
        rows.sort(key=lambda r: r.get('createdAt') or '', reverse=True)
        return success_response(data={'reports': rows})
    except Exception as e:
        return safe_error(e, 'Could not load your reports')
