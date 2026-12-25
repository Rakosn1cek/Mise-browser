// main/sentinel/cdr/sanitiser.js
// Zero-dependency local Content Disarm and Reconstruction (CDR) sanitiser

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { stripExecBits } = require('../quarantine');

const MAX_CDR_BYTES = 32 * 1024 * 1024;
const CDR_SUPPORTED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.svg', '.pdf']);

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_SAFE_CHUNKS = new Set([
    'IHDR', 'PLTE', 'IDAT', 'IEND',
    'tRNS', 'gAMA', 'cHRM', 'sRGB', 'bKGD', 'pHYs'
]);

const PDF_DANGEROUS_NAMES = new Set([
    '/JavaScript',
    '/JS',
    '/OpenAction',
    '/Launch',
    '/AA',
    '/RichMedia',
    '/SubmitForm',
    '/ImportData',
    '/EmbeddedFile'
]);

function isCdrSupportedExtension(fileName) {
    const ext = path.extname(String(fileName || '')).toLowerCase();
    return CDR_SUPPORTED_EXTENSIONS.has(ext);
}

function buildCleanCopyPath(srcPath) {
    const parsed = path.parse(String(srcPath || ''));
    return path.join(parsed.dir, `${parsed.name}.clean${parsed.ext}`);
}

function detectCdrFormat(buffer, fileName = '') {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;

    if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8) {
        return 'jpeg';
    }
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIG)) {
        return 'png';
    }
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
        return 'webp';
    }

    const pdfHead = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('latin1');
    if (pdfHead.includes('%PDF-')) {
        return 'pdf';
    }

    const probeLen = Math.min(buffer.length, 512);
    let hasNul = false;
    for (let i = 0; i < probeLen; i += 1) {
        if (buffer[i] === 0x00) {
            hasNul = true;
            break;
        }
    }
    if (!hasNul) {
        const textHead = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('utf8');
        if (/<svg[\s>]/i.test(textHead) || (path.extname(String(fileName || '')).toLowerCase() === '.svg' && /<svg\b/i.test(textHead))) {
            return 'svg';
        }
    }

    return null;
}

function sanitiseJpeg(buf) {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
        return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_JPEG' };
    }

    const chunks = [buf.subarray(0, 2)];
    const removedItems = [];
    let offset = 2;

    while (offset < buf.length) {
        if (buf[offset] !== 0xff) {
            return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_JPEG' };
        }
        while (offset < buf.length && buf[offset] === 0xff) {
            offset += 1;
        }
        if (offset >= buf.length) break;

        const marker = buf[offset];
        offset += 1;
        if (marker === 0x00) {
            return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_JPEG' };
        }

        if (marker === 0xd9) {
            chunks.push(Buffer.from([0xff, 0xd9]));
            if (offset < buf.length) {
                removedItems.push('jpeg:trailing-data-after-eoi');
            }
            break;
        }

        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            chunks.push(Buffer.from([0xff, marker]));
            continue;
        }

        if (offset + 2 > buf.length) {
            return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_JPEG' };
        }
        const segLen = buf.readUInt16BE(offset);
        if (segLen < 2 || offset + segLen > buf.length) {
            return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_JPEG' };
        }

        const isMetadataMarker = marker === 0xe1 || (marker >= 0xe2 && marker <= 0xef) || marker === 0xfe;
        if (isMetadataMarker) {
            if (marker === 0xe1) removedItems.push('jpeg:APP1');
            else if (marker === 0xfe) removedItems.push('jpeg:COM');
            else removedItems.push(`jpeg:APP${marker - 0xe0}`);
            offset += segLen;
            continue;
        }

        chunks.push(Buffer.from([0xff, marker]));
        chunks.push(buf.subarray(offset, offset + segLen));
        offset += segLen;

        if (marker === 0xda) {
            const scanStart = offset;
            while (offset < buf.length) {
                if (buf[offset] !== 0xff) {
                    offset += 1;
                    continue;
                }
                if (offset + 1 >= buf.length) {
                    offset = buf.length;
                    break;
                }
                const next = buf[offset + 1];
                if (next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7)) {
                    offset += 2;
                    continue;
                }
                break;
            }
            if (offset > scanStart) {
                chunks.push(buf.subarray(scanStart, offset));
            }
        }
    }

    const cleanBuffer = removedItems.length > 0 ? Buffer.concat(chunks) : buf;
    return { cleanBuffer, changed: removedItems.length > 0, removedItems };
}

