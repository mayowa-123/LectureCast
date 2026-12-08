# ============================================================
# LectureCast — backend/api/admin.py
# Admin API. Every route (except /me) is for admins only.
#
# WHO IS AN ADMIN
#   Set ADMIN_UIDS in Vercel to a comma-separated list of Firebase user IDs, e.g.
#       ADMIN_UIDS = "abc123UID,def456UID"
#   Nobody can become an admin by editing their profile: it is not a role stored in the database.
#   If ADMIN_UIDS is empty, NOBODY is an admin (fails closed).
#
# EVERY change an admin makes is written to the "adminAudit" collection.
# Browsers cannot read or write that collection (Firestore rules deny it); only this server can.
# ============================================================

import logging
import os
import time
from datetime import datetime, timedelta, timezone
from functools import wraps

import requests
from flask import Blueprint, request
from firebase_admin import auth as fb_auth, firestore as fb_firestore

from backend.services.firebase import verify_token, get_firestore, get_realtime_db
from backend.utils.helpers import success_response, error_response, safe_error
from backend.utils.ratelimit import _allow
from backend.api.rooms import _end_stale_room
from backend.services.notifications import create_notification, notify_many
from backend.utils.lecturer_policy import trusted_lecturer_email

logger = logging.getLogger('lecturecast')
admin_bp = Blueprint('admin', __name__)

MAX_SCAN = 1000          # most user/lecturer documents scanned for one search
LECTURER_STATUSES = ('pending', 'approved', 'rejected', 'revoked', 'unreviewed')


# ── Who is an admin ───────────────────────────────────────
def _admin_uids():
    raw = os.environ.get('ADMIN_UIDS', '')
    return {u.strip() for u in raw.split(',') if u.strip()}


def admin_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        header = request.headers.get('Authorization', '')
        if not header.startswith('Bearer '):
            return error_response('No authorization token provided', 401)
        user = verify_token(header.split('Bearer ', 1)[1])
        if not user:
            return error_response('Invalid or expired token', 401)
        admins = _admin_uids()
        if not admins or user['uid'] not in admins:
            return error_response('Admin access only', 403)
        ok, wait = _allow('admin:' + user['uid'], 120, 60)
        if not ok:
            return error_response('Too many requests. Wait %d seconds.' % wait, 429)
        request.admin = user
        return f(*args, **kwargs)
    return decorated


# ── Small helpers ─────────────────────────────────────────
def _iso(value):
    if value is None:
        return None
    return value.isoformat() if hasattr(value, 'isoformat') else str(value)


def _text(value, limit):
    return str(value or '').strip()[:limit]


def _audit(action, target=None, details=None):
    """Record what an admin did. Never raises."""
    try:
        get_firestore().collection('adminAudit').add({
            'adminUid':   request.admin['uid'],
            'adminEmail': request.admin.get('email') or '',
            'action':     action,
            'target':     target,
            'details':    details or {},
            'at':         fb_firestore.SERVER_TIMESTAMP,
        })
    except Exception as e:
        logger.error('Audit log write failed: %s', e)


def _count(query, cap=50000):
    """Count documents. Uses the server-side count when available, else counts by streaming."""
    try:
        return int(query.count().get()[0][0].value)
    except Exception:
        n = 0
        for _ in query.select([]).limit(cap).stream():
            n += 1
        return n


def _lecturer_status(d):
    if d.get('role') != 'lecturer':
        return None
    status = d.get('lecturerStatus')
    if status in ('rejected', 'revoked'):
        return status
    if trusted_lecturer_email(d.get('email')):
        return 'approved'
    if status in LECTURER_STATUSES:
        return status
    approved = d.get('lecturerApproved')
    if approved is True:
        return 'approved'
    if approved is False:
        return 'pending'
    return 'unreviewed'          # an older lecturer account from before approvals existed


