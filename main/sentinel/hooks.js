// main/sentinel/hooks.js
// Real-time interception hooks for downloads, Threat Shield origin synergy, clipboard, and local documents

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { stripExecBits } = require('./quarantine');
const { isRawIpHost } = require('./urlSafety');
const { resolveEffectiveSentinelPolicy } = require('./postures');
const { verifyReleaseDownloadChecksum } = require('./supplyChain/releaseChecksum');

const MAX_CACHED_REPORTS = 50;
const LOCAL_PREFLIGHT_EXTS = new Set(['.html', '.htm', '.xhtml', '.svg', '.txt']);

const downloadReportsById = new Map();
const downloadReportsByPath = new Map();
const dangerGatedPaths = new Set();

function resolveCanonicalPath(filePath) {
    if (!filePath || typeof filePath !== 'string') return '';
    try {
        return fs.realpathSync(filePath);
    } catch {
        try {
            return path.resolve(filePath);
        } catch {
            return filePath;
        }
    }
}

function setBounded(map, key, val) {
    if (!key) return;
    if (map.has(key)) {
        map.delete(key);
    } else if (map.size >= MAX_CACHED_REPORTS) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
    }
    map.set(key, val);
}

function sendToMainWindow(getMainWindow, channel, payload) {
    if (typeof getMainWindow !== 'function') return;
    try {
        const win = getMainWindow();
        if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send(channel, payload);
        }
    } catch {
        // Ignore window teardown races
    }
}

const DECEPTIVE_DOUBLE_EXT_RE = /\.(?:pdf|docx?|xlsx?|pptx?|txt|rtf|csv|png|jpe?g|gif|webp|mp3|mp4|zip)\.(?:sh|bash|zsh|exe|msi|bat|cmd|ps1|vbs|js|jse|hta|lnk|scr|com|pif|desktop|appimage|run|py)$/i;

function isDeceptiveDoubleExtension(fileName) {
    if (typeof fileName !== 'string' || !fileName) return false;
    return DECEPTIVE_DOUBLE_EXT_RE.test(path.basename(fileName.trim()));
}

function elevateOriginRisk(report, originUrl, threatShield, opts = {}) {
    if (!report) return report;

    let hostname = '';
    if (originUrl && typeof originUrl === 'string') {
        try {
            hostname = new URL(originUrl).hostname;
        } catch {
            hostname = '';
        }
    }

    const blockedByShield = Boolean(
        hostname &&
        threatShield &&
        typeof threatShield.shouldBlock === 'function' &&
        threatShield.shouldBlock(originUrl)
    );
    const rawIpOrigin = hostname ? isRawIpHost(hostname) : false;

    let activeSeFlags = [];
    if (hostname && typeof opts.getActiveFlagsForOrigin === 'function') {
        const res = opts.getActiveFlagsForOrigin(hostname);
        if (Array.isArray(res)) activeSeFlags = res;
    } else if (hostname && opts.socialGuardEnabled === true) {
        try {
            const res = require('./socialGuard').getDefaultSocialGuard().getActiveFlagsForOrigin(hostname);
            if (Array.isArray(res)) activeSeFlags = res;
        } catch {}
    }

    const doubleExt = isDeceptiveDoubleExtension(opts.fileName || '');
    const hasSocialLure = activeSeFlags.length > 0 || doubleExt;

    if (!blockedByShield && !rawIpOrigin && !hasSocialLure) return report;

    const findings = Array.isArray(report.findings) ? report.findings.slice() : [];
    let verdict = report.verdict || 'clean';
    let score = Number(report.score) || 0;

    if (blockedByShield || rawIpOrigin) {
        const reason = blockedByShield
            ? `Download origin host (${hostname}) is flagged by Threat Shield.`
            : `Download origin uses a raw IP address (${hostname}).`;
        findings.push({
            ruleId: 'SENTINEL-ORIGIN-001',
            name: blockedByShield ? 'Threat Shield Flagged Download Origin' : 'Raw IP Address Download Origin',
            category: 'origin-risk',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: reason,
            snippet: hostname,
            suppressed: false
        });
        if (verdict === 'clean') {
            verdict = 'caution';
            score = Math.max(score, 25);
        } else if (verdict === 'caution') {
            verdict = 'danger';
            score = Math.max(score, 65);
        }
    }

    if (hasSocialLure) {
        const parts = [];
        if (activeSeFlags.length > 0) {
            parts.push(`origin (${hostname || 'unknown'}) triggered ${activeSeFlags.join(', ')}`);
        }
        if (doubleExt) {
            parts.push(`filename "${path.basename(opts.fileName)}" uses a disguised double extension`);
        }
        findings.push({
            ruleId: 'SENTINEL-SE-012',
            name: 'Download Correlated with Social-Engineering Deception',
            category: 'social-engineering',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: `Download correlated with social-engineering lure: ${parts.join(' and ')}.`,
            snippet: doubleExt ? path.basename(opts.fileName) : hostname,
            suppressed: false
        });
        if (verdict === 'clean') {
            verdict = 'caution';
            score = Math.max(score, 25);
        } else if (verdict === 'caution') {
            verdict = 'danger';
            score = Math.max(score, 65);
        }
    }

    let narrative = report.narrative;
    try {
        narrative = require('./narrative').buildAttackNarrative({
            findings,
            decodedLayers: report.decodedLayers,
            stages: report.stages,
            verdict
        });
    } catch {}

    return {
        ...report,
        verdict,
        score: Math.min(100, score),
        findings,
        narrative,
        originElevated: true
    };
}

