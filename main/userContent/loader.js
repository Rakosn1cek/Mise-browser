// main/userContent/loader.js
// Disk discovery, fs.watch hot-reloading, template seeding, and URL content matching

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
    parseUserScriptMetadata,
    parseUserStyleMetadata,
    urlMatchesRule,
    matchesMozDocCondition
} = require('./metadataParser');
const { hasStorageGrant, loadScriptStorage } = require('./scriptStorage');
const { generateScriptToken } = require('./tokens');
const { atomicWriteFileSync } = require('../atomicFile');
const {
    configureDepCache,
    loadPinnedDependenciesForScript,
    removeDependenciesForScript
} = require('./depCache');

const defaultBaseDir = path.join(os.homedir(), '.config', 'mise-browser');
let scriptsDir = path.join(defaultBaseDir, 'scripts');
let stylesDir = path.join(defaultBaseDir, 'styles');
let stateFilePath = path.join(defaultBaseDir, 'user-content-state.json');
let cachedMainWindow = null;

let loadedScripts = [];
let loadedStyles = [];
const disabledScripts = new Set();
const disabledStyles = new Set();
let workspaceOverrides = Object.create(null);

let scriptsWatcher = null;
let stylesWatcher = null;
let debounceTimerScripts = null;
let debounceTimerStyles = null;

function loadUserContentState() {
    disabledScripts.clear();
    disabledStyles.clear();
    workspaceOverrides = Object.create(null);
    try {
        if (!fs.existsSync(stateFilePath)) return;
        const raw = fs.readFileSync(stateFilePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.disabledScripts)) {
            for (const name of parsed.disabledScripts) {
                if (typeof name === 'string' && name) disabledScripts.add(name);
            }
        }
        if (parsed && Array.isArray(parsed.disabledStyles)) {
            for (const name of parsed.disabledStyles) {
                if (typeof name === 'string' && name) disabledStyles.add(name);
            }
        }
        if (parsed && parsed.workspaceOverrides && typeof parsed.workspaceOverrides === 'object') {
            for (const [ws, entry] of Object.entries(parsed.workspaceOverrides)) {
                if (!ws || ws === '__proto__' || ws === 'constructor' || ws === 'prototype') continue;
                if (!entry || typeof entry !== 'object') continue;
                const cleanEntry = { scripts: Object.create(null), styles: Object.create(null) };
                if (entry.scripts && typeof entry.scripts === 'object') {
                    for (const [fn, val] of Object.entries(entry.scripts)) {
                        if (typeof val === 'boolean') cleanEntry.scripts[fn] = val;
                    }
                }
                if (entry.styles && typeof entry.styles === 'object') {
                    for (const [fn, val] of Object.entries(entry.styles)) {
                        if (typeof val === 'boolean') cleanEntry.styles[fn] = val;
                    }
                }
                workspaceOverrides[ws] = cleanEntry;
            }
        }
    } catch (err) {
        console.error('Failed to load user content state:', err);
    }
}

function saveUserContentState() {
    try {
        const plainOverrides = {};
        for (const [ws, entry] of Object.entries(workspaceOverrides)) {
            plainOverrides[ws] = {
                scripts: { ...(entry.scripts || {}) },
                styles: { ...(entry.styles || {}) }
            };
        }
        const payload = {
            version: 1,
            disabledScripts: Array.from(disabledScripts),
            disabledStyles: Array.from(disabledStyles),
            workspaceOverrides: plainOverrides
        };
        atomicWriteFileSync(stateFilePath, JSON.stringify(payload, null, 2));
    } catch (err) {
        console.error('Failed to save user content state:', err);
    }
}

function validateUserContentFilename(kind, filename) {
    if (kind !== 'script' && kind !== 'style') {
        throw new Error('Invalid user content kind');
    }
    if (typeof filename !== 'string' || !filename) {
        throw new Error('Invalid user content filename');
    }
    if (filename.startsWith('.') || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
        throw new Error('Forbidden user content filename');
    }
    if (path.basename(filename) !== filename) {
        throw new Error('Forbidden user content filename');
    }
    const expectedExt = kind === 'script' ? '.js' : '.css';
    if (!filename.endsWith(expectedExt)) {
        throw new Error(`Invalid file extension for ${kind}`);
    }
    return filename;
}

function isItemDisabled(kind, filename) {
    if (kind === 'script') return disabledScripts.has(filename);
    if (kind === 'style') return disabledStyles.has(filename);
    return false;
}

function getWorkspaceOverride(kind, filename, workspace) {
    if (!workspace || typeof workspace !== 'string') return undefined;
    const entry = workspaceOverrides[workspace];
    if (!entry) return undefined;
    const bucket = kind === 'script' ? entry.scripts : entry.styles;
    if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, filename)) return undefined;
    return bucket[filename];
}

