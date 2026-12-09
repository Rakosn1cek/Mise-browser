// main/sentinel/ipc.js
// Host-only IPC handlers for Mise Sentinel Security Suite

'use strict';

const SENTINEL_CHANNELS = Object.freeze([
    'sentinel:get-status',
    'sentinel:scan-text',
    'sentinel:scan-file',
    'sentinel:scan-remote-url',
    'sentinel:preview-url',
    'sentinel:detonate-text',
    'sentinel:feed-audit',
    'sentinel:build-rule-candidate',
    'sentinel:quarantine-list',
    'sentinel:quarantine-restore',
    'sentinel:quarantine-delete',
    'sentinel:confirm-open',
    'sentinel:get-download-report',
    'sentinel:preflight-local-document',
    'sentinel:inspect-clipboard',
    'sentinel:allow-clipboard-copy',
    'sentinel:inspect-credential-context',
    'sentinel:allow-social-origin',
    'sentinel:inspect-page-trap'
]);

function assertSentinelEnabled(loadBrowserConfig) {
    const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
    if (!cfg || cfg.sentinel_enabled !== true) {
        const err = new Error('Mise Sentinel is disabled.');
        err.code = 'SENTINEL_DISABLED';
        throw err;
    }
}

function registerSentinelIpc(ipcMain, { getSentinel, loadBrowserConfig } = {}) {
    if (!ipcMain || typeof getSentinel !== 'function') return;

    ipcMain.handle('sentinel:get-status', async () => {
        const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
        if (!cfg || cfg.sentinel_enabled !== true) {
            return {
                enabled: false,
                worker: { running: false, workerGeneration: 0, pendingCount: 0, cacheSize: 0 }
            };
        }
        return getSentinel().getStatus();
    });

    ipcMain.handle('sentinel:scan-text', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const text = typeof payload.text === 'string' ? payload.text : '';
        const fileName = typeof payload.fileName === 'string' ? payload.fileName : 'snippet.txt';
        const profile = typeof payload.profile === 'string' ? payload.profile : null;
        return getSentinel().scanText(text, { fileName, profile });
    });

    ipcMain.handle('sentinel:detonate-text', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const text = typeof payload.text === 'string' ? payload.text : '';
        const fileName = typeof payload.fileName === 'string' ? payload.fileName : 'payload.js';
        return getSentinel().detonateText(text, { fileName });
    });

    ipcMain.handle('sentinel:feed-audit', async () => {
        assertSentinelEnabled(loadBrowserConfig);
        return getSentinel().getFeedAudit();
    });

    ipcMain.handle('sentinel:build-rule-candidate', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        if (payload && (payload.isPrivate === true || payload.partition === 'MisePrivateProfile')) {
            return { allowed: false, reason: 'PRIVATE_MODE' };
        }
        return getSentinel().buildRuleCandidate({
            title: typeof payload.title === 'string' ? payload.title : '',
            description: typeof payload.description === 'string' ? payload.description : '',
            category: typeof payload.category === 'string' ? payload.category : 'obfuscation',
            sampleSnippet: typeof payload.sampleSnippet === 'string' ? payload.sampleSnippet : '',
            findings: Array.isArray(payload.findings) ? payload.findings : [],
            isPrivate: false
        });
    });

    ipcMain.handle('sentinel:scan-file', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const filePath = typeof payload.filePath === 'string' ? payload.filePath : '';
        if (!filePath) throw new Error('File path is required.');
        return getSentinel().scanFile(filePath, { fileName: payload.fileName || filePath });
    });

    ipcMain.handle('sentinel:scan-remote-url', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const url = typeof payload.url === 'string' ? payload.url : '';
        if (!url) throw new Error('Remote URL is required.');
        return getSentinel().scanRemoteUrl(url);
    });

    ipcMain.handle('sentinel:preview-url', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
        if (!cfg || cfg.sentinel_preclick_preview !== true) {
            return { status: 'disabled', reason: 'PRECLICK_DISABLED' };
        }
        if (payload && (payload.isPrivate === true || payload.partition === 'MisePrivateProfile')) {
            return { status: 'disabled', reason: 'PRIVATE_MODE' };
        }
        const url = typeof payload.url === 'string' ? payload.url : '';
        if (!url) {
            return { status: 'skipped', reason: 'EMPTY_URL' };
        }
        return getSentinel().previewRemoteUrl(url, {
            isPrivate: false,
            partition: typeof payload.partition === 'string' ? payload.partition : ''
        });
    });

    ipcMain.handle('sentinel:quarantine-list', async () => {
        assertSentinelEnabled(loadBrowserConfig);
        return getSentinel().listQuarantined();
    });

    ipcMain.handle('sentinel:quarantine-restore', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        return getSentinel().restoreQuarantined(payload.id, {
            destPath: payload.destPath,
            confirmed: payload.confirmed === true
        });
    });

    ipcMain.handle('sentinel:quarantine-delete', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        return getSentinel().deleteQuarantined(payload.id);
    });

    ipcMain.handle('sentinel:confirm-open', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const filePath = typeof payload.filePath === 'string' ? payload.filePath : '';
        return require('./hooks').confirmOpenDownload(filePath);
    });

    ipcMain.handle('sentinel:get-download-report', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const idOrPath = typeof payload.idOrPath === 'string' ? payload.idOrPath : '';
        return require('./hooks').getDownloadReport(idOrPath);
    });

    ipcMain.handle('sentinel:preflight-local-document', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const filePath = typeof payload.filePath === 'string' ? payload.filePath : '';
        const localDocs = require('../security/localDocuments');
        return localDocs.preflightLocalDocument(filePath, {
            sentinel: getSentinel(),
            loadBrowserConfig
        });
    });

    ipcMain.handle('sentinel:inspect-clipboard', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
        if (!cfg || cfg.sentinel_social_guard !== true) {
            return { status: 'disabled', action: 'allow', findings: [] };
        }
        const guard = require('./socialGuard').getDefaultSocialGuard({
            scanText: (text, opts) => getSentinel().scanText(text, opts)
        });
        return guard.evaluateClipboardWrite(payload);
    });

    ipcMain.handle('sentinel:allow-clipboard-copy', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const guard = require('./socialGuard').getDefaultSocialGuard({
            scanText: (text, opts) => getSentinel().scanText(text, opts)
        });
        const token = payload && typeof payload.token === 'string' ? payload.token : '';
        return guard.consumeOverrideAndCopy(token);
    });

    ipcMain.handle('sentinel:inspect-credential-context', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
        if (!cfg || cfg.sentinel_social_guard !== true) {
            return { status: 'disabled', action: 'allow', findings: [] };
        }
        const guard = require('./socialGuard').getDefaultSocialGuard({
            scanText: (text, opts) => getSentinel().scanText(text, opts)
        });
        return guard.evaluateCredentialForm(payload);
    });

    ipcMain.handle('sentinel:allow-social-origin', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const guard = require('./socialGuard').getDefaultSocialGuard({
            scanText: (text, opts) => getSentinel().scanText(text, opts)
        });
        const origin = payload && typeof payload.origin === 'string' ? payload.origin : '';
        return guard.allowOriginForSession(origin);
    });

    ipcMain.handle('sentinel:inspect-page-trap', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
        if (!cfg || cfg.sentinel_social_guard !== true) {
            return { status: 'disabled', action: 'allow', findings: [] };
        }
        const guard = require('./socialGuard').getDefaultSocialGuard({
            scanText: (text, opts) => getSentinel().scanText(text, opts)
        });
        return guard.evaluatePageTrap(payload);
    });
}

module.exports = {
    SENTINEL_CHANNELS,
    registerSentinelIpc
};
