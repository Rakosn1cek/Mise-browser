// tests/user-content-manager-phase3.test.js
// Regression tests for User Scripts and Styles Manager Phase 3

'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.resolve(__dirname, '..');

function runWithMockedElectron(fn) {
    const originalLoad = Module._load;
    const mockElectron = {
        app: { on: () => {} },
        shell: { openPath: async () => '' },
        ipcMain: { handle: () => {} },
        dialog: { showOpenDialog: async () => ({ canceled: true }) }
    };
    Module._load = function (request) {
        if (request === 'electron') return mockElectron;
        return originalLoad.apply(this, arguments);
    };
    try {
        return fn();
    } finally {
        Module._load = originalLoad;
    }
}

async function runTests() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-uc-phase3-'));
    try {
        const parser = require('../main/userContent/metadataParser');
        const depCache = require('../main/userContent/depCache');
        const loader = runWithMockedElectron(() => require('../main/userContent/loader'));
        const installer = runWithMockedElectron(() => require('../main/userContent/installer'));
        const { buildUserScriptWrapper } = await import('../modules/userScriptShim.js');

        // 1. Metadata parsing for @require, @resource, @noframes, @updateURL, @downloadURL
        const scriptCode = [
            '// ==UserScript==',
            '// @name Complex Script',
            '// @version 1.0',
            '// @match https://example.com/*',
            '// @require https://cdn.example.com/lib.js',
            '// @resource myCss https://cdn.example.com/theme.css',
            '// @noframes',
            '// @updateURL https://cdn.example.com/complex.user.js',
            '// @downloadURL https://cdn.example.com/complex.user.js',
            '// @run-at document-start',
            '// ==/UserScript==',
            'console.log(GM_getResourceText("myCss"));'
        ].join('\n');

        const meta = parser.parseUserScriptMetadata(scriptCode, 'complex.user.js');
        assert.deepStrictEqual(meta.requires, ['https://cdn.example.com/lib.js']);
        assert.deepStrictEqual(meta.resources, [{ name: 'myCss', url: 'https://cdn.example.com/theme.css' }]);
        assert.strictEqual(meta.noframes, true);
        assert.strictEqual(meta.updateUrl, 'https://cdn.example.com/complex.user.js');
        assert.strictEqual(meta.downloadUrl, 'https://cdn.example.com/complex.user.js');
        assert.strictEqual(meta.runAt, 'document-start');

        // 2. Hash-pinned @require and @resource cache + fail-closed tamper check
        depCache.configureDepCache(tmpDir);
        const mockFetch = async (url) => {
            if (url.endsWith('lib.js')) {
                return {
                    ok: true,
                    status: 200,
                    headers: { get: () => 'application/javascript' },
                    arrayBuffer: async () => Buffer.from('var LIB_LOADED = true;')
                };
            }
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'text/css' },
                arrayBuffer: async () => Buffer.from('body { color: blue; }')
            };
        };

        const cached = await depCache.cacheDependenciesForScript('complex.user.js', meta, mockFetch);
        assert.strictEqual(cached.requires.length, 1);
        assert.strictEqual(cached.resources.length, 1);

        const loadedDeps = depCache.loadPinnedDependenciesForScript('complex.user.js');
        assert.strictEqual(loadedDeps.ok, true);
        assert.strictEqual(loadedDeps.requires[0], 'var LIB_LOADED = true;');
        assert.strictEqual(loadedDeps.resources.myCss.text, 'body { color: blue; }');
        assert.ok(loadedDeps.resources.myCss.dataUrl.startsWith('data:text/css;base64,'));

        // Tamper with cached .dep file and verify fail-closed rejection
        const depFilePath = path.join(tmpDir, 'script-deps', cached.requires[0].cacheFile);
        fs.writeFileSync(depFilePath, 'tampered();', 'utf8');
        const tamperedDeps = depCache.loadPinnedDependenciesForScript('complex.user.js');
        assert.strictEqual(tamperedDeps.ok, false);
        assert.ok(tamperedDeps.integrityError.includes('SHA-256 mismatch'));

        // Restore valid cache for loader test
        await depCache.cacheDependenciesForScript('complex.user.js', meta, mockFetch);

        // 3. Shim includes pinned @require code, GM_getResource*, and GM_registerMenuCommand bridge
        const wrapper = buildUserScriptWrapper({
            name: 'Complex Script',
            scriptId: 'complex.user',
            code: 'console.log(1);',
            meta,
            pinnedRequires: ['var LIB_LOADED = true;'],
            pinnedResources: loadedDeps.resources
        }, '1.16.1');
        assert.ok(wrapper.includes('var LIB_LOADED = true;'));
        assert.ok(wrapper.includes('GM_getResourceText'));
        assert.ok(wrapper.includes('GM_getResourceURL'));
        assert.ok(wrapper.includes('__miseMenuCommands__'));

        // 4. Per-workspace overrides & Private workspace isolation
        const scriptsDir = path.join(tmpDir, 'scripts');
        const stylesDir = path.join(tmpDir, 'styles');
        fs.mkdirSync(scriptsDir, { recursive: true });
        fs.mkdirSync(stylesDir, { recursive: true });
        fs.writeFileSync(path.join(scriptsDir, 'complex.user.js'), scriptCode, 'utf8');
        fs.writeFileSync(path.join(stylesDir, 'style.user.css'), '/* ==UserStyle==\n@name S\n@match https://example.com/*\n==/UserStyle== */\nbody{}', 'utf8');

        loader.configureLoader(tmpDir, null);
        loader.reloadScripts();
        loader.reloadStyles();

        loader.setWorkspaceItemOverride('Work', 'script', 'complex.user.js', false);
        assert.strictEqual(loader.getMatchingUserContent('https://example.com/a', { workspace: 'Work' }).scripts.length, 0);
        assert.strictEqual(loader.getMatchingUserContent('https://example.com/a', { workspace: 'Personal' }).scripts.length, 1);

        // Private workspace never executes scripts even if override attempted, while styles remain active
        assert.throws(() => loader.setWorkspaceItemOverride('Private', 'script', 'complex.user.js', true));
        const privateContent = loader.getMatchingUserContent('https://example.com/a', { workspace: 'Private' });
        assert.strictEqual(privateContent.scripts.length, 0);
        assert.strictEqual(privateContent.styles.length, 1);

        // 5. Simple diff & manual update check
        const diff = installer.buildSimpleLineDiff('line1\nline2', 'line1\nline2-updated');
        assert.ok(diff.includes('- line2'));
        assert.ok(diff.includes('+ line2-updated'));

        const updateRes = await installer.checkUserScriptUpdate('complex.user.js', async () => ({
            ok: true,
            status: 200,
            text: async () => scriptCode.replace('@version 1.0', '@version 2.0')
        }));
        assert.strictEqual(updateRes.hasUpdate, true);
        assert.strictEqual(updateRes.currentVersion, '1.0');
        assert.strictEqual(updateRes.remoteVersion, '2.0');
        assert.ok(updateRes.diffPreview.includes('+ // @version 2.0'));

        // 6. Static wiring and line budgets
        const factorySrc = fs.readFileSync(path.join(ROOT, 'modules', 'webview', 'factory.js'), 'utf8');
        assert.ok(factorySrc.includes("phase: 'document-start'"));
        assert.ok(factorySrc.includes("'gm-menu-command-register'"));

        const preloadGuestSrc = fs.readFileSync(path.join(ROOT, 'webview-preload.js'), 'utf8');
        assert.ok(preloadGuestSrc.includes('gm-menu-command-register'));

        const paletteSrc = fs.readFileSync(path.join(ROOT, 'modules', 'overlays', 'commandPalette.js'), 'utf8');
        assert.ok(paletteSrc.includes('getActiveTabUserScriptCommands'));

        const countLines = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/).length;
        assert.ok(countLines('main.js') < 600, 'main.js exceeded 600-line budget');
        assert.ok(countLines('renderer.js') < 280, 'renderer.js exceeded 280-line budget');
        assert.ok(countLines('index.html') < 260, 'index.html exceeded 260-line budget');
        assert.ok(countLines('modules/overlays/commandPalette.js') < 400, 'commandPalette.js exceeded 400-line budget');

        console.log('All user-content-manager-phase3 checks passed.');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
