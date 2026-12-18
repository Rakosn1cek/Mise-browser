// modules/colorPickerPopover.js
// Lightweight, zero-dependency inline HSV and hex colour picker popover

const QUICK_SWATCHES = [
    '#16161e', '#1a1b26', '#24283b', '#414868', '#c0caf5',
    '#e5e5e5', '#d4d4d4', '#1a1a1a', '#7aa2f7', '#f7768e'
];

export function hexToHsv(hex) {
    const clean = (typeof hex === 'string' ? hex.trim() : '').replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
        return { h: 0, s: 0, v: 10 };
    }
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;

    let h = 0;
    if (d !== 0) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }

    const s = max === 0 ? 0 : (d / max) * 100;
    const v = max * 100;
    return { h, s, v };
}

export function hsvToHex(h, s, v) {
    const hue = ((Number(h) % 360) + 360) % 360;
    const sat = Math.max(0, Math.min(100, Number(s))) / 100;
    const val = Math.max(0, Math.min(100, Number(v))) / 100;

    const c = val * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = val - c;

    let r1 = 0;
    let g1 = 0;
    let b1 = 0;

    if (hue < 60) { r1 = c; g1 = x; }
    else if (hue < 120) { r1 = x; g1 = c; }
    else if (hue < 180) { g1 = c; b1 = x; }
    else if (hue < 240) { g1 = x; b1 = c; }
    else if (hue < 300) { r1 = x; b1 = c; }
    else { r1 = c; b1 = x; }

    const toHex = (n) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
    return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

let popoverEl = null;
let svBoxEl = null;
let cursorEl = null;
let hueSliderEl = null;
let previewEl = null;
let hexLabelEl = null;
let copyBtnEl = null;
let activeAnchor = null;
let activeOnChange = null;
let currentHsv = { h: 0, s: 0, v: 10 };
let copyResetTimer = null;
let docKeyListener = null;
let docPointerListener = null;

function renderPopoverState() {
    if (!popoverEl) return;
    const hex = hsvToHex(currentHsv.h, currentHsv.s, currentHsv.v);
    if (svBoxEl) svBoxEl.style.backgroundColor = `hsl(${currentHsv.h}, 100%, 50%)`;
    if (cursorEl) {
        cursorEl.style.left = `${currentHsv.s}%`;
        cursorEl.style.top = `${100 - currentHsv.v}%`;
    }
    if (hueSliderEl && String(hueSliderEl.value) !== String(currentHsv.h)) {
        hueSliderEl.value = String(currentHsv.h);
    }
    if (previewEl) previewEl.style.backgroundColor = hex;
    if (hexLabelEl) hexLabelEl.textContent = hex.toUpperCase();
}

function emitCurrentHex() {
    renderPopoverState();
    if (typeof activeOnChange === 'function') {
        activeOnChange(hsvToHex(currentHsv.h, currentHsv.s, currentHsv.v));
    }
}

function updateSvFromPointer(e) {
    if (!svBoxEl || typeof svBoxEl.getBoundingClientRect !== 'function') return;
    const rect = svBoxEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    currentHsv.s = Math.round((x / rect.width) * 100);
    currentHsv.v = Math.round((1 - y / rect.height) * 100);
    emitCurrentHex();
}

function ensurePopoverMounted() {
    if (popoverEl || typeof document === 'undefined' || typeof document.createElement !== 'function') {
        return popoverEl;
    }

    popoverEl = document.createElement('div');
    popoverEl.id = 'MiseColorPickerPopover';
    popoverEl.className = 'mise-color-picker-popover';
    popoverEl.setAttribute('role', 'dialog');
    popoverEl.setAttribute('aria-label', 'Colour Picker');
    popoverEl.style.display = 'none';

    svBoxEl = document.createElement('div');
    svBoxEl.className = 'mise-cp-sv';
    const svWhite = document.createElement('div');
    svWhite.className = 'mise-cp-sv-white';
    const svBlack = document.createElement('div');
    svBlack.className = 'mise-cp-sv-black';
    cursorEl = document.createElement('div');
    cursorEl.className = 'mise-cp-cursor';
    svBoxEl.appendChild(svWhite);
    svBoxEl.appendChild(svBlack);
    svBoxEl.appendChild(cursorEl);

    let draggingSv = false;
    svBoxEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        draggingSv = true;
        if (typeof svBoxEl.setPointerCapture === 'function' && e.pointerId !== undefined) {
            try { svBoxEl.setPointerCapture(e.pointerId); } catch (_) {}
        }
        updateSvFromPointer(e);
    });
    svBoxEl.addEventListener('pointermove', (e) => {
        if (!draggingSv) return;
        updateSvFromPointer(e);
    });
    const endSvDrag = () => { draggingSv = false; };
    svBoxEl.addEventListener('pointerup', endSvDrag);
    svBoxEl.addEventListener('pointercancel', endSvDrag);

    hueSliderEl = document.createElement('input');
    hueSliderEl.type = 'range';
    hueSliderEl.min = '0';
    hueSliderEl.max = '360';
    hueSliderEl.value = '0';
    hueSliderEl.className = 'mise-cp-hue';
    hueSliderEl.setAttribute('aria-label', 'Hue');
    hueSliderEl.addEventListener('input', () => {
        currentHsv.h = Number.parseInt(hueSliderEl.value, 10) || 0;
        emitCurrentHex();
    });

    const swatchesRow = document.createElement('div');
    swatchesRow.className = 'mise-cp-swatches';
    for (const swatchHex of QUICK_SWATCHES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mise-cp-swatch';
        btn.style.backgroundColor = swatchHex;
        btn.title = swatchHex.toUpperCase();
        btn.addEventListener('click', () => {
            currentHsv = hexToHsv(swatchHex);
            emitCurrentHex();
        });
        swatchesRow.appendChild(btn);
    }

    const footer = document.createElement('div');
    footer.className = 'mise-cp-footer';

    previewEl = document.createElement('span');
    previewEl.className = 'mise-cp-preview';

    hexLabelEl = document.createElement('span');
    hexLabelEl.className = 'mise-cp-hex';

    copyBtnEl = document.createElement('button');
    copyBtnEl.type = 'button';
    copyBtnEl.className = 'mise-cp-btn';
    copyBtnEl.textContent = 'Copy';
    copyBtnEl.addEventListener('click', () => {
        const hexText = hsvToHex(currentHsv.h, currentHsv.s, currentHsv.v).toUpperCase();
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(hexText).catch(() => {});
        }
        copyBtnEl.textContent = 'Copied';
        if (copyResetTimer) clearTimeout(copyResetTimer);
        copyResetTimer = setTimeout(() => {
            if (copyBtnEl) copyBtnEl.textContent = 'Copy';
        }, 1200);
    });

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'mise-cp-btn mise-cp-done';
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', () => closeColorPickerPopover());

    footer.appendChild(previewEl);
    footer.appendChild(hexLabelEl);
    footer.appendChild(copyBtnEl);
    footer.appendChild(doneBtn);

    popoverEl.appendChild(svBoxEl);
    popoverEl.appendChild(hueSliderEl);
    popoverEl.appendChild(swatchesRow);
    popoverEl.appendChild(footer);

    const mountTarget = document.getElementById('PreferencesOverlay') || document.body;
    if (mountTarget && typeof mountTarget.appendChild === 'function') {
        mountTarget.appendChild(popoverEl);
    }
    return popoverEl;
}

