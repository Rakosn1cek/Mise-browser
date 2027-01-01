// tests/peek-glance-modal.test.js
// Verification for Ephemeral Tab Peek ("Glance") modal lifecycle, security guards, and keybinds

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise Ephemeral Tab Peek ("Glance") regression tests...');

// 1. Static code analysis of modules/overlays/peekModal.js
{
    const source = fs.readFileSync(path.join(__dirname, '../modules/overlays/peekModal.js'), 'utf8');

    assert(
        source.includes("import { destroyGuestWebview, renderWorkspaceUI } from '../webview.js';"),
        'peekModal.js must import destroyGuestWebview and renderWorkspaceUI from ../webview.js'
    );
    assert(
        source.includes("import { getWorkspacePartition, focusActiveWebview, isSafeTabUrl } from '../utils.js';"),
        'peekModal.js must import getWorkspacePartition, focusActiveWebview, and isSafeTabUrl'
    );
    assert(
        source.includes("if (!isSafeTabUrl(targetUrl)) return;"),
        'peekModal.js must guard openPeekModal with isSafeTabUrl'
    );
    assert(
        source.includes("destroyGuestWebview(existingWebview);"),
        'peekModal.js must clean up pre-existing webviews in container before mounting'
    );
    assert(
        source.includes("destroyGuestWebview(modalWebview);"),
        'peekModal.js must destroy modal webview during closePeekModal for zero memory residue'
    );
    assert(
        source.includes("focusActiveWebview();"),
        'peekModal.js must return focus to the underlying page via focusActiveWebview on dismissal'
    );
    assert(
        source.includes("export function promotePeekToTab"),
        'peekModal.js must export promotePeekToTab to support promoting preview to permanent tab'
    );
    assert(
        source.includes("from './glanceWindow.js'"),
        'peekModal.js must import floating window helpers from ./glanceWindow.js'
    );
    assert(
        !source.includes('overlay.onclick'),
        'peekModal.js must not bind click-outside-to-close on overlay'
    );

    const guestActionsSource = fs.readFileSync(path.join(__dirname, '../modules/webview/guestActions.js'), 'utf8');
    assert(
        !guestActionsSource.includes('closePeekModal'),
        'guestActions.js must not close Glance on main-page Escape'
    );

    const cssSource = fs.readFileSync(path.join(__dirname, '../styles/components.css'), 'utf8');
    assert(
        cssSource.includes('body.glance-interacting webview'),
        'components.css must disable webview pointer events during Glance drag/resize'
    );
    assert(
        /\.peek-modal-overlay\s*\{[^}]*pointer-events:\s*none/.test(cssSource),
        'components.css .peek-modal-overlay must set pointer-events: none'
    );

    const preloadSourceForGlance = fs.readFileSync(path.join(__dirname, '../webview-preload.js'), 'utf8');
    assert(
        preloadSourceForGlance.includes("'set-glance-preview'") &&
        preloadSourceForGlance.includes("isGlancePreview") &&
        preloadSourceForGlance.includes("'promote-peek'"),
        'webview-preload.js must register set-glance-preview and dispatch promote-peek only when isGlancePreview is true'
    );

    const tabStripSource = fs.readFileSync(path.join(__dirname, '../modules/webview/tabStrip.js'), 'utf8');
    assert(
        tabStripSource.includes('isPeekPrivatePartition') &&
        tabStripSource.includes('closePeekModal') &&
        tabStripSource.includes('isPeekPrivatePartition() !== isPrivateContext'),
        'tabStrip.js must close Glance on private partition boundary mismatch'
    );

    console.log('✓ peekModal.js imports, memory detachment, and URL guards verified');
}

