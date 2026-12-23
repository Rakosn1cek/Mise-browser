// main/sentinel/detonation/builtins.js
// Pure-JS synthetic value model, resource budgets, and instrumented stubs for AST detonation

'use strict';

const LIMITS = {
    MAX_STEPS: 50000,
    MAX_CALL_DEPTH: 32,
    MAX_EVAL_DEPTH: 6,
    MAX_ARRAY_LEN: 10000,
    MAX_STRING_LEN: 65536,
    MAX_TOTAL_ALLOC_BYTES: 4 * 1024 * 1024,
    MAX_TRACE_EVENTS: 64,
    MAX_CAPTURED_STRINGS: 64,
    MAX_CAPTURED_URLS: 32,
    MAX_ITEM_CHARS: 512
};

class DetonationLimitError extends Error {
    constructor(limitType, message) {
        super(message);
        this.name = 'DetonationLimitError';
        this.limitType = limitType;
    }
}

function makeObject(entries) {
    return { __kind: 'object', props: new Map(entries || []) };
}

function makeArray(items) {
    return { __kind: 'array', items: Array.isArray(items) ? items.slice() : [], props: new Map() };
}

function makeNative(name, fn) {
    return { __kind: 'native', name: String(name || 'native'), fn, props: new Map() };
}

function isSynthObject(v) {
    return Boolean(v && typeof v === 'object' && v.__kind === 'object');
}

function isSynthArray(v) {
    return Boolean(v && typeof v === 'object' && v.__kind === 'array');
}

function isSynthFunction(v) {
    return Boolean(v && typeof v === 'object' && v.__kind === 'function');
}

function isSynthNative(v) {
    return Boolean(v && typeof v === 'object' && v.__kind === 'native');
}

function isSynthCallable(v) {
    return isSynthFunction(v) || isSynthNative(v);
}

function toDisplayString(v) {
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (isSynthArray(v)) return v.items.map((x) => (x === undefined || x === null ? '' : toDisplayString(x))).join(',');
    if (isSynthCallable(v)) return `[Function: ${v.name || 'anonymous'}]`;
    if (v && typeof v === 'object' && v.__kind === 'regexp') return `/${v.pattern}/${v.flags}`;
    if (isSynthObject(v)) return '[object Object]';
    return '';
}

function createBudget() {
    let totalAllocBytes = 0;

    function allocBytes(bytes) {
        const n = Number(bytes) || 0;
        if (n <= 0) return;
        totalAllocBytes += n;
        if (totalAllocBytes > LIMITS.MAX_TOTAL_ALLOC_BYTES) {
            throw new DetonationLimitError('MEMORY', 'AST sandbox allocation budget exceeded.');
        }
    }

    function checkString(str) {
        if (typeof str === 'string' && str.length > LIMITS.MAX_STRING_LEN) {
            throw new DetonationLimitError('MEMORY', 'AST sandbox string length limit exceeded.');
        }
        return str;
    }

    function allocString(str) {
        checkString(str);
        if (typeof str === 'string' && str.length > 0) {
            allocBytes(str.length * 2);
        }
        return str;
    }

    function checkArrayLen(len) {
        if (!Number.isFinite(len) || len < 0 || len > LIMITS.MAX_ARRAY_LEN) {
            throw new DetonationLimitError('MEMORY', 'AST sandbox array length limit exceeded.');
        }
    }

    return {
        allocBytes,
        checkString,
        allocString,
        checkArrayLen
    };
}

function createRecorder() {
    const trace = [];
    const strings = [];
    const urls = [];

    function clip(v) {
        const s = typeof v === 'string' ? v : toDisplayString(v);
        return s.length > LIMITS.MAX_ITEM_CHARS ? s.slice(0, LIMITS.MAX_ITEM_CHARS) : s;
    }

    function pushTrace(ruleId, action, detail) {
        if (trace.length >= LIMITS.MAX_TRACE_EVENTS) return;
        trace.push({ ruleId, action: clip(action), detail: clip(detail) });
    }

    function pushString(val) {
        if (typeof val !== 'string' || !val) return;
        if (strings.length >= LIMITS.MAX_CAPTURED_STRINGS) return;
        strings.push(clip(val));
    }

    function pushUrl(val) {
        if (typeof val !== 'string' || !val) return;
        if (urls.length >= LIMITS.MAX_CAPTURED_URLS) return;
        urls.push(clip(val));
    }

    return { trace, strings, urls, clip, pushTrace, pushString, pushUrl };
}

