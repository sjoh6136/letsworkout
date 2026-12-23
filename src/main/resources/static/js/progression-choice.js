        function originalProgressionBasis(ex) {
            const [lo, hi] = parseRepsRangeFrontend(ex.repsRange);
            const originalWeight = getTargetWeightForExercise(ex);
            const ceiling = progressionRepCeilingFrontend(ex.name, originalWeight, lo, hi);
            return {originalWeight,
                originalReps: clampTargetRepsFrontend(ex.targetReps, lo, ceiling)};
        }

        function paintProgressionChoice(exIdx, ex, element = null) {
            const el = element || document.getElementById(`progression-choice-${exIdx}`);
            if (!el) return;
            const choice = ex.progressionSelection;
            el.hidden = !choice;
            if (!choice) return;
            el.querySelector(".progression-switch").setAttribute("aria-checked", String(choice.mode === "on"));
            el.querySelector(".progression-basis").textContent = `새 기준 ${formatKg(choice.weight)}kg × ${choice.reps}회`;
        }

        function progressionSetNumber(row, fallback = null) {
            const wrapped = parseInt(row?.closest?.(".set-swipe-wrap")?.dataset?.setNo, 10);
            if (Number.isFinite(wrapped)) return wrapped;
            const fromId = parseInt(String(row?.id || "").split("-").pop(), 10);
            if (Number.isFinite(fromId)) return fromId;
            const parsedFallback = parseInt(fallback, 10);
            return Number.isFinite(parsedFallback) ? parsedFallback : null;
        }

        function isBaseProgressionSet(ex, setNo) {
            const parsed = parseInt(setNo, 10);
            return !Number.isFinite(parsed) || parsed <= ensureExerciseBaseSets(ex);
        }

        function hasCheckedBaseProgressionSet(exIdx, ex) {
            const requiredSets = ensureExerciseBaseSets(ex);
            for (let setNo = 1; setNo <= requiredSets; setNo++) {
                if (document.getElementById(`row-${exIdx}-${setNo}`)?.classList?.contains("checked")) {
                    return true;
                }
            }
            return false;
        }

        function refreshProgressionChoiceLock(exIdx, reconcile = true) {
            if (activeWorkoutMode === "free") return;
            const ex = getActiveWorkoutDayObj()?.exercises?.[exIdx];
            const choice = ex?.progressionSelection;
            if (!choice) return;
            choice.locked = choice.manualLocked === true || hasCheckedBaseProgressionSet(exIdx, ex);
            if (!choice.locked && reconcile) reconcileUnlockedProgressionChoice(exIdx);
        }

        function recordProgressionEdit(exIdx, field, input, row, setNo = null) {
            if (activeWorkoutMode === "free") return;
            const ex = getActiveWorkoutDayObj()?.exercises?.[exIdx];
            if (!ex) return;
            const sourceSetNo = progressionSetNumber(row, setNo);
            if (!isBaseProgressionSet(ex, sourceSetNo)) return;
            const basis = originalProgressionBasis(ex);
            const weight = Number(field === "weight" ? input.value : row?.querySelector(".weight-input")?.value);
            const reps = Number(field === "reps" ? input.value : row?.querySelector(".reps-input")?.value);
            if (!Number.isFinite(weight) || weight < 0 || !Number.isInteger(reps) || reps < 1) return;
            let choice = ex.progressionSelection;
            if (!choice || !choice.locked) {
                if (weight === basis.originalWeight && reps === basis.originalReps) {
                    delete ex.progressionSelection;
                } else {
                    const [lo, hi] = parseRepsRangeFrontend(ex.repsRange);
                    const ceiling = progressionRepCeilingFrontend(ex.name, weight, lo, hi);
                    const harder = isAssistedMachineExercise(ex.name)
                        ? weight < basis.originalWeight : weight > basis.originalWeight;
                    const easier = isAssistedMachineExercise(ex.name)
                        ? weight > basis.originalWeight : weight < basis.originalWeight;
                    choice = {...basis, weight, reps: clampTargetRepsFrontend(reps, lo, ceiling),
                        mode: harder || (!easier && reps > basis.originalReps) ? "on" : "off", sourceSetNo,
                        manualLocked: false, locked: hasCheckedBaseProgressionSet(exIdx, ex)};
                    ex.progressionSelection = choice;
                }
            } else if (field === "weight") {
                // Keep the user's switch choice, but follow weight edits and re-clamp the
                // rep baseline to the extended ceiling that applies at the new weight.
                const [lo, hi] = parseRepsRangeFrontend(ex.repsRange);
                const ceiling = progressionRepCeilingFrontend(ex.name, weight, lo, hi);
                choice.weight = weight;
                choice.reps = clampTargetRepsFrontend(choice.reps, lo, ceiling);
                choice.sourceSetNo = sourceSetNo;
            }
            paintProgressionChoice(exIdx, ex);
        }

        function handleSetValueInput(exIdx, setNo, field, input) {
            recordProgressionEdit(exIdx, field, input, document.getElementById(`row-${exIdx}-${setNo}`), setNo);
            propagateSetValueToFutureUncheckedRows(exIdx, setNo, field, input.value);
            scheduleActiveWorkoutDraftSave();
        }

        function reconcileUnlockedProgressionChoice(exIdx) {
            if (activeWorkoutMode === "free") return;
            const ex = getActiveWorkoutDayObj()?.exercises?.[exIdx];
            if (!ex?.progressionSelection || ex.progressionSelection.locked) return;
            let sourceSetNo = parseInt(ex.progressionSelection.sourceSetNo, 10) || 1;
            if (!isBaseProgressionSet(ex, sourceSetNo)) {
                delete ex.progressionSelection;
                sourceSetNo = 1;
            }
            const row = document.getElementById(`row-${exIdx}-${sourceSetNo}`)
                || document.querySelector(`#ex-${exIdx} .set-swipe-wrap .set-row`);
            const weightInput = row?.querySelector(".weight-input");
            if (!row || !weightInput) return;
            recordProgressionEdit(exIdx, "weight", weightInput, row, sourceSetNo);
        }

        function syncProgressionChoicesFromDom() {
            if (activeWorkoutMode === "free") return;
            (getActiveWorkoutDayObj()?.exercises || []).forEach((ex, exIdx) => {
                refreshProgressionChoiceLock(exIdx, false);
                if (ex.progressionSelection && !ex.progressionSelection.locked) {
                    reconcileUnlockedProgressionChoice(exIdx);
                }
            });
        }

        function toggleProgressionChoice(exIdx) {
            const ex = getActiveWorkoutDayObj()?.exercises?.[exIdx];
            if (!ex?.progressionSelection) return;
            const choice = ex.progressionSelection;
            choice.mode = choice.mode === "on" ? "off" : "on";
            choice.manualLocked = true;
            choice.locked = true;
            paintProgressionChoice(exIdx, ex);
            scheduleActiveWorkoutDraftSave(0);
        }

        function editProgressionBasis(exIdx) {
            const ex = getActiveWorkoutDayObj()?.exercises?.[exIdx];
            const choice = ex?.progressionSelection;
            if (!choice) return;
            const rawWeight = prompt("다음 루틴의 기준 무게 (kg)", String(choice.weight));
            if (rawWeight === null) return;
            const [lo, hi] = parseRepsRangeFrontend(ex.repsRange);
            const rawReps = prompt(`공통 목표 횟수 (${lo}–${hi}회)`, String(choice.reps));
            if (rawReps === null) return;
            const weight = Number(rawWeight), reps = Number(rawReps);
            const ceiling = progressionRepCeilingFrontend(ex.name, weight, lo, hi);
            if (!rawWeight.trim() || !Number.isFinite(weight) || weight < 0
                    || !Number.isInteger(reps) || reps < lo || reps > ceiling) {
                alert("유효한 무게와 반복 범위 안의 횟수를 입력해주세요.");
                return;
            }
            Object.assign(choice, {weight, reps, manualLocked: true, locked: true});
            paintProgressionChoice(exIdx, ex);
            scheduleActiveWorkoutDraftSave(0);
        }

        function collectProgressionChoices(dayObj) {
            return Object.fromEntries(dayObj.exercises.map(ex => {
                const basis = originalProgressionBasis(ex);
                return [ex.name, ex.progressionSelection || {...basis, mode: "unchanged",
                    weight: basis.originalWeight, reps: basis.originalReps}];
            }));
        }

        function baseProgressionLogs(previous, requiredSets) {
            const required = Math.max(1, parseInt(requiredSets, 10) || 1);
            const bySet = new Map();
            for (const log of previous || []) {
                const setNo = parseInt(log.setNo, 10);
                if (!Number.isFinite(setNo) || setNo < 1 || setNo > required) continue;
                if (bySet.has(setNo)) return [];
                bySet.set(setNo, log);
            }
            const result = [];
            for (let setNo = 1; setNo <= required; setNo++) {
                if (!bySet.has(setNo)) return [];
                result.push(bySet.get(setNo));
            }
            return result;
        }

        function nextChoiceTarget(ex, previous) {
            if ((previous || []).some(log => log.progressionChoiceMissing === true)) {
                const requiredSets = parseInt(ex.sets, 10) || 1;
                const baseLogs = baseProgressionLogs(previous, requiredSets);
                const targetLogs = baseLogs.length ? baseLogs : (previous || []).filter(log => {
                    const setNo = parseInt(log.setNo, 10);
                    return setNo >= 1 && setNo <= requiredSets;
                });
                const [lo, hi] = parseRepsRangeFrontend(ex.repsRange);
                const weights = targetLogs.map(log => Number(log.targetWeight ?? log.weight)).filter(Number.isFinite);
                const weight = weights.length
                    ? (isAssistedMachineExercise(ex.name) ? Math.min(...weights) : Math.max(...weights))
                    : getTargetWeightForExercise(ex);
                const ceiling = progressionRepCeilingFrontend(ex.name, weight, lo, hi);
                const reps = clampTargetRepsFrontend(Math.max(lo,
                    ...targetLogs.map(log => parseInt(log.targetReps, 10) || lo)), lo, ceiling);
                return {weight, reps, success: false, warning: "과부하 기준 연결 확인 필요"};
            }
            const firstChoice = (previous || []).find(log => log.progressionChoice)?.progressionChoice;
            if (!firstChoice) return null;
            const requiredSets = parseInt(firstChoice.requiredSets, 10) || parseInt(ex.sets, 10) || 1;
            const baseLogs = baseProgressionLogs(previous, requiredSets);
            const [lo, hi] = parseRepsRangeFrontend(ex.repsRange);
            const choiceReps = parseInt(firstChoice.reps, 10);
            const ceiling = progressionRepCeilingFrontend(ex.name, firstChoice.weight, lo, hi);
            const rangeAdjusted = !Number.isFinite(choiceReps) || choiceReps < lo || choiceReps > ceiling;
            let weight = firstChoice.weight, reps = clampTargetRepsFrontend(choiceReps, lo, ceiling);
            const matchingChoice = baseLogs.length === requiredSets
                && baseLogs.every(log => JSON.stringify(log.progressionChoice) === JSON.stringify(firstChoice));
            const success = matchingChoice && firstChoice.mode !== "off"
                && baseLogs.every(log => log.completed !== false && log.checked !== false
                    && Number(log.rpe) > 0 && Number(log.rpe) <= firstChoice.rpeTarget
                    && Number(log.reps) >= firstChoice.reps
                    && exerciseWeightMeetsTargetFrontend(ex.name, log.weight, firstChoice.weight));
            if (success && !rangeAdjusted) {
                if (reps < ceiling) reps++;
                else {
                    const progressedWeight = getProgressedWeightFrontend(ex.name, weight);
                    if (progressedWeight !== weight) {
                        weight = progressedWeight;
                        reps = lo;
                    } else {
                        reps = ceiling; // 0kg assistance floor: hold the extended ceiling.
                    }
                }
            } else if (ex.name === "덤벨 워킹 런지" && baseLogs.length === requiredSets) {
                const lastPerformedWeight = Number(baseLogs[baseLogs.length - 1]?.weight);
                if (Number.isFinite(lastPerformedWeight) && lastPerformedWeight > 0) {
                    weight = lastPerformedWeight;
                }
            }
            return {weight, reps, success: success && !rangeAdjusted};
        }

        function getTargetWeightForExercise(ex) {
            let targetWeight = (ex.targetWeight !== undefined) ? ex.targetWeight : ex.defaultWeight;
            return parseFloat(targetWeight) || 0;
        }

        function normalizeExerciseText(value) {
            return String(value || "").toLowerCase();
        }

        function getExerciseEquipmentProfile(name) {
            const clean = String(name || "").trim();
            const profiles = exerciseDefinitions.equipment_profiles || {};
            return profiles[clean] || profiles[canonicalExerciseNameFrontend(clean)] || {};
        }

        function isDumbbellExerciseName(name) {
            const profile = getExerciseEquipmentProfile(name);
            if (profile.loadType) return profile.equipmentType === "free_weight" && profile.loadType === "dumbbell";
            const lower = normalizeExerciseText(name);
            return ["고블릿 스쿼트", "해머 컬"].includes(lower.trim())
                || lower.includes("덤벨") || lower.includes("db") || lower.includes("dumbbell");
        }

        function isBarbellExerciseName(name) {
            const profile = getExerciseEquipmentProfile(name);
            if (profile.loadType) return profile.equipmentType === "free_weight" && profile.loadType === "barbell";
            const lower = normalizeExerciseText(name);
            if (isDumbbellExerciseName(name)) return false;
            return [
                "바벨", "barbell", "벤치프레스", "bench", "스쿼트", "squat",
                "데드리프트", "deadlift", "오버헤드 프레스", "ohp"
            ].some(token => lower.includes(token));
        }

        function roundToStep(value, step) {
            if (!step || step <= 0) return value;
            return Number((Math.round((parseFloat(value) || 0) / step) * step).toFixed(10));
        }

        function resolveEquipmentWeightFrontend(exerciseName, targetWeight) {
            const weight = parseFloat(targetWeight) || 0;
            const gym = getActiveGym();
            if (weight <= 0) return weight;

            if (isDumbbellExerciseName(exerciseName)) {
                const interval = parseFloat(gym.dumbbellInterval) || 2.0;
                return roundToStep(weight, interval);
            }

            if (!isBarbellExerciseName(exerciseName)) {
                return weight;
            }

            const plates = (gym.availablePlates || standardPlates).map(value => parseFloat(value)).filter(value => value > 0);
            if (!plates.length) return weight;

            const bar = parseFloat(gym.barbellWeight) || 20.0;
            const minPlate = Math.min(...plates);
            return weight <= bar ? bar : bar + roundToStep((weight - bar) / 2.0, minPlate) * 2.0;
        }
