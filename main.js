const { app, ipcMain, session, nativeTheme, Notification, shell, webContents } = require('electron');

// Single instance lock to prevent duplicate windows when opening external links
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
    app.quit();
}

if (gotSingleInstanceLock) {
    const path = require('node:path');
    const os = require('node:os');
    const v8 = require('node:v8');
    const vm = require('node:vm');

    const security = require('./security');
    const keybinds = require('./keybinds');
    const diagnostics = require('./diagnostics');
    const widevine = require('./main/widevine');
    const config = require('./main/config');
    const { CONFIG_DIR, loadBrowserConfig, updateBrowserConfig, computeAdaptiveEngineProfile, shouldEnableTransparentWindow } = config;
    const sessionStore = require('./main/sessionStore');
    const { checkAndInitializeSentinel, markSentinelState, isCrashRecoveryState, flushSessionToDisk, readCurrentSession } = sessionStore;
    const storage = require('./main/storage');
    const { flushHistoryToDisk } = storage;
    const updater = require('./main/updater');
    const contextMenus = require('./main/contextMenus');
    const systemIpc = require('./main/systemIpc');
    const webContentsPolicy = require('./main/webContentsPolicy');
    const windowManager = require('./main/windowManager');
    const { createMainWindow, getMainWindow, dispatchTabUrl, extractUrlsFromArgs, handleAppAction, registerWindowIpc, isKeybindCaptureActive } = windowManager;
    const permissions = require('./main/permissions');
const preferencesLock = require('./main/preferencesLock');
    const downloads = require('./main/downloads');
    const { installIpcGuard, GUEST_CHANNELS } = require('./main/ipcGuard');
    const { PRIVATE_PARTITION, isPrivateSession, registerPrivateSession } = require('./main/sessionUtils');

    let dohResolverModule, threatShieldModule, threatReputationModule, certInspectorModule, sentinelModule, proxyManagerModule;
    const getDohResolver = () => (dohResolverModule ??= require('./main/dohResolver'));
    const getThreatShield = () => (threatShieldModule ??= require('./main/threatShield')).threatShield;
    const getThreatReputation = () => (threatReputationModule ??= require('./main/threatReputation')).threatReputation;
    const getCertificateInspector = () => (certInspectorModule ??= require('./main/certificateInspector'));
    const getSentinel = () => (sentinelModule ??= require('./main/sentinel/index'));
    const getProxyManager = () => (proxyManagerModule ??= require('./main/proxyManager'));

    installIpcGuard(ipcMain, {
        getMainWindow,
        guestChannels: GUEST_CHANNELS
    });

    // Expose GC in Node main process for memory compaction
    try {
        v8.setFlagsFromString(['-', '-', 'expose-gc'].join(''));
        global.gc = vm.runInNewContext('gc');
    } catch (e) {
        // Ignore if flag modification is not supported
    }

    // Canonical application identity for Wayland and X11 desktop integration
    app.setName('mise-browser');
    app.setAppUserModelId('io.github.rakosn1cek.mise-browser');

    // Initialise keybinds configuration
    keybinds.initializeKeybinds(CONFIG_DIR);

    function initializeEngineSwitches() {
        const cfg = loadBrowserConfig();

        const webrtcPolicy = cfg.webrtc_policy || 'default_public_interface_only';
        const cliWebRTCPolicy = webrtcPolicy === 'disabled' ? 'disable_non_proxied_udp' : webrtcPolicy;
        app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', cliWebRTCPolicy);

        // Privacy and unwanted Web API feature restrictions
        const disabledFeatures = [
            'Translate', 'PrivacySandboxSettings4',
            'PrivacySandboxAdsAPIsOverride', 'PrivacySandboxAdsAPIsM1Override',
            'PrivacySandboxAdsAPIs', 'BrowsingTopics',
            'BrowsingTopicsDocumentAPI', 'Fledge',
            'FencedFrames', 'SharedStorage', 'PrivateAggregationApi',
            'InterestGroupStorage', 'AttributionReportingCrossAppWeb',
            'WebUSB', 'WebBluetooth', 'Serial',
            'GenericSensor', 'Vulkan',
            'VulkanFromANGLE', 'DefaultANGLEVulkan',
            'WebGPU', 'SkiaGraphite'
        ];
        app.commandLine.appendSwitch('disable-features', disabledFeatures.join(','));
        app.commandLine.appendSwitch('disable-vulkan-surface');
        if (process.platform === 'linux' && shouldEnableTransparentWindow(cfg)) {
            app.commandLine.appendSwitch('enable-transparent-visuals');
        }

        if (cfg.disable_gpu) {
            app.commandLine.appendSwitch('disable-gpu');
            app.commandLine.appendSwitch('disable-gpu-compositing');
        } else {
            if (process.platform === 'linux') {
                if (cfg.ignore_gpu_blocklist === true) {
                    app.commandLine.appendSwitch('ignore-gpu-blocklist');
                }
                app.commandLine.appendSwitch('enable-gpu-rasterization');
                app.commandLine.appendSwitch('enable-zero-copy');
                app.commandLine.appendSwitch('enable-native-gpu-memory-buffers');
                app.commandLine.appendSwitch('enable-accelerated-video-decode');
                // Kept VA-API hardware decode/encode and CanvasOopRasterization for parallel GPU tile rasterization
                app.commandLine.appendSwitch('enable-features', 'VaapiVideoDecoder,VaapiVideoEncoder,CanvasOopRasterization,TLSExtensionGrease');
            } else {
                app.commandLine.appendSwitch('enable-gpu-rasterization');
                app.commandLine.appendSwitch('enable-features', 'TLSExtensionGrease');
            }
        }

        if (cfg.background_throttling) {
            app.commandLine.appendSwitch('enable-background-timer-throttling');
        }

        const engineProfile = computeAdaptiveEngineProfile({
            totalMemBytes: os.totalmem(),
            cpuCount: (os.cpus() || []).length,
            platform: process.platform,
            cfg
        });

        // Hardware-adaptive compositor texture and renderer process limits
        app.commandLine.appendSwitch('force-gpu-mem-available-mb', String(engineProfile.gpuMemMb));
        app.commandLine.appendSwitch('renderer-process-limit', String(engineProfile.processLimit));
        if (!cfg.smooth_scrolling) {
            app.commandLine.appendSwitch('disable-smooth-scrolling');
        }
        app.commandLine.appendSwitch('enable-strict-mixed-content-checking');
        app.commandLine.appendSwitch('log-level', '3');
        app.commandLine.appendSwitch('disable-speech-api');

        // Hardware-adaptive per-partition disk and media cache caps
        app.commandLine.appendSwitch('disk-cache-size', String(engineProfile.diskCacheBytes));
        app.commandLine.appendSwitch('media-cache-size', String(engineProfile.mediaCacheBytes));

        // Google sign-in needs Electron's own identity, see security.js
        security.setGoogleSignInUserAgent(app.userAgentFallback);

        // Standardise baseline User-Agent string across all renderers and network requests
        const realChromeMajor = (process.versions && process.versions.chrome) ? process.versions.chrome.split('.')[0] : '132';
        app.userAgentFallback = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${realChromeMajor}.0.0.0 Safari/537.36`;

        // Detect host Widevine CDM and register switches before ready
        widevine.initializeWidevine(app);
    }

    initializeEngineSwitches();

    contextMenus.setMainWindowGetter(getMainWindow);

    // Queue initial command line URLs received on cold start
    const coldBootCfg = loadBrowserConfig();
    security.setAllowLocalDocuments(coldBootCfg.allow_local_documents === true);
    security.setUrlTrackingProtection(coldBootCfg.url_tracking_protection === true);
    security.setBlockedDomains(coldBootCfg.blocked_domains || []);
    storage.setKeepHistoryEnabled(coldBootCfg.keep_history !== false);
    extractUrlsFromArgs(process.argv).forEach(url => {
        if (security.isSafeTabUrl(url) || security.isAllowedLocalDocumentUrl(url)) dispatchTabUrl(url);
    });

    let globalNotificationsEnabled = coldBootCfg.global_notifications_enabled !== false;

    function sendSystemNotification(title, body, { force = false } = {}) {
        if ((!globalNotificationsEnabled && !force) || !Notification.isSupported()) return;
        const notification = new Notification({
            title, body,
            icon: path.join(__dirname, 'assets', 'icons', 'Mise-logo256.png'),
            urgency: 'low', silent: true
        });
        notification.show();
    }

    // Generates a filesystem-safe persistent container partition string for a workspace
    function getWorkspacePartition(workspaceName) {
        if (!workspaceName) return 'persist:default';
        if (String(workspaceName).trim().toLowerCase() === 'private') return 'MisePrivateProfile';
        const clean = String(workspaceName).trim().toLowerCase().replace(/[^a-z0-9_-]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
        return `persist:${clean || 'default'}`;
    }

    function resolvePartitionSession(part) {
        if (!security.isValidPartitionName(part)) throw new Error('Invalid partition');
        const sess = session.fromPartition(part);
        getProxyManager().trackSessionPartition(sess, part);
        return part === PRIVATE_PARTITION ? registerPrivateSession(sess) : sess;
    }

    function getSessionForContext(context) {
        if (typeof context === 'string') return resolvePartitionSession(context);
        if (context && typeof context === 'object' && !Array.isArray(context)) {
            if (context.isPrivate) return resolvePartitionSession(PRIVATE_PARTITION);
            if (context.partition !== undefined && context.partition !== null) return resolvePartitionSession(context.partition);
            if (context.workspace !== undefined && context.workspace !== null) return resolvePartitionSession(getWorkspacePartition(context.workspace));
        }
        if (context === true) return resolvePartitionSession(PRIVATE_PARTITION);
        if (context === undefined || context === null) {
            getProxyManager().trackSessionPartition(session.defaultSession, 'default');
            return session.defaultSession;
        }
        throw new Error('Invalid partition');
    }

    const configuredSessions = new WeakSet();
    const activeSessions = new Set();
    function applySpellcheckerToAllSessions(lang) {
        for (const sess of activeSessions) {
            security.applySpellcheckerLanguage(sess, lang);
        }
    }

    function applyWebRTCPolicyToAllSessions(policy) {
        for (const sess of activeSessions) {
            const proxied = Boolean(proxyManagerModule && proxyManagerModule.isSessionProxied(sess));
            security.applyWebRTCPolicy(sess, policy, { forceProxySafe: proxied });
        }
    }

    function configureAndHardenSession(targetSession, partitionName = null) {
        if (!targetSession) return;
        activeSessions.add(targetSession);
        if (partitionName) getProxyManager().trackSessionPartition(targetSession, partitionName);
        if (configuredSessions.has(targetSession)) return;
        configuredSessions.add(targetSession);

        const cfg = loadBrowserConfig();
        security.hardenSession(
            targetSession,
            cfg.spellchecker_language || 'en-GB',
            cfg.webrtc_policy || 'default_public_interface_only',
            cfg.filter_lists
        );
        getProxyManager().applyProxyToSession(
            targetSession,
            cfg.proxy_settings,
            cfg.webrtc_policy || 'default_public_interface_only',
            { partitionName }
        ).catch(() => {});
        permissions.configureSessionPermissions(targetSession, {
            getMainWindow,
            areNotificationsEnabled: () => globalNotificationsEnabled
        });
        downloads.configureDownloads(targetSession, {
            getMainWindow,
            sendNotification: sendSystemNotification,
            areNotificationsEnabled: () => globalNotificationsEnabled
        });
    }

    // Register permissions vault and interactive prompt broker IPC channels
    permissions.registerPermissionsIpc(ipcMain, {
        getMainWindow,
        areNotificationsEnabled: () => globalNotificationsEnabled
    });

    ipcMain.handle('get-global-notifications-state', () => globalNotificationsEnabled);

    ipcMain.handle('toggle-global-notifications', (event, enabled) => {
        if (preferencesLock.isSectionLocked('permissions')) return globalNotificationsEnabled;
        globalNotificationsEnabled = Boolean(enabled);
        updateBrowserConfig({ global_notifications_enabled: globalNotificationsEnabled });
        return globalNotificationsEnabled;
    });

    // Register download lifecycle and file manager IPC channels
    downloads.registerDownloadIpc(ipcMain, {
        sendNotification: sendSystemNotification,
        skipPersistedDownloadsLoad: true
    });

    // Register version information and update check IPC channels
    updater.registerUpdaterIpc(ipcMain, { app, getMainWindow });

    ipcMain.handle('open-external', async (event, url) => {
        if (!url || typeof url !== 'string' || url.length > 2048) return false;
        try {
            const parsed = new URL(url);
            const allowedProtocols = ['http:', 'https:', 'obsidian:', 'logseq:', 'notes:', 'mailto:'];
            if (allowedProtocols.includes(parsed.protocol)) {
                await shell.openExternal(url);
                return true;
            }
        } catch (e) {}
        return false;
    });

    // IPC HANDLERS
    ipcMain.handle('flush-session-store', async (event, context) => {
        try {
            if (context === true || context === PRIVATE_PARTITION ||
                (context && typeof context === 'object' && (context.isPrivate || context.partition === PRIVATE_PARTITION))) {
                return false;
            }
            const targetSession = getSessionForContext(context);
            if (isPrivateSession(targetSession, session)) {
                return false;
            }
            flushSessionToDisk();
            let flushed = false;
            if (targetSession && typeof targetSession.flushStorageData === 'function') {
                targetSession.flushStorageData();
                flushed = true;
            }
            if (targetSession && targetSession.cookies) {
                await targetSession.cookies.flushStore();
                flushed = true;
            }
            return flushed;
        } catch (err) {
            return false;
        }
    });

    ipcMain.handle('clear-active-cache', async (event, context) => {
        try {
            const targetSession = getSessionForContext(context);
            await targetSession.clearCache();
            await targetSession.clearStorageData({
                storages: ['cachestorage', 'serviceworkers', 'shadercache']
            });
            if (isPrivateSession(targetSession, session)) {
                getCertificateInspector().clearSessionCertificateCache(targetSession);
            }
            sendSystemNotification('Mise Browser', 'Cache and storage cleared successfully.');
            return true;
        } catch (err) {
            sendSystemNotification('Mise Error', `Cache clear failed: ${err.message}`);
            return false;
        }
    });

    ipcMain.handle('clear-domain-cookies', async (event, data) => {
        try {
            if (!data || typeof data !== 'object') return false;
            const targetSession = getSessionForContext(data);
            const isPriv = isPrivateSession(targetSession, session);
            const hostname = await security.clearDomainSiteData(targetSession, data.urlStr);
            sendSystemNotification('Mise Browser', isPriv ? 'Cookies cleared for Private domain' : `Cookies cleared for ${hostname}`);
            return true;
        } catch (err) {
            sendSystemNotification('Mise Error', `Cookie wipe failed: ${err.message}`);
            return false;
        }
    });

    ipcMain.handle('get-workspace-partition', (event, name) => {
        if (!security.isValidPartitionName(name)) return false;
        return getWorkspacePartition(name);
    });

    ipcMain.handle('get-workspace-cookie-counts', async (event, workspaces) => {
        if (!Array.isArray(workspaces)) return {};
        const counts = {};
        for (const ws of workspaces.slice(0, 50)) {
            if (typeof ws !== 'string' || ws.length > 100) continue;
            try {
                const targetSession = getSessionForContext({ workspace: ws });
                const list = targetSession?.cookies ? await targetSession.cookies.get({}) : [];
                counts[ws] = Array.isArray(list) ? list.length : 0;
            } catch (_) {
                counts[ws] = 0;
            }
        }
        return counts;
    });

    ipcMain.handle('clear-workspace-cookies', async (event, workspace) => {
        try {
            if (typeof workspace !== 'string' || workspace.length > 100) return false;
            const targetSession = getSessionForContext({ workspace });
            await targetSession.clearStorageData({ storages: ['cookies'] });
            await security.clearWorkspaceSiteData(targetSession);
            if (isPrivateSession(targetSession, session)) {
                getCertificateInspector().clearSessionCertificateCache(targetSession);
            }
            sendSystemNotification('Mise Browser', `Cookies cleared for workspace: ${workspace}`);
            return true;
        } catch (err) {
            sendSystemNotification('Mise Error', `Workspace cookie wipe failed: ${err.message}`);
            return false;
        }
    });

    ipcMain.on('set-native-theme', (event, mode) => {
        if (mode === 'dark' || mode === 'light' || mode === 'system') {
            nativeTheme.themeSource = mode;
            return;
        }
        const cfg = loadBrowserConfig();
        nativeTheme.themeSource = cfg.webview_theme || 'dark';
    });

    // Register configuration and preference IPC handlers
    config.registerConfigIpc(ipcMain, {
        onTrustedDomainsChange: security.setTrustedDomains,
        onBlockedDomainsChange: security.setBlockedDomains,
        onAllowLocalCertificatesChange: security.setAllowLocalCertificates,
        onAllowLocalDocumentsChange: security.setAllowLocalDocuments,
        onThreatProtectionChange: (on) => getThreatShield().setEnabled(on),
        onThreatShieldTierChange: (tier) => getThreatShield().setTier(tier),
        onThreatRealtimeLookupChange: (on) => getThreatReputation().setEnabled(on),
        onUrlTrackingProtectionChange: security.setUrlTrackingProtection,
        onKeepHistoryChange: storage.setKeepHistoryEnabled,
        onTrustedCertificatesChange: security.setTrustedCertificates,
        onSpellcheckerChange: applySpellcheckerToAllSessions,
        onDiagnosticsChange: diagnostics.setDiagnosticsEnabled,
        onWebRTCPolicyChange: applyWebRTCPolicyToAllSessions,
        onDoHChange: (provider, customUrl) => getDohResolver().applyDoHConfiguration(app, provider, customUrl),
        onFilterListsChange: (lists) => security.reloadAdblocker(lists, Array.from(activeSessions)),
        onGlobalNotificationsChange: (enabled) => { globalNotificationsEnabled = Boolean(enabled); },
        onProxySettingsChange: (proxySettings) => getProxyManager().applyProxyToAllSessions(
            activeSessions,
            proxySettings,
            loadBrowserConfig().webrtc_policy || 'default_public_interface_only'
        ).catch(() => {})
    });

    ipcMain.handle('get-filter-lists-status', async () => security.getFilterStatus());
    ipcMain.handle('refresh-filter-lists', async () => {
        const cfg = loadBrowserConfig();
        return security.reloadAdblocker(cfg.filter_lists, Array.from(activeSessions), { forceRefresh: true });
    });

    // Register window lifecycle and management IPC channels
    registerWindowIpc(ipcMain);

    // Register system services, PDF, and code ingestion IPC channels
    systemIpc.registerSystemIpc(ipcMain, {
        getMainWindow,
        sendNotification: sendSystemNotification,
        areNotificationsEnabled: () => globalNotificationsEnabled,
        getSessionForContext,
        readCurrentSession,
        getSentinel,
        getProxyManager
    });

    // Register session persistence and crash recovery IPC channels
    sessionStore.registerSessionIpc(ipcMain);

    // Register storage and local data IPC channels
    storage.registerStorageIpc(ipcMain, { getMainWindow, sendNotification: sendSystemNotification });

    ipcMain.handle('get-keybinds', async () => keybinds.getKeybinds());
    ipcMain.handle('get-default-keybinds', async () => keybinds.getDefaultKeybinds());
    ipcMain.handle('save-keybinds', async (event, binds) => keybinds.saveKeybinds(CONFIG_DIR, binds));
    ipcMain.handle('get-action-metadata', async () => keybinds.getActionMetadata());
    ipcMain.handle('reload-keybinds', async () => {
        const reloaded = keybinds.initializeKeybinds(CONFIG_DIR);
        keybinds.broadcastVimKeybindsToGuests(webContents);
        return reloaded;
    });
    keybinds.registerVimKeybindIpc(ipcMain, CONFIG_DIR, webContents);

    ipcMain.handle('get-system-diagnostics', async (event, sessionStats) => {
        return diagnostics.gatherSystemDiagnostics(sessionStats);
    });

    ipcMain.handle('clear-diagnostics-logs', async () => {
        diagnostics.clearLogs();
        return true;
    });

    ipcMain.handle('set-diagnostics-enabled', async (event, enabled) => {
        diagnostics.setDiagnosticsEnabled(enabled);
        updateBrowserConfig({ enable_diagnostics: !!enabled });
        return true;
    });

    ipcMain.handle('log-diagnostics-event', async (event, data) => {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
        const allowedLevels = ['info', 'warn', 'error'];
        if (!allowedLevels.includes(data.level)) return false;
        if (typeof data.category !== 'string' || data.category.length > 200) return false;
        if (typeof data.message !== 'string' || data.message.length > 200) return false;
        diagnostics.logEvent(data.level, data.category, data.message, data.details);
        return true;
    });

    // Register session security and Google auth IPC channels
    ipcMain.on('is-trusted-domain', (event, hostname) => {
        event.returnValue = security.isTrustedDomain(hostname);
    });

    ipcMain.on('get-webrtc-policy', (event) => {
        const cfg = loadBrowserConfig();
        event.returnValue = cfg.webrtc_policy || 'default_public_interface_only';
    });

    ipcMain.on('get-google-signin-user-agent', (event, hostname) => {
        event.returnValue = security.getGoogleSignInUserAgent(hostname);
    });

    ipcMain.handle('clear-google-auth-cookies', async (event, partitionName) => {
        if (partitionName !== undefined && partitionName !== null && !security.isValidPartitionName(partitionName)) {
            return false;
        }
        const targetSession = partitionName
            ? session.fromPartition(partitionName)
            : registerPrivateSession(session.fromPartition(PRIVATE_PARTITION));
        if (partitionName === PRIVATE_PARTITION) registerPrivateSession(targetSession);
        await security.clearGoogleAuthCookies(targetSession);
        return true;
    });

    ipcMain.on('mark-next-webview-ephemeral', (_event, targetUrl) => webContentsPolicy.markNextWebviewEphemeral(targetUrl));

    webContentsPolicy.setupWebContentsPolicy(app, {
        getMainWindow,
        configureAndHardenSession,
        handleAppAction,
        isKeybindCaptureActive,
        shouldSwitchToLinkTab: () => loadBrowserConfig().switch_to_link_tab !== false
    });

    app.on('second-instance', (event, commandLine) => {
        const win = getMainWindow();
        if (win) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();

            const incomingUrls = extractUrlsFromArgs(commandLine);
            incomingUrls.forEach(url => {
                if (security.isSafeTabUrl(url) || security.isAllowedLocalDocumentUrl(url)) {
                    dispatchTabUrl(url);
                }
            });
        }
    });

    app.on('open-url', (event, url) => {
        event.preventDefault();
        const win = getMainWindow();
        if (win) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
        }
        if (security.isSafeTabUrl(url) || security.isAllowedLocalDocumentUrl(url)) {
            dispatchTabUrl(url);
        }
    });

    let memoryWatcherTimer = null;

    app.on('before-quit', (event) => {
        if (memoryWatcherTimer) { clearInterval(memoryWatcherTimer); memoryWatcherTimer = null; }
        if (threatShieldModule) threatShieldModule.threatShield.shutdown();
        if (sentinelModule) sentinelModule.shutdown();
        markSentinelState(true);
        flushSessionToDisk();
        flushHistoryToDisk();
        storage.flushPendingNotes();
        storage.stopReminderScheduler();
        systemIpc.handleBeforeQuitCachePurge(event, { app, activeSessions, getSessionForContext, readCurrentSession });
    });

    app.whenReady().then(() => {
        checkAndInitializeSentinel();
        const cfg = loadBrowserConfig();
        security.setAllowLocalCertificates(cfg.allow_local_certificates !== false);
        security.setAllowLocalDocuments(cfg.allow_local_documents === true);
        security.setUrlTrackingProtection(cfg.url_tracking_protection === true);
        security.setTrustedCertificates(cfg.trusted_certificates || []);
        getThreatShield().init({ userDataDir: app.getPath('userData'), enabled: cfg.threat_protection === true, tier: cfg.threat_shield_tier || 'standard' }).catch(() => {});
        if (cfg.threat_shield_realtime_lookup === true) {
            getThreatReputation().setEnabled(true);
        }
        getDohResolver().applyDoHConfiguration(app, cfg.doh_provider, cfg.doh_custom_url);
        diagnostics.initDiagnostics(cfg);
        if (isCrashRecoveryState()) {
            diagnostics.logEvent('warn', 'session', 'Detected previous unclean shutdown or crash, initialising recovery mode');
        }
        createMainWindow({
            CONFIG_DIR,
            onFirstPaint: () => {
                downloads.loadPersistedDownloadPathsAsync().catch(() => {});
            },
            onClose: () => {
                markSentinelState(true);
                flushSessionToDisk();
                flushHistoryToDisk();
                storage.flushPendingNotes();
            },
            configureAndHardenSession,
            getWorkspacePartition,
            readCurrentSession,
            attachWebviewSecurityGuards: (wc) => {
                webContentsPolicy.attachWebviewSecurityGuards(wc, {
                    configureAndHardenSession
                });
            }
        });
        memoryWatcherTimer = systemIpc.initializeMemoryWatcher({ getMainWindow });
    });
}
