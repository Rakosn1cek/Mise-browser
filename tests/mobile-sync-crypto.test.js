const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const syncCrypto = require('../main/sync/crypto');
const {
    TOMBSTONE_TTL_MS,
    sanitiseDeviceName,
    createPeerStore
} = require('../main/sync/peerStore');

const vectorPath = path.join(__dirname, 'fixtures', 'mobile-sync-vectors.json');
const vector = JSON.parse(fs.readFileSync(vectorPath, 'utf8'));

// 1. Cross-platform vector parity
{
    const alicePub = syncCrypto.x25519PublicFromPrivate(vector.alicePrivateKeyBase64);
    const bobPub = syncCrypto.x25519PublicFromPrivate(vector.bobPrivateKeyBase64);
    assert.equal(alicePub.toString('base64'), vector.alicePublicKeyBase64);
    assert.equal(bobPub.toString('base64'), vector.bobPublicKeyBase64);

    const aliceShared = syncCrypto.deriveSharedKey(
        vector.alicePrivateKeyBase64,
        vector.bobPublicKeyBase64,
        vector.saltBase64
    );
    const bobShared = syncCrypto.deriveSharedKey(
        vector.bobPrivateKeyBase64,
        vector.alicePublicKeyBase64,
        vector.saltBase64
    );
    assert.equal(aliceShared.toString('base64'), vector.sharedKeyBase64);
    assert.equal(bobShared.toString('base64'), vector.sharedKeyBase64);

    const sealed = syncCrypto.sealEnvelope(aliceShared, vector.deviceId, vector.payload, {
        nonce: vector.nonceBase64,
        timestamp: vector.timestamp
    });
    assert.deepEqual(sealed, vector.envelope);

    const opened = syncCrypto.openEnvelope(bobShared, vector.envelope, {
        nowMs: vector.timestamp + 1000
    });
    assert.deepEqual(opened, vector.payload);
}

// 2. Random keypair generation and round-trip
{
    const kpA = syncCrypto.generateX25519KeyPair();
    const kpB = syncCrypto.generateX25519KeyPair();
    const salt = Buffer.from('test-salt-32-bytes-0123456789abc', 'utf8');
    const sharedA = syncCrypto.deriveSharedKey(kpA.privateKey, kpB.publicKey, salt);
    const sharedB = syncCrypto.deriveSharedKey(kpB.privateKey, kpA.publicKey, salt);
    assert.deepEqual(sharedA, sharedB);

    const now = Date.now();
    const env = syncCrypto.sealEnvelope(sharedA, 'tablet-01', { hello: 'mise' }, { timestamp: now });
    const decoded = syncCrypto.openEnvelope(sharedB, env, { nowMs: now + 500 });
    assert.deepEqual(decoded, { hello: 'mise' });
}

// 3. Negative security cases (tampering, timestamp window, replay, version)
{
    const key = Buffer.from(vector.sharedKeyBase64, 'base64');
    const baseOpts = { nowMs: vector.timestamp };

    const tamperedCipher = {
        ...vector.envelope,
        ciphertext: Buffer.from('tampered-ciphertext').toString('base64')
    };
    assert.throws(() => syncCrypto.openEnvelope(key, tamperedCipher, baseOpts), /authentication failed/i);

    const tagBuf = Buffer.from(vector.envelope.tag, 'base64');
    tagBuf[0] ^= 0xff;
    const tamperedTag = { ...vector.envelope, tag: tagBuf.toString('base64') };
    assert.throws(() => syncCrypto.openEnvelope(key, tamperedTag, baseOpts), /authentication failed/i);

    const tamperedDevice = { ...vector.envelope, deviceId: 'evil-device' };
    assert.throws(() => syncCrypto.openEnvelope(key, tamperedDevice, baseOpts), /authentication failed/i);

    const tamperedTimestamp = { ...vector.envelope, timestamp: vector.timestamp + 1 };
    assert.throws(() => syncCrypto.openEnvelope(key, tamperedTimestamp, baseOpts), /authentication failed/i);

    assert.throws(
        () => syncCrypto.openEnvelope(key, vector.envelope, {
            nowMs: vector.timestamp + syncCrypto.DEFAULT_TIMESTAMP_WINDOW_MS + 1
        }),
        /outside permitted window/i
    );
    assert.throws(
        () => syncCrypto.openEnvelope(key, vector.envelope, {
            nowMs: vector.timestamp - syncCrypto.DEFAULT_TIMESTAMP_WINDOW_MS - 1
        }),
        /outside permitted window/i
    );

    const replayGuard = syncCrypto.createReplayGuard();
    const first = syncCrypto.openEnvelope(key, vector.envelope, { nowMs: vector.timestamp, replayGuard });
    assert.deepEqual(first, vector.payload);
    assert.throws(
        () => syncCrypto.openEnvelope(key, vector.envelope, { nowMs: vector.timestamp + 10, replayGuard }),
        /Replayed/i
    );

    const badVersion = { ...vector.envelope, v: 2 };
    assert.throws(() => syncCrypto.openEnvelope(key, badVersion, baseOpts), /Unsupported sync protocol version/i);
}