// 2. Static verification of webview-preload.js and hinter.js
{
    const preloadSource = fs.readFileSync(path.join(__dirname, '../webview-preload.js'), 'utf8');
    const hinterSource = fs.readFileSync(path.join(__dirname, '../hinter.js'), 'utf8');

    // Shift + Click exclusively (no Ctrl + Click for peek)
    assert(
        preloadSource.includes("!e.shiftKey"),
        'webview-preload.js must enforce Shift + Click exclusively for link peek'
    );
    assert(
        preloadSource.includes("'open-peek-preview'"),
        'webview-preload.js must send open-peek-preview via sendToHost'
    );

    // Normal mode gh chord verification
    assert(
        preloadSource.includes("gh: 'trigger-glance-hints'") &&
        preloadSource.includes("now - pendingVimPrefixTime") &&
        preloadSource.includes("sequenceTimeoutMs: 500") &&
        preloadSource.includes("executeVimAction(seqAction)"),
        'webview-preload.js must detect gh chord within 500ms and dispatch trigger-glance-hints'
    );

    // hinter.js glance mode support
    assert(
        hinterSource.includes("mode === 'glance'") &&
        hinterSource.includes('#bb9af7'),
        'hinter.js must support glance mode and style badges with Tokyo Night purple (#bb9af7)'
    );
    assert(
        hinterSource.includes("'mise-glance-request'"),
        'hinter.js must dispatch mise-glance-request on hint activation in glance mode'
    );

    console.log('✓ Preload Shift+Click exclusivity, gh chord, and hinter glance mode verified');
}

// 3. Static verification of modules/webview/factory.js, modules/webview/guestActions.js, renderer.js, and keybinds.js
{
    const factorySource = fs.readFileSync(path.join(__dirname, '../modules/webview/factory.js'), 'utf8');
    const guestActionsSource = fs.readFileSync(path.join(__dirname, '../modules/webview/guestActions.js'), 'utf8');
    const rendererSource = fs.readFileSync(path.join(__dirname, '../renderer.js'), 'utf8');
    const keybindsSource = fs.readFileSync(path.join(__dirname, '../keybinds.js'), 'utf8');
    const paletteSource = fs.readFileSync(path.join(__dirname, '../modules/overlays/commands/navigationCommands.js'), 'utf8');

    assert(
        factorySource.includes("openPeekModal") &&
        factorySource.includes("'open-peek-preview'"),
        'modules/webview/factory.js must handle open-peek-preview IPC message'
    );
    assert(
        guestActionsSource.includes("case 'trigger-glance-hints':"),
        'modules/webview/guestActions.js must handle trigger-glance-hints in handleNormalModeAction'
    );
    assert(
        rendererSource.includes("function triggerGlanceHints()"),
        'renderer.js must implement triggerGlanceHints'
    );
    assert(
        rendererSource.includes("'PeekModalOverlay'"),
        'renderer.js must include PeekModalOverlay in overlayIds list'
    );
    assert(
        keybindsSource.includes("'trigger-glance': 'Ctrl+G'"),
        'keybinds.js must register trigger-glance with default keybind Ctrl+G'
    );
    assert(
        !keybindsSource.includes("'trigger-glance': 'Alt+"),
        'keybinds.js default trigger-glance must not use Alt modifier'
    );
    assert(
        paletteSource.includes("id: 'trigger-glance'"),
        'commandPalette.js must include trigger-glance entry'
    );

    const prefTemplatePath = path.join(__dirname, '../templates/preferences.html');
    const indexSource = fs.existsSync(prefTemplatePath)
        ? fs.readFileSync(prefTemplatePath, 'utf8')
        : fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    assert(
        indexSource.includes(">gh</kbd>"),
        'preferences template must include gh in Vim Modal Navigation reference'
    );

    console.log('✓ modules/webview/factory.js, guestActions.js, renderer.js, keybinds.js, and preferences template verified');
}

