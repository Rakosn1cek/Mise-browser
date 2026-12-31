// main/passwordBridge/providers/keepassxc.js
// Native keepassxc-browser Unix socket protocol using NaCl box encryption

const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const nacl = require('tweetnacl');
const { safeStorage } = require('electron');
const { atomicWriteFileSync } = require('../../atomicFile');

const SOCKET_TIMEOUT_MS = 5000;
const MAX_ENTRIES = 10;

function resolveSocketCandidates() {
    const runtimeDir = process.env.XDG_RUNTIME_DIR || '';
    const candidates = [];
    if (runtimeDir) {
        candidates.push(path.join(runtimeDir, 'org.keepassxc.KeePassXC.BrowserServer'));
        candidates.push(path.join(runtimeDir, 'app', 'org.keepassxc.KeePassXC', 'org.keepassxc.KeePassXC.BrowserServer'));
    }
    candidates.push('/tmp/org.keepassxc.KeePassXC.BrowserServer');
    candidates.push('/tmp/kpxc_server');
    return candidates;
}

function findSocketPath(explicitPath) {
    if (typeof explicitPath === 'string' && explicitPath.trim()) {
        return explicitPath.trim();
    }
    for (const candidate of resolveSocketCandidates()) {
        try {
            if (fs.existsSync(candidate)) return candidate;
        } catch (_) {}
    }
    return '';
}

function encodeBase64(bytes) {
    return Buffer.from(bytes).toString('base64');
}

function decodeBase64(str) {
    return new Uint8Array(Buffer.from(String(str || ''), 'base64'));
}

function incrementNonce(nonce) {
    const next = new Uint8Array(nonce);
    for (let i = 0; i < next.length; i++) {
        next[i] = (next[i] + 1) & 0xff;
        if (next[i] !== 0) break;
    }
    return next;
}

function getAssociationFilePath(configDir) {
    return path.join(configDir, 'keepassxc-bridge.json');
}

function loadAssociation(configDir) {
    if (!configDir) return null;
    const filePath = getAssociationFilePath(configDir);
    if (!fs.existsSync(filePath)) return null;
    try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        let idKeyB64 = raw.idKey || '';
        if (raw.encryptedIdKey && safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
            idKeyB64 = safeStorage.decryptString(Buffer.from(raw.encryptedIdKey, 'base64'));
        }
        if (!raw.id || !idKeyB64) return null;
        return { id: String(raw.id), idKey: String(idKeyB64) };
    } catch (_) {
        return null;
    }
}

function saveAssociation(configDir, assoc) {
    if (!configDir || !assoc || !assoc.id || !assoc.idKey) return;
    const filePath = getAssociationFilePath(configDir);
    const payload = { id: assoc.id };
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
        payload.encryptedIdKey = safeStorage.encryptString(assoc.idKey).toString('base64');
    } else {
        payload.idKey = assoc.idKey;
    }
    atomicWriteFileSync(filePath, JSON.stringify(payload, null, 2), 0o600);
}

function openSocketSession(socketPath, options = {}) {
    if (typeof options.connectImpl === 'function') {
        return options.connectImpl(socketPath);
    }
    return new Promise((resolve, reject) => {
        const client = net.createConnection({ path: socketPath });
        const timer = setTimeout(() => {
            client.destroy();
            reject(new Error('KeePassXC socket connection timed out.'));
        }, SOCKET_TIMEOUT_MS);

        client.once('connect', () => {
            clearTimeout(timer);
            resolve(client);
        });
        client.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}

function sendSocketMessage(client, payloadObj) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            cleanup();
            reject(new Error('KeePassXC socket request timed out.'));
        }, SOCKET_TIMEOUT_MS);

        let buffer = '';
        const onData = (chunk) => {
            buffer += chunk.toString('utf8');
            const newlineIdx = buffer.indexOf('\n');
            if (newlineIdx !== -1) {
                const line = buffer.slice(0, newlineIdx);
                cleanup();
                try {
                    resolve(JSON.parse(line));
                } catch (err) {
                    reject(err);
                }
                return;
            }
            try {
                const parsed = JSON.parse(buffer);
                cleanup();
                resolve(parsed);
            } catch (_) {}
        };
        const onError = (err) => {
            cleanup();
            reject(err);
        };
        const cleanup = () => {
            clearTimeout(timer);
            client.off('data', onData);
            client.off('error', onError);
        };

        client.on('data', onData);
        client.once('error', onError);
        client.write(JSON.stringify(payloadObj));
    });
}

