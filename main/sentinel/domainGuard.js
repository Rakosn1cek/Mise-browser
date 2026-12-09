// main/sentinel/domainGuard.js
// Local credential, lookalike domain, and form-action guard for Mise Sentinel v3

'use strict';

const { damerauLevenshtein, normaliseConfusables } = require('./supplyChain/typosquat');
const { isRawIpHost } = require('./urlSafety');
const { buildAttackNarrative } = require('./narrative');

const TOP_BRAND_DOMAINS = [
    'google.com', 'microsoft.com', 'apple.com', 'icloud.com', 'paypal.com',
    'amazon.com', 'amazon.co.uk', 'github.com', 'gitlab.com', 'bitbucket.org',
    'dropbox.com', 'linkedin.com', 'facebook.com', 'instagram.com', 'whatsapp.com',
    'discord.com', 'slack.com', 'steampowered.com', 'netflix.com', 'spotify.com',
    'stripe.com', 'coinbase.com', 'binance.com', 'kraken.com', 'chase.com',
    'bankofamerica.com', 'wellsfargo.com', 'hsbc.co.uk', 'barclays.co.uk',
    'lloydsbank.co.uk', 'natwest.com', 'monzo.com', 'revolut.com', 'wise.com',
    'proton.me', 'protonmail.com', 'cloudflare.com', 'digitalocean.com', 'okta.com',
    'auth0.com', 'adobe.com', 'docusign.com', 'zoom.us', 'twitter.com',
    'reddit.com', 'ebay.com', 'ebay.co.uk', 'gov.uk', 'irs.gov',
    'dhl.com', 'fedex.com', 'ups.com', 'royalmail.com', 'booking.com',
    'airbnb.com', 'uber.com'
];

const ABUSED_FREE_HOSTING_SUFFIXES = [
    'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app', 'web.app',
    'firebaseapp.com', 'github.io', 'gitlab.io', 'herokuapp.com', 'appspot.com',
    'azurewebsites.net', 'blogspot.com', 'sites.google.com', 'weebly.com',
    'wixsite.com', 'ngrok-free.app', 'ngrok.io', 'trycloudflare.com',
    'duckdns.org', 'surge.sh', 'glitch.me', 'replit.app'
];

const TWO_PART_SUFFIXES = new Set([
    'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'me.uk',
    'com.au', 'net.au', 'org.au', 'co.jp', 'co.nz',
    'co.in', 'co.za', 'com.br', 'com.cn', 'com.mx', 'com.tr'
]);

const PUNYCODE_PREFIX = 'xn\x2d\x2d';

function normaliseHost(rawHost) {
    if (typeof rawHost !== 'string') return '';
    let host = rawHost.trim().toLowerCase();
    if (!host) return '';
    if (host.includes('://')) {
        try {
            host = new URL(host).hostname.toLowerCase();
        } catch {
            return '';
        }
    }
    const colon = host.indexOf(':');
    if (colon !== -1 && host.indexOf(':', colon + 1) === -1) {
        host = host.slice(0, colon);
    }
    return host.replace(/\.+$/, '');
}

function extractRegistrableDomain(hostname) {
    const clean = normaliseHost(hostname);
    if (!clean || isRawIpHost(clean)) return clean;
    const parts = clean.split('.').filter(Boolean);
    if (parts.length <= 2) return parts.join('.');
    const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (TWO_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) {
        return parts.slice(-3).join('.');
    }
    return parts.slice(-2).join('.');
}

function extractSld(registrableDomain) {
    const clean = normaliseHost(registrableDomain);
    if (!clean) return '';
    const parts = clean.split('.');
    return parts[0] || '';
}

function hasPunycodeOrHomoglyph(hostname) {
    const clean = normaliseHost(hostname);
    if (!clean) return false;
    const labels = clean.split('.');
    for (let i = 0; i < labels.length; i += 1) {
        const label = labels[i];
        if (label.startsWith(PUNYCODE_PREFIX)) return true;
        if (/[^\x00-\x7F]/.test(label)) return true;
    }
    return false;
}

function isAbusedFreeHostingHost(hostname) {
    const clean = normaliseHost(hostname);
    if (!clean) return false;
    for (let i = 0; i < ABUSED_FREE_HOSTING_SUFFIXES.length; i += 1) {
        const suffix = ABUSED_FREE_HOSTING_SUFFIXES[i];
        if (clean === suffix || clean.endsWith(`.${suffix}`)) {
            return true;
        }
    }
    return false;
}

