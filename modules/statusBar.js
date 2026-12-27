// modules/statusBar.js
// Status and mode bar controller for link target previews, connection security, container partition badges, and modal states

import { state } from './state.js';
import { escapeHtml, getWorkspacePartition, showNotificationToast, isNewTabUrl } from './utils.js';
import { isSplitActive, getSplitState } from './splitView.js';
import { updateDarkReaderButtonUI, isWebviewDarkReaderActive } from './darkReader.js';
import { updateTuiStatusBadgeUI } from './tuiMode.js';
import { resolveWorkspaceVisual } from './workspaceVisuals.js';
import { isShareableQrUrl } from './qrCode.js';

const checkIsNewTabUrl = (url) => (
    typeof isNewTabUrl === 'function'
        ? isNewTabUrl(url)
        : (!url || url === 'about:blank' || ((url.startsWith('file:') || url.startsWith('/')) && url.includes('newtab.html')))
);

let statusBarEl = null;
let modeBadgeEl = null;
let targetUrlEl = null;
let securityBadgeEl = null;
let sentinelBadgeEl = null;
let partitionBadgeEl = null;
let mediaOffloadBadgeEl = null;
let qrBadgeEl = null;
let userContentBadgeEl = null;
let userContentBadgeRequestId = 0;
let updateBadgeEl = null;
let unsubscribeUpdateDownloaded = null;
let unsubscribeSentinelStatus = null;
let permissionsBadgeEl = null;
let permissionsPopoverEl = null;
let popoverDomainEl = null;
let popoverBodyEl = null;
let popoverCloseBtn = null;
let popoverPrefsBtn = null;
let lastSecurityUrl = Symbol('uninitialised');
let lastSecurityUrlValue = '';
let lastPartitionKey = null;
let lastPermissionsKey = Symbol('uninitialised');
let isPermissionsPopoverOpen = false;
let currentPermissionsUrl = '';
let currentPermissionsIsPrivate = false;

let isStatusBarEnabled = true;
let isGuestInputFocused = false;
let isHostInputFocused = false;
let isHintsModeActive = false;
let isPassthroughModeActive = false;
let targetUrlClearTimer = null;
let currentMode = 'NORMAL';

const MAX_TRACKED_THREAT_TABS = 200;
const MAX_TRACKED_THREAT_HOSTS = 20;
const SENTINEL_POSTURE_ORDER = ['standard', 'hardened', 'research', 'engineering'];
const SENTINEL_POSTURE_META = {
    standard: { label: 'Standard', shortLabel: 'STD' },
    hardened: { label: 'Hardened / Banking', shortLabel: 'HARD' },
    research: { label: 'Research / Triage', shortLabel: 'TRIAGE' },
    engineering: { label: 'Engineering / Supply-Chain', shortLabel: 'ENG' }
};

export function renderSentinelStatusBadge(statusPayload = null) {
    if (!sentinelBadgeEl) sentinelBadgeEl = document.getElementById('StatusBarSentinel');
    if (!sentinelBadgeEl) return;

    if (statusPayload && typeof statusPayload === 'object') {
        if (typeof statusPayload.enabled === 'boolean') state.sentinelEnabled = statusPayload.enabled;
        if (typeof statusPayload.statusBadgeEnabled === 'boolean') state.sentinelStatusBadge = statusPayload.statusBadgeEnabled;
        if (typeof statusPayload.posture === 'string' && SENTINEL_POSTURE_META[statusPayload.posture]) {
            state.sentinelActivePosture = statusPayload.posture;
        }
        if (statusPayload.sessionStats && typeof statusPayload.sessionStats === 'object') {
            state.sentinelSessionStats = { ...statusPayload.sessionStats };
        }
        if (statusPayload.effectivePolicy && typeof statusPayload.effectivePolicy === 'object') {
            state.sentinelPreclickPreview = Boolean(statusPayload.effectivePolicy.preclickPreview);
            state.sentinelSocialGuard = Boolean(statusPayload.effectivePolicy.socialGuard);
        }
    }

    if (state.sentinelStatusBadge === false) {
        sentinelBadgeEl.style.display = 'none';
        return;
    }

    sentinelBadgeEl.style.display = '';
    const textEl = sentinelBadgeEl.querySelector('.status-badge-text');
    const posture = SENTINEL_POSTURE_META[state.sentinelActivePosture] ? state.sentinelActivePosture : 'standard';
    const meta = SENTINEL_POSTURE_META[posture];
    const stats = state.sentinelSessionStats || {};
    const blockedCount = (Number(stats.blocked) || 0) + (Number(stats.quarantined) || 0);
    const activeWs = (statusPayload && statusPayload.workspace) || state.sessionState?.current_workspace || 'Workspace 1';

    if (!state.sentinelEnabled) {
        if (textEl) textEl.textContent = 'OFF';
        sentinelBadgeEl.className = 'status-badge status-badge-sentinel sentinel-off';
        sentinelBadgeEl.title = 'Mise Sentinel is disabled (Click to open Preferences)';
        return;
    }

    if (textEl) {
        textEl.textContent = blockedCount > 0 ? `${meta.shortLabel} · ${blockedCount}` : meta.shortLabel;
    }
    const alertCls = blockedCount > 0 ? ' sentinel-alert' : '';
    sentinelBadgeEl.className = `status-badge status-badge-sentinel sentinel-${posture}${alertCls}`;
    sentinelBadgeEl.title = `Mise Sentinel (${activeWs}: ${meta.label})${blockedCount > 0 ? ` - ${blockedCount} threat(s) handled` : ''} (Click: Security Console, Shift+Click: Cycle Posture)`;
}

export async function syncSentinelStatusBadge(workspaceName, isPrivate = false) {
    const ws = workspaceName || state.sessionState?.current_workspace || 'Workspace 1';
    const priv = Boolean(isPrivate || ws === 'Private' || state.globalPrivateModeActive);
    const fallbackPosture = (state.sentinelWorkspacePostures && state.sentinelWorkspacePostures[ws]) || 'standard';
    state.sentinelActivePosture = SENTINEL_POSTURE_META[fallbackPosture] ? fallbackPosture : 'standard';

    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.sentinelGetStatus === 'function') {
        try {
            const status = await window.miseAPI.sentinelGetStatus({ workspace: ws, isPrivate: priv });
            renderSentinelStatusBadge(status);
            return status;
        } catch {
            // Fall back to local state rendering when IPC is unavailable
        }
    }
    renderSentinelStatusBadge();
    return null;
}

