// main/certificateInspector.js
// Passive Chromium TLS certificate observer and on-demand X.509 inspector

const crypto = require('node:crypto');
const tls = require('node:tls');
const net = require('node:net');

const MAX_CACHE_ENTRIES_PER_SESSION = 128;
const MAX_CHAIN_DEPTH = 8;
const MAX_URL_LENGTH = 4096;
const MAX_PEM_LENGTH = 32768;
const DEFAULT_PROBE_TIMEOUT_MS = 5000;

const observedSessions = new WeakSet();
const sessionCertCache = new WeakMap();

function getSessionCacheMap(targetSession) {
    if (!targetSession || typeof targetSession !== 'object') return null;
    let map = sessionCertCache.get(targetSession);
    if (!map) {
        map = new Map();
        sessionCertCache.set(targetSession, map);
    }
    return map;
}

function normalizeCertCacheKey(hostname, port) {
    if (!hostname || typeof hostname !== 'string') return '';
    const cleanHost = hostname.trim().toLowerCase();
    if (!cleanHost) return '';
    const numericPort = Number(port);
    if (Number.isInteger(numericPort) && numericPort > 0 && numericPort <= 65535) {
        return `${cleanHost}:${numericPort}`;
    }
    return cleanHost.includes(':') && !cleanHost.startsWith('[') ? cleanHost : `${cleanHost}:443`;
}

function setCachedRecord(targetSession, hostname, record, port) {
    const map = getSessionCacheMap(targetSession);
    const key = normalizeCertCacheKey(hostname, port);
    if (!map || !key) return;

    if (map.has(key)) {
        map.delete(key);
    } else if (map.size >= MAX_CACHE_ENTRIES_PER_SESSION) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) {
            map.delete(oldestKey);
        }
    }
    map.set(key, record);
}

function getCachedCertificateForSession(targetSession, hostname, port) {
    if (!targetSession || !hostname || typeof hostname !== 'string') return null;
    const map = sessionCertCache.get(targetSession);
    if (!map) return null;
    const key = normalizeCertCacheKey(hostname, port);
    let resolvedKey = key;
    if (!map.has(resolvedKey) && !port) {
        const fallback = hostname.trim().toLowerCase();
        if (map.has(fallback)) resolvedKey = fallback;
    }
    if (!map.has(resolvedKey)) return null;
    const rec = map.get(resolvedKey);
    // Refresh LRU recency on read
    map.delete(resolvedKey);
    map.set(resolvedKey, rec);
    return rec;
}

function clearSessionCertificateCache(targetSession) {
    if (!targetSession || typeof targetSession !== 'object') return;
    sessionCertCache.delete(targetSession);
}

/**
 * Passively observes Chromium TLS verification results per session without altering trust decisions.
 */
function attachSessionCertificateObserver(targetSession) {
    if (!targetSession || typeof targetSession !== 'object') return false;
    if (typeof targetSession.setCertificateVerifyProc !== 'function') return false;
    if (observedSessions.has(targetSession)) return false;

    observedSessions.add(targetSession);
    targetSession.setCertificateVerifyProc((request, callback) => {
        try {
            if (request && typeof request.hostname === 'string' && request.hostname.trim()) {
                setCachedRecord(targetSession, request.hostname, {
                    hostname: request.hostname.trim().toLowerCase(),
                    port: Number(request.port) || 443,
                    certificate: request.certificate || null,
                    validatedCertificate: request.validatedCertificate || null,
                    isIssuedByKnownRoot: typeof request.isIssuedByKnownRoot === 'boolean' ? request.isIssuedByKnownRoot : undefined,
                    verificationResult: String(request.verificationResult || ''),
                    errorCode: Number(request.errorCode || 0),
                    errorText: '',
                    allowedByPolicy: null,
                    capturedAt: Date.now(),
                    source: 'chromium-session'
                }, request.port);
            }
        } catch (_) {
            // Never obstruct Chromium certificate verification on cache errors
        }
        callback(-3);
    });
    return true;
}

