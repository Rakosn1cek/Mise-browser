// main/proxyManager.js
// Per-partition proxy and PAC routing manager with strict validation and WebRTC tightening

const path = require('node:path');
const { atomicWriteFileSync } = require('./atomicFile');
const { fileUrlToFsPath, fsPathToFileUrl, isPathInsideDir } = require('./urlUtils');
const { isValidPartitionName, applyWebRTCPolicy } = require('./security/sessionHardening');

const VALID_DEFAULT_MODES = new Set(['system', 'direct', 'fixed_servers', 'pac_script']);
const VALID_PARTITION_MODES = new Set(['inherit', 'system', 'direct', 'fixed_servers', 'pac_script']);

const MAX_PARTITIONS = 50;
const MAX_PAC_RULES = 100;
const MAX_PROXY_RULES_LENGTH = 512;
const MAX_BYPASS_RULES_LENGTH = 512;
const MAX_PAC_URL_LENGTH = 1024;
const MAX_HOST_PATTERN_LENGTH = 253;
const MAX_PAC_PROXY_LENGTH = 256;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const HOST_PATTERN_RE = /^[A-Za-z0-9.*_-]+$/;
const PROXY_SPEC_SCHEME_RE = /^(https?|socks4?|socks5):\/\/[A-Za-z0-9._:\[\]-]+$/i;
const PROXY_KEYED_SPEC_RE = /^(http|https|ftp)=((https?|socks4?|socks5):\/\/)?[A-Za-z0-9._:\[\]-]+$/i;
const PROXY_BARE_HOSTPORT_RE = /^[A-Za-z0-9._:\[\]-]+:[0-9]{1,5}$/;
const PAC_DIRECTIVE_RE = /^(DIRECT|(PROXY|HTTPS|SOCKS|SOCKS4|SOCKS5)\s+[A-Za-z0-9._:\[\]-]+)$/i;

const DEFAULT_PROXY_PROFILE = Object.freeze({
    mode: 'system',
    proxy_rules: '',
    proxy_bypass_rules: '<local>',
    pac_url: '',
    pac_rules: []
});

const sessionPartitionMap = new WeakMap();
const sessionProxyActiveMap = new WeakMap();

function resolveDefaultPacDir() {
    try {
        const electron = require('electron');
        if (electron && electron.app && typeof electron.app.getPath === 'function') {
            return path.join(electron.app.getPath('home'), '.config', 'mise-browser', 'pac');
        }
    } catch (_) {}
    const home = process.env.HOME || process.env.USERPROFILE || '';
    return path.join(home, '.config', 'mise-browser', 'pac');
}

function createDefaultProxyProfile(mode = 'system') {
    return {
        mode,
        proxy_rules: '',
        proxy_bypass_rules: '<local>',
        pac_url: '',
        pac_rules: []
    };
}

function createDefaultProxySettings() {
    return {
        default: createDefaultProxyProfile('system'),
        partitions: {}
    };
}

function hasControlCharsOrCreds(value) {
    return CONTROL_CHAR_RE.test(value) || value.includes('@');
}

function validateProxyRules(raw) {
    if (raw === undefined || raw === null) return { valid: true, value: '' };
    if (typeof raw !== 'string') return { valid: false };
    if (hasControlCharsOrCreds(raw)) return { valid: false };
    const trimmed = raw.trim();
    if (trimmed === '') return { valid: true, value: '' };
    if (trimmed.length > MAX_PROXY_RULES_LENGTH) {
        return { valid: false };
    }
    const parts = trimmed.split(';').map(s => s.trim()).filter(Boolean);
    if (parts.length === 0) return { valid: false };
    for (const part of parts) {
        if (part.toLowerCase() === 'direct://') continue;
        if (PROXY_SPEC_SCHEME_RE.test(part) || PROXY_KEYED_SPEC_RE.test(part) || PROXY_BARE_HOSTPORT_RE.test(part)) {
            continue;
        }
        return { valid: false };
    }
    return { valid: true, value: parts.join(';') };
}

