// tests/restore-closed-tab.test.js
// Automated verification for Restore Last Closed Tab (LIFO stack, Private exclusion, keybinds, and cleanup)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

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
        addEventListener() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        contains() { return false; },
        focus() {},
        blur() {},
        getURL() { return this.src || ''; },
        getTitle() { return ''; },
        setZoomFactor() {}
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
    const statusUrl = createMockElement('span');
    statusUrl.id = 'StatusBarUrl';
    const toastHost = createMockElement('body');

    const byId = new Map([
        ['TabList', tabList],
        ['webview-container', webviewContainer],
        ['Sidebar', sidebar],
        ['StatusBarUrl', statusUrl]
    ]);

    const savedSessions = [];
    const notifications = [];

    global.window = {
        miseAllowWebviewFocus: false,
        miseAPI: {
            saveSession(session) {
                savedSessions.push(JSON.parse(JSON.stringify(session)));
            },
            getNewTabUrl() {
                return 'file:///app/assets/newtab.html';
            },
            getWebviewPreloadPath() {
                return 'file:///app/webview-preload.js';
            },
            getHinterCode() {
                return '';
            }
        },
        addNotificationItem(item) {
            notifications.push(item);
        },
        addEventListener() {}
    };

    global.document = {
        activeElement: null,
        body: {
            classList: toastHost.classList,
            appendChild(el) {
                if (el && el.id) byId.set(el.id, el);
                return el;
            }
        },
        createElement(tag) {
            return createMockElement(tag);
        },
        getElementById(id) {
            return byId.get(id) || null;
        },
        querySelector(sel) {
            if (sel === '#TabList li.selected') {
                return tabList.children.find(c => c.className.includes('selected') || c.classList.contains('selected')) || null;
            }
            return null;
        },
        querySelectorAll(sel) {
            if (sel === '#TabList li') {
                return tabList.children;
            }
            return [];
        }
    };

    return { tabList, webviewContainer, savedSessions, notifications, byId };
}

