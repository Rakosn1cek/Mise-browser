// modules/webview/tabOperations.js
// Tab spawning, removal, focus switching, reordering, and pinning

import { state, MAX_CLOSED_TABS_PER_WORKSPACE, clearClosedTabsForWorkspace, scheduleSessionSave } from '../state.js';
import { getWorkspacePartition, isNewTabUrl, showNotificationToast, sanitizeCustomTabTitle, buildTabTooltip, isBlankOrPlaceholderTitle, focusWebviewElement } from '../utils.js';
import { isSplitActive, getSplitState, handleSplitTabSelection, handleTabRemovalInSplit } from './splitView.js';
import { setTargetUrl, updateStatusBarFromActiveView } from '../statusBar.js';
import { wakeTab } from './sleepManager.js';
import { applyWebviewZoom } from './zoomManager.js';
import { renderWorkspaceUI } from './tabStrip.js';
import { destroyGuestWebview, syncNewTabTelemetry } from './factory.js';

export function switchTabFocus(targetIdx, options = {}) {
    const { forceFocus = false } = options;
    const tabItems = document.querySelectorAll('#TabList li');
    const currentWS = state.sessionState.current_workspace;

    if (tabItems.length === 0) return;

    if (targetIdx >= tabItems.length) {
        targetIdx = Math.max(0, tabItems.length - 1);
    }
    if (targetIdx < 0) {
        targetIdx = 0;
    }

    if (!state.sessionState.active_tabs) state.sessionState.active_tabs = {};
    const previousActiveIdx = state.sessionState.active_tabs[currentWS];
    state.sessionState.active_tabs[currentWS] = targetIdx;
    if (previousActiveIdx !== targetIdx && window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
        window.miseAPI.saveSession(state.sessionState);
    }

    if (!state.tabHistory) state.tabHistory = {};
    if (!Array.isArray(state.tabHistory[currentWS])) state.tabHistory[currentWS] = [];
    const history = state.tabHistory[currentWS];
    const existingPos = history.indexOf(targetIdx);
    if (existingPos !== -1) {
        history.splice(existingPos, 1);
    }
    history.push(targetIdx);

    if (isSplitActive(currentWS)) {
        if (handleSplitTabSelection(targetIdx, options)) {
            return;
        }
    }

    tabItems.forEach((item, idx) => {
        if (idx === targetIdx) {
            item.classList.add('selected');
            item.setAttribute('tabindex', '0');
        } else {
            item.classList.remove('selected');
            item.setAttribute('tabindex', '-1');
        }
    });

    if (!state.activeViewsCache[currentWS]?.[targetIdx] || state.tabSleepStates[currentWS]?.[targetIdx]) {
        wakeTab(currentWS, targetIdx);
    }

    const currentWSViews = state.activeViewsCache[currentWS] || [];

    const allWebviews = document.getElementById('webview-container').querySelectorAll('webview');
    allWebviews.forEach((wv) => wv.style.display = 'none');
    
    if (!state.dashboardActive && currentWSViews[targetIdx]) {
        currentWSViews[targetIdx].style.display = 'flex';
        applyWebviewZoom(currentWSViews[targetIdx], currentWS, targetIdx);
        syncNewTabTelemetry(currentWSViews[targetIdx], currentWS);
        
        if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
        state.tabActivityTimestamps[currentWS][targetIdx] = Date.now();

        setTimeout(() => {
            const currentFocused = document.activeElement;
            const sidebarHasFocus = document.getElementById('Sidebar').contains(currentFocused);
            const addressBar = document.getElementById('WideAddressBar');
            const addressBarIsActive = addressBar && (addressBar.style.display === 'block' || currentFocused === addressBar);

            if (!state.paletteActive && !state.helpActive && !state.preferencesActive && !addressBarIsActive && (forceFocus || !sidebarHasFocus)) {
                focusWebviewElement(currentWSViews[targetIdx]);
            }
        }, 50);
    }

    updateStatusBarFromActiveView();
}

