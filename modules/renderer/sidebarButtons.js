// modules/renderer/sidebarButtons.js
// Canonical sidebar button catalogue, dynamic strip layout, auto-hiding bell, and overflow tracking

import { state } from '../state.js';
import { getActiveWebview } from '../utils.js';
import { attachStripButtonKeyboardNav } from './sidebarController.js';

export const SIDEBAR_BUTTON_CATALOG = [
    {
        id: 'back',
        domId: 'back-btn',
        label: 'Go Back',
        icon: 'fa-solid fa-angle-left',
        title: 'Go Back',
        defaultStrip: 'top',
        hint: 'Navigate back in active tab'
    },
    {
        id: 'forward',
        domId: 'forward-btn',
        label: 'Go Forward',
        icon: 'fa-solid fa-angle-right',
        title: 'Go Forward',
        defaultStrip: 'top',
        hint: 'Navigate forward in active tab'
    },
    {
        id: 'new-tab',
        domId: 'toggle-nav-btn',
        label: 'New Tab / Navigation',
        icon: 'fa-solid fa-plus',
        title: 'New Tab / Navigation',
        defaultStrip: 'top',
        hint: 'Open address bar or new tab'
    },
    {
        id: 'split-view',
        domId: 'split-toggle-btn',
        label: 'Toggle Split View',
        icon: 'fa-solid fa-table-columns',
        title: 'Toggle Split View (Ctrl+Shift+S)',
        defaultStrip: 'top',
        hint: 'Right-click to cycle orientation'
    },
    {
        id: 'workspaces',
        domId: 'menu-btn',
        label: 'Workspaces Dashboard',
        icon: 'fa-solid fa-bars',
        title: 'Workspaces Dashboard',
        defaultStrip: 'top',
        hint: 'Open Workspace Dashboard'
    },
    {
        id: 'pin-sidebar',
        domId: 'pin-sidebar-btn',
        label: 'Pin / Auto-Collapse Sidebar',
        icon: 'fa-solid fa-thumbtack',
        title: 'Pin / Auto-Collapse Sidebar (Ctrl+Shift+Z)',
        defaultStrip: 'bottom',
        hint: 'Pin sidebar open or auto-collapse'
    },
    {
        id: 'reader-view',
        domId: 'reader-view-btn',
        label: 'Toggle Reader View',
        icon: 'fa-solid fa-book-open',
        title: 'Toggle Reader View (F9 / e)',
        defaultStrip: 'bottom',
        hint: 'Clean article reading mode'
    },
    {
        id: 'dark-reader',
        domId: 'dark-reader-btn',
        label: 'Toggle Dark Reader',
        icon: 'fa-solid fa-circle-half-stroke',
        title: 'Toggle Dark Reader (Ctrl+D / d)',
        defaultStrip: 'bottom',
        hint: 'Per-tab dark theme filter'
    },
    {
        id: 'website-theme',
        domId: 'theme-toggle-btn',
        label: 'Website Dark/Light Theme',
        icon: 'fa-solid fa-moon',
        title: 'Toggle Website Dark/Light Theme',
        defaultStrip: 'bottom',
        hint: 'Switch preferred site colour scheme'
    },
    {
        id: 'notifications',
        domId: 'noti-toggle-btn',
        label: 'Notifications & Activity',
        icon: 'fa-regular fa-bell',
        title: 'Notifications & Activity (Ctrl+Shift+N)',
        defaultStrip: 'bottom',
        hint: 'Right-click to mute',
        autoHidesWhenRead: true
    },
    {
        id: 'preferences',
        domId: 'preferences-btn',
        label: 'Preferences & Settings',
        icon: 'fa-solid fa-gear',
        title: 'Preferences & Settings (Ctrl+H)',
        defaultStrip: 'bottom',
        hint: 'Open browser Preferences'
    },
    {
        id: 'reload',
        domId: 'reload-btn',
        label: 'Reload Active Tab',
        icon: 'fa-solid fa-rotate-right',
        title: 'Reload Active Tab (Ctrl+R / r)',
        defaultStrip: 'available',
        hint: 'Reload the current page'
    },
    {
        id: 'bookmarks',
        domId: 'bookmarks-btn',
        label: 'Bookmarks',
        icon: 'fa-regular fa-bookmark',
        title: 'Bookmarks (Ctrl+Shift+B)',
        defaultStrip: 'available',
        hint: 'Open Bookmarks & Quickmarks'
    },
    {
        id: 'history',
        domId: 'history-btn',
        label: 'History',
        icon: 'fa-solid fa-clock-rotate-left',
        title: 'History (Ctrl+Y)',
        defaultStrip: 'available',
        hint: 'Open browsing history'
    },
    {
        id: 'notes',
        domId: 'notes-btn',
        label: 'Quick Notes',
        icon: 'fa-regular fa-note-sticky',
        title: 'Quick Notes (Ctrl+N)',
        defaultStrip: 'available',
        hint: 'Open scratchpad & reminders'
    },
    {
        id: 'downloads',
        domId: 'downloads-btn',
        label: 'Downloads Shelf',
        icon: 'fa-solid fa-arrow-down',
        title: 'Downloads Shelf (Ctrl+Shift+D)',
        defaultStrip: 'available',
        hint: 'Toggle downloads bar'
    },
    {
        id: 'command-palette',
        domId: 'palette-btn',
        label: 'Command Centre',
        icon: 'fa-solid fa-terminal',
        title: 'Command Centre (Ctrl+P)',
        defaultStrip: 'available',
        hint: 'Open Command Palette'
    },
    {
        id: 'zen-mode',
        domId: 'zen-mode-btn',
        label: 'Toggle Zen Mode',
        icon: 'fa-solid fa-expand',
        title: 'Toggle Zen Mode (z)',
        defaultStrip: 'available',
        hint: 'Hide sidebar for distraction-free view'
    },
    {
        id: 'tui-mode',
        domId: 'tui-mode-btn',
        label: 'Toggle TUI Mode',
        icon: 'fa-solid fa-code',
        title: 'Toggle TUI Mode (F8)',
        defaultStrip: 'available',
        hint: 'Text-only terminal browser view'
    }
];

