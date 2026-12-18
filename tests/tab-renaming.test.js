// tests/tab-renaming.test.js
// Verification for Renaming Tabs in Sidebar, session persistence, context menu, and about:blank guards

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

console.log('Running Mise tab renaming tests...');

const rootDir = path.resolve(__dirname, '..');

function createClassList(initial = []) {
    const set = new Set(initial);
    return {
        add(...tokens) { tokens.forEach((t) => set.add(t)); },
        remove(...tokens) { tokens.forEach((t) => set.delete(t)); },
        contains(token) { return set.has(token); },
        toggle(token, force) {
            if (force === undefined) {
                if (set.has(token)) { set.delete(token); return false; }
                set.add(token); return true;
            }
            if (force) { set.add(token); return true; }
            set.delete(token); return false;
        }
    };
}

function createMockNode(tagName, id = '', initialClasses = []) {
    const listeners = new Map();
    const attrs = new Map();
    const node = {
        tagName: tagName.toUpperCase(),
        id,
        className: initialClasses.join(' '),
        classList: createClassList(initialClasses),
        style: {},
        children: [],
        parentNode: null,
        textContent: '',
        value: '',
        title: '',
        selected: false,
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const list = listeners.get(type) || [];
            listeners.set(type, list.filter((item) => item !== fn));
        },
        dispatchEvent(event) {
            if (!event.target) event.target = node;
            const fns = listeners.get(event.type) || [];
            for (const fn of [...fns]) fn(event);
        },
        appendChild(child) {
            child.parentNode = node;
            node.children.push(child);
            return child;
        },
        replaceChild(nextChild, oldChild) {
            const idx = node.children.indexOf(oldChild);
            if (idx !== -1) {
                oldChild.parentNode = null;
                nextChild.parentNode = node;
                node.children[idx] = nextChild;
            }
            return oldChild;
        },
        remove() {
            if (node.parentNode) {
                const idx = node.parentNode.children.indexOf(node);
                if (idx !== -1) node.parentNode.children.splice(idx, 1);
                node.parentNode = null;
            }
        },
        contains(target) {
            if (target === node) return true;
            return node.children.some((c) => c.contains?.(target));
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) || null; },
        focus() {
            if (global.document) global.document.activeElement = node;
        },
        select() { node._selected = true; },
        closest(selector) {
            if (selector === '#TabList li' && node.tagName === 'LI') return node;
            if (selector === '.tab-rename-input' && node.classList.contains('tab-rename-input')) return node;
            if (selector === '.tab-title' && node.classList.contains('tab-title')) return node;
            return node.parentNode ? node.parentNode.closest?.(selector) || null : null;
        },
        querySelector(selector) {
            const cls = selector.startsWith('.') ? selector.slice(1) : null;
            for (const child of node.children) {
                if (cls && (child.classList.contains(cls) || child.className.split(/\s+/).includes(cls))) {
                    return child;
                }
                const nested = child.querySelector?.(selector);
                if (nested) return nested;
            }
            return null;
        },
        querySelectorAll(selector) {
            const upper = selector.toUpperCase();
            return node.children.filter((c) => c.tagName === upper);
        }
    };
    return node;
}

