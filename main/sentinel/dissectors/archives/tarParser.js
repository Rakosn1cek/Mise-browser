// main/sentinel/dissectors/archives/tarParser.js
// Bounded TAR/USTAR and GZIP archive parser and decompression-bomb guard

'use strict';

const zlib = require('node:zlib');
const path = require('node:path');
const {
    MAX_ENTRIES,
    MAX_ENTRY_UNCOMPRESSED_BYTES,
    MAX_GZIP_TAR_BYTES,
    ZIP_BOMB_RATIO,
    inspectEntryMetadata
} = require('./shared');

function parseTarOctal(buf, offset, len) {
    const raw = buf.toString('ascii', offset, offset + len).replace(/\0.*$/, '').trim();
    if (!raw) return 0;
    const val = parseInt(raw, 8);
    return Number.isFinite(val) && val >= 0 ? val : 0;
}

function parsePaxPath(paxBuf) {
    const text = paxBuf.toString('utf8');
    const match = /\d+\s+path=([^\n]+)\n/.exec(text);
    return match ? match[1] : null;
}

function parseTarEntries(tarBuf) {
    const entries = [];
    let offset = 0;
    let nextLongName = null;

    while (offset + 512 <= tarBuf.length && entries.length < MAX_ENTRIES) {
        const hdr = tarBuf.subarray(offset, offset + 512);
        let allZero = true;
        for (let i = 0; i < 512; i += 1) {
            if (hdr[i] !== 0) {
                allZero = false;
                break;
            }
        }
        if (allZero) break;

        const rawName = hdr.toString('utf8', 0, 100).replace(/\0.*$/, '');
        const size = parseTarOctal(hdr, 124, 12);
        const typeFlag = String.fromCharCode(hdr[156] || 0x30);
        const prefix = hdr.toString('utf8', 345, 500).replace(/\0.*$/, '');

        const dataStart = offset + 512;
        const dataEnd = Math.min(tarBuf.length, dataStart + size);
        const paddedBlocks = Math.ceil(size / 512) * 512;

        if (typeFlag === 'L') {
            nextLongName = tarBuf.toString('utf8', dataStart, dataEnd).replace(/\0.*$/, '');
        } else if (typeFlag === 'x') {
            const paxPath = parsePaxPath(tarBuf.subarray(dataStart, dataEnd));
            if (paxPath) nextLongName = paxPath;
        } else if (typeFlag !== 'g' && typeFlag !== '5') {
            const name = nextLongName || (prefix ? `${prefix}/${rawName}` : rawName);
            nextLongName = null;
            if (name) {
                entries.push({
                    name,
                    size,
                    typeFlag,
                    data: tarBuf.subarray(dataStart, dataEnd)
                });
            }
        } else {
            nextLongName = null;
        }

        offset = dataStart + paddedBlocks;
    }

    return entries;
}

function inspectTarBuffer(tarBuf, format, fileName, depth, inspectExtractedPayload) {
    const state = { findings: [], decodedLayers: [], extractedScripts: 0 };
    const tarEntries = parseTarEntries(tarBuf);
    const metadata = {
        entryCount: tarEntries.length,
        entries: [],
        partialInspection: false
    };

    for (let i = 0; i < tarEntries.length; i += 1) {
        const entry = tarEntries[i];
        metadata.entries.push(entry.name);
        inspectEntryMetadata(entry.name, state.findings, state);
        if (typeof inspectExtractedPayload === 'function') {
            inspectExtractedPayload(entry.data, entry.name, depth, fileName, state);
        }
    }

    return {
        format,
        findings: state.findings,
        decodedLayers: state.decodedLayers,
        metadata
    };
}

function inspectTarOrGzip(buf, fileName, depth, inspectExtractedPayload) {
    const isGzip = buf.length >= 2 && buf[0] === 0x1F && buf[1] === 0x8B;
    if (!isGzip) {
        return inspectTarBuffer(buf, 'tar', fileName, depth, inspectExtractedPayload);
    }

    try {
        const out = zlib.gunzipSync(buf, { maxOutputLength: MAX_GZIP_TAR_BYTES });
        if (buf.length > 0 && out.length >= MAX_ENTRY_UNCOMPRESSED_BYTES && (out.length / buf.length) > ZIP_BOMB_RATIO) {
            return {
                format: 'tar.gz',
                findings: [{
                    ruleId: 'SENTINEL-ARC-003',
                    name: 'Gzip Decompression Bomb Detected',
                    category: 'zip-bomb',
                    severity: 'Critical',
                    stage: 'evasion',
                    line: 1,
                    explanation: `Gzip stream ratio (${(out.length / buf.length).toFixed(1)}:1) exceeds ${ZIP_BOMB_RATIO}:1.`,
                    snippet: path.basename(fileName || 'archive.tar.gz')
                }],
                decodedLayers: [],
                metadata: { entryCount: 0, entries: [], partialInspection: true }
            };
        }

        const isTar = out.length >= 265 && out.toString('ascii', 257, 262) === 'ustar';
        if (isTar) {
            return inspectTarBuffer(out, 'tar.gz', fileName, depth, inspectExtractedPayload);
        }

        const state = { findings: [], decodedLayers: [], extractedScripts: 0 };
        const innerName = String(fileName || 'payload').replace(/\.gz$/i, '');
        if (typeof inspectExtractedPayload === 'function') {
            inspectExtractedPayload(out, innerName, depth, fileName, state);
        }
        return {
            format: 'gzip',
            findings: state.findings,
            decodedLayers: state.decodedLayers,
            metadata: { entryCount: 1, entries: [innerName], partialInspection: false }
        };
    } catch (err) {
        if (err && err.code === 'ERR_BUFFER_TOO_LARGE') {
            return {
                format: 'tar.gz',
                findings: [{
                    ruleId: 'SENTINEL-ARC-003',
                    name: 'Gzip Decompression Bomb Detected',
                    category: 'zip-bomb',
                    severity: 'Critical',
                    stage: 'evasion',
                    line: 1,
                    explanation: 'Gzip payload exceeded safe decompression memory cap.',
                    snippet: path.basename(fileName || 'archive.tar.gz')
                }],
                decodedLayers: [],
                metadata: { entryCount: 0, entries: [], partialInspection: true }
            };
        }
        return {
            format: 'tar.gz',
            findings: [],
            decodedLayers: [],
            metadata: { entryCount: 0, entries: [], partialInspection: true }
        };
    }
}

module.exports = {
    parseTarEntries,
    inspectTarOrGzip
};
