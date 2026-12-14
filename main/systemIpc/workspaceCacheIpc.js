const { app, session } = require('electron');
const config = require('../config');
const { isPrivateSession } = require('../sessionUtils');

let cachePurgeCompletedOnQuit = false;
let cachePurgeInFlight = false;

function resetQuitCachePurgeState() {
    cachePurgeCompletedOnQuit = false;
    cachePurgeInFlight = false;
}

function readSafeCacheSize(ses) {
    if (!ses || typeof ses.getCacheSize !== 'function') return Promise.resolve(0);
    return Promise.resolve(ses.getCacheSize())
        .then((raw) => {
            const num = Number(raw);
            return (Number.isFinite(num) && num > 0) ? Math.round(num) : 0;
        })
        .catch(() => 0);
}

async function clearSessionCaches(ses) {
    if (typeof ses.clearCache === 'function') {
        await ses.clearCache();
    }
    if (typeof ses.clearStorageData === 'function') {
        await ses.clearStorageData({ storages: ['cachestorage', 'shadercache'] });
    }
}

/**
 * Inspects HTTP disk cache size across workspace partitions, deduplicating shared sessions.
 */
async function getWorkspaceCacheSizes(workspaces, getSessionForContext, options = {}) {
    if (!Array.isArray(workspaces) || typeof getSessionForContext !== 'function') {
        return { totalBytes: 0, workspaces: {} };
    }
    const sessionApi = options.session || session;
    const sizes = {};
    const workspaceSessions = new Map();
    const uniqueSessions = new Set();

    for (const ws of workspaces.slice(0, 50)) {
        if (typeof ws !== 'string' || !ws.trim() || ws.length > 100) continue;
        try {
            const ses = getSessionForContext({ workspace: ws });
            if (!ses || isPrivateSession(ses, sessionApi)) {
                sizes[ws] = 0;
                continue;
            }
            workspaceSessions.set(ws, ses);
            uniqueSessions.add(ses);
        } catch (_) {
            sizes[ws] = 0;
        }
    }

    const sessionList = Array.from(uniqueSessions);
    const sessionSizes = await Promise.all(sessionList.map((ses) => readSafeCacheSize(ses)));
    const sizeBySession = new Map();
    let totalBytes = 0;

    sessionList.forEach((ses, idx) => {
        const bytes = sessionSizes[idx];
        sizeBySession.set(ses, bytes);
        totalBytes += bytes;
    });

    for (const [ws, ses] of workspaceSessions.entries()) {
        sizes[ws] = sizeBySession.get(ses) || 0;
    }

    return { totalBytes, workspaces: sizes };
}

/**
 * Purges disk, Cache API, and shader caches for a single workspace partition without clearing cookies.
 */
async function purgeWorkspaceCache(workspace, getSessionForContext) {
    if (typeof workspace !== 'string' || !workspace.trim() || workspace.length > 100 || typeof getSessionForContext !== 'function') {
        return {
            success: false,
            workspace: typeof workspace === 'string' ? workspace : '',
            reclaimedBytes: 0,
            error: 'Invalid workspace'
        };
    }

    try {
        const ses = getSessionForContext({ workspace });
        if (!ses) {
            return { success: false, workspace, reclaimedBytes: 0, error: 'Workspace session unavailable' };
        }
        const beforeBytes = await readSafeCacheSize(ses);
        await clearSessionCaches(ses);
        const afterBytes = await readSafeCacheSize(ses);
        return {
            success: true,
            workspace,
            reclaimedBytes: Math.max(0, beforeBytes - afterBytes)
        };
    } catch (err) {
        return {
            success: false,
            workspace,
            reclaimedBytes: 0,
            error: err?.message || 'Cache purge failed'
        };
    }
}

/**
 * Clears caches across all active and configured persistent workspace sessions.
 */
async function purgeAllWorkspaceCaches({ activeSessions, getSessionForContext, readCurrentSession, sessionApi = session } = {}) {
    const targetSessions = new Set();

    if (activeSessions && typeof activeSessions[Symbol.iterator] === 'function') {
        for (const ses of activeSessions) {
            if (ses && !isPrivateSession(ses, sessionApi)) {
                targetSessions.add(ses);
            }
        }
    }

    if (typeof readCurrentSession === 'function' && typeof getSessionForContext === 'function') {
        try {
            const currentSession = readCurrentSession();
            const workspaceNames = Object.keys(currentSession?.workspaces || {});
            for (const ws of workspaceNames) {
                try {
                    const ses = getSessionForContext({ workspace: ws });
                    if (ses && !isPrivateSession(ses, sessionApi)) {
                        targetSessions.add(ses);
                    }
                } catch (_) {}
            }
        } catch (_) {}
    }

    const tasks = Array.from(targetSessions).map((ses) => clearSessionCaches(ses));

    await Promise.allSettled(tasks);
    return targetSessions.size;
}

/**
 * Defers application quit briefly to purge persistent workspace caches when configured.
 */
function handleBeforeQuitCachePurge(event, options = {}) {
    const targetConfig = options.config || config;
    const cfg = (targetConfig && typeof targetConfig.loadBrowserConfig === 'function')
        ? targetConfig.loadBrowserConfig()
        : {};
    if (cfg.clear_cache_on_close !== true || cachePurgeCompletedOnQuit) {
        return false;
    }

    if (event && typeof event.preventDefault === 'function') {
        event.preventDefault();
    }
    if (cachePurgeInFlight) {
        return true;
    }

    cachePurgeInFlight = true;
    const timeoutMs = (typeof options.timeoutMs === 'number' && options.timeoutMs > 0) ? options.timeoutMs : 3000;
    const targetApp = options.app || app;
    let timeoutId = null;

    const timeoutPromise = new Promise((resolve) => {
        timeoutId = setTimeout(resolve, timeoutMs);
        if (timeoutId && typeof timeoutId.unref === 'function') {
            timeoutId.unref();
        }
    });

    Promise.race([
        purgeAllWorkspaceCaches(options).catch(() => 0),
        timeoutPromise
    ]).finally(() => {
        if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
        }
        cachePurgeCompletedOnQuit = true;
        cachePurgeInFlight = false;
        if (targetApp && typeof targetApp.quit === 'function') {
            targetApp.quit();
        }
    });

    return true;
}

function registerWorkspaceCacheIpc(ipcMain, options = {}) {
    ipcMain.handle('get-workspace-cache-sizes', async (event, workspaces) => {
        return getWorkspaceCacheSizes(workspaces, options.getSessionForContext);
    });

    ipcMain.handle('purge-workspace-cache', async (event, payload) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return { success: false, workspace: '', reclaimedBytes: 0, error: 'Invalid payload' };
        }
        return purgeWorkspaceCache(payload.workspace, options.getSessionForContext);
    });
}

module.exports = {
    registerWorkspaceCacheIpc,
    getWorkspaceCacheSizes,
    purgeWorkspaceCache,
    purgeAllWorkspaceCaches,
    handleBeforeQuitCachePurge,
    resetQuitCachePurgeState
};
