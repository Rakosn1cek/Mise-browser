// tests/task-manager-overlay.test.js
// Automated regression test suite for Milestone 5: Task Manager Overlay (Tab Resource Inspector)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Mock Electron runtime before loading main process modules
try {
    const electronResolved = require.resolve('electron');
    require.cache[electronResolved] = {
        id: electronResolved,
        filename: electronResolved,
        loaded: true,
        exports: {
            app: {
                getPath: () => '/tmp',
                getAppMetrics: () => []
            },
            dialog: {},
            clipboard: { writeText: () => {} },
            session: { defaultSession: {} },
            net: { fetch: async () => ({ ok: false }) },
            webContents: {
                fromId: () => null,
                getAllWebContents: () => []
            }
        }
    };
} catch (_) {}

console.log('Running Mise Task Manager Overlay regression tests...');

(async () => {
    // 1. Template and templateLoader registration verification
    {
        const tplPath = path.join(__dirname, '../templates/task-manager.html');
        assert(fs.existsSync(tplPath), 'templates/task-manager.html must exist on disk');
        const content = fs.readFileSync(tplPath, 'utf8');

        const requiredIds = [
            'TaskManagerOverlay',
            'TaskManagerTotalPss',
            'TaskManagerTotalRss',
            'TaskManagerTotalUss',
            'TaskManagerTotalCpu',
            'TaskManagerProcessCount',
            'TaskManagerHibernateAllBtn',
            'TaskManagerRefreshBtn',
            'CloseTaskManagerBtn',
            'TaskManagerTabList'
        ];
        for (const id of requiredIds) {
            assert(content.includes(`id="${id}"`), `Template must define #${id}`);
        }

        const loaderSource = fs.readFileSync(path.join(__dirname, '../modules/templateLoader.js'), 'utf8');
        assert(
            loaderSource.includes("'task-manager': 'templates/task-manager.html'"),
            'modules/templateLoader.js must register task-manager in REGISTERED_TEMPLATES'
        );

        console.log('✓ Task Manager template structure and templateLoader registration verified');
    }

    // 2. Stylesheet and overlays.css aggregation verification
    {
        const cssPath = path.join(__dirname, '../styles/overlays/taskManager.css');
        assert(fs.existsSync(cssPath), 'styles/overlays/taskManager.css must exist on disk');
        const cssContent = fs.readFileSync(cssPath, 'utf8');

        assert(cssContent.includes('#TaskManagerOverlay'), 'CSS must define #TaskManagerOverlay');
        assert(cssContent.includes('background-color: color-mix(in srgb, var(--bg-main) var(--overlay-opacity, 100%), transparent);'), 'CSS must style #TaskManagerOverlay as a unified full-page webview overlay');
        const baseOverlayRule = cssContent.match(/^#TaskManagerOverlay,[\s\S]*?\}/m);
        assert(baseOverlayRule, 'CSS must define base #TaskManagerOverlay rule');
        assert(
            !baseOverlayRule[0].includes('backdrop-filter'),
            'Opaque #TaskManagerOverlay must not apply backdrop-filter unconditionally'
        );
        assert(
            cssContent.includes('body.overlay-translucent #TaskManagerOverlay') &&
            cssContent.includes('backdrop-filter: blur(16px);'),
            'backdrop-filter: blur(16px) must be scoped to body.overlay-translucent'
        );
        const themeSource = fs.readFileSync(path.join(__dirname, '../modules/theme.js'), 'utf8');
        assert(themeSource.includes("classList.toggle('overlay-translucent'"), 'modules/theme.js must toggle overlay-translucent class');
        assert(cssContent.includes('.task-manager-card'), 'CSS must define .task-manager-card');
        assert(cssContent.includes('.task-manager-totals-grid'), 'CSS must define .task-manager-totals-grid');
        assert(cssContent.includes('.task-manager-row'), 'CSS must define .task-manager-row');
        assert(cssContent.includes('body.light-mode'), 'CSS must define light mode overrides');

        const overlaysCss = fs.readFileSync(path.join(__dirname, '../styles/overlays.css'), 'utf8');
        assert(
            overlaysCss.includes("@import './overlays/taskManager.css';"),
            'styles/overlays.css must import ./overlays/taskManager.css'
        );

        console.log('✓ Tokyo Night stylesheet, light mode overrides, and overlays.css import verified');
    }

    // 3. Keybinds, Command Palette, Preferences, and Documentation verification
    {
        const keybinds = require('../keybinds.js');
        assert.equal(keybinds.DEFAULT_KEYBINDS['toggle-task-manager'], 'Ctrl+Shift+T', 'Default keybind must be Ctrl+Shift+T');
        assert.ok(keybinds.ACTION_METADATA['toggle-task-manager'], 'ACTION_METADATA must include toggle-task-manager');
        assert.equal(keybinds.ACTION_METADATA['toggle-task-manager'].category, 'System');

        // Enforce strict Alt modifier ban across all default keybinds
        for (const [action, bind] of Object.entries(keybinds.DEFAULT_KEYBINDS)) {
            const list = Array.isArray(bind) ? bind : [bind];
            for (const chord of list) {
                assert(!String(chord).toLowerCase().includes('alt'), `Keybind for ${action} must not use Alt modifier`);
            }
        }

        const paletteSource = fs.readFileSync(path.join(__dirname, '../modules/overlays/commands/navigationCommands.js'), 'utf8');
        assert(paletteSource.includes("id: 'toggle-task-manager'"), 'Command Palette must include toggle-task-manager entry');
        assert(paletteSource.includes("shortcut: 'Ctrl+Shift+T'"), 'Command Palette must document Ctrl+Shift+T shortcut');

        const prefSource = fs.readFileSync(path.join(__dirname, '../templates/preferences.html'), 'utf8');
        assert(prefSource.includes('data-action="toggle-task-manager"'), 'Preferences must include data-action="toggle-task-manager"');
        assert(prefSource.includes('Ctrl + Shift + T'), 'Preferences must display Ctrl + Shift + T shortcut');

        const keybindDocs = fs.readFileSync(path.join(__dirname, '../docs/reference/keybinds.md'), 'utf8');
        assert(keybindDocs.includes('toggle-task-manager'), 'docs/reference/keybinds.md must document toggle-task-manager');

        const paletteDocs = fs.readFileSync(path.join(__dirname, '../docs/reference/command-palette.md'), 'utf8');
        assert(paletteDocs.includes('toggle-task-manager'), 'docs/reference/command-palette.md must document toggle-task-manager');

        console.log('✓ Keybinds, Command Palette, Preferences, and reference docs verified');
    }

    // 4. Main process readProcSmapsRollup and gatherTaskManagerMetrics unit tests
    {
        const systemIpc = require('../main/systemIpc.js');
        assert.equal(typeof systemIpc.readProcSmapsRollup, 'function');
        assert.equal(typeof systemIpc.gatherTaskManagerMetrics, 'function');

        const mockProcContents = {
            '/proc/101/smaps_rollup': [
                '55a1-55a2 ---p 00000000 00:00 0 [rollup]',
                'Rss:              204800 kB',
                'Pss:              102400 kB',
                'Shared_Clean:      90000 kB',
                'Shared_Dirty:      12400 kB',
                'Private_Clean:     20480 kB',
                'Private_Dirty:     81920 kB'
            ].join('\n'),
            '/proc/202/smaps_rollup': [
                'Rss:               51200 kB',
                'Pss:               25600 kB',
                'Shared_Clean:      20000 kB',
                'Shared_Dirty:       5600 kB',
                'Private_Clean:      5120 kB',
                'Private_Dirty:     20480 kB'
            ].join('\n')
        };

        const mockFs = {
            promises: {
                readFile: async (filePath) => {
                    if (mockProcContents[filePath]) return mockProcContents[filePath];
                    throw new Error('ENOENT');
                }
            }
        };

        const parsed101 = await systemIpc.readProcSmapsRollup(101, mockFs, { platform: 'linux' });
        assert.deepEqual(parsed101, {
            rssKB: 204800,
            pssKB: 102400,
            ussKB: 102400,
            sharedKB: 102400
        });

        // Graceful fallback when /proc entry is missing or non-Linux platform
        const missingProc = await systemIpc.readProcSmapsRollup(999, mockFs, { platform: 'linux' });
        assert.equal(missingProc, null, 'Missing procfs file must return null cleanly');
        const nonLinux = await systemIpc.readProcSmapsRollup(101, mockFs, { platform: 'darwin' });
        assert.equal(nonLinux, null, 'Non-Linux platform must return null cleanly');

        // Verify totals across unique processes without double counting shared PIDs
        const mockApp = {
            getAppMetrics: () => [
                { pid: 101, type: 'Tab', cpu: { percentCPUUsage: 12.44 }, memory: { residentSet: 210000 } },
                { pid: 101, type: 'Tab', cpu: { percentCPUUsage: 12.44 }, memory: { residentSet: 210000 } },
                { pid: 202, type: 'Browser', cpu: { percentCPUUsage: 3.12 }, memory: { residentSet: 55000 } },
                { pid: 303, type: 'GPU', cpu: { percentCPUUsage: 4.0 }, memory: { residentSet: 40960, privateBytes: 20480 } }
            ]
        };

        const mockWebContents = {
            getAllWebContents: () => [
                {
                    id: 11,
                    isDestroyed: () => false,
                    getOSProcessId: () => 101,
                    getType: () => 'webview',
                    getURL: () => 'https://example.com',
                    getTitle: () => 'Example Domain'
                },
                {
                    id: 12,
                    isDestroyed: () => false,
                    getOSProcessId: () => 101,
                    getType: () => 'webview',
                    getURL: () => 'https://archlinux.org',
                    getTitle: () => 'Arch Linux'
                },
                {
                    id: 13,
                    isDestroyed: () => true,
                    getOSProcessId: () => { throw new Error('Destroyed'); }
                }
            ]
        };

        const gathered = await systemIpc.gatherTaskManagerMetrics({
            app: mockApp,
            webContents: mockWebContents,
            fs: mockFs,
            platform: 'linux',
            cpuCount: 1
        });

        assert.equal(gathered.totals.processCount, 3, 'Duplicate PID entries must be deduplicated');
        // PSS: (102400 + 25600 + 20480) / 1024 = 145.0 MB
        assert.equal(gathered.totals.pssMB, 145);
        // RSS: (204800 + 51200 + 40960) / 1024 = 290.0 MB
        assert.equal(gathered.totals.rssMB, 290);
        // USS: (102400 + 25600 + 20480) / 1024 = 145.0 MB
        assert.equal(gathered.totals.ussMB, 145);
        assert.equal(gathered.totals.cpuPercent, 19.5);
        assert.equal(gathered.totals.singleCoreCpuPercent, 19.5);
        assert.equal(gathered.totals.cpuCount, 1);
        assert.equal(gathered.webContentsMap[11].pssMB, 100);
        assert.equal(gathered.webContentsMap[12].pid, 101);
        assert.equal(gathered.webContentsMap[13], undefined, 'Destroyed webContents must be excluded');

        // Verify multi-core normalisation (4 CPUs: 19.5% single-core = 4.9% system capacity)
        const gathered4Core = await systemIpc.gatherTaskManagerMetrics({
            app: mockApp,
            webContents: mockWebContents,
            fs: mockFs,
            platform: 'linux',
            cpuCount: 4
        });
        assert.equal(gathered4Core.totals.cpuCount, 4);
        assert.equal(gathered4Core.totals.cpuPercent, 4.9);
        assert.equal(gathered4Core.totals.singleCoreCpuPercent, 19.5);

        // Verify serviceName, name, and mainWindowPid forwarding (with window webContents fallback)
        const serviceMockApp = {
            getAppMetrics: () => [
                {
                    pid: 205,
                    type: 'Tab',
                    cpu: { percentCPUUsage: 1.5 },
                    memory: { residentSet: 80000 }
                },
                {
                    pid: 206,
                    type: 'Utility',
                    serviceName: 'storage.mojom.StorageService',
                    name: 'Storage Service',
                    cpu: { percentCPUUsage: 0.4 },
                    memory: { residentSet: 32000 }
                },
                {
                    pid: 207,
                    type: 'Utility',
                    serviceName: 'network.mojom.NetworkService',
                    name: 'Network Service',
                    cpu: { percentCPUUsage: 0.9 },
                    memory: { residentSet: 48000 }
                }
            ]
        };
        const serviceMockWebContents = {
            getAllWebContents: () => [
                {
                    id: 1,
                    isDestroyed: () => false,
                    getOSProcessId: () => 205,
                    getType: () => 'window',
                    getURL: () => 'file:///index.html',
                    getTitle: () => 'Mise Browser'
                }
            ]
        };
        const gatheredWithWindow = await systemIpc.gatherTaskManagerMetrics({
            app: serviceMockApp,
            webContents: { getAllWebContents: () => [] },
            fs: mockFs,
            platform: 'linux',
            cpuCount: 1,
            getMainWindow: () => ({
                isDestroyed: () => false,
                webContents: { getOSProcessId: () => 205 }
            })
        });
        assert.equal(gatheredWithWindow.mainWindowPid, 205, 'gatherTaskManagerMetrics must forward mainWindowPid from getMainWindow');
        const proc206 = gatheredWithWindow.processes.find((p) => p.pid === 206);
        const proc207 = gatheredWithWindow.processes.find((p) => p.pid === 207);
        assert.equal(proc206.serviceName, 'storage.mojom.StorageService');
        assert.equal(proc206.name, 'Storage Service');
        assert.equal(proc207.serviceName, 'network.mojom.NetworkService');

        const gatheredWindowFallback = await systemIpc.gatherTaskManagerMetrics({
            app: serviceMockApp,
            webContents: serviceMockWebContents,
            fs: mockFs,
            platform: 'linux',
            cpuCount: 1
        });
        assert.equal(gatheredWindowFallback.mainWindowPid, 205, 'gatherTaskManagerMetrics must fall back to window webContents PID when getMainWindow is absent');

        // Verify readProcStatTicks parsing with spaces and nested parentheses in comm
        systemIpc.resetTaskManagerCaches();
        const makeStatLine = (pid, comm, utime, stime) => {
            const restFields = ['S', '1', '100', '100', '0', '-1', '4194304', '100', '0', '0', '0', String(utime), String(stime), '0', '0'];
            return `${pid} (${comm}) ${restFields.join(' ')}`;
        };
        const statMockFsState = {
            smapsReads: 0,
            stat101: makeStatLine(101, 'Web (Content) Helper', 100, 50),
            rss101: 210000
        };
        const cacheMockFs = {
            promises: {
                readFile: async (filePath) => {
                    if (filePath === '/proc/101/stat') return statMockFsState.stat101;
                    if (filePath === '/proc/101/smaps_rollup') {
                        statMockFsState.smapsReads++;
                        return `Rss: ${statMockFsState.rss101} kB\nPss: 102400 kB\nPrivate_Clean: 51200 kB\nPrivate_Dirty: 51200 kB\n`;
                    }
                    throw new Error('ENOENT');
                }
            }
        };
        const directTicks = await systemIpc.readProcStatTicks(101, cacheMockFs, { platform: 'linux' });
        assert.equal(directTicks, 150, 'readProcStatTicks must parse utime + stime with nested parentheses and spaces');

        // Verify /proc/[pid]/stat delta CPU calculation and smaps_rollup TTL/RSS-delta caching
        const cacheMockApp = {
            getAppMetrics: () => [
                { pid: 101, type: 'Tab', cpu: { percentCPUUsage: 99.9 }, memory: { residentSet: statMockFsState.rss101 } }
            ]
        };
        const cacheMockWebContents = { getAllWebContents: () => [] };

        await systemIpc.gatherTaskManagerMetrics({
            app: cacheMockApp,
            webContents: cacheMockWebContents,
            fs: cacheMockFs,
            platform: 'linux',
            useCache: true,
            cpuCount: 1,
            now: 1000,
            clkTck: 100
        });
        assert.equal(statMockFsState.smapsReads, 1, 'Initial poll must read smaps_rollup once');

        // Advance 2000 ms (+20 ticks at 100 Hz = 10.0% CPU); RSS unchanged -> smaps_rollup cached
        statMockFsState.stat101 = makeStatLine(101, 'Web (Content) Helper', 115, 55);
        const secondGather = await systemIpc.gatherTaskManagerMetrics({
            app: cacheMockApp,
            webContents: cacheMockWebContents,
            fs: cacheMockFs,
            platform: 'linux',
            useCache: true,
            cpuCount: 1,
            now: 3000,
            clkTck: 100
        });
        assert.equal(secondGather.processes[0].cpuPercent, 10.0, 'Delta CPU% must derive from /proc/<pid>/stat ticks independent of app.getAppMetrics()');
        assert.equal(statMockFsState.smapsReads, 1, 'smaps_rollup must be cached within TTL when RSS is stable');

        // RSS spike >= 8192 KiB must invalidate smaps_rollup cache immediately
        statMockFsState.rss101 = 220000;
        await systemIpc.gatherTaskManagerMetrics({
            app: cacheMockApp,
            webContents: cacheMockWebContents,
            fs: cacheMockFs,
            platform: 'linux',
            useCache: true,
            cpuCount: 1,
            now: 4000,
            clkTck: 100
        });
        assert.equal(statMockFsState.smapsReads, 2, 'RSS jump >= 8192 KiB must bypass smaps_rollup cache');

        // forceSmapsRefresh must bypass smaps_rollup cache even within TTL
        await systemIpc.gatherTaskManagerMetrics({
            app: cacheMockApp,
            webContents: cacheMockWebContents,
            fs: cacheMockFs,
            platform: 'linux',
            useCache: true,
            forceSmapsRefresh: true,
            cpuCount: 1,
            now: 4500,
            clkTck: 100
        });
        assert.equal(statMockFsState.smapsReads, 3, 'forceSmapsRefresh must bypass smaps_rollup cache');
        systemIpc.resetTaskManagerCaches();

        // Verify initializeMemoryWatcher skips getAppMetrics when <= 1 awake webview or sleep disabled
        const origSetInterval = global.setInterval;
        const origClearInterval = global.clearInterval;
        let watcherCallback = null;
        let watcherIntervalMs = null;
        global.setInterval = (cb, ms) => {
            watcherCallback = cb;
            watcherIntervalMs = ms;
            return 12345;
        };
        global.clearInterval = () => {};

        let watcherGetAppMetricsCalls = 0;
        let watcherSleepTimeout = 15;
        let watcherWebviews = [
            { isDestroyed: () => false, getType: () => 'webview', isFocused: () => true, getOSProcessId: () => 501 }
        ];
        let watcherMessages = [];

        const timerToken = systemIpc.initializeMemoryWatcher({
            getMainWindow: () => ({
                isDestroyed: () => false,
                webContents: { send: (...args) => watcherMessages.push(args) }
            }),
            app: {
                getAppMetrics: () => {
                    watcherGetAppMetricsCalls++;
                    return [{ pid: 502, type: 'Tab', memory: { residentSet: 250 * 1024 } }];
                }
            },
            webContents: { getAllWebContents: () => watcherWebviews },
            config: { loadBrowserConfig: () => ({ tab_sleep_timeout_minutes: watcherSleepTimeout }) }
        });
        assert.equal(timerToken, 12345);
        assert.equal(watcherIntervalMs, 60000, 'Memory watcher interval must be 60000 ms');

        // Case A: <= 1 awake webview must skip getAppMetrics()
        watcherCallback();
        assert.equal(watcherGetAppMetricsCalls, 0, 'Watcher must skip getAppMetrics when <= 1 awake webview exists');

        // Case B: tab_sleep_timeout_minutes <= 0 must skip getAppMetrics()
        watcherWebviews.push({ isDestroyed: () => false, getType: () => 'webview', isFocused: () => false, getOSProcessId: () => 502 });
        watcherSleepTimeout = 0;
        watcherCallback();
        assert.equal(watcherGetAppMetricsCalls, 0, 'Watcher must skip getAppMetrics when tab sleep is disabled');

        // Case C: >= 2 awake webviews with non-focused heavy PID must trigger hibernation
        watcherSleepTimeout = 15;
        watcherCallback();
        assert.equal(watcherGetAppMetricsCalls, 1, 'Watcher must query getAppMetrics when >= 2 awake webviews exist');
        assert.equal(watcherMessages.length, 1, 'Watcher must trigger hibernate-inactive-tabs for heavy non-focused PID');
        assert.equal(watcherMessages[0][1], 'hibernate-inactive-tabs');

        global.setInterval = origSetInterval;
        global.clearInterval = origClearInterval;

        // Case D: initializeMemoryWatcher unrefs interval timer when supported and main.js/userContent.js clean up on before-quit
        let unrefCalled = false;
        global.setInterval = () => ({
            unref() { unrefCalled = true; }
        });
        systemIpc.initializeMemoryWatcher({ getMainWindow: () => null });
        global.setInterval = origSetInterval;
        assert.equal(unrefCalled, true, 'Memory watcher interval must call unref() when available');

        const mainSrc = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
        const beforeQuitIdx = mainSrc.indexOf("app.on('before-quit'");
        assert(
            beforeQuitIdx !== -1 && mainSrc.includes('clearInterval(memoryWatcherTimer)', beforeQuitIdx),
            'main.js must clear memoryWatcherTimer on before-quit'
        );
        const userContentIpcSrc = fs.readFileSync(path.join(__dirname, '../main/userContent/ipcHandlers.js'), 'utf8');
        const ucQuitIdx = userContentIpcSrc.indexOf("app.on('before-quit'");
        assert(
            ucQuitIdx !== -1 && userContentIpcSrc.includes('closeWatchers()', ucQuitIdx),
            'main/userContent/ipcHandlers.js must close fs.watch handles on before-quit'
        );

        console.log('✓ Main process smaps_rollup parser, stat delta CPU, cache guards, and memory watcher verified');
    }

    // 5. Frontend Controller: Safe Webview Guarding, Multi-Workspace Ordering, Hotkeys, Actions, and XSS Escaping
    {
        class MockClassList {
            constructor() {
                this.classes = new Set();
            }
            add(c) { this.classes.add(c); }
            remove(c) { this.classes.delete(c); }
            contains(c) { return this.classes.has(c); }
            toggle(c, force) {
                if (force === undefined) {
                    if (this.classes.has(c)) this.classes.delete(c);
                    else this.classes.add(c);
                } else if (force) {
                    this.classes.add(c);
                } else {
                    this.classes.delete(c);
                }
            }
        }

        class MockElement {
            constructor(id = '', tagName = 'div') {
                this.id = id;
                this.tagName = tagName.toUpperCase();
                this.style = { display: id === 'TaskManagerOverlay' ? 'none' : '' };
                this.classList = new MockClassList();
                this.className = '';
                this.children = [];
                this.innerHTML = '';
                this.textContent = '';
                this.title = '';
                this.scrollTop = 0;
                this.disabled = false;
                this.dataset = {};
                this.attrs = {};
                this._listeners = {};
            }
            addEventListener(type, fn) {
                if (!this._listeners[type]) this._listeners[type] = [];
                this._listeners[type].push(fn);
            }
            removeEventListener(type, fn) {
                if (!this._listeners[type]) return;
                this._listeners[type] = this._listeners[type].filter((cb) => cb !== fn);
            }
            dispatchEvent(evt) {
                const handlers = this._listeners[evt.type] || [];
                handlers.forEach((fn) => fn(evt));
            }
            focus() { global.document.activeElement = this; }
            blur() {}
            scrollIntoView() {}
            setAttribute(k, v) { this.attrs[k] = String(v); }
            getAttribute(k) { return this.attrs[k] || null; }
            appendChild(child) { this.children.push(child); return child; }
            contains(el) { return el === this || this.children.includes(el); }
            querySelector(sel) {
                if (this._childrenBySelector && this._childrenBySelector[sel]) {
                    return this._childrenBySelector[sel];
                }
                if (sel.startsWith('#')) {
                    const id = sel.slice(1);
                    return elements[id] || null;
                }
                if (sel === '#TabList li.selected') {
                    return tabListLiItems.find((li) => li.classList.contains('selected')) || null;
                }
                return null;
            }
            querySelectorAll(sel) {
                if (sel === 'webview') return [];
                if (sel === '#TaskManagerHibernateAllBtn, #TaskManagerRefreshBtn, #CloseTaskManagerBtn') {
                    return [elements['TaskManagerHibernateAllBtn'], elements['TaskManagerRefreshBtn'], elements['CloseTaskManagerBtn']];
                }
                if (sel === '.task-manager-row') {
                    return mockRenderedRows;
                }
                return [];
            }
        }

        let mockRenderedRows = [];
        let tabListLiItems = [];

        const elements = {
            'TaskManagerOverlay': new MockElement('TaskManagerOverlay', 'div'),
            'TaskManagerTotalPss': new MockElement('TaskManagerTotalPss', 'span'),
            'TaskManagerTotalRss': new MockElement('TaskManagerTotalRss', 'span'),
            'TaskManagerTotalUss': new MockElement('TaskManagerTotalUss', 'span'),
            'TaskManagerTotalCpu': new MockElement('TaskManagerTotalCpu', 'span'),
            'TaskManagerProcessCount': new MockElement('TaskManagerProcessCount', 'span'),
            'TaskManagerHibernateAllBtn': new MockElement('TaskManagerHibernateAllBtn', 'button'),
            'TaskManagerRefreshBtn': new MockElement('TaskManagerRefreshBtn', 'button'),
            'CloseTaskManagerBtn': new MockElement('CloseTaskManagerBtn', 'button'),
            'TaskManagerTabList': new MockElement('TaskManagerTabList', 'div'),
            'TaskManagerEmptyState': new MockElement('TaskManagerEmptyState', 'div'),
            'webview-container': new MockElement('webview-container', 'div'),
            'TabList': new MockElement('TabList', 'ul'),
            'Sidebar': new MockElement('Sidebar', 'div'),
            'WorkspaceLabel': new MockElement('WorkspaceLabel', 'span'),
            'WorkspaceBadge': new MockElement('WorkspaceBadge', 'div'),
            'WorkspaceHeader': new MockElement('WorkspaceHeader', 'div'),
            'EmptyWorkspaceWelcome': new MockElement('EmptyWorkspaceWelcome', 'div'),
            'StatusBarMode': new MockElement('StatusBarMode', 'span'),
            'StatusBarUrl': new MockElement('StatusBarUrl', 'span'),
            'StatusBarPartition': new MockElement('StatusBarPartition', 'span'),
            'StatusBarSecurity': new MockElement('StatusBarSecurity', 'span')
        };

        // Keep mockRenderedRows synced whenever TaskManagerTabList.innerHTML updates
        let rawListHtml = '';
        let listHtmlWrites = 0;
        Object.defineProperty(elements['TaskManagerTabList'], 'innerHTML', {
            get: () => rawListHtml,
            set: (val) => {
                listHtmlWrites++;
                rawListHtml = String(val || '');
                const matches = [...rawListHtml.matchAll(/<div class="task-manager-row([^"]*)" data-idx="(\d+)"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g)];
                const rowMatches = matches.length > 0
                    ? matches
                    : [...rawListHtml.matchAll(/class="task-manager-row([^"]*)" data-idx="(\d+)"/g)];
                mockRenderedRows = rowMatches.map((m) => {
                    const rowEl = new MockElement('', 'div');
                    if (m[1].includes('selected')) rowEl.classList.add('selected');
                    rowEl.dataset.idx = m[2];
                    rowEl.attrs['aria-selected'] = m[1].includes('selected') ? 'true' : 'false';

                    const cpuCell = new MockElement('', 'div');
                    const memCell = new MockElement('', 'div');
                    const chunk = m[3] || '';
                    const cpuMatch = chunk.match(/class="(tm-cpu-cell[^"]*)"[^>]*>([^<]*)</);
                    if (cpuMatch) {
                        cpuCell.className = cpuMatch[1];
                        cpuCell.textContent = cpuMatch[2];
                    }
                    const memMatch = chunk.match(/class="(tm-mem-cell[^"]*)" title="([^"]*)">([\s\S]*?)<\/div>/);
                    if (memMatch) {
                        memCell.className = memMatch[1];
                        memCell.title = memMatch[2];
                        const innerMem = memMatch[3];
                        const primaryMatch = innerMem.match(/class="tm-mem-primary">([^<]*)</);
                        const subMatch = innerMem.match(/class="tm-mem-sub">([^<]*)</);
                        const primaryEl = new MockElement('', 'span');
                        const subEl = new MockElement('', 'span');
                        if (primaryMatch) primaryEl.textContent = primaryMatch[1];
                        if (subMatch) subEl.textContent = subMatch[1];
                        memCell._childrenBySelector = {
                            '.tm-mem-primary': primaryEl,
                            '.tm-mem-sub': subEl
                        };
                        memCell.textContent = primaryMatch ? primaryMatch[1] : innerMem.trim();
                    }
                    rowEl._childrenBySelector = {
                        '.tm-cpu-cell': cpuCell,
                        '.tm-mem-cell': memCell
                    };
                    return rowEl;
                });
            }
        });

        const buildSidebarLis = (count, activeIdx = 0) => {
            tabListLiItems = [];
            for (let i = 0; i < count; i++) {
                const li = new MockElement('', 'li');
                if (i === activeIdx) li.classList.add('selected');
                tabListLiItems.push(li);
            }
        };

        global.document = {
            readyState: 'complete',
            activeElement: null,
            body: new MockElement('body', 'body'),
            getElementById: (id) => elements[id] || null,
            querySelector: (sel) => {
                if (sel === '#TabList li.selected') {
                    return tabListLiItems.find((li) => li.classList.contains('selected')) || null;
                }
                if (sel.startsWith('#')) return elements[sel.slice(1)] || null;
                return null;
            },
            querySelectorAll: (sel) => {
                if (sel === '#TabList li') return tabListLiItems;
                return [];
            },
            createElement: (tag) => {
                const el = new MockElement('', tag);
                if (tag.toLowerCase() === 'li') {
                    tabListLiItems.push(el);
                }
                return el;
            },
            addEventListener: () => {},
            removeEventListener: () => {}
        };

        let savedSessions = [];
        let compactMemoryCalls = 0;
        let metricsFetchCount = 0;

        let mockMetricsPayload = {
            timestamp: Date.now(),
            totals: {
                pssMB: 215.4,
                rssMB: 412.8,
                ussMB: 189.2,
                cpuPercent: 14.3,
                processCount: 4
            },
            processes: [
                { pid: 4001, type: 'Tab', cpuPercent: 2.1, pssMB: 84.5, rssMB: 140.0, ussMB: 72.0 },
                { pid: 4002, type: 'Tab', cpuPercent: 11.4, pssMB: 112.2, rssMB: 190.0, ussMB: 99.0 }
            ],
            webContentsMap: {
                501: { webContentsId: 501, pid: 4001, type: 'webview', url: 'https://active.example', cpuPercent: 2.1, pssMB: 84.5, rssMB: 140.0, ussMB: 72.0 },
                502: { webContentsId: 502, pid: 4002, type: 'webview', url: 'https://heavy.example', cpuPercent: 11.4, pssMB: 112.2, rssMB: 190.0, ussMB: 99.0 }
            }
        };

        global.window = {
            miseAllowWebviewFocus: false,
            addEventListener: () => {},
            removeEventListener: () => {},
            miseAPI: {
                getTaskManagerMetrics: async () => {
                    metricsFetchCount++;
                    return mockMetricsPayload;
                },
                compactMemory: async () => {
                    compactMemoryCalls++;
                    return true;
                },
                saveSession: async (sess) => {
                    savedSessions.push(JSON.parse(JSON.stringify(sess)));
                    return true;
                },
                flushSessionStore: async () => true,
                getBrowserSettings: async () => ({ trusted_domains: [] }),
                getWebviewPreloadPath: () => '/tmp/webview-preload.js'
            }
        };

        const { state } = await import('../modules/state.js');
        const taskManager = await import('../modules/overlays/taskManager.js');

        taskManager.resetTaskManagerState();

        // Populate multi-workspace session state (with malicious XSS title and unready throwing webview)
        let focusedActiveWv = false;
        const makeMockWebview = ({ wcId, url, title, throwGetWcId = false, audible = false }) => ({
            style: { display: 'flex' },
            __miseDestroyed: false,
            __miseAbortController: new AbortController(),
            getWebContentsId: () => {
                if (throwGetWcId) {
                    throw new Error('The WebView must be attached to the DOM and the dom-ready event emitted before this method can be called.');
                }
                return wcId;
            },
            getOSProcessId: () => {
                if (throwGetWcId) {
                    throw new Error('Not ready');
                }
                return wcId === 501 ? 4001 : 4002;
            },
            getURL: () => url,
            getTitle: () => title,
            isCurrentlyAudible: () => audible,
            executeJavaScript: async () => '[0, 0]',
            setAudioMuted: () => {},
            stop: () => {},
            remove: () => {},
            focus: () => { focusedActiveWv = true; },
            blur: () => {}
        });

        const wvActive = makeMockWebview({ wcId: 501, url: 'https://active.example', title: 'Active Tab' });
        const wvBackgroundHeavy = makeMockWebview({ wcId: 502, url: 'https://heavy.example', title: '<script>alert("xss")</script> Heavy' });
        const wvLoadingUnready = makeMockWebview({ wcId: null, url: 'https://loading.example', title: 'Loading Tab', throwGetWcId: true });
        const wvOtherWs = makeMockWebview({ wcId: 502, url: 'https://other-ws.example', title: 'Research Doc' });

        state.sessionState = {
            current_workspace: 'Work',
            workspaces: {
                'Research': ['https://other-ws.example', 'https://sleeping-other.example'],
                'Work': ['https://active.example', 'https://heavy.example', 'https://loading.example', 'https://pinned.example'],
                'Private': []
            },
            active_tabs: { 'Work': 0, 'Research': 0 },
            workspace_visuals: {
                'Work': { color: '#7aa2f7', glyph: 'W' },
                'Research': { color: '#9ece6a', glyph: 'R' }
            }
        };

        state.activeViewsCache = {
            'Work': [wvActive, wvBackgroundHeavy, wvLoadingUnready, null],
            'Research': [wvOtherWs, null]
        };
        state.activeTitlesCache = {
            'Work': ['Active Tab', '<script>alert("xss")</script> Heavy', 'Loading Tab', 'Pinned Sleeping Tab'],
            'Research': ['Research Doc', 'Sleeping Research']
        };
        state.tabSleepStates = {
            'Work': [null, null, null, { url: 'https://pinned.example', title: 'Pinned Sleeping Tab', hibernatedAt: Date.now() }],
            'Research': [null, { url: 'https://sleeping-other.example', title: 'Sleeping Research', hibernatedAt: Date.now() }]
        };
        state.tabPinned = {
            'Work': [false, false, false, true],
            'Research': [false, false]
        };
        state.tabMediaAudible = { 'Work': [false, false, false, false], 'Research': [false, false] };
        state.tabAudioMuted = { 'Work': [false, false, false, false], 'Research': [false, false] };
        state.tabDarkReaderStates = { 'Work': [false, false, false, false], 'Research': [false, false] };
        state.tabFavicons = { 'Work': [], 'Research': [] };
        state.tabActivityTimestamps = { 'Work': [Date.now(), Date.now(), Date.now(), 0], 'Research': [Date.now(), 0] };
        state.splitStates = {};

        buildSidebarLis(4, 0);

        taskManager.setupTaskManagerListeners(elements['TaskManagerOverlay']);
        const opened = taskManager.openTaskManagerOverlay();
        assert.equal(opened, true, 'openTaskManagerOverlay must return true');
        assert.equal(state.taskManagerActive, true, 'state.taskManagerActive must be true when open');

        // Allow initial async refreshTaskManagerMetrics() to complete
        await new Promise((resolve) => setTimeout(resolve, 25));

        assert.equal(elements['TaskManagerTotalPss'].textContent, '215.4 MB');
        assert.equal(elements['TaskManagerTotalRss'].textContent, '412.8 MB');
        assert.equal(elements['TaskManagerTotalUss'].textContent, '189.2 MB');
        assert.equal(elements['TaskManagerTotalCpu'].textContent, '14.3%');
        assert.equal(elements['TaskManagerProcessCount'].textContent, '4');

        // Verify workspace ordering (active workspace 'Work' first, 'Research' second, empty 'Private' omitted)
        const rows = taskManager.getTaskManagerRows();
        assert.equal(rows.length, 6, 'Must list 4 tabs in Work and 2 tabs in Research');
        assert.equal(rows[0].workspace, 'Work', 'Active workspace must be listed first');
        assert.equal(rows[0].statusLabel, 'Active');
        assert.equal(rows[1].memoryMB, 112.2, 'Heavy background tab must display PSS memory');
        assert.equal(rows[1].cpuPercent, 11.4, 'Heavy background tab must display CPU utilisation');
        assert.equal(rows[2].title, 'Loading Tab', 'Throwing getWebContentsId() must be guarded safely');
        assert.equal(rows[3].isSleeping, true, 'Hibernated tab must report sleeping');
        assert.equal(rows[3].memoryMB, 0, 'Hibernated tab must report 0 MB');
        assert.equal(rows[4].workspace, 'Research', 'Secondary workspace tabs must follow active workspace');

        // Verify XSS escaping on rendered HTML
        assert(!elements['TaskManagerTabList'].innerHTML.includes('<script>alert'), 'Rendered markup must escape HTML tags');
        assert(elements['TaskManagerTabList'].innerHTML.includes('&lt;script&gt;alert'), 'Escaped title must appear safely');

        // Verify in-place DOM patching updates CPU and PSS cells without innerHTML rebuild
        const writesBeforeInPlace = listHtmlWrites;
        mockMetricsPayload = {
            ...mockMetricsPayload,
            totals: { ...mockMetricsPayload.totals, pssMB: 240.0, cpuPercent: 28.5 },
            webContentsMap: {
                501: { ...mockMetricsPayload.webContentsMap[501], cpuPercent: 0.5, pssMB: 85.0 },
                502: { ...mockMetricsPayload.webContentsMap[502], cpuPercent: 27.2, pssMB: 136.0 }
            }
        };
        await taskManager.refreshTaskManagerMetrics();
        assert.equal(listHtmlWrites, writesBeforeInPlace, 'Unchanged tab structure must patch cells in place without replacing innerHTML');
        assert.equal(elements['TaskManagerTotalCpu'].textContent, '28.5%');
        assert.equal(elements['TaskManagerTotalPss'].textContent, '240.0 MB');
        assert.equal(mockRenderedRows[1].querySelector('.tm-cpu-cell').textContent, '27.2%');
        assert.equal(mockRenderedRows[1].querySelector('.tm-cpu-cell').className, 'tm-cpu-cell tm-metric-high');
        assert.equal(mockRenderedRows[1].querySelector('.tm-mem-cell').textContent, '136.0 MB');

        const dispatchKey = (key, opts = {}) => {
            elements['TaskManagerOverlay'].dispatchEvent({
                type: 'keydown',
                key,
                ctrlKey: false,
                altKey: false,
                metaKey: false,
                shiftKey: !!opts.shiftKey,
                preventDefault: () => {},
                stopPropagation: () => {}
            });
        };

        // Navigate down with 'j' to heavy background tab (index 1)
        dispatchKey('j');
        assert.equal(taskManager.getSelectedTaskManagerIndex(), 1);
        dispatchKey('ArrowDown');
        assert.equal(taskManager.getSelectedTaskManagerIndex(), 2);
        dispatchKey('k');
        assert.equal(taskManager.getSelectedTaskManagerIndex(), 1);
        dispatchKey('ArrowUp');
        assert.equal(taskManager.getSelectedTaskManagerIndex(), 0);
        dispatchKey('j');
        assert.equal(taskManager.getSelectedTaskManagerIndex(), 1);

        // Press 'z' to hibernate heavy background tab (index 1)
        dispatchKey('z');
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.ok(state.tabSleepStates['Work'][1], 'z key must hibernate selected background tab immediately');
        assert.equal(state.activeViewsCache['Work'][1], null, 'Hibernated tab webview cache must be detached');
        assert(compactMemoryCalls >= 1, 'Single-key hibernation must trigger compactMemory');

        // Press 'r' to refresh metrics manually
        const prevFetches = metricsFetchCount;
        dispatchKey('r');
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert(metricsFetchCount > prevFetches, 'r key must refresh Task Manager metrics');

        // Navigate to pinned tab (index 3) and confirm 'x' protects pinned tabs
        dispatchKey('j');
        dispatchKey('j');
        assert.equal(taskManager.getSelectedTaskManagerIndex(), 3);
        const tabsBeforeProtectedClose = state.sessionState.workspaces['Work'].length;
        dispatchKey('x');
        assert.equal(state.sessionState.workspaces['Work'].length, tabsBeforeProtectedClose, 'Pinned tab must not be closed by x');

        // Navigate to unpinned loading tab (index 2) and close it with 'x'
        dispatchKey('k');
        assert.equal(taskManager.getSelectedTaskManagerIndex(), 2);
        tabListLiItems = [];
        buildSidebarLis(4, 0);
        dispatchKey('x');
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(state.sessionState.workspaces['Work'].length, 3, 'Unpinned tab must be closed by x');

        // Click Hibernate All button to hibernate all remaining background awake tabs across workspaces
        elements['TaskManagerHibernateAllBtn'].dispatchEvent({ type: 'click' });
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.ok(state.tabSleepStates['Research'][0], 'Hibernate All must hibernate background tabs in other workspaces');

        // Navigate to Research tab (now index 3) and press Enter to jump across workspaces
        const updatedRows = taskManager.getTaskManagerRows();
        const researchRowIdx = updatedRows.findIndex((r) => r.workspace === 'Research');
        assert(researchRowIdx !== -1);
        taskManager.setSelectedTaskManagerIndex(researchRowIdx);
        tabListLiItems = [];
        dispatchKey('Enter');
        await new Promise((resolve) => setTimeout(resolve, 80));

        assert.equal(state.taskManagerActive, false, 'Enter jump must close Task Manager overlay');
        assert.equal(state.sessionState.current_workspace, 'Research', 'Enter on cross-workspace row must switch active workspace');

        // Reopen and verify Escape closes cleanly and stops polling
        taskManager.openTaskManagerOverlay();
        assert.equal(state.taskManagerActive, true);
        focusedActiveWv = false;
        dispatchKey('Escape');
        assert.equal(state.taskManagerActive, false, 'Escape must close Task Manager overlay');
        assert.equal(elements['TaskManagerOverlay'].style.display, 'none');

        // Verify Browser Infrastructure Processes appear under 'System' with accurate Utility & Renderer labels
        const metricsWithSystem = {
            mainWindowPid: 1004,
            totals: { pssMB: 450.0, rssMB: 950.0, ussMB: 360.0, cpuPercent: 4.5, singleCoreCpuPercent: 18.0, processCount: 9 },
            processes: [
                { pid: 1001, type: 'Browser', cpuPercent: 0.5, singleCoreCpuPercent: 2.0, pssMB: 120.0, rssMB: 250.0, ussMB: 95.0 },
                { pid: 1002, type: 'GPU', cpuPercent: 0.8, singleCoreCpuPercent: 3.2, pssMB: 80.0, rssMB: 200.0, ussMB: 60.0 },
                { pid: 1003, type: 'Utility', serviceName: 'network.mojom.NetworkService', name: 'Network Service', cpuPercent: 0.1, singleCoreCpuPercent: 0.4, pssMB: 35.0, rssMB: 90.0, ussMB: 25.0 },
                { pid: 1004, type: 'Tab', cpuPercent: 0.4, singleCoreCpuPercent: 1.6, pssMB: 65.0, rssMB: 130.0, ussMB: 55.0 },
                { pid: 1005, type: 'Utility', serviceName: 'storage.mojom.StorageService', name: 'Storage Service', cpuPercent: 0.2, singleCoreCpuPercent: 0.8, pssMB: 18.0, rssMB: 40.0, ussMB: 14.0 },
                { pid: 1006, type: 'Utility', serviceName: 'audio.mojom.AudioService', name: 'Audio Service', cpuPercent: 0.1, singleCoreCpuPercent: 0.4, pssMB: 12.0, rssMB: 30.0, ussMB: 10.0 },
                { pid: 1007, type: 'Utility', serviceName: 'data_decoder.mojom.DataDecoderService', name: '', cpuPercent: 0.1, singleCoreCpuPercent: 0.4, pssMB: 10.0, rssMB: 24.0, ussMB: 8.0 },
                { pid: 1008, type: 'Utility', serviceName: '', name: '', cpuPercent: 0.1, singleCoreCpuPercent: 0.4, pssMB: 8.0, rssMB: 20.0, ussMB: 6.0 },
                { pid: 1009, type: 'Tab', cpuPercent: 0.6, singleCoreCpuPercent: 2.4, pssMB: 42.0, rssMB: 96.0, ussMB: 34.0 },
                { pid: 4001, type: 'Tab', cpuPercent: 2.1, singleCoreCpuPercent: 8.4, pssMB: 115.0, rssMB: 210.0, ussMB: 100.0 }
            ],
            webContentsMap: {
                501: { webContentsId: 501, pid: 4001, type: 'webview', url: 'https://active.example', cpuPercent: 2.1, singleCoreCpuPercent: 8.4, pssMB: 115.0, rssMB: 210.0, ussMB: 100.0 }
            }
        };
        const allRows = taskManager.buildTaskManagerTabRows(metricsWithSystem);
        const sysBrowser = allRows.find((r) => r.isSystem && r.pid === 1001);
        const sysGpu = allRows.find((r) => r.isSystem && r.pid === 1002);
        const sysUtil = allRows.find((r) => r.isSystem && r.pid === 1003);
        const sysHostRenderer = allRows.find((r) => r.isSystem && r.pid === 1004);
        const sysStorage = allRows.find((r) => r.isSystem && r.pid === 1005);
        const sysAudio = allRows.find((r) => r.isSystem && r.pid === 1006);
        const sysDecoder = allRows.find((r) => r.isSystem && r.pid === 1007);
        const sysGenericUtil = allRows.find((r) => r.isSystem && r.pid === 1008);
        const sysSubframe = allRows.find((r) => r.isSystem && r.pid === 1009);

        assert.ok(sysBrowser, 'Browser (Main) must be listed in Task Manager rows');
        assert.equal(sysBrowser.workspace, 'System');
        assert.equal(sysBrowser.title, 'Browser (Main Process)');
        assert.ok(sysGpu, 'GPU process must be listed in Task Manager rows');
        assert.equal(sysGpu.title, 'GPU Compositor');
        assert.ok(sysUtil, 'Network utility process must be listed in Task Manager rows');
        assert.equal(sysUtil.title, 'Network Service');
        assert.equal(sysUtil.url, 'mise://core/network');
        assert.equal(sysStorage.title, 'Storage Service');
        assert.equal(sysStorage.url, 'mise://core/storage');
        assert.equal(sysAudio.title, 'Audio Service');
        assert.equal(sysAudio.url, 'mise://core/audio');
        assert.equal(sysDecoder.title, 'Data Decoder Service');
        assert.equal(sysDecoder.url, 'mise://core/data-decoder');
        assert.equal(sysGenericUtil.title, 'Utility Service');
        assert.equal(sysGenericUtil.url, 'mise://core/utility');
        assert.equal(sysHostRenderer.title, 'Mise Interface (Renderer)');
        assert.equal(sysHostRenderer.url, 'mise://ui/chrome');
        assert.equal(sysSubframe.title, 'Subframe / Worker (Renderer)');
        assert.equal(sysSubframe.url, 'mise://renderer/subframe');
        assert.equal(allRows.filter((r) => r.title === 'Mise Interface (Renderer)').length, 1, 'Only the host window PID may be labelled Mise Interface (Renderer)');
        assert.equal(allRows.filter((r) => r.title === 'Network Service').length, 1, 'Non-network utility processes must not be labelled Network Service');

        // Verify fallback host window identification via webContentsMap when mainWindowPid is omitted
        const fallbackRows = taskManager.buildTaskManagerTabRows({
            processes: [
                { pid: 1004, type: 'Tab', cpuPercent: 0.4, pssMB: 65.0, rssMB: 130.0, ussMB: 55.0 },
                { pid: 1009, type: 'Tab', cpuPercent: 0.6, pssMB: 42.0, rssMB: 96.0, ussMB: 34.0 }
            ],
            webContentsMap: {
                1: { webContentsId: 1, pid: 1004, type: 'window', url: 'file:///index.html', cpuPercent: 0.4, pssMB: 65.0, rssMB: 130.0, ussMB: 55.0 }
            }
        });
        assert.equal(fallbackRows.find((r) => r.pid === 1004).title, 'Mise Interface (Renderer)');
        assert.equal(fallbackRows.find((r) => r.pid === 1009).title, 'Subframe / Worker (Renderer)');

        taskManager.resetTaskManagerState();
        console.log('✓ Task Manager UI, multi-workspace ordering, webview guards, hotkeys, and XSS escaping verified');
    }

    // 6. Line budgets and zero double dashes check
    {
        const rendererLines = fs.readFileSync(path.join(__dirname, '../renderer.js'), 'utf8').split('\n').length;
        const mainLines = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8').split('\n').length;
        const indexLines = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8').split('\n').length;

        assert(rendererLines < 250, `renderer.js must be under 250 lines (currently ${rendererLines})`);
        assert(mainLines < 550, `main.js must be under 550 lines (currently ${mainLines})`);
        assert(indexLines <= 260, `index.html must be <= 260 lines (currently ${indexLines})`);

        const touchedFiles = [
            'main/systemIpc.js',
            'modules/overlays/taskManager.js',
            'templates/task-manager.html',
            'styles/overlays/taskManager.css',
            'docs/reference/keybinds.md',
            'docs/guide/navigation.md',
            'plans/TASK_MANAGER_AND_RESOURCES_CPU_OPTIMISATION_PLAN.md',
            'plans/NEED_ATTENTION.md',
            'tests/task-manager-overlay.test.js'
        ];
        for (const rel of touchedFiles) {
            let fullPath = path.join(__dirname, '..', rel);
            if (!fs.existsSync(fullPath) && rel.startsWith('plans/') && rel.endsWith('.md')) {
                const altVariant = rel.endsWith('-done.md')
                    ? fullPath.replace(/-done\.md$/, '.md')
                    : fullPath.replace(/\.md$/, '-done.md');
                if (fs.existsSync(altVariant)) fullPath = altVariant;
            }
            const text = fs.readFileSync(fullPath, 'utf8');
            assert(!text.includes('\u2014'), `${rel} must not contain em-dashes`);
            // Check prose lines outside JS decrement/CSS custom properties for double hyphens
            const lines = text.split('\n');
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                if (rel.endsWith('.md') || rel.endsWith('.html')) {
                    if (line.includes('<!--') && (line.includes('-->') || line.includes('--!>'))) continue;
                    if (line.includes('---')) continue;
                    assert(!line.includes('--'), `${rel}:${i + 1} must not contain double dashes`);
                }
            }
        }

        console.log(`✓ Line budgets and style rules verified (renderer.js: ${rendererLines}/250, main.js: ${mainLines}/550, index.html: ${indexLines}/260)`);
    }

    console.log('All Mise Task Manager Overlay regression tests passed successfully!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
