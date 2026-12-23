from __future__ import annotations

import copy
import json
import re
import secrets
import threading

from .common import *
from .config import *
from .errors import RoutineProgressConflictError, RoutineProgressSaveError
from .logs import log_performed, session_order_key
from .sheets_store import sheets_store

_ROUTINES_CACHE = None
_TWO_DAY_VERSIONS_CACHE = None
_EXERCISE_DEFINITIONS_CACHE = None
_ROUTINE_PROGRESS_LOCK = threading.RLock()


def load_routines():
    global _ROUTINES_CACHE
    if _ROUTINES_CACHE is not None:
        return copy.deepcopy(_ROUTINES_CACHE)

    routines = load_json(ROUTINES_FILE, {})
    if not isinstance(routines, dict):
        routines = {}
    _ROUTINES_CACHE = routines
    return copy.deepcopy(_ROUTINES_CACHE)


def load_two_day_versions():
    global _TWO_DAY_VERSIONS_CACHE
    if _TWO_DAY_VERSIONS_CACHE is not None:
        return copy.deepcopy(_TWO_DAY_VERSIONS_CACHE)

    versions = load_json(TWO_DAY_VERSIONS_FILE, {})
    if not isinstance(versions, dict):
        versions = {}
    _TWO_DAY_VERSIONS_CACHE = versions
    return copy.deepcopy(_TWO_DAY_VERSIONS_CACHE)


def load_exercise_definitions():
    global _EXERCISE_DEFINITIONS_CACHE
    if _EXERCISE_DEFINITIONS_CACHE is not None:
        return _EXERCISE_DEFINITIONS_CACHE

    definitions = load_json(EXERCISE_DEFINITIONS_FILE, {})
    equipment_profiles = {}
    for name, profile in (definitions.get("equipment_profiles") or {}).items():
        clean_name = str(name).strip()
        if not clean_name or not isinstance(profile, dict):
            continue
        equipment_type = str(profile.get("equipmentType") or "").strip()
        load_type = str(profile.get("loadType") or "").strip()
        if equipment_type and load_type:
            equipment_profiles[clean_name] = {
                "equipmentType": equipment_type,
                "loadType": load_type,
            }

    _EXERCISE_DEFINITIONS_CACHE = {
        "large": set(definitions.get("large_muscles") or []),
        "small": set(definitions.get("small_muscles") or []),
        "equipmentProfiles": equipment_profiles,
        "muscleGroups": {
            str(name).strip(): str(muscle).strip()
            for name, muscle in (definitions.get("muscle_groups") or {}).items()
            if str(name).strip() and str(muscle).strip()
        },
        "aliases": {
            str(alias).strip(): str(canonical).strip()
            for alias, canonical in (definitions.get("aliases") or {}).items()
            if str(alias).strip() and str(canonical).strip()
        },
    }
    return _EXERCISE_DEFINITIONS_CACHE


def routine_progress_key(username="", user_id=""):
    username = normalize_username(username)
    return username or str(user_id or "").strip() or "_default"


def normalize_split_key(split):
    split_key = str(as_int(split, 0))
    return split_key if split_key in ROUTINE_SPLITS else "5"


def default_routine_progress_entry(split):
    split = normalize_split_key(split)
    entry = copy.deepcopy(DEFAULT_ROUTINE_PROGRESS_ENTRY)
    if split == "2":
        versions = load_two_day_versions()
        names = [name for name in ["ver.1", "ver.2"] if name in versions] or list(versions.keys())
        entry["version"] = names[0] if names else "ver.1"
    return entry


def normalize_version_cycles(value):
    if isinstance(value, str):
        try:
            value = json.loads(value) if value.strip() else []
        except (TypeError, ValueError, json.JSONDecodeError):
            value = []
    cycles = []
    seen = set()
    for raw in value if isinstance(value, list) else []:
        if not isinstance(raw, dict):
            continue
        cycle_id = str(raw.get("id") or "").strip()
        version = str(raw.get("version") or "").strip()
        if not cycle_id or not version or cycle_id in seen:
            continue
        seen.add(cycle_id)
        cycles.append({
            "id": cycle_id,
            "version": version,
            "startLogCount": max(0, as_int(raw.get("startLogCount"), 0)),
            "startedAt": str(raw.get("startedAt") or "").strip(),
        })
    return sorted(cycles, key=lambda item: item["startLogCount"])


