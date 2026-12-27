// tests/zen-mode-shortcut.test.js
// Regression tests for Vim-style z shortcut toggling full Zen Mode

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function createClassList(initial = []) {
    const set = new Set(initial);
    return {
        add(...cls) { cls.forEach(c => set.add(c)); },
        remove(...cls) { cls.forEach(c => set.delete(c)); },
        toggle(c, force) {
            if (force === undefined) {
                if (set.has(c)) {
                    set.delete(c);
                    return false;
                }
                set.add(c);
                return true;
            }
            if (force) {
                set.add(c);
                return true;
            }
            set.delete(c);
            return false;
        },
        contains(c) { return set.has(c); }
    };
}

function createMockElement(id = '') {
    const listeners = new Map();
    return {
        id,
        classList: createClassList(),
        style: {},
        dataset: {},
        children: [],
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        _emit(type, evt) {
            for (const fn of (listeners.get(type) || [])) {
                fn(evt);
            }
        },
        closest() { return null; },
        contains() { return false; },
        focus() {},
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };
}

async function runTests() {
    console.log('Running Mise Zen Mode (z) shortcut regression tests...');

    // 1. webview-preload.js binds z in NORMAL mode to toggle-zen-mode
    {
        const preloadSource = fs.readFileSync(path.join(__dirname, '../webview-preload.js'), 'utf8');
        assert(
            preloadSource.includes("z: 'toggle-zen-mode'") &&
            preloadSource.includes("ipcRenderer.sendToHost('normal-mode-action', actionId)"),
            'webview-preload.js must bind z in NORMAL mode to toggle-zen-mode'
        );
        console.log('✓ webview-preload.js NORMAL mode z binding verified');
    }

    // 2. guestActions.js handles toggle-zen-mode by calling window.toggleZenMode()
    {
        let zenCalls = 0;
        global.window = {
            toggleZenMode() { zenCalls++; },
            addEventListener() {}
        };
        global.document = {
            addEventListener() {},
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            body: { classList: createClassList() }
        };

        const guestActions = await import(pathToFileURL(path.join(__dirname, '../modules/webview/guestActions.js')).href);
        guestActions.handleNormalModeAction('toggle-zen-mode', null, null, 'Workspace 1', 0);
        assert.equal(zenCalls, 1, 'handleNormalModeAction(toggle-zen-mode) must invoke window.toggleZenMode()');
        console.log('✓ guestActions.js toggle-zen-mode dispatch verified');
    }

    // 3. renderer.js toggleZenMode() toggles body.zen-mode, clears .expanded, focuses active webview, and stays under 280 lines
    {
        const rendererPath = path.join(__dirname, '../renderer.js');
        const rendererSource = fs.readFileSync(rendererPath, 'utf8');
        const lineCount = rendererSource.split('\n').length;
        assert(lineCount < 280, `renderer.js must stay under 280 lines (currently ${lineCount})`);

        const sidebarEl = createMockElement('Sidebar');
        sidebarEl.classList.add('expanded');
        let webviewFocused = 0;
        const mockWebview = { focus() { webviewFocused++; } };
        const selectedTab = createMockElement();
        selectedTab.classList.add('selected');

        global.window = {
            miseAllowWebviewFocus: false,
            addEventListener() {}
        };
        global.document = {
            addEventListener() {},
            getElementById: (id) => (id === 'Sidebar' ? sidebarEl : null),
            querySelector: (sel) => (sel === '#TabList li.selected' ? selectedTab : null),
            querySelectorAll: (sel) => (sel === '#TabList li' ? [selectedTab] : []),
            body: { classList: createClassList() }
        };

        const stateMod = await import(pathToFileURL(path.join(__dirname, '../modules/state.js')).href);
        stateMod.state.sessionState = { current_workspace: 'Workspace 1', workspaces: { 'Workspace 1': ['https://example.com'] } };
        stateMod.state.activeViewsCache = { 'Workspace 1': [mockWebview] };

        const rendererMod = await import(pathToFileURL(rendererPath).href);
        assert.equal(typeof rendererMod.toggleZenMode, 'function', 'renderer.js must export toggleZenMode');
        assert(
            /case\s*'toggle-zen-mode':\s*toggleZenMode\(\);\s*break;/.test(rendererSource),
            'renderer.js must route toggle-zen-mode master shortcut to toggleZenMode()'
        );
        assert(
            !/case\s*'toggle-zen-mode':\s*toggleSidebarExpansion\(\)/.test(rendererSource),
            'renderer.js must not route toggle-zen-mode master shortcut to toggleSidebarExpansion()'
        );

        // Enter Zen Mode
        rendererMod.toggleZenMode();
        assert.equal(global.document.body.classList.contains('zen-mode'), true, 'toggleZenMode() must add body.zen-mode');
        assert.equal(sidebarEl.classList.contains('expanded'), false, 'toggleZenMode() must clear .expanded on #Sidebar');
        assert.equal(webviewFocused, 1, 'toggleZenMode() must focus the active webview when entering Zen Mode');

        // Exit Zen Mode
        rendererMod.toggleZenMode();
        assert.equal(global.document.body.classList.contains('zen-mode'), false, 'Second toggleZenMode() call must remove body.zen-mode');
        console.log(`✓ renderer.js toggleZenMode() focus/class behaviour and line budget (${lineCount} lines) verified`);
    }

    // 4. sidebarController.js supports plain z in #TabList whilst ignoring modifiers, rename inputs, and active overlays
    {
        const tabListEl = createMockElement('TabList');
        const sidebarEl = createMockElement('Sidebar');
        let zenCalls = 0;

        global.window = {
            toggleZenMode() { zenCalls++; },
            addEventListener() {}
        };
        global.document = {
            activeElement: null,
            addEventListener() {},
            getElementById: (id) => {
                if (id === 'TabList') return tabListEl;
                if (id === 'Sidebar') return sidebarEl;
                return null;
            },
            querySelector: () => null,
            querySelectorAll: () => [],
            body: { classList: createClassList() }
        };

        const stateMod = await import(pathToFileURL(path.join(__dirname, '../modules/state.js')).href);
        stateMod.state.dashboardActive = false;
        stateMod.state.bookmarksActive = false;
        stateMod.state.paletteActive = false;
        stateMod.state.preferencesActive = false;
        stateMod.state.historyActive = false;
        stateMod.state.notesActive = false;
        stateMod.state.taskManagerActive = false;
        stateMod.state.securityConsoleActive = false;

        const sidebarCtrl = await import(pathToFileURL(path.join(__dirname, '../modules/renderer/sidebarController.js')).href);
        sidebarCtrl.setupSidebarListeners();

        const makeKeyEvt = (overrides = {}) => {
            let prevented = false;
            return {
                key: 'z',
                ctrlKey: false,
                altKey: false,
                metaKey: false,
                shiftKey: false,
                target: { closest: () => null },
                preventDefault() { prevented = true; },
                get _prevented() { return prevented; },
                ...overrides
            };
        };

        const plainZ = makeKeyEvt();
        tabListEl._emit('keydown', plainZ);
        assert.equal(zenCalls, 1, 'Plain z in #TabList must call window.toggleZenMode()');
        assert.equal(plainZ._prevented, true, 'Plain z in #TabList must call preventDefault()');

        tabListEl._emit('keydown', makeKeyEvt({ shiftKey: true }));
        tabListEl._emit('keydown', makeKeyEvt({ ctrlKey: true }));
        tabListEl._emit('keydown', makeKeyEvt({ altKey: true }));
        tabListEl._emit('keydown', makeKeyEvt({ metaKey: true }));
        tabListEl._emit('keydown', makeKeyEvt({ target: { closest: (s) => (s === '.tab-rename-input' ? {} : null) } }));
        stateMod.state.paletteActive = true;
        tabListEl._emit('keydown', makeKeyEvt());
        stateMod.state.paletteActive = false;

        assert.equal(zenCalls, 1, 'Modifiers, rename input, and active overlays must not trigger toggleZenMode');
        console.log('✓ sidebarController.js #TabList z key handling and guards verified');
    }

    // 5. Command Palette toggle-zen-mode entry binds Ctrl+Shift+Z without colliding with toggle-sidebar-expansion
    {
        const navCommandsSource = fs.readFileSync(path.join(__dirname, '../modules/overlays/commands/navigationCommands.js'), 'utf8');
        const zenBlockMatch = navCommandsSource.match(/\{\s*id:\s*'toggle-zen-mode'[\s\S]*?\}/);
        assert(zenBlockMatch, 'navigationCommands.js must define toggle-zen-mode command');
        assert(zenBlockMatch[0].includes("shortcut: 'Ctrl+Shift+Z'"), 'toggle-zen-mode command must specify shortcut: Ctrl+Shift+Z');
        assert(zenBlockMatch[0].includes("actionId: 'toggle-zen-mode'"), 'toggle-zen-mode command must bind actionId toggle-zen-mode');

        const expansionBlockMatch = navCommandsSource.match(/\{\s*id:\s*'toggle-sidebar-expansion'[\s\S]*?\}/);
        assert(expansionBlockMatch, 'navigationCommands.js must define toggle-sidebar-expansion command');
        assert(!expansionBlockMatch[0].includes("actionId: 'toggle-zen-mode'"), 'toggle-sidebar-expansion command must not bind actionId toggle-zen-mode');

        const keybinds = require('../keybinds.js');
        assert.equal(keybinds.DEFAULT_KEYBINDS['toggle-zen-mode'], 'Ctrl+Shift+Z', 'Ctrl+Shift+Z must remain intact in keybinds.js');
        assert(keybinds.ACTION_METADATA['toggle-zen-mode'].label.includes('Zen Mode'), 'keybinds.js ACTION_METADATA toggle-zen-mode label must reference Zen Mode');
        console.log('✓ Command Palette shortcut metadata and keybinds.js separation verified');
    }

    // 6. templates/preferences.html documents z under NORMAL mode and Sidebar Navigation mode
    {
        const prefsHtml = fs.readFileSync(path.join(__dirname, '../templates/preferences.html'), 'utf8');
        assert(prefsHtml.includes('Toggle Zen Mode (hide / show sidebar)'), 'preferences.html must document z under NORMAL mode');
        assert(prefsHtml.includes('Enter Zen Mode (hide sidebar)'), 'preferences.html must document z under Sidebar Navigation mode');
        console.log('✓ preferences.html help reference verified');
    }

    console.log('All Mise Zen Mode (z) shortcut regression tests passed!');
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
