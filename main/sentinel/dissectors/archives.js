// main/sentinel/dissectors/archives.js
// Orchestrator facade for ZIP, TAR, .tar.gz, .deb, and .rpm container dissectors

'use strict';

const path = require('node:path');
const { analyseScript } = require('../scripts/index');
const { analyseManifest, detectManifestType } = require('../supplyChain/manifestParser');
const { dissectBinary, detectBinaryMagic } = require('./binary');
const { dissectMacOsContainer } = require('./macos');
const { dissectWindowsContainer } = require('./windowsContainers');
const {
    MAX_ENTRIES,
    MAX_NESTING_DEPTH,
    MAX_EXTRACTED_SCRIPTS,
    MAX_EXTRACTED_MANIFESTS,
    MAX_NODE_MODULES_ALERTS,
    MAX_ENTRY_UNCOMPRESSED_BYTES,
    ZIP_BOMB_RATIO,
    ZIP_BOMB_TOTAL_BYTES,
    NODE_MODULES_RE,
    MANIFEST_BASENAMES,
    SCRIPT_EXTENSIONS,
    getArchiveYara,
    toBuffer,
    isArchivePayload
} = require('./archives/shared');
const { parseZipEntries, extractZipEntry, inspectZipArchive } = require('./archives/zipParser');
const { inspectTarOrGzip } = require('./archives/tarParser');
const { inspectDebPackage, inspectRpmPackage } = require('./archives/packageArchives');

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

function dissectArchive(buffer, { fileName = '', depth = 0 } = {}) {
    const buf = toBuffer(buffer);

    if (buf.length >= 8 && buf.toString('ascii', 0, 8) === '!<arch>\n') {
        return inspectDebPackage(buf, fileName);
    }
    if (buf.length >= 96 && buf[0] === 0xED && buf[1] === 0xAB && buf[2] === 0xEE && buf[3] === 0xDB) {
        return inspectRpmPackage(buf, fileName);
    }
    if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) {
        return inspectZipArchive(buf, fileName, depth, inspectExtractedPayload);
    }
    if (
        (buf.length >= 2 && buf[0] === 0x1F && buf[1] === 0x8B) ||
        (buf.length >= 265 && buf.toString('ascii', 257, 262) === 'ustar') ||
        String(fileName || '').toLowerCase().endsWith('.tar')
    ) {
        return inspectTarOrGzip(buf, fileName, depth, inspectExtractedPayload);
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
