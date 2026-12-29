// End-to-end encryption primitives for Mise Mobile sync (X25519, HKDF-SHA256, AES-256-GCM)

const crypto = require('node:crypto');

const PROTOCOL_VERSION = 1;
const HKDF_INFO = 'mise-mobile-sync-v1';
const DEFAULT_TIMESTAMP_WINDOW_MS = 5 * 60 * 1000;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const DEVICE_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;

// RFC 8410 ASN.1 DER prefixes for raw 32-byte X25519 keys
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

function toRawKeyBuffer(input, label) {
    let buf;
    if (Buffer.isBuffer(input)) {
        buf = input;
    } else if (typeof input === 'string' && input.trim()) {
        buf = Buffer.from(input.trim(), 'base64');
    } else {
        throw new Error(`Invalid ${label}: expected Buffer or base64 string.`);
    }
    if (buf.length !== KEY_BYTES) {
        throw new Error(`Invalid ${label}: expected ${KEY_BYTES} bytes, got ${buf.length}.`);
    }
    return buf;
}

function privateKeyObjectFromRaw(rawPrivate) {
    const raw = toRawKeyBuffer(rawPrivate, 'X25519 private key');
    const pkcs8 = Buffer.concat([X25519_PKCS8_PREFIX, raw]);
    return crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
}

function publicKeyObjectFromRaw(rawPublic) {
    const raw = toRawKeyBuffer(rawPublic, 'X25519 public key');
    const spki = Buffer.concat([X25519_SPKI_PREFIX, raw]);
    return crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
}

function x25519PublicFromPrivate(privateKey) {
    const privObj = privateKeyObjectFromRaw(privateKey);
    const pubObj = crypto.createPublicKey(privObj);
    const spki = pubObj.export({ format: 'der', type: 'spki' });
    return spki.subarray(X25519_SPKI_PREFIX.length);
}

function generateX25519KeyPair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' });
    const rawPub = spki.subarray(X25519_SPKI_PREFIX.length);
    const rawPriv = pkcs8.subarray(X25519_PKCS8_PREFIX.length);
    return {
        publicKey: Buffer.from(rawPub),
        privateKey: Buffer.from(rawPriv),
        publicKeyBase64: rawPub.toString('base64'),
        privateKeyBase64: rawPriv.toString('base64')
    };
}

function deriveSharedKey(localPrivateKey, remotePublicKey, salt, info = HKDF_INFO) {
    const privObj = privateKeyObjectFromRaw(localPrivateKey);
    const pubObj = publicKeyObjectFromRaw(remotePublicKey);
    const sharedSecret = crypto.diffieHellman({ privateKey: privObj, publicKey: pubObj });
    const saltBuf = salt === undefined || salt === null
        ? Buffer.alloc(0)
        : (Buffer.isBuffer(salt) ? salt : Buffer.from(String(salt), 'base64'));
    const infoBuf = Buffer.isBuffer(info) ? info : Buffer.from(String(info), 'utf8');
    const derived = crypto.hkdfSync('sha256', sharedSecret, saltBuf, infoBuf, KEY_BYTES);
    return Buffer.from(derived);
}

function buildEnvelopeAad(deviceId, timestamp) {
    return Buffer.from(`mise-sync-v1:${deviceId}:${timestamp}`, 'utf8');
}

function validateDeviceId(deviceId) {
    if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) {
        throw new Error('Invalid deviceId in sync envelope.');
    }
}

function sealEnvelope(sharedKey, deviceId, payload, options = {}) {
    const keyBuf = toRawKeyBuffer(sharedKey, 'shared key');
    validateDeviceId(deviceId);

    const timestamp = options.timestamp !== undefined ? options.timestamp : Date.now();
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
        throw new Error('Invalid envelope timestamp.');
    }

    const nonce = options.nonce !== undefined
        ? (Buffer.isBuffer(options.nonce) ? options.nonce : Buffer.from(String(options.nonce), 'base64'))
        : crypto.randomBytes(NONCE_BYTES);
    if (nonce.length !== NONCE_BYTES) {
        throw new Error(`Invalid nonce: expected ${NONCE_BYTES} bytes.`);
    }

    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    const aad = buildEnvelopeAad(deviceId, timestamp);
    const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, nonce);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
        v: PROTOCOL_VERSION,
        deviceId,
        timestamp,
        nonce: nonce.toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        tag: tag.toString('base64')
    };
}

