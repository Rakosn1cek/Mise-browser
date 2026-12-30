import { state } from '../state.js';
import { focusActiveWebview, getCustomTabTitle, isBlankOrPlaceholderTitle } from '../utils.js';
import { 
    switchTabFocus, 
    jumpToTabByIndex, 
    spawnNewBlankTab, 
    handleTabRemoval,
    restoreLastClosedTab
} from '../webview.js';
import { setCustomTabTitle } from '../webview/tabOperations.js';
import { displayAddressOverlay } from '../navigation.js';
import { toggleDashboardView } from '../overlays/dashboard.js';
import { setTargetUrl, togglePassthroughMode } from '../statusBar.js';

export const defaultOverlayIds = [
    'PaletteInput', 'PaletteList', 'PreferencesOverlay',
    'BookmarksOverlay', 'BookmarkSearchInput', 'HistoryOverlay',
    'HistorySearchInput', 'NotesOverlay', 'NotesTextArea',
    'DashboardOverlay', 'ShareModalOverlay', 'PeekModalOverlay',
    'FindBarOverlay', 'DiagnosticsOverlay', 'NotificationsOverlay', 'QrModalOverlay', 'CertificateModalOverlay', 'TaskManagerOverlay', 'ReminderAlertOverlay', 'TranslationCardOverlay', 'SecurityConsoleOverlay'
];

export const SIDEBAR_WIDTH_MIN = 180;
export const SIDEBAR_WIDTH_MAX = 420;
export const SIDEBAR_WIDTH_DEFAULT = 260;

export function clampSidebarWidthForViewport(width) {
    const raw = (typeof width === 'number' && Number.isFinite(width)) ? width : SIDEBAR_WIDTH_DEFAULT;
    const viewportCap = (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0)
        ? Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, Math.floor(window.innerWidth * 0.4)))
        : SIDEBAR_WIDTH_MAX;
    return Math.max(SIDEBAR_WIDTH_MIN, Math.min(viewportCap, Math.round(raw)));
}

export function applySidebarWidth(width) {
    const clamped = clampSidebarWidthForViewport(width);
    document?.documentElement?.style?.setProperty?.('--sidebar-width', `${clamped}px`);
    return clamped;
}

export async function resetSidebarWidth() {
    const width = applySidebarWidth(SIDEBAR_WIDTH_DEFAULT);
    if (window?.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        try {
            await window.miseAPI.updateBrowserSettings({ sidebar_width: SIDEBAR_WIDTH_DEFAULT });
        } catch (e) {}
    }
    return width;
}

function setupSidebarResize() {
    const handle = document.getElementById('SidebarResizeHandle');
    const sidebar = document.getElementById('Sidebar');
    if (!handle || typeof handle.addEventListener !== 'function') return;

    let isResizing = false;
    let activePointerId = null;
    let latestWidth = SIDEBAR_WIDTH_DEFAULT;
    let temporarilyExpanded = false;

    const finishResize = (shouldPersist) => {
        if (!isResizing) return;
        isResizing = false;

        if (activePointerId !== null && typeof handle.releasePointerCapture === 'function') {
            try {
                handle.releasePointerCapture(activePointerId);
            } catch (e) {}
        }
        activePointerId = null;

        document.body?.classList?.remove?.('sidebar-resizing');
        if (temporarilyExpanded && sidebar) {
            sidebar.classList?.remove?.('expanded');
            temporarilyExpanded = false;
        }

        if (shouldPersist && window?.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
            try {
                Promise.resolve(window.miseAPI.updateBrowserSettings({ sidebar_width: latestWidth })).catch(() => {});
            } catch (e) {}
        }
    };

    handle.addEventListener('pointerdown', (e) => {
        if (typeof e.button === 'number' && e.button !== 0) return;
        e.preventDefault?.();

        isResizing = true;
        activePointerId = e.pointerId !== undefined ? e.pointerId : null;

        if (sidebar && document.body?.classList?.contains?.('sidebar-auto-collapse') && !sidebar.classList?.contains?.('expanded')) {
            sidebar.classList?.add?.('expanded');
            temporarilyExpanded = true;
        }

        document.body?.classList?.add?.('sidebar-resizing');

        if (activePointerId !== null && typeof handle.setPointerCapture === 'function') {
            try {
                handle.setPointerCapture(activePointerId);
            } catch (err) {}
        }

        if (typeof e.clientX === 'number' && Number.isFinite(e.clientX)) {
            latestWidth = applySidebarWidth(e.clientX);
        }
    });

    handle.addEventListener('pointermove', (e) => {
        if (!isResizing) return;
        if (typeof e.clientX === 'number' && Number.isFinite(e.clientX)) {
            latestWidth = applySidebarWidth(e.clientX);
        }
    });

    handle.addEventListener('pointerup', () => finishResize(true));
    handle.addEventListener('pointercancel', () => finishResize(false));
    handle.addEventListener('dblclick', (e) => {
        e.preventDefault?.();
        resetSidebarWidth();
    });
}

