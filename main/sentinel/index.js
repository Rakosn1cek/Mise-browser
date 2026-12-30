// main/sentinel/index.js
// Lean lazy facade for the Mise Sentinel Security Suite

'use strict';

const path = require('node:path');
const config = require('../config');
const { createWorkerHarness } = require('./workerPool');
const { createQuarantineVault } = require('./quarantine');
const { fetchRemoteScript, ALLOWED_RAW_HOSTS, isPreviewableRemoteUrl } = require('./remote');
const { createPreclickPreviewService } = require('./preview');
const { createIntelClient } = require('./intel');
const postures = require('./postures');

let harness = null;
let vault = null;
let intel = null;
let previewService = null;

function emitStatusUpdate(opts = {}) { postures.emitStatusUpdate(getStatus(opts)); }
function recordScanOutcome(report, opts = {}) { postures.recordScanOutcome(report, opts); emitStatusUpdate(); }

function isEnabled() {
    const cfg = config.loadBrowserConfig();
    return Boolean(cfg && cfg.sentinel_enabled === true);
}

function assertEnabled() {
    if (!isEnabled()) {
        const err = new Error('Mise Sentinel is disabled.');
        err.code = 'SENTINEL_DISABLED';
        throw err;
    }
}

function getHarness() {
    if (!harness) {
        harness = createWorkerHarness({ timeoutMs: 2000, idleTimeoutMs: 60000, maxCacheEntries: 50, userFeedDir: path.join(config.CONFIG_DIR, 'sentinel') });
    }
    return harness;
}

function getVault() {
    if (!vault) {
        vault = createQuarantineVault();
    }
    return vault;
}

function getIntel() {
    if (!intel) intel = createIntelClient();
    return intel;
}

function getPreviewService() {
    if (!previewService) previewService = createPreclickPreviewService({ fetchRemoteScript, scanText });
    return previewService;
}

function getStatus(opts = {}) {
    const cfg = config.loadBrowserConfig();
    const workerStats = harness ? harness.getStats() : { running: false, workerGeneration: 0, pendingCount: 0, cacheSize: 0 };
    return postures.buildSentinelStatusPayload(cfg, opts, workerStats);
}

async function runScan(method, target, opts = {}) {
    assertEnabled();
    const mutedRules = opts.mutedRules || config.loadBrowserConfig().sentinel_muted_rules || [];
    const report = await getHarness()[method](target, { ...opts, mutedRules });
    if (!opts || opts.skipStats !== true) recordScanOutcome(report);
    return report;
}

function scanText(text, opts = {}) { return runScan('scanText', text, opts); }
function scanFile(filePath, opts = {}) { return runScan('scanFile', filePath, opts); }

async function scanRemoteUrl(rawUrl, opts = {}) {
    assertEnabled();
    const fetched = await fetchRemoteScript(rawUrl);
    const report = await scanText(fetched.text, { ...opts, fileName: fetched.fileName || fetched.url });
    return { ...report, remoteUrl: fetched.url, sizeBytes: fetched.sizeBytes };
}

async function previewRemoteUrl(rawUrl, opts = {}) {
    assertEnabled();
    const workspace = (opts && typeof opts.workspace === 'string' && opts.workspace) ? opts.workspace : postures.getActiveWorkspace();
    const effective = postures.resolveEffectiveSentinelPolicy(config.loadBrowserConfig(), workspace, {
        isPrivate: Boolean(opts && opts.isPrivate),
        partition: opts && typeof opts.partition === 'string' ? opts.partition : ''
    });
    if (effective.isPrivate) return { status: 'disabled', reason: 'PRIVATE_MODE' };
    if (!effective.preclickPreview) return { status: 'disabled', reason: 'PRECLICK_DISABLED' };
    return getPreviewService().previewUrl(rawUrl, opts);
}

async function detonateText(text, opts = {}) {
    assertEnabled();
    const mutedRules = opts.mutedRules || config.loadBrowserConfig().sentinel_muted_rules || [];
    return require('./detonation/index').detonatePayload(text, { ...opts, mutedRules });
}

function getFeedAudit() {
    assertEnabled();
    const cfg = config.loadBrowserConfig();
    return { signedFeeds: Boolean(cfg && cfg.sentinel_signed_feeds === true), ...require('./feeds').listInstalledFeedRules(path.join(config.CONFIG_DIR, 'sentinel')) };
}

function buildRuleCandidate(payload = {}) { assertEnabled(); return require('./feeds').buildRuleCandidateBundle(payload); }
function auditUserScript(code, opts = {}) { return require('./supplyChain/userscriptAudit').auditUserScript(code, opts); }
function auditUserStyle(css, opts = {}) { return require('./supplyChain/userstyleAudit').auditUserStyle(css, opts); }
async function quarantineFile(srcPath, opts = {}) { assertEnabled(); return getVault().quarantineFile(srcPath, opts); }
async function listQuarantined() { assertEnabled(); return getVault().listQuarantined(); }
async function restoreQuarantined(id, opts = {}) { assertEnabled(); return getVault().restoreQuarantined(id, opts); }
async function deleteQuarantined(id) { assertEnabled(); return getVault().deleteQuarantined(id); }

async function shutdown() {
    if (intel) intel.clearCache();
    if (previewService) previewService.clearCache();
    if (harness) {
        const h = harness;
        harness = null;
        await h.shutdown();
    }
}

module.exports = {
    ALLOWED_RAW_HOSTS, isPreviewableRemoteUrl, isEnabled, getStatus,
    setMainWindowGetter: postures.setMainWindowGetter,
    setActiveWorkspace: postures.setActiveWorkspace,
    getActiveWorkspace: postures.getActiveWorkspace,
    getSessionStats: postures.getSessionStats,
    resetSessionStatsForTesting: postures.resetSessionStatsForTesting,
    recordScanOutcome, emitStatusUpdate, getIntel,
    scanText, scanFile, scanRemoteUrl, previewRemoteUrl, detonateText,
    auditUserScript, auditUserStyle, getFeedAudit, buildRuleCandidate,
    getVault, quarantineFile, listQuarantined, restoreQuarantined, deleteQuarantined, shutdown
};
