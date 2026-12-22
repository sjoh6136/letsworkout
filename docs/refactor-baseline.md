# Refactor baseline

Captured before the modular refactor on branch `refactor/modular-architecture`.

## Source baseline

- Commit: `b1f158dea0a58c6c87ad39c5f89ea84536fb7c4b`
- Runtime entry point: `gunicorn serve:app --bind 0.0.0.0:$PORT`
- `serve.py`: 3,891 lines
- `src/main/resources/static/index.html`: 9,832 lines
- `src/main/resources/static/styles.css`: 1,788 lines
- Test files: 7 Python + 14 JavaScript = 21
- Baseline result: Python 109 tests passed; all 14 JavaScript test files passed.

## Global HTTP contract

- `/api/auth/status`, `/api/auth/register`, `/api/auth/login`, and `/api/auth/logout` are public.
- Every other `/api/*` route requires the `lw_session` cookie.
- Authenticated API requests may send `X-LW-Expected-Username`. A mismatch returns HTTP 409 with
  `{error: "account_changed", message, accountChanged: true, retryable: false}` and the
  `X-LW-Account-Changed: 1` response header.
- Missing authentication returns HTTP 401 with `{error: "unauthorized", setupRequired}`.
- Settings persistence failures use HTTP 503 with `{error, message, retryable: true}`.
- HTML shell responses use no-cache headers. CORS headers remain controlled by `ALLOWED_ORIGIN`.

## Registered Flask routes

The 25 routes below are the complete `app.url_map` baseline, including the two static-shell routes.
Fields shown for JSON responses are top-level keys; nested routine, log, gym, user, and progression
objects retain their existing shapes.

| Method | Route | Request contract | Success response contract |
|---|---|---|---|
| GET | `/` | none | `index.html` |
| GET | `/<path:path>` | path | static file, SPA `index.html` fallback, or `{error}` 404 for invalid/API paths |
| GET | `/healthz` | none | `{ok, release, commit}` |
| POST | `/api/auth/register` | `{username, password, displayName?}` | `{authenticated, user, setupRequired}` + session cookie |
| POST | `/api/auth/login` | `{username, password}` | `{authenticated, user, setupRequired}` + session cookie |
| POST | `/api/auth/logout` | none | `{success, authenticated}` + cleared session cookie |
| GET | `/api/auth/status` | session cookie optional | `{authenticated, user, setupRequired, sheetsConnected}` |
| POST | `/api/workout/keepalive` | none | HTTP 204, empty body |
| GET | `/api/workout/settings` | none | `{oneRms, sheetsConnected}` |
| POST | `/api/workout/settings` | partial 1RM/settings object (`squat`, `bench`, `deadlift`, `ohp`, `activeSplit`) | persisted `oneRms` object |
| GET | `/api/workout/bootstrap` | none | `{oneRms, sheetsConnected, gyms, activeGymId, exerciseDefinitions, routine, status, routineProgress, twoDayProgram, logs, replacements, cardioLogs}` |
| GET | `/api/workout/routine` | none | split-keyed routine object with progression targets |
| GET | `/api/workout/status` | none | `{sheetsConnected, routineDayCount, week, programDay, completedSessions, lastCompletedDay, nextRecommendedDay, routineProgress, twoDayProgram}` |
| GET | `/api/routine-progress` | none | `{progress, active, twoDayProgram, routine, status}` |
| POST | `/api/routine-progress` | `{split, expectedUpdatedAt, reset?, version?, blockLength?}` | `{progress, active, twoDayProgram, routine, status}` |
| GET | `/api/two-day-program` | none | current two-day program/progress payload |
| POST | `/api/two-day-program` | `{expectedUpdatedAt, reset?, version?, blockLength?}` | current two-day program/progress payload |
| GET | `/api/workout/logs` | none | workout-log array |
| POST | `/api/workout/logs/<int:row_number>/edit` | `{rowVersion, editId, undo?, weight, reps, rpe, completed}` | `{saved, rowVersion}` |
| GET | `/api/cardio/logs` | none | cardio-log array |
| GET | `/api/workout/replacements` | none | replacement-history array |
| POST | `/api/cardio/finish` | `{date?, activity?, durationSeconds, memo?, submissionId?}` | `{status, feedback, sheetsConnected, totalVolume, completedSets, totalSets, progressReport, weeklyMuscleSets, submissionId?, duplicate?}` |
| POST | `/api/workout/finish` | `{split, week, day, date, startedAt, submissionId, logs, replacements?, progressionChoices?, routineVersion?, cycleId?}` | workout feedback plus `{sheetsConnected, replacementHistorySaved?, submissionId, progressionChoicesSaved?, saveTimingMs?, duplicate?}` |
| GET | `/api/workout/gyms` | none | `{activeGymId, gyms}` |
| POST | `/api/workout/gyms` | `{name?, barbellWeight?, availablePlates?, dumbbellInterval?}` | `{success, activeGymId, gyms, activeGym}` |
| PUT | `/api/workout/gyms/<gym_id>` | partial gym object | `{success, activeGymId, gyms, activeGym}` |
| DELETE | `/api/workout/gyms/<gym_id>` | none | `{success, gyms}` |
| POST | `/api/workout/gyms/select/<gym_id>` | none | `{success, activeGymId, gyms, activeGym}` |
| POST | `/api/workout/gyms/<gym_id>/reset-machine` | optional `exercise` query parameter | `{success}` |
| GET | `/api/exercises` | none | exercise-definitions object |