export function applySidebarMode(autoCollapse) {
    const body = document.body;
    const pinBtn = document.getElementById('pin-sidebar-btn');
    if (autoCollapse) {
        body.classList.remove('sidebar-pinned');
        body.classList.add('sidebar-auto-collapse');
        if (pinBtn) pinBtn.classList.remove('pin-active');
    } else {
        body.classList.remove('sidebar-auto-collapse');
        body.classList.add('sidebar-pinned');
        if (pinBtn) pinBtn.classList.add('pin-active');
        const sidebar = document.getElementById('Sidebar');
        if (sidebar) sidebar.classList.remove('expanded');
    }
}

export function toggleSidebarExpansion() {
    const sidebar = document.getElementById('Sidebar');
    if (!sidebar) return;
    sidebar.classList.toggle('expanded');
    if (sidebar.classList.contains('expanded')) {
        const selectedTab = document.querySelector('#TabList li.selected');
        if (selectedTab) selectedTab.focus();
    } else {
        focusActiveWebview();
    }
}

export async function toggleSidebarPin() {
    const isCurrentlyPinned = document.body.classList.contains('sidebar-pinned');
    const newAutoCollapse = isCurrentlyPinned;
    applySidebarMode(newAutoCollapse);
    if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        try {
            await window.miseAPI.updateBrowserSettings({ sidebar_auto_collapse: newAutoCollapse });
        } catch (e) {}
    }
}

const DEFAULT_TOP_NAV_IDS = ['back-btn', 'forward-btn', 'toggle-nav-btn', 'split-toggle-btn', 'menu-btn'];
const DEFAULT_BOTTOM_NAV_IDS = ['pin-sidebar-btn', 'reader-view-btn', 'dark-reader-btn', 'theme-toggle-btn', 'noti-toggle-btn', 'preferences-btn'];
const boundStripButtons = new WeakSet();

function isStripButtonVisible(btn) {
    if (!btn) return false;
    if (btn.classList?.contains?.('noti-idle-hidden')) return false;
    if (btn.style?.display === 'none') return false;
    return true;
}

export function getVisibleStripButtons(stripSelector, fallbackIds = []) {
    if (typeof document === 'undefined') return [];
    const queried = typeof document.querySelectorAll === 'function'
        ? Array.from(document.querySelectorAll(`${stripSelector} .nav-icon-button`)).filter(isStripButtonVisible)
        : [];
    if (queried.length > 0) return queried;
    return fallbackIds.map((id) => document.getElementById(id)).filter(isStripButtonVisible);
}

function getTabListFocusTarget() {
    return document.querySelector('#TabList li.selected') || document.querySelector('#TabList li');
}