def _user_row(uid, d):
    return {
        'uid':              uid,
        'fullName':         d.get('fullName') or '',
        'email':            d.get('email') or '',
        'role':             d.get('role') or 'student',
        'roleMissing':      not d.get('role'),
        'university':       d.get('university') or '',
        'faculty':          d.get('faculty') or '',
        'department':       d.get('department') or '',
        'studentId':        d.get('studentId') or '',
        'staffId':          d.get('staffId') or '',
        'createdAt':        _iso(d.get('createdAt')),
        'suspended':        bool(d.get('suspended')),
        'lecturerStatus':   _lecturer_status(d),
        'lecturerNote':     d.get('lecturerReviewNote') or '',
    }


def _matches(row, q):
    if not q:
        return True
    hay = ' '.join([row['fullName'], row['email'], row['university'], row['department'],
                    row['studentId'], row['staffId'], row['uid']]).lower()
    return all(part in hay for part in q.lower().split())


def _sort_newest(rows):
    rows.sort(key=lambda r: r.get('createdAt') or '', reverse=True)
    return rows


def _end_live_rooms_of(db, rtdb, lecturer_uid, reason):
    """End every live class owned by this lecturer. Returns how many were ended."""
    ended = 0
    now = datetime.now(timezone.utc)
    for doc in db.collection('rooms').where('lecturerId', '==', lecturer_uid).where('status', '==', 'live').stream():
        try:
            if _end_stale_room(db, rtdb, doc.id, doc.to_dict() or {}, reason, now):
                ended += 1
                try:
                    rtdb.child('rooms/%s/students' % doc.id).delete()
                except Exception:
                    pass
        except Exception as e:
            logger.warning('Could not end room %s: %s', doc.id, e)
    return ended


def _protected(uid):
    """Admins cannot be suspended, demoted or deleted from this page (not even by themselves)."""
    if uid == request.admin['uid'] or uid in _admin_uids():
        return error_response('This account is an admin, so it is protected from this action.', 403)
    return None


# ── GET /api/admin/me ─────────────────────────────────────
# Any signed-in person may ask "am I an admin?". It also shows their own user ID, which is
# the value to put in ADMIN_UIDS the first time.
@admin_bp.route('/me', methods=['GET'])
def whoami():
    header = request.headers.get('Authorization', '')
    if not header.startswith('Bearer '):
        return error_response('No authorization token provided', 401)
    user = verify_token(header.split('Bearer ', 1)[1])
    if not user:
        return error_response('Invalid or expired token', 401)
    admins = _admin_uids()
    return success_response(data={
        'uid':        user['uid'],
        'email':      user.get('email') or '',
        'isAdmin':    user['uid'] in admins,
        'configured': bool(admins),
    })


# ── GET /api/admin/stats ──────────────────────────────────
@admin_bp.route('/stats', methods=['GET'])
@admin_required
def stats():
    try:
        db = get_firestore()
        users = db.collection('users')
        week_ago = datetime.now(timezone.utc) - timedelta(days=7)
        data = {
            'users':            _count(users),
            'lecturers':        _count(users.where('role', '==', 'lecturer')),
            'students':         _count(users.where('role', '==', 'student')),
            'pendingLecturers': _count(users.where('role', '==', 'lecturer').where('lecturerApproved', '==', False)),
            'suspended':        _count(users.where('suspended', '==', True)),
            'newUsers7d':       _count(users.where('createdAt', '>=', week_ago)),
            'rooms':            _count(db.collection('rooms')),
            'liveNow':          _count(db.collection('rooms').where('status', '==', 'live')),
            'attendanceRecords': _count(db.collection('attendance')),
            'openReports':      _count(db.collection('reports').where('status', '==', 'new')),
        }
        return success_response(data=data)
    except Exception as e:
        return safe_error(e, 'Could not load stats')


