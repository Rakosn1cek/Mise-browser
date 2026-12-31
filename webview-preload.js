// webview-preload.js

const { ipcRenderer, webFrame, contextBridge } = require('electron');

ipcRenderer.on('toggle-reader-view', () => {
    try { ipcRenderer.sendToHost('normal-mode-action', 'toggle-reader-view'); } catch (err) {}
});

ipcRenderer.on('toggle-tui-mode', () => {
    try { ipcRenderer.sendToHost('normal-mode-action', 'toggle-tui-mode'); } catch (err) {}
});

window.addEventListener('mise-reader-closed', () => {
    try { ipcRenderer.sendToHost('reader-view-toggled', { active: false }); } catch (err) {}
});

window.addEventListener('click', (e) => {
    if (!e || !e.isTrusted) return;
    const overlay = document.getElementById('mise-reader-overlay');
    if (!overlay) return;

    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    const isInsideOverlay = path.includes(overlay) || overlay.contains(e.target);
    if (!isInsideOverlay) return;

    let targetType = null;
    let isTranslateClick = false;
    for (const el of path) {
        if (el === overlay) break;
        if (!el || !el.classList) continue;
        if (el.classList.contains('translate-reader-btn')) {
            isTranslateClick = true;
            break;
        }
        if (el.classList.contains('export-notes-btn')) {
            targetType = 'notes';
            break;
        }
        if (el.classList.contains('export-external-btn')) {
            targetType = 'external';
            break;
        }
    }

    if (!isTranslateClick && !targetType && e.target && typeof e.target.closest === 'function') {
        const btn = e.target.closest('.translate-reader-btn, .export-notes-btn, .export-external-btn');
        if (btn && (overlay.contains(btn) || (overlay.shadowRoot && overlay.shadowRoot.contains(btn)))) {
            if (btn.classList.contains('translate-reader-btn')) isTranslateClick = true;
            else if (btn.classList.contains('export-notes-btn')) targetType = 'notes';
            else if (btn.classList.contains('export-external-btn')) targetType = 'external';
        }
    }

    if (isTranslateClick) {
        try {
            ipcRenderer.sendToHost('reader-translate-request');
        } catch (err) {}
    } else if (targetType) {
        try {
            ipcRenderer.sendToHost('reader-export-request', targetType);
        } catch (err) {}
    }
}, true);

// Ephemeral Tab Peek (Glance): Shift + Click link preview
window.addEventListener('click', (e) => {
    if (!e || !e.isTrusted || !e.shiftKey) return;

    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    let anchor = null;
    for (const el of path) {
        if (el && el.tagName === 'A' && el.href) {
            anchor = el;
            break;
        }
    }
    if (!anchor && e.target && typeof e.target.closest === 'function') {
        anchor = e.target.closest('a[href]');
    }

    if (anchor && anchor.href) {
        const targetUrl = anchor.href;
        if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            try {
                ipcRenderer.sendToHost('open-peek-preview', targetUrl);
            } catch (err) {}
        }
    }
}, true);

let activeGlanceToken = null;
const canonicalAssetPathCache = Object.create(null);

function isCanonicalAssetPage(channelName) {
    if (window.location.protocol !== 'file:') return false;
    try {
        let canonicalPathname = canonicalAssetPathCache[channelName];
        if (!canonicalPathname) {
            const canonicalUrl = ipcRenderer.sendSync(channelName);
            if (!canonicalUrl || typeof canonicalUrl !== 'string') return false;
            canonicalPathname = decodeURIComponent(new URL(canonicalUrl).pathname);
            canonicalAssetPathCache[channelName] = canonicalPathname;
        }
        return decodeURIComponent(window.location.pathname) === canonicalPathname;
    } catch (_) {
        return false;
    }
}

ipcRenderer.on('arm-glance-hint', (_event, token) => {
    activeGlanceToken = (typeof token === 'string' && token.length >= 16) ? token : null;
});

// Glance link preview event listener for hint selection
window.addEventListener('mise-glance-request', (e) => {
    if (!activeGlanceToken || !e?.detail || e.detail.token !== activeGlanceToken) {
        return;
    }
    activeGlanceToken = null;
    const targetUrl = e.detail.url;
    if (targetUrl && (targetUrl.startsWith('http://') || targetUrl.startsWith('https://'))) {
        try {
            ipcRenderer.sendToHost('open-peek-preview', targetUrl);
        } catch (err) {}
    }
});

// Guest Ctrl + MouseWheel zoom handler
window.addEventListener('wheel', (e) => {
    if (!e || !e.isTrusted || !e.ctrlKey) return;
    e.preventDefault();
    try {
        if (e.deltaY < 0) {
            ipcRenderer.sendToHost('guest-zoom-action', 'zoom-in');
        } else if (e.deltaY > 0) {
            ipcRenderer.sendToHost('guest-zoom-action', 'zoom-out');
        }
    } catch (_) {}
}, { passive: false });

function isSameDocumentUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
        const target = new URL(url, window.location.href);
        const current = window.location;
        return target.origin === current.origin && target.pathname === current.pathname;
    } catch (_) {
        return false;
    }
}

function getMediaSourceUrl(el) {
    if (!el) return null;
    const mediaEl = el.tagName === 'IMG' || el.tagName === 'VIDEO'
        ? el
        : (typeof el.querySelector === 'function' ? el.querySelector('img, video') : null);
    if (!mediaEl) return null;
    let src = mediaEl.currentSrc || mediaEl.src || mediaEl.getAttribute('src');
    if (src && typeof src === 'string') {
        return src.replace(/&amp;/g, '&');
    }
    return null;
}

