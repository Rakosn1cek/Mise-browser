// modules/webview/splitView.js
// Dual-split view controller for side-by-side (1x2) or stacked comparison

import { state, scheduleSessionSave } from '../state.js';
import { wakeTab } from './sleepManager.js';
import { renderWorkspaceUI } from './tabStrip.js';
import { recalculateMode, updateStatusBarFromActiveView } from '../statusBar.js';
import { switchTabFocus, spawnNewBlankTab } from './tabOperations.js';
import { focusWebviewElement } from '../utils.js';

let splitFocusTimer = null;

export function getSplitState(wsName) {
    if (!wsName) wsName = state.sessionState.current_workspace;
    if (!state.splitStates[wsName]) {
        state.splitStates[wsName] = {
            enabled: false,
            mode: 'vertical',
            primaryIdx: 0,
            secondaryIdx: 1,
            activePane: 'primary'
        };
    }
    return state.splitStates[wsName];
}

export function isSplitActive(wsName) {
    const s = getSplitState(wsName);
    return !!s.enabled;
}

export function applySplitLayout(options = {}) {
    const { forceFocus = false, skipFocus = false } = options;
    const currentWS = state.sessionState.current_workspace;
    const split = getSplitState(currentWS);
    const container = document.getElementById('webview-container');
    const splitBtn = document.getElementById('split-toggle-btn');
    const urls = state.sessionState.workspaces[currentWS] || [];
    const currentWSViews = state.activeViewsCache[currentWS] || [];

    if (splitFocusTimer) {
        clearTimeout(splitFocusTimer);
        splitFocusTimer = null;
    }

    if (!split.enabled || urls.length < 2 || state.dashboardActive) {
        if (container) {
            container.classList.remove('split-active', 'split-vertical', 'split-horizontal');
        }
        if (splitBtn) {
            splitBtn.classList.remove('active');
            splitBtn.title = 'Toggle Split View (Ctrl+Shift+S)';
        }

        currentWSViews.forEach((wv) => {
            if (wv) {
                wv.classList.remove('split-pane-primary', 'split-pane-secondary', 'split-pane-active');
            }
        });

        document.querySelectorAll('#TabList li').forEach((li) => {
            li.classList.remove('split-pane-1-tab', 'split-pane-2-tab');
            const existingBadge = li.querySelector('.split-tab-badge');
            if (existingBadge) existingBadge.remove();
        });

        recalculateMode();
        return false;
    }

    // Validate indices against workspace bounds
    if (split.primaryIdx >= urls.length) split.primaryIdx = 0;
    if (split.secondaryIdx >= urls.length || split.secondaryIdx === split.primaryIdx) {
        split.secondaryIdx = (split.primaryIdx + 1) % urls.length;
    }

    // Ensure both split webviews are awake
    if (state.tabSleepStates[currentWS]?.[split.primaryIdx]) {
        wakeTab(currentWS, split.primaryIdx);
    }
    if (state.tabSleepStates[currentWS]?.[split.secondaryIdx]) {
        wakeTab(currentWS, split.secondaryIdx);
    }

    // Apply layout classes to webview container
    if (container) {
        container.classList.add('split-active');
        container.classList.remove('split-vertical', 'split-horizontal');
        container.classList.add('split-' + split.mode);
    }

    if (splitBtn) {
        splitBtn.classList.add('active');
        const modeLabel = split.mode === 'vertical' ? 'Side-by-Side (1x2)' : 'Stacked (2x1)';
        splitBtn.title = `Split View Active: ${modeLabel} (Click or Ctrl+Shift+S to toggle)`;
    }

    // Update webview styles and positioning
    currentWSViews.forEach((wv, idx) => {
        if (!wv) return;

        if (idx === split.primaryIdx) {
            wv.style.display = 'flex';
            wv.classList.add('split-pane-primary');
            wv.classList.remove('split-pane-secondary');
            if (split.activePane === 'primary') {
                wv.classList.add('split-pane-active');
            } else {
                wv.classList.remove('split-pane-active');
            }
        } else if (idx === split.secondaryIdx) {
            wv.style.display = 'flex';
            wv.classList.add('split-pane-secondary');
            wv.classList.remove('split-pane-primary');
            if (split.activePane === 'secondary') {
                wv.classList.add('split-pane-active');
            } else {
                wv.classList.remove('split-pane-active');
            }
        } else {
            wv.style.display = 'none';
            wv.classList.remove('split-pane-primary', 'split-pane-secondary', 'split-pane-active');
        }
    });

    // Update tab list indicators and badges
    const tabItems = document.querySelectorAll('#TabList li');
    tabItems.forEach((li, idx) => {
        li.classList.remove('split-pane-1-tab', 'split-pane-2-tab');
        const existingBadge = li.querySelector('.split-tab-badge');
        if (existingBadge) existingBadge.remove();

        const favWrapper = li.querySelector('.tab-favicon-wrapper');
        const badgeMount = favWrapper || li;

        if (idx === split.primaryIdx) {
            li.classList.add('split-pane-1-tab');
            if (split.activePane === 'primary') {
                li.classList.add('selected');
                li.setAttribute('tabindex', '0');
            } else {
                li.classList.remove('selected');
                li.setAttribute('tabindex', '-1');
            }

            const badge = document.createElement('span');
            badge.className = 'split-tab-badge split-badge-1';
            badge.title = 'Split Pane 1 (Primary)';
            badge.textContent = '1';
            badgeMount.appendChild(badge);
        } else if (idx === split.secondaryIdx) {
            li.classList.add('split-pane-2-tab');
            if (split.activePane === 'secondary') {
                li.classList.add('selected');
                li.setAttribute('tabindex', '0');
            } else {
                li.classList.remove('selected');
                li.setAttribute('tabindex', '-1');
            }

            const badge = document.createElement('span');
            badge.className = 'split-tab-badge split-badge-2';
            badge.title = 'Split Pane 2 (Secondary)';
            badge.textContent = '2';
            badgeMount.appendChild(badge);
        } else {
            li.classList.remove('selected');
            li.setAttribute('tabindex', '-1');
        }
    });

    // Ensure focus is given to active pane
    const activeIdx = (split.activePane === 'secondary') ? split.secondaryIdx : split.primaryIdx;
    const inactiveIdx = (split.activePane === 'secondary') ? split.primaryIdx : split.secondaryIdx;
    if (!state.sessionState.active_tabs) state.sessionState.active_tabs = {};
    state.sessionState.active_tabs[currentWS] = activeIdx;

    if (!skipFocus && currentWSViews[activeIdx]) {
        const focusActivePane = () => {
            const currentFocused = document.activeElement;
            const sidebarHasFocus = document.getElementById('Sidebar')?.contains(currentFocused);
            const addressBar = document.getElementById('WideAddressBar');
            const addressBarIsActive = addressBar && (addressBar.style.display === 'block' || currentFocused === addressBar);

            if (!state.paletteActive && !state.helpActive && !state.preferencesActive && !state.dashboardActive && !addressBarIsActive && (forceFocus || !sidebarHasFocus)) {
                const blurTargets = currentWSViews[inactiveIdx] ? [currentWSViews[inactiveIdx]] : [];
                focusWebviewElement(currentWSViews[activeIdx], blurTargets);
            }
        };

        if (forceFocus) {
            focusActivePane();
        }
        splitFocusTimer = setTimeout(() => {
            splitFocusTimer = null;
            focusActivePane();
        }, 25);
    }

    updateStatusBarFromActiveView();
    recalculateMode();

    return true;
}

