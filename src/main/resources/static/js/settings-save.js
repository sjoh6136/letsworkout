        // Save Settings (Manual button click)
        async function saveSettings() {
            if (isSavingSettings || isSavingSplitSettings) return;
            if (settingsSaveTimer) {
                clearTimeout(settingsSaveTimer);
                settingsSaveTimer = null;
            }
            settingsSaveVersion++;
            const settingsEpoch = authRequestEpoch;
            const body = {
                squat: parseFloat(document.getElementById("input-squat").value) || 150.0,
                bench: parseFloat(document.getElementById("input-bench").value) || 100.0,
                deadlift: parseFloat(document.getElementById("input-deadlift").value) || 160.0,
                activeSplit: oneRms.activeSplit
            };

            isSavingSettings = true;
            setSettingsSaveButtonSaving(true);
            try {
                const res = await apiFetch("/api/workout/settings", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body)
                });
                await requireApiSuccess(res);
                oneRms = await res.json();
                persistedActiveSplit = parseInt(oneRms.activeSplit, 10) || 5;
                await fetchBootstrap();
                alert("SBD 기준중량이 저장되었습니다.");
            } catch (err) {
                console.error("1RM 저장 실패", err);
                alert("SBD 기준중량을 저장하지 못했습니다. 입력값은 유지됩니다. 다시 시도해주세요.");
            } finally {
                if (settingsEpoch === authRequestEpoch) {
                    isSavingSettings = false;
                    setSettingsSaveButtonSaving(false);
                }
            }
        }

        function scheduleSettingsSave(saveVersion) {
            if (settingsSaveTimer) {
                clearTimeout(settingsSaveTimer);
            }
            settingsSaveTimer = setTimeout(() => {
                settingsSaveTimer = null;
                saveSettingsSilent(saveVersion);
            }, 600);
        }

        // Save settings silently (upon split change)
        async function saveSettingsSilent(saveVersion = ++settingsSaveVersion) {
            const body = {
                squat: oneRms.squat,
                bench: oneRms.bench,
                deadlift: oneRms.deadlift,
                activeSplit: oneRms.activeSplit
            };

            try {
                const res = await apiFetch("/api/workout/settings", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body)
                });
                await requireApiSuccess(res);
                const saved = await res.json();
                if (saveVersion === settingsSaveVersion) {
                    oneRms = saved;
                    persistedActiveSplit = parseInt(saved.activeSplit, 10) || 5;
                }
            } catch (err) {
                console.error("Split 설정 변경 실패", err);
                if (saveVersion === settingsSaveVersion) {
                    oneRms.activeSplit = persistedActiveSplit;
                    nextRecommendedDayId = getNextRoutineDayIdForSplit(persistedActiveSplit);
                    setActiveSplitSegmentUI();
                    updateRecommendationUI();
                    renderTwoDayProgramPanel();
                    renderSplitSelectorGrid();
                    alert("분할 설정을 저장하지 못해 이전 설정으로 되돌렸습니다. 다시 시도해주세요.");
                }
            } finally {
                if (saveVersion === settingsSaveVersion) {
                    isSavingSplitSettings = false;
                    setSettingsSaveButtonSaving(false);
                }
            }
        }
