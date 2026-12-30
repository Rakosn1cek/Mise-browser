// main/userContent/ipcHandlers.js
// User content subsystem initialisation, quit cleanup, and IPC channel handlers

const fs = require('node:fs');
const path = require('node:path');
const { app, shell, ipcMain, dialog } = require('electron');
const {
    MAX_USER_CONTENT_BYTES,
    getStarterTemplate,
    buildInstallReviewPayload,
    installUserContent,
    checkUserScriptUpdate
} = require('./installer');
const { cacheDependenciesForScript } = require('./depCache');
const { parseUserScriptMetadata } = require('./metadataParser');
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
    getMatchingUserContent,
    setItemEnabled,
    setWorkspaceItemOverride,
    deleteUserContentItem,
    resolveUserContentFilePath,
    getUserContentSummary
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

    ipcMain.handle('get-user-content-for-url', (event, url, workspace) => {
        ensureUserContentHydrated();
        return getMatchingUserContent(url, { workspace });
    });

    ipcMain.handle('get-user-styles-for-url', (event, url, workspace) => {
        ensureUserContentHydrated();
        return getMatchingUserStyles(url, { workspace });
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

    ipcMain.handle('get-user-content-summary', (event, targetUrl, workspace) => {
        ensureUserContentHydrated();
        return getUserContentSummary(targetUrl, { workspace });
    });

    ipcMain.handle('set-user-content-enabled', (event, payload) => {
        ensureUserContentHydrated();
        const { kind, filename, enabled } = payload || {};
        return setItemEnabled(kind, filename, enabled);
    });

    ipcMain.handle('set-user-content-workspace-override', (event, payload) => {
        ensureUserContentHydrated();
        const { workspace, kind, filename, enabled } = payload || {};
        return setWorkspaceItemOverride(workspace, kind, filename, enabled);
    });

    ipcMain.handle('check-user-script-update', async (event, filename) => {
        ensureUserContentHydrated();
        return checkUserScriptUpdate(filename);
    });

    ipcMain.handle('delete-user-content-item', (event, payload) => {
        ensureUserContentHydrated();
        const { kind, filename } = payload || {};
        return deleteUserContentItem(kind, filename);
    });

    ipcMain.handle('open-user-content-file', async (event, payload) => {
        ensureUserContentHydrated();
        const { kind, filename } = payload || {};
        const filePath = resolveUserContentFilePath(kind, filename);
        return shell.openPath(filePath);
    });

    ipcMain.handle('user-content:inspect-item', (event, payload) => {
        ensureUserContentHydrated();
        const { kind, filename } = payload || {};
        const filePath = resolveUserContentFilePath(kind, filename);
        const code = fs.readFileSync(filePath, 'utf8');
        const review = buildInstallReviewPayload(kind, code, { filename });
        return {
            ...review,
            willOverwrite: false,
            readOnly: true
        };
    });

    ipcMain.handle('get-user-content-starter', (event, kind) => {
        return getStarterTemplate(kind);
    });

    ipcMain.handle('prepare-user-content-review', (event, payload) => {
        ensureUserContentHydrated();
        const { kind, code, filename, sourceUrl } = payload || {};
        return buildInstallReviewPayload(kind, code, { filename, sourceUrl });
    });

    ipcMain.handle('install-user-content', async (event, payload) => {
        ensureUserContentHydrated();
        const { kind, filename, code } = payload || {};
        const result = installUserContent(kind, filename, code);
        if (kind === 'script') {
            const meta = parseUserScriptMetadata(code, result.filename);
            if ((meta.requires && meta.requires.length > 0) || (meta.resources && meta.resources.length > 0)) {
                await cacheDependenciesForScript(result.filename, meta);
                reloadScripts();
            }
        }
        return result;
    });

    ipcMain.handle('import-user-content-file', async () => {
        ensureUserContentHydrated();
        const result = await dialog.showOpenDialog({
            title: 'Import User Script or User Style',
            properties: ['openFile'],
            filters: [
                { name: 'User Scripts & Styles', extensions: ['js', 'css'] }
            ]
        });
        if (!result || result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
            return { canceled: true };
        }
        const selectedPath = result.filePaths[0];
        const stats = fs.statSync(selectedPath);
        if (stats.size > MAX_USER_CONTENT_BYTES) {
            throw new Error(`Selected file exceeds maximum size (${MAX_USER_CONTENT_BYTES} bytes)`);
        }
        const code = fs.readFileSync(selectedPath, 'utf8');
        const ext = path.extname(selectedPath).toLowerCase();
        const kind = ext === '.css' ? 'style' : 'script';
        const review = buildInstallReviewPayload(kind, code, {
            filename: path.basename(selectedPath)
        });
        return { canceled: false, review };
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
