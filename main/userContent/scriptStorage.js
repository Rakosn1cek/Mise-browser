// main/userContent/scriptStorage.js
// Userscript key-value storage persistence, quota enforcement, and prototype pollution guards

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const atomicFile = require('../atomicFile');

const defaultBaseDir = path.join(os.homedir(), '.config', 'mise-browser');
let storageDir = path.join(defaultBaseDir, 'script-storage');

const scriptStorageCache = new Map();
const scriptStorageSizeCache = new Map();
const storageDebounceTimers = new Map();
const scriptWriteChains = new Map();
const inFlightScriptStores = new Map();
const MAX_STORAGE_VALUE_CHARS = 1048576;
const MAX_STORAGE_KEYS = 1000;
const MAX_STORAGE_TOTAL_CHARS = 5 * 1024 * 1024;
const MAX_JSON_DEPTH = 32;
const DEFERRED_STORAGE_FAST_LIMIT = Math.floor(MAX_STORAGE_TOTAL_CHARS * 0.85);
const STORAGE_DEBOUNCE_MS = 500;

function setStorageDir(dir) {
    storageDir = dir;
}

function getStorageDir() {
    return storageDir;
}

function sanitizeScriptId(scriptId) {
    const raw = String(scriptId || 'default');
    const clean = raw.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (clean === raw) return clean;
    const suffix = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 8);
    return `${clean}_${suffix}`;
}

function exceedsMaxDepth(val, maxDepth = MAX_JSON_DEPTH) {
    if (val === null || typeof val !== 'object') return false;
    const stack = [{ node: val, depth: 1 }];
    while (stack.length > 0) {
        const { node, depth } = stack.pop();
        if (depth > maxDepth) return true;
        if (Array.isArray(node)) {
            for (let i = 0; i < node.length; i++) {
                const item = node[i];
                if (item !== null && typeof item === 'object') {
                    stack.push({ node: item, depth: depth + 1 });
                }
            }
        } else {
            for (const k of Object.keys(node)) {
                const child = node[k];
                if (child !== null && typeof child === 'object') {
                    stack.push({ node: child, depth: depth + 1 });
                }
            }
        }
    }
    return false;
}

function getScriptStoragePath(scriptId) {
    const cleanId = sanitizeScriptId(scriptId);
    return path.join(storageDir, `${cleanId}.json`);
}

function isValidStorageKey(key) {
    if (typeof key !== 'string' && typeof key !== 'number') return false;
    const strKey = String(key);
    if (strKey.length === 0 || strKey.length > 1024) return false;
    if (strKey === '__proto__' || strKey === 'constructor' || strKey === 'prototype') return false;
    return true;
}

function sanitizeStorageObject(rawObj) {
    const clean = Object.create(null);
    if (rawObj && typeof rawObj === 'object' && !Array.isArray(rawObj)) {
        for (const [k, v] of Object.entries(rawObj)) {
            if (isValidStorageKey(k)) {
                clean[k] = v;
            }
        }
    }
    return clean;
}

function loadScriptStorage(scriptId) {
    const cleanId = sanitizeScriptId(scriptId);
    if (scriptStorageCache.has(cleanId)) {
        return scriptStorageCache.get(cleanId);
    }
    const filePath = getScriptStoragePath(cleanId);
    const raw = atomicFile.readJsonFileOrBackup(
        filePath,
        (val) => val !== null && typeof val === 'object' && !Array.isArray(val),
        () => Object.create(null)
    );
    const data = sanitizeStorageObject(raw);
    scriptStorageCache.set(cleanId, data);
    return data;
}

function saveScriptStorage(scriptId, store) {
    const cleanId = sanitizeScriptId(scriptId);
    if (storageDebounceTimers.has(cleanId)) {
        clearTimeout(storageDebounceTimers.get(cleanId));
        storageDebounceTimers.delete(cleanId);
    }
    const cleanStore = sanitizeStorageObject(store);
    scriptStorageCache.set(cleanId, cleanStore);
    scriptStorageSizeCache.delete(cleanId);
    try {
        if (!fs.existsSync(storageDir)) {
            fs.mkdirSync(storageDir, { recursive: true, mode: 0o700 });
        }
        const serialized = JSON.stringify(cleanStore);
        if (typeof serialized !== 'string' || serialized.length > MAX_STORAGE_TOTAL_CHARS) {
            console.error(`Refusing oversized script storage write for ${cleanId}`);
            return;
        }
        const filePath = getScriptStoragePath(cleanId);
        atomicFile.atomicWriteFileSync(filePath, serialized, { mode: 0o600 });
    } catch (err) {
        console.error(`Failed to save script storage for ${cleanId}:`, err);
    }
}

