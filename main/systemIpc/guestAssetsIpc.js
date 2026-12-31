const path = require('node:path');
const fs = require('node:fs');
const { session, nativeImage } = require('electron');
const security = require('../../security');
const keybinds = require('../../keybinds');
const config = require('../config');
const { isPrivateSession } = require('../sessionUtils');
const { fsPathToFileUrl } = require('../urlUtils');
const { readResponseBufferWithLimit } = require('./streamUtils');
const { isYouTubeHost, buildYouTubeAdGuardScript } = require('../security/youtubeAdGuard');
const { fetchSponsorSegments } = require('../security/sponsorBlock');

const appDir = path.resolve(__dirname, '..', '..');

const WEBVIEW_PRELOAD_PATH = path.join(appDir, 'webview-preload.js');
const PDF_VIEWER_URL = fsPathToFileUrl(path.join(appDir, 'assets', 'pdfjs', 'viewer.html'));
const WHATS_NEW_URL = fsPathToFileUrl(path.join(appDir, 'assets', 'whats-new.html'));
const WELCOME_URL = fsPathToFileUrl(path.join(appDir, 'assets', 'welcome.html'));
const NEW_TAB_URL = fsPathToFileUrl(path.join(appDir, 'assets', 'newtab.html'));
const ERROR_PAGE_URL = fsPathToFileUrl(path.join(appDir, 'assets', 'error.html'));

let cachedReaderDistillerCode = null;
let cachedHinterCode = null;

const MAX_FAVICON_FETCH_BYTES = 256 * 1024;
const MAX_FAVICON_RAW_BYTES = 64 * 1024;
const MAX_FAVICON_DATA_URI_LENGTH = 96 * 1024;
const FAVICON_FETCH_TIMEOUT_MS = 5000;
const FAVICON_CACHE_MAX_ENTRIES = 200;

const ALLOWED_FAVICON_MIMES = new Set([
    'image/png',
    'image/x-icon',
    'image/vnd.microsoft.icon',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/bmp',
    'image/avif'
]);

const FAVICON_MIME_ALIASES = new Map([
    ['image/jpg', 'image/jpeg'],
    ['image/ico', 'image/x-icon'],
    ['image/icon', 'image/x-icon'],
    ['application/ico', 'image/x-icon']
]);

const partitionFaviconCache = new Map();
const inFlightFaviconFetches = new Map();

function resetFaviconCache() {
    partitionFaviconCache.clear();
    inFlightFaviconFetches.clear();
}

function sniffRasterFaviconMime(buf) {
    if (!buf || buf.byteLength < 4) return null;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return 'image/x-icon';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
    if (
        buf.byteLength >= 12 &&
        buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
        buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
        return 'image/webp';
    }
    if (
        buf.byteLength >= 12 &&
        buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70 &&
        buf[8] === 0x61 && buf[9] === 0x76 && buf[10] === 0x69 && (buf[11] === 0x66 || buf[11] === 0x73)
    ) {
        return 'image/avif';
    }
    return null;
}

function getCachedPartitionFavicon(key) {
    if (!partitionFaviconCache.has(key)) return undefined;
    const val = partitionFaviconCache.get(key);
    partitionFaviconCache.delete(key);
    partitionFaviconCache.set(key, val);
    return val;
}

function setCachedPartitionFavicon(key, dataUri) {
    if (partitionFaviconCache.has(key)) {
        partitionFaviconCache.delete(key);
    } else if (partitionFaviconCache.size >= FAVICON_CACHE_MAX_ENTRIES) {
        const oldest = partitionFaviconCache.keys().next().value;
        if (oldest !== undefined) partitionFaviconCache.delete(oldest);
    }
    partitionFaviconCache.set(key, dataUri);
}

