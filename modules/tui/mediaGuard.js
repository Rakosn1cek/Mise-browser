// modules/tui/mediaGuard.js
// Guest webview runtime script for autoplay blocking, thumbnail preservation, and Tier 2 navigation

export function buildTuiMediaGuardScript(options = {}) {
    const config = {
        mediaSelectors: Array.isArray(options.mediaSelectors) ? options.mediaSelectors : [],
        itemSelector: typeof options.itemSelector === 'string' ? options.itemSelector : '',
        searchSelector: typeof options.searchSelector === 'string' ? options.searchSelector : '',
        isLightMode: Boolean(options.isLightMode)
    };

    return `(function() {
    var cfg = ${JSON.stringify(config)};
    var rt = window.__miseTuiRuntime;

    function isEditableTarget(el) {
        if (!el || el === document.body || el === document.documentElement) return false;
        var tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (el.isContentEditable) return true;
        return typeof el.closest === 'function' && !!el.closest('[contenteditable="true"], [role="textbox"]');
    }

    function collectMediaElements(root) {
        var found = [];
        var seen = new Set();
        var selectors = ['video', 'audio'].concat(rt.config.mediaSelectors || []);

        function addEl(el) {
            if (!el || seen.has(el)) return;
            seen.add(el);
            found.push(el);
        }

        function scanNode(node) {
            if (!node || typeof node.querySelectorAll !== 'function') return;
            for (var i = 0; i < selectors.length; i++) {
                try {
                    var list = node.querySelectorAll(selectors[i]);
                    for (var j = 0; j < list.length; j++) addEl(list[j]);
                } catch (_) {}
            }
            // Traverse open shadow roots for custom video players (e.g. shreddit-player)
            try {
                var customHosts = node.querySelectorAll('shreddit-player, shreddit-player-2, media-telemetry-observer');
                for (var k = 0; k < customHosts.length; k++) {
                    if (customHosts[k].shadowRoot) scanNode(customHosts[k].shadowRoot);
                }
            } catch (_) {}
        }

        scanNode(root || document);
        if (root && root.shadowRoot) scanNode(root.shadowRoot);
        return found;
    }

    function isUserAllowed(el) {
        if (navigator.userActivation && navigator.userActivation.isActive) return true;
        if (el && el.__miseTuiAllowPlayUntil && el.__miseTuiAllowPlayUntil > Date.now()) return true;
        return false;
    }

    function injectShadowSearchStyles() {
        if (!rt || !rt.active || typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
        var light = Boolean(rt.config && rt.config.isLightMode);
        var bg = light ? '#eaecf0' : '#16161e';
        var fg = light ? '#1f2335' : '#c0caf5';
        var border = light ? '#b8c0d4' : '#3b4261';
        var cssText = '*, input, form, div { border-radius: 0 !important; font-family: ui-monospace, "JetBrains Mono", "Fira Code", monospace !important; } '
            + 'form, .input-container, label, input { background-color: ' + bg + ' !important; color: ' + fg + ' !important; border-color: ' + border + ' !important; box-shadow: none !important; } '
            + 'form, .input-container { border: 1px solid ' + border + ' !important; }';
        try {
            var hosts = document.querySelectorAll('reddit-search-large, faceplate-search-input');
            for (var i = 0; i < hosts.length; i++) {
                var sr = hosts[i] && hosts[i].shadowRoot;
                if (!sr) continue;
                var existing = sr.querySelector('style[data-mise-tui-shadow="1"]');
                if (!existing && typeof document.createElement === 'function') {
                    var styleEl = document.createElement('style');
                    styleEl.setAttribute('data-mise-tui-shadow', '1');
                    styleEl.textContent = cssText;
                    sr.appendChild(styleEl);
                } else if (existing && existing.textContent !== cssText) {
                    existing.textContent = cssText;
                }
            }
        } catch (_) {}
    }

    function fixBrightCtaButtons() {
        if (!rt || !rt.active || (rt.config && rt.config.isLightMode)) return;
        if (typeof window.getComputedStyle !== 'function' || typeof document.querySelectorAll !== 'function') return;
        try {
            var btns = document.querySelectorAll('button, a, [role="button"]');
            for (var i = 0; i < btns.length; i++) {
                var el = btns[i];
                if (!el || (typeof el.getAttribute === 'function' && el.getAttribute('data-mise-tui-cta') === '1')) continue;
                var bg = window.getComputedStyle(el).backgroundColor;
                if (!bg || bg === 'transparent') continue;
                var m = bg.match(/rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/i);
                if (!m) continue;
                var alpha = m[4] !== undefined ? parseFloat(m[4]) : 1;
                if (alpha < 0.5) continue;
                var lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
                if (lum > 170 && typeof el.setAttribute === 'function') {
                    el.setAttribute('data-mise-tui-cta', '1');
                }
            }
        } catch (_) {}
    }

    function enforceMediaGuard() {
        if (!rt || !rt.active) return;
        injectShadowSearchStyles();
        fixBrightCtaButtons();
        var list = collectMediaElements(document);
        for (var i = 0; i < list.length; i++) {
            var el = list[i];
            try {
                if (typeof el.hasAttribute === 'function' && el.hasAttribute('autoplay')) {
                    el.removeAttribute('autoplay');
                }
                if ('autoplay' in el) el.autoplay = false;
                if ('preload' in el && (!el.preload || el.preload === 'auto')) {
                    el.preload = 'metadata';
                }
                if (!el.paused && typeof el.pause === 'function' && !isUserAllowed(el)) {
                    el.pause();
                    if (el.loop) el.loop = false;
                }
            } catch (_) {}
        }
    }

    function scheduleEnforce() {
        if (!rt || !rt.active || rt.enforceScheduled) return;
        rt.enforceScheduled = true;
        Promise.resolve().then(function() {
            rt.enforceScheduled = false;
            enforceMediaGuard();
        });
    }

    function allowMediaTree(target) {
        if (!target) return;
        var now = Date.now() + 1500;
        var container = (typeof target.closest === 'function')
            ? target.closest('shreddit-player, shreddit-player-2, [data-testid="videoPlayer"], [data-testid="videoComponent"], video, audio')
            : null;
        var scope = container || target;
        if (scope.tagName === 'VIDEO' || scope.tagName === 'AUDIO') {
            scope.__miseTuiAllowPlayUntil = now;
        }
        var nested = collectMediaElements(scope);
        for (var i = 0; i < nested.length; i++) {
            nested[i].__miseTuiAllowPlayUntil = now;
        }
    }

    function getVisibleItems() {
        if (!rt.config.itemSelector) return [];
        try {
            var nodes = Array.from(document.querySelectorAll(rt.config.itemSelector));
            return nodes.filter(function(el) {
                return el && el.offsetParent !== null;
            });
        } catch (_) {
            return [];
        }
    }

    function setFocusedItem(items, nextIdx) {
        if (!items.length) return;
        var clamped = Math.max(0, Math.min(items.length - 1, nextIdx));
        var prev = document.querySelector('[data-mise-tui-focused="true"]');
        if (prev && prev !== items[clamped]) {
            prev.removeAttribute('data-mise-tui-focused');
        }
        var target = items[clamped];
        target.setAttribute('data-mise-tui-focused', 'true');
        if (typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ block: 'nearest' });
        }
    }

    if (rt) {
        rt.config = cfg;
        rt.active = true;
        if (typeof HTMLMediaElement !== 'undefined' && rt.guardedPlay && HTMLMediaElement.prototype.play !== rt.guardedPlay) {
            HTMLMediaElement.prototype.play = rt.guardedPlay;
        }
        enforceMediaGuard();
        return true;
    }

    rt = window.__miseTuiRuntime = {
        active: true,
        config: cfg,
        enforceScheduled: false,
        origPlay: (typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.prototype)
            ? HTMLMediaElement.prototype.play
            : null,
        guardedPlay: null,
        observer: null,
        onPointer: null,
        onKeyDown: null
    };

    if (typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.prototype && typeof rt.origPlay === 'function') {
        rt.guardedPlay = function() {
            if (rt.active && !isUserAllowed(this)) {
                try { this.pause(); } catch (_) {}
                return Promise.resolve();
            }
            return rt.origPlay.apply(this, arguments);
        };
        HTMLMediaElement.prototype.play = rt.guardedPlay;
    }

    rt.onPointer = function(e) {
        if (!rt.active || !e || !e.isTrusted) return;
        allowMediaTree(e.target);
    };

    rt.onKeyDown = function(e) {
        if (!rt.active || !e) return;
        if (e.key === 'Enter' || e.key === ' ') {
            allowMediaTree(e.target);
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'q' || e.key === 'F8' || e.key === 'F9') return;
        if (document.getElementById('mise-hint-layer')) return;
        if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;

        var key = e.key;
        if (key === '/' && rt.config.searchSelector) {
            try {
                var searchEl = document.querySelector(rt.config.searchSelector);
                if (searchEl && typeof searchEl.focus === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    searchEl.focus();
                    return;
                }
            } catch (_) {}
        }

        if (!rt.config.itemSelector) return;

        if (key === 'j' || key === 'k') {
            var items = getVisibleItems();
            if (!items.length) return;
            e.preventDefault();
            e.stopPropagation();
            var current = document.querySelector('[data-mise-tui-focused="true"]');
            var idx = current ? items.indexOf(current) : -1;
            var nextIdx = key === 'j' ? (idx + 1) : (idx <= 0 ? 0 : idx - 1);
            setFocusedItem(items, nextIdx);
            return;
        }

        if (key === 'Enter') {
            var focused = document.querySelector('[data-mise-tui-focused="true"]');
            if (focused && !focused.contains(document.activeElement)) {
                var link = focused.querySelector('a[href], button, [role="button"]');
                if (link && typeof link.click === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    link.click();
                }
            }
            return;
        }

        if (key === 'o') {
            var activeItem = document.querySelector('[data-mise-tui-focused="true"]');
            if (!activeItem) return;
            var vids = collectMediaElements(activeItem);
            var vid = vids.find(function(m) { return m.tagName === 'VIDEO'; });
            if (vid) {
                e.preventDefault();
                e.stopPropagation();
                if (vid.paused) {
                    vid.__miseTuiAllowPlayUntil = Date.now() + 1500;
                    vid.play().catch(function() {});
                } else {
                    vid.pause();
                }
            }
        }
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('pointerdown', rt.onPointer, true);
        document.addEventListener('click', rt.onPointer, true);
        document.addEventListener('keydown', rt.onKeyDown, true);
    }

    if (typeof MutationObserver === 'function' && document.documentElement) {
        rt.observer = new MutationObserver(scheduleEnforce);
        rt.observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    enforceMediaGuard();
    return true;
})()`;
}

