from __future__ import annotations

import copy
import math
import re

from progression_choices import choice_succeeded, required_set_logs, session_choice

from .common import *
from .config import DEFAULT_GYM
from .logs import *
from .routines import *

ASSISTED_MACHINE_EXERCISES = {"머신 딥스", "머신 풀업"}
DUMBBELL_ISOLATION_JUMP_RATIO = 0.15
DUMBBELL_ISOLATION_LARGE_JUMP_RATIO = 0.25
DUMBBELL_ISOLATION_REP_EXTENSION = 3
DUMBBELL_ISOLATION_LARGE_JUMP_REP_EXTENSION = 6
ASSISTED_ZERO_REP_EXTENSION = 3
SESSION_GAP_DAYS = 14


def canonical_exercise_name(exercise_name):
    """Resolve an approved alias to its representative name for lookups only."""
    name = str(exercise_name or "").strip()
    if not name:
        return name
    aliases = load_exercise_definitions().get("aliases") or {}
    return str(aliases.get(name, name)).strip()


def is_dumbbell_isolation_exercise(exercise_name):
    if not is_dumbbell_exercise(exercise_name):
        return False
    definitions = load_exercise_definitions()
    name = str(exercise_name or "").strip()
    canonical = canonical_exercise_name(name)
    small = definitions.get("small") or set()
    return name in small or canonical in small


def rep_ceiling_extension(exercise_name, weight, max_reps, gym):
    """Reps added past the reps-range top when the load cannot step normally.

    - Assisted machine at 0kg: assistance cannot go lower, so keep adding reps.
    - Dumbbell isolation: the next dumbbell jump is >= 15% (+3 reps) and over
      25% (+6 reps), so build reps before taking the big jump.
    """
    weight = as_float(weight)
    if weight <= 0:
        return ASSISTED_ZERO_REP_EXTENSION if is_assisted_machine_exercise(exercise_name) else 0
    if not is_dumbbell_isolation_exercise(exercise_name):
        return 0
    next_weight = progression_target_weight(exercise_name, weight, gym or {})
    if next_weight <= weight:
        return 0
    ratio = (next_weight - weight) / weight
    if ratio > DUMBBELL_ISOLATION_LARGE_JUMP_RATIO + 1e-9:
        return DUMBBELL_ISOLATION_LARGE_JUMP_REP_EXTENSION
    if ratio >= DUMBBELL_ISOLATION_JUMP_RATIO - 1e-9:
        return DUMBBELL_ISOLATION_REP_EXTENSION
    return 0


def extended_rep_ceiling(exercise_name, weight, min_reps, max_reps, gym=None):
    """Upper rep target allowed at this load; shared by targets, choices and saves."""
    lo = as_int(min_reps)
    hi = max(as_int(max_reps), lo)
    return hi + rep_ceiling_extension(exercise_name, weight, hi, gym or {})


def next_progression_after_success(exercise_name, weight, reps, min_reps, max_reps, gym):
    """Double progression with a dumbbell-isolation jump guard.

    Returns (next_weight, next_reps, extended_ceiling, jump_percent).
    """
    weight = as_float(weight)
    extension = rep_ceiling_extension(exercise_name, weight, max_reps, gym)
    extended = max_reps + extension if extension else None
    ceiling = extended or max_reps
    candidate = progression_target_weight(exercise_name, weight, gym)
    jump_percent = (round((candidate - weight) / weight * 100)
                    if weight > 0 and candidate > weight else None)
    if reps < ceiling:
        return weight, clamp_target_reps(reps + 1, min_reps, ceiling), extended, jump_percent
    if candidate == weight:
        # No lighter assistance step exists (0kg floor): hold the extended ceiling.
        return weight, clamp_target_reps(ceiling, min_reps, ceiling), extended, jump_percent
    return candidate, min_reps, extended, jump_percent


def session_gap_days(previous, as_of=None):
    if not previous:
        return None
    dates = []
    for log in previous:
        raw = str((log or {}).get("date") or "")[:10]
        try:
            dates.append(datetime.strptime(raw, "%Y-%m-%d").date())
        except ValueError:
            continue
    if not dates:
        return None
    try:
        today = datetime.strptime(str(as_of or today_iso())[:10], "%Y-%m-%d").date()
    except ValueError:
        return None
    days = (today - max(dates)).days
    return days if days >= 0 else None


