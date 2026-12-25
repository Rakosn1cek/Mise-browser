// main/sentinel/dissectors/archives/zipParser.js
// Bounded ZIP EOCD/central-directory parser and decompression-bomb-safe inspector

'use strict';

const zlib = require('node:zlib');
const path = require('node:path');
const {
    MAX_ENTRIES,
    MAX_EXTRACTED_SCRIPTS,
    MAX_ENTRY_UNCOMPRESSED_BYTES,
    ZIP_BOMB_RATIO,
    ZIP_BOMB_TOTAL_BYTES,
    MANIFEST_BASENAMES,
    SCRIPT_EXTENSIONS,
    ARCHIVE_EXTENSIONS,
    toBuffer,
    inspectEntryMetadata
} = require('./shared');

function findZipEocd(buf) {
    const minOff = Math.max(0, buf.length - 65557);
    for (let i = buf.length - 22; i >= minOff; i -= 1) {
        if (
            buf[i] === 0x50 &&
            buf[i + 1] === 0x4B &&
            buf[i + 2] === 0x05 &&
            buf[i + 3] === 0x06
        ) {
            return i;
        }
    }
    return -1;
}

function parseZipEntries(buffer) {
    const buf = toBuffer(buffer);
    const entries = [];
    const eocdOff = findZipEocd(buf);
    if (eocdOff === -1) {
        return { valid: false, entries, totalUncompressedSize: 0, truncated: false };
    }

    const totalEntries = buf.readUInt16LE(eocdOff + 10);
    const cdSize = buf.readUInt32LE(eocdOff + 12);
    const cdOffset = buf.readUInt32LE(eocdOff + 16);

    if (cdOffset >= buf.length) {
        return { valid: false, entries, totalUncompressedSize: 0, truncated: true };
    }

    let pos = cdOffset;
    const cdEnd = Math.min(buf.length, cdOffset + cdSize);
    const limit = Math.min(totalEntries, MAX_ENTRIES);
    let totalUncompressedSize = 0;
    let truncated = totalEntries > MAX_ENTRIES;

    for (let i = 0; i < limit && pos + 46 <= cdEnd; i += 1) {
        if (
            buf[pos] !== 0x50 ||
            buf[pos + 1] !== 0x4B ||
            buf[pos + 2] !== 0x01 ||
            buf[pos + 3] !== 0x02
        ) {
            break;
        }

        const flags = buf.readUInt16LE(pos + 8);
        const compressionMethod = buf.readUInt16LE(pos + 10);
        const compressedSize = buf.readUInt32LE(pos + 20);
        const uncompressedSize = buf.readUInt32LE(pos + 24);
        const nameLen = buf.readUInt16LE(pos + 28);
        const extraLen = buf.readUInt16LE(pos + 30);
        const commentLen = buf.readUInt16LE(pos + 32);
        const localHeaderOffset = buf.readUInt32LE(pos + 42);

        const nameStart = pos + 46;
        const nameEnd = Math.min(cdEnd, nameStart + nameLen);
        const name = buf.toString('utf8', nameStart, nameEnd);

        totalUncompressedSize += uncompressedSize;
        entries.push({
            name,
            flags,
            compressionMethod,
            compressedSize,
            uncompressedSize,
            localHeaderOffset,
            isDirectory: name.endsWith('/')
        });

        pos = nameStart + nameLen + extraLen + commentLen;
    }

    return { valid: true, entries, totalUncompressedSize, truncated };
}

function extractZipEntry(buffer, entry, maxBytes = MAX_ENTRY_UNCOMPRESSED_BYTES) {
    const buf = toBuffer(buffer);
    if (!entry || entry.localHeaderOffset + 30 > buf.length) {
        return { data: null, bomb: false, encrypted: Boolean(entry && (entry.flags & 0x01)) };
    }
    if ((entry.flags & 0x01) !== 0) {
        return { data: null, bomb: false, encrypted: true };
    }

    const lfh = entry.localHeaderOffset;
    if (
        buf[lfh] !== 0x50 ||
        buf[lfh + 1] !== 0x4B ||
        buf[lfh + 2] !== 0x03 ||
        buf[lfh + 3] !== 0x04
    ) {
        return { data: null, bomb: false, encrypted: false };
    }

    const nameLen = buf.readUInt16LE(lfh + 26);
    const extraLen = buf.readUInt16LE(lfh + 28);
    const dataStart = lfh + 30 + nameLen + extraLen;
    if (dataStart > buf.length) {
        return { data: null, bomb: false, encrypted: false };
    }

    const compEnd = Math.min(buf.length, dataStart + entry.compressedSize);
    const slice = buf.subarray(dataStart, compEnd);

    if (entry.compressionMethod === 0) {
        if (slice.length > maxBytes) {
            return { data: slice.subarray(0, maxBytes), bomb: false, encrypted: false };
        }
        return { data: slice, bomb: false, encrypted: false };
    }

    if (entry.compressionMethod === 8) {
        try {
            const out = zlib.inflateRawSync(slice, { maxOutputLength: maxBytes });
            if (slice.length > 0 && out.length >= MAX_ENTRY_UNCOMPRESSED_BYTES && (out.length / slice.length) > ZIP_BOMB_RATIO) {
                return { data: null, bomb: true, encrypted: false };
            }
            return { data: out, bomb: false, encrypted: false };
        } catch (err) {
            if (err && err.code === 'ERR_BUFFER_TOO_LARGE') {
                return { data: null, bomb: true, encrypted: false };
            }
            return { data: null, bomb: false, encrypted: false };
        }
    }

    return { data: null, bomb: false, encrypted: false };
}