function buildProtectedSet(extraProtectedDomains = []) {
    const set = new Set();
    for (let i = 0; i < TOP_BRAND_DOMAINS.length; i += 1) {
        set.add(extractRegistrableDomain(TOP_BRAND_DOMAINS[i]));
    }
    if (Array.isArray(extraProtectedDomains)) {
        for (let i = 0; i < extraProtectedDomains.length; i += 1) {
            const reg = extractRegistrableDomain(extraProtectedDomains[i]);
            if (reg && reg.includes('.') && !isRawIpHost(reg)) {
                set.add(reg);
            }
        }
    }
    return set;
}

function findLookalikeTarget(hostname, extraProtectedDomains = []) {
    const cleanHost = normaliseHost(hostname);
    if (!cleanHost || isRawIpHost(cleanHost)) return null;

    const hostReg = extractRegistrableDomain(cleanHost);
    const hostSld = extractSld(hostReg);
    if (!hostReg || !hostSld) return null;

    const protectedSet = buildProtectedSet(extraProtectedDomains);
    if (protectedSet.has(hostReg)) {
        return null;
    }

    const subdomainLabels = cleanHost.split('.').slice(0, -hostReg.split('.').length);
    const sldTokens = hostSld.split('-').filter(Boolean);
    const normHostSld = normaliseConfusables(hostSld);

    for (const targetDomain of protectedSet) {
        const targetSld = extractSld(targetDomain);
        if (!targetSld) continue;

        // 1. Subdomain or hyphen-token brand impersonation (e.g. paypal.com.evil.xyz or github-login.xyz)
        if (targetSld.length >= 5) {
            if (subdomainLabels.includes(targetSld) || (sldTokens.length > 1 && sldTokens.includes(targetSld))) {
                return { target: targetDomain, reason: 'brand-impersonation', distance: 0 };
            }
        }

        // 2. Confusable character match (e.g. paypa1.com, g00gle.com)
        if (targetSld.length >= 4 && hostSld !== targetSld && normHostSld === normaliseConfusables(targetSld)) {
            return { target: targetDomain, reason: 'confusable-homoglyph', distance: 1 };
        }

        // 3. Damerau-Levenshtein edit distance on SLD
        if (Math.abs(hostSld.length - targetSld.length) <= 2) {
            const maxDist = targetSld.length >= 8 ? 2 : (targetSld.length >= 5 ? 1 : 0);
            if (maxDist > 0) {
                const dist = damerauLevenshtein(hostSld, targetSld);
                if (dist > 0 && dist <= maxDist) {
                    return { target: targetDomain, reason: 'typosquat-distance', distance: dist };
                }
            }
        }
    }

    return null;
}

function parseUrlParts(rawUrl, fallbackOrigin) {
    let protocol = '';
    let hostname = '';
    if (typeof rawUrl === 'string' && rawUrl) {
        try {
            const u = new URL(rawUrl);
            protocol = (u.protocol || '').toLowerCase();
            hostname = normaliseHost(u.hostname || '');
        } catch {
            protocol = '';
            hostname = '';
        }
    }
    if (!hostname && typeof fallbackOrigin === 'string') {
        hostname = normaliseHost(fallbackOrigin);
    }
    return { protocol, hostname };
}

