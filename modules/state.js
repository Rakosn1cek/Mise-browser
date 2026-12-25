// Central state store for browser session, view caches, and overlay states
export const state = {
    sessionState: {
        current_workspace: "Workspace 1",
        workspaces: { "Workspace 1": ["https://duckduckgo.com"] },
        active_tabs: { "Workspace 1": 0 },
        workspace_visuals: {}
    },
    activeViewsCache: {},
    activeTitlesCache: {},
    tabSleepStates: {},
    tabActivityTimestamps: {},
    tabMediaAudible: {},
    tabAudioMuted: {},
    tabPinned: {},
    tabCustomTitles: {},
    tabFavicons: {},
    tabHistory: {},
    closedTabsByWorkspace: {},
    tabDarkReaderStates: {},
    tabTuiStates: {},
    tabZoomFactors: {},
    splitStates: {},
    appVersion: '',
    
    // UI Active Flags
    dashboardActive: false,
    paletteActive: false,
    preferencesActive: false,
    historyActive: false,
    keepHistory: true,
    switchToLinkTab: true,
    addressBarPosition: 'bottom',
    trustedDomains: [],
    trustedDomainsLoaded: false,
    blockedDomains: [],
    blockedDomainModalActive: false,
    globalNotificationsEnabled: true,
    globalPrivateModeActive: false,
    notesActive: false,
    reminderAlertActive: false,
    isEditingNotes: false,
    isNotesExpanded: false,
    notesActiveTab: 'notes',
    notesViewMode: 'manager',
    notesSubModal: null,
    activeNoteFilename: null,
    notesSearchQuery: '',
    notesListCache: [],
    remindersListCache: [],
    notesSelectionIdx: 0,
    remindersSelectionIdx: 0,
    bookmarksActive: false,
    diagnosticsActive: false,
    notificationsActive: false,
    qrModalActive: false,
    taskManagerActive: false,
    translationCardActive: false,
    sentinelEnabled: true,
    sentinelStatusBadge: true,
    sentinelActivePosture: 'standard',
    sentinelWorkspacePostures: {},
    sentinelSessionStats: { scanned: 0, cautioned: 0, blocked: 0, quarantined: 0 },
    sentinelPreclickPreview: false,
    sentinelSocialGuard: false,
    securityConsoleActive: false,
    taskManagerSelectionIdx: 0,
    notificationsFilter: 'all',
    notificationsSelectionIdx: 0,
    awaitingQuickmarkKey: false,
    quickmarkMode: null,

    // Overlay Data Caches
    dashboardItems: [],
    dashboardSelectionIdx: 0,
    dashboardExpandedWorkspaces: {},
    paletteMatches: [],
    paletteSelectionIdx: 0,
    historyResults: [],
    historySelectionIdx: 0,
    addressSuggestions: [],
    addressSelectionIdx: -1,
    customSearchAliases: {},
    
    // Bookmarks and Quickmarks State
    quickmarks: {},
    bookmarks: [],
    bookmarkActiveColumn: 'quickmarks',
    quickmarkSelectionIdx: 0,
    bookmarkSelectionIdx: 0,
    filteredQuickmarksCache: [],
    filteredBookmarksCache: []
};

export const MAX_CLOSED_TABS_PER_WORKSPACE = 20;

export function clearClosedTabsForWorkspace(workspaceName) {
    if (!workspaceName || !state.closedTabsByWorkspace) return;
    delete state.closedTabsByWorkspace[workspaceName];
}

export function migrateClosedTabsWorkspace(oldName, newName) {
    if (!oldName || !newName || oldName === newName || !state.closedTabsByWorkspace) return;
    if (Array.isArray(state.closedTabsByWorkspace[oldName])) {
        state.closedTabsByWorkspace[newName] = state.closedTabsByWorkspace[oldName];
        delete state.closedTabsByWorkspace[oldName];
    }
}

export function clearAllClosedTabs() {
    state.closedTabsByWorkspace = {};
}

let rendererSessionSaveTimer = null;
let rendererSessionUnloadWired = false;

export function flushSessionSave() {
    if (rendererSessionSaveTimer !== null) {
        clearTimeout(rendererSessionSaveTimer);
        rendererSessionSaveTimer = null;
    }
    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
        window.miseAPI.saveSession(state.sessionState);
    }
}

export function scheduleSessionSave(delayMs = 200) {
    if (typeof window === 'undefined' || !window.miseAPI || typeof window.miseAPI.saveSession !== 'function') {
        return;
    }
    if (!rendererSessionUnloadWired && typeof window.addEventListener === 'function') {
        rendererSessionUnloadWired = true;
        window.addEventListener('beforeunload', flushSessionSave);
        window.addEventListener('pagehide', flushSessionSave);
    }
    if (rendererSessionSaveTimer !== null) {
        return;
    }
    rendererSessionSaveTimer = setTimeout(() => {
        rendererSessionSaveTimer = null;
        if (window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
            window.miseAPI.saveSession(state.sessionState);
        }
    }, delayMs);
}
