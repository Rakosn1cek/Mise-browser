// tests/youtube-ad-mitigation.test.js
// Verification for opt-in YouTube ad guard host matching, JSON pruning, fetch wrapping, and config validation

const assert = require('node:assert/strict');
const vm = require('node:vm');

const {
    YOUTUBE_AD_KEYS,
    isYouTubeHost,
    stripYouTubeAdFields,
    buildYouTubeAdGuardScript
} = require('../main/security/youtubeAdGuard');
const { DEFAULT_CONFIG, validateConfigPatch } = require('../main/config');

console.log('Running Mise YouTube ad mitigation tests...');

// 1. Host matching
{
    assert.equal(isYouTubeHost('youtube.com'), true);
    assert.equal(isYouTubeHost('www.youtube.com'), true);
    assert.equal(isYouTubeHost('m.youtube.com'), true);
    assert.equal(isYouTubeHost('music.youtube.com'), true);
    assert.equal(isYouTubeHost('WWW.YOUTUBE.COM.'), true);

    assert.equal(isYouTubeHost('accounts.google.com'), false);
    assert.equal(isYouTubeHost('studio.youtube.com'), false);
    assert.equal(isYouTubeHost('notyoutube.com'), false);
    assert.equal(isYouTubeHost('youtube.com.evil.test'), false);
    assert.equal(isYouTubeHost(''), false);
    assert.equal(isYouTubeHost(null), false);
    console.log('✓ YouTube host matching verified');
}

