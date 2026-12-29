// tests/address-bar-placement.test.js
// Verification for Moveable URL / Address Bar Placement (bottom, top, sidebar)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

console.log('Running Mise address bar placement regression tests...');

const rootDir = path.resolve(__dirname, '..');

function createClassList(initial = []) {
    const set = new Set(initial);
    return {
        add(...tokens) { tokens.forEach((t) => set.add(t)); },
        remove(...tokens) { tokens.forEach((t) => set.delete(t)); },
        contains(token) { return set.has(token); },
        toggle(token, force) {
            if (force === undefined) {
                if (set.has(token)) { set.delete(token); return false; }
                set.add(token); return true;
            }
            if (force) { set.add(token); return true; }
            set.delete(token); return false;
        }
    };
}

function createMockElement(id, initialClasses = []) {
    const el = {
        id,
        style: {},
        dataset: {},
        children: [],
        parentNode: null,
        value: '',
        classList: createClassList(initialClasses),
        focus() { global.document.activeElement = this; },
        blur() {
            if (global.document.activeElement === this) {
                global.document.activeElement = null;
            }
        },
        select() {},
        setAttribute() {},
        getAttribute() { return null; },
        appendChild(child) {
            if (child.parentNode && Array.isArray(child.parentNode.children)) {
                const idx = child.parentNode.children.indexOf(child);
                if (idx !== -1) child.parentNode.children.splice(idx, 1);
            }
            child.parentNode = this;
            if (!this.children.includes(child)) {
                this.children.push(child);
            }
            return child;
        }
    };
    return el;
}

// 1. Config schema, validation, and fallback verification
{
    const mockElectron = {
        app: {
            getPath: () => os.tmpdir(),
            relaunch: () => {},
            quit: () => {}
        },
        dialog: { showMessageBox: async () => ({ response: 0 }) }
    };

    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return mockElectron;
        return origLoad.apply(this, arguments);
    };

    let configMod;
    try {
        configMod = require('../main/config');
    } finally {
        Module._load = origLoad;
    }

    assert.equal(configMod.DEFAULT_CONFIG.address_bar_position, 'bottom', 'Default address_bar_position must be bottom');

    for (const valid of ['bottom', 'top', 'sidebar']) {
        const { clean, rejected } = configMod.validateConfigPatch({ address_bar_position: valid });
        assert.equal(clean.address_bar_position, valid, `validateConfigPatch must accept ${valid}`);
        assert.equal(rejected.length, 0);
    }

    for (const invalid of ['left', 'floating', '', null, 123, {}]) {
        const { clean, rejected } = configMod.validateConfigPatch({ address_bar_position: invalid });
        assert.equal(clean.address_bar_position, undefined, `validateConfigPatch must reject ${String(invalid)}`);
        assert.ok(rejected.includes('address_bar_position'));
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-addr-pos-'));
    const tmpCfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(tmpCfgPath, JSON.stringify({ address_bar_position: 'invalid_pos' }), 'utf8');
    const loadedInvalid = configMod.loadBrowserConfig(tmpDir, tmpCfgPath);
    assert.equal(loadedInvalid.address_bar_position, 'bottom', 'Invalid persisted address_bar_position must fall back to bottom');

    fs.writeFileSync(tmpCfgPath, JSON.stringify({ address_bar_position: 'top' }), 'utf8');
    const loadedTop = configMod.loadBrowserConfig(tmpDir, tmpCfgPath);
    assert.equal(loadedTop.address_bar_position, 'top', 'Valid persisted address_bar_position must be preserved');

    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log('✓ Config schema, validation, and fallback verified');
}

