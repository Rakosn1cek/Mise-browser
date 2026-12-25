// modules/overlays/sentinel/sentinelPreferences.js
// Preferences > Sentinel toggles and Workspace Security Posture controls (100% textContent)

import { state } from '../../state.js';
import { cancelSentinelPreclickPreview } from '../sentinelPreview.js';
import { dismissSocialGuardCard } from '../sentinelSocialGuard.js';
import { syncSentinelStatusBadge, cycleActiveWorkspaceSentinelPosture } from '../../statusBar.js';

const SENTINEL_CHILD_TOGGLES = [
    ['setting-sentinel-auto-quarantine', 'sentinel_auto_quarantine'],
    ['setting-sentinel-os-av', 'sentinel_os_av_enabled'],
    ['setting-sentinel-hash-reputation', 'sentinel_hash_reputation'],
    ['setting-sentinel-pkg-intel', 'sentinel_pkg_intel'],
    ['setting-sentinel-signed-feeds', 'sentinel_signed_feeds'],
    ['setting-sentinel-preclick-preview', 'sentinel_preclick_preview'],
    ['setting-sentinel-social-guard', 'sentinel_social_guard']
];

const POSTURE_DESCRIPTIONS = {
    standard: 'Balanced local protection inheriting global Preferences.',
    hardened: 'Forces Social Guard and Auto-Quarantine; disables outbound Sentinel lookups.',
    research: 'Forces Social Guard and Pre-Click Preview; keeps downloads unmoved for manual triage.',
    engineering: 'Prioritises package manifest auditing and code-host Pre-Click Risk Previews.'
};

function syncWorkspacePostureControl(enabled) {
    const ws = state.sessionState?.current_workspace || 'Workspace 1';
    const isPrivate = Boolean(ws === 'Private' || state.globalPrivateModeActive);
    const rawPosture = (state.sentinelWorkspacePostures && state.sentinelWorkspacePostures[ws]) || state.sentinelActivePosture || 'standard';
    const posture = (!isPrivate && Object.hasOwn(POSTURE_DESCRIPTIONS, rawPosture)) ? rawPosture : 'standard';

    const wsBadge = document.getElementById('setting-sentinel-posture-workspace');
    if (wsBadge) wsBadge.textContent = isPrivate ? 'Private (Local-Only)' : ws;

    const selectEl = document.getElementById('setting-sentinel-workspace-posture');
    const cycleBtn = document.getElementById('setting-sentinel-cycle-posture-btn');
    const descEl = document.getElementById('setting-sentinel-posture-desc');

    if (selectEl) {
        selectEl.value = posture;
        selectEl.disabled = !enabled || isPrivate;
    }
    if (cycleBtn) {
        cycleBtn.disabled = !enabled || isPrivate;
    }
    if (descEl) {
        descEl.textContent = isPrivate
            ? 'Private Mode posture is fixed to local-only protection.'
            : POSTURE_DESCRIPTIONS[posture];
    }
}

export function syncSentinelPreferencesUI(cfg = {}) {
    const enabled = cfg.sentinel_enabled === true;
    state.sentinelEnabled = enabled;
    state.sentinelStatusBadge = cfg.sentinel_status_badge !== false;
    state.sentinelPreclickPreview = cfg.sentinel_preclick_preview === true;
    state.sentinelSocialGuard = cfg.sentinel_social_guard === true;
    if (cfg.sentinel_workspace_postures && typeof cfg.sentinel_workspace_postures === 'object' && !Array.isArray(cfg.sentinel_workspace_postures)) {
        state.sentinelWorkspacePostures = { ...cfg.sentinel_workspace_postures };
    }
    const master = document.getElementById('setting-sentinel-enabled');
    if (master) master.checked = enabled;
    const badgeToggle = document.getElementById('setting-sentinel-status-badge');
    if (badgeToggle) badgeToggle.checked = state.sentinelStatusBadge;

    for (let i = 0; i < SENTINEL_CHILD_TOGGLES.length; i += 1) {
        const [domId, key] = SENTINEL_CHILD_TOGGLES[i];
        const el = document.getElementById(domId);
        if (!el) continue;
        el.checked = cfg[key] === true;
        el.disabled = !enabled;
    }

    syncWorkspacePostureControl(enabled);

    const openConsoleBtn = document.getElementById('setting-sentinel-open-console-btn');
    const openVaultBtn = document.getElementById('setting-sentinel-open-vault-btn');
    if (openConsoleBtn) openConsoleBtn.disabled = !enabled;
    if (openVaultBtn) openVaultBtn.disabled = !enabled;
}

