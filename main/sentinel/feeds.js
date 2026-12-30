// main/sentinel/feeds.js
// Ed25519-signed rule and hash feed verifier with provenance, anti-rollback, and PII-scrubbed export

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { YaraEngine } = require('./signatures/yaraEngine');

const REQUIRED_PROVENANCE_FIELDS = Object.freeze([
    'id',
    'author',
    'createdAt',
    'description',
    'category',
    'falsePositiveNotes',
    'testVectors',
    'signature'
]);

const RULE_ID_RE = /^[A-Za-z0-9_.-]{3,64}$/;
const GITHUB_ISSUES_URL = 'https://github.com/Rakosn1cek/Mise-browser/issues/new';

const OFFICIAL_FEED_PUBLIC_KEY_PEM = [
    '-----BEGIN PUBLIC KEY-----',
    'MCowBQYDK2VwAyEALbMwZtO6o9sb9xHQrxR9aIj+ixD8CBGWt1hz1Owkk0I=',
    '-----END PUBLIC KEY-----'
].join('\n');

let cachedDefaultFeedBundle = null;
let configuredUserFeedDir = '';

function resetFeedBundleCache() {
    cachedDefaultFeedBundle = null;
}

function setUserFeedDir(dir) {
    configuredUserFeedDir = (typeof dir === 'string' && dir.trim()) ? dir.trim() : '';
    resetFeedBundleCache();
}

function getDefaultFeedSearchDirs() {
    const envDir = (typeof process.env.MISE_SENTINEL_DIR === 'string' && process.env.MISE_SENTINEL_DIR.trim())
        ? process.env.MISE_SENTINEL_DIR.trim()
        : '';
    let userSentinelDir = configuredUserFeedDir || envDir;
    if (!userSentinelDir && typeof os.homedir === 'function') {
        userSentinelDir = path.join(os.homedir(), '.config', 'mise-browser', 'sentinel');
    }
    const dirs = [];
    if (userSentinelDir) dirs.push(userSentinelDir);
    dirs.push(path.join(__dirname, 'rules'));
    return dirs;
}

