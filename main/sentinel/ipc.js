// main/sentinel/ipc.js
// Host-only IPC handlers for Mise Sentinel Security Suite

'use strict';

const os = require('node:os');
const path = require('node:path');
const {
    POSTURE_DEFINITIONS,
    POSTURE_ORDER,
    isValidWorkspaceKey,
    isValidPostureId,
    getWorkspacePostureId,
    resolveEffectiveSentinelPolicy
} = require('./postures');
const policy = require('../policy');
const { extractRegistrableDomain } = require('./domainGuard');
const { extractPackagesFromScript } = require('./intel');

function extractAurPackagesFromInput(text, remoteUrl) {
    const aurPackages = [];
    const seen = new Set();
    const addPkg = (name) => {
        const clean = String(name || '').trim();
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        aurPackages.push({ ecosystem: 'AUR', name: clean });
    };

    if (typeof text === 'string' && text) {
        const extracted = extractPackagesFromScript(text, 'shell');
        for (const p of extracted) {
            if (p && p.ecosystem === 'AUR') addPkg(p.name);
        }
    }
    if (typeof remoteUrl === 'string' && remoteUrl) {
        try {
            const parsed = new URL(remoteUrl);
            if (parsed.hostname.toLowerCase() === 'aur.archlinux.org') {
                const hParam = parsed.searchParams.get('h');
                if (hParam) addPkg(hParam);
                const pkgMatch = /^\/(?:packages|pkgbase)\/([A-Za-z0-9@._+-]+)\/?$/.exec(parsed.pathname);
                if (pkgMatch) addPkg(pkgMatch[1]);
            }
        } catch {
            // Ignore malformed URLs
        }
    }
    return aurPackages;
}

function createBrowserCredentialDeps() {
    return {
        isTrustedDomain: (host) => {
            try {
                return require('../security/trustedDomains').isTrustedDomain(host);
            } catch {
                return false;
            }
        },
        getTrustedDomains: () => {
            try {
                return require('../security/trustedDomains').getTrustedDomains();
            } catch {
                return [];
            }
        },
        getBookmarkHosts: () => {
            try {
                const list = require('../storage').readBookmarks();
                const hosts = [];
                for (let i = 0; i < list.length; i += 1) {
                    const rawUrl = list[i] && list[i].url;
                    if (typeof rawUrl === 'string' && rawUrl) {
                        try {
                            const h = new URL(rawUrl).hostname;
                            if (h) hosts.push(h);
                        } catch {}
                    }
                }
                return hosts;
            } catch {
                return [];
            }
        },
        hasPriorHistoryVisit: (regDomain) => {
            if (!regDomain) return true;
            try {
                const history = require('../storage').getHistoryCache();
                for (let i = 0; i < history.length; i += 1) {
                    const entryUrl = history[i] && history[i].url;
                    if (typeof entryUrl === 'string' && entryUrl) {
                        try {
                            const h = new URL(entryUrl).hostname;
                            if (h && extractRegistrableDomain(h) === regDomain) return true;
                        } catch {}
                    }
                }
                return false;
            } catch {
                return true;
            }
        }
    };
}

const SENTINEL_CHANNELS = Object.freeze([
    'sentinel:get-status',
    'sentinel:get-workspace-posture',
    'sentinel:set-workspace-posture',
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
    'sentinel:inspect-page-trap',
    'sentinel:inspect-form-skimmer',
    'sentinel:sanitise-file',
    'sentinel:export-audit-receipt'
]);

function assertSentinelEnabled(loadBrowserConfig) {
    const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
    if (!cfg || cfg.sentinel_enabled !== true) {
        const err = new Error('Mise Sentinel is disabled.');
        err.code = 'SENTINEL_DISABLED';
        throw err;
    }
}

