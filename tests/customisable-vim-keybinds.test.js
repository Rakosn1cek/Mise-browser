// tests/customisable-vim-keybinds.test.js
// Regression test suite for Customisable Vim-Style NORMAL Mode Keybinds

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const rootDir = path.resolve(__dirname, '..');
const keybinds = require('../keybinds');
const ipcGuard = require('../main/ipcGuard');

console.log('Running Customisable Vim NORMAL Mode Keybinds regression tests...');

// 1. Backwards-compatible loading, schema validation, prefix collisions, and 0600 persistence
{
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-vim-kb-'));
    try {
        const kbFile = path.join(tmpDir, 'keybinds.json');
        fs.writeFileSync(kbFile, JSON.stringify({ 'spawn-tab': 'Ctrl+K' }, null, 4), { mode: 0o600 });

        const loaded = keybinds.initializeKeybinds(tmpDir);
        assert.equal(loaded['spawn-tab'], 'Ctrl+K', 'Existing global keybind must load cleanly');
        assert.equal(loaded.vim, undefined, 'getKeybinds() must not expose vim property into global keybinds map');
        assert.deepEqual(
            keybinds.getVimKeybinds(),
            keybinds.DEFAULT_VIM_KEYBINDS,
            'Missing vim section must default to DEFAULT_VIM_KEYBINDS'
        );

        // Save custom Vim keybinds (case-sensitive r/R, g/G, and 2-key sequence)
        const customVim = {
            ...keybinds.getDefaultVimKeybinds(),
            'scroll-down': 'J',
            'scroll-top': 'zz',
            'toggle-zen-mode': ''
        };
        const saveRes = keybinds.saveVimKeybinds(tmpDir, customVim);
        assert.equal(saveRes.ok, true, 'Valid custom Vim keybinds must save');
        assert.equal(saveRes.compiled.singleKeys.J, 'scroll-down', 'Case-sensitive uppercase J must compile');
        assert.equal(saveRes.compiled.singleKeys.j, undefined, 'Previous default j must be removed when remapped');
        assert.equal(saveRes.compiled.sequences.zz, 'scroll-top', '2-key sequence zz must compile');
        assert.ok(saveRes.compiled.sequencePrefixes.includes('z'), 'Sequence prefix z must be registered');
        assert.equal(saveRes.compiled.sequenceTimeoutMs, 500, 'Sequence timeout must be 500ms');

        // Confirm 0600 permissions and backwards-compatible getKeybinds()
        assert.equal(fs.statSync(kbFile).mode & 0o777, 0o600, 'keybinds.json must preserve mode 0600');
        const diskParsed = JSON.parse(fs.readFileSync(kbFile, 'utf8'));
        assert.equal(diskParsed.vim['scroll-down'], 'J');
        assert.equal(keybinds.getKeybinds().vim, undefined, 'getKeybinds() must remain purely global chords');

        // Reject reserved keys and whitespace
        assert.equal(keybinds.isValidVimBinding('Escape'), false, 'Escape must be rejected');
        assert.equal(keybinds.isValidVimBinding('Tab'), false, 'Tab must be rejected');
        assert.equal(keybinds.isValidVimBinding(' '), false, 'Space must be rejected');
        assert.equal(keybinds.isValidVimBinding('abc'), false, '3-char sequence must be rejected');
        assert.equal(keybinds.isValidVimBinding(''), true, 'Empty string unbind must be allowed');

        // Reject exact duplicates and prefix collisions
        const dupRes = keybinds.saveVimKeybinds(tmpDir, {
            ...keybinds.getDefaultVimKeybinds(),
            'scroll-down': 'k'
        });
        assert.equal(dupRes.ok, false, 'Duplicate single key must be rejected');

        const prefixRes = keybinds.saveVimKeybinds(tmpDir, {
            ...keybinds.getDefaultVimKeybinds(),
            'scroll-down': 'g'
        });
        assert.equal(prefixRes.ok, false, 'Prefix collision with gg/gh must be rejected');

        // h and gh must coexist cleanly (prefix is g, not h)
        const coexistCheck = keybinds.validateVimKeybindsMap(keybinds.getDefaultVimKeybinds());
        assert.equal(coexistCheck.valid, true, 'Default h and gh must coexist without prefix collision');

        // Reset restores defaults and strips custom vim block
        const resetRes = keybinds.resetVimKeybinds(tmpDir);
        assert.equal(resetRes.ok, true, 'resetVimKeybinds must succeed');
        assert.deepEqual(keybinds.getVimKeybinds(), keybinds.DEFAULT_VIM_KEYBINDS);

        console.log('✓ Backend schema, case sensitivity, prefix collision, and 0600 persistence verified');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

// 2. Guest webview-preload.js table-driven dispatcher, timeout, Escape reset, and live IPC update
{
    const preloadSrc = fs.readFileSync(path.join(rootDir, 'webview-preload.js'), 'utf8');
    const listeners = new Map();
    const ipcListeners = new Map();
    const sentToHost = [];
    const scrollCalls = [];

    let fakeNow = 1000;
    const RealDate = Date;
    class FakeDate extends RealDate {
        static now() { return fakeNow; }
    }

    const customBootstrapVim = keybinds.compileVimKeybinds({
        ...keybinds.DEFAULT_VIM_KEYBINDS,
        'scroll-down': 'J',
        'scroll-top': 'tt',
        'scroll-up': ''
    });

    const ctx = {
        window: {
            location: { protocol: 'https:', hostname: 'example.com', href: 'https://example.com/' },
            addEventListener: (type, fn) => {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            },
            scrollBy: (opts) => scrollCalls.push({ type: 'by', opts }),
            scrollTo: (opts) => scrollCalls.push({ type: 'to', opts }),
            innerHeight: 800
        },
        document: {
            activeElement: null,
            documentElement: { scrollHeight: 4000, scrollTop: 0 },
            body: { scrollHeight: 4000, scrollTop: 0 },
            getElementById: () => null,
            addEventListener: (type, fn) => {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            }
        },
        navigator: { clipboard: { writeText: async () => {} } },
        Date: FakeDate,
        URL,
        Set,
        Map,
        Object,
        Array,
        Number,
        String,
        Boolean,
        setTimeout,
        clearTimeout,
        console,
        require: (id) => {
            if (id === 'electron') {
                return {
                    ipcRenderer: {
                        on: (ch, fn) => ipcListeners.set(ch, fn),
                        send: () => {},
                        sendToHost: (ch, ...args) => sentToHost.push({ ch, args }),
                        invoke: async () => customBootstrapVim,
                        sendSync: (ch) => {
                            if (ch === 'get-guest-bootstrap-config') {
                                return {
                                    isTrusted: false,
                                    webrtcPolicy: 'default_public_interface_only',
                                    googleSignInUserAgent: '',
                                    sentinelSocialGuard: false,
                                    pdfViewerPath: '',
                                    errorPagePath: '',
                                    newTabUrl: '',
                                    vimKeybinds: customBootstrapVim
                                };
                            }
                            return null;
                        }
                    },
                    webFrame: { executeJavaScript: () => {} },
                    contextBridge: { exposeInMainWorld: () => {} }
                };
            }
            return require(id);
        }
    };

    vm.runInNewContext(preloadSrc, ctx);

    const keydownHandlers = listeners.get('keydown') || [];
    assert.ok(keydownHandlers.length > 0, 'webview-preload.js must register keydown listener');

    const dispatchKey = (key) => {
        const evt = {
            isTrusted: true,
            key,
            code: `Key${key}`,
            ctrlKey: false,
            altKey: false,
            metaKey: false,
            shiftKey: key.length === 1 && key >= 'A' && key <= 'Z',
            target: { tagName: 'BODY', isContentEditable: false },
            preventDefault: () => {},
            stopPropagation: () => {},
            stopImmediatePropagation: () => {}
        };
        for (const fn of keydownHandlers) fn(evt);
    };

    // Custom single key 'J' scrolls down; unbound 't' does nothing
    dispatchKey('J');
    assert.equal(scrollCalls.length, 1);
    assert.equal(scrollCalls[0].type, 'by');
    assert.equal(scrollCalls[0].opts.top, 80);

    dispatchKey('k');
    assert.equal(scrollCalls.length, 1, 'Unbound k must not scroll up');

    // Custom 2-key sequence 'tt' scrolls to top
    dispatchKey('t');
    fakeNow += 100;
    dispatchKey('t');
    assert.equal(scrollCalls.length, 2);
    assert.equal(scrollCalls[1].type, 'to');
    assert.equal(scrollCalls[1].opts.top, 0);

    // 500ms timeout expires pending prefix
    dispatchKey('t');
    fakeNow += 600;
    dispatchKey('t');
    assert.equal(scrollCalls.length, 2, 'Expired prefix must not trigger sequence');
    dispatchKey('Escape');

    // Escape clears pending prefix
    dispatchKey('t');
    dispatchKey('Escape');
    fakeNow += 50;
    dispatchKey('t');
    assert.equal(scrollCalls.length, 2, 'Escape must clear pending prefix');

    // Live vim-keybinds-updated IPC propagation without tab reload
    const liveUpdateHandler = ipcListeners.get('vim-keybinds-updated');
    assert.equal(typeof liveUpdateHandler, 'function', 'Must listen for vim-keybinds-updated');
    const updatedCompiled = keybinds.compileVimKeybinds({
        ...keybinds.DEFAULT_VIM_KEYBINDS,
        'spawn-tab': 'b'
    });
    liveUpdateHandler({}, updatedCompiled);
    dispatchKey('b');
    assert.ok(
        sentToHost.some((m) => m.ch === 'normal-mode-action' && m.args[0] === 'spawn-tab'),
        'Live update must immediately bind b to spawn-tab'
    );

    console.log('✓ Guest table-driven dispatcher, sequence timeout, Escape reset, and live IPC verified');
}

// 3. IPC guard, preload, and keybindEditor.js pure helpers check
{
    assert.ok(
        ipcGuard.GUEST_CHANNELS.includes('get-compiled-vim-keybinds'),
        'GUEST_CHANNELS must allow get-compiled-vim-keybinds'
    );

    const preloadJs = fs.readFileSync(path.join(rootDir, 'preload.js'), 'utf8');
    for (const apiName of ['getVimKeybinds', 'getDefaultVimKeybinds', 'getVimActionMetadata', 'saveVimKeybinds', 'resetVimKeybinds']) {
        assert.ok(preloadJs.includes(apiName), `preload.js must expose ${apiName}`);
    }

    const mainJs = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
    assert.ok(
        /require\(['"]electron['"]\)/.test(mainJs) && /\bwebContents\b/.test(mainJs.split('\n')[0]),
        'main.js must import webContents from electron'
    );

    const editorSrc = fs.readFileSync(path.join(rootDir, 'modules/overlays/keybindEditor.js'), 'utf8');
    const transformed = editorSrc
        .replace(/import\s*\{[^}]+\}\s*from\s*['"][^'"]+['"];?/g, '')
        .replace(/export\s+async\s+function\s+/g, 'async function ')
        .replace(/export\s+function\s+/g, 'function ');

    const editorMod = {};
    vm.runInNewContext(`${transformed}
        editorMod.validateVimBindingInput = validateVimBindingInput;
        editorMod.findVimCollision = findVimCollision;
    `, {
        editorMod,
        escapeHtml: (s) => String(s),
        loadDynamicKeybinds: async () => {},
        document: { getElementById: () => null, querySelector: () => null },
        window: {},
        Set,
        Map,
        Object,
        Array,
        String,
        Boolean,
        Number,
        setTimeout,
        clearTimeout
    });

    assert.equal(editorMod.validateVimBindingInput('gg').valid, true);
    assert.equal(editorMod.validateVimBindingInput(' ').valid, false);
    const col = editorMod.findVimCollision(keybinds.DEFAULT_VIM_KEYBINDS, 'g', 'scroll-down');
    assert.equal(col.type, 'prefix');
    assert.equal(col.conflictAction, 'scroll-top');

    console.log('✓ IPC guard, preload API, and keybindEditor.js Vim helpers verified');
}

console.log('All Customisable Vim NORMAL Mode Keybinds tests passed.');
