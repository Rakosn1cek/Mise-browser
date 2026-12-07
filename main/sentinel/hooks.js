// main/sentinel/hooks.js
// Real-time interception hooks for downloads, Threat Shield origin synergy, clipboard, and local documents

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { stripExecBits } = require('./quarantine');
const { isRawIpHost } = require('./urlSafety');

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

function elevateOriginRisk(report, originUrl, threatShield) {
    if (!report || !originUrl || typeof originUrl !== 'string') return report;

    let hostname = '';
    try {
        hostname = new URL(originUrl).hostname;
    } catch {
        return report;
    }

    const blockedByShield = Boolean(
        threatShield &&
        typeof threatShield.shouldBlock === 'function' &&
        threatShield.shouldBlock(originUrl)
    );
    const rawIpOrigin = isRawIpHost(hostname);

    if (!blockedByShield && !rawIpOrigin) return report;

    const reason = blockedByShield
        ? `Download origin host (${hostname}) is flagged by Threat Shield.`
        : `Download origin uses a raw IP address (${hostname}).`;

    const findings = Array.isArray(report.findings) ? report.findings.slice() : [];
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

    let verdict = report.verdict || 'clean';
    let score = Number(report.score) || 0;
    if (verdict === 'clean') {
        verdict = 'caution';
        score = Math.max(score, 25);
    } else if (verdict === 'caution') {
        verdict = 'danger';
        score = Math.max(score, 65);
    }

    return {
        ...report,
        verdict,
        score: Math.min(100, score),
        findings,
        originElevated: true
    };
}

async function handleCompletedDownload({
    downloadId,
    filePath,
    fileName = '',
    originUrl = '',
    isPrivate = false,
    getMainWindow,
    sendNotification,
    threatShield,
    sentinel,
    loadBrowserConfig
} = {}) {
    if (!filePath || typeof loadBrowserConfig !== 'function' || !sentinel) {
        return null;
    }

    const cfg = loadBrowserConfig();
    if (!cfg || cfg.sentinel_enabled !== true) {
        return null;
    }

    await stripExecBits(filePath).catch(() => {});

    sendToMainWindow(getMainWindow, 'sentinel-download-scan', {
        downloadId,
        filePath,
        filename: fileName || path.basename(filePath),
        status: 'scanning'
    });

    const rawReport = await sentinel.scanFile(filePath, { fileName: fileName || path.basename(filePath) });
    const report = elevateOriginRisk(rawReport, originUrl, threatShield);
    const canonical = resolveCanonicalPath(filePath);

    let status = report.verdict;
    let quarantineRecord = null;

    if (report.verdict === 'danger') {
        if (cfg.sentinel_auto_quarantine === true && !isPrivate) {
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

    const cachedEntry = { ...report, status, quarantineRecord };
    setBounded(downloadReportsById, downloadId, cachedEntry);
    setBounded(downloadReportsByPath, canonical, cachedEntry);

    sendToMainWindow(getMainWindow, 'sentinel-download-scan', {
        downloadId,
        filePath,
        filename: fileName || path.basename(filePath),
        status,
        verdict: report.verdict,
        score: report.score,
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
    elevateOriginRisk,
    handleCompletedDownload,
    isOpenGated,
    confirmOpenDownload,
    getDownloadReport,
    inspectStagedTerminalCommand,
    preflightLocalDocument,
    resetHooksState
};
