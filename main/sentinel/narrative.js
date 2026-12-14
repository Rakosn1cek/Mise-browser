// main/sentinel/narrative.js
// Deterministic plain-English Attack Narrative and Decoded Layers Story builder

'use strict';

const NARRATIVE_PHASES = [
    'Staging or Obfuscation',
    'Remote Fetch',
    'Permission Change or Execution',
    'Persistence or Credential Access',
    'Anti-Forensics or Exfiltration',
    'Social Engineering or Deception'
];

const STAGE_INDEX_BY_STAGE_NAME = {
    obfuscation: 0,
    staging: 0,
    downloader: 1,
    execution: 2,
    persistence: 3,
    'credential-access': 3,
    collection: 3,
    evasion: 4,
    'defence-evasion': 4,
    exfiltration: 4
};

const REMOTE_FETCH_RULES = new Set([
    'SENTINEL-SH-001',
    'SENTINEL-SH-008',
    'SENTINEL-SH-012',
    'SENTINEL-SC-003',
    'SENTINEL-SC-005',
    'SENTINEL-SC-007',
    'SENTINEL-SC-008',
    'SENTINEL-SH-024',
    'SENTINEL-DYN-002'
]);

const STAGING_RULES = new Set([
    'SENTINEL-SH-002',
    'SENTINEL-SH-011',
    'SENTINEL-SH-014',
    'SENTINEL-JS-001',
    'SENTINEL-JS-002',
    'SENTINEL-PS-001',
    'SENTINEL-PY-001',
    'SENTINEL-DOC-HTML-001',
    'SENTINEL-DOC-HTML-002',
    'SENTINEL-BIN-005',
    'SENTINEL-BIN-006',
    'SENTINEL-BIN-007',
    'SENTINEL-ARC-001',
    'SENTINEL-ARC-002',
    'SENTINEL-ARC-003',
    'SENTINEL-ARC-004',
    'SENTINEL-ARC-005',
    'SENTINEL-SC-010',
    'SENTINEL-SC-011',
    'SENTINEL-SC-012',
    'SENTINEL-DYN-001',
    'SENTINEL-DYN-004'
]);

const EXECUTION_RULES = new Set([
    'SENTINEL-SH-003',
    'SENTINEL-SH-004',
    'SENTINEL-SH-009',
    'SENTINEL-SH-015',
    'SENTINEL-SH-016',
    'SENTINEL-PS-002',
    'SENTINEL-PS-003',
    'SENTINEL-PS-005',
    'SENTINEL-PY-004',
    'SENTINEL-DOC-HTA-001',
    'SENTINEL-DOC-SVG-001',
    'SENTINEL-DOC-PDF-003',
    'SENTINEL-DOC-PDF-006',
    'SENTINEL-DOC-OLE-002',
    'SENTINEL-DOC-OOXML-001',
    'SENTINEL-BIN-001',
    'SENTINEL-SC-001',
    'SENTINEL-SC-002',
    'SENTINEL-SC-009',
    'SENTINEL-DYN-003'
]);

const PERSISTENCE_CRED_RULES = new Set([
    'SENTINEL-SH-005',
    'SENTINEL-SH-013',
    'SENTINEL-SH-017',
    'SENTINEL-SH-018',
    'SENTINEL-SH-019',
    'SENTINEL-SH-020',
    'SENTINEL-SH-023',
    'SENTINEL-JS-007',
    'SENTINEL-PS-006'
]);

const EXFIL_EVASION_RULES = new Set([
    'SENTINEL-SH-006',
    'SENTINEL-SH-007',
    'SENTINEL-SH-010',
    'SENTINEL-SH-021',
    'SENTINEL-SH-022',
    'SENTINEL-PS-004'
]);

function classifyFindingStage(finding) {
    if (!finding || finding.suppressed) return -1;
    const ruleId = String(finding.ruleId || '');
    const cat = String(finding.category || '').toLowerCase();
    const stage = String(finding.stage || '').toLowerCase();

    if (ruleId.startsWith('SENTINEL-SE-') || cat === 'social-engineering') return 5;

    if (ruleId === 'SENTINEL-KC-001') return 2;
    if (ruleId === 'SENTINEL-KC-002') return 3;
    if (ruleId === 'SENTINEL-KC-003') return 4;
    if (ruleId === 'SENTINEL-KC-004') return 2;

    if (EXFIL_EVASION_RULES.has(ruleId) || cat === 'exfiltration' || cat === 'defence-evasion') return 4;
    if (PERSISTENCE_CRED_RULES.has(ruleId) || cat === 'persistence' || cat === 'credential-access' || cat === 'collection' || cat === 'clipboard-access') return 3;
    if (EXECUTION_RULES.has(ruleId) || cat === 'execution' || cat === 'macro') return 2;
    if (REMOTE_FETCH_RULES.has(ruleId) || cat === 'downloader') return 1;
    if (STAGING_RULES.has(ruleId) || cat === 'obfuscation' || cat === 'polyglot' || cat === 'html-smuggling' || cat === 'supply-chain') return 0;

    if (Object.hasOwn(STAGE_INDEX_BY_STAGE_NAME, stage)) {
        return STAGE_INDEX_BY_STAGE_NAME[stage];
    }
    return 0;
}