function decodeBase64(input) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    const str = toDisplayString(input).replace(/[\t\n\f\r ]+/g, '');
    let out = '';
    for (let i = 0; i < str.length; i += 4) {
        const e1 = chars.indexOf(str.charAt(i));
        const e2 = chars.indexOf(str.charAt(i + 1));
        const e3 = chars.indexOf(str.charAt(i + 2));
        const e4 = chars.indexOf(str.charAt(i + 3));
        if (e1 < 0 || e2 < 0) break;
        const b1 = (e1 << 2) | (e2 >> 4);
        out += String.fromCharCode(b1);
        if (e3 >= 0 && e3 !== 64) {
            const b2 = ((e2 & 15) << 4) | (e3 >> 2);
            out += String.fromCharCode(b2);
        }
        if (e4 >= 0 && e4 !== 64) {
            const b3 = ((e3 & 3) << 6) | e4;
            out += String.fromCharCode(b3);
        }
    }
    return out;
}

function encodeBase64(input) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const str = toDisplayString(input);
    let out = '';
    for (let i = 0; i < str.length; i += 3) {
        const b1 = str.charCodeAt(i) & 255;
        const has2 = i + 1 < str.length;
        const has3 = i + 2 < str.length;
        const b2 = has2 ? (str.charCodeAt(i + 1) & 255) : 0;
        const b3 = has3 ? (str.charCodeAt(i + 2) & 255) : 0;
        out += chars.charAt(b1 >> 2);
        out += chars.charAt(((b1 & 3) << 4) | (b2 >> 4));
        out += has2 ? chars.charAt(((b2 & 15) << 2) | (b3 >> 6)) : '=';
        out += has3 ? chars.charAt(b3 & 63) : '=';
    }
    return out;
}

function toJsonCompatible(val, depth = 0) {
    if (depth > 32) return null;
    if (val === null || typeof val === 'string' || typeof val === 'boolean') return val;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    if (isSynthArray(val)) {
        return val.items.map((item) => toJsonCompatible(item, depth + 1));
    }
    if (isSynthObject(val)) {
        const out = Object.create(null);
        for (const [k, v] of val.props.entries()) {
            if (v !== undefined && !isSynthCallable(v)) {
                out[k] = toJsonCompatible(v, depth + 1);
            }
        }
        return out;
    }
    return undefined;
}

function fromJsonCompatible(val, budget, depth = 0) {
    if (depth > 32) return null;
    if (val === null || typeof val === 'number' || typeof val === 'boolean') return val;
    if (typeof val === 'string') return budget.allocString(val);
    if (Array.isArray(val)) {
        budget.checkArrayLen(val.length);
        budget.allocBytes(val.length * 8);
        return makeArray(val.map((item) => fromJsonCompatible(item, budget, depth + 1)));
    }
    if (typeof val === 'object') {
        const obj = makeObject();
        const keys = Object.keys(val);
        budget.allocBytes(keys.length * 16);
        for (let i = 0; i < keys.length; i += 1) {
            const k = keys[i];
            obj.props.set(k, fromJsonCompatible(val[k], budget, depth + 1));
        }
        return obj;
    }
    return undefined;
}

