// main/security/adblocker.js
// Network adblocker lifecycle, disk caching, Threat Shield gating, and webRequest multiplexing

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { app, ipcMain, webContents } = require('electron');

let adblockerElectronModule = null;
function getAdblockerElectron() {
    if (!adblockerElectronModule) {
        adblockerElectronModule = require('@ghostery/adblocker-electron');
    }
    return adblockerElectronModule;
}
const { atomicWriteFile } = require('../atomicFile');
const { getTrustedDomains, isUserTrustedDomain, onTrustedDomainsChange } = require('./trustedDomains');
const { hasBlockedDomains, isBlockedDomain, normalizeHostname } = require('./blockedDomains');
const { GOOGLE_GLIF_URL_RE, extractWrappedMediaUrl, isTrustedPageRequest } = require('./requestHeaders');
const { PDF_VIEWER_PREFIX, mintPdfViewerUrl } = require('./pdfBridge');
const { maybeCleanNavigationUrl } = require('./urlTracking');
const { fsPathToFileUrl } = require('../urlUtils');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const ERROR_PAGE_PATH = path.join(ROOT_DIR, 'assets', 'error.html');

let threatShieldModule;
const getThreatShield = () => (threatShieldModule ??= require(path.join(ROOT_DIR, 'main', 'threatShield.js')).threatShield);

let blockerInstance = null;
let blockerInitialisation = null;
let ipcInitialized = false;
let appliedExceptionFilters = [];

// Define a permanent location for the compiled adblocker cache file
const userDataDir = (app && typeof app.getPath === 'function')
    ? app.getPath('userData')
    : path.join(os.tmpdir(), 'mise-browser');
const CACHE_PATH = path.join(userDataDir, 'adblock_cache.bin');

const attachedSessions = new Set();
let currentFilterLists = null;
const FILTER_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let inFlightReload = null;

// Known IPC channels registered internally by @ghostery/adblocker-electron
const GHOSTERY_IPC_CHANNELS = [
    '@ghostery/adblocker/inject-cosmetic-filters',
    '@ghostery/adblocker/is-mutation-observer-enabled',
    '@ghostery/adblocker/cosmetic-filters'
];

const BLOCK_AND_HTTP_URL_FILTER = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };
const HEADERS_FRAME_FILTER = { urls: ['http://*/*', 'https://*/*'], types: ['mainFrame', 'subFrame'] };

