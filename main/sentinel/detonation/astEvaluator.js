// main/sentinel/detonation/astEvaluator.js
// Zero-execution bounded ESTree AST evaluator for Mise Sentinel dynamic inspection

'use strict';

const acorn = require('acorn');
const {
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
} = require('./builtins');

function parseProgram(source) {
    const baseOpts = {
        ecmaVersion: 'latest',
        allowHashBang: true,
        allowReturnOutsideFunction: true
    };
    try {
        return acorn.parse(source, { ...baseOpts, sourceType: 'script' });
    } catch (_) {
        return acorn.parse(source, { ...baseOpts, sourceType: 'module' });
    }
}

function isHtmlTagBoundary(ch) {
    return ch === '>' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function extractInlineScripts(source) {
    const raw = String(source || '');
    // ASCII-only lowercasing preserves 1-to-1 UTF-16 string indices.
    const lower = raw.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
    if (lower.indexOf('<script') === -1) return [raw];

    const scripts = [];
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

        const body = raw.slice(openEnd + 1, closeTagStart).trim();
        if (body) scripts.push(body);
        pos = closeTagEnd + 1;
    }

    return scripts.length > 0 ? scripts : [raw];
}

class Env {
    constructor(parent = null, vars = new Map(), isFunctionScope = false) {
        this.parent = parent;
        this.vars = vars;
        this.isFunctionScope = isFunctionScope;
    }

    get(name) {
        if (this.vars.has(name)) return this.vars.get(name);
        if (this.parent) return this.parent.get(name);
        return undefined;
    }

    set(name, value) {
        if (this.vars.has(name)) {
            this.vars.set(name, value);
            return value;
        }
        if (this.parent) return this.parent.set(name, value);
        this.vars.set(name, value);
        return value;
    }

    declareVar(name, value, overwrite = true) {
        let target = this;
        while (target.parent && !target.isFunctionScope) {
            target = target.parent;
        }
        if (overwrite || !target.vars.has(name)) {
            target.vars.set(name, value);
        }
    }

    declareLexical(name, value) {
        this.vars.set(name, value);
    }
}

class SynthThrownError extends Error {
    constructor(thrownValue) {
        super(toDisplayString(thrownValue));
        this.name = 'SynthThrownError';
        this.thrownValue = thrownValue;
    }
}

function isSignal(val) {
    return Boolean(val && typeof val === 'object' && val.__signal);
}