def return_weight_suggestion(exercise_name, previous_weight, gym):
    """A proposed easier return-session weight; never applied automatically."""
    weight = as_float(previous_weight)
    if weight <= 0:
        return 0.0
    raw = weight * 1.1 if is_assisted_machine_exercise(exercise_name) else weight * 0.9
    return resolve_equipment_weight(exercise_name, raw, gym or {})[0]


def parse_reps_range(reps_range):
    if not reps_range:
        return 8, 12

    parts = re.split(r"[~-]", str(reps_range))
    try:
        if len(parts) >= 2:
            return int(parts[0].strip()), int(parts[1].strip())
        value = int(parts[0].strip())
        return value, value
    except (TypeError, ValueError):
        return 8, 12


def clamp_target_reps(value, min_reps, max_reps):
    if max_reps < min_reps:
        max_reps = min_reps
    target = as_int(value, min_reps)
    return min(max(target, min_reps), max_reps)


def active_gym(state):
    gyms = state.get("gyms") or []
    active_id = state.get("activeGymId")
    for gym in gyms:
        if gym.get("id") == active_id:
            return gym
    return gyms[0] if gyms else copy.deepcopy(DEFAULT_GYM)


def exercise_equipment_profile(name):
    definitions = load_exercise_definitions()
    profiles = definitions.get("equipmentProfiles", {})
    clean = (name or "").strip()
    return profiles.get(clean) or profiles.get(canonical_exercise_name(clean), {})


def is_dumbbell_exercise(name):
    profile = exercise_equipment_profile(name)
    if profile:
        return profile.get("equipmentType") == "free_weight" and profile.get("loadType") == "dumbbell"
    lower = (name or "").strip().lower()
    return lower in {"고블릿 스쿼트", "해머 컬"} or "덤벨" in lower or "dumbbell" in lower or "db" in lower


def is_bodyweight_exercise(name):
    # These exercises record added load, not the user's body weight.
    profile = exercise_equipment_profile(name)
    if profile:
        return profile.get("equipmentType") == "bodyweight" and profile.get("loadType") == "added_weight"
    return (name or "").strip() in {"체중 풀업", "체중 딥스", "친업"}


def is_barbell_exercise(name):
    profile = exercise_equipment_profile(name)
    if profile:
        return profile.get("equipmentType") == "free_weight" and profile.get("loadType") == "barbell"
    lower = (name or "").lower()
    if is_dumbbell_exercise(name):
        return False
    tokens = ["바벨", "barbell", "벤치프레스", "스쿼트", "데드리프트", "오버헤드 프레스", "ohp"]
    return any(token in lower for token in tokens)


def round_to_step(value, step):
    if step <= 0:
        return value
    return round(math.floor(value / step + 0.5 + 1e-12) * step, 10)


def resolve_equipment_weight(exercise_name, target_weight, gym):
    if target_weight <= 0:
        return target_weight, False, target_weight

    if is_dumbbell_exercise(exercise_name):
        interval = as_float(gym.get("dumbbellInterval"), 2.0) or 2.0
        adjusted = round_to_step(target_weight, interval)
        return adjusted, adjusted != target_weight, target_weight

    if not is_barbell_exercise(exercise_name):
        return target_weight, False, target_weight

    bar = as_float(gym.get("barbellWeight"), 20.0)
    plate_values = gym.get("availablePlates") or DEFAULT_GYM.get("availablePlates", [])
    plates = [as_float(p) for p in plate_values if as_float(p) > 0]
    if not plates:
        return target_weight, False, target_weight

    min_plate = min(plates)
    adjusted = bar if target_weight <= bar else bar + round_to_step((target_weight - bar) / 2.0, min_plate) * 2.0
    return adjusted, adjusted != target_weight, target_weight


def get_increment(exercise_name):
    definitions = load_exercise_definitions()
    name = (exercise_name or "").strip()
    canonical = canonical_exercise_name(name)
    if name in definitions["large"] or canonical in definitions["large"]:
        return 5.0
    if name in definitions["small"] or canonical in definitions["small"]:
        return 2.5

    lower = name.lower()
    if any(token in lower for token in ["스쿼트", "squat", "데드리프트", "deadlift", "벤치프레스", "bench", "레그 프레스", "leg press"]):
        return 5.0
    return 2.5


def is_assisted_machine_exercise(exercise_name):
    profile = exercise_equipment_profile(exercise_name)
    if profile:
        return profile.get("equipmentType") == "machine" and profile.get("loadType") == "assistance"
    return (exercise_name or "").strip() in ASSISTED_MACHINE_EXERCISES


