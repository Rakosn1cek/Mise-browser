// main/sentinel/trapGuard.js
// Browser-in-the-Browser (BitB) and scareware trap detector for Mise Sentinel v3

'use strict';

const { extractRegistrableDomain } = require('./domainGuard');
const { buildAttackNarrative } = require('./narrative');

const KNOWN_OAUTH_HOSTS = [
    'accounts.google.com',
    'login.microsoftonline.com',
    'appleid.apple.com',
    'github.com',
    'paypal.com',
    'facebook.com'
];

const SCAREWARE_PATTERNS = [
    /\b(?:virus|trojan|malware|spyware)\s+(?:detected|found|alert)\b/i,
    /\b(?:your\s+(?:computer|pc|system|device)\s+(?:is|has\s+been)\s+(?:infected|locked|blocked|compromised))\b/i,
    /\b(?:windows\s+defender\s+(?:alert|security\s+warning)|call\s+(?:microsoft|apple|tech)\s+support)\b/i,
    /\b(?:do\s+not\s+(?:restart|close|turn\s+off)\s+your\s+(?:computer|browser))\b/i
];

const FAKE_UPDATE_PATTERNS = [
    /\b(?:your\s+(?:chrome|browser|firefox|edge|safari|mise)\s+(?:is\s+out\s+of\s+date|needs?\s+(?:an?\s+)?(?:urgent|critical)\s+update))\b/i,
    /\b(?:critical\s+browser\s+update\s+required|urgent\s+security\s+update\s+required)\b/i,
    /\b(?:missing\s+font|hoeflertext|chrome\s+font\s+pack|flash\s+player\s+update\s+required)\b/i,
    /\b(?:download\s+(?:and\s+install\s+)?the\s+latest\s+(?:browser|chrome|system)\s+update\s+to\s+continue)\b/i
];

function matchesAnyPattern(text, patterns) {
    if (typeof text !== 'string' || !text) return false;
    for (let i = 0; i < patterns.length; i += 1) {
        if (patterns[i].test(text)) return true;
    }
    return false;
}

function matchesScarewareText(text) {
    return matchesAnyPattern(text, SCAREWARE_PATTERNS);
}

function matchesFakeUpdateText(text) {
    return matchesAnyPattern(text, FAKE_UPDATE_PATTERNS);
}

function extractUrlHost(text) {
    if (typeof text !== 'string' || !text) return '';
    const urlMatch = /https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/i.exec(text);
    if (urlMatch && urlMatch[1]) {
        return urlMatch[1].toLowerCase().replace(/\.+$/, '');
    }
    const lower = text.toLowerCase();
    for (let i = 0; i < KNOWN_OAUTH_HOSTS.length; i += 1) {
        if (lower.includes(KNOWN_OAUTH_HOSTS[i])) {
            return KNOWN_OAUTH_HOSTS[i];
        }
    }
    return '';
}

function parseHostname(rawUrl, fallbackOrigin) {
    if (typeof rawUrl === 'string' && rawUrl) {
        try {
            const h = new URL(rawUrl).hostname.toLowerCase().replace(/\.+$/, '');
            if (h) return h;
        } catch {}
    }
    if (typeof fallbackOrigin === 'string' && fallbackOrigin) {
        return fallbackOrigin.trim().toLowerCase().replace(/\.+$/, '');
    }
    return '';
}

function evaluateTrapSignals(payload = {}, deps = {}) {
    const hostname = parseHostname(payload.url, payload.origin);
    if (hostname && typeof deps.isTrustedDomain === 'function' && deps.isTrustedDomain(hostname)) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const fakeUrlText = typeof payload.fakeUrlText === 'string' ? payload.fakeUrlText.slice(0, 300) : '';
    const overlayZIndex = Number(payload.overlayZIndex) || 0;
    const hasPasswordInput = payload.hasPasswordInput === true;
    const isFullscreen = payload.isFullscreen === true;
    const dialogBurstCount = Number(payload.dialogBurstCount) || 0;
    const notificationBurstCount = Number(payload.notificationBurstCount) || 0;
    const lureText = typeof payload.lureText === 'string' ? payload.lureText.slice(0, 1000) : '';
    const hasDownloadCta = payload.hasDownloadCta === true;

    const findings = [];
    const displayHost = hostname || 'unknown';

    // SE-009: Browser-in-the-Browser (BitB) fake OAuth popup window
    if (hasPasswordInput && overlayZIndex >= 100 && fakeUrlText) {
        const spoofedHost = extractUrlHost(fakeUrlText);
        if (spoofedHost && extractRegistrableDomain(spoofedHost) !== extractRegistrableDomain(hostname)) {
            findings.push({
                ruleId: 'SENTINEL-SE-009',
                name: 'Suspected Browser-in-the-Browser Fake Login Window',
                category: 'social-engineering',
                severity: 'High',
                stage: 'staging',
                line: 1,
                explanation: `The page at "${displayHost}" is rendering an in-page login overlay pretending to be "${spoofedHost}".`,
                snippet: `${displayHost} -> ${spoofedHost}`,
                suppressed: false
            });
        }
    }

    // SE-010: Fullscreen combined with alert/notification burst or scareware lockup
    if (isFullscreen && (dialogBurstCount >= 2 || notificationBurstCount >= 2 || matchesScarewareText(lureText))) {
        findings.push({
            ruleId: 'SENTINEL-SE-010',
            name: 'Fullscreen Scareware or Dialog Burst Trap',
            category: 'social-engineering',
            severity: 'High',
            stage: 'execution',
            line: 1,
            explanation: `The page at "${displayHost}" entered fullscreen with scareware or rapid dialog/notification spam.`,
            snippet: displayHost,
            suppressed: false
        });
    }

    // SE-011: Fake browser or OS update download lure
    if ((hasDownloadCta || overlayZIndex >= 100) && matchesFakeUpdateText(lureText)) {
        findings.push({
            ruleId: 'SENTINEL-SE-011',
            name: 'Fake Browser or System Update Lure',
            category: 'social-engineering',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: `The page at "${displayHost}" is displaying a deceptive browser or system update prompt.`,
            snippet: lureText.trim().slice(0, 140),
            suppressed: false
        });
    }

    if (findings.length === 0) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const topRule = findings[0].ruleId;
    let badgeLabel = 'PAGE TRAP';
    if (topRule === 'SENTINEL-SE-009') badgeLabel = 'FAKE LOGIN WINDOW';
    else if (topRule === 'SENTINEL-SE-010') badgeLabel = 'SCAREWARE TRAP';
    else if (topRule === 'SENTINEL-SE-011') badgeLabel = 'FAKE UPDATE LURE';

    return {
        status: 'blocked',
        action: 'escape',
        badgeLabel,
        origin: displayHost,
        escapeAction: true,
        allowOriginOption: true,
        summary: findings[0].explanation,
        findings,
        report: {
            fileName: `${displayHost} (page trap)`,
            verdict: 'danger',
            score: 90,
            findings,
            narrative: buildAttackNarrative({
                findings,
                stages: ['social-engineering'],
                verdict: 'danger'
            })
        }
    };
}

module.exports = {
    KNOWN_OAUTH_HOSTS,
    SCAREWARE_PATTERNS,
    FAKE_UPDATE_PATTERNS,
    extractUrlHost,
    matchesScarewareText,
    matchesFakeUpdateText,
    evaluateTrapSignals
};
