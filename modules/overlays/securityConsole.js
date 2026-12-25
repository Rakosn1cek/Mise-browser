// modules/overlays/securityConsole.js
// Lean modal facade for Mise Sentinel Security Console and Preferences bindings (100% textContent)

import { state } from '../state.js';
import { focusActiveWebview } from '../utils.js';
import { ensureOverlayMounted } from '../templateLoader.js';
import {
    getCurrentReport,
    setCurrentReport,
    setMutedRules,
    toggleDecodedLayers,
    stepSelectedFinding,
    toggleSuppressSelected,
    renderReport,
    exportCurrentAuditReceipt
} from './sentinel/reportView.js';
import { refreshQuarantineList } from './sentinel/quarantineView.js';
import {
    refreshFeedAudit,
    previewRuleCandidate,
    copyLastRuleCandidate,
    openLastRuleCandidateIssue
} from './sentinel/feedAuditView.js';
import {
    syncSentinelPreferencesUI,
    bindSentinelPreferenceControls
} from './sentinel/sentinelPreferences.js';

let activeTab = 'scanner';

function focusOverlayContainer(overlay) {
    if (!overlay) return;
    if (document.activeElement && !overlay.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
    }
    if (typeof overlay.focus === 'function') {
        overlay.focus({ preventScroll: true });
    }
}

function handleInspectQuarantineReport(report) {
    setCurrentReport(report);
    switchTab('report');
    renderReport();
}

function switchTab(tabName) {
    activeTab = tabName;
    const tabs = ['scanner', 'report', 'quarantine', 'feeds'];
    for (let i = 0; i < tabs.length; i += 1) {
        const t = tabs[i];
        const cap = t.charAt(0).toUpperCase() + t.slice(1);
        const btn = document.getElementById(`SentinelTabBtn${cap}`);
        const panel = document.getElementById(`SentinelPanel${cap}`);
        const isActive = t === tabName;
        if (btn) {
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        }
        if (panel) {
            panel.style.display = isActive ? 'flex' : 'none';
        }
    }
    if (tabName === 'quarantine') {
        refreshQuarantineList({ onInspectReport: handleInspectQuarantineReport }).catch(() => {});
    } else if (tabName === 'feeds') {
        refreshFeedAudit().catch(() => {});
    }
    if (tabName !== 'scanner') {
        focusOverlayContainer(document.getElementById('SecurityConsoleOverlay'));
    }
}

async function runScriptScanFromUI() {
    const scriptEl = document.getElementById('SentinelScriptInput');
    const nameEl = document.getElementById('SentinelFileNameInput');
    const statusEl = document.getElementById('SentinelScannerStatus');
    if (!scriptEl || !window.miseAPI || typeof window.miseAPI.sentinelScanText !== 'function') return;

    const text = scriptEl.value || '';
    if (!text.trim()) return;
    if (statusEl) statusEl.textContent = 'Scanning script...';

    try {
        const report = await window.miseAPI.sentinelScanText({
            text,
            fileName: (nameEl && nameEl.value.trim()) || 'snippet.sh'
        });
        setCurrentReport(report);
        if (statusEl) statusEl.textContent = '';
        switchTab('report');
        renderReport();
    } catch (err) {
        if (statusEl) statusEl.textContent = err && err.message ? err.message : 'Scan failed.';
    }
}

async function runDetonationFromUI() {
    const scriptEl = document.getElementById('SentinelScriptInput');
    const nameEl = document.getElementById('SentinelFileNameInput');
    const statusEl = document.getElementById('SentinelScannerStatus');
    if (!scriptEl || !window.miseAPI || typeof window.miseAPI.sentinelDetonateText !== 'function') return;

    const text = scriptEl.value || '';
    if (!text.trim()) return;
    if (statusEl) statusEl.textContent = 'Detonating payload inside disposable sandbox (1.5 s max)...';

    try {
        const report = await window.miseAPI.sentinelDetonateText({
            text,
            fileName: (nameEl && nameEl.value.trim()) || 'payload.js'
        });
        setCurrentReport(report);
        if (statusEl) statusEl.textContent = '';
        switchTab('report');
        renderReport();
    } catch (err) {
        if (statusEl) statusEl.textContent = err && err.message ? err.message : 'Sandbox detonation failed.';
    }
}

async function runUrlScanFromUI() {
    const urlEl = document.getElementById('SentinelRemoteUrlInput');
    const statusEl = document.getElementById('SentinelScannerStatus');
    if (!urlEl || !window.miseAPI || typeof window.miseAPI.sentinelScanRemoteUrl !== 'function') return;

    const url = urlEl.value.trim();
    if (!url) return;
    if (statusEl) statusEl.textContent = 'Fetching and scanning remote script...';

    try {
        const report = await window.miseAPI.sentinelScanRemoteUrl({ url });
        setCurrentReport(report);
        if (statusEl) statusEl.textContent = '';
        switchTab('report');
        renderReport();
    } catch (err) {
        if (statusEl) statusEl.textContent = err && err.message ? err.message : 'Remote scan failed.';
    }
}

