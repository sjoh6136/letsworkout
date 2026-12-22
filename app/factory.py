from __future__ import annotations

from flask import Flask, jsonify, request

from .auth import require_auth_for_api
from .config import ALLOWED_ORIGIN
from .errors import SettingsSaveError
from .routes.auth import bp as auth_bp
from .routes.gym import bp as gym_bp
from .routes.health import bp as health_bp
from .routes.history import bp as history_bp
from .routes.settings import bp as settings_bp
from .routes.workout import bp as workout_bp


def handle_settings_save_error(error):
    return jsonify({
        "error": error.code,
        "message": str(error),
        "retryable": True,
    }), 503


def add_deployment_headers(response):
    if ALLOWED_ORIGIN:
        response.headers["Access-Control-Allow-Origin"] = ALLOWED_ORIGIN
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,DELETE,OPTIONS"
    if request.method == "GET":
        content_type = response.headers.get("Content-Type", "")
        request_path = request.path or ""
        is_html_shell = (
            "text/html" in content_type
            or request_path in {"/", "/index.html"}
            or request_path.endswith(".html")
        )
        if is_html_shell:
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
    return response


def create_app():
    app = Flask(__name__, static_folder=None)
    app.register_error_handler(SettingsSaveError, handle_settings_save_error)
    app.before_request(require_auth_for_api)
    app.after_request(add_deployment_headers)

    # Register the SPA catch-all last. Werkzeug still selects the most specific
    # rule, while this order keeps the route table easy to audit.
    app.register_blueprint(auth_bp)
    app.register_blueprint(settings_bp)
    app.register_blueprint(history_bp)
    app.register_blueprint(workout_bp)
    app.register_blueprint(gym_bp)
    app.register_blueprint(health_bp)
    return app