function isItemEnabledForWorkspace(kind, filename, workspace) {
    if (kind === 'script' && workspace === 'Private') {
        return false;
    }
    const override = getWorkspaceOverride(kind, filename, workspace);
    if (typeof override === 'boolean') {
        return override;
    }
    return !isItemDisabled(kind, filename);
}

function setWorkspaceItemOverride(workspace, kind, filename, enabledOrNull) {
    if (!workspace || typeof workspace !== 'string' || workspace === '__proto__' || workspace === 'constructor' || workspace === 'prototype') {
        throw new Error('Invalid workspace name');
    }
    const cleanName = validateUserContentFilename(kind, filename);
    if (kind === 'script' && workspace === 'Private' && enabledOrNull === true) {
        throw new Error('User scripts cannot be enabled in the Private workspace');
    }
    if (!workspaceOverrides[workspace]) {
        workspaceOverrides[workspace] = { scripts: Object.create(null), styles: Object.create(null) };
    }
    const bucket = kind === 'script' ? workspaceOverrides[workspace].scripts : workspaceOverrides[workspace].styles;
    if (enabledOrNull === null || enabledOrNull === undefined) {
        delete bucket[cleanName];
    } else {
        bucket[cleanName] = Boolean(enabledOrNull);
    }
    saveUserContentState();
    notifyRenderer(kind === 'script' ? 'scripts' : 'styles');
    return {
        ok: true,
        workspace,
        kind,
        filename: cleanName,
        override: enabledOrNull === null || enabledOrNull === undefined ? null : Boolean(enabledOrNull)
    };
}

function setItemEnabled(kind, filename, enabled) {
    const cleanName = validateUserContentFilename(kind, filename);
    const targetSet = kind === 'script' ? disabledScripts : disabledStyles;
    const nextEnabled = Boolean(enabled);
    if (nextEnabled) {
        targetSet.delete(cleanName);
    } else {
        targetSet.add(cleanName);
    }
    saveUserContentState();
    notifyRenderer(kind === 'script' ? 'scripts' : 'styles');
    return { ok: true, kind, filename: cleanName, enabled: nextEnabled };
}

function resolveUserContentFilePath(kind, filename) {
    const cleanName = validateUserContentFilename(kind, filename);
    const baseDir = path.resolve(kind === 'script' ? scriptsDir : stylesDir);
    const resolved = path.resolve(baseDir, cleanName);
    if (!resolved.startsWith(baseDir + path.sep)) {
        throw new Error('Path traversal denied');
    }
    if (!fs.existsSync(resolved)) {
        throw new Error('User content file not found');
    }
    return resolved;
}

function deleteUserContentItem(kind, filename) {
    const cleanName = validateUserContentFilename(kind, filename);
    const baseDir = path.resolve(kind === 'script' ? scriptsDir : stylesDir);
    const resolved = path.resolve(baseDir, cleanName);
    if (!resolved.startsWith(baseDir + path.sep)) {
        throw new Error('Path traversal denied');
    }
    if (fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
    }
    const targetSet = kind === 'script' ? disabledScripts : disabledStyles;
    let stateChanged = targetSet.delete(cleanName);
    const bucketKey = kind === 'script' ? 'scripts' : 'styles';
    for (const ws of Object.keys(workspaceOverrides)) {
        const bucket = workspaceOverrides[ws] && workspaceOverrides[ws][bucketKey];
        if (bucket && Object.prototype.hasOwnProperty.call(bucket, cleanName)) {
            delete bucket[cleanName];
            stateChanged = true;
        }
    }
    if (stateChanged) {
        saveUserContentState();
    }
    if (kind === 'script') {
        removeDependenciesForScript(cleanName);
        reloadScripts();
    } else {
        reloadStyles();
    }
    notifyRenderer(kind === 'script' ? 'scripts' : 'styles');
    return { ok: true, kind, filename: cleanName };
}

function configureLoader(configDir, mainWindow) {
    scriptsDir = path.join(configDir, 'scripts');
    stylesDir = path.join(configDir, 'styles');
    stateFilePath = path.join(configDir, 'user-content-state.json');
    cachedMainWindow = mainWindow;
    configureDepCache(configDir);
    loadUserContentState();
}

function getScriptsDir() {
    return scriptsDir;
}

function getStylesDir() {
    return stylesDir;
}

function getLoadedScripts() {
    return loadedScripts;
}

function getLoadedStyles() {
    return loadedStyles;
}

