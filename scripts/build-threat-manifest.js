// scripts/build-threat-manifest.js
// Ed25519 keygen and signed Threat Shield manifest + rolling delta builder

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {
    SCHEMA_VERSION,
    sha256Hex,
    signManifest,
    verifyManifest,
    canonicaliseDomains,
    buildDelta
} = require('../main/threatManifest');
const { THREAT_TIERS, parseUpstreamHeaderMeta } = require('../main/threatShield');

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

    const privPath = path.join(outDir, 'threat-manifest-private.pem');
    const pubPath = path.join(outDir, 'threat-manifest-public.pem');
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
    console.log(`Generated Ed25519 Threat Shield keypair in ${outDir}`);
    console.log(pubPem.trim());
}

function extractDomainsFromRaw(rawText, format) {
    const hosts = new Set();
    let start = 0;
    const len = rawText.length;
    while (start < len) {
        const nl = rawText.indexOf('\n', start);
        const end = nl === -1 ? len : nl;
        let line = rawText.slice(start, end).trim();
        start = nl === -1 ? len : nl + 1;
        if (!line || line.charCodeAt(0) === 35 || line.charCodeAt(0) === 33) continue;

        if (format === 'hosts') {
            const hashIdx = line.indexOf('#');
            if (hashIdx !== -1) line = line.slice(0, hashIdx).trim();
            if (!line) continue;
            let sp = 0;
            while (sp < line.length && line.charCodeAt(sp) > 32) sp += 1;
            while (sp < line.length && line.charCodeAt(sp) <= 32) sp += 1;
            if (sp >= line.length) continue;
            let endHost = sp;
            while (endHost < line.length && line.charCodeAt(endHost) > 32) endHost += 1;
            hosts.add(line.slice(sp, endHost).toLowerCase());
        } else if (format === 'urls') {
            try {
                const parsed = new URL(line);
                if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                    hosts.add(parsed.hostname.toLowerCase());
                }
            } catch (_) {}
        } else {
            if (line.startsWith('||') && line.endsWith('^')) {
                hosts.add(line.slice(2, -1).toLowerCase());
            } else {
                hosts.add(line.toLowerCase());
            }
        }
    }
    return hosts;
}

function discoverPreviousSnapshots(prevDir, tier, currentVersion, windowSize) {
    if (!prevDir || !fs.existsSync(prevDir)) return [];
    const prefix = `snapshot-${tier}-v`;
    const suffix = '.txt.gz';
    const entries = fs.readdirSync(prevDir);
    const snapshots = [];
    for (let i = 0; i < entries.length; i += 1) {
        const name = entries[i];
        if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
        const verStr = name.slice(prefix.length, -suffix.length);
        const ver = Number.parseInt(verStr, 10);
        if (!Number.isInteger(ver) || ver < 1 || ver >= currentVersion) continue;
        snapshots.push({ version: ver, filePath: path.join(prevDir, name) });
    }
    snapshots.sort((a, b) => b.version - a.version);
    return snapshots.slice(0, windowSize);
}

function determineNextVersion(flags, prevDir, tier) {
    if (flags.version !== undefined) {
        const explicit = Number.parseInt(flags.version, 10);
        if (!Number.isInteger(explicit) || explicit < 1) {
            throw new Error('--version must be a positive integer');
        }
        return explicit;
    }
    let maxPrev = 0;
    if (prevDir && fs.existsSync(prevDir)) {
        const manifestFile = path.join(prevDir, `manifest-${tier}.json`);
        if (fs.existsSync(manifestFile)) {
            try {
                const prevManifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
                if (Number.isInteger(prevManifest?.version) && prevManifest.version > maxPrev) {
                    maxPrev = prevManifest.version;
                }
            } catch (_) {}
        }
        const prefix = `snapshot-${tier}-v`;
        const suffix = '.txt.gz';
        const entries = fs.readdirSync(prevDir);
        for (let i = 0; i < entries.length; i += 1) {
            const name = entries[i];
            if (name.startsWith(prefix) && name.endsWith(suffix)) {
                const ver = Number.parseInt(name.slice(prefix.length, -suffix.length), 10);
                if (Number.isInteger(ver) && ver > maxPrev) maxPrev = ver;
            }
        }
    }
    return maxPrev + 1;
}

