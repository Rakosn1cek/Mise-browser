// main/security/sponsorBlock.js
// Privacy-preserving SponsorBlock lookup using 4-character SHA-256 video ID hash prefixes

const crypto = require('node:crypto');

const SPONSORBLOCK_API_BASE = 'https://sponsor.ajay.app/api/skipSegments';
const VALID_SPONSORBLOCK_CATEGORIES = Object.freeze([
    'sponsor',
    'selfpromo',
    'interaction',
    'intro',
    'outro',
    'preview',
    'filler',
    'music_offtopic'
]);
const DEFAULT_SPONSORBLOCK_CATEGORIES = Object.freeze([
    'sponsor',
    'selfpromo',
    'interaction'
]);
const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const CACHE_MAX_ENTRIES = 128;
const CACHE_TTL_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 3000;

const segmentCache = new Map();

function normaliseSponsorBlockCategories(raw) {
    if (!Array.isArray(raw)) {
        return [...DEFAULT_SPONSORBLOCK_CATEGORIES];
    }
    const seen = new Set();
    const out = [];
    for (const item of raw) {
        if (typeof item === 'string' && VALID_SPONSORBLOCK_CATEGORIES.includes(item) && !seen.has(item)) {
            seen.add(item);
            out.push(item);
        }
    }
    return out;
}

function computeVideoIdHashPrefix(videoId) {
    if (typeof videoId !== 'string' || !YOUTUBE_VIDEO_ID_RE.test(videoId)) {
        return '';
    }
    return crypto.createHash('sha256').update(videoId).digest('hex').slice(0, 4);
}

function getCachedSegments(cacheKey) {
    const entry = segmentCache.get(cacheKey);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        segmentCache.delete(cacheKey);
        return null;
    }
    segmentCache.delete(cacheKey);
    segmentCache.set(cacheKey, entry);
    return entry.segments;
}

function setCachedSegments(cacheKey, segments) {
    if (segmentCache.has(cacheKey)) {
        segmentCache.delete(cacheKey);
    } else if (segmentCache.size >= CACHE_MAX_ENTRIES) {
        const oldestKey = segmentCache.keys().next().value;
        if (oldestKey !== undefined) {
            segmentCache.delete(oldestKey);
        }
    }
    segmentCache.set(cacheKey, {
        segments,
        expiresAt: Date.now() + CACHE_TTL_MS
    });
}

function clearSponsorBlockCache() {
    segmentCache.clear();
}

function extractSegmentsForVideo(payload, videoId, allowedCategories) {
    if (!Array.isArray(payload)) return [];
    const allowedSet = new Set(allowedCategories);
    const out = [];

    for (const item of payload) {
        if (!item || item.videoID !== videoId || !Array.isArray(item.segments)) {
            continue;
        }
        for (const seg of item.segments) {
            if (!seg || !Array.isArray(seg.segment) || seg.segment.length < 2) continue;
            if (typeof seg.category !== 'string' || !allowedSet.has(seg.category)) continue;
            const start = Number(seg.segment[0]);
            const end = Number(seg.segment[1]);
            if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
            out.push({
                uuid: String(seg.UUID || `${seg.category}:${start}:${end}`),
                category: seg.category,
                start,
                end
            });
        }
    }

    out.sort((a, b) => a.start - b.start);
    return out;
}

async function fetchSponsorSegments(videoId, categories, options = {}) {
    const prefix = computeVideoIdHashPrefix(videoId);
    if (!prefix) return [];

    const normalisedCategories = normaliseSponsorBlockCategories(categories);
    if (normalisedCategories.length === 0) return [];

    const sortedCategories = [...normalisedCategories].sort();
    const cacheKey = `${videoId}:${sortedCategories.join(',')}`;
    const cached = getCachedSegments(cacheKey);
    if (cached) return cached;

    const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
    if (typeof fetchImpl !== 'function') return [];

    const query = new URLSearchParams({
        categories: JSON.stringify(sortedCategories),
        actionTypes: JSON.stringify(['skip'])
    });
    const url = `${SPONSORBLOCK_API_BASE}/${prefix}?${query.toString()}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
        const res = await fetchImpl(url, {
            method: 'GET',
            redirect: 'error',
            signal: controller.signal,
            headers: {
                Accept: 'application/json'
            }
        });

        if (res && res.status === 404) {
            setCachedSegments(cacheKey, []);
            return [];
        }
        if (!res || !res.ok) {
            return [];
        }

        const data = await res.json();
        const segments = extractSegmentsForVideo(data, videoId, sortedCategories);
        setCachedSegments(cacheKey, segments);
        return segments;
    } catch (_) {
        return [];
    } finally {
        clearTimeout(timer);
    }
}

module.exports = {
    SPONSORBLOCK_API_BASE,
    VALID_SPONSORBLOCK_CATEGORIES,
    DEFAULT_SPONSORBLOCK_CATEGORIES,
    YOUTUBE_VIDEO_ID_RE,
    normaliseSponsorBlockCategories,
    computeVideoIdHashPrefix,
    fetchSponsorSegments,
    clearSponsorBlockCache
};