export function jumpToTabByIndex(oneBasedIdx) {
    const currentWS = state.sessionState.current_workspace;
    const tabs = state.sessionState.workspaces[currentWS] || [];
    if (tabs.length === 0) return;

    let targetIdx = oneBasedIdx - 1;
    // Standard browser convention: 9 jumps to 9th tab, or last tab if fewer than 9
    if (oneBasedIdx === 9 && targetIdx >= tabs.length) {
        targetIdx = tabs.length - 1;
    }

    if (targetIdx < 0 || targetIdx >= tabs.length) return;

    if (state.dashboardActive && typeof window.toggleDashboardView === 'function') {
        window.toggleDashboardView();
    }

    switchTabFocus(targetIdx);

    const tabItems = document.querySelectorAll('#TabList li');
    if (tabItems && tabItems[targetIdx]) {
        tabItems.forEach((item, idx) => item.setAttribute('tabindex', idx === targetIdx ? '0' : '-1'));
        tabItems[targetIdx].focus();
    }
}

export async function spawnNewBlankTab() {
    const currentWS = state.sessionState.current_workspace;
    if (!state.sessionState.workspaces[currentWS]) state.sessionState.workspaces[currentWS] = [];

    const defaultUrl = (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.getNewTabUrl === 'function')
        ? (window.miseAPI.getNewTabUrl() || 'about:blank')
        : 'about:blank';

    state.sessionState.workspaces[currentWS].push(defaultUrl);
    window.miseAPI.saveSession(state.sessionState);
    
    const newTargetIdx = state.sessionState.workspaces[currentWS].length - 1;
    if (!state.tabSleepStates[currentWS]) state.tabSleepStates[currentWS] = [];
    state.tabSleepStates[currentWS][newTargetIdx] = null;
    if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
    state.tabActivityTimestamps[currentWS][newTargetIdx] = Date.now();
    if (!state.tabMediaAudible[currentWS]) state.tabMediaAudible[currentWS] = [];
    state.tabMediaAudible[currentWS][newTargetIdx] = false;
    if (!state.tabPinned[currentWS]) state.tabPinned[currentWS] = [];
    state.tabPinned[currentWS][newTargetIdx] = false;

    renderWorkspaceUI(newTargetIdx);
    if (typeof window.displayAddressOverlay === 'function') {
        window.displayAddressOverlay();
    }
}

export function spawnTabWithUrl(url, targetPartition = null) {
    if (state.dashboardActive && typeof window.toggleDashboardView === 'function') {
        window.toggleDashboardView();
    }
    const addressBar = document.getElementById('WideAddressBar');
    if (addressBar) {
        if (typeof addressBar.blur === 'function') addressBar.blur();
        if (addressBar.style && addressBar.style.display === 'block') {
            addressBar.style.display = 'none';
        }
    }
    const bookmarksOverlay = document.getElementById('BookmarksOverlay');
    if (bookmarksOverlay && bookmarksOverlay.style.display !== 'none') {
        if (typeof window.toggleBookmarksOverlay === 'function' && state.bookmarksActive) {
            window.toggleBookmarksOverlay();
        } else {
            bookmarksOverlay.style.display = 'none';
            state.bookmarksActive = false;
        }
    }
    const notesOverlay = document.getElementById('NotesOverlay');
    if (notesOverlay && notesOverlay.style.display !== 'none') {
        if (typeof window.toggleNotesOverlay === 'function') {
            window.toggleNotesOverlay();
        } else {
            notesOverlay.style.display = 'none';
        }
    }

    let currentWS = state.sessionState.current_workspace;
    if (targetPartition && typeof targetPartition === 'string') {
        if (targetPartition === 'MisePrivateProfile') {
            const privWs = Object.keys(state.sessionState.workspaces || {}).find(ws => getWorkspacePartition(ws) === 'MisePrivateProfile') || 'Private';
            currentWS = privWs;
        } else {
            const matchedWs = Object.keys(state.sessionState.workspaces || {}).find(ws => getWorkspacePartition(ws) === targetPartition);
            if (matchedWs) currentWS = matchedWs;
        }
        if (state.sessionState.current_workspace !== currentWS) {
            state.sessionState.current_workspace = currentWS;
        }
    }
    if (!state.sessionState.workspaces[currentWS]) state.sessionState.workspaces[currentWS] = [];
    state.sessionState.workspaces[currentWS].push(url || "https://duckduckgo.com");
    window.miseAPI.saveSession(state.sessionState);
    
    const newTargetIdx = state.sessionState.workspaces[currentWS].length - 1;
    if (!state.tabSleepStates[currentWS]) state.tabSleepStates[currentWS] = [];
    state.tabSleepStates[currentWS][newTargetIdx] = null;
    if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
    state.tabActivityTimestamps[currentWS][newTargetIdx] = Date.now();
    if (!state.tabMediaAudible[currentWS]) state.tabMediaAudible[currentWS] = [];
    state.tabMediaAudible[currentWS][newTargetIdx] = false;
    if (!state.tabPinned[currentWS]) state.tabPinned[currentWS] = [];
    state.tabPinned[currentWS][newTargetIdx] = false;

    renderWorkspaceUI(newTargetIdx);
}

