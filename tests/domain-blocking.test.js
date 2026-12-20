// tests/domain-blocking.test.js
// Automated regression tests for Domain / Website Blocking

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-domain-block-test-'));

const origLoad = Module._load;
Module._load = function (request) {
    if (request === 'electron') {
        return {
            app: {
                getPath: () => tmpDir
            },
            ipcMain: {
                handle: () => {},
                on: () => {},
                removeHandler: () => {}
            },
            dialog: {
                showMessageBox: async () => ({ response: 0 })
            },
            session: {
                fromPartition: () => ({})
            },
            webContents: {
                fromId: () => null
            }
        };
    }
    return origLoad.apply(this, arguments);
};

const security = require('../security.js');
const config = require('../main/config.js');
const { registerSecurityIpc } = require('../main/systemIpc/securityIpc.js');
const { setupWebContentsPolicy, attachWebviewSecurityGuards } = require('../main/webContentsPolicy.js');

console.log('Running Mise domain blocking regression tests...');

// 1. Domain and URL normalisation, subdomain matching, and public-suffix rejection
{
    assert.strictEqual(security.normalizeBlockedDomainInput('Example.COM.'), 'example.com');
    assert.strictEqual(security.normalizeBlockedDomainInput('https://sub.example.com:8443/path?a=1#hash'), 'sub.example.com');
    assert.strictEqual(security.normalizeBlockedDomainInput('example.com/foo/bar'), 'example.com');
    assert.strictEqual(security.normalizeBlockedDomainInput('wss://chat.example.org/socket'), 'chat.example.org');

    const invalidInputs = [
        '',
        null,
        undefined,
        'com',
        'co.uk',
        'github.io',
        'localhost',
        '127.0.0.1',
        '*.example.com',
        'ftp://example.com',
        'javascript:alert(1)',
        'bad domain.com'
    ];
    for (const bad of invalidInputs) {
        assert.strictEqual(security.normalizeBlockedDomainInput(bad), '', `Expected "${bad}" to be rejected`);
    }

    const normalised = security.normalizeBlockedDomains([
        'https://Social.Example/feed',
        'social.example.',
        'co.uk',
        'video.example.net'
    ]);
    assert.deepStrictEqual(normalised, ['social.example', 'video.example.net']);

    security.setBlockedDomains(['social.example']);
    assert.strictEqual(security.isBlockedDomain('social.example'), true);
    assert.strictEqual(security.isBlockedDomain('m.social.example'), true);
    assert.strictEqual(security.isBlockedDomain('a.b.social.example:443'), true);
    assert.strictEqual(security.isBlockedDomain('notsocial.example'), false);
    assert.strictEqual(security.isBlockedDomain('social.example.evil.com'), false);

    assert.deepStrictEqual(
        security.isBlockedUrl('https://sub.social.example/login'),
        { blocked: true, host: 'sub.social.example' }
    );
    assert.deepStrictEqual(
        security.isBlockedUrl('https://allowed.example/'),
        { blocked: false, host: 'allowed.example' }
    );

    console.log('✓ Domain/URL normalisation, subdomain matching, and public-suffix rejection verified');
}

// 2. Total network blocking across standard and Private sessions, precedence over trusted_domains, and modal IPC payload
{
    security.setBlockedDomains(['blocked.example']);
    security.setTrustedDomains(['blocked.example']);

    const sentPayloads = [];
    const mockHostWc = {
        isDestroyed: () => false,
        send: (channel, payload) => sentPayloads.push({ channel, payload })
    };
    const mockGuestWc = {
        id: 101,
        hostWebContents: mockHostWc,
        isDestroyed: () => false,
        getURL: () => 'https://other.example/',
        loadURL: async () => {}
    };

    const runSessionTest = (partitionLabel) => {
        let beforeRequestListener = null;
        const mockSession = {
            _partition: partitionLabel,
            webRequest: {
                onBeforeRequest: (_filter, fn) => { beforeRequestListener = fn; },
                onHeadersReceived: () => {}
            }
        };
        security.attachNetworkHandlers(mockSession);
        assert.strictEqual(typeof beforeRequestListener, 'function');

        const blockedTypes = [
            { resourceType: 'mainFrame', url: 'https://blocked.example/' },
            { resourceType: 'subFrame', url: 'https://sub.blocked.example/embed' },
            { resourceType: 'script', url: 'https://cdn.blocked.example/app.js' },
            { resourceType: 'image', url: 'https://blocked.example/logo.png' },
            { resourceType: 'xhr', url: 'https://api.blocked.example/v1/feed' },
            { resourceType: 'stylesheet', url: 'https://blocked.example/site.css' },
            { resourceType: 'webSocket', url: 'wss://ws.blocked.example/live' }
        ];

        const beforeCount = sentPayloads.length;
        for (const req of blockedTypes) {
            let result = null;
            beforeRequestListener({ ...req, webContents: mockGuestWc }, (res) => { result = res; });
            assert.deepStrictEqual(result, { cancel: true }, `${partitionLabel}: expected ${req.resourceType} to be cancelled`);
        }

        const newPayloads = sentPayloads.slice(beforeCount);
        assert.strictEqual(newPayloads.length, 1, `${partitionLabel}: only mainFrame block must emit modal IPC`);
        assert.strictEqual(newPayloads[0].channel, 'blocked-domain-intercepted');
        assert.deepStrictEqual(newPayloads[0].payload, {
            host: 'blocked.example',
            url: 'https://blocked.example/'
        });

        // Non-blocked WebSocket and HTTPS must pass through
        let allowedWs = null;
        beforeRequestListener(
            { resourceType: 'webSocket', url: 'wss://ok.example/ws', webContents: mockGuestWc },
            (res) => { allowedWs = res; }
        );
        assert.deepStrictEqual(allowedWs, {});
    };

    runSessionTest('persist:work');
    runSessionTest('MisePrivateProfile');

    security.setTrustedDomains([]);
    security.setBlockedDomains([]);
    console.log('✓ Total network blocking across standard/Private sessions and modal payload verified');
}