function isCandidateImageUrl(urlString) {
    if (!urlString || typeof urlString !== 'string') return false;
    try {
        const u = new URL(urlString, window.location.href);
        const pathname = u.pathname.toLowerCase();
        if (/\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i.test(pathname)) return true;
        const format = u.searchParams.get('format') || u.searchParams.get('f') || u.searchParams.get('ext');
        if (format && /^(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i.test(format)) return true;
        return false;
    } catch (_) {
        return false;
    }
}

// Self-referential media click interceptor: prevents duplicate tab navigation on in-page media clicks
window.addEventListener('click', (e) => {
    if (!e || !e.isTrusted || e.button !== 0) return;
    const target = e.target;
    if (!target) return;

    const isMedia = target.tagName === 'IMG' || target.tagName === 'VIDEO' || target.tagName === 'PICTURE' ||
                    (typeof target.closest === 'function' && target.closest('img, video, picture, figure'));
    if (!isMedia) return;

    const anchor = typeof target.closest === 'function' ? target.closest('a[href]') : null;
    if (!anchor) return;

    if (isSameDocumentUrl(anchor.href)) {
        e.preventDefault();
    }
}, true);

// Auxiliary click (middle mouse button) on media: opens the direct media source
window.addEventListener('auxclick', (e) => {
    if (!e || !e.isTrusted || e.button !== 1) return;
    const target = e.target;
    if (!target) return;

    const isMedia = target.tagName === 'IMG' || target.tagName === 'VIDEO' || target.tagName === 'PICTURE' ||
                    (typeof target.closest === 'function' && target.closest('img, video, picture, figure'));
    if (!isMedia) return;

    const anchor = typeof target.closest === 'function' ? target.closest('a[href]') : null;
    if (anchor && (isSameDocumentUrl(anchor.href) || isCandidateImageUrl(anchor.href))) {
        e.preventDefault();
        const mediaSrc = getMediaSourceUrl(target) || getMediaSourceUrl(anchor) || anchor.href;
        if (mediaSrc) {
            try {
                ipcRenderer.sendToHost('open-preview-url', mediaSrc);
            } catch (_) {}
        }
    }
}, true);

// Error page action bridge (restricted strictly to canonical offline error page)
window.addEventListener('mise-error-action', (e) => {
    if (!isCanonicalAssetPage('get-error-page-path')) {
        return;
    }
    const action = e && e.detail ? e.detail.action : '';
    const targetUrl = e && e.detail ? e.detail.url : '';
    if (action === 'trust-and-reload' && targetUrl) {
        try {
            ipcRenderer.sendToHost('trust-certificate-and-reload', targetUrl);
        } catch (_) {}
    } else if (action === 'bypass-threat-and-reload' && targetUrl) {
        try {
            ipcRenderer.sendToHost('bypass-threat-and-reload', targetUrl);
        } catch (_) {}
    } else if (action === 'reload' && targetUrl) {
        try {
            ipcRenderer.sendToHost('reload-failed-page', targetUrl);
        } catch (_) {}
    } else if (action === 'back') {
        try {
            ipcRenderer.sendToHost('normal-mode-action', 'go-back');
        } catch (_) {}
    }
});

// New tab page action bridge (restricted strictly to canonical local newtab page)
window.addEventListener('mise-newtab-action', (e) => {
    if (!isCanonicalAssetPage('get-new-tab-url')) {
        return;
    }
    const detail = (e && e.detail) ? e.detail : {};
    const action = typeof detail.action === 'string' ? detail.action : '';
    const value = typeof detail.value === 'string' ? detail.value : '';
    if (action) {
        try {
            ipcRenderer.sendToHost('newtab-action', action, value);
        } catch (_) {}
    }
});

// Expose minimal, secure GM bridge for userscript execution and lock it in main world
try {
    if (contextBridge && typeof contextBridge.exposeInMainWorld === 'function') {
        contextBridge.exposeInMainWorld('__miseGMBridge', {
            request: (token, details) => ipcRenderer.invoke('gm-xmlhttprequest', { token, details }),
            requestSafe: (token, details, onSuccess, onError) => {
                ipcRenderer.invoke('gm-xmlhttprequest', { token, details }).then(
                    (res) => { if (typeof onSuccess === 'function') onSuccess(res); },
                    (err) => {
                        if (typeof onError === 'function') {
                            onError({
                                isTimeout: Boolean(err && err.isTimeout),
                                status: (err && err.status) || 0,
                                statusText: (err && err.statusText) || 'Error',
                                message: (err && err.message) || 'Request failed'
                            });
                        }
                    }
                );
            },
            setStorageValue: (token, scriptId, key, value) => ipcRenderer.invoke('gm-storage-set', { token, scriptId, key, value }),
            setStorageValueSafe: (token, scriptId, key, value) => {
                ipcRenderer.invoke('gm-storage-set', { token, scriptId, key, value }).catch(() => {});
            },
            deleteStorageValue: (token, scriptId, key) => ipcRenderer.invoke('gm-storage-delete', { token, scriptId, key }),
            deleteStorageValueSafe: (token, scriptId, key) => {
                ipcRenderer.invoke('gm-storage-delete', { token, scriptId, key }).catch(() => {});
            },
            getStorage: (token, scriptId) => ipcRenderer.invoke('gm-storage-get', { token, scriptId }),
            registerMenuCommand: (token, scriptId, commandId, caption, accessKey) => {
                try {
                    ipcRenderer.sendToHost('gm-menu-command-register', {
                        scriptId: String(scriptId || ''),
                        commandId: Number(commandId) || 0,
                        caption: String(caption || '').slice(0, 120),
                        accessKey: String(accessKey || '').slice(0, 16)
                    });
                } catch (_) {}
            },
            unregisterMenuCommand: (token, scriptId, commandId) => {
                try {
                    ipcRenderer.sendToHost('gm-menu-command-unregister', {
                        scriptId: String(scriptId || ''),
                        commandId: Number(commandId) || 0
                    });
                } catch (_) {}
            }
        });
        if (window.location.protocol === 'http:' || window.location.protocol === 'https:' || window.location.protocol === 'file:') {
            webFrame.executeJavaScript(`(function() {
                try {
                    var bridge = window.__miseGMBridge;
                    if (bridge) {
                        Object.freeze(bridge);
                        Object.defineProperty(window, '__miseGMBridge', {
                            value: bridge,
                            writable: false,
                            configurable: false,
                            enumerable: false
                        });
                    }
                } catch (_) {}
            })();`);
        }
    }
} catch (err) {}

// Built-in Google infrastructure hosts are always trusted (matching security.js).
const BUILTIN_TRUSTED_HOSTS = [
    'accounts.google.com',
    'myaccount.google.com',
    'google.com',
    'google.co.uk',
    'gstatic.com',
    'gvt1.com',
    'recaptcha.net',
    'youtube.com'
];
const trustedDomainCache = new Map();
let cachedWebrtcPolicy = null;

function isBuiltinTrustedHost(rawHost) {
    const host = String(rawHost || '').toLowerCase().trim().replace(/\.$/, '');
    if (!host || host === 'sites.google.com' || host.endsWith('.sites.google.com')) {
        return false;
    }
    return BUILTIN_TRUSTED_HOSTS.some(d => host === d || host.endsWith('.' + d));
}

const currentProtocol = window.location.protocol;
const currentHostname = String(window.location.hostname || '').toLowerCase().trim().replace(/\.$/, '');
const isFileProtocol = currentProtocol === 'file:';
const isBuiltinTrusted = isBuiltinTrustedHost(currentHostname);
const needsSignInUa = currentHostname === 'accounts.google.com';
const isYouTubeHost = currentHostname === 'youtube.com' ||
    currentHostname === 'www.youtube.com' ||
    currentHostname === 'm.youtube.com' ||
    currentHostname === 'music.youtube.com';

let guestBootstrap = null;
if (isFileProtocol || !isBuiltinTrusted || needsSignInUa || isYouTubeHost) {
    try {
        guestBootstrap = ipcRenderer.sendSync('get-guest-bootstrap-config', {
            protocol: currentProtocol,
            hostname: currentHostname
        });
    } catch (_) {
        guestBootstrap = null;
    }
}

if (isYouTubeHost && guestBootstrap && typeof guestBootstrap.youtubeAdGuardScript === 'string' && guestBootstrap.youtubeAdGuardScript) {
    try {
        webFrame.executeJavaScript(guestBootstrap.youtubeAdGuardScript);
    } catch (_) {}
}

if (isYouTubeHost && guestBootstrap && guestBootstrap.sponsorBlockEnabled === true && typeof ipcRenderer.invoke === 'function') {
    (function initMiseSponsorBlock() {
        const CATEGORY_LABELS = {
            sponsor: 'Sponsor',
            selfpromo: 'Self-Promotion',
            interaction: 'Interaction Reminder',
            intro: 'Intro',
            outro: 'Outro',
            preview: 'Preview',
            filler: 'Filler',
            music_offtopic: 'Non-Music'
        };
        let activeVideoId = '';
        let activeSegments = [];
        let skippedOrUndone = new Set();
        let boundVideo = null;
        let toastTimer = null;

        function extractYouTubeVideoId(href) {
            try {
                const parsed = new URL(href);
                const v = parsed.searchParams.get('v');
                if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
                const match = parsed.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
                return match ? match[1] : '';
            } catch (_) {
                return '';
            }
        }

        function removeToast() {
            if (toastTimer) {
                clearTimeout(toastTimer);
                toastTimer = null;
            }
            const existing = document.getElementById('mise-sponsorblock-toast');
            if (existing) existing.remove();
        }

        function showSkipToast(category, prevTime, videoEl) {
            if (!document.body) return;
            removeToast();
            const toast = document.createElement('div');
            toast.id = 'mise-sponsorblock-toast';
            toast.style.cssText = [
                'position:fixed',
                'right:18px',
                'bottom:46px',
                'z-index:2147483647',
                'display:flex',
                'align-items:center',
                'gap:10px',
                'padding:8px 12px',
                'border-radius:6px',
                'background:rgba(22,22,30,0.94)',
                'color:#c0caf5',
                'border:1px solid rgba(122,162,247,0.45)',
                'font:12px/1.3 sans-serif',
                'box-shadow:0 6px 20px rgba(0,0,0,0.45)'
            ].join(';');

            const label = document.createElement('span');
            label.textContent = `Skipped ${CATEGORY_LABELS[category] || 'Segment'}`;
            toast.appendChild(label);

            const undoBtn = document.createElement('button');
            undoBtn.type = 'button';
            undoBtn.textContent = 'Undo skip';
            undoBtn.style.cssText = [
                'background:#7aa2f7',
                'color:#16161e',
                'border:none',
                'border-radius:4px',
                'padding:3px 8px',
                'font-size:11px',
                'font-weight:600',
                'cursor:pointer'
            ].join(';');
            undoBtn.addEventListener('click', () => {
                if (videoEl && Number.isFinite(prevTime)) {
                    videoEl.currentTime = prevTime;
                }
                removeToast();
            });
            toast.appendChild(undoBtn);

            document.body.appendChild(toast);
            toastTimer = setTimeout(removeToast, 4500);
        }

        function onVideoTimeUpdate(event) {
            const videoEl = event.currentTarget;
            if (!videoEl || activeSegments.length === 0) return;
            const now = videoEl.currentTime;
            if (!Number.isFinite(now)) return;
            for (const seg of activeSegments) {
                if (skippedOrUndone.has(seg.uuid)) continue;
                if (now >= seg.start && now < seg.end - 0.5) {
                    skippedOrUndone.add(seg.uuid);
                    const prevTime = now;
                    videoEl.currentTime = seg.end;
                    showSkipToast(seg.category, prevTime, videoEl);
                    break;
                }
            }
        }

        function bindActiveVideo() {
            const candidate = document.querySelector('video.html5-main-video') || document.querySelector('video');
            if (!candidate || candidate === boundVideo) return;
            if (boundVideo) {
                boundVideo.removeEventListener('timeupdate', onVideoTimeUpdate);
            }
            boundVideo = candidate;
            boundVideo.addEventListener('timeupdate', onVideoTimeUpdate);
        }

        async function refreshForCurrentVideo() {
            bindActiveVideo();
            const nextId = extractYouTubeVideoId(window.location.href);
            if (!nextId) {
                activeVideoId = '';
                activeSegments = [];
                skippedOrUndone = new Set();
                return;
            }
            if (nextId === activeVideoId) return;
            activeVideoId = nextId;
            activeSegments = [];
            skippedOrUndone = new Set();
            try {
                const segs = await ipcRenderer.invoke('sponsorblock:get-segments', { videoId: nextId });
                if (activeVideoId === nextId && Array.isArray(segs)) {
                    activeSegments = segs;
                }
            } catch (_) {}
        }

        window.addEventListener('DOMContentLoaded', () => {
            refreshForCurrentVideo();
        });
        window.addEventListener('yt-navigate-finish', refreshForCurrentVideo);
        window.addEventListener('popstate', refreshForCurrentVideo);
        setInterval(refreshForCurrentVideo, 1000);
    })();
}

if (isFileProtocol && guestBootstrap && typeof guestBootstrap === 'object') {
    const seedAssetCache = (channelName, urlStr) => {
        if (!urlStr || typeof urlStr !== 'string') return;
        try {
            canonicalAssetPathCache[channelName] = decodeURIComponent(new URL(urlStr).pathname);
        } catch (_) {}
    };
    seedAssetCache('get-pdf-viewer-path', guestBootstrap.pdfViewerPath);
    seedAssetCache('get-error-page-path', guestBootstrap.errorPagePath);
    seedAssetCache('get-new-tab-url', guestBootstrap.newTabUrl);
}

// Expose minimal, secure PDF bridge exclusively to the vendored viewer
try {
    const isViewerPage = (function() {
        try {
            if (window.location.protocol !== 'file:') return false;
            const canonicalViewerUrl = (guestBootstrap && typeof guestBootstrap.pdfViewerPath === 'string' && guestBootstrap.pdfViewerPath)
                ? guestBootstrap.pdfViewerPath
                : ipcRenderer.sendSync('get-pdf-viewer-path');
            if (!canonicalViewerUrl || typeof canonicalViewerUrl !== 'string') return false;

            const currentUrl = new URL(window.location.href);
            const targetUrl = new URL(canonicalViewerUrl);
            return currentUrl.protocol === 'file:' && currentUrl.pathname === targetUrl.pathname;
        } catch (e) {
            return false;
        }
    })();

    if (isViewerPage && contextBridge && typeof contextBridge.exposeInMainWorld === 'function') {
        contextBridge.exposeInMainWorld('__misePDFBridge', {
            loadPdfData: (token, url) => ipcRenderer.invoke('read-pdf-data', { token, url }),
            savePdfFile: (token, options) => ipcRenderer.invoke('save-pdf-file', { token, options })
        });
    }
} catch (err) {}

// Fast-path and cache trusted-domain checks to avoid blocking frame initialisation.
function resolveIsTrustedSite(rawHost) {
    const host = String(rawHost || '').toLowerCase().trim().replace(/\.$/, '');
    if (!host) return false;
    if (trustedDomainCache.has(host)) return trustedDomainCache.get(host);
    if (isBuiltinTrustedHost(host)) {
        trustedDomainCache.set(host, true);
        return true;
    }
    if (host === currentHostname && guestBootstrap && typeof guestBootstrap.isTrusted === 'boolean') {
        trustedDomainCache.set(host, guestBootstrap.isTrusted);
        return guestBootstrap.isTrusted;
    }
    let trusted = false;
    try {
        trusted = !!ipcRenderer.sendSync('is-trusted-domain', host);
    } catch (e) {
        trusted = false;
    }
    trustedDomainCache.set(host, trusted);
    return trusted;
}

const isTrustedSite = isFileProtocol || resolveIsTrustedSite(currentHostname);

if (!isTrustedSite) {
    // Only query WebRTC policy on untrusted sites where fingerprint spoofing runs
    let webrtcPolicy = cachedWebrtcPolicy;
    if (!webrtcPolicy && guestBootstrap && typeof guestBootstrap.webrtcPolicy === 'string' && guestBootstrap.webrtcPolicy) {
        webrtcPolicy = guestBootstrap.webrtcPolicy;
        cachedWebrtcPolicy = webrtcPolicy;
    }
    if (!webrtcPolicy) {
        try {
            webrtcPolicy = ipcRenderer.sendSync('get-webrtc-policy') || 'default_public_interface_only';
        } catch (e) {
            webrtcPolicy = 'default_public_interface_only';
        }
        cachedWebrtcPolicy = webrtcPolicy;
    }
    let webrtcBlockScript = '';
    if (webrtcPolicy === 'disabled') {
        webrtcBlockScript = `
        try {
            const blockProp = function(prop) {
                try {
                    Object.defineProperty(window, prop, {
                        get: function() { return undefined; },
                        set: function() {},
                        configurable: true
                    });
                } catch (_) {}
            };
            blockProp('RTCPeerConnection');
            blockProp('webkitRTCPeerConnection');
            blockProp('mozRTCPeerConnection');
            blockProp('RTCSessionDescription');
            blockProp('RTCIceCandidate');

            if (navigator.mediaDevices) {
                Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
                    value: function() {
                        return Promise.reject(new DOMException('WebRTC is disabled by user policy', 'NotAllowedError'));
                    },
                    writable: false,
                    configurable: true
                });
            }
        } catch (_) {}
        `;
    }

    const codeToInject = `(function() {
        const nativeMaskMap = new WeakMap();
        const origFnToString = Function.prototype.toString;
        const markNative = (fn, name) => {
            if (typeof fn === 'function') {
                const fnName = name !== undefined ? name : (fn.name || '');
                nativeMaskMap.set(fn, 'function ' + fnName + '() { [native code] }');
            }
            return fn;
        };
        Function.prototype.toString = markNative(function toString() {
            if (nativeMaskMap.has(this)) return nativeMaskMap.get(this);
            return origFnToString.apply(this, arguments);
        }, 'toString');

        ${webrtcBlockScript}

        const defineNativeGetter = (obj, prop, getter) => {
            Object.defineProperty(obj, prop, {
                get: markNative(getter, 'get ' + prop),
                configurable: true
            });
        };

        // Privacy signals
        defineNativeGetter(navigator, 'doNotTrack', () => '1');
        defineNativeGetter(navigator, 'globalPrivacyControl', () => true);

        // Domain-bound hardware specification standardisation
        const hostStr = String(window.location.hostname || '');
        let hostHash = 0;
        for (let i = 0; i < hostStr.length; i++) {
            hostHash = (Math.imul(31, hostHash) + hostStr.charCodeAt(i)) | 0;
        }
        hostHash = Math.abs(hostHash);

        const rawUa = String(navigator.userAgent || '');
        const isWin = /Windows/i.test(rawUa);
        const isMac = /Macintosh|Mac OS X/i.test(rawUa);
        const osPlatform = isWin ? 'Win32' : (isMac ? 'MacIntel' : 'Linux x86_64');
        const osHintPlatform = isWin ? 'Windows' : (isMac ? 'macOS' : 'Linux');

        const domainConcurrency = (hostHash % 2 === 0) ? 8 : 12;
        defineNativeGetter(navigator, 'hardwareConcurrency', () => domainConcurrency);
        defineNativeGetter(navigator, 'deviceMemory', () => 8);
        defineNativeGetter(navigator, 'platform', () => osPlatform);
        defineNativeGetter(navigator, 'language', () => 'en-GB');
        defineNativeGetter(navigator, 'languages', () => Object.freeze(['en-GB', 'en-US', 'en']));

        // Domain-bound plugin farbling for cross-domain randomisation detection
        try {
            if (navigator.plugins && navigator.plugins.length) {
                const isEvenDomain = (hostHash % 2 === 0);
                const origPlugin0 = navigator.plugins[0];
                if (origPlugin0) {
                    const descSuffix = isEvenDomain ? ' ' : '';
                    const proxiedPlugin0 = new Proxy(origPlugin0, {
                        get(target, prop) {
                            if (prop === 'description') {
                                return target.description + descSuffix;
                            }
                            return target[prop];
                        }
                    });
                    const proxiedPlugins = new Proxy(navigator.plugins, {
                        get(target, prop) {
                            if (prop === '0' || prop === 0) return proxiedPlugin0;
                            return target[prop];
                        }
                    });
                    defineNativeGetter(navigator, 'plugins', () => proxiedPlugins);
                }
            }
        } catch (e) {}

        // User Agent standardisation matching stable browser releases
        const cleanUserAgent = (navigator.userAgent || '')
            .replace(new RegExp('mise-browser/[0-9.]+\\\\s*', 'gi'), '')
            .replace(new RegExp('Electron/[0-9.]+\\\\s*', 'gi'), '')
            .replace(new RegExp('Chrome/(\\\\d+)\\\\.[\\\\d.]+', 'i'), 'Chrome/$1.0.0.0')
            .trim();
        defineNativeGetter(navigator, 'userAgent', () => cleanUserAgent);
        defineNativeGetter(navigator, 'appVersion', () => cleanUserAgent.replace(new RegExp('^Mozilla/'), ''));

        const chromeMatch = (navigator.userAgent || '').match(new RegExp('Chrome/(\\\\d+)\\\\.([\\\\d.]+)'));
        const chromeMajor = chromeMatch ? chromeMatch[1] : (typeof process !== 'undefined' && process.versions && process.versions.chrome ? process.versions.chrome.split('.')[0] : '132');
        const chromeFull = chromeMajor + '.0.0.0';

        if (navigator.userAgentData) {
            const highEntropyGetter = markNative(function getHighEntropyValues() {
                return Promise.resolve({
                    architecture: 'x86',
                    bitness: '64',
                    brands: [
                        { brand: 'Chromium', version: chromeMajor },
                        { brand: 'Google Chrome', version: chromeMajor }
                    ],
                    mobile: false,
                    model: '',
                    platform: osHintPlatform,
                    platformVersion: '',
                    uaFullVersion: chromeFull
                });
            }, 'getHighEntropyValues');
            Object.defineProperty(navigator, 'userAgentData', {
                get: markNative(function() {
                    return {
                        brands: [
                            { brand: 'Chromium', version: chromeMajor },
                            { brand: 'Google Chrome', version: chromeMajor },
                            { brand: 'Not-A.Brand', version: '99' }
                        ],
                        mobile: false,
                        platform: osHintPlatform,
                        getHighEntropyValues: highEntropyGetter
                    };
                }, 'get userAgentData')
            });
        }

        // WebGL debug renderer info suppression and extension shuffle on prototypes
        const spoofWebGlPrototype = (proto) => {
            if (!proto || !proto.getParameter) return;
            const origGetParam = proto.getParameter;
            proto.getParameter = markNative(function getParameter(param) {
                if (param === 37445 || param === 0x9245) return null;
                if (param === 37446 || param === 0x9246) return null;
                if (param === 7936 || param === 0x1F00) return 'WebKit';
                if (param === 7937 || param === 0x1F01) return 'WebKit WebGL';
                return origGetParam.apply(this, arguments);
            }, 'getParameter');

            const origGetExt = proto.getExtension;
            proto.getExtension = markNative(function getExtension(name) {
                if (name === 'WEBGL_debug_renderer_info') {
                    return null;
                }
                return origGetExt.apply(this, arguments);
            }, 'getExtension');

            const origGetSupportedExtensions = proto.getSupportedExtensions;
            proto.getSupportedExtensions = markNative(function getSupportedExtensions() {
                const list = origGetSupportedExtensions.apply(this, arguments);
                if (!list) return list;
                const shuffled = list.filter(ext => ext !== 'WEBGL_debug_renderer_info');
                let seed = hostHash;
                for (let i = shuffled.length - 1; i > 0; i--) {
                    seed = (Math.imul(seed, 9301) + 49297) % 233280;
                    const j = Math.floor((seed / 233280) * (i + 1));
                    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
                }
                return shuffled;
            }, 'getSupportedExtensions');

            if (proto.readPixels) {
                const origReadPixels = proto.readPixels;
                proto.readPixels = markNative(function readPixels() {
                    origReadPixels.apply(this, arguments);
                    const pixels = arguments[6];
                    if (pixels && pixels.length) {
                        const delta = (hostHash % 2 === 0 ? 1 : -1);
                        for (let i = 0; i < pixels.length; i += 32) {
                            pixels[i] = Math.min(255, Math.max(0, pixels[i] + delta));
                        }
                    }
                }, 'readPixels');
            }
        };

        if (typeof WebGLRenderingContext !== 'undefined') spoofWebGlPrototype(WebGLRenderingContext.prototype);
        if (typeof WebGL2RenderingContext !== 'undefined') spoofWebGlPrototype(WebGL2RenderingContext.prototype);

        // Canvas Farbling (Domain-bound noise)
        const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
        const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
        const origToBlob = HTMLCanvasElement.prototype.toBlob;

        const applyCanvasNoise = (canvas) => {
            try {
                const ctx = canvas.getContext('2d');
                if (!ctx) return;
                const w = Math.min(canvas.width, 256);
                const h = Math.min(canvas.height, 64);
                if (w <= 0 || h <= 0) return;

                const imgData = origGetImageData.call(ctx, 0, 0, w, h);
                const d = imgData.data;
                let touched = 0;
                const step = 4 * (1 + (hostHash % 3));
                const start = 4 * (hostHash % 4);
                const delta = (hostHash % 2 === 0 ? 1 : -1);

                for (let i = start; i < d.length; i += step) {
                    if (d[i + 3] > 0) {
                        d[i] = Math.min(255, Math.max(0, d[i] + delta));
                        touched++;
                        if (touched >= 30) break;
                    }
                }
                if (touched === 0 && d.length >= 4) {
                    d[0] = (hostHash % 250) + 1;
                    d[3] = 1;
                }
                ctx.putImageData(imgData, 0, 0);
            } catch (e) {}
        };

        HTMLCanvasElement.prototype.toDataURL = markNative(function toDataURL() {
            try {
                const ctx2d = this.getContext('2d');
                if (ctx2d) {
                    applyCanvasNoise(this);
                } else {
                    const gl = this.getContext('webgl2') || this.getContext('webgl') || this.getContext('experimental-webgl');
                    if (gl && typeof gl.clear === 'function') {
                        const prevScissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);
                        const prevScissorBox = gl.getParameter(gl.SCISSOR_BOX);
                        gl.enable(gl.SCISSOR_TEST);
                        gl.scissor(0, 0, 1, 1);
                        const jitterColor = ((hostHash % 17) + 1) * 0.002;
                        gl.clearColor(jitterColor, jitterColor, jitterColor, 0.02);
                        gl.clear(gl.COLOR_BUFFER_BIT);
                        gl.scissor(prevScissorBox[0], prevScissorBox[1], prevScissorBox[2], prevScissorBox[3]);
                        if (!prevScissorEnabled) gl.disable(gl.SCISSOR_TEST);
                    }
                }
            } catch (e) {}
            return origToDataURL.apply(this, arguments);
        }, 'toDataURL');

        HTMLCanvasElement.prototype.toBlob = markNative(function toBlob(callback, type, quality) {
            try {
                const ctx2d = this.getContext('2d');
                if (ctx2d) {
                    applyCanvasNoise(this);
                }
            } catch (e) {}
            return origToBlob.apply(this, arguments);
        }, 'toBlob');

        CanvasRenderingContext2D.prototype.getImageData = markNative(function getImageData() {
            const imgData = origGetImageData.apply(this, arguments);
            if (imgData && imgData.data) {
                const d = imgData.data;
                const step = 4 * (1 + (hostHash % 3));
                const start = 4 * (hostHash % 4);
                const delta = (hostHash % 2 === 0 ? 1 : -1);
                for (let i = start; i < d.length; i += step) {
                    if (d[i + 3] > 0) {
                        d[i] = Math.min(255, Math.max(0, d[i] + delta));
                    }
                }
            }
            return imgData;
        }, 'getImageData');

        // Audio Farbling
        if (typeof AudioBuffer !== 'undefined') {
            const origGetChannelData = AudioBuffer.prototype.getChannelData;
            AudioBuffer.prototype.getChannelData = markNative(function getChannelData(channel) {
                const results = origGetChannelData.apply(this, arguments);
                if (results && results.length >= 100) {
                    const start = Math.min(results.length - 1, 4500);
                    const end = Math.min(results.length, 5000);
                    const jitter = ((hostHash % 29) + 1) * 0.000002;
                    for (let i = start; i < end; i += 5) {
                        results[i] = results[i] + jitter;
                    }
                }
                return results;
            }, 'getChannelData');
        }
    })();`;

    try {
        webFrame.executeJavaScript(codeToInject);
    } catch (e) {
        console.error('Failed to inject privacy spoofing script:', e);
    }
}

function applyGoogleAuthNavigatorIdentity() {
    if (!needsSignInUa) return;
    let authUa = '';
    if (guestBootstrap && typeof guestBootstrap.googleSignInUserAgent === 'string') {
        authUa = guestBootstrap.googleSignInUserAgent;
    } else {
        authUa = ipcRenderer.sendSync('get-google-signin-user-agent', currentHostname) || '';
    }
    if (!authUa) return;

    const authAppVersion = authUa.replace(/^Mozilla\//, '');
    const patchScript = `(() => {
        const nextUa = ${JSON.stringify(authUa)};
        const nextAppVer = ${JSON.stringify(authAppVersion)};
        const targetProto = (typeof Navigator !== 'undefined' && Navigator.prototype) ? Navigator.prototype : navigator;
        Object.defineProperties(targetProto, {
            userAgent: { get: () => nextUa, configurable: true },
            appVersion: { get: () => nextAppVer, configurable: true }
        });
    })();`;
    webFrame.executeJavaScript(patchScript);
}

try {
    applyGoogleAuthNavigatorIdentity();
} catch (_) {}

// Forward permitted foreground web notifications to host Notifications Overlay
try {
    if (window === window.top && (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
        const bytes = new Uint8Array(12);
        if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
            window.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        const webNotiEventName = 'mise-web-noti-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
        const webNotiTimestamps = [];

        window.addEventListener(webNotiEventName, (evt) => {
            if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return;
            if (typeof window.Notification !== 'function' || window.Notification.permission !== 'granted') return;

            const now = Date.now();
            while (webNotiTimestamps.length > 0 && (now - webNotiTimestamps[0]) > 10000) {
                webNotiTimestamps.shift();
            }
            if (webNotiTimestamps.length >= 5) return;
            webNotiTimestamps.push(now);

            const detail = (evt && evt.detail && typeof evt.detail === 'object') ? evt.detail : {};
            const rawTitle = typeof detail.title === 'string' ? detail.title.trim() : '';
            const rawBody = typeof detail.body === 'string' ? detail.body.trim() : '';
            const title = (rawTitle || window.location.hostname || 'Web Notification').slice(0, 160);
            const body = rawBody.slice(0, 400);
            const url = String(window.location.href || '').slice(0, 2048);
            try {
                ipcRenderer.sendToHost('web-notification', { title, body, url });
            } catch (_) {}
        });

        webFrame.executeJavaScript(`(function() {
            try {
                const OrigNotification = window.Notification;
                if (typeof OrigNotification !== 'function') return;
                const channel = ${JSON.stringify(webNotiEventName)};
                window.Notification = new Proxy(OrigNotification, {
                    construct(target, args, newTarget) {
                        const instance = Reflect.construct(target, args, newTarget);
                        try {
                            if (target.permission === 'granted') {
                                const title = args && args[0] !== undefined ? String(args[0]) : '';
                                const opts = args && args[1] && typeof args[1] === 'object' ? args[1] : {};
                                const body = opts.body !== undefined ? String(opts.body) : '';
                                window.dispatchEvent(new CustomEvent(channel, { detail: { title, body } }));
                            }
                        } catch (_) {}
                        return instance;
                    }
                });
            } catch (_) {}
        })();`);
    }
} catch (_) {}

// ClickFix & clipboard poisoning guard (active only when Sentinel Social Guard is enabled on untrusted sites)
try {
    if (!isTrustedSite && !isFileProtocol && guestBootstrap && guestBootstrap.sentinelSocialGuard === true &&
        (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
        const clipBytes = new Uint8Array(12);
        if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
            window.crypto.getRandomValues(clipBytes);
        } else {
            for (let i = 0; i < clipBytes.length; i += 1) clipBytes[i] = Math.floor(Math.random() * 256);
        }
        const clipEventName = 'mise-se-clip-' + Array.from(clipBytes, (b) => b.toString(16).padStart(2, '0')).join('');
        const clipTimestamps = [];

        window.addEventListener(clipEventName, (evt) => {
            const now = Date.now();
            while (clipTimestamps.length > 0 && (now - clipTimestamps[0]) > 10000) {
                clipTimestamps.shift();
            }
            if (clipTimestamps.length >= 6) return;
            clipTimestamps.push(now);

            const detail = (evt && evt.detail && typeof evt.detail === 'object') ? evt.detail : {};
            const text = typeof detail.text === 'string' ? detail.text.slice(0, 8192) : '';
            if (!text) return;

            try {
                ipcRenderer.sendToHost('sentinel-clipboard-write', {
                    text,
                    hasSelection: detail.hasSelection !== false,
                    method: typeof detail.method === 'string' ? detail.method : 'unknown',
                    origin: currentHostname,
                    url: String(window.location.href || '').slice(0, 2048)
                });
            } catch (_) {}
        });

        webFrame.executeJavaScript(`(function() {
            try {
                const channel = ${JSON.stringify(clipEventName)};
                const emitClip = (text, hasSelection, method) => {
                    try {
                        if (typeof text !== 'string' || !text) return;
                        window.dispatchEvent(new CustomEvent(channel, {
                            detail: {
                                text: text.slice(0, 8192),
                                hasSelection: Boolean(hasSelection),
                                method: method
                            }
                        }));
                    } catch (_) {}
                };

                const hasVisibleUserSelection = () => {
                    try {
                        const sel = window.getSelection ? window.getSelection() : null;
                        if (sel && String(sel).trim().length > 0) {
                            const node = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : (sel.anchorNode && sel.anchorNode.parentElement);
                            if (node && typeof node.getBoundingClientRect === 'function') {
                                const rect = node.getBoundingClientRect();
                                if (rect.width >= 1 && rect.height >= 1) return true;
                            }
                        }
                        const active = document.activeElement;
                        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
                            const start = Number(active.selectionStart) || 0;
                            const end = Number(active.selectionEnd) || 0;
                            if (end > start) {
                                const rect = active.getBoundingClientRect();
                                if (rect.width >= 2 && rect.height >= 2) return true;
                            }
                        }
                    } catch (_) {}
                    return false;
                };

                if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                    const origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
                    navigator.clipboard.writeText = new Proxy(navigator.clipboard.writeText, {
                        apply(target, thisArg, args) {
                            const text = args && args[0] !== undefined ? String(args[0]) : '';
                            emitClip(text, hasVisibleUserSelection(), 'clipboard.writeText');
                            return Reflect.apply(origWriteText, navigator.clipboard, args);
                        }
                    });
                }

                if (typeof document.execCommand === 'function') {
                    const origExecCommand = document.execCommand;
                    document.execCommand = new Proxy(origExecCommand, {
                        apply(target, thisArg, args) {
                            const cmd = args && args[0] !== undefined ? String(args[0]).toLowerCase() : '';
                            let captured = '';
                            let visibleSel = false;
                            if (cmd === 'copy') {
                                try {
                                    visibleSel = hasVisibleUserSelection();
                                    const active = document.activeElement;
                                    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
                                        const s = Number(active.selectionStart) || 0;
                                        const e = Number(active.selectionEnd) || 0;
                                        if (e > s && typeof active.value === 'string') {
                                            captured = active.value.slice(s, e);
                                        }
                                    }
                                    if (!captured && window.getSelection) {
                                        captured = String(window.getSelection() || '');
                                    }
                                } catch (_) {}
                            }
                            const res = Reflect.apply(target, thisArg, args);
                            if (cmd === 'copy' && res && captured) {
                                emitClip(captured, visibleSel, 'execCommand.copy');
                            }
                            return res;
                        }
                    });
                }
            } catch (_) {}
        })();`);

        const credBytes = new Uint8Array(12);
        if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
            window.crypto.getRandomValues(credBytes);
        } else {
            for (let i = 0; i < credBytes.length; i += 1) credBytes[i] = Math.floor(Math.random() * 256);
        }
        const credEventName = 'mise-se-cred-' + Array.from(credBytes, (b) => b.toString(16).padStart(2, '0')).join('');
        const credTimestamps = [];

        window.addEventListener(credEventName, (evt) => {
            const now = Date.now();
            while (credTimestamps.length > 0 && (now - credTimestamps[0]) > 10000) {
                credTimestamps.shift();
            }
            if (credTimestamps.length >= 6) return;
            credTimestamps.push(now);

            const detail = (evt && evt.detail && typeof evt.detail === 'object') ? evt.detail : {};
            const inputKind = typeof detail.inputKind === 'string' ? detail.inputKind : '';
            if (!inputKind) return;

            try {
                ipcRenderer.sendToHost('sentinel-credential-context', {
                    url: String(window.location.href || '').slice(0, 2048),
                    origin: currentHostname,
                    formAction: typeof detail.formAction === 'string' ? detail.formAction.slice(0, 2048) : '',
                    inputKind
                });
            } catch (_) {}
        });

        webFrame.executeJavaScript(`(function() {
            try {
                const channel = ${JSON.stringify(credEventName)};
                const seenForms = new Set();

                const classifyInput = (el) => {
                    if (!el || el.nodeType !== 1 || el.tagName !== 'INPUT') return '';
                    const type = String(el.type || '').toLowerCase();
                    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
                    const ident = (String(el.name || '') + ' ' + String(el.id || '')).toLowerCase();
                    if (type === 'password' || ac.includes('password')) return 'password';
                    if (ac === 'one-time-code' || /\b(otp|2fa|mfa|totp|verification[_-]?code)\b/.test(ident)) return 'otp';
                    if (ac.startsWith('cc-') || /\b(card[_-]?number|cvv|cvc|iban)\b/.test(ident)) return 'payment';
                    return '';
                };

                const emitCredential = (inputKind, formEl) => {
                    const formAction = (formEl && formEl.getAttribute) ? String(formEl.getAttribute('action') || '') : '';
                    const key = inputKind + '|' + formAction;
                    if (seenForms.has(key)) return;
                    seenForms.add(key);
                    try {
                        window.dispatchEvent(new CustomEvent(channel, {
                            detail: { inputKind, formAction }
                        }));
                    } catch (_) {}
                };

                document.addEventListener('focusin', (e) => {
                    const kind = classifyInput(e && e.target);
                    if (!kind) return;
                    emitCredential(kind, e.target.form || (e.target.closest ? e.target.closest('form') : null));
                }, true);

                document.addEventListener('submit', (e) => {
                    const form = e && e.target;
                    if (!form || !form.querySelectorAll) return;
                    const inputs = form.querySelectorAll('input');
                    for (let i = 0; i < inputs.length; i += 1) {
                        const kind = classifyInput(inputs[i]);
                        if (kind) {
                            emitCredential(kind, form);
                            break;
                        }
                    }
                }, true);
            } catch (_) {}
        })();`);

        const trapBytes = new Uint8Array(12);
        if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
            window.crypto.getRandomValues(trapBytes);
        } else {
            for (let i = 0; i < trapBytes.length; i += 1) trapBytes[i] = Math.floor(Math.random() * 256);
        }
        const trapEventName = 'mise-se-trap-' + Array.from(trapBytes, (b) => b.toString(16).padStart(2, '0')).join('');
        const trapTimestamps = [];

        window.addEventListener(trapEventName, (evt) => {
            const now = Date.now();
            while (trapTimestamps.length > 0 && (now - trapTimestamps[0]) > 10000) {
                trapTimestamps.shift();
            }
            if (trapTimestamps.length >= 6) return;
            trapTimestamps.push(now);

            const detail = (evt && evt.detail && typeof evt.detail === 'object') ? evt.detail : {};
            const trapKind = typeof detail.trapKind === 'string' ? detail.trapKind : '';
            if (!trapKind) return;

            try {
                ipcRenderer.sendToHost('sentinel-page-trap', {
                    trapKind,
                    fakeUrlText: typeof detail.fakeUrlText === 'string' ? detail.fakeUrlText.slice(0, 300) : '',
                    overlayZIndex: Number(detail.overlayZIndex) || 0,
                    hasPasswordInput: detail.hasPasswordInput === true,
                    isFullscreen: detail.isFullscreen === true,
                    dialogBurstCount: Number(detail.dialogBurstCount) || 0,
                    notificationBurstCount: Number(detail.notificationBurstCount) || 0,
                    lureText: typeof detail.lureText === 'string' ? detail.lureText.slice(0, 1000) : '',
                    hasDownloadCta: detail.hasDownloadCta === true,
                    origin: currentHostname,
                    url: String(window.location.href || '').slice(0, 2048)
                });
            } catch (_) {}
        });

        webFrame.executeJavaScript(`(function() {
            try {
                const channel = ${JSON.stringify(trapEventName)};
                const seenTraps = new Set();
                const dialogTs = [];
                const notifTs = [];

                const recordBurst = (arr) => {
                    const now = Date.now();
                    while (arr.length > 0 && (now - arr[0]) > 8000) arr.shift();
                    arr.push(now);
                    return arr.length;
                };

                const emitTrap = (payload) => {
                    if (!payload || !payload.trapKind || seenTraps.has(payload.trapKind)) return;
                    seenTraps.add(payload.trapKind);
                    try {
                        window.dispatchEvent(new CustomEvent(channel, { detail: payload }));
                    } catch (_) {}
                };

                const findHighOverlay = (startEl) => {
                    let cur = startEl;
                    let steps = 0;
                    while (cur && cur.nodeType === 1 && steps < 12) {
                        const style = window.getComputedStyle(cur);
                        const z = parseInt(style.zIndex, 10) || 0;
                        if ((style.position === 'fixed' || style.position === 'absolute') && z >= 100) {
                            return { el: cur, zIndex: z };
                        }
                        cur = cur.parentElement;
                        steps += 1;
                    }
                    return null;
                };

                const wrapDialog = (name) => {
                    if (typeof window[name] !== 'function') return;
                    const orig = window[name];
                    window[name] = new Proxy(orig, {
                        apply(target, thisArg, args) {
                            const count = recordBurst(dialogTs);
                            if (document.fullscreenElement && count >= 2) {
                                emitTrap({
                                    trapKind: 'scareware',
                                    isFullscreen: true,
                                    dialogBurstCount: count,
                                    notificationBurstCount: notifTs.length,
                                    lureText: String((document.fullscreenElement.innerText || '')).slice(0, 800)
                                });
                            }
                            return Reflect.apply(target, thisArg, args);
                        }
                    });
                };
                wrapDialog('alert');
                wrapDialog('confirm');
                wrapDialog('prompt');

                if (window.Notification && typeof window.Notification.requestPermission === 'function') {
                    const origReq = window.Notification.requestPermission.bind(window.Notification);
                    window.Notification.requestPermission = new Proxy(window.Notification.requestPermission, {
                        apply(target, thisArg, args) {
                            const count = recordBurst(notifTs);
                            if (document.fullscreenElement && count >= 2) {
                                emitTrap({
                                    trapKind: 'scareware',
                                    isFullscreen: true,
                                    dialogBurstCount: dialogTs.length,
                                    notificationBurstCount: count,
                                    lureText: String((document.fullscreenElement.innerText || '')).slice(0, 800)
                                });
                            }
                            return Reflect.apply(origReq, window.Notification, args);
                        }
                    });
                }

                document.addEventListener('fullscreenchange', () => {
                    if (!document.fullscreenElement) return;
                    const lureText = String(document.fullscreenElement.innerText || '').slice(0, 800);
                    if (dialogTs.length >= 2 || notifTs.length >= 2 || lureText.length > 0) {
                        emitTrap({
                            trapKind: 'scareware',
                            isFullscreen: true,
                            dialogBurstCount: dialogTs.length,
                            notificationBurstCount: notifTs.length,
                            lureText
                        });
                    }
                });

                document.addEventListener('focusin', (e) => {
                    const el = e && e.target;
                    if (!el || el.tagName !== 'INPUT' || String(el.type || '').toLowerCase() !== 'password') return;
                    const overlay = findHighOverlay(el);
                    if (!overlay) return;
                    const text = String(overlay.el.innerText || '').slice(0, 400);
                    if (/(?:https?:\\/\\/|accounts\\.google\\.com|login\\.microsoftonline\\.com|appleid\\.apple\\.com)/i.test(text)) {
                        emitTrap({
                            trapKind: 'bitb',
                            fakeUrlText: text,
                            overlayZIndex: overlay.zIndex,
                            hasPasswordInput: true
                        });
                    }
                }, true);

                document.addEventListener('click', (e) => {
                    const target = e && e.target && e.target.closest ? e.target.closest('a, button') : null;
                    if (!target) return;
                    const ctaText = String(target.innerText || target.textContent || '');
                    if (!/\\b(?:update|download|install|continue)\\b/i.test(ctaText)) return;
                    const overlay = findHighOverlay(target);
                    const lureText = overlay ? String(overlay.el.innerText || '').slice(0, 800) : ctaText;
                    if (/\\b(?:update|out of date|font|flash)\\b/i.test(lureText)) {
                        emitTrap({
                            trapKind: 'fake-update',
                            lureText,
                            overlayZIndex: overlay ? overlay.zIndex : 0,
                            hasDownloadCta: true
                        });
                    }
                }, true);
            } catch (_) {}
        })();`);
    }
} catch (_) {}

// Recursively resolve active element across shadow DOM and frame boundaries
function getDeepActiveElement() {
    let el = document.activeElement;
    while (el) {
        if (el.shadowRoot && el.shadowRoot.activeElement) {
            el = el.shadowRoot.activeElement;
        } else {
            try {
                if (el.contentDocument && el.contentDocument.activeElement) {
                    el = el.contentDocument.activeElement;
                    continue;
                }
            } catch (err) {}
            break;
        }
    }
    return el;
}

// Element classification helper for Insert mode and custom web components
function isEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toUpperCase();
    const role = (el.getAttribute && el.getAttribute('role') || '').toLowerCase();

    if (tag === 'BUTTON' || role === 'button' || tag.includes('BUTTON')) {
        return false;
    }
    if (tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED') {
        return true;
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        const type = (el.type || '').toLowerCase();
        if (['button', 'submit', 'reset', 'checkbox', 'radio', 'image'].includes(type)) {
            return false;
        }
        return true;
    }
    if (el.isContentEditable || el.contentEditable === 'true') {
        return true;
    }
    if (role === 'textbox' || role === 'searchbox' || role === 'combobox' || role === 'spinbutton') {
        return true;
    }
    if (typeof el.hasAttribute === 'function') {
        const inputMode = (el.getAttribute('inputmode') || '').toLowerCase();
        if (el.hasAttribute('inputmode') && inputMode !== 'none') {
            return true;
        }
        const autoComplete = (el.getAttribute('autocomplete') || '').toLowerCase();
        if (tag !== 'FORM' && el.hasAttribute('autocomplete') && autoComplete !== 'off') {
            return true;
        }
    }
    if (tag.includes('-') && (tag.includes('SEARCH') || tag.includes('INPUT') || tag.includes('TEXT') || tag.includes('FIELD') || tag.includes('EDITOR') || tag.includes('COMPOSER') || tag.includes('PIN') || tag.includes('OTP') || tag.includes('CODE') || tag.includes('CARD') || tag.includes('PAY') || tag.includes('AUTH'))) {
        return true;
    }
    if (typeof el.closest === 'function') {
        const parentEditable = el.closest('[contenteditable="true"], input, textarea, [role="textbox"], [role="searchbox"], [role="spinbutton"], [inputmode]:not([inputmode="none"])');
        if (parentEditable) return true;
    }
    return false;
}

