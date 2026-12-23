const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const path = require('path');
const html = require('./frontend_source');

const names = [
    'parseRepsRangeFrontend', 'clampTargetRepsFrontend', 'canonicalExerciseNameFrontend',
    'isDumbbellIsolationExerciseFrontend', 'progressionRepCeilingFrontend',
    'normalizeExerciseText', 'getExerciseEquipmentProfile', 'isDumbbellExerciseName',
    'isBarbellExerciseName', 'isAssistedMachineExercise', 'isBodyweightExercise',
    'exerciseWeightMeetsTargetFrontend', 'getExerciseIncrementFrontend', 'getProgressedWeightFrontend',
    'roundToStep', 'resolveEquipmentWeightFrontend', 'getTargetWeightForExercise',
    'originalProgressionBasis', 'paintProgressionChoice', 'progressionSetNumber', 'isBaseProgressionSet',
    'hasCheckedBaseProgressionSet', 'refreshProgressionChoiceLock', 'recordProgressionEdit',
    'collectProgressionChoices', 'baseProgressionLogs', 'nextChoiceTarget',
    'buildReplacementExercise', 'createSetRow', 'setSucceededFrontend', 'uniformPerformedSession',
    'summarizeSessionLogs', 'formatProgressionReturnNote', 'toggleSet',
];
const functions = names.map(name => {
    const start = html.indexOf(`        function ${name}(`);
    assert(start >= 0, name);
    const end = html.indexOf('\n        }', start);
    return html.slice(start, end + '\n        }'.length);
}).join('\n');

const gym = { dumbbellInterval: 2, availablePlates: [2.5, 5], barbellWeight: 20 };
const definitionJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/exercise_definitions.json'), 'utf8'));
const rows = {};
const painted = {};
const choiceEl = {hidden: true, querySelector: selector => selector === '.progression-switch'
    ? {setAttribute: (key, value) => { painted[key] = value; }}
    : {set textContent(value) { painted.basis = value; }}};
const ctx = {
    exerciseDefinitions: definitionJson,
    getActiveGym: () => gym,
    ASSISTED_MACHINE_EXERCISES: new Set(['머신 딥스', '머신 풀업']),
    oneRms: { activeSplit: 2 },
    routineData: {},
    replacementLogs: [],
    currentDayId: 'Day 3',
    activeWorkoutMode: 'routine',
    activeWorkoutSplit: 2,
    activeWorkoutRoutineVersion: '',
    activeWorkoutCycleId: '',
    activeWorkoutDay: { exercises: [] },
    getActiveWorkoutDayObj: () => ctx.activeWorkoutDay,
    getRoutineProgress: () => ({version: 'ver.1', nextVersion: 'ver.2', baselineLogCount: 0}),
    findExerciseTemplate: (name, ex) => ({...ex, name}),
    latestExerciseSessionLogs: () => ctx.logs,
    formatKg: value => {
        const num = parseFloat(value) || 0;
        return Number.isInteger(num) ? String(num) : String(num).replace(/\.0$/, '');
    },
    formatPreviousCell: () => '-',
    formatIntensityCell: () => '-',
    setSwipeDeleteState: () => {},
    bindSetSwipeDelete: () => {},
    calculateVolume: () => {},
    scheduleActiveWorkoutDraftSave: () => {},
    ensureExerciseBaseSets: ex => parseInt(ex.baseSets || ex.sets) || 3,
    startRestTimerForExercise: () => {},
    maybeOpenRoutineFinishPrompt: () => {},
    document: {
        createElement: () => ({ dataset: {}, children: [], appendChild(el) { this.children.push(el); } }),
        getElementById: id => id === 'progression-choice-0' ? choiceEl : rows[id],
        querySelector: () => null,
    },
};
vm.createContext(ctx);
vm.runInContext(functions, ctx);
const describeStart = html.indexOf('function describeProgression(');
vm.runInContext(html.slice(describeStart, html.indexOf('\n}', describeStart) + 2), ctx);

const makeLogs = (name, weight, reps, targetWeight = weight, targetReps = reps) =>
    [1, 2, 3].map(setNo => ({exercise: name, setNo, weight, targetWeight, reps, targetReps,
        rpe: 8, status: 'SUCCESS', completed: true}));

