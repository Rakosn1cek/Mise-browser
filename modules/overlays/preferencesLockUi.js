// modules/overlays/preferencesLockUi.js
// UI controller for system policy badges and local Preferences password lock

const POLICY_CONTROL_MAP = {
    allow_local_certificates: ['setting-allow-local-certificates'],
    allow_local_documents: ['setting-allow-local-documents'],
    doh_provider: ['setting-doh-provider', 'setting-doh-enable-quad9-btn'],
    doh_custom_url: ['setting-doh-custom-url'],
    webrtc_policy: ['setting-webrtc-policy'],
    threat_protection: ['setting-threat-protection', 'setting-threat-refresh-btn'],
    threat_shield_tier: ['setting-threat-tier'],
    threat_shield_realtime_lookup: [],
    translation_enabled: ['setting-translation-enabled'],
    blocked_domains: ['setting-blocked-domain-input', 'setting-add-blocked-domain-btn'],
    trusted_domains: ['setting-trusted-domains', 'setting-save-trusted-domains-btn'],
    sentinel_enabled: ['setting-sentinel-enabled'],
    sentinel_social_guard: ['setting-sentinel-social-guard'],
    keep_history: ['setting-keep-history-toggle']
};

const PRIVACY_LOCK_CONTROL_IDS = [
    'setting-blocked-domain-input',
    'setting-add-blocked-domain-btn',
    'setting-trusted-domains',
    'setting-save-trusted-domains-btn',
    'setting-threat-protection',
    'setting-threat-tier',
    'setting-threat-refresh-btn',
    'setting-doh-provider',
    'setting-doh-custom-url',
    'setting-doh-enable-quad9-btn',
    'setting-webrtc-policy',
    'setting-allow-local-certificates',
    'setting-allow-local-documents',
    'setting-trusted-certificates',
    'setting-save-trusted-certificates-btn',
    'setting-filter-easylist',
    'setting-filter-easyprivacy',
    'setting-filter-annoyances',
    'setting-filter-social',
    'setting-filter-quick-fixes',
    'setting-youtube-ad-mitigation',
    'setting-filter-custom-urls',
    'setting-apply-filters-btn',
    'setting-translation-enabled'
];

let latestPolicyStatus = { managedKeys: [], loaded: false };
let latestLockStatus = { enabled: false, unlocked: true, sections: { privacy: false, permissions: false }, idleTimeoutMinutes: 15 };
let activeModalMode = null;
let onSyncAfterLockChange = null;

function ensurePolicyBadge(el) {
    const container = el.closest('.setting-item');
    if (!container) return;
    const info = container.querySelector('.setting-info');
    if (!info || info.querySelector('.policy-managed-badge')) return;
    const badge = document.createElement('span');
    badge.className = 'policy-managed-badge';
    badge.textContent = 'Managed by system policy';
    info.appendChild(badge);
}

function clearPolicyBadges() {
    document.querySelectorAll('#PreferencesOverlay .policy-managed-badge').forEach((b) => b.remove());
    document.querySelectorAll('#PreferencesOverlay [data-policy-managed="1"]').forEach((el) => {
        delete el.dataset.policyManaged;
        el.disabled = false;
    });
}

function applySystemPolicyBadges(policyStatus) {
    latestPolicyStatus = policyStatus || { managedKeys: [], loaded: false };
    clearPolicyBadges();

    const managedSet = new Set(Array.isArray(latestPolicyStatus.managedKeys) ? latestPolicyStatus.managedKeys : []);
    for (const key of managedSet) {
        const ids = POLICY_CONTROL_MAP[key] || [];
        for (const id of ids) {
            const el = document.getElementById(id);
            if (!el) continue;
            el.disabled = true;
            el.dataset.policyManaged = '1';
            ensurePolicyBadge(el);
        }
        if (key === 'blocked_domains') {
            document.querySelectorAll('#setting-blocked-domains-list .blocked-domain-remove-btn').forEach((btn) => {
                btn.disabled = true;
                btn.dataset.policyManaged = '1';
            });
        }
    }
}

function setControlLockState(el, locked) {
    if (!el) return;
    if (el.dataset.policyManaged === '1') {
        el.disabled = true;
        return;
    }
    el.disabled = Boolean(locked);
}

