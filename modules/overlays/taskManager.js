// modules/overlays/taskManager.js
// Keyboard-driven Task Manager Overlay (Tab Resource Inspector)

import { state } from '../state.js';
import { escapeHtml, focusActiveWebview, showNotificationToast } from '../utils.js';
import { ensureOverlayMounted, mountOverlaySync } from '../templateLoader.js';
import {
    hibernateTab,
    hibernateInactiveTabs,
    renderWorkspaceUI,
    switchTabFocus,
    handleTabRemoval,
    destroyGuestWebview
} from '../webview.js';
import { isSplitActive, getSplitState } from '../splitView.js';
import { setTargetUrl } from '../statusBar.js';
import { resolveWorkspaceVisual } from '../workspaceVisuals.js';

const POLL_INTERVAL_MS = 2000;
const STORAGE_CACHE_TTL_MS = 15000;

let latestMetrics = null;
let latestStorageSnapshot = { totalBytes: 0, workspaces: {}, cookieCounts: {}, fetchedAt: 0 };
let tabRows = [];
let selectedIndex = 0;
let pollTimerId = null;
let isRefreshing = false;
let isFetchingStorage = false;
let storageDrawerExpanded = false;
let lastRenderedStructureKey = '';
let lastRenderedStorageKey = '';

export function formatCacheBytes(bytes) {
    const val = Number(bytes);
    if (!Number.isFinite(val) || val <= 0) return '0 B';
    if (val < 1024) return `${Math.round(val)} B`;
    if (val < 1024 * 1024) return `${(val / 1024).toFixed(1)} KB`;
    if (val < 1024 * 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(1)} MB`;
    return `${(val / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function setTextIfChanged(el, value) {
    if (el && el.textContent !== value) {
        el.textContent = value;
    }
}

function buildStructureSignature(rows) {
    return rows.map((row) => {
        const visual = resolveWorkspaceVisual(row.workspace, state.sessionState);
        return [
            row.isSystem ? 'system' : 'tab',
            row.workspace,
            row.tabIndex,
            row.title,
            row.url,
            row.isSleeping ? 1 : 0,
            row.isActive ? 1 : 0,
            row.isPinned ? 1 : 0,
            row.isAudible ? 1 : 0,
            row.pid || '',
            row.sharedCount,
            visual.color,
            visual.glyph
        ].join('\0');
    }).join('\n');
}

function patchTaskManagerRowsInPlace(listEl, rows) {
    const rowEls = listEl.querySelectorAll('.task-manager-row');
    if (!rowEls || rowEls.length !== rows.length) return false;

    const cellPairs = [];
    for (let i = 0; i < rowEls.length; i++) {
        const rowEl = rowEls[i];
        if (!rowEl || typeof rowEl.querySelector !== 'function') return false;
        const cpuCell = rowEl.querySelector('.tm-cpu-cell');
        const memCell = rowEl.querySelector('.tm-mem-cell');
        if (!cpuCell || !memCell) return false;
        cellPairs.push({ rowEl, cpuCell, memCell });
    }

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const { rowEl, cpuCell, memCell } = cellPairs[i];
        const isSelected = i === selectedIndex;

        if (rowEl.classList && typeof rowEl.classList.contains === 'function') {
            if (rowEl.classList.contains('selected') !== isSelected) {
                rowEl.classList.toggle('selected', isSelected);
            }
        }
        const ariaVal = isSelected ? 'true' : 'false';
        if (typeof rowEl.getAttribute === 'function' && typeof rowEl.setAttribute === 'function') {
            if (rowEl.getAttribute('aria-selected') !== ariaVal) {
                rowEl.setAttribute('aria-selected', ariaVal);
            }
        }

        const cpuText = `${row.cpuPercent.toFixed(1)}%`;
        const cpuClassName = `tm-cpu-cell ${getCpuSeverityClass(row.cpuPercent, row.isSleeping)}`;
        const cpuTitle = `${row.cpuPercent.toFixed(1)}% total CPU usage`;
        setTextIfChanged(cpuCell, cpuText);
        if (cpuCell.className !== cpuClassName) {
            cpuCell.className = cpuClassName;
        }
        if (cpuCell.title !== cpuTitle) {
            cpuCell.title = cpuTitle;
        }

        const primaryEl = memCell.querySelector('.tm-mem-primary');
        const subEl = memCell.querySelector('.tm-mem-sub');
        const memPrimaryText = `${row.memoryMB.toFixed(1)} MB`;
        const memSubText = row.isSleeping ? 'Hibernated' : `${row.rssMB.toFixed(0)}M RSS`;
        if (primaryEl && subEl) {
            setTextIfChanged(primaryEl, memPrimaryText);
            setTextIfChanged(subEl, memSubText);
        } else {
            setTextIfChanged(memCell, memPrimaryText);
        }

        const memClassName = `tm-mem-cell ${getMemorySeverityClass(row.memoryMB, row.isSleeping)}`;
        const memTitle = row.isSleeping
            ? 'Hibernated tab (DOM detached)'
            : `PSS: ${row.memoryMB.toFixed(1)} MB | RSS: ${row.rssMB.toFixed(1)} MB | USS: ${row.ussMB.toFixed(1)} MB`;
        if (memCell.className !== memClassName) {
            memCell.className = memClassName;
        }
        if (memCell.title !== memTitle) {
            memCell.title = memTitle;
        }
    }

    return true;
}

function setStatusFeedback(message) {
    if (!message) return;
    if (typeof setTargetUrl === 'function') {
        setTargetUrl(message, 3200);
    }
    if (typeof showNotificationToast === 'function') {
        showNotificationToast(message, 'fa-gauge-high');
    }
}

function getCpuSeverityClass(cpuPercent, isSleeping) {
    if (isSleeping) return 'tm-metric-idle';
    if (cpuPercent >= 25) return 'tm-metric-high';
    if (cpuPercent >= 8) return 'tm-metric-med';
    return 'tm-metric-low';
}

function getMemorySeverityClass(memMB, isSleeping) {
    if (isSleeping) return 'tm-metric-idle';
    if (memMB >= 250) return 'tm-metric-high';
    if (memMB >= 120) return 'tm-metric-med';
    return 'tm-metric-low';
}

function resolveOrderedWorkspaces() {
    const workspaces = state.sessionState?.workspaces || {};
    const currentWS = state.sessionState?.current_workspace || 'Workspace 1';
    const ordered = [];

    if (Object.prototype.hasOwnProperty.call(workspaces, currentWS)) {
        ordered.push(currentWS);
    }

    for (const wsName of Object.keys(workspaces)) {
        if (wsName === currentWS) continue;
        const urls = workspaces[wsName] || [];
        if (wsName === 'Private' && urls.length === 0) continue;
        ordered.push(wsName);
    }

    return ordered;
}

function resolveActiveTabIndex(currentWS) {
    const urls = state.sessionState?.workspaces?.[currentWS] || [];
    if (typeof document !== 'undefined') {
        const activeLi = document.querySelector('#TabList li.selected');
        if (activeLi) {
            const tabItems = Array.from(document.querySelectorAll('#TabList li'));
            const domIdx = tabItems.indexOf(activeLi);
            if (domIdx >= 0 && domIdx < urls.length) {
                return domIdx;
            }
        }
    }
    const saved = state.sessionState?.active_tabs?.[currentWS];
    if (typeof saved === 'number' && saved >= 0 && saved < urls.length) {
        return saved;
    }
    return 0;
}

function safelyReadWebviewIds(webview) {
    let wcId = webview?.__miseWcId ?? null;
    let osPid = webview?.__misePid ?? null;
    if (!webview || webview.__miseDestroyed) {
        return { wcId, osPid };
    }

    if (wcId === null && typeof webview.getWebContentsId === 'function') {
        try {
            const rawId = webview.getWebContentsId();
            if (typeof rawId === 'number' && rawId >= 0) {
                wcId = rawId;
                webview.__miseWcId = wcId;
            }
        } catch (_) {
            wcId = null;
        }
    }

    if (osPid === null && typeof webview.getOSProcessId === 'function') {
        try {
            const rawPid = webview.getOSProcessId();
            if (typeof rawPid === 'number' && rawPid > 0) {
                osPid = rawPid;
                webview.__misePid = osPid;
            }
        } catch (_) {
            osPid = null;
        }
    }

    return { wcId, osPid };
}

function safelyReadWebviewTitle(webview) {
    if (!webview || webview.__miseDestroyed) return '';
    if (webview.__miseCachedTitle) return webview.__miseCachedTitle;
    if (typeof webview.getTitle !== 'function') return '';
    try {
        const liveTitle = webview.getTitle();
        if (liveTitle && liveTitle !== 'about:blank') {
            webview.__miseCachedTitle = liveTitle;
            return liveTitle;
        }
    } catch (_) {}
    return '';
}

function safelyReadWebviewAudible(webview) {
    if (!webview || webview.__miseDestroyed || typeof webview.isCurrentlyAudible !== 'function') {
        return false;
    }
    try {
        return !!webview.isCurrentlyAudible();
    } catch (_) {
        return false;
    }
}

const UTILITY_SERVICE_CATALOG = [
    { tokens: ['networkservice', 'network service'], title: 'Network Service', url: 'mise://core/network', order: 1 },
    { tokens: ['storageservice', 'storage service'], title: 'Storage Service', url: 'mise://core/storage', order: 2 },
    { tokens: ['audioservice', 'audio service'], title: 'Audio Service', url: 'mise://core/audio', order: 3 },
    { tokens: ['data_decoder', 'datadecoderservice', 'data decoder'], title: 'Data Decoder Service', url: 'mise://core/data-decoder', order: 4 },
    { tokens: ['video_capture', 'videocaptureservice', 'video capture'], title: 'Video Capture Service', url: 'mise://core/video-capture', order: 5 },
    { tokens: ['cdmservice', 'content decryption module'], title: 'Content Decryption Service', url: 'mise://core/cdm', order: 6 },
    { tokens: ['proxy_resolver', 'proxyresolver', 'proxy resolver'], title: 'Proxy Resolver Service', url: 'mise://core/proxy-resolver', order: 7 }
];

function resolveUtilityProcessMeta(proc) {
    const serviceName = typeof proc?.serviceName === 'string' ? proc.serviceName.trim() : '';
    const rawName = typeof proc?.name === 'string' ? proc.name.trim() : '';
    const serviceLower = serviceName.toLowerCase();
    const nameLower = rawName.toLowerCase();

    for (const candidate of [serviceLower, nameLower]) {
        if (!candidate) continue;
        for (const entry of UTILITY_SERVICE_CATALOG) {
            if (entry.tokens.some((token) => candidate.includes(token))) {
                return { title: entry.title, url: entry.url, order: entry.order };
            }
        }
    }

    if (rawName && nameLower !== 'utility' && nameLower !== 'utility process') {
        const slug = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'utility';
        return { title: rawName, url: `mise://core/utility/${slug}`, order: 50 };
    }

    if (serviceName) {
        const shortSeg = serviceName.split('.').pop() || serviceName;
        const formatted = shortSeg
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/_/g, ' ')
            .trim();
        const slug = formatted.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'utility';
        return { title: formatted || 'Utility Service', url: `mise://core/utility/${slug}`, order: 50 };
    }

    return { title: 'Utility Service', url: 'mise://core/utility', order: 99 };
}

/**
 * Builds ordered resource rows: Browser infrastructure processes followed by workspace tabs.
 */
export function buildTaskManagerTabRows(metricsData = null) {
    const workspaces = state.sessionState?.workspaces || {};
    const currentWS = state.sessionState?.current_workspace || 'Workspace 1';
    const activeIdx = resolveActiveTabIndex(currentWS);
    const splitActive = isSplitActive(currentWS);
    const split = getSplitState(currentWS);
    const orderedWorkspaces = resolveOrderedWorkspaces();

    const webContentsMap = metricsData?.webContentsMap || {};
    const processList = Array.isArray(metricsData?.processes) ? metricsData.processes : [];
    const processByPid = new Map();
    for (const proc of processList) {
        if (proc && proc.pid) {
            processByPid.set(proc.pid, proc);
        }
    }

    const rawRows = [];
    const claimedWcIds = new Set();

    for (const wsName of orderedWorkspaces) {
        const urls = workspaces[wsName] || [];
        for (let tabIdx = 0; tabIdx < urls.length; tabIdx++) {
            const url = urls[tabIdx] || '';
            const sleepRecord = state.tabSleepStates?.[wsName]?.[tabIdx] || null;
            const webview = state.activeViewsCache?.[wsName]?.[tabIdx] || null;
            const isSleeping = Boolean(sleepRecord) || !webview;
            const isActive = (wsName === currentWS) && (
                tabIdx === activeIdx ||
                (splitActive && (tabIdx === split.primaryIdx || tabIdx === split.secondaryIdx))
            );
            const isPinned = Boolean(state.tabPinned?.[wsName]?.[tabIdx]);
            const isAudible = Boolean(state.tabMediaAudible?.[wsName]?.[tabIdx]);

            const liveTitle = !isSleeping ? safelyReadWebviewTitle(webview) : '';
            const title = state.activeTitlesCache?.[wsName]?.[tabIdx] ||
                sleepRecord?.title ||
                liveTitle ||
                url ||
                'New Tab';

            const { wcId, osPid } = !isSleeping ? safelyReadWebviewIds(webview) : { wcId: null, osPid: null };
            let procInfo = null;

            if (!isSleeping && wcId !== null && webContentsMap[wcId]) {
                procInfo = webContentsMap[wcId];
                claimedWcIds.add(String(wcId));
            } else if (!isSleeping && osPid !== null && processByPid.has(osPid)) {
                procInfo = processByPid.get(osPid);
            }

            rawRows.push({
                workspace: wsName,
                tabIndex: tabIdx,
                url,
                title,
                isSystem: false,
                isSleeping,
                isActive,
                isPinned,
                isAudible,
                wcId,
                osPid,
                procInfo
            });
        }
    }

    // Fallback URL matching for awake webviews whose IDs were unavailable before dom-ready
    const webviewEntries = Object.entries(webContentsMap);
    for (const row of rawRows) {
        if (row.isSleeping || row.procInfo) continue;
        for (const [entryId, entry] of webviewEntries) {
            if (claimedWcIds.has(String(entryId))) continue;
            if (entry && entry.type === 'webview' && entry.url && entry.url === row.url) {
                row.procInfo = entry;
                claimedWcIds.add(String(entryId));
                break;
            }
        }
    }

    const pidShareCounts = new Map();
    const tabClaimedPids = new Set();
    for (const row of rawRows) {
        if (row.isSleeping) continue;
        const resolvedPid = row.procInfo?.pid || row.osPid || null;
        if (resolvedPid) {
            pidShareCounts.set(resolvedPid, (pidShareCounts.get(resolvedPid) || 0) + 1);
            tabClaimedPids.add(resolvedPid);
        }
    }

    const typePriority = {
        'Browser': 1,
        'GPU': 2,
        'Renderer': 3,
        'Tab': 3,
        'Utility': 4,
        'Zygote': 5
    };

    let hostWindowPid = (typeof metricsData?.mainWindowPid === 'number' && metricsData.mainWindowPid > 0)
        ? metricsData.mainWindowPid
        : null;
    if (hostWindowPid === null) {
        for (const entry of Object.values(webContentsMap)) {
            if (entry && entry.type === 'window' && typeof entry.pid === 'number' && entry.pid > 0) {
                hostWindowPid = entry.pid;
                break;
            }
        }
    }

    const systemRowMetaByPid = new Map();
    const systemRows = [];
    for (const proc of processList) {
        if (!proc || !proc.pid) continue;
        if (tabClaimedPids.has(proc.pid)) continue;

        let title = 'System Service';
        let url = 'mise://core/system';
        const pType = proc.type || 'System';
        let priority = typePriority[pType] || 99;
        let subOrder = 0;

        if (pType === 'Browser') {
            title = 'Browser (Main Process)';
            url = 'mise://core/main';
        } else if (pType === 'GPU') {
            title = 'GPU Compositor';
            url = 'mise://core/gpu';
        } else if (pType === 'Utility') {
            const utilMeta = resolveUtilityProcessMeta(proc);
            title = utilMeta.title;
            url = utilMeta.url;
            subOrder = utilMeta.order;
        } else if (pType === 'Renderer' || pType === 'Tab') {
            if (hostWindowPid !== null && proc.pid === hostWindowPid) {
                title = 'Mise Interface (Renderer)';
                url = 'mise://ui/chrome';
            } else {
                title = 'Subframe / Worker (Renderer)';
                url = 'mise://renderer/subframe';
                priority = 6;
            }
        } else if (pType === 'Zygote') {
            title = 'Zygote Daemon';
            url = 'mise://core/zygote';
        } else {
            title = `System (${pType})`;
            url = `mise://core/${String(pType).toLowerCase()}`;
        }

        systemRowMetaByPid.set(proc.pid, { priority, subOrder });
        systemRows.push({
            workspace: 'System',
            tabIndex: -1,
            url,
            title,
            serviceName: typeof proc.serviceName === 'string' ? proc.serviceName : '',
            isSystem: true,
            isSleeping: false,
            isActive: false,
            isPinned: true,
            isAudible: false,
            pid: proc.pid,
            sharedCount: 1,
            cpuPercent: Number(proc.cpuPercent) || 0,
            singleCoreCpuPercent: Number(proc.singleCoreCpuPercent) || 0,
            memoryMB: Number(proc.pssMB ?? proc.rssMB) || 0,
            rssMB: Number(proc.rssMB) || 0,
            ussMB: Number(proc.ussMB) || 0,
            statusLabel: 'System'
        });
    }

    systemRows.sort((a, b) => {
        const metaA = systemRowMetaByPid.get(a.pid) || { priority: 99, subOrder: 0 };
        const metaB = systemRowMetaByPid.get(b.pid) || { priority: 99, subOrder: 0 };
        return (metaA.priority - metaB.priority) || (metaA.subOrder - metaB.subOrder) || (a.pid - b.pid);
    });

    const formattedTabRows = rawRows.map((row) => {
        const pid = row.isSleeping ? null : (row.procInfo?.pid || row.osPid || null);
        const cpuPercent = row.isSleeping ? 0 : (Number(row.procInfo?.cpuPercent) || 0);
        const singleCoreCpuPercent = row.isSleeping ? 0 : (Number(row.procInfo?.singleCoreCpuPercent) || 0);
        const memoryMB = row.isSleeping ? 0 : (Number(row.procInfo?.pssMB ?? row.procInfo?.rssMB) || 0);
        const rssMB = row.isSleeping ? 0 : (Number(row.procInfo?.rssMB) || 0);
        const ussMB = row.isSleeping ? 0 : (Number(row.procInfo?.ussMB) || 0);
        const sharedCount = pid ? (pidShareCounts.get(pid) || 1) : 1;

        let statusLabel = 'Awake';
        if (row.isSleeping) {
            statusLabel = 'Hibernated';
        } else if (row.isActive) {
            statusLabel = 'Active';
        }

        return {
            workspace: row.workspace,
            tabIndex: row.tabIndex,
            url: row.url,
            title: row.title,
            isSystem: false,
            isSleeping: row.isSleeping,
            isActive: row.isActive,
            isPinned: row.isPinned,
            isAudible: row.isAudible,
            pid,
            sharedCount,
            cpuPercent,
            singleCoreCpuPercent,
            memoryMB,
            rssMB,
            ussMB,
            statusLabel
        };
    });

    return [...systemRows, ...formattedTabRows];
}

function updateVisualSelection(scrollIntoView = false) {
    if (typeof document === 'undefined') return;
    const listEl = document.getElementById('TaskManagerTabList');
    if (!listEl) return;

    const rowEls = listEl.querySelectorAll('.task-manager-row');
    rowEls.forEach((el, idx) => {
        const isSelected = idx === selectedIndex;
        el.classList.toggle('selected', isSelected);
        if (typeof el.setAttribute === 'function') {
            el.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        }
        if (isSelected && scrollIntoView && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'nearest' });
        }
    });
}

