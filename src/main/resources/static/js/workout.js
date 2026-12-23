        // Fetch logs
        async function fetchLogs() {
            try {
                const res = await apiFetch("/api/workout/logs");
                completedLogs = await res.json();
                renderCalendar();
                updateRecommendationUI();
                renderTwoDayProgramPanel();
                renderSplitSelectorGrid();
            } catch (err) {
                console.error("로그 리스트 조회 실패", err);
            }
        }

        async function fetchCardioLogs() {
            try {
                const res = await apiFetch("/api/cardio/logs");
                cardioLogs = await res.json();
                renderCalendar();
            } catch (err) {
                console.error("유산소 기록 조회 실패", err);
            }
        }

        async function fetchReplacementLogs() {
            try {
                const res = await apiFetch("/api/workout/replacements");
                replacementLogs = await res.json();
            } catch (err) {
                console.error("대체 운동 히스토리 조회 실패", err);
            }
        }

        // Tab Switch logic
        function switchTab(viewId) {
            document.querySelectorAll(".view-section").forEach(sec => {
                sec.classList.remove("active");
            });
            document.getElementById(viewId).classList.add("active");

            document.querySelectorAll(".nav-item").forEach(item => {
                item.classList.remove("active");
            });

            let idx = 0;
            if (viewId === "calendar-view") idx = 1;
            else if (viewId === "settings-view") idx = 2;
            document.querySelectorAll(".nav-item")[idx].classList.add("active");

            if (viewId === "calendar-view") {
                if (selectedCalendarDate) {
                    const selected = new Date(`${selectedCalendarDate}T00:00:00`);
                    currentYear = selected.getFullYear();
                    currentMonth = selected.getMonth();
                    renderCalendar();
                    selectCalendarDay(selectedCalendarDate, logsForDate(selectedCalendarDate));
                } else {
                    goToday();
                }
            }
        }

        function startRecommendedWorkout() {
            startWorkout(nextRecommendedDayId);
        }

        function startSelectedWorkout(dayId) {
            startWorkout(dayId);
        }

        function startWorkout(dayId) {
            if (activeWorkoutMinimized) {
                restoreActiveWorkoutView();
                return;
            }
            beginWorkout(dayId);
        }

        function openActiveWorkoutView() {
            setActiveWorkoutMinimized(false);
            document.getElementById("bottom-nav").style.display = "none";
            setActiveWorkoutHeaderVisible(true);
            document.querySelectorAll(".view-section").forEach(sec => {
                sec.classList.remove("active");
            });
            document.getElementById("active-workout-view").classList.add("active");
            resetWorkoutScroll();
        }

        function startFreeWorkout() {
            if (activeWorkoutMinimized) {
                restoreActiveWorkoutView();
                return;
            }
            if (!activeWorkoutDay && !activeWorkoutDraftDisabled && DraftManager.hasDraftSignal()) {
                promptActiveWorkoutDraftIfAvailable().then(found => {
                    if (!found) {
                        activeWorkoutDraftDisabled = true;
                        startFreeWorkout();
                    }
                });
                return;
            }
            setActiveWorkoutMode("free");
            activeWorkoutDraftDisabled = false;
            activeWorkoutDraftId = null;
            activeWorkoutDraftCreatedAt = Date.now();
            activeWorkoutSubmissionId = null;
            activeWorkoutSplit = 0;
            activeWorkoutWeek = 0;
            activeWorkoutProgramDay = 0;
            activeWorkoutRoutineVersion = "";
            activeWorkoutCycleId = "";
            currentDayId = "Free Workout";
            activeWorkoutDay = {
                id: "Free Workout",
                name: "자유운동",
                description: "",
                exercises: []
            };
            openActiveWorkoutView();
            document.getElementById("active-day-title").innerText = "자유운동";
            renderExercises(activeWorkoutDay);
            stopRestTimer();
            startStopwatch();
            startWorkoutKeepAlive();
            calculateVolume();
        }

        function startCardioWorkout() {
            if (activeWorkoutMinimized) {
                restoreActiveWorkoutView();
                return;
            }
            setActiveWorkoutMode("cardio");
            activeWorkoutDraftDisabled = true;
            activeWorkoutDraftId = null;
            activeWorkoutDraftCreatedAt = Date.now();
            activeWorkoutSubmissionId = null;
            activeWorkoutSplit = null;
            activeWorkoutWeek = null;
            activeWorkoutProgramDay = null;
            activeWorkoutRoutineVersion = "";
            activeWorkoutCycleId = "";
            activeWorkoutDay = null;
            currentDayId = "Cardio";
            openActiveWorkoutView();
            document.getElementById("active-day-title").innerText = "유산소";
            renderCardioWorkout();
            stopRestTimer();
            startStopwatch();
            startWorkoutKeepAlive();
            document.getElementById("vol-counter").innerText = "0";
        }

        function resetWorkoutScroll() {
            const scrollTop = () => {
                document.documentElement.scrollTop = 0;
                document.body.scrollTop = 0;
                window.scrollTo({ top: 0, left: 0, behavior: "auto" });
            };

            scrollTop();
            requestAnimationFrame(scrollTop);
            setTimeout(scrollTop, 0);
        }

        // Start active workout tracking
        function beginWorkout(dayId) {
            if (!dayId) return;
            if (!activeWorkoutDay && !activeWorkoutDraftDisabled && DraftManager.hasDraftSignal()) {
                promptActiveWorkoutDraftIfAvailable().then(found => {
                    if (!found) {
                        activeWorkoutDraftDisabled = true;
                        beginWorkout(dayId);
                    }
                });
                return;
            }
            activeWorkoutDraftDisabled = false;
            activeWorkoutDraftId = generateDraftId();
            activeWorkoutDraftCreatedAt = Date.now();
            activeWorkoutSubmissionId = null;
            currentDayId = dayId;
            const currentSplitStr = String(oneRms.activeSplit);
            const activeRoutine = routineData[currentSplitStr];
            if (!activeRoutine) return;

            const dayObj = activeRoutine.find(d => d.id === dayId);
            if (!dayObj) return;
            activeWorkoutSplit = parseInt(currentSplitStr, 10) || oneRms.activeSplit;
            const currentPosition = getProgramPosition(activeWorkoutSplit);
            activeWorkoutWeek = currentPosition.week;
            activeWorkoutProgramDay = currentPosition.programDay;
            const currentProgress = currentSplitStr === "2" ? getRoutineProgress(2) : {};
            activeWorkoutRoutineVersion = currentSplitStr === "2" ? String(currentProgress.version || "ver.1") : "";
            activeWorkoutCycleId = currentSplitStr === "2" ? String(currentProgress.activeCycleId || "") : "";
            setActiveWorkoutMode("routine");
            activeWorkoutDay = JSON.parse(JSON.stringify(dayObj));

            // Hide tabbar and show workout header
            openActiveWorkoutView();

            // Setup active details
            document.getElementById("active-day-title").innerText = getProgramWorkoutTitle(dayObj);
            
            renderExercises(activeWorkoutDay);
            
            // Start Timer
            stopRestTimer();
            startStopwatch();
            startWorkoutKeepAlive();
            calculateVolume();
            resetWorkoutScroll();
        }

        // Render exercise list in workout mode
        function renderExercises(dayObj) {
            const container = document.getElementById("workout-container");
            container.innerHTML = "";

            (dayObj.exercises || []).forEach((ex, exIdx) => {
                container.appendChild(createExerciseCard(ex, exIdx));
            });

            if (activeWorkoutMode === "free") {
                const addCard = document.createElement("div");
                addCard.className = "free-workout-add-card";
                addCard.innerHTML = `<button type="button" onclick="openFreeExercisePicker()">운동 추가</button>`;
                container.appendChild(addCard);
            }
            setFinishButtonSaving(hasPendingActiveWorkoutSubmission());
        }

        function renderCardioWorkout() {
            const container = document.getElementById("workout-container");
            container.innerHTML = `
                <div class="cardio-active-card">
                    <strong>오늘 유산소</strong>
                    <span>${getLocalDateString()}</span>
                </div>
            `;
        }

        function getRoutineBaseSets(exIdx) {
            if (activeWorkoutMode === "free" && activeWorkoutDay?.exercises?.[exIdx]) {
                const ex = activeWorkoutDay.exercises[exIdx];
                return parseInt(ex.baseSets || ex.sets, 10) || 0;
            }
            const activeRoutine = routineData[String(oneRms.activeSplit)];
            const routineDay = activeRoutine?.find(d => d.id === currentDayId);
            const routineEx = routineDay?.exercises?.[exIdx];
            return parseInt(routineEx?.sets, 10) || 0;
        }

        function ensureExerciseBaseSets(ex, exIdx) {
            if (!ex) return 1;
            const currentSets = parseInt(ex.sets, 10) || 1;
            const baseSets = parseInt(ex.baseSets, 10) || getRoutineBaseSets(exIdx) || currentSets;
            ex.baseSets = Math.min(baseSets, currentSets);
            return ex.baseSets;
        }

        function updateExerciseMeta(exIdx, ex) {
            const meta = document.getElementById(`exercise-meta-${exIdx}`);
            if (meta && ex) {
                meta.innerText = `${ex.sets}세트 × ${ex.repsRange}회 (RPE ${ex.rpeTarget})${ex.progressionWarning ? " · 기준 확인 필요" : ""}`;
            }
            const restLabel = document.getElementById(`exercise-rest-label-${exIdx}`);
            if (restLabel && ex) {
                restLabel.innerText = formatRestSeconds(getExerciseRestSeconds(ex));
            }
        }

        function formatRestSeconds(seconds) {
            const safeSeconds = Math.max(0, parseInt(seconds, 10) || 0);
            const minutes = Math.floor(safeSeconds / 60);
            const restSeconds = safeSeconds % 60;
            return `${minutes}:${String(restSeconds).padStart(2, "0")}`;
        }

        function getRestPreferenceStorageKey() {
            const owner = authUser?.username || authUser?.id || "single-user";
            return `lw_rest_timer_preferences_${owner}`;
        }

        function loadRestTimerPreferences() {
            try {
                const raw = localStorage.getItem(getRestPreferenceStorageKey());
                const parsed = raw ? JSON.parse(raw) : {};
                return parsed && typeof parsed === "object" ? parsed : {};
            } catch (err) {
                console.warn("휴식 타이머 설정 로드 실패", err);
                return {};
            }
        }

        function getSavedExerciseRestSeconds(ex) {
            const name = String(ex?.name || "").trim();
            if (!name) return 0;
            const value = parseInt(loadRestTimerPreferences()[name], 10);
            return Number.isFinite(value) && value > 0 ? value : 0;
        }

        function saveExerciseRestSecondsPreference(ex, seconds) {
            const name = String(ex?.name || "").trim();
            const safeSeconds = parseInt(seconds, 10);
            if (!name || !Number.isFinite(safeSeconds) || safeSeconds <= 0) return;

            const preferences = loadRestTimerPreferences();
            preferences[name] = safeSeconds;
            localStorage.setItem(getRestPreferenceStorageKey(), JSON.stringify(preferences));
        }

        function inferDefaultRestSeconds(ex) {
            const [minReps] = parseRepsRangeFrontend(ex?.repsRange);
            const name = normalizeExerciseText(ex?.name);
            const compoundTokens = [
                "스쿼트", "데드리프트", "벤치프레스", "오버헤드", "로우",
                "풀업", "랫 풀", "레그 프레스", "shoulder press", "bench", "squat", "deadlift", "row"
            ];
            const isCompound = compoundTokens.some(token => name.includes(normalizeExerciseText(token)))
                || (exerciseDefinitions.large_muscles || []).includes(ex?.name);
            if (isCompound && minReps <= 8) return 180;
            if (isCompound) return 120;
            if (minReps <= 8) return 120;
            if (minReps <= 10) return 90;
            return 60;
        }

        function getExerciseRestSeconds(ex) {
            const saved = getSavedExerciseRestSeconds(ex);
            if (saved > 0) {
                if (ex) ex.restSeconds = saved;
                return saved;
            }
            const current = parseInt(ex?.restSeconds, 10);
            if (Number.isFinite(current) && current > 0) return current;
            const inferred = inferDefaultRestSeconds(ex);
            if (ex) ex.restSeconds = inferred;
            return inferred;
        }

        function formatProgressionReturnNote(ex) {
            const suggestion = ex?.progressionReturnSuggestion;
            const gapDays = parseInt(ex?.progressionGapDays ?? suggestion?.gapDays, 10);
            if (!Number.isFinite(gapDays) || gapDays < 14 || !suggestion) return "";
            const suggestedWeight = Number(suggestion.suggestedWeight);
            if (!Number.isFinite(suggestedWeight)) return "";
            if (isAssistedMachineExercise(ex.name)) {
                if (!(suggestedWeight > 0)) {
                    return `${gapDays}일 공백 · 복귀 시 사용할 보조중량을 직접 추가해 시작하세요.`;
                }
                return `${gapDays}일 공백 · 복귀 첫 세션은 이전 보조중량 유지 또는 보조중량 10% 증가 제안(${formatKg(suggestedWeight)}kg)`;
            }
            return `${gapDays}일 공백 · 복귀 첫 세션은 이전 중량 유지 또는 이전 중량의 90% 제안(${formatKg(suggestedWeight)}kg)`;
        }

        function createExerciseCard(ex, exIdx) {
            ensureExerciseBaseSets(ex, exIdx);
            const card = document.createElement("div");
            card.className = "exercise-card";
            card.id = `exercise-card-${exIdx}`;

            const isSuper = ex.name.includes("슈퍼세트");
            const badge = isSuper ? '<span class="super-set-badge">SuperSet</span>' : "";
            const progressionWarning = ex.progressionWarning
                ? `<span style="color:#ffcf40" title="${escapeHtml(ex.progressionWarning)}"> · 기준 확인 필요</span>`
                : "";
            const returnNote = formatProgressionReturnNote(ex);
            const returnNoteHtml = returnNote
                ? `<div class="progression-return-note" id="exercise-return-note-${exIdx}">${escapeHtml(returnNote)}</div>`
                : "";

            card.innerHTML = `
                <div class="exercise-title">
                    <div class="exercise-title-main">
                        <button class="exercise-name-btn" type="button" onclick="openExerciseHistory(${exIdx})">${ex.name} ${badge}</button>
                        <span class="exercise-meta" id="exercise-meta-${exIdx}">${ex.sets}세트 × ${ex.repsRange}회 (RPE ${ex.rpeTarget})${progressionWarning}</span>
                    </div>
                    <button class="exercise-rest-btn" type="button" onclick="openExerciseRestPicker(${exIdx})" aria-label="${ex.name} 휴식 시간 설정">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <circle cx="12" cy="13" r="8"></circle>
                            <path d="M12 13V8"></path>
                            <path d="M9 2h6"></path>
                        </svg>
                        <span id="exercise-rest-label-${exIdx}">${formatRestSeconds(getExerciseRestSeconds(ex))}</span>
                    </button>
                </div>
                ${returnNoteHtml}
                <div class="sets-table" id="ex-${exIdx}">
                    <div class="set-row" style="font-weight:700; color:var(--text-main); border-bottom: 1px solid rgba(255, 255, 255, 0.08);">
                        <div class="set-no">#</div>
                        <div class="set-prev-info">Previous</div>
                        <div class="set-target-info">강도</div>
                        <div class="set-target-info">Kg</div>
                        <div class="set-target-info">Reps</div>
                        <div class="set-target-info">RPE</div>
                        <div></div>
                    </div>
                </div>
                <div class="exercise-actions">
                    <button class="replace-exercise-btn" type="button" onclick="openExerciseReplacement(${exIdx})">↔ 교체</button>
                    <button class="add-set-btn" type="button" onclick="addSet(${exIdx})">⊕ 세트</button>
                </div>
            `;

            const table = card.querySelector(".sets-table");
            for (let s = 1; s <= ex.sets; s++) {
                table.appendChild(createSetRow(ex, exIdx, s));
            }
            if (activeWorkoutMode !== "free") {
                const choice = document.createElement("div");
                choice.id = `progression-choice-${exIdx}`;
                choice.className = "progression-choice";
                choice.hidden = true;
                choice.innerHTML = `<div><span>다음 루틴에도 반영</span><button type="button" class="progression-basis" onclick="editProgressionBasis(${exIdx})"></button></div>
                    <button type="button" class="progression-switch" role="switch" aria-label="다음 루틴에도 반영" aria-checked="false" onclick="toggleProgressionChoice(${exIdx})"></button>`;
                card.insertBefore(choice, card.querySelector(".exercise-actions"));
                paintProgressionChoice(exIdx, ex, choice);
            }
            return card;
        }
