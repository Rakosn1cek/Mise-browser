import { state } from '../state.js';
import { setTargetUrl } from '../statusBar.js';
import { openNotesInExternalApp } from '../overlays/notes.js';
import { toggleTabAudioMute, toggleGlobalAudioMute } from './audioManager.js';
import { toggleReaderViewOnActiveTab, exportActiveTabToNotes, exportActiveTabToExternal } from './tabLifecycle.js';
import { spawnNewBlankTab, handleTabRemoval, togglePinActiveTab, restoreLastClosedTab } from './tabOperations.js';

export function dispatchHintMode(opts) {
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    if (!activeListItem) return;
    const currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
    const activeWv = state.activeViewsCache[currentWS]?.[currentIdx];
    if (activeWv && typeof activeWv.executeJavaScript === 'function') {
        const nextOpts = opts?.mode === 'glance'
            ? { ...opts, token: crypto.randomUUID() }
            : opts;
        if (nextOpts?.token && typeof activeWv.send === 'function') {
            try { activeWv.send('arm-glance-hint', nextOpts.token); } catch (_) {}
        }
        const arg = nextOpts ? JSON.stringify(nextOpts) : '';
        activeWv.executeJavaScript(`if (typeof window.toggleHints === 'function') { window.toggleHints(${arg}); }`).catch(() => {});
    }
}

export function handleNormalModeAction(action, extra, webview, currentWS, idx) {
    switch (action) {
        case 'spawn-tab':
            spawnNewBlankTab();
            break;
        case 'remove-tab':
            handleTabRemoval();
            break;
        case 'restore-closed-tab':
            restoreLastClosedTab();
            break;
        case 'toggle-address':
            if (typeof window.displayAddressOverlay === 'function') {
                window.displayAddressOverlay();
            }
            break;
        case 'reload-tab':
            if (webview && typeof webview.reload === 'function') {
                webview.reload();
            }
            break;
        case 'force-reload-tab':
            if (webview && typeof webview.reloadIgnoringCache === 'function') {
                webview.reloadIgnoringCache();
            }
            break;
        case 'history-back':
            navigateFrameBack();
            break;
        case 'history-forward':
            navigateFrameForward();
            break;
        case 'toggle-find':
            if (typeof window.toggleInPageSearch === 'function') {
                window.toggleInPageSearch();
            }
            break;
        case 'find-next':
            if (typeof window.findInPageNext === 'function') {
                window.findInPageNext();
            }
            break;
        case 'find-previous':
            if (typeof window.findInPagePrevious === 'function') {
                window.findInPagePrevious();
            }
            break;
        case 'trigger-hints':
            if (typeof window.triggerLinkHints === 'function') {
                window.triggerLinkHints();
            }
            break;
        case 'trigger-glance-hints':
            if (typeof window.triggerGlanceHints === 'function') {
                window.triggerGlanceHints();
            }
            break;
        case 'toggle-dashboard':
            if (typeof window.toggleDashboardView === 'function') {
                window.toggleDashboardView();
            }
            break;
        case 'focus-sidebar':
            if (typeof window.focusSidebar === 'function') {
                window.focusSidebar();
            } else {
                const selectedTab = document.querySelector('#TabList li.selected') || document.querySelector('#TabList li');
                if (selectedTab) selectedTab.focus();
            }
            break;
        case 'toggle-zen-mode':
            if (typeof window.toggleZenMode === 'function') {
                window.toggleZenMode();
            }
            break;
        case 'yank-url': {
            const urlToYank = extra || (webview && typeof webview.getURL === 'function' ? webview.getURL() : '') || (state.sessionState.workspaces[currentWS]?.[idx]);
            if (urlToYank) {
                if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                    navigator.clipboard.writeText(urlToYank).catch(() => {});
                }
                setTargetUrl(`Yanked URL to clipboard: ${urlToYank}`, 2500);
            }
            break;
        }
        case 'toggle-dark-reader':
            if (typeof window.toggleDarkReaderOnActiveTab === 'function') {
                window.toggleDarkReaderOnActiveTab();
            }
            break;
        case 'toggle-tui-mode':
            if (typeof window.toggleTuiModeOnActiveTab === 'function') {
                window.toggleTuiModeOnActiveTab();
            }
            break;
        case 'toggle-reader-view':
            toggleReaderViewOnActiveTab();
            break;
        case 'toggle-tab-audio-mute':
            toggleTabAudioMute(currentWS, idx);
            break;
        case 'toggle-global-audio-mute':
            toggleGlobalAudioMute();
            break;
        case 'toggle-pin-tab':
            togglePinActiveTab();
            break;
        case 'toggle-help':
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
            break;
        case 'export-reader-to-notes':
            exportActiveTabToNotes();
            break;
        case 'export-reader-to-external':
            exportActiveTabToExternal();
            break;
        case 'open-notes-external':
            openNotesInExternalApp();
            break;
        case 'escape':
            if (typeof window.isTranslationCardActive === 'function' && window.isTranslationCardActive()) {
                window.closeTranslationCard?.();
            } else if (typeof window.isCertificateModalActive === 'function' && window.isCertificateModalActive()) {
                window.closeCertificateModal?.();
            } else if (typeof window.isQrModalActive === 'function' && window.isQrModalActive()) {
                window.closeQrModal?.();
            } else if (state.notesActive && typeof window.toggleNotesOverlay === 'function') {
                window.toggleNotesOverlay();
            } else if (state.bookmarksActive && typeof window.toggleBookmarksOverlay === 'function') {
                window.toggleBookmarksOverlay();
            } else if (state.dashboardActive && typeof window.toggleDashboardView === 'function') {
                window.toggleDashboardView();
            } else if (state.historyActive && typeof window.toggleHistoryOverlay === 'function') {
                window.toggleHistoryOverlay();
            } else if (document.getElementById('FindBarOverlay')?.style.display === 'flex' && typeof window.toggleInPageSearch === 'function') {
                window.toggleInPageSearch(false);
            }
            break;
    }
}

export function navigateFrameBack() {
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    if (!activeListItem) return;

    const currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
    if (state.activeViewsCache[currentWS] && state.activeViewsCache[currentWS][currentIdx]) {
        state.activeViewsCache[currentWS][currentIdx].goBack();
    }
}

export function navigateFrameForward() {
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    if (!activeListItem) return;

    const currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
    if (state.activeViewsCache[currentWS] && state.activeViewsCache[currentWS][currentIdx]) {
        state.activeViewsCache[currentWS][currentIdx].goForward();
    }
}