// 4. Functional DOM and lifecycle simulation
{
    const peekSource = fs.readFileSync(path.join(__dirname, '../modules/overlays/peekModal.js'), 'utf8');

    let overlayDisplay = 'none';
    let destroyedWebviews = [];
    let focusedActiveWebviewCount = 0;
    let savedSessionState = null;
    let renderedWorkspaceIdx = -1;

    let containerElements = [];
    let innerHTMLValue = '';
    const mockContainer = {
        get innerHTML() { return innerHTMLValue; },
        set innerHTML(val) {
            innerHTMLValue = val;
            if (val === '') containerElements = [];
        },
        querySelector(selector) {
            if (selector === 'webview') {
                return containerElements.find(el => el.tagName === 'WEBVIEW') || null;
            }
            return null;
        },
        appendChild(el) {
            containerElements.push(el);
            return el;
        }
    };

    let showCount = 0;
    let hideCount = 0;
    let attachCount = 0;
    let minimiseCount = 0;
    const insideEl = { id: 'InsidePeekEl' };
    const outsideEl = { id: 'OutsidePageEl' };

    const mockTitle = { textContent: '' };
    const mockUrl = { textContent: '', title: '' };
    const mockCloseBtn = { onclick: null };
    const mockPromoteBtn = { onclick: null };
    const mockBackBtn = { onclick: null };
    const mockForwardBtn = { onclick: null };
    const mockReloadBtn = { onclick: null };
    const mockMinBtn = { onclick: null };

    const mockWinEl = {
        focus() {
            mockDocument.activeElement = insideEl;
        }
    };
    const mockOverlay = {
        style: {
            get display() { return overlayDisplay; },
            set display(val) { overlayDisplay = val; }
        },
        querySelector(sel) {
            if (sel === '.peek-modal-window') return mockWinEl;
            return null;
        },
        contains(el) {
            return el === insideEl;
        }
    };

    const windowListeners = new Map();
    const mockWindow = {
        addEventListener(type, handler) {
            if (!windowListeners.has(type)) windowListeners.set(type, []);
            windowListeners.get(type).push(handler);
        },
        removeEventListener(type, handler) {
            if (!windowListeners.has(type)) return;
            const list = windowListeners.get(type);
            const idx = list.indexOf(handler);
            if (idx !== -1) list.splice(idx, 1);
        },
        dispatchEvent(type, event) {
            const list = windowListeners.get(type) || [];
            for (const handler of [...list]) handler(event);
        },
        miseAPI: {
            getWebviewPreloadPath: () => '/path/to/webview-preload.js',
            saveSession: (s) => { savedSessionState = s; }
        }
    };

    const mockDocument = {
        activeElement: outsideEl,
        getElementById(id) {
            if (id === 'PeekModalOverlay') return mockOverlay;
            if (id === 'PeekModalWebviewContainer') return mockContainer;
            if (id === 'PeekModalTitle') return mockTitle;
            if (id === 'PeekModalUrl') return mockUrl;
            if (id === 'ClosePeekModalBtn') return mockCloseBtn;
            if (id === 'PromotePeekTabBtn') return mockPromoteBtn;
            if (id === 'PeekBackBtn') return mockBackBtn;
            if (id === 'PeekForwardBtn') return mockForwardBtn;
            if (id === 'PeekReloadBtn') return mockReloadBtn;
            if (id === 'MinimisePeekModalBtn') return mockMinBtn;
            return null;
        },
        createElement(tagName) {
            const attrs = new Map();
            const listeners = {};
            const sentMessages = [];
            return {
                tagName: tagName.toUpperCase(),
                style: {},
                sentMessages,
                focusCalled: false,
                setAttribute(k, v) { attrs.set(k, v); },
                getAttribute(k) { return attrs.get(k); },
                send(ch, val) { sentMessages.push([ch, val]); },
                focus() { this.focusCalled = true; },
                addEventListener(evt, fn) {
                    if (!listeners[evt]) listeners[evt] = [];
                    listeners[evt].push(fn);
                },
                _emit(evt, payload) {
                    if (listeners[evt]) listeners[evt].forEach(fn => fn(payload));
                }
            };
        }
    };

    const mockState = {
        globalPrivateModeActive: false,
        sessionState: {
            current_workspace: 'Workspace 1',
            workspaces: { 'Workspace 1': ['https://example.com/initial'] }
        },
        tabPinned: { 'Workspace 1': [false] }
    };

    function mockDestroyGuestWebview(wv) {
        if (wv) {
            wv.__miseDestroyed = true;
            destroyedWebviews.push(wv);
            const idx = containerElements.indexOf(wv);
            if (idx !== -1) containerElements.splice(idx, 1);
        }
    }

    function mockFocusActiveWebview() {
        focusedActiveWebviewCount++;
    }

    function mockIsSafeTabUrl(url) {
        if (typeof url !== 'string' || url.length === 0) return false;
        try {
            const p = new URL(url);
            return p.protocol === 'http:' || p.protocol === 'https:';
        } catch (_) {
            return false;
        }
    }

    function mockGetWorkspacePartition(ws) {
        return ws === 'Private' ? 'MisePrivateProfile' : `persist:workspace_${ws}`;
    }

    function mockRenderWorkspaceUI(idx) {
        renderedWorkspaceIdx = idx;
    }

    const strippedSource = peekSource
        .replace(/import\s+[^;]+;\s*/g, '')
        .replace(/export\s+function/g, 'function');

    const factory = new Function(
        'document', 'window', 'state', 'getWorkspacePartition', 'focusActiveWebview', 'isSafeTabUrl', 'destroyGuestWebview', 'renderWorkspaceUI',
        'attachGlanceWindow', 'showGlanceWindow', 'hideGlanceWindow', 'toggleGlanceMinimise', 'getGlanceMode', 'getGlanceGeometry',
        `${strippedSource}\nreturn { isPeekModalActive, isPeekPrivatePartition, openPeekModal, closePeekModal, promotePeekToTab, restorePeekFromSession };`
    );

    const mockGlanceGeom = { left: 100, top: 80, width: 640, height: 480 };
    const { isPeekModalActive, isPeekPrivatePartition, openPeekModal, closePeekModal, promotePeekToTab, restorePeekFromSession } = factory(
        mockDocument,
        mockWindow,
        mockState,
        mockGetWorkspacePartition,
        mockFocusActiveWebview,
        mockIsSafeTabUrl,
        mockDestroyGuestWebview,
        mockRenderWorkspaceUI,
        () => { attachCount++; },
        () => { showCount++; },
        () => { hideCount++; },
        () => { minimiseCount++; },
        () => 'normal',
        () => mockGlanceGeom
    );

    // 4A: Valid URL opens floating Glance and focuses it
    openPeekModal('https://example.com/peek');
    assert.equal(isPeekModalActive(), true, 'openPeekModal must activate modal overlay');
    assert.equal(isPeekPrivatePartition(), false, 'Normal workspace Glance must not report private partition');
    assert.equal(mockDocument.activeElement, insideEl, 'openPeekModal must focus the Glance window');
    assert.equal(showCount, 1, 'showGlanceWindow must be invoked on open');
    assert.equal(containerElements.length, 1, 'Transient webview must be mounted');
    assert.equal(containerElements[0].getAttribute('src'), 'https://example.com/peek');
    assert.equal(mockUrl.textContent, 'example.com', 'Hostname must be formatted into url element');

    containerElements[0]._emit('dom-ready');
    assert.deepEqual(containerElements[0].sentMessages[0], ['set-glance-preview', true], 'dom-ready must arm Glance guest preload');

    // 4B-pre: Escape and Ctrl+Enter outside Glance do not close or promote it
    assert(windowListeners.has('keydown'), 'Window keydown listener must be attached');
    mockDocument.activeElement = outsideEl;
    mockWindow.dispatchEvent('keydown', { key: 'Escape', preventDefault: () => {} });
    assert.equal(isPeekModalActive(), true, 'Escape outside Glance must leave Glance open');
    mockWindow.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, preventDefault: () => {} });
    assert.equal(isPeekModalActive(), true, 'Ctrl+Enter outside Glance must not promote');

    // 4B: Escape key inside Glance closes it and returns focus without residue
    mockDocument.activeElement = insideEl;
    const escEvent = { key: 'Escape', preventDefault: () => {} };
    mockWindow.dispatchEvent('keydown', escEvent);

    assert.equal(isPeekModalActive(), false, 'Escape key inside Glance must close peek modal');
    assert.equal(hideCount, 1, 'hideGlanceWindow must be invoked on close');
    assert.equal(destroyedWebviews.length, 1, 'Modal webview must be destroyed via destroyGuestWebview');
    assert.equal(mockContainer.innerHTML, '', 'Container must be empty on close');
    assert.equal(focusedActiveWebviewCount, 1, 'focusActiveWebview must be invoked on close');

    // 4C: Malicious/unsafe URLs rejected
    openPeekModal('file:///etc/passwd');
    assert.equal(isPeekModalActive(), false, 'openPeekModal must reject file: scheme');
    openPeekModal('javascript:alert(1)');
    assert.equal(isPeekModalActive(), false, 'openPeekModal must reject javascript: scheme');

    // 4D: Promoting peek to tab via Ctrl+Enter inside Glance appends and invokes imported renderWorkspaceUI
    const focusCountBeforeCtrlPromote = focusedActiveWebviewCount;
    openPeekModal('https://example.com/promoted');
    assert.equal(isPeekModalActive(), true);
    mockWindow.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, preventDefault: () => {} });

    assert.equal(isPeekModalActive(), false, 'Ctrl+Enter inside Glance must close and promote');
    assert.equal(focusedActiveWebviewCount, focusCountBeforeCtrlPromote, 'Promoting peek must skip focusing old tab before renderWorkspaceUI');
    assert.equal(mockState.sessionState.workspaces['Workspace 1'].length, 2, 'Tab must be added to workspace');
    assert.equal(mockState.sessionState.workspaces['Workspace 1'][1], 'https://example.com/promoted');
    assert.equal(renderedWorkspaceIdx, 1, 'Imported renderWorkspaceUI must re-render at new tab index');
    assert.notEqual(savedSessionState, null, 'Session state must be saved');

    // 4E: Promoting peek via guest ipc-message ('promote-peek') invokes imported renderWorkspaceUI
    const focusCountBeforeIpcPromote = focusedActiveWebviewCount;
    openPeekModal('https://example.com/promoted-ipc');
    assert.equal(isPeekModalActive(), true);
    containerElements[0]._emit('ipc-message', { channel: 'normal-mode-action', args: ['promote-peek'] });
    assert.equal(isPeekModalActive(), false, 'Guest promote-peek IPC must close and promote');
    assert.equal(focusedActiveWebviewCount, focusCountBeforeIpcPromote, 'Guest promote-peek must skip focusing old tab before renderWorkspaceUI');
    assert.equal(mockState.sessionState.workspaces['Workspace 1'][2], 'https://example.com/promoted-ipc');
    assert.equal(renderedWorkspaceIdx, 2, 'Imported renderWorkspaceUI must re-render at index 2');

    // 4F: Private partition tracking & session persistence
    mockState.sessionState.current_workspace = 'Private';
    openPeekModal('https://example.com/private-peek');
    assert.equal(isPeekPrivatePartition(), true, 'Private workspace Glance must report private partition');
    assert.equal(mockState.sessionState.glance.open, false, 'Private Glance must never persist open: true');
    assert.equal(mockState.sessionState.glance.url, null, 'Private Glance must never persist URL');
    closePeekModal();
    assert.equal(isPeekPrivatePartition(), false, 'Closing Glance must clear private partition flag');

    mockState.sessionState.current_workspace = 'Workspace 1';
    mockState.globalPrivateModeActive = true;
    openPeekModal('https://example.com/global-private');
    assert.equal(isPeekPrivatePartition(), true, 'Global private mode Glance must report private partition');
    assert.equal(mockState.sessionState.glance.open, false, 'Global private Glance must not persist open: true');
    closePeekModal();
    mockState.globalPrivateModeActive = false;

    // 4G: Non-private Glance persistence and restorePeekFromSession
    openPeekModal('https://example.com/persist-me');
    assert.equal(mockState.sessionState.glance.open, true, 'openPeekModal must persist glance.open = true');
    assert.equal(mockState.sessionState.glance.url, 'https://example.com/persist-me', 'openPeekModal must persist glance.url');
    assert.deepEqual(mockState.sessionState.glance.geometry, mockGlanceGeom, 'openPeekModal must persist glance.geometry');
    closePeekModal();
    assert.equal(mockState.sessionState.glance.open, false, 'closePeekModal must persist glance.open = false');
    assert.equal(mockState.sessionState.glance.url, null, 'closePeekModal must clear glance.url');
    assert.deepEqual(mockState.sessionState.glance.geometry, mockGlanceGeom, 'closePeekModal must preserve glance.geometry');

    mockState.sessionState.glance = {
        open: true,
        url: 'https://example.com/restored',
        mode: 'minimised',
        geometry: { left: 200, top: 120, width: 700, height: 500 }
    };
    assert.equal(restorePeekFromSession(), true, 'restorePeekFromSession must reopen saved non-private Glance');
    assert.equal(isPeekModalActive(), true, 'Glance must be active after restore');
    assert.equal(containerElements[0].getAttribute('src'), 'https://example.com/restored');
    closePeekModal();

    mockState.sessionState.current_workspace = 'Private';
    mockState.sessionState.glance = { open: true, url: 'https://example.com/should-not-restore', mode: 'normal', geometry: null };
    assert.equal(restorePeekFromSession(), false, 'restorePeekFromSession must refuse to restore in Private workspace');
    assert.equal(isPeekModalActive(), false);
    mockState.sessionState.current_workspace = 'Workspace 1';

    mockState.sessionState.glance = { open: true, url: 'javascript:alert(1)', mode: 'normal', geometry: null };
    assert.equal(restorePeekFromSession(), false, 'restorePeekFromSession must reject unsafe URLs');

    console.log('✓ Functional peek modal lifecycle, security filtering, persistence, and tab promotion verified');
}