// Extended rep ceilings mirror the backend tiers.
const side = {name: '덤벨 사이드 레터럴 레이즈', sets: 3, repsRange: '10-12', rpeTarget: 8};
assert.equal(ctx.progressionRepCeilingFrontend(side.name, 2, 10, 12), 18);   // 2 -> 4kg (+100%) => +6
assert.equal(ctx.progressionRepCeilingFrontend('덤벨 컬', 8, 10, 12), 15);    // 8 -> 10kg (+25%) => +3
assert.equal(ctx.progressionRepCeilingFrontend('덤벨 컬', 10, 10, 12), 15);   // 10 -> 12kg (+20%) => +3
assert.equal(ctx.progressionRepCeilingFrontend('덤벨 컬', 20, 10, 12), 12);   // 20 -> 22kg (+10%) => none
assert.equal(ctx.progressionRepCeilingFrontend('덤벨 벤치프레스', 2, 8, 12), 12); // compound not guarded
assert.equal(ctx.progressionRepCeilingFrontend('머신 풀업', 0, 8, 12), 15);   // 0kg assistance floor => +3
assert.equal(ctx.progressionRepCeilingFrontend('머신 풀업', 40, 8, 12), 12);
gym.dumbbellInterval = 2.5;
assert.equal(ctx.progressionRepCeilingFrontend('덤벨 컬', 7.5, 10, 12), 18);  // 7.5 -> 10kg (+33%) => +6
gym.dumbbellInterval = 2;

// Frontend local recompute (replacement exercise) runs the whole 2kg -> 4kg cycle.
const sideSteps = [[2, 12], [2, 13], [2, 14], [2, 15], [2, 16], [2, 17], [2, 18], [4, 10]];
for (let i = 0; i < sideSteps.length - 1; i++) {
    const [weight, reps] = sideSteps[i];
    ctx.logs = makeLogs(side.name, weight, reps);
    const next = ctx.buildReplacementExercise(side.name, side);
    assert.equal(next.targetWeight, sideSteps[i + 1][0], `step ${i} weight`);
    assert.equal(next.targetReps, sideSteps[i + 1][1], `step ${i} reps`);
}
// The set row keeps the extended target (13) instead of clamping back to the range top (12).
ctx.logs = makeLogs(side.name, 2, 12);
let target = ctx.buildReplacementExercise(side.name, side);
assert.equal(target.targetReps, 13);
let row = ctx.createSetRow(target, 0, 1).children[1];
assert.equal(row.dataset.targetReps, 13);
assert(row.innerHTML.includes('reps-input" value="13"'));
assert.equal(target.progressionSets[0].targetReps, 13);

// Explicit choice path (nextChoiceTarget) advances through the extended ceiling too.
for (const [reps, wantWeight, wantReps] of [[12, 2, 13], [13, 2, 14], [14, 2, 15], [15, 2, 16],
    [16, 2, 17], [17, 2, 18], [18, 4, 10]]) {
    const choice = {mode: 'on', weight: 2, reps, originalWeight: 2, originalReps: 12,
        requiredSets: 3, rpeTarget: 8};
    const logs = [1, 2, 3].map(setNo => ({setNo, weight: 2, reps, rpe: 8, completed: true,
        progressionChoice: {...choice}}));
    const next = ctx.nextChoiceTarget(side, logs);
    assert.equal(next.weight, wantWeight, `choice ${reps} weight`);
    assert.equal(next.reps, wantReps, `choice ${reps} reps`);
    assert.equal(next.success, true, `choice ${reps} success`);
}
const overChoice = {mode: 'on', weight: 2, reps: 19, originalWeight: 2, originalReps: 18,
    requiredSets: 3, rpeTarget: 8};
const overTarget = ctx.nextChoiceTarget(side, [1, 2, 3].map(setNo => ({setNo, weight: 2, reps: 19,
    rpe: 8, completed: true, progressionChoice: {...overChoice}})));
assert.equal(overTarget.reps, 18);
assert.equal(overTarget.success, false);

// Basis, collect and edit keep the extended target reps (13) for the choice payload.
const activeSide = {name: side.name, sets: 3, repsRange: '10-12', rpeTarget: 8,
    targetWeight: 2, targetReps: 13};
ctx.activeWorkoutDay = {exercises: [activeSide]};
assert.deepEqual(ctx.originalProgressionBasis(activeSide), {originalWeight: 2, originalReps: 13});
assert.equal(ctx.collectProgressionChoices({exercises: [activeSide]})[side.name].reps, 13);
assert.equal(ctx.collectProgressionChoices({exercises: [activeSide]})[side.name].weight, 2);
ctx.document.querySelector = () => null;
ctx.recordProgressionEdit(0, 'reps', {value: '14'},
    {querySelector: s => ({value: String(s === '.weight-input' ? 2 : 14)})}, 1);
assert.equal(activeSide.progressionSelection.reps, 14);
assert.equal(activeSide.progressionSelection.mode, 'on');
ctx.recordProgressionEdit(0, 'reps', {value: '20'},
    {querySelector: s => ({value: String(s === '.weight-input' ? 2 : 20)})}, 1);
