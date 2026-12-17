import ast
import copy
import json
import re
import runpy
import sys
import threading
import types
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ast.parse((ROOT / "serve.py").read_text(encoding="utf-8-sig"))
store_class = next(n for n in SOURCE.body if isinstance(n, ast.ClassDef) and n.name == "GoogleSheetsStore")
selected = [n for n in store_class.body if isinstance(n, ast.Assign) or
            isinstance(n, ast.FunctionDef) and n.name in {"worksheet", "ensure_shared_workout_tabs", "ensure_user_tabs", "sheet_actor",
                                                          "replace_actor_rows", "parse_log_row", "load_replacements",
                                                          "load_submissions", "load_submission_ids"}]
namespace = {"normalize_username": lambda name: str(name).lower(),
             "as_int": lambda value, default=0: int(value) if str(value).strip() else default,
             "sheet_int": lambda value, default=0: int(value) if str(value).strip() else default,
             "sheet_float": lambda value, default=0: float(value) if str(value).strip() else default,
             "row_cells": lambda values: {"values": [
                 {"userEnteredValue": {"stringValue": str(value)}} for value in values
             ]},
             "re": re}
exec(compile(ast.fix_missing_locations(ast.Module(body=[ast.ClassDef(name="Store", bases=[], keywords=[], body=selected, decorator_list=[])], type_ignores=[])), "store", "exec"), namespace)

