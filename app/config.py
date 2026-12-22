from __future__ import annotations

import os
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
STATIC_DIR = ROOT / "src" / "main" / "resources" / "static"
DATA_DIR = ROOT / "data"
STATE_DIR = Path(os.environ.get("APP_DATA_DIR", ROOT / "data")).resolve()
ROUTINES_FILE = DATA_DIR / "routines.json"
TWO_DAY_VERSIONS_FILE = DATA_DIR / "two_day_versions.json"
EXERCISE_DEFINITIONS_FILE = DATA_DIR / "exercise_definitions.json"
ROUTINE_PROGRESS_FILE = STATE_DIR / "routine_progress.json"
STATE_FILE = STATE_DIR / "app_state.json"
AUTH_FILE = STATE_DIR / "auth_state.json"
GYM_SETTINGS_FILE = ROOT / "gym_settings.json"

APP_TIMEZONE = os.environ.get("APP_TIMEZONE", "Asia/Seoul")
ALLOWED_ORIGIN = os.environ.get("ALLOWED_ORIGIN")
SPREADSHEET_ID = os.environ.get(
    "GOOGLE_SHEETS_SPREADSHEET_ID",
    "1EZYNSFxd7iuEbKRCNSYyB-rVHz72TkS4TOAJcUxabBA",
)
GOOGLE_CREDENTIALS_JSON = (
    os.environ.get("GOOGLE_APPLICATION_CREDENTIALS_JSON")
    or os.environ.get("GOOGLE_CREDENTIALS_JSON")
)
GOOGLE_CREDENTIALS_PATH = (
    os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
    or os.environ.get("GOOGLE_SHEETS_CREDENTIALS_PATH")
)
SHEETS_ENABLED = os.environ.get("GOOGLE_SHEETS_ENABLED", "true").lower() not in {
    "0", "false", "no",
}
REQUIRE_SHEETS_FOR_FINISH = os.environ.get(
    "REQUIRE_SHEETS_FOR_FINISH", "false"
).lower() in {"1", "true", "yes"}

AUTH_COOKIE_NAME = "lw_session"
AUTH_SESSION_DAYS = max(1, int(os.environ.get("AUTH_SESSION_DAYS", "180")))
AUTH_PASSWORD_ITERATIONS = 200_000
AUTH_CACHE_SECONDS = max(
    60, int(os.environ.get("AUTH_CACHE_SECONDS", str(12 * 60 * 60)))
)
STATE_CACHE_SECONDS = max(
    0, int(os.environ.get("STATE_CACHE_SECONDS", str(2 * 60 * 60)))
)

APP_RELEASE = "2026-08-18-routine-progress-v1"
APP_BUILD_COMMIT = (
    os.environ.get("RENDER_GIT_COMMIT")
    or os.environ.get("SOURCE_VERSION")
    or ""
)

DEFAULT_ONE_RMS = {
    "squat": 150.0,
    "bench": 100.0,
    "deadlift": 160.0,
    "ohp": 60.0,
    "activeSplit": 5,
}

DEFAULT_GYM = {
    "id": "gym_default",
    "name": "우리동네 헬스장",
    "barbellWeight": 20.0,
    "availablePlates": [20.0, 15.0, 10.0, 5.0, 2.5, 1.25],
    "dumbbellInterval": 2.0,
    "machineProgressionMap": {},
}

ROUTINE_SPLITS = ("2", "3", "4", "5")
DEFAULT_ROUTINE_PROGRESS_ENTRY = {
    "version": "",
    "blockLength": 12,
    "baselineLogCount": 0,
    "startedAt": "",
    "activeCycleId": "",
    "versionCycles": [],
}
