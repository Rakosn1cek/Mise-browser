// modules/overlays/sentinel/domUtils.js
// Safe DOM helpers for Mise Sentinel UI (100% textContent)

export function clearElement(el) {
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);
}

export function makeTextEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
}
