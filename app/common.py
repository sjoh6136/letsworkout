from __future__ import annotations

import copy
import json
import math
import re
import secrets
import time
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .config import APP_TIMEZONE, AUTH_PASSWORD_ITERATIONS, AUTH_SESSION_DAYS, DEFAULT_GYM


def load_json(path: Path, fallback):
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        print(f"[warn] failed to read {path.name}: {exc}")
    return copy.deepcopy(fallback)


def save_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(path)


def sheet_float(value, default=0.0):
    try:
        return float(str(value).strip())
    except (TypeError, ValueError):
        return default


def sheet_int(value, default=0):
    try:
        return int(float(str(value).strip()))
    except (TypeError, ValueError):
        return default


def sheet_json(value, default):
    if value in (None, ""):
        return copy.deepcopy(default)
    try:
        return json.loads(str(value))
    except (TypeError, ValueError, json.JSONDecodeError):
        return copy.deepcopy(default)


def sheet_bool(value):
    return str(value).strip().lower() in {"1", "true", "yes", "y", "active", "활성"}


def now_dt():
    try:
        tz = ZoneInfo(APP_TIMEZONE)
    except ZoneInfoNotFoundError:
        tz = ZoneInfo("UTC")
    return datetime.now(tz)


def now_iso():
    return now_dt().isoformat(timespec="seconds")


def routine_progress_revision():
    return f"{now_dt().isoformat(timespec='microseconds')}#{secrets.token_hex(4)}"


def parse_iso_dt(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=now_dt().tzinfo)
        return parsed
    except ValueError:
        return None


def canonical_session_started_at(value, fallback=""):
    parsed = parse_iso_dt(value) or parse_iso_dt(fallback)
    return parsed.isoformat(timespec="milliseconds") if parsed else now_iso()


def normalize_username(username):
    return re.sub(r"\s+", "", str(username or "")).strip().lower()


def safe_username_suffix(username):
    username = normalize_username(username)
    suffix = re.sub(r"[^0-9a-zA-Z_-]+", "_", username).strip("_")
    return suffix[:40] or ""


def user_tab_title(base_title, username):
    suffix = safe_username_suffix(username)
    return f"{base_title}__{suffix}" if suffix else base_title


def normalize_user(user):
    source = user if isinstance(user, dict) else {}
    username = normalize_username(source.get("username"))
    return {
        "id": str(source.get("id") or f"user_{int(time.time() * 1000)}").strip(),
        "username": username,
        "displayName": str(source.get("displayName") or username or "User").strip(),
        "passwordSalt": str(source.get("passwordSalt") or "").strip(),
        "passwordHash": str(source.get("passwordHash") or "").strip(),
        "iterations": sheet_int(source.get("iterations"), AUTH_PASSWORD_ITERATIONS),
        "active": sheet_bool(source.get("active", True)),
        "createdAt": str(source.get("createdAt") or now_iso()),
        "lastLoginAt": str(source.get("lastLoginAt") or ""),
    }


def normalize_session(session):
    source = session if isinstance(session, dict) else {}
    return {
        "tokenHash": str(source.get("tokenHash") or "").strip(),
        "userId": str(source.get("userId") or "").strip(),
        "username": normalize_username(source.get("username")),
        "createdAt": str(source.get("createdAt") or now_iso()),
        "expiresAt": str(source.get("expiresAt") or (now_dt() + timedelta(days=AUTH_SESSION_DAYS)).isoformat(timespec="seconds")),
        "revokedAt": str(source.get("revokedAt") or ""),
        "userAgent": str(source.get("userAgent") or "")[:200],
    }


def clean_plates(plates):
    values = []
    for plate in plates or []:
        value = as_float(plate)
        if value > 0 and value not in values:
            values.append(value)
    values.sort(reverse=True)
    return values or copy.deepcopy(DEFAULT_GYM["availablePlates"])


def normalize_gym(gym):
    source = gym if isinstance(gym, dict) else {}
    gym_id = str(source.get("id") or f"gym_{int(time.time() * 1000)}").strip()
    name = str(source.get("name") or DEFAULT_GYM["name"]).strip() or DEFAULT_GYM["name"]
    machine_map = source.get("machineProgressionMap")
    if not isinstance(machine_map, dict):
        machine_map = {}

    return {
        "id": gym_id,
        "name": name,
        "barbellWeight": as_float(source.get("barbellWeight"), DEFAULT_GYM["barbellWeight"]),
        "availablePlates": clean_plates(source.get("availablePlates", DEFAULT_GYM["availablePlates"])),
        "dumbbellInterval": as_float(source.get("dumbbellInterval"), DEFAULT_GYM["dumbbellInterval"]) or DEFAULT_GYM["dumbbellInterval"],
        "machineProgressionMap": machine_map,
    }


def gym_signature(gym):
    normalized = normalize_gym(gym)
    return (
        normalized["name"].strip().lower(),
        round(normalized["barbellWeight"], 3),
        tuple(normalized["availablePlates"]),
        round(normalized["dumbbellInterval"], 3),
    )


def merge_machine_progression_maps(*maps):
    merged = {}
    for machine_map in maps:
        if not isinstance(machine_map, dict):
            continue
        for exercise, values in machine_map.items():
            name = str(exercise or "").strip()
            if not name:
                continue
            current = list(merged.get(name, []))
            incoming = values if isinstance(values, list) else [values]
            for value in incoming:
                if value not in current:
                    current.append(value)
            merged[name] = current
    return merged


def normalize_gym_state(active_gym_id, gyms):
    active_id = str(active_gym_id or "").strip()
    normalized = []
    seen = {}

    for gym in gyms or []:
        clean_gym = normalize_gym(gym)
        key = gym_signature(clean_gym)
        if key in seen:
            existing = normalized[seen[key]]
            merged_map = merge_machine_progression_maps(
                existing.get("machineProgressionMap"),
                clean_gym.get("machineProgressionMap"),
            )
            if clean_gym.get("id") == active_id:
                clean_gym["machineProgressionMap"] = merged_map
                normalized[seen[key]] = clean_gym
            else:
                existing["machineProgressionMap"] = merged_map
            continue
        seen[key] = len(normalized)
        normalized.append(clean_gym)

    if not normalized:
        normalized = [copy.deepcopy(DEFAULT_GYM)]

    if not any(gym.get("id") == active_id for gym in normalized):
        active_id = normalized[0]["id"]
    return active_id, normalized


def as_float(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def as_int(value, default=0):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def today_iso():
    try:
        tz = ZoneInfo(APP_TIMEZONE)
    except ZoneInfoNotFoundError:
        tz = ZoneInfo("UTC")
    return datetime.now(tz).date().isoformat()


def normalize_workout_date(value):
    raw = str(value or "").strip()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        return today_iso()
    try:
        return datetime.strptime(raw, "%Y-%m-%d").date().isoformat()
    except ValueError:
        return today_iso()


def day_number(day_id):
    match = re.search(r"\d+", day_id or "")
    return int(match.group(0)) if match else 1