class SavePathsTests(unittest.TestCase):
    def test_workout_finish_rejects_zero_performed_sets_before_persistence(self):
        source_text = (ROOT / "serve.py").read_text(encoding="utf-8-sig")
        node = next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef) and n.name == "workout_finish")
        route_source = ast.get_source_segment(source_text, node)
        self.assertIn("if not any(log_performed(log) for log in raw_logs)", route_source)
        self.assertIn('"retryable": False', route_source)

    def test_workout_keepalive_extends_live_cache_and_warms_missing_cache(self):
        touch_node = next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef)
                          and n.name == "touch_state_cache")
        clock = [100.0]
        ns = {"STATE_CACHE_SECONDS": 60, "_STATE_CACHE": {},
              "state_cache_key": lambda username="": username or "shared",
              "time": types.SimpleNamespace(time=lambda: clock[0])}
        exec(compile(ast.Module(body=[touch_node], type_ignores=[]), "cache-touch", "exec"), ns)
        ns["_STATE_CACHE"]["alice"] = {"state": {}, "expires_at": 120.0}
        self.assertTrue(ns["touch_state_cache"]("alice"))
        self.assertEqual(ns["_STATE_CACHE"]["alice"]["expires_at"], 160.0)
        ns["_STATE_CACHE"]["alice"]["expires_at"] = 99.0
        self.assertFalse(ns["touch_state_cache"]("alice"))

        route_node = copy.deepcopy(next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef)
                                        and n.name == "workout_keepalive"))
        route_node.decorator_list = []
        warmed = []
        route_ns = {
            "current_request_username": lambda: "alice",
            "current_request_user_id": lambda: "user-1",
            "touch_state_cache": lambda username: False,
            "load_state": lambda **kwargs: warmed.append(kwargs),
        }
        exec(compile(ast.Module(body=[route_node], type_ignores=[]), "keepalive-route", "exec"), route_ns)
        self.assertEqual(route_ns["workout_keepalive"](), ("", 204))
        self.assertEqual(warmed, [{"force_refresh": True, "username": "alice", "user_id": "user-1"}])
        route_ns["touch_state_cache"] = lambda username: True
        route_ns["workout_keepalive"]()
        self.assertEqual(len(warmed), 1)

    def test_existing_routine_progress_sheet_expands_before_new_columns(self):
        class Worksheet:
            row_count = 100
            col_count = 7
            def __init__(self):
                self.resize_calls = []
            def resize(self, **kwargs):
                self.resize_calls.append(kwargs)
                self.row_count = kwargs.get("rows", self.row_count)
                self.col_count = kwargs.get("cols", self.col_count)
        sheet = Worksheet()
        store = namespace["Store"]()
        store._worksheets = {}
        store.spreadsheet = types.SimpleNamespace(worksheet=lambda title: sheet)
        fake_gspread = types.SimpleNamespace(exceptions=types.SimpleNamespace(WorksheetNotFound=LookupError))
        with patch.dict(sys.modules, {"gspread": fake_gspread}):
            self.assertIs(store.worksheet("Routine_Progress", rows=100, cols=9), sheet)
            self.assertEqual(sheet.resize_calls, [{"cols": 9}])
            store.worksheet("Routine_Progress", rows=100, cols=9)
            self.assertEqual(sheet.resize_calls, [{"cols": 9}])

    def test_shared_actor_rows_update_without_clearing_other_users(self):
        rows = [
            ["alice", "A1"],
            ["bob", "B1"],
            ["alice", "A2"],
        ]
        class Sheet:
            id = 42
            def get(self, range_name):
                self.range_name = range_name
                return copy.deepcopy(rows)
            def clear(self):
                raise AssertionError("shared sheet must never be cleared")
        calls = []
        store = namespace["Store"]()
        store.spreadsheet = types.SimpleNamespace(batch_update=lambda body: calls.append(body))
        store.replace_actor_rows(Sheet(), "A2:B", ["Username", "Value"],
                                 [["alice", "updated"]], "alice", 0)

        requests = calls[0]["requests"]
        self.assertEqual([next(iter(request)) for request in requests],
                         ["updateCells", "updateCells"])
        self.assertEqual(requests[0]["updateCells"]["range"]["startRowIndex"], 1)
        self.assertEqual(requests[1]["updateCells"]["range"]["startRowIndex"], 3)
        self.assertEqual(requests[1]["updateCells"]["rows"][0]["values"], [{}, {}])

    def test_shared_actor_rows_append_missing_rows_in_same_batch(self):
        class Sheet:
            id = 43
            def get(self, range_name):
                return [["alice", "A1"], ["bob", "B1"]]
        calls = []
        store = namespace["Store"]()
        store.spreadsheet = types.SimpleNamespace(batch_update=lambda body: calls.append(body))
        store.replace_actor_rows(Sheet(), "A2:B", ["Username", "Value"],
                                 [["alice", "A1-new"], ["alice", "A2-new"]], "alice", 0)
        self.assertEqual([next(iter(request)) for request in calls[0]["requests"]],
                         ["updateCells", "appendCells"])

    def test_legacy_user_id_rows_require_exact_authenticated_user(self):
        store = namespace["Store"]()
        legacy_log = ["2026-10-01", "2", "1", "Day 1", "덤벨 컬", "1",
                      "10", "8", "8", "SUCCESS", "10", "8", "submission", "user_alice"]
        self.assertEqual(store.parse_log_row(legacy_log, "alice", "user_alice")["username"], "alice")
        self.assertIsNone(store.parse_log_row(legacy_log, "bob", "user_bob"))
        self.assertIsNone(store.parse_log_row([*legacy_log[:-1], ""], "bob", "user_bob"))

        replacement_rows = [
            ["2026-10-01", "2", "1", "Day 1", "A", "B", "3", "10", "8", "12", "100", "", "s1", "", "user_alice"],
            ["2026-10-01", "2", "1", "Day 1", "C", "D", "3", "10", "8", "12", "100", "", "s2", "", "user_bob"],
            ["2026-10-01", "2", "1", "Day 1", "E", "F", "3", "10", "8", "12", "100", "", "s3", "", "alice"],
            ["2026-10-01", "2", "1", "Day 1", "G", "H", "3", "10", "8", "12", "100", "", "s4", "", ""],
        ]
        store.ensure_user_tabs = lambda *args: None
        store.worksheet = lambda *args, **kwargs: types.SimpleNamespace(get=lambda *args: replacement_rows)
        loaded = store.load_replacements("alice", "user_alice")
        self.assertEqual([item["submissionId"] for item in loaded], ["s1", "s3"])

    def test_submission_metadata_preserves_session_start_without_log_columns(self):
        rows = [
            ["older", "alice", "2026-12-14", "2", "1", "Day 1", "3",
             "2026-12-14T09:00:00+09:00"],
            ["newer", "bob", "2026-12-14", "2", "1", "Day 1", "3",
             "2026-12-14T18:00:00+09:00"],
        ]
        store = namespace["Store"]()
        store.ensure_user_tabs = lambda *args: None
        store.worksheet = lambda *args, **kwargs: types.SimpleNamespace(get=lambda *args: rows)
        submissions = store.load_submissions("alice")
        self.assertEqual(len(submissions), 1)
        self.assertEqual(submissions[0]["startedAt"], "2026-12-14T09:00:00+09:00")
        self.assertEqual(store.load_submission_ids("alice"), {"older"})

    def test_routine_progress_requires_authoritative_sheet_write(self):
        error_node = next(n for n in SOURCE.body if isinstance(n, ast.ClassDef)
                          and n.name == "RoutineProgressSaveError")
        conflict_node = next(n for n in SOURCE.body if isinstance(n, ast.ClassDef)
                             and n.name == "RoutineProgressConflictError")
        save_node = next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef)
                         and n.name == "save_routine_progress")
        local_writes = []
        class Store:
            connected = True
            def load_routine_progress(self, *args, **kwargs):
                return {}
            def save_routine_progress(self, *args, **kwargs):
                raise OSError("sheet write failed")
        ns = {
            "_ROUTINE_PROGRESS_LOCK": threading.RLock(),
            "copy": copy,
            "normalize_username": lambda value: str(value).lower(),
            "load_json": lambda *args: {"alice": {"2": {"version": "ver.1"}}},
            "normalize_routine_progress": lambda value: copy.deepcopy(value),
            "normalize_split_key": lambda value: str(value),
            "ROUTINE_SPLITS": ("2", "3", "4", "5"),
            "routine_progress_key": lambda *args: "alice",
            "sheets_store": lambda: Store(),
            "save_json": lambda *args: local_writes.append(args),
            "ROUTINE_PROGRESS_FILE": "routine-progress.json",
        }
        exec(compile(ast.Module(body=[error_node, conflict_node, save_node], type_ignores=[]), "progress-save", "exec"), ns)
        with self.assertRaises(ns["RoutineProgressSaveError"]):
            ns["save_routine_progress"]({"2": {"version": "ver.2"}}, "alice", splits=["2"])
        self.assertEqual(local_writes, [])
        Store.connected = False
        with self.assertRaises(ns["RoutineProgressSaveError"]):
            ns["save_routine_progress"]({"2": {"version": "ver.2"}}, "alice", splits=["2"])
        self.assertEqual(local_writes, [])

    def test_routine_progress_preserves_local_other_splits_and_mirror_is_best_effort(self):
        error_node = next(n for n in SOURCE.body if isinstance(n, ast.ClassDef)
                          and n.name == "RoutineProgressSaveError")
        conflict_node = next(n for n in SOURCE.body if isinstance(n, ast.ClassDef)
                             and n.name == "RoutineProgressConflictError")
        save_node = next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef)
                         and n.name == "save_routine_progress")
        captured = []
        class Store:
            connected = True
            def load_routine_progress(self, *args, **kwargs):
                return {"2": {"version": "ver.1", "updatedAt": "sheet-revision"}}
            def save_routine_progress(self, progress, *args, **kwargs):
                captured.append(copy.deepcopy(progress))

        def normalize(progress):
            source = copy.deepcopy(progress or {})
            return {split: {"version": "", **source.get(split, {})}
                    for split in ("2", "3", "4", "5")}

        ns = {
            "_ROUTINE_PROGRESS_LOCK": threading.RLock(), "copy": copy,
            "normalize_username": lambda value: str(value).lower(),
            "load_json": lambda *args: {"alice": {"3": {"version": "local-three", "blockLength": 9,
                                                           "updatedAt": "local-revision"}}},
            "normalize_routine_progress": normalize,
            "normalize_split_key": lambda value: str(value),
            "ROUTINE_SPLITS": ("2", "3", "4", "5"),
            "routine_progress_key": lambda *args: "alice",
            "sheets_store": lambda: Store(),
            "save_json": lambda *args: (_ for _ in ()).throw(OSError("local mirror unavailable")),
            "ROUTINE_PROGRESS_FILE": "routine-progress.json",
            "print": lambda *args, **kwargs: None,
        }
        exec(compile(ast.Module(body=[error_node, conflict_node, save_node], type_ignores=[]),
                     "progress-save", "exec"), ns)
        result = ns["save_routine_progress"](
            {"2": {"version": "ver.2", "updatedAt": "sheet-revision"}},
            "alice", splits=["2"])
        local_three = {"version": "local-three", "blockLength": 9, "updatedAt": "local-revision"}
        self.assertEqual(result["3"], local_three)
        self.assertEqual(captured[0]["3"], local_three)

        ns["save_routine_progress"]({"3": local_three}, "alice", splits=["3"])
        self.assertEqual(captured[1]["3"]["updatedAt"], "")

    def test_routine_progress_api_requires_client_revision(self):
        source_text = (ROOT / "serve.py").read_text(encoding="utf-8-sig")
        payload_node = next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef)
                            and n.name == "routine_progress_payload")
        self.assertIn('"updatedAt": entry.get("updatedAt", "")',
                      ast.get_source_segment(source_text, payload_node))
        for name in ("routine_progress", "two_day_program"):
            node = next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef) and n.name == name)
            route_source = ast.get_source_segment(source_text, node)
            self.assertIn('body.get("expectedUpdatedAt")', route_source)
            self.assertIn('"retryable": False', route_source)

    def routine_progress_store_method(self, revisions=None):
        node = next(n for n in store_class.body if isinstance(n, ast.FunctionDef)
                    and n.name == "save_routine_progress")
        conflict = type("RoutineProgressConflictError", (RuntimeError,), {})
        revisions = iter(revisions or ["2026-12-02T12:00:00.000001+09:00#revision"])

        def normalized(entry, split):
            return {
                "version": "ver.1" if str(split) == "2" else "",
                "blockLength": 12,
                "baselineLogCount": 0,
                "startedAt": "",
                "activeCycleId": "",
                "versionCycles": [],
                **copy.deepcopy(entry or {}),
            }

        ns = {
            "ROUTINE_SPLITS": ("2", "3", "4", "5"),
            "DEFAULT_ROUTINE_PROGRESS_ENTRY": {"blockLength": 12, "baselineLogCount": 0},
            "sheet_int": lambda value, default=0: int(value) if str(value).strip() else default,
            "as_int": lambda value, default=0: int(value) if str(value).strip() else default,
            "normalize_username": lambda value: str(value).strip().lower(),
            "normalize_routine_progress_entry": normalized,
            "RoutineProgressConflictError": conflict,
            "routine_progress_revision": lambda: next(revisions),
            "row_cells": lambda values: {"values": [
                {"userEnteredValue": {"stringValue": str(value)}} for value in values
            ]},
            "json": json,
        }
        exec(compile(ast.Module(body=[node], type_ignores=[]), "progress-store", "exec"), ns)
        return ns["save_routine_progress"], conflict

    @staticmethod
    def routine_progress_store(rows):
        class Sheet:
            id = 77
            def get(self, range_name):
                if range_name != "A2:I":
                    raise AssertionError(range_name)
                return copy.deepcopy(rows)
            def clear(self):
                raise AssertionError("Routine_Progress must never be cleared")

        class Spreadsheet:
            def __init__(self):
                self.calls = []
            def batch_update(self, body):
                self.calls.append(copy.deepcopy(body))
                for request in body["requests"]:
                    if "updateCells" in request:
                        update = request["updateCells"]
                        index = update["range"]["startRowIndex"] - 1
                        rows[index] = [
                            cell["userEnteredValue"].get("stringValue", "")
                            for cell in update["rows"][0]["values"]
                        ]
                    elif "appendCells" in request:
                        rows.extend([
                            [cell["userEnteredValue"].get("stringValue", "")
                             for cell in row["values"]]
                            for row in request["appendCells"]["rows"]
                        ])

        sheet = Sheet()
        spreadsheet = Spreadsheet()
        store = types.SimpleNamespace(
            ROUTINE_PROGRESS_TAB="Routine_Progress",
            ROUTINE_PROGRESS_HEADER=["Username", "Split", "Version", "BlockLength",
                                     "BaselineLogCount", "StartedAt", "UpdatedAt",
                                     "ActiveCycleId", "VersionCyclesJson"],
            spreadsheet=spreadsheet,
            sheet_actor=lambda username="", user_id="": str(username or user_id).lower(),
            ensure_user_tabs=lambda *args: None,
            worksheet=lambda *args, **kwargs: sheet,
        )
        return store, spreadsheet

    def test_routine_progress_updates_only_matching_username_split_row(self):
        method, _ = self.routine_progress_store_method()
        store, spreadsheet = self.routine_progress_store([
            ["alice", "2", "ver.1", "12", "0", "", "old-alice", "cycle-a", "[]"],
            ["bob", "2", "ver.1", "12", "0", "", "old-bob", "cycle-b", "[]"],
        ])
        progress = {"2": {"version": "ver.2", "updatedAt": "old-alice"}}
        method(store, progress, "Alice", splits=["2"])

        self.assertEqual(len(spreadsheet.calls), 1)
        requests = spreadsheet.calls[0]["requests"]
        self.assertEqual(len(requests), 1)
        update = requests[0]["updateCells"]
        self.assertEqual(update["range"]["startRowIndex"], 1)
        self.assertEqual(update["range"]["endRowIndex"], 2)
        self.assertEqual(update["rows"][0]["values"][0]["userEnteredValue"]["stringValue"], "alice")
        self.assertEqual(progress["2"]["updatedAt"],
                         "2026-12-02T12:00:00.000001+09:00#revision")

    def test_routine_progress_update_and_append_share_one_atomic_batch(self):
        method, _ = self.routine_progress_store_method()
        store, spreadsheet = self.routine_progress_store([
            ["alice", "2", "ver.1", "12", "0", "", "old-alice", "cycle-a", "[]"],
            ["bob", "2", "ver.1", "12", "0", "", "old-bob", "cycle-b", "[]"],
        ])
        progress = {
            "2": {"version": "ver.2", "updatedAt": "old-alice"},
            "3": {"blockLength": 10},
        }
        method(store, progress, "alice", splits=["2", "3"])

        self.assertEqual(len(spreadsheet.calls), 1)
        requests = spreadsheet.calls[0]["requests"]
        self.assertEqual([next(iter(request)) for request in requests], ["updateCells", "appendCells"])
        appended = requests[1]["appendCells"]["rows"]
        self.assertEqual(len(appended), 1)
        self.assertEqual(appended[0]["values"][1]["userEnteredValue"]["stringValue"], "3")

    def test_routine_progress_rejects_stale_same_split_save(self):
        method, conflict = self.routine_progress_store_method()
        store, spreadsheet = self.routine_progress_store([
            ["alice", "2", "ver.2", "12", "0", "", "newer", "cycle-a", "[]"],
        ])
        with self.assertRaises(conflict):
            method(store, {"2": {"version": "ver.1", "updatedAt": "older"}},
                   "alice", splits=["2"])
        self.assertEqual(spreadsheet.calls, [])

    def test_routine_progress_first_write_makes_same_snapshot_stale(self):
        method, conflict = self.routine_progress_store_method(["revision-1", "revision-2"])
        store, spreadsheet = self.routine_progress_store([
            ["alice", "2", "ver.1", "12", "0", "", "original", "cycle-a", "[]"],
        ])
        first = {"2": {"version": "ver.2", "updatedAt": "original"}}
        stale = {"2": {"version": "ver.1", "updatedAt": "original"}}
        method(store, first, "alice", splits=["2"])
        with self.assertRaises(conflict):
            method(store, stale, "alice", splits=["2"])
        self.assertEqual(len(spreadsheet.calls), 1)

    def test_routine_progress_revision_is_unique_under_same_clock(self):
        node = next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef)
                    and n.name == "routine_progress_revision")
        tokens = iter(["aaaaaaaa", "bbbbbbbb"])
        ns = {
            "now_dt": lambda: datetime(2026, 12, 2, 12, 0, tzinfo=timezone.utc),
            "secrets": types.SimpleNamespace(token_hex=lambda size: next(tokens)),
        }
        exec(compile(ast.Module(body=[node], type_ignores=[]), "progress-revision", "exec"), ns)
        first = ns["routine_progress_revision"]()
        second = ns["routine_progress_revision"]()
        self.assertNotEqual(first, second)
        self.assertTrue(first.startswith("2026-12-02T12:00:00.000000+00:00#"))

    def test_weekly_statistics_exclude_previous_cycle_and_other_splits(self):
        ns=runpy.run_path(str(ROOT / "tests/test_progression.py"))["NS"]
        ns.update(sheets_connected=lambda:True,target_muscle=lambda name:"팔")
        exec(compile(ast.Module(body=[n for n in SOURCE.body if isinstance(n,ast.FunctionDef)
                         and n.name in {"evaluate_and_update","format_weight"}],type_ignores=[]),"stats","exec"),ns)
        ex=dict(name="덤벨 컬",sets=3,repsRange="8-12",rpeTarget=8)
        row=dict(exercise=ex["name"],split=2,week=1,day="Day 1",date="2026-11-02",
                 setNo=1,weight=10,reps=8,rpe=8,status="FAIL",targetWeight=10,targetReps=10)
        old=[dict(row) for _ in range(12)]
        other=[dict(row,split=3) for _ in range(4)]
        current=[dict(row) for _ in range(3)]
        state={"logs":old+other+current,"gyms":[]}
        result=ns["evaluate_and_update"](state,current,2,1,"Day 1",{"2":[]},{ex["name"]:ex},12)
        self.assertEqual(result["weeklyMuscleSets"]["팔"],6)
        state["logs"]=old+other
        result=ns["evaluate_and_update"](state,current,2,1,"Day 1",{"2":[]},{ex["name"]:ex},12)
        self.assertEqual(result["weeklyMuscleSets"]["팔"],3)
        result=ns["evaluate_and_update"](state,current,2,1,"Day 1",{"2":[]},{ex["name"]:ex},0)
        self.assertEqual(result["weeklyMuscleSets"]["팔"],15)

    def test_public_registration_validates_and_rejects_reserved_username(self):
        import re
        from types import SimpleNamespace
        node=copy.deepcopy(next(n for n in SOURCE.body if isinstance(n,ast.FunctionDef) and n.name=="auth_register"))
        node.decorator_list=[]
        class Lock:
            def __enter__(self): return self
            def __exit__(self, *args): return False
        auth_state={"users":[]}
        appended=[]
        ns=dict(
            re=re, request=None, _AUTH_REGISTRATION_LOCK=Lock(),
            load_auth_state=lambda:copy.deepcopy(auth_state),
            normalize_username=lambda x:re.sub(r"\s+","",str(x)).lower(),
            jsonify=lambda x:x, REQUIRE_SHEETS_FOR_FINISH=True,
            sheets_store=lambda:SimpleNamespace(connected=True),
            hash_password=lambda password:("salt","hash"),
            normalize_user=lambda user:user,
            secrets=SimpleNamespace(token_hex=lambda size:"random-user-id"),
            AUTH_PASSWORD_ITERATIONS=200000, now_iso=lambda:"2026-11-30T12:00:00+09:00",
            create_session_for_user=lambda user:("token",{"username":user["username"]}),
            append_auth_user_and_session=lambda state,user,session:appended.append((user,session)),
            public_user=lambda user:{"id":user["id"],"username":user["username"]},
            make_response=lambda body:body,
            attach_session_cookie=lambda response,token:(response,token),
        )
        exec(compile(ast.Module(body=[node],type_ignores=[]),"register","exec"),ns)
        for username in ["1234","abc123","한글","ab_cd","a b","a","a"*33]:
            ns["request"]=SimpleNamespace(get_json=lambda u=username,**kw:dict(username=u,password="testpass"))
            self.assertEqual(ns["auth_register"]()[1],400)
        ns["request"]=SimpleNamespace(get_json=lambda **kw:dict(username="alice",password="short"))
        self.assertEqual(ns["auth_register"]()[1],400)
        ns["request"]=SimpleNamespace(get_json=lambda **kw:dict(username="alice",password="x"*129))
        self.assertEqual(ns["auth_register"]()[1],400)

        auth_state["users"]=[{"username":"sjoh","active":False}]
        ns["request"]=SimpleNamespace(get_json=lambda **kw:dict(username="SJOH",password="testpass"))
        duplicate=ns["auth_register"]()
        self.assertEqual(duplicate[1],409)
        self.assertEqual(appended,[])

        auth_state["users"]=[{"username":"sjoh","active":True}]
        ns["request"]=SimpleNamespace(get_json=lambda **kw:dict(username="Alice",password="testpass"))
        response,token=ns["auth_register"]()
        self.assertEqual(token,"token")
        self.assertEqual(response["user"]["username"],"alice")
        self.assertEqual(appended[0][0]["id"],"user_random-user-id")

    def test_api_rejects_request_from_stale_account_tab(self):
        from types import SimpleNamespace
        node = copy.deepcopy(next(n for n in SOURCE.body
                                  if isinstance(n, ast.FunctionDef) and n.name == "require_auth_for_api"))
        node.decorator_list = []

        class Response(dict):
            def __init__(self, payload):
                super().__init__(payload)
                self.headers = {}

        request = SimpleNamespace(
            method="POST",
            path="/api/workout/finish",
            headers={"X-LW-Expected-Username": "alice"},
        )
        g = SimpleNamespace()
        ns = {
            "request": request,
            "PUBLIC_AUTH_PATHS": {"/api/auth/status"},
            "current_user_from_cookie": lambda: {"username": "bob", "id": "user_bob"},
            "normalize_username": lambda value: str(value or "").strip().lower(),
            "jsonify": Response,
            "has_users": lambda: True,
            "g": g,
        }
        exec(compile(ast.Module(body=[node], type_ignores=[]), "auth-guard", "exec"), ns)

        rejected = ns["require_auth_for_api"]()
        self.assertEqual(rejected[1], 409)
        self.assertTrue(rejected[0]["accountChanged"])
        self.assertEqual(rejected[0].headers["X-LW-Account-Changed"], "1")
        self.assertFalse(hasattr(g, "current_user"))

        request.headers["X-LW-Expected-Username"] = "bob"
        self.assertIsNone(ns["require_auth_for_api"]())
        self.assertEqual(g.current_user["username"], "bob")

    def test_public_registration_fails_closed_when_sheet_is_unavailable(self):
        import re
        from types import SimpleNamespace
        node=copy.deepcopy(next(n for n in SOURCE.body if isinstance(n,ast.FunctionDef) and n.name=="auth_register"))
        node.decorator_list=[]
        class Lock:
            def __enter__(self): return self
            def __exit__(self, *args): return False
        ns=dict(
            re=re, _AUTH_REGISTRATION_LOCK=Lock(),
            request=SimpleNamespace(get_json=lambda **kw:dict(username="alice",password="testpass")),
            load_auth_state=lambda:{"users":[]}, normalize_username=lambda x:str(x).lower(),
            jsonify=lambda x:x, REQUIRE_SHEETS_FOR_FINISH=True,
            sheets_store=lambda:SimpleNamespace(connected=False),
        )
        exec(compile(ast.Module(body=[node],type_ignores=[]),"register", "exec"),ns)
        result=ns["auth_register"]()
        self.assertEqual(result[1],503)

    def test_user_state_never_falls_back_to_shared_state_file(self):
        node=next(n for n in SOURCE.body if isinstance(n,ast.FunctionDef) and n.name=="load_file_state")
        source=ast.get_source_segment((ROOT / "serve.py").read_text(encoding="utf-8-sig"),node)
        self.assertNotIn("load_json(STATE_FILE",source)
        self.assertIn('if normalize_username(username):',source)

    def test_registration_persists_user_before_session(self):
        node=next(n for n in SOURCE.body if isinstance(n,ast.FunctionDef) and n.name=="append_auth_user_and_session")
        source=ast.get_source_segment((ROOT / "serve.py").read_text(encoding="utf-8-sig"),node)
        self.assertLess(source.index("store.append_user(user)"),source.index("store.append_session(session)"))

    def test_off_and_failed_sets_count_as_performed_without_progression(self):
        ns=runpy.run_path(str(ROOT / "tests/test_progression.py"))["NS"]
        ns.update(sheets_connected=lambda:True, target_muscle=lambda name:"팔")
        names={"evaluate_and_update","format_weight","duplicate_finish_response","free_workout_feedback"}
        exec(compile(ast.Module(body=[n for n in SOURCE.body if isinstance(n,ast.FunctionDef)
                                      and n.name in names],type_ignores=[]),"feedback","exec"),ns)
        ex=dict(name="덤벨 컬",sets=3,repsRange="8-12",rpeTarget=8)
        choice=dict(mode="off",weight=30,reps=8,requiredSets=3,rpeTarget=8)
        logs=[dict(exercise=ex["name"],split=2,week=1,day="Day 1",setNo=i,
                   weight=10,reps=8,rpe=8,status="FAIL",progressionChoice=choice) for i in [1,2,3]]
        for result in [ns["evaluate_and_update"]({"logs":[],"gyms":[]},logs,2,1,"Day 1",{"2":[]},{ex["name"]:ex}),
                       ns["duplicate_finish_response"](logs), ns["free_workout_feedback"](logs)]:
            self.assertEqual((result["completedSets"],result["totalVolume"]),(3,240))
        self.assertEqual(ns["next_progression_sets"](ex,logs,{})[0]["weight"],30)
        logs[-1].update(rpe=0)
        self.assertEqual(ns["duplicate_finish_response"](logs)["completedSets"],2)

    def test_zero_rpe_is_not_replaced_with_target(self):
        ns=runpy.run_path(str(ROOT / "tests/test_progression.py"))["NS"]
        logs=ns["normalize_logs"]([dict(exercise="덤벨 컬",completed=True,weight=10,reps=10,rpe=0,
                                            targetWeight=10,targetReps=10)],2,1,"Day 1")
        self.assertEqual(logs[0]["rpe"],0)
        self.assertEqual(logs[0]["status"],"FAIL")

    def test_zero_baseline_only_for_assistance_and_bodyweight(self):
        from progression_choices import validate_choices
        for name, allowed in [("덤벨 컬",False),("머신 풀업",True),("체중 풀업",True)]:
            raw={name:dict(mode="on",weight=0,reps=10,originalWeight=10,originalReps=10)}
            if allowed:
                self.assertEqual(validate_choices(raw,[dict(exercise=name)],{})[name]["weight"],0)
            else:
                with self.assertRaises(ValueError):
                    validate_choices(raw,[dict(exercise=name)],{})

    def store(self):
        store = namespace["Store"]()
        store._shared_workout_tabs_ready = False
        store._ensured_user_tabs = set()
        store.worksheet = lambda title, **kwargs: title
        return store

    def test_shared_headers_checked_once_across_users(self):
        store = self.store()
        calls = []
        store.ensure_header = lambda *args: calls.append(args)
        store.ensure_shared_workout_tabs()
        self.assertEqual(len(calls), 7)
        store.ensure_user_tabs("alice")
        store.ensure_user_tabs("bob")
        self.assertEqual(len(calls), 7)

    def test_failed_header_check_does_not_mark_ready(self):
        store = self.store()
        def fail(*args):
            raise OSError("Sheets unavailable")
        store.ensure_header = fail
        with self.assertRaises(OSError):
            store.ensure_shared_workout_tabs()
        self.assertFalse(store._shared_workout_tabs_ready)
        calls = []
        store.ensure_header = lambda *args: calls.append(args)
        store.ensure_shared_workout_tabs()
        self.assertEqual(len(calls), 7)
        self.assertTrue(store._shared_workout_tabs_ready)

    def test_adjusted_session_feedback_matches_next_routine(self):
        ns=runpy.run_path(str(ROOT / "tests/test_progression.py"))["NS"]
        ns.update(sheets_connected=lambda:False,target_muscle=lambda name:"등")
        nodes=[n for n in SOURCE.body if isinstance(n,ast.FunctionDef) and n.name in {"evaluate_and_update","format_weight"}]
        exec(compile(ast.Module(body=nodes,type_ignores=[]),"feedback","exec"),ns)
        ex=dict(name="리버스 그립 랫 풀다운",sets=3,repsRange="6-8",rpeTarget=8)
        raw=[dict(exercise=ex["name"],setNo=i,weight=60,targetWeight=65,reps=6,targetReps=6,rpe=8,completed=True) for i in [1,2,3]]
        logs=ns["normalize_logs"](raw,2,1,"Day 4",{ex["name"]:ex})
        result=ns["evaluate_and_update"]({"logs":[],"gyms":[]},logs,2,1,"Day 4",{"2":[]},{ex["name"]:ex})
        self.assertEqual((result["status"],result["completedSets"],result["totalVolume"]),("SUCCESS",3,1080))
        self.assertIn("60kg × 7회",result["progressReport"][0])
        self.assertEqual(ns["next_progression_sets"](ex,logs,{})[0]["reps"],7)

    def test_feedback_does_not_mutate_state(self):
        ns = runpy.run_path(str(ROOT / "tests/test_progression.py"))["NS"]
        ns.update(sheets_connected=lambda:False, target_muscle=lambda name:"하체")
        nodes = [n for n in SOURCE.body if isinstance(n, ast.FunctionDef) and n.name in {"evaluate_and_update", "format_weight"}]
        exec(compile(ast.Module(body=nodes,type_ignores=[]),"feedback","exec"),ns)
        ex = {"name":"힙 어브덕션","sets":3,"repsRange":"12-15","rpeTarget":8}
        logs = [{"exercise":ex["name"],"split":2,"week":1,"day":"Day 3","setNo":i,
                 "weight":97.5,"targetWeight":38.5,"reps":12,"targetReps":12,"rpe":8,"status":"SUCCESS"} for i in [1,2,3]]
        state = {"oneRms":{"squat":150},"logs":[],"gyms":[]}
        before = copy.deepcopy(state)
        result = ns["evaluate_and_update"](state,logs,2,1,"Day 3",{"2":[]},{ex["name"]:ex})
        self.assertEqual(state,before)
        self.assertIn("97.5kg × 13",result["progressReport"][0])

if __name__ == "__main__":
    unittest.main()