function loadVerifiedFeedBundle({ searchDirs, publicKeyPem = OFFICIAL_FEED_PUBLIC_KEY_PEM } = {}) {
    const useDefaultCache = !searchDirs && publicKeyPem === OFFICIAL_FEED_PUBLIC_KEY_PEM;
    if (useDefaultCache && cachedDefaultFeedBundle) {
        return cachedDefaultFeedBundle;
    }

    const dirs = Array.isArray(searchDirs) && searchDirs.length > 0
        ? searchDirs
        : getDefaultFeedSearchDirs();

    let result = {
        verified: false,
        sourceDir: null,
        version: 0,
        rules: [],
        killChain: null
    };

    for (let i = 0; i < dirs.length; i += 1) {
        const dir = dirs[i];
        if (!dir) continue;
        const feedPath = path.join(dir, 'sentinel-feed.json');
        const sigPath = path.join(dir, 'sentinel-feed.sig');
        if (!fs.existsSync(feedPath) || !fs.existsSync(sigPath)) continue;

        try {
            const rawBytes = fs.readFileSync(feedPath);
            const sigStr = fs.readFileSync(sigPath, 'utf8');
            if (!verifySignedManifest(rawBytes, sigStr, publicKeyPem)) continue;

            const parsed = JSON.parse(rawBytes.toString('utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;

            result = {
                verified: true,
                sourceDir: dir,
                version: typeof parsed.version === 'number' ? parsed.version : 0,
                rules: Array.isArray(parsed.rules) ? parsed.rules : [],
                killChain: parsed.killChain && typeof parsed.killChain === 'object' ? parsed.killChain : null
            };
            break;
        } catch {
            // Skip unreadable or malformed feed candidates
        }
    }

    if (useDefaultCache) {
        cachedDefaultFeedBundle = result;
    }
    return result;
}

function loadMergedBaselineRules(baselinePath = path.join(__dirname, 'rules', 'baseline-signatures.json')) {
    const raw = fs.readFileSync(baselinePath, 'utf8');
    const base = JSON.parse(raw);
    const baseRules = Array.isArray(base && base.rules) ? base.rules : [];
    const feed = loadVerifiedFeedBundle();
    if (!feed.verified || !Array.isArray(feed.rules) || feed.rules.length === 0) {
        return { version: (base && base.version) || '1.0.0', rules: baseRules };
    }

    const byId = new Map();
    for (let i = 0; i < baseRules.length; i += 1) {
        if (baseRules[i] && baseRules[i].id) {
            byId.set(baseRules[i].id, baseRules[i]);
        }
    }
    for (let i = 0; i < feed.rules.length; i += 1) {
        if (feed.rules[i] && feed.rules[i].id) {
            byId.set(feed.rules[i].id, feed.rules[i]);
        }
    }
    return {
        version: feed.version || (base && base.version) || '1.0.0',
        rules: Array.from(byId.values())
    };
}

function validateRuleProvenance(rule) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
        return { valid: false, missing: [...REQUIRED_PROVENANCE_FIELDS] };
    }

    const missing = [];
    if (typeof rule.id !== 'string' || !RULE_ID_RE.test(rule.id)) missing.push('id');
    if (typeof rule.author !== 'string' || !rule.author.trim() || rule.author.length > 120) missing.push('author');
    if (typeof rule.createdAt !== 'string' || !Number.isFinite(Date.parse(rule.createdAt))) missing.push('createdAt');
    if (typeof rule.description !== 'string' || !rule.description.trim()) missing.push('description');
    if (typeof rule.category !== 'string' || !rule.category.trim()) missing.push('category');
    if (typeof rule.falsePositiveNotes !== 'string') missing.push('falsePositiveNotes');

    const hasArrayVectors = Array.isArray(rule.testVectors) && rule.testVectors.length > 0;
    const hasObjectVectors = Boolean(
        rule.testVectors &&
        typeof rule.testVectors === 'object' &&
        !Array.isArray(rule.testVectors) &&
        Array.isArray(rule.testVectors.malicious) &&
        rule.testVectors.malicious.length > 0
    );
    if (!hasArrayVectors && !hasObjectVectors) missing.push('testVectors');

    if (typeof rule.signature !== 'string' || !rule.signature.trim()) missing.push('signature');

    return { valid: missing.length === 0, missing };
}

function verifySignedManifest(manifestBytes, signatureBase64, publicKeyPem) {
    if (!manifestBytes || !signatureBase64 || !publicKeyPem) return false;
    try {
        const data = Buffer.isBuffer(manifestBytes) ? manifestBytes : Buffer.from(manifestBytes, 'utf8');
        const sig = Buffer.from(String(signatureBase64).trim(), 'base64');
        return crypto.verify(null, data, publicKeyPem, sig);
    } catch {
        return false;
    }
}

async function writeAtomic0o600(filePath, content) {
    const dir = path.dirname(filePath);
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    const fh = await fs.promises.open(tmpPath, 'w', 0o600);
    try {
        await fh.writeFile(content, 'utf8');
        await fh.sync();
    } finally {
        await fh.close();
    }
    if (process.platform !== 'win32') {
        await fs.promises.chmod(tmpPath, 0o600);
    }
    await fs.promises.rename(tmpPath, filePath);
}

