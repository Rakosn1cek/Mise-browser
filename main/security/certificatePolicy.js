// main/security/certificatePolicy.js
// TLS certificate exception management and local/private network trust rules

const { isLocalOrPrivateHost } = require('../urlUtils');

let allowLocalCertificates = true;
let trustedCertificates = new Set();

function setAllowLocalCertificates(enabled) {
    allowLocalCertificates = enabled !== false;
}

function getAllowLocalCertificates() {
    return allowLocalCertificates;
}

function setTrustedCertificates(certList) {
    trustedCertificates = new Set(
        Array.isArray(certList)
            ? certList.map(h => String(h || '').trim().toLowerCase()).filter(Boolean)
            : []
    );
}

function getTrustedCertificates() {
    return Array.from(trustedCertificates);
}

function addTrustedCertificate(host) {
    if (!host || typeof host !== 'string') return false;
    const clean = host.trim().toLowerCase();
    if (clean) {
        trustedCertificates.add(clean);
        return true;
    }
    return false;
}

function removeTrustedCertificate(host) {
    if (!host || typeof host !== 'string') return false;
    const clean = host.trim().toLowerCase();
    return trustedCertificates.delete(clean);
}

function isCertificateAllowed(urlString, context = {}) {
    if (!urlString || typeof urlString !== 'string') return false;
    try {
        const parsed = new URL(urlString);
        const host = parsed.host.toLowerCase();
        const hostname = parsed.hostname.toLowerCase();

        if (trustedCertificates.has(host) || trustedCertificates.has(hostname)) {
            const isMainFrame = context.isMainFrame !== false;
            const topLevelUrl = context.topLevelUrl || '';
            if (isMainFrame) {
                return true;
            }
            if (!topLevelUrl) {
                return false;
            }
            try {
                const topParsed = new URL(topLevelUrl);
                if (topParsed.host.toLowerCase() === host || topParsed.hostname.toLowerCase() === hostname) {
                    return true;
                }
            } catch (_) {}
            return false;
        }

        if (allowLocalCertificates && isLocalOrPrivateHost(hostname)) {
            // Guard against public websites attempting to scan or interact with private network endpoints.
            // A local certificate error is only bypassed for top-level user tab navigations (isMainFrame),
            // or when the calling webContents is already running on a local or private origin.
            const isMainFrame = context.isMainFrame !== false;
            const topLevelUrl = context.topLevelUrl || '';
            let isTopLevelLocal = false;
            if (topLevelUrl) {
                try {
                    const topHost = new URL(topLevelUrl).hostname;
                    isTopLevelLocal = isLocalOrPrivateHost(topHost);
                } catch (_) {}
            }

            if (isMainFrame || isTopLevelLocal) {
                return true;
            }

            // Cross-origin or detached subframe request into local network: fail closed
            return false;
        }
    } catch (_) {
        return false;
    }
    return false;
}

module.exports = {
    setAllowLocalCertificates,
    getAllowLocalCertificates,
    setTrustedCertificates,
    getTrustedCertificates,
    addTrustedCertificate,
    removeTrustedCertificate,
    isCertificateAllowed
};
