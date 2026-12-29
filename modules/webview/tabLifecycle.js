// modules/webview/tabLifecycle.js
// Guest webview lifecycle extensions: content injection, reader view distillation, and shield controls

import { state } from '../state.js';
import { getActiveWebview } from '../utils.js';
import { setTargetUrl, updateReaderViewButtonUI, updateUserContentBadge } from '../statusBar.js';
import { exportArticleToNotes, exportArticleToExternalApp, openNotesInExternalApp } from '../overlays/notes.js';
import { buildUserScriptWrapper } from '../userScriptShim.js';
import { setWebviewTuiMode } from '../tuiMode.js';
import { destroyGuestWebview, handleWebviewCrash, createWebView } from './factory.js';

export { destroyGuestWebview, handleWebviewCrash, createWebView };

export const READER_EXTRACT_SCRIPT = `(function() {
    var overlay = document.getElementById('mise-reader-overlay');
    if (overlay && overlay.shadowRoot) {
        var title = overlay.shadowRoot.querySelector('.article-title')?.textContent || document.title;
        var byline = overlay.shadowRoot.querySelector('.article-byline')?.textContent || '';
        var body = overlay.shadowRoot.querySelector('.article-body')?.innerText || '';
        var pill = overlay.shadowRoot.querySelector('.article-domain-pill')?.textContent || window.location.hostname;
        return {
            isReader: true,
            title: title,
            byline: byline,
            url: window.location.href,
            siteName: pill,
            textContent: body
        };
    }
    var selected = window.getSelection() ? window.getSelection().toString() : '';
    return {
        isReader: false,
        title: document.title,
        url: window.location.href,
        siteName: window.location.hostname,
        textContent: selected || ''
    };
})()`;

export const READER_TRANSLATE_EXTRACT_SCRIPT = `(function() {
    var overlay = document.getElementById('mise-reader-overlay');
    if (!overlay || !overlay.shadowRoot) return null;
    var root = overlay.shadowRoot;
    var titleEl = root.querySelector('.article-title');
    var bodyEl = root.querySelector('.article-body');
    if (!bodyEl) return null;
    var selector = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption';
    var candidates = Array.from(bodyEl.querySelectorAll(selector));
    var blocks = [];
    for (var i = 0; i < candidates.length; i++) {
        var el = candidates[i];
        if (el.querySelector(selector)) continue;
        if ((el.textContent || '').trim()) {
            blocks.push(el.textContent);
        }
    }
    return {
        title: titleEl ? (titleEl.textContent || '') : '',
        blocks: blocks
    };
})()`;

function buildReaderApplyScript(title, blocks, btnLabel, btnActive, btnDisabled) {
    return `(function() {
        var overlay = document.getElementById('mise-reader-overlay');
        if (!overlay || !overlay.shadowRoot) return false;
        var root = overlay.shadowRoot;
        var titleEl = root.querySelector('.article-title');
        if (titleEl && ${JSON.stringify(typeof title === 'string')}) {
            titleEl.textContent = ${JSON.stringify(title || '')};
        }
        var blocksData = ${JSON.stringify(Array.isArray(blocks) ? blocks : null)};
        if (blocksData) {
            var bodyEl = root.querySelector('.article-body');
            if (bodyEl) {
                var selector = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption';
                var candidates = Array.from(bodyEl.querySelectorAll(selector));
                var targets = [];
                for (var i = 0; i < candidates.length; i++) {
                    var el = candidates[i];
                    if (!el.querySelector(selector) && (el.textContent || '').trim()) {
                        targets.push(el);
                    }
                }
                for (var j = 0; j < targets.length && j < blocksData.length; j++) {
                    targets[j].textContent = blocksData[j];
                }
            }
        }
        var btn = root.querySelector('.translate-reader-btn');
        if (btn) {
            btn.textContent = ${JSON.stringify(btnLabel)};
            btn.classList.toggle('active', ${JSON.stringify(Boolean(btnActive))});
            btn.disabled = ${JSON.stringify(Boolean(btnDisabled))};
        }
        return true;
    })()`;
}

