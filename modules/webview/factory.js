// modules/webview/factory.js
// Webview DOM creation, lifecycle listeners, crash recovery, teardown, and new-tab telemetry

import { state, scheduleSessionSave } from '../state.js';
import {
    getActiveWebview,
    getWorkspacePartition,
    isPdfUrl,
    getPdfViewerUrl,
    extractOriginalUrl,
    isTargetPrivateDomain,
    isSafeTabUrl,
    isPersistableTabUrl,
    isSafeRasterFaviconDataUri,
    isBlankOrPlaceholderTitle,
    getCustomTabTitle,
    buildTabTooltip,
    isNewTabUrl
} from '../utils.js';
import { isSplitActive, applySplitLayout, getSplitState } from './splitView.js';
import {
    setTargetUrl,
    updateSecurityStatus,
    clearSubresourceThreatBlocks,
    updatePermissionsStatus,
    updateMediaOffloadStatus,
    updateQrStatus,
    updateStatusBarFromActiveView,
    updateReaderViewButtonUI,
    handleGuestInputFocus,
    handleGuestHintsState,
    handleGuestPassthroughState
} from '../statusBar.js';
import { reapplyWebviewDarkReader } from '../darkReader.js';
import { reapplyWebviewTuiMode } from '../tuiMode.js';
import { openPeekModal } from '../overlays/peekModal.js';
import { updateTabMediaIndicator } from './audioManager.js';
import { handleReaderExportRequest, handleReaderTranslateRequest, updateTabShieldStatus, injectMatchingUserContent } from './tabLifecycle.js';
import { zoomInActiveTab, zoomOutActiveTab, zoomResetActiveTab, applyWebviewZoom } from './zoomManager.js';
import { handleNormalModeAction } from './guestActions.js';
import { renderWorkspaceUI } from './tabStrip.js';
import { spawnTabWithUrl, spawnBackgroundTabWithUrl, handleTabRemoval } from './tabOperations.js';
import { resolveWorkspaceVisual } from '../workspaceVisuals.js';
import { handleNavigation, displayAddressOverlay } from '../navigation.js';
import { handleTargetUrlHover, cancelSentinelPreclickPreview } from '../overlays/sentinelPreview.js';
import { showSocialGuardCard } from '../overlays/sentinelSocialGuard.js';

let cachedHinterCode = null;
let cachedWebviewPreloadPath = null;
let cachedErrorPathname = null;
let cachedNewTabPathname = null;

function setTabLoadingUI(currentWS, liveIdx, isLoading) {
    if (state.sessionState.current_workspace !== currentWS || liveIdx < 0) return;
    if (typeof document === 'undefined') return;
    const targetLi = document.querySelectorAll('#TabList li')[liveIdx];
    if (targetLi) {
        targetLi.classList.toggle('tab-loading', Boolean(isLoading));
    }
}

function isCanonicalInternalPageUrl(rawUrl, kind) {
    if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.startsWith('file:')) return false;
    try {
        const parsedPathname = decodeURIComponent(new URL(rawUrl).pathname);
        if (kind === 'error') {
            if (!cachedErrorPathname && window.miseAPI && typeof window.miseAPI.getErrorPageUrl === 'function') {
                const sample = window.miseAPI.getErrorPageUrl('', 0, '');
                if (sample) cachedErrorPathname = decodeURIComponent(new URL(sample).pathname);
            }
            return Boolean(cachedErrorPathname) && parsedPathname === cachedErrorPathname;
        }
        if (kind === 'newtab') {
            if (!cachedNewTabPathname && window.miseAPI && typeof window.miseAPI.getNewTabUrl === 'function') {
                const sample = window.miseAPI.getNewTabUrl();
                if (sample) cachedNewTabPathname = decodeURIComponent(new URL(sample).pathname);
            }
            return Boolean(cachedNewTabPathname) && parsedPathname === cachedNewTabPathname;
        }
    } catch (_) {}
    return false;
}

function isActiveWebviewContext(webview, currentWS, liveIdx) {
    if (state.sessionState.current_workspace !== currentWS) return false;
    const activeListItem = document.querySelector('#TabList li.selected');
    const selectedIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : -1;
    if (liveIdx === selectedIdx) return true;
    const split = state.splitStates?.[currentWS];
    if (split && split.enabled && (liveIdx === split.primaryIdx || liveIdx === split.secondaryIdx)) {
        return true;
    }
    return false;
}

function getLiveTabIndex(webview, wsName) {
    const views = state.activeViewsCache[wsName];
    if (Array.isArray(views)) {
        const liveIdx = views.indexOf(webview);
        if (liveIdx !== -1) return liveIdx;
    }
    return -1;
}

export function destroyGuestWebview(webview) {
    if (!webview) return;
    webview.__miseDestroyed = true;
    if (typeof cancelSentinelPreclickPreview === 'function') {
        cancelSentinelPreclickPreview();
    }

    try {
        if (webview.ownerDocument?.activeElement === webview || (typeof document !== 'undefined' && document.activeElement === webview)) {
            if (typeof webview.blur === 'function') {
                webview.blur();
            }
        }
    } catch (err) {}

    try {
        if (webview.__miseAbortController) {
            webview.__miseAbortController.abort();
            webview.__miseAbortController = null;
        }
    } catch (err) {}

    try {
        if (typeof webview.setAudioMuted === 'function') {
            webview.setAudioMuted(true);
        }
    } catch (err) {}

    try {
        if (typeof webview.stop === 'function') {
            webview.stop();
        }
    } catch (err) {}

    try {
        if (typeof webview.remove === 'function') {
            webview.remove();
        }
    } catch (err) {}

    if (webview.__miseInjectedScriptIds) {
        webview.__miseInjectedScriptIds.clear();
    }
}