async function performPartitionFaviconFetch(currentUrl, partitionName, cacheKey) {
    let targetSession = null;
    try {
        targetSession = session.fromPartition(partitionName);
    } catch (_) {
        return null;
    }
    if (!targetSession || isPrivateSession(targetSession, session) || typeof targetSession.fetch !== 'function') {
        return null;
    }

    const initialIsPrivate = security.isLocalOrPrivateHost(new URL(currentUrl).hostname);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FAVICON_FETCH_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();

    try {
        let response = null;
        for (let hop = 0; hop <= 3; hop += 1) {
            response = await targetSession.fetch(currentUrl, {
                credentials: 'include',
                redirect: 'manual',
                headers: {
                    Accept: 'image/png,image/webp,image/x-icon,image/*;q=0.8,*/*;q=0.5'
                },
                signal: controller.signal
            });
            if (response && response.status >= 300 && response.status < 400) {
                const loc = response.headers?.get?.('location');
                if (!loc || hop === 3) return null;
                let nextParsed;
                try {
                    nextParsed = new URL(loc, currentUrl);
                } catch (_) {
                    return null;
                }
                if (nextParsed.protocol !== 'http:' && nextParsed.protocol !== 'https:') return null;
                if (nextParsed.username || nextParsed.password) return null;
                if (currentUrl.startsWith('https://') && nextParsed.protocol === 'http:') return null;
                if (!initialIsPrivate && security.isLocalOrPrivateHost(nextParsed.hostname)) return null;
                currentUrl = nextParsed.toString();
                continue;
            }
            break;
        }
        if (!response || !response.ok) return null;

        const rawMime = (response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
        if (rawMime && (rawMime.includes('svg') || rawMime.includes('html') || rawMime.includes('xml') || rawMime.includes('javascript'))) {
            return null;
        }

        const buf = await readResponseBufferWithLimit(response, MAX_FAVICON_FETCH_BYTES, 'Favicon payload');
        if (!buf || buf.byteLength === 0 || buf.byteLength > MAX_FAVICON_FETCH_BYTES) return null;

        const mappedMime = FAVICON_MIME_ALIASES.get(rawMime) || rawMime;
        const sniffedMime = sniffRasterFaviconMime(buf);
        let mime = ALLOWED_FAVICON_MIMES.has(mappedMime) ? mappedMime : null;
        if (!mime && (!rawMime || rawMime === 'application/octet-stream' || rawMime === 'text/plain' || rawMime === 'binary/octet-stream')) {
            mime = sniffedMime;
        }

        let finalBuf = buf;
        let decodedRaster = false;
        if (nativeImage && typeof nativeImage.createFromBuffer === 'function') {
            try {
                const img = nativeImage.createFromBuffer(buf);
                if (img && typeof img.isEmpty === 'function' && !img.isEmpty()) {
                    decodedRaster = true;
                    const size = typeof img.getSize === 'function' ? img.getSize() : { width: 0, height: 0 };
                    const resized = (size.width > 32 || size.height > 32)
                        ? img.resize({ width: 32, height: 32, quality: 'good' })
                        : img;
                    const pngBuf = typeof resized.toPNG === 'function' ? resized.toPNG() : null;
                    if (pngBuf && pngBuf.byteLength > 0 && (pngBuf.byteLength < buf.byteLength || buf.byteLength > MAX_FAVICON_RAW_BYTES)) {
                        finalBuf = pngBuf;
                        mime = 'image/png';
                    }
                }
            } catch (_) {}
        }

        // Require verified raster magic bytes or a successful nativeImage decode to block MIME-spoofed payloads
        if (!decodedRaster && !sniffedMime) {
            return null;
        }
        if (!mime && decodedRaster) {
            mime = sniffRasterFaviconMime(finalBuf) || 'image/png';
        }
        if (!mime || !ALLOWED_FAVICON_MIMES.has(mime)) return null;
        if (!finalBuf || finalBuf.byteLength === 0 || finalBuf.byteLength > MAX_FAVICON_RAW_BYTES) return null;

        const dataUri = `data:${mime};base64,${finalBuf.toString('base64')}`;
        if (dataUri.length > MAX_FAVICON_DATA_URI_LENGTH) return null;
        setCachedPartitionFavicon(cacheKey, dataUri);
        return dataUri;
    } catch (_) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function fetchPartitionFavicon(rawUrl, partitionName) {
    if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) return null;
    if (typeof partitionName !== 'string' || !partitionName || partitionName === 'MisePrivateProfile') return null;
    if (!security.isValidPartitionName(partitionName)) return null;

    let currentUrl;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (parsed.username || parsed.password) return null;
        currentUrl = parsed.toString();
    } catch (_) {
        return null;
    }

    const cacheKey = `${partitionName}|${currentUrl}`;
    const cached = getCachedPartitionFavicon(cacheKey);
    if (cached !== undefined) return cached;

    if (inFlightFaviconFetches.has(cacheKey)) {
        return inFlightFaviconFetches.get(cacheKey);
    }

    const promise = performPartitionFaviconFetch(currentUrl, partitionName, cacheKey).finally(() => {
        inFlightFaviconFetches.delete(cacheKey);
    });
    inFlightFaviconFetches.set(cacheKey, promise);
    return promise;
}