function setLoadedContent(scripts, styles) {
    if (Array.isArray(scripts)) loadedScripts = scripts;
    if (Array.isArray(styles)) loadedStyles = styles;
}

function reloadScripts() {
    const nextScripts = [];
    try {
        if (!fs.existsSync(scriptsDir)) {
            fs.mkdirSync(scriptsDir, { recursive: true });
        }
        const entries = fs.readdirSync(scriptsDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            if (entry.name.startsWith('.')) continue;
            if (!entry.name.endsWith('.js')) continue;

            const filePath = path.join(scriptsDir, entry.name);
            try {
                const code = fs.readFileSync(filePath, 'utf8');
                const meta = parseUserScriptMetadata(code, entry.name);
                let sentinelAudit = null;
                let auditFindings = [];
                try {
                    const { auditUserScript } = require('../sentinel/index');
                    const audit = auditUserScript(code, { fileName: entry.name, meta });
                    sentinelAudit = audit.summary;
                    auditFindings = audit.findings;
                } catch {}
                nextScripts.push({
                    name: meta.name,
                    filename: entry.name,
                    filePath,
                    code,
                    meta,
                    sentinelAudit,
                    auditFindings
                });
            } catch (fileErr) {
                console.error(`Failed to read user script ${entry.name}:`, fileErr);
            }
        }
    } catch (err) {
        console.error('Failed to read scripts directory:', err);
    }

    loadedScripts = nextScripts;
    return loadedScripts.length;
}

function reloadStyles() {
    const nextStyles = [];
    try {
        if (!fs.existsSync(stylesDir)) {
            fs.mkdirSync(stylesDir, { recursive: true });
        }
        const entries = fs.readdirSync(stylesDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            if (entry.name.startsWith('.')) continue;
            if (!entry.name.endsWith('.css')) continue;

            const filePath = path.join(stylesDir, entry.name);
            try {
                const css = fs.readFileSync(filePath, 'utf8');
                const meta = parseUserStyleMetadata(css, entry.name);
                let sentinelAudit = null;
                let auditFindings = [];
                try {
                    const { auditUserStyle } = require('../sentinel/index');
                    const audit = auditUserStyle(css, { fileName: entry.name, meta });
                    sentinelAudit = audit.summary;
                    auditFindings = audit.findings;
                } catch {}
                nextStyles.push({
                    name: meta.name,
                    filename: entry.name,
                    filePath,
                    css,
                    meta,
                    sentinelAudit,
                    auditFindings
                });
            } catch (fileErr) {
                console.error(`Failed to read user style ${entry.name}:`, fileErr);
            }
        }
    } catch (err) {
        console.error('Failed to read styles directory:', err);
    }

    loadedStyles = nextStyles;
    return loadedStyles.length;
}

function notifyRenderer(kind) {
    if (cachedMainWindow && !cachedMainWindow.isDestroyed()) {
        cachedMainWindow.webContents.send('user-content-updated', kind);
    }
}

function setupWatchers() {
    try {
        if (scriptsWatcher) scriptsWatcher.close();
        if (fs.existsSync(scriptsDir)) {
            scriptsWatcher = fs.watch(scriptsDir, (eventType, filename) => {
                if (debounceTimerScripts) clearTimeout(debounceTimerScripts);
                debounceTimerScripts = setTimeout(() => {
                    reloadScripts();
                    notifyRenderer('scripts');
                }, 200);
            });
            if (scriptsWatcher && typeof scriptsWatcher.unref === 'function') scriptsWatcher.unref();
        }
    } catch (err) {
        console.error('Failed to setup user scripts watcher:', err);
    }

    try {
        if (stylesWatcher) stylesWatcher.close();
        if (fs.existsSync(stylesDir)) {
            stylesWatcher = fs.watch(stylesDir, (eventType, filename) => {
                if (debounceTimerStyles) clearTimeout(debounceTimerStyles);
                debounceTimerStyles = setTimeout(() => {
                    reloadStyles();
                    notifyRenderer('styles');
                }, 200);
            });
            if (stylesWatcher && typeof stylesWatcher.unref === 'function') stylesWatcher.unref();
        }
    } catch (err) {
        console.error('Failed to setup user styles watcher:', err);
    }
}

function closeWatchers() {
    if (debounceTimerScripts) {
        clearTimeout(debounceTimerScripts);
        debounceTimerScripts = null;
    }
    if (debounceTimerStyles) {
        clearTimeout(debounceTimerStyles);
        debounceTimerStyles = null;
    }
    if (scriptsWatcher) {
        try { scriptsWatcher.close(); } catch (_) {}
        scriptsWatcher = null;
    }
    if (stylesWatcher) {
        try { stylesWatcher.close(); } catch (_) {}
        stylesWatcher = null;
    }
}

