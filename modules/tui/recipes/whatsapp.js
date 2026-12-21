// modules/tui/recipes/whatsapp.js
// Tier 2 TUI recipe for WhatsApp Web with clean 2-pane terminal layout

export const whatsappRecipe = {
    id: 'whatsapp',
    name: 'WhatsApp',
    matches: ['web.whatsapp.com'],
    mediaSelectors: ['video'],
    itemSelector: '[role="listitem"], [data-testid="cell-frame-container"]',
    searchSelector: '[data-testid="chat-list-search"], [contenteditable="true"][data-tab="3"]',
    css(isLightMode = false) {
        const border = isLightMode ? '#b8c0d4' : '#3b4261';
        const surface = isLightMode ? '#eaecf0' : '#16161e';
        const surfaceAlt = isLightMode ? '#e2e5eb' : '#1f2335';

        return `
/* Mise TUI Recipe: WhatsApp Web */
[data-asset-chat-background-dark],
[data-asset-chat-background-light] {
    display: none !important;
    background-image: none !important;
}

#pane-side {
    background-color: ${surface} !important;
    border-right: 1px solid ${border} !important;
}

#main {
    background-color: ${surfaceAlt} !important;
}

[data-testid="msg-container"],
.message-in,
.message-out {
    border: 1px solid ${border} !important;
    background-color: ${surface} !important;
}

[role="listitem"],
[data-testid="cell-frame-container"] {
    border-bottom: 1px solid ${border} !important;
}

#main img,
#main video {
    max-height: 420px !important;
    object-fit: contain !important;
}
`;
    }
};
