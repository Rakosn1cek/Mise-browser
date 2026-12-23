// main/sentinel/detonation/index.js
// Ephemeral worker_threads detonation orchestrator, trigger policy, and kill-chain merger

'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { runFullScanBuffer } = require('../worker');
const { evaluateKillChain } = require('../scripts/killChain');
const { buildAttackNarrative } = require('../narrative');

const DEFAULT_TIMEOUT_MS = 1500;
const MAX_OLD_GEN_MB = 32;
const MAX_YOUNG_GEN_MB = 8;
const MAX_CODE_BYTES = 512 * 1024;
const SANDBOX_WORKER_PATH = path.join(__dirname, 'sandboxWorker.js');

const DETONABLE_FORMATS = new Set(['js', 'javascript', 'mjs', 'cjs', 'html', 'html+polyglot', 'wasm']);
const OBFUSCATION_RULE_RE = /^SENTINEL-(?:JS-001|JS-002|DOC-HTML-001|DOC-HTML-002|ENTROPY)/;

const DYN_RULE_META = {
    'DYN-001': {
        ruleId: 'SENTINEL-DYN-001',
        name: 'Runtime Dynamic Code Assembly (Sandbox)',
        category: 'obfuscation',
        severity: 'High',
        stage: 'evasion',
        explanation: 'Payload dynamically assembled or evaluated code at runtime inside the disposable sandbox.',
        mitigation: 'Inspect the runtime-assembled strings before trusting or executing this script.'
    },
    'DYN-002': {
        ruleId: 'SENTINEL-DYN-002',
        name: 'Runtime Outbound Network Request (Sandbox)',
        category: 'exfiltration',
        severity: 'High',
        stage: 'exfiltration',
        explanation: 'Payload attempted an outbound fetch, XHR, WebSocket, or sendBeacon request during detonation.',
        mitigation: 'Verify the captured outbound URLs and do not execute scripts that contact unverified endpoints.'
    },
    'DYN-003': {
        ruleId: 'SENTINEL-DYN-003',
        name: 'Runtime DOM or Script Injection Attempt (Sandbox)',
        category: 'execution',
        severity: 'High',
        stage: 'execution',
        explanation: 'Payload attempted runtime DOM/script injection, Blob download synthesis, or ActiveX/WScript invocation.',
        mitigation: 'Quarantine or delete the file; runtime script injection is commonly used to evade static inspection.'
    },
    'DYN-004': {
        ruleId: 'SENTINEL-DYN-004',
        name: 'Runtime WebAssembly Instantiation (Sandbox)',
        category: 'execution',
        severity: 'High',
        stage: 'execution',
        explanation: 'Payload attempted to compile or instantiate a WebAssembly module at runtime.',
        mitigation: 'Inspect why the script loads WebAssembly dynamically without user interaction.'
    }
};

function shouldAutoDetonate(report) {
    if (!report || report.verdict !== 'caution') return false;
    const fmt = String(report.format || '').toLowerCase();
    const fileExt = path.extname(String(report.fileName || '').toLowerCase()).replace(/^\./, '');
    if (!DETONABLE_FORMATS.has(fmt) && !DETONABLE_FORMATS.has(fileExt)) {
        return false;
    }
    if (Array.isArray(report.decodedLayers) && report.decodedLayers.length > 0) {
        return true;
    }
    const findings = Array.isArray(report.findings) ? report.findings : [];
    return findings.some(
        (f) => f && !f.suppressed && (f.category === 'obfuscation' || OBFUSCATION_RULE_RE.test(String(f.ruleId || '')))
    );
}

function mapTraceToFindings(trace) {
    const list = Array.isArray(trace) ? trace : [];
    const findings = [];
    const seen = new Set();

    for (let i = 0; i < list.length; i += 1) {
        const ev = list[i];
        if (!ev || !ev.ruleId) continue;
        const meta = DYN_RULE_META[ev.ruleId];
        if (!meta) continue;

        const snippet = `${ev.action || ev.ruleId}: ${String(ev.detail || '').slice(0, 100)}`.trim();
        const key = `${meta.ruleId}|${snippet}`;
        if (seen.has(key)) continue;
        seen.add(key);

        findings.push({
            ruleId: meta.ruleId,
            name: meta.name,
            category: meta.category,
            severity: meta.severity,
            stage: meta.stage,
            line: 1,
            explanation: meta.explanation,
            mitigation: meta.mitigation,
            snippet: snippet.slice(0, 120)
        });
    }

    return findings;
}

