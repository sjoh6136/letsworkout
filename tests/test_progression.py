import ast
import copy
import json
import math
import re
import unittest
from datetime import datetime
from progression_choices import session_choice, choice_succeeded, required_set_logs
from pathlib import Path
from backend_source import SOURCE

ROOT = Path(__file__).resolve().parents[1]
FUNCTIONS = {"canonical_exercise_name", "is_dumbbell_isolation_exercise", "rep_ceiling_extension",
             "extended_rep_ceiling",
             "next_progression_after_success", "session_gap_days", "return_weight_suggestion",
             "_progression_reason", "_progression_targets",
             "progression_session_succeeded", "uniform_performed_session", "as_float", "as_int", "sheet_bool", "parse_reps_range", "clamp_target_reps",
             "active_gym", "exercise_equipment_profile", "is_dumbbell_exercise", "is_bodyweight_exercise", "is_barbell_exercise", "round_to_step", "resolve_equipment_weight",
             "get_increment", "is_assisted_machine_exercise", "weight_meets_target",
             "progression_target_weight", "latest_exercise_logs", "log_checked",
             "set_succeeded", "log_performed", "next_progression_sets", "apply_progression", "normalize_logs", "duplicate_exercise_sets", "workout_sessions_from_logs", "routine_exercise_lookup", "workout_exercise_lookup",
             "day_number", "parse_iso_dt", "canonical_session_started_at",
             "session_started_timestamp", "session_order_key",
             "attach_submission_metadata", "routine_log_order", "split_logs_since_baseline", "routine_position_for_split", "normalize_split_key", "evaluate_and_update", "format_weight",
             "default_routine_progress_entry", "normalize_version_cycles", "legacy_cycle_id",
             "normalize_routine_progress_entry", "annotate_two_day_log_cycles", "progression_logs_for_entry"}
DEFS = json.loads((ROOT / "data/exercise_definitions.json").read_text(encoding="utf-8-sig"))
NS = {"copy": copy, "math": math, "re": re, "datetime": datetime,
      "session_choice": session_choice, "choice_succeeded": choice_succeeded,
      "required_set_logs": required_set_logs, "json": json,
      "ASSISTED_MACHINE_EXERCISES": {"머신 딥스", "머신 풀업"},
      "DUMBBELL_ISOLATION_JUMP_RATIO": 0.15, "DUMBBELL_ISOLATION_REP_EXTENSION": 3,
      "DUMBBELL_ISOLATION_LARGE_JUMP_RATIO": 0.25,
      "DUMBBELL_ISOLATION_LARGE_JUMP_REP_EXTENSION": 6,
      "ASSISTED_ZERO_REP_EXTENSION": 3,
      "SESSION_GAP_DAYS": 14,
      "load_exercise_definitions": lambda: {"large": DEFS["large_muscles"], "small": DEFS["small_muscles"],
          "equipmentProfiles": DEFS["equipment_profiles"], "aliases": DEFS.get("aliases", {})},
      "load_two_day_versions": lambda: {"ver.1": [], "ver.2": []},
      "ROUTINE_SPLITS": ("2", "3", "4", "5"),
      "DEFAULT_ROUTINE_PROGRESS_ENTRY": {"version": "", "blockLength": 12,
          "baselineLogCount": 0, "startedAt": "", "activeCycleId": "", "versionCycles": []},
      "DEFAULT_GYM": {}, "today_iso": lambda: "2026-09-17", "normalize_username": lambda value: value.lower(),
      "target_muscle": lambda name: "팔", "sheets_connected": lambda: True}
# Run the production pure functions without Flask or external Sheets access.
exec(compile(ast.Module(body=[n for n in SOURCE.body if isinstance(n, ast.FunctionDef)
                             and n.name in FUNCTIONS], type_ignores=[]), "serve.py", "exec"), NS)


