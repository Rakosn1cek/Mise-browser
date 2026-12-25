// main/sentinel/dissectors/windowsContainers.js
// Pure-JS bounded dissector for Windows MotW-bypass containers (ISO 9660, VHD, VHDX)

'use strict';

const path = require('node:path');

const ISO_SECTOR_SIZE = 2048;
const ISO_PVD_OFFSET = 16 * ISO_SECTOR_SIZE;
const MAX_ISO_ENTRIES = 512;
const MAX_ISO_DEPTH = 4;
const MAX_VHD_SCAN_WINDOW = 256 * 1024;

const ISO_SUSPICIOUS_EXTS = new Set([
    '.exe', '.lnk', '.hta', '.vbs', '.vbe', '.bat', '.cmd',
    '.ps1', '.dll', '.scr', '.msi', '.js', '.wsf'
]);

const NON_EXEC_EXTS = new Set([
    '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
    '.txt', '.rtf', '.jpg', '.jpeg', '.png', '.gif', '.svg'
]);

const VHD_MARKER_PATTERNS = [
    { re: /[^\s/\\]+\.(?:lnk|hta|vbs|vbe|bat|cmd|ps1)\b/i, label: 'embedded script or shortcut' },
    { re: /\b(?:powershell(?:\.exe)?|mshta(?:\.exe)?|rundll32(?:\.exe)?|regsvr32(?:\.exe)?|cmd\.exe|wscript\.shell)\b/i, label: 'Windows LOLBin or shell command' }
];

function toBuffer(input) {
    if (Buffer.isBuffer(input)) return input;
    if (input instanceof Uint8Array) {
        return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    }
    return Buffer.alloc(0);
}

function isIso9660(buf) {
    if (buf.length < ISO_PVD_OFFSET + ISO_SECTOR_SIZE) return false;
    return buf[ISO_PVD_OFFSET] === 0x01 && buf.toString('ascii', ISO_PVD_OFFSET + 1, ISO_PVD_OFFSET + 6) === 'CD001';
}

function hasVhdMagic(buf) {
    if (buf.length >= 8 && buf.toString('ascii', 0, 8) === 'conectix') return true;
    if (buf.length >= 512 && buf.toString('ascii', buf.length - 512, buf.length - 504) === 'conectix') return true;
    return false;
}

function hasVhdxMagic(buf) {
    return buf.length >= 8 && buf.toString('ascii', 0, 8) === 'vhdxfile';
}

function normaliseIsoFileName(rawName) {
    const clean = String(rawName || '').split(';')[0].trim();
    return clean;
}

function inspectIsoDirectory(buf, extentLba, dataLen, depth, state) {
    if (depth > MAX_ISO_DEPTH || state.entriesVisited >= MAX_ISO_ENTRIES) return;
    if (!Number.isFinite(extentLba) || !Number.isFinite(dataLen) || extentLba <= 0 || dataLen <= 0) return;
    if (state.visitedLbas.has(extentLba)) return;
    state.visitedLbas.add(extentLba);

    const startByte = extentLba * ISO_SECTOR_SIZE;
    if (startByte < 0 || startByte >= buf.length) return;
    const endByte = Math.min(buf.length, startByte + Math.min(dataLen, MAX_ISO_ENTRIES * 256));

    let pos = startByte;
    while (pos < endByte && state.entriesVisited < MAX_ISO_ENTRIES) {
        const recLen = buf[pos];
        if (recLen === 0) {
            const nextSector = (Math.floor(pos / ISO_SECTOR_SIZE) + 1) * ISO_SECTOR_SIZE;
            if (nextSector <= pos) break;
            pos = nextSector;
            continue;
        }
        if (recLen < 34 || pos + recLen > endByte) break;

        const childLba = buf.readUInt32LE(pos + 2);
        const childLen = buf.readUInt32LE(pos + 10);
        const flags = buf[pos + 25];
        const nameLen = buf[pos + 32];
        if (pos + 33 + nameLen > pos + recLen) {
            pos += recLen;
            continue;
        }

        const rawId = buf.subarray(pos + 33, pos + 33 + nameLen);
        const isDotOrDotDot = nameLen === 1 && (rawId[0] === 0x00 || rawId[0] === 0x01);
        if (!isDotOrDotDot) {
            const name = normaliseIsoFileName(rawId.toString('latin1'));
            if (name) {
                state.entriesVisited += 1;
                state.entryNames.push(name);
                const isDir = (flags & 0x02) !== 0;
                if (isDir) {
                    inspectIsoDirectory(buf, childLba, childLen, depth + 1, state);
                } else {
                    const lower = name.toLowerCase();
                    const ext = path.extname(lower);
                    if (ISO_SUSPICIOUS_EXTS.has(ext)) {
                        state.suspiciousFiles.push(name);
                        const parts = lower.split('.');
                        if (parts.length >= 3 && NON_EXEC_EXTS.has(`.${parts[parts.length - 2]}`)) {
                            state.doubleExtFiles.push(name);
                        }
                    }
                }
            }
        }
        pos += recLen;
    }
}