function runEphemeralWorker(code, timeoutMs) {
    return new Promise((resolve) => {
        let settled = false;
        let timedOut = false;
        let memoryExceeded = false;
        let worker = null;

        const finish = (payload) => {
            if (settled) return;
            settled = true;
            if (payload && payload.limitHit === 'TIMEOUT') timedOut = true;
            if (payload && payload.limitHit === 'MEMORY') memoryExceeded = true;
            if (killTimer) clearTimeout(killTimer);
            if (worker) {
                worker.terminate().catch(() => {});
            }
            resolve({
                trace: Array.isArray(payload.trace) ? payload.trace : [],
                strings: Array.isArray(payload.strings) ? payload.strings : [],
                urls: Array.isArray(payload.urls) ? payload.urls : [],
                runtimeError: payload.runtimeError || null,
                timedOut,
                memoryExceeded
            });
        };

        const killTimer = setTimeout(() => {
            timedOut = true;
            finish({
                trace: [],
                strings: [],
                urls: [],
                runtimeError: `Sandbox detonation timed out after ${timeoutMs} ms.`
            });
        }, timeoutMs);
        if (typeof killTimer.unref === 'function') {
            killTimer.unref();
        }

        try {
            worker = new Worker(SANDBOX_WORKER_PATH, {
                workerData: { code, timeoutMs },
                resourceLimits: {
                    maxOldGenerationSizeMb: MAX_OLD_GEN_MB,
                    maxYoungGenerationSizeMb: MAX_YOUNG_GEN_MB
                }
            });
        } catch (err) {
            finish({
                trace: [],
                strings: [],
                urls: [],
                runtimeError: err && err.message ? err.message : String(err)
            });
            return;
        }

        worker.once('message', (msg) => {
            finish(msg || {});
        });

        worker.once('error', (err) => {
            const msg = err && err.message ? err.message : String(err);
            if ((err && err.code === 'ERR_WORKER_OUT_OF_MEMORY') || /heap|memory/i.test(msg)) {
                memoryExceeded = true;
            }
            finish({
                trace: [],
                strings: [],
                urls: [],
                runtimeError: msg
            });
        });

        worker.once('exit', (exitCode) => {
            if (!settled) {
                if (exitCode !== 0 && !timedOut) {
                    memoryExceeded = true;
                }
                finish({
                    trace: [],
                    strings: [],
                    urls: [],
                    runtimeError: timedOut
                        ? `Sandbox detonation timed out after ${timeoutMs} ms.`
                        : `Sandbox worker exited with code ${exitCode}.`
                });
            }
        });
    });
}

async function detonatePayload(code, {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fileName = 'payload.js',
    mutedRules = []
} = {}) {
    const startNs = process.hrtime.bigint();
    const rawCode = String(code || '');
    const boundedCode = Buffer.byteLength(rawCode, 'utf8') > MAX_CODE_BYTES
        ? rawCode.slice(0, MAX_CODE_BYTES)
        : rawCode;

    const baseReport = runFullScanBuffer(Buffer.from(boundedCode, 'utf8'), { fileName, mutedRules });
    const sandboxRes = await runEphemeralWorker(boundedCode, timeoutMs);

    const dynFindings = mapTraceToFindings(sandboxRes.trace);
    const extractedBundle = [...sandboxRes.strings, ...sandboxRes.urls].filter(Boolean).join('\n');
    const extractedRes = extractedBundle
        ? runFullScanBuffer(Buffer.from(extractedBundle, 'utf8'), { fileName: `${fileName}:detonated`, mutedRules })
        : { findings: [], decodedLayers: [] };

    const mergedFindings = [];
    const seen = new Set();
    const mutedSet = new Set(Array.isArray(mutedRules) ? mutedRules : []);
    const activeStages = new Set();
    const activeForKc = [];

    const allCandidates = [
        ...(Array.isArray(baseReport.findings) ? baseReport.findings : []),
        ...dynFindings,
        ...(Array.isArray(extractedRes.findings) ? extractedRes.findings : [])
    ];

    for (let i = 0; i < allCandidates.length; i += 1) {
        const f = allCandidates[i];
        if (!f || String(f.ruleId || '').startsWith('SENTINEL-KC-')) continue;
        const key = `${f.ruleId || ''}|${f.snippet || ''}|${f.line || 1}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const suppressed = Boolean(f.ruleId && mutedSet.has(f.ruleId));
        const entry = { ...f, suppressed };
        mergedFindings.push(entry);
        if (!suppressed) {
            activeForKc.push(entry);
            if (entry.stage) activeStages.add(entry.stage);
        }
    }

    const kc = evaluateKillChain(activeForKc, activeStages);
    for (let i = 0; i < kc.findings.length; i += 1) {
        const kf = kc.findings[i];
        if (kf.ruleId && kf.ruleId.startsWith('SENTINEL-KC-') && !mergedFindings.some((x) => x.ruleId === kf.ruleId)) {
            mergedFindings.push({ ...kf, suppressed: false });
        }
    }

    const decodedLayers = [
        ...(Array.isArray(baseReport.decodedLayers) ? baseReport.decodedLayers : []),
        ...(Array.isArray(extractedRes.decodedLayers) ? extractedRes.decodedLayers : [])
    ];

    const narrative = buildAttackNarrative({
        findings: mergedFindings,
        decodedLayers,
        stages: kc.stages,
        verdict: kc.verdict
    });

    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const activeCount = mergedFindings.filter((f) => !f.suppressed).length;
    const verdictMessage = kc.verdict === 'danger'
        ? `Danger: ${activeCount} high-risk or critical security finding${activeCount === 1 ? '' : 's'} detected.`
        : (kc.verdict === 'caution'
            ? `Caution: ${activeCount} suspicious pattern${activeCount === 1 ? '' : 's'} detected.`
            : baseReport.verdictMessage);

    return {
        ...baseReport,
        score: kc.score,
        verdict: kc.verdict,
        verdictMessage,
        findings: mergedFindings,
        stages: kc.stages,
        decodedLayers,
        narrative,
        detonation: {
            executed: true,
            timedOut: sandboxRes.timedOut,
            memoryExceeded: sandboxRes.memoryExceeded,
            runtimeError: sandboxRes.runtimeError,
            extractedStrings: sandboxRes.strings,
            extractedUrls: sandboxRes.urls,
            traceCount: sandboxRes.trace.length
        },
        elapsedMs
    };
}

module.exports = {
    DEFAULT_TIMEOUT_MS,
    MAX_OLD_GEN_MB,
    MAX_YOUNG_GEN_MB,
    MAX_CODE_BYTES,
    shouldAutoDetonate,
    mapTraceToFindings,
    detonatePayload
};
