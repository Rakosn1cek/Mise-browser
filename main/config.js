const path = require('path');
const fs = require('fs');
const { app, dialog } = require('electron');

const DEFAULT_THEME_COLORS = {
    dark: {
        accent: '#7aa2f7',
        bg_main: '#1a1b26',
        bg_sidebar: '#16161e',
        text: '#c0caf5',
        sidebar_opacity: 100,
        overlay_opacity: 100
    },
    light: {
        accent: '#6d3b09',
        bg_main: '#e5e5e5',
        bg_sidebar: '#d4d4d4',
        text: '#1a1a1a',
        sidebar_opacity: 100,
        overlay_opacity: 100
    }
};

const DEFAULT_FILTER_LISTS = {
    easylist: true,
    easyprivacy: true,
    annoyances: false,
    social: false,
    custom_urls: []
};

const DEFAULT_CONFIG = {
    disable_gpu: false,
    background_throttling: true,
    smooth_scrolling: false,
    process_limit: 4,
    email_handler: 'system',
    search_engine: 'https://duckduckgo.com/?q=%s',
    spellchecker_language: 'en-GB',
    webrtc_policy: 'default_public_interface_only',
    theme: 'dark',
    webview_theme: 'dark',
    trusted_domains: ['accounts.google.com'],
    allow_local_certificates: true,
    trusted_certificates: [],
    tab_sleep_timeout_minutes: 15,
    sidebar_auto_collapse: true,
    show_status_bar: true,
    show_clock: true,
    clock_format: 'datetime',
    theme_colors: { ...DEFAULT_THEME_COLORS },
    enable_diagnostics: false,
    show_window_controls: false,
    external_notes_command: '',
    custom_search_aliases: {},
    doh_provider: 'off',
    doh_custom_url: '',
    startup_behavior: 'restore',
    last_seen_version: null,
    filter_lists: { ...DEFAULT_FILTER_LISTS },
    allow_local_documents: false,
    threat_protection: false,
    keep_history: true,
    media_offload_enabled: true,
    media_offload_quality: '1080p',
    media_offload_pause_tab: true
};

function resolveConfigDir() {
    try {
        if (app && typeof app.getPath === 'function') {
            return path.join(app.getPath('home'), '.config', 'mise-browser');
        }
    } catch (e) {}
    const home = process.env.HOME || process.env.USERPROFILE || '';
    return path.join(home, '.config', 'mise-browser');
}

const CONFIG_DIR = resolveConfigDir();
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

let cachedConfig = null;