export function attachStripButtonKeyboardNav(btn) {
    if (!btn || boundStripButtons.has(btn) || typeof btn.addEventListener !== 'function') return;
    boundStripButtons.add(btn);

    btn.addEventListener('keydown', (e) => {
        if (state.dashboardActive || state.bookmarksActive || state.paletteActive || state.preferencesActive || state.historyActive || state.notesActive || state.taskManagerActive || state.securityConsoleActive) return;

        const topBtns = getVisibleStripButtons('.nav-action-layout', DEFAULT_TOP_NAV_IDS);
        const bottomBtns = getVisibleStripButtons('.bottom-theme-layout', DEFAULT_BOTTOM_NAV_IDS);
        const inTop = topBtns.includes(btn) || Boolean(btn.closest?.('.nav-action-layout'));
        const stripBtns = inTop ? topBtns : bottomBtns;
        const idx = stripBtns.indexOf(btn);
        if (idx === -1) return;

        if (e.key === 'Escape') {
            e.preventDefault();
            const sidebar = document.getElementById('Sidebar');
            if (sidebar) sidebar.classList.remove('expanded');
            focusActiveWebview();
            return;
        }

        if (inTop) {
            if (e.key === 'ArrowRight') {
                e.preventDefault();
                stripBtns[(idx + 1) % stripBtns.length]?.focus();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                stripBtns[(idx - 1 + stripBtns.length) % stripBtns.length]?.focus();
            } else if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
                e.preventDefault();
                const tabTarget = getTabListFocusTarget();
                if (tabTarget) {
                    tabTarget.focus();
                } else if (bottomBtns.length > 0) {
                    bottomBtns[0].focus();
                }
            } else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
                e.preventDefault();
                if (bottomBtns.length > 0) {
                    bottomBtns[bottomBtns.length - 1].focus();
                } else {
                    getTabListFocusTarget()?.focus();
                }
            }
            return;
        }

        if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey && idx < stripBtns.length - 1)) {
            e.preventDefault();
            stripBtns[(idx + 1) % stripBtns.length]?.focus();
        } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey && idx > 0)) {
            e.preventDefault();
            stripBtns[(idx - 1 + stripBtns.length) % stripBtns.length]?.focus();
        } else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey && idx === 0)) {
            e.preventDefault();
            const tabTarget = getTabListFocusTarget();
            if (tabTarget) {
                tabTarget.focus();
            } else if (topBtns.length > 0) {
                topBtns[0].focus();
            }
        } else if (e.key === 'Tab' && !e.shiftKey && idx === stripBtns.length - 1) {
            e.preventDefault();
            if (topBtns.length > 0) {
                topBtns[0].focus();
            } else {
                getTabListFocusTarget()?.focus();
            }
        }
    });
}

export function focusSidebar() {
    const activeEl = document.activeElement;
    const isInsideTabList = activeEl && (activeEl.closest('#TabList') || activeEl.id === 'TabList');
    const isInsideNavAction = activeEl && activeEl.closest('.nav-action-layout');
    const isInsideBottomLayout = activeEl && activeEl.closest('.bottom-theme-layout');
    const topBtns = getVisibleStripButtons('.nav-action-layout', DEFAULT_TOP_NAV_IDS);
    const bottomBtns = getVisibleStripButtons('.bottom-theme-layout', DEFAULT_BOTTOM_NAV_IDS);
    const firstStripBtn = topBtns[0] || bottomBtns[0] || null;

    if (isInsideTabList) {
        if (firstStripBtn) firstStripBtn.focus();
    } else if (isInsideNavAction || isInsideBottomLayout) {
        const selectedTab = getTabListFocusTarget();
        if (selectedTab) selectedTab.focus();
    } else {
        const selectedTab = getTabListFocusTarget();
        if (selectedTab) {
            selectedTab.focus();
        } else if (firstStripBtn) {
            firstStripBtn.focus();
        }
    }
}

export function applyGlobalNotificationsButtonState(enabled) {
    const isEnabled = enabled !== false;
    state.globalNotificationsEnabled = isEnabled;
    const notiBtn = document.getElementById('noti-toggle-btn');
    if (!notiBtn) return;
    if (isEnabled) {
        notiBtn.innerHTML = '<i class="fa-regular fa-bell"></i>';
        notiBtn.title = 'Notifications & Activity (Ctrl+Shift+N) | Right-click to mute';
    } else {
        notiBtn.innerHTML = '<i class="fa-solid fa-bell-slash"></i>';
        notiBtn.title = 'Notifications Muted | Right-click to unmute';
    }
}

