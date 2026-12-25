// tests/welcome-and-versioning.test.js
// Regression test suite for canonical versioning, version synchronisation,
// and the First Run Welcome onboarding experience

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

console.log('Running Mise welcome guide and versioning regression tests...');

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const welcomeHtmlPath = path.join(rootDir, 'assets', 'welcome.html');
const syncScriptPath = path.join(rootDir, 'scripts', 'sync-version.js');
const preloadPath = path.join(rootDir, 'preload.js');
const mainPath = path.join(rootDir, 'main.js');

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

// 1. Verify assets/welcome.html integrity and content
{
    assert(fs.existsSync(welcomeHtmlPath), 'assets/welcome.html must exist');
    const welcomeHtml = fs.readFileSync(welcomeHtmlPath, 'utf8');

    assert(welcomeHtml.includes('<!DOCTYPE html>'), 'Must contain valid HTML doctype');
    assert(welcomeHtml.includes('Welcome to Mise Browser'), 'Must contain welcome header title');
    assert(welcomeHtml.includes('Address Bar &amp; Search Bangs') || welcomeHtml.includes('Address Bar & Search Bangs'), 'Must document address bar and bangs');
    assert(welcomeHtml.includes('Vim-Inspired Link Hints'), 'Must document Link Hints mode');
    assert(welcomeHtml.includes('Dual Split Comparison View'), 'Must document split view');
    assert(welcomeHtml.includes('Accidental Closure Guard'), 'Must document closure guard for pinned tabs');
    assert(welcomeHtml.includes('Essential Shortcut Reference'), 'Must include shortcut cheat sheet table');

    // Verify zero double dashes in welcome guide text
    const lines = welcomeHtml.split('\n');
    let inStyleBlock = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes('<style>')) inStyleBlock = true;
        if (line.includes('</style>')) { inStyleBlock = false; continue; }
        if (inStyleBlock) continue;
        if (line.includes('<!--') && line.includes('-->')) continue;
        assert(!line.includes('--'), `Line ${i + 1} in welcome.html must not contain double dashes: "${line}"`);
    }

    console.log('✓ Welcome guide assets and content verified');
}

// 2. Verify IPC wiring for welcome path across main and preload
{
    const systemIpcPath = path.join(rootDir, 'main', 'systemIpc', 'guestAssetsIpc.js');
    const targetContent = fs.existsSync(systemIpcPath)
        ? fs.readFileSync(systemIpcPath, 'utf8')
        : fs.readFileSync(mainPath, 'utf8');
    const preloadContent = fs.readFileSync(preloadPath, 'utf8');

    assert(targetContent.includes("ipcMain.on('get-welcome-path'"), 'systemIpc.js must register get-welcome-path IPC handler');
    assert(
        targetContent.includes("path.join(appDir, 'assets', 'welcome.html')") ||
        targetContent.includes("path.join(__dirname, 'assets', 'welcome.html')"),
        'systemIpc.js must resolve assets/welcome.html'
    );
    assert(preloadContent.includes("getWelcomePath: () => ipcRenderer.sendSync('get-welcome-path')"), 'preload.js must expose getWelcomePath API');

    console.log('✓ First run welcome path IPC channels verified');
}

