// tests/translation-network-scrubbing.test.js
// Verification for main-process header scrubbing, redirects, providers, and error handling

const assert = require('node:assert/strict');
const http = require('node:http');
const translation = require('../main/translation');

console.log('Running Mise translation network header scrubbing tests...');

(async () => {
    const capturedRequests = [];
    let forceBatch400 = false;
    let hangForever = false;

    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            const rawBody = Buffer.concat(chunks).toString('utf8');
            let parsedBody = null;
            try {
                parsedBody = rawBody ? JSON.parse(rawBody) : null;
            } catch (_) {
                parsedBody = null;
            }
            capturedRequests.push({
                method: req.method,
                url: req.url,
                headers: { ...req.headers },
                body: parsedBody
            });

            if (hangForever) return;

            if (req.url === '/redirect-once/api/v1/auto/en/Hello') {
                res.writeHead(302, { Location: '/api/v1/auto/en/Redirected' });
                res.end();
                return;
            }

            if (req.url.startsWith('/redirect-loop')) {
                res.writeHead(302, { Location: '/redirect-loop/api/v1/auto/en/Loop' });
                res.end();
                return;
            }

            if (req.url.startsWith('/forbidden')) {
                res.writeHead(403, { 'Content-Type': 'text/html' });
                res.end('<html><body>403 Forbidden</body></html>');
                return;
            }

            if (req.url.startsWith('/bad-gateway')) {
                res.writeHead(502, { 'Content-Type': 'text/html' });
                res.end('<html><body>502 Bad Gateway</body></html>');
                return;
            }

            res.setHeader('Content-Type', 'application/json');

            if (req.url === '/translate' && req.method === 'POST') {
                const payload = parsedBody || {};
                if (Array.isArray(payload.q) && forceBatch400) {
                    res.writeHead(400);
                    res.end(JSON.stringify({ error: 'Batch unsupported' }));
                    return;
                }
                if (Array.isArray(payload.q)) {
                    res.writeHead(200);
                    res.end(JSON.stringify({
                        translatedText: payload.q.map((s) => `[EN] ${s}`),
                        detectedLanguage: { language: 'es' }
                    }));
                    return;
                }
                res.writeHead(200);
                res.end(JSON.stringify({
                    translatedText: `[EN] ${payload.q}`,
                    detectedLanguage: { language: 'es' }
                }));
                return;
            }

            if (req.url.startsWith('/api/v1/auto/')) {
                const rawSeg = req.url.split('/').slice(5).join('/');
                const decodedOnce = decodeURIComponent(rawSeg);
                const seg = decodedOnce.includes('%2F') ? decodeURIComponent(decodedOnce) : decodedOnce;
                res.writeHead(200);
                res.end(JSON.stringify({
                    translation: `[LV] ${seg}`,
                    info: { detectedSource: 'fr' }
                }));
                return;
            }

            if (req.url.startsWith('/api/translate?')) {
                const parsedUrl = new URL(req.url, 'http://127.0.0.1');
                const text = parsedUrl.searchParams.get('text') || '';
                res.writeHead(200);
                res.end(JSON.stringify({
                    'translated-text': `[MZ] ${text}`,
                    detected: 'de'
                }));
                return;
            }

            if (req.url.startsWith('/translate_a/single?')) {
                const parsedUrl = new URL(req.url, 'http://127.0.0.1');
                const q = parsedUrl.searchParams.get('q') || '';
                res.writeHead(200);
                res.end(JSON.stringify([
                    [[`[GTX] ${q}`, q, null, null, 1], ['!', '', null, null, 1]],
                    null,
                    'it'
                ]));
                return;
            }

            res.writeHead(404);
            res.end(JSON.stringify({ error: 'Not found' }));
        });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
        // 1. LibreTranslate single snippet + optional API key + scrubbed UA/header check
        capturedRequests.length = 0;
        const singleRes = await translation.translateText('Buenos dias', {
            config: {
                translation_enabled: true,
                translation_provider: 'libretranslate',
                translation_endpoint: baseUrl,
                translation_target_language: 'en',
                translation_api_key: 'demo-key'
            }
        });
        assert.strictEqual(singleRes.ok, true);
        assert.strictEqual(singleRes.translatedText, '[EN] Buenos dias');
        assert.strictEqual(singleRes.detectedSourceLanguage, 'es');
        assert.strictEqual(capturedRequests.length, 1);

        const reqHeaders = capturedRequests[0].headers;
        assert.strictEqual(reqHeaders.cookie, undefined, 'Cookie header must not be sent');
        assert.strictEqual(reqHeaders.referer, undefined, 'Referer header must not be sent');
        assert.strictEqual(reqHeaders.origin, undefined, 'Origin header must not be sent');
        assert.strictEqual(reqHeaders['user-agent'], translation.SCRUBBED_USER_AGENT, 'User-Agent must match uniform scrubbed profile');
        assert(!/electron|mise|undici/i.test(reqHeaders['user-agent']), 'User-Agent must not leak Electron, Mise, or undici');
        assert.strictEqual(capturedRequests[0].body.api_key, 'demo-key');
        console.log('✓ LibreTranslate single request and scrubbed headers verified');

        // 2. LibreTranslate batch array fallback when endpoint returns 400 for array q
        capturedRequests.length = 0;
        forceBatch400 = true;
        const batchRes = await translation.translateText(['Uno', '', 'Dos'], {
            config: {
                translation_enabled: true,
                translation_provider: 'custom',
                translation_endpoint: baseUrl,
                translation_target_language: 'en'
            }
        });
        forceBatch400 = false;
        assert.strictEqual(batchRes.ok, true);
        assert.deepStrictEqual(batchRes.translatedTexts, ['[EN] Uno', '', '[EN] Dos']);
        assert.strictEqual(capturedRequests.length, 3, 'Fallback must try batch once then 2 non-empty items');
        console.log('✓ LibreTranslate batch fallback and blank-line preservation verified');

        // 3. Lingva GET endpoint + slash double encoding (%252F) + header scrubbing
        capturedRequests.length = 0;
        const lingvaRes = await translation.translateText('Bonjour A/B', {
            config: {
                translation_enabled: true,
                translation_provider: 'lingva',
                translation_endpoint: baseUrl,
                translation_target_language: 'en'
            }
        });
        assert.strictEqual(lingvaRes.ok, true);
        assert.strictEqual(lingvaRes.translatedText, '[LV] Bonjour A/B');
        assert.strictEqual(lingvaRes.detectedSourceLanguage, 'fr');
        assert.strictEqual(capturedRequests[0].method, 'GET');
        assert(capturedRequests[0].url.includes('%252F'), 'Lingva must double-encode slashes as %252F');
        assert.strictEqual(capturedRequests[0].headers.cookie, undefined);
        assert.strictEqual(capturedRequests[0].headers.referer, undefined);
        console.log('✓ Lingva endpoint formatting, slash encoding, and header scrubbing verified');

        // 4. Mozhi GET endpoint formatting and response parsing
        capturedRequests.length = 0;
        const mozhiRes = await translation.translateText('Guten Tag', {
            config: {
                translation_enabled: true,
                translation_provider: 'mozhi',
                translation_endpoint: baseUrl,
                translation_target_language: 'en'
            }
        });
        assert.strictEqual(mozhiRes.ok, true);
        assert.strictEqual(mozhiRes.translatedText, '[MZ] Guten Tag');
        assert.strictEqual(mozhiRes.detectedSourceLanguage, 'de');
        assert(capturedRequests[0].url.startsWith('/api/translate?engine=google&from=auto&to=en&text='));
        console.log('✓ Mozhi endpoint formatting and response parsing verified');

        // 5. Scrubbed Google Translate (gtx) single string and batch array
        capturedRequests.length = 0;
        const gtxSingle = await translation.translateText('Ciao mondo', {
            googleBaseUrl: `${baseUrl}/translate_a/single`,
            config: {
                translation_enabled: true,
                translation_provider: 'google_scrubbed',
                translation_endpoint: '',
                translation_target_language: 'en'
            }
        });
        assert.strictEqual(gtxSingle.ok, true);
        assert.strictEqual(gtxSingle.translatedText, '[GTX] Ciao mondo!');
        assert.strictEqual(gtxSingle.detectedSourceLanguage, 'it');
        assert.strictEqual(capturedRequests[0].headers.cookie, undefined);
        assert.strictEqual(capturedRequests[0].headers.referer, undefined);

        const gtxBatch = await translation.translateText(['Uno', '', 'Due'], {
            googleBaseUrl: `${baseUrl}/translate_a/single`,
            config: {
                translation_enabled: true,
                translation_provider: 'google_scrubbed',
                translation_endpoint: '',
                translation_target_language: 'en'
            }
        });
        assert.strictEqual(gtxBatch.ok, true);
        assert.deepStrictEqual(gtxBatch.translatedTexts, ['[GTX] Uno!', '', '[GTX] Due!']);
        console.log('✓ Scrubbed Google Translate (gtx) single and batch flows verified');

        // 6. Safe single redirect followed & excessive redirect loop rejected
        const redirectRes = await translation.translateText('Hello', {
            config: {
                translation_enabled: true,
                translation_provider: 'lingva',
                translation_endpoint: `${baseUrl}/redirect-once`,
                translation_target_language: 'en'
            }
        });
        assert.strictEqual(redirectRes.ok, true);
        assert.strictEqual(redirectRes.translatedText, '[LV] Redirected');

        const loopRes = await translation.translateText('Loop', {
            config: {
                translation_enabled: true,
                translation_provider: 'lingva',
                translation_endpoint: `${baseUrl}/redirect-loop`,
                translation_target_language: 'en'
            }
        });
        assert.strictEqual(loopRes.ok, false);
        assert(loopRes.error.toLowerCase().includes('redirect'), `Expected redirect error, got "${loopRes.error}"`);
        console.log('✓ Bounded redirect handling and loop guard verified');

        // 7. Actionable HTTP 403 and 502 diagnostics
        const forbiddenRes = await translation.translateText('Test', {
            config: {
                translation_enabled: true,
                translation_provider: 'lingva',
                translation_endpoint: `${baseUrl}/forbidden`,
                translation_target_language: 'en'
            }
        });
        assert.strictEqual(forbiddenRes.ok, false);
        assert(forbiddenRes.error.includes('HTTP 403'), `Expected HTTP 403 diagnostic, got "${forbiddenRes.error}"`);

        const badGwRes = await translation.translateText('Test', {
            config: {
                translation_enabled: true,
                translation_provider: 'lingva',
                translation_endpoint: `${baseUrl}/bad-gateway`,
                translation_target_language: 'en'
            }
        });
        assert.strictEqual(badGwRes.ok, false);
        assert(badGwRes.error.includes('HTTP 502'), `Expected HTTP 502 diagnostic, got "${badGwRes.error}"`);
        console.log('✓ Actionable HTTP 403 and 502 error diagnostics verified');

        // 8. Timeout guard
        hangForever = true;
        const timeoutRes = await translation.translateText('Timeout test', {
            timeoutMs: 80,
            config: {
                translation_enabled: true,
                translation_provider: 'libretranslate',
                translation_endpoint: baseUrl,
                translation_target_language: 'en'
            }
        });
        hangForever = false;
        assert.strictEqual(timeoutRes.ok, false);
        assert(timeoutRes.error.toLowerCase().includes('timed out'), `Expected timeout error, got "${timeoutRes.error}"`);
        console.log('✓ Translation request timeout guard verified');
    } finally {
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
    }

    console.log('All translation network header scrubbing tests passed successfully!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