def weight_meets_target(log):
    weight = as_float(log.get("weight"))
    target_weight = as_float(log.get("targetWeight"))
    if is_assisted_machine_exercise(log.get("exercise")):
        return weight >= 0 and weight <= target_weight + 0.001
    valid_weight = weight >= 0 if is_bodyweight_exercise(log.get("exercise")) else weight > 0
    return valid_weight and weight + 0.001 >= target_weight


def progression_target_weight(exercise_name, previous_weight, gym=None):
    increment = get_increment(exercise_name)
    gym = gym or {}
    previous_weight = as_float(previous_weight)
    profile = exercise_equipment_profile(exercise_name)
    load_type = profile.get("loadType")
    if is_dumbbell_exercise(exercise_name):
        step = as_float(gym.get("dumbbellInterval"), 2.0) or 2.0
        return round(math.ceil((previous_weight + 1e-9) / step) * step, 10)
    if is_barbell_exercise(exercise_name):
        plate_values = gym.get("availablePlates") or DEFAULT_GYM.get("availablePlates", [])
        plates = [as_float(p) for p in plate_values if as_float(p) > 0]
        if plates:
            step = min(plates) * 2
            bar = as_float(gym.get("barbellWeight"), 20.0)
            desired = previous_weight + increment
            if desired <= bar:
                return bar
            units = math.ceil(((desired - bar) - 1e-9) / step)
            return round(bar + units * step, 10)
    elif load_type == "ez_bar" or exercise_name in {"EZ바 컬", "EZ바 스컬크러셔"}:
        # EZ bars take paired plates, but their bar weight is not configured.
        plate_values = gym.get("availablePlates") or DEFAULT_GYM.get("availablePlates", [])
        plates = [as_float(p) for p in plate_values if as_float(p) > 0]
        if plates:
            step = min(plates) * 2
            increment = math.ceil((increment - 1e-9) / step) * step
    if is_assisted_machine_exercise(exercise_name):
        return max(0.0, previous_weight - increment)
    return previous_weight + increment


def uniform_performed_session(previous, required_sets, rpe_target, exercise_name=None):
    """A consistent completed session establishes the user's chosen working load.

    Sheets A-M does not retain checked separately. The finish flow writes RPE 0
    for unchecked sets, so legacy FAIL rows with positive RPE can still qualify.
    Explicit unchecked flags always take precedence.
    """
    required = required_set_logs(previous, required_sets)
    if required is None:
        return False
    weight = as_float(required[0].get("weight"))
    reps = as_int(required[0].get("reps"))
    assisted = is_assisted_machine_exercise(exercise_name or required[0].get("exercise"))
    allows_zero = assisted or is_bodyweight_exercise(exercise_name or required[0].get("exercise"))
    if not math.isfinite(weight) or weight < 0 or (weight == 0 and not allows_zero) or reps <= 0:
        return False
    return all(
        as_float(log.get("weight")) == weight and as_int(log.get("reps")) == reps
        and 0 < as_float(log.get("rpe")) <= rpe_target
        and (log_checked(log) if "completed" in log or "checked" in log
             else str(log.get("status", "")).upper() in {"SUCCESS", "FAIL"})
        for log in required
    )


def progression_session_succeeded(ex, previous, gym=None):
    if any(log.get("progressionChoiceMissing") for log in previous or []):
        return False
    required = as_int(ex.get("sets"), 1)
    base_logs = required_set_logs(previous, required)
    if base_logs is None:
        return False
    choice = session_choice(previous)
    if choice:
        return choice_succeeded(choice, previous, weight_meets_target)
    rpe_target = as_float(ex.get("rpeTarget"), 8.0)
    if uniform_performed_session(base_logs, required, rpe_target, ex.get("name")):
        return True
    lo, hi = parse_reps_range(ex.get("repsRange"))
    weights = [as_float(log.get("targetWeight"), as_float(log.get("weight"))) for log in base_logs]
    weight = min(weights) if is_assisted_machine_exercise(ex.get("name")) else max(weights)
    ceiling = extended_rep_ceiling(ex.get("name"), weight, lo, hi, gym)
    reps = clamp_target_reps(max([lo] + [as_int(log.get("targetReps"), lo) for log in base_logs]), lo, ceiling)
    return all(str(log.get("status", "")).upper() != "FAIL" and log_checked(log)
               and as_int(log.get("reps")) >= reps
               and weight_meets_target({**log, "exercise": ex.get("name"), "targetWeight": weight})
               and 0 < as_float(log.get("rpe")) <= rpe_target for log in base_logs)


