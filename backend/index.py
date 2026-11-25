# ============================================================
# LectureCast — backend/index.py
# Main Flask application entry point
# ============================================================

import os

from flask import Flask, jsonify
from flask_cors import CORS
from backend.config import Config
from backend.services.firebase import init_firebase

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
