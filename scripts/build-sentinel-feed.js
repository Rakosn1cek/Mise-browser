// scripts/build-sentinel-feed.js
// Automated Mise Sentinel feed builder, validator, anti-false-positive gate, and Ed25519 signer

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { YaraEngine } = require('../main/sentinel/signatures/yaraEngine');
const { validateRuleProvenance } = require('../main/sentinel/feeds');
const { parseArgs, signFeedManifest } = require('./sign-sentinel-feed');

const DEFAULT_BENIGN_CORPUS_PATH = path.join(__dirname, 'sentinel-benign-corpus.json');
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
const PKG_NAME_RE = /^[a-zA-Z0-9@._/-]{1,128}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

const BAZAAR_FILE_TYPES = new Set([
    'sh', 'ps1', 'js', 'vbs', 'bat', 'py',
    'zip', '7z', 'rar', 'tar', 'gz',
    'elf', 'exe', 'dll', 'macho', 'dmg', 'pkg',
    'pdf', 'docm', 'xlsm'
]);

/**
 * Load the checked-in benign corpus used for anti-false-positive gating.
 * @param {string} [corpusPath]
 * @returns {Array<{ id: string, description: string, fileType: string, content: string }>}
 */
function loadBenignCorpus(corpusPath = DEFAULT_BENIGN_CORPUS_PATH) {
    const raw = fs.readFileSync(path.resolve(corpusPath), 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('Benign corpus must be a non-empty JSON array.');
    }
    return parsed;
}

/**
 * Fetch a URL with a strict timeout and byte cap.
 * @param {string} url
 * @param {RequestInit} [init]
 * @returns {Promise<string>}
 */
async function fetchBoundedText(url, init = {}) {
    const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${url}`);
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_RESPONSE_BYTES) {
        throw new Error(`Response exceeds ${MAX_RESPONSE_BYTES} byte cap`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_RESPONSE_BYTES) {
        throw new Error(`Response exceeds ${MAX_RESPONSE_BYTES} byte cap`);
    }
    return buf.toString('utf8');
}

/**
 * Normalise OSV vulnerability records or grouped ecosystem maps into deduplicated lists.
 * @param {any} data
 * @param {number} maxCount
 * @returns {{ npm: string[], PyPI: string[], 'crates.io': string[] }}
 */
function extractOsvPackagesFromData(data, maxCount = 200) {
    const grouped = {
        npm: new Set(),
        PyPI: new Set(),
        'crates.io': new Set()
    };

    const addPkg = (ecosystem, name) => {
        if (typeof name !== 'string') return;
        const trimmed = name.trim();
        if (!PKG_NAME_RE.test(trimmed)) return;
        if (ecosystem === 'npm' && grouped.npm.size < maxCount) grouped.npm.add(trimmed);
        else if (ecosystem === 'PyPI' && grouped.PyPI.size < maxCount) grouped.PyPI.add(trimmed);
        else if (ecosystem === 'crates.io' && grouped['crates.io'].size < maxCount) grouped['crates.io'].add(trimmed);
    };

    if (data && typeof data === 'object' && !Array.isArray(data) && !Array.isArray(data.vulns)) {
        for (const eco of ['npm', 'PyPI', 'crates.io']) {
            if (Array.isArray(data[eco])) {
                for (let i = 0; i < data[eco].length; i += 1) {
                    addPkg(eco, data[eco][i]);
                }
            }
        }
        return {
            npm: Array.from(grouped.npm).sort(),
            PyPI: Array.from(grouped.PyPI).sort(),
            'crates.io': Array.from(grouped['crates.io']).sort()
        };
    }

    const vulns = Array.isArray(data) ? data : (Array.isArray(data?.vulns) ? data.vulns : []);
    for (let i = 0; i < vulns.length; i += 1) {
        const v = vulns[i];
        if (!v || typeof v.id !== 'string' || !v.id.startsWith('MAL-')) continue;
        const affected = Array.isArray(v.affected) ? v.affected : [];
        for (let j = 0; j < affected.length; j += 1) {
            const pkg = affected[j]?.package;
            if (pkg && typeof pkg.ecosystem === 'string' && typeof pkg.name === 'string') {
                addPkg(pkg.ecosystem, pkg.name);
            }
        }
    }

    return {
        npm: Array.from(grouped.npm).sort(),
        PyPI: Array.from(grouped.PyPI).sort(),
        'crates.io': Array.from(grouped['crates.io']).sort()
    };
}

/**
 * Fetch recent OpenSSF Malicious Packages (OSV.dev MAL-*) or read from a local fixture.
 * @param {object} [options]
 * @returns {Promise<{ npm: string[], PyPI: string[], 'crates.io': string[] }>}
 */
async function fetchOsvMaliciousPackages({ maxCount = 100, fixturePath = '' } = {}) {
    if (fixturePath) {
        const raw = fs.readFileSync(path.resolve(fixturePath), 'utf8');
        return extractOsvPackagesFromData(JSON.parse(raw), maxCount);
    }

    const grouped = {
        npm: new Set(),
        PyPI: new Set(),
        'crates.io': new Set()
    };
    const ecosystems = ['npm', 'PyPI', 'crates.io'];
    const perEcoLimit = Math.max(1, Math.min(30, Math.floor(maxCount / ecosystems.length)));

    for (let i = 0; i < ecosystems.length; i += 1) {
        const eco = ecosystems[i];
        try {
            const csvUrl = `https://osv-vulnerabilities.storage.googleapis.com/${encodeURIComponent(eco)}/modified_id.csv`;
            const csvText = await fetchBoundedText(csvUrl);
            const lines = csvText.trim().split('\n');
            const malIds = [];
            for (let k = lines.length - 1; k >= 0 && malIds.length < perEcoLimit; k -= 1) {
                const commaIdx = lines[k].indexOf(',');
                const id = commaIdx === -1 ? lines[k].trim() : lines[k].slice(commaIdx + 1).trim();
                if (id.startsWith('MAL-')) {
                    malIds.push(id);
                }
            }

            for (let m = 0; m < malIds.length; m += 1) {
                try {
                    const vulnJson = await fetchBoundedText(`https://api.osv.dev/v1/vulns/${encodeURIComponent(malIds[m])}`);
                    const vuln = JSON.parse(vulnJson);
                    const extracted = extractOsvPackagesFromData([vuln], maxCount);
                    for (let p = 0; p < extracted[eco].length; p += 1) {
                        grouped[eco].add(extracted[eco][p]);
                    }
                } catch {
                    // Skip individual transient lookup failures
                }
            }
        } catch (err) {
            console.warn(`[build-sentinel-feed] OSV ${eco} fetch warning: ${err.message}`);
        }
    }

    return {
        npm: Array.from(grouped.npm).sort(),
        PyPI: Array.from(grouped.PyPI).sort(),
        'crates.io': Array.from(grouped['crates.io']).sort()
    };
}