function getStringMethod(str, prop, budget) {
    switch (prop) {
        case 'charAt':
            return makeNative('charAt', (_, args) => str.charAt(Number(args[0]) || 0));
        case 'charCodeAt':
            return makeNative('charCodeAt', (_, args) => str.charCodeAt(Number(args[0]) || 0));
        case 'codePointAt':
            return makeNative('codePointAt', (_, args) => str.codePointAt(Number(args[0]) || 0));
        case 'slice':
            return makeNative('slice', (_, args) => budget.allocString(str.slice(args[0], args[1])));
        case 'substring':
            return makeNative('substring', (_, args) => budget.allocString(str.substring(args[0], args[1])));
        case 'substr':
            return makeNative('substr', (_, args) => budget.allocString(str.substr(args[0], args[1])));
        case 'split':
            return makeNative('split', (_, args) => {
                const sep = args[0] === undefined ? undefined : (args[0] && args[0].__kind === 'regexp'
                    ? new RegExp(args[0].pattern, args[0].flags)
                    : toDisplayString(args[0]));
                const parts = str.split(sep, args[1] === undefined ? LIMITS.MAX_ARRAY_LEN : Math.min(LIMITS.MAX_ARRAY_LEN, Number(args[1]) || 0));
                budget.checkArrayLen(parts.length);
                budget.allocBytes(parts.length * 8);
                return makeArray(parts);
            });
        case 'indexOf':
            return makeNative('indexOf', (_, args) => str.indexOf(toDisplayString(args[0]), args[1]));
        case 'lastIndexOf':
            return makeNative('lastIndexOf', (_, args) => str.lastIndexOf(toDisplayString(args[0]), args[1]));
        case 'includes':
            return makeNative('includes', (_, args) => str.includes(toDisplayString(args[0]), args[1]));
        case 'startsWith':
            return makeNative('startsWith', (_, args) => str.startsWith(toDisplayString(args[0]), args[1]));
        case 'endsWith':
            return makeNative('endsWith', (_, args) => str.endsWith(toDisplayString(args[0]), args[1]));
        case 'toLowerCase':
            return makeNative('toLowerCase', () => budget.allocString(str.toLowerCase()));
        case 'toUpperCase':
            return makeNative('toUpperCase', () => budget.allocString(str.toUpperCase()));
        case 'trim':
            return makeNative('trim', () => budget.allocString(str.trim()));
        case 'concat':
            return makeNative('concat', (_, args) => budget.allocString(str + args.map(toDisplayString).join('')));
        case 'repeat':
            return makeNative('repeat', (_, args) => {
                const count = Math.max(0, Math.floor(Number(args[0]) || 0));
                if (str.length * count > LIMITS.MAX_STRING_LEN) {
                    throw new DetonationLimitError('MEMORY', 'AST sandbox string repeat limit exceeded.');
                }
                return budget.allocString(str.repeat(count));
            });
        case 'replace':
            return makeNative('replace', (_, args) => {
                const target = args[0] && args[0].__kind === 'regexp'
                    ? new RegExp(args[0].pattern, args[0].flags)
                    : toDisplayString(args[0]);
                const rep = toDisplayString(args[1]);
                return budget.allocString(str.replace(target, rep));
            });
        case 'replaceAll':
            return makeNative('replaceAll', (_, args) => budget.allocString(str.replaceAll(toDisplayString(args[0]), toDisplayString(args[1]))));
        case 'padStart':
            return makeNative('padStart', (_, args) => {
                const len = Math.min(LIMITS.MAX_STRING_LEN, Number(args[0]) || 0);
                return budget.allocString(str.padStart(len, args[1] === undefined ? ' ' : toDisplayString(args[1])));
            });
        case 'padEnd':
            return makeNative('padEnd', (_, args) => {
                const len = Math.min(LIMITS.MAX_STRING_LEN, Number(args[0]) || 0);
                return budget.allocString(str.padEnd(len, args[1] === undefined ? ' ' : toDisplayString(args[1])));
            });
        case 'match':
            return makeNative('match', (_, args) => {
                const rx = args[0] && args[0].__kind === 'regexp'
                    ? new RegExp(args[0].pattern, args[0].flags)
                    : new RegExp(toDisplayString(args[0]));
                const res = str.match(rx);
                if (!res) return null;
                budget.checkArrayLen(res.length);
                return makeArray(Array.from(res));
            });
        case 'toString':
            return makeNative('toString', () => str);
        default:
            return undefined;
    }
}

