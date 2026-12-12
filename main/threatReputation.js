const crypto = require('node:crypto');
const { isLocalOrPrivateHost } = require('./urlUtils');

const LOOKUP_TIMEOUT_MS = 1500;
const DEFAULT_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const FULL_HEX_RE = /^[0-9a-f]{64}$/;

function canonicaliseTarget(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return null;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return null;
        }
        const host = parsed.hostname.toLowerCase();
        if (!host || isLocalOrPrivateHost(host)) {
            return null;
        }
        return `${host}${parsed.pathname || '/'}`;
    } catch (_) {
        return null;
    }
}

function computeUrlHash(canonical) {
    const fullHashHex = crypto.createHash('sha256').update(String(canonical)).digest('hex');
    return {
        fullHashHex,
        prefixHex: fullHashHex.slice(0, 8)
    };
}

function isValidEndpointUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    try {
        const parsed = new URL(rawUrl.trim());
        return parsed.protocol === 'https:' && !parsed.username && !parsed.password && Boolean(parsed.hostname);
    } catch (_) {
        return false;
    }
}

function createThreatReputation({
    fetchImpl = globalThis.fetch,
    now = Date.now,
    endpoint = '',
    timeoutMs = LOOKUP_TIMEOUT_MS,
    ttlMs = DEFAULT_TTL_MS
} = {}) {
    let enabled = false;
    let lookupEndpoint = isValidEndpointUrl(endpoint) ? endpoint.trim() : '';
    const prefixCache = new Map();

    function clearCache() {
        prefixCache.clear();
    }

    function setEnabled(on) {
        enabled = Boolean(on);
        if (!enabled) {
            clearCache();
        }
    }

    function setEndpoint(url) {
        if (isValidEndpointUrl(url)) {
            lookupEndpoint = url.trim();
        } else {
            lookupEndpoint = '';
        }
        clearCache();
    }

    function storePrefixCache(prefixHex, hashes) {
        if (prefixCache.size >= MAX_CACHE_ENTRIES && !prefixCache.has(prefixHex)) {
            const oldestKey = prefixCache.keys().next().value;
            if (oldestKey !== undefined) prefixCache.delete(oldestKey);
        }
        prefixCache.set(prefixHex, {
            hashes,
            expiresAt: now() + ttlMs
        });
    }

    async function checkUrl(rawUrl, { isPrivate = false, allowPrivate = false } = {}) {
        if (!enabled) {
            return { blocked: false, reason: 'disabled' };
        }
        if (isPrivate && !allowPrivate) {
            return { blocked: false, reason: 'private-mode' };
        }
        if (!lookupEndpoint) {
            return { blocked: false, reason: 'no-endpoint' };
        }

        const canonical = canonicaliseTarget(rawUrl);
        if (!canonical) {
            return { blocked: false, reason: 'skipped' };
        }

        const { fullHashHex, prefixHex } = computeUrlHash(canonical);
        const cachedEntry = prefixCache.get(prefixHex);
        if (cachedEntry && cachedEntry.expiresAt > now()) {
            return {
                blocked: cachedEntry.hashes.has(fullHashHex),
                prefix: prefixHex,
                cached: true
            };
        }
        if (cachedEntry) {
            prefixCache.delete(prefixHex);
        }

        try {
            const querySep = lookupEndpoint.includes('?') ? '&' : '?';
            const res = await fetchImpl(`${lookupEndpoint}${querySep}prefix=${prefixHex}`, {
                signal: AbortSignal.timeout(timeoutMs)
            });
            if (!res || !res.ok) {
                return { blocked: false, reason: 'fail-open' };
            }
            const text = await res.text();
            if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
                return { blocked: false, reason: 'fail-open' };
            }
            const parsed = JSON.parse(text);
            const rawList = Array.isArray(parsed?.hashes)
                ? parsed.hashes
                : (Array.isArray(parsed?.matches) ? parsed.matches : []);
            const hashSet = new Set();
            for (const item of rawList) {
                const hex = String(item || '').trim().toLowerCase();
                if (FULL_HEX_RE.test(hex)) {
                    hashSet.add(hex);
                }
            }
            storePrefixCache(prefixHex, hashSet);
            return {
                blocked: hashSet.has(fullHashHex),
                prefix: prefixHex,
                cached: false
            };
        } catch (_) {
            return { blocked: false, reason: 'fail-open' };
        }
    }

    function getStatus() {
        return {
            enabled,
            configured: Boolean(lookupEndpoint),
            cacheSize: prefixCache.size
        };
    }

    return {
        setEnabled,
        setEndpoint,
        checkUrl,
        getStatus,
        clearCache
    };
}

const threatReputation = createThreatReputation();

module.exports = {
    LOOKUP_TIMEOUT_MS,
    DEFAULT_TTL_MS,
    MAX_CACHE_ENTRIES,
    canonicaliseTarget,
    computeUrlHash,
    createThreatReputation,
    threatReputation
};