export function handleWebviewCrash(webview, event) {
    if (!webview || webview.__miseDestroyed) return;
    if (event && (event.reason === 'clean-exit' || event.reason === 'killed')) return;

    const now = Date.now();
    webview.__miseCrashTimestamps = (webview.__miseCrashTimestamps || []).filter(t => (now - t) < 10000);

    const maxAutoReloads = 2;
    if (webview.__miseCrashTimestamps.length >= maxAutoReloads) {
        if (typeof setTargetUrl === 'function') {
            setTargetUrl('Webview process crashed repeatedly. Automatic reload suspended. Press Ctrl+R to retry.', 6000);
        }
        return;
    }

    webview.__miseCrashTimestamps.push(now);
    const delay = webview.__miseCrashTimestamps.length > 1 ? 1500 : 500;
    if (typeof setTargetUrl === 'function') {
        setTargetUrl(`Webview process crashed (${event?.reason || 'abnormal'}). Reloading in ${(delay / 1000).toFixed(1)}s...`, 3000);
    }

    setTimeout(() => {
        if (webview && !webview.__miseDestroyed && !webview.__miseAbortController?.signal?.aborted && typeof webview.reload === 'function') {
            try {
                webview.reload();
            } catch (err) {}
        }
    }, delay);
}

export function createWebView(url, currentWS, idx) {
    if (!state.activeViewsCache[currentWS]) state.activeViewsCache[currentWS] = [];
    const webview = document.createElement('webview');
    state.activeViewsCache[currentWS][idx] = webview;
    if (!cachedWebviewPreloadPath && window.miseAPI && typeof window.miseAPI.getWebviewPreloadPath === 'function') {
        cachedWebviewPreloadPath = window.miseAPI.getWebviewPreloadPath();
    }
    if (cachedWebviewPreloadPath) {
        webview.setAttribute('preload', cachedWebviewPreloadPath);
    }
    webview.setAttribute('allowpopups', '');
    
    if (getWorkspacePartition(currentWS) === 'MisePrivateProfile' || state.globalPrivateModeActive || isTargetPrivateDomain(url)) {
        webview.setAttribute('partition', 'MisePrivateProfile');
    } else {
        webview.setAttribute('partition', getWorkspacePartition(currentWS));
    }
    
    const initialSrc = isPdfUrl(url) ? getPdfViewerUrl(url) : url;
    webview.setAttribute('src', initialSrc);

    const abortController = new AbortController();
    webview.__miseAbortController = abortController;
    const listenerOptions = { signal: abortController.signal };

    webview.addEventListener('will-navigate', (e) => {
        cancelSentinelPreclickPreview();
        webview.__miseNavigationEpoch = (webview.__miseNavigationEpoch || 0) + 1;
        webview.__miseMenuCommands = [];
        if (webview.__miseInjectedScriptIds) webview.__miseInjectedScriptIds.clear();
        if (isPdfUrl(e.url)) {
            e.preventDefault();
            webview.setAttribute('src', getPdfViewerUrl(e.url));
        }
    }, listenerOptions);

    const syncTitle = (newTitle) => {
        if (webview.__miseHibernating || webview.__miseDestroyed) return;
        if (isBlankOrPlaceholderTitle(newTitle)) return;
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx < 0) return;

        if (
            state.activeTitlesCache[currentWS]?.[liveIdx] === newTitle &&
            state.sessionState.tab_titles?.[currentWS]?.[liveIdx] === newTitle
        ) {
            return;
        }

        if (!state.activeTitlesCache[currentWS]) state.activeTitlesCache[currentWS] = [];
        state.activeTitlesCache[currentWS][liveIdx] = newTitle;
        if (!state.sessionState.tab_titles) state.sessionState.tab_titles = {};
        if (!state.sessionState.tab_titles[currentWS]) state.sessionState.tab_titles[currentWS] = [];
        state.sessionState.tab_titles[currentWS][liveIdx] = newTitle;
        scheduleSessionSave();

        const targetLi = document.querySelectorAll('#TabList li')[liveIdx];
        if (targetLi && state.sessionState.current_workspace === currentWS) {
            const customTitle = getCustomTabTitle(currentWS, liveIdx);
            const hasRenameInput = Boolean(targetLi.querySelector('.tab-rename-input'));
            const titleEl = targetLi.querySelector('.tab-title');
            if (titleEl && !hasRenameInput) {
                const displayTitle = customTitle || newTitle;
                titleEl.textContent = displayTitle.length > 24 ? displayTitle.slice(0, 24) + "..." : displayTitle;
            }
            const tabUrl = state.sessionState.workspaces[currentWS]?.[liveIdx] || '';
            targetLi.title = buildTabTooltip(customTitle, newTitle, tabUrl, isNewTabUrl(tabUrl));
        }
    };
    
    webview.addEventListener('page-title-updated', (e) => {
        syncTitle(e.title);
    }, listenerOptions);

    webview.addEventListener('page-favicon-updated', async (e) => {
        const part = webview.getAttribute('partition') || getWorkspacePartition(currentWS);
        if (part === 'MisePrivateProfile' || currentWS === 'Private' || state.globalPrivateModeActive) return;
        if (!e.favicons || e.favicons.length === 0) return;

        const reqId = (webview.__miseFaviconReqId || 0) + 1;
        webview.__miseFaviconReqId = reqId;

        const seen = new Set();
        const candidates = [];
        for (const raw of e.favicons) {
            if (typeof raw !== 'string' || !raw || seen.has(raw)) continue;
            seen.add(raw);
            if (/\.svg(?:$|[?#])/i.test(raw)) continue;
            candidates.push(raw);
            if (candidates.length >= 6) break;
        }

        try {
            const pageUrl = typeof webview.getURL === 'function' ? (webview.getURL() || '') : '';
            if (pageUrl.startsWith('http://') || pageUrl.startsWith('https://')) {
                const originFavicon = new URL('/favicon.ico', pageUrl).toString();
                if (!seen.has(originFavicon)) {
                    candidates.push(originFavicon);
                }
            }
        } catch (_) {}

        let resolvedIcon = null;
        for (const candidate of candidates) {
            if (webview.__miseDestroyed || webview.__miseFaviconReqId !== reqId) return;
            if (isSafeRasterFaviconDataUri(candidate)) {
                resolvedIcon = candidate;
                break;
            }
            if ((candidate.startsWith('http://') || candidate.startsWith('https://')) && candidate.length <= 2048) {
                if (window.miseAPI && typeof window.miseAPI.fetchPartitionFavicon === 'function') {
                    try {
                        const dataUri = await window.miseAPI.fetchPartitionFavicon(candidate, part);
                        if (isSafeRasterFaviconDataUri(dataUri)) {
                            resolvedIcon = dataUri;
                            break;
                        }
                    } catch (_) {}
                }
            }
        }
        if (!resolvedIcon || webview.__miseDestroyed || webview.__miseFaviconReqId !== reqId) return;

        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx < 0) return;

        if (!state.tabFavicons) state.tabFavicons = {};
        if (!state.tabFavicons[currentWS]) state.tabFavicons[currentWS] = [];
        state.tabFavicons[currentWS][liveIdx] = resolvedIcon;
        if (!state.sessionState.tab_favicons) state.sessionState.tab_favicons = {};
        if (!state.sessionState.tab_favicons[currentWS]) state.sessionState.tab_favicons[currentWS] = [];
        state.sessionState.tab_favicons[currentWS][liveIdx] = resolvedIcon;
        scheduleSessionSave();

        const targetLi = document.querySelectorAll('#TabList li')[liveIdx];
        if (targetLi && state.sessionState.current_workspace === currentWS) {
            const favImg = targetLi.querySelector('.tab-favicon');
            const favFallback = targetLi.querySelector('.tab-fallback-icon');
            if (favImg) {
                favImg.onerror = () => {
                    favImg.style.display = 'none';
                    if (favFallback) favFallback.style.display = 'inline-block';
                };
                favImg.src = resolvedIcon;
                favImg.style.display = 'block';
                if (favFallback) favFallback.style.display = 'none';
            }
        }
    }, listenerOptions);

    webview.addEventListener('did-navigate', (e) => {
        if (webview.__miseHibernating || webview.__miseDestroyed) return;
        try {
            if (typeof webview.getWebContentsId === 'function') {
                clearSubresourceThreatBlocks(webview.getWebContentsId());
            }
        } catch (_) {}
        webview.__miseNavigationEpoch = (webview.__miseNavigationEpoch || 0) + 1;
        webview.__miseMenuCommands = [];
        if (webview.__miseInjectedScriptIds) webview.__miseInjectedScriptIds.clear();
        webview.__miseDarkKey = null;
        webview.__miseReaderTranslationCache = null;
        webview.__miseReaderTranslating = false;
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx < 0) return;

        const cleanUrl = extractOriginalUrl(e.url);
        if (cleanUrl && cleanUrl.includes('error.html')) {
            return;
        }
        if (state.sessionState.workspaces[currentWS] && state.sessionState.workspaces[currentWS][liveIdx] !== undefined) {
            if (isPersistableTabUrl(cleanUrl)) {
                state.sessionState.workspaces[currentWS][liveIdx] = cleanUrl;
                scheduleSessionSave();
            }
        }
        try {
            const nextHost = new URL(e.url).hostname;
            if (nextHost && webview.__miseLastFaviconHost && nextHost !== webview.__miseLastFaviconHost) {
                webview.__miseFaviconReqId = (webview.__miseFaviconReqId || 0) + 1;
            }
            if (nextHost) webview.__miseLastFaviconHost = nextHost;
        } catch (_) {}
        if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
        state.tabActivityTimestamps[currentWS][liveIdx] = Date.now();
        const targetLi = document.querySelectorAll('#TabList li')[liveIdx];
        if (targetLi) {
            updateTabShieldStatus(targetLi, cleanUrl, state.trustedDomains || []);
        }
        if (state.sessionState.current_workspace === currentWS) {
            const activeListItem = document.querySelector('#TabList li.selected');
            const currentSelectedIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : -1;
            if (liveIdx === currentSelectedIdx) {
                updateSecurityStatus(cleanUrl);
                updateQrStatus(cleanUrl);
                updateMediaOffloadStatus(cleanUrl);
                const isPrivate = currentWS === 'Private' || getWorkspacePartition(currentWS) === 'MisePrivateProfile' || !!state.globalPrivateModeActive;
                updatePermissionsStatus(cleanUrl, isPrivate);
            }
        }
    }, listenerOptions);

    webview.addEventListener('did-navigate-in-page', (e) => {
        if (webview.__miseHibernating || webview.__miseDestroyed) return;
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx < 0) return;

        const cleanUrl = extractOriginalUrl(e.url);
        if (cleanUrl && cleanUrl.includes('error.html')) {
            return;
        }
        if (state.sessionState.workspaces[currentWS] && state.sessionState.workspaces[currentWS][liveIdx] !== undefined) {
            if (isPersistableTabUrl(cleanUrl)) {
                state.sessionState.workspaces[currentWS][liveIdx] = cleanUrl;
                scheduleSessionSave();
            }
        }
        if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
        state.tabActivityTimestamps[currentWS][liveIdx] = Date.now();
        const targetLi = document.querySelectorAll('#TabList li')[liveIdx];
        if (targetLi) {
            updateTabShieldStatus(targetLi, cleanUrl, state.trustedDomains || []);
        }
        if (state.sessionState.current_workspace === currentWS) {
            const activeListItem = document.querySelector('#TabList li.selected');
            const currentSelectedIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : -1;
            if (liveIdx === currentSelectedIdx) {
                updateSecurityStatus(cleanUrl);
                updateQrStatus(cleanUrl);
                updateMediaOffloadStatus(cleanUrl);
                const isPrivate = currentWS === 'Private' || getWorkspacePartition(currentWS) === 'MisePrivateProfile' || !!state.globalPrivateModeActive;
                updatePermissionsStatus(cleanUrl, isPrivate);
            }
        }
        if (webview.__miseDarkReaderEnabled && !webview.__miseDarkKey) {
            reapplyWebviewDarkReader(webview).catch(() => {});
        }
        if (webview.__miseTuiModeEnabled && (!webview.__miseTuiCssKeys || webview.__miseTuiCssKeys.length === 0)) {
            reapplyWebviewTuiMode(webview).catch(() => {});
        }

        applyWebviewZoom(webview, currentWS, liveIdx);
    }, listenerOptions);

    webview.addEventListener('new-window', (e) => {
        e.preventDefault();
        const targetUrl = e.url;
        if (!isSafeTabUrl(targetUrl)) {
            return;
        }
        const currentUrl = typeof webview.getURL === 'function' ? webview.getURL() : '';
        if (currentUrl && targetUrl) {
            try {
                const cur = new URL(currentUrl);
                const tgt = new URL(targetUrl);
                if (cur.origin === tgt.origin && cur.pathname === tgt.pathname && cur.search === tgt.search) {
                    return;
                }
            } catch (_) {}
        }
        const inheritsDarkReader = !!webview.__miseDarkReaderEnabled;
        const inheritsTuiMode = !!webview.__miseTuiModeEnabled;
        
        if (!state.sessionState.workspaces[currentWS]) {
            state.sessionState.workspaces[currentWS] = [];
        }
        
        state.sessionState.workspaces[currentWS].push(targetUrl);
        scheduleSessionSave();
        
        const newTargetIdx = state.sessionState.workspaces[currentWS].length - 1;
        if (!state.tabSleepStates[currentWS]) state.tabSleepStates[currentWS] = [];
        state.tabSleepStates[currentWS][newTargetIdx] = null;
        if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
        state.tabActivityTimestamps[currentWS][newTargetIdx] = Date.now();
        if (!state.tabPinned[currentWS]) state.tabPinned[currentWS] = [];
        state.tabPinned[currentWS][newTargetIdx] = false;
        if (inheritsDarkReader) {
            if (!state.tabDarkReaderStates) state.tabDarkReaderStates = {};
            if (!state.tabDarkReaderStates[currentWS]) state.tabDarkReaderStates[currentWS] = [];
            state.tabDarkReaderStates[currentWS][newTargetIdx] = true;
        }
        if (inheritsTuiMode) {
            if (!state.tabTuiStates) state.tabTuiStates = {};
            if (!state.tabTuiStates[currentWS]) state.tabTuiStates[currentWS] = [];
            state.tabTuiStates[currentWS][newTargetIdx] = true;
        }
        if (state.switchToLinkTab === false) {
            const tabItems = Array.from(document.querySelectorAll('#TabList li'));
            const activeItem = document.querySelector('#TabList li.selected');
            let currentActiveIdx = activeItem ? tabItems.indexOf(activeItem) : -1;
            if (currentActiveIdx < 0) {
                const savedActive = state.sessionState.active_tabs?.[currentWS];
                currentActiveIdx = typeof savedActive === 'number' ? savedActive : 0;
            }
            renderWorkspaceUI(Math.max(0, currentActiveIdx));
            setTargetUrl('Opened in background tab', 2000);
        } else {
            renderWorkspaceUI(newTargetIdx);
        }
    }, listenerOptions);

    webview.addEventListener('render-process-gone', (e) => {
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        setTabLoadingUI(currentWS, liveIdx, false);
        handleWebviewCrash(webview, e);
    }, listenerOptions);

    webview.addEventListener('found-in-page', (e) => {
        if (e.result) {
            if (webview !== getActiveWebview()) return;
            if (typeof window.updateFindMatchCount === 'function') {
                window.updateFindMatchCount(e.result.activeMatchOrdinal || 0, e.result.matches || 0);
            } else {
                const countEl = document.getElementById('FindMatchCount');
                if (countEl) {
                    const activeMatch = e.result.activeMatchOrdinal || 0;
                    const totalMatches = e.result.matches || 0;
                    countEl.textContent = totalMatches > 0 ? `${activeMatch} of ${totalMatches} matches` : '0 matches';
                }
            }
        }
    }, listenerOptions);

    webview.addEventListener('media-started-playing', () => {
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx < 0) return;
        if (!state.tabMediaAudible[currentWS]) state.tabMediaAudible[currentWS] = [];
        state.tabMediaAudible[currentWS][liveIdx] = true;
        const isMuted = typeof webview.isAudioMuted === 'function' ? webview.isAudioMuted() : !!state.tabAudioMuted[currentWS]?.[liveIdx];
        updateTabMediaIndicator(currentWS, liveIdx, true, isMuted);
    }, listenerOptions);
    
    webview.addEventListener('media-paused', () => {
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx < 0) return;
        if (!state.tabMediaAudible[currentWS]) state.tabMediaAudible[currentWS] = [];
        state.tabMediaAudible[currentWS][liveIdx] = false;
        const isMuted = typeof webview.isAudioMuted === 'function' ? webview.isAudioMuted() : !!state.tabAudioMuted[currentWS]?.[liveIdx];
        updateTabMediaIndicator(currentWS, liveIdx, false, isMuted);
    }, listenerOptions);

    webview.addEventListener('did-start-loading', () => {
        cancelSentinelPreclickPreview();
        webview.style.opacity = '1';
        webview.__miseNavigationEpoch = (webview.__miseNavigationEpoch || 0) + 1;
        webview.__miseMenuCommands = [];
        if (webview.__miseInjectedScriptIds) webview.__miseInjectedScriptIds.clear();
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx >= 0) {
            if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
            state.tabActivityTimestamps[currentWS][liveIdx] = Date.now();
            updateTabMediaIndicator(currentWS, liveIdx, false, false);
            setTabLoadingUI(currentWS, liveIdx, true);
        }
    }, listenerOptions);

    webview.addEventListener('did-navigate', () => {
        webview.__miseMenuCommands = [];
        injectMatchingUserContent(webview, { phase: 'document-start' }).catch(() => {});
    }, listenerOptions);

    webview.addEventListener('dom-ready', async () => {
        webview.style.opacity = '1';

        try {
            if (!cachedHinterCode) {
                cachedHinterCode = await window.miseAPI.readHinterCode();
            }
            const hinterCode = cachedHinterCode;
            if (hinterCode && typeof webview.executeJavaScript === 'function') {
                const safeExecutionWrapper = `try { ${hinterCode} } catch(e) {}`;
                webview.executeJavaScript(safeExecutionWrapper, false).catch(() => {});
            }
        } catch (err) {}

        injectMatchingUserContent(webview, { phase: 'dom-ready' }).catch(() => {});

        if (webview.__miseDarkReaderEnabled) {
            reapplyWebviewDarkReader(webview).catch(() => {});
        }
        if (webview.__miseTuiModeEnabled) {
            reapplyWebviewTuiMode(webview).catch(() => {});
        }

        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx < 0) return;

        applyWebviewZoom(webview, currentWS, liveIdx);

        const targetLi = document.querySelectorAll('#TabList li')[liveIdx];
        if (targetLi) {
            updateTabShieldStatus(targetLi, webview.getURL(), state.trustedDomains || []);
        }

        try {
            const liveTitle = webview.getTitle();
            if (liveTitle && liveTitle !== 'about:blank') {
                syncTitle(liveTitle);
            }
        } catch (err) {}

        if (state.sessionState.current_workspace === currentWS) {
            const activeListItem = document.querySelector('#TabList li.selected');
            const currentSelectedIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : -1;
            if (liveIdx === currentSelectedIdx) {
                updateSecurityStatus(webview.getURL());
                updateStatusBarFromActiveView();
            }
        }
        syncNewTabTelemetry(webview, currentWS);
    }, listenerOptions);

    webview.addEventListener('did-finish-load', () => {
        if (webview.__miseHibernating || webview.__miseDestroyed) return;
        if (webview.__miseDarkReaderEnabled && !webview.__miseDarkKey) {
            reapplyWebviewDarkReader(webview).catch(() => {});
        }
        if (webview.__miseTuiModeEnabled && (!webview.__miseTuiCssKeys || webview.__miseTuiCssKeys.length === 0)) {
            reapplyWebviewTuiMode(webview).catch(() => {});
        }
        try {
            const liveTitle = webview.getTitle();
            if (liveTitle && liveTitle !== 'about:blank') {
                syncTitle(liveTitle);
            }
        } catch (err) {}
        syncNewTabTelemetry(webview, currentWS);
    }, listenerOptions);

    webview.addEventListener('did-fail-load', () => {
        if (webview.__miseHibernating || webview.__miseDestroyed) return;
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        setTabLoadingUI(currentWS, liveIdx, false);
    }, listenerOptions);

    webview.addEventListener('did-stop-loading', () => {
        if (webview.__miseHibernating || webview.__miseDestroyed) return;
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        setTabLoadingUI(currentWS, liveIdx, false);
        try {
            const liveTitle = webview.getTitle();
            if (liveTitle && liveTitle !== 'about:blank') {
                syncTitle(liveTitle);
                return;
            }
        } catch (err) {}

        webview.executeJavaScript('document.title', false).then(docTitle => {
            if (webview.__miseHibernating || webview.__miseDestroyed) return;
            if (docTitle && docTitle.trim() && docTitle !== 'about:blank') {
                syncTitle(docTitle.trim());
            } else {
                const liveIdx = getLiveTabIndex(webview, currentWS, idx);
                if (liveIdx >= 0 && (!state.activeTitlesCache[currentWS]?.[liveIdx] || state.activeTitlesCache[currentWS][liveIdx] === 'Loading...')) {
                    try {
                        const parsed = new URL(webview.getURL() || url);
                        if (parsed.hostname) {
                            syncTitle(parsed.hostname);
                        }
                    } catch (e) {}
                }
            }
        }).catch(() => {});
    }, listenerOptions);

    webview.addEventListener('update-target-url', (e) => {
        const activeListItem = document.querySelector('#TabList li.selected');
        const currentSelectedIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : -1;
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (state.sessionState.current_workspace === currentWS && (liveIdx === currentSelectedIdx || isSplitActive(currentWS))) {
            const targetUrl = e.url || '';
            setTargetUrl(targetUrl);
            const part = webview.getAttribute('partition') || getWorkspacePartition(currentWS);
            const isPrivate = part === 'MisePrivateProfile' || currentWS === 'Private' || !!state.globalPrivateModeActive;
            handleTargetUrlHover(targetUrl, { isPrivate, partition: part });
        }
    }, listenerOptions);

    webview.addEventListener('ipc-message', async (e) => {
        const liveIdx = getLiveTabIndex(webview, currentWS, idx);
        if (liveIdx < 0) return;

        if (e.channel === 'guest-input-focus') {
            handleGuestInputFocus(!!e.args[0], currentWS, liveIdx);
        } else if (e.channel === 'guest-hints-state') {
            handleGuestHintsState(!!e.args[0], currentWS, liveIdx);
        } else if (e.channel === 'guest-passthrough-state') {
            handleGuestPassthroughState(!!e.args[0], currentWS, liveIdx);
        } else if (e.channel === 'gm-menu-command-register') {
            const data = e.args[0] || {};
            const scriptId = typeof data.scriptId === 'string' ? data.scriptId.slice(0, 120) : '';
            const commandId = Number(data.commandId) || 0;
            const caption = typeof data.caption === 'string' ? data.caption.slice(0, 120) : '';
            if (scriptId && commandId && caption) {
                if (!Array.isArray(webview.__miseMenuCommands)) webview.__miseMenuCommands = [];
                const key = `${scriptId}:${commandId}`;
                const existingIdx = webview.__miseMenuCommands.findIndex(c => c.key === key);
                const entry = {
                    key,
                    scriptId,
                    commandId,
                    caption,
                    accessKey: typeof data.accessKey === 'string' ? data.accessKey.slice(0, 16) : ''
                };
                if (existingIdx >= 0) {
                    webview.__miseMenuCommands[existingIdx] = entry;
                } else if (webview.__miseMenuCommands.length < 50) {
                    webview.__miseMenuCommands.push(entry);
                }
            }
        } else if (e.channel === 'gm-menu-command-unregister') {
            const data = e.args[0] || {};
            const key = `${String(data.scriptId || '')}:${Number(data.commandId) || 0}`;
            if (Array.isArray(webview.__miseMenuCommands)) {
                webview.__miseMenuCommands = webview.__miseMenuCommands.filter(c => c.key !== key);
            }
        } else if (e.channel === 'reader-view-toggled') {
            const data = e.args[0] || {};
            webview.__miseReaderActive = !!data.active;
            if (!data.active) {
                webview.__miseReaderTranslationCache = null;
                webview.__miseReaderTranslating = false;
            }
            updateReaderViewButtonUI(!!data.active);
            if (data.error) {
                setTargetUrl(`Reader View: ${data.error}`, 3000);
            } else if (data.active) {
                const titleStr = data.title ? `: ${data.title.slice(0, 45)}...` : '';
                setTargetUrl(`Reader View Active (F9 to exit)${titleStr}`, 3000);
            } else {
                setTargetUrl('Reader View Closed', 2000);
            }
        } else if (e.channel === 'reader-export-request') {
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            handleReaderExportRequest(webview, e.args[0]);
        } else if (e.channel === 'reader-translate-request') {
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            handleReaderTranslateRequest(webview);
        } else if (e.channel === 'open-peek-preview') {
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            const previewUrl = e.args[0];
            if (previewUrl && isSafeTabUrl(previewUrl)) {
                openPeekModal(previewUrl);
            }
        } else if (e.channel === 'guest-zoom-action') {
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            const zoomAction = e.args[0];
            if (zoomAction === 'zoom-in') zoomInActiveTab();
            else if (zoomAction === 'zoom-out') zoomOutActiveTab();
            else if (zoomAction === 'zoom-reset') zoomResetActiveTab();
        } else if (e.channel === 'open-preview-url') {
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            const previewUrl = e.args[0];
            if (previewUrl && isSafeTabUrl(previewUrl)) {
                if (state.switchToLinkTab === false) {
                    spawnBackgroundTabWithUrl(previewUrl);
                } else {
                    spawnTabWithUrl(previewUrl);
                }
            }
        } else if (e.channel === 'sentinel-clipboard-write') {
            if (!state.sentinelEnabled || !state.sentinelSocialGuard) return;
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            if (window.miseAPI && typeof window.miseAPI.sentinelInspectClipboard === 'function') {
                try {
                    const result = await window.miseAPI.sentinelInspectClipboard(e.args[0] || {});
                    if (result && (result.action === 'cleared' || result.action === 'warn')) {
                        showSocialGuardCard(result, {
                            onLeave: () => {
                                try {
                                    if (webview.canGoBack()) {
                                        webview.goBack();
                                    } else {
                                        webview.loadURL('about:blank').catch(() => {});
                                    }
                                } catch (_) {}
                            }
                        });
                    }
                } catch (_) {}
            }
        } else if (e.channel === 'sentinel-credential-context') {
            if (!state.sentinelEnabled || !state.sentinelSocialGuard) return;
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            if (window.miseAPI && typeof window.miseAPI.sentinelInspectCredentialContext === 'function') {
                try {
                    const isPrivate = Boolean(currentWS && currentWS.isPrivate === true);
                    const result = await window.miseAPI.sentinelInspectCredentialContext({
                        ...(e.args[0] || {}),
                        isPrivate
                    });
                    if (result && (result.action === 'warn' || result.action === 'notice')) {
                        showSocialGuardCard(result, {
                            onLeave: () => {
                                try {
                                    if (webview.canGoBack()) {
                                        webview.goBack();
                                    } else {
                                        webview.loadURL('about:blank').catch(() => {});
                                    }
                                } catch (_) {}
                            }
                        });
                    }
                } catch (_) {}
            }
        } else if (e.channel === 'sentinel-page-trap') {
            if (!state.sentinelEnabled || !state.sentinelSocialGuard) return;
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            if (window.miseAPI && typeof window.miseAPI.sentinelInspectPageTrap === 'function') {
                try {
                    const result = await window.miseAPI.sentinelInspectPageTrap(e.args[0] || {});
                    if (result && result.action === 'escape') {
                        showSocialGuardCard(result, {
                            onEscape: () => {
                                try {
                                    webview.executeJavaScript('if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});').catch(() => {});
                                    if (document.fullscreenElement && document.exitFullscreen) {
                                        document.exitFullscreen().catch(() => {});
                                    }
                                } catch (_) {}
                                handleTabRemoval(liveIdx);
                            }
                        });
                    }
                } catch (_) {}
            }
        } else if (e.channel === 'normal-mode-action') {
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            const action = e.args[0];
            const extra = e.args[1];
            handleNormalModeAction(action, extra, webview, currentWS, liveIdx);
        } else if (e.channel === 'trust-certificate-and-reload') {
            const currentUrl = webview.getURL() || '';
            if (!isCanonicalInternalPageUrl(currentUrl, 'error')) {
                return;
            }
            const targetUrl = e.args[0];
            if (targetUrl && isSafeTabUrl(targetUrl)) {
                try {
                    const host = new URL(targetUrl).host;
                    if (window.miseAPI && typeof window.miseAPI.trustCertificateHost === 'function') {
                        await window.miseAPI.trustCertificateHost(host);
                    }
                    webview.loadURL(targetUrl).catch(() => {});
                } catch (_) {}
            }
        } else if (e.channel === 'bypass-threat-and-reload') {
            const currentUrl = webview.getURL() || '';
            if (!isCanonicalInternalPageUrl(currentUrl, 'error')) {
                return;
            }
            const targetUrl = e.args[0];
            if (targetUrl && isSafeTabUrl(targetUrl)) {
                try {
                    const host = new URL(targetUrl).hostname;
                    if (window.miseAPI && typeof window.miseAPI.bypassThreatHost === 'function') {
                        await window.miseAPI.bypassThreatHost(host);
                    }
                    webview.loadURL(targetUrl).catch(() => {});
                } catch (_) {}
            }
        } else if (e.channel === 'reload-failed-page') {
            const currentUrl = webview.getURL() || '';
            if (!isCanonicalInternalPageUrl(currentUrl, 'error')) {
                return;
            }
            const targetUrl = e.args[0];
            if (targetUrl && isSafeTabUrl(targetUrl)) {
                webview.loadURL(targetUrl).catch(() => {});
            }
        } else if (e.channel === 'newtab-action') {
            if (!isActiveWebviewContext(webview, currentWS, liveIdx)) return;
            const currentUrl = typeof webview.getURL === 'function' ? (webview.getURL() || '') : '';
            if (!isCanonicalInternalPageUrl(currentUrl, 'newtab')) {
                return;
            }
            const action = typeof e.args[0] === 'string' ? e.args[0] : '';
            const value = typeof e.args[1] === 'string' ? e.args[1] : '';
            if (action === 'navigate' && value.trim()) {
                handleNavigation(value.trim());
            } else if (action === 'focus-address') {
                displayAddressOverlay();
                const addressBar = document.getElementById('WideAddressBar');
                if (addressBar && value) {
                    addressBar.value = value;
                    addressBar.dispatchEvent(new Event('input', { bubbles: true }));
                }
            } else if (action === 'quick-action') {
                if (value === 'toggle-notes') window.toggleNotesOverlay?.();
                else if (value === 'toggle-split') window.toggleSplitView?.();
                else if (value === 'toggle-bookmarks') window.toggleBookmarksOverlay?.();
                else if (value === 'toggle-dashboard') window.toggleDashboardView?.();
                else if (value === 'toggle-palette') window.toggleCommandPaletteView?.();
            }
        } else if (e.channel === 'web-notification') {
            if (state.globalNotificationsEnabled === false) return;
            const isPrivate = webview.getAttribute('partition') === 'MisePrivateProfile' ||
                currentWS === 'Private' ||
                getWorkspacePartition(currentWS) === 'MisePrivateProfile' ||
                !!state.globalPrivateModeActive;
            if (isPrivate) return;

            const now = Date.now();
            if (!Array.isArray(webview.__miseWebNotiTimestamps)) {
                webview.__miseWebNotiTimestamps = [];
            }
            while (webview.__miseWebNotiTimestamps.length > 0 && (now - webview.__miseWebNotiTimestamps[0]) > 10000) {
                webview.__miseWebNotiTimestamps.shift();
            }
            if (webview.__miseWebNotiTimestamps.length >= 5) return;
            webview.__miseWebNotiTimestamps.push(now);

            const payload = e.args[0];
            if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;

            const webviewUrl = typeof webview.getURL === 'function' ? (webview.getURL() || '') : '';
            let targetUrl = '';
            if (webviewUrl && isSafeTabUrl(webviewUrl)) {
                targetUrl = webviewUrl;
            } else if (typeof payload.url === 'string' && isSafeTabUrl(payload.url)) {
                targetUrl = payload.url;
            }
            if (!targetUrl) return;

            const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 160) : '';
            const body = typeof payload.body === 'string' ? payload.body.trim().slice(0, 400) : '';
            if (!title && !body) return;

            if (typeof window.recordWebNotification === 'function') {
                window.recordWebNotification({
                    title: title || 'Web Notification',
                    body,
                    url: targetUrl
                });
            }
        }
    }, listenerOptions);

    webview.addEventListener('did-fail-load', (e) => {
        if (e.errorCode === -3) return;
        if (e.isMainFrame === false) return;

        const failedUrl = e.validatedURL;
        if (!failedUrl || failedUrl === 'about:blank' || (failedUrl.startsWith('file:') && failedUrl.includes('error.html'))) {
            return;
        }

        if (window.miseAPI && typeof window.miseAPI.getErrorPageUrl === 'function') {
            const errorPageUrl = window.miseAPI.getErrorPageUrl(failedUrl, e.errorCode, e.errorDescription);
            if (errorPageUrl) {
                webview.__failedTargetUrl = failedUrl;
                webview.loadURL(errorPageUrl).catch(() => {});
            }
        }
    }, listenerOptions);

    webview.addEventListener('pointerdown', () => {
        window.miseAllowWebviewFocus = true;
        if (isSplitActive(currentWS)) {
            const split = getSplitState(currentWS);
            const liveIdx = getLiveTabIndex(webview, currentWS, idx);
            if (liveIdx === split.primaryIdx && split.activePane !== 'primary') {
                split.activePane = 'primary';
                applySplitLayout({ skipFocus: true });
            } else if (liveIdx === split.secondaryIdx && split.activePane !== 'secondary') {
                split.activePane = 'secondary';
                applySplitLayout({ skipFocus: true });
            }
        }
    }, listenerOptions);

    webview.addEventListener('focus', () => {
        if (isSplitActive(currentWS)) {
            const split = getSplitState(currentWS);
            const liveIdx = getLiveTabIndex(webview, currentWS, idx);
            if (liveIdx === split.primaryIdx && split.activePane !== 'primary') {
                split.activePane = 'primary';
                applySplitLayout({ skipFocus: true });
            } else if (liveIdx === split.secondaryIdx && split.activePane !== 'secondary') {
                split.activePane = 'secondary';
                applySplitLayout({ skipFocus: true });
            }
        }
    }, listenerOptions);
    
    return webview;
}

