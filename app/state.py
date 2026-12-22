from __future__ import annotations

import copy
import time

from progression_choices import attach_choices, load_choices

from .common import *
from .config import *
from .errors import SettingsSaveError
from .logs import *
from .sheets_store import sheets_connected, sheets_store

_STATE_CACHE = {}


def state_cache_key(username=""):
    return safe_username_suffix(username) or "__shared__"


def cached_state(username="", allow_expired=False):
    if STATE_CACHE_SECONDS <= 0:
        return None
    cached = _STATE_CACHE.get(state_cache_key(username))
    if not cached:
        return None
    if not allow_expired and cached.get("expires_at", 0) <= time.time():
        return None
    return copy.deepcopy(cached.get("state"))


def set_state_cache(state, username=""):
    if STATE_CACHE_SECONDS <= 0:
        return
    _STATE_CACHE[state_cache_key(username)] = {
        "state": copy.deepcopy(state),
        "expires_at": time.time() + STATE_CACHE_SECONDS,
    }


def touch_state_cache(username=""):
    """Extend a live workout cache without reviving an already stale snapshot."""
    if STATE_CACHE_SECONDS <= 0:
        return False
    cached = _STATE_CACHE.get(state_cache_key(username))
    if not cached or cached.get("expires_at", 0) <= time.time():
        return False
    cached["expires_at"] = time.time() + STATE_CACHE_SECONDS
    return True


def invalidate_state_cache(username=None):
    if username is None:
        _STATE_CACHE.clear()
        return
    _STATE_CACHE.pop(state_cache_key(username), None)


def load_legacy_gyms():
    legacy = load_json(GYM_SETTINGS_FILE, {})
    gyms = legacy.get("gyms") if isinstance(legacy, dict) else None
    if isinstance(gyms, list) and gyms:
        return legacy.get("activeGymId") or gyms[0].get("id"), gyms
    return DEFAULT_GYM["id"], [copy.deepcopy(DEFAULT_GYM)]


def state_file_for_username(username=""):
    suffix = safe_username_suffix(username)
    return STATE_DIR / f"app_state_{suffix}.json" if suffix else STATE_FILE


def load_file_state(username=""):
    state_path = state_file_for_username(username)
    state = load_json(state_path, None)
    if not isinstance(state, dict):
        if normalize_username(username):
            active_gym_id, gyms = DEFAULT_GYM["id"], [copy.deepcopy(DEFAULT_GYM)]
        else:
            active_gym_id, gyms = load_legacy_gyms()
        state = {
            "oneRms": copy.deepcopy(DEFAULT_ONE_RMS),
            "logs": [],
            "activeGymId": active_gym_id,
            "gyms": gyms,
        }

    state.setdefault("oneRms", copy.deepcopy(DEFAULT_ONE_RMS))
    state.setdefault("logs", [])
    state.setdefault("cardioLogs", [])
    state.setdefault("replacements", [])
    state.setdefault("submissions", [])
    state.setdefault("gyms", [copy.deepcopy(DEFAULT_GYM)])
    state.setdefault("activeGymId", state["gyms"][0]["id"] if state["gyms"] else DEFAULT_GYM["id"])

    for key, value in DEFAULT_ONE_RMS.items():
        state["oneRms"].setdefault(key, value)

    if not state["gyms"]:
        state["gyms"].append(copy.deepcopy(DEFAULT_GYM))
        state["activeGymId"] = DEFAULT_GYM["id"]

    state["activeGymId"], state["gyms"] = normalize_gym_state(state.get("activeGymId"), state.get("gyms"))
    return state


def load_state(force_refresh=False, username="", user_id=""):
    username = normalize_username(username)
    stale_state = None
    if not force_refresh:
        state = cached_state(username)
        if state is not None:
            return state
        stale_state = cached_state(username, allow_expired=True)

    state = load_file_state(username)
    store = sheets_store()
    loaded_sheet_state = False
    logs_load_failed = False
    if store.connected:
        try:
            state["oneRms"].update(store.load_one_rms(username, user_id))
        except Exception as exc:
            print(f"[warn] failed to load 1RM from Google Sheets, using local file state: {exc}")
        try:
            state["logs"] = store.load_logs(username, user_id)
            loaded_sheet_state = True
        except Exception as exc:
            logs_load_failed = True
            # Never calculate targets from logs whose persisted choices could not be read.
            if not stale_state:
                raise
            print(f"[warn] failed to load workout logs from Google Sheets, using cached/local state: {exc}")
            if stale_state:
                state["logs"] = stale_state.get("logs", [])
        if loaded_sheet_state:
            # If choices are unavailable, fail the request instead of silently using old targets.
            attach_choices(state["logs"], load_choices(store, username), username)
        try:
            state["cardioLogs"] = store.load_cardio_logs(username, user_id)
        except Exception as exc:
            print(f"[warn] failed to load cardio logs from Google Sheets, using cached/local state: {exc}")
            if stale_state and stale_state.get("cardioLogs"):
                state["cardioLogs"] = stale_state.get("cardioLogs", [])
        try:
            state["replacements"] = merge_replacements(state.get("replacements", []), store.load_replacements(username, user_id))
        except Exception as exc:
            print(f"[warn] failed to load replacement history from Google Sheets, using local file state: {exc}")
        try:
            state["submissions"] = store.load_submissions(username, user_id)
            attach_submission_metadata(state["logs"], state["submissions"])
        except Exception as exc:
            print(f"[warn] failed to load workout submission markers from Google Sheets, using local file state: {exc}")
        try:
            active_gym_id, gyms = store.load_gyms(username, user_id)
            if gyms:
                state["activeGymId"], state["gyms"] = active_gym_id, gyms
            else:
                state["activeGymId"], state["gyms"] = normalize_gym_state(DEFAULT_GYM["id"], [copy.deepcopy(DEFAULT_GYM)])
                store.save_gyms(state.get("activeGymId"), state.get("gyms", []), username, user_id)
        except Exception as exc:
            print(f"[warn] failed to load gym settings from Google Sheets, using local file state: {exc}")
    state = state_for_user(state, user_id, username)
    if loaded_sheet_state:
        save_json(state_file_for_username(username), state)
    if not (logs_load_failed and not state.get("logs")):
        set_state_cache(state, username)
    return state


