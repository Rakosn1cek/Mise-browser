// tests/system-ipc-modularisation.test.js
// Verifies main/systemIpc.js modularisation, line budgets, lazy loading, and SEC/PERF hardening

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

console.log('Running Mise systemIpc modularisation, security, and performance tests...');

const rootDir = path.resolve(__dirname, '..');
const systemIpcDir = path.join(rootDir, 'main', 'systemIpc');

function createElectronMock(overrides = {}) {
    const handlers = new Map();
    const syncHandlers = new Map();
    const mock = {
        app: {
            getPath: () => os.tmpdir(),
            getVersion: () => '1.0.0',
            isPackaged: false,
            getAppMetrics: () => []
        },
        dialog: {
            showSaveDialog: async () => ({ canceled: true, filePath: '' })
        },
        clipboard: { writeText: () => {} },
        session: {
            defaultSession: {},
            fromPartition: () => ({ isPersistent: () => true })
        },
        net: { fetch: async () => ({ ok: false, status: 404 }) },
        webContents: {
            getAllWebContents: () => [],
            fromId: () => null
        },
        nativeImage: {
            createFromBuffer: () => ({ isEmpty: () => true })
        },
        ipcMain: {
            handle: (ch, fn) => handlers.set(ch, fn),
            on: (ch, fn) => syncHandlers.set(ch, fn)
        },
        ...overrides
    };
    return { mock, handlers, syncHandlers };
}

function clearSystemIpcCache() {
    const facadePath = require.resolve('../main/systemIpc.js');
    delete require.cache[facadePath];
    for (const key of Object.keys(require.cache)) {
        if (key.startsWith(systemIpcDir + path.sep)) {
            delete require.cache[key];
        }
    }
}

function withMockedElectron(electronMock, fn) {
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return electronMock;
        return originalLoad.apply(this, arguments);
    };
    try {
        return fn();
    } finally {
        Module._load = originalLoad;
    }
}