async function runBuild(flags) {
    const tier = flags.tier === 'strict' ? 'strict' : 'standard';
    const keyPath = flags.key ? path.resolve(flags.key) : '';
    const keyId = flags['key-id'] || '';
    const baseUrlRaw = flags['base-url'] || '';
    const outDir = flags['out-dir'] ? path.resolve(flags['out-dir']) : '';
    if (!keyPath || !keyId || !baseUrlRaw || !outDir) {
        throw new Error('Usage: build --tier <standard|strict> --key <priv.pem> --key-id <id> --base-url <https://...> --out-dir <dir> [--prev-dir <dir>] [--window 14] [--ttl-hours 72] [--input-file <path>] [--version <n>]');
    }

    const baseUrl = baseUrlRaw.replace(/\/+$/, '');
    if (!baseUrl.startsWith('https://')) {
        throw new Error('--base-url must use https://');
    }

    const prevDir = flags['prev-dir'] ? path.resolve(flags['prev-dir']) : '';
    const windowSize = flags.window ? Math.max(1, Number.parseInt(flags.window, 10) || 14) : 14;
    const ttlHours = flags['ttl-hours'] ? Math.max(1, Number.parseInt(flags['ttl-hours'], 10) || 72) : 72;
    const version = determineNextVersion(flags, prevDir, tier);

    const feedDefs = THREAT_TIERS[tier];
    const allHosts = new Set();
    const feedMeta = [];

    if (flags['input-file']) {
        const rawText = fs.readFileSync(path.resolve(flags['input-file']), 'utf8');
        const headerMeta = parseUpstreamHeaderMeta(rawText);
        const extracted = extractDomainsFromRaw(rawText, feedDefs[0].format);
        for (const h of extracted) allHosts.add(h);
        feedMeta.push({
            id: feedDefs[0].id,
            url: feedDefs[0].url,
            sha256: sha256Hex(rawText),
            upstreamUpdatedAt: headerMeta.upstreamUpdatedAt
        });
    } else {
        for (let i = 0; i < feedDefs.length; i += 1) {
            const def = feedDefs[i];
            const res = await fetch(def.url, { signal: AbortSignal.timeout(60_000) });
            if (!res.ok) {
                throw new Error(`Failed to fetch ${def.id}: HTTP ${res.status}`);
            }
            const rawText = await res.text();
            const headerMeta = parseUpstreamHeaderMeta(rawText);
            const extracted = extractDomainsFromRaw(rawText, def.format);
            for (const h of extracted) allHosts.add(h);
            feedMeta.push({
                id: def.id,
                url: def.url,
                sha256: sha256Hex(rawText),
                upstreamUpdatedAt: headerMeta.upstreamUpdatedAt
            });
        }
    }

    const canonicalText = canonicaliseDomains(allHosts);
    if (!canonicalText) {
        throw new Error('No valid domains extracted for manifest build');
    }

    const ruleCount = canonicalText.split('\n').length;
    const canonicalSha256 = sha256Hex(canonicalText);
    const gzSnapshot = zlib.gzipSync(Buffer.from(canonicalText, 'utf8'), { level: 9 });

    fs.mkdirSync(outDir, { recursive: true, mode: 0o755 });
    const snapshotName = `snapshot-${tier}-v${version}.txt.gz`;
    fs.writeFileSync(path.join(outDir, snapshotName), gzSnapshot);

    const prevSnapshots = discoverPreviousSnapshots(prevDir, tier, version, windowSize);
    const deltas = [];
    for (let i = 0; i < prevSnapshots.length; i += 1) {
        const prev = prevSnapshots[i];
        try {
            const prevGz = fs.readFileSync(prev.filePath);
            const prevText = zlib.gunzipSync(prevGz).toString('utf8');
            const oldHash = sha256Hex(prevText);
            const deltaText = buildDelta(prevText, canonicalText);
            const deltaSha = sha256Hex(deltaText);
            const gzDelta = zlib.gzipSync(Buffer.from(deltaText, 'utf8'), { level: 9 });
            const deltaName = `delta-${tier}-v${prev.version}-to-v${version}.diff.gz`;
            fs.writeFileSync(path.join(outDir, deltaName), gzDelta);
            deltas.push({
                fromVersion: prev.version,
                toVersion: version,
                oldHash,
                newHash: canonicalSha256,
                url: `${baseUrl}/${deltaName}`,
                sha256: deltaSha,
                bytes: gzDelta.byteLength
            });
        } catch (_) {}
    }

    const issuedAt = Date.now();
    const expiresAt = issuedAt + ttlHours * 60 * 60 * 1000;
    const unsignedManifest = {
        schemaVersion: SCHEMA_VERSION,
        tier,
        version,
        issuedAt,
        expiresAt,
        feeds: feedMeta,
        full: {
            url: `${baseUrl}/${snapshotName}`,
            sha256: canonicalSha256,
            bytes: gzSnapshot.byteLength,
            ruleCount
        },
        deltas
    };

    const privPem = fs.readFileSync(keyPath, 'utf8');
    const signedManifest = signManifest(unsignedManifest, privPem, keyId);
    const pubPem = crypto.createPublicKey(privPem).export({ type: 'spki', format: 'pem' });
    const verification = verifyManifest(signedManifest, {
        expectedTier: tier,
        now: issuedAt,
        publicKeys: { [keyId]: pubPem }
    });
    if (!verification.valid) {
        throw new Error(`Self-verification failed: ${verification.error}`);
    }

    const manifestOutPath = path.join(outDir, `manifest-${tier}.json`);
    fs.writeFileSync(manifestOutPath, JSON.stringify(signedManifest, null, 2), 'utf8');
    console.log(`Built signed ${tier} manifest v${version} (${ruleCount} domains, ${deltas.length} deltas) -> ${manifestOutPath}`);
}

async function main() {
    const { subcommand, flags } = parseArgs(process.argv.slice(2));
    if (subcommand === 'keygen') {
        runKeygen(flags);
        return;
    }
    if (subcommand === 'build') {
        await runBuild(flags);
        return;
    }
    console.error('Usage: node scripts/build-threat-manifest.js <keygen|build> [options]');
    process.exitCode = 1;
}

main().catch((err) => {
    console.error(err?.message || String(err));
    process.exitCode = 1;
});
