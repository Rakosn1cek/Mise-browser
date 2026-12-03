const { parentPort, workerData } = require('node:worker_threads');
const { URL } = require('node:url');
const { Buffer } = require('node:buffer');

const MAX_FILTER_LIST_BYTES = 20 * 1024 * 1024;
const MAX_FILTER_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 30000;

function createTimeoutOptions(extra = {}) {
    return (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
        ? { ...extra, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
        : { ...extra };
}

async function fetchOptionalList(url, { fetchFn = globalThis.fetch, isLocalOrPrivateHost } = {}) {
    let currentUrl = url;
    for (let hop = 0; hop <= MAX_FILTER_REDIRECTS; hop++) {
        let parsed;
        try {
            parsed = new URL(currentUrl);
        } catch (_) {
            throw new Error(`Invalid filter list URL: ${currentUrl}`);
        }
        if (parsed.protocol !== 'https:' || (typeof isLocalOrPrivateHost === 'function' && isLocalOrPrivateHost(parsed.hostname))) {
            throw new Error(`Blocked insecure or private filter list URL: ${currentUrl}`);
        }

        const res = await fetchFn(currentUrl, createTimeoutOptions({ redirect: 'manual' }));
        if (!res) {
            throw new Error(`No response fetching ${currentUrl}`);
        }
        if (res.status >= 300 && res.status < 400) {
            const loc = res.headers?.get?.('location');
            if (!loc || hop >= MAX_FILTER_REDIRECTS) {
                throw new Error(`Too many redirects fetching ${url}`);
            }
            currentUrl = new URL(loc, currentUrl).href;
            continue;
        }
        if (!res.ok) {
            throw new Error(`HTTP ${res.status || 'unknown'} fetching ${currentUrl}`);
        }
        const contentLength = Number(res.headers?.get?.('content-length'));
        if (Number.isFinite(contentLength) && contentLength > MAX_FILTER_LIST_BYTES) {
            throw new Error(`Filter list exceeds maximum size (${contentLength} bytes)`);
        }
        if (res.body && typeof res.body.getReader === 'function') {
            const reader = res.body.getReader();
            const chunks = [];
            let total = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
                    total += chunk.byteLength;
                    if (total > MAX_FILTER_LIST_BYTES) {
                        await reader.cancel().catch(() => {});
                        throw new Error('Filter list exceeded maximum allowed size');
                    }
                    chunks.push(chunk);
                }
            } finally {
                if (typeof reader.releaseLock === 'function') {
                    try { reader.releaseLock(); } catch (_) {}
                }
            }
            return Buffer.concat(chunks, total).toString('utf8');
        }
        const text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > MAX_FILTER_LIST_BYTES) {
            throw new Error('Filter list exceeded maximum allowed size');
        }
        return text;
    }
    throw new Error(`Too many redirects fetching ${url}`);
}

async function fetchWorkerLists({
    coreUrls = [],
    optionalUrls = [],
    fetchFn = globalThis.fetch,
    fetchLists,
    fetchResources,
    isLocalOrPrivateHost
}) {
    const safeCoreFetch = async (url, opts) => {
        const res = await fetchFn(url, createTimeoutOptions(opts || {}));
        if (!res || !res.ok) {
            throw new Error(`HTTP ${res?.status || 'unknown'} fetching ${url}`);
        }
        return res;
    };

    if (!Array.isArray(optionalUrls) || optionalUrls.length === 0) {
        const [lists, resources] = await Promise.all([
            fetchLists(safeCoreFetch, coreUrls),
            fetchResources(safeCoreFetch)
        ]);
        return { lists, resources };
    }

    const [coreResult, resources, optionalSettled] = await Promise.all([
        coreUrls.length > 0 ? fetchLists(safeCoreFetch, coreUrls).catch(err => {
            console.warn('Core adblocker list fetch failed:', err && err.message ? err.message : err);
            return [];
        }) : Promise.resolve([]),
        fetchResources(safeCoreFetch),
        Promise.allSettled(optionalUrls.map(u => fetchOptionalList(u, { fetchFn, isLocalOrPrivateHost })))
    ]);

    const lists = Array.isArray(coreResult) ? [...coreResult] : [];
    optionalSettled.forEach((outcome, idx) => {
        if (outcome.status === 'fulfilled' && typeof outcome.value === 'string') {
            lists.push(outcome.value);
        } else if (outcome.status === 'rejected') {
            const reason = outcome.reason && outcome.reason.message ? outcome.reason.message : String(outcome.reason || 'fetch failed');
            console.warn(`Failed to fetch optional filter list (${optionalUrls[idx]}): ${reason}`);
        }
    });

    if (lists.length === 0) {
        throw new Error('Failed to fetch any adblocker filter lists');
    }

    return { lists, resources };
}

function compileSerializedEngine(FiltersEngine, lists, resources, parseOptions = null) {
    const options = {
        enableMutationObserver: false,
        ...(parseOptions && typeof parseOptions === 'object' ? parseOptions : {})
    };
    const engine = FiltersEngine.parse(lists.join('\n'), options);
    if (resources !== undefined) {
        engine.updateResources(resources, String(resources.length));
    }
    return engine.serialize();
}

async function runWorker() {
    const { FiltersEngine, fetchLists, fetchResources } = require(workerData.engineModulePath);

    let lists = workerData.lists;
    let resources = workerData.resources;

    if (!Array.isArray(lists)) {
        const { isLocalOrPrivateHost } = require(workerData.urlUtilsPath);
        const fetched = await fetchWorkerLists({
            coreUrls: workerData.coreUrls || [],
            optionalUrls: workerData.optionalUrls || [],
            fetchFn: globalThis.fetch,
            fetchLists,
            fetchResources,
            isLocalOrPrivateHost
        });
        lists = fetched.lists;
        resources = fetched.resources;
    }

    const bytes = compileSerializedEngine(FiltersEngine, lists, resources, workerData.parseOptions);
    parentPort.postMessage(bytes, [bytes.buffer]);
    parentPort.close();
}

if (parentPort) {
    runWorker().catch(err => {
        setImmediate(() => {
            throw err;
        });
    });
}

module.exports = {
    MAX_FILTER_LIST_BYTES,
    MAX_FILTER_REDIRECTS,
    fetchOptionalList,
    fetchWorkerLists,
    compileSerializedEngine
};