/**
 * Extract validated SHA-256 hashes from Abuse.ch MalwareBazaar payload.
 * @param {any} payload
 * @param {number} maxCount
 * @returns {string[]}
 */
function extractMalwareBazaarHashes(payload, maxCount = 200) {
    const rows = Array.isArray(payload) ? payload : (Array.isArray(payload?.data) ? payload.data : []);
    const hashes = new Set();

    for (let i = 0; i < rows.length && hashes.size < maxCount; i += 1) {
        const entry = rows[i];
        if (!entry) continue;
        if (typeof entry === 'string') {
            const norm = entry.trim().toLowerCase();
            if (SHA256_RE.test(norm)) hashes.add(norm);
            continue;
        }
        const sha = typeof entry.sha256_hash === 'string' ? entry.sha256_hash.trim().toLowerCase() : '';
        const ftype = typeof entry.file_type === 'string' ? entry.file_type.trim().toLowerCase() : '';
        if (!SHA256_RE.test(sha)) continue;
        if (ftype && !BAZAAR_FILE_TYPES.has(ftype)) continue;
        hashes.add(sha);
    }

    return Array.from(hashes).sort();
}

/**
 * Fetch recent MalwareBazaar SHA-256 indicators or read from a local fixture.
 * @param {object} [options]
 * @returns {Promise<string[]>}
 */
async function fetchMalwareBazaarHashes({ maxCount = 200, fixturePath = '' } = {}) {
    if (fixturePath) {
        const raw = fs.readFileSync(path.resolve(fixturePath), 'utf8');
        return extractMalwareBazaarHashes(JSON.parse(raw), maxCount);
    }

    try {
        const body = 'query=get_recent&selector=time';
        const raw = await fetchBoundedText('https://mb-api.abuse.ch/api/v1/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body
        });
        return extractMalwareBazaarHashes(JSON.parse(raw), maxCount);
    } catch (err) {
        console.warn(`[build-sentinel-feed] MalwareBazaar fetch warning: ${err.message}`);
        return [];
    }
}

/**
 * Determine the next monotonic feed version, rejecting rollbacks.
 * @param {object} flags
 * @param {string} [prevDir]
 * @returns {number}
 */
