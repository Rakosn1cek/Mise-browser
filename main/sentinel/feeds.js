// engine/feeds.js
// Ed25519-signed rule and hash feed verifier with anti-rollback and atomic 0o600 swap

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { YaraEngine } = require('./signatures/yaraEngine');

function verifySignedManifest(manifestBytes, signatureBase64, publicKeyPem) {
    if (!manifestBytes || !signatureBase64 || !publicKeyPem) return false;
    try {
        const data = Buffer.isBuffer(manifestBytes) ? manifestBytes : Buffer.from(manifestBytes, 'utf8');
        const sig = Buffer.from(String(signatureBase64).trim(), 'base64');
        return crypto.verify(null, data, publicKeyPem, sig);
    } catch {
        return false;
    }
}

async function writeAtomic0o600(filePath, content) {
    const dir = path.dirname(filePath);
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    const fh = await fs.promises.open(tmpPath, 'w', 0o600);
    try {
        await fh.writeFile(content, 'utf8');
        await fh.sync();
    } finally {
        await fh.close();
    }
    if (process.platform !== 'win32') {
        await fs.promises.chmod(tmpPath, 0o600);
    }
    await fs.promises.rename(tmpPath, filePath);
}

async function applySignedFeedUpdate({
    manifestBytes,
    signatureBase64,
    publicKeyPem,
    currentVersion = 0,
    targetDir,
    isPrivate = false
} = {}) {
    if (isPrivate === true) {
        return { updated: false, reason: 'Private Mode blocks feed updates', version: currentVersion };
    }

    if (!verifySignedManifest(manifestBytes, signatureBase64, publicKeyPem)) {
        const err = new Error('Ed25519 signature verification failed for rule feed.');
        err.code = 'INVALID_FEED_SIGNATURE';
        throw err;
    }

    const rawStr = Buffer.isBuffer(manifestBytes) ? manifestBytes.toString('utf8') : String(manifestBytes);
    const manifest = JSON.parse(rawStr);

    if (typeof manifest.version !== 'number' || !Number.isFinite(manifest.version)) {
        const err = new Error('Feed manifest is missing a numeric version.');
        err.code = 'INVALID_FEED_VERSION';
        throw err;
    }

    if (manifest.version <= currentVersion) {
        const err = new Error(`Feed rollback rejected (incoming v${manifest.version} <= current v${currentVersion}).`);
        err.code = 'FEED_ROLLBACK_REJECTED';
        throw err;
    }

    // Compile and validate rules in memory before touching disk
    if (manifest.rules) {
        const validator = new YaraEngine();
        validator.loadRuleSet(manifest.rules);
        validator.compile();
    }

    if (targetDir) {
        const destPath = path.join(targetDir, 'sentinel-feed.json');
        await writeAtomic0o600(destPath, JSON.stringify(manifest, null, 2));
    }

    return {
        updated: true,
        version: manifest.version,
        ruleCount: Array.isArray(manifest.rules) ? manifest.rules.length : 0
    };
}

module.exports = {
    verifySignedManifest,
    applySignedFeedUpdate
};
