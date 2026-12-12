// engine/scripts/ast/jsAst.js
// ESTree AST analyser for JavaScript and inline HTML scripts using lazy-loaded acorn

'use strict';

let cachedAcorn = null;

function getAcorn() {
    if (!cachedAcorn) {
        cachedAcorn = require('acorn');
    }
    return cachedAcorn;
}

const MAX_AST_BYTES = 2 * 1024 * 1024;
const MAX_WALK_DEPTH = 256;
const MAX_NODES = 100000;

function resolveStaticString(node, depth = 0) {
    if (!node || depth > 32) return null;
    if (node.type === 'Literal' && typeof node.value === 'string') {
        return node.value;
    }
    if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
        return node.quasis.map((q) => (q.value && q.value.cooked != null ? q.value.cooked : '')).join('');
    }
    if (node.type === 'BinaryExpression' && node.operator === '+') {
        const left = resolveStaticString(node.left, depth + 1);
        const right = resolveStaticString(node.right, depth + 1);
        if (left !== null && right !== null) {
            return left + right;
        }
    }
    if (
        node.type === 'CallExpression' &&
        node.callee &&
        node.callee.type === 'MemberExpression' &&
        !node.callee.computed &&
        node.callee.object.type === 'Identifier' &&
        node.callee.object.name === 'String' &&
        node.callee.property.type === 'Identifier' &&
        node.callee.property.name === 'fromCharCode' &&
        node.arguments.length > 0 &&
        node.arguments.length <= 4096
    ) {
        const codes = [];
        for (let i = 0; i < node.arguments.length; i += 1) {
            const arg = node.arguments[i];
            if (arg.type !== 'Literal' || typeof arg.value !== 'number' || !Number.isInteger(arg.value)) {
                return null;
            }
            codes.push(arg.value & 0xFFFF);
        }
        return String.fromCharCode(...codes);
    }
    return null;
}

function getMemberName(node) {
    if (!node || node.type !== 'MemberExpression') return null;
    if (!node.computed && node.property.type === 'Identifier') {
        return node.property.name;
    }
    if (node.computed) {
        return resolveStaticString(node.property);
    }
    return null;
}

function parseJsSafe(code) {
    const acorn = getAcorn();
    const baseOpts = {
        ecmaVersion: 'latest',
        allowHashBang: true,
        allowReturnOutsideFunction: true,
        locations: true
    };
    try {
        return acorn.parse(code, { ...baseOpts, sourceType: 'module' });
    } catch (_) {
        try {
            return acorn.parse(code, { ...baseOpts, sourceType: 'script' });
        } catch (__) {
            return null;
        }
    }
}

