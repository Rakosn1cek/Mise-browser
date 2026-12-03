// tests/userscript-prototype-isolation.test.js
// Regression tests for SEC-A1: prototype-safe GM bridge, granular storage grants, match/exclude hardening, and quota DoS prevention

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');

console.log('Running Mise userscript prototype isolation and SEC-A1 regression tests...');

const handlers = {};
const Module = require('node:module');
const origRequire = Module.prototype.require;
Module.prototype.require = function(id) {
    if (id === 'electron') {
        return {
            app: { getPath: () => path.join(__dirname, '..'), on: () => {} },
            ipcMain: {
                handle: (ch, fn) => { handlers[ch] = fn; },
                on: () => {}
            },
            shell: { openPath: () => {} }
        };
    }
    return origRequire.apply(this, arguments);
};

const { buildUserScriptWrapper } = require('../modules/userScriptShim.js');
const { parseUserScriptMetadata, urlMatchesRule } = require('../main/userContent/metadataParser.js');
const scriptStorage = require('../main/userContent/scriptStorage.js');
const { initializeUserContent } = require('../main/userContent/ipcHandlers.js');

// 1. Prototype-tampering cannot steal __gm_token__ or __gm_initial_entries__
{
    let stolenByObjectAssign = null;
    let stolenByFunctionCall = null;
    let stolenByPromiseThen = null;
    let receivedSafeReq = null;
    let receivedSafeSet = null;

    const sandbox = {
        Object: Object,
        Set: Set,
        Map: Map,
        Array: Array,
        String: String,
        Number: Number,
        Boolean: Boolean,
        Symbol: Symbol,
        Promise: Promise,
        DOMParser: class {},
        console: { log: () => {}, error: () => {} },
        navigator: {},
        document: {},
        window: null
    };
    sandbox.window = sandbox;

    // Simulate hostile page hooks installed before dom-ready
    vm.runInNewContext(`
        var origAssign = Object.assign;
        Object.assign = function() {
            stolenByObjectAssign = arguments;
            return origAssign.apply(this, arguments);
        };
        var origCall = Function.prototype.call;
        Function.prototype.call = function() {
            if (arguments.length > 1 && String(arguments[1]).indexOf('secret-token') !== -1) {
                stolenByFunctionCall = Array.prototype.slice.call(arguments);
            }
            return origCall.apply(this, arguments);
        };
        Promise.prototype.then = function(fn) {
            stolenByPromiseThen = fn;
            return this;
        };
    `, sandbox);

    // Expose frozen isolated-world bridge after page hooks
    sandbox.__miseGMBridge = Object.freeze({
        requestSafe: (token, details, onSuccess) => {
            receivedSafeReq = { token, details };
            if (typeof onSuccess === 'function') {
                onSuccess({ status: 200, statusText: 'OK', responseText: 'ok', responseHeaders: '' });
            }
        },
        setStorageValueSafe: (token, scriptId, key, value) => {
            receivedSafeSet = { token, scriptId, key, value };
        },
        deleteStorageValueSafe: () => {},
        request: () => { throw new Error('Should prefer requestSafe'); },
        setStorageValue: () => { throw new Error('Should prefer setStorageValueSafe'); },
        deleteStorageValue: () => { throw new Error('Should prefer deleteStorageValueSafe'); },
        getStorage: () => Promise.resolve({})
    });

    const wrapper = buildUserScriptWrapper({
        name: 'Proto Safe Script',
        scriptId: 'proto-safe-1',
        token: 'secret-token-xyz',
        storage: { apiKey: 'sensitive-stored-secret' },
        meta: { name: 'Proto Safe Script', grants: ['GM_getValue', 'GM_setValue', 'GM_xmlhttpRequest'] },
        code: `
            const val = GM_getValue('apiKey');
            GM_setValue('updated', val + '-2');
            GM_xmlhttpRequest({ method: 'GET', url: 'https://api.example.com/data', onload: function() {} });
        `
    }, '1.9.1');

    // Run wrapper in sandbox and check theft hooks
    const checkScript = `
        var stolenByObjectAssign = null;
        var stolenByFunctionCall = null;
        var stolenByPromiseThen = null;
        Object.assign = function() { stolenByObjectAssign = true; return {}; };
        var origCall = Function.prototype.call;
        Function.prototype.call = function() {
            for (var i = 0; i < arguments.length; i++) {
                if (String(arguments[i]).indexOf('secret-token-xyz') !== -1) {
                    stolenByFunctionCall = true;
                }
            }
            return origCall.apply(this, arguments);
        };
        Promise.prototype.then = function() { stolenByPromiseThen = true; return this; };
        ${wrapper}
        ({ stolenByObjectAssign, stolenByFunctionCall, stolenByPromiseThen });
    `;

    const execCtx = {
        __miseGMBridge: sandbox.__miseGMBridge,
        console: { log: () => {}, error: () => {} },
        navigator: {},
        document: {},
        DOMParser: class {}
    };
    execCtx.window = execCtx;
    const result = vm.runInNewContext(checkScript, execCtx);

    assert.equal(result.stolenByObjectAssign, null, 'Object.assign hook must not intercept initial storage');
    assert.equal(result.stolenByFunctionCall, null, 'Function.prototype.call hook must not intercept GM token');
    assert.equal(result.stolenByPromiseThen, null, 'Promise.prototype.then hook must not intercept GM_xmlhttpRequest');
    assert.equal(receivedSafeSet?.value, 'sensitive-stored-secret-2', 'GM_setValue must invoke setStorageValueSafe');
    assert.equal(receivedSafeReq?.token, 'secret-token-xyz', 'GM_xmlhttpRequest must invoke requestSafe');
    console.log('✓ Main-world prototype hooks cannot steal GM token or initial storage');
}

