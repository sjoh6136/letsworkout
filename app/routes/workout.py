from __future__ import annotations

import copy
import re
import secrets
import time

from flask import Blueprint, jsonify, make_response, request, send_from_directory

from app.services import *
from app.auth import _AUTH_REGISTRATION_LOCK, _AUTH_SESSION_CACHE

bp = Blueprint("workout", __name__)


@bp.route("/api/cardio/finish", methods=['POST'])


def cardio_finish():
    started_at = time.perf_counter()
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_state(username=username, user_id=user_id)
    body = request.get_json(silent=True) or {}
    cardio_log = normalize_cardio_log({
        "date": body.get("date"),
        "username": username,
        "userId": user_id,
        "activity": body.get("activity") or "유산소",
        "durationSeconds": body.get("durationSeconds"),
        "memo": body.get("memo"),
        "submissionId": body.get("submissionId"),
    }, username, user_id)

    if cardio_log["durationSeconds"] <= 0:
        return jsonify({
            "error": "invalid_duration",
            "message": "유산소 시간이 1초 이상이어야 저장할 수 있습니다.",
            "retryable": False,
        }), 400

    if cardio_log_already_saved(state, cardio_log):
        return jsonify({
            "status": "SUCCESS",
            "feedback": "이미 저장된 유산소 기록입니다. 중복 저장 없이 처리했습니다.",
            "sheetsConnected": sheets_connected(),
            "totalVolume": 0,
            "completedSets": 1,
            "totalSets": 1,
            "progressReport": [f"유산소 {format_duration_seconds(cardio_log['durationSeconds'])}"],
            "weeklyMuscleSets": {"가슴": 0, "등": 0, "하체": 0, "어깨": 0, "팔": 0},
            "duplicate": True,
        })

    store = sheets_store()
    saved_to_sheet = False
    if REQUIRE_SHEETS_FOR_FINISH and not store.connected:
        return jsonify({
            "error": "sheet_unavailable",
            "message": "Google Sheets 연결이 끊겨 유산소 기록을 저장하지 못했습니다.",
            "retryable": True,
        }), 503

    if store.connected:
        saved_to_sheet = append_cardio_log_to_sheet(cardio_log, username, user_id)
        if not saved_to_sheet:
            return jsonify({
                "error": "sheet_save_failed",
                "message": "유산소 기록을 Google Sheets에 저장하지 못했습니다.",
                "retryable": True,
            }), 503

    state.setdefault("cardioLogs", []).append(cardio_log)
    save_state(state, sync_one_rms=False, sync_gyms=False, username=username, user_id=user_id)
    total_ms = int((time.perf_counter() - started_at) * 1000)
    print(
        f"[cardio] saved submission={cardio_log.get('submissionId') or '-'} "
        f"user={username or user_id or '-'} sheet={saved_to_sheet if store.connected else 'local'} total={total_ms}ms",
        flush=True,
    )
    return jsonify({
        "status": "SUCCESS",
        "feedback": "유산소 기록을 저장했습니다.",
        "sheetsConnected": saved_to_sheet if store.connected else sheets_connected(),
        "totalVolume": 0,
        "completedSets": 1,
        "totalSets": 1,
        "progressReport": [f"유산소 {format_duration_seconds(cardio_log['durationSeconds'])}"],
        "weeklyMuscleSets": {"가슴": 0, "등": 0, "하체": 0, "어깨": 0, "팔": 0},
        "submissionId": cardio_log.get("submissionId", ""),
    })


