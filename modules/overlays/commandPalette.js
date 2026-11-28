import { state } from '../state.js';
import { focusActiveWebview, getActiveWebview, isTargetScript, isDarkMode, escapeHtml, showNotificationToast, prepareTerminalCommand } from '../utils.js';
import { setTargetUrl } from '../statusBar.js';
import { renderWorkspaceUI, switchTabFocus, spawnTabWithUrl, spawnNewBlankTab, handleTabRemoval, hibernateInactiveTabs, wakeAllTabsInWorkspace } from '../webview.js';
import { toggleBookmarksOverlay, promptQuickmark, addCurrentPageToBookmarks } from './bookmarks.js';
import { syncVisualSettingsInputs, setupVisualSettingsListeners } from '../theme.js';
import { renderSearchAliasesUI } from './searchEngine.js';
import { ensureOverlayMounted } from '../templateLoader.js';
import { openTransientShareModal } from './shareModal.js';

function returnFocusToWebview() {
    const shareModal = document.getElementById('ShareModalOverlay');
    if (shareModal && shareModal.style.display === 'flex') {
        return;
    }
    const qrModal = document.getElementById('QrModalOverlay');
    if ((qrModal && qrModal.style.display === 'flex') || state.qrModalActive) {
        return;
    }
    const certModal = document.getElementById('CertificateModalOverlay');
    if ((certModal && certModal.style.display === 'flex') || state.certificateModalActive) {
        return;
    }
    if (state.paletteActive || state.dashboardActive || state.preferencesActive || state.historyActive || state.notesActive || state.bookmarksActive || state.diagnosticsActive || state.notificationsActive || state.taskManagerActive) {
        return;
    }
    window.miseAllowWebviewFocus = true;
    focusActiveWebview();
}

function formatThreatRelativeTime(updatedAt) {
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return '';
    const diffSec = Math.round((updatedAt - Date.now()) / 1000);
    const rtf = new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' });
    if (Math.abs(diffSec) < 60) return rtf.format(diffSec, 'second');
    const diffMin = Math.round(diffSec / 60);
    if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute');
    const diffHours = Math.round(diffMin / 60);
    if (Math.abs(diffHours) < 24) return rtf.format(diffHours, 'hour');
    return rtf.format(Math.round(diffHours / 24), 'day');
}

async function updateThreatProtectionNote(enabled) {
    const note = document.getElementById('setting-threat-protection-note');
    if (!note) return;
    if (!enabled) {
        note.textContent = '';
        note.classList.remove('visible');
        return;
    }
    if (!window.miseAPI || typeof window.miseAPI.getThreatShieldStatus !== 'function') return;
    try {
        const status = await window.miseAPI.getThreatShieldStatus();
        if (status && status.ready) {
            const rel = formatThreatRelativeTime(status.updatedAt);
            const count = typeof status.ruleCount === 'number' ? status.ruleCount.toLocaleString('en-GB') : '0';
            note.textContent = rel ? `Updated ${rel}, ${count} threat rules` : `${count} threat rules`;
        } else {
            note.textContent = 'Downloading threat feed...';
        }
        note.classList.add('visible');
    } catch (_) {
        note.textContent = '';
        note.classList.remove('visible');
    }
}

export function normalizeEmailHandler(handler) {
    if (!handler || typeof handler !== 'string') return 'system';
    if (handler === 'system') return 'system';
    try {
        const parsed = new URL(handler);
        const host = parsed.hostname.toLowerCase();
        if (host === 'mail.google.com') {
            if (parsed.hash.includes('compose') || parsed.searchParams.get('view') !== 'cm') {
                return 'https://mail.google.com/mail/?view=cm&fs=1&to=%t&su=%s&body=%b';
            }
        } else if (host === 'mail.zoho.eu') {
            if (parsed.searchParams.get('originalMode') === 'compose' || (!parsed.searchParams.has('ct') && !handler.includes('%m'))) {
                return 'https://mail.zoho.eu/zm/comp.do?ct=%m';
            }
        } else if (host === 'mail.zoho.com') {
            if (parsed.searchParams.get('originalMode') === 'compose' || (!parsed.searchParams.has('ct') && !handler.includes('%m'))) {
                return 'https://mail.zoho.com/zm/comp.do?ct=%m';
            }
        }
    } catch (_) {
        return handler;
    }
    return handler;
}

export function buildEmailComposeUrl(template, { to = '', subject = '', body = '' } = {}) {
    if (!template || template === 'system') return null;

    let url = normalizeEmailHandler(template);
    const encTo = encodeURIComponent(to);
    const encSubject = encodeURIComponent(subject);
    const encBody = encodeURIComponent(body);

    const rawMailto = `mailto:${to}${subject || body ? '?' : ''}${subject ? `subject=${encSubject}` : ''}${subject && body ? '&' : ''}${body ? `body=${encBody}` : ''}`;
    const encMailto = encodeURIComponent(rawMailto);

    if (url.includes('%m')) {
        url = url.replace(/%m/g, encMailto);
    }

    if (url.includes('%t')) {
        url = url.replace(/%t/g, encTo);
    } else if (url.includes('%to')) {
        url = url.replace(/%to/g, encTo);
    } else if (to && !url.includes(encTo)) {
        if (url.includes('&subject=')) {
            url = url.replace('&subject=', `&to=${encTo}&subject=`);
        } else if (url.includes('?subject=')) {
            url = url.replace('?subject=', `?to=${encTo}&subject=`);
        } else if (url.includes('&su=')) {
            url = url.replace('&su=', `&to=${encTo}&su=`);
        } else if (url.includes('?su=')) {
            url = url.replace('?su=', `?to=${encTo}&su=`);
        }
    }

    if (url.includes('%s')) {
        url = url.replace(/%s/g, encSubject);
    }

    if (url.includes('%b')) {
        url = url.replace(/%b/g, encBody);
    }

    return url;
}

export async function launchEmailComposer({
    to = 'rakosn1cek@zohomail.eu',
    subject = '[Mise Browser Feedback]',
    body = null
} = {}) {
    let appVer = '1.6.0';
    try {
        if (window.miseAPI && typeof window.miseAPI.getAppVersion === 'function') {
            const v = await window.miseAPI.getAppVersion();
            if (v) appVer = (typeof v === 'object' && v.version) ? v.version : String(v);
        }
    } catch (e) {
        appVer = '1.6.0';
    }
    if (!body) {
        body = `Hi,\n\nHere is my feedback for Mise Browser:\n\n\nEnvironment:\n- Window Manager / Desktop: \n- Mise Version: ${appVer}\n`;
    }

    let cfg = {};
    try {
        if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
            cfg = (await window.miseAPI.getBrowserSettings()) || {};
        }
    } catch (e) {
        cfg = {};
    }

    const handler = cfg.email_handler || 'system';
    const encSubject = encodeURIComponent(subject);
    const encBody = encodeURIComponent(body);

    if (handler && handler !== 'system') {
        const composeUrl = buildEmailComposeUrl(handler, { to, subject, body });
        if (composeUrl) {
            openTransientShareModal(composeUrl);
            return;
        }
    }

    const mailtoUrl = `mailto:${to}?subject=${encSubject}&body=${encBody}`;
    let opened = false;
    if (window.miseAPI && typeof window.miseAPI.openExternal === 'function') {
        try {
            opened = await window.miseAPI.openExternal(mailtoUrl);
        } catch (e) {
            opened = false;
        }
    }

    if (!opened) {
        const composeUrl = buildEmailComposeUrl(
            'https://mail.google.com/mail/?view=cm&fs=1&to=%t&su=%s&body=%b',
            { to, subject, body }
        );
        openTransientShareModal(composeUrl);
    }
}

