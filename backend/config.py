# ============================================================
# LectureCast — config.py
# App configuration and environment variables
# ============================================================

import os
from dotenv import load_dotenv

# Load environment variables from .env file
load_dotenv()

class Config:
    # ── App settings ────────────────────────────────────────
    SECRET_KEY = os.environ.get('SECRET_KEY', 'lecturecast-dev-key-change-in-production')
    DEBUG = os.environ.get('DEBUG', 'False') == 'True'
    
    # ── Firebase settings ────────────────────────────────────
    FIREBASE_PROJECT_ID = os.environ.get('FIREBASE_PROJECT_ID', 'lecturecast-6a1de')
    FIREBASE_DATABASE_URL = os.environ.get(
        'FIREBASE_DATABASE_URL', 
        'https://lecturecast-6a1de-default-rtdb.firebaseio.com'
    )
    
    # ── Collections ──────────────────────────────────────────
    USERS_COLLECTION       = 'users'
    ROOMS_COLLECTION       = 'rooms'
    ATTENDANCE_COLLECTION  = 'attendance'
    ANALYTICS_COLLECTION   = 'analytics'
    
    # ── Room settings ────────────────────────────────────────
    ROOM_CODE_LENGTH   = 6
    MAX_ROOM_STUDENTS  = 500
    
    # ── Token settings ───────────────────────────────────────
    TOKEN_EXPIRY_HOURS = 24
# ============ GROQ API (FREE) ============
GROQ_API_KEY = os.getenv('GROQ_API_KEY')
if not GROQ_API_KEY:
    raise ValueError("GROQ_API_KEY environment variable is required")
