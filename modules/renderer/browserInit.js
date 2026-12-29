import { state } from '../state.js';
import { sanitizeCustomTabTitle, isBlankOrPlaceholderTitle } from '../utils.js';
import { 
    renderWorkspaceUI, 
    spawnNewBlankTab, 
    spawnTabWithUrl, 
    navigateFrameBack, 
    navigateFrameForward, 
    toggleReaderViewOnActiveTab, 
    initializeTabSleepManager, 
    reapplyActiveUserStyles 
} from '../webview.js';
import { toggleDarkReaderOnActiveTab } from '../darkReader.js';
import { toggleTuiModeOnActiveTab } from '../tuiMode.js';
import { toggleSplitView, cycleSplitOrientation } from '../splitView.js';
import { displayAddressOverlay, setupAddressBarAutocomplete, applyAddressBarPosition } from '../navigation.js';
import { toggleDashboardView } from '../overlays/dashboard.js';
import { restorePeekFromSession } from '../overlays/peekModal.js';
import { 
    toggleBookmarksOverlay, 
    loadBookmarksAndQuickmarks, 
    setupBookmarkOverlayListeners 
} from '../overlays/bookmarks.js';
import { toggleCommandPaletteView } from '../overlays/commandPalette.js';
import {
    setupNotesListeners,
    toggleNotesOverlay,
    openNotesOverlayToTab,
    openCreateNoteFromOutside,
    openCreateReminderFromOutside,
    refreshNotesAndRemindersData,
    appendSelectionToNotes
} from '../overlays/notes.js';
import { handleReminderTriggeredEvent } from '../overlays/remindersView.js';
import { setupHistoryOverlayListeners } from '../overlays/history.js';
import { 
    toggleNotificationsOverlay, 
    openNotificationsOverlay, 
    closeNotificationsOverlay,
    addNotificationItem,
    loadPersistedNotifications
} from '../overlays/notifications.js';
import { openQrModal, closeQrModal, toggleQrModal, isQrModalActive } from '../overlays/qrModal.js';
import { openCertificateModal, closeCertificateModal, toggleCertificateModal, isCertificateModalActive } from '../overlays/certificateModal.js';
import { toggleTaskManagerOverlay, openTaskManagerOverlay, closeTaskManagerOverlay } from '../overlays/taskManager.js';
import { openSelectionTranslation, closeTranslationCard, isTranslationCardActive } from '../overlays/translationCard.js';
import { openSecurityConsole, closeSecurityConsole, toggleSecurityConsole, openQuarantineVault } from '../overlays/securityConsole.js';
import { openSentinelOnboarding, maybePromptSentinelOnboarding } from '../overlays/sentinelOnboarding.js';
import { initBlockedDomainModalListener } from '../overlays/blockedDomainModal.js';
import { initSearchEnginePreference } from '../overlays/searchEngine.js';
import { initDownloadShelf } from '../downloads.js';
import { initStatusBar, toggleStatusBar, setTargetUrl, syncSentinelStatusBadge, updateUserContentBadge } from '../statusBar.js';
import { openUserContentManager, toggleUserContentManager, refreshUserContentManager, openUserContentInstallReview, renderUserContentTabView } from '../overlays/userContentManager.js';
import { initPermissionsOverlay } from '../overlays/permissions.js';
import { initClock } from '../clock.js';
import { initWindowControls } from '../windowControls.js';

import { initThemeState, toggleWebviewTheme } from './themeController.js';
import { applySeasonalTheme } from '../seasonal.js';
import { applySidebarMode, applySidebarWidth, setupSidebarListeners } from './sidebarController.js';
import { applySidebarButtonsLayout, initSidebarStripOverflowObserver } from './sidebarButtons.js';
import { setupWorkspaceListeners } from './workspaceController.js';
import { setupPageSearchListeners } from './pageSearch.js';
import { preloadTemplates } from '../templateLoader.js';