export async function cycleActiveWorkspaceSentinelPosture() {
    const ws = state.sessionState?.current_workspace || 'Workspace 1';
    if (ws === 'Private' || state.globalPrivateModeActive) {
        setTargetUrl('Private profile posture is fixed to local-only', 2500);
        return null;
    }
    const current = (state.sentinelWorkspacePostures && state.sentinelWorkspacePostures[ws]) || state.sentinelActivePosture || 'standard';
    const idx = SENTINEL_POSTURE_ORDER.indexOf(current);
    const nextPosture = SENTINEL_POSTURE_ORDER[(idx + 1) % SENTINEL_POSTURE_ORDER.length];

    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.sentinelSetWorkspacePosture === 'function') {
        try {
            const res = await window.miseAPI.sentinelSetWorkspacePosture({ workspace: ws, posture: nextPosture });
            if (!res || res.success !== true) {
                if (res && res.reason === 'MANAGED_BY_POLICY') {
                    setTargetUrl('Sentinel workspace posture is managed by system policy', 3000);
                }
                return res;
            }
            if (!state.sentinelWorkspacePostures) state.sentinelWorkspacePostures = {};
            state.sentinelWorkspacePostures[ws] = res.posture;
            state.sentinelActivePosture = res.posture;
            renderSentinelStatusBadge({
                workspace: ws,
                posture: res.posture,
                effectivePolicy: res.effectivePolicy
            });
            setTargetUrl(`Sentinel posture for ${ws}: ${SENTINEL_POSTURE_META[res.posture].label}`, 2500);
            return res;
        } catch {
            return null;
        }
    }
    return null;
}
const subresourceThreatsByWcId = new Map();
let unsubscribeThreatSubresourceBlocked = null;

function getActiveWebviewWebContentsId() {
    try {
        const currentWS = state?.sessionState?.current_workspace;
        if (!currentWS || typeof document === 'undefined') return null;
        const activeListItem = document.querySelector('#TabList li.selected');
        const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : 0;
        const activeWv = state.activeViewsCache?.[currentWS]?.[currentIdx];
        if (activeWv && typeof activeWv.getWebContentsId === 'function') {
            return activeWv.getWebContentsId();
        }
    } catch (_) {}
    return null;
}

export function getSubresourceThreatSummary(webContentsId) {
    if (typeof webContentsId !== 'number') return { count: 0, hosts: [] };
    const entry = subresourceThreatsByWcId.get(webContentsId);
    if (!entry) return { count: 0, hosts: [] };
    return { count: entry.count, hosts: Array.from(entry.hosts) };
}

export function recordSubresourceThreatBlock(payload) {
    if (!payload || typeof payload.webContentsId !== 'number') return;
    const wcId = payload.webContentsId;
    let entry = subresourceThreatsByWcId.get(wcId);
    if (!entry) {
        if (subresourceThreatsByWcId.size >= MAX_TRACKED_THREAT_TABS) {
            const oldestKey = subresourceThreatsByWcId.keys().next().value;
            if (oldestKey !== undefined) subresourceThreatsByWcId.delete(oldestKey);
        }
        entry = { count: 0, hosts: new Set() };
        subresourceThreatsByWcId.set(wcId, entry);
    }
    entry.count += 1;
    if (typeof payload.host === 'string' && payload.host) {
        const cleanHost = payload.host.trim().toLowerCase().slice(0, 253);
        if (cleanHost && entry.hosts.size < MAX_TRACKED_THREAT_HOSTS) {
            entry.hosts.add(cleanHost);
        }
    }
    if (wcId === getActiveWebviewWebContentsId()) {
        updateSecurityStatus(lastSecurityUrlValue, { force: true, webContentsId: wcId });
    }
}

export function clearSubresourceThreatBlocks(webContentsId) {
    if (typeof webContentsId !== 'number') return;
    const existed = subresourceThreatsByWcId.delete(webContentsId);
    if (existed && webContentsId === getActiveWebviewWebContentsId()) {
        updateSecurityStatus(lastSecurityUrlValue, { force: true, webContentsId });
    }
}

