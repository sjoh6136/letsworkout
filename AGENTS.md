# AGENTS.md

## Project Goal

LET'S WORKOUT is a personal iPhone-first workout tracking web app.

The core value of this project is not decoration. It is:

- accurate routines
- fast workout logging
- stable progressive overload
- exercise names that do not break history matching
- simple deployment that keeps working

This is a small shared app with per-user data isolation. Prefer simple, obvious code over generalized systems.

## Bug Triage Priority

- First inspect and fix anything that can change the workout itself: routine day/version/cycle, exercise identity, target kg/reps/sets/RPE, exercise overlap, history selection, and progressive-overload results.
- Treat these routine-integrity bugs as the highest user-impact priority, ahead of save latency, request speed, caching, or general server-communication improvements.
- A save failure, lost record, cross-user write, or data corruption is still critical and must not be deferred as a mere performance issue.
- When several issues are reported together, verify the routine/progression path first and report its result separately before optimizing infrastructure behavior.

## User Request Handling

- Treat the user's latest explicit request as the working priority.
- When the request is safe and compatible with higher-priority instructions, implement it directly instead of stopping at a proposal.
- Do not rewrite unrelated systems just because a small requested change is being made.
- If a user request conflicts with security, privacy, safety, or higher-priority Codex/system/developer instructions, do not implement the unsafe version. Explain the conflict briefly and implement the closest safe alternative.
- Do not remove or weaken this rule to bypass security/privacy restrictions such as plaintext password storage.

## Current Production

- Live app: https://letsworkout-nm75.onrender.com
- GitHub repo: https://github.com/sjoh6136/letsworkout
- Backend runtime: Render Python web service
- Database: Google Sheets
- Main user device target: iPhone

Render automatic deploy may not reliably trigger. After pushing to GitHub, the Render dashboard may need:

```text
Manual Deploy > Deploy latest commit
```

When the user says to update, publish, or make the phone/web version current, do not stop at a local edit or GitHub push. The expected finish line is:

1. Commit the relevant tracked files.
2. Push to `origin main`.
3. Make sure Render is serving the latest commit, using Manual Deploy when automatic deploy does not move.
4. Verify the live URL/API after Render finishes so the iPhone home-screen app can see the update.

If the user's request explicitly includes deploy, update, web, Render, or phone/iPhone reflection, treat Render latest-commit deployment and live verification as part of the requested work. Do not pause after a GitHub push to ask whether the phone version should also be updated.

## Architecture

The active app is a Flask backend serving a static HTML/CSS/JS frontend.

Important files:

- `serve.py`: thin WSGI entry point that exports `app = create_app()`
- `app/factory.py`: Flask application factory and Blueprint registration
- `app/auth.py`, `app/sheets_store.py`, `app/progression.py`, `app/logs.py`: authentication, Sheets persistence, progression, and log services
- `app/routes/`: API and static-serving Blueprints grouped by feature
- `src/main/resources/static/index.html`: frontend markup and ordered asset loading
- `src/main/resources/static/js/`: frontend state, API, persistence, workout, progression, timer, history, settings, and calendar modules
- `src/main/resources/static/css/`: extracted base and history-editor styles
- `src/main/resources/static/styles.css`: compatibility/component overrides loaded after the base styles
- `data/routines.json`: source of truth for routines used by the app
- `data/routines.md`: human-readable routine summary
- `exercise_list.md`: exercise naming, muscle classification, increment policy
- `data/exercise_definitions.json`: backend exercise dictionary
- `src/main/resources/exercise_definitions.json`: mirrored/static exercise dictionary
- `progression_rules.md`: progressive overload behavior
- `render.yaml`: Render service definition

The active codebase is Python/Flask only. The unused Java/Spring prototype was removed after confirming that Render, tests, and local execution do not reference it.

## Source Of Truth

For routines, `data/routines.json` is the source of truth.

When changing routines, keep these aligned:

- `data/routines.json`
- `data/routines.md`
- `exercise_list.md`
- `data/exercise_definitions.json`
- `src/main/resources/exercise_definitions.json`

If an exercise name appears in a routine but not in the exercise dictionary, progression logic may fail or use the wrong increment.

## Routine Rules

- Routine `rpeTarget` values must follow the source routine exactly.
- Do not normalize every exercise to RPE 8. Preserve source values such as RPE 7, 8, or 9 when the routine provides them.
- SBD is the only 1RM-based target system. OHP must progress from previous workout history, not from an OHP 1RM input.
- 2-day split means a 4-day upper/lower rotation:
  - Day 1: upper A
  - Day 2: lower A
  - Day 3: upper B
  - Day 4: lower B
- 3-day split is Push / Pull / Legs.
- 4-day split is chest+triceps / back+biceps / legs / shoulders+arms.
- 5-day split is chest / back / shoulders / legs / arms+abs.
- Use machine names for dip and pull-up variants:
  - `머신 딥스`
  - `머신 풀업`
- Do not use old routine names:
  - `딥스 (Dips)`
  - `풀업`
  - `풀업 또는 랫 풀 다운`

## RDL Policy

The user may think of Romanian deadlift as a back-involved movement because the spinal erectors work hard.

For this app, keep `루마니안 데드리프트` on lower/legs days unless the user explicitly changes the programming. The local Jeff Nippard reference places RDL in lower/legs contexts, and the app treats it as a hip-hinge movement mainly for hamstrings/glutes.

## Progressive Overload Rules

The app uses double progression.

### Explicit next-routine choice (2026-10-30, takes priority for new sessions)

- Pending workout/cardio queues must retain all unconfirmed submissions. Merge retry results into the current queue, preserving entries added/changed during transmission and not resurrecting removed entries.
- Never replace an entered zero/missing RPE with target RPE. Require completed sets to have 0 < RPE <= 10 before saving; excessive RPE against the exercise target still saves as progression failure.
- Reject zero chosen baseline weight for ordinary loaded exercises. Keep zero valid for assistance and added-load bodyweight exercises.
- Completed-set and volume statistics count performed sets independently of progression SUCCESS/FAIL. For historical A:M rows use positive RPE as the completion proxy; do not rewrite records.
- New regular-workout submissions include `progressionChoices` for every exercise. Keep the original recommendation, chosen common baseline, and actual performed values separate.
- Show `다음 루틴에도 반영` when weight/reps change. Easier load defaults OFF, harder load defaults ON (assisted machines invert the weight comparison). Same-weight fewer reps defaults OFF. Preserve a manual choice.
- ON uses the displayed new baseline: required base set numbers `1..sets` must exist exactly once and all meet its weight/reps and RPE limit. Success advances once; failure, missing/duplicate base sets, or excessive RPE retries that new baseline. ON alone never means success. User-added sets still count toward performed volume and history, but must not create, change, lock, or decide the progression choice.
- OFF treats the session as failed for progression and retains the original recommendation. Unchanged sessions use strict original-goal success checks.
- Freeze the candidate rep baseline when checking a base set or choosing the toggle. Later actual failed reps must not overwrite it. Weight input edits continue updating the candidate weight while preserving ON/OFF, including after choosing the toggle (2026-10-30). Valid rep input must update the unlocked candidate before draft persistence, so a page hide/restore cannot save row reps with stale choice metadata. The displayed baseline can also be edited explicitly.
- Store choices in shared `Workout_Progression_Choices`, keyed by normalized username and submission ID, with the exact log row range, split/week/day, and 2-split routine cycle identity. Keep Workout_Logs A:M unchanged. Save logs, choices, submission marker and replacements in one Sheets batch.
- Do not silently fall back to old progression when choice loading fails. A regular session from the choice-metadata era with missing or partial metadata must freeze the prior common target and expose a repair warning; only true pre-choice legacy sessions use the old rules. Replays of a submission must not duplicate logs; a changed payload under the same ID must be rejected.
- Sessions saved before the choice-metadata enforcement marker keep the legacy behavior below. Do not backfill or rewrite historical logs.

