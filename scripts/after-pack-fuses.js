// scripts/after-pack-fuses.js
// Electron Fuses hardening hook executed by electron-builder after packaging

const path = require('node:path');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');

const FUSE_CONFIG = Object.freeze({
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
    // Host shell loads index.html via loadFile and fetches local templates over file://
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: true
});

function resolvePackagedExecutablePath(context) {
    if (!context || !context.appOutDir || !context.packager || !context.packager.appInfo) {
        throw new Error('Invalid electron-builder afterPack context');
    }

    const platform = context.electronPlatformName;
    const appOutDir = context.appOutDir;
    const productFilename = context.packager.appInfo.productFilename;

    if (platform === 'darwin') {
        return path.join(appOutDir, `${productFilename}.app`);
    }
    if (platform === 'win32') {
        return path.join(appOutDir, `${productFilename}.exe`);
    }

    const execName = context.packager.executableName || productFilename;
    return path.join(appOutDir, execName);
}

async function afterPack(context) {
    const executablePath = resolvePackagedExecutablePath(context);
    await flipFuses(executablePath, {
        ...FUSE_CONFIG,
        resetAdHocDarwinSignature: context.electronPlatformName === 'darwin'
    });
}

afterPack.FUSE_CONFIG = FUSE_CONFIG;
afterPack.resolvePackagedExecutablePath = resolvePackagedExecutablePath;

module.exports = afterPack;
