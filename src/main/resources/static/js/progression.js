        function getActiveWorkoutDayObj() {
            if (activeWorkoutMode === "free" && activeWorkoutDay) {
                return activeWorkoutDay;
            }
            const currentSplitStr = String(oneRms.activeSplit);
            const activeRoutine = routineData[currentSplitStr];
            if (!activeRoutine) return null;
            return activeWorkoutDay || activeRoutine.find(d => d.id === currentDayId) || null;
        }

        function parseRepsRangeFrontend(repsRange) {
            const parts = String(repsRange || "").split(/[~-]/).map(part => parseInt(part.trim(), 10)).filter(value => !Number.isNaN(value));
            if (parts.length >= 2) return [parts[0], parts[1]];
            if (parts.length === 1) return [parts[0], parts[0]];
            return [8, 12];
        }

        function clampTargetRepsFrontend(value, minReps, maxReps) {
            const safeMax = maxReps < minReps ? minReps : maxReps;
            const target = parseInt(value, 10);
            if (!Number.isFinite(target)) return minReps;
            return Math.min(Math.max(target, minReps), safeMax);
        }

        function canonicalExerciseNameFrontend(name) {
            const clean = String(name || "").trim();
            if (!clean) return clean;
            const aliases = exerciseDefinitions?.aliases || {};
            return String(aliases[clean] ?? clean).trim();
        }

        function isDumbbellIsolationExerciseFrontend(name) {
            if (!isDumbbellExerciseName(name)) return false;
            const clean = String(name || "").trim();
            const small = exerciseDefinitions?.small_muscles || [];
            return small.includes(clean) || small.includes(canonicalExerciseNameFrontend(clean));
        }

        // Mirrors app/progression.py rep_ceiling_extension / extended_rep_ceiling.
        function progressionRepCeilingFrontend(name, weight, minReps, maxReps) {
            const lo = parseInt(minReps, 10);
            const hi = Math.max(parseInt(maxReps, 10) || 0, Number.isFinite(lo) ? lo : 0);
            const current = parseFloat(weight) || 0;
            if (current <= 0) return isAssistedMachineExercise(name) ? hi + 3 : hi;
            if (!isDumbbellIsolationExerciseFrontend(name)) return hi;
            const next = getProgressedWeightFrontend(name, current);
            if (!(next > current)) return hi;
            const ratio = (next - current) / current;
            if (ratio > 0.25 + 1e-9) return hi + 6;
            if (ratio >= 0.15 - 1e-9) return hi + 3;
            return hi;
        }

        function logSucceededFrontend(log, rpeTarget) {
            const targetRpe = parseFloat(rpeTarget ?? log.targetRpe) || 8.0;
            const rpe = parseFloat(log.rpe) || 0;
            const rpeOk = rpe > 0 && rpe <= targetRpe;
            return String(log.status || "").toUpperCase() === "SUCCESS"
                && exerciseWeightMeetsTargetFrontend(log.exercise, log.weight, log.targetWeight)
                && (parseInt(log.reps) || 0) > 0
                && (parseInt(log.reps) || 0) >= (parseInt(log.targetReps) || 0)
                && rpeOk;
        }

        const ASSISTED_MACHINE_EXERCISES = new Set(["머신 딥스", "머신 풀업"]);

        function isAssistedMachineExercise(name) {
            const profile = getExerciseEquipmentProfile(name);
            if (profile.loadType) return profile.equipmentType === "machine" && profile.loadType === "assistance";
            return ASSISTED_MACHINE_EXERCISES.has(String(name || "").trim());
        }

        function isBodyweightExercise(name) {
            const profile = getExerciseEquipmentProfile(name);
            if (profile.loadType) return profile.equipmentType === "bodyweight" && profile.loadType === "added_weight";
            return ["체중 풀업", "체중 딥스", "친업"].includes(String(name || "").trim());
        }

        function exerciseWeightMeetsTargetFrontend(name, weight, targetWeight) {
            const actual = parseFloat(weight);
            const target = parseFloat(targetWeight) || 0;
            if (isAssistedMachineExercise(name)) {
                return Number.isFinite(actual) && actual >= 0 && actual <= target + 0.001;
            }
            return Number.isFinite(actual)
                && (isBodyweightExercise(name) ? actual >= 0 : actual > 0)
                && actual + 0.001 >= target;
        }

        function getProgressedWeightFrontend(name, previousWeight) {
            const weight = parseFloat(previousWeight) || 0;
            let increment = getExerciseIncrementFrontend(name);
            const gym = getActiveGym();
            const profile = getExerciseEquipmentProfile(name);
            if (isDumbbellExerciseName(name)) {
                const step = parseFloat(gym.dumbbellInterval) || 2.0;
                return Number((Math.ceil((weight + 1e-9) / step) * step).toFixed(10));
            } else if (isBarbellExerciseName(name)) {
                const plates = (gym.availablePlates || standardPlates).map(Number).filter(value => value > 0);
                if (plates.length) {
                    const step = Math.min(...plates) * 2;
                    const bar = parseFloat(gym.barbellWeight) || 20.0;
                    const desired = weight + increment;
                    if (desired <= bar) return bar;
                    const units = Math.ceil(((desired - bar) - 1e-9) / step);
                    return Number((bar + units * step).toFixed(10));
                }
            } else if (profile.loadType === "ez_bar" || ["EZ바 컬", "EZ바 스컬크러셔"].includes(name)) {
                const plates = (gym.availablePlates || standardPlates).map(Number).filter(value => value > 0);
                if (plates.length) {
                    const step = Math.min(...plates) * 2;
                    increment = Math.ceil((increment - 1e-9) / step) * step;
                }
            }
            if (isAssistedMachineExercise(name)) {
                return Math.max(0, weight - increment);
            }
            return weight + increment;
        }

        function setSucceededFrontend({ exercise, completed, weight, targetWeight, reps, targetReps, rpe, targetRpe }) {
            return !!completed
                && exerciseWeightMeetsTargetFrontend(exercise, weight, targetWeight)
                && (parseInt(reps) || 0) > 0
                && (parseInt(reps) || 0) >= (parseInt(targetReps) || 0)
                && (parseFloat(rpe) || 0) > 0
                && (parseFloat(rpe) || 0) <= (parseFloat(targetRpe) || 8.0);
        }

        function getExerciseIncrementFrontend(name) {
            const canonical = canonicalExerciseNameFrontend(name);
            if ((exerciseDefinitions.large_muscles || []).includes(name)
                || (exerciseDefinitions.large_muscles || []).includes(canonical)) return 5.0;
            if ((exerciseDefinitions.small_muscles || []).includes(name)
                || (exerciseDefinitions.small_muscles || []).includes(canonical)) return 2.5;
            const lower = normalizeExerciseText(name);
            if (["스쿼트", "squat", "데드리프트", "deadlift", "벤치프레스", "bench", "레그 프레스", "leg press"].some(token => lower.includes(token))) {
                return 5.0;
            }
            return 2.5;
        }

        function getExerciseMuscleGroup(name) {
            const explicit = exerciseDefinitions.muscle_groups?.[name]
                || exerciseDefinitions.muscle_groups?.[canonicalExerciseNameFrontend(name)];
            if (explicit) return explicit;

            const lower = normalizeExerciseText(name);
            if (["크런치", "레그 레이즈", "플랭크", "crunch", "raise", "plank", "abs"].some(token => lower.includes(token))) return "복근";
            if (["벤치프레스", "bench", "체스트", "chest", "플라이", "fly", "크로스오버", "딥스", "dips"].some(token => lower.includes(token))) return "가슴";
            if (["로우", "row", "랫", "풀다운", "pulldown", "풀업", "pull-up", "pull up", "t-bar", "펜들레이"].some(token => lower.includes(token))) return "등";
            if (["스쿼트", "squat", "데드리프트", "deadlift", "루마니안", "런지", "leg", "레그", "카프", "calf", "bss", "스플릿"].some(token => lower.includes(token))) return "하체";
            if (["오버헤드", "ohp", "숄더", "shoulder", "레터럴", "lateral", "페이스 풀", "face pull"].some(token => lower.includes(token))) return "어깨";
            if (["컬", "curl", "트라이셉스", "triceps", "푸시다운", "pushdown", "익스텐션", "extension", "해머"].some(token => lower.includes(token))) return "팔";
            return "기타";
        }

        function getAllKnownExerciseNames() {
            const names = new Set([
                ...(exerciseDefinitions.large_muscles || []),
                ...(exerciseDefinitions.small_muscles || [])
            ]);
            Object.values(routineData || {}).forEach(days => {
                (days || []).forEach(day => {
                    (day.exercises || []).forEach(ex => {
                        if (ex.name) names.add(ex.name);
                    });
                });
            });
            return Array.from(names).filter(Boolean);
        }

        function findExerciseTemplate(name, fallbackEx = null) {
            const day = (routineData[String(oneRms.activeSplit)] || []).find(day => day.id === currentDayId);
            const found = (day?.exercises || []).find(ex => ex.name === name);
            if (found && activeWorkoutMode !== "free") return JSON.parse(JSON.stringify(found));
            // Preserve the slot's programming, but never another exercise's weight/history.
            return {
                name, sets: fallbackEx?.sets || 3,
                repsRange: fallbackEx?.repsRange || "8-12",
                rpeTarget: fallbackEx?.rpeTarget || 8,
                restSeconds: fallbackEx?.restSeconds || 90,
                coreLift: false, coreLiftType: null, intensity: 0,
                defaultWeight: 0, targetWeight: 0,
                previousLog: null, previousSets: [], progressionSets: []
            };
        }

        function exerciseSessions(name, dayId = null, routineVersion = null, routineCycleId = null) {
            const split = activeWorkoutMode === "free" ? 0 : parseInt(oneRms.activeSplit);
            const progress = split === 2 ? getRoutineProgress(2) : {};
            const targetName = canonicalExerciseNameFrontend(name);
            const sessions = [];
            let lastKey = null;
            let lastSet = 0;
            let splitRowIndex = 0;
            (completedLogs || []).forEach(log => {
                if (parseInt(log.split) !== split) return;
                const inferredCycle = split === 2 ? cycleForSplitLog(progress, splitRowIndex) : {id: "", version: ""};
                const logVersion = split === 2
                    ? String(log.routineVersion || log.progressionChoice?.routineVersion || inferredCycle.version || "")
                    : "";
                const logCycleId = split === 2
                    ? String(log.cycleId || log.progressionChoice?.cycleId || inferredCycle.id || "")
                    : "";
                splitRowIndex += 1;
                if (canonicalExerciseNameFrontend(log.exercise) !== targetName || !log.date
                    || (routineVersion != null && logVersion !== routineVersion)
                    || (routineCycleId != null && logCycleId !== routineCycleId)
                    || (dayId != null && String(log.day || "") !== String(dayId))) return;
                const key = JSON.stringify([log.date, parseInt(log.week) || 1, log.day, log.submissionId || ""]);
                const setNo = parseInt(log.setNo) || 1;
                if (key !== lastKey || setNo <= lastSet) {
                    const session = [];
                    session.routineVersion = logVersion;
                    session.cycleId = logCycleId;
                    sessions.push(session);
                }
                sessions[sessions.length - 1].push(log);
                lastKey = key;
                lastSet = setNo;
            });
            return sessions.map((logs, index) => ({ logs, index }))
                .sort((a, b) => {
                    const dateOrder = String(b.logs[0].date).localeCompare(String(a.logs[0].date));
                    if (dateOrder) return dateOrder;
                    const aStarted = Date.parse(a.logs[0].sessionStartedAt || "");
                    const bStarted = Date.parse(b.logs[0].sessionStartedAt || "");
                    if (Number.isFinite(aStarted) && Number.isFinite(bStarted) && aStarted !== bStarted) {
                        return bStarted - aStarted;
                    }
                    if (Number.isFinite(aStarted) !== Number.isFinite(bStarted)) {
                        return Number.isFinite(bStarted) ? 1 : -1;
                    }
                    return b.index - a.index;
                })
                .map(session => session.logs);
        }

        function latestExerciseSessionLogs(name, dayId = null, routineVersion = undefined, routineCycleId = undefined) {
            const split = activeWorkoutMode === "free" ? 0 : parseInt(oneRms.activeSplit);
            const progress = split === 2 ? getRoutineProgress(2) : {};
            const version = routineVersion === undefined && split === 2
                ? String(progress.version || "ver.1")
                : routineVersion;
            const cycleId = routineCycleId !== undefined
                ? routineCycleId
                : routineVersion === undefined && split === 2 && progress.activeCycleId
                    ? String(progress.activeCycleId)
                    : null;
            return exerciseSessions(name, dayId, version, cycleId)[0] || [];
        }

        function replacementSessionSlotMatch(logs, originalExercise, replacementExercise) {
            const first = logs?.[0];
            if (!first) return {match: false, ambiguous: false};
            const targetExercise = canonicalExerciseNameFrontend(replacementExercise);
            const targetOriginal = canonicalExerciseNameFrontend(originalExercise);
            const candidates = (replacementLogs || []).filter(item =>
                parseInt(item.split) === parseInt(first.split)
                && canonicalExerciseNameFrontend(item.exercise) === targetExercise
                && String(item.date || "") === String(first.date || "")
                && Number(item.week || 1) === Number(first.week || 1)
                && String(item.day || "") === String(first.day || ""));
            const submissionId = String(first.submissionId || "").trim();
            if (submissionId) {
                const exact = candidates.filter(item => String(item.submissionId || "").trim() === submissionId);
                if (!exact.length) return {match: false, ambiguous: false};
                const originals = new Set(exact.map(item => canonicalExerciseNameFrontend(item.originalExercise)).filter(Boolean));
                return {match: originals.size === 1 && originals.has(targetOriginal), ambiguous: originals.size !== 1};
            }
            const legacy = candidates.filter(item => !String(item.submissionId || "").trim());
            if (!legacy.length) return {match: false, ambiguous: true};
            const originals = new Set(legacy.map(item => canonicalExerciseNameFrontend(item.originalExercise)).filter(Boolean));
            return {match: originals.size === 1 && originals.has(targetOriginal), ambiguous: originals.size !== 1};
        }

        function latestReplacementSlotSessionLogs(name, originalExercise, dayId) {
            const split = parseInt(activeWorkoutSplit || oneRms.activeSplit);
            const progress = split === 2 ? getRoutineProgress(2) : {};
            const version = split === 2 ? String(activeWorkoutRoutineVersion || progress.version || "ver.1") : null;
            const cycleId = split === 2 && (activeWorkoutCycleId || progress.activeCycleId)
                ? String(activeWorkoutCycleId || progress.activeCycleId) : null;
            let ambiguous = false;
            const matches = exerciseSessions(name, dayId, version, cycleId).filter(logs => {
                const result = replacementSessionSlotMatch(logs, originalExercise, name);
                ambiguous = ambiguous || result.ambiguous;
                return result.match;
            });
            return {logs: matches[0] || [], ambiguous};
        }

        function exerciseAlreadyInSession(name, exceptIndex = null) {
            return (getActiveWorkoutDayObj()?.exercises || []).some((ex, index) =>
                index !== exceptIndex && ex.name === name);
        }

        function uniformPerformedSession(previous, requiredSets, rpeTarget, exerciseName = null) {
            const baseLogs = baseProgressionLogs(previous, requiredSets);
            if (baseLogs.length !== requiredSets) return false;
            const weight = Number(baseLogs[0].weight);
            const reps = parseInt(baseLogs[0].reps) || 0;
            const assisted = isAssistedMachineExercise(exerciseName || baseLogs[0].exercise);
            const allowsZero = assisted || isBodyweightExercise(exerciseName || baseLogs[0].exercise);
            if (!Number.isFinite(weight) || weight < 0 || (weight === 0 && !allowsZero) || reps <= 0) return false;
            return baseLogs.every(log => Number(log.weight) === weight && parseInt(log.reps) === reps
                && Number(log.rpe) > 0 && Number(log.rpe) <= rpeTarget
                && ("completed" in log ? log.completed === true : "checked" in log ? log.checked === true
                    : ["SUCCESS", "FAIL"].includes(String(log.status || "").toUpperCase())));
        }

        function buildReplacementExercise(name, fallbackEx, slotOriginalExercise = "") {
            const ex = findExerciseTemplate(name, fallbackEx);
            ex.name = name;
            ex.sets = parseInt(ex.sets || fallbackEx?.sets || 3);
            ex.repsRange = ex.repsRange || fallbackEx?.repsRange || "8-12";
            ex.rpeTarget = parseFloat(ex.rpeTarget || fallbackEx?.rpeTarget || 8.0);

            const [minReps, maxReps] = parseRepsRangeFrontend(ex.repsRange);
            const workoutSplit = parseInt(activeWorkoutSplit || oneRms.activeSplit);
            const scopedVersion = workoutSplit === 2 && activeWorkoutRoutineVersion
                ? String(activeWorkoutRoutineVersion) : undefined;
            const scopedCycleId = workoutSplit === 2 && activeWorkoutCycleId
                ? String(activeWorkoutCycleId) : undefined;
            const slotHistory = activeWorkoutMode !== "free" && slotOriginalExercise && name !== slotOriginalExercise
                ? latestReplacementSlotSessionLogs(name, slotOriginalExercise, currentDayId)
                : {logs: latestExerciseSessionLogs(name, activeWorkoutMode === "free" ? "Free Workout" : currentDayId,
                    scopedVersion, scopedCycleId), ambiguous: false};
            const previous = slotHistory.logs;

            if (previous.length) {
                const prevLast = previous[previous.length - 1];
                const baseLogs = baseProgressionLogs(previous, ex.sets);
                const availableBaseLogs = previous.filter(log => {
                    const setNo = parseInt(log.setNo, 10);
                    return setNo >= 1 && setNo <= ex.sets;
                });
                const targetLogs = baseLogs.length ? baseLogs : availableBaseLogs;
                const progressionMetadataMissing = previous.some(log => log.progressionChoiceMissing === true);
                const recordedTargetWeights = targetLogs.length
                    ? targetLogs.map(log => Number(log.targetWeight ?? log.weight) || 0)
                    : [Number(ex.targetWeight ?? ex.defaultWeight) || 0];
                const targetWeight = isAssistedMachineExercise(name)
                    ? Math.min(...recordedTargetWeights)
                    : Math.max(...recordedTargetWeights);
                const targetCeiling = progressionRepCeilingFrontend(name, targetWeight, minReps, maxReps);
                const targetReps = clampTargetRepsFrontend(Math.max(minReps, ...targetLogs.map(log => parseInt(log.targetReps) || minReps)), minReps, targetCeiling);
                const lastBaseLog = baseLogs[baseLogs.length - 1];
                const lastWeight = Number(lastBaseLog?.weight);
                const lastLungeWeight = name === "덤벨 워킹 런지" && Number.isFinite(lastWeight) && lastWeight > 0
                    ? lastWeight : 0;
                const allSucceeded = !progressionMetadataMissing && baseLogs.length === ex.sets
                    && (uniformPerformedSession(baseLogs, ex.sets, ex.rpeTarget, name)
                    || baseLogs.every(log =>
                    String(log.status || "").toUpperCase() !== "FAIL"
                    && (parseInt(log.reps) || 0) >= targetReps
                    && exerciseWeightMeetsTargetFrontend(name, log.weight, targetWeight)
                    && (parseFloat(log.rpe) || 0) > 0
                    && (parseFloat(log.rpe) || 0) <= ex.rpeTarget));
                let nextWeight = lastLungeWeight || targetWeight;
                let nextReps = targetReps;
                if (allSucceeded) {
                    const performedWeights = baseLogs.map(log => Number(log.weight) || 0);
                    const successfulWeight = lastLungeWeight || (isAssistedMachineExercise(name)
                        ? Math.max(...performedWeights)
                        : Math.min(...performedWeights));
                    const performedReps = Math.min(...baseLogs.map(log => parseInt(log.reps) || 0));
                    const ceiling = progressionRepCeilingFrontend(name, successfulWeight, minReps, maxReps);
                    if (performedReps < ceiling) {
                        nextWeight = successfulWeight;
                        nextReps = clampTargetRepsFrontend(performedReps + 1, minReps, ceiling);
                    } else {
                        const progressedWeight = getProgressedWeightFrontend(name, successfulWeight);
                        if (progressedWeight !== successfulWeight) {
                            nextWeight = progressedWeight;
                            nextReps = minReps;
                        } else {
                            // 0kg assistance floor: hold the extended rep ceiling.
                            nextWeight = successfulWeight;
                            nextReps = ceiling;
                        }
                    }
                }
                ex.progressionSets = Array.from({length: ex.sets}, (_, index) => {
                    return { setNo: index + 1, weight: nextWeight, reps: nextReps, rpe: ex.rpeTarget,
                        targetWeight: nextWeight, targetReps: nextReps };
                });
                ex.targetWeight = ex.progressionSets[0].targetWeight;
                ex.targetReps = ex.progressionSets[0].targetReps;

                const bySet = {};
                previous.forEach(log => {
                    bySet[parseInt(log.setNo) || 1] = log;
                });
                ex.previousLog = {
                    date: previous[0].date,
                    weight: prevLast.weight,
                    reps: prevLast.reps,
                    sets: previous.length,
                    rpe: prevLast.rpe
                };
                ex.previousSets = Array.from({ length: ex.sets }, (_, idx) => {
                    const log = bySet[idx + 1];
                    return log ? { weight: log.weight, reps: log.reps } : null;
                });
            } else {
                let targetWeight = parseFloat(ex.defaultWeight) || 0;
                if (ex.coreLift && ex.coreLiftType) {
                    targetWeight = (parseFloat(oneRms[ex.coreLiftType]) || 100.0) * (parseFloat(ex.intensity) || 0);
                }
                ex.targetWeight = targetWeight;
                ex.targetReps = minReps;
                ex.previousLog = null;
                ex.previousSets = [];
                ex.progressionSets = [];
                ex.targetWeight = resolveEquipmentWeightFrontend(name, ex.targetWeight);
            }

            const progressionMetadataMissing = previous.some(log => log.progressionChoiceMissing === true);
            if (progressionMetadataMissing) {
                ex.progressionWarning = "과부하 기준 연결 확인 필요";
            } else if (slotHistory.ambiguous) {
                ex.progressionWarning = "교체 슬롯 기준 연결 확인 필요";
            }
            const choiceTarget = previous.length ? nextChoiceTarget(ex, previous) : null;
            if (choiceTarget) {
                ex.targetWeight = choiceTarget.weight;
                ex.targetReps = choiceTarget.reps;
                ex.progressionSets = Array.from({length: ex.sets}, (_, index) => ({setNo: index + 1,
                    weight: choiceTarget.weight, reps: choiceTarget.reps,
                    targetWeight: choiceTarget.weight, targetReps: choiceTarget.reps, rpe: ex.rpeTarget}));
            }
            delete ex.progressionSelection;
            return ex;
        }
