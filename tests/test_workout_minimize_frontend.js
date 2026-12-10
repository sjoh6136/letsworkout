const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '../src/main/resources/static/index.html'), 'utf8');
const classList = () => {
    const names = new Set();
    return {
        add: name => names.add(name),
        remove: name => names.delete(name),
        toggle: (name, force) => force ? names.add(name) : names.delete(name),
        contains: name => names.has(name)
    };
};
const timerBar = {setAttribute: (name, value) => { timerBar[name] = value; }};
const minimizedLabel = {innerText: ''};
const activeTitle = {innerText: '하체 2'};
const header = {classList: classList(), querySelector: () => timerBar};
const home = {classList: classList()};
const active = {classList: classList()};
const nav = {style: {display: 'none'}};
let saved = 0;
let started = 0;
const scrolls = [];
const ctx = {
    activeWorkoutDraftCreatedAt: 1,
    activeWorkoutMode: 'routine',
    activeWorkoutDay: {id: 'Day 1'},
    activeWorkoutMinimized: false,
    activeWorkoutScrollY: 0,
    activeWorkoutBarSwipe: null,
    activeWorkoutBarClickSuppressedUntil: 0,
    document: {
        body: {classList: classList(), scrollTop: 0},
        documentElement: {scrollTop: 0},
        getElementById: id => ({
            'active-workout-header': header,
            'bottom-nav': nav,
            'home-view': home,
            'active-workout-view': active,
            'active-day-title': activeTitle,
            'minimized-workout-label': minimizedLabel
        })[id],
        querySelectorAll: () => [home, active]
    },
    window: {scrollY: 320, scrollTo: value => scrolls.push(value)},
    requestAnimationFrame: fn => fn(),
    scheduleActiveWorkoutHeaderSpaceUpdate: () => {},
    saveActiveWorkoutDraftSync: () => saved++,
    switchTab: viewId => {
        home.classList.toggle('active', viewId === 'home-view');
        active.classList.toggle('active', viewId === 'active-workout-view');
    },
    beginWorkout: () => started++
};
vm.createContext(ctx);
for (const name of ['hasActiveWorkoutSession', 'setActiveWorkoutMinimized', 'minimizeActiveWorkout',
    'restoreActiveWorkoutView', 'toggleActiveWorkoutView', 'handleActiveWorkoutBarClick',
    'handleActiveWorkoutBarPointerDown', 'handleActiveWorkoutBarPointerMove',
    'clearActiveWorkoutBarSwipe', 'startWorkout']) {
    const start = html.indexOf(`        function ${name}(`);
    assert(start >= 0, name);
    vm.runInContext(html.slice(start, html.indexOf('\n        }', start) + 10), ctx);
}

ctx.minimizeActiveWorkout();
assert.equal(ctx.activeWorkoutMinimized, true);
assert.equal(saved, 1);
assert.equal(nav.style.display, 'flex');
assert.equal(home.classList.contains('active'), true);
assert.equal(header.classList.contains('minimized'), true);
assert.equal(timerBar['aria-label'], '운동 화면으로 돌아가기');
assert.equal(minimizedLabel.innerText, '하체 2 · 운동 진행 중');

ctx.toggleActiveWorkoutView();
assert.equal(ctx.activeWorkoutMinimized, false);
assert.equal(nav.style.display, 'none');
assert.equal(active.classList.contains('active'), true);
assert.equal(scrolls.at(-1).top, 320);

ctx.minimizeActiveWorkout();
ctx.startWorkout('Day 2');
assert.equal(started, 0);
assert.equal(ctx.activeWorkoutMinimized, false);

ctx.activeWorkoutMode = 'cardio';
ctx.activeWorkoutDay = null;
ctx.minimizeActiveWorkout();
assert.equal(ctx.activeWorkoutMinimized, true);

ctx.restoreActiveWorkoutView();
const swipeTarget = {closest: () => null};
const swipeSurface = {setPointerCapture: () => {}};
ctx.handleActiveWorkoutBarPointerDown({pointerId: 7, clientX: 100, clientY: 20,
    target: swipeTarget, currentTarget: swipeSurface});
ctx.handleActiveWorkoutBarPointerMove({pointerId: 7, clientX: 104, clientY: 70,
    preventDefault: () => {}});
assert.equal(ctx.activeWorkoutMinimized, true);
ctx.handleActiveWorkoutBarClick({preventDefault: () => {}});
assert.equal(ctx.activeWorkoutMinimized, true);

assert(html.includes('body.workout-minimized .view-section.active:not(#active-workout-view)'));
assert(html.includes('onclick="event.stopPropagation(); toggleStopwatchPause()"'));
assert(html.includes('onpointermove="handleActiveWorkoutBarPointerMove(event)"'));
console.log('workout swipe minimize, timer persistence, resume, and duplicate-start guard: PASS');
