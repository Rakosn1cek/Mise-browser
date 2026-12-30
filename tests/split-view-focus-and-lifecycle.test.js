// tests/split-view-focus-and-lifecycle.test.js
// Regression tests for dual-split pane focus shifting, tab removal in split, exit teardown, and IPC validation

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

console.log('Running Mise split view focus and lifecycle regression tests...');

function createMockElement(tagName = 'div') {
    const el = {
        tagName: tagName.toUpperCase(),
        id: '',
        className: '',
        innerHTML: '',
        textContent: '',
        title: '',
        style: {},
        dataset: {},
        children: [],
        attributes: {},
        listeners: {},
        classList: {
            _set: new Set(),
            add(...cls) { cls.forEach(c => this._set.add(c)); },
            remove(...cls) { cls.forEach(c => this._set.delete(c)); },
            toggle(c, force) {
                if (force === undefined) {
                    if (this._set.has(c)) this._set.delete(c);
                    else this._set.add(c);
                } else if (force) {
                    this._set.add(c);
                } else {
                    this._set.delete(c);
                }
            },
            contains(c) { return this._set.has(c); }
        },
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return this.attributes[k] ?? null; },
        appendChild(child) {
            this.children.push(child);
            return child;
        },
        removeChild(child) {
            const i = this.children.indexOf(child);
            if (i !== -1) this.children.splice(i, 1);
        },
        remove() {
            this._removed = true;
        },
        addEventListener(type, fn) {
            if (!this.listeners[type]) this.listeners[type] = [];
            this.listeners[type].push(fn);
        },
        dispatchEvent(evt) {
            const list = this.listeners[evt.type] || [];
            for (const fn of list) fn(evt);
        },
        querySelector(sel) {
            if (sel === '.split-tab-badge') {
                return this.children.find(c => c.className && c.className.includes('split-tab-badge')) || null;
            }
            if (sel === '.tab-favicon-wrapper') {
                return this.children.find(c => c.className && c.className.includes('tab-favicon-wrapper')) || null;
            }
            return null;
        },
        querySelectorAll(sel) {
            if (sel === 'webview') {
                return this.children.filter(c => c.tagName === 'WEBVIEW');
            }
            return [];
        },
        closest() { return null; },
        contains(target) {
            if (target === this) return true;
            return this.children.some(c => c === target || (typeof c.contains === 'function' && c.contains(target)));
        },
        focus() {
            this._focusCalls = (this._focusCalls || 0) + 1;
            if (global.document) global.document.activeElement = this;
        },
        blur() {
            this._blurCalls = (this._blurCalls || 0) + 1;
        },
        stop() {},
        setAudioMuted() {},
        getURL() { return this.attributes.src || this.src || ''; },
        getTitle() { return this._title || ''; },
        setZoomFactor() {},
        getWebContentsId() { return this._wcId || 0; }
    };
    return el;
}

function setupMockDom() {
    const tabList = createMockElement('ul');
    tabList.id = 'TabList';
    const webviewContainer = createMockElement('div');
    webviewContainer.id = 'webview-container';
    const sidebar = createMockElement('aside');
    sidebar.id = 'Sidebar';
    const splitBtn = createMockElement('button');
    splitBtn.id = 'split-toggle-btn';
    const statusBar = createMockElement('div');
    statusBar.id = 'StatusBar';
    const modeBadge = createMockElement('span');
    modeBadge.id = 'StatusBarMode';
    const statusUrl = createMockElement('span');
    statusUrl.id = 'StatusBarUrl';
    const body = createMockElement('body');

    sidebar.appendChild(splitBtn);
    sidebar.appendChild(tabList);

    const byId = new Map([
        ['TabList', tabList],
        ['webview-container', webviewContainer],
        ['Sidebar', sidebar],
        ['split-toggle-btn', splitBtn],
        ['StatusBar', statusBar],
        ['StatusBarMode', modeBadge],
        ['StatusBarUrl', statusUrl]
    ]);

    const focusIpcCalls = [];

    global.window = {
        miseAllowWebviewFocus: false,
        miseAPI: {
            saveSession() {},
            getNewTabUrl() { return 'file:///app/assets/newtab.html'; },
            getWebviewPreloadPath() { return 'file:///app/webview-preload.js'; },
            focusWebview(wcId) { focusIpcCalls.push(wcId); }
        }
    };

    global.document = {
        body,
        activeElement: sidebar,
        getElementById(id) { return byId.get(id) || null; },
        querySelector(sel) {
            if (sel === '#TabList li.selected') {
                return tabList.children.find(li => li.classList.contains('selected')) || null;
            }
            return null;
        },
        querySelectorAll(sel) {
            if (sel === '#TabList li') return [...tabList.children];
            return [];
        },
        createElement(tag) {
            const el = createMockElement(tag);
            if (tag.toLowerCase() === 'webview') {
                el._wcId = 100 + webviewContainer.children.length + 1;
            }
            return el;
        }
    };

    return { tabList, webviewContainer, sidebar, splitBtn, modeBadge, focusIpcCalls };
}

