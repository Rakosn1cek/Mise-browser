// tests/system-policy.test.js
// Automated unit tests for Layer 1 root-owned system policy (/etc/mise-browser/policies.json)

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-sys-policy-test-'));

const origLoad = Module._load;
Module._load = function (request) {
    if (request === 'electron') {
        return {
            app: {
                getPath: () => tmpDir,
                relaunch: () => {},
                quit: () => {}
            },
            ipcMain: {
                handle: () => {},
                on: () => {}
            },
            dialog: {
                showMessageBox: async () => ({ response: 0 })
            },
            session: {
                fromPartition: () => ({})
            },
            webContents: {
                fromId: () => null
            }
        };
    }
    return origLoad.apply(this, arguments);
};

const policy = require('../main/policy.js');
const config = require('../main/config.js');
const preferencesLock = require('../main/preferencesLock.js');
const { registerSecurityIpc } = require('../main/systemIpc/securityIpc.js');

async function runTests() {
    // 1. Silent fallback when policy file is absent
    {
        const missingPath = path.join(tmpDir, 'nonexistent-policies.json');
        const res = policy.loadSystemPolicy(missingPath, { validatePatch: config.validateConfigPatch });
        assert.equal(res.loaded, false);
        assert.deepEqual(res.policies, {});
        assert.deepEqual(res.managedKeys, []);
        assert.equal(res.error, undefined);
        console.log('✓ Silent fallback when policy file is absent verified');
    }

    // 2. Fail-safe rejection of world-writable, symlink, directory, and malformed JSON files
    {
        const worldWritablePath = path.join(tmpDir, 'world-writable.json');
        fs.writeFileSync(worldWritablePath, JSON.stringify({ webrtc_policy: 'disabled' }), 'utf8');
        fs.chmodSync(worldWritablePath, 0o666);
        const wwRes = policy.loadSystemPolicy(worldWritablePath, { validatePatch: config.validateConfigPatch });
        assert.equal(wwRes.loaded, false);
        assert.equal(wwRes.error, 'world_writable');
        assert.deepEqual(wwRes.policies, {});

        const dirPath = path.join(tmpDir, 'policy-dir');
        fs.mkdirSync(dirPath);
        const dirRes = policy.loadSystemPolicy(dirPath, { validatePatch: config.validateConfigPatch });
        assert.equal(dirRes.loaded, false);
        assert.equal(dirRes.error, 'not_regular_file');

        const targetFile = path.join(tmpDir, 'real-policy.json');
        fs.writeFileSync(targetFile, JSON.stringify({ keep_history: false }), { mode: 0o644 });
        const linkPath = path.join(tmpDir, 'symlink-policy.json');
        fs.symlinkSync(targetFile, linkPath);
        const linkRes = policy.loadSystemPolicy(linkPath, { validatePatch: config.validateConfigPatch });
        assert.equal(linkRes.loaded, false);
        assert.equal(linkRes.error, 'not_regular_file');

        const badJsonPath = path.join(tmpDir, 'bad.json');
        fs.writeFileSync(badJsonPath, '{broken json', { mode: 0o644 });
        const badJsonRes = policy.loadSystemPolicy(badJsonPath, { validatePatch: config.validateConfigPatch });
        assert.equal(badJsonRes.loaded, false);
        assert.equal(badJsonRes.error, 'invalid_json');

        const arrayJsonPath = path.join(tmpDir, 'array.json');
        fs.writeFileSync(arrayJsonPath, JSON.stringify(['keep_history']), { mode: 0o644 });
        const arrayRes = policy.loadSystemPolicy(arrayJsonPath, { validatePatch: config.validateConfigPatch });
        assert.equal(arrayRes.loaded, false);
        assert.equal(arrayRes.error, 'invalid_root');

        console.log('✓ Fail-safe rejection of world-writable, non-regular, and malformed files verified');
    }

    // 3. Valid policy loading, allowlist filtering, and precedence over user config & defaults
    {
        const policyPath = path.join(tmpDir, 'policies.json');
        fs.writeFileSync(policyPath, JSON.stringify({
            webrtc_policy: 'disabled',
            doh_provider: 'quad9',
            blocked_domains: ['social.example'],
            keep_history: false,
            theme: 'light', // not in POLICY_ALLOWLIST
            external_notes_command: 'rm -rf /' // not in POLICY_ALLOWLIST
        }), { mode: 0o644 });

        policy.setPolicyPathForTesting(policyPath);
        config.resetConfigCacheForTesting();

        const userCfgDir = path.join(tmpDir, 'user-cfg');
        const userCfgPath = path.join(userCfgDir, 'config.json');
        fs.mkdirSync(userCfgDir, { recursive: true });
        config.writeConfigFile({
            webrtc_policy: 'default',
            doh_provider: 'off',
            blocked_domains: [],
            keep_history: true,
            theme: 'light'
        }, userCfgPath);

        const loaded = config.loadBrowserConfig(userCfgDir, userCfgPath);
        assert.equal(loaded.webrtc_policy, 'disabled');
        assert.equal(loaded.doh_provider, 'quad9');
        assert.deepEqual(loaded.blocked_domains, ['social.example']);
        assert.equal(loaded.keep_history, false);
        // Non-allowlisted keys remain user-controlled
        assert.equal(loaded.theme, 'light');
        assert.equal(loaded.external_notes_command, '');

        const managedKeys = config.getManagedConfigKeys();
        assert.deepEqual(managedKeys, ['blocked_domains', 'doh_provider', 'keep_history', 'webrtc_policy']);
        console.log('✓ Allowlist filtering and precedence (System Policy > User Config > DEFAULT_CONFIG) verified');
    }

    // 4. IPC write rejection/stripping for managed keys & managedKeys metadata
    {
        const handlers = new Map();
        const mockIpcMain = {
            handle: (ch, fn) => handlers.set(ch, fn),
            on: () => {}
        };

        config.registerConfigIpc(mockIpcMain);
        registerSecurityIpc(mockIpcMain);

        const statusRes = await handlers.get('get-system-policy-status')();
        assert.equal(statusRes.loaded, true);
        assert.deepEqual(statusRes.managedKeys, ['blocked_domains', 'doh_provider', 'keep_history', 'webrtc_policy']);

        const patchCheck = config.validateConfigPatch({
            webrtc_policy: 'default',
            theme: 'light'
        });
        assert.deepEqual(patchCheck.clean, { theme: 'light' });
        assert.ok(patchCheck.managedRejected.includes('webrtc_policy'));

        // Pure managed-key update is rejected
        const rejectedUpdate = await handlers.get('update-browser-settings')({}, { webrtc_policy: 'default' });
        assert.equal(rejectedUpdate, false);

        // Mixed update strips managed keys but applies unlocked non-managed keys
        const mixedUpdate = await handlers.get('update-browser-settings')({}, {
            webrtc_policy: 'default',
            smooth_scrolling: true
        });
        assert.equal(mixedUpdate, true);
        const afterCfg = await handlers.get('get-browser-settings')();
        assert.equal(afterCfg.webrtc_policy, 'disabled');
        assert.equal(afterCfg.smooth_scrolling, true);

        // Blocked domains IPC refuses mutation when managed by system policy
        const addBlockedRes = await handlers.get('add-blocked-domain')({}, 'another.example');
        assert.equal(addBlockedRes.success, false);
        assert.match(addBlockedRes.error, /system policy/i);

        console.log('✓ IPC write rejection/stripping and managedKeys metadata verified');
    }
}

console.log('Running Mise system policy unit tests...');
runTests().then(() => {
    console.log('All Mise system policy unit tests passed.');
}).finally(() => {
    policy.setPolicyPathForTesting(null);
    preferencesLock.setLockPathForTesting(null);
    config.resetConfigCacheForTesting();
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