function saveScriptStorageAsync(scriptId, store) {
    const cleanId = sanitizeScriptId(scriptId);
    if (storageDebounceTimers.has(cleanId)) {
        clearTimeout(storageDebounceTimers.get(cleanId));
        storageDebounceTimers.delete(cleanId);
    }
    const cleanStore = sanitizeStorageObject(store);
    scriptStorageCache.set(cleanId, cleanStore);
    scriptStorageSizeCache.delete(cleanId);

    let serialized;
    try {
        serialized = JSON.stringify(cleanStore);
    } catch (err) {
        console.error(`Failed to serialise script storage for ${cleanId}:`, err);
        return Promise.resolve();
    }
    if (typeof serialized !== 'string' || serialized.length > MAX_STORAGE_TOTAL_CHARS) {
        console.error(`Refusing oversized script storage write for ${cleanId}`);
        return Promise.resolve();
    }

    const filePath = getScriptStoragePath(cleanId);
    inFlightScriptStores.set(cleanId, cleanStore);
    const prevChain = scriptWriteChains.get(cleanId) || Promise.resolve();
    const nextChain = prevChain
        .then(() => atomicFile.atomicWriteFile(filePath, serialized, { mode: 0o600, dirMode: 0o700 }))
        .catch((err) => {
            console.error(`Failed to save script storage for ${cleanId}:`, err);
        })
        .finally(() => {
            if (inFlightScriptStores.get(cleanId) === cleanStore) {
                inFlightScriptStores.delete(cleanId);
            }
        });
    scriptWriteChains.set(cleanId, nextChain);
    return nextChain;
}

function scheduleDeferredSave(cleanId, store) {
    if (storageDebounceTimers.has(cleanId)) {
        clearTimeout(storageDebounceTimers.get(cleanId));
    }
    const timer = setTimeout(() => {
        storageDebounceTimers.delete(cleanId);
        saveScriptStorageAsync(cleanId, store);
    }, STORAGE_DEBOUNCE_MS);
    if (typeof timer.unref === 'function') {
        timer.unref();
    }
    storageDebounceTimers.set(cleanId, timer);
}

function flushScriptStorage(scriptId) {
    if (scriptId !== undefined) {
        const cleanId = sanitizeScriptId(scriptId);
        const timer = storageDebounceTimers.get(cleanId);
        if (timer) {
            clearTimeout(timer);
            storageDebounceTimers.delete(cleanId);
            const store = scriptStorageCache.get(cleanId) || loadScriptStorage(cleanId);
            saveScriptStorage(cleanId, store);
        } else if (inFlightScriptStores.has(cleanId)) {
            const store = inFlightScriptStores.get(cleanId) || scriptStorageCache.get(cleanId);
            if (store) saveScriptStorage(cleanId, store);
            inFlightScriptStores.delete(cleanId);
        }
        return;
    }
    const pendingIds = new Set([
        ...storageDebounceTimers.keys(),
        ...inFlightScriptStores.keys()
    ]);
    for (const cleanId of pendingIds) {
        const timer = storageDebounceTimers.get(cleanId);
        if (timer) {
            clearTimeout(timer);
            storageDebounceTimers.delete(cleanId);
        }
        const store = scriptStorageCache.get(cleanId) || inFlightScriptStores.get(cleanId) || loadScriptStorage(cleanId);
        inFlightScriptStores.delete(cleanId);
        saveScriptStorage(cleanId, store);
    }
}

function getScriptSizeEntry(cleanId, store) {
    let entry = scriptStorageSizeCache.get(cleanId);
    if (!entry || entry.storeRef !== store) {
        const keySizes = new Map();
        let totalChars = 4;
        for (const k of Object.keys(store)) {
            const vStr = JSON.stringify(store[k]);
            const entrySize = JSON.stringify(k).length + (vStr ? vStr.length : 4) + 6;
            keySizes.set(k, entrySize);
            totalChars += entrySize;
        }
        entry = { storeRef: store, totalChars, keySizes };
        scriptStorageSizeCache.set(cleanId, entry);
    }
    return entry;
}