(async () => {
    // 1. Line budgets
    {
        const facadeLines = fs.readFileSync(path.join(rootDir, 'main', 'systemIpc.js'), 'utf8').trimEnd().split('\n').length;
        assert(facadeLines < 150, `main/systemIpc.js must remain under 150 lines (currently ${facadeLines})`);

        const mainLines = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8').trimEnd().split('\n').length;
        assert(mainLines < 600, `main.js must remain under 600 lines (currently ${mainLines})`);

        const expectedSubmodules = [
            'streamUtils.js',
            'guestAssetsIpc.js',
            'pdfIpc.js',
            'securityIpc.js',
            'taskManagerIpc.js',
            'workspaceCacheIpc.js',
            'systemToolsIpc.js',
            'translationIpc.js'
        ];
        for (const file of expectedSubmodules) {
            const fullPath = path.join(systemIpcDir, file);
            assert(fs.existsSync(fullPath), `Expected submodule main/systemIpc/${file}`);
            const lines = fs.readFileSync(fullPath, 'utf8').trimEnd().split('\n').length;
            assert(lines < 400, `main/systemIpc/${file} must remain under 400 lines (currently ${lines})`);
        }
        console.log('✓ Line budgets verified for facade, main.js, and all 8 submodules');
    }

    // 2. Zero circular require() dependencies across main/systemIpc/*
    {
        const files = fs.readdirSync(systemIpcDir).filter((f) => f.endsWith('.js'));
        const graph = new Map();
        for (const file of files) {
            const src = fs.readFileSync(path.join(systemIpcDir, file), 'utf8');
            const deps = [];
            const re = /require\(['"](\.[^'"]+)['"]\)/g;
            let match;
            while ((match = re.exec(src)) !== null) {
                if (match[1].startsWith('./')) {
                    const target = match[1].endsWith('.js') ? match[1].slice(2) : `${match[1].slice(2)}.js`;
                    if (files.includes(target)) deps.push(target);
                }
            }
            graph.set(file, deps);
        }

        const visiting = new Set();
        const visited = new Set();
        function dfs(node) {
            if (visiting.has(node)) throw new Error(`Circular dependency detected involving ${node}`);
            if (visited.has(node)) return;
            visiting.add(node);
            for (const dep of graph.get(node) || []) dfs(dep);
            visiting.delete(node);
            visited.add(node);
        }
        for (const file of files) dfs(file);
        console.log('✓ Zero circular dependencies across main/systemIpc/* verified');
    }

    // 3. Facade re-exports and lazy-loading invariants
    {
        const heavyModules = [
            require.resolve('../main/mediaOffload.js'),
            require.resolve('../main/translation.js'),
            require.resolve('../main/updater.js'),
            require.resolve('../main/sentinel/ipc.js')
        ];
        clearSystemIpcCache();
        for (const m of heavyModules) delete require.cache[m];

        const { mock } = createElectronMock();
        const facade = withMockedElectron(mock, () => require('../main/systemIpc.js'));

        const expectedExports = [
            'registerSystemIpc',
            'initializeMemoryWatcher',
            'compactMemory',
            'readProcSmapsRollup',
            'readProcStatTicks',
            'resetTaskManagerCaches',
            'gatherTaskManagerMetrics',
            'getWorkspaceCacheSizes',
            'purgeWorkspaceCache',
            'purgeAllWorkspaceCaches',
            'handleBeforeQuitCachePurge',
            'resetQuitCachePurgeState',
            'fetchPartitionFavicon',
            'resetFaviconCache'
        ];
        for (const name of expectedExports) {
            assert.equal(typeof facade[name], 'function', `systemIpc must export ${name}`);
        }

        for (const m of heavyModules) {
            assert.equal(require.cache[m], undefined, `${path.basename(m)} must remain lazy-loaded on require(main/systemIpc.js)`);
        }
        console.log('✓ All 14 facade exports and lazy-loading invariants verified');
    }

    // 4. SEC-1 & SEC-2: PDF bounds, canonical path requirement, and guest error redaction
    {
        clearSystemIpcCache();
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-pdf-ipc-test-'));
        const { mock, handlers } = createElectronMock({
            dialog: {
                showSaveDialog: async () => ({ canceled: false, filePath: path.join(tmpDir, 'out.pdf') })
            }
        });

        try {
            const security = require('../security.js');
            const facade = withMockedElectron(mock, () => require('../main/systemIpc.js'));
            withMockedElectron(mock, () => facade.registerSystemIpc(mock.ipcMain, {}));

            const readPdf = handlers.get('read-pdf-data');
            const savePdf = handlers.get('save-pdf-file');
            assert.equal(typeof readPdf, 'function');
            assert.equal(typeof savePdf, 'function');

            // SEC-1: oversized base64 PDF rejected before allocation
            const viewerPrefix = require('../main/security/pdfBridge.js').PDF_VIEWER_PREFIX;
            const hugeBase64Url = 'data:application/pdf;base64,' + 'A'.repeat(140 * 1024 * 1024);
            const hugeViewerUrl = security.mintPdfViewerUrl(hugeBase64Url);
            const hugeToken = new URL(hugeViewerUrl).searchParams.get('token');
            await assert.rejects(
                () => readPdf({ sender: { id: 1, getURL: () => viewerPrefix } }, { token: hugeToken, url: hugeBase64Url }),
                /exceeded maximum allowed size/
            );

            // SEC-2: local file error does not leak host path
            const missingPath = path.join(tmpDir, 'secret-missing.pdf');
            const missingViewerUrl = security.mintPdfViewerUrl(`file://${missingPath}`);
            const missingToken = new URL(missingViewerUrl).searchParams.get('token');
            const origValidate = security.validatePdfAccess;
            security.validatePdfAccess = () => missingPath;
            try {
                await assert.rejects(
                    () => readPdf({ sender: { id: 2, getURL: () => viewerPrefix } }, { token: missingToken, url: `file://${missingPath}` }),
                    (err) => !err.message.includes(missingPath) && err.message.includes('Local PDF file not found')
                );
            } finally {
                security.validatePdfAccess = origValidate;
            }

            // SEC-2: save-pdf-file does not leak filePath on success or raw OS error on failure
            const bufViewerUrl = security.mintPdfViewerUrl('https://example.com/doc.pdf');
            const bufToken = new URL(bufViewerUrl).searchParams.get('token');
            const saveOk = await savePdf(
                { sender: { id: 3, getURL: () => viewerPrefix, session: {} } },
                { token: bufToken, options: { url: 'https://example.com/doc.pdf', suggestedName: 'doc.pdf', data: Buffer.from('%PDF-1.4') } }
            );
            assert.deepEqual(saveOk, { success: true });
            assert.equal('filePath' in saveOk, false, 'save-pdf-file must not leak host filePath to guest');

            const saveErr = await savePdf(
                { sender: { id: 4, getURL: () => 'https://evil.example/' } },
                { token: 'bad', options: { url: 'https://example.com/doc.pdf' } }
            );
            assert.deepEqual(saveErr, { success: false, error: 'Failed to save PDF document.' });
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
            clearSystemIpcCache();
        }
        console.log('✓ SEC-1 & SEC-2 PDF bounds and guest error redaction verified');
    }

    // 5. SEC-3 & PERF-5: Favicon credential rejection, MIME spoofing rejection, and in-flight deduplication
    {
        clearSystemIpcCache();
        let fetchCount = 0;
        const pngBuf = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 0x22)]);
        const mockSession = {
            isPersistent: () => true,
            fetch: async (url) => {
                fetchCount += 1;
                await new Promise((r) => setTimeout(r, 15));
                if (url.includes('spoof.png')) {
                    return {
                        ok: true,
                        status: 200,
                        headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'image/png' : null) },
                        arrayBuffer: async () => Buffer.from('<svg onload="alert(1)"></svg>').buffer
                    };
                }
                return {
                    ok: true,
                    status: 200,
                    headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'image/png' : null) },
                    arrayBuffer: async () => pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength)
                };
            }
        };
        const { mock } = createElectronMock({
            session: {
                defaultSession: {},
                fromPartition: () => mockSession
            }
        });

        const facade = withMockedElectron(mock, () => require('../main/systemIpc.js'));
        facade.resetFaviconCache();

        // SEC-3: embedded credentials rejected
        const credRes = await facade.fetchPartitionFavicon('https://user:pass@example.com/favicon.ico', 'persist:work');
        assert.equal(credRes, null, 'URLs with embedded credentials must be rejected');

        // SEC-3: SVG masquerading as image/png rejected
        const spoofRes = await facade.fetchPartitionFavicon('https://example.com/spoof.png', 'persist:work');
        assert.equal(spoofRes, null, 'SVG payload claiming image/png must be rejected');

        // PERF-5: concurrent identical requests coalesce into 1 fetch
        fetchCount = 0;
        const [a, b] = await Promise.all([
            facade.fetchPartitionFavicon('https://example.com/icon.png', 'persist:work'),
            facade.fetchPartitionFavicon('https://example.com/icon.png', 'persist:work')
        ]);
        assert.equal(fetchCount, 1, 'Concurrent identical favicon fetches must coalesce into one network request');
        assert(a && a === b && a.startsWith('data:image/png;base64,'));
        clearSystemIpcCache();
        console.log('✓ SEC-3 & PERF-5 favicon hardening and in-flight deduplication verified');
    }

    // 6. SEC-4 & SEC-5: Shell-free terminal discovery and sync/cert host bounds
    {
        const toolsSrc = fs.readFileSync(path.join(systemIpcDir, 'systemToolsIpc.js'), 'utf8');
        assert(!toolsSrc.includes('exec('), 'systemToolsIpc.js must not invoke shell exec()');

        const { sanitiseTerminalBinary } = require('../main/systemIpc/systemToolsIpc.js');
        assert.equal(sanitiseTerminalBinary('  kitty  '), 'kitty');
        assert.equal(sanitiseTerminalBinary('xterm\nrm -rf /'), '');
        assert.equal(sanitiseTerminalBinary('   '), '');

        clearSystemIpcCache();
        const { mock, handlers, syncHandlers } = createElectronMock();
        const facade = withMockedElectron(mock, () => require('../main/systemIpc.js'));
        withMockedElectron(mock, () => facade.registerSystemIpc(mock.ipcMain, {}));

        const trustCert = handlers.get('trust-certificate-host');
        assert.equal(await trustCert({}, 'bad host/path'), false, 'trust-certificate-host must reject whitespace and slashes');

        const bootstrapEvt = { returnValue: null };
        syncHandlers.get('get-guest-bootstrap-config')(bootstrapEvt, { protocol: 'https:', hostname: 'a'.repeat(300) });
        assert.equal(bootstrapEvt.returnValue.isTrusted, false, 'Oversized hostname must not be treated as trusted');
        clearSystemIpcCache();
        console.log('✓ SEC-4 & SEC-5 shell-free terminal and IPC bounds verified');
    }

    // 7. PERF-4: Parallel workspace cache sizing with shared session deduplication
    {
        clearSystemIpcCache();
        const { mock } = createElectronMock();
        const facade = withMockedElectron(mock, () => require('../main/systemIpc.js'));

        let inFlight = 0;
        let maxConcurrent = 0;
        const sesA = {
            isPersistent: () => true,
            getCacheSize: async () => {
                inFlight += 1;
                maxConcurrent = Math.max(maxConcurrent, inFlight);
                await new Promise((r) => setTimeout(r, 20));
                inFlight -= 1;
                return 1000;
            }
        };
        const sesB = {
            isPersistent: () => true,
            getCacheSize: async () => {
                inFlight += 1;
                maxConcurrent = Math.max(maxConcurrent, inFlight);
                await new Promise((r) => setTimeout(r, 20));
                inFlight -= 1;
                return 2000;
            }
        };
        const res = await facade.getWorkspaceCacheSizes(['W1', 'W1Dup', 'W2'], ({ workspace }) => (workspace === 'W2' ? sesB : sesA));
        assert.equal(maxConcurrent, 2, 'Distinct sessions must be queried concurrently');
        assert.equal(res.totalBytes, 3000, 'Shared sessions must be deduplicated in totalBytes');
        assert.equal(res.workspaces.W1, 1000);
        assert.equal(res.workspaces.W1Dup, 1000);
        assert.equal(res.workspaces.W2, 2000);
        clearSystemIpcCache();
        console.log('✓ PERF-4 parallel workspace cache sizing verified');
    }

    console.log('All systemIpc modularisation tests passed!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