export const COMMAND_DEFINITIONS = [
    // Tabs & Navigation
    {
        id: 'spawn-tab',
        title: 'New Blank Tab',
        desc: 'Open a fresh DuckDuckGo tab in active workspace',
        details: 'Creates an isolated Electron webview instance inside the current workspace, initialising with the default search engine whilst respecting your memory configuration.',
        tip: 'Use Ctrl+T to spawn tabs rapidly without touching the mouse.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-plus',
        actionId: 'spawn-tab',
        shortcut: 'Ctrl+T',
        keywords: ['tab', 'open', 'new', 'create', 'blank'],
        action: () => spawnNewBlankTab()
    },
    {
        id: 'toggle-address',
        title: 'Focus Status Bar Address Bar',
        desc: 'Focus centered status bar address bar for URL entry and search engine aliases',
        details: 'Focuses the centered status bar address bar supporting direct URL routing, upward query auto-completion, and bang search engine aliases such as !w for Wikipedia.',
        tip: 'Type ! to browse active search aliases or paste raw URLs to navigate instantly.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-compass',
        actionId: 'toggle-address',
        shortcut: 'Ctrl+L',
        keywords: ['url', 'address', 'search', 'goto', 'navigate', 'location'],
        action: () => window.displayAddressOverlay && window.displayAddressOverlay()
    },
    {
        id: 'toggle-history',
        title: 'Toggle Actionable History',
        desc: 'Search, filter by domain, or purge browsing history records',
        details: 'Opens the searchable history ledger stored locally in history.json, featuring instant filtering, single-entry deletion, and full history purging.',
        tip: 'Filter by specific domains to audit past navigation or clear privacy-sensitive sessions.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-clock-rotate-left',
        actionId: 'toggle-history',
        shortcut: 'Ctrl+Shift+H',
        keywords: ['history', 'recent', 'visited', 'log', 'purge'],
        action: () => window.toggleHistoryOverlay && window.toggleHistoryOverlay()
    },
    {
        id: 'toggle-status-bar',
        title: 'Toggle Status & Mode Bar',
        desc: 'Show or hide the bottom status bar displaying mode, target URL, and TLS state',
        details: 'Toggles the 22px footer status bar across the bottom of the content area. Displays real-time link hover targets, TLS encryption state, active container partition, and modal state.',
        tip: 'Press Ctrl+/ to toggle the status bar on or off at any time.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-window-minimize',
        actionId: 'toggle-status-bar',
        shortcut: 'Ctrl+/',
        keywords: ['status', 'mode', 'bar', 'footer', 'url preview', 'toggle', 'bottom'],
        action: () => window.toggleStatusBar && window.toggleStatusBar()
    },
    {
        id: 'zoom-in',
        title: 'Zoom In',
        desc: 'Enlarge active webview content zoom level',
        details: 'Increases the zoom factor of the currently active tab up to a maximum of 500 percent.',
        tip: 'Use Ctrl+= or Ctrl+WheelUp to zoom in quickly.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-magnifying-glass-plus',
        actionId: 'zoom-in',
        shortcut: 'Ctrl+=',
        keywords: ['zoom', 'in', 'enlarge', 'magnify', 'scale', 'bigger', 'text'],
        action: () => window.zoomInActiveTab && window.zoomInActiveTab()
    },
    {
        id: 'zoom-out',
        title: 'Zoom Out',
        desc: 'Reduce active webview content zoom level',
        details: 'Decreases the zoom factor of the currently active tab down to a minimum of 25 percent.',
        tip: 'Use Ctrl+- or Ctrl+WheelDown to zoom out quickly.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-magnifying-glass-minus',
        actionId: 'zoom-out',
        shortcut: 'Ctrl+-',
        keywords: ['zoom', 'out', 'reduce', 'shrink', 'scale', 'smaller', 'text'],
        action: () => window.zoomOutActiveTab && window.zoomOutActiveTab()
    },
    {
        id: 'zoom-reset',
        title: 'Reset Zoom (100%)',
        desc: 'Reset active webview content zoom level to 100 percent',
        details: 'Resets the zoom factor of the currently active tab back to the default 100 percent scale.',
        tip: 'Press Ctrl+0 to quickly reset zoom to default.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-magnifying-glass',
        actionId: 'zoom-reset',
        shortcut: 'Ctrl+0',
        keywords: ['zoom', 'reset', 'default', '100%', 'scale', 'normal'],
        action: () => window.zoomResetActiveTab && window.zoomResetActiveTab()
    },
    {
        id: 'trigger-hints',
        title: 'Toggle Link Hints Overlay',
        desc: 'Display letter tags over clickable links for mouse-free browsing',
        details: 'Injects minimal letter tags over all actionable elements, hyperlinks, and inputs in the viewport to enable rapid keyboard-only navigation.',
        tip: 'Press Ctrl+F, type the two-letter tag visible over any link, and follow it immediately.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-keyboard',
        actionId: 'trigger-hints',
        shortcut: 'Ctrl+F',
        keywords: ['hints', 'click', 'links', 'letters', 'vim', 'keyboard'],
        action: () => window.triggerLinkHints && window.triggerLinkHints()
    },
    {
        id: 'trigger-glance',
        title: 'Ephemeral Tab Peek (Glance) Hints',
        desc: 'Display letter tags to preview links in a transient modal without adding tabs',
        details: 'Generates letter tags over links in the active page. Typing a tag spawns a transient preview modal over the active tab that can be dismissed instantly with Escape or promoted to a permanent tab with Open in Tab.',
        tip: 'Press Ctrl+G or type gh in Normal mode, or Shift+Click any link.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-eye',
        actionId: 'trigger-glance',
        shortcut: 'Ctrl+G',
        keywords: ['glance', 'peek', 'preview', 'modal', 'ephemeral', 'hints', 'links', 'gh'],
        action: () => window.triggerGlanceHints && window.triggerGlanceHints()
    },
    {
        id: 'toggle-find',
        title: 'Find In Page',
        desc: 'Search for text matches within the current active webpage',
        details: 'Invokes the in-page search engine across the active webview frame, highlighting all occurrences with instant keyboard cycling.',
        tip: 'Press Ctrl+Shift+F or / to open in-page search. Use n and N in normal mode to cycle matches.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-magnifying-glass',
        actionId: 'toggle-find',
        shortcut: 'Ctrl+Shift+F',
        keywords: ['find', 'search', 'page', 'text', 'lookup'],
        action: () => window.toggleInPageSearch && window.toggleInPageSearch()
    },
    {
        id: 'find-next',
        title: 'Find Next Match',
        desc: 'Jump forward to the next in-page search match',
        details: 'Navigates to the next occurrence of the active search query on the current page.',
        tip: 'Press n in normal mode or Enter in the find bar to jump to the next match.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-chevron-down',
        actionId: 'find-next',
        shortcut: ['n'],
        keywords: ['find', 'next', 'search', 'match', 'forward'],
        action: () => window.findInPageNext && window.findInPageNext()
    },
    {
        id: 'find-previous',
        title: 'Find Previous Match',
        desc: 'Jump backward to the previous in-page search match',
        details: 'Navigates to the previous occurrence of the active search query on the current page.',
        tip: 'Press N in normal mode or Shift+Enter in the find bar to jump to the previous match.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-chevron-up',
        actionId: 'find-previous',
        shortcut: ['N'],
        keywords: ['find', 'previous', 'search', 'match', 'backward', 'prev'],
        action: () => window.findInPagePrevious && window.findInPagePrevious()
    },
    {
        id: 'reload-active-tab',
        title: 'Reload Active Tab',
        desc: 'Refresh the current webpage document and user assets',
        details: 'Forces the active webview renderer to re-fetch the current URL whilst preserving your workspace tab state and session cache.',
        tip: 'Press Ctrl+R or r in normal mode to refresh web pages.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-arrows-rotate',
        actionId: 'reload-active-tab',
        shortcut: 'Ctrl+R',
        keywords: ['reload', 'refresh', 'page', 'update'],
        action: () => {
            const wv = getActiveWebview();
            if (wv) wv.reload();
        }
    },
    {
        id: 'remove-tab',
        title: 'Close Current Tab',
        desc: 'Tear down active webview and focus the adjacent tab',
        details: 'Safely disposes of the active webview frame, releasing allocated V8 heap memory and re-focusing the nearest remaining tab.',
        tip: 'Use Ctrl+X to prune completed tasks from your workspace.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-xmark',
        actionId: 'remove-tab',
        shortcut: 'Ctrl+X',
        keywords: ['close', 'remove', 'delete', 'tab', 'exit'],
        action: () => handleTabRemoval()
    },
    {
        id: 'toggle-pin-tab',
        title: 'Pin / Unpin Active Tab',
        desc: 'Pin essential tab to the top of workspace or unpin it',
        details: 'Pinned tabs stay anchored at the top of the tab list, are protected from accidental closure, and are exempted from automatic memory hibernation.',
        tip: 'Use F4 or p in normal mode to toggle pin status on the current tab.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-thumbtack',
        actionId: 'toggle-pin-tab',
        shortcut: 'F4',
        keywords: ['pin', 'unpin', 'sticky', 'essential', 'lock', 'tab'],
        action: () => window.togglePinActiveTab && window.togglePinActiveTab()
    },
    {
        id: 'mute-tab',
        title: 'Mute / Unmute Active Tab',
        desc: 'Toggle audio output for the active tab without pausing media',
        details: 'Instructs the underlying Chromium audio mixer to mute all web audio and video playback streams for the current webview instance.',
        tip: 'Silence noisy background tabs without losing your playback position.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-volume-xmark',
        keywords: ['audio', 'sound', 'mute', 'silence', 'volume'],
        action: () => {
            const currentWS = state.sessionState.current_workspace;
            const activeListItem = document.querySelector('#TabList li.selected');
            if (!activeListItem) return;
            const currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
            const activeWv = state.activeViewsCache[currentWS]?.[currentIdx];
            if (activeWv) activeWv.setAudioMuted(!activeWv.isAudioMuted());
        }
    },
    {
        id: 'reset-zoom',
        title: 'Reset Tab Zoom Level',
        desc: 'Restore webpage zoom magnification back to 100% default',
        details: 'Resets the webview viewport zoom factor to unity (0 level), clearing custom page scalings applied via trackpad or shortcuts.',
        tip: 'Quickly recover standard layout proportions if a page was accidentally zoomed.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-magnifying-glass-arrows-rotate',
        keywords: ['zoom', 'scale', 'magnify', 'size', '100%'],
        action: () => {
            const currentWS = state.sessionState.current_workspace;
            const activeListItem = document.querySelector('#TabList li.selected');
            if (!activeListItem) return;
            const currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
            const activeWv = state.activeViewsCache[currentWS]?.[currentIdx];
            if (activeWv) activeWv.setZoomLevel(0);
        }
    },
    {
        id: 'focus-sidebar',
        title: 'Focus Sidebar Tab List',
        desc: 'Move keyboard focus directly into vertical tabs list',
        details: 'Shifts keyboard focus to the vertical tab sidebar, enabling arrow-key navigation, tab selection, and workspace switching.',
        tip: 'Press s in NORMAL mode or Ctrl+Tab then Down arrow to browse tabs hands-free.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-bars',
        actionId: 'focus-sidebar',
        shortcut: 's',
        keywords: ['sidebar', 'tabs', 'focus', 'list'],
        action: () => {
            const selectedTab = document.querySelector('#TabList li.selected') || document.querySelector('#TabList li');
            if (selectedTab) selectedTab.focus();
        }
    },
    {
        id: 'focus-nav-buttons',
        title: 'Focus Navigation Buttons',
        desc: 'Cycle focus across Back, Forward, Sidebar, Split, and Menu buttons',
        details: 'Places keyboard focus onto the primary toolbar buttons, allowing navigation using left and right arrow keys.',
        tip: 'Press Ctrl+Tab to jump straight to the Back and Forward navigation cluster.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-arrow-right-arrow-left',
        actionId: 'focus-nav-buttons',
        shortcut: 'Ctrl+Tab',
        keywords: ['buttons', 'back', 'forward', 'top', 'controls'],
        action: () => {
            const btn = document.getElementById('back-btn') || document.getElementById('toggle-nav-btn');
            if (btn) btn.focus();
        }
    },
    {
        id: 'focus-webview',
        title: 'Focus Active Webview',
        desc: 'Return keyboard and input focus to the active webpage',
        details: 'Transfers OS input focus directly back into the guest webpage document, allowing uninterrupted typing and interaction.',
        tip: 'Press Ctrl+W at any time to return focus from chrome overlays into the page.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-window-restore',
        actionId: 'focus-webview',
        shortcut: 'Ctrl+W',
        keywords: ['focus', 'webview', 'page', 'content'],
        action: () => returnFocusToWebview()
    },
    {
        id: 'toggle-sidebar-expansion',
        title: 'Toggle Sidebar (Expand / Collapse)',
        desc: 'Expand sidebar to show titles or collapse to thin icon strip',
        details: 'Toggles the tab sidebar width between the full 220px expanded layout with titles and the compact 48px icon strip.',
        tip: 'Collapse the sidebar when working on small displays or reading long articles.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-arrows-left-right',
        actionId: 'toggle-zen-mode',
        shortcut: 'Ctrl+Shift+Z',
        keywords: ['sidebar', 'collapse', 'expand', 'width'],
        action: () => window.toggleSidebarExpansion && window.toggleSidebarExpansion()
    },
    {
        id: 'toggle-sidebar-pin',
        title: 'Toggle Auto-Collapse Sidebar (Pin / Unpin)',
        desc: 'Pin sidebar open or auto-shrink to 36px strip expanding on hover',
        details: 'Configures auto-collapse behaviour: when unpinned, the sidebar shrinks to 36px and slides out smoothly when your cursor hovers nearby.',
        tip: 'Unpin for an immersive browsing canvas that leaves controls within easy reach.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-thumbtack',
        keywords: ['pin', 'lock', 'unpin', 'autohide', 'strip'],
        action: () => window.toggleSidebarPin && window.toggleSidebarPin()
    },
    {
        id: 'toggle-zen-mode',
        title: 'Toggle Zen Mode (Hide Sidebar)',
        desc: 'Maximise screen real estate by completely hiding the sidebar',
        details: 'Hides all peripheral navigation chrome and sidebars, delivering an edge-to-edge reading viewport.',
        tip: 'Pair Zen mode with Link Hints for distraction-free, mouse-free research.',
        category: 'Tabs & Navigation',
        icon: 'fa-solid fa-eye-slash',
        keywords: ['zen', 'fullscreen', 'distraction', 'hide'],
        action: () => window.toggleZenMode && window.toggleZenMode()
    },

    // Workspaces & Dashboard
    {
        id: 'toggle-dashboard',
        title: 'Toggle Workspace Dashboard',
        desc: 'Full-page tree view of all workspaces, tabs, and windows',
        details: 'Renders an expansive visual hierarchy of every workspace, active tab, and sleeping webview across the session with bulk management controls.',
        tip: 'Press Ctrl+Shift+W to audit and reorder your tabs across multi-window sessions.',
        category: 'Workspaces & Dashboard',
        icon: 'fa-solid fa-layer-group',
        actionId: 'toggle-dashboard',
        shortcut: 'Ctrl+Shift+W',
        keywords: ['workspace', 'tree', 'tabs', 'all', 'overview', 'dashboard'],
        action: () => window.toggleDashboardView && window.toggleDashboardView()
    },
    {
        id: 'create-workspace',
        title: 'Create New Workspace',
        desc: 'Open workspace prompt to register a new container partition',
        details: 'Opens the workspace creation dialogue to configure an isolated container workspace with independent cookies and session storage.',
        tip: 'Workspaces isolate storage partitions: ideal for separating personal and work accounts.',
        category: 'Workspaces & Dashboard',
        icon: 'fa-solid fa-folder-plus',
        actionId: 'create-workspace',
        keywords: ['workspace', 'create', 'new', 'container', 'add'],
        action: () => window.promptWorkspaceCreation && window.promptWorkspaceCreation()
    },
    {
        id: 'rename-workspace',
        title: 'Rename Active Workspace',
        desc: 'Rename current container workspace and migrate active tabs',
        details: 'Opens the workspace rename prompt for the active workspace, migrating its tabs and session metadata to the new container partition name.',
        tip: 'The built-in Private workspace cannot be renamed.',
        category: 'Workspaces & Dashboard',
        icon: 'fa-solid fa-pen-to-square',
        actionId: 'rename-workspace',
        keywords: ['workspace', 'rename', 'edit', 'name', 'title'],
        action: () => window.promptWorkspaceRename && window.promptWorkspaceRename()
    },
    {
        id: 'delete-workspace',
        title: 'Delete Active Workspace',
        desc: 'Remove active workspace and close tabs after confirmation',
        details: 'Removes the currently active workspace and discards all associated tabs and container data after confirming.',
        tip: 'Mise prevents deleting the Private workspace or the last remaining workspace.',
        category: 'Workspaces & Dashboard',
        icon: 'fa-solid fa-trash-can',
        actionId: 'delete-workspace',
        keywords: ['workspace', 'delete', 'remove', 'trash', 'close'],
        action: () => window.confirmWorkspaceDeletion && window.confirmWorkspaceDeletion()
    },

    // Split View
    {
        id: 'toggle-split-vertical',
        title: 'Toggle Dual-Split View (Side-by-Side)',
        desc: 'Tile two webviews side by side in equal columns for multitasking',
        details: 'Splits the active viewport into two concurrent columns, allowing side-by-side comparison, documentation reading, or multitasking.',
        tip: 'Press Ctrl+Shift+S to toggle dual-pane layout instantly on widescreen displays.',
        category: 'Split View',
        icon: 'fa-solid fa-table-columns',
        actionId: 'toggle-split',
        shortcut: 'Ctrl+Shift+S',
        keywords: ['split', 'dual', 'side', 'vertical', 'columns', 'multitask'],
        action: () => window.toggleSplitView && window.toggleSplitView('vertical')
    },
    {
        id: 'toggle-split-horizontal',
        title: 'Toggle Dual-Split View (Stacked)',
        desc: 'Tile two webviews stacked vertically in top and bottom rows',
        details: 'Divides the viewport horizontally into stacked top and bottom panes, ideal for viewing reference materials above a web console.',
        tip: 'Useful on vertical monitors or when referencing notes above an active page.',
        category: 'Split View',
        icon: 'fa-solid fa-table-rows',
        keywords: ['split', 'horizontal', 'stacked', 'rows', 'top', 'bottom'],
        action: () => window.toggleSplitView && window.toggleSplitView('horizontal')
    },
    {
        id: 'cycle-split-orientation',
        title: 'Cycle Split View Orientation',
        desc: 'Switch active dual-split layout between side-by-side and stacked',
        details: 'Toggles active multi-pane geometry between side-by-side columns and stacked rows without reloading either webview.',
        tip: 'Adapt your workspace layout on the fly depending on webpage content.',
        category: 'Split View',
        icon: 'fa-solid fa-arrows-rotate',
        keywords: ['split', 'rotate', 'cycle', 'layout', 'orientation'],
        action: () => window.cycleSplitOrientation && window.cycleSplitOrientation()
    },
    {
        id: 'switch-split-focus',
        title: 'Switch Split Pane Focus',
        desc: 'Move active keyboard and scroll focus to the opposite split pane',
        details: 'Switches the active input target between primary and secondary split panes without needing cursor clicks.',
        tip: 'Use Ctrl+O to cycle focus smoothly while typing or scrolling.',
        category: 'Split View',
        icon: 'fa-solid fa-arrows-split-up-and-left',
        actionId: 'switch-split-focus',
        shortcut: 'Ctrl+O',
        keywords: ['split', 'focus', 'pane', 'switch', 'alternate'],
        action: () => window.switchSplitFocus && window.switchSplitFocus()
    },
    {
        id: 'swap-split-panes',
        title: 'Swap Split Panes',
        desc: 'Exchange positions of the primary and secondary split panes',
        details: 'Reverses the left/right or top/bottom layout ordering of the active dual panes whilst maintaining their states.',
        tip: 'Press Ctrl+\\ to flip reading materials to your dominant side.',
        category: 'Split View',
        icon: 'fa-solid fa-right-left',
        actionId: 'swap-split-panes',
        shortcut: 'Ctrl+\\',
        keywords: ['split', 'swap', 'flip', 'reverse', 'exchange'],
        action: () => window.swapSplitPanes && window.swapSplitPanes()
    },
    {
        id: 'close-split-view',
        title: 'Close Split View',
        desc: 'Exit dual-split mode and return to standard single tab viewport',
        details: 'Closes the secondary split pane container and restores the primary webview to the full single viewport.',
        tip: 'Quickly return to single-task focus once your comparison work is finished.',
        category: 'Split View',
        icon: 'fa-solid fa-rectangle-xmark',
        keywords: ['split', 'close', 'exit', 'single'],
        action: () => window.closeSplitView && window.closeSplitView()
    },

    // Performance & Memory
    {
        id: 'toggle-task-manager',
        title: 'Toggle Task Manager (Tab Resource Inspector)',
        desc: 'Inspect live CPU and RAM usage (PSS, RSS, USS) per tab and hibernate heavy tabs',
        details: 'Opens the real-time Task Manager overlay displaying Proportional Set Size (PSS), Resident Set Size (RSS), Unique Set Size (USS), process count, and per-tab resource draw.',
        tip: 'Press Ctrl+Shift+T to open, then press z on any background tab to detach its DOM and reclaim memory.',
        category: 'Performance & Memory',
        icon: 'fa-solid fa-gauge-high',
        actionId: 'toggle-task-manager',
        shortcut: 'Ctrl+Shift+T',
        keywords: ['task', 'manager', 'ram', 'memory', 'cpu', 'pss', 'rss', 'uss', 'process', 'inspector', 'resources', 'hibernate'],
        action: () => window.toggleTaskManagerOverlay && window.toggleTaskManagerOverlay()
    },
    {
        id: 'hibernate-tabs',
        title: 'Hibernate Inactive Tabs',
        desc: 'Detach idle background tabs from DOM to free CPU and system RAM',
        details: 'Detaches background webview renderers from the active DOM tree, suspending JavaScript execution and releasing system RAM while saving tab URLs.',
        tip: 'Run this periodically during heavy research sessions to keep memory usage under 600 MB.',
        category: 'Performance & Memory',
        icon: 'fa-solid fa-bed',
        keywords: ['ram', 'memory', 'sleep', 'hibernate', 'clean', 'suspend', 'free'],
        action: () => hibernateInactiveTabs()
    },
    {
        id: 'wake-all-tabs',
        title: 'Wake All Tabs in Workspace',
        desc: 'Reload and restore all hibernating tabs in active workspace',
        details: 'Iterates through all sleeping tabs in the active workspace, reattaching them to the DOM and re-establishing renderer connections.',
        tip: 'Use this when resuming work on a project after an extended idle period.',
        category: 'Performance & Memory',
        icon: 'fa-solid fa-bolt',
        keywords: ['wake', 'reload', 'restore', 'tabs', 'all'],
        action: () => wakeAllTabsInWorkspace(state.sessionState.current_workspace)
    },

    // Tools & Notes
    {
        id: 'toggle-notes',
        title: 'Toggle Quick Notes',
        desc: 'Open Markdown notes scratchpad saved to ~/.config/mise-browser/notes.md',
        details: 'Opens an integrated Markdown scratchpad backed by an auto-saving plain text file in your user configuration directory.',
        tip: 'Press Ctrl+N to jot thoughts or snippets without opening external text editors.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-note-sticky',
        actionId: 'toggle-notes',
        shortcut: 'Ctrl+N',
        keywords: ['notes', 'scratchpad', 'markdown', 'memo', 'write'],
        action: () => window.toggleNotesOverlay && window.toggleNotesOverlay()
    },
    {
        id: 'export-reader-to-notes',
        title: 'Export Article to Quick Notes',
        desc: 'Append active Reader View article or page clipping to ~/.config/mise-browser/notes.md',
        details: 'Distills the active article into clean Markdown and appends it to your persistent quick notes file with citation details.',
        tip: 'Press Ctrl+Shift+E while reading an article to save it to your notes without leaving the page.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-file-export',
        actionId: 'export-reader-to-notes',
        shortcut: 'Ctrl+Shift+E',
        keywords: ['notes', 'export', 'reader', 'article', 'save', 'markdown', 'clipping'],
        action: () => window.exportActiveTabToNotes && window.exportActiveTabToNotes()
    },
    {
        id: 'export-reader-to-external',
        title: 'Export Article to External Note App',
        desc: 'Save active article as standalone Markdown file and open in your preferred notes tool',
        details: 'Exports the active article into ~/.config/mise-browser/clippings/ and launches your configured external note application (Obsidian, Logseq, Neovim, etc.).',
        tip: 'Configure your external note command in Preferences to open clippings directly in your favourite editor.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-arrow-up-right-from-square',
        actionId: 'export-reader-to-external',
        keywords: ['export', 'external', 'obsidian', 'logseq', 'nvim', 'notes', 'clipping'],
        action: () => window.exportActiveTabToExternal && window.exportActiveTabToExternal()
    },
    {
        id: 'open-notes-external',
        title: 'Open Quick Notes in External Application',
        desc: 'Open ~/.config/mise-browser/notes.md in your preferred notes app or system editor',
        details: 'Launches your configured external note command or system default Markdown editor with notes.md.',
        tip: 'Allows editing your notes in Obsidian, Neovim, VS Code, or your desktop Markdown editor.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-arrow-up-right-from-square',
        actionId: 'open-notes-external',
        keywords: ['notes', 'external', 'obsidian', 'open', 'editor', 'markdown'],
        action: () => window.openNotesInExternalApp && window.openNotesInExternalApp()
    },
    {
        id: 'toggle-bookmarks',
        title: 'Bookmarks & Quickmarks Manager',
        desc: 'Open bookmarks manager and single-key jump quickmarks',
        details: 'Displays your saved bookmarks ledger and configured quickmarks with real-time filtering, editing, and deletion controls.',
        tip: 'Press Ctrl+Shift+B to open, or use Ctrl+J followed by a single key to jump to marked sites.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-bookmark',
        actionId: 'toggle-bookmarks',
        shortcut: 'Ctrl+Shift+B',
        keywords: ['bookmarks', 'quickmarks', 'saved', 'favorites'],
        action: () => toggleBookmarksOverlay()
    },
    {
        id: 'add-bookmark',
        title: 'Bookmark Current Page',
        desc: 'Save active webpage title and URL into bookmarks collection',
        details: 'Captures the active tab title and canonical URL, storing it in ~/.config/mise-browser/bookmarks.json for instant recall.',
        tip: 'Press Ctrl+Shift+A to bookmark important reference pages with one keypress.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-star',
        actionId: 'add-bookmark',
        shortcut: 'Ctrl+Shift+A',
        keywords: ['bookmark', 'save', 'favorite', 'page', 'add'],
        action: () => addCurrentPageToBookmarks()
    },
    {
        id: 'set-quickmark',
        title: 'Set Quickmark',
        desc: 'Assign active webpage to a single alphanumeric shortcut key',
        details: 'Associates the active URL with a single keyboard character (e.g. g for GitHub), enabling instant one-key navigation.',
        tip: 'Press Ctrl+Shift+Q, then tap any letter or number key to create an instant jump target.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-bolt-lightning',
        actionId: 'set-quickmark',
        shortcut: 'Ctrl+Shift+Q',
        keywords: ['quickmark', 'shortcut', 'letter', 'mark', 'set'],
        action: () => promptQuickmark('set')
    },
    {
        id: 'jump-quickmark',
        title: 'Jump to Quickmark',
        desc: 'Navigate instantly to a designated quickmark key',
        details: 'Prompts for a quickmark identifier key and immediately routes the active webview to the associated URL.',
        tip: 'Press Ctrl+J followed by your assigned character to jump without searching.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-location-arrow',
        actionId: 'jump-quickmark',
        shortcut: 'Ctrl+J',
        keywords: ['quickmark', 'jump', 'go', 'navigate', 'key'],
        action: () => promptQuickmark('jump')
    },
    {
        id: 'toggle-downloads',
        title: 'Toggle Downloads Shelf',
        desc: 'Slide out bottom downloads drawer with speed and file links',
        details: 'Opens the download shelf showing real-time progress bars, transfer rates, destination paths, and file opening actions.',
        tip: 'Press Ctrl+Shift+D to track active downloads without switching workspaces.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-download',
        actionId: 'toggle-downloads',
        shortcut: 'Ctrl+Shift+D',
        keywords: ['downloads', 'files', 'shelf', 'drawer'],
        action: () => window.toggleDownloadShelf && window.toggleDownloadShelf()
    },
    {
        id: 'toggle-notifications',
        title: 'Toggle Notifications & Activity',
        desc: 'Open central activity feed for downloads, alerts, and system events',
        details: 'Displays the Notifications & Activity overlay with filterable feeds for downloads, system alerts, permissions, and web notifications.',
        tip: 'Press Ctrl+Shift+N to open notifications or navigate with arrow keys.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-bell',
        actionId: 'toggle-notifications',
        shortcut: 'Ctrl+Shift+N',
        keywords: ['notifications', 'activity', 'alerts', 'downloads', 'feed', 'events'],
        action: () => window.toggleNotificationsOverlay && window.toggleNotificationsOverlay()
    },
    {
        id: 'toggle-devtools',
        title: 'Toggle Active Webview DevTools',
        desc: 'Inspect webpage DOM elements, console logs, and network traffic',
        details: 'Opens Chrome Developer Tools docked or detached for the active webview guest frame to inspect elements and debug scripts.',
        tip: 'Press F12 or Ctrl+Shift+I to audit network payloads and debug user scripts.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-bug',
        actionId: 'toggle-devtools',
        shortcut: ['Ctrl+Shift+I', 'F12'],
        keywords: ['devtools', 'inspect', 'console', 'debug', 'elements'],
        action: () => window.toggleActiveDevTools && window.toggleActiveDevTools()
    },
    {
        id: 'toggle-global-media',
        title: 'Toggle Global Media Playback',
        desc: 'Play or pause audio and video streams across all workspaces',
        details: 'Broadcasts a play/pause toggle signal to media elements across all active webviews, allowing background audio control.',
        tip: 'Press F10 to pause music or podcasts whilst focusing elsewhere.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-play',
        actionId: 'toggle-global-media',
        shortcut: 'F10',
        keywords: ['media', 'play', 'pause', 'music', 'video', 'stream'],
        action: () => window.toggleGlobalMediaPlayback && window.toggleGlobalMediaPlayback()
    },
    {
        id: 'play-in-mpv',
        title: 'Play Video in mpv (Low-Resource Offload)',
        desc: 'Offload video stream to native mpv and yt-dlp player',
        details: 'Launches the active video or YouTube stream in an external mpv window with native hardware acceleration, saving CPU cycles and RAM.',
        tip: 'Press Ctrl+Shift+Y or click MPV in the status bar to offload playback.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-tv',
        actionId: 'play-in-mpv',
        shortcut: 'Ctrl+Shift+Y',
        keywords: ['mpv', 'ytdlp', 'youtube', 'video', 'offload', 'hardware', 'stream', 'media', 'player'],
        action: () => {
            if (typeof window.triggerMediaOffloadForActiveTab === 'function') {
                window.triggerMediaOffloadForActiveTab();
            }
        }
    },
    {
        id: 'send-to-mobile',
        title: 'Send to Mobile (Zero-Cloud QR Code)',
        desc: 'Generate a local SVG QR code for the active URL to scan with your phone camera',
        details: 'Renders an instant, high-contrast SVG QR code locally in the browser without any cloud relay or external network request.',
        tip: 'Press Ctrl+Shift+M or click the QR badge in the status bar to transfer pages to your phone.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-qrcode',
        actionId: 'send-to-mobile',
        shortcut: 'Ctrl+Shift+M',
        keywords: ['qr', 'mobile', 'phone', 'send', 'share', 'transfer', 'scan', 'camera'],
        action: () => {
            if (typeof window.toggleQrModal === 'function') {
                window.toggleQrModal();
            }
        }
    },
    {
        id: 'inspect-site-certificate',
        title: 'Verify Site Certificate / Inspect TLS',
        desc: 'Inspect the active page TLS certificate, issuer chain, validity, and fingerprint',
        details: 'Displays the Chromium-observed X.509 certificate details, Subject Alternative Names, cryptographic algorithm, and certificate chain, with an option to run a live TLS verification handshake.',
        tip: 'Press Ctrl+Shift+K or click the security badge in the status bar to inspect the site certificate.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-certificate',
        actionId: 'inspect-site-certificate',
        shortcut: 'Ctrl+Shift+K',
        keywords: ['certificate', 'tls', 'ssl', 'https', 'verify', 'issuer', 'fingerprint', 'x509', 'security'],
        action: () => {
            if (typeof window.toggleCertificateModal === 'function') {
                window.toggleCertificateModal();
            }
        }
    },
    {
        id: 'toggle-tab-audio-mute',
        title: 'Toggle Tab Audio Mute',
        desc: 'Mute or unmute audio output for the active tab',
        details: 'Toggles audio mute state for the active tab without pausing video or audio playback.',
        tip: 'Press Ctrl+M or m in NORMAL mode to toggle tab audio mute instantly.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-volume-xmark',
        actionId: 'toggle-tab-audio-mute',
        shortcut: 'Ctrl+M',
        keywords: ['mute', 'audio', 'sound', 'volume', 'silence', 'unmute', 'speaker'],
        action: () => window.toggleActiveTabAudioMute && window.toggleActiveTabAudioMute()
    },
    {
        id: 'toggle-global-audio-mute',
        title: 'Toggle Global Audio Mute',
        desc: 'Mute or unmute audio output across all tabs and workspaces',
        details: 'Silences all web audio and media output across all open tabs simultaneously.',
        tip: 'Press M in NORMAL mode to toggle global audio mute.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-volume-xmark',
        actionId: 'toggle-global-audio-mute',
        keywords: ['mute', 'audio', 'sound', 'volume', 'silence', 'global', 'all', 'panictab'],
        action: () => window.toggleGlobalAudioMute && window.toggleGlobalAudioMute()
    },
    {
        id: 'toggle-dark-reader',
        title: 'Toggle Dark Reader on Active Tab',
        desc: 'Invert web page colours into high-contrast dark theme preserving media',
        details: 'Applies zero-dependency GPU-accelerated dark styling to the active tab and split panes.',
        tip: 'Press Ctrl+D or d in NORMAL mode to toggle Dark Reader instantly.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-circle-half-stroke',
        actionId: 'toggle-dark-reader',
        keywords: ['dark', 'reader', 'mode', 'invert', 'contrast', 'night'],
        action: () => window.toggleDarkReaderOnActiveTab && window.toggleDarkReaderOnActiveTab()
    },
    {
        id: 'toggle-reader-view',
        title: 'Toggle Reader View on Active Tab',
        desc: 'Distil web article into clean, distraction-free reading layout',
        details: 'Extracts article text, byline, and media using in-engine Mozilla Readability with custom themes and typography.',
        tip: 'Press F9 or e in NORMAL mode to toggle Reader View instantly.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-book-open',
        actionId: 'toggle-reader-view',
        keywords: ['reader', 'view', 'read', 'article', 'distill', 'clean', 'typography', 'book'],
        action: () => window.toggleReaderViewOnActiveTab && window.toggleReaderViewOnActiveTab()
    },

    // User Scripts & Styles
    {
        id: 'open-scripts-dir',
        title: 'Open User Scripts Directory',
        desc: 'Browse local ~/.config/mise-browser/scripts in file manager',
        details: 'Launches your system file manager in the local user scripts directory where Tampermonkey-compatible scripts reside.',
        tip: 'Drop .user.js files here to automate page behaviours and customise web applications.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-file-code',
        keywords: ['scripts', 'userscript', 'tampermonkey', 'js', 'javascript', 'folder', 'directory'],
        action: () => window.miseAPI && window.miseAPI.openUserScriptsDir && window.miseAPI.openUserScriptsDir()
    },
    {
        id: 'open-styles-dir',
        title: 'Open User Styles Directory',
        desc: 'Browse local ~/.config/mise-browser/styles in file manager',
        details: 'Opens the user styles directory in your file manager for injecting custom CSS stylesheets into matched domains.',
        tip: 'Drop .user.css files here to create dark themes or tweak styling for any website.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-paintbrush',
        keywords: ['styles', 'userstyle', 'stylish', 'css', 'folder', 'directory', 'theme'],
        action: () => window.miseAPI && window.miseAPI.openUserStylesDir && window.miseAPI.openUserStylesDir()
    },
    {
        id: 'open-script-storage-dir',
        title: 'Open User Script Storage Directory',
        desc: 'Browse local ~/.config/mise-browser/script-storage in file manager',
        details: 'Opens the directory containing persistent JSON key-value stores used by GM_setValue and GM_getValue in user scripts.',
        tip: 'Each script stores its isolated state as an individual JSON file here.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-database',
        keywords: ['storage', 'gm', 'userscript', 'values', 'database', 'json', 'folder', 'directory'],
        action: () => window.miseAPI && window.miseAPI.openUserScriptStorageDir && window.miseAPI.openUserScriptStorageDir()
    },
    {
        id: 'reload-user-content',
        title: 'Reload User Scripts and Styles',
        desc: 'Hot-reload all custom user scripts and stylesheet injections',
        details: 'Clears the in-memory script cache and re-scans the user directory, hot-reloading scripts and styles across active webviews.',
        tip: 'Run this command immediately after saving CSS or JS changes to preview them live.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-rotate',
        keywords: ['reload', 'refresh', 'inject', 'userscripts', 'userstyles'],
        action: () => window.miseAPI && window.miseAPI.reloadUserContent && window.miseAPI.reloadUserContent()
    },

    // Preferences & System
    {
        id: 'open-preferences',
        title: 'Open Preferences',
        desc: 'Configure GPU switches, themes, spellcheck language, and email handler',
        details: 'Opens the full-page configuration view controlling hardware acceleration, renderer process caps, background throttling, and appearance.',
        tip: 'Press Ctrl+H or ? in NORMAL mode to access deep browser tuning and settings.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-sliders',
        actionId: 'toggle-help',
        shortcut: 'Ctrl+H',
        keywords: ['preferences', 'settings', 'config', 'gpu', 'theme', 'options'],
        action: () => togglePreferencesView()
    },
    {
        id: 'toggle-clock',
        title: 'Toggle Clock & Date Display',
        desc: 'Show or hide the live clock in the status bar and sidebar',
        details: 'Toggles the real-time clock widget displaying local date and time in the bottom status bar and vertical sidebar.',
        tip: 'Click on the clock at any time to cycle between date and time, time only, and seconds.',
        category: 'Preferences & System',
        icon: 'fa-regular fa-clock',
        keywords: ['clock', 'time', 'date', 'watch', 'hours', 'minutes', 'status'],
        action: () => window.toggleClock && window.toggleClock()
    },
    {
        id: 'cycle-clock-format',
        title: 'Cycle Clock Format (Date & Time / Time / Seconds)',
        desc: 'Switch between date and time, compact time, or time with seconds',
        details: 'Rotates the clock presentation mode between standard UK date and time, compact time-only, and high-precision seconds.',
        tip: 'You can also click the clock widget directly in the status bar or sidebar.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-stopwatch',
        keywords: ['clock', 'format', 'seconds', 'time', 'date', 'cycle', 'switch'],
        action: () => window.cycleClockFormat && window.cycleClockFormat()
    },
    {
        id: 'toggle-window-controls',
        title: 'Toggle Window Controls (Minimise, Maximise, Close)',
        desc: 'Show or hide window action buttons in the sidebar for desktop environments',
        details: 'Displays window management buttons at the top of the vertical sidebar. Ideal for desktop environments such as KDE or GNOME where native window buttons are hidden or disabled.',
        tip: 'Enable this if your desktop environment hides title bars on maximised windows.',
        category: 'Preferences & System',
        icon: 'fa-regular fa-window-restore',
        keywords: ['window', 'controls', 'minimize', 'minimise', 'maximize', 'maximise', 'close', 'restore', 'buttons', 'kde', 'gnome'],
        action: () => window.toggleWindowControls && window.toggleWindowControls()
    },
    {
        id: 'toggle-private-mode',
        title: 'Switch to Private Workspace',
        desc: 'Jump into dedicated volatile in-memory workspace',
        details: 'Switches to the isolated Private workspace where cookies, cache, and history are kept in volatile memory and purged upon exit.',
        tip: 'Press Ctrl+Shift+P to jump directly into the Private workspace.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-user-secret',
        actionId: 'toggle-private-mode',
        shortcut: 'Ctrl+Shift+P',
        keywords: ['private', 'incognito', 'privacy', 'partition'],
        action: () => {
            if (typeof window.togglePrivateWorkspace === 'function') {
                window.togglePrivateWorkspace();
            } else if (window.handlePrivateBrowsingStateShift) {
                window.handlePrivateBrowsingStateShift();
            }
        }
    },
    {
        id: 'test-google-signin',
        title: 'Test Clean Google Sign-In Flow',
        desc: 'Open Google Sign-In in a clean, unauthenticated scratch partition',
        details: 'Purges cached Google auth tokens from the volatile private partition and launches a test tab to verify that Google accepts sign-in without security rejection (rrk=46).',
        tip: 'Use this diagnostic action to audit whether Google authentication works without risking your active workspace logins.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-shield-halved',
        actionId: 'test-google-signin',
        keywords: ['google', 'auth', 'signin', 'login', 'test', 'clean', 'diagnostic', 'rrk46'],
        action: async () => {
            if (window.testCleanGoogleSignIn) {
                await window.testCleanGoogleSignIn();
            }
        }
    },
    {
        id: 'toggle-theme',
        title: 'Toggle Colour Theme (Dark / Light)',
        desc: 'Switch browser interface and webview styling between dark and light',
        details: 'Swaps UI theme variables and inverts webview rendering shaders to match your preferred ambient lighting.',
        tip: 'Quickly adapt screen contrast when working late or in brightly lit environments.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-circle-half-stroke',
        keywords: ['theme', 'dark', 'light', 'mode', 'colour', 'color'],
        action: () => window.toggleInterfaceTheme && window.toggleInterfaceTheme()
    },
    {
        id: 'toggle-menu-bar',
        title: 'Toggle Application Menu Bar',
        desc: 'Show or hide the native top application window menu bar',
        details: 'Toggles visibility of the top native window menu bar containing Electron application controls and default accelerators.',
        tip: 'Press F1 to reveal native menus when troubleshooting or accessing system shortcuts.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-window-maximize',
        actionId: 'toggle-menu-bar',
        shortcut: 'F1',
        keywords: ['menu', 'bar', 'top', 'native', 'window'],
        action: () => window.miseAPI && typeof window.miseAPI.toggleMenuBar === 'function' && window.miseAPI.toggleMenuBar()
    },
    {
        id: 'check-for-updates',
        title: 'Check for Updates',
        desc: 'Check GitHub Releases for newer Mise versions and release notes',
        details: 'Queries the GitHub release ledger to check if a newer Mise version is available, providing direct links to release notes and binary packages.',
        tip: 'Mise tracks upstream Electron and Chromium updates daily.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-arrows-rotate',
        keywords: ['update', 'upgrade', 'version', 'release', 'github', 'check'],
        action: () => window.checkForUpdates && window.checkForUpdates(true)
    },
    {
        id: 'show-welcome',
        title: 'Show Welcome & Quick Start Guide',
        desc: 'Open the offline introduction and keyboard shortcuts cheat sheet',
        details: 'Opens the local welcome guide detailing Mise navigation, Vim mode, Link Hints, split view, and search aliases.',
        tip: 'A great refresher on core keyboard chords and features.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-book-open',
        keywords: ['welcome', 'guide', 'start', 'help', 'tutorial', 'intro', 'shortcuts', 'onboarding'],
        action: () => {
            if (typeof window.openWelcomeTab === 'function') {
                window.openWelcomeTab();
            } else if (window.miseAPI && typeof window.miseAPI.getWelcomePath === 'function') {
                const url = window.miseAPI.getWelcomePath();
                if (url) spawnTabWithUrl(url);
            }
        }
    },
    {
        id: 'show-whats-new',
        title: "Show What's New",
        desc: 'Open release highlights for this version in a new tab',
        details: 'Opens the offline release highlights page covering recent features, performance improvements, and security updates.',
        tip: 'Close the tab with Ctrl+X when finished reading.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-sparkles',
        keywords: ['whats', 'new', 'update', 'changelog', 'release', 'notes', 'version'],
        action: () => {
            if (typeof window.openWhatsNewTab === 'function') {
                window.openWhatsNewTab();
            } else if (window.miseAPI && typeof window.miseAPI.getWhatsNewPath === 'function') {
                const url = window.miseAPI.getWhatsNewPath();
                if (url) spawnTabWithUrl(url);
            }
        }
    },
    {
        id: 'open-diagnostics',
        title: 'Open Diagnostics & Health Hub',
        desc: 'View system health, memory utilisation, logs, and generate sanitised bug reports',
        details: 'Opens the Diagnostics modal overlay displaying Electron runtime versions, GPU acceleration states, process memory breakdown, and volatile in-memory logs.',
        tip: 'Zero telemetry: all diagnostic statistics remain 100% local to your machine.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-stethoscope',
        actionId: 'open-diagnostics',
        keywords: ['diagnostics', 'diag', 'health', 'bug', 'report', 'issue', 'memory', 'logs', 'system'],
        action: () => window.toggleDiagnosticsView && window.toggleDiagnosticsView()
    },
    {
        id: 'toggle-diagnostics-recording',
        title: 'Toggle Diagnostics Recording (In-Memory)',
        desc: 'Enable or disable local in-memory diagnostic event logging (OFF by default)',
        details: 'Controls the local ring buffer for capturing renderer errors and navigation warnings. Never transmits data across the network.',
        tip: 'Toggle recording on when reproducing issues before generating an issue report.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-clipboard-check',
        actionId: 'toggle-diagnostics-recording',
        keywords: ['diagnostics', 'recording', 'telemetry', 'privacy', 'logs', 'debug'],
        action: () => window.toggleDiagnosticsRecording && window.toggleDiagnosticsRecording()
    },
    {
        id: 'submit-feedback-or-report-bug',
        title: 'Submit Feedback or Report Bug',
        desc: 'Open GitHub Issues or Discussions in a new tab to report problems or share feedback',
        details: 'Opens the official Mise GitHub repository in a new tab so you can report bugs, submit feedback, or ask questions in Discussions.',
        tip: 'Mise has zero telemetry: your feedback directly shapes future releases.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-comment-dots',
        actionId: 'submit-feedback-or-report-bug',
        keywords: ['feedback', 'bug', 'report', 'issue', 'github', 'discussion', 'support', 'help', 'suggest'],
        action: () => spawnTabWithUrl('https://github.com/Rakosn1cek/Mise-browser/issues')
    },
    {
        id: 'contact-developer-email',
        title: 'Send Feedback via Email',
        desc: 'Open email client or configured webmail to send feedback directly to the developer',
        details: 'Launches your configured email composer pre-addressed to rakosn1cek@zohomail.eu. Supports webmail compose modals (Zoho, Gmail, Outlook, Proton, Fastmail) and system mailto.',
        tip: 'Ideal for reporting visual glitches, subtle quirks, or sharing quick thoughts directly.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-envelope',
        actionId: 'contact-developer-email',
        keywords: ['email', 'mail', 'feedback', 'contact', 'developer', 'support', 'paper cut', 'bug', 'report', 'webmail'],
        action: () => {
            launchEmailComposer();
        }
    },
    {
        id: 'open-matrix-community',
        title: 'Join Matrix Community Chat',
        desc: 'Connect with other Mise users on Matrix (#mise-browser:matrix.org)',
        details: 'Opens the official Mise Browser Matrix community room in a new tab via matrix.to. Chat, share customisations, or report quirks in real time.',
        tip: 'Matrix is open and federated. Accessible directly in the browser via Element Web.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-comments',
        actionId: 'open-matrix-community',
        keywords: ['matrix', 'chat', 'community', 'element', 'forum', 'feedback', 'discussion', 'support', 'room'],
        action: () => spawnTabWithUrl('https://matrix.to/#/#mise-browser:matrix.org')
    },
    {
        id: 'open-github-discussions',
        title: 'Open GitHub Discussions',
        desc: 'Join the community forum to share setups, ask questions, and suggest ideas',
        details: 'Opens the official Mise GitHub Discussions forum in a new tab to converse with the developer and other users.',
        tip: 'Share your Tokyo Night customisations, dotfiles, or workflow tips.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-comments',
        actionId: 'open-github-discussions',
        keywords: ['discussions', 'forum', 'community', 'ideas', 'feedback', 'github', 'chat'],
        action: () => spawnTabWithUrl('https://github.com/Rakosn1cek/Mise-browser/discussions')
    },
    {
        id: 'webrtc-policy-balanced',
        title: 'WebRTC: Set Policy to Balanced (Hide Local LAN IPs)',
        desc: 'Default protection: binds to public interface only and shields internal LAN addresses',
        details: 'Protects local network IP addresses from discovery whilst allowing standard public WebRTC calls.',
        tip: 'Best balance for everyday browsing and video conferencing.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-shield-halved',
        actionId: 'webrtc-policy-balanced',
        keywords: ['webrtc', 'balanced', 'default', 'privacy', 'hide', 'lan', 'ip'],
        action: () => setWebRTCPolicy('default_public_interface_only')
    },
    {
        id: 'webrtc-policy-strict',
        title: 'WebRTC: Set Policy to Strict (Block Non-Proxied UDP)',
        desc: 'VPN and Proxy Guard: blocks direct UDP queries to prevent IP address leaks',
        details: 'Forces all WebRTC traffic through configured proxies and drops direct UDP candidate probes.',
        tip: 'Essential when using commercial VPNs or SOCKS proxies.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-lock',
        actionId: 'webrtc-policy-strict',
        keywords: ['webrtc', 'strict', 'proxy', 'vpn', 'leak', 'udp', 'block'],
        action: () => setWebRTCPolicy('disable_non_proxied_udp')
    },
    {
        id: 'webrtc-policy-disabled',
        title: 'WebRTC: Set Policy to Disabled (Neutralise WebRTC APIs)',
        desc: 'Maximum privacy: completely disables RTCPeerConnection and STUN probing',
        details: 'Stubs out WebRTC constructors in untrusted guest frames so pages cannot initiate peer connections.',
        tip: 'Completely eliminates WebRTC fingerprinting and socket connections.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-ban',
        actionId: 'webrtc-policy-disabled',
        keywords: ['webrtc', 'disable', 'block', 'off', 'neutralise', 'kill'],
        action: () => setWebRTCPolicy('disabled')
    },
    {
        id: 'webrtc-policy-permissive',
        title: 'WebRTC: Set Policy to Permissive (Standard Chromium)',
        desc: 'Permits full peer discovery and local interface enumeration',
        details: 'Restores default Chromium WebRTC behaviour with unrestricted network candidate probing.',
        tip: 'Use only if troubleshooting legacy peer-to-peer applications.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-globe',
        actionId: 'webrtc-policy-permissive',
        keywords: ['webrtc', 'permissive', 'standard', 'default', 'chromium', 'allow'],
        action: () => setWebRTCPolicy('default')
    },
    {
        id: 'cycle-webrtc-policy',
        title: 'WebRTC: Cycle IP Handling Policy',
        desc: 'Rotate between Balanced, Strict (Proxy/VPN), Disabled, and Permissive',
        details: 'Cycles the WebRTC network interface binding and API availability policy immediately across all active browser sessions.',
        tip: 'Use Strict or Disabled when routing through VPNs or proxies to prevent IP leaks.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-arrows-rotate',
        actionId: 'cycle-webrtc-policy',
        keywords: ['webrtc', 'ip', 'leak', 'vpn', 'proxy', 'privacy', 'security', 'cycle', 'policy'],
        action: () => cycleWebRTCPolicy()
    },
    {
        id: 'toggle-webrtc-protection',
        title: 'WebRTC: Toggle Protection (Balanced / Disabled)',
        desc: 'Fast toggle between balanced protection and fully disabled WebRTC',
        details: 'Toggles WebRTC peer connections off entirely or restores the balanced default public interface policy across active sessions.',
        tip: 'Disabling WebRTC blocks RTCPeerConnection and STUN probing on untrusted websites.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-user-shield',
        actionId: 'toggle-webrtc-protection',
        keywords: ['webrtc', 'disable', 'block', 'privacy', 'leak', 'stun', 'toggle', 'shield'],
        action: () => toggleWebRTCProtection()
    },
    {
        id: 'inspect-webrtc-status',
        title: 'WebRTC: View Current Protection Posture',
        desc: 'Display on-screen status badge showing active WebRTC IP policy',
        details: 'Queries active configuration and displays the current WebRTC leak protection state in an on-screen toast.',
        tip: 'Quickly verify your WebRTC posture without opening Preferences.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-circle-info',
        actionId: 'inspect-webrtc-status',
        keywords: ['webrtc', 'status', 'check', 'info', 'view', 'current'],
        action: () => inspectWebRTCStatus()
    }
];

