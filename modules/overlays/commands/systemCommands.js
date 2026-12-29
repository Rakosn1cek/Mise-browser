// modules/overlays/commands/systemCommands.js
// Command Palette definitions for Preferences & System and Diagnostics

import { getActiveWebview, showNotificationToast } from '../../utils.js';
import { togglePreferencesView } from '../preferences.js';
import { showBlockedDomainModal } from '../blockedDomainModal.js';

export const SYSTEM_COMMANDS = [
    // Preferences & System
    {
        id: 'open-preferences',
        title: 'Open Preferences',
        desc: 'Configure GPU switches, themes, spellcheck language, and email handler',
        details: 'Opens the full-page configuration view controlling hardware acceleration, renderer process caps, background throttling, and appearance.',
        tip: 'Press Ctrl+H or ? in NORMAL mode to access deep browser tuning and settings.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-sliders',
        actionId: 'toggle-help',
        shortcut: 'Ctrl+H',
        keywords: ['preferences', 'settings', 'config', 'gpu', 'theme', 'options'],
        action: () => togglePreferencesView()
    },
    {
        id: 'toggle-private-mode',
        title: 'Switch to Private Workspace',
        desc: 'Jump into dedicated volatile in-memory workspace',
        details: 'Switches to the isolated Private workspace where cookies, cache, and history are kept in volatile memory and purged upon exit.',
        tip: 'Press Ctrl+Shift+P to jump directly into the Private workspace.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-user-secret',
        actionId: 'toggle-private-mode',
        shortcut: 'Ctrl+Shift+P',
        keywords: ['private', 'incognito', 'privacy', 'partition'],
        action: () => (window.togglePrivateWorkspace || window.handlePrivateBrowsingStateShift)?.()
    },
    {
        id: 'open-diagnostics',
        title: 'Open Diagnostics & Health Hub',
        desc: 'View system health, memory utilisation, logs, and generate sanitised bug reports',
        details: 'Opens the Diagnostics modal overlay displaying Electron runtime versions, GPU acceleration states, process memory breakdown, and volatile in-memory logs.',
        tip: 'Zero telemetry: all diagnostic statistics remain 100% local to your machine.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-stethoscope',
        actionId: 'open-diagnostics',
        keywords: ['diagnostics', 'diag', 'health', 'bug', 'report', 'issue', 'memory', 'logs', 'system'],
        action: () => window.toggleDiagnosticsView && window.toggleDiagnosticsView()
    },
    {
        id: 'block-current-domain',
        title: 'Block Current Domain',
        desc: 'Add the active tab domain to Blocked Sites and block access immediately',
        details: 'Extracts the hostname of the active tab, adds it to Blocked Sites (removing it from Trusted Sites if present), and blocks the current page.',
        tip: 'Useful for quickly blocking distracting or unwanted domains.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-shield-xmark',
        actionId: 'block-current-domain',
        keywords: ['block', 'domain', 'site', 'current', 'tab', 'parental'],
        action: async () => {
            const wv = getActiveWebview();
            const rawUrl = wv && typeof wv.getURL === 'function' ? wv.getURL() : '';
            let host = '';
            try {
                const parsed = new URL(rawUrl);
                if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                    host = parsed.hostname;
                }
            } catch (_) {}
            if (!host) {
                showNotificationToast('No active HTTP/HTTPS domain to block.');
                return;
            }
            if (!window.miseAPI || typeof window.miseAPI.addBlockedDomain !== 'function') return;
            const res = await window.miseAPI.addBlockedDomain(host);
            if (!res || !res.success) {
                showNotificationToast((res && res.error) || 'Could not block current domain.');
                return;
            }
            const note = res.removedFromTrusted
                ? `Blocked ${res.domain} (removed from Trusted Sites).`
                : `Blocked ${res.domain}.`;
            showNotificationToast(note);
            try {
                if (typeof wv.canGoBack === 'function' && wv.canGoBack() && typeof wv.goBack === 'function') {
                    wv.goBack();
                } else if (typeof wv.loadURL === 'function') {
                    wv.loadURL('about:blank');
                }
            } catch (_) {}
            showBlockedDomainModal({ host: res.domain, url: rawUrl });
        }
    },
    {
        id: 'test-active-tab-proxy',
        title: 'Test Active Tab Proxy Resolution',
        desc: 'Resolve which proxy or PAC route applies to the active tab URL',
        details: 'Queries Electron session.resolveProxy() for the active webview URL and its container partition.',
        tip: 'Use this to verify that selective PAC rules match or bypass the intended domains.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-network-wired',
        keywords: ['proxy', 'pac', 'test', 'resolve', 'route', 'socks5', 'debug'],
        action: async () => {
            const wv = getActiveWebview();
            const rawUrl = wv && typeof wv.getURL === 'function' ? wv.getURL() : '';
            const partition = wv && typeof wv.getAttribute === 'function' ? (wv.getAttribute('partition') || 'persist:default') : 'persist:default';
            if (!rawUrl || (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://'))) {
                showNotificationToast('No active HTTP/HTTPS URL to resolve.');
                return;
            }
            if (!window.miseAPI || typeof window.miseAPI.resolveProxyUrl !== 'function') return;
            const res = await window.miseAPI.resolveProxyUrl({ partition, url: rawUrl });
            if (res && res.ok) {
                showNotificationToast(`Proxy (${partition}): ${res.result}`);
            } else {
                showNotificationToast((res && res.error) || 'Could not resolve proxy for active tab.');
            }
        }
    }
];
