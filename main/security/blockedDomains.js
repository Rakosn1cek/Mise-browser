// main/security/blockedDomains.js
// User-managed blocked domain registry, URL normalisation, and change notifications

const PUBLIC_SUFFIX_BLOCKLIST = new Set([
    'co.uk',
    'org.uk',
    'ac.uk',
    'gov.uk',
    'me.uk',
    'com.au',
    'net.au',
    'org.au',
    'co.jp',
    'co.nz',
    'co.in',
    'co.za',
    'com.br',
    'com.cn',
    'com.mx',
    'com.tr',
    'github.io',
    'gitlab.io',
    'blogspot.com',
    'herokuapp.com',
    'appspot.com',
    'pages.dev',
    'netlify.app',
    'vercel.app',
    'web.app',
    'firebaseapp.com',
    'azurewebsites.net',
    'cloudfront.net',
    'amazonaws.com',
    'workers.dev'
]);

const DOMAIN_FORMAT_REGEX = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;
const BLOCKED_URL_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:']);

let blockedDomains = [];
let blockedDomainsVersion = 0;
const changeListeners = new Set();

const MAX_HOST_CACHE = 512;
const blockedHostCache = new Map();

function setBoundedCache(cache, key, value) {
    if (cache.size >= MAX_HOST_CACHE) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, value);
}

function normalizeHostname(hostname) {
    if (!hostname && hostname !== 0) return '';
    let host = String(hostname).toLowerCase().trim();
    const firstColon = host.indexOf(':');
    if (firstColon !== -1 && host.indexOf(':', firstColon + 1) === -1) {
        host = host.slice(0, firstColon);
    }
    if (host.endsWith('.')) {
        host = host.slice(0, -1);
    }
    return host;
}

function matchesHostList(host, list) {
    const hostLen = host.length;
    for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        const entryLen = entry.length;
        if (hostLen === entryLen) {
            if (host === entry) return true;
        } else if (hostLen > entryLen && host.endsWith(entry) && host.charCodeAt(hostLen - entryLen - 1) === 46) {
            return true;
        }
    }
    return false;
}

function normalizeBlockedDomainInput(raw) {
    if (raw === null || raw === undefined) return '';
    let value = String(raw).trim().toLowerCase();
    if (!value || /[\s\u0000-\u001f\u007f]/.test(value)) return '';

    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
        try {
            const parsed = new URL(value);
            if (!BLOCKED_URL_PROTOCOLS.has(parsed.protocol)) return '';
            value = parsed.hostname;
        } catch (_) {
            return '';
        }
    } else if (value.includes('/') || value.includes('?') || value.includes('#')) {
        try {
            const parsed = new URL(`https://${value}`);
            value = parsed.hostname;
        } catch (_) {
            return '';
        }
    }

    const host = normalizeHostname(value);
    if (!host || !DOMAIN_FORMAT_REGEX.test(host) || PUBLIC_SUFFIX_BLOCKLIST.has(host)) {
        return '';
    }
    return host;
}

function normalizeBlockedDomains(list) {
    if (!Array.isArray(list)) return [];
    const result = [];
    const seen = new Set();

    for (const entry of list) {
        const domain = normalizeBlockedDomainInput(entry);
        if (!domain || seen.has(domain)) continue;
        seen.add(domain);
        result.push(domain);
    }

    return result;
}

function hasBlockedDomains() {
    return blockedDomains.length > 0;
}

function getBlockedDomains() {
    return blockedDomains;
}

function getBlockedDomainsVersion() {
    return blockedDomainsVersion;
}

function isBlockedDomain(hostname) {
    if (blockedDomains.length === 0) return false;
    if (typeof hostname === 'string') {
        const cached = blockedHostCache.get(hostname);
        if (cached !== undefined) return cached;
        const host = normalizeHostname(hostname);
        if (!host) return false;
        const result = matchesHostList(host, blockedDomains);
        setBoundedCache(blockedHostCache, hostname, result);
        if (host !== hostname) setBoundedCache(blockedHostCache, host, result);
        return result;
    }
    const host = normalizeHostname(hostname);
    if (!host) return false;
    return matchesHostList(host, blockedDomains);
}

function isBlockedUrl(urlStr) {
    if (blockedDomains.length === 0 || typeof urlStr !== 'string' || !urlStr) {
        return { blocked: false, host: '' };
    }
    try {
        const parsed = new URL(urlStr);
        if (!BLOCKED_URL_PROTOCOLS.has(parsed.protocol)) {
            return { blocked: false, host: '' };
        }
        const host = normalizeHostname(parsed.hostname);
        if (!host) return { blocked: false, host: '' };
        return { blocked: isBlockedDomain(host), host };
    } catch (_) {
        return { blocked: false, host: '' };
    }
}

function onBlockedDomainsChange(listener) {
    if (typeof listener !== 'function') return () => {};
    changeListeners.add(listener);
    return () => {
        changeListeners.delete(listener);
    };
}

function setBlockedDomains(domains) {
    const clean = normalizeBlockedDomains(domains);
    if (blockedDomains.length === clean.length && blockedDomains.every((d, i) => d === clean[i])) {
        return;
    }
    blockedDomains = clean;
    blockedDomainsVersion += 1;
    blockedHostCache.clear();
    for (const listener of changeListeners) {
        try {
            listener(blockedDomains);
        } catch (_) {}
    }
}

module.exports = {
    normalizeHostname,
    normalizeBlockedDomainInput,
    normalizeBlockedDomains,
    setBlockedDomains,
    getBlockedDomains,
    getBlockedDomainsVersion,
    hasBlockedDomains,
    isBlockedDomain,
    isBlockedUrl,
    onBlockedDomainsChange
};
