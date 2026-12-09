// main/sentinel/index.js
// Lean lazy facade for the Mise Sentinel Security Suite

'use strict';

const path = require('node:path');
const config = require('../config');
const { createWorkerHarness } = require('./workerPool');
const { createQuarantineVault } = require('./quarantine');
const { fetchRemoteScript } = require('./remote');
const { createPreclickPreviewService } = require('./preview');
const { createIntelClient } = require('./intel');

let harness = null;
let vault = null;
let intel = null;
let previewService = null;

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
        harness = createWorkerHarness({ timeoutMs: 2000, idleTimeoutMs: 60000, maxCacheEntries: 50 });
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

function getStatus() {
    const cfg = config.loadBrowserConfig();
    const enabled = Boolean(cfg && cfg.sentinel_enabled === true);
    const workerStats = harness ? harness.getStats() : { running: false, workerGeneration: 0, pendingCount: 0, cacheSize: 0 };
    return {
        enabled,
        autoQuarantine: Boolean(cfg && cfg.sentinel_auto_quarantine === true),
        osAvEnabled: Boolean(cfg && cfg.sentinel_os_av_enabled === true),
        hashReputation: Boolean(cfg && cfg.sentinel_hash_reputation === true),
        pkgIntel: Boolean(cfg && cfg.sentinel_pkg_intel === true),
        signedFeeds: Boolean(cfg && cfg.sentinel_signed_feeds === true),
        preclickPreview: Boolean(cfg && cfg.sentinel_preclick_preview === true),
        socialGuard: Boolean(cfg && cfg.sentinel_social_guard === true),
        mutedRules: Array.isArray(cfg && cfg.sentinel_muted_rules) ? cfg.sentinel_muted_rules.slice() : [],
        worker: workerStats
    };
}

async function scanText(text, opts = {}) {
    assertEnabled();
    const cfg = config.loadBrowserConfig();
    const mutedRules = opts.mutedRules || cfg.sentinel_muted_rules || [];
    return getHarness().scanText(text, { ...opts, mutedRules });
}

async function scanFile(filePath, opts = {}) {
    assertEnabled();
    const cfg = config.loadBrowserConfig();
    const mutedRules = opts.mutedRules || cfg.sentinel_muted_rules || [];
    return getHarness().scanFile(filePath, { ...opts, mutedRules });
}

async function scanRemoteUrl(rawUrl, opts = {}) {
    assertEnabled();
    const fetched = await fetchRemoteScript(rawUrl);
    const report = await scanText(fetched.text, { ...opts, fileName: fetched.url });
    return { ...report, remoteUrl: fetched.url, sizeBytes: fetched.sizeBytes };
}

async function previewRemoteUrl(rawUrl, opts = {}) {
    assertEnabled();
    const cfg = config.loadBrowserConfig();
    if (!cfg || cfg.sentinel_preclick_preview !== true) return { status: 'disabled', reason: 'PRECLICK_DISABLED' };
    if (opts && (opts.isPrivate === true || opts.partition === 'MisePrivateProfile')) return { status: 'disabled', reason: 'PRIVATE_MODE' };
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
    isEnabled,
    getStatus,
    getIntel,
    scanText,
    scanFile,
    scanRemoteUrl,
    previewRemoteUrl,
    detonateText,
    getFeedAudit,
    buildRuleCandidate,
    quarantineFile,
    listQuarantined,
    restoreQuarantined,
    deleteQuarantined,
    shutdown
};
