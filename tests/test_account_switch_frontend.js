const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '../src/main/resources/static/index.html'), 'utf8');
const apiSource = html.slice(
    html.indexOf('        async function apiFetch('),
    html.indexOf('        async function readApiError(')
);

function response(status = 200, accountChanged = false) {
    return {
        status,
        headers: { get: name => name === 'X-LW-Account-Changed' && accountChanged ? '1' : null }
    };
}

async function makeContext(fetchImpl) {
    const calls = { refresh: 0, options: null };
    const ctx = {
        authUser: { username: 'alice' },
        authRequestEpoch: 1,
        authRequestController: { signal: { aborted: false } },
        currentStorageOwner() { return String(ctx.authUser?.username || '').toLowerCase(); },
        fetchWithTimeout: async (url, options) => {
            calls.options = options;
            return fetchImpl(ctx, calls);
        },
        refreshAuthContextFromServer: async () => { calls.refresh += 1; },
        handleUnauthorized: async () => false,
        RETRYABLE_STATUS_CODES: new Set(),
        delay: async () => {},
        Error
    };
    vm.createContext(ctx);
    vm.runInContext(apiSource, ctx);
    return { ctx, calls };
}

(async () => {
    {
        const { ctx, calls } = await makeContext(async () => response());
        await ctx.apiFetch('/api/workout/settings', {}, 0);
        assert.equal(calls.options.headers['X-LW-Expected-Username'], 'alice');
    }
    {
        const { ctx, calls } = await makeContext(async () => response(409, true));
        await assert.rejects(() => ctx.apiFetch('/api/workout/finish', {}, 3), /AccountChanged/);
        assert.equal(calls.refresh, 1);
    }
    {
        const { ctx } = await makeContext(async context => {
            context.authRequestEpoch += 1;
            context.authUser = { username: 'bob' };
            return response();
        });
        await assert.rejects(() => ctx.apiFetch('/api/workout/logs', {}, 0), /AccountChanged/);
    }

    assert(html.includes('function resetAccountRuntimeState()'));
    assert(html.includes('window.addEventListener("storage"'));
    assert(html.includes('announceAuthContextChange(data.user)'));
    assert(html.includes('await applyAuthStatus(status)'));
    console.log('account switch request binding, stale response rejection and tab sync: PASS');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