def load_settings_state(username="", user_id="", require_sheet=False):
    username = normalize_username(username)
    state = load_file_state(username)
    store = sheets_store()
    if require_sheet and not store.connected:
        raise SettingsSaveError(
            "sheet_unavailable",
            "Google Sheets 연결이 끊겨 설정을 불러오지 못했습니다.",
        )
    if store.connected:
        try:
            state["oneRms"].update(store.load_one_rms(username, user_id))
        except Exception as exc:
            if require_sheet:
                raise SettingsSaveError(
                    "sheet_load_failed",
                    "현재 설정을 Google Sheets에서 확인하지 못했습니다.",
                ) from exc
            print(f"[warn] failed to load 1RM from Google Sheets, using local file state: {exc}")
    return state


def save_state(state, sync_one_rms=True, sync_gyms=True, username="", user_id="", require_sheet=False,
               cache_state=True) -> None:
    username = normalize_username(username)
    state["activeGymId"], state["gyms"] = normalize_gym_state(state.get("activeGymId"), state.get("gyms"))
    store = sheets_store()
    if require_sheet and (sync_one_rms or sync_gyms) and not store.connected:
        raise SettingsSaveError(
            "sheet_unavailable",
            "Google Sheets 연결이 끊겨 설정을 저장하지 못했습니다.",
        )
    if store.connected:
        if sync_one_rms:
            try:
                store.save_one_rms(state.get("oneRms", {}), username, user_id)
            except Exception as exc:
                if require_sheet:
                    raise SettingsSaveError(
                        "sheet_save_failed",
                        "SBD 기준중량과 분할 설정을 Google Sheets에 저장하지 못했습니다.",
                    ) from exc
                print(f"[warn] failed to save 1RM to Google Sheets: {exc}")
        if sync_gyms:
            try:
                store.save_gyms(state.get("activeGymId"), state.get("gyms", []), username, user_id)
            except Exception as exc:
                if require_sheet:
                    raise SettingsSaveError(
                        "sheet_save_failed",
                        "헬스장 설정을 Google Sheets에 저장하지 못했습니다.",
                    ) from exc
                print(f"[warn] failed to save gym settings to Google Sheets: {exc}")
    save_json(state_file_for_username(username), state)
    if cache_state:
        set_state_cache(state, username)
    else:
        invalidate_state_cache(username)


def load_gym_state(username="", user_id="", require_sheet=False):
    username = normalize_username(username)
    state = load_file_state(username)
    store = sheets_store()
    if require_sheet and not store.connected:
        raise SettingsSaveError(
            "sheet_unavailable",
            "Google Sheets 연결이 끊겨 헬스장 설정을 불러오지 못했습니다.",
        )
    if store.connected:
        try:
            active_gym_id, gyms = store.load_gyms(username, user_id)
            if gyms:
                state["activeGymId"], state["gyms"] = active_gym_id, gyms
            elif require_sheet:
                state["activeGymId"], state["gyms"] = normalize_gym_state(
                    DEFAULT_GYM["id"], [copy.deepcopy(DEFAULT_GYM)]
                )
        except Exception as exc:
            if require_sheet:
                raise SettingsSaveError(
                    "sheet_load_failed",
                    "현재 헬스장 설정을 Google Sheets에서 확인하지 못했습니다.",
                ) from exc
            print(f"[warn] failed to load gym settings from Google Sheets, using local file state: {exc}")
    state["activeGymId"], state["gyms"] = normalize_gym_state(state.get("activeGymId"), state.get("gyms"))
    return state


def save_gym_state(state, username="", user_id="", require_sheet=False) -> None:
    username = normalize_username(username)
    state["activeGymId"], state["gyms"] = normalize_gym_state(state.get("activeGymId"), state.get("gyms"))
    store = sheets_store()
    if require_sheet and not store.connected:
        raise SettingsSaveError(
            "sheet_unavailable",
            "Google Sheets 연결이 끊겨 헬스장 설정을 저장하지 못했습니다.",
        )
    if store.connected:
        try:
            store.save_gyms(state.get("activeGymId"), state.get("gyms", []), username, user_id)
        except Exception as exc:
            if require_sheet:
                raise SettingsSaveError(
                    "sheet_save_failed",
                    "헬스장 설정을 Google Sheets에 저장하지 못했습니다.",
                ) from exc
            print(f"[warn] failed to save gym settings to Google Sheets: {exc}")
    save_json(state_file_for_username(username), state)
    invalidate_state_cache(username)
