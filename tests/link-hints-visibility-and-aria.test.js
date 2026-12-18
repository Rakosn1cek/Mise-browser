// tests/link-hints-visibility-and-aria.test.js
// Regression tests for Link Hints visibility pruning, ARIA roving tabindex, pointer fallback, and keyup suppression

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

console.log('Running Link Hints visibility, ARIA, and keyup suppression tests...');

const rootDir = path.resolve(__dirname, '..');
const hinterSrc = fs.readFileSync(path.join(rootDir, 'hinter.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(rootDir, 'webview-preload.js'), 'utf8');

function createMockEnvironment() {
    const docListeners = new Map();
    const winListeners = new Map();
    let hintLayer = null;

    class MockElement {
        constructor(tagName, opts = {}) {
            this.nodeType = 1;
            this.tagName = tagName.toUpperCase();
            this.id = opts.id || '';
            this.attrs = { ...(opts.attrs || {}) };
            if (this.id) this.attrs.id = this.id;
            this.style = { ...(opts.style || {}) };
            this.dataset = {};
            this.children = [];
            this.parentNode = null;
            this.shadowRoot = null;
            this.href = opts.href || this.attrs.href || '';
            this._rect = opts.rect || { left: 10, top: 10, right: 50, bottom: 30, width: 40, height: 20 };
            this._clientRects = opts.clientRects || null;
            this._checkVisibility = opts.checkVisibility !== undefined ? opts.checkVisibility : true;
            this._clicked = 0;
            this._focused = 0;
        }

        appendChild(child) {
            child.parentNode = this;
            this.children.push(child);
            if (child.id === 'mise-hint-layer') {
                hintLayer = child;
            }
            return child;
        }

        remove() {
            if (this.id === 'mise-hint-layer') {
                hintLayer = null;
            }
            if (this.parentNode) {
                const idx = this.parentNode.children.indexOf(this);
                if (idx !== -1) this.parentNode.children.splice(idx, 1);
                this.parentNode = null;
            }
        }

        get firstElementChild() {
            return this.children[0] || null;
        }

        get nextElementSibling() {
            if (!this.parentNode) return null;
            const idx = this.parentNode.children.indexOf(this);
            return idx !== -1 && idx + 1 < this.parentNode.children.length
                ? this.parentNode.children[idx + 1]
                : null;
        }

        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
        }

        getBoundingClientRect() {
            return { ...this._rect };
        }

        getClientRects() {
            return this._clientRects || [this.getBoundingClientRect()];
        }

        checkVisibility() {
            return this._checkVisibility;
        }

        contains(target) {
            if (!target) return false;
            if (this === target) return true;
            let cur = target;
            while (cur) {
                if (cur === this) return true;
                cur = cur.parentNode;
            }
            return false;
        }

        getRootNode() {
            let cur = this;
            while (cur.parentNode) cur = cur.parentNode;
            if (cur.isShadowRoot) return cur;
            return mockDocument;
        }

        closest(selector) {
            if (selector === 'a[href]') {
                let cur = this;
                while (cur) {
                    if (cur.tagName === 'A' && cur.getAttribute('href')) return cur;
                    cur = cur.parentNode;
                }
            }
            return null;
        }

        matches(selector) {
            const parts = selector.split(',').map(s => s.trim());
            return parts.some(part => {
                if (part === this.tagName.toLowerCase()) return true;
                if (part.startsWith('[role="')) {
                    const role = part.slice(7, -2);
                    return this.getAttribute('role') === role;
                }
                if (part === '[contenteditable="true"]') {
                    return this.getAttribute('contenteditable') === 'true';
                }
                if (part === '[tabindex]:not([tabindex="-1"])') {
                    const ti = this.getAttribute('tabindex');
                    return ti !== null && ti !== '-1';
                }
                if (part === '[tabindex="-1"]') {
                    return this.getAttribute('tabindex') === '-1';
                }
                if (part === '[onclick]') {
                    return this.getAttribute('onclick') !== null;
                }
                return false;
            });
        }

        click() {
            this._clicked++;
        }

        focus() {
            this._focused++;
        }

        dispatchEvent() {}
    }

    const body = new MockElement('body', {
        rect: { left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 }
    });
    const documentElement = new MockElement('html', {
        rect: { left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 }
    });
    documentElement.appendChild(body);

    let elementFromPointImpl = () => null;

    const mockDocument = {
        nodeType: 9,
        documentElement,
        body,
        get firstElementChild() {
            return documentElement;
        },
        createElement(tag) {
            return new MockElement(tag);
        },
        getElementById(id) {
            if (id === 'mise-hint-layer') return hintLayer;
            return null;
        },
        elementFromPoint(x, y) {
            return elementFromPointImpl(x, y);
        },
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const list = docListeners.get(type);
            if (!list) return;
            const idx = list.indexOf(fn);
            if (idx !== -1) list.splice(idx, 1);
        }
    };

    const windowObj = {
        innerWidth: 1280,
        innerHeight: 720,
        document: mockDocument,
        getComputedStyle(el) {
            return {
                display: el.style.display || 'block',
                visibility: el.style.visibility || 'visible',
                opacity: el.style.opacity !== undefined ? String(el.style.opacity) : '1',
                pointerEvents: el.style.pointerEvents || 'auto',
                cursor: el.style.cursor || 'auto',
                contentVisibility: el.style.contentVisibility || 'visible'
            };
        },
        addEventListener(type, fn) {
            if (!winListeners.has(type)) winListeners.set(type, []);
            winListeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const list = winListeners.get(type);
            if (!list) return;
            const idx = list.indexOf(fn);
            if (idx !== -1) list.splice(idx, 1);
        },
        dispatchEvent() {},
        CustomEvent: function(name, init) {
            this.type = name;
            this.detail = init ? init.detail : null;
        },
        MouseEvent: function(name, init) {
            this.type = name;
            this.init = init;
        }
    };
    windowObj.window = windowObj;

    const context = vm.createContext({
        window: windowObj,
        document: mockDocument,
        Set,
        Math,
        CustomEvent: windowObj.CustomEvent,
        MouseEvent: windowObj.MouseEvent
    });

    vm.runInContext(hinterSrc, context);

    function getBadges() {
        return hintLayer ? hintLayer.children : [];
    }

    function dispatchDocEvent(type, eventObj) {
        const list = [...(docListeners.get(type) || [])];
        for (const fn of list) {
            fn(eventObj);
        }
    }

    return {
        windowObj,
        mockDocument,
        body,
        MockElement,
        setElementFromPoint(fn) {
            elementFromPointImpl = fn;
        },
        getBadges,
        getHintLayer: () => hintLayer,
        dispatchDocEvent
    };
}

