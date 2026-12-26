// modules/webview/tabStrip.js
// Tab strip rendering, workspace header, badges, and favicons

import { state, scheduleSessionSave } from '../state.js';
import { getWorkspacePartition, isNewTabUrl, isSafeRasterFaviconDataUri, getCustomTabTitle, buildTabTooltip } from '../utils.js';
import { isSplitActive, applySplitLayout } from './splitView.js';
import { updateStatusBarFromActiveView } from '../statusBar.js';
import { applyWorkspaceVisuals } from '../workspaceVisuals.js';
import { toggleTabAudioMute } from './audioManager.js';
import { updateTabShieldStatus, attachShieldToggleListener } from './tabLifecycle.js';
import { switchTabFocus, togglePinTab } from './tabOperations.js';
import { createWebView } from './factory.js';
import { isPeekModalActive, closePeekModal, isPeekPrivatePartition } from '../overlays/peekModal.js';

export function getWorkspaceBadgeText(wsName) {
    if (!wsName) return '1';
    const match = wsName.match(/(\d+)$/);
    if (match) {
        const num = match[1];
        const prefix = wsName.trim()[0].toUpperCase();
        return num.length <= 2 ? (wsName.length <= 3 ? wsName : `${prefix}${num}`) : num.slice(0, 2);
    }
    return wsName.slice(0, 2).toUpperCase();
}

export function getFaviconUrl(_urlStr) {
    // Return null to avoid leaking domains to external favicon services
    return null;
}