# ── Lecturers ─────────────────────────────────────────────
@admin_bp.route('/lecturers', methods=['GET'])
@admin_required
def list_lecturers():
    try:
        status = (request.args.get('status') or 'pending').lower()
        q = _text(request.args.get('q'), 80)
        db = get_firestore()
        rows = []
        for doc in db.collection('users').where('role', '==', 'lecturer').limit(MAX_SCAN).stream():
            row = _user_row(doc.id, doc.to_dict() or {})
            if status != 'all' and row['lecturerStatus'] != status:
                continue
            if _matches(row, q):
                rows.append(row)
        _sort_newest(rows)
        return success_response(data={'lecturers': rows[:200], 'total': len(rows)})
    except Exception as e:
        return safe_error(e, 'Could not load lecturers')


def _review(uid, status):
    """Approve / reject / revoke a lecturer."""
    try:
        note = _text((request.get_json(silent=True) or {}).get('note'), 200)
        db = get_firestore()
        ref = db.collection('users').document(uid)
        snap = ref.get()
        if not snap.exists:
            return error_response('User not found', 404)
        if (snap.to_dict() or {}).get('role') != 'lecturer':
            return error_response('This user is not a lecturer', 400)

        ref.update({
            'lecturerApproved':   status == 'approved',
            'lecturerStatus':     status,
            'lecturerReviewNote': note if note else fb_firestore.DELETE_FIELD,
            'lecturerReviewedAt': fb_firestore.SERVER_TIMESTAMP,
            'lecturerReviewedBy': request.admin['uid'],
        })

        ended = 0
        if status in ('rejected', 'revoked'):
            ended = _end_live_rooms_of(db, get_realtime_db(), uid, 'admin_' + status)

        _audit('lecturer_' + status, target=uid, details={'note': note, 'liveClassesEnded': ended})

        try:
            texts = {
                'approved': ('Lecturer account approved',
                             'You can now create rooms and start classes on LectureCast.'),
                'rejected': ('Lecturer application not approved',
                             'Your lecturer application was not approved.'),
                'revoked':  ('Lecturer access removed',
                             'Your lecturer access has been removed.'),
            }
            title, text = texts[status]
            if note and status != 'approved':
                text += ' Note from admin: ' + note
            create_notification(uid, title, text, notification_type='lecturer_' + status,
                                link='lecturer-dashboard.html', category='account')
        except Exception:
            logger.exception('Could not notify lecturer %s', uid)
        return success_response(data={'uid': uid, 'status': status, 'liveClassesEnded': ended},
                                message='Lecturer %s' % status)
    except Exception as e:
        return safe_error(e, 'Could not update lecturer')


@admin_bp.route('/lecturers/<uid>/approve', methods=['POST'])
@admin_required
def approve_lecturer(uid):
    return _review(uid, 'approved')


@admin_bp.route('/lecturers/<uid>/reject', methods=['POST'])
@admin_required
def reject_lecturer(uid):
    return _review(uid, 'rejected')


@admin_bp.route('/lecturers/<uid>/revoke', methods=['POST'])
@admin_required
def revoke_lecturer(uid):
    protected = _protected(uid)
    if protected:
        return protected
    return _review(uid, 'revoked')


# One-time step: approve every lecturer account that existed before approvals were introduced.
@admin_bp.route('/lecturers/approve-existing', methods=['POST'])
@admin_required
def approve_existing_lecturers():
    try:
        db = get_firestore()
        targets = []
        for doc in db.collection('users').where('role', '==', 'lecturer').limit(MAX_SCAN).stream():
            if 'lecturerApproved' not in (doc.to_dict() or {}):
                targets.append(doc.reference)

        done = 0
        for i in range(0, len(targets), 400):
            batch = db.batch()
            for ref in targets[i:i + 400]:
                batch.update(ref, {
                    'lecturerApproved':   True,
                    'lecturerStatus':     'approved',
                    'lecturerReviewNote': 'Existing lecturer (approved automatically)',
                    'lecturerReviewedAt': fb_firestore.SERVER_TIMESTAMP,
                    'lecturerReviewedBy': request.admin['uid'],
                })
            batch.commit()
            done += len(targets[i:i + 400])

        _audit('lecturers_approve_existing', details={'count': done})
        return success_response(data={'approved': done}, message='%d existing lecturers approved' % done)
    except Exception as e:
        return safe_error(e, 'Could not approve existing lecturers')


