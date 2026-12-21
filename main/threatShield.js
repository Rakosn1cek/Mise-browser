const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { atomicWriteFile } = require('./atomicFile');
const {
    PINNED_MANIFEST_KEYS,
    sha256Hex,
    verifyPayloadSha256,
    verifyManifest,
    canonicalDomainsToAdblockRules,
    decompressPayload,
    applyDelta,
    findDeltaChain
} = require('./threatManifest');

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

function parseUpstreamHeaderMeta(rawText) {
    if (typeof rawText !== 'string' || !rawText) {
        return { upstreamVersion: null, upstreamUpdatedAt: null };
    }
    let upstreamVersion = null;
    let upstreamUpdatedAt = null;
    let start = 0;
    const len = rawText.length;
    let linesScanned = 0;

    while (start < len && linesScanned < 64) {
        const nl = rawText.indexOf('\n', start);
        const end = nl === -1 ? len : nl;
        const line = rawText.slice(start, end).trim();
        start = nl === -1 ? len : nl + 1;
        linesScanned += 1;

        if (!line) continue;
        const firstChar = line.charCodeAt(0);
        if (firstChar !== 33 && firstChar !== 35) break;

        const body = line.slice(1).trim();
        const lower = body.toLowerCase();
        if (upstreamVersion === null && lower.startsWith('version:')) {
            const val = body.slice(8).trim();
            if (val) upstreamVersion = val.slice(0, 64);
        } else if (upstreamUpdatedAt === null && (
            lower.startsWith('last modified:') ||
            lower.startsWith('last updated:') ||
            lower.startsWith('updated:')
        )) {
            const colon = body.indexOf(':');
            const val = colon !== -1 ? body.slice(colon + 1).trim() : '';
            if (val) {
                const parsed = Date.parse(val);
                if (Number.isFinite(parsed)) {
                    upstreamUpdatedAt = parsed;
                }
            }
        }
        if (upstreamVersion !== null && upstreamUpdatedAt !== null) break;
    }

    return { upstreamVersion, upstreamUpdatedAt };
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
const CRITICAL_STALE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 60_000;
const MAX_FEED_BYTES = 32 * 1024 * 1024;
const MIN_RULES = 1000;

const CACHE_FILENAME = 'threat_shield_cache.bin';
const META_FILENAME = 'threat_shield_meta.json';
const CANONICAL_FILENAME = 'threat_shield_canonical.txt.gz';
const STRICT_CACHE_FILENAME = 'threat_shield_cache_strict.bin';
const STRICT_META_FILENAME = 'threat_shield_meta_strict.json';
const STRICT_CANONICAL_FILENAME = 'threat_shield_canonical_strict.txt.gz';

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

function createEmptyMeta(targetTier = 'standard') {
    return {
        updatedAt: null,
        checkedAt: null,
        ruleCount: 0,
        tier: targetTier,
        feeds: [],
        upstreamVersion: null,
        upstreamUpdatedAt: null,
        lastTransferType: null,
        manifestVersion: null,
        manifestIssuedAt: null,
        manifestExpiresAt: null,
        manifestKeyId: null,
        manifestVerified: false,
        manifestEtag: null,
        manifestLastModified: null,
        canonicalSha256: null
    };
}

function inferTransferCompression(url, res) {
    const lowerUrl = String(url || '').toLowerCase();
    const contentEncoding = String(res?.headers?.get?.('content-encoding') || '').toLowerCase();
    if (lowerUrl.endsWith('.br') || contentEncoding.includes('br')) return 'br';
    if (lowerUrl.endsWith('.gz') || contentEncoding.includes('gzip')) return 'gzip';
    return 'identity';
}

function createThreatShield({
    fetchImpl = globalThis.fetch,
    compile = (lists) => require('../adblocker-build').compileEngine(lists, undefined, { loadCosmeticFilters: false }),
    now = Date.now,
    log = defaultLog,
    manifestUrls = null,
    manifestPublicKeys = PINNED_MANIFEST_KEYS
} = {}) {
    let enabled = false;
    let tier = 'standard';
    let engine = null;
    let meta = createEmptyMeta('standard');
    let refreshing = null;
    let timer = null;
    let currentTimerIntervalMs = null;
    let criticalStaleLogged = false;
    let cacheDir = null;
    let lastError = null;
    const bypassHosts = new Set();

    function getCachePaths(targetTier = tier) {
        if (!cacheDir) return null;
        if (targetTier === 'strict') {
            return {
                binPath: path.join(cacheDir, STRICT_CACHE_FILENAME),
                metaPath: path.join(cacheDir, STRICT_META_FILENAME),
                canonicalPath: path.join(cacheDir, STRICT_CANONICAL_FILENAME)
            };
        }
        return {
            binPath: path.join(cacheDir, CACHE_FILENAME),
            metaPath: path.join(cacheDir, META_FILENAME),
            canonicalPath: path.join(cacheDir, CANONICAL_FILENAME)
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
                ...createEmptyMeta(targetTier),
                updatedAt: typeof parsedMeta?.updatedAt === 'number' ? parsedMeta.updatedAt : null,
                checkedAt: typeof parsedMeta?.checkedAt === 'number'
                    ? parsedMeta.checkedAt
                    : (typeof parsedMeta?.updatedAt === 'number' ? parsedMeta.updatedAt : null),
                ruleCount: typeof parsedMeta?.ruleCount === 'number' ? parsedMeta.ruleCount : 0,
                tier: targetTier,
                feeds: Array.isArray(parsedMeta?.feeds) ? parsedMeta.feeds : [],
                upstreamVersion: typeof parsedMeta?.upstreamVersion === 'string' ? parsedMeta.upstreamVersion : null,
                upstreamUpdatedAt: typeof parsedMeta?.upstreamUpdatedAt === 'number' ? parsedMeta.upstreamUpdatedAt : null,
                lastTransferType: typeof parsedMeta?.lastTransferType === 'string' ? parsedMeta.lastTransferType : null,
                manifestVersion: Number.isInteger(parsedMeta?.manifestVersion) ? parsedMeta.manifestVersion : null,
                manifestIssuedAt: typeof parsedMeta?.manifestIssuedAt === 'number' ? parsedMeta.manifestIssuedAt : null,
                manifestExpiresAt: typeof parsedMeta?.manifestExpiresAt === 'number' ? parsedMeta.manifestExpiresAt : null,
                manifestKeyId: typeof parsedMeta?.manifestKeyId === 'string' ? parsedMeta.manifestKeyId : null,
                manifestVerified: Boolean(parsedMeta?.manifestVerified),
                manifestEtag: typeof parsedMeta?.manifestEtag === 'string' ? parsedMeta.manifestEtag : null,
                manifestLastModified: typeof parsedMeta?.manifestLastModified === 'string' ? parsedMeta.manifestLastModified : null,
                canonicalSha256: typeof parsedMeta?.canonicalSha256 === 'string' ? parsedMeta.canonicalSha256 : null
            };
        } catch (err) {
            if (err && err.code !== 'ENOENT') {
                await Promise.all([
                    unlinkIfExists(paths.binPath),
                    unlinkIfExists(paths.metaPath),
                    unlinkIfExists(paths.canonicalPath)
                ]);
            }
            if (targetTier === tier) {
                engine = null;
                meta = createEmptyMeta(targetTier);
            }
        }
    }

    async function readResponseBuffer(res) {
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
            return Buffer.concat(chunks, total);
        }
        if (typeof res.arrayBuffer === 'function') {
            const ab = await res.arrayBuffer();
            const buf = Buffer.from(ab);
            if (buf.byteLength > MAX_FEED_BYTES) {
                throw new Error('Threat feed payload exceeds maximum allowed size');
            }
            return buf;
        }
        const text = await res.text();
        if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_FEED_BYTES) {
            throw new Error('Threat feed payload exceeds maximum allowed size');
        }
        return Buffer.from(text, 'utf8');
    }

    async function readResponseText(res) {
        const buf = await readResponseBuffer(res);
        return buf.toString('utf8');
    }

    function buildConditionalHeaders(etag, lastModified) {
        const headers = {};
        if (typeof etag === 'string' && etag) {
            headers['If-None-Match'] = etag;
        }
        if (typeof lastModified === 'string' && lastModified) {
            headers['If-Modified-Since'] = lastModified;
        }
        return Object.keys(headers).length > 0 ? headers : null;
    }

    async function fetchFeed(feedDef, prevFeed = null, allowConditional = false) {
        const fetchOpts = { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) };
        if (allowConditional && prevFeed && prevFeed.ok) {
            const condHeaders = buildConditionalHeaders(prevFeed.etag, prevFeed.lastModified);
            if (condHeaders) {
                fetchOpts.headers = condHeaders;
            }
        }
        const res = await fetchImpl(feedDef.url, fetchOpts);
        if (res && res.status === 304) {
            return {
                id: feedDef.id,
                name: feedDef.name,
                notModified: true,
                etag: res.headers?.get?.('etag') || prevFeed?.etag || null,
                lastModified: res.headers?.get?.('last-modified') || prevFeed?.lastModified || null,
                sha256: prevFeed?.sha256 || null,
                upstreamVersion: prevFeed?.upstreamVersion || null,
                upstreamUpdatedAt: prevFeed?.upstreamUpdatedAt ?? null,
                ruleCount: typeof prevFeed?.ruleCount === 'number' ? prevFeed.ruleCount : 0
            };
        }
        if (!res || !res.ok) {
            throw new Error(`HTTP ${res?.status ?? 'unknown'}`);
        }
        const rawText = await readResponseText(res);
        const sha256 = sha256Hex(rawText);
        const headerMeta = parseUpstreamHeaderMeta(rawText);
        const normalised = normaliseFeedText(rawText, feedDef.format);
        const minRules = typeof feedDef.minRules === 'number' ? feedDef.minRules : MIN_RULES;
        if (normalised.ruleCount < minRules) {
            throw new Error(`Insufficient rules (${normalised.ruleCount})`);
        }
        return {
            id: feedDef.id,
            name: feedDef.name,
            notModified: false,
            text: normalised.text,
            ruleCount: normalised.ruleCount,
            etag: res.headers?.get?.('etag') || null,
            lastModified: res.headers?.get?.('last-modified') || null,
            sha256,
            upstreamVersion: headerMeta.upstreamVersion,
            upstreamUpdatedAt: headerMeta.upstreamUpdatedAt
        };
    }

    function scheduleTimer(intervalMs) {
        if (!enabled) return;
        if (timer && currentTimerIntervalMs === intervalMs) return;
        stopTimer();
        currentTimerIntervalMs = intervalMs;
        timer = setInterval(checkFreshness, intervalMs);
        if (typeof timer.unref === 'function') {
            timer.unref();
        }
    }

    async function persistNotModifiedMeta(targetTier, nextMeta) {
        const paths = getCachePaths(targetTier);
        if (paths) {
            await atomicWriteFile(paths.metaPath, JSON.stringify(nextMeta), { dirMode: 0o700 });
        }
        if (enabled && targetTier === tier) {
            meta = nextMeta;
            lastError = null;
            criticalStaleLogged = false;
            scheduleTimer(CHECK_INTERVAL_MS);
        }
    }

    async function fetchAndVerifyPayload(url, expectedSha256, label) {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!res || !res.ok) {
            throw new Error(`${label} HTTP ${res?.status ?? 'unknown'}`);
        }
        const rawBuf = await readResponseBuffer(res);
        const compression = inferTransferCompression(url, res);
        const decompressed = decompressPayload(rawBuf, compression);
        if (expectedSha256 && !verifyPayloadSha256(decompressed, expectedSha256)) {
            throw new Error(`${label} SHA-256 verification failed`);
        }
        return decompressed.toString('utf8');
    }

    async function tryApplyDeltaChain(paths, manifest) {
        if (!paths || !meta.canonicalSha256 || !Number.isInteger(meta.manifestVersion)) {
            return null;
        }
        const chain = findDeltaChain(manifest.deltas, {
            currentVersion: meta.manifestVersion,
            targetVersion: manifest.version,
            currentHash: meta.canonicalSha256,
            fullBytes: manifest.full.bytes
        });
        if (!chain) return null;

        let canonicalText;
        try {
            const gzBuf = await fs.readFile(paths.canonicalPath);
            canonicalText = zlib.gunzipSync(gzBuf, { maxOutputLength: MAX_FEED_BYTES }).toString('utf8');
            if (!verifyPayloadSha256(canonicalText, meta.canonicalSha256)) {
                return null;
            }
        } catch (_) {
            return null;
        }

        try {
            for (let i = 0; i < chain.length; i += 1) {
                const step = chain[i];
                const deltaText = await fetchAndVerifyPayload(step.url, step.sha256, `Delta v${step.fromVersion}->v${step.toVersion}`);
                canonicalText = applyDelta(canonicalText, deltaText);
                if (!verifyPayloadSha256(canonicalText, step.newHash)) {
                    throw new Error(`Delta step v${step.toVersion} output hash mismatch`);
                }
            }
            if (!verifyPayloadSha256(canonicalText, manifest.full.sha256)) {
                throw new Error('Final delta canonical hash does not match manifest full.sha256');
            }
            return canonicalText;
        } catch (err) {
            log('Threat shield delta update failed; falling back to full snapshot', { error: err?.message || String(err) });
            return null;
        }
    }

    async function doSignedManifestRefresh(targetTier, manifestUrl) {
        const fetchOpts = { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) };
        if (engine && meta.tier === targetTier) {
            const condHeaders = buildConditionalHeaders(meta.manifestEtag, meta.manifestLastModified);
            if (condHeaders) fetchOpts.headers = condHeaders;
        }

        const res = await fetchImpl(manifestUrl, fetchOpts);
        const checkedAt = now();

        if (res && res.status === 304 && engine) {
            const nextMeta = {
                ...meta,
                checkedAt,
                lastTransferType: 'not-modified',
                manifestEtag: res.headers?.get?.('etag') || meta.manifestEtag || null,
                manifestLastModified: res.headers?.get?.('last-modified') || meta.manifestLastModified || null
            };
            await persistNotModifiedMeta(targetTier, nextMeta);
            return;
        }

        if (!res || !res.ok) {
            throw new Error(`Manifest HTTP ${res?.status ?? 'unknown'}`);
        }

        const manifestRaw = await readResponseText(res);
        const parsedManifest = JSON.parse(manifestRaw);
        const currentVersion = meta.tier === targetTier && Number.isInteger(meta.manifestVersion) ? meta.manifestVersion : 0;
        const verification = verifyManifest(parsedManifest, {
            currentVersion,
            expectedTier: targetTier,
            now: checkedAt,
            publicKeys: manifestPublicKeys
        });
        if (!verification.valid) {
            throw new Error(verification.error || 'Manifest verification failed');
        }

        const manifest = verification.manifest;
        const manifestEtag = res.headers?.get?.('etag') || null;
        const manifestLastModified = res.headers?.get?.('last-modified') || null;

        if (engine && meta.tier === targetTier && manifest.version === meta.manifestVersion && meta.canonicalSha256 === manifest.full.sha256) {
            const nextMeta = {
                ...meta,
                checkedAt,
                manifestIssuedAt: verification.issuedAtMs,
                manifestExpiresAt: verification.expiresAtMs,
                manifestKeyId: manifest.keyId,
                manifestVerified: true,
                manifestEtag,
                manifestLastModified,
                lastTransferType: 'not-modified'
            };
            await persistNotModifiedMeta(targetTier, nextMeta);
            return;
        }

        const paths = getCachePaths(targetTier);
        let canonicalText = await tryApplyDeltaChain(paths, manifest);
        let transferType = 'delta';
        if (canonicalText === null) {
            transferType = 'full';
            canonicalText = await fetchAndVerifyPayload(manifest.full.url, manifest.full.sha256, 'Manifest full snapshot');
        }

        const rules = canonicalDomainsToAdblockRules(canonicalText);
        if (rules.ruleCount < 1 || (manifest.full.ruleCount > 0 && rules.ruleCount !== manifest.full.ruleCount)) {
            throw new Error(`Snapshot rule count mismatch (got ${rules.ruleCount}, expected ${manifest.full.ruleCount})`);
        }

        const bytes = await compile([rules.text]);
        const updatedAt = now();
        let newestUpstream = null;
        const feedStatuses = manifest.feeds.map((f) => {
            const ts = typeof f.upstreamUpdatedAt === 'number'
                ? f.upstreamUpdatedAt
                : (typeof f.upstreamUpdatedAt === 'string' ? Date.parse(f.upstreamUpdatedAt) : null);
            const cleanTs = Number.isFinite(ts) ? ts : null;
            if (cleanTs !== null && (newestUpstream === null || cleanTs > newestUpstream)) {
                newestUpstream = cleanTs;
            }
            return {
                id: f.id,
                name: f.id,
                ok: true,
                ruleCount: 0,
                updatedAt,
                checkedAt: updatedAt,
                sha256: f.sha256,
                upstreamUpdatedAt: cleanTs,
                error: null
            };
        });

        const nextMeta = {
            updatedAt,
            checkedAt: updatedAt,
            ruleCount: rules.ruleCount,
            tier: targetTier,
            feeds: feedStatuses,
            upstreamVersion: `v${manifest.version}`,
            upstreamUpdatedAt: newestUpstream ?? verification.issuedAtMs,
            lastTransferType: transferType,
            manifestVersion: manifest.version,
            manifestIssuedAt: verification.issuedAtMs,
            manifestExpiresAt: verification.expiresAtMs,
            manifestKeyId: manifest.keyId,
            manifestVerified: true,
            manifestEtag,
            manifestLastModified,
            canonicalSha256: manifest.full.sha256
        };

        if (paths) {
            const gzCanonical = zlib.gzipSync(Buffer.from(canonicalText, 'utf8'));
            await Promise.all([
                atomicWriteFile(paths.binPath, bytes, { dirMode: 0o700 }),
                atomicWriteFile(paths.canonicalPath, gzCanonical, { dirMode: 0o700 }),
                atomicWriteFile(paths.metaPath, JSON.stringify(nextMeta), { dirMode: 0o700 })
            ]);
        }

        if (enabled && targetTier === tier) {
            const { FiltersEngine } = ensureAdblockerLoaded();
            engine = FiltersEngine.deserialize(bytes);
            meta = nextMeta;
            lastError = null;
            criticalStaleLogged = false;
            scheduleTimer(CHECK_INTERVAL_MS);
        }
    }

    async function doRefresh(targetTier = tier) {
        try {
            const manifestUrl = manifestUrls && typeof manifestUrls[targetTier] === 'string'
                ? manifestUrls[targetTier]
                : null;
            if (manifestUrl) {
                await doSignedManifestRefresh(targetTier, manifestUrl);
                return;
            }

            const feedDefs = THREAT_TIERS[targetTier] || THREAT_TIERS.standard;
            const prevById = new Map();
            if (meta.tier === targetTier && Array.isArray(meta.feeds)) {
                for (let i = 0; i < meta.feeds.length; i += 1) {
                    const pf = meta.feeds[i];
                    if (pf && pf.id) prevById.set(pf.id, pf);
                }
            }

            const allowConditional = Boolean(engine && meta.tier === targetTier);
            const settled = await Promise.allSettled(
                feedDefs.map((f) => fetchFeed(f, prevById.get(f.id) || null, allowConditional))
            );
            const checkedAt = now();

            const allSucceeded = settled.every((o) => o.status === 'fulfilled');
            const allUnchanged = allSucceeded && allowConditional && settled.every((o, idx) => {
                const val = o.value;
                const prev = prevById.get(feedDefs[idx].id);
                if (val.notModified) return true;
                return Boolean(prev && prev.ok && prev.sha256 && val.sha256 === prev.sha256);
            });

            if (allUnchanged) {
                const nextFeeds = feedDefs.map((def, idx) => {
                    const val = settled[idx].value;
                    const prev = prevById.get(def.id) || {};
                    return {
                        ...prev,
                        id: def.id,
                        name: def.name,
                        ok: true,
                        etag: val.etag || prev.etag || null,
                        lastModified: val.lastModified || prev.lastModified || null,
                        checkedAt,
                        error: null
                    };
                });
                const nextMeta = {
                    ...meta,
                    checkedAt,
                    feeds: nextFeeds,
                    lastTransferType: 'not-modified'
                };
                await persistNotModifiedMeta(targetTier, nextMeta);
                return;
            }

            // Re-fetch any 304 feeds unconditionally when a sibling feed changed
            for (let i = 0; i < feedDefs.length; i += 1) {
                const outcome = settled[i];
                if (outcome.status === 'fulfilled' && outcome.value.notModified) {
                    try {
                        const freshVal = await fetchFeed(feedDefs[i], null, false);
                        settled[i] = { status: 'fulfilled', value: freshVal };
                    } catch (err) {
                        settled[i] = { status: 'rejected', reason: err };
                    }
                }
            }

            const updatedAt = now();
            const validTexts = [];
            const feedStatuses = [];
            const failedNames = [];
            let totalRules = 0;
            let primaryUpstreamVersion = null;
            let newestUpstreamUpdatedAt = null;

            for (let i = 0; i < feedDefs.length; i += 1) {
                const def = feedDefs[i];
                const outcome = settled[i];
                if (outcome.status === 'fulfilled') {
                    const val = outcome.value;
                    validTexts.push(val.text);
                    totalRules += val.ruleCount;
                    if (primaryUpstreamVersion === null && val.upstreamVersion) {
                        primaryUpstreamVersion = val.upstreamVersion;
                    }
                    if (typeof val.upstreamUpdatedAt === 'number' && (newestUpstreamUpdatedAt === null || val.upstreamUpdatedAt > newestUpstreamUpdatedAt)) {
                        newestUpstreamUpdatedAt = val.upstreamUpdatedAt;
                    }
                    feedStatuses.push({
                        id: def.id,
                        name: def.name,
                        ok: true,
                        ruleCount: val.ruleCount,
                        updatedAt,
                        checkedAt,
                        etag: val.etag || null,
                        lastModified: val.lastModified || null,
                        sha256: val.sha256 || null,
                        upstreamVersion: val.upstreamVersion || null,
                        upstreamUpdatedAt: val.upstreamUpdatedAt ?? null,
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
                        checkedAt,
                        etag: null,
                        lastModified: null,
                        sha256: null,
                        upstreamVersion: null,
                        upstreamUpdatedAt: null,
                        error: errMsg
                    });
                }
            }

            if (validTexts.length === 0) {
                if (targetTier === tier) {
                    meta = { ...meta, checkedAt, feeds: feedStatuses };
                }
                const firstErr = feedStatuses[0]?.error || 'All threat feeds failed';
                throw new Error(feedDefs.length === 1 ? `Threat feed failed: ${firstErr}` : `All threat feeds failed (${firstErr})`);
            }

            const bytes = await compile(validTexts);
            const nextMeta = {
                ...createEmptyMeta(targetTier),
                updatedAt,
                checkedAt,
                ruleCount: totalRules,
                tier: targetTier,
                feeds: feedStatuses,
                upstreamVersion: primaryUpstreamVersion,
                upstreamUpdatedAt: newestUpstreamUpdatedAt,
                lastTransferType: 'full',
                manifestVerified: false
            };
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
                criticalStaleLogged = false;
                scheduleTimer(lastError ? RETRY_INTERVAL_MS : CHECK_INTERVAL_MS);
            }
        } catch (err) {
            lastError = err?.message || String(err);
            log('Threat shield refresh failed', { error: lastError, tier: targetTier });
            if (enabled && targetTier === tier) {
                scheduleTimer(RETRY_INTERVAL_MS);
            }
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

    function computeStaleness() {
        if (!enabled) {
            return { stale: false, criticallyStale: false, stalenessTier: 'disabled' };
        }
        const currentTime = now();
        const lastCheck = meta.checkedAt || meta.updatedAt;
        const upstreamTs = meta.manifestIssuedAt || meta.upstreamUpdatedAt || null;
        const stale = !lastCheck || (currentTime - lastCheck > MAX_AGE_MS);
        const criticallyStale = Boolean(lastCheck) && (
            (currentTime - lastCheck > CRITICAL_STALE_AGE_MS) ||
            (Boolean(upstreamTs) && (currentTime - upstreamTs > CRITICAL_STALE_AGE_MS))
        );
        const stalenessTier = criticallyStale ? 'critical' : (stale ? 'stale' : 'fresh');
        return { stale, criticallyStale, stalenessTier };
    }

    function checkFreshness() {
        if (!enabled) return;
        const { stale, criticallyStale } = computeStaleness();
        if (criticallyStale && !criticalStaleLogged) {
            criticalStaleLogged = true;
            log('Threat shield ruleset is critically stale (>7 days)', {
                tier,
                updatedAt: meta.updatedAt,
                checkedAt: meta.checkedAt,
                upstreamUpdatedAt: meta.upstreamUpdatedAt
            });
        }
        if (stale || Boolean(lastError)) {
            refresh().catch(() => {});
        }
    }

    function stopTimer() {
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
        currentTimerIntervalMs = null;
    }

    async function setEnabled(on) {
        if (on) {
            enabled = true;
            criticalStaleLogged = false;
            if (!engine) {
                await loadFromCache(tier);
            }
            if (!enabled) return;
            scheduleTimer(lastError ? RETRY_INTERVAL_MS : CHECK_INTERVAL_MS);
            checkFreshness();
            return;
        }
        enabled = false;
        engine = null;
        lastError = null;
        criticalStaleLogged = false;
        stopTimer();
    }

    async function setTier(nextTier) {
        const cleanTier = normaliseTier(nextTier);
        if (cleanTier === tier) return;
        tier = cleanTier;
        refreshing = null;
        engine = null;
        lastError = null;
        criticalStaleLogged = false;
        meta = createEmptyMeta(cleanTier);
        if (enabled) {
            await loadFromCache(cleanTier);
            if (enabled && tier === cleanTier) {
                scheduleTimer(CHECK_INTERVAL_MS);
                checkFreshness();
            }
        }
    }

    async function init({ userDataDir, enabled: initialEnabled = false, tier: initialTier = 'standard' } = {}) {
        cacheDir = userDataDir || null;
        tier = normaliseTier(initialTier);
        meta = createEmptyMeta(tier);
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
        const { stale, criticallyStale, stalenessTier } = computeStaleness();
        return {
            enabled,
            ready: Boolean(engine),
            refreshing: Boolean(refreshing),
            stale,
            criticallyStale,
            stalenessTier,
            tier,
            ruleCount: meta.ruleCount,
            updatedAt: meta.updatedAt,
            checkedAt: meta.checkedAt,
            upstreamVersion: meta.upstreamVersion,
            upstreamUpdatedAt: meta.upstreamUpdatedAt,
            lastTransferType: meta.lastTransferType,
            manifestVersion: meta.manifestVersion,
            manifestIssuedAt: meta.manifestIssuedAt,
            manifestExpiresAt: meta.manifestExpiresAt,
            manifestVerified: Boolean(meta.manifestVerified),
            retryIntervalMs: currentTimerIntervalMs,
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
    CRITICAL_STALE_AGE_MS,
    CHECK_INTERVAL_MS,
    RETRY_INTERVAL_MS,
    FETCH_TIMEOUT_MS,
    MAX_FEED_BYTES,
    MIN_RULES,
    parseUpstreamHeaderMeta,
    createThreatShield,
    threatShield
};