export function initStatusBar() {
    statusBarEl = document.getElementById('StatusBar');
    modeBadgeEl = document.getElementById('StatusBarMode');
    targetUrlEl = document.getElementById('StatusBarUrl');
    securityBadgeEl = document.getElementById('StatusBarSecurity');
    sentinelBadgeEl = document.getElementById('StatusBarSentinel');
    partitionBadgeEl = document.getElementById('StatusBarPartition');
    mediaOffloadBadgeEl = document.getElementById('StatusBarMediaOffload');
    qrBadgeEl = document.getElementById('StatusBarQr');
    userContentBadgeEl = document.getElementById('StatusBarUserContent');
    updateBadgeEl = document.getElementById('StatusBarUpdate');
    permissionsBadgeEl = document.getElementById('StatusBarPermissions');
    permissionsPopoverEl = document.getElementById('PermissionsPopover');
    popoverDomainEl = document.getElementById('PermissionsPopoverDomain');
    popoverBodyEl = document.getElementById('PermissionsPopoverBody');
    popoverCloseBtn = document.getElementById('ClosePermissionsPopoverBtn');
    popoverPrefsBtn = document.getElementById('PermissionsPopoverPrefsBtn');

    if (!statusBarEl) return;

    for (const badge of [partitionBadgeEl, modeBadgeEl, permissionsBadgeEl, sentinelBadgeEl, securityBadgeEl, mediaOffloadBadgeEl, qrBadgeEl, userContentBadgeEl, updateBadgeEl]) {
        if (!badge) continue;
        badge.tabIndex = 0;
        if (typeof badge.setAttribute === 'function') {
            badge.setAttribute('role', 'button');
        }
        if (typeof badge.addEventListener === 'function') {
            badge.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    badge.click();
                }
            });
        }
    }

    if (updateBadgeEl) {
        updateBadgeEl.addEventListener('click', (e) => {
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.quitAndInstall === 'function') {
                window.miseAPI.quitAndInstall();
            }
        });
    }

    if (unsubscribeUpdateDownloaded) {
        try { unsubscribeUpdateDownloaded(); } catch (_) {}
        unsubscribeUpdateDownloaded = null;
    }
    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.onUpdateDownloaded === 'function') {
        const unsub = window.miseAPI.onUpdateDownloaded((info) => {
            showUpdateReadyBadge(info);
        });
        if (typeof unsub === 'function') {
            unsubscribeUpdateDownloaded = unsub;
        }
    }

    if (qrBadgeEl) {
        qrBadgeEl.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof window.toggleQrModal === 'function') {
                window.toggleQrModal();
            }
        });
    }

    if (userContentBadgeEl) {
        userContentBadgeEl.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof window.toggleUserContentManager === 'function') {
                window.toggleUserContentManager();
            }
        });
    }

    if (mediaOffloadBadgeEl) {
        mediaOffloadBadgeEl.addEventListener('click', async (e) => {
            e.stopPropagation();
            await triggerMediaOffloadForActiveTab();
        });
    }

    // Subscribe to Threat Shield subresource block alerts (kept strictly in-memory)
    if (unsubscribeThreatSubresourceBlocked) {
        unsubscribeThreatSubresourceBlocked();
        unsubscribeThreatSubresourceBlocked = null;
    }
    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.onThreatSubresourceBlocked === 'function') {
        unsubscribeThreatSubresourceBlocked = window.miseAPI.onThreatSubresourceBlocked((payload) => {
            recordSubresourceThreatBlock(payload);
        });
    }

    // Attach click handler on security badge to open Site Certificate Inspector
    if (securityBadgeEl && typeof securityBadgeEl.addEventListener === 'function') {
        securityBadgeEl.addEventListener('click', (e) => {
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            closePermissionsPopover();
            if (typeof window !== 'undefined' && typeof window.toggleCertificateModal === 'function') {
                window.toggleCertificateModal();
            }
        });
    }

    if (sentinelBadgeEl && typeof sentinelBadgeEl.addEventListener === 'function') {
        sentinelBadgeEl.addEventListener('click', async (e) => {
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            if (e && e.shiftKey) {
                await cycleActiveWorkspaceSentinelPosture();
                return;
            }
            if (state.sentinelEnabled && typeof window.openSecurityConsole === 'function') {
                window.openSecurityConsole({ tab: 'scanner' });
            } else if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
        });
        sentinelBadgeEl.addEventListener('contextmenu', async (e) => {
            if (e && typeof e.preventDefault === 'function') e.preventDefault();
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            await cycleActiveWorkspaceSentinelPosture();
        });
    }

    if (unsubscribeSentinelStatus) {
        try { unsubscribeSentinelStatus(); } catch (_) {}
        unsubscribeSentinelStatus = null;
    }
    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.onSentinelStatusUpdated === 'function') {
        const unsub = window.miseAPI.onSentinelStatusUpdated((status) => {
            renderSentinelStatusBadge(status);
        });
        if (typeof unsub === 'function') {
            unsubscribeSentinelStatus = unsub;
        }
    }
    if (typeof window !== 'undefined') {
        window.cycleActiveWorkspaceSentinelPosture = cycleActiveWorkspaceSentinelPosture;
    }

    // Attach click handler on permissions badge to toggle popover
    if (permissionsBadgeEl) {
        permissionsBadgeEl.addEventListener('click', (e) => {
            e.stopPropagation();
            togglePermissionsPopover();
        });
    }

    // Attach click handler on popover close button
    if (popoverCloseBtn) {
        popoverCloseBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closePermissionsPopover();
        });
    }

    // Attach click handler on popover preferences navigation button
    if (popoverPrefsBtn) {
        popoverPrefsBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closePermissionsPopover();
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
            if (typeof window.switchPreferencesTab === 'function') {
                window.switchPreferencesTab('tab-permissions');
            }
        });
    }

    // Outside click dismiss handler for permissions popover
    document.addEventListener('click', (e) => {
        if (!isPermissionsPopoverOpen) return;
        if (permissionsPopoverEl && !permissionsPopoverEl.contains(e.target) &&
            permissionsBadgeEl && !permissionsBadgeEl.contains(e.target)) {
            closePermissionsPopover();
        }
    });

    // Escape key dismiss handler
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && isPermissionsPopoverOpen) {
            e.stopPropagation();
            closePermissionsPopover();
        }
    });

    // Attach click handler on partition badge to open Workspace Dashboard
    if (partitionBadgeEl) {
        partitionBadgeEl.addEventListener('click', () => {
            if (typeof window.toggleDashboardView === 'function') {
                window.toggleDashboardView();
            }
        });
    }

    // Attach click handler on mode badge to cancel hints or toggle passthrough if active
    if (modeBadgeEl) {
        modeBadgeEl.addEventListener('click', () => {
            if (isHintsModeActive && typeof window.triggerLinkHints === 'function') {
                window.triggerLinkHints();
            } else if (isPassthroughModeActive) {
                togglePassthroughMode(false);
            } else if (currentMode === 'NORMAL') {
                togglePassthroughMode(true);
            }
        });
    }

    // Host input focus tracking for Insert mode
    window.addEventListener('focusin', (e) => {
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
            isHostInputFocused = true;
            recalculateMode();
        }
    });

    window.addEventListener('focusout', (e) => {
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
            isHostInputFocused = false;
            recalculateMode();
        }
    });

    // Initial state synchronisation
    updateStatusBarFromActiveView();
}

export function setTargetUrl(url, timeoutMs = 0) {
    if (typeof document === 'undefined') return;
    if (targetUrlClearTimer) {
        clearTimeout(targetUrlClearTimer);
        targetUrlClearTimer = null;
    }

    if (!targetUrlEl) targetUrlEl = document.getElementById('StatusBarUrl');
    if (!targetUrlEl) return;

    if (!url) {
        targetUrlEl.textContent = '';
        targetUrlEl.title = '';
        return;
    }

    targetUrlEl.textContent = url;
    targetUrlEl.title = url;

    if (timeoutMs > 0) {
        targetUrlClearTimer = setTimeout(() => {
            if (targetUrlEl && targetUrlEl.textContent === url) {
                targetUrlEl.textContent = '';
                targetUrlEl.title = '';
            }
            targetUrlClearTimer = null;
        }, timeoutMs);
    }
}