function getArrayMethod(arr, prop, budget, callSynth) {
    switch (prop) {
        case 'join':
            return makeNative('join', (_, args) => {
                const sep = args[0] === undefined ? ',' : toDisplayString(args[0]);
                return budget.allocString(arr.items.map((x) => (x === undefined || x === null ? '' : toDisplayString(x))).join(sep));
            });
        case 'push':
            return makeNative('push', (_, args) => {
                budget.checkArrayLen(arr.items.length + args.length);
                budget.allocBytes(args.length * 8);
                arr.items.push(...args);
                return arr.items.length;
            });
        case 'pop':
            return makeNative('pop', () => arr.items.pop());
        case 'shift':
            return makeNative('shift', () => arr.items.shift());
        case 'unshift':
            return makeNative('unshift', (_, args) => {
                budget.checkArrayLen(arr.items.length + args.length);
                budget.allocBytes(args.length * 8);
                arr.items.unshift(...args);
                return arr.items.length;
            });
        case 'reverse':
            return makeNative('reverse', () => {
                arr.items.reverse();
                return arr;
            });
        case 'slice':
            return makeNative('slice', (_, args) => {
                const sliced = arr.items.slice(args[0], args[1]);
                budget.allocBytes(sliced.length * 8);
                return makeArray(sliced);
            });
        case 'splice':
            return makeNative('splice', (_, args) => {
                const start = Number(args[0]) || 0;
                const delCount = args.length > 1 ? (Number(args[1]) || 0) : (arr.items.length - start);
                const ins = args.slice(2);
                budget.checkArrayLen(arr.items.length + ins.length);
                const removed = arr.items.splice(start, delCount, ...ins);
                return makeArray(removed);
            });
        case 'concat':
            return makeNative('concat', (_, args) => {
                const out = arr.items.slice();
                for (let i = 0; i < args.length; i += 1) {
                    const item = args[i];
                    if (isSynthArray(item)) out.push(...item.items);
                    else out.push(item);
                }
                budget.checkArrayLen(out.length);
                budget.allocBytes(out.length * 8);
                return makeArray(out);
            });
        case 'map':
            return makeNative('map', (_, args) => {
                const fn = args[0];
                if (!isSynthCallable(fn)) return makeArray([]);
                const out = [];
                for (let i = 0; i < arr.items.length; i += 1) {
                    out.push(callSynth(fn, args[1], [arr.items[i], i, arr]));
                }
                budget.allocBytes(out.length * 8);
                return makeArray(out);
            });
        case 'filter':
            return makeNative('filter', (_, args) => {
                const fn = args[0];
                if (!isSynthCallable(fn)) return makeArray([]);
                const out = [];
                for (let i = 0; i < arr.items.length; i += 1) {
                    if (callSynth(fn, args[1], [arr.items[i], i, arr])) {
                        out.push(arr.items[i]);
                    }
                }
                budget.allocBytes(out.length * 8);
                return makeArray(out);
            });
        case 'forEach':
            return makeNative('forEach', (_, args) => {
                const fn = args[0];
                if (!isSynthCallable(fn)) return undefined;
                for (let i = 0; i < arr.items.length; i += 1) {
                    callSynth(fn, args[1], [arr.items[i], i, arr]);
                }
                return undefined;
            });
        case 'reduce':
            return makeNative('reduce', (_, args) => {
                const fn = args[0];
                if (!isSynthCallable(fn) || (arr.items.length === 0 && args.length < 2)) return undefined;
                let acc = args.length >= 2 ? args[1] : arr.items[0];
                const startIdx = args.length >= 2 ? 0 : 1;
                for (let i = startIdx; i < arr.items.length; i += 1) {
                    acc = callSynth(fn, undefined, [acc, arr.items[i], i, arr]);
                }
                return acc;
            });
        case 'indexOf':
            return makeNative('indexOf', (_, args) => arr.items.indexOf(args[0], args[1]));
        case 'includes':
            return makeNative('includes', (_, args) => arr.items.includes(args[0], args[1]));
        case 'fill':
            return makeNative('fill', (_, args) => {
                budget.checkArrayLen(arr.items.length);
                arr.items.fill(args[0], args[1], args[2]);
                return arr;
            });
        case 'flat':
            return makeNative('flat', () => {
                const out = [];
                for (let i = 0; i < arr.items.length; i += 1) {
                    const item = arr.items[i];
                    if (isSynthArray(item)) out.push(...item.items);
                    else out.push(item);
                }
                budget.checkArrayLen(out.length);
                budget.allocBytes(out.length * 8);
                return makeArray(out);
            });
        case 'toString':
            return makeNative('toString', () => toDisplayString(arr));
        default:
            return undefined;
    }
}

function makeResolvedPromise(val, callSynth) {
    const promiseObj = makeObject();
    promiseObj.props.set('then', makeNative('then', (_, args) => {
        if (isSynthCallable(args[0])) {
            const nextVal = callSynth(args[0], undefined, [val]);
            return makeResolvedPromise(nextVal, callSynth);
        }
        return promiseObj;
    }));
    promiseObj.props.set('catch', makeNative('catch', () => promiseObj));
    promiseObj.props.set('finally', makeNative('finally', (_, args) => {
        if (isSynthCallable(args[0])) callSynth(args[0], undefined, []);
        return promiseObj;
    }));
    return promiseObj;
}