export function renderWorkspaceUI(targetTabToFocus = null) {
    const currentWS = state.sessionState.current_workspace;
    const isPrivateWS = getWorkspacePartition(currentWS) === 'MisePrivateProfile';
    const isPrivateContext = isPrivateWS || Boolean(state.globalPrivateModeActive);
    if (isPeekModalActive() && isPeekPrivatePartition() !== isPrivateContext) {
        closePeekModal();
    }
    if (typeof document !== 'undefined' && document.body) {
        document.body.classList.toggle('workspace-private', isPrivateWS);
    }
    const wsLabel = document.getElementById('WorkspaceLabel');
    if (wsLabel) {
        wsLabel.textContent = currentWS;
        wsLabel.title = `Workspace: ${currentWS} (Container: ${getWorkspacePartition(currentWS)})`;
    }
    const wsBadge = document.getElementById('WorkspaceBadge');
    if (wsBadge) {
        applyWorkspaceVisuals(currentWS, wsBadge, isPrivateWS, state.sessionState);
        wsBadge.title = `Workspace: ${currentWS} (Container: ${getWorkspacePartition(currentWS)})`;
    }
    const wsHeader = document.getElementById('WorkspaceHeader');
    if (wsHeader && !wsHeader._hasClickListener) {
        wsHeader._hasClickListener = true;
        wsHeader.addEventListener('click', () => {
            if (typeof window.toggleDashboardView === 'function') {
                window.toggleDashboardView();
            }
        });
    }
    const tabList = document.getElementById('TabList');
    tabList.innerHTML = '';

    const urls = state.sessionState.workspaces[currentWS] || [];

    let effectiveTargetTab = targetTabToFocus;
    if (effectiveTargetTab === null && state.sessionState.active_tabs && typeof state.sessionState.active_tabs[currentWS] === 'number') {
        const saved = state.sessionState.active_tabs[currentWS];
        if (saved >= 0 && saved < urls.length) {
            effectiveTargetTab = saved;
        }
    }
    const resolvedFocusIdx = effectiveTargetTab !== null ? effectiveTargetTab : 0;

    const welcomeEl = document.getElementById('EmptyWorkspaceWelcome');
    const container = document.getElementById('webview-container');
    const allWebviews = container.querySelectorAll('webview');
    allWebviews.forEach((wv) => wv.style.display = 'none');

    if (urls.length === 0) {
        if (welcomeEl) {
            welcomeEl.style.display = 'flex';
            const nameEl = document.getElementById('WelcomeWorkspaceName');
            if (nameEl) nameEl.textContent = currentWS;
        }
        updateStatusBarFromActiveView();
        return;
    } else {
        if (welcomeEl) {
            welcomeEl.style.display = 'none';
        }
    }

    if (!state.activeViewsCache[currentWS]) state.activeViewsCache[currentWS] = [];
    if (!state.activeTitlesCache[currentWS]) state.activeTitlesCache[currentWS] = [];
    if (!state.tabSleepStates[currentWS]) state.tabSleepStates[currentWS] = [];
    if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
    if (!state.tabMediaAudible[currentWS]) state.tabMediaAudible[currentWS] = [];
    if (!state.tabFavicons) state.tabFavicons = {};
    if (!state.tabFavicons[currentWS]) state.tabFavicons[currentWS] = [];
    urls.forEach((url, idx) => {
        let cachedTitle = state.activeTitlesCache[currentWS]?.[idx];
        if (!cachedTitle || cachedTitle === 'Loading...') {
            if (state.tabSleepStates[currentWS]?.[idx]?.title) {
                cachedTitle = state.tabSleepStates[currentWS][idx].title;
                if (!state.activeTitlesCache[currentWS]) state.activeTitlesCache[currentWS] = [];
                state.activeTitlesCache[currentWS][idx] = cachedTitle;
            } else {
                const existingWv = state.activeViewsCache[currentWS]?.[idx];
                if (existingWv && typeof existingWv.getTitle === 'function') {
                    try {
                        const liveTitle = existingWv.getTitle();
                        if (liveTitle && liveTitle !== 'about:blank') {
                            cachedTitle = liveTitle;
                            if (!state.activeTitlesCache[currentWS]) state.activeTitlesCache[currentWS] = [];
                            state.activeTitlesCache[currentWS][idx] = cachedTitle;
                        }
                    } catch (e) {}
                }
            }
        }
        if (!cachedTitle) {
            cachedTitle = isNewTabUrl(url) ? "New Tab" : "Loading...";
        }
        const customTitle = getCustomTabTitle(currentWS, idx);
        const displayTitle = customTitle || cachedTitle;
        const isSleeping = !!state.tabSleepStates[currentWS][idx];
        const cachedFavicon = state.tabFavicons[currentWS]?.[idx] || null;

        const li = document.createElement('li');
        const isInitiallySelected = (idx === resolvedFocusIdx);
        li.setAttribute('tabindex', isInitiallySelected ? '0' : '-1');
        const isPinned = !!state.tabPinned?.[currentWS]?.[idx];
        li.className = 'tab-item' + (isInitiallySelected ? ' selected' : '');
        li.title = buildTabTooltip(customTitle, cachedTitle, url, isNewTabUrl(url));
        if (customTitle) li.classList.add('tab-renamed');
        if (isSleeping) li.classList.add('tab-sleeping');
        if (isPinned) li.classList.add('tab-pinned');

        // Favicon wrapper
        const favWrapper = document.createElement('div');
        favWrapper.className = 'tab-favicon-wrapper';

        const favImg = document.createElement('img');
        favImg.className = 'tab-favicon';
        favImg.alt = '';

        const favFallback = document.createElement('i');
        favFallback.className = 'fa-solid fa-globe tab-fallback-icon';

        const sleepDot = document.createElement('span');
        sleepDot.className = 'tab-sleep-dot';
        sleepDot.title = 'Sleeping tab';
        sleepDot.innerHTML = '<i class="fa-solid fa-moon"></i>';

        const audioDot = document.createElement('span');
        audioDot.className = 'tab-audio-dot';
        audioDot.title = 'Playing audio';
        audioDot.innerHTML = '<i class="fa-solid fa-volume-high"></i>';

        const pinDot = document.createElement('span');
        pinDot.className = 'tab-pin-dot';
        pinDot.title = 'Pinned tab';
        pinDot.innerHTML = '<i class="fa-solid fa-thumbtack"></i>';

        favWrapper.appendChild(favImg);
        favWrapper.appendChild(favFallback);
        if (isSleeping) favWrapper.appendChild(sleepDot);
        if (state.tabMediaAudible[currentWS]?.[idx]) favWrapper.appendChild(audioDot);
        if (isPinned) favWrapper.appendChild(pinDot);
        if (idx < 9) {
            const indexBadge = document.createElement('span');
            indexBadge.className = 'tab-index-badge';
            indexBadge.textContent = String(idx + 1);
            favWrapper.appendChild(indexBadge);
        }

        const isPrivateProfile = getWorkspacePartition(currentWS) === 'MisePrivateProfile';
        const initialFav = isPrivateProfile ? null : (cachedFavicon || getFaviconUrl(url));
        if (isSafeRasterFaviconDataUri(initialFav)) {
            favImg.src = initialFav;
            favImg.onload = () => {
                favImg.style.display = 'block';
                favFallback.style.display = 'none';
            };
            favImg.onerror = () => {
                favImg.style.display = 'none';
                favFallback.style.display = 'inline-block';
            };
        } else {
            favImg.style.display = 'none';
            favFallback.style.display = 'inline-block';
            if (
                !isPrivateProfile &&
                typeof initialFav === 'string' &&
                /^https?:\/\//i.test(initialFav) &&
                initialFav.length <= 2048 &&
                typeof window !== 'undefined' &&
                window.miseAPI &&
                typeof window.miseAPI.fetchPartitionFavicon === 'function'
            ) {
                const targetPartition = getWorkspacePartition(currentWS);
                window.miseAPI.fetchPartitionFavicon(initialFav, targetPartition).then((dataUri) => {
                    if (!isSafeRasterFaviconDataUri(dataUri)) return;
                    if (state.sessionState.workspaces?.[currentWS]?.[idx] !== url) return;
                    if (!state.tabFavicons) state.tabFavicons = {};
                    if (!state.tabFavicons[currentWS]) state.tabFavicons[currentWS] = [];
                    state.tabFavicons[currentWS][idx] = dataUri;
                    if (!state.sessionState.tab_favicons) state.sessionState.tab_favicons = {};
                    if (!state.sessionState.tab_favicons[currentWS]) state.sessionState.tab_favicons[currentWS] = [];
                    state.sessionState.tab_favicons[currentWS][idx] = dataUri;
                    scheduleSessionSave();
                    if (state.sessionState.current_workspace === currentWS) {
                        favImg.src = dataUri;
                        favImg.style.display = 'block';
                        favFallback.style.display = 'none';
                    }
                }).catch(() => {});
            }
        }

        li.appendChild(favWrapper);

        const titleSpan = document.createElement('span');
        titleSpan.className = 'tab-title';
        titleSpan.textContent = displayTitle.length > 24 ? displayTitle.slice(0, 24) + "..." : displayTitle;
        li.appendChild(titleSpan);

        if (isSleeping) {
            const sleepBadge = document.createElement('span');
            sleepBadge.className = 'tab-sleep-badge';
            sleepBadge.title = 'Sleeping tab to save memory (click to wake)';
            sleepBadge.innerHTML = '<i class="fa-solid fa-moon"></i>';
            li.appendChild(sleepBadge);
        }

        if (isPinned) {
            const pinBadge = document.createElement('span');
            pinBadge.className = 'tab-pin-badge';
            pinBadge.title = 'Pinned tab (click to unpin)';
            pinBadge.innerHTML = '<i class="fa-solid fa-thumbtack"></i>';
            pinBadge.addEventListener('click', (e) => {
                e.stopPropagation();
                togglePinTab(currentWS, idx);
            });
            li.appendChild(pinBadge);
        }

        const isAudible = !!state.tabMediaAudible[currentWS]?.[idx];
        const isMuted = !!state.tabAudioMuted[currentWS]?.[idx];

        if (isAudible || isMuted) {
            const mediaBadge = document.createElement('span');
            mediaBadge.className = 'tab-media-badge' + (isMuted ? ' is-muted' : '');
            mediaBadge.title = isMuted ? 'Tab audio muted (click to unmute)' : 'Tab playing audio (click to mute)';
            mediaBadge.innerHTML = isMuted ? '<i class="fa-solid fa-volume-xmark"></i>' : '<i class="fa-solid fa-volume-high"></i>';
            mediaBadge.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleTabAudioMute(currentWS, idx);
            });
            li.appendChild(mediaBadge);
        }

        const shieldBtn = document.createElement('button');
        shieldBtn.className = 'tab-shield-btn';
        shieldBtn.innerHTML = '<i class="fa-solid fa-shield-halved shield-on"></i>';
        li.appendChild(shieldBtn);
        
        li.addEventListener('click', (e) => {
            if (e.target.closest('.tab-shield-btn') || e.target.closest('.tab-media-badge') || e.target.closest('.tab-pin-badge') || e.target.closest('.tab-rename-input')) return;
            if (state.dashboardActive && typeof window.toggleDashboardView === 'function') {
                window.toggleDashboardView();
            }
            switchTabFocus(idx);
        });

        li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                if (state.dashboardActive && typeof window.toggleDashboardView === 'function') {
                    window.toggleDashboardView();
                }
                switchTabFocus(idx);
            }
        });

        tabList.appendChild(li);

        if (isSleeping) {
            state.activeViewsCache[currentWS][idx] = null;
            updateTabShieldStatus(li, url, state.trustedDomains || []);
        } else if (!state.activeViewsCache[currentWS][idx]) {
            const webview = createWebView(url, currentWS, idx);
            if (state.tabDarkReaderStates?.[currentWS]?.[idx]) {
                webview.__miseDarkReaderEnabled = true;
            }
            if (state.tabTuiStates?.[currentWS]?.[idx]) {
                webview.__miseTuiModeEnabled = true;
            }
            attachShieldToggleListener(li, webview);
            container.appendChild(webview);
            state.activeViewsCache[currentWS][idx] = webview;
        } else {
            const existingWebview = state.activeViewsCache[currentWS][idx];
            attachShieldToggleListener(li, existingWebview);
            let liveUrl = url;
            try {
                if (typeof existingWebview.getURL === 'function') {
                    liveUrl = existingWebview.getURL() || url;
                }
            } catch (_) {}
            updateTabShieldStatus(li, liveUrl, state.trustedDomains || []);
        }
    });

    if (!state.dashboardActive) {
        if (isSplitActive(currentWS)) {
            applySplitLayout();
        } else {
            const focusIdx = resolvedFocusIdx;
            switchTabFocus(focusIdx);
        }
    }
}
