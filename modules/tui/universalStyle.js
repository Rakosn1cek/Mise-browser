// modules/tui/universalStyle.js
// Tier 1 universal terminal stylesheet generator (Tokyo Night and light mode)

export function buildUniversalTuiCSS(isLightMode = false) {
    const palette = isLightMode
        ? {
            bg: '#f4f5f7',
            surface: '#eaecf0',
            surfaceAlt: '#e2e5eb',
            fg: '#1f2335',
            muted: '#565f89',
            accent: '#2e7de9',
            border: '#b8c0d4',
            borderAlt: '#7a88a8'
        }
        : {
            bg: '#1a1b26',
            surface: '#16161e',
            surfaceAlt: '#1f2335',
            fg: '#c0caf5',
            muted: '#787c99',
            accent: '#7aa2f7',
            border: '#3b4261',
            borderAlt: '#565f89'
        };

    return `
/* Mise Interactive TUI Mode: Tier 1 Universal Stylesheet */
html, body {
    background-color: ${palette.bg} !important;
    color: ${palette.fg} !important;
    font-family: ui-monospace, "JetBrains Mono", "Fira Code", "Cascadia Mono", monospace !important;
    scroll-behavior: auto !important;
}

*:not(img):not(picture):not(video):not(canvas):not(svg):not(svg *) {
    font-family: ui-monospace, "JetBrains Mono", "Fira Code", "Cascadia Mono", monospace !important;
    animation: none !important;
    animation-duration: 0s !important;
    transition: none !important;
    transition-duration: 0s !important;
    box-shadow: none !important;
    text-shadow: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    border-radius: 0 !important;
}

a, a * {
    color: ${palette.accent} !important;
    text-decoration-color: ${palette.borderAlt} !important;
}

/* Keep headings and post titles in crisp foreground text rather than loud link blue */
h1, h2, h3, h4, h5, h6,
h1 a, h2 a, h3 a, h4 a, h5 a, h6 a,
a h1, a h2, a h3, a h4 {
    color: ${palette.fg} !important;
}

input:not([type="checkbox"]):not([type="radio"]), textarea, select {
    background-color: ${palette.surface} !important;
    color: ${palette.fg} !important;
}

button, [role="button"] {
    color: ${palette.fg} !important;
}

/* High-contrast TUI styling for primary CTA buttons (e.g. Mastodon New Post) */
a.button, button.button, button[type="submit"], input[type="submit"],
a[href="/publish"], a[href="/compose"], [data-mise-tui-cta="1"] {
    background: ${palette.surfaceAlt} !important;
    background-color: ${palette.surfaceAlt} !important;
    color: ${palette.fg} !important;
    border: 1px solid ${palette.accent} !important;
}

a.button *, button.button *,
a[href="/publish"] *, a[href="/compose"] *, [data-mise-tui-cta="1"] * {
    color: ${palette.fg} !important;
    fill: ${palette.fg} !important;
}

pre, code, kbd, samp {
    background-color: ${palette.surfaceAlt} !important;
    color: ${palette.fg} !important;
    border: 1px solid ${palette.border} !important;
}

hr {
    border: 0 !important;
    border-top: 1px solid ${palette.border} !important;
}

/* Preserve foreground images and video thumbnails naturally */
img, video {
    max-width: 100% !important;
    height: auto;
    filter: none !important;
}

/* Clean keyboard focus and Tier 2 item navigation indicator */
:focus-visible {
    outline: 1px solid ${palette.accent} !important;
    outline-offset: 1px !important;
}

[data-mise-tui-focused="true"] {
    outline: 2px solid ${palette.accent} !important;
    outline-offset: -2px !important;
}

/* Terminal scrollbars */
::-webkit-scrollbar {
    background-color: ${palette.surface} !important;
    width: 10px !important;
    height: 10px !important;
}

::-webkit-scrollbar-thumb {
    background-color: ${palette.border} !important;
    border: 1px solid ${palette.bg} !important;
}

::-webkit-scrollbar-thumb:hover {
    background-color: ${palette.accent} !important;
}
`;
}