/**
 * Renders totals summary cards and per-tab resource rows into the Task Manager DOM.
 */
export function renderTaskManagerUI(metricsData = latestMetrics) {
    if (typeof document === 'undefined') return;

    const totals = metricsData?.totals || {
        pssMB: 0,
        rssMB: 0,
        ussMB: 0,
        cpuPercent: 0,
        singleCoreCpuPercent: 0,
        cpuCount: 1,
        processCount: 0
    };

    const pssEl = document.getElementById('TaskManagerTotalPss');
    const rssEl = document.getElementById('TaskManagerTotalRss');
    const ussEl = document.getElementById('TaskManagerTotalUss');
    const cpuEl = document.getElementById('TaskManagerTotalCpu');
    const procCountEl = document.getElementById('TaskManagerProcessCount');

    if (pssEl) setTextIfChanged(pssEl, `${Number(totals.pssMB || 0).toFixed(1)} MB`);
    if (rssEl) setTextIfChanged(rssEl, `${Number(totals.rssMB || 0).toFixed(1)} MB`);
    if (ussEl) setTextIfChanged(ussEl, `${Number(totals.ussMB || 0).toFixed(1)} MB`);
    if (cpuEl) {
        const cpuText = `${Number(totals.cpuPercent || 0).toFixed(1)}%`;
        setTextIfChanged(cpuEl, cpuText);
        const cpuCountText = totals.cpuCount ? ` across ${totals.cpuCount} CPUs` : '';
        const singleCoreText = totals.singleCoreCpuPercent !== undefined
            ? ` (${Number(totals.singleCoreCpuPercent).toFixed(1)}% single-core equivalent)`
            : '';
        cpuEl.title = `Total CPU usage normalised to 100% system capacity${cpuCountText}.${singleCoreText}`;
    }
    if (procCountEl) setTextIfChanged(procCountEl, String(totals.processCount || 0));
    renderWorkspaceStorageSection(latestStorageSnapshot);

    tabRows = buildTaskManagerTabRows(metricsData);
    if (tabRows.length === 0) {
        selectedIndex = 0;
    } else {
        selectedIndex = Math.max(0, Math.min(tabRows.length - 1, selectedIndex));
    }
    state.taskManagerSelectionIdx = selectedIndex;

    const listEl = document.getElementById('TaskManagerTabList');
    const emptyEl = document.getElementById('TaskManagerEmptyState');
    if (!listEl) return;

    if (tabRows.length === 0) {
        if (listEl.innerHTML !== '') listEl.innerHTML = '';
        lastRenderedStructureKey = '';
        listEl.style.display = 'none';
        if (emptyEl) emptyEl.style.display = 'block';
        return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    listEl.style.display = 'flex';

    const structureKey = buildStructureSignature(tabRows);
    if (structureKey === lastRenderedStructureKey && patchTaskManagerRowsInPlace(listEl, tabRows)) {
        return;
    }

    const prevScrollTop = listEl.scrollTop || 0;

    const markup = tabRows.map((row, idx) => {
        const isSelected = idx === selectedIndex;
        const visual = resolveWorkspaceVisual(row.workspace, state.sessionState);
        const safeWs = escapeHtml(row.workspace);
        const safeGlyph = row.isSystem ? '⚙' : escapeHtml(visual.glyph);
        const safeTitle = escapeHtml(row.title);
        const safeUrl = escapeHtml(row.url);

        let statusClass = 'awake';
        if (row.isSystem) statusClass = 'system';
        else if (row.isSleeping) statusClass = 'sleeping';
        else if (row.isActive) statusClass = 'active';

        const pidText = row.pid ? `PID ${row.pid}` : row.statusLabel;
        let statusTitle = `${row.statusLabel}${row.pid ? ` - PID ${row.pid}` : ''}`;
        if (row.isSystem) {
            if (row.url === 'mise://renderer/subframe') {
                statusTitle = `Site-isolated subframe or worker process (PID ${row.pid})`;
            } else if (row.serviceName) {
                statusTitle = `Chromium utility service (${row.serviceName}, PID ${row.pid})`;
            } else {
                statusTitle = `Core system process (PID ${row.pid})`;
            }
        } else if (row.pid && row.sharedCount > 1) {
            statusTitle = `${row.statusLabel} - Process PID ${row.pid} (shared across ${row.sharedCount} tabs)`;
        }

        const cpuClass = getCpuSeverityClass(row.cpuPercent, row.isSleeping);
        const cpuTitle = `${row.cpuPercent.toFixed(1)}% total CPU usage`;
        const memClass = getMemorySeverityClass(row.memoryMB, row.isSleeping);
        const memTitle = row.isSleeping
            ? 'Hibernated tab (DOM detached)'
            : `PSS: ${row.memoryMB.toFixed(1)} MB | RSS: ${row.rssMB.toFixed(1)} MB | USS: ${row.ussMB.toFixed(1)} MB`;

        const hibernateDisabled = row.isSystem || row.isSleeping || row.isActive || row.isAudible;
        let hibernateTitle = 'Hibernate tab (z)';
        if (row.isSystem) hibernateTitle = 'System processes cannot be hibernated';
        else if (row.isSleeping) hibernateTitle = 'Tab is already hibernated';
        else if (row.isActive) hibernateTitle = 'Active tab cannot be hibernated';
        else if (row.isAudible) hibernateTitle = 'Tab is playing audio';

        const closeDisabled = row.isSystem || row.isPinned;
        let closeTitle = 'Close tab (x)';
        if (row.isSystem) closeTitle = 'System processes cannot be closed';
        else if (row.isPinned) closeTitle = 'Pinned tabs cannot be closed';

        const memPrimaryText = `${row.memoryMB.toFixed(1)} MB`;
        const memSubText = row.isSleeping ? 'Hibernated' : `${row.rssMB.toFixed(0)}M RSS`;

        return `
            <div class="task-manager-row${isSelected ? ' selected' : ''}${row.isSleeping ? ' sleeping' : ''}${row.isSystem ? ' system-row' : ''}" data-idx="${idx}" role="option" aria-selected="${isSelected ? 'true' : 'false'}">
                <div class="tm-tab-cell">
                    <span class="tm-ws-badge" style="border-color: ${escapeHtml(visual.color)}; color: ${escapeHtml(visual.color)};" title="${safeWs}">
                        <span>${safeGlyph}</span>
                        <span>${safeWs}</span>
                    </span>
                    <div class="tm-tab-meta">
                        <div class="tm-tab-title-line">
                            <span class="tm-tab-title" title="${safeTitle}">${safeTitle}</span>
                            ${row.isPinned && !row.isSystem ? '<i class="fa-solid fa-thumbtack tm-tab-flag" title="Pinned tab"></i>' : ''}
                            ${row.isAudible ? '<i class="fa-solid fa-volume-high tm-tab-flag audible" title="Playing audio"></i>' : ''}
                        </div>
                        <span class="tm-tab-url" title="${safeUrl}">${safeUrl}</span>
                    </div>
                </div>
                <div class="tm-status-cell">
                    <span class="tm-status-pill ${statusClass}" title="${escapeHtml(statusTitle)}">
                        ${row.isSystem ? '<i class="fa-solid fa-server" style="font-size: 8px;"></i>' : (row.isSleeping ? '<i class="fa-solid fa-moon"></i>' : '<i class="fa-solid fa-circle" style="font-size: 7px;"></i>')}
                        <span>${escapeHtml(pidText)}</span>
                    </span>
                </div>
                <div class="tm-cpu-cell ${cpuClass}" title="${escapeHtml(cpuTitle)}">${row.cpuPercent.toFixed(1)}%</div>
                <div class="tm-mem-cell ${memClass}" title="${escapeHtml(memTitle)}">
                    <span class="tm-mem-primary">${memPrimaryText}</span>
                    <span class="tm-mem-sub">${memSubText}</span>
                </div>
                <div class="tm-actions-cell">
                    <button type="button" class="tm-row-btn" data-action="hibernate" title="${escapeHtml(hibernateTitle)}"${hibernateDisabled ? ' disabled' : ''}>
                        <i class="fa-solid fa-bed"></i>
                    </button>
                    <button type="button" class="tm-row-btn close" data-action="close" title="${escapeHtml(closeTitle)}"${closeDisabled ? ' disabled' : ''}>
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            </div>
        `;
    }).join('');

    listEl.innerHTML = markup;
    listEl.scrollTop = prevScrollTop;
    lastRenderedStructureKey = structureKey;
}

/**
 * Renders the Disk Cache stat card and collapsible Workspace Storage Inspector drawer.
 */
export function renderWorkspaceStorageSection(snapshot = latestStorageSnapshot) {
    if (typeof document === 'undefined') return;

    const totalBytes = Number(snapshot?.totalBytes) || 0;
    const totalCacheEl = document.getElementById('TaskManagerTotalCache');
    if (totalCacheEl) {
        setTextIfChanged(totalCacheEl, formatCacheBytes(totalBytes));
    }

    const orderedWorkspaces = resolveOrderedWorkspaces();
    const summaryEl = document.getElementById('TaskManagerStorageSummary');
    if (summaryEl) {
        const wsLabel = orderedWorkspaces.length === 1 ? 'workspace' : 'workspaces';
        setTextIfChanged(summaryEl, `${orderedWorkspaces.length} ${wsLabel} · ${formatCacheBytes(totalBytes)}`);
    }

    const sectionEl = document.getElementById('TaskManagerStorageSection');
    if (sectionEl && sectionEl.classList && typeof sectionEl.classList.toggle === 'function') {
        sectionEl.classList.toggle('collapsed', !storageDrawerExpanded);
    }

    const toggleBtn = document.getElementById('TaskManagerStorageToggleBtn');
    if (toggleBtn && typeof toggleBtn.setAttribute === 'function') {
        toggleBtn.setAttribute('aria-expanded', storageDrawerExpanded ? 'true' : 'false');
    }

    const listEl = document.getElementById('TaskManagerStorageList');
    if (!listEl) return;

    const signature = orderedWorkspaces.map((wsName) => {
        const visual = resolveWorkspaceVisual(wsName, state.sessionState);
        const cacheBytes = Number(snapshot?.workspaces?.[wsName]) || 0;
        const cookieCount = Number(snapshot?.cookieCounts?.[wsName]) || 0;
        return [wsName, cacheBytes, cookieCount, visual.color, visual.glyph].join('\0');
    }).join('\n');

    if (signature === lastRenderedStorageKey) {
        return;
    }

    const rowsMarkup = orderedWorkspaces.map((wsName) => {
        const visual = resolveWorkspaceVisual(wsName, state.sessionState);
        const isPrivate = wsName.trim().toLowerCase() === 'private';
        const safeWs = escapeHtml(wsName);
        const safeGlyph = escapeHtml(visual.glyph);
        const safeColor = escapeHtml(visual.color);
        const cacheBytes = Number(snapshot?.workspaces?.[wsName]) || 0;
        const cookieCount = Number(snapshot?.cookieCounts?.[wsName]) || 0;
        const cookieWord = cookieCount === 1 ? 'cookie' : 'cookies';

        const cachePill = isPrivate
            ? '<span class="tm-storage-volatile-pill" title="Volatile in-memory partition (not persisted to disk)"><i class="fa-solid fa-shield-halved"></i> In-memory</span>'
            : `<span class="tm-storage-pill" title="HTTP, V8 code, and shader disk cache"><i class="fa-solid fa-database"></i> ${escapeHtml(formatCacheBytes(cacheBytes))}</span>`;

        const purgeTitle = isPrivate
            ? 'Private workspace uses volatile memory only'
            : `Purge disk cache for ${safeWs}`;

        return `
            <div class="tm-storage-row" role="listitem" data-workspace="${safeWs}">
                <div class="tm-storage-identity">
                    <span class="tm-ws-badge" style="border-color: ${safeColor}; color: ${safeColor};" title="${safeWs}">
                        <span>${safeGlyph}</span>
                        <span>${safeWs}</span>
                    </span>
                </div>
                <div class="tm-storage-metrics">
                    ${cachePill}
                    <span class="tm-storage-cookie-pill" title="Stored cookies in this workspace partition">
                        <i class="fa-solid fa-cookie-bite"></i> ${cookieCount} ${cookieWord}
                    </span>
                    <button type="button" class="tm-storage-purge-btn" data-storage-action="purge" data-workspace="${safeWs}" title="${purgeTitle}"${isPrivate ? ' disabled' : ''}>
                        <i class="fa-solid fa-broom"></i> Purge Cache
                    </button>
                </div>
            </div>
        `;
    }).join('');

    listEl.innerHTML = rowsMarkup;
    lastRenderedStorageKey = signature;
}

/**
 * Fetches workspace cache sizes and cookie counts with a 15-second TTL unless forced.
 */
export async function refreshWorkspaceStorageMetrics({ force = false, now = Date.now() } = {}) {
    if (isFetchingStorage) return latestStorageSnapshot;
    if (!force && latestStorageSnapshot.fetchedAt > 0 && (now - latestStorageSnapshot.fetchedAt) < STORAGE_CACHE_TTL_MS) {
        return latestStorageSnapshot;
    }

    const workspaces = resolveOrderedWorkspaces();
    const api = (typeof window !== 'undefined' && window.miseAPI) ? window.miseAPI : null;
    const hasCacheApi = Boolean(api && typeof api.getWorkspaceCacheSizes === 'function');
    const hasCookieApi = Boolean(api && typeof api.getWorkspaceCookieCounts === 'function');
    if (!hasCacheApi && !hasCookieApi) {
        return latestStorageSnapshot;
    }

    isFetchingStorage = true;
    try {
        const [cacheRes, cookieRes] = await Promise.all([
            hasCacheApi ? api.getWorkspaceCacheSizes(workspaces).catch(() => null) : Promise.resolve(null),
            hasCookieApi ? api.getWorkspaceCookieCounts(workspaces).catch(() => null) : Promise.resolve(null)
        ]);

        latestStorageSnapshot = {
            totalBytes: Number(cacheRes?.totalBytes) || 0,
            workspaces: (cacheRes && typeof cacheRes.workspaces === 'object' && cacheRes.workspaces)
                ? { ...cacheRes.workspaces }
                : {},
            cookieCounts: (cookieRes && typeof cookieRes === 'object')
                ? { ...cookieRes }
                : {},
            fetchedAt: now
        };

        if (isTaskManagerActive() || typeof document === 'undefined') {
            renderWorkspaceStorageSection(latestStorageSnapshot);
        }
        return latestStorageSnapshot;
    } finally {
        isFetchingStorage = false;
    }
}

export function toggleWorkspaceStorageDrawer(forceState = null) {
    storageDrawerExpanded = typeof forceState === 'boolean' ? forceState : !storageDrawerExpanded;
    renderWorkspaceStorageSection(latestStorageSnapshot);
    return storageDrawerExpanded;
}

/**
 * Purges disk, Cache API, and shader cache for a single workspace without closing tabs.
 */
export async function purgeWorkspaceCacheFromTaskManager(workspace) {
    if (typeof workspace !== 'string' || !workspace.trim()) return false;
    if (workspace.trim().toLowerCase() === 'private') {
        setStatusFeedback('Private workspace uses volatile in-memory cache only.');
        return false;
    }

    const api = (typeof window !== 'undefined' && window.miseAPI) ? window.miseAPI : null;
    if (!api || typeof api.purgeWorkspaceCache !== 'function') {
        return false;
    }

    try {
        const res = await api.purgeWorkspaceCache(workspace);
        if (res && res.success) {
            const reclaimedText = res.reclaimedBytes > 0 ? ` (${formatCacheBytes(res.reclaimedBytes)} reclaimed)` : '';
            setStatusFeedback(`Purged cache for ${workspace}${reclaimedText}.`);
            await refreshWorkspaceStorageMetrics({ force: true });
            return true;
        }
        setStatusFeedback(`Failed to purge cache for ${workspace}.`);
        return false;
    } catch (_) {
        setStatusFeedback(`Failed to purge cache for ${workspace}.`);
        return false;
    }
}

/**
 * Fetches fresh process and memory metrics from the main process and updates the overlay.
 */
export async function refreshTaskManagerMetrics(options = {}) {
    if (isRefreshing) return latestMetrics;
    isRefreshing = true;

    try {
        const forceRefresh = Boolean(options && options.forceRefresh);
        refreshWorkspaceStorageMetrics({ force: forceRefresh }).catch(() => {});
        if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.getTaskManagerMetrics === 'function') {
            latestMetrics = forceRefresh
                ? await window.miseAPI.getTaskManagerMetrics({ forceRefresh: true })
                : await window.miseAPI.getTaskManagerMetrics();
        }
        if (isTaskManagerActive() || typeof document === 'undefined') {
            renderTaskManagerUI(latestMetrics);
        }
        return latestMetrics;
    } catch (err) {
        console.error('[TaskManager] Failed to gather resource metrics:', err);
        return latestMetrics;
    } finally {
        isRefreshing = false;
    }
}

