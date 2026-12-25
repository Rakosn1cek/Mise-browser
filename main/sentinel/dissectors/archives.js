// engine/dissectors/archives.js
// Pure-JS bounded inspector for ZIP, TAR, .tar.gz, .deb, and .rpm containers

'use strict';

const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');
const { analyseScript } = require('../scripts/index');
const { analyseManifest, detectManifestType } = require('../supplyChain/manifestParser');
const { YaraEngine } = require('../signatures/yaraEngine');
const { loadMergedBaselineRules } = require('../feeds');
const { dissectBinary, inspectFilenameSpoofing, detectBinaryMagic } = require('./binary');
const { dissectMacOsContainer } = require('./macos');
const { dissectWindowsContainer } = require('./windowsContainers');

let cachedArchiveYara = null;
function getArchiveYara() {
    if (!cachedArchiveYara) {
        const yara = new YaraEngine();
        yara.loadRuleSet(loadMergedBaselineRules());
        yara.compile();
        cachedArchiveYara = yara;
    }
    return cachedArchiveYara;
}

const MAX_ENTRIES = 10000;
const MAX_NESTING_DEPTH = 3;
const MAX_EXTRACTED_SCRIPTS = 50;
const MAX_EXTRACTED_MANIFESTS = 50;
const MAX_NODE_MODULES_ALERTS = 10;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 1024 * 1024;
const MAX_GZIP_TAR_BYTES = 16 * 1024 * 1024;
const ZIP_BOMB_RATIO = 100;
const ZIP_BOMB_TOTAL_BYTES = 1024 * 1024 * 1024;

const NODE_MODULES_RE = /(?:^|[\\/])node_modules[\\/]/i;
const NATIVE_NODE_EXTENSIONS = new Set(['.node', '.so', '.dll', '.exe', '.dylib']);
const NODE_INSTALL_SCRIPT_EXTENSIONS = new Set(['.sh', '.bash', '.bat', '.cmd', '.ps1']);
const MANIFEST_BASENAMES = new Set(['package.json', 'requirements.txt', 'cargo.toml', 'pkgbuild']);

const SCRIPT_EXTENSIONS = new Set([
    '.js', '.mjs', '.cjs', '.ts', '.jsx',
    '.sh', '.bash', '.zsh', '.fish', '.install',
    '.ps1', '.psm1', '.psd1',
    '.py', '.pyw',
    '.bat', '.cmd', '.vbs', '.wsf',
    '.html', '.htm', '.xhtml', '.svg', '.hta',
    '.command', '.applescript'
]);

const EXEC_EXTENSIONS = new Set([
    '.exe', '.scr', '.com', '.pif', '.dll', '.sys', '.msi',
    '.elf', '.bin', '.out', '.appimage', '.so', '.dylib',
    '.deb', '.rpm', '.desktop', '.lnk', '.hta', '.jar'
]);

const ARCHIVE_EXTENSIONS = new Set(['.zip', '.tar', '.gz', '.tgz', '.deb', '.rpm']);

function toBuffer(input) {
    if (Buffer.isBuffer(input)) return input;
    if (input instanceof Uint8Array) {
        return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    }
    return Buffer.alloc(0);
}

function isPathTraversal(entryName) {
    if (!entryName || typeof entryName !== 'string') return false;
    if (entryName.startsWith('/') || entryName.startsWith('\\')) return true;
    if (/^[a-zA-Z]:/.test(entryName)) return true;
    const segments = entryName.split(/[\\/]/);
    for (let i = 0; i < segments.length; i += 1) {
        if (segments[i] === '..') return true;
    }
    return false;
}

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