function buildReaderToastScript(message) {
    return `(function() {
        var overlay = document.getElementById('mise-reader-overlay');
        if (!overlay || !overlay.shadowRoot) return false;
        var toast = overlay.shadowRoot.querySelector('.reader-toast');
        if (!toast) return false;
        toast.textContent = ${JSON.stringify(String(message || ''))};
        toast.style.display = 'block';
        clearTimeout(toast.__miseTimer);
        toast.__miseTimer = setTimeout(function() { toast.style.display = 'none'; }, 3000);
        return true;
    })()`;
}

export async function toggleReaderViewOnActiveTab() {
    const activeWv = getActiveWebview();
    if (!activeWv || typeof activeWv.executeJavaScript !== 'function') return;
    try {
        if (!activeWv.__miseReaderActive && activeWv.__miseTuiModeEnabled) {
            await setWebviewTuiMode(activeWv, false);
        }
        activeWv.__miseReaderTranslationCache = null;
        activeWv.__miseReaderTranslating = false;
        const readerCode = await window.miseAPI.readReaderCode();
        if (!readerCode) return;
        const res = await activeWv.executeJavaScript(readerCode, false);
        if (res) {
            activeWv.__miseReaderActive = !!res.active;
            updateReaderViewButtonUI(!!res.active);
            if (res.error) {
                setTargetUrl(`Reader View: ${res.error}`, 3000);
            } else if (res.active) {
                const titleStr = res.title ? `: ${res.title.slice(0, 45)}...` : '';
                setTargetUrl(`Reader View Active (F9 or Esc to exit)${titleStr}`, 3500);
            } else {
                setTargetUrl('Reader View Closed', 2000);
            }
        }
    } catch (err) {
        console.error('Failed to execute reader view:', err);
    }
}

