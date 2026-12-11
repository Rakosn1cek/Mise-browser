const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicWriteFile } = require('./atomicFile');

let cachedFiltersEngine = null;
let cachedFromElectronDetails = null;

function ensureAdblockerLoaded() {
    if (!cachedFiltersEngine || !cachedFromElectronDetails) {
        const mod = require('@ghostery/adblocker-electron');
        cachedFiltersEngine = mod.FiltersEngine;
        cachedFromElectronDetails = mod.fromElectronDetails;
    }
    return {
        FiltersEngine: cachedFiltersEngine,
        fromElectronDetails: cachedFromElectronDetails
    };
}

function countBlockingRules(text) {
    let ruleCount = 0;
    let start = 0;
    const len = text.length;
    while (start < len) {
        if (text.charCodeAt(start) === 124 && text.charCodeAt(start + 1) === 124) {
            ruleCount += 1;
        }
        const nl = text.indexOf('\n', start);
        if (nl === -1) break;
        start = nl + 1;
    }
    return ruleCount;
}

const THREAT_FEED_URL = 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/tif.medium.txt';
const MAX_AGE_MS = 4 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 60_000;
const MAX_FEED_BYTES = 32 * 1024 * 1024;
const MIN_RULES = 1000;

const CACHE_FILENAME = 'threat_shield_cache.bin';
const META_FILENAME = 'threat_shield_meta.json';

function defaultLog(msg, data) {
    try {
        require('../diagnostics').logEvent('warn', 'security', msg, data);
    } catch (_) {}
}

async function unlinkIfExists(targetPath) {
    try {
        await fs.unlink(targetPath);
    } catch (_) {}
}