function analyseJsAst(code) {
    const empty = { parsed: false, findings: [], extractedPayloads: [], stages: new Set() };
    if (typeof code !== 'string' || !code.trim()) return empty;
    if (Buffer.byteLength(code, 'utf8') > MAX_AST_BYTES) return empty;

    const ast = parseJsSafe(code);
    if (!ast) return empty;

    const findings = [];
    const extractedPayloads = [];
    const stages = new Set();

    let hasBlob = false;
    let hasObjectUrl = false;
    let hasDownloadTrigger = false;
    let smugglingLine = 1;

    let hasSensitiveRead = false;
    let hasNetworkSend = false;
    let exfilLine = 1;

    let nodeCount = 0;

    function addFinding(f) {
        findings.push(f);
        if (f.stage) stages.add(f.stage);
    }

    function walk(node, depth) {
        if (!node || typeof node !== 'object') return;
        if (depth > MAX_WALK_DEPTH || nodeCount >= MAX_NODES) return;
        nodeCount += 1;

        const line = node.loc && node.loc.start ? node.loc.start.line : 1;

        if (node.type === 'CallExpression') {
            const callee = node.callee;

            // Direct eval call
            if (callee.type === 'Identifier' && callee.name === 'eval') {
                addFinding({
                    ruleId: 'SENTINEL-JS-001',
                    name: 'Dynamic JavaScript Evaluation (eval)',
                    category: 'execution',
                    severity: 'High',
                    stage: 'execution',
                    line,
                    explanation: 'Invokes dynamic evaluation to execute constructed JavaScript code.',
                    snippet: 'eval call'
                });
            }

            // Indirect (0, eval) call
            if (callee.type === 'SequenceExpression' && callee.expressions.length > 0) {
                const last = callee.expressions[callee.expressions.length - 1];
                if (last.type === 'Identifier' && last.name === 'eval') {
                    addFinding({
                        ruleId: 'SENTINEL-JS-001',
                        name: 'Indirect Dynamic Evaluation (eval)',
                        category: 'execution',
                        severity: 'High',
                        stage: 'execution',
                        line,
                        explanation: 'Uses an indirect sequence expression to invoke global eval.',
                        snippet: 'indirect eval call'
                    });
                }
            }

            // Function(...) call without new
            if (callee.type === 'Identifier' && callee.name === 'Function') {
                addFinding({
                    ruleId: 'SENTINEL-JS-001',
                    name: 'Dynamic Function Constructor',
                    category: 'execution',
                    severity: 'High',
                    stage: 'execution',
                    line,
                    explanation: 'Constructs executable code at runtime via Function().',
                    snippet: 'Function(...)'
                });
            }

            // setTimeout / setInterval with string argument
            if (
                callee.type === 'Identifier' &&
                (callee.name === 'setTimeout' || callee.name === 'setInterval') &&
                node.arguments.length >= 1
            ) {
                const strArg = resolveStaticString(node.arguments[0]);
                if (strArg !== null) {
                    addFinding({
                        ruleId: 'SENTINEL-JS-002',
                        name: 'Timer String Code Evaluation',
                        category: 'execution',
                        severity: 'Medium',
                        stage: 'execution',
                        line,
                        explanation: `Passes a code string to ${callee.name}() instead of a function reference.`,
                        snippet: `${callee.name}("...")`
                    });
                }
            }

            // Computed global eval e.g. window['ev' + 'al'](...)
            if (callee.type === 'MemberExpression') {
                const propName = getMemberName(callee);
                if (propName === 'eval' || propName === 'Function') {
                    addFinding({
                        ruleId: 'SENTINEL-JS-001',
                        name: `Computed Dynamic Evaluation (${propName})`,
                        category: 'evasion',
                        severity: 'High',
                        stage: 'execution',
                        line,
                        explanation: `Resolves "${propName}" dynamically via a member expression to evade naive static scans.`,
                        snippet: `[ '${propName}' ](...)`
                    });
                    stages.add('evasion');
                }
                if (propName === 'createObjectURL' || propName === 'msSaveOrOpenBlob') {
                    hasObjectUrl = true;
                    smugglingLine = line;
                }
                if (propName === 'click') {
                    hasDownloadTrigger = true;
                    smugglingLine = line;
                }
                if (propName === 'sendBeacon') {
                    hasNetworkSend = true;
                    exfilLine = line;
                }
                if ((propName === 'readText' || propName === 'read') && getMemberName(callee.object) === 'clipboard') {
                    addFinding({
                        ruleId: 'SENTINEL-JS-007',
                        name: 'Clipboard Content Read / Hijack Pattern',
                        category: 'clipboard-access',
                        severity: 'High',
                        stage: 'exfiltration',
                        line,
                        explanation: 'Reads system clipboard contents via navigator.clipboard, a common crypto-clipper and credential-stealer primitive.',
                        snippet: `navigator.clipboard.${propName}()`
                    });
                }
                if (
                    callee.object.type === 'Identifier' &&
                    callee.object.name === 'String' &&
                    propName === 'fromCharCode' &&
                    node.arguments.length >= 6
                ) {
                    const decoded = resolveStaticString(node);
                    addFinding({
                        ruleId: 'SENTINEL-JS-003',
                        name: 'Character-Code Obfuscation (String.fromCharCode)',
                        category: 'obfuscation',
                        severity: 'Medium',
                        stage: 'evasion',
                        line,
                        explanation: `Builds a string from ${node.arguments.length} numeric character codes.`,
                        snippet: 'String.fromCharCode(...)'
                    });
                    if (decoded) {
                        extractedPayloads.push({ method: 'fromCharCode', raw: decoded, line });
                    }
                }
                if (
                    callee.object.type === 'Identifier' &&
                    callee.object.name === 'Buffer' &&
                    propName === 'from' &&
                    node.arguments.length >= 2
                ) {
                    const b64 = resolveStaticString(node.arguments[0]);
                    const enc = resolveStaticString(node.arguments[1]);
                    if (b64 && enc && enc.toLowerCase() === 'base64' && b64.length >= 8) {
                        addFinding({
                            ruleId: 'SENTINEL-JS-003',
                            name: 'Base64 Buffer Payload Decoding',
                            category: 'obfuscation',
                            severity: 'Medium',
                            stage: 'evasion',
                            line,
                            explanation: 'Decodes an embedded base64 payload using Buffer.from().',
                            snippet: b64.slice(0, 60)
                        });
                        extractedPayloads.push({ method: 'base64', raw: b64, line });
                    }
                }
            }

            // atob('...')
            if (callee.type === 'Identifier' && callee.name === 'atob' && node.arguments.length >= 1) {
                const b64 = resolveStaticString(node.arguments[0]);
                if (b64 && b64.length >= 8) {
                    addFinding({
                        ruleId: 'SENTINEL-JS-003',
                        name: 'Base64 Payload Decoding (atob)',
                        category: 'obfuscation',
                        severity: 'Medium',
                        stage: 'evasion',
                        line,
                        explanation: 'Decodes an embedded base64 payload via atob().',
                        snippet: b64.slice(0, 60)
                    });
                    extractedPayloads.push({ method: 'base64', raw: b64, line });
                }
            }

            // fetch(...)
            if (callee.type === 'Identifier' && callee.name === 'fetch') {
                hasNetworkSend = true;
                exfilLine = line;
            }

            // require('child_process')
            if (callee.type === 'Identifier' && callee.name === 'require' && node.arguments.length === 1) {
                const modName = resolveStaticString(node.arguments[0]);
                if (modName === 'child_process' || modName === 'node:child_process') {
                    addFinding({
                        ruleId: 'SENTINEL-JS-006',
                        name: 'Node Child Process Module Import',
                        category: 'execution',
                        severity: 'Medium',
                        stage: 'execution',
                        line,
                        explanation: 'Imports child_process, enabling OS command execution.',
                        snippet: `require('${modName}')`
                    });
                }
            }
        } else if (node.type === 'NewExpression') {
            if (node.callee.type === 'Identifier') {
                if (node.callee.name === 'Function') {
                    addFinding({
                        ruleId: 'SENTINEL-JS-001',
                        name: 'Dynamic Function Constructor',
                        category: 'execution',
                        severity: 'High',
                        stage: 'execution',
                        line,
                        explanation: 'Constructs executable code at runtime via Function constructor.',
                        snippet: 'Function constructor'
                    });
                } else if (node.callee.name === 'Blob') {
                    hasBlob = true;
                    smugglingLine = line;
                } else if (node.callee.name === 'XMLHttpRequest') {
                    hasNetworkSend = true;
                    exfilLine = line;
                }
            }
        } else if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') {
            const propName = getMemberName(node.left);
            if (propName === 'download') {
                hasDownloadTrigger = true;
                smugglingLine = line;
            } else if (propName === '__proto__') {
                addFinding({
                    ruleId: 'SENTINEL-JS-007',
                    name: 'Prototype Pollution Assignment',
                    category: 'evasion',
                    severity: 'Medium',
                    stage: 'evasion',
                    line,
                    explanation: 'Mutates __proto__ directly, a pattern associated with prototype pollution.',
                    snippet: '__proto__ = ...'
                });
            }
        } else if (node.type === 'MemberExpression') {
            const propName = getMemberName(node);
            if (
                (node.object.type === 'Identifier' && node.object.name === 'document' && propName === 'cookie') ||
                (node.object.type === 'Identifier' && (node.object.name === 'localStorage' || node.object.name === 'sessionStorage'))
            ) {
                hasSensitiveRead = true;
                exfilLine = line;
            }
        } else if (node.type === 'Identifier') {
            if (node.name === 'localStorage' || node.name === 'sessionStorage') {
                hasSensitiveRead = true;
                exfilLine = line;
            }
        }

        for (const key in node) {
            if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue;
            const child = node[key];
            if (!child || typeof child !== 'object') continue;
            if (Array.isArray(child)) {
                for (let i = 0; i < child.length; i += 1) {
                    if (child[i] && typeof child[i].type === 'string') {
                        walk(child[i], depth + 1);
                    }
                }
            } else if (typeof child.type === 'string') {
                walk(child, depth + 1);
            }
        }
    }

    walk(ast, 0);

    if (hasBlob && hasObjectUrl && hasDownloadTrigger) {
        findings.push({
            ruleId: 'SENTINEL-JS-004',
            name: 'HTML Smuggling Payload Assembly',
            category: 'dropper',
            severity: 'High',
            stage: 'staging',
            line: smugglingLine,
            explanation: 'Constructs a client-side Blob URL and triggers an automatic file download.',
            snippet: 'new Blob(...) + createObjectURL + download/click'
        });
        stages.add('staging');
        stages.add('evasion');
    }

    if (hasSensitiveRead && hasNetworkSend) {
        findings.push({
            ruleId: 'SENTINEL-JS-005',
            name: 'Potential Browser Storage or Cookie Exfiltration',
            category: 'exfiltration',
            severity: 'High',
            stage: 'exfiltration',
            line: exfilLine,
            explanation: 'Accesses cookies or web storage alongside outbound network primitives.',
            snippet: 'cookie/storage + fetch/XHR/sendBeacon'
        });
        stages.add('exfiltration');
    }

    return { parsed: true, findings, extractedPayloads, stages };
}

