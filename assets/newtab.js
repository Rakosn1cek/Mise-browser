(function() {
    const isMac = navigator.platform.toUpperCase().includes('MAC') ||
                  (navigator.userAgentData && navigator.userAgentData.platform === 'macOS');

    function formatShortcut(spec, useMac) {
        const modKey = useMac ? '⌘' : 'Ctrl';
        const altKey = useMac ? '⌥' : 'Alt';
        const shiftKey = useMac ? '⇧' : 'Shift';
        const tokens = String(spec || '').split('+').filter(Boolean);
        const mapped = tokens.map((tok) => {
            const low = tok.toLowerCase();
            if (low === 'mod') return modKey;
            if (low === 'alt') return altKey;
            if (low === 'shift') return shiftKey;
            return tok.length === 1 ? tok.toUpperCase() : tok;
        });
        return useMac ? mapped.join('') : mapped.join('+');
    }

    window.__miseApplyPlatformKeys = function(forceMac) {
        const useMac = typeof forceMac === 'boolean' ? forceMac : isMac;
        const keycaps = document.querySelectorAll('kbd[data-key]');
        for (let i = 0; i < keycaps.length; i += 1) {
            const el = keycaps[i];
            const spec = el.getAttribute('data-key');
            if (spec) {
                el.textContent = formatShortcut(spec, useMac);
            }
        }
    };

    window.__miseUpdateNewTabContext = function(ctx) {
        if (!ctx || typeof ctx !== 'object') return;

        const nameEl = document.getElementById('ws-name');
        const glyphEl = document.getElementById('ws-glyph');
        const partEl = document.getElementById('telemetry-partition');
        const sleepEl = document.getElementById('telemetry-sleep');
        const memEl = document.getElementById('telemetry-memory');
        const isoEl = document.getElementById('telemetry-isolation');

        if (nameEl && typeof ctx.workspaceName === 'string' && ctx.workspaceName) {
            nameEl.textContent = ctx.workspaceName;
        }
        if (glyphEl) {
            if (typeof ctx.glyph === 'string' && ctx.glyph) {
                glyphEl.textContent = ctx.glyph;
            }
            if (typeof ctx.color === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(ctx.color)) {
                glyphEl.style.borderColor = ctx.color;
                glyphEl.style.color = ctx.color;
            }
        }
        if (partEl && typeof ctx.partition === 'string' && ctx.partition) {
            partEl.textContent = ctx.partition;
        }
        if (sleepEl && typeof ctx.sleepingCount === 'number') {
            const count = Math.max(0, Math.floor(ctx.sleepingCount));
            sleepEl.textContent = count === 1 ? '1 tab asleep' : count + ' tabs asleep';
        }
        if (memEl && typeof ctx.memorySavedMB === 'number') {
            const saved = Math.max(0, Math.floor(ctx.memorySavedMB));
            memEl.textContent = '~' + saved + ' MB';
        }
        if (isoEl && typeof ctx.cookieIsolation === 'string' && ctx.cookieIsolation) {
            isoEl.textContent = ctx.cookieIsolation;
            isoEl.classList.toggle('is-private', !!ctx.isPrivate);
            isoEl.classList.toggle('is-active', !ctx.isPrivate);
        }
        if (typeof ctx.theme === 'string') {
            document.body.classList.toggle('light-mode', ctx.theme === 'light');
        }
    };

    function dispatchNewTabAction(action, value) {
        window.dispatchEvent(new CustomEvent('mise-newtab-action', {
            detail: { action: action, value: value || '' }
        }));
    }

    window.__miseApplyPlatformKeys();

    const params = new URLSearchParams(window.location.search);
    const initialCtx = {};
    if (params.get('ws')) initialCtx.workspaceName = params.get('ws');
    if (params.get('glyph')) initialCtx.glyph = params.get('glyph');
    if (params.get('color')) initialCtx.color = params.get('color');
    if (params.get('partition')) initialCtx.partition = params.get('partition');
    if (params.get('theme')) initialCtx.theme = params.get('theme');
    if (Object.keys(initialCtx).length > 0) {
        window.__miseUpdateNewTabContext(initialCtx);
    }

    const form = document.getElementById('newtab-search-form');
    const input = document.getElementById('newtab-search-input');

    if (form && input) {
        form.addEventListener('submit', function(e) {
            e.preventDefault();
            const trimmed = input.value.trim();
            if (trimmed) {
                dispatchNewTabAction('navigate', trimmed);
            }
        });

        input.addEventListener('input', function() {
            if (input.value === '/') {
                input.value = '';
                dispatchNewTabAction('quick-action', 'toggle-palette');
            }
        });

        input.addEventListener('keydown', function(e) {
            if (e.key === 'ArrowDown' || e.key === 'Tab') {
                e.preventDefault();
                dispatchNewTabAction('focus-address', input.value);
            }
        });
    }

    const actionBtns = document.querySelectorAll('.quick-action-btn');
    for (let i = 0; i < actionBtns.length; i += 1) {
        actionBtns[i].addEventListener('click', function() {
            const act = this.getAttribute('data-action');
            if (act) {
                dispatchNewTabAction('quick-action', act);
            }
        });
    }

    const bangItems = document.querySelectorAll('.bang-item');
    for (let i = 0; i < bangItems.length; i += 1) {
        bangItems[i].addEventListener('click', function() {
            const prefix = this.getAttribute('data-prefix') || '';
            if (input) {
                input.value = prefix;
                input.focus();
                if (typeof input.setSelectionRange === 'function') {
                    input.setSelectionRange(prefix.length, prefix.length);
                }
            }
        });
    }
})();
