// tests/adblocker-build.test.js
// Verification for off-thread adblocker rule fetching, compilation, and cache serialization

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Worker } = require('node:worker_threads');
const { ElectronBlocker, adsAndTrackingLists, FiltersEngine, Request } = require('@ghostery/adblocker-electron');
const workerHelpers = require('../adblocker-worker');

console.log('Running Mise off-thread adblocker build tests...');

const source = fs.readFileSync(path.join(__dirname, '../adblocker-build.js'), 'utf8');

(async () => {
    const lists = adsAndTrackingLists.map((_url, index) =>
        index % 2 ? 'example.org##.advert' : '||ads.example^\n@@||allowed.ads.example^'
    );
    let resources = JSON.stringify({ redirects: [], scriptlets: [] });
    const exits = [];
    const dispatchedWorkerData = [];
    let mainThreadFetchCalled = false;

    const context = {
        __dirname: path.resolve(__dirname, '..'),
        Uint8Array,
        fetch: () => {
            mainThreadFetchCalled = true;
            throw new Error('Main thread fetch must not be invoked');
        },
        module: { exports: {} },
        require: Object.assign(id => {
            if (id === 'node:worker_threads') {
                return {
                    Worker: class extends Worker {
                        constructor(workerPath, opts) {
                            dispatchedWorkerData.push(opts?.workerData);
                            super(workerPath, opts);
                            this.on('exit', code => exits.push(code));
                        }
                    }
                };
            }
            if (id === '@ghostery/adblocker-electron') {
                return {
                    ElectronBlocker,
                    adsLists: adsAndTrackingLists,
                    adsAndTrackingLists
                };
            }
            return require(id);
        }, { resolve: require.resolve })
    };

    vm.runInNewContext(source, context);
    const buildAdblocker = context.module.exports;

    // 1. Verify worker-thread compileEngine output matches Ghostery serialised cache
    const cacheBytes = await buildAdblocker.compileEngine(lists, resources);
    const engine = ElectronBlocker.deserialize(cacheBytes);

    assert.deepEqual(exits, [0], 'Compiler worker must exit before engine is attached');

    const expected = await ElectronBlocker.fromPrebuiltAdsAndTracking(async url => ({
        text: async () => url.endsWith('resources.json') ? resources : lists[adsAndTrackingLists.indexOf(url)]
    }));
    expected.config.enableMutationObserver = false;

    assert.equal(engine.config.enableMutationObserver, false, 'MutationObserver must be disabled in compiled engine config');
    assert.deepEqual(
        Buffer.from(cacheBytes),
        Buffer.from(expected.serialize()),
        'Worker output must match expected Ghostery serialized cache'
    );
    assert(engine.match(Request.fromRawDetails({ url: 'https://ads.example/banner.js', type: 'script' })).match);
    assert(!engine.match(Request.fromRawDetails({ url: 'https://allowed.ads.example/banner.js', type: 'script' })).match);

    // 2. Verify worker failure exits cleanly and allows subsequent retry
    resources = '{';
    await assert.rejects(buildAdblocker.compileEngine(lists, resources), /JSON|Unexpected|property/);
    assert.deepEqual(exits, [0, 1], 'Failed compiler worker must also cleanly exit before promise rejection');

    resources = JSON.stringify({ redirects: [], scriptlets: [] });
    await buildAdblocker.compileEngine(lists, resources);
    assert.deepEqual(exits, [0, 1, 0], 'Subsequent build must be able to retry after initial failure');

    // 3. Verify buildAdblocker delegates URLs to worker without main-thread fetch
    const fakeWorkerContext = {
        __dirname: path.resolve(__dirname, '..'),
        Uint8Array,
        fetch: () => {
            mainThreadFetchCalled = true;
            throw new Error('Main thread fetch must not be invoked');
        },
        module: { exports: {} },
        require: Object.assign(id => {
            if (id === 'node:worker_threads') {
                return {
                    Worker: class {
                        constructor(_workerPath, opts) {
                            this.opts = opts;
                            this.handlers = {};
                            queueMicrotask(() => {
                                this.handlers.message?.(cacheBytes);
                                this.handlers.exit?.(0);
                            });
                        }
                        once(evt, fn) { this.handlers[evt] = fn; }
                    }
                };
            }
            if (id === '@ghostery/adblocker-electron') {
                return { ElectronBlocker, adsLists: adsAndTrackingLists, adsAndTrackingLists };
            }
            return require(id);
        }, { resolve: require.resolve })
    };
    vm.runInNewContext(source, fakeWorkerContext);
    const built = await fakeWorkerContext.module.exports({ easylist: true, easyprivacy: true });
    assert.equal(mainThreadFetchCalled, false, 'buildAdblocker must not call fetch on the main thread');
    assert(built.blocker instanceof ElectronBlocker, 'buildAdblocker must deserialise worker bytes');

    // 4. Verify adblocker-worker fetchWorkerLists + compileSerializedEngine offline
    const fetched = await workerHelpers.fetchWorkerLists({
        coreUrls: ['https://core.example/easylist.txt'],
        optionalUrls: [],
        fetchFn: async () => ({ ok: true, status: 200, text: async () => '||worker-ad.example^\n' }),
        fetchLists: async (fn, urls) => Promise.all(urls.map(async u => (await fn(u)).text())),
        fetchResources: async () => JSON.stringify({ redirects: [], scriptlets: [] }),
        isLocalOrPrivateHost: () => false
    });
    const compiledBytes = workerHelpers.compileSerializedEngine(FiltersEngine, fetched.lists, fetched.resources);
    const compiledEngine = ElectronBlocker.deserialize(compiledBytes);
    assert(compiledEngine.match(Request.fromRawDetails({ url: 'https://worker-ad.example/ad.js', type: 'script' })).match);

    console.log('✓ Cold filter worker fetches and compiles rules off-thread and transfers cache successfully');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