def next_progression_sets(ex, previous, gym):
    min_reps, max_reps = parse_reps_range(ex.get("repsRange"))
    required_count = max(1, as_int(ex.get("sets"), 1))
    base_logs = required_set_logs(previous, required_count)
    target_source = base_logs or [log for log in previous
                                  if 1 <= as_int(log.get("setNo"), 0) <= required_count]
    target_source = target_source or list(previous)
    rpe_target = as_float(ex.get("rpeTarget"), 8.0)
    choice = session_choice(previous)
    if choice:
        weight = choice["weight"]
        choice_reps = as_int(choice["reps"])
        ceiling = extended_rep_ceiling(ex.get("name"), weight, min_reps, max_reps, gym)
        range_adjusted = choice_reps < min_reps or choice_reps > ceiling
        reps = clamp_target_reps(choice_reps, min_reps, ceiling)
        succeeded = choice_succeeded(choice, previous, weight_meets_target)
        reason = "다음 루틴 반영 OFF 또는 기준 미달 · RPE 초과 → 목표 유지"
        return_basis = choice["weight"]
        if succeeded and not range_adjusted:
            weight, reps, extended, jump_percent = next_progression_after_success(
                ex.get("name"), choice["weight"], reps, min_reps, max_reps, gym)
            reason = _progression_reason(
                ex.get("name"), as_int(choice["reps"]), choice["weight"], weight,
                extended, max_reps, jump_percent)
        elif ex.get("name") == "덤벨 워킹 런지" and base_logs:
            last_actual_weight = as_float(base_logs[-1].get("weight"))
            if math.isfinite(last_actual_weight) and last_actual_weight > 0:
                weight = last_actual_weight
        return _progression_targets(ex, weight, reps, rpe_target, required_count,
                                    reason, previous, return_basis, gym)
    assisted = is_assisted_machine_exercise(ex.get("name"))
    recorded_target_weights = [
        as_float(log.get("targetWeight"), as_float(log.get("weight"))) for log in target_source
    ]
    target_weight = (
        min(recorded_target_weights) if assisted else max(recorded_target_weights)
    ) if recorded_target_weights else as_float(ex.get("defaultWeight"))
    target_ceiling = extended_rep_ceiling(ex.get("name"), target_weight, min_reps, max_reps, gym)
    target_reps = clamp_target_reps(max(
        [min_reps] + [as_int(log.get("targetReps"), min_reps) for log in target_source]
    ), min_reps, target_ceiling)
    # Walking lunges use the dumbbell actually available in the last set.
    last_lunge_weight = 0.0
    if ex.get("name") == "덤벨 워킹 런지" and base_logs:
        last_lunge_weight = as_float(base_logs[-1].get("weight"))
        if not math.isfinite(last_lunge_weight) or last_lunge_weight <= 0:
            last_lunge_weight = 0.0
    succeeded = progression_session_succeeded(ex, previous, gym)
    reason = "전 세트 목표 미달 또는 RPE 초과 → 목표 유지"
    return_basis = target_weight
    if succeeded:
        performed_reps = min(as_int(log.get("reps")) for log in base_logs)
        # Use the weight achieved by every set, preserving one shared target.
        performed_weights = [as_float(log.get("weight")) for log in base_logs]
        successful_weight = last_lunge_weight or (max(performed_weights) if assisted else min(performed_weights))
        return_basis = successful_weight
        next_weight, next_reps, extended, jump_percent = next_progression_after_success(
            ex.get("name"), successful_weight, performed_reps, min_reps, max_reps, gym)
        reason = _progression_reason(
            ex.get("name"), performed_reps, successful_weight, next_weight,
            extended, max_reps, jump_percent)
    else:
        next_weight = last_lunge_weight or target_weight
        next_reps = target_reps
    return _progression_targets(ex, next_weight, next_reps, rpe_target, required_count,
                                reason, previous, return_basis, gym)