async function handleCompletedDownload({
    downloadId,
    filePath,
    fileName = '',
    originUrl = '',
    isPrivate = false,
    workspace = '',
    partition = '',
    getMainWindow,
    sendNotification,
    threatShield,
    sentinel,
    loadBrowserConfig,
    fetchImpl
} = {}) {
    if (!filePath || typeof loadBrowserConfig !== 'function' || !sentinel) {
        return null;
    }

    const cfg = loadBrowserConfig();
    const resolvedWorkspace = isPrivate
        ? 'Private'
        : (workspace || (typeof sentinel.getActiveWorkspace === 'function' ? sentinel.getActiveWorkspace() : ''));
    const effective = resolveEffectiveSentinelPolicy(cfg, resolvedWorkspace, { isPrivate, partition });
    if (!effective.enabled) {
        return null;
    }

    await stripExecBits(filePath).catch(() => {});

    sendToMainWindow(getMainWindow, 'sentinel-download-scan', {
        downloadId,
        filePath,
        filename: fileName || path.basename(filePath),
        status: 'scanning',
        posture: effective.posture
    });

    const rawReport = await sentinel.scanFile(filePath, {
        fileName: fileName || path.basename(filePath),
        skipStats: true
    });
    const report = elevateOriginRisk(rawReport, originUrl, threatShield, {
        fileName: fileName || path.basename(filePath),
        socialGuardEnabled: effective.socialGuard
    });

    if (effective.pkgIntel === true && !isPrivate && originUrl) {
        try {
            const checksumRes = await verifyReleaseDownloadChecksum({
                originUrl,
                filePath,
                actualSha256: report.sha256,
                isPrivate,
                enabled: true,
                fetchImpl
            });
            if (checksumRes && (checksumRes.status === 'verified' || checksumRes.status === 'mismatch')) {
                report.hashVerification = checksumRes;
                if (checksumRes.status === 'mismatch') {
                    report.findings = Array.isArray(report.findings) ? report.findings.slice() : [];
                    report.findings.push({
                        ruleId: 'SENTINEL-SC-013',
                        name: 'Release Checksum Mismatch (SHA256SUMS)',
                        category: 'supply-chain',
                        severity: 'Critical',
                        stage: 'execution',
                        line: 1,
                        explanation: `Downloaded release asset SHA-256 (${checksumRes.actualHash}) does not match sibling checksum (${checksumRes.expectedHash}).`,
                        snippet: checksumRes.assetName,
                        suppressed: false
                    });
                    report.verdict = 'danger';
                    report.score = Math.max(Number(report.score) || 0, 90);
                }
            }
        } catch {
            // Do not fail download completion if checksum lookup errors transiently
        }
    }

    const canonical = resolveCanonicalPath(filePath);

    let status = report.verdict;
    let quarantineRecord = null;

    if (report.verdict === 'danger') {
        if (effective.autoQuarantine && !effective.inMemoryQuarantineOnly) {
            quarantineRecord = await sentinel.quarantineFile(filePath, {
                fileName: fileName || path.basename(filePath),
                originUrl,
                sha256: report.sha256,
                verdict: report.verdict,
                score: report.score,
                findings: report.findings,
                isPrivate: false
            });
            status = 'quarantined';
            if (typeof sendNotification === 'function') {
                sendNotification(
                    'Mise Sentinel Quarantine',
                    `${fileName || path.basename(filePath)} was quarantined due to a Danger verdict.`
                );
            }
        } else {
            if (canonical) dangerGatedPaths.add(canonical);
            if (typeof sendNotification === 'function') {
                sendNotification(
                    'Mise Sentinel Warning',
                    `${fileName || path.basename(filePath)} triggered a Danger verdict and is gated before opening.`
                );
            }
        }
    }

    if (typeof sentinel.recordScanOutcome === 'function') {
        sentinel.recordScanOutcome(report, {
            quarantined: status === 'quarantined',
            blocked: report.verdict === 'danger'
        });
    }

    const cachedEntry = {
        ...report,
        status,
        quarantineRecord,
        posture: effective.posture,
        hashVerification: report.hashVerification || null
    };
    setBounded(downloadReportsById, downloadId, cachedEntry);
    setBounded(downloadReportsByPath, canonical, cachedEntry);

    sendToMainWindow(getMainWindow, 'sentinel-download-scan', {
        downloadId,
        filePath,
        filename: fileName || path.basename(filePath),
        status,
        posture: effective.posture,
        verdict: report.verdict,
        score: report.score,
        hashVerification: cachedEntry.hashVerification,
        report: cachedEntry,
        quarantineRecord
    });

    return cachedEntry;
}

