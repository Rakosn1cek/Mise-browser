const path = require('path');
const fs = require('fs');
const config = require('./config');
const diagnostics = require('../diagnostics');

const CONFIG_DIR = config.CONFIG_DIR;
const sessionPath = path.join(CONFIG_DIR, 'session.json');
const sessionBackupPath = path.join(CONFIG_DIR, 'session.json.bak');
const sessionSuspectPath = path.join(CONFIG_DIR, 'session.suspect.json');
const sentinelPath = path.join(CONFIG_DIR, 'session_sentinel.json');

let isCrashRecovery = false;
let pendingSessionData = null;
let sessionFlushTimer = null;

const SESSION_WORKSPACE_MAPS = ['workspaces', 'tab_titles', 'tab_favicons', 'tab_sleep_states', 'tab_dark_reader', 'tab_pinned', 'active_tabs', 'workspace_visuals'];
const HTTP_SCHEME_RE = /^https?:\/\//i;
const SENSITIVE_PARAM_RE = /^(access_token|id_token|refresh_token|auth_token|oauth_token|token|auth|code|password|passwd|pwd|secret|api_key|apikey|client_secret|cvv|cvc|card_number|pin|otp|session_id|sid|jwt|bearer)$/i;
const SENSITIVE_HASH_RE = /(?:access_token|id_token|refresh_token|auth_token|token|code|secret|password|passwd|api_key)=/i;
const SNAPSHOT_FILE_RE = /^session\.snap-\d{8}-\d{6}\.json$/;
const SNAPSHOT_COOLDOWN_MS = 10 * 60 * 1000;
const persistedStateByPath = new Map();
const snapshotCacheByDir = new Map();

function checkAndInitializeSentinel(targetDir = CONFIG_DIR, targetSentinel = sentinelPath) {
    try {
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
        if (fs.existsSync(targetSentinel)) {
            const raw = fs.readFileSync(targetSentinel, 'utf8');
            const data = JSON.parse(raw);
            if (data && data.clean_exit === false) {
                isCrashRecovery = true;
            }
        }
    } catch (err) {}
    markSentinelState(false, targetDir, targetSentinel);
    return isCrashRecovery;
}

function markSentinelState(cleanExit, targetDir = CONFIG_DIR, targetSentinel = sentinelPath) {
    try {
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
        const data = {
            clean_exit: !!cleanExit,
            timestamp: Date.now(),
            pid: process.pid
        };
        const tmpPath = targetSentinel + '.tmp';
        fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
        if (process.platform !== 'win32' && typeof fs.chmodSync === 'function') {
            try { fs.chmodSync(tmpPath, 0o600); } catch (_) {}
        }
        fs.renameSync(tmpPath, targetSentinel);
    } catch (err) {}
}

function isCrashRecoveryState() {
    return isCrashRecovery;
}

function setCrashRecoveryState(val) {
    isCrashRecovery = !!val;
}

function getPendingSessionData() {
    return pendingSessionData;
}

function isReservedWorkspaceName(workspaceName) {
    if (!workspaceName || typeof workspaceName !== 'string') return false;
    return workspaceName.trim().toLowerCase() === 'private';
}

function migrateLegacyPrivateWorkspace(sessionData) {
    if (!sessionData || typeof sessionData !== 'object') return sessionData;
    if (!sessionData.workspaces || typeof sessionData.workspaces !== 'object') return sessionData;

    const legacyKeys = Object.keys(sessionData.workspaces).filter(k => isReservedWorkspaceName(k));
    if (legacyKeys.length === 0) return sessionData;

    for (const oldKey of legacyKeys) {
        let targetName = 'Private (old)';
        let counter = 2;
        while (sessionData.workspaces[targetName]) {
            targetName = `Private (old ${counter})`;
            counter++;
        }

        // Migrate tab URLs
        sessionData.workspaces[targetName] = sessionData.workspaces[oldKey];
        delete sessionData.workspaces[oldKey];

        // Migrate tab metadata collections
        for (const metaKey of ['tab_titles', 'tab_favicons', 'tab_sleep_states', 'tab_dark_reader', 'tab_pinned', 'active_tabs', 'workspace_visuals']) {
            if (sessionData[metaKey] && typeof sessionData[metaKey] === 'object' && sessionData[metaKey][oldKey]) {
                sessionData[metaKey][targetName] = sessionData[metaKey][oldKey];
                delete sessionData[metaKey][oldKey];
            }
        }
    }

    return sessionData;
}

function scrubSensitiveUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl || !HTTP_SCHEME_RE.test(rawUrl)) return rawUrl;
    try {
        const parsed = new URL(rawUrl);
        let modified = false;
        if (parsed.username || parsed.password) {
            parsed.username = '';
            parsed.password = '';
            modified = true;
        }
        for (const key of Array.from(parsed.searchParams.keys())) {
            if (SENSITIVE_PARAM_RE.test(key)) {
                parsed.searchParams.delete(key);
                modified = true;
            }
        }
        if (parsed.hash && SENSITIVE_HASH_RE.test(parsed.hash)) {
            parsed.hash = '';
            modified = true;
        }
        return modified ? parsed.toString() : rawUrl;
    } catch (_) {
        return rawUrl;
    }
}

function sanitizeSessionForDisk(sessionData) {
    if (!sessionData || typeof sessionData !== 'object') return sessionData;
    const clone = { ...sessionData };
    const isPrivateWS = (k) => String(k).trim().toLowerCase() === 'private';

    for (const key of SESSION_WORKSPACE_MAPS) {
        const sourceMap = sessionData[key];
        if (sourceMap && typeof sourceMap === 'object' && !Array.isArray(sourceMap)) {
            const nextMap = {};
            for (const ws of Object.keys(sourceMap)) {
                if (isPrivateWS(ws)) continue;
                const entry = sourceMap[ws];
                if (key === 'workspaces' && Array.isArray(entry)) {
                    nextMap[ws] = entry.map(scrubSensitiveUrl);
                } else if (Array.isArray(entry)) {
                    nextMap[ws] = entry.slice();
                } else if (entry && typeof entry === 'object') {
                    nextMap[ws] = { ...entry };
                } else {
                    nextMap[ws] = entry;
                }
            }
            clone[key] = nextMap;
        }
    }

    if (isPrivateWS(clone.current_workspace)) {
        const remaining = Object.keys(clone.workspaces || {});
        clone.current_workspace = remaining.length > 0 ? remaining[0] : 'Workspace 1';
        if (!clone.workspaces || remaining.length === 0) {
            clone.workspaces = { 'Workspace 1': ['https://duckduckgo.com'] };
        }
    }
    return clone;
}

function countSessionTabs(sessionData) {
    let total = 0;
    let blank = 0;
    if (sessionData && typeof sessionData === 'object' && sessionData.workspaces && typeof sessionData.workspaces === 'object') {
        for (const ws of Object.keys(sessionData.workspaces)) {
            const tabs = sessionData.workspaces[ws];
            if (Array.isArray(tabs)) {
                for (const url of tabs) {
                    total++;
                    if (!url || typeof url !== 'string' || !url.trim() || url.trim() === 'about:blank') {
                        blank++;
                    }
                }
            }
        }
    }
    return { total, blank };
}

function formatSnapshotTimestamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    const yyyy = date.getFullYear();
    const mm = pad(date.getMonth() + 1);
    const dd = pad(date.getDate());
    const hh = pad(date.getHours());
    const min = pad(date.getMinutes());
    const ss = pad(date.getSeconds());
    return `${yyyy}${mm}${dd}-${hh}${min}${ss}`;
}

function parseSnapshotTimestamp(filename) {
    const match = filename.match(/^session\.snap-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/);
    if (!match) return null;
    const [, yyyy, mm, dd, hh, min, ss] = match;
    return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min), Number(ss)).getTime();
}

