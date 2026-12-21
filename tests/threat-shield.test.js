// tests/threat-shield.test.js
// Offline verification for Threat Shield config, filtering, caching, and UI hooks

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { DEFAULT_CONFIG, loadBrowserConfig, validateConfigPatch } = require('../main/config');
const {
    createThreatShield,
    MAX_AGE_MS,
    CRITICAL_STALE_AGE_MS,
    CHECK_INTERVAL_MS,
    RETRY_INTERVAL_MS,
    parseUpstreamHeaderMeta
} = require('../main/threatShield');
const { createThreatReputation, canonicaliseTarget, computeUrlHash } = require('../main/threatReputation');

assert.equal(
    require.cache[require.resolve('@ghostery/adblocker-electron')],
    undefined,
    '@ghostery/adblocker-electron must not be eagerly loaded when requiring main/threatShield'
);

console.log('Running Mise Threat Shield regression tests...');

function buildSyntheticFeed() {
    const lines = ['! Title: Synthetic Threat Feed', '||phish.example^'];
    for (let i = 0; i < 1500; i += 1) {
        lines.push(`||evil-${i}.example^`);
    }
    return lines.join('\r\n');
}

// 1. Config schema and patch validation
{
    assert.equal(DEFAULT_CONFIG.threat_protection, true, 'threat_protection must default to true (safe default)');
    assert.equal(DEFAULT_CONFIG.threat_shield_tier, 'standard', 'threat_shield_tier must default to standard');
    assert.equal(MAX_AGE_MS, 4 * 60 * 60 * 1000, 'Threat Shield MAX_AGE_MS must be 4 hours');

    const tierValid = validateConfigPatch({ threat_shield_tier: 'strict' });
    assert.equal(tierValid.clean.threat_shield_tier, 'strict', 'Valid threat_shield_tier must pass');
    const tierInvalid = validateConfigPatch({ threat_shield_tier: 'extreme' });
    assert(tierInvalid.rejected.includes('threat_shield_tier'), 'Invalid threat_shield_tier must be rejected');

    assert.equal(DEFAULT_CONFIG.threat_shield_realtime_lookup, false, 'threat_shield_realtime_lookup must default to false');
    const rtValid = validateConfigPatch({ threat_shield_realtime_lookup: true });
    assert.equal(rtValid.clean.threat_shield_realtime_lookup, true, 'Valid boolean threat_shield_realtime_lookup must pass');
    const rtInvalid = validateConfigPatch({ threat_shield_realtime_lookup: 'yes' });
    assert(rtInvalid.rejected.includes('threat_shield_realtime_lookup'), 'Non-boolean threat_shield_realtime_lookup must be rejected');

    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-threat-cfg-'));
    try {
        const freshCfgPath = path.join(cfgDir, 'fresh.json');
        const freshCfg = loadBrowserConfig(cfgDir, freshCfgPath);
        assert.equal(freshCfg.threat_protection, true, 'Fresh config must default threat_protection to true');

        const explicitFalsePath = path.join(cfgDir, 'explicit-false.json');
        fs.writeFileSync(explicitFalsePath, JSON.stringify({ threat_protection: false }));
        const explicitFalseCfg = loadBrowserConfig(cfgDir, explicitFalsePath);
        assert.equal(explicitFalseCfg.threat_protection, false, 'Existing config with explicit false must preserve false');

        const omittedKeyPath = path.join(cfgDir, 'omitted-key.json');
        fs.writeFileSync(omittedKeyPath, JSON.stringify({}));
        const omittedKeyCfg = loadBrowserConfig(cfgDir, omittedKeyPath);
        assert.equal(omittedKeyCfg.threat_protection, true, 'Existing config omitting threat_protection must default to true');
    } finally {
        fs.rmSync(cfgDir, { recursive: true, force: true });
    }

    const valid = validateConfigPatch({ threat_protection: true });
    assert.equal(valid.clean.threat_protection, true, 'Valid boolean threat_protection must pass');
    assert.deepEqual(valid.rejected, []);

    const invalid = validateConfigPatch({ threat_protection: 'yes' });
    assert(invalid.rejected.includes('threat_protection'), 'Non-boolean threat_protection must be rejected');

    console.log('✓ Config schema defaults and validation verified');
}

