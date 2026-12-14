// tests/newtab-page.test.js
// Regression tests for the Zen Bento New Tab page, platform keycaps, IPC wiring, and telemetry binding

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const keybinds = require('../keybinds.js');
const { resolveSearchAliasUrl } = require('../modules/overlays/searchEngine.js');

console.log('Running Mise Zen Bento New Tab page regression tests...');

const rootDir = path.resolve(__dirname, '..');
const newtabHtmlPath = path.join(rootDir, 'assets', 'newtab.html');
const newtabJsPath = path.join(rootDir, 'assets', 'newtab.js');
const allowedAssetsDir = path.join(rootDir, 'assets');

// 1. Verify assets/newtab.html exists, compiles cleanly, and contains zero double dashes outside CSS custom properties
{
    assert(fs.existsSync(newtabHtmlPath), 'assets/newtab.html must exist');
    assert(fs.existsSync(newtabJsPath), 'assets/newtab.js must exist');
    const html = fs.readFileSync(newtabHtmlPath, 'utf8');
    const scriptContent = fs.readFileSync(newtabJsPath, 'utf8');

    assert(html.includes('<!DOCTYPE html>'), 'Must contain valid HTML doctype');
    assert(html.includes('<title>New Tab</title>'), 'Must have New Tab title');
    assert(html.includes('http-equiv="Content-Security-Policy"'), 'Must enforce strict Content-Security-Policy');
    assert(html.includes('<script src="newtab.js"></script>'), 'Must load external newtab.js script');
    assert(!html.includes('https://') && !html.includes('http://'), 'Must not reference external network URLs');

    // Verify zero HTML comments
    assert(!html.includes('<!--') && !html.includes('-->'), 'Must not contain HTML comments with double dashes');

    // Check style block comments and non-style HTML/JS for double dashes
    const styleStart = html.indexOf('<style>');
    const styleEnd = html.indexOf('</style>');
    const scriptTagIdx = html.indexOf('<script src="newtab.js">');

    assert(styleStart !== -1 && styleEnd !== -1, 'Must contain embedded style block');
    assert(scriptTagIdx !== -1, 'Must contain script tag referencing newtab.js');

    const styleContent = html.slice(styleStart + '<style>'.length, styleEnd);
    const styleComments = styleContent.match(/\/\*[\s\S]*?\*\//g) || [];
    for (const comment of styleComments) {
        assert(!comment.includes('--'), `CSS comment must not contain double dashes: ${comment}`);
    }

    const htmlBodyContent = html.slice(styleEnd + '</style>'.length, scriptTagIdx);
    assert(!htmlBodyContent.includes('--'), 'HTML markup must not contain double dashes');

    assert(!scriptContent.includes('--'), 'External newtab.js and comments must not contain double dashes');

    // Verify external script compiles without syntax errors
    assert.doesNotThrow(() => new vm.Script(scriptContent), 'assets/newtab.js must be syntactically valid');

    console.log('✓ assets/newtab.html & assets/newtab.js existence, offline isolation, CSP, syntax, and zero-double-dash policy verified');
}

// 2. Verify keybinding parity against keybinds.js and platform keycap switching (macOS vs Linux/Windows)
{
    const html = fs.readFileSync(newtabHtmlPath, 'utf8');
    const scriptContent = fs.readFileSync(newtabJsPath, 'utf8');

    // Extract all data-key badges from newtab.html
    const badgeMatches = [...html.matchAll(/<kbd[^>]*data-key="([^"]+)"[^>]*>([^<]+)<\/kbd>/g)];
    assert(badgeMatches.length >= 12, 'Must render platform-aware shortcut badges across Quick Actions and Keyboard Powers');

    const defaults = keybinds.DEFAULT_KEYBINDS;
    const expectedRegistryMap = {
        'mod+n': defaults['toggle-notes'],
        'mod+shift+s': defaults['toggle-split'],
        'mod+shift+b': defaults['toggle-bookmarks'],
        'mod+shift+w': defaults['toggle-dashboard'],
        'mod+p': defaults['toggle-palette'],
        'mod+f': defaults['trigger-hints'],
        'mod+\\': defaults['swap-split-panes'],
        'F9': defaults['toggle-reader-view'],
        'mod+o': defaults['switch-split-focus'],
        'mod+d': defaults['toggle-dark-reader'],
        'mod+x': defaults['remove-tab'],
        'mod+shift+t': defaults['toggle-task-manager']
    };

    for (const [, spec, defaultLabel] of badgeMatches) {
        const expectedCtrlCombo = expectedRegistryMap[spec];
        assert(expectedCtrlCombo, `Shortcut spec "${spec}" must map to a registered action in keybinds.js`);
        assert.equal(defaultLabel, expectedCtrlCombo, `Default badge text for "${spec}" must match keybinds.js (${expectedCtrlCombo})`);
    }

    // Build mock DOM to execute embedded script on Linux/Windows and macOS
    function runEmbeddedScript(platformStr) {
        const keycapElements = badgeMatches.map(([, spec, text]) => ({
            attrs: { 'data-key': spec },
            textContent: text,
            getAttribute(name) { return this.attrs[name] || null; }
        }));

        const domElements = {
            'ws-name': { textContent: 'Workspace 1' },
            'ws-glyph': { textContent: '1', style: {} },
            'telemetry-partition': { textContent: 'persist:workspace-1' },
            'telemetry-sleep': { textContent: '0 tabs asleep' },
            'telemetry-memory': { textContent: '~0 MB' },
            'telemetry-isolation': { textContent: 'Active', classList: { toggle() {} } },
            'newtab-search-form': { addEventListener() {} },
            'newtab-search-input': { value: '', addEventListener() {}, focus() {}, setSelectionRange() {} }
        };

        const bodyClasses = new Set();
        const context = {
            URLSearchParams,
            CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
            navigator: { platform: platformStr },
            window: { location: { search: '' }, dispatchEvent() {} },
            document: {
                body: {
                    classList: {
                        toggle(cls, force) {
                            if (force) bodyClasses.add(cls);
                            else bodyClasses.delete(cls);
                        },
                        contains(cls) { return bodyClasses.has(cls); }
                    }
                },
                getElementById(id) { return domElements[id] || null; },
                querySelectorAll(sel) {
                    if (sel === 'kbd[data-key]') return keycapElements;
                    return [];
                }
            }
        };
        context.window.window = context.window;

        vm.createContext(context);
        vm.runInContext(scriptContent, context);

        return { context, keycapElements, domElements, bodyClasses };
    }

    const linuxEnv = runEmbeddedScript('Linux x86_64');
    assert.equal(linuxEnv.keycapElements.find(k => k.attrs['data-key'] === 'mod+p').textContent, 'Ctrl+P');
    assert.equal(linuxEnv.keycapElements.find(k => k.attrs['data-key'] === 'mod+shift+s').textContent, 'Ctrl+Shift+S');
    assert.equal(linuxEnv.keycapElements.find(k => k.attrs['data-key'] === 'F9').textContent, 'F9');

    const macEnv = runEmbeddedScript('MacIntel');
    assert.equal(macEnv.keycapElements.find(k => k.attrs['data-key'] === 'mod+p').textContent, '⌘P');
    assert.equal(macEnv.keycapElements.find(k => k.attrs['data-key'] === 'mod+shift+s').textContent, '⌘⇧S');
    assert.equal(macEnv.keycapElements.find(k => k.attrs['data-key'] === 'mod+\\').textContent, '⌘\\');
    assert.equal(macEnv.keycapElements.find(k => k.attrs['data-key'] === 'F9').textContent, 'F9');

    // Verify dynamic telemetry & theme update helper
    linuxEnv.context.window.__miseUpdateNewTabContext({
        workspaceName: 'Research',
        glyph: 'R',
        color: '#7dcfff',
        partition: 'persist:research',
        isPrivate: false,
        sleepingCount: 3,
        memorySavedMB: 270,
        cookieIsolation: 'Active',
        theme: 'light'
    });

    assert.equal(linuxEnv.domElements['ws-name'].textContent, 'Research');
    assert.equal(linuxEnv.domElements['ws-glyph'].textContent, 'R');
    assert.equal(linuxEnv.domElements['ws-glyph'].style.borderColor, '#7dcfff');
    assert.equal(linuxEnv.domElements['telemetry-partition'].textContent, 'persist:research');
    assert.equal(linuxEnv.domElements['telemetry-sleep'].textContent, '3 tabs asleep');
    assert.equal(linuxEnv.domElements['telemetry-memory'].textContent, '~270 MB');
    assert.equal(linuxEnv.domElements['telemetry-isolation'].textContent, 'Active');
    assert.equal(linuxEnv.bodyClasses.has('light-mode'), true);

    console.log('✓ Keybind registry parity, platform detection (⌘ vs Ctrl), and telemetry binding verified');
}

// 3. Verify IPC registration, preload exposure, and webview/statusBar/navigation integration
{
    const systemIpcSource = fs.readFileSync(path.join(rootDir, 'main', 'systemIpc', 'guestAssetsIpc.js'), 'utf8');
    const preloadSource = fs.readFileSync(path.join(rootDir, 'preload.js'), 'utf8');
    const webviewPreloadSource = fs.readFileSync(path.join(rootDir, 'webview-preload.js'), 'utf8');
    const webviewSource = fs.readFileSync(path.join(rootDir, 'modules', 'webview.js'), 'utf8');
    const factorySource = fs.readFileSync(path.join(rootDir, 'modules', 'webview', 'factory.js'), 'utf8');
    const tabOpsSource = fs.readFileSync(path.join(rootDir, 'modules', 'webview', 'tabOperations.js'), 'utf8');
    const statusBarSource = fs.readFileSync(path.join(rootDir, 'modules', 'statusBar.js'), 'utf8');
    const navSource = fs.readFileSync(path.join(rootDir, 'modules', 'navigation.js'), 'utf8');
    const utilsSource = fs.readFileSync(path.join(rootDir, 'modules', 'utils.js'), 'utf8');

    assert(systemIpcSource.includes("ipcMain.on('get-new-tab-url'"), 'systemIpc.js must register get-new-tab-url handler');
    assert(systemIpcSource.includes("path.join(appDir, 'assets', 'newtab.html')"), 'systemIpc.js must resolve assets/newtab.html');
    assert(preloadSource.includes("getNewTabUrl: () => ipcRenderer.sendSync('get-new-tab-url')"), 'preload.js must expose getNewTabUrl');

    assert(webviewPreloadSource.includes("window.addEventListener('mise-newtab-action'"), 'webview-preload.js must bridge mise-newtab-action');
    assert(webviewPreloadSource.includes("isCanonicalAssetPage('get-new-tab-url')"), 'webview-preload.js must restrict newtab bridge to canonical newtab.html');

    assert(utilsSource.includes('export function isNewTabUrl('), 'utils.js must export isNewTabUrl');
    assert(tabOpsSource.includes('window.miseAPI.getNewTabUrl()'), 'spawnNewBlankTab must resolve getNewTabUrl');
    assert(webviewSource.includes('syncNewTabTelemetry'), 'webview.js must re-export syncNewTabTelemetry');
    assert(factorySource.includes('syncNewTabTelemetry'), 'factory.js must bind workspace telemetry to newtab.html');
    assert(factorySource.includes("e.channel === 'newtab-action'"), 'factory.js must handle newtab-action IPC messages');
    assert(statusBarSource.includes('isNewTabUrl('), 'statusBar.js must treat newtab.html as an empty address bar');
    assert(navSource.includes('isNewTabUrl('), 'navigation.js must treat newtab.html as an empty address bar');

    console.log('✓ Main IPC, preload API, webview bridge, and clean address bar integration verified');
}

// 4. Verify search bang prefixes (@ddg, @gh, @arch, @w) and inline calculator (=)
{
    assert.equal(resolveSearchAliasUrl('@ddg', 'mise browser'), 'https://duckduckgo.com/?q=mise%20browser');
    assert.equal(resolveSearchAliasUrl('@gh', 'electron'), 'https://github.com/search?q=electron');
    assert.equal(resolveSearchAliasUrl('@arch', 'hyprland'), 'https://wiki.archlinux.org/index.php?search=hyprland');
    assert.equal(resolveSearchAliasUrl('@w', 'linux kernel'), 'https://en.wikipedia.org/w/index.php?search=linux%20kernel');

    const calcSrc = fs.readFileSync(path.join(rootDir, 'modules', 'calculator.js'), 'utf8')
        .replace('export function evaluateMathExpression', 'function evaluateMathExpression');
    const evaluateMath = new Function(`${calcSrc}\nreturn evaluateMathExpression;`)();
    assert.equal(evaluateMath('= 24 * 7'), 168);
    assert.equal(evaluateMath('= sqrt(144) + 8'), 20);

    console.log('✓ Search bang prefixes (@ddg, @gh, @arch, @w) and inline calculator (=) verified');
}

// 5. Verify webContentsPolicy permits assets/newtab.html
{
    const policySource = fs.readFileSync(path.join(rootDir, 'main', 'webContentsPolicy.js'), 'utf8');
    assert(policySource.includes("const allowedAssetsDir = path.resolve(appDir, 'assets');"), 'webContentsPolicy.js must define allowedAssetsDir');
    const resolvedNewTab = path.resolve(newtabHtmlPath);
    assert(resolvedNewTab.startsWith(path.resolve(allowedAssetsDir) + path.sep), 'assets/newtab.html must sit inside allowedAssetsDir');

    console.log('✓ webContentsPolicy.js asset whitelist compatibility verified');
}

console.log('All Zen Bento New Tab page regression tests passed successfully!');
