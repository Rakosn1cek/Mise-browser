const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { exec, spawn } = require('node:child_process');
const { app, dialog, clipboard, session, net, webContents, nativeImage } = require('electron');
const security = require('../security');
const config = require('./config');
const { threatShield } = require('./threatShield');
const { isPrivateSession } = require('./sessionUtils');
const { fsPathToFileUrl, fileUrlToFsPath } = require('./urlUtils');

let mediaOffloadModule = null;
function getMediaOffload() {
    if (!mediaOffloadModule) mediaOffloadModule = require('./mediaOffload');
    return mediaOffloadModule;
}

let updaterModule = null;
function getUpdater() {
    if (!updaterModule) updaterModule = require('./updater');
    return updaterModule;
}

let certificateInspectorModule = null;
function getCertificateInspector() {
    if (!certificateInspectorModule) certificateInspectorModule = require('./certificateInspector');
    return certificateInspectorModule;
}

let translationModule = null;
function getTranslation() {
    if (!translationModule) translationModule = require('./translation');
    return translationModule;
}

const appDir = path.resolve(__dirname, '..');

const PROC_CLK_TCK = 100;
const SMAPS_CACHE_TTL_MS = 12000;
const SMAPS_RSS_DELTA_KB = 8192;
const PDF_MAX_BYTES = 100 * 1024 * 1024;
const PDF_FETCH_TIMEOUT_MS = 30000;

async function readResponseBufferWithLimit(response, maxBytes = PDF_MAX_BYTES) {
    const contentLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new Error(`PDF payload exceeded maximum allowed size (${contentLength} bytes).`);
    }
    if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
                total += chunk.byteLength;
                if (total > maxBytes) {
                    await reader.cancel().catch(() => {});
                    throw new Error('PDF payload exceeded maximum allowed size.');
                }
                chunks.push(chunk);
            }
        } finally {
            if (typeof reader.releaseLock === 'function') {
                try { reader.releaseLock(); } catch (_) {}
            }
        }
        return Buffer.concat(chunks, total);
    }
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
        throw new Error('PDF payload exceeded maximum allowed size.');
    }
    return Buffer.from(arrayBuffer);
}

const procCpuSamples = new Map();
const procSmapsCache = new Map();

function resetTaskManagerCaches() {
    procCpuSamples.clear();
    procSmapsCache.clear();
}

let cachedReaderDistillerCode = null;
let cachedHinterCode = null;
let cachedLinuxTerminal = null;

const DEFAULT_CPU_COUNT = Math.max(
    1,
    typeof os.availableParallelism === 'function'
        ? os.availableParallelism()
        : ((typeof os.cpus === 'function' && Array.isArray(os.cpus())) ? os.cpus().length : 1)
);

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
        } catch (e) {}
    }
    return false;
}

/**
 * Reads Linux procfs smaps_rollup for accurate PSS, RSS, and USS memory figures in KiB.
 */
async function readProcSmapsRollup(pid, fsModule = fs, options = {}) {
    const targetPlatform = options.platform || process.platform;
    if (targetPlatform !== 'linux') return null;

    const numericPid = Number(pid);
    if (!Number.isInteger(numericPid) || numericPid <= 0) return null;

    const procPath = `/proc/${numericPid}/smaps_rollup`;
    let content = '';
    try {
        if (fsModule.promises && typeof fsModule.promises.readFile === 'function') {
            content = await fsModule.promises.readFile(procPath, 'utf8');
        } else if (typeof fsModule.readFileSync === 'function') {
            content = fsModule.readFileSync(procPath, 'utf8');
        } else {
            return null;
        }
    } catch (_) {
        return null;
    }

    if (!content || typeof content !== 'string') return null;

    let rssKB = 0;
    let pssKB = 0;
    let ussKB = 0;
    let sharedKB = 0;

    const lines = content.split('\n');
    for (const line of lines) {
        const match = line.match(/^(Rss|Pss|Private_Clean|Private_Dirty|Shared_Clean|Shared_Dirty):\s+(\d+)/);
        if (!match) continue;
        const key = match[1];
        const val = parseInt(match[2], 10) || 0;
        if (key === 'Rss') {
            rssKB = val;
        } else if (key === 'Pss') {
            pssKB = val;
        } else if (key === 'Private_Clean' || key === 'Private_Dirty') {
            ussKB += val;
        } else if (key === 'Shared_Clean' || key === 'Shared_Dirty') {
            sharedKB += val;
        }
    }

    if (rssKB <= 0 && pssKB <= 0) return null;
    return { rssKB, pssKB, ussKB, sharedKB };
}

/**
 * Reads cumulative user and kernel CPU ticks from Linux /proc/<pid>/stat.
 */
async function readProcStatTicks(pid, fsModule = fs, options = {}) {
    const targetPlatform = options.platform || process.platform;
    if (targetPlatform !== 'linux') return null;

    const numericPid = Number(pid);
    if (!Number.isInteger(numericPid) || numericPid <= 0) return null;

    const procPath = `/proc/${numericPid}/stat`;
    let content = '';
    try {
        if (fsModule.promises && typeof fsModule.promises.readFile === 'function') {
            content = await fsModule.promises.readFile(procPath, 'utf8');
        } else if (typeof fsModule.readFileSync === 'function') {
            content = fsModule.readFileSync(procPath, 'utf8');
        } else {
            return null;
        }
    } catch (_) {
        return null;
    }

    if (!content || typeof content !== 'string') return null;
    const closeIdx = content.lastIndexOf(') ');
    if (closeIdx === -1) return null;

    const fields = content.slice(closeIdx + 2).trim().split(/\s+/);
    const utime = parseInt(fields[11], 10);
    const stime = parseInt(fields[12], 10);
    if (Number.isNaN(utime) || Number.isNaN(stime)) return null;
    return utime + stime;
}

