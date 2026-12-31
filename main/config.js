const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { app, dialog } = require('electron');
const { atomicWriteFileSync, backupCorruptFile } = require('./atomicFile');
const { isLocalOrPrivateHost } = require('./urlUtils');
const { isValidDoHUrl } = require('./dohResolver');
const policy = require('./policy');
const preferencesLock = require('./preferencesLock');
const { validateWorkspacePosturesMap } = require('./sentinel/postures');
const { createDefaultProxySettings, normaliseProxySettings, validateProxySettings } = require('./proxyManager');
const {
    VALID_SPONSORBLOCK_CATEGORIES,
    DEFAULT_SPONSORBLOCK_CATEGORIES,
    normaliseSponsorBlockCategories
} = require('./security/sponsorBlock');
const { VALID_PASSWORD_BRIDGE_PROVIDERS } = require('./passwordBridge');

const DEFAULT_THEME_COLORS = {
    dark: {
        accent: '#7aa2f7',
        bg_main: '#1a1b26',
        bg_sidebar: '#16161e',
        bg_overlay: '#16161e',
        text: '#c0caf5',
        sidebar_opacity: 100,
        overlay_opacity: 100,
        sidebar_blur: true,
        overlay_blur: true
    },
    light: {
        accent: '#6d3b09',
        bg_main: '#e5e5e5',
        bg_sidebar: '#d4d4d4',
        bg_overlay: '#d4d4d4',
        text: '#1a1a1a',
        sidebar_opacity: 100,
        overlay_opacity: 100,
        sidebar_blur: true,
        overlay_blur: true
    }
};

const DEFAULT_FILTER_LISTS = {
    easylist: true,
    easyprivacy: true,
    cookie_banners: false,
    annoyances: false,
    social: false,
    quick_fixes: false,
    custom_urls: []
};

const DEFAULT_SIDEBAR_BUTTONS = {
    top: ['back', 'forward', 'new-tab', 'split-view', 'workspaces'],
    bottom: ['pin-sidebar', 'reader-view', 'dark-reader', 'website-theme', 'notifications', 'preferences']
};

const VALID_SIDEBAR_BUTTON_IDS = new Set([
    'back',
    'forward',
    'new-tab',
    'split-view',
    'workspaces',
    'pin-sidebar',
    'reader-view',
    'dark-reader',
    'website-theme',
    'notifications',
    'preferences',
    'reload',
    'bookmarks',
    'history',
    'notes',
    'downloads',
    'command-palette',
    'zen-mode',
    'tui-mode'
]);

const DEFAULT_CONFIG = {
    disable_gpu: false,
    ignore_gpu_blocklist: false,
    background_throttling: true,
    smooth_scrolling: false,
    process_limit: 'auto',
    email_handler: 'system',
    search_engine: 'https://duckduckgo.com/?q=%s',
    spellchecker_language: 'en-GB',
    webrtc_policy: 'default_public_interface_only',
    theme: 'dark',
    webview_theme: 'dark',
    trusted_domains: ['accounts.google.com'],
    blocked_domains: [],
    allow_local_certificates: true,
    trusted_certificates: [],
    tab_sleep_timeout_minutes: 15,
    sidebar_auto_collapse: true,
    sidebar_width: 260,
    sidebar_buttons: {
        top: [...DEFAULT_SIDEBAR_BUTTONS.top],
        bottom: [...DEFAULT_SIDEBAR_BUTTONS.bottom]
    },
    show_status_bar: true,
    address_bar_position: 'bottom',
    show_clock: true,
    clock_format: 'datetime',
    theme_colors: { ...DEFAULT_THEME_COLORS },
    seasonal_theme: 'auto',
    enable_diagnostics: false,
    show_window_controls: false,
    external_notes_command: '',
    custom_search_aliases: {},
    doh_provider: 'off',
    doh_custom_url: '',
    startup_behavior: 'restore',
    switch_to_link_tab: true,
    last_seen_version: null,
    filter_lists: { ...DEFAULT_FILTER_LISTS },
    allow_local_documents: false,
    threat_protection: true,
    threat_shield_tier: 'standard',
    threat_shield_realtime_lookup: false,
    url_tracking_protection: false,
    youtube_ad_mitigation: false,
    sponsorblock_enabled: false,
    sponsorblock_categories: [...DEFAULT_SPONSORBLOCK_CATEGORIES],
    keep_history: true,
    media_offload_enabled: true,
    media_offload_quality: '1080p',
    media_offload_pause_tab: true,
    global_notifications_enabled: true,
    clear_cache_on_close: false,
    translation_enabled: false,
    translation_provider: 'libretranslate',
    translation_endpoint: 'http://localhost:5000',
    translation_target_language: 'en',
    translation_api_key: '',
    translation_warning_acknowledged: false,
    sentinel_enabled: true,
    sentinel_auto_quarantine: false,
    sentinel_os_av_enabled: false,
    sentinel_hash_reputation: false,
    sentinel_pkg_intel: false,
    sentinel_signed_feeds: false,
    sentinel_preclick_preview: false,
    sentinel_social_guard: false,
    sentinel_muted_rules: [],
    sentinel_workspace_postures: {},
    sentinel_status_badge: true,
    sentinel_onboarding_seen: false,
    mobile_sync_enabled: false,
    mobile_sync_port: 47890,
    mobile_sync_bind_address: '0.0.0.0',
    mobile_sync_device_name: '',
    mobile_sync_history: false,
    mobile_sync_inbox_mode: 'open',
    password_bridge_enabled: false,
    password_bridge_provider: 'bitwarden',
    password_bridge_custom_command: '',
    proxy_settings: createDefaultProxySettings()
};

