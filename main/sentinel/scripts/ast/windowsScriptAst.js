// main/sentinel/scripts/ast/windowsScriptAst.js
// Bounded static deobfuscator and LOLBin detector for .bat, .cmd, .vbs, and .wsf scripts

'use strict';

const MAX_SCRIPT_BYTES = 1024 * 1024;
const MAX_SET_VARS = 64;

const CARET_TOKEN_RE = /(?:[A-Za-z0-9]\^){3,}[A-Za-z0-9]/;
const SET_ASSIGN_RE = /^\s*set\s+(?:"([A-Za-z0-9_]+)=([^"\r\n]*)"|([A-Za-z0-9_]+)=([^\r\n]*))/im;
const SLICE_REF_RE = /%([A-Za-z0-9_]+):~(-?\d+)(?:,(-?\d+))?%/g;

const LOLBIN_PATTERNS = [
    { re: /\bmshta(?:\.exe)?\b[^\r\n]*(?:https?:\/\/|vbscript:|javascript:)/i, label: 'mshta remote or script execution' },
    { re: /\brundll32(?:\.exe)?\b[^\r\n]*(?:javascript:|https?:\/\/|shell32)/i, label: 'rundll32 script or URL execution' },
    { re: /\bregsvr32(?:\.exe)?\b[^\r\n]*(?:\/i:https?:\/\/|scrobj\.dll)/i, label: 'regsvr32 squiblydoo execution' },
    { re: /\bbitsadmin(?:\.exe)?\b[^\r\n]*\/transfer\b/i, label: 'bitsadmin file transfer' },
    { re: /\bcertutil(?:\.exe)?\b[^\r\n]*(?:-urlcache|-decode)\b/i, label: 'certutil download or decode' },
    { re: /\bmsiexec(?:\.exe)?\b[^\r\n]*https?:\/\//i, label: 'msiexec remote installer' },
    { re: /\bwmic(?:\.exe)?\b[^\r\n]*process\s+call\s+create\b/i, label: 'wmic process creation' },
    { re: /\bforfiles(?:\.exe)?\b[^\r\n]*\bcmd(?:\.exe)?\s+\/c\b/i, label: 'forfiles cmd execution' },
    { re: /\bconhost(?:\.exe)?\b[^\r\n]*--headless\b/i, label: 'conhost headless execution' }
];

const VBS_WSHELL_RE = /\bCreateObject\s*\(\s*["'](?:WScript\.Shell|Shell\.Application)["']\s*\)/i;
const VBS_EXEC_METHOD_RE = /\.(?:Run|Exec|ShellExecute)(?:\s*\(|\s+["']|\s+[A-Za-z_])/i;
const VBS_DOWNLOADER_RE = /\b(?:MSXML2\.(?:Server)?XMLHTTP|WinHttp\.WinHttpRequest|ADODB\.Stream)\b/i;
const VBS_SAVE_OR_SEND_RE = /\.(?:SaveToFile|Send|Open)\b/i;
const VBS_CHR_SEQ_RE = /(?:ChrW?\s*\(\s*\d{2,3}\s*\)\s*(?:&|\+)\s*){5,}ChrW?\s*\(\s*\d{2,3}\s*\)/gi;
const VBS_STRREVERSE_RE = /\bStrReverse\s*\(\s*"([^"\r\n]{6,512})"\s*\)/gi;

function findLineNumber(lines, regex) {
    for (let i = 0; i < lines.length; i += 1) {
        if (regex.test(lines[i])) {
            return { line: i + 1, snippet: lines[i].trim().slice(0, 160) };
        }
    }
    return { line: 1, snippet: '' };
}

function resolveSliceSubstr(val, start, len) {
    const s = start < 0 ? Math.max(0, val.length + start) : start;
    if (len === undefined) return val.slice(s);
    if (len < 0) return val.slice(s, Math.max(s, val.length + len));
    return val.slice(s, s + len);
}

function deobfuscateBatchSlices(input) {
    const lines = input.split(/\r?\n/);
    const vars = new Map();
    for (let i = 0; i < lines.length && vars.size < MAX_SET_VARS; i += 1) {
        const m = SET_ASSIGN_RE.exec(lines[i]);
        if (!m) continue;
        const name = (m[1] || m[3] || '').toLowerCase();
        const val = m[2] !== undefined ? m[2] : (m[4] || '');
        if (name) vars.set(name, val);
    }

    if (vars.size === 0) return { count: 0, text: input };

    let count = 0;
    const text = input.replace(SLICE_REF_RE, (full, varName, startStr, lenStr) => {
        const key = String(varName || '').toLowerCase();
        if (!vars.has(key)) return full;
        const val = vars.get(key);
        const start = Number.parseInt(startStr, 10);
        const len = lenStr !== undefined ? Number.parseInt(lenStr, 10) : undefined;
        count += 1;
        return resolveSliceSubstr(val, start, len);
    });

    return { count, text };
}

function decodeChrSequence(expr) {
    const numRe = /ChrW?\s*\(\s*(\d{2,3})\s*\)/gi;
    let out = '';
    let m;
    while ((m = numRe.exec(expr)) !== null) {
        const code = Number.parseInt(m[1], 10);
        if (code >= 9 && code <= 126) {
            out += String.fromCharCode(code);
        }
    }
    return out;
}

/**
 * Analyse Windows .bat, .cmd, .vbs, and .wsf scripts statically.
 * @param {string} text
 */
function analyseWindowsScript(text) {
    const input = String(text || '').slice(0, MAX_SCRIPT_BYTES);
    const lines = input.split(/\r?\n/);
    const findings = [];
    const extractedPayloads = [];
    const stages = new Set();

    let effectiveText = input;

    if (CARET_TOKEN_RE.test(input)) {
        const hit = findLineNumber(lines, CARET_TOKEN_RE);
        const deob = input.replace(/\^([^\r\n])/g, '$1');
        effectiveText = deob;
        stages.add('evasion');
        findings.push({
            ruleId: 'SENTINEL-WIN-007',
            name: 'Batch Caret (^) Command Obfuscation',
            category: 'obfuscation',
            severity: 'High',
            stage: 'evasion',
            line: hit.line,
            explanation: 'Windows batch script uses repeated caret (^) escapes to disguise command or LOLBin names.',
            snippet: hit.snippet
        });
        extractedPayloads.push({
            method: 'plain-text',
            raw: deob,
            line: hit.line
        });
    }

    const sliceRes = deobfuscateBatchSlices(effectiveText);
    if (sliceRes.count >= 3) {
        effectiveText = sliceRes.text;
        stages.add('evasion');
        findings.push({
            ruleId: 'SENTINEL-WIN-008',
            name: 'Batch Environment Variable Substring Obfuscation',
            category: 'obfuscation',
            severity: 'High',
            stage: 'evasion',
            line: 1,
            explanation: 'Windows batch script reconstructs commands dynamically using %VAR:~start,len% substring slicing.',
            snippet: sliceRes.text.trim().slice(0, 160)
        });
        extractedPayloads.push({
            method: 'plain-text',
            raw: sliceRes.text,
            line: 1
        });
    }

    const effLines = effectiveText.split(/\r?\n/);
    for (let i = 0; i < LOLBIN_PATTERNS.length; i += 1) {
        const pat = LOLBIN_PATTERNS[i];
        if (pat.re.test(effectiveText)) {
            const hit = findLineNumber(effLines, pat.re);
            stages.add('execution');
            findings.push({
                ruleId: 'SENTINEL-WIN-009',
                name: 'Windows LOLBin Remote or Script Execution',
                category: 'lolbin',
                severity: 'High',
                stage: 'execution',
                line: hit.line,
                explanation: `Detected Windows living-off-the-land binary pattern (${pat.label}).`,
                snippet: hit.snippet || effectiveText.trim().slice(0, 160)
            });
            break;
        }
    }

    if (VBS_WSHELL_RE.test(effectiveText) && VBS_EXEC_METHOD_RE.test(effectiveText)) {
        const hit = findLineNumber(effLines, VBS_WSHELL_RE);
        stages.add('execution');
        findings.push({
            ruleId: 'SENTINEL-WIN-010',
            name: 'VBScript / WSF Shell Command Execution',
            category: 'execution',
            severity: 'High',
            stage: 'execution',
            line: hit.line,
            explanation: 'VBScript or WSF creates a WScript.Shell/Shell.Application COM object and invokes Run, Exec, or ShellExecute.',
            snippet: hit.snippet
        });
    }

    if (VBS_DOWNLOADER_RE.test(effectiveText) && VBS_SAVE_OR_SEND_RE.test(effectiveText)) {
        const hit = findLineNumber(effLines, VBS_DOWNLOADER_RE);
        stages.add('staging');
        findings.push({
            ruleId: 'SENTINEL-WIN-011',
            name: 'VBScript / WSF Remote Fetch and Stream Dropper',
            category: 'downloader',
            severity: 'Critical',
            stage: 'staging',
            line: hit.line,
            explanation: 'VBScript or WSF uses XMLHTTP/WinHttp with ADODB.Stream to download and write payloads to disk.',
            snippet: hit.snippet
        });
    }

    const decodedVbs = [];
    VBS_CHR_SEQ_RE.lastIndex = 0;
    let m;
    while ((m = VBS_CHR_SEQ_RE.exec(effectiveText)) !== null && decodedVbs.length < 10) {
        const str = decodeChrSequence(m[0]);
        if (str.length >= 6) decodedVbs.push(str);
    }
    VBS_CHR_SEQ_RE.lastIndex = 0;

    VBS_STRREVERSE_RE.lastIndex = 0;
    while ((m = VBS_STRREVERSE_RE.exec(effectiveText)) !== null && decodedVbs.length < 10) {
        const rev = m[1].split('').reverse().join('');
        if (rev.length >= 6) decodedVbs.push(rev);
    }
    VBS_STRREVERSE_RE.lastIndex = 0;

    if (decodedVbs.length > 0) {
        stages.add('evasion');
        const combined = decodedVbs.join('\n');
        findings.push({
            ruleId: 'SENTINEL-WIN-012',
            name: 'VBScript Chr() / StrReverse() String Obfuscation',
            category: 'obfuscation',
            severity: 'High',
            stage: 'evasion',
            line: 1,
            explanation: 'VBScript decodes obfuscated strings using Chr() concatenation or StrReverse().',
            snippet: combined.slice(0, 160)
        });
        extractedPayloads.push({
            method: 'plain-text',
            raw: combined,
            line: 1
        });
    }

    return {
        parsed: true,
        findings,
        extractedPayloads,
        stages
    };
}

module.exports = {
    MAX_SCRIPT_BYTES,
    analyseWindowsScript
};
