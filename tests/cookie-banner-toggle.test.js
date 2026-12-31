// tests/cookie-banner-toggle.test.js
// Verification for dedicated Cookie Banner Blocking toggle, schema validation, and recipe resolution

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise Cookie Banner Blocking toggle regression tests...');

const rootDir = path.resolve(__dirname, '..');

// 1. Config schema defaults & validation
{
    const { DEFAULT_FILTER_LISTS, validateFilterLists } = require('../main/config');

    assert.equal(DEFAULT_FILTER_LISTS.cookie_banners, false, 'cookie_banners must default to false (opt-in)');
    assert.equal(validateFilterLists({ cookie_banners: 'yes' }), null, 'Non-boolean string must be rejected');
    assert.equal(validateFilterLists({ cookie_banners: 1 }), null, 'Non-boolean number must be rejected');

    const enabled = validateFilterLists({ cookie_banners: true });
    assert.equal(enabled.cookie_banners, true, 'cookie_banners: true must be preserved');

    const omitted = validateFilterLists({});
    assert.equal(omitted.cookie_banners, false, 'Omitted cookie_banners must default to false');

    console.log('✓ Config schema defaults and validation verified');
}

// 2. Filter list recipe resolution & deduplication
{
    const buildAdblocker = require('../adblocker-build');
    const { resolveListUrls, partitionListUrls, COOKIE_BANNER_LIST_URLS, ANNOYANCE_LIST_URLS } = buildAdblocker;

    assert(Array.isArray(COOKIE_BANNER_LIST_URLS) && COOKIE_BANNER_LIST_URLS.length === 2, 'COOKIE_BANNER_LIST_URLS must contain the 2 cookie notice lists');

    const withCookies = resolveListUrls({ easylist: true, easyprivacy: true, cookie_banners: true });
    for (const url of COOKIE_BANNER_LIST_URLS) {
        assert(withCookies.includes(url), `resolveListUrls must include ${url}`);
    }
    assert(!withCookies.some(u => u.includes('annoyances-others.txt')), 'cookie_banners alone must not enable annoyances-others.txt');

    const partitioned = partitionListUrls({ easylist: true, easyprivacy: true, cookie_banners: true });
    for (const url of COOKIE_BANNER_LIST_URLS) {
        assert(partitioned.optionalUrls.includes(url), `partitionListUrls must place ${url} in optionalUrls`);
    }

    const both = resolveListUrls({ easylist: true, easyprivacy: true, cookie_banners: true, annoyances: true });
    assert.equal(new Set(both).size, both.length, 'Enabling both cookie_banners and annoyances must deduplicate URLs');
    for (const url of ANNOYANCE_LIST_URLS) {
        assert(both.includes(url), `Combined preset must include ${url}`);
    }

    console.log('✓ Filter list recipe resolution and deduplication verified');
}

// 3. Preferences UI wiring
{
    const prefsHtml = fs.readFileSync(path.join(rootDir, 'templates', 'preferences.html'), 'utf8');
    const prefsJs = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'preferences.js'), 'utf8');

    assert(prefsHtml.includes('id="setting-filter-cookie-banners"'), 'preferences.html must include #setting-filter-cookie-banners');
    assert(prefsJs.includes('setting-filter-cookie-banners'), 'preferences.js must bind #setting-filter-cookie-banners');
    assert(prefsJs.includes('cookie_banners'), 'preferences.js must persist cookie_banners in filter_lists');

    console.log('✓ Preferences UI wiring verified');
}