def _progression_reason(exercise_name, achieved_reps, previous_weight, next_weight,
                        extended, max_reps, jump_percent):
    assisted = is_assisted_machine_exercise(exercise_name)
    if next_weight != previous_weight:
        verb = "보조 감소" if assisted else "증량"
        if extended and achieved_reps >= extended:
            return (f"반복 상한 {extended}회 달성 · RPE 기준 충족 "
                    f"→ {verb} {format_weight(previous_weight)}→{format_weight(next_weight)}kg")
        return (f"전 세트 {achieved_reps}회 달성 · RPE 기준 충족 "
                f"→ {verb} {format_weight(previous_weight)}→{format_weight(next_weight)}kg")
    if extended:
        if as_float(previous_weight) <= 0 and assisted:
            if achieved_reps >= extended:
                return (f"반복 상한 {extended}회 달성 · RPE 기준 충족 · 보조 0kg 하한 "
                        f"→ 0kg 유지, 반복 상한 {extended}회 유지")
            return (f"전 세트 {achieved_reps}회 달성 · RPE 기준 충족 · 보조 0kg 하한 "
                    f"→ 0kg 유지, 반복 상한 {max_reps}→{extended}회")
        return (f"전 세트 {achieved_reps}회 달성 · RPE 기준 충족 · 덤벨 간격 +{jump_percent}% "
                f"→ {format_weight(next_weight)}kg 유지, 반복 상한 {max_reps}→{extended}회")
    return f"전 세트 {achieved_reps}회 달성 · RPE 기준 충족 → 반복 +1"


def _progression_targets(ex, weight, reps, rpe_target, required_count, reason,
                         previous, return_basis, gym):
    gap_days = session_gap_days(previous, today_iso())
    extra = {}
    if gap_days is not None and gap_days >= SESSION_GAP_DAYS:
        suggested = return_weight_suggestion(ex.get("name"), return_basis, gym)
        if is_assisted_machine_exercise(ex.get("name")):
            if as_float(return_basis) > 0:
                reason = (f"{gap_days}일 공백 → 복귀 첫 세션은 이전 보조중량 유지 또는 "
                          f"보조중량 10% 증가 제안"
                          f"({format_weight(return_basis)}→{format_weight(suggested)}kg) · {reason}")
                message = "14일 이상 공백 → 복귀 첫 세션은 이전 보조중량 유지 또는 보조중량 10% 증가를 제안합니다."
            else:
                # 0kg assistance has no weight step to suggest: ask for an added assistance weight.
                direct = f"{gap_days}일 공백 · 복귀 시 사용할 보조중량을 직접 추가해 시작하세요."
                reason = f"{direct} · {reason}"
                message = direct
        else:
            reason = (f"{gap_days}일 공백 → 복귀 첫 세션은 이전 무게 유지 또는 "
                      f"이전 중량의 90% 제안({format_weight(suggested)}kg) · {reason}")
            message = "14일 이상 공백 → 복귀 첫 세션은 이전 무게 유지 또는 이전 중량의 90%를 제안합니다."
        extra = {
            "progressionGapDays": gap_days,
            "progressionReturnSuggestion": {
                "gapDays": gap_days,
                "suggestedWeight": suggested,
                "message": message,
            },
        }
    return [dict(setNo=set_no, weight=weight, reps=reps,
                 targetWeight=weight, targetReps=reps, rpe=rpe_target,
                 progressionReason=reason, **extra)
            for set_no in range(1, required_count + 1)]


def format_weight(value):
    weight = as_float(value)
    return f"{weight:g}"


def one_rm_for(one_rms, lift_type):
    if lift_type in {"squat", "bench", "deadlift"}:
        return as_float(one_rms.get(lift_type), DEFAULT_ONE_RMS[lift_type])
    return 100.0


def latest_exercise_logs(logs, split, exercise_name, day_id=None):
    # Sheets A-M has no submission ID. Preserve append order and use a set
    # number restart to distinguish repeated sessions after a Sheets reload.
    sessions = []
    last_key = None
    last_set = 0
    target_name = canonical_exercise_name(exercise_name)
    for log in logs:
        if (as_int(log.get("split")) != split
                or canonical_exercise_name(log.get("exercise")) != target_name
                or (day_id is not None and str(log.get("day") or "") != str(day_id))
                or not log.get("date")):
            continue
        key = (log.get("date"), as_int(log.get("week"), 1), log.get("day"),
               str(log.get("submissionId") or ""))
        set_no = as_int(log.get("setNo"), 1)
        if key != last_key or set_no <= last_set:
            sessions.append([])
        sessions[-1].append(log)
        last_key, last_set = key, set_no
    sessions = [session for session in sessions
                if any(log_performed(log) for log in session)]
    if not sessions:
        return []
    return max(enumerate(sessions),
               key=lambda item: session_order_key(item[1][0], item[0]))[1]


def set_succeeded(log, rpe_target=None):
    target_rpe = as_float(rpe_target if rpe_target is not None else log.get("targetRpe"), 8.0)
    rpe = as_float(log.get("rpe"))
    rpe_ok = rpe > 0 and rpe <= target_rpe
    return (
        log_checked(log)
        and weight_meets_target(log)
        and as_int(log.get("reps")) > 0
        and as_int(log.get("reps")) >= as_int(log.get("targetReps"))
        and rpe_ok
    )