export const commandRegistry = {};
COMMAND_DEFINITIONS.forEach(cmd => {
    commandRegistry[cmd.title] = cmd.action;
    commandRegistry[cmd.id] = cmd.action;
});

let dynamicKeybinds = {};

async function loadDynamicKeybinds() {
    if (window.miseAPI && typeof window.miseAPI.getKeybinds === 'function') {
        try {
            dynamicKeybinds = (await window.miseAPI.getKeybinds()) || {};
        } catch (e) {}
    }
}

function getCommandShortcut(cmd) {
    if (cmd.actionId && dynamicKeybinds[cmd.actionId]) {
        return dynamicKeybinds[cmd.actionId];
    }
    return cmd.shortcut || '';
}

function formatShortcutBadges(shortcut) {
    if (!shortcut) return '';
    const list = Array.isArray(shortcut) ? shortcut : [shortcut];
    return list.map(b => {
        const text = String(b).replace(/\+/g, ' + ');
        return `<kbd class="shortcut-badge">${escapeHtml(text)}</kbd>`;
    }).join('<span class="shortcut-sep">/</span>');
}

function recordRecentCommand(cmdId) {
    if (!cmdId) return;
    try {
        const stored = JSON.parse(localStorage.getItem('mise_recent_commands') || '[]');
        const updated = [cmdId, ...stored.filter(id => id !== cmdId)].slice(0, 4);
        localStorage.setItem('mise_recent_commands', JSON.stringify(updated));
    } catch (e) {}
}