// 2. DOM reparenting, suggestion direction classes, independent StatusBar, and sidebar auto-collapse
async function runRuntimeTests() {
    const statusCenter = createMockElement('StatusBarCenter');
    const statusBar = createMockElement('StatusBar');
    statusBar.style.display = 'flex';
    statusBar.appendChild(statusCenter);

    const topSlot = createMockElement('TopAddressBar');
    topSlot.style.display = 'none';
    const sidebarSlot = createMockElement('SidebarAddressBarSlot');
    sidebarSlot.style.display = 'none';
    const sidebar = createMockElement('Sidebar');
    const prefSelect = createMockElement('setting-address-bar-position');

    const addressContainer = createMockElement('AddressBarContainer');
    const addressBar = createMockElement('WideAddressBar');
    const suggestions = createMockElement('AddressSuggestions');
    suggestions.style.display = 'none';
    addressContainer.appendChild(addressBar);
    addressContainer.appendChild(suggestions);
    statusCenter.appendChild(addressContainer);

    const elements = {
        StatusBar: statusBar,
        TopAddressBar: topSlot,
        SidebarAddressBarSlot: sidebarSlot,
        Sidebar: sidebar,
        AddressBarContainer: addressContainer,
        WideAddressBar: addressBar,
        AddressSuggestions: suggestions,
        'setting-address-bar-position': prefSelect
    };

    const savedPatches = [];
    global.requestAnimationFrame = (cb) => cb();
    global.window = {
        miseAPI: {
            updateBrowserSettings: async (patch) => {
                savedPatches.push(patch);
                return { success: true };
            }
        }
    };
    global.document = {
        body: {
            classList: createClassList(['dark-mode', 'sidebar-auto-collapse']),
            appendChild(child) { return child; }
        },
        activeElement: null,
        createElement(tag) {
            const el = createMockElement(tag);
            el.className = '';
            el.textContent = '';
            el.innerHTML = '';
            el.remove = () => {};
            return el;
        },
        getElementById(id) {
            return elements[id] || null;
        },
        querySelector(selector) {
            if (selector === '#StatusBar .status-bar-center') return statusCenter;
            return null;
        },
        querySelectorAll() {
            return [];
        }
    };

    const { state } = await import('../modules/state.js');
    const nav = await import('../modules/navigation.js');
    const statusBarMod = await import('../modules/statusBar.js');

    // Initial bottom placement
    nav.applyAddressBarPosition('bottom');
    assert.equal(state.addressBarPosition, 'bottom');
    assert.equal(addressContainer.parentNode, statusCenter, 'Bottom mode must mount AddressBarContainer in #StatusBar .status-bar-center');
    assert.equal(topSlot.style.display, 'none');
    assert.equal(sidebarSlot.style.display, 'none');
    assert.ok(global.document.body.classList.contains('address-bar-pos-bottom'));
    assert.ok(addressContainer.classList.contains('address-bar-pos-bottom'));

    // Move to top (single-node reparenting)
    await nav.setAddressBarPosition('top', { persist: true });
    assert.equal(addressContainer.parentNode, topSlot, 'Top mode must reparent #AddressBarContainer into #TopAddressBar');
    assert.equal(statusCenter.children.length, 0);
    assert.equal(topSlot.style.display, 'flex');
    assert.equal(sidebarSlot.style.display, 'none');
    assert.ok(global.document.body.classList.contains('address-bar-pos-top'));
    assert.ok(!global.document.body.classList.contains('address-bar-pos-bottom'));
    assert.ok(addressContainer.classList.contains('address-bar-pos-top'));
    assert.equal(prefSelect.value, 'top');
    assert.deepEqual(savedPatches[0], { address_bar_position: 'top' });

    // Status bar hidden in top mode: hides TopAddressBar too; Ctrl+L temporarily reveals TopAddressBar whilst keeping StatusBar hidden
    statusBarMod.toggleStatusBar(false);
    assert.equal(statusBar.style.display, 'none');
    assert.equal(topSlot.style.display, 'none', 'toggleStatusBar(false) in top mode must also hide #TopAddressBar');
    nav.displayAddressOverlay();
    assert.equal(statusBar.style.display, 'none', 'displayAddressOverlay in top mode must keep hidden StatusBar hidden');
    assert.equal(topSlot.style.display, 'flex', 'displayAddressOverlay in top mode must temporarily reveal #TopAddressBar');
    assert.equal(topSlot.dataset.temporarilyRevealed, 'true');
    assert.equal(global.document.activeElement, addressBar);
    nav.dismissAddressBar(addressBar);
    assert.equal(topSlot.style.display, 'none', 'dismissAddressBar in top mode must re-hide temporarily revealed #TopAddressBar');
    assert.equal(topSlot.dataset.temporarilyRevealed, undefined);

    // Re-enabling StatusBar in top mode restores #TopAddressBar, then hiding again for sidebar test
    statusBarMod.toggleStatusBar(true);
    assert.equal(statusBar.style.display, 'flex');
    assert.equal(topSlot.style.display, 'flex', 'toggleStatusBar(true) in top mode must restore #TopAddressBar');
    statusBarMod.toggleStatusBar(false);

    // Move to sidebar
    await nav.setAddressBarPosition('sidebar', { persist: true });
    assert.equal(addressContainer.parentNode, sidebarSlot, 'Sidebar mode must reparent #AddressBarContainer into #SidebarAddressBarSlot');
    assert.equal(topSlot.style.display, 'none');
    assert.equal(sidebarSlot.style.display, 'flex');
    assert.ok(global.document.body.classList.contains('address-bar-pos-sidebar'));
    assert.ok(addressContainer.classList.contains('address-bar-pos-sidebar'));
    assert.deepEqual(savedPatches[savedPatches.length - 1], { address_bar_position: 'sidebar' });

    // Sidebar auto-collapse: Ctrl+L temporarily expands sidebar and keeps StatusBar hidden
    assert.ok(!sidebar.classList.contains('expanded'));
    nav.displayAddressOverlay();
    assert.equal(statusBar.style.display, 'none', 'displayAddressOverlay in sidebar mode must keep hidden StatusBar hidden');
    assert.ok(sidebar.classList.contains('expanded'), 'Auto-collapsed sidebar must expand when focusing sidebar address bar');
    assert.equal(sidebar.dataset.temporarilyExpandedForAddress, 'true');
    nav.dismissAddressBar(addressBar);
    assert.ok(!sidebar.classList.contains('expanded'), 'Temporary sidebar expansion must collapse back on dismiss');
    assert.equal(sidebar.dataset.temporarilyExpandedForAddress, undefined);

    // Cycle bottom -> top -> sidebar -> bottom
    await nav.cycleAddressBarPosition();
    assert.equal(nav.getAddressBarPosition(), 'bottom', 'Cycling from sidebar must wrap to bottom');
    assert.equal(addressContainer.parentNode, statusCenter);

    // Bottom mode preserves temporary StatusBar reveal on Ctrl+L
    assert.equal(statusBar.style.display, 'none');
    nav.displayAddressOverlay();
    assert.equal(statusBar.style.display, 'flex', 'Bottom mode must temporarily reveal hidden StatusBar on Ctrl+L');
    assert.equal(statusBar.dataset.temporarilyRevealed, 'true');
    nav.dismissAddressBar(addressBar);
    assert.equal(statusBar.style.display, 'none', 'Bottom mode must re-hide temporarily revealed StatusBar on dismiss');

    console.log('✓ DOM reparenting, suggestion direction classes, StatusBar independence, and sidebar auto-collapse verified');
}