async function runTests() {
    const dom = setupMockDom();
    const rootDir = path.resolve(__dirname, '..');

    const { state } = await import(pathToFileURL(path.join(rootDir, 'modules/state.js')).href);
    const splitView = await import(pathToFileURL(path.join(rootDir, 'modules/webview/splitView.js')).href);
    const tabOps = await import(pathToFileURL(path.join(rootDir, 'modules/webview/tabOperations.js')).href);
    const tabStrip = await import(pathToFileURL(path.join(rootDir, 'modules/webview/tabStrip.js')).href);
    const statusBar = await import(pathToFileURL(path.join(rootDir, 'modules/statusBar.js')).href);

    function resetWorkspace(urls) {
        state.sessionState = {
            current_workspace: 'Workspace 1',
            workspaces: { 'Workspace 1': [...urls] },
            active_tabs: { 'Workspace 1': 0 },
            tab_titles: {},
            tab_sleep_states: {},
            tab_dark_reader: {},
            tab_tui_mode: {},
            tab_favicons: {},
            tab_pinned: {}
        };
        state.activeViewsCache = { 'Workspace 1': [] };
        state.activeTitlesCache = { 'Workspace 1': urls.map((_, i) => `Tab ${i + 1}`) };
        state.tabSleepStates = { 'Workspace 1': urls.map(() => null) };
        state.tabActivityTimestamps = { 'Workspace 1': urls.map(() => Date.now()) };
        state.tabMediaAudible = { 'Workspace 1': urls.map(() => false) };
        state.tabAudioMuted = { 'Workspace 1': urls.map(() => false) };
        state.tabPinned = { 'Workspace 1': urls.map(() => false) };
        state.splitStates = {};
        state.tabHistory = {};
        state.dashboardActive = false;
        state.paletteActive = false;
        state.helpActive = false;
        state.preferencesActive = false;
        dom.webviewContainer.children = [];
        dom.tabList.children = [];
        dom.focusIpcCalls.length = 0;
        tabStrip.renderWorkspaceUI(0);
        // Assign deterministic WebContents IDs to created webviews
        state.activeViewsCache['Workspace 1'].forEach((wv, idx) => {
            wv._wcId = 200 + idx;
            wv._focusCalls = 0;
            wv._blurCalls = 0;
        });
    }

    // 1. Focus shifts reliably on switchSplitFocus (Ctrl+O) and swapSplitPanes (Ctrl+\) even when Sidebar has focus
    {
        resetWorkspace(['https://one.example', 'https://two.example']);
        await splitView.toggleSplitView();

        const views = state.activeViewsCache['Workspace 1'];
        const split = splitView.getSplitState('Workspace 1');
        assert.equal(split.enabled, true);
        assert.equal(split.primaryIdx, 0);
        assert.equal(split.secondaryIdx, 1);
        assert.equal(split.activePane, 'primary');
        assert.equal(statusBar.getMode(), 'SPLIT');

        // Simulate Sidebar holding focus before Ctrl+O
        global.document.activeElement = dom.sidebar;
        dom.focusIpcCalls.length = 0;
        views[0]._blurCalls = 0;
        views[1]._focusCalls = 0;

        splitView.switchSplitFocus();
        assert.equal(split.activePane, 'secondary');
        assert.equal(state.sessionState.active_tabs['Workspace 1'], 1);
        assert(views[0]._blurCalls >= 1, 'Previous primary webview must be blurred when switching split focus');
        assert(views[1]._focusCalls >= 1, 'New secondary webview must be focused even when Sidebar held focus');
        assert(dom.focusIpcCalls.includes(201), 'Native focusWebview IPC must target secondary webview ID');
        assert(dom.tabList.children[1].classList.contains('selected'), 'Tab 2 must be selected in sidebar');
        assert(!dom.tabList.children[0].classList.contains('selected'), 'Tab 1 must not be selected in sidebar');

        // Swap panes (Ctrl+\) keeps activePane and focuses the swapped active webview
        dom.focusIpcCalls.length = 0;
        splitView.swapSplitPanes();
        assert.equal(split.primaryIdx, 1);
        assert.equal(split.secondaryIdx, 0);
        assert.equal(split.activePane, 'secondary');
        assert(dom.focusIpcCalls.includes(200), 'Native focusWebview IPC must follow swapped active pane');
        console.log('✓ Split focus shifts reliably via switchSplitFocus (Ctrl+O) and swapSplitPanes (Ctrl+\\)');
    }

    // 2. Closing the focused split pane removes the right tab and updates split indices cleanly
    {
        resetWorkspace(['https://one.example', 'https://two.example', 'https://three.example']);
        await splitView.toggleSplitView();
        splitView.switchSplitFocus(); // Focus secondary (index 1)
        dom.focusIpcCalls.length = 0;

        tabOps.handleTabRemoval();
        assert.deepEqual(state.sessionState.workspaces['Workspace 1'], ['https://one.example', 'https://three.example']);
        assert.equal(state.activeViewsCache['Workspace 1'].length, 2);
        const split = splitView.getSplitState('Workspace 1');
        assert.equal(split.enabled, true);
        assert.equal(split.primaryIdx, 0);
        assert.equal(split.secondaryIdx, 1);
        assert.equal(split.activePane, 'primary');

        // Now close primary (index 0) when 2 tabs remain -> exits split cleanly
        tabOps.handleTabRemoval();
        assert.deepEqual(state.sessionState.workspaces['Workspace 1'], ['https://three.example']);
        assert.equal(split.enabled, false);
        assert.equal(state.activeViewsCache['Workspace 1'][0].style.display, 'flex');
        assert.equal(statusBar.getMode(), 'NORMAL');
        console.log('✓ Closing focused pane in split view removes target tab and updates indices accurately');
    }

    // 2b. Selecting another tab from the sidebar in split view loads it without stealing sidebar focus
    {
        resetWorkspace(['https://one.example', 'https://two.example', 'https://three.example']);
        await splitView.toggleSplitView();

        const views = state.activeViewsCache['Workspace 1'];
        const split = splitView.getSplitState('Workspace 1');
        const targetTabLi = dom.tabList.children[2];
        global.document.activeElement = targetTabLi;
        dom.focusIpcCalls.length = 0;
        views.forEach((v) => { v._focusCalls = 0; });

        tabOps.switchTabFocus(2);
        await new Promise((resolve) => setTimeout(resolve, 40));

        assert.equal(split.primaryIdx, 2, 'Selected tab must load into active split pane');
        assert.equal(global.document.activeElement, targetTabLi, 'Sidebar must retain focus after selecting tab in split view');
        assert.equal(views[2]._focusCalls, 0, 'Webview must not steal DOM focus whilst navigating sidebar');
        assert.equal(dom.focusIpcCalls.length, 0, 'Native focusWebview IPC must not fire whilst navigating sidebar');

        // Explicit return to webview (ArrowRight / l) transfers focus to active split pane
        tabOps.switchTabFocus(2, { forceFocus: true });
        assert.equal(views[2]._focusCalls >= 1, true, 'Explicit forceFocus must focus active split pane');
        assert.equal(dom.focusIpcCalls.includes(202), true, 'Explicit forceFocus must invoke focusWebview IPC');
        console.log('✓ Sidebar retains focus when picking tabs in split view until explicitly returning to webview');
    }

    // 3. Exiting split view via toggleSplitView or closeSplitView hides inactive webview and restores Vim-ready focus
    {
        resetWorkspace(['https://one.example', 'https://two.example']);
        await splitView.toggleSplitView();
        splitView.switchSplitFocus(); // Active pane is secondary (tab 1)
        dom.focusIpcCalls.length = 0;

        await splitView.toggleSplitView(); // Exit split view
        const views = state.activeViewsCache['Workspace 1'];
        assert.equal(splitView.isSplitActive('Workspace 1'), false);
        assert.equal(views[0].style.display, 'none', 'Inactive pane must be hidden when exiting split view');
        assert.equal(views[1].style.display, 'flex', 'Active pane must remain visible when exiting split view');
        assert.equal(statusBar.getMode(), 'NORMAL', 'Status bar mode must return to NORMAL after exiting split');

        // Also test closeSplitView()
        await splitView.toggleSplitView();
        assert.equal(splitView.isSplitActive('Workspace 1'), true);
        splitView.closeSplitView();
        assert.equal(splitView.isSplitActive('Workspace 1'), false);
        assert.equal(views[0].style.display, 'none');
        assert.equal(views[1].style.display, 'flex');
        assert.equal(statusBar.getMode(), 'NORMAL');
        console.log('✓ Exiting split view hides inactive pane, restores focus, and resets NORMAL mode');
    }

    // 4. Verify factory.js isActiveWebviewContext and pointerdown handling in source
    {
        const factorySrc = fs.readFileSync(path.join(rootDir, 'modules/webview/factory.js'), 'utf8');
        assert(!factorySrc.includes('split.paneIndices'), 'factory.js must not reference non-existent split.paneIndices');
        assert(factorySrc.includes('liveIdx === split.primaryIdx || liveIdx === split.secondaryIdx'), 'factory.js must check split.primaryIdx and split.secondaryIdx');
        assert(factorySrc.includes("webview.addEventListener('pointerdown'"), 'factory.js must handle pointerdown to allow webview focus');

        const layoutCss = fs.readFileSync(path.join(rootDir, 'styles/layout.css'), 'utf8');
        assert(layoutCss.includes('border: 2px solid var(--accent) !important;'), 'layout.css must use visible border for active split pane');
        console.log('✓ factory.js active-context check, pointerdown focus guard, and layout.css border verified');
    }

    // 5. Verify main/windowManager.js focus-webview IPC handler validates webview ownership
    {
        const registeredOn = {};
        const focusCalls = [];
        const mockSender = { id: 1 };
        const fakeWebContentsMap = new Map([
            [10, { getType: () => 'webview', isDestroyed: () => false, hostWebContents: mockSender, focus: () => focusCalls.push(10) }],
            [11, { getType: () => 'webview', isDestroyed: () => false, hostWebContents: { id: 999 }, focus: () => focusCalls.push(11) }],
            [12, { getType: () => 'window', isDestroyed: () => false, hostWebContents: mockSender, focus: () => focusCalls.push(12) }],
            [13, { getType: () => 'webview', isDestroyed: () => true, hostWebContents: mockSender, focus: () => focusCalls.push(13) }]
        ]);

        const originalLoad = Module._load;
        Module._load = function(request, parent, isMain) {
            if (request === 'electron') {
                return {
                    BrowserWindow: function() {},
                    Menu: { buildFromTemplate: () => ({}) },
                    nativeTheme: {},
                    session: {},
                    webContents: { fromId: (id) => fakeWebContentsMap.get(id) || null }
                };
            }
            if (request === '../security') return {};
            return originalLoad.call(this, request, parent, isMain);
        };

        try {
            const wmPath = path.join(rootDir, 'main/windowManager.js');
            delete require.cache[require.resolve(wmPath)];
            const wm = require(wmPath);
            wm.registerWindowIpc({
                on(channel, fn) { registeredOn[channel] = fn; },
                handle() {}
            });

            assert.equal(typeof registeredOn['focus-webview'], 'function', 'windowManager must register focus-webview IPC');
            registeredOn['focus-webview']({ sender: mockSender }, 10);
            registeredOn['focus-webview']({ sender: mockSender }, 11); // foreign host
            registeredOn['focus-webview']({ sender: mockSender }, 12); // non-webview
            registeredOn['focus-webview']({ sender: mockSender }, 13); // destroyed
            registeredOn['focus-webview']({ sender: mockSender }, -1); // invalid id
            registeredOn['focus-webview']({ sender: mockSender }, '10'); // non-integer

            assert.deepEqual(focusCalls, [10], 'focus-webview must only focus live webviews owned by sender');
        } finally {
            Module._load = originalLoad;
        }
        console.log('✓ main/windowManager.js focus-webview IPC ownership validation verified');
    }

    console.log('All Mise split view focus and lifecycle tests passed successfully!');
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
