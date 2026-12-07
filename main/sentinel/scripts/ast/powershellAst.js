// engine/scripts/ast/powershellAst.js
// Pure-JS PowerShell lexer and AST analyser with backtick deobfuscation

'use strict';

function normalisePowerShell(code) {
    let out = '';
    let i = 0;
    const len = code.length;
    let inSingle = false;
    let inDouble = false;

    while (i < len) {
        const ch = code[i];

        if (!inSingle && !inDouble) {
            if (ch === '<' && code[i + 1] === '#') {
                i += 2;
                while (i < len && !(code[i] === '#' && code[i + 1] === '>')) {
                    if (code[i] === '\n') out += '\n';
                    i += 1;
                }
                i += 2;
                out += ' ';
                continue;
            }
            if (ch === '#') {
                while (i < len && code[i] !== '\n') i += 1;
                continue;
            }
            if (ch === '`') {
                // Strip backtick obfuscation unless escaping newline
                if (code[i + 1] === '\n') {
                    out += '\n';
                    i += 2;
                } else {
                    i += 1;
                }
                continue;
            }
            if (ch === "'") {
                inSingle = true;
                out += ch;
                i += 1;
                continue;
            }
            if (ch === '"') {
                inDouble = true;
                out += ch;
                i += 1;
                continue;
            }
            out += ch;
            i += 1;
        } else if (inSingle) {
            out += ch;
            if (ch === "'") {
                if (code[i + 1] === "'") {
                    out += "'";
                    i += 2;
                    continue;
                }
                inSingle = false;
            }
            i += 1;
        } else {
            if (ch === '`') {
                if (code[i + 1] === '"' || code[i + 1] === '`') {
                    out += code[i + 1];
                    i += 2;
                    continue;
                }
                i += 1;
                continue;
            }
            out += ch;
            if (ch === '"') {
                inDouble = false;
            }
            i += 1;
        }
    }

    return out;
}

function analysePowerShellAst(code) {
    if (typeof code !== 'string' || !code.trim()) {
        return { parsed: false, findings: [], extractedPayloads: [], stages: new Set() };
    }

    const normalised = normalisePowerShell(code);
    const lines = normalised.split(/\r?\n/);
    const findings = [];
    const extractedPayloads = [];
    const stages = new Set();

    let hasDownload = false;
    let downloadLine = 1;
    let hasExec = false;
    let execLine = 1;

    const addFinding = (f) => {
        findings.push(f);
        if (f.stage) stages.add(f.stage);
    };

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const trimmed = line.trim();
        if (!trimmed) continue;
        const lineNum = i + 1;

        const encMatch = /(?:^|\s)-(?:enc|encodedcommand|ec|e)\s+['"]?([A-Za-z0-9+/=]{16,})['"]?/i.exec(trimmed);
        if (encMatch) {
            addFinding({
                ruleId: 'SENTINEL-PS-001',
                name: 'PowerShell Encoded Command Execution',
                category: 'obfuscation',
                severity: 'Critical',
                stage: 'evasion',
                line: lineNum,
                explanation: 'Executes a base64 UTF-16LE encoded PowerShell payload.',
                snippet: trimmed.slice(0, 120)
            });
            stages.add('execution');
            extractedPayloads.push({ method: 'utf16le-base64', raw: encMatch[1], line: lineNum });
        }

        const fromB64Re = /FromBase64String\s*\(\s*['"]([A-Za-z0-9+/=]{16,})['"]\s*\)/gi;
        let b64Match;
        while ((b64Match = fromB64Re.exec(trimmed)) !== null) {
            const isUnicode = /Encoding\]::Unicode/i.test(trimmed);
            extractedPayloads.push({
                method: isUnicode ? 'utf16le-base64' : 'base64',
                raw: b64Match[1],
                line: lineNum
            });
            stages.add('evasion');
        }

        if (/\b(Invoke-WebRequest|iwr|Invoke-RestMethod|irm|DownloadString|DownloadFile|Net\.WebClient|Start-BitsTransfer)\b/i.test(trimmed)) {
            hasDownload = true;
            downloadLine = lineNum;
        }
        if (/\b(Invoke-Expression|iex)\b/i.test(trimmed)) {
            hasExec = true;
            execLine = lineNum;
        }

        if (/-ExecutionPolicy\s+Bypass\b|-ep\s+bypass\b|-WindowStyle\s+Hidden\b|-w\s+hidden\b/i.test(trimmed)) {
            addFinding({
                ruleId: 'SENTINEL-PS-003',
                name: 'PowerShell Policy Bypass or Hidden Window',
                category: 'defence-evasion',
                severity: 'Medium',
                stage: 'evasion',
                line: lineNum,
                explanation: 'Bypasses PowerShell execution policy or hides the console window.',
                snippet: trimmed.slice(0, 120)
            });
        }

        if (/\b(Set-MpPreference|Add-MpPreference|AmsiUtils|amsiInitFailed)\b/i.test(trimmed)) {
            addFinding({
                ruleId: 'SENTINEL-PS-004',
                name: 'Windows Defender or AMSI Tampering',
                category: 'defence-evasion',
                severity: 'Critical',
                stage: 'evasion',
                line: lineNum,
                explanation: 'Attempts to disable Microsoft Defender protections or patch AMSI.',
                snippet: trimmed.slice(0, 120)
            });
        }

        if (/\b(certutil\b.*(?:-urlcache|-decode)|bitsadmin\b.*\/transfer|mshta\b.*https?:|regsvr32\b.*\/i:http)/i.test(trimmed)) {
            addFinding({
                ruleId: 'SENTINEL-PS-005',
                name: 'Windows LOLBin Remote Payload Execution',
                category: 'downloader',
                severity: 'High',
                stage: 'staging',
                line: lineNum,
                explanation: 'Uses a signed Windows Living-Off-the-Land binary to fetch or execute remote payloads.',
                snippet: trimmed.slice(0, 120)
            });
            stages.add('execution');
        }

        if (/CurrentVersion\\Run\b|schtasks\s+\/create\b/i.test(trimmed)) {
            addFinding({
                ruleId: 'SENTINEL-PS-006',
                name: 'Windows Persistence Mechanism',
                category: 'persistence',
                severity: 'High',
                stage: 'persistence',
                line: lineNum,
                explanation: 'Configures Windows Registry Run keys or scheduled tasks for persistence.',
                snippet: trimmed.slice(0, 120)
            });
        }
    }

    if (hasDownload && hasExec) {
        addFinding({
            ruleId: 'SENTINEL-PS-002',
            name: 'PowerShell Download and Execute Cradle',
            category: 'downloader',
            severity: 'High',
            stage: 'staging',
            line: Math.min(downloadLine, execLine),
            explanation: 'Downloads a remote script and evaluates it in memory via Invoke-Expression/IEX.',
            snippet: 'WebClient/IWR + IEX'
        });
        stages.add('execution');
    }

    return { parsed: true, findings, extractedPayloads, stages };
}

module.exports = {
    normalisePowerShell,
    analysePowerShellAst
};