export function spawnBackgroundTabWithUrl(url, targetPartition = null) {
    let targetWS = state.sessionState.current_workspace;
    if (targetPartition && typeof targetPartition === 'string') {
        if (targetPartition === 'MisePrivateProfile') {
            targetWS = Object.keys(state.sessionState.workspaces || {}).find(ws => getWorkspacePartition(ws) === 'MisePrivateProfile') || 'Private';
        } else {
            const matchedWs = Object.keys(state.sessionState.workspaces || {}).find(ws => getWorkspacePartition(ws) === targetPartition);
            if (matchedWs) targetWS = matchedWs;
        }
    }
    if (!state.sessionState.workspaces[targetWS]) state.sessionState.workspaces[targetWS] = [];
    state.sessionState.workspaces[targetWS].push(url || 'https://duckduckgo.com');
    window.miseAPI.saveSession(state.sessionState);

    const newTargetIdx = state.sessionState.workspaces[targetWS].length - 1;
    if (!state.tabSleepStates[targetWS]) state.tabSleepStates[targetWS] = [];
    state.tabSleepStates[targetWS][newTargetIdx] = null;
    if (!state.tabActivityTimestamps[targetWS]) state.tabActivityTimestamps[targetWS] = [];
    state.tabActivityTimestamps[targetWS][newTargetIdx] = Date.now();
    if (!state.tabMediaAudible[targetWS]) state.tabMediaAudible[targetWS] = [];
    state.tabMediaAudible[targetWS][newTargetIdx] = false;
    if (!state.tabPinned[targetWS]) state.tabPinned[targetWS] = [];
    state.tabPinned[targetWS][newTargetIdx] = false;

    if (targetWS === state.sessionState.current_workspace) {
        let currentActiveIdx = -1;
        if (typeof document !== 'undefined') {
            const tabItems = Array.from(document.querySelectorAll('#TabList li'));
            const activeItem = document.querySelector('#TabList li.selected');
            if (activeItem) currentActiveIdx = tabItems.indexOf(activeItem);
        }
        if (currentActiveIdx < 0) {
            const savedActive = state.sessionState.active_tabs?.[targetWS];
            currentActiveIdx = typeof savedActive === 'number' ? savedActive : 0;
        }
        const total = state.sessionState.workspaces[targetWS].length;
        const clampedIdx = Math.max(0, Math.min(currentActiveIdx, total - 1));
        renderWorkspaceUI(clampedIdx);
    }

    setTargetUrl('Opened in background tab', 2000);
}

export function removeTabMetadata(workspace, index) {
    const arrays = new Set([
        state.activeTitlesCache, state.tabSleepStates, state.tabActivityTimestamps,
        state.tabMediaAudible, state.tabAudioMuted, state.tabDarkReaderStates,
        state.tabTuiStates, state.tabFavicons, state.tabPinned, state.tabCustomTitles,
        state.sessionState.tab_titles, state.sessionState.tab_sleep_states,
        state.sessionState.tab_dark_reader, state.sessionState.tab_tui_mode,
        state.sessionState.tab_favicons, state.sessionState.tab_pinned,
        state.sessionState.tab_custom_titles
    ].map(cache => cache?.[workspace]).filter(Array.isArray));
    for (const array of arrays) array.splice(index, 1);
}