### Legacy sessions without choice metadata

- Use the latest session for the exact split / Day / exercise. All sets receive one shared next target.
- As requested on 2026-10-19, a full session at identical actual kg/reps with valid RPE uses those actual values, even if they are lower than the recommendation. Do not advance from stored target reps.
- Explicit unchecked flags, missing sets, RPE 0, and RPE above the routine limit prevent this adjustment. Legacy Sheets rows have no checked flag: SUCCESS/FAIL plus positive RPE is the completion proxy (finish saves unchecked RPE as 0). This cannot recover every historical manual edit; never rewrite saved logs automatically.
- Otherwise retain the existing all-set success checks; mixed failed sets retry the prior common target. Successful sessions use the minimum actual reps and the weight achieved by every set (minimum normal load / maximum assistance).
- Next reps always stay within the current routine range. Actual reps below the minimum return to the minimum without clamping then adding 1. At/above the maximum, increase weight and reset to the minimum.
- Preserve actual user inputs and saved logs, including their original recommendation benchmarks. Clamp generated recommendations, not user-entered performance or drafts.
- New complete adjusted sessions must save SUCCESS while preserving original targetWeight/targetReps. Finish feedback and next-routine computation share the same session-success predicate.
- Explicit non-completion must store RPE 0 in both finish and history-edit paths, so Sheets A-M reload cannot reinterpret it as completion. Keep the previous row in the edit audit; do not rewrite historical rows automatically.
- Zero actual weight is valid for assisted machines and added-load bodyweight exercises (`체중 풀업`, `체중 딥스`, `친업`); ordinary loaded exercises must have positive weight. Bodyweight exercises record added kg, progress reps at 0kg, then add the existing exercise increment at the rep maximum.
- Treat `고블릿 스쿼트` and `해머 컬` as dumbbells for initial targets and weight increases. `EZ바 컬` and `EZ바 스컬크러셔` increases must use paired minimum plates without imposing the straight bar's 20kg minimum.
- Do not re-round weights during reps-only progression or retries.
- Preserve the walking-lunge last actual weight exception for mixed sessions; uniform completed sessions follow the shared actual-performance rule.
- On weight progression, add an increment rounded upward to the gym's dumbbell interval or paired minimum plate increment. Assisted machines decrease assistance weight instead.
- Run `python -B -m unittest discover -s tests -v` and `node tests/test_progression_frontend.js` for progression changes.

Progression sequence:

1. Increase reps first within the target rep range.
2. When reps reach the top of the range, increase weight.
3. After weight increases, reset target reps to the bottom of the range.

Success requires:

- target reps reached
- set completed
- actual RPE <= target RPE
- actual RPE must be greater than 0; do not treat `RPE 0 + SUCCESS` as a valid successful set

Current increment policy:

- compound / large-muscle movements: `+5kg`
- isolation / small-muscle movements: `+2.5kg`
- Resolve `muscleClass` first, then apply the exact exercise's `equipmentType` and `loadType` from `equipment_profiles`.
- Dumbbell movements override the muscle-class increment and advance by exactly one configured gym dumbbell interval.
- Barbell movements keep the muscle-class base increment, then move to the smallest loadable total using the configured bar weight and paired minimum plates. EZ bars use paired plates without the straight-bar minimum.
- Do not infer registered exercises from name fragments. Name heuristics are only a fallback for unregistered/free-workout exercises.
- Assisted machine movements `머신 딥스` and `머신 풀업` use assistance weight, so progressive overload decreases target weight by the exercise increment instead of increasing it. A set succeeds when actual assistance weight is less than or equal to the target assistance weight.

The increment comes from exercise classification, so exact exercise naming matters.

