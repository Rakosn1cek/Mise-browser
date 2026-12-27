// tests/sidebar-resize.test.js
// Verification for Drag-to-Resize Sidebar & Compact Pinned Tabs

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

console.log('Running Mise sidebar resize and compact pinned tabs tests...');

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

function createMockElement(id, initialClasses = []) {
    const listeners = new Map();
    const capturedPointers = new Set();
    return {
        id,
        style: {},
        capturedPointers,
        classList: createClassList(initialClasses),
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        dispatchEvent(event) {
            const fns = listeners.get(event.type) || [];
            for (const fn of fns) fn(event);
        },
        setPointerCapture(pointerId) {
            capturedPointers.add(pointerId);
        },
        releasePointerCapture(pointerId) {
            capturedPointers.delete(pointerId);
        },
        focus() { global.document.activeElement = this; },
        closest() { return null; },
        querySelector() { return null; },
        setAttribute() {},
        getAttribute() { return null; }
    };
}

// 1. Config schema, clamping, and validation
{
    const mockElectron = {
        app: {
            getPath: () => os.tmpdir(),
            relaunch: () => {},
            quit: () => {}
        },
        dialog: { showMessageBox: async () => ({ response: 0 }) }
    };

    const origLoad = Module._load;
    Module._load = function (request) {
        if (request === 'electron') return mockElectron;
        return origLoad.apply(this, arguments);
    };

    try {
        const configMod = require(path.join(rootDir, 'main', 'config.js'));
        assert.equal(configMod.DEFAULT_CONFIG.sidebar_width, 260, 'DEFAULT_CONFIG.sidebar_width must be 260');
        assert.equal(configMod.clampSidebarWidth(100), 180, 'clampSidebarWidth must clamp values below 180');
        assert.equal(configMod.clampSidebarWidth(600), 420, 'clampSidebarWidth must clamp values above 420');
        assert.equal(configMod.clampSidebarWidth(299.6), 300, 'clampSidebarWidth must round decimals');
        assert.equal(configMod.clampSidebarWidth('300'), 260, 'clampSidebarWidth must fall back to 260 for non-numbers');

        const { clean: lowClean, rejected: lowRejected } = configMod.validateConfigPatch({ sidebar_width: 120 });
        assert.equal(lowClean.sidebar_width, 180, 'validateConfigPatch must clamp sidebar_width < 180 to 180');
        assert.equal(lowRejected.length, 0);

        const { clean: highClean } = configMod.validateConfigPatch({ sidebar_width: 500 });
        assert.equal(highClean.sidebar_width, 420, 'validateConfigPatch must clamp sidebar_width > 420 to 420');

        for (const badValue of ['300', null, NaN, Infinity]) {
            const { clean, rejected } = configMod.validateConfigPatch({ sidebar_width: badValue });
            assert.equal(clean.sidebar_width, undefined, `validateConfigPatch must reject invalid sidebar_width: ${badValue}`);
            assert(rejected.includes('sidebar_width'));
        }
        console.log('✓ main/config.js sidebar_width defaults, clamping, and validation verified');
    } finally {
        Module._load = origLoad;
    }
}

// 2. Static contracts and line budgets
{
    const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const rendererJs = fs.readFileSync(path.join(rootDir, 'renderer.js'), 'utf8');
    const mainJs = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
    const sidebarCss = fs.readFileSync(path.join(rootDir, 'styles', 'sidebar.css'), 'utf8');
    const navCommandsJs = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'commands', 'navigationCommands.js'), 'utf8');

    assert(indexHtml.split('\n').length < 260, 'index.html must remain strictly under 260 lines');
    assert(rendererJs.split('\n').length < 280, 'renderer.js must remain strictly under 280 lines');
    assert(mainJs.split('\n').length < 600, 'main.js must remain strictly under 600 lines');

    assert(indexHtml.includes('id="SidebarResizeHandle"'), 'index.html must include #SidebarResizeHandle inside #Sidebar');

    assert(sidebarCss.includes('var(--sidebar-width, 260px)'), 'styles/sidebar.css must use var(--sidebar-width, 260px)');
    assert(!/\b(?:min-|max-)?width:\s*260px\s*;/.test(sidebarCss), 'styles/sidebar.css must not hardcode 260px sidebar widths');
    assert(!sidebarCss.includes('calc(100vw - 260px)'), 'styles/sidebar.css must not hardcode calc(100vw - 260px)');
    assert(sidebarCss.includes('.sidebar-resize-handle'), 'styles/sidebar.css must style .sidebar-resize-handle');
    assert(
        /body\.sidebar-resizing[\s\S]*transition:\s*none\s*!important/.test(sidebarCss),
        'styles/sidebar.css must disable transitions while body.sidebar-resizing is active'
    );
    assert(
        /body\.sidebar-resizing\s+#webview-container[\s\S]*pointer-events:\s*none\s*!important/.test(sidebarCss),
        'styles/sidebar.css must suppress webview pointer-events while resizing'
    );
    assert(
        /\.bottom-theme-layout\s*\{[^}]*flex-wrap:\s*wrap;[^}]*gap:\s*6px;/s.test(sidebarCss),
        'styles/sidebar.css .bottom-theme-layout must wrap at narrow widths whilst keeping gap: 6px'
    );
    assert(
        /#TabList\s+li\.tab-pinned\s*\{[^}]*padding:\s*3px\s+8px;/s.test(sidebarCss),
        'styles/sidebar.css #TabList li.tab-pinned must use compact 3px 8px padding'
    );

    assert(!navCommandsJs.includes("id: 'reset-sidebar-width'"), 'reset-sidebar-width is consolidated out of Command Palette');
    assert(!navCommandsJs.includes('220px') && !navCommandsJs.includes('48px'), 'navigationCommands.js must not contain stale 220px/48px copy');
    console.log('✓ Static contracts, CSS rules, and line budgets verified');
}

