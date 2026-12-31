// main/passwordBridge/ipc.js
// Host-only IPC handlers for External Password Manager Bridge

const config = require('../config');
const passwordBridge = require('./index');

function registerPasswordBridgeIpc(ipcMain) {
    ipcMain.handle('password-bridge:status', () => {
        const cfg = config.loadBrowserConfig();
        return passwordBridge.getStatus(cfg);
    });

    ipcMain.handle('password-bridge:test-connection', async (_event, override) => {
        const cfg = config.loadBrowserConfig();
        const mergedCfg = {
            ...cfg,
            ...(override && typeof override.password_bridge_provider === 'string'
                ? { password_bridge_provider: override.password_bridge_provider }
                : {}),
            ...(override && typeof override.password_bridge_custom_command === 'string'
                ? { password_bridge_custom_command: override.password_bridge_custom_command }
                : {})
        };
        return passwordBridge.testConnection(mergedCfg, { configDir: config.CONFIG_DIR });
    });

    ipcMain.handle('password-bridge:lookup', async (_event, payload) => {
        const cfg = config.loadBrowserConfig();
        const targetUrl = payload && typeof payload.url === 'string' ? payload.url : '';
        return passwordBridge.lookupCredentials(targetUrl, cfg, { configDir: config.CONFIG_DIR });
    });
}

module.exports = {
    registerPasswordBridgeIpc
};
