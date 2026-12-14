// tests/ssrf-and-streaming-caps.test.js
// Regression tests for SEC-B1: SSRF private-host bypasses, redirect safety, and streaming byte caps

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

console.log('Running Mise SSRF and streaming byte cap SEC-B1 regression tests...');

const Module = require('node:module');
const origRequire = Module.prototype.require;
Module.prototype.require = function(id) {
    if (id === 'electron') {
        return {
            app: { getPath: () => path.join(__dirname, '..'), on: () => {} },
            ipcMain: { handle: () => {}, on: () => {} },
            net: { fetch: async () => ({ ok: true, status: 200, text: async () => '' }) }
        };
    }
    return origRequire.apply(this, arguments);
};

const { isLocalOrPrivateHost } = require('../main/urlUtils.js');
const gmXhr = require('../main/userContent/gmXhr.js');
const translation = require('../main/translation.js');
const { createThreatShield } = require('../main/threatShield.js');

// 1. isLocalOrPrivateHost handles hex IPv4-mapped IPv6, 0.0.0.0/8, CGNAT, [::], and trailing dots
{
    const privateSamples = [
        '::ffff:7f00:1',
        '[::ffff:7f00:1]',
        '::ffff:a9fe:a9fe',
        '::ffff:a00:1',
        '0.0.0.1',
        '100.64.0.1',
        '100.127.255.254',
        '::',
        '[::]',
        'localhost.',
        'my-router.local.'
    ];
    for (const host of privateSamples) {
        assert.equal(isLocalOrPrivateHost(host), true, `Expected ${host} to be classified as local/private`);
    }
    assert.equal(isLocalOrPrivateHost('100.128.0.1'), false, '100.128.0.1 is outside CGNAT 100.64.0.0/10');
    assert.equal(isLocalOrPrivateHost('93.184.216.34'), false, 'Public IP must remain unblocked');
    console.log('✓ isLocalOrPrivateHost hex IPv4-mapped IPv6, CGNAT, 0/8, [::], and trailing-dot checks verified');
}

// 2. gmXhr blocks 64:ff9b:1::/48, trailing-dot localhost., and strips forbidden headers
async function testGmXhr() {
    assert.equal(gmXhr.isPrivateOrBlockedIP('64:ff9b:1::127.0.0.1'), true, '64:ff9b:1::/48 NAT64 must be blocked');
    await assert.rejects(
        () => gmXhr.validateRequestDestination('https://localhost./admin', { pageHostname: 'localhost.', connects: ['localhost.'], grants: ['GM_xmlhttpRequest'] }),
        /SSRF protection/
    );

    let capturedHeaders = null;
    await gmXhr.executeGmXmlHttpRequest(
        {
            url: 'https://api.example.com/v1',
            headers: {
                'Host': 'internal.service',
                'Origin': 'https://evil.com',
                'Referer': 'https://evil.com/leak',
                'Sec-Fetch-Site': 'same-origin',
                'X-Allowed': 'yes'
            }
        },
        null,
        {
            validate: async (u) => {
                const p = new URL(u);
                p.pinnedIp = '93.184.216.34';
                p.pinnedFamily = 4;
                return p;
            },
            createDispatcher: () => ({ destroy: () => {} }),
            fetchFn: async (_u, opts) => {
                capturedHeaders = opts.headers;
                return {
                    status: 200,
                    statusText: 'OK',
                    headers: new Headers(),
                    body: null,
                    text: async () => 'ok'
                };
            }
        }
    );
    assert.equal(capturedHeaders['Host'], undefined, 'Host header must be stripped');
    assert.equal(capturedHeaders['Origin'], undefined, 'Origin header must be stripped');
    assert.equal(capturedHeaders['Referer'], undefined, 'Referer header must be stripped');
    assert.equal(capturedHeaders['Sec-Fetch-Site'], undefined, 'Sec-Fetch-* headers must be stripped');
    assert.equal(capturedHeaders['X-Allowed'], 'yes', 'Benign custom header must be preserved');
    console.log('✓ gmXhr 64:ff9b:1::/48, trailing-dot SSRF, and forbidden header filtering verified');
}

