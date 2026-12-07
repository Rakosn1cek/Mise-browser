// main/sentinel/detonation/sandboxWorker.js
// Hermetic disposable worker_threads + node:vm sandbox (Gate G6 sole VM isolation boundary)

'use strict';

const vm = require('node:vm');
const { isMainThread, parentPort, workerData } = require('node:worker_threads');

const MAX_TRACE_EVENTS = 64;
const MAX_CAPTURED_STRINGS = 64;
const MAX_CAPTURED_URLS = 32;
const MAX_ITEM_CHARS = 512;
const MAX_EVAL_DEPTH = 6;

const BOOTSTRAP_SCRIPT = `
(function () {
    'use strict';

    const __trace = [];
    const __strings = [];
    const __urls = [];
    let __evalCount = 0;

    function clip(v) {
        const s = typeof v === 'string' ? v : String(v === undefined ? '' : v);
        return s.length > ${MAX_ITEM_CHARS} ? s.slice(0, ${MAX_ITEM_CHARS}) : s;
    }

    function pushTrace(ruleId, action, detail) {
        if (__trace.length >= ${MAX_TRACE_EVENTS}) return;
        __trace.push({ ruleId, action: clip(action), detail: clip(detail) });
    }

    function pushString(val) {
        if (typeof val !== 'string' || !val) return;
        if (__strings.length >= ${MAX_CAPTURED_STRINGS}) return;
        __strings.push(clip(val));
    }

    function pushUrl(val) {
        if (typeof val !== 'string' || !val) return;
        if (__urls.length >= ${MAX_CAPTURED_URLS}) return;
        __urls.push(clip(val));
    }

    const __origEval = globalThis.eval;
    const __OrigFunction = globalThis.Function;

    globalThis.eval = function wrappedEval(code) {
        if (typeof code === 'string') {
            pushString(code);
            pushTrace('DYN-001', 'eval', code);
            if (__evalCount < ${MAX_EVAL_DEPTH}) {
                __evalCount += 1;
                try {
                    return __origEval(code);
                } catch (_) {
                    return undefined;
                }
            }
            return undefined;
        }
        return code;
    };

    function WrappedFunction() {
        const args = Array.prototype.slice.call(arguments);
        const body = args.length > 0 ? String(args[args.length - 1] || '') : '';
        pushString(body);
        pushTrace('DYN-001', 'Function', body);
        if (__evalCount < ${MAX_EVAL_DEPTH}) {
            __evalCount += 1;
            try {
                return __OrigFunction.apply(null, args);
            } catch (_) {
                return function noop() {};
            }
        }
        return function noop() {};
    }
    WrappedFunction.prototype = __OrigFunction.prototype;
    globalThis.Function = WrappedFunction;
    try {
        Object.defineProperty(__OrigFunction.prototype, 'constructor', {
            value: WrappedFunction,
            writable: false,
            configurable: false
        });
    } catch (_) {}

    globalThis.setTimeout = function setTimeout(fn) {
        if (typeof fn === 'string') {
            pushString(fn);
            pushTrace('DYN-001', 'setTimeout-string', fn);
        }
        return 1;
    };

    globalThis.setInterval = function setInterval(fn) {
        if (typeof fn === 'string') {
            pushString(fn);
            pushTrace('DYN-001', 'setInterval-string', fn);
        }
        return 1;
    };

    globalThis.clearTimeout = function () {};
    globalThis.clearInterval = function () {};

    globalThis.atob = function atob(input) {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
        const str = String(input || '').replace(/[\\t\\n\\f\\r ]+/g, '');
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
        pushString(out);
        return out;
    };

    globalThis.btoa = function btoa(input) {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        const str = String(input || '');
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
    };

    function makeMockResponse(url) {
        return {
            ok: true,
            status: 200,
            url: clip(url),
            text: function () { return Promise.resolve(''); },
            json: function () { return Promise.resolve({}); },
            arrayBuffer: function () { return Promise.resolve(new ArrayBuffer(0)); }
        };
    }

    globalThis.fetch = function fetch(resource) {
        const target = typeof resource === 'string' ? resource : (resource && resource.url ? String(resource.url) : '');
        pushUrl(target);
        pushTrace('DYN-002', 'fetch', target);
        return Promise.resolve(makeMockResponse(target));
    };

    globalThis.XMLHttpRequest = function XMLHttpRequest() {
        this._url = '';
        this._method = 'GET';
    };
    globalThis.XMLHttpRequest.prototype.open = function open(method, url) {
        this._method = String(method || 'GET');
        this._url = String(url || '');
        pushUrl(this._url);
        pushTrace('DYN-002', 'XHR.open', this._method + ' ' + this._url);
    };
    globalThis.XMLHttpRequest.prototype.setRequestHeader = function () {};
    globalThis.XMLHttpRequest.prototype.send = function send(body) {
        if (typeof body === 'string') pushString(body);
        pushTrace('DYN-002', 'XHR.send', this._url || 'send');
    };

    globalThis.WebSocket = function WebSocket(url) {
        const target = String(url || '');
        pushUrl(target);
        pushTrace('DYN-002', 'WebSocket', target);
        this.send = function () {};
        this.close = function () {};
    };

    globalThis.navigator = {
        userAgent: 'Mozilla/5.0',
        sendBeacon: function sendBeacon(url, data) {
            const target = String(url || '');
            pushUrl(target);
            if (typeof data === 'string') pushString(data);
            pushTrace('DYN-002', 'navigator.sendBeacon', target);
            return true;
        }
    };

    function makeMockNode(tagName) {
        const node = {
            tagName: String(tagName || 'DIV').toUpperCase(),
            src: '',
            href: '',
            download: '',
            textContent: '',
            innerHTML: '',
            style: {},
            setAttribute: function (k, v) {
                const key = String(k || '').toLowerCase();
                const val = String(v || '');
                if (key === 'src' || key === 'href') {
                    pushUrl(val);
                    pushTrace('DYN-003', 'dom-attr-' + key, val);
                }
            },
            appendChild: function (child) {
                if (child && (child.tagName === 'SCRIPT' || child.tagName === 'IFRAME')) {
                    pushTrace('DYN-003', 'dom-append-' + child.tagName, child.src || child.textContent || '');
                }
                return child;
            },
            click: function () {
                if (this.download || this.href) {
                    pushTrace('DYN-003', 'dom-download-click', this.download || this.href);
                }
            }
        };
        return node;
    }

    globalThis.document = {
        cookie: '',
        body: makeMockNode('body'),
        head: makeMockNode('head'),
        write: function write() {
            const html = Array.prototype.join.call(arguments, '');
            pushString(html);
            pushTrace('DYN-003', 'document.write', html);
        },
        writeln: function writeln() {
            const html = Array.prototype.join.call(arguments, '');
            pushString(html);
            pushTrace('DYN-003', 'document.writeln', html);
        },
        createElement: function createElement(tag) {
            const t = String(tag || '').toLowerCase();
            if (t === 'script' || t === 'iframe' || t === 'object' || t === 'embed') {
                pushTrace('DYN-003', 'document.createElement', t);
            }
            return makeMockNode(tag);
        },
        getElementById: function () { return null; },
        querySelector: function () { return null; }
    };

    globalThis.Blob = function Blob(parts) {
        if (Array.isArray(parts)) {
            for (let i = 0; i < parts.length; i += 1) {
                if (typeof parts[i] === 'string') pushString(parts[i]);
            }
        }
        pushTrace('DYN-003', 'Blob', 'synthesised-blob');
    };

    globalThis.URL = {
        createObjectURL: function createObjectURL() {
            pushTrace('DYN-003', 'URL.createObjectURL', 'blob:sandbox/0');
            return 'blob:sandbox/0';
        },
        revokeObjectURL: function () {}
    };

    globalThis.ActiveXObject = function ActiveXObject(progId) {
        const id = String(progId || '');
        pushTrace('DYN-003', 'ActiveXObject', id);
        return {
            Run: function (cmd) { pushString(String(cmd || '')); pushTrace('DYN-003', 'ActiveX.Run', String(cmd || '')); },
            Exec: function (cmd) { pushString(String(cmd || '')); pushTrace('DYN-003', 'ActiveX.Exec', String(cmd || '')); }
        };
    };

    globalThis.WScript = {
        CreateObject: function CreateObject(progId) {
            return new globalThis.ActiveXObject(progId);
        }
    };

    globalThis.WebAssembly = {
        instantiate: function instantiate() {
            pushTrace('DYN-004', 'WebAssembly.instantiate', 'wasm-payload');
            return Promise.resolve({ instance: { exports: {} }, module: {} });
        },
        instantiateStreaming: function instantiateStreaming() {
            pushTrace('DYN-004', 'WebAssembly.instantiateStreaming', 'wasm-payload');
            return Promise.resolve({ instance: { exports: {} }, module: {} });
        },
        compile: function compile() {
            pushTrace('DYN-004', 'WebAssembly.compile', 'wasm-payload');
            return Promise.resolve({});
        },
        Module: function Module() {
            pushTrace('DYN-004', 'WebAssembly.Module', 'wasm-payload');
        },
        Instance: function Instance() {
            pushTrace('DYN-004', 'WebAssembly.Instance', 'wasm-payload');
            this.exports = {};
        }
    };

    globalThis.console = {
        log: function () {},
        warn: function () {},
        error: function () {},
        info: function () {}
    };

    globalThis.window = globalThis;
    globalThis.self = globalThis;

    Object.defineProperty(globalThis, '__miseCollect', {
        value: function __miseCollect() {
            return JSON.stringify({
                trace: __trace,
                strings: __strings,
                urls: __urls
            });
        },
        enumerable: false,
        configurable: false,
        writable: false
    });

    const prototypes = [
        Object.prototype,
        Array.prototype,
        Function.prototype,
        String.prototype,
        Number.prototype,
        Boolean.prototype,
        RegExp.prototype,
        Promise.prototype,
        Error.prototype
    ];
    for (let i = 0; i < prototypes.length; i += 1) {
        try { Object.freeze(prototypes[i]); } catch (_) {}
    }
})();
`;