def finish_with_progression_choices(body, state, logs, replacements, definitions,
                                    routines, username, user_id, started_at, baseline_log_count=0,
                                    progress_entry=None):
    """New clients persist explicit choices atomically; legacy clients remain readable."""
    submission_id = str(body.get("submissionId") or "").strip()
    if not submission_id or not logs:
        return jsonify({"error": "회차 ID와 운동 기록이 필요합니다.", "retryable": False}), 400
    try:
        choices = validate_choices(body["progressionChoices"], logs, definitions)
        split = as_int(logs[0].get("split"), 0)
        routine_version = ""
        cycle_id = ""
        if split == 2:
            entry = normalize_routine_progress_entry(progress_entry or {}, 2)
            requested_cycle = str(body.get("cycleId") or "").strip()
            cycle_id = requested_cycle or entry.get("activeCycleId", "")
            cycle = next((item for item in entry.get("versionCycles", [])
                          if item.get("id") == cycle_id), None)
            if cycle is None:
                raise ValueError("2분할 프로그램 주기를 확인할 수 없습니다. 홈에서 다시 시작해주세요.")
            routine_version = str(cycle.get("version") or entry.get("version") or "")
            requested_version = str(body.get("routineVersion") or "").strip()
            if requested_version and requested_version != routine_version:
                raise ValueError("운동을 시작한 프로그램 버전을 확인할 수 없습니다. 홈에서 다시 시작해주세요.")
        gym = active_gym(state)
        for name, choice in choices.items():
            lo, hi = parse_reps_range(definitions.get(name, {}).get("repsRange"))
            ceiling = extended_rep_ceiling(name, choice["weight"], lo, hi, gym)
            if not lo <= choice["reps"] <= ceiling:
                raise ValueError(f"{name}: 새 기준은 {lo}–{ceiling}회 범위로 입력해주세요.")
            choice["routineVersion"] = routine_version
            choice["cycleId"] = cycle_id
        for log in logs:
            choice = choices[log["exercise"]]
            log["progressionChoice"] = choice
            log["routineVersion"] = routine_version
            log["cycleId"] = cycle_id
            ok = (choice["mode"] != "off" and log["completed"]
                  and 0 < log["rpe"] <= choice["rpeTarget"]
                  and log["reps"] >= choice["reps"]
                  and weight_meets_target({**log, "targetWeight": choice["weight"]}))
            log["status"] = "SUCCESS" if ok else "FAIL"
        first = logs[0]
        submission = make_submission_record(submission_id, first["date"], first["split"],
                                            first["week"], first["day"], len(logs),
                                            first.get("sessionStartedAt"))
        store = sheets_store()
        if not store.connected:
            return jsonify({"error": "새 기준을 저장하려면 Google Sheets 연결이 필요합니다.", "retryable": True}), 503
        save_started = time.perf_counter()
        inserted = atomic_save(store, logs, choices, submission, username, replacements)
        save_ms = int((time.perf_counter() - save_started) * 1000)
        if not inserted:
            return jsonify({**duplicate_finish_response(logs), "submissionId": submission_id,
                            "progressionChoicesSaved": True})
        feedback = evaluate_and_update(state, logs, first["split"], first["week"],
                                       first["day"], routines, definitions, baseline_log_count)
        state["logs"].extend(logs)
        remember_submission(state, submission)
        if replacements:
            state["replacements"] = merge_replacements(state.get("replacements", []), replacements)
        save_state(state, sync_one_rms=False, sync_gyms=False, username=username, user_id=user_id)
        timing = {"atomicSheet": save_ms, "total": int((time.perf_counter() - started_at) * 1000)}
        print(f"[finish-choices] logs={len(logs)} exercises={len(choices)} timing={timing}", flush=True)
        return jsonify({**feedback, "submissionId": submission_id, "sheetsConnected": True,
                        "progressionChoicesSaved": True, "saveTimingMs": timing})
    except (ValueError, TypeError, KeyError) as exc:
        return jsonify({"error": str(exc), "retryable": False}), 400
    except Exception:
        invalidate_state_cache(username)
        return jsonify({"error": "기록과 새 기준 저장을 확인하지 못했습니다. 같은 요청으로 재시도합니다.",
                        "retryable": True}), 503


@bp.route("/api/workout/finish", methods=['POST'])