function getRecentCommands() {
    try {
        const stored = JSON.parse(localStorage.getItem('mise_recent_commands') || '[]');
        return stored.map(id => COMMAND_DEFINITIONS.find(c => c.id === id)).filter(Boolean);
    } catch (e) {
        return [];
    }
}

let preferencesActive = false;

const WEBRTC_LABELS = {
    default_public_interface_only: 'Balanced: Hide Local LAN IPs',
    disable_non_proxied_udp: 'Strict: Block Non-Proxied UDP',
    disabled: 'Disabled: Neutralise WebRTC APIs',
    default: 'Permissive: Standard Chromium'
};

export function getWebRTCReadableLabel(policy) {
    return WEBRTC_LABELS[policy] || policy || 'Balanced: Hide Local LAN IPs';
}

export async function setWebRTCPolicy(targetPolicy) {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return null;
    try {
        const cfg = (await window.miseAPI.getBrowserSettings()) || {};
        cfg.webrtc_policy = targetPolicy;
        if (typeof window.miseAPI.updateBrowserSettings === 'function') {
            await window.miseAPI.updateBrowserSettings(cfg);
        }

        const prefSelect = document.getElementById('setting-webrtc-policy');
        if (prefSelect) prefSelect.value = targetPolicy;

        const readable = getWebRTCReadableLabel(targetPolicy);
        showNotificationToast(`WebRTC Policy: ${readable}`);
        setTargetUrl(`WebRTC Policy: ${readable}`, 3500);

        return targetPolicy;
    } catch (err) {
        console.error('Failed to set WebRTC policy:', err);
        return null;
    }
}