/**
 * Records rejected or policy-bypassed certificates captured by app certificate-error events.
 */
function recordCertificateError(targetSession, urlString, errorText, certificate, allowedByPolicy = false) {
    if (!targetSession || !urlString || typeof urlString !== 'string') return false;
    try {
        const parsed = new URL(urlString);
        const hostname = parsed.hostname ? parsed.hostname.trim().toLowerCase() : '';
        if (!hostname) return false;
        setCachedRecord(targetSession, hostname, {
            hostname,
            certificate: certificate || null,
            validatedCertificate: null,
            isIssuedByKnownRoot: false,
            verificationResult: String(errorText || 'CERT_ERROR'),
            errorCode: -200,
            errorText: String(errorText || 'Certificate validation error'),
            allowedByPolicy: Boolean(allowedByPolicy),
            capturedAt: Date.now(),
            source: 'chromium-error'
        });
        return true;
    } catch (_) {
        return false;
    }
}

/**
 * Extracts the target inspectable URL, unwrapping internal error.html interstitials when present.
 */
function extractInspectableUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > MAX_URL_LENGTH) {
        return { url: '', fromErrorPage: false, errorCode: '', errorDesc: '' };
    }
    const trimmed = rawUrl.trim();
    if (!trimmed) {
        return { url: '', fromErrorPage: false, errorCode: '', errorDesc: '' };
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'file:' && parsed.pathname.toLowerCase().endsWith('/error.html')) {
            const innerUrl = parsed.searchParams.get('url') || '';
            const errorCode = parsed.searchParams.get('code') || '';
            const errorDesc = parsed.searchParams.get('desc') || '';
            if (innerUrl && innerUrl.length <= MAX_URL_LENGTH) {
                return { url: innerUrl, fromErrorPage: true, errorCode, errorDesc };
            }
        }
    } catch (_) {}
    return { url: trimmed, fromErrorPage: false, errorCode: '', errorDesc: '' };
}

