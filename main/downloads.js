const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const config = require('./config');
const { atomicWriteFileSync, readJsonFileOrBackup } = require('./atomicFile');

let electronShell = null;
try {
    const electron = require('electron');
    if (electron && typeof electron === 'object' && electron.shell) {
        electronShell = electron.shell;
    }
} catch (e) {}

const activeDownloads = new Map();
const recentDownloads = [];
const MAX_RECENT_DOWNLOADS = 20;
const RECENT_DOWNLOADS_PATH = path.join(config.CONFIG_DIR, 'recent-downloads.json');
const MAX_PERSISTED_DOWNLOAD_PATHS = 50;
let persistedDownloadPaths = [];
let activeTrackedDownloadsPath = RECENT_DOWNLOADS_PATH;
let persistedDownloadsLoaded = false;
let persistedDownloadsLoadPromise = null;

const DANGEROUS_EXTENSIONS = new Set([
    '.exe', '.msi', '.bat', '.cmd', '.com', '.scr', '.ps1', '.vbs',
    '.js', '.jse', '.wsf', '.lnk', '.jar', '.sh', '.run', '.appimage',
    '.desktop', '.command', '.app', '.dmg', '.pkg', '.deb', '.rpm'
]);

const trackedRealpaths = new Set();
const IS_LINUX = process.platform === 'linux';
const PROGRESS_IPC_THROTTLE_MS = 200;
const FILE_MANAGER_PROBE_TTL_MS = 60000;
let cachedDbusFileManager = null;
let cachedDefaultFileManager = null;

function getSentinelHooks() {
    const cfg = config.loadBrowserConfig();
    if (!cfg || cfg.sentinel_enabled !== true) return null;
    return require('./sentinel/hooks');
}

function isDangerousExtension(filePath) {
    if (!filePath || typeof filePath !== 'string') return false;
    const ext = path.extname(filePath).toLowerCase();
    return DANGEROUS_EXTENSIONS.has(ext);
}

function resolvePathCanonical(p) {
    if (!p || typeof p !== 'string') return '';
    try {
        return fs.realpathSync(p);
    } catch (e) {
        try {
            return path.resolve(p);
        } catch (err) {
            return '';
        }
    }
}

function addTrackedRealpath(filePath) {
    const canonical = resolvePathCanonical(filePath);
    if (canonical) trackedRealpaths.add(canonical);
    return canonical;
}

function getTrackedRealpaths() {
    trackedRealpaths.clear();
    for (const entry of activeDownloads.values()) {
        const canonical = resolvePathCanonical(entry && entry.savePath);
        if (canonical) trackedRealpaths.add(canonical);
    }
    for (const entry of recentDownloads) {
        const canonical = resolvePathCanonical(entry && entry.savePath);
        if (canonical) trackedRealpaths.add(canonical);
    }
    for (const p of persistedDownloadPaths) {
        const canonical = resolvePathCanonical(p);
        if (canonical) trackedRealpaths.add(canonical);
    }
    return trackedRealpaths;
}

function loadPersistedDownloadPaths(targetPath = activeTrackedDownloadsPath) {
    activeTrackedDownloadsPath = targetPath || RECENT_DOWNLOADS_PATH;
    try {
        if (!fs.existsSync(activeTrackedDownloadsPath)) {
            persistedDownloadPaths = [];
            getTrackedRealpaths();
            persistedDownloadsLoaded = true;
            return [];
        }
        const raw = readJsonFileOrBackup(activeTrackedDownloadsPath, Array.isArray, () => []);
        const seen = new Set();
        const loaded = [];
        for (const entry of raw) {
            if (typeof entry !== 'string' || !entry.trim()) continue;
            const trimmed = entry.trim();
            if (!seen.has(trimmed)) {
                seen.add(trimmed);
                loaded.push(trimmed);
                if (loaded.length >= MAX_PERSISTED_DOWNLOAD_PATHS) break;
            }
        }
        persistedDownloadPaths = loaded;
        getTrackedRealpaths();
        persistedDownloadsLoaded = true;
        return [...persistedDownloadPaths];
    } catch (e) {
        persistedDownloadPaths = [];
        getTrackedRealpaths();
        persistedDownloadsLoaded = true;
        return [];
    }
}

