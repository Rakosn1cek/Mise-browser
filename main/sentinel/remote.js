// engine/remote.js
// SSRF-guarded remote script URL rewriter and bounded HTTPS fetcher

'use strict';

const { isLocalOrPrivateHost } = require('./urlSafety');

const ALLOWED_RAW_HOSTS = new Set([
    'raw.githubusercontent.com',
    'github.com',
    'gitlab.com',
    'codeberg.org',
    'gist.githubusercontent.com',
    'gist.github.com'
]);

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;

function validateRemoteUrl(rawUrl) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        const err = new Error('Invalid remote URL.');
        err.code = 'INVALID_URL';
        throw err;
    }

    if (parsed.protocol !== 'https:') {
        const err = new Error('Only HTTPS URLs are permitted for remote script scanning.');
        err.code = 'HTTPS_REQUIRED';
        throw err;
    }

    const host = parsed.hostname.toLowerCase();
    if (isLocalOrPrivateHost(host)) {
        const err = new Error(`Blocked local or private host: ${host}`);
        err.code = 'SSRF_BLOCKED';
        throw err;
    }

    if (!ALLOWED_RAW_HOSTS.has(host)) {
        const err = new Error(`Host is not in the remote script allowlist: ${host}`);
        err.code = 'HOST_NOT_ALLOWED';
        throw err;
    }

    return parsed;
}

function rewriteToRawUrl(inputUrl) {
    const parsed = validateRemoteUrl(inputUrl);
    const host = parsed.hostname.toLowerCase();

    if (host === 'github.com') {
        const match = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(parsed.pathname);
        if (match) {
            return `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}${parsed.search}`;
        }
    }

    if (host === 'gitlab.com') {
        if (parsed.pathname.includes('/-/blob/')) {
            parsed.pathname = parsed.pathname.replace('/-/blob/', '/-/raw/');
            return parsed.toString();
        }
    }

    if (host === 'codeberg.org') {
        if (parsed.pathname.includes('/src/branch/')) {
            parsed.pathname = parsed.pathname.replace('/src/branch/', '/raw/branch/');
            return parsed.toString();
        }
    }

    if (host === 'gist.github.com') {
        const gistMatch = /^\/([^/]+)\/([0-9a-f]+)\/?$/i.exec(parsed.pathname);
        if (gistMatch) {
            return `https://gist.githubusercontent.com/${gistMatch[1]}/${gistMatch[2]}/raw`;
        }
    }

    return parsed.toString();
}

async function readStreamWithCap(response, maxBytes) {
    if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            total += value.byteLength;
            if (total > maxBytes) {
                try {
                    await reader.cancel();
                } catch {
                    // Ignore cancel errors
                }
                const err = new Error(`Remote payload exceeds ${maxBytes} byte limit.`);
                err.code = 'PAYLOAD_TOO_LARGE';
                throw err;
            }
            chunks.push(Buffer.from(value));
        }
        return Buffer.concat(chunks);
    }

    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) {
        const err = new Error(`Remote payload exceeds ${maxBytes} byte limit.`);
        err.code = 'PAYLOAD_TOO_LARGE';
        throw err;
    }
    return Buffer.from(ab);
}

async function fetchRemoteScript(inputUrl, {
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    maxRedirects = DEFAULT_MAX_REDIRECTS
} = {}) {
    if (typeof fetchImpl !== 'function') {
        throw new Error('Fetch implementation is unavailable.');
    }

    let currentUrl = rewriteToRawUrl(inputUrl);
    validateRemoteUrl(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') {
        timer.unref();
    }

    try {
        for (let hop = 0; hop <= maxRedirects; hop += 1) {
            const res = await fetchImpl(currentUrl, {
                method: 'GET',
                redirect: 'manual',
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
                signal: controller.signal
            });

            if (res.status >= 300 && res.status < 400) {
                const location = res.headers && typeof res.headers.get === 'function'
                    ? res.headers.get('location')
                    : null;
                if (!location) {
                    const err = new Error('Redirect response missing Location header.');
                    err.code = 'INVALID_REDIRECT';
                    throw err;
                }
                if (hop === maxRedirects) {
                    const err = new Error(`Exceeded maximum redirects (${maxRedirects}).`);
                    err.code = 'TOO_MANY_REDIRECTS';
                    throw err;
                }
                const nextUrl = new URL(location, currentUrl).toString();
                validateRemoteUrl(nextUrl);
                currentUrl = nextUrl;
                continue;
            }

            if (!res.ok) {
                const err = new Error(`Remote server returned HTTP ${res.status}.`);
                err.code = 'HTTP_ERROR';
                err.status = res.status;
                throw err;
            }

            const buffer = await readStreamWithCap(res, maxBytes);
            return {
                url: currentUrl,
                status: res.status,
                sizeBytes: buffer.length,
                text: buffer.toString('utf8'),
                buffer
            };
        }
    } finally {
        clearTimeout(timer);
    }

    throw new Error('Failed to fetch remote script.');
}

module.exports = {
    ALLOWED_RAW_HOSTS,
    DEFAULT_TIMEOUT_MS,
    DEFAULT_MAX_BYTES,
    DEFAULT_MAX_REDIRECTS,
    rewriteToRawUrl,
    validateRemoteUrl,
    fetchRemoteScript
};
