// preload.js
const { contextBridge, ipcRenderer } = require('electron');

let pendingSessionPayload = null;
let sessionSaveTimer = null;
let sessionUnloadBound = false;

function flushPendingPreloadSessionSave() {
    if (sessionSaveTimer !== null) {
        clearTimeout(sessionSaveTimer);
        sessionSaveTimer = null;
    }
    if (pendingSessionPayload !== null) {
        const payload = pendingSessionPayload;
        pendingSessionPayload = null;
        return ipcRenderer.invoke('save-session', payload);
    }
    return Promise.resolve(true);
}

// Preload private API exposure
contextBridge.exposeInMainWorld('miseAPI', {
    getSession: () => ipcRenderer.invoke('get-session'),
    getSessionRecoveryStatus: () => ipcRenderer.invoke('get-session-recovery-status'),
    saveSession: (sessionData) => {
        pendingSessionPayload = sessionData;
        if (!sessionUnloadBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            sessionUnloadBound = true;
            window.addEventListener('beforeunload', () => {
                flushPendingPreloadSessionSave().catch(() => {});
            });
        }
        if (sessionSaveTimer === null) {
            sessionSaveTimer = setTimeout(() => {
                sessionSaveTimer = null;
                flushPendingPreloadSessionSave().catch(() => {});
            }, 200);
        }
        return Promise.resolve(true);
    },
    getWebviewPreloadPath: () => ipcRenderer.sendSync('get-webview-preload-path'),
    getPdfViewerPath: () => ipcRenderer.sendSync('get-pdf-viewer-path'),
    getPdfViewerUrl: (targetUrl) => ipcRenderer.sendSync('get-pdf-viewer-url', targetUrl),
    getWhatsNewPath: () => ipcRenderer.sendSync('get-whats-new-path'),
    getWelcomePath: () => ipcRenderer.sendSync('get-welcome-path'),
    getNewTabUrl: () => ipcRenderer.sendSync('get-new-tab-url'),
    getErrorPageUrl: (targetUrl, errorCode, errorDesc) => ipcRenderer.sendSync('get-error-page-url', targetUrl, errorCode, errorDesc),
    trustCertificateHost: (host) => ipcRenderer.invoke('trust-certificate-host', host),
    isCertificateTrustedHost: (host) => ipcRenderer.sendSync('is-certificate-trusted-host', host),
    inspectSiteCertificate: (options) => ipcRenderer.invoke('inspect-site-certificate', options),
    revokeCertificateHost: (host) => ipcRenderer.invoke('revoke-certificate-host', host),
    isLocalOrPrivateHost: (host) => ipcRenderer.sendSync('is-local-or-private-host', host),
    validateLocalDocumentPath: (targetPath) => ipcRenderer.sendSync('validate-local-document-path', targetPath),
    isAllowedLocalDocumentUrl: (url) => ipcRenderer.sendSync('is-allowed-local-document-url', url),
    readHinterCode: () => ipcRenderer.invoke('read-hinter-code'),
    readReaderCode: () => ipcRenderer.invoke('read-reader-code'),
    getBrowserSettings: () => ipcRenderer.invoke('get-browser-settings'),
    getSystemPolicyStatus: () => ipcRenderer.invoke('get-system-policy-status'),
    getPreferencesLockStatus: () => ipcRenderer.invoke('preferences-lock:get-status'),
    setupPreferencesLock: (payload) => ipcRenderer.invoke('preferences-lock:setup', payload),
    updatePreferencesLock: (payload) => ipcRenderer.invoke('preferences-lock:update', payload),
    disablePreferencesLock: (currentPassword) => ipcRenderer.invoke('preferences-lock:disable', currentPassword),
    unlockPreferencesLock: (password) => ipcRenderer.invoke('preferences-lock:unlock', password),
    lockPreferencesLock: () => ipcRenderer.invoke('preferences-lock:lock'),
    getAdaptiveEngineProfile: () => ipcRenderer.invoke('get-adaptive-engine-profile'),
    saveBrowserSettings: (cfg) => ipcRenderer.invoke('save-browser-settings', cfg),
    updateBrowserSettings: (cfg) => ipcRenderer.invoke('update-browser-settings', cfg),
    toggleGlobalNotifications: (enabled) => ipcRenderer.invoke('toggle-global-notifications', enabled),
    getGlobalNotificationsState: () => ipcRenderer.invoke('get-global-notifications-state'),
    clearDomainCookies: (data) => ipcRenderer.invoke('clear-domain-cookies', data),
    clearActiveCache: (options) => ipcRenderer.invoke('clear-active-cache', options),
    getWorkspaceCookieCounts: (workspaces) => ipcRenderer.invoke('get-workspace-cookie-counts', workspaces),
    clearWorkspaceCookies: (workspace) => ipcRenderer.invoke('clear-workspace-cookies', workspace),
    getWorkspaceCacheSizes: (workspaces) => ipcRenderer.invoke('get-workspace-cache-sizes', workspaces),
    purgeWorkspaceCache: (workspace) => ipcRenderer.invoke('purge-workspace-cache', { workspace }),
    executeTerminalCommand: (commandStr) => ipcRenderer.send('execute-terminal-command', commandStr),
    searchHistory: (query) => ipcRenderer.invoke('search-history', query),
    purgeHistory: () => ipcRenderer.invoke('purge-history'),
    deleteHistoryItem: (target) => ipcRenderer.invoke('delete-history-item', target),
    markNextWebviewEphemeral: (targetUrl) => ipcRenderer.send('mark-next-webview-ephemeral', targetUrl),
    setNativeTheme: (mode) => ipcRenderer.send('set-native-theme', mode),
    readNotes: () => ipcRenderer.invoke('read-notes'),
    saveNotes: (content) => ipcRenderer.invoke('save-notes', content),
    openNotesInExternalApp: () => ipcRenderer.invoke('open-notes-in-external-app'),
    listNotes: () => ipcRenderer.invoke('notes-list'),
    readNoteFile: (filename) => ipcRenderer.invoke('notes-read-file', filename),
    saveNoteFile: (payload) => ipcRenderer.invoke('notes-save-file', payload),
    createUniqueNoteFile: (payload) => ipcRenderer.invoke('notes-create-unique-file', payload),
    renameNoteFile: (oldFilename, newRawName) => ipcRenderer.invoke('notes-rename-file', oldFilename, newRawName),
    deleteNoteFile: (filename) => ipcRenderer.invoke('notes-delete-file', filename),
    appendToDefaultNote: (snippet) => ipcRenderer.invoke('notes-append-default', snippet),
    openNoteFileExternal: (filename) => ipcRenderer.invoke('notes-open-file-external', filename),
    openNotesFolderExternal: () => ipcRenderer.invoke('notes-open-folder-external'),
    listReminders: () => ipcRenderer.invoke('reminders-list'),
    saveReminder: (payload) => ipcRenderer.invoke('reminders-save', payload),
    updateReminder: (id, patch) => ipcRenderer.invoke('reminders-update', id, patch),
    deleteReminder: (id) => ipcRenderer.invoke('reminders-delete', id),
    markReminderDone: (id) => ipcRenderer.invoke('reminders-mark-done', id),
    checkOverdueReminders: () => ipcRenderer.invoke('reminders-check-overdue'),
    onReminderTriggered: (callback) => {
        const handler = (event, payload) => callback(payload);
        ipcRenderer.on('reminder-triggered', handler);
        return () => ipcRenderer.removeListener('reminder-triggered', handler);
    },
    exportArticleToExternal: (data) => ipcRenderer.invoke('export-article-to-external', data),
    readBookmarks: () => ipcRenderer.invoke('read-bookmarks'),
    saveBookmarks: (data) => ipcRenderer.invoke('save-bookmarks', data),
    readQuickmarks: () => ipcRenderer.invoke('read-quickmarks'),
    saveQuickmarks: (data) => ipcRenderer.invoke('save-quickmarks', data),
    readNotifications: () => ipcRenderer.invoke('read-notifications'),
    saveNotifications: (data) => ipcRenderer.invoke('save-notifications', data),
    onMasterShortcut: (callback) => {
        ipcRenderer.on('master-shortcut', (event, action, ...args) => callback(action, ...args));
    },
    signalRendererReady: () => ipcRenderer.send('renderer-ready'),
    toggleMenuBar: () => ipcRenderer.send('toggle-menu-bar'),
    getKeybinds: () => ipcRenderer.invoke('get-keybinds'),
    getDefaultKeybinds: () => ipcRenderer.invoke('get-default-keybinds'),
    saveKeybinds: (binds) => ipcRenderer.invoke('save-keybinds', binds),
    getActionMetadata: () => ipcRenderer.invoke('get-action-metadata'),
    reloadKeybinds: () => ipcRenderer.invoke('reload-keybinds'),
    getVimKeybinds: () => ipcRenderer.invoke('get-vim-keybinds'),
    getDefaultVimKeybinds: () => ipcRenderer.invoke('get-default-vim-keybinds'),
    getVimActionMetadata: () => ipcRenderer.invoke('get-vim-action-metadata'),
    saveVimKeybinds: (binds) => ipcRenderer.invoke('save-vim-keybinds', binds),
    resetVimKeybinds: () => ipcRenderer.invoke('reset-vim-keybinds'),
    setKeybindCaptureActive: (active) => ipcRenderer.send('set-keybind-capture-active', Boolean(active)),
    focusWebview: (webContentsId) => ipcRenderer.send('focus-webview', webContentsId),
    getWorkspacePartition: (name) => ipcRenderer.invoke('get-workspace-partition', name),
    flushSessionStore: async (context) => {
        await flushPendingPreloadSessionSave().catch(() => {});
        return ipcRenderer.invoke('flush-session-store', context);
    },
    onDownloadStarted: (callback) => {
        const handler = (event, data) => callback(data);
        ipcRenderer.on('download-started', handler);
        return () => ipcRenderer.removeListener('download-started', handler);
    },
    onDownloadProgress: (callback) => {
        const handler = (event, data) => callback(data);
        ipcRenderer.on('download-progress', handler);
        return () => ipcRenderer.removeListener('download-progress', handler);
    },
    onDownloadDone: (callback) => {
        const handler = (event, data) => callback(data);
        ipcRenderer.on('download-done', handler);
        return () => ipcRenderer.removeListener('download-done', handler);
    },
    cancelDownload: (id) => ipcRenderer.invoke('cancel-download', id),
    openDownload: (filePath) => ipcRenderer.invoke('open-download', filePath),
    revealDownload: (filePath) => ipcRenderer.invoke('reveal-download', filePath),
    getActiveDownloads: () => ipcRenderer.invoke('get-active-downloads'),
    getAppVersion: () => ipcRenderer.invoke('get-app-version'),
    getUserContentForUrl: (url, workspace) => ipcRenderer.invoke('get-user-content-for-url', url, workspace),
    getUserStylesForUrl: (url, workspace) => ipcRenderer.invoke('get-user-styles-for-url', url, workspace),
    reloadUserContent: () => ipcRenderer.invoke('reload-user-content'),
    openUserScriptsDir: () => ipcRenderer.invoke('open-user-scripts-dir'),
    openUserStylesDir: () => ipcRenderer.invoke('open-user-styles-dir'),
    openUserScriptStorageDir: () => ipcRenderer.invoke('open-user-script-storage-dir'),
    getUserContentSummary: (url, workspace) => ipcRenderer.invoke('get-user-content-summary', url, workspace),
    setUserContentEnabled: (kind, filename, enabled) => ipcRenderer.invoke('set-user-content-enabled', { kind, filename, enabled }),
    setUserContentWorkspaceOverride: (workspace, kind, filename, enabled) => ipcRenderer.invoke('set-user-content-workspace-override', { workspace, kind, filename, enabled }),
    checkUserScriptUpdate: (filename) => ipcRenderer.invoke('check-user-script-update', filename),
    deleteUserContentItem: (kind, filename) => ipcRenderer.invoke('delete-user-content-item', { kind, filename }),
    openUserContentFile: (kind, filename) => ipcRenderer.invoke('open-user-content-file', { kind, filename }),
    inspectUserContentItem: (kind, filename) => ipcRenderer.invoke('user-content:inspect-item', { kind, filename }),
    getUserContentStarter: (kind) => ipcRenderer.invoke('get-user-content-starter', kind),
    prepareUserContentReview: (payload) => ipcRenderer.invoke('prepare-user-content-review', payload),
    installUserContent: (payload) => ipcRenderer.invoke('install-user-content', payload),
    importUserContentFile: (kind) => ipcRenderer.invoke('import-user-content-file', { kind }),
    compactMemory: () => ipcRenderer.invoke('compact-memory'),
    checkForUpdates: (manual) => ipcRenderer.invoke('check-for-updates', manual),
    quitAndInstall: () => ipcRenderer.invoke('quit-and-install'),
    openExternal: (url) => ipcRenderer.invoke('open-external', url),
    onUpdateAvailable: (callback) => {
        const handler = (event, info) => callback(info);
        ipcRenderer.on('update-available', handler);
        return () => ipcRenderer.removeListener('update-available', handler);
    },
    onUpdateDownloadProgress: (callback) => {
        const handler = (event, progress) => callback(progress);
        ipcRenderer.on('update-download-progress', handler);
        return () => ipcRenderer.removeListener('update-download-progress', handler);
    },
    onUpdateDownloaded: (callback) => {
        const handler = (event, info) => callback(info);
        ipcRenderer.on('update-downloaded', handler);
        return () => ipcRenderer.removeListener('update-downloaded', handler);
    },
    onUpdateError: (callback) => {
        const handler = (event, err) => callback(err);
        ipcRenderer.on('update-error', handler);
        return () => ipcRenderer.removeListener('update-error', handler);
    },
    onUserContentUpdated: (callback) => {
        const handler = (event, kind) => callback(kind);
        ipcRenderer.on('user-content-updated', handler);
        return () => ipcRenderer.removeListener('user-content-updated', handler);
    },
    onUserContentInstallPrompt: (callback) => {
        const handler = (event, review) => callback(review);
        ipcRenderer.on('user-content-install-prompt', handler);
        return () => ipcRenderer.removeListener('user-content-install-prompt', handler);
    },
    getSystemDiagnostics: (sessionStats) => ipcRenderer.invoke('get-system-diagnostics', sessionStats),
    clearDiagnosticsLogs: () => ipcRenderer.invoke('clear-diagnostics-logs'),
    setDiagnosticsEnabled: (enabled) => ipcRenderer.invoke('set-diagnostics-enabled', enabled),
    logDiagnosticsEvent: (eventData) => ipcRenderer.invoke('log-diagnostics-event', eventData),
    clearGoogleAuthCookies: (partitionName) => ipcRenderer.invoke('clear-google-auth-cookies', partitionName),
    minimizeWindow: () => ipcRenderer.send('window-minimize'),
    toggleMaximizeWindow: () => ipcRenderer.send('window-toggle-maximize'),
    closeWindow: () => ipcRenderer.send('window-close'),
    isWindowMaximized: () => ipcRenderer.invoke('window-is-maximized'),
    onWindowMaximizedChange: (callback) => {
        const handler = (event, isMax) => callback(isMax);
        ipcRenderer.on('window-maximized-state', handler);
        return () => ipcRenderer.removeListener('window-maximized-state', handler);
    },
    getPermissionsVault: () => ipcRenderer.invoke('get-permissions-vault'),
    getDomainPermissions: (domain) => ipcRenderer.invoke('get-domain-permissions', domain),
    setDomainPermission: (domain, capability, state) => ipcRenderer.invoke('set-domain-permission', domain, capability, state),
    revokeDomainPermissions: (domain) => ipcRenderer.invoke('revoke-domain-permissions', domain),
    clearAllPermissions: () => ipcRenderer.invoke('clear-all-permissions'),
    resolvePermissionPrompt: (requestId, allow, remember) => ipcRenderer.invoke('resolve-permission-prompt', { requestId, allow, remember }),
    onPermissionPromptRequested: (callback) => {
        const handler = (event, requestData) => callback(requestData);
        ipcRenderer.on('permission-prompt-requested', handler);
        return () => ipcRenderer.removeListener('permission-prompt-requested', handler);
    },
    getFilterListsStatus: () => ipcRenderer.invoke('get-filter-lists-status'),
    refreshFilterLists: () => ipcRenderer.invoke('refresh-filter-lists'),
    getThreatShieldStatus: () => ipcRenderer.invoke('get-threat-shield-status'),
    bypassThreatHost: (host) => ipcRenderer.invoke('threat-shield-bypass-host', host),
    refreshThreatShield: () => ipcRenderer.invoke('threat-shield-refresh'),
    onThreatSubresourceBlocked: (callback) => {
        const handler = (event, payload) => callback(payload);
        ipcRenderer.on('threat-shield-subresource-blocked', handler);
        return () => ipcRenderer.removeListener('threat-shield-subresource-blocked', handler);
    },
    getBlockedDomains: () => ipcRenderer.invoke('get-blocked-domains'),
    addBlockedDomain: (domain) => ipcRenderer.invoke('add-blocked-domain', domain),
    removeBlockedDomain: (domain) => ipcRenderer.invoke('remove-blocked-domain', domain),
    onBlockedDomainIntercepted: (callback) => {
        const handler = (_event, payload) => callback(payload);
        ipcRenderer.on('blocked-domain-intercepted', handler);
        return () => ipcRenderer.removeListener('blocked-domain-intercepted', handler);
    },
    getMediaOffloadStatus: () => ipcRenderer.invoke('get-media-offload-status'),
    launchMediaOffload: (url) => ipcRenderer.invoke('launch-media-offload', url),
    isCandidateMediaUrl: (url) => ipcRenderer.sendSync('is-candidate-media-url', url),
    getTaskManagerMetrics: (options) => ipcRenderer.invoke('get-task-manager-metrics', options),
    translateText: (text, targetLang) => ipcRenderer.invoke('mise:translate-text', { text, targetLang }),
    getTranslationConfig: () => ipcRenderer.invoke('mise:get-translation-config'),
    fetchPartitionFavicon: (url, partition) => ipcRenderer.invoke('fetch-partition-favicon', { url, partition }),
    sentinelGetStatus: (payload) => ipcRenderer.invoke('sentinel:get-status', payload),
    sentinelGetWorkspacePosture: (payload) => ipcRenderer.invoke('sentinel:get-workspace-posture', payload),
    sentinelSetWorkspacePosture: (payload) => ipcRenderer.invoke('sentinel:set-workspace-posture', payload),
    sentinelScanText: (payload) => ipcRenderer.invoke('sentinel:scan-text', payload),
    sentinelDetonateText: (payload) => ipcRenderer.invoke('sentinel:detonate-text', payload),
    sentinelGetFeedAudit: () => ipcRenderer.invoke('sentinel:feed-audit'),
    sentinelBuildRuleCandidate: (payload) => ipcRenderer.invoke('sentinel:build-rule-candidate', payload),
    sentinelScanFile: (payload) => ipcRenderer.invoke('sentinel:scan-file', payload),
    sentinelScanRemoteUrl: (payload) => ipcRenderer.invoke('sentinel:scan-remote-url', payload),
    sentinelPreviewUrl: (payload) => ipcRenderer.invoke('sentinel:preview-url', payload),
    sentinelListQuarantine: () => ipcRenderer.invoke('sentinel:quarantine-list'),
    sentinelRestoreQuarantine: (payload) => ipcRenderer.invoke('sentinel:quarantine-restore', payload),
    sentinelDeleteQuarantine: (payload) => ipcRenderer.invoke('sentinel:quarantine-delete', payload),
    sentinelSanitiseFile: (payload) => ipcRenderer.invoke('sentinel:sanitise-file', payload),
    sentinelExportAuditReceipt: (payload) => ipcRenderer.invoke('sentinel:export-audit-receipt', payload),
    sentinelConfirmOpen: (payload) => ipcRenderer.invoke('sentinel:confirm-open', payload),
    sentinelGetDownloadReport: (payload) => ipcRenderer.invoke('sentinel:get-download-report', payload),
    sentinelPreflightLocalDocument: (payload) => ipcRenderer.invoke('sentinel:preflight-local-document', payload),
    sentinelInspectClipboard: (payload) => ipcRenderer.invoke('sentinel:inspect-clipboard', payload),
    sentinelAllowClipboardCopy: (payload) => ipcRenderer.invoke('sentinel:allow-clipboard-copy', payload),
    sentinelInspectCredentialContext: (payload) => ipcRenderer.invoke('sentinel:inspect-credential-context', payload),
    sentinelAllowSocialOrigin: (payload) => ipcRenderer.invoke('sentinel:allow-social-origin', payload),
    sentinelInspectPageTrap: (payload) => ipcRenderer.invoke('sentinel:inspect-page-trap', payload),
    onSentinelDownloadScan: (callback) => ipcRenderer.on('sentinel-download-scan', (_event, data) => callback(data)),
    onSentinelClipboardWarning: (callback) => ipcRenderer.on('sentinel-clipboard-warning', (_event, data) => callback(data)),
    onSentinelOpenBlocked: (callback) => ipcRenderer.on('sentinel-open-blocked', (_event, data) => callback(data)),
    onSentinelStatusUpdated: (callback) => ipcRenderer.on('sentinel-status-updated', (_event, data) => callback(data)),
    mobileSyncGetStatus: () => ipcRenderer.invoke('mobile-sync:get-status'),
    mobileSyncSetEnabled: (enabled) => ipcRenderer.invoke('mobile-sync:set-enabled', enabled),
    mobileSyncStartPairing: () => ipcRenderer.invoke('mobile-sync:start-pairing'),
    mobileSyncCancelPairing: () => ipcRenderer.invoke('mobile-sync:cancel-pairing'),
    mobileSyncListPeers: () => ipcRenderer.invoke('mobile-sync:list-peers'),
    mobileSyncRenamePeer: (deviceId, name) => ipcRenderer.invoke('mobile-sync:rename-peer', { deviceId, name }),
    mobileSyncRevokePeer: (deviceId) => ipcRenderer.invoke('mobile-sync:revoke-peer', { deviceId }),
    resolveProxyUrl: (payload) => ipcRenderer.invoke('resolve-proxy-url', payload),
    getActiveProxyStatus: (partition) => ipcRenderer.invoke('get-active-proxy-status', partition),
    passwordBridgeGetStatus: () => ipcRenderer.invoke('password-bridge:status'),
    passwordBridgeTestConnection: (override) => ipcRenderer.invoke('password-bridge:test-connection', override),
    passwordBridgeLookup: (url) => ipcRenderer.invoke('password-bridge:lookup', { url }),
    onMobileSyncInbox: (callback) => {
        const handler = (_event, data) => callback(data);
        ipcRenderer.on('mobile-sync-inbox', handler);
        return () => ipcRenderer.removeListener('mobile-sync-inbox', handler);
    }
});

