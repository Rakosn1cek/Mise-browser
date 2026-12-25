// engine/dissectors/binary.js
// Pure-JS binary header, section entropy, polyglot, .desktop, and .lnk dissector

'use strict';

const path = require('node:path');
const { shannonEntropy } = require('../scripts/entropy');
const { isLnkBuffer, parseDesktopFile, parseLnkFile } = require('./shortcuts');

const HEAD_WINDOW = 65536;
const TAIL_WINDOW = 65536;
const APPIMAGE_SCAN_WINDOW = 262144;
const SECTION_ENTROPY_SAMPLE = 262144;
const PACKED_ENTROPY_THRESHOLD = 7.2;

const NON_EXEC_EXTENSIONS = new Set([
    '.pdf', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg',
    '.txt', '.md', '.csv', '.doc', '.docx', '.xls', '.xlsx',
    '.ppt', '.pptx', '.odt', '.rtf', '.mp3', '.mp4', '.mkv',
    '.avi', '.mov', '.wav', '.flac', '.json', '.xml', '.html', '.htm'
]);

const EXEC_OR_SCRIPT_EXTENSIONS = new Set([
    '.exe', '.scr', '.com', '.pif', '.bat', '.cmd', '.ps1',
    '.vbs', '.js', '.hta', '.lnk', '.sh', '.bash', '.zsh',
    '.py', '.msi', '.appimage', '.command'
]);

const BIDI_OVERRIDE_RE = /[\u202A-\u202E\u2066-\u2069]/;

function toBuffer(input) {
    if (Buffer.isBuffer(input)) return input;
    if (input instanceof Uint8Array) {
        return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    }
    return Buffer.alloc(0);
}

function readU16(buf, offset, le) {
    if (offset < 0 || offset + 2 > buf.length) return null;
    return le ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset);
}

function readU32(buf, offset, le) {
    if (offset < 0 || offset + 4 > buf.length) return null;
    return le ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset);
}

function readU64Safe(buf, offset, le) {
    if (offset < 0 || offset + 8 > buf.length) return null;
    const lo = le ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset + 4);
    const hi = le ? buf.readUInt32LE(offset + 4) : buf.readUInt32BE(offset);
    if (hi > 0x1FFFFF) return null;
    return (hi * 0x100000000) + lo;
}

function readAsciiZ(buf, offset, maxLen) {
    if (offset < 0 || offset >= buf.length) return '';
    const limit = Math.min(buf.length, offset + maxLen);
    let end = offset;
    while (end < limit && buf[end] !== 0) end += 1;
    return buf.toString('ascii', offset, end);
}

function inspectFilenameSpoofing(fileName) {
    const findings = [];
    if (!fileName || typeof fileName !== 'string') return findings;

    const base = path.basename(fileName);
    if (BIDI_OVERRIDE_RE.test(base)) {
        findings.push({
            ruleId: 'SENTINEL-BIN-005',
            name: 'Unicode BiDi Filename Spoofing',
            category: 'spoofing',
            severity: 'High',
            stage: 'evasion',
            line: 1,
            explanation: 'Filename contains Unicode bidirectional override characters used to disguise the true extension.',
            snippet: base.slice(0, 120)
        });
    }

    const parts = base.toLowerCase().split('.');
    if (parts.length >= 3) {
        const lastExt = `.${parts[parts.length - 1]}`;
        const prevExt = `.${parts[parts.length - 2]}`;
        if (EXEC_OR_SCRIPT_EXTENSIONS.has(lastExt) && NON_EXEC_EXTENSIONS.has(prevExt)) {
            findings.push({
                ruleId: 'SENTINEL-BIN-006',
                name: 'Double-Extension Filename Spoofing',
                category: 'spoofing',
                severity: 'High',
                stage: 'evasion',
                line: 1,
                explanation: `Filename pairs a document/media extension (${prevExt}) with an executable extension (${lastExt}).`,
                snippet: base.slice(0, 120)
            });
        }
    }

    return findings;
}