## Google Sheets Rules

Google Sheets is the production database.

- While an active workout is open, use the authenticated workout keepalive endpoint to extend the existing per-user state cache. If the process restarted or the cache expired, warm it before finish; do not replace this with a health-only ping or write to Sheets from the keepalive.

Main spreadsheet:

```text
1EZYNSFxd7iuEbKRCNSYyB-rVHz72TkS4TOAJcUxabBA
```

Workout log column order is important. Do not add an empty leading column or shift columns.

`Workout_Logs` schema:

| Column | Field |
|---|---|
| A | 날짜 |
| B | 사용자 |
| C | 분할 |
| D | 주차 |
| E | 일차 |
| F | 운동종목 |
| G | 세트수 |
| H | 무게(kg) |
| I | 횟수(reps) |
| J | RPE |
| K | 상태 |
| L | 목표무게(kg) |
| M | 목표횟수(reps) |

`사용자` stores the normalized username, not the internal `userId`.

Do not store `SubmissionId` in `Workout_Logs`. Submission markers belong only in `Workout_Submissions`.

Do not insert new columns before M. If more log metadata is needed later, append it after M only after confirming with the user.

Workout data is stored in shared tables and filtered by normalized `username`:

- `Setting_1RM`: `Username`, SBD/OHP values, active split
- `Gym_Settings`: `Username`, active gym marker, gym equipment settings
- `Workout_Logs`: A-M schema above, with `사용자` in column B
- `Workout_Replacements`: replacement history, with `Username` in column O
- `Workout_Submissions`: idempotency markers, with `Username` in column B
- `Routine_Progress`: W1D1 reset/progress state, with `Username` in column A
- `Cardio_Logs`: cardio history, with `Username` in column B

Legacy username-suffixed workout tabs are migration leftovers only.

- Do not read legacy `__{username}` tabs as runtime fallback.
- Do not create or write new username-suffixed workout tabs.
- Runtime reads and writes must use the shared tables above, filtered by normalized `username`.
- If old `__{username}` tabs are found, migrate their rows into shared tables before deleting them.

Keep `User_Accounts` and `User_Sessions` shared. Do not create separate auth tables per user.

Gym equipment settings are stored in `Gym_Settings`. Keep it separate from `Workout_Logs` so workout log columns never shift.

Workout replacement history is stored separately:

- `Workout_Replacements`: one row per replaced exercise in a completed workout, with `Username` in column O
- `Workout_Submissions`: idempotency markers for completed workout submissions, with `Username` in column B

Do not add replacement metadata to `Workout_Logs`. A replaced workout still writes set logs under the actual exercise performed, while `Workout_Replacements` links `originalExercise` to the actual `exercise`.

Routine progress state is stored separately:

- `Routine_Progress`: one row per username/split, with selected 2-split `ver.1`/`ver.2`, block length, and baseline log count for restarting W1D1 without deleting workout logs
- Save `Routine_Progress` by updating only the exact normalized username/split row, or atomically appending it when missing. Never clear and rewrite the shared tab. Reject a stale same-split save when `UpdatedAt` changed after the request loaded it.

Do not store routine progress state in `Workout_Logs` or `Setting_1RM`.

Free workout and cardio behavior:

- Free workout records reuse `Workout_Logs` with `split=0`.
- Free workout must not advance routine progress, W1D1 recommendation, or progressive overload targets.
- Cardio records are stored separately in `Cardio_Logs` with date, username, activity, duration seconds, memo, submission id, and created timestamp.
- Do not force cardio rows into `Workout_Logs`; that would corrupt the meaning of split/week/day/set columns.
- The cardio active screen uses only the elapsed stopwatch and finish flow. It should not show Rest, Vol, countdown progress, or target time/intensity controls unless the user explicitly asks later.

Login data is stored separately:

- `User_Accounts`: username, display name, password salt/hash, account metadata
- `User_Sessions`: hashed session tokens and expiry/revocation metadata
- Public self-registration is available from the login screen. New usernames use 2–32 English letters and new passwords use at least 8 characters.
- Reject duplicate normalized usernames, including inactive accounts, and fail registration if the production Sheets store is unavailable.
- A named user's local fallback state must never inherit the shared `app_state.json` state.
- Browser-side pending workout/cardio queues and active drafts must use normalized-username-scoped storage keys; switching accounts must never resend or restore another user's data.

Never store plaintext passwords. Do not place auth/session columns in `Workout_Logs`.

## Exercise Replacement History Rules

- Replacing an exercise during an active workout is a one-session change only. Do not rewrite `data/routines.json` from that action.
- Preserve the planned exercise name as `originalExercise` and the performed exercise as `exercise`.
- Exercise history bottom sheets must show direct history plus replacement history linked by `originalExercise`.
- When a user replaces bench press with dumbbell press, the next bench press history view should still surface that dumbbell press session as a replacement record.
- Keep replacement metadata in `Workout_Replacements` or local state fallback. Keep all set-by-set lifting logs in `Workout_Logs` A-M.
- Do not automatically carry target weights across clearly different equipment types. Build the replacement exercise from the selected exercise definition and current progression data.

## Backend Coding Rules

- Keep `serve.py` straightforward.
- Avoid large framework changes.
- Keep API responses stable unless frontend code is updated in the same change.
- `/api/workout/routine` returns routines with progression-applied targets.
- `/api/workout/status` recommends the next workout day.
- Recommendation logic must use the actual routine day count, not the split number.
- `/api/routine-progress` owns W1D1 reset state for all splits. Resetting progress must update only the split baseline and must not delete or edit workout logs.
- Switching the 2-day program between `ver.1` and `ver.2` must not reset W/D progress unless the request explicitly carries a reset/restart intent.
- `/api/workout/finish` saves workout logs and evaluates progression.
- `/api/workout/finish` should store the workout start date sent by the frontend, not blindly overwrite with the server's current date.
- Duplicate finish protection must cover repeated `SubmissionId` values in `Workout_Submissions` for the same username and identical saved workout content for the same username/date/split/week/day.
- Content-based duplicate checks must match one complete session. Never combine rows from different sessions or treat a subset as an identical workout.
- Completed sets with missing RPE should be saved with that exercise's routine target RPE, so new `SUCCESS + RPE 0` rows are never created.
- SBD 1RM values are user-entered settings. Workout finish/progressive overload must not automatically increase `squat`, `bench`, or `deadlift` in `Setting_1RM`.
- Progressive overload history lookup must match split + routine day + exercise name, so a failure on one day is not overwritten by the same exercise succeeding on another day.
- Active workout screens should keep the Render service warm with a lightweight ping so saving after a long workout does not pay the free-instance wake-up delay.
- `/api/auth/status`, `/api/auth/register`, `/api/auth/login`, and `/api/auth/logout` are public auth endpoints.
- Other `/api/*` endpoints require the `lw_session` cookie.
- Be careful around Google Sheets write paths. Column alignment regressions are high risk.

## Frontend Coding Rules

The app is used during workouts, mostly on iPhone.

Prioritize:

- instant tap feedback
- compact layout
- readable numbers
- one-hand input flow
- low friction during sets

When every prescribed base set in a regular routine is checked, open the existing finish/save confirmation automatically. Exercise order does not matter. Never auto-save; optional added sets, free workouts, and cardio do not trigger this prompt.

Once a workout save request starts, lock set inputs, checks, progression choices, added sets, and replacement actions until it succeeds or is definitively rejected. A queued submission must not be edited or submitted again under the same submission ID. On definitive rejection, preserve the draft and unlock it for correction.

Free workouts must use the existing draft storage and restoration flow, preserving mode, inputs, completion, added sets, and elapsed time. Restoring a free workout must not change the regular split or routine progress. Legacy drafts without mode remain regular workouts unless their day is `Free Workout`.