(async () => {
    const utilsUrl = pathToFileURL(path.join(rootDir, 'modules/utils.js')).href;
    const stateUrl = pathToFileURL(path.join(rootDir, 'modules/state.js')).href;
    const tabOpsUrl = pathToFileURL(path.join(rootDir, 'modules/webview/tabOperations.js')).href;
    const sleepMgrUrl = pathToFileURL(path.join(rootDir, 'modules/webview/sleepManager.js')).href;
    const tabTransferUrl = pathToFileURL(path.join(rootDir, 'modules/tabTransfer.js')).href;
    const sidebarCtrlUrl = pathToFileURL(path.join(rootDir, 'modules/renderer/sidebarController.js')).href;
    const factoryUrl = pathToFileURL(path.join(rootDir, 'modules/webview/factory.js')).href;

    const {
        sanitizeCustomTabTitle,
        isBlankOrPlaceholderTitle,
        getCustomTabTitle,
        getDisplayTabTitle,
        buildTabTooltip,
        MAX_CUSTOM_TAB_TITLE_LENGTH
    } = await import(utilsUrl);
    const { state } = await import(stateUrl);
    const {
        setCustomTabTitle,
        removeTabMetadata,
        moveTabState
    } = await import(tabOpsUrl);
    const { hibernateTab } = await import(sleepMgrUrl);
    const { transferTab } = await import(tabTransferUrl);
    const {
        renameActiveTab,
        openTabContextMenu,
        closeTabContextMenu
    } = await import(sidebarCtrlUrl);
    const { createWebView } = await import(factoryUrl);

    // 1. Sanitisation and blank-placeholder helpers
    assert.equal(sanitizeCustomTabTitle(null), null);
    assert.equal(sanitizeCustomTabTitle('   \u202E\u0007   '), null);
    assert.equal(sanitizeCustomTabTitle('  My\u202E   Project\n\tTab  '), 'My Project Tab');
    assert.equal(sanitizeCustomTabTitle('x'.repeat(200)).length, MAX_CUSTOM_TAB_TITLE_LENGTH);
    assert.equal(isBlankOrPlaceholderTitle(''), true);
    assert.equal(isBlankOrPlaceholderTitle('about:blank'), true);
    assert.equal(isBlankOrPlaceholderTitle('ABOUT:BLANK'), true);
    assert.equal(isBlankOrPlaceholderTitle('Loading...'), true);
    assert.equal(isBlankOrPlaceholderTitle('Mise Docs'), false);
    console.log('✓ Title sanitisation and placeholder guards verified');

    // 2. sessionStore.js sanitisation, Private exclusion, migration, and IPC validation
    const originalLoad = Module._load;
    const ipcHandlers = {};
    const mockElectron = {
        app: {
            getPath: () => path.join(rootDir, '.tmp-test-config'),
            isPackaged: false
        }
    };
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return mockElectron;
        return originalLoad.call(this, request, parent, isMain);
    };
    const sessionStore = require(path.join(rootDir, 'main/sessionStore.js'));
    Module._load = originalLoad;

    const migrated = sessionStore.migrateLegacyPrivateWorkspace({
        workspaces: { Private: ['https://example.com'] },
        tab_custom_titles: { Private: ['Secret Name'] }
    });
    assert.deepEqual(migrated.tab_custom_titles['Private (old)'], ['Secret Name']);
    assert.equal(migrated.tab_custom_titles.Private, undefined);

    const sanitizedSession = sessionStore.sanitizeSessionForDisk({
        current_workspace: 'Work',
        workspaces: {
            Work: ['https://example.com', 'https://mise.org'],
            Private: ['https://secret.example']
        },
        tab_custom_titles: {
            Work: ['  Build\u202E Status  ', '   '],
            Private: ['Should Not Persist']
        }
    });
    assert.deepEqual(sanitizedSession.tab_custom_titles, { Work: ['Build Status', null] });
    assert.equal(sanitizedSession.tab_custom_titles.Private, undefined);

    sessionStore.registerSessionIpc({
        handle(channel, fn) { ipcHandlers[channel] = fn; }
    });
    assert.equal(await ipcHandlers['save-session'](null, {
        current_workspace: 'Work',
        workspaces: { Work: ['https://example.com'] },
        tab_custom_titles: { Work: 'not-an-array' }
    }), false);
    assert.equal(await ipcHandlers['save-session'](null, {
        current_workspace: 'Work',
        workspaces: { Work: ['https://example.com'] },
        tab_custom_titles: { Work: ['a'.repeat(300)] }
    }), false);
    assert.equal(await ipcHandlers['save-session'](null, {
        current_workspace: 'Work',
        workspaces: { Work: ['https://example.com'] },
        tab_custom_titles: { Work: ['Pinned Label', null] }
    }), true);
    console.log('✓ sessionStore.js persistence, Private stripping, and IPC validation verified');

    // Setup lightweight DOM mock for renderer-side tests
    const body = createMockNode('body');
    const sidebar = createMockNode('aside', 'Sidebar');
    const tabList = createMockNode('ul', 'TabList');
    const webviewContainer = createMockNode('div', 'webview-container');
    const statusUrl = createMockNode('span', 'StatusBarUrl');
    body.appendChild(sidebar);
    body.appendChild(webviewContainer);
    sidebar.appendChild(tabList);

    const docListeners = new Map();
    global.document = {
        body,
        activeElement: null,
        createElement: (tag) => {
            const el = createMockNode(tag);
            if (tag === 'webview') {
                el.getURL = () => 'https://mise.org';
                el.getTitle = () => 'Mise Browser';
            }
            return el;
        },
        getElementById: (id) => {
            if (id === 'Sidebar') return sidebar;
            if (id === 'TabList') return tabList;
            if (id === 'webview-container') return webviewContainer;
            if (id === 'StatusBarUrl') return statusUrl;
            if (id === 'TabContextMenu') return body.children.find((c) => c.id === 'TabContextMenu') || null;
            return null;
        },
        querySelector: (sel) => {
            if (sel === '#TabList li.selected') {
                return tabList.children.find((li) => li.classList.contains('selected')) || null;
            }
            return null;
        },
        querySelectorAll: (sel) => {
            if (sel === '#TabList li') return [...tabList.children];
            return [];
        },
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const list = docListeners.get(type) || [];
            docListeners.set(type, list.filter((item) => item !== fn));
        },
        dispatchEvent(event) {
            for (const fn of [...(docListeners.get(event.type) || [])]) fn(event);
        }
    };
    global.window = {
        innerWidth: 1280,
        innerHeight: 800,
        miseAPI: {
            saveSession() {},
            flushSessionStore: async () => true,
            getWebviewPreloadPath: () => 'file:///mock/webview-preload.js'
        },
        addEventListener() {},
        removeEventListener() {}
    };

    function buildTabLi(titleText, selected = false) {
        const li = createMockNode('li', '', selected ? ['tab-item', 'selected'] : ['tab-item']);
        const span = createMockNode('span', '', ['tab-title']);
        span.textContent = titleText;
        li.appendChild(span);
        tabList.appendChild(li);
        return li;
    }

    // 3. setCustomTabTitle / blank reset keeps activeTitlesCache intact
    tabList.children = [];
    state.sessionState = {
        current_workspace: 'Work',
        workspaces: { Work: ['https://example.com', 'https://mise.org'] },
        tab_titles: { Work: ['Example Domain', 'Mise Browser'] },
        tab_custom_titles: { Work: [null, null] },
        tab_sleep_states: { Work: [null, null] },
        tab_pinned: { Work: [false, false] },
        active_tabs: { Work: 0 }
    };
    state.activeTitlesCache = { Work: ['Example Domain', 'Mise Browser'] };
    state.tabCustomTitles = { Work: [null, null] };
    state.tabSleepStates = { Work: [null, null] };
    state.tabPinned = { Work: [false, false] };
    state.tabMediaAudible = { Work: [false, false] };
    state.activeViewsCache = { Work: [null, null] };
    state.tabActivityTimestamps = { Work: [Date.now(), Date.now()] };
    state.tabDarkReaderStates = { Work: [false, false] };

    const li0 = buildTabLi('Example Domain', true);
    const li1 = buildTabLi('Mise Browser', false);

    setCustomTabTitle('Work', 0, '  CI Dashboard  ');
    assert.equal(getCustomTabTitle('Work', 0), 'CI Dashboard');
    assert.equal(state.sessionState.tab_custom_titles.Work[0], 'CI Dashboard');
    assert.equal(state.activeTitlesCache.Work[0], 'Example Domain');
    assert.equal(li0.querySelector('.tab-title').textContent, 'CI Dashboard');
    assert.equal(li0.classList.contains('tab-renamed'), true);
    assert(li0.title.includes('Original: Example Domain'));

    setCustomTabTitle('Work', 0, '   ');
    assert.equal(getCustomTabTitle('Work', 0), null);
    assert.equal(li0.querySelector('.tab-title').textContent, 'Example Domain');
    assert.equal(li0.classList.contains('tab-renamed'), false);
    console.log('✓ Custom title set, tooltip, and blank reset verified');

    // 4. Hibernation about:blank guard & custom title survival
    setCustomTabTitle('Work', 1, 'Docs Pin');
    const mockGuest = {
        getAttribute: () => 'persist:work',
        isCurrentlyAudible: () => false,
        executeJavaScript: async () => [0, 120],
        getURL: () => 'about:blank',
        getTitle: () => 'about:blank',
        stop() {},
        remove() {}
    };
    state.activeViewsCache.Work[1] = mockGuest;
    const hibernated = await hibernateTab('Work', 1);
    assert.equal(hibernated, true);
    assert.equal(mockGuest.__miseHibernating, true);
    assert.equal(state.sessionState.workspaces.Work[1], 'https://mise.org');
    assert.equal(state.activeTitlesCache.Work[1], 'Mise Browser');
    assert.equal(state.tabSleepStates.Work[1].title, 'Mise Browser');
    assert.equal(getDisplayTabTitle('Work', 1, state.tabSleepStates.Work[1].title), 'Docs Pin');
    console.log('✓ Hibernation about:blank amnesia guard and custom title survival verified');

    // 5. syncTitle preserves custom title & guards __miseHibernating
    const wvListeners = new Map();
    const origCreateElement = global.document.createElement;
    global.document.createElement = (tag) => {
        if (tag === 'webview') {
            const wv = createMockNode('webview');
            wv.addEventListener = (type, fn) => {
                if (!wvListeners.has(type)) wvListeners.set(type, []);
                wvListeners.get(type).push(fn);
            };
            wv.getURL = () => 'https://example.com/updated';
            return wv;
        }
        return origCreateElement(tag);
    };
    const liveWv = createWebView('https://example.com', 'Work', 0);
    global.document.createElement = origCreateElement;
    state.activeViewsCache.Work[0] = liveWv;
    setCustomTabTitle('Work', 0, 'Pinned Tab Name');
    for (const fn of wvListeners.get('page-title-updated') || []) {
        fn({ title: 'Updated Real Page Title' });
    }
    assert.equal(state.activeTitlesCache.Work[0], 'Updated Real Page Title');
    assert.equal(li0.querySelector('.tab-title').textContent, 'Pinned Tab Name');

    liveWv.__miseHibernating = true;
    for (const fn of wvListeners.get('page-title-updated') || []) {
        fn({ title: 'about:blank' });
    }
    assert.equal(state.activeTitlesCache.Work[0], 'Updated Real Page Title');
    console.log('✓ syncTitle custom title preservation and __miseHibernating guard verified');

    // 6. Index alignment across moveTabState, removeTabMetadata, transferTab, and overlays
    moveTabState('Work', 0, 1);
    assert.equal(state.tabCustomTitles.Work[0], 'Docs Pin');
    assert.equal(state.tabCustomTitles.Work[1], 'Pinned Tab Name');

    state.sessionState.workspaces.Target = ['https://other.org'];
    state.activeTitlesCache.Target = ['Other'];
    state.tabCustomTitles.Target = [null];
    state.sessionState.tab_custom_titles.Target = [null];
    const destIdx = transferTab(state, 'Work', 1, 'Target', 0);
    assert.equal(destIdx, 0);
    assert.equal(state.tabCustomTitles.Target[0], 'Pinned Tab Name');
    assert.equal(state.tabCustomTitles.Work.length, 1);

    removeTabMetadata('Target', 0);
    assert.equal(state.tabCustomTitles.Target.length, 1);
    assert.equal(state.tabCustomTitles.Target[0], null);

    const dashboardSrc = fs.readFileSync(path.join(rootDir, 'modules/overlays/dashboard.js'), 'utf8');
    const taskMgrSrc = fs.readFileSync(path.join(rootDir, 'modules/overlays/taskManager.js'), 'utf8');
    assert(dashboardSrc.includes('tab_custom_titles') && dashboardSrc.includes('getDisplayTabTitle'));
    assert(taskMgrSrc.includes('state.tabCustomTitles') && taskMgrSrc.includes('state.sessionState.tab_custom_titles'));
    console.log('✓ Index alignment across move, transfer, remove, and overlays verified');

    // 7. Inline rename editor and right-click context menu
    tabList.children = [];
    state.sessionState.current_workspace = 'Work';
    state.sessionState.workspaces.Work = ['https://example.com', 'https://mise.org'];
    state.activeTitlesCache.Work = ['Example Domain', 'Mise Browser'];
    state.tabCustomTitles.Work = [null, 'Old Custom'];
    state.sessionState.tab_custom_titles.Work = [null, 'Old Custom'];
    state.tabSleepStates.Work = [null, { url: 'https://mise.org', title: 'Mise Browser' }];
    state.activeViewsCache.Work = [liveWv, null];
    const rLi0 = buildTabLi('Example Domain', true);
    const rLi1 = buildTabLi('Old Custom', false);

    assert.equal(renameActiveTab(), true);
    const inlineInput = rLi0.querySelector('.tab-rename-input');
    assert(inlineInput, 'Inline input should mount inside active tab');
    let stopped = false;
    inlineInput.value = 'Renamed Inline';
    inlineInput.dispatchEvent({
        type: 'keydown',
        key: 'Enter',
        preventDefault() {},
        stopPropagation() { stopped = true; }
    });
    assert.equal(stopped, true);
    assert.equal(getCustomTabTitle('Work', 0), 'Renamed Inline');

    const menu = openTabContextMenu(1, 50, 60);
    assert(menu, 'Context menu should open');
    const menuItems = menu.children;
    assert.equal(menuItems.length, 2);
    assert.equal(menuItems[0].textContent, 'Rename Tab');
    assert.equal(menuItems[1].textContent, 'Reset Tab Name');

    // Clicking Reset Tab Name clears custom title on tab 1 without waking it
    menuItems[1].dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.equal(getCustomTabTitle('Work', 1), null);
    assert.equal(rLi1.querySelector('.tab-title').textContent, 'Mise Browser');
    closeTabContextMenu();

    // Clicking Rename Tab on inactive tab 1 switches/wakes it and mounts inline input
    const menu2 = openTabContextMenu(1, 50, 60);
    menu2.children[0].dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.equal(rLi1.classList.contains('selected'), true);
    assert(rLi1.querySelector('.tab-rename-input'), 'Rename Tab should wake/select tab and open inline input');
    assert.equal(buildTabTooltip('Custom', 'Real', 'https://mise.org', false), 'Custom\nOriginal: Real\nhttps://mise.org');
    console.log('✓ Inline editor and right-click context menu verified');

    console.log('All tab renaming tests passed!');
})();