export function getTaskManagerRows() {
    return [...tabRows];
}

export function getSelectedTaskManagerIndex() {
    return selectedIndex;
}

export function setSelectedTaskManagerIndex(idx) {
    if (tabRows.length === 0) {
        selectedIndex = 0;
    } else {
        selectedIndex = Math.max(0, Math.min(tabRows.length - 1, idx));
    }
    state.taskManagerSelectionIdx = selectedIndex;
    updateVisualSelection(true);
}

/**
 * Hibernates the tab at the specified row index immediately.
 */
export async function hibernateTaskManagerRow(idx = selectedIndex) {
    const row = tabRows[idx];
    if (!row) return false;

    if (row.isSystem) {
        setStatusFeedback('System process cannot be hibernated.');
        return false;
    }

    if (row.isSleeping) {
        setStatusFeedback('Tab is already hibernated.');
        return false;
    }
    if (row.isActive) {
        setStatusFeedback('Active tab cannot be hibernated.');
        return false;
    }
    if (row.isAudible) {
        setStatusFeedback('Cannot hibernate a tab playing audio.');
        return false;
    }

    const hibernated = await hibernateTab(row.workspace, row.tabIndex);
    if (!hibernated) {
        setStatusFeedback('Unable to hibernate tab.');
        return false;
    }

    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.compactMemory === 'function') {
        window.miseAPI.compactMemory().catch(() => {});
    }

    setStatusFeedback(`Hibernated: ${row.title}`);
    renderTaskManagerUI(latestMetrics);
    await refreshTaskManagerMetrics({ forceRefresh: true });
    return true;
}

