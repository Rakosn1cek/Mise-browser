// modules/overlays/translationPosition.js
// Geometry and selection-anchor resolution helpers for the translation popover card

import { getActiveWebview } from '../utils.js';

const SELECTION_RECT_SCRIPT = `(function(){var s=window.getSelection();if(s&&s.rangeCount>0&&!s.isCollapsed){var r=s.getRangeAt(0).getBoundingClientRect();if(r&&(r.width>0||r.height>0))return{left:r.left,top:r.top,right:r.right,bottom:r.bottom};}var e=document.activeElement;if(e&&(e.tagName==='INPUT'||e.tagName==='TEXTAREA')){var er=e.getBoundingClientRect();if(er&&(er.width>0||er.height>0))return{left:er.left,top:er.top,right:er.right,bottom:er.bottom};}return null;})()`;

/** Computes viewport-clamped popover coordinates anchored below or above the selection. */
export function computeTranslationCardPosition(anchor, cardSize = {}, bounds = {}) {
    const margin = 12;
    const gap = 10;
    const minL = Number.isFinite(bounds.left) ? bounds.left : 0;
    const minT = Number.isFinite(bounds.top) ? bounds.top : 0;
    const maxR = Number.isFinite(bounds.right) ? bounds.right : 1280;
    const maxB = Number.isFinite(bounds.bottom) ? bounds.bottom : 690;
    const cardW = Math.min(cardSize.width || 380, Math.max(200, maxR - minL - margin * 2));
    const cardH = cardSize.height || 150;

    if (!anchor || !Number.isFinite(anchor.left) || !Number.isFinite(anchor.top)) {
        return { left: Math.round(minL + Math.max(margin, (maxR - minL - cardW) / 2)), top: Math.round(minT + 60) };
    }
    const anchorB = Number.isFinite(anchor.bottom) ? anchor.bottom : anchor.top;
    let top = anchorB + gap;
    if (top + cardH > maxB - margin && (anchor.top - minT) > (maxB - anchorB)) {
        top = anchor.top - gap - cardH;
    }
    top = Math.max(minT + margin, Math.min(top, Math.max(minT + margin, maxB - cardH - margin)));
    const left = Math.max(minL + margin, Math.min(anchor.left, Math.max(minL + margin, maxR - cardW - margin)));
    return { left: Math.round(left), top: Math.round(top) };
}

/** Resolves the active webview selection bounding box and container bounds in host viewport coordinates. */
export async function resolveSelectionAnchor(payload) {
    const containerRect = document.getElementById('webview-container')?.getBoundingClientRect?.();
    const bounds = containerRect && containerRect.width > 0
        ? { left: containerRect.left, top: containerRect.top, right: containerRect.right, bottom: containerRect.bottom }
        : { left: 0, top: 0, right: window.innerWidth || 1280, bottom: (window.innerHeight || 720) - 30 };

    const activeWv = typeof getActiveWebview === 'function' ? getActiveWebview() : null;
    if (activeWv && typeof activeWv.executeJavaScript === 'function') {
        try {
            const rect = await activeWv.executeJavaScript(SELECTION_RECT_SCRIPT, false);
            if (rect && Number.isFinite(rect.left) && Number.isFinite(rect.top)) {
                const wvRect = activeWv.getBoundingClientRect?.() || bounds;
                const zoom = typeof activeWv.__miseZoomFactor === 'number' ? activeWv.__miseZoomFactor : 1;
                return {
                    bounds,
                    anchor: { left: wvRect.left + rect.left * zoom, top: wvRect.top + rect.top * zoom, right: wvRect.left + rect.right * zoom, bottom: wvRect.top + rect.bottom * zoom }
                };
            }
        } catch (_) {}
    }
    const anchor = (payload && Number.isFinite(payload.x) && Number.isFinite(payload.y))
        ? { left: payload.x, top: payload.y, right: payload.x, bottom: payload.y }
        : null;
    return { anchor, bounds };
}

/** Applies computed coordinates to the translation card overlay element. */
export function positionTranslationCard(overlay, anchor, bounds) {
    const pos = computeTranslationCardPosition(anchor, { width: overlay.offsetWidth || 380, height: overlay.offsetHeight || 150 }, bounds);
    overlay.style.left = `${pos.left}px`;
    overlay.style.top = `${pos.top}px`;
    overlay.style.right = 'auto';
    overlay.style.bottom = 'auto';
}
