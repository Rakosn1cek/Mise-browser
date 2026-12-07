// engine/signatures/yaraEngine.js
// Pure-JS declarative YARA-subset rule engine accelerated by Aho-Corasick

'use strict';

const { AhoCorasick } = require('./ahoCorasick');

const MAX_HEX_JUMP = 4096;
const MIN_ANCHOR_BYTES = 2;
const LARGE_BUFFER_THRESHOLD = 262144;
const MAX_PREFILTER_ATOMS = 256;
const VALID_SEVERITIES = new Set(['Critical', 'High', 'Medium', 'Low']);

function escapeBytesToLatin1Regex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
        out += '\\x' + bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}

function encodeWide(str) {
    return Buffer.from(str, 'utf16le');
}

/**
 * Parse a YARA-style hex pattern supporting exact bytes, ?? wildcards, and [min-max] jumps.
 * Extracts the longest contiguous literal byte run (>= 2 bytes) as an Aho-Corasick anchor.
 * @param {string} hexStr
 */
function parseHexPattern(hexStr) {
    if (typeof hexStr !== 'string' || !hexStr.trim()) {
        throw new Error('Hex pattern must be a non-empty string');
    }

    const tokens = [];
    let i = 0;
    const len = hexStr.length;

    while (i < len) {
        const ch = hexStr[i];
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
            i += 1;
            continue;
        }
        if (ch === '[') {
            const closeIdx = hexStr.indexOf(']', i + 1);
            if (closeIdx === -1) {
                throw new Error('Unclosed jump bracket in hex pattern');
            }
            const inner = hexStr.slice(i + 1, closeIdx).trim();
            const dashIdx = inner.indexOf('-');
            let min;
            let max;
            if (dashIdx === -1) {
                if (!/^\d+$/.test(inner)) {
                    throw new Error(`Invalid hex jump specification: [${inner}]`);
                }
                min = Number(inner);
                max = min;
            } else {
                const left = inner.slice(0, dashIdx).trim();
                const right = inner.slice(dashIdx + 1).trim();
                if (!/^\d+$/.test(left) || !/^\d+$/.test(right)) {
                    throw new Error(`Invalid hex jump range: [${inner}]`);
                }
                min = Number(left);
                max = Number(right);
            }
            if (min < 0 || max < min || max > MAX_HEX_JUMP) {
                throw new Error(`Hex jump out of bounds (0..${MAX_HEX_JUMP}): [${inner}]`);
            }
            tokens.push({ type: 'jump', min, max });
            i = closeIdx + 1;
            continue;
        }
        if (ch === '?') {
            if (i + 1 >= len || hexStr[i + 1] !== '?') {
                throw new Error('Single ? wildcard is not supported; use ??');
            }
            tokens.push({ type: 'wildcard' });
            i += 2;
            continue;
        }
        if (i + 1 >= len) {
            throw new Error('Dangling hex nibble in pattern');
        }
        const pair = hexStr.slice(i, i + 2);
        if (!/^[0-9a-fA-F]{2}$/.test(pair)) {
            throw new Error(`Invalid hex byte: ${pair}`);
        }
        tokens.push({ type: 'byte', value: parseInt(pair, 16) });
        i += 2;
    }

    // Locate longest contiguous literal byte run for Aho-Corasick pre-filtering
    let bestStart = -1;
    let bestLen = 0;
    let currStart = -1;
    let currLen = 0;

    for (let idx = 0; idx < tokens.length; idx += 1) {
        if (tokens[idx].type === 'byte') {
            if (currStart === -1) currStart = idx;
            currLen += 1;
            if (currLen > bestLen) {
                bestStart = currStart;
                bestLen = currLen;
            }
        } else {
            currStart = -1;
            currLen = 0;
        }
    }

    if (bestLen < MIN_ANCHOR_BYTES) {
        throw new Error(`Hex pattern requires a literal anchor of at least ${MIN_ANCHOR_BYTES} bytes`);
    }

    const anchorBytes = new Uint8Array(bestLen);
    for (let k = 0; k < bestLen; k += 1) {
        anchorBytes[k] = tokens[bestStart + k].value;
    }

    return {
        anchorBytes,
        beforeTokens: tokens.slice(0, bestStart).reverse(),
        afterTokens: tokens.slice(bestStart + bestLen)
    };
}