export async function toggleSplitView(modeOverride = null) {
    const currentWS = state.sessionState.current_workspace;
    const urls = state.sessionState.workspaces[currentWS] || [];
    const split = getSplitState(currentWS);

    if (urls.length < 2) {
        await spawnNewBlankTab();
        const updatedUrls = state.sessionState.workspaces[currentWS] || [];
        if (updatedUrls.length >= 2) {
            split.enabled = true;
            split.mode = modeOverride || 'vertical';
            split.primaryIdx = 0;
            split.secondaryIdx = 1;
            split.activePane = 'secondary';
            applySplitLayout({ forceFocus: true });
        }
        return;
    }

    if (!split.enabled) {
        split.enabled = true;
        split.mode = modeOverride || 'vertical';
        const activeLi = document.querySelector('#TabList li.selected');
        const activeIdx = activeLi ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeLi) : 0;
        split.primaryIdx = Math.max(0, activeIdx);
        split.secondaryIdx = (split.primaryIdx + 1 < urls.length) ? split.primaryIdx + 1 : (split.primaryIdx > 0 ? split.primaryIdx - 1 : 1);
        split.activePane = 'primary';
        applySplitLayout({ forceFocus: true });
    } else if (modeOverride && split.mode !== modeOverride) {
        split.mode = modeOverride;
        applySplitLayout({ forceFocus: true });
    } else {
        const targetIdx = (split.activePane === 'secondary') ? split.secondaryIdx : split.primaryIdx;
        split.enabled = false;
        applySplitLayout();
        switchTabFocus(targetIdx, { forceFocus: true });
    }
}

export function cycleSplitOrientation() {
    const currentWS = state.sessionState.current_workspace;
    const split = getSplitState(currentWS);

    if (!split.enabled) {
        toggleSplitView('vertical');
    } else if (split.mode === 'vertical') {
        split.mode = 'horizontal';
        applySplitLayout({ forceFocus: true });
    } else {
        closeSplitView();
    }
}

export function switchSplitFocus() {
    const currentWS = state.sessionState.current_workspace;
    const split = getSplitState(currentWS);
    if (!split.enabled) return;

    split.activePane = (split.activePane === 'primary') ? 'secondary' : 'primary';
    applySplitLayout({ forceFocus: true });
}

export function swapSplitPanes() {
    const currentWS = state.sessionState.current_workspace;
    const split = getSplitState(currentWS);
    if (!split.enabled) return;

    const temp = split.primaryIdx;
    split.primaryIdx = split.secondaryIdx;
    split.secondaryIdx = temp;
    applySplitLayout({ forceFocus: true });
}