function detectBinaryMagic(buf) {
    if (buf.length < 4) return null;

    // ELF: 7F 45 4C 46
    if (buf[0] === 0x7F && buf[1] === 0x45 && buf[2] === 0x4C && buf[3] === 0x46) {
        let isAppImage = false;
        if (buf.length >= 11 && buf[8] === 0x41 && buf[9] === 0x49 && (buf[10] === 0x01 || buf[10] === 0x02)) {
            isAppImage = true;
        } else {
            const limit = Math.min(buf.length, APPIMAGE_SCAN_WINDOW);
            if (buf.indexOf('hsqs', 64, 'ascii') !== -1 && buf.indexOf('hsqs', 64, 'ascii') < limit) {
                isAppImage = true;
            }
        }
        return { format: isAppImage ? 'appimage' : 'elf', isAppImage };
    }

    // PE: MZ + e_lfanew -> PE\0\0
    if (buf[0] === 0x4D && buf[1] === 0x5A && buf.length >= 0x40) {
        const lfanew = buf.readUInt32LE(0x3C);
        if (
            lfanew >= 0x40 &&
            lfanew + 24 <= buf.length &&
            buf[lfanew] === 0x50 &&
            buf[lfanew + 1] === 0x45 &&
            buf[lfanew + 2] === 0x00 &&
            buf[lfanew + 3] === 0x00
        ) {
            return { format: 'pe', isAppImage: false, lfanew };
        }
    }

    // Mach-O 32/64/Fat
    const magicBE = buf.readUInt32BE(0);
    if (
        magicBE === 0xFEEDFACE ||
        magicBE === 0xCEFAEDFE ||
        magicBE === 0xFEEDFACF ||
        magicBE === 0xCFFAEDFE
    ) {
        return { format: 'macho', isAppImage: false };
    }
    if ((magicBE === 0xCAFEBABE || magicBE === 0xBEBAFECA) && buf.length >= 8) {
        const nfat = magicBE === 0xCAFEBABE ? buf.readUInt32BE(4) : buf.readUInt32LE(4);
        if (nfat >= 1 && nfat <= 64) {
            return { format: 'macho', isAppImage: false };
        }
    }

    return null;
}

function parseElfSections(buf) {
    const findings = [];
    const sections = [];
    if (buf.length < 52) return { findings, sections };

    const elfClass = buf[4]; // 1 = 32-bit, 2 = 64-bit
    const elfData = buf[5];  // 1 = LE, 2 = BE
    if ((elfClass !== 1 && elfClass !== 2) || (elfData !== 1 && elfData !== 2)) {
        return { findings, sections };
    }

    const le = elfData === 1;
    const is64 = elfClass === 2;
    if (is64 && buf.length < 64) return { findings, sections };

    const shoff = is64 ? readU64Safe(buf, 40, le) : readU32(buf, 32, le);
    const shentsize = readU16(buf, is64 ? 58 : 46, le);
    const shnum = readU16(buf, is64 ? 60 : 48, le);
    const shstrndx = readU16(buf, is64 ? 62 : 50, le);

    if (shoff === null || !shentsize || !shnum || shoff === 0) {
        return { findings, sections };
    }

    const minEntSize = is64 ? 64 : 40;
    if (shentsize < minEntSize) return { findings, sections };

    const cappedNum = Math.min(shnum, 256);

    // Optional section name string table
    let strTabOff = 0;
    let strTabSize = 0;
    if (shstrndx !== null && shstrndx < cappedNum) {
        const strHdrOff = shoff + (shstrndx * shentsize);
        if (strHdrOff + minEntSize <= buf.length) {
            strTabOff = (is64 ? readU64Safe(buf, strHdrOff + 24, le) : readU32(buf, strHdrOff + 16, le)) || 0;
            strTabSize = (is64 ? readU64Safe(buf, strHdrOff + 32, le) : readU32(buf, strHdrOff + 20, le)) || 0;
        }
    }

    for (let i = 0; i < cappedNum; i += 1) {
        const hdrOff = shoff + (i * shentsize);
        if (hdrOff + minEntSize > buf.length) break;

        const nameIdx = readU32(buf, hdrOff, le) || 0;
        const shType = readU32(buf, hdrOff + 4, le) || 0;
        const flags = is64 ? (readU64Safe(buf, hdrOff + 8, le) || 0) : (readU32(buf, hdrOff + 8, le) || 0);
        const offset = is64 ? readU64Safe(buf, hdrOff + 24, le) : readU32(buf, hdrOff + 16, le);
        const size = is64 ? readU64Safe(buf, hdrOff + 32, le) : readU32(buf, hdrOff + 20, le);

        let name = `section_${i}`;
        if (strTabOff > 0 && strTabOff + nameIdx < buf.length && nameIdx < strTabSize) {
            const parsedName = readAsciiZ(buf, strTabOff + nameIdx, 64);
            if (parsedName) name = parsedName;
        }

        const isWritable = (flags & 0x1) !== 0;
        const isExec = (flags & 0x4) !== 0;
        if (isWritable && isExec) {
            findings.push({
                ruleId: 'SENTINEL-BIN-003',
                name: 'Writable and Executable Binary Section',
                category: 'binary-anomaly',
                severity: 'High',
                stage: 'evasion',
                line: 1,
                explanation: `ELF section "${name}" is marked both writable and executable (W+X).`,
                snippet: name
            });
        }

        let entropy = null;
        // SHT_NOBITS === 8 has no file backing
        if (shType !== 8 && offset !== null && size !== null && size >= 256 && offset + size <= buf.length) {
            const sampleLen = Math.min(size, SECTION_ENTROPY_SAMPLE);
            entropy = shannonEntropy(buf.subarray(offset, offset + sampleLen));
            if (entropy > PACKED_ENTROPY_THRESHOLD) {
                findings.push({
                    ruleId: 'SENTINEL-BIN-002',
                    name: 'High-Entropy Packed Binary Section',
                    category: 'packer',
                    severity: 'High',
                    stage: 'evasion',
                    line: 1,
                    explanation: `ELF section "${name}" has Shannon entropy ${entropy.toFixed(2)} bits/byte (> ${PACKED_ENTROPY_THRESHOLD}), indicating packing or encryption.`,
                    snippet: `${name} (${entropy.toFixed(2)})`
                });
            }
        }

        sections.push({ name, size: size || 0, entropy });
    }

    return { findings, sections };
}

