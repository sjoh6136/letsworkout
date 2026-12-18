const fs = require('fs'), vm = require('vm'), assert = require('assert');
const html = fs.readFileSync(require('path').join(__dirname, '../src/main/resources/static/index.html'), 'utf8');
const keepaliveSource = html.slice(html.indexOf('        function pingWorkoutKeepAlive()'), html.indexOf('\n        }', html.indexOf('        function pingWorkoutKeepAlive()')) + 10);
assert(keepaliveSource.includes('fetch("/api/workout/keepalive"'));
assert(keepaliveSource.includes('method: "POST"'));
assert(!keepaliveSource.includes('/healthz'));
const rpeExpression = html.match(/const rpeVal = ([^;]+);/)[1];
for (const [parsedRpe, expected] of [[0,0],[NaN,0],[9,9]]) {
    assert.equal(vm.runInNewContext(rpeExpression,{parsedRpe,completed:true,targetRpe:8}),expected);
}
function load(ctx, name, async = false) {
    const start = html.indexOf(`        ${async ? 'async ' : ''}function ${name}(`);
    assert(start >= 0, name);
    vm.runInContext(html.slice(start, html.indexOf('\n        }', start) + 10), ctx);
}
async function test(kind) {
    let queue = [{submissionId:'old'}], calls = 0;
    const ctx = {console, Date, isFinishingWorkout:false, activeWorkoutDay:{},
        authUser:{username:'alice'},
        pendingWorkoutRetryInFlight:false, pendingCardioRetryInFlight:false,
        activeFinishPendingSubmissionId:null, activeCardioFinishPendingSubmissionId:null,
        PENDING_WORKOUT_BACKGROUND_RETRY_MS:15000, finishErrorMessage:()=> 'offline',
        showWorkoutSaveState:()=>{}, fetchBootstrap:async()=>{}, fetchCardioLogs:async()=>{},
        isActiveWorkoutSubmissionId:()=>false, handleWorkoutFinishSaved:()=>{}, handleRejectedWorkoutFinish:()=>false,
        schedulePendingWorkoutRetry:()=>{}, schedulePendingCardioRetry:()=>{}};
    ctx[`loadPending${kind}Submissions`] = () => JSON.parse(JSON.stringify(queue));
    ctx[`savePending${kind}Submissions`] = items => (queue = items, true);
    ctx[`submit${kind}PayloadWithRetry`] = async () => {
        calls++; queue.push({submissionId:'new'}); return {};
    };
    vm.createContext(ctx);
    ctx.currentStorageOwner=()=>ctx.authUser.username;
    load(ctx, 'reconcilePendingSubmissions');
    load(ctx, `retryPending${kind}Submissions`, true);
    await ctx[`retryPending${kind}Submissions`]();
    assert.equal(calls, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(queue)), [{submissionId:'new'}]);
    const started=[{submissionId:'x',value:1}];
    const failed=[{submissionId:'x',value:1,pendingAttempts:1}];
    assert.equal(ctx.reconcilePendingSubmissions(started, failed, []).length,0);
    assert.equal(ctx.reconcilePendingSubmissions(started, failed, [{submissionId:'x',value:2}])[0].value,2);
    assert.equal(ctx.reconcilePendingSubmissions(started, failed, started)[0].pendingAttempts,1);
    queue=[{submissionId:'account-a-1'},{submissionId:'account-a-2'}];
    calls=0;
    ctx.authUser={username:'alice'};
    ctx[`submit${kind}PayloadWithRetry`]=async()=>{ calls++; ctx.authUser={username:'bob'}; return {}; };
    await ctx[`retryPending${kind}Submissions`]();
    assert.equal(calls,1);
    assert.deepEqual(JSON.parse(JSON.stringify(queue)),[{submissionId:'account-a-2'}]);
    const storage=new Map();
    ctx.localStorage={
        setItem:(key,value)=>storage.set(key,value),
        getItem:key=>storage.get(key)||null,
        removeItem:key=>storage.delete(key)
    };
    ctx.PENDING_WORKOUT_SUBMISSIONS_KEY='workout';
    ctx.PENDING_CARDIO_SUBMISSIONS_KEY='cardio';
    ctx.authUser={username:'alice'};
    load(ctx,'currentStorageOwner');
    load(ctx,'accountStorageKey');
    load(ctx,`loadPending${kind}Submissions`);
    load(ctx, `savePending${kind}Submissions`);
    ctx[`savePending${kind}Submissions`](Array.from({length:12},(_,i)=>({submissionId:String(i)})));
    ctx.authUser={username:'bob'};
    ctx[`savePending${kind}Submissions`]([{submissionId:'bob-only'}]);
    assert.equal(ctx[`loadPending${kind}Submissions`]()[0].submissionId,'bob-only');
    ctx.authUser={username:'alice'};
    const saved=ctx[`loadPending${kind}Submissions`]();
    assert.equal(saved.length,12);
    assert.equal(saved[0].submissionId,'0');
    assert.equal(saved[0]._storageOwner,'alice');
}
function testLegacyMigration() {
    const storage=new Map();
    const ctx={console,authUser:{username:'alice'},confirm:()=>true,
        PENDING_WORKOUT_SUBMISSIONS_KEY:'workout',PENDING_CARDIO_SUBMISSIONS_KEY:'cardio',
        localStorage:{setItem:(key,value)=>storage.set(key,value),getItem:key=>storage.get(key)||null,removeItem:key=>storage.delete(key)}};
    vm.createContext(ctx);
    for(const name of ['currentStorageOwner','accountStorageKey','loadPendingWorkoutSubmissions',
        'savePendingWorkoutSubmissions','loadPendingCardioSubmissions','savePendingCardioSubmissions',
        'readLegacyPendingSubmissions','mergePendingBySubmissionId','partitionLegacyPendingSubmissions',
        'migrateLegacyPendingSubmissions']) load(ctx,name);
    storage.set('workout',JSON.stringify([
        {submissionId:'legacy-workout'},
        {submissionId:'other-owner',_storageOwner:'bob'},
        {corrupt:true}
    ]));
    storage.set('cardio',JSON.stringify([{submissionId:'legacy-cardio'}]));
    assert.equal(ctx.migrateLegacyPendingSubmissions(),true);
    assert.deepEqual(JSON.parse(storage.get('workout')).map(item=>item.submissionId||'corrupt'),['other-owner','corrupt']);
    assert.equal(storage.has('cardio'),false);
    assert.equal(ctx.loadPendingWorkoutSubmissions()[0].submissionId,'legacy-workout');
    assert.equal(ctx.loadPendingCardioSubmissions()[0].submissionId,'legacy-cardio');
    ctx.authUser={username:'bob'};
    ctx.confirm=()=>false;
    storage.set('workout',JSON.stringify([{submissionId:'unclaimed'}]));
    assert.equal(ctx.migrateLegacyPendingSubmissions(),false);
    assert.equal(storage.has('workout'),true);
    assert.deepEqual(ctx.loadPendingWorkoutSubmissions(),[]);
}
function testWorkoutSaveLock() {
    let queue=[{submissionId:'active'}], choiceShown=0;
    const enabled={disabled:false,dataset:{}}, alreadyDisabled={disabled:true,dataset:{}};
    const container={setAttribute:(key,value)=>container[key]=value,
        querySelectorAll:()=>[enabled,alreadyDisabled]};
    const overlay={classList:{add:()=>choiceShown++}};
    const finishButton={disabled:false,innerText:''};
    const ctx={isFinishingWorkout:false,activeFinishPendingSubmissionId:null,
        activeWorkoutSubmissionId:'active',activeWorkoutDay:{},activeWorkoutMode:'routine',
        loadPendingWorkoutSubmissions:()=>queue,completedWorkoutSetCount:()=>1,
        showFinishChoiceView:()=>{},showEmptyWorkoutFinishView:()=>{},
        scheduleActiveWorkoutHeaderSpaceUpdate:()=>{},
        document:{getElementById:id=>id==='workout-container'?container
            :id==='finish-workout-btn'?finishButton:overlay}};
    vm.createContext(ctx);
    for(const name of ['isActiveWorkoutSubmissionId','hasPendingActiveWorkoutSubmission',
        'workoutInteractionShouldBeLocked','setWorkoutInteractionLocked','openFinishWorkoutModal']) load(ctx,name);
    load(ctx,'setFinishButtonSaving');
    assert.equal(ctx.isActiveWorkoutSubmissionId('active'),true);
    assert.equal(ctx.hasPendingActiveWorkoutSubmission(),true);
    ctx.setWorkoutInteractionLocked();
    assert.equal(enabled.disabled,true);
    assert.equal(alreadyDisabled.disabled,true);
    ctx.setFinishButtonSaving(false);
    assert.equal(finishButton.disabled,true);
    ctx.openFinishWorkoutModal();
    assert.equal(choiceShown,0);
    queue=[];
    ctx.setWorkoutInteractionLocked();
    assert.equal(enabled.disabled,false);
    assert.equal(alreadyDisabled.disabled,true);
    ctx.setFinishButtonSaving(false);
    assert.equal(finishButton.disabled,false);
    ctx.openFinishWorkoutModal();
    assert.equal(choiceShown,1);
}
async function testActiveWorkoutRetryResolution() {
    let queue=[{submissionId:'active'}], result='';
    const ctx={console:{warn(){}},Date,authUser:{username:'alice'},isFinishingWorkout:false,
        activeWorkoutDay:{},activeWorkoutSubmissionId:'active',activeFinishPendingSubmissionId:null,
        pendingWorkoutRetryInFlight:false,PENDING_WORKOUT_RETRY_DELAY_MS:4000,
        PENDING_WORKOUT_BACKGROUND_RETRY_MS:15000,currentStorageOwner:()=> 'alice',
        loadPendingWorkoutSubmissions:()=>JSON.parse(JSON.stringify(queue)),
        savePendingWorkoutSubmissions:items=>(queue=items,true),showWorkoutSaveState:()=>{},
        schedulePendingWorkoutRetry:()=>{},finishErrorMessage:err=>err.message,
        fetchBootstrap:async()=>{},DraftManager:{load:async()=>null},clearActiveWorkoutDraft:()=>{}};
    ctx.handleWorkoutFinishSaved=(data,id)=>{result=`saved:${id}`;queue=queue.filter(item=>item.submissionId!==id);};
    ctx.handleRejectedWorkoutFinish=(err,id)=>{result=`rejected:${id}`;queue=queue.filter(item=>item.submissionId!==id);return true;};
    vm.createContext(ctx);
    for(const name of ['isActiveWorkoutSubmissionId','reconcilePendingSubmissions']) load(ctx,name);
    load(ctx,'retryPendingWorkoutSubmissions',true);
    ctx.submitWorkoutPayloadWithRetry=async()=>({});
    await ctx.retryPendingWorkoutSubmissions();
    assert.equal(result,'saved:active');
    assert.equal(queue.length,0);
    queue=[{submissionId:'active'}];result='';
    ctx.submitWorkoutPayloadWithRetry=async()=>{const err=Error('invalid');err.retryable=false;throw err;};
    await ctx.retryPendingWorkoutSubmissions();
    assert.equal(result,'rejected:active');
    assert.equal(queue.length,0);
}
(async()=>{await test('Workout'); await test('Cardio'); testLegacyMigration(); testWorkoutSaveLock();
    await testActiveWorkoutRetryResolution();
    console.log('pending queue concurrency, account isolation, active save locking, retry resolution and legacy migration: PASS');})()
    .catch(error=>{console.error(error);process.exitCode=1;});
