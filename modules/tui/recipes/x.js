// modules/tui/recipes/x.js
// Tier 2 TUI recipe for X (Twitter) aligned with unified Mastodon terminal aesthetic

export const xRecipe = {
    id: 'x',
    name: 'X',
    matches: ['x.com', '*.x.com', 'twitter.com', '*.twitter.com'],
    mediaSelectors: [
        '[data-testid="videoPlayer"] video',
        '[data-testid="videoComponent"] video',
        'video'
    ],
    itemSelector: 'article[data-testid="tweet"]',
    searchSelector: 'input[data-testid="SearchBox_Search_Input"]',
    css(isLightMode = false) {
        const bg = isLightMode ? '#f4f5f7' : '#1a1b26';
        const fg = isLightMode ? '#1f2335' : '#c0caf5';
        const oddBorder = isLightMode ? '#b8c0d4' : '#3b4261';
        const oddAccent = isLightMode ? '#2e7de9' : '#7aa2f7';
        const evenBorder = isLightMode ? '#c5cddf' : '#414868';
        const evenAccent = isLightMode ? '#7847bd' : '#bb9af7';
        const surface = isLightMode ? '#eaecf0' : '#16161e';
        const surfaceAlt = isLightMode ? '#e2e5eb' : '#1f2335';

        return `
/* Mise TUI Recipe: X */
[data-testid="GrokDrawer"],
[data-testid="DMDrawer"] {
    display: none !important;
}

header[role="banner"],
header[role="banner"] > div {
    background-color: ${surface} !important;
    color: ${fg} !important;
}

body,
#react-root,
#react-root > div,
main,
[data-testid="primaryColumn"],
[data-testid="primaryColumn"] > div,
[data-testid="cellInnerDiv"] {
    background-color: ${bg} !important;
    color: ${fg} !important;
}

[data-testid="primaryColumn"] {
    max-width: 820px !important;
    width: 100% !important;
    border-left: 1px solid ${oddBorder} !important;
    border-right: 1px solid ${oddBorder} !important;
}

/* Keep the third sidebar column visible with unified terminal styling */
[data-testid="sidebarColumn"],
[data-testid="sidebarColumn"] > div {
    background-color: ${surface} !important;
    color: ${fg} !important;
    border-left: 1px solid ${oddBorder} !important;
}

article[data-testid="tweet"] [data-testid="tweetText"],
article[data-testid="tweet"] [data-testid="tweetText"] span,
[data-testid="User-Name"] span,
header[role="banner"] span,
[data-testid="sidebarColumn"] span {
    color: ${fg} !important;
}

/* Calm TUI styling for Post CTA and Subscribe buttons (no white-on-white) */
[data-testid="SideNav_NewTweet_Button"],
[data-testid="SideNav_NewTweet_Button"] *,
[data-testid="tweetButtonInline"],
[data-testid="tweetButtonInline"] *,
[data-testid="tweetButton"],
[data-testid="tweetButton"] *,
[data-testid="sidebarColumn"] a[href="/i/premium_sign_up"],
[data-testid="sidebarColumn"] a[href="/i/premium_sign_up"] * {
    background-color: ${surfaceAlt} !important;
    color: ${fg} !important;
}

[data-testid="SideNav_NewTweet_Button"],
[data-testid="tweetButtonInline"],
[data-testid="tweetButton"],
[data-testid="sidebarColumn"] a[href="/i/premium_sign_up"] {
    border: 1px solid ${oddAccent} !important;
}

/* Keep compose toolbar icon buttons borderless */
[data-testid="toolBar"] button,
[data-testid="toolBar"] [role="button"] {
    border: none !important;
    background-color: transparent !important;
}

/* Keep tweet images and video thumbnails visible and bounded */
article[data-testid="tweet"] img,
article[data-testid="tweet"] video {
    max-height: 520px !important;
    object-fit: contain !important;
}

/* Flat Mastodon-style timeline rows with subtle alternating left border */
[data-testid="cellInnerDiv"]:nth-of-type(odd) article[data-testid="tweet"],
article[data-testid="tweet"]:nth-of-type(odd) {
    background-color: ${bg} !important;
    border-bottom: 1px solid ${oddBorder} !important;
    border-left: 2px solid ${oddAccent} !important;
    margin-bottom: 0 !important;
}

[data-testid="cellInnerDiv"]:nth-of-type(even) article[data-testid="tweet"],
article[data-testid="tweet"]:nth-of-type(even) {
    background-color: ${bg} !important;
    border-bottom: 1px solid ${evenBorder} !important;
    border-left: 2px solid ${evenAccent} !important;
    margin-bottom: 0 !important;
}
`;
    }
};