function parsePeSections(buf, lfanew) {
    const findings = [];
    const sections = [];

    if (lfanew + 24 > buf.length) return { findings, sections };

    const numSections = Math.min(buf.readUInt16LE(lfanew + 6), 128);
    const sizeOfOptional = buf.readUInt16LE(lfanew + 20);
    const sectionTableOff = lfanew + 24 + sizeOfOptional;

    let upxDetected = false;
    const headSlice = buf.subarray(0, Math.min(buf.length, HEAD_WINDOW));
    const tailStart = Math.max(0, buf.length - TAIL_WINDOW);
    const tailSlice = buf.subarray(tailStart);
    if (headSlice.indexOf('UPX!') !== -1 || tailSlice.indexOf('UPX!') !== -1) {
        upxDetected = true;
    }

    for (let i = 0; i < numSections; i += 1) {
        const hdrOff = sectionTableOff + (i * 40);
        if (hdrOff + 40 > buf.length) break;

        const name = readAsciiZ(buf, hdrOff, 8) || `section_${i}`;
        const rawSize = buf.readUInt32LE(hdrOff + 16);
        const rawPtr = buf.readUInt32LE(hdrOff + 20);
        const characteristics = buf.readUInt32LE(hdrOff + 36);

        const lowerName = name.toLowerCase();
        if (lowerName === 'upx0' || lowerName === 'upx1' || lowerName === 'upx2' || lowerName === '.upx') {
            upxDetected = true;
        }

        const isWritable = (characteristics & 0x80000000) !== 0;
        const isExec = (characteristics & 0x20000000) !== 0;
        if (isWritable && isExec) {
            findings.push({
                ruleId: 'SENTINEL-BIN-003',
                name: 'Writable and Executable Binary Section',
                category: 'binary-anomaly',
                severity: 'High',
                stage: 'evasion',
                line: 1,
                explanation: `PE section "${name}" is marked both writable and executable (W+X).`,
                snippet: name
            });
        }

        let entropy = null;
        if (rawSize >= 256 && rawPtr > 0 && rawPtr + rawSize <= buf.length) {
            const sampleLen = Math.min(rawSize, SECTION_ENTROPY_SAMPLE);
            entropy = shannonEntropy(buf.subarray(rawPtr, rawPtr + sampleLen));
            if (entropy > PACKED_ENTROPY_THRESHOLD) {
                findings.push({
                    ruleId: 'SENTINEL-BIN-002',
                    name: 'High-Entropy Packed Binary Section',
                    category: 'packer',
                    severity: 'High',
                    stage: 'evasion',
                    line: 1,
                    explanation: `PE section "${name}" has Shannon entropy ${entropy.toFixed(2)} bits/byte (> ${PACKED_ENTROPY_THRESHOLD}), indicating packing or encryption.`,
                    snippet: `${name} (${entropy.toFixed(2)})`
                });
            }
        }

        sections.push({ name, size: rawSize, entropy });
    }

    if (upxDetected) {
        findings.push({
            ruleId: 'SENTINEL-BIN-004',
            name: 'UPX Packer Marker Detected',
            category: 'packer',
            severity: 'Medium',
            stage: 'evasion',
            line: 1,
            explanation: 'Binary contains UPX packer section headers or signature markers.',
            snippet: 'UPX'
        });
    }

    return { findings, sections };
}

