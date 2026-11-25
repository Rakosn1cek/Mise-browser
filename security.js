// security.js
// Decoupled security configuration module for the Mise browser

const { ElectronBlocker } = require('@ghostery/adblocker-electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const { app, ipcMain, session, webContents } = require('electron');
const { isPrivateSession, registerPrivateSession } = require(path.join(__dirname, 'main', 'sessionUtils'));

let threatShieldModule;
const getThreatShield = () => (threatShieldModule ??= require(path.join(__dirname, 'main', 'threatShield.js')).threatShield);

let blockerInstance = null;
let blockerInitialisation = null;
let ipcInitialized = false;

// Domains the user has explicitly marked as trusted (e.g. their bank, their
// usual checkout sites). Anti-fingerprinting and ad/tracker blocking are
// relaxed ONLY for these domains so the sites' fraud-detection checks pass.
// Every other site keeps full protection.
let trustedDomains = [];
let trustedDomainsVersion = 0;
let appliedExceptionFilters = [];

const PDF_VIEWER_PREFIX = 'file://' + path.join(__dirname, 'assets', 'pdfjs', 'viewer.html');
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

const uaHeaderCache = new Map();
const MAX_UA_CACHE_ENTRIES = 32;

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

const webContentsNavCache = new Map();
const MAX_WEBCONTENTS_NAV_CACHE = 512;
const trackedWebContents = new WeakSet();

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
    if (wc && typeof wc.getURL === 'function') {
        const hasTrackableId = typeof wc.id === 'number' && typeof wc.on === 'function';
        if (hasTrackableId) {
            trackWebContentsInvalidation(wc);
            const cached = webContentsNavCache.get(wc.id);
            if (cached !== undefined) {
                if (cached.trustVersion !== trustedDomainsVersion) {
                    cached.isUserTrusted = cached.hostname ? isUserTrustedDomain(cached.hostname) : false;
                    cached.trustVersion = trustedDomainsVersion;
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
            trustVersion: trustedDomainsVersion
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
            if (cached.trustVersion !== trustedDomainsVersion) {
                cached.isUserTrusted = cached.hostname ? isUserTrustedDomain(cached.hostname) : false;
                cached.trustVersion = trustedDomainsVersion;
            }
            return cached;
        }
    }
    return null;
}

// Define a permanent location for the compiled adblocker cache file
const userDataDir = (app && typeof app.getPath === 'function')
    ? app.getPath('userData')
    : path.join(require('os').tmpdir(), 'mise-browser');
const CACHE_PATH = path.join(userDataDir, 'adblock_cache.bin');

function getFilterCachePath(recipeUrls) {
    if (!recipeUrls) return CACHE_PATH;
    try {
        const { adsAndTrackingLists } = require('@ghostery/adblocker-electron');
        if (recipeUrls === adsAndTrackingLists) return CACHE_PATH;
    } catch (_) {}
    const sorted = Array.from(recipeUrls).sort().join('\n');
    const hash = crypto.createHash('sha256').update(sorted).digest('hex').slice(0, 16);
    return path.join(userDataDir, `adblock_cache_${hash}.bin`);
}

const attachedSessions = new Set();
let currentFilterLists = null;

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

// Google's sign-in serves Electron a lighter flow that it accepts, but sends the
// standardised Chrome identity into full Chrome checks that an embedded runtime
// fails ("This browser or app may not be secure"). Sign-in pages therefore get
// Electron's own User-Agent instead.
const GOOGLE_SIGNIN_HOST = 'accounts.google.com';
let googleSignInUserAgent = '';

// Called by main.js with Electron's default User-Agent, before it is replaced
function setGoogleSignInUserAgent(defaultUserAgent) {
    // Drop the app name token, keeping the Chrome and Electron versions
    googleSignInUserAgent = String(defaultUserAgent || '')
        .replace(/\(KHTML, like Gecko\) .*?Chrome\//, '(KHTML, like Gecko) Chrome/');
}

function getGoogleSignInUserAgent(hostname) {
    return hostname === GOOGLE_SIGNIN_HOST ? googleSignInUserAgent : '';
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

/**
 * @deprecated Legacy permission trust helper retained for unit-test compatibility.
 * Runtime permission prompts and checks live exclusively in main/permissions.js.
 */
function isPermissionTrustedRequest(options) {
    if (!options || typeof options !== 'object') {
        return false;
    }
    const { requestingUrl, topLevelUrl, isMainFrame } = options;
    if (!requestingUrl || !topLevelUrl) {
        return false;
    }
    let reqHost = '';
    let topHost = '';
    try {
        reqHost = new URL(requestingUrl).hostname;
        topHost = new URL(topLevelUrl).hostname;
    } catch (_) {
        return false;
    }
    if (!reqHost || !topHost) {
        return false;
    }
    if (!isUserTrustedDomain(reqHost)) {
        return false;
    }
    if (isMainFrame === false && !isUserTrustedDomain(topHost)) {
        return false;
    }
    return true;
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

function buildExceptionFilters(domains) {
    const filters = [];
    const allDomains = new Set();

    domains.forEach(entry => {
        const domain = String(entry || '').toLowerCase().trim();
        if (domain) allDomains.add(domain);
    });

    allDomains.forEach(domain => {
        // Whitelist document, subdocuments, and all sub-resources on trusted origins
        filters.push(`@@||${domain}^$document,important`);
        filters.push(`@@||${domain}^$subdocument,important`);
        filters.push(`@@||${domain}^$important`);
        filters.push(`@@||${domain}^`);
        // Disable cosmetic CSS/DOM element hiding
        filters.push(`${domain}#@#*`);
    });

    return filters;
}

function applySpellcheckerLanguage(targetSession, languageCode) {
    if (!targetSession) return;
    try {
        const isPrivate = isPrivateSession(targetSession, session);
        const lang = String(languageCode || '').trim();
        if (!lang || lang === 'disabled' || lang === 'none' || isPrivate) {
            if (typeof targetSession.setSpellCheckerEnabled === 'function') {
                targetSession.setSpellCheckerEnabled(false);
            }
            if (typeof targetSession.setSpellCheckerLanguages === 'function') {
                targetSession.setSpellCheckerLanguages([]);
            }
        } else {
            if (typeof targetSession.setSpellCheckerEnabled === 'function') {
                targetSession.setSpellCheckerEnabled(true);
            }
            if (typeof targetSession.setSpellCheckerLanguages === 'function') {
                targetSession.setSpellCheckerLanguages([lang]);
            }
        }
    } catch (err) {
        console.error('Failed to configure spellchecker language:', err);
    }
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
    try {
        const refUrl = new URL(headers[refKey]);
        const dstUrl = (typeof targetUrl === 'object' && typeof targetUrl.protocol === 'string' && typeof targetUrl.origin === 'string')
            ? targetUrl
            : new URL(targetUrl);
        if (refUrl.protocol === 'https:' && dstUrl.protocol === 'http:') {
            delete headers[refKey];
        } else if (refUrl.origin !== dstUrl.origin && (refUrl.protocol === 'http:' || refUrl.protocol === 'https:')) {
            headers[refKey] = `${refUrl.origin}/`;
        }
    } catch (_) {}
}

/**
 * @deprecated Legacy permission allowlist retained for backwards compatibility.
 * Runtime permission enforcement lives exclusively in main/permissions.js.
 */
const ALLOWED = [
    'fullscreen',
    'clipboard-sanitized-write',
    'pointerLock',
    'keyboardLock',
    'storage-access',
    'top-level-storage-access',
    'speaker-selection',
    'persistent-storage',
    'background-sync',
    'periodic-background-sync',
    'screen-wake-lock',
    'system-wake-lock'
];

/**
 * @deprecated Legacy permission helper retained for backwards compatibility.
 * Never silently grants sensitive hardware or privacy-sensitive permissions for trusted domains.
 */
function decidePermission(permission, { notificationsEnabled } = {}) {
    if (permission === 'notifications') {
        return Boolean(notificationsEnabled);
    }
    if (ALLOWED.includes(permission)) {
        return true;
    }
    return false;
}

function applyWebRTCPolicy(targetSession, policy = 'default_public_interface_only') {
    if (!targetSession || typeof targetSession.setWebRTCIPHandlingPolicy !== 'function') return;
    const sessionPolicy = policy === 'disable_non_proxied_udp'
        ? 'disable_non_proxied_udp'
        : (policy === 'default' || policy === 'default_public_and_private_interfaces')
            ? policy
            : (policy === 'disabled' ? 'disable_non_proxied_udp' : 'default_public_interface_only');

    try {
        targetSession.setWebRTCIPHandlingPolicy(sessionPolicy);
    } catch (err) {
        console.error('Failed to configure WebRTC IP handling policy:', err);
    }
}

function hardenSession(targetSession, spellLang = 'en-GB', webrtcPolicy = 'default_public_interface_only', filterLists = null) {
    applySpellcheckerLanguage(targetSession, spellLang);
    initialiseAdblocker(targetSession, filterLists);

    // Apply WebRTC IP handling policy
    applyWebRTCPolicy(targetSession, webrtcPolicy);

    attachNetworkHandlers(targetSession);

    if (targetSession.webRequest && typeof targetSession.webRequest.onBeforeSendHeaders === 'function') {
        targetSession.webRequest.onBeforeSendHeaders((details, callback) => {
            let parsedUrl = null;
            let hostname = '';
            try {
                parsedUrl = new URL(details.url);
                hostname = parsedUrl.hostname;
            } catch (e) {}

            if (googleSignInUserAgent && isGoogleSignInRequest(details, parsedUrl)) {
                const headers = details.requestHeaders || {};
                headers['User-Agent'] = googleSignInUserAgent;
                sanitiseOutgoingReferer(headers, parsedUrl || details.url);
                return callback({ requestHeaders: headers });
            }

            sanitiseOutgoingReferer(details.requestHeaders, parsedUrl || details.url);

            // Keep unmodified headers on trusted authentication domains
            if (isTrustedDomain(hostname)) {
                return callback({ requestHeaders: details.requestHeaders });
            }

            const headers = details.requestHeaders;
            if (headers) {
                const uaInfo = getStandardisedUaHeaders(headers['User-Agent']);
                if (headers['User-Agent']) {
                    headers['User-Agent'] = uaInfo.userAgent;
                }

                headers['sec-ch-ua'] = uaInfo.secChUa;
                headers['sec-ch-ua-full-version-list'] = uaInfo.secChUaFull;
                headers['Accept-Language'] = ACCEPT_LANGUAGE_HEADER;

                if (isCandidateImageUrl(parsedUrl || details.url)) {
                    headers['Accept'] = IMAGE_ACCEPT_HEADER;
                }
            }
            callback({ requestHeaders: headers });
        });
    }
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

function isSafeRasterImageUrl(urlString) {
    if (!urlString || typeof urlString !== 'string') return false;
    try {
        const u = new URL(urlString);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        const format = (u.searchParams.get('format') || u.searchParams.get('f') || u.searchParams.get('ext') || '').toLowerCase();
        if (format === 'svg') return false;
        const pathname = u.pathname.toLowerCase();
        if (/\.svg$/i.test(pathname)) return false;
        if (/\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(pathname)) return true;
        if (format && /^(png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(format)) return true;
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
        if (val && isSafeRasterImageUrl(val)) {
            return val;
        }
    } catch (_) {}
    return null;
}

function isTrustedPageRequest(details) {
    if (!details || trustedDomains.length === 0) return false;
    const checkHost = (rawUrl) => {
        if (!rawUrl || typeof rawUrl !== 'string') return false;
        try {
            return isUserTrustedDomain(new URL(rawUrl).hostname);
        } catch (_) {
            return false;
        }
    };
    if (details.resourceType === 'main_frame' || details.resourceType === 'mainFrame') {
        return checkHost(details.url);
    }
    const navState = getWebContentsNavState(details);
    if (navState && navState.isUserTrusted) return true;
    return checkHost(details.initiator);
}

function buildErrorPageUrl(targetUrl, errorCode, errorDesc) {
    const errorPath = path.join(__dirname, 'assets', 'error.html');
    const query = new URLSearchParams({
        url: String(targetUrl || ''),
        code: String(errorCode || ''),
        desc: String(errorDesc || '')
    });
    return `file://${errorPath}?${query.toString()}`;
}

function resolveRequestWebContents(details) {
    if (details?.webContents && typeof details.webContents.loadURL === 'function') {
        return details.webContents;
    }
    if (typeof details?.webContentsId === 'number' && webContents && typeof webContents.fromId === 'function') {
        return webContents.fromId(details.webContentsId) || null;
    }
    return null;
}

// Electron keeps a single listener per webRequest event, so the ad-blocker's
// onBeforeRequest and onHeadersReceived would replace ours. Register one
// listener for each that runs Mise's rules first, then hands over to the blocker.
function attachNetworkHandlers(targetSession) {
    if (!targetSession.webRequest) return;

    const blockingEnabled = () => blockerInstance && blockerInstance.isBlockingEnabled(targetSession);

    targetSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
        const url = details.url || '';
        // Threat shield runs before Google rewrites and trusted-page bypass
        // (handlers attach once adblocker initialisation resolves).
        if (getThreatShield().shouldBlock(details, { isTrustedHost: isUserTrustedDomain })) {
            callback({ cancel: true });
            if (details.resourceType === 'main_frame' || details.resourceType === 'mainFrame') {
                const targetWc = resolveRequestWebContents(details);
                if (targetWc && (typeof targetWc.isDestroyed !== 'function' || !targetWc.isDestroyed())) {
                    const errorPageUrl = buildErrorPageUrl(url, -20, 'ERR_BLOCKED_BY_CLIENT');
                    setImmediate(() => {
                        if (typeof targetWc.isDestroyed === 'function' && targetWc.isDestroyed()) return;
                        const cur = typeof targetWc.getURL === 'function' ? (targetWc.getURL() || '') : '';
                        if (cur.startsWith('file:') && cur.includes('error.html')) return;
                        Promise.resolve(targetWc.loadURL(errorPageUrl)).catch(() => {});
                    });
                }
            }
            return;
        }
        // Route Google authentication requests through the WebLite sign-in flow
        if (url.includes('flowName=GlifWebSignIn') && GOOGLE_GLIF_URL_RE.test(url)) {
            return callback({ redirectURL: url.replaceAll('flowName=GlifWebSignIn', 'flowName=WebLiteSignIn') });
        }
        if ((details.resourceType === 'main_frame' || details.resourceType === 'mainFrame') && url) {
            const wrappedMedia = extractWrappedMediaUrl(url);
            if (wrappedMedia && wrappedMedia !== url) {
                return callback({ redirectURL: wrappedMedia });
            }
        }
        if (isTrustedPageRequest(details)) return callback({});
        if (blockingEnabled()) return blockerInstance.onBeforeRequest(details, callback);
        callback({});
    });

    targetSession.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
        // Intercept main frame navigation to PDF documents and route to built-in viewer
        if ((details.resourceType === 'main_frame' || details.resourceType === 'mainFrame') && details.url) {
            if (!details.url.startsWith(PDF_VIEWER_PREFIX)) {
                const headers = details.responseHeaders || {};
                let isPdf = false;
                for (const headerKey in headers) {
                    if (Object.hasOwn(headers, headerKey) && headerKey.toLowerCase() === 'content-type') {
                        const headerVal = headers[headerKey];
                        const valStr = Array.isArray(headerVal) ? headerVal.join(' ') : String(headerVal);
                        const lowerVal = valStr.toLowerCase();
                        if (lowerVal.includes('application/pdf') || lowerVal.includes('application/x-pdf')) {
                            isPdf = true;
                            break;
                        }
                    }
                }
                if (isPdf) {
                    const viewerUrl = mintPdfViewerUrl(details.url);
                    return callback({ redirectURL: viewerUrl });
                }
            }
        }
        if (isTrustedPageRequest(details)) return callback({ responseHeaders: details.responseHeaders });
        if (blockingEnabled()) return blockerInstance.onHeadersReceived(details, callback);
        callback({ responseHeaders: details.responseHeaders });
    });
}

async function applyTrustedDomainExceptions(targetBlocker = blockerInstance) {
    if (!targetBlocker || typeof targetBlocker.updateFromDiff !== 'function') return;
    const newFilters = buildExceptionFilters(trustedDomains);
    try {
        targetBlocker.updateFromDiff({
            removed: appliedExceptionFilters,
            added: newFilters
        });
        appliedExceptionFilters = newFilters;
    } catch (err) {
        console.warn('Failed to update trusted-domain ad-blocker exceptions:', err);
    }
}

function setTrustedDomains(domains) {
    const clean = normalizeTrustedDomains(domains);
    if (trustedDomains.length === clean.length && trustedDomains.every((d, i) => d === clean[i])) {
        return;
    }
    trustedDomains = clean;
    trustedDomainsVersion += 1;
    applyTrustedDomainExceptions();
}

// Known IPC channels registered internally by @ghostery/adblocker-electron
const GHOSTERY_IPC_CHANNELS = [
    '@ghostery/adblocker/inject-cosmetic-filters',
    '@ghostery/adblocker/is-mutation-observer-enabled',
    '@ghostery/adblocker/cosmetic-filters'
];

function applyDefaultExceptions(blocker) {
    if (!blocker || typeof blocker.updateFromDiff !== 'function') return;
    try {
        blocker.updateFromDiff({
            added: [
                'youtube.com#@#+js()',
                'x.com#@#+js()',
                'twitter.com#@#+js()'
            ]
        });
    } catch (diffErr) {
        console.warn('Failed to apply adblocker exception rules:', diffErr);
    }
}

function getFilterRuleCount(blocker) {
    if (!blocker || typeof blocker.getFilters !== 'function') return 0;
    try {
        const filters = blocker.getFilters();
        const networkCount = Array.isArray(filters?.networkFilters) ? filters.networkFilters.length : 0;
        const cosmeticCount = Array.isArray(filters?.cosmeticFilters) ? filters.cosmeticFilters.length : 0;
        return networkCount + cosmeticCount;
    } catch (_) {
        return 0;
    }
}

const FILTER_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let inFlightReload = null;

function disableMutationObserver(blocker) {
    if (blocker && blocker.config) {
        blocker.config.enableMutationObserver = false;
    }
}

async function writeCacheFileAtomic(cachePath, bytes) {
    const dir = path.dirname(cachePath);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    try {
        await fs.promises.writeFile(tmpPath, bytes, { mode: 0o600 });
        await fs.promises.rename(tmpPath, cachePath);
    } catch (err) {
        try { await fs.promises.unlink(tmpPath); } catch (_) {}
        throw err;
    }
}

async function readCachedBlocker(cachePath) {
    let stats;
    try {
        stats = await fs.promises.stat(cachePath);
    } catch (_) {
        return { blocker: null, isFresh: false };
    }
    try {
        const buffer = await fs.promises.readFile(cachePath);
        const blocker = ElectronBlocker.deserialize(buffer);
        disableMutationObserver(blocker);
        const isFresh = (Date.now() - stats.mtimeMs) <= FILTER_CACHE_MAX_AGE_MS;
        return { blocker, isFresh };
    } catch (_) {
        console.warn('Adblocker cache version mismatch or corrupted file. Rebuilding cache...');
        try { await fs.promises.unlink(cachePath); } catch (e) {}
        return { blocker: null, isFresh: false };
    }
}

// Sessions start together on startup. Share the pending engine build so
// they cannot download, deserialise, and retain separate copies of the filter set.
function getAdblocker(filterLists) {
    if (filterLists !== undefined) {
        currentFilterLists = filterLists;
    }
    if (!blockerInitialisation) {
        blockerInitialisation = (async () => {
            const buildFn = require('./adblocker-build');
            const urls = typeof buildFn.resolveListUrls === 'function'
                ? buildFn.resolveListUrls(currentFilterLists)
                : undefined;
            const cachePath = getFilterCachePath(urls);

            const cached = await readCachedBlocker(cachePath);
            let staleFallback = null;
            if (cached.blocker && cached.isFresh) {
                blockerInstance = cached.blocker;
            } else {
                staleFallback = cached.blocker;
                try {
                    const built = await buildFn(currentFilterLists);
                    blockerInstance = built.blocker;
                    disableMutationObserver(blockerInstance);
                    try {
                        await writeCacheFileAtomic(cachePath, built.cacheBytes);
                    } catch (writeErr) {
                        console.warn('Failed to write adblocker cache:', writeErr);
                    }
                } catch (buildErr) {
                    if (staleFallback) {
                        console.warn('Failed to refresh stale adblocker cache, retaining cached engine:', buildErr && buildErr.message ? buildErr.message : buildErr);
                        blockerInstance = staleFallback;
                    } else {
                        throw buildErr;
                    }
                }
            }

            disableMutationObserver(blockerInstance);
            applyDefaultExceptions(blockerInstance);
            await applyTrustedDomainExceptions(blockerInstance);
            return blockerInstance;
        })().catch(err => {
            blockerInstance = null;
            blockerInitialisation = null;
            console.error('Failed to instantiate network filters:', err);
            return null;
        });
    }
    return blockerInitialisation;
}

async function initialiseAdblocker(targetSession, filterLists = null) {
    if (targetSession) {
        attachedSessions.add(targetSession);
    }
    if (!await getAdblocker(filterLists)) return;

    try {
        if (ipcInitialized) {
            GHOSTERY_IPC_CHANNELS.forEach(channel => {
                try { ipcMain.removeHandler(channel); } catch (e) {}
            });
        }
        blockerInstance.enableBlockingInSession(targetSession);
        attachNetworkHandlers(targetSession);
        ipcInitialized = true;
    } catch (err) {
        console.error('Failed to attach network filters to session:', err);
    }
}

async function reloadAdblocker(filterLists, extraSessions = [], { forceRefresh = false } = {}) {
    currentFilterLists = filterLists;

    const buildFn = require('./adblocker-build');
    const urls = typeof buildFn.resolveListUrls === 'function'
        ? buildFn.resolveListUrls(filterLists)
        : undefined;
    const cachePath = getFilterCachePath(urls);

    if (inFlightReload && inFlightReload.cachePath === cachePath) {
        return inFlightReload.promise;
    }

    const reloadPromise = (async () => {
        let newBlocker = null;
        if (!forceRefresh) {
            const cached = await readCachedBlocker(cachePath);
            if (cached.blocker && cached.isFresh) {
                newBlocker = cached.blocker;
            }
        }

        if (!newBlocker) {
            const built = await buildFn(filterLists);
            newBlocker = built.blocker;
            disableMutationObserver(newBlocker);
            try {
                await writeCacheFileAtomic(cachePath, built.cacheBytes);
            } catch (writeErr) {
                console.warn('Failed to persist filter cache:', writeErr);
            }
        }

        disableMutationObserver(newBlocker);
        applyDefaultExceptions(newBlocker);
        await applyTrustedDomainExceptions(newBlocker);

        const sessionsToUpdate = new Set(attachedSessions);
        if (Array.isArray(extraSessions)) {
            extraSessions.forEach(s => s && sessionsToUpdate.add(s));
        }

        GHOSTERY_IPC_CHANNELS.forEach(channel => {
            try { ipcMain.removeHandler(channel); } catch (e) {}
        });

        blockerInstance = newBlocker;
        blockerInitialisation = Promise.resolve(newBlocker);

        for (const targetSession of sessionsToUpdate) {
            if (!targetSession || (typeof targetSession.isDestroyed === 'function' && targetSession.isDestroyed())) {
                attachedSessions.delete(targetSession);
                continue;
            }
            try {
                blockerInstance.enableBlockingInSession(targetSession);
                attachNetworkHandlers(targetSession);
            } catch (sessErr) {
                console.error('Failed to attach recompiled filter list to session:', sessErr);
            }
        }

        ipcInitialized = true;
        return {
            success: true,
            ruleCount: getFilterRuleCount(blockerInstance)
        };
    })();

    const entry = { cachePath, promise: reloadPromise };
    inFlightReload = entry;
    try {
        return await reloadPromise;
    } finally {
        if (inFlightReload === entry) {
            inFlightReload = null;
        }
    }
}

function getFilterStatus() {
    return {
        ready: !!blockerInstance,
        ruleCount: getFilterRuleCount(blockerInstance),
        activeSessions: attachedSessions.size
    };
}

function hardenWebviewPreferences(webPreferences) {
    if (!webPreferences || typeof webPreferences !== 'object') return;
    webPreferences.webgl = true;
    webPreferences.accelerated2dCanvas = true;
    webPreferences.experimentalFeatures = false;
    webPreferences.sandbox = true;
    webPreferences.contextIsolation = true;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    webPreferences.allowFileAccessFromFileURLs = false;
    webPreferences.nodeIntegrationInWorker = false;
    webPreferences.webviewTag = false;
    delete webPreferences.preloadURL;
}

function isValidPartitionName(name) {
    return typeof name === 'string' && /^(persist:)?[A-Za-z0-9_-]{1,200}$/.test(name);
}

function prepareWebviewAttach(webPreferences, params, options) {
    const { preloadPath } = options || {};

    if (webPreferences && typeof webPreferences === 'object') {
        hardenWebviewPreferences(webPreferences);
        webPreferences.preload = preloadPath;
    } else {
        hardenWebviewPreferences(webPreferences);
    }

    if (params && typeof params === 'object' && 'preload' in params) {
        params.preload = preloadPath;
    }

    const partition = (webPreferences && webPreferences.partition) || (params && params.partition);
    if (!isValidPartitionName(partition)) {
        return { allowed: false, reason: 'partition' };
    }

    const src = params && params.src;
    if (src !== undefined && src !== null && src !== '') {
        if (typeof src !== 'string') {
            return { allowed: false, reason: 'src' };
        }
        if (src !== 'about:blank') {
            try {
                const parsed = new URL(src);
                if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:') {
                    return { allowed: false, reason: 'src' };
                }
            } catch (e) {
                return { allowed: false, reason: 'src' };
            }
        }
    }

    return { allowed: true, reason: '' };
}

async function clearGoogleAuthCookies(targetSession) {
    if (!targetSession || !targetSession.cookies) return;
    try {
        const domains = ['google.com', 'accounts.google.com', 'mail.google.com'];
        for (const dom of domains) {
            const cookies = await targetSession.cookies.get({ domain: dom });
            for (const c of cookies) {
                if (c.name.startsWith('__Host-') || c.name === 'OTZ' || c.name === 'NID' || c.name.startsWith('__Secure-')) {
                    const scheme = c.secure ? 'https://' : 'http://';
                    const cookieUrl = scheme + c.domain.replace(/^\./, '') + c.path;
                    await targetSession.cookies.remove(cookieUrl, c.name);
                }
            }
        }
    } catch (e) {}
}

const activePdfTokens = new Map();
const PDF_TOKEN_TTL_MS = 30 * 60 * 1000;

function pruneExpiredPdfTokens() {
    const now = Date.now();
    for (const [tok, data] of activePdfTokens.entries()) {
        if (now - data.createdAt > PDF_TOKEN_TTL_MS) {
            activePdfTokens.delete(tok);
        }
    }
}

function isPdfExtension(targetPath) {
    if (!targetPath || typeof targetPath !== 'string') return false;
    try {
        const cleanPath = targetPath.split('?')[0].split('#')[0];
        const ext = path.extname(cleanPath).toLowerCase();
        return ext === '.pdf';
    } catch (e) {
        return false;
    }
}

function mintPdfViewerUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return '';
    pruneExpiredPdfTokens();

    const token = crypto.randomUUID();
    activePdfTokens.set(token, {
        url: targetUrl,
        createdAt: Date.now()
    });

    const viewerPath = path.join(__dirname, 'assets', 'pdfjs', 'viewer.html');
    return `file://${viewerPath}?file=${encodeURIComponent(targetUrl)}&token=${token}`;
}

async function clearDomainSiteData(targetSession, urlStr) {
    if (!targetSession || typeof urlStr !== 'string') {
        throw new Error('Invalid session or URL');
    }
    const parsed = new URL(urlStr);
    const seen = new Set();
    const collected = [];

    if (targetSession.cookies && typeof targetSession.cookies.get === 'function') {
        const byUrl = await targetSession.cookies.get({ url: parsed.toString() });
        const byDomain = await targetSession.cookies.get({ domain: parsed.hostname });
        for (const c of [...(byUrl || []), ...(byDomain || [])]) {
            const key = `${c.name}\0${c.domain}\0${c.path}`;
            if (seen.has(key)) continue;
            seen.add(key);
            collected.push(c);
        }
        for (const cookie of collected) {
            const protocol = cookie.secure ? 'https://' : 'http://';
            const domain = String(cookie.domain || '').replace(/^\./, '');
            if (domain) {
                await targetSession.cookies.remove(`${protocol}${domain}${cookie.path}`, cookie.name);
            }
        }
    }

    if (typeof targetSession.clearStorageData === 'function') {
        await targetSession.clearStorageData({
            origin: parsed.origin,
            storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage']
        });
    }

    if (targetSession.cookies && typeof targetSession.cookies.flushStore === 'function') {
        await targetSession.cookies.flushStore();
    }
    return parsed.hostname;
}

async function clearWorkspaceSiteData(targetSession) {
    if (!targetSession) return;
    if (typeof targetSession.clearStorageData === 'function') {
        await targetSession.clearStorageData({
            storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage']
        });
    }
    if (targetSession.cookies && typeof targetSession.cookies.flushStore === 'function') {
        await targetSession.cookies.flushStore();
    }
}

function validatePdfAccess(token, targetUrl, senderUrl) {
    const viewerPath = path.join(__dirname, 'assets', 'pdfjs', 'viewer.html');
    const viewerPrefix = 'file://' + viewerPath;

    // 1. Origin verification: sender must be the vendored viewer
    if (!senderUrl || typeof senderUrl !== 'string' || !senderUrl.startsWith(viewerPrefix)) {
        throw new Error('Authorisation failure: PDF bridge is restricted to the built-in PDF viewer.');
    }

    // 2. Token verification: token must exist and match target URL
    if (!token || typeof token !== 'string' || !activePdfTokens.has(token)) {
        throw new Error('Authorisation failure: Missing or invalid PDF capability token.');
    }

    const tokenData = activePdfTokens.get(token);
    if (!tokenData || tokenData.url !== targetUrl) {
        throw new Error('Authorisation failure: Capability token does not match requested PDF target.');
    }

    // 3. Path verification: local files must have .pdf extension and pass canonical symlink checks
    if (targetUrl.startsWith('file://') || targetUrl.startsWith('/')) {
        let filePath = targetUrl;
        if (targetUrl.startsWith('file://')) {
            try {
                filePath = new URL(targetUrl).pathname;
            } catch (e) {
                filePath = targetUrl.replace(/^file:\/\//, '');
            }
        }
        filePath = decodeURIComponent(filePath);
        if (!isPdfExtension(filePath)) {
            throw new Error('Authorisation failure: Target local file must possess a .pdf extension.');
        }
        const val = validateLocalDocumentPath(targetUrl);
        if (!val.allowed) {
            throw new Error(`Authorisation failure: Target local PDF path rejected (${val.reason}).`);
        }
        return val.resolvedPath;
    }
    return null;
}

function isSafeTabUrl(url) {
    if (typeof url !== 'string' || url.length === 0 || url.length > 16384) return false;
    try {
        const p = new URL(url);
        return p.protocol === 'http:' || p.protocol === 'https:';
    } catch (e) { return false; }
}

function sanitiseTerminalCommand(commandStr, maxLength = 4096) {
    if (typeof commandStr !== 'string') return '';
    const clean = commandStr.replace(/[\0\r\n]+/g, ' ').trim();
    if (!clean) return '';
    const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 4096;
    return clean.slice(0, limit).trim();
}

let allowLocalDocuments = false;

const ALLOWED_LOCAL_DOCUMENT_EXTENSIONS = new Set([
    '.html',
    '.htm',
    '.xhtml',
    '.txt',
    '.svg',
    '.pdf'
]);

const FORBIDDEN_SYSTEM_PATHS = [
    '/etc',
    '/proc',
    '/sys',
    '/dev',
    '/boot',
    '/root',
    '/bin',
    '/sbin',
    '/lib',
    '/lib64',
    '/run',
    '/var/run',
    '/var/log',
    '/var/lib',
    '/lost+found'
];

const FORBIDDEN_USR_PATHS = [
    '/usr/bin',
    '/usr/sbin',
    '/usr/lib',
    '/usr/libexec',
    '/usr/local/bin',
    '/usr/local/sbin'
];

const FORBIDDEN_CREDENTIAL_SEGMENTS = new Set([
    '.ssh',
    '.gnupg',
    '.gpg',
    '.aws',
    '.azure',
    '.kube',
    '.docker',
    '.password-store',
    '.pki',
    '.git',
    'keyrings'
]);

const MAX_LOCAL_DOCUMENT_SIZE = 100 * 1024 * 1024;

function setAllowLocalDocuments(enabled) {
    allowLocalDocuments = enabled === true;
}

function getAllowLocalDocuments() {
    return allowLocalDocuments;
}

function validateLocalDocumentPath(inputPath) {
    if (!inputPath || typeof inputPath !== 'string' || inputPath.length === 0 || inputPath.length > 4096) {
        return { allowed: false, reason: 'invalid_input' };
    }
    if (inputPath.includes('\0') || inputPath.includes('%00')) {
        return { allowed: false, reason: 'null_byte' };
    }

    let filePath = inputPath.trim();
    if (/^file:\/\//i.test(filePath)) {
        try {
            filePath = new URL(filePath).pathname;
        } catch (_) {
            filePath = filePath.replace(/^file:\/\//i, '');
        }
    }
    filePath = filePath.replace(/\\/g, '/');

    // Decode URL encoding iteratively to neutralise multi-level percent encoding
    let prevPath = '';
    let decodeAttempts = 0;
    while (filePath !== prevPath && decodeAttempts < 3) {
        prevPath = filePath;
        try {
            filePath = decodeURIComponent(filePath);
        } catch (_) {
            break;
        }
        decodeAttempts++;
    }

    // Extension validation
    const cleanPath = filePath.split('?')[0].split('#')[0];
    const ext = path.extname(cleanPath).toLowerCase();
    if (!ALLOWED_LOCAL_DOCUMENT_EXTENSIONS.has(ext)) {
        return { allowed: false, reason: 'unsupported_extension' };
    }

    // Path resolution and symlink canonicalisation
    let resolvedPath = path.resolve(cleanPath);
    if (fs.existsSync(resolvedPath)) {
        try {
            resolvedPath = fs.realpathSync(resolvedPath);
        } catch (_) {
            return { allowed: false, reason: 'unresolvable_path' };
        }

        try {
            const stats = fs.statSync(resolvedPath);
            if (!stats.isFile()) {
                return { allowed: false, reason: 'not_a_file' };
            }
            if (stats.size > MAX_LOCAL_DOCUMENT_SIZE) {
                return { allowed: false, reason: 'file_too_large' };
            }
            if (stats.size > 0) {
                let fd;
                try {
                    fd = fs.openSync(resolvedPath, 'r');
                    const buf = Buffer.alloc(4);
                    const bytesRead = fs.readSync(fd, buf, 0, 4, 0);
                    if (bytesRead >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
                        return { allowed: false, reason: 'executable_binary' };
                    }
                    if (bytesRead >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) {
                        return { allowed: false, reason: 'executable_binary' };
                    }
                } finally {
                    if (fd !== undefined) fs.closeSync(fd);
                }
            }
        } catch (_) {
            return { allowed: false, reason: 'stat_failed' };
        }
    }

    // Reject hidden files
    const basename = path.basename(resolvedPath);
    if (basename.startsWith('.')) {
        return { allowed: false, reason: 'hidden_file' };
    }

    // Reject forbidden system root paths
    for (const sysPrefix of FORBIDDEN_SYSTEM_PATHS) {
        if (resolvedPath === sysPrefix || resolvedPath.startsWith(sysPrefix + path.sep)) {
            return { allowed: false, reason: 'forbidden_system_path' };
        }
    }

    // Reject forbidden executable directories under /usr
    for (const usrPrefix of FORBIDDEN_USR_PATHS) {
        if (resolvedPath === usrPrefix || resolvedPath.startsWith(usrPrefix + path.sep)) {
            return { allowed: false, reason: 'forbidden_system_path' };
        }
    }

    // Reject sensitive credential and configuration segments
    const normalised = path.normalize(resolvedPath);
    const segments = normalised.split(path.sep).filter(Boolean);
    for (const seg of segments) {
        if (FORBIDDEN_CREDENTIAL_SEGMENTS.has(seg.toLowerCase())) {
            return { allowed: false, reason: 'forbidden_credential_store' };
        }
    }

    // Reject browser configuration and storage directories across any user profile
    for (let i = 0; i < segments.length - 1; i++) {
        if (segments[i] === '.config') {
            const nextSeg = segments[i + 1].toLowerCase();
            if (['mise-browser', 'google-chrome', 'chromium', 'bravesoftware', 'librewolf'].includes(nextSeg)) {
                return { allowed: false, reason: 'forbidden_browser_config' };
            }
        }
        if (segments[i] === '.local' && segments[i + 1] === 'share' && i + 2 < segments.length && segments[i + 2] === 'keyrings') {
            return { allowed: false, reason: 'forbidden_credential_store' };
        }
    }
    if (segments.some(s => s.toLowerCase() === '.mozilla')) {
        return { allowed: false, reason: 'forbidden_browser_store' };
    }

    try {
        const home = process.env.HOME || process.env.USERPROFILE || '';
        if (home) {
            const browserConfig = path.join(home, '.config', 'mise-browser');
            if (resolvedPath === browserConfig || resolvedPath.startsWith(browserConfig + path.sep)) {
                return { allowed: false, reason: 'forbidden_browser_config' };
            }
        }
    } catch (_) {}

    return { allowed: true, reason: '', resolvedPath };
}

function isAllowedLocalDocumentUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const cleanLower = url.trim().toLowerCase();
    if (!cleanLower.startsWith('file:') && !url.trim().startsWith('/')) return false;

    // PDFs are permissible local documents via built-in PDF viewer
    if (isPdfExtension(url)) {
        const val = validateLocalDocumentPath(url);
        return val.allowed;
    }

    if (!allowLocalDocuments) return false;
    const val = validateLocalDocumentPath(url);
    return val.allowed;
}

let allowLocalCertificates = true;
let trustedCertificates = new Set();

function isLocalOrPrivateHost(hostname) {
    if (!hostname || typeof hostname !== 'string') return false;
    const cleanHost = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');

    if (cleanHost === 'localhost' || cleanHost === '127.0.0.1' || cleanHost === '::1') {
        return true;
    }

    const localSuffixes = ['.local', '.lan', '.home.arpa', '.internal', '.localhost'];
    for (const suffix of localSuffixes) {
        if (cleanHost.endsWith(suffix)) {
            return true;
        }
    }

    if (net.isIPv4(cleanHost)) {
        const parts = cleanHost.split('.').map(Number);
        if (parts.length !== 4 || parts.some(n => isNaN(n) || n < 0 || n > 255)) {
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

        // Link local 169.254.0.0/16
        if (parts[0] === 169 && parts[1] === 254) return true;

        return false;
    }

    if (net.isIPv6(cleanHost)) {
        // Unique Local Address fc00::/7
        if (/^f[cd][0-9a-f]{2}:/i.test(cleanHost)) return true;

        // Link local fe80::/10
        if (/^fe[89ab][0-9a-f]:/i.test(cleanHost)) return true;

        // IPv4 mapped loopback or private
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

function setAllowLocalCertificates(enabled) {
    allowLocalCertificates = enabled !== false;
}

function getAllowLocalCertificates() {
    return allowLocalCertificates;
}

function setTrustedCertificates(certList) {
    trustedCertificates = new Set(
        Array.isArray(certList)
            ? certList.map(h => String(h || '').trim().toLowerCase()).filter(Boolean)
            : []
    );
}

function getTrustedCertificates() {
    return Array.from(trustedCertificates);
}

function addTrustedCertificate(host) {
    if (!host || typeof host !== 'string') return false;
    const clean = host.trim().toLowerCase();
    if (clean) {
        trustedCertificates.add(clean);
        return true;
    }
    return false;
}

function removeTrustedCertificate(host) {
    if (!host || typeof host !== 'string') return false;
    const clean = host.trim().toLowerCase();
    return trustedCertificates.delete(clean);
}

function isCertificateAllowed(urlString, context = {}) {
    if (!urlString || typeof urlString !== 'string') return false;
    try {
        const parsed = new URL(urlString);
        const host = parsed.host.toLowerCase();
        const hostname = parsed.hostname.toLowerCase();

        if (trustedCertificates.has(host) || trustedCertificates.has(hostname)) {
            const isMainFrame = !!context.isMainFrame;
            const topLevelUrl = context.topLevelUrl || '';
            if (isMainFrame || !topLevelUrl) {
                return true;
            }
            try {
                const topParsed = new URL(topLevelUrl);
                if (topParsed.host.toLowerCase() === host || topParsed.hostname.toLowerCase() === hostname) {
                    return true;
                }
            } catch (_) {}
            return false;
        }

        if (allowLocalCertificates && isLocalOrPrivateHost(hostname)) {
            // Guard against public websites attempting to scan or interact with private network endpoints
            // A local certificate error is only bypassed for top-level user tab navigations (isMainFrame),
            // or when the calling webContents is already running on a local or private origin.
            const isMainFrame = !!context.isMainFrame;
            const topLevelUrl = context.topLevelUrl || '';
            let isTopLevelLocal = false;
            if (topLevelUrl) {
                try {
                    const topHost = new URL(topLevelUrl).hostname;
                    isTopLevelLocal = isLocalOrPrivateHost(topHost);
                } catch (_) {}
            }

            if (isMainFrame || isTopLevelLocal || !topLevelUrl) {
                return true;
            }

            // Cross-origin request from an untrusted public web page into local network: block certificate bypass
            return false;
        }
    } catch (_) {
        return false;
    }
    return false;
}

module.exports = {
    isValidPartitionName,
    isPrivateSession,
    registerPrivateSession,
    decidePermission,
    hardenSession,
    hardenWebviewPreferences,
    prepareWebviewAttach,
    setTrustedDomains,
    normalizeTrustedDomains,
    isTrustedDomain,
    isUserTrustedDomain,
    isGoogleInfraHost,
    isPermissionTrustedRequest,
    applySpellcheckerLanguage,
    sanitiseOutgoingReferer,
    applyWebRTCPolicy,
    clearGoogleAuthCookies,
    clearDomainSiteData,
    clearWorkspaceSiteData,
    setGoogleSignInUserAgent,
    getGoogleSignInUserAgent,
    isGoogleSignInRequest,
    attachNetworkHandlers,
    mintPdfViewerUrl,
    validatePdfAccess,
    isSafeTabUrl,
    sanitiseTerminalCommand,
    reloadAdblocker,
    initialiseAdblocker,
    getFilterStatus,
    getFilterRuleCount,
    getFilterCachePath,
    isLocalOrPrivateHost,
    setAllowLocalCertificates,
    getAllowLocalCertificates,
    setTrustedCertificates,
    getTrustedCertificates,
    addTrustedCertificate,
    removeTrustedCertificate,
    isCertificateAllowed,
    setAllowLocalDocuments,
    getAllowLocalDocuments,
    validateLocalDocumentPath,
    isAllowedLocalDocumentUrl,
    ALLOWED_LOCAL_DOCUMENT_EXTENSIONS,
    isCandidateImageUrl,
    extractWrappedMediaUrl,
    buildErrorPageUrl
};
