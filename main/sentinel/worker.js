// engine/worker.js
// Unified scan pipeline and worker_threads execution host for Mise Sentinel

'use strict';

const fs = require('node:fs');
const { isMainThread, parentPort, workerData } = require('node:worker_threads');
const { createSignatureScanner, loadBaselineRules } = require('./engineCore');
const { hashBuffer, hashFile } = require('./signatures/hashIndex');
const { dissectBuffer } = require('./dissectors/index');
const { analyseScript } = require('./scripts/index');
const { analyseManifest, detectManifestType } = require('./supplyChain/manifestParser');
const { evaluateKillChain } = require('./scripts/killChain');
const { buildAttackNarrative } = require('./narrative');

const LARGE_FILE_THRESHOLD = 256 * 1024 * 1024;
const MAX_SCRIPT_TEXT_BYTES = 8 * 1024 * 1024;
const LARGE_HEAD_TAIL_BYTES = 65536;
const CLEAN_VERDICT_MESSAGE = 'No known threats or suspicious patterns detected.';

const CATEGORY_MITIGATIONS = {
    'credential-access': 'Do not run untrusted code that reads SSH keys, browser cookie/login stores, /etc/shadow, or secret environment variables. Rotate exposed credentials immediately if executed.',
    exfiltration: 'Block outbound connections from this payload and inspect what local files, tokens, or DNS queries were transmitted.',
    collection: 'Inspect staged archive paths (/tmp or /dev/shm) and remove any unauthorised archives of personal directories.',
    'clipboard-access': 'Do not grant clipboard permissions or run scripts that read/overwrite clipboard contents (common crypto-clipper technique).',
    lolbin: 'Quarantine or delete the file; do not open .hta files or run certutil/mshta/ActiveX decode chains from untrusted sources.',
    polyglot: 'Treat as deceptive content: active script or secondary payload markers are embedded inside an image or document container.',
    obfuscation: 'Inspect the decoded payload layers before taking any action; obfuscation in scripts or HTML comments is a strong indicator of evasion.',
    downloader: 'Verify the remote URL and destination path; never run scripts that fetch or drop unverified executables.',
    execution: 'Do not execute this payload; isolate or delete it unless you wrote and verified every line.',
    persistence: 'Audit ~/.bashrc, ~/.zshrc, crontab, systemd units, and /root for unauthorised modifications.',
    'defence-evasion': 'Inspect why the payload alters history, quarantine attributes, or deletes itself ($0).',
    'kill-chain': 'Multiple attack stages detected together. Quarantine or delete this payload immediately.',
    'zip-slip': 'Do not extract this archive; entries attempt directory traversal outside the target folder.',
    'zip-bomb': 'Do not extract this archive; extreme compression ratios or size limits indicate a denial-of-service bomb.',
    macro: 'Do not enable macros or external template links in this Office document.',
    'html-smuggling': 'Do not open the synthesised download; HTML smuggling drops payloads client-side to bypass network filters.',
    'supply-chain': 'Inspect package lifecycle hooks, external URLs, and package names before running npm, pip, or cargo install.',
    'macos-container': 'Do not mount or run untrusted macOS .dmg/.pkg installers that strip Gatekeeper quarantine attributes or execute postinstall scripts.',
    'motw-bypass': 'Do not mount untrusted ISO, VHD, or VHDX disk images containing executables or shortcuts; these containers are commonly used to bypass Windows Mark-of-the-Web warnings.',
    'form-skimmer': 'Close the tab or block the third-party origin immediately; never submit passwords or payment card details on pages dispatching sensitive input to unrelated third-party hosts.'
};

const RULE_MITIGATIONS = {
    'SENTINEL-KC-004': 'This pattern is common in build and installer scripts. Verify that every download URL points to a trusted source before running.'
};

function resolveMitigation(finding) {
    if (finding && finding.mitigation) return finding.mitigation;
    const ruleId = finding && finding.ruleId;
    if (ruleId && Object.hasOwn(RULE_MITIGATIONS, ruleId)) return RULE_MITIGATIONS[ruleId];
    const cat = finding && finding.category;
    if (cat && Object.hasOwn(CATEGORY_MITIGATIONS, cat)) return CATEGORY_MITIGATIONS[cat];
    return 'Review the flagged evidence carefully before opening or executing this file.';
}

let cachedScanner = null;

function getDefaultScanner() {
    if (!cachedScanner) {
        cachedScanner = createSignatureScanner({ rules: loadBaselineRules() });
    }
    return cachedScanner;
}

function toBuffer(input) {
    if (Buffer.isBuffer(input)) return input;
    if (input instanceof Uint8Array) {
        return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof input === 'string') {
        return Buffer.from(input, 'utf8');
    }
    return Buffer.alloc(0);
}

function isMostlyTextual(buf) {
    const sampleLen = Math.min(buf.length, 4096);
    if (sampleLen === 0) return false;
    let nonText = 0;
    for (let i = 0; i < sampleLen; i += 1) {
        const b = buf[i];
        if (b === 0) return false;
        if (b < 0x09 || (b > 0x0D && b < 0x20)) {
            nonText += 1;
        }
    }
    return (nonText / sampleLen) < 0.1;
}

