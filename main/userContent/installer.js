// main/userContent/installer.js
// Safe creation, import, remote fetch, and review-before-install logic for user scripts and styles

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync } = require('../atomicFile');
const { parseUserScriptMetadata, parseUserStyleMetadata } = require('./metadataParser');
const {
    getScriptsDir,
    getStylesDir,
    getLoadedScripts,
    reloadScripts,
    reloadStyles,
    notifyRenderer
} = require('./loader');

const MAX_USER_CONTENT_BYTES = 2 * 1024 * 1024;
const MAX_PREVIEW_CHARS = 12000;
const FETCH_TIMEOUT_MS = 10000;

function getStarterTemplate(kind) {
    if (kind === 'style') {
        return `/* ==UserStyle==
@name           New User Style
@version        1.0
@match          https://example.com/*
==/UserStyle== */

/* Custom CSS injected into matching web pages */
body {
}
`;
    }
    return `// ==UserScript==
// @name         New User Script
// @version      1.0
// @match        https://example.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

(function () {
    'use strict';
})();
`;
}

function detectUserContentKindFromFilename(filename) {
    if (!filename || typeof filename !== 'string') return null;
    const lower = path.basename(filename.trim()).toLowerCase();
    if (lower.endsWith('.user.js')) return 'script';
    if (lower.endsWith('.user.css')) return 'style';
    return null;
}

function detectUserContentKindFromUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    try {
        const parsed = new URL(rawUrl.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return detectUserContentKindFromFilename(parsed.pathname);
    } catch (_) {
        return null;
    }
}

function sanitiseInstallFilename(rawName, kind) {
    if (kind !== 'script' && kind !== 'style') {
        throw new Error('Invalid user content kind');
    }
    const suffix = kind === 'script' ? '.user.js' : '.user.css';
    let base = path.basename(String(rawName || '').trim());
    base = base.replace(/\.(user\.js|user\.css|js|css)$/i, '');
    base = base.replace(/[^a-zA-Z0-9._-]+/g, '-');
    base = base.replace(/\.{2,}/g, '.').replace(/-{2,}/g, '-');
    base = base.replace(/^[.-]+|[.-]+$/g, '');
    if (!base) base = 'untitled';
    if (base.length > 80) base = base.slice(0, 80).replace(/[.-]+$/g, '') || 'untitled';
    return `${base}${suffix}`;
}

function runOptionalSentinelAudit(kind, code, filename, meta) {
    try {
        const { auditUserScript, auditUserStyle } = require('../sentinel/index');
        const audit = kind === 'style'
            ? auditUserStyle(code, { fileName: filename, meta })
            : auditUserScript(code, { fileName: filename, meta });
        return {
            sentinelAudit: audit && audit.summary ? audit.summary : null,
            auditFindings: audit && Array.isArray(audit.findings) ? audit.findings : []
        };
    } catch (_) {
        return { sentinelAudit: null, auditFindings: [] };
    }
}

function buildInstallReviewPayload(kind, code, options = {}) {
    if (kind !== 'script' && kind !== 'style') {
        throw new Error('Invalid user content kind');
    }
    if (typeof code !== 'string' || !code.trim()) {
        throw new Error('User content source cannot be empty');
    }
    const byteLength = Buffer.byteLength(code, 'utf8');
    if (byteLength > MAX_USER_CONTENT_BYTES) {
        throw new Error(`User content exceeds maximum size (${MAX_USER_CONTENT_BYTES} bytes)`);
    }

    const fallbackName = options.filename || (kind === 'script' ? 'untitled.user.js' : 'untitled.user.css');
    const meta = kind === 'script'
        ? parseUserScriptMetadata(code, fallbackName)
        : parseUserStyleMetadata(code, fallbackName);

    const filename = sanitiseInstallFilename(options.filename || meta.name, kind);
    const targetDir = path.resolve(kind === 'script' ? getScriptsDir() : getStylesDir());
    const willOverwrite = fs.existsSync(path.join(targetDir, filename));

    const auditResult = runOptionalSentinelAudit(kind, code, filename, meta);

    return {
        kind,
        filename,
        sourceUrl: typeof options.sourceUrl === 'string' ? options.sourceUrl : '',
        code,
        preview: code.slice(0, MAX_PREVIEW_CHARS),
        byteLength,
        truncated: code.length > MAX_PREVIEW_CHARS,
        willOverwrite,
        meta: {
            name: meta.name || filename,
            version: meta.version || '1.0',
            description: meta.description || '',
            author: meta.author || '',
            matches: Array.isArray(meta.matches) ? [...meta.matches] : [],
            includes: Array.isArray(meta.includes) ? [...meta.includes] : [],
            excludes: Array.isArray(meta.excludes) ? [...meta.excludes] : [],
            grants: Array.isArray(meta.grants) ? [...meta.grants] : [],
            connects: Array.isArray(meta.connects) ? [...meta.connects] : [],
            requires: Array.isArray(meta.requires) ? [...meta.requires] : [],
            resources: Array.isArray(meta.resources) ? meta.resources.map(r => ({ ...r })) : [],
            noframes: Boolean(meta.noframes),
            updateUrl: meta.updateUrl || '',
            downloadUrl: meta.downloadUrl || '',
            runAt: meta.runAt || 'document-end',
            hasMozDoc: Boolean(meta.hasMozDoc)
        },
        sentinelAudit: auditResult.sentinelAudit,
        auditFindings: auditResult.auditFindings
    };
}