# ── Users ─────────────────────────────────────────────────
@admin_bp.route('/users', methods=['GET'])
@admin_required
def list_users():
    try:
        q = _text(request.args.get('q'), 80)
        role = (request.args.get('role') or '').lower()
        only_suspended = request.args.get('suspended') == '1'
        db = get_firestore()
        rows = []
        for doc in db.collection('users').limit(MAX_SCAN).stream():
            row = _user_row(doc.id, doc.to_dict() or {})
            if role in ('student', 'lecturer') and row['role'] != role:
                continue
            if only_suspended and not row['suspended']:
                continue
            if _matches(row, q):
                rows.append(row)
        _sort_newest(rows)
        return success_response(data={'users': rows[:100], 'total': len(rows)})
    except Exception as e:
        return safe_error(e, 'Could not load users')


@admin_bp.route('/users/<uid>', methods=['GET'])
@admin_required
def user_detail(uid):
    try:
        db = get_firestore()
        snap = db.collection('users').document(uid).get()
        if not snap.exists:
            return error_response('User not found', 404)
        data = _user_row(uid, snap.to_dict() or {})
        data['attendanceRecords'] = _count(db.collection('attendance').where('studentId', '==', uid))
        data['classesCreated'] = _count(db.collection('rooms').where('lecturerId', '==', uid))
        try:
            au = fb_auth.get_user(uid)
            last = au.user_metadata.last_sign_in_timestamp
            data['auth'] = {
                'disabled':      bool(au.disabled),
                'emailVerified': bool(au.email_verified),
                'lastSignIn':    datetime.fromtimestamp(last / 1000, timezone.utc).isoformat() if last else None,
                'providers':     [p.provider_id for p in au.provider_data],
            }
        except Exception:
            data['auth'] = None
        return success_response(data=data)
    except Exception as e:
        return safe_error(e, 'Could not load user')


@admin_bp.route('/users/<uid>/suspend', methods=['POST'])
@admin_required
def suspend_user(uid):
    protected = _protected(uid)
    if protected:
        return protected
    try:
        reason = _text((request.get_json(silent=True) or {}).get('reason'), 200)
        db = get_firestore()
        ref = db.collection('users').document(uid)
        snap = ref.get()
        if not snap.exists:
            return error_response('User not found', 404)

        fb_auth.update_user(uid, disabled=True)        # cannot sign in again
        fb_auth.revoke_refresh_tokens(uid)             # signed out everywhere
        ref.update({
            'suspended':       True,
            'suspendedReason': reason or fb_firestore.DELETE_FIELD,
            'suspendedAt':     fb_firestore.SERVER_TIMESTAMP,
        })
        ended = 0
        if (snap.to_dict() or {}).get('role') == 'lecturer':
            ended = _end_live_rooms_of(db, get_realtime_db(), uid, 'admin_suspended')

        _audit('user_suspend', target=uid, details={'reason': reason, 'liveClassesEnded': ended})
        return success_response(data={'uid': uid, 'liveClassesEnded': ended}, message='User suspended')
    except Exception as e:
        return safe_error(e, 'Could not suspend user')


@admin_bp.route('/users/<uid>/reactivate', methods=['POST'])
@admin_required
def reactivate_user(uid):
    try:
        db = get_firestore()
        ref = db.collection('users').document(uid)
        if not ref.get().exists:
            return error_response('User not found', 404)
        fb_auth.update_user(uid, disabled=False)
        ref.update({
            'suspended':       False,
            'suspendedReason': fb_firestore.DELETE_FIELD,
            'suspendedAt':     fb_firestore.DELETE_FIELD,
        })
        _audit('user_reactivate', target=uid)
        return success_response(data={'uid': uid}, message='User reactivated')
    except Exception as e:
        return safe_error(e, 'Could not reactivate user')