def legacy_cycle_id(version, start_log_count):
    version_key = re.sub(r"[^a-zA-Z0-9]+", "-", str(version or "version")).strip("-").lower()
    return f"cycle-{version_key or 'version'}-{max(0, as_int(start_log_count))}"


def normalize_routine_progress_entry(entry, split):
    split = normalize_split_key(split)
    normalized = default_routine_progress_entry(split)
    if isinstance(entry, dict):
        normalized.update(entry)

    if split == "2":
        versions = load_two_day_versions()
        names = [name for name in ["ver.1", "ver.2"] if name in versions] or list(versions.keys())
        if normalized.get("version") not in names:
            normalized["version"] = names[0] if names else "ver.1"
        if normalized.get("version") == "ver.1" and "ver.2" in names:
            normalized["nextVersion"] = "ver.2"
        elif normalized.get("version") == "ver.2" and "ver.1" in names:
            normalized["nextVersion"] = "ver.1"
        else:
            normalized["nextVersion"] = names[0] if names else normalized["version"]
    else:
        normalized["version"] = str(normalized.get("version") or "").strip()
        normalized["nextVersion"] = ""

    normalized["blockLength"] = max(1, as_int(normalized.get("blockLength"), DEFAULT_ROUTINE_PROGRESS_ENTRY["blockLength"]))
    normalized["baselineLogCount"] = max(0, as_int(normalized.get("baselineLogCount"), 0))
    normalized["startedAt"] = str(normalized.get("startedAt") or "").strip()
    if split == "2":
        cycles = normalize_version_cycles(normalized.get("versionCycles"))
        if not cycles:
            baseline = normalized["baselineLogCount"]
            if baseline > 0 and normalized.get("nextVersion") != normalized.get("version"):
                previous_version = normalized.get("nextVersion")
                cycles.append({"id": legacy_cycle_id(previous_version, 0), "version": previous_version,
                               "startLogCount": 0, "startedAt": ""})
            cycles.append({"id": legacy_cycle_id(normalized.get("version"), baseline),
                           "version": normalized.get("version"), "startLogCount": baseline,
                           "startedAt": normalized["startedAt"]})
        active_cycle_id = str(normalized.get("activeCycleId") or "").strip()
        active = next((cycle for cycle in cycles if cycle["id"] == active_cycle_id), None)
        if active is None or active.get("version") != normalized.get("version"):
            active = next((cycle for cycle in reversed(cycles)
                           if cycle.get("version") == normalized.get("version")), None)
        if active is None:
            active = {"id": legacy_cycle_id(normalized.get("version"), normalized["baselineLogCount"]),
                      "version": normalized.get("version"), "startLogCount": normalized["baselineLogCount"],
                      "startedAt": normalized["startedAt"]}
            cycles.append(active)
        normalized["activeCycleId"] = active["id"]
        normalized["versionCycles"] = sorted(cycles, key=lambda item: item["startLogCount"])
    else:
        normalized["activeCycleId"] = ""
        normalized["versionCycles"] = []
    return normalized


def select_two_day_cycle(entry, version, split_log_total, create=False):
    entry = normalize_routine_progress_entry(entry, 2)
    version = str(version or entry.get("version") or "ver.1")
    cycles = list(entry.get("versionCycles") or [])
    cycle = None if create else next((item for item in reversed(cycles)
                                      if item.get("version") == version), None)
    if cycle is None:
        start = max(0, as_int(split_log_total))
        cycle = {"id": f"{legacy_cycle_id(version, start)}-{secrets.token_hex(4)}",
                 "version": version, "startLogCount": start, "startedAt": today_iso()}
        cycles.append(cycle)
    entry["version"] = version
    entry["activeCycleId"] = cycle["id"]
    entry["versionCycles"] = cycles
    return normalize_routine_progress_entry(entry, 2)


def normalize_routine_progress(progress):
    normalized = {}
    if not isinstance(progress, dict):
        progress = {}
    for split in ROUTINE_SPLITS:
        normalized[split] = normalize_routine_progress_entry(progress.get(split), split)
    return normalized


def load_routine_progress(username="", user_id=""):
    username = normalize_username(username)
    all_settings = load_json(ROUTINE_PROGRESS_FILE, {})
    if not isinstance(all_settings, dict):
        all_settings = {}
    key = routine_progress_key(username, user_id)
    progress = all_settings.get(key, {})
    store = sheets_store()
    if store.connected and username:
        try:
            sheet_progress = store.load_routine_progress(username, user_id)
            if sheet_progress:
                progress = {**progress, **sheet_progress} if isinstance(progress, dict) else sheet_progress
        except Exception as exc:
            print(f"[warn] failed to load routine progress from Google Sheets: {exc}")
    return normalize_routine_progress(progress)


