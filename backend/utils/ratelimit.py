# ============================================================
# LectureCast - utils/ratelimit.py
# Simple per-user rate limiter.
# NOTE: on Vercel each warm server instance keeps its own counters, so this
# stops loops and casual abuse but is not a hard global limit. For a hard
# limit later, move the counters to a shared store (Upstash Redis or Firestore).
# ============================================================

import threading
import time
from functools import wraps

from flask import request, jsonify

_hits = {}
_lock = threading.Lock()


def _allow(key, limit, window):
    now = time.time()
    with _lock:
        recent = [t for t in _hits.get(key, []) if now - t < window]
        if len(recent) >= limit:
            _hits[key] = recent
            return False, int(window - (now - recent[0])) + 1
        recent.append(now)
        _hits[key] = recent
        # keep the table small
        if len(_hits) > 5000:
            for k in [k for k, v in _hits.items() if not v or now - v[-1] > window]:
                _hits.pop(k, None)
        return True, 0


def rate_limit(limit, window, scope):
    """Allow `limit` calls per `window` seconds per signed-in user. Put it BELOW @require_auth."""
    def deco(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            user = getattr(request, 'current_user', None) or {}
            who = user.get('uid') or request.remote_addr or 'anon'
            ok, wait = _allow(f'{scope}:{who}', limit, window)
            if not ok:
                resp = jsonify({'error': f'Too many requests. Please wait {wait} seconds and try again.'})
                resp.status_code = 429
                resp.headers['Retry-After'] = str(wait)
                return resp
            return f(*args, **kwargs)
        return wrapper
    return deco