export function closeSplitView() {
    const currentWS = state.sessionState.current_workspace;
    const split = getSplitState(currentWS);
    if (!split.enabled) return;

    const targetIdx = (split.activePane === 'secondary') ? split.secondaryIdx : split.primaryIdx;
    split.enabled = false;
    applySplitLayout();
    switchTabFocus(targetIdx, { forceFocus: true });
}

export function handleSplitTabSelection(targetIdx, options = {}) {
    const currentWS = state.sessionState.current_workspace;
    const split = getSplitState(currentWS);
    if (!split.enabled) return false;

    if (targetIdx === split.primaryIdx) {
        split.activePane = 'primary';
    } else if (targetIdx === split.secondaryIdx) {
        split.activePane = 'secondary';
    } else {
        if (split.activePane === 'primary') {
            split.primaryIdx = targetIdx;
        } else {
            split.secondaryIdx = targetIdx;
        }
    }

    applySplitLayout({ forceFocus: Boolean(options.forceFocus) });
    return true;
}

export function handleTabRemovalInSplit(removedIdx, options = {}) {
    const { wsName = null, skipLayout = false } = options;
    const targetWS = wsName || state.sessionState.current_workspace;
    const split = getSplitState(targetWS);
    if (!split.enabled) return;

    const urls = state.sessionState.workspaces[targetWS] || [];
    if (urls.length < 2) {
        split.enabled = false;
        if (!skipLayout && targetWS === state.sessionState.current_workspace) {
            applySplitLayout();
        }
        return;
    }

    const oldPrimary = split.primaryIdx;
    const oldSecondary = split.secondaryIdx;
    const adjPrimary = oldPrimary > removedIdx ? oldPrimary - 1 : oldPrimary;
    const adjSecondary = oldSecondary > removedIdx ? oldSecondary - 1 : oldSecondary;

    if (oldPrimary === removedIdx) {
        split.secondaryIdx = Math.max(0, Math.min(adjSecondary, urls.length - 1));
        split.primaryIdx = (split.secondaryIdx === 0) ? 1 : 0;
        split.activePane = 'secondary';
    } else if (oldSecondary === removedIdx) {
        split.primaryIdx = Math.max(0, Math.min(adjPrimary, urls.length - 1));
        split.secondaryIdx = (split.primaryIdx === 0) ? 1 : 0;
        split.activePane = 'primary';
    } else {
        split.primaryIdx = Math.max(0, Math.min(adjPrimary, urls.length - 1));
        split.secondaryIdx = Math.max(0, Math.min(adjSecondary, urls.length - 1));
    }

    if (split.primaryIdx === split.secondaryIdx) {
        split.secondaryIdx = (split.primaryIdx + 1) % urls.length;
    }

    if (!skipLayout && targetWS === state.sessionState.current_workspace) {
        applySplitLayout({ forceFocus: true });
    }
}

export async function openUrlInSplit(url) {
    if (!url) return;
    const currentWS = state.sessionState.current_workspace;
    if (!state.sessionState.workspaces[currentWS]) {
        state.sessionState.workspaces[currentWS] = [];
    }
    const split = getSplitState(currentWS);

    if (split.enabled) {
        const targetIdx = (split.activePane === 'primary') ? split.secondaryIdx : split.primaryIdx;
        state.sessionState.workspaces[currentWS][targetIdx] = url;
        scheduleSessionSave();

        const wv = state.activeViewsCache[currentWS]?.[targetIdx];
        if (wv && typeof wv.setAttribute === 'function') {
            wv.setAttribute('src', url);
        } else {
            wakeTab(currentWS, targetIdx);
        }
        applySplitLayout({ forceFocus: true });
        return;
    }

    const activeLi = document.querySelector('#TabList li.selected');
    const activeIdx = activeLi ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeLi) : 0;

    state.sessionState.workspaces[currentWS].push(url);
    scheduleSessionSave();

    const newTargetIdx = state.sessionState.workspaces[currentWS].length - 1;
    if (!state.tabSleepStates[currentWS]) state.tabSleepStates[currentWS] = [];
    state.tabSleepStates[currentWS][newTargetIdx] = null;
    if (!state.tabActivityTimestamps[currentWS]) state.tabActivityTimestamps[currentWS] = [];
    state.tabActivityTimestamps[currentWS][newTargetIdx] = Date.now();
    if (!state.tabMediaAudible[currentWS]) state.tabMediaAudible[currentWS] = [];
    state.tabMediaAudible[currentWS][newTargetIdx] = false;
    if (!state.tabPinned[currentWS]) state.tabPinned[currentWS] = [];
    state.tabPinned[currentWS][newTargetIdx] = false;

    split.enabled = true;
    split.mode = split.mode || 'vertical';
    split.primaryIdx = activeIdx;
    split.secondaryIdx = newTargetIdx;
    split.activePane = 'secondary';

    renderWorkspaceUI(newTargetIdx);
}
