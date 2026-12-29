// tests/user-content-manager-phase2.test.js
// Regression tests for User Scripts and Styles Manager Phase 2 (adding & review-before-install)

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
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-uc-phase2-'));
    try {
        const loader = runWithMockedElectron(() => require('../main/userContent/loader'));
        const installer = runWithMockedElectron(() => require('../main/userContent/installer'));

        const scriptsDir = path.join(tmpDir, 'scripts');
        const stylesDir = path.join(tmpDir, 'styles');
        fs.mkdirSync(scriptsDir, { recursive: true });
        fs.mkdirSync(stylesDir, { recursive: true });
        loader.configureLoader(tmpDir, null);
        loader.reloadScripts();
        loader.reloadStyles();

        // 1. Filename and URL kind detection
        assert.strictEqual(installer.detectUserContentKindFromFilename('helper.user.js'), 'script');
        assert.strictEqual(installer.detectUserContentKindFromFilename('theme.USER.CSS'), 'style');
        assert.strictEqual(installer.detectUserContentKindFromFilename('plain.js'), null);
        assert.strictEqual(installer.detectUserContentKindFromFilename('plain.css'), null);

        assert.strictEqual(installer.detectUserContentKindFromUrl('https://example.com/foo.user.js?v=1'), 'script');
        assert.strictEqual(installer.detectUserContentKindFromUrl('http://example.com/bar.user.css#hash'), 'style');
        assert.strictEqual(installer.detectUserContentKindFromUrl('file:///tmp/foo.user.js'), null);
        assert.strictEqual(installer.detectUserContentKindFromUrl('https://example.com/app.js'), null);

        // 2. Filename sanitisation
        assert.strictEqual(installer.sanitiseInstallFilename('../evil/../../hacked', 'script'), 'hacked.user.js');
        assert.strictEqual(installer.sanitiseInstallFilename('My Cool Theme.css', 'style'), 'My-Cool-Theme.user.css');
        assert.strictEqual(installer.sanitiseInstallFilename('...', 'script'), 'untitled.user.js');

        // 3. Review payload parsing, overwrite detection, size limits, and Sentinel audit
        const sampleScript = [
            '// ==UserScript==',
            '// @name Review Test Script',
            '// @version 1.4',
            '// @match https://example.com/*',
            '// @exclude https://example.com/admin/*',
            '// @grant GM_xmlhttpRequest',
            '// @connect api.example.com',
            '// @run-at document-start',
            '// ==/UserScript==',
            'console.log("hello");'
        ].join('\n');

        const review = installer.buildInstallReviewPayload('script', sampleScript, {
            sourceUrl: 'https://example.com/review-test.user.js'
        });
        assert.strictEqual(review.kind, 'script');
        assert.strictEqual(review.filename, 'Review-Test-Script.user.js');
        assert.strictEqual(review.willOverwrite, false);
        assert.deepStrictEqual(review.meta.matches, ['https://example.com/*']);
        assert.deepStrictEqual(review.meta.excludes, ['https://example.com/admin/*']);
        assert.deepStrictEqual(review.meta.grants, ['GM_xmlhttpRequest']);
        assert.deepStrictEqual(review.meta.connects, ['api.example.com']);
        assert.strictEqual(review.meta.runAt, 'document-start');
        assert.ok(review.sentinelAudit && typeof review.sentinelAudit.verdict === 'string');

        // Reject empty and oversized (> 2 MB) payloads
        assert.throws(() => installer.buildInstallReviewPayload('script', '   '));
        const oversized = 'a'.repeat(installer.MAX_USER_CONTENT_BYTES + 10);
        assert.throws(() => installer.buildInstallReviewPayload('script', oversized));
        assert.throws(() => installer.installUserContent('script', 'big.user.js', oversized));

        // 4. Install writes atomically, reloads summary, and detects overwrite on second review
        const installed = installer.installUserContent('script', review.filename, sampleScript);
        assert.strictEqual(installed.ok, true);
        assert.ok(fs.existsSync(installed.filePath));
        const summary = loader.getUserContentSummary('https://example.com/app');
        assert.strictEqual(summary.scriptsCount, 1);
        assert.strictEqual(summary.activeScriptsCount, 1);

        const secondReview = installer.buildInstallReviewPayload('script', sampleScript, {
            filename: review.filename
        });
        assert.strictEqual(secondReview.willOverwrite, true);

        // Starter templates exist for both kinds
        assert.ok(installer.getStarterTemplate('script').includes('==UserScript=='));
        assert.ok(installer.getStarterTemplate('style').includes('==UserStyle=='));

        // 5. Static wiring and line budgets
        const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
        for (const fn of [
            'getUserContentStarter',
            'prepareUserContentReview',
            'installUserContent',
            'importUserContentFile',
            'onUserContentInstallPrompt'
        ]) {
            assert.ok(preloadSrc.includes(fn), `preload.js missing ${fn}`);
        }

        const downloadsSrc = fs.readFileSync(path.join(ROOT, 'main', 'downloads.js'), 'utf8');
        assert.ok(downloadsSrc.includes('user-content-install-prompt'));

        const policySrc = fs.readFileSync(path.join(ROOT, 'main', 'webContentsPolicy.js'), 'utf8');
        assert.ok(policySrc.includes('user-content-install-prompt'));

        const prefsHtml = fs.readFileSync(path.join(ROOT, 'templates', 'preferences.html'), 'utf8');
        assert.ok(prefsHtml.includes('id="UserContentCreatePanel"'));
        assert.ok(prefsHtml.includes('id="UserContentReviewPanel"'));

        const managerSrc = fs.readFileSync(path.join(ROOT, 'modules', 'overlays', 'userContentManager.js'), 'utf8');
        assert.ok(managerSrc.includes('openUserContentInstallReview'));

        const browserInitSrc = fs.readFileSync(path.join(ROOT, 'modules', 'renderer', 'browserInit.js'), 'utf8');
        assert.ok(browserInitSrc.includes('onUserContentInstallPrompt'));

        const countLines = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/).length;
        assert.ok(countLines('main.js') < 600, 'main.js exceeded 600-line budget');
        assert.ok(countLines('renderer.js') < 280, 'renderer.js exceeded 280-line budget');
        assert.ok(countLines('index.html') < 260, 'index.html exceeded 260-line budget');

        console.log('All user-content-manager-phase2 checks passed.');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

runTests();