// Deep inspection helper to verify if an event originated from an editable target
function isEventInEditable(e) {
    if (typeof e.composedPath === 'function') {
        const path = e.composedPath();
        for (let i = 0; i < path.length; i++) {
            const node = path[i];
            if (isEditableElement(node)) return true;
            if (node && node.shadowRoot && isEditableElement(node.shadowRoot.activeElement)) {
                return true;
            }
        }
    }
    if (isEditableElement(e.target)) return true;
    const deepActive = getDeepActiveElement();
    if (isEditableElement(deepActive)) return true;
    return false;
}

// Modal state variables
let isPassthroughMode = false;
let isExplicitInsert = false;
let pendingVimPrefix = '';
let pendingVimPrefixTime = 0;
let pendingVimPrefixTimer = null;

const VIM_IGNORED_KEYS = new Set([
    'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock',
    'OS', 'AltGraph', 'Dead', 'Process', 'Unidentified'
]);

const DEFAULT_COMPILED_VIM_KEYBINDS = {
    singleKeys: {
        j: 'scroll-down',
        k: 'scroll-up',
        h: 'scroll-left',
        l: 'scroll-right',
        G: 'scroll-bottom',
        i: 'enter-insert',
        t: 'spawn-tab',
        x: 'remove-tab',
        u: 'restore-closed-tab',
        o: 'toggle-address',
        r: 'reload-tab',
        R: 'force-reload-tab',
        H: 'history-back',
        L: 'history-forward',
        p: 'toggle-pin-tab',
        y: 'yank-url',
        '/': 'toggle-find',
        n: 'find-next',
        N: 'find-previous',
        f: 'trigger-hints',
        d: 'toggle-dark-reader',
        e: 'toggle-reader-view',
        q: 'toggle-tui-mode',
        w: 'toggle-dashboard',
        s: 'focus-sidebar',
        z: 'toggle-zen-mode',
        m: 'toggle-tab-audio-mute',
        M: 'toggle-global-audio-mute',
        '?': 'toggle-help'
    },
    sequences: {
        gg: 'scroll-top',
        gh: 'trigger-glance-hints'
    },
    sequencePrefixes: ['g'],
    sequenceTimeoutMs: 500
};