function createTemplateFilesIfEmpty() {
    try {
        const scriptTemplatePath = path.join(scriptsDir, 'template.user.js');
        if (!fs.existsSync(scriptTemplatePath)) {
            const sampleScript = `// ==UserScript==
// @name         Example User Script
// @match        https://example.com/*
// @run-at       document-end
// ==/UserScript==

// Local user script executed automatically on matching pages
console.log('[Mise UserScript] Active on:', window.location.href);
`;
            fs.writeFileSync(scriptTemplatePath, sampleScript, 'utf8');
        }

        const styleTemplatePath = path.join(stylesDir, 'template.user.css');
        if (!fs.existsSync(styleTemplatePath)) {
            const sampleStyle = `/* ==UserStyle==
@name           Example User Style
@match          https://example.com/*
==/UserStyle== */

/* Custom CSS injected into matching web pages */
body {
    /* outline: 2px solid #7aa2f7 !important; */
}
`;
            fs.writeFileSync(styleTemplatePath, sampleStyle, 'utf8');
        }
    } catch (err) {
        console.error('Failed to write template user files:', err);
    }
}

function getMatchingUserStyles(targetUrl, options = {}) {
    if (!targetUrl || typeof targetUrl !== 'string') {
        return { styles: [] };
    }

    const workspace = (options && typeof options.workspace === 'string') ? options.workspace : '';

    let hostname = '';
    try {
        const parsed = new URL(targetUrl);
        hostname = parsed.hostname.toLowerCase();
    } catch {
        return { styles: [] };
    }

    const matchingStyles = [];
    for (const item of loadedStyles) {
        if (!isItemEnabledForWorkspace('style', item.filename, workspace)) continue;
        if (item.meta && item.meta.hasMozDoc && Array.isArray(item.meta.sections) && item.meta.sections.length > 0) {
            let combinedSectionCss = '';
            for (const section of item.meta.sections) {
                const matchesAny = section.conditions && section.conditions.some(cond => matchesMozDocCondition(targetUrl, hostname, cond));
                if (matchesAny) {
                    combinedSectionCss += section.css + '\n';
                }
            }
            if (combinedSectionCss.trim()) {
                matchingStyles.push({
                    name: item.name,
                    filename: item.filename,
                    css: combinedSectionCss
                });
            }
        } else if (item.meta && urlMatchesRule(targetUrl, item.meta)) {
            matchingStyles.push({
                name: item.name,
                filename: item.filename,
                css: item.css
            });
        }
    }

    return { styles: matchingStyles };
}

function getMatchingUserContent(targetUrl, options = {}) {
    if (!targetUrl || typeof targetUrl !== 'string') {
        return { scripts: [], styles: [] };
    }

    const workspace = (options && typeof options.workspace === 'string') ? options.workspace : '';

    let hostname = '';
    let pageOrigin = undefined;
    try {
        const parsed = new URL(targetUrl);
        hostname = parsed.hostname.toLowerCase();
        pageOrigin = parsed.origin;
    } catch {
        return { scripts: [], styles: [] };
    }

    const matchingScripts = [];
    for (const item of loadedScripts) {
        if (!isItemEnabledForWorkspace('script', item.filename, workspace)) continue;
        if (urlMatchesRule(targetUrl, item.meta)) {
            const deps = loadPinnedDependenciesForScript(item.filename);
            if (!deps.ok) {
                console.warn(`[UserContent] Skipping script ${item.filename}: ${deps.integrityError}`);
                continue;
            }
            const scriptId = item.filename.replace(/\.js$/, '');
            matchingScripts.push({
                name: item.name,
                filename: item.filename,
                scriptId: scriptId,
                code: item.code,
                runAt: item.meta.runAt,
                noframes: Boolean(item.meta && item.meta.noframes),
                pinnedRequires: deps.requires,
                pinnedResources: deps.resources,
                meta: item.meta,
                storage: hasStorageGrant(item.meta) ? loadScriptStorage(scriptId) : Object.create(null),
                token: generateScriptToken(scriptId, hostname, item.meta.connects, item.meta.grants, pageOrigin)
            });
        }
    }

    const matchingStyles = getMatchingUserStyles(targetUrl, { workspace }).styles;

    return {
        scripts: matchingScripts,
        styles: matchingStyles
    };
}

function parseHttpUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return { valid: false, hostname: '' };
    try {
        const parsed = new URL(targetUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return { valid: false, hostname: '' };
        }
        return { valid: true, hostname: parsed.hostname.toLowerCase() };
    } catch {
        return { valid: false, hostname: '' };
    }
}

