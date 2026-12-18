(function() {
    if (window.hasHinter) return;
    window.hasHinter = true;

    // Preserved left-hand cluster: avoids standard hjkl and vim navigation keys
    const charset = ['q', 'w', 'e', 'a', 's', 'd', 'z', 'x', 'c', 'r', 'f', 'v'];

    const SEMANTIC_SELECTOR = 'a, button, input, textarea, select, details, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="treeitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], [contenteditable="true"], [tabindex]:not([tabindex="-1"]), [onclick]';
    const SKIP_SUBTREE_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE']);
    const SKIP_POINTER_TAGS = new Set(['HTML', 'BODY', 'SVG', 'PATH', 'G', 'CIRCLE', 'RECT', 'LINE', 'POLYGON', 'POLYLINE', 'ELLIPSE', 'DEFS', 'CLIPPATH', 'MASK', 'USE', 'STOP', 'LINEARGRADIENT', 'RADIALGRADIENT', 'SYMBOL', 'FILTER', 'DESC', 'BR', 'HR', 'WBR', 'SOURCE', 'TRACK', 'PARAM', 'IFRAME']);

    const suppressedKeyups = new Set();

    document.addEventListener('keyup', (e) => {
        if (!e || !e.isTrusted) return;
        const keyId = e.code || e.key;
        if (document.getElementById('mise-hint-layer') || (keyId && suppressedKeyups.has(keyId))) {
            if (keyId) suppressedKeyups.delete(keyId);
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
        }
    }, true);

    window.addEventListener('blur', () => suppressedKeyups.clear());

    function isElementHiddenByStyle(el, style) {
        if (style) {
            if (
                style.display === 'none' ||
                style.visibility === 'hidden' ||
                style.visibility === 'collapse' ||
                parseFloat(style.opacity) === 0 ||
                style.pointerEvents === 'none'
            ) {
                return true;
            }
        }
        if (typeof el.checkVisibility === 'function') {
            try {
                if (!el.checkVisibility({
                    checkOpacity: true,
                    checkVisibilityCSS: true,
                    opacityProperty: true,
                    visibilityProperty: true,
                    contentVisibilityAuto: true
                })) {
                    return true;
                }
            } catch (err) {}
        }
        return false;
    }

    function isRelatedAcrossShadow(container, target) {
        if (!container || !target) return false;
        if (container === target) return true;
        if (typeof container.contains === 'function' && container.contains(target)) {
            return true;
        }
        let cur = target;
        while (cur) {
            if (cur === container) return true;
            cur = cur.parentNode || cur.host;
        }
        return false;
    }

    function getVisibleRect(el) {
        if (typeof el.getBoundingClientRect !== 'function') return null;
        let rect = el.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return null;

        if (typeof el.getClientRects === 'function') {
            const clientRects = el.getClientRects();
            if (clientRects && clientRects.length > 1) {
                for (let i = 0; i < clientRects.length; i++) {
                    const cr = clientRects[i];
                    if (
                        cr.width > 0 && cr.height > 0 &&
                        cr.bottom > 0 && cr.top < window.innerHeight &&
                        cr.right > 0 && cr.left < window.innerWidth
                    ) {
                        rect = cr;
                        break;
                    }
                }
            }
        }

        const left = Math.max(0, rect.left);
        const top = Math.max(0, rect.top);
        const right = Math.min(window.innerWidth, rect.right);
        const bottom = Math.min(window.innerHeight, rect.bottom);
        const width = right - left;
        const height = bottom - top;

        if (width < 2 || height < 2) return null;
        return { left, top, right, bottom, width, height };
    }

    function isElementVisibleAtPoint(el, visRect) {
        const rootNode = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
        const hitRoot = (rootNode && typeof rootNode.elementFromPoint === 'function') ? rootNode : document;
        if (typeof hitRoot.elementFromPoint !== 'function') return true;

        const cx = visRect.left + visRect.width / 2;
        const cy = visRect.top + visRect.height / 2;
        const hit = hitRoot.elementFromPoint(cx, cy);
        if (hit) {
            if (isRelatedAcrossShadow(el, hit)) return true;
            if (
                el.id &&
                hit.tagName &&
                hit.tagName.toUpperCase() === 'LABEL' &&
                typeof hit.getAttribute === 'function' &&
                hit.getAttribute('for') === el.id
            ) {
                return true;
            }
        }

        const ix = visRect.left + Math.min(4, visRect.width / 4);
        const iy = visRect.top + Math.min(4, visRect.height / 4);
        const insetHit = hitRoot.elementFromPoint(ix, iy);
        return !!(insetHit && isRelatedAcrossShadow(el, insetHit));
    }

    function collectInteractiveElements(root) {
        const semantic = [];
        const pointer = [];

        function traverse(node, parentCursorPointer) {
            if (!node) return;
            let nextCursorPointer = parentCursorPointer;

            if (node.nodeType === 1) {
                const tag = node.tagName ? node.tagName.toUpperCase() : '';
                if (SKIP_SUBTREE_TAGS.has(tag)) return;

                let style = null;
                try {
                    style = window.getComputedStyle(node);
                } catch (err) {}

                // Prune subtrees hidden at container level (for example hover-only toolbars)
                if (style && (style.display === 'none' || parseFloat(style.opacity) === 0 || style.contentVisibility === 'hidden')) {
                    return;
                }

                const isPointer = !!(style && style.cursor === 'pointer');
                const isSemantic = !!(node.matches && node.matches(SEMANTIC_SELECTOR));

                if (isSemantic) {
                    if (!isElementHiddenByStyle(node, style)) {
                        semantic.push(node);
                    }
                } else if (isPointer && !parentCursorPointer && !SKIP_POINTER_TAGS.has(tag)) {
                    if (!isElementHiddenByStyle(node, style)) {
                        pointer.push(node);
                    }
                }

                nextCursorPointer = isPointer;

                // Recursively penetrate open shadow roots in Web Components
                if (node.shadowRoot) {
                    traverse(node.shadowRoot, nextCursorPointer);
                }
            }

            let child = node.firstElementChild;
            while (child) {
                traverse(child, nextCursorPointer);
                child = child.nextElementSibling;
            }
        }

        traverse(root, false);
        return { semantic, pointer };
    }

    function generateHintCodes(count, alphabet) {
        const base = alphabet.length;
        let len = 1;
        let maxCombos = base;
        while (maxCombos < count) {
            len++;
            maxCombos = Math.pow(base, len);
        }

        const codes = [];
        for (let i = 0; i < count; i++) {
            let code = '';
            let num = i;
            for (let pos = len - 1; pos >= 0; pos--) {
                const digit = Math.floor(num / Math.pow(base, pos)) % base;
                code += alphabet[digit];
            }
            codes.push(code);
        }
        return { codes, codeLength: len };
    }

    window.toggleHints = function(options) {
        const mode = (typeof options === 'string') ? options : (options && options.mode ? options.mode : 'click');
        const existing = document.getElementById('mise-hint-layer');
        if (existing) {
            const currentMode = existing.dataset.mode || 'click';
            if (typeof window.hintCleanup === 'function') {
                window.hintCleanup();
            } else {
                existing.remove();
                if (window.hintKeyListener) {
                    document.removeEventListener('keydown', window.hintKeyListener, true);
                }
            }
            if (currentMode === mode) {
                return;
            }
        }

        const { semantic, pointer } = collectInteractiveElements(document);

        const visible = [];
        const seenRects = [];

        function isDuplicateRect(rect) {
            return seenRects.some(r =>
                Math.abs(r.left - rect.left) < 5 &&
                Math.abs(r.top - rect.top) < 5 &&
                Math.abs(r.width - rect.width) < 5 &&
                Math.abs(r.height - rect.height) < 5
            );
        }

        // Pass 1: Semantic interactive elements take precedence over wrapper containers
        semantic.forEach(el => {
            const visRect = getVisibleRect(el);
            if (!visRect) return;
            if (!isElementVisibleAtPoint(el, visRect)) return;
            if (!isDuplicateRect(visRect)) {
                seenRects.push(visRect);
                visible.push({ el, rect: visRect });
            }
        });

        // Pass 2: Fallback clickable rows styled with cursor: pointer
        pointer.forEach(el => {
            const visRect = getVisibleRect(el);
            if (!visRect) return;
            if (visRect.width > window.innerWidth * 0.8 && visRect.height > window.innerHeight * 0.5) return;
            if (visible.some(v => el !== v.el && isRelatedAcrossShadow(el, v.el))) return;
            if (!isElementVisibleAtPoint(el, visRect)) return;
            if (!isDuplicateRect(visRect)) {
                seenRects.push(visRect);
                visible.push({ el, rect: visRect });
            }
        });

        if (visible.length === 0) return;

        const layer = document.createElement('div');
        layer.id = 'mise-hint-layer';
        layer.dataset.mode = mode;
        layer.style.cssText = 'position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 2147483647;';
        document.documentElement.appendChild(layer);

        const { codes, codeLength } = generateHintCodes(visible.length, charset);
        const activeHints = {};
        const badgeElements = [];
        let keysPressed = "";
        const baseBg = mode === 'glance' ? '#bb9af7' : '#2ac3de';

        visible.forEach((item, index) => {
            const code = codes[index];
            activeHints[code] = item.el;

            const badge = document.createElement('div');
            badge.textContent = code;
            badge.dataset.code = code;
            badge.style.cssText = `
                position: fixed; left: ${Math.round(item.rect.left)}px; top: ${Math.round(item.rect.top)}px;
                background: ${baseBg}; color: #1a1b26; padding: 2px 5px; font-size: 12px;
                line-height: 14px; font-weight: 800; border-radius: 3px; z-index: 2147483647;
                font-family: monospace; text-transform: uppercase; border: 1px solid #1a1b26;
                box-shadow: 0 2px 4px rgba(0,0,0,0.4); pointer-events: none; transition: opacity 0.1s ease;
            `;
            layer.appendChild(badge);
            badgeElements.push(badge);
        });

        function cleanup() {
            layer.remove();
            document.removeEventListener('keydown', window.hintKeyListener, true);
            window.removeEventListener('resize', cleanup, true);
            window.removeEventListener('scroll', cleanup, true);
            document.removeEventListener('fullscreenchange', cleanup, true);
            window.hintCleanup = null;
        }

        window.hintCleanup = cleanup;
        window.addEventListener('resize', cleanup, { once: true, capture: true });
        window.addEventListener('scroll', cleanup, { once: true, capture: true });
        document.addEventListener('fullscreenchange', cleanup, { once: true, capture: true });

        function updateBadgeHighlighting() {
            badgeElements.forEach(b => {
                const bCode = b.dataset.code;
                if (!keysPressed || bCode.startsWith(keysPressed)) {
                    b.style.opacity = '1';
                    b.style.background = keysPressed ? '#ff9e64' : baseBg;
                } else {
                    b.style.opacity = '0.2';
                    b.style.background = baseBg;
                }
            });
        }

        window.hintKeyListener = function(e) {
            if (!e || !e.isTrusted) return;
            const keyId = e.code || e.key;
            if (keyId) suppressedKeyups.add(keyId);

            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
                cleanup();
                return;
            }

            if (e.key === 'Backspace') {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
                if (keysPressed.length > 0) {
                    keysPressed = keysPressed.slice(0, -1);
                    updateBadgeHighlighting();
                }
                return;
            }

            const key = e.key.toLowerCase();
            if (charset.includes(key)) {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
                keysPressed += key;

                updateBadgeHighlighting();

                if (activeHints[keysPressed]) {
                    const target = activeHints[keysPressed];
                    cleanup();

                    if (mode === 'glance') {
                        let linkUrl = target.href || (target.getAttribute && target.getAttribute('href')) || '';
                        if (!linkUrl && typeof target.closest === 'function') {
                            const parentAnchor = target.closest('a[href]');
                            if (parentAnchor) linkUrl = parentAnchor.href;
                        }
                        if (!linkUrl && target.getAttribute) {
                            linkUrl = target.getAttribute('data-href') || target.getAttribute('data-url') || '';
                        }
                        if (linkUrl) {
                            const glanceToken = (options && typeof options.token === 'string') ? options.token : '';
                            window.dispatchEvent(new CustomEvent('mise-glance-request', { detail: { url: linkUrl, token: glanceToken } }));
                            return;
                        }
                    }

                    if (typeof target.click === 'function') {
                        target.click();
                    } else {
                        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                    }
                    if (typeof target.focus === 'function') {
                        target.focus();
                    }
                } else if (keysPressed.length >= codeLength) {
                    keysPressed = "";
                    updateBadgeHighlighting();
                }
            } else {
                // Trap any other non-hint keystroke so it does not trigger underlying page or Vim navigation
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
            }
        };

        document.addEventListener('keydown', window.hintKeyListener, true);
    };
})();