function sanitisePng(buf) {
    if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) {
        return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_PNG' };
    }

    const chunks = [buf.subarray(0, 8)];
    const removedItems = [];
    let offset = 8;

    while (offset < buf.length) {
        if (offset + 12 > buf.length) {
            return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_PNG' };
        }
        const len = buf.readUInt32BE(offset);
        const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
        if (len > 0x7fffffff || offset + 12 + len > buf.length) {
            return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_PNG' };
        }

        const totalChunkLen = 12 + len;
        if (PNG_SAFE_CHUNKS.has(type)) {
            chunks.push(buf.subarray(offset, offset + totalChunkLen));
        } else {
            removedItems.push(`png:${type}`);
        }
        offset += totalChunkLen;

        if (type === 'IEND') {
            if (offset < buf.length) {
                removedItems.push('png:trailing-data-after-iend');
            }
            break;
        }
    }

    const cleanBuffer = removedItems.length > 0 ? Buffer.concat(chunks) : buf;
    return { cleanBuffer, changed: removedItems.length > 0, removedItems };
}

function sanitiseWebp(buf) {
    if (
        buf.length < 12 ||
        buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        buf.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
        return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_WEBP' };
    }

    const chunks = [];
    const removedItems = [];
    let offset = 12;

    while (offset < buf.length) {
        if (offset + 8 > buf.length) {
            return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_WEBP' };
        }
        const fourcc = buf.subarray(offset, offset + 4).toString('ascii');
        const chunkSize = buf.readUInt32LE(offset + 4);
        const paddedSize = chunkSize + (chunkSize % 2);
        if (offset + 8 + paddedSize > buf.length) {
            return { cleanBuffer: buf, changed: false, removedItems: [], error: 'MALFORMED_WEBP' };
        }

        if (fourcc === 'EXIF' || fourcc === 'XMP ') {
            removedItems.push(`webp:${fourcc.trim()}`);
            offset += 8 + paddedSize;
            continue;
        }

        const chunkSlice = Buffer.from(buf.subarray(offset, offset + 8 + paddedSize));
        if (fourcc === 'VP8X' && chunkSize >= 1) {
            const origFlags = chunkSlice[8];
            const nextFlags = origFlags & ~0x0c;
            if (nextFlags !== origFlags) {
                chunkSlice[8] = nextFlags;
                removedItems.push('webp:VP8X-flags');
            }
        }

        chunks.push(chunkSlice);
        offset += 8 + paddedSize;
    }

    if (removedItems.length === 0) {
        return { cleanBuffer: buf, changed: false, removedItems: [] };
    }

    const header = Buffer.alloc(12);
    header.write('RIFF', 0, 'ascii');
    header.write('WEBP', 8, 'ascii');
    const cleanBuffer = Buffer.concat([header, ...chunks]);
    cleanBuffer.writeUInt32LE(cleanBuffer.length - 8, 4);
    return { cleanBuffer, changed: true, removedItems };
}

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#([0-9]+);?/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function isDangerousUri(rawVal) {
    const decoded = decodeHtmlEntities(rawVal)
        .replace(/[\u0000-\u0020]+/g, '')
        .toLowerCase();
    return (
        decoded.startsWith('javascript:') ||
        decoded.startsWith('vbscript:') ||
        decoded.startsWith('data:')
    );
}

