// main/sentinel/dissectors/macos.js
// Pure-JS bounded dissector for macOS .dmg, .pkg (XAR), .command, AppleScript, and Gatekeeper-bypass lures

'use strict';

const zlib = require('node:zlib');
const path = require('node:path');

const MAX_SCRIPT_BYTES = 1024 * 1024;
const MAX_DMG_SCAN_WINDOW = 256 * 1024;
const MAX_XAR_TOC_COMPRESSED = 2 * 1024 * 1024;
const MAX_XAR_TOC_UNCOMPRESSED = 4 * 1024 * 1024;

const DMG_LURE_PATTERNS = [
    { re: /\bxattr\s+(?:-[a-z]*[dc][a-z]*\s+|[^\n]*com\.apple\.quarantine)/i, label: 'xattr quarantine removal' },
    { re: /\bspctl\s+--master-disable\b/i, label: 'spctl --master-disable' },
    { re: /\bosascript\b/i, label: 'osascript invocation' },
    { re: /\bdo\s+shell\s+script\b/i, label: 'AppleScript do shell script' },
    { re: /[^\s/\\]+\.command\b/i, label: '.command launcher reference' }
];

const PKG_INSTALL_SCRIPT_RE = /<(?:name|file)[^>]*>[^<]*(?:preinstall|postinstall)[^<]*<\/(?:name|file)>|\b(?:preinstall|postinstall)\b/i;
const PKG_HIGH_RISK_MARKER_RE = /\b(?:xattr\s+[^\n]*com\.apple\.quarantine|osascript|curl|wget|base64\s+-d)\b/i;

