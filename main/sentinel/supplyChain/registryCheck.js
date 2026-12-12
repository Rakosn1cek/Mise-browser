// main/sentinel/supplyChain/registryCheck.js
// Strictly opt-in package registry existence and age check (disabled in Private Mode)

'use strict';

const NEW_PACKAGE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_REGISTRY_LOOKUPS = 10;
const REGISTRY_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 60 * 60 * 1000;

function normaliseEcosystem(ecosystem) {
    const raw = String(ecosystem || '').toLowerCase();
    if (raw === 'npm') return 'npm';
    if (raw === 'pypi') return 'PyPI';
    if (raw === 'crates.io' || raw === 'cargo' || raw === 'crates') return 'crates.io';
    return '';
}

function buildRegistryUrl(ecosystem, name) {
    const encoded = encodeURIComponent(name);
    if (ecosystem === 'npm') return `https://registry.npmjs.org/${encoded}`;
    if (ecosystem === 'PyPI') return `https://pypi.org/pypi/${encoded}/json`;
    if (ecosystem === 'crates.io') return `https://crates.io/api/v1/crates/${encoded}`;
    return null;
}

function extractCreatedTimestamp(ecosystem, data) {
    if (!data || typeof data !== 'object') return null;

    if (ecosystem === 'npm') {
        const created = data.time && typeof data.time.created === 'string' ? Date.parse(data.time.created) : NaN;
        return Number.isFinite(created) ? created : null;
    }

    if (ecosystem === 'crates.io') {
        const created = data.crate && typeof data.crate.created_at === 'string' ? Date.parse(data.crate.created_at) : NaN;
        return Number.isFinite(created) ? created : null;
    }

    if (ecosystem === 'PyPI') {
        let earliest = Infinity;
        const collectFiles = (list) => {
            if (!Array.isArray(list)) return;
            for (let i = 0; i < list.length; i += 1) {
                const raw = list[i] && (list[i].upload_time_iso_8601 || list[i].upload_time);
                if (typeof raw !== 'string') continue;
                const ts = Date.parse(raw);
                if (Number.isFinite(ts) && ts < earliest) {
                    earliest = ts;
                }
            }
        };

        if (data.releases && typeof data.releases === 'object') {
            for (const files of Object.values(data.releases)) {
                collectFiles(files);
            }
        }
        collectFiles(data.urls);
        return Number.isFinite(earliest) ? earliest : null;
    }

    return null;
}

async function fetchRegistryRecord(fetchImpl, url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    try {
        const res = await fetchImpl(url, {
            method: 'GET',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: controller.signal
        });
        if (res.status === 404) {
            return { exists: false, data: null };
        }
        if (!res.ok) {
            return { exists: null, data: null };
        }
        const data = await res.json();
        return { exists: true, data };
    } catch {
        return { exists: null, data: null };
    } finally {
        clearTimeout(timer);
    }
}

function createRegistryClient({
    fetchImpl = globalThis.fetch,
    now = () => Date.now()
} = {}) {
    const cache = new Map();

    function getCached(key, ts) {
        const entry = cache.get(key);
        if (!entry) return null;
        if (ts > entry.expiresAt) {
            cache.delete(key);
            return null;
        }
        return entry.value;
    }

    function setCached(key, value, ts) {
        cache.set(key, {
            value,
            expiresAt: ts + CACHE_TTL_MS
        });
    }

    async function checkPackages(packages, {
        enabled = false,
        isPrivate = false
    } = {}) {
        if (isPrivate === true) {
            return {
                executed: false,
                findings: [],
                externalChecks: 'External checks: disabled (Private Mode)'
            };
        }
        if (enabled !== true) {
            return {
                executed: false,
                findings: [],
                externalChecks: 'External checks: none (local-only)'
            };
        }

        const list = Array.isArray(packages) ? packages.slice(0, MAX_REGISTRY_LOOKUPS) : [];
        if (list.length === 0 || typeof fetchImpl !== 'function') {
            return {
                executed: false,
                findings: [],
                externalChecks: 'External checks: none (no packages extracted)'
            };
        }

        const findings = [];
        const registriesUsed = new Set();
        const ts = now();

        for (let i = 0; i < list.length; i += 1) {
            const pkg = list[i];
            if (!pkg || !pkg.name) continue;
            const ecosystem = normaliseEcosystem(pkg.ecosystem);
            const url = buildRegistryUrl(ecosystem, pkg.name);
            if (!url) continue;

            registriesUsed.add(ecosystem);
            const cacheKey = `${ecosystem}:${pkg.name.toLowerCase()}`;
            let record = getCached(cacheKey, ts);
            if (!record) {
                record = await fetchRegistryRecord(fetchImpl, url, REGISTRY_TIMEOUT_MS);
                if (record.exists !== null) {
                    setCached(cacheKey, record, ts);
                }
            }

            if (record.exists === false) {
                findings.push({
                    ruleId: 'SENTINEL-SC-011',
                    name: `Non-Existent Package (${ecosystem}:${pkg.name})`,
                    category: 'supply-chain',
                    severity: 'High',
                    stage: 'staging',
                    line: pkg.line || 1,
                    explanation: `Package "${pkg.name}" was not found on ${ecosystem} (404), which may indicate a hallucinated AI package name or slopsquatting risk.`,
                    snippet: `${ecosystem}: ${pkg.name}`
                });
                continue;
            }

            if (record.exists === true && record.data) {
                const createdMs = extractCreatedTimestamp(ecosystem, record.data);
                if (createdMs !== null && (ts - createdMs) >= 0 && (ts - createdMs) < NEW_PACKAGE_WINDOW_MS) {
                    const ageDays = Math.max(0, Math.floor((ts - createdMs) / (24 * 60 * 60 * 1000)));
                    findings.push({
                        ruleId: 'SENTINEL-SC-012',
                        name: `Newly Published Package (${ecosystem}:${pkg.name})`,
                        category: 'supply-chain',
                        severity: 'Medium',
                        stage: 'staging',
                        line: pkg.line || 1,
                        explanation: `Package "${pkg.name}" on ${ecosystem} was created ${ageDays} day(s) ago (under 7 days).`,
                        snippet: `${ecosystem}: ${pkg.name}`
                    });
                }
            }
        }

        return {
            executed: registriesUsed.size > 0,
            findings,
            externalChecks: registriesUsed.size > 0
                ? `External checks: ${Array.from(registriesUsed).join(', ')} registry (${list.length} package lookup${list.length === 1 ? '' : 's'})`
                : 'External checks: none (local-only)'
        };
    }

    return {
        checkPackages,
        clearCache: () => cache.clear()
    };
}

module.exports = {
    NEW_PACKAGE_WINDOW_MS,
    MAX_REGISTRY_LOOKUPS,
    REGISTRY_TIMEOUT_MS,
    CACHE_TTL_MS,
    createRegistryClient
};
