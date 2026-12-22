from __future__ import annotations

import json
from pathlib import Path

from progression_choices import row_cells
from workout_log_edits import row_version

from .common import *
from .config import *
from .errors import *

_SHEETS_STORE = None


def normalize_routine_progress_entry(entry, split):
    # Imported lazily because routine persistence depends on this adapter.
    from .routines import normalize_routine_progress_entry as normalize_entry
    return normalize_entry(entry, split)


class GoogleSheetsStore:
    SETTINGS_TAB = "Setting_1RM"
    LOGS_TAB = "Workout_Logs"
    GYM_SETTINGS_TAB = "Gym_Settings"
    REPLACEMENTS_TAB = "Workout_Replacements"
    SUBMISSIONS_TAB = "Workout_Submissions"
    ROUTINE_PROGRESS_TAB = "Routine_Progress"
    CARDIO_LOGS_TAB = "Cardio_Logs"
    USER_ACCOUNTS_TAB = "User_Accounts"
    USER_SESSIONS_TAB = "User_Sessions"
    SETTINGS_HEADER = ["Username", "Squat", "Bench", "Deadlift", "OHP", "ActiveSplit"]
    ROUTINE_PROGRESS_HEADER = ["Username", "Split", "Version", "BlockLength", "BaselineLogCount", "StartedAt", "UpdatedAt",
                               "ActiveCycleId", "VersionCyclesJson"]
    CARDIO_LOGS_HEADER = ["Date", "Username", "Activity", "DurationSeconds", "Memo", "SubmissionId", "CreatedAt"]
    GYM_SETTINGS_HEADER = [
        "Username",
        "Active",
        "GymId",
        "Name",
        "BarbellWeight",
        "AvailablePlates",
        "DumbbellInterval",
        "MachineProgressionMap",
    ]
    USER_ACCOUNTS_HEADER = [
        "UserId",
        "Username",
        "DisplayName",
        "PasswordSalt",
        "PasswordHash",
        "Iterations",
        "Active",
        "CreatedAt",
        "LastLoginAt",
    ]
    USER_SESSIONS_HEADER = [
        "TokenHash",
        "UserId",
        "Username",
        "CreatedAt",
        "ExpiresAt",
        "RevokedAt",
        "UserAgent",
    ]
    REPLACEMENTS_HEADER = [
        "Date",
        "Split",
        "Week",
        "Day",
        "OriginalExercise",
        "Exercise",
        "SetCount",
        "BestWeight",
        "BestReps",
        "EstimatedOneRm",
        "Volume",
        "Summary",
        "SubmissionId",
        "CreatedAt",
        "Username",
    ]
    SUBMISSIONS_HEADER = [
        "SubmissionId",
        "Username",
        "Date",
        "Split",
        "Week",
        "Day",
        "LogCount",
        "CreatedAt",
    ]
    LOG_HEADER = [
        "날짜",
        "사용자",
        "분할",
        "주차",
        "일차",
        "운동종목",
        "세트수",
        "무게(kg)",
        "횟수(reps)",
        "RPE",
        "상태(SUCCESS/FAIL)",
        "목표무게(kg)",
        "목표횟수(reps)",
    ]

    def __init__(self):
        self.connected = False
        self.error = None
        self.spreadsheet = None
        self._worksheets = {}
        self._ensured_user_tabs = set()
        self._shared_workout_tabs_ready = False
        if SHEETS_ENABLED:
            self.connect()

    def connect(self):
        try:
            import gspread

            if GOOGLE_CREDENTIALS_JSON:
                credentials = json.loads(GOOGLE_CREDENTIALS_JSON)
                client = gspread.service_account_from_dict(credentials)
            else:
                credential_candidates = []
                if GOOGLE_CREDENTIALS_PATH:
                    credential_candidates.append(Path(GOOGLE_CREDENTIALS_PATH))
                credential_candidates.extend([
                    ROOT / "credentials.json",
                    Path("/etc/secrets/credentials.json"),
                ])
                credentials_path = next((path for path in credential_candidates if path.exists()), None)
                if credentials_path is None:
                    raise FileNotFoundError("Google service account credentials were not found.")
                client = gspread.service_account(filename=str(credentials_path))

            self.spreadsheet = client.open_by_key(SPREADSHEET_ID)
            self.ensure_tabs()
            self.connected = True
            print(">>> Google Sheets connected. <<<")
        except Exception as exc:
            self.error = str(exc)
            print(f"[warn] Google Sheets unavailable, using local file storage: {exc}")

    def worksheet(self, title, rows=100, cols=20):
        import gspread

        if title in self._worksheets:
            worksheet = self._worksheets[title]
        else:
            try:
                worksheet = self.spreadsheet.worksheet(title)
            except gspread.exceptions.WorksheetNotFound:
                worksheet = self.spreadsheet.add_worksheet(title=title, rows=rows, cols=cols)
        resize = {}
        if as_int(getattr(worksheet, "row_count", rows), rows) < rows:
            resize["rows"] = rows
        if as_int(getattr(worksheet, "col_count", cols), cols) < cols:
            resize["cols"] = cols
        if resize:
            worksheet.resize(**resize)
        self._worksheets[title] = worksheet
        return worksheet

    def worksheet_for_user(self, base_title, username="", rows=100, cols=20):
        return self.worksheet(user_tab_title(base_title, username), rows=rows, cols=cols)

    @staticmethod
    def column_name(index):
        name = ""
        while index:
            index, remainder = divmod(index - 1, 26)
            name = chr(65 + remainder) + name
        return name or "A"

    @staticmethod
    def sheet_actor(username="", user_id=""):
        return normalize_username(username) or str(user_id or "").strip() or "__shared__"

    def log_actor_header(self, username=""):
        return "Username" if normalize_username(username) else "UserId"

    def log_header_for_user(self, username=""):
        return self.LOG_HEADER

    def replacements_header_for_user(self, username=""):
        return self.REPLACEMENTS_HEADER

    @staticmethod
    def header_matches(row, header):
        row = (row or []) + [""] * len(header)
        return [str(value).strip() for value in row[:len(header)]] == [str(value).strip() for value in header]

    def ensure_header(self, worksheet, range_name, header):
        values = worksheet.get(range_name)
        if not values or not self.header_matches(values[0], header):
            worksheet.update(values=[header], range_name=range_name)

    def ensure_tabs(self):
        user_accounts = self.worksheet(self.USER_ACCOUNTS_TAB, rows=20, cols=10)
        user_sessions = self.worksheet(self.USER_SESSIONS_TAB, rows=100, cols=8)

        self.ensure_header(user_accounts, "A1:I1", self.USER_ACCOUNTS_HEADER)
        self.ensure_header(user_sessions, "A1:G1", self.USER_SESSIONS_HEADER)
        self.ensure_shared_workout_tabs()

    def ensure_shared_workout_tabs(self):
        if self._shared_workout_tabs_ready:
            return
        settings = self.worksheet(self.SETTINGS_TAB, rows=100, cols=6)
        logs = self.worksheet(self.LOGS_TAB, rows=1000, cols=13)
        gym_settings = self.worksheet(self.GYM_SETTINGS_TAB, rows=100, cols=8)
        replacements = self.worksheet(self.REPLACEMENTS_TAB, rows=500, cols=15)
        submissions = self.worksheet(self.SUBMISSIONS_TAB, rows=500, cols=8)
        routine_progress = self.worksheet(self.ROUTINE_PROGRESS_TAB, rows=100, cols=9)
        cardio_logs = self.worksheet(self.CARDIO_LOGS_TAB, rows=500, cols=7)

        self.ensure_header(settings, "A1:F1", self.SETTINGS_HEADER)
        self.ensure_header(logs, "A1:M1", self.LOG_HEADER)
        self.ensure_header(gym_settings, "A1:H1", self.GYM_SETTINGS_HEADER)
        self.ensure_header(replacements, "A1:O1", self.REPLACEMENTS_HEADER)
        self.ensure_header(submissions, "A1:H1", self.SUBMISSIONS_HEADER)
        self.ensure_header(routine_progress, "A1:I1", self.ROUTINE_PROGRESS_HEADER)
        self.ensure_header(cardio_logs, "A1:G1", self.CARDIO_LOGS_HEADER)
        self._shared_workout_tabs_ready = True

    def ensure_user_tabs(self, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        if actor in self._ensured_user_tabs:
            return

        self.ensure_shared_workout_tabs()
        self._ensured_user_tabs.add(actor)

    def replace_actor_rows(self, worksheet, data_range, header, rows, actor, actor_index):
        actor = self.sheet_actor(actor)
        existing_rows = worksheet.get(data_range) or []
        width = len(header)
        actor_rows = []
        for sheet_row, row in enumerate(existing_rows, start=2):
            normalized = (row + [""] * width)[:width]
            if normalize_username(normalized[actor_index]) == actor:
                actor_rows.append(sheet_row)

        requests = []
        for index, row in enumerate(rows):
            if index < len(actor_rows):
                sheet_row = actor_rows[index]
                requests.append({"updateCells": {
                    "range": {
                        "sheetId": worksheet.id,
                        "startRowIndex": sheet_row - 1,
                        "endRowIndex": sheet_row,
                        "startColumnIndex": 0,
                        "endColumnIndex": width,
                    },
                    "rows": [row_cells(row)],
                    "fields": "userEnteredValue",
                }})

        for sheet_row in actor_rows[len(rows):]:
            requests.append({"updateCells": {
                "range": {
                    "sheetId": worksheet.id,
                    "startRowIndex": sheet_row - 1,
                    "endRowIndex": sheet_row,
                    "startColumnIndex": 0,
                    "endColumnIndex": width,
                },
                "rows": [{"values": [{} for _ in range(width)]}],
                "fields": "userEnteredValue",
            }})

        appended_rows = rows[len(actor_rows):]
        if appended_rows:
            requests.append({"appendCells": {
                "sheetId": worksheet.id,
                "rows": [row_cells(row) for row in appended_rows],
                "fields": "userEnteredValue",
            }})
        if requests:
            self.spreadsheet.batch_update({"requests": requests})

    def default_one_rms(self):
        return {
            "squat": DEFAULT_ONE_RMS["squat"],
            "bench": DEFAULT_ONE_RMS["bench"],
            "deadlift": DEFAULT_ONE_RMS["deadlift"],
            "ohp": DEFAULT_ONE_RMS["ohp"],
            "activeSplit": DEFAULT_ONE_RMS["activeSplit"],
        }

    def one_rms_from_row(self, row, offset=0):
        row = (row or []) + [""] * (offset + 5)
        return {
            "squat": sheet_float(row[offset], DEFAULT_ONE_RMS["squat"]),
            "bench": sheet_float(row[offset + 1], DEFAULT_ONE_RMS["bench"]),
            "deadlift": sheet_float(row[offset + 2], DEFAULT_ONE_RMS["deadlift"]),
            "ohp": sheet_float(row[offset + 3], DEFAULT_ONE_RMS["ohp"]),
            "activeSplit": sheet_int(row[offset + 4], DEFAULT_ONE_RMS["activeSplit"]),
        }

    def load_one_rms(self, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        settings = self.worksheet(self.SETTINGS_TAB, rows=100, cols=6)
        rows = settings.get("A2:F") or []
        for row in rows:
            row = (row or []) + [""] * 6
            if normalize_username(row[0]) == actor:
                return self.one_rms_from_row(row, offset=1)
        return self.default_one_rms()

    def save_one_rms(self, one_rms, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        settings = self.worksheet(self.SETTINGS_TAB, rows=100, cols=6)
        row = [
            actor,
            sheet_float(one_rms.get("squat"), DEFAULT_ONE_RMS["squat"]),
            sheet_float(one_rms.get("bench"), DEFAULT_ONE_RMS["bench"]),
            sheet_float(one_rms.get("deadlift"), DEFAULT_ONE_RMS["deadlift"]),
            sheet_float(one_rms.get("ohp"), DEFAULT_ONE_RMS["ohp"]),
            sheet_int(one_rms.get("activeSplit"), DEFAULT_ONE_RMS["activeSplit"]),
        ]
        self.replace_actor_rows(settings, "A2:F", self.SETTINGS_HEADER, [row], actor, 0)

    def load_routine_progress(self, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        progress_sheet = self.worksheet(self.ROUTINE_PROGRESS_TAB, rows=100, cols=9)
        values = progress_sheet.get("A2:I") or []
        progress = {}
        for row in values:
            row = row + [""] * 9
            if normalize_username(row[0]) != actor:
                continue
            split = str(sheet_int(row[1], 0))
            if split not in ROUTINE_SPLITS:
                continue
            progress[split] = {
                "version": str(row[2]).strip(),
                "blockLength": sheet_int(row[3], DEFAULT_ROUTINE_PROGRESS_ENTRY["blockLength"]),
                "baselineLogCount": sheet_int(row[4], DEFAULT_ROUTINE_PROGRESS_ENTRY["baselineLogCount"]),
                "startedAt": str(row[5]).strip(),
                "updatedAt": str(row[6]).strip(),
                "activeCycleId": str(row[7]).strip(),
                "versionCycles": row[8],
            }
        return progress

    def save_routine_progress(self, progress, username="", user_id="", splits=None):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        progress_sheet = self.worksheet(self.ROUTINE_PROGRESS_TAB, rows=100, cols=9)
        selected_splits = []
        for raw_split in ROUTINE_SPLITS if splits is None else splits:
            split = str(sheet_int(raw_split, 0))
            if split in ROUTINE_SPLITS and split not in selected_splits:
                selected_splits.append(split)
        if not selected_splits:
            return

        existing_by_split = {}
        for sheet_row, existing in enumerate(progress_sheet.get("A2:I") or [], start=2):
            existing = (existing or []) + [""] * 9
            if normalize_username(existing[0]) != actor:
                continue
            split = str(sheet_int(existing[1], 0))
            if split in ROUTINE_SPLITS:
                # The loader also lets the last legacy duplicate win.
                existing_by_split[split] = (sheet_row, existing)

        updated_at = routine_progress_revision()
        requests = []
        appended_rows = []
        for split in selected_splits:
            entry = normalize_routine_progress_entry((progress or {}).get(split), split)
            existing = existing_by_split.get(split)
            expected_updated_at = str(entry.get("updatedAt") or "").strip()
            current_updated_at = str(existing[1][6]).strip() if existing else ""
            if (existing and current_updated_at != expected_updated_at) or (not existing and expected_updated_at):
                raise RoutineProgressConflictError(
                    "다른 기기에서 진행 위치가 변경되었습니다. 새로고침 후 다시 시도해주세요."
                )

            entry["updatedAt"] = updated_at
            progress[split] = entry
            row = [
                actor,
                split,
                entry.get("version", ""),
                as_int(entry.get("blockLength"), DEFAULT_ROUTINE_PROGRESS_ENTRY["blockLength"]),
                as_int(entry.get("baselineLogCount"), DEFAULT_ROUTINE_PROGRESS_ENTRY["baselineLogCount"]),
                entry.get("startedAt", ""),
                updated_at,
                entry.get("activeCycleId", ""),
                json.dumps(entry.get("versionCycles", []), ensure_ascii=False, sort_keys=True),
            ]
            if existing:
                sheet_row = existing[0]
                requests.append({"updateCells": {
                    "range": {
                        "sheetId": progress_sheet.id,
                        "startRowIndex": sheet_row - 1,
                        "endRowIndex": sheet_row,
                        "startColumnIndex": 0,
                        "endColumnIndex": len(self.ROUTINE_PROGRESS_HEADER),
                    },
                    "rows": [row_cells(row)],
                    "fields": "userEnteredValue",
                }})
            else:
                appended_rows.append(row)

        if appended_rows:
            requests.append({"appendCells": {
                "sheetId": progress_sheet.id,
                "rows": [row_cells(row) for row in appended_rows],
                "fields": "userEnteredValue",
            }})
        if requests:
            self.spreadsheet.batch_update({"requests": requests})

    def load_gyms(self, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        gym_settings = self.worksheet(self.GYM_SETTINGS_TAB, rows=100, cols=8)
        rows = gym_settings.get("A2:H")
        gyms = []
        active_gym_id = None

        for row in rows:
            row = row + [""] * 8
            if normalize_username(row[0]) != actor:
                continue
            if not row[2] and not row[3]:
                continue

            gym = normalize_gym({
                "id": row[2],
                "name": row[3],
                "barbellWeight": sheet_float(row[4], DEFAULT_GYM["barbellWeight"]),
                "availablePlates": sheet_json(row[5], DEFAULT_GYM["availablePlates"]),
                "dumbbellInterval": sheet_float(row[6], DEFAULT_GYM["dumbbellInterval"]),
                "machineProgressionMap": sheet_json(row[7], {}),
            })
            gyms.append(gym)
            if sheet_bool(row[1]):
                active_gym_id = gym["id"]

        if not gyms:
            return None, []
        return normalize_gym_state(active_gym_id, gyms)

    def save_gyms(self, active_gym_id, gyms, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        active_gym_id, gyms = normalize_gym_state(active_gym_id, gyms)
        gym_settings = self.worksheet(self.GYM_SETTINGS_TAB, rows=max(100, len(gyms) + 1), cols=8)
        rows = []
        for gym in gyms:
            rows.append([
                actor,
                "TRUE" if gym.get("id") == active_gym_id else "",
                gym.get("id", ""),
                gym.get("name", ""),
                as_float(gym.get("barbellWeight"), DEFAULT_GYM["barbellWeight"]),
                json.dumps(clean_plates(gym.get("availablePlates")), ensure_ascii=False),
                as_float(gym.get("dumbbellInterval"), DEFAULT_GYM["dumbbellInterval"]),
                json.dumps(gym.get("machineProgressionMap") or {}, ensure_ascii=False),
            ])
        self.replace_actor_rows(gym_settings, "A2:H", self.GYM_SETTINGS_HEADER, rows, actor, 0)
        return active_gym_id, gyms

    def load_users(self):
        accounts = self.worksheet(self.USER_ACCOUNTS_TAB, rows=20, cols=10)
        rows = accounts.get("A2:I")
        users = []
        for row in rows:
            row = row + [""] * 9
            if not row[0] and not row[1]:
                continue
            users.append(normalize_user({
                "id": row[0],
                "username": row[1],
                "displayName": row[2],
                "passwordSalt": row[3],
                "passwordHash": row[4],
                "iterations": row[5],
                "active": row[6],
                "createdAt": row[7],
                "lastLoginAt": row[8],
            }))
        return users

    def save_users(self, users):
        users = [normalize_user(user) for user in users or [] if normalize_username(user.get("username"))]
        accounts = self.worksheet(self.USER_ACCOUNTS_TAB, rows=max(20, len(users) + 1), cols=10)
        rows = [self.USER_ACCOUNTS_HEADER]
        for user in users:
            rows.append(self.user_row(user))
        accounts.clear()
        accounts.update(values=rows, range_name=f"A1:I{len(rows)}")
        return users

    def user_row(self, user):
        user = normalize_user(user)
        return [
            user.get("id", ""),
            user.get("username", ""),
            user.get("displayName", ""),
            user.get("passwordSalt", ""),
            user.get("passwordHash", ""),
            sheet_int(user.get("iterations"), AUTH_PASSWORD_ITERATIONS),
            "TRUE" if sheet_bool(user.get("active", True)) else "",
            user.get("createdAt", ""),
            user.get("lastLoginAt", ""),
        ]

    def append_user(self, user):
        user = normalize_user(user)
        accounts = self.worksheet(self.USER_ACCOUNTS_TAB, rows=20, cols=10)
        accounts.append_row(self.user_row(user), value_input_option="RAW")
        return user

    def load_sessions(self):
        sessions_sheet = self.worksheet(self.USER_SESSIONS_TAB, rows=100, cols=8)
        rows = sessions_sheet.get("A2:G")
        sessions = []
        for row in rows:
            row = row + [""] * 7
            if not row[0]:
                continue
            sessions.append(normalize_session({
                "tokenHash": row[0],
                "userId": row[1],
                "username": row[2],
                "createdAt": row[3],
                "expiresAt": row[4],
                "revokedAt": row[5],
                "userAgent": row[6],
            }))
        return sessions

    def save_sessions(self, sessions):
        sessions = [normalize_session(session) for session in sessions or [] if session.get("tokenHash")]
        sessions_sheet = self.worksheet(self.USER_SESSIONS_TAB, rows=max(100, len(sessions) + 1), cols=8)
        rows = [self.USER_SESSIONS_HEADER]
        for session in sessions:
            rows.append(self.session_row(session))
        sessions_sheet.clear()
        sessions_sheet.update(values=rows, range_name=f"A1:G{len(rows)}")
        return sessions

    def session_row(self, session):
        session = normalize_session(session)
        return [
            session.get("tokenHash", ""),
            session.get("userId", ""),
            session.get("username", ""),
            session.get("createdAt", ""),
            session.get("expiresAt", ""),
            session.get("revokedAt", ""),
            session.get("userAgent", ""),
        ]

    def append_session(self, session):
        session = normalize_session(session)
        sessions_sheet = self.worksheet(self.USER_SESSIONS_TAB, rows=100, cols=8)
        sessions_sheet.append_row(self.session_row(session), value_input_option="RAW")
        return session

    def revoke_session(self, token_hash, revoked_at):
        sessions_sheet = self.worksheet(self.USER_SESSIONS_TAB, rows=100, cols=8)
        rows = sessions_sheet.get("A2:A")
        for offset, row in enumerate(rows, start=2):
            if row and str(row[0]).strip() == token_hash:
                sessions_sheet.update(values=[[revoked_at]], range_name=f"F{offset}:F{offset}")
                return True
        return False

    def load_logs(self, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        logs = self.worksheet(self.LOGS_TAB, rows=1000, cols=13)
        rows = logs.get("A2:M") or []
        parsed = []
        for sheet_row, row in enumerate(rows, start=2):
            log = self.parse_log_row(row, username, user_id)
            if log and normalize_username(log.get("username")) == actor:
                log["sheetRow"] = sheet_row
                log["rowVersion"] = row_version(row)
                parsed.append(log)
        return parsed

    def parse_log_row(self, row, username="", user_id=""):
        row = [str(value).strip() for value in row]
        start = next((idx for idx, value in enumerate(row) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value)), None)
        if start is None:
            return None
        row = row + [""] * (start + 14 - len(row))
        if len(row) - start < 12 or not row[start]:
            return None

        def is_number_cell(value):
            return bool(re.fullmatch(r"-?\d+(?:\.\d+)?", str(value or "").strip()))

        has_new_actor_column = (
            len(row) - start >= 14
            and row[start + 1]
            and not is_number_cell(row[start + 1])
            and is_number_cell(row[start + 2])
        )
        if has_new_actor_column:
            actor = row[start + 1]
            base = start + 2
            submission_id = row[start + 13]
        else:
            actor = row[start + 13]
            base = start + 1
            submission_id = row[start + 12]
        username = normalize_username(username)
        user_id = str(user_id or "").strip()
        if actor.startswith("user_"):
            if not user_id or actor != user_id:
                return None
            actor_username = username
            actor_user_id = actor
        else:
            actor_username = normalize_username(actor)
            actor_user_id = ""
            if not actor_username or actor_username != username:
                return None
        return {
            "date": row[start],
            "split": sheet_int(row[base]),
            "week": sheet_int(row[base + 1], 1),
            "day": row[base + 2],
            "exercise": row[base + 3],
            "setNo": sheet_int(row[base + 4], 1),
            "weight": sheet_float(row[base + 5]),
            "reps": sheet_int(row[base + 6]),
            "rpe": sheet_float(row[base + 7]),
            "status": row[base + 8] or "FAIL",
            "targetWeight": sheet_float(row[base + 9], sheet_float(row[base + 5])),
            "targetReps": sheet_int(row[base + 10], sheet_int(row[base + 6])),
            "submissionId": submission_id,
            "username": actor_username,
            "userId": actor_user_id,
        }

    def append_logs(self, logs, username="", user_id=""):
        if not logs:
            return True
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        worksheet = self.worksheet(self.LOGS_TAB, rows=1000, cols=13)
        rows = []
        for log in logs:
            rows.append([
                log.get("date", ""),
                normalize_username(log.get("username") or actor),
                log.get("split", ""),
                log.get("week", ""),
                log.get("day", ""),
                log.get("exercise", ""),
                log.get("setNo", ""),
                log.get("weight", ""),
                log.get("reps", ""),
                log.get("rpe", ""),
                log.get("status", ""),
                log.get("targetWeight", ""),
                log.get("targetReps", ""),
            ])
        worksheet.append_rows(rows, value_input_option="RAW")
        return True

    def load_cardio_logs(self, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        worksheet = self.worksheet(self.CARDIO_LOGS_TAB, rows=500, cols=7)
        rows = worksheet.get("A2:G") or []
        parsed = []
        for row in rows:
            row = [str(value).strip() for value in row]
            row = row + [""] * (7 - len(row))
            if not row[0] or normalize_username(row[1]) != actor:
                continue
            parsed.append({
                "date": normalize_workout_date(row[0]),
                "username": normalize_username(row[1] or actor),
                "activity": row[2] or "유산소",
                "durationSeconds": sheet_int(row[3], 0),
                "memo": row[4],
                "submissionId": row[5],
                "createdAt": row[6],
            })
        return parsed

    def append_cardio_log(self, cardio_log, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        worksheet = self.worksheet(self.CARDIO_LOGS_TAB, rows=500, cols=7)
        worksheet.append_row([
            cardio_log.get("date", ""),
            normalize_username(cardio_log.get("username") or actor),
            cardio_log.get("activity", "유산소"),
            as_int(cardio_log.get("durationSeconds"), 0),
            cardio_log.get("memo", ""),
            cardio_log.get("submissionId", ""),
            cardio_log.get("createdAt", ""),
        ], value_input_option="RAW")
        return True

    def load_replacements(self, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        worksheet = self.worksheet(self.REPLACEMENTS_TAB, rows=500, cols=15)
        rows = worksheet.get("A2:O") or []
        parsed = []
        for row in rows:
            row = [str(value).strip() for value in row] + [""] * 15
            if not row[0] or not row[4] or not row[5]:
                continue
            row_actor = row[14]
            if row_actor.startswith("user_"):
                if not user_id or row_actor != str(user_id).strip():
                    continue
                row_username = actor
                row_user_id = row_actor
            else:
                row_username = normalize_username(row_actor)
                row_user_id = ""
                if not row_username or row_username != actor:
                    continue
            item = {
                "date": row[0],
                "split": sheet_int(row[1]),
                "week": sheet_int(row[2], 1),
                "day": row[3],
                "originalExercise": row[4],
                "exercise": row[5],
                "setCount": sheet_int(row[6]),
                "bestWeight": sheet_float(row[7]),
                "bestReps": sheet_int(row[8]),
                "estimatedOneRm": sheet_float(row[9]),
                "volume": sheet_float(row[10]),
                "summary": row[11],
                "submissionId": row[12],
                "createdAt": row[13],
                "username": row_username,
                "userId": row_user_id,
            }
            parsed.append(item)
        return parsed

    def append_replacements(self, replacements, username="", user_id=""):
        if not replacements:
            return True
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        worksheet = self.worksheet(self.REPLACEMENTS_TAB, rows=500, cols=15)
        rows = []
        for item in replacements:
            rows.append([
                item.get("date", ""),
                item.get("split", ""),
                item.get("week", ""),
                item.get("day", ""),
                item.get("originalExercise", ""),
                item.get("exercise", ""),
                item.get("setCount", ""),
                item.get("bestWeight", ""),
                item.get("bestReps", ""),
                item.get("estimatedOneRm", ""),
                item.get("volume", ""),
                item.get("summary", ""),
                item.get("submissionId", ""),
                item.get("createdAt", ""),
                normalize_username(item.get("username") or actor),
            ])
        worksheet.append_rows(rows, value_input_option="RAW")
        return True

    def load_submissions(self, username="", user_id=""):
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        worksheet = self.worksheet(self.SUBMISSIONS_TAB, rows=500, cols=8)
        rows = worksheet.get("A2:H") or []
        submissions = []
        for row in rows:
            row = [str(value).strip() for value in row] + [""] * 8
            if not row[0] or normalize_username(row[1]) != actor:
                continue
            submissions.append({
                "id": row[0],
                "username": actor,
                "date": row[2],
                "split": sheet_int(row[3]),
                "week": sheet_int(row[4], 1),
                "day": row[5],
                "logCount": sheet_int(row[6]),
                "createdAt": row[7],
                "startedAt": row[7],
            })
        return submissions

    def load_submission_ids(self, username="", user_id=""):
        return {item["id"] for item in self.load_submissions(username, user_id)}

    def append_submission(self, submission, username="", user_id=""):
        submission_id = str(submission.get("id") or "").strip()
        if not submission_id:
            return True
        actor = self.sheet_actor(username, user_id)
        self.ensure_user_tabs(actor, user_id)
        worksheet = self.worksheet(self.SUBMISSIONS_TAB, rows=500, cols=8)
        worksheet.append_row([
            submission_id,
            actor,
            submission.get("date", ""),
            submission.get("split", ""),
            submission.get("week", ""),
            submission.get("day", ""),
            submission.get("logCount", ""),
            submission.get("createdAt", ""),
        ], value_input_option="RAW")
        return True


def sheets_store():
    global _SHEETS_STORE
    if _SHEETS_STORE is None:
        _SHEETS_STORE = GoogleSheetsStore()
    return _SHEETS_STORE


def sheets_connected():
    return sheets_store().connected


def sheets_connected_cached():
    return bool(_SHEETS_STORE and _SHEETS_STORE.connected)
