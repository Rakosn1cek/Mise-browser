// modules/webview/sleepManager.js
// Tab hibernation, dormant view unmounting, session snapshots, and state restoration

import { state, scheduleSessionSave } from '../state.js';
import { getWorkspacePartition, isBlankOrPlaceholderTitle } from '../utils.js';
import { originOf, sanitizeSnapshot, attachSnapshot, snapshotForRestore } from '../sleepSnapshot.js';
import { isSplitActive, getSplitState } from './splitView.js';
import { createWebView, destroyGuestWebview } from './factory.js';
import { attachShieldToggleListener } from './tabLifecycle.js';

export function updateTabSleepUI(tabIdx, isSleeping) {
    const tabList = document.querySelectorAll('#TabList li');
    const targetLi = tabList[tabIdx];
    if (!targetLi) return;

    if (isSleeping) {
        targetLi.classList.add('tab-sleeping');
        targetLi.classList.remove('tab-loading');
        let sleepBadge = targetLi.querySelector('.tab-sleep-badge');
        if (!sleepBadge) {
            sleepBadge = document.createElement('span');
            sleepBadge.className = 'tab-sleep-badge';
            sleepBadge.title = 'Sleeping tab to save memory (click to wake)';
            sleepBadge.innerHTML = '<i class="fa-solid fa-moon"></i>';
            const shieldBtn = targetLi.querySelector('.tab-shield-btn');
            if (shieldBtn) {
                targetLi.insertBefore(sleepBadge, shieldBtn);
            } else {
                targetLi.appendChild(sleepBadge);
            }
        }
    } else {
        targetLi.classList.remove('tab-sleeping');
        const sleepBadge = targetLi.querySelector('.tab-sleep-badge');
        if (sleepBadge) {
            sleepBadge.remove();
        }
    }
}

export function wakeTab(currentWS, idx) {
    if (!currentWS) currentWS = state.sessionState.current_workspace;
    const urls = state.sessionState.workspaces[currentWS];
    if (!urls || idx < 0 || idx >= urls.length) return null;

    if (state.activeViewsCache[currentWS]?.[idx]) {
        if (state.tabSleepStates[currentWS]) {
            state.tabSleepStates[currentWS][idx] = null;
        }
        if (currentWS === state.sessionState.current_workspace) {
            updateTabSleepUI(idx, false);
        }
        return state.activeViewsCache[currentWS][idx];
    }

    const sleepRecord = state.tabSleepStates[currentWS]?.[idx];
    const targetUrl = sleepRecord?.url || urls[idx];
    const scrollX = Number(sleepRecord?.scrollX) || 0;
    const scrollY = Number(sleepRecord?.scrollY) || 0;

    const container = document.getElementById('webview-container');
    const webview = createWebView(targetUrl, currentWS, idx);
    if (sleepRecord?.darkReader || state.tabDarkReaderStates?.[currentWS]?.[idx]) {
        webview.__miseDarkReaderEnabled = true;
    }
    if (sleepRecord?.tuiMode || state.tabTuiStates?.[currentWS]?.[idx]) {
        webview.__miseTuiModeEnabled = true;
    }

    if (sleepRecord?.sessionSnapshot || scrollX > 0 || scrollY > 0) {
        const restoreState = () => {
            const restoredSession = snapshotForRestore(sleepRecord, webview.getURL());
            if (typeof restoredSession === 'string') {
                webview.executeJavaScript(`(function() {
                    try {
                        const data = JSON.parse(${JSON.stringify(restoredSession)});
                        for (const k in data) {
                            if (!window.sessionStorage.getItem(k)) {
                                window.sessionStorage.setItem(k, data[k]);
                            }
                        }
                    } catch (e) {}
                })()`, false).catch(() => {});
            }
            if (scrollX > 0 || scrollY > 0) {
                webview.executeJavaScript(`window.scrollTo(${scrollX}, ${scrollY});`, false).catch(() => {});
                setTimeout(() => {
                    webview.executeJavaScript(`window.scrollTo(${scrollX}, ${scrollY});`, false).catch(() => {});
                }, 300);
            }
        };
        const restoreSignal = webview.__miseAbortController?.signal;
        webview.addEventListener('dom-ready', restoreState, restoreSignal ? { once: true, signal: restoreSignal } : { once: true });
    }

    if (!state.activeViewsCache[currentWS]) state.activeViewsCache[currentWS] = [];
    state.activeViewsCache[currentWS][idx] = webview;
    container.appendChild(webview);

    if (state.tabSleepStates[currentWS]) {
        state.tabSleepStates[currentWS][idx] = null;
    }

    if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
    state.tabActivityTimestamps[currentWS][idx] = Date.now();

    if (currentWS === state.sessionState.current_workspace) {
        const tabList = document.querySelectorAll('#TabList li');
        const targetLi = tabList[idx];
        if (targetLi) {
            attachShieldToggleListener(targetLi, webview);
            updateTabSleepUI(idx, false);
            targetLi.classList.add('tab-loading');
        }
    }

    state.sessionState.tab_sleep_states = state.tabSleepStates;
    scheduleSessionSave();

    return webview;
}

