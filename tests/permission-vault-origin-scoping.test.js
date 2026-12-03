// tests/permission-vault-origin-scoping.test.js
// Regression tests for SEC-B3 (part 1): IPv6 normalisation, origin scoping, SAFE_BENIGN_PERMISSIONS, and pendingPrompts cap

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

console.log('Running Mise Permission Vault origin scoping SEC-B3 regression tests...');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-perm-origin-'));
const Module = require('node:module');
const origRequire = Module.prototype.require;
Module.prototype.require = function(id) {
    if (id === 'electron') {
        return {
            app: { getPath: () => tmpDir },
            session: { fromPartition: () => ({}) },
            ipcMain: { handle: () => {}, on: () => {} }
        };
    }
    return origRequire.apply(this, arguments);
};

const permissions = require('../main/permissions.js');

try {
    // 1. IPv6 normalizeDomain does not truncate at first colon
    assert.equal(permissions.normalizeDomain('[::1]'), '::1');
    assert.equal(permissions.normalizeDomain('[::ffff:1.2.3.4]:8443'), '::ffff:1.2.3.4');
    assert.notEqual(
        permissions.normalizeDomain('[::1]'),
        permissions.normalizeDomain('[::ffff:1.2.3.4]'),
        'Distinct IPv6 hosts must not collide'
    );
    assert.equal(permissions.normalizeDomain('[fe80::1]'), 'fe80::1');

    // 2. Origin scoping prevents scheme downgrade and localhost port sharing
    assert.equal(permissions.normalizePermissionOrigin('https://example.com:443/app'), 'https://example.com');
    assert.equal(permissions.normalizePermissionOrigin('http://example.com/app'), 'http://example.com');
    assert.equal(permissions.normalizePermissionOrigin('http://localhost:3000/a'), 'http://localhost:3000');
    assert.equal(permissions.normalizePermissionOrigin('http://localhost:9999/b'), 'http://localhost:9999');

    // 3. SAFE_BENIGN_PERMISSIONS no longer auto-grants privacy-sensitive capabilities
    for (const removed of ['storage-access', 'top-level-storage-access', 'persistent-storage', 'background-sync', 'periodic-background-sync', 'keyboardLock']) {
        assert.equal(permissions.SAFE_BENIGN_PERMISSIONS.has(removed), false, `${removed} must not be unconditionally auto-granted`);
    }

    // 4. Granting https://example.com must not grant http://example.com; granting localhost:3000 must not grant localhost:9999
    let reqHandler = null;
    let checkHandler = null;
    const mockSession = {
        setPermissionRequestHandler: (fn) => { reqHandler = fn; },
        setPermissionCheckHandler: (fn) => { checkHandler = fn; }
    };
    const mockWin = {
        isDestroyed: () => false,
        webContents: { send: () => {} }
    };
    permissions.resetPermissionsCacheForTesting();
    permissions.configureSessionPermissions(mockSession, {
        getMainWindow: () => mockWin,
        areNotificationsEnabled: () => true
    });

    permissions.setDomainPermission('https://example.com', 'media:video', 'allow');
    permissions.setDomainPermission('http://localhost:3000', 'geolocation', 'allow');

    assert.equal(checkHandler({ getURL: () => 'https://example.com/cam' }, 'media', 'https://example.com', { mediaTypes: ['video'] }), true);
    assert.equal(checkHandler({ getURL: () => 'http://example.com/cam' }, 'media', 'http://example.com', { mediaTypes: ['video'] }), false, 'HTTP must not inherit HTTPS grant');
    assert.equal(checkHandler({ getURL: () => 'http://localhost:3000/' }, 'geolocation', 'http://localhost:3000', {}), true);
    assert.equal(checkHandler({ getURL: () => 'http://localhost:9999/' }, 'geolocation', 'http://localhost:9999', {}), false, 'Sibling localhost port must not inherit grant');

    // Cross-origin iframe blocked in setPermissionCheckHandler
    assert.equal(
        checkHandler({ getURL: () => 'https://untrusted.evil/embed' }, 'media', 'https://example.com', { mediaTypes: ['video'] }),
        false,
        'Cross-origin top-level frame must fail closed in checkHandler'
    );

    // 5. pendingPrompts cap (MAX_PENDING_PROMPTS = 20)
    let overflowDenied = null;
    for (let i = 0; i < 25; i++) {
        let cbVal = null;
        reqHandler(
            { getURL: () => `https://flood-${i}.example` },
            'geolocation',
            (res) => { cbVal = res; },
            { requestingUrl: `https://flood-${i}.example`, isMainFrame: true }
        );
        if (i === 24) overflowDenied = cbVal;
    }
    assert.equal(overflowDenied, false, 'Prompt requests beyond MAX_PENDING_PROMPTS must immediately deny');
    permissions.resetPermissionsCacheForTesting();

    console.log('✓ IPv6 normalisation, origin scoping, benign allowlist, cross-origin checkHandler, and prompt cap verified');
    console.log('All SEC-B3 Permission Vault origin scoping tests passed!');
} finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
}
