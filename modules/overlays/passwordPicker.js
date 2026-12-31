// modules/overlays/passwordPicker.js
// Keyboard-driven External Password Manager Bridge credential picker overlay

import { getActiveWebview, focusActiveWebview } from '../utils.js';

let activeKeyHandler = null;

function closePasswordBridgePicker(restoreFocus = true) {
    const modal = document.getElementById('PasswordBridgeModal');
    if (modal) modal.remove();
    if (activeKeyHandler) {
        window.removeEventListener('keydown', activeKeyHandler, true);
        activeKeyHandler = null;
    }
    if (restoreFocus) {
        focusActiveWebview();
    }
}

function createModalShell() {
    closePasswordBridgePicker(false);

    const overlay = document.createElement('div');
    overlay.id = 'PasswordBridgeModal';
    overlay.className = 'password-bridge-modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Autofill Credentials');
    overlay.tabIndex = -1;

    const card = document.createElement('div');
    card.className = 'password-bridge-card';

    const header = document.createElement('div');
    header.className = 'password-bridge-header';

    const title = document.createElement('span');
    title.className = 'password-bridge-title';
    title.textContent = 'Autofill Credentials';

    const originBadge = document.createElement('span');
    originBadge.id = 'PasswordBridgeOrigin';
    originBadge.className = 'password-bridge-origin';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'nav-icon-button';
    closeBtn.title = 'Close (Escape)';
    closeBtn.innerHTML = '<i class="fa-solid fa-xmark"></i>';
    closeBtn.onclick = () => closePasswordBridgePicker(true);

    header.appendChild(title);
    header.appendChild(originBadge);
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.id = 'PasswordBridgeBody';
    body.className = 'password-bridge-body';

    const hint = document.createElement('div');
    hint.className = 'password-bridge-hint';
    hint.textContent = 'Up/Down to select | Enter to fill (never auto-submits) | Esc to cancel';

    card.appendChild(header);
    card.appendChild(body);
    card.appendChild(hint);
    overlay.appendChild(card);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closePasswordBridgePicker(true);
    });

    document.body.appendChild(overlay);
    return { overlay, originBadge, body };
}

export async function openPasswordBridgePicker() {
    const activeWv = getActiveWebview();
    if (!activeWv || typeof activeWv.getURL !== 'function') return;

    const rawUrl = activeWv.getURL() || '';
    const { overlay, originBadge, body } = createModalShell();

    body.textContent = 'Querying external password manager...';
    overlay.focus();

    let selectedIdx = 0;
    let entries = [];
    let verifiedOrigin = '';

    const renderList = () => {
        body.innerHTML = '';
        if (entries.length === 0) return;

        entries.forEach((entry, idx) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = `password-bridge-row${idx === selectedIdx ? ' selected' : ''}`;

            const labelEl = document.createElement('span');
            labelEl.className = 'password-bridge-row-label';
            labelEl.textContent = entry.label || verifiedOrigin;

            const userEl = document.createElement('span');
            userEl.className = 'password-bridge-row-user';
            userEl.textContent = entry.username || '(no username)';

            row.appendChild(labelEl);
            row.appendChild(userEl);
            row.onclick = () => fillSelected(idx);
            body.appendChild(row);
        });
    };

    const fillSelected = (idx) => {
        const entry = entries[idx];
        if (!entry || !verifiedOrigin) return;
        if (typeof activeWv.send === 'function') {
            activeWv.send('mise:autofill-credentials', {
                expectedOrigin: verifiedOrigin,
                username: entry.username || '',
                password: entry.password || ''
            });
        }
        closePasswordBridgePicker(true);
    };

    activeKeyHandler = (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closePasswordBridgePicker(true);
            return;
        }
        if (entries.length === 0) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            selectedIdx = (selectedIdx + 1) % entries.length;
            renderList();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            selectedIdx = (selectedIdx - 1 + entries.length) % entries.length;
            renderList();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            fillSelected(selectedIdx);
        }
    };
    window.addEventListener('keydown', activeKeyHandler, true);

    try {
        if (!window.miseAPI || typeof window.miseAPI.passwordBridgeLookup !== 'function') {
            body.textContent = 'Password Bridge API is unavailable.';
            return;
        }
        const res = await window.miseAPI.passwordBridgeLookup(rawUrl);
        if (!document.getElementById('PasswordBridgeModal')) return;

        if (!res || !res.ok) {
            body.textContent = res?.error || 'Unable to query password manager.';
            return;
        }

        verifiedOrigin = res.origin || '';
        originBadge.textContent = verifiedOrigin;
        entries = Array.isArray(res.entries) ? res.entries : [];

        if (entries.length === 0) {
            body.textContent = `No matching credentials found for ${verifiedOrigin}.`;
            return;
        }

        renderList();
    } catch (_) {
        if (document.getElementById('PasswordBridgeModal')) {
            body.textContent = 'Password lookup failed.';
        }
    }
}
