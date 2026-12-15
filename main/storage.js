const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

let electronModule;
try {
    electronModule = require('electron');
} catch (e) {
    electronModule = {};
}
const shell = (electronModule && electronModule.shell) ? electronModule.shell : {
    openPath: async () => null
};

const config = require('./config');
const { atomicWriteFile, atomicWriteFileSync, readJsonFileOrBackup } = require('./atomicFile');
const { scrubSensitiveUrl } = require('./urlUtils');

let notesStoreModule = null;
function getNotesStore() {
    if (!notesStoreModule) {
        notesStoreModule = require('./notesStore');
    }
    return notesStoreModule;
}

let remindersStoreModule = null;
function getRemindersStore() {
    if (!remindersStoreModule) {
        remindersStoreModule = require('./remindersStore');
    }
    return remindersStoreModule;
}
const CONFIG_DIR = config.CONFIG_DIR;

const NOTES_PATH = path.join(CONFIG_DIR, 'notes.md');
const BOOKMARKS_PATH = path.join(CONFIG_DIR, 'bookmarks.json');
const QUICKMARKS_PATH = path.join(CONFIG_DIR, 'quickmarks.json');
const NOTIFICATIONS_PATH = path.join(CONFIG_DIR, 'notifications.json');
const historyPath = path.join(CONFIG_DIR, 'history.json');
const MAX_HISTORY_ITEMS = 500;
const MAX_HISTORY_TITLE_LENGTH = 512;
const MAX_PERSISTED_NOTIFICATIONS = 50;
const MAX_STORAGE_SIZE = 5 * 1024 * 1024;
const VALID_NOTIFICATION_CATEGORIES = new Set(['downloads', 'system', 'web']);
const VALID_NOTIFICATION_ACTION_TYPES = new Set(['', 'open-download', 'open-url', 'open-external', 'open-shelf', 'open-reminders']);

let inMemoryHistory = null;
let historyFlushTimer = null;
let historyWriteChain = Promise.resolve();
let historyRevision = 0;
let historyDirty = false;
let lastHistoryTargetPath = historyPath;
let keepHistoryEnabled = true;
let activeReminderScheduler = null;
const pendingLegacyNotes = new Map();
let legacyNotesWriteChain = Promise.resolve();

const jsonFileCache = new Map();
const MAX_JSON_FILE_CACHE_ENTRIES = 16;

function getFileStatSignature(targetPath) {
    try {
        const st = fs.statSync(targetPath);
        return { ino: st.ino, mtimeMs: st.mtimeMs, size: st.size };
    } catch (_) {
        return null;
    }
}

function getCachedJsonValue(targetPath) {
    const resolved = path.resolve(targetPath);
    const cached = jsonFileCache.get(resolved);
    if (!cached) return undefined;
    const sig = getFileStatSignature(targetPath);
    if (!sig || cached.ino !== sig.ino || cached.mtimeMs !== sig.mtimeMs || cached.size !== sig.size) {
        jsonFileCache.delete(resolved);
        return undefined;
    }
    return structuredClone(cached.value);
}

function setCachedJsonValue(targetPath, value) {
    const sig = getFileStatSignature(targetPath);
    if (!sig) return;
    const resolved = path.resolve(targetPath);
    if (jsonFileCache.size >= MAX_JSON_FILE_CACHE_ENTRIES && !jsonFileCache.has(resolved)) {
        const oldest = jsonFileCache.keys().next().value;
        if (oldest !== undefined) jsonFileCache.delete(oldest);
    }
    jsonFileCache.set(resolved, {
        ...sig,
        value: structuredClone(value)
    });
}

