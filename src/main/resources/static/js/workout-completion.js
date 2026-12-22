        function allRequiredRoutineSetsCompleted() {
            if (activeWorkoutMode !== "routine") return false;
            const dayObj = getActiveWorkoutDayObj();
            const exercises = dayObj?.exercises || [];
            if (!exercises.length) return false;

            return exercises.every((exercise, exerciseIdx) => {
                const requiredSets = ensureExerciseBaseSets(exercise, exerciseIdx);
                if (requiredSets < 1) return false;
                for (let setNo = 1; setNo <= requiredSets; setNo++) {
                    const row = document.getElementById(`row-${exerciseIdx}-${setNo}`);
                    if (!row?.classList?.contains("checked")) return false;
                }
                return true;
            });
        }

        function maybeOpenRoutineFinishPrompt(exIdx, setNo, checked) {
            if (!checked || activeWorkoutMode !== "routine") return;
            const exercise = getActiveWorkoutDayObj()?.exercises?.[exIdx];
            if (!exercise || !isBaseProgressionSet(exercise, setNo)) return;
            if (allRequiredRoutineSetsCompleted()) openFinishWorkoutModal();
        }

        // Check button click logic
        function toggleSet(exIdx, setNo) {
            const row = document.getElementById(`row-${exIdx}-${setNo}`);
            const btn = row.querySelector(".check-btn");
            const ex = getActiveWorkoutDayObj()?.exercises?.[exIdx];
            
            if (row.classList.contains("checked")) {
                row.classList.remove("checked");
                btn.classList.remove("checked");
            } else {
                row.classList.add("checked");
                btn.classList.add("checked");
                startRestTimerForExercise(exIdx);
            }

            if (ex?.progressionSelection && isBaseProgressionSet(ex, setNo)) {
                refreshProgressionChoiceLock(exIdx);
            }

            btn.setAttribute("aria-pressed", String(row.classList.contains("checked")));
            calculateVolume();
            maybeOpenRoutineFinishPrompt(exIdx, setNo, row.classList.contains("checked"));
        }

        function calculateVolume() {
            let total = 0;
            document.querySelectorAll(".set-row.checked").forEach(row => {
                const w = parseFloat(row.querySelector(".weight-input").value) || 0;
                const r = parseInt(row.querySelector(".reps-input").value) || 0;
                total += w * r;
            });
            document.getElementById("vol-counter").innerText = total.toLocaleString();
            scheduleActiveWorkoutDraftSave();
        }

        function formatPreviousCell(ex, setNo) {
            if (ex.previousSets && Array.isArray(ex.previousSets) && ex.previousSets.length >= setNo) {
                const prev = ex.previousSets[setNo - 1];
                if (prev && prev.weight != null && prev.reps != null) {
                    return `${prev.weight}kg × ${prev.reps}`;
                }
            }
            if (ex.previousLog && ex.previousLog.weight != null && ex.previousLog.reps != null) {
                return `${ex.previousLog.weight}kg × ${ex.previousLog.reps}`;
            }
            return "-";
        }