export function updateSecurityStatus(url, options = {}) {
    if (!securityBadgeEl) securityBadgeEl = document.getElementById('StatusBarSecurity');
    const force = Boolean(options && options.force);
    const activeWcId = typeof options.webContentsId === 'number' ? options.webContentsId : getActiveWebviewWebContentsId();
    const threatSummary = activeWcId !== null ? getSubresourceThreatSummary(activeWcId) : { count: 0, hosts: [] };
    const securityKey = `${url || ''}::${threatSummary.count}`;
    if (!securityBadgeEl || (!force && lastSecurityUrl === securityKey)) return;
    lastSecurityUrl = securityKey;
    lastSecurityUrlValue = typeof url === 'string' ? url : '';

    if (!url || checkIsNewTabUrl(url)) {
        securityBadgeEl.innerHTML = '<i class="fa-solid fa-circle-minus"></i><span class="status-badge-text">BLANK</span>';
        securityBadgeEl.className = 'status-badge status-badge-security security-neutral';
        securityBadgeEl.title = 'Empty page (Click to inspect connection status)';
        return;
    }

    if (url.includes('error.html')) {
        securityBadgeEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span class="status-badge-text">LOAD ERROR</span>';
        securityBadgeEl.className = 'status-badge status-badge-security security-insecure';
        securityBadgeEl.title = 'Page navigation failed (Click to inspect certificate)';
        return;
    }

    let badgeIcon = 'fa-globe';
    let badgeLabel = 'WEB';
    let badgeClass = 'status-badge status-badge-security security-neutral';
    let badgeTitle = url;

    try {
        const parsed = new URL(url);
        if (parsed.protocol === 'https:') {
            const isLocal = typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.isLocalOrPrivateHost === 'function'
                ? window.miseAPI.isLocalOrPrivateHost(parsed.hostname)
                : false;
            const isTrustedException = typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.isCertificateTrustedHost === 'function'
                ? window.miseAPI.isCertificateTrustedHost(parsed.host)
                : false;

            if (isLocal) {
                badgeIcon = 'fa-shield-halved';
                badgeLabel = 'LOCAL TLS';
                badgeClass = 'status-badge status-badge-security security-local';
                badgeTitle = `Local connection with self-signed certificate | Host: ${parsed.hostname} (Click to inspect certificate)`;
            } else if (isTrustedException) {
                badgeIcon = 'fa-triangle-exclamation';
                badgeLabel = 'TLS EXCEPTION';
                badgeClass = 'status-badge status-badge-security security-local';
                badgeTitle = `Untrusted certificate exception bypassed | Host: ${parsed.host} (Click to inspect certificate)`;
            } else {
                badgeIcon = 'fa-lock';
                badgeLabel = 'HTTPS';
                badgeClass = 'status-badge status-badge-security security-secure';
                badgeTitle = `Secure connection (TLS) | Host: ${parsed.hostname} (Click to inspect certificate)`;
            }
        } else if (parsed.protocol === 'http:') {
            badgeIcon = 'fa-lock-open';
            badgeLabel = 'HTTP';
            badgeClass = 'status-badge status-badge-security security-insecure';
            badgeTitle = `Insecure connection (HTTP) | Host: ${parsed.hostname} (Click to inspect connection)`;
        } else if (parsed.protocol === 'file:') {
            badgeIcon = 'fa-file-code';
            badgeLabel = 'FILE';
            badgeClass = 'status-badge status-badge-security security-local';
            badgeTitle = `Local file: ${parsed.pathname} (Click for details)`;
        } else {
            const proto = parsed.protocol.replace(':', '').toUpperCase();
            badgeLabel = typeof escapeHtml === 'function' ? escapeHtml(proto) : proto;
            badgeTitle = `Protocol: ${parsed.protocol} (Click for details)`;
        }
    } catch {
        badgeIcon = 'fa-globe';
        badgeLabel = 'WEB';
        badgeClass = 'status-badge status-badge-security security-neutral';
        badgeTitle = url;
    }

    if (threatSummary.count > 0) {
        const threatSuffix = `${threatSummary.count} THREAT${threatSummary.count === 1 ? '' : 'S'}`;
        const hostPreview = threatSummary.hosts.slice(0, 5).join(', ');
        const hostSuffix = hostPreview ? ` (${hostPreview}${threatSummary.hosts.length > 5 ? ', ...' : ''})` : '';
        securityBadgeEl.innerHTML = `<i class="fa-solid fa-shield-virus"></i><span class="status-badge-text">${badgeLabel} · ${threatSuffix}</span>`;
        securityBadgeEl.className = 'status-badge status-badge-security security-insecure';
        securityBadgeEl.title = `${badgeTitle}\nThreat Shield blocked ${threatSummary.count} malicious subresource${threatSummary.count === 1 ? '' : 's'}${hostSuffix}`;
        return;
    }

    securityBadgeEl.innerHTML = `<i class="fa-solid ${badgeIcon}"></i><span class="status-badge-text">${badgeLabel}</span>`;
    securityBadgeEl.className = badgeClass;
    securityBadgeEl.title = badgeTitle;
}

export function updateSecurityBadgeActiveState(isOpen) {
    if (!securityBadgeEl) {
        securityBadgeEl = document.getElementById('StatusBarSecurity');
    }
    if (!securityBadgeEl) return;

    if (typeof securityBadgeEl.setAttribute === 'function') {
        securityBadgeEl.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
    if (securityBadgeEl.classList && typeof securityBadgeEl.classList.toggle === 'function') {
        securityBadgeEl.classList.toggle('active', !!isOpen);
    }
}

export function updatePermissionsStatus(url, isPrivate) {
    if (!permissionsBadgeEl) permissionsBadgeEl = document.getElementById('StatusBarPermissions');
    if (!permissionsBadgeEl) return;

    if (isPrivate) {
        currentPermissionsIsPrivate = true;
        currentPermissionsUrl = url || '';
        if (lastPermissionsKey === 'private') return;
        lastPermissionsKey = 'private';
        permissionsBadgeEl.style.display = 'inline-flex';
        permissionsBadgeEl.className = 'status-badge status-badge-permissions permissions-locked';
        permissionsBadgeEl.innerHTML = '<i class="fa-solid fa-shield-cat"></i><span class="status-badge-text">LOCKED</span>';
        permissionsBadgeEl.title = 'Private Profile: All sensors and device permissions are strictly locked';
        if (isPermissionsPopoverOpen) {
            renderPermissionsPopoverContent('Private Profile', {}, true);
        }
        return;
    }

    currentPermissionsIsPrivate = false;

    if (!url || url === 'about:blank' || (!url.startsWith('http://') && !url.startsWith('https://'))) {
        if (lastPermissionsKey === 'hidden') return;
        lastPermissionsKey = 'hidden';
        currentPermissionsUrl = '';
        permissionsBadgeEl.style.display = 'none';
        closePermissionsPopover();
        return;
    }

    let hostname = '';
    try {
        hostname = new URL(url).hostname;
    } catch (_) {
        permissionsBadgeEl.style.display = 'none';
        return;
    }

    if (!hostname) {
        permissionsBadgeEl.style.display = 'none';
        return;
    }

    currentPermissionsUrl = url;
    const key = `normal:${hostname}`;
    if (key === lastPermissionsKey) return;
    lastPermissionsKey = key;

    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.getDomainPermissions === 'function') {
        window.miseAPI.getDomainPermissions(hostname).then((perms) => {
            if (lastPermissionsKey !== key) return;
            renderPermissionsBadgeUI(hostname, perms || {});
            if (isPermissionsPopoverOpen) {
                renderPermissionsPopoverContent(hostname, perms || {}, false);
            }
        }).catch(() => {
            if (lastPermissionsKey !== key) return;
            renderPermissionsBadgeUI(hostname, {});
        });
    } else {
        renderPermissionsBadgeUI(hostname, {});
    }
}