export function buildTuiCleanupScript() {
    return `(function() {
    var rt = window.__miseTuiRuntime;
    if (!rt) return false;
    rt.active = false;
    if (rt.observer && typeof rt.observer.disconnect === 'function') {
        try { rt.observer.disconnect(); } catch (_) {}
        rt.observer = null;
    }
    if (typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.prototype && typeof rt.origPlay === 'function') {
        HTMLMediaElement.prototype.play = rt.origPlay;
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        if (rt.onPointer) {
            document.removeEventListener('pointerdown', rt.onPointer, true);
            document.removeEventListener('click', rt.onPointer, true);
        }
        if (rt.onKeyDown) {
            document.removeEventListener('keydown', rt.onKeyDown, true);
        }
    }
    try {
        var focused = document.querySelectorAll('[data-mise-tui-focused="true"]');
        for (var i = 0; i < focused.length; i++) {
            focused[i].removeAttribute('data-mise-tui-focused');
        }
        var ctas = document.querySelectorAll('[data-mise-tui-cta="1"]');
        for (var c = 0; c < ctas.length; c++) {
            ctas[c].removeAttribute('data-mise-tui-cta');
        }
        var hosts = document.querySelectorAll('reddit-search-large, faceplate-search-input');
        for (var j = 0; j < hosts.length; j++) {
            var sr = hosts[j] && hosts[j].shadowRoot;
            if (!sr) continue;
            var s = sr.querySelector('style[data-mise-tui-shadow="1"]');
            if (s) s.remove();
        }
    } catch (_) {}
    delete window.__miseTuiRuntime;
    return true;
})()`;
}