function matchTokensForward(buf, pos, tokens, idx) {
    let p = pos;
    for (let i = idx; i < tokens.length; i += 1) {
        const tok = tokens[i];
        if (tok.type === 'byte') {
            if (p >= buf.length || buf[p] !== tok.value) return false;
            p += 1;
        } else if (tok.type === 'wildcard') {
            if (p >= buf.length) return false;
            p += 1;
        } else {
            if (i === tokens.length - 1) {
                return p + tok.min <= buf.length;
            }
            for (let j = tok.min; j <= tok.max; j += 1) {
                if (p + j > buf.length) break;
                if (matchTokensForward(buf, p + j, tokens, i + 1)) return true;
            }
            return false;
        }
    }
    return true;
}

function matchTokensBackward(buf, pos, tokens, idx) {
    let p = pos;
    for (let i = idx; i < tokens.length; i += 1) {
        const tok = tokens[i];
        if (tok.type === 'byte') {
            if (p < 0 || buf[p] !== tok.value) return -1;
            p -= 1;
        } else if (tok.type === 'wildcard') {
            if (p < 0) return -1;
            p -= 1;
        } else {
            if (i === tokens.length - 1) {
                return (p - tok.min >= -1) ? (p - tok.min + 1) : -1;
            }
            for (let j = tok.min; j <= tok.max; j += 1) {
                if (p - j < -1) break;
                const start = matchTokensBackward(buf, p - j, tokens, i + 1);
                if (start !== -1) return start;
            }
            return -1;
        }
    }
    return p + 1;
}

function matchHexAtAnchor(buffer, anchorOffset, compiledHex) {
    const startOffset = matchTokensBackward(buffer, anchorOffset - 1, compiledHex.beforeTokens, 0);
    if (startOffset === -1) return -1;
    const afterStart = anchorOffset + compiledHex.anchorBytes.length;
    if (!matchTokensForward(buffer, afterStart, compiledHex.afterTokens, 0)) return -1;
    return startOffset;
}

function tokeniseCondition(expr) {
    if (typeof expr !== 'string' || !expr.trim()) {
        throw new Error('Rule condition must be a non-empty string');
    }
    const tokens = [];
    let i = 0;
    while (i < expr.length) {
        const ch = expr[i];
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
            i += 1;
            continue;
        }
        if (ch === '(' || ch === ')') {
            tokens.push({ type: ch, value: ch });
            i += 1;
            continue;
        }
        if (ch === '$') {
            let end = i + 1;
            while (end < expr.length && /[a-zA-Z0-9_*]/.test(expr[end])) {
                end += 1;
            }
            const val = expr.slice(i, end);
            if (val.length < 2) {
                throw new Error('Invalid string identifier "$" in condition');
            }
            tokens.push({ type: 'str', value: val });
            i = end;
            continue;
        }
        if (/[0-9]/.test(ch)) {
            let end = i + 1;
            while (end < expr.length && /[0-9]/.test(expr[end])) {
                end += 1;
            }
            tokens.push({ type: 'int', value: Number(expr.slice(i, end)) });
            i = end;
            continue;
        }
        if (/[a-zA-Z_]/.test(ch)) {
            let end = i + 1;
            while (end < expr.length && /[a-zA-Z0-9_]/.test(expr[end])) {
                end += 1;
            }
            tokens.push({ type: 'word', value: expr.slice(i, end).toLowerCase() });
            i = end;
            continue;
        }
        throw new Error(`Unexpected character "${ch}" in rule condition`);
    }
    return tokens;
}