@admin_bp.route('/users/<uid>/signout', methods=['POST'])
@admin_required
def signout_user(uid):
    try:
        fb_auth.revoke_refresh_tokens(uid)
        _audit('user_signout', target=uid)
        return success_response(data={'uid': uid}, message='User will be signed out everywhere')
    except Exception as e:
        return safe_error(e, 'Could not sign user out')


@admin_bp.route('/users/<uid>/role', methods=['POST'])
@admin_required
def set_role(uid):
    protected = _protected(uid)
    if protected:
        return protected
    try:
        role = ((request.get_json(silent=True) or {}).get('role') or '').lower()
        if role not in ('student', 'lecturer'):
            return error_response('Role must be student or lecturer', 400)
        db = get_firestore()
        ref = db.collection('users').document(uid)
        snap = ref.get()
        if not snap.exists:
            return error_response('User not found', 404)
        current = snap.to_dict() or {}
        before = current.get('role') or 'student'
        if before == role and current.get('role'):          # an account with no role saved can still be fixed
            return error_response('Already a %s' % role, 400)

        updates = {'role': role}
        if role == 'lecturer':
            # An admin is making this change on purpose, so it counts as approved.
            updates.update({'lecturerApproved': True, 'lecturerStatus': 'approved',
                            'lecturerReviewedAt': fb_firestore.SERVER_TIMESTAMP,
                            'lecturerReviewedBy': request.admin['uid']})
        else:
            updates.update({'lecturerApproved': fb_firestore.DELETE_FIELD,
                            'lecturerStatus': fb_firestore.DELETE_FIELD,
                            'lecturerReviewNote': fb_firestore.DELETE_FIELD})
        ended = 0
        if before == 'lecturer':
            ended = _end_live_rooms_of(db, get_realtime_db(), uid, 'admin_role_change')
        ref.update(updates)

        _audit('user_role_change', target=uid, details={'from': before, 'to': role, 'liveClassesEnded': ended})
        return success_response(data={'uid': uid, 'role': role}, message='Role changed to %s' % role)
    except Exception as e:
        return safe_error(e, 'Could not change role')


@admin_bp.route('/users/<uid>/academic', methods=['POST'])
@admin_required
def set_academic(uid):
    """Change a person's university, faculty and department (students ask for this with a report)."""
    try:
        body = request.get_json(silent=True) or {}
        university = _text(body.get('university'), 120)
        faculty    = _text(body.get('faculty'), 120)
        department = _text(body.get('department'), 120)
        if not (university and faculty and department):
            return error_response('University, faculty and department are all required', 400)

        db = get_firestore()
        ref = db.collection('users').document(uid)
        snap = ref.get()
        if not snap.exists:
            return error_response('User not found', 404)
        current = snap.to_dict() or {}
        label = lambda d: ' · '.join(str(d.get(k) or '—') for k in ('university', 'faculty', 'department'))
        before = label(current)
        after = ' · '.join([university, faculty, department])
        if before == after:
            return error_response('These details are already saved', 400)

        ref.update({'university': university, 'faculty': faculty, 'department': department})
        _audit('user_academic_change', target=uid, details={'from': before, 'to': after})
        return success_response(data={'uid': uid}, message='Details updated')
    except Exception as e:
        return safe_error(e, 'Could not update details')


@admin_bp.route('/users/<uid>/delete', methods=['POST'])
@admin_required
def delete_user(uid):
    protected = _protected(uid)
    if protected:
        return protected
    try:
        if (request.get_json(silent=True) or {}).get('confirm') != uid:
            return error_response('Confirmation missing', 400)
        db = get_firestore()
        ref = db.collection('users').document(uid)
        snap = ref.get()
        profile = snap.to_dict() if snap.exists else {}
        if profile.get('role') == 'lecturer':
            _end_live_rooms_of(db, get_realtime_db(), uid, 'admin_user_deleted')
        try:
            fb_auth.delete_user(uid)
        except fb_auth.UserNotFoundError:
            pass
        if snap.exists:
            ref.delete()
        _audit('user_delete', target=uid, details={'email': profile.get('email') or '',
                                                   'name': profile.get('fullName') or ''})
        return success_response(data={'uid': uid}, message='User deleted')
    except Exception as e:
        return safe_error(e, 'Could not delete user')


