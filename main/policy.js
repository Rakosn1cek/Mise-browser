// main/policy.js
// Root-owned system policy loader (/etc/mise-browser/policies.json)

const fs = require('node:fs');

const DEFAULT_POLICY_PATH = '/etc/mise-browser/policies.json';
const MAX_POLICY_BYTES = 1024 * 1024;

const POLICY_ALLOWLIST = new Set([
    'allow_local_certificates',
    'allow_local_documents',
    'doh_provider',
    'doh_custom_url',
    'webrtc_policy',
    'threat_protection',
    'threat_shield_tier',
    'threat_shield_realtime_lookup',
    'translation_enabled',
    'blocked_domains',
    'trusted_domains',
    'sentinel_enabled',
    'sentinel_social_guard',
    'sentinel_workspace_postures',
    'keep_history',
    'mobile_sync_enabled'
]);

let policyPathOverride = null;
let cachedPolicyResult = null;
let cachedPolicyPath = null;

function resolveActivePolicyPath(explicitPath) {
    if (typeof explicitPath === 'string' && explicitPath.trim()) {
        return explicitPath.trim();
    }
    if (typeof policyPathOverride === 'string' && policyPathOverride.trim()) {
        return policyPathOverride.trim();
    }
    return DEFAULT_POLICY_PATH;
}

function emptyPolicyResult(resolvedPath, error = null) {
    const res = {
        policies: {},
        managedKeys: [],
        loaded: false,
        path: resolvedPath
    };
    if (error) {
        res.error = error;
    }
    return res;
}

function clonePolicyResult(res) {
    return {
        policies: { ...res.policies },
        managedKeys: [...res.managedKeys],
        loaded: Boolean(res.loaded),
        path: res.path,
        ...(res.error ? { error: res.error } : {})
    };
}

function loadSystemPolicy(policyPath, options = {}) {
    const hasExplicitOrOverride = Boolean(
        (typeof policyPath === 'string' && policyPath.trim()) ||
        (typeof policyPathOverride === 'string' && policyPathOverride.trim())
    );
    const resolvedPath = resolveActivePolicyPath(policyPath);

    if (!hasExplicitOrOverride && process.platform !== 'linux') {
        return emptyPolicyResult(resolvedPath);
    }

    let stat;
    try {
        stat = fs.lstatSync(resolvedPath);
    } catch (err) {
        if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
            return emptyPolicyResult(resolvedPath);
        }
        return emptyPolicyResult(resolvedPath);
    }

    if (!stat.isFile()) {
        console.warn(`[policy] Ignoring non-regular policy file: ${resolvedPath}`);
        return emptyPolicyResult(resolvedPath, 'not_regular_file');
    }

    if ((stat.mode & 0o002) !== 0) {
        console.warn(`[policy] Ignoring world-writable policy file: ${resolvedPath}`);
        return emptyPolicyResult(resolvedPath, 'world_writable');
    }

    if (stat.size > MAX_POLICY_BYTES) {
        console.warn(`[policy] Ignoring oversized policy file: ${resolvedPath}`);
        return emptyPolicyResult(resolvedPath, 'too_large');
    }

    let parsed;
    try {
        const raw = fs.readFileSync(resolvedPath, 'utf8');
        parsed = JSON.parse(raw);
    } catch (_) {
        console.warn(`[policy] Failed to parse policy JSON: ${resolvedPath}`);
        return emptyPolicyResult(resolvedPath, 'invalid_json');
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        console.warn(`[policy] Ignoring malformed policy root object: ${resolvedPath}`);
        return emptyPolicyResult(resolvedPath, 'invalid_root');
    }

    const filtered = {};
    for (const key of Object.keys(parsed)) {
        if (POLICY_ALLOWLIST.has(key)) {
            filtered[key] = parsed[key];
        }
    }

    let policies = filtered;
    if (options && typeof options.validatePatch === 'function') {
        const validated = options.validatePatch(filtered, {
            ignorePolicy: true,
            enforceLock: false
        });
        policies = validated && validated.clean ? validated.clean : {};
    }

    const managedKeys = Object.keys(policies).sort();
    return {
        policies,
        managedKeys,
        loaded: true,
        path: resolvedPath
    };
}

function getSystemPolicy(options = {}) {
    const resolvedPath = resolveActivePolicyPath();
    if (!cachedPolicyResult || cachedPolicyPath !== resolvedPath) {
        cachedPolicyResult = loadSystemPolicy(resolvedPath, options);
        cachedPolicyPath = resolvedPath;
    }
    return clonePolicyResult(cachedPolicyResult);
}

function getManagedKeys(options = {}) {
    return getSystemPolicy(options).managedKeys;
}

function isManagedKey(key, options = {}) {
    if (typeof key !== 'string' || !POLICY_ALLOWLIST.has(key)) return false;
    const { policies } = getSystemPolicy(options);
    return Object.hasOwn(policies, key);
}

function setPolicyPathForTesting(customPath) {
    policyPathOverride = (typeof customPath === 'string' && customPath.trim()) ? customPath.trim() : null;
    cachedPolicyResult = null;
    cachedPolicyPath = null;
}

function resetPolicyCacheForTesting() {
    cachedPolicyResult = null;
    cachedPolicyPath = null;
}

module.exports = {
    DEFAULT_POLICY_PATH,
    POLICY_ALLOWLIST,
    loadSystemPolicy,
    getSystemPolicy,
    getManagedKeys,
    isManagedKey,
    setPolicyPathForTesting,
    resetPolicyCacheForTesting
};