export function renderPermissionsBadgeUI(hostname, perms = {}) {
    if (!permissionsBadgeEl) permissionsBadgeEl = document.getElementById('StatusBarPermissions');
    if (!permissionsBadgeEl) return;

    permissionsBadgeEl.style.display = 'inline-flex';
    const isAudio = perms['media:audio'] === 'allow';
    const isVideo = perms['media:video'] === 'allow';
    const isGeo = perms['geolocation'] === 'allow';
    const isClip = perms['clipboard-read'] === 'allow';
    const hasAllowed = isAudio || isVideo || isGeo || isClip;
    const hasDenied = Object.values(perms).includes('deny');

    if (hasAllowed) {
        permissionsBadgeEl.className = 'status-badge status-badge-permissions permissions-allowed';
        let icons = '';
        if (isVideo) icons += '<i class="fa-solid fa-video"></i>';
        if (isAudio) icons += '<i class="fa-solid fa-microphone"></i>';
        if (isGeo) icons += '<i class="fa-solid fa-location-dot"></i>';
        if (isClip) icons += '<i class="fa-solid fa-clipboard"></i>';
        const safeIcons = icons || '<i class="fa-solid fa-sliders"></i>';
        permissionsBadgeEl.innerHTML = `${safeIcons}<span class="status-badge-text">ACTIVE</span>`;
        permissionsBadgeEl.title = `Site Permissions: ${hostname} (Active access granted | Click to manage)`;
    } else if (hasDenied) {
        permissionsBadgeEl.className = 'status-badge status-badge-permissions permissions-denied';
        permissionsBadgeEl.innerHTML = '<i class="fa-solid fa-ban"></i><span class="status-badge-text">BLOCKED</span>';
        permissionsBadgeEl.title = `Site Permissions: ${hostname} (Some capabilities blocked | Click to manage)`;
    } else {
        permissionsBadgeEl.className = 'status-badge status-badge-permissions permissions-neutral';
        permissionsBadgeEl.innerHTML = '<i class="fa-solid fa-sliders"></i><span class="status-badge-text">PERMS</span>';
        permissionsBadgeEl.title = `Site Permissions: ${hostname} (Click to manage)`;
    }
}

export function closePermissionsPopover() {
    isPermissionsPopoverOpen = false;
    if (!permissionsPopoverEl) permissionsPopoverEl = document.getElementById('PermissionsPopover');
    if (permissionsPopoverEl) {
        permissionsPopoverEl.style.display = 'none';
    }
    if (permissionsBadgeEl) {
        permissionsBadgeEl.setAttribute('aria-expanded', 'false');
    }
}

export function togglePermissionsPopover(force) {
    if (typeof force === 'boolean') {
        isPermissionsPopoverOpen = force;
    } else {
        isPermissionsPopoverOpen = !isPermissionsPopoverOpen;
    }

    if (!permissionsPopoverEl) permissionsPopoverEl = document.getElementById('PermissionsPopover');
    if (!permissionsPopoverEl) return;

    if (!isPermissionsPopoverOpen) {
        permissionsPopoverEl.style.display = 'none';
        if (permissionsBadgeEl) permissionsBadgeEl.setAttribute('aria-expanded', 'false');
        return;
    }

    permissionsPopoverEl.style.display = 'flex';
    if (permissionsBadgeEl) permissionsBadgeEl.setAttribute('aria-expanded', 'true');

    if (currentPermissionsIsPrivate) {
        renderPermissionsPopoverContent('Private Profile', {}, true);
        return;
    }

    let hostname = '';
    try {
        hostname = new URL(currentPermissionsUrl).hostname;
    } catch (_) {}

    if (hostname && typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.getDomainPermissions === 'function') {
        window.miseAPI.getDomainPermissions(hostname).then((perms) => {
            renderPermissionsPopoverContent(hostname, perms || {}, false);
        }).catch(() => {
            renderPermissionsPopoverContent(hostname, {}, false);
        });
    } else {
        renderPermissionsPopoverContent(hostname || 'Site', {}, false);
    }
}

export function renderPermissionsPopoverContent(domain, perms = {}, isPrivate = false) {
    if (!popoverDomainEl) popoverDomainEl = document.getElementById('PermissionsPopoverDomain');
    if (!popoverBodyEl) popoverBodyEl = document.getElementById('PermissionsPopoverBody');
    if (!popoverPrefsBtn) popoverPrefsBtn = document.getElementById('PermissionsPopoverPrefsBtn');
    if (!popoverBodyEl) return;

    if (popoverDomainEl) {
        popoverDomainEl.textContent = domain;
    }

    if (isPrivate) {
        if (popoverPrefsBtn) popoverPrefsBtn.style.display = 'none';
        popoverBodyEl.innerHTML = `
            <div class="permissions-private-advisory">
                <i class="fa-solid fa-lock" style="font-size: 20px; color: #f7768e; margin-bottom: 8px;"></i>
                <div style="font-weight: 600; margin-bottom: 4px; color: var(--text);">Zero-Trust Sensor Lockdown</div>
                <div style="font-size: 11px; color: var(--text); opacity: 0.8; line-height: 1.4;">
                    Hardware sensors, camera, microphone, geolocation, and clipboard access are strictly disabled in Private Profile to prevent device fingerprinting and physical location tracking.
                </div>
            </div>
        `;
        return;
    }

    if (popoverPrefsBtn) popoverPrefsBtn.style.display = 'inline-flex';

    const capabilities = [
        { key: 'media:audio', label: 'Microphone', icon: 'fa-microphone' },
        { key: 'media:video', label: 'Camera', icon: 'fa-video' },
        { key: 'geolocation', label: 'Geolocation', icon: 'fa-location-dot' },
        { key: 'clipboard-read', label: 'Clipboard Read', icon: 'fa-clipboard' }
    ];

    let itemsHtml = '';
    for (const cap of capabilities) {
        const state = perms[cap.key] || 'prompt';
        const safeDomain = typeof escapeHtml === 'function' ? escapeHtml(domain) : domain;
        itemsHtml += `
            <div class="permissions-popover-item">
                <span class="permissions-popover-label">
                    <i class="fa-solid ${cap.icon}"></i>
                    <span>${cap.label}</span>
                </span>
                <select class="permissions-popover-select" data-domain="${safeDomain}" data-cap="${cap.key}">
                    <option value="prompt"${state === 'prompt' ? ' selected' : ''}>Ask (Default)</option>
                    <option value="allow"${state === 'allow' ? ' selected' : ''}>Allow</option>
                    <option value="deny"${state === 'deny' ? ' selected' : ''}>Block</option>
                </select>
            </div>
        `;
    }
    popoverBodyEl.innerHTML = itemsHtml;

    const selects = popoverBodyEl.querySelectorAll('.permissions-popover-select');
    for (const sel of selects) {
        sel.addEventListener('change', async (e) => {
            const dom = e.target.dataset.domain;
            const cap = e.target.dataset.cap;
            const val = e.target.value;
            if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.setDomainPermission === 'function') {
                await window.miseAPI.setDomainPermission(dom, cap, val);
                const updated = await window.miseAPI.getDomainPermissions(dom);
                renderPermissionsBadgeUI(dom, updated || {});
            }
        });
    }
}

