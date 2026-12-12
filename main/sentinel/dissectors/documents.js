// engine/dissectors/documents.js
// Pure-JS dissector for PDF, OLE2/OOXML Office macros, and HTML smuggling payloads

'use strict';

const zlib = require('node:zlib');
const path = require('node:path');
const { analyseScript } = require('../scripts/index');
const { parseZipEntries, extractZipEntry } = require('./archives');

const MAX_PDF_SCAN_BYTES = 8 * 1024 * 1024;
const MAX_PDF_STREAM_OUT = 1024 * 1024;
const MAX_RELS_BYTES = 262144;

const OOXML_EXTENSIONS = new Set(['.docx', '.docm', '.xlsx', '.xlsm', '.pptx', '.pptm']);
const MACRO_FREE_OOXML = new Set(['.docx', '.xlsx', '.pptx']);
const HTML_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.svg', '.hta']);

function toBuffer(input) {
    if (Buffer.isBuffer(input)) return input;
    if (input instanceof Uint8Array) {
        return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    }
    return Buffer.alloc(0);
}

function normalisePdfHexNames(text) {
    return text.replace(/\/([A-Za-z0-9_#]+)/g, (full, name) => {
        if (!name.includes('#')) return full;
        return '/' + name.replace(/#([0-9a-fA-F]{2})/g, (_, hex) => {
            const code = parseInt(hex, 16);
            return (code >= 0x20 && code <= 0x7E) ? String.fromCharCode(code) : '';
        });
    });
}

function decodePdfLiteralString(raw) {
    return raw
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\');
}

function decodePdfHexString(hex) {
    const clean = hex.replace(/\s+/g, '');
    if (clean.length < 4 || clean.length % 2 !== 0) return '';
    try {
        return Buffer.from(clean, 'hex').toString('utf8');
    } catch {
        return '';
    }
}

function extractPdfJsPayloads(buf, normText) {
    const payloads = [];
    const seen = new Set();

    // 1. Inline /JS (...) literal strings
    const litRe = /\/JS\s*\(([^)]{4,8192})\)/g;
    let m;
    while ((m = litRe.exec(normText)) !== null) {
        const code = decodePdfLiteralString(m[1]).trim();
        if (code && !seen.has(code)) {
            seen.add(code);
            payloads.push(code);
        }
    }

    // 2. Inline /JS <hex> strings
    const hexRe = /\/JS\s*<([0-9a-fA-F\s]{8,16384})>/g;
    while ((m = hexRe.exec(normText)) !== null) {
        const code = decodePdfHexString(m[1]).trim();
        if (code && !seen.has(code)) {
            seen.add(code);
            payloads.push(code);
        }
    }

    // 3. Stream objects referenced by /JS or /JavaScript or containing FlateDecode JS (linear scan)
    const scanLen = Math.min(buf.length, MAX_PDF_SCAN_BYTES);
    const rawLatin = buf.subarray(0, scanLen).toString('latin1');
    let searchPos = 0;
    while (searchPos < rawLatin.length) {
        const streamIdx = rawLatin.indexOf('stream', searchPos);
        if (streamIdx === -1) break;

        let bodyStart = streamIdx + 6;
        if (rawLatin[bodyStart] === '\r') bodyStart += 1;
        if (rawLatin[bodyStart] !== '\n') {
            searchPos = streamIdx + 6;
            continue;
        }
        bodyStart += 1;

        const endIdx = rawLatin.indexOf('endstream', bodyStart);
        if (endIdx === -1) break;

        const dictStart = Math.max(0, streamIdx - 512);
        const headerNorm = normalisePdfHexNames(rawLatin.slice(dictStart, streamIdx));
        const isJsObj = /\/(?:JavaScript|JS)\b/.test(headerNorm);
        const isFlate = /\/FlateDecode\b/.test(headerNorm);

        let bodyEnd = endIdx;
        if (bodyEnd > bodyStart && rawLatin[bodyEnd - 1] === '\n') bodyEnd -= 1;
        if (bodyEnd > bodyStart && rawLatin[bodyEnd - 1] === '\r') bodyEnd -= 1;

        let decoded = '';
        if (isFlate && bodyEnd > bodyStart && (bodyEnd - bodyStart) <= MAX_PDF_STREAM_OUT) {
            try {
                const slice = buf.subarray(bodyStart, bodyEnd);
                decoded = zlib.inflateSync(slice, { maxOutputLength: MAX_PDF_STREAM_OUT }).toString('utf8');
            } catch {
                decoded = '';
            }
        } else if (isJsObj && bodyEnd > bodyStart) {
            decoded = rawLatin.slice(bodyStart, Math.min(bodyEnd, bodyStart + MAX_PDF_STREAM_OUT));
        }

        if (decoded && (isJsObj || /\b(eval|app\.launchURL|exportDataObject|util\.printf|this\.submitForm)\b/i.test(decoded))) {
            const trimmed = decoded.trim();
            if (trimmed && !seen.has(trimmed)) {
                seen.add(trimmed);
                payloads.push(trimmed);
            }
        }

        searchPos = endIdx + 9;
    }

    return payloads;
}

