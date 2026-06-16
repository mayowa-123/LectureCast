# ============================================================
# LectureCast — services/firebase.py
# Firebase Admin SDK connection
# ============================================================

import firebase_admin
from firebase_admin import credentials, firestore, db, auth
import os
import json

# ── Global references ─────────────────────────────────────
_firebase_app  = None
_firestore_db  = None
_realtime_db   = None

def init_firebase():
    """Initialize Firebase Admin SDK"""
    global _firebase_app, _firestore_db, _realtime_db

    if _firebase_app is not None:
        return _firebase_app

    try:
        # ── Try environment variable first (for Vercel) ────
        firebase_credentials = os.environ.get('FIREBASE_CREDENTIALS')

        if firebase_credentials:
            # Credentials stored as JSON string in env variable
            cred_dict = json.loads(firebase_credentials)
            cred = credentials.Certificate(cred_dict)
        else:
            # Local development — use service account file
            cred = credentials.Certificate('backend/serviceAccount.json')

        # ── Initialize the app ─────────────────────────────
        _firebase_app = firebase_admin.initialize_app(cred, {
            'databaseURL': os.environ.get(
                'FIREBASE_DATABASE_URL',
                'https://lecturecast-6a1de-default-rtdb.firebaseio.com'
            )
        })

        # ── Get service references ─────────────────────────
        _firestore_db = firestore.client()
        _realtime_db  = db.reference()

        print('[LectureCast] Firebase connected successfully')
        return _firebase_app

    except Exception as e:
        print(f'[LectureCast] Firebase connection error: {e}')
        return None


def get_firestore():
    """Get Firestore database client"""
    global _firestore_db
    if _firestore_db is None:
        init_firebase()
    return _firestore_db


def get_realtime_db():
    """Get Realtime Database reference"""
    global _realtime_db
    if _realtime_db is None:
        init_firebase()
    return _realtime_db


def get_auth():
    """Get Firebase Auth"""
    init_firebase()
    return auth


def verify_token(id_token):
    """
    Verify Firebase ID token from frontend
    Returns user data if valid, None if invalid
    """
    try:
        init_firebase()
        decoded_token = auth.verify_id_token(id_token)
        return decoded_token
    except Exception as e:
        print(f'[LectureCast] Token verification failed: {e}')
        return None


def get_user(uid):
    """Get user record from Firebase Auth"""
    try:
        init_firebase()
        return auth.get_user(uid)
    except Exception as e:
        print(f'[LectureCast] Get user failed: {e}')
        return None