function validateProxyBypassRules(raw) {
    if (raw === undefined || raw === null) return { valid: true, value: '<local>' };
    if (typeof raw !== 'string') return { valid: false };
    if (CONTROL_CHAR_RE.test(raw)) return { valid: false };
    const trimmed = raw.trim();
    if (trimmed.length > MAX_BYPASS_RULES_LENGTH) {
        return { valid: false };
    }
    return { valid: true, value: trimmed };
}

function validatePacUrl(raw, pacDir = resolveDefaultPacDir()) {
    if (raw === undefined || raw === null) return { valid: true, value: '' };
    if (typeof raw !== 'string') return { valid: false };
    if (hasControlCharsOrCreds(raw)) return { valid: false };
    const trimmed = raw.trim();
    if (trimmed === '') return { valid: true, value: '' };
    if (trimmed.length > MAX_PAC_URL_LENGTH) {
        return { valid: false };
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.username || parsed.password) return { valid: false };
        if (parsed.protocol === 'https:') {
            return parsed.hostname ? { valid: true, value: parsed.href } : { valid: false };
        }
        if (parsed.protocol === 'file:') {
            const fsPath = fileUrlToFsPath(trimmed);
            if (!fsPath || !isPathInsideDir(fsPath, pacDir)) {
                return { valid: false };
            }
            if (!fsPath.toLowerCase().endsWith('.pac')) {
                return { valid: false };
            }
            return { valid: true, value: fsPathToFileUrl(fsPath) };
        }
        return { valid: false };
    } catch (_) {
        return { valid: false };
    }
}

function validatePacDirective(rawProxy) {
    if (typeof rawProxy !== 'string') return null;
    if (hasControlCharsOrCreds(rawProxy)) return null;
    const trimmed = rawProxy.trim();
    if (!trimmed || trimmed.length > MAX_PAC_PROXY_LENGTH) {
        return null;
    }
    const parts = trimmed.split(';').map(s => s.trim()).filter(Boolean);
    if (parts.length === 0) return null;
    for (const part of parts) {
        if (!PAC_DIRECTIVE_RE.test(part)) {
            return null;
        }
    }
    return parts.join('; ');
}

function validatePacRules(rawRules) {
    if (rawRules === undefined || rawRules === null) return { valid: true, value: [] };
    if (!Array.isArray(rawRules) || rawRules.length > MAX_PAC_RULES) {
        return { valid: false };
    }
    const clean = [];
    for (const item of rawRules) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            return { valid: false };
        }
        const hostRaw = typeof item.host_pattern === 'string' ? item.host_pattern.trim().toLowerCase() : '';
        if (!hostRaw || hostRaw.length > MAX_HOST_PATTERN_LENGTH || !HOST_PATTERN_RE.test(hostRaw)) {
            return { valid: false };
        }
        const cleanProxy = validatePacDirective(item.proxy);
        if (!cleanProxy) {
            return { valid: false };
        }
        clean.push({ host_pattern: hostRaw, proxy: cleanProxy });
    }
    return { valid: true, value: clean };
}

function validateProxyProfile(raw, { allowInherit = false, pacDir = resolveDefaultPacDir() } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { valid: false };
    }
    const allowedModes = allowInherit ? VALID_PARTITION_MODES : VALID_DEFAULT_MODES;
    const mode = typeof raw.mode === 'string' ? raw.mode.trim() : '';
    if (!allowedModes.has(mode)) {
        return { valid: false };
    }

    const rulesRes = validateProxyRules(raw.proxy_rules);
    if (!rulesRes.valid) return { valid: false };

    const bypassRes = validateProxyBypassRules(raw.proxy_bypass_rules);
    if (!bypassRes.valid) return { valid: false };

    const pacUrlRes = validatePacUrl(raw.pac_url, pacDir);
    if (!pacUrlRes.valid) return { valid: false };

    const pacRulesRes = validatePacRules(raw.pac_rules);
    if (!pacRulesRes.valid) return { valid: false };

    return {
        valid: true,
        value: {
            mode,
            proxy_rules: rulesRes.value,
            proxy_bypass_rules: bypassRes.value,
            pac_url: pacUrlRes.value,
            pac_rules: pacRulesRes.value
        }
    };
}

