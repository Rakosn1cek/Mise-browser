// main/security/trustedDomains.js
// Trusted domain allowlist, Google auth host classification, and change notifications

// Infrastructure domains required for Google authentication and bot detection
const GOOGLE_AUTH_DOMAINS = [
    'accounts.google.com',
    'myaccount.google.com',
    'google.com',
    'google.co.uk',
    'gstatic.com',
    'gvt1.com',
    'recaptcha.net',
    'youtube.com'
];

const GOOGLE_UGC_HOSTS = [
    'sites.google.com'
];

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

// Domains the user has explicitly marked as trusted (e.g. banks or checkout sites).
// Anti-fingerprinting and ad/tracker blocking are relaxed ONLY for these domains.
let trustedDomains = [];
let trustedDomainsVersion = 0;
const changeListeners = new Set();

function normalizeHostname(hostname) {
    if (!hostname && hostname !== 0) return '';
    let host = String(hostname).toLowerCase().trim();
    const colonCount = (host.match(/:/g) || []).length;
    if (colonCount === 1) {
        host = host.split(':')[0];
    }
    if (host.endsWith('.')) {
        host = host.slice(0, -1);
    }
    return host;
}

function isUserTrustedDomain(hostname) {
    if (trustedDomains.length === 0) return false;
    const host = normalizeHostname(hostname);
    if (!host) return false;
    return trustedDomains.some(entry => host === entry || host.endsWith('.' + entry));
}

function isGoogleInfraHost(hostname) {
    const host = normalizeHostname(hostname);
    if (!host) return false;
    if (GOOGLE_UGC_HOSTS.some(ugc => host === ugc || host.endsWith('.' + ugc))) {
        return false;
    }
    return GOOGLE_AUTH_DOMAINS.some(gd => host === gd || host.endsWith('.' + gd));
}

function isTrustedDomain(hostname) {
    const host = normalizeHostname(hostname);
    if (!host) return false;
    return isGoogleInfraHost(host) || isUserTrustedDomain(host);
}

function normalizeTrustedDomains(list) {
    if (!Array.isArray(list)) {
        return [];
    }
    const result = [];
    const seen = new Set();
    let droppedCount = 0;

    for (const entry of list) {
        if (entry === null || entry === undefined) {
            droppedCount++;
            continue;
        }
        let domain = String(entry).trim().toLowerCase();
        if (domain.endsWith('.')) {
            domain = domain.slice(0, -1);
        }
        if (!DOMAIN_FORMAT_REGEX.test(domain) || PUBLIC_SUFFIX_BLOCKLIST.has(domain)) {
            droppedCount++;
            continue;
        }
        if (seen.has(domain)) {
            droppedCount++;
            continue;
        }
        seen.add(domain);
        result.push(domain);
    }

    if (droppedCount > 0) {
        console.warn(`Dropped ${droppedCount} invalid or duplicate trusted domain entries.`);
    }

    return result;
}

function getTrustedDomains() {
    return trustedDomains;
}

function hasUserTrustedDomains() {
    return trustedDomains.length > 0;
}

function getTrustedDomainsVersion() {
    return trustedDomainsVersion;
}

function onTrustedDomainsChange(listener) {
    if (typeof listener !== 'function') return () => {};
    changeListeners.add(listener);
    return () => {
        changeListeners.delete(listener);
    };
}

function setTrustedDomains(domains) {
    const clean = normalizeTrustedDomains(domains);
    if (trustedDomains.length === clean.length && trustedDomains.every((d, i) => d === clean[i])) {
        return;
    }
    trustedDomains = clean;
    trustedDomainsVersion += 1;
    for (const listener of changeListeners) {
        try {
            listener(trustedDomains);
        } catch (_) {}
    }
}

module.exports = {
    normalizeHostname,
    isUserTrustedDomain,
    isGoogleInfraHost,
    isTrustedDomain,
    normalizeTrustedDomains,
    getTrustedDomains,
    hasUserTrustedDomains,
    getTrustedDomainsVersion,
    onTrustedDomainsChange,
    setTrustedDomains
};
