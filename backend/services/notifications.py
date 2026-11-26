"""LectureCast notification persistence and Firebase Cloud Messaging delivery."""
import hashlib
import logging
from datetime import datetime, timezone

from firebase_admin import messaging
from backend.services.firebase import get_firestore

logger = logging.getLogger('lecturecast.notifications')


def _absolute_link(link):
    """FCM requires an https:// link for web push clicks."""
    import os
    if str(link).startswith('https://'):
        return link
    base = os.environ.get('APP_BASE_URL', '').rstrip('/')
    return f"{base}/{str(link).lstrip('/')}" if base else None


def _utc_now():
    return datetime.now(timezone.utc)


def register_device_token(uid, token, platform='web'):
    """Store one FCM registration token under its authenticated owner."""
    token_id = hashlib.sha256(token.encode('utf-8')).hexdigest()
    ref = (get_firestore().collection('users').document(uid)
           .collection('fcmTokens').document(token_id))
    ref.set({
        'token': token,
        'platform': str(platform)[:20],
        'active': True,
        'updatedAt': _utc_now(),
    }, merge=True)
    return token_id


def remove_device_token(uid, token):
    token_id = hashlib.sha256(token.encode('utf-8')).hexdigest()
    (get_firestore().collection('users').document(uid)
     .collection('fcmTokens').document(token_id).delete())


def create_notification(recipient_uid, title, body, notification_type='general',
                        data=None, link='student-dashboard.html', send_push=True):
    """Persist first, then attempt push. A push failure never loses the in-app record."""
    db = get_firestore()
    payload = {
        'recipientId': recipient_uid,
        'title': str(title)[:120],
        'body': str(body)[:500],
        'type': str(notification_type)[:40],
        'data': {str(k)[:40]: str(v)[:500] for k, v in (data or {}).items()},
        'link': str(link)[:500],
        'read': False,
        'createdAt': _utc_now(),
    }
    doc_ref = db.collection('notifications').document()
    doc_ref.set(payload)

    if send_push:
        token_docs = (db.collection('users').document(recipient_uid)
                      .collection('fcmTokens').where('active', '==', True).stream())
        tokens = [d.to_dict().get('token') for d in token_docs if d.to_dict().get('token')]
        if tokens:
            message = messaging.MulticastMessage(
                notification=messaging.Notification(title=payload['title'], body=payload['body']),
                data={k: str(v) for k, v in payload['data'].items()},
                tokens=tokens,
                webpush=messaging.WebpushConfig(
                    headers={'TTL': '604800'},
                    fcm_options=messaging.WebpushFCMOptions(link=_absolute_link(payload['link']))
                ),
            )
            try:
                result = messaging.send_each_for_multicast(message)
                for index, response in enumerate(result.responses):
                    if not response.success and response.exception:
                        code = getattr(response.exception, 'code', '')
                        if code in ('messaging/registration-token-not-registered',
                                    'messaging/invalid-registration-token'):
                            # Deactivate stale token; retain the notification record.
                            stale = tokens[index]
                            token_id = hashlib.sha256(stale.encode('utf-8')).hexdigest()
                            db.collection('users').document(recipient_uid).collection('fcmTokens').document(token_id).set(
                                {'active': False, 'updatedAt': _utc_now()}, merge=True)
                logger.info('FCM sent %s/%s for notification %s', result.success_count, len(tokens), doc_ref.id)
            except Exception:
                logger.exception('FCM delivery failed for notification %s', doc_ref.id)
    return doc_ref.id