/**
 * Collects live process CPU and memory metrics alongside webContents process mappings.
 */
async function gatherTaskManagerMetrics(options = {}) {
    const targetApp = options.app || app;
    const targetWebContents = options.webContents || webContents;
    const targetFs = options.fs || fs;
    const targetPlatform = options.platform || process.platform;
    const now = typeof options.now === 'number' ? options.now : Date.now();
    const clkTck = typeof options.clkTck === 'number' && options.clkTck > 0 ? options.clkTck : PROC_CLK_TCK;
    const cpuCount = (typeof options.cpuCount === 'number' && options.cpuCount > 0)
        ? options.cpuCount
        : DEFAULT_CPU_COUNT;
    const useCache = options.useCache !== undefined ? Boolean(options.useCache) : !options.fs;
    const forceSmapsRefresh = Boolean(options.forceSmapsRefresh);

    let mainWindowPid = (typeof options.mainWindowPid === 'number' && options.mainWindowPid > 0)
        ? options.mainWindowPid
        : null;
    if (mainWindowPid === null && typeof options.getMainWindow === 'function') {
        try {
            const mainWin = options.getMainWindow();
            if (mainWin && (typeof mainWin.isDestroyed !== 'function' || !mainWin.isDestroyed()) &&
                mainWin.webContents && typeof mainWin.webContents.getOSProcessId === 'function') {
                const pid = mainWin.webContents.getOSProcessId();
                if (typeof pid === 'number' && pid > 0) {
                    mainWindowPid = pid;
                }
            }
        } catch (_) {
            mainWindowPid = null;
        }
    }

    let appMetrics = [];
    try {
        if (targetApp && typeof targetApp.getAppMetrics === 'function') {
            appMetrics = targetApp.getAppMetrics() || [];
        }
    } catch (_) {
        appMetrics = [];
    }

    const processesByPid = new Map();
    for (const metric of appMetrics) {
        if (!metric || !metric.pid) continue;
        const pid = metric.pid;
        if (processesByPid.has(pid)) continue;

        const type = metric.type || 'Unknown';
        const serviceName = typeof metric.serviceName === 'string' ? metric.serviceName.trim() : '';
        const name = typeof metric.name === 'string' ? metric.name.trim() : '';
        const rawCpu = (metric.cpu && typeof metric.cpu.percentCPUUsage === 'number')
            ? metric.cpu.percentCPUUsage
            : 0;
        const singleCoreCpuPercent = Math.max(0, Math.round(rawCpu * 10) / 10);
        const cpuPercent = Math.max(0, Math.round((singleCoreCpuPercent / cpuCount) * 10) / 10);

        const fallbackRssKB = (metric.memory && typeof metric.memory.residentSet === 'number')
            ? metric.memory.residentSet
            : ((metric.memory && typeof metric.memory.workingSetSize === 'number') ? metric.memory.workingSetSize : 0);
        const fallbackPrivateKB = (metric.memory && typeof metric.memory.privateBytes === 'number' && metric.memory.privateBytes > 0)
            ? metric.memory.privateBytes
            : fallbackRssKB;

        processesByPid.set(pid, {
            pid,
            type,
            serviceName,
            name,
            cpuPercent,
            singleCoreCpuPercent,
            fallbackRssKB,
            fallbackPrivateKB
        });
    }

    const procEntries = Array.from(processesByPid.values());
    const [statTicksResults, smapsResults] = await Promise.all([
        Promise.all(procEntries.map((entry) => readProcStatTicks(entry.pid, targetFs, { platform: targetPlatform }))),
        Promise.all(procEntries.map(async (entry) => {
            if (useCache && !forceSmapsRefresh) {
                const cached = procSmapsCache.get(entry.pid);
                if (cached &&
                    (now - cached.sampledAt < SMAPS_CACHE_TTL_MS) &&
                    Math.abs(entry.fallbackRssKB - cached.fallbackRssKB) < SMAPS_RSS_DELTA_KB) {
                    return cached.smaps;
                }
            }
            const smaps = await readProcSmapsRollup(entry.pid, targetFs, { platform: targetPlatform });
            if (useCache) {
                procSmapsCache.set(entry.pid, {
                    smaps,
                    fallbackRssKB: entry.fallbackRssKB,
                    sampledAt: now
                });
            }
            return smaps;
        }))
    ]);

    if (useCache) {
        for (const pidKey of procCpuSamples.keys()) {
            if (!processesByPid.has(pidKey)) procCpuSamples.delete(pidKey);
        }
        for (const pidKey of procSmapsCache.keys()) {
            if (!processesByPid.has(pidKey)) procSmapsCache.delete(pidKey);
        }
    }

    let totalPssKB = 0;
    let totalRssKB = 0;
    let totalUssKB = 0;
    let sumCpuPercent = 0;
    let sumSingleCoreCpuPercent = 0;

    procEntries.forEach((entry, idx) => {
        const smaps = smapsResults[idx];
        const pssKB = smaps ? smaps.pssKB : entry.fallbackPrivateKB;
        const rssKB = smaps ? smaps.rssKB : entry.fallbackRssKB;
        const ussKB = smaps ? smaps.ussKB : entry.fallbackPrivateKB;

        let singleCoreCpuPercent = entry.singleCoreCpuPercent;
        const ticks = statTicksResults[idx];
        if (useCache && ticks !== null) {
            const prev = procCpuSamples.get(entry.pid);
            if (prev && now > prev.timestampMs) {
                const elapsedSec = (now - prev.timestampMs) / 1000;
                const deltaTicks = Math.max(0, ticks - prev.ticks);
                singleCoreCpuPercent = Math.max(0, Math.round(((deltaTicks * 100) / (clkTck * elapsedSec)) * 10) / 10);
            }
            procCpuSamples.set(entry.pid, { ticks, timestampMs: now });
        }
        const cpuPercent = Math.max(0, Math.round((singleCoreCpuPercent / cpuCount) * 10) / 10);

        totalPssKB += pssKB;
        totalRssKB += rssKB;
        totalUssKB += ussKB;
        sumCpuPercent += cpuPercent;
        sumSingleCoreCpuPercent += singleCoreCpuPercent;

        processesByPid.set(entry.pid, {
            pid: entry.pid,
            type: entry.type,
            serviceName: entry.serviceName,
            name: entry.name,
            cpuPercent,
            singleCoreCpuPercent,
            pssKB,
            rssKB,
            ussKB,
            pssMB: Math.round((pssKB / 1024) * 10) / 10,
            rssMB: Math.round((rssKB / 1024) * 10) / 10,
            ussMB: Math.round((ussKB / 1024) * 10) / 10
        });
    });

    const webContentsMap = {};
    try {
        if (targetWebContents && typeof targetWebContents.getAllWebContents === 'function') {
            const allWc = targetWebContents.getAllWebContents() || [];
            for (const wc of allWc) {
                if (!wc) continue;
                try {
                    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) continue;
                    const id = wc.id;
                    if (id === undefined || id === null) continue;

                    let osPid = null;
                    try {
                        if (typeof wc.getOSProcessId === 'function') {
                            osPid = wc.getOSProcessId();
                        }
                    } catch (_) {
                        osPid = null;
                    }

                    let wcType = '';
                    try {
                        if (typeof wc.getType === 'function') {
                            wcType = wc.getType() || '';
                        }
                    } catch (_) {}

                    if (mainWindowPid === null && wcType === 'window' && typeof osPid === 'number' && osPid > 0) {
                        mainWindowPid = osPid;
                    }

                    let wcUrl = '';
                    try {
                        if (typeof wc.getURL === 'function') {
                            wcUrl = wc.getURL() || '';
                        }
                    } catch (_) {}

                    let wcTitle = '';
                    try {
                        if (typeof wc.getTitle === 'function') {
                            wcTitle = wc.getTitle() || '';
                        }
                    } catch (_) {}

                    const procInfo = osPid ? processesByPid.get(osPid) : null;
                    webContentsMap[id] = {
                        webContentsId: id,
                        pid: osPid || (procInfo ? procInfo.pid : null),
                        type: wcType || (procInfo ? procInfo.type : ''),
                        url: wcUrl,
                        title: wcTitle,
                        cpuPercent: procInfo ? procInfo.cpuPercent : 0,
                        singleCoreCpuPercent: procInfo ? procInfo.singleCoreCpuPercent : 0,
                        pssMB: procInfo ? procInfo.pssMB : 0,
                        rssMB: procInfo ? procInfo.rssMB : 0,
                        ussMB: procInfo ? procInfo.ussMB : 0
                    };
                } catch (_) {}
            }
        }
    } catch (_) {}

    return {
        timestamp: Date.now(),
        mainWindowPid,
        totals: {
            pssMB: Math.round((totalPssKB / 1024) * 10) / 10,
            rssMB: Math.round((totalRssKB / 1024) * 10) / 10,
            ussMB: Math.round((totalUssKB / 1024) * 10) / 10,
            cpuPercent: Math.round(sumCpuPercent * 10) / 10,
            singleCoreCpuPercent: Math.round(sumSingleCoreCpuPercent * 10) / 10,
            cpuCount,
            processCount: processesByPid.size
        },
        processes: Array.from(processesByPid.values()),
        webContentsMap
    };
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
                const gcTimer = setTimeout(() => { try { global.gc(); } catch (e) {} }, 1000);
                if (gcTimer && typeof gcTimer.unref === 'function') gcTimer.unref();
            }
        }
    }, intervalMs);
    if (watcherTimer && typeof watcherTimer.unref === 'function') {
        watcherTimer.unref();
    }
    return watcherTimer;
}