function normaliseCompiledVimKeymap(raw) {
    if (!raw || typeof raw !== 'object') {
        return {
            singleKeys: Object.assign(Object.create(null), DEFAULT_COMPILED_VIM_KEYBINDS.singleKeys),
            sequences: Object.assign(Object.create(null), DEFAULT_COMPILED_VIM_KEYBINDS.sequences),
            sequencePrefixes: new Set(DEFAULT_COMPILED_VIM_KEYBINDS.sequencePrefixes),
            sequenceTimeoutMs: DEFAULT_COMPILED_VIM_KEYBINDS.sequenceTimeoutMs
        };
    }

    const singleKeys = Object.create(null);
    if (raw.singleKeys && typeof raw.singleKeys === 'object') {
        for (const [key, action] of Object.entries(raw.singleKeys)) {
            if (typeof key === 'string' && key.length === 1 && typeof action === 'string' && action) {
                singleKeys[key] = action;
            }
        }
    }

    const sequences = Object.create(null);
    const sequencePrefixes = new Set();
    if (raw.sequences && typeof raw.sequences === 'object') {
        for (const [seq, action] of Object.entries(raw.sequences)) {
            if (typeof seq === 'string' && seq.length === 2 && typeof action === 'string' && action) {
                sequences[seq] = action;
                sequencePrefixes.add(seq[0]);
            }
        }
    }

    const timeout = Number.isFinite(raw.sequenceTimeoutMs) && raw.sequenceTimeoutMs > 0
        ? raw.sequenceTimeoutMs
        : 500;

    return {
        singleKeys,
        sequences,
        sequencePrefixes,
        sequenceTimeoutMs: timeout
    };
}

