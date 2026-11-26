// main/userContent/tokens.js
// Ephemeral GM_* capability token lifecycle, sender binding, and origin verification

const crypto = require('node:crypto');
const { session } = require('electron');
const { isPrivateSession } = require('../sessionUtils');
const { sanitizeScriptId } = require('./scriptStorage');

const activeTokens = new Map();
const TOKEN_IDLE_MS = 6 * 60 * 60 * 1000;
const MAX_TOKENS = 2000;
const wiredSenders = new WeakSet();

function generateScriptToken(scriptId, pageHostname = '', connects = [], grants = [], pageOrigin = undefined) {
    const now = Date.now();
    for (const [tok, data] of activeTokens.entries()) {
        const lastUsed = data.lastUsedAt || data.createdAt || 0;
        if (now - lastUsed > TOKEN_IDLE_MS) {
            activeTokens.delete(tok);
        }
    }

    if (activeTokens.size > MAX_TOKENS) {
        for (const tok of activeTokens.keys()) {
            activeTokens.delete(tok);
            if (activeTokens.size <= 1500) {
                break;
            }
        }
    }

    const token = crypto.randomUUID();
    activeTokens.set(token, {
        token,
        scriptId: sanitizeScriptId(scriptId),
        pageHostname: String(pageHostname || '').toLowerCase(),
        pageOrigin: pageOrigin !== undefined ? String(pageOrigin) : undefined,
        connects: Array.isArray(connects) ? connects.map(c => String(c).trim()).filter(Boolean) : [],
        grants: Array.isArray(grants) ? grants.map(g => String(g).trim()).filter(Boolean) : [],
        createdAt: now,
        lastUsedAt: now,
        boundSenderId: null
    });

    if (activeTokens.size > MAX_TOKENS) {
        for (const tok of activeTokens.keys()) {
            activeTokens.delete(tok);
            if (activeTokens.size <= 1500) {
                break;
            }
        }
    }

    return token;
}

function revokeTokensForSender(senderId) {
    if (senderId === undefined || senderId === null) return;
    for (const [tok, data] of activeTokens.entries()) {
        if (data && data.boundSenderId === senderId) {
            activeTokens.delete(tok);
        }
    }
}

function validateTokenSender(tokenData, event) {
    if (!tokenData) {
        throw new Error('Unauthorized: Invalid or expired GM token');
    }
    const now = Date.now();
    if (tokenData.lastUsedAt && (now - tokenData.lastUsedAt > TOKEN_IDLE_MS)) {
        if (tokenData.token) {
            activeTokens.delete(tokenData.token);
        } else {
            for (const [tok, data] of activeTokens.entries()) {
                if (data === tokenData) {
                    activeTokens.delete(tok);
                    break;
                }
            }
        }
        throw new Error('Unauthorized: Invalid or expired GM token');
    }

    if (!event || !event.sender) {
        throw new Error('Authorisation failure: Unable to verify GM token sender');
    }

    try {
        if (isPrivateSession(event.sender.session, session)) {
            throw new Error('Authorisation failure: Userscripts are disabled in Private profile');
        }
    } catch (err) {
        if (err && err.message && err.message.includes('Authorisation failure')) throw err;
    }

    if (event.senderFrame === null) {
        throw new Error('Authorisation failure: Sender frame mismatch');
    }

    if (event.sender.mainFrame !== undefined && event.sender.mainFrame !== null) {
        if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
            throw new Error('Authorisation failure: Sender frame mismatch');
        }
    } else if (event.senderFrame !== undefined) {
        if (event.senderFrame !== event.sender.mainFrame) {
            throw new Error('Authorisation failure: Sender frame mismatch');
        }
    }

    let senderUrl = '';
    let senderHost = '';
    let senderProtocol = '';
    let senderOrigin = '';
    try {
        senderUrl = typeof event.sender.getURL === 'function' ? event.sender.getURL() : '';
        if (senderUrl) {
            const parsed = new URL(senderUrl);
            senderHost = parsed.hostname.toLowerCase();
            senderProtocol = parsed.protocol.toLowerCase();
            senderOrigin = parsed.origin;
        }
    } catch (e) {}

    if (typeof tokenData.pageOrigin === 'string') {
        if (tokenData.pageOrigin === 'null') {
            if (senderProtocol !== 'file:') {
                throw new Error('Authorisation failure: Origin mismatch for GM token');
            }
        } else {
            if (senderOrigin !== tokenData.pageOrigin) {
                throw new Error('Authorisation failure: Origin mismatch for GM token');
            }
        }
    } else {
        const expectedHost = tokenData.pageHostname || '';
        if (!expectedHost) {
            if (senderProtocol !== 'file:' || senderHost !== '') {
                throw new Error('Authorisation failure: Origin mismatch for GM token');
            }
        } else {
            if (senderHost !== expectedHost && !senderHost.endsWith('.' + expectedHost)) {
                throw new Error('Authorisation failure: Origin mismatch for GM token');
            }
        }
    }

    if (tokenData.boundSenderId === null || tokenData.boundSenderId === undefined) {
        tokenData.boundSenderId = event.sender.id;
    } else if (tokenData.boundSenderId !== event.sender.id) {
        throw new Error('Authorisation failure: token bound to another webContents');
    }

    if (event.sender && typeof event.sender === 'object') {
        if (!wiredSenders.has(event.sender)) {
            wiredSenders.add(event.sender);
            if (typeof event.sender.on === 'function') {
                event.sender.on('did-navigate', () => {
                    revokeTokensForSender(event.sender.id);
                });
            }
            if (typeof event.sender.once === 'function') {
                event.sender.once('destroyed', () => {
                    revokeTokensForSender(event.sender.id);
                });
            }
        }
    }

    tokenData.lastUsedAt = Date.now();
}

module.exports = {
    activeTokens,
    TOKEN_IDLE_MS,
    MAX_TOKENS,
    wiredSenders,
    generateScriptToken,
    revokeTokensForSender,
    validateTokenSender
};