export async function hibernateTab(currentWS, idx) {
    if (!currentWS) currentWS = state.sessionState.current_workspace;
    const urls = state.sessionState.workspaces[currentWS];
    if (!urls || idx < 0 || idx >= urls.length) return false;

    if (state.tabSleepStates[currentWS] && state.tabSleepStates[currentWS][idx]) {
        return false;
    }

    if (currentWS === state.sessionState.current_workspace) {
        const tabItems = document.querySelectorAll('#TabList li');
        const activeLi = document.querySelector('#TabList li.selected');
        const activeIdx = activeLi ? Array.from(tabItems).indexOf(activeLi) : -1;
        if (idx === activeIdx && !state.dashboardActive) {
            return false;
        }
    }

    if (state.tabMediaAudible[currentWS]?.[idx]) {
        return false;
    }

    const webview = state.activeViewsCache[currentWS]?.[idx];
    if (webview) {
        if (typeof webview.isCurrentlyAudible === 'function' && webview.isCurrentlyAudible()) {
            if (!state.tabMediaAudible[currentWS]) state.tabMediaAudible[currentWS] = [];
            state.tabMediaAudible[currentWS][idx] = true;
            return false;
        }
    }

    let scrollX = 0;
    let scrollY = 0;
    let finalUrl = urls[idx];
    const cachedTitle = state.activeTitlesCache[currentWS]?.[idx];
    let finalTitle = !isBlankOrPlaceholderTitle(cachedTitle) ? cachedTitle : 'Tab';
    let isDarkReader = false;
    let isTuiMode = false;
    let originBefore = null;
    let originAfter = null;
    let rawSession = null;
    const isPrivateWS = getWorkspacePartition(currentWS) === 'MisePrivateProfile' ||
        (webview && typeof webview.getAttribute === 'function' && webview.getAttribute('partition') === 'MisePrivateProfile');

    if (webview) {
        isDarkReader = !!webview.__miseDarkReaderEnabled;
        if (!state.tabDarkReaderStates) state.tabDarkReaderStates = {};
        if (!state.tabDarkReaderStates[currentWS]) state.tabDarkReaderStates[currentWS] = [];
        state.tabDarkReaderStates[currentWS][idx] = isDarkReader;
        isTuiMode = !!webview.__miseTuiModeEnabled;
        if (!state.tabTuiStates) state.tabTuiStates = {};
        if (!state.tabTuiStates[currentWS]) state.tabTuiStates[currentWS] = [];
        state.tabTuiStates[currentWS][idx] = isTuiMode;
        try {
            const scrollPos = await webview.executeJavaScript(`[window.scrollX || window.pageXOffset || 0, window.scrollY || window.pageYOffset || 0]`);
            if (Array.isArray(scrollPos)) {
                scrollX = scrollPos[0] || 0;
                scrollY = scrollPos[1] || 0;
            }
        } catch (err) {}

        if (!isPrivateWS) {
            try {
                originBefore = originOf(webview.getURL());
            } catch (err) {}

            try {
                rawSession = await webview.executeJavaScript(`(function() {
                    try {
                        var sensitiveKeyRe = /token|auth|jwt|pkce|verifier|secret|key|session|csrf|card|checkout|passwd|password|pin|cvv|credential|oauth|sso|saml|bearer/i;
                        const data = {};
                        for (let i = 0; i < window.sessionStorage.length; i++) {
                            const key = window.sessionStorage.key(i);
                            if (key && !sensitiveKeyRe.test(key)) {
                                data[key] = window.sessionStorage.getItem(key);
                            }
                        }
                        return JSON.stringify(data);
                    } catch (e) {
                        return null;
                    }
                })()`);
            } catch (err) {}

            try {
                originAfter = originOf(webview.getURL());
            } catch (err) {}
        }

        try {
            const liveUrl = webview.getURL();
            const isBlankLiveUrl = typeof liveUrl === 'string' && liveUrl.trim().toLowerCase().startsWith('about:blank');
            if (liveUrl && !isBlankLiveUrl) {
                finalUrl = liveUrl;
                urls[idx] = finalUrl;
            }
            const liveTitle = webview.getTitle();
            if (!isBlankLiveUrl && liveTitle && !isBlankOrPlaceholderTitle(liveTitle)) {
                finalTitle = liveTitle;
                if (!state.activeTitlesCache[currentWS]) state.activeTitlesCache[currentWS] = [];
                state.activeTitlesCache[currentWS][idx] = finalTitle;
            }
        } catch (err) {}

        webview.__miseHibernating = true;

        try {
            if (webview.__miseAbortController) {
                webview.__miseAbortController.abort();
                webview.__miseAbortController = null;
            }
        } catch (err) {}

        if (typeof webview.loadURL === 'function') {
            let unloadTimer = null;
            try {
                await Promise.race([
                    Promise.resolve(webview.loadURL('about:blank')).catch(() => {}),
                    new Promise((resolve) => { unloadTimer = setTimeout(resolve, 1000); })
                ]);
            } catch (err) {
            } finally {
                if (unloadTimer) clearTimeout(unloadTimer);
            }
        } else if (typeof webview.executeJavaScript === 'function') {
            let unloadTimer = null;
            try {
                await Promise.race([
                    webview.executeJavaScript(`(function() {
                        try {
                            window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
                        } catch (e) {}
                        try {
                            if (typeof PageTransitionEvent === 'function') {
                                window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
                            } else {
                                window.dispatchEvent(new Event('pagehide'));
                            }
                        } catch (e) {}
                        try {
                            window.dispatchEvent(new Event('unload'));
                        } catch (e) {}
                        return true;
                    })()`, false),
                    new Promise((resolve) => { unloadTimer = setTimeout(resolve, 500); })
                ]);
            } catch (err) {
            } finally {
                if (unloadTimer) clearTimeout(unloadTimer);
            }
        }

        try {
            if (!isPrivateWS && window.miseAPI && typeof window.miseAPI.flushSessionStore === 'function') {
                await window.miseAPI.flushSessionStore({ workspace: currentWS });
            }
        } catch (err) {}

        try {
            destroyGuestWebview(webview);
        } catch (err) {}
        state.activeViewsCache[currentWS][idx] = null;
    }

    if (!state.tabSleepStates[currentWS]) state.tabSleepStates[currentWS] = [];
    const sleepRecord = {
        url: finalUrl,
        title: finalTitle,
        scrollX,
        scrollY,
        darkReader: isDarkReader,
        tuiMode: isTuiMode,
        hibernatedAt: Date.now()
    };
    if (!isPrivateWS && originBefore && originBefore === originAfter) {
        const sanitizedData = sanitizeSnapshot(rawSession);
        if (sanitizedData !== null) {
            attachSnapshot(sleepRecord, originBefore, sanitizedData);
        }
    }
    state.tabSleepStates[currentWS][idx] = sleepRecord;

    if (currentWS === state.sessionState.current_workspace) {
        updateTabSleepUI(idx, true);
    }

    state.sessionState.tab_sleep_states = state.tabSleepStates;
    state.sessionState.tab_titles = state.activeTitlesCache;
    scheduleSessionSave();

    return true;
}

