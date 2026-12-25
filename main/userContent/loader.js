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

const defaultBaseDir = path.join(os.homedir(), '.config', 'mise-browser');
let scriptsDir = path.join(defaultBaseDir, 'scripts');
let stylesDir = path.join(defaultBaseDir, 'styles');
let cachedMainWindow = null;

let loadedScripts = [];
let loadedStyles = [];

let scriptsWatcher = null;
let stylesWatcher = null;
let debounceTimerScripts = null;
let debounceTimerStyles = null;

function configureLoader(configDir, mainWindow) {
    scriptsDir = path.join(configDir, 'scripts');
    stylesDir = path.join(configDir, 'styles');
    cachedMainWindow = mainWindow;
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
                    const { auditUserScript } = require('../sentinel/supplyChain/userscriptAudit');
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
                nextStyles.push({
                    name: meta.name,
                    filename: entry.name,
                    filePath,
                    css,
                    meta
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

function getMatchingUserStyles(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') {
        return { styles: [] };
    }

    let hostname = '';
    try {
        const parsed = new URL(targetUrl);
        hostname = parsed.hostname.toLowerCase();
    } catch {
        return { styles: [] };
    }

    const matchingStyles = [];
    for (const item of loadedStyles) {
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

function getMatchingUserContent(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') {
        return { scripts: [], styles: [] };
    }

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
        if (urlMatchesRule(targetUrl, item.meta)) {
            const scriptId = item.filename.replace(/\.js$/, '');
            matchingScripts.push({
                name: item.name,
                filename: item.filename,
                scriptId: scriptId,
                code: item.code,
                runAt: item.meta.runAt,
                meta: item.meta,
                storage: hasStorageGrant(item.meta) ? loadScriptStorage(scriptId) : Object.create(null),
                token: generateScriptToken(scriptId, hostname, item.meta.connects, item.meta.grants, pageOrigin)
            });
        }
    }

    const matchingStyles = getMatchingUserStyles(targetUrl).styles;

    return {
        scripts: matchingScripts,
        styles: matchingStyles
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
    getMatchingUserContent
};
