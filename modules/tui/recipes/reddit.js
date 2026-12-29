// modules/tui/recipes/reddit.js
// Tier 2 TUI recipe for Reddit with flat Mastodon-style feed rows and alternating borders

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
        const bg = isLightMode ? '#f4f5f7' : '#1a1b26';
        const fg = isLightMode ? '#1f2335' : '#c0caf5';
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

/* Clean header and borderless icon navigation controls */
reddit-header-large,
header {
    background-color: ${surface} !important;
    border-bottom: 1px solid ${oddBorder} !important;
}

header button,
#flex-nav-expand-button,
left-nav-top-section button {
    background-color: transparent !important;
    border: none !important;
}

shreddit-join-button button,
button[class*="button-primary"] {
    background-color: ${surfaceAlt} !important;
    color: ${fg} !important;
    border: 1px solid ${oddBorder} !important;
}

/* Keep desktop 3-column layout intact with clean terminal sidebar framing */
#left-sidebar-container,
reddit-sidebar-nav,
#right-sidebar-container,
right-sidebar-container,
[slot="right-sidebar"],
.side {
    background-color: ${surface} !important;
    color: ${fg} !important;
    border-left: 1px solid ${oddBorder} !important;
}

#left-sidebar-container *,
#right-sidebar-container *,
right-sidebar-container * {
    color: ${fg} !important;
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

/* Keep post titles in foreground colour rather than bright link blue */
a[slot="title"],
a[slot="full-post-link"],
shreddit-post a[id^="post-title"],
.thing.link a.title {
    color: ${fg} !important;
    font-weight: 600 !important;
}

/* Strip inner shreddit-post chrome so feed rows never double-box */
article shreddit-post {
    background-color: transparent !important;
    border: none !important;
    margin: 0 !important;
    padding: 0 !important;
}

/* Flat Mastodon-style feed rows with subtle alternating left border */
article:has(shreddit-post):nth-of-type(odd),
.thing.link:nth-of-type(odd) {
    background-color: ${bg} !important;
    color: ${fg} !important;
    border: 1px solid ${oddBorder} !important;
    border-left: 2px solid ${oddAccent} !important;
    margin-bottom: 0 !important;
    padding: 10px 12px !important;
}

article:has(shreddit-post):nth-of-type(even),
.thing.link:nth-of-type(even) {
    background-color: ${bg} !important;
    color: ${fg} !important;
    border: 1px solid ${evenBorder} !important;
    border-left: 2px solid ${evenAccent} !important;
    margin-bottom: 0 !important;
    padding: 10px 12px !important;
}

article:has(shreddit-post) {
    color: ${fg} !important;
}
`;
    }
};
