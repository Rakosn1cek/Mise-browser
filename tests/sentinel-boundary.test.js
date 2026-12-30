// tests/sentinel-boundary.test.js
// Verifies strict adapter boundary between Mise Browser and Mise Sentinel

'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const SENTINEL_DIR = path.join(ROOT_DIR, 'main', 'sentinel');
const ADAPTER_FILES = new Set(['index.js', 'ipc.js', 'hooks.js', 'postures.js']);
const ALLOWED_ADAPTER_TARGETS = new Set([
    'index', 'index.js',
    'ipc', 'ipc.js',
    'hooks', 'hooks.js',
    'postures', 'postures.js'
]);

function walkJsFiles(dir, results = []) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkJsFiles(fullPath, results);
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            results.push(fullPath);
        }
    }
    return results;
}

function extractRelativeRequires(source) {
    const matches = [];
    const re = /\brequire\(\s*['"](\.[^'"]+)['"]\s*\)/g;
    let m;
    while ((m = re.exec(source)) !== null) {
        matches.push(m[1]);
    }
    return matches;
}

// 1. Non-adapter files inside main/sentinel/ must never require outside main/sentinel/
const sentinelFiles = walkJsFiles(SENTINEL_DIR);
assert.ok(sentinelFiles.length > 0, 'Expected Sentinel JS files under main/sentinel/');

for (const filePath of sentinelFiles) {
    const relFromSentinel = path.relative(SENTINEL_DIR, filePath).replace(/\\/g, '/');
    if (ADAPTER_FILES.has(relFromSentinel)) continue;

    const source = fs.readFileSync(filePath, 'utf8');
    const relRequires = extractRelativeRequires(source);
    for (const spec of relRequires) {
        const resolved = path.resolve(path.dirname(filePath), spec);
        const relToSentinel = path.relative(SENTINEL_DIR, resolved);
        assert.ok(
            relToSentinel === '' || (!relToSentinel.startsWith('..') && !path.isAbsolute(relToSentinel)),
            `Sentinel engine file main/sentinel/${relFromSentinel} must not require outside main/sentinel/: "${spec}"`
        );
    }
}

// 2. Browser files outside main/sentinel/ must only require Sentinel adapter entry points
const browserFiles = [
    path.join(ROOT_DIR, 'main.js'),
    path.join(ROOT_DIR, 'security.js'),
    path.join(ROOT_DIR, 'userContent.js'),
    ...walkJsFiles(path.join(ROOT_DIR, 'main')).filter((p) => {
        const rel = path.relative(SENTINEL_DIR, p);
        return rel.startsWith('..') || path.isAbsolute(rel);
    })
];

for (const filePath of browserFiles) {
    if (!fs.existsSync(filePath)) continue;
    const source = fs.readFileSync(filePath, 'utf8');
    const relRequires = extractRelativeRequires(source);
    for (const spec of relRequires) {
        const resolved = path.resolve(path.dirname(filePath), spec);
        const relToSentinel = path.relative(SENTINEL_DIR, resolved).replace(/\\/g, '/');
        if (relToSentinel !== '' && !relToSentinel.startsWith('..') && !path.isAbsolute(relToSentinel)) {
            assert.ok(
                ALLOWED_ADAPTER_TARGETS.has(relToSentinel),
                `Browser file ${path.relative(ROOT_DIR, filePath)} must only import Sentinel adapter entry points, got "${spec}"`
            );
        }
    }
}

// 3. Facade line budget (< 150) and expected exports
const indexPath = path.join(SENTINEL_DIR, 'index.js');
const indexLines = fs.readFileSync(indexPath, 'utf8').split('\n').length;
assert.ok(indexLines < 150, `main/sentinel/index.js must stay under 150 lines (got ${indexLines})`);

const sentinelFacade = require('../main/sentinel/index');
assert.strictEqual(typeof sentinelFacade.auditUserScript, 'function', 'Facade must export auditUserScript');
assert.ok(sentinelFacade.ALLOWED_RAW_HOSTS instanceof Set, 'Facade must export ALLOWED_RAW_HOSTS');

// 4. feeds.setUserFeedDir updates getDefaultFeedSearchDirs and resets cleanly
const feeds = require('../main/sentinel/feeds');
const customDir = path.join('/tmp', 'mise-sentinel-custom-feed-dir');
feeds.setUserFeedDir(customDir);
assert.strictEqual(feeds.getDefaultFeedSearchDirs()[0], customDir, 'setUserFeedDir should set primary search dir');
feeds.setUserFeedDir('');
assert.notStrictEqual(feeds.getDefaultFeedSearchDirs()[0], customDir, 'Empty setUserFeedDir should reset custom search dir');

// 5. socialGuard.getDefaultSocialGuard configures injected credentialDeps without losing session state
const socialGuard = require('../main/sentinel/socialGuard');
const guard = socialGuard.getDefaultSocialGuard();
guard.resetState();
const allowed = guard.allowOriginForSession('https://example.org');
assert.strictEqual(allowed.allowed, true, 'Expected session origin allow to succeed');

const configuredGuard = socialGuard.getDefaultSocialGuard({
    credentialDeps: {
        isTrustedDomain: (host) => host === 'custom-trusted.test',
        getTrustedDomains: () => ['custom-trusted.test'],
        getBookmarkHosts: () => [],
        hasPriorHistoryVisit: () => true
    }
});
assert.strictEqual(configuredGuard, guard, 'getDefaultSocialGuard should reuse singleton instance');

const sessionRes = configuredGuard.evaluateCredentialForm({ origin: 'https://example.org', url: 'https://example.org/login' });
assert.strictEqual(sessionRes.status, 'allowed_session', 'Configuring singleton must preserve session allowlist state');

const trustedRes = configuredGuard.evaluateCredentialForm({
    origin: 'https://custom-trusted.test',
    url: 'https://custom-trusted.test/login',
    title: 'Sign in',
    hasPasswordField: true
});
assert.strictEqual(trustedRes.action, 'allow', 'Injected credentialDeps should take effect after initial creation');
guard.resetState();

console.log('Sentinel boundary guard tests passed.');