/**
 * Parse a YARA-subset boolean condition into an AST without eval or Function.
 * Supports: any/all/N of them, any/all/N of ($prefix*), $id, and, or, not, (...).
 * @param {string} expr
 */
function parseCondition(expr) {
    const tokens = tokeniseCondition(expr);
    let pos = 0;

    function peek() {
        return tokens[pos] || null;
    }
    function consume() {
        const tok = tokens[pos];
        pos += 1;
        return tok;
    }

    function parseOr() {
        let left = parseAnd();
        while (peek() && peek().type === 'word' && peek().value === 'or') {
            consume();
            const right = parseAnd();
            left = { type: 'or', left, right };
        }
        return left;
    }

    function parseAnd() {
        let left = parseNot();
        while (peek() && peek().type === 'word' && peek().value === 'and') {
            consume();
            const right = parseNot();
            left = { type: 'and', left, right };
        }
        return left;
    }

    function parseNot() {
        if (peek() && peek().type === 'word' && peek().value === 'not') {
            consume();
            return { type: 'not', operand: parseNot() };
        }
        return parsePrimary();
    }

    function parseQuantifier(quantifierTok) {
        const ofTok = consume();
        if (!ofTok || ofTok.type !== 'word' || ofTok.value !== 'of') {
            throw new Error('Expected "of" after quantifier in condition');
        }
        let targetPrefix = null;
        let isThem = false;
        const next = peek();
        if (!next) throw new Error('Unexpected end of condition after "of"');

        if (next.type === 'word' && next.value === 'them') {
            consume();
            isThem = true;
        } else if (next.type === '(') {
            consume();
            const inner = consume();
            if (!inner || inner.type !== 'str' || !inner.value.endsWith('*')) {
                throw new Error('Expected wildcard string prefix ($p*) inside "of (...)"');
            }
            const close = consume();
            if (!close || close.type !== ')') {
                throw new Error('Expected closing ")" in "of (...)"');
            }
            targetPrefix = inner.value.slice(0, -1);
        } else if (next.type === 'str' && next.value.endsWith('*')) {
            consume();
            targetPrefix = next.value.slice(0, -1);
        } else {
            throw new Error('Expected "them" or wildcard string ($prefix*) after "of"');
        }

        return {
            type: 'quantifier',
            mode: quantifierTok.type === 'int' ? 'count' : quantifierTok.value,
            count: quantifierTok.type === 'int' ? quantifierTok.value : 0,
            isThem,
            prefix: targetPrefix
        };
    }

    function parsePrimary() {
        const tok = peek();
        if (!tok) throw new Error('Unexpected end of rule condition');

        if (tok.type === '(') {
            consume();
            const inner = parseOr();
            const close = consume();
            if (!close || close.type !== ')') {
                throw new Error('Unclosed "(" in rule condition');
            }
            return inner;
        }

        if (tok.type === 'int' || (tok.type === 'word' && (tok.value === 'any' || tok.value === 'all'))) {
            consume();
            return parseQuantifier(tok);
        }

        if (tok.type === 'str') {
            consume();
            if (tok.value.includes('*')) {
                throw new Error(`Wildcard "${tok.value}" is only valid with "of" quantifier`);
            }
            return { type: 'ref', id: tok.value };
        }

        throw new Error(`Unexpected token "${tok.value}" in rule condition`);
    }

    const ast = parseOr();
    if (pos !== tokens.length) {
        throw new Error(`Unexpected trailing token "${tokens[pos].value}" in condition`);
    }
    return ast;
}

