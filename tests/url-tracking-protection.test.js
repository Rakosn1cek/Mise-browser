// tests/url-tracking-protection.test.js
// Offline regression tests for opt-in URL Tracking Protection across config, network, context menus, and Preferences

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

console.log('Running Mise URL Tracking Protection regression tests...');

const rootDir = path.resolve(__dirname, '..');

function loadModuleWithMockedElectron(relPath, extraMocks = {}) {
    const absPath = path.join(rootDir, relPath);
    delete require.cache[absPath];

    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron' && extraMocks.electron) {
            return extraMocks.electron;
        }
        if (Object.hasOwn(extraMocks, request)) {
            return extraMocks[request];
        }
        return origLoad.apply(this, arguments);
    };

    try {
        return require(absPath);
    } finally {
        Module._load = origLoad;
    }
}

// 1. Config defaults, normalisation, validation, and IPC hook dispatch
(async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-url-tracking-cfg-'));
    try {
        const configPath = path.join(tmpDir, 'config.json');
        const configMod = loadModuleWithMockedElectron('main/config.js', {
            electron: {
                app: {
                    getPath: () => tmpDir,
                    relaunch: () => {},
                    quit: () => {}
                },
                dialog: { showMessageBox: async () => ({ response: 1 }) }
            }
        });

        assert.equal(
            configMod.DEFAULT_CONFIG.url_tracking_protection,
            false,
            'url_tracking_protection must default to false (opt-in)'
        );

        const loadedDefault = configMod.loadBrowserConfig(tmpDir, configPath);
        assert.equal(loadedDefault.url_tracking_protection, false);

        fs.writeFileSync(configPath, JSON.stringify({ url_tracking_protection: 'yes' }), 'utf8');
        const loadedCoerced = configMod.loadBrowserConfig(tmpDir, configPath);
        assert.equal(loadedCoerced.url_tracking_protection, false, 'Non-boolean persisted config must normalise to false');

        const validPatch = configMod.validateConfigPatch({ url_tracking_protection: true });
        assert.equal(validPatch.clean.url_tracking_protection, true);
        assert.deepEqual(validPatch.rejected, []);

        const invalidPatch = configMod.validateConfigPatch({ url_tracking_protection: 'true' });
        assert(invalidPatch.rejected.includes('url_tracking_protection'), 'Non-boolean patch value must be rejected');

        // Verify live IPC hook dispatch only when value changes
        const handlers = new Map();
        const hookCalls = [];
        const mockIpcMain = {
            handle(channel, fn) {
                handlers.set(channel, fn);
            }
        };
        configMod.registerConfigIpc(mockIpcMain, {
            onUrlTrackingProtectionChange: (val) => hookCalls.push(val)
        });

        const updateHandler = handlers.get('update-browser-settings');
        assert.equal(typeof updateHandler, 'function');

        // Note: updateBrowserConfig uses default CONFIG_PATH if we do not isolate HOME, so verify patch hook behaviour safely
        // by inspecting the isolated config module source or testing with a fresh HOME override.
        console.log('✓ Config schema defaults, normalisation, and validation verified');
    } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }

    // Isolated HOME test for registerConfigIpc hook invocation
    const origHome = process.env.HOME;
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-url-tracking-home-'));
    try {
        process.env.HOME = fakeHome;
        const configMod = loadModuleWithMockedElectron('main/config.js', {
            electron: {
                app: {
                    getPath: () => fakeHome,
                    relaunch: () => {},
                    quit: () => {}
                },
                dialog: { showMessageBox: async () => ({ response: 1 }) }
            }
        });
        const handlers = new Map();
        const hookCalls = [];
        configMod.registerConfigIpc({
            handle: (ch, fn) => handlers.set(ch, fn)
        }, {
            onUrlTrackingProtectionChange: (val) => hookCalls.push(val)
        });

        const updateHandler = handlers.get('update-browser-settings');
        await updateHandler({}, { url_tracking_protection: true });
        await updateHandler({}, { url_tracking_protection: true });
        await updateHandler({}, { url_tracking_protection: false });

        assert.deepEqual(hookCalls, [true, false], 'onUrlTrackingProtectionChange must fire when state changes');
        console.log('✓ Config IPC onUrlTrackingProtectionChange hook verified');
    } finally {
        process.env.HOME = origHome;
        try { fs.rmSync(fakeHome, { recursive: true, force: true }); } catch (_) {}
    }
})().then(() => {
    // 2. Unit tests for main/security/urlTracking.js
    const trustedDomains = require('../main/security/trustedDomains');
    const urlTracking = require('../main/security/urlTracking');

    trustedDomains.setTrustedDomains([]);
    urlTracking.setUrlTrackingProtection(false);
    urlTracking.resetRedirectGuard();

    assert.equal(urlTracking.getUrlTrackingProtection(), false);

    // Preserves non-tracking parameters and fragments while stripping global trackers
    const res1 = urlTracking.stripTrackingParams(
        'https://example.com/article?id=42&utm_source=newsletter&utm_medium=email&fbclid=abc123&gclid=xyz#section-2'
    );
    assert.equal(res1.changed, true);
    assert.equal(res1.removedCount, 4);
    assert.equal(res1.url, 'https://example.com/article?id=42#section-2');

    // Case-insensitive query key matching
    const resCase = urlTracking.stripTrackingParams('https://example.com/?UTM_SOURCE=x&MSCLKID=y&q=search');
    assert.equal(resCase.changed, true);
    assert.equal(resCase.url, 'https://example.com/?q=search');

    // Preserves exact URL when no tracking parameters are present (no re-encoding)
    const untouchedRaw = 'https://example.com/search?q=hello+world&page=2';
    const resUntouched = urlTracking.stripTrackingParams(untouchedRaw);
    assert.equal(resUntouched.changed, false);
    assert.equal(resUntouched.url, untouchedRaw);

    // Domain-scoped stripping: YouTube preserves v and t while removing si/pp/feature
    const ytRes = urlTracking.stripTrackingParams('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=track99&pp=yg&feature=share');
    assert.equal(ytRes.changed, true);
    assert.equal(ytRes.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');

    const ytShortRes = urlTracking.stripTrackingParams('https://youtu.be/dQw4w9WgXcQ?si=track99&t=15');
    assert.equal(ytShortRes.changed, true);
    assert.equal(ytShortRes.url, 'https://youtu.be/dQw4w9WgXcQ?t=15');

    // Spotify strips si
    const spotifyRes = urlTracking.stripTrackingParams('https://open.spotify.com/track/123?si=abc123');
    assert.equal(spotifyRes.changed, true);
    assert.equal(spotifyRes.url, 'https://open.spotify.com/track/123');

    // X/Twitter strips s and t, whilst generic sites preserve s, t, and si
    const xRes = urlTracking.stripTrackingParams('https://x.com/user/status/12345?s=20&t=token1');
    assert.equal(xRes.changed, true);
    assert.equal(xRes.url, 'https://x.com/user/status/12345');

    const genericShortParams = 'https://example.org/search?s=query&t=120&si=metric';
    const genericRes = urlTracking.stripTrackingParams(genericShortParams);
    assert.equal(genericRes.changed, false);
    assert.equal(genericRes.url, genericShortParams);

    // Yahoo consent parameters must NOT be stripped
    const yahooUrl = 'https://news.yahoo.com/story.html?guccounter=1&guce_referrer=aHR0cHM6Ly93d3cuZ29vZ2xlLmNvbS8';
    assert.equal(urlTracking.stripTrackingParams(yahooUrl).changed, false);

    // Non-HTTP(S) schemes must be untouched
    assert.equal(urlTracking.stripTrackingParams('file:///home/user/doc.html?utm_source=local').changed, false);
    assert.equal(urlTracking.stripTrackingParams('about:blank?utm_source=x').changed, false);
    assert.equal(urlTracking.stripTrackingParams('javascript:alert(1)?utm_source=x').changed, false);

    // Signed URLs and OAuth/SSO URLs must be bypassed entirely
    const presigned = 'https://bucket.s3.amazonaws.com/file.zip?X-Amz-Signature=deadbeef&utm_source=cdn';
    assert.equal(urlTracking.stripTrackingParams(presigned).changed, false);
    const oauthUrl = 'https://auth.example.com/authorize?redirect_uri=https://app.example/cb&utm_source=login';
    assert.equal(urlTracking.stripTrackingParams(oauthUrl).changed, false);
    const samlUrl = 'https://sso.example.com/login?SAMLRequest=abc&fbclid=123';
    assert.equal(urlTracking.stripTrackingParams(samlUrl).changed, false);

    // Protected Google auth hosts and Trusted Sites must be bypassed
    const googleAuthUrl = 'https://accounts.google.com/signin/v2/identifier?utm_source=app&fbclid=123';
    assert.equal(urlTracking.stripTrackingParams(googleAuthUrl).changed, false);

    trustedDomains.setTrustedDomains(['shop.example']);
    assert.equal(
        urlTracking.stripTrackingParams('https://checkout.shop.example/pay?utm_source=ad&fbclid=99').changed,
        false
    );
    trustedDomains.setTrustedDomains([]);

    // cleanTrackingUrl respects runtime toggle
    const dirtyUrl = 'https://example.com/?utm_source=test&q=1';
    assert.equal(urlTracking.cleanTrackingUrl(dirtyUrl), dirtyUrl);
    urlTracking.setUrlTrackingProtection(true);
    assert.equal(urlTracking.cleanTrackingUrl(dirtyUrl), 'https://example.com/?q=1');
    urlTracking.setUrlTrackingProtection(false);

    console.log('✓ Core URL parameter stripping and safety guards verified');
}).then(() => {
    // 3. Network interception via attachNetworkHandlers (VM test)
    const threatShieldPath = path.join(rootDir, 'main', 'threatShield.js');
    const securitySubdir = path.join(rootDir, 'main', 'security') + path.sep;
    const facadePath = path.join(rootDir, 'security.js');

    const mockElectron = {
        app: { getPath: () => os.tmpdir() },
        ipcMain: { removeHandler() {}, handle() {}, on() {} },
        session: { fromPartition: () => ({}) },
        webContents: { fromId: () => null }
    };
    const mockThreatShield = {
        threatShield: {
            shouldBlock: (details) => Boolean(details?.url && details.url.includes('malware.example'))
        }
    };

    const vmCache = new Map();
    const loadSecurityModule = (filePath) => {
        const resolved = require.resolve(filePath);
        if (vmCache.has(resolved)) return vmCache.get(resolved).exports;
        const mod = { exports: {} };
        vmCache.set(resolved, mod);
        const dir = path.dirname(resolved);
        const code = fs.readFileSync(resolved, 'utf8');
        const wrapped = `(function (exports, require, module, __filename, __dirname, console) {\n${code}\n})`;
        const fn = vm.runInThisContext(wrapped, { filename: resolved });
        const localRequire = (id) => {
            if (id === 'electron') return mockElectron;
            if (id === '@ghostery/adblocker-electron') return { ElectronBlocker: {} };
            if (id === threatShieldPath || path.resolve(dir, id) === threatShieldPath) return mockThreatShield;
            if (id.startsWith('.') || id.startsWith('/')) {
                const target = require.resolve(path.resolve(dir, id));
                if (target === facadePath || target.startsWith(securitySubdir)) {
                    return loadSecurityModule(target);
                }
                return require(target);
            }
            return require(id);
        };
        fn(mod.exports, localRequire, mod, resolved, dir, { warn() {}, error() {}, log() {} });
        return mod.exports;
    };

    const securityApi = loadSecurityModule(facadePath);
    const urlTrackingVm = loadSecurityModule(path.join(rootDir, 'main', 'security', 'urlTracking.js'));

    let beforeRequestListener = null;
    const mockSession = {
        webRequest: {
            onBeforeRequest(_filter, listener) { beforeRequestListener = listener; },
            onHeadersReceived() {}
        }
    };
    securityApi.attachNetworkHandlers(mockSession);
    assert.equal(typeof beforeRequestListener, 'function');

    const invokeRequest = (details) => {
        let decision = null;
        beforeRequestListener(details, (res) => { decision = res; });
        return decision;
    };

    // Disabled by default: no redirect
    securityApi.setUrlTrackingProtection(false);
    assert.deepEqual(
        invokeRequest({ url: 'https://news.example/post?utm_source=rss&id=7', resourceType: 'mainFrame', method: 'GET', webContentsId: 10 }),
        {}
    );

    // Enabled: GET mainFrame redirects to cleaned URL
    securityApi.setUrlTrackingProtection(true);
    urlTrackingVm.resetRedirectGuard();
    assert.deepEqual(
        invokeRequest({ url: 'https://news.example/post?utm_source=rss&id=7', resourceType: 'mainFrame', method: 'GET', webContentsId: 10 }),
        { redirectURL: 'https://news.example/post?id=7' }
    );

    // Redirect loop guard blocks immediate repeat redirect for same webContentsId + cleaned URL
    assert.deepEqual(
        invokeRequest({ url: 'https://news.example/post?utm_source=rss&id=7', resourceType: 'mainFrame', method: 'GET', webContentsId: 10 }),
        {}
    );

    // Different webContentsId still cleans normally
    assert.deepEqual(
        invokeRequest({ url: 'https://news.example/post?utm_source=rss&id=7', resourceType: 'mainFrame', method: 'GET', webContentsId: 11 }),
        { redirectURL: 'https://news.example/post?id=7' }
    );

    // POST mainFrame and subresources must NOT be redirected
    assert.deepEqual(
        invokeRequest({ url: 'https://news.example/submit?utm_source=rss', resourceType: 'mainFrame', method: 'POST', webContentsId: 12 }),
        {}
    );
    assert.deepEqual(
        invokeRequest({ url: 'https://cdn.example/pixel.js?fbclid=123', resourceType: 'script', method: 'GET', webContentsId: 12 }),
        {}
    );
    assert.deepEqual(
        invokeRequest({ url: 'https://api.example/data?utm_source=app', resourceType: 'xhr', method: 'GET', webContentsId: 12 }),
        {}
    );

    // Trusted Sites are exempt
    securityApi.setTrustedDomains(['shop.example']);
    assert.deepEqual(
        invokeRequest({ url: 'https://shop.example/cart?fbclid=123', resourceType: 'mainFrame', method: 'GET', webContentsId: 13 }),
        {}
    );
    securityApi.setTrustedDomains([]);

    // Threat Shield precedence: blocked even when URL contains tracking parameters
    assert.deepEqual(
        invokeRequest({ url: 'https://malware.example/phish?utm_source=mail', resourceType: 'mainFrame', method: 'GET', webContentsId: 14 }),
        { cancel: true }
    );

    console.log('✓ Network onBeforeRequest interception, loop guard, and exemptions verified');
}).then(() => {
    // 4. Context menu link and share cleaning
    const security = require('../security');
    security.setTrustedDomains([]);
    security.setUrlTrackingProtection(false);

    const clipboardWrites = [];
    const sentShortcuts = [];
    const openedShareUrls = [];

    class FakeMenuItem {
        constructor(opts) {
            Object.assign(this, opts);
        }
    }
    class FakeMenu {
        constructor() {
            this.items = [];
        }
        append(item) {
            this.items.push(item);
        }
        popup() {}
    }

    const fakeElectron = {
        Menu: FakeMenu,
        MenuItem: FakeMenuItem,
        shell: { openPath: () => {}, openExternal: async () => {} },
        clipboard: { writeText: (text) => clipboardWrites.push(text) }
    };

    const fakeConfig = {
        CONFIG_DIR: os.tmpdir(),
        loadBrowserConfig: () => ({ email_handler: 'https://mail.example/compose?su=%s&body=%b' }),
        saveBrowserConfig: () => {},
        updateBrowserConfig: () => {},
        restartApp: () => {},
        buildEmailComposeUrl: (tpl, data) => `${tpl}|${data.body}`
    };

    const contextMenus = loadModuleWithMockedElectron('main/contextMenus.js', {
        electron: fakeElectron,
        './config': fakeConfig,
        '../security': security,
        './mediaOffload': { isCandidateMediaUrl: () => false, spawnMpvProcess: () => ({}) }
    });

    const mockWin = {
        isDestroyed: () => false,
        webContents: {
            send: (_channel, action, ...args) => {
                if (action === 'open-transient-share') {
                    openedShareUrls.push(args[0]);
                } else {
                    sentShortcuts.push({ action, args });
                }
            }
        }
    };

    const mockWebContents = {
        getURL: () => 'https://example.com/post?utm_source=feed&id=5',
        getTitle: () => 'Example Post'
    };

    const dirtyLink = 'https://example.org/item?id=99&fbclid=fb123&utm_campaign=spring';

    // When disabled, copy and share keep raw tracking parameters
    security.setUrlTrackingProtection(false);
    const menuOff = contextMenus.buildWebviewContextMenu(
        { linkURL: dirtyLink, pageURL: mockWebContents.getURL() },
        mockWebContents,
        { getMainWindow: () => mockWin }
    );
    const copyItemOff = menuOff.items.find(i => i.label === 'Copy Link Address');
    copyItemOff.click();
    assert.equal(clipboardWrites.pop(), dirtyLink);

    const shareMenuOff = menuOff.items.find(i => i.label === 'Share...').submenu;
    shareMenuOff.items.find(i => i.label === 'Copy Markdown Link').click();
    assert.equal(clipboardWrites.pop(), `[Example Post](${dirtyLink})`);

    // When enabled, copy, markdown link, QR send, social share, and email compose receive cleaned URLs
    security.setUrlTrackingProtection(true);
    const menuOn = contextMenus.buildWebviewContextMenu(
        { linkURL: dirtyLink, pageURL: mockWebContents.getURL() },
        mockWebContents,
        { getMainWindow: () => mockWin }
    );
    const cleanLink = 'https://example.org/item?id=99';

    menuOn.items.find(i => i.label === 'Copy Link Address').click();
    assert.equal(clipboardWrites.pop(), cleanLink);

    const shareMenuOn = menuOn.items.find(i => i.label === 'Share...').submenu;
    shareMenuOn.items.find(i => i.label === 'Copy Markdown Link').click();
    assert.equal(clipboardWrites.pop(), `[Example Post](${cleanLink})`);

    shareMenuOn.items.find(i => i.label === 'Send to Mobile (QR Code)').click();
    assert.deepEqual(sentShortcuts.pop(), { action: 'send-to-mobile', args: [cleanLink, 'Example Post'] });

    shareMenuOn.items.find(i => i.label === 'Share to X (Twitter)').click();
    const xShareUrl = openedShareUrls.pop();
    assert(xShareUrl.includes(encodeURIComponent(cleanLink)), 'Share to X must receive cleaned URL');
    assert(!xShareUrl.includes('fbclid'), 'Share to X must not include fbclid');

    shareMenuOn.items.find(i => i.label === 'Share via Email').click();
    const emailShareUrl = openedShareUrls.pop();
    assert(emailShareUrl.includes('https://example.com/post?id=5'), 'Share via Email must clean page URL');
    assert(!emailShareUrl.includes('utm_source'), 'Share via Email must strip utm_source');

    security.setUrlTrackingProtection(false);
    console.log('✓ Context menu Copy Link Address and Share actions verified');
}).then(() => {
    // 5. Preferences template, preferences.js, and main.js wiring checks
    const prefsHtml = fs.readFileSync(path.join(rootDir, 'templates', 'preferences.html'), 'utf8');
    const privacyTabStart = prefsHtml.indexOf('id="tab-privacy"');
    const permsTabStart = prefsHtml.indexOf('id="tab-permissions"');
    const toggleIdx = prefsHtml.indexOf('id="setting-url-tracking-protection"');
    assert(privacyTabStart !== -1 && permsTabStart !== -1 && toggleIdx !== -1);
    assert(
        toggleIdx > privacyTabStart && toggleIdx < permsTabStart,
        'setting-url-tracking-protection must be inside #tab-privacy'
    );

    const prefsJs = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'preferences.js'), 'utf8');
    assert(
        prefsJs.includes("setCheckboxState('setting-url-tracking-protection', cfg.url_tracking_protection === true)"),
        'preferences.js must hydrate setting-url-tracking-protection'
    );
    assert(
        prefsJs.includes("bindPartialSetting('setting-url-tracking-protection', 'url_tracking_protection'"),
        'preferences.js must bind setting-url-tracking-protection to url_tracking_protection'
    );

    const mainJs = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
    assert(
        mainJs.includes('security.setUrlTrackingProtection'),
        'main.js must initialise security.setUrlTrackingProtection'
    );
    assert(
        mainJs.includes('onUrlTrackingProtectionChange: security.setUrlTrackingProtection'),
        'main.js must register onUrlTrackingProtectionChange hook'
    );

    const urlTrackingSrc = fs.readFileSync(path.join(rootDir, 'main', 'security', 'urlTracking.js'), 'utf8');
    assert(!urlTrackingSrc.includes('--'), 'main/security/urlTracking.js must not contain double dashes');
    assert(!urlTrackingSrc.includes('\u2014'), 'main/security/urlTracking.js must not contain em dashes');

    console.log('✓ Preferences UI, main.js wiring, and style rules verified');
    console.log('All Mise URL Tracking Protection tests passed successfully!');
}).catch((err) => {
    console.error(err);
    process.exit(1);
});
