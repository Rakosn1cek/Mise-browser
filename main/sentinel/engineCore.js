// engine/index.js
// Lean facade for the Mise Sentinel signature and hash scanning core

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { AhoCorasick } = require('./signatures/ahoCorasick');
const { YaraEngine, parseHexPattern, encodeWide, parseCondition, evaluateCondition } = require('./signatures/yaraEngine');
const { HashIndex, hashBuffer, hashFile } = require('./signatures/hashIndex');
const { analyseScript, PROFILES, detectProfile } = require('./scripts/index');
const { shannonEntropy } = require('./scripts/entropy');
const { deobfuscateLayers } = require('./scripts/deobfuscator');
const { evaluateKillChain } = require('./scripts/killChain');
const { dissectBuffer, dissectBinary, dissectDocument, dissectArchive } = require('./dissectors/index');
const { createWorkerHarness } = require('./workerPool');
const { createQuarantineVault, stripExecBits } = require('./quarantine');
const { rewriteToRawUrl, fetchRemoteScript } = require('./remote');
const { detectOsAv, runOsAvScan } = require('./osAv');
const { extractPackagesFromScript, createIntelClient } = require('./intel');
const { verifySignedManifest, applySignedFeedUpdate } = require('./feeds');
const { scrubSensitiveUrl, isLocalOrPrivateHost, isRawIpHost } = require('./urlSafety');

const SEVERITY_WEIGHTS = {
    Critical: 60,
    High: 25,
    Medium: 10,
    Low: 5
};

const BASELINE_RULES_PATH = path.join(__dirname, 'rules', 'baseline-signatures.json');

function detectBasicFileType(buffer) {
    if (!(buffer instanceof Uint8Array) || buffer.length < 2) return 'any';

    if (buffer.length >= 4 && buffer[0] === 0x7F && buffer[1] === 0x45 && buffer[2] === 0x4C && buffer[3] === 0x46) {
        return 'elf';
    }
    if (buffer[0] === 0x4D && buffer[1] === 0x5A) {
        return 'pe';
    }
    if (buffer.length >= 4) {
        const magic32 = ((buffer[0] << 24) | (buffer[1] << 16) | (buffer[2] << 8) | buffer[3]) >>> 0;
        if (
            magic32 === 0xFEEDFACE ||
            magic32 === 0xFEEDFACF ||
            magic32 === 0xCEFAEDFE ||
            magic32 === 0xCFFAEDFE ||
            magic32 === 0xCAFEBABE
        ) {
            return 'macho';
        }
        if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46 && buffer[4] === 0x2D) {
            return 'pdf';
        }
        if (buffer[0] === 0x50 && buffer[1] === 0x4B && buffer[2] === 0x03 && buffer[3] === 0x04) {
            return 'zip';
        }
    }
    if (buffer[0] === 0x23 && buffer[1] === 0x21) {
        return 'script';
    }
    return 'any';
}

function loadBaselineRules() {
    const raw = fs.readFileSync(BASELINE_RULES_PATH, 'utf8');
    return JSON.parse(raw);
}

function computeVerdict(findings) {
    let score = 0;
    let hasCritical = false;
    let hasHigh = false;

    for (let i = 0; i < findings.length; i += 1) {
        const sev = findings[i].severity;
        score += SEVERITY_WEIGHTS[sev] || 0;
        if (sev === 'Critical') hasCritical = true;
        if (sev === 'High') hasHigh = true;
    }

    const cappedScore = Math.min(100, score);
    let verdict = 'clean';
    if (cappedScore > 60 || hasCritical) {
        verdict = 'danger';
    } else if (cappedScore >= 21 || hasHigh) {
        verdict = 'caution';
    }
    return { score: cappedScore, verdict };
}

function createSignatureScanner({ rules = loadBaselineRules(), hashIndex = null } = {}) {
    const yara = new YaraEngine();
    if (rules) {
        yara.loadRuleSet(rules);
        yara.compile();
    }

    function scanBufferWithDigest(buffer, digest, opts = {}) {
        const startNs = process.hrtime.bigint();
        const bytes = (buffer instanceof Uint8Array) ? buffer : Buffer.from(String(buffer || ''), 'utf8');
        const fileType = opts.fileType || detectBasicFileType(bytes);
        const findings = [];

        if (hashIndex && digest) {
            const hit = hashIndex.lookup(digest.bytes);
            if (hit.matched) {
                findings.push({
                    ruleId: 'SENTINEL-HASH-MATCH',
                    name: hit.label ? `Known Malware Hash: ${hit.label}` : 'Known Malware Hash Match',
                    category: 'hash-match',
                    severity: 'Critical',
                    explanation: 'File SHA-256 digest matches a known malicious hash in the local index.',
                    reference: '',
                    mitigation: 'Quarantine or delete this file immediately.',
                    matchedStrings: [hit.sha256]
                });
            }
        }

        const yaraResult = yara.scan(bytes, { fileType });
        for (let i = 0; i < yaraResult.matches.length; i += 1) {
            findings.push(yaraResult.matches[i]);
        }

        const { score, verdict } = computeVerdict(findings);
        const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

        return {
            sha256: digest ? digest.hex : null,
            fileType,
            score,
            verdict,
            findings,
            elapsedMs
        };
    }

    function scanBuffer(buffer, opts = {}) {
        const bytes = (buffer instanceof Uint8Array) ? buffer : Buffer.from(String(buffer || ''), 'utf8');
        const digest = hashBuffer(bytes);
        return scanBufferWithDigest(bytes, digest, opts);
    }

    async function scanFile(filePath, opts = {}) {
        const [buffer, digest] = await Promise.all([
            fs.promises.readFile(filePath),
            hashFile(filePath)
        ]);
        return scanBufferWithDigest(buffer, digest, opts);
    }

    function getStatus() {
        return {
            yara: yara.getStatus(),
            hashIndexSize: hashIndex ? hashIndex.size : 0
        };
    }

    return {
        scanBuffer,
        scanFile,
        getStatus
    };
}

module.exports = {
    AhoCorasick,
    YaraEngine,
    HashIndex,
    hashBuffer,
    hashFile,
    parseHexPattern,
    encodeWide,
    parseCondition,
    evaluateCondition,
    detectBasicFileType,
    loadBaselineRules,
    createSignatureScanner,
    analyseScript,
    PROFILES,
    detectProfile,
    shannonEntropy,
    deobfuscateLayers,
    evaluateKillChain,
    dissectBuffer,
    dissectBinary,
    dissectDocument,
    dissectArchive,
    createWorkerHarness,
    createQuarantineVault,
    stripExecBits,
    rewriteToRawUrl,
    fetchRemoteScript,
    detectOsAv,
    runOsAvScan,
    extractPackagesFromScript,
    createIntelClient,
    verifySignedManifest,
    applySignedFeedUpdate,
    scrubSensitiveUrl,
    isLocalOrPrivateHost,
    isRawIpHost
};