def routine_exercise_lookup(routines, split, day_id=None):
    lookup = {}
    for day in routines.get(str(split), []):
        for ex in day.get("exercises", []):
            lookup[ex.get("name")] = ex
    for days in routines.values():
        for day in days:
            for ex in day.get("exercises", []):
                lookup.setdefault(ex.get("name"), ex)
    for day in routines.get(str(split), []):
        if day.get("id") == day_id:
            lookup.update({ex.get("name"): ex for ex in day.get("exercises", [])})
    return lookup


def workout_exercise_lookup(routines, split, day_id, replacements=None):
    exercise_defs = routine_exercise_lookup(routines, split, day_id)
    # Replacements absent from today keep the original slot's programming.
    today_names = {ex.get("name") for day in routines.get(str(split), [])
                   if day.get("id") == day_id for ex in day.get("exercises", [])}
    for replacement in replacements or []:
        name = replacement.get("exercise")
        original = replacement.get("originalExercise")
        if name not in today_names and original in today_names:
            exercise_defs[name] = {**exercise_defs[original], "name": name}
    return exercise_defs


def apply_progression(routines, state, progress=None):
    one_rms = state["oneRms"]
    logs = state.get("logs", [])
    gym = active_gym(state)
    result = copy.deepcopy(routines)

    for split_key, days in result.items():
        split = as_int(split_key)
        progression_logs = logs
        if progress is not None:
            entry = (progress or {}).get(str(split), {})
            progression_logs = progression_logs_for_entry(state, split, entry)
        for day in days:
            for ex in day.get("exercises", []):
                name = ex.get("name")
                min_reps, max_reps = parse_reps_range(ex.get("repsRange"))
                previous = latest_exercise_logs(progression_logs, split, name, day.get("id"))

                if previous:
                    previous_sorted = sorted(previous, key=lambda log: as_int(log.get("setNo")))
                    prev_last = previous_sorted[-1]
                    ex["progressionSets"] = next_progression_sets(ex, previous_sorted, gym)
                    target_weight = ex["progressionSets"][0]["targetWeight"]
                    target_reps = ex["progressionSets"][0]["targetReps"]
                    ex["progressionReason"] = ex["progressionSets"][0].get("progressionReason", "")
                    if "progressionGapDays" in ex["progressionSets"][0]:
                        ex["progressionGapDays"] = ex["progressionSets"][0]["progressionGapDays"]
                        ex["progressionReturnSuggestion"] = ex["progressionSets"][0]["progressionReturnSuggestion"]

                    ex["previousLog"] = {
                        "date": previous_sorted[0].get("date"),
                        "weight": prev_last.get("weight"),
                        "reps": prev_last.get("reps"),
                        "sets": len(previous_sorted),
                        "rpe": prev_last.get("rpe"),
                    }
                    by_set = {as_int(log.get("setNo")): log for log in previous_sorted}
                    ex["previousSets"] = [
                        {"weight": by_set[i].get("weight"), "reps": by_set[i].get("reps")} if i in by_set else None
                        for i in range(1, as_int(ex.get("sets")) + 1)
                    ]
                    if any(log.get("progressionChoiceMissing") for log in previous_sorted):
                        ex["progressionWarning"] = "과부하 기준 연결 확인 필요"
                else:
                    if ex.get("coreLift") and ex.get("coreLiftType"):
                        target_weight = round_to_step(one_rm_for(one_rms, ex.get("coreLiftType")) * as_float(ex.get("intensity")), 2.5)
                    else:
                        target_weight = as_float(ex.get("defaultWeight"))
                    target_reps = min_reps
                    ex["previousLog"] = None
                    ex["previousSets"] = []
                    ex["progressionSets"] = []

                adjusted, was_adjusted, raw = (target_weight, False, target_weight) if previous else resolve_equipment_weight(name, target_weight, gym)
                ex["targetWeight"] = adjusted
                ex["targetReps"] = target_reps
                ex["plateAdjusted"] = was_adjusted
                if was_adjusted:
                    ex["rawTargetWeight"] = raw

    return result


