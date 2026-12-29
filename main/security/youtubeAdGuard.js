// main/security/youtubeAdGuard.js
// Opt-in main-world YouTube player JSON pruner and scoped ad-slot fast-forward guard

const YOUTUBE_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com'
]);

const YOUTUBE_AD_KEYS = Object.freeze([
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakParams',
    'adBreakHeartbeatParams'
]);

let cachedGuardScript = null;

function isYouTubeHost(rawHost) {
    const host = String(rawHost || '').toLowerCase().trim().replace(/\.$/, '');
    return YOUTUBE_HOSTS.has(host);
}

function stripObjectAdFields(target) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) return;
    for (let i = 0; i < YOUTUBE_AD_KEYS.length; i++) {
        const key = YOUTUBE_AD_KEYS[i];
        if (Object.hasOwn(target, key)) delete target[key];
    }
    const nested = target.playerResponse;
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        for (let i = 0; i < YOUTUBE_AD_KEYS.length; i++) {
            const key = YOUTUBE_AD_KEYS[i];
            if (Object.hasOwn(nested, key)) delete nested[key];
        }
    }
}

function stripYouTubeAdFields(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) {
        if (obj.length <= 8) {
            for (let i = 0; i < obj.length; i++) {
                stripObjectAdFields(obj[i]);
            }
        }
        return obj;
    }
    stripObjectAdFields(obj);
    return obj;
}