function hasRulePrefix(findings, rules) {
    return findings.some((f) => rules.includes(f.ruleId));
}

function buildStageSummary(stageIndex, findings) {
    const list = Array.isArray(findings) ? findings : [];
    const rules = list.map((f) => String(f.ruleId || ''));

    if (stageIndex === 0) {
        if (hasRulePrefix(list, ['SENTINEL-SC-010', 'SENTINEL-SC-011', 'SENTINEL-SC-012'])) {
            return 'References a suspicious, typosquatted, or unverified package dependency.';
        }
        if (hasRulePrefix(list, ['SENTINEL-DOC-HTML-001', 'SENTINEL-DOC-HTML-002'])) {
            return 'Hides or smuggles an encoded secondary payload inside HTML markup.';
        }
        if (hasRulePrefix(list, ['SENTINEL-ARC-001', 'SENTINEL-ARC-003', 'SENTINEL-ARC-004', 'SENTINEL-ARC-005'])) {
            return 'Stages executable scripts, bundled dependencies, or traversal entries inside an archive.';
        }
        if (rules.some((r) => r.includes('-SH-011') || r.includes('-SH-002') || r.includes('-SH-014') || r.includes('-JS-001') || r.includes('-PS-001') || r.includes('-PY-001'))) {
            return 'Decodes or unpacks obfuscated payload data to conceal its real commands.';
        }
        return `Stages encoded or deceptive content (${list[0]?.name || 'suspicious markers'}).`;
    }

    if (stageIndex === 1) {
        if (hasRulePrefix(list, ['SENTINEL-SH-001'])) {
            return 'Downloads a remote script and pipes it directly into a shell interpreter.';
        }
        if (hasRulePrefix(list, ['SENTINEL-SH-008', 'SENTINEL-SH-012'])) {
            return 'Fetches a remote binary or payload into a temporary or hidden local path.';
        }
        if (hasRulePrefix(list, ['SENTINEL-SH-024']) && !hasRulePrefix(list, ['SENTINEL-SH-001', 'SENTINEL-SH-008', 'SENTINEL-SH-012'])) {
            return 'Downloads a remote file to a local path via curl or wget (common in build and installer scripts; verify the source URL).';
        }
        if (hasRulePrefix(list, ['SENTINEL-SC-003', 'SENTINEL-SC-005', 'SENTINEL-SC-007', 'SENTINEL-SC-008'])) {
            return 'Pulls package code from an external URL, VCS repository, or custom package index.';
        }
        return 'Contacts an external server to fetch secondary code or resources.';
    }

    if (stageIndex === 2) {
        if (hasRulePrefix(list, ['SENTINEL-KC-004']) && !hasRulePrefix(list, ['SENTINEL-KC-001'])) {
            return 'Downloads a remote file and marks it executable (common installer or build pattern; verify the download source).';
        }
        const parts = [];
        if (hasRulePrefix(list, ['SENTINEL-SH-004'])) {
            parts.push('marks the dropped file executable (chmod +x)');
        }
        if (hasRulePrefix(list, ['SENTINEL-SH-009', 'SENTINEL-SH-015', 'SENTINEL-SH-003'])) {
            parts.push('executes the staged payload or opens an interactive shell');
        }
        if (hasRulePrefix(list, ['SENTINEL-SC-001', 'SENTINEL-SC-002', 'SENTINEL-SC-009'])) {
            parts.push('runs automatic install or build lifecycle hooks');
        }
        if (parts.length > 0) {
            const joined = parts.join(' and ');
            return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
        }
        return `Triggers local code or binary execution (${list[0]?.name || 'execution indicator'}).`;
    }

    if (stageIndex === 3) {
        const hasPersist = list.some((f) => f.category === 'persistence' || f.ruleId === 'SENTINEL-SH-005' || f.ruleId === 'SENTINEL-PS-006' || f.ruleId === 'SENTINEL-KC-002');
        const hasCred = list.some((f) => f.category === 'credential-access' || f.category === 'collection' || f.category === 'clipboard-access');
        if (hasPersist && hasCred) {
            return 'Establishes startup persistence and harvests local credentials or sensitive files.';
        }
        if (hasPersist) {
            return 'Modifies shell profiles, startup entries, or system paths to persist across reboots.';
        }
        return 'Accesses sensitive credentials, SSH keys, browser stores, environment secrets, or clipboard data.';
    }

    if (stageIndex === 5) {
        if (hasRulePrefix(list, ['SENTINEL-SE-001', 'SENTINEL-SE-002', 'SENTINEL-SE-003'])) {
            return 'Attempts a ClickFix clipboard-poisoning attack by copying a deceptive shell or obfuscated command.';
        }
        if (hasRulePrefix(list, ['SENTINEL-SE-004', 'SENTINEL-SE-005', 'SENTINEL-SE-006', 'SENTINEL-SE-007', 'SENTINEL-SE-008'])) {
            return 'Presents a deceptive, lookalike, or high-risk credential form to harvest passwords or payment details.';
        }
        if (hasRulePrefix(list, ['SENTINEL-SE-009', 'SENTINEL-SE-010', 'SENTINEL-SE-011'])) {
            return 'Uses a fake login overlay, fullscreen scareware trap, or deceptive browser update lure.';
        }
        if (hasRulePrefix(list, ['SENTINEL-SE-012'])) {
            return 'Correlates a download with active social-engineering deception or a disguised double-extension filename.';
        }
        return 'Displays social-engineering or human-deception indicators.';
    }

    const hasExfil = list.some((f) => f.category === 'exfiltration' || f.ruleId === 'SENTINEL-SH-007' || f.ruleId === 'SENTINEL-SH-021' || f.ruleId === 'SENTINEL-SH-022' || f.ruleId === 'SENTINEL-KC-003');
    const hasAntiForensics = hasRulePrefix(list, ['SENTINEL-SH-006', 'SENTINEL-SH-010', 'SENTINEL-PS-004']);
    if (hasExfil && hasAntiForensics) {
        return 'Transmits collected data outbound whilst deleting tracks or disabling security controls.';
    }
    if (hasExfil) {
        return 'Exfiltrates local data or secrets over HTTP, DNS, or network sockets.';
    }
    return 'Attempts anti-forensics or defence evasion by clearing history, removing itself, or disabling protections.';
}

