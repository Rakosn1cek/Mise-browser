// main/sentinel/postures.js
// Workspace-bound Sentinel security posture definitions and policy resolution

'use strict';

const POSTURE_ORDER = Object.freeze([
    'standard',
    'hardened',
    'research',
    'engineering'
]);

const VALID_POSTURES = new Set(POSTURE_ORDER);
const MAX_WORKSPACE_POSTURES = 64;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

const POSTURE_DEFINITIONS = Object.freeze({
    standard: Object.freeze({
        id: 'standard',
        label: 'Standard',
        shortLabel: 'STD',
        description: 'Balanced local Sentinel protection inheriting global preferences.'
    }),
    hardened: Object.freeze({
        id: 'hardened',
        label: 'Hardened / Banking',
        shortLabel: 'HARD',
        description: 'Forces Social Guard and Auto-Quarantine with zero outbound Sentinel lookups.'
    }),
    research: Object.freeze({
        id: 'research',
        label: 'Research / Triage',
        shortLabel: 'TRIAGE',
        description: 'Forces Social Guard and Pre-Click Risk Preview for untrusted links.'
    }),
    engineering: Object.freeze({
        id: 'engineering',
        label: 'Engineering / Supply-Chain',
        shortLabel: 'ENG',
        description: 'Prioritises package manifest auditing and code-host Pre-Click Risk Previews.'
    })
});

function isValidWorkspaceKey(key) {
    if (typeof key !== 'string') return false;
    const trimmed = key.trim();
    if (trimmed.length < 1 || trimmed.length > 64) return false;
    if (key !== trimmed) return false;
    if (CONTROL_CHAR_RE.test(key)) return false;
    if (FORBIDDEN_KEYS.has(key)) return false;
    return true;
}

function isValidPostureId(id) {
    return typeof id === 'string' && VALID_POSTURES.has(id);
}

function validateWorkspacePosturesMap(val) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
        return { valid: false, value: null };
    }
    const proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) {
        return { valid: false, value: null };
    }

    const ownNames = Object.getOwnPropertyNames(val);
    for (let i = 0; i < ownNames.length; i += 1) {
        if (FORBIDDEN_KEYS.has(ownNames[i])) {
            return { valid: false, value: null };
        }
    }

    const keys = Object.keys(val);
    if (keys.length > MAX_WORKSPACE_POSTURES) {
        return { valid: false, value: null };
    }

    const clean = {};
    for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        const posture = val[key];
        if (!isValidWorkspaceKey(key) || !isValidPostureId(posture)) {
            return { valid: false, value: null };
        }
        clean[key] = posture;
    }

    return { valid: true, value: clean };
}

function getWorkspacePostureId(cfg, workspaceName) {
    if (!cfg || typeof cfg !== 'object') return 'standard';
    const map = cfg.sentinel_workspace_postures;
    if (!map || typeof map !== 'object' || Array.isArray(map)) return 'standard';
    if (!isValidWorkspaceKey(workspaceName)) return 'standard';
    if (!Object.prototype.hasOwnProperty.call(map, workspaceName)) return 'standard';
    const posture = map[workspaceName];
    return isValidPostureId(posture) ? posture : 'standard';
}

function resolveEffectiveSentinelPolicy(cfg, workspaceName = '', opts = {}) {
    const privateMode = Boolean(opts && opts.isPrivate)
        || workspaceName === 'Private'
        || Boolean(opts && opts.partition === 'MisePrivateProfile');
    const enabled = Boolean(cfg && cfg.sentinel_enabled === true);
    const posture = getWorkspacePostureId(cfg, workspaceName);
    const postureMeta = POSTURE_DEFINITIONS[posture];

    if (!enabled) {
        return {
            enabled: false,
            posture,
            postureMeta,
            isPrivate: privateMode,
            autoQuarantine: false,
            inMemoryQuarantineOnly: privateMode,
            osAvEnabled: false,
            hashReputation: false,
            pkgIntel: false,
            signedFeeds: false,
            preclickPreview: false,
            socialGuard: false,
            supplyChainPriority: false
        };
    }

    let autoQuarantine = Boolean(cfg.sentinel_auto_quarantine === true);
    const osAvEnabled = Boolean(cfg.sentinel_os_av_enabled === true);
    let hashReputation = Boolean(cfg.sentinel_hash_reputation === true);
    let pkgIntel = Boolean(cfg.sentinel_pkg_intel === true);
    let signedFeeds = Boolean(cfg.sentinel_signed_feeds === true);
    let preclickPreview = Boolean(cfg.sentinel_preclick_preview === true);
    let socialGuard = Boolean(cfg.sentinel_social_guard === true);
    let supplyChainPriority = false;

    if (posture === 'hardened') {
        socialGuard = true;
        autoQuarantine = true;
        // Hardened posture keeps all checks local with zero outbound Sentinel lookups
        preclickPreview = false;
        hashReputation = false;
        pkgIntel = false;
    } else if (posture === 'research') {
        socialGuard = true;
        autoQuarantine = false;
        preclickPreview = true;
    } else if (posture === 'engineering') {
        preclickPreview = true;
        supplyChainPriority = true;
    }

    // Private Mode invariants cannot be overridden by any workspace posture
    if (privateMode) {
        preclickPreview = false;
        hashReputation = false;
        pkgIntel = false;
        signedFeeds = false;
    }

    return {
        enabled: true,
        posture,
        postureMeta,
        isPrivate: privateMode,
        autoQuarantine,
        inMemoryQuarantineOnly: privateMode,
        osAvEnabled,
        hashReputation,
        pkgIntel,
        signedFeeds,
        preclickPreview,
        socialGuard,
        supplyChainPriority
    };
}

