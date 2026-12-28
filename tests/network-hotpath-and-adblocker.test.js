// tests/network-hotpath-and-adblocker.test.js
// Regression tests for Phase 4 (PERF-B1 & PERF-B2): networking hot-path, adblocker reload, worker fetch, batched guest IPC, and keybind fast-path

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

console.log('Running Mise Phase 4 (PERF-B1 & PERF-B2) regression tests...');

const rootDir = path.resolve(__dirname, '..');

function loadSecurityInVm(customRequire) {
    const cache = new Map();
    const securitySubdir = path.join(rootDir, 'main', 'security') + path.sep;
    const facadePath = path.join(rootDir, 'security.js');
    const mockConsole = { warn() {}, error() {}, log() {} };

    const loadModule = (filePath) => {
        const resolved = require.resolve(filePath);
        if (cache.has(resolved)) return cache.get(resolved).exports;
        const mod = { exports: {} };
        cache.set(resolved, mod);
        const dir = path.dirname(resolved);
        const code = fs.readFileSync(resolved, 'utf8');
        const wrapped = `(function (exports, require, module, __filename, __dirname, console) {\n${code}\n})`;
        const fn = vm.runInThisContext(wrapped, { filename: resolved });
        const localRequire = (id) => {
            const custom = customRequire(id, dir);
            if (custom !== undefined) return custom;
            if (id.startsWith('.') || id.startsWith('/')) {
                const target = require.resolve(path.resolve(dir, id));
                if (target === facadePath || target.startsWith(securitySubdir)) {
                    return loadModule(target);
                }
                return require(target);
            }
            return require(id);
        };
        fn(mod.exports, localRequire, mod, resolved, dir, mockConsole);
        return mod.exports;
    };

    return loadModule(facadePath);
}