function clearPendingVimPrefix() {
    pendingVimPrefix = '';
    pendingVimPrefixTime = 0;
    if (pendingVimPrefixTimer !== null) {
        clearTimeout(pendingVimPrefixTimer);
        pendingVimPrefixTimer = null;
    }
}

let activeVimKeymap = normaliseCompiledVimKeymap(
    guestBootstrap && guestBootstrap.vimKeybinds ? guestBootstrap.vimKeybinds : null
);

function applyCompiledVimKeymap(compiled) {
    clearPendingVimPrefix();
    activeVimKeymap = normaliseCompiledVimKeymap(compiled);
}

if (!guestBootstrap || !guestBootstrap.vimKeybinds) {
    if (typeof ipcRenderer.invoke === 'function') {
        ipcRenderer.invoke('get-compiled-vim-keybinds')
            .then((compiled) => {
                if (compiled) applyCompiledVimKeymap(compiled);
            })
            .catch(() => {});
    }
}

ipcRenderer.on('vim-keybinds-updated', (_event, compiled) => {
    applyCompiledVimKeymap(compiled);
});

// Host passthrough mode synchronisation
ipcRenderer.on('set-passthrough-mode', (_event, enabled) => {
    clearPendingVimPrefix();
    isPassthroughMode = !!enabled;
});

