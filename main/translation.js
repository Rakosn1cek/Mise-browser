const config = require('./config');
const { isLocalOrPrivateHost } = require('./urlUtils');
const {
    GOOGLE_GTX_ENDPOINT,
    translateLibreTranslate,
    translateLingva,
    translateMozhi,
    translateGoogleScrubbed
} = require('./translationProviders');

let electronNet = null;
try {
    const electron = require('electron');
    if (electron && electron.net && typeof electron.net.fetch === 'function') electronNet = electron.net;
} catch (_) {}

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_TEXT_CHARS = 50000;
const MAX_BATCH_ITEMS = 120;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const TRANSLATION_LANG_REGEX = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const SCRUBBED_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

/** Validates that a translation endpoint is a non-empty HTTP or HTTPS URL without credentials. */
function validateEndpointUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 512) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (!parsed.hostname || parsed.username || parsed.password) return null;
        return trimmed.replace(/\/+$/, '');
    } catch (_) { return null; }
}

async function readResponseTextWithLimit(response, maxBytes) {
    const contentLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new Error('Translation response exceeded maximum allowed size.');
    }
    if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
                total += chunk.byteLength;
                if (total > maxBytes) {
                    await reader.cancel().catch(() => {});
                    throw new Error('Translation response exceeded maximum allowed size.');
                }
                chunks.push(chunk);
            }
        } finally {
            if (typeof reader.releaseLock === 'function') {
                try { reader.releaseLock(); } catch (_) {}
            }
        }
        return Buffer.concat(chunks, total).toString('utf8');
    }
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
        throw new Error('Translation response exceeded maximum allowed size.');
    }
    return text;
}

/** Executes a cookie-less, header-scrubbed JSON fetch with bounded manual redirects. */
async function scrubbedFetch(url, options = {}) {
    let currentUrl = validateEndpointUrl(url);
    if (!currentUrl) throw new Error('Invalid translation request URL.');
    const initialIsPrivate = isLocalOrPrivateHost(new URL(currentUrl).hostname);
    const fetchImpl = options.fetchFn || (electronNet ? electronNet.fetch.bind(electronNet) : globalThis.fetch);
    if (typeof fetchImpl !== 'function') throw new Error('Fetch implementation unavailable.');
    const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (timer && typeof timer.unref === 'function') timer.unref();

    let method = options.method || 'GET';
    let body = options.body;

    try {
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            const headers = { 'Accept': 'application/json', 'User-Agent': SCRUBBED_USER_AGENT };
            if (body !== undefined) headers['Content-Type'] = 'application/json';
            const response = await fetchImpl(currentUrl, {
                method, headers, body, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'manual', signal: controller.signal
            });
            if (response.status >= 300 && response.status < 400) {
                const loc = response.headers && typeof response.headers.get === 'function' ? response.headers.get('location') : null;
                if (loc && hop < MAX_REDIRECTS) {
                    const nextUrl = validateEndpointUrl(new URL(loc, currentUrl).href);
                    if (!nextUrl) throw new Error('Translation redirect targeted an invalid URL.');
                    const curParsed = new URL(currentUrl);
                    const nextParsed = new URL(nextUrl);
                    if (curParsed.protocol === 'https:' && nextParsed.protocol === 'http:') {
                        throw new Error('Translation redirect blocked due to insecure HTTPS downgrade.');
                    }
                    if (!initialIsPrivate && isLocalOrPrivateHost(nextParsed.hostname)) {
                        throw new Error('Translation redirect blocked: target host is private or local.');
                    }
                    if ((response.status === 307 || response.status === 308) && nextParsed.origin !== curParsed.origin) {
                        throw new Error('Translation redirect blocked: cross-origin POST redirect is not permitted.');
                    }
                    currentUrl = nextUrl;
                    if (response.status === 301 || response.status === 302 || response.status === 303) {
                        method = 'GET';
                        body = undefined;
                    }
                    continue;
                }
                throw new Error('Translation endpoint returned too many redirects.');
            }
            const text = await readResponseTextWithLimit(response, MAX_RESPONSE_BYTES);
            let data = null;
            try { data = text ? JSON.parse(text) : null; } catch (_) {}
            return { ok: response.ok, status: response.status, data };
        }
        throw new Error('Translation endpoint returned too many redirects.');
    } catch (err) {
        if (err && err.name === 'AbortError') throw new Error('Translation request timed out.');
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

/** Translates a string or string array when explicitly enabled in configuration. */
async function translateText(textOrArray, options = {}) {
    const cfg = options.config || config.loadBrowserConfig();
    if (!cfg || cfg.translation_enabled !== true) return { ok: false, disabled: true, error: 'Translation is disabled in Preferences.' };
    const isBatch = Array.isArray(textOrArray);
    if (!isBatch && typeof textOrArray !== 'string') return { ok: false, error: 'Translation input must be a string or string array.' };
    if (isBatch && (textOrArray.length === 0 || textOrArray.length > MAX_BATCH_ITEMS || !textOrArray.every((s) => typeof s === 'string'))) {
        return { ok: false, error: 'Translation batch size or item types are invalid.' };
    }
    const totalChars = isBatch ? textOrArray.reduce((sum, s) => sum + s.length, 0) : textOrArray.length;
    if (totalChars === 0 || totalChars > MAX_TEXT_CHARS) {
        return { ok: false, error: totalChars === 0 ? 'No text provided for translation.' : 'Text exceeds maximum translation length.' };
    }
    const provider = cfg.translation_provider || 'libretranslate';
    const target = (typeof options.targetLang === 'string' && options.targetLang.trim()) ? options.targetLang.trim() : (cfg.translation_target_language || 'en');
    if (!TRANSLATION_LANG_REGEX.test(target)) {
        return { ok: false, error: 'Invalid target language code.' };
    }
    const apiKey = typeof cfg.translation_api_key === 'string' ? cfg.translation_api_key.trim() : '';
    const fetchOpts = { fetchFn: options.fetchFn, timeoutMs: options.timeoutMs };
    const endpoint = provider === 'google_scrubbed' ? GOOGLE_GTX_ENDPOINT : validateEndpointUrl(cfg.translation_endpoint);
    if (!endpoint) return { ok: false, error: 'Translation endpoint URL is not configured or invalid.' };

    try {
        let result;
        if (provider === 'google_scrubbed') result = await translateGoogleScrubbed(options.googleBaseUrl, textOrArray, target, fetchOpts, scrubbedFetch, validateEndpointUrl);
        else if (provider === 'mozhi') result = await translateMozhi(endpoint, textOrArray, target, fetchOpts, scrubbedFetch);
        else if (provider === 'lingva') result = await translateLingva(endpoint, textOrArray, target, fetchOpts, scrubbedFetch);
        else result = await translateLibreTranslate(endpoint, textOrArray, target, apiKey, fetchOpts, scrubbedFetch);
        return { ok: true, ...result, targetLanguage: target, provider };
    } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Translation request failed.' };
    }
}

module.exports = { DEFAULT_TIMEOUT_MS, SCRUBBED_USER_AGENT, GOOGLE_GTX_ENDPOINT, validateEndpointUrl, scrubbedFetch, translateText };
