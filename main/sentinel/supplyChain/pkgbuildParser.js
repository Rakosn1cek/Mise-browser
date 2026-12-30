// main/sentinel/supplyChain/pkgbuildParser.js
// Pure-JS Arch Linux AUR PKGBUILD and .install supply-chain dissector

'use strict';

const { analyseScript } = require('../scripts/index');

const MAX_PKGBUILD_BYTES = 512 * 1024;
const RAW_IP_URL_RE = /^https?:\/\/(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:\/|$)/i;
const SHORTENER_HOST_RE = /^https?:\/\/(?:bit\.ly|tinyurl\.com|t\.co|is\.gd|rb\.gy|cutt\.ly|goo\.gl)\//i;
const VCS_SOURCE_RE = /^(?:git|hg|svn|bzr)\+|^(?:git|ssh):\/\/|\.git(?:$|#|\?)/i;
const REMOTE_HTTP_RE = /^https?:\/\//i;

const PKGBUILD_FUNC_RE = /^\s*(prepare|build|check|package(?:_[A-Za-z0-9_.+-]+)?)\s*\(\s*\)\s*\{/gm;
const INSTALL_HOOK_RE = /^\s*(pre_install|post_install|pre_upgrade|post_upgrade|pre_remove|post_remove)\s*\(\s*\)\s*\{/gm;

function lineNumberAt(text, index) {
    let line = 1;
    for (let i = 0; i < index; i += 1) {
        if (text.charCodeAt(i) === 0x0A) line += 1;
    }
    return line;
}

function extractBraceBlocks(text, headerRe) {
    const blocks = [];
    headerRe.lastIndex = 0;
    let m;
    while ((m = headerRe.exec(text)) !== null && blocks.length < 32) {
        const name = m[1];
        const startLine = lineNumberAt(text, m.index);
        let depth = 1;
        let i = headerRe.lastIndex;
        let inSingle = false;
        let inDouble = false;

        while (i < text.length && depth > 0) {
            const ch = text[i];
            if (ch === '\\' && !inSingle) {
                i += 2;
                continue;
            }
            if (ch === '\'' && !inDouble) inSingle = !inSingle;
            else if (ch === '"' && !inSingle) inDouble = !inDouble;
            else if (!inSingle && !inDouble) {
                if (ch === '{') depth += 1;
                else if (ch === '}') depth -= 1;
            }
            i += 1;
        }

        const body = text.slice(headerRe.lastIndex, Math.max(headerRe.lastIndex, i - 1));
        blocks.push({ name, line: startLine, body });
        headerRe.lastIndex = i;
    }
    headerRe.lastIndex = 0;
    return blocks;
}

function extractBashArrayEntries(text, varPrefixRe) {
    const entries = [];
    varPrefixRe.lastIndex = 0;
    let m;
    while ((m = varPrefixRe.exec(text)) !== null && entries.length < 64) {
        let i = varPrefixRe.lastIndex;
        let inSingle = false;
        let inDouble = false;
        while (i < text.length) {
            const ch = text[i];
            if (ch === '\\' && !inSingle) {
                i += 2;
                continue;
            }
            if (ch === '\'' && !inDouble) inSingle = !inSingle;
            else if (ch === '"' && !inSingle) inDouble = !inDouble;
            else if (!inSingle && !inDouble && ch === ')') break;
            i += 1;
        }
        const rawInner = text.slice(varPrefixRe.lastIndex, i);
        const startLine = lineNumberAt(text, m.index);
        const tokenRe = /'([^']*)'|"([^"]*)"|([^\s()]+)/g;
        let tm;
        while ((tm = tokenRe.exec(rawInner)) !== null && entries.length < 128) {
            const val = tm[1] !== undefined ? tm[1] : (tm[2] !== undefined ? tm[2] : tm[3]);
            if (val && !val.startsWith('#')) {
                entries.push({ value: val.trim(), line: startLine });
            }
        }
        varPrefixRe.lastIndex = i + 1;
    }
    varPrefixRe.lastIndex = 0;
    return entries;
}

function stripPkgbuildSourcePrefix(entry) {
    const idx = entry.indexOf('::');
    return idx !== -1 ? entry.slice(idx + 2) : entry;
}

function extractPkgNames(text) {
    const packages = [];
    const singleMatch = /^\s*pkgname=(?:'([^']+)'|"([^"]+)"|([A-Za-z0-9_.+-]+))/m.exec(text);
    if (singleMatch) {
        const name = singleMatch[1] || singleMatch[2] || singleMatch[3];
        if (name) {
            packages.push({ ecosystem: 'aur', name, line: lineNumberAt(text, singleMatch.index) });
        }
        return packages;
    }
    const arrEntries = extractBashArrayEntries(text, /^\s*pkgname=\(/gm);
    for (let i = 0; i < arrEntries.length; i += 1) {
        packages.push({ ecosystem: 'aur', name: arrEntries[i].value, line: arrEntries[i].line });
    }
    return packages;
}

function analyseFunctionHooks(text, headerRe, ruleId, fileName, findings, decodedLayers, labelPrefix) {
    const blocks = extractBraceBlocks(text, headerRe);
    for (let i = 0; i < blocks.length; i += 1) {
        const blk = blocks[i];
        if (!blk.body.trim()) continue;
        const res = analyseScript(blk.body, {
            profile: 'shell',
            fileName: `${fileName}:${blk.name}()`
        });
        if (Array.isArray(res.decodedLayers)) {
            for (let k = 0; k < res.decodedLayers.length; k += 1) {
                decodedLayers.push(res.decodedLayers[k]);
            }
        }
        if (res.findings.length > 0) {
            let hasCritical = false;
            let hasElevated = false;
            for (let k = 0; k < res.findings.length; k += 1) {
                const rawFinding = res.findings[k];
                const finding = (ruleId === 'SENTINEL-AUR-001' && rawFinding.ruleId === 'SENTINEL-SH-004')
                    ? {
                        ...rawFinding,
                        explanation: `Marks a file as executable via chmod inside ${blk.name}(). Routine when installing packaged binaries; verify it only targets $pkgdir or build outputs rather than downloaded payloads.`,
                        mitigation: 'Verify that chmod only applies to intended build outputs inside $pkgdir and is not paired with remote payload downloads.'
                    }
                    : rawFinding;
                findings.push(finding);
                if (finding.severity === 'Critical') hasCritical = true;
                if (finding.severity === 'Medium' || finding.severity === 'High' || finding.severity === 'Critical') {
                    hasElevated = true;
                }
            }
            if (hasElevated) {
                findings.push({
                    ruleId,
                    name: `${labelPrefix} (${blk.name})`,
                    category: 'supply-chain',
                    severity: hasCritical ? 'Critical' : 'High',
                    stage: 'execution',
                    line: blk.line,
                    explanation: `AUR ${labelPrefix.toLowerCase()} "${blk.name}()" executes suspicious shell commands.`,
                    snippet: blk.body.trim().slice(0, 140)
                });
            }
        }
    }
}

/**
 * Analyse an Arch Linux AUR PKGBUILD statically.
 * @param {string} text
 * @param {{ fileName?: string }} [options]
 */
function analysePkgbuild(text, { fileName = 'PKGBUILD' } = {}) {
    const input = String(text || '').slice(0, MAX_PKGBUILD_BYTES);
    const findings = [];
    const decodedLayers = [];
    const packages = extractPkgNames(input);

    analyseFunctionHooks(
        input,
        PKGBUILD_FUNC_RE,
        'SENTINEL-AUR-001',
        fileName,
        findings,
        decodedLayers,
        'Malicious PKGBUILD Function Body'
    );

    const sources = extractBashArrayEntries(input, /^\s*source(?:_[A-Za-z0-9_]+)?=\(/gm);
    const checksums = extractBashArrayEntries(input, /^\s*(?:sha256|sha512|b2|md5)sums(?:_[A-Za-z0-9_]+)?=\(/gm);

    for (let i = 0; i < sources.length; i += 1) {
        const rawUrl = stripPkgbuildSourcePrefix(sources[i].value);
        const line = sources[i].line;

        if (RAW_IP_URL_RE.test(rawUrl) || SHORTENER_HOST_RE.test(rawUrl)) {
            findings.push({
                ruleId: 'SENTINEL-AUR-002',
                name: 'Suspicious AUR PKGBUILD Source URL',
                category: 'supply-chain',
                severity: 'High',
                stage: 'staging',
                line,
                explanation: `PKGBUILD source=() fetches from a raw IP address or URL shortener (${rawUrl}).`,
                snippet: rawUrl.slice(0, 140)
            });
        } else if (rawUrl.toLowerCase().startsWith('http://')) {
            findings.push({
                ruleId: 'SENTINEL-AUR-002',
                name: 'Insecure Cleartext HTTP PKGBUILD Source URL',
                category: 'supply-chain',
                severity: 'Medium',
                stage: 'staging',
                line,
                explanation: `PKGBUILD source=() fetches over unencrypted HTTP (${rawUrl}).`,
                snippet: rawUrl.slice(0, 140)
            });
        }

        const isRemoteNonVcs = REMOTE_HTTP_RE.test(rawUrl) && !VCS_SOURCE_RE.test(rawUrl);
        if (isRemoteNonVcs && checksums[i] && checksums[i].value === 'SKIP') {
            findings.push({
                ruleId: 'SENTINEL-AUR-003',
                name: 'Unverified SKIP Checksum on Remote AUR Source',
                category: 'supply-chain',
                severity: 'Medium',
                stage: 'evasion',
                line: checksums[i].line,
                explanation: `Remote non-VCS source (${rawUrl}) uses 'SKIP' instead of a cryptographic checksum.`,
                snippet: `${rawUrl} -> SKIP`.slice(0, 140)
            });
        }
    }

    const installAssign = /^\s*install=(?:'([^']+)'|"([^"]+)"|([^\s#]+))/m.exec(input);
    if (installAssign) {
        const installTarget = installAssign[1] || installAssign[2] || installAssign[3] || '';
        if (installTarget.includes('..') || installTarget.startsWith('/') || /\$\(|`/.test(installTarget)) {
            findings.push({
                ruleId: 'SENTINEL-AUR-005',
                name: 'Unsafe PKGBUILD install= Script Path',
                category: 'supply-chain',
                severity: 'High',
                stage: 'evasion',
                line: lineNumberAt(input, installAssign.index),
                explanation: `PKGBUILD install= points outside the package directory or uses command substitution (${installTarget}).`,
                snippet: installTarget.slice(0, 140)
            });
        }
    }

    return { manifestType: 'PKGBUILD', findings, decodedLayers, packages };
}

/**
 * Analyse an Arch Linux AUR .install scriptlet statically.
 * @param {string} text
 * @param {{ fileName?: string }} [options]
 */
function analyseAurInstall(text, { fileName = 'package.install' } = {}) {
    const input = String(text || '').slice(0, MAX_PKGBUILD_BYTES);
    const findings = [];
    const decodedLayers = [];

    analyseFunctionHooks(
        input,
        INSTALL_HOOK_RE,
        'SENTINEL-AUR-004',
        fileName,
        findings,
        decodedLayers,
        'Dangerous AUR .install Hook'
    );

    return { manifestType: 'aur-install', findings, decodedLayers, packages: [] };
}

module.exports = {
    MAX_PKGBUILD_BYTES,
    analysePkgbuild,
    analyseAurInstall
};
