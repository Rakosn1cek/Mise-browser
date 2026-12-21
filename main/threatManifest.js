// main/threatManifest.js
// Ed25519-signed Threat Shield manifest verification, canonical domain sets, and delta patching

'use strict';

const crypto = require('node:crypto');
const zlib = require('node:zlib');

const SCHEMA_VERSION = 1;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024;
const VALID_TIERS = new Set(['standard', 'strict']);
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IGNORED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'local', 'broadcasthost', '0.0.0.0', '127.0.0.1', '::1']);

const PINNED_MANIFEST_KEYS = Object.freeze({
    'mise-threat-2026-01': [
        '-----BEGIN PUBLIC KEY-----',
        'MCowBQYDK2VwAyEALbMwZtO6o9sb9xHQrxR9aIj+ixD8CBGWt1hz1Owkk0I=',
        '-----END PUBLIC KEY-----'
    ].join('\n')
});

function sha256Hex(data) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function verifyPayloadSha256(data, expectedHex) {
    if (typeof expectedHex !== 'string') return false;
    const normExpected = expectedHex.trim().toLowerCase();
    if (!SHA256_HEX_RE.test(normExpected)) return false;
    const actualHex = sha256Hex(data);
    return crypto.timingSafeEqual(Buffer.from(actualHex, 'utf8'), Buffer.from(normExpected, 'utf8'));
}

function sortObjectKeys(value) {
    if (Array.isArray(value)) {
        return value.map((item) => sortObjectKeys(item));
    }
    if (value && typeof value === 'object') {
        const out = {};
        const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        for (let i = 0; i < keys.length; i += 1) {
            const k = keys[i];
            if (value[k] !== undefined) {
                out[k] = sortObjectKeys(value[k]);
            }
        }
        return out;
    }
    return value;
}

function canonicaliseManifestPayload(manifest) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        throw new Error('Manifest must be a JSON object');
    }
    const copy = {};
    const keys = Object.keys(manifest);
    for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (k !== 'signature' && manifest[k] !== undefined) {
            copy[k] = manifest[k];
        }
    }
    return Buffer.from(JSON.stringify(sortObjectKeys(copy)), 'utf8');
}

function signManifest(manifest, privateKeyPem, keyId) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        throw new Error('Manifest must be a JSON object');
    }
    if (typeof keyId !== 'string' || !keyId.trim()) {
        throw new Error('keyId is required');
    }
    const withKey = { ...manifest, keyId: keyId.trim() };
    const canonicalBytes = canonicaliseManifestPayload(withKey);
    const privateKey = crypto.createPrivateKey(privateKeyPem);
    const sigBuf = crypto.sign(null, canonicalBytes, privateKey);
    return {
        ...withKey,
        signature: sigBuf.toString('base64')
    };
}

function parseTimestampMs(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'string' && value.trim()) {
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return NaN;
}

function isValidHttpsUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    try {
        const parsed = new URL(rawUrl);
        return parsed.protocol === 'https:';
    } catch (_) {
        return false;
    }
}

function validateFeedEntries(feeds) {
    if (!Array.isArray(feeds) || feeds.length === 0) {
        return 'Manifest feeds must be a non-empty array';
    }
    for (let i = 0; i < feeds.length; i += 1) {
        const f = feeds[i];
        if (!f || typeof f !== 'object' || Array.isArray(f)) {
            return `Invalid feed entry at index ${i}`;
        }
        if (typeof f.id !== 'string' || !f.id.trim()) {
            return `Feed entry ${i} missing id`;
        }
        if (!isValidHttpsUrl(f.url)) {
            return `Feed entry ${f.id} must use an https:// URL`;
        }
        if (typeof f.sha256 !== 'string' || !SHA256_HEX_RE.test(f.sha256.toLowerCase())) {
            return `Feed entry ${f.id} has invalid sha256`;
        }
        if (f.upstreamUpdatedAt !== null && f.upstreamUpdatedAt !== undefined && !Number.isFinite(parseTimestampMs(f.upstreamUpdatedAt))) {
            return `Feed entry ${f.id} has invalid upstreamUpdatedAt`;
        }
    }
    return null;
}

