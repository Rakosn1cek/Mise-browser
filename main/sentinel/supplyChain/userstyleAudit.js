// main/sentinel/supplyChain/userstyleAudit.js
// Pre-flight static security auditor for UserStyles (.user.css)

'use strict';

const { evaluateKillChain } = require('../scripts/killChain');
const { buildAttackNarrative } = require('../narrative');

const MAX_USERSTYLE_BYTES = 1024 * 1024;
const MAX_BEACON_FINDINGS = 10;

const ATTR_EXFIL_RE = /\[\s*(?:value|href|src|data-[\w-]+|name|token|nonce|csrf[\w-]*)\b[^\]]*\]/i;
const EXTERNAL_URL_RE = /\burl\(\s*['"]?\s*(?:https?:)?\/\/[^)'"\s]+/ig;
const REMOTE_IMPORT_RE = /@import\s+(?:url\(\s*)?['"]?\s*(?:https?:)?\/\/[^'"\s);]+/ig;
const LEGACY_INJECT_RE = /(?:\b(?:javascript\s*:|expression\s*\(|behavior\s*:|data\s*:\s*text\/html\b)|-moz-binding\s*:)/ig;
const FONT_FACE_RE = /@font-face\s*\{[^}]*\}/ig;
const UNICODE_RANGE_RE = /\bunicode-range\s*:/i;
const RULE_BLOCK_RE = /([^{}@][^{}]*)\{([^}]*)\}/g;
const POSITION_FIXED_RE = /\bposition\s*:\s*fixed\b/i;
const HIGH_Z_INDEX_RE = /\bz-index\s*:\s*(\d+)\b/i;
const FULL_VIEWPORT_RE = /(?:100vw|100vh|\binset\s*:\s*0\b|\btop\s*:\s*0\b[\s\S]*\bleft\s*:\s*0\b|\bleft\s*:\s*0\b[\s\S]*\btop\s*:\s*0\b)/i;
const NON_EMPTY_CONTENT_RE = /\bcontent\s*:\s*(?:['"][^'"]+['"]|attr\s*\()/i;

function maskCssComments(css) {
    return String(css || '').replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\r\n]/g, ' '));
}

function lineNumberAt(text, index) {
    if (index <= 0) return 1;
    let line = 1;
    for (let i = 0; i < index && i < text.length; i += 1) {
        if (text.charCodeAt(i) === 10) line += 1;
    }
    return line;
}

function snippetAt(rawText, line) {
    const lines = rawText.split(/\r?\n/);
    const target = lines[Math.max(0, line - 1)] || '';
    return target.trim().slice(0, 120);
}

function auditUserStyle(css, { fileName = 'userstyle.user.css', meta = null } = {}) {
    void meta;
    const rawInput = String(css || '').slice(0, MAX_USERSTYLE_BYTES);
    const masked = maskCssComments(rawInput);
    const findings = [];
    const stages = new Set();
    const importLines = new Set();
    const exfilLines = new Set();

    // 1. SENTINEL-CSS-002: Remote @import
    REMOTE_IMPORT_RE.lastIndex = 0;
    let m;
    while ((m = REMOTE_IMPORT_RE.exec(masked)) !== null) {
        const line = lineNumberAt(masked, m.index);
        importLines.add(line);
        stages.add('downloader');
        findings.push({
            ruleId: 'SENTINEL-CSS-002',
            name: 'UserStyle Remote @import Stylesheet',
            category: 'downloader',
            severity: 'High',
            stage: 'downloader',
            line,
            explanation: 'Stylesheet loads an external remote CSS file via @import, allowing the remote server to change injected styles or track page visits.',
            snippet: snippetAt(rawInput, line) || fileName
        });
    }

    // 2. SENTINEL-CSS-003: Legacy script or HTML injection constructs
    LEGACY_INJECT_RE.lastIndex = 0;
    while ((m = LEGACY_INJECT_RE.exec(masked)) !== null) {
        const line = lineNumberAt(masked, m.index);
        stages.add('execution');
        findings.push({
            ruleId: 'SENTINEL-CSS-003',
            name: 'UserStyle Script or HTML Injection Construct',
            category: 'execution',
            severity: 'High',
            stage: 'execution',
            line,
            explanation: 'Stylesheet contains a legacy script or HTML injection construct (javascript:, expression(), -moz-binding, behavior:, or data:text/html).',
            snippet: snippetAt(rawInput, line) || fileName
        });
    }

    // 3. SENTINEL-CSS-001 (@font-face unicode-range exfiltration)
    FONT_FACE_RE.lastIndex = 0;
    while ((m = FONT_FACE_RE.exec(masked)) !== null) {
        const block = m[0];
        if (!UNICODE_RANGE_RE.test(block)) continue;
        EXTERNAL_URL_RE.lastIndex = 0;
        const urlMatch = EXTERNAL_URL_RE.exec(block);
        if (!urlMatch) continue;
        const line = lineNumberAt(masked, m.index + urlMatch.index);
        exfilLines.add(line);
        stages.add('exfiltration');
        findings.push({
            ruleId: 'SENTINEL-CSS-001',
            name: 'UserStyle Font unicode-range Exfiltration',
            category: 'exfiltration',
            severity: 'Critical',
            stage: 'exfiltration',
            line,
            explanation: 'Stylesheet pairs @font-face unicode-range with an external url(), a technique used to leak page text character by character.',
            snippet: snippetAt(rawInput, line) || fileName
        });
    }

    // 4. SENTINEL-CSS-001 (attribute selector exfiltration) & SENTINEL-CSS-005 (UI redressing overlay)
    const hasInjectedContentAnywhere = NON_EMPTY_CONTENT_RE.test(masked);
    RULE_BLOCK_RE.lastIndex = 0;
    while ((m = RULE_BLOCK_RE.exec(masked)) !== null) {
        const selector = m[1] || '';
        const body = m[2] || '';

        if (ATTR_EXFIL_RE.test(selector)) {
            EXTERNAL_URL_RE.lastIndex = 0;
            const urlMatch = EXTERNAL_URL_RE.exec(body);
            if (urlMatch) {
                const line = lineNumberAt(masked, m.index + selector.length + 1 + urlMatch.index);
                exfilLines.add(line);
                stages.add('exfiltration');
                findings.push({
                    ruleId: 'SENTINEL-CSS-001',
                    name: 'UserStyle Attribute-Selector Data Exfiltration',
                    category: 'exfiltration',
                    severity: 'Critical',
                    stage: 'exfiltration',
                    line,
                    explanation: 'Stylesheet combines sensitive attribute selectors with an external url() request, which can exfiltrate tokens, passwords, or form values.',
                    snippet: snippetAt(rawInput, line) || fileName
                });
            }
        }

        const zMatch = HIGH_Z_INDEX_RE.exec(body);
        const zVal = zMatch ? Number(zMatch[1]) : 0;
        if (POSITION_FIXED_RE.test(body) && zVal >= 1000 && FULL_VIEWPORT_RE.test(body)
            && (NON_EMPTY_CONTENT_RE.test(body) || hasInjectedContentAnywhere)) {
            const line = lineNumberAt(masked, m.index);
            stages.add('evasion');
            findings.push({
                ruleId: 'SENTINEL-CSS-005',
                name: 'UserStyle Full-Viewport Fixed Overlay With Injected Content',
                category: 'social-engineering',
                severity: 'Medium',
                stage: 'evasion',
                line,
                explanation: 'Stylesheet creates a high z-index full-viewport fixed overlay alongside injected CSS content text, which can spoof browser or login UI.',
                snippet: snippetAt(rawInput, line) || fileName
            });
        }
    }

    // 5. SENTINEL-CSS-004: External url() resource or tracking beacon
    let beaconCount = 0;
    EXTERNAL_URL_RE.lastIndex = 0;
    while ((m = EXTERNAL_URL_RE.exec(masked)) !== null) {
        const line = lineNumberAt(masked, m.index);
        if (importLines.has(line) || exfilLines.has(line)) continue;
        if (beaconCount >= MAX_BEACON_FINDINGS) break;
        beaconCount += 1;
        stages.add('exfiltration');
        findings.push({
            ruleId: 'SENTINEL-CSS-004',
            name: 'UserStyle External Network URL Request',
            category: 'exfiltration',
            severity: 'Medium',
            stage: 'exfiltration',
            line,
            explanation: 'Stylesheet references an external HTTP/HTTPS url() resource, which leaks page visits and IP metadata even inside Private workspaces.',
            snippet: snippetAt(rawInput, line) || fileName
        });
    }

    const kc = evaluateKillChain(findings, stages);
    // Single Medium findings score 10 (below killChain cautionScore 20), so promote to caution
    const verdict = (kc.findings.length > 0 && kc.verdict === 'clean') ? 'caution' : kc.verdict;
    const narrative = buildAttackNarrative({
        findings: kc.findings,
        decodedLayers: [],
        stages: kc.stages,
        verdict
    });

    return {
        verdict,
        score: kc.score,
        findings: kc.findings,
        narrative,
        summary: {
            verdict,
            score: kc.score,
            findingCount: kc.findings.length
        }
    };
}

module.exports = {
    MAX_USERSTYLE_BYTES,
    auditUserStyle
};