function maybeCreateSnapshot(targetDir, sourceFilePath, sessionOrCounts) {
    if (!fs.existsSync(sourceFilePath)) return;
    const counts = (sessionOrCounts && typeof sessionOrCounts.total === 'number' && typeof sessionOrCounts.blank === 'number')
        ? sessionOrCounts
        : countSessionTabs(sessionOrCounts);
    if (counts.total === 0 || (counts.blank / counts.total) >= 0.5) return;
    if (typeof fs.readdirSync !== 'function') return;

    const now = Date.now();
    const cachedSnap = snapshotCacheByDir.get(targetDir);
    if (cachedSnap && (now - cachedSnap.lastSnapshotAt) < SNAPSHOT_COOLDOWN_MS) {
        if (!cachedSnap.lastSnapshotPath || fs.existsSync(cachedSnap.lastSnapshotPath)) {
            return;
        }
    }

    try {
        const existingSnapshots = fs.readdirSync(targetDir)
            .filter(f => SNAPSHOT_FILE_RE.test(f))
            .sort();

        if (existingSnapshots.length > 0) {
            const newest = existingSnapshots[existingSnapshots.length - 1];
            const newestTime = parseSnapshotTimestamp(newest);
            if (newestTime !== null && (now - newestTime) < SNAPSHOT_COOLDOWN_MS) {
                snapshotCacheByDir.set(targetDir, {
                    lastSnapshotAt: newestTime,
                    lastSnapshotPath: path.join(targetDir, newest)
                });
                return;
            }
        }

        const snapName = `session.snap-${formatSnapshotTimestamp(new Date(now))}.json`;
        const snapPath = path.join(targetDir, snapName);
        fs.copyFileSync(sourceFilePath, snapPath);
        if (process.platform !== 'win32' && typeof fs.chmodSync === 'function') {
            try { fs.chmodSync(snapPath, 0o600); } catch (_) {}
        }

        snapshotCacheByDir.set(targetDir, {
            lastSnapshotAt: now,
            lastSnapshotPath: snapPath
        });

        existingSnapshots.push(snapName);
        existingSnapshots.sort();
        if (existingSnapshots.length > 10) {
            const toDelete = existingSnapshots.slice(0, existingSnapshots.length - 10);
            for (const file of toDelete) {
                if (typeof fs.unlinkSync === 'function') {
                    try { fs.unlinkSync(path.join(targetDir, file)); } catch (e) {}
                }
            }
        }
    } catch (e) {}
}

function getFileStatSignature(targetPath) {
    if (typeof fs.statSync !== 'function') return null;
    try {
        const st = fs.statSync(targetPath);
        return { ino: st.ino, mtimeMs: st.mtimeMs, size: st.size };
    } catch (_) {
        return null;
    }
}

