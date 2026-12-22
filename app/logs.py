from __future__ import annotations

import copy

from workout_log_edits import EditConflict, edit_saved_log, edited_row, row_version

from .common import *
from .sheets_store import sheets_store


def session_started_timestamp(log):
    parsed = parse_iso_dt((log or {}).get("sessionStartedAt") or (log or {}).get("startedAt"))
    return parsed.timestamp() if parsed else None


def session_order_key(log, fallback_index=0):
    started = session_started_timestamp(log)
    return (
        str((log or {}).get("date") or ""),
        1 if started is not None else 0,
        started if started is not None else 0.0,
        as_int((log or {}).get("week"), 1),
        day_number((log or {}).get("day")),
        fallback_index,
    )


def attach_submission_metadata(logs, submissions):
    by_id = {
        str(item.get("id") or "").strip(): item
        for item in submissions or []
        if isinstance(item, dict) and str(item.get("id") or "").strip()
    }
    for log in logs or []:
        submission = by_id.get(str(log.get("submissionId") or "").strip())
        started_at = (submission or {}).get("startedAt") or (submission or {}).get("createdAt")
        if parse_iso_dt(started_at):
            log["sessionStartedAt"] = canonical_session_started_at(started_at)
    return logs


def append_workout_logs_to_sheet(logs, username="", user_id=""):
    store = sheets_store()
    if not store.connected:
        return False
    try:
        return store.append_logs(logs, username, user_id)
    except Exception as exc:
        print(f"[warn] failed to append workout logs to Google Sheets: {exc}")
        try:
            if workout_logs_already_saved({"logs": store.load_logs(username, user_id)}, logs):
                print("[warn] workout logs append response failed, but rows are already present in Google Sheets")
                return True
        except Exception as verify_exc:
            print(f"[warn] failed to verify workout logs after append error: {verify_exc}")
    return False


def append_workout_replacements_to_sheet(replacements, username="", user_id=""):
    store = sheets_store()
    if not store.connected:
        return False
    try:
        return store.append_replacements(replacements, username, user_id)
    except Exception as exc:
        print(f"[warn] failed to append workout replacements to Google Sheets: {exc}")
        return False


def append_workout_submission_to_sheet(submission, username="", user_id=""):
    store = sheets_store()
    if not store.connected:
        return False
    try:
        return store.append_submission(submission, username, user_id)
    except Exception as exc:
        print(f"[warn] failed to append workout submission marker to Google Sheets: {exc}")
        return False


def append_cardio_log_to_sheet(cardio_log, username="", user_id=""):
    store = sheets_store()
    if not store.connected:
        return False
    try:
        return store.append_cardio_log(cardio_log, username, user_id)
    except Exception as exc:
        print(f"[warn] failed to append cardio log to Google Sheets: {exc}")
        try:
            if cardio_log_already_saved({"cardioLogs": store.load_cardio_logs(username, user_id)}, cardio_log):
                print("[warn] cardio append response failed, but row is already present in Google Sheets")
                return True
        except Exception as verify_exc:
            print(f"[warn] failed to verify cardio log after append error: {verify_exc}")
    return False


def replacement_key(item):
    return "|".join([
        str(item.get("username") or item.get("userId") or ""),
        str(item.get("submissionId") or ""),
        str(item.get("date") or ""),
        str(item.get("split") or ""),
        str(item.get("week") or ""),
        str(item.get("day") or ""),
        str(item.get("originalExercise") or ""),
        str(item.get("exercise") or ""),
    ])


def merge_replacements(*groups):
    merged = {}
    for group in groups:
        for item in group or []:
            normalized = normalize_replacement_item(item)
            if normalized:
                merged[replacement_key(normalized)] = normalized
    return list(merged.values())


def state_has_submission(state, submission_id):
    if not submission_id:
        return False
    for item in state.get("submissions", []):
        if isinstance(item, dict) and str(item.get("id") or "").strip() == submission_id:
            return True
        if str(item or "").strip() == submission_id:
            return True
    for log in state.get("logs", []):
        if str(log.get("submissionId") or "").strip() == submission_id:
            return True
    return False


