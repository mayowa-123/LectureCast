"""LectureCast notification persistence and Firebase Cloud Messaging delivery."""
import hashlib
import logging
from datetime import datetime, timezone

from google.api_core.exceptions import AlreadyExists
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


# ── Notification categories and per-user preferences ──────
# 'account' is always delivered (security / approval / support replies).
# User-configurable categories start enabled; users can turn any of them off.
CATEGORY_DEFAULTS = {
    'classes': True,
    'attendance': True,
    'announcements': True,
}
ALWAYS_ON = ('account', 'admin')


def get_prefs(uid):
    """Effective preferences for one user (defaults filled in)."""
    prefs = dict(CATEGORY_DEFAULTS)
    try:
        snap = get_firestore().collection('users').document(uid).get()
        stored = (snap.to_dict() or {}).get('notificationPrefs') or {}
        for key in CATEGORY_DEFAULTS:
            if isinstance(stored.get(key), bool):
                prefs[key] = stored[key]
    except Exception:
        logger.exception('Could not read notification prefs for %s', uid)
    return prefs


def save_prefs(uid, incoming):
    """Save only known boolean keys. Returns the effective prefs."""
    clean = {k: bool(v) for k, v in (incoming or {}).items() if k in CATEGORY_DEFAULTS}
    if clean:
        get_firestore().collection('users').document(uid).set(
            {'notificationPrefs': clean}, merge=True)
    return get_prefs(uid)


def category_allowed(uid, category):
    if category in ALWAYS_ON or category not in CATEGORY_DEFAULTS:
        return True
    try:
        profile = get_firestore().collection('users').document(uid).get().to_dict() or {}
        app_prefs = profile.get('preferences') or {}
        if app_prefs.get('notifications') is False:
            return False
    except Exception:
        logger.exception('Could not read master notification preference for %s', uid)
    return get_prefs(uid).get(category, True)


def admin_uids():
    import os
    raw = os.environ.get('ADMIN_UIDS', '')
    return [u.strip() for u in raw.split(',') if u.strip()]


def notify_many(uids, title, body, category='classes', notification_type='general',
                data=None, link='student-dashboard.html', cap=1000):
    """Send the same notification to many users. Never raises. Returns how many were sent."""
    sent = 0
    for uid in list(dict.fromkeys(uids))[:cap]:
        try:
            if create_notification(uid, title, body, notification_type=notification_type,
                                   data=data, link=link, category=category):
                sent += 1
        except Exception:
            logger.exception('Notification to %s failed', uid)
    return sent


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
                        data=None, link='student-dashboard.html', send_push=True,
                        category='classes', idempotency_key=None,
                        return_details=False):
    """Persist first, then attempt push. A push failure never loses the in-app record.
    Returns None (and sends nothing) when the user switched this category off."""
    if not category_allowed(recipient_uid, category):
        return None
    db = get_firestore()
    payload = {
        'recipientId': recipient_uid,
        'title': str(title)[:120],
        'body': str(body)[:500],
        'type': str(notification_type)[:40],
        'category': category,
        'data': {str(k)[:40]: str(v)[:500] for k, v in (data or {}).items()},
        'link': str(link)[:500],
        'read': False,
        'createdAt': _utc_now(),
    }
    # Deterministic IDs let retrying fan-out reuse the same inbox entry.
    doc_ref = (db.collection('notifications').document(str(idempotency_key))
               if idempotency_key else db.collection('notifications').document())
    delivery_ref = (db.collection('notification_delivery').document(str(idempotency_key))
                    if idempotency_key else None)
    already_exists = False
    retry_hashes = None
    try:
        if idempotency_key:
            doc_ref.create(payload)
        else:
            doc_ref.set(payload)
    except AlreadyExists:
        already_exists = True
        existing = delivery_ref.get().to_dict() if delivery_ref else {}
        existing = existing or {}
        prior_status = existing.get('pushStatus', 'pending')
        if prior_status in ('sent', 'disabled') or not return_details:
            logger.info('Notification already persisted; push retry not needed',
                        extra={'notification_id': doc_ref.id, 'recipient_id': recipient_uid,
                               'push_status': prior_status})
            if return_details:
                return {'id': doc_ref.id, 'persisted': True,
                        'already_exists': True, 'push_status': prior_status}
            return doc_ref.id
        retry_hashes = existing.get('failedTokenHashes') or None

    push_status = 'disabled'
    if send_push:
        token_docs = (db.collection('users').document(recipient_uid)
                      .collection('fcmTokens').where('active', '==', True).stream())
        tokens = [d.to_dict().get('token') for d in token_docs if d.to_dict().get('token')]
        if retry_hashes:
            tokens = [token for token in tokens
                      if hashlib.sha256(token.encode('utf-8')).hexdigest() in retry_hashes]
        if tokens:
            push_status = 'sent'
            failed_tokens = []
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
                    if not response.success:
                        failed_tokens.append(tokens[index])
                        push_status = 'partial' if result.success_count else 'failed'
                    if not response.success and response.exception:
                        code = getattr(response.exception, 'code', '')
                        if code in ('messaging/registration-token-not-registered',
                                    'messaging/invalid-registration-token'):
                            # Deactivate stale token; retain the notification record.
                            stale = tokens[index]
                            token_id = hashlib.sha256(stale.encode('utf-8')).hexdigest()
                            db.collection('users').document(recipient_uid).collection('fcmTokens').document(token_id).set(
                                {'active': False, 'updatedAt': _utc_now()}, merge=True)
                logger.info('FCM delivery finished', extra={
                    'notification_id': doc_ref.id, 'recipient_id': recipient_uid,
                    'success_count': result.success_count, 'token_count': len(tokens),
                    'push_status': push_status,
                })
            except Exception:
                push_status = 'failed'
                failed_tokens = tokens
                logger.exception('FCM delivery failed', extra={
                    'notification_id': doc_ref.id, 'recipient_id': recipient_uid,
                })
        else:
            push_status = 'no_tokens'
            failed_tokens = []
    else:
        failed_tokens = []
    failed_hashes = [hashlib.sha256(token.encode('utf-8')).hexdigest()
                     for token in failed_tokens]
    if not failed_tokens and retry_hashes and push_status == 'no_tokens':
        # The failed token may be temporarily inactive or re-registered later.
        # Keep the retry target instead of falling back to all active devices.
        failed_hashes = retry_hashes
    if delivery_ref:
        delivery_ref.set({
            'notificationId': doc_ref.id,
            'recipientId': recipient_uid,
            'pushStatus': push_status,
            'failedTokenHashes': failed_hashes,
            'updatedAt': _utc_now(),
        }, merge=True)
    if return_details:
        return {'id': doc_ref.id, 'persisted': True,
                'already_exists': already_exists,
                'push_status': push_status}
    return doc_ref.id
