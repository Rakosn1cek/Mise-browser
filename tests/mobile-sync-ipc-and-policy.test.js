const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../main/config');
const policy = require('../main/policy');
const preferencesLock = require('../main/preferencesLock');
const { createMobileSyncController } = require('../main/systemIpc/mobileSyncIpc');

async function run() {
    // 1. Default config values and validation bounds for all 6 mobile_sync_* keys
    assert.equal(config.DEFAULT_CONFIG.mobile_sync_enabled, false);
    assert.equal(config.DEFAULT_CONFIG.mobile_sync_port, 47890);
    assert.equal(config.DEFAULT_CONFIG.mobile_sync_bind_address, '0.0.0.0');
    assert.equal(config.DEFAULT_CONFIG.mobile_sync_device_name, '');
    assert.equal(config.DEFAULT_CONFIG.mobile_sync_history, false);
    assert.equal(config.DEFAULT_CONFIG.mobile_sync_inbox_mode, 'open');

    const validPatch = config.validateConfigPatch({
        mobile_sync_enabled: true,
        mobile_sync_port: 48000,
        mobile_sync_bind_address: 'tailscale',
        mobile_sync_device_name: 'Work\u202E\x07 Laptop',
        mobile_sync_history: true,
        mobile_sync_inbox_mode: 'queue'
    }, { ignorePolicy: true, enforceLock: false });

    assert.equal(validPatch.rejected.length, 0);
    assert.equal(validPatch.clean.mobile_sync_enabled, true);
    assert.equal(validPatch.clean.mobile_sync_port, 48000);
    assert.equal(validPatch.clean.mobile_sync_bind_address, 'tailscale');
    assert.equal(validPatch.clean.mobile_sync_device_name, 'Work Laptop');
    assert.equal(validPatch.clean.mobile_sync_history, true);
    assert.equal(validPatch.clean.mobile_sync_inbox_mode, 'queue');

    const invalidPatch = config.validateConfigPatch({
        mobile_sync_enabled: 'yes',
        mobile_sync_port: 80,
        mobile_sync_bind_address: 'invalid-host',
        mobile_sync_inbox_mode: 'invalid'
    }, { ignorePolicy: true, enforceLock: false });

    assert.deepEqual(invalidPatch.rejected.sort(), [
        'mobile_sync_bind_address',
        'mobile_sync_enabled',
        'mobile_sync_inbox_mode',
        'mobile_sync_port'
    ]);

    // 2. Policy allowlist and Preferences Lock integration
    assert.equal(policy.POLICY_ALLOWLIST.has('mobile_sync_enabled'), true);
    assert.equal(preferencesLock.PRIVACY_LOCKED_KEYS.has('mobile_sync_enabled'), true);
    assert.equal(preferencesLock.PRIVACY_LOCKED_KEYS.has('mobile_sync_bind_address'), true);
    assert.equal(preferencesLock.PRIVACY_LOCKED_KEYS.has('mobile_sync_history'), true);
    assert.equal(preferencesLock.PRIVACY_LOCKED_KEYS.has('mobile_sync_inbox_mode'), true);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-sync-ipc-'));
    try {
        // Policy managed rejection
        const policyPath = path.join(tmpDir, 'policies.json');
        fs.writeFileSync(policyPath, JSON.stringify({ mobile_sync_enabled: false }), { mode: 0o600 });
        policy.setPolicyPathForTesting(policyPath);

        const managedCheck = config.validateConfigPatch({ mobile_sync_enabled: true }, { enforceLock: false });
        assert.deepEqual(managedCheck.managedRejected, ['mobile_sync_enabled']);

        // Controller checks
        let lockedFlag = false;
        let managedFlag = true;
        let storedCfg = { ...config.DEFAULT_CONFIG };
        const sentEvents = [];
        const sentNotifications = [];

        const controller = createMobileSyncController({
            configModule: {
                CONFIG_DIR: tmpDir,
                loadBrowserConfig: () => storedCfg,
                updateBrowserConfig: (patch) => {
                    storedCfg = { ...storedCfg, ...patch };
                    return { success: true, config: storedCfg };
                },
                validateConfigPatch: config.validateConfigPatch
            },
            policyModule: {
                isManagedKey: (key) => key === 'mobile_sync_enabled' && managedFlag
            },
            preferencesLockModule: {
                isConfigKeyLocked: () => lockedFlag
            },
            peerStoreFactory: ({ configDir }) => {
                const { createPeerStore } = require('../main/sync/peerStore');
                return createPeerStore({
                    configDir,
                    cryptoAdapter: {
                        encrypt: (b) => b.toString('base64'),
                        decrypt: (s) => Buffer.from(s, 'base64')
                    }
                });
            },
            syncServerFactory: (opts) => {
                const { createSyncServer } = require('../main/sync/syncServer');
                return createSyncServer({ ...opts, bindAddress: '127.0.0.1', port: 0 });
            },
            resolveWindow: () => ({
                isDestroyed: () => false,
                webContents: {
                    send: (channel, data) => sentEvents.push({ channel, data })
                }
            }),
            sendNotification: (title, body) => sentNotifications.push({ title, body }),
            areNotificationsEnabled: () => true
        });

        // Managed by policy -> blocked
        const blockedByPolicy = await controller.setEnabled(true);
        assert.equal(blockedByPolicy.ok, false);
        assert.match(blockedByPolicy.error, /system policy/i);

        // Locked by Preferences Lock -> blocked
        managedFlag = false;
        lockedFlag = true;
        const blockedByLock = await controller.setEnabled(true);
        assert.equal(blockedByLock.ok, false);
        assert.match(blockedByLock.error, /Preferences Lock/i);

        // Unlocked -> starts cleanly and generates pairing payload
        lockedFlag = false;
        const enabledRes = await controller.setEnabled(true);
        assert.equal(enabledRes.ok, true);
        assert.equal(enabledRes.status.running, true);

        const pairRes = await controller.startPairing();
        assert.equal(pairRes.ok, true);
        assert.equal(pairRes.payload.v, 1);
        assert.ok(pairRes.payload.token);

        await controller.handleInbox({ url: 'https://mise.example/article', title: 'Article' }, { name: 'Pixel 9' });
        assert.equal(sentEvents.length, 1);
        assert.equal(sentEvents[0].channel, 'mobile-sync-inbox');
        assert.equal(sentEvents[0].data.url, 'https://mise.example/article');
        assert.equal(sentNotifications.length, 1);

        await controller.stopServer();
    } finally {
        policy.setPolicyPathForTesting(null);
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 3. Static binding checks for preload, templates/preferences.html, and overlays
    const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
    for (const apiName of [
        'mobileSyncGetStatus',
        'mobileSyncSetEnabled',
        'mobileSyncStartPairing',
        'mobileSyncCancelPairing',
        'mobileSyncListPeers',
        'mobileSyncRenamePeer',
        'mobileSyncRevokePeer',
        'onMobileSyncInbox'
    ]) {
        assert.ok(preloadSrc.includes(apiName), `preload.js missing ${apiName}`);
    }

    const prefsHtml = fs.readFileSync(path.join(__dirname, '..', 'templates', 'preferences.html'), 'utf8');
    for (const domId of [
        'setting-mobile-sync-enabled',
        'mobile-sync-status-badge',
        'setting-mobile-sync-bind-address',
        'setting-mobile-sync-history',
        'setting-mobile-sync-inbox-mode',
        'mobile-sync-pair-btn',
        'mobile-sync-cancel-pair-btn',
        'mobile-sync-qr-container',
        'mobile-sync-peers-list'
    ]) {
        assert.ok(prefsHtml.includes(domId), `preferences.html missing #${domId}`);
    }

    const mobileSyncOverlay = fs.readFileSync(path.join(__dirname, '..', 'modules', 'overlays', 'mobileSync.js'), 'utf8');
    assert.ok(mobileSyncOverlay.includes('generateQrSvg'));
    const prefsJs = fs.readFileSync(path.join(__dirname, '..', 'modules', 'overlays', 'preferences.js'), 'utf8');
    assert.ok(prefsJs.includes('syncMobileSyncPreferencesUI'));
    assert.ok(prefsJs.includes('setupMobileSyncPreferencesListeners'));

    console.log('mobile-sync-ipc-and-policy.test.js: all assertions passed');
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
