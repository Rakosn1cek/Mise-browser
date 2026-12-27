// tests/proxy-manager.test.js
// Regression test suite for per-partition Proxy and PAC routing, validation, confinement, and WebRTC tightening

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

console.log('Running Mise per-partition Proxy and PAC routing regression tests...');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-proxy-test-'));
process.env.HOME = tmpHome;

const config = require('../main/config');
const proxyManager = require('../main/proxyManager');
const preferencesLock = require('../main/preferencesLock');

const pacDir = path.join(tmpHome, '.config', 'mise-browser', 'pac');

(async () => {
    try {
        // 1. Default configuration shape
        {
            assert.deepEqual(
                config.DEFAULT_CONFIG.proxy_settings,
                proxyManager.createDefaultProxySettings(),
                'DEFAULT_CONFIG.proxy_settings must match createDefaultProxySettings()'
            );
            const loaded = config.loadBrowserConfig();
            assert.equal(loaded.proxy_settings.default.mode, 'system');
            assert.deepEqual(loaded.proxy_settings.partitions, {});
            console.log('✓ Default proxy_settings configuration verified');
        }

        // 2. Schema validation & rejection of credentials, control chars, invalid partitions, and bounds
        {
            const valid = proxyManager.validateProxySettings({
                default: {
                    mode: 'fixed_servers',
                    proxy_rules: 'socks5://127.0.0.1:9050',
                    proxy_bypass_rules: '<local>',
                    pac_url: '',
                    pac_rules: []
                },
                partitions: {
                    'persist:workspace-1': {
                        mode: 'pac_script',
                        proxy_rules: '',
                        proxy_bypass_rules: '<local>',
                        pac_url: 'https://example.com/proxy.pac',
                        pac_rules: [{ host_pattern: '*.imgur.com', proxy: 'SOCKS5 127.0.0.1:9050' }]
                    },
                    MisePrivateProfile: {
                        mode: 'direct',
                        proxy_rules: '',
                        proxy_bypass_rules: '<local>',
                        pac_url: '',
                        pac_rules: []
                    }
                }
            }, { pacDir });
            assert.equal(valid.valid, true, 'Valid proxy_settings must pass validation');

            // Reject embedded credentials
            const withCreds = proxyManager.validateProxySettings({
                default: { mode: 'fixed_servers', proxy_rules: 'http://user:pass@127.0.0.1:8080' },
                partitions: {}
            }, { pacDir });
            assert.equal(withCreds.valid, false, 'Embedded credentials in proxy_rules must be rejected');

            const withPacCreds = proxyManager.validateProxySettings({
                default: { mode: 'pac_script', pac_url: 'https://user:secret@example.com/a.pac' },
                partitions: {}
            }, { pacDir });
            assert.equal(withPacCreds.valid, false, 'Embedded credentials in pac_url must be rejected');

            // Reject control characters
            const withCtrl = proxyManager.validateProxySettings({
                default: { mode: 'fixed_servers', proxy_rules: 'socks5://127.0.0.1:9050\n' },
                partitions: {}
            }, { pacDir });
            assert.equal(withCtrl.valid, false, 'Control characters in proxy_rules must be rejected');

            // Reject invalid partition names
            const badPart = proxyManager.validateProxySettings({
                default: { mode: 'system' },
                partitions: { '../etc/passwd': { mode: 'direct' } }
            }, { pacDir });
            assert.equal(badPart.valid, false, 'Invalid partition names must be rejected');

            // Reject > 50 partitions
            const tooManyPartitions = {};
            for (let i = 0; i <= proxyManager.MAX_PARTITIONS; i++) {
                tooManyPartitions[`persist:ws-${i}`] = { mode: 'direct' };
            }
            assert.equal(
                proxyManager.validateProxySettings({ default: { mode: 'system' }, partitions: tooManyPartitions }, { pacDir }).valid,
                false,
                'More than 50 partition overrides must be rejected'
            );

            // Reject > 100 pac_rules
            const tooManyRules = [];
            for (let i = 0; i <= proxyManager.MAX_PAC_RULES; i++) {
                tooManyRules.push({ host_pattern: `example-${i}.com`, proxy: 'DIRECT' });
            }
            assert.equal(
                proxyManager.validateProxySettings({
                    default: { mode: 'pac_script', pac_rules: tooManyRules },
                    partitions: {}
                }, { pacDir }).valid,
                false,
                'More than 100 pac_rules must be rejected'
            );

            console.log('✓ Validation and rejection of credentials, control chars, invalid partitions, and bounds verified');
        }

        // 3. PAC file:// path confinement
        {
            const outsideUrl = 'file:///etc/passwd.pac';
            assert.equal(proxyManager.validatePacUrl(outsideUrl, pacDir).valid, false, 'file:// outside pacDir must be rejected');

            const traversalUrl = `file://${pacDir}/../outside.pac`;
            assert.equal(proxyManager.validatePacUrl(traversalUrl, pacDir).valid, false, 'Path traversal outside pacDir must be rejected');

            const nonPacInside = `file://${pacDir}/script.js`;
            assert.equal(proxyManager.validatePacUrl(nonPacInside, pacDir).valid, false, 'Non-.pac extension inside pacDir must be rejected');

            const validInside = `file://${pacDir}/custom.pac`;
            assert.equal(proxyManager.validatePacUrl(validInside, pacDir).valid, true, 'Valid .pac inside pacDir must be accepted');

            const validHttps = 'https://proxy.example.com/corp.pac';
            assert.equal(proxyManager.validatePacUrl(validHttps, pacDir).valid, true, 'Valid https:// PAC URL must be accepted');

            console.log('✓ PAC file:// path confinement verified');
        }

        // 4. Deterministic PAC compilation & escaping
        {
            const script = proxyManager.compilePacScript([
                { host_pattern: '*.imgur.com', proxy: 'SOCKS5 127.0.0.1:9050' },
                { host_pattern: 'check.torproject.org', proxy: 'PROXY 127.0.0.1:8118' }
            ]);
            assert(script.includes('function FindProxyForURL(url, host)'), 'Compiled PAC must define FindProxyForURL');
            assert(script.includes('if (shExpMatch(h, "*.imgur.com")) return "SOCKS5 127.0.0.1:9050";'));
            assert(script.includes('if (h === "check.torproject.org") return "PROXY 127.0.0.1:8118";'));
            assert(script.includes('return "DIRECT";'));

            // Malicious directive rejected before compilation
            const badRuleRes = proxyManager.validatePacRules([
                { host_pattern: 'example.com', proxy: 'DIRECT"; alert(1); //' }
            ]);
            assert.equal(badRuleRes.valid, false, 'Malicious PAC directive payload must be rejected');

            const writtenUrl = proxyManager.writeCompiledPacFile('persist:workspace-1', [
                { host_pattern: '*.imgur.com', proxy: 'SOCKS5 127.0.0.1:9050' }
            ], { pacDir });
            assert(writtenUrl.startsWith('file://'), 'writeCompiledPacFile must return a file:// URL');
            const writtenPath = path.join(pacDir, 'persist_workspace-1.pac');
            assert(fs.existsSync(writtenPath), 'Compiled PAC file must exist in pacDir');
            console.log('✓ Deterministic PAC compilation and escaping verified');
        }

        // 5. Partition inheritance, overrides, mock setProxy / resolveProxy, and WebRTC tightening
        {
            const proxyCalls = [];
            const webrtcCalls = [];
            const makeMockSession = (resolvedValue = 'DIRECT') => ({
                async setProxy(cfg) {
                    proxyCalls.push(cfg);
                },
                async resolveProxy() {
                    return resolvedValue;
                },
                setWebRTCIPHandlingPolicy(policy) {
                    webrtcCalls.push(policy);
                }
            });

            const settings = {
                default: {
                    mode: 'direct',
                    proxy_rules: '',
                    proxy_bypass_rules: '<local>',
                    pac_url: '',
                    pac_rules: []
                },
                partitions: {
                    'persist:ws-inherit': {
                        mode: 'inherit',
                        proxy_rules: '',
                        proxy_bypass_rules: '<local>',
                        pac_url: '',
                        pac_rules: []
                    },
                    MisePrivateProfile: {
                        mode: 'fixed_servers',
                        proxy_rules: 'socks5://127.0.0.1:9050',
                        proxy_bypass_rules: '<local>',
                        pac_url: '',
                        pac_rules: []
                    }
                }
            };

            const inheritSess = makeMockSession('DIRECT');
            const privSess = makeMockSession('SOCKS5 127.0.0.1:9050');

            await proxyManager.applyProxyToSession(inheritSess, settings, 'default_public_interface_only', {
                partitionName: 'persist:ws-inherit',
                pacDir
            });
            await proxyManager.applyProxyToSession(privSess, settings, 'default_public_interface_only', {
                partitionName: 'MisePrivateProfile',
                pacDir
            });

            assert.deepEqual(proxyCalls[0], { mode: 'direct' }, 'Inherited partition must fall back to default mode');
            assert.deepEqual(proxyCalls[1], {
                mode: 'fixed_servers',
                proxyRules: 'socks5://127.0.0.1:9050',
                proxyBypassRules: '<local>'
            });
            assert.equal(webrtcCalls[0], 'default_public_interface_only', 'Unproxied session keeps baseline WebRTC policy');
            assert.equal(webrtcCalls[1], 'disable_non_proxied_udp', 'Proxied session tightens WebRTC policy to disable_non_proxied_udp');
            assert.equal(proxyManager.isSessionProxied(inheritSess), false);
            assert.equal(proxyManager.isSessionProxied(privSess), true);

            // Hot-reload back to direct restores baseline WebRTC policy
            const switchedBack = {
                default: { mode: 'direct', proxy_rules: '', proxy_bypass_rules: '<local>', pac_url: '', pac_rules: [] },
                partitions: {}
            };
            await proxyManager.applyProxyToAllSessions([inheritSess, privSess], switchedBack, 'default_public_interface_only', { pacDir });
            assert.equal(webrtcCalls[webrtcCalls.length - 1], 'default_public_interface_only', 'Switching back to direct restores baseline WebRTC policy');
            assert.equal(proxyManager.isSessionProxied(privSess), false);

            // resolveProxyForUrl validation
            const badResolve = await proxyManager.resolveProxyForUrl(privSess, 'file:///etc/passwd');
            assert.equal(badResolve.ok, false, 'resolveProxyForUrl must reject non-HTTP(S) URLs');
            const okResolve = await proxyManager.resolveProxyForUrl(privSess, 'https://check.torproject.org');
            assert.equal(okResolve.ok, true);
            assert.equal(okResolve.result, 'SOCKS5 127.0.0.1:9050');

            console.log('✓ Partition inheritance, hot-reload, resolveProxy, and WebRTC tightening verified');
        }

        // 6. config.js patch validation and preferencesLock integration
        {
            const patchRes = config.validateConfigPatch({
                proxy_settings: {
                    default: { mode: 'fixed_servers', proxy_rules: 'socks5://127.0.0.1:9050' },
                    partitions: {}
                }
            }, { ignorePolicy: true });
            assert(patchRes.clean.proxy_settings, 'Valid proxy_settings patch must be accepted');

            const badPatchRes = config.validateConfigPatch({
                proxy_settings: {
                    default: { mode: 'fixed_servers', proxy_rules: 'http://user:pass@127.0.0.1:8080' },
                    partitions: {}
                }
            }, { ignorePolicy: true });
            assert(badPatchRes.rejected.includes('proxy_settings'), 'Invalid proxy_settings patch must be rejected');

            assert.equal(
                preferencesLock.PRIVACY_LOCKED_KEYS.has('proxy_settings'),
                true,
                'proxy_settings must be covered by Preferences Privacy Lock'
            );
            console.log('✓ config.js patch validation and preferencesLock coverage verified');
        }

        console.log('All Mise per-partition Proxy and PAC routing regression tests passed successfully!');
    } finally {
        fs.rmSync(tmpHome, { recursive: true, force: true });
    }
})();