// 3. Verify Command Palette registration for welcome guide and community feedback
{
    const commandCatalogPath = path.join(rootDir, 'modules', 'overlays', 'commands', 'systemCommands.js');
    const cpContent = fs.readFileSync(commandCatalogPath, 'utf8');

    assert(cpContent.includes("id: 'show-welcome'"), 'Command Palette must register show-welcome command');
    assert(cpContent.includes("title: 'Show Welcome & Quick Start Guide'"), 'show-welcome must have human readable title');
    assert(cpContent.includes("id: 'submit-feedback-or-report-bug'"), 'Command Palette must register submit-feedback-or-report-bug command');
    assert(cpContent.includes("id: 'contact-developer-email'"), 'Command Palette must register contact-developer-email command');
    assert(cpContent.includes("id: 'open-matrix-community'"), 'Command Palette must register open-matrix-community command');
    assert(cpContent.includes("id: 'open-github-discussions'"), 'Command Palette must register open-github-discussions command');

    const whatsNewPath = path.join(rootDir, 'assets', 'whats-new.html');
    const whatsNewContent = fs.readFileSync(whatsNewPath, 'utf8');
    assert(whatsNewContent.includes('Your Voice Shapes Mise'), "What's New must include the community feedback invitation card");
    assert(whatsNewContent.includes('href="mailto:rakosn1cek@zohomail.eu?subject=%5BMise%20Browser%20Feedback%5D"'), "What's New must link to developer email");
    assert(whatsNewContent.includes('href="https://discord.gg/zR4H7PNWJu"'), "What's New must link to Discord Community");
    assert(!whatsNewContent.includes('matrix.to'), "What's New must not contain removed Matrix links");
    assert(whatsNewContent.includes('href="https://github.com/Rakosn1cek/Mise-browser/discussions"'), "What's New must link to GitHub Discussions");

    const preferencesHtml = fs.readFileSync(path.join(rootDir, 'templates', 'preferences.html'), 'utf8');
    assert(preferencesHtml.includes('id="HelpDiscordCommunityBtn"'), 'Preferences Help tab must include HelpDiscordCommunityBtn');
    assert(!preferencesHtml.includes('HelpMatrixCommunityBtn'), 'Preferences Help tab must not include HelpMatrixCommunityBtn');

    const preferencesJs = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'preferences.js'), 'utf8');
    assert(preferencesJs.includes('HelpDiscordCommunityBtn'), 'preferences.js must wire HelpDiscordCommunityBtn');
    assert(preferencesJs.includes("spawnTabWithUrl('https://discord.gg/zR4H7PNWJu')"), 'preferences.js must link to Discord Community');
    assert(!preferencesJs.includes('HelpMatrixCommunityBtn'), 'preferences.js must not reference HelpMatrixCommunityBtn');

    console.log('✓ Command Palette actions and What\'s New feedback section verified');
}

// 4. Verify userscript wrapper dynamic version injection
{
    const { buildUserScriptWrapper } = require('../modules/userScriptShim.js');
    const mockItem = {
        name: 'Test Script',
        scriptId: 'test-123',
        code: 'console.log("hello");',
        meta: { name: 'Test Script', version: '2.4.1' }
    };

    const wrapperWithDynamicVer = buildUserScriptWrapper(mockItem, '1.2.3');
    assert(wrapperWithDynamicVer.includes('"1.2.3"'), 'Wrapper must inject the supplied application version');
    assert(!wrapperWithDynamicVer.includes('"0.15.0"'), 'Wrapper must not contain hardcoded 0.15.0');

    const wrapperDefault = buildUserScriptWrapper(mockItem);
    assert(wrapperDefault.includes('"1.0.0"'), 'Wrapper without version must fallback gracefully');

    console.log('✓ Userscript shim dynamic versioning verified');
}

// 5. Verify scripts/sync-version.js execution and consistency
{
    assert(fs.existsSync(syncScriptPath), 'scripts/sync-version.js must exist');
    const output = execSync('node scripts/sync-version.js', { cwd: rootDir, encoding: 'utf8' });
    assert(output.includes(`Synchronising repository files to Mise Browser v${pkg.version}...`), 'sync-version must report current package.json version');

    const readmeContent = fs.readFileSync(path.join(rootDir, 'README.md'), 'utf8');
    assert(readmeContent.includes(`Download Packages (v${pkg.version})`), 'README must reflect current package version');
    assert(readmeContent.includes(`Latest Release**: [**v${pkg.version}**]`), 'README latest release badge must match package version');

    const downloadsContent = fs.readFileSync(path.join(rootDir, 'docs', 'downloads.md'), 'utf8');
    assert(downloadsContent.includes(`/download/v${pkg.version}/Mise.Browser-${pkg.version}-arm64.dmg`), 'downloads.md must keep -arm64 DMG URL');
    assert(downloadsContent.includes(`/download/v${pkg.version}/Mise.Browser-${pkg.version}-arm64-mac.zip`), 'downloads.md must keep -arm64 ZIP URL');
    assert(!downloadsContent.includes(`/download/v${pkg.version}/Mise.Browser-${pkg.version}.dmg`), 'downloads.md must not strip -arm64 from DMG URL');
    assert(!downloadsContent.includes(`/download/v${pkg.version}/Mise.Browser-${pkg.version}-mac.zip`), 'downloads.md must not strip -arm64 from ZIP URL');

    console.log('✓ Version synchronisation automation verified');
}

console.log('All welcome guide & versioning tests passed successfully!');
