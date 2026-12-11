// tests/threat-shield.test.js
// Offline verification for Threat Shield config, filtering, caching, and UI hooks

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { DEFAULT_CONFIG, loadBrowserConfig, validateConfigPatch } = require('../main/config');
const { createThreatShield, MAX_AGE_MS } = require('../main/threatShield');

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
    assert.equal(MAX_AGE_MS, 4 * 60 * 60 * 1000, 'Threat Shield MAX_AGE_MS must be 4 hours');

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

    const systemIpcSrc = fs.readFileSync(path.join(rootDir, 'main', 'systemIpc.js'), 'utf8');
    assert(systemIpcSrc.includes("'threat-shield-refresh'"), 'main/systemIpc.js must register threat-shield-refresh');

    const preloadSrc = fs.readFileSync(path.join(rootDir, 'preload.js'), 'utf8');
    assert(preloadSrc.includes('refreshThreatShield'), 'preload.js must expose refreshThreatShield');

    const threatPrefsSrc = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'threatShieldPrefs.js'), 'utf8');
    assert(threatPrefsSrc.includes('textContent'), 'modules/overlays/threatShieldPrefs.js must update status using textContent');
    assert(!threatPrefsSrc.includes('innerHTML'), 'modules/overlays/threatShieldPrefs.js must not use innerHTML');
    assert(!threatPrefsSrc.includes('--'), 'modules/overlays/threatShieldPrefs.js must not contain double dashes');

    const prefsJsLines = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'preferences.js'), 'utf8').trimEnd().split('\n').length;
    assert(prefsJsLines < 950, `modules/overlays/preferences.js must remain under 950 lines (currently ${prefsJsLines})`);

    const shieldSrc = fs.readFileSync(path.join(rootDir, 'main', 'threatShield.js'), 'utf8');
    assert(!shieldSrc.includes('--'), 'main/threatShield.js must not contain double dashes');
    assert(!shieldSrc.includes('text.split('), 'main/threatShield.js must scan lines without allocating split arrays');

    const mainSrc = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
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

    // 7c. Subresource block cancels without navigating the tab
    const loaded3 = [];
    const wc3 = {
        isDestroyed: () => false,
        getURL: () => 'https://clean.example/',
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
}).catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