let isGlancePreview = false;
ipcRenderer.on('set-glance-preview', (_event, enabled) => {
    isGlancePreview = Boolean(enabled);
});

// Guest input focus tracking for Insert mode indicator
let lastInputFocusState = false;
function setInputFocusState(focused) {
    const nextState = !!focused;
    if (nextState !== lastInputFocusState) {
        lastInputFocusState = nextState;
        try { ipcRenderer.sendToHost('guest-input-focus', nextState); } catch (err) {}
    }
}

document.addEventListener('focusin', (e) => {
    if (isEventInEditable(e)) {
        clearPendingVimPrefix();
        setInputFocusState(true);
    }
}, true);

document.addEventListener('focusout', () => {
    setTimeout(() => {
        const deepActive = getDeepActiveElement();
        if (!isEditableElement(deepActive) && !isEditableElement(document.activeElement) && !isExplicitInsert) {
            setInputFocusState(false);
        }
    }, 10);
}, true);

// Guest hints tracking for Hints mode indicator
try {
    let lastHintsState = false;
    const notifyHintsState = () => {
        const active = !!document.getElementById('mise-hint-layer');
        if (active !== lastHintsState) {
            lastHintsState = active;
            try { ipcRenderer.sendToHost('guest-hints-state', active); } catch (err) {}
        }
    };

    const attachHintObserver = () => {
        const targetNode = document.documentElement || document.body;
        if (!targetNode) return;
        const observer = new MutationObserver(notifyHintsState);
        observer.observe(targetNode, { childList: true });
    };

    if (document.documentElement || document.body) {
        attachHintObserver();
    } else {
        document.addEventListener('DOMContentLoaded', attachHintObserver);
    }
} catch (err) {}