// 5. glanceWindow.js geometry unit tests
{
    const gwSource = fs.readFileSync(path.join(__dirname, '../modules/overlays/glanceWindow.js'), 'utf8')
        .replace(/import\s+[^;]+;\s*/g, '')
        .replace(/export\s+function/g, 'function');

    const gwFactory = new Function(
        `${gwSource}\nreturn { defaultGlanceGeometry, clampGlanceGeometry, adaptGlanceGeometry };`
    );
    const { defaultGlanceGeometry, clampGlanceGeometry, adaptGlanceGeometry } = gwFactory();

    const tooSmall = clampGlanceGeometry({ left: 10, top: 10, width: 100, height: 80 }, 1280, 800);
    assert.equal(tooSmall.width, 360, 'Minimum width must be enforced at 360px');
    assert.equal(tooSmall.height, 240, 'Minimum height must be enforced at 240px');

    const offTop = clampGlanceGeometry({ left: 50, top: -40, width: 500, height: 400 }, 1280, 800);
    assert.equal(offTop.top, 0, 'Header must not be dragged above top edge');

    const offBottom = clampGlanceGeometry({ left: 50, top: 900, width: 500, height: 400 }, 1280, 800);
    assert.equal(offBottom.top, 760, 'Header must remain visible above bottom edge');

    const offRight = clampGlanceGeometry({ left: 5000, top: 50, width: 500, height: 400 }, 1280, 800);
    assert(offRight.left <= 1280 - 120, 'At least 120px of header must remain visible on right');

    const offLeft = clampGlanceGeometry({ left: -5000, top: 50, width: 500, height: 400 }, 1280, 800);
    assert(offLeft.left >= 120 - 500, 'At least 120px of header must remain visible on left');

    const area = { left: 220, top: 0, width: 1060, height: 772 };
    const def = defaultGlanceGeometry(1280, 800, area);
    assert(def.left >= area.left, 'Default placement must be inside content area');
    assert(def.left + def.width <= area.left + area.width, 'Default placement must stay within content area width');
    assert(def.left > area.left + area.width * 0.2, 'Default placement must be right-aligned');
    assert.equal(def.refVw, 1280, 'Default placement must record reference viewport width');
    assert.equal(def.refVh, 800, 'Default placement must record reference viewport height');

    // Proportional viewport scaling (e.g. shrinking to 2/3 of full screen)
    const fullGeom = { left: 900, top: 120, width: 960, height: 780, refVw: 1920, refVh: 1080 };
    const twoThirds = adaptGlanceGeometry(fullGeom, 1280, 720);
    assert.deepEqual(twoThirds, { left: 600, top: 80, width: 640, height: 520 }, 'Shrinking viewport to 2/3 must scale Glance to 2/3');
    assert(twoThirds.left + twoThirds.width <= 1280 && twoThirds.top + twoThirds.height <= 720, 'Scaled Glance must stay inside 2/3 viewport');

    // Horizontal-only tiling shrink (e.g. half-width split)
    const halfWidth = adaptGlanceGeometry(fullGeom, 960, 1080);
    assert.deepEqual(halfWidth, { left: 450, top: 120, width: 480, height: 780 }, 'Horizontal-only shrink must scale width and left whilst keeping height and top');

    // Small viewport respects minimum dimensions whilst keeping Glance fully visible
    const smallVp = adaptGlanceGeometry(fullGeom, 500, 400);
    assert.equal(smallVp.width, 360, 'Small viewport must respect 360px minimum width');
    assert.equal(smallVp.height, 289, 'Small viewport height must scale proportionally above minimum');
    assert(smallVp.left >= 0 && smallVp.left + smallVp.width <= 500, 'Glance must stay horizontally inside small viewport');
    assert(smallVp.top >= 0 && smallVp.top + smallVp.height <= 400, 'Glance must stay vertically inside small viewport');

    // Ultra-narrow viewport fits without overflowing
    const ultraNarrow = adaptGlanceGeometry(fullGeom, 300, 200);
    assert(ultraNarrow.width <= 300 && ultraNarrow.height <= 200, 'Ultra-narrow viewport must cap Glance within viewport bounds');
    assert(ultraNarrow.left >= 0 && ultraNarrow.left + ultraNarrow.width <= 300, 'Ultra-narrow Glance must not overflow horizontally');
    assert(ultraNarrow.top >= 0 && ultraNarrow.top + ultraNarrow.height <= 200, 'Ultra-narrow Glance must not overflow vertically');

    // Legacy saved geometry without refVw/refVh adapts when overflowing, and stays unchanged when fitting
    const legacyOverflow = adaptGlanceGeometry({ left: 936, top: 146, width: 960, height: 760 }, 1280, 720);
    assert(legacyOverflow.left >= 0 && legacyOverflow.left + legacyOverflow.width <= 1280, 'Legacy overflowing geometry must adapt horizontally');
    assert(legacyOverflow.top >= 0 && legacyOverflow.top + legacyOverflow.height <= 720, 'Legacy overflowing geometry must adapt vertically');
    const legacyFits = adaptGlanceGeometry({ left: 100, top: 80, width: 640, height: 480 }, 1280, 800);
    assert.deepEqual(legacyFits, { left: 100, top: 80, width: 640, height: 480 }, 'Legacy geometry that already fits must remain unchanged');

    console.log('✓ glanceWindow.js clamping, default geometry, and proportional adaptation verified');
}

