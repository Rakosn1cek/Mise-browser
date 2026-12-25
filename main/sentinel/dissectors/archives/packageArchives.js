// main/sentinel/dissectors/archives/packageArchives.js
// Bounded .deb and .rpm maintainer-script and scriptlet archive inspectors

'use strict';

const zlib = require('node:zlib');
const path = require('node:path');
const { analyseScript } = require('../../scripts/index');
const { MAX_GZIP_TAR_BYTES } = require('./shared');
const { parseTarEntries } = require('./tarParser');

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

module.exports = {
    inspectDebPackage,
    inspectRpmPackage
};
