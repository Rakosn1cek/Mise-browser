// tests/windows-file-urls.test.js
// Regression tests for cross-platform file:// URL handling and Windows portable packaging

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const origRequire = Module.prototype.require;
Module.prototype.require = function(id) {
    if (id === 'electron') {
        return {
            app: {
                getPath: () => path.join(__dirname, '..')
            },
            ipcMain: {
                handle: () => {},
                on: () => {}
            }
        };
    }
    return origRequire.apply(this, arguments);
};

const {
    fsPathToFileUrl,
    fileUrlToFsPath,
    isPathInsideDir,
    isSameFsPath
} = require('../main/urlUtils');
const security = require('../security');

console.log('Running Mise Windows file:// URL and packaging tests...');

// 1. fsPathToFileUrl produces canonical file:/// URLs for Windows and POSIX paths
{
    const winPath = 'C:\\Program Files\\Mise Browser\\resources\\app.asar\\assets\\welcome.html';
    const winUrl = fsPathToFileUrl(winPath, { platform: 'win32' });
    assert.equal(
        winUrl,
        'file:///C:/Program%20Files/Mise%20Browser/resources/app.asar/assets/welcome.html',
        'Windows path must encode spaces and include three slashes'
    );

    const posixPath = '/opt/Mise Browser/assets/welcome.html';
    const posixUrl = fsPathToFileUrl(posixPath, { platform: 'linux' });
    assert.equal(
        posixUrl,
        'file:///opt/Mise%20Browser/assets/welcome.html',
        'POSIX path must encode spaces and include three slashes'
    );

    assert.equal(fsPathToFileUrl(''), '', 'Empty path must return empty string');
    console.log('✓ fsPathToFileUrl formatting verified');
}

// 2. fileUrlToFsPath decodes Windows file:// URLs cleanly and rejects remote hosts
{
    const winUrl = 'file:///C:/Program%20Files/Mise%20Browser/resources/app.asar/assets/welcome.html';
    const decodedWin = fileUrlToFsPath(winUrl, { platform: 'win32' });
    assert.equal(
        decodedWin,
        'C:\\Program Files\\Mise Browser\\resources\\app.asar\\assets\\welcome.html',
        'Windows file:// URL must not retain leading slash or duplicate drive letter'
    );

    assert.equal(
        fileUrlToFsPath('file://evil-host/C:/Windows/System32/calc.exe', { platform: 'win32' }),
        null,
        'Remote UNC file:// host must be rejected'
    );
    assert.equal(fileUrlToFsPath('https://example.com/welcome.html'), null, 'Non-file URL must return null');
    assert.equal(fileUrlToFsPath('not-a-url'), null, 'Malformed URL must return null');
    console.log('✓ fileUrlToFsPath decoding and host rejection verified');
}

// 3. isPathInsideDir and isSameFsPath handle Windows case-insensitivity and traversal
{
    const baseDir = 'C:\\Program Files\\Mise Browser\\resources\\app.asar\\assets';
    const insideUpper = 'C:\\Program Files\\Mise Browser\\resources\\app.asar\\assets\\welcome.html';
    const insideLower = 'c:\\program files\\mise browser\\resources\\app.asar\\assets\\pdfjs\\viewer.html';
    const escaped = 'C:\\Program Files\\Mise Browser\\resources\\app.asar\\assets\\..\\main.js';

    assert.equal(isPathInsideDir(insideUpper, baseDir, { platform: 'win32' }), true);
    assert.equal(isPathInsideDir(insideLower, baseDir, { platform: 'win32' }), true);
    assert.equal(isPathInsideDir(escaped, baseDir, { platform: 'win32' }), false);

    assert.equal(
        isSameFsPath(
            'C:\\Mise\\index.html',
            'c:\\mise\\sub\\..\\index.html',
            { platform: 'win32' }
        ),
        true
    );
    assert.equal(
        isSameFsPath('/opt/Mise/index.html', '/opt/mise/index.html', { platform: 'linux' }),
        false
    );
    console.log('✓ isPathInsideDir and isSameFsPath verified');
}

// 4. security.prepareWebviewAttach permits bundled assets generated via fsPathToFileUrl
{
    const rootDir = path.resolve(__dirname, '..');
    const pinnedPreload = path.join(rootDir, 'webview-preload.js');
    const bundledPages = [
        path.join(rootDir, 'assets', 'welcome.html'),
        path.join(rootDir, 'assets', 'whats-new.html'),
        path.join(rootDir, 'assets', 'newtab.html'),
        path.join(rootDir, 'assets', 'error.html'),
        path.join(rootDir, 'assets', 'pdfjs', 'viewer.html')
    ];

    for (const pagePath of bundledPages) {
        const src = fsPathToFileUrl(pagePath);
        const decision = security.prepareWebviewAttach(
            { partition: 'persist:default' },
            { src },
            { preloadPath: pinnedPreload }
        );
        assert.equal(decision.allowed, true, `Bundled asset must be allowed in webview: ${src}`);
    }
    console.log('✓ prepareWebviewAttach permits bundled assets via fsPathToFileUrl');
}

// 5. Windows packaging targets use zip + nsis (no temp-extracting portable target)
{
    const rootDir = path.resolve(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    const winTargets = pkg.build?.win?.target || [];
    assert(winTargets.includes('zip'), 'package.json build.win.target must include zip');
    assert(winTargets.includes('nsis'), 'package.json build.win.target must include nsis');
    assert(!winTargets.includes('portable'), 'package.json build.win.target must not include portable');

    const releaseYml = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'release.yml'), 'utf8');
    assert(
        releaseYml.includes('npx electron-builder --win nsis zip --x64'),
        'release.yml must build --win nsis zip --x64'
    );
    console.log('✓ Windows packaging configuration verified');
}