async function performHandshake(client) {
    const keyPair = nacl.box.keyPair();
    const clientID = encodeBase64(crypto.randomBytes(24));
    const nonce = nacl.randomBytes(24);

    const resp = await sendSocketMessage(client, {
        action: 'change-public-key',
        publicKey: encodeBase64(keyPair.publicKey),
        nonce: encodeBase64(nonce),
        clientID
    });

    if (!resp || resp.success !== 'true' || !resp.publicKey) {
        throw new Error('KeePassXC rejected public key exchange.');
    }

    return {
        clientID,
        keyPair,
        serverPublicKey: decodeBase64(resp.publicKey)
    };
}

async function sendEncryptedAction(client, session, actionPayload) {
    const nonce = nacl.randomBytes(24);
    const plaintext = new TextEncoder().encode(JSON.stringify(actionPayload));
    const boxed = nacl.box(plaintext, nonce, session.serverPublicKey, session.keyPair.secretKey);

    const resp = await sendSocketMessage(client, {
        action: actionPayload.action,
        message: encodeBase64(boxed),
        nonce: encodeBase64(nonce),
        clientID: session.clientID
    });

    if (!resp || !resp.message || !resp.nonce) {
        throw new Error(resp?.error || `KeePassXC failed action: ${actionPayload.action}`);
    }

    const expectedNonce = incrementNonce(nonce);
    const respNonce = decodeBase64(resp.nonce);
    if (encodeBase64(respNonce) !== encodeBase64(expectedNonce)) {
        throw new Error('KeePassXC response nonce mismatch.');
    }

    const opened = nacl.box.open(
        decodeBase64(resp.message),
        respNonce,
        session.serverPublicKey,
        session.keyPair.secretKey
    );
    if (!opened) {
        throw new Error('Failed to decrypt KeePassXC response.');
    }
    return JSON.parse(new TextDecoder().decode(opened));
}

async function ensureAssociated(client, session, configDir) {
    const existing = loadAssociation(configDir);
    if (existing) {
        try {
            const testResp = await sendEncryptedAction(client, session, {
                action: 'test-associate',
                id: existing.id,
                key: existing.idKey
            });
            if (testResp && testResp.success === 'true') {
                return existing;
            }
        } catch (_) {}
    }

    const idKeyPair = nacl.box.keyPair();
    const idKeyB64 = encodeBase64(idKeyPair.publicKey);
    const assocResp = await sendEncryptedAction(client, session, {
        action: 'associate',
        key: encodeBase64(session.keyPair.publicKey),
        idKey: idKeyB64
    });

    if (!assocResp || assocResp.success !== 'true' || !assocResp.id) {
        throw new Error('KeePassXC association was declined or vault is locked.');
    }

    const assoc = { id: String(assocResp.id), idKey: idKeyB64 };
    saveAssociation(configDir, assoc);
    return assoc;
}

async function testConnection(options = {}) {
    const socketPath = findSocketPath(options.socketPath);
    if (!socketPath) {
        return { ok: false, message: 'KeePassXC browser integration socket was not found.' };
    }

    let client;
    try {
        client = await openSocketSession(socketPath, options);
        const session = await performHandshake(client);
        await ensureAssociated(client, session, options.configDir);
        return { ok: true, message: 'Connected and associated with KeePassXC.' };
    } catch (err) {
        return { ok: false, message: err?.message || 'KeePassXC connection failed.' };
    } finally {
        if (client && typeof client.destroy === 'function') client.destroy();
    }
}

async function lookup(target, options = {}) {
    const socketPath = findSocketPath(options.socketPath);
    if (!socketPath) {
        return { ok: false, entries: [], error: 'KeePassXC browser integration socket was not found.' };
    }

    let client;
    try {
        client = await openSocketSession(socketPath, options);
        const session = await performHandshake(client);
        const assoc = await ensureAssociated(client, session, options.configDir);

        const loginsResp = await sendEncryptedAction(client, session, {
            action: 'get-logins',
            url: target.origin,
            keys: [{ id: assoc.id, key: assoc.idKey }]
        });

        const rawEntries = Array.isArray(loginsResp?.entries) ? loginsResp.entries : [];
        const entries = rawEntries
            .filter(item => item && typeof item.password === 'string' && item.password.length > 0)
            .slice(0, MAX_ENTRIES)
            .map((item, idx) => ({
                id: String(item.uuid || idx),
                label: String(item.name || target.hostname),
                username: String(item.login || ''),
                password: item.password
            }));

        return { ok: true, entries };
    } catch (err) {
        return { ok: false, entries: [], error: err?.message || 'KeePassXC lookup failed.' };
    } finally {
        if (client && typeof client.destroy === 'function') client.destroy();
    }
}

module.exports = {
    findSocketPath,
    testConnection,
    lookup,
    performHandshake,
    sendEncryptedAction
};