export function setupSidebarListeners(overlayIds = defaultOverlayIds) {
    setupSidebarResize();
    const pinSidebarBtn = document.getElementById('pin-sidebar-btn');
    if (pinSidebarBtn) {
        pinSidebarBtn.onclick = () => toggleSidebarPin();
    }

    const topNavBtns = getVisibleStripButtons('.nav-action-layout', DEFAULT_TOP_NAV_IDS);
    const bottomNavBtns = getVisibleStripButtons('.bottom-theme-layout', DEFAULT_BOTTOM_NAV_IDS);
    [...topNavBtns, ...bottomNavBtns].forEach((btn) => attachStripButtonKeyboardNav(btn));

    const tabListContainer = document.getElementById('TabList');
    if (tabListContainer) {
        tabListContainer.addEventListener('keydown', (e) => {
            if (e.target && typeof e.target.closest === 'function' && e.target.closest('.tab-rename-input')) return;
            if (state.dashboardActive || state.bookmarksActive || state.paletteActive || state.preferencesActive || state.historyActive || state.notesActive || state.taskManagerActive || state.securityConsoleActive) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                const sidebar = document.getElementById('Sidebar');
                if (sidebar) sidebar.classList.remove('expanded');
                focusActiveWebview();
                return;
            }

            if (e.key === 'Tab') {
                e.preventDefault();
                const topBtns = getVisibleStripButtons('.nav-action-layout', DEFAULT_TOP_NAV_IDS);
                const bottomBtns = getVisibleStripButtons('.bottom-theme-layout', DEFAULT_BOTTOM_NAV_IDS);
                if (e.shiftKey) {
                    (topBtns[0] || bottomBtns[0])?.focus();
                } else {
                    (bottomBtns[0] || topBtns[0])?.focus();
                }
                return;
            }

            const tabItems = Array.from(document.querySelectorAll('#TabList li'));
            const activeListItem = document.querySelector('#TabList li.selected');
            const focusedListItem = document.activeElement ? document.activeElement.closest('#TabList li') : null;
            let currentIdx = tabItems.indexOf(focusedListItem || activeListItem);
            if (currentIdx === -1) currentIdx = 0;

            if (e.key === 'ArrowDown' || e.key === 'j') {
                e.preventDefault();
                if (currentIdx < tabItems.length - 1) {
                    currentIdx++;
                    tabItems.forEach((item, idx) => item.setAttribute('tabindex', idx === currentIdx ? '0' : '-1'));
                    tabItems[currentIdx].focus();
                } else {
                    const bottomBtns = getVisibleStripButtons('.bottom-theme-layout', DEFAULT_BOTTOM_NAV_IDS);
                    const topBtns = getVisibleStripButtons('.nav-action-layout', DEFAULT_TOP_NAV_IDS);
                    (bottomBtns[0] || topBtns[0])?.focus();
                }
            } else if (e.key === 'ArrowUp' || e.key === 'k') {
                e.preventDefault();
                if (currentIdx > 0) {
                    currentIdx--;
                    tabItems.forEach((item, idx) => item.setAttribute('tabindex', idx === currentIdx ? '0' : '-1'));
                    tabItems[currentIdx].focus();
                } else {
                    const topBtns = getVisibleStripButtons('.nav-action-layout', DEFAULT_TOP_NAV_IDS);
                    const bottomBtns = getVisibleStripButtons('.bottom-theme-layout', DEFAULT_BOTTOM_NAV_IDS);
                    (topBtns[0] || bottomBtns[0])?.focus();
                }
            } else if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                const targetIdx = focusedListItem ? tabItems.indexOf(focusedListItem) : currentIdx;
                if (targetIdx !== -1) {
                    if (state.dashboardActive && typeof window.toggleDashboardView === 'function') {
                        window.toggleDashboardView();
                    }
                    switchTabFocus(targetIdx);
                }
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                const topBtns = getVisibleStripButtons('.nav-action-layout', DEFAULT_TOP_NAV_IDS);
                const bottomBtns = getVisibleStripButtons('.bottom-theme-layout', DEFAULT_BOTTOM_NAV_IDS);
                (topBtns[0] || bottomBtns[0])?.focus();
            } else if (e.key === 'ArrowRight' || e.key === 'l') {
                e.preventDefault();
                const targetIdx = focusedListItem ? tabItems.indexOf(focusedListItem) : currentIdx;
                if (targetIdx !== -1) {
                    switchTabFocus(targetIdx, { forceFocus: true });
                }
                focusActiveWebview();
            } else if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
                e.preventDefault();
                const num = parseInt(e.key, 10);
                jumpToTabByIndex(num);
                const updatedItems = Array.from(document.querySelectorAll('#TabList li'));
                const targetIdx = Math.min(num - 1, updatedItems.length - 1);
                if (targetIdx >= 0 && updatedItems[targetIdx]) {
                    updatedItems.forEach((item, idx) => item.setAttribute('tabindex', idx === targetIdx ? '0' : '-1'));
                    updatedItems[targetIdx].focus();
                }
            } else if (e.key === 'F2' || (e.key === 'R' && !e.ctrlKey && !e.altKey && !e.metaKey)) {
                e.preventDefault();
                renameActiveTab();
            } else if (e.key === 't') {
                e.preventDefault();
                spawnNewBlankTab();
            } else if (e.key === 'x') {
                e.preventDefault();
                const targetIdx = focusedListItem ? tabItems.indexOf(focusedListItem) : currentIdx;
                handleTabRemoval(targetIdx !== -1 ? targetIdx : undefined);
            } else if (e.key === 'u') {
                e.preventDefault();
                restoreLastClosedTab();
            } else if (e.key === 'o') {
                e.preventDefault();
                displayAddressOverlay();
            } else if (e.key === 'w') {
                e.preventDefault();
                toggleDashboardView();
            } else if (e.key === 'y') {
                e.preventDefault();
                const targetIdx = focusedListItem ? tabItems.indexOf(focusedListItem) : currentIdx;
                const currentWS = state.sessionState.current_workspace;
                const urls = state.sessionState.workspaces[currentWS] || [];
                const activeUrl = urls[targetIdx] || '';
                if (activeUrl) {
                    navigator.clipboard.writeText(activeUrl).catch(() => {});
                    setTargetUrl(`Yanked URL to clipboard: ${activeUrl}`, 2500);
                }
            } else if (e.key === 'z' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
                e.preventDefault();
                if (typeof window.toggleZenMode === 'function') {
                    window.toggleZenMode();
                }
            }
        });
    }

    window.addEventListener('keydown', (e) => {
        if (e.shiftKey && e.key === 'Escape') {
            e.preventDefault();
            togglePassthroughMode();
        }
    });

    const sidebar = document.getElementById('Sidebar');
    if (sidebar) {
        sidebar.addEventListener('focusout', (e) => {
            if (e.target && typeof e.target.closest === 'function' && e.target.closest('#SidebarAddressBarSlot')) {
                return;
            }
            if (e.relatedTarget && e.relatedTarget.id === 'WideAddressBar') {
                return;
            }
            if (e.relatedTarget && !sidebar.contains(e.relatedTarget)) {
                if (state.dashboardActive || state.paletteActive || state.preferencesActive || state.bookmarksActive || state.historyActive || state.notesActive || state.diagnosticsActive || state.taskManagerActive || state.securityConsoleActive) return;

                for (const id of overlayIds) {
                    const el = document.getElementById(id);
                    if (el && (e.relatedTarget === el || el.contains(e.relatedTarget))) return;
                }

                if (window.miseAllowWebviewFocus) {
                    window.miseAllowWebviewFocus = false;
                    return;
                }
                e.preventDefault();
                const selectedTab = document.querySelector('#TabList li.selected');
                if (selectedTab) selectedTab.focus();
            }
        });
    }

    const notiBtn = document.getElementById('noti-toggle-btn');
    if (notiBtn) {
        notiBtn.addEventListener('click', () => {
            if (typeof window.toggleNotificationsOverlay === 'function') {
                window.toggleNotificationsOverlay();
            }
        });
        notiBtn.addEventListener('contextmenu', async (e) => {
            e.preventDefault();
            const isMuted = !!notiBtn.querySelector('.fa-bell-slash');
            const targetState = isMuted;
            let nextState = targetState;

            if (window.miseAPI && typeof window.miseAPI.toggleGlobalNotifications === 'function') {
                nextState = await window.miseAPI.toggleGlobalNotifications(targetState);
            }
            applyGlobalNotificationsButtonState(nextState);
        });
        if (window.miseAPI && typeof window.miseAPI.getGlobalNotificationsState === 'function') {
            Promise.resolve(window.miseAPI.getGlobalNotificationsState())
                .then((enabled) => applyGlobalNotificationsButtonState(enabled))
                .catch(() => {});
        }
    }

    const prefsBtn = document.getElementById('preferences-btn');
    if (prefsBtn) {
        prefsBtn.addEventListener('click', () => {
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
        });
    }

    if (tabListContainer) {
        tabListContainer.addEventListener('dblclick', (e) => {
            if (e.target && typeof e.target.closest === 'function' && e.target.closest('.tab-title')) {
                e.preventDefault();
                renameActiveTab();
            }
        });

        tabListContainer.addEventListener('contextmenu', (e) => {
            const li = e.target && typeof e.target.closest === 'function' ? e.target.closest('#TabList li') : null;
            if (!li) return;
            e.preventDefault();
            const items = Array.from(document.querySelectorAll('#TabList li'));
            const idx = items.indexOf(li);
            if (idx >= 0) {
                openTabContextMenu(idx, e.clientX || 0, e.clientY || 0);
            }
        });
    }
}

