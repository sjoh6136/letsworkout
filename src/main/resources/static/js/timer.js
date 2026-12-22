        function startStopwatch() {
            if (stopwatchInterval) clearInterval(stopwatchInterval);
            stopwatchElapsedMs = 0;
            stopwatchStartedAt = performance.now();
            stopwatchPaused = false;
            updateStopwatchDisplay();
            updateStopwatchToggle();
            stopwatchInterval = setInterval(() => {
                updateStopwatchDisplay();
            }, 50);
        }

        function stopStopwatch() {
            if (stopwatchInterval) clearInterval(stopwatchInterval);
            stopwatchInterval = null;
            stopwatchPaused = false;
            updateStopwatchToggle();
        }

        function updateStopwatchDisplay() {
            const elapsedMs = stopwatchPaused
                ? stopwatchElapsedMs
                : Math.max(0, performance.now() - stopwatchStartedAt);
            const totalCentiseconds = Math.floor(elapsedMs / 10);
            const centiseconds = totalCentiseconds % 100;
            const totalSeconds = Math.floor(totalCentiseconds / 100);
            const seconds = totalSeconds % 60;
            const totalMinutes = Math.floor(totalSeconds / 60);
            const hours = Math.floor(totalMinutes / 60);
            const minutes = totalMinutes % 60;
            const mm = String(minutes).padStart(2, '0');
            const ss = String(seconds).padStart(2, '0');
            const cs = String(centiseconds).padStart(2, '0');
            const display = document.getElementById("stopwatch-display");
            if (!display) return;

            if (hours > 0) {
                display.classList.add("long-time");
                display.innerText = `${String(hours).padStart(2, '0')}:${mm}:${ss}:${cs}`;
            } else {
                display.classList.remove("long-time");
                display.innerText = `${mm}:${ss}:${cs}`;
            }
        }

        function updateStopwatchToggle() {
            const btn = document.getElementById("stopwatch-toggle");
            if (!btn) return;

            if (stopwatchPaused) {
                btn.classList.add("paused");
                btn.setAttribute("aria-label", "초시계 재개");
                btn.innerHTML = `
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M8 5v14l11-7z"></path>
                    </svg>
                `;
            } else {
                btn.classList.remove("paused");
                btn.setAttribute("aria-label", "초시계 일시정지");
                btn.innerHTML = `
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <rect x="7" y="5" width="3.5" height="14" rx="1"></rect>
                        <rect x="13.5" y="5" width="3.5" height="14" rx="1"></rect>
                    </svg>
                `;
            }
        }

        function toggleStopwatchPause() {
            if (!stopwatchInterval) return;
            if (stopwatchPaused) {
                stopwatchStartedAt = performance.now() - stopwatchElapsedMs;
                stopwatchPaused = false;
            } else {
                stopwatchElapsedMs = Math.max(0, performance.now() - stopwatchStartedAt);
                stopwatchPaused = true;
            }
            updateStopwatchDisplay();
            updateStopwatchToggle();
            scheduleActiveWorkoutDraftSave(0);
        }

        function updateRestTimerToggle() {
            const btn = document.getElementById("rest-timer-toggle");
            const icon = document.getElementById("rest-timer-icon");
            if (!btn) return;
            const hasActiveRest = restTimerInterval || restTimerRemainingMs > 0;
            btn.classList.toggle("paused", !!restTimerPaused);

            if (!hasActiveRest) {
                btn.setAttribute("aria-label", "휴식 타이머 대기");
                if (icon) {
                    icon.innerHTML = `
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <circle cx="12" cy="13" r="8"></circle>
                            <path d="M12 13V8"></path>
                            <path d="M9 2h6"></path>
                        </svg>
                    `;
                }
                return;
            }

            if (restTimerPaused) {
                btn.setAttribute("aria-label", "휴식 타이머 재개");
                if (icon) {
                    icon.innerHTML = `
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M8 5v14l11-7z"></path>
                        </svg>
                    `;
                }
            } else {
                btn.setAttribute("aria-label", "휴식 타이머 일시정지");
                if (icon) {
                    icon.innerHTML = `
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <rect x="7" y="5" width="3.8" height="14" rx="1"></rect>
                            <rect x="13.2" y="5" width="3.8" height="14" rx="1"></rect>
                        </svg>
                    `;
                }
            }
        }

        function paintRestTimer() {
            const display = document.getElementById("rest-timer-display");
            const fill = document.getElementById("rest-progress-fill");
            if (!display || !fill) return;

            if (restTimerInterval && !restTimerPaused) {
                restTimerRemainingMs = Math.max(0, restTimerEndsAt - Date.now());
            }

            if (restTimerRemainingMs <= 0 && !restTimerInterval) {
                display.innerText = "Rest";
            } else {
                const totalSeconds = Math.ceil(restTimerRemainingMs / 1000);
                const minutes = Math.floor(totalSeconds / 60);
                const seconds = totalSeconds % 60;
                display.innerText = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
            }

            const progress = restTimerTotalMs > 0 ? (restTimerRemainingMs / restTimerTotalMs) * 100 : 0;
            fill.style.width = `${Math.min(100, Math.max(0, progress))}%`;
        }

        function stopRestTimer() {
            if (restTimerInterval) clearInterval(restTimerInterval);
            restTimerInterval = null;
            restTimerTotalMs = 0;
            restTimerRemainingMs = 0;
            restTimerEndsAt = 0;
            restTimerPaused = false;
            activeRestExerciseIdx = null;
            updateRestTimerToggle();
            paintRestTimer();
        }

        function startRestTimerForExercise(exIdx) {
            const dayObj = getActiveWorkoutDayObj();
            const ex = dayObj?.exercises?.[exIdx];
            const seconds = getExerciseRestSeconds(ex);
            if (!seconds) return;

            if (restTimerInterval) clearInterval(restTimerInterval);
            restTimerTotalMs = seconds * 1000;
            restTimerRemainingMs = restTimerTotalMs;
            restTimerEndsAt = Date.now() + restTimerTotalMs;
            restTimerPaused = false;
            activeRestExerciseIdx = exIdx;
            updateRestTimerToggle();
            paintRestTimer();
            restTimerInterval = setInterval(() => {
                paintRestTimer();
                if (restTimerRemainingMs <= 0) {
                    stopRestTimer();
                }
            }, 250);
        }

        function toggleRestTimerPause() {
            if (!restTimerInterval && restTimerRemainingMs <= 0) return;
            if (restTimerPaused) {
                restTimerEndsAt = Date.now() + restTimerRemainingMs;
                restTimerPaused = false;
                restTimerInterval = setInterval(() => {
                    paintRestTimer();
                    if (restTimerRemainingMs <= 0) {
                        stopRestTimer();
                    }
                }, 250);
            } else {
                restTimerRemainingMs = Math.max(0, restTimerEndsAt - Date.now());
                restTimerPaused = true;
                if (restTimerInterval) clearInterval(restTimerInterval);
                restTimerInterval = null;
            }
            updateRestTimerToggle();
            paintRestTimer();
            scheduleActiveWorkoutDraftSave(0);
        }