function createThreatShield({
    fetchImpl = globalThis.fetch,
    compile = (lists) => require('../adblocker-build').compileEngine(lists, undefined, { loadCosmeticFilters: false }),
    now = Date.now,
    log = defaultLog
} = {}) {
    let enabled = false;
    let engine = null;
    let meta = { updatedAt: null, ruleCount: 0 };
    let refreshing = null;
    let timer = null;
    let cacheDir = null;
    let lastError = null;
    const bypassHosts = new Set();

    function getCachePaths() {
        if (!cacheDir) return null;
        return {
            binPath: path.join(cacheDir, CACHE_FILENAME),
            metaPath: path.join(cacheDir, META_FILENAME)
        };
    }

    async function loadFromCache() {
        const paths = getCachePaths();
        if (!paths) return;
        try {
            const [binBuf, metaRaw] = await Promise.all([
                fs.readFile(paths.binPath),
                fs.readFile(paths.metaPath, 'utf8')
            ]);
            const parsedMeta = JSON.parse(metaRaw);
            const { FiltersEngine } = ensureAdblockerLoaded();
            const loadedEngine = FiltersEngine.deserialize(binBuf);
            if (!enabled) return;
            engine = loadedEngine;
            meta = {
                updatedAt: typeof parsedMeta?.updatedAt === 'number' ? parsedMeta.updatedAt : null,
                ruleCount: typeof parsedMeta?.ruleCount === 'number' ? parsedMeta.ruleCount : 0
            };
        } catch (err) {
            if (err && err.code !== 'ENOENT') {
                await Promise.all([unlinkIfExists(paths.binPath), unlinkIfExists(paths.metaPath)]);
            }
            engine = null;
            meta = { updatedAt: null, ruleCount: 0 };
        }
    }

    async function doRefresh() {
        try {
            const res = await fetchImpl(THREAT_FEED_URL, {
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
            });
            if (!res || !res.ok) {
                throw new Error(`Threat feed HTTP error: ${res?.status ?? 'unknown'}`);
            }
            const contentLength = Number(res.headers?.get?.('content-length'));
            if (Number.isFinite(contentLength) && contentLength > MAX_FEED_BYTES) {
                throw new Error(`Threat feed content-length exceeds limit (${contentLength} bytes)`);
            }
            let text = '';
            if (res.body && typeof res.body.getReader === 'function') {
                const reader = res.body.getReader();
                const chunks = [];
                let total = 0;
                try {
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
                        total += chunk.byteLength;
                        if (total > MAX_FEED_BYTES) {
                            await reader.cancel().catch(() => {});
                            throw new Error('Threat feed payload exceeds maximum allowed size');
                        }
                        chunks.push(chunk);
                    }
                } finally {
                    if (typeof reader.releaseLock === 'function') {
                        try { reader.releaseLock(); } catch (_) {}
                    }
                }
                text = Buffer.concat(chunks, total).toString('utf8');
            } else {
                text = await res.text();
                if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_FEED_BYTES) {
                    throw new Error('Threat feed payload exceeds maximum allowed size');
                }
            }

            const ruleCount = countBlockingRules(text);
            if (ruleCount < MIN_RULES) {
                throw new Error(`Threat feed rejected due to insufficient rules (${ruleCount})`);
            }

            const bytes = await compile([text]);
            const updatedAt = now();
            const nextMeta = { updatedAt, ruleCount };
            const paths = getCachePaths();
            if (paths) {
                await Promise.all([
                    atomicWriteFile(paths.binPath, bytes, { dirMode: 0o700 }),
                    atomicWriteFile(paths.metaPath, JSON.stringify(nextMeta), { dirMode: 0o700 })
                ]);
            }

            if (enabled) {
                const { FiltersEngine } = ensureAdblockerLoaded();
                engine = FiltersEngine.deserialize(bytes);
            }
            meta = nextMeta;
            lastError = null;
        } catch (err) {
            lastError = err?.message || String(err);
            log('Threat shield refresh failed', { error: lastError });
            throw err;
        }
    }

    function refresh() {
        refreshing ??= doRefresh().finally(() => {
            refreshing = null;
        });
        return refreshing;
    }

    function checkFreshness() {
        if (!enabled) return;
        const stale = !meta.updatedAt || (now() - meta.updatedAt > MAX_AGE_MS);
        if (stale) {
            refresh().catch(() => {});
        }
    }

    function stopTimer() {
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
    }

    async function setEnabled(on) {
        if (on) {
            enabled = true;
            if (!engine) {
                await loadFromCache();
            }
            if (!enabled) return;
            stopTimer();
            timer = setInterval(checkFreshness, CHECK_INTERVAL_MS);
            if (typeof timer.unref === 'function') {
                timer.unref();
            }
            checkFreshness();
            return;
        }
        enabled = false;
        engine = null;
        lastError = null;
        stopTimer();
    }

    async function init({ userDataDir, enabled: initialEnabled = false } = {}) {
        cacheDir = userDataDir || null;
        await setEnabled(initialEnabled);
    }

    function shouldBlock(details, { isTrustedHost, request, getRequest } = {}) {
        if (!enabled || !engine || !details || typeof details.url !== 'string') {
            return false;
        }
        if (!/^https?:\/\//i.test(details.url)) {
            return false;
        }
        try {
            let req = request || (typeof getRequest === 'function' ? getRequest() : null);
            if (!req) {
                const toRequest = cachedFromElectronDetails || ensureAdblockerLoaded().fromElectronDetails;
                req = toRequest(details);
            }
            const hostname = (req && typeof req.hostname === 'string' && req.hostname)
                ? req.hostname.toLowerCase()
                : new URL(details.url).hostname.toLowerCase();
            if (!hostname || bypassHosts.has(hostname) || isTrustedHost?.(hostname)) {
                return false;
            }
            return engine.match(req).match === true;
        } catch (_) {
            return false;
        }
    }

    const MAX_BYPASS_HOSTS = 500;
    function allowHostForSession(host) {
        if (typeof host !== 'string') return false;
        const clean = host.trim().toLowerCase();
        if (!clean || clean.length > 253 || /[\s/\\]/.test(clean)) {
            return false;
        }
        if (!bypassHosts.has(clean) && bypassHosts.size >= MAX_BYPASS_HOSTS) {
            const oldest = bypassHosts.values().next().value;
            if (oldest !== undefined) bypassHosts.delete(oldest);
        }
        bypassHosts.add(clean);
        return true;
    }

    function getStatus() {
        const stale = enabled && (!meta.updatedAt || (now() - meta.updatedAt > MAX_AGE_MS));
        return {
            enabled,
            ready: Boolean(engine),
            refreshing: Boolean(refreshing),
            stale,
            ruleCount: meta.ruleCount,
            updatedAt: meta.updatedAt,
            lastError
        };
    }

    function shutdown() {
        stopTimer();
    }

    return {
        init,
        setEnabled,
        checkFreshness,
        refresh,
        shouldBlock,
        allowHostForSession,
        getStatus,
        shutdown
    };
}

const threatShield = createThreatShield();

module.exports = {
    THREAT_FEED_URL,
    MAX_AGE_MS,
    CHECK_INTERVAL_MS,
    FETCH_TIMEOUT_MS,
    MAX_FEED_BYTES,
    MIN_RULES,
    createThreatShield,
    threatShield
};
