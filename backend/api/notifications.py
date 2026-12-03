"""Authenticated notification inbox and push-device registration API."""
from flask import Blueprint, request
from backend.services.firebase import get_firestore
from backend.services.notifications import (
    register_device_token, remove_device_token, get_prefs, save_prefs
)
from backend.utils.helpers import require_auth, success_response, error_response, safe_error

notifications_bp = Blueprint('notifications', __name__)


@notifications_bp.route('/devices', methods=['POST'])
@require_auth
def register_device():
    data = request.get_json(silent=True) or {}
    token = data.get('token')
    if not isinstance(token, str) or len(token) < 20 or len(token) > 4096:
        return error_response('A valid FCM registration token is required', 400)
    try:
        token_id = register_device_token(request.current_user['uid'], token, data.get('platform', 'web'))
        return success_response({'deviceId': token_id}, 'Push device registered')
    except Exception as exc:
        return safe_error(exc, 'Could not register push device')


@notifications_bp.route('/devices', methods=['DELETE'])
@require_auth
def unregister_device():
    data = request.get_json(silent=True) or {}
    token = data.get('token')
    if not isinstance(token, str) or not token:
        return error_response('FCM registration token is required', 400)
    try:
        remove_device_token(request.current_user['uid'], token)
        return success_response(message='Push device removed')
    except Exception as exc:
        return safe_error(exc, 'Could not remove push device')


@notifications_bp.route('', methods=['GET'])
@require_auth
def list_notifications():
    try:
        uid = request.current_user['uid']
        limit = min(max(int(request.args.get('limit', 30)), 1), 100)
        docs = (get_firestore().collection('notifications')
                .where('recipientId', '==', uid)
                .limit(200).stream())
        items = []
        for doc in docs:
            item = doc.to_dict()
            item['id'] = doc.id
            created = item.get('createdAt')
            item['createdAt'] = created.isoformat() if hasattr(created, 'isoformat') else created
            items.append(item)
        # Sort in Python so no Firestore composite index is needed
        items.sort(key=lambda i: str(i.get('createdAt') or ''), reverse=True)
        items = items[:limit]
        unread = sum(1 for i in items if i.get('read') is not True)
        return success_response({'notifications': items, 'unreadCount': unread})
    except Exception as exc:
        return safe_error(exc, 'Could not load notifications')


@notifications_bp.route('/<notification_id>/read', methods=['POST'])
@require_auth
def mark_read(notification_id):
    try:
        ref = get_firestore().collection('notifications').document(notification_id)
        snap = ref.get()
        if not snap.exists or snap.to_dict().get('recipientId') != request.current_user['uid']:
            return error_response('Notification not found', 404)
        ref.update({'read': True})
        return success_response(message='Notification marked as read')
    except Exception as exc:
        return safe_error(exc, 'Could not update notification')


@notifications_bp.route('/read-all', methods=['POST'])
@require_auth
def mark_all_read():
    try:
        uid = request.current_user['uid']
        docs = (get_firestore().collection('notifications')
                .where('recipientId', '==', uid).where('read', '==', False).limit(450).stream())
        batch = get_firestore().batch()
        count = 0
        for doc in docs:
            batch.update(doc.reference, {'read': True})
            count += 1
        if count:
            batch.commit()
        return success_response({'updated': count}, 'Notifications marked as read')
    except Exception as exc:
        return safe_error(exc, 'Could not mark notifications as read')


@notifications_bp.route('/preferences', methods=['GET'])
@require_auth
def read_preferences():
    try:
        return success_response({'prefs': get_prefs(request.current_user['uid'])})
    except Exception as exc:
        return safe_error(exc, 'Could not load notification settings')


@notifications_bp.route('/preferences', methods=['PUT'])
@require_auth
def update_preferences():
    try:
        body = request.get_json(silent=True) or {}
        prefs = save_prefs(request.current_user['uid'], body.get('prefs') or body)
        return success_response({'prefs': prefs}, 'Notification settings saved')
    except Exception as exc:
        return safe_error(exc, 'Could not save notification settings')
