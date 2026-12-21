// tests/tui-mode.test.js
// Automated regression tests for Interactive TUI Mode (Tier 1 & Tier 2)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

console.log('Running Mise Interactive TUI Mode regression tests...');

function readRepoFile(relPath) {
    return fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
}

(async () => {
    const universalMod = await import('../modules/tui/universalStyle.js');
    const mediaGuardMod = await import('../modules/tui/mediaGuard.js');
    const registryMod = await import('../modules/tui/recipeRegistry.js');
    const redditMod = await import('../modules/tui/recipes/reddit.js');
    const xMod = await import('../modules/tui/recipes/x.js');

    // 1. Tier 1 universal CSS generation (Tokyo Night & light mode, images/videos preserved)
    const darkCss = universalMod.buildUniversalTuiCSS(false);
    const lightCss = universalMod.buildUniversalTuiCSS(true);
    assert.ok(darkCss.includes('#1a1b26'), 'Dark TUI CSS should use Tokyo Night background');
    assert.ok(lightCss.includes('#f4f5f7'), 'Light TUI CSS should use light background');
    assert.ok(darkCss.includes('animation: none !important'), 'TUI CSS should disable animations');
    assert.ok(darkCss.includes('transition: none !important'), 'TUI CSS should disable transitions');
    assert.ok(!darkCss.includes('background-image: none !important'), 'TUI CSS must not strip div background-image feeds (e.g. X.com)');
    assert.ok(!darkCss.includes('button, [role="button"] {\n    color: ' + '#c0caf5' + ' !important;\n    border:'), 'TUI CSS should use border-color instead of forcing extra borders on buttons');
    assert.ok(darkCss.includes('img, video'), 'TUI CSS should style and preserve images and videos');
    assert.ok(!darkCss.includes('visibility: visible !important'), 'TUI CSS must not force hidden/backdrop images visible');

    // 2. Tier 2 recipe matching
    assert.equal(registryMod.getMatchingTuiRecipe('https://www.reddit.com/r/linux')?.id, 'reddit');
    assert.equal(registryMod.getMatchingTuiRecipe('https://old.reddit.com/r/archlinux')?.id, 'reddit');
    assert.equal(registryMod.getMatchingTuiRecipe('https://x.com/home')?.id, 'x');
    assert.equal(registryMod.getMatchingTuiRecipe('https://twitter.com/explore')?.id, 'x');
    assert.equal(registryMod.getMatchingTuiRecipe('https://web.whatsapp.com/')?.id, 'whatsapp');
    assert.equal(registryMod.getMatchingTuiRecipe('https://github.com/'), null, 'GitHub should remain untouched');
    assert.equal(registryMod.getMatchingTuiRecipe('https://example.com/'), null);
    assert.equal(registryMod.getMatchingTuiRecipe('about:blank'), null);
    assert.equal(registryMod.getMatchingTuiRecipe('mise://newtab'), null);

    // 3. Alternating post border colours on Reddit and X
    const redditDark = redditMod.redditRecipe.css(false);
    const redditLight = redditMod.redditRecipe.css(true);
    assert.ok(redditDark.includes('nth-of-type(odd)') && redditDark.includes('nth-of-type(even)'), 'Reddit recipe must alternate post borders');
    assert.ok(redditDark.includes('#7aa2f7') && redditDark.includes('#9ece6a'), 'Reddit dark mode should use two distinct accent borders');
    assert.ok(redditLight.includes('#2e7de9') && redditLight.includes('#587539'), 'Reddit light mode should use two distinct accent borders');
    assert.ok(!redditDark.includes('#right-sidebar-container,\nright-sidebar-container,\n[slot="right-sidebar"],\n.side,\nshreddit-async-loader'), 'Reddit must keep the 3rd sidebar column visible');
    assert.ok(redditDark.includes('img.opacity-30') && redditDark.includes('img.blur-xl'), 'Reddit recipe must hide ambient blurred backdrop images');
    assert.ok(!redditDark.includes('img[role="presentation"]'), 'Reddit recipe must not hide legitimate role=presentation feed images');

    const xDark = xMod.xRecipe.css(false);
    const xLight = xMod.xRecipe.css(true);
    assert.ok(xDark.includes('nth-of-type(odd)') && xDark.includes('nth-of-type(even)'), 'X recipe must alternate post borders');
    assert.ok(xDark.includes('#7aa2f7') && xDark.includes('#bb9af7'), 'X dark mode should use two distinct accent borders');
    assert.ok(xLight.includes('#2e7de9') && xLight.includes('#7847bd'), 'X light mode should use two distinct accent borders');
    assert.ok(!xDark.match(/\[data-testid="sidebarColumn"\][^}]*display:\s*none/), 'X recipe must keep the 3rd sidebar column visible');

    // 4. Autoplay guard sandbox test (blocks autoplay, permits explicit user gesture, cleans up cleanly)
    let origPlayCalls = 0;
    const mockVideo = {
        tagName: 'VIDEO',
        autoplay: true,
        preload: 'auto',
        paused: false,
        loop: true,
        attrs: { autoplay: '' },
        hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name); },
        removeAttribute(name) { delete this.attrs[name]; },
        pause() { this.paused = true; }
    };
    function MockHTMLMediaElement() {}
    MockHTMLMediaElement.prototype.play = function () {
        origPlayCalls += 1;
        this.paused = false;
        return Promise.resolve('played');
    };
    mockVideo.play = function (...args) {
        return MockHTMLMediaElement.prototype.play.apply(this, args);
    };

    const sandbox = {
        window: {},
        document: {
            documentElement: {},
            activeElement: null,
            querySelectorAll: (sel) => (sel === 'video' ? [mockVideo] : []),
            querySelector: () => null,
            getElementById: () => null,
            addEventListener: () => {},
            removeEventListener: () => {}
        },
        navigator: { userActivation: { isActive: false } },
        HTMLMediaElement: MockHTMLMediaElement,
        Promise,
        Set,
        Array,
        Date
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);

    const guardCode = mediaGuardMod.buildTuiMediaGuardScript({
        mediaSelectors: ['shreddit-player video'],
        itemSelector: 'shreddit-post',
        searchSelector: 'input[name="q"]'
    });
    vm.runInContext(guardCode, sandbox);

    assert.equal(mockVideo.hasAttribute('autoplay'), false, 'Autoplay attribute should be stripped');
    assert.equal(mockVideo.autoplay, false, 'Autoplay property should be false');
    assert.equal(mockVideo.preload, 'metadata', 'Preload should drop from auto to metadata');
    assert.equal(mockVideo.paused, true, 'Playing video without user gesture should pause');

    // Programmatic play without user activation must be blocked
    await mockVideo.play();
    assert.equal(origPlayCalls, 0, 'Programmatic play without user gesture should be blocked');

    // Explicit user activation must allow playback
    sandbox.navigator.userActivation.isActive = true;
    await mockVideo.play();
    assert.equal(origPlayCalls, 1, 'User-activated play should succeed');

    // Cleanup script restores original prototype play
    vm.runInContext(mediaGuardMod.buildTuiCleanupScript(), sandbox);
    assert.equal(sandbox.__miseTuiRuntime, undefined, 'Cleanup should clear runtime state');
    sandbox.navigator.userActivation.isActive = false;
    await mockVideo.play();
    assert.equal(origPlayCalls, 2, 'Original play should be restored after cleanup');

    // 5. Keybinds (F8 & q, zero Alt), webview-preload, sessionStore, and line budgets
    const keybinds = require('../keybinds.js');
    assert.equal(keybinds.getDefaultKeybinds()['toggle-tui-mode'], 'F8');
    assert.equal(keybinds.getActionForInput({ type: 'keyDown', key: 'F8', code: 'F8', control: false, alt: false, shift: false, meta: false }), 'toggle-tui-mode');

    const preloadSrc = readRepoFile('webview-preload.js');
    assert.ok(preloadSrc.includes("e.key === 'F8'") && preloadSrc.includes("key === 'q'"), 'webview-preload.js should bind F8 and Normal Mode q');

    const sessionStoreSrc = readRepoFile('main/sessionStore.js');
    assert.ok(sessionStoreSrc.includes("'tab_tui_mode'"), 'sessionStore.js must persist tab_tui_mode');

    const rendererLines = readRepoFile('renderer.js').split('\n').length - 1;
    const indexLines = readRepoFile('index.html').split('\n').length - 1;
    const mainLines = readRepoFile('main.js').split('\n').length - 1;
    assert.ok(rendererLines < 280, `renderer.js line budget exceeded: ${rendererLines}`);
    assert.ok(indexLines < 260, `index.html line budget exceeded: ${indexLines}`);
    assert.ok(mainLines < 600, `main.js line budget exceeded: ${mainLines}`);

    console.log('All Interactive TUI Mode tests passed!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
