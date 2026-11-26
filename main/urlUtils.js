// main/urlUtils.js
// Shared URL sanitisation and local/private host classification helpers

const net = require('node:net');

const HTTP_SCHEME_RE = /^https?:\/\//i;
const SENSITIVE_PARAM_RE = /^(access_token|id_token|refresh_token|auth_token|oauth_token|token|auth|code|password|passwd|pwd|secret|api_key|apikey|client_secret|cvv|cvc|card_number|pin|otp|session_id|sid|jwt|bearer)$/i;
const SENSITIVE_HASH_RE = /(?:access_token|id_token|refresh_token|auth_token|token|code|secret|password|passwd|api_key)=/i;

const LOCAL_HOST_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal', '.localhost'];
const IPV6_ULA_RE = /^f[cd][0-9a-f]{2}:/i;
const IPV6_LINK_LOCAL_RE = /^fe[89ab][0-9a-f]:/i;

/**
 * Strips embedded credentials, sensitive query parameters, and token fragments from HTTP(S) URLs.
 */
function scrubSensitiveUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl || !HTTP_SCHEME_RE.test(rawUrl)) return rawUrl;
    try {
        const parsed = new URL(rawUrl);
        let modified = false;
        if (parsed.username || parsed.password) {
            parsed.username = '';
            parsed.password = '';
            modified = true;
        }
        for (const key of Array.from(parsed.searchParams.keys())) {
            if (SENSITIVE_PARAM_RE.test(key)) {
                parsed.searchParams.delete(key);
                modified = true;
            }
        }
        if (parsed.hash && SENSITIVE_HASH_RE.test(parsed.hash)) {
            parsed.hash = '';
            modified = true;
        }
        return modified ? parsed.toString() : rawUrl;
    } catch (_) {
        return rawUrl;
    }
}

/**
 * Classifies loopback, RFC 1918, link-local, ULA, and local-network hostnames.
 */
function isLocalOrPrivateHost(hostname) {
    if (!hostname || typeof hostname !== 'string') return false;
    const cleanHost = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!cleanHost) return false;

    if (cleanHost === 'localhost' || cleanHost === '127.0.0.1' || cleanHost === '::1' || cleanHost === '0.0.0.0') {
        return true;
    }

    for (const suffix of LOCAL_HOST_SUFFIXES) {
        if (cleanHost.endsWith(suffix)) {
            return true;
        }
    }

    if (net.isIPv4(cleanHost)) {
        const parts = cleanHost.split('.').map(Number);
        if (parts.length !== 4 || parts.some(n => Number.isNaN(n) || n < 0 || n > 255)) {
            return false;
        }

        // Loopback 127.0.0.0/8
        if (parts[0] === 127) return true;
        // RFC 1918 10.0.0.0/8
        if (parts[0] === 10) return true;
        // RFC 1918 172.16.0.0/12 (172.16.0.0 to 172.31.255.255)
        if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
        // RFC 1918 192.168.0.0/16
        if (parts[0] === 192 && parts[1] === 168) return true;
        // Link-local 169.254.0.0/16
        if (parts[0] === 169 && parts[1] === 254) return true;

        return false;
    }

    if (net.isIPv6(cleanHost)) {
        if (IPV6_ULA_RE.test(cleanHost)) return true;
        if (IPV6_LINK_LOCAL_RE.test(cleanHost)) return true;

        if (cleanHost.startsWith('::ffff:')) {
            const mapped = cleanHost.slice(7);
            if (net.isIPv4(mapped)) {
                return isLocalOrPrivateHost(mapped);
            }
        }

        return false;
    }

    return false;
}

module.exports = {
    scrubSensitiveUrl,
    isLocalOrPrivateHost
};
