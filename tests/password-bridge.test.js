// tests/password-bridge.test.js
// Verification for External Password Manager Bridge config, origin validation, IPC guard, and UI wiring

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise Password Bridge core regression tests...');

const rootDir = path.resolve(__dirname, '..');

async function run() {
    // 1. Config defaults and validation
    {
        const {
            DEFAULT_CONFIG,
            VALID_PASSWORD_BRIDGE_PROVIDERS,
            validateConfigPatch
        } = require('../main/config');

        assert.equal(DEFAULT_CONFIG.password_bridge_enabled, false);
        assert.equal(DEFAULT_CONFIG.password_bridge_provider, 'bitwarden');
        assert.equal(DEFAULT_CONFIG.password_bridge_custom_command, '');
        assert.deepEqual([...VALID_PASSWORD_BRIDGE_PROVIDERS], ['bitwarden', 'keepassxc', 'custom']);

        const validPatch = validateConfigPatch({
            password_bridge_enabled: true,
            password_bridge_provider: 'keepassxc',
            password_bridge_custom_command: 'op item get {host} --format json'
        }, { ignorePolicy: true });
        assert.equal(validPatch.clean.password_bridge_enabled, true);
        assert.equal(validPatch.clean.password_bridge_provider, 'keepassxc');
        assert.equal(validPatch.clean.password_bridge_custom_command, 'op item get {host} --format json');
        assert.equal(validPatch.rejected.length, 0);

        const invalidPatch = validateConfigPatch({
            password_bridge_enabled: 'yes',
            password_bridge_provider: 'chrome-vault',
            password_bridge_custom_command: 'bad\ncommand'
        }, { ignorePolicy: true });
        assert(invalidPatch.rejected.includes('password_bridge_enabled'));
        assert(invalidPatch.rejected.includes('password_bridge_provider'));
        assert(invalidPatch.rejected.includes('password_bridge_custom_command'));

        console.log('✓ Config defaults and validation verified');
    }

    // 2. Origin validation and host matching
    {
        const { validateLookupOrigin, entryMatchesHost } = require('../main/passwordBridge/originUtils');

        const okHttps = validateLookupOrigin('https://github.com/login');
        assert.equal(okHttps.ok, true);
        assert.equal(okHttps.origin, 'https://github.com');
        assert.equal(okHttps.hostname, 'github.com');

        const okLocal = validateLookupOrigin('http://localhost:3000/signin');
        assert.equal(okLocal.ok, true);
        assert.equal(okLocal.origin, 'http://localhost:3000');

        assert.equal(validateLookupOrigin('http://example.com/login').ok, false);
        assert.equal(validateLookupOrigin('file:///etc/passwd').ok, false);
        assert.equal(validateLookupOrigin('mise://app/index.html').ok, false);
        assert.equal(validateLookupOrigin('javascript:alert(1)').ok, false);
        assert.equal(validateLookupOrigin('not-a-url').ok, false);

        assert.equal(entryMatchesHost('https://github.com', 'github.com'), true);
        assert.equal(entryMatchesHost('github.com', 'gist.github.com'), true);
        assert.equal(entryMatchesHost('evilgithub.com', 'github.com'), false);
        assert.equal(entryMatchesHost('com', 'github.com'), false);

        console.log('✓ Origin validation and host matching verified');
    }

    // 3. Disabled bridge blocks all lookups
    {
        const { lookupCredentials } = require('../main/passwordBridge');
        const res = await lookupCredentials('https://github.com/login', {
            password_bridge_enabled: false,
            password_bridge_provider: 'bitwarden'
        });
        assert.equal(res.ok, false);
        assert.deepEqual(res.entries, []);
        assert(res.error.includes('disabled'));

        console.log('✓ Disabled bridge guard verified');
    }

    // 4. IPC guard allowlist boundaries
    {
        const { GUEST_CHANNELS } = require('../main/ipcGuard');
        assert(GUEST_CHANNELS.includes('sponsorblock:get-segments'), 'GUEST_CHANNELS must include sponsorblock:get-segments');
        assert(!GUEST_CHANNELS.includes('password-bridge:status'), 'password-bridge:status must remain host-only');
        assert(!GUEST_CHANNELS.includes('password-bridge:lookup'), 'password-bridge:lookup must remain host-only');
        assert(!GUEST_CHANNELS.includes('password-bridge:test-connection'), 'password-bridge:test-connection must remain host-only');

        console.log('✓ IPC guard host/guest channel boundaries verified');
    }

    // 5. Keybinds, Command Palette, Preferences UI, and Guest Preload wiring
    {
        const keybinds = require('../keybinds');
        assert.equal(keybinds.DEFAULT_KEYBINDS['autofill-credentials'], 'Ctrl+Shift+L');
        assert(keybinds.ACTION_METADATA['autofill-credentials']);

        const toolsCmds = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'commands', 'toolsCommands.js'), 'utf8');
        const prefsHtml = fs.readFileSync(path.join(rootDir, 'templates', 'preferences.html'), 'utf8');
        const prefsJs = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'passwordBridgePrefs.js'), 'utf8');
        const guestPreload = fs.readFileSync(path.join(rootDir, 'webview-preload.js'), 'utf8');

        assert(toolsCmds.includes("id: 'autofill-credentials'"));
        assert(prefsHtml.includes('id="setting-password-bridge-enabled"'));
        assert(prefsHtml.includes('id="setting-password-bridge-provider"'));
        assert(prefsHtml.includes('id="setting-password-bridge-test-btn"'));
        assert(prefsJs.includes('passwordBridgeTestConnection'));
        assert(guestPreload.includes("mise:autofill-credentials"));
        assert(guestPreload.includes('window.location.origin !== payload.expectedOrigin'));

        console.log('✓ Keybinds, Command Palette, Preferences UI, and guest autofill wiring verified');
    }
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