function installUserContent(kind, filename, code) {
    if (kind !== 'script' && kind !== 'style') {
        throw new Error('Invalid user content kind');
    }
    if (typeof code !== 'string' || !code.trim()) {
        throw new Error('User content source cannot be empty');
    }
    if (Buffer.byteLength(code, 'utf8') > MAX_USER_CONTENT_BYTES) {
        throw new Error(`User content exceeds maximum size (${MAX_USER_CONTENT_BYTES} bytes)`);
    }

    const cleanFilename = sanitiseInstallFilename(filename, kind);
    const baseDir = path.resolve(kind === 'script' ? getScriptsDir() : getStylesDir());
    if (!fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
    }
    const resolved = path.resolve(baseDir, cleanFilename);
    if (!resolved.startsWith(baseDir + path.sep)) {
        throw new Error('Path traversal denied');
    }

    atomicWriteFileSync(resolved, code, { mode: 0o600 });
    if (kind === 'script') {
        reloadScripts();
        notifyRenderer('scripts');
    } else {
        reloadStyles();
        notifyRenderer('styles');
    }
    return {
        ok: true,
        kind,
        filename: cleanFilename,
        filePath: resolved
    };
}

async function fetchUserContentForInstall(rawUrl) {
    const kind = detectUserContentKindFromUrl(rawUrl);
    if (!kind) {
        throw new Error('URL does not point to a valid .user.js or .user.css file');
    }

    const res = await globalThis.fetch(rawUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!res || !res.ok) {
        throw new Error(`Failed to fetch user content (HTTP ${res ? res.status : 'unknown'})`);
    }

    let text = '';
    if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let totalBytes = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
                totalBytes += value.byteLength;
                if (totalBytes > MAX_USER_CONTENT_BYTES) {
                    try { await reader.cancel(); } catch (_) {}
                    throw new Error(`Remote user content exceeds maximum size (${MAX_USER_CONTENT_BYTES} bytes)`);
                }
                chunks.push(Buffer.from(value));
            }
        }
        text = Buffer.concat(chunks).toString('utf8');
    } else {
        text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > MAX_USER_CONTENT_BYTES) {
            throw new Error(`Remote user content exceeds maximum size (${MAX_USER_CONTENT_BYTES} bytes)`);
        }
    }

    const parsed = new URL(rawUrl);
    const filename = path.basename(parsed.pathname);
    return buildInstallReviewPayload(kind, text, { filename, sourceUrl: rawUrl });
}

function buildSimpleLineDiff(oldText, newText, maxLines = 120) {
    const oldLines = String(oldText || '').split(/\r?\n/);
    const newLines = String(newText || '').split(/\r?\n/);
    const out = [];
    const maxLen = Math.max(oldLines.length, newLines.length);
    for (let i = 0; i < maxLen && out.length < maxLines; i++) {
        const a = oldLines[i];
        const b = newLines[i];
        if (a === b) continue;
        if (a !== undefined) out.push(`- ${a}`);
        if (b !== undefined && out.length < maxLines) out.push(`+ ${b}`);
    }
    if (out.length === 0) return 'No source changes detected.';
    return out.join('\n');
}

async function checkUserScriptUpdate(filename, fetchFn = globalThis.fetch) {
    const loaded = getLoadedScripts().find(s => s.filename === filename);
    if (!loaded) {
        throw new Error(`User script not found: ${filename}`);
    }
    const updateUrl = (loaded.meta && (loaded.meta.downloadUrl || loaded.meta.updateUrl)) || '';
    if (!updateUrl || !/^https?:\/\//i.test(updateUrl)) {
        throw new Error('This script does not declare an HTTP/HTTPS @updateURL or @downloadURL');
    }

    const res = await fetchFn(updateUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!res || !res.ok) {
        throw new Error(`Failed to check update (HTTP ${res ? res.status : 'unknown'})`);
    }

    const remoteText = await res.text();
    if (!remoteText || !remoteText.trim()) {
        throw new Error('Remote update response was empty');
    }
    if (Buffer.byteLength(remoteText, 'utf8') > MAX_USER_CONTENT_BYTES) {
        throw new Error(`Remote update exceeds maximum size (${MAX_USER_CONTENT_BYTES} bytes)`);
    }

    const remoteMeta = parseUserScriptMetadata(remoteText, filename);
    const currentVersion = (loaded.meta && loaded.meta.version) || '1.0';
    const remoteVersion = remoteMeta.version || '1.0';
    const hasUpdate = (remoteVersion !== currentVersion) || (remoteText !== loaded.code);
    const diffPreview = buildSimpleLineDiff(loaded.code, remoteText);
    const review = buildInstallReviewPayload('script', remoteText, {
        filename,
        sourceUrl: updateUrl
    });
    review.diffPreview = diffPreview;

    return {
        ok: true,
        filename,
        currentVersion,
        remoteVersion,
        hasUpdate,
        updateUrl,
        diffPreview,
        review
    };
}

module.exports = {
    MAX_USER_CONTENT_BYTES,
    getStarterTemplate,
    detectUserContentKindFromFilename,
    detectUserContentKindFromUrl,
    sanitiseInstallFilename,
    buildInstallReviewPayload,
    installUserContent,
    fetchUserContentForInstall,
    buildSimpleLineDiff,
    checkUserScriptUpdate
};
