from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
from flask import g, jsonify, request

from .common import *
from .config import *
from .sheets_store import sheets_store

_AUTH_SESSION_CACHE = {}
_AUTH_REGISTRATION_LOCK = threading.Lock()
PUBLIC_AUTH_PATHS = {
    "/api/auth/status", "/api/auth/register", "/api/auth/login", "/api/auth/logout",
}


def hash_password(password, salt_hex=None, iterations=AUTH_PASSWORD_ITERATIONS):
    salt_hex = salt_hex or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        str(password).encode("utf-8"),
        bytes.fromhex(salt_hex),
        int(iterations),
    ).hex()
    return salt_hex, digest


def verify_password(password, salt_hex, expected_hash, iterations):
    if not password or not salt_hex or not expected_hash:
        return False
    _, digest = hash_password(password, salt_hex=salt_hex, iterations=int(iterations or AUTH_PASSWORD_ITERATIONS))
    return hmac.compare_digest(digest, str(expected_hash))


def session_token_hash(token):
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


def public_user(user):
    if not user:
        return None
    return {
        "id": user.get("id"),
        "username": user.get("username"),
        "displayName": user.get("displayName") or user.get("username"),
    }


def active_users(users):
    return [user for user in users or [] if sheet_bool(user.get("active", True))]


def session_is_active(session):
    if not session or session.get("revokedAt"):
        return False
    expires_at = parse_iso_dt(session.get("expiresAt"))
    return bool(expires_at and expires_at > now_dt())


def load_auth_state():
    local_state = load_json(AUTH_FILE, {"users": [], "sessions": []})
    if not isinstance(local_state, dict):
        local_state = {"users": [], "sessions": []}

    store = sheets_store()
    if store.connected:
        try:
            state = {
                "users": store.load_users(),
                "sessions": store.load_sessions(),
            }
            save_json(AUTH_FILE, state)
            return state
        except Exception as exc:
            print(f"[warn] failed to load auth state from Google Sheets, using local file state: {exc}")

    return {
        "users": [normalize_user(user) for user in local_state.get("users", [])],
        "sessions": [normalize_session(session) for session in local_state.get("sessions", [])],
    }


def save_auth_state(users, sessions):
    users = [normalize_user(user) for user in users or [] if normalize_username(user.get("username"))]
    sessions = [normalize_session(session) for session in sessions or [] if session.get("tokenHash")]

    store = sheets_store()
    if store.connected:
        try:
            store.save_users(users)
            store.save_sessions(sessions)
        except Exception as exc:
            print(f"[warn] failed to save auth state to Google Sheets: {exc}")

    save_json(AUTH_FILE, {"users": users, "sessions": sessions})
    return users, sessions


def save_auth_local(users, sessions):
    users = [normalize_user(user) for user in users or [] if normalize_username(user.get("username"))]
    sessions = [normalize_session(session) for session in sessions or [] if session.get("tokenHash")]
    save_json(AUTH_FILE, {"users": users, "sessions": sessions})
    return users, sessions


def append_auth_user_and_session(auth_state, user, session):
    users = [normalize_user(item) for item in auth_state.get("users", [])]
    sessions = [normalize_session(item) for item in auth_state.get("sessions", []) if item.get("tokenHash")]
    user = normalize_user(user)
    session = normalize_session(session)

    store = sheets_store()
    if store.connected:
        store.append_user(user)
        store.append_session(session)

    users.append(user)
    sessions.append(session)
    return save_auth_local(users, sessions)


def append_auth_session(auth_state, session):
    users = [normalize_user(item) for item in auth_state.get("users", [])]
    sessions = [normalize_session(item) for item in auth_state.get("sessions", []) if item.get("tokenHash")]
    session = normalize_session(session)

    store = sheets_store()
    if store.connected:
        store.append_session(session)

    sessions.append(session)
    return save_auth_local(users, sessions)