export const DEFAULT_SIDEBAR_BUTTONS = {
    top: ['back', 'forward', 'new-tab', 'split-view', 'workspaces'],
    bottom: ['pin-sidebar', 'reader-view', 'dark-reader', 'website-theme', 'notifications', 'preferences']
};

export const VALID_SIDEBAR_BUTTON_IDS = new Set(SIDEBAR_BUTTON_CATALOG.map((item) => item.id));

const CATALOG_BY_ID = new Map(SIDEBAR_BUTTON_CATALOG.map((item) => [item.id, item]));
const buttonElementPool = new Map();

let currentLayout = {
    top: [...DEFAULT_SIDEBAR_BUTTONS.top],
    bottom: [...DEFAULT_SIDEBAR_BUTTONS.bottom]
};
let currentUnreadCount = 0;
let sidebarResizeObserver = null;

/** Normalise a sidebar_buttons config object, filtering unknown IDs and deduplicating across strips. */
export function normaliseSidebarButtons(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {
            top: [...DEFAULT_SIDEBAR_BUTTONS.top],
            bottom: [...DEFAULT_SIDEBAR_BUTTONS.bottom]
        };
    }

    const rawTop = Array.isArray(value.top) ? value.top : DEFAULT_SIDEBAR_BUTTONS.top;
    const rawBottom = Array.isArray(value.bottom) ? value.bottom : DEFAULT_SIDEBAR_BUTTONS.bottom;
    const seen = new Set();
    const top = [];
    const bottom = [];

    for (const id of rawTop) {
        if (typeof id === 'string' && VALID_SIDEBAR_BUTTON_IDS.has(id) && !seen.has(id)) {
            seen.add(id);
            top.push(id);
        }
    }

    for (const id of rawBottom) {
        if (typeof id === 'string' && VALID_SIDEBAR_BUTTON_IDS.has(id) && !seen.has(id)) {
            seen.add(id);
            bottom.push(id);
        }
    }

    return { top, bottom };
}

/** Return a shallow clone of the active sidebar button layout. */
export function getSidebarButtonsLayout() {
    return {
        top: [...currentLayout.top],
        bottom: [...currentLayout.bottom]
    };
}

/** Return metadata for a button ID, or null if unknown. */
export function getSidebarButtonMeta(id) {
    return CATALOG_BY_ID.get(id) || null;
}

function bindExtraButtonAction(id, btn) {
    if (!btn || btn.dataset?.extraActionBound === '1') return;
    if (btn.dataset) btn.dataset.extraActionBound = '1';

    btn.addEventListener?.('click', () => {
        switch (id) {
            case 'reload':
                getActiveWebview()?.reload?.();
                break;
            case 'bookmarks':
                window.toggleBookmarksOverlay?.();
                break;
            case 'history':
                window.toggleHistoryOverlay?.();
                break;
            case 'notes':
                window.toggleNotesOverlay?.();
                break;
            case 'downloads':
                window.toggleDownloadShelf?.();
                break;
            case 'command-palette':
                window.toggleCommandPaletteView?.();
                break;
            case 'zen-mode':
                window.toggleZenMode?.();
                break;
            case 'tui-mode':
                window.toggleTuiModeOnActiveTab?.();
                break;
        }
    });
}