// Scroll target detection
function getScrollTarget() {
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) {
        if (active.scrollHeight > active.clientHeight || active.scrollWidth > active.clientWidth) {
            const style = window.getComputedStyle(active);
            if (/(auto|scroll)/.test(style.overflow + style.overflowY)) {
                return active;
            }
        }
    }
    return document.scrollingElement || document.documentElement || document.body || window;
}

function scrollPageBy(dx, dy) {
    const target = getScrollTarget();
    if (target && typeof target.scrollBy === 'function') {
        target.scrollBy({ left: dx, top: dy, behavior: 'auto' });
    } else {
        window.scrollBy({ left: dx, top: dy, behavior: 'auto' });
    }
}

function scrollPageTo(x, y) {
    const target = getScrollTarget();
    if (target && typeof target.scrollTo === 'function') {
        target.scrollTo({ left: x, top: y, behavior: 'auto' });
    } else {
        window.scrollTo({ left: x, top: y, behavior: 'auto' });
    }
}

const consumedNormalKeys = new Set();

// Modal navigation engine keydown listener
window.addEventListener('keydown', (e) => {
    if (!e || !e.isTrusted) return;
    // Passthrough toggle chord: Shift + Escape
    if (e.shiftKey && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        isPassthroughMode = !isPassthroughMode;
        try { ipcRenderer.sendToHost('guest-passthrough-state', isPassthroughMode); } catch (err) {}
        return;
    }

    // In passthrough mode, let all keystrokes pass directly to guest application
    if (isPassthroughMode) {
        return;
    }

    // Ctrl+Enter (or Cmd+Enter) promotes Glance preview to a permanent tab
    if (isGlancePreview && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        try { ipcRenderer.sendToHost('normal-mode-action', 'promote-peek'); } catch (err) {}
        return;
    }

    const activeEl = document.activeElement;
    const deepActive = getDeepActiveElement();
    const inEditable = isEventInEditable(e);

    // Escape key exits reader view, input fields and explicit insert mode
    if (e.key === 'Escape') {
        clearPendingVimPrefix();
        const readerOverlay = document.getElementById('mise-reader-overlay');
        if (readerOverlay) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            readerOverlay.remove();
            document.documentElement.style.overflow = '';
            try { ipcRenderer.sendToHost('reader-view-toggled', { active: false }); } catch (err) {}
            return;
        }
        if (inEditable) {
            if (deepActive && typeof deepActive.blur === 'function') {
                deepActive.blur();
            }
            if (activeEl && typeof activeEl.blur === 'function') {
                activeEl.blur();
            }
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
        }
        if (isExplicitInsert) {
            isExplicitInsert = false;
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            setInputFocusState(false);
            return;
        }
        setInputFocusState(false);
        try { ipcRenderer.sendToHost('normal-mode-action', 'escape'); } catch (err) {}
        return;
    }

    // F8 toggles Interactive TUI Mode directly
    if (e.key === 'F8') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        try { ipcRenderer.sendToHost('normal-mode-action', 'toggle-tui-mode'); } catch (err) {}
        return;
    }

    // F9 toggles Reader View directly
    if (e.key === 'F9') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        try { ipcRenderer.sendToHost('normal-mode-action', 'toggle-reader-view'); } catch (err) {}
        return;
    }

    // In editable elements or explicit insert mode, allow normal typing
    if (inEditable || isExplicitInsert) {
        return;
    }

    // Modifiers check: pass through standard chords to host keybinds
    if (e.ctrlKey || e.altKey || e.metaKey) {
        return;
    }

    // Pass through if link hints overlay is actively consuming keystrokes
    if (document.getElementById('mise-hint-layer')) {
        return;
    }

    const key = e.key;
    if (typeof key !== 'string' || !key || VIM_IGNORED_KEYS.has(key)) {
        return;
    }

    function consumeEvent(evt) {
        const keyId = evt.code || evt.key;
        if (keyId) consumedNormalKeys.add(keyId);
        evt.preventDefault();
        evt.stopPropagation();
        evt.stopImmediatePropagation();
    }

    function executeVimAction(actionId) {
        switch (actionId) {
            case 'scroll-down':
                scrollPageBy(0, 80);
                break;
            case 'scroll-up':
                scrollPageBy(0, -80);
                break;
            case 'scroll-left':
                scrollPageBy(-80, 0);
                break;
            case 'scroll-right':
                scrollPageBy(80, 0);
                break;
            case 'scroll-top':
                scrollPageTo(0, 0);
                break;
            case 'scroll-bottom': {
                const target = getScrollTarget();
                const maxY = Math.max(
                    document.body ? document.body.scrollHeight : 0,
                    document.documentElement ? document.documentElement.scrollHeight : 0,
                    target ? (target.scrollHeight || 0) : 0
                );
                scrollPageTo(0, maxY);
                break;
            }
            case 'enter-insert':
                clearPendingVimPrefix();
                isExplicitInsert = true;
                setInputFocusState(true);
                break;
            case 'yank-url':
                try {
                    let currentUrl = window.location.href;
                    if (isCanonicalAssetPage('get-pdf-viewer-path')) {
                        try {
                            const parsed = new URL(currentUrl);
                            const fileParam = parsed.searchParams.get('file');
                            if (fileParam) currentUrl = fileParam;
                        } catch (urlErr) {}
                    }
                    navigator.clipboard.writeText(currentUrl).catch(() => {});
                    ipcRenderer.sendToHost('normal-mode-action', 'yank-url', currentUrl);
                } catch (err) {}
                break;
            default:
                try { ipcRenderer.sendToHost('normal-mode-action', actionId); } catch (err) {}
                break;
        }
    }

    const now = Date.now();
    if (pendingVimPrefix && (now - pendingVimPrefixTime) < activeVimKeymap.sequenceTimeoutMs) {
        const seq = pendingVimPrefix + key;
        const seqAction = Object.hasOwn(activeVimKeymap.sequences, seq) ? activeVimKeymap.sequences[seq] : null;
        clearPendingVimPrefix();
        if (seqAction) {
            consumeEvent(e);
            executeVimAction(seqAction);
            return;
        }
    } else if (pendingVimPrefix) {
        clearPendingVimPrefix();
    }

    if (key.length === 1 && activeVimKeymap.sequencePrefixes.has(key)) {
        consumeEvent(e);
        pendingVimPrefix = key;
        pendingVimPrefixTime = now;
        pendingVimPrefixTimer = setTimeout(() => {
            clearPendingVimPrefix();
        }, activeVimKeymap.sequenceTimeoutMs);
        if (typeof pendingVimPrefixTimer.unref === 'function') pendingVimPrefixTimer.unref();
        return;
    }

    if (key.length === 1 && Object.hasOwn(activeVimKeymap.singleKeys, key)) {
        consumeEvent(e);
        executeVimAction(activeVimKeymap.singleKeys[key]);
        return;
    }
}, true);