const DEFAULT_CONFIG_KEYS = new Set(Object.keys(DEFAULT_CONFIG));
const VALID_STARTUP_BEHAVIORS = new Set(['restore', 'dashboard', 'new-tab']);
const VALID_ADDRESS_BAR_POSITIONS = new Set(['bottom', 'top', 'sidebar']);
const VALID_SEASONAL_THEMES = new Set(['auto', 'christmas', 'off']);
const SIDEBAR_WIDTH_MIN = 180;
const SIDEBAR_WIDTH_MAX = 420;
const SIDEBAR_WIDTH_DEFAULT = 260;

function clampSidebarWidth(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return SIDEBAR_WIDTH_DEFAULT;
    }
    return Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, Math.round(value)));
}

function normaliseSidebarButtons(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {
            top: [...DEFAULT_SIDEBAR_BUTTONS.top],
            bottom: [...DEFAULT_SIDEBAR_BUTTONS.bottom]
        };
    }

    const rawTop = Array.isArray(value.top) ? value.top : DEFAULT_SIDEBAR_BUTTONS.top;
    const rawBottom = Array.isArray(value.bottom) ? value.bottom : DEFAULT_SIDEBAR_BUTTONS.bottom;
    const seen = new Set();
    const top = [];
    const bottom = [];

    for (const id of rawTop) {
        if (typeof id === 'string' && VALID_SIDEBAR_BUTTON_IDS.has(id) && !seen.has(id)) {
            seen.add(id);
            top.push(id);
        }
    }

    for (const id of rawBottom) {
        if (typeof id === 'string' && VALID_SIDEBAR_BUTTON_IDS.has(id) && !seen.has(id)) {
            seen.add(id);
            bottom.push(id);
        }
    }

    return { top, bottom };
}
const VALID_WEBRTC_POLICIES = new Set([
    'default_public_interface_only',
    'disable_non_proxied_udp',
    'disabled',
    'default'
]);
const VALID_DOH_PROVIDERS = new Set(['off', 'quad9', 'mullvad', 'cloudflare', 'custom']);
const VALID_MEDIA_QUALITIES = new Set(['best', '1080p', '720p', '480p']);
const VALID_TRANSLATION_PROVIDERS = new Set(['libretranslate', 'custom', 'lingva', 'mozhi', 'google_scrubbed']);
const VALID_THREAT_TIERS = new Set(['standard', 'strict']);
const TRANSLATION_LANG_REGEX = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const ALLOWED_THEME_MODES = new Set(['dark', 'light']);
const THEME_HEX_REGEX = /^#[0-9a-fA-F]{6}$/;
const THEME_COLOR_KEYS = new Set(['accent', 'bg_main', 'bg_sidebar', 'bg_overlay', 'text']);
const THEME_OPACITY_KEYS = new Set(['sidebar_opacity', 'overlay_opacity']);
const THEME_BOOL_KEYS = new Set(['sidebar_blur', 'overlay_blur']);
const SEARCH_ALIAS_KEY_REGEX = /^[A-Za-z0-9_-]{1,16}$/;
const FILTER_LIST_BOOL_KEYS = ['easylist', 'easyprivacy', 'cookie_banners', 'annoyances', 'social', 'quick_fixes'];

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

function applySystemPolicy(cfg) {
    const sysPolicy = policy.getSystemPolicy({ validatePatch: validateConfigPatch });
    if (!sysPolicy.loaded || !sysPolicy.policies) {
        return { ...cfg };
    }
    return { ...cfg, ...sysPolicy.policies };
}

function stripManagedKeys(cfg) {
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return {};
    const stripped = {};
    for (const key of Object.keys(cfg)) {
        if (!policy.isManagedKey(key, { validatePatch: validateConfigPatch })) {
            stripped[key] = cfg[key];
        }
    }
    return stripped;
}

function getManagedConfigKeys() {
    return policy.getManagedKeys({ validatePatch: validateConfigPatch });
}

function resetConfigCacheForTesting() {
    cachedConfig = null;
}

