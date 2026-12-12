// modules/overlays/sentinelPreview.js
// Trusted host-chrome pre-click risk pill and 300 ms hover-intent controller (100% textContent)

import { state } from '../state.js';
import { openSecurityConsole } from './securityConsole.js';

export const DWELL_MS = 300;
export const HIDE_GRACE_MS = 2000;

const PREVIEW_HOSTS = new Set([
    'raw.githubusercontent.com',
    'github.com',
    'gitlab.com',
    'codeberg.org',
    'gist.githubusercontent.com',
    'gist.github.com',
    'pastebin.com'
]);

const PASTEBIN_RESERVED_PATHS = new Set([
    'login', 'signup', 'archive', 'tools', 'faq', 'api', 'pro', 'doc_api',
    'settings', 'messages', 'search', 'trends', 'languages', 'about',
    'contact', 'privacy', 'terms', 'dmca', 'raw', 'dl', 'clone', 'embed', 'print'
]);

export function isCandidatePreviewUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.startsWith('https://')) return false;
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return false;
    }
    if (parsed.protocol !== 'https:') return false;

    const host = parsed.hostname.toLowerCase();
    if (!PREVIEW_HOSTS.has(host)) return false;

    const pathname = parsed.pathname;
    if (host === 'raw.githubusercontent.com') {
        return /^\/[^/]+\/[^/]+\/[^/]+\/.+$/.test(pathname);
    }
    if (host === 'github.com') {
        return /^\/[^/]+\/[^/]+\/(?:blob|raw)\/.+$/.test(pathname);
    }
    if (host === 'gitlab.com') {
        return pathname.includes('/-/blob/') || pathname.includes('/-/raw/');
    }
    if (host === 'codeberg.org') {
        return /\/(?:src|raw)\/(?:branch|tag|commit)\/.+/.test(pathname);
    }
    if (host === 'gist.githubusercontent.com') {
        return /^\/[^/]+\/[0-9a-f]+\/raw/i.test(pathname);
    }
    if (host === 'gist.github.com') {
        return /^\/[^/]+\/[0-9a-f]+(?:\/raw.*)?\/?$/i.test(pathname);
    }
    if (host === 'pastebin.com') {
        if (/^\/raw\/[A-Za-z0-9]{4,32}\/?$/.test(pathname)) return true;
        const pageMatch = /^\/([A-Za-z0-9]{4,32})\/?$/.exec(pathname);
        return Boolean(pageMatch && !PASTEBIN_RESERVED_PATHS.has(pageMatch[1].toLowerCase()));
    }
    return false;
}

function formatShortTarget(rawUrl) {
    try {
        const u = new URL(rawUrl);
        const text = `${u.hostname}${u.pathname}`;
        return text.length > 52 ? `${text.slice(0, 49)}...` : text;
    } catch {
        return String(rawUrl || '').slice(0, 52);
    }
}