export async function handleReaderTranslateRequest(webview) {
    if (!webview || !webview.__miseReaderActive || webview.__miseReaderTranslating) return;
    if (typeof webview.executeJavaScript !== 'function') return;

    const cache = webview.__miseReaderTranslationCache;
    if (cache) {
        cache.showingTranslated = !cache.showingTranslated;
        const title = cache.showingTranslated ? cache.translatedTitle : cache.originalTitle;
        const blocks = cache.showingTranslated ? cache.translatedBlocks : cache.originalBlocks;
        const label = cache.showingTranslated ? '✓ Original' : '🌐 Translate';
        await webview.executeJavaScript(buildReaderApplyScript(title, blocks, label, cache.showingTranslated, false), false).catch(() => {});
        return;
    }

    const cfg = (window.miseAPI && typeof window.miseAPI.getTranslationConfig === 'function')
        ? await window.miseAPI.getTranslationConfig().catch(() => null)
        : null;
    if (!cfg || cfg.enabled !== true) {
        await webview.executeJavaScript(buildReaderToastScript('Translation is disabled in Preferences.'), false).catch(() => {});
        if (typeof setTargetUrl === 'function') setTargetUrl('Translation is disabled in Preferences.', 3000);
        return;
    }

    if (!window.miseAPI || typeof window.miseAPI.translateText !== 'function') return;
    webview.__miseReaderTranslating = true;

    try {
        await webview.executeJavaScript(buildReaderApplyScript(null, null, 'Translating...', false, true), false).catch(() => {});
        const extracted = await webview.executeJavaScript(READER_TRANSLATE_EXTRACT_SCRIPT, false);
        if (!extracted || typeof extracted.title !== 'string' || !Array.isArray(extracted.blocks)) {
            await webview.executeJavaScript(buildReaderApplyScript(null, null, '🌐 Translate', false, false), false).catch(() => {});
            return;
        }

        const allItems = [extracted.title, ...extracted.blocks];
        const translatedAll = [];
        const chunks = [];
        let curChunk = [];
        let curChars = 0;
        for (const item of allItems) {
            if (curChunk.length >= 100 || (curChunk.length > 0 && curChars + item.length > 40000)) {
                chunks.push(curChunk);
                curChunk = [];
                curChars = 0;
            }
            curChunk.push(item);
            curChars += item.length;
        }
        if (curChunk.length > 0) chunks.push(curChunk);

        for (const chunk of chunks) {
            const res = await window.miseAPI.translateText(chunk);
            if (!res || res.disabled) {
                const msg = (res && res.error) || 'Translation is disabled in Preferences.';
                await webview.executeJavaScript(buildReaderApplyScript(null, null, '🌐 Translate', false, false), false).catch(() => {});
                await webview.executeJavaScript(buildReaderToastScript(msg), false).catch(() => {});
                return;
            }
            if (!res.ok || !Array.isArray(res.translatedTexts) || res.translatedTexts.length !== chunk.length) {
                const msg = (res && res.error) || 'Reader translation failed.';
                await webview.executeJavaScript(buildReaderApplyScript(null, null, '🌐 Translate', false, false), false).catch(() => {});
                await webview.executeJavaScript(buildReaderToastScript(msg), false).catch(() => {});
                return;
            }
            translatedAll.push(...res.translatedTexts);
        }

        const translatedTitle = translatedAll[0] ?? extracted.title;
        const translatedBlocks = translatedAll.slice(1);
        webview.__miseReaderTranslationCache = {
            originalTitle: extracted.title,
            originalBlocks: extracted.blocks,
            translatedTitle,
            translatedBlocks,
            showingTranslated: true
        };
        await webview.executeJavaScript(buildReaderApplyScript(translatedTitle, translatedBlocks, '✓ Original', true, false), false).catch(() => {});
    } catch (err) {
        await webview.executeJavaScript(buildReaderApplyScript(null, null, '🌐 Translate', false, false), false).catch(() => {});
        await webview.executeJavaScript(buildReaderToastScript('Reader translation failed.'), false).catch(() => {});
    } finally {
        webview.__miseReaderTranslating = false;
    }
}

export async function handleReaderExportRequest(webview, exportType) {
    if (!webview || !webview.__miseReaderActive) return;
    if (exportType !== 'notes' && exportType !== 'external') return;

    const now = Date.now();
    if (webview.__lastReaderExportTime && (now - webview.__lastReaderExportTime < 2000)) {
        return;
    }
    webview.__lastReaderExportTime = now;

    if (typeof webview.executeJavaScript !== 'function') return;
    try {
        const articleData = await webview.executeJavaScript(READER_EXTRACT_SCRIPT, false);
        if (!articleData) return;
        if (typeof articleData.title !== 'string' || typeof articleData.textContent !== 'string') {
            return;
        }
        articleData.title = articleData.title.slice(0, 300);
        articleData.textContent = articleData.textContent.slice(0, 200000);

        if (exportType === 'notes') {
            await exportArticleToNotes(articleData);
        } else if (exportType === 'external') {
            await exportArticleToExternalApp(articleData);
        }
    } catch (err) {
        console.error('Failed to export reader article:', err);
    }
}

export async function exportActiveTabToNotes() {
    const activeWv = getActiveWebview();
    if (!activeWv || typeof activeWv.executeJavaScript !== 'function') return;
    try {
        const articleData = await activeWv.executeJavaScript(READER_EXTRACT_SCRIPT, false);
        if (articleData) {
            await exportArticleToNotes(articleData);
        }
    } catch (err) {
        console.error('Failed to export tab to notes:', err);
    }
}

export async function exportActiveTabToExternal() {
    const activeWv = getActiveWebview();
    if (!activeWv || typeof activeWv.executeJavaScript !== 'function') return;
    try {
        const articleData = await activeWv.executeJavaScript(READER_EXTRACT_SCRIPT, false);
        if (articleData) {
            await exportArticleToExternalApp(articleData);
        }
    } catch (err) {
        console.error('Failed to export tab to external app:', err);
    }
}