def workout_status_payload(state, routines=None, progress=None):
    active_split = as_int(state["oneRms"].get("activeSplit"), 5)
    routines = routines or load_routines()
    routine_days = routines.get(str(active_split), [])
    routine_day_count = len(routine_days) or active_split
    progress = normalize_routine_progress(progress or {})
    active_progress = active_routine_progress(progress, active_split)
    position = routine_position_for_split(state, active_split, active_progress, routine_day_count)

    return {
        "sheetsConnected": sheets_connected(),
        "routineDayCount": routine_day_count,
        "week": position["week"],
        "programDay": position["programDay"],
        "completedSessions": position["completedSessions"],
        "lastCompletedDay": position["lastCompletedDay"],
        "nextRecommendedDay": position["nextRecommendedDay"],
    }


def target_muscle(exercise_name):
    raw_name = (exercise_name or "").strip()
    definitions = load_exercise_definitions()
    muscle_groups = definitions.get("muscleGroups", {})
    explicit = muscle_groups.get(raw_name) or muscle_groups.get(canonical_exercise_name(raw_name))
    if explicit:
        return explicit

    name = raw_name.lower()
    if any(token in name for token in ["벤치프레스", "bench", "체스트", "chest", "플라이", "fly", "크로스오버", "딥스", "dips"]):
        return "가슴"
    if any(token in name for token in ["로우", "row", "풀다운", "pulldown", "풀업", "pull-up", "pull up", "랫 풀", "암 풀"]):
        return "등"
    if any(token in name for token in ["스쿼트", "squat", "데드리프트", "deadlift", "루마니안", "런지", "레그", "leg", "카프", "calf"]):
        return "하체"
    if any(token in name for token in ["오버헤드 프레스", "ohp", "숄더", "shoulder", "레터럴", "lateral", "페이스 풀", "face pull"]):
        return "어깨"
    if any(token in name for token in ["컬", "curl", "트라이셉스", "triceps", "푸시다운", "푸쉬다운", "pushdown"]):
        return "팔"
    return "기타"


def normalize_logs(raw_logs, split, week, day_id, exercise_defs=None, submission_id="", username="", user_id=""):
    today = today_iso()
    normalized = []
    exercise_defs = exercise_defs or {}
    username = normalize_username(username)
    for raw in raw_logs or []:
        log = dict(raw)
        log["date"] = log.get("date") or today
        log["submissionId"] = str(log.get("submissionId") or submission_id or "").strip()
        log["username"] = normalize_username(log.get("username") or username)
        log["userId"] = str(log.get("userId") or user_id or "").strip()
        log["split"] = split
        log["week"] = week
        log["day"] = day_id
        log["setNo"] = as_int(log.get("setNo"), 1)
        log["targetWeight"] = as_float(log.get("targetWeight"))
        log["weight"] = as_float(log.get("weight"))
        log["targetReps"] = as_int(log.get("targetReps"))
        log["reps"] = as_int(log.get("reps"))
        log["rpe"] = as_float(log.get("rpe"))
        ex_def = exercise_defs.get(log.get("exercise"), {})
        if split != 0 and ex_def.get("repsRange"):
            min_reps, _ = parse_reps_range(ex_def["repsRange"])
            log["targetReps"] = max(min_reps, log["targetReps"])
        log["targetRpe"] = as_float(log.get("targetRpe"), as_float(ex_def.get("rpeTarget"), 8.0))
        log["completed"] = log_checked(log)
        log["checked"] = log_checked(log)
        if not log["completed"]:
            log["rpe"] = 0.0  # A-M reload uses zero RPE to preserve explicit non-completion.
        log["status"] = "SUCCESS" if set_succeeded(log, log["targetRpe"]) else "FAIL"
        normalized.append(log)
    # Keep recommendation benchmarks intact; classify complete adjusted sessions
    # using the same actual-performance rule as the next routine.
    groups = {}
    for log in normalized:
        groups.setdefault(log.get("exercise"), []).append(log)
    for name, group in groups.items():
        ex = exercise_defs.get(name, {})
        if split != 0 and ex.get("sets") and uniform_performed_session(
                group, as_int(ex["sets"]), as_float(ex.get("rpeTarget"), 8.0), name):
            for log in required_set_logs(group, as_int(ex["sets"])) or []:
                log["status"] = "SUCCESS"
    return normalized


def duplicate_finish_response(logs):
    return {
        "status": "SUCCESS",
        "feedback": "이미 저장된 운동입니다. 중복 저장 없이 처리했습니다.",
        "sheetsConnected": sheets_connected(),
        "totalVolume": sum(log["weight"] * log["reps"] for log in logs if log_performed(log)),
        "completedSets": sum(1 for log in logs if log_performed(log)),
        "totalSets": len(logs),
        "progressReport": ["중복 제출이라 같은 운동을 다시 저장하지 않았습니다."],
        "weeklyMuscleSets": {"가슴": 0, "등": 0, "하체": 0, "어깨": 0, "팔": 0},
        "duplicate": True,
    }


