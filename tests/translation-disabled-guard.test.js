// tests/translation-disabled-guard.test.js
// Verification for disabled-by-default security guard, schema validation, and IPC isolation

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../main/config');
const translation = require('../main/translation');
const { GUEST_CHANNELS } = require('../main/ipcGuard');

console.log('Running Mise translation disabled-by-default security guard tests...');

(async () => {
    // 1. Default configuration must disable translation out of the box
    {
        assert.strictEqual(config.DEFAULT_CONFIG.translation_enabled, false, 'translation_enabled must default to false');
        assert.strictEqual(config.DEFAULT_CONFIG.translation_provider, 'libretranslate', 'translation_provider must default to libretranslate');
        assert.strictEqual(config.DEFAULT_CONFIG.translation_endpoint, 'http://localhost:5000', 'translation_endpoint must default to localhost:5000');
        assert.strictEqual(config.DEFAULT_CONFIG.translation_target_language, 'en', 'translation_target_language must default to en');
        assert.strictEqual(config.DEFAULT_CONFIG.translation_warning_acknowledged, false, 'translation_warning_acknowledged must default to false');
        console.log('✓ Default translation configuration verified');
    }

    // 2. Endpoint and config patch validation
    {
        for (const provider of ['libretranslate', 'custom', 'lingva', 'mozhi', 'google_scrubbed']) {
            const pRes = config.validateConfigPatch({ translation_provider: provider });
            assert.strictEqual(pRes.rejected.length, 0, `Provider "${provider}" must be accepted`);
        }

        const validPatch = config.validateConfigPatch({
            translation_enabled: true,
            translation_provider: 'lingva',
            translation_endpoint: 'https://translate.example.org/',
            translation_target_language: 'cs',
            translation_api_key: 'secret-key',
            translation_warning_acknowledged: true
        });
        assert.strictEqual(validPatch.rejected.length, 0, 'Valid translation patch keys must not be rejected');
        assert.strictEqual(validPatch.clean.translation_endpoint, 'https://translate.example.org', 'Trailing slashes must be trimmed');

        const invalidPatch = config.validateConfigPatch({
            translation_enabled: 'yes',
            translation_provider: 'google-script',
            translation_endpoint: 'javascript:alert(1)',
            translation_target_language: 'INVALID_LANG_123456'
        });
        assert.strictEqual(invalidPatch.rejected.length, 4, 'Invalid translation settings must be rejected');

        const rejectedSchemes = [
            'file:///etc/passwd',
            'data:text/plain,hello',
            'ftp://example.com',
            'https://user:pass@example.com',
            'not-a-url'
        ];
        for (const bad of rejectedSchemes) {
            assert.strictEqual(config.validateTranslationEndpoint(bad), null, `Endpoint "${bad}" must be rejected`);
        }
        assert.strictEqual(config.validateTranslationEndpoint(''), '', 'Empty endpoint must be allowed for clearing');
        console.log('✓ Config patch and endpoint URL validation verified');
    }

    // 3. translateText must block requests immediately when disabled
    {
        let fetchCalls = 0;
        const spyFetch = async () => {
            fetchCalls += 1;
            throw new Error('Network call must not happen when disabled');
        };
        const res = await translation.translateText('Hola mundo', {
            config: { ...config.DEFAULT_CONFIG, translation_enabled: false },
            fetchFn: spyFetch
        });
        assert.strictEqual(res.ok, false, 'Disabled translation must return ok: false');
        assert.strictEqual(res.disabled, true, 'Disabled translation must return disabled: true');
        const googleDisabled = await translation.translateText('Hola mundo', {
            config: { ...config.DEFAULT_CONFIG, translation_enabled: false, translation_provider: 'google_scrubbed' },
            fetchFn: spyFetch
        });
        assert.strictEqual(googleDisabled.ok, false, 'Disabled google_scrubbed must return ok: false');
        assert.strictEqual(googleDisabled.disabled, true, 'Disabled google_scrubbed must return disabled: true');
        assert.strictEqual(fetchCalls, 0, 'Zero network requests may be dispatched when disabled');
        console.log('✓ Zero network calls verified when translation_enabled is false');
    }

    // 4. Translation IPC channels must remain host-only (never exposed to guest renderers)
    {
        assert(!GUEST_CHANNELS.includes('mise:translate-text'), 'mise:translate-text must not be in GUEST_CHANNELS');
        assert(!GUEST_CHANNELS.includes('mise:get-translation-config'), 'mise:get-translation-config must not be in GUEST_CHANNELS');
        const systemIpcSrc = fs.readFileSync(path.join(__dirname, '../main/systemIpc/translationIpc.js'), 'utf8');
        assert(systemIpcSrc.includes("'mise:translate-text'"), 'systemIpc must register mise:translate-text');
        assert(systemIpcSrc.includes("'mise:get-translation-config'"), 'systemIpc must register mise:get-translation-config');
        console.log('✓ Host-only IPC channel isolation verified');
    }

    console.log('All translation disabled-by-default security guard tests passed successfully!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