function evaluateAst(node, matchedSet, allStringIds) {
    switch (node.type) {
        case 'or':
            return evaluateAst(node.left, matchedSet, allStringIds) || evaluateAst(node.right, matchedSet, allStringIds);
        case 'and':
            return evaluateAst(node.left, matchedSet, allStringIds) && evaluateAst(node.right, matchedSet, allStringIds);
        case 'not':
            return !evaluateAst(node.operand, matchedSet, allStringIds);
        case 'ref':
            return matchedSet.has(node.id);
        case 'quantifier': {
            const pool = node.isThem
                ? allStringIds
                : allStringIds.filter((id) => id.startsWith(node.prefix));
            if (pool.length === 0) return false;
            let hits = 0;
            for (let i = 0; i < pool.length; i += 1) {
                if (matchedSet.has(pool[i])) hits += 1;
            }
            if (node.mode === 'any') return hits >= 1;
            if (node.mode === 'all') return hits === pool.length;
            return hits >= node.count;
        }
        default:
            return false;
    }
}

function evaluateCondition(expr, matchedSet, allStringIds) {
    const ast = parseCondition(expr);
    return evaluateAst(ast, matchedSet, allStringIds);
}

class YaraEngine {
    constructor() {
        this.exactAc = new AhoCorasick({ caseInsensitive: false });
        this.ciAc = new AhoCorasick({ caseInsensitive: true });
        this.atoms = [];
        this.rules = [];
        this.errors = [];
        this.version = '0.0.0';
        this.compiled = false;
        this.largeExactAtoms = null;
        this.largeCiRe = null;
        this.largeCiMap = null;
    }

    /**
     * Load and validate a rule set object. Malformed rules are skipped cleanly.
     * @param {object} ruleSetObj
     */
    loadRuleSet(ruleSetObj) {
        if (!ruleSetObj || !Array.isArray(ruleSetObj.rules)) {
            this.errors.push({ ruleId: null, error: 'Rule set must contain a rules array' });
            return;
        }
        if (typeof ruleSetObj.version === 'string' && ruleSetObj.version.trim()) {
            this.version = ruleSetObj.version.trim();
        }

        for (let i = 0; i < ruleSetObj.rules.length; i += 1) {
            const raw = ruleSetObj.rules[i];
            const ruleId = raw && typeof raw.id === 'string' ? raw.id : `index:${i}`;
            try {
                this._addValidatedRule(raw);
            } catch (err) {
                this.errors.push({ ruleId, error: err.message });
            }
        }
        this.compiled = false;
    }