// 4. Pairing token generation and constant-time equality
{
    const tokA = syncCrypto.generatePairingToken();
    const tokB = syncCrypto.generatePairingToken();
    assert.ok(tokA.length >= 40);
    assert.notEqual(tokA, tokB);
    assert.equal(syncCrypto.timingSafeTokenEqual(tokA, tokA), true);
    assert.equal(syncCrypto.timingSafeTokenEqual(tokA, tokB), false);
    assert.equal(syncCrypto.timingSafeTokenEqual(tokA, ''), false);
}

// 5. peerStore multi-device management and 30-day tombstones
{
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-peer-store-'));
    try {
        const testAdapter = {
            encrypt: (buf) => `enc:${buf.toString('base64')}`,
            decrypt: (str) => {
                assert.ok(str.startsWith('enc:'));
                return Buffer.from(str.slice(4), 'base64');
            }
        };

        const store = createPeerStore({ configDir: tmpDir, cryptoAdapter: testAdapter });
        const keyPhone = Buffer.alloc(32, 0x11);
        const keyTablet = Buffer.alloc(32, 0x22);

        store.upsertPeer({ deviceId: 'phone-1', name: 'Pixel 9 Pro', sharedKey: keyPhone, pairedAt: 1000 });
        store.upsertPeer({ deviceId: 'tablet-1', name: 'Galaxy Tab', sharedKey: keyTablet, pairedAt: 2000 });

        const list = store.listPeers();
        assert.equal(list.length, 2);
        for (const item of list) {
            assert.equal(Object.hasOwn(item, 'sharedKey'), false);
            assert.equal(Object.hasOwn(item, 'encryptedKey'), false);
        }

        const loadedPhone = store.getPeer('phone-1');
        assert.ok(loadedPhone);
        assert.deepEqual(loadedPhone.sharedKey, keyPhone);

        const renamed = store.renamePeer('phone-1', 'My\u202E\x07 Phone  Name');
        assert.equal(renamed.name, 'My Phone Name');
        assert.equal(sanitiseDeviceName('\u202A\x00'), 'Android Device');

        assert.equal(store.recordSync('phone-1', 5000), true);
        assert.equal(store.getPeer('phone-1').lastSyncAt, 5000);

        if (process.platform !== 'win32') {
            const stat = fs.statSync(path.join(tmpDir, 'mobile-peers.json'));
            assert.equal(stat.mode & 0o777, 0o600);
        }

        assert.equal(store.revokePeer('tablet-1'), true);
        assert.equal(store.listPeers().length, 1);
        assert.equal(store.getPeer('tablet-1'), null);

        // Tombstones: record, preserve within 30 days, prune after 30 days, and remove
        const t0 = 1_700_000_000_000;
        assert.equal(store.recordTombstone('bookmark', 'https://old.example/', t0), true);
        assert.equal(store.recordTombstone('note', 'Draft.md', t0 + TOMBSTONE_TTL_MS - 1000), true);
        assert.equal(store.recordTombstone('reminder', 'rem_1', t0), true);

        const active = store.getTombstones(t0 + TOMBSTONE_TTL_MS - 500);
        assert.equal(active.bookmark['https://old.example/'], t0);
        assert.ok(active.note['Draft.md']);

        const pruned = store.pruneExpiredTombstones(t0 + TOMBSTONE_TTL_MS + 1);
        assert.equal(Object.hasOwn(pruned.bookmark, 'https://old.example/'), false);
        assert.equal(Object.hasOwn(pruned.reminder, 'rem_1'), false);
        assert.ok(pruned.note['Draft.md']);

        assert.equal(store.removeTombstone('note', 'Draft.md'), true);
        assert.equal(Object.hasOwn(store.getTombstones(t0 + TOMBSTONE_TTL_MS + 1).note, 'Draft.md'), false);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

// 6. peerStore local 0o600 AES-256-GCM fallback when Electron safeStorage is unavailable
{
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-peer-fallback-'));
    try {
        const store = createPeerStore({ configDir: tmpDir });
        const keyBytes = Buffer.alloc(32, 0x5A);
        store.upsertPeer({ deviceId: 'android-fallback-1', name: 'Pixel', sharedKey: keyBytes, pairedAt: 3000 });

        const keyFile = path.join(tmpDir, 'mobile-sync.key');
        assert.equal(fs.existsSync(keyFile), true);
        if (process.platform !== 'win32') {
            assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
        }

        const peersRaw = JSON.parse(fs.readFileSync(path.join(tmpDir, 'mobile-peers.json'), 'utf8'));
        const encryptedKey = peersRaw.peers['android-fallback-1'].encryptedKey;
        assert.ok(encryptedKey.startsWith('local:'));
        assert.equal(encryptedKey.includes(keyBytes.toString('base64')), false);

        const reloaded = store.getPeer('android-fallback-1');
        assert.ok(reloaded);
        assert.deepEqual(reloaded.sharedKey, keyBytes);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

console.log('mobile-sync-crypto.test.js: all assertions passed');
