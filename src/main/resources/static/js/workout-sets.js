        function closeOpenSetSwipeRows(exceptWrap = null) {
            document.querySelectorAll(".set-swipe-wrap.open").forEach(wrap => {
                if (wrap !== exceptWrap) wrap.classList.remove("open");
            });
        }

        function setSwipeDeleteState(wrap, exIdx, setNo, ex) {
            const baseSets = ensureExerciseBaseSets(ex, exIdx);
            const canDelete = setNo > baseSets;
            wrap.classList.toggle("deletable", canDelete);
            wrap.dataset.setNo = String(setNo);
            const deleteBtn = wrap.querySelector(".delete-set-btn");
            if (deleteBtn) {
                deleteBtn.onclick = () => deleteSet(exIdx, setNo);
                deleteBtn.setAttribute("aria-hidden", canDelete ? "false" : "true");
            }
            if (!canDelete) wrap.classList.remove("open");
        }

        function bindSetSwipeDelete(wrap) {
            let startX = 0;
            let startY = 0;
            let movedX = 0;
            let tracking = false;

            wrap.addEventListener("touchstart", event => {
                if (!wrap.classList.contains("deletable")) return;
                const touch = event.touches[0];
                startX = touch.clientX;
                startY = touch.clientY;
                movedX = 0;
                tracking = true;
            }, { passive: true });

            wrap.addEventListener("touchmove", event => {
                if (!tracking) return;
                const touch = event.touches[0];
                movedX = touch.clientX - startX;
                const movedY = touch.clientY - startY;
                if (Math.abs(movedY) > Math.abs(movedX)) {
                    movedX = 0;
                }
            }, { passive: true });

            wrap.addEventListener("touchend", () => {
                if (!tracking) return;
                if (movedX < -36) {
                    closeOpenSetSwipeRows(wrap);
                    wrap.classList.add("open");
                } else if (movedX > 24) {
                    wrap.classList.remove("open");
                }
                movedX = 0;
                tracking = false;
            });
        }

        function createSetRow(ex, exIdx, setNo, copiedValues = {}) {
            const row = document.createElement("div");
            row.className = "set-row";
            row.id = `row-${exIdx}-${setNo}`;

            const planned = ex.progressionSets?.find(set => set.setNo === setNo);
            const targetWeight = copiedValues.targetWeight ?? copiedValues.weight ?? planned?.targetWeight ?? getTargetWeightForExercise(ex);
            const [minReps, maxReps] = parseRepsRangeFrontend(ex.repsRange);
            const repCeiling = progressionRepCeilingFrontend(ex.name, targetWeight, minReps, maxReps);
            const targetReps = clampTargetRepsFrontend(copiedValues.targetReps ?? copiedValues.reps ?? planned?.targetReps ?? ex.targetReps, minReps, repCeiling);
            const targetRpe = ex.rpeTarget;
            const inputWeight = copiedValues.weight ?? planned?.weight ?? targetWeight;
            const inputReps = copiedValues.reps ?? clampTargetRepsFrontend(planned?.reps ?? targetReps, minReps, repCeiling);
            const inputRpe = copiedValues.rpe ?? planned?.rpe ?? targetRpe;
            row.dataset.targetWeight = targetWeight;
            row.dataset.targetReps = targetReps;
            row.dataset.targetRpe = targetRpe;

            row.innerHTML = `
                <div class="set-no">${setNo}</div>
                <div class="set-prev-info">${formatPreviousCell(ex, setNo)}</div>
                <div class="set-target-info set-intensity-info">
                    <div style="font-weight:400; color:var(--text-muted); font-size:inherit;">${formatIntensityCell(ex)}</div>
                </div>
                <div class="input-group">
                    <input type="number" class="weight-input" value="${inputWeight}" step="2.5" min="0" inputmode="decimal" oninput="handleSetValueInput(${exIdx}, ${setNo}, 'weight', this)" onchange="handleSetValueChange(${exIdx}, ${setNo}, 'weight', this)">
                    <span>kg</span>
                </div>
                <div class="input-group">
                    <input type="number" class="reps-input" value="${inputReps}" min="0" inputmode="numeric" oninput="handleSetValueInput(${exIdx}, ${setNo}, 'reps', this)" onchange="handleSetValueChange(${exIdx}, ${setNo}, 'reps', this)">
                    <span>회</span>
                </div>
                <div class="input-group">
                    <input type="number" class="rpe-input-field" value="${inputRpe}" min="5" max="10" step="0.5" inputmode="decimal" oninput="scheduleActiveWorkoutDraftSave()" onchange="calculateVolume()">
                    <span>RPE</span>
                </div>
                <button type="button" class="check-btn" aria-label="세트 완료" aria-pressed="false" onclick="toggleSet(${exIdx}, ${setNo})"></button>
            `;
            const wrap = document.createElement("div");
            wrap.className = "set-swipe-wrap";
            wrap.dataset.exIdx = String(exIdx);
            wrap.dataset.setNo = String(setNo);

            const deleteBtn = document.createElement("button");
            deleteBtn.className = "delete-set-btn";
            deleteBtn.type = "button";
            deleteBtn.innerText = "삭제";
            wrap.appendChild(deleteBtn);
            wrap.appendChild(row);

            setSwipeDeleteState(wrap, exIdx, setNo, ex);
            bindSetSwipeDelete(wrap);
            return wrap;
        }

        function propagateSetValueToFutureUncheckedRows(exIdx, setNo, field, value) {
            const selector = field === "weight" ? ".weight-input" : ".reps-input";
            const sourceSetNo = parseInt(setNo, 10);
            if (!Number.isFinite(sourceSetNo)) return;
            for (let nextSetNo = sourceSetNo + 1; ; nextSetNo++) {
                const nextRow = document.getElementById(`row-${exIdx}-${nextSetNo}`);
                if (!nextRow) break;
                if (nextRow.classList.contains("checked")) continue;
                const nextInput = nextRow.querySelector(selector);
                if (nextInput) {
                    nextInput.value = value;
                }
            }
        }

        function handleSetValueChange(exIdx, setNo, field, input) {
            recordProgressionEdit(exIdx, field, input, document.getElementById(`row-${exIdx}-${setNo}`), setNo);
            propagateSetValueToFutureUncheckedRows(exIdx, setNo, field, input.value);

            calculateVolume();
        }

        function renumberSetRows(exIdx, ex) {
            const table = document.getElementById(`ex-${exIdx}`);
            if (!table || !ex) return;
            const rows = Array.from(table.querySelectorAll(".set-swipe-wrap .set-row"));
            rows.forEach((row, idx) => {
                const setNo = idx + 1;
                const wrap = row.closest(".set-swipe-wrap");
                row.id = `row-${exIdx}-${setNo}`;
                const setNoEl = row.querySelector(".set-no");
                if (setNoEl) setNoEl.innerText = setNo;

                const weightInput = row.querySelector(".weight-input");
                const repsInput = row.querySelector(".reps-input");
                const checkBtn = row.querySelector(".check-btn");
                if (weightInput) {
                    weightInput.setAttribute("oninput", `handleSetValueInput(${exIdx}, ${setNo}, 'weight', this)`);
                    weightInput.setAttribute("onchange", `handleSetValueChange(${exIdx}, ${setNo}, 'weight', this)`);
                }
                if (repsInput) {
                    repsInput.setAttribute("oninput", `handleSetValueInput(${exIdx}, ${setNo}, 'reps', this)`);
                    repsInput.setAttribute("onchange", `handleSetValueChange(${exIdx}, ${setNo}, 'reps', this)`);
                }
                if (checkBtn) checkBtn.setAttribute("onclick", `toggleSet(${exIdx}, ${setNo})`);
                if (wrap) setSwipeDeleteState(wrap, exIdx, setNo, ex);
            });
        }

        function deleteSet(exIdx, setNo) {
            const dayObj = getActiveWorkoutDayObj();
            const ex = dayObj?.exercises?.[exIdx];
            if (!ex) return;

            const baseSets = ensureExerciseBaseSets(ex, exIdx);
            if (setNo <= baseSets || (parseInt(ex.sets, 10) || 0) <= baseSets) return;

            const row = document.getElementById(`row-${exIdx}-${setNo}`);
            const wrap = row?.closest(".set-swipe-wrap");
            if (!wrap) return;

            wrap.remove();
            ex.sets = Math.max(baseSets, (parseInt(ex.sets, 10) || baseSets) - 1);
            renumberSetRows(exIdx, ex);
            reconcileUnlockedProgressionChoice(exIdx);
            updateExerciseMeta(exIdx, ex);
            closeOpenSetSwipeRows();
            calculateVolume();
            scheduleActiveWorkoutDraftSave(0);
        }

        function addSet(exIdx) {
            const currentSplitStr = String(oneRms.activeSplit);
            const activeRoutine = routineData[currentSplitStr];
            if (!activeRoutine && activeWorkoutMode !== "free") return;

            const dayObj = activeWorkoutDay || activeRoutine?.find(d => d.id === currentDayId);
            if (!dayObj) return;

            const ex = dayObj.exercises[exIdx];
            const table = document.getElementById(`ex-${exIdx}`);
            if (!ex || !table) return;

            ensureExerciseBaseSets(ex, exIdx);
            closeOpenSetSwipeRows();
            const lastSetNo = ex.sets;
            const lastRow = document.getElementById(`row-${exIdx}-${lastSetNo}`);
            const copiedValues = {
                targetWeight: lastRow ? Number(lastRow.dataset.targetWeight) : getTargetWeightForExercise(ex),
                targetReps: lastRow ? Number(lastRow.dataset.targetReps) : ex.targetReps,
                weight: Number(lastRow?.querySelector(".weight-input")?.value ?? getTargetWeightForExercise(ex)),
                reps: lastRow ? (parseInt(lastRow.querySelector(".reps-input")?.value) || ex.targetReps) : ex.targetReps,
                rpe: lastRow ? (parseFloat(lastRow.querySelector(".rpe-input-field")?.value) || ex.rpeTarget) : ex.rpeTarget,
            };

            ex.sets += 1;
            table.appendChild(createSetRow(ex, exIdx, ex.sets, copiedValues));

            updateExerciseMeta(exIdx, ex);
            calculateVolume();
            scheduleActiveWorkoutDraftSave(0);
        }

        // Recalculate targets based on checkbox changes
        function recalculateWorkoutTargets() {
            const currentSplitStr = String(oneRms.activeSplit);
            const activeRoutine = routineData[currentSplitStr];
            if (!activeRoutine) return;

            const dayObj = activeWorkoutDay || activeRoutine.find(d => d.id === currentDayId);
            if (!dayObj) return;

            renderExercises(dayObj);
            calculateVolume();
        }

        function formatIntensityCell(ex) {
            if (!ex.coreLift || !ex.intensity) {
                return "-";
            }
            return `${Math.round(ex.intensity * 100)}%`;
        }

        function togglePrevLog(btn) {
            const content = btn.nextElementSibling;
            const arrow = btn.querySelector(".arrow");
            if (content.style.display === "none") {
                content.style.display = "block";
                arrow.innerText = "▼";
            } else {
                content.style.display = "none";
                arrow.innerText = "▶";
            }
        }

        function getGymOnboardingKey() {
            return authUser && authUser.id ? `gym_onboarded_${authUser.id}` : "gym_onboarded";
        }

        function checkOnboarding() {
            const onboarded = localStorage.getItem(getGymOnboardingKey());
            if (!onboarded) {
                document.getElementById("onboarding-overlay").style.display = "flex";
            }
        }

        async function saveOnboardingGym() {
            if (isMutatingGymSettings) return;
            const name = document.getElementById("onboard-gym-name").value || "우리동네 헬스장";
            const interval = parseFloat(document.getElementById("onboard-db-interval").value) || 2.0;
            
            const plates = [];
            document.querySelectorAll(".plate-check:checked").forEach(cb => {
                plates.push(parseFloat(cb.value));
            });
            const mutationEpoch = authRequestEpoch;
            isMutatingGymSettings = true;

            try {
                const res = await apiFetch("/api/workout/gyms", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        name: name,
                        barbellWeight: 20.0,
                        availablePlates: plates.length > 0 ? plates : [20.0, 15.0, 10.0, 5.0, 2.5, 1.25],
                        dumbbellInterval: interval
                    })
                });
                await requireApiSuccess(res);
                const saved = await res.json().catch(() => ({}));
                if (saved.success === false) throw new Error("헬스장 설정을 저장하지 못했습니다.");
                await fetchGyms();
                await fetchRoutine();
                localStorage.setItem(getGymOnboardingKey(), "true");
                localStorage.setItem("gym_onboarded", "true");
                document.getElementById("onboarding-overlay").style.display = "none";
            } catch (e) {
                console.error("Onboarding failed", e);
                alert("헬스장 설정을 저장하지 못했습니다. 입력값은 유지됩니다. 다시 시도해주세요.");
            } finally {
                if (mutationEpoch === authRequestEpoch) {
                    isMutatingGymSettings = false;
                }
            }
        }