export function setupCoreUIListeners() {
    document.getElementById('reader-view-btn')?.addEventListener('click', toggleReaderViewOnActiveTab);
    document.getElementById('dark-reader-btn')?.addEventListener('click', toggleDarkReaderOnActiveTab);
    const tuiBadge = document.getElementById('StatusBarTui');
    if (tuiBadge) {
        tuiBadge.addEventListener('click', toggleTuiModeOnActiveTab);
        tuiBadge.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleTuiModeOnActiveTab();
            }
        });
    }
    document.getElementById('theme-toggle-btn')?.addEventListener('click', toggleWebviewTheme);
    document.getElementById('toggle-nav-btn')?.addEventListener('click', displayAddressOverlay);
    document.getElementById('split-toggle-btn')?.addEventListener('click', () => toggleSplitView());
    document.getElementById('split-toggle-btn')?.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        cycleSplitOrientation();
    });
    document.getElementById('back-btn')?.addEventListener('click', navigateFrameBack);
    document.getElementById('forward-btn')?.addEventListener('click', navigateFrameForward);
    document.getElementById('menu-btn')?.addEventListener('click', toggleDashboardView);

    document.getElementById('WelcomeNewTabBtn')?.addEventListener('click', spawnNewBlankTab);
    document.getElementById('WelcomeBookmarksBtn')?.addEventListener('click', toggleBookmarksOverlay);
    document.getElementById('WelcomePaletteBtn')?.addEventListener('click', toggleCommandPaletteView);
    document.getElementById('WelcomeNotesBtn')?.addEventListener('click', toggleNotesOverlay);

    if (window.miseAPI && typeof window.miseAPI.onUserContentUpdated === 'function') {
        window.miseAPI.onUserContentUpdated((kind) => {
            if (kind === 'styles' || kind === 'all') {
                reapplyActiveUserStyles();
            }
            refreshUserContentManager();
            const currentWS = state.sessionState && state.sessionState.current_workspace;
            const isPrivate = currentWS === 'Private' || !!state.globalPrivateModeActive;
            const activeLi = document.querySelector('#TabList li.selected');
            const allTabs = Array.from(document.querySelectorAll('#TabList li'));
            const idx = activeLi ? allTabs.indexOf(activeLi) : 0;
            const urls = (state.sessionState && state.sessionState.workspaces && currentWS && state.sessionState.workspaces[currentWS]) || [];
            updateUserContentBadge(urls[idx] || '', isPrivate);
        });
    }

    if (window.miseAPI && typeof window.miseAPI.onUserContentInstallPrompt === 'function') {
        window.miseAPI.onUserContentInstallPrompt((review) => {
            openUserContentInstallReview(review);
        });
    }

    window.openUserContentManager = openUserContentManager;
    window.toggleUserContentManager = toggleUserContentManager;
    window.renderUserContentTabView = renderUserContentTabView;

    loadBookmarksAndQuickmarks();
}

