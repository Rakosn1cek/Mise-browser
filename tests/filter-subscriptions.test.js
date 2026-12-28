// tests/filter-subscriptions.test.js
// Verification for community filter list subscriptions, validation, and session hot-swapping

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Worker } = require('node:worker_threads');
const { ElectronBlocker, adsAndTrackingLists, Request } = require('@ghostery/adblocker-electron');

console.log('Running Mise filter list subscriptions regression tests...');

// 1. Validation & SSRF Security Guards
{
    const { validateFilterLists, DEFAULT_FILTER_LISTS } = require('../main/config');

    assert.equal(typeof validateFilterLists, 'function', 'validateFilterLists must be exported');

    // Reject non-objects
    assert.equal(validateFilterLists(null), null);
    assert.equal(validateFilterLists(undefined), null);
    assert.equal(validateFilterLists('invalid'), null);
    assert.equal(validateFilterLists([1, 2, 3]), null);

    // Reject non-boolean values in presets
    assert.equal(validateFilterLists({ easylist: 'yes' }), null);
    assert.equal(validateFilterLists({ annoyances: 1 }), null);
    assert.equal(validateFilterLists({ quick_fixes: 'yes' }), null);

    // Accept valid booleans and default missing ones
    assert.equal(DEFAULT_FILTER_LISTS.quick_fixes, false, 'quick_fixes must default to false (opt-in)');
    const validPresets = validateFilterLists({ annoyances: true, social: true });
    assert.equal(validPresets.easylist, true);
    assert.equal(validPresets.easyprivacy, true);
    assert.equal(validPresets.annoyances, true);
    assert.equal(validPresets.social, true);
    assert.equal(validPresets.quick_fixes, false);
    assert.equal(validateFilterLists({ quick_fixes: true }).quick_fixes, true);
    assert.deepEqual(validPresets.custom_urls, []);

    // Reject insecure HTTP protocols
    assert.equal(validateFilterLists({ custom_urls: ['http://example.com/rules.txt'] }), null);
    assert.equal(validateFilterLists({ custom_urls: ['file:///etc/hosts'] }), null);
    assert.equal(validateFilterLists({ custom_urls: ['data:text/plain;base64,abc'] }), null);

    // Reject private IP ranges and localhost (SSRF protection)
    assert.equal(validateFilterLists({ custom_urls: ['https://localhost/list.txt'] }), null);
    assert.equal(validateFilterLists({ custom_urls: ['https://127.0.0.1/list.txt'] }), null);
    assert.equal(validateFilterLists({ custom_urls: ['https://10.0.0.5/list.txt'] }), null);
    assert.equal(validateFilterLists({ custom_urls: ['https://192.168.1.100/list.txt'] }), null);
    assert.equal(validateFilterLists({ custom_urls: ['https://172.16.0.1/list.txt'] }), null);
    assert.equal(validateFilterLists({ custom_urls: ['https://172.31.255.255/list.txt'] }), null);

    // Accept valid HTTPS URLs
    const withCustom = validateFilterLists({
        custom_urls: [
            'https://filters.example.org/list1.txt',
            'https://community-rules.com/adblock.txt'
        ]
    });
    assert.deepEqual(withCustom.custom_urls, [
        'https://filters.example.org/list1.txt',
        'https://community-rules.com/adblock.txt'
    ]);

    // Enforce 10 URL maximum cap
    const elevenUrls = Array.from({ length: 11 }, (_, i) => `https://example${i}.com/list.txt`);
    assert.equal(validateFilterLists({ custom_urls: elevenUrls }), null);

    // Enforce 2048 character URL limit
    const oversizeUrl = 'https://example.com/' + 'a'.repeat(2048);
    assert.equal(validateFilterLists({ custom_urls: [oversizeUrl] }), null);

    console.log('✓ Filter list schema, URL validation, and SSRF security guards verified');
}