export function applyPreferencesLockToPermissionsVault() {
    const permLocked = Boolean(latestLockStatus.enabled && latestLockStatus.sections?.permissions && !latestLockStatus.unlocked);
    const clearBtn = document.getElementById('permissions-clear-all-btn');
    setControlLockState(clearBtn, permLocked);

    document.querySelectorAll('#permissions-vault-list .permissions-cap-select, #permissions-vault-list .permissions-card-revoke-btn').forEach((el) => {
        setControlLockState(el, permLocked);
    });
}

function renderBanner(bannerId, locked, label) {
    const banner = document.getElementById(bannerId);
    if (!banner) return;
    if (!locked) {
        banner.style.display = 'none';
        banner.textContent = '';
        return;
    }
    banner.style.display = 'flex';
    banner.innerHTML = '';

    const text = document.createElement('span');
    text.innerHTML = `<i class="fa-solid fa-lock"></i> <strong>${label} is locked.</strong> Unlock Preferences to modify protected settings.`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'settings-action-btn';
    btn.textContent = 'Unlock';
    btn.onclick = () => openLockModal('unlock');

    banner.appendChild(text);
    banner.appendChild(btn);
}

function renderLockCard(lockStatus) {
    const descEl = document.getElementById('preferences-lock-status-desc');
    const primaryBtn = document.getElementById('preferences-lock-primary-btn');
    const relockBtn = document.getElementById('preferences-lock-relock-btn');
    const manageBtn = document.getElementById('preferences-lock-manage-btn');
    const disableBtn = document.getElementById('preferences-lock-disable-btn');
    if (!descEl || !primaryBtn) return;

    if (!lockStatus.enabled) {
        descEl.textContent = 'Require a local password before changing Privacy & Protection rules or Permission Vault overrides on shared devices.';
        primaryBtn.textContent = 'Enable Lock';
        primaryBtn.style.display = '';
        primaryBtn.onclick = () => openLockModal('setup');
        if (relockBtn) relockBtn.style.display = 'none';
        if (manageBtn) manageBtn.style.display = 'none';
        if (disableBtn) disableBtn.style.display = 'none';
        return;
    }

    const activeSections = [];
    if (lockStatus.sections?.privacy) activeSections.push('Privacy & Protection');
    if (lockStatus.sections?.permissions) activeSections.push('Permission Vault');
    const scopeText = activeSections.length > 0 ? activeSections.join(' and ') : 'Protected sections';
    const timeoutText = lockStatus.idleTimeoutMinutes > 0 ? `Auto-locks after ${lockStatus.idleTimeoutMinutes} min idle.` : 'Manual re-lock only.';

    if (lockStatus.unlocked) {
        descEl.textContent = `Unlocked for this session (${scopeText}). ${timeoutText}`;
        primaryBtn.style.display = 'none';
        if (relockBtn) {
            relockBtn.style.display = '';
            relockBtn.onclick = async () => {
                if (window.miseAPI?.lockPreferencesLock) {
                    await window.miseAPI.lockPreferencesLock();
                    await syncPolicyAndLockUI();
                }
            };
        }
        if (manageBtn) {
            manageBtn.style.display = '';
            manageBtn.onclick = () => openLockModal('update');
        }
        if (disableBtn) {
            disableBtn.style.display = '';
            disableBtn.onclick = () => openLockModal('disable');
        }
    } else {
        descEl.textContent = `Locked (${scopeText}). ${timeoutText}`;
        primaryBtn.textContent = 'Unlock Session';
        primaryBtn.style.display = '';
        primaryBtn.onclick = () => openLockModal('unlock');
        if (relockBtn) relockBtn.style.display = 'none';
        if (manageBtn) manageBtn.style.display = 'none';
        if (disableBtn) disableBtn.style.display = 'none';
    }
}

function applyPreferencesLock(lockStatus) {
    latestLockStatus = lockStatus || { enabled: false, unlocked: true, sections: { privacy: false, permissions: false }, idleTimeoutMinutes: 15 };
    const privacyLocked = Boolean(latestLockStatus.enabled && latestLockStatus.sections?.privacy && !latestLockStatus.unlocked);
    const permLocked = Boolean(latestLockStatus.enabled && latestLockStatus.sections?.permissions && !latestLockStatus.unlocked);

    for (const id of PRIVACY_LOCK_CONTROL_IDS) {
        setControlLockState(document.getElementById(id), privacyLocked);
    }
    document.querySelectorAll('#setting-blocked-domains-list .blocked-domain-remove-btn').forEach((btn) => {
        setControlLockState(btn, privacyLocked);
    });

    applyPreferencesLockToPermissionsVault();
    renderBanner('privacy-lock-banner', privacyLocked, 'Privacy & Protection');
    renderBanner('permissions-lock-banner', permLocked, 'Permission Vault');
    renderLockCard(latestLockStatus);
}

