// tests/private-profile-isolation-audit.test.js
// Regression tests for SEC-B2 & SEC-B3: symlink checks, PDF token TTL/binding, webview src, cert policy, and Private leaks

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

console.log('Running Mise SEC-B2 and SEC-B3 Private Profile isolation audit tests...');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-sec-b23-'));
const Module = require('node:module');
const origRequire = Module.prototype.require;
Module.prototype.require = function(id) {
    if (id === 'electron') {
        return {
            app: { getPath: () => tmpDir, on: () => {} },
            session: { fromPartition: () => ({}), defaultSession: {} },
            ipcMain: { handle: () => {}, on: () => {} },
            Menu: class { constructor() { this.items = []; } append(i) { this.items.push(i); } },
            MenuItem: class { constructor(o) { Object.assign(this, o); } },
            shell: { openExternal: async () => {}, openPath: async () => '' },
            clipboard: { writeText: () => {} }
        };
    }
    return origRequire.apply(this, arguments);
};

const localDocs = require('../main/security/localDocuments.js');
const pdfBridge = require('../main/security/pdfBridge.js');
const sessionHardening = require('../main/security/sessionHardening.js');
const certPolicy = require('../main/security/certificatePolicy.js');
const certInspector = require('../main/certificateInspector.js');
const requestHeaders = require('../main/security/requestHeaders.js');
const dohResolver = require('../main/dohResolver.js');
const config = require('../main/config.js');
const contextMenus = require('../main/contextMenus.js');

