const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '../src/main/resources/static/index.html'), 'utf8');

const exercises = [
    {name: '덤벨 벤치 프레스', sets: 3, baseSets: 2},
    {name: '덤벨 컬', sets: 2, baseSets: 2}
];
const checked = new Set();
let promptCount = 0;

function rowKey(exIdx, setNo) {
    return `${exIdx}-${setNo}`;
}

function makeRow(exIdx, setNo) {
    const key = rowKey(exIdx, setNo);
    const button = {classList: {add() {}, remove() {}}, setAttribute() {}};
    return {
        classList: {
            contains: value => value === 'checked' && checked.has(key),
            add: value => { if (value === 'checked') checked.add(key); },
            remove: value => { if (value === 'checked') checked.delete(key); }
        },
        querySelector: selector => selector === '.check-btn' ? button : null
    };
}

const rows = new Map();
exercises.forEach((exercise, exIdx) => {
    for (let setNo = 1; setNo <= exercise.sets; setNo++) {
        rows.set(`row-${exIdx}-${setNo}`, makeRow(exIdx, setNo));
    }
});

const ctx = {
    console,
    activeWorkoutMode: 'routine',
    document: {getElementById: id => rows.get(id) || null},
    getActiveWorkoutDayObj: () => ({exercises}),
    ensureExerciseBaseSets: exercise => exercise.baseSets,
    isBaseProgressionSet: (exercise, setNo) => setNo <= exercise.baseSets,
    startRestTimerForExercise() {},
    calculateVolume() {},
    openFinishWorkoutModal: () => { promptCount += 1; }
};
vm.createContext(ctx);

for (const name of ['allRequiredRoutineSetsCompleted', 'maybeOpenRoutineFinishPrompt', 'toggleSet']) {
    const start = html.indexOf(`        function ${name}(`);
    assert(start >= 0, name);
    vm.runInContext(html.slice(start, html.indexOf('\n        }', start) + 10), ctx);
}

// Exercise order does not matter; the prompt opens only on the final required check.
ctx.toggleSet(1, 1);
ctx.toggleSet(0, 2);
ctx.toggleSet(1, 2);
assert.equal(promptCount, 0);
ctx.toggleSet(0, 1);
assert.equal(promptCount, 1);

// Checking an optional added set after closing the prompt does not reopen it.
ctx.toggleSet(0, 3);
assert.equal(promptCount, 1);

// Unchecking never prompts; completing the required set again does.
ctx.toggleSet(1, 1);
assert.equal(promptCount, 1);
ctx.toggleSet(1, 1);
assert.equal(promptCount, 2);

// Free workouts and cardio never open the routine completion prompt.
ctx.activeWorkoutMode = 'free';
ctx.toggleSet(0, 1);
ctx.toggleSet(0, 1);
assert.equal(promptCount, 2);
ctx.activeWorkoutMode = 'cardio';
ctx.maybeOpenRoutineFinishPrompt(0, 1, true);
assert.equal(promptCount, 2);

console.log('all required routine sets open the save prompt without auto-saving: PASS');
