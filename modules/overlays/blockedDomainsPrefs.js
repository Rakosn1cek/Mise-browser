// modules/overlays/blockedDomainsPrefs.js
// Preferences UI controller for Blocked Sites (#tab-privacy)

import { state } from '../state.js';

function showBlockedNote(noteEl, message, isError = false) {
    if (!noteEl) return;
    noteEl.textContent = message;
    noteEl.style.color = isError ? '#f7768e' : '';
    noteEl.classList.add('visible');
    setTimeout(() => {
        noteEl.classList.remove('visible');
        noteEl.style.color = '';
    }, 3000);
}

export function renderBlockedDomainsList(domains) {
    const listEl = document.getElementById('setting-blocked-domains-list');
    if (!listEl) return;

    const cleanList = Array.isArray(domains) ? domains : [];
    listEl.textContent = '';

    if (cleanList.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'blocked-domains-empty';
        empty.textContent = 'No blocked sites configured.';
        listEl.appendChild(empty);
        return;
    }

    for (const domain of cleanList) {
        const row = document.createElement('div');
        row.className = 'blocked-domain-row';

        const hostSpan = document.createElement('span');
        hostSpan.className = 'blocked-domain-host';
        hostSpan.textContent = domain;

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'blocked-domain-remove-btn';
        removeBtn.textContent = 'Remove';
        removeBtn.setAttribute('aria-label', `Remove ${domain} from blocked sites`);
        removeBtn.addEventListener('click', async () => {
            if (!window.miseAPI || typeof window.miseAPI.removeBlockedDomain !== 'function') return;
            const noteEl = document.getElementById('setting-blocked-domains-note');
            try {
                const res = await window.miseAPI.removeBlockedDomain(domain);
                if (res && res.success) {
                    state.blockedDomains = Array.isArray(res.domains) ? [...res.domains] : [];
                    renderBlockedDomainsList(state.blockedDomains);
                    showBlockedNote(noteEl, `Unblocked ${res.domain}.`);
                } else {
                    showBlockedNote(noteEl, (res && res.error) || 'Failed to remove blocked site.', true);
                }
            } catch (_) {
                showBlockedNote(noteEl, 'Failed to remove blocked site.', true);
            }
        });

        row.appendChild(hostSpan);
        row.appendChild(removeBtn);
        listEl.appendChild(row);
    }
}

export function syncBlockedDomainsPreferencesUI(cfg) {
    const list = Array.isArray(cfg && cfg.blocked_domains) ? cfg.blocked_domains : [];
    state.blockedDomains = [...list];
    renderBlockedDomainsList(list);
}

export function setupBlockedDomainsPreferencesListeners() {
    const input = document.getElementById('setting-blocked-domain-input');
    const addBtn = document.getElementById('setting-add-blocked-domain-btn');
    const noteEl = document.getElementById('setting-blocked-domains-note');
    if (!input || !addBtn || addBtn.dataset.bound === '1') return;
    addBtn.dataset.bound = '1';

    const handleAdd = async () => {
        if (!window.miseAPI || typeof window.miseAPI.addBlockedDomain !== 'function') return;
        const raw = input.value.trim();
        if (!raw) {
            showBlockedNote(noteEl, 'Enter a domain or URL to block.', true);
            return;
        }
        try {
            const res = await window.miseAPI.addBlockedDomain(raw);
            if (!res || !res.success) {
                showBlockedNote(noteEl, (res && res.error) || 'Invalid domain or public suffix.', true);
                return;
            }
            input.value = '';
            state.blockedDomains = Array.isArray(res.domains) ? [...res.domains] : [];
            renderBlockedDomainsList(state.blockedDomains);

            if (res.removedFromTrusted && Array.isArray(res.trustedDomains)) {
                state.trustedDomains = [...res.trustedDomains];
                const trustedField = document.getElementById('setting-trusted-domains');
                if (trustedField) {
                    trustedField.value = res.trustedDomains.join('\n');
                }
                showBlockedNote(noteEl, `Blocked ${res.domain} (removed from Trusted Sites).`);
            } else if (res.alreadyBlocked) {
                showBlockedNote(noteEl, `${res.domain} is already blocked.`);
            } else {
                showBlockedNote(noteEl, `Blocked ${res.domain}. Applied immediately.`);
            }
        } catch (_) {
            showBlockedNote(noteEl, 'Failed to save blocked site.', true);
        }
    };

    addBtn.addEventListener('click', handleAdd);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleAdd();
        }
    });
}
