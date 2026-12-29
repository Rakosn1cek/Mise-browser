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

    // 4. handleSync with realistic store return shapes ({ success, notes }, { success, reminders }, readCurrentSession)
    {
        const tmpSyncDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-sync-handle-'));
        try {
            const savedNotesCalls = [];
            const updatedRemindersCalls = [];
            const savedRemindersCalls = [];
            const syncCfg = {
                mobile_sync_enabled: true,
                mobile_sync_history: false,
                search_engine: 'https://duckduckgo.com/?q=%s',
                custom_search_aliases: {}
            };
            const syncController = createMobileSyncController({
                configModule: {
                    CONFIG_DIR: tmpSyncDir,
                    loadBrowserConfig: () => syncCfg,
                    updateBrowserConfig: () => ({ success: true }),
                    validateConfigPatch: () => ({})
                },
                policyModule: { isManagedKey: () => false },
                preferencesLockModule: { isConfigKeyLocked: () => false },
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
                storageModule: {
                    readBookmarks: () => [{ url: 'https://archlinux.org/', title: 'Arch Linux', createdAt: 1000, updatedAt: 1000 }],
                    saveBookmarks: () => true,
                    readQuickmarks: () => ({}),
                    searchHistory: () => []
                },
                notesStoreModule: {
                    listNotes: () => ({
                        success: true,
                        notes: [{ filename: 'Quick Notes.md', updatedAt: 1000 }]
                    }),
                    readNoteFile: (fn) => ({ success: true, filename: fn, content: 'Desktop note' }),
                    saveNoteFile: (opts) => {
                        savedNotesCalls.push(opts);
                        return { success: true };
                    },
                    deleteNoteFile: () => ({ success: true })
                },
                remindersStoreModule: {
                    listReminders: () => ({
                        success: true,
                        reminders: [{
                            id: 'rem_1',
                            title: 'Standup',
                            message: '',
                            triggerAt: '2026-12-27T09:00:00.000Z',
                            status: 'pending',
                            createdAt: '2026-12-26T08:00:00.000Z',
                            updatedAt: '2026-12-26T08:00:00.000Z',
                            triggeredAt: null
                        }]
                    }),
                    updateReminder: (id, rem) => {
                        updatedRemindersCalls.push({ id, rem });
                        return { success: true };
                    },
                    saveReminder: (rem) => {
                        savedRemindersCalls.push(rem);
                        return { success: true };
                    },
                    deleteReminder: () => ({ success: true })
                },
                sessionStoreModule: {
                    readCurrentSession: () => ({
                        workspaces: { Default: ['https://mise.example/'] },
                        tab_titles: { Default: { 'https://mise.example/': 'Mise' } },
                        tab_custom_titles: {},
                        workspace_visuals: { Default: { color: '#7aa2f7', glyph: 'D' } }
                    })
                }
            });

            const res = await syncController.handleSync({
                bookmarks: [{ url: 'https://mobile.example/', title: 'Mobile', createdAt: 2000, updatedAt: 2000 }],
                notes: [{ filename: 'Mobile Note.md', content: 'Hello from phone', mtimeMs: 2000, sha256: 'abc' }],
                reminders: [{
                    id: 'rem_2',
                    title: 'Phone Reminder',
                    message: '',
                    triggerAt: '2026-12-27T10:00:00.000Z',
                    status: 'pending',
                    createdAt: '2026-12-26T08:30:00.000Z',
                    updatedAt: '2026-12-26T08:30:00.000Z',
                    triggeredAt: null
                }]
            });

            assert.equal(res.bookmarks.length, 2);
            assert.equal(res.notes.length, 2);
            assert.equal(res.reminders.length, 2);
            assert.equal(res.desktopTabs.length, 1);
            assert.equal(res.desktopTabs[0].name, 'Default');
            assert.equal(savedNotesCalls.length, 1);
            assert.equal(savedNotesCalls[0].filename, 'Mobile Note.md');
            assert.equal(savedNotesCalls[0].allowOverwrite, true);
            assert.equal(updatedRemindersCalls.length, 0);
            assert.equal(savedRemindersCalls.length, 1);
            assert.equal(savedRemindersCalls[0].id, 'rem_2');
        } finally {
            fs.rmSync(tmpSyncDir, { recursive: true, force: true });
        }
    }

    console.log('mobile-sync-ipc-and-policy.test.js: all assertions passed');
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
