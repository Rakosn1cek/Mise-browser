// Opt-in local HTTP E2EE sync server for Mise Mobile

const http = require('node:http');
const os = require('node:os');
const {
    PROTOCOL_VERSION,
    createReplayGuard,
    deriveSharedKey,
    generatePairingToken,
    generateX25519KeyPair,
    openEnvelope,
    sealEnvelope,
    timingSafeTokenEqual
} = require('./crypto');

const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024;
const PAIR_RATE_WINDOW_MS = 60 * 1000;
const PAIR_RATE_LIMIT = 10;
const DEVICE_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;

function isTailscaleIpv4(ip) {
    if (typeof ip !== 'string') return false;
    const parts = ip.split('.');
    if (parts.length !== 4) return false;
    const octets = parts.map(Number);
    if (octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

function listNonInternalIpv4(interfaces = os.networkInterfaces()) {
    const tailscale = [];
    const lan = [];
    for (const entries of Object.values(interfaces || {})) {
        if (!Array.isArray(entries)) continue;
        for (const info of entries) {
            if (!info || info.family !== 'IPv4' || info.internal) continue;
            if (isTailscaleIpv4(info.address)) {
                tailscale.push(info.address);
            } else {
                lan.push(info.address);
            }
        }
    }
    return { tailscale, lan };
}

function resolveBindHost(bindOption, interfaces = os.networkInterfaces()) {
    if (!bindOption || bindOption === '0.0.0.0' || bindOption === 'all') {
        return '0.0.0.0';
    }
    if (bindOption === 'tailscale') {
        const { tailscale } = listNonInternalIpv4(interfaces);
        return tailscale[0] || '127.0.0.1';
    }
    if (typeof bindOption === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(bindOption.trim())) {
        return bindOption.trim();
    }
    return '0.0.0.0';
}

function detectHostAddresses(bindHost, interfaces = os.networkInterfaces()) {
    if (bindHost && bindHost !== '0.0.0.0') {
        return [bindHost];
    }
    const { tailscale, lan } = listNonInternalIpv4(interfaces);
    return [...tailscale, ...lan];
}

function sendJson(res, statusCode, body) {
    const json = JSON.stringify(body);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(json, 'utf8'),
        'Cache-Control': 'no-store'
    });
    res.end(json);
}

function readJsonBody(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let finished = false;

        req.on('data', (chunk) => {
            if (finished) return;
            total += chunk.length;
            if (total > maxBytes) {
                finished = true;
                if (typeof req.pause === 'function') {
                    req.pause();
                }
                const err = new Error('Payload too large.');
                err.statusCode = 413;
                reject(err);
                return;
            }
            chunks.push(chunk);
        });

        req.on('end', () => {
            if (finished) return;
            finished = true;
            try {
                const raw = Buffer.concat(chunks).toString('utf8');
                const parsed = JSON.parse(raw || '{}');
                resolve(parsed);
            } catch (_) {
                const err = new Error('Invalid JSON request body.');
                err.statusCode = 400;
                reject(err);
            }
        });

        req.on('error', (err) => {
            if (finished) return;
            finished = true;
            err.statusCode = 400;
            reject(err);
        });
    });
}

