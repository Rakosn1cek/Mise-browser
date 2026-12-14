// tests/internal-page-bridge-security.test.js
// Regression tests for SEC-A2: canonical internal page checks, trusted input gating, active-tab gating, and asset CSP

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise internal page bridge security and SEC-A2 regression tests...');

const rootDir = path.resolve(__dirname, '..');

// 1. Verify get-error-page-path and get-new-tab-url in systemIpc.js and GUEST_CHANNELS
{
    const systemIpcSrc = fs.readFileSync(path.join(rootDir, 'main', 'systemIpc', 'guestAssetsIpc.js'), 'utf8');
    const { GUEST_CHANNELS } = require('../main/ipcGuard.js');

    assert(systemIpcSrc.includes("ipcMain.on('get-error-page-path'"), 'systemIpc.js must register get-error-page-path');
    assert(GUEST_CHANNELS.includes('get-error-page-path'), 'GUEST_CHANNELS must include get-error-page-path');
    assert(GUEST_CHANNELS.includes('get-new-tab-url'), 'GUEST_CHANNELS must include get-new-tab-url');
    console.log('✓ Canonical asset path IPC handlers and GUEST_CHANNELS verified');
}

// 2. Verify webview-preload.js canonical checks, e.isTrusted gating, and authenticated glance token
{
    const preloadSrc = fs.readFileSync(path.join(rootDir, 'webview-preload.js'), 'utf8');
    assert(preloadSrc.includes('function isCanonicalAssetPage(channelName)'), 'webview-preload.js must define isCanonicalAssetPage');
    assert(preloadSrc.includes("isCanonicalAssetPage('get-error-page-path')"), 'error-action bridge must require canonical error.html');
    assert(preloadSrc.includes("isCanonicalAssetPage('get-new-tab-url')"), 'newtab-action bridge must require canonical newtab.html');
    assert(preloadSrc.includes("isCanonicalAssetPage('get-pdf-viewer-path')"), 'yank-url PDF unwrap must require canonical viewer.html');
    assert(!preloadSrc.includes("pathname.endsWith('error.html')"), 'Spoofable endsWith(error.html) check must be removed');
    assert(!preloadSrc.includes("pathname.endsWith('newtab.html')"), 'Spoofable endsWith(newtab.html) check must be removed');

    const wheelIdx = preloadSrc.indexOf("window.addEventListener('wheel'");
    assert(wheelIdx !== -1 && preloadSrc.slice(wheelIdx, wheelIdx + 120).includes('e.isTrusted'), 'wheel listener must check e.isTrusted');

    const keydownIdx = preloadSrc.indexOf('// Modal navigation engine keydown listener');
    assert(keydownIdx !== -1 && preloadSrc.slice(keydownIdx, keydownIdx + 160).includes('e.isTrusted'), 'keydown listener must check e.isTrusted');

    assert(preloadSrc.includes("ipcRenderer.on('arm-glance-hint'"), 'webview-preload.js must listen for arm-glance-hint token');
    assert(preloadSrc.includes('e.detail.token !== activeGlanceToken'), 'mise-glance-request must verify activeGlanceToken');

    const hinterSrc = fs.readFileSync(path.join(rootDir, 'hinter.js'), 'utf8');
    const hintKeyIdx = hinterSrc.indexOf('window.hintKeyListener = function(e)');
    assert(hintKeyIdx !== -1 && hinterSrc.slice(hintKeyIdx, hintKeyIdx + 120).includes('e.isTrusted'), 'hinter.js hintKeyListener must check e.isTrusted');
    console.log('✓ Preload canonical path verification, e.isTrusted gating, and glance token authentication verified');
}

// 3. Verify modules/webview/factory.js module-level helpers and active-tab gating
{
    const factorySrc = fs.readFileSync(path.join(rootDir, 'modules', 'webview', 'factory.js'), 'utf8');
    const createWvIdx = factorySrc.indexOf('export function createWebView');
    const helperIdx = factorySrc.indexOf('function isCanonicalInternalPageUrl');
    assert(helperIdx !== -1 && helperIdx < createWvIdx, 'isCanonicalInternalPageUrl must be declared at module top-level before createWebView');

    assert(factorySrc.includes("isCanonicalInternalPageUrl(currentUrl, 'error')"), 'factory.js must use canonical error.html check');
    assert(factorySrc.includes("isCanonicalInternalPageUrl(currentUrl, 'newtab')"), 'factory.js must use canonical newtab.html check');
    assert(!factorySrc.includes("currentUrl.includes('error.html')"), 'Spoofable includes(error.html) check must be removed');
    assert(!factorySrc.includes("currentUrl.includes('newtab.html')"), 'Spoofable includes(newtab.html) check must be removed');
    assert(factorySrc.includes('isActiveWebviewContext(webview, currentWS, liveIdx)'), 'factory.js must gate global ipc-message actions to active webview context');
    console.log('✓ factory.js module-level canonical helpers and active-tab IPC gating verified');
}

// 4. Verify webContentsPolicy.js will-frame-navigate remote-to-file block
{
    const policySrc = fs.readFileSync(path.join(rootDir, 'main', 'webContentsPolicy.js'), 'utf8');
    const frameNavIdx = policySrc.indexOf("webContents.on('will-frame-navigate'");
    assert(frameNavIdx !== -1, 'webContentsPolicy.js must register will-frame-navigate');
    const frameSlice = policySrc.slice(frameNavIdx);
    assert(
        frameSlice.includes('Blocked cross-scheme subframe navigation from remote origin to local file'),
        'will-frame-navigate must block remote origins from navigating subframes to local file:'
    );
    assert(
        frameSlice.includes('Blocked untrusted subframe navigation into bundled assets'),
        'will-frame-navigate must block untrusted local files from navigating subframes into bundled assets'
    );
    console.log('✓ webContentsPolicy.js subframe remote-to-file and bundled assets protection verified');
}

// 5. Verify strict Content-Security-Policy on all 5 bundled local asset HTML pages
{
    const assetPages = [
        { file: 'assets/pdfjs/viewer.html', scriptSrc: "script-src 'self'" },
        { file: 'assets/error.html', scriptSrc: "script-src 'self'" },
        { file: 'assets/newtab.html', scriptSrc: "script-src 'self'" },
        { file: 'assets/welcome.html', scriptSrc: "script-src 'none'" },
        { file: 'assets/whats-new.html', scriptSrc: "script-src 'none'" }
    ];

    for (const page of assetPages) {
        const html = fs.readFileSync(path.join(rootDir, page.file), 'utf8');
        assert(html.includes('http-equiv="Content-Security-Policy"'), `${page.file} must declare Content-Security-Policy`);
        assert(html.includes(page.scriptSrc), `${page.file} CSP must enforce ${page.scriptSrc}`);
        assert(html.includes("object-src 'none'"), `${page.file} CSP must enforce object-src 'none'`);
        assert(html.includes("base-uri 'none'"), `${page.file} CSP must enforce base-uri 'none'`);
    }
    assert(!fs.readFileSync(path.join(rootDir, 'assets/error.html'), 'utf8').includes('<script>'), 'assets/error.html must not contain inline <script>');
    assert(!fs.readFileSync(path.join(rootDir, 'assets/newtab.html'), 'utf8').includes('<script>'), 'assets/newtab.html must not contain inline <script>');
    console.log('✓ Strict CSP and zero inline scripts verified across bundled local HTML assets');
}

console.log('All SEC-A2 internal page bridge security tests passed!');
