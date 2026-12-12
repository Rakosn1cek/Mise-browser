// engine/urlSafety.js
// URL sanitisation and local/private host classification helpers

'use strict';

const net = require('node:net');

const HTTP_SCHEME_RE = /^https?:\/\//i;
const SENSITIVE_PARAM_RE = /^(access_token|id_token|refresh_token|auth_token|oauth_token|token|auth|code|password|passwd|pwd|secret|api_key|apikey|client_secret|cvv|cvc|card_number|pin|otp|session_id|sid|jwt|bearer)$/i;
const SENSITIVE_HASH_RE = /(?:access_token|id_token|refresh_token|auth_token|token|code|secret|password|passwd|api_key)=/i;

const LOCAL_HOST_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal', '.localhost'];
const IPV6_ULA_RE = /^f[cd][0-9a-f]{2}:/i;
const IPV6_LINK_LOCAL_RE = /^fe[89ab][0-9a-f]:/i;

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
    } catch {
        return rawUrl;
    }
}

function normaliseHost(hostname) {
    if (!hostname || typeof hostname !== 'string') return '';
    return hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
}

function isLocalOrPrivateHost(hostname) {
    const cleanHost = normaliseHost(hostname);
    if (!cleanHost) return false;

    if (
        cleanHost === 'localhost' ||
        cleanHost === '127.0.0.1' ||
        cleanHost === '::1' ||
        cleanHost === '0.0.0.0' ||
        cleanHost === '::'
    ) {
        return true;
    }

    for (let i = 0; i < LOCAL_HOST_SUFFIXES.length; i += 1) {
        if (cleanHost.endsWith(LOCAL_HOST_SUFFIXES[i])) {
            return true;
        }
    }

    if (net.isIPv4(cleanHost)) {
        const parts = cleanHost.split('.').map(Number);
        if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
            return false;
        }
        if (parts[0] === 0) return true;
        if (parts[0] === 127) return true;
        if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
        if (parts[0] === 10) return true;
        if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
        if (parts[0] === 192 && parts[1] === 168) return true;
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
            const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(mapped);
            if (hexMatch) {
                const hi = parseInt(hexMatch[1], 16);
                const lo = parseInt(hexMatch[2], 16);
                const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
                return isLocalOrPrivateHost(ipv4);
            }
        }
        return false;
    }

    return false;
}

function isRawIpHost(hostname) {
    const cleanHost = normaliseHost(hostname);
    return net.isIP(cleanHost) !== 0;
}

module.exports = {
    scrubSensitiveUrl,
    isLocalOrPrivateHost,
    isRawIpHost
};
