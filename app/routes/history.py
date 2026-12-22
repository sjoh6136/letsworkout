from __future__ import annotations

import copy
import re
import secrets
import time

from flask import Blueprint, jsonify, make_response, request, send_from_directory

from app.services import *
from app.auth import _AUTH_REGISTRATION_LOCK, _AUTH_SESSION_CACHE

bp = Blueprint("history", __name__)


@bp.route("/api/workout/logs")


def workout_logs():
    return jsonify(load_state(username=current_request_username(), user_id=current_request_user_id()).get("logs", []))


@bp.route("/api/workout/logs/<int:row_number>/edit", methods=['POST'])


def edit_workout_log(row_number):
    username = current_request_username()
    user_id = current_request_user_id()
    store = sheets_store()
    if not store.connected:
        return jsonify({"error": "Google Sheets에 연결한 뒤 다시 시도해주세요."}), 503
    body = request.get_json(silent=True) or {}
    def target_rpe_for(row):
        choices = load_choices(store, normalize_username(username))
        mapped = store.parse_log_row(row, username, user_id)
        if mapped:
            mapped["sheetRow"] = row_number
            attach_choices([mapped], choices, normalize_username(username))
            if mapped.get("progressionChoice"):
                return mapped["progressionChoice"]
        split = as_int(row[2])
        if split == 0:
            return 8.0
        routines = routines_for_progress(load_routine_progress(username, user_id))
        replacements = [r for r in store.load_replacements(username, user_id)
                        if r.get("date") == row[0] and as_int(r.get("split")) == split
                        and as_int(r.get("week")) == as_int(row[3]) and r.get("day") == row[4]]
        definitions = workout_exercise_lookup(routines, split, row[4], replacements)
        return as_float(definitions.get(row[5], {}).get("rpeTarget"), 8.0)
    try:
        result = edit_saved_log(store, normalize_username(username), row_number,
                                str(body.get("rowVersion") or ""), str(body.get("editId") or ""),
                                body, target_rpe_for, undo=body.get("undo") is True)
        invalidate_state_cache(username)
        return jsonify(result)
    except EditConflict as exc:
        return jsonify({"error": str(exc)}), 409
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception:
        invalidate_state_cache(username)
        return jsonify({"error": "수정 저장을 확인하지 못했습니다. 같은 화면에서 다시 저장해주세요."}), 503


@bp.route("/api/cardio/logs")


def cardio_logs():
    return jsonify(load_state(username=current_request_username(), user_id=current_request_user_id()).get("cardioLogs", []))


@bp.route("/api/workout/replacements")


def workout_replacements():
    return jsonify(load_state(username=current_request_username(), user_id=current_request_user_id()).get("replacements", []))