// 3. Functional drag lifecycle, viewport clamping, and double-click reset
async function runFunctionalTests() {
    const cssProps = new Map();
    const savedPatches = [];

    const sidebar = createMockElement('Sidebar');
    const resizeHandle = createMockElement('SidebarResizeHandle');
    const pinBtn = createMockElement('pin-sidebar-btn');

    const elements = {
        Sidebar: sidebar,
        SidebarResizeHandle: resizeHandle,
        'pin-sidebar-btn': pinBtn
    };

    global.window = {
        innerWidth: 1400,
        addEventListener() {},
        miseAPI: {
            updateBrowserSettings: async (patch) => {
                savedPatches.push(patch);
                return { success: true };
            }
        }
    };

    global.document = {
        activeElement: null,
        body: {
            classList: createClassList(['dark-mode', 'sidebar-auto-collapse'])
        },
        documentElement: {
            style: {
                setProperty(name, value) {
                    cssProps.set(name, value);
                }
            }
        },
        getElementById(id) {
            return elements[id] || null;
        },
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };

    const controllerUrl = pathToFileURL(path.join(rootDir, 'modules', 'renderer', 'sidebarController.js')).href;
    const { applySidebarWidth, resetSidebarWidth, setupSidebarListeners } = await import(controllerUrl);

    assert.equal(applySidebarWidth(320), 320);
    assert.equal(cssProps.get('--sidebar-width'), '320px');

    // Viewport cap (40vw of 800 = 320)
    global.window.innerWidth = 800;
    assert.equal(applySidebarWidth(400), 320, 'applySidebarWidth must cap width at 40vw on narrow viewports');
    assert.equal(cssProps.get('--sidebar-width'), '320px');
    assert.equal(applySidebarWidth(100), 180, 'applySidebarWidth must clamp to 180px minimum');
    assert.equal(cssProps.get('--sidebar-width'), '180px');

    // Restore wide viewport for drag test
    global.window.innerWidth = 1400;
    setupSidebarListeners();

    resizeHandle.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        pointerId: 7,
        clientX: 260,
        preventDefault() {}
    });

    assert(global.document.body.classList.contains('sidebar-resizing'), 'pointerdown must add body.sidebar-resizing');
    assert(resizeHandle.capturedPointers.has(7), 'pointerdown must capture pointerId');
    assert(sidebar.classList.contains('expanded'), 'pointerdown must keep auto-collapse sidebar expanded during drag');

    resizeHandle.dispatchEvent({ type: 'pointermove', clientX: 300 });
    resizeHandle.dispatchEvent({ type: 'pointermove', clientX: 345 });
    assert.equal(cssProps.get('--sidebar-width'), '345px', 'pointermove must update --sidebar-width live');
    assert.equal(savedPatches.length, 0, 'pointermove must not persist settings before pointerup');

    resizeHandle.dispatchEvent({ type: 'pointerup', pointerId: 7 });
    assert(!global.document.body.classList.contains('sidebar-resizing'), 'pointerup must clear body.sidebar-resizing');
    assert(!resizeHandle.capturedPointers.has(7), 'pointerup must release pointer capture');
    assert(!sidebar.classList.contains('expanded'), 'pointerup must restore auto-collapse expanded state');
    assert.deepEqual(savedPatches, [{ sidebar_width: 345 }], 'pointerup must persist final sidebar_width once');

    // Double-click reset
    resizeHandle.dispatchEvent({ type: 'dblclick', preventDefault() {} });
    await Promise.resolve();
    assert.equal(cssProps.get('--sidebar-width'), '260px', 'dblclick must reset --sidebar-width to 260px');
    assert.deepEqual(savedPatches, [{ sidebar_width: 345 }, { sidebar_width: 260 }], 'dblclick must persist default width');

    // Direct resetSidebarWidth helper
    applySidebarWidth(380);
    const resetVal = await resetSidebarWidth();
    assert.equal(resetVal, 260);
    assert.equal(cssProps.get('--sidebar-width'), '260px');

    console.log('✓ Drag lifecycle, viewport clamping, and double-click reset verified');
}

runFunctionalTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