function applyPartitionProxyIndicator(expectedKey, partitionStr, baseTitle) {
    if (typeof window === 'undefined' || !window.miseAPI || typeof window.miseAPI.getActiveProxyStatus !== 'function') {
        return;
    }
    window.miseAPI.getActiveProxyStatus(partitionStr).then(status => {
        if (!partitionBadgeEl || lastPartitionKey !== expectedKey || !status) return;
        const existingTag = partitionBadgeEl.querySelector('.status-proxy-tag');
        if (existingTag) existingTag.remove();
        if (status.proxied) {
            const label = status.effectiveMode === 'pac_script' ? 'PAC' : 'Proxy';
            const tag = document.createElement('span');
            tag.className = 'status-proxy-tag';
            tag.style.marginLeft = '5px';
            tag.style.opacity = '0.85';
            tag.style.fontSize = '10px';
            tag.textContent = `· ${label}`;
            partitionBadgeEl.appendChild(tag);
            partitionBadgeEl.title = `${baseTitle} | Proxy: ${status.proxyRulesSummary}`;
        } else {
            partitionBadgeEl.title = `${baseTitle} | Proxy: ${status.proxyRulesSummary}`;
        }
    }).catch(() => {});
}

export function refreshPartitionProxyIndicator() {
    lastPartitionKey = '';
    const isPriv = state.globalPrivateModeActive || state.sessionState?.current_workspace === 'Private';
    updatePartitionBadge(state.sessionState?.current_workspace, isPriv);
}

export function updatePartitionBadge(workspaceName, isPrivate) {
    if (!partitionBadgeEl) partitionBadgeEl = document.getElementById('StatusBarPartition');
    if (!partitionBadgeEl) return;

    const privateProfile = isPrivate || workspaceName === 'Private' || getWorkspacePartition(workspaceName) === 'MisePrivateProfile' || state.globalPrivateModeActive;
    const ws = privateProfile ? null : workspaceName || state.sessionState.current_workspace || 'Workspace 1';
    const visual = (typeof resolveWorkspaceVisual === 'function' && !privateProfile)
        ? resolveWorkspaceVisual(ws, state.sessionState)
        : null;
    const key = privateProfile ? 'private' : `workspace:${ws}:${visual?.color}:${visual?.glyph}`;
    if (key === lastPartitionKey) return;
    lastPartitionKey = key;

    syncSentinelStatusBadge(ws || 'Private', privateProfile);

    if (privateProfile) {
        partitionBadgeEl.innerHTML = '<i class="fa-solid fa-user-secret"></i><span class="status-badge-text">Private Profile</span>';
        partitionBadgeEl.className = 'status-badge status-badge-partition partition-private';
        partitionBadgeEl.style.borderColor = '';
        const baseTitle = 'Partition: MisePrivateProfile (Click to manage workspaces)';
        partitionBadgeEl.title = baseTitle;
        applyPartitionProxyIndicator(key, 'MisePrivateProfile', baseTitle);
        return;
    }

    const partitionStr = getWorkspacePartition(ws);
    const safeWs = typeof escapeHtml === 'function' ? escapeHtml(ws) : ws;
    if (visual) {
        const safeGlyph = typeof escapeHtml === 'function' ? escapeHtml(visual.glyph) : visual.glyph;
        partitionBadgeEl.innerHTML = `<span class="status-ws-glyph" style="margin-right: 5px; color: ${visual.color}; font-weight: 700;">${safeGlyph}</span><span class="status-badge-text">${safeWs}</span>`;
        partitionBadgeEl.style.borderColor = visual.color;
    } else {
        partitionBadgeEl.innerHTML = `<i class="fa-solid fa-box-archive"></i><span class="status-badge-text">${safeWs}</span>`;
        partitionBadgeEl.style.borderColor = '';
    }
    partitionBadgeEl.className = 'status-badge status-badge-partition partition-container';
    const baseTitle = `Container partition: ${partitionStr} (Click to manage workspaces)`;
    partitionBadgeEl.title = baseTitle;
    applyPartitionProxyIndicator(key, partitionStr, baseTitle);
}

export function setMode(modeName) {
    currentMode = modeName || 'NORMAL';
    if (!modeBadgeEl) modeBadgeEl = document.getElementById('StatusBarMode');
    if (!modeBadgeEl) return;

    modeBadgeEl.textContent = currentMode;
    modeBadgeEl.className = `status-badge status-badge-mode mode-${currentMode.toLowerCase()}`;
    modeBadgeEl.title = `Current browser mode: ${currentMode}`;
}

export function getMode() {
    return currentMode;
}

export function recalculateMode() {
    const currentWS = state.sessionState.current_workspace;
    let nextMode = 'NORMAL';

    if (isPassthroughModeActive) {
        nextMode = 'PASSTHROUGH';
    } else if (isHintsModeActive) {
        nextMode = 'HINTS';
    } else if (isHostInputFocused || isGuestInputFocused) {
        nextMode = 'INSERT';
    } else if (isSplitActive(currentWS)) {
        nextMode = 'SPLIT';
    } else {
        nextMode = 'NORMAL';
    }

    setMode(nextMode);
}

export function togglePassthroughMode(force) {
    if (typeof force === 'boolean') {
        isPassthroughModeActive = force;
    } else {
        isPassthroughModeActive = !isPassthroughModeActive;
    }
    recalculateMode();

    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : 0;
    const activeWv = state.activeViewsCache[currentWS]?.[currentIdx];
    if (activeWv) {
        activeWv.__miseKeyboardMode ||= {};
        activeWv.__miseKeyboardMode.passthrough = isPassthroughModeActive;
    }
    if (activeWv && typeof activeWv.send === 'function') {
        try {
            activeWv.send('set-passthrough-mode', isPassthroughModeActive);
        } catch (err) {}
    }

    if (isPassthroughModeActive) {
        setTargetUrl('PASSTHROUGH mode enabled (Shift+Escape to return)', 2500);
    } else {
        setTargetUrl('NORMAL mode restored', 1500);
    }
    return isPassthroughModeActive;
}

export function handleGuestPassthroughState(isActive, wsName, tabIdx) {
    const view = state.activeViewsCache[wsName]?.[tabIdx];
    if (view) {
        view.__miseKeyboardMode ||= {};
        view.__miseKeyboardMode.passthrough = !!isActive;
    }
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : 0;

    if (wsName === currentWS && tabIdx === currentIdx) {
        const nextState = !!isActive;
        if (isPassthroughModeActive !== nextState) {
            isPassthroughModeActive = nextState;
            recalculateMode();
            if (isPassthroughModeActive) {
                setTargetUrl('PASSTHROUGH mode enabled (Shift+Escape to return)', 2500);
            } else {
                setTargetUrl('NORMAL mode restored', 1500);
            }
        }
    }
}

export function isPassthroughActive() {
    return isPassthroughModeActive;
}

export function handleGuestInputFocus(isFocused, wsName, tabIdx) {
    const view = state.activeViewsCache[wsName]?.[tabIdx];
    if (view) {
        view.__miseKeyboardMode ||= {};
        view.__miseKeyboardMode.input = !!isFocused;
    }
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : 0;

    if (wsName === currentWS && tabIdx === currentIdx) {
        const nextState = !!isFocused;
        if (isGuestInputFocused !== nextState) {
            isGuestInputFocused = nextState;
            recalculateMode();
        }
    }
}