def log_duplicate_key(log):
    return (
        str(log.get("date") or ""),
        as_int(log.get("split")),
        as_int(log.get("week"), 1),
        str(log.get("day") or ""),
        str(log.get("exercise") or ""),
        as_int(log.get("setNo")),
        round(as_float(log.get("weight")), 3),
        as_int(log.get("reps")),
        round(as_float(log.get("rpe")), 3),
        str(log.get("status") or ""),
        round(as_float(log.get("targetWeight")), 3),
        as_int(log.get("targetReps")),
    )


def workout_logs_already_saved(state, logs):
    if not logs:
        return False

    new_counts = {}
    for log in logs:
        key = log_duplicate_key(log)
        new_counts[key] = new_counts.get(key, 0) + 1

    sessions = []
    last_session = None
    seen_sets = set()
    for log in state.get("logs", []):
        session = (str(log.get("submissionId") or ""), str(log.get("date") or ""),
                   as_int(log.get("split")), as_int(log.get("week"), 1), str(log.get("day") or ""))
        set_key = (log.get("exercise"), as_int(log.get("setNo"), 1))
        # A-M reload loses submission IDs; a repeated exercise/set starts a new session.
        if session != last_session or set_key in seen_sets:
            sessions.append({})
            seen_sets = set()
        key = log_duplicate_key(log)
        sessions[-1][key] = sessions[-1].get(key, 0) + 1
        seen_sets.add(set_key)
        last_session = session

    return any(existing_counts == new_counts for existing_counts in sessions)


def normalize_cardio_log(raw, username="", user_id=""):
    source = raw if isinstance(raw, dict) else {}
    return {
        "date": normalize_workout_date(source.get("date")),
        "username": normalize_username(source.get("username") or username),
        "userId": str(source.get("userId") or user_id or "").strip(),
        "activity": str(source.get("activity") or "유산소").strip() or "유산소",
        "durationSeconds": max(0, as_int(source.get("durationSeconds"), 0)),
        "memo": str(source.get("memo") or "").strip(),
        "submissionId": str(source.get("submissionId") or "").strip(),
        "createdAt": str(source.get("createdAt") or now_iso()),
    }


def cardio_duplicate_key(cardio_log):
    return (
        str(cardio_log.get("date") or ""),
        normalize_username(cardio_log.get("username")),
        str(cardio_log.get("activity") or ""),
        as_int(cardio_log.get("durationSeconds"), 0),
        str(cardio_log.get("memo") or ""),
    )


def format_duration_seconds(seconds):
    total_seconds = max(0, as_int(seconds, 0))
    hours = total_seconds // 3600
    minutes = (total_seconds % 3600) // 60
    rest_seconds = total_seconds % 60
    if hours:
        return f"{hours}시간 {minutes}분 {rest_seconds}초"
    if minutes:
        return f"{minutes}분 {rest_seconds}초"
    return f"{rest_seconds}초"


def cardio_log_already_saved(state, cardio_log):
    submission_id = str(cardio_log.get("submissionId") or "").strip()
    username = normalize_username(cardio_log.get("username"))
    date = str(cardio_log.get("date") or "")
    duplicate_key = cardio_duplicate_key(cardio_log)
    for existing in state.get("cardioLogs", []):
        existing_submission_id = str(existing.get("submissionId") or "").strip()
        if submission_id and existing_submission_id == submission_id:
            if normalize_username(existing.get("username")) == username and str(existing.get("date") or "") == date:
                return True
            continue
        if not submission_id and cardio_duplicate_key(existing) == duplicate_key:
            return True
    return False


def item_matches_user(item, user_id="", username=""):
    username = normalize_username(username)
    user_id = str(user_id or "").strip()
    if not user_id and not username:
        return True
    item_username = normalize_username(item.get("username"))
    item_user_id = str(item.get("userId") or "").strip()
    if username and item_username:
        return item_username == username
    if user_id and item_user_id:
        return item_user_id == user_id
    return False


