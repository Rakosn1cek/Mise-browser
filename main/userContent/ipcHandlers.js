// main/userContent/ipcHandlers.js
// User content subsystem initialisation, quit cleanup, and IPC channel handlers

const fs = require('node:fs');
const path = require('node:path');
const { app, shell, ipcMain } = require('electron');
const {
    setStorageDir,
    getStorageDir,
    sanitizeScriptId,
    isValidStorageKey,
    loadScriptStorage,
    setScriptValue,
    deleteScriptValue,
    flushScriptStorage,
    hasSpecificStorageGrant
} = require('./scriptStorage');
const { activeTokens, validateTokenSender } = require('./tokens');
const { executeGmXmlHttpRequest } = require('./gmXhr');
const {
    configureLoader,
    getScriptsDir,
    getStylesDir,
    getLoadedScripts,
    getLoadedStyles,
    reloadScripts,
    reloadStyles,
    notifyRenderer,
    setupWatchers,
    closeWatchers,
    createTemplateFilesIfEmpty,
    getMatchingUserStyles,
    getMatchingUserContent
} = require('./loader');

let beforeQuitRegistered = false;
let diskHydrated = false;
let ipcRegistered = false;

function hydrateUserContentFromDisk() {
    if (diskHydrated) return;
    const scriptsDir = getScriptsDir();
    const stylesDir = getStylesDir();
    const storageDir = getStorageDir();

    if (!fs.existsSync(scriptsDir)) fs.mkdirSync(scriptsDir, { recursive: true });
    if (!fs.existsSync(stylesDir)) fs.mkdirSync(stylesDir, { recursive: true });
    if (!fs.existsSync(storageDir)) fs.mkdirSync(storageDir, { recursive: true });

    createTemplateFilesIfEmpty();
    reloadScripts();
    reloadStyles();
    setupWatchers();
    diskHydrated = true;
}

function ensureUserContentHydrated() {
    if (!diskHydrated) {
        hydrateUserContentFromDisk();
    }
}

function initializeUserContent(configDir, mainWindow, options = {}) {
    configureLoader(configDir, mainWindow);
    setStorageDir(path.join(configDir, 'script-storage'));
    diskHydrated = false;

    if (!options || !options.deferDiskInit) {
        hydrateUserContentFromDisk();
    }

    if (!beforeQuitRegistered && app && typeof app.on === 'function') {
        app.on('before-quit', () => {
            closeWatchers();
            flushScriptStorage();
        });
        beforeQuitRegistered = true;
    }

    if (ipcRegistered) return;
    ipcRegistered = true;

    ipcMain.handle('get-user-content-for-url', (event, url) => {
        ensureUserContentHydrated();
        return getMatchingUserContent(url);
    });

    ipcMain.handle('get-user-styles-for-url', (event, url) => {
        ensureUserContentHydrated();
        return getMatchingUserStyles(url);
    });

    ipcMain.handle('reload-user-content', () => {
        ensureUserContentHydrated();
        const scCount = reloadScripts();
        const stCount = reloadStyles();
        notifyRenderer('all');
        return { scriptsCount: scCount, stylesCount: stCount };
    });

    ipcMain.handle('open-user-scripts-dir', async () => {
        const dir = getScriptsDir();
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        return shell.openPath(dir);
    });

    ipcMain.handle('open-user-styles-dir', async () => {
        const dir = getStylesDir();
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        return shell.openPath(dir);
    });

    ipcMain.handle('open-user-script-storage-dir', async () => {
        const dir = getStorageDir();
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        return shell.openPath(dir);
    });

    ipcMain.handle('get-user-content-summary', () => {
        ensureUserContentHydrated();
        const scripts = getLoadedScripts();
        const styles = getLoadedStyles();
        return {
            scriptsCount: scripts.length,
            stylesCount: styles.length,
            scripts: scripts.map(s => ({
                name: s.name,
                filename: s.filename,
                sentinelAudit: s.sentinelAudit || null
            })),
            styles: styles.map(s => ({ name: s.name, filename: s.filename }))
        };
    });

    ipcMain.handle('gm-xmlhttprequest', async (event, payload) => {
        const { token, details } = payload || {};
        if (!token || !activeTokens.has(token)) {
            throw new Error('Unauthorized: Invalid or expired GM token');
        }
        const tokenData = activeTokens.get(token);
        validateTokenSender(tokenData, event);
        return executeGmXmlHttpRequest(details, tokenData);
    });

    ipcMain.handle('gm-storage-set', async (event, payload) => {
        const { token, scriptId, key, value } = payload || {};
        if (!token || !activeTokens.has(token)) {
            throw new Error('Unauthorized: Invalid or expired GM token');
        }
        const tokenData = activeTokens.get(token);
        validateTokenSender(tokenData, event);
        if (!tokenData || tokenData.scriptId !== sanitizeScriptId(scriptId)) {
            throw new Error('Unauthorized: Script ID mismatch');
        }
        if (!hasSpecificStorageGrant(tokenData, 'gm_setvalue')) {
            throw new Error('Permission denied: userscript does not declare GM_setValue @grant');
        }
        if (!isValidStorageKey(key)) {
            throw new Error('Permission denied: invalid or forbidden storage key');
        }
        setScriptValue(scriptId, key, value, { defer: true });
        return true;
    });

    ipcMain.handle('gm-storage-delete', async (event, payload) => {
        const { token, scriptId, key } = payload || {};
        if (!token || !activeTokens.has(token)) {
            throw new Error('Unauthorized: Invalid or expired GM token');
        }
        const tokenData = activeTokens.get(token);
        validateTokenSender(tokenData, event);
        if (!tokenData || tokenData.scriptId !== sanitizeScriptId(scriptId)) {
            throw new Error('Unauthorized: Script ID mismatch');
        }
        if (!hasSpecificStorageGrant(tokenData, 'gm_deletevalue')) {
            throw new Error('Permission denied: userscript does not declare GM_deleteValue @grant');
        }
        if (!isValidStorageKey(key)) {
            return true;
        }
        deleteScriptValue(scriptId, key, { defer: true });
        return true;
    });

    ipcMain.handle('gm-storage-get', async (event, payload) => {
        const { token, scriptId } = payload || {};
        if (!token || !activeTokens.has(token)) {
            throw new Error('Unauthorized: Invalid or expired GM token');
        }
        const tokenData = activeTokens.get(token);
        validateTokenSender(tokenData, event);
        if (!tokenData || tokenData.scriptId !== sanitizeScriptId(scriptId)) {
            throw new Error('Unauthorized: Script ID mismatch');
        }
        if (!hasSpecificStorageGrant(tokenData, ['gm_getvalue', 'gm_listvalues'])) {
            throw new Error('Permission denied: userscript does not declare GM_getValue @grant');
        }
        return loadScriptStorage(scriptId);
    });
}

module.exports = {
    initializeUserContent,
    hydrateUserContentFromDisk,
    ensureUserContentHydrated
};
