// main/systemIpc.js
// Lean coordinator facade delegating system IPC registration and helpers across main/systemIpc/*

const config = require('./config');
const {
    registerGuestAssetsIpc,
    fetchPartitionFavicon,
    resetFaviconCache
} = require('./systemIpc/guestAssetsIpc');
const { registerPdfIpc } = require('./systemIpc/pdfIpc');
const { registerSecurityIpc } = require('./systemIpc/securityIpc');
const {
    registerTaskManagerIpc,
    readProcSmapsRollup,
    readProcStatTicks,
    gatherTaskManagerMetrics,
    resetTaskManagerCaches
} = require('./systemIpc/taskManagerIpc');
const {
    registerWorkspaceCacheIpc,
    getWorkspaceCacheSizes,
    purgeWorkspaceCache,
    purgeAllWorkspaceCaches,
    handleBeforeQuitCachePurge,
    resetQuitCachePurgeState
} = require('./systemIpc/workspaceCacheIpc');
const {
    registerSystemToolsIpc,
    compactMemory,
    initializeMemoryWatcher
} = require('./systemIpc/systemToolsIpc');
const { registerTranslationIpc } = require('./systemIpc/translationIpc');
const { registerMobileSyncIpc } = require('./systemIpc/mobileSyncIpc');
const { registerPasswordBridgeIpc } = require('./passwordBridge/ipc');

let updaterModule = null;
function getUpdater() {
    if (!updaterModule) updaterModule = require('./updater');
    return updaterModule;
}

function registerSystemIpc(ipcMain, options = {}) {
    const resolveWindow = () => {
        if (options && typeof options.getMainWindow === 'function') {
            return options.getMainWindow();
        }
        return null;
    };

    const sendNotification = (title, body) => {
        if (options && typeof options.sendNotification === 'function') {
            options.sendNotification(title, body);
        }
    };

    const areNotificationsEnabled = () => {
        if (options && typeof options.areNotificationsEnabled === 'function') {
            return options.areNotificationsEnabled();
        }
        return true;
    };

    getUpdater().setMainWindowGetter(resolveWindow);
    require('./sentinel/ipc').registerSentinelIpc(ipcMain, {
        getSentinel: options.getSentinel,
        loadBrowserConfig: config.loadBrowserConfig,
        updateBrowserConfig: config.updateBrowserConfig,
        getMainWindow: resolveWindow
    });

    registerGuestAssetsIpc(ipcMain);
    registerPdfIpc(ipcMain, { resolveWindow, sendNotification, areNotificationsEnabled });
    registerSecurityIpc(ipcMain);
    registerTaskManagerIpc(ipcMain, { resolveWindow });
    registerWorkspaceCacheIpc(ipcMain, { getSessionForContext: options.getSessionForContext });
    registerSystemToolsIpc(ipcMain, {
        resolveWindow,
        sendNotification,
        areNotificationsEnabled,
        getSentinel: options.getSentinel
    });
    registerTranslationIpc(ipcMain);
    registerMobileSyncIpc(ipcMain, { resolveWindow, sendNotification, areNotificationsEnabled });
    registerPasswordBridgeIpc(ipcMain);
    if (typeof options.getProxyManager === 'function') {
        options.getProxyManager().registerProxyIpc(ipcMain, {
            getSessionForContext: options.getSessionForContext,
            loadBrowserConfig: config.loadBrowserConfig
        });
    }
}

module.exports = {
    registerSystemIpc,
    initializeMemoryWatcher,
    compactMemory,
    readProcSmapsRollup,
    readProcStatTicks,
    resetTaskManagerCaches,
    gatherTaskManagerMetrics,
    getWorkspaceCacheSizes,
    purgeWorkspaceCache,
    purgeAllWorkspaceCaches,
    handleBeforeQuitCachePurge,
    resetQuitCachePurgeState,
    fetchPartitionFavicon,
    resetFaviconCache
};