# ── Classes ───────────────────────────────────────────────
@admin_bp.route('/rooms/live', methods=['GET'])
@admin_required
def live_rooms():
    try:
        db, rtdb = get_firestore(), get_realtime_db()
        rows = []
        for doc in db.collection('rooms').where('status', '==', 'live').limit(200).stream():
            r = doc.to_dict() or {}
            try:
                online = rtdb.child('rooms/%s/students' % doc.id).get()
                online = len(online) if isinstance(online, dict) else 0
            except Exception:
                online = None
            rows.append({
                'id':            doc.id,
                'courseCode':    r.get('courseCode') or '',
                'courseTitle':   r.get('courseTitle') or '',
                'university':    r.get('university') or '',
                'lecturerId':    r.get('lecturerId') or '',
                'lecturerName':  r.get('lecturerName') or '',
                'startedAt':     _iso(r.get('startedAt')),
                'lastHeartbeat': _iso(r.get('lastHeartbeat')),
                'studentsOnline': online,
            })
        rows.sort(key=lambda r: r.get('startedAt') or '', reverse=True)
        return success_response(data={'rooms': rows})
    except Exception as e:
        return safe_error(e, 'Could not load live classes')


@admin_bp.route('/rooms', methods=['GET'])
@admin_required
def list_rooms():
    try:
        q = _text(request.args.get('q'), 80).lower()
        db = get_firestore()
        rows = []
        for doc in db.collection('rooms').limit(500).stream():
            r = doc.to_dict() or {}
            row = {
                'id':           doc.id,
                'courseCode':   r.get('courseCode') or '',
                'courseTitle':  r.get('courseTitle') or '',
                'university':   r.get('university') or '',
                'lecturerName': r.get('lecturerName') or '',
                'lecturerId':   r.get('lecturerId') or '',
                'status':       r.get('status') or '',
                'createdAt':    _iso(r.get('createdAt')),
            }
            hay = ' '.join([row['courseCode'], row['courseTitle'], row['university'], row['lecturerName']]).lower()
            if all(part in hay for part in q.split()):
                rows.append(row)
        _sort_newest(rows)
        return success_response(data={'rooms': rows[:50], 'total': len(rows)})
    except Exception as e:
        return safe_error(e, 'Could not load classes')


@admin_bp.route('/rooms/<room_id>/end', methods=['POST'])
@admin_required
def end_room(room_id):
    try:
        db, rtdb = get_firestore(), get_realtime_db()
        snap = db.collection('rooms').document(room_id).get()
        if not snap.exists:
            return error_response('Class not found', 404)
        room = snap.to_dict() or {}
        if room.get('status') != 'live':
            return error_response('This class is not live', 409)
        ended = _end_stale_room(db, rtdb, room_id, room, 'admin_ended', datetime.now(timezone.utc))
        try:
            rtdb.child('rooms/%s/students' % room_id).delete()
        except Exception:
            pass
        _audit('room_force_end', target=room_id, details={
            'course': room.get('courseCode') or '', 'lecturerId': room.get('lecturerId') or ''})
        return success_response(data={'roomId': room_id, 'ended': bool(ended)}, message='Class ended')
    except Exception as e:
        return safe_error(e, 'Could not end class')


# ── Reports (problems sent in by users) ───────────────────
REPORT_STATUSES = ('new', 'in_progress', 'resolved')


