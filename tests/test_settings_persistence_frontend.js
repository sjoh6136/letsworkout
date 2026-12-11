const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '../src/main/resources/static/index.html'), 'utf8');
const sourceBetween = (start, end) => {
    const from = html.indexOf(start);
    const to = html.indexOf(end, from + start.length);
    assert(from >= 0, start);
    assert(to > from, end);
    return html.slice(from, to);
};
const failedResponse = () => ({
    ok: false,
    status: 503,
    json: async () => ({message: 'Google Sheets 저장 실패'}),
    text: async () => ''
});
const alerts = [];
const calls = {bootstrap: 0, gyms: 0, routine: 0, localStorage: 0, setGymState: 0};
const inputs = {
    'input-squat': {value: '155'},
    'input-bench': {value: '105'},
    'input-deadlift': {value: '175'},
    'onboard-gym-name': {value: '새 헬스장'},
    'onboard-db-interval': {value: '2'},
    'onboarding-overlay': {style: {display: 'flex'}}
};
const ctx = {
    console: {error: () => {}},
    alert: message => alerts.push(message),
    document: {
        getElementById: id => inputs[id],
        querySelectorAll: () => []
    },
    localStorage: {setItem: () => { calls.localStorage += 1; }},
    oneRms: {squat: 150, bench: 100, deadlift: 160, activeSplit: 2},
    persistedActiveSplit: 5,
    settingsSaveVersion: 1,
    settingsSaveTimer: null,
    isSavingSplitSettings: false,
    isMutatingGymSettings: false,
    isSavingSettings: false,
    isSavingGymSettings: false,
    authRequestEpoch: 1,
    setSettingsSaveButtonSaving: () => {},
    setGymSaveButtonSaving: () => {},
    setGymMutationSaving: () => {},
    apiFetch: async () => failedResponse(),
    fetchBootstrap: async () => { calls.bootstrap += 1; },
    getActiveGym: () => ({id: 'gym_default', name: '기존 헬스장'}),
    collectGymForm: () => ({name: '수정 헬스장'}),
    gyms: [{id: 'gym_default', name: '기존 헬스장'}],
    activeGymId: 'gym_default',
    setGymState: () => { calls.setGymState += 1; },
    renderGymSettingsUI: () => {},
    getGymOnboardingKey: () => 'gym_onboarded_user',
    fetchGyms: async () => { calls.gyms += 1; },
    fetchRoutine: async () => { calls.routine += 1; },
    nextRecommendedDayId: 'Day 1',
    getNextRoutineDayIdForSplit: split => `split-${split}`,
    setActiveSplitSegmentUI: () => {},
    updateRecommendationUI: () => {},
    renderTwoDayProgramPanel: () => {},
    renderSplitSelectorGrid: () => {}
};
vm.createContext(ctx);
vm.runInContext(sourceBetween('        async function readApiError(', '        function readNetworkError('), ctx);
vm.runInContext(sourceBetween('        async function saveGymSettings(', '        async function deleteActiveGym('), ctx);
vm.runInContext(sourceBetween('        async function saveOnboardingGym(', '        function startStopwatch('), ctx);
vm.runInContext(sourceBetween('        async function saveSettings()', '        function scheduleSettingsSave('), ctx);
vm.runInContext(sourceBetween('        async function saveSettingsSilent(', '        // Calendar Engine'), ctx);

(async () => {
    await ctx.saveSettings();
    assert.equal(inputs['input-squat'].value, '155');
    assert.equal(calls.bootstrap, 0);
    assert(alerts.at(-1).includes('입력값은 유지'));
    assert(!alerts.includes('SBD 기준중량이 저장되었습니다.'));

    await ctx.saveGymSettings();
    assert.equal(calls.setGymState, 0);
    assert.equal(calls.routine, 0);
    assert(alerts.at(-1).includes('입력값은 유지'));
    assert(!alerts.includes('헬스장 설정이 저장되었습니다.'));

    await ctx.saveOnboardingGym();
    assert.equal(inputs['onboarding-overlay'].style.display, 'flex');
    assert.equal(calls.gyms, 0);
    assert.equal(calls.routine, 0);
    assert.equal(calls.localStorage, 0);
    assert(alerts.at(-1).includes('입력값은 유지'));

    ctx.settingsSaveVersion = 1;
    ctx.isSavingSplitSettings = true;
    await ctx.saveSettingsSilent(1);
    assert.equal(ctx.oneRms.activeSplit, 5);
    assert.equal(ctx.nextRecommendedDayId, 'split-5');
    assert.equal(ctx.isSavingSplitSettings, false);
    assert(alerts.at(-1).includes('이전 설정으로 되돌렸습니다'));

    const selectSplitSource = sourceBetween('        function selectSplit(', '        // Fetch logs');
    assert(!selectSplitSource.includes('updateSettingsUI()'));
    assert(selectSplitSource.includes('isSavingSettings'));
    const selectGymSource = sourceBetween('        async function selectGymSetting(', '        async function addGymSetting(');
    assert(selectGymSource.includes('await requireApiSuccess(res)'));
    assert(selectGymSource.includes('activeGymId = previousGymId'));
    assert(selectGymSource.includes('isMutatingGymSettings'));
    const addGymSource = sourceBetween('        async function addGymSetting(', '        async function saveGymSettings(');
    assert(addGymSource.includes('await requireApiSuccess(res)'));
    assert(addGymSource.includes('isMutatingGymSettings'));

    console.log('durable settings failure handling and input preservation: PASS');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
