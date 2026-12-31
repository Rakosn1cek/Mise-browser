// modules/overlays/peekModal.js
// Ephemeral Tab Peek ("Glance") floating preview manager

import { state } from '../state.js';
import { getWorkspacePartition, focusActiveWebview, isSafeTabUrl } from '../utils.js';
import { destroyGuestWebview, renderWorkspaceUI } from '../webview.js';
import { mountOverlaySync, ensureOverlayMounted } from '../templateLoader.js';
import { attachGlanceWindow, showGlanceWindow, hideGlanceWindow, toggleGlanceMinimise, getGlanceMode, getGlanceGeometry } from './glanceWindow.js';

let activeEscListener = null;
let currentPeekUrl = null;
let currentPeekPartition = null;

function persistGlanceSessionState(openOverride = null) {
    if (!state || !state.sessionState) return;
    const geom = (typeof getGlanceGeometry === 'function' ? getGlanceGeometry() : null)
        || state.sessionState.glance?.geometry
        || null;
    const isOpen = openOverride !== null ? openOverride : isPeekModalActive();
    if (!isOpen || isPeekPrivatePartition() || !currentPeekUrl || !isSafeTabUrl(currentPeekUrl)) {
        state.sessionState.glance = { open: false, url: null, mode: 'normal', geometry: geom };
    } else {
        const currentMode = typeof getGlanceMode === 'function' ? getGlanceMode() : 'normal';
        state.sessionState.glance = {
            open: true,
            url: currentPeekUrl,
            mode: currentMode,
            geometry: geom
        };
    }
    if (window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
        window.miseAPI.saveSession(state.sessionState);
    }
}

export function isPeekPrivatePartition() {
    return currentPeekPartition === 'MisePrivateProfile';
}

export function isPeekModalActive() {
    const overlay = document.getElementById('PeekModalOverlay');
    return !!(overlay && overlay.style.display !== 'none');
}

