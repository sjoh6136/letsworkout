from __future__ import annotations

import copy
import re
import secrets
import time

from flask import Blueprint, jsonify, make_response, request, send_from_directory

from app.services import *
from app.auth import _AUTH_REGISTRATION_LOCK, _AUTH_SESSION_CACHE

bp = Blueprint("health", __name__)


@bp.route("/")


def index():
    return send_from_directory(STATIC_DIR, "index.html")


@bp.route("/healthz")


def healthz():
    return jsonify({
        "ok": True,
        "release": APP_RELEASE,
        "commit": APP_BUILD_COMMIT,
    })


@bp.route("/api/exercises")


def exercises():
    return jsonify(load_json(EXERCISE_DEFINITIONS_FILE, {}))


@bp.route("/<path:path>")


def static_files(path):
    static_root = STATIC_DIR.resolve()
    target = (static_root / path).resolve()
    try:
        target.relative_to(static_root)
    except ValueError:
        return jsonify({"error": "not found"}), 404

    if target.is_file():
        return send_from_directory(STATIC_DIR, path)

    if path.startswith("api/"):
        return jsonify({"error": "not found"}), 404

    return send_from_directory(STATIC_DIR, "index.html")