function inspectZipArchive(buf, fileName, depth, inspectExtractedPayload) {
    const state = { findings: [], decodedLayers: [], extractedScripts: 0 };
    const parsed = parseZipEntries(buf);
    const metadata = {
        entryCount: parsed.entries.length,
        entries: [],
        totalUncompressedSize: parsed.totalUncompressedSize,
        truncated: parsed.truncated,
        partialInspection: false
    };

    if (!parsed.valid) {
        return { format: 'zip', findings: state.findings, decodedLayers: state.decodedLayers, metadata };
    }

    let bombFlagged = false;
    if (parsed.totalUncompressedSize > ZIP_BOMB_TOTAL_BYTES) {
        bombFlagged = true;
        state.findings.push({
            ruleId: 'SENTINEL-ARC-003',
            name: 'ZIP Decompression Bomb Detected',
            category: 'zip-bomb',
            severity: 'Critical',
            stage: 'evasion',
            line: 1,
            explanation: `Cumulative declared uncompressed size (${parsed.totalUncompressedSize} bytes) exceeds 1 GiB limit.`,
            snippet: `${parsed.entries.length} entries`
        });
    }

    for (let i = 0; i < parsed.entries.length; i += 1) {
        const entry = parsed.entries[i];
        metadata.entries.push(entry.name);
        if (entry.isDirectory) continue;

        inspectEntryMetadata(entry.name, state.findings, state);

        if ((entry.flags & 0x01) !== 0) {
            state.findings.push({
                ruleId: 'SENTINEL-ARC-002',
                name: 'Encrypted Archive Entry',
                category: 'evasion',
                severity: 'Medium',
                stage: 'evasion',
                line: 1,
                explanation: `Entry "${entry.name}" is encrypted and cannot be statically inspected.`,
                snippet: entry.name.slice(0, 120)
            });
            continue;
        }

        const ratio = entry.compressedSize > 0 ? (entry.uncompressedSize / entry.compressedSize) : 0;
        if (!bombFlagged && entry.uncompressedSize >= MAX_ENTRY_UNCOMPRESSED_BYTES && ratio > ZIP_BOMB_RATIO) {
            bombFlagged = true;
            state.findings.push({
                ruleId: 'SENTINEL-ARC-003',
                name: 'ZIP Decompression Bomb Detected',
                category: 'zip-bomb',
                severity: 'Critical',
                stage: 'evasion',
                line: 1,
                explanation: `Entry "${entry.name}" has compression ratio ${ratio.toFixed(1)}:1 (> ${ZIP_BOMB_RATIO}:1).`,
                snippet: entry.name.slice(0, 120)
            });
            continue;
        }

        const base = path.basename(entry.name).toLowerCase();
        const ext = path.extname(base);
        const shouldExtract =
            SCRIPT_EXTENSIONS.has(ext) ||
            MANIFEST_BASENAMES.has(base) ||
            base.endsWith('requirements.txt') ||
            base === 'pkgbuild' ||
            ext === '.desktop' ||
            ext === '.lnk' ||
            ARCHIVE_EXTENSIONS.has(ext) ||
            entry.name.toLowerCase().endsWith('.tar.gz') ||
            state.extractedScripts < MAX_EXTRACTED_SCRIPTS;

        if (!shouldExtract) continue;

        const extRes = extractZipEntry(buf, entry, MAX_ENTRY_UNCOMPRESSED_BYTES);
        if (extRes.bomb && !bombFlagged) {
            bombFlagged = true;
            state.findings.push({
                ruleId: 'SENTINEL-ARC-003',
                name: 'ZIP Decompression Bomb Detected',
                category: 'zip-bomb',
                severity: 'Critical',
                stage: 'evasion',
                line: 1,
                explanation: `Entry "${entry.name}" exceeded safe inflation bounds during extraction.`,
                snippet: entry.name.slice(0, 120)
            });
            continue;
        }

        if (extRes.data && typeof inspectExtractedPayload === 'function') {
            inspectExtractedPayload(extRes.data, entry.name, depth, fileName, state);
        }
    }

    return {
        format: 'zip',
        findings: state.findings,
        decodedLayers: state.decodedLayers,
        metadata
    };
}

module.exports = {
    parseZipEntries,
    extractZipEntry,
    inspectZipArchive
};