let activeWorkspace = 'Workspace 1';
let mainWindowGetter = null;
const sessionStats = { scanned: 0, cautioned: 0, blocked: 0, quarantined: 0 };

function setMainWindowGetter(fn) {
    if (typeof fn === 'function') mainWindowGetter = fn;
}

function setActiveWorkspace(workspaceName) {
    if (isValidWorkspaceKey(workspaceName) && workspaceName !== 'Private') {
        activeWorkspace = workspaceName;
    }
}

function getActiveWorkspace() {
    return activeWorkspace;
}

function getSessionStats() {
    return { ...sessionStats };
}

function resetSessionStatsForTesting() {
    sessionStats.scanned = 0;
    sessionStats.cautioned = 0;
    sessionStats.blocked = 0;
    sessionStats.quarantined = 0;
}

function buildSentinelStatusPayload(cfg, opts = {}, workerStats = { running: false, workerGeneration: 0, pendingCount: 0, cacheSize: 0 }) {
    const workspace = (opts && typeof opts.workspace === 'string' && opts.workspace)
        ? opts.workspace
        : activeWorkspace;
    const effective = resolveEffectiveSentinelPolicy(cfg, workspace, {
        isPrivate: Boolean(opts && opts.isPrivate),
        partition: opts && typeof opts.partition === 'string' ? opts.partition : ''
    });
    return {
        enabled: effective.enabled,
        workspace,
        posture: effective.posture,
        postureMeta: effective.postureMeta,
        postureOrder: POSTURE_ORDER,
        postureDefinitions: POSTURE_DEFINITIONS,
        effectivePolicy: effective,
        statusBadgeEnabled: cfg ? cfg.sentinel_status_badge !== false : true,
        sessionStats: getSessionStats(),
        autoQuarantine: effective.autoQuarantine,
        osAvEnabled: effective.osAvEnabled,
        hashReputation: effective.hashReputation,
        pkgIntel: effective.pkgIntel,
        signedFeeds: effective.signedFeeds,
        preclickPreview: effective.preclickPreview,
        socialGuard: effective.socialGuard,
        mutedRules: Array.isArray(cfg && cfg.sentinel_muted_rules) ? cfg.sentinel_muted_rules.slice() : [],
        worker: workerStats
    };
}

function emitStatusUpdate(statusPayload) {
    if (typeof mainWindowGetter !== 'function') return;
    try {
        const win = mainWindowGetter();
        if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send('sentinel-status-updated', statusPayload);
        }
    } catch {
        // Ignore window teardown races
    }
}

function recordScanOutcome(report, { quarantined = false, blocked = false } = {}) {
    sessionStats.scanned += 1;
    if (report && report.verdict === 'caution') {
        sessionStats.cautioned += 1;
    }
    if (blocked || (report && report.verdict === 'danger')) {
        sessionStats.blocked += 1;
    }
    if (quarantined) {
        sessionStats.quarantined += 1;
    }
}

module.exports = {
    POSTURE_ORDER,
    VALID_POSTURES,
    MAX_WORKSPACE_POSTURES,
    POSTURE_DEFINITIONS,
    isValidWorkspaceKey,
    isValidPostureId,
    validateWorkspacePosturesMap,
    getWorkspacePostureId,
    resolveEffectiveSentinelPolicy,
    setMainWindowGetter,
    setActiveWorkspace,
    getActiveWorkspace,
    getSessionStats,
    resetSessionStatsForTesting,
    buildSentinelStatusPayload,
    emitStatusUpdate,
    recordScanOutcome
};
