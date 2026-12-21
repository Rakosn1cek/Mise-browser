// main/permissions.js
// Granular Per-Domain Permission Vault and session permission controller

const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { session } = require('electron');
const { atomicWriteFileSync, readJsonFileOrBackup } = require('./atomicFile');
const { isPrivateSession } = require('./sessionUtils');
const config = require('./config');
const preferencesLock = require('./preferencesLock');
const diagnostics = require('../diagnostics');

const CONFIG_DIR = config.CONFIG_DIR;
const PERMISSIONS_PATH = path.join(CONFIG_DIR, 'permissions.json');

const SAFE_BENIGN_PERMISSIONS = new Set([
    'fullscreen',
    'clipboard-sanitized-write',
    'pointerLock',
    'speaker-selection',
    'screen-wake-lock',
    'system-wake-lock'
]);

const MAX_PENDING_PROMPTS = 20;

const VALID_CAPABILITIES = new Set([
    'media:audio',
    'media:video',
    'geolocation',
    'clipboard-read',
    'notifications',
    'display-capture'
]);

const VALID_STATES = new Set(['allow', 'deny', 'prompt']);
const PROMPT_TIMEOUT_MS = 25000;

let permissionsCache = null;
const pendingPrompts = new Map();

function defaultVaultFactory() {
    return {
        version: 1,
        domains: Object.create(null)
    };
}

function isValidVault(data) {
    return Boolean(
        data &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        data.version === 1 &&
        data.domains &&
        typeof data.domains === 'object' &&
        !Array.isArray(data.domains)
    );
}

function normalizeDomain(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let host = raw.toLowerCase().trim();
    if (host.includes('://')) {
        try {
            host = new URL(host).hostname.toLowerCase();
        } catch (_) {
            return '';
        }
    }
    if (host.startsWith('[')) {
        const closeIdx = host.indexOf(']');
        if (closeIdx === -1) return '';
        host = host.slice(1, closeIdx);
    } else if (!net.isIPv6(host)) {
        const colonIndex = host.lastIndexOf(':');
        if (colonIndex !== -1) {
            host = host.slice(0, colonIndex);
        }
    }
    host = host.replace(/\.+$/, '');
    if (!host || host.length > 253) return '';
    return host;
}

function normalizePermissionOrigin(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (trimmed.includes('://')) {
        try {
            const parsed = new URL(trimmed);
            if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
                return parsed.origin.toLowerCase();
            }
            return '';
        } catch (_) {
            return '';
        }
    }
    return normalizeDomain(trimmed);
}

function getPermissionsCache(targetPath = PERMISSIONS_PATH) {
    if (permissionsCache === null) {
        try {
            const loaded = readJsonFileOrBackup(targetPath, isValidVault, defaultVaultFactory);
            permissionsCache = {
                version: 1,
                domains: Object.create(null)
            };
            if (loaded && loaded.domains && typeof loaded.domains === 'object') {
                for (const [dom, perms] of Object.entries(loaded.domains)) {
                    const norm = normalizePermissionOrigin(dom);
                    if (norm && perms && typeof perms === 'object') {
                        permissionsCache.domains[norm] = sanitizeDomainPermissions(perms);
                    }
                }
            }
        } catch (_) {
            permissionsCache = defaultVaultFactory();
        }
    }
    return permissionsCache;
}

function sanitizeDomainPermissions(record) {
    const clean = Object.create(null);
    if (!record || typeof record !== 'object') return clean;
    for (const [cap, state] of Object.entries(record)) {
        if (VALID_CAPABILITIES.has(cap) && VALID_STATES.has(state)) {
            clean[cap] = state;
        }
    }
    if (record.updated_at && typeof record.updated_at === 'number') {
        clean.updated_at = record.updated_at;
    }
    return clean;
}