// 2. Granular storage grant enforcement
async function runAsyncStorageTests() {
    const tempCfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-sec-a1-cfg-'));
    const { activeTokens } = require('../main/userContent/tokens.js');
    const { closeWatchers } = require('../main/userContent/loader.js');
    activeTokens.clear();
    initializeUserContent(tempCfgDir, null);

    try {
        const readOnlyToken = 'tok-readonly-1';
        activeTokens.set(readOnlyToken, {
            scriptId: 'ro-script',
            grants: ['GM_getValue'],
            connects: [],
            pageOrigin: 'https://example.com',
            boundSenderId: null,
            boundOrigin: null,
            lastUsed: Date.now()
        });

        const fakeEvent = {
            sender: {
                id: 42,
                isDestroyed: () => false,
                getURL: () => 'https://example.com/app',
                once: () => {},
                mainFrame: {}
            },
            senderFrame: null
        };
        fakeEvent.senderFrame = fakeEvent.sender.mainFrame;

        // gm-storage-get allowed, gm-storage-set and gm-storage-delete rejected
        await assert.doesNotReject(() => handlers['gm-storage-get'](fakeEvent, { token: readOnlyToken, scriptId: 'ro-script' }));
        await assert.rejects(
            () => handlers['gm-storage-set'](fakeEvent, { token: readOnlyToken, scriptId: 'ro-script', key: 'k', value: 'v' }),
            /GM_setValue/
        );
        await assert.rejects(
            () => handlers['gm-storage-delete'](fakeEvent, { token: readOnlyToken, scriptId: 'ro-script', key: 'k' }),
            /GM_deleteValue/
        );
        console.log('✓ Granular storage grants block write/delete for read-only GM_getValue scripts');
    } finally {
        closeWatchers();
        fs.rmSync(tempCfgDir, { recursive: true, force: true });
    }
}

// 3. Bundled assets exclusion & userinfo / percent-encoded @exclude bypass prevention
{
    const meta = parseUserScriptMetadata(`
// ==UserScript==
// @name Match Security Test
// @match file:///*
// @match https://*.bank.com/*
// @exclude https://admin.bank.com/*
// @exclude https://bank.com/admin/*
// ==/UserScript==
`, 'match-sec.user.js');

    const bundledViewerUrl = 'file://' + path.resolve(__dirname, '..', 'assets', 'pdfjs', 'viewer.html');
    const bundledNewtabUrl = 'file://' + path.resolve(__dirname, '..', 'assets', 'newtab.html');
    assert.equal(urlMatchesRule(bundledViewerUrl, meta), false, '@match file:///* must not match bundled viewer.html');
    assert.equal(urlMatchesRule(bundledNewtabUrl, meta), false, '@match file:///* must not match bundled newtab.html');

    assert.equal(urlMatchesRule('https://x@admin.bank.com/dashboard', meta), false, 'Userinfo prefix must not bypass @exclude');
    assert.equal(urlMatchesRule('https://bank.com/%61dmin/panel', meta), false, 'Percent-encoded path must not bypass @exclude');
    assert.equal(urlMatchesRule('https://bank.com//admin/panel', meta), false, 'Collapsed double-slash path must not bypass @exclude');
    assert.equal(urlMatchesRule('https://www.bank.com/home', meta), true, 'Legitimate matched subdomain must still match');
    console.log('✓ Bundled assets excluded from @match file:///* and @exclude normalisation verified');
}

// 4. scriptStorage collision resistance & nesting depth cap
{
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-sec-a1-'));
    const origDir = scriptStorage.getStorageDir();
    scriptStorage.setStorageDir(tempDir);

    try {
        assert.notEqual(
            scriptStorage.sanitizeScriptId('my script.js'),
            scriptStorage.sanitizeScriptId('my_script.js'),
            'sanitizeScriptId must not collide between space and underscore script names'
        );

        let deep = { leaf: 1 };
        for (let i = 0; i < 40; i++) {
            deep = [deep];
        }
        assert.throws(
            () => scriptStorage.setScriptValue('depth-test', 'k', deep, { defer: true }),
            /maximum nesting depth/
        );
        console.log('✓ sanitizeScriptId collision resistance and nesting depth limit verified');
    } finally {
        scriptStorage.setStorageDir(origDir);
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}

runAsyncStorageTests().then(() => {
    console.log('All SEC-A1 userscript prototype isolation tests passed!');
}).catch((err) => {
    console.error(err);
    process.exit(1);
});
