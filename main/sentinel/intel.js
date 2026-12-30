// engine/intel.js
// Opt-in privacy-preserving hash reputation and package intel (strictly blocked in Private Mode)

'use strict';

const { createRegistryClient } = require('./supplyChain/registryCheck');

const MAX_PKG_LOOKUPS = 10;
const PKG_TIMEOUT_MS = 5000;
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const RECENT_ADOPTION_DAYS = 14;
const RECENT_ADOPTION_MS = RECENT_ADOPTION_DAYS * 24 * 60 * 60 * 1000;

function extractPackagesFromScript(text, profile = '') {
    const packages = [];
    const seen = new Set();
    const input = String(text || '');

    function add(ecosystem, name) {
        const clean = String(name || '').trim().replace(/['"]/g, '').replace(/[<>=!~].*$/, '');
        if (!clean || clean.startsWith('-')) return;
        const key = `${ecosystem}:${clean}`;
        if (seen.has(key)) return;
        seen.add(key);
        packages.push({ ecosystem, name: clean });
    }

    // pip install pkg1 pkg2
    const pipRe = /\bpip3?\s+install\s+([^\n;&|]+)/gi;
    let m;
    while ((m = pipRe.exec(input)) !== null) {
        const tokens = m[1].trim().split(/\s+/);
        for (let i = 0; i < tokens.length; i += 1) {
            if (!tokens[i].startsWith('-')) add('PyPI', tokens[i]);
        }
    }

    // npm install / i / add pkg
    const npmRe = /\bnpm\s+(?:install|i|add)\s+([^\n;&|]+)/gi;
    while ((m = npmRe.exec(input)) !== null) {
        const tokens = m[1].trim().split(/\s+/);
        for (let i = 0; i < tokens.length; i += 1) {
            if (!tokens[i].startsWith('-')) add('npm', tokens[i]);
        }
    }

    // cargo install / add pkg
    const cargoRe = /\bcargo\s+(?:install|add)\s+([^\n;&|]+)/gi;
    while ((m = cargoRe.exec(input)) !== null) {
        const tokens = m[1].trim().split(/\s+/);
        for (let i = 0; i < tokens.length; i += 1) {
            if (!tokens[i].startsWith('-')) add('crates.io', tokens[i]);
        }
    }

    // PKGBUILD pkgname / depends
    if (profile === 'shell' || /\bpkgname\s*=/.test(input)) {
        const pkgNameRe = /^\s*pkgname\s*=\s*['"]?([a-z0-9@._+-]+)['"]?/gm;
        while ((m = pkgNameRe.exec(input)) !== null) {
            add('AUR', m[1]);
        }
    }

    return packages.slice(0, MAX_PKG_LOOKUPS);
}

async function fetchJsonWithTimeout(fetchImpl, url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    try {
        const res = await fetchImpl(url, {
            ...init,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: controller.signal
        });
        if (!res.ok) return { ok: false, status: res.status, data: null };
        const data = await res.json();
        return { ok: true, status: res.status, data };
    } catch {
        return { ok: false, status: 0, data: null };
    } finally {
        clearTimeout(timer);
    }
}

function createIntelClient({
    fetchImpl = globalThis.fetch,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    now = () => Date.now()
} = {}) {
    const hashCache = new Map();
    const registryClient = createRegistryClient({ fetchImpl });

    function getCachedHash(key) {
        const entry = hashCache.get(key);
        if (!entry) return null;
        if (Date.now() > entry.expiresAt) {
            hashCache.delete(key);
            return null;
        }
        return entry.value;
    }

    function setCachedHash(key, value) {
        hashCache.set(key, {
            value,
            expiresAt: Date.now() + cacheTtlMs
        });
    }

    async function checkHashReputation(sha256, {
        enabled = false,
        isPrivate = false,
        useCircl = true,
        malwareBazaarKey = ''
    } = {}) {
        if (isPrivate === true) {
            return {
                executed: false,
                knownGood: false,
                knownMalicious: false,
                externalChecks: 'External checks: disabled (Private Mode)'
            };
        }
        if (enabled !== true) {
            return {
                executed: false,
                knownGood: false,
                knownMalicious: false,
                externalChecks: 'External checks: none (local-only)'
            };
        }

        const cleanHash = String(sha256 || '').trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(cleanHash)) {
            return {
                executed: false,
                knownGood: false,
                knownMalicious: false,
                externalChecks: 'External checks: skipped (invalid SHA-256)'
            };
        }

        const checkedProviders = [];
        let knownGood = false;
        let knownMalicious = false;
        let trustScore = 0;

        if (useCircl) {
            checkedProviders.push('CIRCL hashlookup');
            const cacheKey = `circl:${cleanHash}`;
            let circlData = getCachedHash(cacheKey);
            if (!circlData && typeof fetchImpl === 'function') {
                const res = await fetchJsonWithTimeout(
                    fetchImpl,
                    `https://hashlookup.circl.lu/lookup/sha256/${cleanHash}`,
                    { method: 'GET' },
                    PKG_TIMEOUT_MS
                );
                if (res.ok && res.data) {
                    circlData = res.data;
                    setCachedHash(cacheKey, circlData);
                }
            }
            if (circlData) {
                const trust = Number(circlData['hashlookup:trust'] ?? circlData.trust ?? 0);
                trustScore = trust;
                if (trust >= 50) knownGood = true;
            }
        }

        if (malwareBazaarKey) {
            checkedProviders.push('MalwareBazaar');
            const cacheKey = `mb:${cleanHash}`;
            let mbData = getCachedHash(cacheKey);
            if (!mbData && typeof fetchImpl === 'function') {
                const res = await fetchJsonWithTimeout(
                    fetchImpl,
                    'https://mb-api.abuse.ch/api/v1/',
                    {
                        method: 'POST',
                        headers: {
                            'Auth-Key': malwareBazaarKey,
                            'Content-Type': 'application/x-www-form-urlencoded'
                        },
                        body: `query=get_info&hash=${cleanHash}`
                    },
                    PKG_TIMEOUT_MS
                );
                if (res.ok && res.data) {
                    mbData = res.data;
                    setCachedHash(cacheKey, mbData);
                }
            }
            if (mbData && mbData.query_status === 'ok') {
                knownMalicious = true;
            }
        }

        return {
            executed: checkedProviders.length > 0,
            knownGood,
            knownMalicious,
            trustScore,
            externalChecks: checkedProviders.length > 0
                ? `External checks: ${checkedProviders.join(', ')} (hash-only)`
                : 'External checks: none (local-only)'
        };
    }

    async function checkPackageIntel(packages, {
        enabled = false,
        isPrivate = false
    } = {}) {
        if (isPrivate === true) {
            return {
                executed: false,
                findings: [],
                aurMeta: null,
                externalChecks: 'External checks: disabled (Private Mode)'
            };
        }
        if (enabled !== true) {
            return {
                executed: false,
                findings: [],
                aurMeta: null,
                externalChecks: 'External checks: none (local-only)'
            };
        }

        const list = Array.isArray(packages) ? packages.slice(0, MAX_PKG_LOOKUPS) : [];
        if (list.length === 0 || typeof fetchImpl !== 'function') {
            return {
                executed: false,
                findings: [],
                aurMeta: null,
                externalChecks: 'External checks: none (no packages extracted)'
            };
        }

        const findings = [];
        const providersUsed = new Set();
        let aurMeta = null;

        for (let i = 0; i < list.length; i += 1) {
            const pkg = list[i];
            if (pkg.ecosystem === 'AUR') {
                providersUsed.add('AUR');
                const res = await fetchJsonWithTimeout(
                    fetchImpl,
                    `https://aur.archlinux.org/rpc/v5/info?arg[]=${encodeURIComponent(pkg.name)}`,
                    { method: 'GET' },
                    PKG_TIMEOUT_MS
                );
                const info = res.ok && res.data && Array.isArray(res.data.results) ? res.data.results[0] : null;
                if (info) {
                    const pkgBase = info.PackageBase || pkg.name;
                    const commitLogUrl = `https://aur.archlinux.org/cgit/aur.git/log/?h=${encodeURIComponent(pkgBase)}`;
                    const outOfDateIso = info.OutOfDate
                        ? new Date(Number(info.OutOfDate) * 1000).toISOString().slice(0, 10)
                        : null;
                    const lastModIso = info.LastModified
                        ? new Date(Number(info.LastModified) * 1000).toISOString().slice(0, 10)
                        : null;
                    if (!aurMeta) {
                        aurMeta = {
                            name: info.Name || pkg.name,
                            packageBase: pkgBase,
                            maintainer: info.Maintainer || null,
                            submitter: info.Submitter || null,
                            outOfDate: outOfDateIso,
                            lastModified: lastModIso,
                            commitLogUrl
                        };
                    }
                    if (!info.Maintainer) {
                        findings.push({
                            ruleId: 'SENTINEL-INTEL-AUR-001',
                            name: `Orphaned AUR Package (${pkg.name})`,
                            category: 'supply-chain',
                            severity: 'Medium',
                            stage: 'staging',
                            line: 1,
                            explanation: `AUR package "${pkg.name}" currently has no active maintainer.`,
                            snippet: pkg.name
                        });
                    }
                    if (outOfDateIso) {
                        findings.push({
                            ruleId: 'SENTINEL-INTEL-AUR-002',
                            name: `Out-of-Date AUR Package (${pkg.name})`,
                            category: 'supply-chain',
                            severity: 'Low',
                            stage: 'staging',
                            line: 1,
                            explanation: `AUR package "${pkg.name}" was flagged out-of-date on ${outOfDateIso}. Review recent AUR comments and upstream releases before building.`,
                            mitigation: 'Check AUR package comments and upstream release notes before building an out-of-date package.',
                            snippet: `${pkg.name} (out-of-date since ${outOfDateIso})`
                        });
                    }
                    if (info.Maintainer && info.Submitter && info.Maintainer !== info.Submitter
                        && typeof info.LastModified === 'number') {
                        const ageMs = now() - (info.LastModified * 1000);
                        if (ageMs >= 0 && ageMs <= RECENT_ADOPTION_MS) {
                            findings.push({
                                ruleId: 'SENTINEL-INTEL-AUR-003',
                                name: `Recently Updated Adopted AUR Package (${pkg.name})`,
                                category: 'supply-chain',
                                severity: 'Low',
                                stage: 'staging',
                                line: 1,
                                explanation: `AUR package "${pkg.name}" is maintained by "${info.Maintainer}" (different from original submitter "${info.Submitter}") and was updated on ${lastModIso}. Inspect recent commits before building: ${commitLogUrl}`,
                                mitigation: `Inspect the recent AUR commit history (${commitLogUrl}) to verify maintainer changes before installing.`,
                                snippet: `${info.Submitter} -> ${info.Maintainer} (${lastModIso})`
                            });
                        }
                    }
                }
            } else {
                providersUsed.add('OSV.dev');
                const res = await fetchJsonWithTimeout(
                    fetchImpl,
                    'https://api.osv.dev/v1/query',
                    {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            package: { ecosystem: pkg.ecosystem, name: pkg.name }
                        })
                    },
                    PKG_TIMEOUT_MS
                );
                const vulns = res.ok && res.data && Array.isArray(res.data.vulns) ? res.data.vulns : [];
                if (vulns.length > 0) {
                    findings.push({
                        ruleId: 'SENTINEL-INTEL-OSV-001',
                        name: `Known Vulnerable Package (${pkg.ecosystem}:${pkg.name})`,
                        category: 'supply-chain',
                        severity: 'High',
                        stage: 'staging',
                        line: 1,
                        explanation: `OSV.dev reports ${vulns.length} known vulnerabilit${vulns.length === 1 ? 'y' : 'ies'} for ${pkg.ecosystem} package "${pkg.name}".`,
                        snippet: `${pkg.ecosystem}:${pkg.name}`
                    });
                }
            }
        }

        return {
            executed: providersUsed.size > 0,
            findings,
            aurMeta,
            externalChecks: `External checks: ${Array.from(providersUsed).join(', ')} (${list.length} package lookup${list.length === 1 ? '' : 's'})`
        };
    }

    return {
        checkHashReputation,
        checkPackageIntel,
        checkPackageRegistry: (packages, opts) => registryClient.checkPackages(packages, opts),
        clearCache: () => {
            hashCache.clear();
            registryClient.clearCache();
        }
    };
}

module.exports = {
    MAX_PKG_LOOKUPS,
    PKG_TIMEOUT_MS,
    RECENT_ADOPTION_DAYS,
    extractPackagesFromScript,
    createIntelClient
};