def revoke_auth_session(auth_state, token_hash, revoked_at):
    users = [normalize_user(item) for item in auth_state.get("users", [])]
    sessions = [normalize_session(item) for item in auth_state.get("sessions", []) if item.get("tokenHash")]
    changed = False
    for session in sessions:
        if session.get("tokenHash") == token_hash and not session.get("revokedAt"):
            session["revokedAt"] = revoked_at
            changed = True

    store = sheets_store()
    if store.connected:
        changed = store.revoke_session(token_hash, revoked_at) or changed

    if changed:
        save_auth_local(users, sessions)
    return changed


def has_users(auth_state=None):
    state = auth_state or load_auth_state()
    return bool(active_users(state.get("users", [])))


def find_user_by_username(users, username):
    username = normalize_username(username)
    return next((user for user in users if user.get("username") == username and sheet_bool(user.get("active", True))), None)


def find_user_by_id(users, user_id):
    return next((user for user in users if user.get("id") == user_id and sheet_bool(user.get("active", True))), None)


def create_session_for_user(user):
    token = secrets.token_urlsafe(32)
    created_at = now_dt()
    session = {
        "tokenHash": session_token_hash(token),
        "userId": user.get("id"),
        "username": user.get("username"),
        "createdAt": created_at.isoformat(timespec="seconds"),
        "expiresAt": (created_at + timedelta(days=AUTH_SESSION_DAYS)).isoformat(timespec="seconds"),
        "revokedAt": "",
        "userAgent": request.headers.get("User-Agent", "")[:200],
    }
    _AUTH_SESSION_CACHE[session["tokenHash"]] = (time.time() + AUTH_CACHE_SECONDS, public_user(user))
    return token, session


def secure_cookie_request():
    return request.is_secure or request.headers.get("X-Forwarded-Proto", "").lower() == "https"


def attach_session_cookie(response, token):
    response.set_cookie(
        AUTH_COOKIE_NAME,
        token,
        max_age=AUTH_SESSION_DAYS * 24 * 60 * 60,
        httponly=True,
        secure=secure_cookie_request(),
        samesite="Lax",
        path="/",
    )
    return response


def clear_session_cookie(response):
    response.delete_cookie(AUTH_COOKIE_NAME, path="/", samesite="Lax")
    return response


def current_user_from_cookie(auth_state=None):
    token = request.cookies.get(AUTH_COOKIE_NAME)
    if not token:
        return None

    token_hash = session_token_hash(token)
    cached = _AUTH_SESSION_CACHE.get(token_hash)
    if cached and cached[0] > time.time():
        return cached[1]

    state = auth_state or load_auth_state()
    session = next((item for item in state.get("sessions", []) if item.get("tokenHash") == token_hash), None)
    if not session_is_active(session):
        _AUTH_SESSION_CACHE.pop(token_hash, None)
        return None

    user = find_user_by_id(state.get("users", []), session.get("userId"))
    if not user:
        _AUTH_SESSION_CACHE.pop(token_hash, None)
        return None

    safe_user = public_user(user)
    _AUTH_SESSION_CACHE[token_hash] = (time.time() + AUTH_CACHE_SECONDS, safe_user)
    return safe_user


def require_auth_for_api():
    if request.method == "OPTIONS":
        return None
    if not request.path.startswith("/api/") or request.path in PUBLIC_AUTH_PATHS:
        return None

    user = current_user_from_cookie()
    if user:
        expected_username = normalize_username(request.headers.get("X-LW-Expected-Username"))
        actual_username = normalize_username(user.get("username"))
        if expected_username and expected_username != actual_username:
            response = jsonify({
                "error": "account_changed",
                "message": "다른 탭에서 로그인 계정이 변경되었습니다.",
                "accountChanged": True,
                "retryable": False,
            })
            response.headers["X-LW-Account-Changed"] = "1"
            return response, 409
        g.current_user = user
        return None

    return jsonify({
        "error": "unauthorized",
        "setupRequired": not has_users(),
    }), 401


def current_request_user():
    user = getattr(g, "current_user", None)
    if isinstance(user, dict):
        return user
    return {}


def current_request_user_id():
    user = current_request_user()
    if isinstance(user, dict):
        return str(user.get("id") or "").strip()
    return ""


def current_request_username():
    user = current_request_user()
    if isinstance(user, dict):
        return normalize_username(user.get("username"))
    return ""