function getFilterCachePath(recipeUrls) {
    if (!recipeUrls) return CACHE_PATH;
    try {
        const { adsAndTrackingLists } = getAdblockerElectron();
        if (recipeUrls === adsAndTrackingLists) return CACHE_PATH;
    } catch (_) {}
    const sorted = Array.from(recipeUrls).sort().join('\n');
    const hash = crypto.createHash('sha256').update(sorted).digest('hex').slice(0, 16);
    return path.join(userDataDir, `adblock_cache_${hash}.bin`);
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

async function applyTrustedDomainExceptions(targetBlocker = blockerInstance) {
    if (!targetBlocker || typeof targetBlocker.updateFromDiff !== 'function') return;
    const newFilters = buildExceptionFilters(getTrustedDomains());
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

onTrustedDomainsChange(() => {
    applyTrustedDomainExceptions();
});

function applyDefaultExceptions(blocker) {
    if (!blocker || typeof blocker.updateFromDiff !== 'function') return;
    try {
        // Keep Ghostery scriptlets disabled on YouTube (they break SPA thumbnail-click video loading)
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

function disableMutationObserver(blocker) {
    if (blocker && blocker.config) {
        blocker.config.enableMutationObserver = false;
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
        const { ElectronBlocker } = getAdblockerElectron();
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

function buildErrorPageUrl(targetUrl, errorCode, errorDesc) {
    const query = new URLSearchParams({
        url: String(targetUrl || ''),
        code: String(errorCode || ''),
        desc: String(errorDesc || '')
    });
    return `${fsPathToFileUrl(ERROR_PAGE_PATH)}?${query.toString()}`;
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

    targetSession.webRequest.onBeforeRequest(BLOCK_AND_HTTP_URL_FILTER, (details, callback) => {
        const url = details.url || '';

        if (hasBlockedDomains() && url) {
            let blockedHost = '';
            try {
                blockedHost = normalizeHostname(new URL(url).hostname);
            } catch (_) {}
            if (blockedHost && isBlockedDomain(blockedHost)) {
                callback({ cancel: true });
                if (details.resourceType === 'main_frame' || details.resourceType === 'mainFrame') {
                    const targetWc = resolveRequestWebContents(details);
                    const hostWc = targetWc && targetWc.hostWebContents ? targetWc.hostWebContents : null;
                    if (hostWc && typeof hostWc.send === 'function' && (typeof hostWc.isDestroyed !== 'function' || !hostWc.isDestroyed())) {
                        hostWc.send('blocked-domain-intercepted', { host: blockedHost, url });
                    }
                }
                return;
            }
        }

        if (url.startsWith('ws://') || url.startsWith('wss://')) {
            return callback({});
        }
        let parsedRequest = null;
        const getParsedRequest = () => {
            if (parsedRequest === null) {
                try {
                    const { fromElectronDetails } = getAdblockerElectron();
                    parsedRequest = typeof fromElectronDetails === 'function' ? fromElectronDetails(details) : undefined;
                } catch (_) {
                    parsedRequest = undefined;
                }
            }
            return parsedRequest || null;
        };

        // Threat shield runs before Google rewrites and trusted-page bypass
        // (handlers attach once adblocker initialisation resolves).
        if (getThreatShield().shouldBlock(details, { isTrustedHost: isUserTrustedDomain, getRequest: getParsedRequest })) {
            callback({ cancel: true });
            const targetWc = resolveRequestWebContents(details);
            if (details.resourceType === 'main_frame' || details.resourceType === 'mainFrame') {
                if (targetWc && (typeof targetWc.isDestroyed !== 'function' || !targetWc.isDestroyed())) {
                    const errorPageUrl = buildErrorPageUrl(url, -20, 'ERR_BLOCKED_BY_CLIENT');
                    setImmediate(() => {
                        if (typeof targetWc.isDestroyed === 'function' && targetWc.isDestroyed()) return;
                        const cur = typeof targetWc.getURL === 'function' ? (targetWc.getURL() || '') : '';
                        if (cur.startsWith('file:') && cur.includes('error.html')) return;
                        Promise.resolve(targetWc.loadURL(errorPageUrl)).catch(() => {});
                    });
                }
            } else {
                const hostWc = targetWc && targetWc.hostWebContents ? targetWc.hostWebContents : null;
                if (hostWc && typeof hostWc.send === 'function' && (typeof hostWc.isDestroyed !== 'function' || !hostWc.isDestroyed())) {
                    let blockedHost = '';
                    try {
                        const reqHost = getParsedRequest()?.hostname;
                        blockedHost = String(reqHost || new URL(url).hostname || '').toLowerCase().slice(0, 253);
                    } catch (_) {}
                    const wcId = typeof targetWc.id === 'number' ? targetWc.id : details.webContentsId;
                    if (typeof wcId === 'number') {
                        hostWc.send('threat-shield-subresource-blocked', {
                            webContentsId: wcId,
                            host: blockedHost,
                            resourceType: String(details.resourceType || 'other')
                        });
                    }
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
        const cleanedUrl = maybeCleanNavigationUrl(details);
        if (cleanedUrl && cleanedUrl !== url) {
            return callback({ redirectURL: cleanedUrl });
        }
        if (blockingEnabled()) {
            const req = getParsedRequest();
            if (req && typeof blockerInstance.match === 'function') {
                if (blockerInstance.config?.guessRequestTypeFromUrl === true && req.type === 'other' && typeof req.guessTypeOfRequest === 'function') {
                    req.guessTypeOfRequest();
                }
                if (typeof req.isMainFrame === 'function' && req.isMainFrame()) {
                    return callback({});
                }
                const { redirect, match } = blockerInstance.match(req);
                if (redirect) {
                    return callback({ redirectURL: redirect.dataUrl });
                }
                if (match) {
                    return callback({ cancel: true });
                }
                return callback({});
            }
            return blockerInstance.onBeforeRequest(details, callback);
        }
        callback({});
    });

    targetSession.webRequest.onHeadersReceived(HEADERS_FRAME_FILTER, (details, callback) => {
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
        if (isTrustedPageRequest(details)) return callback({});
        if (blockingEnabled()) return blockerInstance.onHeadersReceived(details, callback);
        callback({});
    });
}

// Sessions start together on startup. Share the pending engine build so
// they cannot download, deserialise, and retain separate copies of the filter set.
function getAdblocker(filterLists) {
    if (filterLists !== undefined) {
        currentFilterLists = filterLists;
    }
    if (!blockerInitialisation) {
        blockerInitialisation = (async () => {
            const buildFn = require(path.join(ROOT_DIR, 'adblocker-build'));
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
                        await atomicWriteFile(cachePath, built.cacheBytes, { fsModule: fs });
                    } catch (writeErr) {
                        console.warn('Failed to persist adblocker cache:', writeErr);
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

function clearGhosteryIpcHandlers() {
    GHOSTERY_IPC_CHANNELS.forEach(channel => {
        try { ipcMain.removeHandler(channel); } catch (e) {}
    });
}

function enableBlockerForSession(blocker, targetSession) {
    const alreadyEnabled = typeof blocker.isBlockingEnabled === 'function' && blocker.isBlockingEnabled(targetSession);
    if (!alreadyEnabled) {
        if (ipcInitialized) {
            clearGhosteryIpcHandlers();
        }
        blocker.enableBlockingInSession(targetSession);
        ipcInitialized = true;
    }
    attachNetworkHandlers(targetSession);
}

async function initialiseAdblocker(targetSession, filterLists = null) {
    if (targetSession) {
        attachedSessions.add(targetSession);
    }
    if (!await getAdblocker(filterLists)) return;

    try {
        enableBlockerForSession(blockerInstance, targetSession);
    } catch (err) {
        console.error('Failed to attach network filters to session:', err);
    }
}

async function reloadAdblocker(filterLists, extraSessions = [], { forceRefresh = false } = {}) {
    currentFilterLists = filterLists;

    const buildFn = require(path.join(ROOT_DIR, 'adblocker-build'));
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
                await atomicWriteFile(cachePath, built.cacheBytes, { fsModule: fs });
            } catch (writeErr) {
                console.warn('Failed to persist filter cache:', writeErr);
            }
        }

        disableMutationObserver(newBlocker);
        applyDefaultExceptions(newBlocker);
        await applyTrustedDomainExceptions(newBlocker);

        const previousBlocker = blockerInstance;
        const sessionsToUpdate = new Set(attachedSessions);
        if (Array.isArray(extraSessions)) {
            extraSessions.forEach(s => s && sessionsToUpdate.add(s));
        }

        const liveSessions = [];
        for (const targetSession of sessionsToUpdate) {
            if (!targetSession || (typeof targetSession.isDestroyed === 'function' && targetSession.isDestroyed())) {
                attachedSessions.delete(targetSession);
                continue;
            }
            if (previousBlocker && typeof previousBlocker.disableBlockingInSession === 'function') {
                const wasEnabled = typeof previousBlocker.isBlockingEnabled !== 'function' || previousBlocker.isBlockingEnabled(targetSession);
                if (wasEnabled) {
                    try {
                        previousBlocker.disableBlockingInSession(targetSession);
                    } catch (_) {}
                }
            }
            liveSessions.push(targetSession);
        }

        clearGhosteryIpcHandlers();
        ipcInitialized = false;

        blockerInstance = newBlocker;
        blockerInitialisation = Promise.resolve(newBlocker);

        for (const targetSession of liveSessions) {
            try {
                enableBlockerForSession(blockerInstance, targetSession);
                attachedSessions.add(targetSession);
            } catch (sessErr) {
                console.error('Failed to attach recompiled filter list to session:', sessErr);
            }
        }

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

module.exports = {
    attachNetworkHandlers,
    buildErrorPageUrl,
    getFilterCachePath,
    getFilterRuleCount,
    getFilterStatus,
    initialiseAdblocker,
    reloadAdblocker
};
