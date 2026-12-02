const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '../src/main/resources/static/index.html'), 'utf8');
const resetSource = html.slice(html.indexOf('        async function resetRoutineProgress('), html.indexOf('        function resetActiveRoutineProgress('));
const versionSource = html.slice(html.indexOf('        async function setTwoDayVersion('), html.indexOf('        document.addEventListener("click"', html.indexOf('        async function setTwoDayVersion(')));

assert(resetSource.includes('const expectedUpdatedAt = String(getRoutineProgress(splitNum).updatedAt || "")'));
assert(resetSource.includes('reset: true, expectedUpdatedAt'));
assert(resetSource.includes('if (err.status === 409)'));
assert(resetSource.includes('await fetchRoutineProgressStatus()'));
assert(versionSource.includes('expectedUpdatedAt: String(previousProgram.updatedAt || "")'));
assert(versionSource.includes('if (err.status === 409)'));
assert(versionSource.includes('await fetchRoutineProgressStatus()'));

console.log('routine progress client revision forwarding: PASS');
