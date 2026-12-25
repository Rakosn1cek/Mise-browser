// tests/sentinel-phase-b3.test.js
// Verification for Mise Sentinel Phase B3: Security Console UI, XSS-free DOM, download chips, context menu, palette, and preferences

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// 1. Template, CSS, and zero-innerHTML verification
{
    const templateLoaderSrc = read('modules/templateLoader.js');
    assert.ok(templateLoaderSrc.includes("'security-console': 'templates/security-console.html'"));

    const html = read('templates/security-console.html');
    assert.ok(html.includes('id="SecurityConsoleOverlay"'));
    assert.ok(html.includes('tabindex="-1"'));
    assert.ok(html.includes('Decoded Layers (l)'));
    assert.ok(html.includes('id="SentinelTabBtnScanner"'));
    assert.ok(html.includes('id="SentinelTabBtnReport"'));
    assert.ok(html.includes('id="SentinelTabBtnQuarantine"'));

    const overlaysCss = read('styles/overlays.css');
    assert.ok(overlaysCss.includes("@import './overlays/securityConsole.css';"));

    const sentinelCss = read('styles/overlays/securityConsole.css');
    assert.ok(sentinelCss.includes('body.light-mode'));
    assert.ok(sentinelCss.includes('position: absolute'));
    assert.ok(sentinelCss.includes('var(--bg-overlay)'));
    assert.ok(sentinelCss.includes('var(--text)'));
    assert.ok(sentinelCss.includes('var(--accent)'));
    assert.ok(sentinelCss.includes('var(--border)'));
    assert.equal(sentinelCss.includes('#16161e'), false, 'securityConsole.css must not hardcode #16161e');
    assert.equal(sentinelCss.includes('#1a1b26'), false, 'securityConsole.css must not hardcode #1a1b26');
    assert.equal(sentinelCss.includes('#787c99'), false, 'securityConsole.css must not hardcode #787c99');

    const consoleJs = read('modules/overlays/securityConsole.js');
    const sentinelUiFiles = [
        consoleJs,
        read('modules/overlays/sentinel/domUtils.js'),
        read('modules/overlays/sentinel/reportView.js'),
        read('modules/overlays/sentinel/quarantineView.js'),
        read('modules/overlays/sentinel/feedAuditView.js'),
        read('modules/overlays/sentinel/sentinelPreferences.js')
    ];
    assert.ok(consoleJs.includes("'#webview-container'"));
    for (const src of sentinelUiFiles) {
        assert.equal(src.includes('innerHTML'), false, 'Sentinel UI modules must never use innerHTML');
    }
    const combinedUi = sentinelUiFiles.join('\n');
    assert.ok(combinedUi.includes('textContent'), 'Sentinel UI modules must render via textContent');
    assert.ok(combinedUi.includes('state.sentinelEnabled'));
    assert.ok(consoleJs.includes("e.key === 'j'") && consoleJs.includes("e.key === 'k'"));
    assert.ok(consoleJs.includes("e.key === 's'") && consoleJs.includes("e.key === 'l'"));
    assert.ok(consoleJs.includes('focusActiveWebview'), 'securityConsole.js must restore focus to active webview on close');
    assert.ok(consoleJs.includes('state.securityConsoleActive'), 'securityConsole.js must track state.securityConsoleActive');
    assert.equal(consoleJs.includes("prefs.style.display = 'none'"), false, 'securityConsole.js must not hide PreferencesOverlay directly without toggling state');
    assert.ok(consoleJs.includes('togglePreferencesView'), 'securityConsole.js must close Preferences via togglePreferencesView');
}

// 2. Preferences toggles under #tab-sentinel
{
    const prefsHtml = read('templates/preferences.html');
    const sentinelTabMatch = prefsHtml.match(/<section[^>]*id="tab-sentinel"[^>]*>([\s\S]*?)<\/section>/);
    assert.ok(sentinelTabMatch, '#tab-sentinel section must exist');
    const sentinelTabContent = sentinelTabMatch[1];
    assert.ok(sentinelTabContent.includes('id="sentinel-preferences-section"'), '#sentinel-preferences-section must reside in #tab-sentinel');

    const privacyTabMatch = prefsHtml.match(/<section[^>]*id="tab-privacy"[^>]*>([\s\S]*?)<\/section>/);
    assert.ok(privacyTabMatch, '#tab-privacy section must exist');
    assert.equal(privacyTabMatch[1].includes('id="sentinel-preferences-section"'), false, '#sentinel-preferences-section must not reside in #tab-privacy');

    assert.ok(prefsHtml.includes('id="sentinel-preferences-section"'));
    assert.ok(prefsHtml.includes('id="setting-sentinel-enabled"'));
    assert.ok(prefsHtml.includes('id="setting-sentinel-auto-quarantine"'));
    assert.ok(prefsHtml.includes('id="setting-sentinel-os-av"'));
    assert.ok(prefsHtml.includes('id="setting-sentinel-hash-reputation"'));
    assert.ok(prefsHtml.includes('id="setting-sentinel-pkg-intel"'));
    assert.ok(prefsHtml.includes('id="setting-sentinel-signed-feeds"'));
    assert.ok(prefsHtml.includes('id="setting-sentinel-open-console-btn"'));
    assert.ok(prefsHtml.includes('id="setting-sentinel-open-vault-btn"'));

    const prefsJs = read('modules/overlays/preferences.js');
    assert.ok(prefsJs.includes('syncSentinelPreferencesUI'));
    assert.ok(prefsJs.includes('setupSentinelPreferenceControls'));
    assert.ok(prefsJs.includes("overlay.style.display !== 'none'"), 'togglePreferencesView must guard against DOM visibility desync');
    assert.ok(prefsJs.includes('closeSecurityConsole({ restoreFocus: false })'), 'togglePreferencesView must close SecurityConsoleOverlay when opening Preferences');
    assert.ok(prefsJs.split(/\r?\n/).length < 950, 'modules/overlays/preferences.js must remain under 950 lines');
}

