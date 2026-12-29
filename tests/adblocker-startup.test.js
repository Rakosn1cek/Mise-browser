// tests/adblocker-startup.test.js
// Verification for concurrent session startup, adblocker sharing, and corrupt cache recovery

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

console.log('Running Mise shared adblocker startup regression tests...');

const rootDir = path.resolve(__dirname, '..');

function loadSecurityInVm(customRequire) {
    const cache = new Map();
    const securitySubdir = path.join(rootDir, 'main', 'security') + path.sep;
    const facadePath = path.join(rootDir, 'security.js');
    const mockConsole = { warn() {}, error() {}, log() {} };

    const loadModule = (filePath) => {
        const resolved = require.resolve(filePath);
        if (cache.has(resolved)) return cache.get(resolved).exports;
        const mod = { exports: {} };
        cache.set(resolved, mod);
        const dir = path.dirname(resolved);
        const code = fs.readFileSync(resolved, 'utf8');
        const wrapped = `(function (exports, require, module, __filename, __dirname, console) {\n${code}\n})`;
        const fn = vm.runInThisContext(wrapped, { filename: resolved });
        const localRequire = (id) => {
            const custom = customRequire(id, dir);
            if (custom !== undefined) return custom;
            if (id.startsWith('.') || id.startsWith('/')) {
                const target = require.resolve(path.resolve(dir, id));
                if (target === facadePath || target.startsWith(securitySubdir)) {
                    return loadModule(target);
                }
                return require(target);
            }
            return require(id);
        };
        fn(mod.exports, localRequire, mod, resolved, dir, mockConsole);
        return mod.exports;
    };

    return loadModule(facadePath);
}

(async () => {
    for (const scenario of ['cold', 'cached', 'corrupt', 'retry']) {
        const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-blocker-test-'));
        try {
            if (scenario === 'cached' || scenario === 'corrupt') {
                fs.writeFileSync(path.join(temporary, 'adblock_cache.bin'), scenario);
            }
            let builds = 0;
            let deserialisations = 0;
            let writes = 0;
            let release;
            const sessions = new Set();
            const rules = [];

            const engine = {
                serialize: () => Buffer.from('cached'),
                updateFromDiff: diff => rules.push(diff),
                enableBlockingInSession: session => sessions.add(session),
                isBlockingEnabled: session => sessions.has(session),
                onBeforeRequest: (_details, callback) => callback({ cancel: true }),
                onHeadersReceived: (details, callback) => callback({ responseHeaders: details.responseHeaders })
            };

            const mockFs = {
                ...fs,
                promises: {
                    ...fs.promises,
                    writeFile: (...args) => {
                        writes++;
                        return fs.promises.writeFile(...args);
                    }
                }
            };
            const mockElectron = {
                app: { getPath: () => temporary },
                ipcMain: { removeHandler() {} }
            };
            const mockBuildFn = () => {
                builds++;
                return new Promise((resolve, reject) => {
                    release = ok => ok ? resolve({ blocker: engine, cacheBytes: Buffer.from('cached') }) : reject(new Error('Network offline'));
                });
            };
            const mockAdblockerPkg = {
                ElectronBlocker: {
                    deserialize: buffer => {
                        deserialisations++;
                        if (buffer.toString() === 'corrupt') throw new Error('Invalid cache binary');
                        return engine;
                    }
                }
            };

            const security = loadSecurityInVm((id, dir) => {
                if (id === 'fs' || id === 'node:fs') return mockFs;
                if (id === 'electron') return mockElectron;
                if (id === '@ghostery/adblocker-electron') return mockAdblockerPkg;
                if (id === './adblocker-build' || path.resolve(dir, id) === path.join(rootDir, 'adblocker-build')) {
                    return mockBuildFn;
                }
                return undefined;
            });

            security.setTrustedDomains(['example.org']);

            const targets = Array.from({ length: 3 }, () => {
                const handlers = {};
                return {
                    handlers,
                    webRequest: {
                        onBeforeRequest: (_filter, handler) => { handlers.before = handler; },
                        onHeadersReceived: (_filter, handler) => { handlers.headers = handler; }
                    }
                };
            });

            const waitForBuild = async (expectedCount) => {
                for (let i = 0; i < 100 && builds < expectedCount; i += 1) {
                    await new Promise(resolve => setTimeout(resolve, 5));
                }
            };

            let pending = targets.map(target => security.initialiseAdblocker(target));
            if (scenario === 'cached') {
                await new Promise(resolve => setTimeout(resolve, 20));
            } else {
                await waitForBuild(1);
            }
            assert.equal(builds, scenario === 'cached' ? 0 : 1, 'Concurrent sessions must share a single pending build');

            if (scenario !== 'cached') release(scenario !== 'retry');
            await Promise.all(pending);

            if (scenario === 'retry') {
                assert.equal(sessions.size, 0, 'Failed build must not attach an uninitialised engine');
                pending = targets.map(target => security.initialiseAdblocker(target));
                await waitForBuild(2);
                assert.equal(builds, 2, 'Subsequent request must retry once for all waiting sessions');
                release(true);
                await Promise.all(pending);
            }

            assert.equal(sessions.size, 3, 'Every workspace session must receive the shared blocker instance');
            assert.equal(writes, scenario === 'cached' ? 0 : 1);
            assert.equal(deserialisations, ['cached', 'corrupt'].includes(scenario) ? 1 : 0);
            assert.equal(rules.filter(rule => rule.added.includes('youtube.com#@#+js()')).length, 1, 'Shared exceptions must be installed once');
            assert.equal(rules.filter(rule => rule.added.includes('x.com#@#+js()')).length, 1, 'Shared exceptions must be installed once');
            assert(rules.some(rule => rule.added.includes('@@||example.org^')), 'Trusted domain exceptions must survive initialisation');

            for (const target of targets) {
                let result;
                target.handlers.before({ url: 'https://tracker.invalid' }, value => { result = value; });
                assert.equal(result.cancel, true, 'Ordinary requests must still reach the blocker');
                target.handlers.before({ url: 'https://accounts.google.com/?flowName=GlifWebSignIn' }, value => { result = value; });
                assert.match(result.redirectURL, /WebLiteSignIn/, 'Mise authentication rules must remain attached');
            }
        } finally {
            fs.rmSync(temporary, { recursive: true, force: true });
        }
    }
    console.log('✓ Shared adblocker startup, cached and corrupt builds, retry, and per-session protection passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