export function openPeekModal(targetUrl, options = {}) {
    let overlay = document.getElementById('PeekModalOverlay');
    if (!overlay) {
        if (typeof mountOverlaySync === 'function') {
            overlay = mountOverlaySync('PeekModalOverlay', 'peek-modal', 'body');
        }
        if (!overlay && typeof ensureOverlayMounted === 'function') {
            ensureOverlayMounted('PeekModalOverlay', 'peek-modal', 'body').then((mounted) => {
                if (mounted && targetUrl) {
                    openPeekModal(targetUrl, options);
                }
            }).catch((err) => {
                console.error('[PeekModal] Failed to mount PeekModalOverlay:', err);
            });
            return;
        }
    }
    const container = document.getElementById('PeekModalWebviewContainer');
    if (!overlay || !container || !targetUrl) return;

    if (!isSafeTabUrl(targetUrl)) return;
    currentPeekUrl = targetUrl;

    const existingWebview = container.querySelector('webview');
    if (existingWebview) {
        destroyGuestWebview(existingWebview);
    }
    container.innerHTML = '';

    const webview = document.createElement('webview');
    webview.setAttribute('src', targetUrl);
    webview.setAttribute('allowpopups', 'true');
    webview.style.width = '100%';
    webview.style.height = '100%';
    webview.style.display = 'flex';
    webview.style.flex = '1';

    const partition = (state && state.globalPrivateModeActive)
        ? 'MisePrivateProfile'
        : getWorkspacePartition(state?.sessionState?.current_workspace);
    currentPeekPartition = partition;
    webview.setAttribute('partition', partition);

    if (window.miseAPI && typeof window.miseAPI.getWebviewPreloadPath === 'function') {
        const preloadPath = window.miseAPI.getWebviewPreloadPath();
        if (preloadPath) {
            webview.setAttribute('preload', preloadPath);
        }
    }

    const titleEl = document.getElementById('PeekModalTitle');
    const urlEl = document.getElementById('PeekModalUrl');
    if (titleEl) titleEl.textContent = 'Loading preview...';
    if (urlEl) {
        try {
            const parsed = new URL(targetUrl);
            urlEl.textContent = parsed.hostname;
            urlEl.title = targetUrl;
        } catch (_) {
            urlEl.textContent = targetUrl;
        }
    }

    const abortController = typeof AbortController === 'function' ? new AbortController() : null;
    if (abortController) {
        webview.__miseAbortController = abortController;
    }
    const listenerOptions = abortController ? { signal: abortController.signal } : undefined;

    webview.addEventListener('page-title-updated', (e) => {
        if (titleEl && e.title) {
            titleEl.textContent = e.title;
        }
    }, listenerOptions);

    const armGlanceGuest = () => {
        if (typeof webview.send === 'function') {
            try { webview.send('set-glance-preview', true); } catch (_) {}
        }
    };

    webview.addEventListener('dom-ready', () => {
        armGlanceGuest();
        if (overlay.contains?.(document.activeElement) && typeof webview.focus === 'function') {
            try { webview.focus(); } catch (_) {}
        }
    }, listenerOptions);

    webview.addEventListener('did-navigate', (e) => {
        armGlanceGuest();
        if (e.url && isSafeTabUrl(e.url)) {
            currentPeekUrl = e.url;
            if (urlEl) {
                try {
                    const parsed = new URL(e.url);
                    urlEl.textContent = parsed.hostname;
                    urlEl.title = e.url;
                } catch (_) {
                    urlEl.textContent = e.url;
                }
            }
            persistGlanceSessionState(true);
        }
    }, listenerOptions);

    webview.addEventListener('did-navigate-in-page', (e) => {
        if (e.isMainFrame && e.url && isSafeTabUrl(e.url)) {
            currentPeekUrl = e.url;
            if (urlEl) {
                try {
                    const parsed = new URL(e.url);
                    urlEl.textContent = parsed.hostname;
                    urlEl.title = e.url;
                } catch (_) {
                    urlEl.textContent = e.url;
                }
            }
            persistGlanceSessionState(true);
        }
    }, listenerOptions);

    webview.addEventListener('ipc-message', (e) => {
        if (e.channel === 'normal-mode-action' && e.args) {
            if (e.args[0] === 'escape') {
                closePeekModal();
            } else if (e.args[0] === 'promote-peek') {
                promotePeekToTab();
            }
        }
    }, listenerOptions);

    if (window.miseAPI && typeof window.miseAPI.markNextWebviewEphemeral === 'function') {
        window.miseAPI.markNextWebviewEphemeral(targetUrl);
    }
    container.appendChild(webview);
    overlay.style.display = 'flex';
    const win = overlay.querySelector?.('.peek-modal-window');
    if (win) {
        showGlanceWindow(win, {
            initialGeometry: options.initialGeometry || state?.sessionState?.glance?.geometry || null,
            initialMode: options.initialMode || null,
            onStateChange: () => persistGlanceSessionState()
        });
    }
    if (!options.preserveFocus && win && typeof win.focus === 'function') {
        win.focus();
    }
    persistGlanceSessionState(true);

    if (activeEscListener) {
        window.removeEventListener('keydown', activeEscListener);
        activeEscListener = null;
    }

    activeEscListener = (e) => {
        if (!overlay.contains?.(document.activeElement)) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            closePeekModal();
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            promotePeekToTab();
        }
    };
    window.addEventListener('keydown', activeEscListener);

    const closeBtn = document.getElementById('ClosePeekModalBtn');
    if (closeBtn) {
        closeBtn.onclick = () => closePeekModal();
    }

    const promoteBtn = document.getElementById('PromotePeekTabBtn');
    if (promoteBtn) {
        promoteBtn.onclick = () => promotePeekToTab();
    }

    const backBtn = document.getElementById('PeekBackBtn');
    if (backBtn) {
        backBtn.onclick = () => {
            const wv = container.querySelector('webview');
            if (!wv) return;
            try { if (wv.canGoBack()) wv.goBack(); } catch (_) {}
        };
    }

    const forwardBtn = document.getElementById('PeekForwardBtn');
    if (forwardBtn) {
        forwardBtn.onclick = () => {
            const wv = container.querySelector('webview');
            if (!wv) return;
            try { if (wv.canGoForward()) wv.goForward(); } catch (_) {}
        };
    }

    const reloadBtn = document.getElementById('PeekReloadBtn');
    if (reloadBtn) {
        reloadBtn.onclick = () => {
            const wv = container.querySelector('webview');
            if (!wv) return;
            try { wv.reload(); } catch (_) {}
        };
    }

    const minBtn = document.getElementById('MinimisePeekModalBtn');
    if (minBtn) {
        minBtn.onclick = () => {
            toggleGlanceMinimise();
            if (getGlanceMode() === 'minimised') {
                focusActiveWebview();
            }
        };
    }
}

