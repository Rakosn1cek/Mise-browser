// modules/overlays/glanceWindow.js
// Floating window geometry, drag, resize, minimise, and maximise controller for Glance

const STORAGE_KEY = 'mise_glance_geometry';
const MIN_W = 360;
const MIN_H = 240;
const PILL_W = 320;
const HEADER_H = 40;

let mode = 'normal';
let geometry = null;
let win = null;
let bound = false;
let resizeHandler = null;
let onStateChange = null;

function isValidGeometry(g) {
    return Boolean(
        g && typeof g === 'object' &&
        Number.isFinite(g.left) && Number.isFinite(g.top) &&
        Number.isFinite(g.width) && Number.isFinite(g.height)
    );
}

function hasValidRef(g) {
    return Boolean(Number.isFinite(g?.refVw) && g.refVw > 0 && Number.isFinite(g?.refVh) && g.refVh > 0);
}

function notifyStateChange() {
    if (typeof onStateChange === 'function') {
        onStateChange({ mode, geometry: geometry ? { ...geometry } : null });
    }
}

function getViewportSize() {
    const vw = typeof window !== 'undefined' && typeof window.innerWidth === 'number' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' && typeof window.innerHeight === 'number' ? window.innerHeight : 800;
    return { vw, vh };
}

function getContentAreaRect(vw, vh) {
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
        const container = document.getElementById('webview-container');
        if (container && typeof container.getBoundingClientRect === 'function') {
            const rect = container.getBoundingClientRect();
            if (rect && rect.width > 0 && rect.height > 0) {
                return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
            }
        }
    }
    return { left: 0, top: 0, width: vw, height: vh };
}

export function defaultGlanceGeometry(vw, vh, area) {
    const safeArea = area && area.width > 0 && area.height > 0
        ? area
        : { left: 0, top: 0, width: vw, height: vh };
    const margin = 24;
    const maxW = Math.max(MIN_W, safeArea.width - margin * 2);
    const maxH = Math.max(MIN_H, safeArea.height - margin * 2);
    const width = Math.round(Math.min(960, Math.max(MIN_W, safeArea.width * 0.62), maxW));
    const height = Math.round(Math.min(760, Math.max(MIN_H, safeArea.height * 0.8), maxH));
    const left = Math.round(safeArea.left + Math.max(0, safeArea.width - width - margin));
    const top = Math.round(safeArea.top + Math.max(0, (safeArea.height - height) / 2));
    return {
        ...clampGlanceGeometry({ left, top, width, height }, vw, vh),
        refVw: Math.round(vw || 1280),
        refVh: Math.round(vh || 800)
    };
}

export function adaptGlanceGeometry(g, vw, vh) {
    const safeVw = Math.max(1, Number(vw) || 1280);
    const safeVh = Math.max(1, Number(vh) || 800);
    const minW = Math.min(MIN_W, safeVw);
    const minH = Math.min(MIN_H, safeVh);
    const rawLeft = Number(g?.left) || 0;
    const rawTop = Number(g?.top) || 0;
    const rawWidth = Number(g?.width) || minW;
    const rawHeight = Number(g?.height) || minH;

    const refVw = hasValidRef(g) ? g.refVw : Math.max(safeVw, rawLeft + rawWidth + 24);
    const refVh = hasValidRef(g) ? g.refVh : Math.max(safeVh, rawTop + rawHeight + 24);
    const scaleX = safeVw / refVw;
    const scaleY = safeVh / refVh;

    const width = Math.round(Math.min(safeVw, Math.max(minW, rawWidth * scaleX)));
    const height = Math.round(Math.min(safeVh, Math.max(minH, rawHeight * scaleY)));
    const maxLeft = Math.max(0, safeVw - width);
    const maxTop = Math.max(0, safeVh - height);
    const left = Math.round(Math.min(maxLeft, Math.max(0, rawLeft * scaleX)));
    const top = Math.round(Math.min(maxTop, Math.max(0, rawTop * scaleY)));
    return { left, top, width, height };
}

export function clampGlanceGeometry(g, vw, vh) {
    const safeVw = Math.max(MIN_W, vw || 1280);
    const safeVh = Math.max(MIN_H, vh || 800);
    const width = Math.round(Math.min(safeVw, Math.max(MIN_W, Number(g?.width) || MIN_W)));
    const height = Math.round(Math.min(safeVh, Math.max(MIN_H, Number(g?.height) || MIN_H)));
    const minVisibleX = Math.min(120, width);
    const minLeft = minVisibleX - width;
    const maxLeft = safeVw - minVisibleX;
    const left = Math.round(Math.min(maxLeft, Math.max(minLeft, Number(g?.left) || 0)));
    const maxTop = Math.max(0, safeVh - HEADER_H);
    const top = Math.round(Math.min(maxTop, Math.max(0, Number(g?.top) || 0)));
    return { left, top, width, height };
}