function determineNextVersion(flags = {}, prevDir = '') {
    let prevVersion = 0;
    if (prevDir && fs.existsSync(prevDir)) {
        const prevFeedPath = path.join(prevDir, 'sentinel-feed.json');
        if (fs.existsSync(prevFeedPath)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(prevFeedPath, 'utf8'));
                if (Number.isInteger(parsed?.version) && parsed.version > prevVersion) {
                    prevVersion = parsed.version;
                }
            } catch {
                // Ignore malformed previous manifest when computing version floor
            }
        }
    }

    if (flags.version !== undefined) {
        const explicit = Number.parseInt(String(flags.version), 10);
        if (!Number.isInteger(explicit) || explicit < 1) {
            throw new Error('--version must be a positive integer.');
        }
        if (explicit <= prevVersion) {
            const err = new Error(`Feed rollback rejected (requested v${explicit} <= previous v${prevVersion}).`);
            err.code = 'FEED_ROLLBACK_REJECTED';
            throw err;
        }
        return explicit;
    }

    return prevVersion + 1;
}

/**
 * Normalise testVectors into { malicious: string[], benign: string[] }.
 * @param {any} testVectors
 * @returns {{ malicious: string[], benign: string[] }}
 */
function normaliseTestVectors(testVectors) {
    if (Array.isArray(testVectors)) {
        return {
            malicious: testVectors.filter((v) => typeof v === 'string' && v.length > 0),
            benign: []
        };
    }
    if (testVectors && typeof testVectors === 'object') {
        return {
            malicious: Array.isArray(testVectors.malicious)
                ? testVectors.malicious.filter((v) => typeof v === 'string' && v.length > 0)
                : [],
            benign: Array.isArray(testVectors.benign)
                ? testVectors.benign.filter((v) => typeof v === 'string' && v.length > 0)
                : []
        };
    }
    return { malicious: [], benign: [] };
}

/**
 * Validate provenance, YARA compilation, test vectors, and benign corpus gate for every rule.
 * @param {Array<object>} rules
 * @param {object} [options]
 * @returns {{ valid: boolean, checkedRules: number, errors: Array<{ ruleId: string, stage: string, message: string, sampleId?: string }> }}
 */
function validateFeedRules(rules, { benignCorpus = loadBenignCorpus(), requireProvenance = true } = {}) {
    const errors = [];
    if (!Array.isArray(rules)) {
        return {
            valid: false,
            checkedRules: 0,
            errors: [{ ruleId: 'manifest', stage: 'schema', message: 'rules must be an array' }]
        };
    }

    for (let i = 0; i < rules.length; i += 1) {
        const rule = rules[i];
        const ruleId = (rule && typeof rule.id === 'string' && rule.id) ? rule.id : `index:${i}`;

        if (requireProvenance) {
            const prov = validateRuleProvenance(rule);
            if (!prov.valid) {
                errors.push({
                    ruleId,
                    stage: 'provenance',
                    message: `Missing or invalid provenance fields: ${prov.missing.join(', ')}`
                });
                continue;
            }
        }

        const yara = new YaraEngine();
        yara.loadRuleSet({ version: '1', rules: [rule] });
        if (yara.errors.length > 0) {
            for (let e = 0; e < yara.errors.length; e += 1) {
                errors.push({
                    ruleId,
                    stage: 'compile',
                    message: yara.errors[e].error
                });
            }
            continue;
        }
        yara.compile();

        const vectors = normaliseTestVectors(rule.testVectors);
        if (vectors.malicious.length === 0) {
            errors.push({
                ruleId,
                stage: 'testVectors',
                message: 'Rule must provide at least one malicious test vector.'
            });
            continue;
        }

        for (let m = 0; m < vectors.malicious.length; m += 1) {
            const res = yara.scan(vectors.malicious[m], { fileType: 'any' });
            const matched = res.matches.some((hit) => hit.ruleId === ruleId);
            if (!matched) {
                errors.push({
                    ruleId,
                    stage: 'testVectors',
                    message: `Malicious test vector [${m}] did not trigger ${ruleId}.`
                });
            }
        }

        for (let b = 0; b < vectors.benign.length; b += 1) {
            const res = yara.scan(vectors.benign[b], { fileType: 'any' });
            const matched = res.matches.some((hit) => hit.ruleId === ruleId);
            if (matched) {
                errors.push({
                    ruleId,
                    stage: 'testVectors',
                    message: `Benign test vector [${b}] triggered false positive on ${ruleId}.`
                });
            }
        }

        for (let c = 0; c < benignCorpus.length; c += 1) {
            const sample = benignCorpus[c];
            const res = yara.scan(sample.content || '', { fileType: sample.fileType || 'any' });
            const matched = res.matches.some((hit) => hit.ruleId === ruleId);
            if (matched) {
                errors.push({
                    ruleId,
                    stage: 'benignCorpus',
                    sampleId: sample.id,
                    message: `False positive triggered on benign corpus sample "${sample.id}".`
                });
            }
        }
    }

    return {
        valid: errors.length === 0,
        checkedRules: rules.length,
        errors
    };
}