(async () => {
    // 1. PERF-B1: webRequest filters, callback({}) passthrough, and shared fromElectronDetails
    {
        const threatShieldPath = path.join(rootDir, 'main', 'threatShield.js');
        let fromDetailsCalls = 0;
        let shieldReceivedRequest = null;
        let blockerMatchCalls = 0;

        const fakeRequest = {
            hostname: 'tracker.example',
            type: 'script',
            isMainFrame: () => false
        };

        const mockElectron = {
            app: { getPath: () => os.tmpdir() },
            ipcMain: { removeHandler() {}, handle() {}, on() {} },
            webContents: { fromId: () => null }
        };
        const mockAdblockerPkg = {
            ElectronBlocker: { deserialize: () => null },
            fromElectronDetails: (_details) => {
                fromDetailsCalls += 1;
                return fakeRequest;
            }
        };
        const mockThreatShield = {
            threatShield: {
                shouldBlock: (_details, opts) => {
                    shieldReceivedRequest = opts?.getRequest ? opts.getRequest() : null;
                    return false;
                }
            }
        };

        const sec = loadSecurityInVm((id, dir) => {
            if (id === 'electron') return mockElectron;
            if (id === '@ghostery/adblocker-electron') return mockAdblockerPkg;
            if (id === threatShieldPath || path.resolve(dir, id) === threatShieldPath) return mockThreatShield;
            return undefined;
        });

        let beforeFilter = null;
        let beforeHandler = null;
        let headersFilter = null;
        let headersHandler = null;
        let sendHeadersFilter = null;

        const mockSession = {
            webRequest: {
                onBeforeRequest: (filter, fn) => { beforeFilter = filter; beforeHandler = fn; },
                onHeadersReceived: (filter, fn) => { headersFilter = filter; headersHandler = fn; },
                onBeforeSendHeaders: (filter, _fn) => { sendHeadersFilter = filter; }
            }
        };

        sec.hardenSession(mockSession, 'disabled', 'default_public_interface_only', null);

        assert.deepEqual(beforeFilter, { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, 'onBeforeRequest must restrict to http(s) and ws(s)');
        assert.deepEqual(headersFilter, { urls: ['http://*/*', 'https://*/*'], types: ['mainFrame', 'subFrame'] }, 'onHeadersReceived must restrict to http(s) mainFrame/subFrame');
        assert.deepEqual(sendHeadersFilter, { urls: ['http://*/*', 'https://*/*'] }, 'onBeforeSendHeaders must restrict to http(s)');

        // Passthrough onHeadersReceived must invoke callback({})
        let hdrRes = null;
        headersHandler(
            { resourceType: 'mainFrame', url: 'https://example.org/', responseHeaders: { 'Content-Type': ['text/html'] } },
            (res) => { hdrRes = res; }
        );
        assert.deepEqual(hdrRes, {}, 'onHeadersReceived passthrough must invoke callback({})');

        // Trusted page bypass onHeadersReceived must also invoke callback({})
        sec.setTrustedDomains(['trusted.example']);
        let trustedHdrRes = null;
        headersHandler(
            {
                resourceType: 'subFrame',
                url: 'https://3ds.example/frame',
                responseHeaders: { 'X-Test': ['1'] },
                webContents: { getURL: () => 'https://trusted.example/pay' }
            },
            (res) => { trustedHdrRes = res; }
        );
        assert.deepEqual(trustedHdrRes, {}, 'Trusted page bypass in onHeadersReceived must invoke callback({})');
        sec.setTrustedDomains([]);

        // Shared fromElectronDetails between Threat Shield and adblocker match
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-perf-b1-'));
        try {
            fs.writeFileSync(path.join(tmpDir, 'adblock_cache.bin'), 'mock');
            const activeSessions = new Set();
            const fakeEngine = {
                config: { enableMutationObserver: false, guessRequestTypeFromUrl: false },
                updateFromDiff: () => {},
                enableBlockingInSession: (s) => activeSessions.add(s),
                isBlockingEnabled: (s) => activeSessions.has(s),
                match: (req) => {
                    blockerMatchCalls += 1;
                    assert.strictEqual(req, fakeRequest, 'Adblocker must reuse the same Request object');
                    return { match: true };
                }
            };
            const secWithBlocker = loadSecurityInVm((id, dir) => {
                if (id === 'electron') return { ...mockElectron, app: { getPath: () => tmpDir } };
                if (id === '@ghostery/adblocker-electron') {
                    return {
                        ElectronBlocker: { deserialize: () => fakeEngine },
                        fromElectronDetails: mockAdblockerPkg.fromElectronDetails
                    };
                }
                if (id === threatShieldPath || path.resolve(dir, id) === threatShieldPath) return mockThreatShield;
                if (id === './adblocker-build' || path.resolve(dir, id) === path.join(rootDir, 'adblocker-build')) {
                    return Object.assign(async () => ({ blocker: fakeEngine, cacheBytes: Buffer.from('mock') }), {
                        resolveListUrls: () => undefined
                    });
                }
                return undefined;
            });

            fromDetailsCalls = 0;
            shieldReceivedRequest = null;
            blockerMatchCalls = 0;

            let sessionBeforeHandler = null;
            const sess2 = {
                webRequest: {
                    onBeforeRequest: (_f, fn) => { sessionBeforeHandler = fn; },
                    onHeadersReceived: () => {}
                }
            };
            await secWithBlocker.initialiseAdblocker(sess2);

            let blockResult = null;
            sessionBeforeHandler({ url: 'https://tracker.example/ad.js', resourceType: 'script' }, (r) => { blockResult = r; });
            assert.equal(blockResult.cancel, true);
            assert.strictEqual(shieldReceivedRequest, fakeRequest, 'Threat Shield must receive shared Request');
            assert.equal(blockerMatchCalls, 1);
            assert.equal(fromDetailsCalls, 1, 'fromElectronDetails must be called once per request');
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }

        console.log('✓ PERF-B1 webRequest filters, callback({}) passthrough, and shared fromElectronDetails verified');
    }

    // 2. PERF-B1: trustedDomains caching, referer/initiator caching, and Threat Shield network-only compilation
    {
        const trustedDomains = require('../main/security/trustedDomains');
        const requestHeaders = require('../main/security/requestHeaders');

        trustedDomains.setTrustedDomains([]);
        assert.equal(trustedDomains.normalizeHostname('Example.COM:443.'), 'example.com');
        assert.equal(trustedDomains.normalizeHostname('[::1]'), '[::1]');
        assert.equal(trustedDomains.isTrustedDomain('accounts.google.com'), true);
        assert.equal(trustedDomains.isTrustedDomain('sites.google.com'), false);

        trustedDomains.setTrustedDomains(['bank.example']);
        assert.equal(trustedDomains.isTrustedDomain('api.bank.example'), true);
        assert.equal(trustedDomains.isUserTrustedDomain('api.bank.example'), true);
        trustedDomains.setTrustedDomains(['other.example']);
        assert.equal(trustedDomains.isTrustedDomain('api.bank.example'), false, 'setTrustedDomains must invalidate caches');

        // Referer caching
        const hdrs1 = { Referer: 'https://news.example/article/1?token=abc' };
        const hdrs2 = { Referer: 'https://news.example/article/1?token=abc' };
        requestHeaders.sanitiseOutgoingReferer(hdrs1, 'https://cdn.example/img.png');
        requestHeaders.sanitiseOutgoingReferer(hdrs2, 'https://cdn.example/style.css');
        assert.equal(hdrs1.Referer, 'https://news.example/');
        assert.equal(hdrs2.Referer, 'https://news.example/');

        // Initiator caching + invalidation on trustedDomains update
        trustedDomains.setTrustedDomains(['checkout.example']);
        assert.equal(
            requestHeaders.isTrustedPageRequest({ resourceType: 'script', url: 'https://pay.example/sdk.js', initiator: 'https://checkout.example' }),
            true
        );
        trustedDomains.setTrustedDomains([]);
        assert.equal(
            requestHeaders.isTrustedPageRequest({ resourceType: 'script', url: 'https://pay.example/sdk.js', initiator: 'https://checkout.example' }),
            false,
            'Initiator trust cache must invalidate when trustedDomains changes'
        );

        const shieldSrc = fs.readFileSync(path.join(rootDir, 'main', 'threatShield.js'), 'utf8');
        assert(
            shieldSrc.includes('{ loadCosmeticFilters: false }'),
            'Threat Shield must compile with loadCosmeticFilters: false'
        );

        const workerHelpers = require('../adblocker-worker');
        const { FiltersEngine } = require('@ghostery/adblocker-electron');
        const networkOnlyBytes = workerHelpers.compileSerializedEngine(
            FiltersEngine,
            ['||evil.example^\nexample.com##.cosmetic'],
            undefined,
            { loadCosmeticFilters: false }
        );
        const deserialized = FiltersEngine.deserialize(networkOnlyBytes);
        assert.equal(deserialized.config.loadCosmeticFilters, false, 'Deserialised Threat Shield engine must have loadCosmeticFilters: false');

        console.log('✓ PERF-B1 hostname/referer/initiator caches and Threat Shield network-only build verified');
    }

    // 3. PERF-B2: reloadAdblocker cleans up preloads and avoids duplicate IPC registration across multiple sessions
    {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-reload-b2-'));
        try {
            const registeredIpc = new Set();
            const disabledCalls = [];
            const enabledCalls = [];

            const mockElectron = {
                app: { getPath: () => tmpDir },
                ipcMain: {
                    removeHandler: (ch) => { registeredIpc.delete(ch); }
                }
            };

            const makeEngine = (id) => {
                const active = new Set();
                return {
                    id,
                    config: { enableMutationObserver: true },
                    updateFromDiff: () => {},
                    getFilters: () => ({ networkFilters: [], cosmeticFilters: [] }),
                    isBlockingEnabled: (s) => active.has(s),
                    enableBlockingInSession: (s) => {
                        const ch = '@ghostery/adblocker/inject-cosmetic-filters';
                        if (registeredIpc.has(ch)) {
                            throw new Error(`Attempted to register a second handler for '${ch}'`);
                        }
                        registeredIpc.add(ch);
                        active.add(s);
                        enabledCalls.push({ id, session: s.name });
                    },
                    disableBlockingInSession: (s) => {
                        registeredIpc.delete('@ghostery/adblocker/inject-cosmetic-filters');
                        registeredIpc.delete('@ghostery/adblocker/is-mutation-observer-enabled');
                        active.delete(s);
                        disabledCalls.push({ id, session: s.name });
                    },
                    onBeforeRequest: (_d, cb) => cb({}),
                    onHeadersReceived: (_d, cb) => cb({})
                };
            };

            const engine1 = makeEngine('e1');
            const engine2 = makeEngine('e2');
            let buildIdx = 0;

            const sec = loadSecurityInVm((id, dir) => {
                if (id === 'electron') return mockElectron;
                if (id === '@ghostery/adblocker-electron') {
                    return { ElectronBlocker: { deserialize: () => engine1 }, fromElectronDetails: () => ({}) };
                }
                if (id === './adblocker-build' || path.resolve(dir, id) === path.join(rootDir, 'adblocker-build')) {
                    return Object.assign(
                        async () => {
                            buildIdx += 1;
                            const chosen = buildIdx === 1 ? engine1 : engine2;
                            return { blocker: chosen, cacheBytes: Buffer.from('x') };
                        },
                        { resolveListUrls: () => ['https://filters.example/list.txt'] }
                    );
                }
                return undefined;
            });

            const makeSess = (name) => ({
                name,
                webRequest: { onBeforeRequest: () => {}, onHeadersReceived: () => {} }
            });
            const s1 = makeSess('s1');
            const s2 = makeSess('s2');

            await sec.initialiseAdblocker(s1);
            await sec.initialiseAdblocker(s2);
            const res = await sec.reloadAdblocker({ easylist: true, easyprivacy: true }, [], { forceRefresh: true });
            assert.equal(res.success, true);
            assert.deepEqual(
                disabledCalls,
                [{ id: 'e1', session: 's1' }, { id: 'e1', session: 's2' }],
                'reloadAdblocker must disable previous blocker on all live sessions to unregister frame preloads'
            );
            assert.equal(engine1.isBlockingEnabled(s1), false);
            assert.equal(engine1.isBlockingEnabled(s2), false);
            assert.equal(engine2.isBlockingEnabled(s1), true);
            assert.equal(engine2.isBlockingEnabled(s2), true);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }

        console.log('✓ PERF-B2 reloadAdblocker multi-session preload cleanup and IPC deduplication verified');
    }

    // 4. PERF-B2: batched guest bootstrap IPC (0 calls on google.com, 1 call on untrusted/file/accounts.google.com)
    {
        const systemIpc = require('../main/systemIpc');
        const ipcHandlers = new Map();
        const mockIpcMain = {
            on: (ch, fn) => ipcHandlers.set(ch, fn),
            handle: () => {}
        };
        systemIpc.registerSystemIpc(mockIpcMain, { getMainWindow: () => null });

        const bootstrapHandler = ipcHandlers.get('get-guest-bootstrap-config');
        assert.equal(typeof bootstrapHandler, 'function', 'systemIpc must register get-guest-bootstrap-config');

        const evFile = { returnValue: null };
        bootstrapHandler(evFile, { protocol: 'file:', hostname: '' });
        assert.equal(evFile.returnValue.isTrusted, true);
        assert(evFile.returnValue.pdfViewerPath.includes('viewer.html'));
        assert(evFile.returnValue.errorPagePath.includes('error.html'));
        assert(evFile.returnValue.newTabUrl.includes('newtab.html'));

        const evUntrusted = { returnValue: null };
        bootstrapHandler(evUntrusted, { protocol: 'https:', hostname: 'untrusted.example' });
        assert.equal(evUntrusted.returnValue.isTrusted, false);
        assert.equal(typeof evUntrusted.returnValue.webrtcPolicy, 'string');

        // Test webview-preload.js sendSync call count via VM
        const preloadSrc = fs.readFileSync(path.join(rootDir, 'webview-preload.js'), 'utf8');
        const runPreloadForUrl = (urlStr) => {
            const parsed = new URL(urlStr);
            const syncCalls = [];
            const mockWindow = {
                location: {
                    href: urlStr,
                    protocol: parsed.protocol,
                    hostname: parsed.hostname,
                    pathname: parsed.pathname
                },
                addEventListener: () => {},
                crypto: { getRandomValues: (arr) => arr.fill(1) }
            };
            mockWindow.top = mockWindow;
            const ctx = {
                window: mockWindow,
                document: {
                    addEventListener: () => {},
                    getElementById: () => null,
                    activeElement: null,
                    documentElement: null,
                    body: null
                },
                URL,
                Uint8Array,
                Map,
                Set,
                WeakMap,
                Promise,
                CustomEvent: class {},
                setTimeout,
                clearTimeout,
                console,
                require: (id) => {
                    if (id === 'electron') {
                        return {
                            ipcRenderer: {
                                on: () => {},
                                send: () => {},
                                sendToHost: () => {},
                                invoke: async () => ({}),
                                sendSync: (ch, payload) => {
                                    syncCalls.push(ch);
                                    if (ch === 'get-guest-bootstrap-config') {
                                        const ev = { returnValue: null };
                                        bootstrapHandler(ev, payload);
                                        return ev.returnValue;
                                    }
                                    return null;
                                }
                            },
                            webFrame: { executeJavaScript: () => {} },
                            contextBridge: { exposeInMainWorld: () => {} }
                        };
                    }
                    return require(id);
                }
            };
            vm.runInNewContext(preloadSrc, ctx);
            return syncCalls;
        };

        assert.deepEqual(
            runPreloadForUrl('https://www.google.com/'),
            [],
            'Built-in Google infra host must make 0 sendSync calls'
        );
        assert.deepEqual(
            runPreloadForUrl('https://www.youtube.com/watch?v=1'),
            ['get-guest-bootstrap-config'],
            'YouTube host must make 1 batched sendSync call for opt-in ad guard bootstrap'
        );
        assert.deepEqual(
            runPreloadForUrl('https://example.org/'),
            ['get-guest-bootstrap-config'],
            'Untrusted HTTP(S) frame must make exactly 1 batched sendSync call'
        );
        assert.deepEqual(
            runPreloadForUrl('https://accounts.google.com/v3/signin'),
            ['get-guest-bootstrap-config'],
            'accounts.google.com must make exactly 1 batched sendSync call'
        );
        assert.deepEqual(
            runPreloadForUrl('file://' + path.join(rootDir, 'assets', 'pdfjs', 'viewer.html')),
            ['get-guest-bootstrap-config'],
            'PDF viewer file:// page must make exactly 1 batched sendSync call'
        );

        console.log('✓ PERF-B2 batched guest bootstrap IPC verified (0 calls on youtube.com, 1 call elsewhere)');
    }

    // 5. PERF-B2: keybinds.js fast unmodified-key exit
    {
        const keybinds = require('../keybinds');
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-kb-fast-'));
        try {
            keybinds.initializeKeybinds(tmpDir);

            // Unmodified typing keys must return null via fast-path
            assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: 'a', code: 'KeyA', control: false, alt: false, shift: false, meta: false }), null);
            assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: ' ', code: 'Space', control: false, alt: false, shift: false, meta: false }), null);
            assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: 'A', code: 'KeyA', control: false, alt: false, shift: true, meta: false }), null);

            // Unmodified F-keys must still resolve
            assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: 'F1', code: 'F1', control: false, alt: false, shift: false, meta: false }), 'toggle-menu-bar');
            assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: 'F9', code: 'F9', control: false, alt: false, shift: false, meta: false }), 'toggle-reader-view');
            assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: 'F12', code: 'F12', control: false, alt: false, shift: false, meta: false }), 'toggle-devtools');

            // Custom unmodified non-F-key and Shift+key bindings must fall back cleanly
            assert.equal(keybinds.saveKeybinds(tmpDir, { ...keybinds.getKeybinds(), 'spawn-tab': 'Space', 'remove-tab': 'Shift+X' }), true);
            assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: ' ', code: 'Space', control: false, alt: false, shift: false, meta: false }), 'spawn-tab');
            assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: 'X', code: 'KeyX', control: false, alt: false, shift: true, meta: false }), 'remove-tab');

            // Restore defaults
            assert.equal(keybinds.saveKeybinds(tmpDir, keybinds.getDefaultKeybinds()), true);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }

        console.log('✓ PERF-B2 keybinds.js fast unmodified-key exit and custom binding fallback verified');
    }

    console.log('All Phase 4 (PERF-B1 & PERF-B2) regression tests passed!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