function makeKeyEvent(key, code, isTrusted = true) {
    let defaultPrevented = false;
    let propagationStopped = false;
    let immediateStopped = false;
    return {
        key,
        code,
        isTrusted,
        preventDefault() { defaultPrevented = true; },
        stopPropagation() { propagationStopped = true; },
        stopImmediatePropagation() { immediateStopped = true; },
        get defaultPrevented() { return defaultPrevented; },
        get propagationStopped() { return propagationStopped; },
        get immediateStopped() { return immediateStopped; }
    };
}

// 1. Ancestor opacity: 0 container hiding child button (opacity: 1) yields zero hints
{
    const env = createMockEnvironment();
    const toolbar = new env.MockElement('div', {
        style: { opacity: '0' },
        rect: { left: 100, top: 100, right: 200, bottom: 130, width: 100, height: 30 }
    });
    const btn = new env.MockElement('button', {
        style: { opacity: '1' },
        rect: { left: 110, top: 102, right: 140, bottom: 128, width: 30, height: 26 }
    });
    toolbar.appendChild(btn);
    env.body.appendChild(toolbar);
    env.setElementFromPoint(() => btn);

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 0, 'Ancestor opacity: 0 must prune child buttons');
}

// 2. pointer-events: none element yields zero hints
{
    const env = createMockEnvironment();
    const btn = new env.MockElement('button', {
        style: { pointerEvents: 'none' },
        rect: { left: 20, top: 20, right: 100, bottom: 50, width: 80, height: 30 }
    });
    env.body.appendChild(btn);
    env.setElementFromPoint(() => btn);

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 0, 'pointer-events: none element must not receive a hint');
}

// 3. checkVisibility() returning false yields zero hints
{
    const env = createMockEnvironment();
    const btn = new env.MockElement('button', {
        checkVisibility: false,
        rect: { left: 20, top: 20, right: 100, bottom: 50, width: 80, height: 30 }
    });
    env.body.appendChild(btn);
    env.setElementFromPoint(() => btn);

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 0, 'checkVisibility() === false must suppress hint');
}

// 4a. Reddit <shreddit-post> slotted title under stretched sibling link / shadow host receives hints
{
    const env = createMockEnvironment();
    const postHost = new env.MockElement('shreddit-post', {
        rect: { left: 260, top: 120, right: 900, bottom: 260, width: 640, height: 140 }
    });
    const fullPostLink = new env.MockElement('a', {
        attrs: { href: '/r/browsers/comments/1', slot: 'full-post-link' },
        rect: { left: 260, top: 120, right: 900, bottom: 260, width: 640, height: 140 }
    });
    const titleLink = new env.MockElement('a', {
        attrs: { href: '/r/browsers/comments/1', slot: 'title' },
        rect: { left: 276, top: 150, right: 650, bottom: 174, width: 374, height: 24 }
    });
    postHost.appendChild(fullPostLink);
    postHost.appendChild(titleLink);
    env.body.appendChild(postHost);
    env.setElementFromPoint(() => postHost);

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 2, 'Slotted title link and full-post-link must both receive hints');
}