function loadSavedGeometry() {
    try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!isValidGeometry(parsed)) return null;
        const base = {
            left: parsed.left,
            top: parsed.top,
            width: parsed.width,
            height: parsed.height
        };
        if (hasValidRef(parsed)) {
            base.refVw = parsed.refVw;
            base.refVh = parsed.refVh;
        }
        return base;
    } catch (_) {
        return null;
    }
}

function saveGeometry() {
    if (mode !== 'normal' || !geometry) return;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(geometry));
        }
    } catch (_) {}
    notifyStateChange();
}

function getStatusBarTop(vh) {
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
        const sb = document.getElementById('StatusBar');
        if (sb && typeof sb.getBoundingClientRect === 'function') {
            const rect = sb.getBoundingClientRect();
            if (rect && rect.top > 0) return rect.top;
        }
    }
    return vh - 28;
}

function updateMaximiseIcon() {
    if (!win || typeof win.querySelector !== 'function') return;
    const icon = win.querySelector('#MaximisePeekModalBtn i');
    if (!icon) return;
    icon.className = mode === 'maximised' ? 'fa-regular fa-clone' : 'fa-regular fa-square';
}

function applyGeometry() {
    if (!win || !win.style) return;
    const { vw, vh } = getViewportSize();

    if (win.classList) {
        win.classList.toggle('minimised', mode === 'minimised');
        win.classList.toggle('maximised', mode === 'maximised');
    }
    updateMaximiseIcon();

    if (mode === 'maximised') {
        const area = getContentAreaRect(vw, vh);
        win.style.left = `${Math.round(area.left)}px`;
        win.style.top = `${Math.round(area.top)}px`;
        win.style.width = `${Math.round(area.width)}px`;
        win.style.height = `${Math.round(area.height)}px`;
        return;
    }

    if (mode === 'minimised') {
        const pillWidth = Math.min(PILL_W, Math.max(200, vw - 32));
        const sbTop = getStatusBarTop(vh);
        const left = Math.max(16, vw - pillWidth - 16);
        const top = Math.max(0, sbTop - HEADER_H - 12);
        win.style.left = `${Math.round(left)}px`;
        win.style.top = `${Math.round(top)}px`;
        win.style.width = `${Math.round(pillWidth)}px`;
        win.style.height = `${HEADER_H}px`;
        return;
    }

    if (!geometry) {
        geometry = defaultGlanceGeometry(vw, vh, getContentAreaRect(vw, vh));
    }
    // Adapt display geometry on the fly without mutating stored reference proportions
    const display = adaptGlanceGeometry(geometry, vw, vh);
    win.style.left = `${display.left}px`;
    win.style.top = `${display.top}px`;
    win.style.width = `${display.width}px`;
    win.style.height = `${display.height}px`;
}

function startInteraction(target, onMove, onDone) {
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
        document.body.classList.add('glance-interacting');
    }
    const move = (ev) => onMove(ev);
    const end = () => {
        if (target && typeof target.removeEventListener === 'function') {
            target.removeEventListener('pointermove', move);
        }
        if (typeof document !== 'undefined' && document.body && document.body.classList) {
            document.body.classList.remove('glance-interacting');
        }
        if (onDone) onDone();
    };
    if (target && typeof target.addEventListener === 'function') {
        target.addEventListener('pointermove', move);
        target.addEventListener('pointerup', end, { once: true });
        target.addEventListener('pointercancel', end, { once: true });
    }
}

