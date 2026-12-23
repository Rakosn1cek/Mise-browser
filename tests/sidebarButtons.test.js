// tests/sidebarButtons.test.js
// Unit and integration tests for customisable sidebar strips, auto-hiding notifications, and editor state transitions

const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const config = require('../main/config');

function createMockClassList(initial = []) {
    const set = new Set(initial);
    return {
        add(...items) { items.forEach((i) => set.add(i)); },
        remove(...items) { items.forEach((i) => set.delete(i)); },
        toggle(item, force) {
            if (force === undefined) {
                if (set.has(item)) { set.delete(item); return false; }
                set.add(item);
                return true;
            }
            if (force) { set.add(item); return true; }
            set.delete(item);
            return false;
        },
        contains(item) { return set.has(item); },
        toArray() { return Array.from(set); }
    };
}

function createMockNode(id = '', classes = []) {
    const attrs = new Map();
    const listeners = new Map();
    const node = {
        id,
        classList: createMockClassList(classes),
        get className() { return this.classList.toArray().join(' '); },
        set className(val) {
            this.classList = createMockClassList(String(val || '').split(/\s+/).filter(Boolean));
        },
        children: [],
        parentNode: null,
        style: {},
        dataset: {},
        textContent: '',
        clientWidth: 240,
        offsetTop: 0,
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) || null; },
        removeAttribute(k) { attrs.delete(k); },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        appendChild(child) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = this;
            this.children.push(child);
            return child;
        },
        insertBefore(child, ref) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = this;
            const idx = this.children.indexOf(ref);
            if (idx === -1) this.children.push(child);
            else this.children.splice(idx, 0, child);
            return child;
        },
        removeChild(child) {
            const idx = this.children.indexOf(child);
            if (idx !== -1) this.children.splice(idx, 1);
            child.parentNode = null;
            return child;
        },
        querySelector(sel) {
            if (sel === '.strip-overflow-indicator') {
                return this.children.find((c) => c.classList.contains('strip-overflow-indicator')) || null;
            }
            return null;
        },
        querySelectorAll() {
            return this.children;
        },
        closest() { return null; },
        focus() {}
    };
    return node;
}