// 3. Static checks: CSS direction rules, Preferences, Command Palette, and line budgets
{
    const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const rendererJs = fs.readFileSync(path.join(rootDir, 'renderer.js'), 'utf8');
    const statusbarCss = fs.readFileSync(path.join(rootDir, 'styles/statusbar.css'), 'utf8');
    const layoutCss = fs.readFileSync(path.join(rootDir, 'styles/layout.css'), 'utf8');
    const sidebarCss = fs.readFileSync(path.join(rootDir, 'styles/sidebar.css'), 'utf8');
    const prefsHtml = fs.readFileSync(path.join(rootDir, 'templates/preferences.html'), 'utf8');
    const prefsJs = fs.readFileSync(path.join(rootDir, 'modules/overlays/preferences.js'), 'utf8');
    const navCommandsJs = fs.readFileSync(path.join(rootDir, 'modules/overlays/commands/navigationCommands.js'), 'utf8');

    const indexLines = indexHtml.trimEnd().split('\n').length;
    const rendererLines = rendererJs.trimEnd().split('\n').length;
    assert.ok(indexLines < 260, `index.html must stay under 260 lines (currently ${indexLines})`);
    assert.ok(rendererLines < 280, `renderer.js must stay under 280 lines (currently ${rendererLines})`);

    assert.ok(indexHtml.includes('id="TopAddressBar"'));
    assert.ok(indexHtml.includes('id="SidebarAddressBarSlot"'));
    assert.ok(statusbarCss.includes('body.address-bar-pos-top #AddressSuggestions'));
    assert.ok(statusbarCss.includes('body.address-bar-pos-sidebar #AddressSuggestions'));
    assert.ok(layoutCss.includes('.top-address-bar'));
    assert.ok(sidebarCss.includes('.sidebar-address-bar-slot'));
    assert.ok(prefsHtml.includes('id="setting-address-bar-position"'));
    assert.ok(prefsJs.includes('setting-address-bar-position'));
    assert.ok(!navCommandsJs.includes('cycle-address-bar-placement'));

    console.log(`✓ UI wiring, CSS rules, and line budgets verified (index.html: ${indexLines}/260, renderer.js: ${rendererLines}/280)`);
}

runRuntimeTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
