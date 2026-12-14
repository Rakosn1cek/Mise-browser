const path = require('node:path');
const fs = require('node:fs');
const { app, dialog, session, net } = require('electron');
const security = require('../../security');
const { isPrivateSession } = require('../sessionUtils');
const { readResponseBufferWithLimit } = require('./streamUtils');

const PDF_MAX_BYTES = 100 * 1024 * 1024;
const PDF_FETCH_TIMEOUT_MS = 30000;
const BASE64_PDF_PREFIX = 'data:application/pdf;base64,';

function registerPdfIpc(ipcMain, options = {}) {
    const resolveWindow = typeof options.resolveWindow === 'function' ? options.resolveWindow : () => null;
    const sendNotification = typeof options.sendNotification === 'function' ? options.sendNotification : () => {};
    const areNotificationsEnabled = typeof options.areNotificationsEnabled === 'function' ? options.areNotificationsEnabled : () => true;

    ipcMain.handle('read-pdf-data', async (event, payload) => {
        const { token, url: sourceUrl } = payload || {};
        if (!sourceUrl || typeof sourceUrl !== 'string') {
            throw new Error('Invalid PDF URL specified.');
        }

        const senderId = event.sender ? event.sender.id : null;
        const resolvedPdfPath = security.validatePdfAccess(token, sourceUrl, event.sender ? event.sender.getURL() : '', senderId);

        if (sourceUrl.startsWith('file://') || sourceUrl.startsWith('/')) {
            const safePath = resolvedPdfPath;
            if (!safePath) {
                throw new Error('Invalid local PDF path.');
            }
            let stat;
            try {
                stat = await fs.promises.stat(safePath);
            } catch (_) {
                throw new Error('Local PDF file not found.');
            }
            if (!stat.isFile()) {
                throw new Error('Local PDF path is not a regular file.');
            }
            if (stat.size > PDF_MAX_BYTES) {
                throw new Error('PDF payload exceeded maximum allowed size.');
            }
            return fs.promises.readFile(safePath);
        }

        if (sourceUrl.startsWith('http://') || sourceUrl.startsWith('https://')) {
            const callerSession = event.sender ? event.sender.session : session.defaultSession;
            const netFetch = (callerSession && callerSession.net && typeof callerSession.net.fetch === 'function')
                ? callerSession.net.fetch.bind(callerSession.net)
                : net.fetch;

            const fetchOpts = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
                ? { signal: AbortSignal.timeout(PDF_FETCH_TIMEOUT_MS) }
                : {};
            const response = await netFetch(sourceUrl, fetchOpts);
            if (!response.ok) {
                throw new Error(`Failed to fetch PDF: HTTP ${response.status} ${response.statusText}`);
            }
            return readResponseBufferWithLimit(response, PDF_MAX_BYTES, 'PDF payload');
        }

        if (sourceUrl.startsWith(BASE64_PDF_PREFIX)) {
            const base64Data = sourceUrl.slice(BASE64_PDF_PREFIX.length);
            if (Math.floor((base64Data.length * 3) / 4) > PDF_MAX_BYTES) {
                throw new Error('PDF payload exceeded maximum allowed size.');
            }
            const buf = Buffer.from(base64Data, 'base64');
            if (buf.byteLength > PDF_MAX_BYTES) {
                throw new Error('PDF payload exceeded maximum allowed size.');
            }
            return buf;
        }

        throw new Error('Unsupported protocol for PDF loading.');
    });

    ipcMain.handle('save-pdf-file', async (event, payload) => {
        try {
            const { token, options: saveOptions } = payload || {};
            const { url, suggestedName, data } = saveOptions || {};

            const senderId = event.sender ? event.sender.id : null;
            const resolvedPdfPath = security.validatePdfAccess(token, url, event.sender ? event.sender.getURL() : '', senderId);
            const callerSession = event.sender ? event.sender.session : session.defaultSession;
            const isPrivate = isPrivateSession(callerSession, session);

            let cleanName = path.basename(String(suggestedName || 'document.pdf')).replace(/[\0\/\\]/g, '_');
            if (!cleanName || cleanName === '.' || cleanName === '..') cleanName = 'document.pdf';
            if (!cleanName.toLowerCase().endsWith('.pdf')) cleanName += '.pdf';

            const defaultSavePath = path.join(app.getPath('downloads'), cleanName);
            const win = resolveWindow();

            const { canceled, filePath } = await dialog.showSaveDialog(win, {
                title: 'Save PDF Document',
                defaultPath: defaultSavePath,
                filters: [
                    { name: 'PDF Documents', extensions: ['pdf'] },
                    { name: 'All Files', extensions: ['*'] }
                ]
            });

            if (canceled || !filePath) {
                return { success: false, canceled: true };
            }

            if (data && (Buffer.isBuffer(data) || data instanceof Uint8Array || ArrayBuffer.isView(data))) {
                const buf = Buffer.from(data);
                if (buf.byteLength > PDF_MAX_BYTES) {
                    throw new Error('PDF payload exceeded maximum allowed size.');
                }
                await fs.promises.writeFile(filePath, buf);
            } else if (url && (url.startsWith('file://') || url.startsWith('/'))) {
                if (!resolvedPdfPath) {
                    throw new Error('Invalid local PDF path.');
                }
                const srcStat = await fs.promises.stat(resolvedPdfPath);
                if (!srcStat.isFile() || srcStat.size > PDF_MAX_BYTES) {
                    throw new Error('PDF payload exceeded maximum allowed size.');
                }
                await fs.promises.copyFile(resolvedPdfPath, filePath);
            } else if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
                const netFetch = (callerSession && callerSession.net && typeof callerSession.net.fetch === 'function')
                    ? callerSession.net.fetch.bind(callerSession.net)
                    : net.fetch;
                const fetchOpts = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
                    ? { signal: AbortSignal.timeout(PDF_FETCH_TIMEOUT_MS) }
                    : {};
                const resp = await netFetch(url, fetchOpts);
                if (!resp.ok) {
                    throw new Error(`Failed to fetch PDF: HTTP ${resp.status} ${resp.statusText}`);
                }
                const pdfBuf = await readResponseBufferWithLimit(resp, PDF_MAX_BYTES, 'PDF payload');
                await fs.promises.writeFile(filePath, pdfBuf);
            } else {
                throw new Error('No PDF payload or valid source URL provided.');
            }

            const stats = await fs.promises.stat(filePath);
            const record = {
                id: `dl_pdf_${Date.now()}`,
                filename: path.basename(filePath),
                totalBytes: stats.size,
                receivedBytes: stats.size,
                state: 'completed',
                savePath: filePath,
                url: isPrivate ? '' : (url || ''),
                isPrivate
            };

            if (win && !win.isDestroyed()) {
                win.webContents.send('download-done', record);
            }

            if (areNotificationsEnabled()) {
                sendNotification(
                    'PDF Saved',
                    isPrivate ? 'A PDF document was saved in Private mode.' : `${path.basename(filePath)} saved successfully.`
                );
            }

            return { success: true };
        } catch (err) {
            console.error('Failed to save PDF document:', err);
            return { success: false, error: 'Failed to save PDF document.' };
        }
    });
}

module.exports = {
    registerPdfIpc,
    PDF_MAX_BYTES,
    PDF_FETCH_TIMEOUT_MS
};