async function applySignedFeedUpdate({
    manifestBytes,
    signatureBase64,
    publicKeyPem,
    currentVersion = 0,
    targetDir,
    isPrivate = false
} = {}) {
    if (isPrivate === true) {
        return { updated: false, reason: 'Private Mode blocks feed updates', version: currentVersion };
    }

    if (!verifySignedManifest(manifestBytes, signatureBase64, publicKeyPem)) {
        const err = new Error('Ed25519 signature verification failed for rule feed.');
        err.code = 'INVALID_FEED_SIGNATURE';
        throw err;
    }

    const rawStr = Buffer.isBuffer(manifestBytes) ? manifestBytes.toString('utf8') : String(manifestBytes);
    const manifest = JSON.parse(rawStr);

    if (typeof manifest.version !== 'number' || !Number.isFinite(manifest.version)) {
        const err = new Error('Feed manifest is missing a numeric version.');
        err.code = 'INVALID_FEED_VERSION';
        throw err;
    }

    if (manifest.version <= currentVersion) {
        const err = new Error(`Feed rollback rejected (incoming v${manifest.version} <= current v${currentVersion}).`);
        err.code = 'FEED_ROLLBACK_REJECTED';
        throw err;
    }

    if (Array.isArray(manifest.rules)) {
        for (let i = 0; i < manifest.rules.length; i += 1) {
            const check = validateRuleProvenance(manifest.rules[i]);
            if (!check.valid) {
                const err = new Error(`Rule at index ${i} is missing provenance fields: ${check.missing.join(', ')}`);
                err.code = 'INVALID_RULE_PROVENANCE';
                throw err;
            }
        }
        const validator = new YaraEngine();
        validator.loadRuleSet(manifest.rules);
        validator.compile();
    }

    if (targetDir) {
        const destPath = path.join(targetDir, 'sentinel-feed.json');
        await writeAtomic0o600(destPath, JSON.stringify(manifest, null, 2));
    }

    return {
        updated: true,
        version: manifest.version,
        ruleCount: Array.isArray(manifest.rules) ? manifest.rules.length : 0
    };
}