def free_workout_feedback(logs):
    weekly_muscle_sets = {"가슴": 0, "등": 0, "하체": 0, "어깨": 0, "팔": 0}
    for log in logs:
        if not log_performed(log):
            continue
        muscle = target_muscle(log.get("exercise"))
        if muscle in weekly_muscle_sets:
            weekly_muscle_sets[muscle] += 1

    completed_sets = sum(1 for log in logs if log_performed(log))
    return {
        "status": "SUCCESS" if completed_sets else "FAIL",
        "feedback": "자유운동 기록을 저장했습니다.",
        "sheetsConnected": sheets_connected(),
        "totalVolume": sum(log["weight"] * log["reps"] for log in logs if log_performed(log)),
        "completedSets": completed_sets,
        "totalSets": len(logs),
        "progressReport": ["자유운동은 루틴 진행도와 과부하 목표를 변경하지 않습니다."],
        "weeklyMuscleSets": weekly_muscle_sets,
    }


def evaluate_and_update(state, logs, split, week, day_id, routines=None, exercise_defs=None, baseline_log_count=0):
    routines = routines or load_routines()
    exercise_defs = exercise_defs if exercise_defs is not None else routine_exercise_lookup(routines, split, day_id)

    logs_by_exercise = {}
    for log in logs:
        logs_by_exercise.setdefault(log.get("exercise"), []).append(log)

    progress_report = []
    all_sets_success = True
    has_failure = False
    total_rpe = 0.0
    rpe_count = 0

    for exercise_name, ex_logs in logs_by_exercise.items():
        ex_def = exercise_defs.get(exercise_name, {})
        rpe_target = as_float(ex_def.get("rpeTarget"), 8.5)
        base_logs = required_set_logs(ex_logs, max(1, as_int(ex_def.get("sets"), 1))) or []
        ex_all_success = progression_session_succeeded({**ex_def, "name": exercise_name}, ex_logs, active_gym(state))

        if not ex_all_success:
            all_sets_success = False
        if not base_logs:
            has_failure = True

        for log in base_logs:
            if log["status"] != "SUCCESS":
                has_failure = True
        for log in ex_logs:
            if log["rpe"] > 0:
                total_rpe += log["rpe"]
                rpe_count += 1

        targets = next_progression_sets({**ex_def, "name": exercise_name}, sorted(ex_logs, key=lambda log: as_int(log.get("setNo"))), active_gym(state))
        summary = " / ".join(f"{format_weight(target['targetWeight'])}kg × {target['targetReps']}회" for target in targets)
        progress_report.append(f"{'🔼' if ex_all_success else '❄️'} {exercise_name}: 다음 목표 {summary}")

    avg_rpe = total_rpe / rpe_count if rpe_count else 0.0

    if has_failure:
        status = "FAIL"
        feedback = f"⚠️ 목표를 채우지 못한 세트가 있습니다. 평균 RPE는 {avg_rpe:.1f}입니다. 종목별 다음 목표를 확인해주세요."
    else:
        status = "SUCCESS"
        if all_sets_success:
            feedback = "🎉 수행과 RPE 기준을 만족했습니다. 실제 기록을 다음 목표에 반영했습니다."
        else:
            feedback = "훈련을 저장했습니다."

    # Reset stores a count of this split's existing rows, not a calendar cutoff.
    # Slice append order so restarting on the same day also excludes the old cycle.
    prior_split_logs = [log for log in state.get("logs", []) if as_int(log.get("split")) == split]
    updated_logs = prior_split_logs[max(0, as_int(baseline_log_count)):] + logs
    weekly_muscle_sets = {"가슴": 0, "등": 0, "하체": 0, "어깨": 0, "팔": 0}
    for log in updated_logs:
        if log.get("split") == split and log.get("week") == week and log_performed(log):
            muscle = target_muscle(log.get("exercise"))
            if muscle in weekly_muscle_sets:
                weekly_muscle_sets[muscle] += 1

    return {
        "status": status,
        "feedback": feedback,
        "sheetsConnected": sheets_connected(),
        "totalVolume": sum(log["weight"] * log["reps"] for log in logs if log_performed(log)),
        "completedSets": sum(1 for log in logs if log_performed(log)),
        "totalSets": len(logs),
        "progressReport": progress_report,
        "weeklyMuscleSets": weekly_muscle_sets,
    }