function buildYouTubeAdGuardScript() {
    if (cachedGuardScript) return cachedGuardScript;

    const adKeysLiteral = JSON.stringify(YOUTUBE_AD_KEYS);
    cachedGuardScript = `(function() {
    if (window.__miseYtAdGuardInstalled) return;
    window.__miseYtAdGuardInstalled = true;

    const AD_KEYS = ${adKeysLiteral};
    const PLAYER_ENDPOINT_RE = /\\/youtubei\\/v1\\/(player|ad_break|get_watch)\\b/i;

    function stripObjectAdFields(target) {
        if (!target || typeof target !== 'object' || Array.isArray(target)) return;
        for (let i = 0; i < AD_KEYS.length; i++) {
            const key = AD_KEYS[i];
            if (Object.prototype.hasOwnProperty.call(target, key)) delete target[key];
        }
        const nested = target.playerResponse;
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
            for (let i = 0; i < AD_KEYS.length; i++) {
                const key = AD_KEYS[i];
                if (Object.prototype.hasOwnProperty.call(nested, key)) delete nested[key];
            }
        }
    }

    function stripAdFields(obj) {
        if (!obj || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) {
            if (obj.length <= 8) {
                for (let i = 0; i < obj.length; i++) {
                    stripObjectAdFields(obj[i]);
                }
            }
            return obj;
        }
        stripObjectAdFields(obj);
        return obj;
    }

    // 1. Prune initial player response before YouTube scripts consume it
    try {
        let currentInitial = window.ytInitialPlayerResponse;
        if (currentInitial) stripAdFields(currentInitial);
        Object.defineProperty(window, 'ytInitialPlayerResponse', {
            configurable: true,
            enumerable: true,
            get: function() { return currentInitial; },
            set: function(val) { currentInitial = stripAdFields(val); }
        });
    } catch (_) {}

    // 2. Prune parsed player JSON payloads without cloning unrelated objects
    try {
        const origJsonParse = JSON.parse;
        JSON.parse = function(text, reviver) {
            const parsed = origJsonParse.apply(JSON, arguments);
            return stripAdFields(parsed);
        };
    } catch (_) {}

    // 3. Prune /youtubei/v1/player and /youtubei/v1/ad_break fetch responses
    try {
        if (typeof window.fetch === 'function' && typeof Response === 'function') {
            const origFetch = window.fetch;
            window.fetch = async function(input, init) {
                const res = await origFetch.apply(window, arguments);
                try {
                    const reqUrl = typeof input === 'string'
                        ? input
                        : (input && typeof input.url === 'string' ? input.url : '');
                    if (!reqUrl || !PLAYER_ENDPOINT_RE.test(reqUrl) || !res || !res.ok) {
                        return res;
                    }
                    const contentType = (res.headers && typeof res.headers.get === 'function')
                        ? String(res.headers.get('content-type') || '').toLowerCase()
                        : '';
                    if (!contentType.includes('json')) {
                        return res;
                    }
                    const cloned = res.clone();
                    const data = await cloned.json();
                    stripAdFields(data);
                    const headers = new Headers(res.headers);
                    headers.delete('content-length');
                    headers.delete('content-encoding');
                    const synthetic = new Response(JSON.stringify(data), {
                        status: res.status,
                        statusText: res.statusText,
                        headers
                    });
                    try {
                        if (res.url) Object.defineProperty(synthetic, 'url', { value: res.url });
                        if (res.type) Object.defineProperty(synthetic, 'type', { value: res.type });
                        if (typeof res.redirected === 'boolean') Object.defineProperty(synthetic, 'redirected', { value: res.redirected });
                    } catch (_) {}
                    return synthetic;
                } catch (_) {
                    return res;
                }
            };
        }
    } catch (_) {}

    // 4. Scoped #movie_player fallback: mute, fast-forward, and click skip on ad-showing
    let savedMutedState = null;
    let observedPlayer = null;
    let playerObserver = null;

    function injectOverlayStyles() {
        try {
            if (!document.head || document.getElementById('mise-yt-ad-guard-style')) return;
            const style = document.createElement('style');
            style.id = 'mise-yt-ad-guard-style';
            style.textContent = [
                '.ytp-ad-overlay-container,',
                '.ytp-ad-message-container,',
                'ytd-ad-slot-renderer,',
                'ytd-enforcement-message-view-model,',
                'tp-yt-paper-dialog:has(ytd-enforcement-message-view-model) {',
                '  display: none !important;',
                '}'
            ].join('\\n');
            document.head.appendChild(style);
        } catch (_) {}
    }

    function handlePlayerClassChange(player) {
        if (!player) return;
        const isAdActive = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
        const video = player.querySelector('video');
        if (isAdActive) {
            if (video) {
                if (savedMutedState === null) savedMutedState = video.muted;
                video.muted = true;
                if (video.readyState >= 2 && Number.isFinite(video.duration) && video.duration > 0 && video.duration < 300 && video.currentTime < video.duration - 0.1) {
                    try { video.currentTime = video.duration; } catch (_) {}
                }
            }
            const skipBtn = player.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button');
            if (skipBtn && typeof skipBtn.click === 'function') {
                try { skipBtn.click(); } catch (_) {}
            }
        } else if (savedMutedState !== null) {
            if (video) video.muted = savedMutedState;
            savedMutedState = null;
        }
    }

    function attachPlayerObserver() {
        injectOverlayStyles();
        const player = document.getElementById('movie_player');
        if (!player) return false;
        if (observedPlayer === player) {
            handlePlayerClassChange(player);
            return true;
        }
        if (playerObserver) {
            try { playerObserver.disconnect(); } catch (_) {}
        }
        observedPlayer = player;
        playerObserver = new MutationObserver(() => handlePlayerClassChange(player));
        playerObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
        handlePlayerClassChange(player);
        return true;
    }

    if (typeof document !== 'undefined') {
        let attempts = 0;
        const pollTimer = setInterval(() => {
            attempts += 1;
            if (attachPlayerObserver() || attempts >= 20) {
                clearInterval(pollTimer);
            }
        }, 250);
        document.addEventListener('DOMContentLoaded', attachPlayerObserver, { once: true });
        window.addEventListener('yt-navigate-finish', attachPlayerObserver);
    }
})();`;

    return cachedGuardScript;
}

module.exports = {
    YOUTUBE_AD_KEYS,
    isYouTubeHost,
    stripYouTubeAdFields,
    buildYouTubeAdGuardScript
};