/**
 * Hibernates all background tabs except the active, pinned, or audible ones.
 */
export async function hibernateAllBackgroundTabs() {
    await hibernateInactiveTabs();
    setStatusFeedback('Hibernated all eligible background tabs.');
    renderTaskManagerUI(latestMetrics);
    await refreshTaskManagerMetrics({ forceRefresh: true });
    return true;
}

/**
 * Closes the tab at the specified row index unless pinned.
 */
export function closeTaskManagerRow(idx = selectedIndex) {
    const row = tabRows[idx];
    if (!row) return false;

    if (row.isSystem) {
        setStatusFeedback('System process cannot be closed.');
        return false;
    }

    if (row.isPinned) {
        setStatusFeedback('Tab is pinned. Unpin before closing.');
        return false;
    }

    const ws = row.workspace;
    const tabIdx = row.tabIndex;

    if (ws === state.sessionState.current_workspace) {
        handleTabRemoval(tabIdx);
    } else {
        const tabs = state.sessionState.workspaces?.[ws];
        if (!Array.isArray(tabs) || tabIdx < 0 || tabIdx >= tabs.length) {
            return false;
        }
        tabs.splice(tabIdx, 1);

        if (state.activeViewsCache?.[ws]) {
            if (state.activeViewsCache[ws][tabIdx]) {
                destroyGuestWebview(state.activeViewsCache[ws][tabIdx]);
            }
            state.activeViewsCache[ws].splice(tabIdx, 1);
        }

        const parallelCaches = [
            state.activeTitlesCache,
            state.tabSleepStates,
            state.tabActivityTimestamps,
            state.tabMediaAudible,
            state.tabAudioMuted,
            state.tabDarkReaderStates,
            state.tabTuiStates,
            state.tabFavicons,
            state.tabPinned,
            state.tabCustomTitles,
            state.sessionState.tab_titles,
            state.sessionState.tab_sleep_states,
            state.sessionState.tab_dark_reader,
            state.sessionState.tab_tui_mode,
            state.sessionState.tab_favicons,
            state.sessionState.tab_pinned,
            state.sessionState.tab_custom_titles
        ];
        for (const cache of parallelCaches) {
            if (Array.isArray(cache?.[ws])) {
                cache[ws].splice(tabIdx, 1);
            }
        }

        if (Array.isArray(state.tabHistory?.[ws])) {
            state.tabHistory[ws] = state.tabHistory[ws]
                .filter((hIdx) => hIdx !== tabIdx)
                .map((hIdx) => (hIdx > tabIdx ? hIdx - 1 : hIdx));
        }

        if (!state.sessionState.active_tabs) state.sessionState.active_tabs = {};
        if (tabs.length === 0) {
            state.sessionState.active_tabs[ws] = 0;
        } else if (typeof state.sessionState.active_tabs[ws] === 'number') {
            const cur = state.sessionState.active_tabs[ws];
            if (cur > tabIdx) {
                state.sessionState.active_tabs[ws] = cur - 1;
            } else if (cur >= tabs.length) {
                state.sessionState.active_tabs[ws] = tabs.length - 1;
            }
        }

        if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
            window.miseAPI.saveSession(state.sessionState);
        }
    }

    renderTaskManagerUI(latestMetrics);
    refreshTaskManagerMetrics({ forceRefresh: true });
    return true;
}

