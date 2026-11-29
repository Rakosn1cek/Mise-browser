// modules/webrtcController.js
// WebRTC IP leak protection policy state, labels, and runtime IPC synchronisation

import { showNotificationToast } from './utils.js';
import { setTargetUrl } from './statusBar.js';

export const WEBRTC_LABELS = {
    default_public_interface_only: 'Balanced: Hide Local LAN IPs',
    disable_non_proxied_udp: 'Strict: Block Non-Proxied UDP',
    disabled: 'Disabled: Neutralise WebRTC APIs',
    default: 'Permissive: Standard Chromium'
};

export function getWebRTCReadableLabel(policy) {
    return WEBRTC_LABELS[policy] || policy || 'Balanced: Hide Local LAN IPs';
}

export async function setWebRTCPolicy(targetPolicy) {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return null;
    try {
        const cfg = (await window.miseAPI.getBrowserSettings()) || {};
        cfg.webrtc_policy = targetPolicy;
        if (typeof window.miseAPI.updateBrowserSettings === 'function') {
            await window.miseAPI.updateBrowserSettings(cfg);
        }

        const prefSelect = document.getElementById('setting-webrtc-policy');
        if (prefSelect) prefSelect.value = targetPolicy;

        const readable = getWebRTCReadableLabel(targetPolicy);
        showNotificationToast(`WebRTC Policy: ${readable}`);
        setTargetUrl(`WebRTC Policy: ${readable}`, 3500);

        return targetPolicy;
    } catch (err) {
        console.error('Failed to set WebRTC policy:', err);
        return null;
    }
}

export async function inspectWebRTCStatus() {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return;
    try {
        const cfg = (await window.miseAPI.getBrowserSettings()) || {};
        const currentPolicy = cfg.webrtc_policy || 'default_public_interface_only';
        const readable = getWebRTCReadableLabel(currentPolicy);
        showNotificationToast(`Active WebRTC Policy: ${readable}`);
        setTargetUrl(`Active WebRTC Policy: ${readable}`, 4000);
    } catch (err) {}
}

export async function cycleWebRTCPolicy() {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return null;
    try {
        const cfg = (await window.miseAPI.getBrowserSettings()) || {};
        const currentPolicy = cfg.webrtc_policy || 'default_public_interface_only';
        const policyCycle = [
            'default_public_interface_only',
            'disable_non_proxied_udp',
            'disabled',
            'default'
        ];
        const nextIndex = (policyCycle.indexOf(currentPolicy) + 1) % policyCycle.length;
        const nextPolicy = policyCycle[nextIndex];

        return await setWebRTCPolicy(nextPolicy);
    } catch (err) {
        console.error('Failed to cycle WebRTC policy:', err);
        return null;
    }
}

export async function toggleWebRTCProtection() {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return null;
    try {
        const cfg = (await window.miseAPI.getBrowserSettings()) || {};
        const currentPolicy = cfg.webrtc_policy || 'default_public_interface_only';
        const nextPolicy = currentPolicy === 'disabled'
            ? 'default_public_interface_only'
            : 'disabled';

        return await setWebRTCPolicy(nextPolicy);
    } catch (err) {
        console.error('Failed to toggle WebRTC protection:', err);
        return null;
    }
}