// 4b. Reddit <button> with inner <span style="cursor: pointer"> produces 1 hint on <button>
{
    const env = createMockEnvironment();
    const joinBtn = new env.MockElement('button', {
        style: { cursor: 'default' },
        rect: { left: 420, top: 210, right: 480, bottom: 238, width: 60, height: 28 }
    });
    const innerSpan = new env.MockElement('span', {
        style: { cursor: 'pointer' },
        rect: { left: 432, top: 216, right: 468, bottom: 232, width: 36, height: 16 }
    });
    joinBtn.appendChild(innerSpan);
    env.body.appendChild(joinBtn);

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 1, 'Button containing cursor: pointer span must produce 1 hint');
    assert(env.getBadges()[0].style.cssText.includes('left: 420px'), 'Hint badge must be placed on the button');
}

// 4c. Decorative <div style="cursor: pointer"> without ARIA list/row/tabindex/label role produces 0 hints
{
    const env = createMockEnvironment();
    const decorativeDiv = new env.MockElement('div', {
        style: { cursor: 'pointer' },
        rect: { left: 800, top: 500, right: 860, bottom: 540, width: 60, height: 40 }
    });
    env.body.appendChild(decorativeDiv);

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 0, 'Decorative cursor: pointer div without ARIA role must not be hinted');
}

// 5. Discord-style server rail with [role="treeitem"][tabindex="0"] and [tabindex="-1"] hints both items
{
    const env = createMockEnvironment();
    const server1 = new env.MockElement('div', {
        attrs: { role: 'treeitem', tabindex: '0' },
        rect: { left: 12, top: 72, right: 60, bottom: 120, width: 48, height: 48 }
    });
    const server2 = new env.MockElement('div', {
        attrs: { role: 'treeitem', tabindex: '-1' },
        rect: { left: 12, top: 130, right: 60, bottom: 178, width: 48, height: 48 }
    });
    env.body.appendChild(server1);
    env.body.appendChild(server2);
    env.setElementFromPoint((x, y) => (y < 125 ? server1 : server2));

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 2, 'Both active and roving tabindex="-1" treeitems must be hinted');
}

// 6. Discord-style cursor: pointer row with child span inheriting cursor: pointer produces 1 hint
{
    const env = createMockEnvironment();
    const memberRow = new env.MockElement('div', {
        attrs: { role: 'listitem', tabindex: '-1' },
        style: { cursor: 'pointer' },
        rect: { left: 1000, top: 200, right: 1200, bottom: 240, width: 200, height: 40 }
    });
    const childSpan = new env.MockElement('span', {
        style: { cursor: 'pointer' },
        rect: { left: 1040, top: 208, right: 1150, bottom: 230, width: 110, height: 22 }
    });
    memberRow.appendChild(childSpan);
    env.body.appendChild(memberRow);
    env.setElementFromPoint(() => childSpan);

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 1, 'cursor: pointer row with child inheriting cursor: pointer must produce 1 hint');
    assert(env.getBadges()[0].style.cssText.includes('left: 1000px'), 'Hint badge must be positioned on the parent row');
}

// 7. Wrapper <div role="listitem" style="cursor: pointer"> containing semantic <a href> keeps only semantic <a>
{
    const env = createMockEnvironment();
    const wrapper = new env.MockElement('div', {
        attrs: { role: 'listitem' },
        style: { cursor: 'pointer' },
        rect: { left: 300, top: 200, right: 500, bottom: 260, width: 200, height: 60 }
    });
    const anchor = new env.MockElement('a', {
        attrs: { href: 'https://example.com' },
        rect: { left: 310, top: 210, right: 420, bottom: 230, width: 110, height: 20 }
    });
    wrapper.appendChild(anchor);
    env.body.appendChild(wrapper);
    env.setElementFromPoint((x, y) => (y < 235 ? anchor : wrapper));

    let glanceDetail = null;
    env.windowObj.dispatchEvent = (evt) => {
        if (evt.type === 'mise-glance-request') glanceDetail = evt.detail;
    };

    env.windowObj.toggleHints({ mode: 'glance', token: 'tok-1' });
    assert.equal(env.getBadges().length, 1, 'Wrapper div around semantic <a> must yield only the semantic <a>');
    const code = env.getBadges()[0].dataset.code;
    env.dispatchDocEvent('keydown', makeKeyEvent(code, 'Key' + code.toUpperCase(), true));
    assert.equal(glanceDetail && glanceDetail.url, 'https://example.com', 'Glance mode must resolve href from semantic <a>');
}

