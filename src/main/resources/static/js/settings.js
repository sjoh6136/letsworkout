        function setFinishButtonSaving(isSaving) {
            const locked = !!isSaving || workoutInteractionShouldBeLocked();
            setWorkoutInteractionLocked(locked);
            const button = document.getElementById("finish-workout-btn");
            if (!button) return;
            button.disabled = locked;
            button.innerText = locked ? "저장중" : "완료";
            scheduleActiveWorkoutHeaderSpaceUpdate();
        }

        function setSettingsSaveButtonSaving(isSaving) {
            const button = document.getElementById("settings-save-btn");
            if (!button) return;
            button.disabled = isSaving;
            button.innerText = isSaving ? "저장중..." : "기준중량 저장";
        }

        function setGymSaveButtonSaving(isSaving) {
            const button = document.getElementById("gym-save-btn");
            if (!button) return;
            button.disabled = isSaving;
            button.innerText = isSaving ? "저장중..." : "헬스장 저장";
        }

        function setGymMutationSaving(isSaving) {
            setGymSaveButtonSaving(isSaving);
            const select = document.getElementById("gym-select");
            if (select) select.disabled = isSaving;
        }

        function getActiveRoutineDayCount() {
            return getRoutineDayCount(oneRms.activeSplit);
        }

        function getRoutineDayCount(split = oneRms.activeSplit) {
            const splitNum = parseInt(split, 10) || oneRms.activeSplit;
            const activeRoutine = routineData[String(splitNum)];
            return activeRoutine && activeRoutine.length ? activeRoutine.length : splitNum;
        }

        function getRoutineProgress(split = oneRms.activeSplit) {
            const splitKey = String(parseInt(split, 10) || 5);
            const defaults = {
                split: parseInt(splitKey, 10),
                version: splitKey === "2" ? "ver.1" : "",
                nextVersion: splitKey === "2" ? "ver.2" : "",
                blockLength: 12,
                baselineLogCount: 0,
                updatedAt: "",
                activeCycleId: "",
                versionCycles: [],
                week: 1,
                programDay: 1,
                completedSessions: 0,
                phase: "training",
                nextRecommendedDay: "Day 1"
            };
            return { ...defaults, ...(routineProgress[splitKey] || {}), ...(splitKey === "2" ? twoDayProgram : {}) };
        }

        function normalizedVersionCycles(progress = getRoutineProgress(2)) {
            return (Array.isArray(progress?.versionCycles) ? progress.versionCycles : [])
                .map(item => ({
                    id: String(item?.id || item?.cycleId || ""),
                    version: String(item?.version || ""),
                    startLogCount: Math.max(0, parseInt(item?.startLogCount, 10) || 0),
                    startedAt: String(item?.startedAt || "")
                }))
                .filter(item => item.id && item.version)
                .sort((a, b) => a.startLogCount - b.startLogCount);
        }

        function latestVersionCycle(progress, version) {
            return normalizedVersionCycles(progress).filter(item => item.version === String(version || "")).pop() || null;
        }

        function cycleForSplitLog(progress, splitRowIndex) {
            const cycles = normalizedVersionCycles(progress);
            let matched = null;
            cycles.forEach(cycle => {
                if (cycle.startLogCount <= splitRowIndex) matched = cycle;
            });
            if (matched) return matched;
            const baseline = Math.max(0, parseInt(progress?.baselineLogCount, 10) || 0);
            const currentVersion = String(progress?.version || "ver.1");
            const previousVersion = String(progress?.nextVersion || (currentVersion === "ver.1" ? "ver.2" : "ver.1"));
            return splitRowIndex >= baseline
                ? {id: String(progress?.activeCycleId || ""), version: currentVersion, startLogCount: baseline}
                : {id: "", version: previousVersion, startLogCount: 0};
        }

        function routineProgressRevision(split) {
            const splitKey = String(parseInt(split, 10) || 5);
            return String(routineProgress[splitKey]?.updatedAt
                || (splitKey === "2" ? twoDayProgram.updatedAt : "") || "");
        }

        function beginRoutineProgressRequest(mutatedSplits = []) {
            const context = {id: ++routineProgressRequestCounter, revisions: {}, mutatedSplits: []};
            [2, 3, 4, 5].forEach(split => {
                context.revisions[String(split)] = routineProgressRevision(split);
            });
            context.mutatedSplits = [...new Set(mutatedSplits.map(split => String(parseInt(split, 10) || 5)))];
            context.mutatedSplits.forEach(splitKey => {
                routineProgressMutationBarrier[splitKey] = context.id;
            });
            return context;
        }

        function finishRoutineProgressMutation(context) {
            (context?.mutatedSplits || []).forEach(splitKey => {
                if (routineProgressMutationBarrier[splitKey] === context.id) {
                    delete routineProgressMutationBarrier[splitKey];
                }
            });
        }

        function canApplyRoutineProgressEntry(split, incoming, context, appliedRequests = routineProgressAppliedRequest) {
            if (!context) return true;
            const splitKey = String(parseInt(split, 10) || 5);
            if (context.id < (appliedRequests[splitKey] || 0)) return false;
            const mutationId = routineProgressMutationBarrier[splitKey];
            if (mutationId && mutationId !== context.id) return false;
            if (mutationId === context.id) return true;
            const currentRevision = routineProgressRevision(splitKey);
            const startingRevision = String(context.revisions?.[splitKey] || "");
            const incomingRevision = String(incoming?.updatedAt || "");
            return currentRevision === startingRevision
                || (!!incomingRevision && incomingRevision === currentRevision);
        }

        function markRoutineProgressRequestApplied(split, context, appliedRequests = routineProgressAppliedRequest) {
            if (!context) return;
            const splitKey = String(parseInt(split, 10) || 5);
            appliedRequests[splitKey] = Math.max(appliedRequests[splitKey] || 0, context.id);
        }

        function routineProgressEntryFromPayload(data, splitKey) {
            return data.progress?.[splitKey] || data.routineProgress?.[splitKey]
                || (String(data.active?.split || "") === splitKey ? data.active : null)
                || (splitKey === "2" ? (data.twoDayProgram || data.status?.twoDayProgram) : null);
        }

        function mergeRoutineProgressSource(source, context, acceptedSplits) {
            if (!source || typeof source !== "object" || Array.isArray(source)) return;
            Object.entries(source).forEach(([rawSplit, incoming]) => {
                const splitKey = String(parseInt(rawSplit, 10) || 0);
                if (!["2", "3", "4", "5"].includes(splitKey) || !incoming
                        || typeof incoming !== "object" || !canApplyRoutineProgressEntry(splitKey, incoming, context)) return;
                const existing = routineProgress[splitKey] || {};
                const merged = {...existing, ...incoming};
                if (context && context.id < (routineStatusAppliedRequest[splitKey] || 0)) {
                    ["nextRecommendedDay", "routineDayCount", "week", "programDay",
                        "completedSessions", "lastCompletedDay", "phase"].forEach(key => {
                        if (Object.prototype.hasOwnProperty.call(existing, key)) merged[key] = existing[key];
                    });
                }
                routineProgress[splitKey] = merged;
                acceptedSplits.add(splitKey);
                markRoutineProgressRequestApplied(splitKey, context);
                if (["nextRecommendedDay", "routineDayCount", "week", "programDay",
                    "completedSessions", "lastCompletedDay", "phase"].some(key =>
                    Object.prototype.hasOwnProperty.call(incoming, key))) {
                    markRoutineProgressRequestApplied(splitKey, context, routineStatusAppliedRequest);
                }
            });
        }

        function applyRoutineProgressPayload(data = {}, options = {}) {
            const context = options.requestContext || null;
            const applyProgress = options.applyProgress !== false;
            const statusSplitKey = String(parseInt(data.active?.split ?? options.statusSplit
                ?? oneRms.activeSplit, 10) || 5);
            const statusIncoming = routineProgressEntryFromPayload(data, statusSplitKey);
            const canApplyStatus = canApplyRoutineProgressEntry(
                statusSplitKey, statusIncoming, context, routineStatusAppliedRequest);
            const acceptedSplits = new Set();
            if (applyProgress) {
                mergeRoutineProgressSource(data.routineProgress, context, acceptedSplits);
                mergeRoutineProgressSource(data.progress, context, acceptedSplits);
            }
            const twoDayIncoming = data.twoDayProgram || data.status?.twoDayProgram;
            if (applyProgress && twoDayIncoming) {
                mergeRoutineProgressSource({"2": twoDayIncoming}, context, acceptedSplits);
            }
            if (acceptedSplits.size) routineProgressLoaded = true;
            let statusApplied = false;
            if (canApplyStatus && (data.status?.nextRecommendedDay || data.status?.programDay)) {
                const splitKey = statusSplitKey;
                const existing = routineProgress[splitKey] || {};
                routineProgress[splitKey] = {
                    ...existing,
                    nextRecommendedDay: data.status.nextRecommendedDay || existing.nextRecommendedDay || "Day 1",
                    routineDayCount: data.status.routineDayCount ?? existing.routineDayCount,
                    week: data.status.week ?? existing.week,
                    programDay: data.status.programDay ?? existing.programDay,
                    completedSessions: data.status.completedSessions ?? existing.completedSessions,
                    lastCompletedDay: data.status.lastCompletedDay ?? existing.lastCompletedDay
                };
                routineProgressLoaded = routineProgressLoaded || !!data.status.programDay;
                statusApplied = true;
                markRoutineProgressRequestApplied(splitKey, context, routineStatusAppliedRequest);
            }
            if (canApplyStatus && (data.nextRecommendedDay || data.programDay)) {
                const splitKey = statusSplitKey;
                const existing = routineProgress[splitKey] || {};
                routineProgress[splitKey] = {
                    ...existing,
                    nextRecommendedDay: data.nextRecommendedDay || existing.nextRecommendedDay || "Day 1",
                    routineDayCount: data.routineDayCount ?? existing.routineDayCount,
                    week: data.week ?? existing.week,
                    programDay: data.programDay ?? existing.programDay,
                    completedSessions: data.completedSessions ?? existing.completedSessions,
                    lastCompletedDay: data.lastCompletedDay ?? existing.lastCompletedDay
                };
                routineProgressLoaded = routineProgressLoaded || !!data.programDay;
                statusApplied = true;
                markRoutineProgressRequestApplied(splitKey, context, routineStatusAppliedRequest);
            }
            if (routineProgress["2"]) {
                twoDayProgram = { ...twoDayProgram, ...routineProgress["2"] };
            }
            return statusApplied;
        }

        function getSplitLogsSinceBaseline(split = oneRms.activeSplit) {
            const activeSplit = parseInt(split, 10) || oneRms.activeSplit;
            const baseline = parseInt(getRoutineProgress(activeSplit).baselineLogCount, 10) || 0;
            const splitLogs = (completedLogs || [])
                .map((log, index) => ({ log, index }))
                .filter(item => parseInt(item.log.split, 10) === activeSplit);
            return splitLogs
                .slice(Math.min(Math.max(0, baseline), splitLogs.length))
                .sort((a, b) => {
                    const dateCompare = String(a.log.date || "").localeCompare(String(b.log.date || ""));
                    if (dateCompare) return dateCompare;
                    const weekCompare = (parseInt(a.log.week, 10) || 1) - (parseInt(b.log.week, 10) || 1);
                    if (weekCompare) return weekCompare;
                    const dayCompare = getRoutineDayNumber(a.log.day, 0) - getRoutineDayNumber(b.log.day, 0);
                    if (dayCompare) return dayCompare;
                    return a.index - b.index;
                })
                .map(item => item.log);
        }

        function getWorkoutSessionsFromLogs(logs = []) {
            const sessions = [];
            let lastKey = null;
            let seenSets = new Set();
            logs.forEach(log => {
                const key = log.submissionId
                    ? String(log.submissionId)
                    : [log.date || "", log.split || "", log.week || "", log.day || ""].join("|");
                const setKey = JSON.stringify([log.exercise, parseInt(log.setNo) || 1]);
                if (key !== lastKey || seenSets.has(setKey)) {
                    sessions.push(log);
                    seenSets = new Set();
                }
                seenSets.add(setKey);
                lastKey = key;
            });
            return sessions;
        }

        function getProgramPosition(split = oneRms.activeSplit) {
            const splitNum = parseInt(split, 10) || oneRms.activeSplit;
            const progress = getRoutineProgress(splitNum);
            const progressWeek = parseInt(progress.week, 10);
            const progressDay = parseInt(progress.programDay, 10);
            if (routineProgressLoaded && Number.isFinite(progressWeek) && progressWeek > 0 && Number.isFinite(progressDay) && progressDay > 0) {
                return {
                    week: progressWeek,
                    programDay: progressDay,
                    completedSessions: parseInt(progress.completedSessions, 10) || 0
                };
            }

            const dayCount = Math.max(1, getRoutineDayCount(splitNum));
            const sessions = getWorkoutSessionsFromLogs(getSplitLogsSinceBaseline(splitNum));
            const nextSession = sessions.length + 1;
            return {
                week: Math.floor((nextSession - 1) / dayCount) + 1,
                programDay: ((nextSession - 1) % dayCount) + 1,
                completedSessions: sessions.length
            };
        }

        // Calculate current active week number based on completed workout sessions.
        function getActiveWeekNum() {
            return getProgramPosition(oneRms.activeSplit).week;
        }

        function getActiveProgramDayNum() {
            return getProgramPosition(oneRms.activeSplit).programDay;
        }

        function getNextRoutineDayIdForSplit(split = oneRms.activeSplit) {
            const splitNum = parseInt(split, 10) || oneRms.activeSplit;
            const splitKey = String(splitNum);
            const progress = getRoutineProgress(splitNum);
            if (routineProgressLoaded && progress.nextRecommendedDay) {
                return progress.nextRecommendedDay;
            }

            const activeRoutine = routineData[splitKey] || [];
            const dayCount = activeRoutine.length || splitNum;
            const sessions = getWorkoutSessionsFromLogs(getSplitLogsSinceBaseline(splitNum));
            if (!sessions.length) return "Day 1";

            const lastLog = sessions[sessions.length - 1];
            const lastDay = getRoutineDayNumber(lastLog.day, 0);
            const nextDay = lastDay >= dayCount ? 1 : lastDay + 1;
            return `Day ${nextDay}`;
        }

        function closeRecommendMenu() {
            const menu = document.getElementById("recommend-menu");
            const button = document.getElementById("recommend-menu-btn");
            if (menu) menu.classList.remove("open");
            if (button) button.classList.remove("active");
        }

        function toggleRecommendMenu(event) {
            event?.stopPropagation();
            const menu = document.getElementById("recommend-menu");
            const button = document.getElementById("recommend-menu-btn");
            if (!menu || !button) return;
            const isOpen = menu.classList.toggle("open");
            button.classList.toggle("active", isOpen);
        }

        function openRoutineRestartModal() {
            if (activeWorkoutMinimized) {
                restoreActiveWorkoutView();
                return;
            }
            const splitNum = parseInt(oneRms.activeSplit, 10) || 5;
            const progress = getRoutineProgress(splitNum);
            const versionLabel = splitNum === 2 && progress.version ? ` ${escapeHtml(progress.version)}` : "";
            const copy = document.getElementById("routine-restart-copy");
            pendingRoutineRestartSplit = splitNum;
            closeRecommendMenu();
            if (copy) {
                copy.innerHTML = `기존 운동 기록은 삭제되지 않습니다.<br>현재 ${splitNum}분할${versionLabel} 진행 위치만 W1D1로 다시 시작합니다.<br>Previous와 과부하 기준은 기존 기록을 참고합니다.`;
            }
            document.getElementById("routine-restart-overlay")?.classList.add("active");
        }

        function closeRoutineRestartModal() {
            document.getElementById("routine-restart-overlay")?.classList.remove("active");
        }

        function closeRoutineRestartModalOnBackdrop(event) {
            if (event.target.classList.contains("overlay")) closeRoutineRestartModal();
        }

        function confirmRoutineRestart() {
            return resetRoutineProgress(pendingRoutineRestartSplit || oneRms.activeSplit, {
                skipConfirm: true,
                button: document.getElementById("routine-restart-confirm-btn"),
                onSuccess: closeRoutineRestartModal
            });
        }

        async function resetRoutineProgress(split, options = {}) {
            const splitNum = parseInt(split, 10) || parseInt(oneRms.activeSplit, 10) || 5;
            const expectedUpdatedAt = String(getRoutineProgress(splitNum).updatedAt || "");
            if (!options.skipConfirm) {
                const ok = confirm(`기존 운동 기록은 삭제되지 않습니다.\n${splitNum}분할 진행 위치만 W1D1로 다시 시작합니다.\nPrevious와 과부하 기준은 기존 기록을 참고합니다.`);
                if (!ok) return;
            }
            const statusSplit = parseInt(oneRms.activeSplit, 10) || 5;
            const requestContext = beginRoutineProgressRequest([splitNum]);

            const button = options.button || document.getElementById("routine-restart-confirm-btn");
            const originalText = button ? button.innerText : "";
            if (button) {
                button.disabled = true;
                button.innerText = "처리 중...";
            }
            try {
                const res = await apiFetch("/api/routine-progress", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ split: splitNum, reset: true, expectedUpdatedAt })
                });
                if (!res.ok) {
                    const err = new Error(`Routine progress reset failed: ${res.status}`);
                    err.status = res.status;
                    throw err;
                }
                const data = await res.json();
                const responseStatusSplit = parseInt(data.active?.split ?? statusSplit, 10) || 5;
                applyRoutineProgressPayload(data, {requestContext, statusSplit});
                if (responseStatusSplit === (parseInt(oneRms.activeSplit, 10) || 5)) {
                    nextRecommendedDayId = data.active?.nextRecommendedDay
                        || data.progress?.[String(responseStatusSplit)]?.nextRecommendedDay || "Day 1";
                }
                updateRecommendationUI();
                renderTwoDayProgramPanel();
                renderSplitSelectorGrid();
                if (typeof options.onSuccess === "function") options.onSuccess();
                alert("W1D1로 다시 시작합니다.");
            } catch (err) {
                console.error("진행 위치 리셋 실패", err);
                if (err.status === 409) {
                    finishRoutineProgressMutation(requestContext);
                    const refreshed = await fetchRoutineProgressStatus();
                    if (refreshed) {
                        updateRecommendationUI();
                        renderSplitSelectorGrid();
                        alert("다른 기기에서 진행 위치가 변경되어 최신 상태를 불러왔습니다. 다시 시도해주세요.");
                    } else {
                        alert("다른 기기에서 진행 위치가 변경되었지만 최신 상태를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.");
                    }
                    return;
                }
                alert("진행 위치 리셋에 실패했습니다. 잠시 후 다시 시도해주세요.");
            } finally {
                finishRoutineProgressMutation(requestContext);
                if (button) {
                    button.disabled = false;
                    button.innerText = originalText || "W1D1로 다시 시작";
                }
            }
        }

        function resetActiveRoutineProgress() {
            openRoutineRestartModal();
        }

        Object.assign(window, {
            closeRecommendMenu,
            toggleRecommendMenu,
            openRoutineRestartModal,
            closeRoutineRestartModal,
            closeRoutineRestartModalOnBackdrop,
            confirmRoutineRestart,
            resetRoutineProgress,
            resetActiveRoutineProgress
        });

        function normalizeExerciseDefinitionsPayload(data = {}) {
            return {
                large_muscles: data.large_muscles || data.large || [],
                small_muscles: data.small_muscles || data.small || [],
                muscle_groups: data.muscle_groups || data.muscleGroups || {},
                equipment_profiles: data.equipment_profiles || data.equipmentProfiles || {},
                aliases: data.aliases || {}
            };
        }

        function applyBootstrapData(data = {}, requestContext = null) {
            if (data.oneRms) {
                oneRms = data.oneRms;
                persistedActiveSplit = parseInt(oneRms.activeSplit, 10) || 5;
            }
            sheetsConnected = !!data.sheetsConnected;
            routineData = data.routine || routineData || {};
            if (data.exerciseDefinitions) {
                exerciseDefinitions = normalizeExerciseDefinitionsPayload(data.exerciseDefinitions);
            }
            if (Array.isArray(data.logs)) {
                completedLogs = data.logs;
            }
            if (Array.isArray(data.cardioLogs)) {
                cardioLogs = data.cardioLogs;
            }
            if (Array.isArray(data.replacements)) {
                replacementLogs = data.replacements;
            }
            const statusApplied = applyRoutineProgressPayload(data, {
                requestContext,
                statusSplit: data.oneRms?.activeSplit ?? oneRms.activeSplit
            });

            if (data.status && statusApplied) {
                nextRecommendedDayId = data.status.nextRecommendedDay || "Day 1";
            }
            if (Array.isArray(data.gyms)) {
                setGymState(data.gyms, data.activeGymId);
            }

            updateSettingsUI();
            renderCalendar();
            updateRecommendationUI();
            renderTwoDayProgramPanel();
            renderSplitSelectorGrid();
        }

        async function fetchBootstrap() {
            const requestContext = beginRoutineProgressRequest();
            try {
                const res = await apiFetch("/api/workout/bootstrap");
                if (!res.ok) {
                    throw new Error(`Bootstrap failed: ${res.status}`);
                }
                const data = await res.json();
                applyBootstrapData(data, requestContext);
            } catch (err) {
                if (err.message === "Unauthorized") {
                    throw err;
                }
                console.error("Bootstrap load failed", err);
                await fetchSettings();
                await Promise.all([
                    fetchGyms(),
                    fetchExerciseDefinitions(),
                    fetchRoutine(),
                    fetchRoutineProgressStatus(),
                    fetchStatus(),
                    fetchLogs(),
                    fetchCardioLogs(),
                    fetchReplacementLogs()
                ]);
            }
        }

        // Fetch settings from server
        async function fetchSettings() {
            try {
                const res = await apiFetch("/api/workout/settings");
                const data = await res.json();
                oneRms = data.oneRms;
                persistedActiveSplit = parseInt(oneRms.activeSplit, 10) || 5;
                sheetsConnected = data.sheetsConnected;
                updateSettingsUI();
            } catch (err) {
                console.error("1RM 로드 실패", err);
            }
        }

        async function fetchGyms() {
            try {
                const res = await apiFetch("/api/workout/gyms");
                const data = await res.json();
                setGymState(data.gyms || [], data.activeGymId);
                renderGymSettingsUI();
            } catch (err) {
                console.error("헬스장 설정 로드 실패", err);
            }
        }

        async function fetchExerciseDefinitions() {
            try {
                const res = await apiFetch("/api/exercises");
                const data = await res.json();
                exerciseDefinitions = normalizeExerciseDefinitionsPayload(data);
            } catch (err) {
                console.error("운동 사전 로드 실패", err);
                exerciseDefinitions = { large_muscles: [], small_muscles: [], muscle_groups: {}, equipment_profiles: {}, aliases: {} };
            }
        }

        async function fetchRoutineProgressStatus() {
            const statusSplit = parseInt(oneRms.activeSplit, 10) || 5;
            const requestContext = beginRoutineProgressRequest();
            try {
                const res = await apiFetch("/api/routine-progress");
                if (!res.ok) throw new Error(`Routine progress fetch failed: ${res.status}`);
                const data = await res.json();
                applyRoutineProgressPayload(data, {requestContext, statusSplit});
                renderTwoDayProgramPanel();
                return true;
            } catch (err) {
                console.error("프로그램 진행 상태 조회 실패", err);
                return false;
            }
        }

        function updateSettingsUI() {
            const squatInput = document.getElementById("input-squat");
            const benchInput = document.getElementById("input-bench");
            const deadliftInput = document.getElementById("input-deadlift");
            if (squatInput) squatInput.value = oneRms.squat;
            if (benchInput) benchInput.value = oneRms.bench;
            if (deadliftInput) deadliftInput.value = oneRms.deadlift;

            const dotClass = sheetsConnected ? "status-dot connected" : "status-dot fallback";
            const statusText = sheetsConnected ? "구글 시트 연동 완료 (실시간 동기화)" : "구글 시트 미연동 (로컬 임시 저장 모드)";

            document.getElementById("home-status-dot").className = dotClass;
            document.getElementById("home-conn-text").innerText = statusText;
            const settingsStatusDot = document.getElementById("settings-status-dot");
            const settingsConnText = document.getElementById("settings-conn-text");
            const settingsConnStatus = document.getElementById("settings-conn-status");
            if (settingsStatusDot) settingsStatusDot.className = dotClass;
            if (settingsConnText) settingsConnText.innerText = statusText;
            if (settingsConnStatus) settingsConnStatus.className = `settings-sync-state ${sheetsConnected ? "connected" : "fallback"}`;

            updateSbdPreview();
            renderGymSettingsUI();
            setActiveSplitSegmentUI();
        }

        function formatKg(value) {
            const num = parseFloat(value) || 0;
            return Number.isInteger(num) ? String(num) : String(num).replace(/\.0$/, "");
        }

        function roundToHalf(value) {
            return Math.round((parseFloat(value) || 0) / 2.5) * 2.5;
        }

        function updateSbdPreview() {
            const squat = parseFloat(document.getElementById("input-squat")?.value) || 0;
            const bench = parseFloat(document.getElementById("input-bench")?.value) || 0;
            const deadlift = parseFloat(document.getElementById("input-deadlift")?.value) || 0;

            const squatPreview = document.getElementById("squat-preview");
            const benchPreview = document.getElementById("bench-preview");
            const deadliftPreview = document.getElementById("deadlift-preview");
            if (squatPreview) squatPreview.innerText = `목표 예시 75% = ${formatKg(roundToHalf(squat * 0.75))}kg`;
            if (benchPreview) benchPreview.innerText = `목표 예시 75% = ${formatKg(roundToHalf(bench * 0.75))}kg`;
            if (deadliftPreview) deadliftPreview.innerText = `목표 예시 75% = ${formatKg(roundToHalf(deadlift * 0.75))}kg`;
        }

        function switchSettingsPanel(panelName) {
            document.querySelectorAll(".settings-tab").forEach(btn => btn.classList.remove("active"));
            document.querySelectorAll(".settings-panel").forEach(panel => panel.classList.remove("active"));

            const tab = document.getElementById(`settings-tab-${panelName}`);
            const panel = document.getElementById(`settings-panel-${panelName}`);
            if (tab) tab.classList.add("active");
            if (panel) panel.classList.add("active");
        }

        function focusGymSettingsEditor() {
            switchSettingsPanel("gym");
            const editor = document.getElementById("gym-editor-section");
            if (editor) {
                editor.scrollIntoView({ behavior: "smooth", block: "start" });
            }
            setTimeout(() => {
                document.getElementById("gym-name-input")?.focus({ preventScroll: true });
            }, 250);
        }

        function getDefaultGymState() {
            return {
                id: "gym_default",
                name: "우리동네 헬스장",
                barbellWeight: 20.0,
                availablePlates: standardPlates,
                dumbbellInterval: 2.0,
                machineProgressionMap: {}
            };
        }

        function getGymSignature(gym) {
            const source = gym || {};
            const name = String(source.name || "우리동네 헬스장").trim().toLowerCase();
            const plates = (source.availablePlates || standardPlates)
                .map(value => parseFloat(value))
                .filter(value => value > 0)
                .sort((a, b) => b - a)
                .join(",");
            const machineMap = source.machineProgressionMap && typeof source.machineProgressionMap === "object"
                ? source.machineProgressionMap
                : {};
            const machineMapText = JSON.stringify(Object.keys(machineMap).sort().reduce((acc, key) => {
                acc[key] = machineMap[key];
                return acc;
            }, {}));

            return [
                name,
                parseFloat(source.barbellWeight || 20.0).toFixed(3),
                plates,
                parseFloat(source.dumbbellInterval || 2.0).toFixed(3),
                machineMapText
            ].join("|");
        }

        function normalizeGymList(nextGyms, preferredActiveId = null) {
            const preferredId = String(preferredActiveId || "").trim();
            const clean = [];
            const seen = new Map();

            (Array.isArray(nextGyms) ? nextGyms : []).forEach(gym => {
                const normalized = { ...getDefaultGymState(), ...gym };
                const key = getGymSignature(normalized);
                if (seen.has(key)) {
                    if (normalized.id === preferredId) {
                        clean[seen.get(key)] = normalized;
                    }
                    return;
                }
                seen.set(key, clean.length);
                clean.push(normalized);
            });

            if (!clean.length) clean.push(getDefaultGymState());
            const normalizedActiveId = clean.some(gym => gym.id === preferredId) ? preferredId : clean[0].id;
            return { gyms: clean, activeGymId: normalizedActiveId };
        }

        function setGymState(nextGyms, preferredActiveId = null) {
            const normalized = normalizeGymList(nextGyms, preferredActiveId);
            gyms = normalized.gyms;
            activeGymId = normalized.activeGymId;
        }

        function getNextGymName() {
            const baseName = "새 헬스장";
            const existingNames = new Set(gyms.map(gym => String(gym.name || "").trim()));
            if (!existingNames.has(baseName)) return baseName;

            let suffix = 2;
            while (existingNames.has(`${baseName} ${suffix}`)) {
                suffix += 1;
            }
            return `${baseName} ${suffix}`;
        }

        function getActiveGym() {
            return gyms.find(gym => gym.id === activeGymId) || gyms[0] || getDefaultGymState();
        }

        function collectGymForm() {
            const name = (document.getElementById("gym-name-input")?.value || "우리동네 헬스장").trim();
            const plates = Array.from(document.querySelectorAll(".gym-plate-check:checked"))
                .map(input => parseFloat(input.value))
                .filter(value => value > 0);
            const intervalInput = document.querySelector("input[name='gym-db-interval']:checked");

            return {
                name: name || "우리동네 헬스장",
                barbellWeight: 20.0,
                availablePlates: plates.length ? plates : standardPlates,
                dumbbellInterval: parseFloat(intervalInput?.value) || 2.0
            };
        }

        function setGymForm(gym) {
            const nameInput = document.getElementById("gym-name-input");
            const selectedPlates = new Set((gym.availablePlates || standardPlates).map(value => String(parseFloat(value))));
            const interval = String(parseFloat(gym.dumbbellInterval || 2.0));

            if (nameInput) nameInput.value = gym.name || "우리동네 헬스장";
            document.querySelectorAll(".gym-plate-check").forEach(input => {
                input.checked = selectedPlates.has(String(parseFloat(input.value)));
            });
            document.querySelectorAll("input[name='gym-db-interval']").forEach(input => {
                input.checked = String(parseFloat(input.value)) === interval;
            });
            if (!document.querySelector("input[name='gym-db-interval']:checked")) {
                const defaultInterval = document.querySelector("input[name='gym-db-interval'][value='2.0']");
                if (defaultInterval) defaultInterval.checked = true;
            }
        }

        function renderPlateChips(containerId, plates) {
            const container = document.getElementById(containerId);
            if (!container) return;
            container.innerHTML = "";
            (plates && plates.length ? plates : standardPlates).forEach(plate => {
                const chip = document.createElement("span");
                chip.className = "start-check-chip";
                chip.innerText = `${formatKg(plate)}kg`;
                container.appendChild(chip);
            });
        }

        function renderGymEquipmentPreview(sourceGym = null) {
            const gym = sourceGym || { ...getActiveGym(), ...collectGymForm() };
            const plates = gym.availablePlates && gym.availablePlates.length ? gym.availablePlates : standardPlates;
            const interval = parseFloat(gym.dumbbellInterval) || 2.0;
            const gymName = gym.name || "우리동네 헬스장";

            const previewName = document.getElementById("gym-preview-name");
            const previewPlateCount = document.getElementById("gym-preview-plate-count");
            const previewDbSummary = document.getElementById("gym-preview-db-summary");
            const previewDbChip = document.getElementById("gym-preview-db-chip");
            if (previewName) previewName.innerText = gymName;
            if (previewPlateCount) previewPlateCount.innerText = `${plates.length}종`;
            if (previewDbSummary) previewDbSummary.innerText = `${formatKg(interval)}kg 단위로 보정`;
            if (previewDbChip) previewDbChip.innerText = `덤벨 ${formatKg(interval)}kg 간격`;
            renderPlateChips("gym-preview-plates", plates);
        }

        function renderGymSettingsUI() {
            const select = document.getElementById("gym-select");
            if (!select) return;

            if (!gyms.length) {
                setGymState([getDefaultGymState()], activeGymId);
            } else {
                setGymState(gyms, activeGymId);
            }

            select.innerHTML = "";
            gyms.forEach(gym => {
                const option = document.createElement("option");
                option.value = gym.id;
                option.textContent = gym.name || "우리동네 헬스장";
                option.selected = gym.id === activeGymId;
                select.appendChild(option);
            });

            const activeGym = getActiveGym();
            setGymForm(activeGym);
            renderGymEquipmentPreview(activeGym);
        }

        async function selectGymSetting(gymId) {
            if (!gymId || isMutatingGymSettings) return;
            const previousGymId = activeGymId;
            const selectionEpoch = authRequestEpoch;
            isMutatingGymSettings = true;
            setGymMutationSaving(true);
            activeGymId = gymId;
            renderGymSettingsUI();

            try {
                const res = await apiFetch(`/api/workout/gyms/select/${encodeURIComponent(gymId)}`, { method: "POST" });
                await requireApiSuccess(res);
                const data = await res.json().catch(() => ({}));
                if (data.success === false) throw new Error("헬스장 선택을 저장하지 못했습니다.");
                if (Array.isArray(data.gyms)) {
                    setGymState(data.gyms, data.activeGymId || gymId);
                } else if (data.activeGymId) {
                    activeGymId = data.activeGymId;
                }
                renderGymSettingsUI();
                updateRecommendationUI();
                renderSplitSelectorGrid();
                fetchRoutine()
                    .then(() => {
                        updateRecommendationUI();
                        renderSplitSelectorGrid();
                    })
                    .catch(err => console.error("루틴 재계산 실패", err));
            } catch (err) {
                console.error("헬스장 선택 실패", err);
                if (selectionEpoch === authRequestEpoch) {
                    activeGymId = previousGymId;
                    renderGymSettingsUI();
                    alert("헬스장 선택을 저장하지 못해 이전 설정으로 되돌렸습니다.");
                }
            } finally {
                if (selectionEpoch === authRequestEpoch) {
                    isMutatingGymSettings = false;
                    setGymMutationSaving(false);
                }
            }
        }

        async function addGymSetting() {
            if (isMutatingGymSettings) return;
            const nextName = getNextGymName();
            if (!confirm(`${nextName}을 추가할까요?`)) return;
            const mutationEpoch = authRequestEpoch;
            isMutatingGymSettings = true;
            setGymMutationSaving(true);

            try {
                const res = await apiFetch("/api/workout/gyms", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        name: nextName,
                        barbellWeight: 20.0,
                        availablePlates: standardPlates,
                        dumbbellInterval: 2.0
                    })
                });
                await requireApiSuccess(res);
                const data = await res.json();
                if (data.success === false) throw new Error("헬스장을 추가하지 못했습니다.");
                if (Array.isArray(data.gyms)) {
                    setGymState(data.gyms, data.activeGymId || data.activeGym?.id);
                } else {
                    setGymState([...gyms, data], data.id);
                }
                renderGymSettingsUI();
                switchSettingsPanel("gym");
            } catch (err) {
                console.error("헬스장 추가 실패", err);
                alert("헬스장을 추가하지 못했습니다. 다시 시도해주세요.");
            } finally {
                if (mutationEpoch === authRequestEpoch) {
                    isMutatingGymSettings = false;
                    setGymMutationSaving(false);
                }
            }
        }

        async function saveGymSettings() {
            if (isSavingGymSettings || isMutatingGymSettings) return;
            const gym = getActiveGym();
            const body = collectGymForm();
            const mutationEpoch = authRequestEpoch;

            isSavingGymSettings = true;
            isMutatingGymSettings = true;
            setGymMutationSaving(true);
            try {
                const res = await apiFetch(`/api/workout/gyms/${encodeURIComponent(gym.id)}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body)
                });
                await requireApiSuccess(res);
                const saved = await res.json().catch(() => ({}));
                if (saved.success === false) throw new Error("헬스장 설정을 저장하지 못했습니다.");
                if (Array.isArray(saved.gyms)) {
                    setGymState(saved.gyms, saved.activeGymId || activeGymId);
                } else {
                    const idx = gyms.findIndex(item => item.id === gym.id);
                    const updatedGym = { ...gym, ...body, ...(saved.id ? saved : {}) };
                    if (idx >= 0) gyms[idx] = updatedGym;
                    setGymState(gyms, activeGymId);
                }
                renderGymSettingsUI();
                updateRecommendationUI();
                renderSplitSelectorGrid();
                alert("헬스장 설정이 저장되었습니다.");
                fetchRoutine()
                    .then(() => {
                        updateRecommendationUI();
                        renderSplitSelectorGrid();
                    })
                    .catch(err => console.error("루틴 재계산 실패", err));
            } catch (err) {
                console.error("헬스장 저장 실패", err);
                alert("헬스장 설정을 저장하지 못했습니다. 입력값은 유지됩니다. 다시 시도해주세요.");
            } finally {
                if (mutationEpoch === authRequestEpoch) {
                    isSavingGymSettings = false;
                    isMutatingGymSettings = false;
                    setGymMutationSaving(false);
                }
            }
        }

        async function deleteActiveGym() {
            if (isMutatingGymSettings) return;
            const gym = getActiveGym();
            if (!gym || gyms.length <= 1) {
                alert("헬스장은 최소 1개가 필요합니다.");
                return;
            }
            if (!confirm(`${gym.name} 설정을 삭제할까요?`)) return;
            const mutationEpoch = authRequestEpoch;
            isMutatingGymSettings = true;
            setGymMutationSaving(true);

            try {
                const res = await apiFetch(`/api/workout/gyms/${encodeURIComponent(gym.id)}`, { method: "DELETE" });
                await requireApiSuccess(res);
                const data = await res.json().catch(() => ({}));
                if (data.success !== true) throw new Error("헬스장을 삭제하지 못했습니다.");
                await fetchGyms();
                await fetchRoutine();
                updateRecommendationUI();
                renderSplitSelectorGrid();
            } catch (err) {
                console.error("헬스장 삭제 실패", err);
                alert("헬스장을 삭제하지 못했습니다. 다시 시도해주세요.");
            } finally {
                if (mutationEpoch === authRequestEpoch) {
                    isMutatingGymSettings = false;
                    setGymMutationSaving(false);
                }
            }
        }

        function setActiveSplitSegmentUI() {
            document.querySelectorAll(".split-segment-btn").forEach(btn => {
                btn.classList.remove("active");
            });
            const activeBtn = document.getElementById("split-btn-" + oneRms.activeSplit);
            if (activeBtn) {
                activeBtn.classList.add("active");
            }
        }

        // Fetch routines for all splits
        async function fetchRoutine() {
            try {
                const res = await apiFetch("/api/workout/routine");
                routineData = await res.json();
            } catch (err) {
                console.error("루틴 정보 로드 실패", err);
            }
        }

        // Fetch recommendation status
        async function fetchStatus() {
            const statusSplit = parseInt(oneRms.activeSplit, 10) || 5;
            const requestContext = beginRoutineProgressRequest();
            try {
                const res = await apiFetch("/api/workout/status");
                if (!res.ok) throw new Error(`Status fetch failed: ${res.status}`);
                const data = await res.json();
                const statusApplied = applyRoutineProgressPayload(data, {
                    requestContext, statusSplit, applyProgress: false
                });
                if (statusApplied && (parseInt(oneRms.activeSplit, 10) || 5) === statusSplit) {
                    nextRecommendedDayId = data.nextRecommendedDay || "Day 1";
                }
                renderTwoDayProgramPanel();
                return statusApplied;
            } catch (err) {
                console.error("추천 정보 조회 실패", err);
                return false;
            }
        }

        // Update Today's Recommendation Card
        function updateRecommendationUI() {
            const currentSplitStr = String(oneRms.activeSplit);
            const activeRoutine = routineData[currentSplitStr];
            if (!activeRoutine) return;

            // Make sure recommended day is within the active split scope
            let nextDay = activeRoutine.find(d => d.id === nextRecommendedDayId);
            if (!nextDay) {
                nextDay = activeRoutine[0];
                nextRecommendedDayId = nextDay.id;
            }

            if (nextDay) {
                const currentWeek = getActiveWeekNum();
                const activeProgress = getRoutineProgress(oneRms.activeSplit);
                const startButton = document.getElementById("recommend-start-btn");
                if (startButton) {
                    startButton.innerHTML = "⚡ 추천 운동 시작하기";
                    startButton.onclick = startRecommendedWorkout;
                }
                if (oneRms.activeSplit === 2 && currentWeek > (parseInt(activeProgress.blockLength, 10) || 12)) {
                    const nextVersion = activeProgress.nextVersion || (activeProgress.version === "ver.1" ? "ver.2" : "ver.1");
                    document.getElementById("recommend-name").innerText = `Week ${currentWeek} - 1RM 측정 / 휴식 주간`;
                    document.getElementById("recommend-desc").innerText = `SBD 1RM을 다시 확인하고 회복한 뒤 ${nextVersion} 12주 블록으로 넘어갑니다.`;
                    if (startButton) {
                        startButton.innerHTML = `⚡ ${nextVersion} 시작`;
                        startButton.onclick = () => setTwoDayVersion(nextVersion, { reset: true });
                    }
                    return;
                }
                document.getElementById("recommend-name").innerText = getProgramWorkoutTitle(nextDay, currentWeek, getActiveProgramDayNum());
                
                const descriptions = {
                    2: {
                        "Day 1": "하체 #1: 스쿼트/힌지/고립 하체로 첫 하체 세션을 구성합니다.",
                        "Day 2": "상체 #1: 벤치, 풀다운, OHP, 로우와 팔 보조를 진행합니다.",
                        "Day 3": "하체 #2: 데드리프트 또는 스쿼트 변형과 단측 하체를 보강합니다.",
                        "Day 4": "상체 #2: 프레스와 당기기, 어깨/팔 보조를 균형 있게 채웁니다."
                    },
                    3: {
                        "Day 1": "Push: 가슴, 어깨, 삼두를 한 번에 묶는 밀기 세션입니다.",
                        "Day 2": "Pull: 등, 후면 어깨, 이두를 묶는 당기기 세션입니다.",
                        "Day 3": "Legs: 스쿼트, 힙힌지, 하체 고립, 코어를 한 번에 정리합니다."
                    },
                    4: {
                        "Day 1": "가슴/삼두: 벤치프레스와 프레스 보조 운동을 중심으로 진행합니다.",
                        "Day 2": "등/이두: 로우와 풀다운을 중심으로 등 전체를 채웁니다.",
                        "Day 3": "하체: 스쿼트와 후면 사슬 운동을 같이 가져갑니다.",
                        "Day 4": "어깨/팔: OHP, 레터럴, 팔 고립 운동으로 마무리합니다."
                    },
                    5: {
                        "Day 1": "가슴: 벤치프레스와 인클라인 프레스로 가슴 볼륨을 쌓습니다.",
                        "Day 2": "등: 로우와 풀다운으로 두께와 너비를 같이 가져갑니다.",
                        "Day 3": "어깨: OHP와 레터럴, 후면 어깨를 분리해서 진행합니다.",
                        "Day 4": "하체: 스쿼트, RDL, 프레스와 고립 운동을 순서대로 진행합니다.",
                        "Day 5": "팔: 이두와 삼두를 짧고 집중적으로 정리합니다."
                    }
                };
                const desc = descriptions[oneRms.activeSplit]?.[nextRecommendedDayId] || "";

                document.getElementById("recommend-desc").innerText = desc;
            }
        }

        function escapeHtml(value) {
            return String(value ?? "")
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;")
                .replace(/'/g, "&#39;");
        }

        function getRoutineDayNumber(dayId, fallbackIndex = 0) {
            const match = String(dayId || "").match(/\d+/);
            return match ? parseInt(match[0], 10) : fallbackIndex + 1;
        }

        function getRoutineTitle(day) {
            return String(day?.name || day?.id || "")
                .split("|")
                .pop()
                .trim();
        }

        function getRoutineSessionTitle(day) {
            return getRoutineTitle(day)
                .replace(/^Day\s*\d+\s*[-–]\s*/i, "")
                .trim();
        }

        function getProgramWorkoutTitle(day, week = getActiveWeekNum(), programDay = getActiveProgramDayNum()) {
            const title = getRoutineSessionTitle(day) || getRoutineTitle(day);
            return `Week ${week} Day ${programDay} - ${title}`;
        }

        function getTopSetLabel(exercise) {
            const repsRange = String(exercise?.repsRange || "");
            const rangeNums = repsRange
                .split(/[~-]/)
                .map(part => parseInt(part.trim(), 10))
                .filter(value => Number.isFinite(value));
            const topReps = rangeNums.length
                ? Math.max(...rangeNums)
                : parseInt(exercise?.targetReps || exercise?.reps || 0, 10);
            return topReps > 0 ? `${topReps} reps` : "-";
        }

        function buildRoutineSummaryRows(day) {
            return (day.exercises || []).map(exercise => {
                const sets = parseInt(exercise.sets, 10) || 0;
                return `
                    <div class="routine-summary-cell exercise">${escapeHtml(exercise.name)}</div>
                    <div class="routine-summary-cell num">${sets || "-"}</div>
                    <div class="routine-summary-cell top">${escapeHtml(getTopSetLabel(exercise))}</div>
                `;
            }).join("");
        }

        function renderTwoDayProgramPanel() {
            const panel = document.getElementById("two-day-program-panel");
            if (!panel) return;
            const show = parseInt(oneRms.activeSplit, 10) === 2;
            panel.classList.toggle("active", show);
            if (!show) {
                panel.innerHTML = "";
                return;
            }

            const currentWeek = getActiveWeekNum();
            const activeProgress = getRoutineProgress(2);
            const blockLength = parseInt(activeProgress.blockLength, 10) || 12;
            const activeVersion = activeProgress.version || "ver.1";
            const nextVersion = activeProgress.nextVersion || (activeVersion === "ver.1" ? "ver.2" : "ver.1");
            const isRestWeek = currentWeek > blockLength || activeProgress.phase === "rest";

            panel.innerHTML = `
                <div class="two-day-program-top">
                    <div class="two-day-program-title">2분할 프로그램</div>
                    <div class="two-day-program-meta">${escapeHtml(activeVersion)} · W${Math.min(currentWeek, blockLength)}/${blockLength}</div>
                </div>
                <div class="two-day-version-row">
                    <button class="two-day-version-btn ${activeVersion === "ver.1" ? "active" : ""}" type="button" data-two-day-version="ver.1">ver.1</button>
                    <button class="two-day-version-btn ${activeVersion === "ver.2" ? "active" : ""}" type="button" data-two-day-version="ver.2">ver.2</button>
                </div>
                ${isRestWeek ? `
                    <div class="two-day-rest-panel">
                        <div class="two-day-rest-title">1RM 측정 / 휴식 주간</div>
                        <div class="two-day-rest-copy">12주 블록이 끝났습니다. SBD 1RM을 다시 확인하고 회복 주간을 가진 뒤 ${escapeHtml(nextVersion)}로 넘어갑니다.</div>
                        <button class="two-day-next-btn" type="button" data-two-day-version="${escapeHtml(nextVersion)}" data-two-day-reset="true">${escapeHtml(nextVersion)} 시작</button>
                    </div>
                ` : ""}
            `;
        }

        function nextTwoDayVersion(version) {
            return version === "ver.1" ? "ver.2" : "ver.1";
        }

        function applyOptimisticTwoDayVersion(version, options = {}) {
            const current = getRoutineProgress(2);
            const existingCycle = options.reset ? null : latestVersionCycle(current, version);
            const next = {
                ...current,
                version,
                nextVersion: nextTwoDayVersion(version),
                activeCycleId: existingCycle?.id || (version === current.version ? current.activeCycleId : "")
            };
            if (options.reset) {
                next.baselineLogCount = (completedLogs || []).filter(log => parseInt(log.split, 10) === 2).length;
                next.activeCycleId = "";
                next.startedAt = getLocalDateString(new Date());
                next.week = 1;
                next.programDay = 1;
                next.completedSessions = 0;
                next.lastCompletedDay = "";
                next.nextRecommendedDay = "Day 1";
                next.phase = "training";
            }
            routineProgress["2"] = next;
            twoDayProgram = { ...twoDayProgram, ...next };
            if (options.reset) {
                nextRecommendedDayId = "Day 1";
            }
        }

        async function setTwoDayVersion(version, options = {}) {
            if (activeWorkoutMinimized) {
                restoreActiveWorkoutView();
                return;
            }
            if (isChangingTwoDayVersion || !version
                    || (!options.reset && version === getRoutineProgress(2).version)) return;
            isChangingTwoDayVersion = true;
            const hadPreviousProgress = !!routineProgress["2"];
            const previousProgress = hadPreviousProgress ? { ...routineProgress["2"] } : null;
            const previousProgram = { ...twoDayProgram };
            const previousRecommendedDayId = nextRecommendedDayId;
            const requestedCycle = options.reset ? null : latestVersionCycle(previousProgram, version);
            const statusSplit = parseInt(oneRms.activeSplit, 10) || 5;
            const requestContext = beginRoutineProgressRequest([2]);
            const restorePreviousProgram = () => {
                if (hadPreviousProgress) routineProgress["2"] = previousProgress;
                else delete routineProgress["2"];
                twoDayProgram = previousProgram;
                nextRecommendedDayId = previousRecommendedDayId;
                renderTwoDayProgramPanel();
                updateRecommendationUI();
                renderSplitSelectorGrid();
            };

            applyOptimisticTwoDayVersion(version, options);
            renderTwoDayProgramPanel();
            updateRecommendationUI();
            renderSplitSelectorGrid();

            try {
                const res = await apiFetch("/api/routine-progress", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ split: 2, version, cycleId: requestedCycle?.id || "",
                        reset: !!options.reset, expectedUpdatedAt: String(previousProgram.updatedAt || "") })
                });
                if (!res.ok) {
                    const err = new Error(`2분할 버전 변경 실패: ${res.status}`);
                    err.status = res.status;
                    throw err;
                }
                const data = await res.json();
                const responseStatusSplit = parseInt(data.active?.split ?? statusSplit, 10) || 5;
                const statusApplied = applyRoutineProgressPayload(data, {requestContext, statusSplit});
                finishRoutineProgressMutation(requestContext);
                if (statusApplied && data.status?.nextRecommendedDay
                        && (parseInt(oneRms.activeSplit, 10) || 5) === responseStatusSplit) {
                    nextRecommendedDayId = data.status.nextRecommendedDay;
                }
                if (data.routine) {
                    routineData = data.routine;
                } else {
                    await fetchRoutine();
                }
                if (!data.status) {
                    await fetchStatus();
                }
                updateRecommendationUI();
                renderTwoDayProgramPanel();
                renderSplitSelectorGrid();
            } catch (err) {
                console.error("2분할 버전 변경 실패", err);
                restorePreviousProgram();
                if (err.status === 409) {
                    finishRoutineProgressMutation(requestContext);
                    const refreshed = await fetchRoutineProgressStatus();
                    if (refreshed) {
                        await Promise.all([fetchRoutine(), fetchStatus()]);
                        updateRecommendationUI();
                        renderSplitSelectorGrid();
                        alert("다른 기기에서 프로그램이 변경되어 최신 상태를 불러왔습니다. 다시 시도해주세요.");
                    } else {
                        alert("다른 기기에서 프로그램이 변경되었지만 최신 상태를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.");
                    }
                    return;
                }
                alert("2분할 프로그램 버전 변경에 실패했습니다. 잠시 후 다시 시도해주세요.");
            } finally {
                finishRoutineProgressMutation(requestContext);
                isChangingTwoDayVersion = false;
            }
        }

        document.addEventListener("click", event => {
            const button = event.target.closest("[data-two-day-version]");
            if (!button) return;
            setTwoDayVersion(button.dataset.twoDayVersion, { reset: button.dataset.twoDayReset === "true" });
        });

        document.addEventListener("click", event => {
            if (!event.target.closest(".recommend-menu-wrap")) {
                closeRecommendMenu();
            }
        });

        function toggleRoutineSummary(card) {
            const shouldOpen = !card.classList.contains("open");
            document.querySelectorAll(".routine-select-card").forEach(item => {
                item.classList.remove("open");
                const icon = item.querySelector(".routine-view-chevron");
                if (icon) icon.innerText = "▼";
            });
            card.classList.toggle("open", shouldOpen);
            const icon = card.querySelector(".routine-view-chevron");
            if (icon) icon.innerText = shouldOpen ? "▲" : "▼";
        }

        // Render manual split selectors (Home Tab)
        function renderSplitSelectorGrid() {
            const grid = document.getElementById("split-grid");
            grid.innerHTML = "";

            const currentSplitStr = String(oneRms.activeSplit);
            const activeRoutine = routineData[currentSplitStr];
            if (!activeRoutine) return;

            const currentWeek = getActiveWeekNum();
            const currentProgramDay = getActiveProgramDayNum();

            activeRoutine.forEach(day => {
                const card = document.createElement("article");
                card.className = "routine-select-card";
                const title = getRoutineTitle(day);

                card.innerHTML = `
                    <div class="routine-select-row">
                        <div class="routine-select-copy">
                            <div class="routine-select-title">${escapeHtml(title)}</div>
                            <button class="routine-view-btn" type="button">
                                <span class="routine-view-chevron">▼</span>
                                <span>루틴 보기</span>
                            </button>
                        </div>
                        <button class="routine-start-btn" type="button">
                            <span class="routine-start-play">▶</span>
                            <span>W${currentWeek} · D${currentProgramDay} 시작</span>
                        </button>
                    </div>
                    <div class="routine-summary">
                        <div class="routine-summary-table">
                            <div class="routine-summary-head title">Week ${currentWeek} · Day ${currentProgramDay}</div>
                            <div class="routine-summary-head">Set</div>
                            <div class="routine-summary-head">Top set</div>
                            ${buildRoutineSummaryRows(day)}
                        </div>
                    </div>
                `;

                card.querySelector(".routine-view-btn").onclick = () => toggleRoutineSummary(card);
                card.querySelector(".routine-start-btn").onclick = () => startSelectedWorkout(day.id);
                grid.appendChild(card);
            });
        }

        // Select a split segment
        function selectSplit(splitNum) {
            if (activeWorkoutMinimized) {
                restoreActiveWorkoutView();
                return;
            }
            if (oneRms.activeSplit === splitNum || isSavingSplitSettings || isSavingSettings) return;

            isSavingSplitSettings = true;
            setSettingsSaveButtonSaving(true);
            oneRms.activeSplit = splitNum;
            nextRecommendedDayId = getNextRoutineDayIdForSplit(splitNum);

            setActiveSplitSegmentUI();
            updateRecommendationUI();
            renderTwoDayProgramPanel();
            renderSplitSelectorGrid();

            const saveVersion = ++settingsSaveVersion;
            scheduleSettingsSave(saveVersion);
        }