function validateProxySettings(raw, { pacDir = resolveDefaultPacDir() } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { valid: false };
    }

    const defaultRes = raw.default !== undefined
        ? validateProxyProfile(raw.default, { allowInherit: false, pacDir })
        : { valid: true, value: createDefaultProxyProfile('system') };
    if (!defaultRes.valid) {
        return { valid: false };
    }

    const cleanPartitions = {};
    if (raw.partitions !== undefined) {
        if (!raw.partitions || typeof raw.partitions !== 'object' || Array.isArray(raw.partitions)) {
            return { valid: false };
        }
        const keys = Object.keys(raw.partitions);
        if (keys.length > MAX_PARTITIONS) {
            return { valid: false };
        }
        for (const key of keys) {
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
                return { valid: false };
            }
            if (!isValidPartitionName(key)) {
                return { valid: false };
            }
            const profRes = validateProxyProfile(raw.partitions[key], { allowInherit: true, pacDir });
            if (!profRes.valid) {
                return { valid: false };
            }
            cleanPartitions[key] = profRes.value;
        }
    }

    return {
        valid: true,
        value: {
            default: defaultRes.value,
            partitions: cleanPartitions
        }
    };
}

function normaliseProxySettings(raw, { pacDir = resolveDefaultPacDir() } = {}) {
    const fallback = createDefaultProxySettings();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return fallback;
    }

    const defaultRes = validateProxyProfile(raw.default, { allowInherit: false, pacDir });
    const cleanDefault = defaultRes.valid ? defaultRes.value : fallback.default;
    const cleanPartitions = {};

    if (raw.partitions && typeof raw.partitions === 'object' && !Array.isArray(raw.partitions)) {
        let count = 0;
        for (const key of Object.keys(raw.partitions)) {
            if (count >= MAX_PARTITIONS) break;
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
            if (!isValidPartitionName(key)) continue;
            const profRes = validateProxyProfile(raw.partitions[key], { allowInherit: true, pacDir });
            if (profRes.valid) {
                cleanPartitions[key] = profRes.value;
                count += 1;
            }
        }
    }

    return {
        default: cleanDefault,
        partitions: cleanPartitions
    };
}

function resolveEffectiveProxyProfile(proxySettings, partitionName) {
    const normalised = normaliseProxySettings(proxySettings);
    const key = typeof partitionName === 'string' ? partitionName : '';
    const override = key && Object.hasOwn(normalised.partitions, key)
        ? normalised.partitions[key]
        : null;

    if (override && override.mode !== 'inherit') {
        return {
            profile: override,
            inherited: false
        };
    }

    return {
        profile: normalised.default,
        inherited: true
    };
}

function isProfileProxied(profile) {
    if (!profile || typeof profile !== 'object') return false;
    if (profile.mode === 'fixed_servers') {
        return Boolean(profile.proxy_rules && profile.proxy_rules.trim());
    }
    if (profile.mode === 'pac_script') {
        return Boolean(
            (Array.isArray(profile.pac_rules) && profile.pac_rules.length > 0) ||
            (profile.pac_url && profile.pac_url.trim())
        );
    }
    return false;
}

function compilePacScript(pacRules) {
    const rules = Array.isArray(pacRules) ? pacRules : [];
    const lines = [
        '// Auto-generated by Mise Browser',
        'function FindProxyForURL(url, host) {',
        '    var h = (host || "").toLowerCase();'
    ];

    for (const rule of rules) {
        if (!rule || typeof rule.host_pattern !== 'string' || typeof rule.proxy !== 'string') continue;
        const patLit = JSON.stringify(rule.host_pattern.toLowerCase());
        const proxyLit = JSON.stringify(rule.proxy);
        if (rule.host_pattern.includes('*')) {
            lines.push(`    if (shExpMatch(h, ${patLit})) return ${proxyLit};`);
        } else {
            lines.push(`    if (h === ${patLit}) return ${proxyLit};`);
        }
    }

    lines.push('    return "DIRECT";');
    lines.push('}');
    lines.push('');
    return lines.join('\n');
}

