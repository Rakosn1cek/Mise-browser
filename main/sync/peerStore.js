// Multi-device peer key store and 30-day deletion tombstones for Mise Mobile sync

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync } = require('../atomicFile');
const config = require('../config');

const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PEERS = 16;
const MAX_DEVICE_NAME_LEN = 64;
const VALID_TOMBSTONE_TYPES = new Set(['bookmark', 'note', 'reminder']);
const DEVICE_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/g;
const BIDI_CHAR_RE = /[\u202a-\u202e\u2066-\u2069]/g;

function sanitiseDeviceName(rawName, fallback = 'Android Device') {
    if (typeof rawName !== 'string') return fallback;
    const cleaned = rawName
        .replace(CONTROL_CHAR_RE, ' ')
        .replace(BIDI_CHAR_RE, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_DEVICE_NAME_LEN);
    return cleaned || fallback;
}

function getOrCreateLocalWrappingKey(configDir) {
    const keyPath = path.join(configDir, 'mobile-sync.key');
    if (fs.existsSync(keyPath)) {
        const keyBuf = Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'base64');
        if (keyBuf.length !== 32) {
            throw new Error('Corrupt local mobile-sync.key length.');
        }
        return keyBuf;
    }
    const keyBuf = crypto.randomBytes(32);
    atomicWriteFileSync(keyPath, keyBuf.toString('base64'), { mode: 0o600 });
    return keyBuf;
}

