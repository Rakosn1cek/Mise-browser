// main/security/requestHeaders.js
// User-Agent standardisation, Referer sanitisation, image preview detection, and webContents nav cache

const { isUserTrustedDomain, getTrustedDomainsVersion, hasUserTrustedDomains } = require('./trustedDomains');
const { isLocalOrPrivateHost } = require('../urlUtils');

const REAL_CHROME_MAJOR = (process.versions && process.versions.chrome)
    ? process.versions.chrome.split('.')[0]
    : '132';
const DEFAULT_SEC_CH_UA = `"Chromium";v="${REAL_CHROME_MAJOR}", "Google Chrome";v="${REAL_CHROME_MAJOR}", "Not-A.Brand";v="99"`;
const DEFAULT_SEC_CH_UA_FULL_VERSION_LIST = `"Chromium";v="${REAL_CHROME_MAJOR}.0.0.0", "Google Chrome";v="${REAL_CHROME_MAJOR}.0.0.0", "Not-A.Brand";v="99.0.0.0"`;
const ACCEPT_LANGUAGE_HEADER = 'en-GB,en-US;q=0.9,en;q=0.8';
const IMAGE_ACCEPT_HEADER = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';

const UA_MISE_RE = /mise-browser\/[0-9.]+\s*/gi;
const UA_ELECTRON_RE = /Electron\/[0-9.]+\s*/gi;
const UA_CHROME_RE = /Chrome\/(\d+)\.[\d.]+/i;
const CHROME_VERSION_RE = /Chrome\/(\d+)\.([\d.]+)/;
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
const IMAGE_FMT_RE = /^(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
const GOOGLE_GLIF_URL_RE = /^https?:\/\/accounts\.google\.com\//i;
const GOOGLE_SIGNIN_HOST = 'accounts.google.com';

const uaHeaderCache = new Map();
const MAX_UA_CACHE_ENTRIES = 32;

const webContentsNavCache = new Map();
const MAX_WEBCONTENTS_NAV_CACHE = 512;
const trackedWebContents = new WeakSet();

const MAX_REFERER_CACHE = 256;
const refererParseCache = new Map();
const MAX_INITIATOR_CACHE = 256;
const initiatorTrustCache = new Map();
let initiatorTrustVersion = -1;

// Google's sign-in serves Electron a lighter flow that it accepts, but sends the
// standardised Chrome identity into full Chrome checks that an embedded runtime
// fails ("This browser or app may not be secure"). Sign-in pages therefore get
// Electron's own User-Agent instead.
let googleSignInUserAgent = '';

function cleanUserAgent(ua) {
    return (ua || '')
        .replace(UA_MISE_RE, '')
        .replace(UA_ELECTRON_RE, '')
        .replace(UA_CHROME_RE, 'Chrome/$1.0.0.0')
        .trim();
}

function getStandardisedUaHeaders(rawUa) {
    const key = rawUa || '';
    const cached = uaHeaderCache.get(key);
    if (cached !== undefined) return cached;

    const cleanedUa = rawUa ? cleanUserAgent(rawUa) : '';
    const chromeMatch = cleanedUa ? cleanedUa.match(CHROME_VERSION_RE) : null;
    const entry = chromeMatch
        ? {
            userAgent: cleanedUa,
            secChUa: `"Chromium";v="${chromeMatch[1]}", "Google Chrome";v="${chromeMatch[1]}", "Not-A.Brand";v="99"`,
            secChUaFull: `"Chromium";v="${chromeMatch[1]}.0.0.0", "Google Chrome";v="${chromeMatch[1]}.0.0.0", "Not-A.Brand";v="99.0.0.0"`
        }
        : {
            userAgent: cleanedUa,
            secChUa: DEFAULT_SEC_CH_UA,
            secChUaFull: DEFAULT_SEC_CH_UA_FULL_VERSION_LIST
        };

    if (uaHeaderCache.size >= MAX_UA_CACHE_ENTRIES) {
        uaHeaderCache.clear();
    }
    uaHeaderCache.set(key, entry);
    return entry;
}

function trackWebContentsInvalidation(wc) {
    if (trackedWebContents.has(wc)) return;
    trackedWebContents.add(wc);
    const wcId = wc.id;
    const invalidate = () => { webContentsNavCache.delete(wcId); };
    const invalidateOnMainNav = (event, _url, _isInPlace, isMainFrame) => {
        const mainFrame = typeof isMainFrame === 'boolean'
            ? isMainFrame
            : !(event && event.isMainFrame === false);
        if (mainFrame) webContentsNavCache.delete(wcId);
    };
    wc.on('did-start-navigation', invalidateOnMainNav);
    wc.on('did-redirect-navigation', invalidateOnMainNav);
    wc.on('did-navigate', invalidate);
    if (typeof wc.once === 'function') {
        wc.once('destroyed', invalidate);
    } else {
        wc.on('destroyed', invalidate);
    }
}

function getWebContentsNavState(details) {
    if (!details) return null;
    const wc = details.webContents;
    const currentTrustVersion = getTrustedDomainsVersion();
    if (wc && typeof wc.getURL === 'function') {
        const hasTrackableId = typeof wc.id === 'number' && typeof wc.on === 'function';
        if (hasTrackableId) {
            trackWebContentsInvalidation(wc);
            const cached = webContentsNavCache.get(wc.id);
            if (cached !== undefined) {
                if (cached.trustVersion !== currentTrustVersion) {
                    cached.isUserTrusted = cached.hostname ? isUserTrustedDomain(cached.hostname) : false;
                    cached.trustVersion = currentTrustVersion;
                }
                return cached;
            }
        }
        let rawUrl = '';
        try {
            rawUrl = wc.getURL() || '';
        } catch (_) {
            return null;
        }
        let hostname = '';
        if (rawUrl) {
            try { hostname = new URL(rawUrl).hostname; } catch (_) {}
        }
        const entry = {
            url: rawUrl,
            hostname,
            isGoogleSignIn: hostname === GOOGLE_SIGNIN_HOST,
            isUserTrusted: hostname ? isUserTrustedDomain(hostname) : false,
            trustVersion: currentTrustVersion
        };
        if (hasTrackableId && rawUrl) {
            if (webContentsNavCache.size >= MAX_WEBCONTENTS_NAV_CACHE) {
                const oldestKey = webContentsNavCache.keys().next().value;
                if (oldestKey !== undefined) webContentsNavCache.delete(oldestKey);
            }
            webContentsNavCache.set(wc.id, entry);
        }
        return entry;
    }
    if (typeof details.webContentsId === 'number') {
        const cached = webContentsNavCache.get(details.webContentsId);
        if (cached !== undefined) {
            if (cached.trustVersion !== currentTrustVersion) {
                cached.isUserTrusted = cached.hostname ? isUserTrustedDomain(cached.hostname) : false;
                cached.trustVersion = currentTrustVersion;
            }
            return cached;
        }
    }
    return null;
}

// Called by main.js with Electron's default User-Agent, before it is replaced
function setGoogleSignInUserAgent(defaultUserAgent) {
    // Drop the app name token, keeping the Chrome and Electron versions
    googleSignInUserAgent = String(defaultUserAgent || '')
        .replace(/\(KHTML, like Gecko\) .*?Chrome\//, '(KHTML, like Gecko) Chrome/');
}

function getGoogleSignInUserAgent(hostname) {
    return hostname === GOOGLE_SIGNIN_HOST ? googleSignInUserAgent : '';
}

function getRawGoogleSignInUserAgent() {
    return googleSignInUserAgent;
}

function isGoogleSignInRequest(details, parsedUrl = null) {
    if (!details) return false;
    // Navigations are judged by destination; the page URL is still the previous one here
    if (details.resourceType === 'mainFrame' || details.resourceType === 'main_frame') {
        if (parsedUrl && typeof parsedUrl.hostname === 'string') {
            return parsedUrl.hostname === GOOGLE_SIGNIN_HOST;
        }
        try { return new URL(details.url).hostname === GOOGLE_SIGNIN_HOST; } catch (e) { return false; }
    }
    // Everything a sign-in page loads carries the same identity
    const navState = getWebContentsNavState(details);
    return Boolean(navState && navState.isGoogleSignIn);
}

function getParsedReferer(rawRef) {
    if (typeof rawRef !== 'string' || !rawRef || rawRef.length > 4096) return null;
    if (refererParseCache.has(rawRef)) {
        return refererParseCache.get(rawRef);
    }
    let entry = null;
    try {
        const refUrl = new URL(rawRef);
        entry = {
            protocol: refUrl.protocol,
            origin: refUrl.origin,
            truncated: `${refUrl.origin}/`
        };
    } catch (_) {
        entry = null;
    }
    if (refererParseCache.size >= MAX_REFERER_CACHE) {
        const oldestKey = refererParseCache.keys().next().value;
        if (oldestKey !== undefined) refererParseCache.delete(oldestKey);
    }
    refererParseCache.set(rawRef, entry);
    return entry;
}

function sanitiseOutgoingReferer(headers, targetUrl) {
    if (!headers || typeof headers !== 'object' || !targetUrl) return;
    let refKey = null;
    if (Object.hasOwn(headers, 'Referer')) {
        refKey = 'Referer';
    } else if (Object.hasOwn(headers, 'referer')) {
        refKey = 'referer';
    } else {
        for (const k in headers) {
            if (Object.hasOwn(headers, k) && k.toLowerCase() === 'referer') {
                refKey = k;
                break;
            }
        }
    }
    if (!refKey || typeof headers[refKey] !== 'string' || !headers[refKey]) return;
    const refInfo = getParsedReferer(headers[refKey]);
    if (!refInfo) return;
    try {
        const dstUrl = (typeof targetUrl === 'object' && typeof targetUrl.protocol === 'string' && typeof targetUrl.origin === 'string')
            ? targetUrl
            : new URL(targetUrl);
        if (refInfo.protocol === 'https:' && dstUrl.protocol === 'http:') {
            delete headers[refKey];
        } else if (refInfo.origin !== dstUrl.origin && (refInfo.protocol === 'http:' || refInfo.protocol === 'https:')) {
            headers[refKey] = refInfo.truncated;
        }
    } catch (_) {}
}

function isCandidateImageUrl(urlOrParsed) {
    if (!urlOrParsed) return false;
    try {
        const u = (typeof urlOrParsed === 'object' && typeof urlOrParsed.pathname === 'string')
            ? urlOrParsed
            : (typeof urlOrParsed === 'string' ? new URL(urlOrParsed) : null);
        if (!u) return false;
        if (IMAGE_EXT_RE.test(u.pathname)) return true;
        if (!u.search) return false;
        const format = u.searchParams.get('format') || u.searchParams.get('f') || u.searchParams.get('ext');
        return Boolean(format && IMAGE_FMT_RE.test(format));
    } catch (_) {
        return false;
    }
}

function isSafeRasterImageUrl(urlString, sourceProtocol = '') {
    if (!urlString || typeof urlString !== 'string') return false;
    try {
        const u = new URL(urlString);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        if (sourceProtocol === 'https:' && u.protocol === 'http:') return false;
        if (u.username || u.password) return false;
        if (isLocalOrPrivateHost(u.hostname)) return false;
        const format = (u.searchParams.get('format') || u.searchParams.get('f') || u.searchParams.get('ext') || '').toLowerCase();
        if (format === 'svg') return false;
        const pathname = u.pathname.toLowerCase();
        if (/\.svg$/i.test(pathname)) return false;
        if (/\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(pathname)) return true;
        return false;
    } catch (_) {
        return false;
    }
}

function extractWrappedMediaUrl(urlString) {
    if (!urlString || typeof urlString !== 'string') return null;
    try {
        const u = new URL(urlString);
        const pathname = u.pathname.toLowerCase();
        if (pathname !== '/media' && pathname !== '/media/') {
            return null;
        }
        const val = u.searchParams.get('url');
        if (val && isSafeRasterImageUrl(val, u.protocol)) {
            return val;
        }
    } catch (_) {}
    return null;
}

function isTrustedPageRequest(details) {
    if (!details || !hasUserTrustedDomains()) return false;
    if (details.resourceType === 'main_frame' || details.resourceType === 'mainFrame') {
        if (!details.url || typeof details.url !== 'string') return false;
        try {
            return isUserTrustedDomain(new URL(details.url).hostname);
        } catch (_) {
            return false;
        }
    }
    const navState = getWebContentsNavState(details);
    if (navState && navState.isUserTrusted) return true;
    const initiator = details.initiator;
    if (!initiator || typeof initiator !== 'string' || initiator === 'null') return false;

    const currentVersion = getTrustedDomainsVersion();
    if (initiatorTrustVersion !== currentVersion) {
        initiatorTrustCache.clear();
        initiatorTrustVersion = currentVersion;
    }
    const cached = initiatorTrustCache.get(initiator);
    if (cached !== undefined) return cached;

    let trusted = false;
    try {
        trusted = isUserTrustedDomain(new URL(initiator).hostname);
    } catch (_) {
        trusted = false;
    }
    if (initiatorTrustCache.size >= MAX_INITIATOR_CACHE) {
        const oldestKey = initiatorTrustCache.keys().next().value;
        if (oldestKey !== undefined) initiatorTrustCache.delete(oldestKey);
    }
    initiatorTrustCache.set(initiator, trusted);
    return trusted;
}

module.exports = {
    ACCEPT_LANGUAGE_HEADER,
    IMAGE_ACCEPT_HEADER,
    GOOGLE_GLIF_URL_RE,
    getStandardisedUaHeaders,
    setGoogleSignInUserAgent,
    getGoogleSignInUserAgent,
    getRawGoogleSignInUserAgent,
    isGoogleSignInRequest,
    sanitiseOutgoingReferer,
    isCandidateImageUrl,
    extractWrappedMediaUrl,
    isTrustedPageRequest
};