function inspectPdf(buf, fileName) {
    const findings = [];
    const decodedLayers = [];
    const metadata = {
        hasJavaScript: false,
        hasAutoAction: false,
        hasLaunch: false,
        hasEmbeddedFile: false,
        suspiciousUris: []
    };

    const rawSlice = buf.subarray(0, Math.min(buf.length, MAX_PDF_SCAN_BYTES));
    const normText = normalisePdfHexNames(rawSlice.toString('latin1'));

    const hasJs = /\/(?:JavaScript|JS)\b/.test(normText);
    const hasAuto = /\/(?:OpenAction|AA)\b/.test(normText);
    const hasLaunch = /\/Launch\b/.test(normText);
    const hasEmbedded = /\/EmbeddedFile\b/.test(normText);

    metadata.hasJavaScript = hasJs;
    metadata.hasAutoAction = hasAuto;
    metadata.hasLaunch = hasLaunch;
    metadata.hasEmbeddedFile = hasEmbedded;

    if (hasJs && hasAuto) {
        findings.push({
            ruleId: 'SENTINEL-DOC-PDF-006',
            name: 'PDF Auto-Executing JavaScript Payload',
            category: 'pdf-exploit',
            severity: 'Critical',
            stage: 'execution',
            line: 1,
            explanation: 'PDF combines automatic action triggers (/OpenAction or /AA) with embedded JavaScript.',
            snippet: '/OpenAction + /JavaScript'
        });
    } else {
        if (hasJs) {
            findings.push({
                ruleId: 'SENTINEL-DOC-PDF-001',
                name: 'Embedded PDF JavaScript',
                category: 'pdf-script',
                severity: 'High',
                stage: 'execution',
                line: 1,
                explanation: 'PDF contains /JavaScript or /JS action objects.',
                snippet: '/JavaScript'
            });
        }
        if (hasAuto) {
            findings.push({
                ruleId: 'SENTINEL-DOC-PDF-002',
                name: 'PDF Automatic Action Trigger',
                category: 'pdf-action',
                severity: 'Medium',
                stage: 'execution',
                line: 1,
                explanation: 'PDF defines /OpenAction or /AA automatic triggers executed on document open.',
                snippet: '/OpenAction'
            });
        }
    }

    if (hasLaunch) {
        findings.push({
            ruleId: 'SENTINEL-DOC-PDF-003',
            name: 'PDF External Application Launch Action',
            category: 'pdf-exploit',
            severity: 'Critical',
            stage: 'execution',
            line: 1,
            explanation: 'PDF contains a /Launch action capable of executing external system commands.',
            snippet: '/Launch'
        });
    }

    if (hasEmbedded) {
        findings.push({
            ruleId: 'SENTINEL-DOC-PDF-004',
            name: 'PDF Embedded File Attachment',
            category: 'pdf-attachment',
            severity: 'Medium',
            stage: 'staging',
            line: 1,
            explanation: 'PDF embeds an attached file stream (/EmbeddedFile).',
            snippet: '/EmbeddedFile'
        });
    }

    const uriRe = /\/URI\s*\(([^)]{1,1024})\)/g;
    let uriMatch;
    while ((uriMatch = uriRe.exec(normText)) !== null) {
        const uri = uriMatch[1].trim();
        if (
            /^(?:javascript|file|data):/i.test(uri) ||
            /^https?:\/\/\d{1,3}(?:\.\d{1,3}){3}\b/i.test(uri) ||
            /%[0-9a-fA-F]{2}.*%[0-9a-fA-F]{2}/.test(uri)
        ) {
            metadata.suspiciousUris.push(uri);
        }
    }
    if (metadata.suspiciousUris.length > 0) {
        findings.push({
            ruleId: 'SENTINEL-DOC-PDF-005',
            name: 'Suspicious PDF URI Action',
            category: 'pdf-uri',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: `PDF contains suspicious /URI target: ${metadata.suspiciousUris[0].slice(0, 100)}.`,
            snippet: metadata.suspiciousUris[0].slice(0, 120)
        });
    }

    const jsPayloads = extractPdfJsPayloads(rawSlice, normText);
    for (let i = 0; i < jsPayloads.length && i < 10; i += 1) {
        decodedLayers.push({
            depth: 1,
            method: 'pdf-js-extract',
            text: jsPayloads[i]
        });
        const res = analyseScript(jsPayloads[i], {
            profile: 'javascript',
            fileName: `${fileName || 'document.pdf'}:pdf-js`
        });
        for (let k = 0; k < res.findings.length; k += 1) {
            findings.push(res.findings[k]);
        }
        for (let k = 0; k < res.decodedLayers.length; k += 1) {
            decodedLayers.push(res.decodedLayers[k]);
        }
    }

    return {
        format: 'pdf',
        findings,
        decodedLayers,
        metadata
    };
}