// Writes to a temporary file and renames it over config.json. A plain write truncates
// the file first, so a concurrent loadBrowserConfig could read it empty, fall back to
// DEFAULT_CONFIG and have the next save persist those defaults over the user's settings.
// Synchronous on purpose: saves never interleave, so no update can be lost either.
function writeConfigFile(cfg, targetPath = CONFIG_PATH) {
    atomicWriteFileSync(targetPath, JSON.stringify(cfg, null, 4), { mode: 0o600 });
    if (targetPath === CONFIG_PATH) {
        cachedConfig = null;
    }
}

function loadBrowserConfig(targetDir = CONFIG_DIR, targetPath = CONFIG_PATH) {
    if (targetPath === CONFIG_PATH && cachedConfig) {
        return applySystemPolicy(cachedConfig);
    }
    try {
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
        if (!fs.existsSync(targetPath)) {
            const initial = { ...DEFAULT_CONFIG };
            writeConfigFile(initial, targetPath);
            if (targetPath === CONFIG_PATH) {
                cachedConfig = initial;
            }
            return applySystemPolicy(initial);
        }
        const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8'));
        const loaded = {
            ...DEFAULT_CONFIG,
            ...parsed,
            ignore_gpu_blocklist: typeof parsed.ignore_gpu_blocklist === 'boolean' ? parsed.ignore_gpu_blocklist : false,
            process_limit: (parsed.process_limit === 'auto' || (Number.isInteger(parsed.process_limit) && parsed.process_limit >= 1 && parsed.process_limit <= 16))
                ? parsed.process_limit
                : DEFAULT_CONFIG.process_limit,
            email_handler: normalizeEmailHandler(parsed.email_handler || 'system'),
            spellchecker_language: parsed.spellchecker_language || 'en-GB',
            webrtc_policy: parsed.webrtc_policy || 'default_public_interface_only',
            webview_theme: parsed.webview_theme || 'dark',
            allow_local_certificates: typeof parsed.allow_local_certificates === 'boolean' ? parsed.allow_local_certificates : true,
            allow_local_documents: typeof parsed.allow_local_documents === 'boolean' ? parsed.allow_local_documents : false,
            threat_protection: typeof parsed.threat_protection === 'boolean' ? parsed.threat_protection : true,
            threat_shield_tier: VALID_THREAT_TIERS.has(parsed.threat_shield_tier) ? parsed.threat_shield_tier : 'standard',
            threat_shield_realtime_lookup: typeof parsed.threat_shield_realtime_lookup === 'boolean' ? parsed.threat_shield_realtime_lookup : false,
            url_tracking_protection: typeof parsed.url_tracking_protection === 'boolean' ? parsed.url_tracking_protection : false,
            youtube_ad_mitigation: typeof parsed.youtube_ad_mitigation === 'boolean' ? parsed.youtube_ad_mitigation : false,
            sponsorblock_enabled: typeof parsed.sponsorblock_enabled === 'boolean' ? parsed.sponsorblock_enabled : false,
            sponsorblock_categories: Array.isArray(parsed.sponsorblock_categories)
                ? normaliseSponsorBlockCategories(parsed.sponsorblock_categories)
                : [...DEFAULT_SPONSORBLOCK_CATEGORIES],
            password_bridge_enabled: typeof parsed.password_bridge_enabled === 'boolean' ? parsed.password_bridge_enabled : false,
            password_bridge_provider: VALID_PASSWORD_BRIDGE_PROVIDERS.includes(parsed.password_bridge_provider)
                ? parsed.password_bridge_provider
                : 'bitwarden',
            password_bridge_custom_command: typeof parsed.password_bridge_custom_command === 'string' && !/[\r\n\0]/.test(parsed.password_bridge_custom_command)
                ? parsed.password_bridge_custom_command.trim().slice(0, 512)
                : '',
            keep_history: typeof parsed.keep_history === 'boolean' ? parsed.keep_history : true,
            smooth_scrolling: typeof parsed.smooth_scrolling === 'boolean' ? parsed.smooth_scrolling : false,
            blocked_domains: Array.isArray(parsed.blocked_domains) ? parsed.blocked_domains : [],
            trusted_certificates: Array.isArray(parsed.trusted_certificates) ? parsed.trusted_certificates : [],
            doh_provider: parsed.doh_provider || 'off',
            doh_custom_url: typeof parsed.doh_custom_url === 'string' ? parsed.doh_custom_url : '',
            startup_behavior: VALID_STARTUP_BEHAVIORS.has(parsed.startup_behavior) ? parsed.startup_behavior : 'restore',
            address_bar_position: VALID_ADDRESS_BAR_POSITIONS.has(parsed.address_bar_position)
                ? parsed.address_bar_position
                : DEFAULT_CONFIG.address_bar_position,
            seasonal_theme: VALID_SEASONAL_THEMES.has(parsed.seasonal_theme)
                ? parsed.seasonal_theme
                : DEFAULT_CONFIG.seasonal_theme,
            sidebar_width: clampSidebarWidth(parsed.sidebar_width),
            sidebar_buttons: normaliseSidebarButtons(parsed.sidebar_buttons),
            switch_to_link_tab: typeof parsed.switch_to_link_tab === 'boolean' ? parsed.switch_to_link_tab : true,
            filter_lists: {
                ...DEFAULT_FILTER_LISTS,
                ...(parsed.filter_lists && typeof parsed.filter_lists === 'object' && !Array.isArray(parsed.filter_lists) ? parsed.filter_lists : {})
            },
            media_offload_enabled: typeof parsed.media_offload_enabled === 'boolean' ? parsed.media_offload_enabled : true,
            media_offload_quality: VALID_MEDIA_QUALITIES.has(parsed.media_offload_quality) ? parsed.media_offload_quality : '1080p',
            media_offload_pause_tab: typeof parsed.media_offload_pause_tab === 'boolean' ? parsed.media_offload_pause_tab : true,
            global_notifications_enabled: typeof parsed.global_notifications_enabled === 'boolean' ? parsed.global_notifications_enabled : true,
            clear_cache_on_close: typeof parsed.clear_cache_on_close === 'boolean' ? parsed.clear_cache_on_close : false,
            translation_enabled: typeof parsed.translation_enabled === 'boolean' ? parsed.translation_enabled : false,
            translation_provider: VALID_TRANSLATION_PROVIDERS.has(parsed.translation_provider) ? parsed.translation_provider : 'libretranslate',
            translation_endpoint: (() => {
                const validEndpoint = validateTranslationEndpoint(parsed.translation_endpoint);
                return validEndpoint !== null ? validEndpoint : DEFAULT_CONFIG.translation_endpoint;
            })(),
            translation_target_language: (typeof parsed.translation_target_language === 'string' && TRANSLATION_LANG_REGEX.test(parsed.translation_target_language))
                ? parsed.translation_target_language
                : DEFAULT_CONFIG.translation_target_language,
            translation_api_key: typeof parsed.translation_api_key === 'string' ? parsed.translation_api_key.trim().slice(0, 256) : '',
            translation_warning_acknowledged: typeof parsed.translation_warning_acknowledged === 'boolean' ? parsed.translation_warning_acknowledged : false,
            sentinel_workspace_postures: (() => {
                const res = validateWorkspacePosturesMap(parsed.sentinel_workspace_postures);
                return res.valid ? res.value : {};
            })(),
            sentinel_status_badge: typeof parsed.sentinel_status_badge === 'boolean' ? parsed.sentinel_status_badge : true,
            sentinel_onboarding_seen: typeof parsed.sentinel_onboarding_seen === 'boolean' ? parsed.sentinel_onboarding_seen : false,
            theme_colors: {
                dark: { ...DEFAULT_THEME_COLORS.dark, ...(parsed.theme_colors?.dark || {}) },
                light: { ...DEFAULT_THEME_COLORS.light, ...(parsed.theme_colors?.light || {}) }
            },
            proxy_settings: normaliseProxySettings(parsed.proxy_settings)
        };
        if (targetPath === CONFIG_PATH) {
            cachedConfig = loaded;
        }
        return applySystemPolicy(loaded);
    } catch (e) {
        try {
            if (fs.existsSync(targetPath)) {
                backupCorruptFile(targetPath);
            }
        } catch (_) {}
        return applySystemPolicy(DEFAULT_CONFIG);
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
        const writablePatch = stripManagedKeys(cfg);
        const merged = { ...loadBrowserConfig(targetDir, targetPath), ...writablePatch };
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
        const writablePatch = stripManagedKeys(newCfg);
        const merged = { ...existing, ...writablePatch };
        writeConfigFile(merged, targetPath);
        if (targetPath === CONFIG_PATH) {
            cachedConfig = merged;
        }
        return { success: true, config: applySystemPolicy(merged) };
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

function validateTranslationEndpoint(val) {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    if (trimmed === '') return '';
    if (trimmed.length > 512) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (!parsed.hostname) return null;
        if (parsed.username || parsed.password) return null;
        return trimmed.replace(/\/+$/, '');
    } catch (_) {
        return null;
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

    for (const mode of modes) {
        if (!ALLOWED_THEME_MODES.has(mode)) return false;
        const modeObj = tc[mode];
        if (!modeObj || typeof modeObj !== 'object' || Array.isArray(modeObj)) return false;
        const props = Object.keys(modeObj);
        for (const prop of props) {
            const val = modeObj[prop];
            if (THEME_COLOR_KEYS.has(prop)) {
                if (typeof val !== 'string' || !THEME_HEX_REGEX.test(val)) return false;
            } else if (THEME_OPACITY_KEYS.has(prop)) {
                if (!Number.isInteger(val) || val < 0 || val > 100) return false;
            } else if (THEME_BOOL_KEYS.has(prop)) {
                if (typeof val !== 'boolean') return false;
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
    for (const [key, val] of entries) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
        if (!SEARCH_ALIAS_KEY_REGEX.test(key)) return false;
        if (!isValidHttpUrlTemplate(val)) return false;
    }
    return true;
}

function validateFilterLists(fl) {
    if (!fl || typeof fl !== 'object' || Array.isArray(fl)) return null;

    const result = {};

    for (const key of FILTER_LIST_BOOL_KEYS) {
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
                if (!parsed.hostname || isLocalOrPrivateHost(parsed.hostname)) return null;
                cleanUrls.push(parsed.href);
            } catch (_) {
                return null;
            }
        }
    }
    result.custom_urls = cleanUrls;
    return result;
}

function validateConfigPatch(patch, options = {}) {
    const clean = {};
    const rejected = [];
    const managedRejected = [];
    const lockedRejected = [];
    const ignorePolicy = Boolean(options && options.ignorePolicy);
    const enforceLock = Boolean(options && options.enforceLock);

    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return { clean, rejected, managedRejected, lockedRejected };
    }

    for (const key of Object.keys(patch)) {
        if (!DEFAULT_CONFIG_KEYS.has(key)) {
            rejected.push(key);
            continue;
        }

        if (!ignorePolicy && policy.isManagedKey(key, { validatePatch: validateConfigPatch })) {
            rejected.push(key);
            managedRejected.push(key);
            continue;
        }

        if (enforceLock && preferencesLock.isConfigKeyLocked(key)) {
            rejected.push(key);
            lockedRejected.push(key);
            continue;
        }

        const val = patch[key];

        if (key === 'external_notes_command') {
            rejected.push(key);
            continue;
        }

        switch (key) {
            case 'disable_gpu':
            case 'ignore_gpu_blocklist':
            case 'background_throttling':
            case 'smooth_scrolling':
            case 'sidebar_auto_collapse':
            case 'switch_to_link_tab':
            case 'show_status_bar':
            case 'show_clock':
            case 'enable_diagnostics':
            case 'show_window_controls':
            case 'allow_local_documents':
            case 'threat_protection':
            case 'threat_shield_realtime_lookup':
            case 'url_tracking_protection':
            case 'youtube_ad_mitigation':
            case 'sponsorblock_enabled':
            case 'keep_history':
            case 'global_notifications_enabled':
            case 'clear_cache_on_close':
            case 'translation_enabled':
            case 'translation_warning_acknowledged':
            case 'mobile_sync_enabled':
            case 'mobile_sync_history':
            case 'password_bridge_enabled': {
                if (typeof val === 'boolean') {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'threat_shield_tier': {
                if (VALID_THREAT_TIERS.has(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'sponsorblock_categories': {
                if (!Array.isArray(val) || !val.every(item => typeof item === 'string' && VALID_SPONSORBLOCK_CATEGORIES.includes(item))) {
                    rejected.push(key);
                } else {
                    clean[key] = normaliseSponsorBlockCategories(val);
                }
                break;
            }

            case 'process_limit': {
                if (val === 'auto' || (Number.isInteger(val) && val >= 1 && val <= 16)) {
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
                if (VALID_STARTUP_BEHAVIORS.has(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'address_bar_position': {
                if (typeof val === 'string' && VALID_ADDRESS_BAR_POSITIONS.has(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'seasonal_theme': {
                if (typeof val === 'string' && VALID_SEASONAL_THEMES.has(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'sidebar_width': {
                if (typeof val === 'number' && Number.isFinite(val)) {
                    clean[key] = clampSidebarWidth(val);
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'sidebar_buttons': {
                const isPlainObject = Boolean(val && typeof val === 'object' && !Array.isArray(val));
                const hasTop = isPlainObject && Object.hasOwn(val, 'top');
                const hasBottom = isPlainObject && Object.hasOwn(val, 'bottom');
                const validArrays = isPlainObject &&
                    (hasTop || hasBottom) &&
                    (!hasTop || Array.isArray(val.top)) &&
                    (!hasBottom || Array.isArray(val.bottom));
                if (validArrays) {
                    clean[key] = normaliseSidebarButtons(val);
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'webrtc_policy': {
                if (typeof val === 'string' && VALID_WEBRTC_POLICIES.has(val)) {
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
                if (typeof val === 'string' && val.length <= 32 && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(val)) {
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

            case 'mobile_sync_port': {
                if (Number.isInteger(val) && (val === 0 || (val >= 1024 && val <= 65535))) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'mobile_sync_bind_address': {
                if (typeof val === 'string') {
                    const trimmed = val.trim();
                    if (trimmed === '0.0.0.0' || trimmed === 'tailscale' || /^\d{1,3}(\.\d{1,3}){3}$/.test(trimmed)) {
                        clean[key] = trimmed;
                    } else {
                        rejected.push(key);
                    }
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'mobile_sync_device_name': {
                if (typeof val === 'string') {
                    clean[key] = val
                        .replace(/[\x00-\x1f\x7f]/g, ' ')
                        .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
                        .replace(/\s+/g, ' ')
                        .trim()
                        .slice(0, 64);
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'password_bridge_provider': {
                if (typeof val === 'string' && VALID_PASSWORD_BRIDGE_PROVIDERS.includes(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'password_bridge_custom_command': {
                if (typeof val === 'string' && val.length <= 512 && !/[\r\n\0]/.test(val)) {
                    clean[key] = val.trim();
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'mobile_sync_inbox_mode': {
                if (val === 'open' || val === 'queue') {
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
                if (Array.isArray(val) && val.length <= 200 && val.every(d => typeof d === 'string' && d.length <= 253 && !/[\s\u0000-\u001f\u007f*$#@^|/\\]/.test(d))) {
                    clean[key] = [...val];
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'blocked_domains': {
                if (Array.isArray(val) && val.length <= 500 && val.every(d => typeof d === 'string' && d.length <= 253 && !/[\s\u0000-\u001f\u007f*$#@^|/\\]/.test(d))) {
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

            case 'sentinel_enabled':
            case 'sentinel_auto_quarantine':
            case 'sentinel_os_av_enabled':
            case 'sentinel_hash_reputation':
            case 'sentinel_pkg_intel':
            case 'sentinel_signed_feeds':
            case 'sentinel_preclick_preview':
            case 'sentinel_social_guard':
            case 'sentinel_status_badge':
            case 'sentinel_onboarding_seen': {
                if (typeof val === 'boolean') {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'sentinel_workspace_postures': {
                const res = validateWorkspacePosturesMap(val);
                if (res.valid) {
                    clean[key] = res.value;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'sentinel_muted_rules': {
                if (Array.isArray(val) && val.length <= 200 && val.every((r) => typeof r === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(r))) {
                    clean[key] = [...val];
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'doh_provider': {
                if (typeof val === 'string' && VALID_DOH_PROVIDERS.has(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'doh_custom_url': {
                if (val === '' || isValidDoHUrl(val)) {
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
                if (typeof val === 'string' && VALID_MEDIA_QUALITIES.has(val.toLowerCase())) {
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

            case 'translation_provider': {
                if (typeof val === 'string' && VALID_TRANSLATION_PROVIDERS.has(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'translation_endpoint': {
                const validEndpoint = validateTranslationEndpoint(val);
                if (validEndpoint !== null) {
                    clean[key] = validEndpoint;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'translation_target_language': {
                if (typeof val === 'string' && TRANSLATION_LANG_REGEX.test(val)) {
                    clean[key] = val;
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'translation_api_key': {
                if (typeof val === 'string' && val.length <= 256) {
                    clean[key] = val.trim();
                } else {
                    rejected.push(key);
                }
                break;
            }

            case 'proxy_settings': {
                const res = validateProxySettings(val);
                if (res.valid) {
                    clean[key] = res.value;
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

    return { clean, rejected, managedRejected, lockedRejected };
}

async function handleExternalNotesPrompt(patch, clean, dialogRef) {
    if (patch && typeof patch === 'object' && Object.hasOwn(patch, 'external_notes_command')) {
        const rawCmd = patch.external_notes_command;
        if (typeof rawCmd === 'string' && rawCmd.trim().length > 0) {
            const safeCmd = rawCmd.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 512);
            if (!safeCmd) return;
            if (dialogRef && typeof dialogRef.showMessageBox === 'function') {
                const result = await dialogRef.showMessageBox({
                    type: 'warning',
                    buttons: ['Cancel', 'Allow'],
                    defaultId: 0,
                    cancelId: 0,
                    message: `Allow external application command: ${safeCmd}`
                });
                if (result && (result.response === 1 || result === 1)) {
                    clean.external_notes_command = safeCmd;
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

    ipcMain.handle('get-system-policy-status', async () => {
        const sysPolicy = policy.getSystemPolicy({ validatePatch: validateConfigPatch });
        return {
            managedKeys: sysPolicy.managedKeys,
            loaded: sysPolicy.loaded,
            path: sysPolicy.path
        };
    });

    preferencesLock.registerPreferencesLockIpc(ipcMain);

    ipcMain.handle('get-adaptive-engine-profile', async () => {
        const cfg = loadBrowserConfig();
        return computeAdaptiveEngineProfile({
            totalMemBytes: os.totalmem(),
            cpuCount: (os.cpus() || []).length,
            platform: process.platform,
            cfg
        });
    });

    ipcMain.handle('save-browser-settings', async (event, newCfg) => {
        const { clean, rejected, managedRejected, lockedRejected } = validateConfigPatch(newCfg, { enforceLock: true });
        if (rejected.length > 0) {
            console.warn('Rejected configuration keys:', rejected);
        }
        await handleExternalNotesPrompt(newCfg, clean, hooks.dialog || dialog);
        if (Object.keys(clean).length === 0 && (managedRejected.length > 0 || lockedRejected.length > 0)) {
            return false;
        }
        saveBrowserConfig(clean);
        return true;
    });

    ipcMain.handle('update-browser-settings', async (event, newCfg) => {
        try {
            const before = loadBrowserConfig();
            const { clean, rejected, managedRejected, lockedRejected } = validateConfigPatch(newCfg, { enforceLock: true });
            if (rejected.length > 0) {
                console.warn('Rejected configuration keys:', rejected);
            }
            await handleExternalNotesPrompt(newCfg, clean, hooks.dialog || dialog);
            if (Object.keys(clean).length === 0 && (managedRejected.length > 0 || lockedRejected.length > 0)) {
                return false;
            }
            const res = updateBrowserConfig(clean);
            if (!res.success) return false;
            const merged = res.config;
            const payload = clean || {};
            if (Object.hasOwn(payload, 'trusted_domains') &&
                JSON.stringify(before.trusted_domains) !== JSON.stringify(merged.trusted_domains) &&
                Array.isArray(merged.trusted_domains) &&
                typeof hooks.onTrustedDomainsChange === 'function') {
                hooks.onTrustedDomainsChange(merged.trusted_domains);
            }
            if (Object.hasOwn(payload, 'blocked_domains') &&
                JSON.stringify(before.blocked_domains) !== JSON.stringify(merged.blocked_domains) &&
                Array.isArray(merged.blocked_domains) &&
                typeof hooks.onBlockedDomainsChange === 'function') {
                hooks.onBlockedDomainsChange(merged.blocked_domains);
            }
            if (Object.hasOwn(payload, 'allow_local_certificates') &&
                before.allow_local_certificates !== merged.allow_local_certificates &&
                typeof hooks.onAllowLocalCertificatesChange === 'function') {
                hooks.onAllowLocalCertificatesChange(merged.allow_local_certificates);
            }
            if (Object.hasOwn(payload, 'allow_local_documents') &&
                before.allow_local_documents !== merged.allow_local_documents &&
                typeof hooks.onAllowLocalDocumentsChange === 'function') {
                hooks.onAllowLocalDocumentsChange(merged.allow_local_documents);
            }
            if (Object.hasOwn(payload, 'threat_protection') &&
                before.threat_protection !== merged.threat_protection &&
                typeof hooks.onThreatProtectionChange === 'function') {
                hooks.onThreatProtectionChange(merged.threat_protection);
            }
            if (Object.hasOwn(payload, 'threat_shield_tier') &&
                before.threat_shield_tier !== merged.threat_shield_tier &&
                typeof hooks.onThreatShieldTierChange === 'function') {
                hooks.onThreatShieldTierChange(merged.threat_shield_tier);
            }
            if (Object.hasOwn(payload, 'threat_shield_realtime_lookup') &&
                before.threat_shield_realtime_lookup !== merged.threat_shield_realtime_lookup &&
                typeof hooks.onThreatRealtimeLookupChange === 'function') {
                hooks.onThreatRealtimeLookupChange(merged.threat_shield_realtime_lookup);
            }
            if (Object.hasOwn(payload, 'url_tracking_protection') &&
                before.url_tracking_protection !== merged.url_tracking_protection &&
                typeof hooks.onUrlTrackingProtectionChange === 'function') {
                hooks.onUrlTrackingProtectionChange(merged.url_tracking_protection);
            }
            if (Object.hasOwn(payload, 'keep_history') &&
                before.keep_history !== merged.keep_history &&
                typeof hooks.onKeepHistoryChange === 'function') {
                hooks.onKeepHistoryChange(merged.keep_history);
            }
            if (Object.hasOwn(payload, 'trusted_certificates') &&
                JSON.stringify(before.trusted_certificates) !== JSON.stringify(merged.trusted_certificates) &&
                Array.isArray(merged.trusted_certificates) &&
                typeof hooks.onTrustedCertificatesChange === 'function') {
                hooks.onTrustedCertificatesChange(merged.trusted_certificates);
            }
            if (Object.hasOwn(payload, 'spellchecker_language') &&
                JSON.stringify(before.spellchecker_language) !== JSON.stringify(merged.spellchecker_language) &&
                merged.spellchecker_language !== undefined &&
                typeof hooks.onSpellcheckerChange === 'function') {
                hooks.onSpellcheckerChange(merged.spellchecker_language);
            }
            if (Object.hasOwn(payload, 'enable_diagnostics') &&
                JSON.stringify(before.enable_diagnostics) !== JSON.stringify(merged.enable_diagnostics) &&
                merged.enable_diagnostics !== undefined &&
                typeof hooks.onDiagnosticsChange === 'function') {
                hooks.onDiagnosticsChange(merged.enable_diagnostics);
            }
            if (Object.hasOwn(payload, 'webrtc_policy') &&
                JSON.stringify(before.webrtc_policy) !== JSON.stringify(merged.webrtc_policy) &&
                merged.webrtc_policy !== undefined &&
                typeof hooks.onWebRTCPolicyChange === 'function') {
                hooks.onWebRTCPolicyChange(merged.webrtc_policy);
            }
            const dohChanged = (Object.hasOwn(payload, 'doh_provider') &&
                before.doh_provider !== merged.doh_provider) ||
                (Object.hasOwn(payload, 'doh_custom_url') &&
                before.doh_custom_url !== merged.doh_custom_url);
            if (dohChanged && typeof hooks.onDoHChange === 'function') {
                hooks.onDoHChange(merged.doh_provider, merged.doh_custom_url);
            }
            const filterListsChanged = Object.hasOwn(payload, 'filter_lists') &&
                JSON.stringify(before.filter_lists) !== JSON.stringify(merged.filter_lists);
            if (filterListsChanged && typeof hooks.onFilterListsChange === 'function') {
                hooks.onFilterListsChange(merged.filter_lists);
            }
            if (Object.hasOwn(payload, 'global_notifications_enabled') &&
                before.global_notifications_enabled !== merged.global_notifications_enabled &&
                typeof hooks.onGlobalNotificationsChange === 'function') {
                hooks.onGlobalNotificationsChange(merged.global_notifications_enabled);
            }
            const proxyChanged = Object.hasOwn(payload, 'proxy_settings') &&
                JSON.stringify(before.proxy_settings) !== JSON.stringify(merged.proxy_settings);
            if (proxyChanged && typeof hooks.onProxySettingsChange === 'function') {
                hooks.onProxySettingsChange(merged.proxy_settings);
            }
            return true;
        } catch (e) {
            return false;
        }
    });
}

function computeAdaptiveEngineProfile({ totalMemBytes, cpuCount, platform, cfg } = {}) {
    const totalMemGB = (Number(totalMemBytes) || 0) / (1024 ** 3);
    const cores = Math.max(1, Number(cpuCount) || 2);
    let tier = 'balanced';
    let gpuMemMb = 512;
    let defaultProcessLimit = 4;
    let diskCacheBytes = 512 * 1024 * 1024;
    let mediaCacheBytes = 128 * 1024 * 1024;

    if (totalMemGB > 0 && totalMemGB <= 4.5) {
        tier = 'low';
        gpuMemMb = 256;
        defaultProcessLimit = 2;
        diskCacheBytes = 256 * 1024 * 1024;
        mediaCacheBytes = 64 * 1024 * 1024;
    } else if (totalMemGB > 8.5) {
        tier = 'high';
        gpuMemMb = 1024;
        defaultProcessLimit = Math.min(8, Math.max(4, Math.floor(cores / 2)));
        diskCacheBytes = 1024 * 1024 * 1024;
        mediaCacheBytes = 256 * 1024 * 1024;
    }

    const hasManualLimit = Boolean(cfg && Number.isInteger(cfg.process_limit) && cfg.process_limit >= 1 && cfg.process_limit <= 16);
    const processLimit = hasManualLimit ? cfg.process_limit : defaultProcessLimit;

    return {
        tier,
        platform: platform || process.platform,
        gpuMemMb,
        defaultProcessLimit,
        processLimit,
        isAutoProcessLimit: !hasManualLimit,
        diskCacheBytes,
        mediaCacheBytes
    };
}

function shouldEnableTransparentWindow(cfg) {
    const darkOpacity = cfg?.theme_colors?.dark?.sidebar_opacity ?? DEFAULT_THEME_COLORS.dark.sidebar_opacity;
    const lightOpacity = cfg?.theme_colors?.light?.sidebar_opacity ?? DEFAULT_THEME_COLORS.light.sidebar_opacity;
    return Number(darkOpacity) < 100 || Number(lightOpacity) < 100;
}

module.exports = {
    DEFAULT_THEME_COLORS,
    DEFAULT_FILTER_LISTS,
    DEFAULT_SIDEBAR_BUTTONS,
    VALID_SIDEBAR_BUTTON_IDS,
    DEFAULT_CONFIG,
    VALID_SPONSORBLOCK_CATEGORIES,
    DEFAULT_SPONSORBLOCK_CATEGORIES,
    VALID_PASSWORD_BRIDGE_PROVIDERS,
    VALID_SEASONAL_THEMES,
    SIDEBAR_WIDTH_MIN,
    SIDEBAR_WIDTH_MAX,
    SIDEBAR_WIDTH_DEFAULT,
    clampSidebarWidth,
    normaliseSidebarButtons,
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
    validateTranslationEndpoint,
    normalizeEmailHandler,
    buildEmailComposeUrl,
    computeAdaptiveEngineProfile,
    shouldEnableTransparentWindow,
    getManagedConfigKeys,
    resetConfigCacheForTesting
};