export function attachGlanceWindow(winEl) {
    if (!winEl) return;
    if (win !== winEl) {
        win = winEl;
        bound = false;
    }
    if (bound) return;
    bound = true;

    const header = typeof win.querySelector === 'function' ? win.querySelector('.peek-modal-header') : null;
    if (header && typeof header.addEventListener === 'function') {
        header.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            if (e.target && typeof e.target.closest === 'function' && e.target.closest('button')) return;
            if (mode === 'minimised') {
                toggleGlanceMinimise();
                return;
            }
            if (mode === 'maximised') return;
            if (typeof e.preventDefault === 'function') e.preventDefault();
            const startX = e.clientX;
            const startY = e.clientY;
            const { vw, vh } = getViewportSize();
            const origin = geometry ? adaptGlanceGeometry(geometry, vw, vh) : defaultGlanceGeometry(vw, vh, getContentAreaRect(vw, vh));
            if (typeof header.setPointerCapture === 'function' && e.pointerId !== undefined) {
                try { header.setPointerCapture(e.pointerId); } catch (_) {}
            }
            startInteraction(
                header,
                (ev) => {
                    const cur = getViewportSize();
                    const clamped = clampGlanceGeometry(
                        { ...origin, left: origin.left + (ev.clientX - startX), top: origin.top + (ev.clientY - startY) },
                        cur.vw,
                        cur.vh
                    );
                    geometry = { ...clamped, refVw: Math.round(cur.vw), refVh: Math.round(cur.vh) };
                    applyGeometry();
                },
                () => saveGeometry()
            );
        });

        header.addEventListener('dblclick', (e) => {
            if (e.target && typeof e.target.closest === 'function' && e.target.closest('button')) return;
            toggleGlanceMaximise();
        });
    }

    const grip = typeof win.querySelector === 'function' ? win.querySelector('#PeekModalResizeGrip') : null;
    if (grip && typeof grip.addEventListener === 'function') {
        grip.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || mode !== 'normal') return;
            if (typeof e.preventDefault === 'function') e.preventDefault();
            const startX = e.clientX;
            const startY = e.clientY;
            const { vw, vh } = getViewportSize();
            const origin = geometry ? adaptGlanceGeometry(geometry, vw, vh) : defaultGlanceGeometry(vw, vh, getContentAreaRect(vw, vh));
            if (typeof grip.setPointerCapture === 'function' && e.pointerId !== undefined) {
                try { grip.setPointerCapture(e.pointerId); } catch (_) {}
            }
            startInteraction(
                grip,
                (ev) => {
                    const cur = getViewportSize();
                    const clamped = clampGlanceGeometry(
                        {
                            ...origin,
                            width: Math.max(MIN_W, origin.width + (ev.clientX - startX)),
                            height: Math.max(MIN_H, origin.height + (ev.clientY - startY))
                        },
                        cur.vw,
                        cur.vh
                    );
                    geometry = { ...clamped, refVw: Math.round(cur.vw), refVh: Math.round(cur.vh) };
                    applyGeometry();
                },
                () => saveGeometry()
            );
        });
    }

    const maxBtn = typeof win.querySelector === 'function' ? win.querySelector('#MaximisePeekModalBtn') : null;
    if (maxBtn) {
        maxBtn.onclick = () => toggleGlanceMaximise();
    }
}

export function showGlanceWindow(winEl, options = {}) {
    if (!winEl) return;
    attachGlanceWindow(winEl);
    onStateChange = typeof options?.onStateChange === 'function' ? options.onStateChange : null;

    const { vw, vh } = getViewportSize();
    if (!geometry) {
        geometry = isValidGeometry(options?.initialGeometry)
            ? { ...options.initialGeometry }
            : (loadSavedGeometry() || defaultGlanceGeometry(vw, vh, getContentAreaRect(vw, vh)));
        if (!hasValidRef(geometry)) {
            const adapted = adaptGlanceGeometry(geometry, vw, vh);
            geometry = { ...adapted, refVw: Math.round(vw), refVh: Math.round(vh) };
        }
    }

    if (options?.initialMode === 'normal' || options?.initialMode === 'minimised' || options?.initialMode === 'maximised') {
        mode = options.initialMode;
    } else if (mode === 'minimised') {
        mode = 'normal';
    }
    applyGeometry();

    if (!resizeHandler && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        resizeHandler = () => applyGeometry();
        window.addEventListener('resize', resizeHandler);
    }
}

export function hideGlanceWindow() {
    saveGeometry();
    onStateChange = null;
    if (resizeHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('resize', resizeHandler);
        resizeHandler = null;
    }
}

export function toggleGlanceMinimise() {
    mode = mode === 'minimised' ? 'normal' : 'minimised';
    applyGeometry();
    notifyStateChange();
}

export function toggleGlanceMaximise() {
    if (mode === 'maximised') {
        mode = 'normal';
    } else {
        if (mode === 'normal') saveGeometry();
        mode = 'maximised';
    }
    applyGeometry();
    notifyStateChange();
}

export function getGlanceMode() {
    return mode;
}

export function getGlanceGeometry() {
    return geometry ? { ...geometry } : null;
}