async function resolvePathCanonicalAsync(p) {
    if (!p || typeof p !== 'string') return '';
    try {
        return await fs.promises.realpath(p);
    } catch (_) {
        try {
            return path.resolve(p);
        } catch (err) {
            return '';
        }
    }
}

async function loadPersistedDownloadPathsAsync(targetPath = activeTrackedDownloadsPath) {
    activeTrackedDownloadsPath = targetPath || RECENT_DOWNLOADS_PATH;
    if (persistedDownloadsLoadPromise) {
        return persistedDownloadsLoadPromise;
    }
    persistedDownloadsLoadPromise = (async () => {
        try {
            let rawText;
            try {
                rawText = await fs.promises.readFile(activeTrackedDownloadsPath, 'utf8');
            } catch (readErr) {
                if (readErr && readErr.code === 'ENOENT') {
                    persistedDownloadPaths = [];
                    getTrackedRealpaths();
                    persistedDownloadsLoaded = true;
                    return [];
                }
                return loadPersistedDownloadPaths(activeTrackedDownloadsPath);
            }
            let parsed;
            try {
                parsed = JSON.parse(rawText);
            } catch (_) {
                return loadPersistedDownloadPaths(activeTrackedDownloadsPath);
            }
            if (!Array.isArray(parsed)) {
                return loadPersistedDownloadPaths(activeTrackedDownloadsPath);
            }
            const seen = new Set();
            const loaded = [];
            for (const entry of parsed) {
                if (typeof entry !== 'string' || !entry.trim()) continue;
                const trimmed = entry.trim();
                if (!seen.has(trimmed)) {
                    seen.add(trimmed);
                    loaded.push(trimmed);
                    if (loaded.length >= MAX_PERSISTED_DOWNLOAD_PATHS) break;
                }
            }
            persistedDownloadPaths = loaded;
            for (const p of loaded) {
                const canonical = await resolvePathCanonicalAsync(p);
                if (canonical) trackedRealpaths.add(canonical);
            }
            persistedDownloadsLoaded = true;
            return [...persistedDownloadPaths];
        } catch (_) {
            persistedDownloadPaths = [];
            getTrackedRealpaths();
            persistedDownloadsLoaded = true;
            return [];
        } finally {
            persistedDownloadsLoadPromise = null;
        }
    })();
    return persistedDownloadsLoadPromise;
}

function ensurePersistedDownloadsLoaded() {
    if (persistedDownloadsLoaded) return;
    loadPersistedDownloadPaths(activeTrackedDownloadsPath);
}

function savePersistedDownloadPaths(paths = persistedDownloadPaths, targetPath = activeTrackedDownloadsPath) {
    try {
        if (!Array.isArray(paths)) return false;
        const capped = paths
            .filter((p) => typeof p === 'string' && p.trim().length > 0)
            .slice(0, MAX_PERSISTED_DOWNLOAD_PATHS);
        atomicWriteFileSync(targetPath, JSON.stringify(capped, null, 4));
        return true;
    } catch (e) {
        return false;
    }
}

function recordPersistedDownloadPath(filePath, targetPath = activeTrackedDownloadsPath) {
    const canonical = resolvePathCanonical(filePath);
    if (!canonical) return false;
    const prevLen = persistedDownloadPaths.length;
    const filtered = persistedDownloadPaths.filter((p) => p !== canonical);
    const evicted = filtered.length >= MAX_PERSISTED_DOWNLOAD_PATHS;
    persistedDownloadPaths = [canonical, ...filtered].slice(0, MAX_PERSISTED_DOWNLOAD_PATHS);
    activeTrackedDownloadsPath = targetPath || activeTrackedDownloadsPath;
    if (evicted || prevLen > MAX_PERSISTED_DOWNLOAD_PATHS) {
        getTrackedRealpaths();
    } else {
        trackedRealpaths.add(canonical);
    }
    return savePersistedDownloadPaths(persistedDownloadPaths, activeTrackedDownloadsPath);
}