export function handleTabRemoval(explicitIdx) {
    if (state.dashboardActive) {
        const currentItem = state.dashboardItems[state.dashboardSelectionIdx];
        if (!currentItem) return;
        const [type, wsName, idx] = currentItem.payload;
        
        if (type === 'tab') {
            if (state.tabPinned?.[wsName]?.[idx]) {
                if (typeof setTargetUrl === 'function') {
                    setTargetUrl('Tab is pinned. Unpin before closing.', 3000);
                }
                return;
            }
            if (state.sessionState.workspaces[wsName].length > 1) {
                const closedUrl = state.sessionState.workspaces[wsName][idx];
                const closedTitle = state.activeTitlesCache?.[wsName]?.[idx] || state.sessionState.tab_titles?.[wsName]?.[idx] || '';
                recordClosedTab(wsName, {
                    url: closedUrl,
                    title: closedTitle,
                    pinned: Boolean(state.tabPinned?.[wsName]?.[idx]),
                    index: idx
                });
                state.sessionState.workspaces[wsName].splice(idx, 1);
                if (state.activeViewsCache[wsName] && state.activeViewsCache[wsName][idx]) {
                    destroyGuestWebview(state.activeViewsCache[wsName][idx]);
                    state.activeViewsCache[wsName].splice(idx, 1);
                } else if (state.activeViewsCache[wsName]) {
                    state.activeViewsCache[wsName].splice(idx, 1);
                }
                removeTabMetadata(wsName, idx);
                handleTabRemovalInSplit(idx, { wsName, skipLayout: true });
                if (state.tabHistory && Array.isArray(state.tabHistory[wsName])) {
                    state.tabHistory[wsName] = state.tabHistory[wsName]
                        .filter(hIdx => hIdx !== idx)
                        .map(hIdx => (hIdx > idx ? hIdx - 1 : hIdx));
                }

                state.sessionState.tab_dark_reader = state.tabDarkReaderStates;
                state.sessionState.tab_tui_mode = state.tabTuiStates;
                state.sessionState.tab_pinned = state.tabPinned;
                window.miseAPI.saveSession(state.sessionState);
                renderWorkspaceUI();
                if (typeof window.buildDashboardTree === 'function') {
                    window.buildDashboardTree();
                }
            }
        } else if (type === 'workspace') {
            const totalWorkspaces = Object.keys(state.sessionState.workspaces);
            if (totalWorkspaces.length > 1) {
                if (wsName === state.sessionState.current_workspace) {
                    const fallbackWS = totalWorkspaces.find(k => k !== wsName);
                    state.sessionState.current_workspace = fallbackWS;
                }
                if (state.activeViewsCache[wsName]) {
                    state.activeViewsCache[wsName].forEach(wv => destroyGuestWebview(wv));
                    delete state.activeViewsCache[wsName];
                }
                delete state.activeTitlesCache[wsName];
                delete state.tabSleepStates[wsName];
                delete state.tabActivityTimestamps[wsName];
                delete state.tabMediaAudible[wsName];
                delete state.tabAudioMuted[wsName];
                delete state.tabFavicons?.[wsName];
                delete state.tabDarkReaderStates?.[wsName];
                delete state.tabTuiStates?.[wsName];
                delete state.tabHistory?.[wsName];
                clearClosedTabsForWorkspace(wsName);
                delete state.tabPinned?.[wsName];
                delete state.tabCustomTitles?.[wsName];
                if (state.sessionState.tab_pinned?.[wsName]) delete state.sessionState.tab_pinned[wsName];
                if (state.sessionState.tab_custom_titles?.[wsName]) delete state.sessionState.tab_custom_titles[wsName];
                if (state.sessionState.tab_titles?.[wsName]) delete state.sessionState.tab_titles[wsName];
                if (state.sessionState.tab_sleep_states?.[wsName]) delete state.sessionState.tab_sleep_states[wsName];
                if (state.sessionState.tab_favicons?.[wsName]) delete state.sessionState.tab_favicons[wsName];
                delete state.sessionState.workspaces[wsName];
                
                window.miseAPI.saveSession(state.sessionState);
                renderWorkspaceUI();
                if (typeof window.buildDashboardTree === 'function') {
                    window.buildDashboardTree();
                }
            }
        }
        return;
    }

    const currentWS = state.sessionState.current_workspace;
    const tabElements = Array.from(document.querySelectorAll('#TabList li'));
    const activeListItem = document.querySelector('#TabList li.selected');
    let currentIdx = (typeof explicitIdx === 'number' && explicitIdx >= 0)
        ? explicitIdx
        : (activeListItem ? tabElements.indexOf(activeListItem) : -1);
    if (currentIdx === -1) return;

    const tabs = state.sessionState.workspaces[currentWS] || [];
    if (tabs.length === 0) return;

    if (state.tabPinned?.[currentWS]?.[currentIdx]) {
        if (typeof setTargetUrl === 'function') {
            setTargetUrl('Tab is pinned. Unpin before closing.', 3000);
        }
        return;
    }

    const closedUrl = tabs[currentIdx];
    const closedTitle = state.activeTitlesCache?.[currentWS]?.[currentIdx] || state.sessionState.tab_titles?.[currentWS]?.[currentIdx] || '';
    recordClosedTab(currentWS, {
        url: closedUrl,
        title: closedTitle,
        pinned: Boolean(state.tabPinned?.[currentWS]?.[currentIdx]),
        index: currentIdx
    });

    tabs.splice(currentIdx, 1);
    if (state.activeViewsCache[currentWS] && state.activeViewsCache[currentWS][currentIdx]) {
        destroyGuestWebview(state.activeViewsCache[currentWS][currentIdx]);
        state.activeViewsCache[currentWS].splice(currentIdx, 1);
    } else if (state.activeViewsCache[currentWS]) {
        state.activeViewsCache[currentWS].splice(currentIdx, 1);
    }
    removeTabMetadata(currentWS, currentIdx);
    handleTabRemovalInSplit(currentIdx, { skipLayout: true });

    state.sessionState.tab_dark_reader = state.tabDarkReaderStates;
    state.sessionState.tab_tui_mode = state.tabTuiStates;
    state.sessionState.tab_pinned = state.tabPinned;
    if (!state.sessionState.active_tabs) state.sessionState.active_tabs = {};
    if (tabs.length === 0) {
        state.sessionState.active_tabs[currentWS] = 0;
    } else if (typeof state.sessionState.active_tabs[currentWS] === 'number') {
        const curActive = state.sessionState.active_tabs[currentWS];
        if (curActive > currentIdx) {
            state.sessionState.active_tabs[currentWS] = curActive - 1;
        } else if (curActive === currentIdx) {
            state.sessionState.active_tabs[currentWS] = Math.max(0, Math.min(currentIdx, tabs.length - 1));
        }
    }
    window.miseAPI.saveSession(state.sessionState);
    window.miseAllowWebviewFocus = true;

    let nextTargetIdx = null;

    if (tabs.length > 0) {
        if (state.tabHistory && Array.isArray(state.tabHistory[currentWS])) {
            const updatedHistory = [];
            for (const histIdx of state.tabHistory[currentWS]) {
                if (histIdx === currentIdx) {
                    continue;
                }
                const adjusted = histIdx > currentIdx ? histIdx - 1 : histIdx;
                if (adjusted >= 0 && adjusted < tabs.length && !updatedHistory.includes(adjusted)) {
                    updatedHistory.push(adjusted);
                }
            }
            state.tabHistory[currentWS] = updatedHistory;

            // Prioritise returning to an already awake tab from recent history
            for (let i = updatedHistory.length - 1; i >= 0; i--) {
                const candidate = updatedHistory[i];
                const isAwake = state.activeViewsCache[currentWS]?.[candidate] && !state.tabSleepStates[currentWS]?.[candidate];
                if (isAwake) {
                    nextTargetIdx = candidate;
                    break;
                }
            }

            // Fallback to the most recently visited tab in history even if sleeping
            if (nextTargetIdx === null && updatedHistory.length > 0) {
                nextTargetIdx = updatedHistory[updatedHistory.length - 1];
            }
        }

        // If no tab in history was found, look for any tab that is already awake
        if (nextTargetIdx === null) {
            for (let i = 0; i < tabs.length; i++) {
                const isAwake = state.activeViewsCache[currentWS]?.[i] && !state.tabSleepStates[currentWS]?.[i];
                if (isAwake) {
                    nextTargetIdx = i;
                    break;
                }
            }
        }

        // Ultimate fallback: adjacent tab
        if (nextTargetIdx === null) {
            nextTargetIdx = Math.min(currentIdx, tabs.length - 1);
        }
    }

    renderWorkspaceUI(nextTargetIdx);
}

