import copy
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import serve
from app import auth as auth_module
from app import state as state_module


def sample_state():
    return {
        "oneRms": {"squat": 150.0, "bench": 100.0, "deadlift": 160.0, "ohp": 60.0, "activeSplit": 2},
        "gyms": [copy.deepcopy(serve.DEFAULT_GYM)],
        "activeGymId": serve.DEFAULT_GYM["id"],
        "logs": [],
    }


class SettingsPersistenceTests(unittest.TestCase):
    def test_strict_settings_save_rejects_disconnected_sheet_without_local_write(self):
        local_writes = []
        cache_writes = []
        with patch.object(state_module, "sheets_store", return_value=SimpleNamespace(connected=False)), \
                patch.object(state_module, "save_json", side_effect=lambda *args: local_writes.append(args)), \
                patch.object(state_module, "set_state_cache", side_effect=lambda *args: cache_writes.append(args)):
            with self.assertRaises(serve.SettingsSaveError) as raised:
                serve.save_state(sample_state(), sync_gyms=False, username="alice", require_sheet=True)

        self.assertEqual(raised.exception.code, "sheet_unavailable")
        self.assertEqual(local_writes, [])
        self.assertEqual(cache_writes, [])

    def test_strict_settings_save_rejects_sheet_exception_without_local_write(self):
        class Store:
            connected = True

            def save_one_rms(self, *args):
                raise OSError("sheet write failed")

        local_writes = []
        with patch.object(state_module, "sheets_store", return_value=Store()), \
                patch.object(state_module, "save_json", side_effect=lambda *args: local_writes.append(args)):
            with self.assertRaises(serve.SettingsSaveError) as raised:
                serve.save_state(sample_state(), sync_gyms=False, username="alice", require_sheet=True)

        self.assertEqual(raised.exception.code, "sheet_save_failed")
        self.assertEqual(local_writes, [])

    def test_strict_gym_save_rejects_sheet_exception_without_local_write(self):
        class Store:
            connected = True

            def save_gyms(self, *args):
                raise OSError("sheet write failed")

        local_writes = []
        cache_invalidations = []
        with patch.object(state_module, "sheets_store", return_value=Store()), \
                patch.object(state_module, "save_json", side_effect=lambda *args: local_writes.append(args)), \
                patch.object(state_module, "invalidate_state_cache", side_effect=lambda *args: cache_invalidations.append(args)):
            with self.assertRaises(serve.SettingsSaveError):
                serve.save_gym_state(sample_state(), username="alice", require_sheet=True)

        self.assertEqual(local_writes, [])
        self.assertEqual(cache_invalidations, [])

    def test_strict_settings_save_orders_sheet_before_local_mirror(self):
        events = []

        class Store:
            connected = True

            def save_one_rms(self, *args):
                events.append("sheet")

        with patch.object(state_module, "sheets_store", return_value=Store()), \
                patch.object(state_module, "save_json", side_effect=lambda *args: events.append("local")), \
                patch.object(state_module, "set_state_cache", side_effect=lambda *args: events.append("cache")):
            serve.save_state(sample_state(), sync_gyms=False, username="alice", require_sheet=True)

        self.assertEqual(events, ["sheet", "local", "cache"])

    def test_all_settings_and_gym_mutations_return_retryable_503_when_sheet_is_unavailable(self):
        client = serve.app.test_client()
        user = {"id": "user-alice", "username": "alice"}
        disconnected = SimpleNamespace(connected=False)

        with patch.object(auth_module, "current_user_from_cookie", return_value=user), \
                patch.object(state_module, "load_file_state", side_effect=lambda *args: sample_state()), \
                patch.object(state_module, "sheets_store", return_value=disconnected):
            response = client.post("/api/workout/settings", json={"squat": 155, "activeSplit": 2})
        self.assertEqual(response.status_code, 503)
        self.assertTrue(response.get_json()["retryable"])

        with patch.object(auth_module, "current_user_from_cookie", return_value=user), \
                patch.object(state_module, "load_file_state", side_effect=lambda *args: sample_state()), \
                patch.object(state_module, "sheets_store", return_value=disconnected):
            requests = [
                ("POST", "/api/workout/gyms", {"name": "새 헬스장"}),
                ("PUT", f"/api/workout/gyms/{serve.DEFAULT_GYM['id']}", {"name": "테스트 헬스장"}),
                ("DELETE", f"/api/workout/gyms/{serve.DEFAULT_GYM['id']}", None),
                ("POST", f"/api/workout/gyms/select/{serve.DEFAULT_GYM['id']}", None),
                ("POST", f"/api/workout/gyms/{serve.DEFAULT_GYM['id']}/reset-machine", None),
            ]
            for method, path, body in requests:
                response = client.open(path, method=method, json=body)
                self.assertEqual(response.status_code, 503, (method, path))
                self.assertTrue(response.get_json()["retryable"], (method, path))

    def test_settings_route_loads_and_saves_only_authoritative_one_rms(self):
        client = serve.app.test_client()
        user = {"id": "user-alice", "username": "alice"}
        calls = {"load": 0, "one_rms": 0, "gyms": 0}

        class Store:
            connected = True

            def load_one_rms(self, *args):
                calls["load"] += 1
                return sample_state()["oneRms"]

            def save_one_rms(self, *args):
                calls["one_rms"] += 1

            def save_gyms(self, *args):
                calls["gyms"] += 1

        with patch.object(auth_module, "current_user_from_cookie", return_value=user), \
                patch.object(state_module, "load_file_state", side_effect=lambda *args: sample_state()), \
                patch.object(state_module, "sheets_store", return_value=Store()), \
                patch.object(state_module, "save_json"), \
                patch.object(state_module, "set_state_cache"):
            response = client.post("/api/workout/settings", json={"squat": 155, "activeSplit": 2})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(calls, {"load": 1, "one_rms": 1, "gyms": 0})

    def test_mutation_routes_reject_authoritative_sheet_read_failure(self):
        client = serve.app.test_client()
        user = {"id": "user-alice", "username": "alice"}

        class SettingsStore:
            connected = True

            def load_one_rms(self, *args):
                raise OSError("read failed")

        with patch.object(auth_module, "current_user_from_cookie", return_value=user), \
                patch.object(state_module, "load_file_state", side_effect=lambda *args: sample_state()), \
                patch.object(state_module, "sheets_store", return_value=SettingsStore()):
            response = client.post("/api/workout/settings", json={"squat": 155})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json()["error"], "sheet_load_failed")

        class GymStore:
            connected = True

            def load_gyms(self, *args):
                raise OSError("read failed")

        with patch.object(auth_module, "current_user_from_cookie", return_value=user), \
                patch.object(state_module, "load_file_state", side_effect=lambda *args: sample_state()), \
                patch.object(state_module, "sheets_store", return_value=GymStore()):
            response = client.put(
                f"/api/workout/gyms/{serve.DEFAULT_GYM['id']}",
                json={"name": "테스트 헬스장"},
            )
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json()["error"], "sheet_load_failed")


if __name__ == "__main__":
    unittest.main()
