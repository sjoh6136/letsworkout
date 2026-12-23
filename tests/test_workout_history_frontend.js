const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const path = require('path');
const root = path.join(__dirname, '../src/main/resources/static');
const html = require('./frontend_source');
const editableSetBadge = html.split(/\r?\n/).find(line => line.includes('Set ${set.setNo}:'));
assert(editableSetBadge, 'saved set badge markup');
assert(!editableSetBadge.includes('수정'), 'editable set badge should not show redundant edit text');
assert(html.includes('onclick="openSavedLogEditor(${Number(set.sheetRow)})"'), 'saved set badge remains clickable');
const names = ['getRoutineProgress','getRoutineDayNumber','normalizedVersionCycles','cycleForSplitLog','getSplitLogsSinceBaseline',
    'isPerformedHistoryLog', 'baseProgressionLogs', 'nextChoiceTarget', 'isBodyweightExercise', 'uniformPerformedSession', 'clampTargetRepsFrontend', 'canonicalExerciseNameFrontend','isDumbbellExerciseName','exerciseSessions','latestExerciseSessionLogs','groupExerciseLogsBySession',
    'groupReplacementLogsByOriginal','getHistoryGroupsForExercise','replacementSessionSlotMatch','calculateExerciseRecords',
    'buildHistoryPointFromGroup','buildExerciseHistoryPoints','formatHistoryDateLabel',
    'historyScopeValue','parseHistoryScope','chooseHistoryScopeValue','historyScopeLabel',
    'summarizeSessionLogs','setSucceededFrontend','exerciseWeightMeetsTargetFrontend',
    'isAssistedMachineExercise','getExerciseEquipmentProfile','normalizeExerciseText','parseRepsRangeFrontend'];
const source = names.map(name => {
    const start=html.indexOf(`        function ${name}(`);
    assert(start>=0,name);
    const end=html.indexOf('\n        }',start);
    return html.slice(start,end+10);
}).join('\n');
const elements = {'workout-save-state':{hidden:true}};
const ctx = {oneRms:{activeSplit:2},activeWorkoutMode:'routine',completedLogs:[],replacementLogs:[],
    exerciseDefinitions:JSON.parse(fs.readFileSync(path.join(__dirname,'../data/exercise_definitions.json'),'utf8')),
    routineProgress:{'2':{version:'ver.1',nextVersion:'ver.2',baselineLogCount:0}},
    twoDayProgram:{version:'ver.1',nextVersion:'ver.2',baselineLogCount:0},
    ASSISTED_MACHINE_EXERCISES:new Set(['머신 딥스','머신 풀업']),
    formatKg:x=>String(Number(x)),roundToHalf:x=>Math.round(x*2)/2,
    document:{getElementById:id=>elements[id]},setTimeout:()=>1,clearTimeout:()=>{}};
vm.createContext(ctx);
vm.runInContext(source+'\n'+fs.readFileSync(path.join(root,'js/history-editor.js'),'utf8'),ctx);
const make=(exercise,day,weight,reps=12)=>[1,2,3].map(setNo=>({date:'2026-10-01',split:2,week:1,
    exercise,day,setNo,weight,reps,targetWeight:weight,targetReps:reps,rpe:8,status:'SUCCESS'}));
ctx.completedLogs=[...make('레그 컬','Day 1',30),...make('레그 컬','Day 3',50,8),
    ...make('싱글 레그 레그 컬','Day 1',15),...make('레그 컬','Day 1',35)];