export function moveTabState(ws, fromIdx, toIdx) {
    if (fromIdx === toIdx) return;
    const totalTabs = state.sessionState.workspaces[ws]?.length || 0;
    if (totalTabs === 0) return;
    if (fromIdx < 0 || fromIdx >= totalTabs || toIdx < 0 || toIdx >= totalTabs) return;

    const movedArrays = new Set();

    function moveInArray(arr, defaultVal = null) {
        if (!Array.isArray(arr) || movedArrays.has(arr)) return;
        movedArrays.add(arr);

        while (arr.length < totalTabs) {
            arr.push(defaultVal);
        }

        const [item] = arr.splice(fromIdx, 1);
        arr.splice(toIdx, 0, item);
    }

    moveInArray(state.sessionState.workspaces[ws], '');
    moveInArray(state.activeViewsCache[ws], null);
    moveInArray(state.activeTitlesCache[ws], 'Loading...');
    moveInArray(state.tabSleepStates[ws], null);
    moveInArray(state.tabActivityTimestamps[ws], 0);
    moveInArray(state.tabMediaAudible[ws], false);
    moveInArray(state.tabAudioMuted[ws], false);
    if (state.tabFavicons) moveInArray(state.tabFavicons[ws], null);
    if (state.tabDarkReaderStates) moveInArray(state.tabDarkReaderStates[ws], false);
    if (state.tabTuiStates) moveInArray(state.tabTuiStates[ws], false);
    if (state.tabPinned) moveInArray(state.tabPinned[ws], false);
    if (state.tabCustomTitles) moveInArray(state.tabCustomTitles[ws], null);

    if (state.sessionState.tab_titles) moveInArray(state.sessionState.tab_titles[ws], 'Loading...');
    if (state.sessionState.tab_sleep_states) moveInArray(state.sessionState.tab_sleep_states[ws], null);
    if (state.sessionState.tab_favicons) moveInArray(state.sessionState.tab_favicons[ws], null);
    if (state.sessionState.tab_pinned) moveInArray(state.sessionState.tab_pinned[ws], false);
    if (state.sessionState.tab_custom_titles) moveInArray(state.sessionState.tab_custom_titles[ws], null);

    state.sessionState.tab_titles = state.activeTitlesCache;
    state.sessionState.tab_sleep_states = state.tabSleepStates;
    state.sessionState.tab_favicons = state.tabFavicons;
    state.sessionState.tab_pinned = state.tabPinned;
    if (state.tabCustomTitles) state.sessionState.tab_custom_titles = state.tabCustomTitles;

    if (state.tabHistory && Array.isArray(state.tabHistory[ws])) {
        state.tabHistory[ws] = state.tabHistory[ws].map(hIdx => {
            if (hIdx === fromIdx) return toIdx;
            if (fromIdx < toIdx && hIdx > fromIdx && hIdx <= toIdx) return hIdx - 1;
            if (fromIdx > toIdx && hIdx >= toIdx && hIdx < fromIdx) return hIdx + 1;
            return hIdx;
        });
    }

    if (isSplitActive(ws)) {
        const split = getSplitState(ws);
        if (split) {
            const remap = (idx) => {
                if (idx === fromIdx) return toIdx;
                if (fromIdx < toIdx && idx > fromIdx && idx <= toIdx) return idx - 1;
                if (fromIdx > toIdx && idx >= toIdx && idx < fromIdx) return idx + 1;
                return idx;
            };
            split.primaryIdx = remap(split.primaryIdx);
            split.secondaryIdx = remap(split.secondaryIdx);
        }
    }
}

