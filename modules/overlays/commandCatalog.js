// modules/overlays/commandCatalog.js
// Static Command Palette definitions, compiled registry, shortcut formatting, and recent history

import { state } from '../state.js';
import { getActiveWebview, escapeHtml } from '../utils.js';
import { spawnTabWithUrl, spawnNewBlankTab, handleTabRemoval, hibernateInactiveTabs, wakeAllTabsInWorkspace } from '../webview.js';
import { toggleBookmarksOverlay, promptQuickmark, addCurrentPageToBookmarks } from './bookmarks.js';
import { launchEmailComposer } from '../emailHandler.js';
import { setWebRTCPolicy, inspectWebRTCStatus, cycleWebRTCPolicy, toggleWebRTCProtection } from '../webrtcController.js';
import { togglePreferencesView, returnFocusToWebview } from './preferences.js';

const openGuideTab = (fnName, pathFnName) => {
    if (typeof window[fnName] === 'function') {
        window[fnName]();
    } else if (window.miseAPI && typeof window.miseAPI[pathFnName] === 'function') {
        const url = window.miseAPI[pathFnName]();
        if (url) spawnTabWithUrl(url);
    }
};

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
        action: () => getActiveWebview()?.reload()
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
        action: () => { const wv = getActiveWebview(); if (wv) wv.setAudioMuted(!wv.isAudioMuted()); }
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
        action: () => { const wv = getActiveWebview(); if (wv) wv.setZoomLevel(0); }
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
        action: () => (document.querySelector('#TabList li.selected') || document.querySelector('#TabList li'))?.focus()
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
        action: () => (document.getElementById('back-btn') || document.getElementById('toggle-nav-btn'))?.focus()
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
        id: 'toggle-notes', title: 'Toggle Notes & Reminders', category: 'Tools & Notes',
        icon: 'fa-solid fa-note-sticky', actionId: 'toggle-notes', shortcut: 'Ctrl+N',
        desc: 'Open local-first Notes and Reminders manager (~/.config/mise-browser/notes/)',
        details: 'Opens an integrated local file manager for Markdown notes and scheduled reminders stored strictly on your device.',
        tip: 'Press Ctrl+N to browse notes, write Markdown, or schedule local reminders.',
        keywords: ['notes', 'reminders', 'scratchpad', 'markdown', 'memo', 'write', 'schedule'], action: () => window.toggleNotesOverlay && window.toggleNotesOverlay()
    },
    {
        id: 'create-new-note', title: 'Create New Note', category: 'Tools & Notes', icon: 'fa-solid fa-file-circle-plus',
        desc: 'Open an empty Markdown note in Notes and Reminders',
        details: 'Opens the integrated Markdown editor with a blank document and prompts for a file name on save.',
        tip: 'Ideal for starting a standalone .md note inside ~/.config/mise-browser/notes/.',
        keywords: ['note', 'create', 'new', 'markdown', 'write'], action: () => window.openCreateNoteFromOutside && window.openCreateNoteFromOutside()
    },
    {
        id: 'create-new-reminder', title: 'Create New Reminder', category: 'Tools & Notes', icon: 'fa-regular fa-bell',
        desc: 'Schedule a local-first reminder with desktop notification',
        details: 'Opens the Create Reminder modal to set a reminder name, message, and local date and time.',
        tip: 'Reminders stay 100% local and fire native notifications plus Notifications Overlay entries.',
        keywords: ['reminder', 'create', 'new', 'schedule', 'notification', 'alarm'], action: () => window.openCreateReminderFromOutside && window.openCreateReminderFromOutside()
    },
    {
        id: 'save-selection-to-notes', title: 'Save Selected Text to New Note', category: 'Tools & Notes', icon: 'fa-solid fa-highlighter', actionId: 'save-selection-to-notes', shortcut: 'Ctrl+Shift+C',
        desc: 'Open Notes and Reminders with selected page text in a new note', details: 'Captures highlighted text on the active tab and opens it inside a new Markdown note ready for editing and saving.', tip: 'Select any text and press Ctrl+Shift+C or right-click Save to Notes.',
        keywords: ['save', 'selection', 'clipping', 'quote', 'note', 'highlight'], action: () => window.appendSelectionToNotes && window.appendSelectionToNotes()
    },
    {
        id: 'export-reader-to-notes', title: 'Export Article to Quick Notes', category: 'Tools & Notes',
        icon: 'fa-solid fa-file-export', actionId: 'export-reader-to-notes', shortcut: 'Ctrl+Shift+E',
        desc: 'Append active Reader View article or page clipping to notes/Quick Notes.md',
        details: 'Distills the active article into clean Markdown and appends it to your local notes/Quick Notes.md file with citation details.',
        tip: 'Press Ctrl+Shift+E while reading an article to save it to your notes without leaving the page.',
        keywords: ['notes', 'export', 'reader', 'article', 'save', 'markdown', 'clipping'], action: () => window.exportActiveTabToNotes && window.exportActiveTabToNotes()
    },
    {
        id: 'export-reader-to-external', title: 'Export Article to External Note App', category: 'Tools & Notes',
        icon: 'fa-solid fa-arrow-up-right-from-square', actionId: 'export-reader-to-external',
        desc: 'Save active article as standalone Markdown file and open in your preferred notes tool',
        details: 'Exports the active article into ~/.config/mise-browser/clippings/ and launches your configured external note application (Obsidian, Logseq, Neovim, etc.).',
        tip: 'Configure your external note command in Preferences to open clippings directly in your favourite editor.',
        keywords: ['export', 'external', 'obsidian', 'logseq', 'nvim', 'notes', 'clipping'], action: () => window.exportActiveTabToExternal && window.exportActiveTabToExternal()
    },
    {
        id: 'open-notes-external', title: 'Open Quick Notes in External Application', category: 'Tools & Notes',
        icon: 'fa-solid fa-arrow-up-right-from-square', actionId: 'open-notes-external',
        desc: 'Open notes/Quick Notes.md in your preferred notes app or system editor',
        details: 'Launches your configured external note command or system default Markdown editor with notes/Quick Notes.md.',
        tip: 'Allows editing your notes in Obsidian, Neovim, VS Code, or your desktop Markdown editor.',
        keywords: ['notes', 'external', 'obsidian', 'open', 'editor', 'markdown'], action: () => window.openNotesInExternalApp && window.openNotesInExternalApp()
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
        action: () => typeof window.triggerMediaOffloadForActiveTab === 'function' && window.triggerMediaOffloadForActiveTab()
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
        action: () => typeof window.toggleQrModal === 'function' && window.toggleQrModal()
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
        action: () => typeof window.toggleCertificateModal === 'function' && window.toggleCertificateModal()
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
        action: () => (window.togglePrivateWorkspace || window.handlePrivateBrowsingStateShift)?.()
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
        action: async () => window.testCleanGoogleSignIn && window.testCleanGoogleSignIn()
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
        action: () => openGuideTab('openWelcomeTab', 'getWelcomePath')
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
        action: () => openGuideTab('openWhatsNewTab', 'getWhatsNewPath')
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
        action: () => launchEmailComposer()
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

export async function loadDynamicKeybinds() {
    if (typeof window.miseAPI?.getKeybinds !== 'function') return;
    try { dynamicKeybinds = (await window.miseAPI.getKeybinds()) || {}; } catch (e) {}
}

export function getCommandShortcut(cmd) {
    if (cmd && cmd.actionId && Object.hasOwn(dynamicKeybinds, cmd.actionId)) {
        return dynamicKeybinds[cmd.actionId];
    }
    return (cmd && cmd.shortcut) || '';
}

export function formatShortcutBadges(shortcut) {
    if (!shortcut) return '';
    const list = Array.isArray(shortcut) ? shortcut : [shortcut];
    return list.map(b => `<kbd class="shortcut-badge">${escapeHtml(String(b).replace(/\+/g, ' + '))}</kbd>`)
        .join('<span class="shortcut-sep">/</span>');
}

export function recordRecentCommand(cmdId) {
    if (!cmdId) return;
    try {
        const stored = JSON.parse(localStorage.getItem('mise_recent_commands') || '[]');
        localStorage.setItem('mise_recent_commands', JSON.stringify([cmdId, ...stored.filter(id => id !== cmdId)].slice(0, 4)));
    } catch (e) {}
}

export function getRecentCommands() {
    try {
        const stored = JSON.parse(localStorage.getItem('mise_recent_commands') || '[]');
        return stored.map(id => COMMAND_DEFINITIONS.find(c => c.id === id)).filter(Boolean);
    } catch (e) {
        return [];
    }
}
