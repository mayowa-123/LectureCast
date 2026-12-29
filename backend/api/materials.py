"""Class recap and files. Files sit in a private Supabase Storage bucket."""
import os, re, time
from urllib.parse import quote
import requests
from flask import Blueprint, request
from firebase_admin import firestore
from backend.utils.helpers import require_auth, success_response, error_response, safe_error

materials_bp = Blueprint('materials', __name__)
BUCKET = 'materials'
TYPES = ('.pdf', '.ppt', '.pptx', '.doc', '.docx', '.png', '.jpg', '.jpeg')

def _ready():
    return bool(os.environ.get('SUPABASE_URL') and os.environ.get('SUPABASE_SECRET_KEY'))

def _storage(path, body):
    base, key = os.environ['SUPABASE_URL'].rstrip('/') + '/storage/v1', os.environ['SUPABASE_SECRET_KEY']
    r = requests.post(f'{base}/{path}', json=body, timeout=15,
                      headers={'apikey': key, 'Authorization': f'Bearer {key}'})
    r.raise_for_status()
    return base, r.json()

def _when(room):
    value = room.get('startedAt') or room.get('createdAt')
    if hasattr(value, 'isoformat'):
        value = value.isoformat()
    if not isinstance(value, str):
        return ''
    return value if value.endswith('Z') or '+' in value[10:] else value + 'Z'  # saved as UTC

def _me(db):
    return db.collection('users').document(request.current_user['uid']).get().to_dict() or {}

def _access(room_id):
    db, uid = firestore.client(), request.current_user['uid']
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', room_id):
        return None
    ref = db.collection('rooms').document(room_id)
    room, me = ref.get().to_dict(), _me(db)
    if not room or me.get('suspended'):
        return None
    owner = room.get('lecturerId') == uid
    same = all(me.get(k) and me.get(k) == room.get(k) for k in ('university', 'department'))
    joined = (ref.collection('enrollments').document(uid).get().to_dict() or {}).get('status') == 'active'
    return (db, uid, room, owner) if (owner or same or joined) else None

@materials_bp.route('', methods=['GET'])
@require_auth
def classes():
    try:
        db = firestore.client(); me = _me(db); lecturer = me.get('role') == 'lecturer'
        field, value = ('lecturerId', request.current_user['uid']) if lecturer else ('department', me.get('department'))
        out = []
        for d in db.collection('rooms').where(field, '==', value).limit(200).stream():
            r = d.to_dict()
            if lecturer or r.get('university') == me.get('university'):
                out.append({'id': d.id, 'code': r.get('courseCode', ''), 'title': r.get('courseTitle', ''), 'date': _when(r)})
        out.sort(key=lambda c: c['date'], reverse=True)
        return success_response(data=out)
    except Exception as e:
        return safe_error(e, 'Could not load your classes')

@materials_bp.route('/<room_id>', methods=['GET'])
@require_auth
def recap(room_id):
    try:
        found = _access(room_id)
        if not found:
            return error_response('You cannot open this class.', 403)
        db, uid, room, owner = found
        marks = list(db.collection('attendance').where('studentId', '==', uid).where('roomId', '==', room_id).limit(1).stream())
        if marks:
            status = str(marks[0].to_dict().get('status') or 'present').title()
        else:
            status = 'Absent' if room.get('status') == 'ended' else 'Not marked yet'
        files = []
        if _ready():
            _, items = _storage(f'object/list/{BUCKET}', {'prefix': room_id, 'limit': 100})
            for item in items:
                base, signed = _storage(f"object/sign/{BUCKET}/{room_id}/{item['name']}", {'expiresIn': 3600})
                name = item['name'].split('_', 1)[-1]
                files.append({'name': name, 'url': base + signed['signedURL'] + '&download=' + quote(name)})
        return success_response(data={'code': room.get('courseCode', ''), 'title': room.get('courseTitle', ''),
                                      'date': _when(room), 'owner': owner, 'attendance': status, 'files': files, 'filesReady': _ready()})
    except Exception as e:
        return safe_error(e, 'Could not load this class')

@materials_bp.route('/<room_id>/upload', methods=['POST'])
@require_auth
def upload(room_id):
    try:
        found = _access(room_id)
        if not found or not found[3]:
            return error_response('Only the lecturer of this class can add files.', 403)
        if not _ready():
            return error_response('File storage is not set up yet.', 503)
        name = re.sub(r'[^A-Za-z0-9._-]+', '_', str((request.get_json(silent=True) or {}).get('name', '')))[-80:]
        if not name.lower().endswith(TYPES):
            return error_response('Use a PDF, slides, Word file or picture.', 400)
        base, signed = _storage(f'object/upload/sign/{BUCKET}/{room_id}/{int(time.time())}_{name}', {})
        return success_response(data={'uploadUrl': base + signed['url']})
    except Exception as e:
        return safe_error(e, 'Could not start the upload')