<<<<<<< HEAD
=======
function isHtmlTagBoundary(ch) {
    return ch === '>' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

>>>>>>> main
function extractHtmlScripts(htmlText) {
    const findings = [];
    const extractedPayloads = [];
    const stages = new Set();
    let parsedAny = false;

    if (typeof htmlText !== 'string' || !htmlText) {
        return { parsed: false, findings, extractedPayloads, stages };
    }

<<<<<<< HEAD
    const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = scriptRe.exec(htmlText)) !== null) {
        const body = m[1];
        if (!body || !body.trim()) continue;
        const baseLine = htmlText.slice(0, m.index).split(/\r?\n/).length - 1;
=======
    // ASCII-only lowercasing preserves 1-to-1 UTF-16 string indices.
    const lower = htmlText.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
    let pos = 0;

    while (pos < lower.length) {
        const openStart = lower.indexOf('<script', pos);
        if (openStart === -1) break;

        const afterOpen = lower[openStart + 7];
        if (!afterOpen || !isHtmlTagBoundary(afterOpen)) {
            pos = openStart + 7;
            continue;
        }

        const openEnd = lower.indexOf('>', openStart + 7);
        if (openEnd === -1) break;

        let closeTagStart = -1;
        let closeTagEnd = -1;
        let closeSearch = openEnd + 1;
        while (closeSearch < lower.length) {
            const candidate = lower.indexOf('</script', closeSearch);
            if (candidate === -1) break;
            const afterClose = lower[candidate + 8];
            if (afterClose && isHtmlTagBoundary(afterClose)) {
                const gt = lower.indexOf('>', candidate + 8);
                if (gt !== -1) {
                    closeTagStart = candidate;
                    closeTagEnd = gt;
                }
                break;
            }
            closeSearch = candidate + 8;
        }
        if (closeTagStart === -1) break;

        const body = htmlText.slice(openEnd + 1, closeTagStart);
        pos = closeTagEnd + 1;
        if (!body || !body.trim()) continue;

        const baseLine = htmlText.slice(0, openStart).split(/\r?\n/).length - 1;
>>>>>>> main
        const res = analyseJsAst(body);
        if (res.parsed) parsedAny = true;

        for (let i = 0; i < res.findings.length; i += 1) {
            const f = res.findings[i];
            findings.push({ ...f, line: f.line + baseLine });
        }
        for (let i = 0; i < res.extractedPayloads.length; i += 1) {
            const p = res.extractedPayloads[i];
            extractedPayloads.push({ ...p, line: p.line + baseLine });
        }
        for (const s of res.stages) stages.add(s);
    }

    return { parsed: parsedAny, findings, extractedPayloads, stages };
}

module.exports = {
    analyseJsAst,
    extractHtmlScripts,
    resolveStaticString
};