export async function syncPolicyAndLockUI() {
    let policyStatus = { managedKeys: [], loaded: false };
    let lockStatus = { enabled: false, unlocked: true, sections: { privacy: false, permissions: false }, idleTimeoutMinutes: 15 };

    if (window.miseAPI?.getSystemPolicyStatus) {
        try {
            policyStatus = (await window.miseAPI.getSystemPolicyStatus()) || policyStatus;
        } catch (_) {}
    }
    if (window.miseAPI?.getPreferencesLockStatus) {
        try {
            lockStatus = (await window.miseAPI.getPreferencesLockStatus()) || lockStatus;
        } catch (_) {}
    }

    applySystemPolicyBadges(policyStatus);
    applyPreferencesLock(lockStatus);
}

function closeLockModal() {
    const modal = document.getElementById('PreferencesLockModal');
    if (modal) modal.style.display = 'none';
    activeModalMode = null;
}

function openLockModal(mode) {
    const modal = document.getElementById('PreferencesLockModal');
    if (!modal) return;
    activeModalMode = mode;

    const titleEl = document.getElementById('PreferencesLockModalTitle');
    const descEl = document.getElementById('PreferencesLockModalDesc');
    const currentRow = document.getElementById('PreferencesLockCurrentRow');
    const newRow = document.getElementById('PreferencesLockNewRow');
    const confirmRow = document.getElementById('PreferencesLockConfirmRow');
    const sectionsRow = document.getElementById('PreferencesLockSectionsRow');
    const idleRow = document.getElementById('PreferencesLockIdleRow');
    const currentInput = document.getElementById('PreferencesLockCurrentInput');
    const newInput = document.getElementById('PreferencesLockNewInput');
    const confirmInput = document.getElementById('PreferencesLockConfirmInput');
    const privacyCheck = document.getElementById('PreferencesLockSectionPrivacy');
    const permsCheck = document.getElementById('PreferencesLockSectionPermissions');
    const idleSelect = document.getElementById('PreferencesLockIdleSelect');
    const errorEl = document.getElementById('PreferencesLockError');
    const submitBtn = document.getElementById('PreferencesLockSubmitBtn');

    if (currentInput) currentInput.value = '';
    if (newInput) newInput.value = '';
    if (confirmInput) confirmInput.value = '';
    if (errorEl) {
        errorEl.textContent = '';
        errorEl.style.display = 'none';
    }

    if (privacyCheck) privacyCheck.checked = mode === 'setup' ? true : Boolean(latestLockStatus.sections?.privacy);
    if (permsCheck) permsCheck.checked = mode === 'setup' ? true : Boolean(latestLockStatus.sections?.permissions);
    if (idleSelect) idleSelect.value = String(latestLockStatus.idleTimeoutMinutes ?? 15);

    if (mode === 'setup') {
        if (titleEl) titleEl.textContent = 'Enable Preferences Lock';
        if (descEl) descEl.textContent = 'Set a local password (minimum 4 characters) to protect selected Preferences sections on this device.';
        if (currentRow) currentRow.style.display = 'none';
        if (newRow) newRow.style.display = 'flex';
        if (confirmRow) confirmRow.style.display = 'flex';
        if (sectionsRow) sectionsRow.style.display = 'flex';
        if (idleRow) idleRow.style.display = 'flex';
        if (submitBtn) submitBtn.textContent = 'Enable Lock';
    } else if (mode === 'unlock') {
        if (titleEl) titleEl.textContent = 'Unlock Preferences';
        if (descEl) descEl.textContent = 'Enter your Preferences lock password to unlock protected controls for this session.';
        if (currentRow) currentRow.style.display = 'flex';
        if (newRow) newRow.style.display = 'none';
        if (confirmRow) confirmRow.style.display = 'none';
        if (sectionsRow) sectionsRow.style.display = 'none';
        if (idleRow) idleRow.style.display = 'none';
        if (submitBtn) submitBtn.textContent = 'Unlock';
    } else if (mode === 'update') {
        if (titleEl) titleEl.textContent = 'Manage Preferences Lock';
        if (descEl) descEl.textContent = 'Confirm your current password to update protected sections, idle timeout, or password.';
        if (currentRow) currentRow.style.display = 'flex';
        if (newRow) newRow.style.display = 'flex';
        if (confirmRow) confirmRow.style.display = 'flex';
        if (sectionsRow) sectionsRow.style.display = 'flex';
        if (idleRow) idleRow.style.display = 'flex';
        if (submitBtn) submitBtn.textContent = 'Save Changes';
    } else if (mode === 'disable') {
        if (titleEl) titleEl.textContent = 'Disable Preferences Lock';
        if (descEl) descEl.textContent = 'Enter your current password to remove the local Preferences lock.';
        if (currentRow) currentRow.style.display = 'flex';
        if (newRow) newRow.style.display = 'none';
        if (confirmRow) confirmRow.style.display = 'none';
        if (sectionsRow) sectionsRow.style.display = 'none';
        if (idleRow) idleRow.style.display = 'none';
        if (submitBtn) submitBtn.textContent = 'Disable Lock';
    }

    modal.style.display = 'flex';
    const firstInput = mode === 'setup' ? newInput : currentInput;
    if (firstInput) firstInput.focus();
}

