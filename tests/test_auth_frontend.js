const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '../src/main/resources/static/index.html'), 'utf8');
const modeSource = html.slice(html.indexOf('        function setAuthMode('), html.indexOf('        function showAuthOverlay('));
const submitSource = html.slice(html.indexOf('        async function submitAuth('), html.indexOf('        async function logout('));

assert(html.includes('id="auth-switch-btn"'));
assert(html.includes('id="auth-password-confirm"'));
assert(html.includes('overflow-y: auto'));
assert(modeSource.includes('authMode = mode === "register" ? "register" : "login"'));
assert(modeSource.includes('confirmField.hidden = !isRegister'));
assert(modeSource.includes('계정이 없나요? 회원가입'));
assert(modeSource.includes('이미 계정이 있나요? 로그인'));
assert(submitSource.includes('const endpoint = isRegister ? "/api/auth/register" : "/api/auth/login"'));
assert(submitSource.includes('/^[A-Za-z]{2,32}$/'));
assert(submitSource.includes('password.length < 8 || password.length > 128'));
assert(submitSource.includes('password !== confirmPassword'));
assert(html.includes('accountStorageKey(PENDING_WORKOUT_SUBMISSIONS_KEY'));
assert(html.includes('accountStorageKey(PENDING_CARDIO_SUBMISSIONS_KEY'));
assert(html.includes('draftBelongsToOwner'));
assert(html.includes('clearActiveWorkoutDraft({ preservePending: true })'));
assert(html.includes('if (!options.preservePending) removePendingWorkoutSubmission'));

console.log('public signup mode and validation: PASS');
