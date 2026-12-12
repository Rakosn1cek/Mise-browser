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

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IGNORED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'local', 'broadcasthost', '0.0.0.0', '127.0.0.1', '::1']);

function extractHostsRules(text) {
    const hosts = new Set();
    let start = 0;
    const len = text.length;
    while (start < len) {
        const nl = text.indexOf('\n', start);
        const end = nl === -1 ? len : nl;
        let line = text.slice(start, end).trim();
        start = nl === -1 ? len : nl + 1;
        if (!line || line.charCodeAt(0) === 35) continue;
        const hashIdx = line.indexOf('#');
        if (hashIdx !== -1) line = line.slice(0, hashIdx).trim();
        if (!line) continue;

        let sp = 0;
        while (sp < line.length && line.charCodeAt(sp) > 32) sp += 1;
        while (sp < line.length && line.charCodeAt(sp) <= 32) sp += 1;
        if (sp >= line.length) continue;

        let endHost = sp;
        while (endHost < line.length && line.charCodeAt(endHost) > 32) endHost += 1;
        const host = line.slice(sp, endHost).toLowerCase();
        if (!host || IGNORED_HOSTS.has(host) || !HOSTNAME_RE.test(host)) continue;
        hosts.add(host);
    }
    if (hosts.size === 0) return { text: '', ruleCount: 0 };
    const rules = [];
    for (const host of hosts) {
        rules.push(`||${host}^`);
    }
    return { text: rules.join('\n'), ruleCount: hosts.size };
}

function extractUrlFeedRules(text) {
    const hosts = new Set();
    let start = 0;
    const len = text.length;
    while (start < len) {
        const nl = text.indexOf('\n', start);
        const end = nl === -1 ? len : nl;
        const line = text.slice(start, end).trim();
        start = nl === -1 ? len : nl + 1;
        if (!line || line.charCodeAt(0) === 35) continue;
        try {
            const parsed = new URL(line);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
            const host = parsed.hostname.toLowerCase();
            if (!host || IGNORED_HOSTS.has(host) || !HOSTNAME_RE.test(host)) continue;
            hosts.add(host);
        } catch (_) {}
    }
    if (hosts.size === 0) return { text: '', ruleCount: 0 };
    const rules = [];
    for (const host of hosts) {
        rules.push(`||${host}^`);
    }
    return { text: rules.join('\n'), ruleCount: hosts.size };
}

function normaliseFeedText(rawText, format = 'adblock') {
    if (format === 'hosts') return extractHostsRules(rawText);
    if (format === 'urls') return extractUrlFeedRules(rawText);
    return { text: rawText, ruleCount: countBlockingRules(rawText) };
}

const THREAT_FEED_URL = 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/tif.medium.txt';
const THREAT_TIERS = {
    standard: [
        {
            id: 'hagezi-tif-medium',
            name: 'HaGeZi TIF Medium',
            url: THREAT_FEED_URL,
            format: 'adblock',
            minRules: 1000
        }
    ],
    strict: [
        {
            id: 'hagezi-tif-full',
            name: 'HaGeZi TIF Full',
            url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/tif.txt',
            format: 'adblock',
            minRules: 1000
        },
        {
            id: 'urlhaus-hostfile',
            name: 'Abuse.ch URLhaus',
            url: 'https://urlhaus.abuse.ch/downloads/hostfile/',
            format: 'hosts',
            minRules: 100
        },
        {
            id: 'openphish',
            name: 'OpenPhish Community',
            url: 'https://openphish.com/feed.txt',
            format: 'urls',
            minRules: 50
        }
    ]
};
const VALID_THREAT_TIERS = new Set(Object.keys(THREAT_TIERS));

const MAX_AGE_MS = 4 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 60_000;
const MAX_FEED_BYTES = 32 * 1024 * 1024;
const MIN_RULES = 1000;