function validateFullEntry(full) {
    if (!full || typeof full !== 'object' || Array.isArray(full)) {
        return 'Manifest full snapshot entry is required';
    }
    if (!isValidHttpsUrl(full.url)) {
        return 'Manifest full snapshot must use an https:// URL';
    }
    if (typeof full.sha256 !== 'string' || !SHA256_HEX_RE.test(full.sha256.toLowerCase())) {
        return 'Manifest full snapshot has invalid sha256';
    }
    if (typeof full.bytes !== 'number' || !Number.isFinite(full.bytes) || full.bytes <= 0) {
        return 'Manifest full snapshot bytes must be a positive number';
    }
    if (!Number.isInteger(full.ruleCount) || full.ruleCount < 0) {
        return 'Manifest full snapshot ruleCount must be a non-negative integer';
    }
    return null;
}

function validateDeltaEntries(deltas) {
    if (deltas === undefined) return null;
    if (!Array.isArray(deltas)) {
        return 'Manifest deltas must be an array';
    }
    for (let i = 0; i < deltas.length; i += 1) {
        const d = deltas[i];
        if (!d || typeof d !== 'object' || Array.isArray(d)) {
            return `Invalid delta entry at index ${i}`;
        }
        if (!Number.isInteger(d.fromVersion) || d.fromVersion < 1 || !Number.isInteger(d.toVersion) || d.toVersion <= d.fromVersion) {
            return `Delta entry ${i} has invalid version range`;
        }
        if (typeof d.oldHash !== 'string' || !SHA256_HEX_RE.test(d.oldHash.toLowerCase())) {
            return `Delta entry ${i} has invalid oldHash`;
        }
        if (typeof d.newHash !== 'string' || !SHA256_HEX_RE.test(d.newHash.toLowerCase())) {
            return `Delta entry ${i} has invalid newHash`;
        }
        if (!isValidHttpsUrl(d.url)) {
            return `Delta entry ${i} must use an https:// URL`;
        }
        if (typeof d.sha256 !== 'string' || !SHA256_HEX_RE.test(d.sha256.toLowerCase())) {
            return `Delta entry ${i} has invalid sha256`;
        }
        if (typeof d.bytes !== 'number' || !Number.isFinite(d.bytes) || d.bytes <= 0) {
            return `Delta entry ${i} bytes must be a positive number`;
        }
    }
    return null;
}

function verifyManifest(manifest, {
    currentVersion = 0,
    expectedTier = null,
    now = Date.now(),
    publicKeys = PINNED_MANIFEST_KEYS,
    maxClockSkewMs = MAX_CLOCK_SKEW_MS
} = {}) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        return { valid: false, code: 'INVALID_SCHEMA', error: 'Manifest must be a JSON object' };
    }
    if (manifest.schemaVersion !== SCHEMA_VERSION) {
        return { valid: false, code: 'INVALID_SCHEMA', error: `Unsupported manifest schemaVersion: ${manifest.schemaVersion}` };
    }
    if (typeof manifest.tier !== 'string' || !VALID_TIERS.has(manifest.tier)) {
        return { valid: false, code: 'INVALID_SCHEMA', error: 'Invalid manifest tier' };
    }
    if (expectedTier && manifest.tier !== expectedTier) {
        return { valid: false, code: 'TIER_MISMATCH', error: `Manifest tier ${manifest.tier} does not match ${expectedTier}` };
    }
    if (!Number.isInteger(manifest.version) || manifest.version < 1) {
        return { valid: false, code: 'INVALID_SCHEMA', error: 'Manifest version must be a positive integer' };
    }
    if (Number.isInteger(currentVersion) && manifest.version < currentVersion) {
        return {
            valid: false,
            code: 'ROLLBACK',
            error: `Manifest version ${manifest.version} is older than active version ${currentVersion}`
        };
    }

    const issuedAtMs = parseTimestampMs(manifest.issuedAt);
    const expiresAtMs = parseTimestampMs(manifest.expiresAt);
    if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs)) {
        return { valid: false, code: 'INVALID_SCHEMA', error: 'Manifest issuedAt and expiresAt must be valid timestamps' };
    }
    if (issuedAtMs > now + maxClockSkewMs) {
        return { valid: false, code: 'CLOCK_SKEW', error: 'Manifest issuedAt exceeds allowed clock skew' };
    }
    if (expiresAtMs <= issuedAtMs || now > expiresAtMs) {
        return { valid: false, code: 'EXPIRED', error: 'Manifest has expired' };
    }

    const keyId = typeof manifest.keyId === 'string' ? manifest.keyId : '';
    const keyPem = publicKeys && Object.prototype.hasOwnProperty.call(publicKeys, keyId) ? publicKeys[keyId] : null;
    if (!keyPem) {
        return { valid: false, code: 'UNKNOWN_KEY', error: `Unknown manifest signing keyId: ${keyId || 'none'}` };
    }
    if (typeof manifest.signature !== 'string' || !manifest.signature.trim()) {
        return { valid: false, code: 'INVALID_SIGNATURE', error: 'Manifest signature is missing' };
    }

    let sigValid = false;
    try {
        const canonicalBytes = canonicaliseManifestPayload(manifest);
        const sigBuf = Buffer.from(manifest.signature.trim(), 'base64');
        sigValid = sigBuf.length > 0 && crypto.verify(null, canonicalBytes, keyPem, sigBuf);
    } catch (_) {
        sigValid = false;
    }
    if (!sigValid) {
        return { valid: false, code: 'INVALID_SIGNATURE', error: 'Manifest Ed25519 signature verification failed' };
    }

    const feedsErr = validateFeedEntries(manifest.feeds);
    if (feedsErr) {
        return { valid: false, code: 'INVALID_SCHEMA', error: feedsErr };
    }
    const fullErr = validateFullEntry(manifest.full);
    if (fullErr) {
        return { valid: false, code: 'INVALID_SCHEMA', error: fullErr };
    }
    const deltasErr = validateDeltaEntries(manifest.deltas);
    if (deltasErr) {
        return { valid: false, code: 'INVALID_SCHEMA', error: deltasErr };
    }

    return { valid: true, manifest, issuedAtMs, expiresAtMs };
}

