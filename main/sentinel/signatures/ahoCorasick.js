// engine/signatures/ahoCorasick.js
// Pure-JS byte-level Aho-Corasick multi-pattern matcher with O(n + m) scan time

'use strict';

function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof input === 'string') return Buffer.from(input, 'utf8');
    throw new TypeError('Pattern or buffer must be a Uint8Array, Buffer, or string');
}

function foldAsciiByte(b) {
    return (b >= 0x41 && b <= 0x5A) ? (b + 0x20) : b;
}

class AhoCorasick {
    /**
     * Initialise a byte-level Aho-Corasick automaton.
     * @param {object} [options]
     * @param {boolean} [options.caseInsensitive=false] Fold ASCII A-Z to a-z
     */
    constructor({ caseInsensitive = false } = {}) {
        this.caseInsensitive = Boolean(caseInsensitive);
        this.rootTransitions = new Int32Array(256);
        this.states = [null];
        this.fail = [0];
        this.failArr = null;
        this.dfa = null;
        this.outputs = [null];
        this.patternCount = 0;
        this.compiled = false;
    }

    /**
     * Register a byte or string pattern with an associated identifier.
     * Empty patterns are ignored safely.
     * @param {Uint8Array|Buffer|string} pattern
     * @param {*} id
     */
    addPattern(pattern, id) {
        const bytes = toBytes(pattern);
        if (bytes.length === 0) return;

        let state = 0;
        for (let i = 0; i < bytes.length; i += 1) {
            const b = this.caseInsensitive ? foldAsciiByte(bytes[i]) : bytes[i];
            let next;
            if (state === 0) {
                next = this.rootTransitions[b];
                if (next === 0) {
                    next = this.states.length;
                    this.rootTransitions[b] = next;
                    this.states.push(null);
                    this.fail.push(0);
                    this.outputs.push(null);
                }
            } else {
                let transitions = this.states[state];
                if (!transitions) {
                    transitions = new Map();
                    this.states[state] = transitions;
                }
                next = transitions.get(b);
                if (next === undefined) {
                    next = this.states.length;
                    transitions.set(b, next);
                    this.states.push(null);
                    this.fail.push(0);
                    this.outputs.push(null);
                }
            }
            state = next;
        }

        if (!this.outputs[state]) {
            this.outputs[state] = [];
        }
        this.outputs[state].push({ id, length: bytes.length });
        this.patternCount += 1;
        this.compiled = false;
    }

    /**
     * Build failure and dictionary output links via breadth-first traversal.
     * Idempotent when called repeatedly without new patterns.
     */
    compile() {
        if (this.compiled) return;

        const queue = [];
        for (let b = 0; b < 256; b += 1) {
            const next = this.rootTransitions[b];
            if (next !== 0) {
                this.fail[next] = 0;
                queue.push(next);
            }
        }

        let head = 0;
        while (head < queue.length) {
            const curr = queue[head];
            head += 1;
            const transitions = this.states[curr];
            if (!transitions) continue;

            for (const [b, next] of transitions) {
                let f = this.fail[curr];
                while (f !== 0) {
                    const fMap = this.states[f];
                    if (fMap && fMap.has(b)) break;
                    f = this.fail[f];
                }

                let nextFail = 0;
                if (f === 0) {
                    nextFail = this.rootTransitions[b];
                } else {
                    nextFail = this.states[f].get(b);
                }
                this.fail[next] = nextFail;

                const failOut = this.outputs[nextFail];
                if (failOut) {
                    if (!this.outputs[next]) {
                        this.outputs[next] = failOut.slice();
                    } else {
                        for (let k = 0; k < failOut.length; k += 1) {
                            this.outputs[next].push(failOut[k]);
                        }
                    }
                }

                queue.push(next);
            }
        }

        this.failArr = Int32Array.from(this.fail);

        // Compile a flat DFA transition table when state count is bounded (<= 16 MiB)
        const numStates = this.states.length;
        if (numStates <= 16384) {
            const dfa = new Int32Array(numStates * 256);
            dfa.set(this.rootTransitions, 0);
            for (let idx = 0; idx < queue.length; idx += 1) {
                const s = queue[idx];
                const f = this.failArr[s];
                const dstBase = s << 8;
                const failBase = f << 8;
                dfa.copyWithin(dstBase, failBase, failBase + 256);
                const transitions = this.states[s];
                if (transitions) {
                    for (const [b, next] of transitions) {
                        dfa[dstBase + b] = next;
                    }
                }
            }
            if (this.caseInsensitive) {
                for (let s = 0; s < numStates; s += 1) {
                    const base = s << 8;
                    for (let k = 0; k < 26; k += 1) {
                        dfa[base + 0x41 + k] = dfa[base + 0x61 + k];
                    }
                }
            }
            this.dfa = dfa;
        } else {
            this.dfa = null;
        }

        this.compiled = true;
    }

    /**
     * Scan a buffer or string in linear time and return all matches up to maxMatches.
     * @param {Uint8Array|Buffer|string} buffer
     * @param {object} [options]
     * @param {number} [options.maxMatches=10000]
     * @returns {Array<{id: *, offset: number, length: number}>}
     */
    search(buffer, { maxMatches = 10000 } = {}) {
        const bytes = toBytes(buffer);
        if (this.patternCount === 0 || bytes.length === 0 || maxMatches <= 0) {
            return [];
        }
        if (!this.compiled) this.compile();

        const outputs = this.outputs;
        const matches = [];
        const len = bytes.length;

        if (this.dfa) {
            const dfa = this.dfa;
            let state = 0;
            for (let i = 0; i < len; i += 1) {
                state = dfa[(state << 8) + bytes[i]];
                if (state !== 0) {
                    const out = outputs[state];
                    if (out) {
                        for (let k = 0; k < out.length; k += 1) {
                            const entry = out[k];
                            matches.push({
                                id: entry.id,
                                offset: i - entry.length + 1,
                                length: entry.length
                            });
                            if (matches.length >= maxMatches) {
                                return matches;
                            }
                        }
                    }
                }
            }
            return matches;
        }

        const root = this.rootTransitions;
        const states = this.states;
        const fail = this.failArr;
        const ci = this.caseInsensitive;

        let state = 0;
        for (let i = 0; i < len; i += 1) {
            let b = bytes[i];
            if (ci && b >= 0x41 && b <= 0x5A) {
                b += 0x20;
            }

            if (state === 0) {
                state = root[b];
            } else {
                while (state !== 0) {
                    const sMap = states[state];
                    if (sMap) {
                        const next = sMap.get(b);
                        if (next !== undefined) {
                            state = next;
                            break;
                        }
                    }
                    state = fail[state];
                }
                if (state === 0) {
                    state = root[b];
                }
            }

            if (state !== 0) {
                const out = outputs[state];
                if (out) {
                    for (let k = 0; k < out.length; k += 1) {
                        const entry = out[k];
                        matches.push({
                            id: entry.id,
                            offset: i - entry.length + 1,
                            length: entry.length
                        });
                        if (matches.length >= maxMatches) {
                            return matches;
                        }
                    }
                }
            }
        }

        return matches;
    }

    /**
     * Fast boolean check returning true on the first matched pattern.
     * @param {Uint8Array|Buffer|string} buffer
     * @returns {boolean}
     */
    hasMatch(buffer) {
        return this.search(buffer, { maxMatches: 1 }).length > 0;
    }
}

module.exports = { AhoCorasick };