export async function inspectWebRTCStatus() {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return;
    try {
        const cfg = (await window.miseAPI.getBrowserSettings()) || {};
        const currentPolicy = cfg.webrtc_policy || 'default_public_interface_only';
        const readable = getWebRTCReadableLabel(currentPolicy);
        showNotificationToast(`Active WebRTC Policy: ${readable}`);
        setTargetUrl(`Active WebRTC Policy: ${readable}`, 4000);
    } catch (err) {}
}

export async function cycleWebRTCPolicy() {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return null;
    try {
        const cfg = (await window.miseAPI.getBrowserSettings()) || {};
        const currentPolicy = cfg.webrtc_policy || 'default_public_interface_only';
        const policyCycle = [
            'default_public_interface_only',
            'disable_non_proxied_udp',
            'disabled',
            'default'
        ];
        const nextIndex = (policyCycle.indexOf(currentPolicy) + 1) % policyCycle.length;
        const nextPolicy = policyCycle[nextIndex];

        return await setWebRTCPolicy(nextPolicy);
    } catch (err) {
        console.error('Failed to cycle WebRTC policy:', err);
        return null;
    }
}

export async function toggleWebRTCProtection() {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return null;
    try {
        const cfg = (await window.miseAPI.getBrowserSettings()) || {};
        const currentPolicy = cfg.webrtc_policy || 'default_public_interface_only';
        const nextPolicy = currentPolicy === 'disabled'
            ? 'default_public_interface_only'
            : 'disabled';

        return await setWebRTCPolicy(nextPolicy);
    } catch (err) {
        console.error('Failed to toggle WebRTC protection:', err);
        return null;
    }
}

export async function syncPreferencesUI() {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return;

    let cfg = null;
    try {
        cfg = await window.miseAPI.getBrowserSettings();
        if (cfg) {
            const gpuToggle = document.getElementById('setting-gpu-toggle');
            const throttleToggle = document.getElementById('setting-throttling-toggle');
            const smoothScrollingToggle = document.getElementById('setting-smooth-scrolling-toggle');
            const processSelect = document.getElementById('setting-process-limit');
            const emailSelect = document.getElementById('setting-email-handler');
            const sleepSelect = document.getElementById('setting-sleep-timeout');
            const sidebarToggle = document.getElementById('setting-sidebar-collapse-toggle');
            const startupSelect = document.getElementById('setting-startup-behavior');
            const spellSelect = document.getElementById('setting-spellchecker-language');
            const webrtcSelect = document.getElementById('setting-webrtc-policy');
            const dohProviderSelect = document.getElementById('setting-doh-provider');
            const dohCustomContainer = document.getElementById('setting-doh-custom-container');
            const dohCustomInput = document.getElementById('setting-doh-custom-url');

            if (gpuToggle) gpuToggle.checked = !cfg.disable_gpu;
            if (throttleToggle) throttleToggle.checked = !!cfg.background_throttling;
            if (smoothScrollingToggle) smoothScrollingToggle.checked = !!cfg.smooth_scrolling;
            if (processSelect) processSelect.value = String(cfg.process_limit || 3);
            if (emailSelect) emailSelect.value = normalizeEmailHandler(cfg.email_handler || 'system');
            if (sleepSelect) sleepSelect.value = String(cfg.tab_sleep_timeout_minutes ?? 15);
            if (sidebarToggle) sidebarToggle.checked = cfg.sidebar_auto_collapse !== false;
            if (startupSelect) startupSelect.value = cfg.startup_behavior || 'restore';
            if (spellSelect) spellSelect.value = cfg.spellchecker_language || 'en-GB';
            if (webrtcSelect) webrtcSelect.value = cfg.webrtc_policy || 'default_public_interface_only';

            const dohProvider = cfg.doh_provider || 'off';
            if (dohProviderSelect) dohProviderSelect.value = dohProvider;
            if (dohCustomInput) dohCustomInput.value = cfg.doh_custom_url || '';
            if (dohCustomContainer) {
                dohCustomContainer.style.display = dohProvider === 'custom' ? 'block' : 'none';
            }

            const statusBarToggle = document.getElementById('setting-status-bar-toggle');
            if (statusBarToggle) statusBarToggle.checked = cfg.show_status_bar !== false;

            const clockToggle = document.getElementById('setting-clock-toggle');
            if (clockToggle) clockToggle.checked = cfg.show_clock !== false;

            const windowControlsToggle = document.getElementById('setting-window-controls-toggle');
            if (windowControlsToggle) windowControlsToggle.checked = !!cfg.show_window_controls;

            const diagToggle = document.getElementById('setting-diagnostics-toggle');
            if (diagToggle) diagToggle.checked = !!cfg.enable_diagnostics;

            const trustedDomainsField = document.getElementById('setting-trusted-domains');
            if (trustedDomainsField) {
                trustedDomainsField.value = Array.isArray(cfg.trusted_domains) ? cfg.trusted_domains.join('\n') : '';
            }

            const allowLocalCertsToggle = document.getElementById('setting-allow-local-certificates');
            if (allowLocalCertsToggle) {
                allowLocalCertsToggle.checked = cfg.allow_local_certificates !== false;
            }

            const allowLocalDocsToggle = document.getElementById('setting-allow-local-documents');
            if (allowLocalDocsToggle) {
                allowLocalDocsToggle.checked = !!cfg.allow_local_documents;
            }

            const threatToggle = document.getElementById('setting-threat-protection');
            if (threatToggle) {
                threatToggle.checked = cfg.threat_protection === true;
            }
            await updateThreatProtectionNote(cfg.threat_protection === true);

            const keepHistoryToggle = document.getElementById('setting-keep-history-toggle');
            if (keepHistoryToggle) {
                keepHistoryToggle.checked = cfg.keep_history !== false;
            }
            state.keepHistory = cfg.keep_history !== false;

            const trustedCertsField = document.getElementById('setting-trusted-certificates');
            if (trustedCertsField) {
                trustedCertsField.value = Array.isArray(cfg.trusted_certificates) ? cfg.trusted_certificates.join('\n') : '';
            }

            const notesCmdField = document.getElementById('setting-notes-command');
            if (notesCmdField) {
                notesCmdField.value = cfg.external_notes_command || '';
            }

            const mediaOffloadEnableToggle = document.getElementById('setting-media-offload-enable');
            if (mediaOffloadEnableToggle) {
                mediaOffloadEnableToggle.checked = cfg.media_offload_enabled !== false;
            }

            const mediaOffloadQualitySelect = document.getElementById('setting-media-offload-quality');
            if (mediaOffloadQualitySelect) {
                mediaOffloadQualitySelect.value = cfg.media_offload_quality || '1080p';
            }

            const mediaOffloadPauseToggle = document.getElementById('setting-media-offload-pause');
            if (mediaOffloadPauseToggle) {
                mediaOffloadPauseToggle.checked = cfg.media_offload_pause_tab !== false;
            }

            const mediaBinaryStatusEl = document.getElementById('media-offload-binary-status');
            if (mediaBinaryStatusEl && window.miseAPI && typeof window.miseAPI.getMediaOffloadStatus === 'function') {
                window.miseAPI.getMediaOffloadStatus().then(status => {
                    if (!status) return;
                    const mpvLabel = status.mpvAvailable ? '<span style="color: #9ece6a;">mpv: Ready</span>' : '<span style="color: #f7768e;">mpv: Not found</span>';
                    const ytdlpLabel = status.ytdlpAvailable ? '<span style="color: #9ece6a;">yt-dlp: Ready</span>' : '<span style="color: #e0af68;">yt-dlp: Optional</span>';
                    mediaBinaryStatusEl.innerHTML = `${mpvLabel} | ${ytdlpLabel}`;
                }).catch(() => {});
            }

            if (cfg.custom_search_aliases && typeof cfg.custom_search_aliases === 'object') {
                state.customSearchAliases = { ...cfg.custom_search_aliases };
            }
            renderSearchAliasesUI();

            const filterLists = cfg.filter_lists || {};
            const easylistToggle = document.getElementById('setting-filter-easylist');
            if (easylistToggle) easylistToggle.checked = filterLists.easylist !== false;

            const easyprivacyToggle = document.getElementById('setting-filter-easyprivacy');
            if (easyprivacyToggle) easyprivacyToggle.checked = filterLists.easyprivacy !== false;

            const annoyancesToggle = document.getElementById('setting-filter-annoyances');
            if (annoyancesToggle) annoyancesToggle.checked = !!filterLists.annoyances;

            const socialToggle = document.getElementById('setting-filter-social');
            if (socialToggle) socialToggle.checked = !!filterLists.social;

            const customUrlsField = document.getElementById('setting-filter-custom-urls');
            if (customUrlsField) {
                customUrlsField.value = Array.isArray(filterLists.custom_urls) ? filterLists.custom_urls.join('\n') : '';
            }

            if (window.miseAPI && typeof window.miseAPI.getFilterListsStatus === 'function') {
                try {
                    const status = await window.miseAPI.getFilterListsStatus();
                    const badge = document.getElementById('setting-filters-rule-badge');
                    if (badge && status && typeof status.ruleCount === 'number') {
                        badge.textContent = `Active Rules: ${status.ruleCount.toLocaleString('en-GB')}`;
                    }
                } catch (_) {}
            }
        }
    } catch (err) {}

    const themeToggle = document.getElementById('setting-theme-toggle');
    if (themeToggle) themeToggle.checked = document.body.classList.contains('dark-mode');

    const privateToggle = document.getElementById('setting-private-toggle');
    if (privateToggle) privateToggle.checked = (state.sessionState?.current_workspace === 'Private');

    syncVisualSettingsInputs(cfg);

    if (window.miseAPI && typeof window.miseAPI.getKeybinds === 'function') {
        try {
            const keybinds = await window.miseAPI.getKeybinds();
            if (keybinds) {
                document.querySelectorAll('.shortcut-row[data-action]').forEach(row => {
                    const action = row.getAttribute('data-action');
                    const binding = keybinds[action];
                    if (binding) {
                        const keySpan = row.querySelector('.shortcut-key');
                        if (keySpan) {
                            let list = Array.isArray(binding) ? binding : [binding];
                            if (action === 'zoom-in') {
                                const hasCustom = !list.includes('Ctrl+=');
                                list = hasCustom ? list.slice(0, 2) : ['Ctrl+=', 'Ctrl+WheelUp'];
                            } else if (action === 'zoom-out') {
                                const hasCustom = !list.includes('Ctrl+-');
                                list = hasCustom ? list.slice(0, 2) : ['Ctrl+-', 'Ctrl+WheelDown'];
                            } else if (list.length > 2) {
                                list = list.slice(0, 2);
                            }
                            const badges = list.map(b => {
                                let text = b.replace(/\+/g, ' + ');
                                if (action === 'set-quickmark' || action === 'jump-quickmark') {
                                    text += ' [key]';
                                }
                                return `<kbd class="shortcut-badge">${text}</kbd>`;
                            });
                            keySpan.innerHTML = badges.join('<span class="shortcut-sep">/</span>');
                        }
                    }
                });
            }
        } catch (err) {}
    }

    const versionBadge = document.getElementById('MiseVersionBadge');
    if (versionBadge) {
        if (window.__miseVersionFullText) {
            versionBadge.textContent = window.__miseVersionFullText;
        } else if (window.miseAPI && typeof window.miseAPI.getAppVersion === 'function') {
            try {
                const info = await window.miseAPI.getAppVersion();
                const appVer = typeof info === 'object' ? info.version : info;
                const electronVer = typeof info === 'object' ? info.electron : '';
                const chromeVer = typeof info === 'object' ? info.chrome : '';
                let text = `Mise v${appVer}`;
                if (electronVer && chromeVer) {
                    text += ` · Electron ${electronVer} · Chromium ${chromeVer}`;
                }
                versionBadge.textContent = text;
                window.__miseVersionFullText = text;
            } catch (_) {}
        }
    }

    if (typeof window.renderPermissionsVaultView === 'function') {
        window.renderPermissionsVaultView();
    }
}