async function runTests() {
    console.log('Running Mise Restore Last Closed Tab regression tests...');

    const env = setupMockDom();
    const stateMod = await import(pathToFileURL(path.join(__dirname, '../modules/state.js')).href);
    const tabOps = await import(pathToFileURL(path.join(__dirname, '../modules/webview/tabOperations.js')).href);
    const dashboardMod = await import(pathToFileURL(path.join(__dirname, '../modules/overlays/dashboard.js')).href);
    const keybinds = require('../keybinds.js');

    const { state, MAX_CLOSED_TABS_PER_WORKSPACE, clearClosedTabsForWorkspace, migrateClosedTabsWorkspace, clearAllClosedTabs } = stateMod;
    const { isRestorableTabUrl, recordClosedTab, handleTabRemoval, restoreLastClosedTab } = tabOps;

    function resetState() {
        clearAllClosedTabs();
        state.globalPrivateModeActive = false;
        state.dashboardActive = false;
        state.sessionState = {
            current_workspace: 'Workspace 1',
            workspaces: {
                'Workspace 1': ['https://one.example', 'https://two.example', 'https://three.example'],
                'Workspace 2': ['https://work.example'],
                'Private': ['https://secret.example']
            },
            active_tabs: { 'Workspace 1': 0, 'Workspace 2': 0, 'Private': 0 },
            workspace_visuals: {}
        };
        state.activeViewsCache = {};
        state.activeTitlesCache = {
            'Workspace 1': ['One', 'Two', 'Three'],
            'Workspace 2': ['Work'],
            'Private': ['Secret']
        };
        state.tabSleepStates = {};
        state.tabActivityTimestamps = {};
        state.tabMediaAudible = {};
        state.tabAudioMuted = {};
        state.tabPinned = { 'Workspace 1': [false, false, false], 'Workspace 2': [false], 'Private': [false] };
        state.tabFavicons = {};
        state.tabHistory = {};
        state.tabDarkReaderStates = {};
        state.splitStates = {};
        env.savedSessions.length = 0;
        env.notifications.length = 0;
    }

    // 1. URL filtering: exclude about:blank and internal newtab/welcome/error pages
    {
        assert.equal(isRestorableTabUrl(''), false);
        assert.equal(isRestorableTabUrl(null), false);
        assert.equal(isRestorableTabUrl('about:blank'), false);
        assert.equal(isRestorableTabUrl('about:srcdoc'), false);
        assert.equal(isRestorableTabUrl('chrome://settings'), false);
        assert.equal(isRestorableTabUrl('devtools://devtools/bundled/inspector.html'), false);
        assert.equal(isRestorableTabUrl('file:///app/assets/newtab.html'), false);
        assert.equal(isRestorableTabUrl('file:///app/assets/error.html?code=-105'), false);
        assert.equal(isRestorableTabUrl('file:///app/assets/welcome.html'), false);
        assert.equal(isRestorableTabUrl('https://archlinux.org'), true);
        assert.equal(isRestorableTabUrl('http://localhost:8080/docs'), true);
        assert.equal(isRestorableTabUrl('file:///home/user/notes.html'), true);
        console.log('✓ Internal, blank, and error URL filtering verified');
    }

    // 2. LIFO restoration order, original index restoration, and 20-entry cap
    {
        resetState();
        // Close middle tab (index 1: two.example), then close index 0 (one.example)
        handleTabRemoval(1);
        handleTabRemoval(0);

        const stack = state.closedTabsByWorkspace['Workspace 1'];
        assert.equal(stack.length, 2, 'Two closed tabs should be recorded');
        assert.equal(stack[0].url, 'https://two.example');
        assert.equal(stack[0].index, 1);
        assert.equal(stack[1].url, 'https://one.example');
        assert.equal(stack[1].index, 0);

        // Verify closedTabsByWorkspace is never leaked into sessionState
        assert.equal(Object.hasOwn(state.sessionState, 'closedTabsByWorkspace'), false);
        const lastSaved = env.savedSessions[env.savedSessions.length - 1];
        assert.equal(Object.hasOwn(lastSaved, 'closedTabsByWorkspace'), false);

        // Restore in LIFO order: one.example first at index 0, then two.example at index 1
        const restoredFirst = restoreLastClosedTab();
        assert.equal(restoredFirst.url, 'https://one.example');
        assert.equal(state.sessionState.workspaces['Workspace 1'][0], 'https://one.example');

        const restoredSecond = restoreLastClosedTab();
        assert.equal(restoredSecond.url, 'https://two.example');
        assert.equal(state.sessionState.workspaces['Workspace 1'][1], 'https://two.example');
        assert.deepEqual(state.sessionState.workspaces['Workspace 1'], [
            'https://one.example',
            'https://two.example',
            'https://three.example'
        ]);

        // Restoring with empty stack returns null and shows subtle toast notification
        const emptyRestore = restoreLastClosedTab();
        assert.equal(emptyRestore, null);
        assert(env.notifications.some(n => n.message.includes('No recently closed tabs')), 'Empty restore must notify user');

        // Verify 20-entry per-workspace cap drops oldest entries
        assert.equal(MAX_CLOSED_TABS_PER_WORKSPACE, 20);
        for (let i = 1; i <= 25; i++) {
            recordClosedTab('Workspace 1', { url: `https://site-${i}.example`, title: `Site ${i}`, pinned: false, index: i });
        }
        assert.equal(state.closedTabsByWorkspace['Workspace 1'].length, 20, 'Stack must be capped at 20 entries');
        assert.equal(state.closedTabsByWorkspace['Workspace 1'][0].url, 'https://site-6.example', 'Oldest 5 entries must be evicted');
        assert.equal(state.closedTabsByWorkspace['Workspace 1'][19].url, 'https://site-25.example', 'Most recent entry must be at top of stack');

        // Verify pinned flag is restored on restoreLastClosedTab()
        clearClosedTabsForWorkspace('Workspace 1');
        recordClosedTab('Workspace 1', { url: 'https://pinned.example', title: 'Pinned', pinned: true, index: 0 });
        const restoredPinned = restoreLastClosedTab();
        assert.equal(restoredPinned.pinned, true);
        assert.equal(state.tabPinned['Workspace 1'][0], true, 'Restored pinned tab must retain pinned state');

        console.log('✓ LIFO order, index placement, pinned restoration, and 20-entry cap verified');
    }

    // 3. Strict exclusion of the Private workspace
    {
        resetState();
        state.sessionState.current_workspace = 'Private';
        handleTabRemoval(0);
        assert.equal(state.closedTabsByWorkspace['Private'], undefined, 'Private workspace must never record closed tabs');

        const recorded = recordClosedTab('Private', { url: 'https://private.example', title: 'Private', pinned: false, index: 0 });
        assert.equal(recorded, false, 'recordClosedTab must reject Private workspace');

        const restored = restoreLastClosedTab();
        assert.equal(restored, null, 'restoreLastClosedTab must return null in Private workspace');
        assert(env.notifications.some(n => n.message.includes('Private workspace')), 'Private restore attempt must show toast');

        // Also check globalPrivateModeActive guard
        state.sessionState.current_workspace = 'Workspace 1';
        state.globalPrivateModeActive = true;
        assert.equal(recordClosedTab('Workspace 1', { url: 'https://blocked.example', title: 'Blocked', pinned: false, index: 0 }), false);
        assert.equal(restoreLastClosedTab(), null);

        console.log('✓ Zero-Trust Private workspace exclusion verified');
    }

    // 4. Per-workspace isolation, cleanup on deletion, and migration on rename
    {
        resetState();
        recordClosedTab('Workspace 1', { url: 'https://ws1.example', title: 'WS1', pinned: false, index: 0 });
        recordClosedTab('Workspace 2', { url: 'https://ws2.example', title: 'WS2', pinned: false, index: 0 });

        // Restoring in Workspace 2 only pops from Workspace 2
        state.sessionState.current_workspace = 'Workspace 2';
        const restoredWs2 = restoreLastClosedTab();
        assert.equal(restoredWs2.url, 'https://ws2.example');
        assert.equal(state.closedTabsByWorkspace['Workspace 1'].length, 1, 'Workspace 1 stack must remain isolated');

        // Migrating workspace name preserves closed tabs
        migrateClosedTabsWorkspace('Workspace 1', 'Research');
        assert.equal(state.closedTabsByWorkspace['Workspace 1'], undefined);
        assert.equal(state.closedTabsByWorkspace['Research']?.[0]?.url, 'https://ws1.example');

        // Deleting a workspace clears its closed-tab stack
        state.sessionState.workspaces['Research'] = ['https://r.example'];
        dashboardMod.deleteWorkspace('Research');
        assert.equal(state.closedTabsByWorkspace['Research'], undefined, 'Deleting workspace must clear its closed-tab stack');

        console.log('✓ Per-workspace isolation, rename migration, and delete cleanup verified');
    }

    // 5. Keybinds (Ctrl+Shift+R), Vim u NORMAL mode dispatch, renderer, and Command Palette
    {
        assert.equal(keybinds.DEFAULT_KEYBINDS['restore-closed-tab'], 'Ctrl+Shift+R', 'Default chord must be Ctrl+Shift+R');
        assert.equal(keybinds.ACTION_METADATA['restore-closed-tab']?.label, 'Restore Last Closed Tab');

        const action = keybinds.getActionForInput({
            type: 'keyDown',
            key: 'R',
            code: 'KeyR',
            control: true,
            shift: true,
            alt: false,
            meta: false
        });
        assert.equal(action, 'restore-closed-tab', 'Ctrl+Shift+R must dispatch restore-closed-tab');

        const preloadSource = fs.readFileSync(path.join(__dirname, '../webview-preload.js'), 'utf8');
        assert(
            preloadSource.includes("u: 'restore-closed-tab'") &&
            preloadSource.includes("ipcRenderer.sendToHost('normal-mode-action', actionId)"),
            'webview-preload.js must bind u in NORMAL mode to restore-closed-tab'
        );

        const guestActionsSource = fs.readFileSync(path.join(__dirname, '../modules/webview/guestActions.js'), 'utf8');
        assert(
            guestActionsSource.includes("case 'restore-closed-tab':") && guestActionsSource.includes('restoreLastClosedTab()'),
            'guestActions.js must handle restore-closed-tab normal mode action'
        );

        const rendererSource = fs.readFileSync(path.join(__dirname, '../renderer.js'), 'utf8');
        const rendererLineCount = rendererSource.split('\n').length;
        assert(rendererLineCount < 280, `renderer.js must stay under 280 lines (currently ${rendererLineCount})`);
        assert(
            rendererSource.includes("case 'restore-closed-tab': restoreLastClosedTab(); break;"),
            'renderer.js must wire restore-closed-tab master shortcut'
        );

        const navCommandsSource = fs.readFileSync(path.join(__dirname, '../modules/overlays/commands/navigationCommands.js'), 'utf8');
        assert(
            navCommandsSource.includes("id: 'restore-closed-tab'") &&
            navCommandsSource.includes("title: 'Restore Last Closed Tab'") &&
            navCommandsSource.includes("shortcut: 'Ctrl+Shift+R'"),
            'navigationCommands.js must expose Restore Last Closed Tab in Command Palette'
        );

        console.log('✓ Keybinds, Vim u dispatch, renderer wiring, and Command Palette verified');
    }

    console.log('All Mise Restore Last Closed Tab regression tests passed!');
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
