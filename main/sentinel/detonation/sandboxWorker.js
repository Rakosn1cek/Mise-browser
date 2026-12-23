// main/sentinel/detonation/sandboxWorker.js
// Disposable worker_threads host running zero-execution bounded AST evaluation (Gate G6)

'use strict';

const { isMainThread, parentPort, workerData } = require('node:worker_threads');
const { evaluateInAstSandbox } = require('./astEvaluator');

if (!isMainThread && parentPort) {
    try {
        const code = workerData && typeof workerData.code === 'string' ? workerData.code : '';
        const timeoutMs = workerData && typeof workerData.timeoutMs === 'number' ? workerData.timeoutMs : 1400;
        const result = evaluateInAstSandbox(code, timeoutMs);
        parentPort.postMessage(result);
    } catch (err) {
        parentPort.postMessage({
            ok: false,
            trace: [],
            strings: [],
            urls: [],
            runtimeError: err && err.message ? err.message : String(err),
            limitHit: null
        });
    }
}

module.exports = {
    evaluateInAstSandbox
};
