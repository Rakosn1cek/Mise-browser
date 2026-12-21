// tests/threat-manifest.test.js
// Offline verification for Ed25519-signed Threat Shield manifests, anti-rollback, and delta updates

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

const {
    SCHEMA_VERSION,
    sha256Hex,
    verifyPayloadSha256,
    signManifest,
    verifyManifest,
    canonicaliseDomains,
    canonicalDomainsToAdblockRules,
    buildDelta,
    applyDelta,
    findDeltaChain
} = require('../main/threatManifest');
const { createThreatShield } = require('../main/threatShield');

console.log('Running Mise Threat Shield signed manifest & delta tests...');

const rootDir = path.resolve(__dirname, '..');
const manifestSrc = fs.readFileSync(path.join(rootDir, 'main', 'threatManifest.js'), 'utf8');
const manifestWithoutPem = manifestSrc.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----/g, '');
assert(!manifestWithoutPem.includes('--'), 'main/threatManifest.js must not contain double dashes');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
const { publicKey: publicKey2, privateKey: privateKey2 } = crypto.generateKeyPairSync('ed25519');
const privPem2 = privateKey2.export({ type: 'pkcs8', format: 'pem' });
const pubPem2 = publicKey2.export({ type: 'spki', format: 'pem' });

const KEY_ID = 'mise-threat-test-1';
const KEY_ID_2 = 'mise-threat-test-2';
const publicKeys = {
    [KEY_ID]: pubPem,
    [KEY_ID_2]: pubPem2
};

function makeBaseManifest(overrides = {}) {
    const now = 1_766_300_000_000;
    return {
        schemaVersion: SCHEMA_VERSION,
        tier: 'standard',
        version: 10,
        issuedAt: now,
        expiresAt: now + 72 * 60 * 60 * 1000,
        feeds: [
            {
                id: 'hagezi-tif-medium',
                url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/tif.medium.txt',
                sha256: sha256Hex('feed-content'),
                upstreamUpdatedAt: now - 3600_000
            }
        ],
        full: {
            url: 'https://github.com/Rakosn1cek/Mise-browser/releases/download/threat-manifests/snapshot-standard-v10.txt.gz',
            sha256: sha256Hex('alpha.example\nbeta.example'),
            bytes: 120,
            ruleCount: 2
        },
        deltas: [],
        ...overrides
    };
}

// 1. Ed25519 signing, verification, tamper rejection, key rotation, anti-rollback, clock-skew, and expiry
{
    const now = 1_766_300_000_000;
    const signed = signManifest(makeBaseManifest(), privPem, KEY_ID);
    const ok = verifyManifest(signed, { currentVersion: 9, expectedTier: 'standard', now, publicKeys });
    assert.equal(ok.valid, true, 'Valid signed manifest must verify');

    const tampered = { ...signed, version: 11 };
    const badSig = verifyManifest(tampered, { currentVersion: 9, expectedTier: 'standard', now, publicKeys });
    assert.equal(badSig.valid, false);
    assert.equal(badSig.code, 'INVALID_SIGNATURE', 'Tampered manifest must fail signature check');

    const unknownKey = verifyManifest(signed, { currentVersion: 9, expectedTier: 'standard', now, publicKeys: {} });
    assert.equal(unknownKey.valid, false);
    assert.equal(unknownKey.code, 'UNKNOWN_KEY', 'Unknown keyId must be rejected');

    const rotated = signManifest(makeBaseManifest({ version: 11 }), privPem2, KEY_ID_2);
    assert.equal(
        verifyManifest(rotated, { currentVersion: 10, expectedTier: 'standard', now, publicKeys }).valid,
        true,
        'Rotated keyId present in pinned key map must verify'
    );

    const rollback = verifyManifest(signed, { currentVersion: 11, expectedTier: 'standard', now, publicKeys });
    assert.equal(rollback.valid, false);
    assert.equal(rollback.code, 'ROLLBACK', 'Older manifest version must be rejected');

    const futureIssued = signManifest(makeBaseManifest({ issuedAt: now + 10 * 60_000 }), privPem, KEY_ID);
    const skew = verifyManifest(futureIssued, { currentVersion: 1, expectedTier: 'standard', now, publicKeys });
    assert.equal(skew.valid, false);
    assert.equal(skew.code, 'CLOCK_SKEW', 'Future issuedAt beyond skew must be rejected');

    const expired = verifyManifest(signed, {
        currentVersion: 1,
        expectedTier: 'standard',
        now: signed.expiresAt + 1,
        publicKeys
    });
    assert.equal(expired.valid, false);
    assert.equal(expired.code, 'EXPIRED', 'Expired manifest must be rejected');

    assert.equal(verifyPayloadSha256('hello', sha256Hex('hello')), true);
    assert.equal(verifyPayloadSha256('hello!', sha256Hex('hello')), false);

    console.log('✓ Ed25519 signing, key rotation, anti-rollback, clock-skew, and expiry checks verified');
}

