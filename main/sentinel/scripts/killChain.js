// engine/scripts/killChain.js
// Multi-stage behavioural kill-chain evaluator and risk scorer

'use strict';

const SEVERITY_WEIGHTS = {
    Critical: 60,
    High: 25,
    Medium: 10,
    Low: 5
};

function evaluateKillChain(findings, stages) {
    const allFindings = Array.isArray(findings) ? findings.slice() : [];
    const stageSet = stages instanceof Set ? stages : new Set(stages || []);

    const hasStaging = stageSet.has('staging');
    const hasEvasion = stageSet.has('evasion');
    const hasExecution = stageSet.has('execution');
    const hasPersistence = stageSet.has('persistence');
    const hasExfil = stageSet.has('exfiltration');

    if (hasStaging && hasEvasion && hasExecution) {
        allFindings.push({
            ruleId: 'SENTINEL-KC-001',
            name: 'Multi-Stage Dropper Kill-Chain (Staging + Evasion + Execution)',
            category: 'kill-chain',
            severity: 'Critical',
            stage: 'execution',
            line: 1,
            explanation: 'Combines remote payload staging, obfuscation/evasion, and dynamic execution.',
            snippet: 'staging -> evasion -> execution'
        });
    } else if (hasStaging && hasExecution) {
        allFindings.push({
            ruleId: 'SENTINEL-KC-004',
            name: 'Installer Fetch and Execute Lifecycle',
            category: 'kill-chain',
            severity: 'Medium',
            stage: 'execution',
            line: 1,
            explanation: 'Downloads a remote payload and executes it locally without obfuscation markers.',
            snippet: 'staging -> execution'
        });
    }

    if (hasEvasion && hasPersistence) {
        allFindings.push({
            ruleId: 'SENTINEL-KC-002',
            name: 'Stealth Persistence Kill-Chain (Evasion + Persistence)',
            category: 'kill-chain',
            severity: 'Critical',
            stage: 'persistence',
            line: 1,
            explanation: 'Combines evasion or obfuscation techniques with system persistence installation.',
            snippet: 'evasion -> persistence'
        });
    }

    if (hasExfil && (hasEvasion || hasStaging)) {
        allFindings.push({
            ruleId: 'SENTINEL-KC-003',
            name: 'Covert Credential Exfiltration Kill-Chain',
            category: 'kill-chain',
            severity: 'Critical',
            stage: 'exfiltration',
            line: 1,
            explanation: 'Pairs sensitive credential or storage access with evasion or staging activity.',
            snippet: 'exfiltration + evasion/staging'
        });
    }

    let score = 0;
    let hasCritical = false;
    let hasHigh = false;
    for (let i = 0; i < allFindings.length; i += 1) {
        const sev = allFindings[i].severity;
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

    return {
        findings: allFindings,
        stages: Array.from(stageSet),
        score: cappedScore,
        verdict
    };
}

module.exports = {
    SEVERITY_WEIGHTS,
    evaluateKillChain
};
