// modules/overlays/commands/systemCommands.js
// Command Palette definitions for Preferences & System, Diagnostics, Feedback, and WebRTC

import { spawnTabWithUrl } from '../../webview.js';
import { getActiveWebview, showNotificationToast } from '../../utils.js';
import { launchEmailComposer } from '../../emailHandler.js';
import { setWebRTCPolicy, inspectWebRTCStatus, cycleWebRTCPolicy, toggleWebRTCProtection } from '../../webrtcController.js';
import { togglePreferencesView } from '../preferences.js';
import { showBlockedDomainModal } from '../blockedDomainModal.js';

const openGuideTab = (fnName, pathFnName) => {
    if (typeof window[fnName] === 'function') {
        window[fnName]();
    } else if (window.miseAPI && typeof window.miseAPI[pathFnName] === 'function') {
        const url = window.miseAPI[pathFnName]();
        if (url) spawnTabWithUrl(url);
    }
};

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
        id: 'toggle-clock',
        title: 'Toggle Clock & Date Display',
        desc: 'Show or hide the live clock in the status bar and sidebar',
        details: 'Toggles the real-time clock widget displaying local date and time in the bottom status bar and vertical sidebar.',
        tip: 'Click on the clock at any time to cycle between date and time, time only, and seconds.',
        category: 'Preferences & System',
        icon: 'fa-regular fa-clock',
        keywords: ['clock', 'time', 'date', 'watch', 'hours', 'minutes', 'status'],
        action: () => window.toggleClock && window.toggleClock()
    },
    {
        id: 'cycle-clock-format',
        title: 'Cycle Clock Format (Date & Time / Time / Seconds)',
        desc: 'Switch between date and time, compact time, or time with seconds',
        details: 'Rotates the clock presentation mode between standard UK date and time, compact time-only, and high-precision seconds.',
        tip: 'You can also click the clock widget directly in the status bar or sidebar.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-stopwatch',
        keywords: ['clock', 'format', 'seconds', 'time', 'date', 'cycle', 'switch'],
        action: () => window.cycleClockFormat && window.cycleClockFormat()
    },
    {
        id: 'toggle-window-controls',
        title: 'Toggle Window Controls (Minimise, Maximise, Close)',
        desc: 'Show or hide window action buttons in the sidebar for desktop environments',
        details: 'Displays window management buttons at the top of the vertical sidebar. Ideal for desktop environments such as KDE or GNOME where native window buttons are hidden or disabled.',
        tip: 'Enable this if your desktop environment hides title bars on maximised windows.',
        category: 'Preferences & System',
        icon: 'fa-regular fa-window-restore',
        keywords: ['window', 'controls', 'minimize', 'minimise', 'maximize', 'maximise', 'close', 'restore', 'buttons', 'kde', 'gnome'],
        action: () => window.toggleWindowControls && window.toggleWindowControls()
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
        id: 'test-google-signin',
        title: 'Test Clean Google Sign-In Flow',
        desc: 'Open Google Sign-In in a clean, unauthenticated scratch partition',
        details: 'Purges cached Google auth tokens from the volatile private partition and launches a test tab to verify that Google accepts sign-in without security rejection (rrk=46).',
        tip: 'Use this diagnostic action to audit whether Google authentication works without risking your active workspace logins.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-shield-halved',
        actionId: 'test-google-signin',
        keywords: ['google', 'auth', 'signin', 'login', 'test', 'clean', 'diagnostic', 'rrk46'],
        action: async () => window.testCleanGoogleSignIn && window.testCleanGoogleSignIn()
    },
    {
        id: 'toggle-theme',
        title: 'Toggle Colour Theme (Dark / Light)',
        desc: 'Switch browser interface and webview styling between dark and light',
        details: 'Swaps UI theme variables and inverts webview rendering shaders to match your preferred ambient lighting.',
        tip: 'Quickly adapt screen contrast when working late or in brightly lit environments.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-circle-half-stroke',
        keywords: ['theme', 'dark', 'light', 'mode', 'colour', 'color'],
        action: () => window.toggleInterfaceTheme && window.toggleInterfaceTheme()
    },
    {
        id: 'toggle-menu-bar',
        title: 'Toggle Application Menu Bar',
        desc: 'Show or hide the native top application window menu bar',
        details: 'Toggles visibility of the top native window menu bar containing Electron application controls and default accelerators.',
        tip: 'Press F1 to reveal native menus when troubleshooting or accessing system shortcuts.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-window-maximize',
        actionId: 'toggle-menu-bar',
        shortcut: 'F1',
        keywords: ['menu', 'bar', 'top', 'native', 'window'],
        action: () => window.miseAPI && typeof window.miseAPI.toggleMenuBar === 'function' && window.miseAPI.toggleMenuBar()
    },
    {
        id: 'check-for-updates',
        title: 'Check for Updates',
        desc: 'Check GitHub Releases for newer Mise versions and release notes',
        details: 'Queries the GitHub release ledger to check if a newer Mise version is available, providing direct links to release notes and binary packages.',
        tip: 'Mise tracks upstream Electron and Chromium updates daily.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-arrows-rotate',
        keywords: ['update', 'upgrade', 'version', 'release', 'github', 'check'],
        action: () => window.checkForUpdates && window.checkForUpdates(true)
    },
    {
        id: 'show-welcome',
        title: 'Show Welcome & Quick Start Guide',
        desc: 'Open the offline introduction and keyboard shortcuts cheat sheet',
        details: 'Opens the local welcome guide detailing Mise navigation, Vim mode, Link Hints, split view, and search aliases.',
        tip: 'A great refresher on core keyboard chords and features.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-book-open',
        keywords: ['welcome', 'guide', 'start', 'help', 'tutorial', 'intro', 'shortcuts', 'onboarding'],
        action: () => openGuideTab('openWelcomeTab', 'getWelcomePath')
    },
    {
        id: 'show-whats-new',
        title: "Show What's New",
        desc: 'Open release highlights for this version in a new tab',
        details: 'Opens the offline release highlights page covering recent features, performance improvements, and security updates.',
        tip: 'Close the tab with Ctrl+X when finished reading.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-sparkles',
        keywords: ['whats', 'new', 'update', 'changelog', 'release', 'notes', 'version'],
        action: () => openGuideTab('openWhatsNewTab', 'getWhatsNewPath')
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
        id: 'toggle-diagnostics-recording',
        title: 'Toggle Diagnostics Recording (In-Memory)',
        desc: 'Enable or disable local in-memory diagnostic event logging (OFF by default)',
        details: 'Controls the local ring buffer for capturing renderer errors and navigation warnings. Never transmits data across the network.',
        tip: 'Toggle recording on when reproducing issues before generating an issue report.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-clipboard-check',
        actionId: 'toggle-diagnostics-recording',
        keywords: ['diagnostics', 'recording', 'telemetry', 'privacy', 'logs', 'debug'],
        action: () => window.toggleDiagnosticsRecording && window.toggleDiagnosticsRecording()
    },
    {
        id: 'submit-feedback-or-report-bug',
        title: 'Submit Feedback or Report Bug',
        desc: 'Open GitHub Issues or Discussions in a new tab to report problems or share feedback',
        details: 'Opens the official Mise GitHub repository in a new tab so you can report bugs, submit feedback, or ask questions in Discussions.',
        tip: 'Mise has zero telemetry: your feedback directly shapes future releases.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-comment-dots',
        actionId: 'submit-feedback-or-report-bug',
        keywords: ['feedback', 'bug', 'report', 'issue', 'github', 'discussion', 'support', 'help', 'suggest'],
        action: () => spawnTabWithUrl('https://github.com/Rakosn1cek/Mise-browser/issues')
    },
    {
        id: 'contact-developer-email',
        title: 'Send Feedback via Email',
        desc: 'Open email client or configured webmail to send feedback directly to the developer',
        details: 'Launches your configured email composer pre-addressed to rakosn1cek@zohomail.eu. Supports webmail compose modals (Zoho, Gmail, Outlook, Proton, Fastmail) and system mailto.',
        tip: 'Ideal for reporting visual glitches, subtle quirks, or sharing quick thoughts directly.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-envelope',
        actionId: 'contact-developer-email',
        keywords: ['email', 'mail', 'feedback', 'contact', 'developer', 'support', 'paper cut', 'bug', 'report', 'webmail'],
        action: () => launchEmailComposer()
    },
    {
        id: 'open-matrix-community',
        title: 'Join Matrix Community Chat',
        desc: 'Connect with other Mise users on Matrix (#mise-browser:matrix.org)',
        details: 'Opens the official Mise Browser Matrix community room in a new tab via matrix.to. Chat, share customisations, or report quirks in real time.',
        tip: 'Matrix is open and federated. Accessible directly in the browser via Element Web.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-comments',
        actionId: 'open-matrix-community',
        keywords: ['matrix', 'chat', 'community', 'element', 'forum', 'feedback', 'discussion', 'support', 'room'],
        action: () => spawnTabWithUrl('https://matrix.to/#/#mise-browser:matrix.org')
    },
    {
        id: 'open-github-discussions',
        title: 'Open GitHub Discussions',
        desc: 'Join the community forum to share setups, ask questions, and suggest ideas',
        details: 'Opens the official Mise GitHub Discussions forum in a new tab to converse with the developer and other users.',
        tip: 'Share your Tokyo Night customisations, dotfiles, or workflow tips.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-comments',
        actionId: 'open-github-discussions',
        keywords: ['discussions', 'forum', 'community', 'ideas', 'feedback', 'github', 'chat'],
        action: () => spawnTabWithUrl('https://github.com/Rakosn1cek/Mise-browser/discussions')
    },
    {
        id: 'webrtc-policy-balanced',
        title: 'WebRTC: Set Policy to Balanced (Hide Local LAN IPs)',
        desc: 'Default protection: binds to public interface only and shields internal LAN addresses',
        details: 'Protects local network IP addresses from discovery whilst allowing standard public WebRTC calls.',
        tip: 'Best balance for everyday browsing and video conferencing.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-shield-halved',
        actionId: 'webrtc-policy-balanced',
        keywords: ['webrtc', 'balanced', 'default', 'privacy', 'hide', 'lan', 'ip'],
        action: () => setWebRTCPolicy('default_public_interface_only')
    },
    {
        id: 'webrtc-policy-strict',
        title: 'WebRTC: Set Policy to Strict (Block Non-Proxied UDP)',
        desc: 'VPN and Proxy Guard: blocks direct UDP queries to prevent IP address leaks',
        details: 'Forces all WebRTC traffic through configured proxies and drops direct UDP candidate probes.',
        tip: 'Essential when using commercial VPNs or SOCKS proxies.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-lock',
        actionId: 'webrtc-policy-strict',
        keywords: ['webrtc', 'strict', 'proxy', 'vpn', 'leak', 'udp', 'block'],
        action: () => setWebRTCPolicy('disable_non_proxied_udp')
    },
    {
        id: 'webrtc-policy-disabled',
        title: 'WebRTC: Set Policy to Disabled (Neutralise WebRTC APIs)',
        desc: 'Maximum privacy: completely disables RTCPeerConnection and STUN probing',
        details: 'Stubs out WebRTC constructors in untrusted guest frames so pages cannot initiate peer connections.',
        tip: 'Completely eliminates WebRTC fingerprinting and socket connections.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-ban',
        actionId: 'webrtc-policy-disabled',
        keywords: ['webrtc', 'disable', 'block', 'off', 'neutralise', 'kill'],
        action: () => setWebRTCPolicy('disabled')
    },
    {
        id: 'webrtc-policy-permissive',
        title: 'WebRTC: Set Policy to Permissive (Standard Chromium)',
        desc: 'Permits full peer discovery and local interface enumeration',
        details: 'Restores default Chromium WebRTC behaviour with unrestricted network candidate probing.',
        tip: 'Use only if troubleshooting legacy peer-to-peer applications.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-globe',
        actionId: 'webrtc-policy-permissive',
        keywords: ['webrtc', 'permissive', 'standard', 'default', 'chromium', 'allow'],
        action: () => setWebRTCPolicy('default')
    },
    {
        id: 'cycle-webrtc-policy',
        title: 'WebRTC: Cycle IP Handling Policy',
        desc: 'Rotate between Balanced, Strict (Proxy/VPN), Disabled, and Permissive',
        details: 'Cycles the WebRTC network interface binding and API availability policy immediately across all active browser sessions.',
        tip: 'Use Strict or Disabled when routing through VPNs or proxies to prevent IP leaks.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-arrows-rotate',
        actionId: 'cycle-webrtc-policy',
        keywords: ['webrtc', 'ip', 'leak', 'vpn', 'proxy', 'privacy', 'security', 'cycle', 'policy'],
        action: () => cycleWebRTCPolicy()
    },
    {
        id: 'toggle-webrtc-protection',
        title: 'WebRTC: Toggle Protection (Balanced / Disabled)',
        desc: 'Fast toggle between balanced protection and fully disabled WebRTC',
        details: 'Toggles WebRTC peer connections off entirely or restores the balanced default public interface policy across active sessions.',
        tip: 'Disabling WebRTC blocks RTCPeerConnection and STUN probing on untrusted websites.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-user-shield',
        actionId: 'toggle-webrtc-protection',
        keywords: ['webrtc', 'disable', 'block', 'privacy', 'leak', 'stun', 'toggle', 'shield'],
        action: () => toggleWebRTCProtection()
    },
    {
        id: 'inspect-webrtc-status',
        title: 'WebRTC: View Current Protection Posture',
        desc: 'Display on-screen status badge showing active WebRTC IP policy',
        details: 'Queries active configuration and displays the current WebRTC leak protection state in an on-screen toast.',
        tip: 'Quickly verify your WebRTC posture without opening Preferences.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-circle-info',
        actionId: 'inspect-webrtc-status',
        keywords: ['webrtc', 'status', 'check', 'info', 'view', 'current'],
        action: () => inspectWebRTCStatus()
    },
    {
        id: 'manage-blocked-sites',
        title: 'Manage Blocked Sites',
        desc: 'Open Privacy Preferences to add or remove blocked domains',
        details: 'Opens the Blocked Sites list in Preferences where domains and subdomains can be blocked across all workspaces.',
        tip: 'Blocked Sites are enforced across every workspace, including Private.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-ban',
        actionId: 'manage-blocked-sites',
        keywords: ['block', 'blocked', 'domain', 'site', 'parental', 'filter', 'privacy'],
        action: () => togglePreferencesView({ tab: 'tab-privacy', focusSelector: '#setting-blocked-domain-input' })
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
        id: 'open-proxy-settings',
        title: 'Open Proxy & PAC Routing Settings',
        desc: 'Configure per-partition SOCKS5, HTTP proxies, and PAC domain rules',
        details: 'Opens the Network & Proxy Routing panel inside Privacy & Protection Preferences.',
        tip: 'Route individual workspaces or Private Profile through Tor, SSH tunnels, or selective PAC rules.',
        category: 'Preferences & System',
        icon: 'fa-solid fa-route',
        keywords: ['proxy', 'pac', 'socks5', 'tor', 'tunnel', 'vpn', 'routing', 'partition'],
        action: async () => {
            await togglePreferencesView({ tab: 'tab-privacy', focusSelector: '#setting-proxy-scope' });
            document.getElementById('setting-proxy-routing-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