// 2. Recipe Resolution Logic
{
    const buildAdblocker = require('../adblocker-build');
    const {
        resolveListUrls,
        partitionListUrls,
        TRACKING_LIST_URLS,
        ANNOYANCE_LIST_URLS,
        SOCIAL_LIST_URLS,
        QUICK_FIXES_LIST_URLS
    } = buildAdblocker;

    // Default configuration must resolve identically to adsAndTrackingLists
    assert.equal(resolveListUrls(null), adsAndTrackingLists);
    assert.equal(resolveListUrls({}), adsAndTrackingLists);
    assert.equal(resolveListUrls({ easylist: true, easyprivacy: true }), adsAndTrackingLists);

    // Annoyances toggle appends annoyance lists
    const withAnnoyances = resolveListUrls({ easylist: true, easyprivacy: true, annoyances: true });
    ANNOYANCE_LIST_URLS.forEach(url => {
        assert(withAnnoyances.includes(url), `Annoyances list must include ${url}`);
    });

    // Social toggle appends Fanboy social list
    const withSocial = resolveListUrls({ easylist: true, easyprivacy: true, social: true });
    SOCIAL_LIST_URLS.forEach(url => {
        assert(withSocial.includes(url), `Social list must include ${url}`);
    });

    // Quick Fixes toggle appends uBO quick-fixes list as optional
    const withQuickFixes = resolveListUrls({ easylist: true, easyprivacy: true, quick_fixes: true });
    QUICK_FIXES_LIST_URLS.forEach(url => {
        assert(withQuickFixes.includes(url), `Quick Fixes list must include ${url}`);
    });
    const partitionedQuickFixes = partitionListUrls({ easylist: true, easyprivacy: true, quick_fixes: true });
    QUICK_FIXES_LIST_URLS.forEach(url => {
        assert(partitionedQuickFixes.optionalUrls.includes(url), `Quick Fixes list must be partitioned into optionalUrls: ${url}`);
    });

    // Custom URLs are included
    const customRecipe = resolveListUrls({
        easylist: true,
        easyprivacy: true,
        custom_urls: ['https://custom.filter/rules.txt']
    });
    assert(customRecipe.includes('https://custom.filter/rules.txt'));

    console.log('✓ Filter list recipe resolution and preset composition verified');
}

// 3. Cache Hashing Determinism
{
    const security = require('../security');
    const { getFilterCachePath } = security;

    const defaultPath = getFilterCachePath(adsAndTrackingLists);
    assert(defaultPath.endsWith('adblock_cache.bin'), 'Default recipe must resolve to canonical adblock_cache.bin');

    const customUrls1 = ['https://a.org/list.txt', 'https://b.org/list.txt'];
    const customUrls2 = ['https://b.org/list.txt', 'https://a.org/list.txt'];

    const path1 = getFilterCachePath(customUrls1);
    const path2 = getFilterCachePath(customUrls2);

    assert(path1.includes('adblock_cache_'), 'Custom recipe must generate a hash-suffixed cache filename');
    assert.equal(path1, path2, 'Sorted URLs must produce identical deterministic cache path');

    console.log('✓ Deterministic recipe cache hashing verified');
}