function persistVault(targetPath = PERMISSIONS_PATH) {
    const cache = getPermissionsCache(targetPath);
    const serialized = {
        version: 1,
        domains: {}
    };
    for (const [dom, perms] of Object.entries(cache.domains)) {
        serialized.domains[dom] = { ...perms };
    }
    try {
        atomicWriteFileSync(targetPath, JSON.stringify(serialized, null, 2), { mode: 0o600 });
        return true;
    } catch (err) {
        console.error('Failed to persist permissions vault:', err);
        return false;
    }
}

function isPrivateProfileSession(targetSession) {
    return isPrivateSession(targetSession, session);
}

function resolveRequiredCapabilities(permission, details) {
    if (permission === 'media') {
        const types = (details && Array.isArray(details.mediaTypes) && details.mediaTypes.length > 0)
            ? details.mediaTypes
            : ['audio', 'video'];
        const caps = [];
        if (types.includes('audio')) caps.push('media:audio');
        if (types.includes('video')) caps.push('media:video');
        return caps.length > 0 ? caps : ['media:audio', 'media:video'];
    }
    if (permission === 'geolocation') return ['geolocation'];
    if (permission === 'clipboard-read') return ['clipboard-read'];
    if (permission === 'notifications') return ['notifications'];
    if (permission === 'display-capture') return ['display-capture'];
    return [permission];
}

