// engine/scripts/ast/pythonAst.js
// Pure-JS Python tokeniser and AST analyser for malicious script patterns

'use strict';

function stripPythonComments(code) {
    let out = '';
    let i = 0;
    const len = code.length;
    let quote = null;
    let triple = false;

    while (i < len) {
        const ch = code[i];
        if (!quote) {
            if (ch === '#') {
                while (i < len && code[i] !== '\n') i += 1;
                continue;
            }
            if (ch === "'" || ch === '"') {
                if (code[i + 1] === ch && code[i + 2] === ch) {
                    quote = ch;
                    triple = true;
                    out += code.slice(i, i + 3);
                    i += 3;
                    continue;
                }
                quote = ch;
                triple = false;
                out += ch;
                i += 1;
                continue;
            }
            out += ch;
            i += 1;
        } else {
            if (ch === '\\' && i + 1 < len) {
                out += code.slice(i, i + 2);
                i += 2;
                continue;
            }
            if (triple) {
                if (ch === quote && code[i + 1] === quote && code[i + 2] === quote) {
                    out += code.slice(i, i + 3);
                    i += 3;
                    quote = null;
                    triple = false;
                    continue;
                }
            } else if (ch === quote || ch === '\n') {
                out += ch;
                i += 1;
                quote = null;
                continue;
            }
            out += ch;
            i += 1;
        }
    }
    return out;
}

function analysePythonAst(code) {
    if (typeof code !== 'string' || !code.trim()) {
        return { parsed: false, findings: [], extractedPayloads: [], stages: new Set() };
    }

    const clean = stripPythonComments(code);
    const lines = clean.split(/\r?\n/);
    const findings = [];
    const extractedPayloads = [];
    const stages = new Set();
    const imports = new Set();

    let hasNetworkFetch = false;
    let hasExecSink = false;
    let fetchLine = 1;
    let hasSocketConnect = false;
    let hasPtyOrDup2 = false;
    let revShellLine = 1;

    const addFinding = (f) => {
        findings.push(f);
        if (f.stage) stages.add(f.stage);
    };

    for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (!trimmed) continue;
        const lineNum = i + 1;

        const impMatch = /^(?:import|from)\s+([a-zA-Z0-9_.,\s]+)/.exec(trimmed);
        if (impMatch) {
            for (const part of impMatch[1].split(/[\s,]+/)) {
                if (part && part !== 'import') imports.add(part.split('.')[0]);
            }
        }

        // Obfuscated dynamic exec/eval
        if (/\b(exec|eval|compile)\s*\(/.test(trimmed)) {
            hasExecSink = true;
            if (/\b(b64decode|urlsafe_b64decode|decompress|marshal\.loads|codecs\.decode|fromhex)\b/.test(trimmed)) {
                addFinding({
                    ruleId: 'SENTINEL-PY-001',
                    name: 'Python Obfuscated Code Execution',
                    category: 'obfuscation',
                    severity: 'Critical',
                    stage: 'evasion',
                    line: lineNum,
                    explanation: 'Decodes or decompresses an embedded payload directly into dynamic execution.',
                    snippet: trimmed.slice(0, 120)
                });
                stages.add('execution');

                const b64 = /['"]([A-Za-z0-9+/=]{16,})['"]/.exec(trimmed);
                if (b64) {
                    extractedPayloads.push({ method: 'base64', raw: b64[1], line: lineNum });
                }
            }
        }

        if (/\bsubprocess\.(?:run|Popen|call|check_output)\b/.test(trimmed) && /shell\s*=\s*True/.test(trimmed)) {
            hasExecSink = true;
            addFinding({
                ruleId: 'SENTINEL-PY-002',
                name: 'Python Subprocess Shell Execution',
                category: 'execution',
                severity: 'Medium',
                stage: 'execution',
                line: lineNum,
                explanation: 'Invokes subprocess with shell=True, allowing arbitrary shell command execution.',
                snippet: trimmed.slice(0, 120)
            });
        } else if (/\bos\.(?:system|popen)\s*\(/.test(trimmed)) {
            hasExecSink = true;
            addFinding({
                ruleId: 'SENTINEL-PY-002',
                name: 'Python OS Shell Execution',
                category: 'execution',
                severity: 'Medium',
                stage: 'execution',
                line: lineNum,
                explanation: 'Executes a shell command via os.system() or os.popen().',
                snippet: trimmed.slice(0, 120)
            });
        }

        if (/\b(urllib\.request|requests\.(?:get|post)|http\.client)\b/.test(trimmed)) {
            hasNetworkFetch = true;
            fetchLine = lineNum;
        }

        if (/\.connect\s*\(/.test(trimmed) && imports.has('socket')) {
            hasSocketConnect = true;
            revShellLine = lineNum;
        }
        if (/\b(pty\.spawn|os\.dup2)\b/.test(trimmed)) {
            hasPtyOrDup2 = true;
            revShellLine = lineNum;
        }
    }

    if (hasSocketConnect && hasPtyOrDup2) {
        addFinding({
            ruleId: 'SENTINEL-PY-003',
            name: 'Python Reverse Shell Pattern',
            category: 'reverse-shell',
            severity: 'Critical',
            stage: 'execution',
            line: revShellLine,
            explanation: 'Combines socket.connect() with pty.spawn() or os.dup2() to bind an interactive remote shell.',
            snippet: 'socket.connect + pty.spawn/dup2'
        });
        stages.add('exfiltration');
    }

    if (hasNetworkFetch && hasExecSink) {
        addFinding({
            ruleId: 'SENTINEL-PY-004',
            name: 'Python Network Staging and Execution',
            category: 'downloader',
            severity: 'High',
            stage: 'staging',
            line: fetchLine,
            explanation: 'Fetches remote content alongside dynamic execution or shell invocation.',
            snippet: 'urllib/requests + exec/subprocess'
        });
    }

    return { parsed: true, findings, extractedPayloads, stages };
}

module.exports = {
    stripPythonComments,
    analysePythonAst
};
