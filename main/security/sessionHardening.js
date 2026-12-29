// main/security/sessionHardening.js
// Session hardening, webview attachment guards, cookie/site wiping, and input sanitisation

const path = require('node:path');
const { session } = require('electron');
const { isPrivateSession } = require('../sessionUtils');
const { isTrustedDomain } = require('./trustedDomains');
const { isAllowedLocalDocumentUrl } = require('./localDocuments');
const { fileUrlToFsPath, isPathInsideDir } = require('../urlUtils');

const ALLOWED_ASSETS_DIR = path.resolve(__dirname, '..', '..', 'assets');
const HTTP_URL_FILTER = { urls: ['http://*/*', 'https://*/*'] };
const {
    ACCEPT_LANGUAGE_HEADER,
    IMAGE_ACCEPT_HEADER,
    getStandardisedUaHeaders,
    getRawGoogleSignInUserAgent,
    isGoogleSignInRequest,
    sanitiseOutgoingReferer,
    isCandidateImageUrl
} = require('./requestHeaders');
const { attachNetworkHandlers, initialiseAdblocker } = require('./adblocker');
const { attachSessionCertificateObserver } = require('../certificateInspector');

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

function applyWebRTCPolicy(targetSession, policy = 'default_public_interface_only', options = {}) {
    if (!targetSession || typeof targetSession.setWebRTCIPHandlingPolicy !== 'function') return;
    let effectivePolicy = policy;
    if (options && options.forceProxySafe === true) {
        if (effectivePolicy !== 'disable_non_proxied_udp' && effectivePolicy !== 'disabled') {
            effectivePolicy = 'disable_non_proxied_udp';
        }
    }
    const sessionPolicy = effectivePolicy === 'disable_non_proxied_udp'
        ? 'disable_non_proxied_udp'
        : (effectivePolicy === 'default' || effectivePolicy === 'default_public_and_private_interfaces')
            ? effectivePolicy
            : (effectivePolicy === 'disabled' ? 'disable_non_proxied_udp' : 'default_public_interface_only');

    try {
        targetSession.setWebRTCIPHandlingPolicy(sessionPolicy);
    } catch (err) {
        console.error('Failed to configure WebRTC IP handling policy:', err);
    }
}

function hardenSession(targetSession, spellLang = 'en-GB', webrtcPolicy = 'default_public_interface_only', filterLists = null, options = {}) {
    applySpellcheckerLanguage(targetSession, spellLang);
    initialiseAdblocker(targetSession, filterLists);

    // Apply WebRTC IP handling policy
    applyWebRTCPolicy(targetSession, webrtcPolicy, options);

    attachSessionCertificateObserver(targetSession);
    attachNetworkHandlers(targetSession);

    if (targetSession.webRequest && typeof targetSession.webRequest.onBeforeSendHeaders === 'function') {
        targetSession.webRequest.onBeforeSendHeaders(HTTP_URL_FILTER, (details, callback) => {
            let parsedUrl = null;
            let hostname = '';
            try {
                parsedUrl = new URL(details.url);
                hostname = parsedUrl.hostname;
            } catch (e) {}

            const signInUa = getRawGoogleSignInUserAgent();
            if (signInUa && isGoogleSignInRequest(details, parsedUrl)) {
                const headers = details.requestHeaders || {};
                headers['User-Agent'] = signInUa;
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
                if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                    // Permitted remote web origin
                } else if (parsed.protocol === 'file:') {
                    const targetFilePath = fileUrlToFsPath(src);
                    const isBundledAsset = Boolean(targetFilePath && isPathInsideDir(targetFilePath, ALLOWED_ASSETS_DIR));
                    if (!isBundledAsset && !isAllowedLocalDocumentUrl(src)) {
                        return { allowed: false, reason: 'src' };
                    }
                } else {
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

module.exports = {
    applySpellcheckerLanguage,
    applyWebRTCPolicy,
    hardenSession,
    hardenWebviewPreferences,
    isValidPartitionName,
    prepareWebviewAttach,
    clearGoogleAuthCookies,
    clearDomainSiteData,
    clearWorkspaceSiteData,
    isSafeTabUrl,
    sanitiseTerminalCommand
};