function formatMethodLabel(method) {
    const map = {
        base64: 'Base64',
        'utf16le-base64': 'UTF-16LE Base64',
        hex: 'Hex',
        'hex-escapes': 'Hex Escapes',
        'octal-escapes': 'Octal Escapes',
        'html-comment-base64': 'HTML Comment Base64',
        fromCharCode: 'fromCharCode'
    };
    return map[method] || String(method || 'Decoded');
}

function isBinaryOrGarbled(text) {
    if (!text) return false;
    if (text.includes('\uFFFD')) return true;
    let nonPrintable = 0;
    const sampleLen = Math.min(text.length, 1024);
    for (let i = 0; i < sampleLen; i += 1) {
        const code = text.charCodeAt(i);
        if ((code < 0x20 && code !== 0x09 && code !== 0x0A && code !== 0x0D) || (code >= 0x7F && code <= 0x9F)) {
            nonPrintable += 1;
        }
    }
    return (nonPrintable / sampleLen) > 0.15;
}

function describeDecodedContent(text) {
    const raw = String(text || '').trim();
    if (!raw) return 'empty content';
    if (isBinaryOrGarbled(raw)) {
        return 'binary or non-text data';
    }
    if (/(?:curl|wget|Invoke-WebRequest|urllib\.request|fetch\()/i.test(raw)) {
        return 'a command fetching a remote payload';
    }
    if (/(?:eval\(|Function\(|exec\(|bash|sh\s+-c|powershell|iex\b)/i.test(raw)) {
        return 'dynamic code execution instructions';
    }
    if (/<script[\s>]/i.test(raw)) {
        return 'an embedded HTML/JavaScript block';
    }
    if (/https?:\/\//i.test(raw)) {
        return 'content referencing an external URL';
    }
    const clean = raw.replace(/[\x00-\x1F\x7F-\x9F]/g, ' ').replace(/\s+/g, ' ').trim();
    return `readable text ("${clean.slice(0, 48)}${clean.length > 48 ? '...' : ''}")`;
}

function buildDecodedLayersStory(decodedLayers) {
    const layers = Array.isArray(decodedLayers) ? decodedLayers : [];
    const steps = [];
    const descriptions = [];

    for (let i = 0; i < layers.length; i += 1) {
        const layer = layers[i] || {};
        const depth = layer.depth || (i + 1);
        const method = layer.method || 'decoded';
        const prettyMethod = formatMethodLabel(method);
        const line = Number(layer.line) || 1;
        const text = String(layer.text || '');
        const byteLength = Buffer.byteLength(text, 'utf8');
        const parentIndex = typeof layer.parentIndex === 'number' ? layer.parentIndex : null;
        const what = describeDecodedContent(text);
        const summary = `Layer ${depth} (${prettyMethod}, Line ${line}): ${byteLength} B, ${what}`;
        const preview = what === 'binary or non-text data'
            ? '[binary or non-text data]'
            : text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFFFD]/g, '').slice(0, 140);

        descriptions.push(what);
        steps.push({
            depth,
            method,
            line,
            byteLength,
            parentIndex,
            summary,
            preview
        });
    }

    const hasChild = new Set();
    for (let i = 0; i < steps.length; i += 1) {
        const pIdx = steps[i].parentIndex;
        if (pIdx !== null && pIdx >= 0 && pIdx < steps.length && pIdx !== i) {
            hasChild.add(pIdx);
        }
    }

    const chains = [];
    for (let i = 0; i < steps.length; i += 1) {
        if (hasChild.has(i)) continue;
        const pathIndices = [];
        const visited = new Set();
        let cur = i;
        while (cur !== null && cur >= 0 && cur < steps.length && !visited.has(cur)) {
            visited.add(cur);
            pathIndices.unshift(cur);
            cur = steps[cur].parentIndex;
        }
        const parts = pathIndices.map((idx, pos) => {
            const s = steps[idx];
            const label = `Layer ${s.depth} (${formatMethodLabel(s.method)})`;
            return pos === pathIndices.length - 1 ? `${label}: ${descriptions[idx]}` : label;
        });
        chains.push(parts.join(' -> '));
    }

    return {
        steps,
        chainSummary: chains.join(' | ')
    };
}

function buildAttackNarrative({
    findings = [],
    decodedLayers = [],
    stages = [],
    verdict = 'clean'
} = {}) {
    const list = Array.isArray(findings) ? findings : [];
    const buckets = [[], [], [], [], [], []];
    let hasKillChain = false;

    for (let i = 0; i < list.length; i += 1) {
        const f = list[i];
        if (!f || f.suppressed) continue;
        if (String(f.ruleId || '').startsWith('SENTINEL-KC-') && (f.severity === 'High' || f.severity === 'Critical')) {
            hasKillChain = true;
        }
        const idx = classifyFindingStage(f);
        if (idx >= 0 && idx < buckets.length) {
            buckets[idx].push(f);
        }
    }

    const steps = [];
    for (let i = 0; i < NARRATIVE_PHASES.length; i += 1) {
        const group = buckets[i];
        if (group.length === 0) continue;

        const evidence = [];
        const seenEv = new Set();
        for (let j = 0; j < group.length; j += 1) {
            const f = group[j];
            const ruleId = String(f.ruleId || 'RULE');
            const line = Number(f.line) || 1;
            const offset = typeof f.offset === 'number' ? f.offset : null;
            const evKey = `${ruleId}|${line}|${offset === null ? '' : offset}`;
            if (seenEv.has(evKey)) continue;
            seenEv.add(evKey);
            evidence.push({
                ruleId,
                line,
                offset,
                snippet: String(f.snippet || '').slice(0, 120)
            });
            if (evidence.length >= 6) break;
        }

        steps.push({
            phase: NARRATIVE_PHASES[i],
            summary: buildStageSummary(i, group),
            evidence
        });
    }

    const decodedStory = buildDecodedLayersStory(decodedLayers);

    let oneLineSummary = 'No known threats or suspicious patterns detected.';
    if (steps.length >= 2) {
        const chain = steps.map((s) => s.phase).join(' -> ');
        oneLineSummary = `${steps.length}-stage attack chain: ${chain}`;
    } else if (steps.length === 1) {
        oneLineSummary = `${steps[0].phase}: ${steps[0].summary}`;
    } else if (verdict !== 'clean' && Array.isArray(stages) && stages.length > 0) {
        oneLineSummary = `Suspicious behaviour detected across: ${stages.join(', ')}.`;
    }

    if (oneLineSummary.length > 120) {
        oneLineSummary = `${oneLineSummary.slice(0, 117)}...`;
    }

    return {
        steps,
        decodedStory,
        oneLineSummary,
        hasKillChain
    };
}

module.exports = {
    NARRATIVE_PHASES,
    classifyFindingStage,
    buildStageSummary,
    buildDecodedLayersStory,
    buildAttackNarrative
};
