// tests/certificate-inspector.test.js
// Regression tests for Site Certificate Verification & TLS Inspector subsystem

const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');
const vm = require('node:vm');

const {
    MAX_CACHE_ENTRIES_PER_SESSION,
    attachSessionCertificateObserver,
    recordCertificateError,
    extractInspectableUrl,
    parseCertificateDetails,
    probeLiveTlsCertificate,
    inspectSiteCertificate,
    getCachedCertificateForSession,
    clearSessionCertificateCache
} = require('../main/certificateInspector');
const { GUEST_CHANNELS } = require('../main/ipcGuard');
const keybinds = require('../keybinds');
const { escapeHtml } = require('../modules/utils.js');

const SAMPLE_PEM = [
    '-----BEGIN CERTIFICATE-----',
    'MIICATCCAaegAwIBAgIUQ6r2k7kZH0cWJWV1ZA5ySlT62eowCgYIKoZIzj0EAwIw',
    'TzELMAkGA1UEBhMCR0IxFjAUBgNVBAoMDU1pc2UgVGVzdCBPcmcxETAPBgNVBAsM',
    'CFNlY3VyaXR5MRUwEwYDVQQDDAxleGFtcGxlLnRlc3QwHhcNMjYxMTI4MDk1NjIw',
    'WhcNMjcxMTI4MDk1NjIwWjBPMQswCQYDVQQGEwJHQjEWMBQGA1UECgwNTWlzZSBU',
    'ZXN0IE9yZzERMA8GA1UECwwIU2VjdXJpdHkxFTATBgNVBAMMDGV4YW1wbGUudGVz',
    'dDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABCV5AJRduqo3hqbQ1UoeUwh1xkDE',
    'nhDG1WHmwiMtntjp81e4fJT5aTeO7Vs0mMCB6P/Cf1ntmO/X/FdOBs1wNtajYTBf',
    'MB0GA1UdDgQWBBQSMhL6jIvqZaVmMy4PwLF1RpbiNzAPBgNVHRMBAf8EBTADAQH/',
    'MC0GA1UdEQQmMCSCDGV4YW1wbGUudGVzdIIOKi5leGFtcGxlLnRlc3SHBH8AAAEw',
    'CgYIKoZIzj0EAwIDSAAwRQIgQQJ6HtYMjtCfUXxhQx/kmzIAMop3ti7JuFqsnOgT',
    'XToCIQCYf/gaawT3XH3mU+KYR8J01vycxv/CV+T+cxJWk5VGJA==',
    '-----END CERTIFICATE-----'
].join('\n');

console.log('Running Mise Site Certificate Inspector regression tests...');