function inspectEntryMetadata(entryName, findings, state = null) {
    if (isPathTraversal(entryName)) {
        findings.push({
            ruleId: 'SENTINEL-ARC-001',
            name: 'Archive Path Traversal (Zip Slip)',
            category: 'zip-slip',
            severity: 'Critical',
            stage: 'evasion',
            line: 1,
            explanation: `Archive entry "${entryName}" attempts directory traversal outside the extraction root.`,
            snippet: entryName.slice(0, 120)
        });
    }

    const spoof = inspectFilenameSpoofing(entryName);
    for (let i = 0; i < spoof.length; i += 1) {
        findings.push(spoof[i]);
    }

    const base = path.basename(entryName).toLowerCase();
    const ext = path.extname(base);
    if (NODE_MODULES_RE.test(entryName)) {
        if (!state || !state.flaggedNodeModules) {
            if (state) state.flaggedNodeModules = true;
            findings.push({
                ruleId: 'SENTINEL-ARC-004',
                name: 'Bundled node_modules Directory Inside Archive',
                category: 'supply-chain',
                severity: 'Medium',
                stage: 'staging',
                line: 1,
                explanation: `Archive contains bundled node_modules path "${entryName}", which can smuggle unverified dependencies and lifecycle hooks.`,
                snippet: entryName.slice(0, 120)
            });
        }
        if (NATIVE_NODE_EXTENSIONS.has(ext) || NODE_INSTALL_SCRIPT_EXTENSIONS.has(ext)) {
            const count = state ? (state.nodeModulesAlerts || 0) : 0;
            if (count < MAX_NODE_MODULES_ALERTS) {
                if (state) state.nodeModulesAlerts = count + 1;
                findings.push({
                    ruleId: 'SENTINEL-ARC-005',
                    name: 'Native Binary or Install Script Inside node_modules',
                    category: 'supply-chain',
                    severity: 'High',
                    stage: 'execution',
                    line: 1,
                    explanation: `Bundled node_modules entry "${entryName}" contains a native binary or install script.`,
                    snippet: entryName.slice(0, 120)
                });
            }
        }
    }

    if (base === 'vbaproject.bin') {
        findings.push({
            ruleId: 'SENTINEL-DOC-OOXML-001',
            name: 'Embedded Office VBA Macro Project',
            category: 'macro',
            severity: 'High',
            stage: 'execution',
            line: 1,
            explanation: `Archive contains "${entryName}" indicating embedded Office VBA macros.`,
            snippet: entryName.slice(0, 120)
        });
    }

    if (SCRIPT_EXTENSIONS.has(ext) || EXEC_EXTENSIONS.has(ext)) {
        if (state && state.flaggedExecEntry) {
            return;
        }
        if (state) {
            state.flaggedExecEntry = true;
        }
        findings.push({
            ruleId: 'SENTINEL-ARC-004',
            name: 'Executable or Script Inside Archive',
            category: 'archive-executable',
            severity: 'Medium',
            stage: 'staging',
            line: 1,
            explanation: `Archive contains executable or script file "${entryName}".`,
            snippet: entryName.slice(0, 120)
        });
    }
}

function isArchivePayload(data, entryName) {
    const ext = path.extname(String(entryName || '').toLowerCase());
    if (ARCHIVE_EXTENSIONS.has(ext) || entryName.toLowerCase().endsWith('.tar.gz')) {
        return true;
    }
    if (data.length >= 4 && data[0] === 0x50 && data[1] === 0x4B && data[2] === 0x03 && data[3] === 0x04) {
        return true;
    }
    if (data.length >= 2 && data[0] === 0x1F && data[1] === 0x8B) {
        return true;
    }
    if (data.length >= 265 && data.toString('ascii', 257, 262) === 'ustar') {
        return true;
    }
    return false;
}

