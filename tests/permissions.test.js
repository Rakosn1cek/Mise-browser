// tests/permissions.test.js
// Automated regression tests for main/permissions.js session permission handlers

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

console.log('Running Mise session permission regression tests...');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-perm-test-'));
const origHome = process.env.HOME;
process.env.HOME = tmpHome;

const origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
    if (id === 'electron') {
        return {
            app: {
                getPath: (name) => (name === 'home' ? tmpHome : tmpHome)
            },
            session: {
                fromPartition: () => ({})
            }
        };
    }
    return origRequire.apply(this, arguments);
};

const security = require('../security.js');
const {
    configureSessionPermissions,
    SAFE_BENIGN_PERMISSIONS,
    resetPermissionsCacheForTesting
} = require('../main/permissions.js');

function createMockSession({ isPrivate = false } = {}) {
    let requestHandler = null;
    let checkHandler = null;
    return {
        isPersistent: () => !isPrivate,
        setPermissionRequestHandler: (fn) => { requestHandler = fn; },
        setPermissionCheckHandler: (fn) => { checkHandler = fn; },
        request: (webContents, permission, details) => {
            let result;
            requestHandler(webContents, permission, (allowed) => { result = allowed; }, details);
            return result;
        },
        check: (webContents, permission, requestingOrigin, details) => {
            return checkHandler(webContents, permission, requestingOrigin, details);
        }
    };
}

try {
    assert.strictEqual(security.decidePermission, undefined, 'Deprecated decidePermission must be removed from security.js');
    assert.strictEqual(security.isPermissionTrustedRequest, undefined, 'Deprecated isPermissionTrustedRequest must be removed from security.js');
    resetPermissionsCacheForTesting();

    let notificationsEnabled = false;
    const promptsSent = [];
    const standardSession = createMockSession({ isPrivate: false });
    configureSessionPermissions(standardSession, {
        getMainWindow: () => ({
            isDestroyed: () => false,
            webContents: { send: (ch, payload) => promptsSent.push({ ch, payload }) }
        }),
        areNotificationsEnabled: () => notificationsEnabled
    });

    const exampleWc = { getURL: () => 'https://example.com/app' };

    // 1. Safe benign permissions are permitted without prompting
    {
        const safeSamples = [
            'fullscreen',
            'clipboard-sanitized-write',
            'pointerLock',
            'persistent-storage',
            'background-sync',
            'screen-wake-lock'
        ];
        for (const perm of safeSamples) {
            assert.strictEqual(SAFE_BENIGN_PERMISSIONS.has(perm), true);
            assert.strictEqual(
                standardSession.check(exampleWc, perm, 'https://example.com', {}),
                true,
                `Check handler must allow safe permission ${perm}`
            );
            assert.strictEqual(
                standardSession.request(exampleWc, perm, { requestingUrl: 'https://example.com/app', isMainFrame: true }),
                true,
                `Request handler must allow safe permission ${perm}`
            );
        }
        assert.strictEqual(promptsSent.length, 0, 'Safe benign permissions must not trigger interactive prompts');
        console.log('✓ Safe benign permissions granted without prompting');
    }

    // 2. Unsupported and restricted capabilities fail closed without prompting
    {
        const unsupported = ['openExternal', 'unknown-future-permission', 'arbitrary-permission-name'];
        for (const perm of unsupported) {
            assert.strictEqual(
                standardSession.check(exampleWc, perm, 'https://example.com', {}),
                false,
                `Check handler must deny unsupported permission ${perm}`
            );
            assert.strictEqual(
                standardSession.request(exampleWc, perm, { requestingUrl: 'https://example.com/app', isMainFrame: true }),
                false,
                `Request handler must fail closed for unsupported permission ${perm}`
            );
        }
        assert.strictEqual(promptsSent.length, 0, 'Unsupported permissions must not open prompts');
        console.log('✓ Unsupported and unknown permissions fail closed');
    }

    // 3. Sensitive capabilities are denied by check handler when unset in vault, and blocked in Private Profile
    {
        const sensitive = ['media', 'geolocation', 'clipboard-read', 'display-capture'];
        for (const perm of sensitive) {
            assert.strictEqual(
                standardSession.check(exampleWc, perm, 'https://example.com', {}),
                false,
                `Check handler must deny unset sensitive permission ${perm}`
            );
        }

        const privateSession = createMockSession({ isPrivate: true });
        configureSessionPermissions(privateSession, {
            getMainWindow: () => null,
            areNotificationsEnabled: () => true
        });
        for (const perm of sensitive) {
            assert.strictEqual(
                privateSession.check(exampleWc, perm, 'https://example.com', {}),
                false,
                `Private profile check handler must deny ${perm}`
            );
            assert.strictEqual(
                privateSession.request(exampleWc, perm, { requestingUrl: 'https://example.com/app', isMainFrame: true }),
                false,
                `Private profile request handler must deny ${perm}`
            );
        }
        assert.strictEqual(
            privateSession.request(exampleWc, 'fullscreen', { requestingUrl: 'https://example.com/app', isMainFrame: true }),
            true,
            'Private profile still allows safe benign UI permissions such as fullscreen'
        );
        console.log('✓ Sensitive capabilities denied when unset and locked down in Private Profile');
    }

    // 4. Cross-origin iframe permission requests fail closed without prompting
    {
        const iframeAllowed = standardSession.request(
            { getURL: () => 'https://top.example/page' },
            'geolocation',
            { requestingUrl: 'https://thirdparty.example/embed', isMainFrame: false }
        );
        assert.strictEqual(iframeAllowed, false, 'Cross-origin subframe permission request must be denied');
        assert.strictEqual(promptsSent.length, 0, 'Cross-origin subframe denial must not trigger a prompt');
        console.log('✓ Cross-origin subframe permission requests fail closed');
    }

    // 5. Notifications check handler follows areNotificationsEnabled() for unset domains
    {
        notificationsEnabled = true;
        assert.strictEqual(
            standardSession.check(exampleWc, 'notifications', 'https://example.com', {}),
            true,
            'Unset notifications check reflects enabled global notifications'
        );
        notificationsEnabled = false;
        assert.strictEqual(
            standardSession.check(exampleWc, 'notifications', 'https://example.com', {}),
            false,
            'Unset notifications check reflects muted global notifications'
        );
        console.log('✓ Notifications check handler honours global notification toggle');
    }

    console.log('All session permission regression tests passed successfully!');
} finally {
    resetPermissionsCacheForTesting();
    Module.prototype.require = origRequire;
    process.env.HOME = origHome;
    try {
        fs.rmSync(tmpHome, { recursive: true, force: true });
    } catch (_) {}
}
