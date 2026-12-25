// scripts/sign-sentinel-feed.js
// Ed25519 key generation and signed feed builder for Mise Sentinel rule corpora

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { YaraEngine } = require('../main/sentinel/signatures/yaraEngine');

function parseArgs(argv) {
    const subcommand = argv[0] || '';
    const flags = {};
    for (let i = 1; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--force') {
            flags.force = true;
        } else if (arg.startsWith('--')) {
            const key = arg.slice(2);
            const next = argv[i + 1];
            if (!next || next.startsWith('--')) {
                throw new Error(`Missing value for argument: ${arg}`);
            }
            flags[key] = next;
            i += 1;
        }
    }
    return { subcommand, flags };
}

function runKeygen(flags) {
    const outDir = flags.out ? path.resolve(flags.out) : '';
    if (!outDir) {
        throw new Error('Usage: keygen --out <dir> [--force]');
    }
    fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
        fs.chmodSync(outDir, 0o700);
    }

    const privPath = path.join(outDir, 'feed-private.pem');
    const pubPath = path.join(outDir, 'feed-public.pem');

    if (!flags.force && (fs.existsSync(privPath) || fs.existsSync(pubPath))) {
        throw new Error(`Key files already exist in ${outDir}. Pass --force to overwrite.`);
    }

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' });

    fs.writeFileSync(privPath, privPem, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') {
        fs.chmodSync(privPath, 0o600);
    }
    fs.writeFileSync(pubPath, pubPem, { encoding: 'utf8', mode: 0o644 });

    console.log(`Generated Ed25519 keypair in ${outDir}`);
    console.log(pubPem.trim());
}

/**
 * Validate rules (when present) and sign a Sentinel feed manifest with Ed25519.
 * @param {object} manifest
 * @param {string} privPem
 * @returns {{ formatted: string, sigBase64: string, verified: boolean }}
 */
function signFeedManifest(manifest, privPem) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        throw new Error('Manifest must be a JSON object.');
    }

    if (Array.isArray(manifest.rules) && manifest.rules.length > 0) {
        const yara = new YaraEngine();
        yara.loadRuleSet({
            version: String(manifest.version || '1'),
            rules: manifest.rules
        });
        if (yara.errors.length > 0) {
            const detail = yara.errors.map((e) => `${e.ruleId || 'unknown'}: ${e.error}`).join('; ');
            throw new Error(`Invalid YARA rules in feed: ${detail}`);
        }
        yara.compile();
    }

    const formatted = JSON.stringify(manifest, null, 2);
    const bytes = Buffer.from(formatted, 'utf8');
    const privateKey = crypto.createPrivateKey(privPem);
    const publicKey = crypto.createPublicKey(privateKey);

    const sigBuf = crypto.sign(null, bytes, privateKey);
    const sigBase64 = sigBuf.toString('base64');
    const verified = crypto.verify(null, bytes, publicKey, sigBuf);
    if (!verified) {
        throw new Error('Self-verification of signed feed failed.');
    }

    return { formatted, sigBase64, verified };
}

function runSign(flags) {
    const inPath = flags.in ? path.resolve(flags.in) : '';
    const keyPath = flags.key ? path.resolve(flags.key) : '';
    const outDir = flags['out-dir'] ? path.resolve(flags['out-dir']) : '';
    if (!inPath || !keyPath || !outDir) {
        throw new Error('Usage: sign --in <manifest.json> --key <feed-private.pem> --out-dir <dir>');
    }

    const rawInput = fs.readFileSync(inPath, 'utf8');
    const manifest = JSON.parse(rawInput);
    const privPem = fs.readFileSync(keyPath, 'utf8');
    const { formatted, sigBase64, verified } = signFeedManifest(manifest, privPem);

    fs.mkdirSync(outDir, { recursive: true, mode: 0o755 });
    const feedOut = path.join(outDir, 'sentinel-feed.json');
    const sigOut = path.join(outDir, 'sentinel-feed.sig');
    fs.writeFileSync(feedOut, formatted, 'utf8');
    fs.writeFileSync(sigOut, `${sigBase64}\n`, 'utf8');

    const ruleCount = Array.isArray(manifest.rules) ? manifest.rules.length : 0;
    console.log(`Signed feed v${manifest.version || 0} (${ruleCount} rules) -> ${feedOut} (verified: ${verified})`);
}

function main() {
    const { subcommand, flags } = parseArgs(process.argv.slice(2));
    if (subcommand === 'keygen') {
        runKeygen(flags);
        return;
    }
    if (subcommand === 'sign') {
        runSign(flags);
        return;
    }
    console.error('Usage: node scripts/sign-sentinel-feed.js <keygen|sign> [options]');
    process.exitCode = 1;
}

if (require.main === module) {
    main();
}

module.exports = {
    parseArgs,
    runKeygen,
    signFeedManifest,
    runSign
};