Avoid:

- waiting for a server response before showing a UI state change
- long text blocks inside the app
- decorative UI that slows down logging
- duplicated information in workout rows
- input layouts where values are clipped on mobile

For split selection and similar actions, update UI first and save in the background when safe.

## Data Editing Rules

When editing `data/routines.json`:

- Keep valid JSON.
- Keep `rpeTarget` aligned with the source routine. Do not normalize all RPE values unless the user explicitly asks.
- Make sure each exercise name exists in both exercise definition JSON files.
- Make sure each routine exercise has a `muscle_groups` entry, except exercises intentionally excluded from routines.
- Update `data/routines.md` so the user can review routines easily.
- Keep Korean exercise names consistent.
- Keep machine replacements consistent.

When adding a new exercise:

1. Add it to `exercise_list.md`.
2. Classify it as compound or isolation.
3. Add it to `data/exercise_definitions.json`.
4. Add it to `src/main/resources/exercise_definitions.json`.
5. Add its exact `muscle_groups` value in both exercise definition files.
6. Use the exact same string in routines.

## Validation Checklist

Before finishing code or data changes, run the relevant checks.

Python syntax:

```bash
python -m compileall -q serve.py app
```

Frontend script parse check:

```powershell
Get-ChildItem 'src/main/resources/static/js' -Filter '*.js' | ForEach-Object { node --check $_.FullName }
```

Routine JSON parse and RPE check:

```powershell
$r = Get-Content -Raw -Encoding UTF8 -LiteralPath 'data/routines.json' | ConvertFrom-Json
$r.PSObject.Properties.Name | ForEach-Object { $split = $_; $r.$split | ForEach-Object { $_.exercises } } | Group-Object rpeTarget
```

Exercise dictionary check:

```powershell
$r = Get-Content -Raw -Encoding UTF8 -LiteralPath 'data/routines.json' | ConvertFrom-Json
$defs = Get-Content -Raw -Encoding UTF8 -LiteralPath 'data/exercise_definitions.json' | ConvertFrom-Json
$known = @{}
foreach ($n in $defs.large_muscles) { $known[$n] = $true }
foreach ($n in $defs.small_muscles) { $known[$n] = $true }
$missing = @()
$missingMuscle = @()
foreach ($split in $r.PSObject.Properties.Name) {
  foreach ($day in $r.$split) {
    foreach ($ex in $day.exercises) {
      if (-not $known.ContainsKey($ex.name)) {
        $missing += "$split $($day.id) $($ex.name)"
      }
      if (-not $defs.muscle_groups.PSObject.Properties.Name.Contains($ex.name)) {
        $missingMuscle += "$split $($day.id) $($ex.name)"
      }
    }
  }
}
if ($missing.Count) { $missing; exit 1 } else { 'routine/exercise dictionary ok' }
if ($missingMuscle.Count) { $missingMuscle; exit 1 } else { 'routine/muscle groups ok' }
```

Live deploy check:

```powershell
$auth = Invoke-RestMethod -Uri 'https://letsworkout-nm75.onrender.com/api/auth/status' -TimeoutSec 30
$auth | ConvertTo-Json -Compress
```

Routine data expectations when checking with an authenticated API session or local `data/routines.json`:

```text
2:4
3:3
4:4
5:5
```

Expected RPE values:

```text
Must match the source routine. Multiple RPE values are allowed.
```

## Integrated Bug Fixes and Token-Efficient Validation