window.addEventListener('keyup', (e) => {
    if (!e || !e.isTrusted) return;
    const keyId = e.code || e.key;
    if (keyId && consumedNormalKeys.has(keyId)) {
        consumedNormalKeys.delete(keyId);
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
    }
}, true);

window.addEventListener('blur', () => {
    consumedNormalKeys.clear();
});

ipcRenderer.on('mise:autofill-credentials', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.expectedOrigin !== 'string' || window.location.origin !== payload.expectedOrigin) {
        return;
    }

    const setNativeInputValue = (inputEl, value) => {
        if (!inputEl || typeof value !== 'string') return;
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        if (descriptor && typeof descriptor.set === 'function') {
            descriptor.set.call(inputEl, value);
        } else {
            inputEl.value = value;
        }
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const isVisibleInput = (el) => {
        if (!el || el.disabled || el.readOnly) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    };

    const passwordInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisibleInput);
    const activeEl = document.activeElement;
    let targetPassword = passwordInputs.find(el => el === activeEl) || passwordInputs[0] || null;

    let targetUser = null;
    if (targetPassword && targetPassword.form) {
        const formInputs = Array.from(targetPassword.form.querySelectorAll('input')).filter(isVisibleInput);
        const pwIndex = formInputs.indexOf(targetPassword);
        for (let i = pwIndex - 1; i >= 0; i--) {
            const t = (formInputs[i].type || 'text').toLowerCase();
            if (t === 'text' || t === 'email' || t === 'tel' || t === 'username') {
                targetUser = formInputs[i];
                break;
            }
        }
    } else if (activeEl && activeEl.tagName === 'INPUT' && isVisibleInput(activeEl)) {
        const activeType = (activeEl.type || 'text').toLowerCase();
        if (activeType === 'text' || activeType === 'email' || activeType === 'tel') {
            targetUser = activeEl;
        }
    }

    if (!targetUser && !targetPassword) {
        const fallbackUsers = Array.from(document.querySelectorAll('input[type="email"], input[autocomplete="username"], input[type="text"]')).filter(isVisibleInput);
        targetUser = fallbackUsers[0] || null;
    }

    if (targetUser && typeof payload.username === 'string' && payload.username) {
        setNativeInputValue(targetUser, payload.username);
    }
    if (targetPassword && typeof payload.password === 'string' && payload.password) {
        setNativeInputValue(targetPassword, payload.password);
        targetPassword.focus();
    } else if (targetUser) {
        targetUser.focus();
    }
});