function sanitisePacFilename(partitionKey) {
    const raw = typeof partitionKey === 'string' && partitionKey.trim() ? partitionKey.trim() : 'default';
    const clean = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) || 'default';
    return `${clean}.pac`;
}

function writeCompiledPacFile(partitionKey, pacRules, { pacDir = resolveDefaultPacDir() } = {}) {
    const fileName = sanitisePacFilename(partitionKey);
    const targetPath = path.resolve(pacDir, fileName);
    if (!isPathInsideDir(targetPath, pacDir)) {
        throw new Error('PAC path outside allowed directory');
    }
    const content = compilePacScript(pacRules);
    atomicWriteFileSync(targetPath, content, { mode: 0o600 });
    return fsPathToFileUrl(targetPath);
}

function trackSessionPartition(targetSession, partitionName) {
    if (!targetSession || typeof partitionName !== 'string' || !partitionName) return;
    sessionPartitionMap.set(targetSession, partitionName);
}

function getTrackedPartition(targetSession) {
    if (!targetSession) return null;
    return sessionPartitionMap.get(targetSession) || null;
}

function isSessionProxied(targetSession) {
    if (!targetSession) return false;
    return Boolean(sessionProxyActiveMap.get(targetSession));
}

function buildElectronProxyConfig(profile, partitionKey, { pacDir = resolveDefaultPacDir() } = {}) {
    if (!profile || profile.mode === 'system') {
        return { mode: 'system' };
    }
    if (profile.mode === 'direct') {
        return { mode: 'direct' };
    }
    if (profile.mode === 'fixed_servers') {
        if (!profile.proxy_rules) {
            return { mode: 'system' };
        }
        const cfg = {
            mode: 'fixed_servers',
            proxyRules: profile.proxy_rules
        };
        if (profile.proxy_bypass_rules) {
            cfg.proxyBypassRules = profile.proxy_bypass_rules;
        }
        return cfg;
    }
    if (profile.mode === 'pac_script') {
        if (Array.isArray(profile.pac_rules) && profile.pac_rules.length > 0) {
            const pacUrl = writeCompiledPacFile(partitionKey, profile.pac_rules, { pacDir });
            return { mode: 'pac_script', pacScript: pacUrl };
        }
        if (profile.pac_url) {
            return { mode: 'pac_script', pacScript: profile.pac_url };
        }
        return { mode: 'system' };
    }
    return { mode: 'system' };
}

async function applyProxyToSession(targetSession, proxySettings, baselineWebRTCPolicy = 'default_public_interface_only', options = {}) {
    if (!targetSession) return { applied: false, proxied: false };
    const partitionKey = options.partitionName || getTrackedPartition(targetSession) || 'default';
    if (options.partitionName) {
        trackSessionPartition(targetSession, options.partitionName);
    }

    const pacDir = options.pacDir || resolveDefaultPacDir();
    const { profile } = resolveEffectiveProxyProfile(proxySettings, partitionKey);
    const electronCfg = buildElectronProxyConfig(profile, partitionKey, { pacDir });
    const proxied = isProfileProxied(profile);

    if (typeof targetSession.setProxy === 'function') {
        await targetSession.setProxy(electronCfg);
    }
    sessionProxyActiveMap.set(targetSession, proxied);
    applyWebRTCPolicy(targetSession, baselineWebRTCPolicy, { forceProxySafe: proxied });

    return {
        applied: true,
        proxied,
        mode: electronCfg.mode,
        partition: partitionKey
    };
}