assert.equal(ctx.buildExerciseHistoryPoints('레그 컬','Day 1').length,2);
assert.deepEqual(Array.from(ctx.buildExerciseHistoryPoints('레그 컬','Day 1'),p=>p.weight),[30,35]);
assert.equal(ctx.buildExerciseHistoryPoints('레그 컬','Day 3')[0].weight,50);
assert.equal(ctx.calculateExerciseRecords('레그 컬','Day 1').bestWeight,'35kg');
assert.equal(ctx.calculateExerciseRecords('싱글 레그 레그 컬','Day 1').bestWeight,'15kg');
ctx.completedLogs=[
    ...make('교체 운동','Day 3',20,8).map(log=>({...log,submissionId:'replace-a'})),
    ...make('교체 운동','Day 3',40,8).map(log=>({...log,submissionId:'replace-b'}))
];
ctx.replacementLogs=[
    {date:'2026-10-01',split:2,week:1,day:'Day 3',originalExercise:'원래 A',exercise:'교체 운동',
        submissionId:'replace-a',bestWeight:1,bestReps:1,summary:'legacy'},
    {date:'2026-10-01',split:2,week:1,day:'Day 3',originalExercise:'원래 B',exercise:'교체 운동',
        submissionId:'replace-b',bestWeight:2,bestReps:2,summary:'legacy'}
];
const replacementGroup=ctx.groupReplacementLogsByOriginal('원래 A','Day 3')[0];
assert.equal(replacementGroup.bestWeight,20);
assert(replacementGroup.summary.includes('20kg'));
const performed = make('검증 종목','Day 1',30,8)[0];
const unchecked = {...performed,setNo:2,weight:100,reps:12,rpe:0,status:'FAIL'};
ctx.completedLogs=[performed,unchecked];
assert.equal(ctx.calculateExerciseRecords('검증 종목','Day 1').bestWeight,'30kg');
assert.equal(ctx.buildHistoryPointFromGroup({date:performed.date,logs:[performed,unchecked]}).weight,30);
assert.equal(ctx.buildHistoryPointFromGroup({date:performed.date,logs:[unchecked]}),null);
ctx.completedLogs=[{...unchecked,rpe:8,completed:false}];
assert.equal(ctx.calculateExerciseRecords('검증 종목','Day 1').bestWeight,'-');
ctx.completedLogs=[{...unchecked,rpe:8}]; // Completed but failed progression still counts.
assert.equal(ctx.calculateExerciseRecords('검증 종목','Day 1').bestWeight,'100kg');
const ex={name:'힙 어브덕션',sets:3,repsRange:'12-15',rpeTarget:8};
ctx.completedLogs=make(ex.name,'Day 3',97.5);
assert(ctx.describeProgression(ex,'Day 3').includes('목표 1회 증가'));
const fullReason='전 세트 12회 달성 · RPE 기준 충족 → 반복 +1';
const reasonDescription=ctx.describeProgression({...ex,progressionReason:fullReason},'Day 3');
assert(reasonDescription.startsWith(fullReason));
assert.equal(reasonDescription.split(fullReason).length-1,1);
ctx.completedLogs[2].reps=5;
assert(ctx.describeProgression(ex,'Day 3').includes('3세트 목표 미달'));
assert(ctx.describeProgression(ex,'Day 1').includes('이전 기록 없음'));
ctx.completedLogs=make('머신 풀업','Day 3',40,12);
assert(ctx.describeProgression({...ex,name:'머신 풀업',repsRange:'8-12'},'Day 3').includes('보조중량 감소'));
ctx.showWorkoutSaveState('기기에 보관됨 · 서버 저장 중');
ctx.completedLogs=make('덤벨 워킹 런지','Day 3',25,10).map(log=>({...log,targetWeight:26,status:'FAIL'}));
assert(ctx.describeProgression({...ex,name:'덤벨 워킹 런지',repsRange:'10-12'},'Day 3')
    .includes('마지막 실제 중량 25kg 기준, 목표 1회 증가'));
assert.equal(elements['workout-save-state'].hidden,false);
assert(elements['workout-save-state'].textContent.includes('기기에 보관됨'));
ctx.showWorkoutSaveState('서버 저장 완료',true);
assert.equal(elements['workout-save-state'].textContent,'서버 저장 완료');

const setTwoDayProgress = (version, nextVersion, baselineLogCount, activeCycleId = '', versionCycles = []) => {
    ctx.routineProgress['2'] = {version,nextVersion,baselineLogCount,activeCycleId,versionCycles};
    ctx.twoDayProgram = {version,nextVersion,baselineLogCount,activeCycleId,versionCycles};
};
const oldBench=make('플랫 바벨 벤치프레스','Day 2',85,5).map((log,index)=>({...log,
    date:'2026-11-05',week:12,reps:index===2?4:5,targetReps:5,status:index===2?'FAIL':'SUCCESS'}));