assert.equal(activeSide.progressionSelection.reps, 18);
assert.equal(painted.basis, '새 기준 2kg × 18회');
console.log('dumbbell isolation extended ceiling across set rows, basis, edits and choice cycle: PASS');

// 0kg assisted machine: extend reps, then hold the extended ceiling instead of dropping to min reps.
const dip = {name: '머신 딥스', sets: 3, repsRange: '8-12', rpeTarget: 8};
for (const [reps, wantReps] of [[12, 13], [13, 14], [14, 15], [15, 15]]) {
    ctx.logs = makeLogs(dip.name, 0, reps);
    const next = ctx.buildReplacementExercise(dip.name, dip);
    assert.equal(next.targetWeight, 0);
    assert.equal(next.targetReps, wantReps, `0kg dip ${reps} reps`);
}
for (const [reps, wantReps] of [[12, 13], [14, 15], [15, 15]]) {
    const choice = {mode: 'on', weight: 0, reps, originalWeight: 0, originalReps: 12,
        requiredSets: 3, rpeTarget: 8};
    const logs = [1, 2, 3].map(setNo => ({setNo, weight: 0, reps, rpe: 8, completed: true,
        progressionChoice: {...choice}}));
    const next = ctx.nextChoiceTarget(dip, logs);
    assert.equal(next.weight, 0);
    assert.equal(next.reps, wantReps, `0kg dip choice ${reps} reps`);
}
ctx.logs = makeLogs(dip.name, 0, 15);
const dipDescription = ctx.describeProgression(dip, 'Day 3');
assert(dipDescription.includes('보조 0kg 하한 → 반복 상한 15회 유지'));
assert(!dipDescription.includes('목표 1회 증가'));
console.log('assisted machine 0kg ceiling on replacement, choice and description: PASS');

// Full progressionReason is shown once in the history/detail description.
const fullReason = '14일 공백 → 복귀 첫 세션은 이전 무게 유지 또는 이전 중량의 90% 제안(70kg) · '
    + '전 세트 12회 달성 · RPE 기준 충족 → 증량 80→85kg';
ctx.logs = makeLogs(dip.name, 0, 12);
const described = ctx.describeProgression({...dip, progressionReason: fullReason}, 'Day 3');
assert(described.startsWith(fullReason));
assert.equal(described.split(fullReason).length - 1, 1);
console.log('full progressionReason in history description: PASS');

// Exercise card shows a short return suggestion only for 14+ day gaps, once per exercise (not per set).
assert.equal(ctx.formatProgressionReturnNote({name: '플랫 바벨 벤치프레스'}), '');
assert.equal(ctx.formatProgressionReturnNote({name: '플랫 바벨 벤치프레스', progressionGapDays: 13,
    progressionReturnSuggestion: {gapDays: 13, suggestedWeight: 70}}), '');
assert.equal(ctx.formatProgressionReturnNote({name: '플랫 바벨 벤치프레스', progressionGapDays: 14,
    progressionReturnSuggestion: {gapDays: 14, suggestedWeight: 70}}),
    '14일 공백 · 복귀 첫 세션은 이전 중량 유지 또는 이전 중량의 90% 제안(70kg)');
assert.equal(ctx.formatProgressionReturnNote({name: '머신 풀업', progressionGapDays: 15,
    progressionReturnSuggestion: {gapDays: 15, suggestedWeight: 44}}),
    '15일 공백 · 복귀 첫 세션은 이전 보조중량 유지 또는 보조중량 10% 증가 제안(44kg)');
assert.equal(ctx.formatProgressionReturnNote({name: '머신 풀업', progressionGapDays: 14,
    progressionReturnSuggestion: {gapDays: 14, suggestedWeight: 0, message: '14일 공백'}}),
    '14일 공백 · 복귀 시 사용할 보조중량을 직접 추가해 시작하세요.');
assert.equal(ctx.formatProgressionReturnNote({name: '머신 딥스', progressionGapDays: 15,
    progressionReturnSuggestion: {gapDays: 15, suggestedWeight: 0}}),
    '15일 공백 · 복귀 시 사용할 보조중량을 직접 추가해 시작하세요.');
assert(html.includes('class="progression-return-note"'));
const cardStart = html.indexOf('        function createExerciseCard(');
const cardSource = html.slice(cardStart, html.indexOf('\n        }', cardStart));
assert.equal(cardSource.split('formatProgressionReturnNote(ex)').length - 1, 1);
assert(html.includes('        function formatProgressionReturnNote(ex) {'));
assert(!cardSource.includes('progressionReason'));
const setRowStart = html.indexOf('        function createSetRow(');
const setRowSource = html.slice(setRowStart, html.indexOf('\n        }', setRowStart));
assert(!setRowSource.includes('progressionReason'));
assert(setRowSource.includes('progressionRepCeilingFrontend'));
console.log('return suggestion note only on 14+ day gap and no per-set duplication: PASS');

