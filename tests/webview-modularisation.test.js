// tests/webview-modularisation.test.js
// Verification for webview subsystem modularisation, facade contract, and runtime ESM parity

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise webview subsystem modularisation regression tests...');

const rootDir = path.resolve(__dirname, '..');
const webviewFacadeFile = path.join(rootDir, 'modules/webview.js');
const webviewDir = path.join(rootDir, 'modules/webview');

const expectedSubmodules = [
    'audioManager.js',
    'factory.js',
    'guestActions.js',
    'sleepManager.js',
    'splitView.js',
    'tabLifecycle.js',
    'tabOperations.js',
    'tabStrip.js',
    'zoomManager.js'
];

const expectedPublicExports = [
    'toggleGlobalMediaPlayback',
    'toggleTabAudioMute',
    'toggleActiveTabAudioMute',
    'toggleGlobalAudioMute',
    'pauseActiveTabMedia',
    'updateTabMediaIndicator',
    'updateTabSleepUI',
    'wakeTab',
    'hibernateTab',
    'hibernateInactiveTabs',
    'wakeAllTabsInWorkspace',
    'initializeTabSleepManager',
    'toggleReaderViewOnActiveTab',
    'handleReaderExportRequest',
    'exportActiveTabToNotes',
    'exportActiveTabToExternal',
    'updateTabShieldStatus',
    'injectMatchingUserContent',
    'reapplyActiveUserStyles',
    'attachShieldToggleListener',
    'zoomInActiveTab',
    'zoomOutActiveTab',
    'zoomResetActiveTab',
    'applyWebviewZoom',
    'getWebviewZoomFactor',
    'setWebviewZoomFactor',
    'dispatchHintMode',
    'handleNormalModeAction',
    'navigateFrameBack',
    'navigateFrameForward',
    'getWorkspaceBadgeText',
    'getFaviconUrl',
    'renderWorkspaceUI',
    'switchTabFocus',
    'jumpToTabByIndex',
    'spawnNewBlankTab',
    'spawnTabWithUrl',
    'spawnBackgroundTabWithUrl',
    'handleTabRemoval',
    'moveTabState',
    'togglePinTab',
    'togglePinActiveTab',
    'restoreLastClosedTab',
    'destroyGuestWebview',
    'handleWebviewCrash',
    'createWebView',
    'syncNewTabTelemetry'
];

// 1. Verify existence and non-empty status of all 9 webview submodules
{
    for (const file of expectedSubmodules) {
        const filePath = path.join(webviewDir, file);
        assert(fs.existsSync(filePath), `modules/webview/${file} must exist on disk`);
        const stats = fs.statSync(filePath);
        assert(stats.size > 200, `modules/webview/${file} must contain implementation logic`);
    }

    console.log('✓ All 9 webview submodules exist and are populated on disk');
}

// 2. Verify lean facade contract on modules/webview.js (< 80 lines, pure re-exports)
{
    const content = fs.readFileSync(webviewFacadeFile, 'utf8');
    const lineCount = content.trimEnd().split('\n').length;
    assert(lineCount < 80, `modules/webview.js must stay under 80 lines (currently ${lineCount})`);
    assert(!content.includes('function '), 'modules/webview.js must not declare local functions');

    const reExportedSources = [
        './webview/audioManager.js',
        './webview/sleepManager.js',
        './webview/tabLifecycle.js',
        './webview/zoomManager.js',
        './webview/guestActions.js',
        './webview/tabStrip.js',
        './webview/tabOperations.js',
        './webview/factory.js'
    ];
    for (const source of reExportedSources) {
        assert(content.includes(source), `modules/webview.js must re-export from ${source}`);
    }

    console.log(`✓ modules/webview.js lean facade contract verified (${lineCount}/80 lines)`);
}

// 3. Verify zero circular imports back to facade or root splitView proxy
{
    for (const file of expectedSubmodules) {
        const content = fs.readFileSync(path.join(webviewDir, file), 'utf8');
        assert(!content.includes('../webview.js'), `modules/webview/${file} must not import ../webview.js`);
        assert(!content.includes('../splitView.js'), `modules/webview/${file} must not import ../splitView.js`);
    }

    console.log('✓ Zero circular facade imports verified across all 9 webview submodules');
}

// 4. Verify project line budgets and comment style rules
{
    const budgets = [
        ['renderer.js', 280],
        ['index.html', 260],
        ['main.js', 600]
    ];
    for (const [relPath, limit] of budgets) {
        const lines = fs.readFileSync(path.join(rootDir, relPath), 'utf8').trimEnd().split('\n').length;
        assert(lines <= limit, `${relPath} must stay within ${limit} lines (currently ${lines})`);
    }

    const auditedFiles = [
        'modules/webview.js',
        'modules/webview/factory.js',
        'modules/webview/tabStrip.js',
        'modules/webview/tabOperations.js',
        'modules/webview/guestActions.js'
    ];
    const doubleDash = '-'.repeat(2);
    for (const relPath of auditedFiles) {
        const lines = fs.readFileSync(path.join(rootDir, relPath), 'utf8').split('\n');
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            assert(!line.includes('\u2014'), `${relPath}:${i + 1} must not contain em dashes`);
            if (/^\s*\/\//.test(line)) {
                assert(!line.includes(doubleDash), `${relPath}:${i + 1} comment must not contain double dashes`);
            }
        }
    }

    console.log('✓ Project line budgets and comment style rules verified');
}

// 5. Runtime ESM API parity verification
async function run() {
    const webviewApi = await import('../modules/webview.js');
    const actualKeys = Object.keys(webviewApi);

    assert.equal(actualKeys.length, 47, `Expected 47 public exports from modules/webview.js, found ${actualKeys.length}`);
    for (const name of expectedPublicExports) {
        assert.equal(typeof webviewApi[name], 'function', `modules/webview.js must export function ${name}`);
    }

    console.log('✓ Runtime ESM import verified all 47 public exports');
    console.log('All Mise webview subsystem modularisation tests passed successfully!');
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
