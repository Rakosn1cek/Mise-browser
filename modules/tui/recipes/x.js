// modules/tui/recipes/x.js
// Tier 2 TUI recipe for X (Twitter) with alternating post borders and autoplay-safe media framing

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

[data-testid="primaryColumn"] {
    max-width: 820px !important;
    width: 100% !important;
    border-left: 1px solid ${oddBorder} !important;
    border-right: 1px solid ${oddBorder} !important;
}

/* Keep the third sidebar column visible with unified terminal styling */
[data-testid="sidebarColumn"] {
    background-color: ${surface} !important;
    border-left: 1px solid ${oddBorder} !important;
}

/* Keep tweet images and video thumbnails visible and bounded */
article[data-testid="tweet"] img,
article[data-testid="tweet"] video {
    max-height: 520px !important;
    object-fit: contain !important;
}

/* Alternating post border colours on timeline items */
[data-testid="cellInnerDiv"]:nth-of-type(odd) article[data-testid="tweet"],
article[data-testid="tweet"]:nth-of-type(odd) {
    background-color: ${surface} !important;
    border: 1px solid ${oddBorder} !important;
    border-left: 3px solid ${oddAccent} !important;
    margin-bottom: 6px !important;
}

[data-testid="cellInnerDiv"]:nth-of-type(even) article[data-testid="tweet"],
article[data-testid="tweet"]:nth-of-type(even) {
    background-color: ${surfaceAlt} !important;
    border: 1px solid ${evenBorder} !important;
    border-left: 3px solid ${evenAccent} !important;
    margin-bottom: 6px !important;
}
`;
    }
};