function runDetonationInVm(code, timeoutMs = 1400) {
    const ctx = vm.createContext(Object.create(null), {
        codeGeneration: { strings: true, wasm: true }
    });

    vm.runInContext(BOOTSTRAP_SCRIPT, ctx, { timeout: 250 });

    let runtimeError = null;
    try {
        vm.runInContext(String(code || ''), ctx, {
            timeout: Math.max(50, Math.min(1400, timeoutMs))
        });
    } catch (err) {
        runtimeError = err && err.message ? err.message : String(err);
    }

    let collected = { trace: [], strings: [], urls: [] };
    try {
        const rawJson = vm.runInContext('__miseCollect()', ctx, { timeout: 100 });
        if (typeof rawJson === 'string') {
            collected = JSON.parse(rawJson);
        }
    } catch (_) {}

    return {
        ok: true,
        trace: Array.isArray(collected.trace) ? collected.trace : [],
        strings: Array.isArray(collected.strings) ? collected.strings : [],
        urls: Array.isArray(collected.urls) ? collected.urls : [],
        runtimeError
    };
}

if (!isMainThread && parentPort) {
    try {
        const code = workerData && typeof workerData.code === 'string' ? workerData.code : '';
        const timeoutMs = workerData && typeof workerData.timeoutMs === 'number' ? workerData.timeoutMs : 1400;
        const result = runDetonationInVm(code, timeoutMs);
        parentPort.postMessage(result);
    } catch (err) {
        parentPort.postMessage({
            ok: false,
            trace: [],
            strings: [],
            urls: [],
            runtimeError: err && err.message ? err.message : String(err)
        });
    }
}

module.exports = {
    runDetonationInVm
};