try {
    // 1. Symlink extension bypass blocked in localDocuments & pdfBridge
    const secretTarget = path.join(tmpDir, 'secrets.json');
    fs.writeFileSync(secretTarget, '{"token":"abc"}');
    const symlinkPdf = path.join(tmpDir, 'disguised.pdf');
    fs.symlinkSync(secretTarget, symlinkPdf);

    localDocs.setAllowLocalDocuments(false);
    assert.equal(localDocs.validateLocalDocumentPath(symlinkPdf).allowed, false, 'Symlink to .json disguised as .pdf must be rejected');
    assert.equal(localDocs.isAllowedLocalDocumentUrl('file://' + symlinkPdf), false, 'isAllowedLocalDocumentUrl must reject disguised symlink');

    const viewerUrl = pdfBridge.mintPdfViewerUrl('file://' + symlinkPdf);
    const mintedToken = new URL(viewerUrl).searchParams.get('token');
    assert.throws(
        () => pdfBridge.validatePdfAccess(mintedToken, 'file://' + symlinkPdf, pdfBridge.PDF_VIEWER_PREFIX + '?file=x', 101),
        /rejected/
    );

    // 2. PDF token senderId binding
    const realPdf = path.join(tmpDir, 'legit.pdf');
    fs.writeFileSync(realPdf, '%PDF-1.4');
    const legitViewer = pdfBridge.mintPdfViewerUrl('file://' + realPdf);
    const legitTok = new URL(legitViewer).searchParams.get('token');
    assert.equal(pdfBridge.validatePdfAccess(legitTok, 'file://' + realPdf, pdfBridge.PDF_VIEWER_PREFIX, 77), fs.realpathSync(realPdf));
    assert.throws(
        () => pdfBridge.validatePdfAccess(legitTok, 'file://' + realPdf, pdfBridge.PDF_VIEWER_PREFIX, 88),
        /sender mismatch/
    );
    console.log('✓ Symlink extension checks and PDF token senderId binding verified');

    // 3. prepareWebviewAttach rejects arbitrary file:// src
    const badAttach = sessionHardening.prepareWebviewAttach({ partition: 'persist:default' }, { src: 'file:///etc/passwd' }, {});
    assert.equal(badAttach.allowed, false, 'prepareWebviewAttach must reject file:///etc/passwd');

    // 4. certificatePolicy fails closed on subframe with empty topLevelUrl
    certPolicy.setAllowLocalCertificates(true);
    certPolicy.setTrustedCertificates(['self-signed.example']);
    assert.equal(certPolicy.isCertificateAllowed('https://192.168.1.50/', { isMainFrame: false, topLevelUrl: '' }), false, 'Detached subframe local cert must fail closed');
    assert.equal(certPolicy.isCertificateAllowed('https://self-signed.example/', { isMainFrame: false, topLevelUrl: '' }), false, 'Detached subframe trusted cert must fail closed');

    // 5. certificateInspector separates cache entries by port
    const mockSess = {};
    let verifyProc = null;
    mockSess.setCertificateVerifyProc = (fn) => { verifyProc = fn; };
    certInspector.attachSessionCertificateObserver(mockSess);
    verifyProc({ hostname: 'example.com', port: 443, errorCode: 0, verificationResult: 'net::OK' }, () => {});
    verifyProc({ hostname: 'example.com', port: 8443, errorCode: -202, verificationResult: 'CERT_AUTHORITY_INVALID' }, () => {});
    assert.equal(certInspector.getCachedCertificateForSession(mockSess, 'example.com', 443).errorCode, 0);
    assert.equal(certInspector.getCachedCertificateForSession(mockSess, 'example.com', 8443).errorCode, -202);
    console.log('✓ Webview initial file:// guard, subframe cert fail-closed, and port-keyed cert cache verified');

    // 6. extractWrappedMediaUrl requires raster extension, blocks private hosts & downgrades
    assert.equal(requestHeaders.extractWrappedMediaUrl('https://example.com/media?url=' + encodeURIComponent('https://evil.com/phish.html?f=png')), null);
    assert.equal(requestHeaders.extractWrappedMediaUrl('https://example.com/media?url=' + encodeURIComponent('https://127.0.0.1/img.png')), null);
    assert.equal(requestHeaders.extractWrappedMediaUrl('https://example.com/media?url=' + encodeURIComponent('http://cdn.example.com/img.png')), null);

    // 7. DoH & Config validation
    assert.equal(dohResolver.isValidDoHUrl('https://user:pass@dns.example/dns-query'), false);
    assert.equal(dohResolver.isValidDoHUrl('https://a.com/q https://b.com/q'), false);
    const badPatch = config.validateConfigPatch({
        trusted_domains: ['good.com', 'evil.com\n@@||*'],
        doh_custom_url: 'https://a.com/q https://b.com/q',
        custom_search_aliases: JSON.parse('{"__proto__":"https://example.com/?q=%s"}')
    });
    assert.equal(badPatch.rejected.includes('trusted_domains'), true);
    assert.equal(badPatch.rejected.includes('doh_custom_url'), true);
    assert.equal(badPatch.rejected.includes('custom_search_aliases'), true);

    // 8. Private Profile context menu omits Translate Selection, Save to Notes, and Play in mpv, and tags PRIVATE_PARTITION
    const sent = [];
    const privWc = {
        session: { isPersistent: () => false, storagePath: null },
        getURL: () => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        getTitle: () => 'Private Video'
    };
    const privMenu = contextMenus.buildWebviewContextMenu(
        { selectionText: 'secret text', linkURL: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        privWc,
        {
            getMainWindow: () => ({ webContents: { send: (...a) => sent.push(a) } }),
            loadConfig: () => ({ translation_enabled: true, media_offload_enabled: true, switch_to_link_tab: true })
        }
    );
    const labels = privMenu.items.map(i => i.label).filter(Boolean);
    assert.equal(labels.includes('Translate Selection'), false, 'Translate Selection must be omitted in Private mode');
    assert.equal(labels.includes('Save to Notes'), false, 'Save to Notes must be omitted in Private mode');
    assert.equal(labels.includes('Play Link in mpv'), false, 'Play Link in mpv must be omitted in Private mode');
    assert.equal(labels.includes('Play Page in mpv'), false, 'Play Page in mpv must be omitted in Private mode');
    privMenu.items.find(i => i.label === 'Open Link in New Tab').click();
    assert.equal(sent[0][3], 'MisePrivateProfile', 'Private Open Link in New Tab must forward MisePrivateProfile');

    console.log('✓ Wrapped media, DoH/config validation, and Private Profile context-menu isolation verified');
    console.log('All SEC-B2 and SEC-B3 Private Profile isolation tests passed!');
} finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
}