function inspectOle2(buf) {
    const findings = [];
    const metadata = {
        hasVbaMacros: false,
        hasAutoExec: false,
        markers: []
    };

    const vbaUtf16 = Buffer.from('VBA', 'utf16le');
    const vbaProjUtf16 = Buffer.from('_VBA_PROJECT', 'utf16le');
    const macrosUtf16 = Buffer.from('Macros', 'utf16le');

    if (buf.indexOf(vbaUtf16) !== -1 || buf.indexOf(vbaProjUtf16) !== -1 || buf.indexOf(macrosUtf16) !== -1) {
        metadata.hasVbaMacros = true;
        metadata.markers.push('UTF-16LE VBA stream');
    }

    const ascii = buf.toString('latin1');
    if (/_VBA_PROJECT\b/.test(ascii)) {
        metadata.hasVbaMacros = true;
        metadata.markers.push('_VBA_PROJECT');
    }

    const autoRe = /\b(AutoOpen|AutoExec|Auto_Open|Document_Open|Workbook_Open|WScript\.Shell|CreateObject)\b/i;
    const autoMatch = autoRe.exec(ascii);
    if (autoMatch) {
        metadata.hasAutoExec = true;
        metadata.markers.push(autoMatch[1]);
    }

    if (metadata.hasVbaMacros && metadata.hasAutoExec) {
        findings.push({
            ruleId: 'SENTINEL-DOC-OLE-002',
            name: 'Auto-Executing OLE2 Office VBA Macro',
            category: 'macro',
            severity: 'Critical',
            stage: 'execution',
            line: 1,
            explanation: `OLE2 document contains VBA macro streams combined with auto-execution or shell markers (${metadata.markers.join(', ')}).`,
            snippet: metadata.markers.join(', ')
        });
    } else if (metadata.hasVbaMacros) {
        findings.push({
            ruleId: 'SENTINEL-DOC-OLE-001',
            name: 'Embedded OLE2 Office VBA Macro',
            category: 'macro',
            severity: 'High',
            stage: 'execution',
            line: 1,
            explanation: 'OLE2 compound document contains VBA macro storage streams.',
            snippet: metadata.markers.join(', ')
        });
    }

    return {
        format: 'ole2',
        findings,
        decodedLayers: [],
        metadata
    };
}