function isPlainObject(val) {
    return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function getHistoryCache(targetPath = historyPath) {
    if (inMemoryHistory === null) {
        try {
            inMemoryHistory = readJsonFileOrBackup(targetPath, Array.isArray, () => []);
        } catch (err) {
            inMemoryHistory = [];
        }
    }
    return inMemoryHistory;
}

function setInMemoryHistory(list) {
    inMemoryHistory = Array.isArray(list) ? list : (list === null ? null : []);
}

function flushHistoryToDisk(targetPath = historyPath) {
    if (historyFlushTimer) {
        clearTimeout(historyFlushTimer);
        historyFlushTimer = null;
    }
    if (inMemoryHistory === null) return;
    try {
        atomicWriteFileSync(targetPath, JSON.stringify(inMemoryHistory, null, 4));
        historyDirty = false;
    } catch (err) {}
}

function flushHistoryToDiskAsync(targetPath = historyPath) {
    if (historyFlushTimer) {
        clearTimeout(historyFlushTimer);
        historyFlushTimer = null;
    }
    if (inMemoryHistory === null) return Promise.resolve();
    const rev = historyRevision;
    let serialized;
    try {
        serialized = JSON.stringify(inMemoryHistory, null, 4);
    } catch (_) {
        return Promise.resolve();
    }
    historyWriteChain = historyWriteChain
        .then(() => atomicWriteFile(targetPath, serialized))
        .then(() => {
            if (historyRevision === rev) {
                historyDirty = false;
            }
        })
        .catch(() => {});
    return historyWriteChain;
}

function scheduleHistoryFlush(delayMs = 4000, targetPath = historyPath) {
    historyRevision += 1;
    historyDirty = true;
    lastHistoryTargetPath = targetPath;
    if (historyFlushTimer) return;
    historyFlushTimer = setTimeout(() => {
        historyFlushTimer = null;
        flushHistoryToDiskAsync(lastHistoryTargetPath);
    }, delayMs);
    if (historyFlushTimer && typeof historyFlushTimer.unref === 'function') {
        historyFlushTimer.unref();
    }
}

function setKeepHistoryEnabled(enabled) {
    keepHistoryEnabled = enabled !== false;
}

function getKeepHistoryEnabled() {
    return keepHistoryEnabled;
}

function isRecordableHistoryUrl(url) {
    if (typeof url !== 'string' || url.length === 0 || url.length > 4096) {
        return false;
    }
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return false;
        }
        // Reject URLs containing embedded HTTP Basic Auth credentials
        if (parsed.username || parsed.password) {
            return false;
        }
        return true;
    } catch {
        return false;
    }
}

function sanitiseHistoryTitle(rawTitle, fallbackUrl = '') {
    if (typeof rawTitle !== 'string') return fallbackUrl;
    const clean = rawTitle
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_HISTORY_TITLE_LENGTH);
    return clean || fallbackUrl;
}

function logVisit(title, url, maxItems = MAX_HISTORY_ITEMS, targetPath = historyPath) {
    if (!keepHistoryEnabled || !isRecordableHistoryUrl(url)) return;

    const cleanUrl = scrubSensitiveUrl(url);
    const history = getHistoryCache(targetPath);
    if (history.length > 0 && history[0].url === cleanUrl) return;

    const newEntry = {
        title: sanitiseHistoryTitle(title, cleanUrl),
        url: cleanUrl,
        timestamp: Date.now()
    };

    history.unshift(newEntry);
    if (history.length > maxItems) {
        history.length = maxItems;
    }
    scheduleHistoryFlush(4000, targetPath);
}

function updateVisitTitle(title, url, targetPath = historyPath) {
    if (!keepHistoryEnabled || !isRecordableHistoryUrl(url) || typeof title !== 'string') {
        return false;
    }
    const cleanUrl = scrubSensitiveUrl(url);
    const cleanTitle = sanitiseHistoryTitle(title, '');
    if (!cleanTitle || cleanTitle === cleanUrl) return false;

    const history = getHistoryCache(targetPath);
    const entry = history.find(item => item && item.url === cleanUrl);
    if (!entry || entry.title === cleanTitle) return false;

    entry.title = cleanTitle;
    scheduleHistoryFlush(4000, targetPath);
    return true;
}

