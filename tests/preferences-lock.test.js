// tests/preferences-lock.test.js
// Automated unit tests for Layer 2 local password-lockable Preferences

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-prefs-lock-test-'));

const origLoad = Module._load;
Module._load = function (request) {
    if (request === 'electron') {
        return {
            app: {
                getPath: () => tmpDir,
                relaunch: () => {},
                quit: () => {}
            },
            ipcMain: {
                handle: () => {},
                on: () => {}
            },
            dialog: {
                showMessageBox: async () => ({ response: 0 })
            },
            session: {
                fromPartition: () => ({})
            },
            webContents: {
                fromId: () => null
            }
        };
    }
    return origLoad.apply(this, arguments);
};

const policy = require('../main/policy.js');
const preferencesLock = require('../main/preferencesLock.js');
const config = require('../main/config.js');
const permissions = require('../main/permissions.js');
const { registerSecurityIpc } = require('../main/systemIpc/securityIpc.js');

console.log('Running Mise preferences lock unit tests...');

const lockPath = path.join(tmpDir, 'preferences-lock.json');
preferencesLock.setLockPathForTesting(lockPath);
policy.setPolicyPathForTesting(path.join(tmpDir, 'absent-policies.json'));
config.resetConfigCacheForTesting();

async function runTests() {
    // 1. scryptSync hashing, 0o600 permissions, no plaintext password stored, timingSafeEqual verification
    {
        const setupRes = preferencesLock.setupLock({
            password: 'CorrectHorseBattery99',
            sections: { privacy: true, permissions: true },
            idleTimeoutMinutes: 15
        });
        assert.equal(setupRes.success, true);
        assert.equal(setupRes.status.enabled, true);
        assert.equal(setupRes.status.unlocked, false);

        const rawText = fs.readFileSync(lockPath, 'utf8');
        assert.equal(rawText.includes('CorrectHorseBattery99'), false);
        const parsed = JSON.parse(rawText);
        assert.equal(parsed.version, 1);
        assert.equal(typeof parsed.salt, 'string');
        assert.equal(typeof parsed.hash, 'string');
        assert.equal(parsed.hash.length, 128); // 64 bytes hex

        const mode = fs.statSync(lockPath).mode & 0o777;
        assert.equal(mode, 0o600);

        assert.equal(preferencesLock.verifyPassword('CorrectHorseBattery99', parsed), true);
        assert.equal(preferencesLock.verifyPassword('WrongPassword123', parsed), false);
        console.log('✓ scryptSync hashing, 0o600 storage, and timingSafeEqual verification verified');
    }

    // 2. Wrong-password rejection and session unlock/re-lock lifecycle
    {
        const badUnlock = preferencesLock.unlock('WrongPassword123');
        assert.equal(badUnlock.success, false);
        assert.equal(preferencesLock.isSectionLocked('privacy'), true);
        assert.equal(preferencesLock.isSectionLocked('permissions'), true);

        const goodUnlock = preferencesLock.unlock('CorrectHorseBattery99');
        assert.equal(goodUnlock.success, true);
        assert.equal(goodUnlock.status.unlocked, true);
        assert.equal(preferencesLock.isSectionLocked('privacy'), false);
        assert.equal(preferencesLock.isSectionLocked('permissions'), false);

        const relock = preferencesLock.lock();
        assert.equal(relock.success, true);
        assert.equal(relock.status.unlocked, false);
        assert.equal(preferencesLock.isSectionLocked('privacy'), true);
        assert.equal(preferencesLock.isSectionLocked('permissions'), true);
        console.log('✓ Wrong-password rejection and session unlock/re-lock lifecycle verified');
    }

    // 3. Main-process IPC gating for Privacy & Protection and Permission Vault
    {
        const handlers = new Map();
        const mockIpcMain = {
            handle: (ch, fn) => handlers.set(ch, fn),
            on: () => {}
        };

        config.registerConfigIpc(mockIpcMain);
        permissions.registerPermissionsIpc(mockIpcMain);
        registerSecurityIpc(mockIpcMain);

        // Locked: privacy & protection writes are rejected
        const lockedPrivacyRes = await handlers.get('update-browser-settings')({}, {
            webrtc_policy: 'default',
            threat_protection: false,
            blocked_domains: ['evil.example']
        });
        assert.equal(lockedPrivacyRes, false);

        // Locked: unlocked non-privacy keys still save cleanly
        const unlockedKeyRes = await handlers.get('update-browser-settings')({}, {
            smooth_scrolling: true
        });
        assert.equal(unlockedKeyRes, true);

        // Locked: blocked domains IPC refuses mutations
        const addBlockedLocked = await handlers.get('add-blocked-domain')({}, 'social.example');
        assert.equal(addBlockedLocked.success, false);
        assert.match(addBlockedLocked.error, /locked/i);

        // Locked: certificate exception IPC refuses mutations
        const trustCertLocked = await handlers.get('trust-certificate-host')({}, '192.168.1.10:8443');
        assert.equal(trustCertLocked, false);
        const revokeCertLocked = await handlers.get('revoke-certificate-host')({}, '192.168.1.10:8443');
        assert.equal(revokeCertLocked.success, false);
        assert.equal(revokeCertLocked.locked, true);

        // Locked: Permission Vault mutations are refused
        const setPermLocked = await handlers.get('set-domain-permission')({}, 'https://example.com', 'notifications', 'allow');
        assert.equal(setPermLocked.success, false);
        assert.equal(setPermLocked.locked, true);
        const revokePermLocked = await handlers.get('revoke-domain-permissions')({}, 'https://example.com');
        assert.equal(revokePermLocked.success, false);
        assert.equal(revokePermLocked.locked, true);
        const clearPermLocked = await handlers.get('clear-all-permissions')({});
        assert.equal(clearPermLocked.success, false);
        assert.equal(clearPermLocked.locked, true);

        // Unlock via IPC and verify mutations succeed
        const unlockIpc = await handlers.get('preferences-lock:unlock')({}, 'CorrectHorseBattery99');
        assert.equal(unlockIpc.success, true);

        const addBlockedUnlocked = await handlers.get('add-blocked-domain')({}, 'social.example');
        assert.equal(addBlockedUnlocked.success, true);
        assert.deepEqual(addBlockedUnlocked.domains, ['social.example']);

        const setPermUnlocked = await handlers.get('set-domain-permission')({}, 'https://example.com', 'notifications', 'allow');
        assert.equal(setPermUnlocked.success, true);

        console.log('✓ Main-process IPC gating for Privacy & Protection and Permission Vault verified');
    }

    // 4. System policy takes strict precedence over local Preferences unlock state
    {
        const policyPath = path.join(tmpDir, 'policies.json');
        fs.writeFileSync(policyPath, JSON.stringify({
            doh_provider: 'quad9',
            blocked_domains: ['policy-blocked.example']
        }), { mode: 0o644 });
        policy.setPolicyPathForTesting(policyPath);
        config.resetConfigCacheForTesting();

        // Preferences remain unlocked, but system policy keys must stay locked
        assert.equal(preferencesLock.getLockStatus().unlocked, true);

        const patchRes = config.validateConfigPatch({ doh_provider: 'off' }, { enforceLock: true });
        assert.deepEqual(patchRes.clean, {});
        assert.ok(patchRes.managedRejected.includes('doh_provider'));

        const cfg = config.loadBrowserConfig();
        assert.equal(cfg.doh_provider, 'quad9');
        assert.deepEqual(cfg.blocked_domains, ['policy-blocked.example']);

        // Disable lock requires valid current password
        const badDisable = preferencesLock.disableLock('wrong');
        assert.equal(badDisable.success, false);
        const goodDisable = preferencesLock.disableLock('CorrectHorseBattery99');
        assert.equal(goodDisable.success, true);
        assert.equal(fs.existsSync(lockPath), false);

        console.log('✓ System policy precedence over local unlock state verified');
    }
}

runTests().then(() => {
    console.log('All Mise preferences lock unit tests passed.');
}).finally(() => {
    policy.setPolicyPathForTesting(null);
    preferencesLock.setLockPathForTesting(null);
    config.resetConfigCacheForTesting();
    permissions.resetPermissionsCacheForTesting();
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
