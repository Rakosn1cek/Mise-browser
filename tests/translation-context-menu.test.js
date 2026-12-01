// tests/translation-context-menu.test.js
// Verification for context menu 'Translate Selection' visibility and IPC dispatch

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

console.log('Running Mise translation context menu regression tests...');

class MockMenuItem {
    constructor(opts) {
        Object.assign(this, opts);
    }
}

class MockMenu {
    constructor() {
        this.items = [];
    }
    append(item) {
        this.items.push(item);
    }
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
        return {
            Menu: MockMenu,
            MenuItem: MockMenuItem,
            app: { getPath: () => '/tmp' },
            clipboard: { writeText: () => {} },
            shell: { openExternal: async () => {} }
        };
    }
    return origLoad.apply(this, arguments);
};

let contextMenus;
try {
    delete require.cache[path.resolve(__dirname, '../main/contextMenus.js')];
    contextMenus = require('../main/contextMenus');
} finally {
    Module._load = origLoad;
}

const sentMessages = [];
const mockWindow = {
    isDestroyed: () => false,
    webContents: {
        send: (channel, action, payload) => {
            sentMessages.push({ channel, action, payload });
        }
    }
};

const mockGuestWc = {
    getURL: () => 'https://example.com/article',
    getTitle: () => 'Example Article'
};

// 1. Disabled in config -> Translate Selection must be absent even with highlighted text
{
    const menu = contextMenus.buildWebviewContextMenu(
        { selectionText: 'Bonjour', x: 100, y: 200, pageURL: 'https://example.com/article' },
        mockGuestWc,
        { getMainWindow: () => mockWindow, loadConfig: () => ({ translation_enabled: false }) }
    );
    const translateItem = menu.items.find((item) => item.label === 'Translate Selection');
    assert.strictEqual(translateItem, undefined, 'Translate Selection must be omitted when disabled');
    console.log('✓ Translate Selection omitted when translation is disabled');
}

// 2. Enabled in config but no text highlighted -> Translate Selection must be absent
{
    const menu = contextMenus.buildWebviewContextMenu(
        { selectionText: '   ', x: 100, y: 200, pageURL: 'https://example.com/article' },
        mockGuestWc,
        { getMainWindow: () => mockWindow, loadConfig: () => ({ translation_enabled: true }) }
    );
    const translateItem = menu.items.find((item) => item.label === 'Translate Selection');
    assert.strictEqual(translateItem, undefined, 'Translate Selection must be omitted when selection is empty');
    console.log('✓ Translate Selection omitted when selection is blank');
}

// 3. Enabled in config with highlighted text -> Translate Selection appears and dispatches shortcut
{
    sentMessages.length = 0;
    const menu = contextMenus.buildWebviewContextMenu(
        { selectionText: '  Hola mundo  ', x: 120, y: 240, pageURL: 'https://example.com/article' },
        mockGuestWc,
        { getMainWindow: () => mockWindow, loadConfig: () => ({ translation_enabled: true }) }
    );
    const translateItem = menu.items.find((item) => item.label === 'Translate Selection');
    assert(translateItem, 'Translate Selection must be present when enabled with selected text');
    assert.strictEqual(typeof translateItem.click, 'function');

    translateItem.click();
    assert.strictEqual(sentMessages.length, 1);
    assert.strictEqual(sentMessages[0].channel, 'master-shortcut');
    assert.strictEqual(sentMessages[0].action, 'translate-selection');
    assert.deepStrictEqual(sentMessages[0].payload, {
        text: 'Hola mundo',
        x: 120,
        y: 240,
        url: 'https://example.com/article',
        title: 'Example Article'
    });
    console.log('✓ Translate Selection appears when enabled and dispatches trimmed selection payload');
}

// 4. Selection-anchored card positioning (below, flip above, edge clamping, null fallback)
(async () => {
    const { computeTranslationCardPosition } = await import('../modules/overlays/translationCard.js');
    const bounds = { left: 40, top: 0, right: 1280, bottom: 690 };
    const cardSize = { width: 380, height: 180 };

    // A. Standard placement below selection
    const below = computeTranslationCardPosition({ left: 200, top: 100, right: 320, bottom: 120 }, cardSize, bounds);
    assert.deepStrictEqual(below, { left: 200, top: 130 }, 'Card must appear 10px below selection when space exists');

    // B. Flip above selection when near bottom edge
    const flipped = computeTranslationCardPosition({ left: 200, top: 600, right: 320, bottom: 620 }, cardSize, bounds);
    assert.deepStrictEqual(flipped, { left: 200, top: 410 }, 'Card must flip above selection when bottom space is insufficient');

    // C. Clamp horizontally inside sidebar/right edge
    const leftClamped = computeTranslationCardPosition({ left: 10, top: 100, right: 90, bottom: 120 }, cardSize, bounds);
    assert.strictEqual(leftClamped.left, 52, 'Card must clamp 12px inside left container boundary');

    const rightClamped = computeTranslationCardPosition({ left: 1100, top: 100, right: 1260, bottom: 120 }, cardSize, bounds);
    assert.strictEqual(rightClamped.left, 888, 'Card must clamp 12px inside right viewport boundary');

    // D. Null anchor fallback
    const fallback = computeTranslationCardPosition(null, cardSize, bounds);
    assert(fallback.left >= bounds.left + 12 && fallback.top >= bounds.top + 12, 'Null anchor must fall back cleanly inside bounds');

    console.log('✓ Selection-anchored card positioning, flipping, and clamping verified');
    console.log('All translation context menu regression tests passed successfully!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
