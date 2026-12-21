const { session, webContents } = require('electron');
const security = require('../../security');
const config = require('../config');
const policy = require('../policy');
const preferencesLock = require('../preferencesLock');
const { threatShield } = require('../threatShield');
const { isPrivateSession } = require('../sessionUtils');

let certificateInspectorModule = null;
function getCertificateInspector() {
    if (!certificateInspectorModule) certificateInspectorModule = require('../certificateInspector');
    return certificateInspectorModule;
}

function isValidCertHostInput(raw) {
    return typeof raw === 'string' && raw.length > 0 && raw.length <= 255 && !/[\s\x00-\x1f\x7f/\\]/.test(raw);
}

function assertBlockedDomainsMutationAllowed() {
    if (policy.isManagedKey('blocked_domains', { validatePatch: config.validateConfigPatch })) {
        return { allowed: false, reason: 'Blocked Sites is managed by system policy.' };
    }
    if (preferencesLock.isConfigKeyLocked('blocked_domains')) {
        return { allowed: false, reason: 'Blocked Sites is locked. Unlock Preferences to make changes.' };
    }
    return { allowed: true };
}

function registerSecurityIpc(ipcMain) {
    ipcMain.handle('trust-certificate-host', async (event, payload) => {
        if (preferencesLock.isConfigKeyLocked('trusted_certificates')) {
            return false;
        }
        const rawHost = (payload && typeof payload === 'object') ? payload.host : payload;
        const isPrivate = Boolean(payload && typeof payload === 'object' && payload.isPrivate);
        if (typeof rawHost !== 'string') return false;
        const cleanHost = rawHost.trim().toLowerCase();
        if (!isValidCertHostInput(cleanHost)) return false;

        security.addTrustedCertificate(cleanHost);
        let hostOnly = cleanHost;
        try {
            hostOnly = new URL('https://' + cleanHost).hostname.toLowerCase();
        } catch (_) {}
        if (!isPrivate && security.isLocalOrPrivateHost(hostOnly)) {
            try {
                const cfg = config.loadBrowserConfig();
                const existing = Array.isArray(cfg.trusted_certificates) ? cfg.trusted_certificates : [];
                if (!existing.includes(cleanHost)) {
                    const updated = [...existing, cleanHost];
                    if (typeof config.updateBrowserConfig === 'function') {
                        config.updateBrowserConfig({ trusted_certificates: updated });
                    } else if (typeof config.writeConfigFile === 'function') {
                        config.writeConfigFile({ ...cfg, trusted_certificates: updated });
                    }
                }
            } catch (_) {}
        }
        return true;
    });

    ipcMain.on('is-certificate-trusted-host', (event, host) => {
        if (!host || typeof host !== 'string' || host.length > 255) {
            event.returnValue = false;
            return;
        }
        const cleanHost = host.trim().toLowerCase();
        let hostOnly = cleanHost;
        try {
            hostOnly = new URL('https://' + cleanHost).hostname.toLowerCase();
        } catch (_) {}
        const trusted = security.getTrustedCertificates();
        event.returnValue = trusted.includes(cleanHost) || trusted.includes(hostOnly);
    });

    ipcMain.handle('inspect-site-certificate', async (event, payload) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return { ok: false, error: 'Invalid certificate inspection payload' };
        }
        const {
            url = '',
            partition = '',
            webContentsId = null,
            isPrivate = false,
            forceLive = false
        } = payload;

        let targetSession = null;
        if (Number.isInteger(webContentsId) && webContentsId > 0) {
            try {
                const wc = webContents.fromId(webContentsId);
                if (wc && (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed()) && wc.session) {
                    targetSession = wc.session;
                }
            } catch (_) {}
        }
        if (!targetSession && typeof partition === 'string' && partition && security.isValidPartitionName(partition)) {
            try {
                targetSession = session.fromPartition(partition);
            } catch (_) {}
        }

        return getCertificateInspector().inspectSiteCertificate({
            url: typeof url === 'string' ? url : '',
            isPrivate: Boolean(isPrivate) || partition === 'MisePrivateProfile' || isPrivateSession(targetSession, session),
            forceLive: Boolean(forceLive),
            session: targetSession
        }, {
            isLocalOrPrivateHost: security.isLocalOrPrivateHost,
            getTrustedCertificates: security.getTrustedCertificates
        });
    });

    ipcMain.handle('revoke-certificate-host', async (event, host) => {
        if (preferencesLock.isConfigKeyLocked('trusted_certificates')) {
            return { success: false, locked: true, error: 'Certificate exceptions are locked.' };
        }
        if (typeof host !== 'string') {
            return { success: false, error: 'Invalid host' };
        }
        const cleanHost = host.trim().toLowerCase();
        if (!isValidCertHostInput(cleanHost)) {
            return { success: false, error: 'Invalid host' };
        }
        let hostOnly = cleanHost;
        try {
            hostOnly = new URL('https://' + cleanHost).hostname.toLowerCase();
        } catch (_) {}

        security.removeTrustedCertificate(cleanHost);
        if (hostOnly && hostOnly !== cleanHost) {
            security.removeTrustedCertificate(hostOnly);
        }

        try {
            const cfg = config.loadBrowserConfig();
            const existing = Array.isArray(cfg.trusted_certificates) ? cfg.trusted_certificates : [];
            const filtered = existing.filter((entry) => {
                const norm = String(entry || '').trim().toLowerCase();
                return norm !== cleanHost && norm !== hostOnly;
            });
            if (filtered.length !== existing.length) {
                if (typeof config.updateBrowserConfig === 'function') {
                    config.updateBrowserConfig({ trusted_certificates: filtered });
                } else if (typeof config.writeConfigFile === 'function') {
                    config.writeConfigFile({ ...cfg, trusted_certificates: filtered });
                }
            }
        } catch (_) {}

        return { success: true, host: cleanHost };
    });

    ipcMain.on('is-local-or-private-host', (event, host) => {
        if (typeof host !== 'string' || host.length > 255) {
            event.returnValue = false;
            return;
        }
        event.returnValue = security.isLocalOrPrivateHost(host);
    });

    ipcMain.on('validate-local-document-path', (event, inputPath) => {
        if (typeof inputPath !== 'string' || inputPath.length > 4096) {
            event.returnValue = { allowed: false, reason: 'invalid_path' };
            return;
        }
        event.returnValue = security.validateLocalDocumentPath(inputPath);
    });

    ipcMain.on('is-allowed-local-document-url', (event, url) => {
        if (typeof url !== 'string' || url.length > 4096) {
            event.returnValue = false;
            return;
        }
        event.returnValue = security.isAllowedLocalDocumentUrl(url);
    });

    ipcMain.handle('get-threat-shield-status', () => threatShield.getStatus());

    ipcMain.handle('threat-shield-bypass-host', (event, host) => threatShield.allowHostForSession(host));

    ipcMain.handle('threat-shield-refresh', async () => {
        const current = threatShield.getStatus();
        if (!current.enabled) {
            return { success: false, error: 'Threat protection is disabled', status: current };
        }
        try {
            await threatShield.refresh();
            return { success: true, status: threatShield.getStatus() };
        } catch (err) {
            return {
                success: false,
                error: err && err.message ? err.message : String(err),
                status: threatShield.getStatus()
            };
        }
    });

    ipcMain.handle('get-blocked-domains', () => {
        const cfg = config.loadBrowserConfig();
        return security.normalizeBlockedDomains(cfg.blocked_domains || []);
    });

    ipcMain.handle('add-blocked-domain', (event, rawInput) => {
        const gate = assertBlockedDomainsMutationAllowed();
        if (!gate.allowed) {
            return { success: false, error: gate.reason || 'Blocked Sites is locked.' };
        }
        const domain = security.normalizeBlockedDomainInput(rawInput);
        if (!domain) {
            return { success: false, error: 'Invalid domain or public suffix.' };
        }

        const cfg = config.loadBrowserConfig();
        const currentBlocked = security.normalizeBlockedDomains(cfg.blocked_domains || []);
        const alreadyBlocked = currentBlocked.includes(domain);
        if (!alreadyBlocked && currentBlocked.length >= 500) {
            return { success: false, error: 'Maximum of 500 blocked domains reached.' };
        }

        const nextBlocked = alreadyBlocked ? currentBlocked : [...currentBlocked, domain];
        const currentTrusted = Array.isArray(cfg.trusted_domains) ? cfg.trusted_domains : [];
        const nextTrusted = currentTrusted.filter((entry) => {
            const norm = String(entry || '').trim().toLowerCase().replace(/\.$/, '');
            return norm !== domain && !norm.endsWith(`.${domain}`);
        });
        const removedFromTrusted = nextTrusted.length !== currentTrusted.length;

        const patch = removedFromTrusted
            ? { blocked_domains: nextBlocked, trusted_domains: nextTrusted }
            : { blocked_domains: nextBlocked };
        const res = config.updateBrowserConfig(patch);
        if (!res || !res.success) {
            return { success: false, error: 'Failed to save blocked domain.' };
        }

        security.setBlockedDomains(nextBlocked);
        if (removedFromTrusted) {
            security.setTrustedDomains(nextTrusted);
        }

        return {
            success: true,
            domain,
            domains: nextBlocked,
            alreadyBlocked,
            removedFromTrusted,
            trustedDomains: nextTrusted
        };
    });

    ipcMain.handle('remove-blocked-domain', (event, rawDomain) => {
        const gate = assertBlockedDomainsMutationAllowed();
        if (!gate.allowed) {
            return { success: false, error: gate.reason || 'Blocked Sites is locked.' };
        }
        const domain = security.normalizeBlockedDomainInput(rawDomain);
        if (!domain) {
            return { success: false, error: 'Invalid domain.' };
        }

        const cfg = config.loadBrowserConfig();
        const currentBlocked = security.normalizeBlockedDomains(cfg.blocked_domains || []);
        const nextBlocked = currentBlocked.filter((entry) => entry !== domain);
        if (nextBlocked.length !== currentBlocked.length) {
            const res = config.updateBrowserConfig({ blocked_domains: nextBlocked });
            if (!res || !res.success) {
                return { success: false, error: 'Failed to update blocked domains.' };
            }
        }
        security.setBlockedDomains(nextBlocked);
        return { success: true, domain, domains: nextBlocked };
    });
}

module.exports = {
    registerSecurityIpc,
    isValidCertHostInput
};
