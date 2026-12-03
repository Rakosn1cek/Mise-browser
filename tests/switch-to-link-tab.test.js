// tests/switch-to-link-tab.test.js
// Regression tests for the "Switch to tabs opened from links" preference and background tab spawning

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const REPO_ROOT = path.resolve(__dirname, '..');

console.log('Running Mise switch-to-link-tab regression tests...');

// 1. Config schema, normalisation, and validation
{
    const config = require('../main/config');
    assert.strictEqual(config.DEFAULT_CONFIG.switch_to_link_tab, true, 'switch_to_link_tab must default to true');

    const { clean, rejected } = config.validateConfigPatch({ switch_to_link_tab: false });
    assert.deepStrictEqual(clean, { switch_to_link_tab: false });
    assert.deepStrictEqual(rejected, []);

    const invalid = config.validateConfigPatch({ switch_to_link_tab: 'false' });
    assert.deepStrictEqual(invalid.clean, {});
    assert.deepStrictEqual(invalid.rejected, ['switch_to_link_tab']);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-link-tab-cfg-'));
    try {
        const cfgPath = path.join(tmpDir, 'config.json');
        fs.writeFileSync(cfgPath, JSON.stringify({ switch_to_link_tab: false }));
        const loadedFalse = config.loadBrowserConfig(tmpDir, cfgPath);
        assert.strictEqual(loadedFalse.switch_to_link_tab, false, 'Explicit false must be preserved');

        fs.writeFileSync(cfgPath, JSON.stringify({ switch_to_link_tab: 'invalid' }));
        const loadedInvalid = config.loadBrowserConfig(tmpDir, cfgPath);
        assert.strictEqual(loadedInvalid.switch_to_link_tab, true, 'Non-boolean value must fall back to true');

        fs.writeFileSync(cfgPath, JSON.stringify({}));
        const loadedMissing = config.loadBrowserConfig(tmpDir, cfgPath);
        assert.strictEqual(loadedMissing.switch_to_link_tab, true, 'Missing key must default to true');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    console.log('✓ main/config.js default, normalisation, and validation verified');
}

// 2. main/webContentsPolicy.js setWindowOpenHandler routing
{
    const policyPath = path.join(REPO_ROOT, 'main/webContentsPolicy.js');
    delete require.cache[policyPath];
    const originalLoad = Module._load;

    const sentMessages = [];
    const attachedListeners = [];
    const createdListeners = [];
    const sessionCache = new Map();
    const getMockSession = (part) => {
        if (!sessionCache.has(part)) sessionCache.set(part, { partition: part });
        return sessionCache.get(part);
    };

    const mockElectron = {
        session: { fromPartition: getMockSession },
        app: {
            on(ev, cb) {
                if (ev === 'web-contents-created') createdListeners.push(cb);
            }
        }
    };

    Module._load = function (request) {
        if (request === 'electron') return mockElectron;
        return originalLoad.apply(this, arguments);
    };

    let policy;
    try {
        policy = require(policyPath);
    } finally {
        Module._load = originalLoad;
    }

    let switchPref = true;
    const mockMainWin = {
        webContents: {
            on(ev, cb) { attachedListeners.push({ ev, cb }); },
            send(...args) { sentMessages.push(args); }
        }
    };

    policy.attachWebviewSecurityGuards(mockMainWin.webContents, {});
    policy.setupWebContentsPolicy(mockElectron.app, {
        getMainWindow: () => mockMainWin,
        shouldSwitchToLinkTab: () => switchPref
    });

    const willAttach = attachedListeners.find(l => l.ev === 'will-attach-webview');
    assert.ok(willAttach);
    willAttach.cb({ preventDefault() {} }, { partition: 'persist:work' }, { src: 'https://work.example' });

    function spawnMockWebview(partitionName, url) {
        let openHandler = null;
        const wc = {
            session: getMockSession(partitionName),
            getType: () => 'webview',
            setMaxListeners() {},
            on() {},
            getURL: () => url,
            getTitle: () => 'Test',
            setWindowOpenHandler(fn) { openHandler = fn; }
        };
        createdListeners.forEach(cb => cb({}, wc));
        return openHandler;
    }

    const workHandler = spawnMockWebview('persist:work', 'https://work.example');
    const privHandler = spawnMockWebview('MisePrivateProfile', 'https://priv.example');

    switchPref = true;
    sentMessages.length = 0;
    workHandler({ url: 'https://docs.example/page' });
    assert.deepStrictEqual(sentMessages[0], ['master-shortcut', 'spawn-tab-with-url', 'https://docs.example/page', 'persist:work']);

    switchPref = false;
    sentMessages.length = 0;
    workHandler({ url: 'https://docs.example/bg' });
    assert.deepStrictEqual(sentMessages[0], ['master-shortcut', 'spawn-tab-with-url-bg', 'https://docs.example/bg', 'persist:work']);

    sentMessages.length = 0;
    privHandler({ url: 'https://priv.example/next' });
    assert.deepStrictEqual(sentMessages[0], ['master-shortcut', 'spawn-tab-with-url-bg', 'https://priv.example/next', 'MisePrivateProfile']);

    console.log('✓ main/webContentsPolicy.js setWindowOpenHandler background routing verified');
}

// 3. main/contextMenus.js Open Link / Image in New Tab routing
{
    const ctxMenuPath = path.join(REPO_ROOT, 'main/contextMenus.js');
    delete require.cache[ctxMenuPath];
    const originalLoad = Module._load;

    const sentMessages = [];
    const mockWin = {
        isDestroyed: () => false,
        webContents: {
            send(...args) { sentMessages.push(args); }
        }
    };

    class MockMenuItem {
        constructor(opts) { Object.assign(this, opts); }
    }
    class MockMenu {
        constructor() { this.items = []; }
        append(item) { this.items.push(item); }
        popup() {}
    }

    Module._load = function (request) {
        if (request === 'electron') {
            return {
                Menu: MockMenu,
                MenuItem: MockMenuItem,
                shell: { openExternal: async () => {}, openPath: async () => '' },
                clipboard: { writeText: () => {} },
                app: { getPath: () => os.tmpdir() }
            };
        }
        return originalLoad.apply(this, arguments);
    };

    let contextMenus;
    try {
        contextMenus = require(ctxMenuPath);
    } finally {
        Module._load = originalLoad;
    }

    const mockWc = {
        getURL: () => 'https://example.com',
        getTitle: () => 'Example'
    };

    let currentCfg = { switch_to_link_tab: false };
    const menuBg = contextMenus.buildWebviewContextMenu(
        { linkURL: 'https://example.com/article', mediaType: 'image', srcURL: 'https://example.com/pic.png' },
        mockWc,
        { getMainWindow: () => mockWin, loadConfig: () => currentCfg }
    );

    const openLinkBg = menuBg.items.find(i => i.label === 'Open Link in New Tab');
    const openImageBg = menuBg.items.find(i => i.label === 'Open Image in New Tab');
    assert.ok(openLinkBg && openImageBg, 'Expected Open Link and Open Image menu items');

    sentMessages.length = 0;
    openLinkBg.click();
    openImageBg.click();
    assert.deepStrictEqual(sentMessages[0], ['master-shortcut', 'spawn-tab-with-url-bg', 'https://example.com/article']);
    assert.deepStrictEqual(sentMessages[1], ['master-shortcut', 'spawn-tab-with-url-bg', 'https://example.com/pic.png']);

    currentCfg = { switch_to_link_tab: true };
    sentMessages.length = 0;
    openLinkBg.click();
    assert.deepStrictEqual(sentMessages[0], ['master-shortcut', 'spawn-tab-with-url', 'https://example.com/article']);

    console.log('✓ main/contextMenus.js Open Link / Image in New Tab routing verified');
}

// 4. modules/webview/tabOperations.js spawnBackgroundTabWithUrl behaviour
{
    const tabOpsSrc = fs.readFileSync(path.join(REPO_ROOT, 'modules/webview/tabOperations.js'), 'utf8');
    const fnStart = tabOpsSrc.indexOf('export function spawnBackgroundTabWithUrl(');
    assert.ok(fnStart !== -1, 'spawnBackgroundTabWithUrl must be exported from tabOperations.js');

    const fnBody = tabOpsSrc.slice(fnStart, tabOpsSrc.indexOf('export function removeTabMetadata(', fnStart)).replace('export function ', 'function ');

    const events = [];
    const mockState = {
        sessionState: {
            current_workspace: 'Workspace 1',
            workspaces: {
                'Workspace 1': ['https://first.example', 'https://second.example'],
                'Private': []
            },
            active_tabs: { 'Workspace 1': 0 }
        },
        tabSleepStates: {},
        tabActivityTimestamps: {},
        tabMediaAudible: {},
        tabPinned: {}
    };

    const selectedLi = { className: 'tab-item selected' };
    const tabLis = [{ className: 'tab-item' }, selectedLi];

    const context = {
        state: mockState,
        getWorkspacePartition: (ws) => (ws === 'Private' ? 'MisePrivateProfile' : `persist:${ws}`),
        renderWorkspaceUI: (idx) => events.push(['render', idx]),
        setTargetUrl: (msg, ms) => events.push(['status', msg, ms]),
        window: { miseAPI: { saveSession: (s) => events.push(['save', s.current_workspace]) } },
        document: {
            querySelectorAll: (sel) => (sel === '#TabList li' ? tabLis : []),
            querySelector: (sel) => (sel === '#TabList li.selected' ? selectedLi : null)
        },
        Date,
        Math,
        Array,
        Object
    };

    vm.createContext(context);
    vm.runInContext(fnBody, context);

    // Same-workspace background spawn preserves selected index 1 and notifies after render
    context.spawnBackgroundTabWithUrl('https://third.example');
    assert.deepStrictEqual(mockState.sessionState.workspaces['Workspace 1'], [
        'https://first.example',
        'https://second.example',
        'https://third.example'
    ]);
    assert.strictEqual(mockState.sessionState.current_workspace, 'Workspace 1');
    assert.deepStrictEqual(events, [
        ['save', 'Workspace 1'],
        ['render', 1],
        ['status', 'Opened in background tab', 2000]
    ]);

    // Cross-partition background spawn appends to Private without switching current_workspace
    events.length = 0;
    context.spawnBackgroundTabWithUrl('https://priv.example', 'MisePrivateProfile');
    assert.deepStrictEqual(mockState.sessionState.workspaces['Private'], ['https://priv.example']);
    assert.strictEqual(mockState.sessionState.current_workspace, 'Workspace 1');
    assert.deepStrictEqual(events, [
        ['save', 'Workspace 1'],
        ['status', 'Opened in background tab', 2000]
    ]);

    console.log('✓ modules/webview/tabOperations.js spawnBackgroundTabWithUrl behaviour verified');
}

// 5. Static wiring, strict line budgets, and zero double dashes
{
    const prefHtml = fs.readFileSync(path.join(REPO_ROOT, 'templates/preferences.html'), 'utf8');
    const prefJs = fs.readFileSync(path.join(REPO_ROOT, 'modules/overlays/preferences.js'), 'utf8');
    const factoryJs = fs.readFileSync(path.join(REPO_ROOT, 'modules/webview/factory.js'), 'utf8');
    const browserInitJs = fs.readFileSync(path.join(REPO_ROOT, 'modules/renderer/browserInit.js'), 'utf8');
    const stateJs = fs.readFileSync(path.join(REPO_ROOT, 'modules/state.js'), 'utf8');
    const rendererJs = fs.readFileSync(path.join(REPO_ROOT, 'renderer.js'), 'utf8');
    const mainJs = fs.readFileSync(path.join(REPO_ROOT, 'main.js'), 'utf8');
    const webviewJs = fs.readFileSync(path.join(REPO_ROOT, 'modules/webview.js'), 'utf8');
    const configDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs/reference/configuration.md'), 'utf8');

    assert(prefHtml.includes('id="setting-switch-to-link-tab-toggle"'), 'preferences.html must define toggle');
    assert(prefJs.includes("bindPartialSetting('setting-switch-to-link-tab-toggle', 'switch_to_link_tab'"), 'preferences.js must bind toggle');
    assert(prefJs.includes('state.switchToLinkTab'), 'preferences.js must sync state.switchToLinkTab');
    assert(factoryJs.includes('spawnBackgroundTabWithUrl'), 'factory.js must use spawnBackgroundTabWithUrl');
    assert(factoryJs.includes('state.switchToLinkTab === false'), 'factory.js new-window must check state.switchToLinkTab');
    assert(browserInitJs.includes('state.switchToLinkTab = cfg.switch_to_link_tab !== false;'), 'browserInit.js must hydrate state.switchToLinkTab');
    assert(stateJs.includes('switchToLinkTab: true'), 'state.js must default switchToLinkTab to true');
    assert(rendererJs.includes("case 'spawn-tab-with-url-bg': spawnBackgroundTabWithUrl(args[0], args[1]); break;"), 'renderer.js must handle spawn-tab-with-url-bg');
    assert(mainJs.includes('shouldSwitchToLinkTab:'), 'main.js must wire shouldSwitchToLinkTab');
    assert(webviewJs.includes('spawnBackgroundTabWithUrl'), 'webview.js must re-export spawnBackgroundTabWithUrl');
    assert(configDoc.includes('`switch_to_link_tab`'), 'configuration.md must document switch_to_link_tab');

    const budgets = [
        ['main.js', 550],
        ['renderer.js', 250],
        ['index.html', 260],
        ['modules/overlays/preferences.js', 950],
        ['modules/webview.js', 80]
    ];
    for (const [rel, maxLines] of budgets) {
        const lineCount = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').trimEnd().split('\n').length;
        assert(lineCount < maxLines, `${rel} must remain under ${maxLines} lines (currently ${lineCount})`);
    }

    let planPath = path.join(REPO_ROOT, 'plans/SWITCH_TO_LINK_TAB_PREFERENCE_PLAN.md');
    if (!fs.existsSync(planPath)) {
        const donePlanPath = planPath.replace(/\.md$/, '-done.md');
        if (fs.existsSync(donePlanPath)) planPath = donePlanPath;
    }
    const planDoc = fs.readFileSync(planPath, 'utf8');
    assert(!planDoc.includes('—') && !planDoc.includes(' -- '), 'Plan doc must not contain double dashes or em-dashes');
    assert(!configDoc.includes('—'), 'configuration.md must not contain em-dashes');

    console.log('✓ Static wiring, line budgets, and style rules verified');
}

console.log('All Mise switch-to-link-tab regression tests passed!');
