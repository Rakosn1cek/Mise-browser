// engine/dissectors/index.js
// Unified entry point for binary, document, and container dissection

'use strict';

const { dissectBinary } = require('./binary');
const { dissectDocument, isOoxmlZip } = require('./documents');
const { dissectArchive } = require('./archives');
const { dissectMacOsContainer } = require('./macos');
const { dissectWindowsContainer } = require('./windowsContainers');
const { evaluateKillChain } = require('../scripts/killChain');

const NATIVE_BIN_FORMATS = new Set(['elf', 'appimage', 'pe', 'macho', 'desktop', 'lnk']);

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

function mergeResults(targetFindings, targetLayers, seenKeys, res) {
    if (!res) return;
    const list = res.findings || [];
    for (let i = 0; i < list.length; i += 1) {
        const f = list[i];
        const key = `${f.ruleId || ''}|${f.snippet || ''}|${f.line || 1}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        targetFindings.push(f);
    }
    const layers = res.decodedLayers || [];
    for (let i = 0; i < layers.length; i += 1) {
        targetLayers.push(layers[i]);
    }
}

function dissectBuffer(buffer, { fileName = '' } = {}) {
    const startNs = process.hrtime.bigint();
    const buf = toBuffer(buffer);
    const findings = [];
    const decodedLayers = [];
    const seenKeys = new Set();
    const metadata = {};

    const binRes = dissectBinary(buf, { fileName });
    mergeResults(findings, decodedLayers, seenKeys, binRes);
    Object.assign(metadata, binRes.metadata);

    let format = binRes.format;

    if (!NATIVE_BIN_FORMATS.has(binRes.format)) {
        const docRes = dissectDocument(buf, { fileName });
        if (docRes.format !== 'unknown') {
            mergeResults(findings, decodedLayers, seenKeys, docRes);
            Object.assign(metadata, docRes.metadata);
            format = binRes.format === 'polyglot' ? `${docRes.format}+polyglot` : docRes.format;
        }

        const skipArchive = docRes.format === 'ooxml' || isOoxmlZip(buf, fileName);
        if (!skipArchive && docRes.format !== 'pdf' && docRes.format !== 'ole2' && docRes.format !== 'html') {
            const arcRes = dissectArchive(buf, { fileName });
            if (arcRes.format !== 'unknown') {
                mergeResults(findings, decodedLayers, seenKeys, arcRes);
                Object.assign(metadata, arcRes.metadata);
                format = binRes.format === 'polyglot' ? `${arcRes.format}+polyglot` : arcRes.format;
            } else {
                const macRes = dissectMacOsContainer(buf, { fileName });
                if (macRes.format !== 'unknown') {
                    mergeResults(findings, decodedLayers, seenKeys, macRes);
                    Object.assign(metadata, macRes.metadata);
                    format = binRes.format === 'polyglot' ? `${macRes.format}+polyglot` : macRes.format;
                } else {
                    const winRes = dissectWindowsContainer(buf, { fileName });
                    if (winRes.format !== 'unknown') {
                        mergeResults(findings, decodedLayers, seenKeys, winRes);
                        Object.assign(metadata, winRes.metadata);
                        format = binRes.format === 'polyglot' ? `${winRes.format}+polyglot` : winRes.format;
                    }
                }
            }
        }
    }

    const stages = new Set();
    for (let i = 0; i < findings.length; i += 1) {
        if (findings[i].stage) stages.add(findings[i].stage);
    }

    const kc = evaluateKillChain(findings, stages);
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    return {
        format,
        score: kc.score,
        verdict: kc.verdict,
        findings: kc.findings,
        stages: kc.stages,
        metadata,
        decodedLayers,
        elapsedMs
    };
}

module.exports = {
    dissectBuffer,
    dissectBinary,
    dissectDocument,
    dissectArchive
};
