// main/passwordBridge/originUtils.js
// Strict origin validation and host matching for the External Password Manager Bridge

const LOCAL_HTTP_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function normaliseHostname(rawHost) {
    return String(rawHost || '').toLowerCase().trim().replace(/\.$/, '');
}

function validateLookupOrigin(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
        return { ok: false, error: 'Missing target URL.' };
    }
    let parsed;
    try {
        parsed = new URL(rawUrl.trim());
    } catch (_) {
        return { ok: false, error: 'Malformed target URL.' };
    }

    const hostname = normaliseHostname(parsed.hostname);
    if (!hostname) {
        return { ok: false, error: 'Target URL has no valid hostname.' };
    }

    if (parsed.protocol === 'https:') {
        return {
            ok: true,
            origin: parsed.origin,
            hostname,
            url: parsed.href
        };
    }

    if (parsed.protocol === 'http:' && LOCAL_HTTP_HOSTS.has(hostname)) {
        return {
            ok: true,
            origin: parsed.origin,
            hostname,
            url: parsed.href
        };
    }

    return {
        ok: false,
        error: 'Password Bridge only permits https:// or http://localhost origins.'
    };
}

function extractEntryHostname(rawEntryUrl) {
    if (typeof rawEntryUrl !== 'string' || !rawEntryUrl.trim()) return '';
    const trimmed = rawEntryUrl.trim();
    try {
        const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
        return normaliseHostname(new URL(withScheme).hostname);
    } catch (_) {
        return '';
    }
}

function entryMatchesHost(entryUrl, targetHost) {
    const cleanTarget = normaliseHostname(targetHost);
    const entryHost = extractEntryHostname(entryUrl);
    if (!cleanTarget || !entryHost) return false;
    if (!entryHost.includes('.') && !LOCAL_HTTP_HOSTS.has(entryHost)) return false;
    return cleanTarget === entryHost || cleanTarget.endsWith(`.${entryHost}`);
}

module.exports = {
    normaliseHostname,
    validateLookupOrigin,
    extractEntryHostname,
    entryMatchesHost
};