function setScriptValue(scriptId, key, value, { defer = false } = {}) {
    if (!isValidStorageKey(key)) {
        throw new Error(`Invalid or forbidden userscript storage key: ${key}`);
    }

    let serializedValue;
    try {
        serializedValue = JSON.stringify(value);
        if (typeof serializedValue !== 'string') {
            throw new Error('Unsupported storage value');
        }
    } catch (_) {
        throw new Error('Unsupported storage value');
    }

    if (exceedsMaxDepth(value, MAX_JSON_DEPTH)) {
        throw new Error('Storage value exceeds maximum nesting depth');
    }

    if (serializedValue.length > MAX_STORAGE_VALUE_CHARS) {
        throw new Error('Storage quota exceeded');
    }

    const cleanId = sanitizeScriptId(scriptId);
    const store = loadScriptStorage(cleanId);
    const strKey = String(key);
    const hadKey = Object.hasOwn(store, strKey);

    if (!hadKey && Object.keys(store).length >= MAX_STORAGE_KEYS) {
        throw new Error('Storage quota exceeded');
    }

    const prevValue = store[strKey];
    const sizeEntry = getScriptSizeEntry(cleanId, store);
    const oldEntrySize = sizeEntry.keySizes.get(strKey) || 0;
    const newEntrySize = JSON.stringify(strKey).length + serializedValue.length + 6;
    const projectedTotal = sizeEntry.totalChars - oldEntrySize + newEntrySize;

    store[strKey] = value;

    if (!defer || projectedTotal > DEFERRED_STORAGE_FAST_LIMIT) {
        let serializedStore;
        try {
            serializedStore = JSON.stringify(store);
        } catch (_) {
            if (hadKey) {
                store[strKey] = prevValue;
            } else {
                delete store[strKey];
            }
            throw new Error('Unsupported storage value');
        }

        if (typeof serializedStore !== 'string' || serializedStore.length > MAX_STORAGE_TOTAL_CHARS) {
            if (hadKey) {
                store[strKey] = prevValue;
            } else {
                delete store[strKey];
            }
            throw new Error('Storage quota exceeded');
        }

        sizeEntry.keySizes.set(strKey, newEntrySize);
        sizeEntry.totalChars = serializedStore.length;

        if (defer) {
            scheduleDeferredSave(cleanId, store);
        } else {
            saveScriptStorage(cleanId, store);
        }
        return;
    }

    sizeEntry.keySizes.set(strKey, newEntrySize);
    sizeEntry.totalChars = projectedTotal;
    scheduleDeferredSave(cleanId, store);
}

function deleteScriptValue(scriptId, key, { defer = false } = {}) {
    if (!isValidStorageKey(key)) return;
    const cleanId = sanitizeScriptId(scriptId);
    const store = loadScriptStorage(cleanId);
    const strKey = String(key);
    delete store[strKey];
    const sizeEntry = scriptStorageSizeCache.get(cleanId);
    if (sizeEntry && sizeEntry.storeRef === store) {
        const oldSize = sizeEntry.keySizes.get(strKey) || 0;
        sizeEntry.keySizes.delete(strKey);
        sizeEntry.totalChars = Math.max(4, sizeEntry.totalChars - oldSize);
    }
    if (defer) {
        scheduleDeferredSave(cleanId, store);
    } else {
        saveScriptStorage(cleanId, store);
    }
}

function hasSpecificStorageGrant(tokenData, requiredGrants) {
    if (!tokenData || !Array.isArray(tokenData.grants) || tokenData.grants.length === 0) {
        return false;
    }
    const wanted = Array.isArray(requiredGrants) ? requiredGrants : [requiredGrants];
    return tokenData.grants.some(g => {
        const lower = String(g).trim().toLowerCase();
        if (lower === 'gm.*' || lower === '*' || lower === 'gm_*') return true;
        return wanted.includes(lower);
    });
}

function hasStorageGrant(tokenData) {
    return hasSpecificStorageGrant(tokenData, [
        'gm_setvalue',
        'gm_getvalue',
        'gm_deletevalue',
        'gm_listvalues'
    ]);
}

module.exports = {
    setStorageDir,
    getStorageDir,
    sanitizeScriptId,
    isValidStorageKey,
    sanitizeStorageObject,
    loadScriptStorage,
    saveScriptStorage,
    saveScriptStorageAsync,
    setScriptValue,
    deleteScriptValue,
    flushScriptStorage,
    hasStorageGrant,
    hasSpecificStorageGrant,
    scriptStorageCache,
    storageDebounceTimers
};