function configureSessionPermissions(targetSession, options = {}) {
    if (!targetSession) return;

    targetSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
        const requestingUrl = (details && details.requestingUrl) || (webContents && webContents.getURL()) || '';
        const topLevelUrl = (webContents && webContents.getURL()) || requestingUrl;
        const isMainFrame = !details || details.isMainFrame !== false;
        const requestOrigin = normalizePermissionOrigin(requestingUrl);
        const legacyDomain = normalizeDomain(requestingUrl);
        const domain = requestOrigin || legacyDomain;

        // 1. Safe non-identifying UI capabilities permitted in all profiles
        if (SAFE_BENIGN_PERMISSIONS.has(permission)) {
            callback(true);
            return;
        }

        // 2. Strict Zero-Trust Sensor Lockdown for MisePrivateProfile
        if (isPrivateProfileSession(targetSession)) {
            diagnostics.logEvent('info', 'permissions', 'Blocked sensor request in Private Profile', {
                permission
            });
            callback(false);
            return;
        }

        // 2b. Global notifications mute fails closed without prompting
        if (permission === 'notifications' && typeof options.areNotificationsEnabled === 'function' && !options.areNotificationsEnabled()) {
            diagnostics.logEvent('info', 'permissions', 'Blocked notifications request while global notifications muted', {
                domain
            });
            callback(false);
            return;
        }

        // 3. Subframe validation: cross-origin embedded frames fail closed
        if (!isMainFrame) {
            const topOrigin = normalizePermissionOrigin(topLevelUrl);
            if (!requestOrigin || !topOrigin || topOrigin !== requestOrigin) {
                diagnostics.logEvent('warn', 'permissions', 'Blocked cross-origin iframe permission', {
                    permission,
                    requestingOrigin: requestOrigin,
                    topLevelOrigin: topOrigin
                });
                callback(false);
                return;
            }
        }

        const requiredCaps = resolveRequiredCapabilities(permission, details);
        const vault = getPermissionsCache();
        const domainRecord = vault.domains[requestOrigin]
            || (requestOrigin.startsWith('https://') && legacyDomain ? vault.domains[legacyDomain] : null)
            || {};

        let allAllowed = true;
        let anyDenied = false;

        for (const cap of requiredCaps) {
            const state = domainRecord[cap];
            if (state === 'allow') {
                continue;
            } else if (state === 'deny') {
                anyDenied = true;
                allAllowed = false;
                break;
            } else {
                allAllowed = false;
            }
        }

        if (allAllowed) {
            callback(true);
            return;
        }

        if (anyDenied) {
            diagnostics.logEvent('warn', 'permissions', 'Denied permission from vault', {
                permission,
                domain
            });
            callback(false);
            return;
        }

        // 4. Unsupported capabilities fail closed without triggering broken prompts
        const hasUnsupportedCap = requiredCaps.some((cap) => !VALID_CAPABILITIES.has(cap));
        if (hasUnsupportedCap) {
            diagnostics.logEvent('warn', 'permissions', 'Denied unsupported permission capability', {
                permission,
                domain,
                capabilities: requiredCaps
            });
            callback(false);
            return;
        }

        // 5. Broker interactive prompt for unset or prompt states
        if (pendingPrompts.size >= MAX_PENDING_PROMPTS) {
            callback(false);
            return;
        }

        const win = (typeof options.getMainWindow === 'function') ? options.getMainWindow() : null;
        if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) {
            callback(false);
            return;
        }

        const requestId = crypto.randomUUID
            ? crypto.randomUUID()
            : `req_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

        const promptTimer = setTimeout(() => {
            if (pendingPrompts.has(requestId)) {
                pendingPrompts.delete(requestId);
                try { callback(false); } catch (_) {}
                diagnostics.logEvent('info', 'permissions', 'Permission prompt timed out', {
                    permission,
                    domain
                });
            }
        }, PROMPT_TIMEOUT_MS);

        pendingPrompts.set(requestId, {
            callback,
            timer: promptTimer,
            domain,
            permission,
            capabilities: requiredCaps
        });

        win.webContents.send('permission-prompt-requested', {
            requestId,
            domain,
            permission,
            capabilities: requiredCaps,
            details: {
                requestingUrl,
                topLevelUrl,
                isMainFrame
            }
        });
    });

    targetSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
        if (SAFE_BENIGN_PERMISSIONS.has(permission)) {
            return true;
        }

        if (isPrivateProfileSession(targetSession)) {
            return false;
        }

        if (permission === 'notifications' && typeof options.areNotificationsEnabled === 'function' && !options.areNotificationsEnabled()) {
            return false;
        }

        const reqOrigin = normalizePermissionOrigin(requestingOrigin);
        const legacyDomain = normalizeDomain(requestingOrigin);
        if (!reqOrigin && !legacyDomain) return false;

        const topLevelUrl = (webContents && typeof webContents.getURL === 'function') ? webContents.getURL() : '';
        if (topLevelUrl) {
            const topOrigin = normalizePermissionOrigin(topLevelUrl);
            if (topOrigin && reqOrigin && topOrigin !== reqOrigin) {
                return false;
            }
        }

        const vault = getPermissionsCache();
        const domainRecord = vault.domains[reqOrigin]
            || (reqOrigin.startsWith('https://') && legacyDomain ? vault.domains[legacyDomain] : null);
        if (!domainRecord) {
            return false;
        }

        const requiredCaps = resolveRequiredCapabilities(permission, details);
        for (const cap of requiredCaps) {
            if (domainRecord[cap] !== 'allow') {
                return false;
            }
        }
        return true;
    });
}

function resolvePermissionPrompt(requestId, { allow, remember } = {}) {
    if (!pendingPrompts.has(requestId)) return false;
    const req = pendingPrompts.get(requestId);
    pendingPrompts.delete(requestId);
    clearTimeout(req.timer);

    const isAllowed = Boolean(allow);
    try {
        req.callback(isAllowed);
    } catch (_) {}

    if (remember && req.domain) {
        const cache = getPermissionsCache();
        if (!cache.domains[req.domain]) {
            cache.domains[req.domain] = Object.create(null);
        }
        const stateToSave = isAllowed ? 'allow' : 'deny';
        for (const cap of req.capabilities) {
            if (VALID_CAPABILITIES.has(cap)) {
                cache.domains[req.domain][cap] = stateToSave;
            }
        }
        cache.domains[req.domain].updated_at = Date.now();
        persistVault();
    }

    return true;
}

function getPermissionsVault() {
    const cache = getPermissionsCache();
    const result = {
        version: 1,
        domains: {}
    };
    for (const [dom, perms] of Object.entries(cache.domains)) {
        result.domains[dom] = { ...perms };
    }
    return result;
}

function getDomainPermissions(domain) {
    const norm = normalizePermissionOrigin(domain);
    if (!norm) return {};
    const cache = getPermissionsCache();
    if (cache.domains[norm]) return { ...cache.domains[norm] };
    if (!norm.includes('://') && cache.domains[`https://${norm}`]) {
        return { ...cache.domains[`https://${norm}`] };
    }
    return {};
}