function openEnvelope(sharedKey, envelope, options = {}) {
    const keyBuf = toRawKeyBuffer(sharedKey, 'shared key');
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
        throw new Error('Malformed sync envelope.');
    }
    if (envelope.v !== PROTOCOL_VERSION) {
        throw new Error(`Unsupported sync protocol version: ${envelope.v}`);
    }
    validateDeviceId(envelope.deviceId);

    const { timestamp } = envelope;
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
        throw new Error('Invalid sync envelope timestamp.');
    }

    const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
    const maxSkewMs = options.maxSkewMs !== undefined ? options.maxSkewMs : DEFAULT_TIMESTAMP_WINDOW_MS;
    if (Math.abs(nowMs - timestamp) > maxSkewMs) {
        throw new Error('Sync envelope timestamp outside permitted window.');
    }

    if (typeof envelope.nonce !== 'string' || typeof envelope.ciphertext !== 'string' || typeof envelope.tag !== 'string') {
        throw new Error('Missing encrypted fields in sync envelope.');
    }

    const nonce = Buffer.from(envelope.nonce, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    if (nonce.length !== NONCE_BYTES) {
        throw new Error('Invalid sync envelope nonce length.');
    }
    if (tag.length !== TAG_BYTES) {
        throw new Error('Invalid sync envelope auth tag length.');
    }

    if (options.replayGuard && typeof options.replayGuard.checkAndRecord === 'function') {
        const fresh = options.replayGuard.checkAndRecord(envelope.deviceId, envelope.nonce, nowMs);
        if (!fresh) {
            throw new Error('Replayed sync envelope nonce rejected.');
        }
    }

    const aad = buildEnvelopeAad(envelope.deviceId, timestamp);
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);

    let plaintext;
    try {
        plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch (_) {
        throw new Error('Sync envelope authentication failed.');
    }

    try {
        return JSON.parse(plaintext.toString('utf8'));
    } catch (_) {
        throw new Error('Sync envelope payload is not valid JSON.');
    }
}

function createReplayGuard({ maxEntries = 2048, ttlMs = DEFAULT_TIMESTAMP_WINDOW_MS * 2 } = {}) {
    const seen = new Map();

    function prune(nowMs = Date.now()) {
        for (const [k, recordedAt] of seen.entries()) {
            if (nowMs - recordedAt > ttlMs) {
                seen.delete(k);
            }
        }
    }

    function checkAndRecord(deviceId, nonceBase64, nowMs = Date.now()) {
        prune(nowMs);
        const key = `${deviceId}:${nonceBase64}`;
        if (seen.has(key)) {
            return false;
        }
        if (seen.size >= maxEntries) {
            const oldestKey = seen.keys().next().value;
            if (oldestKey !== undefined) {
                seen.delete(oldestKey);
            }
        }
        seen.set(key, nowMs);
        return true;
    }

    return {
        checkAndRecord,
        prune,
        size: () => seen.size,
        clear: () => seen.clear()
    };
}

function generatePairingToken() {
    return crypto.randomBytes(32).toString('base64url');
}

function timingSafeTokenEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
        return false;
    }
    const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
    const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
    return crypto.timingSafeEqual(digestA, digestB);
}

function sha256Hex(input) {
    return crypto.createHash('sha256').update(input).digest('hex');
}

module.exports = {
    PROTOCOL_VERSION,
    HKDF_INFO,
    DEFAULT_TIMESTAMP_WINDOW_MS,
    KEY_BYTES,
    NONCE_BYTES,
    TAG_BYTES,
    X25519_SPKI_PREFIX,
    X25519_PKCS8_PREFIX,
    x25519PublicFromPrivate,
    generateX25519KeyPair,
    deriveSharedKey,
    buildEnvelopeAad,
    sealEnvelope,
    openEnvelope,
    createReplayGuard,
    generatePairingToken,
    timingSafeTokenEqual,
    sha256Hex
};
