// modules/tui/recipes/reddit.js
// Tier 2 TUI recipe for Reddit with alternating post borders and autoplay-safe media framing

export const redditRecipe = {
    id: 'reddit',
    name: 'Reddit',
    matches: ['reddit.com', '*.reddit.com'],
    mediaSelectors: [
        'shreddit-player video',
        'shreddit-player-2 video',
        'media-telemetry-observer video',
        'video'
    ],
    itemSelector: 'shreddit-post, article, .thing.link',
    searchSelector: 'reddit-search-large input, input[name="q"]',
    css(isLightMode = false) {
        const oddBorder = isLightMode ? '#b8c0d4' : '#3b4261';
        const oddAccent = isLightMode ? '#2e7de9' : '#7aa2f7';
        const evenBorder = isLightMode ? '#c5cddf' : '#414868';
        const evenAccent = isLightMode ? '#587539' : '#9ece6a';
        const surface = isLightMode ? '#eaecf0' : '#16161e';
        const surfaceAlt = isLightMode ? '#e2e5eb' : '#1f2335';

        return `
/* Mise TUI Recipe: Reddit */
shreddit-async-loader[bundlename="sidebar_ad"],
shreddit-ad-post,
faceplate-tracker[noun="promo"] {
    display: none !important;
}

/* Keep desktop 3-column layout intact with clean terminal sidebar framing */
#right-sidebar-container,
right-sidebar-container,
[slot="right-sidebar"],
.side {
    background-color: ${surface} !important;
    border-left: 1px solid ${oddBorder} !important;
}

/* Hide Reddit's blurred ambient backdrop images behind foreground post media */
shreddit-post img.opacity-30,
shreddit-post img.blur-xl,
shreddit-post img.blur-2xl,
shreddit-aspect-ratio img.opacity-30,
gallery-carousel img.opacity-30,
[slot="post-media-container"] img.opacity-30 {
    display: none !important;
}

/* Preserve foreground post images and video thumbnails with crisp bounds */
shreddit-post img:not(.opacity-30):not(.blur-xl):not(.blur-2xl),
shreddit-post video,
article img,
article video,
.thing.link img,
.thing.link video {
    max-height: 520px !important;
    object-fit: contain !important;
}

/* Alternating post border colours so adjacent posts stay distinct */
shreddit-post:nth-of-type(odd),
article:nth-of-type(odd),
.thing.link:nth-of-type(odd) {
    background-color: ${surface} !important;
    border: 1px solid ${oddBorder} !important;
    border-left: 3px solid ${oddAccent} !important;
    margin-bottom: 8px !important;
    padding: 8px !important;
}

shreddit-post:nth-of-type(even),
article:nth-of-type(even),
.thing.link:nth-of-type(even) {
    background-color: ${surfaceAlt} !important;
    border: 1px solid ${evenBorder} !important;
    border-left: 3px solid ${evenAccent} !important;
    margin-bottom: 8px !important;
    padding: 8px !important;
}
`;
    }
};
