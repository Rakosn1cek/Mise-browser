// tests/sidebar-preferences-button.test.js
// Automated verification for the sidebar Settings/Preferences gear button

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function runTests() {
    console.log('Running Mise sidebar Preferences button regression tests...');

    // 1. Verify index.html markup and line budget
    {
        const indexPath = path.join(__dirname, '../index.html');
        const html = fs.readFileSync(indexPath, 'utf8');
        const lineCount = html.split('\n').length;
        assert(lineCount < 260, `index.html must stay under 260 lines (currently ${lineCount})`);

        const bottomMatch = html.match(/<div class="bottom-theme-layout">([\s\S]*?)<\/div>/);
        assert(bottomMatch, 'index.html must contain .bottom-theme-layout');
        const bottomMarkup = bottomMatch[1];

        assert(bottomMarkup.includes('id="preferences-btn"'), '.bottom-theme-layout must contain #preferences-btn');
        assert(bottomMarkup.includes('class="nav-icon-button"'), '#preferences-btn must use .nav-icon-button');
        assert(bottomMarkup.includes('fa-solid fa-gear'), '#preferences-btn must render the FontAwesome gear icon');
        assert(bottomMarkup.includes('aria-label="Preferences and Settings"'), '#preferences-btn must include accessible aria-label');
        assert(bottomMarkup.includes('aria-expanded="false"'), '#preferences-btn must default aria-expanded to false');
        assert(bottomMarkup.includes('title="Preferences &amp; Settings (Ctrl+H)"'), '#preferences-btn must include descriptive title tooltip');
        console.log('✓ index.html contains #preferences-btn in .bottom-theme-layout under line budget');
    }

    // 2. Verify styles/sidebar.css spacing and active state styling
    {
        const cssPath = path.join(__dirname, '../styles/sidebar.css');
        const css = fs.readFileSync(cssPath, 'utf8');
        assert(
            /\.bottom-theme-layout\s*\{[^}]*gap:\s*6px;/s.test(css),
            'styles/sidebar.css .bottom-theme-layout must use gap: 6px so 7 buttons fit within 240px'
        );
        assert(
            /#preferences-btn\.active\s*\{[^}]*color:\s*var\(--accent\);/s.test(css),
            'styles/sidebar.css must highlight #preferences-btn.active with accent colour'
        );
        console.log('✓ styles/sidebar.css spacing and active state verified');
    }

    // 3. Verify sidebarController.js static contracts
    {
        const controllerPath = path.join(__dirname, '../modules/renderer/sidebarController.js');
        const source = fs.readFileSync(controllerPath, 'utf8');
        assert(
            source.includes("const bottomButtons = ['pin-sidebar-btn', 'reader-view-btn', 'dark-reader-btn', 'theme-toggle-btn', 'noti-toggle-btn', 'preferences-btn'];"),
            'sidebarController.js must include preferences-btn in bottomButtons'
        );
        assert(
            source.includes("document.getElementById('preferences-btn')"),
            'sidebarController.js must reference #preferences-btn for wrap-around focus and click handling'
        );
        assert(
            source.includes('window.togglePreferencesView'),
            'sidebarController.js must invoke window.togglePreferencesView() on #preferences-btn click'
        );
        console.log('✓ sidebarController.js static contracts verified');
    }

    // 4. Verify functional click and keyboard navigation behaviour with minimal DOM mocks
    {
        function createMockElement(id) {
            const listeners = new Map();
            return {
                id,
                listeners,
                focused: false,
                classList: {
                    toggle() {},
                    add() {},
                    remove() {},
                    contains() { return false; }
                },
                addEventListener(type, fn) {
                    if (!listeners.has(type)) listeners.set(type, []);
                    listeners.get(type).push(fn);
                },
                dispatchEvent(event) {
                    const fns = listeners.get(event.type) || [];
                    for (const fn of fns) fn(event);
                },
                focus() {
                    this.focused = true;
                    global.document.activeElement = this;
                },
                closest() { return null; },
                querySelector() { return null; },
                setAttribute() {},
                getAttribute() { return null; }
            };
        }

        const elements = new Map();
        const ids = [
            'back-btn', 'forward-btn', 'toggle-nav-btn', 'split-toggle-btn', 'menu-btn',
            'pin-sidebar-btn', 'reader-view-btn', 'dark-reader-btn', 'theme-toggle-btn',
            'noti-toggle-btn', 'preferences-btn', 'TabList', 'Sidebar'
        ];
        for (const id of ids) elements.set(id, createMockElement(id));

        let toggledCount = 0;
        global.window = {
            addEventListener() {},
            togglePreferencesView() { toggledCount += 1; }
        };
        global.document = {
            activeElement: null,
            body: { classList: { add() {}, remove() {}, contains() { return false; } } },
            getElementById(id) { return elements.get(id) || null; },
            querySelector() { return null; },
            querySelectorAll() { return []; }
        };

        const controllerUrl = pathToFileURL(path.join(__dirname, '../modules/renderer/sidebarController.js')).href;
        const { setupSidebarListeners } = await import(controllerUrl);
        setupSidebarListeners();

        // Click on #preferences-btn triggers window.togglePreferencesView()
        elements.get('preferences-btn').dispatchEvent({ type: 'click' });
        assert.equal(toggledCount, 1, 'Clicking #preferences-btn must invoke window.togglePreferencesView()');

        // ArrowRight from #noti-toggle-btn moves focus to #preferences-btn
        elements.get('noti-toggle-btn').dispatchEvent({
            type: 'keydown',
            key: 'ArrowRight',
            shiftKey: false,
            preventDefault() {}
        });
        assert.equal(elements.get('preferences-btn').focused, true, 'ArrowRight on #noti-toggle-btn must focus #preferences-btn');

        // Tab from #preferences-btn wraps focus to #back-btn
        elements.get('preferences-btn').dispatchEvent({
            type: 'keydown',
            key: 'Tab',
            shiftKey: false,
            preventDefault() {}
        });
        assert.equal(elements.get('back-btn').focused, true, 'Tab on #preferences-btn must wrap focus to #back-btn');

        // ArrowUp from #back-btn wraps focus to #preferences-btn
        elements.get('preferences-btn').focused = false;
        elements.get('back-btn').dispatchEvent({
            type: 'keydown',
            key: 'ArrowUp',
            shiftKey: false,
            preventDefault() {}
        });
        assert.equal(elements.get('preferences-btn').focused, true, 'ArrowUp on #back-btn must wrap focus to #preferences-btn');

        console.log('✓ Functional click and keyboard navigation verified');
    }

    // 5. Verify preferences.js synchronises #preferences-btn active state and aria-expanded
    {
        const prefsPath = path.join(__dirname, '../modules/overlays/preferences.js');
        const source = fs.readFileSync(prefsPath, 'utf8');
        assert(
            source.includes("document.getElementById('preferences-btn')"),
            'preferences.js must look up #preferences-btn inside togglePreferencesView()'
        );
        assert(
            source.includes("prefsBtn.classList.toggle('active', preferencesActive)"),
            'preferences.js must toggle .active class on #preferences-btn'
        );
        assert(
            source.includes("prefsBtn.setAttribute('aria-expanded', preferencesActive ? 'true' : 'false')"),
            'preferences.js must update aria-expanded on #preferences-btn'
        );
        console.log('✓ preferences.js active state synchronisation verified');
    }

    console.log('All Mise sidebar Preferences button regression tests passed!');
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