function formatVerdictMessage(verdict, count) {
    if (verdict === 'danger') {
        return `Danger: ${count} high-risk or critical security finding${count === 1 ? '' : 's'} detected.`;
    }
    if (verdict === 'caution') {
        return `Caution: ${count} suspicious pattern${count === 1 ? '' : 's'} detected.`;
    }
    return CLEAN_VERDICT_MESSAGE;
}

function applySuppressionAndScore(findings, mutedRules) {
    const mutedSet = mutedRules instanceof Set
        ? mutedRules
        : new Set(Array.isArray(mutedRules) ? mutedRules : []);

    const activeFindings = [];
    const annotatedFindings = [];
    const activeStages = new Set();

    for (let i = 0; i < findings.length; i += 1) {
        const raw = findings[i];
        const f = raw.mitigation
            ? raw
            : { ...raw, mitigation: resolveMitigation(raw) };
        const isMuted = Boolean(f.ruleId && mutedSet.has(f.ruleId));
        if (isMuted) {
            annotatedFindings.push({ ...f, suppressed: true });
        } else {
            const entry = { ...f, suppressed: false };
            annotatedFindings.push(entry);
            activeFindings.push(entry);
            if (entry.stage) activeStages.add(entry.stage);
        }
    }

    const kc = evaluateKillChain(activeFindings, activeStages);
    const finalFindings = annotatedFindings.slice();

    // Include any synthetic kill-chain findings generated by evaluateKillChain (deduplicated)
    for (let i = 0; i < kc.findings.length; i += 1) {
        const kf = kc.findings[i];
        if (kf.ruleId && kf.ruleId.startsWith('SENTINEL-KC-') && !finalFindings.some((x) => x.ruleId === kf.ruleId)) {
            finalFindings.push({ ...kf, mitigation: resolveMitigation(kf), suppressed: false });
        }
    }

    return {
        findings: finalFindings,
        activeCount: kc.findings.length,
        stages: kc.stages,
        score: kc.score,
        verdict: kc.verdict,
        verdictMessage: formatVerdictMessage(kc.verdict, kc.findings.length)
    };
}

function mergeUnique(target, seen, list) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i += 1) {
        const f = list[i];
        const key = `${f.ruleId || ''}|${f.snippet || ''}|${f.line || 1}`;
        if (seen.has(key)) continue;
        seen.add(key);
        target.push(f);
    }
}

function runFullScanBuffer(buffer, opts = {}) {
    const startNs = process.hrtime.bigint();
    const buf = toBuffer(buffer);
    const fileName = opts.fileName || '';
    const scanner = opts.scanner || getDefaultScanner();
    const digest = opts.digest || hashBuffer(buf);

    const allFindings = [];
    const decodedLayers = [];
    const seen = new Set();

    // 1. Pillar 1: Local Signature & Hash Engine
    const sigRes = scanner.scanBuffer(buf, { fileType: opts.fileType });
    mergeUnique(allFindings, seen, sigRes.findings);

    // 2. Pillar 3: Binary, Document & Container Dissector
    const disRes = dissectBuffer(buf, { fileName });
    mergeUnique(allFindings, seen, disRes.findings);
    for (let i = 0; i < disRes.decodedLayers.length; i += 1) {
        decodedLayers.push(disRes.decodedLayers[i]);
    }

    // 3. Pillar 2: Full AST Script Scanner (for textual payloads not already parsed as html/desktop)
    const skipAstFormats = new Set([
        'elf', 'appimage', 'pe', 'macho', 'lnk', 'desktop',
        'html', 'html+polyglot', 'zip', 'tar', 'tar.gz', 'gzip',
        'deb', 'rpm', 'ole2', 'ooxml', 'pdf'
    ]);
    let scriptProfile = null;
    let extractedPackages = null;
    if (
        !skipAstFormats.has(disRes.format) &&
        buf.length > 0 &&
        buf.length <= MAX_SCRIPT_TEXT_BYTES &&
        isMostlyTextual(buf)
    ) {
        const text = buf.toString('utf8');
        const manifestType = detectManifestType(text, fileName);
        if (manifestType) {
            const scRes = analyseManifest(text, { fileName });
            scriptProfile = manifestType;
            extractedPackages = scRes.packages;
            mergeUnique(allFindings, seen, scRes.findings);
            for (let i = 0; i < scRes.decodedLayers.length; i += 1) {
                decodedLayers.push(scRes.decodedLayers[i]);
            }
        } else {
            const scriptRes = analyseScript(text, { fileName, profile: opts.profile });
            scriptProfile = scriptRes.profile;
            mergeUnique(allFindings, seen, scriptRes.findings);
            for (let i = 0; i < scriptRes.decodedLayers.length; i += 1) {
                decodedLayers.push(scriptRes.decodedLayers[i]);
            }
        }
    }

    const scored = applySuppressionAndScore(allFindings, opts.mutedRules);
    const narrative = buildAttackNarrative({
        findings: scored.findings,
        decodedLayers,
        stages: scored.stages,
        verdict: scored.verdict
    });
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    return {
        sha256: digest.hex,
        fileName,
        format: disRes.format !== 'unknown' ? disRes.format : (scriptProfile || sigRes.fileType),
        score: scored.score,
        verdict: scored.verdict,
        verdictMessage: scored.verdictMessage,
        findings: scored.findings,
        stages: scored.stages,
        decodedLayers,
        narrative,
        metadata: {
            ...disRes.metadata,
            ...(extractedPackages ? { packages: extractedPackages } : {}),
            sizeBytes: buf.length,
            largeFileStreamOnly: false
        },
        elapsedMs
    };
}