function createSyncServer({
    peerStore,
    onSync,
    onInbox,
    getDeviceMeta,
    port = 0,
    bindAddress = '0.0.0.0',
    maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
    nowFn = Date.now
} = {}) {
    if (!peerStore) {
        throw new Error('peerStore is required to create syncServer.');
    }

    let server = null;
    let pairingSession = null;
    const replayGuard = createReplayGuard();
    const pairAttemptsByIp = new Map();

    function resolveMeta() {
        const meta = typeof getDeviceMeta === 'function' ? getDeviceMeta() : {};
        return {
            deviceId: (meta && typeof meta.deviceId === 'string' && meta.deviceId) ? meta.deviceId : 'mise-desktop',
            name: (meta && typeof meta.name === 'string' && meta.name) ? meta.name : os.hostname()
        };
    }

    function isPairRateLimited(remoteIp, nowMs) {
        const key = remoteIp || 'unknown';
        const recent = (pairAttemptsByIp.get(key) || []).filter(ts => nowMs - ts < PAIR_RATE_WINDOW_MS);
        if (recent.length >= PAIR_RATE_LIMIT) {
            pairAttemptsByIp.set(key, recent);
            return true;
        }
        recent.push(nowMs);
        pairAttemptsByIp.set(key, recent);
        return false;
    }

    function getActivePairing(nowMs) {
        if (!pairingSession) return null;
        if (nowMs > pairingSession.expiresAt) {
            pairingSession = null;
            return null;
        }
        return pairingSession;
    }

    function startPairingSession({ ttlMs = 120000 } = {}) {
        const nowMs = nowFn();
        const keyPair = generateX25519KeyPair();
        const salt = require('node:crypto').randomBytes(32).toString('base64');
        const token = generatePairingToken();
        const expiresAt = nowMs + ttlMs;

        pairingSession = {
            token,
            salt,
            keyPair,
            expiresAt
        };

        const addr = server && server.listening ? server.address() : null;
        const activePort = addr && typeof addr === 'object' ? addr.port : port;
        const bindHost = resolveBindHost(bindAddress);
        const hosts = detectHostAddresses(bindHost);
        const meta = resolveMeta();

        return {
            v: PROTOCOL_VERSION,
            deviceId: meta.deviceId,
            name: meta.name,
            hosts,
            port: activePort,
            pubKey: keyPair.publicKeyBase64,
            salt,
            token,
            expiresAt
        };
    }

    function cancelPairingSession() {
        pairingSession = null;
    }

    async function handlePair(req, res) {
        const nowMs = nowFn();
        if (isPairRateLimited(req.socket && req.socket.remoteAddress, nowMs)) {
            return sendJson(res, 429, { ok: false, error: 'Too many pairing attempts.' });
        }

        const body = await readJsonBody(req, maxBodyBytes);
        const active = getActivePairing(nowMs);
        if (!active) {
            return sendJson(res, 403, { ok: false, error: 'No active pairing session.' });
        }

        if (!body || typeof body !== 'object' || !timingSafeTokenEqual(body.token, active.token)) {
            return sendJson(res, 403, { ok: false, error: 'Invalid pairing token.' });
        }

        if (typeof body.deviceId !== 'string' || !DEVICE_ID_RE.test(body.deviceId)) {
            return sendJson(res, 400, { ok: false, error: 'Invalid deviceId.' });
        }

        let sharedKey;
        try {
            sharedKey = deriveSharedKey(active.keyPair.privateKey, body.pubKey, active.salt);
        } catch (_) {
            return sendJson(res, 400, { ok: false, error: 'Invalid device public key.' });
        }

        // Single-use pairing token: clear immediately once verified
        pairingSession = null;

        const saved = peerStore.upsertPeer({
            deviceId: body.deviceId,
            name: body.name,
            sharedKey,
            pairedAt: nowMs
        });

        const meta = resolveMeta();
        return sendJson(res, 200, {
            ok: true,
            v: PROTOCOL_VERSION,
            deviceId: meta.deviceId,
            name: meta.name,
            pairedDevice: saved
        });
    }

    async function handleEncryptedRoute(req, res, handler) {
        const nowMs = nowFn();
        const envelope = await readJsonBody(req, maxBodyBytes);
        if (!envelope || typeof envelope.deviceId !== 'string') {
            return sendJson(res, 401, { ok: false, error: 'Missing deviceId.' });
        }

        const peer = peerStore.getPeer(envelope.deviceId);
        if (!peer || !peer.sharedKey) {
            return sendJson(res, 401, { ok: false, error: 'Unknown or revoked device.' });
        }

        let payload;
        try {
            payload = openEnvelope(peer.sharedKey, envelope, { nowMs, replayGuard });
        } catch (err) {
            return sendJson(res, 401, { ok: false, error: err.message || 'Authentication failed.' });
        }

        const responsePayload = await handler(payload, peer);
        peerStore.recordSync(peer.deviceId, nowMs);

        const meta = resolveMeta();
        const sealed = sealEnvelope(peer.sharedKey, meta.deviceId, responsePayload, { timestamp: nowMs });
        return sendJson(res, 200, sealed);
    }

    async function handleSync(req, res) {
        return handleEncryptedRoute(req, res, async (payload, peer) => {
            if (typeof onSync !== 'function') {
                return { ok: true, v: PROTOCOL_VERSION };
            }
            return onSync(payload, peer);
        });
    }

    async function handleInbox(req, res) {
        return handleEncryptedRoute(req, res, async (payload, peer) => {
            if (!payload || typeof payload !== 'object' || typeof payload.url !== 'string') {
                const err = new Error('Missing URL in inbox payload.');
                err.statusCode = 400;
                throw err;
            }
            let parsed;
            try {
                parsed = new URL(payload.url.trim());
            } catch (_) {
                const err = new Error('Invalid URL in inbox payload.');
                err.statusCode = 400;
                throw err;
            }
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                const err = new Error('Only HTTP/HTTPS URLs are permitted.');
                err.statusCode = 400;
                throw err;
            }
            if (typeof payload.workspace === 'string' && payload.workspace.trim().toLowerCase() === 'private') {
                const err = new Error('Private workspace cannot receive mobile inbox links.');
                err.statusCode = 400;
                throw err;
            }

            if (typeof onInbox === 'function') {
                await onInbox({ ...payload, url: parsed.toString() }, peer);
            }
            return { ok: true, accepted: true };
        });
    }

    async function requestListener(req, res) {
        try {
            const urlPath = (req.url || '/').split('?')[0];
            if (req.method === 'GET' && urlPath === '/api/v1/health') {
                const meta = resolveMeta();
                return sendJson(res, 200, {
                    ok: true,
                    v: PROTOCOL_VERSION,
                    name: meta.name,
                    pairingActive: Boolean(getActivePairing(nowFn()))
                });
            }
            if (req.method === 'POST' && urlPath === '/api/v1/pair') {
                return await handlePair(req, res);
            }
            if (req.method === 'POST' && urlPath === '/api/v1/sync') {
                return await handleSync(req, res);
            }
            if (req.method === 'POST' && urlPath === '/api/v1/inbox') {
                return await handleInbox(req, res);
            }
            return sendJson(res, 404, { ok: false, error: 'Not found.' });
        } catch (err) {
            const status = Number.isInteger(err && err.statusCode) ? err.statusCode : 500;
            return sendJson(res, status, { ok: false, error: err && err.message ? err.message : 'Server error.' });
        }
    }

    function start() {
        if (server && server.listening) {
            return Promise.resolve(getAddress());
        }
        const host = resolveBindHost(bindAddress);
        server = http.createServer((req, res) => {
            requestListener(req, res);
        });
        return new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, host, () => {
                server.removeListener('error', reject);
                resolve(getAddress());
            });
        });
    }

    function stop() {
        cancelPairingSession();
        if (!server) return Promise.resolve();
        const srv = server;
        server = null;
        return new Promise((resolve) => {
            srv.close(() => resolve());
        });
    }

    function isRunning() {
        return Boolean(server && server.listening);
    }

    function getAddress() {
        if (!server || !server.listening) return null;
        return server.address();
    }

    return {
        start,
        stop,
        isRunning,
        getAddress,
        startPairingSession,
        cancelPairingSession
    };
}

module.exports = {
    DEFAULT_MAX_BODY_BYTES,
    isTailscaleIpv4,
    resolveBindHost,
    detectHostAddresses,
    createSyncServer
};
