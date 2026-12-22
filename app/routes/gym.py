from __future__ import annotations

import copy
import re
import secrets
import time

from flask import Blueprint, jsonify, make_response, request, send_from_directory

from app.services import *
from app.auth import _AUTH_REGISTRATION_LOCK, _AUTH_SESSION_CACHE

bp = Blueprint("gym", __name__)


@bp.route("/api/workout/gyms", methods=['GET', 'POST'])


def workout_gyms():
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_gym_state(username, user_id, require_sheet=request.method == "POST")
    if request.method == "POST":
        body = request.get_json(silent=True) or {}
        gym = normalize_gym({
            "id": f"gym_{int(time.time() * 1000)}",
            "name": (body.get("name") or "우리동네 헬스장").strip(),
            "barbellWeight": as_float(body.get("barbellWeight"), 20.0),
            "availablePlates": body.get("availablePlates", DEFAULT_GYM["availablePlates"]),
            "dumbbellInterval": as_float(body.get("dumbbellInterval"), 2.0),
            "machineProgressionMap": {},
        })
        state["gyms"].append(gym)
        state["activeGymId"] = gym["id"]
        state["activeGymId"], state["gyms"] = normalize_gym_state(state["activeGymId"], state["gyms"])
        save_gym_state(state, username, user_id, require_sheet=True)
        return jsonify({"success": True, "activeGymId": state["activeGymId"], "gyms": state["gyms"], "activeGym": active_gym(state)})

    return jsonify({"activeGymId": state.get("activeGymId"), "gyms": state.get("gyms", [])})


@bp.route("/api/workout/gyms/<gym_id>", methods=['PUT', 'DELETE'])


def workout_gym_detail(gym_id):
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_gym_state(username, user_id, require_sheet=True)
    gyms = state.get("gyms", [])
    gym = next((item for item in gyms if item.get("id") == gym_id), None)

    if request.method == "DELETE":
        if len(gyms) <= 1 or gym is None:
            return jsonify({"success": False, "gyms": gyms})
        state["gyms"] = [item for item in gyms if item.get("id") != gym_id]
        if state.get("activeGymId") == gym_id:
            state["activeGymId"] = state["gyms"][0]["id"]
        state["activeGymId"], state["gyms"] = normalize_gym_state(state["activeGymId"], state["gyms"])
        save_gym_state(state, username, user_id, require_sheet=True)
        return jsonify({"success": True, "gyms": state["gyms"]})

    if gym is None:
        return jsonify({"error": "gym not found"}), 404

    body = request.get_json(silent=True) or {}
    gym["name"] = (body.get("name") or gym["name"]).strip()
    gym["barbellWeight"] = as_float(body.get("barbellWeight"), gym.get("barbellWeight", 20.0))
    if "availablePlates" in body:
        gym["availablePlates"] = clean_plates(body["availablePlates"])
    gym["dumbbellInterval"] = as_float(body.get("dumbbellInterval"), gym.get("dumbbellInterval", 2.0))
    state["activeGymId"], state["gyms"] = normalize_gym_state(state["activeGymId"], state["gyms"])
    save_gym_state(state, username, user_id, require_sheet=True)
    return jsonify({"success": True, "activeGymId": state["activeGymId"], "gyms": state["gyms"], "activeGym": gym})


@bp.route("/api/workout/gyms/select/<gym_id>", methods=['POST'])


def workout_gym_select(gym_id):
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_gym_state(username, user_id, require_sheet=True)
    if any(gym.get("id") == gym_id for gym in state.get("gyms", [])):
        state["activeGymId"] = gym_id
        save_gym_state(state, username, user_id, require_sheet=True)
        return jsonify({"success": True, "activeGymId": state["activeGymId"], "gyms": state["gyms"], "activeGym": active_gym(state)})
    return jsonify({"success": False, "activeGymId": state.get("activeGymId"), "gyms": state.get("gyms", []), "activeGym": active_gym(state)})


@bp.route("/api/workout/gyms/<gym_id>/reset-machine", methods=['POST'])


def workout_gym_reset_machine(gym_id):
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_gym_state(username, user_id, require_sheet=True)
    exercise = (request.args.get("exercise") or "").strip()
    for gym in state.get("gyms", []):
        if gym.get("id") == gym_id:
            machine_map = gym.setdefault("machineProgressionMap", {})
            if exercise:
                machine_map.pop(exercise, None)
            else:
                machine_map.clear()
            save_gym_state(state, username, user_id, require_sheet=True)
            return jsonify({"success": True})
    return jsonify({"success": False}), 404
