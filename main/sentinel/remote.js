// engine/remote.js
// SSRF-guarded remote script URL rewriter and bounded HTTPS fetcher

'use strict';

const path = require('node:path');
const { isLocalOrPrivateHost } = require('./urlSafety');

const ALLOWED_RAW_HOSTS = new Set([
    'raw.githubusercontent.com',
    'github.com',
    'gitlab.com',
    'codeberg.org',
    'gist.githubusercontent.com',
    'gist.github.com',
    'pastebin.com',
    'aur.archlinux.org'
]);

const PASTEBIN_RESERVED_PATHS = new Set([
    'login', 'signup', 'archive', 'tools', 'faq', 'api', 'pro', 'doc_api',
    'settings', 'messages', 'search', 'trends', 'languages', 'about',
    'contact', 'privacy', 'terms', 'dmca', 'raw', 'dl', 'clone', 'embed', 'print'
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
            if (host === 'aur.archlinux.org') {
        const treeMatch = /^\/cgit\/aur\.git\/tree\/(.+)$/.exec(parsed.pathname);
        if (treeMatch) {
            parsed.pathname = `/cgit/aur.git/plain/${treeMatch[1]}`;
            return parsed.toString();
        }
        const pkgMatch = /^\/(?:packages|pkgbase)\/([A-Za-z0-9@._+-]+)\/?$/.exec(parsed.pathname);
        if (pkgMatch) {
            return `https://aur.archlinux.org/cgit/aur.git/plain/PKGBUILD?h=${encodeURIComponent(pkgMatch[1])}`;
        }
    }

    return parsed.toString();
        }
    }

    if (host === 'codeberg.org') {
        const cbMatch = /^\/([^/]+\/[^/]+)\/src\/(branch|tag|commit)\/(.+)$/.exec(parsed.pathname);
        if (cbMatch) {
            parsed.pathname = `/${cbMatch[1]}/raw/${cbMatch[2]}/${cbMatch[3]}`;
            if (host === 'aur.archlinux.org') {
        const treeMatch = /^\/cgit\/aur\.git\/tree\/(.+)$/.exec(parsed.pathname);
        if (treeMatch) {
            parsed.pathname = `/cgit/aur.git/plain/${treeMatch[1]}`;
            return parsed.toString();
        }
        const pkgMatch = /^\/(?:packages|pkgbase)\/([A-Za-z0-9@._+-]+)\/?$/.exec(parsed.pathname);
        if (pkgMatch) {
            return `https://aur.archlinux.org/cgit/aur.git/plain/PKGBUILD?h=${encodeURIComponent(pkgMatch[1])}`;
        }
    }

    return parsed.toString();
        }
    }

    if (host === 'gist.github.com') {
        const gistMatch = /^\/([^/]+)\/([0-9a-f]+)\/?$/i.exec(parsed.pathname);
        if (gistMatch) {
            return `https://gist.githubusercontent.com/${gistMatch[1]}/${gistMatch[2]}/raw`;
        }
    }

    if (host === 'pastebin.com') {
        const rawPaste = /^\/raw\/([A-Za-z0-9]{4,32})\/?$/.exec(parsed.pathname);
        if (rawPaste) {
            return `https://pastebin.com/raw/${rawPaste[1]}`;
        }
        const pagePaste = /^\/([A-Za-z0-9]{4,32})\/?$/.exec(parsed.pathname);
        if (pagePaste && !PASTEBIN_RESERVED_PATHS.has(pagePaste[1].toLowerCase())) {
            return `https://pastebin.com/raw/${pagePaste[1]}`;
        }
    }

    if (host === 'aur.archlinux.org') {
        const treeMatch = /^\/cgit\/aur\.git\/tree\/(.+)$/.exec(parsed.pathname);
        if (treeMatch) {
            parsed.pathname = `/cgit/aur.git/plain/${treeMatch[1]}`;
            return parsed.toString();
        }
        const pkgMatch = /^\/(?:packages|pkgbase)\/([A-Za-z0-9@._+-]+)\/?$/.exec(parsed.pathname);
        if (pkgMatch) {
            return `https://aur.archlinux.org/cgit/aur.git/plain/PKGBUILD?h=${encodeURIComponent(pkgMatch[1])}`;
        }
    }

    return parsed.toString();
}

function isPreviewableRemoteUrl(rawUrl) {
    let parsed;
    try {
        parsed = validateRemoteUrl(rawUrl);
    } catch {
        return false;
    }

    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;

    if (host === 'raw.githubusercontent.com') {
        return /^\/[^/]+\/[^/]+\/[^/]+\/.+$/.test(pathname);
    }
    if (host === 'github.com') {
        return /^\/[^/]+\/[^/]+\/(?:blob|raw)\/.+$/.test(pathname);
    }
    if (host === 'gitlab.com') {
        return pathname.includes('/-/blob/') || pathname.includes('/-/raw/');
    }
    if (host === 'codeberg.org') {
        return /\/(?:src|raw)\/(?:branch|tag|commit)\/.+/.test(pathname);
    }
    if (host === 'gist.githubusercontent.com') {
        return /^\/[^/]+\/[0-9a-f]+\/raw/i.test(pathname);
    }
    if (host === 'gist.github.com') {
        return /^\/[^/]+\/[0-9a-f]+(?:\/raw.*)?\/?$/i.test(pathname);
    }
    if (host === 'pastebin.com') {
        if (/^\/raw\/[A-Za-z0-9]{4,32}\/?$/.test(pathname)) return true;
        const pageMatch = /^\/([A-Za-z0-9]{4,32})\/?$/.exec(pathname);
        return Boolean(pageMatch && !PASTEBIN_RESERVED_PATHS.has(pageMatch[1].toLowerCase()));
    }

    if (host === 'aur.archlinux.org') {
        if (/^\/cgit\/aur\.git\/(?:tree|plain)\/.+$/.test(pathname)) return true;
        return /^\/(?:packages|pkgbase)\/[A-Za-z0-9@._+-]+\/?$/.test(pathname);
    }

    return false;
}

function extractRemoteFileName(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        const base = decodeURIComponent(path.posix.basename(parsed.pathname || ''));
        if (base && base !== '/') return base;
    } catch {
        // Fall back to rawUrl when URL parsing fails
    }
    return rawUrl;
}

function normalisePreviewUrl(rawUrl) {
    const rewritten = rewriteToRawUrl(rawUrl);
    const parsed = new URL(rewritten);
    parsed.hash = '';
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
                fileName: extractRemoteFileName(currentUrl),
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
    isPreviewableRemoteUrl,
    normalisePreviewUrl,
    extractRemoteFileName,
    fetchRemoteScript
};
