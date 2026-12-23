        // Global State Variables
        let oneRms = { squat: 150.0, bench: 100.0, deadlift: 160.0, ohp: 60.0, activeSplit: 5 };
        let sheetsConnected = false;
        let routineData = {}; // Keyed by split ("2", "3", "4", "5")
        let exerciseDefinitions = { large_muscles: [], small_muscles: [], muscle_groups: {}, equipment_profiles: {}, aliases: {} };
        let routineProgress = {};
        let routineProgressLoaded = false;
        let pendingRoutineRestartSplit = null;
        let routineProgressRequestCounter = 0;
        const routineProgressMutationBarrier = {};
        const routineProgressAppliedRequest = {};
        const routineStatusAppliedRequest = {};
        let isChangingTwoDayVersion = false;
        let twoDayProgram = { version: "ver.1", nextVersion: "ver.2", week: 1, blockLength: 12,
            baselineLogCount: 0, updatedAt: "", activeCycleId: "", versionCycles: [], phase: "training" };
        let completedLogs = [];
        let cardioLogs = [];
        let replacementLogs = [];
        let currentDayId = "Day 1";
        let activeWorkoutDay = null;
        let activeWorkoutMode = "routine";
        const freeWorkoutMuscleGroups = ["가슴", "등", "하체", "팔", "어깨"];
        let freeWorkoutMuscleTab = "가슴";
        let replacementExerciseIdx = null;
        let nextRecommendedDayId = "Day 1";
        let settingsSaveVersion = 0;
        let settingsSaveTimer = null;
        let persistedActiveSplit = 5;
        let isSavingSplitSettings = false;
        let isMutatingGymSettings = false;
        let isSavingSettings = false;
        let isSavingGymSettings = false;
        let activeWorkoutDraftSaveTimer = null;
        let isRestoringWorkoutDraft = false;
        let activeWorkoutDraftDisabled = false;
        let activeWorkoutDraftId = null;
        let activeWorkoutDraftCreatedAt = null;
        let activeWorkoutSubmissionId = null;
        let activeWorkoutSplit = null;
        let activeWorkoutWeek = null;
        let activeWorkoutProgramDay = null;
        let activeWorkoutRoutineVersion = "";
        let activeWorkoutCycleId = "";
        let pendingActiveWorkoutDraft = null;
        let isFinishingWorkout = false;
        let pendingWorkoutRetryTimer = null;
        let pendingWorkoutRetryInFlight = false;
        let activeFinishPendingSubmissionId = null;
        let workoutKeepAliveTimer = null;
        let pendingCardioRetryTimer = null;
        let pendingCardioRetryInFlight = false;
        let activeCardioFinishPendingSubmissionId = null;
        let activeHistoryExerciseName = "";
        let historyChartMetric = "weight";
        let activeHistoryPoints = [];
        const standardPlates = [20.0, 15.0, 10.0, 5.0, 2.5, 1.25];
        let gyms = [];
        let activeGymId = null;
        let authUser = null;
        let authSetupRequired = false;
        let authMode = "login";
        let appInitialized = false;
        const AUTH_CONTEXT_STORAGE_KEY = "lw_auth_context_changed_v1";
        let authRequestEpoch = 0;
        let authRequestController = new AbortController();
        let authContextRefreshPromise = null;

        // Stopwatch state
        let stopwatchElapsedMs = 0;
        let stopwatchStartedAt = 0;
        let stopwatchInterval = null;
        let stopwatchPaused = false;

        // Rest timer state
        let restTimerTotalMs = 0;
        let restTimerRemainingMs = 0;
        let restTimerEndsAt = 0;
        let restTimerInterval = null;
        let restTimerPaused = false;
        let activeRestExerciseIdx = null;
        let restPickerExerciseIdx = null;
        let activeWorkoutMinimized = false;
        let activeWorkoutScrollY = 0;
        let activeWorkoutBarSwipe = null;
        let activeWorkoutBarClickSuppressedUntil = 0;

        // Calendar state
        let currentYear = 2026;
        let currentMonth = 6; // 0-indexed (July)
        let selectedCalendarDate = null;

        function updateActiveWorkoutHeaderSpace() {
            const header = document.getElementById("active-workout-header");
            const visible = header && window.getComputedStyle(header).display !== "none";
            const height = visible ? Math.ceil(header.getBoundingClientRect().height) : 0;
            document.documentElement.style.setProperty("--active-workout-header-height", `${height}px`);
        }

        function scheduleActiveWorkoutHeaderSpaceUpdate() {
            updateActiveWorkoutHeaderSpace();
            requestAnimationFrame(updateActiveWorkoutHeaderSpace);
            setTimeout(updateActiveWorkoutHeaderSpace, 120);
        }

        function hasActiveWorkoutSession() {
            return !!activeWorkoutDraftCreatedAt && (activeWorkoutMode === "cardio" || !!activeWorkoutDay);
        }

        function setActiveWorkoutMinimized(isMinimized) {
            activeWorkoutMinimized = !!isMinimized;
            activeWorkoutBarSwipe = null;
            document.body.classList.toggle("workout-minimized", activeWorkoutMinimized);
            const header = document.getElementById("active-workout-header");
            const timerBar = header?.querySelector(".rest-timer-pill");
            header?.classList.toggle("minimized", activeWorkoutMinimized);
            timerBar?.setAttribute("aria-label", activeWorkoutMinimized ? "운동 화면으로 돌아가기" : "초시계 영역을 아래로 쓸어내려 운동 최소화");
            scheduleActiveWorkoutHeaderSpaceUpdate();
        }

        function minimizeActiveWorkout() {
            if (activeWorkoutMinimized || !hasActiveWorkoutSession()) return;
            activeWorkoutScrollY = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
            const workoutTitle = document.getElementById("active-day-title")?.innerText?.trim() || "운동";
            const minimizedLabel = document.getElementById("minimized-workout-label");
            if (minimizedLabel) minimizedLabel.innerText = `${workoutTitle} · 운동 진행 중`;
            saveActiveWorkoutDraftSync();
            setActiveWorkoutMinimized(true);
            document.getElementById("bottom-nav").style.display = "flex";
            switchTab("home-view");
            window.scrollTo({ top: 0, left: 0, behavior: "auto" });
        }

        function restoreActiveWorkoutView() {
            if (!activeWorkoutMinimized || !hasActiveWorkoutSession()) return;
            const restoreY = activeWorkoutScrollY;
            setActiveWorkoutMinimized(false);
            document.getElementById("bottom-nav").style.display = "none";
            document.querySelectorAll(".view-section").forEach(sec => sec.classList.remove("active"));
            document.getElementById("active-workout-view").classList.add("active");
            requestAnimationFrame(() => window.scrollTo({ top: restoreY, left: 0, behavior: "auto" }));
        }

        function toggleActiveWorkoutView() {
            if (activeWorkoutMinimized) restoreActiveWorkoutView();
            else minimizeActiveWorkout();
        }

        function handleActiveWorkoutBarClick(event) {
            if (Date.now() < activeWorkoutBarClickSuppressedUntil) {
                event.preventDefault();
                return;
            }
            if (activeWorkoutMinimized) restoreActiveWorkoutView();
        }

        function handleActiveWorkoutBarPointerDown(event) {
            if (activeWorkoutMinimized || event.target?.closest?.("#stopwatch-toggle")) return;
            activeWorkoutBarSwipe = {
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY
            };
            event.currentTarget?.setPointerCapture?.(event.pointerId);
        }

        function handleActiveWorkoutBarPointerMove(event) {
            if (!activeWorkoutBarSwipe || activeWorkoutBarSwipe.pointerId !== event.pointerId) return;
            const deltaX = event.clientX - activeWorkoutBarSwipe.startX;
            const deltaY = event.clientY - activeWorkoutBarSwipe.startY;
            if (deltaY < 44 || deltaY <= Math.abs(deltaX) * 1.2) return;
            event.preventDefault();
            activeWorkoutBarSwipe = null;
            activeWorkoutBarClickSuppressedUntil = Date.now() + 500;
            minimizeActiveWorkout();
        }

        function clearActiveWorkoutBarSwipe(event) {
            if (!activeWorkoutBarSwipe || activeWorkoutBarSwipe.pointerId !== event.pointerId) return;
            activeWorkoutBarSwipe = null;
        }

        function handleActiveWorkoutBarKeydown(event) {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            toggleActiveWorkoutView();
        }

        function setActiveWorkoutMode(mode = "routine") {
            activeWorkoutMode = mode;
            const header = document.getElementById("active-workout-header");
            if (header) {
                header.classList.toggle("cardio-mode", mode === "cardio");
            }
            scheduleActiveWorkoutHeaderSpaceUpdate();
        }

        function setActiveWorkoutHeaderVisible(isVisible) {
            const header = document.getElementById("active-workout-header");
            if (!header) return;
            if (!isVisible) {
                setActiveWorkoutMinimized(false);
                activeWorkoutScrollY = 0;
            }
            header.style.display = isVisible ? "flex" : "none";
            scheduleActiveWorkoutHeaderSpaceUpdate();
        }

        async function initializeApp() {
            if (appInitialized) {
                await refreshHomeData();
                return;
            }
            appInitialized = true;

            const today = new Date();
            currentYear = today.getFullYear();
            currentMonth = today.getMonth();

            await fetchBootstrap();
            migrateLegacyPendingSubmissions();
            await retryPendingWorkoutSubmissions();
            await retryPendingCardioSubmissions();
            
            // Check first-time onboarding
            checkOnboarding();

            // Set active split segment button
            setActiveSplitSegmentUI();
            
            // Render UI
            updateRecommendationUI();
            renderSplitSelectorGrid();
            await promptActiveWorkoutDraftIfAvailable();
        }