export function extractHostname(url) {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return '';
    }
}

export function updateTabShieldStatus(tabLi, url, trustedDomains = []) {
    const shieldBtn = tabLi.querySelector('.tab-shield-btn');
    if (!shieldBtn) return;

    const host = extractHostname(url);
    if (!host || url.startsWith('about:') || url.startsWith('file:')) {
        shieldBtn.style.display = 'none';
        return;
    }

    shieldBtn.style.display = 'inline-flex';
    const isTrusted = trustedDomains.some(d => host === d || host.endsWith('.' + d));
    const icon = shieldBtn.querySelector('i');

    if (isTrusted) {
        if (icon) icon.className = 'fa-solid fa-shield shield-off';
        shieldBtn.title = 'Shields Down (Site is in Trusted Sites)';
    } else {
        if (icon) icon.className = 'fa-solid fa-shield-halved shield-on';
        shieldBtn.title = 'Shields Active (Full Protection)';
    }
}

export async function injectMatchingUserContent(webview, options = {}) {
    if (!webview || typeof webview.getURL !== 'function') return;
    const currentUrl = webview.getURL();
    if (!currentUrl || currentUrl.startsWith('about:') || currentUrl.startsWith('devtools:')) return;

    const phase = options.phase || 'all';
    const currentWS = (state.sessionState && state.sessionState.current_workspace) || '';
    const isPrivate = (typeof webview.getAttribute === 'function' && webview.getAttribute('partition') === 'MisePrivateProfile')
        || currentWS === 'Private';
    const workspaceArg = isPrivate ? 'Private' : currentWS;
    const fetchContent = isPrivate
        ? (window.miseAPI && typeof window.miseAPI.getUserStylesForUrl === 'function' ? window.miseAPI.getUserStylesForUrl : null)
        : (window.miseAPI && typeof window.miseAPI.getUserContentForUrl === 'function' ? window.miseAPI.getUserContentForUrl : null);
    if (!fetchContent) return;

    const navEpoch = webview.__miseNavigationEpoch || 0;

    try {
        const content = await fetchContent(currentUrl, workspaceArg);
        if (!content) return;

        // Abort if page navigated or started loading a new destination while awaiting IPC lookup
        if (webview.__miseNavigationEpoch !== navEpoch) return;
        if (typeof webview.getURL === 'function' && webview.getURL() !== currentUrl) return;

        if (phase !== 'document-start') {
            if (!webview.__miseInjectedCSSKeys) webview.__miseInjectedCSSKeys = [];
            if (typeof webview.removeInsertedCSS === 'function' && webview.__miseInjectedCSSKeys.length > 0) {
                for (const key of webview.__miseInjectedCSSKeys) {
                    try { await webview.removeInsertedCSS(key); } catch (e) {}
                }
                webview.__miseInjectedCSSKeys = [];
            }

            if (Array.isArray(content.styles)) {
                for (const item of content.styles) {
                    if (item.css && typeof webview.insertCSS === 'function') {
                        try {
                            const key = await webview.insertCSS(item.css);
                            if (key) webview.__miseInjectedCSSKeys.push(key);
                        } catch (e) {}
                    }
                }
            }
        }

        if (!webview.__miseInjectedScriptIds) {
            webview.__miseInjectedScriptIds = new Set();
        }

        if (!isPrivate && Array.isArray(content.scripts)) {
            for (const item of content.scripts) {
                const runAt = item.runAt || 'document-end';
                if (phase === 'document-start' && runAt !== 'document-start') {
                    continue;
                }
                const scriptId = item.scriptId || item.filename || item.name;
                if (webview.__miseInjectedScriptIds.has(scriptId)) {
                    continue;
                }
                if (item.code && typeof webview.executeJavaScript === 'function') {
                    webview.__miseInjectedScriptIds.add(scriptId);
                    const scriptWrapper = buildUserScriptWrapper(item, state.appVersion);
                    if (phase === 'dom-ready' && runAt === 'document-idle') {
                        setTimeout(() => {
                            if (webview.__miseNavigationEpoch === navEpoch) {
                                webview.executeJavaScript(scriptWrapper, false).catch(() => {});
                            }
                        }, 0);
                    } else {
                        webview.executeJavaScript(scriptWrapper, false).catch(() => {});
                    }
                }
            }
        }

        const activeWv = getActiveWebview();
        if (activeWv === webview && phase !== 'document-start') {
            updateUserContentBadge(currentUrl, isPrivate);
        }
    } catch (err) {}
}

