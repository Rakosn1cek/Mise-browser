// main/sentinel/preview.js
// Pre-click risk preview service with per-host token bucket, single in-flight cap, and 10-minute LRU cache

'use strict';

const {
    isPreviewableRemoteUrl,
    normalisePreviewUrl
} = require('./remote');

const PREVIEW_MAX_BYTES = 256 * 1024;
const PREVIEW_TIMEOUT_MS = 4000;
const PREVIEW_CACHE_TTL_MS = 10 * 60 * 1000;
const PREVIEW_CACHE_MAX_ENTRIES = 100;
const HOST_BUCKET_CAPACITY = 6;
const HOST_BUCKET_WINDOW_MS = 60 * 1000;

const SEVERITY_RANK = {
    Critical: 4,
    High: 3,
    Medium: 2,
    Low: 1
};

const SKIPPED_ERROR_CODES = new Set([
    'SSRF_BLOCKED',
    'HOST_NOT_ALLOWED',
    'HTTPS_REQUIRED',
    'INVALID_URL'
]);

function getActiveFindings(report) {
    if (!report || !Array.isArray(report.findings)) return [];
    return report.findings.filter((f) => f && !f.suppressed);
}

function classifyPreviewSeverity(report) {
    const active = getActiveFindings(report);
    const verdict = report && report.verdict ? String(report.verdict).toLowerCase() : 'clean';
    const score = report && typeof report.score === 'number' ? report.score : 0;

    if (verdict === 'danger') {
        return { level: 'danger', label: 'Danger' };
    }
    const hasHighOrCritical = active.some((f) => f.severity === 'High' || f.severity === 'Critical');
    if (verdict === 'caution' && (score >= 35 || hasHighOrCritical)) {
        return { level: 'suspicious', label: 'Suspicious' };
    }
    if (verdict === 'caution' || active.length > 0) {
        return { level: 'notice', label: 'Notice' };
    }
    return { level: 'clean', label: 'Clean' };
}

function buildCompactSummary(report, severity) {
    const sev = severity || classifyPreviewSeverity(report);
    if (sev.level === 'clean') {
        return 'No known threats or suspicious patterns detected.';
    }

    if (report && report.narrative && typeof report.narrative.oneLineSummary === 'string' && report.narrative.oneLineSummary.trim()) {
        const line = report.narrative.oneLineSummary.trim();
        return line.length > 120 ? `${line.slice(0, 117)}...` : line;
    }

    const active = getActiveFindings(report);
    if (active.length === 0) {
        return 'Potential risk indicators detected.';
    }

    let top = active[0];
    let topRank = SEVERITY_RANK[top.severity] || 0;
    for (let i = 1; i < active.length; i += 1) {
        const rank = SEVERITY_RANK[active[i].severity] || 0;
        if (rank > topRank) {
            top = active[i];
            topRank = rank;
        }
    }

    const label = top.name || top.ruleId || 'Suspicious pattern';
    const summary = `${active.length} finding(s): ${label}`;
    return summary.length > 120 ? `${summary.slice(0, 117)}...` : summary;
}