function normaliseDomainToken(rawLine) {
    if (typeof rawLine !== 'string') return null;
    let token = rawLine.trim().toLowerCase();
    if (!token) return null;
    if (token.startsWith('||') && token.endsWith('^')) {
        token = token.slice(2, -1);
    }
    if (!token || IGNORED_HOSTS.has(token) || !HOSTNAME_RE.test(token)) {
        return null;
    }
    return token;
}

function canonicaliseDomains(iterableOrText) {
    const set = new Set();
    if (typeof iterableOrText === 'string') {
        let start = 0;
        const len = iterableOrText.length;
        while (start < len) {
            const nl = iterableOrText.indexOf('\n', start);
            const end = nl === -1 ? len : nl;
            const host = normaliseDomainToken(iterableOrText.slice(start, end));
            if (host) set.add(host);
            start = nl === -1 ? len : nl + 1;
        }
    } else if (iterableOrText && typeof iterableOrText[Symbol.iterator] === 'function') {
        for (const item of iterableOrText) {
            const host = normaliseDomainToken(item);
            if (host) set.add(host);
        }
    }
    const sorted = Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return sorted.join('\n');
}

function canonicalDomainsToAdblockRules(canonicalText) {
    if (typeof canonicalText !== 'string' || !canonicalText) {
        return { text: '', ruleCount: 0 };
    }
    const rules = [];
    let start = 0;
    const len = canonicalText.length;
    while (start < len) {
        const nl = canonicalText.indexOf('\n', start);
        const end = nl === -1 ? len : nl;
        const host = canonicalText.slice(start, end).trim();
        start = nl === -1 ? len : nl + 1;
        if (host) {
            rules.push(`||${host}^`);
        }
    }
    return { text: rules.join('\n'), ruleCount: rules.length };
}