function loadCuratedRulesAndKillChain(curatedPath, prevDir) {
    let curatedRules = [];
    let killChain = null;

    if (prevDir && fs.existsSync(prevDir)) {
        const prevFeedPath = path.join(prevDir, 'sentinel-feed.json');
        if (fs.existsSync(prevFeedPath)) {
            try {
                const prev = JSON.parse(fs.readFileSync(prevFeedPath, 'utf8'));
                if (prev?.killChain && typeof prev.killChain === 'object') {
                    killChain = prev.killChain;
                }
            } catch {
                // Ignore unreadable previous killChain
            }
        }
    }

    if (curatedPath && fs.existsSync(curatedPath)) {
        const raw = JSON.parse(fs.readFileSync(path.resolve(curatedPath), 'utf8'));
        if (Array.isArray(raw)) {
            curatedRules = raw;
        } else if (raw && typeof raw === 'object') {
            if (Array.isArray(raw.rules)) curatedRules = raw.rules;
            if (raw.killChain && typeof raw.killChain === 'object') killChain = raw.killChain;
        }
    }

    const byId = new Map();
    for (let i = 0; i < curatedRules.length; i += 1) {
        const r = curatedRules[i];
        if (r && typeof r.id === 'string' && r.id) {
            byId.set(r.id, r);
        }
    }

    return {
        rules: Array.from(byId.values()),
        killChain
    };
}

/**
 * Assemble, validate, and optionally sign a Sentinel feed manifest.
 * @param {object} options
 */
async function buildSentinelFeed({
    outDir,
    prevDir = '',
    curatedPath = '',
    keyPath = '',
    offline = false,
    osvFixturePath = '',
    bazaarFixturePath = '',
    benignCorpusPath = DEFAULT_BENIGN_CORPUS_PATH,
    version,
    requireProvenance = true
} = {}) {
    if (!outDir) {
        throw new Error('outDir is required.');
    }

    const resolvedOutDir = path.resolve(outDir);
    const resolvedPrevDir = prevDir ? path.resolve(prevDir) : '';
    const nextVersion = determineNextVersion({ version }, resolvedPrevDir);
    const benignCorpus = loadBenignCorpus(benignCorpusPath);

    const { rules, killChain } = loadCuratedRulesAndKillChain(curatedPath, resolvedPrevDir);
    const gate = validateFeedRules(rules, { benignCorpus, requireProvenance });
    if (!gate.valid) {
        const summary = gate.errors.map((e) => `[${e.stage}] ${e.ruleId}: ${e.message}`).join('; ');
        const err = new Error(`Feed validation gate failed: ${summary}`);
        err.code = 'FEED_VALIDATION_FAILED';
        err.errors = gate.errors;
        throw err;
    }

    let maliciousPackages = { npm: [], PyPI: [], 'crates.io': [] };
    let malwareBazaarSha256 = [];

    if (!offline || osvFixturePath) {
        maliciousPackages = await fetchOsvMaliciousPackages({
            maxCount: 150,
            fixturePath: osvFixturePath
        });
    }
    if (!offline || bazaarFixturePath) {
        malwareBazaarSha256 = await fetchMalwareBazaarHashes({
            maxCount: 200,
            fixturePath: bazaarFixturePath
        });
    }

    const manifest = {
        version: nextVersion,
        generatedAt: new Date().toISOString(),
        rules,
        ...(killChain ? { killChain } : {}),
        supplyChain: {
            maliciousPackages
        },
        indicators: {
            malwareBazaarSha256
        },
        sources: {
            osvMaliciousPackages: offline && !osvFixturePath ? 'skipped-offline' : 'osv.dev',
            malwareBazaar: offline && !bazaarFixturePath ? 'skipped-offline' : 'abuse.ch',
            curatedRulesCount: rules.length,
            benignCorpusSize: benignCorpus.length
        }
    };

    fs.mkdirSync(resolvedOutDir, { recursive: true, mode: 0o755 });
    const feedPath = path.join(resolvedOutDir, 'sentinel-feed.json');
    let sigPath = null;

    if (keyPath) {
        const privPem = fs.readFileSync(path.resolve(keyPath), 'utf8');
        const { formatted, sigBase64 } = signFeedManifest(manifest, privPem);
        const pubPem = crypto.createPublicKey(privPem).export({ type: 'spki', format: 'pem' });
        const selfCheck = crypto.verify(null, Buffer.from(formatted, 'utf8'), pubPem, Buffer.from(sigBase64, 'base64'));
        if (!selfCheck) {
            throw new Error('Ed25519 self-verification failed before writing feed.');
        }
        sigPath = path.join(resolvedOutDir, 'sentinel-feed.sig');
        fs.writeFileSync(feedPath, formatted, 'utf8');
        fs.writeFileSync(sigPath, `${sigBase64}\n`, 'utf8');
    } else {
        fs.writeFileSync(feedPath, JSON.stringify(manifest, null, 2), 'utf8');
    }

    return {
        version: nextVersion,
        feedPath,
        sigPath,
        ruleCount: rules.length,
        osvCount: maliciousPackages.npm.length + maliciousPackages.PyPI.length + maliciousPackages['crates.io'].length,
        bazaarCount: malwareBazaarSha256.length
    };
}

