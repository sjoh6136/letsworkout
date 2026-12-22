        window.addEventListener("resize", scheduleActiveWorkoutHeaderSpaceUpdate);
        window.addEventListener("orientationchange", () => {
            setTimeout(scheduleActiveWorkoutHeaderSpaceUpdate, 180);
        });
        window.addEventListener("pagehide", saveActiveWorkoutDraftSync);
        window.addEventListener("beforeunload", saveActiveWorkoutDraftSync);
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "hidden") {
                saveActiveWorkoutDraftSync();
            } else {
                schedulePendingWorkoutRetry(500);
                schedulePendingCardioRetry(500);
            }
        });
        window.addEventListener("online", () => {
            schedulePendingWorkoutRetry(500);
            schedulePendingCardioRetry(500);
        });

        // Initialize WebApp
        window.addEventListener("DOMContentLoaded", async () => {
            const status = await fetchAuthStatus();
            if (!status.authenticated) {
                showAuthOverlay(status.setupRequired);
                return;
            }
            await applyAuthStatus(status);
        });
