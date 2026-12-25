// main/sentinel/supplyChain/releaseChecksum.js
// SSRF-guarded bounded SHA256SUMS verifier for GitHub and GitLab release downloads

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isLocalOrPrivateHost } = require('../urlSafety');

const MAX_CHECKSUM_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

const CHECKSUM_ASSET_RE = /^(?:sha256sums(?:\.txt)?|.*\.(?:sha256|sha512|sig|asc|bundle))$/i;
const GITHUB_RELEASE_RE = /^\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/?#]+)$/;
const GITLAB_RELEASE_RE = /^\/(.+?)\/-\/releases\/([^/]+)\/downloads\/([^/?#]+)$/;

/**
 * Derive sibling SHA256SUMS candidate URLs for GitHub and GitLab release asset URLs.
 * @param {string} originUrl
 * @returns {{ assetName: string, candidateUrls: string[] } | null}
 */
function deriveReleaseChecksumCandidates(originUrl) {
    if (typeof originUrl !== 'string' || !originUrl.trim()) return null;
    let parsed;
    try {
        parsed = new URL(originUrl.trim());
    } catch {
        return null;
    }

    if (parsed.protocol !== 'https:') return null;
    if (isLocalOrPrivateHost(parsed.hostname)) return null;

    const host = parsed.hostname.toLowerCase();
    let assetName = '';
    let baseDirUrl = '';

    if (host === 'github.com') {
        const m = GITHUB_RELEASE_RE.exec(parsed.pathname);
        if (!m) return null;
        assetName = decodeURIComponent(m[4]);
        baseDirUrl = `https://github.com/${m[1]}/${m[2]}/releases/download/${m[3]}`;
    } else if (host === 'gitlab.com') {
        const m = GITLAB_RELEASE_RE.exec(parsed.pathname);
        if (!m) return null;
        assetName = decodeURIComponent(m[3]);
        baseDirUrl = `https://gitlab.com/${m[1]}/-/releases/${m[2]}/downloads`;
    } else {
        return null;
    }

    if (!assetName || CHECKSUM_ASSET_RE.test(assetName)) return null;

    return {
        assetName,
        candidateUrls: [
            `${baseDirUrl}/SHA256SUMS.txt`,
            `${baseDirUrl}/SHA256SUMS`,
            `${baseDirUrl}/${encodeURIComponent(assetName)}.sha256`
        ]
    };
}

/**
 * Parse GNU sha256sum output or standalone .sha256 files for a matching asset digest.
 * @param {string} text
 * @param {string} assetName
 * @param {{ allowBareHash?: boolean }} [options]
 * @returns {string | null}
 */
function parseSha256Sums(text, assetName, { allowBareHash = false } = {}) {
    if (typeof text !== 'string' || !text.trim() || !assetName) return null;
    const targetBase = path.basename(assetName);
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i].trim();
        if (!line || line.startsWith('#')) continue;

        const gnuMatch = /^([0-9a-f]{64})\s+[* ]?(.+)$/i.exec(line);
        if (gnuMatch) {
            const digest = gnuMatch[1].toLowerCase();
            const rawTarget = gnuMatch[2].trim().replace(/^\.\//, '');
            if (rawTarget === assetName || path.basename(rawTarget) === targetBase) {
                return digest;
            }
            continue;
        }

        if (allowBareHash && SHA256_HEX_RE.test(line)) {
            return line.toLowerCase();
        }
    }

    return null;
}

/**
 * Stream a local file and compute its lowercase SHA-256 hex digest.
 * @param {string} filePath
 * @returns {Promise<string>}
 */
function computeFileSha256(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
        stream.on('error', reject);
    });
}

function isSafeHttpsResponseUrl(resUrl) {
    if (!resUrl || typeof resUrl !== 'string') return true;
    try {
        const parsed = new URL(resUrl);
        return parsed.protocol === 'https:' && !isLocalOrPrivateHost(parsed.hostname);
    } catch {
        return false;
    }
}

async function fetchBoundedChecksumText(url, fetchImpl) {
    const fn = typeof fetchImpl === 'function' ? fetchImpl : fetch;
    const res = await fn(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!res || !res.ok) return null;
    if (res.url && !isSafeHttpsResponseUrl(res.url)) return null;

    const lenHeader = res.headers && typeof res.headers.get === 'function'
        ? Number(res.headers.get('content-length') || 0)
        : 0;
    if (lenHeader > MAX_CHECKSUM_BYTES) return null;

    const text = typeof res.text === 'function' ? await res.text() : '';
    if (Buffer.byteLength(text, 'utf8') > MAX_CHECKSUM_BYTES) return null;
    return text;
}

/**
 * Verify a downloaded release asset against sibling SHA256SUMS files.
 * Unconditionally disabled in Private Mode.
 * @param {object} options
 */
async function verifyReleaseDownloadChecksum({
    originUrl = '',
    filePath = '',
    actualSha256 = '',
    isPrivate = false,
    enabled = false,
    fetchImpl = null
} = {}) {
    if (isPrivate === true) {
        return { status: 'skipped-private' };
    }
    if (enabled !== true) {
        return { status: 'disabled' };
    }

    const candidates = deriveReleaseChecksumCandidates(originUrl);
    if (!candidates) {
        return { status: 'not-applicable' };
    }

    let expectedHash = null;
    let checksumUrl = null;

    for (let i = 0; i < candidates.candidateUrls.length; i += 1) {
        const url = candidates.candidateUrls[i];
        try {
            const text = await fetchBoundedChecksumText(url, fetchImpl);
            if (!text) continue;
            const parsed = parseSha256Sums(text, candidates.assetName, {
                allowBareHash: url.endsWith('.sha256')
            });
            if (parsed) {
                expectedHash = parsed;
                checksumUrl = url;
                break;
            }
        } catch {
            // Try next candidate checksum file
        }
    }

    if (!expectedHash) {
        return { status: 'unavailable', assetName: candidates.assetName };
    }

    let actualHash = SHA256_HEX_RE.test(String(actualSha256 || ''))
        ? String(actualSha256).toLowerCase()
        : '';
    if (!actualHash) {
        if (!filePath) return { status: 'unavailable', assetName: candidates.assetName };
        actualHash = await computeFileSha256(filePath);
    }

    const expectedBuf = Buffer.from(expectedHash, 'hex');
    const actualBuf = Buffer.from(actualHash, 'hex');
    const matched = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    return {
        status: matched ? 'verified' : 'mismatch',
        expectedHash,
        actualHash,
        checksumUrl,
        assetName: candidates.assetName
    };
}

module.exports = {
    MAX_CHECKSUM_BYTES,
    FETCH_TIMEOUT_MS,
    deriveReleaseChecksumCandidates,
    parseSha256Sums,
    computeFileSha256,
    verifyReleaseDownloadChecksum
};