function flushSessionToDisk(customPaths = {}) {
    const targetSessionPath = customPaths.sessionPath || sessionPath;
    const targetBackupPath = customPaths.sessionBackupPath || sessionBackupPath;
    const targetSuspectPath = customPaths.sessionSuspectPath || path.join(path.dirname(targetSessionPath), 'session.suspect.json');

    if (sessionFlushTimer) {
        clearTimeout(sessionFlushTimer);
        sessionFlushTimer = null;
    }
    if (!pendingSessionData || typeof pendingSessionData !== 'object') return true;
    try {
        const dir = path.dirname(targetSessionPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

        // Inspect existing session summary via stat-validated cache before falling back to disk read
        const existingExists = fs.existsSync(targetSessionPath);
        let existingCounts = { total: 0, blank: 0 };
        let hasValidExistingSession = false;

        if (existingExists) {
            const statSig = getFileStatSignature(targetSessionPath);
            const cachedState = persistedStateByPath.get(targetSessionPath);
            if (
                cachedState &&
                statSig &&
                cachedState.ino === statSig.ino &&
                cachedState.mtimeMs === statSig.mtimeMs &&
                cachedState.size === statSig.size
            ) {
                existingCounts = cachedState.counts;
                hasValidExistingSession = cachedState.hasValidSession;
            } else if (typeof fs.readFileSync === 'function') {
                let existingSession = null;
                try {
                    const raw = fs.readFileSync(targetSessionPath, 'utf8');
                    existingSession = JSON.parse(raw);
                } catch (e) {
                    existingSession = null;
                }
                existingCounts = countSessionTabs(existingSession);
                hasValidExistingSession = existingSession !== null;
                if (statSig) {
                    if (persistedStateByPath.size >= 32) persistedStateByPath.clear();
                    persistedStateByPath.set(targetSessionPath, {
                        ...statSig,
                        counts: existingCounts,
                        hasValidSession: hasValidExistingSession
                    });
                }
            }
        }

        const sanitizedNew = sanitizeSessionForDisk(pendingSessionData);
        const newCounts = countSessionTabs(sanitizedNew);

        const isNewSuspect = newCounts.blank >= 3 && newCounts.total > 0 && (newCounts.blank / newCounts.total) >= 0.5;
        const isExistingHealthy = hasValidExistingSession && existingCounts.total > 0 && (existingCounts.blank / existingCounts.total) <= 0.2;

        if (isNewSuspect && isExistingHealthy) {
            fs.writeFileSync(targetSuspectPath, JSON.stringify(sanitizedNew, null, 4), { encoding: 'utf8', mode: 0o600 });
            if (process.platform !== 'win32' && typeof fs.chmodSync === 'function') {
                try { fs.chmodSync(targetSuspectPath, 0o600); } catch (_) {}
            }
            diagnostics.logEvent('warn', 'session', 'Suspect session write intercepted with excessive blank tabs', {
                newTotalTabs: newCounts.total,
                newBlankTabs: newCounts.blank,
                existingTotalTabs: existingCounts.total,
                existingBlankTabs: existingCounts.blank
            });
            pendingSessionData = null;
            return true;
        }

        const serialized = JSON.stringify(sanitizedNew, null, 4);
        const tempPath = targetSessionPath + '.tmp';

        // Write to temporary file first with restricted permissions
        fs.writeFileSync(tempPath, serialized, { encoding: 'utf8', mode: 0o600 });
        if (process.platform !== 'win32' && typeof fs.chmodSync === 'function') {
            try { fs.chmodSync(tempPath, 0o600); } catch (_) {}
        }

        // Rotate existing valid session to backup only if it parses and is not mostly blank
        const isExistingParsableAndNotMostlyBlank = hasValidExistingSession && existingCounts.total > 0 && (existingCounts.blank / existingCounts.total) < 0.5;
        if (existingExists && isExistingParsableAndNotMostlyBlank) {
            try {
                fs.copyFileSync(targetSessionPath, targetBackupPath);
                if (process.platform !== 'win32' && typeof fs.chmodSync === 'function') {
                    try { fs.chmodSync(targetBackupPath, 0o600); } catch (_) {}
                }
            } catch (copyErr) {}
            maybeCreateSnapshot(dir, targetSessionPath, existingCounts);
        }

        // Atomically rename temporary file to destination
        fs.renameSync(tempPath, targetSessionPath);

        const nextStatSig = getFileStatSignature(targetSessionPath);
        if (nextStatSig) {
            if (persistedStateByPath.size >= 32) persistedStateByPath.clear();
            persistedStateByPath.set(targetSessionPath, {
                ...nextStatSig,
                counts: newCounts,
                hasValidSession: true
            });
        }

        // Keep initial snapshot if no snapshots exist yet
        maybeCreateSnapshot(dir, targetSessionPath, newCounts);

        pendingSessionData = null;
        return true;
    } catch (err) {
        diagnostics.logEvent('error', 'session', 'Failed to save session atomically', { error: err.message });
        return false;
    }
}

function scheduleSessionSave(sessionData, delayMs = 300, customPaths = {}) {
    if (!sessionData || typeof sessionData !== 'object') return false;
    pendingSessionData = sessionData;
    if (sessionFlushTimer) return true;
    sessionFlushTimer = setTimeout(() => {
        sessionFlushTimer = null;
        flushSessionToDisk(customPaths);
    }, delayMs);
    return true;
}

function readCurrentSession(customPaths = {}) {
    if (pendingSessionData && typeof pendingSessionData === 'object') {
        return sanitizeSessionForDisk(pendingSessionData);
    }
    const targetSessionPath = customPaths.sessionPath || sessionPath;
    const targetBackupPath = customPaths.sessionBackupPath || sessionBackupPath;

    try {
        if (fs.existsSync(targetSessionPath)) {
            const raw = fs.readFileSync(targetSessionPath, 'utf8');
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                const migrated = migrateLegacyPrivateWorkspace(parsed);
                return sanitizeSessionForDisk(migrated);
            }
        }
    } catch (err) {
        diagnostics.logEvent('warn', 'session', 'Failed to read primary session, checking backup', { error: err.message });
    }

    try {
        if (fs.existsSync(targetBackupPath)) {
            const rawBackup = fs.readFileSync(targetBackupPath, 'utf8');
            const parsedBackup = JSON.parse(rawBackup);
            if (parsedBackup && typeof parsedBackup === 'object') {
                diagnostics.logEvent('info', 'session', 'Successfully recovered session from backup copy');
                const migratedBackup = migrateLegacyPrivateWorkspace(parsedBackup);
                return sanitizeSessionForDisk(migratedBackup);
            }
        }
    } catch (backupErr) {
        diagnostics.logEvent('error', 'session', 'Failed to read session backup', { error: backupErr.message });
    }

    return { current_workspace: "Workspace 1", workspaces: { "Workspace 1": ["https://duckduckgo.com"] } };
}

const MAX_SESSION_PAYLOAD_BYTES = 5 * 1024 * 1024;
const SESSION_SIZE_FAST_THRESHOLD = Math.floor(MAX_SESSION_PAYLOAD_BYTES * 0.85);