class ProgressionTests(unittest.TestCase):
    def setUp(self):
        self.ex = {"name": "덤벨 슈피네이티드 컬", "sets": 3, "repsRange": "10-12", "rpeTarget": 8}
        self.gym = {"dumbbellInterval": 2.5, "availablePlates": [2.5, 5, 10]}
        self.logs = [{"exercise": self.ex["name"], "split": 2, "day": "Day 2", "date": "2026-09-16",
                      "setNo": i, "weight": 9, "targetWeight": 9, "reps": 11, "targetReps": 11,
                      "rpe": 8, "status": "SUCCESS"} for i in range(1, 4)]

    def targets(self):
        return NS["next_progression_sets"](self.ex, self.logs, self.gym)

    def test_adjusted_save_status_survives_sheet_reload(self):
        for log in self.logs:
            log.update(weight=7.5, targetWeight=9, completed=True)
        saved = NS["normalize_logs"](self.logs, 2, 1, "Day 2", {self.ex["name"]:self.ex})
        self.assertEqual([x["status"] for x in saved], ["SUCCESS"] * 3)
        self.assertEqual([x["targetWeight"] for x in saved], [9] * 3)
        reloaded = [{k:v for k,v in x.items() if k not in ("completed", "checked", "targetRpe")} for x in saved]
        self.assertEqual(NS["next_progression_sets"](self.ex,saved,self.gym), NS["next_progression_sets"](self.ex,reloaded,self.gym))
        self.assertEqual(NS["next_progression_sets"](self.ex,reloaded,self.gym)[0]["weight"],7.5)

    def test_unchecked_edit_does_not_progress_after_reload(self):
        from workout_log_edits import edited_row
        row = ["2026-10-27","test","2","1","Day 2",self.ex["name"],"3","9","11","8","SUCCESS","9","11"]
        edited = edited_row(row, dict(weight=9,reps=11,rpe=8,completed=False),8)
        self.logs[-1].update(rpe=float(edited[9]),status=edited[10])
        self.assertEqual(edited[9],"0")
        self.assertEqual([x["reps"] for x in self.targets()],[11]*3)

    def test_unchecked_save_clears_rpe_before_sheet_reload(self):
        self.logs[-1].update(completed=False, rpe=8)
        saved=NS["normalize_logs"](self.logs,2,1,"Day 2",{self.ex["name"]:self.ex})
        self.assertEqual(saved[-1]["rpe"],0)
        reloaded=[{k:v for k,v in x.items() if k not in ("completed","checked")} for x in saved]
        self.assertEqual([x["reps"] for x in NS["next_progression_sets"](self.ex,reloaded,self.gym)],[11]*3)

    def test_zero_weight_only_allowed_for_assistance(self):
        for name, allowed in [(self.ex["name"],False),("머신 풀업",True),("머신 딥스",True)]:
            ex={**self.ex,"name":name}
            logs=[{**x,"exercise":name,"weight":0,"reps":12,"targetReps":12,"status":"FAIL","completed":True} for x in self.logs]
            saved=NS["normalize_logs"](logs,2,1,"Day 2",{name:ex})
            self.assertEqual([x["status"] for x in saved],["SUCCESS" if allowed else "FAIL"]*3)
            target=NS["next_progression_sets"](ex,saved,self.gym)[0]
            # 0kg assistance cannot go lower, so the rep ceiling extends (12 -> 15).
            self.assertEqual((target["weight"],target["reps"]),(0,13) if allowed else (9,12))

    def test_reps_only_preserves_nine_kg(self):
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(9, 12)] * 3)

    def test_walking_lunge_retries_last_actual_weight_without_rounding(self):
        self.ex.update(name="덤벨 워킹 런지")
        self.gym["dumbbellInterval"] = 2
        for log, weight, reps in zip(self.logs, [27.5, 25, 25], [10, 8, 7]):
            log.update(exercise=self.ex["name"], weight=weight, targetWeight=26,
                       reps=reps, targetReps=10, status="FAIL")
        self.logs.reverse()  # Set number, not input order, identifies the last set.
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(25, 10)] * 3)

    def test_walking_lunge_choice_failure_still_retries_last_actual_weight(self):
        self.ex.update(name="덤벨 워킹 런지")
        choice = {"mode": "off", "weight": 26, "reps": 10, "originalWeight": 26,
                  "originalReps": 10, "requiredSets": 3, "rpeTarget": 8}
        for log in self.logs:
            log.update(exercise=self.ex["name"], weight=25, targetWeight=26,
                       reps=10, targetReps=10, status="FAIL", completed=True,
                       progressionChoice=copy.deepcopy(choice))
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(25, 10)] * 3)

    def test_walking_lunge_success_and_invalid_last_weight(self):
        self.ex.update(name="덤벨 워킹 런지")
        self.gym["dumbbellInterval"] = 2
        for log, weight in zip(self.logs, [25, 25, 27.5]):
            log.update(exercise=self.ex["name"], weight=weight, targetWeight=25,
                       reps=10, targetReps=10)
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(27.5, 11)] * 3)
        for log in self.logs:
            log.update(reps=12, targetReps=12)
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(28, 10)] * 3)
        for weight in (0, -1, float("nan")):
            self.logs[-1].update(weight=weight, status="FAIL")
            self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(25, 12)] * 3)

    def test_uniform_actual_max_reps_progresses_from_actual_weight(self):
        self.ex.update(name="싱글 레그 라잉 레그 컬", repsRange="12-15")
        for log in self.logs:
            log.update(exercise=self.ex["name"], weight=20, targetWeight=22.7,
                       reps=15, targetReps=13, status="FAIL")
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(22.5, 12)] * 3)

    def test_all_routine_targets_stay_within_current_range(self):
        routines = json.loads((ROOT / "data/routines.json").read_text(encoding="utf-8-sig"))
        for days in routines.values():
            for day in days:
                for ex in day["exercises"]:
                    lo, hi = NS["parse_reps_range"](ex["repsRange"])
                    for actual, stored, rpe in [(max(1, lo-2), lo-2, 8), (lo, hi+5, 10), (lo, hi, ex["rpeTarget"])]:
                        logs = [{**self.logs[0], "exercise": ex["name"], "setNo": i+1,
                                 "reps": actual, "targetReps": stored, "rpe": rpe, "status": "FAIL"}
                                for i in range(ex["sets"])]
                        targets = NS["next_progression_sets"](ex, logs, self.gym)
                        self.assertTrue(all(lo <= x["reps"] <= hi for x in targets), ex["name"])

    def test_adjusted_actual_session_ignores_old_recommendation(self):
        self.ex.update(name="리버스 그립 랫 풀다운", repsRange="6-8")
        for actual_weight, actual_reps, expected in [(60, 6, (60, 7)), (65, 5, (65, 6)), (60, 8, (65, 6))]:
            for log in self.logs:
                log.update(weight=actual_weight, reps=actual_reps, targetWeight=65,
                           targetReps=7, status="FAIL")
            self.assertEqual([(x["weight"], x["reps"]) for x in self.targets()], [expected] * 3)

    def test_actual_twelve_advances_once_and_targets_stay_in_range(self):
        self.ex.update(repsRange="12-15")
        for log in self.logs:
            log.update(reps=12, targetReps=14, status="FAIL")
        self.assertEqual([x["reps"] for x in self.targets()], [13] * 3)
        for log in self.logs:
            log.update(reps=10, targetReps=10)
        self.assertEqual([x["reps"] for x in self.targets()], [12] * 3)
        for log in self.logs:
            log.update(targetReps=20, rpe=9)
        self.assertEqual([x["reps"] for x in self.targets()], [15] * 3)

    def test_uniform_performance_requires_completion_and_rpe(self):
        for change in ({"completed": False}, {"checked": False}, {"rpe": 0}, {"rpe": 9}):
            logs = copy.deepcopy(self.logs)
            for log in logs:
                log.update(weight=7.5, reps=10, status="FAIL")
            logs[2].update(change)
            result = NS["next_progression_sets"](self.ex, logs, self.gym)
            self.assertEqual([(x["weight"], x["reps"]) for x in result], [(9, 11)] * 3)

    def test_fly_13_11_11_legacy_success_must_not_progress(self):
        self.ex.update(name="케이블 플라이", repsRange="12-15")
        for log, reps in zip(self.logs, [13, 11, 11]):
            log.update(exercise=self.ex["name"], weight=20.1, targetWeight=20.1,
                       reps=reps, targetReps=reps)
        result = self.targets()
        self.assertEqual([s["reps"] for s in result], [13, 13, 13])
        self.assertEqual([s["weight"] for s in result], [20.1] * 3)
        self.assertEqual([s["targetReps"] for s in result], [13, 13, 13])

    def test_ohp_legacy_success_below_range_keeps_entire_session(self):
        self.ex.update(name="오버헤드 프레스 (OHP - 바벨)", rpeTarget=7)
        for log, reps in zip(self.logs, [10, 9, 8]):
            log.update(exercise=self.ex["name"], reps=reps, targetReps=reps, rpe=7)
        self.assertEqual([s["reps"] for s in self.targets()], [10, 10, 10])

    def test_save_cannot_use_corrupt_below_range_target(self):
        ex = {**self.ex, "repsRange": "12-15"}
        log = {**self.logs[0], "targetReps": 11, "reps": 11, "completed": True}
        saved = NS["normalize_logs"]([log], 2, 1, "Day 2", {ex["name"]: ex}, username="sjoh")[0]
        self.assertEqual((saved["status"], saved["targetReps"]), ("FAIL", 12))

    def test_weight_uses_interval_from_actual_weight(self):
        for log in self.logs:
            log.update(reps=12, targetReps=12)
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(10, 10)] * 3)

    def test_failures_retry_original_targets_not_actual_performance(self):
        for change in ({"weight": 7.5}, {"reps": 10}, {"rpe": 9}, {"completed": False}):
            with self.subTest(change=change):
                logs = copy.deepcopy(self.logs)
                logs[2].update(change, status="FAIL")
                result = NS["next_progression_sets"](self.ex, logs, self.gym)
                for log, target in zip(logs, result):
                    self.assertEqual((target["weight"], target["reps"], target["rpe"]), (9, 11, 8))
                    self.assertEqual((target["targetWeight"], target["targetReps"]), (9, 11))

    def test_failure_within_range_retries_higher_original_target(self):
        for log in self.logs:
            log.update(targetReps=12)
        result = self.targets()
        self.assertEqual([s["reps"] for s in result], [12, 12, 12])
        self.assertEqual([s["rpe"] for s in result], [8, 8, 8])

    def test_uneven_corrupt_targets_retry_one_exercise_target(self):
        self.ex.update(name="오버헤드 프레스 (OHP - 바벨)", repsRange="6-8", rpeTarget=8)
        for log, reps in zip(self.logs, [8, 5, 5]):
            log.update(exercise=self.ex["name"], weight=30, targetWeight=30,
                       reps=reps, targetReps=reps, rpe=8)
        result = self.targets()
        self.assertEqual([(s["weight"], s["reps"]) for s in result], [(30, 8)] * 3)

    def test_retry_below_original_target_saves_fail(self):
        log = {**self.logs[2], "weight": 7.5, "completed": True, "targetRpe": 8}
        saved = NS["normalize_logs"]([log], 2, 1, "Day 2", username="sjoh")[0]
        self.assertEqual((saved["status"], saved["weight"], saved["targetWeight"]), ("FAIL", 7.5, 9))

    def test_last_set_does_not_override_other_sets(self):
        self.logs[0].update(weight=10)
        self.assertEqual([s["weight"] for s in self.targets()], [9, 9, 9])

    def test_success_uses_weight_achieved_by_every_set(self):
        self.ex.update(name="힙 어브덕션", repsRange="12-15")
        for log in self.logs:
            log.update(exercise=self.ex["name"], weight=97.5, targetWeight=38.5,
                       reps=12, targetReps=12)
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(97.5, 13)] * 3)
        self.logs[0]["weight"] = 100
        self.assertEqual([s["weight"] for s in self.targets()], [97.5] * 3)
        for log in self.logs:
            log.update(reps=15, targetReps=15)
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(100, 12)] * 3)
        self.logs[2].update(reps=14, status="FAIL")
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(38.5, 15)] * 3)

    def test_assisted_success_uses_assistance_achieved_by_every_set(self):
        self.ex.update(name="머신 풀업", repsRange="8-10")
        for log, weight in zip(self.logs, [25, 30, 30]):
            log.update(exercise=self.ex["name"], weight=weight, targetWeight=40,
                       reps=9, targetReps=9)
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(30, 10)] * 3)
        for log in self.logs:
            log.update(reps=10, targetReps=10)
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(25, 8)] * 3)
        self.logs[2].update(rpe=9, status="FAIL")
        self.assertEqual([(s["weight"], s["reps"]) for s in self.targets()], [(40, 10)] * 3)

    def test_latest_session_separates_days_names_and_repeated_sessions(self):
        lookup = NS["latest_exercise_logs"]
        for regular, single in [("레그 익스텐션", "싱글 레그 레그 익스텐션"),
                                ("레그 컬", "싱글 레그 라잉 레그 컬")]:
            logs = [{**self.logs[0], "exercise": name, "weight": weight, "day": day}
                    for name, weight, day in [(single, 15, "Day 3"), (regular, 40, "Day 3"),
                                              (single, 80, "Day 1")]]
            self.assertEqual(lookup(logs, 2, single, "Day 3")[0]["weight"], 15)
            self.assertEqual(lookup(logs, 2, regular, "Day 3")[0]["weight"], 40)
        for use_ids in [True, False]:
            logs = [{**log, "status": status, "submissionId": str(i) if use_ids else ""}
                    for i, status in enumerate(["FAIL", "SUCCESS"]) for log in self.logs]
            latest = lookup(logs, 2, self.ex["name"], "Day 2")
            self.assertEqual(len(NS["workout_sessions_from_logs"](logs)), 2)
            self.assertEqual(len(latest), 3)
            self.assertTrue(all(log["status"] == "SUCCESS" for log in latest))
            self.assertEqual(NS["next_progression_sets"](self.ex, latest, self.gym)[0]["reps"], 12)

    def test_empty_sessions_do_not_advance_routine_or_hide_last_performed_session(self):
        performed = [{**log, "submissionId": "performed", "sessionStartedAt": "2026-09-16T09:00:00+09:00",
                      "completed": True, "checked": True}
                     for log in self.logs]
        empty = [{**log, "submissionId": "empty", "sessionStartedAt": "2026-09-16T18:00:00+09:00",
                  "completed": False, "checked": False, "rpe": 0, "status": "FAIL"}
                 for log in self.logs]
        latest = NS["latest_exercise_logs"](performed + empty, 2, self.ex["name"], "Day 2")
        self.assertTrue(all(log["submissionId"] == "performed" for log in latest))
        self.assertEqual(len(NS["workout_sessions_from_logs"](performed + empty)), 1)

        split_three = [{**log, "split": 3, "day": "Day 1"} for log in performed + empty]
        position = NS["routine_position_for_split"](
            {"logs": split_three}, 3, {"baselineLogCount": 0}, 3)
        self.assertEqual(position["completedSessions"], 1)
        self.assertEqual(position["nextRecommendedDay"], "Day 2")

        partial = [{**log, "submissionId": "partial", "completed": index == 0,
                    "checked": index == 0, "rpe": 8 if index == 0 else 0}
                   for index, log in enumerate(self.logs)]
        self.assertEqual(len(NS["workout_sessions_from_logs"](partial)), 1)

    def test_delayed_same_day_save_uses_actual_session_start(self):
        older = [{**log, "submissionId": "older", "status": "FAIL", "reps": 10}
                 for log in self.logs]
        newer = [{**log, "submissionId": "newer", "status": "SUCCESS", "reps": 11}
                 for log in self.logs]
        logs = newer + older
        NS["attach_submission_metadata"](logs, [
            {"id": "older", "startedAt": "2026-09-16T09:00:00+09:00"},
            {"id": "newer", "startedAt": "2026-09-16T18:00:00+09:00"},
        ])
        latest = NS["latest_exercise_logs"](logs, 2, self.ex["name"], "Day 2")
        self.assertTrue(all(log["submissionId"] == "newer" for log in latest))
        self.assertEqual(NS["next_progression_sets"](self.ex, latest, self.gym)[0]["reps"], 12)
        ordered = sorted(enumerate(logs), key=NS["routine_log_order"])
        self.assertEqual([item[1]["submissionId"] for item in ordered[:3]], ["older"] * 3)

    def test_replacement_save_uses_current_slot_not_another_day(self):
        routines = {"2": [
            {"id": "Day 1", "exercises": [{"name": "교체 운동", "repsRange": "15-20", "sets": 3, "rpeTarget": 9}]},
            {"id": "Day 3", "exercises": [{"name": "원래 운동", "repsRange": "6-8", "sets": 3, "rpeTarget": 7}]}]}
        defs = NS["workout_exercise_lookup"](routines, 2, "Day 3",
                [{"originalExercise": "원래 운동", "exercise": "교체 운동"}])
        self.assertEqual(defs["교체 운동"]["repsRange"], "6-8")
        raw = {**self.logs[0], "exercise": "교체 운동", "reps": 6, "targetReps": 6, "rpe": 7, "targetRpe": 7}
        saved = NS["normalize_logs"]([raw], 2, 1, "Day 3", defs)[0]
        self.assertEqual((saved["targetReps"], saved["status"]), (6, "SUCCESS"))

    def test_choice_range_adjustment_does_not_increment_twice(self):
        ex = {"name": "교체 운동", "sets": 3, "repsRange": "8-10", "rpeTarget": 8}
        choice = {"mode": "on", "weight": 20, "reps": 6, "requiredSets": 3, "rpeTarget": 8}
        logs = [{"exercise": ex["name"], "setNo": set_no, "weight": 20, "reps": 6,
                 "rpe": 8, "completed": True, "progressionChoice": choice}
                for set_no in (1, 2, 3)]
        result = NS["next_progression_sets"](ex, logs, self.gym)
        self.assertEqual([item["reps"] for item in result], [8, 8, 8])

    def test_duplicate_exercises_rejected_but_distinct_names_allowed(self):
        check = NS["duplicate_exercise_sets"]
        self.assertFalse(check(self.logs))
        self.assertTrue(check(self.logs + self.logs))
        self.assertFalse(check(self.logs + [{**log, "exercise": "다른 운동"} for log in self.logs]))

    def test_missing_sets_do_not_progress(self):
        result = NS["next_progression_sets"](self.ex, self.logs[:2], self.gym)
        self.assertEqual([s["reps"] for s in result], [11, 11, 11])

    def test_optional_set_never_changes_base_set_result(self):
        choice = {"mode": "on", "originalWeight": 9, "originalReps": 11,
                  "weight": 9, "reps": 11, "requiredSets": 3, "rpeTarget": 8}
        for log in self.logs:
            log.update(completed=True, progressionChoice=choice)
        extra = {**self.logs[-1], "setNo": 4, "reps": 1, "rpe": 10,
                 "completed": False, "status": "FAIL"}
        result = NS["next_progression_sets"](self.ex, self.logs + [extra], self.gym)
        self.assertEqual([(item["weight"], item["reps"]) for item in result], [(9, 12)] * 3)

        failed = copy.deepcopy(self.logs)
        failed[-1].update(reps=5, status="FAIL")
        result = NS["next_progression_sets"](self.ex, failed + [{**extra, "completed": True}], self.gym)
        self.assertEqual([(item["weight"], item["reps"]) for item in result], [(9, 11)] * 3)

    def test_missing_base_set_cannot_be_replaced_by_optional_set(self):
        choice = {"mode": "on", "originalWeight": 9, "originalReps": 11,
                  "weight": 9, "reps": 11, "requiredSets": 3, "rpeTarget": 8}
        logs = [{**self.logs[0], "setNo": set_no, "completed": True,
                 "progressionChoice": choice} for set_no in (1, 2, 4)]
        result = NS["next_progression_sets"](self.ex, logs, self.gym)
        self.assertEqual([(item["weight"], item["reps"]) for item in result], [(9, 11)] * 3)
        report = NS["evaluate_and_update"](
            {"oneRms": {}, "gyms": [self.gym], "logs": []}, logs, 2, 1, "Day 2",
            {"2": [{"id": "Day 2", "exercises": [self.ex]}]}, {self.ex["name"]: self.ex}
        )
        self.assertEqual(report["status"], "FAIL")

    def test_barbell_uses_paired_plates(self):
        self.assertEqual(NS["progression_target_weight"]("플랫 바벨 벤치프레스", 100,
                                                        {"availablePlates": [5, 10]}), 110)

    def test_assistance_decreases_and_zero_is_valid(self):
        for name in ("머신 딥스", "머신 풀업"):
            self.assertEqual(NS["progression_target_weight"](name, 40, self.gym), 35)
            self.assertEqual(NS["progression_target_weight"](name, 2.5, self.gym), 0)
            self.assertTrue(NS["weight_meets_target"]({"exercise": name, "weight": 0, "targetWeight": 0}))

    def test_routine_keeps_failure_inputs_and_does_not_mutate_source(self):
        self.logs[2].update(weight=7.5, status="FAIL")
        state = {"oneRms": {}, "gyms": [self.gym], "logs": self.logs}
        routine = {"2": [{"id": "Day 2", "exercises": [self.ex]}]}
        ex = NS["apply_progression"](routine, state)["2"][0]["exercises"][0]
        self.assertEqual(ex["targetWeight"], 9)
        self.assertEqual(ex["progressionSets"][2]["weight"], 9)
        self.assertNotIn("progressionSets", self.ex)

    def test_version_baseline_excludes_previous_program_from_progression(self):
        ex = {"name": "플랫 바벨 벤치프레스", "sets": 3, "repsRange": "6-8",
              "rpeTarget": 8, "defaultWeight": 85}
        old_logs = []
        for set_no, reps in enumerate([5, 5, 4], 1):
            old_logs.append({"date": "2026-11-05", "split": 2, "week": 12, "day": "Day 2",
                             "exercise": ex["name"], "setNo": set_no, "weight": 85,
                             "targetWeight": 85, "reps": reps, "targetReps": 5,
                             "rpe": 7 if set_no < 3 else 8,
                             "status": "SUCCESS" if set_no < 3 else "FAIL"})
        state = {"oneRms": {}, "gyms": [self.gym], "logs": old_logs}
        routine = {"2": [{"id": "Day 2", "exercises": [ex]}]}
        progress = {"2": {"baselineLogCount": len(old_logs)}}

        generated = NS["apply_progression"](routine, state, progress)["2"][0]["exercises"][0]
        self.assertEqual((generated["targetWeight"], generated["targetReps"]), (85, 6))
        self.assertIsNone(generated["previousLog"])
        self.assertEqual(generated["previousSets"], [])

        for set_no, reps in enumerate([6, 6, 5], 1):
            state["logs"].append({"date": "2026-11-12", "split": 2, "week": 1, "day": "Day 2",
                                  "exercise": ex["name"], "setNo": set_no, "weight": 85,
                                  "targetWeight": 85, "reps": reps, "targetReps": 6,
                                  "rpe": 8, "status": "SUCCESS" if set_no < 3 else "FAIL"})
        generated = NS["apply_progression"](routine, state, progress)["2"][0]["exercises"][0]
        self.assertEqual([(item["weight"], item["reps"]) for item in generated["progressionSets"]],
                         [(85, 6)] * 3)
        self.assertEqual(generated["previousLog"]["date"], "2026-11-12")

    def test_version_baseline_slices_append_order_before_week_sort(self):
        old = {"date": "2026-11-10", "split": 2, "week": 12, "day": "Day 4",
               "exercise": "이전 버전", "setNo": 1}
        current = {"date": "2026-11-10", "split": 2, "week": 1, "day": "Day 1",
                   "exercise": "현재 버전", "setNo": 1}
        other_split = {"date": "2026-11-10", "split": 5, "week": 1, "day": "Day 1",
                       "exercise": "다른 분할", "setNo": 1}
        logs, baseline = NS["split_logs_since_baseline"](
            {"logs": [other_split, old, current]}, 2, 1
        )
        self.assertEqual(baseline, 1)
        self.assertEqual([log["exercise"] for log in logs], ["현재 버전"])

    def test_two_day_cycle_not_schedule_baseline_controls_progression(self):
        old = [{**self.logs[0], "setNo": set_no, "cycleId": "v1-a"} for set_no in range(1, 4)]
        state = {"logs": old}
        entry = {"version": "ver.1", "baselineLogCount": 3, "activeCycleId": "v1-a",
                 "versionCycles": [{"id": "v1-a", "version": "ver.1", "startLogCount": 0}]}
        selected = NS["progression_logs_for_entry"](state, 2, entry)
        self.assertEqual(len(selected), 3)

    def test_two_day_cycles_restore_each_versions_own_history(self):
        logs = [
            {**self.logs[0], "setNo": 1, "cycleId": "v1-a", "routineVersion": "ver.1"},
            {**self.logs[0], "setNo": 1, "cycleId": "v2-a", "routineVersion": "ver.2", "weight": 20},
        ]
        cycles = [{"id": "v1-a", "version": "ver.1", "startLogCount": 0},
                  {"id": "v2-a", "version": "ver.2", "startLogCount": 1}]
        v1 = {"version": "ver.1", "activeCycleId": "v1-a", "versionCycles": cycles}
        v2 = {"version": "ver.2", "activeCycleId": "v2-a", "versionCycles": cycles}
        self.assertEqual([log["weight"] for log in NS["progression_logs_for_entry"]({"logs": logs}, 2, v1)], [9])
        self.assertEqual([log["weight"] for log in NS["progression_logs_for_entry"]({"logs": logs}, 2, v2)], [20])

        legacy_choice_logs = [{**self.logs[0], "setNo": set_no, "cycleId": "", "routineVersion": ""}
                              for set_no in range(1, 4)]
        legacy_v1 = {"version": "ver.1", "activeCycleId": "v1-a",
                     "versionCycles": [{"id": "v1-a", "version": "ver.1", "startLogCount": 0}]}
        inferred = NS["progression_logs_for_entry"]({"logs": legacy_choice_logs}, 2, legacy_v1)
        self.assertEqual(len(inferred), 3)
        self.assertTrue(all(log["cycleId"] == "v1-a" and log["routineVersion"] == "ver.1"
                            for log in inferred))

    def test_two_day_schedule_counts_only_active_cycle_sessions(self):
        def session(submission_id, cycle_id, version, date, day):
            return [{"date": date, "split": 2, "week": 1, "day": day,
                     "exercise": "플랫 바벨 벤치프레스", "setNo": set_no,
                     "submissionId": submission_id, "cycleId": cycle_id,
                     "routineVersion": version, "rpe": 8, "status": "SUCCESS",
                     "completed": True, "checked": True} for set_no in range(1, 4)]

        logs = (session("v1-first", "v1-a", "ver.1", "2026-11-01", "Day 1")
                + session("v2-first", "v2-a", "ver.2", "2026-11-08", "Day 1")
                + session("v1-late", "v1-a", "ver.1", "2026-11-09", "Day 2"))
        cycles = [{"id": "v1-a", "version": "ver.1", "startLogCount": 0},
                  {"id": "v2-a", "version": "ver.2", "startLogCount": 3}]
        v2 = {"version": "ver.2", "baselineLogCount": 3, "activeCycleId": "v2-a",
              "versionCycles": cycles}
        v1 = {"version": "ver.1", "baselineLogCount": 3, "activeCycleId": "v1-a",
              "versionCycles": cycles}

        current = NS["routine_position_for_split"]({"logs": logs}, 2, v2, 4)
        restored = NS["routine_position_for_split"]({"logs": logs}, 2, v1, 4)
        self.assertEqual((current["completedSessions"], current["programDay"],
                          current["nextRecommendedDay"]), (1, 2, "Day 2"))
        self.assertEqual((restored["completedSessions"], restored["programDay"],
                          restored["nextRecommendedDay"]), (2, 3, "Day 3"))

    def test_missing_progression_choice_metadata_freezes_target(self):
        logs = copy.deepcopy(self.logs)
        for log in logs:
            log.update(reps=11, completed=True, progressionChoiceMissing=True)
        result = NS["next_progression_sets"](self.ex, logs, self.gym)
        self.assertEqual([(item["weight"], item["reps"]) for item in result], [(9, 11)] * 3)
        state = {"oneRms": {}, "gyms": [self.gym], "logs": logs}
        routine = {"2": [{"id": "Day 2", "exercises": [self.ex]}]}
        entry = {"version": "ver.1", "activeCycleId": "v1-a",
                 "versionCycles": [{"id": "v1-a", "version": "ver.1", "startLogCount": 0}]}
        generated = NS["apply_progression"](routine, state, {"2": entry})["2"][0]["exercises"][0]
        self.assertEqual(generated["progressionWarning"], "과부하 기준 연결 확인 필요")

    def test_every_routine_exercise_keeps_weight_during_reps_progression(self):
        routines = json.loads((ROOT / "data/routines.json").read_text(encoding="utf-8-sig"))
        versions = json.loads((ROOT / "data/two_day_versions.json").read_text(encoding="utf-8-sig"))
        for days in [*routines.values(), *versions.values()]:
            for day in days:
                for ex in day["exercises"]:
                    lo, hi = NS["parse_reps_range"](ex.get("repsRange"))
                    if lo == hi:
                        continue
                    logs = [{**self.logs[0], "exercise": ex["name"], "setNo": i,
                             "reps": lo, "targetReps": lo, "rpe": ex["rpeTarget"]}
                            for i in range(1, ex["sets"] + 1)]
                    targets = NS["next_progression_sets"](ex, logs, self.gym)
                    with self.subTest(name=ex["name"], day=day["id"]):
                        self.assertTrue(all(s["weight"] == 9 and s["reps"] == lo + 1 for s in targets))


if __name__ == "__main__":
    unittest.main()