function setDomainPermission(domain, capability, state) {
    const norm = normalizePermissionOrigin(domain);
    if (!norm) return { success: false, reason: 'Invalid domain' };
    if (!VALID_CAPABILITIES.has(capability)) {
        return { success: false, reason: 'Invalid capability' };
    }
    if (!VALID_STATES.has(state)) {
        return { success: false, reason: 'Invalid state' };
    }

    const cache = getPermissionsCache();
    if (!cache.domains[norm]) {
        cache.domains[norm] = Object.create(null);
    }
    cache.domains[norm][capability] = state;
    cache.domains[norm].updated_at = Date.now();
    const ok = persistVault();
    return { success: ok, permissions: { ...cache.domains[norm] } };
}

function revokeDomainPermissions(domain) {
    const norm = normalizePermissionOrigin(domain);
    if (!norm) return { success: false, reason: 'Invalid domain' };
    const cache = getPermissionsCache();
    let changed = false;
    if (cache.domains[norm]) {
        delete cache.domains[norm];
        changed = true;
    }
    if (!norm.includes('://') && cache.domains[`https://${norm}`]) {
        delete cache.domains[`https://${norm}`];
        changed = true;
    }
    if (changed) {
        const ok = persistVault();
        return { success: ok };
    }
    return { success: true };
}

function clearAllPermissions() {
    const cache = getPermissionsCache();
    cache.domains = Object.create(null);
    const ok = persistVault();
    return { success: ok };
}

function registerPermissionsIpc(ipcMain, options = {}) {
    ipcMain.handle('get-permissions-vault', async () => {
        return getPermissionsVault();
    });

    ipcMain.handle('get-domain-permissions', async (event, domain) => {
        return getDomainPermissions(domain);
    });

    ipcMain.handle('set-domain-permission', async (event, domain, capability, state) => {
        if (preferencesLock.isSectionLocked('permissions')) {
            return { success: false, locked: true, reason: 'Permission Vault is locked. Unlock Preferences to make changes.' };
        }
        return setDomainPermission(domain, capability, state);
    });

    ipcMain.handle('revoke-domain-permissions', async (event, domain) => {
        if (preferencesLock.isSectionLocked('permissions')) {
            return { success: false, locked: true, reason: 'Permission Vault is locked. Unlock Preferences to make changes.' };
        }
        return revokeDomainPermissions(domain);
    });

    ipcMain.handle('clear-all-permissions', async () => {
        if (preferencesLock.isSectionLocked('permissions')) {
            return { success: false, locked: true, reason: 'Permission Vault is locked. Unlock Preferences to make changes.' };
        }
        return clearAllPermissions();
    });

    ipcMain.handle('resolve-permission-prompt', async (event, payload) => {
        if (!payload || typeof payload !== 'object') return false;
        const { requestId, allow, remember } = payload;
        return resolvePermissionPrompt(requestId, { allow, remember });
    });
}

function resetPermissionsCacheForTesting() {
    permissionsCache = null;
    for (const [id, req] of pendingPrompts.entries()) {
        clearTimeout(req.timer);
    }
    pendingPrompts.clear();
}

module.exports = {
    PERMISSIONS_PATH,
    SAFE_BENIGN_PERMISSIONS,
    VALID_CAPABILITIES,
    VALID_STATES,
    normalizeDomain,
    normalizePermissionOrigin,
    getPermissionsCache,
    getPermissionsVault,
    getDomainPermissions,
    setDomainPermission,
    revokeDomainPermissions,
    clearAllPermissions,
    resolvePermissionPrompt,
    configureSessionPermissions,
    registerPermissionsIpc,
    isPrivateProfileSession,
    resetPermissionsCacheForTesting
};