// 6. sessionStore.js glance sanitisation unit tests
{
    const sessionStore = require('../main/sessionStore.js');
    const geom = { left: 120, top: 60, width: 720, height: 540 };

    const cleanNormal = sessionStore.sanitizeSessionForDisk({
        current_workspace: 'Workspace 1',
        workspaces: { 'Workspace 1': ['https://example.com'] },
        glance: {
            open: true,
            url: 'https://example.com/path?token=secret123&access_token=abc&keep=1',
            mode: 'minimised',
            geometry: geom
        }
    });
    assert.equal(cleanNormal.glance.open, true);
    assert.equal(cleanNormal.glance.mode, 'minimised');
    assert.deepEqual(cleanNormal.glance.geometry, geom);
    assert(!cleanNormal.glance.url.includes('access_token='), 'Sensitive tokens in Glance URL must be scrubbed');

    const cleanPrivate = sessionStore.sanitizeSessionForDisk({
        current_workspace: 'Private',
        workspaces: { 'Workspace 1': ['https://example.com'], Private: ['https://secret.test'] },
        glance: { open: true, url: 'https://secret.test/peek', mode: 'normal', geometry: geom }
    });
    assert.equal(cleanPrivate.glance.open, false, 'Private workspace Glance must not persist open: true to disk');
    assert.equal(cleanPrivate.glance.url, null, 'Private workspace Glance URL must be stripped on disk');
    assert.deepEqual(cleanPrivate.glance.geometry, geom, 'Geometry may still be preserved');

    const geomWithRef = { left: 900, top: 120, width: 960, height: 780, refVw: 1920, refVh: 1080 };
    const cleanWithRef = sessionStore.sanitizeSessionForDisk({
        current_workspace: 'Workspace 1',
        workspaces: { 'Workspace 1': ['https://example.com'] },
        glance: { open: true, url: 'https://example.com/ref', mode: 'normal', geometry: geomWithRef }
    });
    assert.deepEqual(cleanWithRef.glance.geometry, geomWithRef, 'Valid refVw and refVh must be preserved on disk');

    console.log('✓ sessionStore.js glance sanitisation verified');
}

