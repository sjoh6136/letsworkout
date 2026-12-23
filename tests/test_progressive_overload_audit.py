import copy
import unittest

from test_progression import NS, DEFS


def make_logs(name, weight, reps, rpe=8, target_reps=None, day="Day 2"):
    return [dict(exercise=name, split=2, week=1, day=day, date="2026-09-16", setNo=i,
                 weight=weight, targetWeight=weight, reps=reps,
                 targetReps=reps if target_reps is None else target_reps,
                 rpe=rpe, status="SUCCESS") for i in range(1, 4)]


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

    def test_aliases_and_grip_isolation(self):
        self.assertEqual(DEFS.get("aliases"), self.ALIASES)
        for alias, canonical in self.ALIASES.items():
            self.assertEqual(NS["canonical_exercise_name"](alias), canonical)
        for variant, plain in [("랫 풀 다운 (와이드 그립)", "랫 풀다운"),
                               ("시티드 케이블 로우 (패러럴 그립)", "시티드 케이블 로우")]:
            self.assertEqual(NS["canonical_exercise_name"](variant), variant)
            self.assertEqual(NS["latest_exercise_logs"](make_logs(variant, 40, 10), 2, plain, "Day 2"), [])

    def test_alias_history_does_not_rewrite_logs(self):
        logs = make_logs("랫 풀 다운", 50, 10, day="Day 1")
        self.assertEqual(len(NS["latest_exercise_logs"](logs, 2, "랫 풀다운", "Day 1")), 3)
        self.assertTrue(all(log["exercise"] == "랫 풀 다운" for log in logs))

    def test_standard_progression_reasons(self):
        ex = {"name": "백 스쿼트", "sets": 3, "repsRange": "5-8", "rpeTarget": 8}
        gym = {"availablePlates": [1.25, 2.5], "barbellWeight": 20}
        top = NS["next_progression_sets"](ex, make_logs(ex["name"], 100, 8), gym)
        self.assertEqual([(x["weight"], x["reps"]) for x in top], [(105, 5)] * 3)
        self.assertIn("증량", top[0]["progressionReason"])
        within = NS["next_progression_sets"](ex, make_logs(ex["name"], 100, 6), gym)
        self.assertEqual([(x["weight"], x["reps"]) for x in within], [(100, 7)] * 3)
        failed = NS["next_progression_sets"](ex, make_logs(ex["name"], 100, 8, rpe=9), gym)
        self.assertEqual([(x["weight"], x["reps"]) for x in failed], [(100, 8)] * 3)

    def test_dumbbell_jump_never_extends_routine_range(self):
        ex = {"name": "덤벨 사이드 레터럴 레이즈", "sets": 3,
              "repsRange": "10-12", "rpeTarget": 8}
        targets = NS["next_progression_sets"](ex, make_logs(ex["name"], 2, 12), {"dumbbellInterval": 2})
        self.assertEqual([(x["weight"], x["reps"]) for x in targets], [(4, 10)] * 3)
        choice = {"mode": "on", "weight": 2, "reps": 13, "originalWeight": 2,
                  "originalReps": 12, "requiredSets": 3, "rpeTarget": 8}
        logs = make_logs(ex["name"], 2, 13)
        for log in logs:
            log.update(completed=True, progressionChoice=copy.deepcopy(choice))
        targets = NS["next_progression_sets"](ex, logs, {"dumbbellInterval": 2})
        self.assertEqual([(x["weight"], x["reps"]) for x in targets], [(2, 12)] * 3)

    def test_assisted_zero_floor_holds_routine_top(self):
        for name in ("머신 딥스", "머신 풀업"):
            ex = {"name": name, "sets": 3, "repsRange": "8-12", "rpeTarget": 8}
            targets = NS["next_progression_sets"](ex, make_logs(name, 0, 12), {})
            self.assertEqual([(x["weight"], x["reps"]) for x in targets], [(0, 12)] * 3)
            self.assertIn("루틴 상한 12회 유지", targets[0]["progressionReason"])

    def test_apply_progression_exposes_reason_and_alias_history(self):
        ex = {"name": "랫 풀다운", "sets": 3, "repsRange": "8-12", "rpeTarget": 8}
        routine = {"2": [{"id": "Day 2", "exercises": [ex]}]}
        state = {"oneRms": {}, "gyms": [{}], "logs": make_logs("랫 풀 다운", 40, 12)}
        generated = NS["apply_progression"](routine, state)["2"][0]["exercises"][0]
        self.assertEqual((generated["targetWeight"], generated["targetReps"]), (45, 8))
        self.assertIn("증량", generated["progressionReason"])


if __name__ == "__main__":
    unittest.main()