let tabContextMenuCleanup = null;

export function closeTabContextMenu() {
    if (typeof tabContextMenuCleanup === 'function') {
        tabContextMenuCleanup();
        tabContextMenuCleanup = null;
    }
    if (typeof document === 'undefined') return;
    const existing = document.getElementById('TabContextMenu');
    if (existing && typeof existing.remove === 'function') {
        existing.remove();
    }
}

export function renameActiveTab() {
    if (typeof document === 'undefined') return false;
    closeTabContextMenu();

    const tabItems = Array.from(document.querySelectorAll('#TabList li'));
    const activeLi = document.querySelector('#TabList li.selected');
    const idx = activeLi ? tabItems.indexOf(activeLi) : -1;
    if (idx < 0 || !activeLi) return false;

    const existingInput = activeLi.querySelector('.tab-rename-input');
    if (existingInput) {
        existingInput.focus?.();
        existingInput.select?.();
        return true;
    }

    const titleSpan = activeLi.querySelector('.tab-title');
    if (!titleSpan) return false;

    const sidebar = document.getElementById('Sidebar');
    let temporarilyExpanded = false;
    if (sidebar && document.body?.classList?.contains?.('sidebar-auto-collapse') && !sidebar.classList?.contains?.('expanded')) {
        sidebar.classList?.add?.('expanded');
        temporarilyExpanded = true;
    }

    const currentWS = state.sessionState.current_workspace;
    const custom = getCustomTabTitle(currentWS, idx);
    const cached = state.activeTitlesCache?.[currentWS]?.[idx];
    const initialVal = custom || (!isBlankOrPlaceholderTitle(cached) ? cached : (titleSpan.textContent || ''));

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'tab-rename-input';
    input.maxLength = 120;
    input.value = initialVal;
    input.placeholder = 'Leave blank to reset';
    input.setAttribute('aria-label', 'Rename tab');

    let finished = false;
    const finish = (commit) => {
        if (finished) return;
        finished = true;
        if (input.parentNode === activeLi && typeof activeLi.replaceChild === 'function') {
            activeLi.replaceChild(titleSpan, input);
        }
        if (commit) {
            setCustomTabTitle(currentWS, idx, input.value);
        }
        if (temporarilyExpanded && sidebar) {
            sidebar.classList?.remove?.('expanded');
        }
        activeLi.focus?.();
    };

    const stopBubble = (ev) => ev.stopPropagation?.();
    input.addEventListener('click', stopBubble);
    input.addEventListener('mousedown', stopBubble);
    input.addEventListener('dblclick', stopBubble);
    input.addEventListener('keydown', (ie) => {
        ie.stopPropagation?.();
        if (ie.key === 'Enter') {
            ie.preventDefault?.();
            finish(true);
        } else if (ie.key === 'Escape') {
            ie.preventDefault?.();
            finish(false);
        }
    });
    input.addEventListener('blur', () => finish(true));

    activeLi.replaceChild(input, titleSpan);
    input.focus?.();
    input.select?.();
    return true;
}