function bufferToPem(buf) {
    if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) return '';
    const b64 = buf.toString('base64');
    const lines = b64.match(/.{1,64}/g) || [];
    return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`;
}

function extractPemFromRawCert(rawCert) {
    if (!rawCert || typeof rawCert !== 'object') return '';
    if (typeof rawCert.data === 'string' && rawCert.data.includes('BEGIN CERTIFICATE')) {
        return rawCert.data.slice(0, MAX_PEM_LENGTH);
    }
    if (Buffer.isBuffer(rawCert.raw)) {
        return bufferToPem(rawCert.raw).slice(0, MAX_PEM_LENGTH);
    }
    return '';
}

function parseDistinguishedName(dnString) {
    const out = {
        commonName: '',
        organization: '',
        organizationalUnit: '',
        country: '',
        state: '',
        locality: '',
        raw: typeof dnString === 'string' ? dnString : ''
    };
    if (!dnString || typeof dnString !== 'string') return out;
    const lines = dnString.split(/\r?\n/);
    for (const line of lines) {
        const eqIdx = line.indexOf('=');
        if (eqIdx === -1) continue;
        const key = line.slice(0, eqIdx).trim().toUpperCase();
        const val = line.slice(eqIdx + 1).trim();
        if (!val) continue;
        if (key === 'CN' && !out.commonName) out.commonName = val;
        else if (key === 'O' && !out.organization) out.organization = val;
        else if (key === 'OU' && !out.organizationalUnit) out.organizationalUnit = val;
        else if (key === 'C' && !out.country) out.country = val;
        else if ((key === 'ST' || key === 'S') && !out.state) out.state = val;
        else if (key === 'L' && !out.locality) out.locality = val;
    }
    return out;
}

function principalToDnObject(principal, fallbackName) {
    if (!principal || typeof principal !== 'object') {
        return {
            commonName: typeof fallbackName === 'string' ? fallbackName : '',
            organization: '',
            organizationalUnit: '',
            country: '',
            state: '',
            locality: '',
            raw: ''
        };
    }
    const org = Array.isArray(principal.organizations) ? (principal.organizations[0] || '') : (principal.O || '');
    const ou = Array.isArray(principal.organizationUnits) ? (principal.organizationUnits[0] || '') : (principal.OU || '');
    return {
        commonName: String(principal.commonName || principal.CN || fallbackName || ''),
        organization: String(org || ''),
        organizationalUnit: String(ou || ''),
        country: String(principal.country || principal.C || ''),
        state: String(principal.state || principal.ST || ''),
        locality: String(principal.locality || principal.L || ''),
        raw: ''
    };
}

function parseSubjectAltNames(sanString) {
    if (!sanString || typeof sanString !== 'string') return [];
    const parts = sanString.split(/,\s*(?=(?:DNS|IP Address|URI|email|DirName|Registered ID):)/i);
    const cleaned = [];
    for (const p of parts) {
        const trimmed = p.trim();
        if (trimmed) cleaned.push(trimmed);
        if (cleaned.length >= 64) break;
    }
    return cleaned;
}

function describePublicKey(publicKey) {
    if (!publicKey || typeof publicKey !== 'object') {
        return { publicKeyAlgorithm: '', keySize: '' };
    }
    const keyType = String(publicKey.asymmetricKeyType || '').toLowerCase();
    const details = publicKey.asymmetricKeyDetails || {};
    if (keyType === 'rsa' || keyType === 'rsa-pss') {
        const bits = details.modulusLength ? `${details.modulusLength}-bit` : '';
        return {
            publicKeyAlgorithm: keyType === 'rsa-pss' ? 'RSA-PSS' : 'RSA',
            keySize: bits
        };
    }
    if (keyType === 'ec') {
        const curve = details.namedCurve || '';
        const friendly = curve === 'prime256v1' ? 'P-256' : (curve === 'secp384r1' ? 'P-384' : (curve === 'secp521r1' ? 'P-521' : curve));
        return {
            publicKeyAlgorithm: 'ECDSA',
            keySize: friendly
        };
    }
    if (keyType === 'ed25519' || keyType === 'ed448') {
        return {
            publicKeyAlgorithm: keyType.toUpperCase(),
            keySize: keyType === 'ed25519' ? '256-bit' : '448-bit'
        };
    }
    return {
        publicKeyAlgorithm: keyType ? keyType.toUpperCase() : '',
        keySize: details.modulusLength ? `${details.modulusLength}-bit` : ''
    };
}

function parseSingleX509Node(rawCert) {
    const pem = extractPemFromRawCert(rawCert);
    if (pem && typeof crypto.X509Certificate === 'function') {
        try {
            const x509 = new crypto.X509Certificate(pem);
            const subject = parseDistinguishedName(x509.subject);
            const issuer = parseDistinguishedName(x509.issuer);
            const keyInfo = describePublicKey(x509.publicKey);
            const validFromMs = Date.parse(x509.validFrom);
            const validToMs = Date.parse(x509.validTo);
            const nowMs = Date.now();
            const daysRemaining = Number.isFinite(validToMs)
                ? Math.floor((validToMs - nowMs) / 86400000)
                : null;
            return {
                subject,
                issuer,
                subjectAltNames: parseSubjectAltNames(x509.subjectAltName),
                validity: {
                    validFrom: x509.validFrom || '',
                    validTo: x509.validTo || '',
                    validFromMs: Number.isFinite(validFromMs) ? validFromMs : null,
                    validToMs: Number.isFinite(validToMs) ? validToMs : null,
                    daysRemaining,
                    isExpired: Number.isFinite(validToMs) ? nowMs > validToMs : false,
                    isNotYetValid: Number.isFinite(validFromMs) ? nowMs < validFromMs : false
                },
                crypto: {
                    publicKeyAlgorithm: keyInfo.publicKeyAlgorithm,
                    keySize: keyInfo.keySize,
                    serialNumber: String(x509.serialNumber || ''),
                    fingerprint256: String(x509.fingerprint256 || ''),
                    fingerprint: String(x509.fingerprint || '')
                },
                pem
            };
        } catch (_) {}
    }

    const fallbackSubject = principalToDnObject(rawCert.subject, rawCert.subjectName);
    const fallbackIssuer = principalToDnObject(rawCert.issuer, rawCert.issuerName);
    const expiryMs = typeof rawCert.validExpiry === 'number'
        ? rawCert.validExpiry * 1000
        : (rawCert.valid_to ? Date.parse(rawCert.valid_to) : NaN);
    const startMs = rawCert.valid_from ? Date.parse(rawCert.valid_from) : NaN;
    const nowMs = Date.now();
    return {
        subject: fallbackSubject,
        issuer: fallbackIssuer,
        subjectAltNames: parseSubjectAltNames(rawCert.subjectaltname || ''),
        validity: {
            validFrom: Number.isFinite(startMs) ? new Date(startMs).toUTCString() : (rawCert.valid_from || ''),
            validTo: Number.isFinite(expiryMs) ? new Date(expiryMs).toUTCString() : (rawCert.valid_to || ''),
            validFromMs: Number.isFinite(startMs) ? startMs : null,
            validToMs: Number.isFinite(expiryMs) ? expiryMs : null,
            daysRemaining: Number.isFinite(expiryMs) ? Math.floor((expiryMs - nowMs) / 86400000) : null,
            isExpired: Number.isFinite(expiryMs) ? nowMs > expiryMs : false,
            isNotYetValid: Number.isFinite(startMs) ? nowMs < startMs : false
        },
        crypto: {
            publicKeyAlgorithm: '',
            keySize: '',
            serialNumber: String(rawCert.serialNumber || ''),
            fingerprint256: String(rawCert.fingerprint256 || ''),
            fingerprint: String(rawCert.fingerprint || '')
        },
        pem
    };
}

function buildCertificateChain(rootNode, validatedCert) {
    const chain = [];
    const seen = new Set();
    let current = validatedCert || rootNode;

    while (current && chain.length < MAX_CHAIN_DEPTH) {
        const parsed = parseSingleX509Node(current);
        const dedupeKey = parsed.crypto.fingerprint256
            || parsed.crypto.fingerprint
            || `${parsed.crypto.serialNumber}|${parsed.subject.commonName}|${parsed.issuer.commonName}`;
        if (dedupeKey && seen.has(dedupeKey)) break;
        if (dedupeKey) seen.add(dedupeKey);

        chain.push({
            role: 'Intermediate',
            subjectName: parsed.subject.commonName || parsed.subject.organization || 'Unknown Subject',
            issuerName: parsed.issuer.commonName || parsed.issuer.organization || 'Unknown Issuer',
            validFrom: parsed.validity.validFrom,
            validTo: parsed.validity.validTo,
            fingerprint256: parsed.crypto.fingerprint256 || parsed.crypto.fingerprint
        });

        const nextNode = current.issuerCert || current.issuerCertificate || null;
        if (!nextNode || nextNode === current) break;
        current = nextNode;
    }

    if (chain.length > 0) {
        chain[0].role = 'Leaf';
        if (chain.length > 1) {
            chain[chain.length - 1].role = 'Root';
        }
    }
    return chain;
}

function determineVerdict(leafParsed, context = {}) {
    const {
        isTrustedException = false,
        isLocalHost = false,
        isIssuedByKnownRoot = true,
        verificationResult = '',
        errorCode = 0,
        allowedByPolicy = null,
        authorized = null,
        authorizationError = ''
    } = context;

    if (isTrustedException) {
        return {
            verdict: 'exception-active',
            summary: 'Untrusted certificate bypassed via active host exception'
        };
    }

    const normResult = String(verificationResult || '').trim();
    const isOkResult = !normResult || normResult === 'OK' || normResult === 'net::OK';
    const hasErrorCode = typeof errorCode === 'number' && Number.isFinite(errorCode) && errorCode !== 0;
    const hasVerifyFailure = !isOkResult || hasErrorCode || authorized === false;
    const isValidityBroken = Boolean(leafParsed.validity.isExpired || leafParsed.validity.isNotYetValid);

    if (isLocalHost && (allowedByPolicy || hasVerifyFailure || isIssuedByKnownRoot === false || isValidityBroken)) {
        return {
            verdict: 'local-tls',
            summary: 'Local or private network connection using a self-signed or local certificate'
        };
    }

    if (hasVerifyFailure || isValidityBroken) {
        const reason = authorizationError || (!isOkResult ? normResult : '') || (leafParsed.validity.isExpired ? 'Certificate expired' : 'Certificate not trusted');
        return {
            verdict: 'untrusted',
            summary: `Certificate verification warning: ${reason}`
        };
    }

    if (isIssuedByKnownRoot === false) {
        return {
            verdict: 'custom-root',
            summary: 'Accepted by system trust store, but issued by a custom or local root CA'
        };
    }

    return {
        verdict: 'verified',
        summary: 'Valid TLS certificate verified by trusted Certificate Authority'
    };
}

/**
 * Parses a raw Electron Certificate or Node TLS peer certificate into a structured report.
 */
function parseCertificateDetails(rawCert, context = {}) {
    if (!rawCert || typeof rawCert !== 'object') {
        return null;
    }
    const leaf = parseSingleX509Node(rawCert);
    const chain = buildCertificateChain(rawCert, context.validatedCertificate || rawCert);
    const verdictInfo = determineVerdict(leaf, context);

    return {
        ok: true,
        scheme: 'https',
        host: context.host || context.hostname || '',
        hostname: context.hostname || '',
        source: context.source || 'chromium-session',
        capturedAt: context.capturedAt || Date.now(),
        verdict: verdictInfo.verdict,
        summary: verdictInfo.summary,
        isLocalHost: Boolean(context.isLocalHost),
        isTrustedException: Boolean(context.isTrustedException),
        isIssuedByKnownRoot: context.isIssuedByKnownRoot !== undefined ? Boolean(context.isIssuedByKnownRoot) : null,
        verificationResult: String(context.verificationResult || ''),
        errorText: String(context.errorText || context.authorizationError || ''),
        tlsProtocol: String(context.tlsProtocol || ''),
        tlsCipher: String(context.tlsCipher || ''),
        subject: leaf.subject,
        issuer: leaf.issuer,
        subjectAltNames: leaf.subjectAltNames,
        validity: leaf.validity,
        crypto: leaf.crypto,
        pem: leaf.pem,
        chain
    };
}

/**
 * Performs a bounded on-demand TLS handshake using Node built-ins without sending HTTP data.
 */
function probeLiveTlsCertificate(hostname, port = 443, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
    return new Promise((resolve) => {
        if (!hostname || typeof hostname !== 'string' || hostname.length > 255 || /[\s\0]/.test(hostname)) {
            resolve({ ok: false, error: 'Invalid hostname for TLS probe' });
            return;
        }
        const numericPort = Number(port) || 443;
        if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) {
            resolve({ ok: false, error: 'Invalid port for TLS probe' });
            return;
        }

        const cleanHost = hostname.trim().replace(/^\[|\]$/g, '');
        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            resolve(result);
        };

        const connectOpts = {
            host: cleanHost,
            port: numericPort,
            rejectUnauthorized: true
        };
        if (!net.isIP(cleanHost)) {
            connectOpts.servername = cleanHost;
        }

        let socket = null;
        try {
            socket = tls.connect(connectOpts);
        } catch (err) {
            finish({ ok: false, error: err && err.message ? err.message : 'TLS connection failed' });
            return;
        }

        socket.setTimeout(timeoutMs, () => {
            try { socket.destroy(); } catch (_) {}
            finish({ ok: false, error: `TLS handshake timed out after ${timeoutMs}ms` });
        });

        socket.once('secureConnect', () => {
            try {
                const peerCert = typeof socket.getPeerCertificate === 'function' ? socket.getPeerCertificate(true) : null;
                const protocol = typeof socket.getProtocol === 'function' ? (socket.getProtocol() || '') : '';
                const cipherObj = typeof socket.getCipher === 'function' ? socket.getCipher() : null;
                const cipherName = cipherObj && cipherObj.name ? String(cipherObj.name) : '';
                const authorized = Boolean(socket.authorized);
                const authorizationError = socket.authorizationError ? String(socket.authorizationError) : '';
                try { socket.destroy(); } catch (_) {}

                if (!peerCert || Object.keys(peerCert).length === 0) {
                    finish({ ok: false, error: 'Peer did not present a TLS certificate' });
                    return;
                }
                finish({
                    ok: true,
                    certificate: peerCert,
                    protocol,
                    cipher: cipherName,
                    authorized,
                    authorizationError
                });
            } catch (err) {
                try { socket.destroy(); } catch (_) {}
                finish({ ok: false, error: err && err.message ? err.message : 'Failed to read peer certificate' });
            }
        });

        socket.once('error', (err) => {
            try { socket.destroy(); } catch (_) {}
            finish({ ok: false, error: err && err.message ? err.message : 'TLS handshake error' });
        });
    });
}

/**
 * Inspects the TLS certificate and security state for the active page or error interstitial.
 */
async function inspectSiteCertificate(options = {}, deps = {}) {
    const {
        url: rawUrl = '',
        isPrivate = false,
        forceLive = false,
        session: targetSession = null
    } = options || {};

    const checkLocalHost = typeof deps.isLocalOrPrivateHost === 'function' ? deps.isLocalOrPrivateHost : () => false;
    const getTrustedCerts = typeof deps.getTrustedCertificates === 'function' ? deps.getTrustedCertificates : () => [];
    const runProbe = typeof deps.probeLiveTlsCertificate === 'function' ? deps.probeLiveTlsCertificate : probeLiveTlsCertificate;

    const extracted = extractInspectableUrl(rawUrl);
    const targetUrl = extracted.url;

    if (!targetUrl || targetUrl === 'about:blank' || targetUrl.includes('newtab.html')) {
        return {
            ok: true,
            scheme: 'internal',
            verdict: 'internal',
            host: '',
            hostname: '',
            isPrivate: Boolean(isPrivate),
            summary: 'Internal or blank page (no TLS connection)'
        };
    }

    let parsed;
    try {
        parsed = new URL(targetUrl);
    } catch (_) {
        return {
            ok: false,
            scheme: 'unknown',
            verdict: 'internal',
            host: '',
            hostname: '',
            error: 'Invalid or unsupported URL',
            summary: 'Unable to parse active page URL'
        };
    }

    if (parsed.protocol === 'file:') {
        return {
            ok: true,
            scheme: 'file',
            verdict: 'local-file',
            host: parsed.pathname || '',
            hostname: '',
            isPrivate: Boolean(isPrivate),
            summary: 'Local file loaded from disk (no TLS certificate)'
        };
    }

    if (parsed.protocol === 'http:') {
        return {
            ok: true,
            scheme: 'http',
            verdict: 'insecure-http',
            host: parsed.host,
            hostname: parsed.hostname,
            isPrivate: Boolean(isPrivate),
            summary: 'Unencrypted HTTP connection: traffic is not protected by TLS'
        };
    }

    if (parsed.protocol !== 'https:') {
        return {
            ok: true,
            scheme: parsed.protocol.replace(':', ''),
            verdict: 'internal',
            host: parsed.host || '',
            hostname: parsed.hostname || '',
            isPrivate: Boolean(isPrivate),
            summary: `Protocol ${parsed.protocol} does not use TLS`
        };
    }

    const hostname = parsed.hostname.trim().toLowerCase();
    const host = parsed.host.trim().toLowerCase();
    const port = parsed.port ? parseInt(parsed.port, 10) : 443;
    const isLocalHost = Boolean(checkLocalHost(hostname));
    const trustedList = getTrustedCerts() || [];
    const isTrustedException = trustedList.includes(host) || trustedList.includes(hostname);

    const cached = getCachedCertificateForSession(targetSession, hostname, port);
    if (cached && cached.certificate && !forceLive) {
        const parsedReport = parseCertificateDetails(cached.certificate, {
            host,
            hostname,
            source: cached.source || 'chromium-session',
            capturedAt: cached.capturedAt,
            validatedCertificate: cached.validatedCertificate,
            isIssuedByKnownRoot: cached.isIssuedByKnownRoot,
            verificationResult: cached.verificationResult || (extracted.errorDesc ? extracted.errorDesc : ''),
            errorCode: cached.errorCode,
            errorText: cached.errorText || extracted.errorDesc || '',
            allowedByPolicy: cached.allowedByPolicy,
            isLocalHost,
            isTrustedException
        });
        if (parsedReport) {
            parsedReport.isPrivate = Boolean(isPrivate);
            parsedReport.fromErrorPage = extracted.fromErrorPage;
            return parsedReport;
        }
    }

    // Never initiate an unsolicited live socket outside Chromium in Private Profile
    if (isPrivate && !forceLive) {
        return {
            ok: true,
            scheme: 'https',
            verdict: 'cache-miss-private',
            needsLiveVerification: true,
            host,
            hostname,
            isPrivate: true,
            isLocalHost,
            isTrustedException,
            fromErrorPage: extracted.fromErrorPage,
            summary: 'No active TLS handshake is cached for this Private Profile tab. Click Re-verify Live to inspect over the network.'
        };
    }

    const liveResult = await runProbe(hostname, port);
    if (!liveResult || !liveResult.ok || !liveResult.certificate) {
        return {
            ok: false,
            scheme: 'https',
            verdict: 'probe-failed',
            host,
            hostname,
            isPrivate: Boolean(isPrivate),
            isLocalHost,
            isTrustedException,
            fromErrorPage: extracted.fromErrorPage,
            error: (liveResult && liveResult.error) || 'Failed to retrieve TLS certificate',
            summary: `Live TLS verification failed: ${(liveResult && liveResult.error) || 'Connection failed'}`
        };
    }

    const liveReport = parseCertificateDetails(liveResult.certificate, {
        host,
        hostname,
        source: 'live-tls',
        capturedAt: Date.now(),
        validatedCertificate: liveResult.certificate,
        isIssuedByKnownRoot: liveResult.authorized ? true : undefined,
        verificationResult: liveResult.authorized ? 'OK' : (liveResult.authorizationError || 'CERT_UNTRUSTED'),
        errorText: liveResult.authorizationError || extracted.errorDesc || '',
        authorized: liveResult.authorized,
        authorizationError: liveResult.authorizationError,
        tlsProtocol: liveResult.protocol || '',
        tlsCipher: liveResult.cipher || '',
        isLocalHost,
        isTrustedException
    });
    if (liveReport) {
        liveReport.isPrivate = Boolean(isPrivate);
        liveReport.fromErrorPage = extracted.fromErrorPage;
        return liveReport;
    }

    return {
        ok: false,
        scheme: 'https',
        verdict: 'probe-failed',
        host,
        hostname,
        error: 'Unable to parse peer certificate',
        summary: 'Unable to parse peer certificate'
    };
}

module.exports = {
    MAX_CACHE_ENTRIES_PER_SESSION,
    attachSessionCertificateObserver,
    recordCertificateError,
    extractInspectableUrl,
    parseCertificateDetails,
    probeLiveTlsCertificate,
    inspectSiteCertificate,
    getCachedCertificateForSession,
    clearSessionCertificateCache
};