function estimateJsonPayloadSize(rootValue, softLimit) {
    let totalBytes = 0;
    const ancestors = new Set();

    function walk(val) {
        if (totalBytes > softLimit) return true;
        if (val === null) {
            totalBytes += 4;
            return false;
        }
        const type = typeof val;
        if (type === 'string') {
            totalBytes += val.length + 2;
            return totalBytes > softLimit;
        }
        if (type === 'number' || type === 'boolean') {
            totalBytes += 8;
            return totalBytes > softLimit;
        }
        if (type !== 'object') {
            return false;
        }
        if (ancestors.has(val)) {
            throw new TypeError('Converting circular structure to JSON');
        }
        ancestors.add(val);
        try {
            if (Array.isArray(val)) {
                totalBytes += 2;
                for (let i = 0; i < val.length; i += 1) {
                    if (i > 0) totalBytes += 1;
                    if (walk(val[i])) return true;
                }
            } else {
                totalBytes += 2;
                const keys = Object.keys(val);
                for (let i = 0; i < keys.length; i += 1) {
                    const k = keys[i];
                    totalBytes += k.length + 4;
                    if (walk(val[k])) return true;
                }
            }
        } finally {
            ancestors.delete(val);
        }
        return totalBytes > softLimit;
    }

    const exceeded = walk(rootValue);
    return { exceeded, totalBytes };
}

function registerSessionIpc(ipcMain) {
    ipcMain.handle('get-session-recovery-status', async () => {
        return { wasCrash: isCrashRecovery };
    });

    ipcMain.handle('get-session', async () => {
        return readCurrentSession();
    });

    ipcMain.handle('save-session', async (event, sessionData) => {
        if (!sessionData || typeof sessionData !== 'object' || Array.isArray(sessionData)) {
            return false;
        }

        if (typeof sessionData.current_workspace !== 'string' || sessionData.current_workspace.length > 200) {
            return false;
        }

        if (!sessionData.workspaces || typeof sessionData.workspaces !== 'object' || Array.isArray(sessionData.workspaces)) {
            return false;
        }

        for (const wsTabs of Object.values(sessionData.workspaces)) {
            if (!Array.isArray(wsTabs)) return false;
            for (const url of wsTabs) {
                if (typeof url !== 'string' || url.length > 16384) {
                    return false;
                }
            }
        }

        if (sessionData.active_tabs !== undefined) {
            if (!sessionData.active_tabs || typeof sessionData.active_tabs !== 'object' || Array.isArray(sessionData.active_tabs)) {
                return false;
            }
            for (const [ws, idx] of Object.entries(sessionData.active_tabs)) {
                if (typeof ws !== 'string' || ws.length > 200 || !Number.isInteger(idx) || idx < 0) {
                    return false;
                }
            }
        }

        if (sessionData.workspace_visuals !== undefined) {
            if (!sessionData.workspace_visuals || typeof sessionData.workspace_visuals !== 'object' || Array.isArray(sessionData.workspace_visuals)) {
                return false;
            }
            for (const [ws, visual] of Object.entries(sessionData.workspace_visuals)) {
                if (typeof ws !== 'string' || ws.length > 200 || !visual || typeof visual !== 'object' || Array.isArray(visual)) {
                    return false;
                }
                if (visual.color !== undefined && (typeof visual.color !== 'string' || visual.color.length > 32)) {
                    return false;
                }
                if (visual.glyph !== undefined && (typeof visual.glyph !== 'string' || visual.glyph.length > 16)) {
                    return false;
                }
            }
        }

        try {
            const estimate = estimateJsonPayloadSize(sessionData, SESSION_SIZE_FAST_THRESHOLD);
            if (estimate.exceeded) {
                const serialized = JSON.stringify(sessionData);
                if (!serialized || serialized.length > MAX_SESSION_PAYLOAD_BYTES) {
                    return false;
                }
            }
        } catch (e) {
            return false;
        }

        return scheduleSessionSave(sessionData);
    });
}

module.exports = {
    sessionPath,
    sessionBackupPath,
    sessionSuspectPath,
    sentinelPath,
    checkAndInitializeSentinel,
    markSentinelState,
    isCrashRecoveryState,
    setCrashRecoveryState,
    getPendingSessionData,
    isReservedWorkspaceName,
    migrateLegacyPrivateWorkspace,
    sanitizeSessionForDisk,
    flushSessionToDisk,
    scheduleSessionSave,
    readCurrentSession,
    registerSessionIpc
};