function positionPopover(anchorEl) {
    if (!popoverEl || !anchorEl || typeof anchorEl.getBoundingClientRect !== 'function') return;
    const rect = anchorEl.getBoundingClientRect();
    const popWidth = 224;
    const popHeight = 250;
    const vw = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1280;
    const vh = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 800;

    let left = rect.right - popWidth;
    if (left < 12) left = rect.left;
    left = Math.max(12, Math.min(vw - popWidth - 12, left));

    let top = rect.bottom + 8;
    if (top + popHeight > vh - 12) {
        top = Math.max(12, rect.top - popHeight - 8);
    }

    popoverEl.style.left = `${Math.round(left)}px`;
    popoverEl.style.top = `${Math.round(top)}px`;
}

function detachDocumentListeners() {
    if (typeof document === 'undefined' || typeof document.removeEventListener !== 'function') return;
    if (docKeyListener) {
        document.removeEventListener('keydown', docKeyListener, true);
        docKeyListener = null;
    }
    if (docPointerListener) {
        document.removeEventListener('pointerdown', docPointerListener, true);
        docPointerListener = null;
    }
}

export function isColorPickerOpen() {
    return Boolean(popoverEl && popoverEl.style && popoverEl.style.display !== 'none' && activeAnchor);
}

export function closeColorPickerPopover() {
    detachDocumentListeners();
    activeAnchor = null;
    activeOnChange = null;
    if (popoverEl && popoverEl.style) {
        popoverEl.style.display = 'none';
    }
}

export function syncColorPickerPopover(anchorEl, hex) {
    if (!isColorPickerOpen() || activeAnchor !== anchorEl) return;
    currentHsv = hexToHsv(hex);
    renderPopoverState();
}

export function openColorPickerPopover(anchorEl, initialHex, onChange) {
    if (isColorPickerOpen() && activeAnchor === anchorEl) {
        closeColorPickerPopover();
        return;
    }

    const el = ensurePopoverMounted();
    if (!el) return;

    detachDocumentListeners();
    activeAnchor = anchorEl;
    activeOnChange = onChange;
    currentHsv = hexToHsv(initialHex);
    if (copyBtnEl) copyBtnEl.textContent = 'Copy';

    renderPopoverState();
    el.style.display = 'flex';
    positionPopover(anchorEl);

    if (typeof document.addEventListener === 'function') {
        docKeyListener = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault?.();
                e.stopPropagation?.();
                closeColorPickerPopover();
            }
        };
        docPointerListener = (e) => {
            const target = e.target;
            if (el.contains?.(target) || (activeAnchor && (activeAnchor === target || activeAnchor.contains?.(target)))) {
                return;
            }
            closeColorPickerPopover();
        };
        document.addEventListener('keydown', docKeyListener, true);
        document.addEventListener('pointerdown', docPointerListener, true);
    }
}