function isPlausibleZipAt(buf, offset) {
    if (offset + 30 > buf.length) return false;
    if (
        buf[offset] !== 0x50 ||
        buf[offset + 1] !== 0x4B ||
        buf[offset + 2] !== 0x03 ||
        buf[offset + 3] !== 0x04
    ) {
        return false;
    }
    const nameLen = buf.readUInt16LE(offset + 26);
    if (nameLen < 1 || nameLen > 256 || offset + 30 + nameLen > buf.length) {
        return false;
    }
    for (let i = 0; i < nameLen; i += 1) {
        const c = buf[offset + 30 + i];
        if (c < 0x20 || c > 0x7E) return false;
    }
    return true;
}

function isPlausiblePeAt(buf, offset) {
    if (offset + 0x40 > buf.length) return false;
    if (buf[offset] !== 0x4D || buf[offset + 1] !== 0x5A) return false;
    const lfanew = buf.readUInt32LE(offset + 0x3C);
    if (lfanew < 0x40 || lfanew > 0x1000) return false;
    const peOff = offset + lfanew;
    if (peOff + 4 > buf.length) return false;
    return (
        buf[peOff] === 0x50 &&
        buf[peOff + 1] === 0x45 &&
        buf[peOff + 2] === 0x00 &&
        buf[peOff + 3] === 0x00
    );
}

function scanWindowForPolyglot(buf, start, end) {
    const markers = [];
    const slice = buf.subarray(start, end);

    // Embedded shebang
    let idx = slice.indexOf('#!');
    while (idx !== -1) {
        const line = slice.toString('ascii', idx, Math.min(slice.length, idx + 48));
        if (/^#!\s*(?:\/bin\/|\/usr\/|env\s+|(?:ba|z|da)?sh\b|python)/i.test(line)) {
            markers.push(`shebang (${line.split(/\r?\n/, 1)[0]})`);
            break;
        }
        idx = slice.indexOf('#!', idx + 2);
    }

    // Embedded <script
    const lowerAscii = slice.toString('latin1').toLowerCase();
    const scriptIdx = lowerAscii.indexOf('<script');
    if (scriptIdx !== -1) {
        const nextChar = lowerAscii.charCodeAt(scriptIdx + 7);
        if (nextChar === 0x3E || nextChar === 0x20 || nextChar === 0x09 || nextChar === 0x0A || nextChar === 0x0D) {
            markers.push('embedded <script>');
        }
    }

    // Embedded PE header
    let mzIdx = slice.indexOf('MZ');
    while (mzIdx !== -1) {
        if (isPlausiblePeAt(buf, start + mzIdx)) {
            markers.push('embedded PE executable');
            break;
        }
        mzIdx = slice.indexOf('MZ', mzIdx + 2);
    }

    // Embedded ZIP local file header
    let zipIdx = slice.indexOf(Buffer.from([0x50, 0x4B, 0x03, 0x04]));
    while (zipIdx !== -1) {
        if (isPlausibleZipAt(buf, start + zipIdx)) {
            markers.push('embedded ZIP archive');
            break;
        }
        zipIdx = slice.indexOf(Buffer.from([0x50, 0x4B, 0x03, 0x04]), zipIdx + 4);
    }

    return markers;
}

