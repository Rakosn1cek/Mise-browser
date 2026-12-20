// modules/overlays/blockedDomainModal.js
// Pop-up modal warning displayed when navigation to a blocked domain is intercepted

import { state } from '../state.js';
import { getActiveWebview, focusActiveWebview } from '../utils.js';

let lastShownHost = '';
let lastShownAt = 0;
let listenerBound = false;

function ensureBlockedDomainModalElement() {
    if (typeof document === 'undefined' || !document.body) return null;
    let overlay = document.getElementById('BlockedDomainModalOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'BlockedDomainModalOverlay';
    overlay.className = 'blocked-domain-modal-overlay';
    overlay.style.display = 'none';
    overlay.setAttribute('tabindex', '-1');
    overlay.innerHTML = `
        <div id="BlockedDomainModalCard" class="blocked-domain-modal-card" role="alertdialog" aria-modal="true" aria-labelledby="BlockedDomainHeading" aria-describedby="BlockedDomainMessage">
            <div class="blocked-domain-modal-header">
                <div class="blocked-domain-badge-group">
                    <span class="blocked-domain-icon"><i class="fa-solid fa-ban"></i></span>
                    <h2 id="BlockedDomainHeading" class="blocked-domain-heading">Site Blocked</h2>
                </div>
            </div>
            <div class="blocked-domain-modal-body">
                <p id="BlockedDomainMessage" class="blocked-domain-message">This site/domain has been blocked.</p>
                <div id="BlockedDomainHost" class="blocked-domain-host"></div>
            </div>
            <div class="blocked-domain-modal-footer">
                <button type="button" id="BlockedDomainBackBtn" class="blocked-domain-btn blocked-domain-btn-secondary">Go Back</button>
                <button type="button" id="BlockedDomainDismissBtn" class="blocked-domain-btn blocked-domain-btn-primary">Dismiss</button>
            </div>
        </div>
    `;

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            closeBlockedDomainModal();
        }
    });

    overlay.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeBlockedDomainModal();
            return;
        }
        if (e.key === 'Tab') {
            const buttons = Array.from(overlay.querySelectorAll('button')).filter((btn) => btn.style.display !== 'none' && !btn.disabled);
            if (buttons.length === 0) return;
            const currentIdx = buttons.indexOf(document.activeElement);
            e.preventDefault();
            const nextIdx = e.shiftKey
                ? (currentIdx <= 0 ? buttons.length - 1 : currentIdx - 1)
                : (currentIdx === -1 || currentIdx >= buttons.length - 1 ? 0 : currentIdx + 1);
            buttons[nextIdx].focus();
        }
    });

    const backBtn = overlay.querySelector('#BlockedDomainBackBtn');
    if (backBtn) {
        backBtn.addEventListener('click', () => {
            const wv = getActiveWebview();
            closeBlockedDomainModal();
            try {
                if (wv && typeof wv.canGoBack === 'function' && wv.canGoBack() && typeof wv.goBack === 'function') {
                    wv.goBack();
                }
            } catch (_) {}
        });
    }

    const dismissBtn = overlay.querySelector('#BlockedDomainDismissBtn');
    if (dismissBtn) {
        dismissBtn.addEventListener('click', () => {
            closeBlockedDomainModal();
        });
    }

    document.body.appendChild(overlay);
    return overlay;
}

export function isBlockedDomainModalActive() {
    if (typeof document === 'undefined') return Boolean(state.blockedDomainModalActive);
    const overlay = document.getElementById('BlockedDomainModalOverlay');
    return Boolean(state.blockedDomainModalActive && overlay && overlay.style.display !== 'none');
}

export function closeBlockedDomainModal() {
    state.blockedDomainModalActive = false;
    if (typeof document !== 'undefined') {
        const overlay = document.getElementById('BlockedDomainModalOverlay');
        if (overlay) {
            overlay.style.display = 'none';
        }
    }
    focusActiveWebview();
}

export function showBlockedDomainModal(payload = {}) {
    const rawHost = typeof payload === 'string' ? payload : (payload?.host || '');
    const host = String(rawHost || '').trim().toLowerCase();
    const now = Date.now();

    if (host && host === lastShownHost && (now - lastShownAt) < 500 && isBlockedDomainModalActive()) {
        return false;
    }
    lastShownHost = host;
    lastShownAt = now;

    const overlay = ensureBlockedDomainModalElement();
    if (!overlay) {
        state.blockedDomainModalActive = true;
        return true;
    }

    const msgEl = overlay.querySelector('#BlockedDomainMessage');
    const hostEl = overlay.querySelector('#BlockedDomainHost');
    const backBtn = overlay.querySelector('#BlockedDomainBackBtn');
    const dismissBtn = overlay.querySelector('#BlockedDomainDismissBtn');

    if (msgEl) {
        msgEl.textContent = 'This site/domain has been blocked.';
    }
    if (hostEl) {
        hostEl.textContent = host || '';
        hostEl.style.display = host ? 'block' : 'none';
    }

    let canGoBack = false;
    try {
        const wv = getActiveWebview();
        canGoBack = Boolean(wv && typeof wv.canGoBack === 'function' && wv.canGoBack());
    } catch (_) {
        canGoBack = false;
    }
    if (backBtn) {
        backBtn.style.display = canGoBack ? 'inline-flex' : 'none';
    }

    state.blockedDomainModalActive = true;
    overlay.style.display = 'flex';

    if (dismissBtn && typeof dismissBtn.focus === 'function') {
        dismissBtn.focus();
    }
    return true;
}

export function initBlockedDomainModalListener() {
    if (listenerBound) return;
    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.onBlockedDomainIntercepted === 'function') {
        listenerBound = true;
        window.miseAPI.onBlockedDomainIntercepted((payload) => {
            showBlockedDomainModal(payload);
        });
    }
}
