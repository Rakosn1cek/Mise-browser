// main/security/urlTracking.js
// Opt-in URL tracking parameter stripping for navigations, copied links, and shared links

const { isUserTrustedDomain, normalizeHostname } = require('./trustedDomains');

const GLOBAL_TRACKING_PARAMS = Object.freeze(new Set([
    // UTM and Google Ads/Analytics
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_term',
    'utm_content',
    'utm_id',
    'utm_source_platform',
    'utm_creative_format',
    'utm_marketing_tactic',
    'utm_cid',
    'utm_reader',
    'utm_name',
    'utm_social',
    'utm_social-type',
    'gclid',
    'gclsrc',
    'gbraid',
    'wbraid',
    'dclid',
    '_ga',
    '_gl',
    // Meta, Facebook, and Instagram
    'fbclid',
    'fb_action_ids',
    'fb_action_types',
    'fb_source',
    'fb_ref',
    'igshid',
    'igsh',
    // Microsoft, Yandex, Pinterest, TikTok, X, and LinkedIn
    'msclkid',
    'yclid',
    'ymclid',
    'epik',
    'ttclid',
    'twclid',
    'li_fat_id',
    'scid',
    'sclid',
    'irclickid',
    'zanpid',
    'rb_clickid',
    'wickedid',
    // Email and marketing automation
    'mc_cid',
    'mc_eid',
    'mkt_tok',
    '_hsenc',
    '_hsmi',
    'hsctatracking',
    'hsa_acc',
    'hsa_cam',
    'hsa_grp',
    'hsa_ad',
    'hsa_src',
    'hsa_tgt',
    'hsa_kw',
    'hsa_mt',
    'hsa_net',
    'hsa_ver',
    'hsa_la',
    'hsa_ol',
    'vero_id',
    'vero_conv',
    'oly_anon_id',
    'oly_enc_id',
    '__s',
    '_ke',
    '_kx',
    's_cid',
    'ml_subscriber',
    'ml_subscriber_hash',
    'ck_subscriber_id',
    'pk_campaign',
    'pk_kwd',
    'pk_source',
    'pk_medium',
    'pk_content',
    'mtm_campaign',
    'mtm_kwd',
    'mtm_source',
    'mtm_medium',
    'mtm_content',
    'mtm_cid',
    'mtm_group',
    'mtm_placement',
    'piwik_campaign',
    'piwik_kwd'
]));

const DOMAIN_TRACKING_PARAMS = [
    { host: 'youtube.com', params: new Set(['si', 'pp', 'feature']) },
    { host: 'youtu.be', params: new Set(['si', 'feature']) },
    { host: 'open.spotify.com', params: new Set(['si']) },
    { host: 'x.com', params: new Set(['s', 't']) },
    { host: 'twitter.com', params: new Set(['s', 't']) }
];

// Skip stripping when OAuth, SSO, or presigned download parameters are present
const SENSITIVE_BYPASS_PARAMS = new Set([
    'x-amz-signature',
    'x-amz-credential',
    'x-goog-signature',
    'signature',
    'oauth_signature',
    'code_challenge',
    'samlrequest',
    'samlresponse',
    'redirect_uri'
]);

const PROTECTED_AUTH_HOSTS = new Set([
    'accounts.google.com',
    'myaccount.google.com'
]);

const MAX_RECENT_REDIRECTS = 256;
const REDIRECT_LOOP_WINDOW_MS = 5000;
const recentRedirects = new Map();

let urlTrackingProtectionEnabled = false;

function setUrlTrackingProtection(enabled) {
    urlTrackingProtectionEnabled = Boolean(enabled);
}

function getUrlTrackingProtection() {
    return urlTrackingProtectionEnabled;
}

function matchesDomain(hostname, domain) {
    return hostname === domain || hostname.endsWith('.' + domain);
}

function isProtectedAuthHost(hostname) {
    for (const authHost of PROTECTED_AUTH_HOSTS) {
        if (matchesDomain(hostname, authHost)) return true;
    }
    return false;
}

/**
 * Strips known marketing and click-tracking query parameters from an HTTP(S) URL.
 */