function getOrCreateButtonElement(id) {
    const meta = CATALOG_BY_ID.get(id);
    if (!meta || typeof document === 'undefined') return null;

    let btn = buttonElementPool.get(id) || document.getElementById(meta.domId);
    if (!btn && typeof document.createElement === 'function') {
        btn = document.createElement('button');
        btn.id = meta.domId;
        btn.className = 'nav-icon-button';
        btn.title = meta.title;
        btn.setAttribute?.('aria-label', meta.label);
        const icon = document.createElement('i');
        icon.className = meta.icon;
        btn.appendChild?.(icon);
        bindExtraButtonAction(id, btn);
    }

    if (btn) {
        buttonElementPool.set(id, btn);
        attachStripButtonKeyboardNav(btn);
    }
    return btn;
}

function isButtonVisibleInStrip(btn) {
    if (!btn) return false;
    if (btn.classList?.contains?.('noti-idle-hidden')) return false;
    if (btn.style?.display === 'none') return false;
    return true;
}

function getStripVisibleButtons(container) {
    if (!container) return [];
    const children = container.children
        ? Array.from(container.children)
        : (typeof container.querySelectorAll === 'function'
            ? Array.from(container.querySelectorAll('.nav-icon-button'))
            : []);
    return children.filter((el) => el?.classList?.contains?.('nav-icon-button') && isButtonVisibleInStrip(el));
}

function syncStripEmptyAndAnchorState() {
    if (typeof document === 'undefined') return;

    const topContainer = document.querySelector?.('.nav-action-layout');
    const bottomContainer = document.querySelector?.('.bottom-theme-layout');
    const topSlot = document.querySelector?.('.nav-strip-slot');
    const bottomSlot = document.querySelector?.('.bottom-strip-slot');

    const topVisible = getStripVisibleButtons(topContainer);
    const bottomVisible = getStripVisibleButtons(bottomContainer);

    if (topSlot?.classList) {
        topSlot.classList.toggle('strip-empty', topVisible.length === 0);
    }
    if (bottomSlot?.classList) {
        bottomSlot.classList.toggle('strip-empty', bottomVisible.length === 0);
    }

    if (bottomContainer) {
        const allBottomButtons = bottomContainer.children
            ? Array.from(bottomContainer.children)
            : [];
        allBottomButtons.forEach((btn) => {
            btn.removeAttribute?.('data-collapsed-anchor');
        });

        const pinBtn = bottomVisible.find((btn) => btn.id === 'pin-sidebar-btn');
        const anchorBtn = pinBtn || bottomVisible[0] || null;
        if (anchorBtn) {
            anchorBtn.setAttribute?.('data-collapsed-anchor', 'true');
        }
    }
}

function measureOverflowCount(container, visibleButtons) {
    if (!container || visibleButtons.length <= 1) return 0;

    const containerWidth = container.clientWidth || container.offsetWidth || 0;
    if (containerWidth > 0) {
        const btnWidth = 28;
        const gap = 6;
        const maxFull = Math.max(1, Math.floor((containerWidth + gap) / (btnWidth + gap)));
        if (visibleButtons.length <= maxFull) return 0;

        // Reserve 34px for the trailing +N pill so it never covers the last visible button
        const maxWithBadge = Math.max(1, Math.floor((containerWidth - 34 + gap) / (btnWidth + gap)));
        return Math.max(1, visibleButtons.length - maxWithBadge);
    }

    const firstTop = visibleButtons[0]?.offsetTop;
    if (typeof firstTop === 'number' && visibleButtons.some((btn) => typeof btn.offsetTop === 'number' && btn.offsetTop > 0)) {
        const wrapped = visibleButtons.filter((btn) => btn.offsetTop > firstTop + 4);
        if (wrapped.length > 0) return wrapped.length;
    }

    return 0;
}