function deleteHistoryItem(target, targetPath = historyPath) {
    try {
        let targetUrl = '';
        let targetTimestamp = null;
        if (typeof target === 'string') {
            targetUrl = target;
        } else if (isPlainObject(target)) {
            targetUrl = typeof target.url === 'string' ? target.url : '';
            if (typeof target.timestamp === 'number' && Number.isFinite(target.timestamp)) {
                targetTimestamp = target.timestamp;
            }
        }
        if (!targetUrl || targetUrl.length > 4096) return false;

        const history = getHistoryCache(targetPath);
        let idx = -1;
        if (targetTimestamp !== null) {
            idx = history.findIndex(item => item && item.url === targetUrl && item.timestamp === targetTimestamp);
        }
        if (idx === -1) {
            idx = history.findIndex(item => item && item.url === targetUrl);
        }
        if (idx === -1) return false;

        history.splice(idx, 1);
        flushHistoryToDisk(targetPath);
        return true;
    } catch (err) {
        return false;
    }
}

function searchHistory(query, targetPath = historyPath) {
    const history = getHistoryCache(targetPath);
    if (!query || !query.trim()) return history;

    const lowerQuery = query.toLowerCase();
    return history.filter(item => 
        (item.title && item.title.toLowerCase().includes(lowerQuery)) || 
        (item.url && item.url.toLowerCase().includes(lowerQuery))
    );
}

function purgeHistory(targetPath = historyPath) {
    try {
        inMemoryHistory = [];
        if (historyFlushTimer) {
            clearTimeout(historyFlushTimer);
            historyFlushTimer = null;
        }
        if (fs.existsSync(targetPath)) {
            atomicWriteFileSync(targetPath, JSON.stringify([], null, 4));
        }
        return true;
    } catch (err) {
        return false;
    }
}

function readBookmarks(targetPath = BOOKMARKS_PATH) {
    try {
        if (!fs.existsSync(targetPath)) {
            atomicWriteFileSync(targetPath, JSON.stringify([]));
            setCachedJsonValue(targetPath, []);
            return [];
        }
        const cached = getCachedJsonValue(targetPath);
        if (cached !== undefined) return cached;
        let isValidFile = true;
        const result = readJsonFileOrBackup(targetPath, (val) => {
            const ok = Array.isArray(val);
            if (!ok) isValidFile = false;
            return ok;
        }, () => {
            isValidFile = false;
            return [];
        });
        if (isValidFile) {
            setCachedJsonValue(targetPath, result);
        }
        return result;
    } catch (err) {
        return [];
    }
}

function saveBookmarks(data, targetPath = BOOKMARKS_PATH) {
    try {
        if (!Array.isArray(data)) return false;
        const serialized = JSON.stringify(data, null, 4);
        if (typeof serialized !== 'string' || serialized.length > MAX_STORAGE_SIZE) return false;
        atomicWriteFileSync(targetPath, serialized);
        setCachedJsonValue(targetPath, data);
        return true;
    } catch (err) {
        return false;
    }
}

function readQuickmarks(targetPath = QUICKMARKS_PATH) {
    try {
        if (!fs.existsSync(targetPath)) {
            atomicWriteFileSync(targetPath, JSON.stringify({}));
            setCachedJsonValue(targetPath, {});
            return {};
        }
        const cached = getCachedJsonValue(targetPath);
        if (cached !== undefined) return cached;
        let isValidFile = true;
        const result = readJsonFileOrBackup(targetPath, (val) => {
            const ok = isPlainObject(val);
            if (!ok) isValidFile = false;
            return ok;
        }, () => {
            isValidFile = false;
            return {};
        });
        if (isValidFile) {
            setCachedJsonValue(targetPath, result);
        }
        return result;
    } catch (err) {
        return {};
    }
}

function saveQuickmarks(data, targetPath = QUICKMARKS_PATH) {
    try {
        if (!isPlainObject(data)) return false;
        const serialized = JSON.stringify(data, null, 4);
        if (typeof serialized !== 'string' || serialized.length > MAX_STORAGE_SIZE) return false;
        atomicWriteFileSync(targetPath, serialized);
        setCachedJsonValue(targetPath, data);
        return true;
    } catch (err) {
        return false;
    }
}