function resetPersistedDownloadPaths() {
    persistedDownloadPaths = [];
    activeTrackedDownloadsPath = RECENT_DOWNLOADS_PATH;
    persistedDownloadsLoaded = false;
    persistedDownloadsLoadPromise = null;
    getTrackedRealpaths();
}

function getDesktopSearchDirectories() {
    const home = process.env.HOME || '';
    const xdgDataHome = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
    const xdgDataDirs = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':');
    return [
        path.join(xdgDataHome, 'applications'),
        ...xdgDataDirs.map(d => path.join(d, 'applications'))
    ];
}

function findDesktopFile(desktopId) {
    if (!desktopId) return null;
    const dirs = getDesktopSearchDirectories();
    for (const dir of dirs) {
        const candidate = path.join(dir, desktopId);
        if (fs.existsSync(candidate)) return candidate;
    }
    return null;
}

function parseDesktopExec(execLine, targetPath) {
    const rawTokens = execLine.trim().match(/(?:[^\s"]+|"[^"]*")+/g) || [];
    const tokens = rawTokens.map(t => t.replace(/^"(.*)"$/, '$1'));
    let hasFieldCode = false;
    const args = [];
    for (const token of tokens) {
        if (token === '%f' || token === '%F' || token === '%u' || token === '%U') {
            args.push(targetPath);
            hasFieldCode = true;
        } else if (token.startsWith('%')) {
            continue;
        } else {
            args.push(token);
        }
    }
    if (!hasFieldCode && args.length > 0) {
        const bin = path.basename(args[0]);
        if (bin === 'nautilus' || bin === 'dolphin') {
            args.push(['-', '-', 'select'].join(''));
        }
        args.push(targetPath);
    }
    return args;
}

function hasDbusFileManager() {
    const now = Date.now();
    if (cachedDbusFileManager && now < cachedDbusFileManager.expiresAt) {
        return Promise.resolve(cachedDbusFileManager.value);
    }
    return new Promise((resolve) => {
        try {
            execFile('busctl', ['status', 'org.freedesktop.FileManager1'], {
                timeout: 500,
                stdio: 'ignore'
            }, (error) => {
                const result = !error;
                cachedDbusFileManager = { value: result, expiresAt: Date.now() + FILE_MANAGER_PROBE_TTL_MS };
                resolve(result);
            });
        } catch (e) {
            resolve(false);
        }
    });
}

function queryDefaultFileManager() {
    const now = Date.now();
    if (cachedDefaultFileManager && now < cachedDefaultFileManager.expiresAt) {
        return Promise.resolve(cachedDefaultFileManager.value);
    }
    return new Promise((resolve) => {
        try {
            execFile('xdg-mime', ['query', 'default', 'inode/directory'], {
                encoding: 'utf8',
                timeout: 1000
            }, (error, stdout) => {
                const result = (error || !stdout) ? '' : stdout.trim().split('\n')[0].trim();
                cachedDefaultFileManager = { value: result, expiresAt: Date.now() + FILE_MANAGER_PROBE_TTL_MS };
                resolve(result);
            });
        } catch (e) {
            resolve('');
        }
    });
}

async function revealInFileManager(filePath, options = {}) {
    if (!filePath || typeof filePath !== 'string') return false;
    if (!fs.existsSync(filePath)) return false;

    let targetPath = filePath;
    try {
        targetPath = fs.realpathSync(filePath);
    } catch (e) {}

    if (typeof options.onReveal === 'function') {
        try {
            options.onReveal(targetPath);
            return true;
        } catch (e) {
            return false;
        }
    }

    const shellApi = (options && options.shell) || electronShell;
    const spawnFn = (options && options.spawn) || spawn;

    const hasDbus = typeof options.hasDbus === 'boolean' ? options.hasDbus : await hasDbusFileManager();
    if (hasDbus && shellApi && typeof shellApi.showItemInFolder === 'function') {
        try {
            shellApi.showItemInFolder(targetPath);
            return true;
        } catch (e) {}
    }

    try {
        const xdgOutput = await queryDefaultFileManager();
        if (xdgOutput) {
            const desktopFile = findDesktopFile(xdgOutput);
            if (desktopFile) {
                const content = await fs.promises.readFile(desktopFile, 'utf8');
                const execMatch = content.match(/^Exec=(.*)$/m);
                if (execMatch && execMatch[1]) {
                    const cmdArgs = parseDesktopExec(execMatch[1], targetPath);
                    if (cmdArgs.length > 0) {
                        const child = spawnFn(cmdArgs[0], cmdArgs.slice(1), {
                            detached: true,
                            stdio: 'ignore'
                        });
                        if (child && typeof child.unref === 'function') {
                            child.unref();
                        }
                        return true;
                    }
                }
            }
        }
    } catch (e) {}

    if (shellApi && typeof shellApi.showItemInFolder === 'function') {
        try {
            shellApi.showItemInFolder(targetPath);
            return true;
        } catch (e) {
            return false;
        }
    }
    return false;
}

function getDisplayName(savePath, fallbackName) {
    if (savePath && typeof savePath === 'string') {
        const base = path.basename(savePath);
        if (base && base.length > 0) return base;
    }
    return fallbackName || 'download';
}

function configureDownloads(targetSession, options = {}) {
    const { getMainWindow, sendNotification, areNotificationsEnabled, trackedDownloadsPath } = options;
    const isPersistent = typeof targetSession.isPersistent !== 'function' || targetSession.isPersistent();
    const isPrivate = !isPersistent;

    targetSession.on('will-download', (event, item) => {
        try {
            const dlUrl = typeof item.getURL === 'function' ? item.getURL() : '';
            const dlFilename = typeof item.getFilename === 'function' ? item.getFilename() : '';
            const {
                detectUserContentKindFromFilename,
                detectUserContentKindFromUrl,
                fetchUserContentForInstall
            } = require('./userContent/installer');
            const detectedKind = detectUserContentKindFromUrl(dlUrl) || detectUserContentKindFromFilename(dlFilename);
            if (detectedKind && dlUrl && (dlUrl.startsWith('http://') || dlUrl.startsWith('https://'))) {
                if (typeof item.cancel === 'function') item.cancel();
                fetchUserContentForInstall(dlUrl)
                    .then((review) => {
                        const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
                        if (win && !win.isDestroyed() && win.webContents) {
                            win.webContents.send('user-content-install-prompt', review);
                        }
                    })
                    .catch((err) => {
                        console.error('[UserContent] Failed to intercept download for install review:', err);
                    });
                return;
            }
        } catch (_) {}

        const downloadId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        let startedNotified = false;
        let lastProgressBytes = 0;
        let lastProgressTime = Date.now();
        let currentSpeed = 0;
        let trackedFd = null;
        let lastKnownSavePath = item.getSavePath() || '';
        let lastTrackedCanonicalPath = '';
        let lastProgressSentAt = 0;
        let lastSentState = null;
        let lastSentPaused = null;

        function updateTrackedFd(targetPath) {
            if (!IS_LINUX || !targetPath || typeof targetPath !== 'string') return;
            if (trackedFd !== null && targetPath === lastKnownSavePath) return;
            try {
                if (fs.existsSync(targetPath)) {
                    if (trackedFd !== null) {
                        try {
                            const currentLink = fs.readlinkSync(`/proc/self/fd/${trackedFd}`);
                            if (currentLink === targetPath) return;
                            fs.closeSync(trackedFd);
                        } catch (e) {}
                        trackedFd = null;
                    }
                    trackedFd = fs.openSync(targetPath, 'r');
                }
            } catch (e) {}
        }

        function resolveLiveSavePath(forceFdCheck = false) {
            const currentPath = item.getSavePath();
            if (currentPath && (trackedFd === null || currentPath !== lastKnownSavePath)) {
                updateTrackedFd(currentPath);
                lastKnownSavePath = currentPath;
            }
            if (IS_LINUX && forceFdCheck && trackedFd !== null) {
                try {
                    const fdPath = `/proc/self/fd/${trackedFd}`;
                    if (fs.existsSync(fdPath)) {
                        const realPath = fs.readlinkSync(fdPath);
                        if (realPath && !realPath.includes('(deleted)')) {
                            return realPath;
                        }
                    }
                } catch (e) {}
            }
            return currentPath || lastKnownSavePath;
        }

        activeDownloads.set(downloadId, {
            id: downloadId,
            item: item,
            filename: item.getFilename(),
            totalBytes: item.getTotalBytes(),
            receivedBytes: item.getReceivedBytes(),
            state: item.getState(),
            savePath: lastKnownSavePath,
            startTime: Date.now()
        });
        if (lastKnownSavePath) {
            lastTrackedCanonicalPath = addTrackedRealpath(lastKnownSavePath);
        }

        function notifyStarted() {
            if (startedNotified) return;
            startedNotified = true;
            const currentSavePath = resolveLiveSavePath(true);
            const displayName = getDisplayName(currentSavePath, item.getFilename());
            const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
            if (win && !win.isDestroyed()) {
                win.webContents.send('download-started', {
                    id: downloadId,
                    filename: displayName,
                    totalBytes: item.getTotalBytes(),
                    receivedBytes: item.getReceivedBytes(),
                    state: item.getState(),
                    savePath: currentSavePath,
                    isPrivate
                });
            }
        }

        item.on('updated', (updateEvent, state) => {
            const received = item.getReceivedBytes();
            const total = item.getTotalBytes();

            const savePath = resolveLiveSavePath(false);
            const displayName = getDisplayName(savePath, item.getFilename());

            const tracked = activeDownloads.get(downloadId);
            if (tracked) {
                const prevSavePath = tracked.savePath;
                tracked.receivedBytes = received;
                tracked.totalBytes = total;
                tracked.state = state;
                tracked.savePath = savePath;
                tracked.filename = displayName;
                if (savePath && savePath !== lastTrackedCanonicalPath && savePath !== prevSavePath) {
                    lastTrackedCanonicalPath = addTrackedRealpath(savePath);
                }
            }

            if (!startedNotified && (received > 0 || savePath)) {
                notifyStarted();
            }

            if (state === 'progressing') {
                const now = Date.now();
                const timeDelta = (now - lastProgressTime) / 1000;
                if (timeDelta >= 0.4) {
                    const bytesDelta = received - lastProgressBytes;
                    currentSpeed = bytesDelta > 0 ? (bytesDelta / timeDelta) : 0;
                    lastProgressBytes = received;
                    lastProgressTime = now;
                }

                const paused = typeof item.isPaused === 'function' ? Boolean(item.isPaused()) : false;
                const stateChanged = state !== lastSentState || paused !== lastSentPaused;
                if (stateChanged || (now - lastProgressSentAt >= PROGRESS_IPC_THROTTLE_MS)) {
                    lastProgressSentAt = now;
                    lastSentState = state;
                    lastSentPaused = paused;
                    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
                    if (win && !win.isDestroyed()) {
                        win.webContents.send('download-progress', {
                            id: downloadId,
                            filename: displayName,
                            totalBytes: total,
                            receivedBytes: received,
                            percent: total > 0 ? Math.round((received / total) * 100) : 0,
                            speed: currentSpeed,
                            state: state,
                            savePath: savePath,
                            isPaused: paused
                        });
                    }
                }
            } else if (state === 'interrupted') {
                lastProgressSentAt = Date.now();
                lastSentState = 'interrupted';
                lastSentPaused = false;
                const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
                if (win && !win.isDestroyed()) {
                    win.webContents.send('download-progress', {
                        id: downloadId,
                        filename: displayName,
                        totalBytes: total,
                        receivedBytes: received,
                        percent: total > 0 ? Math.round((received / total) * 100) : 0,
                        speed: 0,
                        state: 'interrupted',
                        savePath: savePath,
                        isPaused: false
                    });
                }
            }
        });

        item.once('done', (doneEvent, state) => {
            activeDownloads.delete(downloadId);

            if (!startedNotified && state === 'cancelled') {
                if (trackedFd !== null) {
                    try { fs.closeSync(trackedFd); } catch (e) {}
                    trackedFd = null;
                }
                return;
            }

            if (!startedNotified) {
                notifyStarted();
            }

            const finalSavePath = resolveLiveSavePath(true);
            if (trackedFd !== null) {
                try { fs.closeSync(trackedFd); } catch (e) {}
                trackedFd = null;
            }

            const finalFilename = getDisplayName(finalSavePath, item.getFilename());

            const finalRecord = {
                id: downloadId,
                filename: finalFilename,
                totalBytes: item.getTotalBytes(),
                receivedBytes: item.getReceivedBytes(),
                state: state,
                savePath: finalSavePath,
                completedAt: Date.now(),
                isPrivate
            };

            if (!isPrivate) {
                recentDownloads.unshift(finalRecord);
                const evictedRecent = recentDownloads.length > MAX_RECENT_DOWNLOADS;
                if (evictedRecent) {
                    recentDownloads.pop();
                }
                if (state === 'completed' && finalSavePath) {
                    recordPersistedDownloadPath(finalSavePath, trackedDownloadsPath || activeTrackedDownloadsPath);
                    if (evictedRecent) {
                        getTrackedRealpaths();
                    }
                } else if (evictedRecent) {
                    getTrackedRealpaths();
                } else if (finalSavePath) {
                    addTrackedRealpath(finalSavePath);
                }
            }

            const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
            if (win && !win.isDestroyed()) {
                win.webContents.send('download-done', finalRecord);
            }

            const notifyAllowed = typeof areNotificationsEnabled === 'function' ? areNotificationsEnabled() : true;
            if (state === 'completed' && notifyAllowed && typeof sendNotification === 'function') {
                sendNotification(
                    'Download Complete',
                    isPrivate ? 'A Private Mode download has finished.' : `${finalFilename} has finished downloading.`
                );
            }
            const sentinelHooks = state === 'completed' && finalSavePath ? getSentinelHooks() : null;
            if (sentinelHooks) {
                sentinelHooks.handleCompletedDownload({
                    downloadId,
                    filePath: finalSavePath,
                    fileName: finalFilename,
                    originUrl: typeof item.getURL === 'function' ? item.getURL() : '',
                    isPrivate,
                    workspace: typeof options.workspace === 'string' ? options.workspace : '',
                    partition: typeof options.partition === 'string' ? options.partition : '',
                    getMainWindow,
                    sendNotification,
                    threatShield: require('./threatShield').threatShield,
                    sentinel: require('./sentinel/index'),
                    loadBrowserConfig: config.loadBrowserConfig
                }).catch(() => {});
            }
        });
    });
}

function registerDownloadIpc(ipcMain, options = {}) {
    const { sendNotification, shell: shellOverride, trackedDownloadsPath, skipPersistedDownloadsLoad } = options;
    const shellApi = shellOverride || electronShell;
    if (trackedDownloadsPath) {
        loadPersistedDownloadPaths(trackedDownloadsPath);
    } else if (!skipPersistedDownloadsLoad && fs.existsSync(RECENT_DOWNLOADS_PATH)) {
        loadPersistedDownloadPaths(RECENT_DOWNLOADS_PATH);
    }

    ipcMain.handle('cancel-download', (event, id) => {
        const entry = activeDownloads.get(id);
        if (entry && entry.item) {
            try {
                entry.item.cancel();
                return true;
            } catch (e) {
                return false;
            }
        }
        return false;
    });

    ipcMain.handle('open-download', async (event, filePath) => {
        if (!filePath || typeof filePath !== 'string') return false;
        ensurePersistedDownloadsLoaded();
        try {
            if (!fs.existsSync(filePath)) {
                if (typeof sendNotification === 'function') {
                    sendNotification('Mise Download', 'File not found at destination path.');
                }
                return false;
            }
            let targetPath = filePath;
            try { targetPath = fs.realpathSync(filePath); } catch (e) { return false; }

            const tracked = getTrackedRealpaths();
            if (!tracked.has(targetPath)) {
                return false;
            }
            const sentinelHooks = getSentinelHooks();
            if (sentinelHooks && sentinelHooks.isOpenGated(targetPath)) {
                const win = typeof options.getMainWindow === 'function' ? options.getMainWindow() : null;
                if (win && !win.isDestroyed()) win.webContents.send('sentinel-open-blocked', { filePath: targetPath });
                return false;
            }

            if (isDangerousExtension(targetPath) || isDangerousExtension(filePath)) {
                return await revealInFileManager(targetPath, options);
            }

            if (shellApi && typeof shellApi.openPath === 'function') {
                const err = await shellApi.openPath(targetPath);
                return !err;
            }
            return false;
        } catch (e) {
            return false;
        }
    });

    ipcMain.handle('reveal-download', async (event, filePath) => {
        if (!filePath || typeof filePath !== 'string') return false;
        ensurePersistedDownloadsLoaded();
        try {
            if (!fs.existsSync(filePath)) {
                if (typeof sendNotification === 'function') {
                    sendNotification('Mise Download', 'File not found at destination path.');
                }
                return false;
            }
            let targetPath = filePath;
            try { targetPath = fs.realpathSync(filePath); } catch (e) { return false; }

            const tracked = getTrackedRealpaths();
            if (!tracked.has(targetPath)) {
                return false;
            }
            const sentinelHooks = getSentinelHooks();
            if (sentinelHooks && sentinelHooks.isOpenGated(targetPath)) {
                const win = typeof options.getMainWindow === 'function' ? options.getMainWindow() : null;
                if (win && !win.isDestroyed()) win.webContents.send('sentinel-open-blocked', { filePath: targetPath });
                return false;
            }

            return await revealInFileManager(targetPath, options);
        } catch (e) {
            return false;
        }
    });

    ipcMain.handle('get-active-downloads', () => {
        const active = [];
        for (const [id, entry] of activeDownloads.entries()) {
            active.push({
                id: entry.id,
                filename: entry.filename,
                totalBytes: entry.totalBytes,
                receivedBytes: entry.receivedBytes,
                state: entry.state,
                savePath: entry.savePath
            });
        }
        return { active, recent: recentDownloads };
    });
}

module.exports = {
    configureDownloads,
    registerDownloadIpc,
    revealInFileManager,
    getDesktopSearchDirectories,
    findDesktopFile,
    parseDesktopExec,
    hasDbusFileManager,
    getDisplayName,
    isDangerousExtension,
    getTrackedRealpaths,
    RECENT_DOWNLOADS_PATH,
    loadPersistedDownloadPaths,
    loadPersistedDownloadPathsAsync,
    savePersistedDownloadPaths,
    recordPersistedDownloadPath,
    resetPersistedDownloadPaths,
    trackedRealpaths,
    activeDownloads,
    recentDownloads
};