function registerSentinelIpc(ipcMain, { getSentinel, loadBrowserConfig, updateBrowserConfig, getMainWindow } = {}) {
    if (!ipcMain || typeof getSentinel !== 'function') return;

    function bindWindowGetter() {
        if (typeof getMainWindow !== 'function') return;
        const s = getSentinel();
        if (s && typeof s.setMainWindowGetter === 'function') {
            s.setMainWindowGetter(getMainWindow);
        }
    }

    function resolveContextPolicy(payload = {}) {
        const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
        const workspace = payload && typeof payload.workspace === 'string' && payload.workspace
            ? payload.workspace
            : 'Workspace 1';
        return {
            cfg,
            workspace,
            effective: resolveEffectiveSentinelPolicy(cfg, workspace, {
                isPrivate: Boolean(payload && payload.isPrivate),
                partition: payload && typeof payload.partition === 'string' ? payload.partition : ''
            })
        };
    }

    function recordSocialOutcome(result) {
        if (!result || (result.action !== 'clear' && result.action !== 'block' && result.action !== 'warn')) {
            return;
        }
        const s = getSentinel();
        if (s && typeof s.recordScanOutcome === 'function') {
            s.recordScanOutcome(
                { verdict: result.action === 'warn' ? 'caution' : 'danger' },
                { blocked: result.action !== 'warn' }
            );
        }
    }

    ipcMain.handle('sentinel:get-status', async (event, payload = {}) => {
        const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
        const workspace = payload && typeof payload.workspace === 'string' && payload.workspace
            ? payload.workspace
            : 'Workspace 1';
        if (!cfg || cfg.sentinel_enabled !== true) {
            const posture = getWorkspacePostureId(cfg, workspace);
            return {
                enabled: false,
                workspace,
                posture,
                postureMeta: POSTURE_DEFINITIONS[posture],
                postureOrder: POSTURE_ORDER,
                postureDefinitions: POSTURE_DEFINITIONS,
                statusBadgeEnabled: cfg ? cfg.sentinel_status_badge !== false : true,
                sessionStats: { scanned: 0, cautioned: 0, blocked: 0, quarantined: 0 },
                worker: { running: false, workerGeneration: 0, pendingCount: 0, cacheSize: 0 }
            };
        }
        bindWindowGetter();
        const s = getSentinel();
        if (s && typeof s.setActiveWorkspace === 'function' && payload && payload.workspace && !payload.isPrivate) {
            s.setActiveWorkspace(payload.workspace);
        }
        return s.getStatus(payload);
    });

    ipcMain.handle('sentinel:get-workspace-posture', async (event, payload = {}) => {
        const { workspace, effective } = resolveContextPolicy(payload);
        return {
            workspace,
            posture: effective.posture,
            postureMeta: effective.postureMeta,
            effectivePolicy: effective,
            managed: policy.isManagedKey('sentinel_workspace_postures')
        };
    });

    ipcMain.handle('sentinel:set-workspace-posture', async (event, payload = {}) => {
        const workspace = payload && typeof payload.workspace === 'string' ? payload.workspace.trim() : '';
        const posture = payload && typeof payload.posture === 'string' ? payload.posture.trim() : '';
        if (!isValidWorkspaceKey(workspace) || !isValidPostureId(posture)) {
            return { success: false, reason: 'INVALID_INPUT' };
        }
        if (policy.isManagedKey('sentinel_workspace_postures')) {
            return { success: false, reason: 'MANAGED_BY_POLICY' };
        }
        const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
        const existing = (cfg && cfg.sentinel_workspace_postures && typeof cfg.sentinel_workspace_postures === 'object' && !Array.isArray(cfg.sentinel_workspace_postures))
            ? cfg.sentinel_workspace_postures
            : {};
        const nextMap = { ...existing, [workspace]: posture };
        const updater = typeof updateBrowserConfig === 'function'
            ? updateBrowserConfig
            : require('../config').updateBrowserConfig;
        const res = updater({ sentinel_workspace_postures: nextMap });
        if (!res || res.success !== true) {
            return { success: false, reason: 'UPDATE_REJECTED' };
        }
        const nextCfg = res.config || { ...cfg, sentinel_workspace_postures: nextMap };
        const effective = resolveEffectiveSentinelPolicy(nextCfg, workspace, {
            isPrivate: Boolean(payload && payload.isPrivate),
            partition: payload && typeof payload.partition === 'string' ? payload.partition : ''
        });
        if (nextCfg.sentinel_enabled === true) {
            bindWindowGetter();
            const s = getSentinel();
            if (s && typeof s.setActiveWorkspace === 'function' && workspace !== 'Private') {
                s.setActiveWorkspace(workspace);
            }
            if (s && typeof s.emitStatusUpdate === 'function') {
                s.emitStatusUpdate({ workspace });
            }
        }
        return {
            success: true,
            workspace,
            posture: effective.posture,
            postureMeta: effective.postureMeta,
            effectivePolicy: effective
        };
    });

    async function maybeEnrichWithAurIntel(report, { text = '', remoteUrl = '', payload = {} } = {}) {
        if (!report || typeof report !== 'object') return report;
        const { effective } = resolveContextPolicy(payload);
        if (effective.isPrivate || !effective.pkgIntel) return report;
        const aurPackages = extractAurPackagesFromInput(text, remoteUrl);
        if (aurPackages.length === 0) return report;
        try {
            const intelRes = await getSentinel().getIntel().checkPackageIntel(aurPackages, {
                enabled: true,
                isPrivate: false
            });
            if (!intelRes || (!intelRes.aurMeta && (!Array.isArray(intelRes.findings) || intelRes.findings.length === 0))) {
                return report;
            }
            const existing = Array.isArray(report.findings) ? report.findings.slice() : [];
            const seenKeys = new Set(existing.map((f) => `${f.ruleId || ''}|${f.snippet || ''}`));
            for (const f of (intelRes.findings || [])) {
                const key = `${f.ruleId || ''}|${f.snippet || ''}`;
                if (!seenKeys.has(key)) {
                    seenKeys.add(key);
                    existing.push(f);
                }
            }
            return {
                ...report,
                findings: existing,
                aurMeta: intelRes.aurMeta || report.aurMeta || null,
                externalChecks: intelRes.externalChecks || report.externalChecks
            };
        } catch {
            return report;
        }
    }

    ipcMain.handle('sentinel:scan-text', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const text = typeof payload.text === 'string' ? payload.text : '';
        const fileName = typeof payload.fileName === 'string' ? payload.fileName : 'snippet.txt';
        const profile = typeof payload.profile === 'string' ? payload.profile : null;
        const report = await getSentinel().scanText(text, { fileName, profile });
        return maybeEnrichWithAurIntel(report, { text, payload });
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
        const report = await getSentinel().scanRemoteUrl(url);
        return maybeEnrichWithAurIntel(report, { remoteUrl: report.remoteUrl || url, payload });
    });

    ipcMain.handle('sentinel:preview-url', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const { workspace, effective } = resolveContextPolicy(payload);
        if (effective.isPrivate) {
            return { status: 'disabled', reason: 'PRIVATE_MODE' };
        }
        if (!effective.preclickPreview) {
            return { status: 'disabled', reason: 'PRECLICK_DISABLED' };
        }
        const url = typeof payload.url === 'string' ? payload.url : '';
        if (!url) {
            return { status: 'skipped', reason: 'EMPTY_URL' };
        }
        return getSentinel().previewRemoteUrl(url, {
            workspace,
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

    const getBrowserSocialGuard = () => require('./socialGuard').getDefaultSocialGuard({
        scanText: (text, opts) => getSentinel().scanText(text, opts),
        credentialDeps: createBrowserCredentialDeps()
    });

    ipcMain.handle('sentinel:inspect-clipboard', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const { effective } = resolveContextPolicy(payload);
        if (!effective.socialGuard) {
            return { status: 'disabled', action: 'allow', findings: [] };
        }
        const guard = getBrowserSocialGuard();
        const result = await guard.evaluateClipboardWrite(payload);
        recordSocialOutcome(result);
        return result;
    });

    ipcMain.handle('sentinel:allow-clipboard-copy', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const guard = getBrowserSocialGuard();
        const token = payload && typeof payload.token === 'string' ? payload.token : '';
        return guard.consumeOverrideAndCopy(token);
    });

    ipcMain.handle('sentinel:inspect-credential-context', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const { effective } = resolveContextPolicy(payload);
        if (!effective.socialGuard) {
            return { status: 'disabled', action: 'allow', findings: [] };
        }
        const guard = getBrowserSocialGuard();
        const result = await guard.evaluateCredentialForm(payload);
        recordSocialOutcome(result);
        return result;
    });

    ipcMain.handle('sentinel:allow-social-origin', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const guard = getBrowserSocialGuard();
        const origin = payload && typeof payload.origin === 'string' ? payload.origin : '';
        return guard.allowOriginForSession(origin);
    });

    ipcMain.handle('sentinel:inspect-page-trap', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const { effective } = resolveContextPolicy(payload);
        if (!effective.socialGuard) {
            return { status: 'disabled', action: 'allow', findings: [] };
        }
        const guard = getBrowserSocialGuard();
        const result = await guard.evaluatePageTrap(payload);
        recordSocialOutcome(result);
        return result;
    });

    ipcMain.handle('sentinel:inspect-form-skimmer', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const { effective } = resolveContextPolicy(payload);
        if (!effective.socialGuard) {
            return { status: 'disabled', action: 'allow', findings: [] };
        }
        const guard = getBrowserSocialGuard();
        const result = guard.evaluateFormSkimmer(payload);
        recordSocialOutcome(result);
        return result;
    });

    ipcMain.handle('sentinel:sanitise-file', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const isPrivate = Boolean(payload && (payload.isPrivate === true || payload.partition === 'MisePrivateProfile'));
        if (isPrivate && payload.confirmed !== true) {
            return { saved: false, supported: true, reason: 'PRIVATE_CONFIRMATION_REQUIRED' };
        }

        const cdr = require('./cdr/sanitiser');
        const quarantineId = typeof payload.quarantineId === 'string' ? payload.quarantineId.trim() : '';
        if (quarantineId) {
            const s = getSentinel();
            const vault = (s && typeof s.getVault === 'function')
                ? s.getVault()
                : require('./quarantine').createQuarantineVault();
            const { qPath, record } = await vault.getQuarantineFilePath(quarantineId);
            const fallbackPath = path.join(os.homedir(), 'Downloads', path.basename(record.originalName || 'file'));
            const targetDest = (typeof payload.destPath === 'string' && payload.destPath.trim())
                ? payload.destPath.trim()
                : cdr.buildCleanCopyPath(record.originalPath || fallbackPath);
            const res = await cdr.sanitiseFileToCopy(qPath, {
                destPath: targetDest,
                fileName: record.originalName || qPath
            });
            return {
                ...res,
                saved: Boolean(res.supported && res.destPath),
                fromQuarantine: true,
                quarantineId: record.id
            };
        }

        const filePath = typeof payload.filePath === 'string' ? payload.filePath.trim() : '';
        if (!filePath) throw new Error('File path or quarantine ID is required.');
        const res = await cdr.sanitiseFileToCopy(filePath, {
            destPath: typeof payload.destPath === 'string' ? payload.destPath : '',
            fileName: typeof payload.fileName === 'string' ? payload.fileName : ''
        });
        return {
            ...res,
            saved: Boolean(res.supported && res.destPath),
            fromQuarantine: false
        };
    });

    ipcMain.handle('sentinel:export-audit-receipt', async (event, payload = {}) => {
        assertSentinelEnabled(loadBrowserConfig);
        const { workspace, effective } = resolveContextPolicy(payload);
        return require('./receipts').buildAuditReceipt(payload.report || {}, {
            format: payload.format,
            workspace,
            posture: effective.posture,
            isPrivate: effective.isPrivate,
            appVersion: typeof payload.appVersion === 'string' ? payload.appVersion : '',
            cdrSummary: payload.cdrSummary || null
        });
    });
}

module.exports = {
    SENTINEL_CHANNELS,
    registerSentinelIpc
};