export async function reapplyActiveUserStyles() {
    const currentWS = state.sessionState.current_workspace;
    const views = state.activeViewsCache[currentWS] || [];
    for (const wv of views) {
        if (!wv || typeof wv.getURL !== 'function' || typeof wv.insertCSS !== 'function') continue;
        const currentUrl = wv.getURL();
        if (!currentUrl || currentUrl.startsWith('about:') || currentUrl.startsWith('devtools:')) continue;
        const fetchStyles = (window.miseAPI && typeof window.miseAPI.getUserStylesForUrl === 'function')
            ? window.miseAPI.getUserStylesForUrl
            : (window.miseAPI && typeof window.miseAPI.getUserContentForUrl === 'function' ? window.miseAPI.getUserContentForUrl : null);
        if (!fetchStyles) continue;

        try {
            const content = await fetchStyles(currentUrl, currentWS);
            if (!content) continue;

            if (!wv.__miseInjectedCSSKeys) wv.__miseInjectedCSSKeys = [];
            if (typeof wv.removeInsertedCSS === 'function' && wv.__miseInjectedCSSKeys.length > 0) {
                for (const key of wv.__miseInjectedCSSKeys) {
                    try { await wv.removeInsertedCSS(key); } catch (e) {}
                }
                wv.__miseInjectedCSSKeys = [];
            }

            if (Array.isArray(content.styles)) {
                for (const item of content.styles) {
                    if (item.css) {
                        try {
                            const key = await wv.insertCSS(item.css);
                            if (key) wv.__miseInjectedCSSKeys.push(key);
                        } catch (e) {}
                    }
                }
            }
        } catch (err) {}
    }
}

export function attachShieldToggleListener(tabLi, webview) {
    const shieldBtn = tabLi.querySelector('.tab-shield-btn');
    if (!shieldBtn) return;

    if (typeof shieldBtn.__miseShieldClickHandler === 'function') {
        shieldBtn.removeEventListener('click', shieldBtn.__miseShieldClickHandler);
    }

    const onShieldClick = async (e) => {
        e.stopPropagation();
        const currentUrl = webview.getURL();
        const host = extractHostname(currentUrl);
        if (!host) return;

        let domains;
        if (state.trustedDomainsLoaded) {
            domains = Array.isArray(state.trustedDomains) ? [...state.trustedDomains] : [];
        } else {
            const cfg = (await window.miseAPI.getBrowserSettings()) || {};
            domains = Array.isArray(cfg.trusted_domains) ? [...cfg.trusted_domains] : [];
        }

        const isTrusted = domains.some(d => host === d || host.endsWith('.' + d));

        if (isTrusted) {
            domains = domains.filter(d => d !== host && !host.endsWith('.' + d));
        } else {
            domains.push(host);
        }

        if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
            await window.miseAPI.updateBrowserSettings({ trusted_domains: domains });
            state.trustedDomains = [...domains];
            state.trustedDomainsLoaded = true;
            updateTabShieldStatus(tabLi, currentUrl, domains);
            if (typeof webview.reload === 'function') {
                webview.reload();
            }
        }
    };

    shieldBtn.__miseShieldClickHandler = onShieldClick;
    shieldBtn.addEventListener('click', onShieldClick);
}
