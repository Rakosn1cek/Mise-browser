// engine/scripts/killChain.js
// Multi-stage behavioural kill-chain evaluator and risk scorer

'use strict';

const { loadVerifiedFeedBundle } = require('../feeds');

const DEFAULT_SEVERITY_WEIGHTS = Object.freeze({
    Critical: 50,
    High: 20,
    Medium: 10,
    Low: 5
});

const DEFAULT_THRESHOLDS = Object.freeze({
    dangerScore: 60,
    cautionScore: 20
});

function resolveKillChainConfig(overrideConfig) {
    let cfg = overrideConfig;
    if (!cfg) {
        try {
            const feed = loadVerifiedFeedBundle();
            if (feed && feed.verified && feed.killChain) {
                cfg = feed.killChain;
            }
        } catch {
            // Fall back to generic defaults when feed is unavailable
        }
    }

    const severityWeights = (cfg && cfg.severityWeights && typeof cfg.severityWeights === 'object')
        ? cfg.severityWeights
        : DEFAULT_SEVERITY_WEIGHTS;
    const thresholds = (cfg && cfg.thresholds && typeof cfg.thresholds === 'object')
        ? cfg.thresholds
        : DEFAULT_THRESHOLDS;
    const combinations = (cfg && Array.isArray(cfg.combinations)) ? cfg.combinations : [];

    return {
        severityWeights,
        dangerScore: typeof thresholds.dangerScore === 'number' ? thresholds.dangerScore : DEFAULT_THRESHOLDS.dangerScore,
        cautionScore: typeof thresholds.cautionScore === 'number' ? thresholds.cautionScore : DEFAULT_THRESHOLDS.cautionScore,
        combinations
    };
}

function matchesCombination(combo, stageSet) {
    if (!combo || typeof combo !== 'object') return false;
    const requiresAll = Array.isArray(combo.requiresAll) ? combo.requiresAll : [];
    if (requiresAll.length === 0) return false;

    for (let i = 0; i < requiresAll.length; i += 1) {
        if (!stageSet.has(requiresAll[i])) return false;
    }

    if (Array.isArray(combo.requiresAny) && combo.requiresAny.length > 0) {
        let anyMatched = false;
        for (let i = 0; i < combo.requiresAny.length; i += 1) {
            if (stageSet.has(combo.requiresAny[i])) {
                anyMatched = true;
                break;
            }
        }
        if (!anyMatched) return false;
    }

    if (Array.isArray(combo.excludes) && combo.excludes.length > 0) {
        for (let i = 0; i < combo.excludes.length; i += 1) {
            if (stageSet.has(combo.excludes[i])) return false;
        }
    }

    return true;
}

function buildKillChainEvidence(findings, combo) {
    const allowedStages = new Set([
        ...(Array.isArray(combo.requiresAll) ? combo.requiresAll : []),
        ...(Array.isArray(combo.requiresAny) ? combo.requiresAny : [])
    ]);
    const lines = [];
    const seen = new Set();

    for (let i = 0; i < findings.length; i += 1) {
        const f = findings[i];
        if (!f || f.suppressed) continue;
        if (String(f.ruleId || '').startsWith('SENTINEL-KC-')) continue;
        if (allowedStages.size > 0 && !allowedStages.has(f.stage)) continue;

        const lineNum = Number(f.line) || 1;
        const key = `${f.ruleId}|${lineNum}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const rawSnippet = String(f.snippet || f.name || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        lines.push(`[${f.stage || 'stage'}] L${lineNum} ${f.ruleId}: ${rawSnippet}`);
        if (lines.length >= 6) break;
    }

    return lines.length > 0 ? lines.join('\n') : (combo.snippet || '');
}

function evaluateKillChain(findings, stages, opts = {}) {
    const allFindings = Array.isArray(findings) ? findings.slice() : [];
    const stageSet = stages instanceof Set ? stages : new Set(stages || []);
    const cfg = resolveKillChainConfig(opts && opts.killChainConfig);

    for (let i = 0; i < cfg.combinations.length; i += 1) {
        const combo = cfg.combinations[i];
        if (!matchesCombination(combo, stageSet)) continue;
        const evidenceSnippet = buildKillChainEvidence(allFindings, combo);
        allFindings.push({
            ruleId: combo.ruleId,
            name: combo.name,
            category: combo.category || 'kill-chain',
            severity: combo.severity || 'High',
            stage: combo.stage || 'execution',
            line: 1,
            explanation: combo.explanation || '',
            snippet: evidenceSnippet
        });
    }

    let score = 0;
    let hasCritical = false;
    let hasHigh = false;
    for (let i = 0; i < allFindings.length; i += 1) {
        const sev = allFindings[i].severity;
        score += cfg.severityWeights[sev] || 0;
        if (sev === 'Critical') hasCritical = true;
        if (sev === 'High') hasHigh = true;
    }

    const cappedScore = Math.min(100, score);
    let verdict = 'clean';
    if (cappedScore > cfg.dangerScore || hasCritical) {
        verdict = 'danger';
    } else if (cappedScore >= cfg.cautionScore || hasHigh) {
        verdict = 'caution';
    }

    return {
        findings: allFindings,
        stages: Array.from(stageSet),
        score: cappedScore,
        verdict
    };
}

const SEVERITY_WEIGHTS = resolveKillChainConfig().severityWeights;

module.exports = {
    DEFAULT_SEVERITY_WEIGHTS,
    DEFAULT_THRESHOLDS,
    SEVERITY_WEIGHTS,
    evaluateKillChain
};