const CACHE_FILENAME = 'threat_shield_cache.bin';
const META_FILENAME = 'threat_shield_meta.json';
const STRICT_CACHE_FILENAME = 'threat_shield_cache_strict.bin';
const STRICT_META_FILENAME = 'threat_shield_meta_strict.json';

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

function normaliseTier(value) {
    return VALID_THREAT_TIERS.has(value) ? value : 'standard';
}

function createThreatShield({
    fetchImpl = globalThis.fetch,
    compile = (lists) => require('../adblocker-build').compileEngine(lists, undefined, { loadCosmeticFilters: false }),
    now = Date.now,
    log = defaultLog
} = {}) {
    let enabled = false;
    let tier = 'standard';
    let engine = null;
    let meta = { updatedAt: null, ruleCount: 0, tier: 'standard', feeds: [] };
    let refreshing = null;
    let timer = null;
    let cacheDir = null;
    let lastError = null;
    const bypassHosts = new Set();

    function getCachePaths(targetTier = tier) {
        if (!cacheDir) return null;
        if (targetTier === 'strict') {
            return {
                binPath: path.join(cacheDir, STRICT_CACHE_FILENAME),
                metaPath: path.join(cacheDir, STRICT_META_FILENAME)
            };
        }
        return {
            binPath: path.join(cacheDir, CACHE_FILENAME),
            metaPath: path.join(cacheDir, META_FILENAME)
        };
    }

    async function loadFromCache(targetTier = tier) {
        const paths = getCachePaths(targetTier);
        if (!paths) return;
        try {
            const [binBuf, metaRaw] = await Promise.all([
                fs.readFile(paths.binPath),
                fs.readFile(paths.metaPath, 'utf8')
            ]);
            const parsedMeta = JSON.parse(metaRaw);
            const { FiltersEngine } = ensureAdblockerLoaded();
            const loadedEngine = FiltersEngine.deserialize(binBuf);
            if (!enabled || targetTier !== tier) return;
            engine = loadedEngine;
            meta = {
                updatedAt: typeof parsedMeta?.updatedAt === 'number' ? parsedMeta.updatedAt : null,
                ruleCount: typeof parsedMeta?.ruleCount === 'number' ? parsedMeta.ruleCount : 0,
                tier: targetTier,
                feeds: Array.isArray(parsedMeta?.feeds) ? parsedMeta.feeds : []
            };
        } catch (err) {
            if (err && err.code !== 'ENOENT') {
                await Promise.all([unlinkIfExists(paths.binPath), unlinkIfExists(paths.metaPath)]);
            }
            if (targetTier === tier) {
                engine = null;
                meta = { updatedAt: null, ruleCount: 0, tier: targetTier, feeds: [] };
            }
        }
    }

    async function readResponseText(res) {
        const contentLength = Number(res.headers?.get?.('content-length'));
        if (Number.isFinite(contentLength) && contentLength > MAX_FEED_BYTES) {
            throw new Error(`Threat feed content-length exceeds limit (${contentLength} bytes)`);
        }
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
            return Buffer.concat(chunks, total).toString('utf8');
        }
        const text = await res.text();
        if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_FEED_BYTES) {
            throw new Error('Threat feed payload exceeds maximum allowed size');
        }
        return text;
    }

    async function fetchFeed(feedDef) {
        const res = await fetchImpl(feedDef.url, {
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
        });
        if (!res || !res.ok) {
            throw new Error(`HTTP ${res?.status ?? 'unknown'}`);
        }
        const rawText = await readResponseText(res);
        const normalised = normaliseFeedText(rawText, feedDef.format);
        const minRules = typeof feedDef.minRules === 'number' ? feedDef.minRules : MIN_RULES;
        if (normalised.ruleCount < minRules) {
            throw new Error(`Insufficient rules (${normalised.ruleCount})`);
        }
        return {
            id: feedDef.id,
            name: feedDef.name,
            text: normalised.text,
            ruleCount: normalised.ruleCount
        };
    }

    async function doRefresh(targetTier = tier) {
        try {
            const feedDefs = THREAT_TIERS[targetTier] || THREAT_TIERS.standard;
            const settled = await Promise.allSettled(feedDefs.map((f) => fetchFeed(f)));
            const updatedAt = now();
            const validTexts = [];
            const feedStatuses = [];
            const failedNames = [];
            let totalRules = 0;

            for (let i = 0; i < feedDefs.length; i += 1) {
                const def = feedDefs[i];
                const outcome = settled[i];
                if (outcome.status === 'fulfilled') {
                    validTexts.push(outcome.value.text);
                    totalRules += outcome.value.ruleCount;
                    feedStatuses.push({
                        id: def.id,
                        name: def.name,
                        ok: true,
                        ruleCount: outcome.value.ruleCount,
                        updatedAt,
                        error: null
                    });
                } else {
                    const errMsg = outcome.reason?.message || String(outcome.reason);
                    failedNames.push(def.name);
                    feedStatuses.push({
                        id: def.id,
                        name: def.name,
                        ok: false,
                        ruleCount: 0,
                        updatedAt: null,
                        error: errMsg
                    });
                }
            }

            if (validTexts.length === 0) {
                if (targetTier === tier) {
                    meta = { ...meta, feeds: feedStatuses };
                }
                const firstErr = feedStatuses[0]?.error || 'All threat feeds failed';
                throw new Error(feedDefs.length === 1 ? `Threat feed failed: ${firstErr}` : `All threat feeds failed (${firstErr})`);
            }

            const bytes = await compile(validTexts);
            const nextMeta = { updatedAt, ruleCount: totalRules, tier: targetTier, feeds: feedStatuses };
            const paths = getCachePaths(targetTier);
            if (paths) {
                await Promise.all([
                    atomicWriteFile(paths.binPath, bytes, { dirMode: 0o700 }),
                    atomicWriteFile(paths.metaPath, JSON.stringify(nextMeta), { dirMode: 0o700 })
                ]);
            }

            if (enabled && targetTier === tier) {
                const { FiltersEngine } = ensureAdblockerLoaded();
                engine = FiltersEngine.deserialize(bytes);
                meta = nextMeta;
                lastError = failedNames.length > 0
                    ? `Partial refresh: ${failedNames.join(', ')} failed`
                    : null;
            }
        } catch (err) {
            lastError = err?.message || String(err);
            log('Threat shield refresh failed', { error: lastError, tier: targetTier });
            throw err;
        }
    }

    function refresh() {
        const targetTier = tier;
        refreshing ??= doRefresh(targetTier).finally(() => {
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
                await loadFromCache(tier);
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

    async function setTier(nextTier) {
        const cleanTier = normaliseTier(nextTier);
        if (cleanTier === tier) return;
        tier = cleanTier;
        refreshing = null;
        engine = null;
        lastError = null;
        meta = { updatedAt: null, ruleCount: 0, tier: cleanTier, feeds: [] };
        if (enabled) {
            await loadFromCache(cleanTier);
            if (enabled && tier === cleanTier) {
                checkFreshness();
            }
        }
    }

    async function init({ userDataDir, enabled: initialEnabled = false, tier: initialTier = 'standard' } = {}) {
        cacheDir = userDataDir || null;
        tier = normaliseTier(initialTier);
        meta = { updatedAt: null, ruleCount: 0, tier, feeds: [] };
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
            tier,
            ruleCount: meta.ruleCount,
            updatedAt: meta.updatedAt,
            lastError,
            feeds: Array.isArray(meta.feeds) ? meta.feeds.map((f) => ({ ...f })) : []
        };
    }

    function shutdown() {
        stopTimer();
    }

    return {
        init,
        setEnabled,
        setTier,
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
    THREAT_TIERS,
    VALID_THREAT_TIERS,
    MAX_AGE_MS,
    CHECK_INTERVAL_MS,
    FETCH_TIMEOUT_MS,
    MAX_FEED_BYTES,
    MIN_RULES,
    createThreatShield,
    threatShield
};