// 7. Deferred native webview focus until dom-ready in modules/utils.js
(async () => {
    const { pathToFileURL } = require('node:url');
    const focusIpcCalls = [];

    const sidebarEl = {
        contains(el) { return el === sidebarEl; }
    };
    const addressBarEl = { style: { display: 'none' } };
    const peekOverlayEl = { style: { display: 'none' } };
    const tabItemEl = { classList: { contains: () => true } };

    global.window = {
        miseAllowWebviewFocus: false,
        miseAPI: {
            focusWebview(wcId) { focusIpcCalls.push(wcId); }
        }
    };
    global.document = {
        activeElement: null,
        body: { classList: { contains: () => false } },
        getElementById(id) {
            if (id === 'Sidebar') return sidebarEl;
            if (id === 'WideAddressBar') return addressBarEl;
            if (id === 'PeekModalOverlay') return peekOverlayEl;
            return null;
        },
        querySelector(sel) {
            if (sel === '#TabList li.selected') return tabItemEl;
            return null;
        },
        querySelectorAll(sel) {
            if (sel === '#TabList li') return [tabItemEl];
            return [];
        }
    };

    const { state } = await import(pathToFileURL(path.join(__dirname, '../modules/state.js')).href);
    const { focusWebviewElement } = await import(pathToFileURL(path.join(__dirname, '../modules/utils.js')).href);

    function createMockWebview(wcId) {
        let ready = false;
        const listeners = {};
        return {
            style: { display: 'flex' },
            __miseDestroyed: false,
            focus() {},
            getWebContentsId() {
                if (!ready) throw new Error('WebView must be attached to the DOM before getWebContentsId');
                return wcId;
            },
            addEventListener(evt, fn) {
                if (!listeners[evt]) listeners[evt] = [];
                listeners[evt].push(fn);
            },
            emitDomReady() {
                ready = true;
                const list = listeners['dom-ready'] ? listeners['dom-ready'].splice(0) : [];
                for (const fn of list) fn();
            }
        };
    }

    state.sessionState = { current_workspace: 'Workspace 1', workspaces: { 'Workspace 1': ['https://example.com'] } };
    state.activeViewsCache = { 'Workspace 1': [] };
    state.dashboardActive = false;
    state.paletteActive = false;
    state.helpActive = false;
    state.preferencesActive = false;
    state.bookmarksActive = false;
    state.historyActive = false;
    state.notesActive = false;
    state.diagnosticsActive = false;
    state.taskManagerActive = false;
    state.securityConsoleActive = false;

    // 7A: Fresh webview defers native focus until dom-ready
    const wv1 = createMockWebview(501);
    state.activeViewsCache['Workspace 1'] = [wv1];
    focusWebviewElement(wv1);
    assert.equal(focusIpcCalls.length, 0, 'focusWebview IPC must not fire before dom-ready');
    wv1.emitDomReady();
    assert.deepEqual(focusIpcCalls, [501], 'focusWebview IPC must fire automatically once dom-ready completes');

    // 7B: Deferred dom-ready focus does not steal focus from sidebar, address bar, Glance, or another tab
    focusIpcCalls.length = 0;
    const wvSidebar = createMockWebview(502);
    state.activeViewsCache['Workspace 1'] = [wvSidebar];
    focusWebviewElement(wvSidebar);
    global.document.activeElement = sidebarEl;
    wvSidebar.emitDomReady();
    assert.equal(focusIpcCalls.length, 0, 'Deferred focus must not steal focus from Sidebar');

    global.document.activeElement = null;
    const wvAddress = createMockWebview(503);
    state.activeViewsCache['Workspace 1'] = [wvAddress];
    focusWebviewElement(wvAddress);
    addressBarEl.style.display = 'block';
    wvAddress.emitDomReady();
    assert.equal(focusIpcCalls.length, 0, 'Deferred focus must not steal focus when address bar is open');
    addressBarEl.style.display = 'none';

    const wvGlance = createMockWebview(504);
    state.activeViewsCache['Workspace 1'] = [wvGlance];
    focusWebviewElement(wvGlance);
    peekOverlayEl.style.display = 'flex';
    wvGlance.emitDomReady();
    assert.equal(focusIpcCalls.length, 0, 'Deferred focus must not steal focus when Glance overlay is visible');
    peekOverlayEl.style.display = 'none';

    const wvOldTab = createMockWebview(505);
    const wvNewTab = createMockWebview(506);
    state.activeViewsCache['Workspace 1'] = [wvNewTab];
    focusWebviewElement(wvOldTab);
    wvOldTab.emitDomReady();
    assert.equal(focusIpcCalls.length, 0, 'Deferred focus must not fire if another tab became active');

    console.log('✓ Deferred dom-ready native webview focus verified');
    console.log('All Mise Ephemeral Tab Peek ("Glance") regression tests passed successfully!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