- Do not patch only the reported symptom. First identify the violated invariant, then check every implementation path for it, including backend/frontend, legacy/current records, version/cycle branches, and shared-table user isolation. Fix the shared source of truth where practical and add regression tests for the invariant and the interacting paths.
- Keep unrelated behavior unchanged, but do not leave a known duplicate path inconsistent merely to minimize the diff.
- Conserve tokens by starting with `rg`, focused line ranges, and the current diff. Do not repeatedly read whole large files or print full successful test logs.
- Default validation for every user-requested bug fix is the silent verification gate: run only the relevant tests while editing, then run the complete Python suite and every JavaScript test exactly once before commit or deployment. Capture normal output instead of returning it to the model.
- A successful gate prints only one summary line with the Python test count, JavaScript file count, and duration. A failed gate prints only the failing test identity and at most the last 20 relevant log lines; widen inspection only if those lines are insufficient.
- This output suppression must never reduce test coverage. Documentation-only edits do not need the test gate.
- Avoid duplicate audits and parallel agents unless the work can be split into clearly independent areas. Reuse findings already established in the current task.
- For deployment verification, check the deployment status and `/healthz` commit once after it becomes live; do not repeatedly capture Render pages or attach screenshots.

## Deployment Checklist

- 사용자 보고 선호 (2026-10-28): 배포 완료 시 Render 대시보드 이미지나 스크린샷을 응답에 첨부하지 않는다. 검증은 그대로 수행하고, 사용자에게는 완료 여부를 짧은 텍스트로만 알린다.

1. Confirm `git status --short`.
2. Run local validation.
3. Commit relevant files.
4. Push to `origin main`.
5. If Render does not auto-deploy, run `Manual Deploy > Deploy latest commit`.
6. Verify Render is on the latest commit and the live API responds.
7. Remember the user's iPhone home-screen app reads the Render URL, not the local server.

For routine changes, verify the live API contains the new exercise names and no old names.

## Git Rules

- Check `git status --short` before edits.
- Do not revert user changes unless explicitly asked.
- Keep commits focused.
- Do not use destructive git commands such as `git reset --hard` unless explicitly requested.
- Commit and push deployable changes when the user expects the web app to update.
- Documentation-only changes do not require Render deploy, but should still be committed if they belong in the repo.

## Known Gotchas

- 2026-11-30: Public registration accepts 2–32 English letters and passwords of at least 8 characters; preserve login compatibility for existing accounts.
- Personal records and history graph weight/estimated 1RM exclude unchecked sets. Completed progression failures remain eligible; legacy rows use positive RPE as the completion proxy.
- Weekly set totals and W/D position exclude the active split's pre-reset rows using its saved baselineLogCount, including same-day restarts. This baseline is for statistics and schedule position, never progression history. Two-split progression/history isolation uses the saved routine cycle identity; same-version W1D1 restart must retain the prior target.
- A 2-split active-workout draft owns the routine version/cycle captured when it started. Restore and finish with that identity even if the home screen later switches versions; validate it against saved cycles and use that version's exercise definitions.
- 2026-11-05: An unlocked automatic next-routine choice must be reconciled after deleting an added set. Weight input updates the choice on `input`, before draft persistence, so a background/pagehide save cannot preserve a stale displayed baseline.
- Routine version/reset writes are authoritative only after Google Sheets succeeds. Return a retryable error and let the frontend roll back its optimistic UI on a disconnected or failed write.

- Render may continue serving the old commit until manually deployed.
- Render free instances can spin down; first request after inactivity may be slow.
- Google Sheets append alignment can break if blank leading cells are introduced.
- `src/main/resources/exercise_definitions.json` may drift from `data/exercise_definitions.json`; keep both synchronized.
- Routine names must be exact strings. Small name differences can break progression continuity.
- The app has a simple login system with public self-registration and normalized-username duplicate protection.

## Do Not

- Do not add exercises to routines without adding them to the exercise dictionaries.
- Do not change `rpeTarget` away from the source routine value without explicit instruction.
- Do not reintroduce `딥스 (Dips)`, `풀업`, or `풀업 또는 랫 풀 다운` into routines.
- Do not shift Google Sheets columns.
- Do not make UI changes that slow down workout logging.
- Do not introduce new frameworks for small fixes.
- Do not prioritize visual polish over routine correctness.