function doesStyleMatchUrl(item, targetUrl, hostname) {
    if (!item || !item.meta) return false;
    if (item.meta.hasMozDoc && Array.isArray(item.meta.sections) && item.meta.sections.length > 0) {
        return item.meta.sections.some(section =>
            Array.isArray(section.conditions) && section.conditions.some(cond => matchesMozDocCondition(targetUrl, hostname, cond))
        );
    }
    return urlMatchesRule(targetUrl, item.meta);
}

function getUserContentSummary(targetUrl, options = {}) {
    const workspace = (options && typeof options.workspace === 'string') ? options.workspace : '';
    const urlInfo = parseHttpUrl(targetUrl);
    let enabledScriptsCount = 0;
    let enabledStylesCount = 0;
    let activeScriptsCount = 0;
    let activeStylesCount = 0;

    const scripts = loadedScripts.map((s) => {
        const enabled = !isItemDisabled('script', s.filename);
        const workspaceEnabled = isItemEnabledForWorkspace('script', s.filename, workspace);
        const hasWorkspaceOverride = typeof getWorkspaceOverride('script', s.filename, workspace) === 'boolean';
        const activeOnUrl = workspaceEnabled && urlInfo.valid && Boolean(s.meta && urlMatchesRule(targetUrl, s.meta));
        if (enabled) enabledScriptsCount++;
        if (activeOnUrl) activeScriptsCount++;
        return {
            name: s.name,
            filename: s.filename,
            version: (s.meta && s.meta.version) ? s.meta.version : '1.0',
            description: (s.meta && s.meta.description) ? s.meta.description : '',
            runAt: (s.meta && s.meta.runAt) ? s.meta.runAt : 'document-end',
            matches: (s.meta && Array.isArray(s.meta.matches)) ? [...s.meta.matches] : [],
            grants: (s.meta && Array.isArray(s.meta.grants)) ? [...s.meta.grants] : [],
            noframes: Boolean(s.meta && s.meta.noframes),
            updateUrl: (s.meta && s.meta.updateUrl) ? s.meta.updateUrl : '',
            downloadUrl: (s.meta && s.meta.downloadUrl) ? s.meta.downloadUrl : '',
            requiresCount: (s.meta && Array.isArray(s.meta.requires)) ? s.meta.requires.length : 0,
            resourcesCount: (s.meta && Array.isArray(s.meta.resources)) ? s.meta.resources.length : 0,
            enabled,
            workspaceEnabled,
            hasWorkspaceOverride,
            activeOnUrl,
            sentinelAudit: s.sentinelAudit || null
        };
    });

    const styles = loadedStyles.map((s) => {
        const enabled = !isItemDisabled('style', s.filename);
        const workspaceEnabled = isItemEnabledForWorkspace('style', s.filename, workspace);
        const hasWorkspaceOverride = typeof getWorkspaceOverride('style', s.filename, workspace) === 'boolean';
        const activeOnUrl = workspaceEnabled && urlInfo.valid && doesStyleMatchUrl(s, targetUrl, urlInfo.hostname);
        if (enabled) enabledStylesCount++;
        if (activeOnUrl) activeStylesCount++;
        return {
            name: s.name,
            filename: s.filename,
            version: (s.meta && s.meta.version) ? s.meta.version : '1.0',
            description: (s.meta && s.meta.description) ? s.meta.description : '',
            matches: (s.meta && Array.isArray(s.meta.matches)) ? [...s.meta.matches] : [],
            hasMozDoc: Boolean(s.meta && s.meta.hasMozDoc),
            enabled,
            workspaceEnabled,
            hasWorkspaceOverride,
            activeOnUrl,
            sentinelAudit: s.sentinelAudit || null
        };
    });

    return {
        workspace,
        scriptsCount: scripts.length,
        stylesCount: styles.length,
        enabledScriptsCount,
        enabledStylesCount,
        activeScriptsCount,
        activeStylesCount,
        scripts,
        styles
    };
}

module.exports = {
    configureLoader,
    getScriptsDir,
    getStylesDir,
    getLoadedScripts,
    getLoadedStyles,
    setLoadedContent,
    reloadScripts,
    reloadStyles,
    notifyRenderer,
    setupWatchers,
    closeWatchers,
    createTemplateFilesIfEmpty,
    getMatchingUserStyles,
    getMatchingUserContent,
    loadUserContentState,
    isItemDisabled,
    isItemEnabledForWorkspace,
    setWorkspaceItemOverride,
    setItemEnabled,
    deleteUserContentItem,
    resolveUserContentFilePath,
    getUserContentSummary
};