/**
 * Jumps directly to the tab at the specified row index, switching workspaces if needed.
 */
export function jumpToTaskManagerRow(idx = selectedIndex) {
    const row = tabRows[idx];
    if (!row) return false;

    if (row.isSystem) {
        setStatusFeedback('System process cannot be focused as a tab.');
        return false;
    }

    const targetWS = row.workspace;
    const targetIdx = row.tabIndex;

    closeTaskManagerOverlay();

    if (targetWS !== state.sessionState.current_workspace) {
        state.sessionState.current_workspace = targetWS;
        if (!state.sessionState.active_tabs) state.sessionState.active_tabs = {};
        state.sessionState.active_tabs[targetWS] = targetIdx;
        if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
            window.miseAPI.saveSession(state.sessionState);
        }
        renderWorkspaceUI(targetIdx);
    } else {
        switchTabFocus(targetIdx);
    }

    window.miseAllowWebviewFocus = true;
    focusActiveWebview();
    return true;
}

function startTaskManagerPolling() {
    stopTaskManagerPolling();
    pollTimerId = setInterval(() => {
        if (!state.taskManagerActive) {
            stopTaskManagerPolling();
            return;
        }
        refreshTaskManagerMetrics();
    }, POLL_INTERVAL_MS);
}

export function stopTaskManagerPolling() {
    if (pollTimerId) {
        clearInterval(pollTimerId);
        pollTimerId = null;
    }
}