// Locked choice after a completed set: changing the weight re-computes the extended rep ceiling
// at the new weight and clamps reps before saving. 12kg x 15 -> check set -> 14kg -> 14kg x 12.
ctx.activeWorkoutMode = 'routine';
const checkedSets = new Set();
const lockRow = n => ({id: `row-0-${n}`, dataset: {},
    classList: {contains: flag => flag === 'checked' && checkedSets.has(n),
        add: flag => { if (flag === 'checked') checkedSets.add(n); },
        remove: flag => { if (flag === 'checked') checkedSets.delete(n); }},
    querySelector: selector => selector === '.check-btn'
        ? {classList: {add: () => {}, remove: () => {}}, setAttribute: () => {}} : null});
for (const n of [1, 2, 3]) rows[`row-0-${n}`] = lockRow(n);
ctx.document.querySelector = () => null;
let curl = {name: '덤벨 컬', sets: 3, repsRange: '10-12', rpeTarget: 8,
    targetWeight: 12, targetReps: 15,
    progressionSelection: {originalWeight: 12, originalReps: 15, weight: 12, reps: 15,
        mode: 'on', locked: false, manualLocked: false, sourceSetNo: 1}};
ctx.activeWorkoutDay = {exercises: [curl]};
ctx.toggleSet(0, 1);
assert.equal(curl.progressionSelection.locked, true);
const curlWeightRow = {id: 'row-0-2',
    querySelector: s => ({value: String(s === '.weight-input' ? 14 : 15)})};
ctx.recordProgressionEdit(0, 'weight', {value: '14'}, curlWeightRow, 2);
assert.equal(curl.progressionSelection.locked, true);
assert.equal(curl.progressionSelection.weight, 14);
assert.equal(curl.progressionSelection.reps, 12);
assert.equal(curl.progressionSelection.mode, 'on');
assert.equal(painted.basis, '새 기준 14kg × 12회');
const lockedChoice = ctx.collectProgressionChoices({exercises: [curl]})['덤벨 컬'];
assert.equal(lockedChoice.weight, 14);
assert.equal(lockedChoice.reps, 12);
// A weight whose ceiling still allows the baseline keeps the reps baseline.
curl.progressionSelection.reps = 15;
curl.progressionSelection.weight = 12;
const keepRow = {id: 'row-0-2',
    querySelector: s => ({value: String(s === '.weight-input' ? 10 : 15)})};
ctx.recordProgressionEdit(0, 'weight', {value: '10'}, keepRow, 2);
assert.equal(curl.progressionSelection.weight, 10);
assert.equal(curl.progressionSelection.reps, 15);
assert.equal(painted.basis, '새 기준 10kg × 15회');
console.log('locked weight change re-clamps reps to new extended ceiling: PASS');

// 0kg assisted machine: adding assistance (0 -> 5kg) also re-clamps to the 8-12 ceiling.
assert.equal(ctx.progressionRepCeilingFrontend('머신 풀업', 0, 8, 12), 15);
assert.equal(ctx.progressionRepCeilingFrontend('머신 풀업', 5, 8, 12), 12);
checkedSets.clear();
for (const n of [1, 2, 3]) rows[`row-0-${n}`] = lockRow(n);
let pullup = {name: '머신 풀업', sets: 3, repsRange: '8-12', rpeTarget: 8,
    targetWeight: 0, targetReps: 15,
    progressionSelection: {originalWeight: 0, originalReps: 15, weight: 0, reps: 15,
        mode: 'on', locked: false, manualLocked: false, sourceSetNo: 1}};
ctx.activeWorkoutDay = {exercises: [pullup]};
ctx.toggleSet(0, 1);
assert.equal(pullup.progressionSelection.locked, true);
const assistRow = {id: 'row-0-2',
    querySelector: s => ({value: String(s === '.weight-input' ? 5 : 15)})};
ctx.recordProgressionEdit(0, 'weight', {value: '5'}, assistRow, 2);
assert.equal(pullup.progressionSelection.locked, true);
assert.equal(pullup.progressionSelection.weight, 5);
assert.equal(pullup.progressionSelection.reps, 12);
assert.equal(painted.basis, '새 기준 5kg × 12회');
const assistedChoice = ctx.collectProgressionChoices({exercises: [pullup]})['머신 풀업'];
assert.equal(assistedChoice.weight, 5);
assert.equal(assistedChoice.reps, 12);
console.log('locked 0kg assisted weight increase re-clamps reps: PASS');

console.log('progressive overload frontend extended ceiling, 0kg floor and UI notes: ALL PASS');