export function handleGuestHintsState(isActive, wsName, tabIdx) {
    const view = state.activeViewsCache[wsName]?.[tabIdx];
    if (view) {
        view.__miseKeyboardMode ||= {};
        view.__miseKeyboardMode.hints = !!isActive;
    }
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : 0;

    if (wsName === currentWS && tabIdx === currentIdx) {
        const nextState = !!isActive;
        if (isHintsModeActive !== nextState) {
            isHintsModeActive = nextState;
            recalculateMode();
        }
    }
}

export function updateStatusBarFromActiveView() {
    const currentWS = state.sessionState.current_workspace;
    const isPrivate = currentWS === 'Private' || getWorkspacePartition(currentWS) === 'MisePrivateProfile' || !!state.globalPrivateModeActive;
    updatePartitionBadge(currentWS, isPrivate);

    const activeListItem = document.querySelector('#TabList li.selected');
    const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : 0;
    const urls = state.sessionState.workspaces[currentWS] || [];
    const activeUrl = urls[currentIdx] || '';

    updateSecurityStatus(activeUrl);
    updatePermissionsStatus(activeUrl, isPrivate);
    updateMediaOffloadStatus(activeUrl);
    updateQrStatus(activeUrl);
    updateUserContentBadge(activeUrl, isPrivate);
    setTargetUrl('');

    const addressBar = document.getElementById('WideAddressBar');
    if (addressBar && document.activeElement !== addressBar) {
        addressBar.value = checkIsNewTabUrl(activeUrl) ? '' : (activeUrl || '');
    }

    const activeWv = state.activeViewsCache[currentWS]?.[currentIdx];
    const mode = activeWv?.__miseKeyboardMode || {};
    isGuestInputFocused = !!mode.input;
    isHintsModeActive = !!mode.hints;
    isPassthroughModeActive = !!mode.passthrough;
    recalculateMode();

    updateDarkReaderButtonUI(isWebviewDarkReaderActive(activeWv));
    if (typeof updateTuiStatusBadgeUI === 'function') updateTuiStatusBadgeUI(activeWv);
    updateReaderViewButtonUI(!!(activeWv && activeWv.__miseReaderActive));
}

export function updateReaderViewButtonUI(enabled) {
    const btn = document.getElementById('reader-view-btn');
    if (!btn) return;
    if (enabled) {
        btn.classList.add('active');
        btn.title = 'Toggle Reader View (Active - F9 / e)';
    } else {
        btn.classList.remove('active');
        btn.title = 'Toggle Reader View (F9 / e)';
    }
}

export function toggleStatusBar(force) {
    if (!statusBarEl) statusBarEl = document.getElementById('StatusBar');
    if (!statusBarEl) return;

    if (typeof force === 'boolean') {
        isStatusBarEnabled = force;
    } else {
        isStatusBarEnabled = !isStatusBarEnabled;
    }

    statusBarEl.style.display = isStatusBarEnabled ? 'flex' : 'none';
    if (statusBarEl.dataset) {
        delete statusBarEl.dataset.temporarilyRevealed;
    }

    const topBarEl = document.getElementById('TopAddressBar');
    if (topBarEl) {
        if (state.addressBarPosition === 'top') {
            topBarEl.style.display = isStatusBarEnabled ? 'flex' : 'none';
        }
        if (topBarEl.dataset) {
            delete topBarEl.dataset.temporarilyRevealed;
        }
    }

    // Synchronise with settings if API available
    if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        window.miseAPI.updateBrowserSettings({ show_status_bar: isStatusBarEnabled }).catch(() => {});
    }

    // Update preferences toggle checkbox if present
    const toggleInput = document.getElementById('setting-status-bar-toggle');
    if (toggleInput) {
        toggleInput.checked = isStatusBarEnabled;
    }

    return isStatusBarEnabled;
}

export function isStatusBarVisible() {
    return isStatusBarEnabled;
}

const KNOWN_MEDIA_EXTS = new Set([
    '.mp4', '.webm', '.mkv', '.m3u8', '.mpd',
    '.flv', '.mov', '.avi', '.ogg', '.ogv'
]);

const YOUTUBE_HOSTS = new Set([
    'youtube.com', 'www.youtube.com', 'm.youtube.com',
    'music.youtube.com', 'gaming.youtube.com', 'youtu.be'
]);

function checkIsMediaCandidate(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string' || rawUrl === 'about:blank') return false;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        const host = parsed.hostname.toLowerCase();
        const isYtHost = YOUTUBE_HOSTS.has(host) || Array.from(YOUTUBE_HOSTS).some(h => host.endsWith('.' + h));
        if (isYtHost) {
            if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
                return parsed.pathname.length > 1;
            }
            const pathname = parsed.pathname.toLowerCase();
            if (pathname === '/watch' || pathname.startsWith('/watch/')) {
                return parsed.searchParams.has('v') || parsed.searchParams.has('list');
            }
            if (pathname.startsWith('/shorts/') && pathname.length > 8) return true;
            if (pathname.startsWith('/live/') && pathname.length > 6) return true;
            if (pathname.startsWith('/embed/') && pathname.length > 7) return true;
            if (pathname.startsWith('/v/') && pathname.length > 3) return true;
            if (pathname === '/playlist' && parsed.searchParams.has('list')) return true;
            return false;
        }
        const pathname = parsed.pathname.toLowerCase();
        const dot = pathname.lastIndexOf('.');
        if (dot !== -1 && KNOWN_MEDIA_EXTS.has(pathname.slice(dot))) return true;
    } catch (_) {}
    return false;
}

export function updateMediaOffloadStatus(url) {
    if (!mediaOffloadBadgeEl) {
        mediaOffloadBadgeEl = document.getElementById('StatusBarMediaOffload');
    }
    if (!mediaOffloadBadgeEl) return;

    let isMedia = checkIsMediaCandidate(url);
    if (!isMedia && url && window.miseAPI && typeof window.miseAPI.isCandidateMediaUrl === 'function') {
        try {
            isMedia = window.miseAPI.isCandidateMediaUrl(url);
        } catch (_) {}
    }

    mediaOffloadBadgeEl.style.display = isMedia ? 'inline-flex' : 'none';
}