function evaluateCredentialContext(payload = {}, deps = {}) {
    const { protocol, hostname } = parseUrlParts(payload.url, payload.origin);
    const isPrivate = payload.isPrivate === true;
    const inputKind = typeof payload.inputKind === 'string' ? payload.inputKind : 'password';

    if (hostname && typeof deps.isTrustedDomain === 'function' && deps.isTrustedDomain(hostname)) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const extraProtected = [];
    if (typeof deps.getBookmarkHosts === 'function') {
        const bHosts = deps.getBookmarkHosts();
        if (Array.isArray(bHosts)) extraProtected.push(...bHosts);
    }
    if (typeof deps.getTrustedDomains === 'function') {
        const tHosts = deps.getTrustedDomains();
        if (Array.isArray(tHosts)) extraProtected.push(...tHosts);
    }

    const findings = [];
    const displayHost = hostname || protocol || 'unknown';

    if (hostname && hasPunycodeOrHomoglyph(hostname)) {
        findings.push({
            ruleId: 'SENTINEL-SE-004',
            name: 'Punycode or IDN Homoglyph Credential Domain',
            category: 'social-engineering',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: `The domain "${hostname}" uses Punycode or non-ASCII characters while requesting ${inputKind} details.`,
            snippet: hostname,
            suppressed: false
        });
    }

    const lookalike = hostname ? findLookalikeTarget(hostname, extraProtected) : null;
    if (lookalike) {
        findings.push({
            ruleId: 'SENTINEL-SE-005',
            name: `Lookalike Domain Impersonating ${lookalike.target}`,
            category: 'social-engineering',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: `The domain "${hostname}" closely resembles "${lookalike.target}" (${lookalike.reason}).`,
            snippet: `${hostname} -> ${lookalike.target}`,
            suppressed: false
        });
    }

    if (typeof payload.formAction === 'string' && payload.formAction && hostname) {
        try {
            const actionUrl = new URL(payload.formAction, payload.url || `https://${hostname}`);
            const actionProto = (actionUrl.protocol || '').toLowerCase();
            if (actionProto === 'http:' || actionProto === 'https:') {
                const actionHost = normaliseHost(actionUrl.hostname);
                if (actionHost && extractRegistrableDomain(actionHost) !== extractRegistrableDomain(hostname)) {
                    findings.push({
                        ruleId: 'SENTINEL-SE-006',
                        name: 'Cross-Origin Credential Form Submission',
                        category: 'social-engineering',
                        severity: 'High',
                        stage: 'exfiltration',
                        line: 1,
                        explanation: `This form submits ${inputKind} data from "${hostname}" to an unrelated domain ("${actionHost}").`,
                        snippet: `${hostname} -> ${actionHost}`,
                        suppressed: false
                    });
                }
            }
        } catch {
            // Ignore malformed formAction strings
        }
    }

    const isUnsafeHostOrProto = protocol === 'data:' || protocol === 'blob:' ||
        (hostname && (isRawIpHost(hostname) || isAbusedFreeHostingHost(hostname)));
    if (isUnsafeHostOrProto) {
        findings.push({
            ruleId: 'SENTINEL-SE-007',
            name: 'Credential Input on High-Risk Host or Scheme',
            category: 'social-engineering',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: `Sensitive ${inputKind} input is hosted on a raw IP, inline scheme, or free-hosting subdomain ("${displayHost}").`,
            snippet: displayHost,
            suppressed: false
        });
    }

    if (!isPrivate && hostname && typeof deps.hasPriorHistoryVisit === 'function') {
        const regDomain = extractRegistrableDomain(hostname);
        if (regDomain && !deps.hasPriorHistoryVisit(regDomain)) {
            findings.push({
                ruleId: 'SENTINEL-SE-008',
                name: 'First-Time Credential Prompt on Unvisited Domain',
                category: 'social-engineering',
                severity: 'Low',
                stage: 'staging',
                line: 1,
                explanation: `You have no prior browsing history on "${regDomain}", and it is requesting ${inputKind} details.`,
                snippet: regDomain,
                suppressed: false
            });
        }
    }

    if (findings.length === 0) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const ruleIds = new Set(findings.map((f) => f.ruleId));
    const hasHighPhish = ruleIds.has('SENTINEL-SE-004') || ruleIds.has('SENTINEL-SE-005') || ruleIds.has('SENTINEL-SE-006');
    const hasSe007 = ruleIds.has('SENTINEL-SE-007');

    let status = 'notice';
    let action = 'notice';
    let verdict = 'clean';
    let score = 15;
    let badgeLabel = 'FIRST-TIME LOGIN';

    if (hasHighPhish) {
        status = 'warning';
        action = 'warn';
        verdict = 'danger';
        score = 85;
        badgeLabel = 'PHISHING WARNING';
    } else if (hasSe007) {
        status = 'warning';
        action = 'warn';
        verdict = 'caution';
        score = 55;
        badgeLabel = 'CREDENTIAL WARNING';
    }

    return {
        status,
        action,
        badgeLabel,
        origin: hostname || displayHost,
        allowOriginOption: true,
        summary: findings[0].explanation,
        findings,
        report: {
            fileName: `${displayHost} (credential form)`,
            verdict,
            score,
            findings,
            narrative: buildAttackNarrative({
                findings,
                stages: ['social-engineering'],
                verdict
            })
        }
    };
}

module.exports = {
    TOP_BRAND_DOMAINS,
    ABUSED_FREE_HOSTING_SUFFIXES,
    extractRegistrableDomain,
    extractSld,
    hasPunycodeOrHomoglyph,
    isAbusedFreeHostingHost,
    findLookalikeTarget,
    evaluateCredentialContext
};