function stripTrackingParams(rawUrl, options = {}) {
    if (typeof rawUrl !== 'string' || !rawUrl || !rawUrl.includes('?')) {
        return { url: rawUrl, changed: false, removedCount: 0 };
    }

    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (_) {
        return { url: rawUrl, changed: false, removedCount: 0 };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { url: rawUrl, changed: false, removedCount: 0 };
    }

    const host = normalizeHostname(parsed.hostname);
    if (!host || isProtectedAuthHost(host) || (!options.ignoreTrusted && isUserTrustedDomain(host))) {
        return { url: rawUrl, changed: false, removedCount: 0 };
    }

    const keys = Array.from(parsed.searchParams.keys());
    if (keys.length === 0) {
        return { url: rawUrl, changed: false, removedCount: 0 };
    }

    for (const key of keys) {
        if (SENSITIVE_BYPASS_PARAMS.has(key.toLowerCase())) {
            return { url: rawUrl, changed: false, removedCount: 0 };
        }
    }

    const matchedDomainSets = [];
    for (const rule of DOMAIN_TRACKING_PARAMS) {
        if (matchesDomain(host, rule.host)) {
            matchedDomainSets.push(rule.params);
        }
    }

    let removedCount = 0;
    const seenKeys = new Set();
    for (const key of keys) {
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const lowerKey = key.toLowerCase();
        const isGlobal = GLOBAL_TRACKING_PARAMS.has(lowerKey);
        const isDomainMatch = !isGlobal && matchedDomainSets.some(paramSet => paramSet.has(lowerKey));
        if (isGlobal || isDomainMatch) {
            parsed.searchParams.delete(key);
            removedCount += 1;
        }
    }

    if (removedCount === 0) {
        return { url: rawUrl, changed: false, removedCount: 0 };
    }

    return { url: parsed.toString(), changed: true, removedCount };
}

function cleanTrackingUrl(rawUrl) {
    if (!urlTrackingProtectionEnabled) return rawUrl;
    return stripTrackingParams(rawUrl).url;
}

function pruneRecentRedirects(now) {
    for (const [key, ts] of recentRedirects.entries()) {
        if ((now - ts) >= REDIRECT_LOOP_WINDOW_MS) {
            recentRedirects.delete(key);
        }
    }
    if (recentRedirects.size >= MAX_RECENT_REDIRECTS) {
        const oldestKey = recentRedirects.keys().next().value;
        if (oldestKey !== undefined) {
            recentRedirects.delete(oldestKey);
        }
    }
}

/**
 * Returns a cleaned redirect target for GET main-frame navigations when enabled, or null.
 */
function maybeCleanNavigationUrl(details) {
    if (!urlTrackingProtectionEnabled || !details || typeof details.url !== 'string') {
        return null;
    }

    if (details.resourceType !== 'main_frame' && details.resourceType !== 'mainFrame') {
        return null;
    }

    if (details.method && String(details.method).toUpperCase() !== 'GET') {
        return null;
    }

    if (!details.url.includes('?')) {
        return null;
    }

    const { url: cleanedUrl, changed } = stripTrackingParams(details.url);
    if (!changed || cleanedUrl === details.url) {
        return null;
    }

    const now = Date.now();
    if (recentRedirects.size >= MAX_RECENT_REDIRECTS) {
        pruneRecentRedirects(now);
    }

    const key = `${details.webContentsId ?? 'global'}\0${cleanedUrl}`;
    const lastRedirectTs = recentRedirects.get(key);
    if (lastRedirectTs !== undefined && (now - lastRedirectTs) < REDIRECT_LOOP_WINDOW_MS) {
        return null;
    }

    recentRedirects.set(key, now);
    return cleanedUrl;
}

function resetRedirectGuard() {
    recentRedirects.clear();
}

module.exports = {
    GLOBAL_TRACKING_PARAMS,
    DOMAIN_TRACKING_PARAMS,
    setUrlTrackingProtection,
    getUrlTrackingProtection,
    stripTrackingParams,
    cleanTrackingUrl,
    maybeCleanNavigationUrl,
    resetRedirectGuard
};