async function readHeadTailSample(filePath, size) {
    const fd = await fs.promises.open(filePath, 'r');
    try {
        const headLen = Math.min(size, LARGE_HEAD_TAIL_BYTES);
        const headBuf = Buffer.alloc(headLen);
        await fd.read(headBuf, 0, headLen, 0);

        if (size <= LARGE_HEAD_TAIL_BYTES) {
            return headBuf;
        }
        const tailLen = Math.min(LARGE_HEAD_TAIL_BYTES, size - headLen);
        const tailBuf = Buffer.alloc(tailLen);
        await fd.read(tailBuf, 0, tailLen, size - tailLen);
        return Buffer.concat([headBuf, tailBuf]);
    } finally {
        await fd.close();
    }
}

async function runFullScanFile(filePath, opts = {}) {
    const startNs = process.hrtime.bigint();
    const st = await fs.promises.stat(filePath);
    const fileName = opts.fileName || filePath;

    if (st.size > LARGE_FILE_THRESHOLD) {
        const [digest, sampleBuf] = await Promise.all([
            hashFile(filePath),
            readHeadTailSample(filePath, st.size)
        ]);
        const scanner = opts.scanner || getDefaultScanner();
        const sigRes = scanner.scanBuffer(sampleBuf);
        const disRes = dissectBuffer(sampleBuf, { fileName });

        const allFindings = [];
        const seen = new Set();
        mergeUnique(allFindings, seen, sigRes.findings);
        mergeUnique(allFindings, seen, disRes.findings);

        const scored = applySuppressionAndScore(allFindings, opts.mutedRules);
        const narrative = buildAttackNarrative({
            findings: scored.findings,
            decodedLayers: disRes.decodedLayers,
            stages: scored.stages,
            verdict: scored.verdict
        });
        const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

        return {
            sha256: digest.hex,
            fileName,
            format: disRes.format !== 'unknown' ? disRes.format : sigRes.fileType,
            score: scored.score,
            verdict: scored.verdict,
            verdictMessage: scored.verdictMessage,
            findings: scored.findings,
            stages: scored.stages,
            decodedLayers: disRes.decodedLayers,
            narrative,
            metadata: {
                ...disRes.metadata,
                sizeBytes: st.size,
                largeFileStreamOnly: true
            },
            elapsedMs
        };
    }

    const [buffer, digest] = await Promise.all([
        fs.promises.readFile(filePath),
        hashFile(filePath)
    ]);
    return runFullScanBuffer(buffer, { ...opts, fileName, digest });
}

if (!isMainThread && parentPort) {
    if (workerData && typeof workerData.userFeedDir === 'string' && workerData.userFeedDir) {
        require('./feeds').setUserFeedDir(workerData.userFeedDir);
    }
    parentPort.on('message', async (msg) => {
        const { id, type, payload } = msg || {};
        try {
            let result;
            if (type === 'ping') {
                result = { ok: true, pid: process.pid };
            } else if (type === '_testSleep') {
                const ms = Number(payload && payload.ms) || 100;
                const deadline = Date.now() + ms;
                while (Date.now() < deadline) {
                    // Synchronous spin used strictly to test hard worker termination on timeout
                }
                result = { sleptMs: ms };
            } else if (type === 'scanText') {
                result = runFullScanBuffer(Buffer.from(String(payload.text || ''), 'utf8'), payload.opts || {});
            } else if (type === 'scanBuffer') {
                result = runFullScanBuffer(payload.buffer, payload.opts || {});
            } else if (type === 'scanFile') {
                result = await runFullScanFile(payload.filePath, payload.opts || {});
            } else {
                throw new Error(`Unknown worker command: ${type}`);
            }
            parentPort.postMessage({ id, ok: true, result });
        } catch (err) {
            parentPort.postMessage({
                id,
                ok: false,
                error: err && err.message ? err.message : String(err),
                code: err && err.code ? err.code : 'SCAN_ERROR'
            });
        }
    });
}

module.exports = {
    LARGE_FILE_THRESHOLD,
    CLEAN_VERDICT_MESSAGE,
    runFullScanBuffer,
    runFullScanFile
};