function inspectOoxml(buf, fileName) {
    const findings = [];
    const metadata = {
        hasVbaProject: false,
        externalRelationships: []
    };

    const parsed = parseZipEntries(buf);
    if (!parsed.valid) {
        return { format: 'ooxml', findings, decodedLayers: [], metadata };
    }

    const ext = path.extname(String(fileName || '').toLowerCase());
    const isMacroFreeExt = MACRO_FREE_OOXML.has(ext);

    for (let i = 0; i < parsed.entries.length; i += 1) {
        const entry = parsed.entries[i];
        const lowerName = entry.name.toLowerCase();

        if (path.basename(lowerName) === 'vbaproject.bin') {
            metadata.hasVbaProject = true;
            findings.push({
                ruleId: 'SENTINEL-DOC-OOXML-001',
                name: isMacroFreeExt ? 'Unexpected VBA Macro in Macro-Free OOXML Document' : 'Embedded OOXML VBA Macro Project',
                category: 'macro',
                severity: isMacroFreeExt ? 'Critical' : 'High',
                stage: 'execution',
                line: 1,
                explanation: `OOXML package contains "${entry.name}".`,
                snippet: entry.name
            });
        }

        if (lowerName.endsWith('.rels')) {
            const relRes = extractZipEntry(buf, entry, MAX_RELS_BYTES);
            if (!relRes.data) continue;
            const xml = relRes.data.toString('utf8');
            const relRe = /<Relationship\b[^>]*TargetMode\s*=\s*["']External["'][^>]*>/gi;
            let relMatch;
            while ((relMatch = relRe.exec(xml)) !== null) {
                const tag = relMatch[0];
                const targetMatch = /\bTarget\s*=\s*["']([^"']+)["']/i.exec(tag);
                const target = targetMatch ? targetMatch[1] : '';
                const isTemplateOrRemote =
                    /attachedTemplate|oleObject|externalLink/i.test(tag) ||
                    /^(?:https?|file|smb|ftp):|^\\\\/i.test(target);
                if (isTemplateOrRemote) {
                    metadata.externalRelationships.push(target);
                    findings.push({
                        ruleId: 'SENTINEL-DOC-OOXML-002',
                        name: 'OOXML External Template or Remote Relationship Injection',
                        category: 'external-template',
                        severity: 'Critical',
                        stage: 'staging',
                        line: 1,
                        explanation: `OOXML relationship "${entry.name}" references an external target (${target.slice(0, 100)}).`,
                        snippet: target.slice(0, 120)
                    });
                }
            }
        }
    }

    return {
        format: 'ooxml',
        findings,
        decodedLayers: [],
        metadata
    };
}

function inspectHtmlSmuggling(buf, fileName) {
    const text = buf.toString('utf8');
    const res = analyseScript(text, { profile: 'html', fileName });
    const findings = res.findings.slice();
    const decodedLayers = res.decodedLayers.slice();
    const ext = path.extname(String(fileName || '').toLowerCase());

    if (ext === '.hta' && /<script\b/i.test(text)) {
        findings.push({
            ruleId: 'SENTINEL-DOC-HTA-001',
            name: 'Windows HTML Application (.hta) Executable Script',
            category: 'lolbin',
            severity: 'High',
            stage: 'execution',
            line: 1,
            explanation: 'HTML Application (.hta) executes script blocks via mshta.exe with full desktop host privileges.',
            snippet: path.basename(fileName || 'payload.hta')
        });
    }

    if ((ext === '.svg' || /^\s*<svg\b/i.test(text)) && /<script\b/i.test(text)) {
        findings.push({
            ruleId: 'SENTINEL-DOC-SVG-001',
            name: 'Embedded Active Script Inside SVG Image',
            category: 'polyglot',
            severity: 'High',
            stage: 'execution',
            line: 1,
            explanation: 'SVG vector image embeds an active <script> element capable of executing JavaScript.',
            snippet: path.basename(fileName || 'image.svg')
        });
    }

    const commentRe = /<!--([\s\S]*?)-->/g;
    let cMatch;
    while ((cMatch = commentRe.exec(text)) !== null) {
        const b64Match = /\b([A-Za-z0-9+/]{32,}={0,2})\b/.exec(cMatch[1]);
        if (!b64Match) continue;
        try {
            const decoded = Buffer.from(b64Match[1], 'base64').toString('utf8');
            if (decoded && /[\x20-\x7E]{12,}/.test(decoded)) {
                decodedLayers.push({
                    depth: 1,
                    method: 'html-comment-base64',
                    text: decoded.slice(0, 4096)
                });
                findings.push({
                    ruleId: 'SENTINEL-DOC-HTML-002',
                    name: 'Encoded Base64 Payload Hidden Inside HTML Comment',
                    category: 'obfuscation',
                    severity: 'High',
                    stage: 'evasion',
                    line: 1,
                    explanation: 'HTML comment conceals a Base64-encoded payload commonly extracted via DOM comment traversal.',
                    snippet: b64Match[1].slice(0, 120)
                });
                break;
            }
        } catch {
            // Ignore malformed base64
        }
    }

    const hasEncodedBlob =
        /[A-Za-z0-9+/]{512,}={0,2}/.test(text) ||
        /\batob\s*\(/i.test(text) ||
        /\bUint8Array\b/.test(text) ||
        /data:application\/octet-stream;base64,/i.test(text);

    const hasFileSynthesis =
        /\bnew\s+Blob\s*\(/i.test(text) &&
        (/\bURL\.createObjectURL\b/i.test(text) || /\bmsSaveOrOpenBlob\b/i.test(text)) &&
        (/\bdownload\b/i.test(text) || /\.click\s*\(/i.test(text));

    const alreadyFlagged = findings.some((f) => f.category === 'smuggling' || f.category === 'html-smuggling');
    if (hasEncodedBlob && hasFileSynthesis && !alreadyFlagged) {
        findings.push({
            ruleId: 'SENTINEL-DOC-HTML-001',
            name: 'HTML Smuggling Payload Synthesis',
            category: 'html-smuggling',
            severity: 'Critical',
            stage: 'staging',
            line: 1,
            explanation: 'HTML document combines encoded binary data with client-side Blob/ObjectURL download synthesis.',
            snippet: 'Blob + URL.createObjectURL + download'
        });
    }

    return {
        format: 'html',
        findings,
        decodedLayers,
        metadata: {
            stages: res.stages
        }
    };
}

function isOoxmlZip(buf, fileName) {
    const ext = path.extname(String(fileName || '').toLowerCase());
    if (OOXML_EXTENSIONS.has(ext)) return true;
    if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) {
        const parsed = parseZipEntries(buf);
        if (parsed.valid) {
            return parsed.entries.some((e) => e.name === '[Content_Types].xml');
        }
    }
    return false;
}

function dissectDocument(buffer, { fileName = '' } = {}) {
    const buf = toBuffer(buffer);
    const ext = path.extname(String(fileName || '').toLowerCase());

    const headAscii = buf.subarray(0, Math.min(buf.length, 1024)).toString('latin1');
    if (headAscii.includes('%PDF-') || ext === '.pdf') {
        return inspectPdf(buf, fileName);
    }

    if (
        buf.length >= 8 &&
        buf[0] === 0xD0 && buf[1] === 0xCF && buf[2] === 0x11 && buf[3] === 0xE0 &&
        buf[4] === 0xA1 && buf[5] === 0xB1 && buf[6] === 0x1A && buf[7] === 0xE1
    ) {
        return inspectOle2(buf);
    }

    if (isOoxmlZip(buf, fileName)) {
        return inspectOoxml(buf, fileName);
    }

    if (
        HTML_EXTENSIONS.has(ext) ||
        /^\s*(?:<!doctype\s+html|<html|<svg)/i.test(headAscii) ||
        /<script\b/i.test(headAscii)
    ) {
        return inspectHtmlSmuggling(buf, fileName);
    }

    return {
        format: 'unknown',
        findings: [],
        decodedLayers: [],
        metadata: {}
    };
}

module.exports = {
    dissectDocument,
    inspectPdf,
    inspectOle2,
    inspectOoxml,
    inspectHtmlSmuggling,
    isOoxmlZip
};
