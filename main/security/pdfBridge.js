// main/security/pdfBridge.js
// Capability token minting and canonical path validation for the built-in PDF viewer

const path = require('node:path');
const crypto = require('node:crypto');
const { isPdfExtension, validateLocalDocumentPath } = require('./localDocuments');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const PDF_VIEWER_PATH = path.join(ROOT_DIR, 'assets', 'pdfjs', 'viewer.html');
const PDF_VIEWER_PREFIX = 'file://' + PDF_VIEWER_PATH;

const activePdfTokens = new Map();
const PDF_TOKEN_TTL_MS = 30 * 60 * 1000;

function pruneExpiredPdfTokens() {
    const now = Date.now();
    for (const [tok, data] of activePdfTokens.entries()) {
        if (now - data.createdAt > PDF_TOKEN_TTL_MS) {
            activePdfTokens.delete(tok);
        }
    }
}

function mintPdfViewerUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return '';
    pruneExpiredPdfTokens();

    const token = crypto.randomUUID();
    activePdfTokens.set(token, {
        url: targetUrl,
        createdAt: Date.now()
    });

    return `file://${PDF_VIEWER_PATH}?file=${encodeURIComponent(targetUrl)}&token=${token}`;
}

function validatePdfAccess(token, targetUrl, senderUrl) {
    // 1. Origin verification: sender must be the vendored viewer
    if (!senderUrl || typeof senderUrl !== 'string' || !senderUrl.startsWith(PDF_VIEWER_PREFIX)) {
        throw new Error('Authorisation failure: PDF bridge is restricted to the built-in PDF viewer.');
    }

    // 2. Token verification: token must exist and match target URL
    if (!token || typeof token !== 'string' || !activePdfTokens.has(token)) {
        throw new Error('Authorisation failure: Missing or invalid PDF capability token.');
    }

    const tokenData = activePdfTokens.get(token);
    if (!tokenData || tokenData.url !== targetUrl) {
        throw new Error('Authorisation failure: Capability token does not match requested PDF target.');
    }

    // 3. Path verification: local files must have .pdf extension and pass canonical symlink checks
    if (targetUrl.startsWith('file://') || targetUrl.startsWith('/')) {
        let filePath = targetUrl;
        if (targetUrl.startsWith('file://')) {
            try {
                filePath = new URL(targetUrl).pathname;
            } catch (e) {
                filePath = targetUrl.replace(/^file:\/\//, '');
            }
        }
        filePath = decodeURIComponent(filePath);
        if (!isPdfExtension(filePath)) {
            throw new Error('Authorisation failure: Target local file must possess a .pdf extension.');
        }
        const val = validateLocalDocumentPath(targetUrl);
        if (!val.allowed) {
            throw new Error(`Authorisation failure: Target local PDF path rejected (${val.reason}).`);
        }
        return val.resolvedPath;
    }
    return null;
}

module.exports = {
    PDF_VIEWER_PREFIX,
    mintPdfViewerUrl,
    validatePdfAccess
};
