// tests/auth-security.test.js
// Automated pre-flight regression tests for Google authentication and network security

const assert = require('assert');
const path = require('path');

// Mock minimal electron requirements if running in standalone Node
const Module = require('module');
const origRequire = Module.prototype.require;
Module.prototype.require = function(id) {
    if (id === 'electron') {
        return {
            app: {
                getPath: () => path.join(__dirname, '..')
            },
            ipcMain: {
                handle: () => {},
                on: () => {}
            }
        };
    }
    return origRequire.apply(this, arguments);
};

const pkg = require('../package.json');
const security = require('../security.js');

console.log('Running Mise authentication & network security tests...');

// 1. Test User-Agent sanitisation for Google sign-in
{
    const sampleDefaultUa = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Mise/${pkg.version} Chrome/132.0.6834.196 Electron/34.0.0 Safari/537.36`;
    security.setGoogleSignInUserAgent(sampleDefaultUa);

    const uaForAccounts = security.getGoogleSignInUserAgent('accounts.google.com');
    assert(uaForAccounts.includes('Electron/34.0.0'), 'Must retain Electron version token');
    assert(uaForAccounts.includes('Chrome/132.0.6834.196'), 'Must retain Chrome version token');
    assert(!uaForAccounts.includes('Mise/'), 'Must strip application name token');
    assert(uaForAccounts.startsWith('Mozilla/5.0'), 'Must maintain valid browser prefix');

    // Ensure non-accounts domains do not receive the Electron override
    assert.strictEqual(security.getGoogleSignInUserAgent('google.com'), '', 'google.com must not receive sign-in override');
    assert.strictEqual(security.getGoogleSignInUserAgent('mail.google.com'), '', 'mail.google.com must not receive sign-in override');
    assert.strictEqual(security.getGoogleSignInUserAgent('github.com'), '', 'github.com must not receive sign-in override');

    console.log('✓ User-Agent sanitisation and host scoping verified');
}

// 2. Test Google sign-in request classification (isGoogleSignInRequest)
{
    // Main frame navigations to accounts.google.com
    const mainNavAccounts = {
        resourceType: 'mainFrame',
        url: 'https://accounts.google.com/ServiceLogin?service=mail'
    };
    assert.strictEqual(security.isGoogleSignInRequest(mainNavAccounts), true, 'Main frame accounts navigation must be identified');

    // Main frame navigations to regular search
    const mainNavGoogle = {
        resourceType: 'mainFrame',
        url: 'https://www.google.com/search?q=test'
    };
    assert.strictEqual(security.isGoogleSignInRequest(mainNavGoogle), false, 'Regular Google navigation must not be identified');

    // Subresource requests originating from an accounts.google.com page
    const subresourceOnAccounts = {
        resourceType: 'xhr',
        url: 'https://apis.google.com/js/api.js',
        webContents: {
            getURL: () => 'https://accounts.google.com/v3/signin/identifier'
        }
    };
    assert.strictEqual(security.isGoogleSignInRequest(subresourceOnAccounts), true, 'Subresource on accounts page must be identified');

    // Subresource requests originating from another domain
    const subresourceOnOther = {
        resourceType: 'xhr',
        url: 'https://apis.google.com/js/api.js',
        webContents: {
            getURL: () => 'https://mail.google.com/mail/u/0/'
        }
    };
    assert.strictEqual(security.isGoogleSignInRequest(subresourceOnOther), false, 'Subresource on other page must not be identified');

    console.log('✓ Google sign-in request classification verified');
}

// 2b. Test per-webContentsId navigation caching and onBeforeSendHeaders UA/header standardisation
{
    let getUrlCalls = 0;
    let currentWcUrl = 'https://accounts.google.com/v3/signin/identifier';
    const wcListeners = new Map();
    const trackedWc = {
        id: 7001,
        getURL: () => {
            getUrlCalls += 1;
            return currentWcUrl;
        },
        on: (evt, fn) => {
            if (!wcListeners.has(evt)) wcListeners.set(evt, []);
            wcListeners.get(evt).push(fn);
        },
        once: (evt, fn) => {
            if (!wcListeners.has(evt)) wcListeners.set(evt, []);
            wcListeners.get(evt).push(fn);
        },
        emit: (evt, ...args) => {
            for (const fn of (wcListeners.get(evt) || [])) fn(...args);
        }
    };

    assert.strictEqual(security.isGoogleSignInRequest({ resourceType: 'script', url: 'https://apis.google.com/a.js', webContents: trackedWc }), true);
    assert.strictEqual(security.isGoogleSignInRequest({ resourceType: 'script', url: 'https://apis.google.com/b.js', webContents: trackedWc }), true);
    assert.strictEqual(getUrlCalls, 1, 'Repeated subresource checks on same webContents must hit navigation cache');

    currentWcUrl = 'https://example.com/page';
    trackedWc.emit('did-navigate', {});
    assert.strictEqual(security.isGoogleSignInRequest({ resourceType: 'script', url: 'https://example.com/app.js', webContents: trackedWc }), false);
    assert.strictEqual(getUrlCalls, 2, 'did-navigate must invalidate cached webContents navigation state');

    trackedWc.emit('destroyed');

    let beforeSendListener = null;
    const mockSession = {
        webRequest: {
            onBeforeRequest: () => {},
            onHeadersReceived: () => {},
            onBeforeSendHeaders: (filterOrFn, fn) => {
                beforeSendListener = typeof filterOrFn === 'function' ? filterOrFn : fn;
            }
        }
    };
    security.hardenSession(mockSession, 'disabled', 'default_public_interface_only', null);
    assert(typeof beforeSendListener === 'function', 'hardenSession must register onBeforeSendHeaders');

    let sentHeaders = null;
    beforeSendListener(
        {
            resourceType: 'image',
            url: 'https://cdn.example.org/photo.webp',
            requestHeaders: {
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) mise-browser/1.8.1 Electron/45.5.0 Chrome/142.0.7444.100 Safari/537.36',
                'Referer': 'https://news.example.org/article/123'
            }
        },
        (res) => { sentHeaders = res.requestHeaders; }
    );
    assert.strictEqual(
        sentHeaders['User-Agent'],
        'Mozilla/5.0 (X11; Linux x86_64) Chrome/142.0.0.0 Safari/537.36',
        'onBeforeSendHeaders must scrub mise-browser/Electron tokens and patch version'
    );
    assert.strictEqual(sentHeaders['sec-ch-ua'], '"Chromium";v="142", "Google Chrome";v="142", "Not-A.Brand";v="99"');
    assert.strictEqual(sentHeaders['Referer'], 'https://news.example.org/', 'Cross-origin Referer must truncate to origin/');
    assert(sentHeaders['Accept'] && sentHeaders['Accept'].includes('image/webp'), 'Image requests must include image Accept header');

    console.log('✓ Per-webContents navigation cache and onBeforeSendHeaders standardisation verified');
}

// 3. Test onBeforeRequest WebLiteSignIn redirection and listener preservation
{
    let beforeRequestListener = null;
    let headersReceivedListener = null;

    const mockSession = {
        webRequest: {
            onBeforeRequest: (filter, listener) => { beforeRequestListener = listener; },
            onHeadersReceived: (filter, listener) => { headersReceivedListener = listener; },
            onBeforeSendHeaders: () => {}
        }
    };

    security.attachNetworkHandlers(mockSession);
    assert(typeof beforeRequestListener === 'function', 'attachNetworkHandlers must register onBeforeRequest');
    assert(typeof headersReceivedListener === 'function', 'attachNetworkHandlers must register onHeadersReceived');

    // Test GlifWebSignIn -> WebLiteSignIn URL rewrite
    let redirectResult = null;
    beforeRequestListener(
        { url: 'https://accounts.google.com/v3/signin/identifier?flowName=GlifWebSignIn&dsh=S123' },
        (res) => { redirectResult = res; }
    );
    assert(redirectResult && redirectResult.redirectURL, 'GlifWebSignIn must trigger redirectURL');
    assert(redirectResult.redirectURL.includes('flowName=WebLiteSignIn'), 'Target must be rewritten to WebLiteSignIn');
    assert(!redirectResult.redirectURL.includes('flowName=GlifWebSignIn'), 'GlifWebSignIn token must be removed');

    // Test that already-correct WebLiteSignIn passes through without re-redirecting
    let passThroughResult = null;
    beforeRequestListener(
        { url: 'https://accounts.google.com/v3/signin/identifier?flowName=WebLiteSignIn' },
        (res) => { passThroughResult = res; }
    );
    assert(passThroughResult && !passThroughResult.redirectURL, 'WebLiteSignIn must pass through without redirect');

    // Test that spoofed parameter on non-Google host is ignored
    let nonGoogleResult = null;
    beforeRequestListener(
        { url: 'https://example.com/login?flowName=GlifWebSignIn' },
        (res) => { nonGoogleResult = res; }
    );
    assert(nonGoogleResult && !nonGoogleResult.redirectURL, 'Non-Google host must not be rewritten');

    console.log('✓ onBeforeRequest Google sign-in URL rewriting verified');
}

// 4. Test PDF viewer redirection in onHeadersReceived
{
    let headersListener = null;
    const mockSession = {
        webRequest: {
            onBeforeRequest: () => {},
            onHeadersReceived: (filter, listener) => { headersListener = listener; },
            onBeforeSendHeaders: () => {}
        }
    };

    security.attachNetworkHandlers(mockSession);

    // Main frame PDF request
    let pdfRedirectResult = null;
    headersListener(
        {
            resourceType: 'mainFrame',
            url: 'https://example.com/document.pdf',
            responseHeaders: { 'Content-Type': ['application/pdf'] }
        },
        (res) => { pdfRedirectResult = res; }
    );
    assert(pdfRedirectResult && pdfRedirectResult.redirectURL, 'PDF document must trigger redirect');
    assert(pdfRedirectResult.redirectURL.includes('viewer.html'), 'PDF must redirect to internal viewer');

    // Non-PDF HTML request
    let htmlResult = null;
    headersListener(
        {
            resourceType: 'mainFrame',
            url: 'https://example.com/index.html',
            responseHeaders: { 'Content-Type': ['text/html'] }
        },
        (res) => { htmlResult = res; }
    );
    assert(htmlResult && !htmlResult.redirectURL, 'HTML document must pass through without redirect');

    console.log('✓ onHeadersReceived PDF viewer redirection verified');
}

// 6. Test extractOriginalUrl spoofing protection for local PDF viewer
{
    const { extractOriginalUrl } = require('../modules/utils.js');
    const localViewerPath = 'file://' + path.join(__dirname, '..', 'assets', 'pdfjs', 'viewer.html');

    const origWindow = global.window;
    global.window = {
        miseAPI: {
            getPdfViewerPath: () => localViewerPath
        }
    };

    try {
        // Test real local viewer URL unwrapped
        const realTarget = 'https://example.com/document.pdf';
        const realLocalViewerUrl = `${localViewerPath}?file=${encodeURIComponent(realTarget)}`;
        assert.strictEqual(
            extractOriginalUrl(realLocalViewerUrl),
            realTarget,
            'Real local PDF viewer URL must be unwrapped'
        );

        // Test evil.com URL not unwrapped
        const evilUrl = 'https://evil.com/assets/pdfjs/viewer.html?file=https://accounts.google.com/';
        assert.strictEqual(
            extractOriginalUrl(evilUrl),
            evilUrl,
            'Evil.com PDF viewer URL must not be unwrapped'
        );

        // Test malformed URL
        const malformedUrl = 'http://:not-a-valid-url';
        assert.strictEqual(
            extractOriginalUrl(malformedUrl),
            malformedUrl,
            'Malformed URL must not throw and should return unchanged'
        );

        console.log('✓ extractOriginalUrl local viewer validation and spoofing guard verified');
    } finally {
        global.window = origWindow;
    }
}

console.log('\nAll authentication & network security tests passed successfully!\n');