function inspectExtractedPayload(data, entryName, depth, containerName, state) {
    if (!data || data.length === 0) return;

    const base = path.basename(entryName).toLowerCase();
    const ext = path.extname(base);
    const fullLabel = `${containerName || 'archive'}:${entryName}`;
    const inNodeModules = NODE_MODULES_RE.test(entryName);

    if (isArchivePayload(data, entryName)) {
        if (depth + 1 > MAX_NESTING_DEPTH) {
            state.findings.push({
                ruleId: 'SENTINEL-ARC-005',
                name: 'Nested Archive Depth Limit Exceeded',
                category: 'evasion',
                severity: 'Medium',
                stage: 'evasion',
                line: 1,
                explanation: `Nested archive "${entryName}" exceeds maximum inspection depth (${MAX_NESTING_DEPTH}).`,
                snippet: entryName.slice(0, 120)
            });
            return;
        }
        const nested = dissectArchive(data, { fileName: fullLabel, depth: depth + 1 });
        for (let i = 0; i < nested.findings.length; i += 1) {
            state.findings.push(nested.findings[i]);
        }
        for (let i = 0; i < nested.decodedLayers.length; i += 1) {
            state.decodedLayers.push(nested.decodedLayers[i]);
        }
        return;
    }

    if (ext === '.iso' || ext === '.vhd' || ext === '.vhdx') {
        const winRes = dissectWindowsContainer(data, { fileName: fullLabel });
        for (let i = 0; i < winRes.findings.length; i += 1) {
            state.findings.push(winRes.findings[i]);
        }
        return;
    }

    if (ext === '.dmg' || ext === '.pkg') {
        const macRes = dissectMacOsContainer(data, { fileName: fullLabel });
        for (let i = 0; i < macRes.findings.length; i += 1) {
            state.findings.push(macRes.findings[i]);
        }
        return;
    }

    if (MANIFEST_BASENAMES.has(base) || detectManifestType(null, entryName) !== null) {
        const count = state.extractedManifests || 0;
        if (count < MAX_EXTRACTED_MANIFESTS) {
            state.extractedManifests = count + 1;
            const scRes = analyseManifest(data.toString('utf8'), { fileName: fullLabel });
            for (let i = 0; i < scRes.findings.length; i += 1) {
                state.findings.push(scRes.findings[i]);
            }
            for (let i = 0; i < scRes.decodedLayers.length; i += 1) {
                state.decodedLayers.push(scRes.decodedLayers[i]);
            }
            if (inNodeModules && scRes.findings.some((f) => f.ruleId === 'SENTINEL-SC-001' || f.ruleId === 'SENTINEL-SC-002')) {
                state.findings.push({
                    ruleId: 'SENTINEL-ARC-005',
                    name: 'Embedded Lifecycle Hook Inside node_modules Package',
                    category: 'supply-chain',
                    severity: 'High',
                    stage: 'execution',
                    line: 1,
                    explanation: `Bundled node_modules manifest "${entryName}" defines a suspicious install lifecycle script.`,
                    snippet: entryName.slice(0, 120)
                });
            }
        }
        return;
    }

    const isTextScript = SCRIPT_EXTENSIONS.has(ext) || base === 'pkgbuild';
    if (isTextScript && state.extractedScripts < MAX_EXTRACTED_SCRIPTS) {
        state.extractedScripts += 1;
        const yaraRes = getArchiveYara().scan(data, { fileType: 'any' });
        for (let i = 0; i < yaraRes.matches.length; i += 1) {
            state.findings.push(yaraRes.matches[i]);
        }
        if (ext === '.html' || ext === '.htm' || ext === '.xhtml' || ext === '.svg' || ext === '.hta') {
            const { dissectDocument } = require('./documents');
            const docRes = dissectDocument(data, { fileName: fullLabel });
            for (let i = 0; i < docRes.findings.length; i += 1) {
                state.findings.push(docRes.findings[i]);
            }
            for (let i = 0; i < docRes.decodedLayers.length; i += 1) {
                state.decodedLayers.push(docRes.decodedLayers[i]);
            }
            return;
        }
        const res = analyseScript(data.toString('utf8'), { fileName: fullLabel });
        for (let i = 0; i < res.findings.length; i += 1) {
            state.findings.push(res.findings[i]);
        }
        for (let i = 0; i < res.decodedLayers.length; i += 1) {
            state.decodedLayers.push(res.decodedLayers[i]);
        }
        return;
    }

    if (ext === '.desktop' || ext === '.lnk' || detectBinaryMagic(data) !== null) {
        if (inNodeModules && detectBinaryMagic(data) !== null) {
            const count = state.nodeModulesAlerts || 0;
            if (count < MAX_NODE_MODULES_ALERTS) {
                state.nodeModulesAlerts = count + 1;
                state.findings.push({
                    ruleId: 'SENTINEL-ARC-005',
                    name: 'Embedded Native Binary Inside node_modules',
                    category: 'supply-chain',
                    severity: 'High',
                    stage: 'execution',
                    line: 1,
                    explanation: `Bundled node_modules entry "${entryName}" contains a native executable or shared library.`,
                    snippet: entryName.slice(0, 120)
                });
            }
        }
        const binRes = dissectBinary(data, { fileName: entryName });
        for (let i = 0; i < binRes.findings.length; i += 1) {
            state.findings.push(binRes.findings[i]);
        }
        for (let i = 0; i < binRes.decodedLayers.length; i += 1) {
            state.decodedLayers.push(binRes.decodedLayers[i]);
        }
    }
}