// 8. Open Shadow DOM button receives a hint and respects shadowRoot.elementFromPoint
{
    const env = createMockEnvironment();
    const host = new env.MockElement('div', {
        rect: { left: 400, top: 300, right: 520, bottom: 350, width: 120, height: 50 }
    });
    const shadowBtn = new env.MockElement('button', {
        rect: { left: 410, top: 310, right: 510, bottom: 340, width: 100, height: 30 }
    });
    const shadowRoot = new env.MockElement('shadow-root', {
        rect: { left: 400, top: 300, right: 520, bottom: 350, width: 120, height: 50 }
    });
    shadowRoot.nodeType = 11;
    shadowRoot.isShadowRoot = true;
    shadowRoot.host = host;
    shadowRoot.elementFromPoint = () => shadowBtn;
    shadowRoot.appendChild(shadowBtn);
    host.shadowRoot = shadowRoot;
    env.body.appendChild(host);

    env.windowObj.toggleHints();
    assert.equal(env.getBadges().length, 1, 'Open Shadow DOM button must receive a hint');
}

// 9. hinter.js traps keyup during active hints, swallows trailing keyup after cleanup(), and gates on e.isTrusted
{
    const env = createMockEnvironment();
    const btn1 = new env.MockElement('button', {
        rect: { left: 10, top: 10, right: 50, bottom: 30, width: 40, height: 20 }
    });
    const btn2 = new env.MockElement('button', {
        rect: { left: 10, top: 50, right: 50, bottom: 70, width: 40, height: 20 }
    });
    env.body.appendChild(btn1);
    env.body.appendChild(btn2);
    env.setElementFromPoint((x, y) => (y < 40 ? btn1 : btn2));

    env.windowObj.toggleHints();
    const code1 = env.getBadges()[0].dataset.code;

    // Untrusted keyup must be ignored
    const untrustedKeyup = makeKeyEvent('k', 'KeyK', false);
    env.dispatchDocEvent('keyup', untrustedKeyup);
    assert.equal(untrustedKeyup.defaultPrevented, false, 'Untrusted keyup must not be trapped');

    // Trusted non-hint keydown + keyup while hints are open
    const otherDown = makeKeyEvent('j', 'KeyJ', true);
    env.dispatchDocEvent('keydown', otherDown);
    assert.equal(otherDown.defaultPrevented, true, 'Trusted non-hint keydown must be trapped');
    const otherUp = makeKeyEvent('j', 'KeyJ', true);
    env.dispatchDocEvent('keyup', otherUp);
    assert.equal(otherUp.defaultPrevented, true, 'Trusted keyup during active hints must be trapped');

    // Activate hint: cleanup() removes layer, then trailing keyup must still be swallowed once
    const activateDown = makeKeyEvent(code1, 'Key' + code1.toUpperCase(), true);
    env.dispatchDocEvent('keydown', activateDown);
    assert.equal(env.getHintLayer(), null, 'Hint layer must close on activation');
    assert.equal(btn1._clicked, 1, 'Target button must be clicked');

    const trailingUp = makeKeyEvent(code1, 'Key' + code1.toUpperCase(), true);
    env.dispatchDocEvent('keyup', trailingUp);
    assert.equal(trailingUp.defaultPrevented, true, 'Trailing keyup of activating key must be swallowed after cleanup');

    const subsequentUp = makeKeyEvent(code1, 'Key' + code1.toUpperCase(), true);
    env.dispatchDocEvent('keyup', subsequentUp);
    assert.equal(subsequentUp.defaultPrevented, false, 'Subsequent unrelated keyup must pass through');
}

// 10. webview-preload.js defines consumedNormalKeys, records in consumeEvent, and registers trusted keyup + blur reset
{
    assert(preloadSrc.includes('const consumedNormalKeys = new Set();'), 'webview-preload.js must declare consumedNormalKeys');
    const consumeIdx = preloadSrc.indexOf('function consumeEvent(evt)');
    assert(consumeIdx !== -1 && preloadSrc.slice(consumeIdx, consumeIdx + 220).includes('consumedNormalKeys.add(keyId)'), 'consumeEvent must record consumed keys');
    const keyupIdx = preloadSrc.indexOf("window.addEventListener('keyup'");
    assert(keyupIdx !== -1, 'webview-preload.js must register a window keyup listener');
    const keyupSlice = preloadSrc.slice(keyupIdx, keyupIdx + 360);
    assert(keyupSlice.includes('e.isTrusted') && keyupSlice.includes('consumedNormalKeys.has(keyId)') && keyupSlice.includes('consumedNormalKeys.delete(keyId)'), 'webview-preload.js keyup listener must verify e.isTrusted and consume tracked keys');
    assert(preloadSrc.includes('consumedNormalKeys.clear()'), 'webview-preload.js must clear consumedNormalKeys on blur');
}

console.log('✓ All 10 Link Hints visibility, ARIA, and keyup suppression tests passed');
