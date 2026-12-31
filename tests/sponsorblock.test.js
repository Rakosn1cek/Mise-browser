// tests/sponsorblock.test.js
// Verification for opt-in SponsorBlock hash-prefix lookup, config validation, and UI wiring

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise SponsorBlock regression tests...');

const rootDir = path.resolve(__dirname, '..');

async function run() {
    // 1. Config defaults and validation
    {
        const {
            DEFAULT_CONFIG,
            VALID_SPONSORBLOCK_CATEGORIES,
            DEFAULT_SPONSORBLOCK_CATEGORIES,
            validateConfigPatch
        } = require('../main/config');

        assert.equal(DEFAULT_CONFIG.sponsorblock_enabled, false, 'sponsorblock_enabled must default to false');
        assert.deepEqual(DEFAULT_CONFIG.sponsorblock_categories, [...DEFAULT_SPONSORBLOCK_CATEGORIES]);
        assert(VALID_SPONSORBLOCK_CATEGORIES.includes('sponsor'));
        assert(VALID_SPONSORBLOCK_CATEGORIES.includes('music_offtopic'));

        const validPatch = validateConfigPatch({
            sponsorblock_enabled: true,
            sponsorblock_categories: ['sponsor', 'intro', 'sponsor']
        }, { ignorePolicy: true });
        assert.equal(validPatch.clean.sponsorblock_enabled, true);
        assert.deepEqual(validPatch.clean.sponsorblock_categories, ['sponsor', 'intro']);
        assert.equal(validPatch.rejected.length, 0);

        const invalidPatch = validateConfigPatch({
            sponsorblock_enabled: 'yes',
            sponsorblock_categories: ['sponsor', 'not_a_real_category']
        }, { ignorePolicy: true });
        assert(invalidPatch.rejected.includes('sponsorblock_enabled'));
        assert(invalidPatch.rejected.includes('sponsorblock_categories'));

        console.log('✓ Config schema defaults and validation verified');
    }

    // 2. Hash-prefix computation, exact videoID filtering, caching, and 404/empty handling
    {
        const {
            computeVideoIdHashPrefix,
            fetchSponsorSegments,
            clearSponsorBlockCache
        } = require('../main/security/sponsorBlock');

        const sampleId = 'dQw4w9WgXcQ';
        const expectedPrefix = crypto.createHash('sha256').update(sampleId).digest('hex').slice(0, 4);
        assert.equal(computeVideoIdHashPrefix(sampleId), expectedPrefix);
        assert.equal(computeVideoIdHashPrefix('invalid'), '');
        assert.equal(computeVideoIdHashPrefix('../../etc'), '');

        clearSponsorBlockCache();

        let fetchCalls = 0;
        let requestedUrl = '';
        const mockFetch = async (url, init) => {
            fetchCalls++;
            requestedUrl = url;
            assert.equal(init.redirect, 'error');
            return {
                ok: true,
                status: 200,
                json: async () => ([
                    {
                        videoID: 'otherVideo1',
                        segments: [{ UUID: 'u-other', category: 'sponsor', segment: [1, 5] }]
                    },
                    {
                        videoID: sampleId,
                        segments: [
                            { UUID: 'u-2', category: 'selfpromo', segment: [40, 55] },
                            { UUID: 'u-1', category: 'sponsor', segment: [10, 25] },
                            { UUID: 'u-bad', category: 'outro', segment: [60, 70] }
                        ]
                    }
                ])
            };
        };

        const segments = await fetchSponsorSegments(sampleId, ['sponsor', 'selfpromo'], { fetchImpl: mockFetch });
        assert.equal(fetchCalls, 1);
        assert(requestedUrl.startsWith(`https://sponsor.ajay.app/api/skipSegments/${expectedPrefix}?`));
        assert(!requestedUrl.includes(sampleId), 'Plaintext video ID must never be sent in the request URL');
        assert.deepEqual(segments, [
            { uuid: 'u-1', category: 'sponsor', start: 10, end: 25 },
            { uuid: 'u-2', category: 'selfpromo', start: 40, end: 55 }
        ]);

        // Second call must hit LRU cache with 0 network requests
        const cachedSegments = await fetchSponsorSegments(sampleId, ['selfpromo', 'sponsor'], { fetchImpl: mockFetch });
        assert.equal(fetchCalls, 1, 'Cached lookup must not make another fetch');
        assert.deepEqual(cachedSegments, segments);

        // Empty categories must make 0 network requests
        const emptyCats = await fetchSponsorSegments(sampleId, [], { fetchImpl: mockFetch });
        assert.equal(fetchCalls, 1);
        assert.deepEqual(emptyCats, []);

        // 404 response must resolve to [] cleanly and cache
        clearSponsorBlockCache();
        let notFoundCalls = 0;
        const mock404 = async () => {
            notFoundCalls++;
            return { ok: false, status: 404 };
        };
        assert.deepEqual(await fetchSponsorSegments('aaaaaaaaaaa', ['sponsor'], { fetchImpl: mock404 }), []);
        assert.deepEqual(await fetchSponsorSegments('aaaaaaaaaaa', ['sponsor'], { fetchImpl: mock404 }), []);
        assert.equal(notFoundCalls, 1);

        console.log('✓ Hash-prefix lookup, exact-ID filtering, caching, and 404 handling verified');
    }

    // 3. Preferences & preload wiring
    {
        const prefsHtml = fs.readFileSync(path.join(rootDir, 'templates', 'preferences.html'), 'utf8');
        const prefsJs = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'passwordBridgePrefs.js'), 'utf8');
        const preloadJs = fs.readFileSync(path.join(rootDir, 'webview-preload.js'), 'utf8');

        assert(prefsHtml.includes('id="setting-sponsorblock-enabled"'));
        assert(prefsHtml.includes('class="sponsorblock-category-cb"'));
        assert(prefsJs.includes('setting-sponsorblock-enabled'));
        assert(prefsJs.includes('sponsorblock_categories'));
        assert(preloadJs.includes("sponsorblock:get-segments"));
        assert(preloadJs.includes('guestBootstrap.sponsorBlockEnabled === true'));

        console.log('✓ Preferences UI and guest preload wiring verified');
    }
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