function inspectZipArchive(buf, fileName, depth) {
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

        if (extRes.data) {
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

function inspectTarBuffer(tarBuf, format, fileName, depth) {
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
        inspectExtractedPayload(entry.data, entry.name, depth, fileName, state);
    }

    return {
        format,
        findings: state.findings,
        decodedLayers: state.decodedLayers,
        metadata
    };
}

function inspectTarOrGzip(buf, fileName, depth) {
    const isGzip = buf.length >= 2 && buf[0] === 0x1F && buf[1] === 0x8B;
    if (!isGzip) {
        return inspectTarBuffer(buf, 'tar', fileName, depth);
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
            return inspectTarBuffer(out, 'tar.gz', fileName, depth);
        }

        const state = { findings: [], decodedLayers: [], extractedScripts: 0 };
        const innerName = String(fileName || 'payload').replace(/\.gz$/i, '');
        inspectExtractedPayload(out, innerName, depth, fileName, state);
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

function inspectDebPackage(buf, fileName) {
    const findings = [];
    const decodedLayers = [];
    const metadata = {
        entryCount: 0,
        entries: [],
        maintainerScripts: [],
        partialInspection: false,
        partialReason: ''
    };

    if (buf.length < 8 || buf.toString('ascii', 0, 8) !== '!<arch>\n') {
        return { format: 'deb', findings, decodedLayers, metadata };
    }

    let offset = 8;
    const maintainerSet = new Set(['preinst', 'postinst', 'prerm', 'postrm']);

    while (offset + 60 <= buf.length) {
        const rawName = buf.toString('ascii', offset, offset + 16).trim().replace(/\/$/, '');
        const sizeStr = buf.toString('ascii', offset + 48, offset + 58).trim();
        const size = parseInt(sizeStr, 10);
        if (!Number.isFinite(size) || size < 0) break;

        const dataStart = offset + 60;
        const dataEnd = Math.min(buf.length, dataStart + size);
        metadata.entries.push(rawName);
        metadata.entryCount += 1;

        if (rawName === 'control.tar.gz' || rawName === 'control.tar') {
            let tarBuf = buf.subarray(dataStart, dataEnd);
            if (rawName === 'control.tar.gz') {
                try {
                    tarBuf = zlib.gunzipSync(tarBuf, { maxOutputLength: MAX_GZIP_TAR_BYTES });
                } catch {
                    metadata.partialInspection = true;
                    metadata.partialReason = 'Failed to decompress control.tar.gz';
                    tarBuf = Buffer.alloc(0);
                }
            }

            if (tarBuf.length > 0) {
                const entries = parseTarEntries(tarBuf);
                for (let i = 0; i < entries.length; i += 1) {
                    const base = path.basename(entries[i].name);
                    if (!maintainerSet.has(base)) continue;
                    metadata.maintainerScripts.push(base);
                    const res = analyseScript(entries[i].data.toString('utf8'), {
                        profile: 'shell',
                        fileName: `${fileName || 'package.deb'}:${base}`
                    });
                    for (let k = 0; k < res.findings.length; k += 1) {
                        findings.push(res.findings[k]);
                    }
                    for (let k = 0; k < res.decodedLayers.length; k += 1) {
                        decodedLayers.push(res.decodedLayers[k]);
                    }
                }
            }
        } else if (rawName === 'control.tar.xz' || rawName === 'control.tar.zst') {
            metadata.partialInspection = true;
            metadata.partialReason = 'Unsupported compression (xz/zstd) for control archive';
        }

        offset = dataStart + size + (size % 2);
    }

    return { format: 'deb', findings, decodedLayers, metadata };
}

function parseRpmHeaderBlock(buf, offset) {
    if (offset + 16 > buf.length) return null;
    if (
        buf[offset] !== 0x8E ||
        buf[offset + 1] !== 0xAD ||
        buf[offset + 2] !== 0xE8 ||
        buf[offset + 3] !== 0x01
    ) {
        return null;
    }

    const nindex = buf.readUInt32BE(offset + 8);
    const hsize = buf.readUInt32BE(offset + 12);
    const indexStart = offset + 16;
    const storeStart = indexStart + (nindex * 16);
    const blockEnd = storeStart + hsize;

    if (nindex > 4096 || blockEnd > buf.length) return null;

    const tags = new Map();
    for (let i = 0; i < nindex; i += 1) {
        const entryOff = indexStart + (i * 16);
        const tag = buf.readUInt32BE(entryOff);
        const type = buf.readUInt32BE(entryOff + 4);
        const relOff = buf.readUInt32BE(entryOff + 8);
        const count = buf.readUInt32BE(entryOff + 12);

        // RPM_STRING_TYPE === 6, RPM_I18NSTRING_TYPE === 9
        if ((type === 6 || type === 9) && count >= 1 && storeStart + relOff < blockEnd) {
            const absOff = storeStart + relOff;
            let end = absOff;
            while (end < blockEnd && buf[end] !== 0) end += 1;
            tags.set(tag, buf.toString('utf8', absOff, end));
        }
    }

    return { tags, blockEnd };
}

function inspectRpmPackage(buf, fileName) {
    const findings = [];
    const decodedLayers = [];
    const metadata = {
        scriptlets: [],
        payloadCompressor: '',
        partialInspection: false,
        partialReason: ''
    };

    if (
        buf.length < 96 ||
        buf[0] !== 0xED ||
        buf[1] !== 0xAB ||
        buf[2] !== 0xEE ||
        buf[3] !== 0xDB
    ) {
        return { format: 'rpm', findings, decodedLayers, metadata };
    }

    // Lead is 96 bytes, followed by Signature Header padded to 8-byte boundary
    const sigBlock = parseRpmHeaderBlock(buf, 96);
    if (!sigBlock) {
        metadata.partialInspection = true;
        metadata.partialReason = 'Malformed RPM signature header';
        return { format: 'rpm', findings, decodedLayers, metadata };
    }

    const alignedMainOff = Math.ceil(sigBlock.blockEnd / 8) * 8;
    const mainBlock = parseRpmHeaderBlock(buf, alignedMainOff);
    if (!mainBlock) {
        metadata.partialInspection = true;
        metadata.partialReason = 'Malformed RPM main header';
        return { format: 'rpm', findings, decodedLayers, metadata };
    }

    const compressor = mainBlock.tags.get(1125) || '';
    metadata.payloadCompressor = compressor;
    if (/^(xz|zstd)$/i.test(compressor)) {
        metadata.partialInspection = true;
        metadata.partialReason = `RPM payload uses ${compressor} compression; header scriptlets inspected`;
    }

    const scriptletTags = [
        [1023, 'prein'],
        [1024, 'postin'],
        [1025, 'preun'],
        [1026, 'postun'],
        [1151, 'pretrans'],
        [1152, 'posttrans']
    ];

    for (let i = 0; i < scriptletTags.length; i += 1) {
        const [tagId, label] = scriptletTags[i];
        const script = mainBlock.tags.get(tagId);
        if (!script) continue;

        metadata.scriptlets.push(label);
        const res = analyseScript(script, {
            profile: 'shell',
            fileName: `${fileName || 'package.rpm'}:${label}`
        });
        for (let k = 0; k < res.findings.length; k += 1) {
            findings.push(res.findings[k]);
        }
        for (let k = 0; k < res.decodedLayers.length; k += 1) {
            decodedLayers.push(res.decodedLayers[k]);
        }
    }

    return { format: 'rpm', findings, decodedLayers, metadata };
}

function dissectArchive(buffer, { fileName = '', depth = 0 } = {}) {
    const buf = toBuffer(buffer);

    if (buf.length >= 8 && buf.toString('ascii', 0, 8) === '!<arch>\n') {
        return inspectDebPackage(buf, fileName);
    }
    if (buf.length >= 96 && buf[0] === 0xED && buf[1] === 0xAB && buf[2] === 0xEE && buf[3] === 0xDB) {
        return inspectRpmPackage(buf, fileName);
    }
    if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) {
        return inspectZipArchive(buf, fileName, depth);
    }
    if (
        (buf.length >= 2 && buf[0] === 0x1F && buf[1] === 0x8B) ||
        (buf.length >= 265 && buf.toString('ascii', 257, 262) === 'ustar') ||
        String(fileName || '').toLowerCase().endsWith('.tar')
    ) {
        return inspectTarOrGzip(buf, fileName, depth);
    }

    return {
        format: 'unknown',
        findings: [],
        decodedLayers: [],
        metadata: { entryCount: 0, entries: [], partialInspection: false }
    };
}

module.exports = {
    dissectArchive,
    parseZipEntries,
    extractZipEntry,
    MAX_ENTRIES,
    MAX_NESTING_DEPTH,
    MAX_EXTRACTED_SCRIPTS,
    MAX_ENTRY_UNCOMPRESSED_BYTES,
    ZIP_BOMB_RATIO,
    ZIP_BOMB_TOTAL_BYTES
};