export function createPreclickPreviewController(deps = {}) {
    const getState = deps.getState || (() => state);
    const previewUrl = deps.previewUrl || ((payload) => {
        if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.sentinelPreviewUrl === 'function') {
            return window.miseAPI.sentinelPreviewUrl(payload);
        }
        return Promise.resolve({ status: 'disabled' });
    });
    const openConsole = deps.openConsole || ((opts) => openSecurityConsole(opts));
    const setTimer = deps.setTimer || ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = deps.clearTimer || ((id) => clearTimeout(id));
    const doc = deps.doc !== undefined ? deps.doc : (typeof document !== 'undefined' ? document : null);
    const win = deps.win !== undefined ? deps.win : (typeof window !== 'undefined' ? window : null);
    const getContainer = deps.getContainer || (() => (doc ? doc.getElementById('webview-container') : null));

    let dwellTimer = null;
    let hideTimer = null;
    let pendingUrl = '';
    let activeResultUrl = '';
    let requestEpoch = 0;
    let pillEl = null;
    let isPointerInsidePill = false;
    let globalListenersBound = false;

    function clearDwellTimer() {
        if (dwellTimer !== null) {
            clearTimer(dwellTimer);
            dwellTimer = null;
        }
        pendingUrl = '';
    }

    function clearHideTimer() {
        if (hideTimer !== null) {
            clearTimer(hideTimer);
            hideTimer = null;
        }
    }

    function clearElement(el) {
        if (!el) return;
        while (el.firstChild) el.removeChild(el.firstChild);
    }

    function makeTextEl(tag, className, text) {
        const el = doc.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined && text !== null) el.textContent = String(text);
        return el;
    }

    function hidePill() {
        clearHideTimer();
        activeResultUrl = '';
        isPointerInsidePill = false;
        if (pillEl) {
            pillEl.style.display = 'none';
            clearElement(pillEl);
        }
    }

    function cancel() {
        requestEpoch += 1;
        clearDwellTimer();
        hidePill();
    }

    function bindGlobalListeners() {
        if (globalListenersBound || !win || typeof win.addEventListener !== 'function') return;
        globalListenersBound = true;
        win.addEventListener('wheel', () => cancel(), { passive: true });
        win.addEventListener('keydown', (e) => {
            if (e && e.key === 'Escape') cancel();
        });
    }

    function ensurePillElement() {
        if (!doc) return null;
        const container = getContainer();
        if (!container) return null;

        if (!pillEl || pillEl.parentNode !== container) {
            const existing = doc.getElementById ? doc.getElementById('SentinelPreviewPill') : null;
            pillEl = existing || doc.createElement('div');
            pillEl.id = 'SentinelPreviewPill';
            pillEl.className = 'sentinel-preview-pill';
            pillEl.setAttribute('role', 'status');
            pillEl.setAttribute('aria-live', 'polite');
            pillEl.style.display = 'none';
            pillEl.addEventListener('mouseenter', () => {
                isPointerInsidePill = true;
                clearHideTimer();
            });
            pillEl.addEventListener('mouseleave', () => {
                isPointerInsidePill = false;
                hidePill();
            });
            if (pillEl.parentNode !== container) {
                container.appendChild(pillEl);
            }
        }
        bindGlobalListeners();
        return pillEl;
    }

    function renderLoading(targetUrl) {
        const el = ensurePillElement();
        if (!el) return;
        clearElement(el);
        el.className = 'sentinel-preview-pill scanning';

        const header = makeTextEl('div', 'sentinel-preview-header');
        header.appendChild(makeTextEl('span', 'sentinel-preview-badge scanning', 'Checking'));
        header.appendChild(makeTextEl('span', 'sentinel-preview-target', formatShortTarget(targetUrl)));
        const closeBtn = makeTextEl('button', 'sentinel-preview-close', '×');
        closeBtn.type = 'button';
        closeBtn.title = 'Dismiss preview';
        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            cancel();
        });
        header.appendChild(closeBtn);
        el.appendChild(header);
        el.appendChild(makeTextEl('div', 'sentinel-preview-summary', 'Scanning remote target with Mise Sentinel...'));
        el.style.display = 'flex';
    }

    function renderResult(result, targetUrl) {
        const el = ensurePillElement();
        if (!el) return;
        clearElement(el);

        const level = result && result.severity && result.severity.level ? result.severity.level : 'notice';
        const label = result && result.severity && result.severity.label ? result.severity.label : 'Notice';
        const isTooLarge = result && result.status === 'too-large';
        const badgeLevel = isTooLarge ? 'notice' : level;
        const badgeLabel = isTooLarge ? 'Too Large' : label;

        el.className = `sentinel-preview-pill ${badgeLevel}`;

        const header = makeTextEl('div', 'sentinel-preview-header');
        header.appendChild(makeTextEl('span', `sentinel-preview-badge ${badgeLevel}`, badgeLabel));
        header.appendChild(makeTextEl('span', 'sentinel-preview-target', formatShortTarget(result.url || targetUrl)));
        const closeBtn = makeTextEl('button', 'sentinel-preview-close', '×');
        closeBtn.type = 'button';
        closeBtn.title = 'Dismiss preview';
        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            cancel();
        });
        header.appendChild(closeBtn);
        el.appendChild(header);

        const ruleIds = Array.isArray(result && result.ruleIds) ? result.ruleIds : [];
        if (ruleIds.length > 0) {
            const rulesRow = makeTextEl('div', 'sentinel-preview-rules');
            for (let i = 0; i < ruleIds.length; i += 1) {
                const fullId = ruleIds[i];
                const compactId = fullId.replace(/^SENTINEL-/, '');
                const tag = makeTextEl('span', 'sentinel-preview-rule-tag', compactId);
                tag.title = fullId;
                rulesRow.appendChild(tag);
            }
            el.appendChild(rulesRow);
        }

        const summaryText = isTooLarge
            ? 'Remote file exceeds 256 KiB pre-click preview cap.'
            : (result.summary || 'No known threats or suspicious patterns detected.');
        el.appendChild(makeTextEl('div', 'sentinel-preview-summary', summaryText));

        if ((result && result.report) || isTooLarge) {
            const actions = makeTextEl('div', 'sentinel-preview-actions');
            const inspectBtn = makeTextEl('button', 'sentinel-preview-inspect-btn', 'Inspect in Security Console');
            inspectBtn.type = 'button';
            inspectBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                hidePill();
                if (result && result.report) {
                    openConsole({ report: result.report, tab: 'report' });
                } else {
                    openConsole({ remoteUrl: result.url || targetUrl, tab: 'scanner' });
                }
            });
            actions.appendChild(inspectBtn);
            el.appendChild(actions);
        }

        activeResultUrl = targetUrl;
        el.style.display = 'flex';
    }

    function scheduleHideGrace() {
        if (!pillEl || pillEl.style.display === 'none' || isPointerInsidePill) return;
        clearHideTimer();
        hideTimer = setTimer(() => {
            hideTimer = null;
            if (!isPointerInsidePill) {
                hidePill();
            }
        }, HIDE_GRACE_MS);
    }

    function handleTargetUrlHover(rawUrl, opts = {}) {
        const s = getState() || {};
        const isPrivate = Boolean(
            opts.isPrivate ||
            opts.partition === 'MisePrivateProfile' ||
            s.globalPrivateModeActive
        );
        if (!s.sentinelEnabled || !s.sentinelPreclickPreview || isPrivate) {
            cancel();
            return;
        }
        bindGlobalListeners();

        if (!rawUrl || !isCandidatePreviewUrl(rawUrl)) {
            requestEpoch += 1;
            clearDwellTimer();
            if (activeResultUrl) {
                scheduleHideGrace();
            } else {
                hidePill();
            }
            return;
        }

        clearHideTimer();
        if (rawUrl === pendingUrl && dwellTimer !== null) {
            return;
        }
        if (rawUrl === activeResultUrl && pillEl && pillEl.style.display !== 'none') {
            return;
        }

        requestEpoch += 1;
        const myEpoch = requestEpoch;
        clearDwellTimer();
        pendingUrl = rawUrl;

        dwellTimer = setTimer(async () => {
            dwellTimer = null;
            if (myEpoch !== requestEpoch) return;

            const currentState = getState() || {};
            if (!currentState.sentinelEnabled || !currentState.sentinelPreclickPreview || currentState.globalPrivateModeActive) {
                return;
            }

            renderLoading(rawUrl);

            try {
                const res = await previewUrl({
                    url: rawUrl,
                    isPrivate: false,
                    partition: opts.partition || ''
                });
                if (myEpoch !== requestEpoch) return;

                if (res && (res.status === 'ok' || res.status === 'too-large')) {
                    renderResult(res, rawUrl);
                } else {
                    hidePill();
                }
            } catch {
                if (myEpoch === requestEpoch) {
                    hidePill();
                }
            }
        }, DWELL_MS);
    }

    return {
        handleTargetUrlHover,
        cancel
    };
}

let defaultController = null;

function getDefaultController() {
    if (!defaultController) {
        defaultController = createPreclickPreviewController();
    }
    return defaultController;
}

export function handleTargetUrlHover(rawUrl, opts = {}) {
    return getDefaultController().handleTargetUrlHover(rawUrl, opts);
}

export function cancelSentinelPreclickPreview() {
    if (defaultController) {
        defaultController.cancel();
    }
}
