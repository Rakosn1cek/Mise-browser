// tests/trusted-domains.test.js
// Automated regression tests for trusted domains normalisation and permission scoping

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

const security = require('../security.js');
const {
    isTrustedDomain,
    normalizeTrustedDomains,
    setTrustedDomains
} = security;

assert.strictEqual(
    security.isPermissionTrustedRequest,
    undefined,
    'Deprecated isPermissionTrustedRequest must be removed from security.js'
);

console.log('Running Mise trusted domains regression tests...');

// 1. Verify isTrustedDomain with built-in Google infra and UGC exclusions
{
    setTrustedDomains([]);

    const trueDomains = [
        'accounts.google.com',
        'www.google.com',
        'ssl.gstatic.com',
        'www.youtube.com',
        'www.recaptcha.net',
        'gvt1.com'
    ];

    for (const host of trueDomains) {
        assert.strictEqual(
            isTrustedDomain(host),
            true,
            `Expected ${host} to be trusted`
        );
    }

    const falseDomains = [
        'sites.google.com',
        'a.sites.google.com',
        'storage.googleapis.com',
        'evil.googleusercontent.com',
        'script.googleusercontent.com',
        'notgoogle.com',
        'google.com.evil.com',
        'example.com',
        '',
        null
    ];

    for (const host of falseDomains) {
        assert.strictEqual(
            isTrustedDomain(host),
            false,
            `Expected ${host} not to be trusted`
        );
    }

    // Adding to user trusted domains must allow the domain
    setTrustedDomains(['sites.google.com']);
    assert.strictEqual(
        isTrustedDomain('sites.google.com'),
        true,
        'Expected sites.google.com to be trusted after explicit user addition'
    );

    console.log('✓ isTrustedDomain infrastructure and UGC exclusion verified');
}

// 2. Verify normalizeTrustedDomains filtering and public suffix rejection
{
    const rawList = [
        'Bank.COM ',
        'bank.com.',
        'com',
        'co.uk',
        'github.io',
        '*.x.com',
        'a b.com',
        'x.com/path',
        '',
        null,
        'example.com$important',
        'xn--80ak6aa92e.com',
        'localhost',
        123
    ];

    const normalised = normalizeTrustedDomains(rawList);
    assert.deepStrictEqual(
        normalised,
        ['bank.com', 'xn--80ak6aa92e.com'],
        'normalised list must contain only valid deduplicated non-public-suffix entries'
    );

    console.log('✓ normalizeTrustedDomains validation, blocklist, and deduplication verified');
}

// 3. Verify empty trustedDomains fast-path and trustVersion cache invalidation
{
    let beforeRequestListener = null;
    const mockSession = {
        webRequest: {
            onBeforeRequest: (_filter, fn) => { beforeRequestListener = fn; },
            onHeadersReceived: () => {}
        }
    };
    security.attachNetworkHandlers(mockSession);

    let getUrlCalls = 0;
    const wcListeners = new Map();
    const trackedWc = {
        id: 7002,
        getURL: () => {
            getUrlCalls += 1;
            return 'https://merchant.example/checkout';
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

    // Empty trustedDomains must skip webContents.getURL() completely
    setTrustedDomains([]);
    let emptyRes = null;
    beforeRequestListener(
        { resourceType: 'script', url: 'https://cdn.example/pay.js', webContents: trackedWc },
        (res) => { emptyRes = res; }
    );
    assert.deepStrictEqual(emptyRes, {});
    assert.strictEqual(getUrlCalls, 0, 'Empty trustedDomains must short-circuit without invoking webContents.getURL()');

    // Adding a trusted domain updates cached webContents trust state without extra getURL() after first cache fill
    setTrustedDomains(['other.example']);
    beforeRequestListener(
        { resourceType: 'script', url: 'https://cdn.example/pay.js', webContents: trackedWc },
        () => {}
    );
    assert.strictEqual(getUrlCalls, 1);

    setTrustedDomains(['merchant.example']);
    beforeRequestListener(
        { resourceType: 'script', url: 'https://cdn.example/pay2.js', webContents: trackedWc },
        () => {}
    );
    assert.strictEqual(getUrlCalls, 1, 'setTrustedDomains must update trust state on cached webContents without extra getURL()');

    trackedWc.emit('destroyed');
    setTrustedDomains([]);
    console.log('✓ Empty trustedDomains fast-path and trustVersion cache invalidation verified');
}

console.log('All trusted domains regression tests passed successfully!');