function handleOverlayKeydown(e) {
    const overlay = document.getElementById('SecurityConsoleOverlay');
    if (!overlay || overlay.style.display === 'none') return;

    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    const isEditing = tag === 'input' || tag === 'textarea';

    if (e.key === 'Escape' || (!isEditing && e.key === 'q')) {
        e.preventDefault();
        closeSecurityConsole();
        return;
    }

    if (isEditing && e.key === 'Enter' && e.ctrlKey) {
        e.preventDefault();
        runScriptScanFromUI();
        return;
    }

    if (activeTab === 'report' && !isEditing) {
        if (e.key === 'j' || e.key === 'ArrowDown') {
            if (stepSelectedFinding(1)) e.preventDefault();
        } else if (e.key === 'k' || e.key === 'ArrowUp') {
            if (stepSelectedFinding(-1)) e.preventDefault();
        } else if (e.key === 's') {
            e.preventDefault();
            toggleSuppressSelected().catch(() => {});
        } else if (e.key === 'l') {
            e.preventDefault();
            toggleDecodedLayers();
        }
    }
}

function initSecurityConsole() {
    document.getElementById('SentinelCloseBtn')?.addEventListener('click', closeSecurityConsole);
    document.getElementById('SentinelTabBtnScanner')?.addEventListener('click', () => switchTab('scanner'));
    document.getElementById('SentinelTabBtnReport')?.addEventListener('click', () => {
        switchTab('report');
        renderReport();
    });
    document.getElementById('SentinelTabBtnQuarantine')?.addEventListener('click', () => switchTab('quarantine'));
    document.getElementById('SentinelTabBtnFeeds')?.addEventListener('click', () => switchTab('feeds'));
    document.getElementById('SentinelScanScriptBtn')?.addEventListener('click', runScriptScanFromUI);
    document.getElementById('SentinelDetonateBtn')?.addEventListener('click', runDetonationFromUI);
    document.getElementById('SentinelScanUrlBtn')?.addEventListener('click', runUrlScanFromUI);
    document.getElementById('SentinelToggleLayersBtn')?.addEventListener('click', toggleDecodedLayers);
    document.getElementById('SentinelCopyReceiptMdBtn')?.addEventListener('click', () => exportCurrentAuditReceipt('markdown').catch(() => {}));
    document.getElementById('SentinelExportReceiptJsonBtn')?.addEventListener('click', () => exportCurrentAuditReceipt('json').catch(() => {}));
    document.getElementById('SentinelRefreshQuarantineBtn')?.addEventListener('click', () => refreshQuarantineList({ onInspectReport: handleInspectQuarantineReport }).catch(() => {}));
    document.getElementById('SentinelRefreshFeedsBtn')?.addEventListener('click', () => refreshFeedAudit().catch(() => {}));
    document.getElementById('SentinelPreviewCandidateBtn')?.addEventListener('click', () => previewRuleCandidate({ getCurrentReport }).catch(() => {}));
    document.getElementById('SentinelCopyCandidateBtn')?.addEventListener('click', copyLastRuleCandidate);
    document.getElementById('SentinelOpenIssueBtn')?.addEventListener('click', openLastRuleCandidateIssue);
    document.getElementById('SentinelRemoteUrlInput')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            runUrlScanFromUI();
        }
    });
    document.addEventListener('keydown', handleOverlayKeydown);
}

function restoreWebviewFocusIfIdle() {
    if (
        state.paletteActive || state.dashboardActive || state.preferencesActive ||
        state.historyActive || state.notesActive || state.bookmarksActive ||
        state.diagnosticsActive || state.notificationsActive || state.taskManagerActive ||
        state.securityConsoleActive
    ) {
        return;
    }
    if (typeof focusActiveWebview === 'function') {
        focusActiveWebview();
    }
}

export async function openSecurityConsole(options = {}) {
    const overlay = await ensureOverlayMounted('SecurityConsoleOverlay', 'security-console', '#webview-container', initSecurityConsole);
    if (!overlay) return;

    if (state.preferencesActive && typeof window.togglePreferencesView === 'function') {
        await window.togglePreferencesView();
    }

    if (window.miseAPI && typeof window.miseAPI.sentinelGetStatus === 'function') {
        try {
            const st = await window.miseAPI.sentinelGetStatus();
            setMutedRules(st.mutedRules);
        } catch {
            // Ignore status read errors
        }
    }

    state.securityConsoleActive = true;
    overlay.style.display = 'flex';
    focusOverlayContainer(overlay);

    if (options.report) {
        setCurrentReport(options.report);
        switchTab('report');
        renderReport();
    } else if (options.remoteUrl) {
        switchTab('scanner');
        const urlEl = document.getElementById('SentinelRemoteUrlInput');
        if (urlEl) urlEl.value = options.remoteUrl;
        await runUrlScanFromUI();
    } else if (options.text) {
        switchTab('scanner');
        const scriptEl = document.getElementById('SentinelScriptInput');
        if (scriptEl) scriptEl.value = options.text;
        await runScriptScanFromUI();
    } else {
        switchTab(options.tab || 'scanner');
    }
}

export function closeSecurityConsole(options = {}) {
    const overlay = document.getElementById('SecurityConsoleOverlay');
    if (document.activeElement && overlay && overlay.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
    }
    if (overlay) overlay.style.display = 'none';
    state.securityConsoleActive = false;
    if (options.restoreFocus !== false) {
        restoreWebviewFocusIfIdle();
    }
}

export function toggleSecurityConsole() {
    const overlay = document.getElementById('SecurityConsoleOverlay');
    if (overlay && overlay.style.display !== 'none') {
        closeSecurityConsole();
    } else {
        openSecurityConsole();
    }
}

export function openQuarantineVault() {
    return openSecurityConsole({ tab: 'quarantine' });
}

export { syncSentinelPreferencesUI };

export function setupSentinelPreferenceControls() {
    return bindSentinelPreferenceControls({ openSecurityConsole, openQuarantineVault });
}