export function bindSentinelPreferenceControls({ openSecurityConsole, openQuarantineVault } = {}) {
    const openConsoleBtn = document.getElementById('setting-sentinel-open-console-btn');
    const openVaultBtn = document.getElementById('setting-sentinel-open-vault-btn');
    const master = document.getElementById('setting-sentinel-enabled');

    if (master) {
        master.onchange = async () => {
            const enabled = master.checked;
            state.sentinelEnabled = enabled;
            if (!enabled) {
                cancelSentinelPreclickPreview();
                dismissSocialGuardCard();
            }
            for (let i = 0; i < SENTINEL_CHILD_TOGGLES.length; i += 1) {
                const el = document.getElementById(SENTINEL_CHILD_TOGGLES[i][0]);
                if (el) el.disabled = !enabled;
            }
            syncWorkspacePostureControl(enabled);
            if (openConsoleBtn) openConsoleBtn.disabled = !enabled;
            if (openVaultBtn) openVaultBtn.disabled = !enabled;
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ sentinel_enabled: enabled });
            }
            syncSentinelStatusBadge();
        };
    }

    const postureSelect = document.getElementById('setting-sentinel-workspace-posture');
    const cyclePostureBtn = document.getElementById('setting-sentinel-cycle-posture-btn');
    const postureDesc = document.getElementById('setting-sentinel-posture-desc');

    if (postureSelect) {
        postureSelect.onchange = async () => {
            const ws = state.sessionState?.current_workspace || 'Workspace 1';
            if (ws === 'Private' || state.globalPrivateModeActive) {
                syncWorkspacePostureControl(state.sentinelEnabled);
                return;
            }
            const prevPosture = (state.sentinelWorkspacePostures && state.sentinelWorkspacePostures[ws]) || state.sentinelActivePosture || 'standard';
            const nextPosture = postureSelect.value;
            if (window.miseAPI && typeof window.miseAPI.sentinelSetWorkspacePosture === 'function') {
                try {
                    const res = await window.miseAPI.sentinelSetWorkspacePosture({ workspace: ws, posture: nextPosture });
                    if (!res || res.success !== true) {
                        postureSelect.value = Object.hasOwn(POSTURE_DESCRIPTIONS, prevPosture) ? prevPosture : 'standard';
                        if (postureDesc && res?.reason === 'MANAGED_BY_POLICY') {
                            postureDesc.textContent = 'Managed by system policy.';
                        }
                        return;
                    }
                    if (!state.sentinelWorkspacePostures) state.sentinelWorkspacePostures = {};
                    state.sentinelWorkspacePostures[ws] = res.posture;
                    state.sentinelActivePosture = res.posture;
                    syncWorkspacePostureControl(state.sentinelEnabled);
                    syncSentinelStatusBadge(ws, false);
                } catch {
                    postureSelect.value = Object.hasOwn(POSTURE_DESCRIPTIONS, prevPosture) ? prevPosture : 'standard';
                }
            }
        };
    }

    if (cyclePostureBtn) {
        cyclePostureBtn.onclick = async () => {
            const res = await cycleActiveWorkspaceSentinelPosture();
            if (res && res.reason === 'MANAGED_BY_POLICY') {
                if (postureDesc) postureDesc.textContent = 'Managed by system policy.';
                return;
            }
            syncWorkspacePostureControl(state.sentinelEnabled);
        };
    }

    const badgeToggle = document.getElementById('setting-sentinel-status-badge');
    if (badgeToggle) {
        badgeToggle.onchange = async () => {
            state.sentinelStatusBadge = badgeToggle.checked;
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ sentinel_status_badge: badgeToggle.checked });
            }
            syncSentinelStatusBadge();
        };
    }

    if (openConsoleBtn && typeof openSecurityConsole === 'function') {
        openConsoleBtn.onclick = async () => {
            if (state.preferencesActive && typeof window.togglePreferencesView === 'function') {
                await window.togglePreferencesView();
            }
            openSecurityConsole({ tab: 'scanner' });
        };
    }

    if (openVaultBtn && typeof openQuarantineVault === 'function') {
        openVaultBtn.onclick = async () => {
            if (state.preferencesActive && typeof window.togglePreferencesView === 'function') {
                await window.togglePreferencesView();
            }
            openQuarantineVault();
        };
    }

    for (let i = 0; i < SENTINEL_CHILD_TOGGLES.length; i += 1) {
        const [domId, key] = SENTINEL_CHILD_TOGGLES[i];
        const el = document.getElementById(domId);
        if (!el) continue;
        el.onchange = async () => {
            if (key === 'sentinel_preclick_preview') {
                state.sentinelPreclickPreview = el.checked;
                if (!el.checked) cancelSentinelPreclickPreview();
            } else if (key === 'sentinel_social_guard') {
                state.sentinelSocialGuard = el.checked;
                if (!el.checked) dismissSocialGuardCard();
            }
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ [key]: el.checked });
            }
        };
    }
}