function registerSystemIpc(ipcMain, options = {}) {
    const resolveWindow = () => {
        if (options && typeof options.getMainWindow === 'function') {
            return options.getMainWindow();
        }
        return null;
    };

    getUpdater().setMainWindowGetter(resolveWindow);
    require('./sentinel/ipc').registerSentinelIpc(ipcMain, { getSentinel: options.getSentinel, loadBrowserConfig: config.loadBrowserConfig });

    const sendNotification = (title, body) => {
        if (options && typeof options.sendNotification === 'function') {
            options.sendNotification(title, body);
        }
    };

    const areNotificationsEnabled = () => {
        if (options && typeof options.areNotificationsEnabled === 'function') {
            return options.areNotificationsEnabled();
        }
        return true;
    };

    ipcMain.on('get-webview-preload-path', (event) => {
        event.returnValue = path.join(appDir, 'webview-preload.js');
    });

    ipcMain.on('get-pdf-viewer-path', (event) => {
        event.returnValue = fsPathToFileUrl(path.join(appDir, 'assets', 'pdfjs', 'viewer.html'));
    });

    ipcMain.on('get-pdf-viewer-url', (event, targetUrl) => {
        event.returnValue = security.mintPdfViewerUrl(targetUrl);
    });

    ipcMain.on('get-whats-new-path', (event) => {
        event.returnValue = fsPathToFileUrl(path.join(appDir, 'assets', 'whats-new.html'));
    });

    ipcMain.on('get-welcome-path', (event) => {
        event.returnValue = fsPathToFileUrl(path.join(appDir, 'assets', 'welcome.html'));
    });

    ipcMain.on('get-new-tab-url', (event) => {
        event.returnValue = fsPathToFileUrl(path.join(appDir, 'assets', 'newtab.html'));
    });

    ipcMain.on('get-error-page-path', (event) => {
        event.returnValue = fsPathToFileUrl(path.join(appDir, 'assets', 'error.html'));
    });

    ipcMain.on('get-guest-bootstrap-config', (event, payload) => {
        const protocol = payload && typeof payload.protocol === 'string' ? payload.protocol : '';
        const rawHost = payload && typeof payload.hostname === 'string' ? payload.hostname : '';
        const cleanHost = rawHost.toLowerCase().trim().replace(/\.$/, '');
        if (protocol === 'file:') {
            event.returnValue = {
                isTrusted: true,
                webrtcPolicy: 'default_public_interface_only',
                googleSignInUserAgent: '',
                sentinelSocialGuard: false,
                pdfViewerPath: fsPathToFileUrl(path.join(appDir, 'assets', 'pdfjs', 'viewer.html')),
                errorPagePath: fsPathToFileUrl(path.join(appDir, 'assets', 'error.html')),
                newTabUrl: fsPathToFileUrl(path.join(appDir, 'assets', 'newtab.html'))
            };
            return;
        }
        const isTrusted = security.isTrustedDomain(cleanHost);
        let webrtcPolicy = 'default_public_interface_only';
        let sentinelSocialGuard = false;
        if (!isTrusted) {
            const cfg = config.loadBrowserConfig();
            webrtcPolicy = cfg.webrtc_policy || 'default_public_interface_only';
            sentinelSocialGuard = Boolean(cfg && cfg.sentinel_enabled === true && cfg.sentinel_social_guard === true);
        }
        const googleSignInUserAgent = cleanHost === 'accounts.google.com'
            ? security.getGoogleSignInUserAgent(cleanHost)
            : '';
        event.returnValue = {
            isTrusted,
            webrtcPolicy,
            googleSignInUserAgent,
            sentinelSocialGuard,
            pdfViewerPath: '',
            errorPagePath: '',
            newTabUrl: ''
        };
    });

    ipcMain.handle('read-pdf-data', async (event, payload) => {
        const { token, url: sourceUrl } = payload || {};
        if (!sourceUrl || typeof sourceUrl !== 'string') {
            throw new Error('Invalid PDF URL specified.');
        }

        const senderId = event.sender ? event.sender.id : null;
        const resolvedPdfPath = security.validatePdfAccess(token, sourceUrl, event.sender ? event.sender.getURL() : '', senderId);

        if (sourceUrl.startsWith('file://') || sourceUrl.startsWith('/')) {
            const filePath = sourceUrl.startsWith('file://')
                ? (fileUrlToFsPath(sourceUrl) || '')
                : sourceUrl;
            const safePath = resolvedPdfPath || filePath;
            if (!safePath || !fs.existsSync(safePath)) {
                throw new Error(`Local file not found: ${safePath}`);
            }
            const data = await fs.promises.readFile(safePath);
            return data;
        }

        if (sourceUrl.startsWith('http://') || sourceUrl.startsWith('https://')) {
            const callerSession = event.sender ? event.sender.session : session.defaultSession;
            const netFetch = (callerSession && callerSession.net && typeof callerSession.net.fetch === 'function')
                ? callerSession.net.fetch.bind(callerSession.net)
                : net.fetch;

            const fetchOpts = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
                ? { signal: AbortSignal.timeout(PDF_FETCH_TIMEOUT_MS) }
                : {};
            const response = await netFetch(sourceUrl, fetchOpts);
            if (!response.ok) {
                throw new Error(`Failed to fetch PDF: HTTP ${response.status} ${response.statusText}`);
            }
            return readResponseBufferWithLimit(response, PDF_MAX_BYTES);
        }

        if (sourceUrl.startsWith('data:application/pdf;base64,')) {
            const base64Data = sourceUrl.split(',')[1];
            return Buffer.from(base64Data, 'base64');
        }

        throw new Error(`Unsupported protocol for PDF loading: ${sourceUrl}`);
    });

    ipcMain.handle('save-pdf-file', async (event, payload) => {
        try {
            const { token, options: saveOptions } = payload || {};
            const { url, suggestedName, data } = saveOptions || {};

            const senderId = event.sender ? event.sender.id : null;
            const resolvedPdfPath = security.validatePdfAccess(token, url, event.sender ? event.sender.getURL() : '', senderId);
            const callerSession = event.sender ? event.sender.session : session.defaultSession;
            const isPrivate = isPrivateSession(callerSession, session);

            let cleanName = path.basename(String(suggestedName || 'document.pdf')).replace(/[\0\/\\]/g, '_');
            if (!cleanName || cleanName === '.' || cleanName === '..') cleanName = 'document.pdf';
            if (!cleanName.toLowerCase().endsWith('.pdf')) cleanName += '.pdf';

            const defaultSavePath = path.join(app.getPath('downloads'), cleanName);
            const win = resolveWindow();

            const { canceled, filePath } = await dialog.showSaveDialog(win, {
                title: 'Save PDF Document',
                defaultPath: defaultSavePath,
                filters: [
                    { name: 'PDF Documents', extensions: ['pdf'] },
                    { name: 'All Files', extensions: ['*'] }
                ]
            });

            if (canceled || !filePath) {
                return { success: false, canceled: true };
            }

            if (data && (Buffer.isBuffer(data) || data instanceof Uint8Array || ArrayBuffer.isView(data))) {
                const buf = Buffer.from(data);
                if (buf.byteLength > PDF_MAX_BYTES) {
                    throw new Error('PDF payload exceeded maximum allowed size.');
                }
                await fs.promises.writeFile(filePath, buf);
            } else if (url && (url.startsWith('file://') || url.startsWith('/'))) {
                const srcPath = url.startsWith('file://') ? (fileUrlToFsPath(url) || '') : url;
                await fs.promises.copyFile(resolvedPdfPath || srcPath, filePath);
            } else if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
                const netFetch = (callerSession && callerSession.net && typeof callerSession.net.fetch === 'function')
                    ? callerSession.net.fetch.bind(callerSession.net)
                    : net.fetch;
                const fetchOpts = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
                    ? { signal: AbortSignal.timeout(PDF_FETCH_TIMEOUT_MS) }
                    : {};
                const resp = await netFetch(url, fetchOpts);
                if (!resp.ok) {
                    throw new Error(`Failed to fetch PDF: HTTP ${resp.status} ${resp.statusText}`);
                }
                const pdfBuf = await readResponseBufferWithLimit(resp, PDF_MAX_BYTES);
                await fs.promises.writeFile(filePath, pdfBuf);
            } else {
                throw new Error('No PDF payload or valid source URL provided.');
            }

            const stats = await fs.promises.stat(filePath);
            const record = {
                id: `dl_pdf_${Date.now()}`,
                filename: path.basename(filePath),
                totalBytes: stats.size,
                receivedBytes: stats.size,
                state: 'completed',
                savePath: filePath,
                url: isPrivate ? '' : (url || ''),
                isPrivate
            };

            if (win && !win.isDestroyed()) {
                win.webContents.send('download-done', record);
            }

            if (areNotificationsEnabled()) {
                sendNotification(
                    'PDF Saved',
                    isPrivate ? 'A PDF document was saved in Private mode.' : `${path.basename(filePath)} saved successfully.`
                );
            }

            return { success: true, filePath };
        } catch (err) {
            console.error('Failed to save PDF document:', err);
            return { success: false, error: err.message };
        }
    });

    ipcMain.handle('read-hinter-code', async () => {
        if (cachedHinterCode) return cachedHinterCode;
        try {
            const hinterPath = path.join(appDir, 'hinter.js');
            cachedHinterCode = await fs.promises.readFile(hinterPath, 'utf8');
            return cachedHinterCode;
        } catch (err) {}
        return '';
    });

    ipcMain.handle('read-reader-code', async () => {
        if (cachedReaderDistillerCode) return cachedReaderDistillerCode;
        try {
            const distillerPath = path.join(appDir, 'modules', 'readerDistiller.js');
            cachedReaderDistillerCode = await fs.promises.readFile(distillerPath, 'utf8');
            return cachedReaderDistillerCode;
        } catch (err) {}
        return '';
    });

    ipcMain.on('execute-terminal-command', (event, commandStr) => {
        const sanitised = security.sanitiseTerminalCommand(commandStr);
        if (!sanitised) return;

        clipboard.writeText(sanitised);

        const cfg = config.loadBrowserConfig();
        if (cfg && cfg.sentinel_enabled === true && typeof options.getSentinel === 'function') {
            require('./sentinel/hooks').inspectStagedTerminalCommand(sanitised, {
                getMainWindow: resolveWindow,
                sendNotification,
                sentinel: options.getSentinel(),
                loadBrowserConfig: config.loadBrowserConfig
            }).catch(() => {});
        }

        const platform = process.platform;
        if (platform === 'linux') {
            if (process.env.TERMINAL) {
                launchLinuxTerminal(process.env.TERMINAL);
                return;
            }
            if (cachedLinuxTerminal && (cachedLinuxTerminal === 'xdg-terminal-exec' || fs.existsSync(cachedLinuxTerminal))) {
                launchLinuxTerminal(cachedLinuxTerminal);
                return;
            }
            const emulators = ['kitty', 'alacritty', 'foot', 'ghostty', 'wezterm', 'konsole', 'gnome-terminal', 'terminator', 'xfce4-terminal', 'st', 'xterm'];
            exec('which ' + emulators.join(' '), (err, stdout) => {
                let chosenTerm = '';
                if (stdout) {
                    const validPaths = stdout
                        .trim()
                        .split('\n')
                        .map(p => p.trim())
                        .filter(p => p.startsWith('/') && fs.existsSync(p));
                    if (validPaths.length > 0) {
                        chosenTerm = validPaths[0];
                    }
                }
                if (!chosenTerm) {
                    chosenTerm = 'xdg-terminal-exec';
                }
                cachedLinuxTerminal = chosenTerm;
                launchLinuxTerminal(chosenTerm);
            });
        } else if (platform === 'darwin') {
            spawn('open', ['-a', 'Terminal'], { detached: true, stdio: 'ignore' }).unref();
        } else if (platform === 'win32') {
            exec('where wt', (err) => {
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

    ipcMain.on('get-error-page-url', (event, targetUrl, errorCode, errorDesc) => {
        event.returnValue = security.buildErrorPageUrl(targetUrl, errorCode, errorDesc);
    });

    ipcMain.handle('trust-certificate-host', async (event, payload) => {
        const rawHost = (payload && typeof payload === 'object') ? payload.host : payload;
        const isPrivate = Boolean(payload && typeof payload === 'object' && payload.isPrivate);
        if (!rawHost || typeof rawHost !== 'string' || rawHost.length > 255) return false;
        const cleanHost = rawHost.trim().toLowerCase();
        security.addTrustedCertificate(cleanHost);
        let hostOnly = cleanHost;
        try {
            hostOnly = new URL('https://' + cleanHost).hostname.toLowerCase();
        } catch (_) {}
        if (!isPrivate && security.isLocalOrPrivateHost(hostOnly)) {
            try {
                const cfg = config.loadBrowserConfig();
                const existing = Array.isArray(cfg.trusted_certificates) ? cfg.trusted_certificates : [];
                if (!existing.includes(cleanHost)) {
                    const updated = [...existing, cleanHost];
                    if (typeof config.updateBrowserConfig === 'function') {
                        config.updateBrowserConfig({ trusted_certificates: updated });
                    } else if (typeof config.writeConfigFile === 'function') {
                        config.writeConfigFile({ ...cfg, trusted_certificates: updated });
                    }
                }
            } catch (_) {}
        }
        return true;
    });

    ipcMain.on('is-certificate-trusted-host', (event, host) => {
        if (!host || typeof host !== 'string') {
            event.returnValue = false;
            return;
        }
        const cleanHost = host.trim().toLowerCase();
        let hostOnly = cleanHost;
        try {
            hostOnly = new URL('https://' + cleanHost).hostname.toLowerCase();
        } catch (_) {}
        const trusted = security.getTrustedCertificates();
        event.returnValue = trusted.includes(cleanHost) || trusted.includes(hostOnly);
    });

    ipcMain.handle('inspect-site-certificate', async (event, payload) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return { ok: false, error: 'Invalid certificate inspection payload' };
        }
        const {
            url = '',
            partition = '',
            webContentsId = null,
            isPrivate = false,
            forceLive = false
        } = payload;

        let targetSession = null;
        if (Number.isInteger(webContentsId) && webContentsId > 0) {
            try {
                const wc = webContents.fromId(webContentsId);
                if (wc && (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed()) && wc.session) {
                    targetSession = wc.session;
                }
            } catch (_) {}
        }
        if (!targetSession && typeof partition === 'string' && partition && security.isValidPartitionName(partition)) {
            try {
                targetSession = session.fromPartition(partition);
            } catch (_) {}
        }

        return getCertificateInspector().inspectSiteCertificate({
            url: typeof url === 'string' ? url : '',
            isPrivate: Boolean(isPrivate) || partition === 'MisePrivateProfile' || isPrivateSession(targetSession, session),
            forceLive: Boolean(forceLive),
            session: targetSession
        }, {
            isLocalOrPrivateHost: security.isLocalOrPrivateHost,
            getTrustedCertificates: security.getTrustedCertificates
        });
    });

    ipcMain.handle('revoke-certificate-host', async (event, host) => {
        if (!host || typeof host !== 'string' || host.length > 255) {
            return { success: false, error: 'Invalid host' };
        }
        const cleanHost = host.trim().toLowerCase();
        if (!cleanHost) return { success: false, error: 'Empty host' };
        let hostOnly = cleanHost;
        try {
            hostOnly = new URL('https://' + cleanHost).hostname.toLowerCase();
        } catch (_) {}

        security.removeTrustedCertificate(cleanHost);
        if (hostOnly && hostOnly !== cleanHost) {
            security.removeTrustedCertificate(hostOnly);
        }

        try {
            const cfg = config.loadBrowserConfig();
            const existing = Array.isArray(cfg.trusted_certificates) ? cfg.trusted_certificates : [];
            const filtered = existing.filter((entry) => {
                const norm = String(entry || '').trim().toLowerCase();
                return norm !== cleanHost && norm !== hostOnly;
            });
            if (filtered.length !== existing.length) {
                if (typeof config.updateBrowserConfig === 'function') {
                    config.updateBrowserConfig({ trusted_certificates: filtered });
                } else if (typeof config.writeConfigFile === 'function') {
                    config.writeConfigFile({ ...cfg, trusted_certificates: filtered });
                }
            }
        } catch (_) {}

        return { success: true, host: cleanHost };
    });

    ipcMain.on('is-local-or-private-host', (event, host) => {
        event.returnValue = security.isLocalOrPrivateHost(host);
    });

    ipcMain.on('validate-local-document-path', (event, inputPath) => {
        event.returnValue = security.validateLocalDocumentPath(inputPath);
    });

    ipcMain.on('is-allowed-local-document-url', (event, url) => {
        event.returnValue = security.isAllowedLocalDocumentUrl(url);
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
            if (win && !win.isDestroyed()) {
                if (cfg.media_offload_pause_tab) {
                    win.webContents.send('master-shortcut', 'pause-media-offload-tab', result.url);
                }
            }
            if (areNotificationsEnabled()) {
                sendNotification('mpv Media Offload', 'Playing media stream in mpv');
            }
        }

        return result;
    });

    ipcMain.handle('get-task-manager-metrics', async (event, reqOptions) => {
        const forceSmapsRefresh = Boolean(reqOptions && typeof reqOptions === 'object' && reqOptions.forceRefresh);
        let mainWindowPid = null;
        try {
            const win = resolveWindow();
            if (win && (typeof win.isDestroyed !== 'function' || !win.isDestroyed()) &&
                win.webContents && typeof win.webContents.getOSProcessId === 'function') {
                const pid = win.webContents.getOSProcessId();
                if (typeof pid === 'number' && pid > 0) {
                    mainWindowPid = pid;
                }
            }
        } catch (_) {}
        if (mainWindowPid === null) {
            try {
                if (event && event.sender && typeof event.sender.getOSProcessId === 'function') {
                    const senderPid = event.sender.getOSProcessId();
                    if (typeof senderPid === 'number' && senderPid > 0) {
                        mainWindowPid = senderPid;
                    }
                }
            } catch (_) {}
        }
        return gatherTaskManagerMetrics({ forceSmapsRefresh, mainWindowPid, getMainWindow: resolveWindow });
    });

    ipcMain.handle('get-threat-shield-status', () => threatShield.getStatus());

    ipcMain.handle('threat-shield-bypass-host', (event, host) => threatShield.allowHostForSession(host));

    ipcMain.handle('threat-shield-refresh', async () => {
        const current = threatShield.getStatus();
        if (!current.enabled) {
            return { success: false, error: 'Threat protection is disabled', status: current };
        }
        try {
            await threatShield.refresh();
            return { success: true, status: threatShield.getStatus() };
        } catch (err) {
            return {
                success: false,
                error: err && err.message ? err.message : String(err),
                status: threatShield.getStatus()
            };
        }
    });

    ipcMain.handle('get-workspace-cache-sizes', async (event, workspaces) => {
        return getWorkspaceCacheSizes(workspaces, options.getSessionForContext);
    });

    ipcMain.handle('purge-workspace-cache', async (event, payload) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return { success: false, workspace: '', reclaimedBytes: 0, error: 'Invalid payload' };
        }
        return purgeWorkspaceCache(payload.workspace, options.getSessionForContext);
    });

    ipcMain.handle('mise:get-translation-config', async () => {
        const cfg = config.loadBrowserConfig();
        return {
            enabled: cfg.translation_enabled === true,
            provider: cfg.translation_provider || 'libretranslate',
            endpoint: cfg.translation_endpoint || '',
            targetLanguage: cfg.translation_target_language || 'en',
            warningAcknowledged: cfg.translation_warning_acknowledged === true
        };
    });