async function applyProxyToAllSessions(sessions, proxySettings, baselineWebRTCPolicy = 'default_public_interface_only', options = {}) {
    if (!sessions) return [];
    const results = [];
    for (const sess of sessions) {
        if (!sess) continue;
        const res = await applyProxyToSession(sess, proxySettings, baselineWebRTCPolicy, options);
        results.push(res);
    }
    return results;
}

async function resolveProxyForUrl(targetSession, urlStr) {
    if (!targetSession || typeof targetSession.resolveProxy !== 'function') {
        return { ok: false, error: 'Session does not support proxy resolution' };
    }
    if (typeof urlStr !== 'string' || urlStr.length === 0 || urlStr.length > 2048) {
        return { ok: false, error: 'Invalid URL' };
    }
    try {
        const parsed = new URL(urlStr);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return { ok: false, error: 'Only http and https URLs can be resolved' };
        }
        const result = await targetSession.resolveProxy(parsed.href);
        return { ok: true, url: parsed.href, result: result || 'DIRECT' };
    } catch (_) {
        return { ok: false, error: 'Invalid URL' };
    }
}

function getActiveProxyStatus(proxySettings, partitionName) {
    const partition = (typeof partitionName === 'string' && partitionName) ? partitionName : 'default';
    const { profile, inherited } = resolveEffectiveProxyProfile(proxySettings, partition);
    const proxied = isProfileProxied(profile);
    let summary = 'System';
    if (profile.mode === 'direct') {
        summary = 'Direct';
    } else if (profile.mode === 'fixed_servers') {
        summary = profile.proxy_rules || 'Manual';
    } else if (profile.mode === 'pac_script') {
        if (Array.isArray(profile.pac_rules) && profile.pac_rules.length > 0) {
            summary = `PAC (${profile.pac_rules.length} rules)`;
        } else if (profile.pac_url) {
            summary = 'PAC URL';
        }
    }
    return {
        partition,
        effectiveMode: profile.mode,
        inherited,
        proxied,
        hasPacRules: Array.isArray(profile.pac_rules) && profile.pac_rules.length > 0,
        proxyRulesSummary: summary
    };
}

function registerProxyIpc(ipcMain, { getSessionForContext, loadBrowserConfig } = {}) {
    if (!ipcMain) return;

    ipcMain.handle('resolve-proxy-url', async (_event, payload) => {
        try {
            const req = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {};
            const targetSession = typeof getSessionForContext === 'function'
                ? getSessionForContext(req.partition || null)
                : null;
            return await resolveProxyForUrl(targetSession, req.url);
        } catch (err) {
            return { ok: false, error: err && err.message ? err.message : 'Failed to resolve proxy' };
        }
    });

    ipcMain.handle('get-active-proxy-status', async (_event, partitionName) => {
        try {
            const cfg = typeof loadBrowserConfig === 'function' ? loadBrowserConfig() : {};
            return getActiveProxyStatus(cfg.proxy_settings, partitionName);
        } catch (_) {
            return getActiveProxyStatus(null, partitionName);
        }
    });
}

module.exports = {
    VALID_DEFAULT_MODES,
    VALID_PARTITION_MODES,
    MAX_PARTITIONS,
    MAX_PAC_RULES,
    DEFAULT_PROXY_PROFILE,
    createDefaultProxyProfile,
    createDefaultProxySettings,
    resolveDefaultPacDir,
    validateProxyRules,
    validateProxyBypassRules,
    validatePacUrl,
    validatePacRules,
    validateProxyProfile,
    validateProxySettings,
    normaliseProxySettings,
    resolveEffectiveProxyProfile,
    isProfileProxied,
    compilePacScript,
    writeCompiledPacFile,
    trackSessionPartition,
    getTrackedPartition,
    isSessionProxied,
    buildElectronProxyConfig,
    applyProxyToSession,
    applyProxyToAllSessions,
    resolveProxyForUrl,
    getActiveProxyStatus,
    registerProxyIpc
};