def save_routine_progress(progress, username="", user_id="", splits=None):
    with _ROUTINE_PROGRESS_LOCK:
        username = normalize_username(username)
        all_settings = load_json(ROUTINE_PROGRESS_FILE, {})
        if not isinstance(all_settings, dict):
            all_settings = {}
        key = routine_progress_key(username, user_id)
        incoming_progress = normalize_routine_progress(progress)
        local_progress = all_settings.get(key, {})
        if not isinstance(local_progress, dict):
            local_progress = {}
        store = sheets_store()
        if username and not store.connected:
            raise RoutineProgressSaveError("Google Sheets 연결이 끊겨 진행 위치를 저장하지 못했습니다.")
        if username:
            try:
                sheet_progress = store.load_routine_progress(username, user_id)
                merged_progress = copy.deepcopy(local_progress)
                if isinstance(sheet_progress, dict):
                    merged_progress.update(sheet_progress)
                latest_progress = normalize_routine_progress(merged_progress)
                selected_splits = [normalize_split_key(split) for split in
                                   (ROUTINE_SPLITS if splits is None else splits)]
                for split in selected_splits:
                    latest_progress[split] = incoming_progress[split]
                    if not isinstance(sheet_progress, dict) or split not in sheet_progress:
                        # A local-only migration revision is not authoritative. If a row
                        # appears before the store re-reads, its non-empty revision still
                        # conflicts with this cleared expectation.
                        latest_progress[split]["updatedAt"] = ""
                all_settings[key] = latest_progress
                store.save_routine_progress(all_settings[key], username, user_id, splits=selected_splits)
            except RoutineProgressConflictError:
                raise
            except Exception as exc:
                print(f"[warn] failed to save routine progress to Google Sheets: {exc}")
                raise RoutineProgressSaveError("진행 위치를 Google Sheets에 저장하지 못했습니다.") from exc
        else:
            all_settings[key] = incoming_progress
        try:
            save_json(ROUTINE_PROGRESS_FILE, all_settings)
        except Exception as exc:
            if not username:
                raise
            print(f"[warn] routine progress saved to Google Sheets but local mirror failed: {exc}")
        return all_settings[key]


def active_routine_progress(progress, split):
    progress = normalize_routine_progress(progress)
    return progress[normalize_split_key(split)]


def routines_for_progress(progress=None):
    routines = load_routines()
    versions = load_two_day_versions()
    if versions:
        selected_progress = active_routine_progress(progress, 2)
        active = selected_progress.get("version")
        selected = versions.get(active) or next(iter(versions.values()))
        routines["2"] = copy.deepcopy(selected)
    return routines


def split_log_count(state, split):
    split = as_int(split, 0)
    return sum(1 for log in state.get("logs", []) if as_int(log.get("split")) == split)


def routine_log_order(item):
    index, log = item
    return session_order_key(log, index)


def split_logs_since_baseline(state, split, baseline):
    split = as_int(split, 0)
    split_logs = [
        (index, log)
        for index, log in enumerate(state.get("logs", []))
        if as_int(log.get("split")) == split
    ]
    baseline = min(max(0, as_int(baseline, 0)), len(split_logs))
    # BaselineLogCount is captured from the physical append order. Slice on
    # that same order before sorting, otherwise a new Week 1 can sort ahead of
    # the previous version's Week 12 and be discarded as an old log.
    current_logs = sorted(split_logs[baseline:], key=routine_log_order)
    return [log for _, log in current_logs], baseline


def annotate_two_day_log_cycles(logs, entry):
    entry = normalize_routine_progress_entry(entry, 2)
    cycles = entry.get("versionCycles") or []
    split_logs = [log for log in logs if as_int(log.get("split")) == 2]
    for index, log in enumerate(split_logs):
        cycle_id = str(log.get("cycleId") or "").strip()
        cycle = next((item for item in cycles if item.get("id") == cycle_id), None) if cycle_id else None
        if cycle is None:
            cycle = next((item for item in reversed(cycles)
                          if as_int(item.get("startLogCount"), 0) <= index), None)
            if cycle:
                cycle_id = cycle.get("id")
        if cycle:
            if not str(log.get("cycleId") or "").strip():
                log["cycleId"] = cycle.get("id", "")
            if not str(log.get("routineVersion") or "").strip():
                log["routineVersion"] = cycle.get("version", "")
    return logs


