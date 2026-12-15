// modules/webview.js
// Lean facade re-exporting the modular webview subsystem public API

export {
    toggleGlobalMediaPlayback,
    toggleTabAudioMute,
    toggleActiveTabAudioMute,
    toggleGlobalAudioMute,
    pauseActiveTabMedia,
    updateTabMediaIndicator
} from './webview/audioManager.js';

export {
    updateTabSleepUI,
    wakeTab,
    hibernateTab,
    hibernateInactiveTabs,
    wakeAllTabsInWorkspace,
    initializeTabSleepManager
} from './webview/sleepManager.js';

export {
    toggleReaderViewOnActiveTab,
    handleReaderExportRequest,
    exportActiveTabToNotes,
    exportActiveTabToExternal,
    updateTabShieldStatus,
    injectMatchingUserContent,
    reapplyActiveUserStyles,
    attachShieldToggleListener
} from './webview/tabLifecycle.js';

export {
    zoomInActiveTab,
    zoomOutActiveTab,
    zoomResetActiveTab,
    applyWebviewZoom,
    getWebviewZoomFactor,
    setWebviewZoomFactor
} from './webview/zoomManager.js';

export {
    dispatchHintMode,
    handleNormalModeAction,
    navigateFrameBack,
    navigateFrameForward
} from './webview/guestActions.js';

export {
    getWorkspaceBadgeText,
    getFaviconUrl,
    renderWorkspaceUI
} from './webview/tabStrip.js';

export {
    switchTabFocus,
    jumpToTabByIndex,
    spawnNewBlankTab,
    spawnTabWithUrl,
    spawnBackgroundTabWithUrl,
    handleTabRemoval,
    moveTabState,
    togglePinTab,
    togglePinActiveTab,
    restoreLastClosedTab
} from './webview/tabOperations.js';

export {
    destroyGuestWebview,
    handleWebviewCrash,
    createWebView,
    syncNewTabTelemetry
} from './webview/factory.js';