function createGlobalEnv({ recorder, budget, evalCode, callSynth }) {
    const globalVars = new Map();
    const globalObj = { __kind: 'object', props: globalVars };

    function makeMockNode(tagName) {
        const node = makeObject([
            ['tagName', String(tagName || 'DIV').toUpperCase()],
            ['src', ''],
            ['href', ''],
            ['download', ''],
            ['textContent', ''],
            ['innerHTML', ''],
            ['style', makeObject()]
        ]);
        node.props.set('setAttribute', makeNative('setAttribute', (thisArg, args) => {
            const key = toDisplayString(args[0]).toLowerCase();
            const val = toDisplayString(args[1]);
            if (isSynthObject(thisArg)) thisArg.props.set(key, val);
            if (key === 'src' || key === 'href') {
                recorder.pushUrl(val);
                recorder.pushTrace('DYN-003', `dom-attr-${key}`, val);
            }
        }));
        node.props.set('appendChild', makeNative('appendChild', (_, args) => {
            const child = args[0];
            if (isSynthObject(child)) {
                const tag = child.props.get('tagName');
                if (tag === 'SCRIPT' || tag === 'IFRAME') {
                    const detail = child.props.get('src') || child.props.get('textContent') || '';
                    recorder.pushTrace('DYN-003', `dom-append-${tag}`, detail);
                }
            }
            return child;
        }));
        node.props.set('click', makeNative('click', (thisArg) => {
            if (!isSynthObject(thisArg)) return;
            const dl = thisArg.props.get('download');
            const href = thisArg.props.get('href');
            if (dl || href) {
                recorder.pushTrace('DYN-003', 'dom-download-click', dl || href);
            }
        }));
        return node;
    }

    const stringCtor = makeNative('String', (_, args) => (args.length === 0 ? '' : toDisplayString(args[0])));
    stringCtor.props.set('fromCharCode', makeNative('fromCharCode', (_, args) => {
        budget.checkArrayLen(args.length);
        const codes = args.map((c) => Number(c) & 0xffff);
        return budget.allocString(String.fromCharCode(...codes));
    }));
    stringCtor.props.set('fromCodePoint', makeNative('fromCodePoint', (_, args) => {
        budget.checkArrayLen(args.length);
        return budget.allocString(String.fromCodePoint(...args.map((c) => Number(c) || 0)));
    }));

    const arrayCtor = makeNative('Array', (_, args) => {
        if (args.length === 1 && typeof args[0] === 'number') {
            const len = Math.floor(args[0]);
            budget.checkArrayLen(len);
            budget.allocBytes(len * 8);
            return makeArray(new Array(len));
        }
        budget.checkArrayLen(args.length);
        budget.allocBytes(args.length * 8);
        return makeArray(args);
    });
    arrayCtor.props.set('isArray', makeNative('isArray', (_, args) => isSynthArray(args[0])));
    arrayCtor.props.set('from', makeNative('from', (_, args) => {
        const src = args[0];
        if (isSynthArray(src)) return makeArray(src.items);
        if (typeof src === 'string') {
            const chars = Array.from(src);
            budget.checkArrayLen(chars.length);
            return makeArray(chars);
        }
        return makeArray([]);
    }));

    const objectCtor = makeNative('Object', (_, args) => (isSynthObject(args[0]) ? args[0] : makeObject()));
    objectCtor.props.set('keys', makeNative('keys', (_, args) => {
        const target = args[0];
        if (isSynthObject(target)) return makeArray(Array.from(target.props.keys()));
        if (isSynthArray(target)) return makeArray(target.items.map((_, i) => String(i)));
        return makeArray([]);
    }));
    objectCtor.props.set('values', makeNative('values', (_, args) => {
        const target = args[0];
        if (isSynthObject(target)) return makeArray(Array.from(target.props.values()));
        if (isSynthArray(target)) return makeArray(target.items);
        return makeArray([]);
    }));
    objectCtor.props.set('entries', makeNative('entries', (_, args) => {
        const target = args[0];
        if (isSynthObject(target)) {
            return makeArray(Array.from(target.props.entries()).map(([k, v]) => makeArray([k, v])));
        }
        return makeArray([]);
    }));
    objectCtor.props.set('assign', makeNative('assign', (_, args) => {
        const target = isSynthObject(args[0]) ? args[0] : makeObject();
        for (let i = 1; i < args.length; i += 1) {
            if (isSynthObject(args[i])) {
                for (const [k, v] of args[i].props.entries()) target.props.set(k, v);
            }
        }
        return target;
    }));
    objectCtor.props.set('create', makeNative('create', (_, args) => {
        const obj = makeObject();
        if (isSynthObject(args[0])) {
            for (const [k, v] of args[0].props.entries()) obj.props.set(k, v);
        }
        return obj;
    }));
    objectCtor.props.set('defineProperty', makeNative('defineProperty', (_, args) => {
        if (isSynthObject(args[0]) && isSynthObject(args[2]) && args[2].props.has('value')) {
            args[0].props.set(toDisplayString(args[1]), args[2].props.get('value'));
        }
        return args[0];
    }));
    objectCtor.props.set('freeze', makeNative('freeze', (_, args) => args[0]));

    const jsonObj = makeObject([
        ['parse', makeNative('parse', (_, args) => {
            const parsed = JSON.parse(toDisplayString(args[0]));
            return fromJsonCompatible(parsed, budget);
        })],
        ['stringify', makeNative('stringify', (_, args) => {
            const raw = JSON.stringify(toJsonCompatible(args[0]));
            return raw === undefined ? undefined : budget.allocString(raw);
        })]
    ]);

    const mathObj = makeObject([
        ['PI', Math.PI],
        ['floor', makeNative('floor', (_, args) => Math.floor(Number(args[0])))],
        ['ceil', makeNative('ceil', (_, args) => Math.ceil(Number(args[0])))],
        ['round', makeNative('round', (_, args) => Math.round(Number(args[0])))],
        ['abs', makeNative('abs', (_, args) => Math.abs(Number(args[0])))],
        ['min', makeNative('min', (_, args) => Math.min(...args.map(Number)))],
        ['max', makeNative('max', (_, args) => Math.max(...args.map(Number)))],
        ['pow', makeNative('pow', (_, args) => Math.pow(Number(args[0]), Number(args[1])))],
        ['sqrt', makeNative('sqrt', (_, args) => Math.sqrt(Number(args[0])))],
        ['trunc', makeNative('trunc', (_, args) => Math.trunc(Number(args[0])))],
        ['imul', makeNative('imul', (_, args) => Math.imul(Number(args[0]), Number(args[1])))],
        ['random', makeNative('random', () => Math.random())]
    ]);

    const numberCtor = makeNative('Number', (_, args) => (args.length === 0 ? 0 : Number(args[0])));
    numberCtor.props.set('isNaN', makeNative('isNaN', (_, args) => Number.isNaN(args[0])));
    numberCtor.props.set('isFinite', makeNative('isFinite', (_, args) => Number.isFinite(args[0])));
    numberCtor.props.set('isInteger', makeNative('isInteger', (_, args) => Number.isInteger(args[0])));
    numberCtor.props.set('parseInt', makeNative('parseInt', (_, args) => parseInt(toDisplayString(args[0]), args[1])));
    numberCtor.props.set('parseFloat', makeNative('parseFloat', (_, args) => parseFloat(toDisplayString(args[0]))));

    const promiseCtor = makeNative('Promise', () => makeResolvedPromise(undefined, callSynth));
    promiseCtor.props.set('resolve', makeNative('resolve', (_, args) => makeResolvedPromise(args[0], callSynth)));
    promiseCtor.props.set('reject', makeNative('reject', () => makeResolvedPromise(undefined, callSynth)));

    const errorCtor = makeNative('Error', (_, args) => makeObject([
        ['name', 'Error'],
        ['message', args[0] === undefined ? '' : toDisplayString(args[0])]
    ]));
    const typeErrorCtor = makeNative('TypeError', (_, args) => makeObject([
        ['name', 'TypeError'],
        ['message', args[0] === undefined ? '' : toDisplayString(args[0])]
    ]));

    const uint8Ctor = makeNative('Uint8Array', (_, args) => {
        if (typeof args[0] === 'number') {
            const len = Math.floor(args[0]);
            budget.checkArrayLen(len);
            budget.allocBytes(len);
            return makeArray(new Array(len).fill(0));
        }
        if (isSynthArray(args[0])) {
            budget.checkArrayLen(args[0].items.length);
            budget.allocBytes(args[0].items.length);
            return makeArray(args[0].items.map((x) => Number(x) & 0xff));
        }
        return makeArray([]);
    });

    const evalFn = makeNative('eval', (_, args) => {
        if (typeof args[0] !== 'string') return args[0];
        recorder.pushString(args[0]);
        recorder.pushTrace('DYN-001', 'eval', args[0]);
        return evalCode(args[0]);
    });

    const functionCtor = makeNative('Function', (_, args) => {
        const body = args.length > 0 ? toDisplayString(args[args.length - 1]) : '';
        recorder.pushString(body);
        recorder.pushTrace('DYN-001', 'Function', body);
        return makeNative('anonymous', () => evalCode(body));
    });

    const setTimeoutFn = makeNative('setTimeout', (_, args) => {
        if (typeof args[0] === 'string') {
            recorder.pushString(args[0]);
            recorder.pushTrace('DYN-001', 'setTimeout-string', args[0]);
            evalCode(args[0]);
        }
        return 1;
    });

    const setIntervalFn = makeNative('setInterval', (_, args) => {
        if (typeof args[0] === 'string') {
            recorder.pushString(args[0]);
            recorder.pushTrace('DYN-001', 'setInterval-string', args[0]);
            evalCode(args[0]);
        }
        return 1;
    });

    const fetchFn = makeNative('fetch', (_, args) => {
        const resource = args[0];
        const target = typeof resource === 'string'
            ? resource
            : (isSynthObject(resource) ? toDisplayString(resource.props.get('url') || '') : '');
        recorder.pushUrl(target);
        recorder.pushTrace('DYN-002', 'fetch', target);
        const resObj = makeObject([
            ['ok', true],
            ['status', 200],
            ['url', recorder.clip(target)],
            ['text', makeNative('text', () => makeResolvedPromise('', callSynth))],
            ['json', makeNative('json', () => makeResolvedPromise(makeObject(), callSynth))],
            ['arrayBuffer', makeNative('arrayBuffer', () => makeResolvedPromise(makeArray([]), callSynth))]
        ]);
        return makeResolvedPromise(resObj, callSynth);
    });

    const xhrCtor = makeNative('XMLHttpRequest', () => {
        const xhr = makeObject([['_url', ''], ['_method', 'GET']]);
        xhr.props.set('open', makeNative('open', (thisArg, args) => {
            const method = toDisplayString(args[0] || 'GET');
            const url = toDisplayString(args[1] || '');
            if (isSynthObject(thisArg)) {
                thisArg.props.set('_method', method);
                thisArg.props.set('_url', url);
            }
            recorder.pushUrl(url);
            recorder.pushTrace('DYN-002', 'XHR.open', `${method} ${url}`);
        }));
        xhr.props.set('setRequestHeader', makeNative('setRequestHeader', () => {}));
        xhr.props.set('send', makeNative('send', (thisArg, args) => {
            if (typeof args[0] === 'string') recorder.pushString(args[0]);
            const url = isSynthObject(thisArg) ? toDisplayString(thisArg.props.get('_url') || '') : '';
            recorder.pushTrace('DYN-002', 'XHR.send', url || 'send');
        }));
        return xhr;
    });

    const wsCtor = makeNative('WebSocket', (_, args) => {
        const target = toDisplayString(args[0] || '');
        recorder.pushUrl(target);
        recorder.pushTrace('DYN-002', 'WebSocket', target);
        return makeObject([
            ['send', makeNative('send', () => {})],
            ['close', makeNative('close', () => {})]
        ]);
    });

    const navigatorObj = makeObject([
        ['userAgent', 'Mozilla/5.0'],
        ['sendBeacon', makeNative('sendBeacon', (_, args) => {
            const target = toDisplayString(args[0] || '');
            recorder.pushUrl(target);
            if (typeof args[1] === 'string') recorder.pushString(args[1]);
            recorder.pushTrace('DYN-002', 'navigator.sendBeacon', target);
            return true;
        })]
    ]);

    const documentObj = makeObject([
        ['cookie', ''],
        ['body', makeMockNode('body')],
        ['head', makeMockNode('head')],
        ['write', makeNative('write', (_, args) => {
            const html = args.map(toDisplayString).join('');
            recorder.pushString(html);
            recorder.pushTrace('DYN-003', 'document.write', html);
        })],
        ['writeln', makeNative('writeln', (_, args) => {
            const html = args.map(toDisplayString).join('');
            recorder.pushString(html);
            recorder.pushTrace('DYN-003', 'document.writeln', html);
        })],
        ['createElement', makeNative('createElement', (_, args) => {
            const tag = toDisplayString(args[0]).toLowerCase();
            if (tag === 'script' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
                recorder.pushTrace('DYN-003', 'document.createElement', tag);
            }
            return makeMockNode(tag);
        })],
        ['getElementById', makeNative('getElementById', () => null)],
        ['querySelector', makeNative('querySelector', () => null)]
    ]);

    const blobCtor = makeNative('Blob', (_, args) => {
        if (isSynthArray(args[0])) {
            for (let i = 0; i < args[0].items.length; i += 1) {
                if (typeof args[0].items[i] === 'string') recorder.pushString(args[0].items[i]);
            }
        }
        recorder.pushTrace('DYN-003', 'Blob', 'synthesised-blob');
        return makeObject();
    });

    const urlObj = makeObject([
        ['createObjectURL', makeNative('createObjectURL', () => {
            recorder.pushTrace('DYN-003', 'URL.createObjectURL', 'blob:sandbox/0');
            return 'blob:sandbox/0';
        })],
        ['revokeObjectURL', makeNative('revokeObjectURL', () => {})]
    ]);

    const activeXCtor = makeNative('ActiveXObject', (_, args) => {
        const id = toDisplayString(args[0] || '');
        recorder.pushTrace('DYN-003', 'ActiveXObject', id);
        return makeObject([
            ['Run', makeNative('Run', (_, rArgs) => {
                const cmd = toDisplayString(rArgs[0] || '');
                recorder.pushString(cmd);
                recorder.pushTrace('DYN-003', 'ActiveX.Run', cmd);
            })],
            ['Exec', makeNative('Exec', (_, eArgs) => {
                const cmd = toDisplayString(eArgs[0] || '');
                recorder.pushString(cmd);
                recorder.pushTrace('DYN-003', 'ActiveX.Exec', cmd);
            })]
        ]);
    });

    const wscriptObj = makeObject([
        ['CreateObject', makeNative('CreateObject', (_, args) => activeXCtor.fn(undefined, args))]
    ]);

    const wasmObj = makeObject([
        ['instantiate', makeNative('instantiate', () => {
            recorder.pushTrace('DYN-004', 'WebAssembly.instantiate', 'wasm-payload');
            return makeResolvedPromise(makeObject([['instance', makeObject([['exports', makeObject()]])], ['module', makeObject()]]), callSynth);
        })],
        ['instantiateStreaming', makeNative('instantiateStreaming', () => {
            recorder.pushTrace('DYN-004', 'WebAssembly.instantiateStreaming', 'wasm-payload');
            return makeResolvedPromise(makeObject([['instance', makeObject([['exports', makeObject()]])], ['module', makeObject()]]), callSynth);
        })],
        ['compile', makeNative('compile', () => {
            recorder.pushTrace('DYN-004', 'WebAssembly.compile', 'wasm-payload');
            return makeResolvedPromise(makeObject(), callSynth);
        })],
        ['Module', makeNative('Module', () => {
            recorder.pushTrace('DYN-004', 'WebAssembly.Module', 'wasm-payload');
            return makeObject();
        })],
        ['Instance', makeNative('Instance', () => {
            recorder.pushTrace('DYN-004', 'WebAssembly.Instance', 'wasm-payload');
            return makeObject([['exports', makeObject()]]);
        })]
    ]);

    const consoleObj = makeObject([
        ['log', makeNative('log', () => {})],
        ['warn', makeNative('warn', () => {})],
        ['error', makeNative('error', () => {})],
        ['info', makeNative('info', () => {})]
    ]);

    const entries = [
        ['undefined', undefined],
        ['NaN', NaN],
        ['Infinity', Infinity],
        ['String', stringCtor],
        ['Array', arrayCtor],
        ['Object', objectCtor],
        ['JSON', jsonObj],
        ['Math', mathObj],
        ['Number', numberCtor],
        ['Boolean', makeNative('Boolean', (_, args) => Boolean(args[0]))],
        ['parseInt', makeNative('parseInt', (_, args) => parseInt(toDisplayString(args[0]), args[1]))],
        ['parseFloat', makeNative('parseFloat', (_, args) => parseFloat(toDisplayString(args[0])))],
        ['isNaN', makeNative('isNaN', (_, args) => isNaN(args[0]))],
        ['isFinite', makeNative('isFinite', (_, args) => isFinite(args[0]))],
        ['decodeURIComponent', makeNative('decodeURIComponent', (_, args) => budget.allocString(decodeURIComponent(toDisplayString(args[0]))))],
        ['encodeURIComponent', makeNative('encodeURIComponent', (_, args) => budget.allocString(encodeURIComponent(toDisplayString(args[0]))))],
        ['decodeURI', makeNative('decodeURI', (_, args) => budget.allocString(decodeURI(toDisplayString(args[0]))))],
        ['encodeURI', makeNative('encodeURI', (_, args) => budget.allocString(encodeURI(toDisplayString(args[0]))))],
        ['unescape', makeNative('unescape', (_, args) => budget.allocString(unescape(toDisplayString(args[0]))))],
        ['escape', makeNative('escape', (_, args) => budget.allocString(escape(toDisplayString(args[0]))))],
        ['Uint8Array', uint8Ctor],
        ['RegExp', makeNative('RegExp', (_, args) => ({
            __kind: 'regexp',
            pattern: toDisplayString(args[0] || ''),
            flags: toDisplayString(args[1] || ''),
            props: new Map()
        }))],
        ['Error', errorCtor],
        ['TypeError', typeErrorCtor],
        ['ReferenceError', errorCtor],
        ['SyntaxError', errorCtor],
        ['Promise', promiseCtor],
        ['atob', makeNative('atob', (_, args) => {
            const out = budget.allocString(decodeBase64(args[0]));
            recorder.pushString(out);
            return out;
        })],
        ['btoa', makeNative('btoa', (_, args) => budget.allocString(encodeBase64(args[0])))],
        ['eval', evalFn],
        ['Function', functionCtor],
        ['setTimeout', setTimeoutFn],
        ['setInterval', setIntervalFn],
        ['clearTimeout', makeNative('clearTimeout', () => {})],
        ['clearInterval', makeNative('clearInterval', () => {})],
        ['fetch', fetchFn],
        ['XMLHttpRequest', xhrCtor],
        ['WebSocket', wsCtor],
        ['navigator', navigatorObj],
        ['document', documentObj],
        ['Blob', blobCtor],
        ['URL', urlObj],
        ['ActiveXObject', activeXCtor],
        ['WScript', wscriptObj],
        ['WebAssembly', wasmObj],
        ['console', consoleObj],
        ['globalThis', globalObj],
        ['window', globalObj],
        ['self', globalObj]
    ];

    for (let i = 0; i < entries.length; i += 1) {
        globalVars.set(entries[i][0], entries[i][1]);
    }

    return { globalVars, globalObj };
}

module.exports = {
    LIMITS,
    DetonationLimitError,
    makeObject,
    makeArray,
    makeNative,
    isSynthObject,
    isSynthArray,
    isSynthFunction,
    isSynthNative,
    isSynthCallable,
    toDisplayString,
    createBudget,
    createRecorder,
    getStringMethod,
    getArrayMethod,
    createGlobalEnv
};