export function isTaskManagerActive() {
    if (state.taskManagerActive) return true;
    if (typeof document === 'undefined') return false;
    const overlay = document.getElementById('TaskManagerOverlay');
    return Boolean(overlay && overlay.style.display !== 'none' && overlay.style.display !== '');
}

function closeOtherOverlays() {
    if (state.paletteActive && typeof window.toggleCommandPaletteView === 'function') {
        window.toggleCommandPaletteView();
    }
    if (state.dashboardActive && typeof window.toggleDashboardView === 'function') {
        window.toggleDashboardView();
    }
    if (state.bookmarksActive && typeof window.toggleBookmarksOverlay === 'function') {
        window.toggleBookmarksOverlay();
    }
    if (state.notesActive && typeof window.toggleNotesOverlay === 'function') {
        window.toggleNotesOverlay();
    }
    if (state.preferencesActive && typeof window.togglePreferencesView === 'function') {
        window.togglePreferencesView();
    }
    if (state.historyActive && typeof window.toggleHistoryOverlay === 'function') {
        window.toggleHistoryOverlay();
    }
    if (state.diagnosticsActive && typeof window.toggleDiagnosticsView === 'function') {
        window.toggleDiagnosticsView();
    }
    if (state.notificationsActive && typeof window.closeNotificationsOverlay === 'function') {
        window.closeNotificationsOverlay();
    }
    if (state.qrModalActive && typeof window.closeQrModal === 'function') {
        window.closeQrModal();
    }
}

