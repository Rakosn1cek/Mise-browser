const path = require('node:path');
const fs = require('node:fs');
const { execFile, spawn } = require('node:child_process');
const { app, clipboard, webContents } = require('electron');
const security = require('../../security');
const config = require('../config');

let mediaOffloadModule = null;
function getMediaOffload() {
    if (!mediaOffloadModule) mediaOffloadModule = require('../mediaOffload');
    return mediaOffloadModule;
}

const LINUX_TERMINAL_EMULATORS = [
    'kitty', 'alacritty', 'foot', 'ghostty', 'wezterm',
    'konsole', 'gnome-terminal', 'terminator', 'xfce4-terminal', 'st', 'xterm'
];

let cachedLinuxTerminal = null;

function sanitiseTerminalBinary(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 255 || /[\x00-\x1f\x7f]/.test(trimmed)) return '';
    return trimmed;
}

async function findLinuxTerminal(emulators = LINUX_TERMINAL_EMULATORS) {
    const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const term of emulators) {
        for (const dir of pathDirs) {
            const candidate = path.join(dir, term);
            try {
                await fs.promises.access(candidate, fs.constants.X_OK);
                return candidate;
            } catch (_) {}
        }
    }
    return 'xdg-terminal-exec';
}

function launchLinuxTerminal(chosenTerm) {
    try {
        const child = spawn(chosenTerm, [], { detached: true, stdio: 'ignore' });
        child.on('error', () => {
            if (chosenTerm !== 'xdg-terminal-exec') {
                cachedLinuxTerminal = null;
                try {
                    const fb = spawn('xdg-terminal-exec', [], { detached: true, stdio: 'ignore' });
                    fb.on('error', () => {});
                    fb.unref();
                } catch (_) {}
            }
        });
        child.unref();
    } catch (_) {}
}

function compactMemory() {
    if (typeof global.gc === 'function') {
        try {
            global.gc();
            return true;
        } catch (_) {}
    }
    return false;
}

function initializeMemoryWatcher(options = {}) {
    const targetApp = (options && options.app) || app;
    const targetWebContents = (options && options.webContents) || webContents;
    const targetConfig = (options && options.config) || config;
    const intervalMs = (options && typeof options.intervalMs === 'number' && options.intervalMs > 0) ? options.intervalMs : 60000;
    const pidCooldownMs = (options && typeof options.pidCooldownMs === 'number' && options.pidCooldownMs >= 0) ? options.pidCooldownMs : 10 * 60 * 1000;
    const alertedPids = new Map();

    const watcherTimer = setInterval(() => {
        const win = (options && typeof options.getMainWindow === 'function') ? options.getMainWindow() : null;
        if (!win || win.isDestroyed()) return;

        const cfg = (targetConfig && typeof targetConfig.loadBrowserConfig === 'function')
            ? targetConfig.loadBrowserConfig()
            : null;
        if (cfg && cfg.tab_sleep_timeout_minutes !== undefined && parseInt(cfg.tab_sleep_timeout_minutes, 10) <= 0) {
            return;
        }

        const allWc = (targetWebContents && typeof targetWebContents.getAllWebContents === 'function')
            ? (targetWebContents.getAllWebContents() || [])
            : [];
        const awakeWebviews = allWc.filter((wc) => (
            wc &&
            (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed()) &&
            typeof wc.getType === 'function' &&
            wc.getType() === 'webview'
        ));
        if (awakeWebviews.length <= 1) {
            alertedPids.clear();
            return;
        }

        const nonFocusedWebviewPids = new Set();
        for (const wc of awakeWebviews) {
            try {
                if (typeof wc.isFocused === 'function' && wc.isFocused()) continue;
                if (typeof wc.getOSProcessId === 'function') {
                    const pid = wc.getOSProcessId();
                    if (typeof pid === 'number' && pid > 0) {
                        nonFocusedWebviewPids.add(pid);
                    }
                }
            } catch (_) {}
        }
        for (const pid of alertedPids.keys()) {
            if (!nonFocusedWebviewPids.has(pid)) {
                alertedPids.delete(pid);
            }
        }
        if (nonFocusedWebviewPids.size === 0) return;

        const now = Date.now();
        const metrics = (targetApp && typeof targetApp.getAppMetrics === 'function')
            ? (targetApp.getAppMetrics() || [])
            : [];
        let shouldHibernate = false;
        metrics.forEach((metric) => {
            // Electron returns residentSet in KiB; 200 * 1024 KiB = 200 MB
            if ((metric.type === 'Tab' || metric.type === 'Renderer') &&
                metric.memory &&
                metric.memory.residentSet > 200 * 1024 &&
                nonFocusedWebviewPids.has(metric.pid)) {
                const lastAlert = alertedPids.get(metric.pid) || 0;
                if (now - lastAlert >= pidCooldownMs) {
                    shouldHibernate = true;
                    alertedPids.set(metric.pid, now);
                }
            }
        });
        if (shouldHibernate) {
            win.webContents.send('master-shortcut', 'hibernate-inactive-tabs');
            if (typeof global.gc === 'function') {
                const gcTimer = setTimeout(() => { try { global.gc(); } catch (_) {} }, 1000);
                if (gcTimer && typeof gcTimer.unref === 'function') gcTimer.unref();
            }
        }
    }, intervalMs);
    if (watcherTimer && typeof watcherTimer.unref === 'function') {
        watcherTimer.unref();
    }
    return watcherTimer;
}