export async function hibernateInactiveTabs() {
    const currentWS = state.sessionState.current_workspace;
    const tabItems = document.querySelectorAll('#TabList li');
    const activeLi = document.querySelector('#TabList li.selected');
    const activeIdx = activeLi ? Array.from(tabItems).indexOf(activeLi) : -1;
    const splitActive = isSplitActive(currentWS);
    const split = getSplitState(currentWS);

    for (const wsName of Object.keys(state.sessionState.workspaces || {})) {
        const urls = state.sessionState.workspaces[wsName] || [];
        for (let i = 0; i < urls.length; i++) {
            if (wsName === currentWS && !state.dashboardActive) {
                if (i === activeIdx) continue;
                if (splitActive && (i === split.primaryIdx || i === split.secondaryIdx)) continue;
            }
            if (state.tabPinned?.[wsName]?.[i]) {
                continue;
            }
            if (state.tabSleepStates[wsName] && state.tabSleepStates[wsName][i]) {
                continue;
            }
            if (state.tabMediaAudible[wsName]?.[i]) {
                continue;
            }
            await hibernateTab(wsName, i);
        }
    }

    if (window.miseAPI && typeof window.miseAPI.compactMemory === 'function') {
        window.miseAPI.compactMemory().catch(() => {});
    }
}

