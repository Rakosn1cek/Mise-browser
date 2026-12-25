// main/sentinel/supplyChain/userscriptAudit.js
// Pre-flight AST and metadata security auditor for UserScripts

'use strict';

const { analyseScript } = require('../scripts/index');
const { evaluateKillChain } = require('../scripts/killChain');
const { buildAttackNarrative } = require('../narrative');

const MAX_USERSCRIPT_BYTES = 1024 * 1024;
const SENSITIVE_STATE_RE = /\b(?:document\.cookie|localStorage|sessionStorage)\b|input\[type=['"]?password['"]?\]|\.type\s*===?\s*['"]password['"]/i;
const OUTBOUND_EXFIL_RE = /\b(?:GM_xmlhttpRequest|GM\.xmlHttpRequest|fetch\s*\(|navigator\.sendBeacon\s*\(|XMLHttpRequest)\b/i;
const DYNAMIC_EVAL_RE = /\b(?:eval|Function)\s*\(|\bnew\s+Function\s*\(/;
const SCRIPT_TAG_INJECT_RE = /createElement\s*\(\s*['"]script['"]\s*\)/i;
const REMOTE_SRC_RE = /\.src\s*=\s*['"`]?https?:\/\//i;
const WILDCARD_MATCH_RE = /^(?:\*:\/\/\*\/\*|<all_urls>|http\*:\/\/\*\/\*)$/i;

function parseHeaderDirectives(code) {
    const matches = [];
    const connects = [];
    const grants = [];
    const headerMatch = /\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/.exec(code);
    if (!headerMatch) return { matches, connects, grants };

    const lines = headerMatch[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
        const m = /^\s*\/\/\s*@(\w+)\s+(.+?)\s*$/.exec(lines[i]);
        if (!m) continue;
        const key = m[1].toLowerCase();
        const val = m[2].trim();
        if (key === 'match' || key === 'include') matches.push(val);
        else if (key === 'connect') connects.push(val);
        else if (key === 'grant') grants.push(val);
    }
    return { matches, connects, grants };
}

function normaliseHeaderInfo(code, meta) {
    if (meta && typeof meta === 'object') {
        const matches = Array.isArray(meta.matches) ? meta.matches : (Array.isArray(meta.includes) ? meta.includes : []);
        const connects = Array.isArray(meta.connects) ? meta.connects : [];
        const grants = Array.isArray(meta.grants) ? meta.grants : [];
        if (matches.length > 0 || connects.length > 0 || grants.length > 0) {
            return { matches, connects, grants };
        }
    }
    return parseHeaderDirectives(code);
}

/**
 * Audit a UserScript statically for exfiltration, wildcard @connect eval, and script injection.
 * @param {string} code
 * @param {{ fileName?: string, meta?: object | null }} [options]
 */
function auditUserScript(code, { fileName = 'userscript.user.js', meta = null } = {}) {
    const input = String(code || '').slice(0, MAX_USERSCRIPT_BYTES);
    const directives = normaliseHeaderInfo(input, meta);

    const astRes = analyseScript(input, { fileName, profile: 'javascript' });
    const findings = Array.isArray(astRes.findings) ? astRes.findings.slice() : [];
    const stages = new Set(astRes.stages || []);

    if (SENSITIVE_STATE_RE.test(input) && OUTBOUND_EXFIL_RE.test(input)) {
        stages.add('exfiltration');
        findings.push({
            ruleId: 'SENTINEL-US-001',
            name: 'UserScript Sensitive Data Exfiltration',
            category: 'exfiltration',
            severity: 'Critical',
            stage: 'exfiltration',
            line: 1,
            explanation: 'UserScript accesses cookies, storage, or password fields alongside outbound network APIs (GM_xmlhttpRequest, fetch, or sendBeacon).',
            snippet: fileName
        });
    }

    const hasWildcardConnect = directives.connects.some((c) => c === '*');
    const hasEvalFinding = findings.some((f) => f.ruleId === 'SENTINEL-JS-001' || f.ruleId === 'SENTINEL-JS-002');
    if (hasWildcardConnect && (hasEvalFinding || DYNAMIC_EVAL_RE.test(input))) {
        stages.add('evasion');
        findings.push({
            ruleId: 'SENTINEL-US-002',
            name: 'UserScript Wildcard @connect With Dynamic Code Evaluation',
            category: 'defence-evasion',
            severity: 'High',
            stage: 'evasion',
            line: 1,
            explanation: 'UserScript declares "@connect *" and executes dynamic code via eval() or Function().',
            snippet: '@connect *'
        });
    }

    const hasWildcardMatch = directives.matches.some((m) => WILDCARD_MATCH_RE.test(m));
    if (hasWildcardMatch && SCRIPT_TAG_INJECT_RE.test(input) && REMOTE_SRC_RE.test(input)) {
        stages.add('execution');
        findings.push({
            ruleId: 'SENTINEL-US-003',
            name: 'UserScript Wildcard @match Remote Script Injection',
            category: 'execution',
            severity: 'High',
            stage: 'execution',
            line: 1,
            explanation: 'UserScript matches all sites and injects an external remote <script> element into pages.',
            snippet: 'createElement("script") -> remote .src'
        });
    }

    const kc = evaluateKillChain(findings, stages);
    const narrative = buildAttackNarrative({
        findings: kc.findings,
        decodedLayers: astRes.decodedLayers,
        stages: kc.stages,
        verdict: kc.verdict
    });

    return {
        verdict: kc.verdict,
        score: kc.score,
        findings: kc.findings,
        narrative,
        summary: {
            verdict: kc.verdict,
            score: kc.score,
            findingCount: kc.findings.length
        }
    };
}

module.exports = {
    MAX_USERSCRIPT_BYTES,
    auditUserScript
};