const XATTR_QUARANTINE_RE = /\bxattr\b[^\n]*(?:com\.apple\.quarantine|\s-(?:[a-z]*c[a-z]*r|[a-z]*r[a-z]*c)\b)/i;
const SPCTL_DISABLE_RE = /\bspctl\b[^\n]*--master-disable\b/i;
const OSASCRIPT_RE = /\bosascript\b(?:\s+-e\b)?/i;
const DO_SHELL_SCRIPT_RE = /\bdo\s+shell\s+script\s+(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/gi;
const ADMIN_PRIVS_RE = /\bwith\s+administrator\s+privileges\b/i;
const SHELL_FETCH_RE = /\b(?:curl|wget|base64|chmod\s+\+x|\/bin\/(?:sh|bash|zsh)|python3?)\b/i;

const AMOS_DIALOG_RE = /\bdisplay\s+dialog\b[^\n]*\bwith\s+hidden\s+answer\b/i;
const KEYCHAIN_DUMP_RE = /\bsecurity\s+(?:find-(?:generic|internet)-password|dump-keychain)\b/i;
const MACOS_STEALER_PATHS_RE = /Library\/(?:Keychains\/login\.keychain|Application Support\/(?:Google\/Chrome|BraveSoftware|Firefox|Exodus|Electrum))/i;
const STAGING_EXFIL_RE = /\b(?:zip|tar|ditto|curl|scp)\b/i;

function toBuffer(input) {
    if (Buffer.isBuffer(input)) return input;
    if (input instanceof Uint8Array) {
        return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    }
    return Buffer.alloc(0);
}

function readU64BEBounded(buf, offset) {
    if (offset < 0 || offset + 8 > buf.length) return null;
    const hi = buf.readUInt32BE(offset);
    const lo = buf.readUInt32BE(offset + 4);
    if (hi > 0x1FFFFF) return null;
    return (hi * 0x100000000) + lo;
}

function extractBoundedWindowText(buf, windowSize) {
    if (buf.length <= windowSize * 2) {
        return buf.toString('latin1');
    }
    const head = buf.subarray(0, windowSize).toString('latin1');
    const tail = buf.subarray(buf.length - windowSize).toString('latin1');
    return `${head}\n${tail}`;
}

function hasDmgKolyTrailer(buf) {
    if (buf.length < 512) return false;
    const off = buf.length - 512;
    return buf[off] === 0x6B && buf[off + 1] === 0x6F && buf[off + 2] === 0x6C && buf[off + 3] === 0x79;
}

function hasXarMagic(buf) {
    if (buf.length < 4) return false;
    return buf[0] === 0x78 && buf[1] === 0x61 && buf[2] === 0x72 && buf[3] === 0x21;
}

function inspectDmg(buf, fileName) {
    const findings = [];
    const text = extractBoundedWindowText(buf, MAX_DMG_SCAN_WINDOW);
    const hits = [];
    for (let i = 0; i < DMG_LURE_PATTERNS.length; i += 1) {
        if (DMG_LURE_PATTERNS[i].re.test(text)) {
            hits.push(DMG_LURE_PATTERNS[i].label);
        }
    }
    if (hits.length > 0) {
        findings.push({
            ruleId: 'SENTINEL-MAC-001',
            name: 'Suspicious macOS DMG Container Dropper Markers',
            category: 'macos-container',
            severity: 'High',
            stage: 'evasion',
            line: 1,
            explanation: `UDIF disk image (${path.basename(fileName || 'image.dmg')}) contains suspicious execution or Gatekeeper-bypass markers: ${hits.join(', ')}.`,
            snippet: hits.join(', ')
        });
    }
    return {
        format: 'dmg',
        findings,
        decodedLayers: [],
        metadata: { kolyTrailer: hasDmgKolyTrailer(buf), markerCount: hits.length }
    };
}

function inspectPkgXar(buf, fileName) {
    const findings = [];
    if (buf.length < 28) {
        findings.push({
            ruleId: 'SENTINEL-MAC-003',
            name: 'Malformed macOS PKG XAR Header',
            category: 'macos-container',
            severity: 'Medium',
            stage: 'evasion',
            line: 1,
            explanation: 'macOS .pkg archive is truncated before the 28-byte XAR header.',
            snippet: path.basename(fileName || 'package.pkg')
        });
        return { format: 'pkg', findings, decodedLayers: [], metadata: { malformedXar: true } };
    }

    const headerSize = buf.readUInt16BE(4);
    const tocCompressedLen = readU64BEBounded(buf, 8);
    const tocUncompressedLen = readU64BEBounded(buf, 16);

    const invalidBounds = (
        headerSize < 28 ||
        headerSize > 128 ||
        tocCompressedLen === null ||
        tocUncompressedLen === null ||
        tocCompressedLen === 0 ||
        tocCompressedLen > MAX_XAR_TOC_COMPRESSED ||
        tocUncompressedLen > MAX_XAR_TOC_UNCOMPRESSED ||
        headerSize + tocCompressedLen > buf.length
    );

    if (invalidBounds) {
        findings.push({
            ruleId: 'SENTINEL-MAC-003',
            name: 'Malformed or Oversized macOS PKG XAR TOC',
            category: 'macos-container',
            severity: 'Medium',
            stage: 'evasion',
            line: 1,
            explanation: 'macOS .pkg XAR Table of Contents has invalid or oversized bounds, preventing safe inspection.',
            snippet: `header=${headerSize}, tocCompressed=${tocCompressedLen}, tocUncompressed=${tocUncompressedLen}`
        });
        return { format: 'pkg', findings, decodedLayers: [], metadata: { malformedXar: true } };
    }

    let tocXml = '';
    try {
        const tocSlice = buf.subarray(headerSize, headerSize + tocCompressedLen);
        const inflated = zlib.inflateSync(tocSlice, { maxOutputLength: MAX_XAR_TOC_UNCOMPRESSED });
        tocXml = inflated.toString('utf8');
    } catch {
        findings.push({
            ruleId: 'SENTINEL-MAC-003',
            name: 'Corrupt macOS PKG XAR TOC Stream',
            category: 'macos-container',
            severity: 'Medium',
            stage: 'evasion',
            line: 1,
            explanation: 'Failed to decompress the XAR Table of Contents inside this macOS .pkg archive.',
            snippet: path.basename(fileName || 'package.pkg')
        });
        return { format: 'pkg', findings, decodedLayers: [], metadata: { malformedXar: true } };
    }

    const hasInstallScript = PKG_INSTALL_SCRIPT_RE.test(tocXml);
    if (hasInstallScript) {
        const payloadWindow = extractBoundedWindowText(buf.subarray(headerSize + tocCompressedLen), MAX_DMG_SCAN_WINDOW);
        const highRisk = PKG_HIGH_RISK_MARKER_RE.test(payloadWindow) || PKG_HIGH_RISK_MARKER_RE.test(tocXml);
        findings.push({
            ruleId: 'SENTINEL-MAC-002',
            name: 'macOS PKG Installer Script Detected',
            category: 'execution',
            severity: highRisk ? 'High' : 'Medium',
            stage: 'execution',
            line: 1,
            explanation: highRisk
                ? 'macOS .pkg contains preinstall/postinstall scripts paired with remote fetch, osascript, or quarantine-bypass markers.'
                : 'macOS .pkg contains preinstall or postinstall scripts that execute automatically during installation.',
            snippet: path.basename(fileName || 'package.pkg')
        });
    }

    return {
        format: 'pkg',
        findings,
        decodedLayers: [],
        metadata: { headerSize, tocCompressedLen, tocUncompressedLen, hasInstallScript }
    };
}

/**
 * Dissect macOS .dmg and .pkg containers with strict size bounds.
 * @param {Buffer|Uint8Array} buffer
 * @param {{ fileName?: string }} [options]
 */
function dissectMacOsContainer(buffer, { fileName = '' } = {}) {
    const buf = toBuffer(buffer);
    const ext = path.extname(String(fileName || '')).toLowerCase();

    if (hasXarMagic(buf) || ext === '.pkg') {
        return inspectPkgXar(buf, fileName);
    }
    if (hasDmgKolyTrailer(buf) || ext === '.dmg') {
        return inspectDmg(buf, fileName);
    }

    return { format: 'unknown', findings: [], decodedLayers: [], metadata: {} };
}

function findMatchingLine(lines, regex) {
    for (let i = 0; i < lines.length; i += 1) {
        if (regex.test(lines[i])) {
            return { line: i + 1, snippet: lines[i].trim().slice(0, 160) };
        }
    }
    return { line: 1, snippet: '' };
}

/**
 * Analyse macOS .command, AppleScript, and Gatekeeper-bypass script lures.
 * @param {string} text
 * @param {{ fileName?: string }} [options]
 */
function analyseMacOsScript(text, { fileName = '' } = {}) {
    const input = String(text || '').slice(0, MAX_SCRIPT_BYTES);
    const lines = input.split(/\r?\n/);
    const findings = [];
    const extractedPayloads = [];
    const stages = new Set();

    if (XATTR_QUARANTINE_RE.test(input) || SPCTL_DISABLE_RE.test(input)) {
        const hit = findMatchingLine(lines, XATTR_QUARANTINE_RE.test(input) ? XATTR_QUARANTINE_RE : SPCTL_DISABLE_RE);
        stages.add('evasion');
        findings.push({
            ruleId: 'SENTINEL-MAC-004',
            name: 'macOS Gatekeeper Quarantine Bypass',
            category: 'defence-evasion',
            severity: 'High',
            stage: 'evasion',
            line: hit.line,
            explanation: 'Removes com.apple.quarantine extended attributes or disables Gatekeeper assessment via spctl.',
            snippet: hit.snippet || path.basename(fileName || 'script')
        });
    }

    const hasDoShell = /\bdo\s+shell\s+script\b/i.test(input);
    const hasOsascript = OSASCRIPT_RE.test(input);
    if (hasDoShell || (hasOsascript && (SHELL_FETCH_RE.test(input) || ADMIN_PRIVS_RE.test(input)))) {
        const hit = findMatchingLine(lines, hasDoShell ? /\bdo\s+shell\s+script\b/i : OSASCRIPT_RE);
        stages.add('execution');
        findings.push({
            ruleId: 'SENTINEL-MAC-005',
            name: 'macOS AppleScript / osascript Shell Execution',
            category: 'execution',
            severity: (SHELL_FETCH_RE.test(input) || ADMIN_PRIVS_RE.test(input)) ? 'High' : 'Medium',
            stage: 'execution',
            line: hit.line,
            explanation: 'Uses osascript or AppleScript "do shell script" to invoke shell commands.',
            snippet: hit.snippet
        });

        DO_SHELL_SCRIPT_RE.lastIndex = 0;
        let m;
        while ((m = DO_SHELL_SCRIPT_RE.exec(input)) !== null) {
            const rawCmd = (m[1] || m[2] || '').replace(/\\(["'\\])/g, '$1').trim();
            if (rawCmd.length >= 4) {
                extractedPayloads.push({
                    method: 'applescript-shell',
                    raw: rawCmd,
                    line: 1
                });
            }
            if (extractedPayloads.length >= 10) break;
        }
        DO_SHELL_SCRIPT_RE.lastIndex = 0;
    }

    const hasAmosDialog = AMOS_DIALOG_RE.test(input);
    const hasKeychainDump = KEYCHAIN_DUMP_RE.test(input);
    const hasStealerPaths = MACOS_STEALER_PATHS_RE.test(input) && STAGING_EXFIL_RE.test(input);
    if (hasAmosDialog || hasKeychainDump || hasStealerPaths) {
        const targetRe = hasAmosDialog ? AMOS_DIALOG_RE : (hasKeychainDump ? KEYCHAIN_DUMP_RE : MACOS_STEALER_PATHS_RE);
        const hit = findMatchingLine(lines, targetRe);
        stages.add('exfiltration');
        findings.push({
            ruleId: 'SENTINEL-MAC-006',
            name: 'macOS Credential & Infostealer Staging Lure',
            category: 'credential-access',
            severity: 'Critical',
            stage: 'exfiltration',
            line: hit.line,
            explanation: 'Matches macOS infostealer patterns (hidden password prompt, Keychain extraction, or browser/wallet staging).',
            snippet: hit.snippet
        });
    }

    return {
        parsed: true,
        findings,
        extractedPayloads,
        stages
    };
}

module.exports = {
    MAX_SCRIPT_BYTES,
    MAX_DMG_SCAN_WINDOW,
    MAX_XAR_TOC_COMPRESSED,
    MAX_XAR_TOC_UNCOMPRESSED,
    dissectMacOsContainer,
    analyseMacOsScript
};
