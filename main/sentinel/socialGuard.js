// main/sentinel/socialGuard.js
// Local social-engineering and ClickFix clipboard poisoning guard for Mise Sentinel v3

'use strict';

const crypto = require('node:crypto');
const { evaluateCredentialContext, extractRegistrableDomain } = require('./domainGuard');
const { evaluateTrapSignals } = require('./trapGuard');
const { evaluateFormSkimmerSignal } = require('./skimmerGuard');
const { buildAttackNarrative } = require('./narrative');

const MAX_CLIPBOARD_BYTES = 8192;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_PER_ORIGIN = 12;
const OVERRIDE_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_OVERRIDES = 20;

const DOWNLOAD_CRADLE_PATTERNS = [
    /(?:curl|wget)\b[^\n]*\|\s*(?:sh|bash|zsh|dash|ksh|osascript)\b/i,
    /(?:irm|iwr|invoke-webrequest|invoke-restmethod)\b[^\n]*\|\s*(?:iex|invoke-expression)\b/i,
    /\b(?:mshta|certutil\s+[^\n]*-urlcache|bitsadmin\s+[^\n]*\/transfer)\b/i,
    /\bregsvr32(?:\.exe)?\b[^\n]*(?:\/i:https?:\/\/|scrobj\.dll)/i,
    /\brundll32(?:\.exe)?\b[^\n]*(?:javascript:|https?:\/\/)/i,
    /\bmsiexec(?:\.exe)?\b[^\n]*\/i\s+https?:\/\//i,
    /\bwmic(?:\.exe)?\b[^\n]*process\s+call\s+create\b/i,
    /\bconhost(?:\.exe)?\b[^\n]*--headless\b/i,
    /\bosascript\b[^\n]*-e\b[^\n]*\bdo\s+shell\s+script\b/i,
    /\bxattr\b[^\n]*(?:com\.apple\.quarantine|\s-(?:[a-z]*c[a-z]*r|[a-z]*r[a-z]*c)\b)/i
];