function decompressPayload(buffer, encoding = 'identity') {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (!encoding || encoding === 'identity') {
        if (buf.byteLength > MAX_DECOMPRESSED_BYTES) {
            throw new Error('Payload exceeds maximum allowed size');
        }
        return buf;
    }
    if (encoding === 'gzip') {
        return zlib.gunzipSync(buf, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
    }
    if (encoding === 'br' || encoding === 'brotli') {
        return zlib.brotliDecompressSync(buf, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
    }
    throw new Error(`Unsupported compression encoding: ${encoding}`);
}

function splitSortedLines(text) {
    if (typeof text !== 'string' || !text) return [];
    const lines = [];
    let start = 0;
    const len = text.length;
    while (start < len) {
        const nl = text.indexOf('\n', start);
        const end = nl === -1 ? len : nl;
        const line = text.slice(start, end).trim();
        if (line) lines.push(line);
        start = nl === -1 ? len : nl + 1;
    }
    return lines;
}

function buildDelta(oldCanonicalText, newCanonicalText) {
    const oldList = splitSortedLines(oldCanonicalText);
    const newList = splitSortedLines(newCanonicalText);
    const diff = [];
    let i = 0;
    let j = 0;
    while (i < oldList.length && j < newList.length) {
        const a = oldList[i];
        const b = newList[j];
        if (a === b) {
            i += 1;
            j += 1;
        } else if (a < b) {
            diff.push(`-${a}`);
            i += 1;
        } else {
            diff.push(`+${b}`);
            j += 1;
        }
    }
    while (i < oldList.length) {
        diff.push(`-${oldList[i]}`);
        i += 1;
    }
    while (j < newList.length) {
        diff.push(`+${newList[j]}`);
        j += 1;
    }
    return diff.join('\n');
}

function applyDelta(baseCanonicalText, deltaText) {
    const set = new Set(splitSortedLines(baseCanonicalText));
    if (typeof deltaText === 'string' && deltaText) {
        let start = 0;
        const len = deltaText.length;
        while (start < len) {
            const nl = deltaText.indexOf('\n', start);
            const end = nl === -1 ? len : nl;
            const line = deltaText.slice(start, end).trim();
            start = nl === -1 ? len : nl + 1;
            if (!line) continue;
            const op = line[0];
            const host = line.slice(1).toLowerCase();
            if (op === '-') {
                set.delete(host);
            } else if (op === '+') {
                if (!IGNORED_HOSTS.has(host) && HOSTNAME_RE.test(host)) {
                    set.add(host);
                }
            } else {
                throw new Error(`Invalid delta operation: ${line}`);
            }
        }
    }
    const sorted = Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return sorted.join('\n');
}

function findDeltaChain(deltas, { currentVersion, targetVersion, currentHash, fullBytes } = {}) {
    if (!Array.isArray(deltas) || deltas.length === 0) return null;
    if (!Number.isInteger(currentVersion) || !Number.isInteger(targetVersion) || currentVersion >= targetVersion) {
        return null;
    }
    if (typeof currentHash !== 'string' || !SHA256_HEX_RE.test(currentHash.toLowerCase())) {
        return null;
    }

    const startHash = currentHash.toLowerCase();
    const queue = [{ version: currentVersion, hash: startHash, steps: [], totalBytes: 0 }];
    const bestAtState = new Map([[`${currentVersion}:${startHash}`, 0]]);
    let bestChain = null;

    while (queue.length > 0) {
        const state = queue.shift();
        if (state.version === targetVersion) {
            if (!bestChain || state.totalBytes < bestChain.totalBytes) {
                bestChain = state;
            }
            continue;
        }
        for (let i = 0; i < deltas.length; i += 1) {
            const d = deltas[i];
            if (d.fromVersion !== state.version) continue;
            if (d.oldHash.toLowerCase() !== state.hash) continue;
            const nextBytes = state.totalBytes + d.bytes;
            if (typeof fullBytes === 'number' && Number.isFinite(fullBytes) && nextBytes >= fullBytes) {
                continue;
            }
            const nextHash = d.newHash.toLowerCase();
            const key = `${d.toVersion}:${nextHash}`;
            const prevBest = bestAtState.get(key);
            if (prevBest !== undefined && prevBest <= nextBytes) continue;
            bestAtState.set(key, nextBytes);
            queue.push({
                version: d.toVersion,
                hash: nextHash,
                steps: [...state.steps, d],
                totalBytes: nextBytes
            });
        }
    }

    return bestChain ? bestChain.steps : null;
}

module.exports = {
    SCHEMA_VERSION,
    MAX_CLOCK_SKEW_MS,
    MAX_DECOMPRESSED_BYTES,
    PINNED_MANIFEST_KEYS,
    sha256Hex,
    verifyPayloadSha256,
    canonicaliseManifestPayload,
    signManifest,
    verifyManifest,
    canonicaliseDomains,
    canonicalDomainsToAdblockRules,
    decompressPayload,
    buildDelta,
    applyDelta,
    findDeltaChain
};
