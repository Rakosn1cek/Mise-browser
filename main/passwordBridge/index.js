// main/passwordBridge/index.js
// Modular External Password Manager Bridge coordinator and provider registry

const { validateLookupOrigin } = require('./originUtils');
const bitwardenProvider = require('./providers/bitwarden');
const keepassxcProvider = require('./providers/keepassxc');
const customCommandProvider = require('./providers/customCommand');

const VALID_PASSWORD_BRIDGE_PROVIDERS = Object.freeze(['bitwarden', 'keepassxc', 'custom']);
const MAX_RETURNED_ENTRIES = 10;

function normaliseProvider(raw) {
    return VALID_PASSWORD_BRIDGE_PROVIDERS.includes(raw) ? raw : 'bitwarden';
}

function getStatus(cfg) {
    return {
        enabled: Boolean(cfg && cfg.password_bridge_enabled === true),
        provider: normaliseProvider(cfg?.password_bridge_provider)
    };
}

function sanitiseEntries(rawEntries) {
    if (!Array.isArray(rawEntries)) return [];
    const out = [];
    for (const item of rawEntries) {
        if (out.length >= MAX_RETURNED_ENTRIES) break;
        if (!item || typeof item.password !== 'string' || !item.password) continue;
        out.push({
            id: String(item.id || out.length),
            label: String(item.label || ''),
            username: String(item.username || ''),
            password: item.password
        });
    }
    return out;
}

async function testConnection(cfg, options = {}) {
    const provider = normaliseProvider(cfg?.password_bridge_provider);
    if (provider === 'bitwarden') {
        return bitwardenProvider.testConnection(options);
    }
    if (provider === 'keepassxc') {
        return keepassxcProvider.testConnection(options);
    }
    return customCommandProvider.testConnection(cfg, options);
}

async function lookupCredentials(rawUrl, cfg, options = {}) {
    if (!cfg || cfg.password_bridge_enabled !== true) {
        return {
            ok: false,
            origin: '',
            entries: [],
            error: 'External Password Manager Bridge is disabled. Enable it in Preferences.'
        };
    }

    const originCheck = validateLookupOrigin(rawUrl);
    if (!originCheck.ok) {
        return {
            ok: false,
            origin: '',
            entries: [],
            error: originCheck.error
        };
    }

    const provider = normaliseProvider(cfg.password_bridge_provider);
    let result;
    if (provider === 'bitwarden') {
        result = await bitwardenProvider.lookup(originCheck, options);
    } else if (provider === 'keepassxc') {
        result = await keepassxcProvider.lookup(originCheck, options);
    } else {
        result = await customCommandProvider.lookup(originCheck, cfg, options);
    }

    if (!result || !result.ok) {
        return {
            ok: false,
            origin: originCheck.origin,
            entries: [],
            error: result?.error || 'Password lookup failed.'
        };
    }

    return {
        ok: true,
        origin: originCheck.origin,
        entries: sanitiseEntries(result.entries),
        error: ''
    };
}

module.exports = {
    VALID_PASSWORD_BRIDGE_PROVIDERS,
    normaliseProvider,
    getStatus,
    testConnection,
    lookupCredentials
};