function registerSystemToolsIpc(ipcMain, options = {}) {
    const resolveWindow = typeof options.resolveWindow === 'function' ? options.resolveWindow : () => null;
    const sendNotification = typeof options.sendNotification === 'function' ? options.sendNotification : () => {};
    const areNotificationsEnabled = typeof options.areNotificationsEnabled === 'function' ? options.areNotificationsEnabled : () => true;

    ipcMain.on('execute-terminal-command', (event, commandStr) => {
        const sanitised = security.sanitiseTerminalCommand(commandStr);
        if (!sanitised) return;

        clipboard.writeText(sanitised);

        const cfg = config.loadBrowserConfig();
        if (cfg && cfg.sentinel_enabled === true && typeof options.getSentinel === 'function') {
            require('../sentinel/hooks').inspectStagedTerminalCommand(sanitised, {
                getMainWindow: resolveWindow,
                sendNotification,
                sentinel: options.getSentinel(),
                loadBrowserConfig: config.loadBrowserConfig
            }).catch(() => {});
        }

        const platform = process.platform;
        if (platform === 'linux') {
            const envTerm = sanitiseTerminalBinary(process.env.TERMINAL);
            if (envTerm) {
                launchLinuxTerminal(envTerm);
                return;
            }
            if (cachedLinuxTerminal) {
                if (cachedLinuxTerminal === 'xdg-terminal-exec') {
                    launchLinuxTerminal(cachedLinuxTerminal);
                    return;
                }
                fs.promises.access(cachedLinuxTerminal, fs.constants.X_OK)
                    .then(() => launchLinuxTerminal(cachedLinuxTerminal))
                    .catch(async () => {
                        cachedLinuxTerminal = await findLinuxTerminal();
                        launchLinuxTerminal(cachedLinuxTerminal);
                    });
                return;
            }
            findLinuxTerminal().then((chosenTerm) => {
                cachedLinuxTerminal = chosenTerm;
                launchLinuxTerminal(chosenTerm);
            }).catch(() => {});
        } else if (platform === 'darwin') {
            spawn('open', ['-a', 'Terminal'], { detached: true, stdio: 'ignore' }).unref();
        } else if (platform === 'win32') {
            execFile('where', ['wt'], (err) => {
                if (!err) {
                    spawn('wt', [], { detached: true, stdio: 'ignore' }).unref();
                } else {
                    spawn('cmd.exe', [], {
                        detached: true,
                        stdio: 'ignore',
                        windowsHide: false
                    }).unref();
                }
            });
        }
    });

    ipcMain.handle('compact-memory', () => {
        return compactMemory();
    });

    ipcMain.handle('get-media-offload-status', () => {
        return getMediaOffload().detectMediaBinaries();
    });

    ipcMain.on('is-candidate-media-url', (event, url) => {
        event.returnValue = getMediaOffload().isCandidateMediaUrl(url);
    });

    ipcMain.handle('launch-media-offload', async (event, targetUrl) => {
        const cfg = config.loadBrowserConfig();
        if (cfg.media_offload_enabled === false) {
            return { success: false, error: 'Media offload is disabled in browser preferences.' };
        }

        const result = getMediaOffload().spawnMpvProcess(targetUrl, {
            quality: cfg.media_offload_quality || '1080p'
        });

        if (result.success) {
            const win = resolveWindow();
            if (win && !win.isDestroyed() && cfg.media_offload_pause_tab) {
                win.webContents.send('master-shortcut', 'pause-media-offload-tab', result.url);
            }
            if (areNotificationsEnabled()) {
                sendNotification('mpv Media Offload', 'Playing media stream in mpv');
            }
        }

        return result;
    });
}

module.exports = {
    registerSystemToolsIpc,
    compactMemory,
    initializeMemoryWatcher,
    sanitiseTerminalBinary,
    findLinuxTerminal
};