// 3. translation.js blocks redirect downgrades, private-IP redirects, cross-origin 307, streaming oversize, and invalid targetLang
async function testTranslation() {
    const cfgBase = {
        translation_enabled: true,
        translation_provider: 'libretranslate',
        translation_endpoint: 'https://translate.example.com'
    };

    const badLang = await translation.translateText('Hello', { config: cfgBase, targetLang: '..' });
    assert.equal(badLang.ok, false);
    assert(badLang.error.includes('Invalid target language'), 'targetLang ".." must be rejected');

    await assert.rejects(
        () => translation.scrubbedFetch('https://translate.example.com/translate', {
            method: 'POST',
            body: JSON.stringify({ q: 'hi', api_key: 'secret' }),
            fetchFn: async () => ({
                status: 307,
                headers: new Headers({ location: 'https://other-origin.example/steal' })
            })
        }),
        /cross-origin POST redirect/
    );

    await assert.rejects(
        () => translation.scrubbedFetch('https://translate.example.com/translate', {
            fetchFn: async () => ({
                status: 302,
                headers: new Headers({ location: 'http://translate.example.com/downgrade' })
            })
        }),
        /HTTPS downgrade/
    );

    await assert.rejects(
        () => translation.scrubbedFetch('https://translate.example.com/translate', {
            fetchFn: async () => ({
                status: 302,
                headers: new Headers({ location: 'https://127.0.0.1/internal' })
            })
        }),
        /private or local/
    );

    // Streaming byte cap enforcement without Content-Length header
    const streamResponse = {
        ok: true,
        status: 200,
        headers: new Headers(),
        body: {
            getReader: () => {
                let count = 0;
                return {
                    read: async () => {
                        count++;
                        if (count <= 10) return { done: false, value: Buffer.alloc(100 * 1024, 65) };
                        return { done: true, value: undefined };
                    },
                    cancel: async () => {}
                };
            }
        }
    };
    await assert.rejects(
        () => translation.scrubbedFetch('https://translate.example.com/translate', {
            fetchFn: async () => streamResponse
        }),
        /maximum allowed size/
    );
    console.log('✓ translation.js redirect SSRF, downgrade, targetLang, and streaming byte cap verified');
}

// 4. adblocker-worker.js blocks private/insecure custom filter redirects & Threat Shield caps bypassHosts
async function testAdblockerAndThreatShield() {
    const workerSrc = fs.readFileSync(path.join(__dirname, '..', 'adblocker-worker.js'), 'utf8');
    assert(workerSrc.includes("redirect: 'manual'"), 'adblocker-worker.js must use manual redirect validation');
    assert(workerSrc.includes('isLocalOrPrivateHost(parsed.hostname)'), 'adblocker-worker.js must block private hosts on redirect');

    const shield = createThreatShield({
        fetchImpl: async () => ({ ok: false, status: 500 }),
        compile: async () => Buffer.from(''),
        fromElectronDetails: (d) => ({ hostname: new URL(d.url).hostname })
    });
    for (let i = 0; i < 510; i++) {
        shield.allowHostForSession(`host-${i}.example`);
    }
    const shieldSrc = fs.readFileSync(path.join(__dirname, '..', 'main', 'threatShield.js'), 'utf8');
    assert(shieldSrc.includes('MAX_BYPASS_HOSTS = 500') && shieldSrc.includes('bypassHosts.size >= MAX_BYPASS_HOSTS'), 'Threat Shield bypassHosts must be capped at 500 entries');

    const systemIpcSrc = fs.readFileSync(path.join(__dirname, '..', 'main', 'systemIpc', 'pdfIpc.js'), 'utf8');
    assert(systemIpcSrc.includes('readResponseBufferWithLimit'), 'systemIpc.js must stream-cap PDF fetches');
    assert(systemIpcSrc.includes('path.basename(String(suggestedName'), 'systemIpc.js save-pdf-file must sanitise suggestedName');
    console.log('✓ adblocker-build.js redirect guard, Threat Shield bypassHosts cap, and PDF streaming/basename checks verified');
}

Promise.resolve()
    .then(testGmXhr)
    .then(testTranslation)
    .then(testAdblockerAndThreatShield)
    .then(() => {
        console.log('All SEC-B1 SSRF and streaming byte cap tests passed!');
    })
    .catch((err) => {
        console.error(err);
        process.exit(1);
    });
