const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '../src/main/resources/static/index.html'), 'utf8');
const resetSource = html.slice(html.indexOf('        async function resetRoutineProgress('), html.indexOf('        function resetActiveRoutineProgress('));
const versionSource = html.slice(html.indexOf('        async function setTwoDayVersion('), html.indexOf('        document.addEventListener("click"', html.indexOf('        async function setTwoDayVersion(')));

assert(resetSource.includes('const expectedUpdatedAt = String(getRoutineProgress(splitNum).updatedAt || "")'));
assert(resetSource.includes('reset: true, expectedUpdatedAt'));
assert(resetSource.includes('if (err.status === 409)'));
assert(resetSource.includes('await fetchRoutineProgressStatus()'));
assert(resetSource.includes('if (refreshed)'));
assert(versionSource.includes('expectedUpdatedAt: String(previousProgram.updatedAt || "")'));
assert(versionSource.includes('if (err.status === 409)'));
assert(versionSource.includes('await fetchRoutineProgressStatus()'));
assert(versionSource.includes('if (isChangingTwoDayVersion'));
assert(versionSource.indexOf('restorePreviousProgram();') < versionSource.indexOf('if (err.status === 409)'));

const helperStart = html.indexOf('        function routineProgressRevision(');
const helperEnd = html.indexOf('        function getSplitLogsSinceBaseline(', helperStart);
assert(helperStart >= 0 && helperEnd > helperStart);
const ctx = {
    console,
    routineProgress: {
        '2': {split: 2, version: 'ver.1', updatedAt: 'rev-1', week: 1},
        '5': {split: 5, updatedAt: 'five-1', week: 1}
    },
    twoDayProgram: {version: 'ver.1', updatedAt: 'rev-1'},
    routineProgressRequestCounter: 0,
    routineProgressMutationBarrier: {},
    routineProgressAppliedRequest: {},
    routineStatusAppliedRequest: {},
    routineProgressLoaded: true,
    oneRms: {activeSplit: 2}
};
vm.createContext(ctx);
vm.runInContext(html.slice(helperStart, helperEnd), ctx);

const staleGet = ctx.beginRoutineProgressRequest();
const mutation = ctx.beginRoutineProgressRequest([2]);
ctx.routineProgress['2'] = {...ctx.routineProgress['2'], version: 'ver.2'};
ctx.twoDayProgram = {...ctx.twoDayProgram, version: 'ver.2'};
ctx.applyRoutineProgressPayload({progress: {'2': {split: 2, version: 'ver.1', updatedAt: 'rev-1'}}},
    {requestContext: staleGet, statusSplit: 2});
assert.equal(ctx.routineProgress['2'].version, 'ver.2');
ctx.applyRoutineProgressPayload({progress: {'2': {split: 2, version: 'ver.2', updatedAt: 'rev-2'}}},
    {requestContext: mutation, statusSplit: 2});
ctx.finishRoutineProgressMutation(mutation);
assert.equal(ctx.routineProgress['2'].updatedAt, 'rev-2');

const older = ctx.beginRoutineProgressRequest();
const newer = ctx.beginRoutineProgressRequest();
ctx.applyRoutineProgressPayload({progress: {'2': {split: 2, version: 'ver.1', updatedAt: 'rev-3'}}},
    {requestContext: newer, statusSplit: 2});
ctx.applyRoutineProgressPayload({progress: {'2': {split: 2, version: 'ver.2', updatedAt: 'rev-2'}}},
    {requestContext: older, statusSplit: 2});
assert.equal(ctx.routineProgress['2'].updatedAt, 'rev-3');
assert.equal(ctx.routineProgress['2'].version, 'ver.1');

const olderSameRevision = ctx.beginRoutineProgressRequest();
const newerSameRevision = ctx.beginRoutineProgressRequest();
ctx.applyRoutineProgressPayload({routineProgress: {'2': {split: 2, updatedAt: 'rev-3'}},
    status: {week: 8, programDay: 1, nextRecommendedDay: 'Day 1'}},
    {requestContext: newerSameRevision, statusSplit: 2});
ctx.applyRoutineProgressPayload({routineProgress: {'2': {split: 2, updatedAt: 'rev-3'}},
    status: {week: 7, programDay: 2, nextRecommendedDay: 'Day 2'}},
    {requestContext: olderSameRevision, statusSplit: 2});
assert.equal(ctx.routineProgress['2'].week, 8);

ctx.routineProgress['2'] = {split: 2, version: 'ver.1', updatedAt: 'rev-3', week: 8};
ctx.twoDayProgram = {...ctx.routineProgress['2']};
const authoritativeProgress = ctx.beginRoutineProgressRequest();
const statusOnly = ctx.beginRoutineProgressRequest();
ctx.applyRoutineProgressPayload({routineProgress: {'2': {split: 2, version: 'ver.2', updatedAt: 'rev-4'}},
    nextRecommendedDay: 'Day 2', week: 9, programDay: 2},
    {requestContext: statusOnly, statusSplit: 2, applyProgress: false});
assert.equal(ctx.routineProgress['2'].version, 'ver.1');
assert.equal(ctx.routineProgress['2'].week, 9);
ctx.applyRoutineProgressPayload({progress: {'2': {split: 2, version: 'ver.2', updatedAt: 'rev-4',
    week: 7, programDay: 1, nextRecommendedDay: 'Day 1'}},
    twoDayProgram: {split: 2, version: 'ver.2', updatedAt: 'rev-4', week: 7, programDay: 1}},
    {requestContext: authoritativeProgress, statusSplit: 2});
assert.equal(ctx.routineProgress['2'].version, 'ver.2');
assert.equal(ctx.routineProgress['2'].updatedAt, 'rev-4');
assert.equal(ctx.routineProgress['2'].week, 9);

const statusRequest = ctx.beginRoutineProgressRequest();
ctx.oneRms.activeSplit = 5;
ctx.applyRoutineProgressPayload({
    routineProgress: {'2': {split: 2, version: 'ver.1', updatedAt: 'rev-3'}},
    status: {week: 7, programDay: 2, nextRecommendedDay: 'Day 2'}
}, {requestContext: statusRequest, statusSplit: 2});
assert.equal(ctx.routineProgress['2'].week, 7);
assert.equal(ctx.routineProgress['5'].week, 1);
assert(html.includes('(parseInt(oneRms.activeSplit, 10) || 5) === statusSplit'));

console.log('routine progress request ordering, split routing and conflict recovery: PASS');