function listInstalledFeedRules(targetDir) {
    if (!targetDir) {
        return { installed: false, version: 0, rules: [] };
    }
    const feedPath = path.join(targetDir, 'sentinel-feed.json');
    if (!fs.existsSync(feedPath)) {
        return { installed: false, version: 0, rules: [] };
    }

    try {
        const parsed = JSON.parse(fs.readFileSync(feedPath, 'utf8'));
        const rules = Array.isArray(parsed.rules) ? parsed.rules.map((r) => ({
            id: r.id || '',
            author: r.author || '',
            createdAt: r.createdAt || '',
            description: r.description || '',
            category: r.category || '',
            falsePositiveNotes: r.falsePositiveNotes || '',
            testVectors: r.testVectors || [],
            signature: r.signature || ''
        })) : [];
        return {
            installed: true,
            version: typeof parsed.version === 'number' ? parsed.version : 0,
            rules
        };
    } catch {
        return { installed: false, version: 0, rules: [] };
    }
}

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scrubPiiText(input, { username, homeDir } = {}) {
    let scrubbed = String(input || '');
    let redactionCount = 0;
    const categories = new Set();

    const applyRule = (regex, replacement, label) => {
        scrubbed = scrubbed.replace(regex, () => {
            redactionCount += 1;
            categories.add(label);
            return replacement;
        });
    };

    applyRule(
        /-----BEGIN\s+[A-Z0-9\s]*PRIVATE KEY-----[\s\S]*?-----END\s+[A-Z0-9\s]*PRIVATE KEY-----/g,
        '[REDACTED_SSH_KEY]',
        'ssh-private-key'
    );
    applyRule(
        /\bssh-(?:rsa|ed25519|ecdsa)\s+[A-Za-z0-9+/=]{16,}(?:\s+\S+)?/g,
        '[REDACTED_SSH_PUBKEY]',
        'ssh-public-key'
    );
    applyRule(
        /\bBearer\s+[A-Za-z0-9\-._~+/=]{8,}/gi,
        'Bearer [REDACTED_TOKEN]',
        'bearer-token'
    );
    applyRule(
        /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
        '[REDACTED_TOKEN]',
        'api-token'
    );
    applyRule(
        /(\b(?:api[_-]?key|token|secret|password|passwd)\b\s*[:=]\s*["']?)([A-Za-z0-9\-._~+/=]{8,})(["']?)/gi,
        '$1[REDACTED_TOKEN]$3',
        'secret-assignment'
    );
    applyRule(
        /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
        '[REDACTED_EMAIL]',
        'email'
    );

    const resolvedHome = typeof homeDir === 'string' && homeDir.trim()
        ? homeDir.trim()
        : (typeof os.homedir === 'function' ? os.homedir() : '');
    if (resolvedHome && resolvedHome.length >= 4) {
        applyRule(new RegExp(escapeRegExp(resolvedHome), 'g'), '[REDACTED_HOME]', 'home-dir');
    }
    applyRule(/\/home\/[A-Za-z0-9._-]+/g, '[REDACTED_HOME]', 'home-dir');
    applyRule(/\/Users\/[A-Za-z0-9._-]+/g, '[REDACTED_HOME]', 'home-dir');
    applyRule(/[A-Za-z]:\\Users\\[A-Za-z0-9._-]+/g, '[REDACTED_HOME]', 'home-dir');

    let resolvedUser = typeof username === 'string' ? username.trim() : '';
    if (!resolvedUser) {
        try {
            resolvedUser = os.userInfo().username || '';
        } catch {
            resolvedUser = '';
        }
    }
    if (resolvedUser && resolvedUser.length >= 3) {
        applyRule(new RegExp(`\\b${escapeRegExp(resolvedUser)}\\b`, 'g'), '[REDACTED_USER]', 'username');
    }

    return {
        scrubbed,
        redactionCount,
        categories: Array.from(categories)
    };
}

function buildRuleCandidateBundle({
    title = '',
    description = '',
    category = 'obfuscation',
    sampleSnippet = '',
    findings = [],
    isPrivate = false,
    username,
    homeDir
} = {}) {
    if (isPrivate === true) {
        return { allowed: false, reason: 'PRIVATE_MODE' };
    }

    const scrubOpts = { username, homeDir };
    let totalRedactions = 0;
    const redactionCategories = new Set();

    const scrubField = (val) => {
        const res = scrubPiiText(val, scrubOpts);
        totalRedactions += res.redactionCount;
        for (let i = 0; i < res.categories.length; i += 1) {
            redactionCategories.add(res.categories[i]);
        }
        return res.scrubbed;
    };

    const cleanTitle = scrubField(String(title || 'Community Sentinel Rule Candidate').slice(0, 120));
    const cleanDescription = scrubField(String(description || '').slice(0, 1000));
    const cleanSample = scrubField(String(sampleSnippet || '').slice(0, 2000));
    const cleanFindings = (Array.isArray(findings) ? findings.slice(0, 10) : []).map((f) => ({
        ruleId: String((f && f.ruleId) || ''),
        severity: String((f && f.severity) || 'Medium'),
        snippet: scrubField(String((f && f.snippet) || '').slice(0, 200))
    }));

    const bundle = {
        schema: 'mise-sentinel-rule-candidate-v1',
        createdAt: new Date().toISOString(),
        title: cleanTitle,
        category: String(category || 'obfuscation').slice(0, 64),
        description: cleanDescription,
        sampleSnippet: cleanSample,
        observedFindings: cleanFindings
    };

    const json = JSON.stringify(bundle, null, 2);
    const issueBody = [
        '### Sentinel Rule Candidate (PII Scrubbed)',
        '',
        `**Category**: \`${bundle.category}\``,
        `**Description**: ${bundle.description || 'N/A'}`,
        '',
        '```json',
        json.slice(0, 3500),
        '```',
        '',
        '_By submitting this rule candidate, you agree to the [Contributor Licence Agreement (CLA)](https://github.com/Rakosn1cek/Mise-browser/blob/main/CLA.md)._'
    ].join('\n');

    const issueUrl = `${GITHUB_ISSUES_URL}?labels=sentinel-rule&title=${encodeURIComponent(cleanTitle)}&body=${encodeURIComponent(issueBody)}`;

    return {
        allowed: true,
        bundle,
        json,
        redactions: {
            count: totalRedactions,
            categories: Array.from(redactionCategories)
        },
        issueUrl
    };
}

module.exports = {
    REQUIRED_PROVENANCE_FIELDS,
    OFFICIAL_FEED_PUBLIC_KEY_PEM,
    validateRuleProvenance,
    verifySignedManifest,
    applySignedFeedUpdate,
    listInstalledFeedRules,
    loadVerifiedFeedBundle,
    loadMergedBaselineRules,
    resetFeedBundleCache,
    setUserFeedDir,
    getDefaultFeedSearchDirs,
    scrubPiiText,
    buildRuleCandidateBundle
};
