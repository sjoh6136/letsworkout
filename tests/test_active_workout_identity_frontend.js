const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '../src/main/resources/static/index.html'), 'utf8');
assert(html.includes('id="finish-empty-view"'));
assert(html.includes('>계속 운동</button>'));
assert(html.includes('>기록 없이 종료</button>'));
const day = {
    id: 'Day 2',
    exercises: [{
        name: '리버스 그립 랫 풀다운', sets: 1, repsRange: '5-8', rpeTarget: 8,
        replacementApplied: true, originalExercise: '랫 풀다운'
    }]
};
const row = {
    dataset: {targetWeight: '85', targetReps: '5', targetRpe: '8'},
    classList: {contains: value => value === 'checked' && rowChecked},
    querySelector: selector => ({
        '.weight-input': {value: '85'},
        '.reps-input': {value: '5'},
        '.rpe-input-field': {value: '8'}
    }[selector])
};
let submitted, queued, emptyShown = false, rowChecked = true, pendingSave = false;
const ctx = {
    console, Date,
    activeWorkoutMode: 'routine', isFinishingWorkout: false,
    activeWorkoutSplit: 2, activeWorkoutWeek: 7, activeWorkoutProgramDay: 3,
    activeWorkoutRoutineVersion: 'ver.1', activeWorkoutCycleId: 'cycle-start',
    activeWorkoutDay: day, currentDayId: day.id, activeWorkoutSubmissionId: null,
    activeWorkoutDraftCreatedAt: Date.parse('2026-12-13T01:02:03.000Z'), oneRms: {activeSplit: 5},
    routineData: {'2': [day]},
    FINISH_ACTIVE_RETRY_ATTEMPTS: 1, activeFinishPendingSubmissionId: null,
    document: {
        activeElement: {blur() {}},
        getElementById: id => id === 'row-0-1' ? row : null
    },
    parseRepsRangeFrontend: () => [5, 8],
    setSucceededFrontend: () => true,
    isAssistedMachineExercise: () => false, isBodyweightExercise: () => false,
    generateSubmissionId: () => 'submission-start',
    getLocalDateString: () => '2026-12-13',
    getProgramPosition: () => ({week: 99, programDay: 99}),
    getRoutineProgress: () => ({version: 'ver.2', activeCycleId: 'cycle-current'}),
    syncProgressionChoicesFromDom() {},
    collectProgressionChoices: () => ({
        '리버스 그립 랫 풀다운': {
            mode: 'unchanged', weight: 85, reps: 5, rpeTarget: 8
        }
    }),
    summarizeReplacementRows: () => '85kg × 5',
    formatKg: value => String(value),
    queuePendingWorkoutSubmission: payload => {
        queued = JSON.parse(JSON.stringify(payload));
        return true;
    },
    showWorkoutSaveState() {}, saveActiveWorkoutDraftSync() {},
    setFinishButtonSaving() {}, removePendingWorkoutSubmission() {},
    submitWorkoutPayloadWithRetry: async payload => {
        submitted = JSON.parse(JSON.stringify(payload));
        return {};
    },
    handleWorkoutFinishSaved() {}, handleRejectedWorkoutFinish: () => false,
    finishErrorMessage: () => 'error', schedulePendingWorkoutRetry() {},
    hasPendingActiveWorkoutSubmission: () => pendingSave,
    openFinishWorkoutModal: forceEmpty => { emptyShown = forceEmpty === true; },
    loadPendingWorkoutSubmissions: () => [], alert: message => { throw Error(message); }
};
vm.createContext(ctx);
const replacementStart = html.indexOf('        function buildReplacementHistoryPayload(');
vm.runInContext(html.slice(
    replacementStart,
    html.indexOf('\n        }', replacementStart) + 10
), ctx);
const finishStart = html.indexOf('        async function finishWorkout()');
const finishEnd = html.indexOf('        async function finishCardioWorkout()', finishStart);
vm.runInContext(html.slice(finishStart, finishEnd), ctx);

(async () => {
    pendingSave = true;
    await ctx.finishWorkout();
    assert.equal(queued, undefined);
    assert.equal(submitted, undefined);
    pendingSave = false;
    await ctx.finishWorkout();
    for (const payload of [queued, submitted]) {
        assert.equal(payload.split, 2);
        assert.equal(payload.week, 7);
        assert.equal(payload.startedAt, '2026-12-13T01:02:03.000Z');
        assert.equal(payload.routineVersion, 'ver.1');
        assert.equal(payload.cycleId, 'cycle-start');
        assert(payload.logs.every(log => log.split === 2 && log.week === 7));
        assert(payload.replacements.every(item => item.split === 2 && item.week === 7));
    }
    rowChecked = false;
    queued = undefined;
    submitted = undefined;
    await ctx.finishWorkout();
    assert.equal(queued, undefined);
    assert.equal(submitted, undefined);
    assert.equal(emptyShown, true);
    console.log('active workout split, position, version and cycle remain bound through finish and retry: PASS');
})().catch(error => { console.error(error); process.exitCode = 1; });