function checkIsShareableQrUrl(rawUrl) {
    if (typeof isShareableQrUrl === 'function') {
        return isShareableQrUrl(rawUrl);
    }
    if (!rawUrl || typeof rawUrl !== 'string' || rawUrl === 'about:blank' || rawUrl.length > 2048 || rawUrl.includes('error.html')) {
        return false;
    }
    try {
        const parsed = new URL(rawUrl);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch (_) {
        return false;
    }
}

export function updateQrStatus(url) {
    if (!qrBadgeEl) {
        qrBadgeEl = document.getElementById('StatusBarQr');
    }
    if (!qrBadgeEl) return;

    const shareable = checkIsShareableQrUrl(url);
    qrBadgeEl.style.display = shareable ? 'inline-flex' : 'none';
}

export function updateQrBadgeActiveState(isOpen) {
    if (!qrBadgeEl) {
        qrBadgeEl = document.getElementById('StatusBarQr');
    }
    if (!qrBadgeEl) return;

    if (typeof qrBadgeEl.setAttribute === 'function') {
        qrBadgeEl.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
    if (qrBadgeEl.classList && typeof qrBadgeEl.classList.toggle === 'function') {
        qrBadgeEl.classList.toggle('active', !!isOpen);
    }
}

export function updateUserContentBadgeActiveState(isOpen) {
    if (!userContentBadgeEl && typeof document !== 'undefined') {
        userContentBadgeEl = document.getElementById('StatusBarUserContent');
    }
    if (!userContentBadgeEl) return;

    if (typeof userContentBadgeEl.setAttribute === 'function') {
        userContentBadgeEl.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
    if (userContentBadgeEl.classList && typeof userContentBadgeEl.classList.toggle === 'function') {
        userContentBadgeEl.classList.toggle('active', !!isOpen);
    }
}

export async function updateUserContentBadge(url, isPrivate = false) {
    if (!userContentBadgeEl && typeof document !== 'undefined') {
        userContentBadgeEl = document.getElementById('StatusBarUserContent');
    }
    if (!userContentBadgeEl) return;

    const reqId = ++userContentBadgeRequestId;
    if (!url || typeof url !== 'string' || url.startsWith('about:') || url.startsWith('devtools:') || checkIsNewTabUrl(url)) {
        userContentBadgeEl.style.display = 'none';
        return;
    }

    let parsedProtocol = '';
    try {
        parsedProtocol = new URL(url).protocol;
    } catch (_) {}
    if (parsedProtocol !== 'http:' && parsedProtocol !== 'https:') {
        userContentBadgeEl.style.display = 'none';
        return;
    }

    if (typeof window === 'undefined' || !window.miseAPI || typeof window.miseAPI.getUserContentSummary !== 'function') {
        userContentBadgeEl.style.display = 'none';
        return;
    }

    try {
        const summary = await window.miseAPI.getUserContentSummary(url);
        if (reqId !== userContentBadgeRequestId) return;
        if (!summary) {
            userContentBadgeEl.style.display = 'none';
            return;
        }
        const activeScripts = isPrivate ? 0 : (Number(summary.activeScriptsCount) || 0);
        const activeStyles = Number(summary.activeStylesCount) || 0;
        const totalActive = activeScripts + activeStyles;

        if (totalActive <= 0) {
            userContentBadgeEl.style.display = 'none';
            return;
        }

        const textSpan = userContentBadgeEl.querySelector('.status-badge-text');
        if (textSpan) textSpan.textContent = String(totalActive);
        const scriptLabel = `${activeScripts} script${activeScripts === 1 ? '' : 's'}`;
        const styleLabel = `${activeStyles} style${activeStyles === 1 ? '' : 's'}`;
        userContentBadgeEl.title = `Active User Content: ${scriptLabel}, ${styleLabel} (Click to manage)`;
        userContentBadgeEl.style.display = 'inline-flex';
    } catch (_) {
        if (reqId === userContentBadgeRequestId) {
            userContentBadgeEl.style.display = 'none';
        }
    }
}

export function showUpdateReadyBadge(info = {}) {
    if (typeof document === 'undefined') return;
    if (!updateBadgeEl) {
        updateBadgeEl = document.getElementById('StatusBarUpdate');
    }
    if (!updateBadgeEl && typeof document.createElement === 'function') {
        const rightContainer = (typeof document.querySelector === 'function' ? document.querySelector('.status-bar-right') : null)
            || statusBarEl
            || document.getElementById('StatusBar');
        if (rightContainer && typeof rightContainer.appendChild === 'function') {
            const badge = document.createElement('span');
            badge.id = 'StatusBarUpdate';
            badge.className = 'status-badge status-badge-update';
            badge.tabIndex = 0;
            badge.setAttribute('role', 'button');
            badge.addEventListener('click', (e) => {
                if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
                if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.quitAndInstall === 'function') {
                    window.miseAPI.quitAndInstall();
                }
            });
            badge.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    badge.click();
                }
            });
            rightContainer.appendChild(badge);
            updateBadgeEl = badge;
        }
    }
    if (!updateBadgeEl) return;

    const version = (info && (info.version || info.latestVersion)) ? String(info.version || info.latestVersion) : '';
    updateBadgeEl.innerHTML = '<span class="status-badge-text">⟳ Restart to update</span>';
    updateBadgeEl.title = version
        ? `Update v${version} ready: Click to restart and install`
        : 'Update downloaded and ready to install (Click to restart)';
    updateBadgeEl.style.display = 'inline-flex';
}

export async function triggerMediaOffloadForActiveTab() {
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : 0;
    const activeWv = state.activeViewsCache[currentWS]?.[currentIdx];
    const targetUrl = (activeWv && typeof activeWv.getURL === 'function' ? activeWv.getURL() : '') || (state.sessionState.workspaces[currentWS]?.[currentIdx]);

    if (!targetUrl) return;

    let isMedia = checkIsMediaCandidate(targetUrl);
    if (!isMedia && window.miseAPI && typeof window.miseAPI.isCandidateMediaUrl === 'function') {
        try {
            isMedia = window.miseAPI.isCandidateMediaUrl(targetUrl);
        } catch (_) {}
    }
    if (!isMedia) {
        if (typeof showNotificationToast === 'function') {
            showNotificationToast('Active page is not a supported media stream');
        }
        return;
    }

    if (!mediaOffloadBadgeEl) {
        mediaOffloadBadgeEl = document.getElementById('StatusBarMediaOffload');
    }

    if (mediaOffloadBadgeEl) {
        mediaOffloadBadgeEl.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span class="status-badge-text">LOADING...</span>';
    }
    if (typeof showNotificationToast === 'function') {
        showNotificationToast('Offloading video to mpv...');
    }

    try {
        if (window.miseAPI && typeof window.miseAPI.launchMediaOffload === 'function') {
            const res = await window.miseAPI.launchMediaOffload(targetUrl);
            if (res && res.success) {
                setTargetUrl('Playing in mpv: ' + targetUrl, 3000);
                if (typeof showNotificationToast === 'function') {
                    showNotificationToast('Stream launched in mpv');
                }
            } else if (res && res.error) {
                setTargetUrl('mpv offload error: ' + res.error, 3500);
                if (typeof showNotificationToast === 'function') {
                    showNotificationToast('mpv error: ' + res.error);
                }
            }
        }
    } finally {
        if (mediaOffloadBadgeEl) {
            mediaOffloadBadgeEl.innerHTML = '<i class="fa-solid fa-play"></i><span class="status-badge-text">MPV</span>';
        }
    }
}

if (typeof window !== 'undefined') {
    window.triggerMediaOffloadForActiveTab = triggerMediaOffloadForActiveTab;
}