export function togglePinTab(workspaceId, tabIdx) {
    const ws = workspaceId || state.sessionState.current_workspace;
    const urls = state.sessionState.workspaces[ws] || [];
    if (tabIdx < 0 || tabIdx >= urls.length) return;

    if (!state.tabPinned[ws]) state.tabPinned[ws] = [];
    while (state.tabPinned[ws].length < urls.length) {
        state.tabPinned[ws].push(false);
    }

    const wasPinned = !!state.tabPinned[ws][tabIdx];
    const isNowPinned = !wasPinned;

    const remainingPinnedCount = state.tabPinned[ws].filter((p, i) => p && i !== tabIdx).length;
    const targetIdx = remainingPinnedCount;

    state.tabPinned[ws][tabIdx] = isNowPinned;
    if (tabIdx !== targetIdx) {
        moveTabState(ws, tabIdx, targetIdx);
    }

    if (!state.sessionState.tab_pinned) state.sessionState.tab_pinned = {};
    state.sessionState.tab_pinned[ws] = [...state.tabPinned[ws]];
    window.miseAPI.saveSession(state.sessionState);

    renderWorkspaceUI(targetIdx);

    const title = state.activeTitlesCache[ws]?.[targetIdx] || 'Tab';
    const statusMsg = isNowPinned ? `Pinned tab: ${title}` : `Unpinned tab: ${title}`;
    if (typeof setTargetUrl === 'function') {
        setTargetUrl(statusMsg, 2500);
    }
}