(async () => {
    // 1. Passive Chromium observer delegates unconditionally via callback(-3) and isolates sessions
    {
        let registeredProc = null;
        const normalSession = {
            setCertificateVerifyProc(proc) {
                registeredProc = proc;
            }
        };
        const privateSession = {
            setCertificateVerifyProc() {}
        };

        assert.equal(attachSessionCertificateObserver(normalSession), true);
        assert.equal(attachSessionCertificateObserver(normalSession), false, 'Observer must attach only once per session');
        assert.equal(typeof registeredProc, 'function');

        let verifyCode = null;
        registeredProc({
            hostname: 'Example.ORG',
            certificate: { data: SAMPLE_PEM },
            validatedCertificate: { data: SAMPLE_PEM },
            isIssuedByKnownRoot: true,
            verificationResult: 'net::OK',
            errorCode: 0
        }, (code) => {
            verifyCode = code;
        });

        assert.equal(verifyCode, -3, 'Passive observer must always delegate trust decisions back to Chromium (-3)');
        const cachedOk = getCachedCertificateForSession(normalSession, 'example.org');
        assert.ok(cachedOk, 'Normal session should cache observed certificate');
        const netOkReport = parseCertificateDetails(cachedOk.certificate, {
            host: 'example.org',
            hostname: 'example.org',
            isIssuedByKnownRoot: cachedOk.isIssuedByKnownRoot,
            verificationResult: cachedOk.verificationResult,
            errorCode: cachedOk.errorCode
        });
        assert.equal(netOkReport.verdict, 'verified', 'Chromium net::OK verification result must resolve to verified');
        assert.equal(getCachedCertificateForSession(privateSession, 'example.org'), null, 'Private session must remain isolated');

        // Verify callback(-3) is still invoked even if request is malformed
        let malformedCode = null;
        registeredProc(null, (code) => { malformedCode = code; });
        assert.equal(malformedCode, -3, 'Malformed verify request must still invoke callback(-3)');

        clearSessionCertificateCache(normalSession);
        console.log('✓ Passive Chromium observer delegates (-3) and preserves session isolation');
    }

    // 2. Bounded LRU cache eviction at MAX_CACHE_ENTRIES_PER_SESSION
    {
        let proc = null;
        const sess = { setCertificateVerifyProc(fn) { proc = fn; } };
        attachSessionCertificateObserver(sess);

        for (let i = 0; i < MAX_CACHE_ENTRIES_PER_SESSION + 15; i++) {
            proc({
                hostname: `host-${i}.test`,
                certificate: { data: SAMPLE_PEM },
                isIssuedByKnownRoot: true,
                verificationResult: 'OK'
            }, () => {});
        }

        assert.equal(getCachedCertificateForSession(sess, 'host-0.test'), null, 'Oldest cache entry must be evicted past 128-host cap');
        assert.ok(getCachedCertificateForSession(sess, `host-${MAX_CACHE_ENTRIES_PER_SESSION + 14}.test`), 'Newest cache entry must remain cached');
        clearSessionCertificateCache(sess);
        console.log('✓ Per-session LRU cache cap (128 hosts) verified');
    }

    // 3. X.509 PEM parsing, SANs, public key metadata, and chain construction
    {
        const report = parseCertificateDetails({
            data: SAMPLE_PEM,
            issuerCert: { data: SAMPLE_PEM }
        }, {
            host: 'example.test',
            hostname: 'example.test',
            isIssuedByKnownRoot: true,
            verificationResult: 'OK',
            source: 'chromium-session'
        });

        assert.ok(report);
        assert.equal(report.verdict, 'verified');
        assert.equal(report.subject.commonName, 'example.test');
        assert.equal(report.subject.organization, 'Mise Test Org');
        assert.equal(report.subject.organizationalUnit, 'Security');
        assert.equal(report.issuer.commonName, 'example.test');
        assert.equal(report.crypto.publicKeyAlgorithm, 'ECDSA');
        assert.equal(report.crypto.keySize, 'P-256');
        assert.ok(report.crypto.fingerprint256.length > 20, 'SHA-256 fingerprint must be extracted');
        assert.ok(report.subjectAltNames.some(s => s.includes('example.test')), 'SANs must include example.test');
        assert.ok(report.chain.length >= 1 && report.chain[0].role === 'Leaf', 'Chain must start with Leaf');
        console.log('✓ X.509 PEM parsing, cryptography details, SANs, and chain verified');
    }

    // 4. Error interstitial unwrapping, non-HTTPS fast paths, and Private Profile cache-miss policy
    {
        const unwrapped = extractInspectableUrl('file:///app/assets/error.html?url=https%3A%2F%2Fself-signed.badssl.com%2F&code=-202&desc=CERT_AUTHORITY_INVALID');
        assert.equal(unwrapped.fromErrorPage, true);
        assert.equal(unwrapped.url, 'https://self-signed.badssl.com/');
        assert.equal(unwrapped.errorDesc, 'CERT_AUTHORITY_INVALID');

        const httpRes = await inspectSiteCertificate({ url: 'http://example.com' });
        assert.equal(httpRes.verdict, 'insecure-http');

        const fileRes = await inspectSiteCertificate({ url: 'file:///home/user/doc.pdf' });
        assert.equal(fileRes.verdict, 'local-file');

        const blankRes = await inspectSiteCertificate({ url: 'about:blank' });
        assert.equal(blankRes.verdict, 'internal');

        let probeCalled = false;
        const privMiss = await inspectSiteCertificate({
            url: 'https://private-cached.example',
            isPrivate: true,
            forceLive: false,
            session: {}
        }, {
            probeLiveTlsCertificate: async () => {
                probeCalled = true;
                return { ok: true };
            }
        });
        assert.equal(probeCalled, false, 'Private Profile cache miss must not initiate an unsolicited live TLS socket');
        assert.equal(privMiss.verdict, 'cache-miss-private');
        assert.equal(privMiss.needsLiveVerification, true);

        const privForced = await inspectSiteCertificate({
            url: 'https://private-cached.example',
            isPrivate: true,
            forceLive: true,
            session: {}
        }, {
            probeLiveTlsCertificate: async () => ({
                ok: true,
                certificate: { data: SAMPLE_PEM },
                protocol: 'TLSv1.3',
                cipher: 'TLS_AES_256_GCM_SHA384',
                authorized: true,
                authorizationError: ''
            })
        });
        assert.equal(privForced.source, 'live-tls');
        assert.equal(privForced.tlsProtocol, 'TLSv1.3');
        assert.equal(privForced.tlsCipher, 'TLS_AES_256_GCM_SHA384');

        // Error capture path
        const errSess = {};
        assert.equal(recordCertificateError(errSess, 'https://self-signed.badssl.com/', 'CERT_AUTHORITY_INVALID', { data: SAMPLE_PEM }, false), true);
        const errReport = await inspectSiteCertificate({
            url: 'file:///app/assets/error.html?url=https%3A%2F%2Fself-signed.badssl.com%2F&code=-202&desc=CERT_AUTHORITY_INVALID',
            session: errSess
        });
        assert.equal(errReport.verdict, 'untrusted');
        assert.equal(errReport.fromErrorPage, true);

        console.log('✓ Non-HTTPS fast paths, error interstitial capture, and Private Profile probe policy verified');
    }

    // 5. XSS escaping in certificateModal.js rendering
    {
        const mockElements = {
            CertModalVerdict: { className: '' },
            CertModalVerdictIcon: { className: '' },
            CertModalVerdictTitle: { textContent: '' },
            CertModalVerdictSubtitle: { textContent: '' },
            CertModalSourceBadge: { textContent: '', style: {} },
            CertModalTlsMeta: { innerHTML: '', style: {} },
            CertModalBody: { innerHTML: '' },
            CertModalReverifyBtn: { style: {} },
            CertModalCopyShaBtn: { style: {} },
            CertModalCopyPemBtn: { style: {} },
            CertModalRevokeBtn: { style: {} }
        };
        const modalCtx = {
            document: { getElementById: (id) => mockElements[id] || null },
            escapeHtml,
            state: {},
            focusActiveWebview() {},
            getWorkspacePartition: () => 'persist:default',
            showNotificationToast() {},
            extractOriginalUrl: (u) => u,
            setTargetUrl() {},
            updateSecurityStatus() {},
            updateSecurityBadgeActiveState() {},
            mountOverlaySync: () => null,
            ensureOverlayMounted: async () => null
        };
        vm.createContext(modalCtx);
        const modalSrc = fs.readFileSync(path.join(__dirname, '../modules/overlays/certificateModal.js'), 'utf8')
            .replace(/^import .*$/gm, '')
            .replace(/export /g, '');
        vm.runInContext(modalSrc, modalCtx);

        modalCtx.renderCertificateReport({
            ok: true,
            scheme: 'https',
            host: 'evil.test',
            verdict: 'verified',
            summary: 'Test',
            source: 'chromium-session',
            subject: { commonName: '<img src=x onerror=alert(1)>', organization: '<script>evil()</script>', organizationalUnit: '' },
            issuer: { commonName: '<b>CA</b>', organization: 'Org' },
            subjectAltNames: ['DNS:<svg onload=alert(1)>'],
            validity: { validFrom: '2026-01-01', validTo: '2027-01-01', daysRemaining: 100, isExpired: false },
            crypto: { publicKeyAlgorithm: 'RSA', keySize: '2048-bit', serialNumber: '01', fingerprint256: 'AA:BB' },
            chain: [{ role: 'Leaf', subjectName: '<img src=x>', issuerName: 'CA', fingerprint256: 'AA:BB' }]
        });

        assert.doesNotMatch(mockElements.CertModalBody.innerHTML, /<img|<script|<svg|<b>/i, 'Modal renderer must escape all X.509 strings');
        assert.match(mockElements.CertModalBody.innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);
        console.log('✓ Modal XSS escaping for crafted X.509 fields verified');
    }

    // 6. Host-only IPC guard, keybind registration, StatusBarSecurity attributes, WideAddressBar untouched, and line budgets
    {
        assert.equal(GUEST_CHANNELS.includes('inspect-site-certificate'), false, 'inspect-site-certificate must stay host-only');
        assert.equal(GUEST_CHANNELS.includes('revoke-certificate-host'), false, 'revoke-certificate-host must stay host-only');

        assert.equal(keybinds.DEFAULT_KEYBINDS['inspect-site-certificate'], 'Ctrl+Shift+K');
        assert.ok(keybinds.ACTION_METADATA['inspect-site-certificate']);

        const prefsHtml = fs.readFileSync(path.join(__dirname, '../templates/preferences.html'), 'utf8');
        assert.ok(prefsHtml.includes('data-action="inspect-site-certificate"'), 'Preferences [Help & Shortcut Reference] must include inspect-site-certificate');
        assert.ok(prefsHtml.includes('Ctrl + Shift + K'), 'Preferences [Help & Shortcut Reference] must display Ctrl + Shift + K');

        const indexHtml = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
        assert.match(indexHtml, /id="StatusBarSecurity"[^>]*role="button"[^>]*aria-haspopup="dialog"/);
        assert.equal(indexHtml.includes('AddressBarCertBtn'), false, 'WideAddressBar must remain uncluttered');

        const mainLines = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8').trimEnd().split('\n').length;
        const rendererLines = fs.readFileSync(path.join(__dirname, '../renderer.js'), 'utf8').trimEnd().split('\n').length;
        const indexLines = indexHtml.trimEnd().split('\n').length;
        assert(mainLines <= 550, `main.js must stay <= 550 lines (${mainLines})`);
        assert(rendererLines <= 250, `renderer.js must stay <= 250 lines (${rendererLines})`);
        assert(indexLines <= 260, `index.html must stay <= 260 lines (${indexLines})`);

        console.log('✓ Host-only IPC guard, Ctrl+Shift+K keybind, UI invariants, and line budgets verified');
    }

    // 7. Live TLS probe enforces strict certificate validation (rejectUnauthorized: true)
    {
        const origConnect = tls.connect;
        let capturedOpts = null;
        tls.connect = (opts) => {
            capturedOpts = opts;
            const fakeSocket = new EventEmitter();
            fakeSocket.setTimeout = () => {};
            fakeSocket.destroy = () => {};
            queueMicrotask(() => {
                fakeSocket.emit('error', Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }));
            });
            return fakeSocket;
        };

        try {
            const probeFail = await probeLiveTlsCertificate('example.test', 443);
            assert.equal(capturedOpts.rejectUnauthorized, true, 'Live TLS probe must enforce rejectUnauthorized: true');
            assert.equal(capturedOpts.servername, 'example.test');
            assert.equal(probeFail.ok, false);
            assert.match(probeFail.error, /self-signed certificate/);
        } finally {
            tls.connect = origConnect;
        }

        const badHost = await probeLiveTlsCertificate('invalid host', 443);
        assert.equal(badHost.ok, false);
        console.log('✓ Live TLS probe strict certificate validation verified');
    }

    console.log('All Mise Site Certificate Inspector regression tests passed successfully!');
})();
