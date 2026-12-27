// tests/user-content-manager-phase1.test.js
// Regression tests for User Scripts and Styles Manager Phase 1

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
        ipcMain: { handle: () => {} }
    };
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return mockElectron;
        return originalLoad.apply(this, arguments);
    };
    try {
        return fn();
    } finally {
        Module._load = originalLoad;
    }
}

function runTests() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-uc-phase1-'));
    try {
        const loader = runWithMockedElectron(() => require('../main/userContent/loader'));
        const scriptsDir = path.join(tmpDir, 'scripts');
        const stylesDir = path.join(tmpDir, 'styles');
        fs.mkdirSync(scriptsDir, { recursive: true });
        fs.mkdirSync(stylesDir, { recursive: true });

        fs.writeFileSync(path.join(scriptsDir, 'demo.user.js'), [
            '// ==UserScript==',
            '// @name Demo Script',
            '// @version 1.2',
            '// @match https://example.com/*',
            '// ==/UserScript==',
            'console.log("demo");'
        ].join('\n'), 'utf8');

        fs.writeFileSync(path.join(stylesDir, 'demo.user.css'), [
            '/* ==UserStyle==',
            '@name Demo Style',
            '@version 2.0',
            '@match https://example.com/*',
            '==/UserStyle== */',
            'body { color: red; }'
        ].join('\n'), 'utf8');

        fs.writeFileSync(path.join(stylesDir, 'moz.user.css'), [
            '/* ==UserStyle==',
            '@name Moz Style',
            '==/UserStyle== */',
            '@-moz-document domain("mozilla.org") {',
            '  body { background: #111; }',
            '}'
        ].join('\n'), 'utf8');

        loader.configureLoader(tmpDir, null);
        loader.reloadScripts();
        loader.reloadStyles();

        // 1. Summary calculation for matching URLs
        const summaryExample = loader.getUserContentSummary('https://example.com/page');
        assert.strictEqual(summaryExample.scriptsCount, 1);
        assert.strictEqual(summaryExample.stylesCount, 2);
        assert.strictEqual(summaryExample.activeScriptsCount, 1);
        assert.strictEqual(summaryExample.activeStylesCount, 1);
        assert.strictEqual(summaryExample.scripts[0].enabled, true);
        assert.strictEqual(summaryExample.scripts[0].activeOnUrl, true);
        assert.strictEqual(summaryExample.scripts[0].version, '1.2');

        const summaryMoz = loader.getUserContentSummary('https://developer.mozilla.org/en-US/');
        assert.strictEqual(summaryMoz.activeScriptsCount, 0);
        assert.strictEqual(summaryMoz.activeStylesCount, 1);

        // 2. Enable/disable persistence excludes disabled items from matching
        loader.setItemEnabled('script', 'demo.user.js', false);
        assert.strictEqual(loader.isItemDisabled('script', 'demo.user.js'), true);
        const afterDisable = loader.getMatchingUserContent('https://example.com/page');
        assert.strictEqual(afterDisable.scripts.length, 0);
        assert.strictEqual(afterDisable.styles.length, 1);

        // Reload state from disk and verify persistence
        loader.loadUserContentState();
        assert.strictEqual(loader.isItemDisabled('script', 'demo.user.js'), true);
        const summaryAfterDisable = loader.getUserContentSummary('https://example.com/page');
        assert.strictEqual(summaryAfterDisable.activeScriptsCount, 0);
        assert.strictEqual(summaryAfterDisable.enabledScriptsCount, 0);

        loader.setItemEnabled('style', 'demo.user.css', false);
        assert.strictEqual(loader.getMatchingUserStyles('https://example.com/page').styles.length, 0);
        loader.setItemEnabled('script', 'demo.user.js', true);
        loader.setItemEnabled('style', 'demo.user.css', true);
        assert.strictEqual(loader.getMatchingUserContent('https://example.com/page').scripts.length, 1);

        // 3. Path traversal and extension guards
        for (const badName of ['../evil.js', 'sub/a.js', '.hidden.js', 'wrong.css', '']) {
            assert.throws(() => loader.setItemEnabled('script', badName, false));
            assert.throws(() => loader.deleteUserContentItem('script', badName));
            assert.throws(() => loader.resolveUserContentFilePath('script', badName));
        }

        // 4. Resolve and delete item
        const resolved = loader.resolveUserContentFilePath('script', 'demo.user.js');
        assert.strictEqual(resolved, path.join(scriptsDir, 'demo.user.js'));
        loader.setItemEnabled('script', 'demo.user.js', false);
        loader.deleteUserContentItem('script', 'demo.user.js');
        assert.strictEqual(fs.existsSync(resolved), false);
        assert.strictEqual(loader.isItemDisabled('script', 'demo.user.js'), false);
        assert.strictEqual(loader.getUserContentSummary('https://example.com/page').scriptsCount, 0);

        // 5. Static wiring and line budgets
        const prefsHtml = fs.readFileSync(path.join(ROOT, 'templates', 'preferences.html'), 'utf8');
        assert.ok(prefsHtml.includes('id="tab-btn-user-content"'));
        assert.ok(prefsHtml.includes('id="tab-user-content"'));

        const overlaysCss = fs.readFileSync(path.join(ROOT, 'styles', 'overlays.css'), 'utf8');
        assert.ok(overlaysCss.includes("@import './overlays/userContent.css';"));

        const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
        assert.ok(indexHtml.includes('id="StatusBarUserContent"'));

        const toolsCommandsSrc = fs.readFileSync(path.join(ROOT, 'modules', 'overlays', 'commands', 'toolsCommands.js'), 'utf8');
        assert.ok(toolsCommandsSrc.includes("id: 'open-user-content-manager'"));

        const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
        for (const fnName of ['getUserContentSummary', 'setUserContentEnabled', 'deleteUserContentItem', 'openUserContentFile']) {
            assert.ok(preloadSrc.includes(fnName), `preload.js missing ${fnName}`);
        }

        const countLines = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/).length;
        assert.ok(countLines('main.js') < 600, 'main.js exceeded 600-line budget');
        assert.ok(countLines('renderer.js') < 280, 'renderer.js exceeded 280-line budget');
        assert.ok(countLines('index.html') < 260, 'index.html exceeded 260-line budget');

        console.log('All user-content-manager-phase1 checks passed.');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

runTests();