const MAX_FAVICON_FETCH_BYTES = 256 * 1024;
const MAX_FAVICON_RAW_BYTES = 64 * 1024;
const MAX_FAVICON_DATA_URI_LENGTH = 96 * 1024;
const FAVICON_FETCH_TIMEOUT_MS = 5000;
const FAVICON_CACHE_MAX_ENTRIES = 200;
const ALLOWED_FAVICON_MIMES = new Set([
    'image/png',
    'image/x-icon',
    'image/vnd.microsoft.icon',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/bmp',
    'image/avif'
]);
const FAVICON_MIME_ALIASES = new Map([
    ['image/jpg', 'image/jpeg'],
    ['image/ico', 'image/x-icon'],
    ['image/icon', 'image/x-icon'],
    ['application/ico', 'image/x-icon']
]);
const partitionFaviconCache = new Map();

function sniffRasterFaviconMime(buf) {
    if (!buf || buf.byteLength < 4) return null;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return 'image/x-icon';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
    if (
        buf.byteLength >= 12 &&
        buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
        buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
        return 'image/webp';
    }
    return null;
}

function getCachedPartitionFavicon(key) {
    if (!partitionFaviconCache.has(key)) return undefined;
    const val = partitionFaviconCache.get(key);
    partitionFaviconCache.delete(key);
    partitionFaviconCache.set(key, val);
    return val;
}