def progression_logs_for_entry(state, split, entry):
    """Return progression history without reusing the W/D reset baseline."""
    split = as_int(split, 0)
    split_logs = [log for log in state.get("logs", []) if as_int(log.get("split")) == split]
    if split != 2:
        return split_logs
    entry = normalize_routine_progress_entry(entry, 2)
    annotate_two_day_log_cycles(split_logs, entry)
    active_cycle_id = entry.get("activeCycleId")
    selected = [log for log in split_logs if str(log.get("cycleId") or "") == active_cycle_id]
    return selected


def workout_sessions_from_logs(logs):
    session_groups = []
    last_key = None
    seen_sets = set()
    for log in logs:
        key = str(log.get("submissionId") or "").strip()
        if not key:
            key = "|".join([
                str(log.get("date") or ""),
                str(log.get("split") or ""),
                str(log.get("week") or ""),
                str(log.get("day") or ""),
            ])
        set_key = (log.get("exercise"), as_int(log.get("setNo"), 1))
        if key != last_key or set_key in seen_sets:
            session_groups.append([])
            seen_sets = set()
        session_groups[-1].append(log)
        seen_sets.add(set_key)
        last_key = key
    return [group[0] for group in session_groups
            if any(log_performed(log) for log in group)]


def routine_position_for_split(state, split, entry, routine_day_count):
    routine_day_count = max(1, as_int(routine_day_count, 1))
    split = as_int(split, 0)
    if split == 2:
        entry = normalize_routine_progress_entry(entry, 2)
        annotate_two_day_log_cycles(state.get("logs", []), entry)
        active_cycle_id = str(entry.get("activeCycleId") or "")
        active_cycle = next((cycle for cycle in entry.get("versionCycles", [])
                             if str(cycle.get("id") or "") == active_cycle_id), None)
        cycle_baseline = as_int((active_cycle or {}).get("startLogCount"),
                                entry.get("baselineLogCount"))
        tracked_logs, baseline = split_logs_since_baseline(state, split, cycle_baseline)
        tracked_logs = [log for log in tracked_logs
                        if str(log.get("cycleId") or "") == active_cycle_id]
    else:
        tracked_logs, baseline = split_logs_since_baseline(state, split, entry.get("baselineLogCount"))
    sessions = workout_sessions_from_logs(tracked_logs)
    next_session = len(sessions) + 1
    active_week = ((next_session - 1) // routine_day_count) + 1
    program_day = ((next_session - 1) % routine_day_count) + 1
    next_recommended = "Day 1"
    last_completed = None
    if sessions:
        last_day = day_number(sessions[-1].get("day"))
        last_completed = f"Day {last_day}"
        next_num = last_day + 1 if last_day < routine_day_count else 1
        next_recommended = f"Day {next_num}"
    return {
        "baseline": baseline,
        "week": active_week,
        "programDay": program_day,
        "completedSessions": len(sessions),
        "lastCompletedDay": last_completed,
        "nextRecommendedDay": next_recommended,
    }


def routine_progress_payload(state, username="", user_id="", progress=None, routines=None):
    progress = normalize_routine_progress(progress or load_routine_progress(username, user_id))
    routines = routines or routines_for_progress(progress)
    payload = {}
    for split in ROUTINE_SPLITS:
        entry = normalize_routine_progress_entry(progress.get(split), split)
        routine_day_count = len(routines.get(split, [])) or as_int(split, 1)
        position = routine_position_for_split(state, split, entry, routine_day_count)

        block_length = max(1, as_int(entry.get("blockLength"), 12))
        payload[split] = {
            "split": as_int(split),
            "version": entry.get("version", ""),
            "nextVersion": entry.get("nextVersion", ""),
            "blockLength": block_length,
            "baselineLogCount": position["baseline"],
            "startedAt": entry.get("startedAt", ""),
            "updatedAt": entry.get("updatedAt", ""),
            "activeCycleId": entry.get("activeCycleId", ""),
            "versionCycles": entry.get("versionCycles", []),
            "week": position["week"],
            "programDay": position["programDay"],
            "completedSessions": position["completedSessions"],
            "phase": "rest" if position["week"] > block_length else "training",
            "lastCompletedDay": position["lastCompletedDay"],
            "nextRecommendedDay": position["nextRecommendedDay"],
            "routineDayCount": routine_day_count,
        }
    return payload


def two_day_program_payload(state, username="", user_id="", progress=None, routines=None):
    return routine_progress_payload(state, username, user_id, progress, routines)["2"]
