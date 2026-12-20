// tests/security-modularisation.test.js
// Verification for security.js modularisation, lean facade contract, and CommonJS export parity

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

console.log('Running Mise security subsystem modularisation regression tests...');

const rootDir = path.resolve(__dirname, '..');
const securityFacadeFile = path.join(rootDir, 'security.js');
const securityDir = path.join(rootDir, 'main', 'security');

const expectedSubmodules = [
    'trustedDomains.js',
    'blockedDomains.js',
    'localDocuments.js',
    'pdfBridge.js',
    'certificatePolicy.js',
    'requestHeaders.js',
    'adblocker.js',
    'sessionHardening.js',
    'urlTracking.js'
];

const expectedFunctionExports = [
    'isValidPartitionName',
    'isPrivateSession',
    'registerPrivateSession',
    'hardenSession',
    'hardenWebviewPreferences',
    'prepareWebviewAttach',
    'setTrustedDomains',
    'normalizeTrustedDomains',
    'isTrustedDomain',
    'isUserTrustedDomain',
    'isGoogleInfraHost',
    'setBlockedDomains',
    'getBlockedDomains',
    'hasBlockedDomains',
    'normalizeBlockedDomainInput',
    'normalizeBlockedDomains',
    'isBlockedDomain',
    'isBlockedUrl',
    'applySpellcheckerLanguage',
    'sanitiseOutgoingReferer',
    'applyWebRTCPolicy',
    'clearGoogleAuthCookies',
    'clearDomainSiteData',
    'clearWorkspaceSiteData',
    'setGoogleSignInUserAgent',
    'getGoogleSignInUserAgent',
    'isGoogleSignInRequest',
    'attachNetworkHandlers',
    'mintPdfViewerUrl',
    'validatePdfAccess',
    'isSafeTabUrl',
    'sanitiseTerminalCommand',
    'reloadAdblocker',
    'initialiseAdblocker',
    'getFilterStatus',
    'getFilterRuleCount',
    'getFilterCachePath',
    'isLocalOrPrivateHost',
    'setAllowLocalCertificates',
    'getAllowLocalCertificates',
    'setTrustedCertificates',
    'getTrustedCertificates',
    'addTrustedCertificate',
    'removeTrustedCertificate',
    'isCertificateAllowed',
    'setAllowLocalDocuments',
    'getAllowLocalDocuments',
    'validateLocalDocumentPath',
    'isAllowedLocalDocumentUrl',
    'isCandidateImageUrl',
    'extractWrappedMediaUrl',
    'buildErrorPageUrl',
    'setUrlTrackingProtection',
    'getUrlTrackingProtection',
    'stripTrackingParams',
    'cleanTrackingUrl'
];

// 1. Verify existence and non-empty status of all 8 security submodules
{
    for (const file of expectedSubmodules) {
        const filePath = path.join(securityDir, file);
        assert(fs.existsSync(filePath), `main/security/${file} must exist on disk`);
        const stats = fs.statSync(filePath);
        assert(stats.size > 200, `main/security/${file} must contain implementation logic`);
    }

    console.log('✓ All 8 security submodules exist and are populated on disk');
}

// 2. Verify lean facade contract on security.js (< 100 lines, zero local functions, delegates to all 8 submodules)
{
    const content = fs.readFileSync(securityFacadeFile, 'utf8');
    const lineCount = content.trimEnd().split('\n').length;
    assert(lineCount < 100, `security.js must stay under 100 lines (currently ${lineCount})`);
    assert(!content.includes('function '), 'security.js must not declare local functions');

    for (const file of expectedSubmodules) {
        const modName = file.replace(/\.js$/, '');
        assert(
            content.includes(`./main/security/${modName}`),
            `security.js must import ./main/security/${modName}`
        );
    }

    console.log(`✓ security.js lean facade contract verified (${lineCount}/100 lines)`);
}

// 3. Verify zero circular imports back to root security.js facade
{
    for (const file of expectedSubmodules) {
        const content = fs.readFileSync(path.join(securityDir, file), 'utf8');
        assert(!content.includes('../security'), `main/security/${file} must not import ../security`);
        assert(!content.includes('../../security'), `main/security/${file} must not import ../../security`);
    }

    console.log('✓ Zero circular facade imports verified across all 8 security submodules');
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
        'security.js',
        ...expectedSubmodules.map((file) => `main/security/${file}`)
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

// 5. Runtime CommonJS API parity verification with mocked electron
{
    const secSubdirPrefix = securityDir + path.sep;
    delete require.cache[securityFacadeFile];
    for (const cachedPath of Object.keys(require.cache)) {
        if (cachedPath.startsWith(secSubdirPrefix)) {
            delete require.cache[cachedPath];
        }
    }

    const origLoad = Module._load;
    Module._load = function (request) {
        if (request === 'electron') {
            return {
                app: { getPath: () => os.tmpdir() },
                ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {} },
                session: { fromPartition: () => ({}) },
                webContents: { fromId: () => null }
            };
        }
        return origLoad.apply(this, arguments);
    };

    let securityApi;
    try {
        securityApi = require(securityFacadeFile);
    } finally {
        Module._load = origLoad;
    }

    const actualKeys = Object.keys(securityApi);
    assert.equal(actualKeys.length, 57, `Expected 57 public exports from security.js, found ${actualKeys.length}`);

    for (const name of expectedFunctionExports) {
        assert.equal(typeof securityApi[name], 'function', `security.js must export function ${name}`);
    }
    assert(
        securityApi.ALLOWED_LOCAL_DOCUMENT_EXTENSIONS instanceof Set,
        'security.js must export ALLOWED_LOCAL_DOCUMENT_EXTENSIONS as a Set'
    );
    assert.strictEqual(securityApi.decidePermission, undefined, 'Deprecated decidePermission must remain undefined');
    assert.strictEqual(
        securityApi.isPermissionTrustedRequest,
        undefined,
        'Deprecated isPermissionTrustedRequest must remain undefined'
    );

    console.log('✓ Runtime CommonJS export parity verified for all 57 exports');
}

console.log('All Mise security subsystem modularisation tests passed successfully!');