const currentBench=make('플랫 바벨 벤치프레스','Day 2',85,6).map(log=>({...log,
    date:'2026-11-12',week:1,targetReps:6}));
ctx.completedLogs=[...oldBench,...currentBench];
setTwoDayProgress('ver.2','ver.1',oldBench.length);
const oldBenchGroups=ctx.getHistoryGroupsForExercise('플랫 바벨 벤치프레스','Day 2','ver.1');
const currentBenchGroups=ctx.getHistoryGroupsForExercise('플랫 바벨 벤치프레스','Day 2','ver.2');
assert.equal(oldBenchGroups.length,1);
assert.equal(oldBenchGroups[0].routineVersion,'ver.1');
assert.equal(currentBenchGroups.length,1);
assert.equal(currentBenchGroups[0].routineVersion,'ver.2');
assert.equal(ctx.latestExerciseSessionLogs('플랫 바벨 벤치프레스','Day 2')[0].date,'2026-11-12');
assert.equal(ctx.calculateExerciseRecords('플랫 바벨 벤치프레스','Day 2','ver.1').bestReps,'85×5');
assert.equal(ctx.calculateExerciseRecords('플랫 바벨 벤치프레스','Day 2','ver.2').bestReps,'85×6');
assert(ctx.historyScopeLabel('ver.1','Day 2').includes('ver.1 · Day 2'));

const firstV1=make('사이클 테스트','Day 2',30,8).map(log=>({...log,date:'2026-11-01'}));
const secondV1=make('사이클 테스트','Day 2',35,9).map(log=>({...log,date:'2026-11-15'}));
ctx.completedLogs=[...firstV1,...secondV1];
setTwoDayProgress('ver.1','ver.2',0,'v1-second',[
    {id:'v1-first',version:'ver.1',startLogCount:0},
    {id:'v1-second',version:'ver.1',startLogCount:3}
]);
assert.equal(ctx.exerciseSessions('사이클 테스트','Day 2','ver.1','v1-first')[0][0].weight,30);
assert.equal(ctx.latestExerciseSessionLogs('사이클 테스트','Day 2')[0].weight,35);
assert.equal(ctx.getHistoryGroupsForExercise('사이클 테스트','Day 2','ver.1').length,2);

const oldSquat=make('백 스쿼트','Day 1',100,8).map(log=>({...log,date:'2026-11-06',week:12}));
ctx.completedLogs=[...oldSquat];
setTwoDayProgress('ver.2','ver.1',oldSquat.length);
const movedGroups=ctx.getHistoryGroupsForExercise('백 스쿼트','Day 1','ver.1');
assert.equal(movedGroups.length,1);
assert.equal(ctx.getHistoryGroupsForExercise('백 스쿼트','Day 3','ver.2').length,0);
assert.equal(ctx.latestExerciseSessionLogs('백 스쿼트','Day 1').length,0);
const currentScope=ctx.historyScopeValue('ver.2','Day 3');
assert.equal(ctx.chooseHistoryScopeValue(currentScope,movedGroups),ctx.historyScopeValue('ver.1','Day 1'));

const oldWeek12={...oldSquat[0],exercise:'이전 버전',week:12,day:'Day 4'};
const currentWeek1={...oldSquat[0],exercise:'현재 버전',week:1,day:'Day 1'};
const otherSplit={...oldSquat[0],exercise:'다른 분할',split:5};
ctx.completedLogs=[otherSplit,oldWeek12,currentWeek1];
setTwoDayProgress('ver.2','ver.1',1);
assert.deepEqual(Array.from(ctx.getSplitLogsSinceBaseline(2),log=>log.exercise),['현재 버전']);