// 3. Download chips & Danger confirmation gate
{
    const dlJs = read('modules/downloads.js');
    assert.ok(dlJs.includes('handleSentinelDownloadScan'));
    assert.ok(dlJs.includes('sentinel-download-chip-row'));
    assert.ok(dlJs.includes('Open Report'));
    assert.ok(dlJs.includes('Open Anyway'));
    assert.ok(dlJs.includes('sentinelConfirmOpen'));
}

// 4. Context menu conditional entry & Command Palette visibility gating
{
    const ctxJs = read('main/contextMenus.js');
    assert.ok(ctxJs.includes('Scan Link with Mise Sentinel'));
    assert.ok(ctxJs.includes('ALLOWED_RAW_HOSTS'));

    const paletteJs = read('modules/overlays/commandPalette.js');
    assert.ok(paletteJs.includes('cmd.isVisible'));

    const toolsJs = read('modules/overlays/commands/toolsCommands.js');
    assert.ok(toolsJs.includes('open-security-console'));
    assert.ok(toolsJs.includes('open-quarantine-vault'));
    assert.ok(toolsJs.includes('scan-clipboard-sentinel'));
    assert.ok(toolsJs.includes('state.sentinelEnabled'));
}

// 4b. Functional regression test for "Scan Link with Mise Sentinel" context menu click
{
    const Module = require('node:module');
    const origLoad = Module._load;
    Module._load = function patchedLoad(request, parent, isMain) {
        if (request === 'electron') {
            return {
                app: { getPath: () => '/tmp', isPackaged: false },
                session: { fromPartition: () => ({}), defaultSession: {} },
                ipcMain: { handle: () => {}, on: () => {} },
                Menu: class { constructor() { this.items = []; } append(i) { this.items.push(i); } },
                MenuItem: class { constructor(o) { Object.assign(this, o); } },
                shell: { openExternal: async () => {}, openPath: async () => '' },
                clipboard: { writeText: () => {} }
            };
        }
        return origLoad.call(this, request, parent, isMain);
    };
    try {
        const contextMenus = require('../main/contextMenus');
        const sent = [];
        const targetUrl = 'https://codeberg.org/user/repo/src/branch/main/install.sh';
        const mockWc = {
            session: { isPersistent: () => true, storagePath: '/tmp' },
            getURL: () => 'https://codeberg.org/user/repo',
            getTitle: () => 'Repo'
        };
        const menu = contextMenus.buildWebviewContextMenu(
            { linkURL: targetUrl },
            mockWc,
            {
                getMainWindow: () => ({
                    isDestroyed: () => false,
                    webContents: { send: (...args) => sent.push(args) }
                }),
                loadConfig: () => ({ sentinel_enabled: true })
            }
        );
        const scanItem = menu.items.find((i) => i.label === 'Scan Link with Mise Sentinel');
        assert.ok(scanItem, 'Scan Link with Mise Sentinel item must be present');
        assert.doesNotThrow(() => scanItem.click());
        assert.deepEqual(sent, [['master-shortcut', 'sentinel-scan-url', targetUrl]]);
    } finally {
        Module._load = origLoad;
    }
}

// 5. Strict file line budgets
{
    const budgets = [
        ['main.js', 600],
        ['renderer.js', 280],
        ['index.html', 260],
        ['main/sentinel/index.js', 150],
        ['modules/overlays/preferences.js', 950],
        ['modules/overlays/commandPalette.js', 400],
        ['modules/overlays/commands/toolsCommands.js', 550]
    ];
    for (let i = 0; i < budgets.length; i += 1) {
        const [file, maxLines] = budgets[i];
        const lines = read(file).split(/\r?\n/).length;
        assert.ok(lines < maxLines, `${file} exceeded line budget (${lines} >= ${maxLines})`);
    }
}

console.log('✓ Mise Sentinel Phase B3 UI, Security Console, chips, preferences, and line budgets verified');