def state_for_user(state, user_id="", username=""):
    if not user_id and not username:
        return state
    scoped = copy.deepcopy(state)
    scoped["logs"] = [log for log in state.get("logs", []) if item_matches_user(log, user_id, username)]
    scoped["replacements"] = [item for item in state.get("replacements", []) if item_matches_user(item, user_id, username)]
    scoped["cardioLogs"] = [item for item in state.get("cardioLogs", []) if item_matches_user(item, user_id, username)]
    return scoped


def sheet_has_submission(submission_id, username="", user_id=""):
    if not submission_id:
        return False
    store = sheets_store()
    if not store.connected:
        return False
    try:
        if submission_id in store.load_submission_ids(username, user_id):
            return True
    except Exception as exc:
        print(f"[warn] failed to load workout submission markers: {exc}")
    return False


def make_submission_record(submission_id, date, split, week, day_id, log_count, started_at=""):
    session_started_at = canonical_session_started_at(started_at)
    return {
        "id": str(submission_id or "").strip(),
        "date": date,
        "split": split,
        "week": week,
        "day": day_id,
        "logCount": log_count,
        "createdAt": session_started_at,
        "startedAt": session_started_at,
    }


def remember_submission(state, submission):
    submission_id = str(submission.get("id") or "").strip()
    if not submission_id or state_has_submission(state, submission_id):
        return
    state.setdefault("submissions", []).append(submission)
    state["submissions"] = state["submissions"][-250:]


def log_checked(log):
    if "completed" in log:
        return sheet_bool(log.get("completed"))
    if "checked" in log:
        return sheet_bool(log.get("checked"))
    return str(log.get("status", "")).upper() == "SUCCESS"


def log_performed(log):
    """Completion is independent of progression; legacy rows encode it with RPE."""
    if "completed" in log or "checked" in log:
        return log_checked(log)
    return as_float(log.get("rpe")) > 0


def duplicate_exercise_sets(raw_logs):
    seen = set()
    for log in raw_logs or []:
        key = (str(log.get("exercise") or "").strip(), as_int(log.get("setNo"), 1))
        if key in seen:
            return True
        seen.add(key)
    return False


def normalize_replacement_item(raw):
    source = raw if isinstance(raw, dict) else {}
    original = str(source.get("originalExercise") or "").strip()
    exercise = str(source.get("exercise") or "").strip()
    if not original or not exercise or original == exercise:
        return None
    best_weight = as_float(source.get("bestWeight"))
    best_reps = as_int(source.get("bestReps"))
    estimated = as_float(source.get("estimatedOneRm"))
    if not estimated and best_weight > 0 and best_reps > 0:
        estimated = best_weight * (1 + best_reps / 30)
    return {
        "date": str(source.get("date") or today_iso()),
        "split": as_int(source.get("split")),
        "week": as_int(source.get("week"), 1),
        "day": str(source.get("day") or ""),
        "originalExercise": original,
        "exercise": exercise,
        "setCount": as_int(source.get("setCount")),
        "bestWeight": best_weight,
        "bestReps": best_reps,
        "estimatedOneRm": round(estimated, 2) if estimated else 0.0,
        "volume": as_float(source.get("volume")),
        "summary": str(source.get("summary") or "").strip(),
        "submissionId": str(source.get("submissionId") or "").strip(),
        "createdAt": str(source.get("createdAt") or now_iso()),
        "username": normalize_username(source.get("username")),
        "userId": str(source.get("userId") or "").strip(),
    }


def normalize_replacements(raw_replacements, split, week, day_id, date, submission_id, username="", user_id=""):
    normalized = []
    username = normalize_username(username)
    for raw in raw_replacements or []:
        item = normalize_replacement_item({
            **(raw if isinstance(raw, dict) else {}),
            "date": date,
            "split": split,
            "week": week,
            "day": day_id,
            "submissionId": submission_id,
            "username": username,
            "userId": user_id,
        })
        if item:
            normalized.append(item)
    return normalized