const OBFUSCATED_EXEC_PATTERNS = [
    /\bbase64\s+(?:-d|\x2d\x2ddecode)\b/i,
    /(?:powershell|pwsh)\b[^\n]*(?:-enc(?:odedcommand)?|-e\s+[A-Za-z0-9+/=]{16,}|frombase64string)/i,
    /\beval\s+["'`$]/i
];

const INTERPRETER_ONELINER_PATTERNS = [
    /\b(?:bash|sh|zsh|cmd|powershell|pwsh)\s+(?:-c|\/c|-command)\b/i,
    /\b(?:python3?|perl|ruby|node)\s+-[ce]\b/i,
    /\bchmod\s+\+x\b/i,
    /(?:&&|\||;)\s*(?:curl|wget|bash|sh|chmod|rm\s+-rf|nc\s|ncat\s)/i
];

const SHELL_CRADLE_RULES = new Set([
    'SENTINEL-SH-001',
    'SENTINEL-SH-008',
    'SENTINEL-SH-012',
    'SENTINEL-PS-002',
    'SENTINEL-PS-003',
    'SENTINEL-MAC-004',
    'SENTINEL-MAC-005',
    'SENTINEL-MAC-006',
    'SENTINEL-WIN-009',
    'SENTINEL-WIN-010',
    'SENTINEL-WIN-011'
]);

const SHELL_OBFUSCATION_RULES = new Set([
    'SENTINEL-SH-002',
    'SENTINEL-SH-011',
    'SENTINEL-PS-001'
]);

function matchesAny(text, patterns) {
    for (let i = 0; i < patterns.length; i += 1) {
        if (patterns[i].test(text)) return true;
    }
    return false;
}

function isCommandLikeClipboardPayload(text) {
    if (typeof text !== 'string') return false;
    const trimmed = text.trim();
    if (trimmed.length < 8) return false;
    return (
        matchesAny(trimmed, DOWNLOAD_CRADLE_PATTERNS) ||
        matchesAny(trimmed, OBFUSCATED_EXEC_PATTERNS) ||
        matchesAny(trimmed, INTERPRETER_ONELINER_PATTERNS)
    );
}

function normaliseOrigin(rawOrigin) {
    if (typeof rawOrigin !== 'string') return 'unknown';
    const clean = rawOrigin.trim().toLowerCase().replace(/\.$/, '');
    if (!clean) return 'unknown';
    try {
        if (clean.includes('://')) {
            return new URL(clean).hostname.toLowerCase() || 'unknown';
        }
    } catch {
        return 'unknown';
    }
    return clean.slice(0, 253);
}

function defaultRandomHex() {
    return crypto.randomBytes(16).toString('hex');
}

function getDefaultClipboard() {
    return require('electron').clipboard;
}

function getDefaultCredentialDeps() {
    return {
        isTrustedDomain: (host) => {
            try {
                return require('../security/trustedDomains').isTrustedDomain(host);
            } catch {
                return false;
            }
        },
        getTrustedDomains: () => {
            try {
                return require('../security/trustedDomains').getTrustedDomains();
            } catch {
                return [];
            }
        },
        getBookmarkHosts: () => {
            try {
                const list = require('../storage').readBookmarks();
                const hosts = [];
                for (let i = 0; i < list.length; i += 1) {
                    const rawUrl = list[i] && list[i].url;
                    if (typeof rawUrl === 'string' && rawUrl) {
                        try {
                            const h = new URL(rawUrl).hostname;
                            if (h) hosts.push(h);
                        } catch {}
                    }
                }
                return hosts;
            } catch {
                return [];
            }
        },
        hasPriorHistoryVisit: (regDomain) => {
            if (!regDomain) return true;
            try {
                const history = require('../storage').getHistoryCache();
                for (let i = 0; i < history.length; i += 1) {
                    const entryUrl = history[i] && history[i].url;
                    if (typeof entryUrl === 'string' && entryUrl) {
                        try {
                            const h = new URL(entryUrl).hostname;
                            if (h && extractRegistrableDomain(h) === regDomain) return true;
                        } catch {}
                    }
                }
                return false;
            } catch {
                return true;
            }
        }
    };
}

function createSocialGuard({
    scanText,
    clipboardImpl = null,
    credentialDeps = null,
    now = Date.now,
    randomHex = defaultRandomHex
} = {}) {
    const rateLimitsByOrigin = new Map();
    const pendingOverrides = new Map();
    const allowedOrigins = new Set();
    const activeFlagsByOrigin = new Map();
    const ACTIVE_FLAG_TTL_MS = 10 * 60 * 1000;

    function recordActiveFlags(origin, findings) {
        if (!origin || origin === 'unknown' || !Array.isArray(findings) || findings.length === 0) return;
        const ts = now();
        let entry = activeFlagsByOrigin.get(origin);
        if (!entry || (ts - entry.updatedAt) > ACTIVE_FLAG_TTL_MS) {
            if (!entry && activeFlagsByOrigin.size >= 200) {
                const oldest = activeFlagsByOrigin.keys().next().value;
                if (oldest !== undefined) activeFlagsByOrigin.delete(oldest);
            }
            entry = { ruleIds: new Set(), updatedAt: ts };
            activeFlagsByOrigin.set(origin, entry);
        }
        entry.updatedAt = ts;
        for (let i = 0; i < findings.length; i += 1) {
            const rid = findings[i] && findings[i].ruleId;
            if (typeof rid === 'string' && rid.startsWith('SENTINEL-SE-')) {
                entry.ruleIds.add(rid);
            }
        }
    }

    function getActiveFlagsForOrigin(rawOrigin) {
        const origin = normaliseOrigin(rawOrigin);
        if (!origin || origin === 'unknown') return [];
        const entry = activeFlagsByOrigin.get(origin);
        if (!entry) return [];
        if ((now() - entry.updatedAt) > ACTIVE_FLAG_TTL_MS) {
            activeFlagsByOrigin.delete(origin);
            return [];
        }
        return Array.from(entry.ruleIds);
    }

    function resolveClipboard() {
        return clipboardImpl || getDefaultClipboard();
    }

    function checkRateLimit(origin) {
        const ts = now();
        let entries = rateLimitsByOrigin.get(origin);
        if (!entries) {
            entries = [];
            if (rateLimitsByOrigin.size >= 200) {
                const oldestKey = rateLimitsByOrigin.keys().next().value;
                if (oldestKey !== undefined) rateLimitsByOrigin.delete(oldestKey);
            }
            rateLimitsByOrigin.set(origin, entries);
        }
        while (entries.length > 0 && (ts - entries[0]) > RATE_LIMIT_WINDOW_MS) {
            entries.shift();
        }
        if (entries.length >= RATE_LIMIT_MAX_PER_ORIGIN) {
            return false;
        }
        entries.push(ts);
        return true;
    }

    function pruneOverrides(ts) {
        for (const [token, entry] of pendingOverrides.entries()) {
            if ((ts - entry.createdAt) > OVERRIDE_TTL_MS) {
                pendingOverrides.delete(token);
            }
        }
        while (pendingOverrides.size >= MAX_PENDING_OVERRIDES) {
            const oldestToken = pendingOverrides.keys().next().value;
            if (oldestToken === undefined) break;
            pendingOverrides.delete(oldestToken);
        }
    }

    async function evaluateClipboardWrite(payload = {}) {
        const rawText = typeof payload.text === 'string' ? payload.text : '';
        const text = rawText.slice(0, MAX_CLIPBOARD_BYTES);
        const origin = normaliseOrigin(payload.origin || payload.url);
        const hasSelection = payload.hasSelection !== false;
        const method = typeof payload.method === 'string' && payload.method ? payload.method : 'unknown';

        if (!checkRateLimit(origin)) {
            return { status: 'rate_limited', action: 'allow', findings: [] };
        }

        if (!isCommandLikeClipboardPayload(text)) {
            return { status: 'clean', action: 'allow', findings: [] };
        }

        const report = typeof scanText === 'function'
            ? await scanText(text, { fileName: 'clipboard-clickfix.sh', profile: 'shell' })
            : { verdict: 'clean', score: 0, findings: [] };

        const shellFindings = Array.isArray(report && report.findings) ? report.findings : [];
        const shellRuleIds = new Set(shellFindings.map((f) => f && f.ruleId).filter(Boolean));

        const hasSE001 = matchesAny(text, DOWNLOAD_CRADLE_PATTERNS) ||
            Array.from(SHELL_CRADLE_RULES).some((id) => shellRuleIds.has(id));
        const hasSE002 = matchesAny(text, OBFUSCATED_EXEC_PATTERNS) ||
            Array.from(SHELL_OBFUSCATION_RULES).some((id) => shellRuleIds.has(id));
        const hasSE003 = hasSelection === false && (
            hasSE001 || hasSE002 || (report && (report.verdict === 'caution' || report.verdict === 'danger'))
        );

        const seFindings = [];
        const previewSnippet = text.trim().slice(0, 160);

        if (hasSE001) {
            seFindings.push({
                ruleId: 'SENTINEL-SE-001',
                name: 'ClickFix Clipboard Download-and-Execute Cradle',
                category: 'social-engineering',
                severity: 'High',
                stage: 'execution',
                line: 1,
                explanation: `The page at ${origin} copied a remote download-and-execute command to your clipboard.`,
                snippet: previewSnippet,
                suppressed: false
            });
        }
        if (hasSE002) {
            seFindings.push({
                ruleId: 'SENTINEL-SE-002',
                name: 'Obfuscated Command Written to Clipboard',
                category: 'social-engineering',
                severity: 'High',
                stage: 'obfuscation',
                line: 1,
                explanation: `The page at ${origin} wrote an obfuscated or Base64-encoded command to your clipboard.`,
                snippet: previewSnippet,
                suppressed: false
            });
        }
        if (hasSE003) {
            seFindings.push({
                ruleId: 'SENTINEL-SE-003',
                name: 'Hidden Programmatic Clipboard Copy',
                category: 'social-engineering',
                severity: 'Medium',
                stage: 'staging',
                line: 1,
                explanation: `The page at ${origin} modified your clipboard programmatically without visible text selection.`,
                snippet: previewSnippet,
                suppressed: false
            });
        }

        const mergedFindings = [...seFindings, ...shellFindings];
        const baseScore = Number(report && report.score) || 0;
        const mergedScore = Math.min(100, Math.max(baseScore, hasSE001 || hasSE002 ? 85 : (hasSE003 ? 45 : baseScore)));
        const mergedVerdict = (hasSE001 || hasSE002 || (report && report.verdict === 'danger'))
            ? 'danger'
            : ((seFindings.length > 0 || (report && report.verdict === 'caution')) ? 'caution' : 'clean');

        const mergedReport = {
            ...(report || {}),
            fileName: `${origin} (clipboard)`,
            verdict: mergedVerdict,
            score: mergedScore,
            findings: mergedFindings,
            narrative: buildAttackNarrative({
                findings: mergedFindings,
                decodedLayers: report && report.decodedLayers,
                stages: ['social-engineering'],
                verdict: mergedVerdict
            })
        };

        if (hasSE001 || hasSE002) {
            recordActiveFlags(origin, seFindings);
            const cb = resolveClipboard();
            if (cb && typeof cb.writeText === 'function') {
                cb.writeText('');
            }
            const ts = now();
            pruneOverrides(ts);
            const overrideToken = randomHex();
            pendingOverrides.set(overrideToken, {
                text,
                origin,
                createdAt: ts
            });
            return {
                status: 'blocked',
                action: 'cleared',
                origin,
                method,
                overrideToken,
                commandPreview: text.slice(0, 320),
                summary: `Blocked a suspicious command copied by ${origin}. Your clipboard was cleared automatically.`,
                findings: mergedFindings,
                report: mergedReport
            };
        }

        if (seFindings.length > 0 || (report && report.verdict === 'danger')) {
            recordActiveFlags(origin, seFindings);
            return {
                status: 'warning',
                action: 'warn',
                origin,
                method,
                overrideToken: '',
                commandPreview: text.slice(0, 320),
                summary: `The page at ${origin} copied a potentially risky shell command to your clipboard.`,
                findings: mergedFindings,
                report: mergedReport
            };
        }

        return { status: 'clean', action: 'allow', findings: [] };
    }

    function consumeOverrideAndCopy(token) {
        if (typeof token !== 'string' || !token) {
            return { copied: false, reason: 'INVALID_OR_EXPIRED_TOKEN' };
        }
        const entry = pendingOverrides.get(token);
        if (!entry) {
            return { copied: false, reason: 'INVALID_OR_EXPIRED_TOKEN' };
        }
        pendingOverrides.delete(token);
        if ((now() - entry.createdAt) > OVERRIDE_TTL_MS) {
            return { copied: false, reason: 'INVALID_OR_EXPIRED_TOKEN' };
        }
        const cb = resolveClipboard();
        if (cb && typeof cb.writeText === 'function') {
            cb.writeText(entry.text);
        }
        return { copied: true, origin: entry.origin };
    }

    function allowOriginForSession(rawOrigin) {
        const origin = normaliseOrigin(rawOrigin);
        if (!origin || origin === 'unknown') return { allowed: false, origin: '' };
        if (!allowedOrigins.has(origin) && allowedOrigins.size >= 200) {
            const oldest = allowedOrigins.values().next().value;
            if (oldest !== undefined) allowedOrigins.delete(oldest);
        }
        allowedOrigins.add(origin);
        return { allowed: true, origin };
    }

    function evaluateCredentialForm(payload = {}) {
        const origin = normaliseOrigin(payload.origin || payload.url);
        if (origin !== 'unknown' && allowedOrigins.has(origin)) {
            return { status: 'allowed_session', action: 'allow', findings: [] };
        }
        if (!checkRateLimit(origin)) {
            return { status: 'rate_limited', action: 'allow', findings: [] };
        }
        const deps = credentialDeps || getDefaultCredentialDeps();
        const res = evaluateCredentialContext(payload, deps);
        if (res && res.action === 'warn') {
            recordActiveFlags(origin, res.findings);
        }
        return res;
    }

    function evaluatePageTrap(payload = {}) {
        const origin = normaliseOrigin(payload.origin || payload.url);
        if (origin !== 'unknown' && allowedOrigins.has(origin)) {
            return { status: 'allowed_session', action: 'allow', findings: [] };
        }
        if (!checkRateLimit(origin)) {
            return { status: 'rate_limited', action: 'allow', findings: [] };
        }
        const deps = credentialDeps || getDefaultCredentialDeps();
        const res = evaluateTrapSignals(payload, deps);
        if (res && res.action === 'escape') {
            recordActiveFlags(origin, res.findings);
        }
        return res;
    }

    function evaluateFormSkimmer(payload = {}) {
        const origin = normaliseOrigin(payload.origin || payload.pageOrigin || payload.url);
        if (origin !== 'unknown' && allowedOrigins.has(origin)) {
            return { status: 'allowed_session', action: 'allow', findings: [] };
        }
        if (!checkRateLimit(origin)) {
            return { status: 'rate_limited', action: 'allow', findings: [] };
        }
        const res = evaluateFormSkimmerSignal(payload);
        if (res && res.action === 'warn') {
            recordActiveFlags(origin, res.findings);
        }
        return res;
    }

    function resetState() {
        rateLimitsByOrigin.clear();
        pendingOverrides.clear();
        allowedOrigins.clear();
        activeFlagsByOrigin.clear();
    }

    return {
        evaluateClipboardWrite,
        consumeOverrideAndCopy,
        evaluateCredentialForm,
        evaluatePageTrap,
        evaluateFormSkimmer,
        allowOriginForSession,
        getActiveFlagsForOrigin,
        resetState
    };
}

let defaultSocialGuard = null;

function getDefaultSocialGuard(opts = {}) {
    if (!defaultSocialGuard) {
        defaultSocialGuard = createSocialGuard(opts);
    }
    return defaultSocialGuard;
}

module.exports = {
    MAX_CLIPBOARD_BYTES,
    RATE_LIMIT_MAX_PER_ORIGIN,
    OVERRIDE_TTL_MS,
    isCommandLikeClipboardPayload,
    createSocialGuard,
    getDefaultSocialGuard
};