// 3. webContentsPolicy guards (will-attach-webview, will-navigate, will-frame-navigate, setWindowOpenHandler)
{
    security.setBlockedDomains(['blocked.example']);

    const winMessages = [];
    const mockWin = {
        isDestroyed: () => false,
        webContents: {
            isDestroyed: () => false,
            send: (channel, payload) => winMessages.push({ channel, payload })
        }
    };

    // A. will-attach-webview
    const winListeners = new Map();
    const mockWindowWc = {
        isDestroyed: () => false,
        send: (channel, payload) => winMessages.push({ channel, payload }),
        on: (evt, fn) => {
            if (!winListeners.has(evt)) winListeners.set(evt, []);
            winListeners.get(evt).push(fn);
        }
    };
    attachWebviewSecurityGuards(mockWindowWc, {});
    const attachHandler = winListeners.get('will-attach-webview')[0];
    let attachPrevented = false;
    attachHandler(
        { preventDefault: () => { attachPrevented = true; } },
        { partition: 'persist:default' },
        { src: 'https://m.blocked.example/start', partition: 'persist:default' }
    );
    assert.strictEqual(attachPrevented, true, 'will-attach-webview must block initial src on blocked domain');

    // B. app web-contents-created handlers
    const appListeners = new Map();
    const mockApp = {
        on: (evt, fn) => {
            if (!appListeners.has(evt)) appListeners.set(evt, []);
            appListeners.get(evt).push(fn);
        }
    };
    setupWebContentsPolicy(mockApp, { getMainWindow: () => mockWin });

    const wcListeners = new Map();
    let openHandler = null;
    const mockGuest = {
        getType: () => 'webview',
        setMaxListeners: () => {},
        getURL: () => 'https://safe.example/',
        session: {},
        on: (evt, fn) => {
            if (!wcListeners.has(evt)) wcListeners.set(evt, []);
            wcListeners.get(evt).push(fn);
        },
        setWindowOpenHandler: (fn) => { openHandler = fn; }
    };
    appListeners.get('web-contents-created')[0]({}, mockGuest);

    let navPrevented = false;
    wcListeners.get('will-navigate')[0](
        { preventDefault: () => { navPrevented = true; } },
        'https://sub.blocked.example/page'
    );
    assert.strictEqual(navPrevented, true, 'will-navigate must block navigation to blocked domain');

    let framePrevented = false;
    wcListeners.get('will-frame-navigate')[0]({
        url: 'https://frame.blocked.example/',
        preventDefault: () => { framePrevented = true; }
    });
    assert.strictEqual(framePrevented, true, 'will-frame-navigate must block subframe navigation to blocked domain');

    const popupDecision = openHandler({ url: 'https://blocked.example/popup' });
    assert.deepStrictEqual(popupDecision, { action: 'deny' }, 'setWindowOpenHandler must deny popup to blocked domain');
    assert(winMessages.some((m) => m.channel === 'blocked-domain-intercepted' && m.payload.host === 'sub.blocked.example'));

    security.setBlockedDomains([]);
    console.log('✓ webContentsPolicy navigation, subframe, popup, and attach guards verified');
}

// 4. IPC Trusted/Blocked conflict resolution and config persistence
{
    const handlers = new Map();
    const mockIpc = {
        handle: (ch, fn) => handlers.set(ch, fn),
        on: () => {}
    };
    registerSecurityIpc(mockIpc);

    config.updateBrowserConfig({
        trusted_domains: ['social.example', 'sub.social.example', 'bank.example'],
        blocked_domains: []
    });
    security.setTrustedDomains(['social.example', 'sub.social.example', 'bank.example']);
    security.setBlockedDomains([]);

    const addHandler = handlers.get('add-blocked-domain');
    const removeHandler = handlers.get('remove-blocked-domain');
    const getHandler = handlers.get('get-blocked-domains');

    const res = addHandler({}, 'https://Social.Example/home');
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.domain, 'social.example');
    assert.strictEqual(res.removedFromTrusted, true);
    assert.deepStrictEqual(res.trustedDomains, ['bank.example']);
    assert.deepStrictEqual(res.domains, ['social.example']);
    assert.deepStrictEqual(getHandler({}), ['social.example']);
    assert.strictEqual(security.isUserTrustedDomain('social.example'), false);
    assert.strictEqual(security.isUserTrustedDomain('bank.example'), true);
    assert.strictEqual(security.isBlockedDomain('sub.social.example'), true);

    const invalidRes = addHandler({}, 'co.uk');
    assert.strictEqual(invalidRes.success, false);

    const remRes = removeHandler({}, 'social.example');
    assert.strictEqual(remRes.success, true);
    assert.deepStrictEqual(remRes.domains, []);
    assert.strictEqual(security.isBlockedDomain('social.example'), false);

    console.log('✓ Blocked Sites IPC, Trusted Sites conflict resolution, and persistence verified');
}

// 5. Renderer blockedDomainModal.js message and no-bypass contract
{
    const modalSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'overlays', 'blockedDomainModal.js'), 'utf8');
    assert(modalSrc.includes('This site/domain has been blocked.'), 'Modal must show exact warning message');
    assert(!modalSrc.toLowerCase().includes('bypass'), 'Modal must not include a bypass action');
    assert(modalSrc.includes('textContent'), 'Modal must render hostname via textContent');

    console.log('✓ Renderer blocked-domain modal contract verified');
}

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log('All Mise domain blocking tests passed successfully!');
