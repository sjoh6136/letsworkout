        function normalizeFreeWorkoutExercise(name) {
            const fallback = {
                name,
                sets: 3,
                repsRange: "8-12",
                rpeTarget: 8.0,
                targetReps: 8,
                defaultWeight: 0.0,
                targetWeight: 0.0,
                coreLift: false,
                intensity: 0.0
            };
            const ex = buildReplacementExercise(name, fallback);
            ex.originalExercise = "";
            ex.replacedExercise = "";
            ex.replacementApplied = false;
            ex.baseSets = parseInt(ex.sets, 10) || 3;
            return ex;
        }

        function groupExerciseLogsBySession(name, dayId = null, routineVersion = null) {
            return exerciseSessions(name, dayId, routineVersion).map(logs => ({
                date: logs[0].date, week: logs[0].week, day: logs[0].day,
                logs, exercise: name, replacement: false,
                routineVersion: logs.routineVersion || ""
            }));
        }

        function groupReplacementLogsByOriginal(name, dayId = null, routineVersion = null) {
            const split = activeWorkoutMode === "free" ? 0 : parseInt(oneRms.activeSplit);
            const targetName = canonicalExerciseNameFrontend(name);
            const groups = {};
            (replacementLogs || []).forEach(item => {
                if (parseInt(item.split) !== split || canonicalExerciseNameFrontend(item.originalExercise) !== targetName || !item.date
                    || (dayId != null && item.day !== dayId)) return;
                const key = item.submissionId || `${item.date}|${item.week || ""}|${item.day || ""}|${item.originalExercise}|${item.exercise}`;
                if (groups[key]) return;
                groups[key] = {
                    date: item.date,
                    week: item.week,
                    day: item.day,
                    exercise: item.exercise,
                    originalExercise: item.originalExercise,
                    replacement: true,
                    setCount: parseInt(item.setCount) || 0,
                    bestWeight: parseFloat(item.bestWeight) || 0,
                    bestReps: parseInt(item.bestReps) || 0,
                    estimatedOneRm: parseFloat(item.estimatedOneRm) || 0,
                    volume: parseFloat(item.volume) || 0,
                    summary: item.summary || "",
                    submissionId: item.submissionId || ""
                };
            });

            return Object.values(groups).map(group => {
                const sessions = exerciseSessions(group.exercise, group.day).filter(logs => {
                    const logSubmissionId = String(logs[0].submissionId || "").trim();
                    const groupSubmissionId = String(group.submissionId || "").trim();
                    if (groupSubmissionId || logSubmissionId) {
                        return groupSubmissionId && logSubmissionId && groupSubmissionId === logSubmissionId;
                    }
                    return logs[0].date === group.date && Number(logs[0].week) === Number(group.week);
                });
                group.routineVersion = sessions[0]?.routineVersion || "";
                if (sessions.length === 1) {
                    const point = buildHistoryPointFromGroup({ ...group, replacement: false, logs: sessions[0] });
                    if (point) Object.assign(group, { bestWeight: point.weight, estimatedOneRm: point.oneRm,
                        volume: point.volume, bestReps: Math.max(...sessions[0].map(log => Number(log.reps) || 0)),
                        summary: summarizeSessionLogs(sessions[0]) });
                } else if (sessions.length > 1) {
                    group.summary = `${group.summary} (교체 당시 요약)`;
                }
                return group;
            }).filter(group => routineVersion == null || group.routineVersion === routineVersion)
                .sort((a, b) => String(b.date).localeCompare(String(a.date)));
        }

        function getHistoryGroupsForExercise(name, dayId = null, routineVersion = null) {
            return [
                ...groupExerciseLogsBySession(name, dayId, routineVersion),
                ...groupReplacementLogsByOriginal(name, dayId, routineVersion)
            ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
        }

        function summarizeSessionLogs(logs) {
            if (!logs.length) return "-";
            const weights = logs.map(log => formatKg(log.weight));
            const sameWeight = weights.every(weight => weight === weights[0]);
            if (sameWeight) {
                return `${weights[0]}kg × ${logs.map(log => log.reps).join(" / ")}`;
            }
            return logs.map(log => `${formatKg(log.weight)}kg×${log.reps}`).join(" · ");
        }

        function summarizeHistoryGroup(group) {
            if (group.replacement) {
                const summary = group.summary || `${formatKg(group.bestWeight)}kg × ${group.bestReps}`;
                return `${group.exercise} ${summary}`;
            }
            return summarizeSessionLogs(group.logs || []);
        }

        function summarizeSessionMeta(group) {
            if (group.replacement) {
                return "대체 수행 · 원래 종목 기준 히스토리에 함께 표시";
            }
            const logs = group.logs || [];
            const successCount = logs.filter(log => String(log.status || "").toUpperCase() === "SUCCESS").length;
            const rpes = logs.map(log => parseFloat(log.rpe)).filter(value => value > 0);
            const avgRpe = rpes.length ? (rpes.reduce((sum, value) => sum + value, 0) / rpes.length).toFixed(1) : "-";
            return `성공 ${successCount}/${logs.length} · 평균 RPE ${avgRpe}`;
        }

        function isPerformedHistoryLog(log) {
            if (log.completed !== undefined) return log.completed === true;
            if (log.checked !== undefined) return log.checked === true;
            return Number(log.rpe) > 0;
        }

        function calculateExerciseRecords(name, dayId = null, routineVersion = null) {
            const logs = exerciseSessions(name, dayId, routineVersion).flat().filter(log => isPerformedHistoryLog(log)
                && (parseFloat(log.weight) || 0) > 0 && (parseInt(log.reps) || 0) > 0);
            if (!logs.length) {
                return { bestWeight: "-", bestReps: "-", estimatedOneRm: "-" };
            }

            const bestWeightLog = logs.reduce((best, log) => (parseFloat(log.weight) || 0) > (parseFloat(best.weight) || 0) ? log : best, logs[0]);
            const bestRepsLog = logs.reduce((best, log) => (parseInt(log.reps) || 0) > (parseInt(best.reps) || 0) ? log : best, logs[0]);
            const bestOneRm = logs.reduce((best, log) => {
                const estimated = (parseFloat(log.weight) || 0) * (1 + (parseInt(log.reps) || 0) / 30);
                return Math.max(best, estimated);
            }, 0);

            return {
                bestWeight: `${formatKg(bestWeightLog.weight)}kg`,
                bestReps: `${formatKg(bestRepsLog.weight)}×${bestRepsLog.reps}`,
                estimatedOneRm: `${formatKg(roundToHalf(bestOneRm))}kg`
            };
        }

        function formatHistoryDateLabel(dateValue) {
            const parts = String(dateValue || "").split("-");
            if (parts.length >= 3) {
                return `${parseInt(parts[1])}/${parseInt(parts[2])}`;
            }
            return String(dateValue || "-");
        }

        function buildHistoryPointFromGroup(group) {
            if (group.replacement) {
                return {
                    date: group.date,
                    label: formatHistoryDateLabel(group.date),
                    weight: parseFloat(group.bestWeight) || 0,
                    oneRm: parseFloat(group.estimatedOneRm) || 0,
                    volume: parseFloat(group.volume) || 0,
                    replacement: true
                };
            }

            const logs = (group.logs || []).filter(log => isPerformedHistoryLog(log)
                && (parseFloat(log.weight) || 0) > 0 && (parseInt(log.reps) || 0) > 0);
            if (!logs.length) return null;
            const bestWeight = Math.max(...logs.map(log => parseFloat(log.weight) || 0));
            const oneRm = logs.reduce((best, log) => {
                const estimated = (parseFloat(log.weight) || 0) * (1 + (parseInt(log.reps) || 0) / 30);
                return Math.max(best, estimated);
            }, 0);
            const volumeLogs = logs.filter(log => log.completed !== false && log.checked !== false
                && (log.completed === true || log.checked === true || Number(log.rpe) > 0));
            const volume = volumeLogs.reduce((sum, log) => sum + ((parseFloat(log.weight) || 0) * (parseInt(log.reps) || 0)), 0);
            return {
                date: group.date,
                label: formatHistoryDateLabel(group.date),
                weight: bestWeight,
                oneRm,
                volume,
                replacement: false
            };
        }

        function buildExerciseHistoryPoints(name, dayId = null, routineVersion = null) {
            return getHistoryGroupsForExercise(name, dayId, routineVersion)
                .map(buildHistoryPointFromGroup)
                .filter(point => point && (point.weight > 0 || point.oneRm > 0 || point.volume > 0))
                .slice(0, 5)
                .reverse();
        }

        function historyMetricConfig(metricKey) {
            const configs = {
                weight: { title: "최근 5회 최고 중량", suffix: "kg" },
                oneRm: { title: "최근 5회 예상 1RM", suffix: "kg" },
                volume: { title: "최근 5회 총 볼륨", suffix: "kg" }
            };
            return configs[metricKey] || configs.weight;
        }

        function formatHistoryMetricValue(value, suffix) {
            const rounded = suffix === "kg" ? formatKg(roundToHalf(value)) : Math.round(value).toLocaleString();
            return `${rounded}${suffix}`;
        }

        function renderHistoryChart() {
            const svg = document.getElementById("history-chart-svg");
            const axis = document.getElementById("history-chart-axis");
            const title = document.getElementById("history-chart-title");
            const delta = document.getElementById("history-chart-delta");
            if (!svg || !axis || !title || !delta) return;

            const metric = historyMetricConfig(historyChartMetric);
            title.innerText = metric.title;

            const points = activeHistoryPoints
                .map(point => ({ ...point, value: parseFloat(point[historyChartMetric]) || 0 }))
                .filter(point => point.value > 0);

            axis.innerHTML = "";
            axis.style.gridTemplateColumns = points.length ? `repeat(${points.length}, 1fr)` : "1fr";

            if (!points.length) {
                delta.innerText = "-";
                svg.innerHTML = `
                    <line x1="18" y1="118" x2="302" y2="118" stroke="rgba(255,255,255,0.11)" stroke-width="1" />
                    <text x="160" y="74" text-anchor="middle" fill="rgba(255,255,255,0.55)" font-size="12" font-weight="900">표시할 기록 없음</text>
                `;
                axis.innerHTML = "<span>-</span>";
                return;
            }

            const first = points[0].value;
            const last = points[points.length - 1].value;
            const diff = last - first;
            delta.innerText = points.length < 2
                ? "기록 1회"
                : `${diff >= 0 ? "+" : ""}${formatHistoryMetricValue(diff, metric.suffix)}`;

            if (points.length === 1) {
                const valueLabel = formatHistoryMetricValue(points[0].value, metric.suffix);
                svg.innerHTML = `
                    <line x1="18" y1="118" x2="302" y2="118" stroke="rgba(255,255,255,0.11)" stroke-width="1" />
                    <circle cx="160" cy="72" r="5" fill="#FFD700" stroke="#15151c" stroke-width="3" />
                    <text x="160" y="54" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="900">${valueLabel}</text>
                `;
            } else {
                const min = Math.min(...points.map(point => point.value));
                const max = Math.max(...points.map(point => point.value));
                const range = Math.max(1, max - min);
                const plotted = points.map((point, index) => {
                    const x = 18 + index * (284 / Math.max(1, points.length - 1));
                    const y = 116 - ((point.value - min) / range) * 82;
                    return { ...point, x, y };
                });
                const line = plotted.map(point => `${point.x},${point.y}`).join(" ");
                svg.innerHTML = `
                    <line x1="18" y1="118" x2="302" y2="118" stroke="rgba(255,255,255,0.11)" stroke-width="1" />
                    <line x1="18" y1="78" x2="302" y2="78" stroke="rgba(255,255,255,0.07)" stroke-width="1" />
                    <line x1="18" y1="38" x2="302" y2="38" stroke="rgba(255,255,255,0.07)" stroke-width="1" />
                    <polyline points="${line}" fill="none" stroke="#FFD700" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
                    ${plotted.map(point => `
                        <circle cx="${point.x}" cy="${point.y}" r="${point.replacement ? 4.5 : 5.2}" fill="${point.replacement ? "#1C1D24" : "#FFD700"}" stroke="#FFD700" stroke-width="${point.replacement ? 3 : 2}" />
                        <text x="${point.x}" y="${point.y - 12}" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="900">${formatHistoryMetricValue(point.value, metric.suffix)}</text>
                    `).join("")}
                `;
            }

            points.forEach(point => {
                const label = document.createElement("span");
                label.innerText = point.label;
                axis.appendChild(label);
            });
        }

        function setHistoryMetric(metricKey) {
            historyChartMetric = metricKey;
            document.querySelectorAll(".history-metric-tab").forEach(tab => {
                tab.classList.toggle("active", tab.dataset.metric === metricKey);
            });
            renderHistoryChart();
        }

        function openExerciseRestPicker(exIdx) {
            const dayObj = getActiveWorkoutDayObj();
            const ex = dayObj?.exercises?.[exIdx];
            if (!ex) return;

            restPickerExerciseIdx = exIdx;
            const currentSeconds = getExerciseRestSeconds(ex);
            document.getElementById("rest-picker-subtitle").innerText = `${ex.name} · 현재 ${formatRestSeconds(currentSeconds)}`;
            document.querySelectorAll(".rest-preset-btn").forEach(button => {
                button.classList.toggle("active", button.dataset.restSeconds === String(currentSeconds));
            });
            document.getElementById("rest-picker-overlay").classList.add("active");
        }

        function closeRestPicker() {
            document.getElementById("rest-picker-overlay").classList.remove("active");
            restPickerExerciseIdx = null;
        }

        function closeRestPickerOnBackdrop(event) {
            if (event.target.classList.contains("overlay")) closeRestPicker();
        }

        function chooseExerciseRestSeconds(seconds) {
            const dayObj = getActiveWorkoutDayObj();
            const ex = dayObj?.exercises?.[restPickerExerciseIdx];
            const safeSeconds = parseInt(seconds, 10);
            if (!ex || !Number.isFinite(safeSeconds) || safeSeconds <= 0) return;

            const restartActiveRest = activeRestExerciseIdx === restPickerExerciseIdx
                && (restTimerInterval != null || restTimerRemainingMs > 0);
            ex.restSeconds = safeSeconds;
            saveExerciseRestSecondsPreference(ex, safeSeconds);
            if (restartActiveRest) startRestTimerForExercise(restPickerExerciseIdx);
            updateExerciseMeta(restPickerExerciseIdx, ex);
            scheduleActiveWorkoutDraftSave(0);
            closeRestPicker();
        }

        function chooseCustomExerciseRestSeconds() {
            const raw = window.prompt("휴식 시간을 초 단위로 입력하세요. 예: 75", "90");
            if (raw == null) return;
            const seconds = parseInt(raw, 10);
            if (!Number.isFinite(seconds) || seconds <= 0) return;
            chooseExerciseRestSeconds(seconds);
        }

        function historyScopeValue(routineVersion, dayId) {
            return JSON.stringify([String(routineVersion || ""), String(dayId || "")]);
        }

        function parseHistoryScope(value) {
            try {
                const [routineVersion, dayId] = JSON.parse(value);
                return { routineVersion: String(routineVersion || ""), dayId: String(dayId || "") };
            } catch (error) {
                return { routineVersion: "", dayId: String(value || "") };
            }
        }

        function chooseHistoryScopeValue(currentScope, groups) {
            const current = parseHistoryScope(currentScope);
            const hasCurrentHistory = (groups || []).some(group =>
                String(group.routineVersion || "") === current.routineVersion
                && String(group.day || "") === current.dayId);
            if (hasCurrentHistory || !(groups || []).length) return currentScope;
            const latest = groups[0];
            return historyScopeValue(latest.routineVersion, latest.day);
        }

        function historyScopeLabel(routineVersion, dayId, dayName = "") {
            const parts = [];
            if (routineVersion) parts.push(routineVersion);
            parts.push(dayName || dayId || "기록");
            return parts.join(" · ");
        }

        function openExerciseHistory(exIdx) {
            const dayObj = getActiveWorkoutDayObj();
            const ex = dayObj?.exercises?.[exIdx];
            if (!ex) return;

            activeHistoryExerciseName = ex.name;
            historySourceExercise = ex;
            historyChartMetric = "weight";
            const dayId = activeWorkoutMode === "free" ? "Free Workout" : currentDayId;
            const split = activeWorkoutMode === "free" ? 0 : parseInt(oneRms.activeSplit, 10);
            const currentVersion = split === 2 ? String(getRoutineProgress(2).version || "ver.1") : "";
            const currentScope = historyScopeValue(currentVersion, dayId);
            const scopes = new Map([[currentScope, historyScopeLabel(currentVersion, dayId, dayObj.name || dayId)]]);
            if (activeWorkoutMode !== "free") {
                (routineData[String(oneRms.activeSplit)] || []).forEach(day => {
                    if (day.exercises.some(item => item.name === ex.name)) {
                        const scope = historyScopeValue(currentVersion, day.id);
                        scopes.set(scope, historyScopeLabel(currentVersion, day.id, day.name || day.id));
                    }
                });
            }
            const groups = getHistoryGroupsForExercise(ex.name);
            groups.forEach(group => {
                const scope = historyScopeValue(group.routineVersion, group.day);
                if (!scopes.has(scope)) {
                    scopes.set(scope, historyScopeLabel(group.routineVersion, group.day));
                }
            });
            const select = document.getElementById("history-day-select");
            select.replaceChildren(...Array.from(scopes, ([id, name]) => new Option(name, id)));
            select.value = chooseHistoryScopeValue(currentScope, groups);
            renderExerciseHistory();
            scheduleActiveWorkoutHeaderSpaceUpdate();
            document.getElementById("exercise-history-overlay").classList.add("active");
        }

        function renderExerciseHistory() {
            const scope = parseHistoryScope(document.getElementById("history-day-select").value);
            const dayId = scope.dayId;
            const split = activeWorkoutMode === "free" ? 0 : parseInt(oneRms.activeSplit, 10);
            const currentVersion = split === 2 ? String(getRoutineProgress(2).version || "ver.1") : "";
            const isCurrentVersion = split !== 2 || scope.routineVersion === currentVersion;
            const ex = !isCurrentVersion ? null
                : activeWorkoutMode === "free" || dayId === currentDayId ? historySourceExercise
                : (routineData[String(oneRms.activeSplit)] || []).find(day => day.id === dayId)?.exercises.find(item => item.name === activeHistoryExerciseName);
            const name = activeHistoryExerciseName;
            document.getElementById("history-exercise-title").innerText = name;
            document.getElementById("history-exercise-subtitle").innerText = ex
                ? `목표 ${formatKg(getTargetWeightForExercise(ex))}kg × ${ex.targetReps}회`
                : `${historyScopeLabel(scope.routineVersion, dayId)} 과거 기록`;
            document.getElementById("history-target-reason").innerText = ex
                ? describeProgression(ex, dayId)
                : scope.routineVersion && scope.routineVersion !== currentVersion
                    ? `${scope.routineVersion} 기록입니다. 현재 ${currentVersion} 점진적 과부하 목표에는 반영되지 않습니다.`
                    : "현재 루틴에 없는 종목입니다.";
            activeHistoryPoints = buildExerciseHistoryPoints(name, dayId, scope.routineVersion || null);
            setHistoryMetric(historyChartMetric);

            const list = document.getElementById("history-session-list");
            list.innerHTML = "";
            const groups = getHistoryGroupsForExercise(name, dayId, scope.routineVersion || null).slice(0, 5);
            if (!groups.length) {
                const empty = document.createElement("div");
                empty.className = "history-item";
                empty.innerHTML = `<time>-</time><div><strong>최근 기록 없음</strong><span>이번 운동을 저장하면 여기에 표시됩니다.</span></div>`;
                list.appendChild(empty);
            } else {
                groups.forEach(group => {
                    const item = document.createElement("div");
                    item.className = "history-item";
                    item.innerHTML = `
                        <time>${group.date}</time>
                        <div>
                            <strong>${summarizeHistoryGroup(group)}</strong>
                            <span class="${group.replacement ? "replacement-note" : ""}">${historyScopeLabel(group.routineVersion, group.day)} · ${summarizeSessionMeta(group)}</span>
                        </div>
                    `;
                    list.appendChild(item);
                });
            }

            const records = calculateExerciseRecords(name, dayId, scope.routineVersion || null);
            document.getElementById("history-best-weight").innerText = records.bestWeight;
            document.getElementById("history-best-reps").innerText = records.bestReps;
            document.getElementById("history-estimated-1rm").innerText = records.estimatedOneRm;
        }

        function closeExerciseHistory() {
            document.getElementById("exercise-history-overlay").classList.remove("active");
        }

        function openExerciseReplacement(exIdx) {
            const dayObj = getActiveWorkoutDayObj();
            const ex = dayObj?.exercises?.[exIdx];
            if (!ex) return;

            replacementExerciseIdx = exIdx;
            const muscle = getExerciseMuscleGroup(ex.name);
            document.getElementById("replace-exercise-title").innerText = `${ex.name} 교체`;
            document.getElementById("replace-exercise-subtitle").innerText = `${muscle} 운동 중 오늘만 교체`;

            const list = document.getElementById("replacement-exercise-list");
            list.innerHTML = "";
            const candidates = getAllKnownExerciseNames()
                .filter(name => name !== ex.name && !exerciseAlreadyInSession(name, exIdx) && getExerciseMuscleGroup(name) === muscle)
                .sort((a, b) => a.localeCompare(b, "ko"));

            if (!candidates.length) {
                const empty = document.createElement("div");
                empty.className = "replacement-item";
                empty.innerHTML = `<div><strong>대체 가능 종목 없음</strong><span>운동 사전에 같은 부위 운동이 없습니다.</span></div>`;
                list.appendChild(empty);
            } else {
                candidates.forEach(name => {
                    const replacement = buildReplacementExercise(name, ex, ex.originalExercise || ex.name);
                    const recent = replacement.previousLog
                        ? `최근 ${formatKg(replacement.previousLog.weight)}kg × ${replacement.previousLog.reps}`
                        : "최근 기록 없음";
                    const item = document.createElement("div");
                    item.className = "replacement-item";
                    item.innerHTML = `
                        <div>
                            <strong>${name}</strong>
                            <span>${replacement.sets}세트 × ${replacement.repsRange}회 · 목표 ${formatKg(getTargetWeightForExercise(replacement))}kg × ${replacement.targetReps} · ${recent}</span>
                        </div>
                    `;
                    const button = document.createElement("button");
                    button.type = "button";
                    button.innerText = "선택";
                    button.addEventListener("click", () => replaceExerciseWithName(name));
                    item.appendChild(button);
                    list.appendChild(item);
                });
            }

            scheduleActiveWorkoutHeaderSpaceUpdate();
            document.getElementById("exercise-replace-overlay").classList.add("active");
        }

        function openFreeExercisePicker() {
            if (activeWorkoutMode !== "free" || !activeWorkoutDay) return;

            replacementExerciseIdx = null;
            document.getElementById("replace-exercise-title").innerText = "자유운동 추가";
            document.getElementById("replace-exercise-subtitle").innerText = "부위별로 오늘 할 종목 선택";
            renderFreeExercisePickerList(freeWorkoutMuscleTab);
            document.getElementById("exercise-replace-overlay").classList.add("active");
        }

        function getFreeExerciseGroups() {
            const groups = {};
            freeWorkoutMuscleGroups.forEach(muscle => {
                groups[muscle] = [];
            });

            Object.entries(exerciseDefinitions.muscle_groups || {}).forEach(([name, muscle]) => {
                if (groups[muscle] && name) groups[muscle].push(name);
            });

            getAllKnownExerciseNames().forEach(name => {
                const muscle = getExerciseMuscleGroup(name);
                if (groups[muscle] && !groups[muscle].includes(name)) groups[muscle].push(name);
            });
            freeWorkoutMuscleGroups.forEach(muscle => {
                groups[muscle].sort((a, b) => a.localeCompare(b, "ko"));
            });
            return groups;
        }

        function renderFreeExercisePickerList(selectedMuscle = "가슴") {
            const list = document.getElementById("replacement-exercise-list");
            list.innerHTML = "";
            const groups = getFreeExerciseGroups();
            let muscle = freeWorkoutMuscleGroups.includes(selectedMuscle) ? selectedMuscle : "가슴";
            if (!groups[muscle]?.length) {
                muscle = freeWorkoutMuscleGroups.find(group => groups[group]?.length) || muscle;
            }
            freeWorkoutMuscleTab = muscle;

            const tabs = document.createElement("div");
            tabs.className = "free-exercise-tabs";
            freeWorkoutMuscleGroups.forEach(group => {
                const tab = document.createElement("button");
                tab.type = "button";
                tab.className = `free-exercise-tab${group === muscle ? " active" : ""}`;
                tab.innerText = group;
                tab.addEventListener("click", () => renderFreeExercisePickerList(group));
                tabs.appendChild(tab);
            });
            list.appendChild(tabs);

            const candidates = (groups[muscle] || []).filter(name => !exerciseAlreadyInSession(name));
            if (!candidates.length) {
                const empty = document.createElement("div");
                empty.className = "replacement-item";
                empty.innerHTML = `<div><strong>추가 가능 종목 없음</strong><span>${muscle}로 분류된 운동이 없습니다.</span></div>`;
                list.appendChild(empty);
                return;
            }

            candidates.forEach(name => {
                let exercise;
                try {
                    exercise = normalizeFreeWorkoutExercise(name);
                } catch (err) {
                    console.warn("자유운동 후보 생성 실패", name, err);
                    exercise = {
                        sets: 3,
                        repsRange: "8-12",
                        previousLog: null
                    };
                }
                const recent = exercise.previousLog
                    ? `최근 ${formatKg(exercise.previousLog.weight)}kg × ${exercise.previousLog.reps}`
                    : "최근 기록 없음";
                const item = document.createElement("div");
                item.className = "replacement-item";
                item.innerHTML = `
                    <div>
                        <strong>${name}</strong>
                        <span>${getExerciseMuscleGroup(name)} · ${exercise.sets}세트 × ${exercise.repsRange}회 · ${recent}</span>
                    </div>
                `;
                const button = document.createElement("button");
                button.type = "button";
                button.innerText = "추가";
                button.addEventListener("click", () => addFreeExerciseByName(name));
                item.appendChild(button);
                list.appendChild(item);
            });
        }

        function addFreeExerciseByName(name) {
            if (activeWorkoutMode !== "free" || !activeWorkoutDay) return;
            if (exerciseAlreadyInSession(name)) {
                alert("이미 포함된 운동입니다. 기존 종목에서 세트를 추가해주세요.");
                return;
            }
            const container = document.getElementById("workout-container");
            if (!container) return;
            const exercise = normalizeFreeWorkoutExercise(name);
            const exIdx = activeWorkoutDay.exercises.length;
            activeWorkoutDay.exercises.push(exercise);
            container.insertBefore(
                createExerciseCard(exercise, exIdx),
                container.querySelector(".free-workout-add-card")
            );
            closeExerciseReplacement();
            calculateVolume();
        }

        function replaceExerciseWithName(name) {
            const dayObj = getActiveWorkoutDayObj();
            const exIdx = replacementExerciseIdx;
            const currentEx = dayObj?.exercises?.[exIdx];
            if (!dayObj || !currentEx || exIdx == null) return;

            if (exerciseAlreadyInSession(name, exIdx)) {
                alert("이미 포함된 운동입니다. 다른 종목을 선택해주세요.");
                return;
            }
            const originalExercise = currentEx.originalExercise || currentEx.name;
            const replacement = buildReplacementExercise(name, currentEx, originalExercise);
            replacement.originalExercise = originalExercise;
            replacement.replacedExercise = currentEx.name;
            replacement.replacementApplied = replacement.originalExercise !== replacement.name;
            dayObj.exercises[exIdx] = replacement;

            const currentCard = document.getElementById(`exercise-card-${exIdx}`);
            if (currentCard) {
                currentCard.replaceWith(createExerciseCard(replacement, exIdx));
            } else {
                renderExercises(dayObj);
            }
            closeExerciseReplacement();
            calculateVolume();
        }

        function closeExerciseReplacement() {
            document.getElementById("exercise-replace-overlay").classList.remove("active");
            replacementExerciseIdx = null;
        }

        function closeBottomSheetOnBackdrop(event) {
            if (!event.target.classList.contains("overlay")) return;
            closeExerciseHistory();
            closeExerciseReplacement();
        }

        function showFinishChoiceView() {
            const choiceView = document.getElementById("finish-choice-view");
            const emptyView = document.getElementById("finish-empty-view");
            const discardView = document.getElementById("finish-discard-view");
            if (choiceView) choiceView.hidden = false;
            if (emptyView) emptyView.hidden = true;
            if (discardView) discardView.hidden = true;
        }

        function showEmptyWorkoutFinishView() {
            const choiceView = document.getElementById("finish-choice-view");
            const emptyView = document.getElementById("finish-empty-view");
            const discardView = document.getElementById("finish-discard-view");
            if (choiceView) choiceView.hidden = true;
            if (emptyView) emptyView.hidden = false;
            if (discardView) discardView.hidden = true;
        }

        function showFinishDiscardConfirm() {
            const choiceView = document.getElementById("finish-choice-view");
            const emptyView = document.getElementById("finish-empty-view");
            const discardView = document.getElementById("finish-discard-view");
            if (choiceView) choiceView.hidden = true;
            if (emptyView) emptyView.hidden = true;
            if (discardView) discardView.hidden = false;
        }

        function completedWorkoutSetCount() {
            return document.querySelectorAll("#workout-container .set-row.checked").length;
        }

        function openFinishWorkoutModal(forceEmpty = false) {
            if (workoutInteractionShouldBeLocked()) return;
            const emptyWorkout = forceEmpty || (activeWorkoutMode !== "cardio" && completedWorkoutSetCount() === 0);
            if (emptyWorkout) showEmptyWorkoutFinishView();
            else showFinishChoiceView();
            document.getElementById("finish-choice-overlay").classList.add("active");
        }

        function closeFinishWorkoutModal() {
            document.getElementById("finish-choice-overlay").classList.remove("active");
        }

        function closeFinishWorkoutModalOnBackdrop(event) {
            if (event.target.classList.contains("overlay")) closeFinishWorkoutModal();
        }

        function discardActiveWorkout() {
            stopStopwatch();
            stopRestTimer();
            stopWorkoutKeepAlive();
            activeWorkoutDay = null;
            setActiveWorkoutMode("routine");
            activeWorkoutDraftDisabled = false;
            clearActiveWorkoutDraft();
            setActiveWorkoutHeaderVisible(false);
            document.getElementById("bottom-nav").style.display = "flex";
            switchTab("home-view");
        }

        function discardWorkoutFromFinishModal() {
            closeFinishWorkoutModal();
            discardActiveWorkout();
        }

        function saveWorkoutFromFinishModal() {
            closeFinishWorkoutModal();
            finishWorkout();
        }

        function abortWorkout() {
            openFinishWorkoutModal();
            showFinishDiscardConfirm();
        }

        function summarizeReplacementRows(rows) {
            const usableRows = rows.filter(row => row.weight > 0 && row.reps > 0);
            if (!usableRows.length) return "-";
            const weights = usableRows.map(row => formatKg(row.weight));
            const sameWeight = weights.every(weight => weight === weights[0]);
            if (sameWeight) {
                return `${weights[0]}kg × ${usableRows.map(row => row.reps).join(" / ")}`;
            }
            return usableRows.map(row => `${formatKg(row.weight)}kg×${row.reps}`).join(" · ");
        }

        function buildReplacementHistoryPayload(ex, rows, currentWeek, dayId, submissionId, workoutSplit) {
            const usableRows = rows.filter(row => row.weight > 0 && row.reps > 0);
            const bestWeight = usableRows.reduce((best, row) => Math.max(best, row.weight), 0);
            const bestReps = usableRows.reduce((best, row) => Math.max(best, row.reps), 0);
            const estimatedOneRm = usableRows.reduce((best, row) => Math.max(best, row.weight * (1 + row.reps / 30)), 0);
            const volumeRows = usableRows.filter(row => row.checked);
            const volumeSource = volumeRows.length ? volumeRows : usableRows;
            const volume = volumeSource.reduce((sum, row) => sum + (row.weight * row.reps), 0);
            return {
                originalExercise: ex.originalExercise,
                exercise: ex.name,
                setCount: usableRows.length || ex.sets,
                bestWeight,
                bestReps,
                estimatedOneRm,
                volume,
                summary: summarizeReplacementRows(usableRows),
                split: workoutSplit,
                week: currentWeek,
                day: dayId,
                submissionId
            };
        }

        // Submit completed workout logs
        function handleRejectedWorkoutFinish(err, submissionId) {
            if (err?.retryable !== false) return false;
            // Keep the editable draft; only remove the rejected immutable request.
            saveActiveWorkoutDraftSync();
            removePendingWorkoutSubmission(submissionId);
            activeFinishPendingSubmissionId = null;
            setFinishButtonSaving(false);
            showWorkoutSaveState("저장되지 않음 · 입력을 확인해주세요");
            alert(`저장하지 못했습니다. 입력을 확인한 뒤 다시 저장해주세요.\n${finishErrorMessage(err)}`);
            return true;
        }

        async function finishWorkout() {
            if (activeWorkoutMode === "cardio") {
                return finishCardioWorkout();
            }
            if (isFinishingWorkout) return;
            if (hasPendingActiveWorkoutSubmission()) {
                showWorkoutSaveState("기기에 보관됨 · 서버에 다시 저장 중");
                schedulePendingWorkoutRetry(500);
                return;
            }
            const isFreeWorkout = activeWorkoutMode === "free";
            const workoutSplit = isFreeWorkout
                ? 0 : (parseInt(activeWorkoutSplit, 10) || oneRms.activeSplit);
            const currentSplitStr = String(workoutSplit);
            const activeRoutine = routineData[currentSplitStr];
            if (!activeRoutine && !isFreeWorkout) return;

            const dayObj = activeWorkoutDay || activeRoutine?.find(d => d.id === currentDayId);
            if (!dayObj) return;
            const exerciseNames = (dayObj.exercises || []).map(ex => ex.name);
            if (new Set(exerciseNames).size !== exerciseNames.length) {
                alert("같은 운동이 두 번 포함되어 있습니다. 중복 종목을 교체하거나 삭제해주세요.");
                return;
            }
            if (isFreeWorkout && !(dayObj.exercises || []).length) {
                alert("자유운동에 운동을 먼저 추가해주세요.");
                return;
            }

            const logs = [];
            const replacements = [];
            const currentWeek = isFreeWorkout
                ? 0 : (parseInt(activeWorkoutWeek, 10) || getProgramPosition(workoutSplit).week);
            const workoutDay = isFreeWorkout ? "Free Workout" : dayObj.id;
            const submissionId = activeWorkoutSubmissionId || generateSubmissionId();
            activeWorkoutSubmissionId = submissionId;
            if (document.activeElement && typeof document.activeElement.blur === "function") {
                document.activeElement.blur();
            }
            syncProgressionChoicesFromDom();

            dayObj.exercises.forEach((ex, exIdx) => {
                const exerciseRows = [];

                for (let s = 1; s <= ex.sets; s++) {
                    const row = document.getElementById(`row-${exIdx}-${s}`);
                    if (!row) continue;
                    const checked = row.classList.contains("checked");
                    const completed = checked;
                    
                    const weightVal = parseFloat(row.querySelector(".weight-input").value) || 0;
                    const repsVal = parseInt(row.querySelector(".reps-input").value) || 0;
                    const targetWeight = parseFloat(row.dataset.targetWeight) || 0;
                    const minimumReps = isFreeWorkout ? 0 : parseRepsRangeFrontend(ex.repsRange)[0];
                    const targetReps = Math.max(minimumReps, parseInt(row.dataset.targetReps) || 0);
                    const targetRpe = parseFloat(row.dataset.targetRpe) || parseFloat(ex.rpeTarget) || 8.0;
                    
                    const rpeInput = row.querySelector(".rpe-input-field");
                    const parsedRpe = parseFloat(rpeInput?.value);
                    const rpeVal = Number.isFinite(parsedRpe) ? parsedRpe : 0.0;
                    const setSuccess = setSucceededFrontend({
                        exercise: ex.name,
                        completed,
                        weight: weightVal,
                        targetWeight,
                        reps: repsVal,
                        targetReps,
                        rpe: rpeVal,
                        targetRpe
                    });

                    logs.push({
                        exercise: ex.name,
                        setNo: s,
                        targetWeight: targetWeight,
                        weight: weightVal,
                        targetReps: targetReps,
                        targetRpe: targetRpe,
                        reps: repsVal,
                        rpe: completed ? rpeVal : 0.0,
                        checked: completed,
                        completed: completed,
                        status: setSuccess ? "SUCCESS" : "FAIL",
                        split: workoutSplit,
                        week: currentWeek,
                        day: workoutDay
                    });
                    exerciseRows.push({
                        checked: completed,
                        weight: weightVal,
                        reps: repsVal,
                        rpe: completed ? rpeVal : 0.0
                    });
                }

                if (!isFreeWorkout && ex.replacementApplied && ex.originalExercise && ex.originalExercise !== ex.name) {
                    replacements.push(buildReplacementHistoryPayload(
                        ex, exerciseRows, currentWeek, dayObj.id, submissionId, workoutSplit
                    ));
                }
            });

            if (!logs.some(log => log.completed)) {
                openFinishWorkoutModal(true);
                return;
            }
            const invalidRpe = logs.find(log => log.completed && (log.rpe <= 0 || log.rpe > 10));
            if (invalidRpe) {
                alert(`${invalidRpe.exercise} ${invalidRpe.setNo}세트: 완료한 세트의 RPE를 0 초과, 10 이하로 입력해주세요.`);
                return;
            }
            if (!isFreeWorkout) {
                const invalidBasis = Object.entries(collectProgressionChoices(dayObj)).find(([name, choice]) =>
                    choice.mode === "on" && !(choice.weight > 0)
                    && !isAssistedMachineExercise(name) && !isBodyweightExercise(name));
                if (invalidBasis) {
                    alert(`${invalidBasis[0]}: 새 기준 무게는 0보다 커야 합니다.`);
                    return;
                }
            }
            const payload = {
                submissionId,
                date: getLocalDateString(new Date(activeWorkoutDraftCreatedAt || Date.now())),
                startedAt: new Date(activeWorkoutDraftCreatedAt || Date.now()).toISOString(),
                split: workoutSplit,
                week: currentWeek,
                day: workoutDay,
                logs,
                replacements
            };
            if (!isFreeWorkout) {
                payload.progressionChoices = collectProgressionChoices(dayObj);
                if (parseInt(workoutSplit, 10) === 2) {
                    payload.routineVersion = String(activeWorkoutRoutineVersion || "");
                    payload.cycleId = String(activeWorkoutCycleId || "");
                }
            }

            const locallyQueued = queuePendingWorkoutSubmission(payload);
            showWorkoutSaveState(locallyQueued ? "기기에 보관됨 · 서버 저장 중" : "기기 보관 실패 · 서버 저장 중 · 화면을 유지해주세요");
            saveActiveWorkoutDraftSync();
            isFinishingWorkout = true;
            setFinishButtonSaving(true);
            try {
                const data = await submitWorkoutPayloadWithRetry(payload, FINISH_ACTIVE_RETRY_ATTEMPTS);
                handleWorkoutFinishSaved(data, submissionId);
            } catch (err) {
                if (handleRejectedWorkoutFinish(err, submissionId)) return;
                console.warn("운동 기록 저장 대기열 전환", err);
                showWorkoutSaveState(locallyQueued ? "기기에 보관됨 · 연결되면 다시 저장합니다" : "저장 확인 실패 · 화면을 유지하고 다시 저장해주세요");
                activeFinishPendingSubmissionId = locallyQueued ? submissionId : null;
                saveActiveWorkoutDraftSync();
                schedulePendingWorkoutRetry(PENDING_WORKOUT_RETRY_DELAY_MS);
            } finally {
                isFinishingWorkout = false;
                const stillPending = loadPendingWorkoutSubmissions().some(item => item.submissionId === submissionId);
                setFinishButtonSaving(stillPending);
            }
        }

        async function finishCardioWorkout() {
            if (isFinishingWorkout) return;
            if (activeCardioFinishPendingSubmissionId && activeWorkoutSubmissionId === activeCardioFinishPendingSubmissionId) {
                schedulePendingCardioRetry(500);
                return;
            }
            const submissionId = activeWorkoutSubmissionId || generateSubmissionId();
            activeWorkoutSubmissionId = submissionId;
            const durationSeconds = Math.max(0, Math.floor(getCurrentStopwatchElapsedMs() / 1000));
            if (durationSeconds <= 0) {
                alert("유산소 시간이 1초 이상이어야 저장할 수 있습니다.");
                return;
            }

            const payload = {
                submissionId,
                date: getLocalDateString(new Date(activeWorkoutDraftCreatedAt || Date.now())),
                activity: "유산소",
                durationSeconds,
                memo: ""
            };

            const locallyQueued = queuePendingCardioSubmission(payload);
            showWorkoutSaveState(locallyQueued ? "기기에 보관됨 · 서버 저장 중" : "기기 보관 실패 · 서버 저장 중 · 화면을 유지해주세요");
            isFinishingWorkout = true;
            setFinishButtonSaving(true);
            try {
                const data = await submitCardioPayloadWithRetry(payload, FINISH_ACTIVE_RETRY_ATTEMPTS);
                handleCardioFinishSaved(data, payload);
            } catch (err) {
                console.warn("유산소 기록 저장 대기열 전환", err);
                showWorkoutSaveState(locallyQueued ? "기기에 보관됨 · 연결되면 다시 저장합니다" : "저장 확인 실패 · 화면을 유지하고 다시 저장해주세요");
                activeCardioFinishPendingSubmissionId = locallyQueued ? submissionId : null;
                schedulePendingCardioRetry(PENDING_WORKOUT_RETRY_DELAY_MS);
                alert(locallyQueued ? "유산소 기록 저장이 지연 중입니다. 네트워크가 안정되면 자동으로 다시 저장합니다." : "기기에 보관하지 못했습니다. 화면을 유지하고 다시 저장해주세요.");
            } finally {
                isFinishingWorkout = false;
                const stillPending = loadPendingCardioSubmissions().some(item => item.submissionId === submissionId);
                setFinishButtonSaving(stillPending);
            }
        }

        function showFeedbackModal(data) {
            stopStopwatch();
            stopRestTimer();
            stopWorkoutKeepAlive();
            setActiveWorkoutHeaderVisible(false);
            document.getElementById("bottom-nav").style.display = "flex";

            // Status Badge
            const badge = document.getElementById("feedback-badge");
            badge.innerText = data.status === "SUCCESS" ? "훈련 성공" : "훈련 완료";
            badge.className = data.status === "SUCCESS" ? "feedback-status success" : "feedback-status fail";

            // Feedback Message
            document.getElementById("feedback-text").innerText = data.feedback;

            // Overload Progress Report List
            const listEl = document.getElementById("overload-report-list");
            listEl.innerHTML = "";
            if (data.progressReport && data.progressReport.length > 0) {
                data.progressReport.forEach(item => {
                    const li = document.createElement("li");
                    li.innerText = item;
                    listEl.appendChild(li);
                });
            } else {
                listEl.innerHTML = '<li style="list-style: none; margin-left: -20px; color: var(--text-muted);">진행 중인 종목 피드백이 없습니다.</li>';
            }

            // Session Stats
            document.getElementById("session-volume").innerText = `${Math.round(data.totalVolume).toLocaleString()} kg`;
            document.getElementById("session-sets-rate").innerText = `${data.completedSets} / ${data.totalSets} 세트`;

            // Weekly Muscle Sets Cumulative
            const containerEl = document.getElementById("weekly-muscle-sets-container");
            containerEl.innerHTML = "";
            if (data.weeklyMuscleSets) {
                for (const muscle in data.weeklyMuscleSets) {
                    const count = data.weeklyMuscleSets[muscle] || 0;
                    const itemDiv = document.createElement("div");
                    itemDiv.style.background = "rgba(255,255,255,0.03)";
                    itemDiv.style.padding = "6px 2px";
                    itemDiv.style.borderRadius = "8px";
                    itemDiv.innerHTML = `
                        <div style="font-size: 10px; color: var(--text-muted); font-weight: 800;">${muscle}</div>
                        <div style="font-weight: 800; color: #FFFFFF; font-size: 13px; margin-top: 2px;">${count}세트</div>
                    `;
                    containerEl.appendChild(itemDiv);
                }
            }

            // Open Modal
            document.getElementById("feedback-overlay").classList.add("active");
        }

        function closeFeedbackModal() {
            document.getElementById("feedback-overlay").classList.remove("active");
            switchTab("home-view");

            refreshHomeData();
        }

        async function refreshHomeData() {
            await fetchBootstrap();
        }
