// engine/scripts/deobfuscator.js
// Bounded recursive static deobfuscation pipeline (zero code execution)

'use strict';

const crypto = require('node:crypto');

const MAX_DEPTH = 4;
const MAX_LAYER_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;

function sha256Hex(str) {
    return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function isPlausibleText(str) {
    if (typeof str !== 'string' || str.length < 4) return false;
    if (str.includes('\uFFFD')) return false;
    let asciiPrintable = 0;
    let nonAsciiValid = 0;
    const len = Math.min(str.length, 4096);
    for (let i = 0; i < len; i += 1) {
        const code = str.charCodeAt(i);
        if (code === 0) return false;
        if ((code < 0x20 && code !== 0x09 && code !== 0x0A && code !== 0x0D) || (code >= 0x7F && code <= 0x9F)) {
            return false;
        }
        if ((code >= 0x20 && code <= 0x7E) || code === 0x09 || code === 0x0A || code === 0x0D) {
            asciiPrintable += 1;
        } else if (code >= 0xA0) {
            nonAsciiValid += 1;
        }
    }
    return ((asciiPrintable + nonAsciiValid) / len) >= 0.90 && (asciiPrintable / len) >= 0.75;
}

function lineNumberAt(text, index) {
    let line = 1;
    for (let i = 0; i < index; i += 1) {
        if (text.charCodeAt(i) === 0x0A) line += 1;
    }
    return line;
}

function looksLikePathOrUrl(token, text, matchIndex) {
    if (token.startsWith('/')) return true;
    if (matchIndex > 0) {
        const prev = text[matchIndex - 1];
        if (prev === '/' || prev === '.' || prev === '-' || prev === '_') return true;
        if (matchIndex >= 3 && text.slice(matchIndex - 3, matchIndex) === '://') return true;
    }
    if (token.includes('/') && !token.includes('+') && !token.endsWith('=')) {
        const slashCount = (token.match(/\//g) || []).length;
        if (slashCount >= 2 && /(?:^|\/)[a-z][a-z0-9]{1,}\/[a-z][a-z0-9]{1,}/.test(token)) {
            return true;
        }
    }
    return false;
}

function decodeBase64(raw, utf16le = false) {
    if (typeof raw !== 'string') return null;
    const clean = raw.trim().replace(/-/g, '+').replace(/_/g, '/');
    if (clean.length < 8 || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
    try {
        const buf = Buffer.from(clean, 'base64');
        if (buf.length < 4 || buf.length > MAX_LAYER_BYTES) return null;
        const decoded = buf.toString(utf16le ? 'utf16le' : 'utf8');
        return isPlausibleText(decoded) ? decoded : null;
    } catch (_) {
        return null;
    }
}

function decodeHexString(raw) {
    if (typeof raw !== 'string') return null;
    const clean = raw.trim();
    if (clean.length < 16 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
    try {
        const buf = Buffer.from(clean, 'hex');
        if (buf.length < 4 || buf.length > MAX_LAYER_BYTES) return null;
        const decoded = buf.toString('utf8');
        return isPlausibleText(decoded) ? decoded : null;
    } catch (_) {
        return null;
    }
}

function decodeHexEscapes(str) {
    const matches = str.match(/\\x[0-9a-fA-F]{2}/g);
    if (!matches || matches.length < 4) return null;
    const decoded = str.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    return isPlausibleText(decoded) ? decoded : null;
}

function decodeOctalEscapes(str) {
    const matches = str.match(/\\[0-7]{3}/g);
    if (!matches || matches.length < 4) return null;
    const decoded = str.replace(/\\([0-7]{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
    return isPlausibleText(decoded) ? decoded : null;
}

function extractCandidates(text, hints) {
    const candidates = [];

    if (Array.isArray(hints)) {
        for (let i = 0; i < hints.length; i += 1) {
            const h = hints[i];
            if (!h || typeof h.raw !== 'string') continue;
            if (h.method === 'fromCharCode' || h.method === 'applescript-shell' || h.method === 'plain-text') {
                if (isPlausibleText(h.raw)) {
                    candidates.push({ method: h.method, decoded: h.raw, line: h.line || 1 });
                }
            } else if (h.method === 'utf16le-base64') {
                const decoded = decodeBase64(h.raw, true) || decodeBase64(h.raw, false);
                if (decoded) candidates.push({ method: 'utf16le-base64', decoded, line: h.line || 1 });
            } else if (h.method === 'base64') {
                const decoded = decodeBase64(h.raw, false);
                if (decoded) candidates.push({ method: 'base64', decoded, line: h.line || 1 });
            } else if (h.method === 'hex') {
                const decoded = decodeHexString(h.raw);
                if (decoded) candidates.push({ method: 'hex', decoded, line: h.line || 1 });
            }
        }
    }

    // Scan text for embedded base64 blobs
    const b64Re = /[A-Za-z0-9+/]{24,}={0,2}/g;
    let m;
    let count = 0;
    while ((m = b64Re.exec(text)) !== null && count < 32) {
        if (looksLikePathOrUrl(m[0], text, m.index)) continue;
        count += 1;
        const decoded = decodeBase64(m[0], false);
        if (decoded) {
            candidates.push({ method: 'base64', decoded, line: lineNumberAt(text, m.index) });
        }
    }

    // Scan text for embedded pure hex blobs
    const hexRe = /[0-9a-fA-F]{32,}/g;
    count = 0;
    while ((m = hexRe.exec(text)) !== null && count < 32) {
        count += 1;
        const decoded = decodeHexString(m[0]);
        if (decoded) {
            candidates.push({ method: 'hex', decoded, line: lineNumberAt(text, m.index) });
        }
    }

    // Scan for \xNN or \NNN escape sequences
    if (text.includes('\\x')) {
        const decoded = decodeHexEscapes(text);
        if (decoded && decoded !== text) {
            candidates.push({ method: 'hex-escapes', decoded, line: 1 });
        }
    }
    if (/\\[0-7]{3}/.test(text)) {
        const decoded = decodeOctalEscapes(text);
        if (decoded && decoded !== text) {
            candidates.push({ method: 'octal-escapes', decoded, line: 1 });
        }
    }

    return candidates;
}

function deobfuscateLayers(text, hints = [], { maxDepth = MAX_DEPTH } = {}) {
    if (typeof text !== 'string' || !text) {
        return { layers: [], truncated: false };
    }

    const effectiveMaxDepth = Math.min(Math.max(1, maxDepth), MAX_DEPTH);
    const seen = new Set([sha256Hex(text)]);
    const layers = [];
    const queue = [{ content: text, depth: 0, hints, parentIndex: null, line: 1 }];
    let totalBytes = 0;
    let truncated = false;

    while (queue.length > 0) {
        const current = queue.shift();
        if (current.depth >= effectiveMaxDepth) {
            continue;
        }

        const candidates = extractCandidates(current.content, current.hints);
        for (let i = 0; i < candidates.length; i += 1) {
            const cand = candidates[i];
            const byteLen = Buffer.byteLength(cand.decoded, 'utf8');
            if (byteLen > MAX_LAYER_BYTES || totalBytes + byteLen > MAX_TOTAL_BYTES) {
                truncated = true;
                continue;
            }
            const digest = sha256Hex(cand.decoded);
            if (seen.has(digest)) continue;
            seen.add(digest);

            totalBytes += byteLen;
            const nextDepth = current.depth + 1;
            const layerIdx = layers.length;
            const layerLine = current.depth === 0 ? (cand.line || 1) : current.line;
            layers.push({
                depth: nextDepth,
                method: cand.method,
                line: layerLine,
                parentIndex: current.parentIndex,
                text: cand.decoded
            });

            if (nextDepth < effectiveMaxDepth) {
                queue.push({
                    content: cand.decoded,
                    depth: nextDepth,
                    hints: [],
                    parentIndex: layerIdx,
                    line: layerLine
                });
            } else {
                truncated = true;
            }
        }
    }

    return { layers, truncated };
}

module.exports = {
    MAX_DEPTH,
    MAX_LAYER_BYTES,
    MAX_TOTAL_BYTES,
    deobfuscateLayers,
    decodeBase64,
    decodeHexString
};