// 2-5. Core Threat Shield lifecycle, blocking, fail-safe refresh, caching, and single-flight
(async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-threat-shield-test-'));
    const shields = [];
    const register = (s) => {
        shields.push(s);
        return s;
    };

    try {
        const feedText = buildSyntheticFeed();
        let currentNow = 1_700_000_000_000;
        let fetchBehavior = 'ok';
        let fetchCount = 0;

        const fakeFetch = async () => {
            fetchCount += 1;
            if (fetchBehavior === 'reject') {
                throw new Error('Network unreachable');
            }
            if (fetchBehavior === '503') {
                return { ok: false, status: 503, headers: new Headers(), text: async () => '' };
            }
            if (fetchBehavior === 'tiny') {
                return {
                    ok: true,
                    status: 200,
                    headers: new Headers(),
                    text: async () => '<html><body>Captive Portal</body></html>'
                };
            }
            return {
                ok: true,
                status: 200,
                headers: new Headers(),
                text: async () => feedText
            };
        };

        // 2. Real worker compile, blocking, trusted hosts, session bypass, and disable
        const shield = register(createThreatShield({
            fetchImpl: fakeFetch,
            now: () => currentNow,
            log: () => {}
        }));

        await shield.init({ userDataDir: tmpDir, enabled: true });
        await shield.refresh();

        const status = shield.getStatus();
        assert.equal(status.enabled, true);
        assert.equal(status.ready, true);
        assert.equal(status.ruleCount, 1501);
        assert.equal(status.updatedAt, currentNow);

        assert.equal(
            shield.shouldBlock({ url: 'https://phish.example/login', resourceType: 'mainFrame' }),
            true,
            'Main-frame phishing URL must be blocked'
        );
        assert.equal(
            shield.shouldBlock({ url: 'https://login.phish.example/', resourceType: 'mainFrame' }),
            true,
            'Subdomain on threat feed must be blocked'
        );
        assert.equal(
            shield.shouldBlock({ url: 'https://evil-7.example/x.js', resourceType: 'script' }),
            true,
            'Subresource script on threat feed must be blocked'
        );
        assert.equal(
            shield.shouldBlock({ url: 'https://clean.example/', resourceType: 'mainFrame' }),
            false,
            'Clean domain must not be blocked'
        );
        assert.equal(
            shield.shouldBlock({ url: 'file:///tmp/x', resourceType: 'mainFrame' }),
            false,
            'Non-HTTP schemes must not be blocked'
        );
        assert.equal(
            shield.shouldBlock(
                { url: 'https://phish.example/login', resourceType: 'mainFrame' },
                { isTrustedHost: () => true }
            ),
            false,
            'Trusted domain predicate must exempt host'
        );

        assert.equal(shield.allowHostForSession('phish.example'), true);
        assert.equal(
            shield.shouldBlock({ url: 'https://phish.example/login', resourceType: 'mainFrame' }),
            false,
            'Session-bypassed host must be permitted'
        );

        await shield.setEnabled(false);
        assert.equal(
            shield.shouldBlock({ url: 'https://evil-7.example/x.js', resourceType: 'script' }),
            false,
            'Disabled shield must never block requests'
        );
        assert.equal(shield.getStatus().ready, false, 'Disabled shield must release compiled engine');

        console.log('✓ Worker compilation, blocking rules, trusted exemption, and session bypass verified');

        // 3. Failure paths must preserve the existing active engine
        await shield.setEnabled(true);
        assert.equal(
            shield.shouldBlock({ url: 'https://evil-7.example/x.js', resourceType: 'script' }),
            true
        );

        for (const mode of ['reject', '503', 'tiny']) {
            fetchBehavior = mode;
            await assert.rejects(() => shield.refresh(), `Refresh mode '${mode}' must reject`);
            const errStatus = shield.getStatus();
            assert(typeof errStatus.lastError === 'string' && errStatus.lastError.length > 0, `Status lastError must be populated after '${mode}' failure`);
            assert.equal(errStatus.refreshing, false, 'Status refreshing must be false after rejection');
            assert.equal(
                shield.shouldBlock({ url: 'https://evil-7.example/x.js', resourceType: 'script' }),
                true,
                `Previous active engine must remain intact after '${mode}' failure`
            );
        }
        fetchBehavior = 'ok';
        await shield.refresh();
        assert.equal(shield.getStatus().lastError, null, 'Status lastError must clear after successful refresh');
        assert.equal(shield.getStatus().stale, false, 'Status stale must be false immediately after refresh');

        console.log('✓ Failure isolation and stale-while-error preservation verified');

        // 4. Disk cache persistence, 0o600 permissions, cold load without fetch, and 12h staleness check
        const binPath = path.join(tmpDir, 'threat_shield_cache.bin');
        const metaPath = path.join(tmpDir, 'threat_shield_meta.json');
        assert.equal(fs.existsSync(binPath), true);
        assert.equal(fs.existsSync(metaPath), true);
        if (process.platform !== 'win32') {
            assert.equal(fs.statSync(binPath).mode & 0o777, 0o600, 'Cache bin must have 0o600 permissions');
            assert.equal(fs.statSync(metaPath).mode & 0o777, 0o600, 'Cache meta must have 0o600 permissions');
        }

        const cachedShield = register(createThreatShield({
            fetchImpl: async () => {
                throw new Error('Fetch must not run when cache is fresh');
            },
            now: () => currentNow,
            log: () => {}
        }));
        await cachedShield.init({ userDataDir: tmpDir, enabled: true });
        assert.equal(
            cachedShield.shouldBlock({ url: 'https://phish.example/login', resourceType: 'mainFrame' }),
            true,
            'Fresh shield must load and enforce cached engine without network fetch'
        );

        let staleFetchCalled = false;
        let resolveStaleFetch;
        const staleFetchPromise = new Promise((resolve) => {
            resolveStaleFetch = resolve;
        });
        const staleShield = register(createThreatShield({
            fetchImpl: async () => {
                staleFetchCalled = true;
                resolveStaleFetch();
                return { ok: true, status: 200, headers: new Headers(), text: async () => feedText };
            },
            now: () => currentNow + MAX_AGE_MS + 1000,
            log: () => {}
        }));
        await staleShield.init({ userDataDir: tmpDir, enabled: true });
        assert.equal(staleShield.getStatus().stale, true, 'Status stale must be true when updatedAt exceeds MAX_AGE_MS');
        await staleFetchPromise;
        await staleShield.refresh();
        assert.equal(staleFetchCalled, true, 'Stale cache older than 4 hours must trigger refresh');
        assert.equal(staleShield.getStatus().stale, false, 'Status stale must clear after refresh');

        console.log('✓ Disk cache persistence, permissions, cold load, and staleness refresh verified');

        // 5. Single-flight concurrent refresh guard
        let singleFlightCalls = 0;
        let releaseFetch;
        const gate = new Promise((resolve) => {
            releaseFetch = resolve;
        });
        const singleFlightShield = register(createThreatShield({
            fetchImpl: async () => {
                singleFlightCalls += 1;
                await gate;
                return { ok: true, status: 200, headers: new Headers(), text: async () => feedText };
            },
            now: () => currentNow,
            log: () => {}
        }));
        await singleFlightShield.init({ userDataDir: fs.mkdtempSync(path.join(tmpDir, 'sf-')), enabled: true });
        // Note: init triggered checkFreshness which already started 1 fetch; reset only after awaiting it
        releaseFetch();
        await singleFlightShield.refresh();

        singleFlightCalls = 0;
        let releaseSecond;
        const gate2 = new Promise((resolve) => {
            releaseSecond = resolve;
        });
        const sf2 = register(createThreatShield({
            fetchImpl: async () => {
                singleFlightCalls += 1;
                await gate2;
                return { ok: true, status: 200, headers: new Headers(), text: async () => feedText };
            },
            now: () => currentNow,
            log: () => {}
        }));
        const p1 = sf2.refresh();
        const p2 = sf2.refresh();
        releaseSecond();
        await Promise.all([p1, p2]);
        assert.equal(singleFlightCalls, 1, 'Concurrent refresh() calls must coalesce into one fetch');

        console.log('✓ Single-flight refresh coalescing verified');

        // 5b. Multi-feed strict tier compilation, partial failure resilience, and tier switching
        const strictDir = fs.mkdtempSync(path.join(tmpDir, 'strict-'));
        const hostsLines = ['# URLhaus synthetic hosts', '127.0.0.1 malware-host.example'];
        for (let i = 0; i < 120; i += 1) {
            hostsLines.push(`0.0.0.0 bad-host-${i}.example`);
        }
        const hostsText = hostsLines.join('\n');

        const urlLines = ['https://phish-feed.example/login'];
        for (let i = 0; i < 60; i += 1) {
            urlLines.push(`https://phish-site-${i}.example/path`);
        }
        const urlsText = urlLines.join('\n');

        let urlhausFail = false;
        const strictShield = register(createThreatShield({
            fetchImpl: async (url) => {
                if (url.includes('urlhaus')) {
                    if (urlhausFail) return { ok: false, status: 503, headers: new Headers(), text: async () => '' };
                    return { ok: true, status: 200, headers: new Headers(), text: async () => hostsText };
                }
                if (url.includes('openphish')) {
                    return { ok: true, status: 200, headers: new Headers(), text: async () => urlsText };
                }
                return { ok: true, status: 200, headers: new Headers(), text: async () => feedText };
            },
            now: () => currentNow,
            log: () => {}
        }));
        await strictShield.init({ userDataDir: strictDir, enabled: true, tier: 'strict' });
        await strictShield.refresh();

        assert.equal(strictShield.shouldBlock({ url: 'https://phish.example/', resourceType: 'mainFrame' }), true, 'Strict tier must block HaGeZi TIF rules');
        assert.equal(strictShield.shouldBlock({ url: 'https://malware-host.example/drop.exe', resourceType: 'mainFrame' }), true, 'Strict tier must block URLhaus hosts');
        assert.equal(strictShield.shouldBlock({ url: 'https://phish-feed.example/login', resourceType: 'mainFrame' }), true, 'Strict tier must block OpenPhish URL hosts');

        const strictStatus = strictShield.getStatus();
        assert.equal(strictStatus.tier, 'strict', 'Status must report strict tier');
        assert.equal(strictStatus.feeds.length, 3, 'Strict tier must report 3 feed entries');
        assert.equal(strictStatus.feeds.every((f) => f.ok), true, 'All 3 strict feeds must report ok');
        assert(fs.existsSync(path.join(strictDir, 'threat_shield_cache_strict.bin')), 'Strict tier must persist to strict cache file');

        urlhausFail = true;
        await strictShield.refresh();
        const partialStatus = strictShield.getStatus();
        assert.equal(partialStatus.feeds.filter((f) => f.ok).length, 2, 'Partial failure must preserve the 2 healthy feeds');
        assert(typeof partialStatus.lastError === 'string' && partialStatus.lastError.includes('Partial refresh'), 'Partial failure must surface warning in lastError');
        assert.equal(strictShield.shouldBlock({ url: 'https://phish-feed.example/login', resourceType: 'mainFrame' }), true, 'Healthy feeds must still block after partial failure');

        await strictShield.setTier('standard');
        assert.equal(strictShield.getStatus().tier, 'standard', 'setTier must switch back to standard');
        await strictShield.refresh();
        assert(fs.existsSync(path.join(strictDir, 'threat_shield_cache.bin')), 'Standard tier must persist to standard cache file');

        console.log('✓ Multi-feed strict tier, partial failure isolation, and tier switching verified');

        // 5c. Conditional requests (304), SHA-256 skip-compile, upstream header parsing, retry cadence, and critical staleness
        const condDir = fs.mkdtempSync(path.join(tmpDir, 'cond-'));
        const feedWithHeaders = [
            '! Title: HaGeZi TIF Medium',
            '! Version: 2026.1221.1',
            '! Last modified: 2026-12-20T10:00:00Z',
            '||phish.example^',
            ...Array.from({ length: 1200 }, (_, i) => `||cond-${i}.example^`)
        ].join('\n');

        const parsedHeader = parseUpstreamHeaderMeta(feedWithHeaders);
        assert.equal(parsedHeader.upstreamVersion, '2026.1221.1', 'Must extract upstream Version header');
        assert.equal(parsedHeader.upstreamUpdatedAt, Date.parse('2026-12-20T10:00:00Z'), 'Must extract upstream Last modified header');

        let condNow = 1_766_300_000_000;
        let condCompileCalls = 0;
        let condMode = '200';
        const seenCondHeaders = [];
        const condShield = register(createThreatShield({
            fetchImpl: async (_url, opts) => {
                seenCondHeaders.push(opts?.headers || null);
                if (condMode === '304') {
                    return {
                        ok: false,
                        status: 304,
                        headers: new Headers({ etag: '"etag-v1"', 'last-modified': 'Sun, 20 Dec 2026 10:00:00 GMT' })
                    };
                }
                if (condMode === 'fail') {
                    return { ok: false, status: 502, headers: new Headers(), text: async () => '' };
                }
                return {
                    ok: true,
                    status: 200,
                    headers: new Headers({ etag: '"etag-v1"', 'last-modified': 'Sun, 20 Dec 2026 10:00:00 GMT' }),
                    text: async () => feedWithHeaders
                };
            },
            compile: async (lists) => {
                condCompileCalls += 1;
                return require('../adblocker-build').compileEngine(lists, undefined, { loadCosmeticFilters: false });
            },
            now: () => condNow,
            log: () => {}
        }));

        await condShield.init({ userDataDir: condDir, enabled: true });
        await condShield.refresh();
        assert.equal(condCompileCalls, 1, 'Initial refresh must compile once');
        assert.equal(condShield.getStatus().lastTransferType, 'full');
        assert.equal(condShield.getStatus().upstreamVersion, '2026.1221.1');
        assert.equal(condShield.getStatus().retryIntervalMs, CHECK_INTERVAL_MS);

        condNow += MAX_AGE_MS + 5000;
        condMode = '304';
        await condShield.refresh();
        assert.equal(condCompileCalls, 1, '304 Not Modified must skip compile()');
        assert.equal(seenCondHeaders[seenCondHeaders.length - 1]['If-None-Match'], '"etag-v1"', 'Must send If-None-Match');
        assert.equal(seenCondHeaders[seenCondHeaders.length - 1]['If-Modified-Since'], 'Sun, 20 Dec 2026 10:00:00 GMT', 'Must send If-Modified-Since');
        assert.equal(condShield.getStatus().lastTransferType, 'not-modified');
        assert.equal(condShield.getStatus().stale, false, '304 must mark check fresh');
        assert.equal(condShield.getStatus().checkedAt, condNow, '304 must update checkedAt');

        condNow += 60_000;
        condMode = '200';
        await condShield.refresh();
        assert.equal(condCompileCalls, 1, '200 OK with identical SHA-256 must skip compile()');
        assert.equal(condShield.getStatus().lastTransferType, 'not-modified');

        condMode = 'fail';
        await assert.rejects(() => condShield.refresh());
        assert.equal(condShield.getStatus().retryIntervalMs, RETRY_INTERVAL_MS, 'Failed refresh must switch timer to 15-minute retry cadence');

        condMode = '304';
        await condShield.refresh();
        assert.equal(condShield.getStatus().retryIntervalMs, CHECK_INTERVAL_MS, 'Successful refresh must restore 1-hour check cadence');

        condNow += CRITICAL_STALE_AGE_MS + 10_000;
        const critStatus = condShield.getStatus();
        assert.equal(critStatus.criticallyStale, true, 'Status must report criticallyStale after 7 days');
        assert.equal(critStatus.stalenessTier, 'critical', 'Status must report stalenessTier=critical');

        console.log('✓ Conditional 304, SHA-256 skip-compile, upstream headers, 15m retry, and critical staleness verified');
    } finally {
        for (const s of shields) {
            s.shutdown();
        }
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
})().then(() => {
    // 6. Source wiring and style checks
    const rootDir = path.resolve(__dirname, '..');
    const adblockerSrc = fs.readFileSync(path.join(rootDir, 'main', 'security', 'adblocker.js'), 'utf8');
    const onBeforeIdx = adblockerSrc.indexOf('targetSession.webRequest.onBeforeRequest');
    const shouldBlockIdx = adblockerSrc.indexOf('shouldBlock(details', onBeforeIdx);
    const trustedIdx = adblockerSrc.indexOf('isTrustedPageRequest(details)', onBeforeIdx);
    assert(onBeforeIdx !== -1 && shouldBlockIdx !== -1 && trustedIdx !== -1);
    assert(
        shouldBlockIdx < trustedIdx,
        'main/security/adblocker.js must invoke Threat Shield shouldBlock before isTrustedPageRequest'
    );

    const errorJs = fs.readFileSync(path.join(rootDir, 'assets', 'error.js'), 'utf8');
    assert(errorJs.includes('BLOCKED_BY_CLIENT'), 'assets/error.js must handle BLOCKED_BY_CLIENT');

    const prefsHtml = fs.readFileSync(path.join(rootDir, 'templates', 'preferences.html'), 'utf8');
    assert(prefsHtml.includes('setting-threat-protection'), 'templates/preferences.html must contain setting-threat-protection');
    assert(prefsHtml.includes('setting-threat-refresh-btn'), 'templates/preferences.html must contain setting-threat-refresh-btn');
    assert(prefsHtml.includes('setting-threat-tier'), 'templates/preferences.html must contain setting-threat-tier');
    assert(prefsHtml.includes('setting-doh-quad9-hint'), 'templates/preferences.html must contain setting-doh-quad9-hint');
    assert(prefsHtml.includes('setting-doh-enable-quad9-btn'), 'templates/preferences.html must contain setting-doh-enable-quad9-btn');

    const configSrc = fs.readFileSync(path.join(rootDir, 'main', 'config.js'), 'utf8');
    assert(configSrc.includes('onThreatShieldTierChange'), 'main/config.js must dispatch onThreatShieldTierChange');

    const systemIpcSrc = fs.readFileSync(path.join(rootDir, 'main', 'systemIpc', 'securityIpc.js'), 'utf8');
    assert(systemIpcSrc.includes("'threat-shield-refresh'"), 'main/systemIpc.js must register threat-shield-refresh');

    const preloadSrc = fs.readFileSync(path.join(rootDir, 'preload.js'), 'utf8');
    assert(preloadSrc.includes('refreshThreatShield'), 'preload.js must expose refreshThreatShield');
    assert(preloadSrc.includes('onThreatSubresourceBlocked'), 'preload.js must expose onThreatSubresourceBlocked');

    const statusBarSrc = fs.readFileSync(path.join(rootDir, 'modules', 'statusBar.js'), 'utf8');
    assert(statusBarSrc.includes('recordSubresourceThreatBlock'), 'modules/statusBar.js must export recordSubresourceThreatBlock');
    assert(statusBarSrc.includes('clearSubresourceThreatBlocks'), 'modules/statusBar.js must export clearSubresourceThreatBlocks');

    const factorySrc = fs.readFileSync(path.join(rootDir, 'modules', 'webview', 'factory.js'), 'utf8');
    assert(factorySrc.includes('clearSubresourceThreatBlocks'), 'modules/webview/factory.js must clear subresource threat blocks on navigation');

    const threatPrefsSrc = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'threatShieldPrefs.js'), 'utf8');
    assert(threatPrefsSrc.includes('textContent'), 'modules/overlays/threatShieldPrefs.js must update status using textContent');
    assert(!threatPrefsSrc.includes('innerHTML'), 'modules/overlays/threatShieldPrefs.js must not use innerHTML');
    assert(!threatPrefsSrc.includes('--'), 'modules/overlays/threatShieldPrefs.js must not contain double dashes');
    assert(threatPrefsSrc.includes('Last good:'), 'modules/overlays/threatShieldPrefs.js must surface Last good: wording on stale/error');

    // Verify formatThreatStatusNote formatting without DOM
    const esmClean = threatPrefsSrc
        .replace(/export\s+function\s+/g, 'function ')
        .replace(/export\s+async\s+function\s+/g, 'async function ');
    const prefsCtx = { Intl, Date, Number, Math, document: {}, window: {} };
    vm.runInNewContext(`${esmClean}\nthis.__formatThreatStatusNote = formatThreatStatusNote;`, prefsCtx);
    const nowTs = Date.now();
    const signedNote = prefsCtx.__formatThreatStatusNote({
        ready: true,
        updatedAt: nowTs - 120_000,
        checkedAt: nowTs - 10_000,
        ruleCount: 1501,
        manifestVerified: true,
        manifestVersion: 42,
        manifestIssuedAt: nowTs - 3600_000,
        lastTransferType: 'delta',
        stale: false,
        criticallyStale: false,
        lastError: null
    });
    assert(signedNote.includes('Updated '), 'Healthy status must start with Updated');
    assert(signedNote.includes('v42 · Signed'), 'Signed manifest status must show version and Signed');
    assert(signedNote.includes('Delta'), 'Signed status must show transfer type');
    assert(signedNote.includes('Feed '), 'Status must surface upstream feed age');

    const degradedNote = prefsCtx.__formatThreatStatusNote({
        ready: true,
        updatedAt: nowTs - 8 * 24 * 3600_000,
        checkedAt: nowTs - 60_000,
        ruleCount: 1501,
        stale: true,
        criticallyStale: true,
        lastError: 'HTTP 503'
    });
    assert(degradedNote.startsWith('Last good: '), 'Degraded status must start with Last good:');
    assert(degradedNote.includes('HTTP 503'), 'Degraded status must include lastError');

    const prefsJsLines = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'preferences.js'), 'utf8').trimEnd().split('\n').length;
    assert(prefsJsLines < 950, `modules/overlays/preferences.js must remain under 950 lines (currently ${prefsJsLines})`);

    const shieldSrc = fs.readFileSync(path.join(rootDir, 'main', 'threatShield.js'), 'utf8');
    assert(!shieldSrc.includes('--'), 'main/threatShield.js must not contain double dashes');
    assert(!shieldSrc.includes('text.split('), 'main/threatShield.js must scan lines without allocating split arrays');

    const repSrc = fs.readFileSync(path.join(rootDir, 'main', 'threatReputation.js'), 'utf8');
    assert(!repSrc.includes('--'), 'main/threatReputation.js must not contain double dashes');

    const mainSrc = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
    assert(mainSrc.includes('onThreatShieldTierChange'), 'main.js must wire onThreatShieldTierChange');
    assert(mainSrc.includes('onThreatRealtimeLookupChange'), 'main.js must wire onThreatRealtimeLookupChange');
    const beforeQuitIdx = mainSrc.indexOf("app.on('before-quit'");
    assert(beforeQuitIdx !== -1 && mainSrc.includes('threatShield.shutdown()', beforeQuitIdx), 'main.js must invoke threatShield.shutdown() in before-quit');

    console.log('✓ Source wiring and policy compliance checks verified');
}).then(async () => {
    // 7. Security onBeforeRequest main-frame error interstitial wiring (VM test)
    const rootDir = path.resolve(__dirname, '..');
    const threatShieldPath = path.join(rootDir, 'main', 'threatShield.js');

    const wcById = new Map();
    const mockElectron = {
        app: { getPath: () => os.tmpdir() },
        ipcMain: { removeHandler() {} },
        session: {},
        webContents: { fromId: (idNum) => wcById.get(idNum) || null }
    };
    const mockAdblockerPkg = { ElectronBlocker: {} };
    const mockThreatShield = {
        threatShield: {
            shouldBlock: (details) => Boolean(details?.url && details.url.includes('phish.example'))
        }
    };

    const vmCache = new Map();
    const securitySubdir = path.join(rootDir, 'main', 'security') + path.sep;
    const facadePath = path.join(rootDir, 'security.js');
    const mockConsole = { warn() {}, error() {}, log() {} };

    const loadSecurityModule = (filePath) => {
        const resolved = require.resolve(filePath);
        if (vmCache.has(resolved)) return vmCache.get(resolved).exports;
        const mod = { exports: {} };
        vmCache.set(resolved, mod);
        const dir = path.dirname(resolved);
        const code = fs.readFileSync(resolved, 'utf8');
        const wrapped = `(function (exports, require, module, __filename, __dirname, console) {\n${code}\n})`;
        const fn = vm.runInThisContext(wrapped, { filename: resolved });
        const localRequire = (id) => {
            if (id === 'electron') return mockElectron;
            if (id === '@ghostery/adblocker-electron') return mockAdblockerPkg;
            if (id === threatShieldPath || path.resolve(dir, id) === threatShieldPath) return mockThreatShield;
            if (id.startsWith('.') || id.startsWith('/')) {
                const target = require.resolve(path.resolve(dir, id));
                if (target === facadePath || target.startsWith(securitySubdir)) {
                    return loadSecurityModule(target);
                }
                return require(target);
            }
            return require(id);
        };
        fn(mod.exports, localRequire, mod, resolved, dir, mockConsole);
        return mod.exports;
    };

    const securityMod = loadSecurityModule(facadePath);

    let onBeforeRequestCb = null;
    const mockSession = {
        webRequest: {
            onBeforeRequest: (_filter, cb) => { onBeforeRequestCb = cb; },
            onHeadersReceived: () => {}
        }
    };
    securityMod.attachNetworkHandlers(mockSession);
    assert.equal(typeof onBeforeRequestCb, 'function');

    const flushImmediate = () => new Promise((resolve) => setImmediate(resolve));

    // 7a. Main-frame block with details.webContents
    const loaded1 = [];
    const wc1 = {
        isDestroyed: () => false,
        getURL: () => 'https://phish.example/login',
        loadURL: (u) => {
            loaded1.push(u);
            return Promise.resolve();
        }
    };
    let cbRes1 = null;
    onBeforeRequestCb(
        { url: 'https://phish.example/login', resourceType: 'mainFrame', webContents: wc1 },
        (res) => { cbRes1 = res; }
    );
    assert.equal(cbRes1?.cancel, true);
    await flushImmediate();
    assert.equal(loaded1.length, 1);
    assert(loaded1[0].startsWith('file://') && loaded1[0].includes('assets/error.html?'));
    const q1 = new URL(loaded1[0]).searchParams;
    assert.equal(q1.get('url'), 'https://phish.example/login');
    assert.equal(q1.get('code'), '-20');
    assert.equal(q1.get('desc'), 'ERR_BLOCKED_BY_CLIENT');

    // 7b. Main-frame block resolved via webContents.fromId
    const loaded2 = [];
    wcById.set(42, {
        isDestroyed: () => false,
        getURL: () => '',
        loadURL: (u) => {
            loaded2.push(u);
            return Promise.resolve();
        }
    });
    let cbRes2 = null;
    onBeforeRequestCb(
        { url: 'https://phish.example/login', resourceType: 'main_frame', webContentsId: 42 },
        (res) => { cbRes2 = res; }
    );
    assert.equal(cbRes2?.cancel, true);
    await flushImmediate();
    assert.equal(loaded2.length, 1);
    assert.equal(new URL(loaded2[0]).searchParams.get('code'), '-20');

    // 7c. Subresource block cancels without navigating the tab and notifies hostWebContents
    const loaded3 = [];
    const subresourceAlerts = [];
    const wc3 = {
        id: 42,
        isDestroyed: () => false,
        getURL: () => 'https://clean.example/',
        hostWebContents: {
            isDestroyed: () => false,
            send: (channel, payload) => {
                subresourceAlerts.push({ channel, payload });
            }
        },
        loadURL: (u) => {
            loaded3.push(u);
            return Promise.resolve();
        }
    };
    let cbRes3 = null;
    onBeforeRequestCb(
        { url: 'https://phish.example/tracker.js', resourceType: 'script', webContents: wc3 },
        (res) => { cbRes3 = res; }
    );
    assert.equal(cbRes3?.cancel, true);
    await flushImmediate();
    assert.equal(loaded3.length, 0);
    assert.equal(subresourceAlerts.length, 1, 'Subresource block must notify hostWebContents');
    assert.equal(subresourceAlerts[0].channel, 'threat-shield-subresource-blocked');
    assert.deepEqual(subresourceAlerts[0].payload, {
        webContentsId: 42,
        host: 'phish.example',
        resourceType: 'script'
    });

    // 7d. Guard prevents re-loading error.html if already displaying error.html
    const loaded4 = [];
    const wc4 = {
        isDestroyed: () => false,
        getURL: () => `file://${path.join(rootDir, 'assets', 'error.html')}?url=https%3A%2F%2Fphish.example`,
        loadURL: (u) => {
            loaded4.push(u);
            return Promise.resolve();
        }
    };
    onBeforeRequestCb(
        { url: 'https://phish.example/login', resourceType: 'mainFrame', webContents: wc4 },
        () => {}
    );
    await flushImmediate();
    assert.equal(loaded4.length, 0);

    console.log('✓ Security onBeforeRequest error interstitial wiring verified');

    // 8. Opt-in k-anonymity URL reputation lookup (offline verification)
    let repFetchUrls = [];
    let repShouldFail = false;
    const targetCanonical = canonicaliseTarget('https://trojan.example/drop?token=secret#frag');
    assert.equal(targetCanonical, 'trojan.example/drop', 'Canonicalisation must strip query, fragment, and credentials');
    const { fullHashHex, prefixHex } = computeUrlHash(targetCanonical);
    assert.equal(prefixHex.length, 8, '4-byte SHA-256 prefix must be 8 hex chars');

    const rep = createThreatReputation({
        endpoint: 'https://rep.mise.test/v1/prefixes',
        fetchImpl: async (url) => {
            repFetchUrls.push(url);
            if (repShouldFail) throw new Error('Offline');
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ hashes: [fullHashHex] })
            };
        }
    });

    assert.deepEqual(await rep.checkUrl('https://trojan.example/drop'), { blocked: false, reason: 'disabled' });
    assert.equal(repFetchUrls.length, 0, 'Disabled reputation lookup must make zero network calls');

    rep.setEnabled(true);
    assert.deepEqual(await rep.checkUrl('https://trojan.example/drop', { isPrivate: true }), { blocked: false, reason: 'private-mode' });
    assert.deepEqual(await rep.checkUrl('http://127.0.0.1:8080/local'), { blocked: false, reason: 'skipped' });
    assert.equal(repFetchUrls.length, 0, 'Private mode and local hosts must not trigger remote prefix lookup');

    const hit1 = await rep.checkUrl('https://trojan.example/drop?other=1');
    assert.equal(hit1.blocked, true);
    assert.equal(hit1.cached, false);
    assert.equal(repFetchUrls.length, 1);
    assert(repFetchUrls[0].endsWith(`?prefix=${prefixHex}`), 'Remote query must send only the 8-char hash prefix');
    assert(!repFetchUrls[0].includes('trojan.example'), 'Remote query must never contain the hostname or full URL');

    const hit2 = await rep.checkUrl('https://trojan.example/drop');
    assert.equal(hit2.blocked, true);
    assert.equal(hit2.cached, true);
    assert.equal(repFetchUrls.length, 1, 'Second lookup within TTL must hit local prefix cache');

    rep.clearCache();
    repShouldFail = true;
    const failOpen = await rep.checkUrl('https://trojan.example/drop');
    assert.deepEqual(failOpen, { blocked: false, reason: 'fail-open' }, 'Network failure must fail open');

    console.log('✓ Opt-in k-anonymity URL reputation lookup verified');
}).catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