def workout_finish():
    started_at = time.perf_counter()
    username = current_request_username()
    user_id = current_request_user_id()
    state = load_state(username=username, user_id=user_id)
    load_ms = int((time.perf_counter() - started_at) * 1000)
    body = request.get_json(silent=True) or {}
    split = as_int(body.get("split"), as_int(state["oneRms"].get("activeSplit"), 5))
    week = as_int(body.get("week"), 1)
    day_id = body.get("day") or "Day 1"
    submission_id = str(body.get("submissionId") or "").strip()
    date = normalize_workout_date(body.get("date"))
    session_started_at = canonical_session_started_at(body.get("startedAt"))
    routine_started_at = time.perf_counter()
    active_progress = load_routine_progress(username, user_id)
    progress_entry = active_progress.get(str(split), {})
    routines_progress = active_progress
    if split == 2 and body.get("progressionChoices") is not None:
        requested_cycle_id = str(body.get("cycleId") or "").strip()
        requested_cycle = next((cycle for cycle in progress_entry.get("versionCycles", [])
                                if cycle.get("id") == requested_cycle_id), None)
        requested_version = str(body.get("routineVersion") or "").strip()
        if requested_cycle and (not requested_version or requested_cycle.get("version") == requested_version):
            routines_progress = copy.deepcopy(active_progress)
            routines_progress["2"] = {**progress_entry,
                                      "version": requested_cycle.get("version"),
                                      "activeCycleId": requested_cycle.get("id")}
    active_routines = routines_for_progress(routines_progress)
    baseline_log_count = as_int(progress_entry.get("baselineLogCount"))
    routine_load_ms = int((time.perf_counter() - routine_started_at) * 1000)
    exercise_defs = workout_exercise_lookup(active_routines, split, day_id, body.get("replacements", []))
    raw_logs = body.get("logs", [])
    if duplicate_exercise_sets(raw_logs):
        return jsonify({"error": "한 세션에 같은 운동을 두 번 넣을 수 없습니다. 중복 종목을 확인해주세요."}), 400
    if not any(log_performed(log) for log in raw_logs):
        return jsonify({"error": "완료한 세트가 없어 운동 기록을 저장하지 않았습니다.",
                        "retryable": False}), 400
    logs = normalize_logs(raw_logs, split, week, day_id, exercise_defs, submission_id, username, user_id)
    if any(log["completed"] and not 0 < log["rpe"] <= 10 for log in logs):
        return jsonify({"error": "완료한 세트의 RPE를 0 초과, 10 이하로 입력해주세요.",
                        "retryable": False}), 400
    for log in logs:
        log["date"] = date
        log["sessionStartedAt"] = session_started_at
    replacements = normalize_replacements(body.get("replacements", []), split, week, day_id, date, submission_id, username, user_id)
    for replacement in replacements:
        replacement["createdAt"] = session_started_at

    if body.get("progressionChoices") is not None and split != 0:
        return finish_with_progression_choices(body, state, logs, replacements, exercise_defs,
                                              active_routines, username, user_id, started_at, baseline_log_count,
                                              progress_entry)

    duplicate_check_started_at = time.perf_counter()
    is_duplicate = (
        bool(submission_id and state_has_submission(state, submission_id))
        or workout_logs_already_saved(state, logs)
    )
    duplicate_check_ms = int((time.perf_counter() - duplicate_check_started_at) * 1000)
    if is_duplicate:
        known_keys = {replacement_key(item) for item in state.get("replacements", [])}
        missing_replacements = [item for item in replacements if replacement_key(item) not in known_keys]
        if missing_replacements:
            append_workout_replacements_to_sheet(missing_replacements, username, user_id)
            state["replacements"] = merge_replacements(state.get("replacements", []), missing_replacements)
        if submission_id and not state_has_submission(state, submission_id):
            submission = make_submission_record(
                submission_id, date, split, week, day_id, len(logs), session_started_at
            )
            remember_submission(state, submission)
            append_workout_submission_to_sheet(submission, username, user_id)
        if missing_replacements or submission_id:
            save_state(state, sync_one_rms=False, sync_gyms=False, username=username, user_id=user_id)
        print(
            f"[finish] duplicate submission={submission_id or '-'} logs={len(logs)} "
            f"load={load_ms}ms duplicate_check={duplicate_check_ms}ms "
            f"total={int((time.perf_counter() - started_at) * 1000)}ms",
            flush=True,
        )
        return jsonify(duplicate_finish_response(logs))

    store = sheets_store()
    logs_saved_to_sheet = False
    replacements_saved_to_sheet = False
    logs_sheet_ms = 0
    replacements_sheet_ms = 0
    if REQUIRE_SHEETS_FOR_FINISH and not store.connected:
        return jsonify({
            "error": "sheet_unavailable",
            "message": "Google Sheets 연결이 끊겨 운동 기록을 저장하지 못했습니다.",
            "retryable": True,
        }), 503

    if store.connected:
        sheet_started_at = time.perf_counter()
        logs_saved_to_sheet = append_workout_logs_to_sheet(logs, username, user_id)
        logs_sheet_ms = int((time.perf_counter() - sheet_started_at) * 1000)
        if not logs_saved_to_sheet:
            print(
                f"[finish] sheet_save_failed submission={submission_id or '-'} logs={len(logs)} "
                f"load={load_ms}ms duplicate_check={duplicate_check_ms}ms "
                f"logs_sheet={logs_sheet_ms}ms total={int((time.perf_counter() - started_at) * 1000)}ms",
                flush=True,
            )
            return jsonify({
                "error": "sheet_save_failed",
                "message": "운동 기록을 Google Sheets에 저장하지 못했습니다.",
                "retryable": True,
            }), 503
        replacements_started_at = time.perf_counter()
        replacements_saved_to_sheet = append_workout_replacements_to_sheet(replacements, username, user_id)
        replacements_sheet_ms = int((time.perf_counter() - replacements_started_at) * 1000)

    feedback = free_workout_feedback(logs) if split == 0 else evaluate_and_update(state, logs, split, week, day_id, active_routines, exercise_defs, baseline_log_count)
    state["logs"].extend(logs)
    state["replacements"] = merge_replacements(state.get("replacements", []), replacements)
    submission_sheet_ms = 0
    if submission_id:
        submission = make_submission_record(
            submission_id, date, split, week, day_id, len(logs), session_started_at
        )
        remember_submission(state, submission)
        submission_started_at = time.perf_counter()
        append_workout_submission_to_sheet(submission, username, user_id)
        submission_sheet_ms = int((time.perf_counter() - submission_started_at) * 1000)
    save_state(state, sync_one_rms=False, sync_gyms=False, username=username, user_id=user_id)
    feedback["sheetsConnected"] = logs_saved_to_sheet if store.connected else sheets_connected()
    feedback["replacementHistorySaved"] = replacements_saved_to_sheet if replacements else True
    feedback["submissionId"] = submission_id
    feedback["saveTimingMs"] = {
        "load": load_ms,
        "routineLoad": routine_load_ms,
        "duplicateCheck": duplicate_check_ms,
        "logsSheet": logs_sheet_ms,
        "replacementsSheet": replacements_sheet_ms,
        "submissionSheet": submission_sheet_ms,
        "total": int((time.perf_counter() - started_at) * 1000),
    }
    print(
        f"[finish] saved submission={submission_id or '-'} logs={len(logs)} replacements={len(replacements)} "
        f"user={username or user_id or '-'} sheet={logs_saved_to_sheet if store.connected else 'local'} load={load_ms}ms "
        f"routine_load={routine_load_ms}ms duplicate_check={duplicate_check_ms}ms logs_sheet={logs_sheet_ms}ms "
        f"replacements_sheet={replacements_sheet_ms}ms submission_sheet={submission_sheet_ms}ms "
        f"total={feedback['saveTimingMs']['total']}ms",
        flush=True,
    )
    return jsonify(feedback)