function detectPolyglot(buf) {
    const findings = [];
    if (buf.length < 16) return findings;

    let containerType = null;
    if (
        buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
        buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A
    ) {
        containerType = 'PNG';
    } else if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
        containerType = 'JPEG';
    } else if (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a') {
        containerType = 'GIF';
    } else if (buf.toString('ascii', 0, 5) === '%PDF-') {
        containerType = 'PDF';
    }

    if (!containerType) return findings;

    const headEnd = Math.min(buf.length, HEAD_WINDOW);
    const tailStart = Math.max(8, buf.length - TAIL_WINDOW);
    const found = new Set(scanWindowForPolyglot(buf, 8, headEnd));
    if (tailStart > headEnd) {
        for (const m of scanWindowForPolyglot(buf, tailStart, buf.length)) {
            found.add(m);
        }
    }

    if (found.size > 0) {
        const list = Array.from(found);
        findings.push({
            ruleId: 'SENTINEL-BIN-007',
            name: `Polyglot ${containerType} Payload`,
            category: 'polyglot',
            severity: 'High',
            stage: 'evasion',
            line: 1,
            explanation: `${containerType} file embeds secondary payload markers: ${list.join(', ')}.`,
            snippet: list.join(', ')
        });
    }

    return findings;
}

function dissectBinary(buffer, { fileName = '' } = {}) {
    const buf = toBuffer(buffer);
    const findings = [];
    const decodedLayers = [];
    const metadata = {
        isAppImage: false,
        sections: [],
        desktopExec: [],
        lnk: null
    };

    const spoofFindings = inspectFilenameSpoofing(fileName);
    for (let i = 0; i < spoofFindings.length; i += 1) {
        findings.push(spoofFindings[i]);
    }

    let format = 'unknown';
    const ext = path.extname(String(fileName || '').toLowerCase());
    const magic = detectBinaryMagic(buf);

    if (magic) {
        format = magic.format;
        metadata.isAppImage = magic.isAppImage;

        if (NON_EXEC_EXTENSIONS.has(ext)) {
            findings.push({
                ruleId: 'SENTINEL-BIN-001',
                name: 'Disguised Executable Binary',
                category: 'disguised-executable',
                severity: 'Critical',
                stage: 'evasion',
                line: 1,
                explanation: `File carries a ${format.toUpperCase()} executable header whilst using a non-executable extension (${ext}).`,
                snippet: path.basename(fileName || '')
            });
        }

        if (format === 'elf' || format === 'appimage') {
            const elfRes = parseElfSections(buf);
            metadata.sections = elfRes.sections;
            for (let i = 0; i < elfRes.findings.length; i += 1) {
                findings.push(elfRes.findings[i]);
            }
        } else if (format === 'pe') {
            const peRes = parsePeSections(buf, magic.lfanew);
            metadata.sections = peRes.sections;
            for (let i = 0; i < peRes.findings.length; i += 1) {
                findings.push(peRes.findings[i]);
            }
        }
    } else if (ext === '.desktop' || buf.subarray(0, 256).toString('utf8').includes('[Desktop Entry]')) {
        format = 'desktop';
        const deskRes = parseDesktopFile(buf, fileName);
        metadata.desktopExec = deskRes.execLines;
        for (let i = 0; i < deskRes.findings.length; i += 1) {
            findings.push(deskRes.findings[i]);
        }
        for (let i = 0; i < deskRes.decodedLayers.length; i += 1) {
            decodedLayers.push(deskRes.decodedLayers[i]);
        }
    } else if (isLnkBuffer(buf) || ext === '.lnk') {
        format = 'lnk';
        const lnkRes = parseLnkFile(buf, fileName);
        metadata.lnk = lnkRes.lnk;
        for (let i = 0; i < lnkRes.findings.length; i += 1) {
            findings.push(lnkRes.findings[i]);
        }
        for (let i = 0; i < lnkRes.decodedLayers.length; i += 1) {
            decodedLayers.push(lnkRes.decodedLayers[i]);
        }
    } else {
        const polyFindings = detectPolyglot(buf);
        for (let i = 0; i < polyFindings.length; i += 1) {
            findings.push(polyFindings[i]);
        }
        if (polyFindings.length > 0) {
            format = 'polyglot';
        }
    }

    return {
        format,
        findings,
        decodedLayers,
        metadata
    };
}

module.exports = {
    dissectBinary,
    inspectFilenameSpoofing,
    detectBinaryMagic,
    parseElfSections,
    parsePeSections,
    parseLnkFile,
    parseDesktopFile,
    detectPolyglot
};
