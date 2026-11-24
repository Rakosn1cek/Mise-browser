import {
    toggleGlobalMediaPlayback,
    toggleTabAudioMute,
    toggleActiveTabAudioMute,
    toggleGlobalAudioMute,
    pauseActiveTabMedia,
    updateTabMediaIndicator
} from './webview/audioManager.js';
import {
    updateTabSleepUI,
    wakeTab,
    hibernateTab,
    hibernateInactiveTabs,
    wakeAllTabsInWorkspace,
    initializeTabSleepManager
} from './webview/sleepManager.js';
import {
    toggleReaderViewOnActiveTab,
    handleReaderExportRequest,
    exportActiveTabToNotes,
    exportActiveTabToExternal,
    updateTabShieldStatus,
    injectMatchingUserContent,
    reapplyActiveUserStyles,
    attachShieldToggleListener
} from './webview/tabLifecycle.js';
import {
    zoomInActiveTab,
    zoomOutActiveTab,
    zoomResetActiveTab,
    applyWebviewZoom,
    getWebviewZoomFactor,
    setWebviewZoomFactor
} from './webview/zoomManager.js';
import { handleNormalModeAction, navigateFrameBack, navigateFrameForward } from './webview/guestActions.js';
import { getWorkspaceBadgeText, getFaviconUrl, renderWorkspaceUI } from './webview/tabStrip.js';
import { switchTabFocus, jumpToTabByIndex, spawnNewBlankTab, spawnTabWithUrl, handleTabRemoval, moveTabState, togglePinTab, togglePinActiveTab } from './webview/tabOperations.js';
import { destroyGuestWebview, handleWebviewCrash, createWebView, syncNewTabTelemetry } from './webview/factory.js';

export {
    toggleGlobalMediaPlayback,
    toggleTabAudioMute,
    toggleActiveTabAudioMute,
    toggleGlobalAudioMute,
    pauseActiveTabMedia,
    updateTabMediaIndicator,
    updateTabSleepUI,
    wakeTab,
    hibernateTab,
    hibernateInactiveTabs,
    wakeAllTabsInWorkspace,
    initializeTabSleepManager,
    toggleReaderViewOnActiveTab,
    handleReaderExportRequest,
    exportActiveTabToNotes,
    exportActiveTabToExternal,
    updateTabShieldStatus,
    injectMatchingUserContent,
    reapplyActiveUserStyles,
    attachShieldToggleListener,
    zoomInActiveTab,
    zoomOutActiveTab,
    zoomResetActiveTab,
    applyWebviewZoom,
    getWebviewZoomFactor,
    setWebviewZoomFactor,
    handleNormalModeAction,
    navigateFrameBack,
    navigateFrameForward,
    getWorkspaceBadgeText,
    getFaviconUrl,
    renderWorkspaceUI,
    switchTabFocus,
    jumpToTabByIndex,
    spawnNewBlankTab,
    spawnTabWithUrl,
    handleTabRemoval,
    moveTabState,
    togglePinTab,
    togglePinActiveTab,
    destroyGuestWebview,
    handleWebviewCrash,
    createWebView,
    syncNewTabTelemetry
};
