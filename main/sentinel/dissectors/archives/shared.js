// main/sentinel/dissectors/archives/shared.js
// Shared constants, bounds, and entry metadata inspection for archive dissectors

'use strict';

const path = require('node:path');
const { YaraEngine } = require('../../signatures/yaraEngine');
const { loadMergedBaselineRules } = require('../../feeds');
const { inspectFilenameSpoofing } = require('../binary');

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

module.exports = {
    MAX_ENTRIES,
    MAX_NESTING_DEPTH,
    MAX_EXTRACTED_SCRIPTS,
    MAX_EXTRACTED_MANIFESTS,
    MAX_NODE_MODULES_ALERTS,
    MAX_ENTRY_UNCOMPRESSED_BYTES,
    MAX_GZIP_TAR_BYTES,
    ZIP_BOMB_RATIO,
    ZIP_BOMB_TOTAL_BYTES,
    NODE_MODULES_RE,
    MANIFEST_BASENAMES,
    SCRIPT_EXTENSIONS,
    ARCHIVE_EXTENSIONS,
    getArchiveYara,
    toBuffer,
    isPathTraversal,
    isArchivePayload,
    inspectEntryMetadata
};
