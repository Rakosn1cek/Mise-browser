// engine/signatures/hashIndex.js
// Compact binary SHA-256 malware hash index with O(log N) binary search

'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

const MAGIC = Buffer.from('MSHI', 'ascii');
const FORMAT_VERSION = 1;
const HEADER_BYTES = 12;
const DIGEST_BYTES = 32;
const HEX_RE = /^[0-9a-fA-F]{64}$/;

function hashBuffer(buffer) {
    const input = (buffer instanceof Uint8Array) ? buffer : Buffer.from(String(buffer || ''), 'utf8');
    const bytes = crypto.createHash('sha256').update(input).digest();
    return {
        hex: bytes.toString('hex'),
        bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    };
}

function hashFile(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('error', (err) => reject(err));
        stream.on('end', () => {
            const bytes = hash.digest();
            resolve({
                hex: bytes.toString('hex'),
                bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
            });
        });
    });
}

function compareDigestAt(data, index, target) {
    const base = index * DIGEST_BYTES;
    for (let i = 0; i < DIGEST_BYTES; i += 1) {
        const diff = data[base + i] - target[i];
        if (diff !== 0) return diff;
    }
    return 0;
}

function compareAdjacentDigests(data, idxA, idxB) {
    const baseA = idxA * DIGEST_BYTES;
    const baseB = idxB * DIGEST_BYTES;
    for (let i = 0; i < DIGEST_BYTES; i += 1) {
        const diff = data[baseA + i] - data[baseB + i];
        if (diff !== 0) return diff;
    }
    return 0;
}

class HashIndex {
    constructor(data = new Uint8Array(0), count = 0, labels = new Map()) {
        this.data = data;
        this.count = count;
        this.labels = labels;
    }

    get size() {
        return this.count;
    }

    /**
     * Build a packed HashIndex from an array of hex strings or { sha256, label } objects.
     * Invalid entries are skipped safely.
     * @param {Array<string|{sha256: string, label?: string}>} entries
     */
    static fromHexList(entries) {
        if (!Array.isArray(entries)) {
            throw new TypeError('Hash entries must be an array');
        }

        const unique = new Map();
        for (let i = 0; i < entries.length; i += 1) {
            const entry = entries[i];
            let rawHex = '';
            let label = null;
            if (typeof entry === 'string') {
                rawHex = entry.trim();
            } else if (entry && typeof entry === 'object' && typeof entry.sha256 === 'string') {
                rawHex = entry.sha256.trim();
                if (typeof entry.label === 'string' && entry.label.trim()) {
                    label = entry.label.trim();
                }
            }
            if (!HEX_RE.test(rawHex)) continue;
            const hex = rawHex.toLowerCase();
            if (!unique.has(hex)) {
                unique.set(hex, label);
            } else if (label && !unique.get(hex)) {
                unique.set(hex, label);
            }
        }

        const sortedHexes = Array.from(unique.keys()).sort();
        const count = sortedHexes.length;
        const data = new Uint8Array(count * DIGEST_BYTES);
        const labels = new Map();

        for (let i = 0; i < count; i += 1) {
            const hex = sortedHexes[i];
            const digest = Buffer.from(hex, 'hex');
            data.set(digest, i * DIGEST_BYTES);
            const label = unique.get(hex);
            if (label) labels.set(hex, label);
        }

        return new HashIndex(data, count, labels);
    }

    /**
     * Look up a SHA-256 digest (64-char hex or 32-byte Uint8Array) via binary search.
     * @param {string|Uint8Array} hashHexOrBytes
     * @returns {{matched: boolean, sha256: string, label: string|null}}
     */
    lookup(hashHexOrBytes) {
        let target;
        let hex;

        if (typeof hashHexOrBytes === 'string') {
            const trimmed = hashHexOrBytes.trim();
            if (!HEX_RE.test(trimmed)) {
                throw new Error('Invalid SHA-256 hex string');
            }
            hex = trimmed.toLowerCase();
            target = Buffer.from(hex, 'hex');
        } else if (hashHexOrBytes instanceof Uint8Array && hashHexOrBytes.length === DIGEST_BYTES) {
            target = hashHexOrBytes;
            hex = Buffer.from(target.buffer, target.byteOffset, DIGEST_BYTES).toString('hex');
        } else {
            throw new TypeError('Lookup input must be a 64-char hex string or 32-byte Uint8Array');
        }

        let low = 0;
        let high = this.count - 1;
        while (low <= high) {
            const mid = (low + high) >>> 1;
            const cmp = compareDigestAt(this.data, mid, target);
            if (cmp === 0) {
                return {
                    matched: true,
                    sha256: hex,
                    label: this.labels.get(hex) || null
                };
            }
            if (cmp < 0) {
                low = mid + 1;
            } else {
                high = mid - 1;
            }
        }

        return {
            matched: false,
            sha256: hex,
            label: null
        };
    }

    /**
     * Serialise the packed digest table into the compact MSHI binary format.
     * @returns {Buffer}
     */
    serialize() {
        const out = Buffer.allocUnsafe(HEADER_BYTES + this.data.length);
        MAGIC.copy(out, 0);
        out.writeUInt32BE(FORMAT_VERSION, 4);
        out.writeUInt32BE(this.count, 8);
        Buffer.from(this.data.buffer, this.data.byteOffset, this.data.byteLength).copy(out, HEADER_BYTES);
        return out;
    }

    /**
     * Deserialise and validate an MSHI binary hash index buffer.
     * @param {Buffer|Uint8Array} buffer
     * @returns {HashIndex}
     */
    static deserialize(buffer) {
        if (!(buffer instanceof Uint8Array) || buffer.length < HEADER_BYTES) {
            throw new Error('Invalid MSHI buffer: too short');
        }
        const buf = Buffer.isBuffer(buffer)
            ? buffer
            : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);

        if (!buf.subarray(0, 4).equals(MAGIC)) {
            throw new Error('Invalid MSHI magic header');
        }
        const version = buf.readUInt32BE(4);
        if (version !== FORMAT_VERSION) {
            throw new Error(`Unsupported MSHI format version: ${version}`);
        }
        const count = buf.readUInt32BE(8);
        const expectedLen = HEADER_BYTES + count * DIGEST_BYTES;
        if (buf.length !== expectedLen) {
            throw new Error(`Corrupt MSHI length: expected ${expectedLen}, got ${buf.length}`);
        }

        const data = new Uint8Array(count * DIGEST_BYTES);
        data.set(buf.subarray(HEADER_BYTES));

        for (let i = 1; i < count; i += 1) {
            if (compareAdjacentDigests(data, i - 1, i) >= 0) {
                throw new Error(`Corrupt MSHI index: digests out of order at entry ${i}`);
            }
        }

        return new HashIndex(data, count, new Map());
    }
}

module.exports = {
    HashIndex,
    hashBuffer,
    hashFile
};