export function setupTaskManagerListeners(overlayEl) {
    if (!overlayEl) return;

    overlayEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeTaskManagerOverlay();
            return;
        }

        if (e.key === 'ArrowDown' || (e.key === 'j' && !e.ctrlKey && !e.metaKey && !e.altKey)) {
            e.preventDefault();
            e.stopPropagation();
            if (tabRows.length > 0) {
                setSelectedTaskManagerIndex(Math.min(tabRows.length - 1, selectedIndex + 1));
            }
            return;
        }

        if (e.key === 'ArrowUp' || (e.key === 'k' && !e.ctrlKey && !e.metaKey && !e.altKey)) {
            e.preventDefault();
            e.stopPropagation();
            if (tabRows.length > 0) {
                setSelectedTaskManagerIndex(Math.max(0, selectedIndex - 1));
            }
            return;
        }

        if (e.key === 'Home') {
            e.preventDefault();
            e.stopPropagation();
            if (tabRows.length > 0) {
                setSelectedTaskManagerIndex(0);
            }
            return;
        }

        if (e.key === 'End') {
            e.preventDefault();
            e.stopPropagation();
            if (tabRows.length > 0) {
                setSelectedTaskManagerIndex(tabRows.length - 1);
            }
            return;
        }

        if (e.key === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            hibernateTaskManagerRow(selectedIndex);
            return;
        }

        if (e.key === 'x' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            closeTaskManagerRow(selectedIndex);
            return;
        }

        if (e.key === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            refreshTaskManagerMetrics({ forceRefresh: true });
            return;
        }

        if (e.key === 's' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            toggleWorkspaceStorageDrawer();
            return;
        }

        if (e.key === 'Enter') {
            const focused = document.activeElement;
            if (focused && focused.tagName === 'BUTTON' && focused !== overlayEl) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            jumpToTaskManagerRow(selectedIndex);
            return;
        }

        if (e.key === 'Tab') {
            const focusables = Array.from(overlayEl.querySelectorAll('#TaskManagerHibernateAllBtn, #TaskManagerRefreshBtn, #CloseTaskManagerBtn'))
                .filter((el) => el && !el.disabled);
            const storageToggleBtn = overlayEl.querySelector('#TaskManagerStorageToggleBtn') || document.getElementById('TaskManagerStorageToggleBtn');
            if (storageToggleBtn && !storageToggleBtn.disabled && !focusables.includes(storageToggleBtn)) {
                focusables.push(storageToggleBtn);
            }
            if (storageDrawerExpanded) {
                const purgeButtons = Array.from(overlayEl.querySelectorAll('.tm-storage-purge-btn') || [])
                    .filter((el) => el && !el.disabled);
                focusables.push(...purgeButtons);
            }
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && (document.activeElement === first || document.activeElement === overlayEl)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        }
    });

    const listEl = overlayEl.querySelector('#TaskManagerTabList') || document.getElementById('TaskManagerTabList');
    if (listEl) {
        listEl.addEventListener('click', (e) => {
            const rowEl = e.target?.closest ? e.target.closest('.task-manager-row') : null;
            if (!rowEl) return;
            const idx = parseInt(rowEl.dataset.idx, 10);
            if (Number.isNaN(idx)) return;

            selectedIndex = idx;
            state.taskManagerSelectionIdx = idx;

            const actionBtn = e.target?.closest ? e.target.closest('[data-action]') : null;
            if (actionBtn) {
                e.stopPropagation();
                const action = actionBtn.dataset.action;
                if (action === 'hibernate') {
                    hibernateTaskManagerRow(idx);
                } else if (action === 'close') {
                    closeTaskManagerRow(idx);
                }
                return;
            }

            jumpToTaskManagerRow(idx);
        });
    }

    const hibernateAllBtn = overlayEl.querySelector('#TaskManagerHibernateAllBtn') || document.getElementById('TaskManagerHibernateAllBtn');
    if (hibernateAllBtn) {
        hibernateAllBtn.addEventListener('click', () => {
            hibernateAllBackgroundTabs();
        });
    }

    const refreshBtn = overlayEl.querySelector('#TaskManagerRefreshBtn') || document.getElementById('TaskManagerRefreshBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
            refreshBtn.classList.add('spinning');
            await refreshTaskManagerMetrics({ forceRefresh: true });
            setTimeout(() => refreshBtn.classList.remove('spinning'), 500);
        });
    }

    const closeBtn = overlayEl.querySelector('#CloseTaskManagerBtn') || document.getElementById('CloseTaskManagerBtn');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            closeTaskManagerOverlay();
        });
    }

    const storageToggleBtn = overlayEl.querySelector('#TaskManagerStorageToggleBtn') || document.getElementById('TaskManagerStorageToggleBtn');
    if (storageToggleBtn) {
        storageToggleBtn.addEventListener('click', () => {
            toggleWorkspaceStorageDrawer();
        });
    }

    const storageListEl = overlayEl.querySelector('#TaskManagerStorageList') || document.getElementById('TaskManagerStorageList');
    if (storageListEl) {
        storageListEl.addEventListener('click', (e) => {
            const purgeBtn = e.target?.closest ? e.target.closest('[data-storage-action="purge"]') : null;
            if (!purgeBtn || purgeBtn.disabled) return;
            const wsName = purgeBtn.dataset?.workspace || '';
            if (wsName) {
                purgeWorkspaceCacheFromTaskManager(wsName);
            }
        });
    }
}

