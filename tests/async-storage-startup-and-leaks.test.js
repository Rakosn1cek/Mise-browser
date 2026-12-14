// tests/async-storage-startup-and-leaks.test.js
// Regression tests for Phase 5 (PERF-C1 & PERF-C2): async storage I/O, startup latency, and renderer leak fixes

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

console.log('Running Mise Phase 5 (PERF-C1 & PERF-C2) regression tests...');

const rootDir = path.resolve(__dirname, '..');

function mockElectronLoad(mocks = {}) {
    const origLoad = Module._load;
    Module._load = function (request) {
        if (request === 'electron') {
            return {
                app: {
                    getPath: () => os.tmpdir(),
                    on: () => {}
                },
                ipcMain: {
                    handle: () => {},
                    on: () => {},
                    removeHandler: () => {}
                },
                session: {
                    fromPartition: () => ({}),
                    defaultSession: {}
                },
                shell: { openPath: async () => '' },
                webContents: { fromId: () => null },
                net: {},
                ...mocks
            };
        }
        return origLoad.apply(this, arguments);
    };
    return () => {
        Module._load = origLoad;
    };
}

async function runTests() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-phase5-test-'));

    try {
        // 1. PERF-C1: atomicFile.js random temp filenames and 'wx' exclusive open
        {
            const atomicFileSrc = fs.readFileSync(path.join(rootDir, 'main/atomicFile.js'), 'utf8');
            assert(atomicFileSrc.includes("require('node:crypto')"), 'atomicFile.js must import node:crypto');
            assert(atomicFileSrc.includes("fs.openSync(tmpPath, 'wx'"), 'atomicWriteFileSync must open temp file with exclusive wx flag');
            assert(atomicFileSrc.includes("flag: 'wx'"), 'atomicWriteFile must open temp file with exclusive wx flag');

            const atomicFile = require('../main/atomicFile');
            const origOpenSync = fs.openSync;
            const openedPaths = [];
            fs.openSync = (p, flags, mode) => {
                openedPaths.push({ p, flags });
                return origOpenSync(p, flags, mode);
            };
            try {
                const target = path.join(tmpDir, 'atomic-wx.json');
                atomicFile.atomicWriteFileSync(target, '{"ok":true}');
                assert.equal(openedPaths.length, 1);
                assert.equal(openedPaths[0].flags, 'wx');
                assert.notEqual(openedPaths[0].p, `${target}.${process.pid}.tmp`, 'Temp path must include random suffix');
            } finally {
                fs.openSync = origOpenSync;
            }
            console.log('✓ PERF-C1 atomicFile.js random temp path and wx exclusive flag verified');
        }

        // 2. PERF-C1: notesStore.js (mtimeMs, size) listNotes cache and async debounced save
        {
            const notesStore = require('../main/notesStore');
            const notesDir = path.join(tmpDir, 'notes-env');
            const saveRes = notesStore.saveNoteFile({ filename: 'Alpha', content: 'Hello world from Mise' }, notesDir);
            assert.equal(saveRes.success, true);

            const firstList = notesStore.listNotes(notesDir);
            assert.equal(firstList.success, true);
            assert.equal(firstList.notes.length, 1);
            assert.equal(firstList.notes[0].wordCount, 4);

            const origReadFileSync = fs.readFileSync;
            let readCalls = 0;
            fs.readFileSync = (...args) => {
                readCalls += 1;
                return origReadFileSync(...args);
            };
            try {
                const secondList = notesStore.listNotes(notesDir);
                assert.equal(secondList.notes.length, 1);
                assert.equal(readCalls, 0, 'Unchanged notes must hit (mtimeMs, size) metadata cache with 0 fs.readFileSync calls');
            } finally {
                fs.readFileSync = origReadFileSync;
            }

            // Async debounced save + sync flush
            const schedRes = notesStore.scheduleNoteFileSave({ filename: 'Beta', content: 'Deferred note body' }, notesDir, 5000);
            assert.equal(schedRes.success, true);
            const betaPath = path.join(notesDir, 'notes', 'Beta.md');
            assert.equal(fs.existsSync(betaPath), false, 'Scheduled note save must not write synchronously');
            const readPending = notesStore.readNoteFile('Beta.md', notesDir);
            assert.equal(readPending.success, true);
            assert.equal(readPending.content, 'Deferred note body');

            notesStore.flushPendingNoteWritesSync();
            assert.equal(fs.existsSync(betaPath), true, 'flushPendingNoteWritesSync must flush pending note to disk');
            assert.equal(fs.readFileSync(betaPath, 'utf8'), 'Deferred note body');
            console.log('✓ PERF-C1 notesStore.js (mtimeMs, size) cache and async debounced save verified');
        }

        // 3. PERF-C1: storage.js async history & legacy notes flush + sync quit flush
        {
            const storage = require('../main/storage');
            const histPath = path.join(tmpDir, 'async-history.json');
            storage.setInMemoryHistory([{ title: 'Example', url: 'https://example.com', timestamp: 1234 }]);
            storage.scheduleHistoryFlush(5000, histPath);
            assert.equal(fs.existsSync(histPath), false, 'scheduleHistoryFlush must not write synchronously');
            await storage.flushHistoryToDiskAsync(histPath);
            assert.equal(fs.existsSync(histPath), true, 'flushHistoryToDiskAsync must persist history asynchronously');

            const legacyNotesPath = path.join(tmpDir, 'legacy-notes.md');
            assert.equal(storage.scheduleNotesSave('Buffered legacy note', legacyNotesPath, 5000), true);
            assert.equal(fs.existsSync(legacyNotesPath), false, 'scheduleNotesSave must not write synchronously');
            assert.equal(storage.readNotes(legacyNotesPath), 'Buffered legacy note');
            assert.equal(storage.flushNotesToDisk(legacyNotesPath), true);
            assert.equal(fs.readFileSync(legacyNotesPath, 'utf8'), 'Buffered legacy note');
            console.log('✓ PERF-C1 storage.js async history and legacy notes queues verified');
        }

        // 4. PERF-C1: deferred downloads & userContent disk init + lazy requires
        {
            const securityFile = require.resolve('../security.js');
            const adblockerPkg = require.resolve('@ghostery/adblocker-electron');
            const systemIpcFile = require.resolve('../main/systemIpc.js');
            const mediaOffloadFile = require.resolve('../main/mediaOffload.js');
            const translationFile = require.resolve('../main/translation.js');
            const certInspectorFile = require.resolve('../main/certificateInspector.js');

            for (const p of Object.keys(require.cache)) {
                if (
                    p === securityFile ||
                    p === adblockerPkg ||
                    p === systemIpcFile ||
                    p.startsWith(path.join(rootDir, 'main', 'systemIpc') + path.sep) ||
                    p === mediaOffloadFile ||
                    p === translationFile ||
                    p === certInspectorFile ||
                    p.startsWith(path.join(rootDir, 'main', 'security') + path.sep)
                ) {
                    delete require.cache[p];
                }
            }

            const restore = mockElectronLoad();
            try {
                require('../security.js');
                assert.equal(require.cache[adblockerPkg], undefined, '@ghostery/adblocker-electron must remain lazy-loaded after require(security.js)');

                require('../main/systemIpc.js');
                assert.equal(require.cache[mediaOffloadFile], undefined, 'mediaOffload.js must remain lazy-loaded after require(systemIpc.js)');
                assert.equal(require.cache[translationFile], undefined, 'translation.js must remain lazy-loaded after require(systemIpc.js)');

                // Deferred userContent disk init
                const ucDir = path.join(tmpDir, 'uc-deferred');
                const ucHandlers = require('../main/userContent/ipcHandlers');
                const loader = require('../main/userContent/loader');
                ucHandlers.initializeUserContent(ucDir, null, { deferDiskInit: true });
                assert.equal(fs.existsSync(path.join(ucDir, 'scripts')), false, 'deferDiskInit must skip synchronous scripts directory creation');
                ucHandlers.ensureUserContentHydrated();
                assert.equal(fs.existsSync(path.join(ucDir, 'scripts')), true, 'ensureUserContentHydrated must hydrate scripts directory on demand');
                loader.closeWatchers();

                // Deferred downloads load
                const dlFile = path.join(tmpDir, 'recent-downloads.json');
                const dlAsset = path.join(tmpDir, 'asset.txt');
                fs.writeFileSync(dlAsset, 'hello', 'utf8');
                fs.writeFileSync(dlFile, JSON.stringify([dlAsset]), 'utf8');
                const downloads = require('../main/downloads');
                downloads.resetPersistedDownloadPaths();
                downloads.registerDownloadIpc({ handle: () => {} }, { trackedDownloadsPath: null, skipPersistedDownloadsLoad: true });
                assert.equal(downloads.trackedRealpaths.size, 0, 'skipPersistedDownloadsLoad must defer disk load');
                await downloads.loadPersistedDownloadPathsAsync(dlFile);
                assert.equal(downloads.trackedRealpaths.has(fs.realpathSync(dlAsset)), true, 'loadPersistedDownloadPathsAsync must populate trackedRealpaths');
                downloads.resetPersistedDownloadPaths();
            } finally {
                restore();
            }
            console.log('✓ PERF-C1 deferred disk init and lazy requires verified');
        }

        // 5. PERF-C2: renderer caches, deduplication, leak fixes, debouncing, and favicon isolation
        {
            const utils = await import('../modules/utils.js');
            assert.equal(utils.isSafeRasterFaviconDataUri('data:image/png;base64,AAAA'), true);
            assert.equal(utils.isSafeRasterFaviconDataUri('data:image/svg+xml;base64,AAAA'), false, 'SVG data URI must be rejected');
            assert.equal(utils.isSafeRasterFaviconDataUri('https://example.com/favicon.ico'), false, 'Raw HTTP(S) favicon URL must not pass data URI check');
            assert.equal(utils.isSafeRasterFaviconDataUri('data:image/png;base64,' + 'A'.repeat(100000)), false, 'Oversized favicon must be rejected');

            const sessionStore = require('../main/sessionStore');
            const dirtyFavs = sessionStore.sanitizeSessionForDisk({
                current_workspace: 'Workspace 1',
                workspaces: { 'Workspace 1': ['https://example.com', 'https://bad.example'] },
                tab_favicons: {
                    'Workspace 1': [
                        'data:image/png;base64,AAAA',
                        'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
                        'javascript:alert(1)'
                    ]
                }
            });
            assert.equal(dirtyFavs.tab_favicons['Workspace 1'][0], 'data:image/png;base64,AAAA');
            assert.equal(dirtyFavs.tab_favicons['Workspace 1'][1], null, 'SVG favicon must be stripped from session');
            assert.equal(dirtyFavs.tab_favicons['Workspace 1'][2], null, 'javascript: favicon must be stripped from session');

            const factorySrc = fs.readFileSync(path.join(rootDir, 'modules/webview/factory.js'), 'utf8');
            assert(!factorySrc.includes('await window.miseAPI.getBrowserSettings()'), 'factory.js must use cached state.trustedDomains instead of per-navigation getBrowserSettings');
            assert(factorySrc.includes('applyWebviewZoom(webview, currentWS, liveIdx);'), 'factory.js must pass liveIdx to applyWebviewZoom');
            assert(factorySrc.includes('state.activeTitlesCache[currentWS]?.[liveIdx] === newTitle'), 'factory.js syncTitle must deduplicate unchanged titles');
            assert(factorySrc.includes('fetchPartitionFavicon'), 'factory.js must fetch favicons through partition-scoped IPC');

            const tabStripSrc = fs.readFileSync(path.join(rootDir, 'modules/webview/tabStrip.js'), 'utf8');
            assert(!tabStripSrc.includes('getBrowserSettings()'), 'tabStrip.js must use cached state.trustedDomains');
            assert(tabStripSrc.includes('if (isSafeRasterFaviconDataUri(initialFav))'), 'tabStrip.js must gate img.src on isSafeRasterFaviconDataUri');

            const navSrc = fs.readFileSync(path.join(rootDir, 'modules/navigation.js'), 'utf8');
            assert(navSrc.includes('else if (typeof wv.setAttribute'), 'navigation.js must not call setAttribute(src) after loadURL');
            assert(navSrc.includes('autocompleteRequestId'), 'navigation.js must guard autocomplete with request IDs');

            const tabLifecycleSrc = fs.readFileSync(path.join(rootDir, 'modules/webview/tabLifecycle.js'), 'utf8');
            assert(tabLifecycleSrc.includes('__miseShieldClickHandler'), 'attachShieldToggleListener must deduplicate click listeners');

            const readerSrc = fs.readFileSync(path.join(rootDir, 'modules/readerDistiller.js'), 'utf8');
            assert(readerSrc.includes('__miseCloseReader') && readerSrc.includes('__miseReaderKeydownHandler'), 'readerDistiller.js must clean up window keydown listener on toggle-off');

            const dlRendererSrc = fs.readFileSync(path.join(rootDir, 'modules/downloads.js'), 'utf8');
            const notiIdx = dlRendererSrc.indexOf("title: 'Download Completed'");
            const notiBlock = dlRendererSrc.slice(notiIdx, notiIdx + 500);
            assert(!notiBlock.includes('card.getAttribute'), 'downloads.js notification action must not capture detached card DOM element');
            assert(notiBlock.includes('savedPath'), 'downloads.js notification action must capture primitive savedPath');

            const diagSrc = fs.readFileSync(path.join(rootDir, 'modules/overlays/diagnostics.js'), 'utf8');
            assert(diagSrc.includes('diag-logs-body'), 'diagnostics.js must update diag-logs-body without recreating diag-log-search');

            const histSrc = fs.readFileSync(path.join(rootDir, 'modules/overlays/history.js'), 'utf8');
            assert(histSrc.includes('historySearchRequestId'), 'history.js must guard search results with request IDs');

            console.log('✓ PERF-C2 renderer caching, deduplication, leak fixes, debouncing, and favicon isolation verified');
        }

        // 6. Functional fetch-partition-favicon tests (caps, magic-byte sniffing, nativeImage 32x32 downscale, SVG/HTML/Private rejection)
        {
            const systemIpcFile = require.resolve('../main/systemIpc.js');
            const systemIpcSubdir = path.join(rootDir, 'main', 'systemIpc') + path.sep;
            delete require.cache[systemIpcFile];
            for (const p of Object.keys(require.cache)) {
                if (p.startsWith(systemIpcSubdir)) delete require.cache[p];
            }

            const handlers = new Map();
            const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
            const largePng = Buffer.concat([pngHeader, Buffer.alloc(32 * 1024, 0xab)]);
            const icoHeader = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10]);
            const largeIco = Buffer.concat([icoHeader, Buffer.alloc(24 * 1024, 0xcd)]);
            const downscaledPng = Buffer.concat([pngHeader, Buffer.alloc(400, 0x11)]);

            let fetchResponses = {};
            const mockSessionObj = {
                isPersistent: () => true,
                fetch: async (url, init) => {
                    assert.equal(init.credentials, 'include', 'Partition favicon fetch must include partition cookies');
                    const entry = fetchResponses[url];
                    if (!entry) return { ok: false, status: 404 };
                    return {
                        ok: true,
                        status: 200,
                        headers: { get: (name) => (name.toLowerCase() === 'content-type' ? entry.type : null) },
                        arrayBuffer: async () => entry.buf.buffer.slice(entry.buf.byteOffset, entry.buf.byteOffset + entry.buf.byteLength)
                    };
                }
            };

            const restore = mockElectronLoad({
                session: {
                    fromPartition: (name) => {
                        if (name === 'MisePrivateProfile') return { isPersistent: () => false };
                        return mockSessionObj;
                    },
                    defaultSession: {}
                },
                nativeImage: {
                    createFromBuffer: (buf) => {
                        if (buf[0] === 0x89 && buf[1] === 0x50) {
                            return {
                                isEmpty: () => false,
                                getSize: () => ({ width: 128, height: 128 }),
                                resize: () => ({ toPNG: () => downscaledPng })
                            };
                        }
                        return { isEmpty: () => true };
                    }
                }
            });

            try {
                const systemIpc = require('../main/systemIpc.js');
                systemIpc.registerSystemIpc({ handle: (ch, fn) => handlers.set(ch, fn), on: () => {} }, {});
                const fetchFav = handlers.get('fetch-partition-favicon');
                assert.equal(typeof fetchFav, 'function');

                fetchResponses = {
                    'https://mail.google.com/favicon.png': { type: 'image/png', buf: largePng },
                    'https://mail.zoho.com/favicon.ico': { type: 'application/octet-stream', buf: largeIco },
                    'https://reddit.com/icon.svg': { type: 'image/svg+xml', buf: Buffer.from('<svg></svg>') },
                    'https://reddit.com/login.html': { type: 'text/html', buf: Buffer.from('<html></html>') }
                };

                const pngRes = await fetchFav(null, { url: 'https://mail.google.com/favicon.png', partition: 'persist:work' });
                assert(pngRes && pngRes.startsWith('data:image/png;base64,'), 'Large PNG must be downscaled to 32x32 PNG data URI');
                assert(pngRes.length < 2048, 'Downscaled PNG data URI must be compact');

                const icoRes = await fetchFav(null, { url: 'https://mail.zoho.com/favicon.ico', partition: 'persist:work' });
                assert(icoRes && icoRes.startsWith('data:image/x-icon;base64,'), '>12 KB ICO with application/octet-stream must sniff to image/x-icon');

                const svgRes = await fetchFav(null, { url: 'https://reddit.com/icon.svg', partition: 'persist:work' });
                assert.equal(svgRes, null, 'SVG favicon must be rejected');

                const htmlRes = await fetchFav(null, { url: 'https://reddit.com/login.html', partition: 'persist:work' });
                assert.equal(htmlRes, null, 'HTML response must be rejected');

                const privRes = await fetchFav(null, { url: 'https://mail.google.com/favicon.png', partition: 'MisePrivateProfile' });
                assert.equal(privRes, null, 'Private partition must never fetch favicons');
            } finally {
                restore();
                delete require.cache[systemIpcFile];
                for (const p of Object.keys(require.cache)) {
                    if (p.startsWith(systemIpcSubdir)) delete require.cache[p];
                }
            }
            console.log('✓ Functional fetch-partition-favicon caps, magic-byte sniffing, downscaling, and isolation verified');
        }

        console.log('All Phase 5 (PERF-C1 & PERF-C2) regression tests passed!');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

runTests().catch((err) => {
    console.error('Phase 5 test failure:', err);
    process.exit(1);
});