function extractRuleIds(report) {
    const active = getActiveFindings(report);
    const seen = new Set();
    const out = [];
    for (let i = 0; i < active.length; i += 1) {
        const id = active[i].ruleId;
        if (typeof id !== 'string' || !id || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
        if (out.length >= 6) break;
    }
    return out;
}

function createPreclickPreviewService({
    fetchRemoteScript,
    scanText,
    now = () => Date.now()
} = {}) {
    if (typeof fetchRemoteScript !== 'function' || typeof scanText !== 'function') {
        throw new Error('Pre-click preview service requires fetchRemoteScript and scanText.');
    }

    const cache = new Map();
    const buckets = new Map();
    let inFlight = false;

    function pruneExpiredCache(ts) {
        for (const [key, entry] of cache.entries()) {
            if (!entry || entry.expiresAt <= ts) {
                cache.delete(key);
            }
        }
    }

    function getCached(key, ts) {
        const entry = cache.get(key);
        if (!entry) return null;
        if (entry.expiresAt <= ts) {
            cache.delete(key);
            return null;
        }
        cache.delete(key);
        cache.set(key, entry);
        return entry.result;
    }

    function setCached(key, result, ts) {
        pruneExpiredCache(ts);
        if (cache.has(key)) {
            cache.delete(key);
        }
        cache.set(key, {
            result,
            expiresAt: ts + PREVIEW_CACHE_TTL_MS
        });
        while (cache.size > PREVIEW_CACHE_MAX_ENTRIES) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey === undefined) break;
            cache.delete(oldestKey);
        }
    }

    function getRefilledBucket(host, ts) {
        let bucket = buckets.get(host);
        if (!bucket) {
            bucket = { tokens: HOST_BUCKET_CAPACITY, lastRefillMs: ts };
            buckets.set(host, bucket);
            return bucket;
        }
        const elapsed = Math.max(0, ts - bucket.lastRefillMs);
        if (elapsed > 0) {
            const refill = (elapsed * HOST_BUCKET_CAPACITY) / HOST_BUCKET_WINDOW_MS;
            bucket.tokens = Math.min(HOST_BUCKET_CAPACITY, bucket.tokens + refill);
            bucket.lastRefillMs = ts;
        }
        return bucket;
    }

    async function previewUrl(rawUrl, opts = {}) {
        if (opts && (opts.isPrivate === true || opts.partition === 'MisePrivateProfile')) {
            return { status: 'disabled', reason: 'PRIVATE_MODE' };
        }

        if (!isPreviewableRemoteUrl(rawUrl)) {
            return { status: 'skipped', reason: 'NOT_PREVIEWABLE' };
        }

        let normalisedUrl;
        let host;
        try {
            normalisedUrl = normalisePreviewUrl(rawUrl);
            host = new URL(normalisedUrl).hostname.toLowerCase();
        } catch (err) {
            return { status: 'skipped', reason: err && err.code ? err.code : 'INVALID_URL' };
        }

        const ts = now();
        const cachedResult = getCached(normalisedUrl, ts);
        if (cachedResult) {
            return { ...cachedResult, cached: true };
        }

        if (inFlight) {
            return { status: 'busy' };
        }

        const bucket = getRefilledBucket(host, ts);
        if (bucket.tokens < 1) {
            const missing = 1 - bucket.tokens;
            const retryAfterMs = Math.ceil((missing * HOST_BUCKET_WINDOW_MS) / HOST_BUCKET_CAPACITY);
            return { status: 'rate-limited', host, retryAfterMs };
        }

        bucket.tokens -= 1;
        inFlight = true;

        try {
            const fetched = await fetchRemoteScript(normalisedUrl, {
                maxBytes: PREVIEW_MAX_BYTES,
                timeoutMs: PREVIEW_TIMEOUT_MS
            });
            const report = await scanText(fetched.text, { fileName: fetched.url });
            const severity = classifyPreviewSeverity(report);
            const ruleIds = extractRuleIds(report);
            const summary = buildCompactSummary(report, severity);
            const result = {
                status: 'ok',
                url: fetched.url,
                sizeBytes: fetched.sizeBytes,
                severity,
                ruleIds,
                summary,
                report: {
                    ...report,
                    remoteUrl: fetched.url,
                    sizeBytes: fetched.sizeBytes
                },
                cached: false
            };
            setCached(normalisedUrl, result, now());
            return result;
        } catch (err) {
            const code = err && err.code ? err.code : 'FETCH_ERROR';
            if (code === 'PAYLOAD_TOO_LARGE') {
                return { status: 'too-large', url: normalisedUrl, maxBytes: PREVIEW_MAX_BYTES };
            }
            if (SKIPPED_ERROR_CODES.has(code)) {
                return { status: 'skipped', reason: code };
            }
            return {
                status: 'error',
                code,
                message: err && err.message ? err.message : 'Preview failed.'
            };
        } finally {
            inFlight = false;
        }
    }

    function clearCache() {
        cache.clear();
    }

    function resetRateLimits() {
        buckets.clear();
    }

    function getStats() {
        return {
            cacheSize: cache.size,
            bucketCount: buckets.size,
            inFlight
        };
    }

    return {
        previewUrl,
        clearCache,
        resetRateLimits,
        getStats
    };
}

module.exports = {
    PREVIEW_MAX_BYTES,
    PREVIEW_TIMEOUT_MS,
    PREVIEW_CACHE_TTL_MS,
    PREVIEW_CACHE_MAX_ENTRIES,
    HOST_BUCKET_CAPACITY,
    HOST_BUCKET_WINDOW_MS,
    classifyPreviewSeverity,
    buildCompactSummary,
    extractRuleIds,
    createPreclickPreviewService
};