export function togglePinActiveTab() {
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    if (!activeListItem) return;
    const tabIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
    if (tabIdx >= 0) {
        togglePinTab(currentWS, tabIdx);
    }
}

function isPrivateWorkspaceName(wsName) {
    if (!wsName || typeof wsName !== 'string') return true;
    return wsName.trim().toLowerCase() === 'private' || getWorkspacePartition(wsName) === 'MisePrivateProfile';
}

export function isRestorableTabUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (!trimmed || isNewTabUrl(trimmed)) return false;
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('about:') || lower.startsWith('chrome:') || lower.startsWith('devtools:')) {
        return false;
    }
    if ((lower.startsWith('file:') || lower.startsWith('/')) && (lower.includes('error.html') || lower.includes('welcome.html'))) {
        return false;
    }
    return true;
}

export function recordClosedTab(workspace, entry = {}) {
    if (state.globalPrivateModeActive || isPrivateWorkspaceName(workspace)) {
        return false;
    }
    const url = typeof entry.url === 'string' ? entry.url.trim() : '';
    if (!isRestorableTabUrl(url)) {
        return false;
    }
    if (!state.closedTabsByWorkspace || typeof state.closedTabsByWorkspace !== 'object') {
        state.closedTabsByWorkspace = {};
    }
    if (!Array.isArray(state.closedTabsByWorkspace[workspace])) {
        state.closedTabsByWorkspace[workspace] = [];
    }
    const stack = state.closedTabsByWorkspace[workspace];
    const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : url;
    stack.push({
        url,
        title,
        pinned: Boolean(entry.pinned),
        index: Number.isInteger(entry.index) && entry.index >= 0 ? entry.index : 0
    });
    if (stack.length > MAX_CLOSED_TABS_PER_WORKSPACE) {
        stack.splice(0, stack.length - MAX_CLOSED_TABS_PER_WORKSPACE);
    }
    return true;
}

