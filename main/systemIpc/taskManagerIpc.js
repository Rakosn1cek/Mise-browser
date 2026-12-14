const fs = require('node:fs');
const os = require('node:os');
const { app, webContents } = require('electron');

const PROC_CLK_TCK = 100;
const SMAPS_CACHE_TTL_MS = 12000;
const SMAPS_RSS_DELTA_KB = 8192;
const SMAPS_LINE_RE = /^(Rss|Pss|Private_Clean|Private_Dirty|Shared_Clean|Shared_Dirty):\s+(\d+)/;

const DEFAULT_CPU_COUNT = Math.max(
    1,
    typeof os.availableParallelism === 'function'
        ? os.availableParallelism()
        : ((typeof os.cpus === 'function' && Array.isArray(os.cpus())) ? os.cpus().length : 1)
);

const procCpuSamples = new Map();
const procSmapsCache = new Map();

function resetTaskManagerCaches() {
    procCpuSamples.clear();
    procSmapsCache.clear();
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
        const match = line.match(SMAPS_LINE_RE);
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

function registerTaskManagerIpc(ipcMain, options = {}) {
    const resolveWindow = typeof options.resolveWindow === 'function' ? options.resolveWindow : () => null;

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
}

module.exports = {
    registerTaskManagerIpc,
    readProcSmapsRollup,
    readProcStatTicks,
    gatherTaskManagerMetrics,
    resetTaskManagerCaches
};