function sanitiseSvgAttributes(attrs, removedSet) {
    const selfClosing = /\/\s*$/.test(attrs);
    const body = selfClosing ? attrs.replace(/\/\s*$/, '') : attrs;
    const attrRe = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    const kept = [];
    let changed = false;
    let match;

    while ((match = attrRe.exec(body)) !== null) {
        const [rawAttr, attrName, dq, sq, bare] = match;
        const lowerName = attrName.toLowerCase();
        if (/^on[a-z]/i.test(lowerName) || lowerName === 'on') {
            removedSet.add('svg:inline-event');
            changed = true;
            continue;
        }
        if (lowerName === 'href' || lowerName === 'xlink:href' || lowerName === 'src') {
            const val = dq !== undefined ? dq : (sq !== undefined ? sq : (bare || ''));
            if (isDangerousUri(val)) {
                removedSet.add('svg:dangerous-uri');
                changed = true;
                continue;
            }
        }
        kept.push(rawAttr);
    }

    if (!changed) return null;
    const joined = kept.length > 0 ? ` ${kept.join(' ')}` : '';
    return `${joined}${selfClosing ? ' /' : ''}`;
}

function sanitiseSvg(buf) {
    let text = buf.toString('utf8');
    const removedSet = new Set();
    const dangerousTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'applet'];

    for (let pass = 0; pass < 5; pass += 1) {
        const prev = text;

        text = text.replace(/<!DOCTYPE[\s\S]*?(?:\[[\s\S]*?\]\s*)?>/gi, () => {
            removedSet.add('svg:doctype');
            return '';
        });
        text = text.replace(/<!ENTITY[\s\S]*?>/gi, () => {
            removedSet.add('svg:entity');
            return '';
        });

        for (let i = 0; i < dangerousTags.length; i += 1) {
            const tag = dangerousTags[i];
            const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
            const selfRe = new RegExp(`<${tag}\\b[^>]*\\/\\s*>`, 'gi');
            const openRe = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
            const closeRe = new RegExp(`<\\/${tag}\\s*>`, 'gi');
            text = text.replace(pairRe, () => {
                removedSet.add(`svg:${tag}`);
                return '';
            });
            text = text.replace(selfRe, () => {
                removedSet.add(`svg:${tag}`);
                return '';
            });
            text = text.replace(openRe, () => {
                removedSet.add(`svg:${tag}`);
                return '';
            });
            text = text.replace(closeRe, () => {
                removedSet.add(`svg:${tag}`);
                return '';
            });
        }

        text = text.replace(/<([a-zA-Z][\w:-]*)(\s+[^>]*)?>/g, (full, tagName, attrs = '') => {
            if (!attrs) return full;
            const nextAttrs = sanitiseSvgAttributes(attrs, removedSet);
            if (nextAttrs === null) return full;
            return `<${tagName}${nextAttrs}>`;
        });

        text = text.replace(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi, (full, attrs, css) => {
            let nextCss = css.replace(/@import[^;]*(?:;|$)/gi, () => {
                removedSet.add('svg:style-import');
                return '';
            });
            nextCss = nextCss.replace(
                /url\s*\(\s*["']?\s*(?:javascript:|vbscript:|data:)[^)]*\)/gi,
                () => {
                    removedSet.add('svg:style-uri');
                    return 'none';
                }
            );
            return `<style${attrs}>${nextCss}</style>`;
        });

        if (text === prev) break;
    }

    const removedItems = Array.from(removedSet);
    const cleanBuffer = removedItems.length > 0 ? Buffer.from(text, 'utf8') : buf;
    return { cleanBuffer, changed: removedItems.length > 0, removedItems };
}

function decodePdfName(token) {
    return token.replace(/#([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function sanitisePdf(buf) {
    const out = Buffer.from(buf);
    const latin = out.toString('latin1');
    const removedItems = [];
    const nameRe = /\/[A-Za-z0-9#]{2,32}(?=[\s/<>\[\]()%{]|$)/g;

    let match;
    while ((match = nameRe.exec(latin)) !== null) {
        const rawToken = match[0];
        const decoded = decodePdfName(rawToken);
        if (!PDF_DANGEROUS_NAMES.has(decoded)) continue;

        out[match.index] = 0x2f;
        for (let i = 1; i < rawToken.length; i += 1) {
            out[match.index + i] = 0x58;
        }
        removedItems.push(`pdf:${decoded}`);
    }

    return {
        cleanBuffer: removedItems.length > 0 ? out : buf,
        changed: removedItems.length > 0,
        removedItems
    };
}

function sanitiseBuffer(buffer, { fileName = '', maxBytes = MAX_CDR_BYTES } = {}) {
    if (!Buffer.isBuffer(buffer)) {
        const err = new Error('Input must be a Buffer.');
        err.code = 'INVALID_INPUT';
        throw err;
    }
    if (buffer.length > maxBytes) {
        const err = new Error(`File exceeds the ${maxBytes}-byte CDR limit.`);
        err.code = 'FILE_TOO_LARGE';
        throw err;
    }

    const format = detectCdrFormat(buffer, fileName);
    if (!format) {
        return {
            supported: false,
            format: null,
            changed: false,
            removedItems: [],
            cleanBuffer: buffer
        };
    }

    let result;
    if (format === 'jpeg') result = sanitiseJpeg(buffer);
    else if (format === 'png') result = sanitisePng(buffer);
    else if (format === 'webp') result = sanitiseWebp(buffer);
    else if (format === 'svg') result = sanitiseSvg(buffer);
    else result = sanitisePdf(buffer);

    return {
        supported: true,
        format,
        changed: Boolean(result.changed),
        removedItems: Array.isArray(result.removedItems) ? result.removedItems : [],
        cleanBuffer: result.cleanBuffer,
        error: result.error || null
    };
}

async function writeFileAtomic0o600(destPath, buffer) {
    await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`;
    const fh = await fs.promises.open(tmpPath, 'w', 0o600);
    try {
        await fh.writeFile(buffer);
        await fh.sync();
    } finally {
        await fh.close();
    }
    if (process.platform !== 'win32') {
        await fs.promises.chmod(tmpPath, 0o600);
    }
    await fs.promises.rename(tmpPath, destPath);
    await stripExecBits(destPath).catch(() => {});
}

async function sanitiseFileToCopy(srcPath, { destPath = '', fileName = '', maxBytes = MAX_CDR_BYTES } = {}) {
    if (!srcPath || typeof srcPath !== 'string') {
        const err = new Error('Source path is required.');
        err.code = 'INVALID_SOURCE_FILE';
        throw err;
    }

    let st;
    try {
        st = await fs.promises.lstat(srcPath);
    } catch {
        const err = new Error('Source file does not exist.');
        err.code = 'INVALID_SOURCE_FILE';
        throw err;
    }

    if (st.isSymbolicLink() || !st.isFile()) {
        const err = new Error('CDR sanitisation only accepts regular non-symlink files.');
        err.code = 'INVALID_SOURCE_FILE';
        throw err;
    }
    if (st.size > maxBytes) {
        const err = new Error(`File exceeds the ${maxBytes}-byte CDR limit.`);
        err.code = 'FILE_TOO_LARGE';
        throw err;
    }

    const inputBuffer = await fs.promises.readFile(srcPath);
    const result = sanitiseBuffer(inputBuffer, { fileName: fileName || srcPath, maxBytes });
    if (!result.supported) {
        return {
            supported: false,
            format: null,
            changed: false,
            removedItems: [],
            destPath: null
        };
    }
    if (result.error) {
        const err = new Error(`Malformed ${result.format.toUpperCase()} structure (${result.error}).`);
        err.code = result.error;
        throw err;
    }

    const targetPath = destPath && typeof destPath === 'string'
        ? path.resolve(destPath)
        : buildCleanCopyPath(srcPath);
    if (path.resolve(targetPath) === path.resolve(srcPath)) {
        const err = new Error('CDR output path must differ from the source file.');
        err.code = 'INVALID_DEST_PATH';
        throw err;
    }

    await writeFileAtomic0o600(targetPath, result.cleanBuffer);
    return {
        supported: true,
        format: result.format,
        changed: result.changed,
        removedItems: result.removedItems,
        destPath: targetPath,
        bytesIn: inputBuffer.length,
        bytesOut: result.cleanBuffer.length
    };
}

module.exports = {
    MAX_CDR_BYTES,
    CDR_SUPPORTED_EXTENSIONS,
    isCdrSupportedExtension,
    detectCdrFormat,
    buildCleanCopyPath,
    sanitiseBuffer,
    sanitiseFileToCopy
};
