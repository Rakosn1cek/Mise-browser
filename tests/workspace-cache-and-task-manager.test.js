// tests/workspace-cache-and-task-manager.test.js
// Regression test suite for workspace cache accounting, automated purge on close, and Task Manager storage inspector

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

console.log('Running Mise workspace cache & Task Manager storage inspector regression tests...');

const rootDir = path.resolve(__dirname, '..');

// Mock Electron runtime before loading main process modules
try {
    const electronResolved = require.resolve('electron');
    require.cache[electronResolved] = {
        id: electronResolved,
        filename: electronResolved,
        loaded: true,
        exports: {
            app: {
                getPath: () => os.tmpdir(),
                getAppMetrics: () => [],
                quit: () => {}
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

(async () => {
    // 1. Config schema defaults, normalisation, patch validation, and persistence
    {
        const config = require('../main/config.js');
        assert.equal(config.DEFAULT_CONFIG.clear_cache_on_close, false, 'clear_cache_on_close must default to false');

        const validTrue = config.validateConfigPatch({ clear_cache_on_close: true });
        assert.deepEqual(validTrue.rejected, []);
        assert.equal(validTrue.clean.clear_cache_on_close, true);

        const validFalse = config.validateConfigPatch({ clear_cache_on_close: false });
        assert.deepEqual(validFalse.rejected, []);
        assert.equal(validFalse.clean.clear_cache_on_close, false);

        for (const bad of ['true', 1, null, {}]) {
            const invalid = config.validateConfigPatch({ clear_cache_on_close: bad });
            assert(invalid.rejected.includes('clear_cache_on_close'), `Invalid clear_cache_on_close value ${JSON.stringify(bad)} must be rejected`);
        }

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-cache-cfg-'));
        const cfgPath = path.join(tmpDir, 'config.json');
        try {
            config.writeConfigFile({ clear_cache_on_close: true }, cfgPath);
            const loadedTrue = config.loadBrowserConfig(tmpDir, cfgPath);
            assert.equal(loadedTrue.clear_cache_on_close, true, 'Boolean clear_cache_on_close true must persist');

            config.writeConfigFile({ clear_cache_on_close: 'not-a-bool' }, cfgPath);
            const loadedBad = config.loadBrowserConfig(tmpDir, cfgPath);
            assert.equal(loadedBad.clear_cache_on_close, false, 'Non-boolean clear_cache_on_close must normalise to false');
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }

        console.log('✓ Config schema, validation, and normalisation verified for clear_cache_on_close');
    }

    // 2. Preferences UI template, stylesheet, and controller wiring
    {
        const prefHtml = fs.readFileSync(path.join(rootDir, 'templates/preferences.html'), 'utf8');
        assert(prefHtml.includes('id="setting-clear-cache-on-close"'), 'Preferences template must define #setting-clear-cache-on-close');
        assert(prefHtml.includes('class="cache-warning-callout"'), 'Preferences template must include .cache-warning-callout');
        assert(prefHtml.includes('Performance Advisory:'), 'Callout must explain startup CPU and load-time impact');

        const prefCss = fs.readFileSync(path.join(rootDir, 'styles/overlays/preferences.css'), 'utf8');
        assert(prefCss.includes('.cache-warning-callout'), 'preferences.css must style .cache-warning-callout');
        assert(prefCss.includes('body.light-mode .cache-warning-callout'), 'preferences.css must style .cache-warning-callout in light mode');

        const prefJs = fs.readFileSync(path.join(rootDir, 'modules/overlays/preferences.js'), 'utf8');
        const prefLineCount = prefJs.trimEnd().split('\n').length;
        assert(prefLineCount < 950, `modules/overlays/preferences.js must remain under 950 lines (currently ${prefLineCount})`);
        assert(prefJs.includes("setCheckboxState('setting-clear-cache-on-close'"), 'preferences.js must restore setting-clear-cache-on-close state');
        assert(prefJs.includes("bindPartialSetting('setting-clear-cache-on-close', 'clear_cache_on_close'"), 'preferences.js must persist clear_cache_on_close changes');

        console.log('✓ Preferences UI toggle, advisory callout, styles, and controller wiring verified');
    }

    // 3. Main process cache inspection, purge IPC, and before-quit shutdown hook
    {
        const systemIpc = require('../main/systemIpc.js');
        assert.equal(typeof systemIpc.getWorkspaceCacheSizes, 'function');
        assert.equal(typeof systemIpc.purgeWorkspaceCache, 'function');
        assert.equal(typeof systemIpc.purgeAllWorkspaceCaches, 'function');
        assert.equal(typeof systemIpc.handleBeforeQuitCachePurge, 'function');

        const makeMockSession = ({ bytes = 0, persistent = true, partition = '', stallClear = false } = {}) => {
            let currentBytes = bytes;
            const calls = { clearCache: 0, clearStorageData: [] };
            return {
                calls,
                partition,
                isPersistent: () => persistent,
                getCacheSize: async () => currentBytes,
                clearCache: async () => {
                    if (stallClear) {
                        await new Promise((resolve) => setTimeout(resolve, 200));
                    }
                    calls.clearCache++;
                    currentBytes = 0;
                },
                clearStorageData: async (opts) => {
                    calls.clearStorageData.push(opts);
                }
            };
        };

        const workSes = makeMockSession({ bytes: 50 * 1024 * 1024, partition: 'persist:work' });
        const personalSes = makeMockSession({ bytes: 20 * 1024 * 1024, partition: 'persist:personal' });
        const privateSes = makeMockSession({ bytes: 999999, persistent: false, partition: 'MisePrivateProfile' });

        const getSessionForContext = ({ workspace }) => {
            const key = String(workspace || '').trim().toLowerCase();
            if (key === 'private') return privateSes;
            if (key === 'personal') return personalSes;
            return workSes;
        };

        // Deduplicates shared sessions for totalBytes and zeroes Private
        const sizesRes = await systemIpc.getWorkspaceCacheSizes(['Work', 'Work Duplicate', 'Personal', 'Private', ''], getSessionForContext);
        assert.equal(sizesRes.workspaces['Work'], 50 * 1024 * 1024);
        assert.equal(sizesRes.workspaces['Work Duplicate'], 50 * 1024 * 1024);
        assert.equal(sizesRes.workspaces['Personal'], 20 * 1024 * 1024);
        assert.equal(sizesRes.workspaces['Private'], 0, 'Volatile private session must report 0 bytes');
        assert.equal(sizesRes.totalBytes, 70 * 1024 * 1024, 'totalBytes must deduplicate shared session instances');

        // Purge single workspace clears HTTP/shader/cachestorage without touching cookies
        const purgeRes = await systemIpc.purgeWorkspaceCache('Work', getSessionForContext);
        assert.equal(purgeRes.success, true);
        assert.equal(purgeRes.workspace, 'Work');
        assert.equal(purgeRes.reclaimedBytes, 50 * 1024 * 1024);
        assert.equal(workSes.calls.clearCache, 1);
        assert.deepEqual(workSes.calls.clearStorageData, [{ storages: ['cachestorage', 'shadercache'] }]);

        const badPurge = await systemIpc.purgeWorkspaceCache('', getSessionForContext);
        assert.equal(badPurge.success, false);

        // Verify IPC registration
        const registeredHandlers = {};
        const fakeIpcMain = {
            handle: (ch, fn) => { registeredHandlers[ch] = fn; },
            on: () => {}
        };
        systemIpc.registerSystemIpc(fakeIpcMain, { getSessionForContext });
        assert.equal(typeof registeredHandlers['get-workspace-cache-sizes'], 'function');
        assert.equal(typeof registeredHandlers['purge-workspace-cache'], 'function');
        const ipcInvalidPurge = await registeredHandlers['purge-workspace-cache'](null, ['bad']);
        assert.equal(ipcInvalidPurge.success, false);

        // Verify before-quit purge hook when disabled vs enabled
        systemIpc.resetQuitCachePurgeState();
        let prevented = 0;
        let quitCalls = 0;
        const fakeEvent = { preventDefault: () => { prevented++; } };
        const fakeApp = { quit: () => { quitCalls++; } };

        const skipped = systemIpc.handleBeforeQuitCachePurge(fakeEvent, {
            config: { loadBrowserConfig: () => ({ clear_cache_on_close: false }) },
            activeSessions: new Set([workSes, personalSes, privateSes]),
            getSessionForContext,
            readCurrentSession: () => ({ workspaces: { Work: [], Personal: [], Private: [] } }),
            app: fakeApp
        });
        assert.equal(skipped, false, 'Must skip cache purge when clear_cache_on_close is false');
        assert.equal(prevented, 0);

        const activeWork = makeMockSession({ bytes: 1024, partition: 'persist:work' });
        const activePrivate = makeMockSession({ bytes: 1024, persistent: false, partition: 'MisePrivateProfile' });
        const started = systemIpc.handleBeforeQuitCachePurge(fakeEvent, {
            config: { loadBrowserConfig: () => ({ clear_cache_on_close: true }) },
            activeSessions: new Set([activeWork, activePrivate]),
            getSessionForContext: ({ workspace }) => (workspace === 'Personal' ? personalSes : activeWork),
            readCurrentSession: () => ({ workspaces: { Work: [], Personal: [] } }),
            app: fakeApp,
            timeoutMs: 500
        });
        assert.equal(started, true, 'Must defer quit when clear_cache_on_close is true');
        assert.equal(prevented, 1, 'Must call event.preventDefault()');

        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(activeWork.calls.clearCache, 1, 'Active persistent session must be cleared once');
        assert.equal(personalSes.calls.clearCache, 1, 'Configured workspace session must be cleared once');
        assert.equal(activePrivate.calls.clearCache, 0, 'Volatile private session must be skipped on quit');
        assert.equal(quitCalls, 1, 'Must invoke app.quit() after async cache purge completes');

        // Second pass after completion must allow quit cleanly without looping
        const secondPass = systemIpc.handleBeforeQuitCachePurge(fakeEvent, {
            config: { loadBrowserConfig: () => ({ clear_cache_on_close: true }) },
            app: fakeApp
        });
        assert.equal(secondPass, false, 'Completed purge must not re-intercept final quit');

        // Bounded timeout guard when a session stalls
        systemIpc.resetQuitCachePurgeState();
        const stalledSes = makeMockSession({ bytes: 1024, partition: 'persist:stalled', stallClear: true });
        let timedOutQuitCalls = 0;
        systemIpc.handleBeforeQuitCachePurge({ preventDefault: () => {} }, {
            config: { loadBrowserConfig: () => ({ clear_cache_on_close: true }) },
            activeSessions: new Set([stalledSes]),
            app: { quit: () => { timedOutQuitCalls++; } },
            timeoutMs: 25
        });
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.equal(timedOutQuitCalls, 1, 'Timeout guard must call app.quit() even if cache clear stalls');
        systemIpc.resetQuitCachePurgeState();

        // Preload & main.js wiring checks
        const preloadSrc = fs.readFileSync(path.join(rootDir, 'preload.js'), 'utf8');
        assert(preloadSrc.includes("getWorkspaceCacheSizes: (workspaces) => ipcRenderer.invoke('get-workspace-cache-sizes', workspaces)"));
        assert(preloadSrc.includes("purgeWorkspaceCache: (workspace) => ipcRenderer.invoke('purge-workspace-cache', { workspace })"));

        const mainSrc = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
        assert(mainSrc.includes('getSessionForContext,'), 'main.js must pass getSessionForContext to registerSystemIpc');
        assert(mainSrc.includes('readCurrentSession'), 'main.js must pass readCurrentSession to registerSystemIpc');
        assert(mainSrc.includes('systemIpc.handleBeforeQuitCachePurge(event,'), 'main.js must invoke handleBeforeQuitCachePurge in before-quit');

        console.log('✓ Workspace cache inspection, purge IPC, and graceful quit hook verified');
    }

    // 4. Task Manager template, stylesheet, and controller storage inspector tests
    {
        const tmHtml = fs.readFileSync(path.join(rootDir, 'templates/task-manager.html'), 'utf8');
        for (const id of [
            'TaskManagerTotalCache',
            'TaskManagerStorageSection',
            'TaskManagerStorageToggleBtn',
            'TaskManagerStorageSummary',
            'TaskManagerStorageList'
        ]) {
            assert(tmHtml.includes(`id="${id}"`), `templates/task-manager.html must define #${id}`);
        }
        assert(tmHtml.includes('<kbd>s</kbd> Storage'), 'Task Manager footer must advertise s shortcut');

        const tmCss = fs.readFileSync(path.join(rootDir, 'styles/overlays/taskManager.css'), 'utf8');
        assert(tmCss.includes('grid-template-columns: repeat(6, minmax(0, 1fr))'), 'taskManager.css must use a 6-column totals grid');
        assert(tmCss.includes('body.light-mode .task-manager-storage-section'), 'taskManager.css must provide light mode storage styles');
        const storageSectionRule = tmCss.match(/\.task-manager-storage-section\s*\{[\s\S]*?\}/);
        assert(storageSectionRule && storageSectionRule[0].includes('flex-shrink: 0;'), '.task-manager-storage-section must set flex-shrink: 0 to prevent vertical flex clipping');

        class MockClassList {
            constructor() { this.set = new Set(); }
            add(c) { this.set.add(c); }
            remove(c) { this.set.delete(c); }
            contains(c) { return this.set.has(c); }
            toggle(c, force) {
                if (force === undefined) {
                    if (this.set.has(c)) this.set.delete(c);
                    else this.set.add(c);
                } else if (force) this.set.add(c);
                else this.set.delete(c);
            }
        }

        class MockEl {
            constructor(id = '', tagName = 'div') {
                this.id = id;
                this.tagName = tagName.toUpperCase();
                this.style = { display: id === 'TaskManagerOverlay' ? 'none' : '' };
                this.classList = new MockClassList();
                if (id === 'TaskManagerStorageSection') this.classList.add('collapsed');
                this.innerHTML = '';
                this.textContent = '';
                this.title = '';
                this.scrollTop = 0;
                this.disabled = false;
                this.dataset = {};
                this.attrs = {};
                this.children = [];
                this._listeners = {};
            }
            appendChild(child) {
                this.children.push(child);
                if (child && child.id) elements[child.id] = child;
                return child;
            }
            addEventListener(type, fn) {
                if (!this._listeners[type]) this._listeners[type] = [];
                this._listeners[type].push(fn);
            }
            dispatchEvent(evt) {
                (this._listeners[evt.type] || []).forEach((fn) => fn(evt));
            }
            focus() { global.document.activeElement = this; }
            setAttribute(k, v) { this.attrs[k] = String(v); }
            getAttribute(k) { return this.attrs[k] ?? null; }
            querySelector(sel) {
                if (sel.startsWith('#')) return elements[sel.slice(1)] || null;
                return null;
            }
            querySelectorAll() { return []; }
        }

        const elements = {
            TaskManagerOverlay: new MockEl('TaskManagerOverlay', 'div'),
            TaskManagerTotalPss: new MockEl('TaskManagerTotalPss', 'span'),
            TaskManagerTotalRss: new MockEl('TaskManagerTotalRss', 'span'),
            TaskManagerTotalUss: new MockEl('TaskManagerTotalUss', 'span'),
            TaskManagerTotalCpu: new MockEl('TaskManagerTotalCpu', 'span'),
            TaskManagerProcessCount: new MockEl('TaskManagerProcessCount', 'span'),
            TaskManagerTotalCache: new MockEl('TaskManagerTotalCache', 'span'),
            TaskManagerStorageSection: new MockEl('TaskManagerStorageSection', 'div'),
            TaskManagerStorageToggleBtn: new MockEl('TaskManagerStorageToggleBtn', 'button'),
            TaskManagerStorageSummary: new MockEl('TaskManagerStorageSummary', 'span'),
            TaskManagerStorageList: new MockEl('TaskManagerStorageList', 'div'),
            TaskManagerHibernateAllBtn: new MockEl('TaskManagerHibernateAllBtn', 'button'),
            TaskManagerRefreshBtn: new MockEl('TaskManagerRefreshBtn', 'button'),
            CloseTaskManagerBtn: new MockEl('CloseTaskManagerBtn', 'button'),
            TaskManagerTabList: new MockEl('TaskManagerTabList', 'div'),
            TaskManagerEmptyState: new MockEl('TaskManagerEmptyState', 'div'),
            TabList: new MockEl('TabList', 'ul'),
            StatusBarUrl: new MockEl('StatusBarUrl', 'span')
        };

        let storageHtmlWrites = 0;
        let rawStorageHtml = '';
        Object.defineProperty(elements.TaskManagerStorageList, 'innerHTML', {
            get: () => rawStorageHtml,
            set: (val) => {
                storageHtmlWrites++;
                rawStorageHtml = String(val || '');
            }
        });

        global.document = {
            readyState: 'complete',
            activeElement: null,
            body: new MockEl('body', 'body'),
            getElementById: (id) => elements[id] || null,
            querySelector: (sel) => (sel.startsWith('#') ? elements[sel.slice(1)] || null : null),
            querySelectorAll: () => [],
            createElement: (tag) => new MockEl('', tag),
            addEventListener: () => {},
            removeEventListener: () => {}
        };

        let cacheFetchCount = 0;
        let cookieFetchCount = 0;
        let purgedWorkspaces = [];
        let mockCacheData = {
            totalBytes: 15 * 1024 * 1024,
            workspaces: {
                'Work<script>': 10 * 1024 * 1024,
                Personal: 5 * 1024 * 1024,
                Private: 0
            }
        };
        let mockCookieCounts = { 'Work<script>': 12, Personal: 4, Private: 0 };

        global.window = {
            miseAllowWebviewFocus: false,
            addEventListener: () => {},
            removeEventListener: () => {},
            miseAPI: {
                getTaskManagerMetrics: async () => ({
                    totals: { pssMB: 100, rssMB: 150, ussMB: 80, cpuPercent: 2.5, cpuCount: 4, processCount: 2 },
                    processes: [],
                    webContentsMap: {}
                }),
                getWorkspaceCacheSizes: async () => {
                    cacheFetchCount++;
                    return mockCacheData;
                },
                getWorkspaceCookieCounts: async () => {
                    cookieFetchCount++;
                    return mockCookieCounts;
                },
                purgeWorkspaceCache: async (ws) => {
                    purgedWorkspaces.push(ws);
                    mockCacheData = {
                        totalBytes: 5 * 1024 * 1024,
                        workspaces: { ...mockCacheData.workspaces, [ws]: 0 }
                    };
                    return { success: true, workspace: ws, reclaimedBytes: 10 * 1024 * 1024 };
                }
            }
        };

        const { state } = await import('../modules/state.js');
        const tm = await import('../modules/overlays/taskManager.js');
        tm.resetTaskManagerState();

        assert.equal(tm.formatCacheBytes(0), '0 B');
        assert.equal(tm.formatCacheBytes(512), '512 B');
        assert.equal(tm.formatCacheBytes(1536), '1.5 KB');
        assert.equal(tm.formatCacheBytes(15 * 1024 * 1024), '15.0 MB');
        assert.equal(tm.formatCacheBytes(2.5 * 1024 * 1024 * 1024), '2.50 GB');

        state.sessionState = {
            current_workspace: 'Work<script>',
            workspaces: {
                'Work<script>': ['https://example.com'],
                Personal: ['https://archlinux.org'],
                Private: ['https://duckduckgo.com']
            },
            active_tabs: { 'Work<script>': 0, Personal: 0, Private: 0 },
            workspace_visuals: {
                'Work<script>': { color: '#7aa2f7', glyph: 'W' },
                Personal: { color: '#9ece6a', glyph: 'P' }
            }
        };
        state.activeViewsCache = { 'Work<script>': [null], Personal: [null], Private: [null] };
        state.activeTitlesCache = { 'Work<script>': ['Example'], Personal: ['Arch'], Private: ['DDG'] };
        state.tabSleepStates = { 'Work<script>': [null], Personal: [null], Private: [null] };
        state.tabPinned = { 'Work<script>': [false], Personal: [false], Private: [false] };
        state.tabMediaAudible = { 'Work<script>': [false], Personal: [false], Private: [false] };

        tm.setupTaskManagerListeners(elements.TaskManagerOverlay);
        tm.openTaskManagerOverlay();
        await new Promise((resolve) => setTimeout(resolve, 25));

        assert.equal(cacheFetchCount, 1, 'Opening Task Manager must fetch workspace cache sizes once');
        assert.equal(cookieFetchCount, 1, 'Opening Task Manager must fetch workspace cookie counts once');
        assert.equal(elements.TaskManagerTotalCache.textContent, '15.0 MB');
        assert.equal(elements.TaskManagerStorageSummary.textContent, '3 workspaces · 15.0 MB');
        assert(!rawStorageHtml.includes('<script>'), 'Workspace names must be XSS-escaped in storage rows');
        assert(rawStorageHtml.includes('Work&lt;script&gt;'));
        assert(rawStorageHtml.includes('12 cookies'));
        assert(rawStorageHtml.includes('In-memory'));

        // TTL throttling: polling within 15 seconds must reuse cached storage metrics
        const writesAfterOpen = storageHtmlWrites;
        await tm.refreshWorkspaceStorageMetrics({ force: false, now: Date.now() + 2000 });
        assert.equal(cacheFetchCount, 1, 'Polling within 15-second TTL must not re-query cache sizes');
        assert.equal(storageHtmlWrites, writesAfterOpen, 'Unchanged storage values must not rewrite innerHTML');

        // 's' shortcut toggles collapsible drawer
        assert.equal(elements.TaskManagerStorageSection.classList.contains('collapsed'), true);
        elements.TaskManagerOverlay.dispatchEvent({
            type: 'keydown',
            key: 's',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            preventDefault: () => {},
            stopPropagation: () => {}
        });
        assert.equal(elements.TaskManagerStorageSection.classList.contains('collapsed'), false, 's key must expand storage drawer');
        assert.equal(elements.TaskManagerStorageToggleBtn.getAttribute('aria-expanded'), 'true');

        // 'r' shortcut forces fresh storage query
        elements.TaskManagerOverlay.dispatchEvent({
            type: 'keydown',
            key: 'r',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            preventDefault: () => {},
            stopPropagation: () => {}
        });
        await new Promise((resolve) => setTimeout(resolve, 25));
        assert.equal(cacheFetchCount, 2, 'Manual refresh (r) must bypass 15-second TTL');

        // Purging a workspace updates cache total and triggers toast/status feedback
        elements.TaskManagerStorageList.dispatchEvent({
            type: 'click',
            target: {
                closest: (sel) => sel === '[data-storage-action="purge"]'
                    ? { disabled: false, dataset: { workspace: 'Work<script>' } }
                    : null
            }
        });
        await new Promise((resolve) => setTimeout(resolve, 25));
        assert.deepEqual(purgedWorkspaces, ['Work<script>']);
        assert.equal(elements.TaskManagerTotalCache.textContent, '5.0 MB');
        assert.equal(cacheFetchCount, 3, 'Successful purge must force refresh cache metrics');

        const toastEl = global.document.body.children.find((el) => el.id === 'MiseToastNotification') || elements.MiseToastNotification;
        assert(toastEl && toastEl.innerHTML.includes('Purged cache for Work&lt;script&gt;'), 'Purge must display toast notification feedback');
        if (toastEl && toastEl._timer) clearTimeout(toastEl._timer);

        tm.resetTaskManagerState();
        console.log('✓ Task Manager storage inspector UI, 15s TTL, keyboard toggle, and purge flow verified');
    }

    // 5. Strict line budgets and zero double dashes across modified files
    {
        const budgets = [
            ['main.js', 550],
            ['renderer.js', 250],
            ['index.html', 260],
            ['modules/overlays/preferences.js', 950]
        ];
        for (const [rel, limit] of budgets) {
            const count = fs.readFileSync(path.join(rootDir, rel), 'utf8').trimEnd().split('\n').length;
            assert(count < limit, `${rel} must remain strictly under ${limit} lines (currently ${count})`);
        }

        const filesToCheck = [
            'plans/WORKSPACE_CACHE_AND_TASK_MANAGER_PLAN.md',
            'main/config.js',
            'main/systemIpc.js',
            'preload.js',
            'main.js',
            'templates/preferences.html',
            'templates/task-manager.html',
            'modules/overlays/preferences.js',
            'modules/overlays/taskManager.js',
            'tests/workspace-cache-and-task-manager.test.js'
        ];
        const doubleDash = '-'.repeat(2);
        for (const rel of filesToCheck) {
            let targetPath = path.join(rootDir, rel);
            if (!fs.existsSync(targetPath) && rel.startsWith('plans/') && rel.endsWith('.md')) {
                const altPath = rel.endsWith('-done.md')
                    ? targetPath.replace(/-done\.md$/, '.md')
                    : targetPath.replace(/\.md$/, '-done.md');
                if (fs.existsSync(altPath)) targetPath = altPath;
            }
            const content = fs.readFileSync(targetPath, 'utf8');
            assert(!content.includes('\u2014'), `${rel} must not contain em-dashes`);
            const lines = content.split('\n');
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                if (rel.endsWith('.md') || rel.endsWith('.html')) {
                    if (line.includes('<!--') && (line.includes('-->') || line.includes('--!>'))) continue;
                    if (line.includes('---')) continue;
                    const sanitizedLine = line.replace(/var\(--[a-zA-Z0-9_-]+/g, '');
                    assert(!sanitizedLine.includes(doubleDash), `${rel}:${i + 1} must not contain double dashes`);
                } else if (/^\s*\/\//.test(line)) {
                    assert(!line.includes(doubleDash), `${rel}:${i + 1} comment must not contain double dashes`);
                }
            }
        }

        console.log('✓ Strict line budgets and zero double-dash style rules verified');
    }

    console.log('All Mise workspace cache & Task Manager storage inspector tests passed successfully!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