export function openTaskManagerOverlay() {
    let overlay = document.getElementById('TaskManagerOverlay');
    if (!overlay && typeof mountOverlaySync === 'function') {
        overlay = mountOverlaySync('TaskManagerOverlay', 'task-manager', '#webview-container');
        if (overlay) setupTaskManagerListeners(overlay);
    }
    if (!overlay) return false;

    closeOtherOverlays();

    state.taskManagerActive = true;
    selectedIndex = 0;
    state.taskManagerSelectionIdx = 0;
    overlay.style.display = 'flex';

    renderTaskManagerUI(latestMetrics);
    overlay.focus();

    startTaskManagerPolling();
    refreshWorkspaceStorageMetrics({ force: true }).catch(() => {});
    refreshTaskManagerMetrics();
    return true;
}

export function closeTaskManagerOverlay() {
    stopTaskManagerPolling();
    lastRenderedStructureKey = '';
    lastRenderedStorageKey = '';
    const overlay = document.getElementById('TaskManagerOverlay');
    if (overlay) {
        overlay.style.display = 'none';
    }
    state.taskManagerActive = false;

    window.miseAllowWebviewFocus = true;
    focusActiveWebview();
}

export async function toggleTaskManagerOverlay() {
    let overlay = document.getElementById('TaskManagerOverlay');
    if (!overlay && typeof mountOverlaySync === 'function') {
        overlay = mountOverlaySync('TaskManagerOverlay', 'task-manager', '#webview-container');
        if (overlay) setupTaskManagerListeners(overlay);
    }
    if (!overlay && typeof ensureOverlayMounted === 'function') {
        overlay = await ensureOverlayMounted('TaskManagerOverlay', 'task-manager', '#webview-container', setupTaskManagerListeners);
    }
    if (!overlay) return false;

    if (isTaskManagerActive()) {
        closeTaskManagerOverlay();
        return false;
    }
    return openTaskManagerOverlay();
}

export function resetTaskManagerState() {
    stopTaskManagerPolling();
    latestMetrics = null;
    latestStorageSnapshot = { totalBytes: 0, workspaces: {}, cookieCounts: {}, fetchedAt: 0 };
    tabRows = [];
    selectedIndex = 0;
    isRefreshing = false;
    isFetchingStorage = false;
    storageDrawerExpanded = false;
    lastRenderedStructureKey = '';
    lastRenderedStorageKey = '';
    state.taskManagerActive = false;
    state.taskManagerSelectionIdx = 0;
}

if (typeof window !== 'undefined') {
    window.toggleTaskManagerOverlay = toggleTaskManagerOverlay;
    window.openTaskManagerOverlay = openTaskManagerOverlay;
    window.closeTaskManagerOverlay = closeTaskManagerOverlay;
    window.refreshTaskManagerMetrics = refreshTaskManagerMetrics;
}