export function closePeekModal(options = {}) {
    const overlay = document.getElementById('PeekModalOverlay');
    const container = document.getElementById('PeekModalWebviewContainer');
    if (!overlay) return;

    const geom = (typeof getGlanceGeometry === 'function' ? getGlanceGeometry() : null)
        || state?.sessionState?.glance?.geometry
        || null;

    hideGlanceWindow();
    overlay.style.display = 'none';

    if (container) {
        const modalWebview = container.querySelector('webview');
        if (modalWebview) {
            destroyGuestWebview(modalWebview);
        }
        container.innerHTML = '';
    }

    if (activeEscListener) {
        window.removeEventListener('keydown', activeEscListener);
        activeEscListener = null;
    }

    currentPeekUrl = null;
    currentPeekPartition = null;
    if (state && state.sessionState) {
        state.sessionState.glance = { open: false, url: null, mode: 'normal', geometry: geom };
        if (window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
            window.miseAPI.saveSession(state.sessionState);
        }
    }
    if (!options?.skipFocus) {
        focusActiveWebview();
    }
}

export function restorePeekFromSession() {
    const saved = state?.sessionState?.glance;
    if (!saved || saved.open !== true || !isSafeTabUrl(saved.url)) {
        return false;
    }
    if (state.globalPrivateModeActive || getWorkspacePartition(state?.sessionState?.current_workspace) === 'MisePrivateProfile') {
        return false;
    }
    openPeekModal(saved.url, {
        initialMode: saved.mode,
        initialGeometry: saved.geometry,
        preserveFocus: saved.mode === 'minimised'
    });
    return true;
}

export function promotePeekToTab() {
    const urlToPromote = currentPeekUrl;
    if (!urlToPromote || !isSafeTabUrl(urlToPromote)) {
        closePeekModal();
        return;
    }

    const currentWS = state?.sessionState?.current_workspace || 'Workspace 1';
    if (!state.sessionState.workspaces) {
        state.sessionState.workspaces = {};
    }
    if (!state.sessionState.workspaces[currentWS]) {
        state.sessionState.workspaces[currentWS] = [];
    }

    state.sessionState.workspaces[currentWS].push(urlToPromote);
    if (window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
        window.miseAPI.saveSession(state.sessionState);
    }

    const newIdx = state.sessionState.workspaces[currentWS].length - 1;
    if (state.tabSleepStates) {
        if (!state.tabSleepStates[currentWS]) state.tabSleepStates[currentWS] = [];
        state.tabSleepStates[currentWS][newIdx] = null;
    }
    if (state.tabActivityTimestamps) {
        if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
        state.tabActivityTimestamps[currentWS][newIdx] = Date.now();
    }
    if (state.tabMediaAudible) {
        if (!state.tabMediaAudible[currentWS]) state.tabMediaAudible[currentWS] = [];
        state.tabMediaAudible[currentWS][newIdx] = false;
    }
    if (!state.tabPinned) state.tabPinned = {};
    if (!state.tabPinned[currentWS]) state.tabPinned[currentWS] = [];
    state.tabPinned[currentWS][newIdx] = false;

    closePeekModal({ skipFocus: true });

    if (typeof renderWorkspaceUI === 'function') {
        renderWorkspaceUI(newIdx);
    } else if (typeof window.renderWorkspaceUI === 'function') {
        window.renderWorkspaceUI(newIdx);
    }
}
