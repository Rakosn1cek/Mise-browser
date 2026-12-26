// modules/overlays/mobileSync.js
// Preferences UI controller, QR pairing modal, and inbox link receiver for Mise Mobile sync

import { generateQrSvg } from '../qrCode.js';
import { escapeHtml, showNotificationToast } from '../utils.js';
import { spawnTabWithUrl } from '../webview.js';

let inboxListenerRegistered = false;

function registerInboxListenerOnce() {
    if (inboxListenerRegistered) return;
    if (!window.miseAPI || typeof window.miseAPI.onMobileSyncInbox !== 'function') return;
    inboxListenerRegistered = true;

    window.miseAPI.onMobileSyncInbox((payload) => {
        if (!payload || typeof payload.url !== 'string') return;
        const sender = payload.deviceName ? escapeHtml(payload.deviceName) : 'Mise Mobile';
        if (payload.inboxMode === 'queue') {
            showNotificationToast(`Queued link from ${sender}: ${payload.title || payload.url}`, 'fa-mobile-screen-button');
            return;
        }
        spawnTabWithUrl(payload.url, true);
        showNotificationToast(`Opened link from ${sender}`, 'fa-mobile-screen-button');
    });
}

function renderPeersList(peers = []) {
    const listEl = document.getElementById('mobile-sync-peers-list');
    if (!listEl) return;

    if (!Array.isArray(peers) || peers.length === 0) {
        listEl.innerHTML = '<div style="font-size: 12px; color: var(--text-dim);">No Android devices paired yet.</div>';
        return;
    }

    listEl.innerHTML = peers.map((peer) => {
        const lastSync = peer.lastSyncAt ? new Date(peer.lastSyncAt).toLocaleString('en-GB') : 'Never';
        return `<div class="mobile-sync-peer-row" style="display: flex; justify-content: space-between; align-items: center; padding: 6px 8px; border: 1px solid var(--border); border-radius: 4px; margin-bottom: 6px;">
            <div>
                <div style="font-size: 13px; font-weight: 600;">${escapeHtml(peer.name || 'Android Device')}</div>
                <div style="font-size: 11px; color: var(--text-dim);">ID: ${escapeHtml(peer.deviceId)} · Last sync: ${escapeHtml(lastSync)}</div>
            </div>
            <button type="button" class="settings-action-btn mobile-sync-revoke-btn" data-device-id="${escapeHtml(peer.deviceId)}" style="padding: 4px 10px; font-size: 12px;">Revoke</button>
        </div>`;
    }).join('');

    listEl.querySelectorAll('.mobile-sync-revoke-btn').forEach((btn) => {
        btn.onclick = async () => {
            const deviceId = btn.getAttribute('data-device-id');
            if (!deviceId || !window.miseAPI || typeof window.miseAPI.mobileSyncRevokePeer !== 'function') return;
            const res = await window.miseAPI.mobileSyncRevokePeer(deviceId);
            if (!res || !res.ok) {
                showNotificationToast((res && res.error) || 'Failed to revoke device.', 'fa-triangle-exclamation');
                return;
            }
            await syncMobileSyncPreferencesUI();
        };
    });
}

function clearQrDisplay() {
    const qrContainer = document.getElementById('mobile-sync-qr-container');
    const cancelBtn = document.getElementById('mobile-sync-cancel-pair-btn');
    if (qrContainer) {
        qrContainer.innerHTML = '';
        qrContainer.style.display = 'none';
    }
    if (cancelBtn) {
        cancelBtn.style.display = 'none';
    }
}

export async function syncMobileSyncPreferencesUI(customConfig = null) {
    registerInboxListenerOnce();

    const enabledToggle = document.getElementById('setting-mobile-sync-enabled');
    const bindSelect = document.getElementById('setting-mobile-sync-bind-address');
    const historyToggle = document.getElementById('setting-mobile-sync-history');
    const inboxSelect = document.getElementById('setting-mobile-sync-inbox-mode');
    const statusBadge = document.getElementById('mobile-sync-status-badge');
    const pairBtn = document.getElementById('mobile-sync-pair-btn');

    if (customConfig) {
        if (enabledToggle) enabledToggle.checked = customConfig.mobile_sync_enabled === true;
        if (bindSelect) bindSelect.value = customConfig.mobile_sync_bind_address || '0.0.0.0';
        if (historyToggle) historyToggle.checked = customConfig.mobile_sync_history === true;
        if (inboxSelect) inboxSelect.value = customConfig.mobile_sync_inbox_mode === 'queue' ? 'queue' : 'open';
    }

    if (!window.miseAPI || typeof window.miseAPI.mobileSyncGetStatus !== 'function') return;
    try {
        const status = await window.miseAPI.mobileSyncGetStatus();
        if (!status) return;

        if (enabledToggle) enabledToggle.checked = Boolean(status.enabled);
        if (bindSelect && status.bindAddress) bindSelect.value = status.bindAddress;
        if (statusBadge) {
            if (status.running) {
                statusBadge.textContent = `Listening (:${status.port})`;
                statusBadge.style.color = '#9ece6a';
            } else {
                statusBadge.textContent = 'Stopped (Opt-In Off)';
                statusBadge.style.color = 'var(--text-dim)';
            }
        }
        if (pairBtn) {
            pairBtn.disabled = !status.enabled || Boolean(status.restrictedReason);
        }
        renderPeersList(status.peers || []);
    } catch (_) {}
}