// Frontend alias lookup: the 8 approved alias pairs merge in history, grip variants stay separate.
setTwoDayProgress('ver.1','ver.2',0,'cycle-alias',[{id:'cycle-alias',version:'ver.1',startLogCount:0}]);
const aliasPairs = [
    ['바벨 로우 (Bent-over Row)', '바벨 로우'],
    ['불가리안 스플릿 스쿼트 (BSS)', '불가리안 스플릿 스쿼트'],
    ['랫 풀 다운', '랫 풀다운'],
    ['오버헤드 프레스 (OHP - 바벨)', '오버헤드 프레스 (바벨)'],
    ['백 스쿼트 (바벨)', '백 스쿼트'],
    ['레그 프레스 (머신)', '레그 프레스'],
    ['페이스 풀 (케이블)', '페이스 풀'],
    ['암 풀 다운 (케이블)', '암 풀다운'],
];
for (const [alias, canonical] of aliasPairs) {
    ctx.completedLogs = make(alias, 'Day 1', 50);
    assert.equal(ctx.canonicalExerciseNameFrontend(alias), canonical, alias);
    assert.equal(ctx.canonicalExerciseNameFrontend(canonical), canonical, canonical);
    assert.equal(ctx.latestExerciseSessionLogs(canonical, 'Day 1').length, 3, alias);
    assert.equal(ctx.latestExerciseSessionLogs(canonical, 'Day 1')[0].weight, 50, alias);
    assert.equal(ctx.latestExerciseSessionLogs(alias, 'Day 1').length, 3, canonical);
    assert.equal(ctx.getHistoryGroupsForExercise(canonical, 'Day 1').length, 1, alias);
    assert.equal(ctx.calculateExerciseRecords(canonical, 'Day 1').bestWeight, '50kg', alias);
    assert.equal(ctx.completedLogs[0].exercise, alias); // stored log names are untouched
}
// Mixed spellings of one exercise combine in a single history list.
ctx.completedLogs = [
    ...make('랫 풀 다운', 'Day 1', 45).map(log => ({...log, date: '2026-10-01'})),
    ...make('랫 풀다운', 'Day 1', 50).map(log => ({...log, date: '2026-10-08'})),
];
assert.equal(ctx.getHistoryGroupsForExercise('랫 풀다운', 'Day 1').length, 2);
assert.equal(ctx.buildExerciseHistoryPoints('랫 풀다운', 'Day 1').length, 2);
assert.equal(ctx.calculateExerciseRecords('랫 풀다운', 'Day 1').bestWeight, '50kg');
// Unlisted grip variants are never merged with the plain exercise.
for (const [variant, plain] of [
    ['랫 풀 다운 (와이드 그립)', '랫 풀다운'],
    ['와이드 그립 랫 풀다운', '랫 풀다운'],
    ['시티드 케이블 로우 (패러럴 그립)', '시티드 케이블 로우'],
]) {
    ctx.completedLogs = make(variant, 'Day 1', 40);
    assert.equal(ctx.latestExerciseSessionLogs(plain, 'Day 1').length, 0, variant);
    assert.equal(ctx.latestExerciseSessionLogs(variant, 'Day 1').length, 3, variant);
    assert.equal(ctx.getHistoryGroupsForExercise(plain, 'Day 1').length, 0, variant);
    assert.equal(ctx.getHistoryGroupsForExercise(variant, 'Day 1').length, 1, variant);
}
// Replacement slot lookup uses the same canonical alias names.
ctx.completedLogs = [...make('바벨 로우', 'Day 3', 50).map(log => ({...log, submissionId: 'sub-alias'}))];
ctx.replacementLogs = [{split: 2, week: 1, day: 'Day 3', date: '2026-10-01', exercise: '바벨 로우',
    originalExercise: '랫 풀 다운', submissionId: 'sub-alias', bestWeight: 50, bestReps: 12,
    summary: '50kg × 12'}];
assert.equal(ctx.groupReplacementLogsByOriginal('랫 풀다운', 'Day 3').length, 1);
assert.equal(ctx.replacementSessionSlotMatch(ctx.completedLogs, '랫 풀다운', '바벨 로우').match, true);
console.log('frontend alias lookup merges approved pairs and keeps grip variants separate: PASS');

console.log('version/day history isolation, exact names, baseline boundary, progression explanation, save state: PASS');
