// tests/electron-fuses.test.js
// Regression tests for Electron Fuses packaging hardening and documentation sync

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FuseVersion, FuseV1Options } = require('@electron/fuses');

console.log('Running Electron Fuses hardening tests...');

const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const afterPack = require(path.join(rootDir, 'scripts', 'after-pack-fuses.js'));

// 1. package.json dependency and electron-builder hook checks
assert(pkg.devDependencies && pkg.devDependencies['@electron/fuses'], '@electron/fuses must be listed in devDependencies');
assert(!pkg.dependencies || !pkg.dependencies['@electron/fuses'], '@electron/fuses must not be a runtime dependency');
assert.strictEqual(pkg.build.asar, true, 'package.json build.asar must be true');
assert.strictEqual(pkg.build.afterPack, 'scripts/after-pack-fuses.js', 'package.json build.afterPack must point to scripts/after-pack-fuses.js');
console.log('✓ package.json devDependency and electron-builder afterPack checks passed');

// 2. afterPack export and FUSE_CONFIG checks
assert.strictEqual(typeof afterPack, 'function', 'scripts/after-pack-fuses.js must export an afterPack function');
assert.strictEqual(typeof afterPack.resolvePackagedExecutablePath, 'function', 'afterPack must expose resolvePackagedExecutablePath');
assert(afterPack.FUSE_CONFIG && typeof afterPack.FUSE_CONFIG === 'object', 'afterPack must expose FUSE_CONFIG');

const cfg = afterPack.FUSE_CONFIG;
assert.strictEqual(cfg.version, FuseVersion.V1, 'Fuse version must be FuseVersion.V1');
assert.strictEqual(cfg[FuseV1Options.RunAsNode], false, 'RunAsNode must be disabled');
assert.strictEqual(cfg[FuseV1Options.EnableNodeOptionsEnvironmentVariable], false, 'EnableNodeOptionsEnvironmentVariable must be disabled');
assert.strictEqual(cfg[FuseV1Options.EnableNodeCliInspectArguments], false, 'EnableNodeCliInspectArguments must be disabled');
assert.strictEqual(cfg[FuseV1Options.OnlyLoadAppFromAsar], true, 'OnlyLoadAppFromAsar must be enabled');
assert.strictEqual(cfg[FuseV1Options.EnableCookieEncryption], false, 'EnableCookieEncryption must remain false for Linux Wayland compatibility');
assert.strictEqual(cfg[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], false, 'EnableEmbeddedAsarIntegrityValidation must remain false until signing hashes are wired');
assert.strictEqual(cfg[FuseV1Options.LoadBrowserProcessSpecificV8Snapshot], false, 'LoadBrowserProcessSpecificV8Snapshot must remain false');
assert.strictEqual(cfg[FuseV1Options.GrantFileProtocolExtraPrivileges], true, 'GrantFileProtocolExtraPrivileges must remain true whilst index.html uses loadFile');
console.log('✓ FUSE_CONFIG values passed');

// 3. Cross-platform executable path resolution checks
const linuxPath = afterPack.resolvePackagedExecutablePath({
    electronPlatformName: 'linux',
    appOutDir: '/tmp/dist/linux-unpacked',
    packager: {
        executableName: 'mise-browser',
        appInfo: { productFilename: 'Mise Browser' }
    }
});
assert.strictEqual(linuxPath, path.join('/tmp/dist/linux-unpacked', 'mise-browser'));

const darwinPath = afterPack.resolvePackagedExecutablePath({
    electronPlatformName: 'darwin',
    appOutDir: '/tmp/dist/mac-arm64',
    packager: {
        appInfo: { productFilename: 'Mise Browser' }
    }
});
assert.strictEqual(darwinPath, path.join('/tmp/dist/mac-arm64', 'Mise Browser.app'));

const winPath = afterPack.resolvePackagedExecutablePath({
    electronPlatformName: 'win32',
    appOutDir: '/tmp/dist/win-unpacked',
    packager: {
        appInfo: { productFilename: 'Mise Browser' }
    }
});
assert.strictEqual(winPath, path.join('/tmp/dist/win-unpacked', 'Mise Browser.exe'));
console.log('✓ Cross-platform executable path resolution passed');

// 4. Documentation synchronisation checks
for (const relPath of ['SECURITY.md', path.join('docs', 'guide', 'security-policy.md')]) {
    const content = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
    assert(content.includes('Electron Binary Fuses'), `${relPath} must document Electron Binary Fuses`);
    assert(content.includes('OnlyLoadAppFromAsar: true'), `${relPath} must list OnlyLoadAppFromAsar: true`);
    assert(!content.includes('—'), `${relPath} must not contain em-dashes`);
}
console.log('✓ Documentation synchronisation checks passed');
