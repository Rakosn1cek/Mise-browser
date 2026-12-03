const path = require('node:path');
const { URL } = require('node:url');
const { Buffer } = require('node:buffer');
const { Worker } = require('node:worker_threads');
const { isLocalOrPrivateHost } = require('./main/urlUtils');

const MAX_FILTER_LIST_BYTES = 20 * 1024 * 1024;
const MAX_FILTER_REDIRECTS = 3;
const {
    ElectronBlocker,
    adsLists,
    adsAndTrackingLists,
    fetchLists,
    fetchResources
} = require('@ghostery/adblocker-electron');

const TRACKING_LIST_URLS = [
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/easylist/easyprivacy.txt',
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/privacy.txt'
];

const ANNOYANCE_LIST_URLS = [
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/easylist/easylist-cookie.txt',
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/annoyances-others.txt',
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/annoyances-cookies.txt'
];

const SOCIAL_LIST_URLS = [
    'https://easylist-downloads.adblockplus.org/fanboy-social.txt'
];

function resolveListUrls(filterLists) {
    if (!filterLists) {
        return adsAndTrackingLists;
    }
    const isDefaultPreset = filterLists.easylist !== false &&
        filterLists.easyprivacy !== false &&
        !filterLists.annoyances &&
        !filterLists.social &&
        (!filterLists.custom_urls || filterLists.custom_urls.length === 0);

    if (isDefaultPreset) {
        return adsAndTrackingLists;
    }

    const urls = new Set();
    if (filterLists.easylist !== false && Array.isArray(adsLists)) {
        adsLists.forEach(u => urls.add(u));
    }
    if (filterLists.easyprivacy !== false) {
        TRACKING_LIST_URLS.forEach(u => urls.add(u));
    }
    if (filterLists.annoyances === true) {
        ANNOYANCE_LIST_URLS.forEach(u => urls.add(u));
    }
    if (filterLists.social === true) {
        SOCIAL_LIST_URLS.forEach(u => urls.add(u));
    }
    if (Array.isArray(filterLists.custom_urls)) {
        filterLists.custom_urls.forEach(u => {
            if (typeof u === 'string' && u.startsWith('https://')) {
                urls.add(u.trim());
            }
        });
    }
    return urls.size > 0 ? Array.from(urls) : adsAndTrackingLists;
}

function partitionListUrls(filterLists) {
    if (!filterLists) {
        return { coreUrls: adsAndTrackingLists, optionalUrls: [] };
    }
    const isDefaultPreset = filterLists.easylist !== false &&
        filterLists.easyprivacy !== false &&
        !filterLists.annoyances &&
        !filterLists.social &&
        (!filterLists.custom_urls || filterLists.custom_urls.length === 0);

    if (isDefaultPreset) {
        return { coreUrls: adsAndTrackingLists, optionalUrls: [] };
    }

    const coreSet = new Set();
    if (filterLists.easylist !== false && Array.isArray(adsLists)) {
        adsLists.forEach(u => coreSet.add(u));
    }
    if (filterLists.easyprivacy !== false) {
        TRACKING_LIST_URLS.forEach(u => coreSet.add(u));
    }

    const optionalSet = new Set();
    if (filterLists.annoyances === true) {
        ANNOYANCE_LIST_URLS.forEach(u => {
            if (!coreSet.has(u)) optionalSet.add(u);
        });
    }
    if (filterLists.social === true) {
        SOCIAL_LIST_URLS.forEach(u => {
            if (!coreSet.has(u)) optionalSet.add(u);
        });
    }
    if (Array.isArray(filterLists.custom_urls)) {
        filterLists.custom_urls.forEach(u => {
            if (typeof u === 'string' && u.startsWith('https://')) {
                const trimmed = u.trim();
                if (!coreSet.has(trimmed)) optionalSet.add(trimmed);
            }
        });
    }

    if (coreSet.size === 0 && optionalSet.size === 0) {
        return { coreUrls: adsAndTrackingLists, optionalUrls: [] };
    }
    return {
        coreUrls: Array.from(coreSet),
        optionalUrls: Array.from(optionalSet)
    };
}

async function fetchOptionalList(url, fetchFn = fetch) {
    let currentUrl = url;
    for (let hop = 0; hop <= MAX_FILTER_REDIRECTS; hop++) {
        let parsed;
        try {
            parsed = new URL(currentUrl);
        } catch (_) {
            throw new Error(`Invalid filter list URL: ${currentUrl}`);
        }
        if (parsed.protocol !== 'https:' || isLocalOrPrivateHost(parsed.hostname)) {
            throw new Error(`Blocked insecure or private filter list URL: ${currentUrl}`);
        }

        const opts = {
            redirect: 'manual',
            ...((typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
                ? { signal: AbortSignal.timeout(30000) }
                : {})
        };
        const res = await fetchFn(currentUrl, opts);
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

// Compile adblock rule lists inside a worker thread and return serialised engine bytes.
function compileEngine(lists, resources) {
    return new Promise((resolve, reject) => {
        let result;
        let failure;
        const worker = new Worker(path.join(__dirname, 'adblocker-worker.js'), {
            workerData: {
                lists,
                resources,
                engineModulePath: require.resolve('@ghostery/adblocker', {
                    paths: [path.dirname(require.resolve('@ghostery/adblocker-electron'))]
                })
            }
        });
        worker.once('message', value => { result = value; });
        worker.once('error', error => { failure = error; });
        worker.once('exit', code => {
            if (failure) {
                reject(failure);
            } else if (code === 0 && result instanceof Uint8Array) {
                resolve(result);
            } else {
                reject(new Error(`Filter compiler worker exited unexpectedly (code ${code}).`));
            }
        });
    });
}

// Offload CPU-heavy adblock filter compilation to a worker thread.
// Optional and custom lists settle independently so one dead subscription cannot disable blocking.
async function buildAdblocker(filterLists) {
    const { coreUrls, optionalUrls } = partitionListUrls(filterLists);
    const urls = optionalUrls.length === 0 ? coreUrls : coreUrls.concat(optionalUrls);

    if (optionalUrls.length === 0) {
        const [lists, resources] = await Promise.all([
            fetchLists(fetch, coreUrls),
            fetchResources(fetch)
        ]);
        const bytes = await compileEngine(lists, resources);
        return { blocker: ElectronBlocker.deserialize(bytes), cacheBytes: bytes, urls };
    }

    const [coreResult, resources, optionalSettled] = await Promise.all([
        coreUrls.length > 0 ? fetchLists(fetch, coreUrls).catch(err => {
            console.warn('Core adblocker list fetch failed:', err && err.message ? err.message : err);
            return [];
        }) : Promise.resolve([]),
        fetchResources(fetch),
        Promise.allSettled(optionalUrls.map(u => fetchOptionalList(u)))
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

    const bytes = await compileEngine(lists, resources);
    return { blocker: ElectronBlocker.deserialize(bytes), cacheBytes: bytes, urls };
}

buildAdblocker.compileEngine = compileEngine;
buildAdblocker.resolveListUrls = resolveListUrls;
buildAdblocker.partitionListUrls = partitionListUrls;
buildAdblocker.TRACKING_LIST_URLS = TRACKING_LIST_URLS;
buildAdblocker.ANNOYANCE_LIST_URLS = ANNOYANCE_LIST_URLS;
buildAdblocker.SOCIAL_LIST_URLS = SOCIAL_LIST_URLS;

module.exports = buildAdblocker;