function evaluateInAstSandbox(code, timeoutMs = 1400) {
    const clampedTimeout = Math.max(50, Math.min(1400, Number(timeoutMs) || 1400));
    const deadlineMs = Date.now() + clampedTimeout;
    const recorder = createRecorder();
    const budget = createBudget();

    let steps = 0;
    let callDepth = 0;
    let evalDepth = 0;
    let runtimeError = null;
    let limitHit = null;

    function step() {
        steps += 1;
        if (steps > LIMITS.MAX_STEPS || Date.now() > deadlineMs) {
            throw new DetonationLimitError('TIMEOUT', `AST sandbox step or time limit exceeded (${clampedTimeout} ms).`);
        }
    }

    function callSynth(callee, thisArg, args) {
        if (!isSynthCallable(callee)) {
            throw new SynthThrownError('TypeError: target is not a function');
        }
        if (callDepth >= LIMITS.MAX_CALL_DEPTH) {
            throw new DetonationLimitError('TIMEOUT', 'AST sandbox call stack depth exceeded.');
        }
        callDepth += 1;
        try {
            if (isSynthNative(callee)) {
                return callee.fn(thisArg, args);
            }
            const fnNode = callee.node;
            const fnEnv = new Env(callee.closure, new Map(), true);
            if (fnNode.type !== 'ArrowFunctionExpression') {
                fnEnv.declareLexical('this', thisArg === undefined ? globalObj : thisArg);
                fnEnv.declareLexical('arguments', makeArray(args));
            }
            if (fnNode.id && fnNode.id.name && fnNode.type === 'FunctionExpression') {
                fnEnv.declareLexical(fnNode.id.name, callee);
            }
            bindParams(fnNode.params, args, fnEnv);
            if (fnNode.body.type !== 'BlockStatement') {
                return evalExpr(fnNode.body, fnEnv);
            }
            hoistBlock(fnNode.body.body, fnEnv, true);
            const sig = evalStatements(fnNode.body.body, fnEnv);
            if (isSignal(sig) && sig.__signal === 'return') {
                return sig.value;
            }
            return undefined;
        } finally {
            callDepth -= 1;
        }
    }

    function evalCode(snippet) {
        if (evalDepth >= LIMITS.MAX_EVAL_DEPTH) return undefined;
        evalDepth += 1;
        try {
            const ast = parseProgram(String(snippet || ''));
            hoistBlock(ast.body, rootEnv, true);
            const sig = evalStatements(ast.body, rootEnv);
            if (isSignal(sig) && sig.__signal === 'return') return sig.value;
            return sig;
        } catch (err) {
            if (err instanceof DetonationLimitError) throw err;
            return undefined;
        } finally {
            evalDepth -= 1;
        }
    }

    const { globalVars, globalObj } = createGlobalEnv({
        recorder,
        budget,
        evalCode,
        callSynth
    });
    const rootEnv = new Env(null, globalVars, true);

    function toKey(k) {
        return typeof k === 'string' ? k : toDisplayString(k);
    }

    function getMember(obj, key) {
        if (obj === null || obj === undefined) {
            throw new SynthThrownError(`TypeError: Cannot read properties of ${String(obj)}`);
        }
        const prop = toKey(key);
        if (typeof obj === 'string') {
            if (prop === 'length') return obj.length;
            const idx = Number(prop);
            if (Number.isInteger(idx) && idx >= 0 && idx < obj.length && String(idx) === prop) {
                return obj[idx];
            }
            return getStringMethod(obj, prop, budget);
        }
        if (isSynthArray(obj)) {
            if (prop === 'length') return obj.items.length;
            const idx = Number(prop);
            if (Number.isInteger(idx) && idx >= 0 && String(idx) === prop) {
                return obj.items[idx];
            }
            if (obj.props.has(prop)) return obj.props.get(prop);
            return getArrayMethod(obj, prop, budget, callSynth);
        }
        if (isSynthCallable(obj)) {
            if (prop === 'call') {
                return makeNative('call', (_, args) => callSynth(obj, args[0], args.slice(1)));
            }
            if (prop === 'apply') {
                return makeNative('apply', (_, args) => {
                    const argArr = isSynthArray(args[1]) ? args[1].items : [];
                    return callSynth(obj, args[0], argArr);
                });
            }
            if (prop === 'bind') {
                return makeNative('bind', (_, args) => {
                    const boundThis = args[0];
                    const boundArgs = args.slice(1);
                    return makeNative(obj.name || 'bound', (__, callArgs) => callSynth(obj, boundThis, [...boundArgs, ...callArgs]));
                });
            }
            return obj.props.get(prop);
        }
        if (isSynthObject(obj) || (obj && obj.__kind === 'regexp')) {
            return obj.props.get(prop);
        }
        return undefined;
    }

    function setMember(obj, key, val) {
        if (obj === null || obj === undefined) return val;
        const prop = toKey(key);
        if (isSynthArray(obj)) {
            const idx = Number(prop);
            if (Number.isInteger(idx) && idx >= 0 && String(idx) === prop) {
                budget.checkArrayLen(idx + 1);
                obj.items[idx] = val;
                return val;
            }
            obj.props.set(prop, val);
            return val;
        }
        if (isSynthObject(obj) || isSynthCallable(obj) || (obj && obj.__kind === 'regexp')) {
            obj.props.set(prop, val);
        }
        return val;
    }

    function bindPattern(pattern, value, env, mode) {
        if (!pattern) return;
        const assignVal = (name, val) => {
            if (mode === 'var') env.declareVar(name, val, true);
            else if (mode === 'lex') env.declareLexical(name, val);
            else env.set(name, val);
        };

        switch (pattern.type) {
            case 'Identifier':
                assignVal(pattern.name, value);
                break;
            case 'AssignmentPattern':
                bindPattern(pattern.left, value === undefined ? evalExpr(pattern.right, env) : value, env, mode);
                break;
            case 'ArrayPattern': {
                const items = isSynthArray(value) ? value.items : [];
                for (let i = 0; i < pattern.elements.length; i += 1) {
                    const elem = pattern.elements[i];
                    if (!elem) continue;
                    if (elem.type === 'RestElement') {
                        bindPattern(elem.argument, makeArray(items.slice(i)), env, mode);
                        break;
                    }
                    bindPattern(elem, items[i], env, mode);
                }
                break;
            }
            case 'ObjectPattern': {
                for (let i = 0; i < pattern.properties.length; i += 1) {
                    const p = pattern.properties[i];
                    if (p.type === 'Property') {
                        const k = p.computed ? evalExpr(p.key, env) : (p.key.name || p.key.value);
                        const v = value != null ? getMember(value, k) : undefined;
                        bindPattern(p.value, v, env, mode);
                    }
                }
                break;
            }
            default:
                break;
        }
    }

    function bindParams(params, args, env) {
        for (let i = 0; i < params.length; i += 1) {
            const p = params[i];
            if (p.type === 'RestElement') {
                bindPattern(p.argument, makeArray(args.slice(i)), env, 'lex');
                break;
            }
            bindPattern(p, args[i], env, 'lex');
        }
    }

    function hoistVars(node, env) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
            return;
        }
        if (node.type === 'VariableDeclaration' && node.kind === 'var') {
            for (let i = 0; i < node.declarations.length; i += 1) {
                const id = node.declarations[i].id;
                if (id && id.type === 'Identifier') env.declareVar(id.name, undefined, false);
            }
            return;
        }
        if (Array.isArray(node.body)) {
            for (let i = 0; i < node.body.length; i += 1) hoistVars(node.body[i], env);
        } else if (node.body) {
            hoistVars(node.body, env);
        }
        if (node.consequent) hoistVars(node.consequent, env);
        if (node.alternate) hoistVars(node.alternate, env);
        if (node.init) hoistVars(node.init, env);
        if (node.block) hoistVars(node.block, env);
        if (node.handler && node.handler.body) hoistVars(node.handler.body, env);
        if (node.finalizer) hoistVars(node.finalizer, env);
    }

    function hoistBlock(stmts, env, isFunctionBody) {
        if (!Array.isArray(stmts)) return;
        for (let i = 0; i < stmts.length; i += 1) {
            const st = stmts[i];
            if (!st) continue;
            if (st.type === 'FunctionDeclaration' && st.id) {
                const fnVal = {
                    __kind: 'function',
                    node: st,
                    closure: env,
                    name: st.id.name,
                    props: new Map()
                };
                if (isFunctionBody) env.declareVar(st.id.name, fnVal, true);
                else env.declareLexical(st.id.name, fnVal);
            } else if (isFunctionBody) {
                hoistVars(st, env);
            }
        }
    }

    function evalArgs(argNodes, env) {
        const out = [];
        for (let i = 0; i < argNodes.length; i += 1) {
            const arg = argNodes[i];
            if (arg.type === 'SpreadElement') {
                const spreadVal = evalExpr(arg.argument, env);
                if (isSynthArray(spreadVal)) out.push(...spreadVal.items);
                else if (typeof spreadVal === 'string') out.push(...Array.from(spreadVal));
            } else {
                out.push(evalExpr(arg, env));
            }
        }
        return out;
    }

    function evalAssignTarget(left, rhsFn, env) {
        if (left.type === 'Identifier') {
            const cur = env.get(left.name);
            const next = rhsFn(cur);
            env.set(left.name, next);
            return next;
        }
        if (left.type === 'MemberExpression') {
            const obj = evalExpr(left.object, env);
            const key = left.computed ? evalExpr(left.property, env) : left.property.name;
            const cur = getMember(obj, key);
            const next = rhsFn(cur);
            setMember(obj, key, next);
            return next;
        }
        const next = rhsFn(undefined);
        bindPattern(left, next, env, 'assign');
        return next;
    }

    function applyBinary(op, l, r) {
        switch (op) {
            case '+': {
                if (typeof l === 'string' || typeof r === 'string') {
                    const res = toDisplayString(l) + toDisplayString(r);
                    return budget.checkString(res);
                }
                return l + r;
            }
            case '-': return l - r;
            case '*': return l * r;
            case '/': return l / r;
            case '%': return l % r;
            case '**': return l ** r;
            case '<<': return l << r;
            case '>>': return l >> r;
            case '>>>': return l >>> r;
            case '&': return l & r;
            case '|': return l | r;
            case '^': return l ^ r;
            case '==': return l == r; // eslint-disable-line eqeqeq
            case '!=': return l != r; // eslint-disable-line eqeqeq
            case '===': return l === r;
            case '!==': return l !== r;
            case '<': return l < r;
            case '<=': return l <= r;
            case '>': return l > r;
            case '>=': return l >= r;
            case 'in': {
                const k = toKey(l);
                if (isSynthObject(r)) return r.props.has(k);
                if (isSynthArray(r)) {
                    const idx = Number(k);
                    return (Number.isInteger(idx) && idx >= 0 && idx < r.items.length) || r.props.has(k);
                }
                return false;
            }
            case 'instanceof': return false;
            default: return undefined;
        }
    }

    function evalExpr(node, env) {
        step();
        if (!node) return undefined;

        switch (node.type) {
            case 'Literal':
                if (node.regex) {
                    return { __kind: 'regexp', pattern: node.regex.pattern, flags: node.regex.flags, props: new Map() };
                }
                return node.value;

            case 'Identifier':
                return env.get(node.name);

            case 'ThisExpression':
                return env.get('this') || globalObj;

            case 'TemplateLiteral': {
                let out = '';
                for (let i = 0; i < node.quasis.length; i += 1) {
                    out += node.quasis[i].value && node.quasis[i].value.cooked != null
                        ? node.quasis[i].value.cooked
                        : '';
                    if (i < node.expressions.length) {
                        out += toDisplayString(evalExpr(node.expressions[i], env));
                    }
                }
                return budget.checkString(out);
            }

            case 'ArrayExpression': {
                budget.checkArrayLen(node.elements.length);
                const items = [];
                for (let i = 0; i < node.elements.length; i += 1) {
                    const elem = node.elements[i];
                    if (!elem) {
                        items.push(undefined);
                    } else if (elem.type === 'SpreadElement') {
                        const s = evalExpr(elem.argument, env);
                        if (isSynthArray(s)) items.push(...s.items);
                    } else {
                        items.push(evalExpr(elem, env));
                    }
                }
                budget.checkArrayLen(items.length);
                budget.allocBytes(items.length * 8);
                return makeArray(items);
            }

            case 'ObjectExpression': {
                const obj = makeObject();
                for (let i = 0; i < node.properties.length; i += 1) {
                    const p = node.properties[i];
                    if (p.type === 'SpreadElement') {
                        const s = evalExpr(p.argument, env);
                        if (isSynthObject(s)) {
                            for (const [k, v] of s.props.entries()) obj.props.set(k, v);
                        }
                    } else if (p.type === 'Property') {
                        const key = p.computed ? toKey(evalExpr(p.key, env)) : (p.key.name || String(p.key.value));
                        obj.props.set(key, evalExpr(p.value, env));
                    }
                }
                return obj;
            }

            case 'FunctionExpression':
            case 'ArrowFunctionExpression':
                return {
                    __kind: 'function',
                    node,
                    closure: env,
                    name: node.id ? node.id.name : 'anonymous',
                    props: new Map()
                };

            case 'UnaryExpression': {
                if (node.operator === 'typeof') {
                    if (node.argument.type === 'Identifier') {
                        const v = env.get(node.argument.name);
                        if (v === undefined) return 'undefined';
                        if (isSynthCallable(v)) return 'function';
                        if (isSynthObject(v) || isSynthArray(v)) return 'object';
                        return typeof v;
                    }
                    const v = evalExpr(node.argument, env);
                    if (isSynthCallable(v)) return 'function';
                    if (isSynthObject(v) || isSynthArray(v)) return 'object';
                    return typeof v;
                }
                if (node.operator === 'delete') {
                    if (node.argument.type === 'MemberExpression') {
                        const obj = evalExpr(node.argument.object, env);
                        const k = node.argument.computed ? toKey(evalExpr(node.argument.property, env)) : node.argument.property.name;
                        if (isSynthObject(obj)) return obj.props.delete(k);
                    }
                    return true;
                }
                const arg = evalExpr(node.argument, env);
                switch (node.operator) {
                    case '!': return !arg;
                    case '+': return +arg;
                    case '-': return -arg;
                    case '~': return ~arg;
                    case 'void': return undefined;
                    default: return undefined;
                }
            }

            case 'BinaryExpression': {
                const l = evalExpr(node.left, env);
                const r = evalExpr(node.right, env);
                return applyBinary(node.operator, l, r);
            }

            case 'LogicalExpression': {
                const l = evalExpr(node.left, env);
                if (node.operator === '&&') return l ? evalExpr(node.right, env) : l;
                if (node.operator === '||') return l ? l : evalExpr(node.right, env);
                if (node.operator === '??') return (l !== null && l !== undefined) ? l : evalExpr(node.right, env);
                return undefined;
            }

            case 'ConditionalExpression':
                return evalExpr(node.test, env) ? evalExpr(node.consequent, env) : evalExpr(node.alternate, env);

            case 'SequenceExpression': {
                let last;
                for (let i = 0; i < node.expressions.length; i += 1) {
                    last = evalExpr(node.expressions[i], env);
                }
                return last;
            }

            case 'AssignmentExpression': {
                const op = node.operator;
                if (op === '=') {
                    const val = evalExpr(node.right, env);
                    return evalAssignTarget(node.left, () => val, env);
                }
                const binOp = op.slice(0, -1);
                return evalAssignTarget(node.left, (cur) => applyBinary(binOp, cur, evalExpr(node.right, env)), env);
            }

            case 'UpdateExpression': {
                const delta = node.operator === '++' ? 1 : -1;
                let prevVal = 0;
                const nextVal = evalAssignTarget(node.argument, (cur) => {
                    prevVal = Number(cur);
                    return prevVal + delta;
                }, env);
                return node.prefix ? nextVal : prevVal;
            }

            case 'MemberExpression': {
                const obj = evalExpr(node.object, env);
                if (node.optional && (obj === null || obj === undefined)) return undefined;
                const key = node.computed ? evalExpr(node.property, env) : node.property.name;
                return getMember(obj, key);
            }

            case 'ChainExpression':
                return evalExpr(node.expression, env);

            case 'CallExpression': {
                let thisArg;
                let callee;
                if (node.callee.type === 'MemberExpression') {
                    thisArg = evalExpr(node.callee.object, env);
                    if (node.optional && (thisArg === null || thisArg === undefined)) return undefined;
                    const key = node.callee.computed ? evalExpr(node.callee.property, env) : node.callee.property.name;
                    callee = getMember(thisArg, key);
                } else {
                    callee = evalExpr(node.callee, env);
                }
                if (node.optional && (callee === null || callee === undefined)) return undefined;
                const args = evalArgs(node.arguments, env);
                return callSynth(callee, thisArg, args);
            }

            case 'NewExpression': {
                const callee = evalExpr(node.callee, env);
                const args = evalArgs(node.arguments, env);
                if (isSynthNative(callee)) {
                    return callee.fn(undefined, args);
                }
                if (isSynthFunction(callee)) {
                    const instance = makeObject();
                    const ret = callSynth(callee, instance, args);
                    return isSynthObject(ret) ? ret : instance;
                }
                throw new SynthThrownError('TypeError: constructor is not a function');
            }

            default:
                return undefined;
        }
    }

    function evalStatements(stmts, env) {
        let lastVal;
        for (let i = 0; i < stmts.length; i += 1) {
            const res = evalStmt(stmts[i], env);
            if (isSignal(res)) return res;
            lastVal = res;
        }
        return lastVal;
    }

    function evalStmt(node, env) {
        step();
        if (!node) return undefined;

        switch (node.type) {
            case 'EmptyStatement':
                return undefined;

            case 'ExpressionStatement':
                return evalExpr(node.expression, env);

            case 'BlockStatement': {
                const blockEnv = new Env(env, new Map(), false);
                hoistBlock(node.body, blockEnv, false);
                return evalStatements(node.body, blockEnv);
            }

            case 'VariableDeclaration': {
                const mode = node.kind === 'var' ? 'var' : 'lex';
                for (let i = 0; i < node.declarations.length; i += 1) {
                    const d = node.declarations[i];
                    const val = d.init ? evalExpr(d.init, env) : undefined;
                    bindPattern(d.id, val, env, mode);
                }
                return undefined;
            }

            case 'FunctionDeclaration':
                return undefined;

            case 'IfStatement':
                if (evalExpr(node.test, env)) return evalStmt(node.consequent, env);
                if (node.alternate) return evalStmt(node.alternate, env);
                return undefined;

            case 'SwitchStatement': {
                const disc = evalExpr(node.discriminant, env);
                let matched = false;
                let defaultIdx = -1;
                for (let i = 0; i < node.cases.length; i += 1) {
                    const c = node.cases[i];
                    if (!c.test) {
                        defaultIdx = i;
                        continue;
                    }
                    if (!matched && evalExpr(c.test, env) === disc) matched = true;
                    if (matched) {
                        const sig = evalStatements(c.consequent, env);
                        if (isSignal(sig)) {
                            if (sig.__signal === 'break' && !sig.label) return undefined;
                            return sig;
                        }
                    }
                }
                if (!matched && defaultIdx >= 0) {
                    for (let i = defaultIdx; i < node.cases.length; i += 1) {
                        const sig = evalStatements(node.cases[i].consequent, env);
                        if (isSignal(sig)) {
                            if (sig.__signal === 'break' && !sig.label) return undefined;
                            return sig;
                        }
                    }
                }
                return undefined;
            }

            case 'ForStatement': {
                const loopEnv = new Env(env, new Map(), false);
                if (node.init) {
                    if (node.init.type === 'VariableDeclaration') evalStmt(node.init, loopEnv);
                    else evalExpr(node.init, loopEnv);
                }
                while (!node.test || evalExpr(node.test, loopEnv)) {
                    const sig = evalStmt(node.body, loopEnv);
                    if (isSignal(sig)) {
                        if (sig.__signal === 'break' && !sig.label) break;
                        if (sig.__signal === 'return' || (sig.__signal === 'break' && sig.label)) return sig;
                        if (sig.__signal === 'continue' && sig.label) return sig;
                    }
                    if (node.update) evalExpr(node.update, loopEnv);
                }
                return undefined;
            }

            case 'ForInStatement': {
                const right = evalExpr(node.right, env);
                let keys = [];
                if (isSynthObject(right)) keys = Array.from(right.props.keys());
                else if (isSynthArray(right)) keys = right.items.map((_, idx) => String(idx));
                for (let i = 0; i < keys.length; i += 1) {
                    const iterEnv = new Env(env, new Map(), false);
                    if (node.left.type === 'VariableDeclaration') {
                        bindPattern(node.left.declarations[0].id, keys[i], iterEnv, node.left.kind === 'var' ? 'var' : 'lex');
                    } else {
                        bindPattern(node.left, keys[i], iterEnv, 'assign');
                    }
                    const sig = evalStmt(node.body, iterEnv);
                    if (isSignal(sig)) {
                        if (sig.__signal === 'break' && !sig.label) break;
                        if (sig.__signal === 'return' || (sig.__signal === 'break' && sig.label)) return sig;
                    }
                }
                return undefined;
            }

            case 'ForOfStatement': {
                const right = evalExpr(node.right, env);
                let items = [];
                if (isSynthArray(right)) items = right.items;
                else if (typeof right === 'string') items = Array.from(right);
                for (let i = 0; i < items.length; i += 1) {
                    const iterEnv = new Env(env, new Map(), false);
                    if (node.left.type === 'VariableDeclaration') {
                        bindPattern(node.left.declarations[0].id, items[i], iterEnv, node.left.kind === 'var' ? 'var' : 'lex');
                    } else {
                        bindPattern(node.left, items[i], iterEnv, 'assign');
                    }
                    const sig = evalStmt(node.body, iterEnv);
                    if (isSignal(sig)) {
                        if (sig.__signal === 'break' && !sig.label) break;
                        if (sig.__signal === 'return' || (sig.__signal === 'break' && sig.label)) return sig;
                    }
                }
                return undefined;
            }

            case 'WhileStatement': {
                while (evalExpr(node.test, env)) {
                    const sig = evalStmt(node.body, env);
                    if (isSignal(sig)) {
                        if (sig.__signal === 'break' && !sig.label) break;
                        if (sig.__signal === 'return' || (sig.__signal === 'break' && sig.label)) return sig;
                    }
                }
                return undefined;
            }

            case 'DoWhileStatement': {
                do {
                    const sig = evalStmt(node.body, env);
                    if (isSignal(sig)) {
                        if (sig.__signal === 'break' && !sig.label) break;
                        if (sig.__signal === 'return' || (sig.__signal === 'break' && sig.label)) return sig;
                    }
                } while (evalExpr(node.test, env));
                return undefined;
            }

            case 'ReturnStatement':
                return { __signal: 'return', value: node.argument ? evalExpr(node.argument, env) : undefined };

            case 'BreakStatement':
                return { __signal: 'break', label: node.label ? node.label.name : null };

            case 'ContinueStatement':
                return { __signal: 'continue', label: node.label ? node.label.name : null };

            case 'LabeledStatement': {
                const sig = evalStmt(node.body, env);
                if (isSignal(sig) && sig.label === node.label.name && sig.__signal === 'break') {
                    return undefined;
                }
                return sig;
            }

            case 'ThrowStatement':
                throw new SynthThrownError(evalExpr(node.argument, env));

            case 'TryStatement': {
                let pendingReturn;
                try {
                    const sig = evalStmt(node.block, env);
                    if (isSignal(sig)) pendingReturn = sig;
                } catch (err) {
                    if (err instanceof DetonationLimitError) throw err;
                    if (node.handler) {
                        const catchEnv = new Env(env, new Map(), false);
                        if (node.handler.param) {
                            const errVal = err instanceof SynthThrownError
                                ? err.thrownValue
                                : makeObject([['name', 'Error'], ['message', err && err.message ? err.message : String(err)]]);
                            bindPattern(node.handler.param, errVal, catchEnv, 'lex');
                        }
                        const sig = evalStmt(node.handler.body, catchEnv);
                        if (isSignal(sig)) pendingReturn = sig;
                    } else if (!node.finalizer) {
                        throw err;
                    }
                } finally {
                    if (node.finalizer) {
                        evalStmt(node.finalizer, env);
                    }
                }
                return pendingReturn;
            }

            default:
                return undefined;
        }
    }

    try {
        const chunks = extractInlineScripts(code);
        for (let i = 0; i < chunks.length; i += 1) {
            const ast = parseProgram(chunks[i]);
            hoistBlock(ast.body, rootEnv, true);
            evalStatements(ast.body, rootEnv);
        }
    } catch (err) {
        if (err instanceof DetonationLimitError) {
            limitHit = err.limitType;
            runtimeError = err.message;
        } else {
            runtimeError = err && err.message ? err.message : String(err);
        }
    }

    return {
        ok: true,
        trace: recorder.trace,
        strings: recorder.strings,
        urls: recorder.urls,
        runtimeError,
        limitHit
    };
}

module.exports = {
    evaluateInAstSandbox,
    extractInlineScripts
};
