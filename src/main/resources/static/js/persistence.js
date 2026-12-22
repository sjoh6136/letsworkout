        const PENDING_WORKOUT_SUBMISSIONS_KEY = "lw_pending_workout_submissions_v1";
        const PENDING_CARDIO_SUBMISSIONS_KEY = "lw_pending_cardio_submissions_v1";
        const ACTIVE_WORKOUT_DRAFT_DB_NAME = "letsworkout_active_draft_db";
        const ACTIVE_WORKOUT_DRAFT_DB_VERSION = 1;
        const ACTIVE_WORKOUT_DRAFT_STORE = "drafts";
        const ACTIVE_WORKOUT_DRAFT_ID = "active";
        const ACTIVE_WORKOUT_DRAFT_SIGNAL_KEY = "lw_active_workout_draft_signal_v2";
        const ACTIVE_WORKOUT_DRAFT_FALLBACK_KEY = "lw_active_workout_draft_fallback_v2";
        const LEGACY_ACTIVE_WORKOUT_DRAFT_KEY = "lw_active_workout_draft_v1";
        const ACTIVE_WORKOUT_DRAFT_STALE_MS = 48 * 60 * 60 * 1000;

        function currentStorageOwner() {
            return String(authUser?.username || "").trim().toLowerCase();
        }

        function accountStorageKey(baseKey, owner = currentStorageOwner()) {
            const normalizedOwner = String(owner || "").trim().toLowerCase();
            return normalizedOwner ? `${baseKey}:${normalizedOwner}` : `${baseKey}:anonymous`;
        }

        function generateSubmissionId() {
            if (window.crypto && typeof window.crypto.randomUUID === "function") {
                return window.crypto.randomUUID();
            }
            return `submission_${Date.now()}_${Math.random().toString(16).slice(2)}`;
        }

        function generateDraftId() {
            return `draft_${generateSubmissionId()}`;
        }

        function loadPendingWorkoutSubmissions(owner = currentStorageOwner()) {
            try {
                const normalizedOwner = String(owner || "").trim().toLowerCase();
                if (!normalizedOwner) return [];
                const raw = localStorage.getItem(accountStorageKey(PENDING_WORKOUT_SUBMISSIONS_KEY, normalizedOwner));
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed) ? parsed : [];
            } catch (err) {
                console.error("pending 운동 기록 로드 실패", err);
                return [];
            }
        }

        function savePendingWorkoutSubmissions(items, owner = currentStorageOwner()) {
            try {
                const normalizedOwner = String(owner || "").trim().toLowerCase();
                if (!normalizedOwner) return false;
                const storageKey = accountStorageKey(PENDING_WORKOUT_SUBMISSIONS_KEY, normalizedOwner);
                if (!items.length) {
                    localStorage.removeItem(storageKey);
                    return true;
                }
                const ownedItems = items.map(item => ({ ...item, _storageOwner: normalizedOwner }));
                localStorage.setItem(storageKey, JSON.stringify(ownedItems));
                return true;
            } catch (err) {
                console.error("pending 운동 기록 저장 실패", err);
                return false;
            }
        }

        function queuePendingWorkoutSubmission(payload) {
            const pending = loadPendingWorkoutSubmissions();
            const next = pending.filter(item => item.submissionId !== payload.submissionId);
            next.push({
                ...payload,
                _storageOwner: currentStorageOwner(),
                pendingQueuedAt: payload.pendingQueuedAt || Date.now(),
                pendingAttempts: parseInt(payload.pendingAttempts, 10) || 0,
                pendingLastAttemptAt: payload.pendingLastAttemptAt || 0,
                pendingLastError: payload.pendingLastError || ""
            });
            const saved = savePendingWorkoutSubmissions(next);
            if (saved) schedulePendingWorkoutRetry(PENDING_WORKOUT_RETRY_DELAY_MS);
            return saved;
        }

        function removePendingWorkoutSubmission(submissionId, owner = currentStorageOwner()) {
            if (!submissionId) return;
            savePendingWorkoutSubmissions(loadPendingWorkoutSubmissions(owner).filter(item => item.submissionId !== submissionId), owner);
        }

        function isActiveWorkoutSubmissionId(submissionId) {
            if (!submissionId) return false;
            return submissionId === activeFinishPendingSubmissionId
                || (!!activeWorkoutDay && submissionId === activeWorkoutSubmissionId);
        }

        function hasPendingActiveWorkoutSubmission() {
            const submissionIds = new Set([activeFinishPendingSubmissionId, activeWorkoutSubmissionId].filter(Boolean));
            return submissionIds.size > 0
                && loadPendingWorkoutSubmissions().some(item => submissionIds.has(item.submissionId));
        }

        function workoutInteractionShouldBeLocked() {
            return isFinishingWorkout || hasPendingActiveWorkoutSubmission();
        }

        function setWorkoutInteractionLocked(locked = workoutInteractionShouldBeLocked()) {
            const container = document.getElementById("workout-container");
            if (!container) return;
            container.setAttribute("aria-busy", String(!!locked));
            container.querySelectorAll("input, button").forEach(control => {
                if (locked) {
                    if (!control.disabled) {
                        control.disabled = true;
                        control.dataset.workoutSaveLocked = "true";
                    }
                } else if (control.dataset.workoutSaveLocked === "true") {
                    control.disabled = false;
                    delete control.dataset.workoutSaveLocked;
                }
            });
        }

        function schedulePendingWorkoutRetry(delayMs = PENDING_WORKOUT_BACKGROUND_RETRY_MS) {
            if (pendingWorkoutRetryTimer) {
                clearTimeout(pendingWorkoutRetryTimer);
                pendingWorkoutRetryTimer = null;
            }
            if (!loadPendingWorkoutSubmissions().length) return;
            pendingWorkoutRetryTimer = setTimeout(() => {
                pendingWorkoutRetryTimer = null;
                retryPendingWorkoutSubmissions();
            }, delayMs);
        }

        function loadPendingCardioSubmissions(owner = currentStorageOwner()) {
            try {
                const normalizedOwner = String(owner || "").trim().toLowerCase();
                if (!normalizedOwner) return [];
                const raw = localStorage.getItem(accountStorageKey(PENDING_CARDIO_SUBMISSIONS_KEY, normalizedOwner));
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed) ? parsed : [];
            } catch (err) {
                console.error("pending 유산소 기록 로드 실패", err);
                return [];
            }
        }

        function savePendingCardioSubmissions(items, owner = currentStorageOwner()) {
            try {
                const normalizedOwner = String(owner || "").trim().toLowerCase();
                if (!normalizedOwner) return false;
                const storageKey = accountStorageKey(PENDING_CARDIO_SUBMISSIONS_KEY, normalizedOwner);
                if (!items.length) {
                    localStorage.removeItem(storageKey);
                    return true;
                }
                const ownedItems = items.map(item => ({ ...item, _storageOwner: normalizedOwner }));
                localStorage.setItem(storageKey, JSON.stringify(ownedItems));
                return true;
            } catch (err) {
                console.error("pending 유산소 기록 저장 실패", err);
                return false;
            }
        }

        function readLegacyPendingSubmissions(storageKey) {
            try {
                const raw = localStorage.getItem(storageKey);
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed) ? parsed : [];
            } catch (err) {
                console.warn("legacy pending 기록 로드 실패", err);
                return [];
            }
        }

        function mergePendingBySubmissionId(current, legacy) {
            const merged = [...current];
            const known = new Set(merged.map(item => item?.submissionId).filter(Boolean));
            for (const item of legacy) {
                if (!item?.submissionId || known.has(item.submissionId)) continue;
                merged.push(item);
                known.add(item.submissionId);
            }
            return merged;
        }

        function partitionLegacyPendingSubmissions(items, owner) {
            const claimable = [];
            const preserved = [];
            for (const item of items) {
                const itemOwner = String(item?._storageOwner || "").trim().toLowerCase();
                if (!item?.submissionId || (itemOwner && itemOwner !== owner)) {
                    preserved.push(item);
                } else {
                    claimable.push(item);
                }
            }
            return { claimable, preserved };
        }

        function migrateLegacyPendingSubmissions() {
            const owner = currentStorageOwner();
            if (!owner) return false;
            const workoutParts = partitionLegacyPendingSubmissions(readLegacyPendingSubmissions(PENDING_WORKOUT_SUBMISSIONS_KEY), owner);
            const cardioParts = partitionLegacyPendingSubmissions(readLegacyPendingSubmissions(PENDING_CARDIO_SUBMISSIONS_KEY), owner);
            const total = workoutParts.claimable.length + cardioParts.claimable.length;
            if (!total) return false;

            const accepted = confirm(`이 브라우저에 이전 버전의 미전송 운동 기록 ${total}개가 있습니다.\n${owner} 계정으로 복구할까요?\n\n취소하면 기록은 삭제하지 않고 그대로 보관합니다.`);
            if (!accepted) return false;

            let migrated = false;
            if (workoutParts.claimable.length) {
                const merged = mergePendingBySubmissionId(loadPendingWorkoutSubmissions(), workoutParts.claimable);
                if (savePendingWorkoutSubmissions(merged)) {
                    if (workoutParts.preserved.length) {
                        localStorage.setItem(PENDING_WORKOUT_SUBMISSIONS_KEY, JSON.stringify(workoutParts.preserved));
                    } else {
                        localStorage.removeItem(PENDING_WORKOUT_SUBMISSIONS_KEY);
                    }
                    migrated = true;
                }
            }
            if (cardioParts.claimable.length) {
                const merged = mergePendingBySubmissionId(loadPendingCardioSubmissions(), cardioParts.claimable);
                if (savePendingCardioSubmissions(merged)) {
                    if (cardioParts.preserved.length) {
                        localStorage.setItem(PENDING_CARDIO_SUBMISSIONS_KEY, JSON.stringify(cardioParts.preserved));
                    } else {
                        localStorage.removeItem(PENDING_CARDIO_SUBMISSIONS_KEY);
                    }
                    migrated = true;
                }
            }
            return migrated;
        }

        function queuePendingCardioSubmission(payload) {
            const pending = loadPendingCardioSubmissions();
            const next = pending.filter(item => item.submissionId !== payload.submissionId);
            next.push({
                ...payload,
                _storageOwner: currentStorageOwner(),
                pendingQueuedAt: payload.pendingQueuedAt || Date.now(),
                pendingAttempts: parseInt(payload.pendingAttempts, 10) || 0,
                pendingLastAttemptAt: payload.pendingLastAttemptAt || 0,
                pendingLastError: payload.pendingLastError || ""
            });
            const saved = savePendingCardioSubmissions(next);
            if (saved) schedulePendingCardioRetry(PENDING_WORKOUT_RETRY_DELAY_MS);
            return saved;
        }

        function removePendingCardioSubmission(submissionId, owner = currentStorageOwner()) {
            if (!submissionId) return;
            savePendingCardioSubmissions(loadPendingCardioSubmissions(owner).filter(item => item.submissionId !== submissionId), owner);
        }

        function schedulePendingCardioRetry(delayMs = PENDING_WORKOUT_BACKGROUND_RETRY_MS) {
            if (pendingCardioRetryTimer) {
                clearTimeout(pendingCardioRetryTimer);
                pendingCardioRetryTimer = null;
            }
            if (!loadPendingCardioSubmissions().length) return;
            pendingCardioRetryTimer = setTimeout(() => {
                pendingCardioRetryTimer = null;
                retryPendingCardioSubmissions();
            }, delayMs);
        }

        function finishErrorMessage(err) {
            if (!err) return "저장 요청 실패";
            return err.message || readNetworkError(err);
        }

        async function sendWorkoutFinishPayload(payload) {
            const res = await apiFetch("/api/workout/finish", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                timeoutMs: FINISH_REQUEST_TIMEOUT_MS
            }, 0);
            if (res.ok) return await res.json();

            const message = await readApiError(res);
            const err = new Error(message);
            err.status = res.status;
            err.retryable = RETRYABLE_STATUS_CODES.has(res.status);
            throw err;
        }

        async function submitWorkoutPayloadWithRetry(payload, attempts = 1) {
            let lastError = null;
            for (let attempt = 0; attempt < attempts; attempt++) {
                try {
                    return await sendWorkoutFinishPayload(payload);
                } catch (err) {
                    lastError = err;
                    if (err.retryable === false || attempt === attempts - 1) break;
                    await delay(700 * (attempt + 1));
                }
            }
            throw lastError || new Error("저장 요청 실패");
        }

        async function sendCardioFinishPayload(payload) {
            const res = await apiFetch("/api/cardio/finish", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                timeoutMs: FINISH_REQUEST_TIMEOUT_MS
            }, 0);
            if (res.ok) return await res.json();

            const message = await readApiError(res);
            const err = new Error(message);
            err.status = res.status;
            err.retryable = RETRYABLE_STATUS_CODES.has(res.status);
            throw err;
        }

        async function submitCardioPayloadWithRetry(payload, attempts = 1) {
            let lastError = null;
            for (let attempt = 0; attempt < attempts; attempt++) {
                try {
                    return await sendCardioFinishPayload(payload);
                } catch (err) {
                    lastError = err;
                    if (err.retryable === false || attempt === attempts - 1) break;
                    await delay(700 * (attempt + 1));
                }
            }
            throw lastError || new Error("유산소 저장 요청 실패");
        }

        function appendLocalCardioLog(payload) {
            const submissionId = payload?.submissionId || "";
            const exists = cardioLogs.some(log => {
                if (submissionId && log.submissionId === submissionId && log.date === payload.date) return true;
                return !submissionId
                    && log.date === payload.date
                    && log.activity === payload.activity
                    && parseInt(log.durationSeconds, 10) === parseInt(payload.durationSeconds, 10);
            });
            if (exists) return;
            cardioLogs.push({
                date: payload.date,
                username: authUser?.username || "",
                activity: payload.activity,
                durationSeconds: payload.durationSeconds,
                memo: payload.memo || "",
                submissionId,
                createdAt: new Date().toISOString()
            });
            renderCalendar();
        }

        function handleCardioFinishSaved(data, payload) {
            const submissionId = payload?.submissionId || data?.submissionId || activeWorkoutSubmissionId || "";
            activeWorkoutDraftDisabled = true;
            appendLocalCardioLog(payload || {});
            removePendingCardioSubmission(submissionId);
            if (activeCardioFinishPendingSubmissionId === submissionId) {
                activeCardioFinishPendingSubmissionId = null;
            }
            clearActiveWorkoutDraft();
            activeWorkoutDay = null;
            setActiveWorkoutMode("routine");
            setFinishButtonSaving(false);
            showWorkoutSaveState(data.sheetsConnected === false ? "서버 임시 저장 완료 · Sheets 연결 확인 필요" : "서버 저장 완료", true);
            showFeedbackModal(data);
        }

        function handleWorkoutFinishSaved(data, submissionId) {
            activeWorkoutDraftDisabled = true;
            clearActiveWorkoutDraft();
            activeWorkoutDay = null;
            setActiveWorkoutMode("routine");
            removePendingWorkoutSubmission(submissionId);
            if (activeFinishPendingSubmissionId === submissionId) {
                activeFinishPendingSubmissionId = null;
            }
            setFinishButtonSaving(false);
            showWorkoutSaveState(data.sheetsConnected === false ? "서버 임시 저장 완료 · Sheets 연결 확인 필요" : "서버 저장 완료", true);
            showFeedbackModal(data);
        }

        function reconcilePendingSubmissions(started, remaining, current) {
            const originals = new Map(started.map(item => [item.submissionId, JSON.stringify(item)]));
            const failed = new Map(remaining.map(item => [item.submissionId, item]));
            return current.flatMap(item => {
                if (originals.get(item.submissionId) !== JSON.stringify(item)) return [item];
                return failed.has(item.submissionId) ? [failed.get(item.submissionId)] : [];
            });
        }

        async function retryPendingWorkoutSubmissions(options = {}) {
            if (pendingWorkoutRetryInFlight) return false;
            if (isFinishingWorkout && !options.allowWhileFinishing) {
                schedulePendingWorkoutRetry(PENDING_WORKOUT_RETRY_DELAY_MS);
                return false;
            }
            const retryOwner = currentStorageOwner();
            if (!retryOwner) return false;
            const ownerStillActive = () => currentStorageOwner() === retryOwner;
            const pending = loadPendingWorkoutSubmissions(retryOwner);
            if (!pending.length) return;

            if (ownerStillActive()) showWorkoutSaveState("기기에 보관됨 · 서버에 다시 저장 중");
            const remaining = [];
            let savedAny = false;
            let handledActive = false;
            const savedSubmissionIds = new Set();
            pendingWorkoutRetryInFlight = true;
            try {
                for (let index = 0; index < pending.length; index++) {
                    if (!ownerStillActive()) {
                        remaining.push(...pending.slice(index));
                        break;
                    }
                    const payload = pending[index];
                    try {
                        const data = await submitWorkoutPayloadWithRetry(payload, options.attempts || 1);
                        if (ownerStillActive()) showWorkoutSaveState(data.sheetsConnected === false ? "서버 임시 저장 완료 · Sheets 연결 확인 필요" : "서버 저장 완료", true);
                        savedAny = true;
                        if (payload.submissionId) savedSubmissionIds.add(payload.submissionId);
                        if (ownerStillActive() && isActiveWorkoutSubmissionId(payload.submissionId)) {
                            handledActive = true;
                            handleWorkoutFinishSaved(data, payload.submissionId);
                        }
                    } catch (err) {
                        console.warn("pending 운동 기록 재전송 실패", err);
                        if (err?.retryable === false && ownerStillActive()
                                && isActiveWorkoutSubmissionId(payload.submissionId)) {
                            handledActive = true;
                            handleRejectedWorkoutFinish(err, payload.submissionId);
                            continue;
                        }
                        remaining.push({
                            ...payload,
                            pendingAttempts: (parseInt(payload.pendingAttempts, 10) || 0) + 1,
                            pendingLastAttemptAt: Date.now(),
                            pendingLastError: finishErrorMessage(err)
                        });
                    }
                }

                const merged = reconcilePendingSubmissions(pending, remaining, loadPendingWorkoutSubmissions(retryOwner));
                const savedRemaining = savePendingWorkoutSubmissions(merged, retryOwner);
                if (ownerStillActive() && merged.length) showWorkoutSaveState(savedRemaining ? "기기에 보관됨 · 연결되면 다시 저장합니다" : "기기 보관 실패 · 화면을 유지해주세요");
                if (ownerStillActive() && savedRemaining && merged.length) {
                    schedulePendingWorkoutRetry(PENDING_WORKOUT_BACKGROUND_RETRY_MS);
                }
                if (ownerStillActive() && savedAny && !handledActive) {
                    const draft = activeWorkoutDay ? null : await DraftManager.load();
                    if (draft?.submissionId && savedSubmissionIds.has(draft.submissionId)) {
                        clearActiveWorkoutDraft();
                    }
                    await fetchBootstrap();
                }
                return savedAny;
            } finally {
                pendingWorkoutRetryInFlight = false;
                if (!ownerStillActive() && currentStorageOwner()) schedulePendingWorkoutRetry(500);
            }
        }

        async function retryPendingCardioSubmissions(options = {}) {
            if (pendingCardioRetryInFlight) return false;
            if (isFinishingWorkout && !options.allowWhileFinishing) {
                schedulePendingCardioRetry(PENDING_WORKOUT_RETRY_DELAY_MS);
                return false;
            }
            const retryOwner = currentStorageOwner();
            if (!retryOwner) return false;
            const ownerStillActive = () => currentStorageOwner() === retryOwner;
            const pending = loadPendingCardioSubmissions(retryOwner);
            if (!pending.length) return false;

            if (ownerStillActive()) showWorkoutSaveState("기기에 보관됨 · 서버에 다시 저장 중");
            const remaining = [];
            let savedAny = false;
            let handledActive = false;
            pendingCardioRetryInFlight = true;
            try {
                for (let index = 0; index < pending.length; index++) {
                    if (!ownerStillActive()) {
                        remaining.push(...pending.slice(index));
                        break;
                    }
                    const payload = pending[index];
                    try {
                        const data = await submitCardioPayloadWithRetry(payload, options.attempts || 1);
                        if (ownerStillActive()) showWorkoutSaveState(data.sheetsConnected === false ? "서버 임시 저장 완료 · Sheets 연결 확인 필요" : "서버 저장 완료", true);
                        savedAny = true;
                        if (ownerStillActive() && payload.submissionId && payload.submissionId === activeCardioFinishPendingSubmissionId) {
                            handledActive = true;
                            handleCardioFinishSaved(data, payload);
                        }
                    } catch (err) {
                        console.warn("pending 유산소 기록 재전송 실패", err);
                        remaining.push({
                            ...payload,
                            pendingAttempts: (parseInt(payload.pendingAttempts, 10) || 0) + 1,
                            pendingLastAttemptAt: Date.now(),
                            pendingLastError: finishErrorMessage(err)
                        });
                    }
                }

                const merged = reconcilePendingSubmissions(pending, remaining, loadPendingCardioSubmissions(retryOwner));
                const savedRemaining = savePendingCardioSubmissions(merged, retryOwner);
                if (ownerStillActive() && merged.length) showWorkoutSaveState(savedRemaining ? "기기에 보관됨 · 연결되면 다시 저장합니다" : "기기 보관 실패 · 화면을 유지해주세요");
                if (ownerStillActive() && savedRemaining && merged.length) {
                    schedulePendingCardioRetry(PENDING_WORKOUT_BACKGROUND_RETRY_MS);
                }
                if (ownerStillActive() && savedAny && !handledActive) {
                    await fetchCardioLogs();
                }
                return savedAny;
            } finally {
                pendingCardioRetryInFlight = false;
                if (!ownerStillActive() && currentStorageOwner()) schedulePendingCardioRetry(500);
            }
        }

        const DraftManager = (() => {
            let dbPromise = null;

            function supportsIndexedDb() {
                return typeof indexedDB !== "undefined";
            }

            function openDb() {
                if (!supportsIndexedDb()) return Promise.reject(new Error("IndexedDB unavailable"));
                if (dbPromise) return dbPromise;

                dbPromise = new Promise((resolve, reject) => {
                    const req = indexedDB.open(ACTIVE_WORKOUT_DRAFT_DB_NAME, ACTIVE_WORKOUT_DRAFT_DB_VERSION);
                    req.onupgradeneeded = () => {
                        const db = req.result;
                        if (!db.objectStoreNames.contains(ACTIVE_WORKOUT_DRAFT_STORE)) {
                            db.createObjectStore(ACTIVE_WORKOUT_DRAFT_STORE, { keyPath: "id" });
                        }
                    };
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
                    req.onblocked = () => reject(new Error("IndexedDB upgrade blocked"));
                }).catch(err => {
                    dbPromise = null;
                    throw err;
                });

                return dbPromise;
            }

            async function withStore(mode, action) {
                const db = await openDb();
                return new Promise((resolve, reject) => {
                    const tx = db.transaction(ACTIVE_WORKOUT_DRAFT_STORE, mode);
                    const store = tx.objectStore(ACTIVE_WORKOUT_DRAFT_STORE);
                    let result;
                    tx.oncomplete = () => resolve(result);
                    tx.onerror = () => reject(tx.error || new Error("Draft transaction failed"));
                    tx.onabort = () => reject(tx.error || new Error("Draft transaction aborted"));
                    result = action(store);
                });
            }

            function requestToPromise(req) {
                return new Promise((resolve, reject) => {
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
                });
            }

            function activeDraftStorageId(owner = currentStorageOwner()) {
                return accountStorageKey(ACTIVE_WORKOUT_DRAFT_ID, owner);
            }

            function draftOwner(raw) {
                return String(raw?.username || raw?.userId || "").trim().toLowerCase();
            }

            function draftBelongsToOwner(raw, owner = currentStorageOwner()) {
                const normalizedOwner = String(owner || "").trim().toLowerCase();
                return !!normalizedOwner && draftOwner(raw) === normalizedOwner;
            }

            function normalizeDraft(raw) {
                if (!raw || typeof raw !== "object") return null;
                const routineSnapshot = raw.routineSnapshot || raw.dayObj;
                if (!raw.dayId || !routineSnapshot || !Array.isArray(routineSnapshot.exercises)) return null;

                const now = Date.now();
                const updatedAt = parseInt(raw.updatedAt || raw.savedAt || now, 10) || now;
                const createdAt = parseInt(raw.createdAt || updatedAt, 10) || updatedAt;
                const stopwatch = raw.stopwatch || {};
                const running = stopwatch.running !== undefined ? !!stopwatch.running : !stopwatch.paused;
                const mode = raw.mode === "free" || raw.dayId === "Free Workout" ? "free" : "routine";
                const split = mode === "free" ? 0 : (parseInt(raw.split, 10) || oneRms.activeSplit);

                return {
                    id: activeDraftStorageId(),
                    schemaVersion: 2,
                    draftId: raw.draftId || generateDraftId(),
                    submissionId: raw.submissionId || "",
                    username: draftOwner(raw),
                    date: raw.date || getLocalDateString(new Date(createdAt)),
                    status: raw.status || "active",
                    mode,
                    split,
                    routineVersion: mode === "routine" ? String(raw.routineVersion || "") : "",
                    cycleId: mode === "routine" ? String(raw.cycleId || "") : "",
                    week: mode === "free" ? 0 : (parseInt(raw.week, 10) || 1),
                    programDay: mode === "free" ? 0 : (parseInt(raw.programDay, 10) || 1),
                    dayId: raw.dayId,
                    routineSnapshot,
                    dayObj: routineSnapshot,
                    rows: Array.isArray(raw.rows) ? raw.rows : [],
                    replacementState: raw.replacementState || {},
                    addedSetState: raw.addedSetState || {},
                    stopwatch: {
                        elapsedMs: Math.max(0, parseFloat(stopwatch.elapsedMs) || 0),
                        running,
                        paused: !running,
                        savedAt: parseInt(stopwatch.savedAt || updatedAt, 10) || updatedAt
                    },
                    appVersion: "20260805-draft-v2",
                    createdAt,
                    updatedAt,
                    savedAt: updatedAt
                };
            }

            function writeSignal(draft, storageMode) {
                const signal = {
                    draftId: draft.draftId,
                    split: draft.split,
                    week: draft.week,
                    dayId: draft.dayId,
                    status: draft.status,
                    updatedAt: draft.updatedAt,
                    username: draft.username,
                    storageMode
                };
                localStorage.setItem(accountStorageKey(ACTIVE_WORKOUT_DRAFT_SIGNAL_KEY), JSON.stringify(signal));
            }

            function readSignal() {
                try {
                    const raw = localStorage.getItem(accountStorageKey(ACTIVE_WORKOUT_DRAFT_SIGNAL_KEY));
                    return raw ? JSON.parse(raw) : null;
                } catch (_) {
                    return null;
                }
            }

            function saveFallback(draft, storageMode = "localStorage") {
                localStorage.setItem(accountStorageKey(ACTIVE_WORKOUT_DRAFT_FALLBACK_KEY), JSON.stringify(draft));
                writeSignal(draft, storageMode);
            }

            function loadFallback() {
                try {
                    const raw = localStorage.getItem(accountStorageKey(ACTIVE_WORKOUT_DRAFT_FALLBACK_KEY));
                    const parsed = raw ? JSON.parse(raw) : null;
                    return draftBelongsToOwner(parsed) ? normalizeDraft(parsed) : null;
                } catch (err) {
                    console.warn("draft fallback load failed", err);
                    return null;
                }
            }

            function loadOwnedLegacyFallback() {
                const drafts = [];
                for (const key of [ACTIVE_WORKOUT_DRAFT_FALLBACK_KEY, LEGACY_ACTIVE_WORKOUT_DRAFT_KEY]) {
                    try {
                        const raw = localStorage.getItem(key);
                        const parsed = raw ? JSON.parse(raw) : null;
                        if (draftBelongsToOwner(parsed)) drafts.push(normalizeDraft(parsed));
                    } catch (err) {
                        console.warn("legacy draft load failed", err);
                    }
                }
                return pickLatest(drafts);
            }

            async function loadIndexedDb() {
                try {
                    const result = await withStore("readonly", store => requestToPromise(store.get(activeDraftStorageId())));
                    return draftBelongsToOwner(result) ? normalizeDraft(result) : null;
                } catch (err) {
                    console.warn("draft IndexedDB load failed", err);
                    return null;
                }
            }

            async function loadOwnedLegacyIndexedDb() {
                try {
                    const result = await withStore("readonly", store => requestToPromise(store.get(ACTIVE_WORKOUT_DRAFT_ID)));
                    return draftBelongsToOwner(result) ? normalizeDraft(result) : null;
                } catch (err) {
                    console.warn("legacy draft IndexedDB load failed", err);
                    return null;
                }
            }

            function pickLatest(drafts) {
                return drafts
                    .filter(Boolean)
                    .filter(draft => draftBelongsToOwner(draft))
                    .filter(draft => draft.status === "active")
                    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null;
            }

            return {
                hasDraftSignal() {
                    return !!(
                        readSignal()
                        || localStorage.getItem(accountStorageKey(ACTIVE_WORKOUT_DRAFT_FALLBACK_KEY))
                        || loadOwnedLegacyFallback()
                    );
                },
                async load() {
                    const draft = pickLatest([
                        await loadIndexedDb(),
                        await loadOwnedLegacyIndexedDb(),
                        loadFallback(),
                        loadOwnedLegacyFallback()
                    ]);
                    return draft;
                },
                async save(draft) {
                    const normalized = normalizeDraft(draft);
                    if (!normalized || !draftBelongsToOwner(normalized)) return false;
                    try {
                        await withStore("readwrite", store => store.put(normalized));
                        writeSignal(normalized, "indexedDB");
                        return true;
                    } catch (err) {
                        console.warn("draft IndexedDB save failed; using localStorage fallback", err);
                        try {
                            saveFallback(normalized, "localStorage");
                            return true;
                        } catch (fallbackErr) {
                            console.warn("draft fallback save failed", fallbackErr);
                            return false;
                        }
                    }
                },
                saveSyncFallback(draft) {
                    const normalized = normalizeDraft(draft);
                    if (!normalized || !draftBelongsToOwner(normalized)) return false;
                    try {
                        saveFallback(normalized, "syncFallback");
                        return true;
                    } catch (err) {
                        console.warn("draft sync fallback save failed", err);
                        return false;
                    }
                },
                async clear() {
                    const owner = currentStorageOwner();
                    const scopedId = activeDraftStorageId(owner);
                    localStorage.removeItem(accountStorageKey(ACTIVE_WORKOUT_DRAFT_SIGNAL_KEY, owner));
                    localStorage.removeItem(accountStorageKey(ACTIVE_WORKOUT_DRAFT_FALLBACK_KEY, owner));

                    let removedOwnedLegacy = false;
                    for (const key of [ACTIVE_WORKOUT_DRAFT_FALLBACK_KEY, LEGACY_ACTIVE_WORKOUT_DRAFT_KEY]) {
                        try {
                            const raw = localStorage.getItem(key);
                            const parsed = raw ? JSON.parse(raw) : null;
                            if (draftBelongsToOwner(parsed, owner)) {
                                localStorage.removeItem(key);
                                removedOwnedLegacy = true;
                            }
                        } catch (_) {}
                    }
                    try {
                        await withStore("readwrite", store => store.delete(scopedId));
                        const legacy = await withStore("readonly", store => requestToPromise(store.get(ACTIVE_WORKOUT_DRAFT_ID)));
                        if (draftBelongsToOwner(legacy, owner)) {
                            await withStore("readwrite", store => store.delete(ACTIVE_WORKOUT_DRAFT_ID));
                            removedOwnedLegacy = true;
                        }
                    } catch (err) {
                        console.warn("draft IndexedDB clear failed", err);
                    }
                    if (removedOwnedLegacy) localStorage.removeItem(ACTIVE_WORKOUT_DRAFT_SIGNAL_KEY);
                }
            };
        })();

        function getCurrentStopwatchElapsedMs() {
            if (!stopwatchInterval) return stopwatchElapsedMs || 0;
            return stopwatchPaused
                ? stopwatchElapsedMs
                : Math.max(0, performance.now() - stopwatchStartedAt);
        }

        function collectActiveWorkoutRows() {
            const dayObj = getActiveWorkoutDayObj();
            if (!dayObj) return [];

            return (dayObj.exercises || []).map((ex, exIdx) => {
                const rows = [];
                for (let setNo = 1; setNo <= (parseInt(ex.sets) || 0); setNo++) {
                    const row = document.getElementById(`row-${exIdx}-${setNo}`);
                    if (!row) continue;
                    rows.push({
                        setNo,
                        checked: row.classList.contains("checked"),
                        weight: row.querySelector(".weight-input")?.value ?? "",
                        reps: row.querySelector(".reps-input")?.value ?? "",
                        rpe: row.querySelector(".rpe-input-field")?.value ?? "",
                        targetWeight: row.dataset.targetWeight || "",
                        targetReps: row.dataset.targetReps || "",
                        targetRpe: row.dataset.targetRpe || ""
                    });
                }
                return { exIdx, rows };
            });
        }

        function collectActiveWorkoutDraft() {
            if (!activeWorkoutDay || isFinishingWorkout || activeWorkoutDraftDisabled) return null;
            syncProgressionChoicesFromDom();
            const now = Date.now();
            const draftSplit = activeWorkoutMode === "free"
                ? 0 : (parseInt(activeWorkoutSplit, 10) || oneRms.activeSplit);
            activeWorkoutDraftId = activeWorkoutDraftId || generateDraftId();
            activeWorkoutDraftCreatedAt = activeWorkoutDraftCreatedAt || now;
            return {
                schemaVersion: 2,
                draftId: activeWorkoutDraftId,
                submissionId: activeWorkoutSubmissionId || "",
                username: authUser?.username || "single-user",
                date: getLocalDateString(new Date(activeWorkoutDraftCreatedAt)),
                status: "active",
                mode: activeWorkoutMode,
                split: draftSplit,
                routineVersion: activeWorkoutRoutineVersion,
                cycleId: activeWorkoutCycleId,
                week: activeWorkoutMode === "free"
                    ? 0 : (parseInt(activeWorkoutWeek, 10) || getProgramPosition(draftSplit).week),
                programDay: activeWorkoutMode === "free"
                    ? 0 : (parseInt(activeWorkoutProgramDay, 10) || getProgramPosition(draftSplit).programDay),
                dayId: currentDayId,
                routineSnapshot: activeWorkoutDay,
                dayObj: activeWorkoutDay,
                rows: collectActiveWorkoutRows(),
                stopwatch: {
                    elapsedMs: getCurrentStopwatchElapsedMs(),
                    running: !!stopwatchInterval && !stopwatchPaused,
                    paused: stopwatchPaused,
                    savedAt: now
                },
                createdAt: activeWorkoutDraftCreatedAt,
                updatedAt: now,
                savedAt: now
            };
        }

        async function loadActiveWorkoutDraft() {
            return DraftManager.load();
        }

        async function saveActiveWorkoutDraftNow() {
            if (isRestoringWorkoutDraft) return;
            const draft = collectActiveWorkoutDraft();
            if (!draft) return;
            await DraftManager.save(draft);
        }

        function saveActiveWorkoutDraftSync() {
            if (isRestoringWorkoutDraft) return;
            const draft = collectActiveWorkoutDraft();
            if (!draft) return;
            DraftManager.saveSyncFallback(draft);
        }

        function scheduleActiveWorkoutDraftSave(delayMs = 250) {
            if (isRestoringWorkoutDraft || !activeWorkoutDay || activeWorkoutDraftDisabled) return;
            if (activeWorkoutDraftSaveTimer) {
                clearTimeout(activeWorkoutDraftSaveTimer);
            }
            activeWorkoutDraftSaveTimer = setTimeout(() => {
                activeWorkoutDraftSaveTimer = null;
                saveActiveWorkoutDraftNow();
            }, delayMs);
        }

        function clearActiveWorkoutDraft(options = {}) {
            if (activeWorkoutDraftSaveTimer) {
                clearTimeout(activeWorkoutDraftSaveTimer);
                activeWorkoutDraftSaveTimer = null;
            }
            if (!options.preservePending) removePendingWorkoutSubmission(activeWorkoutSubmissionId);
            activeWorkoutDraftId = null;
            activeWorkoutDraftCreatedAt = null;
            activeWorkoutSubmissionId = null;
            activeWorkoutSplit = null;
            activeWorkoutWeek = null;
            activeWorkoutProgramDay = null;
            activeWorkoutRoutineVersion = "";
            activeWorkoutCycleId = "";
            pendingActiveWorkoutDraft = null;
            DraftManager.clear();
        }

        function applyDraftRows(draft) {
            (draft.rows || []).forEach(group => {
                (group.rows || []).forEach(savedRow => {
                    const row = document.getElementById(`row-${group.exIdx}-${savedRow.setNo}`);
                    if (!row) return;

                    const weightInput = row.querySelector(".weight-input");
                    const repsInput = row.querySelector(".reps-input");
                    const rpeInput = row.querySelector(".rpe-input-field");
                    if (weightInput) weightInput.value = savedRow.weight ?? weightInput.value;
                    if (repsInput) repsInput.value = savedRow.reps ?? repsInput.value;
                    if (rpeInput) rpeInput.value = savedRow.rpe ?? rpeInput.value;

                    row.dataset.targetWeight = savedRow.targetWeight ?? savedRow.weight ?? row.dataset.targetWeight ?? "";
                    row.dataset.targetReps = savedRow.targetReps ?? savedRow.reps ?? row.dataset.targetReps ?? "";
                    row.dataset.targetRpe = savedRow.targetRpe || savedRow.rpe || row.dataset.targetRpe || "";
                    const checkBtn = row.querySelector(".check-btn");
                    row.classList.toggle("checked", !!savedRow.checked);
                    if (checkBtn) {
                        checkBtn.classList.toggle("checked", !!savedRow.checked);
                        checkBtn.setAttribute("aria-pressed", String(!!savedRow.checked));
                    }
                });
            });
        }

        function restoreStopwatchFromDraft(draft) {
            if (stopwatchInterval) clearInterval(stopwatchInterval);
            stopwatchElapsedMs = Math.max(0, parseFloat(draft?.stopwatch?.elapsedMs) || 0);
            const running = draft?.stopwatch?.running !== false && !draft?.stopwatch?.paused;
            stopwatchPaused = !running;
            stopwatchStartedAt = performance.now() - stopwatchElapsedMs;
            updateStopwatchDisplay();
            updateStopwatchToggle();
            stopwatchInterval = setInterval(updateStopwatchDisplay, 50);
        }

        function formatDraftElapsed(ms) {
            const totalSeconds = Math.floor((parseFloat(ms) || 0) / 1000);
            const hours = Math.floor(totalSeconds / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            const seconds = totalSeconds % 60;
            if (hours > 0) {
                return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
            }
            return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
        }

        function formatDraftSavedAt(value) {
            const date = new Date(parseInt(value, 10) || Date.now());
            return date.toLocaleString("ko-KR", {
                month: "2-digit",
                day: "2-digit",
                hour: "2-digit",
                minute: "2-digit"
            });
        }

        function showWorkoutDraftPrompt(draft) {
            pendingActiveWorkoutDraft = draft;
            const title = draft.routineSnapshot?.name || draft.dayObj?.name || draft.dayId || "진행 중 운동";
            const stale = Date.now() - (parseInt(draft.updatedAt || draft.savedAt, 10) || 0) > ACTIVE_WORKOUT_DRAFT_STALE_MS;
            document.getElementById("draft-restore-title").innerText = draft.mode === "free" || draft.dayId === "Free Workout"
                ? "자유운동" : `${draft.split}분할 ${draft.dayId} · ${title}`;
            document.getElementById("draft-restore-saved-at").innerText = `${formatDraftSavedAt(draft.updatedAt || draft.savedAt)}${stale ? " · 오래됨" : ""}`;
            document.getElementById("draft-restore-elapsed").innerText = formatDraftElapsed(draft.stopwatch?.elapsedMs || 0);
            document.getElementById("draft-restore-overlay").classList.add("active");
        }

        async function promptActiveWorkoutDraftIfAvailable() {
            const draft = await loadActiveWorkoutDraft();
            if (!draft) return false;
            showWorkoutDraftPrompt(draft);
            return true;
        }

        async function resumeStoredWorkoutDraft() {
            const draft = pendingActiveWorkoutDraft || await loadActiveWorkoutDraft();
            if (!draft) {
                document.getElementById("draft-restore-overlay").classList.remove("active");
                return;
            }
            document.getElementById("draft-restore-overlay").classList.remove("active");
            await restoreActiveWorkoutDraft(draft);
        }

        async function deleteStoredWorkoutDraft() {
            if (!confirm("진행 중이던 운동 기록을 삭제할까요?")) return;
            document.getElementById("draft-restore-overlay").classList.remove("active");
            pendingActiveWorkoutDraft = null;
            activeWorkoutDraftDisabled = true;
            if (activeWorkoutDraftSaveTimer) {
                clearTimeout(activeWorkoutDraftSaveTimer);
                activeWorkoutDraftSaveTimer = null;
            }
            removePendingWorkoutSubmission(activeWorkoutSubmissionId);
            activeWorkoutDraftId = null;
            activeWorkoutDraftCreatedAt = null;
            activeWorkoutSubmissionId = null;
            activeWorkoutSplit = null;
            activeWorkoutWeek = null;
            activeWorkoutProgramDay = null;
            activeWorkoutRoutineVersion = "";
            activeWorkoutCycleId = "";
            await DraftManager.clear();
            activeWorkoutDraftDisabled = false;
        }

        async function restoreActiveWorkoutDraft(draft) {
            if (!draft) return false;

            const isFreeWorkout = draft.mode === "free" || draft.dayId === "Free Workout";
            const split = String(isFreeWorkout ? 0 : (parseInt(draft.split, 10) || oneRms.activeSplit));
            if (!isFreeWorkout && !routineData[split]) {
                alert("루틴 정보를 아직 불러오지 못했습니다. 잠시 후 다시 시도해주세요.");
                return false;
            }

            isRestoringWorkoutDraft = true;
            try {
                activeWorkoutDraftDisabled = false;
                activeWorkoutDraftId = draft.draftId || generateDraftId();
                activeWorkoutDraftCreatedAt = parseInt(draft.createdAt || draft.updatedAt || Date.now(), 10) || Date.now();
                activeWorkoutSubmissionId = draft.submissionId || null;
                activeWorkoutSplit = isFreeWorkout ? 0 : (parseInt(split, 10) || oneRms.activeSplit);
                if (!isFreeWorkout) oneRms.activeSplit = activeWorkoutSplit;
                const fallbackPosition = isFreeWorkout
                    ? {week: 0, programDay: 0} : getProgramPosition(activeWorkoutSplit);
                activeWorkoutWeek = isFreeWorkout
                    ? 0 : (parseInt(draft.week, 10) || fallbackPosition.week);
                activeWorkoutProgramDay = isFreeWorkout
                    ? 0 : (parseInt(draft.programDay, 10) || fallbackPosition.programDay);
                const currentProgress = split === "2" ? getRoutineProgress(2) : {};
                activeWorkoutRoutineVersion = !isFreeWorkout && split === "2"
                    ? String(draft.routineVersion || currentProgress.version || "ver.1") : "";
                activeWorkoutCycleId = !isFreeWorkout && split === "2"
                    ? String(draft.cycleId || currentProgress.activeCycleId || "") : "";
                currentDayId = draft.dayId;
                activeWorkoutDay = JSON.parse(JSON.stringify(draft.routineSnapshot || draft.dayObj));
                setActiveWorkoutMode(isFreeWorkout ? "free" : "routine");

                document.getElementById("bottom-nav").style.display = "none";
                setActiveWorkoutHeaderVisible(true);
                document.querySelectorAll(".view-section").forEach(sec => {
                    sec.classList.remove("active");
                });
                document.getElementById("active-workout-view").classList.add("active");

                document.getElementById("active-day-title").innerText = isFreeWorkout ? "자유운동" : getProgramWorkoutTitle(
                    activeWorkoutDay,
                    activeWorkoutWeek,
                    activeWorkoutProgramDay
                );
                setActiveSplitSegmentUI();

                renderExercises(activeWorkoutDay);
                applyDraftRows(draft);
                syncProgressionChoicesFromDom();
                restoreStopwatchFromDraft(draft);
                stopRestTimer();
                startWorkoutKeepAlive();
                calculateVolume();
                resetWorkoutScroll();
            } finally {
                isRestoringWorkoutDraft = false;
            }

            scheduleActiveWorkoutHeaderSpaceUpdate();
            await saveActiveWorkoutDraftNow();
            return true;
        }