export function syncNewTabTelemetry(webview, wsName) {
    if (!webview || typeof webview.getURL !== 'function' || typeof webview.executeJavaScript !== 'function') return;
    let currentUrl = '';
    try {
        currentUrl = webview.getURL() || '';
    } catch (_) {
        return;
    }
    if (!isCanonicalInternalPageUrl(currentUrl, 'newtab')) return;

    const workspaceName = wsName || state.sessionState.current_workspace || 'Workspace 1';
    const partition = getWorkspacePartition(workspaceName);
    const isPrivate = workspaceName === 'Private' || partition === 'MisePrivateProfile' || !!state.globalPrivateModeActive;
    const visual = resolveWorkspaceVisual(workspaceName, state.sessionState);
    const sleepingCount = (state.tabSleepStates?.[workspaceName] || []).filter(Boolean).length;
    const memorySavedMB = sleepingCount * 90;
    const cookieIsolation = isPrivate ? 'Volatile (Private)' : 'Active';
    const theme = (typeof document !== 'undefined' && document.body?.classList.contains('light-mode')) ? 'light' : 'dark';

    const payload = {
        workspaceName,
        glyph: visual.glyph,
        color: visual.color,
        partition,
        isPrivate,
        sleepingCount,
        memorySavedMB,
        cookieIsolation,
        theme
    };

    webview.executeJavaScript(
        `if (typeof window.__miseUpdateNewTabContext === 'function') { window.__miseUpdateNewTabContext(${JSON.stringify(payload)}); }`,
        false
    ).catch(() => {});
}