function boundNotificationText(value, maxLen) {
    if (typeof value !== 'string') return '';
    return value
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
        .trim()
        .slice(0, maxLen);
}

/**
 * Validates, bounds, and scrubs a notification record before persistence or load.
 */
function sanitiseNotificationRecord(entry) {
    if (!isPlainObject(entry) || entry.ephemeral === true) return null;

    const rawCategory = typeof entry.category === 'string' ? entry.category.trim().toLowerCase() : 'system';
    const category = VALID_NOTIFICATION_CATEGORIES.has(rawCategory) ? rawCategory : 'system';
    const id = boundNotificationText(entry.id, 128) || `noti-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const title = boundNotificationText(entry.title, 256) || 'Notification';
    const message = boundNotificationText(entry.message, 1024);
    let details = boundNotificationText(entry.details, 2048);
    if (/^https?:\/\//i.test(details)) {
        details = scrubSensitiveUrl(details);
    }

    const icon = boundNotificationText(entry.icon, 128);
    const state = boundNotificationText(entry.state, 64);
    const timestamp = (typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp))
        ? entry.timestamp
        : Date.now();
    const unread = Boolean(entry.unread);

    const rawActionType = typeof entry.actionType === 'string' ? entry.actionType.trim() : '';
    let actionType = VALID_NOTIFICATION_ACTION_TYPES.has(rawActionType) ? rawActionType : '';
    let actionLabel = boundNotificationText(entry.actionLabel, 64);
    let actionPayload = typeof entry.actionPayload === 'string'
        ? entry.actionPayload.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, 4096)
        : '';

    if (actionType === 'open-url' || actionType === 'open-external') {
        let validHttp = false;
        try {
            const parsed = new URL(actionPayload);
            validHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch (_) {
            validHttp = false;
        }
        if (validHttp) {
            actionPayload = scrubSensitiveUrl(actionPayload);
        } else {
            actionType = '';
            actionPayload = '';
            actionLabel = '';
        }
    } else if (actionType === 'open-download' || actionType === 'open-reminders') {
        if (!actionPayload) {
            actionType = '';
            actionPayload = '';
            actionLabel = '';
        }
    } else {
        actionType = '';
        actionPayload = '';
        actionLabel = '';
    }

    return {
        id,
        category,
        title,
        message,
        details,
        timestamp,
        icon,
        unread,
        actionLabel,
        actionType,
        actionPayload,
        state
    };
}

function readNotifications(targetPath = NOTIFICATIONS_PATH) {
    try {
        if (!fs.existsSync(targetPath)) {
            atomicWriteFileSync(targetPath, JSON.stringify([]));
            setCachedJsonValue(targetPath, []);
            return [];
        }
        const cached = getCachedJsonValue(targetPath);
        if (cached !== undefined) return cached;
        let isValidFile = true;
        const rawList = readJsonFileOrBackup(targetPath, (val) => {
            const ok = Array.isArray(val);
            if (!ok) isValidFile = false;
            return ok;
        }, () => {
            isValidFile = false;
            return [];
        });
        const sanitised = rawList.map(sanitiseNotificationRecord).filter(Boolean).slice(0, MAX_PERSISTED_NOTIFICATIONS);
        if (isValidFile) {
            setCachedJsonValue(targetPath, sanitised);
        }
        return sanitised;
    } catch (err) {
        return [];
    }
}

function saveNotifications(data, targetPath = NOTIFICATIONS_PATH) {
    try {
        if (!Array.isArray(data) || data.length > 5000) return false;
        const sanitised = [];
        for (let i = 0; i < data.length && sanitised.length < MAX_PERSISTED_NOTIFICATIONS; i += 1) {
            const record = sanitiseNotificationRecord(data[i]);
            if (record) sanitised.push(record);
        }
        const serialized = JSON.stringify(sanitised, null, 4);
        if (typeof serialized !== 'string' || serialized.length > MAX_STORAGE_SIZE) return false;
        atomicWriteFileSync(targetPath, serialized);
        setCachedJsonValue(targetPath, sanitised);
        return true;
    } catch (err) {
        return false;
    }
}

function readNotes(targetPath = NOTES_PATH) {
    const resolved = path.resolve(targetPath);
    const pending = pendingLegacyNotes.get(resolved);
    if (pending) {
        return pending.content;
    }
    try {
        if (!fs.existsSync(targetPath)) {
            atomicWriteFileSync(targetPath, '');
            return '';
        }
        return fs.readFileSync(targetPath, 'utf-8');
    } catch (err) {
        return '';
    }
}

function saveNotes(content, targetPath = NOTES_PATH) {
    try {
        if (typeof content !== 'string' || content.length > MAX_STORAGE_SIZE) return false;
        const resolved = path.resolve(targetPath);
        const existing = pendingLegacyNotes.get(resolved);
        if (existing && existing.timer) {
            clearTimeout(existing.timer);
        }
        pendingLegacyNotes.delete(resolved);
        atomicWriteFileSync(targetPath, content);
        return true;
    } catch (err) {
        return false;
    }
}

function flushNotesToDisk(targetPath) {
    if (targetPath !== undefined) {
        const resolved = path.resolve(targetPath);
        const entry = pendingLegacyNotes.get(resolved);
        if (!entry) return true;
        if (entry.timer) clearTimeout(entry.timer);
        pendingLegacyNotes.delete(resolved);
        try {
            atomicWriteFileSync(entry.targetPath, entry.content);
            return true;
        } catch (_) {
            return false;
        }
    }
    let allOk = true;
    for (const [resolved, entry] of Array.from(pendingLegacyNotes.entries())) {
        if (entry.timer) clearTimeout(entry.timer);
        pendingLegacyNotes.delete(resolved);
        try {
            atomicWriteFileSync(entry.targetPath, entry.content);
        } catch (_) {
            allOk = false;
        }
    }
    return allOk;
}

function scheduleNotesSave(content, targetPath = NOTES_PATH, delayMs = 300) {
    if (typeof content !== 'string' || content.length > MAX_STORAGE_SIZE) return false;
    const resolved = path.resolve(targetPath);
    const prev = pendingLegacyNotes.get(resolved);
    if (prev && prev.timer) {
        clearTimeout(prev.timer);
    }
    const rev = (prev ? prev.rev : 0) + 1;
    const entry = { targetPath, content, rev, timer: null };
    entry.timer = setTimeout(() => {
        entry.timer = null;
        legacyNotesWriteChain = legacyNotesWriteChain
            .then(() => atomicWriteFile(entry.targetPath, entry.content))
            .then(() => {
                const current = pendingLegacyNotes.get(resolved);
                if (current && current.rev === rev) {
                    pendingLegacyNotes.delete(resolved);
                }
            })
            .catch(() => {});
    }, delayMs);
    if (entry.timer && typeof entry.timer.unref === 'function') {
        entry.timer.unref();
    }
    pendingLegacyNotes.set(resolved, entry);
    return true;
}

function flushPendingNotes() {
    flushNotesToDisk();
    if (notesStoreModule && typeof notesStoreModule.flushPendingNoteWritesSync === 'function') {
        notesStoreModule.flushPendingNoteWritesSync();
    }
}

function resolveSafeNotesPath(customPath, targetConfigDir = CONFIG_DIR) {
    const defaultNotes = path.join(targetConfigDir, 'notes.md');
    if (!customPath || typeof customPath !== 'string') {
        return defaultNotes;
    }
    const resolvedPath = path.resolve(targetConfigDir, customPath);
    const resolvedDir = path.resolve(targetConfigDir);
    if (resolvedPath === defaultNotes || resolvedPath.startsWith(resolvedDir + path.sep)) {
        return resolvedPath;
    }
    return defaultNotes;
}

async function openNotesInExternalApp(customPath, targetConfigDir = CONFIG_DIR) {
    try {
        const cfg = config.loadBrowserConfig(targetConfigDir, path.join(targetConfigDir, 'config.json'));
        const targetPath = resolveSafeNotesPath(customPath, targetConfigDir);
        if (!fs.existsSync(targetPath)) {
            atomicWriteFileSync(targetPath, '');
        }
        const cmd = (cfg.external_notes_command || '').trim();
        if (cmd) {
            const tokens = cmd.split(/\s+/);
            const proc = spawn(tokens[0], [...tokens.slice(1), targetPath], {
                detached: true,
                stdio: 'ignore'
            });
            proc.on('error', () => {});
            proc.unref();
            return { success: true, app: tokens[0] };
        } else {
            const err = await shell.openPath(targetPath);
            return { success: !err, error: err || null, app: 'system-default' };
        }
    } catch (err) {
        return { success: false, error: err.message };
    }
}

async function exportArticleToExternal({ title, markdown } = {}, targetConfigDir = CONFIG_DIR) {
    try {
        const mdString = typeof markdown === 'string' ? markdown : (markdown === undefined ? '' : null);
        if (mdString === null) {
            return { success: false, error: 'Invalid markdown payload' };
        }
        if (Buffer.byteLength(mdString, 'utf8') > 1024 * 1024) {
            return { success: false, error: 'Markdown content exceeds 1 MB limit' };
        }

        const clippingsDir = path.join(targetConfigDir, 'clippings');
        if (fs.existsSync(clippingsDir)) {
            const existingFiles = fs.readdirSync(clippingsDir);
            if (existingFiles.length >= 200) {
                return { success: false, error: 'Clippings directory file limit reached (200 files maximum)' };
            }
        } else {
            fs.mkdirSync(clippingsDir, { recursive: true, mode: 0o700 });
        }

        const cfg = config.loadBrowserConfig(targetConfigDir, path.join(targetConfigDir, 'config.json'));

        const safeTitle = (title || 'article')
            .replace(/[^a-zA-Z0-9_\-\u00C0-\u017F ]/g, '')
            .trim()
            .replace(/\s+/g, '_')
            .slice(0, 60) || 'article';
        const timestamp = Date.now();
        const filename = `${safeTitle}_${timestamp}.md`;
        const targetPath = path.join(clippingsDir, filename);

        atomicWriteFileSync(targetPath, mdString);

        const cmd = (cfg.external_notes_command || '').trim();
        if (cmd) {
            const tokens = cmd.split(/\s+/);
            const proc = spawn(tokens[0], [...tokens.slice(1), targetPath], {
                detached: true,
                stdio: 'ignore'
            });
            proc.on('error', () => {});
            proc.unref();
            return { success: true, path: targetPath, app: tokens[0] };
        } else {
            const err = await shell.openPath(targetPath);
            return { success: !err, error: err || null, path: targetPath, app: 'system-default' };
        }
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function stopReminderScheduler() {
    if (activeReminderScheduler) {
        activeReminderScheduler.stop();
        activeReminderScheduler = null;
    }
}

function registerStorageIpc(ipcMain, hooks = {}) {
    if (hooks && (hooks.getMainWindow || hooks.sendNotification)) {
        stopReminderScheduler();
        activeReminderScheduler = getRemindersStore().startReminderScheduler({
            getMainWindow: hooks.getMainWindow,
            sendNotification: hooks.sendNotification
        });
    }

    ipcMain.handle('read-notes', async () => {
        return readNotes();
    });

    ipcMain.handle('save-notes', async (event, content) => {
        return scheduleNotesSave(content);
    });

    ipcMain.handle('open-notes-in-external-app', async () => {
        return openNotesInExternalApp();
    });

    ipcMain.handle('notes-list', async () => {
        return getNotesStore().listNotes();
    });

    ipcMain.handle('notes-read-file', async (event, filename) => {
        return getNotesStore().readNoteFile(filename);
    });

    ipcMain.handle('notes-save-file', async (event, payload) => {
        return getNotesStore().scheduleNoteFileSave(payload);
    });

    ipcMain.handle('notes-create-unique-file', async (event, payload) => {
        return getNotesStore().createUniqueNoteFile(payload);
    });

    ipcMain.handle('notes-rename-file', async (event, oldFilename, newRawName) => {
        return getNotesStore().renameNoteFile(oldFilename, newRawName);
    });

    ipcMain.handle('notes-delete-file', async (event, filename) => {
        return getNotesStore().deleteNoteFile(filename);
    });

    ipcMain.handle('notes-append-default', async (event, snippet) => {
        return getNotesStore().appendToDefaultNote(snippet);
    });

    ipcMain.handle('notes-open-file-external', async (event, filename) => {
        return getNotesStore().openNoteFileExternal(filename);
    });

    ipcMain.handle('notes-open-folder-external', async () => {
        return getNotesStore().openNotesFolderExternal();
    });

    ipcMain.handle('reminders-list', async () => {
        return getRemindersStore().listReminders();
    });

    ipcMain.handle('reminders-save', async (event, payload) => {
        return getRemindersStore().saveReminder(payload);
    });

    ipcMain.handle('reminders-update', async (event, id, patch) => {
        return getRemindersStore().updateReminder(id, patch);
    });

    ipcMain.handle('reminders-delete', async (event, id) => {
        return getRemindersStore().deleteReminder(id);
    });

    ipcMain.handle('reminders-mark-done', async (event, id) => {
        return getRemindersStore().markReminderDone(id);
    });

    ipcMain.handle('reminders-check-overdue', async () => {
        if (activeReminderScheduler) {
            return activeReminderScheduler.runStartupSweep();
        }
        return getRemindersStore().checkDueReminders({
            isStartupSweep: true,
            sendNotification: hooks.sendNotification
        });
    });

    ipcMain.handle('export-article-to-external', async (event, data) => {
        return exportArticleToExternal(data);
    });

    ipcMain.handle('search-history', async (event, query) => {
        return searchHistory(query);
    });

    ipcMain.handle('purge-history', async () => {
        return purgeHistory();
    });

    ipcMain.handle('delete-history-item', async (event, target) => {
        return deleteHistoryItem(target);
    });

    ipcMain.handle('read-bookmarks', async () => {
        return readBookmarks();
    });

    ipcMain.handle('save-bookmarks', async (event, data) => {
        return saveBookmarks(data);
    });

    ipcMain.handle('read-quickmarks', async () => {
        return readQuickmarks();
    });

    ipcMain.handle('save-quickmarks', async (event, data) => {
        return saveQuickmarks(data);
    });

    ipcMain.handle('read-notifications', async () => {
        return readNotifications();
    });

    ipcMain.handle('save-notifications', async (event, data) => {
        return saveNotifications(data);
    });
}

module.exports = {
    NOTES_PATH,
    BOOKMARKS_PATH,
    QUICKMARKS_PATH,
    NOTIFICATIONS_PATH,
    historyPath,
    MAX_HISTORY_ITEMS,
    MAX_HISTORY_TITLE_LENGTH,
    MAX_PERSISTED_NOTIFICATIONS,
    setKeepHistoryEnabled,
    getKeepHistoryEnabled,
    isRecordableHistoryUrl,
    scrubSensitiveUrl,
    sanitiseHistoryTitle,
    sanitiseNotificationRecord,
    getHistoryCache,
    setInMemoryHistory,
    flushHistoryToDisk,
    flushHistoryToDiskAsync,
    scheduleHistoryFlush,
    logVisit,
    updateVisitTitle,
    deleteHistoryItem,
    searchHistory,
    purgeHistory,
    readBookmarks,
    saveBookmarks,
    readQuickmarks,
    saveQuickmarks,
    readNotifications,
    saveNotifications,
    readNotes,
    saveNotes,
    scheduleNotesSave,
    flushNotesToDisk,
    flushPendingNotes,
    resolveSafeNotesPath,
    openNotesInExternalApp,
    exportArticleToExternal,
    stopReminderScheduler,
    registerStorageIpc
};