    _addValidatedRule(raw) {
        if (!raw || typeof raw !== 'object') throw new Error('Rule must be an object');
        if (typeof raw.id !== 'string' || !raw.id.trim()) throw new Error('Missing rule id');
        if (typeof raw.name !== 'string' || !raw.name.trim()) throw new Error('Missing rule name');
        if (!VALID_SEVERITIES.has(raw.severity)) {
            throw new Error(`Invalid severity "${raw.severity}"`);
        }
        if (!raw.strings || typeof raw.strings !== 'object' || Array.isArray(raw.strings)) {
            throw new Error('Rule strings must be a non-empty object');
        }
        const entries = Object.entries(raw.strings);
        if (entries.length === 0) throw new Error('Rule must define at least one string');

        const conditionAst = parseCondition(raw.condition);
        const fileTypes = Array.isArray(raw.fileTypes) && raw.fileTypes.length > 0
            ? new Set(raw.fileTypes.map((t) => String(t).toLowerCase()))
            : new Set(['any']);

        const stringIds = [];
        const pendingAtoms = [];

        for (const [strId, spec] of entries) {
            if (!strId.startsWith('$') || strId.length < 2) {
                throw new Error(`String identifier "${strId}" must start with "$"`);
            }
            if (!spec || typeof spec !== 'object' || typeof spec.value !== 'string') {
                throw new Error(`Invalid spec for string "${strId}"`);
            }

            const type = spec.type || 'ascii';
            const nocase = Boolean(spec.nocase);
            const offset = Number.isInteger(spec.offset) ? spec.offset : null;
            const offsetRange = Array.isArray(spec.offsetRange) && spec.offsetRange.length === 2
                ? spec.offsetRange
                : null;

            stringIds.push(strId);

            if (type === 'hex') {
                const compiledHex = parseHexPattern(spec.value);
                pendingAtoms.push({
                    strId,
                    kind: 'hex',
                    nocase: false,
                    atomBytes: compiledHex.anchorBytes,
                    compiledHex,
                    offset,
                    offsetRange
                });
            } else if (type === 'wide') {
                if (spec.value.length === 0) throw new Error(`Empty wide string "${strId}"`);
                pendingAtoms.push({
                    strId,
                    kind: 'wide',
                    nocase: false,
                    atomBytes: encodeWide(spec.value),
                    compiledHex: null,
                    offset,
                    offsetRange
                });
            } else if (type === 'ascii') {
                if (spec.value.length === 0) throw new Error(`Empty ascii string "${strId}"`);
                pendingAtoms.push({
                    strId,
                    kind: 'ascii',
                    nocase,
                    atomBytes: Buffer.from(spec.value, 'utf8'),
                    compiledHex: null,
                    offset,
                    offsetRange
                });
            } else {
                throw new Error(`Unsupported string type "${type}" on "${strId}"`);
            }
        }

        const ruleIdx = this.rules.length;
        const exactAtomIdxs = [];
        let hasNocaseAtom = false;
        let gateAtomIdx = null;
        let gateAtomLen = 0;

        for (const atom of pendingAtoms) {
            const atomIdx = this.atoms.length;
            const atomBuf = Buffer.from(atom.atomBytes);
            this.atoms.push({
                ruleIdx,
                strId: atom.strId,
                kind: atom.kind,
                nocase: atom.nocase,
                atomBytes: atom.atomBytes,
                atomBuf,
                compiledHex: atom.compiledHex,
                offset: atom.offset,
                offsetRange: atom.offsetRange
            });
            if (atom.nocase) {
                hasNocaseAtom = true;
                this.ciAc.addPattern(atom.atomBytes, atomIdx);
            } else {
                exactAtomIdxs.push(atomIdx);
                this.exactAc.addPattern(atom.atomBytes, atomIdx);
                if (stringIds.length > 1) {
                    const allExcept = new Set(stringIds.filter((s) => s !== atom.strId));
                    if (!evaluateAst(conditionAst, allExcept, stringIds) && atom.atomBytes.length > gateAtomLen) {
                        gateAtomIdx = atomIdx;
                        gateAtomLen = atom.atomBytes.length;
                    }
                }
            }
        }

        this.rules.push({
            id: raw.id,
            name: raw.name,
            category: raw.category || 'malware',
            severity: raw.severity,
            explanation: raw.explanation || '',
            reference: raw.reference || '',
            mitigation: raw.mitigation || '',
            fileTypes,
            stringIds,
            conditionAst,
            exactAtomIdxs,
            gateAtomIdx,
            hasNocaseAtom
        });
    }

    _buildLargeExactList(atomsList) {
        if (atomsList.length === 0) return null;
        const byKey = new Map();
        for (let i = 0; i < atomsList.length; i += 1) {
            const { atomIdx, atomBytes } = atomsList[i];
            const key = Buffer.from(atomBytes).toString('latin1');
            let entry = byKey.get(key);
            if (!entry) {
                entry = {
                    atomBytes: Buffer.from(atomBytes),
                    ids: []
                };
                byKey.set(key, entry);
            }
            entry.ids.push(atomIdx);
        }
        return Array.from(byKey.values());
    }