function inspectIso9660(buf, fileName) {
    const findings = [];
    const rootRecOff = ISO_PVD_OFFSET + 156;
    const rootRecLen = buf[rootRecOff];
    const state = {
        entriesVisited: 0,
        visitedLbas: new Set(),
        entryNames: [],
        suspiciousFiles: [],
        doubleExtFiles: []
    };

    if (rootRecLen >= 34 && rootRecOff + 34 <= buf.length) {
        const rootLba = buf.readUInt32LE(rootRecOff + 2);
        const rootLen = buf.readUInt32LE(rootRecOff + 10);
        inspectIsoDirectory(buf, rootLba, rootLen, 0, state);
    }

    if (state.suspiciousFiles.length > 0) {
        findings.push({
            ruleId: 'SENTINEL-WIN-001',
            name: 'Executable or Script Inside Windows MotW-Bypass ISO',
            category: 'motw-bypass',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: `ISO 9660 image (${path.basename(fileName || 'image.iso')}) embeds Windows executables or scripts (${state.suspiciousFiles.slice(0, 5).join(', ')}), a common Mark-of-the-Web bypass technique.`,
            snippet: state.suspiciousFiles.slice(0, 5).join(', ')
        });
    }

    if (state.doubleExtFiles.length > 0) {
        findings.push({
            ruleId: 'SENTINEL-WIN-002',
            name: 'Double-Extension Lure Inside ISO Container',
            category: 'spoofing',
            severity: 'Critical',
            stage: 'evasion',
            line: 1,
            explanation: `ISO image contains double-extension spoofed filenames (${state.doubleExtFiles.slice(0, 5).join(', ')}) disguised as documents.`,
            snippet: state.doubleExtFiles.slice(0, 5).join(', ')
        });
    }

    return {
        format: 'iso',
        findings,
        decodedLayers: [],
        metadata: {
            entryCount: state.entriesVisited,
            entries: state.entryNames.slice(0, 50)
        }
    };
}

function extractBoundedWindowText(buf, windowSize) {
    if (buf.length <= windowSize * 2) {
        return buf.toString('latin1');
    }
    return `${buf.subarray(0, windowSize).toString('latin1')}\n${buf.subarray(buf.length - windowSize).toString('latin1')}`;
}

function inspectVhdContainer(buf, format, fileName) {
    const findings = [];
    const windowText = extractBoundedWindowText(buf, MAX_VHD_SCAN_WINDOW);
    const hits = [];

    for (let i = 0; i < VHD_MARKER_PATTERNS.length; i += 1) {
        if (VHD_MARKER_PATTERNS[i].re.test(windowText)) {
            hits.push(VHD_MARKER_PATTERNS[i].label);
        }
    }

    if (hits.length > 0) {
        findings.push({
            ruleId: 'SENTINEL-WIN-003',
            name: `Suspicious Payload Inside Windows ${format.toUpperCase()} Container`,
            category: 'motw-bypass',
            severity: 'High',
            stage: 'evasion',
            line: 1,
            explanation: `${format.toUpperCase()} virtual disk (${path.basename(fileName || `disk.${format}`)}) contains suspicious Windows execution markers (${hits.join(', ')}).`,
            snippet: hits.join(', ')
        });
    }

    return {
        format,
        findings,
        decodedLayers: [],
        metadata: { markerCount: hits.length }
    };
}

/**
 * Dissect Windows ISO 9660, VHD, and VHDX MotW-bypass containers with strict bounds.
 * @param {Buffer|Uint8Array} buffer
 * @param {{ fileName?: string }} [options]
 */
function dissectWindowsContainer(buffer, { fileName = '' } = {}) {
    const buf = toBuffer(buffer);
    const ext = path.extname(String(fileName || '')).toLowerCase();

    if (isIso9660(buf)) {
        return inspectIso9660(buf, fileName);
    }
    if (hasVhdxMagic(buf) || ext === '.vhdx') {
        return inspectVhdContainer(buf, 'vhdx', fileName);
    }
    if (hasVhdMagic(buf) || ext === '.vhd') {
        return inspectVhdContainer(buf, 'vhd', fileName);
    }

    return { format: 'unknown', findings: [], decodedLayers: [], metadata: {} };
}

module.exports = {
    ISO_SECTOR_SIZE,
    ISO_PVD_OFFSET,
    MAX_ISO_ENTRIES,
    MAX_ISO_DEPTH,
    MAX_VHD_SCAN_WINDOW,
    dissectWindowsContainer
};
