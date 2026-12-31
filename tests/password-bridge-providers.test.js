// tests/password-bridge-providers.test.js
// Unit tests for Bitwarden (rbw / bw), KeePassXC (NaCl socket), and Custom Command providers

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const nacl = require('tweetnacl');

console.log('Running Mise Password Bridge provider tests...');

async function run() {
    // 1. Bitwarden provider: rbw preferred, bw fallback, shell: false
    {
        const bitwarden = require('../main/passwordBridge/providers/bitwarden');
        const calls = [];

        const mockRbwExec = (bin, args, opts, cb) => {
            calls.push({ bin, args, shell: opts.shell });
            assert.equal(opts.shell, false, 'execFile must always enforce shell: false');
            if (bin === 'rbw' && args[0] === 'unlocked') {
                return cb(null, '', '');
            }
            if (bin === 'rbw' && args[0] === 'list') {
                return cb(null, 'id-1\tgithub.com\tdev@example.com\nid-2\tgitlab.com\tother@example.com\n', '');
            }
            if (bin === 'rbw' && args[0] === 'get') {
                return cb(null, JSON.stringify({
                    data: {
                        username: 'dev@example.com',
                        password: 'rbw-secret-value',
                        uris: [{ uri: 'https://github.com/login' }]
                    }
                }), '');
            }
            return cb(new Error('unexpected command'), '', '');
        };

        const rbwConn = await bitwarden.testConnection({ execFileImpl: mockRbwExec });
        assert.equal(rbwConn.ok, true);
        assert.equal(rbwConn.backend, 'rbw');

        const rbwLookup = await bitwarden.lookup(
            { origin: 'https://github.com', hostname: 'github.com' },
            { execFileImpl: mockRbwExec }
        );
        assert.equal(rbwLookup.ok, true);
        assert.equal(rbwLookup.entries.length, 1);
        assert.equal(rbwLookup.entries[0].username, 'dev@example.com');
        assert.equal(rbwLookup.entries[0].password, 'rbw-secret-value');

        // Fallback to official bw when rbw is not installed (ENOENT)
        const mockBwExec = (bin, args, opts, cb) => {
            assert.equal(opts.shell, false);
            if (bin === 'rbw') {
                const err = new Error('not found');
                err.code = 'ENOENT';
                return cb(err, '', '');
            }
            if (bin === 'bw' && args[0] === 'status') {
                return cb(null, JSON.stringify({ status: 'unlocked' }), '');
            }
            if (bin === 'bw' && args[0] === 'list') {
                return cb(null, JSON.stringify([
                    {
                        id: 'bw-1',
                        name: 'GitHub',
                        login: {
                            username: 'bw-user',
                            password: 'bw-secret-value',
                            uris: [{ uri: 'https://github.com/session' }]
                        }
                    }
                ]), '');
            }
            return cb(new Error('unexpected command'), '', '');
        };

        const bwLookup = await bitwarden.lookup(
            { origin: 'https://github.com', hostname: 'github.com' },
            { execFileImpl: mockBwExec }
        );
        assert.equal(bwLookup.ok, true);
        assert.equal(bwLookup.entries.length, 1);
        assert.equal(bwLookup.entries[0].username, 'bw-user');
        assert.equal(bwLookup.entries[0].password, 'bw-secret-value');

        console.log('✓ Bitwarden (rbw and bw) provider verified');
    }

    // 2. KeePassXC provider: NaCl box handshake + encrypted get-logins roundtrip
    {
        const keepassxc = require('../main/passwordBridge/providers/keepassxc');
        const serverKp = nacl.box.keyPair();
        let clientPubKey = null;

        const incNonce = (b64) => {
            const arr = new Uint8Array(Buffer.from(b64, 'base64'));
            for (let i = 0; i < arr.length; i++) {
                arr[i] = (arr[i] + 1) & 0xff;
                if (arr[i] !== 0) break;
            }
            return arr;
        };

        const mockConnect = async () => {
            const sock = new EventEmitter();
            sock.destroy = () => {};
            sock.write = (raw) => {
                const msg = JSON.parse(raw);
                setImmediate(() => {
                    if (msg.action === 'change-public-key') {
                        clientPubKey = new Uint8Array(Buffer.from(msg.publicKey, 'base64'));
                        sock.emit('data', Buffer.from(JSON.stringify({
                            action: 'change-public-key',
                            publicKey: Buffer.from(serverKp.publicKey).toString('base64'),
                            nonce: Buffer.from(incNonce(msg.nonce)).toString('base64'),
                            success: 'true'
                        }) + '\n'));
                        return;
                    }

                    const opened = nacl.box.open(
                        new Uint8Array(Buffer.from(msg.message, 'base64')),
                        new Uint8Array(Buffer.from(msg.nonce, 'base64')),
                        clientPubKey,
                        serverKp.secretKey
                    );
                    const inner = JSON.parse(new TextDecoder().decode(opened));
                    let replyInner;
                    if (inner.action === 'associate') {
                        replyInner = { success: 'true', id: 'mise-db-1' };
                    } else if (inner.action === 'get-logins') {
                        replyInner = {
                            success: 'true',
                            entries: [{ uuid: 'k-1', name: 'GitHub', login: 'kp-user', password: 'kp-secret-value' }]
                        };
                    }

                    const replyNonce = incNonce(msg.nonce);
                    const boxed = nacl.box(
                        new TextEncoder().encode(JSON.stringify(replyInner)),
                        replyNonce,
                        clientPubKey,
                        serverKp.secretKey
                    );
                    sock.emit('data', Buffer.from(JSON.stringify({
                        action: msg.action,
                        nonce: Buffer.from(replyNonce).toString('base64'),
                        message: Buffer.from(boxed).toString('base64')
                    }) + '\n'));
                });
            };
            return sock;
        };

        const kpRes = await keepassxc.lookup(
            { origin: 'https://github.com', hostname: 'github.com' },
            { socketPath: '/tmp/mock-kpxc.sock', connectImpl: mockConnect }
        );
        assert.equal(kpRes.ok, true);
        assert.equal(kpRes.entries.length, 1);
        assert.equal(kpRes.entries[0].username, 'kp-user');
        assert.equal(kpRes.entries[0].password, 'kp-secret-value');

        console.log('✓ KeePassXC NaCl socket protocol roundtrip verified');
    }

    // 3. Custom command provider: token substitution, shell: false, and JSON parsing
    {
        const custom = require('../main/passwordBridge/providers/customCommand');
        const parsedArgs = custom.parseCommandArgs('op-wrapper --origin "{origin}" --host {host}');
        assert.equal(parsedArgs.bin, 'op-wrapper');
        assert.deepEqual(parsedArgs.args, ['--origin', '{origin}', '--host', '{host}']);

        assert.equal(custom.parseCommandArgs('bad\nnewline'), null);

        const mockCustomExec = (bin, args, opts, cb) => {
            assert.equal(opts.shell, false);
            assert.equal(bin, 'op-wrapper');
            assert.deepEqual(args, ['--origin', 'https://example.org', '--host', 'example.org']);
            cb(null, JSON.stringify({
                entries: [{ label: 'Example', username: 'alice', password: 'custom-secret-value' }]
            }), '');
        };

        const res = await custom.lookup(
            { origin: 'https://example.org', hostname: 'example.org' },
            { password_bridge_custom_command: 'op-wrapper --origin "{origin}" --host {host}' },
            { execFileImpl: mockCustomExec }
        );
        assert.equal(res.ok, true);
        assert.equal(res.entries.length, 1);
        assert.equal(res.entries[0].username, 'alice');
        assert.equal(res.entries[0].password, 'custom-secret-value');

        console.log('✓ Custom local command provider verified');
    }
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