    _buildLargePrefilter(atomsList, caseInsensitive) {
        if (atomsList.length === 0) return { re: null, map: null };
        const keyToBytes = new Map();
        const directMap = new Map();

        for (let i = 0; i < atomsList.length; i += 1) {
            const { atomIdx, atomBytes } = atomsList[i];
            const rawKey = Buffer.from(atomBytes).toString('latin1');
            const key = caseInsensitive ? rawKey.toLowerCase() : rawKey;
            if (!keyToBytes.has(key)) {
                keyToBytes.set(key, atomBytes);
                directMap.set(key, []);
            }
            directMap.get(key).push(atomIdx);
        }

        const keys = Array.from(keyToBytes.keys()).sort((a, b) => b.length - a.length);
        const expandedMap = new Map();
        for (let i = 0; i < keys.length; i += 1) {
            const key = keys[i];
            const ids = directMap.get(key).slice();
            for (let j = i + 1; j < keys.length; j += 1) {
                const shorter = keys[j];
                if (key.startsWith(shorter)) {
                    const extra = directMap.get(shorter);
                    for (let k = 0; k < extra.length; k += 1) ids.push(extra[k]);
                }
            }
            expandedMap.set(key, ids);
        }

        const pattern = keys.map((k) => escapeBytesToLatin1Regex(keyToBytes.get(k))).join('|');
        const re = new RegExp(pattern, caseInsensitive ? 'gi' : 'g');
        return { re, map: expandedMap };
    }

    compile() {
        if (this.compiled) return;
        this.exactAc.compile();
        this.ciAc.compile();

        if (this.atoms.length > 0 && this.atoms.length <= MAX_PREFILTER_ATOMS) {
            const ciList = [];
            for (let i = 0; i < this.atoms.length; i += 1) {
                const a = this.atoms[i];
                if (a.nocase) {
                    ciList.push({ atomIdx: i, atomBytes: a.atomBytes });
                }
            }
            const ciPre = this._buildLargePrefilter(ciList, true);
            this.largeCiRe = ciPre.re;
            this.largeCiMap = ciPre.map;
        } else {
            this.largeCiRe = null;
            this.largeCiMap = null;
        }

        this.compiled = true;
    }

