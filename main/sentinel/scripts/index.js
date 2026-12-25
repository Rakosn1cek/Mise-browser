// engine/scripts/index.js
// Unified entry point for AST script analysis, entropy checking, deobfuscation, and kill-chain scoring

'use strict';

const { PROFILES, detectProfile } = require('./profiler');
const { scanHighEntropyLines } = require('./entropy');
const { analyseJsAst, extractHtmlScripts } = require('./ast/jsAst');
const { analyseShellAst } = require('./ast/shellAst');
const { analysePowerShellAst } = require('./ast/powershellAst');
const { analysePythonAst } = require('./ast/pythonAst');
const { analyseWindowsScript } = require('./ast/windowsScriptAst');
const { analyseMacOsScript } = require('../dissectors/macos');
const { deobfuscateLayers } = require('./deobfuscator');
const { evaluateKillChain } = require('./killChain');

function mergeAstPair(primary, secondary) {
    const mergedStages = new Set(primary.stages || []);
    for (const s of (secondary.stages || [])) mergedStages.add(s);
    return {
        parsed: Boolean(primary.parsed || secondary.parsed),
        findings: [...(primary.findings || []), ...(secondary.findings || [])],
        extractedPayloads: [...(primary.extractedPayloads || []), ...(secondary.extractedPayloads || [])],
        stages: mergedStages
    };
}

function runAstByProfile(text, profileName) {
    switch (profileName) {
        case 'javascript':
            return analyseJsAst(text);
        case 'html':
            return extractHtmlScripts(text);
        case 'shell':
            return mergeAstPair(analyseShellAst(text), analyseMacOsScript(text));
        case 'macos':
            return mergeAstPair(analyseShellAst(text), analyseMacOsScript(text));
        case 'powershell':
            return analysePowerShellAst(text);
        case 'batch':
            return analyseWindowsScript(text);
        case 'python':
            return analysePythonAst(text);
        default:
            return { parsed: false, findings: [], extractedPayloads: [], stages: new Set() };
    }
}

function analyseScript(text, { fileName = '', profile = null } = {}) {
    const startNs = process.hrtime.bigint();
    const input = typeof text === 'string' ? text : String(text || '');
    const primaryProfile = profile || detectProfile(input, fileName);
    const profCfg = PROFILES[primaryProfile] || PROFILES.generic;

    const allFindings = [];
    const allStages = new Set();

    // 1. Primary AST analysis
    const astRes = runAstByProfile(input, primaryProfile);
    for (let i = 0; i < astRes.findings.length; i += 1) {
        allFindings.push({ ...astRes.findings[i], layerDepth: 0 });
    }
    for (const s of astRes.stages) allStages.add(s);

    // 2. Primary UTF-8 Shannon entropy scan
    const entropyHits = scanHighEntropyLines(input, {
        threshold: profCfg.entropyThreshold,
        minBytes: profCfg.minEntropyBytes,
        skipMinifiedLength: profCfg.skipMinifiedLength
    });
    for (let i = 0; i < entropyHits.length; i += 1) {
        allFindings.push({ ...entropyHits[i], layerDepth: 0 });
        if (entropyHits[i].stage) allStages.add(entropyHits[i].stage);
    }

    // 3. Bounded recursive static deobfuscation + AST re-analysis per layer
    const deob = deobfuscateLayers(input, astRes.extractedPayloads);
    for (let i = 0; i < deob.layers.length; i += 1) {
        const layer = deob.layers[i];
        const layerProfile = detectProfile(layer.text, '');
        const effectiveProfile = layerProfile === 'generic' ? primaryProfile : layerProfile;
        const layerRes = runAstByProfile(layer.text, effectiveProfile);

        for (let k = 0; k < layerRes.findings.length; k += 1) {
            allFindings.push({ ...layerRes.findings[k], layerDepth: layer.depth });
        }
        for (const s of layerRes.stages) allStages.add(s);
    }

    // 4. Multi-stage kill-chain evaluation
    const kc = evaluateKillChain(allFindings, allStages);
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    return {
        profile: primaryProfile,
        score: kc.score,
        verdict: kc.verdict,
        findings: kc.findings,
        stages: kc.stages,
        decodedLayers: deob.layers,
        deobfuscationTruncated: deob.truncated,
        elapsedMs
    };
}

module.exports = {
    analyseScript,
    PROFILES,
    detectProfile
};
