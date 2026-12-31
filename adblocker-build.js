const path = require('node:path');
const { Worker } = require('node:worker_threads');
const {
    ElectronBlocker,
    adsLists,
    adsAndTrackingLists
} = require('@ghostery/adblocker-electron');

const TRACKING_LIST_URLS = [
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/easylist/easyprivacy.txt',
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/privacy.txt'
];

const COOKIE_BANNER_LIST_URLS = [
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/easylist/easylist-cookie.txt',
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/annoyances-cookies.txt'
];

const ANNOYANCE_LIST_URLS = [
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/easylist/easylist-cookie.txt',
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/annoyances-others.txt',
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/annoyances-cookies.txt'
];

const SOCIAL_LIST_URLS = [
    'https://easylist-downloads.adblockplus.org/fanboy-social.txt'
];

const QUICK_FIXES_LIST_URLS = [
    'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt'
];

function resolveListUrls(filterLists) {
    if (!filterLists) {
        return adsAndTrackingLists;
    }
    const isDefaultPreset = filterLists.easylist !== false &&
        filterLists.easyprivacy !== false &&
        !filterLists.cookie_banners &&
        !filterLists.annoyances &&
        !filterLists.social &&
        !filterLists.quick_fixes &&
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
    if (filterLists.cookie_banners === true) {
        COOKIE_BANNER_LIST_URLS.forEach(u => urls.add(u));
    }
    if (filterLists.annoyances === true) {
        ANNOYANCE_LIST_URLS.forEach(u => urls.add(u));
    }
    if (filterLists.social === true) {
        SOCIAL_LIST_URLS.forEach(u => urls.add(u));
    }
    if (filterLists.quick_fixes === true) {
        QUICK_FIXES_LIST_URLS.forEach(u => urls.add(u));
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
        !filterLists.cookie_banners &&
        !filterLists.annoyances &&
        !filterLists.social &&
        !filterLists.quick_fixes &&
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
    if (filterLists.cookie_banners === true) {
        COOKIE_BANNER_LIST_URLS.forEach(u => {
            if (!coreSet.has(u)) optionalSet.add(u);
        });
    }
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
    if (filterLists.quick_fixes === true) {
        QUICK_FIXES_LIST_URLS.forEach(u => {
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

function resolveEngineModulePath() {
    return require.resolve('@ghostery/adblocker', {
        paths: [path.dirname(require.resolve('@ghostery/adblocker-electron'))]
    });
}

function runAdblockerWorker(workerData) {
    return new Promise((resolve, reject) => {
        let result;
        let failure;
        const worker = new Worker(path.join(__dirname, 'adblocker-worker.js'), { workerData });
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

// Compile adblock rule lists inside a worker thread and return serialised engine bytes.
function compileEngine(lists, resources, parseOptions = null) {
    return runAdblockerWorker({
        lists,
        resources,
        parseOptions,
        engineModulePath: resolveEngineModulePath()
    });
}

// Offload both filter list fetching and CPU-heavy compilation to a worker thread.
async function buildAdblocker(filterLists) {
    const { coreUrls, optionalUrls } = partitionListUrls(filterLists);
    const urls = optionalUrls.length === 0 ? coreUrls : coreUrls.concat(optionalUrls);

    const bytes = await runAdblockerWorker({
        coreUrls,
        optionalUrls,
        engineModulePath: resolveEngineModulePath(),
        urlUtilsPath: path.join(__dirname, 'main', 'urlUtils.js')
    });
    return { blocker: ElectronBlocker.deserialize(bytes), cacheBytes: bytes, urls };
}

buildAdblocker.compileEngine = compileEngine;
buildAdblocker.resolveListUrls = resolveListUrls;
buildAdblocker.partitionListUrls = partitionListUrls;
buildAdblocker.TRACKING_LIST_URLS = TRACKING_LIST_URLS;
buildAdblocker.COOKIE_BANNER_LIST_URLS = COOKIE_BANNER_LIST_URLS;
buildAdblocker.ANNOYANCE_LIST_URLS = ANNOYANCE_LIST_URLS;
buildAdblocker.SOCIAL_LIST_URLS = SOCIAL_LIST_URLS;
buildAdblocker.QUICK_FIXES_LIST_URLS = QUICK_FIXES_LIST_URLS;

module.exports = buildAdblocker;