    /**
     * Scan a buffer against all compiled YARA-subset rules.
     * @param {Uint8Array|Buffer|string} input
     * @param {object} [options]
     * @param {string} [options.fileType='any']
     */
    scan(input, { fileType = 'any' } = {}) {
        const startNs = process.hrtime.bigint();
        if (!this.compiled) this.compile();

        const buffer = (input instanceof Uint8Array)
            ? input
            : Buffer.from(String(input || ''), 'utf8');
        const normalisedType = String(fileType || 'any').toLowerCase();
        const candidatesByRule = new Map();

        const processHit = (hit) => {
            const atom = this.atoms[hit.id];
            const rule = this.rules[atom.ruleIdx];
            if (!rule.fileTypes.has('any') && !rule.fileTypes.has(normalisedType)) {
                return;
            }

            let matchOffset = hit.offset;
            if (atom.kind === 'hex') {
                matchOffset = matchHexAtAnchor(buffer, hit.offset, atom.compiledHex);
                if (matchOffset === -1) return;
            }

            if (atom.offset !== null && matchOffset !== atom.offset) return;
            if (atom.offsetRange !== null) {
                if (matchOffset < atom.offsetRange[0] || matchOffset > atom.offsetRange[1]) return;
            }

            let matchedSet = candidatesByRule.get(atom.ruleIdx);
            if (!matchedSet) {
                matchedSet = new Set();
                candidatesByRule.set(atom.ruleIdx, matchedSet);
            }
            matchedSet.add(atom.strId);
        };

        if (buffer.length >= LARGE_BUFFER_THRESHOLD && this.atoms.length <= MAX_PREFILTER_ATOMS) {
            const bufObj = Buffer.isBuffer(buffer)
                ? buffer
                : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);

            const scanExactAtom = (atomIdx) => {
                const atom = this.atoms[atomIdx];
                const needle = atom.atomBuf;
                let startPos = 0;
                let endPos = bufObj.length;
                if (atom.offset !== null && (atom.kind !== 'hex' || atom.compiledHex.beforeTokens.length === 0)) {
                    startPos = atom.offset;
                    endPos = Math.min(bufObj.length, atom.offset + needle.length);
                } else if (atom.offsetRange !== null && atom.kind !== 'hex') {
                    startPos = Math.max(0, atom.offsetRange[0]);
                    endPos = Math.min(bufObj.length, atom.offsetRange[1] + needle.length);
                }
                if (endPos - startPos < needle.length) return false;
                const searchView = (startPos === 0 && endPos === bufObj.length)
                    ? bufObj
                    : bufObj.subarray(startPos, endPos);

                let pos = 0;
                let hitCount = 0;
                let matched = false;
                while (pos <= searchView.length - needle.length) {
                    const idx = searchView.indexOf(needle, pos);
                    if (idx === -1) break;
                    const beforeSize = candidatesByRule.get(atom.ruleIdx)?.size || 0;
                    processHit({ id: atomIdx, offset: startPos + idx, length: needle.length });
                    if ((candidatesByRule.get(atom.ruleIdx)?.size || 0) > beforeSize || candidatesByRule.get(atom.ruleIdx)?.has(atom.strId)) {
                        matched = true;
                    }
                    hitCount += 1;
                    if (hitCount >= 50000) break;
                    pos = idx + 1;
                }
                return matched;
            };

            let needsCiScan = false;
            for (let r = 0; r < this.rules.length; r += 1) {
                const rule = this.rules[r];
                if (!rule.fileTypes.has('any') && !rule.fileTypes.has(normalisedType)) {
                    continue;
                }
                if (rule.hasNocaseAtom) needsCiScan = true;

                if (rule.gateAtomIdx !== null) {
                    if (!scanExactAtom(rule.gateAtomIdx)) {
                        continue;
                    }
                    for (let i = 0; i < rule.exactAtomIdxs.length; i += 1) {
                        const aIdx = rule.exactAtomIdxs[i];
                        if (aIdx !== rule.gateAtomIdx) {
                            scanExactAtom(aIdx);
                        }
                    }
                } else {
                    for (let i = 0; i < rule.exactAtomIdxs.length; i += 1) {
                        scanExactAtom(rule.exactAtomIdxs[i]);
                    }
                }
            }

            if (needsCiScan && this.largeCiRe && this.largeCiMap) {
                const latin1 = bufObj.toString('latin1');
                this.largeCiRe.lastIndex = 0;
                let hitCount = 0;
                let m;
                while ((m = this.largeCiRe.exec(latin1)) !== null) {
                    const ids = this.largeCiMap.get(m[0].toLowerCase());
                    if (ids) {
                        for (let k = 0; k < ids.length; k += 1) {
                            processHit({ id: ids[k], offset: m.index, length: m[0].length });
                        }
                    }
                    hitCount += 1;
                    if (hitCount >= 50000) break;
                    this.largeCiRe.lastIndex = m.index + 1;
                }
                this.largeCiRe.lastIndex = 0;
            }
        } else {
            const exactHits = this.exactAc.search(buffer, { maxMatches: 50000 });
            const ciHits = this.ciAc.search(buffer, { maxMatches: 50000 });
            for (let i = 0; i < exactHits.length; i += 1) processHit(exactHits[i]);
            for (let i = 0; i < ciHits.length; i += 1) processHit(ciHits[i]);
        }

        const matches = [];
        for (const [ruleIdx, matchedSet] of candidatesByRule) {
            const rule = this.rules[ruleIdx];
            if (evaluateAst(rule.conditionAst, matchedSet, rule.stringIds)) {
                matches.push({
                    ruleId: rule.id,
                    name: rule.name,
                    category: rule.category,
                    severity: rule.severity,
                    explanation: rule.explanation,
                    reference: rule.reference,
                    mitigation: rule.mitigation,
                    matchedStrings: Array.from(matchedSet)
                });
            }
        }

        const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        return {
            matches,
            elapsedMs,
            rulesEvaluated: this.rules.length
        };
    }

    getStatus() {
        return {
            version: this.version,
            ruleCount: this.rules.length,
            errorCount: this.errors.length,
            errors: this.errors.slice()
        };
    }
}

module.exports = {
    YaraEngine,
    parseHexPattern,
    encodeWide,
    parseCondition,
    evaluateCondition
};