export function wakeAllTabsInWorkspace(wsName) {
    if (!wsName) wsName = state.sessionState.current_workspace;
    const urls = state.sessionState.workspaces[wsName] || [];
    urls.forEach((_, idx) => {
        if (state.tabSleepStates[wsName]?.[idx]) {
            wakeTab(wsName, idx);
        }
    });
}

let sleepTimerId = null;
let cachedSleepTimeoutMinutes = null;
let lastSleepConfigFetchAt = 0;
const hibernatingKeys = new Set();

export function initializeTabSleepManager() {
    if (sleepTimerId) clearInterval(sleepTimerId);

    sleepTimerId = setInterval(async () => {
        try {
            const now = Date.now();
            const currentWS = state.sessionState.current_workspace;
            const tabItems = document.querySelectorAll('#TabList li');
            const activeLi = document.querySelector('#TabList li.selected');
            const activeIdx = activeLi ? Array.from(tabItems).indexOf(activeLi) : -1;
            const splitActive = isSplitActive(currentWS);
            const split = getSplitState(currentWS);

            const candidates = [];
            for (const wsName of Object.keys(state.sessionState.workspaces || {})) {
                const urls = state.sessionState.workspaces[wsName] || [];
                for (let i = 0; i < urls.length; i++) {
                    if (wsName === currentWS && !state.dashboardActive) {
                        if (i === activeIdx) continue;
                        if (splitActive && (i === split.primaryIdx || i === split.secondaryIdx)) continue;
                    }
                    if (state.tabPinned?.[wsName]?.[i]) continue;
                    if (state.tabSleepStates[wsName] && state.tabSleepStates[wsName][i]) continue;
                    if (state.tabMediaAudible[wsName]?.[i]) continue;
                    const lastActive = state.tabActivityTimestamps[wsName]?.[i] || 0;
                    if (lastActive > 0) {
                        candidates.push({ wsName, i, lastActive });
                    }
                }
            }
            if (candidates.length === 0) return;

            if (cachedSleepTimeoutMinutes === null || (now - lastSleepConfigFetchAt) >= 60000) {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cachedSleepTimeoutMinutes = cfg.tab_sleep_timeout_minutes !== undefined ? parseInt(cfg.tab_sleep_timeout_minutes, 10) : 15;
                lastSleepConfigFetchAt = now;
            }
            if (cachedSleepTimeoutMinutes <= 0) return;

            const timeoutMs = cachedSleepTimeoutMinutes * 60 * 1000;
            for (const { wsName, i, lastActive } of candidates) {
                const key = `${wsName}:${i}`;
                if (hibernatingKeys.has(key)) continue;
                if ((now - lastActive) >= timeoutMs) {
                    hibernatingKeys.add(key);
                    Promise.resolve(hibernateTab(wsName, i)).finally(() => {
                        hibernatingKeys.delete(key);
                    });
                }
            }
        } catch (err) {}
    }, 30000);
}
