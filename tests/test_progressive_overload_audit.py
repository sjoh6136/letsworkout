import copy
import unittest

from test_progression import NS, DEFS


def make_logs(name, weight, reps, sets=3, rpe=8, date="2026-09-16", status="SUCCESS",
              target_weight=None, target_reps=None, day="Day 2", split=2):
    return [dict(exercise=name, split=split, week=1, day=day, date=date, setNo=i,
                 weight=weight,
                 targetWeight=weight if target_weight is None else target_weight,
                 reps=reps, targetReps=reps if target_reps is None else target_reps,
                 rpe=rpe, status=status) for i in range(1, sets + 1)]


class ProgressiveOverloadAuditTests(unittest.TestCase):
    ALIASES = {
        "바벨 로우 (Bent-over Row)": "바벨 로우",
        "불가리안 스플릿 스쿼트 (BSS)": "불가리안 스플릿 스쿼트",
        "랫 풀 다운": "랫 풀다운",
        "오버헤드 프레스 (OHP - 바벨)": "오버헤드 프레스 (바벨)",
        "백 스쿼트 (바벨)": "백 스쿼트",
        "레그 프레스 (머신)": "레그 프레스",
        "페이스 풀 (케이블)": "페이스 풀",
        "암 풀 다운 (케이블)": "암 풀다운",
    }

    def test_aliases_normalize_to_representative_names(self):
        self.assertEqual(DEFS.get("aliases"), self.ALIASES)
        for alias, canonical in self.ALIASES.items():
            self.assertEqual(NS["canonical_exercise_name"](alias), canonical)
            self.assertEqual(NS["canonical_exercise_name"](canonical), canonical)
            self.assertTrue(NS["exercise_equipment_profile"](alias))
            self.assertTrue(NS["exercise_equipment_profile"](canonical))

    def test_latest_exercise_logs_matches_alias_without_rewriting_logs(self):
        logs = make_logs("랫 풀 다운", 50, 10, day="Day 1")
        found = NS["latest_exercise_logs"](logs, 2, "랫 풀다운", "Day 1")
        self.assertEqual(len(found), 3)
        self.assertTrue(all(log["exercise"] == "랫 풀 다운" for log in found))
        reverse = NS["latest_exercise_logs"](make_logs("백 스쿼트 (바벨)", 100, 5), 2, "백 스쿼트", "Day 2")
        self.assertEqual(len(reverse), 3)
        self.assertEqual(reverse[0]["weight"], 100)

    def test_grip_variants_are_never_merged_with_plain_name(self):
        for variant, plain in [
            ("랫 풀 다운 (와이드 그립)", "랫 풀다운"),
            ("와이드 그립 랫 풀다운", "랫 풀다운"),
            ("시티드 케이블 로우 (패러럴 그립)", "시티드 케이블 로우"),
        ]:
            self.assertEqual(NS["canonical_exercise_name"](variant), variant)
            logs = make_logs(variant, 40, 10, day="Day 1")
            self.assertEqual(NS["latest_exercise_logs"](logs, 2, plain, "Day 1"), [])
            self.assertEqual(NS["latest_exercise_logs"](logs, 2, variant, "Day 1")[0]["exercise"], variant)

    def test_top_of_range_success_adds_weight_and_reason(self):
        ex = {"name": "백 스쿼트", "sets": 3, "repsRange": "5-8", "rpeTarget": 8}
        gym = {"availablePlates": [1.25, 2.5], "barbellWeight": 20}
        targets = NS["next_progression_sets"](ex, make_logs("백 스쿼트", 100, 8), gym)
        self.assertEqual([(t["weight"], t["reps"]) for t in targets], [(105, 5)] * 3)
        self.assertTrue(all("증량" in t["progressionReason"] for t in targets))

    def test_within_range_success_keeps_weight_and_adds_rep(self):
        ex = {"name": "백 스쿼트", "sets": 3, "repsRange": "5-8", "rpeTarget": 8}
        gym = {"availablePlates": [1.25, 2.5], "barbellWeight": 20}
        targets = NS["next_progression_sets"](ex, make_logs("백 스쿼트", 100, 6), gym)
        self.assertEqual([(t["weight"], t["reps"]) for t in targets], [(100, 7)] * 3)
        self.assertTrue(all("반복 +1" in t["progressionReason"] for t in targets))

    def test_failed_rpe_keeps_target_with_reason(self):
        ex = {"name": "백 스쿼트", "sets": 3, "repsRange": "5-8", "rpeTarget": 8}
        gym = {"availablePlates": [1.25, 2.5], "barbellWeight": 20}
        logs = make_logs("백 스쿼트", 100, 8, rpe=9, target_reps=8)
        targets = NS["next_progression_sets"](ex, logs, gym)
        self.assertEqual([(t["weight"], t["reps"]) for t in targets], [(100, 8)] * 3)
        self.assertTrue(all("목표 유지" in t["progressionReason"] for t in targets))

    def test_assisted_machine_decreases_assistance_with_reason(self):
        ex = {"name": "머신 풀업", "sets": 3, "repsRange": "8-10", "rpeTarget": 8}
        targets = NS["next_progression_sets"](ex, make_logs("머신 풀업", 40, 10), {})
        self.assertEqual([(t["weight"], t["reps"]) for t in targets], [(35, 8)] * 3)
        self.assertTrue(all("보조 감소" in t["progressionReason"] for t in targets))

    def test_dumbbell_isolation_jump_guard_extends_rep_ceiling(self):
        ex = {"name": "덤벨 사이드 레터럴 레이즈", "sets": 3, "repsRange": "10-12", "rpeTarget": 8}
        gym = {"dumbbellInterval": 2}
        # Existing contract: the raw next dumbbell step is still 4kg for 2kg.
        self.assertEqual(NS["progression_target_weight"](ex["name"], 2, gym), 4)
        targets = NS["next_progression_sets"](ex, make_logs(ex["name"], 2, 12), gym)
        self.assertEqual([(t["weight"], t["reps"]) for t in targets], [(2, 13)] * 3)
        self.assertTrue(all("반복 상한 12→15회" in t["progressionReason"] for t in targets))
        # After reaching the extended ceiling (15 reps), the 2kg -> 4kg jump runs.
        targets = NS["next_progression_sets"](ex, make_logs(ex["name"], 2, 15), gym)
        self.assertEqual([(t["weight"], t["reps"]) for t in targets], [(4, 10)] * 3)
        self.assertTrue(all("반복 상한 15회 달성" in t["progressionReason"] for t in targets))
        # The guard also applies to an explicit session choice at the top of range.
        choice = {"mode": "on", "weight": 2, "reps": 12, "originalWeight": 2,
                  "originalReps": 12, "requiredSets": 3, "rpeTarget": 8}
        logs = make_logs(ex["name"], 2, 12, status="FAIL")
        for log in logs:
            log.update(completed=True, progressionChoice=copy.deepcopy(choice))
        targets = NS["next_progression_sets"](ex, logs, gym)
        self.assertEqual([(t["weight"], t["reps"]) for t in targets], [(2, 13)] * 3)

    def test_dumbbell_compound_is_not_guarded(self):
        ex = {"name": "덤벨 벤치프레스", "sets": 3, "repsRange": "8-12", "rpeTarget": 8}
        gym = {"dumbbellInterval": 2}
        targets = NS["next_progression_sets"](ex, make_logs(ex["name"], 10, 12), gym)
        self.assertEqual([(t["weight"], t["reps"]) for t in targets], [(12, 8)] * 3)

    def test_two_week_gap_proposes_return_weight_without_forced_deload(self):
        ex = {"name": "플랫 바벨 벤치프레스", "sets": 3, "repsRange": "6-8",
              "rpeTarget": 8, "defaultWeight": 85}
        gym = {"availablePlates": [2.5, 5], "barbellWeight": 20}
        routine = {"2": [{"id": "Day 2", "exercises": [copy.deepcopy(ex)]}]}
        logs = make_logs(ex["name"], 80, 8, date="2026-09-02")
        state = {"oneRms": {}, "gyms": [gym], "logs": logs}
        generated = NS["apply_progression"](routine, state)["2"][0]["exercises"][0]
        self.assertEqual(generated["progressionGapDays"], 15)
        self.assertEqual(generated["progressionReturnSuggestion"]["gapDays"], 15)
        self.assertEqual(generated["progressionReturnSuggestion"]["suggestedWeight"], 70)
        self.assertIn("15일 공백", generated["progressionReason"])
        self.assertIn("90%(70kg)", generated["progressionReason"])
        # No automatic deload: the normal progression target is still presented.
        self.assertEqual((generated["targetWeight"], generated["targetReps"]), (85, 6))

        recent = copy.deepcopy(logs)
        for log in recent:
            log["date"] = "2026-09-05"
        generated = NS["apply_progression"](
            routine, {"oneRms": {}, "gyms": [gym], "logs": recent})["2"][0]["exercises"][0]
        self.assertNotIn("progressionGapDays", generated)
        self.assertNotIn("progressionReturnSuggestion", generated)
        self.assertNotIn("공백", generated["progressionReason"])

    def test_apply_progression_exposes_reason_and_uses_alias_history(self):
        ex = {"name": "랫 풀다운", "sets": 3, "repsRange": "8-12", "rpeTarget": 8}
        routine = {"2": [{"id": "Day 2", "exercises": [ex]}]}
        logs = make_logs("랫 풀 다운", 40, 12, date="2026-09-16")
        state = {"oneRms": {}, "gyms": [{"dumbbellInterval": 2}], "logs": logs}
        generated = NS["apply_progression"](routine, state)["2"][0]["exercises"][0]
        self.assertEqual(generated["progressionSets"][0]["setNo"], 1)
        self.assertEqual((generated["targetWeight"], generated["targetReps"]), (45, 8))
        self.assertIn("증량", generated["progressionReason"])
        for item in generated["progressionSets"]:
            for field in ("setNo", "weight", "reps", "targetWeight", "targetReps", "rpe",
                          "progressionReason"):
                self.assertIn(field, item)
        # Existing log rows are untouched by alias lookup.
        self.assertTrue(all(log["exercise"] == "랫 풀 다운" for log in state["logs"]))


if __name__ == "__main__":
    unittest.main()
