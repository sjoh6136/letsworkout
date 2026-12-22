        // Calendar Engine (Generates dynamic grid)
        const monthNames = ["1월", "2월", "3월", "4월", "5월", "6월", "7월", "8월", "9월", "10월", "11월", "12월"];

        function prevMonth() {
            currentMonth--;
            if (currentMonth < 0) {
                currentMonth = 11;
                currentYear--;
            }
            renderCalendar();
        }

        function nextMonth() {
            currentMonth++;
            if (currentMonth > 11) {
                currentMonth = 0;
                currentYear++;
            }
            renderCalendar();
        }

        function getLocalDateString(date = new Date()) {
            return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        }

        function formatCardioDuration(secondsValue) {
            const totalSeconds = Math.max(0, parseInt(secondsValue, 10) || 0);
            const hours = Math.floor(totalSeconds / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            const seconds = totalSeconds % 60;
            if (hours > 0) {
                return `${hours}시간 ${minutes}분 ${seconds}초`;
            }
            if (minutes > 0) {
                return `${minutes}분 ${seconds}초`;
            }
            return `${seconds}초`;
        }

        function logsForDate(dateStr) {
            return (completedLogs || []).filter(log => log.date === dateStr);
        }

        function cardioLogsForDate(dateStr) {
            return (cardioLogs || []).filter(log => log.date === dateStr);
        }

        function goToday() {
            const today = new Date();
            const todayStr = getLocalDateString(today);
            currentYear = today.getFullYear();
            currentMonth = today.getMonth();
            renderCalendar();
            selectCalendarDay(todayStr, logsForDate(todayStr));
        }

        function renderCalendar() {
            document.getElementById("calendar-month-year").innerText = `${currentYear}년 ${monthNames[currentMonth]}`;
            
            const grid = document.getElementById("calendar-grid");
            grid.innerHTML = "";

            const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
            weekdays.forEach(day => {
                const el = document.createElement("div");
                el.className = "calendar-weekday";
                el.innerText = day;
                grid.appendChild(el);
            });

            const totalDays = new Date(currentYear, currentMonth + 1, 0).getDate();
            const startOffset = new Date(currentYear, currentMonth, 1).getDay();

            for (let i = 0; i < startOffset; i++) {
                const el = document.createElement("div");
                el.className = "calendar-day empty";
                grid.appendChild(el);
            }

            // Map completed logs to date keys
            const logsByDate = {};
            completedLogs.forEach(log => {
                if (log.date) {
                    if (!logsByDate[log.date]) {
                        logsByDate[log.date] = [];
                    }
                    logsByDate[log.date].push(log);
                }
            });

            const cardioByDate = {};
            (cardioLogs || []).forEach(log => {
                if (!log.date) return;
                if (!cardioByDate[log.date]) {
                    cardioByDate[log.date] = [];
                }
                cardioByDate[log.date].push(log);
            });

            const todayStr = getLocalDateString();

            for (let d = 1; d <= totalDays; d++) {
                const dayEl = document.createElement("div");
                dayEl.className = "calendar-day";
                
                const curDateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                dayEl.innerText = d;

                if (curDateStr === todayStr) {
                    dayEl.classList.add("today");
                }

                const hasStrengthLogs = !!logsByDate[curDateStr];
                const hasCardioLogs = !!cardioByDate[curDateStr];

                if (hasStrengthLogs || hasCardioLogs) {
                    dayEl.classList.add("worked");

                    if (hasStrengthLogs) {
                        const marker = document.createElement("div");
                        marker.className = "calendar-marker";
                        dayEl.appendChild(marker);
                    }

                    if (hasCardioLogs) {
                        const cardioMarker = document.createElement("div");
                        cardioMarker.className = `calendar-marker cardio-marker${hasStrengthLogs ? "" : " solo"}`;
                        dayEl.appendChild(cardioMarker);
                    }

                    const firstLog = hasStrengthLogs ? logsByDate[curDateStr][0] : null;
                    let labelText = "운동";
                    
                    if (firstLog) {
                        const logSplit = firstLog.split;
                        const logDayId = firstLog.day;
                        const routine = routineData[String(logSplit)];
                        let dayName = "";
                        if (parseInt(logSplit, 10) === 0) {
                            labelText = "자유";
                        } else if (routine) {
                            const dayObj = routine.find(d => d.id === logDayId);
                            if (dayObj) {
                                dayName = dayObj.name;
                            }
                        }

                        if (dayName) {
                            if (dayName.includes("등") || dayName.includes("Back")) labelText = "등";
                            else if (dayName.includes("가슴") || dayName.includes("Chest")) labelText = "가슴";
                            else if (dayName.includes("하체") || dayName.includes("Leg")) labelText = "하체";
                            else if (dayName.includes("어깨") || dayName.includes("Shoulder")) labelText = "어깨";
                            else if (dayName.includes("팔") || dayName.includes("Arm")) labelText = "팔";
                            else if (dayName.includes("상체") || dayName.includes("Upper")) labelText = "상체";
                            else if (dayName.includes("밀기") || dayName.includes("Push")) labelText = "밀기";
                            else if (dayName.includes("당기기") || dayName.includes("Pull")) labelText = "당기기";
                        }
                    } else if (hasCardioLogs) {
                        labelText = "유산소";
                    }

                    const textLabel = document.createElement("div");
                    textLabel.className = `calendar-day-label${!hasStrengthLogs && hasCardioLogs ? " cardio-only" : ""}`;
                    textLabel.innerText = labelText;
                    dayEl.appendChild(textLabel);
                }

                dayEl.onclick = () => selectCalendarDay(curDateStr, logsByDate[curDateStr]);
                grid.appendChild(dayEl);
            }
        }

        // Calendar Day selection logic
        function selectCalendarDay(dateStr, dayLogs) {
            selectedCalendarDate = dateStr;
            document.querySelectorAll(".calendar-day").forEach(el => {
                el.classList.remove("selected");
            });

            // Find clicked day cell
            const cells = document.querySelectorAll(".calendar-day:not(.empty)");
            const dayNum = parseInt(dateStr.split("-")[2]);
            cells.forEach(c => {
                if (parseInt(c.firstChild.textContent) === dayNum) {
                    c.classList.add("selected");
                }
            });

            document.getElementById("selected-date-badge").innerText = dateStr;

            const content = document.getElementById("log-details-content");
            content.innerHTML = "";
            const dayCardioLogs = cardioLogsForDate(dateStr);

            if ((!dayLogs || dayLogs.length === 0) && dayCardioLogs.length === 0) {
                content.innerHTML = '<div class="log-empty">해당 날짜에 등록된 훈련 기록이 없습니다.</div>';
                return;
            }

            const exGroups = {};
            const occurrences = {};
            (dayLogs || []).forEach(log => {
                const baseKey = JSON.stringify([log.split, log.week, log.day, log.exercise]);
                const occurrence = occurrences[baseKey] || { index: 0, lastSet: 0 };
                if (Number(log.setNo) <= occurrence.lastSet) occurrence.index += 1;
                occurrence.lastSet = Number(log.setNo);
                occurrences[baseKey] = occurrence;
                const key = `${baseKey}|${occurrence.index}`;
                if (!exGroups[key]) {
                    let dayNameString = parseInt(log.split, 10) === 0 ? "자유운동" : `Week ${log.week} ${log.day}`;
                    const routine = routineData[String(log.split)];
                    if (routine) {
                        const dayObj = routine.find(d => d.id === log.day);
                        if (dayObj) {
                            dayNameString = `Week ${log.week} ${log.day} | ${dayObj.name.split(' | ')[1] || dayObj.name}`;
                        }
                    }
                    
                    exGroups[key] = {
                        exercise: log.exercise,
                        dayName: dayNameString,
                        sets: []
                    };
                }
                exGroups[key].sets.push(log);
            });

            for (const exName in exGroups) {
                const item = document.createElement("div");
                item.className = "log-item";
                
                const group = exGroups[exName];
                let setBadgesHTML = "";
                
                group.sets.forEach(set => {
                    const isSuccess = set.status === "SUCCESS";
                    const badgeClass = isSuccess ? "log-set-badge" : "log-set-badge fail";
                    const rpeText = set.rpe > 0 ? `, RPE ${set.rpe}` : "";
                    setBadgesHTML += `
                        <button type="button" class="${badgeClass}" ${set.sheetRow && set.rowVersion ? `onclick="openSavedLogEditor(${Number(set.sheetRow)})"` : "disabled"}>
                            Set ${set.setNo}: ${set.weight}kg × ${set.reps}회${rpeText}
                        </button>
                    `;
                });

                item.innerHTML = `
                    <div class="log-ex-name">
                        <span>💪 ${escapeHtml(group.exercise)}</span>
                        <span style="font-size:11px; font-weight:400; color:var(--text-muted);">${group.dayName.split(" | ")[0] || group.dayName}</span>
                    </div>
                    <div class="log-set-list">
                        ${setBadgesHTML}
                    </div>
                `;
                content.appendChild(item);
            }

            dayCardioLogs.forEach(log => {
                const item = document.createElement("div");
                item.className = "log-item cardio-log";
                item.innerHTML = `
                    <div class="log-ex-name">
                        <span>유산소</span>
                        <span style="font-size:11px; font-weight:400; color:var(--text-muted);">${log.activity || "유산소"}</span>
                    </div>
                    <div class="log-set-list">
                        <span class="log-cardio-badge">${formatCardioDuration(log.durationSeconds)}</span>
                    </div>
                `;
                content.appendChild(item);
            });
        }