export function resetActiveTabName() {
    if (typeof document === 'undefined') return false;
    const tabItems = Array.from(document.querySelectorAll('#TabList li'));
    const activeLi = document.querySelector('#TabList li.selected');
    const idx = activeLi ? tabItems.indexOf(activeLi) : -1;
    if (idx < 0) return false;
    setCustomTabTitle(state.sessionState.current_workspace, idx, '');
    setTargetUrl('Tab name reset to default', 2000);
    return true;
}

export function openTabContextMenu(tabIdx, clientX = 0, clientY = 0) {
    if (typeof document === 'undefined' || !document.body) return null;
    closeTabContextMenu();

    const currentWS = state.sessionState.current_workspace;
    const urls = state.sessionState.workspaces?.[currentWS] || [];
    if (!Number.isInteger(tabIdx) || tabIdx < 0 || tabIdx >= urls.length) return null;

    const menu = document.createElement('div');
    menu.id = 'TabContextMenu';
    menu.className = 'tab-context-menu';
    menu.setAttribute('role', 'menu');

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'tab-context-menu-item';
    renameBtn.setAttribute('role', 'menuitem');
    renameBtn.textContent = 'Rename Tab';
    renameBtn.addEventListener('click', (e) => {
        e.stopPropagation?.();
        closeTabContextMenu();
        const tabItems = Array.from(document.querySelectorAll('#TabList li'));
        const activeLi = document.querySelector('#TabList li.selected');
        const activeIdx = activeLi ? tabItems.indexOf(activeLi) : -1;
        if (tabIdx !== activeIdx) {
            switchTabFocus(tabIdx);
        }
        renameActiveTab();
    });
    menu.appendChild(renameBtn);

    if (getCustomTabTitle(currentWS, tabIdx)) {
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'tab-context-menu-item';
        resetBtn.setAttribute('role', 'menuitem');
        resetBtn.textContent = 'Reset Tab Name';
        resetBtn.addEventListener('click', (e) => {
            e.stopPropagation?.();
            closeTabContextMenu();
            setCustomTabTitle(currentWS, tabIdx, '');
            setTargetUrl('Tab name reset to default', 2000);
        });
        menu.appendChild(resetBtn);
    }

    const viewportW = (typeof window !== 'undefined' && typeof window.innerWidth === 'number') ? window.innerWidth : 1024;
    const viewportH = (typeof window !== 'undefined' && typeof window.innerHeight === 'number') ? window.innerHeight : 768;
    const clampedX = Math.max(8, Math.min(Number(clientX) || 0, Math.max(8, viewportW - 180)));
    const clampedY = Math.max(8, Math.min(Number(clientY) || 0, Math.max(8, viewportH - 96)));
    menu.style.left = `${clampedX}px`;
    menu.style.top = `${clampedY}px`;
    document.body.appendChild(menu);

    const onMouseDown = (ev) => {
        if (!menu.contains?.(ev.target)) {
            closeTabContextMenu();
        }
    };
    const onKeyDown = (ev) => {
        if (ev.key === 'Escape') {
            ev.preventDefault?.();
            closeTabContextMenu();
        }
    };
    const onScrollOrBlur = () => closeTabContextMenu();

    const tabList = document.getElementById('TabList');
    document.addEventListener?.('mousedown', onMouseDown);
    document.addEventListener?.('keydown', onKeyDown);
    tabList?.addEventListener?.('scroll', onScrollOrBlur);
    if (typeof window !== 'undefined') {
        window.addEventListener?.('blur', onScrollOrBlur);
    }

    tabContextMenuCleanup = () => {
        document.removeEventListener?.('mousedown', onMouseDown);
        document.removeEventListener?.('keydown', onKeyDown);
        tabList?.removeEventListener?.('scroll', onScrollOrBlur);
        if (typeof window !== 'undefined') {
            window.removeEventListener?.('blur', onScrollOrBlur);
        }
    };

    return menu;
}