let activePreferencesTab = 'tab-performance';

export function switchPreferencesTab(targetTabId) {
    if (!targetTabId) return;
    const tabButtons = document.querySelectorAll('#SettingsTabs .settings-tab-btn');
    const sections = document.querySelectorAll('#PreferencesOverlay .settings-section[role="tabpanel"]');
    if (!tabButtons.length || !sections.length) return;

    let targetSection = document.getElementById(targetTabId);
    if (!targetSection) {
        targetSection = document.getElementById(`tab-${targetTabId}`);
    }
    if (!targetSection) return;

    activePreferencesTab = targetSection.id;

    sections.forEach((sec) => {
        if (sec.id === activePreferencesTab) {
            sec.style.display = 'flex';
        } else {
            sec.style.display = 'none';
        }
    });

    tabButtons.forEach((btn) => {
        const isSelected = btn.dataset.tab === activePreferencesTab;
        btn.classList.toggle('active', isSelected);
        btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        btn.tabIndex = isSelected ? 0 : -1;
    });

    const overlay = document.getElementById('PreferencesOverlay');
    if (overlay && overlay.scrollTop !== 0) overlay.scrollTop = 0;

    if (activePreferencesTab === 'tab-permissions' && typeof window.renderPermissionsVaultView === 'function') {
        window.renderPermissionsVaultView();
    }
}

export function setupPreferencesTabs() {
    const tabNav = document.getElementById('SettingsTabs');
    if (!tabNav) return;

    const tabButtons = Array.from(tabNav.querySelectorAll('.settings-tab-btn'));
    tabButtons.forEach((btn) => {
        btn.onclick = (e) => {
            e.preventDefault();
            switchPreferencesTab(btn.dataset.tab);
        };
    });

    tabNav.onkeydown = (e) => {
        const currentActive = tabNav.querySelector('.settings-tab-btn.active');
        const currentIndex = tabButtons.indexOf(currentActive);
        if (currentIndex === -1) return;

        let nextIndex = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            nextIndex = (currentIndex + 1) % tabButtons.length;
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            nextIndex = (currentIndex - 1 + tabButtons.length) % tabButtons.length;
        } else if (e.key === 'Home') {
            nextIndex = 0;
        } else if (e.key === 'End') {
            nextIndex = tabButtons.length - 1;
        }

        if (nextIndex !== null) {
            e.preventDefault();
            const targetBtn = tabButtons[nextIndex];
            switchPreferencesTab(targetBtn.dataset.tab);
            targetBtn.focus();
        }
    };

    if (typeof window !== 'undefined') {
        window.switchPreferencesTab = switchPreferencesTab;
    }

    switchPreferencesTab(activePreferencesTab);
}

function isVisibleControl(el) {
    if (!el) return false;
    if (el.style && el.style.display === 'none') return false;
    if (el.hidden) return false;
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) {
        if (el.offsetParent === null && el.style?.position !== 'fixed') return false;
    }
    return true;
}

export function getPreferencesFocusableElements() {
    const overlay = document.getElementById('PreferencesOverlay');
    if (!overlay) return [];

    const closeBtn = document.getElementById('CloseSettingsBtn');
    const activeTabBtn = document.querySelector('#SettingsTabs .settings-tab-btn.active');
    const activePanel = document.getElementById(activePreferencesTab);

    const elements = [];
    if (closeBtn && isVisibleControl(closeBtn)) {
        elements.push(closeBtn);
    }
    if (activeTabBtn && isVisibleControl(activeTabBtn)) {
        elements.push(activeTabBtn);
    }
    if (activePanel) {
        const controls = Array.from(activePanel.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'
        )).filter(el => isVisibleControl(el) && !el.hasAttribute('disabled'));
        elements.push(...controls);
    }
    return elements;
}