function parseCliArgs(argv) {
    const subcommand = argv[0] || '';
    const flags = {};
    for (let i = 1; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--offline' || arg === '--force' || arg === '--no-provenance') {
            flags[arg.slice(2)] = true;
        } else if (arg.startsWith('--')) {
            const key = arg.slice(2);
            const next = argv[i + 1];
            if (!next || next.startsWith('--')) {
                throw new Error(`Missing value for argument: ${arg}`);
            }
            flags[key] = next;
            i += 1;
        }
    }
    return { subcommand, flags };
}

async function main() {
    const { subcommand, flags } = parseCliArgs(process.argv.slice(2));
    if (subcommand === 'validate') {
        const inPath = flags.in ? path.resolve(flags.in) : '';
        if (!inPath) {
            throw new Error('Usage: validate --in <feed-or-rules.json> [--benign-corpus <path>] [--no-provenance]');
        }
        const raw = JSON.parse(fs.readFileSync(inPath, 'utf8'));
        const rules = Array.isArray(raw) ? raw : (Array.isArray(raw?.rules) ? raw.rules : []);
        const corpus = loadBenignCorpus(flags['benign-corpus'] || DEFAULT_BENIGN_CORPUS_PATH);
        const res = validateFeedRules(rules, {
            benignCorpus: corpus,
            requireProvenance: !flags['no-provenance']
        });
        if (!res.valid) {
            for (const err of res.errors) {
                console.error(`[${err.stage}] ${err.ruleId}: ${err.message}`);
            }
            process.exitCode = 1;
            return;
        }
        console.log(`Validated ${res.checkedRules} Sentinel rule(s) against ${corpus.length} benign corpus sample(s).`);
        return;
    }

    if (subcommand === 'build') {
        if (!flags['out-dir']) {
            throw new Error('Usage: build --out-dir <dir> [--prev-dir <dir>] [--curated <path>] [--key <priv.pem>] [--offline] [--osv-fixture <path>] [--bazaar-fixture <path>] [--version <n>]');
        }
        const res = await buildSentinelFeed({
            outDir: flags['out-dir'],
            prevDir: flags['prev-dir'] || '',
            curatedPath: flags.curated || '',
            keyPath: flags.key || '',
            offline: Boolean(flags.offline),
            osvFixturePath: flags['osv-fixture'] || '',
            bazaarFixturePath: flags['bazaar-fixture'] || '',
            benignCorpusPath: flags['benign-corpus'] || DEFAULT_BENIGN_CORPUS_PATH,
            version: flags.version,
            requireProvenance: !flags['no-provenance']
        });
        console.log(`Built Sentinel feed v${res.version} (${res.ruleCount} rules, ${res.osvCount} OSV packages, ${res.bazaarCount} MalwareBazaar hashes) -> ${res.feedPath}`);
        return;
    }

    console.error('Usage: node scripts/build-sentinel-feed.js <build|validate> [options]');
    process.exitCode = 1;
}

if (require.main === module) {
    main().catch((err) => {
        console.error(err?.message || String(err));
        process.exitCode = 1;
    });
}

module.exports = {
    DEFAULT_BENIGN_CORPUS_PATH,
    loadBenignCorpus,
    extractOsvPackagesFromData,
    fetchOsvMaliciousPackages,
    extractMalwareBazaarHashes,
    fetchMalwareBazaarHashes,
    determineNextVersion,
    validateFeedRules,
    buildSentinelFeed,
    parseArgs
};