export function restoreLastClosedTab(workspaceName = null) {
    const targetWS = workspaceName || state.sessionState.current_workspace;
    if (state.globalPrivateModeActive || isPrivateWorkspaceName(targetWS)) {
        showNotificationToast('Closed tabs are not stored in Private workspace', 'fa-shield-halved');
        setTargetUrl('Closed tabs are not stored in Private workspace', 2500);
        return null;
    }

    const stack = state.closedTabsByWorkspace?.[targetWS];
    if (!Array.isArray(stack) || stack.length === 0) {
        showNotificationToast('No recently closed tabs to restore', 'fa-rotate-left');
        setTargetUrl('No recently closed tabs to restore', 2500);
        return null;
    }

    const entry = stack.pop();
    const partitionArg = (workspaceName && workspaceName !== state.sessionState.current_workspace)
        ? getWorkspacePartition(targetWS)
        : null;

    spawnTabWithUrl(entry.url, partitionArg);

    const tabs = state.sessionState.workspaces[targetWS] || [];
    const spawnedIdx = tabs.length - 1;
    if (spawnedIdx < 0) return null;

    if (entry.title && entry.title !== 'Loading...') {
        if (!state.activeTitlesCache[targetWS]) state.activeTitlesCache[targetWS] = [];
        state.activeTitlesCache[targetWS][spawnedIdx] = entry.title;
    }

    const clampedIdx = Math.max(0, Math.min(
        Number.isInteger(entry.index) ? entry.index : spawnedIdx,
        tabs.length - 1
    ));

    if (spawnedIdx !== clampedIdx) {
        moveTabState(targetWS, spawnedIdx, clampedIdx);
    }

    if (entry.pinned) {
        togglePinTab(targetWS, clampedIdx);
    } else if (spawnedIdx !== clampedIdx) {
        if (window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
            window.miseAPI.saveSession(state.sessionState);
        }
        renderWorkspaceUI(clampedIdx);
    }

    return entry;
}

export function setCustomTabTitle(workspaceName, tabIdx, rawTitle) {
    const ws = workspaceName || state.sessionState.current_workspace;
    const urls = state.sessionState.workspaces?.[ws];
    if (!Array.isArray(urls) || !Number.isInteger(tabIdx) || tabIdx < 0 || tabIdx >= urls.length) {
        return null;
    }

    const cleaned = sanitizeCustomTabTitle(rawTitle);
    if (!state.tabCustomTitles || typeof state.tabCustomTitles !== 'object') {
        state.tabCustomTitles = {};
    }
    if (!Array.isArray(state.tabCustomTitles[ws])) {
        state.tabCustomTitles[ws] = [];
    }
    while (state.tabCustomTitles[ws].length < urls.length) {
        state.tabCustomTitles[ws].push(null);
    }
    state.tabCustomTitles[ws][tabIdx] = cleaned;

    if (!state.sessionState.tab_custom_titles || typeof state.sessionState.tab_custom_titles !== 'object') {
        state.sessionState.tab_custom_titles = {};
    }
    state.sessionState.tab_custom_titles[ws] = [...state.tabCustomTitles[ws]];
    scheduleSessionSave();

    if (ws === state.sessionState.current_workspace && typeof document !== 'undefined') {
        const targetLi = document.querySelectorAll('#TabList li')[tabIdx];
        if (targetLi) {
            const url = urls[tabIdx] || '';
            const cachedTitle = state.activeTitlesCache?.[ws]?.[tabIdx];
            const pageTitle = !isBlankOrPlaceholderTitle(cachedTitle)
                ? cachedTitle
                : (isNewTabUrl(url) ? 'New Tab' : (url || 'Tab'));
            const displayTitle = cleaned || pageTitle;
            const titleEl = targetLi.querySelector('.tab-title');
            if (titleEl) {
                titleEl.textContent = displayTitle.length > 24 ? displayTitle.slice(0, 24) + '...' : displayTitle;
            }
            targetLi.classList?.toggle?.('tab-renamed', Boolean(cleaned));
            targetLi.title = buildTabTooltip(cleaned, pageTitle, url, isNewTabUrl(url));
        }
    }

    if (state.dashboardActive && typeof window !== 'undefined' && typeof window.buildDashboardTree === 'function') {
        window.buildDashboardTree();
    }

    return cleaned;
}
