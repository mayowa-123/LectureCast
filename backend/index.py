# ============================================================
# LectureCast — backend/index.py
# Main Flask application entry point
# ============================================================

import html
import os
import re

from flask import Flask, jsonify, make_response
from flask_cors import CORS
from backend.config import Config
from backend.services.firebase import init_firebase, get_firestore, get_realtime_db

# ── Import all route blueprints ───────────────────────────
from backend.api.auth      import auth_bp
from backend.api.rooms     import rooms_bp
from backend.api.users     import users_bp
from backend.api.analytics import analytics_bp
from backend.api.ai        import ai_bp
from backend.api.livekit   import livekit_bp
from backend.api.admin     import admin_bp
from backend.api.reports   import reports_bp
from backend.api.notifications import notifications_bp
from backend.api.materials import materials_bp


def create_app():
    """Create and configure the Flask app"""

    app = Flask(__name__)
    app.config.from_object(Config)

    # ── Enable CORS ───────────────────────────────────────
    # The website calls /api on its own address, so it needs no CORS. This list is for other
    # origins (local testing, and the Capacitor app later). Add more in Vercel with
    # ALLOWED_ORIGINS="https://a.example,https://b.example" (no code change).
    # The old 'https://*.vercel.app' entry never matched anything, so it is gone.
    extra_origins = [o.strip() for o in os.environ.get('ALLOWED_ORIGINS', '').split(',') if o.strip()]
    CORS(app, resources={
        r'/api/*': {
            'origins': [
                'http://localhost:3000',
                'http://localhost:5000',
                'https://lecturecast.vercel.app',
                'https://localhost',
                'capacitor://localhost',
            ] + extra_origins,
            'methods': ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
            'allow_headers': ['Content-Type', 'Authorization'],
        }
    })

    # ── Initialize Firebase ───────────────────────────────
    init_firebase()

    # ── Register all blueprints ───────────────────────────
    app.register_blueprint(auth_bp,      url_prefix='/api/auth')
    app.register_blueprint(rooms_bp,     url_prefix='/api/rooms')
    app.register_blueprint(users_bp,     url_prefix='/api/users')
    app.register_blueprint(analytics_bp, url_prefix='/api/analytics')
    app.register_blueprint(ai_bp)
    app.register_blueprint(livekit_bp)
    app.register_blueprint(admin_bp,     url_prefix='/api/admin')
    app.register_blueprint(reports_bp,   url_prefix='/api/reports')
    app.register_blueprint(notifications_bp, url_prefix='/api/notifications')
    app.register_blueprint(materials_bp, url_prefix='/api/materials')

    @app.route('/join/<room_code>')
    def join_share_preview(room_code):
        """Return crawler-readable class metadata, then hand browsers to the app join flow."""
        code = str(room_code or '').strip().upper()
        if not re.fullmatch(r'[A-Z0-9]{6}', code):
            return jsonify({'success': False, 'message': 'Invalid room code'}), 404

        try:
            room_id = get_realtime_db().child('roomCodes/' + code).get()
            room_data = None
            if room_id:
                room_doc = get_firestore().collection('rooms').document(str(room_id)).get()
                if room_doc.exists:
                    room_data = room_doc.to_dict() or {}
            if not room_data:
                matches = get_firestore().collection('rooms').where('code', '==', code).limit(1).stream()
                for room_doc in matches:
                    room_data = room_doc.to_dict() or {}
                    break
        except Exception:
            app.logger.exception('Could not build share preview for room %s', code)
            return jsonify({'success': False, 'message': 'Class preview is temporarily unavailable'}), 503

        if not room_data:
            return jsonify({'success': False, 'message': 'Class not found'}), 404

        public_base = os.environ.get('PUBLIC_APP_URL', 'https://www.lecturecast.ng').rstrip('/')
        course = str(room_data.get('courseTitle') or room_data.get('courseCode') or 'Live class')
        lecturer = str(room_data.get('lecturerName') or 'the lecturer')
        title = course + ' live class on LectureCast'
        description = 'Join ' + course + ' live on LectureCast. Lecturer: ' + lecturer + '. Room Code: ' + code
        canonical = public_base + '/join/' + code
        image = public_base + '/og/lecturecast-share.png'
        title_attr = html.escape(title, quote=True)
        desc_attr = html.escape(description, quote=True)
        canonical_attr = html.escape(canonical, quote=True)
        image_attr = html.escape(image, quote=True)
        continue_url = '/join.html?code=' + code
        page = '''<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title><meta name="description" content="{description}">
<link rel="canonical" href="{canonical}">
<meta property="og:type" content="website"><meta property="og:site_name" content="LectureCast">
<meta property="og:title" content="{title}"><meta property="og:description" content="{description}">
<meta property="og:image" content="{image}"><meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630"><meta property="og:url" content="{canonical}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="{title}">
<meta name="twitter:description" content="{description}"><meta name="twitter:image" content="{image}">
<meta name="theme-color" content="#0b7186"></head><body>
<main><h1>{title}</h1><p>{description}</p><a href="{continue_url}">Open this class in LectureCast</a></main>
<script>window.location.replace({continue_json});</script></body></html>'''.format(
            title=title_attr,
            description=desc_attr,
            canonical=canonical_attr,
            image=image_attr,
            continue_url=html.escape(continue_url, quote=True),
            continue_json=__import__('json').dumps(continue_url),
        )
        response = make_response(page, 200)
        response.headers['Content-Type'] = 'text/html; charset=utf-8'
        response.headers['Cache-Control'] = 'public, max-age=0, s-maxage=300, stale-while-revalidate=600'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    # ── Health check route ────────────────────────────────
    @app.route('/')
    def home():
        return jsonify({
            'app':     'LectureCast API',
            'status':  'running',
            'version': '1.0.0',
        })

    @app.route('/api/health')
    def health():
        return jsonify({
            'status':  'healthy',
            'message': 'LectureCast backend is running',
        })

    # ── Handle 404 errors ─────────────────────────────────
    @app.errorhandler(404)
    def not_found(e):
        return jsonify({
            'success': False,
            'message': 'Route not found',
        }), 404

    # ── Handle 500 errors ─────────────────────────────────
    @app.errorhandler(500)
    def server_error(e):
        return jsonify({
            'success': False,
            'message': 'Internal server error',
        }), 500

    return app


# ── Create app instance ───────────────────────────────────
app = create_app()


# ── Run locally for testing ───────────────────────────────
if __name__ == '__main__':
    app.run(
        debug=Config.DEBUG,
        port=5000
    )