// Writes to a temporary file and renames it over config.json. A plain write truncates
// the file first, so a concurrent loadBrowserConfig could read it empty, fall back to
// DEFAULT_CONFIG and have the next save persist those defaults over the user's settings.
// Synchronous on purpose: saves never interleave, so no update can be lost either.
function writeConfigFile(cfg, targetPath = CONFIG_PATH) {
    const tmpPath = `${targetPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 4), { encoding: 'utf-8', mode: 0o600 });
    if (process.platform !== 'win32' && typeof fs.chmodSync === 'function') {
        try { fs.chmodSync(tmpPath, 0o600); } catch (_) {}
    }
    fs.renameSync(tmpPath, targetPath);
    if (targetPath === CONFIG_PATH) {
        cachedConfig = null;
    }
}

function loadBrowserConfig(targetDir = CONFIG_DIR, targetPath = CONFIG_PATH) {
    if (targetPath === CONFIG_PATH && cachedConfig) {
        return { ...cachedConfig };
    }
    try {
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
        if (!fs.existsSync(targetPath)) {
            const initial = { ...DEFAULT_CONFIG };
            writeConfigFile(initial, targetPath);
            if (targetPath === CONFIG_PATH) {
                cachedConfig = initial;
            }
            return { ...initial };
        }
        const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8'));
        const loaded = {
            ...DEFAULT_CONFIG,
            ...parsed,
            email_handler: normalizeEmailHandler(parsed.email_handler || 'system'),
            spellchecker_language: parsed.spellchecker_language || 'en-GB',
            webrtc_policy: parsed.webrtc_policy || 'default_public_interface_only',
            webview_theme: parsed.webview_theme || 'dark',
            allow_local_certificates: typeof parsed.allow_local_certificates === 'boolean' ? parsed.allow_local_certificates : true,
            allow_local_documents: typeof parsed.allow_local_documents === 'boolean' ? parsed.allow_local_documents : false,
            threat_protection: typeof parsed.threat_protection === 'boolean' ? parsed.threat_protection : false,
            keep_history: typeof parsed.keep_history === 'boolean' ? parsed.keep_history : true,
            smooth_scrolling: typeof parsed.smooth_scrolling === 'boolean' ? parsed.smooth_scrolling : false,
            trusted_certificates: Array.isArray(parsed.trusted_certificates) ? parsed.trusted_certificates : [],
            doh_provider: parsed.doh_provider || 'off',
            doh_custom_url: typeof parsed.doh_custom_url === 'string' ? parsed.doh_custom_url : '',
            startup_behavior: ['restore', 'dashboard', 'new-tab'].includes(parsed.startup_behavior) ? parsed.startup_behavior : 'restore',
            filter_lists: {
                ...DEFAULT_FILTER_LISTS,
                ...(parsed.filter_lists && typeof parsed.filter_lists === 'object' && !Array.isArray(parsed.filter_lists) ? parsed.filter_lists : {})
            },
            media_offload_enabled: typeof parsed.media_offload_enabled === 'boolean' ? parsed.media_offload_enabled : true,
            media_offload_quality: ['best', '1080p', '720p', '480p'].includes(parsed.media_offload_quality) ? parsed.media_offload_quality : '1080p',
            media_offload_pause_tab: typeof parsed.media_offload_pause_tab === 'boolean' ? parsed.media_offload_pause_tab : true,
            theme_colors: {
                dark: { ...DEFAULT_THEME_COLORS.dark, ...(parsed.theme_colors?.dark || {}) },
                light: { ...DEFAULT_THEME_COLORS.light, ...(parsed.theme_colors?.light || {}) }
            }
        };
        if (targetPath === CONFIG_PATH) {
            cachedConfig = loaded;
        }
        return { ...loaded };
    } catch (e) {
        try {
            if (fs.existsSync(targetPath)) {
                const { backupCorruptFile } = require('./atomicFile');
                backupCorruptFile(targetPath);
            }
        } catch (_) {}
        return { ...DEFAULT_CONFIG };
    }
}

function restartApp(appRef = app) {
    if (appRef && typeof appRef.relaunch === 'function' && typeof appRef.quit === 'function') {
        appRef.relaunch();
        appRef.quit();
        return true;
    }
    return false;
}

function saveBrowserConfig(cfg, targetDir = CONFIG_DIR, targetPath = CONFIG_PATH) {
    try {
        const merged = { ...loadBrowserConfig(targetDir, targetPath), ...cfg };
        writeConfigFile(merged, targetPath);
        if (targetPath === CONFIG_PATH) {
            cachedConfig = merged;
        }
        restartApp();
        return true;
    } catch (e) {
        return false;
    }
}

function updateBrowserConfig(newCfg, targetDir = CONFIG_DIR, targetPath = CONFIG_PATH) {
    try {
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
        const existing = loadBrowserConfig(targetDir, targetPath);
        const merged = { ...existing, ...newCfg };
        writeConfigFile(merged, targetPath);
        if (targetPath === CONFIG_PATH) {
            cachedConfig = merged;
        }
        return { success: true, config: merged };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

function isValidHttpUrlTemplate(val) {
    if (typeof val !== 'string' || val.length > 2048) return false;
    try {
        const dummy = val.replace(/%[a-zA-Z]/g, 'query');
        const parsed = new URL(dummy);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch (e) {
        return false;
    }
}

function normalizeEmailHandler(handler) {
    if (!handler || typeof handler !== 'string') return 'system';
    if (handler === 'system') return 'system';
    try {
        const parsed = new URL(handler);
        const host = parsed.hostname.toLowerCase();
        if (host === 'mail.google.com') {
            if (parsed.hash.includes('compose') || parsed.searchParams.get('view') !== 'cm') {
                return 'https://mail.google.com/mail/?view=cm&fs=1&to=%t&su=%s&body=%b';
            }
        } else if (host === 'mail.zoho.eu') {
            if (parsed.searchParams.get('originalMode') === 'compose' || (!parsed.searchParams.has('ct') && !handler.includes('%m'))) {
                return 'https://mail.zoho.eu/zm/comp.do?ct=%m';
            }
        } else if (host === 'mail.zoho.com') {
            if (parsed.searchParams.get('originalMode') === 'compose' || (!parsed.searchParams.has('ct') && !handler.includes('%m'))) {
                return 'https://mail.zoho.com/zm/comp.do?ct=%m';
            }
        }
    } catch (_) {
        return handler;
    }
    return handler;
}

function buildEmailComposeUrl(template, { to = '', subject = '', body = '' } = {}) {
    if (!template || template === 'system') return null;

    let url = normalizeEmailHandler(template);
    const encTo = encodeURIComponent(to);
    const encSubject = encodeURIComponent(subject);
    const encBody = encodeURIComponent(body);

    const rawMailto = `mailto:${to}${subject || body ? '?' : ''}${subject ? `subject=${encSubject}` : ''}${subject && body ? '&' : ''}${body ? `body=${encBody}` : ''}`;
    const encMailto = encodeURIComponent(rawMailto);

    if (url.includes('%m')) {
        url = url.replace(/%m/g, encMailto);
    }

    if (url.includes('%t')) {
        url = url.replace(/%t/g, encTo);
    } else if (url.includes('%to')) {
        url = url.replace(/%to/g, encTo);
    } else if (to && !url.includes(encTo)) {
        if (url.includes('&subject=')) {
            url = url.replace('&subject=', `&to=${encTo}&subject=`);
        } else if (url.includes('?subject=')) {
            url = url.replace('?subject=', `?to=${encTo}&subject=`);
        } else if (url.includes('&su=')) {
            url = url.replace('&su=', `&to=${encTo}&su=`);
        } else if (url.includes('?su=')) {
            url = url.replace('?su=', `?to=${encTo}&su=`);
        }
    }

    if (url.includes('%s')) {
        url = url.replace(/%s/g, encSubject);
    }

    if (url.includes('%b')) {
        url = url.replace(/%b/g, encBody);
    }

    return url;
}

function validateThemeColors(tc) {
    if (!tc || typeof tc !== 'object' || Array.isArray(tc)) return false;
    const modes = Object.keys(tc);
    if (modes.length === 0) return false;
    const allowedModes = new Set(['dark', 'light']);
    const hexRegex = /^#[0-9a-fA-F]{6}$/;
    const colorKeys = new Set(['accent', 'bg_main', 'bg_sidebar', 'text']);
    const opacityKeys = new Set(['sidebar_opacity', 'overlay_opacity']);

    for (const mode of modes) {
        if (!allowedModes.has(mode)) return false;
        const modeObj = tc[mode];
        if (!modeObj || typeof modeObj !== 'object' || Array.isArray(modeObj)) return false;
        const props = Object.keys(modeObj);
        for (const prop of props) {
            const val = modeObj[prop];
            if (colorKeys.has(prop)) {
                if (typeof val !== 'string' || !hexRegex.test(val)) return false;
            } else if (opacityKeys.has(prop)) {
                if (!Number.isInteger(val) || val < 0 || val > 100) return false;
            } else {
                return false;
            }
        }
    }
    return true;
}

function validateCustomSearchAliases(aliases) {
    if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases)) return false;
    const entries = Object.entries(aliases);
    if (entries.length > 100) return false;
    const aliasKeyRegex = /^[A-Za-z0-9_-]{1,16}$/;
    for (const [key, val] of entries) {
        if (!aliasKeyRegex.test(key)) return false;
        if (!isValidHttpUrlTemplate(val)) return false;
    }
    return true;
}

function isPrivateOrLocalHost(hostname) {
    const host = String(hostname || '').toLowerCase().trim();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
        return true;
    }
    if (host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.')) {
        return true;
    }
    const match172 = host.match(/^172\.(\d+)\./);
    if (match172) {
        const secondOctet = parseInt(match172[1], 10);
        if (secondOctet >= 16 && secondOctet <= 31) return true;
    }
    return false;
}

function validateFilterLists(fl) {
    if (!fl || typeof fl !== 'object' || Array.isArray(fl)) return null;

    const boolKeys = ['easylist', 'easyprivacy', 'annoyances', 'social'];
    const result = {};

    for (const key of boolKeys) {
        if (key in fl) {
            if (typeof fl[key] !== 'boolean') return null;
            result[key] = fl[key];
        } else {
            result[key] = DEFAULT_FILTER_LISTS[key];
        }
    }

    const cleanUrls = [];
    if ('custom_urls' in fl) {
        if (!Array.isArray(fl.custom_urls)) return null;
        if (fl.custom_urls.length > 10) return null;

        for (const rawUrl of fl.custom_urls) {
            if (typeof rawUrl !== 'string' || rawUrl.length > 2048) return null;
            const trimmed = rawUrl.trim();
            if (!trimmed) continue;
            try {
                const parsed = new URL(trimmed);
                if (parsed.protocol !== 'https:') return null;
                if (!parsed.hostname || isPrivateOrLocalHost(parsed.hostname)) return null;
                cleanUrls.push(parsed.href);
            } catch (_) {
                return null;
            }
        }
    }
    result.custom_urls = cleanUrls;
    return result;
}

function validateConfigPatch(patch) {
    const clean = {};
    const rejected = [];

    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return { clean, rejected };
    }

    const defaultKeys = new Set(Object.keys(DEFAULT_CONFIG));

    for (const key of Object.keys(patch)) {
        if (!defaultKeys.has(key)) {
            rejected.push(key);
            continue;
        }

        const val = patch[key];

        if (key === 'external_notes_command') {
            rejected.push(key);
            continue;
        }

        switch (key) {
            case 'disable_gpu':
            case 'background_throttling':
            case 'smooth_scrolling':
            case 'sidebar_auto_collapse':
            case 'show_status_bar':
            case 'show_clock':
            case 'enable_diagnostics':
            case 'show_window_controls':
            case 'allow_local_documents':
            case 'threat_protection':
            case 'keep_history': {
                if (typeof val === 'boolean') {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'process_limit': {
                if (Number.isInteger(val) && val >= 1 && val <= 16) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'tab_sleep_timeout_minutes': {
                if (Number.isInteger(val) && val >= 0 && val <= 1440) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'theme':
            case 'webview_theme': {
                if (val === 'dark' || val === 'light') {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'startup_behavior': {
                if (['restore', 'dashboard', 'new-tab'].includes(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'webrtc_policy': {
                const validPolicies = new Set([
                    'default_public_interface_only',
                    'disable_non_proxied_udp',
                    'disabled',
                    'default'
                ]);
                if (typeof val === 'string' && validPolicies.has(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'clock_format': {
                if (val === 'datetime' || val === 'time' || val === 'seconds') {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'email_handler': {
                if (val === 'system' || isValidHttpUrlTemplate(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'spellchecker_language': {
                if (typeof val === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'last_seen_version': {
                if (val === null || (typeof val === 'string' && val.length <= 32)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'search_engine': {
                if (typeof val === 'string' && val.includes('%s') && isValidHttpUrlTemplate(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'trusted_domains': {
                if (Array.isArray(val) && val.length <= 200 && val.every(d => typeof d === 'string' && d.length <= 253)) {
                    clean[key] = [...val];
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'allow_local_certificates': {
                if (typeof val === 'boolean') {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'trusted_certificates': {
                if (Array.isArray(val) && val.length <= 200 && val.every(d => typeof d === 'string' && d.length <= 253)) {
                    clean[key] = [...val];
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'theme_colors': {
                if (validateThemeColors(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'custom_search_aliases': {
                if (validateCustomSearchAliases(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'doh_provider': {
                const validProviders = new Set(['off', 'quad9', 'mullvad', 'cloudflare', 'custom']);
                if (typeof val === 'string' && validProviders.has(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'doh_custom_url': {
                if (typeof val === 'string' && val.length <= 512) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'media_offload_enabled': {
                if (typeof val === 'boolean') {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'media_offload_quality': {
                const allowed = new Set(['best', '1080p', '720p', '480p']);
                if (typeof val === 'string' && allowed.has(val.toLowerCase())) {
                    clean[key] = val.toLowerCase();
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'media_offload_pause_tab': {
                if (typeof val === 'boolean') {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'filter_lists': {
                const validFl = validateFilterLists(val);
                if (validFl) {
                    clean[key] = validFl;
                } else {
                    rejected.push(key);
                }
                break;
            }

            default:
                rejected.push(key);
                break;
        }
    }

    return { clean, rejected };
}

async function handleExternalNotesPrompt(patch, clean, dialogRef) {
    if (patch && typeof patch === 'object' && Object.prototype.hasOwnProperty.call(patch, 'external_notes_command')) {
        const rawCmd = patch.external_notes_command;
        if (typeof rawCmd === 'string' && rawCmd.trim().length > 0) {
            if (dialogRef && typeof dialogRef.showMessageBox === 'function') {
                const result = await dialogRef.showMessageBox({
                    type: 'warning',
                    buttons: ['Cancel', 'Allow'],
                    message: `Allow external application command: ${rawCmd}`
                });
                if (result && (result.response === 1 || result === 1)) {
                    clean.external_notes_command = rawCmd;
                }
            }
        } else if (rawCmd === '') {
            clean.external_notes_command = '';
        }
    }
}

function registerConfigIpc(ipcMain, hooks = {}) {
    ipcMain.handle('get-browser-settings', async () => {
        return loadBrowserConfig();
    });

    ipcMain.handle('save-browser-settings', async (event, newCfg) => {
        const { clean, rejected } = validateConfigPatch(newCfg);
        if (rejected.length > 0) {
            console.warn('Rejected configuration keys:', rejected);
        }
        await handleExternalNotesPrompt(newCfg, clean, hooks.dialog || dialog);
        saveBrowserConfig(clean);
        return true;
    });

    ipcMain.handle('update-browser-settings', async (event, newCfg) => {
        try {
            const before = loadBrowserConfig();
            const { clean, rejected } = validateConfigPatch(newCfg);
            if (rejected.length > 0) {
                console.warn('Rejected configuration keys:', rejected);
            }
            await handleExternalNotesPrompt(newCfg, clean, hooks.dialog || dialog);
            const res = updateBrowserConfig(clean);
            if (!res.success) return false;
            const merged = res.config;
            const payload = clean || {};
            if (Object.prototype.hasOwnProperty.call(payload, 'trusted_domains') &&
                JSON.stringify(before.trusted_domains) !== JSON.stringify(merged.trusted_domains) &&
                Array.isArray(merged.trusted_domains) &&
                typeof hooks.onTrustedDomainsChange === 'function') {
                hooks.onTrustedDomainsChange(merged.trusted_domains);
            }
            if (Object.prototype.hasOwnProperty.call(payload, 'allow_local_certificates') &&
                before.allow_local_certificates !== merged.allow_local_certificates &&
                typeof hooks.onAllowLocalCertificatesChange === 'function') {
                hooks.onAllowLocalCertificatesChange(merged.allow_local_certificates);
            }
            if (Object.prototype.hasOwnProperty.call(payload, 'allow_local_documents') &&
                before.allow_local_documents !== merged.allow_local_documents &&
                typeof hooks.onAllowLocalDocumentsChange === 'function') {
                hooks.onAllowLocalDocumentsChange(merged.allow_local_documents);
            }
            if (Object.prototype.hasOwnProperty.call(payload, 'threat_protection') &&
                before.threat_protection !== merged.threat_protection &&
                typeof hooks.onThreatProtectionChange === 'function') {
                hooks.onThreatProtectionChange(merged.threat_protection);
            }
            if (Object.prototype.hasOwnProperty.call(payload, 'keep_history') &&
                before.keep_history !== merged.keep_history &&
                typeof hooks.onKeepHistoryChange === 'function') {
                hooks.onKeepHistoryChange(merged.keep_history);
            }
            if (Object.prototype.hasOwnProperty.call(payload, 'trusted_certificates') &&
                JSON.stringify(before.trusted_certificates) !== JSON.stringify(merged.trusted_certificates) &&
                Array.isArray(merged.trusted_certificates) &&
                typeof hooks.onTrustedCertificatesChange === 'function') {
                hooks.onTrustedCertificatesChange(merged.trusted_certificates);
            }
            if (Object.prototype.hasOwnProperty.call(payload, 'spellchecker_language') &&
                JSON.stringify(before.spellchecker_language) !== JSON.stringify(merged.spellchecker_language) &&
                merged.spellchecker_language !== undefined &&
                typeof hooks.onSpellcheckerChange === 'function') {
                hooks.onSpellcheckerChange(merged.spellchecker_language);
            }
            if (Object.prototype.hasOwnProperty.call(payload, 'enable_diagnostics') &&
                JSON.stringify(before.enable_diagnostics) !== JSON.stringify(merged.enable_diagnostics) &&
                merged.enable_diagnostics !== undefined &&
                typeof hooks.onDiagnosticsChange === 'function') {
                hooks.onDiagnosticsChange(merged.enable_diagnostics);
            }
            if (Object.prototype.hasOwnProperty.call(payload, 'webrtc_policy') &&
                JSON.stringify(before.webrtc_policy) !== JSON.stringify(merged.webrtc_policy) &&
                merged.webrtc_policy !== undefined &&
                typeof hooks.onWebRTCPolicyChange === 'function') {
                hooks.onWebRTCPolicyChange(merged.webrtc_policy);
            }
            const dohChanged = (Object.prototype.hasOwnProperty.call(payload, 'doh_provider') &&
                before.doh_provider !== merged.doh_provider) ||
                (Object.prototype.hasOwnProperty.call(payload, 'doh_custom_url') &&
                before.doh_custom_url !== merged.doh_custom_url);
            if (dohChanged && typeof hooks.onDoHChange === 'function') {
                hooks.onDoHChange(merged.doh_provider, merged.doh_custom_url);
            }
            const filterListsChanged = Object.prototype.hasOwnProperty.call(payload, 'filter_lists') &&
                JSON.stringify(before.filter_lists) !== JSON.stringify(merged.filter_lists);
            if (filterListsChanged && typeof hooks.onFilterListsChange === 'function') {
                hooks.onFilterListsChange(merged.filter_lists);
            }
            return true;
        } catch (e) {
            return false;
        }
    });
}

module.exports = {
    DEFAULT_THEME_COLORS,
    DEFAULT_FILTER_LISTS,
    DEFAULT_CONFIG,
    CONFIG_DIR,
    CONFIG_PATH,
    resolveConfigDir,
    writeConfigFile,
    loadBrowserConfig,
    saveBrowserConfig,
    updateBrowserConfig,
    registerConfigIpc,
    restartApp,
    validateConfigPatch,
    validateFilterLists,
    normalizeEmailHandler,
    buildEmailComposeUrl
};