export async function initializeBrowser() {
    state.sessionState = await window.miseAPI.getSession();
    if (!state.sessionState.workspaces) state.sessionState.workspaces = {};
    if (!state.sessionState.workspaces['Private']) {
        state.sessionState.workspaces['Private'] = [];
    }

    // Never restore into Private workspace on application launch
    if (!state.sessionState.current_workspace || state.sessionState.current_workspace === 'Private') {
        const remaining = Object.keys(state.sessionState.workspaces).filter(k => k !== 'Private');
        state.sessionState.current_workspace = remaining.length > 0 ? remaining[0] : 'Workspace 1';
        if (!state.sessionState.workspaces[state.sessionState.current_workspace]) {
            state.sessionState.workspaces[state.sessionState.current_workspace] = ['https://duckduckgo.com'];
        }
    }

    // Check crash recovery sentinel
    let isCrashRecovery = false;
    try {
        if (window.miseAPI && typeof window.miseAPI.getSessionRecoveryStatus === 'function') {
            const status = await window.miseAPI.getSessionRecoveryStatus();
            isCrashRecovery = !!(status && status.wasCrash);
        }
    } catch (e) {}

    // Restore cached titles, sleeping tab states, favicons, and dark reader flags
    if (state.sessionState.tab_titles) {
        state.activeTitlesCache = { ...state.sessionState.tab_titles };
    }
    if (state.sessionState.tab_favicons) {
        state.tabFavicons = { ...state.sessionState.tab_favicons };
    }
    if (state.sessionState.tab_dark_reader) {
        state.tabDarkReaderStates = { ...state.sessionState.tab_dark_reader };
    }
    if (state.sessionState.tab_tui_mode) {
        state.tabTuiStates = { ...state.sessionState.tab_tui_mode };
    }
    if (state.sessionState.tab_pinned) {
        state.tabPinned = { ...state.sessionState.tab_pinned };
    }
    state.tabCustomTitles = {};
    if (state.sessionState.tab_custom_titles && typeof state.sessionState.tab_custom_titles === 'object') {
        Object.keys(state.sessionState.tab_custom_titles).forEach((ws) => {
            const list = state.sessionState.tab_custom_titles[ws];
            if (Array.isArray(list)) {
                state.tabCustomTitles[ws] = list.map(sanitizeCustomTabTitle);
            }
        });
    }

    if (state.sessionState.tab_sleep_states && !isCrashRecovery) {
        Object.keys(state.sessionState.tab_sleep_states).forEach(ws => {
            const records = state.sessionState.tab_sleep_states[ws];
            if (Array.isArray(records)) {
                records.forEach(rec => {
                    if (rec && typeof rec === 'object') {
                        delete rec.sessionStorage;
                    }
                });
            }
        });
        state.tabSleepStates = { ...state.sessionState.tab_sleep_states };

        const bootWS = state.sessionState.current_workspace;
        const bootUrls = state.sessionState.workspaces?.[bootWS] || [];
        const rawBootActive = state.sessionState.active_tabs?.[bootWS];
        const activeIdxOnBoot = (typeof rawBootActive === 'number' && rawBootActive >= 0 && rawBootActive < bootUrls.length)
            ? rawBootActive
            : 0;

        Object.keys(state.sessionState.workspaces || {}).forEach(ws => {
            const urls = state.sessionState.workspaces[ws] || [];
            if (!state.tabSleepStates[ws]) state.tabSleepStates[ws] = [];
            urls.forEach((u, i) => {
                if (ws !== bootWS || i !== activeIdxOnBoot) {
                    if (!state.tabSleepStates[ws][i]) {
                        state.tabSleepStates[ws][i] = {
                            url: u,
                            title: (!isBlankOrPlaceholderTitle(state.activeTitlesCache[ws]?.[i]) ? state.activeTitlesCache[ws][i] : u),
                            scrollX: 0,
                            scrollY: 0,
                            darkReader: !!state.tabDarkReaderStates?.[ws]?.[i],
                            tuiMode: !!state.tabTuiStates?.[ws]?.[i],
                            hibernatedAt: Date.now()
                        };
                    }
                } else {
                    state.tabSleepStates[ws][i] = null;
                }
            });
        });
    } else {
        // Crash recovery or initial cold boot: force background tabs to sleep to eliminate memory spikes
        const bootWS = state.sessionState.current_workspace;
        const bootUrls = state.sessionState.workspaces?.[bootWS] || [];
        const rawBootActive = state.sessionState.active_tabs?.[bootWS];
        const activeIdxOnBoot = (typeof rawBootActive === 'number' && rawBootActive >= 0 && rawBootActive < bootUrls.length)
            ? rawBootActive
            : 0;

        Object.keys(state.sessionState.workspaces || {}).forEach(ws => {
            const urls = state.sessionState.workspaces[ws] || [];
            const previousSleep = state.sessionState.tab_sleep_states?.[ws] || [];
            if (!state.tabSleepStates[ws]) state.tabSleepStates[ws] = [];
            urls.forEach((u, i) => {
                if (ws !== bootWS || i !== activeIdxOnBoot) {
                    const prev = previousSleep[i];
                    state.tabSleepStates[ws][i] = {
                        url: prev?.url || u,
                        title: (!isBlankOrPlaceholderTitle(prev?.title) ? prev.title : (!isBlankOrPlaceholderTitle(state.activeTitlesCache[ws]?.[i]) ? state.activeTitlesCache[ws][i] : u)),
                        scrollX: prev?.scrollX || 0,
                        scrollY: prev?.scrollY || 0,
                        darkReader: prev?.darkReader || !!state.tabDarkReaderStates?.[ws]?.[i],
                        tuiMode: prev?.tuiMode || !!state.tabTuiStates?.[ws]?.[i],
                        hibernatedAt: Date.now()
                    };
                } else {
                    state.tabSleepStates[ws][i] = null;
                }
            });
        });
    }

    // Load persisted theme and sidebar preferences from configuration
    let savedTheme = 'dark';
    let sidebarAutoCollapse = true;
    let sidebarWidth;
    let initialCfg = null;
    if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
        try {
            const cfg = await window.miseAPI.getBrowserSettings();
            if (cfg) {
                initialCfg = cfg;
                state.keepHistory = cfg.keep_history !== false;
                state.switchToLinkTab = cfg.switch_to_link_tab !== false;
                state.trustedDomains = Array.isArray(cfg.trusted_domains) ? [...cfg.trusted_domains] : [];
                state.trustedDomainsLoaded = true;
                state.blockedDomains = Array.isArray(cfg.blocked_domains) ? [...cfg.blocked_domains] : [];
                if (cfg.theme) savedTheme = cfg.theme;
                if (typeof cfg.sidebar_auto_collapse === 'boolean') {
                    sidebarAutoCollapse = cfg.sidebar_auto_collapse;
                }
                if (typeof cfg.sidebar_width === 'number') {
                    sidebarWidth = cfg.sidebar_width;
                }
            }
        } catch (e) {}
    }

    applySidebarMode(sidebarAutoCollapse);
    applySidebarWidth(sidebarWidth);
    initThemeState(initialCfg, savedTheme);

    setupCoreUIListeners();
    applySidebarButtonsLayout(initialCfg?.sidebar_buttons);
    setupSidebarListeners();
    initSidebarStripOverflowObserver();
    setupWorkspaceListeners();
    setupPageSearchListeners();

    await loadPersistedNotifications();

    if (window.miseAPI && typeof window.miseAPI.onReminderTriggered === 'function') {
        window.miseAPI.onReminderTriggered((payload) => {
            handleReminderTriggeredEvent(payload, {
                addNotificationItem,
                openNotesOverlayToTab,
                onRefresh: refreshNotesAndRemindersData
            });
        });
    }
    if (window.miseAPI && typeof window.miseAPI.checkOverdueReminders === 'function') {
        window.miseAPI.checkOverdueReminders().catch(() => {});
    }

    renderWorkspaceUI();
    initializeTabSleepManager();
    setupNotesListeners();
    setupAddressBarAutocomplete();
    setupBookmarkOverlayListeners();
    setupHistoryOverlayListeners();
    initSearchEnginePreference();
    initDownloadShelf();
    initStatusBar();
    initPermissionsOverlay();
    initClock();
    initWindowControls(initialCfg);
    state.sentinelEnabled = initialCfg ? initialCfg.sentinel_enabled !== false : true;
    state.sentinelStatusBadge = initialCfg ? initialCfg.sentinel_status_badge !== false : true;
    state.sentinelWorkspacePostures = (initialCfg && initialCfg.sentinel_workspace_postures && typeof initialCfg.sentinel_workspace_postures === 'object')
        ? { ...initialCfg.sentinel_workspace_postures }
        : {};
    state.sentinelPreclickPreview = Boolean(initialCfg && initialCfg.sentinel_preclick_preview === true);
    state.sentinelSocialGuard = Boolean(initialCfg && initialCfg.sentinel_social_guard === true);
    const activeWs = state.sessionState?.current_workspace || 'Workspace 1';
    syncSentinelStatusBadge(activeWs, activeWs === 'Private');
    if (typeof window !== 'undefined') {
        window.openSentinelOnboarding = openSentinelOnboarding;
    }
    maybePromptSentinelOnboarding(initialCfg);
    initBlockedDomainModalListener();
    restorePeekFromSession();

    const startupBehavior = initialCfg?.startup_behavior || 'restore';
    if (!isCrashRecovery) {
        if (startupBehavior === 'dashboard' && typeof window.toggleDashboardView === 'function') {
            setTimeout(() => {
                if (!state.dashboardActive) {
                    window.toggleDashboardView();
                }
            }, 100);
        } else if (startupBehavior === 'new-tab') {
            setTimeout(() => {
                spawnNewBlankTab();
            }, 100);
        }
    }

    if (isCrashRecovery) {
        setTimeout(() => {
            setTargetUrl('Session restored after unexpected shutdown', 4000);
        }, 400);
    }

    if (initialCfg) {
        if (initialCfg.show_status_bar === false) {
            toggleStatusBar(false);
        }
        applyAddressBarPosition(initialCfg.address_bar_position || 'bottom');
        applySeasonalTheme(initialCfg.seasonal_theme || 'auto');
    } else if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
        window.miseAPI.getBrowserSettings().then((cfg) => {
            if (cfg && cfg.show_status_bar === false) {
                toggleStatusBar(false);
            }
            applyAddressBarPosition(cfg?.address_bar_position || 'bottom');
            applySeasonalTheme(cfg?.seasonal_theme || 'auto');
        }).catch(() => {});
    } else {
        applyAddressBarPosition('bottom');
        applySeasonalTheme('auto');
    }

    if (window.miseAPI && typeof window.miseAPI.getAppVersion === 'function') {
        window.miseAPI.getAppVersion().then((info) => {
            const badge = document.getElementById('MiseVersionBadge');
            const welcomeBadge = document.getElementById('WelcomeRuntimeVersions');

            const appVer = typeof info === 'object' ? info.version : info;
            const electronVer = typeof info === 'object' ? info.electron : '';
            const chromeVer = typeof info === 'object' ? info.chrome : '';

            if (appVer) {
                state.appVersion = appVer;
                window.__miseAppVersion = appVer;
                let text = `Mise v${appVer}`;
                if (electronVer && chromeVer) {
                    text += ` · Electron ${electronVer} · Chromium ${chromeVer}`;
                }
                window.__miseVersionFullText = text;
                if (badge) badge.textContent = text;
                if (welcomeBadge) welcomeBadge.textContent = text;

                const handleVersionWelcome = (cfg) => {
                    const lastSeen = cfg?.last_seen_version;
                    if (!lastSeen) {
                        window.miseAPI.updateBrowserSettings({ last_seen_version: appVer }).catch(() => {});
                        if (typeof window.miseAPI.getWelcomePath === 'function') {
                            const welcomePath = window.miseAPI.getWelcomePath();
                            if (welcomePath) spawnTabWithUrl(welcomePath);
                        }
                    } else if (lastSeen !== appVer) {
                        window.miseAPI.updateBrowserSettings({ last_seen_version: appVer }).catch(() => {});
                        if (typeof window.miseAPI.getWhatsNewPath === 'function') {
                            const whatsNewPath = window.miseAPI.getWhatsNewPath();
                            if (whatsNewPath) spawnTabWithUrl(whatsNewPath);
                        }
                    }
                };
                if (initialCfg) {
                    handleVersionWelcome(initialCfg);
                } else if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                    window.miseAPI.getBrowserSettings().then(handleVersionWelcome).catch(() => {});
                }
            }
        }).catch(() => {});
    }

    window.openWhatsNewTab = () => {
        if (window.miseAPI && typeof window.miseAPI.getWhatsNewPath === 'function') {
            const whatsNewPath = window.miseAPI.getWhatsNewPath();
            if (whatsNewPath) spawnTabWithUrl(whatsNewPath);
        }
    };

    window.openWelcomeTab = () => {
        if (window.miseAPI && typeof window.miseAPI.getWelcomePath === 'function') {
            const welcomePath = window.miseAPI.getWelcomePath();
            if (welcomePath) spawnTabWithUrl(welcomePath);
        }
    };

    if (window.miseAPI && typeof window.miseAPI.onUpdateAvailable === 'function') {
        window.miseAPI.onUpdateAvailable((info) => {
            if (typeof window.displayUpdateNotification === 'function') {
                window.displayUpdateNotification(info);
            }
            if (info && info.updateAvailable) {
                addNotificationItem({
                    id: `update-${info.latestVersion}`,
                    category: 'system',
                    title: 'Update Available',
                    message: `Mise v${info.latestVersion} is available.`,
                    details: 'Click to open release download page.',
                    timestamp: Date.now(),
                    icon: 'fa-solid fa-arrow-up-from-bracket',
                    actionLabel: 'Review',
                    actionType: info.releaseUrl ? 'open-external' : '',
                    actionPayload: info.releaseUrl || '',
                    action: () => {
                        if (window.miseAPI?.openExternal && info.releaseUrl) {
                            window.miseAPI.openExternal(info.releaseUrl);
                        }
                    }
                });
            }
        });
    }

    if (window.miseAPI && typeof window.miseAPI.onUpdateDownloadProgress === 'function') {
        window.miseAPI.onUpdateDownloadProgress((progress) => {
            const banner = document.getElementById('UpdateNotificationBanner');
            const textEl = document.getElementById('UpdateNotificationText');
            if (banner && textEl) {
                const pct = Math.round(Number(progress?.percent) || 0);
                textEl.textContent = `Downloading Mise update in background (${pct}%)...`;
                banner.style.display = 'flex';
            }
        });
    }

    if (window.miseAPI && typeof window.miseAPI.onUpdateDownloaded === 'function') {
        window.miseAPI.onUpdateDownloaded((info) => {
            const versionLabel = info?.version ? `v${info.version} ` : '';
            const banner = document.getElementById('UpdateNotificationBanner');
            const textEl = document.getElementById('UpdateNotificationText');
            const actionBtn = document.getElementById('UpdateActionBtn');
            if (banner && textEl) {
                textEl.textContent = `Mise ${versionLabel}is downloaded and ready to install.`;
                banner.style.display = 'flex';
                if (actionBtn) {
                    actionBtn.style.display = 'inline-block';
                    actionBtn.textContent = 'Restart to Update';
                    actionBtn.onclick = () => {
                        if (window.miseAPI?.quitAndInstall) window.miseAPI.quitAndInstall();
                    };
                }
            }
            const sidebarIndicator = document.getElementById('update-indicator-btn');
            if (sidebarIndicator) {
                sidebarIndicator.style.display = 'inline-flex';
                sidebarIndicator.title = `Mise ${info?.version || ''} ready to install. Click to restart.`;
                sidebarIndicator.onclick = () => {
                    if (window.miseAPI?.quitAndInstall) window.miseAPI.quitAndInstall();
                };
            }
        });
    }

    if (window.miseAPI && typeof window.miseAPI.onUpdateError === 'function') {
        window.miseAPI.onUpdateError((err) => {
            const banner = document.getElementById('UpdateNotificationBanner');
            const textEl = document.getElementById('UpdateNotificationText');
            const actionBtn = document.getElementById('UpdateActionBtn');
            if (banner && textEl) {
                textEl.textContent = `Background update failed: ${err?.message || 'Download error'}. Use Download Release to update manually.`;
                banner.style.display = 'flex';
                if (actionBtn) {
                    actionBtn.style.display = 'inline-block';
                    actionBtn.textContent = 'Download Release';
                }
            }
        });
    }

    if (window.miseAPI && typeof window.miseAPI.onSentinelClipboardWarning === 'function') {
        window.miseAPI.onSentinelClipboardWarning((payload) => {
            if (!payload || !payload.report) return;
            addNotificationItem({
                id: `sentinel-clip-${Date.now()}`,
                category: 'security',
                title: 'Mise Sentinel Clipboard Alert',
                message: `Staged command flagged as ${String(payload.report.verdict || 'caution').toUpperCase()}`,
                details: 'Click to inspect AST report in Security Console.',
                timestamp: Date.now(),
                icon: 'fa-solid fa-shield-halved',
                actionLabel: 'Inspect',
                action: () => openSecurityConsole({ report: payload.report, tab: 'report' })
            });
        });
    }

    window.toggleNotificationsOverlay = toggleNotificationsOverlay;
    window.openNotificationsOverlay = openNotificationsOverlay;
    window.closeNotificationsOverlay = closeNotificationsOverlay;
    window.openNotesOverlayToTab = openNotesOverlayToTab;
    window.openCreateNoteFromOutside = openCreateNoteFromOutside;
    window.openCreateReminderFromOutside = openCreateReminderFromOutside;
    window.appendSelectionToNotes = appendSelectionToNotes;
    Object.assign(window, { openQrModal, closeQrModal, toggleQrModal, isQrModalActive, openCertificateModal, closeCertificateModal, toggleCertificateModal, isCertificateModalActive, toggleTaskManagerOverlay, openTaskManagerOverlay, closeTaskManagerOverlay, openSelectionTranslation, closeTranslationCard, isTranslationCardActive, openSecurityConsole, closeSecurityConsole, toggleSecurityConsole, openQuarantineVault });

    preloadTemplates();

    if (window.miseAPI && typeof window.miseAPI.signalRendererReady === 'function') {
        window.miseAPI.signalRendererReady();
    }
}

export { toggleNotificationsOverlay, openNotificationsOverlay, closeNotificationsOverlay };