// 4. Hot-Swapping across Mock Sessions
(async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-hotswap-test-'));
    try {
        const rootDir = path.resolve(__dirname, '..');

        let builds = 0;

        const fakeEngine = {
            config: { enableMutationObserver: true },
            serialize: () => Buffer.from('mock-cache'),
            updateFromDiff: () => {},
            getFilters: () => ({
                networkFilters: [{ hostname: 'adserver.example' }],
                cosmeticFilters: [{ selector: '.banner' }]
            }),
            enableBlockingInSession: (session) => {
                session.enabled = true;
            },
            disableBlockingInSession: (session) => {
                session.enabled = false;
            },
            isBlockingEnabled: (session) => Boolean(session.enabled),
            onBeforeRequest: (details, callback) => {
                if (details.url.includes('adserver.example')) {
                    callback({ cancel: true });
                } else {
                    callback({});
                }
            },
            onHeadersReceived: (details, callback) => callback({ responseHeaders: details.responseHeaders })
        };

        const mockElectron = {
            app: { getPath: () => temporary },
            ipcMain: { removeHandler() {} }
        };
        const mockBuildFn = Object.assign((opts) => {
            builds++;
            return Promise.resolve({
                blocker: fakeEngine,
                cacheBytes: Buffer.from('mock-cache'),
                urls: opts ? ['https://custom.filter'] : adsAndTrackingLists
            });
        }, {
            resolveListUrls: () => ['https://mock.recipe']
        });
        const mockAdblockerPkg = {
            ElectronBlocker: {
                deserialize: () => fakeEngine
            },
            adsAndTrackingLists
        };

        const vmCache = new Map();
        const securitySubdir = path.join(rootDir, 'main', 'security') + path.sep;
        const facadePath = path.join(rootDir, 'security.js');
        const mockConsole = { warn() {}, error() {}, log() {} };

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
                if (id === '@ghostery/adblocker-electron') return mockAdblockerPkg;
                if (id === './adblocker-build' || path.resolve(dir, id) === path.join(rootDir, 'adblocker-build')) {
                    return mockBuildFn;
                }
                if (id.startsWith('.') || id.startsWith('/')) {
                    const target = require.resolve(path.resolve(dir, id));
                    if (target === facadePath || target.startsWith(securitySubdir)) {
                        return loadSecurityModule(target);
                    }
                    return require(target);
                }
                if (id === './main/urlUtils') {
                    return require('../main/urlUtils');
                }
                return require(id);
            };
            fn(mod.exports, localRequire, mod, resolved, dir, mockConsole);
            return mod.exports;
        };

        const securityMod = loadSecurityModule(facadePath);

        const mockSessions = Array.from({ length: 3 }, () => {
            const handlers = {};
            return {
                handlers,
                enabled: false,
                webRequest: {
                    onBeforeRequest: (_filter, handler) => { handlers.before = handler; },
                    onHeadersReceived: (_filter, handler) => { handlers.headers = handler; }
                }
            };
        });

        // Initialize adblocker in mock sessions
        for (const sess of mockSessions) {
            securityMod.hardenSession(sess);
            await securityMod.initialiseAdblocker(sess);
            assert.equal(sess.enabled, true, 'Session must have blocking enabled');
        }

        // Test request blocking via attachNetworkHandlers
        let blocked = false;
        mockSessions[0].handlers.before(
            { url: 'https://adserver.example/banner.js', resourceType: 'script' },
            (res) => { if (res.cancel) blocked = true; }
        );
        assert.equal(blocked, true, 'Matching network request must be blocked');

        let allowed = false;
        mockSessions[0].handlers.before(
            { url: 'https://clean-site.org/index.html', resourceType: 'mainFrame' },
            (res) => { if (!res.cancel) allowed = true; }
        );
        assert.equal(allowed, true, 'Clean network request must be allowed');

        // Hot-swap adblocker with new subscription options
        const swapResult = await securityMod.reloadAdblocker(
            { easylist: true, easyprivacy: true, annoyances: true },
            mockSessions
        );

        assert.equal(swapResult.success, true, 'Hot-swap reload must succeed');
        assert.equal(swapResult.ruleCount, 2, 'Rule count must reflect active engine filters');
        assert.equal(fakeEngine.config.enableMutationObserver, false, 'reloadAdblocker must keep enableMutationObserver disabled');

        // Verify all sessions remain protected after hot-swap
        for (const sess of mockSessions) {
            assert.equal(sess.enabled, true, 'Session must remain protected after hot-swap');
        }

        // forceRefresh must bypass fresh disk cache and rebuild, while preserving engine on failure
        const buildsBeforeForce = builds;
        fakeEngine.config.enableMutationObserver = true;
        const forcedResult = await securityMod.reloadAdblocker(
            { easylist: true, easyprivacy: true, annoyances: true },
            mockSessions,
            { forceRefresh: true }
        );
        assert.equal(builds, buildsBeforeForce + 1, 'forceRefresh must bypass disk cache and rebuild');
        assert.equal(forcedResult.success, true);
        assert.equal(fakeEngine.config.enableMutationObserver, false, 'forceRefresh reload must enforce enableMutationObserver = false');

        // Concurrent reloadAdblocker calls for the same recipe must coalesce (single-flight)
        const buildsBeforeConcurrent = builds;
        const [r1, r2] = await Promise.all([
            securityMod.reloadAdblocker({ easylist: true, easyprivacy: true, annoyances: true }, mockSessions),
            securityMod.reloadAdblocker({ easylist: true, easyprivacy: true, annoyances: true }, mockSessions)
        ]);
        assert.equal(r1.success, true);
        assert.equal(r2.success, true);
        assert.equal(builds, buildsBeforeConcurrent, 'Reloads with fresh disk cache must not rebuild unnecessarily');

        // Verify resilient Promise.allSettled custom list fetching in adblocker-worker.js
        const { fetchWorkerLists, compileSerializedEngine } = require('../adblocker-worker');
        const { FiltersEngine } = require('@ghostery/adblocker-electron');
        const { isLocalOrPrivateHost } = require('../main/urlUtils');
        const { coreUrls, optionalUrls } = require('../adblocker-build').partitionListUrls({
            easylist: true,
            easyprivacy: false,
            custom_urls: ['https://dead.invalid/404.txt', 'https://good.example/rules.txt']
        });

        const origWarn = console.warn;
        console.warn = () => {};
        let fetched;
        try {
            fetched = await fetchWorkerLists({
                coreUrls,
                optionalUrls,
                fetchFn: async (url) => {
                    if (url.includes('dead.invalid')) {
                        return { ok: false, status: 404, text: async () => '' };
                    }
                    if (url.includes('good.example')) {
                        return { ok: true, status: 200, text: async () => '||good-custom.example^\n' };
                    }
                    return { ok: false, status: 500, text: async () => '' };
                },
                fetchLists: async () => ['||core-ad.example^\n'],
                fetchResources: async () => JSON.stringify({ redirects: [], scriptlets: [] }),
                isLocalOrPrivateHost
            });
        } finally {
            console.warn = origWarn;
        }
        const resilientBytes = compileSerializedEngine(FiltersEngine, fetched.lists, fetched.resources);
        const resilientBlocker = ElectronBlocker.deserialize(resilientBytes);
        assert(
            resilientBlocker.match(Request.fromRawDetails({ url: 'https://core-ad.example/ad.js', type: 'script' })).match,
            'Core rules must remain active when a custom URL fails'
        );
        assert(
            resilientBlocker.match(Request.fromRawDetails({ url: 'https://good-custom.example/track.js', type: 'script' })).match,
            'Working custom URL rules must still apply when another custom URL fails'
        );

        console.log('✓ Dynamic session hot-swapping, async cache hardening, and resilient custom list builds verified');
    } finally {
        try { fs.rmSync(temporary, { recursive: true, force: true }); } catch (_) {}
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