export function setupMobileSyncPreferencesListeners() {
    registerInboxListenerOnce();

    const enabledToggle = document.getElementById('setting-mobile-sync-enabled');
    const bindSelect = document.getElementById('setting-mobile-sync-bind-address');
    const historyToggle = document.getElementById('setting-mobile-sync-history');
    const inboxSelect = document.getElementById('setting-mobile-sync-inbox-mode');
    const pairBtn = document.getElementById('mobile-sync-pair-btn');
    const cancelBtn = document.getElementById('mobile-sync-cancel-pair-btn');
    const qrContainer = document.getElementById('mobile-sync-qr-container');

    if (enabledToggle) {
        enabledToggle.onchange = async () => {
            if (!window.miseAPI || typeof window.miseAPI.mobileSyncSetEnabled !== 'function') return;
            const res = await window.miseAPI.mobileSyncSetEnabled(enabledToggle.checked);
            if (!res || !res.ok) {
                enabledToggle.checked = !enabledToggle.checked;
                showNotificationToast((res && res.error) || 'Failed to update Mobile Sync.', 'fa-triangle-exclamation');
                return;
            }
            if (!enabledToggle.checked) clearQrDisplay();
            await syncMobileSyncPreferencesUI();
        };
    }

    const saveSettingPatch = async (patch) => {
        if (!window.miseAPI || typeof window.miseAPI.updateBrowserSettings !== 'function') return;
        const ok = await window.miseAPI.updateBrowserSettings(patch);
        if (!ok) {
            showNotificationToast('Setting is locked or managed by system policy.', 'fa-lock');
            await syncMobileSyncPreferencesUI();
        }
    };

    if (bindSelect) {
        bindSelect.onchange = () => saveSettingPatch({ mobile_sync_bind_address: bindSelect.value });
    }
    if (historyToggle) {
        historyToggle.onchange = () => saveSettingPatch({ mobile_sync_history: historyToggle.checked });
    }
    if (inboxSelect) {
        inboxSelect.onchange = () => saveSettingPatch({ mobile_sync_inbox_mode: inboxSelect.value });
    }

    if (pairBtn) {
        pairBtn.onclick = async () => {
            if (!window.miseAPI || typeof window.miseAPI.mobileSyncStartPairing !== 'function') return;
            const res = await window.miseAPI.mobileSyncStartPairing();
            if (!res || !res.ok || !res.payload) {
                showNotificationToast((res && res.error) || 'Unable to start pairing.', 'fa-triangle-exclamation');
                return;
            }
            if (qrContainer) {
                const payloadJson = JSON.stringify(res.payload);
                const svg = generateQrSvg(payloadJson, { size: 280, ecc: 'L' });
                const hostsText = Array.isArray(res.payload.hosts) && res.payload.hosts.length > 0
                    ? res.payload.hosts.join(', ')
                    : 'No LAN/VPN IP detected';
                qrContainer.innerHTML = `<div style="display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px; background: var(--bg-main); border: 1px solid var(--border); border-radius: 6px;">
                    ${svg}
                    <div style="font-size: 12px; color: var(--text-dim);">Scan in Mise Mobile within 120s (${escapeHtml(hostsText)}:${res.payload.port})</div>
                    <button type="button" id="mobile-sync-copy-payload-btn" class="settings-action-btn" style="padding: 4px 10px; font-size: 12px;">Copy Pairing JSON</button>
                </div>`;
                qrContainer.style.display = 'block';
                const copyBtn = document.getElementById('mobile-sync-copy-payload-btn');
                if (copyBtn) {
                    copyBtn.onclick = async () => {
                        try {
                            await navigator.clipboard.writeText(payloadJson);
                            showNotificationToast('Pairing JSON copied to clipboard.', 'fa-clipboard');
                        } catch (_) {
                            showNotificationToast('Failed to copy pairing JSON.', 'fa-triangle-exclamation');
                        }
                    };
                }
            }
            if (cancelBtn) cancelBtn.style.display = 'inline-block';
        };
    }

    if (cancelBtn) {
        cancelBtn.onclick = async () => {
            if (window.miseAPI && typeof window.miseAPI.mobileSyncCancelPairing === 'function') {
                await window.miseAPI.mobileSyncCancelPairing();
            }
            clearQrDisplay();
        };
    }
}
