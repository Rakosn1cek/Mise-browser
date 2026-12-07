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
    assert.ok(html.includes('id="SentinelTabBtnScanner"'));
    assert.ok(html.includes('id="SentinelTabBtnReport"'));
    assert.ok(html.includes('id="SentinelTabBtnQuarantine"'));

    const overlaysCss = read('styles/overlays.css');
    assert.ok(overlaysCss.includes("@import './overlays/securityConsole.css';"));

    const sentinelCss = read('styles/overlays/securityConsole.css');
    assert.ok(sentinelCss.includes('body.light-mode'));
    assert.ok(sentinelCss.includes('position: absolute'));

    const consoleJs = read('modules/overlays/securityConsole.js');
    assert.ok(consoleJs.includes("'#webview-container'"));
    assert.equal(consoleJs.includes('innerHTML'), false, 'securityConsole.js must never use innerHTML');
    assert.ok(consoleJs.includes('textContent'), 'securityConsole.js must render via textContent');
    assert.ok(consoleJs.includes('state.sentinelEnabled'));
    assert.ok(consoleJs.includes("e.key === 'j'") && consoleJs.includes("e.key === 'k'"));
    assert.ok(consoleJs.includes("e.key === 's'") && consoleJs.includes("e.key === 'd'"));
}

// 2. Preferences toggles under #tab-privacy
{
    const prefsHtml = read('templates/preferences.html');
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