async function handleModalSubmit() {
    const currentVal = document.getElementById('PreferencesLockCurrentInput')?.value || '';
    const newVal = document.getElementById('PreferencesLockNewInput')?.value || '';
    const confirmVal = document.getElementById('PreferencesLockConfirmInput')?.value || '';
    const privacy = Boolean(document.getElementById('PreferencesLockSectionPrivacy')?.checked);
    const permissions = Boolean(document.getElementById('PreferencesLockSectionPermissions')?.checked);
    const idleTimeoutMinutes = parseInt(document.getElementById('PreferencesLockIdleSelect')?.value || '15', 10);
    const errorEl = document.getElementById('PreferencesLockError');

    const showErr = (msg) => {
        if (errorEl) {
            errorEl.textContent = msg;
            errorEl.style.display = 'block';
        }
    };

    let res = { success: false, error: 'Unavailable.' };

    if (activeModalMode === 'setup') {
        if (newVal !== confirmVal) {
            showErr('Passwords do not match.');
            return;
        }
        res = await window.miseAPI.setupPreferencesLock({
            password: newVal,
            sections: { privacy, permissions },
            idleTimeoutMinutes
        });
    } else if (activeModalMode === 'unlock') {
        res = await window.miseAPI.unlockPreferencesLock(currentVal);
    } else if (activeModalMode === 'update') {
        if (newVal && newVal !== confirmVal) {
            showErr('New passwords do not match.');
            return;
        }
        res = await window.miseAPI.updatePreferencesLock({
            currentPassword: currentVal,
            newPassword: newVal || undefined,
            sections: { privacy, permissions },
            idleTimeoutMinutes
        });
    } else if (activeModalMode === 'disable') {
        res = await window.miseAPI.disablePreferencesLock(currentVal);
    }

    if (!res || !res.success) {
        showErr((res && res.error) || 'Operation failed.');
        return;
    }

    closeLockModal();
    await syncPolicyAndLockUI();
    if (typeof onSyncAfterLockChange === 'function') {
        await onSyncAfterLockChange();
    }
}

export function setupPreferencesLockListeners(onSync = null) {
    onSyncAfterLockChange = onSync;
    if (typeof window !== 'undefined') {
        window.applyPreferencesLockToPermissionsVault = applyPreferencesLockToPermissionsVault;
    }

    const modal = document.getElementById('PreferencesLockModal');
    const cancelBtn = document.getElementById('PreferencesLockCancelBtn');
    const submitBtn = document.getElementById('PreferencesLockSubmitBtn');
    if (cancelBtn && !cancelBtn.dataset.bound) {
        cancelBtn.dataset.bound = '1';
        cancelBtn.onclick = closeLockModal;
    }
    if (submitBtn && !submitBtn.dataset.bound) {
        submitBtn.dataset.bound = '1';
        submitBtn.onclick = handleModalSubmit;
    }
    if (modal && !modal.dataset.bound) {
        modal.dataset.bound = '1';
        modal.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeLockModal();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                handleModalSubmit();
            }
        });
    }
}