async function runTests() {
    console.log('Running customisable sidebar buttons test suite...');

    // 1. Config schema & validation
    {
        assert.deepEqual(config.DEFAULT_SIDEBAR_BUTTONS, {
            top: ['back', 'forward', 'new-tab', 'split-view', 'workspaces'],
            bottom: ['pin-sidebar', 'reader-view', 'dark-reader', 'website-theme', 'notifications', 'preferences']
        });
        assert.equal(config.VALID_SIDEBAR_BUTTON_IDS.size, 19);

        // Unknown IDs filtered and duplicates removed (top takes precedence)
        const normalised = config.normaliseSidebarButtons({
            top: ['back', 'unknown-btn', 'back', 'reload'],
            bottom: ['reload', 'preferences', 'tui-mode', 'preferences']
        });
        assert.deepEqual(normalised, {
            top: ['back', 'reload'],
            bottom: ['preferences', 'tui-mode']
        });

        // Empty arrays are preserved intentionally
        assert.deepEqual(config.normaliseSidebarButtons({ top: [], bottom: [] }), { top: [], bottom: [] });

        // Malformed values fall back to defaults
        assert.deepEqual(config.normaliseSidebarButtons(null), config.DEFAULT_SIDEBAR_BUTTONS);
        assert.deepEqual(config.normaliseSidebarButtons('bad'), config.DEFAULT_SIDEBAR_BUTTONS);

        // validateConfigPatch accepts valid patches and rejects invalid shapes
        const validPatch = config.validateConfigPatch({
            sidebar_buttons: { top: ['back', 'notes'], bottom: [] }
        });
        assert.deepEqual(validPatch.clean.sidebar_buttons, { top: ['back', 'notes'], bottom: [] });
        assert.equal(validPatch.rejected.length, 0);

        const invalidPatch = config.validateConfigPatch({
            sidebar_buttons: { top: 'not-an-array', bottom: ['preferences'] }
        });
        assert.deepEqual(invalidPatch.rejected, ['sidebar_buttons']);
        console.log('✓ Config schema, normalisation, and patch validation passed');
    }

    // 2. Dynamic strip runtime, 36px anchor, overflow badge, and auto-hiding notifications button
    {
        const topSlot = createMockNode('', ['nav-strip-slot']);
        const topLayout = createMockNode('', ['nav-action-layout']);
        const topBadge = createMockNode('', ['strip-overflow-indicator']);
        topSlot.appendChild(topLayout);
        topSlot.appendChild(topBadge);

        const bottomSlot = createMockNode('', ['bottom-strip-slot']);
        const bottomLayout = createMockNode('', ['bottom-theme-layout']);
        const bottomBadge = createMockNode('', ['strip-overflow-indicator']);
        bottomSlot.appendChild(bottomLayout);
        bottomSlot.appendChild(bottomBadge);

        const byId = new Map();
        const defaultDomIds = [
            'back-btn', 'forward-btn', 'toggle-nav-btn', 'split-toggle-btn', 'menu-btn',
            'pin-sidebar-btn', 'reader-view-btn', 'dark-reader-btn', 'theme-toggle-btn',
            'noti-toggle-btn', 'preferences-btn', 'update-indicator-btn'
        ];
        for (const id of defaultDomIds) {
            const btn = createMockNode(id, ['nav-icon-button']);
            if (id === 'update-indicator-btn') btn.style.display = 'none';
            byId.set(id, btn);
        }
        ['back-btn', 'forward-btn', 'toggle-nav-btn', 'split-toggle-btn', 'menu-btn'].forEach((id) => topLayout.appendChild(byId.get(id)));
        ['pin-sidebar-btn', 'reader-view-btn', 'dark-reader-btn', 'theme-toggle-btn', 'noti-toggle-btn', 'preferences-btn', 'update-indicator-btn'].forEach((id) => bottomLayout.appendChild(byId.get(id)));

        global.window = {};
        global.document = {
            body: { classList: createMockClassList(['sidebar-auto-collapse']) },
            getElementById(id) {
                for (const node of [...topLayout.children, ...bottomLayout.children]) {
                    if (node.id === id) return node;
                }
                return byId.get(id) || null;
            },
            querySelector(sel) {
                if (sel === '.nav-action-layout') return topLayout;
                if (sel === '.bottom-theme-layout') return bottomLayout;
                if (sel === '.nav-strip-slot') return topSlot;
                if (sel === '.bottom-strip-slot') return bottomSlot;
                return null;
            },
            createElement(tag) {
                const el = createMockNode('', []);
                el.tagName = tag.toUpperCase();
                return el;
            }
        };

        const sidebarButtonsUrl = pathToFileURL(path.join(__dirname, '../modules/renderer/sidebarButtons.js')).href;
        const sb = await import(sidebarButtonsUrl);

        // Apply default layout: notifications starts hidden when unread === 0
        sb.applySidebarButtonsLayout(config.DEFAULT_SIDEBAR_BUTTONS);
        assert.equal(byId.get('noti-toggle-btn').classList.contains('noti-idle-hidden'), true);
        assert.equal(byId.get('pin-sidebar-btn').getAttribute('data-collapsed-anchor'), 'true');
        assert.equal(bottomLayout.children[bottomLayout.children.length - 1].id, 'update-indicator-btn');

        // Unread notification arrives -> bell appears
        sb.syncNotificationsButtonVisibility(2);
        assert.equal(byId.get('noti-toggle-btn').classList.contains('noti-idle-hidden'), false);

        // Notifications cleared -> bell hides again
        sb.syncNotificationsButtonVisibility(0);
        assert.equal(byId.get('noti-toggle-btn').classList.contains('noti-idle-hidden'), true);

        // Removing notifications from both strips keeps it out of DOM even when unread > 0
        sb.applySidebarButtonsLayout({ top: ['back'], bottom: ['reader-view', 'preferences'] });
        sb.syncNotificationsButtonVisibility(3);
        assert.equal(byId.get('noti-toggle-btn').parentNode, null);
        // Pin Sidebar removed -> anchor falls back to first visible bottom button (reader-view-btn)
        assert.equal(byId.get('reader-view-btn').getAttribute('data-collapsed-anchor'), 'true');

        // Empty strips mark .strip-empty
        sb.applySidebarButtonsLayout({ top: [], bottom: [] });
        assert.equal(topSlot.classList.contains('strip-empty'), true);
        assert.equal(bottomSlot.classList.contains('strip-empty'), true);

        // Overflow measurement marks .has-overflow and sets +N badge (reserving 34px for the badge)
        topLayout.clientWidth = 100; // maxFull = 3, maxWithBadge = 2 -> 6 - 2 = +4
        sb.applySidebarButtonsLayout({
            top: ['back', 'forward', 'new-tab', 'split-view', 'workspaces', 'reload'],
            bottom: ['preferences']
        });
        assert.equal(topSlot.classList.contains('has-overflow'), true);
        assert.equal(topBadge.textContent, '+4');

        console.log('✓ Dynamic strip layout, 36px anchor, overflow badge, and auto-hiding bell passed');
    }

    // 3. Editor pure state transitions (Vim h/j/k/l, Shift+moves, Delete, Enter, hidden Preferences hint)
    {
        const editorUrl = pathToFileURL(path.join(__dirname, '../modules/overlays/sidebarButtonsEditor.js')).href;
        const editor = await import(editorUrl);

        let layout = {
            top: ['back', 'forward'],
            bottom: ['pin-sidebar', 'preferences']
        };
        assert.equal(editor.isPreferencesButtonHidden(layout), false);

        // Shift+L from available moves 'reload' into active right strip ('top')
        let res = editor.handleSidebarButtonsKeyAction(
            layout,
            { zone: 'available', id: 'reload', preferredRight: 'top' },
            { key: 'L', shiftKey: true }
        );
        assert.equal(res.changed, true);
        assert.deepEqual(res.layout.top, ['back', 'forward', 'reload']);

        // Shift+J on last item in top crosses into bottom at index 0
        res = editor.handleSidebarButtonsKeyAction(
            res.layout,
            { zone: 'top', id: 'reload', preferredRight: 'top' },
            { key: 'J', shiftKey: true }
        );
        assert.equal(res.changed, true);
        assert.equal(res.selection.zone, 'bottom');
        assert.deepEqual(res.layout.bottom, ['reload', 'pin-sidebar', 'preferences']);

        // Delete on 'preferences' hides it and triggers isPreferencesButtonHidden
        res = editor.handleSidebarButtonsKeyAction(
            res.layout,
            { zone: 'bottom', id: 'preferences', preferredRight: 'bottom' },
            { key: 'Delete', shiftKey: false }
        );
        assert.equal(res.changed, true);
        assert.equal(editor.isPreferencesButtonHidden(res.layout), true);

        console.log('✓ Editor keyboard selection, move, reorder, and hidden-Preferences hint passed');
    }

    console.log('All customisable sidebar buttons tests passed!');
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