@admin_bp.route('/reports', methods=['GET'])
@admin_required
def list_reports():
    try:
        status = (request.args.get('status') or 'new').lower()
        q = _text(request.args.get('q'), 80).lower()
        db = get_firestore()
        counts = {s: 0 for s in REPORT_STATUSES}
        rows = []
        for doc in db.collection('reports').limit(500).stream():
            d = doc.to_dict() or {}
            st = d.get('status') if d.get('status') in REPORT_STATUSES else 'new'
            counts[st] += 1
            if status != 'all' and st != status:
                continue
            row = {
                'id':            doc.id,
                'status':        st,
                'category':      d.get('category') or 'other',
                'categoryLabel': d.get('categoryLabel') or 'Other',
                'message':       d.get('message') or '',
                'userId':        d.get('userId') or '',
                'userName':      d.get('userName') or '',
                'email':         d.get('email') or '',
                'role':          d.get('role') or '',
                'university':    d.get('university') or '',
                'roomId':        d.get('roomId') or '',
                'roomLabel':     d.get('roomLabel') or '',
                'lastError':     d.get('lastError') or '',
                'clientInfo':    d.get('clientInfo') or {},
                'userAgent':     d.get('userAgent') or '',
                'adminNote':     d.get('adminNote') or '',
                'createdAt':     _iso(d.get('createdAt')),
                'updatedAt':     _iso(d.get('updatedAt')),
            }
            hay = ' '.join([row['message'], row['userName'], row['email'], row['categoryLabel'],
                            row['roomLabel'], row['lastError'], row['university']]).lower()
            if all(part in hay for part in q.split()):
                rows.append(row)
        _sort_newest(rows)
        return success_response(data={'reports': rows[:100], 'total': len(rows), 'counts': counts})
    except Exception as e:
        return safe_error(e, 'Could not load reports')


@admin_bp.route('/reports/<report_id>/update', methods=['POST'])
@admin_required
def update_report(report_id):
    try:
        body = request.get_json(silent=True) or {}
        status = body.get('status')
        has_note = 'note' in body
        if status is None and not has_note:
            return error_response('Nothing to update', 400)
        if status is not None and status not in REPORT_STATUSES:
            return error_response('Status must be new, in_progress or resolved', 400)

        db = get_firestore()
        ref = db.collection('reports').document(report_id)
        report_snap = ref.get()
        if not report_snap.exists:
            return error_response('Report not found', 404)
        report = report_snap.to_dict() or {}

        updates = {'updatedAt': fb_firestore.SERVER_TIMESTAMP, 'handledBy': request.admin['uid']}
        if status is not None:
            updates['status'] = status
        note = ''
        if has_note:
            note = _text(body.get('note'), 500)
            updates['adminNote'] = note          # this text is shown to the person who reported
        ref.update(updates)

        _audit('report_update', target=report_id, details={'status': status, 'note': note} if has_note
               else {'status': status})

        try:
            reporter = report.get('userId')
            status_changed = status is not None and status != report.get('status')
            if reporter and (note or status_changed):
                if note:
                    text = note
                elif status == 'resolved':
                    text = 'Your report was marked as resolved.'
                elif status == 'in_progress':
                    text = 'We are looking into your report.'
                else:
                    text = 'Your report was updated.'
                create_notification(reporter, 'Update on your report', text,
                                    notification_type='report_update',
                                    link='report.html', category='account')
        except Exception:
            logger.exception('Could not notify reporter for %s', report_id)
        return success_response(data={'id': report_id}, message='Report updated')
    except Exception as e:
        return safe_error(e, 'Could not update report')