export function setupPreferencesListeners() {
    setupPreferencesTabs();

    const closeBtn = document.getElementById('CloseSettingsBtn');
    if (closeBtn) {
        closeBtn.onclick = (e) => {
            e.preventDefault();
            togglePreferencesView();
        };
    }

    const overlay = document.getElementById('PreferencesOverlay');
    if (overlay) {
        overlay.onkeydown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                togglePreferencesView();
                return;
            }

            if (e.key === 'Enter') {
                const currentActive = document.activeElement;
                if (currentActive && currentActive.type === 'checkbox' && overlay.contains(currentActive)) {
                    e.preventDefault();
                    currentActive.checked = !currentActive.checked;
                    currentActive.dispatchEvent(new Event('change', { bubbles: true }));
                    return;
                }
            }

            if (e.key === 'F6' || (e.ctrlKey && e.key === 'ArrowUp')) {
                const activeTabBtn = document.querySelector('#SettingsTabs .settings-tab-btn.active');
                if (activeTabBtn) {
                    e.preventDefault();
                    activeTabBtn.focus();
                    return;
                }
            }

            if (e.key === 'Tab') {
                const focusables = getPreferencesFocusableElements();
                if (focusables.length === 0) return;

                const firstEl = focusables[0];
                const lastEl = focusables[focusables.length - 1];
                const currentActive = document.activeElement;

                if (!e.shiftKey) {
                    if (currentActive === overlay) {
                        e.preventDefault();
                        const activeTabBtn = document.querySelector('#SettingsTabs .settings-tab-btn.active');
                        (activeTabBtn || firstEl).focus();
                        return;
                    }
                    if (currentActive === lastEl || !overlay.contains(currentActive)) {
                        e.preventDefault();
                        firstEl.focus();
                    }
                } else {
                    if (currentActive === overlay || currentActive === firstEl || !overlay.contains(currentActive)) {
                        e.preventDefault();
                        lastEl.focus();
                    }
                }
            }
        };
    }

    const themeToggle = document.getElementById('setting-theme-toggle');
    if (themeToggle) {
        themeToggle.onchange = () => {
            if (window.toggleInterfaceTheme) window.toggleInterfaceTheme();
        };
    }

    const badge = document.getElementById('MiseVersionBadge');
    if (badge) {
        if (window.__miseVersionFullText) {
            badge.textContent = window.__miseVersionFullText;
        } else if (window.miseAPI && typeof window.miseAPI.getAppVersion === 'function') {
            window.miseAPI.getAppVersion().then((info) => {
                const appVer = typeof info === 'object' ? info.version : info;
                const electronVer = typeof info === 'object' ? info.electron : '';
                const chromeVer = typeof info === 'object' ? info.chrome : '';
                let text = `Mise v${appVer}`;
                if (electronVer && chromeVer) {
                    text += ` · Electron ${electronVer} · Chromium ${chromeVer}`;
                }
                badge.textContent = text;
                window.__miseVersionFullText = text;
            }).catch(() => {});
        }
    }

    const whatsNewBtn = document.getElementById('WhatsNewOpenBtn');
    if (whatsNewBtn) {
        whatsNewBtn.onclick = () => {
            if (typeof window.openWhatsNewTab === 'function') {
                window.openWhatsNewTab();
                if (typeof window.togglePreferencesView === 'function') {
                    window.togglePreferencesView();
                }
            }
        };
    }

    const checkUpdatesBtn = document.getElementById('CheckForUpdatesBtn');
    if (checkUpdatesBtn) {
        checkUpdatesBtn.onclick = () => {
            if (typeof window.checkForUpdates === 'function') {
                window.checkForUpdates(true);
            }
        };
    }

    const helpEmailBtn = document.getElementById('HelpEmailFeedbackBtn');
    if (helpEmailBtn) {
        helpEmailBtn.onclick = () => {
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
            launchEmailComposer();
        };
    }

    const helpMatrixBtn = document.getElementById('HelpMatrixCommunityBtn');
    if (helpMatrixBtn) {
        helpMatrixBtn.onclick = () => {
            spawnTabWithUrl('https://matrix.to/#/#mise-browser:matrix.org');
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
        };
    }

    const helpGithubBtn = document.getElementById('HelpGithubIssuesBtn');
    if (helpGithubBtn) {
        helpGithubBtn.onclick = () => {
            spawnTabWithUrl('https://github.com/Rakosn1cek/Mise-browser/issues');
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
        };
    }

    setupVisualSettingsListeners();

    const saveBtn = document.getElementById('setting-save-config-btn');
    if (saveBtn) {
        saveBtn.onclick = async () => {
            const gpuToggle = document.getElementById('setting-gpu-toggle');
            const throttleToggle = document.getElementById('setting-throttling-toggle');
            const smoothScrollingToggle = document.getElementById('setting-smooth-scrolling-toggle');
            const processSelect = document.getElementById('setting-process-limit');
            const emailSelect = document.getElementById('setting-email-handler');
            const sleepSelect = document.getElementById('setting-sleep-timeout');
            const sidebarToggle = document.getElementById('setting-sidebar-collapse-toggle');
            const startupSelect = document.getElementById('setting-startup-behavior');
            const spellSelect = document.getElementById('setting-spellchecker-language');
            const webrtcSelect = document.getElementById('setting-webrtc-policy');
            const dohSelect = document.getElementById('setting-doh-provider');
            const dohCustomField = document.getElementById('setting-doh-custom-url');
            const windowControlsToggle = document.getElementById('setting-window-controls-toggle');
            const notesCmdField = document.getElementById('setting-notes-command');
            const mediaEnableToggle = document.getElementById('setting-media-offload-enable');
            const mediaQualitySelect = document.getElementById('setting-media-offload-quality');
            const mediaPauseToggle = document.getElementById('setting-media-offload-pause');
            const keepHistoryToggle = document.getElementById('setting-keep-history-toggle');

            const newCfg = {
                disable_gpu: gpuToggle ? !gpuToggle.checked : false,
                background_throttling: throttleToggle ? throttleToggle.checked : true,
                smooth_scrolling: smoothScrollingToggle ? smoothScrollingToggle.checked : false,
                process_limit: processSelect ? parseInt(processSelect.value, 10) : 3,
                tab_sleep_timeout_minutes: sleepSelect ? parseInt(sleepSelect.value, 10) : 15,
                sidebar_auto_collapse: sidebarToggle ? sidebarToggle.checked : true,
                startup_behavior: startupSelect ? startupSelect.value : 'restore',
                email_handler: emailSelect ? emailSelect.value : 'system',
                spellchecker_language: spellSelect ? spellSelect.value : 'en-GB',
                webrtc_policy: webrtcSelect ? webrtcSelect.value : 'default_public_interface_only',
                doh_provider: dohSelect ? dohSelect.value : 'off',
                doh_custom_url: dohCustomField ? dohCustomField.value.trim() : '',
                show_window_controls: windowControlsToggle ? windowControlsToggle.checked : false,
                external_notes_command: notesCmdField ? notesCmdField.value.trim() : '',
                media_offload_enabled: mediaEnableToggle ? mediaEnableToggle.checked : true,
                media_offload_quality: mediaQualitySelect ? mediaQualitySelect.value : '1080p',
                media_offload_pause_tab: mediaPauseToggle ? mediaPauseToggle.checked : true,
                keep_history: keepHistoryToggle ? keepHistoryToggle.checked : true,
                custom_search_aliases: state.customSearchAliases || {}
            };

            if (window.miseAPI && typeof window.miseAPI.saveBrowserSettings === 'function') {
                await window.miseAPI.saveBrowserSettings(newCfg);
            }
        };
    }

    const liveNotesCmd = document.getElementById('setting-notes-command');
    if (liveNotesCmd) {
        liveNotesCmd.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.external_notes_command = liveNotesCmd.value.trim();
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const liveMediaEnable = document.getElementById('setting-media-offload-enable');
    if (liveMediaEnable) {
        liveMediaEnable.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ media_offload_enabled: liveMediaEnable.checked });
            }
        };
    }

    const liveMediaQuality = document.getElementById('setting-media-offload-quality');
    if (liveMediaQuality) {
        liveMediaQuality.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ media_offload_quality: liveMediaQuality.value });
            }
        };
    }

    const liveMediaPause = document.getElementById('setting-media-offload-pause');
    if (liveMediaPause) {
        liveMediaPause.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ media_offload_pause_tab: liveMediaPause.checked });
            }
        };
    }

    const sidebarToggle = document.getElementById('setting-sidebar-collapse-toggle');
    if (sidebarToggle) {
        sidebarToggle.onchange = async () => {
            const isAuto = sidebarToggle.checked;
            if (window.applySidebarMode) window.applySidebarMode(isAuto);
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.sidebar_auto_collapse = isAuto;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const statusBarToggle = document.getElementById('setting-status-bar-toggle');
    if (statusBarToggle) {
        statusBarToggle.onchange = () => {
            if (typeof window.toggleStatusBar === 'function') {
                window.toggleStatusBar(statusBarToggle.checked);
            }
        };
    }

    const clockToggle = document.getElementById('setting-clock-toggle');
    if (clockToggle) {
        clockToggle.onchange = () => {
            if (typeof window.toggleClock === 'function') {
                window.toggleClock(clockToggle.checked);
            }
        };
    }

    const windowControlsToggle = document.getElementById('setting-window-controls-toggle');
    if (windowControlsToggle) {
        windowControlsToggle.onchange = () => {
            if (typeof window.toggleWindowControls === 'function') {
                window.toggleWindowControls(windowControlsToggle.checked);
            }
        };
    }

    const privateToggle = document.getElementById('setting-private-toggle');
    if (privateToggle) {
        privateToggle.onchange = () => {
            if (typeof window.togglePrivateWorkspace === 'function') {
                window.togglePrivateWorkspace();
            } else if (typeof window.handlePrivateBrowsingStateShift === 'function') {
                window.handlePrivateBrowsingStateShift();
            }
        };
    }

    const liveSleepSelect = document.getElementById('setting-sleep-timeout');
    if (liveSleepSelect) {
        liveSleepSelect.onchange = async () => {
            const timeoutMinutes = parseInt(liveSleepSelect.value, 10);
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.tab_sleep_timeout_minutes = timeoutMinutes;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const liveSpellSelect = document.getElementById('setting-spellchecker-language');
    if (liveSpellSelect) {
        liveSpellSelect.onchange = async () => {
            const lang = liveSpellSelect.value;
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.spellchecker_language = lang;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const liveEmailSelect = document.getElementById('setting-email-handler');
    if (liveEmailSelect) {
        liveEmailSelect.onchange = async () => {
            const handler = liveEmailSelect.value;
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.email_handler = handler;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const liveStartupSelect = document.getElementById('setting-startup-behavior');
    if (liveStartupSelect) {
        liveStartupSelect.onchange = async () => {
            const behavior = liveStartupSelect.value;
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.startup_behavior = behavior;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const liveWebRTCSelect = document.getElementById('setting-webrtc-policy');
    if (liveWebRTCSelect) {
        liveWebRTCSelect.onchange = async () => {
            const policy = liveWebRTCSelect.value;
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.webrtc_policy = policy;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const liveDoHProviderSelect = document.getElementById('setting-doh-provider');
    const liveDoHCustomContainer = document.getElementById('setting-doh-custom-container');
    const liveDoHCustomInput = document.getElementById('setting-doh-custom-url');

    if (liveDoHProviderSelect) {
        liveDoHProviderSelect.onchange = async () => {
            const provider = liveDoHProviderSelect.value;
            if (liveDoHCustomContainer) {
                liveDoHCustomContainer.style.display = provider === 'custom' ? 'block' : 'none';
            }
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.doh_provider = provider;
                if (provider === 'custom' && liveDoHCustomInput) {
                    cfg.doh_custom_url = liveDoHCustomInput.value.trim();
                }
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    if (liveDoHCustomInput) {
        const handleCustomUrlChange = async () => {
            const customUrl = liveDoHCustomInput.value.trim();
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.doh_custom_url = customUrl;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
        liveDoHCustomInput.onchange = handleCustomUrlChange;
        liveDoHCustomInput.onblur = handleCustomUrlChange;
    }

    const clearCookiesBtn = document.getElementById('setting-clear-cookies-btn');
    if (clearCookiesBtn) {
        clearCookiesBtn.onclick = () => {
            if (window.executeSurgicalCookieWipe) window.executeSurgicalCookieWipe();
        };
    }

    const clearCacheBtn = document.getElementById('setting-clear-cache-btn');
    if (clearCacheBtn) {
        clearCacheBtn.onclick = () => {
            if (window.executeGlobalCacheWipe) window.executeGlobalCacheWipe();
        };
    }

    const saveTrustedDomainsBtn = document.getElementById('setting-save-trusted-domains-btn');
    if (saveTrustedDomainsBtn) {
        saveTrustedDomainsBtn.onclick = async () => {
            const field = document.getElementById('setting-trusted-domains');
            const note = document.getElementById('setting-trusted-domains-note');
            if (!field || !window.miseAPI || typeof window.miseAPI.updateBrowserSettings !== 'function') return;

            const trustedDomains = field.value
                .split(/[\n,]/)
                .map(d => {
                    let domain = d.trim().toLowerCase();
                    if (domain.startsWith('http://') || domain.startsWith('https://')) {
                        try {
                            domain = new URL(domain).hostname;
                        } catch (e) {}
                    }
                    if (domain.endsWith('.')) {
                        domain = domain.slice(0, -1);
                    }
                    return domain;
                })
                .filter(Boolean);

            try {
                const currentCfg = (typeof window.miseAPI.getBrowserSettings === 'function')
                    ? (await window.miseAPI.getBrowserSettings()) || {}
                    : {};
                const mergedCfg = { ...currentCfg, trusted_domains: trustedDomains };
                await window.miseAPI.updateBrowserSettings(mergedCfg);

                if (note) {
                    note.textContent = 'Saved: applied immediately, no restart needed.';
                    note.classList.add('visible');
                    setTimeout(() => note.classList.remove('visible'), 2500);
                }
            } catch (err) {
                if (note) {
                    note.textContent = 'Failed to save trusted sites.';
                    note.classList.add('visible');
                }
            }
        };
    }

    const allowLocalCertsToggle = document.getElementById('setting-allow-local-certificates');
    if (allowLocalCertsToggle) {
        allowLocalCertsToggle.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({
                    allow_local_certificates: allowLocalCertsToggle.checked
                });
            }
        };
    }

    const allowLocalDocsToggle = document.getElementById('setting-allow-local-documents');
    if (allowLocalDocsToggle) {
        allowLocalDocsToggle.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({
                    allow_local_documents: allowLocalDocsToggle.checked
                });
            }
        };
    }

    const threatToggle = document.getElementById('setting-threat-protection');
    if (threatToggle) {
        threatToggle.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({
                    threat_protection: threatToggle.checked
                });
            }
            await updateThreatProtectionNote(threatToggle.checked);
        };
    }

    const keepHistoryToggle = document.getElementById('setting-keep-history-toggle');
    if (keepHistoryToggle) {
        keepHistoryToggle.onchange = async () => {
            state.keepHistory = keepHistoryToggle.checked;
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({
                    keep_history: keepHistoryToggle.checked
                });
            }
        };
    }

    const saveTrustedCertsBtn = document.getElementById('setting-save-trusted-certificates-btn');
    if (saveTrustedCertsBtn) {
        saveTrustedCertsBtn.onclick = async () => {
            const field = document.getElementById('setting-trusted-certificates');
            const note = document.getElementById('setting-trusted-certificates-note');
            if (!field || !window.miseAPI || typeof window.miseAPI.updateBrowserSettings !== 'function') return;

            const trustedCerts = field.value
                .split(/[\n,]/)
                .map(d => d.trim().toLowerCase())
                .filter(Boolean);

            try {
                await window.miseAPI.updateBrowserSettings({ trusted_certificates: trustedCerts });
                if (note) {
                    note.textContent = 'Saved: certificate exceptions updated.';
                    note.classList.add('visible');
                    setTimeout(() => note.classList.remove('visible'), 2500);
                }
            } catch (err) {
                if (note) {
                    note.textContent = 'Failed to save certificate exceptions.';
                    note.classList.add('visible');
                }
            }
        };
    }

    const applyFiltersBtn = document.getElementById('setting-apply-filters-btn');
    if (applyFiltersBtn) {
        applyFiltersBtn.onclick = async () => {
            const note = document.getElementById('setting-filters-note');
            const badge = document.getElementById('setting-filters-rule-badge');
            const easylist = document.getElementById('setting-filter-easylist')?.checked !== false;
            const easyprivacy = document.getElementById('setting-filter-easyprivacy')?.checked !== false;
            const annoyances = !!document.getElementById('setting-filter-annoyances')?.checked;
            const social = !!document.getElementById('setting-filter-social')?.checked;
            const customUrlsVal = document.getElementById('setting-filter-custom-urls')?.value || '';

            const customUrls = customUrlsVal
                .split(/[\n,]/)
                .map(u => u.trim())
                .filter(u => u.length > 0 && u.startsWith('https://'));

            const filterLists = {
                easylist,
                easyprivacy,
                annoyances,
                social,
                custom_urls: customUrls
            };

            if (note) {
                note.textContent = 'Compiling and hot-swapping filters in worker thread...';
                note.classList.add('visible');
            }

            try {
                if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                    const currentCfg = (typeof window.miseAPI.getBrowserSettings === 'function')
                        ? (await window.miseAPI.getBrowserSettings()) || {}
                        : {};
                    await window.miseAPI.updateBrowserSettings({
                        ...currentCfg,
                        filter_lists: filterLists
                    });
                }

                if (window.miseAPI && typeof window.miseAPI.refreshFilterLists === 'function') {
                    const res = await window.miseAPI.refreshFilterLists();
                    if (badge && res && typeof res.ruleCount === 'number') {
                        badge.textContent = `Active Rules: ${res.ruleCount.toLocaleString('en-GB')}`;
                    }
                }

                if (note) {
                    note.textContent = 'Filters updated and hot-swapped successfully.';
                    setTimeout(() => note.classList.remove('visible'), 3000);
                }
            } catch (err) {
                if (note) {
                    note.textContent = 'Failed to compile or update filter lists.';
                }
            }
        };

        ['setting-filter-easylist', 'setting-filter-easyprivacy', 'setting-filter-annoyances', 'setting-filter-social'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.onchange = () => applyFiltersBtn.click();
        });
    }

    const diagToggle = document.getElementById('setting-diagnostics-toggle');
    if (diagToggle) {
        diagToggle.onchange = async () => {
            const isEnabled = diagToggle.checked;
            if (window.toggleDiagnosticsRecording) {
                await window.toggleDiagnosticsRecording(isEnabled);
            }
        };
    }

    const openDiagBtn = document.getElementById('setting-open-diagnostics-btn');
    if (openDiagBtn) {
        openDiagBtn.onclick = () => {
            togglePreferencesView();
            if (window.toggleDiagnosticsView) {
                window.toggleDiagnosticsView();
            }
        };
    }
}

export async function togglePreferencesView() {
    let overlay = document.getElementById('PreferencesOverlay');
    if (!overlay) {
        overlay = await ensureOverlayMounted('PreferencesOverlay', 'preferences', '#webview-container', () => {
            setupPreferencesListeners();
            if (typeof window.renderPermissionsVaultView === 'function') {
                window.renderPermissionsVaultView();
            }
        });
    }
    if (!overlay) return;

    preferencesActive = !preferencesActive;
    state.preferencesActive = preferencesActive;
    if (preferencesActive) {
        if (state.paletteActive) toggleCommandPaletteView();
        if (state.taskManagerActive && typeof window.closeTaskManagerOverlay === 'function') window.closeTaskManagerOverlay();
        const dash = document.getElementById('DashboardOverlay');
        if (state.dashboardActive && dash) dash.style.display = 'none';

        overlay.style.display = 'block';
        switchPreferencesTab(activePreferencesTab);
        await syncPreferencesUI();
        const activeTabBtn = document.querySelector('#SettingsTabs .settings-tab-btn.active');
        if (activeTabBtn) {
            activeTabBtn.focus();
        } else {
            overlay.focus();
        }
    } else {
        overlay.style.display = 'none';
        returnFocusToWebview();
    }
}

let activeCategoryFilter = 'all';

export function closeCommandPalette() {
    if (!state.paletteActive) return;
    state.paletteActive = false;
    const overlay = document.getElementById('CommandPaletteOverlay');
    if (overlay) overlay.style.display = 'none';
    returnFocusToWebview();
}

export async function openCommandPalette() {
    let overlay = document.getElementById('CommandPaletteOverlay');
    if (!overlay) {
        overlay = await ensureOverlayMounted('CommandPaletteOverlay', 'command-palette', '#webview-container', setupCommandPaletteOverlayListeners);
    }
    const input = document.getElementById('PaletteInput');
    if (!overlay || !input) return;

    if (preferencesActive) togglePreferencesView();
    if (state.taskManagerActive && typeof window.closeTaskManagerOverlay === 'function') window.closeTaskManagerOverlay();
    if (state.dashboardActive) {
        state.dashboardActive = false;
        const dash = document.getElementById('DashboardOverlay');
        if (dash) dash.style.display = 'none';
    }
    await loadDynamicKeybinds();

    activeCategoryFilter = 'all';
    const filterContainer = document.getElementById('PaletteCategoryFilters');
    if (filterContainer) {
        filterContainer.querySelectorAll('.palette-filter-chip').forEach(chip => {
            const isAll = (chip.dataset.category === 'all');
            chip.classList.toggle('active', isAll);
            chip.setAttribute('tabindex', isAll ? '0' : '-1');
        });
    }

    state.paletteActive = true;
    overlay.style.display = 'flex';
    input.value = '';
    filterPaletteCommands('');
    input.focus();
}

export async function toggleCommandPaletteView() {
    if (state.paletteActive) {
        closeCommandPalette();
    } else {
        await openCommandPalette();
    }
}

export function renderPaletteInspector(cmd) {
    const card = document.getElementById('PaletteInspectorCard');
    if (!card) return;

    if (!cmd) {
        card.innerHTML = `
            <div class="palette-inspector-empty">
                <i class="fa-solid fa-magnifying-glass" style="font-size: 32px; opacity: 0.35;"></i>
                <p>Select or hover over a command to view detailed feature documentation, usage guidelines, and keyboard shortcuts.</p>
            </div>
        `;
        return;
    }

    if (cmd.id === 'terminal-fallback') {
        card.innerHTML = `
            <div class="palette-inspector-hero">
                <div class="palette-inspector-icon">
                    <i class="fa-solid fa-terminal"></i>
                </div>
                <div class="palette-inspector-heading">
                    <h2 class="palette-inspector-title">Terminal Oversight</h2>
                    <span class="palette-inspector-badge">Air-Gapped Shell</span>
                </div>
            </div>

            <div class="palette-inspector-section">
                <span class="palette-inspector-label">Command</span>
                <p class="palette-inspector-text">${escapeHtml(cmd.title)}</p>
            </div>

            <div class="palette-inspector-section">
                <span class="palette-inspector-label">Architecture</span>
                <p class="palette-inspector-text">${escapeHtml(cmd.details || cmd.desc)}</p>
            </div>

            <div class="palette-inspector-section">
                <span class="palette-inspector-label">Workflow Tip</span>
                <div class="palette-inspector-tip">${escapeHtml(cmd.tip || 'Press Enter to execute in external terminal.')}</div>
            </div>

            <button type="button" class="palette-inspector-execute-btn" id="PaletteInspectorExecuteBtn">
                <i class="fa-solid fa-play"></i>
                <span>Execute Terminal Command</span>
            </button>
        `;
    } else {
        const shortcut = getCommandShortcut(cmd);
        const shortcutHtml = formatShortcutBadges(shortcut);
        const categoryName = cmd.category || cmd.displayCategory || 'General';

        card.innerHTML = `
            <div class="palette-inspector-hero">
                <div class="palette-inspector-icon">
                    <i class="${cmd.icon}"></i>
                </div>
                <div class="palette-inspector-heading">
                    <h2 class="palette-inspector-title">${escapeHtml(cmd.title)}</h2>
                    <span class="palette-inspector-badge">${escapeHtml(categoryName)}</span>
                </div>
            </div>

            <div class="palette-inspector-section">
                <span class="palette-inspector-label">Keyboard Shortcut</span>
                <div class="palette-inspector-shortcut-row">
                    <div class="palette-inspector-keys">${shortcutHtml || '<span style="opacity: 0.5; font-size: 11px;">No shortcut assigned</span>'}</div>
                    ${cmd.actionId ? `<span class="palette-inspector-key-action">${escapeHtml(cmd.actionId)}</span>` : ''}
                </div>
            </div>

            <div class="palette-inspector-section">
                <span class="palette-inspector-label">Feature Overview</span>
                <p class="palette-inspector-text">${escapeHtml(cmd.details || cmd.desc || 'No additional details available.')}</p>
            </div>

            ${cmd.tip ? `
            <div class="palette-inspector-section">
                <span class="palette-inspector-label">Workflow Tip</span>
                <div class="palette-inspector-tip">${escapeHtml(cmd.tip)}</div>
            </div>
            ` : ''}

            <button type="button" class="palette-inspector-execute-btn" id="PaletteInspectorExecuteBtn">
                <i class="fa-solid fa-play"></i>
                <span>Execute Action</span>
            </button>
        `;
    }

    const execBtn = document.getElementById('PaletteInspectorExecuteBtn');
    if (execBtn) {
        execBtn.onclick = (e) => {
            e.preventDefault();
            executePaletteSelection(document.getElementById('PaletteInput')?.value.trim() || '');
        };
    }
}

export function filterPaletteCommands(filterText) {
    const search = String(filterText || '').toLowerCase().trim();
    const listContainer = document.getElementById('PaletteList');
    const countBadge = document.getElementById('PaletteMatchesCount');
    if (!listContainer) return;
    
    listContainer.innerHTML = '';
    
    const candidateCommands = (activeCategoryFilter === 'all')
        ? COMMAND_DEFINITIONS
        : COMMAND_DEFINITIONS.filter(cmd => cmd.category === activeCategoryFilter);

    let matches = [];
    if (!search) {
        if (activeCategoryFilter === 'all') {
            const recent = getRecentCommands();
            if (recent.length > 0) {
                recent.forEach(cmd => {
                    matches.push({ ...cmd, displayCategory: 'Recently Used' });
                });
            }
        }
        candidateCommands.forEach(cmd => {
            matches.push({ ...cmd, displayCategory: cmd.category });
        });
    } else {
        candidateCommands.forEach(cmd => {
            const matchTitle = cmd.title.toLowerCase().includes(search);
            const matchDesc = cmd.desc.toLowerCase().includes(search);
            const matchDetails = (cmd.details || '').toLowerCase().includes(search);
            const matchCategory = cmd.category.toLowerCase().includes(search);
            const matchKeywords = Array.isArray(cmd.keywords) && cmd.keywords.some(k => k.toLowerCase().includes(search));
            const sc = getCommandShortcut(cmd);
            const matchShortcut = Array.isArray(sc)
                ? sc.some(s => s.toLowerCase().includes(search))
                : (typeof sc === 'string' && sc.toLowerCase().includes(search));

            if (matchTitle || matchDesc || matchDetails || matchCategory || matchKeywords || matchShortcut) {
                matches.push({ ...cmd, displayCategory: cmd.category });
            }
        });
        
        if (matches.length === 0 && search) {
            matches.push({
                id: 'terminal-fallback',
                title: `Run in terminal: "${filterText}"`,
                desc: 'Pass command to air-gapped terminal protocol on Enter',
                details: 'Executes this input string in your external desktop terminal via the isolated oversight security protocol.',
                tip: 'Press Enter or click Execute to copy and invoke the terminal command.',
                displayCategory: 'Terminal Oversight',
                category: 'Terminal',
                icon: 'fa-solid fa-terminal',
                shortcut: 'Enter',
                action: () => {
                    executeTerminalFallback(filterText);
                }
            });
        }
    }
    
    state.paletteMatches = matches;
    if (countBadge) {
        if (!search) {
            countBadge.textContent = `${matches.length} commands`;
        } else {
            countBadge.textContent = `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`;
        }
    }
    
    if (matches.length === 0) {
        renderPaletteInspector(null);
        return;
    }

    let currentCategory = '';
    let itemIndex = 0;
    
    matches.forEach((cmd) => {
        if (cmd.displayCategory !== currentCategory) {
            currentCategory = cmd.displayCategory;
            const header = document.createElement('li');
            header.className = 'palette-category-header';
            header.textContent = currentCategory;
            listContainer.appendChild(header);
        }
        
        const li = document.createElement('li');
        li.className = 'palette-item';
        li.dataset.idx = String(itemIndex);
        
        const shortcut = getCommandShortcut(cmd);
        const shortcutHtml = formatShortcutBadges(shortcut);
        
        li.innerHTML = `
            <div class="palette-item-icon">
                <i class="${cmd.icon}"></i>
            </div>
            <span class="palette-item-title">${escapeHtml(cmd.title)}</span>
            <div class="palette-item-meta">
                <span class="palette-item-category">${escapeHtml(cmd.category || cmd.displayCategory)}</span>
                <span class="palette-item-shortcut">${shortcutHtml}</span>
            </div>
        `;
        
        const capturedIdx = itemIndex;
        li.addEventListener('mouseenter', () => {
            state.paletteSelectionIdx = capturedIdx;
            updatePaletteVisualSelection(false);
        });
        li.addEventListener('click', () => {
            state.paletteSelectionIdx = capturedIdx;
            executePaletteSelection(document.getElementById('PaletteInput').value.trim());
        });
        
        listContainer.appendChild(li);
        itemIndex++;
    });
    
    state.paletteSelectionIdx = 0;
    updatePaletteVisualSelection(true);
}

export function updatePaletteVisualSelection(scrollIntoView = true) {
    const items = document.querySelectorAll('#PaletteList .palette-item');
    items.forEach((item, idx) => {
        if (idx === state.paletteSelectionIdx) {
            item.classList.add('selected');
            if (scrollIntoView) {
                item.scrollIntoView({ block: 'nearest' });
            }
        } else {
            item.classList.remove('selected');
        }
    });

    const activeCmd = state.paletteMatches[state.paletteSelectionIdx];
    renderPaletteInspector(activeCmd);
}

export function getCommandPaletteFocusableElements() {
    const overlay = document.getElementById('CommandPaletteOverlay');
    if (!overlay) return [];

    const input = document.getElementById('PaletteInput');
    const activeChip = document.querySelector('#PaletteCategoryFilters .palette-filter-chip.active');
    const list = document.getElementById('PaletteList');
    const execBtn = document.getElementById('PaletteInspectorExecuteBtn');
    const closeBtn = document.getElementById('ClosePaletteBtn');

    const elements = [];
    if (input && isVisibleControl(input)) elements.push(input);
    if (activeChip && isVisibleControl(activeChip)) elements.push(activeChip);
    if (list && isVisibleControl(list)) elements.push(list);
    if (execBtn && isVisibleControl(execBtn)) elements.push(execBtn);
    if (closeBtn && isVisibleControl(closeBtn)) elements.push(closeBtn);
    return elements;
}

export function cyclePaletteCategory(direction = 1) {
    const filterContainer = document.getElementById('PaletteCategoryFilters');
    if (!filterContainer) return;
    const chips = Array.from(filterContainer.querySelectorAll('.palette-filter-chip'));
    if (chips.length === 0) return;

    const currentActive = filterContainer.querySelector('.palette-filter-chip.active');
    const currentIndex = currentActive ? chips.indexOf(currentActive) : 0;
    const nextIndex = (currentIndex + direction + chips.length) % chips.length;
    const nextChip = chips[nextIndex];

    chips.forEach(c => {
        const isMatch = (c === nextChip);
        c.classList.toggle('active', isMatch);
        c.setAttribute('tabindex', isMatch ? '0' : '-1');
    });
    activeCategoryFilter = nextChip.dataset.category || 'all';

    const input = document.getElementById('PaletteInput');
    filterPaletteCommands(input ? input.value : '');
    if (document.activeElement && document.activeElement.classList.contains('palette-filter-chip')) {
        nextChip.focus();
    }
}

if (typeof window !== 'undefined') {
    window.cyclePaletteCategory = cyclePaletteCategory;
}

let lastHandledPaletteEvent = null;

export function handlePaletteInputNavigation(e) {
    if (!e || e === lastHandledPaletteEvent) return;
    lastHandledPaletteEvent = e;

    const total = (state.paletteMatches && state.paletteMatches.length) || 0;
    const input = document.getElementById('PaletteInput');
    const isInputFocused = (document.activeElement === input);

    if (e.key === 'Tab') {
        const focusables = getCommandPaletteFocusableElements();
        if (focusables.length === 0) return;

        e.preventDefault();
        const currentActive = document.activeElement;
        const currentIndex = focusables.indexOf(currentActive);

        if (!e.shiftKey) {
            const nextIndex = (currentIndex === -1 || currentIndex === focusables.length - 1)
                ? 0
                : currentIndex + 1;
            focusables[nextIndex].focus();
        } else {
            const prevIndex = (currentIndex <= 0)
                ? focusables.length - 1
                : currentIndex - 1;
            focusables[prevIndex].focus();
        }
        return;
    }

    if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeCommandPalette();
        return;
    }

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (total > 0) {
            state.paletteSelectionIdx = (state.paletteSelectionIdx + 1) % total;
            updatePaletteVisualSelection(true);
        }
        return;
    }

    if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (total > 0) {
            state.paletteSelectionIdx = (state.paletteSelectionIdx - 1 + total) % total;
            updatePaletteVisualSelection(true);
        }
        return;
    }

    if (e.key === 'PageDown') {
        e.preventDefault();
        if (total > 0) {
            state.paletteSelectionIdx = Math.min(total - 1, state.paletteSelectionIdx + 5);
            updatePaletteVisualSelection(true);
        }
        return;
    }

    if (e.key === 'PageUp') {
        e.preventDefault();
        if (total > 0) {
            state.paletteSelectionIdx = Math.max(0, state.paletteSelectionIdx - 5);
            updatePaletteVisualSelection(true);
        }
        return;
    }

    if (e.key === 'Home') {
        if (!isInputFocused) {
            e.preventDefault();
            if (total > 0) {
                state.paletteSelectionIdx = 0;
                updatePaletteVisualSelection(true);
            }
        }
        return;
    }

    if (e.key === 'End') {
        if (!isInputFocused) {
            e.preventDefault();
            if (total > 0) {
                state.paletteSelectionIdx = total - 1;
                updatePaletteVisualSelection(true);
            }
        }
        return;
    }

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (!isInputFocused) {
            e.preventDefault();
            cyclePaletteCategory(e.key === 'ArrowRight' ? 1 : -1);
        }
        return;
    }

    if (e.key === 'Enter') {
        const closeBtn = document.getElementById('ClosePaletteBtn');
        if (document.activeElement === closeBtn) {
            e.preventDefault();
            closeCommandPalette();
            return;
        }
        e.preventDefault();
        executePaletteSelection(input ? input.value.trim() : '');
    }
}

function executeTerminalFallback(rawInputText) {
    if (!rawInputText) return;
    const finalCommandToCopy = prepareTerminalCommand(rawInputText);
    if (!finalCommandToCopy) return;

    if (window.miseAPI && typeof window.miseAPI.executeTerminalCommand === 'function') {
        window.miseAPI.executeTerminalCommand(finalCommandToCopy);
    }
}

export function executePaletteSelection(rawInputText) {
    const targetCommand = state.paletteMatches[state.paletteSelectionIdx];
    
    closeCommandPalette();

    if (targetCommand) {
        if (targetCommand.id !== 'terminal-fallback') {
            recordRecentCommand(targetCommand.id);
        }
        if (typeof targetCommand.action === 'function') {
            targetCommand.action();
            returnFocusToWebview();
            return;
        }
        if (typeof targetCommand === 'string' && commandRegistry[targetCommand]) {
            commandRegistry[targetCommand]();
            returnFocusToWebview();
            return;
        }
    }

    if (rawInputText) {
        executeTerminalFallback(rawInputText);
    }
    returnFocusToWebview();
}

export function setupCommandPaletteOverlayListeners() {
    const overlay = document.getElementById('CommandPaletteOverlay');
    if (overlay) {
        overlay.addEventListener('mousedown', (e) => {
            if (e.target === overlay) {
                closeCommandPalette();
            }
        });
        overlay.addEventListener('keydown', handlePaletteInputNavigation);
        overlay.onkeydown = handlePaletteInputNavigation;
    }

    const input = document.getElementById('PaletteInput');
    if (input) {
        input.addEventListener('input', () => {
            filterPaletteCommands(input.value);
        });
    }

    const closeBtn = document.getElementById('ClosePaletteBtn');
    if (closeBtn) {
        closeBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            closeCommandPalette();
        };
    }

    const filterContainer = document.getElementById('PaletteCategoryFilters');
    if (filterContainer) {
        filterContainer.addEventListener('click', (e) => {
            const chip = e.target.closest('.palette-filter-chip');
            if (!chip) return;
            activeCategoryFilter = chip.dataset.category || 'all';
            filterContainer.querySelectorAll('.palette-filter-chip').forEach(c => {
                const isMatch = (c === chip);
                c.classList.toggle('active', isMatch);
                c.setAttribute('tabindex', isMatch ? '0' : '-1');
            });
            const inputEl = document.getElementById('PaletteInput');
            filterPaletteCommands(inputEl ? inputEl.value : '');
            if (inputEl) inputEl.focus();
        });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        setupPreferencesListeners();
        setupCommandPaletteOverlayListeners();
    });
} else {
    setupPreferencesListeners();
    setupCommandPaletteOverlayListeners();
}