/** Recompute single-row overflow badges (+N) for both sidebar strips. */
export function updateSidebarStripOverflowState() {
    if (typeof document === 'undefined') return;

    const pairs = [
        { slotSel: '.nav-strip-slot', layoutSel: '.nav-action-layout' },
        { slotSel: '.bottom-strip-slot', layoutSel: '.bottom-theme-layout' }
    ];

    for (const { slotSel, layoutSel } of pairs) {
        const slot = document.querySelector?.(slotSel);
        const container = document.querySelector?.(layoutSel);
        if (!slot || !container) continue;

        const visibleButtons = getStripVisibleButtons(container);
        const overflowCount = measureOverflowCount(container, visibleButtons);
        slot.classList?.toggle?.('has-overflow', overflowCount > 0);

        const badge = slot.querySelector?.('.strip-overflow-indicator');
        if (badge) {
            badge.textContent = overflowCount > 0 ? `+${overflowCount}` : '';
            badge.setAttribute?.('data-overflow-count', String(overflowCount));
        }
    }
}

/** Show or hide the sidebar notifications button based on unread notification count. */
export function syncNotificationsButtonVisibility(unreadCount) {
    currentUnreadCount = Math.max(0, Number(unreadCount) || 0);
    if (typeof document === 'undefined') return;

    const notiBtn = document.getElementById('noti-toggle-btn');
    if (notiBtn?.classList) {
        notiBtn.classList.toggle('noti-idle-hidden', currentUnreadCount === 0);
    }

    syncStripEmptyAndAnchorState();
    updateSidebarStripOverflowState();
}

function syncMountedButtonStates() {
    if (typeof document === 'undefined') return;

    const pinBtn = document.getElementById('pin-sidebar-btn');
    if (pinBtn?.classList) {
        pinBtn.classList.toggle('pin-active', document.body?.classList?.contains?.('sidebar-pinned') || false);
    }

    const prefsBtn = document.getElementById('preferences-btn');
    if (prefsBtn?.classList) {
        const active = Boolean(state.preferencesActive);
        prefsBtn.classList.toggle('active', active);
        prefsBtn.setAttribute?.('aria-expanded', active ? 'true' : 'false');
    }

    const notiBtn = document.getElementById('noti-toggle-btn');
    if (notiBtn?.classList) {
        notiBtn.classList.toggle('noti-idle-hidden', currentUnreadCount === 0);
        notiBtn.classList.toggle('has-unread', currentUnreadCount > 0);
    }
}

/** Apply a sidebar button layout to .nav-action-layout and .bottom-theme-layout. */
export function applySidebarButtonsLayout(config) {
    const normalised = normaliseSidebarButtons(config);
    currentLayout = {
        top: [...normalised.top],
        bottom: [...normalised.bottom]
    };

    if (typeof document === 'undefined') return currentLayout;

    // Pool every existing configurable button before mutating strip containers
    for (const meta of SIDEBAR_BUTTON_CATALOG) {
        const existing = buttonElementPool.get(meta.id) || document.getElementById(meta.domId);
        if (existing) {
            buttonElementPool.set(meta.id, existing);
            attachStripButtonKeyboardNav(existing);
        }
    }

    const topContainer = document.querySelector?.('.nav-action-layout');
    const bottomContainer = document.querySelector?.('.bottom-theme-layout');
    if (!topContainer || !bottomContainer) return currentLayout;

    const updateIndicator = document.getElementById('update-indicator-btn');

    // Detach all configurable buttons from both strips
    for (const meta of SIDEBAR_BUTTON_CATALOG) {
        const el = buttonElementPool.get(meta.id);
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
    }

    for (const id of currentLayout.top) {
        const btn = getOrCreateButtonElement(id);
        if (btn) topContainer.appendChild(btn);
    }

    for (const id of currentLayout.bottom) {
        const btn = getOrCreateButtonElement(id);
        if (btn) {
            if (updateIndicator && updateIndicator.parentNode === bottomContainer && typeof bottomContainer.insertBefore === 'function') {
                bottomContainer.insertBefore(btn, updateIndicator);
            } else {
                bottomContainer.appendChild(btn);
            }
        }
    }

    syncMountedButtonStates();
    syncStripEmptyAndAnchorState();
    updateSidebarStripOverflowState();
    return currentLayout;
}

/** Observe #Sidebar size changes to keep strip overflow indicators accurate. */
export function initSidebarStripOverflowObserver() {
    if (typeof document === 'undefined' || typeof ResizeObserver !== 'function') return;
    if (sidebarResizeObserver) return;

    const sidebar = document.getElementById('Sidebar');
    if (!sidebar) return;

    sidebarResizeObserver = new ResizeObserver(() => {
        updateSidebarStripOverflowState();
    });
    sidebarResizeObserver.observe(sidebar);
}
