const MAX_SEGMENT_CHARS = 1500;
const MAX_CONCURRENCY = 3;
const GOOGLE_GTX_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

function formatHttpError(status, detail) {
    if (detail) return detail;
    if (status === 403) return 'HTTP 403: endpoint rejected the request (may require an API key or block automated requests).';
    if (status === 429) return 'HTTP 429: translation endpoint rate limit reached.';
    if (status >= 500) return `HTTP ${status}: upstream translation server is currently unavailable.`;
    return `Translation service returned HTTP ${status}.`;
}

async function runWithConcurrency(items, workerFn) {
    const results = new Array(items.length);
    let cursor = 0;
    const runners = Array.from({ length: Math.min(MAX_CONCURRENCY, items.length) }, async () => {
        while (cursor < items.length) {
            const idx = cursor++;
            results[idx] = await workerFn(items[idx], idx);
        }
    });
    await Promise.all(runners);
    return results;
}

function splitLongSegment(text) {
    if (text.length <= MAX_SEGMENT_CHARS) return [text];
    const parts = [];
    let rest = text;
    while (rest.length > MAX_SEGMENT_CHARS) {
        const slice = rest.slice(0, MAX_SEGMENT_CHARS);
        const breakIdx = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '), slice.lastIndexOf(' '));
        const splitAt = breakIdx > 200 ? breakIdx + 1 : MAX_SEGMENT_CHARS;
        parts.push(rest.slice(0, splitAt).trim());
        rest = rest.slice(splitAt).trim();
    }
    if (rest) parts.push(rest);
    return parts;
}

async function translateSegmented(input, fetchOpts, translateSegmentFn) {
    let detected = null;
    const translateSingle = async (text) => {
        if (!text.trim()) return text;
        const out = [];
        for (const seg of splitLongSegment(text)) {
            const res = await translateSegmentFn(seg, fetchOpts);
            if (!detected && res.detected) detected = res.detected;
            out.push(res.text);
        }
        return out.join(' ');
    };
    if (!Array.isArray(input)) return { translatedText: await translateSingle(input), detectedSourceLanguage: detected };
    return { translatedTexts: await runWithConcurrency(input, translateSingle), detectedSourceLanguage: detected };
}

/** Translates via LibreTranslate or compatible custom POST /translate endpoints. */
async function translateLibreTranslate(endpoint, input, target, apiKey, fetchOpts, scrubbedFetch) {
    const sendPost = async (qVal) => {
        const payload = { q: qVal, source: 'auto', target, format: 'text' };
        if (apiKey) payload.api_key = apiKey;
        return scrubbedFetch(`${endpoint}/translate`, { ...fetchOpts, method: 'POST', body: JSON.stringify(payload) });
    };
    if (!Array.isArray(input)) {
        if (!input.trim()) return { translatedText: input, detectedSourceLanguage: null };
        const res = await sendPost(input);
        if (!res.ok || !res.data || typeof res.data.translatedText !== 'string') throw new Error(formatHttpError(res.status, res.data?.error));
        return { translatedText: res.data.translatedText, detectedSourceLanguage: res.data.detectedLanguage?.language || null };
    }
    const res = await sendPost(input);
    if (res.ok && res.data && Array.isArray(res.data.translatedText) && res.data.translatedText.length === input.length) {
        const detected = Array.isArray(res.data.detectedLanguage) ? (res.data.detectedLanguage[0]?.language || null) : (res.data.detectedLanguage?.language || null);
        return { translatedTexts: res.data.translatedText.map((item) => String(item ?? '')), detectedSourceLanguage: detected };
    }
    // Fall back to bounded per-item requests when an endpoint rejects batch arrays
    let detected = null;
    const translatedTexts = await runWithConcurrency(input, async (item) => {
        if (!item.trim()) return item;
        const single = await sendPost(item);
        if (!single.ok || !single.data || typeof single.data.translatedText !== 'string') throw new Error(formatHttpError(single.status, single.data?.error));
        if (!detected && single.data.detectedLanguage?.language) detected = single.data.detectedLanguage.language;
        return single.data.translatedText;
    });
    return { translatedTexts, detectedSourceLanguage: detected };
}

/** Translates via Lingva GET API with Next.js double-encoded slashes. */
async function translateLingva(endpoint, input, target, fetchOpts, scrubbedFetch) {
    return translateSegmented(input, fetchOpts, async (seg, opts) => {
        const url = `${endpoint}/api/v1/auto/${encodeURIComponent(target)}/${encodeURIComponent(seg).replace(/%2F/g, '%252F')}`;
        const res = await scrubbedFetch(url, { ...opts, method: 'GET' });
        if (!res.ok || !res.data || typeof res.data.translation !== 'string') throw new Error(formatHttpError(res.status, res.data?.error));
        return { text: res.data.translation, detected: res.data.info?.detectedSource || null };
    });
}

/** Translates via Mozhi privacy proxy GET API. */
async function translateMozhi(endpoint, input, target, fetchOpts, scrubbedFetch) {
    return translateSegmented(input, fetchOpts, async (seg, opts) => {
        const url = `${endpoint}/api/translate?engine=google&from=auto&to=${encodeURIComponent(target)}&text=${encodeURIComponent(seg)}`;
        const res = await scrubbedFetch(url, { ...opts, method: 'GET' });
        const translated = res.data && (res.data['translated-text'] ?? res.data.translated_text ?? res.data.translation);
        if (!res.ok || typeof translated !== 'string') throw new Error(formatHttpError(res.status, res.data?.error));
        return { text: translated, detected: res.data.detected || null };
    });
}

/** Translates via cookie-less scrubbed Google Translate gtx endpoint. */
async function translateGoogleScrubbed(baseUrl, input, target, fetchOpts, scrubbedFetch, validateEndpointUrl) {
    const base = validateEndpointUrl(baseUrl || GOOGLE_GTX_ENDPOINT) || GOOGLE_GTX_ENDPOINT;
    return translateSegmented(input, fetchOpts, async (seg, opts) => {
        const url = `${base}?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(seg)}`;
        const res = await scrubbedFetch(url, { ...opts, method: 'GET' });
        if (!res.ok || !Array.isArray(res.data) || !Array.isArray(res.data[0])) throw new Error(formatHttpError(res.status));
        const text = res.data[0].map((part) => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : '')).join('');
        return { text, detected: typeof res.data[2] === 'string' ? res.data[2] : null };
    });
}

module.exports = { GOOGLE_GTX_ENDPOINT, translateLibreTranslate, translateLingva, translateMozhi, translateGoogleScrubbed };