function isOpenGated(filePath) {
    const canonical = resolveCanonicalPath(filePath);
    return Boolean(canonical && dangerGatedPaths.has(canonical));
}

function confirmOpenDownload(filePath) {
    const canonical = resolveCanonicalPath(filePath);
    if (!canonical) return false;
    return dangerGatedPaths.delete(canonical);
}

function getDownloadReport(idOrPath) {
    if (!idOrPath || typeof idOrPath !== 'string') return null;
    if (downloadReportsById.has(idOrPath)) {
        return downloadReportsById.get(idOrPath);
    }
    const canonical = resolveCanonicalPath(idOrPath);
    return downloadReportsByPath.get(canonical) || null;
}

async function inspectStagedTerminalCommand(commandStr, {
    getMainWindow,
    sendNotification,
    sentinel,
    loadBrowserConfig
} = {}) {
    if (!commandStr || typeof loadBrowserConfig !== 'function' || !sentinel) {
        return { skipped: true };
    }
    const cfg = loadBrowserConfig();
    if (!cfg || cfg.sentinel_enabled !== true) {
        return { skipped: true };
    }

    const report = await sentinel.scanText(commandStr, {
        fileName: 'clipboard-command.sh',
        profile: 'shell'
    });

    if (report && (report.verdict === 'caution' || report.verdict === 'danger')) {
        sendToMainWindow(getMainWindow, 'sentinel-clipboard-warning', {
            command: commandStr,
            report
        });
        if (typeof sendNotification === 'function') {
            sendNotification(
                'Mise Sentinel Clipboard Alert',
                `Staged terminal command flagged as ${report.verdict.toUpperCase()} (${report.score}/100).`
            );
        }
    }

    return { skipped: false, report };
}

async function preflightLocalDocument(filePath, {
    sentinel,
    loadBrowserConfig,
    validateLocalDocumentPath,
    getAllowLocalDocuments
} = {}) {
    if (typeof validateLocalDocumentPath !== 'function') {
        return { allowed: false, reason: 'invalid_validator' };
    }
    const val = validateLocalDocumentPath(filePath);
    if (!val.allowed) {
        return { allowed: false, reason: val.reason };
    }

    const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
    const localDocsEnabled = Boolean(
        (cfg && cfg.allow_local_documents === true) ||
        (typeof getAllowLocalDocuments === 'function' && getAllowLocalDocuments())
    );
    const sentinelEnabled = Boolean(cfg && cfg.sentinel_enabled === true);
    const ext = path.extname(val.resolvedPath || '').toLowerCase();

    if (!sentinelEnabled || !localDocsEnabled || !LOCAL_PREFLIGHT_EXTS.has(ext) || !sentinel) {
        return { allowed: true, skipped: true, resolvedPath: val.resolvedPath };
    }

    const report = await sentinel.scanFile(val.resolvedPath, {
        fileName: path.basename(val.resolvedPath)
    });

    return {
        allowed: report.verdict !== 'danger',
        skipped: false,
        verdict: report.verdict,
        report,
        resolvedPath: val.resolvedPath
    };
}

function resetHooksState() {
    downloadReportsById.clear();
    downloadReportsByPath.clear();
    dangerGatedPaths.clear();
}

module.exports = {
    isDeceptiveDoubleExtension,
    elevateOriginRisk,
    handleCompletedDownload,
    isOpenGated,
    confirmOpenDownload,
    getDownloadReport,
    inspectStagedTerminalCommand,
    preflightLocalDocument,
    resetHooksState
};