function setCachedPartitionFavicon(key, dataUri) {
    if (partitionFaviconCache.has(key)) {
        partitionFaviconCache.delete(key);
    } else if (partitionFaviconCache.size >= FAVICON_CACHE_MAX_ENTRIES) {
        const oldest = partitionFaviconCache.keys().next().value;
        if (oldest !== undefined) partitionFaviconCache.delete(oldest);
    }
    partitionFaviconCache.set(key, dataUri);
}

async function fetchPartitionFavicon(rawUrl, partitionName) {
    if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) return null;
    if (typeof partitionName !== 'string' || !partitionName || partitionName === 'MisePrivateProfile') return null;
    if (!security.isValidPartitionName(partitionName)) return null;

    let currentUrl;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        currentUrl = parsed.toString();
    } catch (_) {
        return null;
    }

    const cacheKey = `${partitionName}|${currentUrl}`;
    const cached = getCachedPartitionFavicon(cacheKey);
    if (cached !== undefined) return cached;

    let targetSession = null;
    try {
        targetSession = session.fromPartition(partitionName);
    } catch (_) {
        return null;
    }
    if (!targetSession || isPrivateSession(targetSession, session) || typeof targetSession.fetch !== 'function') {
        return null;
    }

    const initialIsPrivate = security.isLocalOrPrivateHost(new URL(currentUrl).hostname);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FAVICON_FETCH_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();

    try {
        let response = null;
        for (let hop = 0; hop <= 3; hop += 1) {
            response = await targetSession.fetch(currentUrl, {
                credentials: 'include',
                redirect: 'manual',
                headers: {
                    Accept: 'image/png,image/webp,image/x-icon,image/*;q=0.8,*/*;q=0.5'
                },
                signal: controller.signal
            });
            if (response && response.status >= 300 && response.status < 400) {
                const loc = response.headers?.get?.('location');
                if (!loc || hop === 3) return null;
                let nextParsed;
                try {
                    nextParsed = new URL(loc, currentUrl);
                } catch (_) {
                    return null;
                }
                if (nextParsed.protocol !== 'http:' && nextParsed.protocol !== 'https:') return null;
                if (currentUrl.startsWith('https://') && nextParsed.protocol === 'http:') return null;
                if (!initialIsPrivate && security.isLocalOrPrivateHost(nextParsed.hostname)) return null;
                currentUrl = nextParsed.toString();
                continue;
            }
            break;
        }
        if (!response || !response.ok) return null;

        const rawMime = (response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
        if (rawMime && (rawMime.includes('svg') || rawMime.includes('html') || rawMime.includes('xml') || rawMime.includes('javascript'))) {
            return null;
        }

        const buf = await readResponseBufferWithLimit(response, MAX_FAVICON_FETCH_BYTES);
        if (!buf || buf.byteLength === 0 || buf.byteLength > MAX_FAVICON_FETCH_BYTES) return null;

        const mappedMime = FAVICON_MIME_ALIASES.get(rawMime) || rawMime;
        let mime = ALLOWED_FAVICON_MIMES.has(mappedMime) ? mappedMime : null;
        if (!mime && (!rawMime || rawMime === 'application/octet-stream' || rawMime === 'text/plain' || rawMime === 'binary/octet-stream')) {
            mime = sniffRasterFaviconMime(buf);
        }

        let finalBuf = buf;
        let decodedRaster = false;
        if (nativeImage && typeof nativeImage.createFromBuffer === 'function') {
            try {
                const img = nativeImage.createFromBuffer(buf);
                if (img && typeof img.isEmpty === 'function' && !img.isEmpty()) {
                    decodedRaster = true;
                    const size = typeof img.getSize === 'function' ? img.getSize() : { width: 0, height: 0 };
                    const resized = (size.width > 32 || size.height > 32)
                        ? img.resize({ width: 32, height: 32, quality: 'good' })
                        : img;
                    const pngBuf = typeof resized.toPNG === 'function' ? resized.toPNG() : null;
                    if (pngBuf && pngBuf.byteLength > 0 && (pngBuf.byteLength < buf.byteLength || buf.byteLength > MAX_FAVICON_RAW_BYTES)) {
                        finalBuf = pngBuf;
                        mime = 'image/png';
                    }
                }
            } catch (_) {}
        }

        if (!mime && decodedRaster) {
            mime = sniffRasterFaviconMime(finalBuf) || 'image/png';
        }
        if (!mime || !ALLOWED_FAVICON_MIMES.has(mime)) return null;
        if (!finalBuf || finalBuf.byteLength === 0 || finalBuf.byteLength > MAX_FAVICON_RAW_BYTES) return null;

        const dataUri = `data:${mime};base64,${finalBuf.toString('base64')}`;
        if (dataUri.length > MAX_FAVICON_DATA_URI_LENGTH) return null;
        setCachedPartitionFavicon(cacheKey, dataUri);
        return dataUri;
    } catch (_) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

    ipcMain.handle('mise:translate-text', async (event, payload) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return { ok: false, error: 'Invalid translation payload.' };
        }
        const cfg = config.loadBrowserConfig();
        if (cfg.translation_enabled !== true) {
            return { ok: false, disabled: true, error: 'Translation is disabled in Preferences.' };
        }
        const targetLang = typeof payload.targetLang === 'string' ? payload.targetLang : undefined;
        return getTranslation().translateText(payload.text, { targetLang, config: cfg });
    });

    ipcMain.handle('fetch-partition-favicon', async (event, payload) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
        return fetchPartitionFavicon(payload.url, payload.partition);
    });
}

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
    const seenSessions = new Set();
    let totalBytes = 0;

    for (const ws of workspaces.slice(0, 50)) {
        if (typeof ws !== 'string' || !ws.trim() || ws.length > 100) continue;
        try {
            const ses = getSessionForContext({ workspace: ws });
            if (!ses || isPrivateSession(ses, sessionApi)) {
                sizes[ws] = 0;
                continue;
            }
            const bytes = await readSafeCacheSize(ses);
            sizes[ws] = bytes;
            if (!seenSessions.has(ses)) {
                seenSessions.add(ses);
                totalBytes += bytes;
            }
        } catch (_) {
            sizes[ws] = 0;
        }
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

module.exports = {
    registerSystemIpc,
    initializeMemoryWatcher,
    compactMemory,
    readProcSmapsRollup,
    readProcStatTicks,
    resetTaskManagerCaches,
    gatherTaskManagerMetrics,
    getWorkspaceCacheSizes,
    purgeWorkspaceCache,
    purgeAllWorkspaceCaches,
    handleBeforeQuitCachePurge,
    resetQuitCachePurgeState
};
