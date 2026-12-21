// tests/hibernation-unload-flush.test.js
// Regression tests for clean unload hooks during hibernation, DOM storage flushing, and about:blank guards

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

console.log('Running Mise hibernation clean unload & storage flush tests...');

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
        innerHTML: '',
        value: '',
        title: '',
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const list = listeners.get(type) || [];
            listeners.set(type, list.filter((item) => item !== fn));
        },
        appendChild(child) {
            child.parentNode = node;
            node.children.push(child);
            return child;
        },
        insertBefore(newChild, refChild) {
            newChild.parentNode = node;
            const idx = node.children.indexOf(refChild);
            if (idx === -1) node.children.push(newChild);
            else node.children.splice(idx, 0, newChild);
            return newChild;
        },
        remove() {
            if (node.parentNode) {
                const idx = node.parentNode.children.indexOf(node);
                if (idx !== -1) node.parentNode.children.splice(idx, 1);
                node.parentNode = null;
            }
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) || null; },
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
        }
    };
    return node;
}

(async () => {
    const tabList = createMockNode('ul', 'TabList');
    global.document = {
        activeElement: null,
        createElement(tag) {
            if (tag === 'span') return createMockNode('span');
            return createMockNode(tag);
        },
        getElementById(id) {
            if (id === 'TabList') return tabList;
            return null;
        },
        querySelector(sel) {
            if (sel === '#TabList li.selected') {
                return tabList.children.find((li) => li.classList.contains('selected')) || null;
            }
            return null;
        },
        querySelectorAll(sel) {
            if (sel === '#TabList li') return [...tabList.children];
            return [];
        }
    };

    const callLog = [];
    global.window = {
        innerWidth: 1280,
        innerHeight: 800,
        miseAPI: {
            saveSession() {},
            flushSessionStore: async (ctx) => {
                callLog.push({ step: 'flushSessionStore', ctx });
                return true;
            },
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

    const { state } = await import(pathToFileURL(path.join(rootDir, 'modules/state.js')).href);
    const { hibernateTab } = await import(pathToFileURL(path.join(rootDir, 'modules/webview/sleepManager.js')).href);
    const { createWebView } = await import(pathToFileURL(path.join(rootDir, 'modules/webview/factory.js')).href);

    // 1. Primary real-unload path (abortController + loadURL('about:blank')) & fallback synthetic path
    tabList.children = [];
    buildTabLi('Active Tab', true);
    const discordLi = buildTabLi('Discord | General', false);

    state.sessionState = {
        current_workspace: 'Work',
        workspaces: {
            Work: ['https://example.com', 'https://discord.com/channels/@me', 'https://discord.com/channels/@me/fallback'],
            Private: ['https://private.example.com/secret']
        },
        tab_titles: {
            Work: ['Active Tab', 'Discord | General', 'Discord | Fallback'],
            Private: ['Private Secret']
        },
        tab_custom_titles: { Work: [null, null, null], Private: [null] },
        tab_sleep_states: { Work: [null, null, null], Private: [null] },
        tab_pinned: { Work: [false, false, false], Private: [false] },
        active_tabs: { Work: 0, Private: 0 }
    };
    state.activeTitlesCache = {
        Work: ['Active Tab', 'Discord | General', 'Discord | Fallback'],
        Private: ['Private Secret']
    };
    state.tabCustomTitles = { Work: [null, null, null], Private: [null] };
    state.tabSleepStates = { Work: [null, null, null], Private: [null] };
    state.tabPinned = { Work: [false, false, false], Private: [false] };
    state.tabMediaAudible = { Work: [false, false, false], Private: [false] };
    state.activeViewsCache = { Work: [null, null, null], Private: [null] };
    state.tabActivityTimestamps = { Work: [Date.now(), Date.now(), Date.now()], Private: [Date.now()] };
    state.tabDarkReaderStates = { Work: [false, false, false], Private: [false] };

    const realAbortController = new AbortController();
    let realCurrentUrl = 'https://discord.com/channels/@me';
    let realCurrentTitle = 'Discord | General';
    const mockDiscordGuest = {
        __miseAbortController: realAbortController,
        getAttribute: () => 'persist:work',
        isCurrentlyAudible: () => false,
        getURL: () => realCurrentUrl,
        getTitle: () => realCurrentTitle,
        async executeJavaScript(code) {
            if (code.includes('window.scrollX')) {
                callLog.push({ step: 'readScroll', hibernating: !!mockDiscordGuest.__miseHibernating });
                return [0, 320];
            }
            if (code.includes('window.sessionStorage')) {
                callLog.push({ step: 'readSessionStorage', hibernating: !!mockDiscordGuest.__miseHibernating });
                return JSON.stringify({ draft: 'hello' });
            }
            return null;
        },
        async loadURL(targetUrl) {
            callLog.push({
                step: 'loadURL',
                targetUrl,
                hibernating: !!mockDiscordGuest.__miseHibernating,
                aborted: realAbortController.signal.aborted
            });
            realCurrentUrl = targetUrl;
            realCurrentTitle = targetUrl;
        },
        stop() {
            callLog.push({ step: 'destroyStop', hibernating: !!mockDiscordGuest.__miseHibernating });
        },
        remove() {
            callLog.push({ step: 'destroyRemove', hibernating: !!mockDiscordGuest.__miseHibernating });
        }
    };
    state.activeViewsCache.Work[1] = mockDiscordGuest;

    const didHibernate = await hibernateTab('Work', 1);
    assert.equal(didHibernate, true);
    assert.equal(mockDiscordGuest.__miseHibernating, true);
    assert.equal(realAbortController.signal.aborted, true);
    assert.equal(mockDiscordGuest.__miseAbortController, null);
    assert.deepEqual(
        callLog.map((entry) => entry.step),
        ['readScroll', 'readSessionStorage', 'loadURL', 'flushSessionStore', 'destroyStop', 'destroyRemove']
    );
    assert.equal(callLog[0].hibernating, false);
    assert.equal(callLog[1].hibernating, false);
    assert.equal(callLog[2].targetUrl, 'about:blank');
    assert.equal(callLog[2].hibernating, true);
    assert.equal(callLog[2].aborted, true);
    assert.deepEqual(callLog[3].ctx, { workspace: 'Work' });
    assert.equal(state.tabSleepStates.Work[1].url, 'https://discord.com/channels/@me');
    assert.equal(state.tabSleepStates.Work[1].title, 'Discord | General');
    assert.equal(state.sessionState.workspaces.Work[1], 'https://discord.com/channels/@me');
    assert.equal(state.activeTitlesCache.Work[1], 'Discord | General');
    assert.equal(state.sessionState.tab_titles.Work[1], 'Discord | General');
    assert.equal(discordLi.querySelector('.tab-title').textContent, 'Discord | General');

    // Fallback synthetic-unload path when loadURL is unavailable
    callLog.length = 0;
    let capturedUnloadScript = null;
    const mockFallbackGuest = {
        getAttribute: () => 'persist:work',
        isCurrentlyAudible: () => false,
        getURL: () => 'https://discord.com/channels/@me/fallback',
        getTitle: () => 'Discord | Fallback',
        async executeJavaScript(code) {
            if (code.includes('window.scrollX')) {
                callLog.push({ step: 'readScroll', hibernating: !!mockFallbackGuest.__miseHibernating });
                return [0, 180];
            }
            if (code.includes('window.sessionStorage')) {
                callLog.push({ step: 'readSessionStorage', hibernating: !!mockFallbackGuest.__miseHibernating });
                return JSON.stringify({ draft: 'fallback' });
            }
            if (code.includes('beforeunload') && code.includes('pagehide') && code.includes('unload')) {
                capturedUnloadScript = code;
                callLog.push({ step: 'dispatchUnload', hibernating: !!mockFallbackGuest.__miseHibernating });
                return true;
            }
            return null;
        },
        stop() {
            callLog.push({ step: 'destroyStop', hibernating: !!mockFallbackGuest.__miseHibernating });
        },
        remove() {
            callLog.push({ step: 'destroyRemove', hibernating: !!mockFallbackGuest.__miseHibernating });
        }
    };
    state.activeViewsCache.Work[2] = mockFallbackGuest;

    const didHibernateFallback = await hibernateTab('Work', 2);
    assert.equal(didHibernateFallback, true);
    assert.deepEqual(
        callLog.map((entry) => entry.step),
        ['readScroll', 'readSessionStorage', 'dispatchUnload', 'flushSessionStore', 'destroyStop', 'destroyRemove']
    );

    // Execute the captured unload script in an isolated vm context to verify beforeunload + pagehide + unload
    assert.ok(capturedUnloadScript, 'Expected fallback unload script to be dispatched');
    const dispatchedEvents = [];
    const vmWindow = {
        dispatchEvent(evt) {
            dispatchedEvents.push({ type: evt.type, persisted: evt.persisted, cancelable: evt.cancelable });
            return true;
        }
    };
    function MockEvent(type, init = {}) {
        this.type = type;
        this.cancelable = Boolean(init.cancelable);
    }
    function MockPageTransitionEvent(type, init = {}) {
        this.type = type;
        this.persisted = Boolean(init.persisted);
    }
    const unloadResult = vm.runInNewContext(capturedUnloadScript, {
        window: vmWindow,
        Event: MockEvent,
        PageTransitionEvent: MockPageTransitionEvent
    });
    assert.equal(unloadResult, true);
    assert.deepEqual(dispatchedEvents, [
        { type: 'beforeunload', persisted: undefined, cancelable: true },
        { type: 'pagehide', persisted: false, cancelable: undefined },
        { type: 'unload', persisted: undefined, cancelable: false }
    ]);

    // Private workspace skips flushSessionStore and sessionSnapshot
    const privateCallCountBefore = callLog.length;
    const mockPrivateGuest = {
        getAttribute: () => 'MisePrivateProfile',
        isCurrentlyAudible: () => false,
        getURL: () => 'https://private.example.com/secret',
        getTitle: () => 'Private Secret',
        async executeJavaScript(code) {
            if (code.includes('window.scrollX')) return [0, 50];
            if (code.includes('beforeunload') && code.includes('pagehide')) {
                callLog.push({ step: 'privateUnload' });
                return true;
            }
            return null;
        },
        stop() {},
        remove() {}
    };
    state.activeViewsCache.Private[0] = mockPrivateGuest;
    const privateHibernated = await hibernateTab('Private', 0);
    assert.equal(privateHibernated, true);
    assert.equal(state.tabSleepStates.Private[0].sessionSnapshot, undefined);
    assert.equal(
        callLog.slice(privateCallCountBefore).some((entry) => entry.step === 'flushSessionStore'),
        false
    );
    console.log('✓ Unload hook ordering, event dispatch, and Private profile exclusion verified');

    // 2. Main-process flush-session-store handler & line budget
    const mainPath = path.join(rootDir, 'main.js');
    const mainSource = fs.readFileSync(mainPath, 'utf8');
    const mainLines = mainSource.split('\n').length;
    assert.ok(mainLines < 600, `Expected main.js to stay under 600 lines, got ${mainLines}`);

    const match = mainSource.match(/ipcMain\.handle\('flush-session-store',\s*async\s*\(event,\s*context\)\s*=>\s*\{[\s\S]*?\n\s*\}\);/);
    assert.ok(match, 'Expected flush-session-store IPC handler in main.js');

    let registeredHandler = null;
    let diskFlushes = 0;
    let storageFlushes = 0;
    let cookieFlushes = 0;
    let forcePrivateSession = false;

    const normalSession = {
        flushStorageData() { storageFlushes++; },
        cookies: {
            async flushStore() { cookieFlushes++; }
        }
    };
    const privateSessionObj = {
        flushStorageData() { storageFlushes++; },
        cookies: {
            async flushStore() { cookieFlushes++; }
        }
    };

    vm.runInNewContext(match[0], {
        PRIVATE_PARTITION: 'MisePrivateProfile',
        session: { fromPartition: () => privateSessionObj },
        ipcMain: {
            handle(channel, fn) {
                if (channel === 'flush-session-store') registeredHandler = fn;
            }
        },
        getSessionForContext(ctx) {
            if (ctx && ctx.workspace === 'PrivateObj') return privateSessionObj;
            return normalSession;
        },
        isPrivateSession(targetSession) {
            return forcePrivateSession || targetSession === privateSessionObj;
        },
        flushSessionToDisk() { diskFlushes++; }
    });

    assert.equal(typeof registeredHandler, 'function');
    assert.equal(await registeredHandler({}, { workspace: 'Work' }), true);
    assert.equal(diskFlushes, 1);
    assert.equal(storageFlushes, 1);
    assert.equal(cookieFlushes, 1);

    for (const privCtx of [
        true,
        'MisePrivateProfile',
        { isPrivate: true },
        { partition: 'MisePrivateProfile' },
        { workspace: 'PrivateObj' }
    ]) {
        assert.equal(await registeredHandler({}, privCtx), false);
    }
    forcePrivateSession = true;
    assert.equal(await registeredHandler({}, { workspace: 'Work' }), false);
    assert.equal(storageFlushes, 1);
    assert.equal(cookieFlushes, 1);
    console.log('✓ main.js flush-session-store calls flushStorageData() + cookies.flushStore() and rejects Private');

    // 3. Strict tab title/URL preservation (no about:blank leakage)
    const wvListeners = new Map();
    let liveExecuteJsCalls = 0;
    const origCreateElement = global.document.createElement;
    global.document.createElement = (tag) => {
        if (tag === 'webview') {
            const wv = createMockNode('webview');
            wv.addEventListener = (type, fn) => {
                if (!wvListeners.has(type)) wvListeners.set(type, []);
                wvListeners.get(type).push(fn);
            };
            wv.getURL = () => 'about:blank';
            wv.getTitle = () => 'about:blank';
            wv.executeJavaScript = async () => {
                liveExecuteJsCalls++;
                return 'about:blank';
            };
            return wv;
        }
        return origCreateElement(tag);
    };

    state.sessionState.workspaces.Work[1] = 'https://discord.com/channels/@me';
    state.activeTitlesCache.Work[1] = 'Discord | General';
    state.sessionState.tab_titles.Work[1] = 'Discord | General';
    discordLi.querySelector('.tab-title').textContent = 'Discord | General';

    const liveWv = createWebView('https://discord.com/channels/@me', 'Work', 1);
    global.document.createElement = origCreateElement;
    state.activeViewsCache.Work[1] = liveWv;
    state.tabSleepStates.Work[1] = null;

    liveWv.__miseHibernating = true;
    for (const fn of wvListeners.get('page-title-updated') || []) {
        fn({ title: 'about:blank' });
    }
    for (const fn of wvListeners.get('did-navigate') || []) {
        fn({ url: 'about:blank' });
    }
    for (const fn of wvListeners.get('did-navigate-in-page') || []) {
        fn({ url: 'about:blank' });
    }
    for (const fn of wvListeners.get('did-finish-load') || []) {
        fn();
    }
    for (const fn of wvListeners.get('did-stop-loading') || []) {
        fn();
    }

    assert.equal(liveExecuteJsCalls, 0);
    assert.equal(state.sessionState.workspaces.Work[1], 'https://discord.com/channels/@me');
    assert.equal(state.activeTitlesCache.Work[1], 'Discord | General');
    assert.equal(state.sessionState.tab_titles.Work[1], 'Discord | General');
    assert.equal(discordLi.querySelector('.tab-title').textContent, 'Discord | General');

    // hibernateTab() when guest already reports about:blank still preserves cached title/URL
    const blankingGuest = {
        getAttribute: () => 'persist:work',
        isCurrentlyAudible: () => false,
        getURL: () => 'about:blank',
        getTitle: () => 'about:blank',
        async executeJavaScript() { return [0, 0]; },
        stop() {},
        remove() {}
    };
    state.activeViewsCache.Work[1] = blankingGuest;
    state.tabSleepStates.Work[1] = null;
    assert.equal(await hibernateTab('Work', 1), true);
    assert.equal(state.tabSleepStates.Work[1].url, 'https://discord.com/channels/@me');
    assert.equal(state.tabSleepStates.Work[1].title, 'Discord | General');
    assert.equal(state.sessionState.workspaces.Work[1], 'https://discord.com/channels/@me');
    assert.equal(state.activeTitlesCache.Work[1], 'Discord | General');
    assert.equal(discordLi.querySelector('.tab-title').textContent, 'Discord | General');
    console.log('✓ Strict tab name & URL preservation (no about:blank leakage) verified');
})();
