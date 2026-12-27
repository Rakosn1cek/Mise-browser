// main/userContent/depCache.js
// Local SHA-256 hash-pinned cache for @require and @resource dependencies

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { atomicWriteFileSync } = require('../atomicFile');

const MAX_DEP_BYTES = 2 * 1024 * 1024;
const MAX_DEPS_PER_SCRIPT = 20;
const DEP_FETCH_TIMEOUT_MS = 10000;

let depsDir = path.join(os.homedir(), '.config', 'mise-browser', 'script-deps');
let manifestPath = path.join(depsDir, 'manifest.json');

function configureDepCache(configDir) {
    depsDir = path.join(configDir, 'script-deps');
    manifestPath = path.join(depsDir, 'manifest.json');
}

function computeSha256(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

function readManifest() {
    try {
        if (!fs.existsSync(manifestPath)) {
            return { version: 1, scripts: {} };
        }
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.scripts && typeof parsed.scripts === 'object') {
            return parsed;
        }
    } catch (_) {}
    return { version: 1, scripts: {} };
}

function writeManifest(manifest) {
    if (!fs.existsSync(depsDir)) {
        fs.mkdirSync(depsDir, { recursive: true });
    }
    atomicWriteFileSync(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });
}

async function fetchBoundedBytes(url, fetchFn) {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        throw new Error('Only HTTP/HTTPS dependency URLs are permitted');
    }
    const res = await fetchFn(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(DEP_FETCH_TIMEOUT_MS)
    });
    if (!res || !res.ok) {
        throw new Error(`Failed to fetch dependency (HTTP ${res ? res.status : 'unknown'})`);
    }

    let buf;
    if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
                total += value.byteLength;
                if (total > MAX_DEP_BYTES) {
                    try { await reader.cancel(); } catch (_) {}
                    throw new Error(`Dependency exceeds maximum size (${MAX_DEP_BYTES} bytes)`);
                }
                chunks.push(Buffer.from(value));
            }
        }
        buf = Buffer.concat(chunks);
    } else {
        const ab = await res.arrayBuffer();
        if (ab.byteLength > MAX_DEP_BYTES) {
            throw new Error(`Dependency exceeds maximum size (${MAX_DEP_BYTES} bytes)`);
        }
        buf = Buffer.from(ab);
    }

    const rawMime = res.headers && typeof res.headers.get === 'function'
        ? (res.headers.get('content-type') || 'application/octet-stream')
        : 'application/octet-stream';
    const mimeType = String(rawMime).split(';')[0].trim() || 'application/octet-stream';
    return { buf, mimeType };
}

async function cacheDependenciesForScript(filename, meta, fetchFn = globalThis.fetch) {
    const reqUrls = Array.isArray(meta && meta.requires) ? meta.requires : [];
    const resList = Array.isArray(meta && meta.resources) ? meta.resources : [];
    if (reqUrls.length + resList.length > MAX_DEPS_PER_SCRIPT) {
        throw new Error(`Too many dependencies (max ${MAX_DEPS_PER_SCRIPT})`);
    }

    if (!fs.existsSync(depsDir)) {
        fs.mkdirSync(depsDir, { recursive: true });
    }

    const requires = [];
    for (const url of reqUrls) {
        const { buf, mimeType } = await fetchBoundedBytes(url, fetchFn);
        const sha256 = computeSha256(buf);
        const cacheFile = `${sha256}.dep`;
        atomicWriteFileSync(path.join(depsDir, cacheFile), buf, { mode: 0o600 });
        requires.push({ url, sha256, cacheFile, byteLength: buf.byteLength, mimeType });
    }

    const resources = [];
    for (const item of resList) {
        if (!item || !item.name || !item.url) continue;
        const { buf, mimeType } = await fetchBoundedBytes(item.url, fetchFn);
        const sha256 = computeSha256(buf);
        const cacheFile = `${sha256}.dep`;
        atomicWriteFileSync(path.join(depsDir, cacheFile), buf, { mode: 0o600 });
        resources.push({ name: item.name, url: item.url, sha256, cacheFile, byteLength: buf.byteLength, mimeType });
    }

    const manifest = readManifest();
    manifest.scripts[filename] = { requires, resources, updatedAt: Date.now() };
    writeManifest(manifest);
    return manifest.scripts[filename];
}

function loadPinnedDependenciesForScript(filename) {
    const manifest = readManifest();
    const entry = manifest.scripts && manifest.scripts[filename];
    if (!entry) {
        return { ok: true, requires: [], resources: {} };
    }

    const resolvedDepsDir = path.resolve(depsDir);
    const requires = [];
    for (const dep of (entry.requires || [])) {
        const targetPath = path.resolve(resolvedDepsDir, String(dep.cacheFile || ''));
        if (!targetPath.startsWith(resolvedDepsDir + path.sep) || !fs.existsSync(targetPath)) {
            return { ok: false, integrityError: `Missing pinned @require cache for ${filename}`, requires: [], resources: {} };
        }
        const buf = fs.readFileSync(targetPath);
        if (computeSha256(buf) !== dep.sha256) {
            return { ok: false, integrityError: `SHA-256 mismatch on @require cache for ${filename}`, requires: [], resources: {} };
        }
        requires.push(buf.toString('utf8'));
    }

    const resources = {};
    for (const dep of (entry.resources || [])) {
        const targetPath = path.resolve(resolvedDepsDir, String(dep.cacheFile || ''));
        if (!targetPath.startsWith(resolvedDepsDir + path.sep) || !fs.existsSync(targetPath)) {
            return { ok: false, integrityError: `Missing pinned @resource cache for ${filename}`, requires: [], resources: {} };
        }
        const buf = fs.readFileSync(targetPath);
        if (computeSha256(buf) !== dep.sha256) {
            return { ok: false, integrityError: `SHA-256 mismatch on @resource cache for ${filename}`, requires: [], resources: {} };
        }
        const mimeType = dep.mimeType || 'application/octet-stream';
        resources[dep.name] = {
            text: buf.toString('utf8'),
            dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
            mimeType
        };
    }

    return { ok: true, requires, resources };
}

function removeDependenciesForScript(filename) {
    const manifest = readManifest();
    if (manifest.scripts && Object.prototype.hasOwnProperty.call(manifest.scripts, filename)) {
        delete manifest.scripts[filename];
        writeManifest(manifest);
    }
}

module.exports = {
    MAX_DEP_BYTES,
    MAX_DEPS_PER_SCRIPT,
    configureDepCache,
    computeSha256,
    cacheDependenciesForScript,
    loadPinnedDependenciesForScript,
    removeDependenciesForScript
};
