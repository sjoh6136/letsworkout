from __future__ import annotations

import copy
import re
import secrets
import time

from flask import Blueprint, jsonify, make_response, request, send_from_directory

from app.services import *
from app.auth import _AUTH_REGISTRATION_LOCK, _AUTH_SESSION_CACHE

bp = Blueprint("auth", __name__)


@bp.route("/api/workout/keepalive", methods=['POST'])


def workout_keepalive():
    username = current_request_username()
    user_id = current_request_user_id()
    warmed = touch_state_cache(username)
    if not warmed:
        load_state(force_refresh=True, username=username, user_id=user_id)
    return ("", 204)


@bp.route("/api/auth/status")


def auth_status():
    user = current_user_from_cookie()
    if user:
        return jsonify({
            "authenticated": True,
            "user": user,
            "setupRequired": False,
            "sheetsConnected": sheets_connected_cached(),
        })

    auth_state = load_auth_state()
    user = current_user_from_cookie(auth_state)
    return jsonify({
        "authenticated": bool(user),
        "user": user,
        "setupRequired": not has_users(auth_state),
        "sheetsConnected": sheets_connected(),
    })


@bp.route("/api/auth/register", methods=['POST'])


def auth_register():
    body = request.get_json(silent=True) or {}
    raw_username = str(body.get("username") or "").strip()
    username = normalize_username(raw_username)
    password = str(body.get("password") or "")
    display_name = str(body.get("displayName") or username).strip()

    if not re.fullmatch(r"[A-Za-z]{2,32}", raw_username):
        return jsonify({"error": "아이디는 영문 알파벳 2~32자로 입력해주세요."}), 400
    if not 8 <= len(password) <= 128:
        return jsonify({"error": "비밀번호는 8~128자로 입력해주세요."}), 400

    with _AUTH_REGISTRATION_LOCK:
        auth_state = load_auth_state()
        if any(normalize_username(item.get("username")) == username for item in auth_state.get("users", [])):
            return jsonify({"error": "이미 사용 중인 아이디입니다."}), 409

        store = sheets_store()
        if REQUIRE_SHEETS_FOR_FINISH and not store.connected:
            return jsonify({"error": "계정 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해주세요."}), 503

        salt, password_hash = hash_password(password)
        user = normalize_user({
            "id": f"user_{secrets.token_hex(12)}",
            "username": username,
            "displayName": display_name or username,
            "passwordSalt": salt,
            "passwordHash": password_hash,
            "iterations": AUTH_PASSWORD_ITERATIONS,
            "active": True,
            "createdAt": now_iso(),
            "lastLoginAt": now_iso(),
        })
        token, session = create_session_for_user(user)
        try:
            append_auth_user_and_session(auth_state, user, session)
        except Exception as exc:
            print(f"[warn] failed to create auth account: {exc}")
            return jsonify({"error": "계정 저장에 실패했습니다. 잠시 후 다시 시도해주세요."}), 503

    response = make_response(jsonify({
        "authenticated": True,
        "user": public_user(user),
        "setupRequired": False,
    }))
    return attach_session_cookie(response, token)


@bp.route("/api/auth/login", methods=['POST'])


def auth_login():
    auth_state = load_auth_state()
    users = auth_state.get("users", [])

    if not has_users(auth_state):
        return jsonify({"error": "먼저 계정을 만들어주세요.", "setupRequired": True}), 400

    body = request.get_json(silent=True) or {}
    username = normalize_username(body.get("username"))
    password = str(body.get("password") or "")
    user = find_user_by_username(users, username)

    if not user or not verify_password(password, user.get("passwordSalt"), user.get("passwordHash"), user.get("iterations")):
        return jsonify({"error": "아이디 또는 비밀번호가 맞지 않습니다."}), 401

    user["lastLoginAt"] = now_iso()
    token, session = create_session_for_user(user)
    try:
        append_auth_session(auth_state, session)
    except Exception as exc:
        print(f"[warn] failed to create auth session: {exc}")
        return jsonify({"error": "로그인 세션 저장에 실패했습니다. 잠시 후 다시 시도해주세요."}), 503

    response = make_response(jsonify({
        "authenticated": True,
        "user": public_user(user),
        "setupRequired": False,
    }))
    return attach_session_cookie(response, token)


@bp.route("/api/auth/logout", methods=['POST'])


def auth_logout():
    token = request.cookies.get(AUTH_COOKIE_NAME)
    if token:
        token_hash = session_token_hash(token)
        auth_state = load_auth_state()
        try:
            revoke_auth_session(auth_state, token_hash, now_iso())
        except Exception as exc:
            print(f"[warn] failed to revoke auth session: {exc}")
        _AUTH_SESSION_CACHE.pop(token_hash, None)

    response = make_response(jsonify({"success": True, "authenticated": False}))
    return clear_session_cookie(response)