The table has 30 method rows because five registered routes accept two HTTP methods. It still maps to
exactly 25 Flask URL rules.

## Error/status baseline

- Validation errors: HTTP 400 with `{error}` or `{error, message, retryable: false}`.
- Authentication failure: HTTP 401.
- Stale routine-progress or edited-row conflicts: HTTP 409.
- Missing gym/static/API resource: HTTP 404.
- Google Sheets unavailable or an unverified write: HTTP 503 with a retryable error.
- Duplicate workout/cardio submission: HTTP 200 success payload with `duplicate: true` where currently provided.

## Google Sheets schema baseline

Active shared tabs (11):

1. `Setting_1RM`
2. `Gym_Settings`
3. `Workout_Logs`
4. `Workout_Replacements`
5. `Workout_Submissions`
6. `Routine_Progress`
7. `Cardio_Logs`
8. `User_Accounts`
9. `User_Sessions`
10. `Workout_Progression_Choices`
11. `Workout_Log_Edits`

`Workout_Logs` remains exactly A:M:

| Column | Field |
|---|---|
| A | Date |
| B | normalized username |
| C | Split |
| D | Week |
| E | Day |
| F | Exercise |
| G | Set number |
| H | Actual weight |
| I | Actual reps |
| J | Actual RPE |
| K | Status |
| L | Target weight |
| M | Target reps |

The backup tabs `Cleanup_Backup_20260811` and `RPE_Cleanup_Backup_20260811` are out of scope and must
not be changed or deleted.

## Refactor invariants

The refactor must preserve these already-fixed behaviors from `BUG_FIX_BACKLOG.md`:

- Account-scoped browser state, request-generation cancellation, expected-user validation, and
  cross-tab account-change handling.
- Settings/routine/gym writes report success only after Google Sheets confirms persistence; failures
  remain retryable 503 responses and preserve user input.
- Active workouts retain their start split, week/day order, routine version, and cycle through draft,
  restore, finish, and retry paths.
- Session ordering uses the actual captured start time rather than delayed Sheets append order.
- `Workout_Logs` stays A:M; progression choices, submissions, replacements, and edit audits stay in
  their separate shared tables filtered by normalized username.
- Empty sessions do not save or advance routine position. Pending or in-flight submissions cannot be
  edited or submitted twice under the same submission ID.