// 2. Canonical domain sets, deterministic delta patching, and chain selection
{
    const v1 = canonicaliseDomains(['zeta.example', '||alpha.example^', 'alpha.example', 'localhost']);
    assert.equal(v1, 'alpha.example\nzeta.example');

    const v2 = canonicaliseDomains(['alpha.example', 'beta.example', 'gamma.example']);
    const v3 = canonicaliseDomains(['beta.example', 'delta.example', 'gamma.example']);

    const d12 = buildDelta(v1, v2);
    const d23 = buildDelta(v2, v3);
    assert.equal(applyDelta(v1, d12), v2, 'Delta v1->v2 must reconstruct v2 exactly');
    assert.equal(applyDelta(v2, d23), v3, 'Delta v2->v3 must reconstruct v3 exactly');

    const h1 = sha256Hex(v1);
    const h2 = sha256Hex(v2);
    const h3 = sha256Hex(v3);

    const deltas = [
        { fromVersion: 1, toVersion: 2, oldHash: h1, newHash: h2, url: 'https://example.test/d12.diff.gz', sha256: sha256Hex(d12), bytes: 40 },
        { fromVersion: 2, toVersion: 3, oldHash: h2, newHash: h3, url: 'https://example.test/d23.diff.gz', sha256: sha256Hex(d23), bytes: 40 }
    ];

    const chain = findDeltaChain(deltas, { currentVersion: 1, targetVersion: 3, currentHash: h1, fullBytes: 500 });
    assert.equal(chain?.length, 2, 'Multi-step delta chain v1->v2->v3 must be found');

    const tooExpensive = findDeltaChain(deltas, { currentVersion: 1, targetVersion: 3, currentHash: h1, fullBytes: 60 });
    assert.equal(tooExpensive, null, 'Delta chain larger than full snapshot must fall back to full');

    const wrongHash = findDeltaChain(deltas, { currentVersion: 1, targetVersion: 3, currentHash: sha256Hex('wrong'), fullBytes: 500 });
    assert.equal(wrongHash, null, 'Mismatched starting hash must fall back to full');

    const rules = canonicalDomainsToAdblockRules(v3);
    assert.equal(rules.ruleCount, 3);
    assert(rules.text.includes('||delta.example^'));

    console.log('✓ Canonical domain sets, multi-step delta patching, and fallback selection verified');
}