function registerGuestAssetsIpc(ipcMain) {
    ipcMain.on('get-webview-preload-path', (event) => {
        event.returnValue = WEBVIEW_PRELOAD_PATH;
    });

    ipcMain.on('get-pdf-viewer-path', (event) => {
        event.returnValue = PDF_VIEWER_URL;
    });

    ipcMain.on('get-pdf-viewer-url', (event, targetUrl) => {
        event.returnValue = security.mintPdfViewerUrl(targetUrl);
    });

    ipcMain.on('get-whats-new-path', (event) => {
        event.returnValue = WHATS_NEW_URL;
    });

    ipcMain.on('get-welcome-path', (event) => {
        event.returnValue = WELCOME_URL;
    });

    ipcMain.on('get-new-tab-url', (event) => {
        event.returnValue = NEW_TAB_URL;
    });

    ipcMain.on('get-error-page-path', (event) => {
        event.returnValue = ERROR_PAGE_URL;
    });

    ipcMain.on('get-error-page-url', (event, targetUrl, errorCode, errorDesc) => {
        event.returnValue = security.buildErrorPageUrl(targetUrl, errorCode, errorDesc);
    });

    ipcMain.on('get-guest-bootstrap-config', (event, payload) => {
        const protocol = payload && typeof payload.protocol === 'string' ? payload.protocol : '';
        const rawHost = payload && typeof payload.hostname === 'string' && payload.hostname.length <= 255
            ? payload.hostname
            : '';
        const cleanHost = rawHost.toLowerCase().trim().replace(/\.$/, '');
        if (protocol === 'file:') {
            event.returnValue = {
                isTrusted: true,
                webrtcPolicy: 'default_public_interface_only',
                googleSignInUserAgent: '',
                sentinelSocialGuard: false,
                youtubeAdGuardScript: '',
                sponsorBlockEnabled: false,
                pdfViewerPath: PDF_VIEWER_URL,
                errorPagePath: ERROR_PAGE_URL,
                newTabUrl: NEW_TAB_URL,
                vimKeybinds: keybinds.getCompiledVimKeybinds()
            };
            return;
        }
        const isTrusted = security.isTrustedDomain(cleanHost);
        const isYouTube = isYouTubeHost(cleanHost);
        const senderSession = event.sender ? event.sender.session : null;
        const senderIsPrivate = isPrivateSession(senderSession, session);
        let webrtcPolicy = 'default_public_interface_only';
        let sentinelSocialGuard = false;
        let youtubeAdGuardScript = '';
        let sponsorBlockEnabled = false;
        let cfg = null;
        if (!isTrusted) {
            cfg = config.loadBrowserConfig();
            webrtcPolicy = cfg.webrtc_policy || 'default_public_interface_only';
            sentinelSocialGuard = Boolean(cfg && cfg.sentinel_enabled === true && cfg.sentinel_social_guard === true);
        }
        if (isYouTube && !security.isUserTrustedDomain(cleanHost)) {
            if (!cfg) cfg = config.loadBrowserConfig();
            if (cfg && cfg.youtube_ad_mitigation === true) {
                youtubeAdGuardScript = buildYouTubeAdGuardScript();
            }
            if (!senderIsPrivate && cfg && cfg.sponsorblock_enabled === true) {
                sponsorBlockEnabled = true;
            }
        }
        const googleSignInUserAgent = cleanHost === 'accounts.google.com'
            ? security.getGoogleSignInUserAgent(cleanHost)
            : '';
        event.returnValue = {
            isTrusted,
            webrtcPolicy,
            googleSignInUserAgent,
            sentinelSocialGuard,
            youtubeAdGuardScript,
            sponsorBlockEnabled,
            pdfViewerPath: '',
            errorPagePath: '',
            newTabUrl: '',
            vimKeybinds: keybinds.getCompiledVimKeybinds()
        };
    });

    ipcMain.handle('sponsorblock:get-segments', async (event, payload) => {
        if (!event || !event.sender) return [];
        const senderSession = event.sender.session || null;
        if (isPrivateSession(senderSession, session)) return [];
        let senderHost = '';
        try {
            const rawUrl = (event.senderFrame && event.senderFrame.url) || event.sender.getURL() || '';
            senderHost = new URL(rawUrl).hostname.toLowerCase().trim().replace(/\.$/, '');
        } catch (_) {
            return [];
        }
        if (!isYouTubeHost(senderHost) || security.isUserTrustedDomain(senderHost)) {
            return [];
        }
        const cfg = config.loadBrowserConfig();
        if (!cfg || cfg.sponsorblock_enabled !== true) {
            return [];
        }
        const videoId = payload && typeof payload.videoId === 'string' ? payload.videoId : '';
        return fetchSponsorSegments(videoId, cfg.sponsorblock_categories);
    });

    ipcMain.handle('get-compiled-vim-keybinds', () => keybinds.getCompiledVimKeybinds());

    ipcMain.handle('read-hinter-code', async () => {
        if (cachedHinterCode) return cachedHinterCode;
        try {
            const hinterPath = path.join(appDir, 'hinter.js');
            cachedHinterCode = await fs.promises.readFile(hinterPath, 'utf8');
            return cachedHinterCode;
        } catch (_) {}
        return '';
    });

    ipcMain.handle('read-reader-code', async () => {
        if (cachedReaderDistillerCode) return cachedReaderDistillerCode;
        try {
            const distillerPath = path.join(appDir, 'modules', 'readerDistiller.js');
            cachedReaderDistillerCode = await fs.promises.readFile(distillerPath, 'utf8');
            return cachedReaderDistillerCode;
        } catch (_) {}
        return '';
    });

    ipcMain.handle('fetch-partition-favicon', async (event, payload) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
        return fetchPartitionFavicon(payload.url, payload.partition);
    });
}

module.exports = {
    registerGuestAssetsIpc,
    fetchPartitionFavicon,
    resetFaviconCache,
    sniffRasterFaviconMime
};