# ── Health ────────────────────────────────────────────────
@admin_bp.route('/health', methods=['GET'])
@admin_required
def health():
    out = {}
    try:
        t = time.time()
        list(get_firestore().collection('users').limit(1).stream())
        out['firestore'] = {'ok': True, 'ms': int((time.time() - t) * 1000)}
    except Exception as e:
        out['firestore'] = {'ok': False, 'error': type(e).__name__}
    try:
        t = time.time()
        get_realtime_db().child('rooms').get(shallow=True)
        out['realtime'] = {'ok': True, 'ms': int((time.time() - t) * 1000)}
    except Exception as e:
        out['realtime'] = {'ok': False, 'error': type(e).__name__}

    lk_url = os.environ.get('LIVEKIT_URL', '')
    lk = {'configured': bool(lk_url and os.environ.get('LIVEKIT_API_KEY') and os.environ.get('LIVEKIT_API_SECRET'))}
    if lk_url:
        try:
            http_url = lk_url.replace('wss://', 'https://').replace('ws://', 'http://').rstrip('/')
            t = time.time()
            resp = requests.get(http_url, timeout=4)
            lk['reachable'] = resp.status_code < 500
            lk['ms'] = int((time.time() - t) * 1000)
        except Exception:
            lk['reachable'] = False
    out['livekit'] = lk

    out['groq'] = {'configured': bool(os.environ.get('GROQ_API_KEY'))}
    out['settings'] = {
        'adminsConfigured': len(_admin_uids()),
        'strictGeofence':   os.environ.get('GEOFENCE_REQUIRED', '').strip().lower() == 'true',
    }
    return success_response(data=out)


# ── Audit log ─────────────────────────────────────────────
@admin_bp.route('/audit', methods=['GET'])
@admin_required
def audit_log():
    try:
        try:
            limit = max(1, min(int(request.args.get('limit', 50)), 200))
        except ValueError:
            limit = 50
        db = get_firestore()
        rows = []
        for doc in (db.collection('adminAudit')
                      .order_by('at', direction=fb_firestore.Query.DESCENDING)
                      .limit(limit).stream()):
            d = doc.to_dict() or {}
            rows.append({
                'id':         doc.id,
                'at':         _iso(d.get('at')),
                'adminEmail': d.get('adminEmail') or '',
                'action':     d.get('action') or '',
                'target':     d.get('target'),
                'details':    d.get('details') or {},
            })
        return success_response(data={'entries': rows})
    except Exception as e:
        return safe_error(e, 'Could not load activity')


# ── Announcements (opt-in; users must turn them on in notification settings) ──
@admin_bp.route('/announcements', methods=['POST'])
@admin_required
def send_announcement():
    try:
        body = request.get_json(silent=True) or {}
        title = _text(body.get('title'), 80)
        text = _text(body.get('body'), 300)
        audience = body.get('audience') or 'all'
        if len(title) < 3 or len(text) < 3:
            return error_response('Add a title and a message', 400)
        if audience not in ('all', 'students', 'lecturers'):
            return error_response('Audience must be all, students or lecturers', 400)

        db = get_firestore()
        q = db.collection('users').where('notificationPrefs.announcements', '==', True)
        if audience == 'students':
            q = q.where('role', '==', 'student')
        elif audience == 'lecturers':
            q = q.where('role', '==', 'lecturer')
        uids = [d.id for d in q.limit(1000).stream()]

        sent = notify_many(uids, title, text, category='announcements',
                           notification_type='announcement', link='student-dashboard.html')
        db.collection('announcements').add({
            'title': title, 'body': text, 'audience': audience,
            'optedIn': len(uids), 'sent': sent,
            'by': request.admin['uid'], 'createdAt': fb_firestore.SERVER_TIMESTAMP,
        })
        _audit('announcement_sent', details={'title': title, 'audience': audience, 'sent': sent})
        return success_response(data={'sent': sent, 'optedIn': len(uids)},
                                message='Announcement sent to %d people who turned announcements on' % sent)
    except Exception as e:
        return safe_error(e, 'Could not send the announcement')


@admin_bp.route('/announcements', methods=['GET'])
@admin_required
def list_announcements():
    try:
        rows = []
        for d in get_firestore().collection('announcements').limit(100).stream():
            x = d.to_dict() or {}
            rows.append({'id': d.id, 'title': x.get('title'), 'body': x.get('body'),
                         'audience': x.get('audience'), 'sent': x.get('sent', 0),
                         'createdAt': _iso(x.get('createdAt'))})
        rows.sort(key=lambda r: r.get('createdAt') or '', reverse=True)
        return success_response(data={'announcements': rows[:20]})
    except Exception as e:
        return safe_error(e, 'Could not load announcements')