function createDefaultCryptoAdapter(configDir) {
    let safeStorage = null;
    try {
        safeStorage = require('electron').safeStorage;
    } catch (_) {
        safeStorage = null;
    }

    function hasSafeStorage() {
        return Boolean(
            safeStorage &&
            typeof safeStorage.isEncryptionAvailable === 'function' &&
            safeStorage.isEncryptionAvailable()
        );
    }

    return {
        encrypt(buf) {
            if (hasSafeStorage()) {
                return `ss:${safeStorage.encryptString(buf.toString('base64')).toString('base64')}`;
            }
            // Fall back to a 0o600 local AES-256-GCM wrapping key when no OS keyring daemon is active
            const wrapKey = getOrCreateLocalWrappingKey(configDir);
            const iv = crypto.randomBytes(12);
            const cipher = crypto.createCipheriv('aes-256-gcm', wrapKey, iv);
            const ct = Buffer.concat([cipher.update(buf), cipher.final()]);
            const tag = cipher.getAuthTag();
            return `local:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
        },
        decrypt(encoded) {
            if (typeof encoded === 'string' && encoded.startsWith('local:')) {
                const parts = encoded.split(':');
                if (parts.length !== 4) {
                    throw new Error('Malformed local encrypted mobile sync key.');
                }
                const wrapKey = getOrCreateLocalWrappingKey(configDir);
                const iv = Buffer.from(parts[1], 'base64');
                const tag = Buffer.from(parts[2], 'base64');
                const ct = Buffer.from(parts[3], 'base64');
                const decipher = crypto.createDecipheriv('aes-256-gcm', wrapKey, iv);
                decipher.setAuthTag(tag);
                return Buffer.concat([decipher.update(ct), decipher.final()]);
            }
            if (!hasSafeStorage()) {
                throw new Error('OS keyring encryption (safeStorage) is unavailable for mobile sync keys.');
            }
            const payload = typeof encoded === 'string' && encoded.startsWith('ss:') ? encoded.slice(3) : encoded;
            const base64 = safeStorage.decryptString(Buffer.from(payload, 'base64'));
            return Buffer.from(base64, 'base64');
        }
    };
}

function readJsonObject(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return fallback;
        }
        return parsed;
    } catch (_) {
        return fallback;
    }
}

function createPeerStore({ configDir = config.CONFIG_DIR, cryptoAdapter } = {}) {
    const peersPath = path.join(configDir, 'mobile-peers.json');
    const tombstonesPath = path.join(configDir, 'sync-tombstones.json');
    const adapter = cryptoAdapter || createDefaultCryptoAdapter(configDir);

    function loadPeersMap() {
        const data = readJsonObject(peersPath, { version: 1, peers: {} });
        const peers = (data.peers && typeof data.peers === 'object' && !Array.isArray(data.peers))
            ? data.peers
            : {};
        return peers;
    }

    function savePeersMap(peers) {
        atomicWriteFileSync(peersPath, JSON.stringify({ version: 1, peers }, null, 2), { mode: 0o600 });
    }

    function toPeerMeta(deviceId, entry) {
        return {
            deviceId,
            name: sanitiseDeviceName(entry.name),
            pairedAt: typeof entry.pairedAt === 'number' ? entry.pairedAt : 0,
            lastSyncAt: typeof entry.lastSyncAt === 'number' ? entry.lastSyncAt : null
        };
    }

    function listPeers() {
        const peers = loadPeersMap();
        return Object.keys(peers).map(deviceId => toPeerMeta(deviceId, peers[deviceId]));
    }

    function getPeer(deviceId) {
        if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) return null;
        const peers = loadPeersMap();
        const entry = peers[deviceId];
        if (!entry || typeof entry.encryptedKey !== 'string') return null;
        const sharedKey = adapter.decrypt(entry.encryptedKey);
        return {
            ...toPeerMeta(deviceId, entry),
            sharedKey
        };
    }

    function upsertPeer({ deviceId, name, sharedKey, pairedAt = Date.now(), lastSyncAt = null }) {
        if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) {
            throw new Error('Invalid deviceId.');
        }
        const keyBuf = Buffer.isBuffer(sharedKey) ? sharedKey : Buffer.from(String(sharedKey), 'base64');
        if (keyBuf.length !== 32) {
            throw new Error('Shared key must be 32 bytes.');
        }

        const peers = loadPeersMap();
        const isNew = !Object.hasOwn(peers, deviceId);
        if (isNew && Object.keys(peers).length >= MAX_PEERS) {
            throw new Error(`Maximum number of paired devices (${MAX_PEERS}) reached.`);
        }

        peers[deviceId] = {
            name: sanitiseDeviceName(name),
            encryptedKey: adapter.encrypt(keyBuf),
            pairedAt,
            lastSyncAt
        };
        savePeersMap(peers);
        return toPeerMeta(deviceId, peers[deviceId]);
    }

    function renamePeer(deviceId, newName) {
        if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) return null;
        const peers = loadPeersMap();
        if (!Object.hasOwn(peers, deviceId)) return null;
        peers[deviceId].name = sanitiseDeviceName(newName, peers[deviceId].name);
        savePeersMap(peers);
        return toPeerMeta(deviceId, peers[deviceId]);
    }

    function revokePeer(deviceId) {
        if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) return false;
        const peers = loadPeersMap();
        if (!Object.hasOwn(peers, deviceId)) return false;
        delete peers[deviceId];
        savePeersMap(peers);
        return true;
    }

    function recordSync(deviceId, timestamp = Date.now()) {
        if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) return false;
        const peers = loadPeersMap();
        if (!Object.hasOwn(peers, deviceId)) return false;
        peers[deviceId].lastSyncAt = timestamp;
        savePeersMap(peers);
        return true;
    }

    function emptyTombstones() {
        return { version: 1, bookmark: {}, note: {}, reminder: {} };
    }

    function loadTombstones() {
        const raw = readJsonObject(tombstonesPath, emptyTombstones());
        const out = emptyTombstones();
        for (const type of VALID_TOMBSTONE_TYPES) {
            if (raw[type] && typeof raw[type] === 'object' && !Array.isArray(raw[type])) {
                out[type] = { ...raw[type] };
            }
        }
        return out;
    }

    function saveTombstones(data) {
        atomicWriteFileSync(tombstonesPath, JSON.stringify(data, null, 2), { mode: 0o600 });
    }

    function pruneTombstoneMap(data, nowMs = Date.now()) {
        let changed = false;
        for (const type of VALID_TOMBSTONE_TYPES) {
            const bucket = data[type];
            for (const [key, deletedAt] of Object.entries(bucket)) {
                if (typeof deletedAt !== 'number' || nowMs - deletedAt > TOMBSTONE_TTL_MS) {
                    delete bucket[key];
                    changed = true;
                }
            }
        }
        return changed;
    }

    function recordTombstone(entityType, key, deletedAt = Date.now()) {
        if (!VALID_TOMBSTONE_TYPES.has(entityType) || typeof key !== 'string' || !key) return false;
        const data = loadTombstones();
        pruneTombstoneMap(data, deletedAt);
        data[entityType][key] = deletedAt;
        saveTombstones(data);
        return true;
    }

    function removeTombstone(entityType, key) {
        if (!VALID_TOMBSTONE_TYPES.has(entityType) || typeof key !== 'string' || !key) return false;
        const data = loadTombstones();
        if (!Object.hasOwn(data[entityType], key)) return false;
        delete data[entityType][key];
        saveTombstones(data);
        return true;
    }

    function getTombstones(nowMs = Date.now()) {
        const data = loadTombstones();
        if (pruneTombstoneMap(data, nowMs)) {
            saveTombstones(data);
        }
        return data;
    }

    function pruneExpiredTombstones(nowMs = Date.now()) {
        const data = loadTombstones();
        const changed = pruneTombstoneMap(data, nowMs);
        if (changed) {
            saveTombstones(data);
        }
        return data;
    }

    return {
        listPeers,
        getPeer,
        upsertPeer,
        renamePeer,
        revokePeer,
        recordSync,
        recordTombstone,
        removeTombstone,
        getTombstones,
        pruneExpiredTombstones
    };
}

module.exports = {
    TOMBSTONE_TTL_MS,
    MAX_PEERS,
    MAX_DEVICE_NAME_LEN,
    VALID_TOMBSTONE_TYPES,
    sanitiseDeviceName,
    createPeerStore
};
