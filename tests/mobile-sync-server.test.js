const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const syncCrypto = require('../main/sync/crypto');
const { createPeerStore } = require('../main/sync/peerStore');
const {
    isTailscaleIpv4,
    resolveBindHost,
    createSyncServer
} = require('../main/sync/syncServer');

function postJson(url, body) {
    return new Promise((resolve, reject) => {
        const data = Buffer.from(JSON.stringify(body), 'utf8');
        const parsed = new URL(url);
        const req = http.request({
            hostname: parsed.hostname,
            port: parsed.port,
            path: parsed.pathname,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': data.length
            }
        }, (res) => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                resolve({ status: res.statusCode, body: JSON.parse(text) });
            });
        });
        req.on('error', reject);
        req.write(data);
        req.end();
    });
}

function getJson(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                resolve({ status: res.statusCode, body: JSON.parse(text) });
            });
        }).on('error', reject);
    });
}

async function run() {
    // Pure helper checks
    assert.equal(isTailscaleIpv4('100.64.0.1'), true);
    assert.equal(isTailscaleIpv4('100.127.255.254'), true);
    assert.equal(isTailscaleIpv4('100.63.0.1'), false);
    assert.equal(isTailscaleIpv4('192.168.1.50'), false);

    const mockIfaces = {
        wlan0: [{ family: 'IPv4', internal: false, address: '192.168.1.42' }],
        tailscale0: [{ family: 'IPv4', internal: false, address: '100.90.10.5' }]
    };
    assert.equal(resolveBindHost('tailscale', mockIfaces), '100.90.10.5');
    assert.equal(resolveBindHost('0.0.0.0', mockIfaces), '0.0.0.0');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-sync-srv-'));
    let server = null;
    try {
        const testAdapter = {
            encrypt: (buf) => buf.toString('base64'),
            decrypt: (str) => Buffer.from(str, 'base64')
        };
        const peerStore = createPeerStore({ configDir: tmpDir, cryptoAdapter: testAdapter });

        let fakeNow = 1_766_700_000_000;
        const inboxReceived = [];

        server = createSyncServer({
            peerStore,
            bindAddress: '127.0.0.1',
            port: 0,
            maxBodyBytes: 4096,
            nowFn: () => fakeNow,
            getDeviceMeta: () => ({ deviceId: 'desktop-hub', name: 'Arch Desktop' }),
            onSync: async (payload, peer) => ({
                v: 1,
                echoDevice: peer.deviceId,
                receivedBookmarks: (payload.bookmarks || []).length
            }),
            onInbox: async (payload, peer) => {
                inboxReceived.push({ url: payload.url, workspace: payload.workspace, from: peer.deviceId });
            }
        });

        const addr = await server.start();
        const baseUrl = `http://127.0.0.1:${addr.port}`;

        // 1. Health endpoint
        const health1 = await getJson(`${baseUrl}/api/v1/health`);
        assert.equal(health1.status, 200);
        assert.equal(health1.body.ok, true);
        assert.equal(health1.body.pairingActive, false);

        // 2. Start pairing session and pair Android device
        const qr = server.startPairingSession({ ttlMs: 120000 });
        const health2 = await getJson(`${baseUrl}/api/v1/health`);
        assert.equal(health2.body.pairingActive, true);

        const phoneKp = syncCrypto.generateX25519KeyPair();
        const pairRes = await postJson(`${baseUrl}/api/v1/pair`, {
            token: qr.token,
            deviceId: 'pixel-9',
            name: 'Pixel 9 Pro',
            pubKey: phoneKp.publicKeyBase64
        });
        assert.equal(pairRes.status, 200);
        assert.equal(pairRes.body.ok, true);
        assert.equal(pairRes.body.pairedDevice.deviceId, 'pixel-9');

        const phoneSharedKey = syncCrypto.deriveSharedKey(phoneKp.privateKey, qr.pubKey, qr.salt);

        // 3. Single-use pairing token reuse must fail
        const reuseRes = await postJson(`${baseUrl}/api/v1/pair`, {
            token: qr.token,
            deviceId: 'evil-phone',
            name: 'Evil',
            pubKey: phoneKp.publicKeyBase64
        });
        assert.equal(reuseRes.status, 403);

        // 4. Expired pairing token must fail
        server.startPairingSession({ ttlMs: 1000 });
        fakeNow += 2000;
        const expiredRes = await postJson(`${baseUrl}/api/v1/pair`, {
            token: 'anything',
            deviceId: 'late-phone',
            name: 'Late',
            pubKey: phoneKp.publicKeyBase64
        });
        assert.equal(expiredRes.status, 403);

        // 5. Encrypted /api/v1/sync round-trip
        const syncEnv = syncCrypto.sealEnvelope(
            phoneSharedKey,
            'pixel-9',
            { bookmarks: [{ url: 'https://mise.example/' }] },
            { timestamp: fakeNow }
        );
        const syncRes = await postJson(`${baseUrl}/api/v1/sync`, syncEnv);
        assert.equal(syncRes.status, 200);
        const syncPlain = syncCrypto.openEnvelope(phoneSharedKey, syncRes.body, { nowMs: fakeNow });
        assert.deepEqual(syncPlain, { v: 1, echoDevice: 'pixel-9', receivedBookmarks: 1 });

        // 6. Replay of exact same sync envelope must fail with 401
        const replayRes = await postJson(`${baseUrl}/api/v1/sync`, syncEnv);
        assert.equal(replayRes.status, 401);

        // 7. Encrypted /api/v1/inbox accepts https:// and rejects javascript: and Private workspace
        const okInboxEnv = syncCrypto.sealEnvelope(
            phoneSharedKey,
            'pixel-9',
            { url: 'https://archlinux.org/', workspace: 'Work' },
            { timestamp: fakeNow }
        );
        const okInboxRes = await postJson(`${baseUrl}/api/v1/inbox`, okInboxEnv);
        assert.equal(okInboxRes.status, 200);
        assert.equal(inboxReceived.length, 1);
        assert.equal(inboxReceived[0].url, 'https://archlinux.org/');

        const jsInboxEnv = syncCrypto.sealEnvelope(
            phoneSharedKey,
            'pixel-9',
            { url: 'javascript:alert(1)', workspace: 'Work' },
            { timestamp: fakeNow }
        );
        const jsInboxRes = await postJson(`${baseUrl}/api/v1/inbox`, jsInboxEnv);
        assert.equal(jsInboxRes.status, 400);

        const privInboxEnv = syncCrypto.sealEnvelope(
            phoneSharedKey,
            'pixel-9',
            { url: 'https://archlinux.org/', workspace: 'Private' },
            { timestamp: fakeNow }
        );
        const privInboxRes = await postJson(`${baseUrl}/api/v1/inbox`, privInboxEnv);
        assert.equal(privInboxRes.status, 400);

        // 8. Oversized request body rejected with 413
        const bigRes = await postJson(`${baseUrl}/api/v1/sync`, { pad: 'x'.repeat(5000) });
        assert.equal(bigRes.status, 413);

        // 9. Revoking peer rejects subsequent sync requests with 401
        assert.equal(peerStore.revokePeer('pixel-9'), true);
        const afterRevokeEnv = syncCrypto.sealEnvelope(
            phoneSharedKey,
            'pixel-9',
            { bookmarks: [] },
            { timestamp: fakeNow }
        );
        const afterRevokeRes = await postJson(`${baseUrl}/api/v1/sync`, afterRevokeEnv);
        assert.equal(afterRevokeRes.status, 401);
    } finally {
        if (server) {
            await server.stop();
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    console.log('mobile-sync-server.test.js: all assertions passed');
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
