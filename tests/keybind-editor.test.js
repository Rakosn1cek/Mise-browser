// tests/keybind-editor.test.js
// Regression test suite for the in-app Keybind Editor UI, keybinds.js hardening, and capture guards

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const keybinds = require('../keybinds');
const windowManager = require('../main/windowManager');

console.log('Running Mise Keybind Editor & backend regression tests...');

// 1. keybinds.js backend hardening tests
{
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-keybinds-test-'));
    try {
        keybinds.initializeKeybinds(tmpDir);

        // getDefaultKeybinds() returns deep-cloned arrays
        const defaultsA = keybinds.getDefaultKeybinds();
        const defaultsB = keybinds.getDefaultKeybinds();
        assert.ok(Array.isArray(defaultsA['toggle-devtools']), 'toggle-devtools default must be an array');
        defaultsA['toggle-devtools'].push('Ctrl+Alt+Z');
        assert.deepEqual(
            defaultsB['toggle-devtools'],
            keybinds.DEFAULT_KEYBINDS['toggle-devtools'],
            'Mutating getDefaultKeybinds() output must not mutate DEFAULT_KEYBINDS'
        );

        // Invalid payloads must be rejected without modifying disk or memory
        const beforeSave = keybinds.getKeybinds();
        assert.equal(keybinds.saveKeybinds(tmpDir, null), false, 'null payload must be rejected');
        assert.equal(keybinds.saveKeybinds(tmpDir, []), false, 'array payload must be rejected');
        assert.equal(keybinds.saveKeybinds(tmpDir, 'bad'), false, 'string payload must be rejected');
        assert.deepEqual(keybinds.getKeybinds(), beforeSave, 'Rejected saves must not alter activeKeybinds');

        // Prototype pollution keys and unknown action IDs must be ignored
        const polluted = JSON.parse('{"__proto__":{"polluted":true},"unknown-evil-action":"Ctrl+Q","spawn-tab":"Ctrl+Shift+Enter"}');
        assert.equal(keybinds.saveKeybinds(tmpDir, polluted), true, 'Valid actions in payload must save');
        assert.equal(({}).polluted, undefined, 'Prototype pollution must be blocked');
        assert.equal(keybinds.getKeybinds()['unknown-evil-action'], undefined, 'Unknown actions must be stripped');
        assert.equal(keybinds.getKeybinds()['spawn-tab'], 'Ctrl+Shift+Enter', 'Valid remap must persist');

        // File permissions must remain 0600
        const kbFile = path.join(tmpDir, 'keybinds.json');
        assert.equal(fs.statSync(kbFile).mode & 0o777, 0o600, 'keybinds.json must preserve mode 0600');

        // Unbinding an array-default action clears all chords including secondary defaults
        assert.equal(keybinds.saveKeybinds(tmpDir, { ...keybinds.getKeybinds(), 'toggle-devtools': [] }), true);
        assert.deepEqual(keybinds.getKeybinds()['toggle-devtools'], [], 'Unbound array action must remain []');
        assert.equal(
            keybinds.getActionForInput({ type: 'keyDown', key: 'F12', code: 'F12', control: false, shift: false, alt: false, meta: false }),
            null,
            'Secondary F12 binding must be cleared when toggle-devtools is unbound'
        );
        assert.equal(
            keybinds.getActionForInput({ type: 'keyDown', key: 'i', code: 'KeyI', control: true, shift: true, alt: false, meta: false }),
            null,
            'Primary Ctrl+Shift+I binding must be cleared when toggle-devtools is unbound'
        );

        assert.equal(keybinds.saveKeybinds(tmpDir, { ...keybinds.getKeybinds(), 'toggle-devtools': '' }), true);
        assert.deepEqual(keybinds.getKeybinds()['toggle-devtools'], [], 'Empty string unbind for array action must clear defaults');

        // Multi-binding save and input lookup
        assert.equal(keybinds.saveKeybinds(tmpDir, { ...keybinds.getKeybinds(), 'spawn-tab': ['Ctrl+K', 'F6'] }), true);
        assert.deepEqual(keybinds.getKeybinds()['spawn-tab'], ['Ctrl+K', 'F6']);
        assert.equal(
            keybinds.getActionForInput({ type: 'keyDown', key: 'k', code: 'KeyK', control: true, shift: false, alt: false, meta: false }),
            'spawn-tab'
        );
        assert.equal(
            keybinds.getActionForInput({ type: 'keyDown', key: 'F6', code: 'F6', control: false, shift: false, alt: false, meta: false }),
            'spawn-tab'
        );

        // Reload from externally modified disk file
        const diskJson = JSON.parse(fs.readFileSync(kbFile, 'utf8'));
        diskJson['toggle-palette'] = 'Ctrl+Shift+Space';
        fs.writeFileSync(kbFile, JSON.stringify(diskJson, null, 4), { mode: 0o600 });
        const reloaded = keybinds.initializeKeybinds(tmpDir);
        assert.equal(reloaded['toggle-palette'], 'Ctrl+Shift+Space', 'initializeKeybinds must reload changes from disk');

        // Full reset to defaults
        assert.equal(keybinds.saveKeybinds(tmpDir, keybinds.getDefaultKeybinds()), true);
        assert.deepEqual(keybinds.getKeybinds(), keybinds.DEFAULT_KEYBINDS, 'Reset must restore all defaults');

        console.log('✓ keybinds.js hardening, array unbind, multi-binding, and reload verified');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

// 2. Main-process & preload capture suspend and IPC wiring checks
{
    assert.equal(windowManager.isKeybindCaptureActive(), false, 'Capture state must default to false');
    windowManager.setKeybindCaptureActive(true);
    assert.equal(windowManager.isKeybindCaptureActive(), true, 'Capture state must toggle to true');
    windowManager.setKeybindCaptureActive(false);
    assert.equal(windowManager.isKeybindCaptureActive(), false, 'Capture state must reset to false');

    const wmSource = fs.readFileSync(path.join(rootDir, 'main/windowManager.js'), 'utf8');
    const policySource = fs.readFileSync(path.join(rootDir, 'main/webContentsPolicy.js'), 'utf8');
    const mainSource = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
    const preloadSource = fs.readFileSync(path.join(rootDir, 'preload.js'), 'utf8');

    assert(wmSource.includes("ipcMain.on('set-keybind-capture-active'"), 'windowManager.js must register set-keybind-capture-active');
    assert(wmSource.includes('if (keybindCaptureActive || input.type !== \'keyDown\') return;'), 'windowManager.js must suspend global keybinds during capture');
    assert(wmSource.includes("mainWindow.on('blur'"), 'windowManager.js must reset capture flag on window blur');
    assert(policySource.includes('options.isKeybindCaptureActive()'), 'webContentsPolicy.js must suspend guest webview keybinds during capture');
    assert(mainSource.includes("ipcMain.handle('get-default-keybinds'"), 'main.js must expose get-default-keybinds');
    assert(preloadSource.includes("getDefaultKeybinds: () => ipcRenderer.invoke('get-default-keybinds')"), 'preload.js must expose getDefaultKeybinds');
    assert(preloadSource.includes("setKeybindCaptureActive: (active) => ipcRenderer.send('set-keybind-capture-active'"), 'preload.js must expose setKeybindCaptureActive');

    console.log('✓ Main-process capture suspension, blur/close resets, and preload bridge verified');
}

// 3. Renderer keybindEditor.js pure helpers, interactive mock DOM, and commandCatalog tests
function createMockDomEnv() {
    class MockClassList {
        constructor(initial = []) {
            this.set = new Set(initial);
        }
        add(...items) { items.forEach((i) => this.set.add(i)); }
        remove(...items) { items.forEach((i) => this.set.delete(i)); }
        toggle(item, force) {
            if (force === undefined) {
                if (this.set.has(item)) this.set.delete(item);
                else this.set.add(item);
            } else if (force) {
                this.set.add(item);
            } else {
                this.set.delete(item);
            }
        }
        contains(item) { return this.set.has(item); }
    }

    class MockEl {
        constructor(id = '') {
            this.id = id;
            this.value = '';
            this.innerHTML = '';
            this.textContent = '';
            this.style = {};
            this.className = '';
            this.classList = new MockClassList();
            this.listeners = {};
            this.attributes = {};
            this.dataset = {};
            this.focused = false;
            this.children = [];
        }
        addEventListener(type, fn) {
            if (!this.listeners[type]) this.listeners[type] = [];
            this.listeners[type].push(fn);
        }
        dispatchEvent(ev) {
            for (const fn of this.listeners[ev.type] || []) fn(ev);
        }
        setAttribute(k, v) { this.attributes[k] = String(v); }
        getAttribute(k) { return this.attributes[k] ?? null; }
        focus() { this.focused = true; }
        querySelector(sel) {
            if (sel === '.keybinds-capture-pill') {
                return this.innerHTML.includes('keybinds-capture-pill') ? { textContent: '' } : null;
            }
            return null;
        }
        querySelectorAll() { return this.children; }
    }

    const elements = {
        'keybinds-search-input': new MockEl('keybinds-search-input'),
        'keybinds-filter-chips': new MockEl('keybinds-filter-chips'),
        'keybinds-reload-btn': new MockEl('keybinds-reload-btn'),
        'keybinds-reset-all-btn': new MockEl('keybinds-reset-all-btn'),
        'HelpOpenKeybindEditorBtn': new MockEl('HelpOpenKeybindEditorBtn'),
        'keybinds-editor-list': new MockEl('keybinds-editor-list'),
        'keybinds-banner': new MockEl('keybinds-banner'),
        'keybinds-stats-badge': new MockEl('keybinds-stats-badge'),
        'keybinds-conflict-confirm-btn': new MockEl('keybinds-conflict-confirm-btn'),
        'keybinds-conflict-cancel-btn': new MockEl('keybinds-conflict-cancel-btn'),
        'keybinds-reset-confirm-btn': new MockEl('keybinds-reset-confirm-btn'),
        'keybinds-reset-cancel-btn': new MockEl('keybinds-reset-cancel-btn')
    };

    const chipAll = new MockEl();
    chipAll.dataset.kbCategory = 'all';
    chipAll.classList.add('active');
    const chipCustom = new MockEl();
    chipCustom.dataset.kbCategory = 'customised';
    elements['keybinds-filter-chips'].children = [chipAll, chipCustom];

    const windowListeners = {};
    const calls = { captureFlags: [], saves: [], reloads: 0, badgeSyncs: 0, tabSwitches: [] };
    let storedBinds = {
        'spawn-tab': 'Ctrl+T',
        'reload-active-tab': 'Ctrl+R',
        'toggle-devtools': ['Ctrl+Shift+I', 'F12']
    };
    const defaultBinds = {
        'spawn-tab': 'Ctrl+T',
        'reload-active-tab': 'Ctrl+R',
        'toggle-devtools': ['Ctrl+Shift+I', 'F12']
    };
    const metadata = {
        'spawn-tab': { label: 'New Blank Tab', category: 'Navigation & Workspaces' },
        'reload-active-tab': { label: 'Reload Active Tab', category: 'Navigation & Workspaces' },
        'toggle-devtools': { label: 'Toggle Active Webview DevTools', category: 'Web Interaction' },
        'create-workspace': { label: 'Create New Workspace', category: 'Workspaces & Dashboard' }
    };

    global.document = {
        readyState: 'loading',
        addEventListener() {},
        getElementById(id) { return elements[id] || null; },
        querySelector(sel) {
            if (sel === '#keybinds-editor-list .keybinds-capture-pill') {
                return elements['keybinds-editor-list'].querySelector('.keybinds-capture-pill');
            }
            return null;
        },
        querySelectorAll() { return []; }
    };

    global.window = {
        addEventListener(type, fn) {
            if (!windowListeners[type]) windowListeners[type] = [];
            windowListeners[type].push(fn);
        },
        removeEventListener(type, fn) {
            if (!windowListeners[type]) return;
            windowListeners[type] = windowListeners[type].filter((h) => h !== fn);
        },
        dispatchWindowKeyDown(ev) {
            for (const fn of [...(windowListeners.keydown || [])]) fn(ev);
        },
        switchPreferencesTab(id) {
            calls.tabSwitches.push(id);
        },
        syncShortcutReferenceBadges() {
            calls.badgeSyncs += 1;
        },
        miseAPI: {
            getKeybinds: async () => ({ ...storedBinds }),
            getDefaultKeybinds: async () => ({ ...defaultBinds }),
            getActionMetadata: async () => ({ ...metadata }),
            saveKeybinds: async (next) => {
                calls.saves.push(next);
                storedBinds = { ...next };
                return true;
            },
            reloadKeybinds: async () => {
                calls.reloads += 1;
                storedBinds = { ...storedBinds, 'reload-active-tab': 'F5' };
                return { ...storedBinds };
            },
            setKeybindCaptureActive: (active) => {
                calls.captureFlags.push(Boolean(active));
            }
        }
    };

    return { elements, calls, chipCustom, getStoredBinds: () => storedBinds };
}

async function runAsyncTests() {
    const env = createMockDomEnv();
    const editor = await import('../modules/overlays/keybindEditor.js');
    const catalog = await import('../modules/overlays/commandCatalog.js');

    // 3a. Parity between keyboardEventToCombo() and keybinds.inputEventToKeyCombination()
    const eventCases = [
        {
            dom: { key: 't', code: 'KeyT', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: 't', code: 'KeyT', control: true, shift: false, alt: false, meta: false },
            expected: 'Ctrl+T'
        },
        {
            dom: { key: 'I', code: 'KeyI', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: 'I', code: 'KeyI', control: true, shift: true, alt: false, meta: false },
            expected: 'Ctrl+Shift+I'
        },
        {
            dom: { key: 'F12', code: 'F12', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: 'F12', code: 'F12', control: false, shift: false, alt: false, meta: false },
            expected: 'F12'
        },
        {
            dom: { key: 'F1', code: 'F1', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: 'F1', code: 'F1', control: false, shift: false, alt: false, meta: false },
            expected: 'F1'
        },
        {
            dom: { key: '+', code: 'Equal', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: '+', code: 'Equal', control: true, shift: true, alt: false, meta: false },
            expected: 'Ctrl+Shift+Plus'
        },
        {
            dom: { key: '+', code: 'NumpadAdd', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: '+', code: 'NumpadAdd', control: true, shift: false, alt: false, meta: false },
            expected: 'Ctrl+Plus'
        },
        {
            dom: { key: '-', code: 'NumpadSubtract', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: '-', code: 'NumpadSubtract', control: true, shift: false, alt: false, meta: false },
            expected: 'Ctrl+-'
        },
        {
            dom: { key: ' ', code: 'Space', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: ' ', code: 'Space', control: true, shift: false, alt: false, meta: false },
            expected: 'Ctrl+Space'
        },
        {
            dom: { key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: 'Tab', code: 'Tab', control: true, shift: false, alt: false, meta: false },
            expected: 'Ctrl+Tab'
        },
        {
            dom: { key: 'Enter', code: 'Enter', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: 'Enter', code: 'Enter', control: true, shift: false, alt: false, meta: false },
            expected: 'Ctrl+Enter'
        },
        {
            dom: { key: 'Delete', code: 'Delete', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: 'Delete', code: 'Delete', control: true, shift: false, alt: false, meta: false },
            expected: 'Ctrl+Delete'
        },
        {
            dom: { key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: '!', code: 'Digit1', control: true, shift: true, alt: false, meta: false },
            expected: 'Ctrl+Shift+1'
        },
        {
            dom: { key: 'Control', code: 'ControlLeft', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
            main: { type: 'keyDown', key: 'Control', code: 'ControlLeft', control: true, shift: false, alt: false, meta: false },
            expected: ''
        }
    ];

    for (const tc of eventCases) {
        const domCombo = editor.keyboardEventToCombo(tc.dom);
        const mainCombo = keybinds.inputEventToKeyCombination(tc.main);
        assert.equal(domCombo, tc.expected, `DOM combo mismatch for ${tc.dom.code}`);
        assert.equal(domCombo, mainCombo, `DOM and main-process normalisation must match for ${tc.dom.code}`);
    }
    console.log('✓ keyboardEventToCombo() matches keybinds.inputEventToKeyCombination() across 13 cases');

    // 3b. Validation, conflict, and equality helpers
    assert.equal(editor.validateCapturedCombo('').valid, false);
    assert.equal(editor.validateCapturedCombo('A').valid, false);
    assert.equal(editor.validateCapturedCombo('1').valid, false);
    assert.equal(editor.validateCapturedCombo('Space').valid, false);
    assert.equal(editor.validateCapturedCombo('Shift+A').valid, false);
    assert.equal(editor.validateCapturedCombo('Escape').valid, false);
    assert.equal(editor.validateCapturedCombo('Ctrl+T').valid, true);
    assert.equal(editor.validateCapturedCombo('F9').valid, true);
    assert.equal(editor.validateCapturedCombo('Meta+K').valid, true);
    assert.match(editor.validateCapturedCombo('Alt+T').warning, /Alt chords/);
    assert.match(editor.validateCapturedCombo('Ctrl+C').warning, /editing shortcut/);

    assert.equal(editor.bindingsEqual(['Ctrl+Shift+I', 'F12'], ['ctrl+shift+i', 'f12']), true);
    assert.equal(editor.bindingsEqual('Ctrl+T', ['Ctrl+T']), true);
    assert.equal(editor.bindingsEqual('Ctrl+T', ''), false);

    const conflictRes = editor.findConflict({ 'spawn-tab': 'Ctrl+T', 'toggle-devtools': ['Ctrl+Shift+I', 'F12'] }, 'f12', 'spawn-tab');
    assert.equal(conflictRes?.action, 'toggle-devtools');
    assert.equal(editor.findConflict({ 'spawn-tab': 'Ctrl+T' }, 'Ctrl+T', 'spawn-tab'), null);
    console.log('✓ Validation, equality, and conflict detection helpers verified');

    // 3c. Interactive controller workflow tests
    editor.initKeybindEditor();
    await editor.renderKeybindEditorView();

    const listEl = env.elements['keybinds-editor-list'];
    assert(listEl.innerHTML.includes('New Blank Tab'), 'Editor list must render action labels');
    assert(listEl.innerHTML.includes('Create New Workspace'), 'Editor list must include unbound metadata actions');
    assert.equal(env.elements['keybinds-stats-badge'].textContent, '4 actions | 0 customised');

    // Filter by search
    env.elements['keybinds-search-input'].value = 'devtools';
    env.elements['keybinds-search-input'].dispatchEvent({ type: 'input', target: env.elements['keybinds-search-input'] });
    assert(listEl.innerHTML.includes('Toggle Active Webview DevTools'));
    assert(!listEl.innerHTML.includes('New Blank Tab'));
    env.elements['keybinds-search-input'].value = '';
    env.elements['keybinds-search-input'].dispatchEvent({ type: 'input', target: env.elements['keybinds-search-input'] });

    // Start capture and cancel with Escape
    editor.startKeybindCapture('spawn-tab', 0);
    assert.equal(editor.isKeybindCapturing(), true);
    assert.equal(env.calls.captureFlags[env.calls.captureFlags.length - 1], true);
    global.window.dispatchWindowKeyDown({
        key: 'Escape', code: 'Escape', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false,
        preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}
    });
    assert.equal(editor.isKeybindCapturing(), false);
    assert.equal(env.calls.captureFlags[env.calls.captureFlags.length - 1], false);

    // Valid chord capture -> saves immediately
    editor.startKeybindCapture('spawn-tab', 0);
    global.window.dispatchWindowKeyDown({
        key: 'k', code: 'KeyK', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false,
        preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(env.getStoredBinds()['spawn-tab'], 'Ctrl+K', 'Captured Ctrl+K must save immediately');
    assert.ok(env.calls.badgeSyncs >= 1, 'Help shortcut badges must sync on save');

    // Conflict capture -> Reassign button moves chord
    editor.startKeybindCapture('spawn-tab', 0);
    global.window.dispatchWindowKeyDown({
        key: 'r', code: 'KeyR', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false,
        preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}
    });
    assert.equal(env.elements['keybinds-banner'].className, 'keybinds-banner is-conflict');
    assert.equal(typeof env.elements['keybinds-conflict-confirm-btn'].onclick, 'function');
    await env.elements['keybinds-conflict-confirm-btn'].onclick();
    assert.equal(env.getStoredBinds()['spawn-tab'], 'Ctrl+R', 'Reassign must assign chord to target action');
    assert.equal(env.getStoredBinds()['reload-active-tab'], '', 'Reassign must clear chord from previous action');

    // Customised filter chip shows modified actions only
    env.elements['keybinds-filter-chips'].dispatchEvent({
        type: 'click',
        target: { closest: () => env.chipCustom }
    });
    assert(listEl.innerHTML.includes('New Blank Tab'));
    assert(!listEl.innerHTML.includes('Toggle Active Webview DevTools'));

    // Remove a chord chip from toggle-devtools
    listEl.dispatchEvent({
        type: 'click',
        target: { closest: () => ({ dataset: { kbOp: 'remove', action: 'toggle-devtools', slot: '1' } }) }
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(env.getStoredBinds()['toggle-devtools'], ['Ctrl+Shift+I'], 'Removing slot 1 must keep Ctrl+Shift+I');

    // Per-action reset
    listEl.dispatchEvent({
        type: 'click',
        target: { closest: () => ({ dataset: { kbOp: 'reset', action: 'toggle-devtools' } }) }
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(env.getStoredBinds()['toggle-devtools'], ['Ctrl+Shift+I', 'F12'], 'Per-action reset must restore defaults');

    // Reload from disk
    env.elements['keybinds-reload-btn'].dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(env.calls.reloads, 1, 'Reload button must invoke reloadKeybinds');

    // Reset All confirmation flow
    env.elements['keybinds-reset-all-btn'].dispatchEvent({ type: 'click' });
    assert.equal(env.elements['keybinds-banner'].className, 'keybinds-banner is-reset-confirm');
    await env.elements['keybinds-reset-confirm-btn'].onclick();
    assert.deepEqual(env.getStoredBinds(), {
        'spawn-tab': 'Ctrl+T',
        'reload-active-tab': 'Ctrl+R',
        'toggle-devtools': ['Ctrl+Shift+I', 'F12']
    });

    // Help tab jump button
    env.elements['HelpOpenKeybindEditorBtn'].dispatchEvent({ type: 'click' });
    assert.deepEqual(env.calls.tabSwitches, ['tab-keybinds']);

    // 3d. commandCatalog getCommandShortcut respects explicitly unbound overrides
    global.window.miseAPI.getKeybinds = async () => ({ 'spawn-tab': '' });
    await catalog.loadDynamicKeybinds();
    assert.equal(
        catalog.getCommandShortcut({ actionId: 'spawn-tab', shortcut: 'Ctrl+T' }),
        '',
        'getCommandShortcut must return empty string when action is explicitly unbound'
    );
    assert.equal(
        catalog.getCommandShortcut({ actionId: 'toggle-address', shortcut: 'Ctrl+L' }),
        'Ctrl+L',
        'getCommandShortcut must fall back to static shortcut when not overridden'
    );

    console.log('✓ Interactive Keybind Editor lifecycle and commandCatalog unbound handling verified');

    // 4. Static template, CSS, line-budget, and zero-double-dash checks
    const prefHtml = fs.readFileSync(path.join(rootDir, 'templates/preferences.html'), 'utf8');
    assert(prefHtml.includes('id="tab-btn-keybinds"'), 'preferences.html must define #tab-btn-keybinds');
    assert(prefHtml.includes('id="tab-keybinds" role="tabpanel"'), 'preferences.html must define #tab-keybinds');
    assert(prefHtml.includes('id="HelpOpenKeybindEditorBtn"'), 'preferences.html must define #HelpOpenKeybindEditorBtn');

    const overlaysCss = fs.readFileSync(path.join(rootDir, 'styles/overlays.css'), 'utf8');
    assert(overlaysCss.includes("@import './overlays/keybindEditor.css';"), 'styles/overlays.css must import keybindEditor.css');

    const styleFiles = [
        'keybinds.js',
        'modules/overlays/keybindEditor.js',
        'modules/overlays/preferences.js',
        'styles/overlays/keybindEditor.css',
        'docs/reference/keybinds.md'
    ];
    const doubleDash = '-'.repeat(2);
    for (const rel of styleFiles) {
        const text = fs.readFileSync(path.join(rootDir, rel), 'utf8');
        assert(!text.includes('\u2014'), `${rel} must not contain em dashes`);
        if (!rel.endsWith('.css')) {
            const lines = text.split('\n');
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                if (rel.endsWith('.md')) {
                    const trimmed = line.trim();
                    if (/^[-|: ]+$/.test(trimmed)) continue;
                    assert(!line.includes(doubleDash), `${rel}:${i + 1} must not contain double dashes`);
                } else if (/^\s*\/\//.test(line)) {
                    assert(!line.includes(doubleDash), `${rel}:${i + 1} must not contain double dashes`);
                }
            }
        }
    }

    const prefLines = fs.readFileSync(path.join(rootDir, 'modules/overlays/preferences.js'), 'utf8').trimEnd().split('\n').length;
    assert(prefLines < 950, `preferences.js must remain under 950 lines (currently ${prefLines})`);
    const mainLines = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8').trimEnd().split('\n').length;
    assert(mainLines <= 550, `main.js must remain <= 550 lines (currently ${mainLines})`);

    console.log('✓ Template, CSS, line budgets, and style rules verified');
    console.log('All Keybind Editor & backend regression tests passed successfully!');
}

runAsyncTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