// 2. stripYouTubeAdFields pruning & fail-open guards
{
    const payload = {
        adPlacements: [{ id: 'ad1' }],
        playerAds: [{ id: 'ad2' }],
        adSlots: [{ id: 'ad3' }],
        adBreakParams: 'xyz',
        adBreakHeartbeatParams: 'hb',
        streamingData: { formats: ['1080p'] },
        playabilityStatus: { status: 'OK' },
        playbackTracking: { videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback' } },
        videoDetails: { videoId: 'dQw4w9WgXcQ' },
        playerResponse: {
            adPlacements: [{ id: 'nested-ad' }],
            adSlots: [{ id: 'nested-slot' }],
            videoDetails: { title: 'Test Video' }
        }
    };

    const pruned = stripYouTubeAdFields(payload);
    for (const key of YOUTUBE_AD_KEYS) {
        assert.equal(Object.hasOwn(pruned, key), false, `Top-level ${key} must be stripped`);
        assert.equal(Object.hasOwn(pruned.playerResponse, key), false, `Nested ${key} must be stripped`);
    }
    assert.deepEqual(pruned.streamingData, { formats: ['1080p'] });
    assert.deepEqual(pruned.playabilityStatus, { status: 'OK' });
    assert.deepEqual(pruned.videoDetails, { videoId: 'dQw4w9WgXcQ' });
    assert.deepEqual(pruned.playerResponse.videoDetails, { title: 'Test Video' });

    // Small array payload (/youtubei/v1/get_watch)
    const watchArr = [
        { playerResponse: { adPlacements: ['a'], adSlots: ['b'], streamingData: { ok: true } } },
        { response: { title: 'x' } }
    ];
    stripYouTubeAdFields(watchArr);
    assert.equal(Object.hasOwn(watchArr[0].playerResponse, 'adPlacements'), false);
    assert.equal(Object.hasOwn(watchArr[0].playerResponse, 'adSlots'), false);
    assert.deepEqual(watchArr[0].playerResponse.streamingData, { ok: true });
    assert.deepEqual(watchArr[1].response, { title: 'x' });

    // Fail-open on primitives, null, and arrays
    assert.equal(stripYouTubeAdFields(null), null);
    assert.equal(stripYouTubeAdFields('raw'), 'raw');
    const arr = [1, 2, 3];
    assert.equal(stripYouTubeAdFields(arr), arr);
    console.log('✓ stripYouTubeAdFields pruning and fail-open guards verified');
}

// 3. Main-world guard script hooks in isolated vm.Context
(async () => {
    const scriptSource = buildYouTubeAdGuardScript();
    assert.equal(typeof scriptSource, 'string');
    assert(scriptSource.length > 200);

    class MockHeaders {
        constructor(init = {}) {
            this.map = new Map(Object.entries(init).map(([k, v]) => [k.toLowerCase(), v]));
        }
        delete(k) { this.map.delete(String(k).toLowerCase()); }
        has(k) { return this.map.has(String(k).toLowerCase()); }
        get(k) { return this.map.get(String(k).toLowerCase()); }
    }

    class MockResponse {
        constructor(body, init = {}) {
            this._body = body;
            this.status = init.status || 200;
            this.statusText = init.statusText || 'OK';
            this.ok = this.status >= 200 && this.status < 300;
            this.url = init.url || '';
            this.type = init.type || 'basic';
            this.redirected = Boolean(init.redirected);
            this.headers = init.headers instanceof MockHeaders ? init.headers : new MockHeaders(init.headers || {});
        }
        clone() {
            return new MockResponse(this._body, {
                status: this.status,
                statusText: this.statusText,
                url: this.url,
                type: this.type,
                redirected: this.redirected,
                headers: this.headers
            });
        }
        async json() {
            return JSON.parse(this._body);
        }
    }

    const sandbox = {
        window: null,
        JSON: { parse: JSON.parse, stringify: JSON.stringify },
        Headers: MockHeaders,
        Response: MockResponse,
        setInterval: () => 1,
        clearInterval: () => {},
        document: {
            addEventListener: () => {},
            getElementById: () => null,
            head: null
        },
        addEventListener: () => {}
    };
    sandbox.window = sandbox;

    sandbox.fetch = async function(url) {
        'use strict';
        assert.ok(this && this.__miseYtAdGuardInstalled === true, 'window.fetch must always be invoked with window as this');
        if (url.includes('/youtubei/v1/player?multipart=1')) {
            const multipartRes = new MockResponse('multipart-body', {
                url,
                headers: { 'content-type': 'multipart/mixed; boundary=foo' }
            });
            multipartRes.clone = () => {
                throw new Error('Non-JSON response must not be cloned');
            };
            return multipartRes;
        }
        if (url.includes('/youtubei/v1/get_watch')) {
            return new MockResponse(JSON.stringify([
                { playerResponse: { adPlacements: ['midroll'], playerAds: ['p'], streamingData: { ok: true } } }
            ]), {
                url,
                headers: { 'content-type': 'application/json' }
            });
        }
        if (url.includes('/youtubei/v1/player')) {
            return new MockResponse(JSON.stringify({
                adPlacements: ['midroll'],
                adSlots: ['slot'],
                streamingData: { expiresInSeconds: '21540' }
            }), {
                url,
                headers: { 'content-type': 'application/json', 'content-length': '999', 'content-encoding': 'gzip' }
            });
        }
        return new MockResponse(JSON.stringify({ adPlacements: ['keep-me-for-other-endpoints'] }), { url });
    };

    const ctx = vm.createContext(sandbox);
    vm.runInContext(scriptSource, ctx);
    // Idempotency check
    vm.runInContext(scriptSource, ctx);
    assert.equal(sandbox.__miseYtAdGuardInstalled, true);

    // ytInitialPlayerResponse setter hook
    sandbox.ytInitialPlayerResponse = {
        adPlacements: [{ a: 1 }],
        playerAds: [{ b: 2 }],
        videoDetails: { videoId: 'abc' }
    };
    assert.equal(Object.hasOwn(sandbox.ytInitialPlayerResponse, 'adPlacements'), false);
    assert.equal(Object.hasOwn(sandbox.ytInitialPlayerResponse, 'playerAds'), false);
    assert.deepEqual(sandbox.ytInitialPlayerResponse.videoDetails, { videoId: 'abc' });

    // JSON.parse hook (object and /youtubei/v1/get_watch array)
    const parsed = sandbox.JSON.parse('{"adSlots":[1],"adBreakParams":"p","streamingData":{"ok":true}}');
    assert.equal(Object.hasOwn(parsed, 'adSlots'), false);
    assert.equal(Object.hasOwn(parsed, 'adBreakParams'), false);
    assert.deepEqual(parsed.streamingData, { ok: true });

    const parsedWatchArr = sandbox.JSON.parse('[{"playerResponse":{"adPlacements":[1],"videoDetails":{"id":"1"}}}]');
    assert.equal(Object.hasOwn(parsedWatchArr[0].playerResponse, 'adPlacements'), false);
    assert.deepEqual(parsedWatchArr[0].playerResponse.videoDetails, { id: '1' });

    // Detached strict-mode fetch hook on /youtubei/v1/player
    const detachedFetch = sandbox.fetch;
    const playerRes = await detachedFetch('https://www.youtube.com/youtubei/v1/player?key=abc');
    const playerData = await playerRes.json();
    assert.equal(Object.hasOwn(playerData, 'adPlacements'), false);
    assert.equal(Object.hasOwn(playerData, 'adSlots'), false);
    assert.deepEqual(playerData.streamingData, { expiresInSeconds: '21540' });
    assert.equal(playerRes.url, 'https://www.youtube.com/youtubei/v1/player?key=abc');
    assert.equal(playerRes.headers.has('content-length'), false);
    assert.equal(playerRes.headers.has('content-encoding'), false);

    // Detached fetch hook on /youtubei/v1/get_watch
    const getWatchRes = await detachedFetch('https://www.youtube.com/youtubei/v1/get_watch?prettyPrint=false');
    const getWatchData = await getWatchRes.json();
    assert.equal(Object.hasOwn(getWatchData[0].playerResponse, 'adPlacements'), false);
    assert.equal(Object.hasOwn(getWatchData[0].playerResponse, 'playerAds'), false);
    assert.deepEqual(getWatchData[0].playerResponse.streamingData, { ok: true });

    // Non-JSON /youtubei/v1/player response must pass through untouched
    const multipartRes = await detachedFetch('https://www.youtube.com/youtubei/v1/player?multipart=1');
    assert.equal(multipartRes.headers.get('content-type'), 'multipart/mixed; boundary=foo');

    // Unrelated fetch endpoint left untouched
    const otherRes = await sandbox.fetch('https://www.youtube.com/api/other');
    const otherData = await otherRes.json();
    assert.deepEqual(otherData.adPlacements, ['keep-me-for-other-endpoints']);

    console.log('✓ Main-world YouTube ad guard hooks and idempotency verified');
})().then(() => {
    // 4. Config defaults & validation
    assert.equal(DEFAULT_CONFIG.youtube_ad_mitigation, false, 'youtube_ad_mitigation must default to false (opt-in)');
    const valid = validateConfigPatch({ youtube_ad_mitigation: true });
    assert.equal(valid.clean.youtube_ad_mitigation, true);
    assert.equal(valid.rejected.length, 0);

    const invalid = validateConfigPatch({ youtube_ad_mitigation: 'yes' });
    assert(invalid.rejected.includes('youtube_ad_mitigation'));
    console.log('✓ Config default and validation verified');
}).catch(err => {
    console.error(err);
    process.exitCode = 1;
});
