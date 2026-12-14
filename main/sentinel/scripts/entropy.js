// engine/scripts/entropy.js
// UTF-8 byte Shannon entropy calculation and high-entropy line scanner

'use strict';

const SHARED_COUNTS = new Uint32Array(256);

function shannonEntropy(bytesOrStr) {
    const buf = (bytesOrStr instanceof Uint8Array)
        ? bytesOrStr
        : Buffer.from(String(bytesOrStr || ''), 'utf8');
    const len = buf.length;
    if (len === 0) return 0;

    SHARED_COUNTS.fill(0);
    for (let i = 0; i < len; i += 1) {
        SHARED_COUNTS[buf[i]] += 1;
    }

    let entropy = 0;
    for (let b = 0; b < 256; b += 1) {
        const c = SHARED_COUNTS[b];
        if (c === 0) continue;
        const p = c / len;
        entropy -= p * Math.log2(p);
    }
    return entropy;
}

function asciiShannonEntropy(str) {
    const len = str.length;
    if (len === 0) return 0;
    SHARED_COUNTS.fill(0);
    for (let i = 0; i < len; i += 1) {
        const c = str.charCodeAt(i);
        if (c >= 0x80) return -1;
        SHARED_COUNTS[c] += 1;
    }
    let entropy = 0;
    for (let b = 0; b < 128; b += 1) {
        const count = SHARED_COUNTS[b];
        if (count === 0) continue;
        const p = count / len;
        entropy -= p * Math.log2(p);
    }
    return entropy;
}

function hasHighEntropyToken(line, threshold, minTokenBytes) {
    const tokens = line.split(/\s+/);
    for (let i = 0; i < tokens.length; i += 1) {
        const cleaned = tokens[i].replace(/^['"`(\[]+|['"`)\];,\\]+$/g, '');
        if (cleaned.length < minTokenBytes) continue;
        let h = asciiShannonEntropy(cleaned);
        if (h === -1) {
            const bytes = Buffer.from(cleaned, 'utf8');
            if (bytes.length < minTokenBytes) continue;
            h = shannonEntropy(bytes);
        }
        if (h > threshold) return true;
    }
    return false;
}

function scanHighEntropyLines(text, {
    threshold = 5.2,
    minBytes = 64,
    skipMinifiedLength = 0,
    minTokenBytes = 40,
    wholeLineFallbackThreshold = 5.65
} = {}) {
    const findings = [];
    if (typeof text !== 'string' || !text) return findings;

    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (!trimmed) continue;
        if (trimmed.charCodeAt(0) === 0x23 || (trimmed.charCodeAt(0) === 0x2F && trimmed.charCodeAt(1) === 0x2F)) continue;
        if (skipMinifiedLength > 0 && trimmed.length > skipMinifiedLength) continue;
        if (/^"integrity"\s*:\s*"sha(?:256|384|512)-[A-Za-z0-9+/=]+"/.test(trimmed)) continue;

        let h = -1;
        if (trimmed.length >= minBytes) {
            h = asciiShannonEntropy(trimmed);
        }
        if (h === -1) {
            const bytes = Buffer.from(trimmed, 'utf8');
            if (bytes.length < minBytes) continue;
            h = shannonEntropy(bytes);
        }

        if (h > threshold) {
            if (/\s/.test(trimmed) && h <= wholeLineFallbackThreshold && !hasHighEntropyToken(trimmed, threshold, minTokenBytes)) {
                continue;
            }
            findings.push({
                ruleId: 'SENTINEL-ENTROPY-001',
                name: 'High-Entropy Obfuscated Line',
                category: 'obfuscation',
                severity: 'Medium',
                stage: 'evasion',
                line: i + 1,
                explanation: `Line UTF-8 Shannon entropy (${h.toFixed(2)} bits/byte) exceeds threshold (${threshold}).`,
                snippet: trimmed.slice(0, 120)
            });
            if (findings.length >= 3) break;
        }
    }

    return findings;
}

module.exports = {
    shannonEntropy,
    scanHighEntropyLines
};
