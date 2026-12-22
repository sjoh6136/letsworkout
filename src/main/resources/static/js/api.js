        const RETRYABLE_STATUS_CODES = new Set([408, 425, 429, 500, 502, 503, 504]);
        const DEFAULT_REQUEST_TIMEOUT_MS = 25000;
        const FINISH_REQUEST_TIMEOUT_MS = 30000;
        const FINISH_ACTIVE_RETRY_ATTEMPTS = 1;
        const PENDING_WORKOUT_RETRY_DELAY_MS = 4000;
        const PENDING_WORKOUT_BACKGROUND_RETRY_MS = 15000;
        const WORKOUT_KEEPALIVE_INTERVAL_MS = 4 * 60 * 1000;

        function delay(ms) {
            return new Promise(resolve => setTimeout(resolve, ms));
        }

        function rotateAuthRequestContext() {
            authRequestEpoch += 1;
            authRequestController.abort();
            authRequestController = new AbortController();
        }

        function resetAccountRuntimeState() {
            if (settingsSaveTimer) clearTimeout(settingsSaveTimer);
            if (activeWorkoutDraftSaveTimer) clearTimeout(activeWorkoutDraftSaveTimer);
            if (pendingWorkoutRetryTimer) clearTimeout(pendingWorkoutRetryTimer);
            if (pendingCardioRetryTimer) clearTimeout(pendingCardioRetryTimer);
            settingsSaveTimer = null;
            activeWorkoutDraftSaveTimer = null;
            pendingWorkoutRetryTimer = null;
            pendingCardioRetryTimer = null;
            settingsSaveVersion += 1;
            isSavingSplitSettings = false;
            isSavingSettings = false;
            isSavingGymSettings = false;
            isMutatingGymSettings = false;
            setSettingsSaveButtonSaving(false);
            setGymMutationSaving(false);
            routineProgressRequestCounter += 1;
            Object.keys(routineProgressMutationBarrier).forEach(key => delete routineProgressMutationBarrier[key]);
            Object.keys(routineProgressAppliedRequest).forEach(key => delete routineProgressAppliedRequest[key]);
            Object.keys(routineStatusAppliedRequest).forEach(key => delete routineStatusAppliedRequest[key]);
            stopStopwatch();
            stopRestTimer();
            stopWorkoutKeepAlive();
            oneRms = { squat: 150.0, bench: 100.0, deadlift: 160.0, ohp: 60.0, activeSplit: 5 };
            persistedActiveSplit = 5;
            sheetsConnected = false;
            routineData = {};
            routineProgress = {};
            routineProgressLoaded = false;
            pendingRoutineRestartSplit = null;
            twoDayProgram = { version: "ver.1", nextVersion: "ver.2", week: 1, blockLength: 12,
                baselineLogCount: 0, updatedAt: "", activeCycleId: "", versionCycles: [], phase: "training" };
            completedLogs = [];
            cardioLogs = [];
            replacementLogs = [];
            currentDayId = "Day 1";
            activeWorkoutDay = null;
            activeWorkoutMode = "routine";
            replacementExerciseIdx = null;
            nextRecommendedDayId = "Day 1";
            activeWorkoutDraftDisabled = false;
            activeWorkoutDraftId = null;
            activeWorkoutDraftCreatedAt = null;
            activeWorkoutSubmissionId = null;
            activeWorkoutSplit = null;
            activeWorkoutWeek = null;
            activeWorkoutProgramDay = null;
            activeWorkoutRoutineVersion = "";
            activeWorkoutCycleId = "";
            pendingActiveWorkoutDraft = null;
            isFinishingWorkout = false;
            pendingWorkoutRetryInFlight = false;
            activeFinishPendingSubmissionId = null;
            pendingCardioRetryInFlight = false;
            activeCardioFinishPendingSubmissionId = null;
            activeHistoryExerciseName = "";
            activeHistoryPoints = [];
            gyms = [];
            activeGymId = null;
            selectedCalendarDate = null;
            appInitialized = false;
        }

        async function applyAuthStatus(status, message = "") {
            const previousOwner = currentStorageOwner();
            const nextUser = status?.authenticated ? status.user : null;
            const nextOwner = String(nextUser?.username || "").trim().toLowerCase();
            if (previousOwner && previousOwner !== nextOwner && activeWorkoutDay) {
                saveActiveWorkoutDraftSync();
            }
            rotateAuthRequestContext();
            resetAccountRuntimeState();
            authUser = nextUser;
            authSetupRequired = !!status?.setupRequired;
            if (!authUser) {
                setActiveWorkoutHeaderVisible(false);
                document.getElementById("bottom-nav").style.display = "flex";
                switchTab("home-view");
                showAuthOverlay(authSetupRequired, message || "로그인이 필요합니다.");
                return false;
            }
            await initializeApp();
            hideAuthOverlay();
            return true;
        }

        async function refreshAuthContextFromServer() {
            if (authContextRefreshPromise) return authContextRefreshPromise;
            authContextRefreshPromise = (async () => {
                const status = await fetchAuthStatus();
                return applyAuthStatus(status, "다른 탭에서 로그인 계정이 변경되었습니다.");
            })();
            try {
                return await authContextRefreshPromise;
            } finally {
                authContextRefreshPromise = null;
            }
        }

        function announceAuthContextChange(user = authUser) {
            try {
                localStorage.setItem(AUTH_CONTEXT_STORAGE_KEY, JSON.stringify({
                    owner: String(user?.username || "").trim().toLowerCase(),
                    changedAt: Date.now(),
                    nonce: Math.random().toString(16).slice(2)
                }));
            } catch (err) {
                console.warn("계정 변경 알림 저장 실패", err);
            }
        }

        window.addEventListener("storage", event => {
            if (event.key !== AUTH_CONTEXT_STORAGE_KEY || !event.newValue) return;
            let nextOwner = "";
            try {
                nextOwner = String(JSON.parse(event.newValue)?.owner || "").trim().toLowerCase();
            } catch (_) {
                return;
            }
            if (nextOwner === currentStorageOwner()) return;
            rotateAuthRequestContext();
            refreshAuthContextFromServer().catch(err => console.error("계정 변경 동기화 실패", err));
        });

        function pingWorkoutKeepAlive() {
            fetch("/api/workout/keepalive", {
                method: "POST",
                cache: "no-store",
                credentials: "same-origin"
            }).catch(() => {});
        }

        function startWorkoutKeepAlive() {
            stopWorkoutKeepAlive();
            pingWorkoutKeepAlive();
            workoutKeepAliveTimer = setInterval(pingWorkoutKeepAlive, WORKOUT_KEEPALIVE_INTERVAL_MS);
        }

        function stopWorkoutKeepAlive() {
            if (workoutKeepAliveTimer) {
                clearInterval(workoutKeepAliveTimer);
                workoutKeepAliveTimer = null;
            }
        }

        async function fetchAuthStatus() {
            try {
                const res = await fetch("/api/auth/status", { cache: "no-store", credentials: "same-origin" });
                if (!res.ok) {
                    return { authenticated: false, setupRequired: false, user: null };
                }
                const data = await res.json();
                return data;
            } catch (err) {
                console.error("로그인 상태 확인 실패", err);
                return { authenticated: false, setupRequired: false, user: null };
            }
        }

        function setAuthMode(mode, message = "") {
            authMode = mode === "register" ? "register" : "login";
            const isRegister = authMode === "register";
            const title = document.getElementById("auth-title");
            const copy = document.getElementById("auth-copy");
            const submit = document.getElementById("auth-submit-btn");
            const switchButton = document.getElementById("auth-switch-btn");
            const footnote = document.getElementById("auth-footnote");
            const passwordInput = document.getElementById("auth-password");
            const confirmField = document.getElementById("auth-password-confirm-field");
            const confirmInput = document.getElementById("auth-password-confirm");

            title.innerText = isRegister ? "회원가입" : "로그인";
            copy.innerText = isRegister
                ? "아이디는 영문 알파벳 2~32자, 비밀번호는 8자 이상으로 입력해주세요."
                : "운동 기록을 불러오려면 먼저 로그인해주세요.";
            submit.innerText = isRegister ? "가입하고 시작" : "로그인";
            switchButton.innerText = isRegister ? "이미 계정이 있나요? 로그인" : "계정이 없나요? 회원가입";
            footnote.innerText = isRegister
                ? "비밀번호는 평문이 아닌 해시로 저장됩니다."
                : "로그아웃 전까지 이 브라우저에서는 자동 로그인됩니다.";
            passwordInput.autocomplete = isRegister ? "new-password" : "current-password";
            confirmField.hidden = !isRegister;
            confirmInput.required = isRegister;
            if (!isRegister) confirmInput.value = "";

            setAuthError(message);
        }

        function toggleAuthMode() {
            setAuthMode(authMode === "register" ? "login" : "register");
        }

        function showAuthOverlay(setupRequired = false, message = "") {
            authSetupRequired = !!setupRequired;
            const overlay = document.getElementById("auth-overlay");

            setAuthMode(authSetupRequired ? "register" : "login", message);
            overlay.classList.remove("auth-checking");
            overlay.classList.remove("hidden");
            setTimeout(() => document.getElementById("auth-username").focus(), 50);
        }

        function hideAuthOverlay() {
            const overlay = document.getElementById("auth-overlay");
            overlay.classList.remove("auth-checking");
            overlay.classList.add("hidden");
            setAuthError("");
        }

        function setAuthError(message) {
            const box = document.getElementById("auth-error");
            box.innerText = message || "";
            box.classList.toggle("active", !!message);
        }

        async function submitAuth(event) {
            event.preventDefault();
            const submit = document.getElementById("auth-submit-btn");
            const username = document.getElementById("auth-username").value.trim();
            const password = document.getElementById("auth-password").value;
            const confirmPassword = document.getElementById("auth-password-confirm").value;
            const isRegister = authMode === "register";
            const endpoint = isRegister ? "/api/auth/register" : "/api/auth/login";
            if (isRegister && !/^[A-Za-z]{2,32}$/.test(username)) {
                setAuthError("아이디는 영문 알파벳 2~32자로 입력해주세요.");
                return;
            }
            if (isRegister && (password.length < 8 || password.length > 128)) {
                setAuthError("비밀번호는 8~128자로 입력해주세요.");
                return;
            }
            if (isRegister && password !== confirmPassword) {
                setAuthError("비밀번호가 서로 다릅니다.");
                return;
            }

            submit.disabled = true;
            setAuthError("");
            try {
                const res = await fetch(endpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "same-origin",
                    body: JSON.stringify({ username, password, displayName: username })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                    if (data.setupRequired) showAuthOverlay(true);
                    setAuthError(data.error || "로그인에 실패했습니다.");
                    return;
                }

                announceAuthContextChange(data.user);
                await applyAuthStatus({ authenticated: true, user: data.user, setupRequired: false });
            } catch (err) {
                console.error("로그인 요청 실패", err);
                setAuthError("서버에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.");
            } finally {
                submit.disabled = false;
            }
        }

        async function handleUnauthorized() {
            const previousOwner = currentStorageOwner();
            const status = await fetchAuthStatus();
            const nextOwner = String(status?.user?.username || "").trim().toLowerCase();
            if (status.authenticated && nextOwner === previousOwner) {
                return true;
            }
            await applyAuthStatus(status, "로그인이 필요합니다.");
            return false;
        }

        async function logout() {
            if (!confirm("로그아웃할까요? 이 브라우저의 자동 로그인이 해제됩니다.")) return;
            let logoutCompleted = false;
            try {
                const res = await fetch("/api/auth/logout", {
                    method: "POST",
                    credentials: "same-origin",
                    cache: "no-store"
                });
                logoutCompleted = res.ok;
            } catch (err) {
                console.error("로그아웃 실패", err);
            }
            clearActiveWorkoutDraft({ preservePending: true });
            rotateAuthRequestContext();
            resetAccountRuntimeState();
            authUser = null;
            setActiveWorkoutHeaderVisible(false);
            document.getElementById("bottom-nav").style.display = "flex";
            switchTab("home-view");
            showAuthOverlay(false);
            if (logoutCompleted) announceAuthContextChange(null);
        }

        async function fetchWithTimeout(url, options = {}) {
            const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal, ...fetchOptions } = options;
            if (!timeoutMs || timeoutMs <= 0) {
                return fetch(url, { ...fetchOptions, signal });
            }

            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
            if (signal) {
                if (signal.aborted) {
                    controller.abort();
                } else {
                    signal.addEventListener("abort", () => controller.abort(), { once: true });
                }
            }

            try {
                return await fetch(url, { ...fetchOptions, signal: controller.signal });
            } finally {
                clearTimeout(timeoutId);
            }
        }

        async function apiFetch(url, options = {}, retries = 3) {
            const requestOwner = currentStorageOwner();
            const requestEpoch = authRequestEpoch;
            const requestSignal = authRequestController.signal;
            const headers = { ...(options.headers || {}) };
            if (requestOwner) headers["X-LW-Expected-Username"] = requestOwner;
            const requestOptions = { ...options, headers, signal: options.signal || requestSignal };
            const accountContextChanged = () =>
                requestEpoch !== authRequestEpoch || requestOwner !== currentStorageOwner();
            const accountChangedError = () => new Error("AccountChanged");
            let lastError = null;
            for (let attempt = 0; attempt <= retries; attempt++) {
                try {
                    const res = await fetchWithTimeout(url, {
                        cache: "no-store", credentials: "same-origin", ...requestOptions
                    });
                    if (accountContextChanged()) throw accountChangedError();
                    if (res.status === 409 && res.headers?.get("X-LW-Account-Changed") === "1") {
                        await refreshAuthContextFromServer();
                        throw accountChangedError();
                    }
                    if (res.status === 401 && !url.startsWith("/api/auth/")) {
                        const stillAuthenticated = await handleUnauthorized();
                        if (stillAuthenticated && attempt < retries) {
                            await delay(350 * (attempt + 1));
                            continue;
                        }
                        throw new Error("Unauthorized");
                    }
                    if (!RETRYABLE_STATUS_CODES.has(res.status) || attempt === retries) {
                        return res;
                    }
                } catch (err) {
                    if (err.message === "Unauthorized" || err.message === "AccountChanged") {
                        throw err;
                    }
                    if (accountContextChanged()) throw accountChangedError();
                    lastError = err;
                    if (attempt === retries) {
                        throw err;
                    }
                }
                await delay(350 * (attempt + 1));
            }
            throw lastError || new Error("Request failed");
        }

        async function readApiError(res) {
            const fallback = `HTTP ${res.status}`;
            try {
                const data = await res.json();
                return data.message || data.error || fallback;
            } catch (err) {
                try {
                    const text = await res.text();
                    if (res.status === 404 && text.toLowerCase().includes("not found")) {
                        return "API 주소를 찾지 못했습니다. Flask 서버 주소에서 앱을 열어주세요.";
                    }
                    return text ? `${fallback}: ${text.slice(0, 120)}` : fallback;
                } catch (_) {
                    return fallback;
                }
            }
        }

        async function requireApiSuccess(res) {
            if (!res.ok) {
                throw new Error(await readApiError(res));
            }
            return res;
        }

        function readNetworkError(err) {
            if (err?.name === "AbortError") {
                return "저장 응답 시간이 초과되었습니다. Google Sheets 저장이 늦게 완료될 수 있습니다.";
            }
            return err?.message || "네트워크 오류";
        }
