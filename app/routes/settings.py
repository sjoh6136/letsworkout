from __future__ import annotations

import copy
import re
import secrets
import time

from flask import Blueprint, jsonify, make_response, request, send_from_directory

from app.services import *
from app.auth import _AUTH_REGISTRATION_LOCK, _AUTH_SESSION_CACHE

bp = Blueprint("settings", __name__)


@bp.route("/api/workout/settings", methods=['GET', 'POST'])


def workout_settings():
    username = current_request_username()
    user_id = current_request_user_id()
    if request.method == "POST":
        state = load_settings_state(username, user_id, require_sheet=True)
        body = request.get_json(silent=True) or {}
        for key, default in DEFAULT_ONE_RMS.items():
            if key in body:
                state["oneRms"][key] = bool(body[key]) if isinstance(default, bool) else as_float(body[key], default)
        state["oneRms"]["activeSplit"] = as_int(state["oneRms"].get("activeSplit"), 5)
        save_state(
            state,
            sync_gyms=False,
            username=username,
            user_id=user_id,
            require_sheet=True,
            cache_state=False,
        )
        return jsonify(state["oneRms"])

    state = load_state(username=username, user_id=user_id)
    return jsonify({"oneRms": state["oneRms"], "sheetsConnected": sheets_connected()})


@bp.route("/api/workout/bootstrap")


def workout_bootstrap():
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_state(username=username, user_id=user_id)
    progress = load_routine_progress(username, user_id)
    routines = routines_for_progress(progress)
    progress_payload = routine_progress_payload(state, username, user_id, progress, routines)
    return jsonify({
        "oneRms": state["oneRms"],
        "sheetsConnected": sheets_connected(),
        "gyms": state.get("gyms", []),
        "activeGymId": state.get("activeGymId"),
        "exerciseDefinitions": load_json(EXERCISE_DEFINITIONS_FILE, {}),
        "routine": apply_progression(routines, state, progress),
        "status": workout_status_payload(state, routines, progress),
        "routineProgress": progress_payload,
        "twoDayProgram": progress_payload["2"],
        "logs": state.get("logs", []),
        "replacements": state.get("replacements", []),
        "cardioLogs": state.get("cardioLogs", []),
    })


@bp.route("/api/workout/routine")


def workout_routine():
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_state(username=username, user_id=user_id)
    progress = load_routine_progress(username, user_id)
    return jsonify(apply_progression(routines_for_progress(progress), state, progress))


@bp.route("/api/workout/status")


def workout_status():
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_state(username=username, user_id=user_id)
    progress = load_routine_progress(username, user_id)
    routines = routines_for_progress(progress)
    progress_payload = routine_progress_payload(state, username, user_id, progress, routines)
    payload = workout_status_payload(state, routines, progress)
    payload["routineProgress"] = progress_payload
    payload["twoDayProgram"] = progress_payload["2"]
    return jsonify(payload)


@bp.route("/api/routine-progress", methods=['GET', 'POST'])


def routine_progress():
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_state(username=username, user_id=user_id)
    progress = load_routine_progress(username, user_id)
    if request.method == "POST":
        body = request.get_json(silent=True) or {}
        split = normalize_split_key(body.get("split", state["oneRms"].get("activeSplit", 5)))
        current = normalize_routine_progress_entry(progress.get(split), split)
        expected_updated_at = str(body.get("expectedUpdatedAt") or "").strip()
        if expected_updated_at != str(current.get("updatedAt") or "").strip():
            return jsonify({
                "error": "다른 기기에서 진행 위치가 변경되었습니다. 최신 상태를 불러온 뒤 다시 시도해주세요.",
                "retryable": False,
            }), 409
        previous_version = current.get("version")
        if body.get("reset"):
            current["baselineLogCount"] = split_log_count(state, split)
            current["startedAt"] = today_iso()
        if split == "2" and "version" in body:
            next_version = str(body.get("version") or current.get("version"))
            current = select_two_day_cycle(
                current,
                next_version,
                split_log_count(state, split),
                create=bool(body.get("reset") and next_version != previous_version),
            )
        if "blockLength" in body:
            current["blockLength"] = as_int(body.get("blockLength"), current.get("blockLength", 12))
        progress[split] = normalize_routine_progress_entry(current, split)
        try:
            progress = save_routine_progress(progress, username, user_id, splits=[split])
        except RoutineProgressConflictError as exc:
            return jsonify({"error": str(exc), "retryable": False}), 409
        except RoutineProgressSaveError as exc:
            return jsonify({"error": str(exc), "retryable": True}), 503
    routines = routines_for_progress(progress)
    payload = routine_progress_payload(state, username, user_id, progress, routines)
    status_payload = workout_status_payload(state, routines, progress)
    return jsonify({
        "progress": payload,
        "active": payload[normalize_split_key(state["oneRms"].get("activeSplit", 5))],
        "twoDayProgram": payload["2"],
        "routine": apply_progression(routines, state, progress),
        "status": status_payload,
    })


@bp.route("/api/two-day-program", methods=['GET', 'POST'])


def two_day_program():
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_state(username=username, user_id=user_id)
    progress = load_routine_progress(username, user_id)
    if request.method == "POST":
        body = request.get_json(silent=True) or {}
        current = normalize_routine_progress_entry(progress.get("2"), 2)
        expected_updated_at = str(body.get("expectedUpdatedAt") or "").strip()
        if expected_updated_at != str(current.get("updatedAt") or "").strip():
            return jsonify({
                "error": "다른 기기에서 진행 위치가 변경되었습니다. 최신 상태를 불러온 뒤 다시 시도해주세요.",
                "retryable": False,
            }), 409
        previous_version = current.get("version")
        if body.get("reset"):
            current["baselineLogCount"] = split_log_count(state, 2)
            current["startedAt"] = today_iso()
        if "version" in body:
            next_version = str(body.get("version") or current.get("version"))
            current = select_two_day_cycle(
                current,
                next_version,
                split_log_count(state, 2),
                create=bool(body.get("reset") and next_version != previous_version),
            )
        if "blockLength" in body:
            current["blockLength"] = as_int(body.get("blockLength"), current.get("blockLength", 12))
        progress["2"] = normalize_routine_progress_entry(current, 2)
        try:
            progress = save_routine_progress(progress, username, user_id, splits=["2"])
        except RoutineProgressConflictError as exc:
            return jsonify({"error": str(exc), "retryable": False}), 409
        except RoutineProgressSaveError as exc:
            return jsonify({"error": str(exc), "retryable": True}), 503
    routines = routines_for_progress(progress)
    return jsonify(two_day_program_payload(state, username, user_id, progress, routines))
