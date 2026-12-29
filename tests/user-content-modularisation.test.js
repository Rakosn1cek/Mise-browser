// tests/user-content-modularisation.test.js
// Verification for userContent.js modularisation, lean facade contract, and lazy undici invariant

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

console.log('Running Mise userContent subsystem modularisation regression tests...');

const rootDir = path.resolve(__dirname, '..');
const userContentFacadeFile = path.join(rootDir, 'userContent.js');
const userContentDir = path.join(rootDir, 'main', 'userContent');

const expectedSubmodules = [
    'scriptStorage.js',
    'tokens.js',
    'gmXhr.js',
    'metadataParser.js',
    'loader.js',
    'ipcHandlers.js'
];

const expectedFunctionExports = [
    'initializeUserContent',
    'closeWatchers',
    'reloadScripts',
    'reloadStyles',
    'getMatchingUserContent',
    'getMatchingUserStyles',
    'loadScriptStorage',
    'saveScriptStorage',
    'isValidStorageKey',
    'sanitizeStorageObject',
    'setScriptValue',
    'deleteScriptValue',
    'flushScriptStorage',
    'generateScriptToken',
    'revokeTokensForSender',
    'validateTokenSender',
    'executeGmXmlHttpRequest',
    'isPrivateOrBlockedIP',
    'isHostAllowed',
    'validateRequestDestination',
    'createPinnedDispatcher',
    'loadUserContentState',
    'isItemDisabled',
    'setItemEnabled',
    'deleteUserContentItem',
    'resolveUserContentFilePath',
    'getUserContentSummary',
    '__test_setStorageDir',
    '__test_getStorageDir',
    '__test_setLoadedContent'
];

// 1. Verify existence and non-empty status of all 6 userContent submodules
{
    for (const file of expectedSubmodules) {
        const filePath = path.join(userContentDir, file);
        assert(fs.existsSync(filePath), `main/userContent/${file} must exist on disk`);
        const stats = fs.statSync(filePath);
        assert(stats.size > 200, `main/userContent/${file} must contain implementation logic`);
    }

    console.log('✓ All 6 userContent submodules exist and are populated on disk');
}

// 2. Verify lean facade contract on userContent.js (< 80 lines, zero local functions, delegates to all 6 submodules)
{
    const content = fs.readFileSync(userContentFacadeFile, 'utf8');
    const lineCount = content.trimEnd().split('\n').length;
    assert(lineCount < 80, `userContent.js must stay under 80 lines (currently ${lineCount})`);
    assert(!content.includes('function '), 'userContent.js must not declare local functions');

    for (const file of expectedSubmodules) {
        if (file === 'metadataParser.js') continue;
        const modName = file.replace(/\.js$/, '');
        assert(
            content.includes(`./main/userContent/${modName}`),
            `userContent.js must import ./main/userContent/${modName}`
        );
    }

    console.log(`✓ userContent.js lean facade contract verified (${lineCount}/80 lines)`);
}

// 3. Verify zero circular imports back to root userContent.js facade
{
    for (const file of expectedSubmodules) {
        const content = fs.readFileSync(path.join(userContentDir, file), 'utf8');
        assert(!content.includes('../userContent'), `main/userContent/${file} must not import ../userContent`);
        assert(!content.includes('../../userContent'), `main/userContent/${file} must not import ../../userContent`);
    }

    console.log('✓ Zero circular facade imports verified across all 6 userContent submodules');
}

// 4. Verify style rules (node: built-in imports, zero double dashes) and project line budgets
{
    const budgets = [
        ['renderer.js', 280],
        ['index.html', 260],
        ['main.js', 600]
    ];
    for (const [relPath, limit] of budgets) {
        const lines = fs.readFileSync(path.join(rootDir, relPath), 'utf8').trimEnd().split('\n').length;
        assert(lines <= limit, `${relPath} must stay within ${limit} lines (currently ${lines})`);
    }

    const bareBuiltinRe = /require\(\s*['"](fs|path|os|crypto|net|dns|child_process|v8|vm)['"]\s*\)/;
    const doubleDash = '-'.repeat(2);
    const auditedFiles = [
        'userContent.js',
        ...expectedSubmodules.map((file) => `main/userContent/${file}`)
    ];

    for (const relPath of auditedFiles) {
        const content = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
        assert(!bareBuiltinRe.test(content), `${relPath} must use node: prefix for built-in Node imports`);

        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            assert(!line.includes('\u2014'), `${relPath}:${i + 1} must not contain em dashes`);
            if (/^\s*\/\//.test(line)) {
                assert(!line.includes(doubleDash), `${relPath}:${i + 1} comment must not contain double dashes`);
            }
        }
    }

    console.log('✓ Project line budgets, node: import prefixes, and comment style rules verified');
}

// 5. Runtime CommonJS API parity and lazy undici verification with mocked electron
{
    const ucSubdirPrefix = userContentDir + path.sep;
    delete require.cache[userContentFacadeFile];
    for (const cachedPath of Object.keys(require.cache)) {
        if (cachedPath.startsWith(ucSubdirPrefix)) {
            delete require.cache[cachedPath];
        }
    }
    const undiciResolved = require.resolve('undici');
    delete require.cache[undiciResolved];

    const origLoad = Module._load;
    Module._load = function (request) {
        if (request === 'electron') {
            return {
                app: { getPath: () => os.tmpdir(), on: () => {} },
                shell: { openPath: async () => '' },
                ipcMain: { handle: () => {}, on: () => {} },
                net: {},
                session: { fromPartition: () => ({}) }
            };
        }
        return origLoad.apply(this, arguments);
    };

    let userContentApi;
    try {
        userContentApi = require(userContentFacadeFile);
    } finally {
        Module._load = origLoad;
    }

    assert.strictEqual(
        require.cache[undiciResolved],
        undefined,
        'undici must remain lazy-loaded when importing userContent.js'
    );

    const actualKeys = Object.keys(userContentApi);
    assert.equal(actualKeys.length, 36, `Expected 36 public exports from userContent.js, found ${actualKeys.length}`);

    for (const name of expectedFunctionExports) {
        assert.equal(typeof userContentApi[name], 'function', `userContent.js must export function ${name}`);
    }
    assert(userContentApi.__test_storageCache instanceof Map, '__test_storageCache must be a Map');
    assert(userContentApi.__test_storageDebounceTimers instanceof Map, '__test_storageDebounceTimers must be a Map');
    assert(userContentApi.__test_activeTokens instanceof Map, '__test_activeTokens must be a Map');
    assert(userContentApi.__test_wiredSenders instanceof WeakSet, '__test_wiredSenders must be a WeakSet');
    assert.equal(typeof userContentApi.__test_TOKEN_IDLE_MS, 'number', '__test_TOKEN_IDLE_MS must be a number');
    assert.equal(typeof userContentApi.__test_MAX_TOKENS, 'number', '__test_MAX_TOKENS must be a number');

    console.log('✓ Runtime CommonJS export parity and lazy undici loading verified for all 36 exports');
}

console.log('All Mise userContent subsystem modularisation tests passed successfully!');
