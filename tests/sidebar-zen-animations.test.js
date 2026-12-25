// tests/sidebar-zen-animations.test.js
// Regression tests for smooth auto-collapse sidebar expansion and Zen Mode hide/unhide transitions

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise sidebar expansion and Zen Mode animation regression tests...');

const rootDir = path.resolve(__dirname, '..');
const notesCss = fs.readFileSync(path.join(rootDir, 'styles/overlays/notes.css'), 'utf8');
const layoutCss = fs.readFileSync(path.join(rootDir, 'styles/layout.css'), 'utf8');
const sidebarCss = fs.readFileSync(path.join(rootDir, 'styles/sidebar.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const rendererJs = fs.readFileSync(path.join(rootDir, 'renderer.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');

// 1. notes.css must not hard-cut #Sidebar with display: none in Zen Mode
{
    assert(
        !/body\.zen-mode\s+#Sidebar\b/.test(notesCss),
        'styles/overlays/notes.css must not contain body.zen-mode #Sidebar'
    );
    assert(
        !/#Sidebar[\s\S]*?display:\s*none\s*!important/.test(notesCss),
        'styles/overlays/notes.css must not force display: none !important on #Sidebar'
    );
    console.log('✓ notes.css free of hard-cut Zen Mode sidebar rule');
}

// 2. layout.css must size #right-content via flex: 1 1 0% without animating margin-left or forcing 100vw !important
{
    const rightContentMatch = layoutCss.match(/#right-content\s*\{([^}]*)\}/);
    assert(rightContentMatch, 'styles/layout.css must define #right-content');
    const rightContentBody = rightContentMatch[1];
    assert(rightContentBody.includes('flex: 1 1 0%;'), '#right-content must use flex: 1 1 0%;');
    assert(rightContentBody.includes('min-width: 0;'), '#right-content must set min-width: 0;');
    assert(
        !/transition:[^;]*margin-left/.test(rightContentBody),
        '#right-content must not animate margin-left (prevents per-frame webview resize glitch)'
    );

    const zenRightMatch = layoutCss.match(/body\.zen-mode\s+#right-content\s*\{([^}]*)\}/);
    assert(zenRightMatch, 'styles/layout.css must define body.zen-mode #right-content');
    assert(
        !zenRightMatch[1].includes('width: 100vw !important'),
        'body.zen-mode #right-content must not force width: 100vw !important'
    );
    console.log('✓ layout.css flex sizing and Zen Mode transition verified');
}

// 3. sidebar.css must implement compositor Zen Mode transitions without negative margin-left reflow or display: none
{
    const zenSidebarMatch = sidebarCss.match(/body\.zen-mode\s+#Sidebar\s*\{([^}]*)\}/);
    assert(zenSidebarMatch, 'styles/sidebar.css must define body.zen-mode #Sidebar');
    const zenSidebarBody = zenSidebarMatch[1];
    assert(zenSidebarBody.includes('position: absolute;'), 'body.zen-mode #Sidebar must use position: absolute; to avoid flex reflow');
    assert(zenSidebarBody.includes('transform: translateX(-100%);'), 'body.zen-mode #Sidebar must slide out via transform: translateX(-100%)');
    assert(!zenSidebarBody.includes('margin-left: calc(-1 * var(--sidebar-width'), 'body.zen-mode #Sidebar must not use negative margin-left');
    assert(zenSidebarBody.includes('opacity: 0;'), 'body.zen-mode #Sidebar must fade opacity to 0');
    assert(zenSidebarBody.includes('visibility: hidden;'), 'body.zen-mode #Sidebar must hide visibility after transition');
    assert(!zenSidebarBody.includes('display: none'), 'body.zen-mode #Sidebar must not use display: none');

    assert(
        /body\.sidebar-auto-collapse\.zen-mode\s+#Sidebar[\s\S]*?transform:\s*translateX\(-100%\);/.test(sidebarCss),
        'styles/sidebar.css must slide auto-collapsed Zen Mode sidebar off-screen via translateX(-100%)'
    );
    console.log('✓ sidebar.css smooth Zen Mode slide rules verified');
}

// 4. sidebar.css auto-collapse expand path must lock inner widths and avoid display: none snapping
{
    const lockedSelectors = [
        /body\.sidebar-auto-collapse\s+#Sidebar\s+\.nav-action-layout\s*\{[^}]*width:\s*calc\(var\(--sidebar-width,\s*260px\)\s*-\s*20px\);/s,
        /body\.sidebar-auto-collapse\s+#Sidebar\s+\.sidebar-address-bar-slot\s*\{[^}]*width:\s*calc\(var\(--sidebar-width,\s*260px\)\s*-\s*20px\);/s,
        /body\.sidebar-auto-collapse\s+#Sidebar\s+\.bottom-theme-layout\s*\{[^}]*width:\s*calc\(var\(--sidebar-width,\s*260px\)\s*-\s*20px\);/s,
        /body\.sidebar-auto-collapse\s+#Sidebar\s+#SidebarClock\s*\{[^}]*width:\s*calc\(var\(--sidebar-width,\s*260px\)\s*-\s*20px\);/s
    ];
    for (const pattern of lockedSelectors) {
        assert(
            pattern.test(sidebarCss),
            `styles/sidebar.css must lock inner layout width via ${pattern}`
        );
    }

    const wsLabelMatch = sidebarCss.match(/#WorkspaceLabel\s*\{([^}]*)\}/);
    assert(wsLabelMatch, 'styles/sidebar.css must define #WorkspaceLabel');
    assert(wsLabelMatch[1].includes('display: inline-block;'), '#WorkspaceLabel must keep display: inline-block');
    assert(!wsLabelMatch[1].includes('display: none'), '#WorkspaceLabel must not use display: none');

    const collapsedTabChildrenMatch = sidebarCss.match(
        /body\.sidebar-auto-collapse\s+#Sidebar:not\(:hover\):not\(\.expanded\):not\(:focus-within\)\s+#TabList\s+li\s+\.tab-title[\s\S]*?\{([^}]*)\}/
    );
    assert(collapsedTabChildrenMatch, 'Collapsed tab children rule must exist');
    assert(
        !collapsedTabChildrenMatch[1].includes('display: none'),
        'Collapsed tab titles, badges, and shield button must not use display: none'
    );

    const collapsedClockMatch = sidebarCss.match(
        /body\.sidebar-auto-collapse\s+#Sidebar:not\(:hover\):not\(\.expanded\):not\(:focus-within\)\s+#SidebarClock\s*\{([^}]*)\}/
    );
    assert(collapsedClockMatch, 'Collapsed #SidebarClock rule must exist');
    assert(!collapsedClockMatch[1].includes('display: none'), 'Collapsed #SidebarClock must not use display: none');

    const expandedAddressSlotMatch = sidebarCss.match(/\.sidebar-address-bar-slot\s*\{([^}]*)\}/);
    assert(expandedAddressSlotMatch, 'styles/sidebar.css must define .sidebar-address-bar-slot');
    assert(
        expandedAddressSlotMatch[1].includes('overflow: visible;'),
        '.sidebar-address-bar-slot must keep overflow: visible when expanded so #AddressSuggestions is not clipped'
    );

    const collapsedAddressSlotMatch = sidebarCss.match(
        /body\.sidebar-auto-collapse\s+#Sidebar:not\(:hover\):not\(\.expanded\):not\(:focus-within\)\s+\.sidebar-address-bar-slot\s*\{([^}]*)\}/
    );
    assert(collapsedAddressSlotMatch, 'Collapsed .sidebar-address-bar-slot rule must exist');
    assert(
        !collapsedAddressSlotMatch[1].includes('display: none'),
        'Collapsed .sidebar-address-bar-slot must not use display: none'
    );

    const collapsedBottomBtnsMatch = sidebarCss.match(
        /body\.sidebar-auto-collapse\s+#Sidebar:not\(:hover\):not\(\.expanded\):not\(:focus-within\)\s+\.bottom-theme-layout\s+button:not\(\[data-collapsed-anchor="true"\]\)\s*\{([^}]*)\}/
    );
    assert(collapsedBottomBtnsMatch, 'Collapsed bottom toolbar buttons rule must exist');
    assert(
        !collapsedBottomBtnsMatch[1].includes('display: none'),
        'Collapsed .bottom-theme-layout buttons must not use display: none'
    );

    assert(
        /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?#Sidebar[\s\S]*?transition:\s*none\s*!important;/s.test(sidebarCss),
        'styles/sidebar.css must disable sidebar transitions under prefers-reduced-motion: reduce'
    );
    console.log('✓ sidebar.css locked inner widths, non-snapping transitions, and reduced-motion verified');
}

// 5. Line budgets remain intact
{
    const indexLines = indexHtml.split('\n').length;
    const rendererLines = rendererJs.split('\n').length;
    const mainLines = mainJs.split('\n').length;
    assert(indexLines < 260, `index.html must stay under 260 lines (currently ${indexLines})`);
    assert(rendererLines < 280, `renderer.js must stay under 280 lines (currently ${rendererLines})`);
    assert(mainLines < 600, `main.js must stay under 600 lines (currently ${mainLines})`);
    console.log(`✓ Line budgets verified (index.html: ${indexLines}/260, renderer.js: ${rendererLines}/280, main.js: ${mainLines}/600)`);
}

console.log('All Mise sidebar expansion and Zen Mode animation regression tests passed!');