// 3. End-to-end Threat Shield signed manifest + delta + fallback + rollback rejection
(async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-threat-manifest-e2e-'));
    let shield = null;
    try {
        const now = 1_766_300_000_000;
        const v1Text = canonicaliseDomains(['phish-one.example', 'malware-a.example', ...Array.from({ length: 50 }, (_, i) => `bad-${i}.example`)]);
        const v2Text = canonicaliseDomains(['phish-two.example', 'malware-a.example', ...Array.from({ length: 50 }, (_, i) => `bad-${i}.example`)]);
        const v3Text = canonicaliseDomains(['phish-three.example', 'malware-a.example', ...Array.from({ length: 50 }, (_, i) => `bad-${i}.example`)]);

        const v1Gz = zlib.gzipSync(Buffer.from(v1Text, 'utf8'));
        const v2Gz = zlib.gzipSync(Buffer.from(v2Text, 'utf8'));
        const v3Gz = zlib.gzipSync(Buffer.from(v3Text, 'utf8'));
        const d12Text = buildDelta(v1Text, v2Text);
        const d12Gz = zlib.gzipSync(Buffer.from(d12Text, 'utf8'));
        const d23Text = buildDelta(v2Text, v3Text);
        const d23Gz = zlib.gzipSync(Buffer.from(d23Text, 'utf8'));

        const manifestUrl = 'https://manifests.mise.test/manifest-standard.json';
        const fullV1Url = 'https://manifests.mise.test/snapshot-standard-v1.txt.gz';
        const fullV2Url = 'https://manifests.mise.test/snapshot-standard-v2.txt.gz';
        const fullV3Url = 'https://manifests.mise.test/snapshot-standard-v3.txt.gz';
        const delta12Url = 'https://manifests.mise.test/delta-standard-v1-to-v2.diff.gz';
        const delta23Url = 'https://manifests.mise.test/delta-standard-v2-to-v3.diff.gz';

        const m1 = signManifest(makeBaseManifest({
            version: 1,
            issuedAt: now,
            expiresAt: now + 72 * 3600_000,
            full: { url: fullV1Url, sha256: sha256Hex(v1Text), bytes: v1Gz.byteLength + 500, ruleCount: 52 },
            deltas: []
        }), privPem, KEY_ID);

        const m2 = signManifest(makeBaseManifest({
            version: 2,
            issuedAt: now + 1000,
            expiresAt: now + 72 * 3600_000,
            full: { url: fullV2Url, sha256: sha256Hex(v2Text), bytes: v2Gz.byteLength + 500, ruleCount: 52 },
            deltas: [{
                fromVersion: 1,
                toVersion: 2,
                oldHash: sha256Hex(v1Text),
                newHash: sha256Hex(v2Text),
                url: delta12Url,
                sha256: sha256Hex(d12Text),
                bytes: d12Gz.byteLength
            }]
        }), privPem, KEY_ID);

        const m3CorruptDelta = signManifest(makeBaseManifest({
            version: 3,
            issuedAt: now + 2000,
            expiresAt: now + 72 * 3600_000,
            full: { url: fullV3Url, sha256: sha256Hex(v3Text), bytes: v3Gz.byteLength + 500, ruleCount: 52 },
            deltas: [{
                fromVersion: 2,
                toVersion: 3,
                oldHash: sha256Hex(v2Text),
                newHash: sha256Hex(v3Text),
                url: delta23Url,
                sha256: sha256Hex('corrupted-delta'),
                bytes: d23Gz.byteLength
            }]
        }), privPem, KEY_ID);

        let activeManifest = m1;
        let activeManifestEtag = '"m1"';
        let manifestStatus = 200;

        shield = createThreatShield({
            manifestUrls: { standard: manifestUrl },
            manifestPublicKeys: publicKeys,
            now: () => now + 5000,
            log: () => {},
            fetchImpl: async (url) => {
                if (url === manifestUrl) {
                    if (manifestStatus === 304) {
                        return { ok: false, status: 304, headers: new Headers({ etag: activeManifestEtag }) };
                    }
                    return {
                        ok: true,
                        status: 200,
                        headers: new Headers({ etag: activeManifestEtag }),
                        text: async () => JSON.stringify(activeManifest)
                    };
                }
                if (url === fullV1Url) return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => v1Gz };
                if (url === fullV2Url) return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => v2Gz };
                if (url === fullV3Url) return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => v3Gz };
                if (url === delta12Url) return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => d12Gz };
                if (url === delta23Url) return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => d23Gz };
                return { ok: false, status: 404, headers: new Headers(), text: async () => '' };
            }
        });

        await shield.init({ userDataDir: tmpDir, enabled: true });
        await shield.refresh();
        assert.equal(shield.getStatus().manifestVerified, true);
        assert.equal(shield.getStatus().manifestVersion, 1);
        assert.equal(shield.getStatus().lastTransferType, 'full');
        assert.equal(shield.shouldBlock({ url: 'https://phish-one.example/', resourceType: 'mainFrame' }), true);

        // 304 on manifest
        manifestStatus = 304;
        await shield.refresh();
        assert.equal(shield.getStatus().lastTransferType, 'not-modified');

        // Delta update v1 -> v2
        manifestStatus = 200;
        activeManifest = m2;
        activeManifestEtag = '"m2"';
        await shield.refresh();
        assert.equal(shield.getStatus().manifestVersion, 2);
        assert.equal(shield.getStatus().lastTransferType, 'delta');
        assert.equal(shield.shouldBlock({ url: 'https://phish-two.example/', resourceType: 'mainFrame' }), true);
        assert.equal(shield.shouldBlock({ url: 'https://phish-one.example/', resourceType: 'mainFrame' }), false);

        // Anti-rollback rejection (m1 < current v2)
        activeManifest = m1;
        await assert.rejects(() => shield.refresh(), /older than active version/);
        assert.equal(shield.getStatus().manifestVersion, 2, 'Active version must remain v2 after rollback rejection');

        // Delta SHA-256 mismatch must automatically fall back to full snapshot v3
        activeManifest = m3CorruptDelta;
        activeManifestEtag = '"m3"';
        await shield.refresh();
        assert.equal(shield.getStatus().manifestVersion, 3);
        assert.equal(shield.getStatus().lastTransferType, 'full', 'Corrupt delta must fall back to full snapshot');
        assert.equal(shield.shouldBlock({ url: 'https://phish-three.example/', resourceType: 'mainFrame' }), true);

        console.log('✓ End-to-end signed manifest, 304, delta update, rollback rejection, and full fallback verified');
    } finally {
        if (shield) shield.shutdown();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
})().then(() => {
    // 4. Offline CLI build-threat-manifest.js keygen + build + rolling delta test
    const cliTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-threat-cli-'));
    try {
        const keysDir = path.join(cliTmp, 'keys');
        const outV1 = path.join(cliTmp, 'out-v1');
        const outV2 = path.join(cliTmp, 'out-v2');
        const feed1 = path.join(cliTmp, 'feed1.txt');
        const feed2 = path.join(cliTmp, 'feed2.txt');

        fs.writeFileSync(feed1, '||one.example^\n||two.example^\n');
        fs.writeFileSync(feed2, '||two.example^\n||three.example^\n');

        const scriptPath = path.join(rootDir, 'scripts', 'build-threat-manifest.js');
        execFileSync(process.execPath, [scriptPath, 'keygen', '--out', keysDir], { stdio: 'pipe' });

        const privKeyPath = path.join(keysDir, 'threat-manifest-private.pem');
        const pubKeyPath = path.join(keysDir, 'threat-manifest-public.pem');
        assert.equal(fs.existsSync(privKeyPath), true);
        assert.equal(fs.existsSync(pubKeyPath), true);

        execFileSync(process.execPath, [
            scriptPath, 'build',
            '--tier', 'standard',
            '--key', privKeyPath,
            '--key-id', 'cli-test-1',
            '--base-url', 'https://manifests.mise.test/releases',
            '--input-file', feed1,
            '--out-dir', outV1
        ], { stdio: 'pipe' });

        execFileSync(process.execPath, [
            scriptPath, 'build',
            '--tier', 'standard',
            '--key', privKeyPath,
            '--key-id', 'cli-test-1',
            '--base-url', 'https://manifests.mise.test/releases',
            '--input-file', feed2,
            '--prev-dir', outV1,
            '--out-dir', outV2
        ], { stdio: 'pipe' });

        const m2 = JSON.parse(fs.readFileSync(path.join(outV2, 'manifest-standard.json'), 'utf8'));
        assert.equal(m2.version, 2);
        assert.equal(m2.deltas.length, 1);
        assert.equal(m2.deltas[0].fromVersion, 1);
        assert.equal(m2.deltas[0].toVersion, 2);
        assert.equal(
            verifyManifest(m2, {
                expectedTier: 'standard',
                now: m2.issuedAt,
                publicKeys: { 'cli-test-1': fs.readFileSync(pubKeyPath, 'utf8') }
            }).valid,
            true
        );

        console.log('✓ scripts/build-threat-manifest.js keygen, build, and delta generation verified');
    } finally {
        fs.rmSync(cliTmp, { recursive: true, force: true });
    }
}).catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
