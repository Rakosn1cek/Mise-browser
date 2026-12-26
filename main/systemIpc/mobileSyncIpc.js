// Modular IPC and runtime lifecycle controller for Mise Mobile zero-cloud sync

const os = require('node:os');
const defaultConfig = require('../config');
const defaultPolicy = require('../policy');
const defaultPreferencesLock = require('../preferencesLock');

function createMobileSyncController({
    configModule = defaultConfig,
    policyModule = defaultPolicy,
    preferencesLockModule = defaultPreferencesLock,
    peerStoreFactory,
    syncServerFactory,
    storageModule,
    notesStoreModule,
    remindersStoreModule,
    sessionStoreModule,
    resolveWindow = () => null,
    sendNotification = () => {},
    areNotificationsEnabled = () => true
} = {}) {
    let peerStore = null;
    let syncServer = null;

    const getStorage = () => storageModule || require('../storage');
    const getNotesStore = () => notesStoreModule || require('../notesStore');
    const getRemindersStore = () => remindersStoreModule || require('../remindersStore');
    const getSessionStore = () => sessionStoreModule || require('../sessionStore');
    const getPeerStoreFactory = () => peerStoreFactory || require('../sync/peerStore').createPeerStore;
    const getSyncServerFactory = () => syncServerFactory || require('../sync/syncServer').createSyncServer;
    const getMergeSyncPayload = () => require('../sync/mergeEngine').mergeSyncPayload;

    function isRestricted() {
        if (policyModule && typeof policyModule.isManagedKey === 'function') {
            if (policyModule.isManagedKey('mobile_sync_enabled', { validatePatch: configModule.validateConfigPatch })) {
                return 'Managed by system policy.';
            }
        }
        if (preferencesLockModule && typeof preferencesLockModule.isConfigKeyLocked === 'function') {
            if (preferencesLockModule.isConfigKeyLocked('mobile_sync_enabled')) {
                return 'Preferences Lock is active. Unlock Privacy & Protection first.';
            }
        }
        return null;
    }

    function ensurePeerStore() {
        if (!peerStore) {
            peerStore = getPeerStoreFactory()({ configDir: configModule.CONFIG_DIR });
        }
        return peerStore;
    }

    function extractNotesList(raw) {
        if (Array.isArray(raw)) return raw;
        return (raw && Array.isArray(raw.notes)) ? raw.notes : [];
    }

    function extractRemindersList(raw) {
        if (Array.isArray(raw)) return raw;
        return (raw && Array.isArray(raw.reminders)) ? raw.reminders : [];
    }

    function loadDesktopNotes() {
        const notesStore = getNotesStore();
        const list = extractNotesList(notesStore.listNotes());
        const notes = [];
        for (const item of list) {
            if (!item || !item.filename) continue;
            const res = notesStore.readNoteFile(item.filename);
            if (res && res.success) {
                notes.push({
                    filename: item.filename,
                    content: res.content || '',
                    mtimeMs: item.updatedAt || 0
                });
            }
        }
        return notes;
    }

    function persistDesktopNotes(mergedNotes, tombstones, existingNotesByName = new Map()) {
        const notesStore = getNotesStore();
        const existing = new Set(extractNotesList(notesStore.listNotes()).map(n => n && n.filename).filter(Boolean));
        const mergedNames = new Set(mergedNotes.map(n => n.filename));

        for (const note of mergedNotes) {
            const prevContent = existingNotesByName.get(note.filename);
            if (prevContent !== note.content) {
                notesStore.saveNoteFile({ filename: note.filename, content: note.content, allowOverwrite: true });
            }
        }
        for (const name of existing) {
            if (!mergedNames.has(name) && tombstones && Object.hasOwn(tombstones, name)) {
                notesStore.deleteNoteFile(name);
            }
        }
    }

    function persistDesktopReminders(mergedReminders, tombstones) {
        const remindersStore = getRemindersStore();
        const existing = extractRemindersList(remindersStore.listReminders());
        const existingById = new Map(existing.filter(r => r && r.id).map(r => [r.id, r]));
        const mergedIds = new Set(mergedReminders.map(r => r.id));

        for (const rem of mergedReminders) {
            const prev = existingById.get(rem.id);
            if (prev) {
                const changed = prev.title !== rem.title ||
                    prev.message !== rem.message ||
                    prev.triggerAt !== rem.triggerAt ||
                    prev.status !== rem.status ||
                    prev.triggeredAt !== rem.triggeredAt;
                if (changed) {
                    if (typeof remindersStore.updateReminder === 'function') {
                        remindersStore.updateReminder(rem.id, rem);
                    } else {
                        remindersStore.saveReminder(rem);
                    }
                }
            } else {
                remindersStore.saveReminder(rem);
            }
        }
        for (const rem of existing) {
            if (rem && rem.id && !mergedIds.has(rem.id) && tombstones && Object.hasOwn(tombstones, rem.id)) {
                remindersStore.deleteReminder(rem.id);
            }
        }
    }

    function persistTombstones(store, mergedTombstones) {
        if (!mergedTombstones) return;
        for (const type of ['bookmark', 'note', 'reminder']) {
            const bucket = mergedTombstones[type] || {};
            for (const [key, val] of Object.entries(bucket)) {
                const ts = typeof val === 'number' ? val : (val && val.deletedAt ? val.deletedAt : Date.now());
                store.recordTombstone(type, key, ts);
            }
        }
    }

    async function handleSync(mobilePayload) {
        const cfg = configModule.loadBrowserConfig();
        const store = ensurePeerStore();
        const desktopTombstones = store.getTombstones();
        const storage = getStorage();
        const remindersStore = getRemindersStore();
        const sessionStore = getSessionStore();

        const desktopNotes = loadDesktopNotes();
        const existingNotesByName = new Map(desktopNotes.map(n => [n.filename, n.content]));
        const desktopReminders = remindersStore.listReminders
            ? extractRemindersList(remindersStore.listReminders())
            : [];
        const sessionData = sessionStore.readCurrentSession
            ? sessionStore.readCurrentSession()
            : (sessionStore.readSession ? sessionStore.readSession() : {});

        const desktopState = {
            bookmarks: storage.readBookmarks ? storage.readBookmarks() : [],
            quickmarks: storage.readQuickmarks ? storage.readQuickmarks() : {},
            notes: desktopNotes,
            reminders: desktopReminders,
            sessionData: sessionData || {},
            history: storage.searchHistory ? storage.searchHistory('') : []
        };

        const result = getMergeSyncPayload()({
            desktopState,
            mobilePayload,
            desktopTombstones,
            config: cfg
        });

        if (storage.saveBookmarks) {
            storage.saveBookmarks(result.desktopUpdates.bookmarks);
        }
        persistDesktopNotes(result.desktopUpdates.notes, result.tombstones.note, existingNotesByName);
        persistDesktopReminders(result.desktopUpdates.reminders, result.tombstones.reminder);
        persistTombstones(store, result.tombstones);

        return result.responsePayload;
    }

    async function handleInbox(payload, peer) {
        const cfg = configModule.loadBrowserConfig();
        const inboxMode = cfg.mobile_sync_inbox_mode === 'queue' ? 'queue' : 'open';
        const win = resolveWindow();
        const eventPayload = {
            url: payload.url,
            title: typeof payload.title === 'string' ? payload.title.slice(0, 300) : payload.url,
            workspace: typeof payload.workspace === 'string' ? payload.workspace : '',
            deviceName: peer && peer.name ? peer.name : 'Mise Mobile',
            inboxMode,
            receivedAt: Date.now()
        };

        if (win && win.webContents && !win.isDestroyed()) {
            win.webContents.send('mobile-sync-inbox', eventPayload);
        }
        if (areNotificationsEnabled()) {
            sendNotification('Link from Mise Mobile', `${eventPayload.deviceName}: ${eventPayload.title}`);
        }
    }

    async function startServerIfEnabled() {
        const cfg = configModule.loadBrowserConfig();
        if (!cfg.mobile_sync_enabled) {
            return { ok: true, running: false };
        }
        if (syncServer && syncServer.isRunning()) {
            return { ok: true, running: true, address: syncServer.getAddress() };
        }
        const store = ensurePeerStore();
        syncServer = getSyncServerFactory()({
            peerStore: store,
            port: Number.isInteger(cfg.mobile_sync_port) ? cfg.mobile_sync_port : 47890,
            bindAddress: cfg.mobile_sync_bind_address || '0.0.0.0',
            getDeviceMeta: () => ({
                deviceId: 'mise-desktop',
                name: cfg.mobile_sync_device_name || os.hostname()
            }),
            onSync: handleSync,
            onInbox: handleInbox
        });
        const address = await syncServer.start();
        return { ok: true, running: true, address };
    }

    async function stopServer() {
        if (!syncServer) return;
        const srv = syncServer;
        syncServer = null;
        await srv.stop();
    }

    async function getStatus() {
        const cfg = configModule.loadBrowserConfig();
        const store = cfg.mobile_sync_enabled ? ensurePeerStore() : peerStore;
        const addr = syncServer && syncServer.isRunning() ? syncServer.getAddress() : null;
        return {
            enabled: Boolean(cfg.mobile_sync_enabled),
            running: Boolean(syncServer && syncServer.isRunning()),
            port: addr ? addr.port : (cfg.mobile_sync_port || 47890),
            bindAddress: cfg.mobile_sync_bind_address || '0.0.0.0',
            peers: store ? store.listPeers() : [],
            restrictedReason: isRestricted()
        };
    }

    async function setEnabled(enabled) {
        const blocked = isRestricted();
        if (blocked) return { ok: false, error: blocked };

        const nextEnabled = Boolean(enabled);
        const updated = configModule.updateBrowserConfig({ mobile_sync_enabled: nextEnabled });
        if (!updated || !updated.success) {
            return { ok: false, error: 'Failed to save Mobile Sync setting.' };
        }
        if (nextEnabled) {
            try {
                await startServerIfEnabled();
            } catch (err) {
                return { ok: false, error: err && err.message ? err.message : 'Failed to start sync server.' };
            }
        } else {
            await stopServer();
        }
        return { ok: true, status: await getStatus() };
    }

    async function startPairing() {
        const blocked = isRestricted();
        if (blocked) return { ok: false, error: blocked };

        const cfg = configModule.loadBrowserConfig();
        if (!cfg.mobile_sync_enabled) {
            return { ok: false, error: 'Enable Mobile Sync before pairing a device.' };
        }
        await startServerIfEnabled();
        const payload = syncServer.startPairingSession();
        return { ok: true, payload };
    }

    async function cancelPairing() {
        if (syncServer) syncServer.cancelPairingSession();
        return { ok: true };
    }

    async function listPeers() {
        const store = ensurePeerStore();
        return { ok: true, peers: store.listPeers() };
    }

    async function renamePeer(deviceId, name) {
        const blocked = isRestricted();
        if (blocked) return { ok: false, error: blocked };
        const peer = ensurePeerStore().renamePeer(deviceId, name);
        return peer ? { ok: true, peer } : { ok: false, error: 'Device not found.' };
    }

    async function revokePeer(deviceId) {
        const blocked = isRestricted();
        if (blocked) return { ok: false, error: blocked };
        const removed = ensurePeerStore().revokePeer(deviceId);
        return removed ? { ok: true } : { ok: false, error: 'Device not found.' };
    }

    return {
        startServerIfEnabled,
        stopServer,
        getStatus,
        setEnabled,
        startPairing,
        cancelPairing,
        listPeers,
        renamePeer,
        revokePeer,
        handleSync,
        handleInbox
    };
}

function registerMobileSyncIpc(ipcMain, options = {}) {
    const controller = createMobileSyncController(options);

    ipcMain.handle('mobile-sync:get-status', () => controller.getStatus());
    ipcMain.handle('mobile-sync:set-enabled', (_event, enabled) => controller.setEnabled(enabled));
    ipcMain.handle('mobile-sync:start-pairing', () => controller.startPairing());
    ipcMain.handle('mobile-sync:cancel-pairing', () => controller.cancelPairing());
    ipcMain.handle('mobile-sync:list-peers', () => controller.listPeers());
    ipcMain.handle('mobile-sync:rename-peer', (_event, payload) => {
        const { deviceId, name } = payload || {};
        return controller.renamePeer(deviceId, name);
    });
    ipcMain.handle('mobile-sync:revoke-peer', (_event, payload) => {
        const { deviceId } = payload || {};
        return controller.revokePeer(deviceId);
    });

    controller.startServerIfEnabled().catch((err) => {
        console.warn('[mobileSync] Failed to start sync server:', err && err.message ? err.message : err);
    });

    return controller;
}

module.exports = {
    createMobileSyncController,
    registerMobileSyncIpc
};
