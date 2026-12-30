// engine/workerPool.js
// Lazy worker_threads harness with hard timeout, clean respawn, idle teardown, and LRU cache

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const WORKER_SCRIPT = path.join(__dirname, 'worker.js');

function createWorkerHarness({
    timeoutMs = 2000,
    idleTimeoutMs = 60000,
    maxCacheEntries = 50,
    userFeedDir = ''
} = {}) {
    let worker = null;
    let nextId = 1;
    let idleTimer = null;
    let workerGeneration = 0;

    const pending = new Map();
    const inflightFiles = new Map();
    const reportCache = new Map();

    function clearIdleTimer() {
        if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
    }

    function scheduleIdleTeardown() {
        clearIdleTimer();
        if (!worker || pending.size > 0 || idleTimeoutMs <= 0) return;
        idleTimer = setTimeout(() => {
            if (worker && pending.size === 0) {
                terminateWorker('Idle timeout reached');
            }
        }, idleTimeoutMs);
        if (typeof idleTimer.unref === 'function') {
            idleTimer.unref();
        }
    }

    function terminateWorker(reason = 'Terminated') {
        clearIdleTimer();
        const active = worker;
        worker = null;
        if (!active) return Promise.resolve();

        for (const [id, entry] of pending.entries()) {
            clearTimeout(entry.timer);
            const err = new Error(reason);
            err.code = entry.timedOut ? 'SENTINEL_TIMEOUT' : 'WORKER_TERMINATED';
            entry.reject(err);
            pending.delete(id);
        }
        return active.terminate().catch(() => {});
    }

    function ensureWorker() {
        if (worker) {
            clearIdleTimer();
            return worker;
        }

        const w = new Worker(WORKER_SCRIPT, {
            workerData: userFeedDir ? { userFeedDir } : undefined,
            resourceLimits: {
                maxOldGenerationSizeMb: 64,
                maxYoungGenerationSizeMb: 16
            }
        });
        workerGeneration += 1;
        worker = w;

        w.on('message', (msg) => {
            if (!msg || typeof msg.id !== 'number') return;
            const entry = pending.get(msg.id);
            if (!entry) return;
            pending.delete(msg.id);
            clearTimeout(entry.timer);

            if (msg.ok) {
                entry.resolve(msg.result);
            } else {
                const err = new Error(msg.error || 'Worker scan failed');
                err.code = msg.code || 'SCAN_ERROR';
                entry.reject(err);
            }
            scheduleIdleTeardown();
        });

        w.on('error', (err) => {
            if (worker === w) {
                worker = null;
            }
            for (const [id, entry] of pending.entries()) {
                if (entry.worker !== w) continue;
                clearTimeout(entry.timer);
                entry.reject(err);
                pending.delete(id);
            }
        });

        w.on('exit', () => {
            if (worker === w) {
                worker = null;
                clearIdleTimer();
            }
            for (const [id, entry] of pending.entries()) {
                if (entry.worker !== w) continue;
                clearTimeout(entry.timer);
                const err = new Error('Worker exited unexpectedly');
                err.code = entry.timedOut ? 'SENTINEL_TIMEOUT' : 'WORKER_EXITED';
                entry.reject(err);
                pending.delete(id);
            }
        });

        return w;
    }

    function dispatch(type, payload, customTimeoutMs = timeoutMs) {
        const w = ensureWorker();
        const id = nextId;
        nextId += 1;

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                const entry = pending.get(id);
                if (!entry) return;
                entry.timedOut = true;
                pending.delete(id);
                const err = new Error(`Sentinel scan timed out after ${customTimeoutMs} ms`);
                err.code = 'SENTINEL_TIMEOUT';
                reject(err);
                terminateWorker('Scan timeout');
            }, customTimeoutMs);

            if (typeof timer.unref === 'function') {
                timer.unref();
            }

            pending.set(id, { worker: w, resolve, reject, timer, timedOut: false });
            w.postMessage({ id, type, payload });
        });
    }

    function setCache(key, value) {
        if (maxCacheEntries <= 0) return;
        if (reportCache.has(key)) {
            reportCache.delete(key);
        } else if (reportCache.size >= maxCacheEntries) {
            const oldestKey = reportCache.keys().next().value;
            reportCache.delete(oldestKey);
        }
        reportCache.set(key, value);
    }

    function getCache(key) {
        if (!reportCache.has(key)) return null;
        const val = reportCache.get(key);
        reportCache.delete(key);
        reportCache.set(key, val);
        return val;
    }

    async function scanFile(filePath, opts = {}) {
        const st = await fs.promises.stat(filePath);
        const mutedKey = Array.isArray(opts.mutedRules) ? opts.mutedRules.slice().sort().join(',') : '';
        const cacheKey = `${filePath}:${st.mtimeMs}:${st.size}:${mutedKey}`;

        if (!opts.bypassCache) {
            const cached = getCache(cacheKey);
            if (cached) {
                return { ...cached, cached: true };
            }
        }

        if (inflightFiles.has(cacheKey)) {
            return inflightFiles.get(cacheKey);
        }

        const promise = dispatch('scanFile', { filePath, opts }, opts.timeoutMs || timeoutMs)
            .then((report) => {
                setCache(cacheKey, report);
                return report;
            })
            .finally(() => {
                inflightFiles.delete(cacheKey);
            });

        inflightFiles.set(cacheKey, promise);
        return promise;
    }

    function scanBuffer(buffer, opts = {}) {
        return dispatch('scanBuffer', { buffer, opts }, opts.timeoutMs || timeoutMs);
    }

    function scanText(text, opts = {}) {
        return dispatch('scanText', { text, opts }, opts.timeoutMs || timeoutMs);
    }

    function ping() {
        return dispatch('ping', {}, timeoutMs);
    }

    function _testSleep(ms) {
        return dispatch('_testSleep', { ms }, timeoutMs);
    }

    function isRunning() {
        return worker !== null;
    }

    function getStats() {
        return {
            running: worker !== null,
            workerGeneration,
            pendingCount: pending.size,
            cacheSize: reportCache.size
        };
    }

    function clearCache() {
        reportCache.clear();
    }

    function shutdown() {
        inflightFiles.clear();
        return terminateWorker('Shutdown');
    }

    return {
        scanFile,
        scanBuffer,
        scanText,
        ping,
        _testSleep,
        isRunning,
        getStats,
        clearCache,
        shutdown
    };
}

module.exports = {
    createWorkerHarness
};
