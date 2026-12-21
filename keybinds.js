// keybinds.js
// Centralised action registry and keybind configuration manager for Mise Browser

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFileSync } = require('./main/atomicFile');

const DEFAULT_KEYBINDS = {
    'toggle-menu-bar': 'F1',
    'spawn-tab': 'Ctrl+T',
    'toggle-address': 'Ctrl+L',
    'toggle-dashboard': 'Ctrl+Shift+W',
    'reload-active-tab': 'Ctrl+R',
    'remove-tab': 'Ctrl+X',
    'restore-closed-tab': 'Ctrl+Shift+R',
    'focus-nav-buttons': 'Ctrl+Tab',
    'toggle-notifications': 'Ctrl+Shift+N',
    'focus-webview': 'Ctrl+W',
    'trigger-hints': 'Ctrl+F',
    'trigger-glance': 'Ctrl+G',
    'toggle-help': 'Ctrl+H',
    'toggle-private-mode': 'Ctrl+Shift+P',
    'toggle-palette': 'Ctrl+P',
    'toggle-find': 'Ctrl+Shift+F',
    'toggle-devtools': ['Ctrl+Shift+I', 'F12'],
    'toggle-notes': 'Ctrl+N',
    'toggle-zen-mode': 'Ctrl+Shift+Z',
    'set-quickmark': 'Ctrl+Shift+Q',
    'jump-quickmark': 'Ctrl+J',
    'add-bookmark': 'Ctrl+Shift+A',
    'toggle-bookmarks': 'Ctrl+Shift+B',
    'toggle-global-media': 'F10',
    'toggle-tab-audio-mute': 'Ctrl+M',
    'toggle-history': 'Ctrl+Shift+H',
    'toggle-downloads': 'Ctrl+Shift+D',
    'toggle-status-bar': 'Ctrl+/',
    'toggle-split': 'Ctrl+Shift+S',
    'switch-split-focus': 'Ctrl+O',
    'swap-split-panes': 'Ctrl+\\',
    'toggle-dark-reader': 'Ctrl+D',
    'toggle-tui-mode': 'F8',
    'toggle-reader-view': 'F9',
    'toggle-pin-tab': 'F4',
    'rename-tab': 'F2',
    'export-reader-to-notes': 'Ctrl+Shift+E',
    'save-selection-to-notes': 'Ctrl+Shift+C',
    'play-in-mpv': 'Ctrl+Shift+Y',
    'send-to-mobile': 'Ctrl+Shift+M',
    'zoom-in': ['Ctrl+=', 'Ctrl+Shift+=', 'Ctrl+Plus', 'Ctrl+Shift+Plus'],
    'zoom-out': ['Ctrl+-', 'Ctrl+_'],
    'zoom-reset': 'Ctrl+0',
    'toggle-task-manager': 'Ctrl+Shift+T',
    'inspect-site-certificate': 'Ctrl+Shift+K'
};

const ACTION_METADATA = {
    'toggle-menu-bar': { label: 'Toggle Mise Settings (Menu Bar)', category: 'System' },
    'spawn-tab': { label: 'New Blank Tab', category: 'Navigation & Workspaces' },
    'toggle-address': { label: 'Focus Address Bar (Status Bar)', category: 'Navigation & Workspaces' },
    'toggle-dashboard': { label: 'Toggle Workspace Dashboard', category: 'Workspaces & Dashboard' },
    'create-workspace': { label: 'Create New Workspace', category: 'Workspaces & Dashboard' },
    'rename-workspace': { label: 'Rename Current Workspace', category: 'Workspaces & Dashboard' },
    'delete-workspace': { label: 'Delete Current Workspace', category: 'Workspaces & Dashboard' },
    'reload-active-tab': { label: 'Reload Active Tab', category: 'Navigation & Workspaces' },
    'remove-tab': { label: 'Close Current Tab', category: 'Navigation & Workspaces' },
    'restore-closed-tab': { label: 'Restore Last Closed Tab', category: 'Navigation & Workspaces' },
    'rename-tab': { label: 'Rename Active Tab', category: 'Navigation & Workspaces' },
    'focus-sidebar': { label: 'Focus Sidebar Tab List', category: 'Navigation & Workspaces' },
    'focus-nav-buttons': { label: 'Focus Navigation Buttons', category: 'Navigation & Workspaces' },
    'toggle-notifications': { label: 'Toggle Notifications & Activity Overlay', category: 'Navigation & Workspaces' },
    'focus-webview': { label: 'Focus Active Webview', category: 'Navigation & Workspaces' },
    'trigger-hints': { label: 'Toggle Link Hints Overlay', category: 'Web Interaction' },
    'trigger-glance': { label: 'Toggle Ephemeral Tab Peek Hints (Glance)', category: 'Web Interaction' },
    'toggle-help': { label: 'Toggle Preferences / Help', category: 'System' },
    'toggle-private-mode': { label: 'Switch to / from Private Workspace', category: 'Navigation & Workspaces' },
    'toggle-palette': { label: 'Toggle Command Palette', category: 'Navigation & Workspaces' },
    'toggle-find': { label: 'Find In Page', category: 'Web Interaction' },
    'find-next': { label: 'Find Next Match', category: 'Web Interaction' },
    'find-previous': { label: 'Find Previous Match', category: 'Web Interaction' },
    'toggle-devtools': { label: 'Toggle Active Webview DevTools', category: 'Web Interaction' },
    'toggle-notes': { label: 'Open Quick Notes Overlay', category: 'Navigation & Workspaces' },
    'toggle-zen-mode': { label: 'Toggle Sidebar Expansion (Expand/Collapse)', category: 'Navigation & Workspaces' },
    'set-quickmark': { label: 'Set Quickmark', category: 'Web Interaction' },
    'jump-quickmark': { label: 'Jump to Quickmark', category: 'Web Interaction' },
    'add-bookmark': { label: 'Add Current Page to Bookmarks', category: 'Web Interaction' },
    'toggle-bookmarks': { label: 'Open Bookmarks and Quickmarks', category: 'Navigation & Workspaces' },
    'toggle-global-media': { label: 'Play/Pause Media Playback Globally', category: 'Web Interaction' },
    'toggle-tab-audio-mute': { label: 'Toggle Audio Mute on Active Tab', category: 'Web Interaction' },
    'toggle-global-audio-mute': { label: 'Toggle Audio Mute Globally (All Tabs)', category: 'Web Interaction' },
    'toggle-history': { label: 'Toggle Actionable History', category: 'Navigation & Workspaces' },
    'toggle-downloads': { label: 'Toggle Downloads Shelf', category: 'Navigation & Workspaces' },
    'toggle-status-bar': { label: 'Toggle Status & Mode Bar', category: 'Navigation & Workspaces' },
    'toggle-clock': { label: 'Toggle Live Clock & Date Display', category: 'Navigation & Workspaces' },
    'cycle-clock-format': { label: 'Cycle Clock Format (Date & Time / Time / Seconds)', category: 'Navigation & Workspaces' },
    'cycle-webrtc-policy': { label: 'Cycle WebRTC IP Handling Policy', category: 'System' },
    'toggle-webrtc-protection': { label: 'Toggle WebRTC Protection (Balanced / Disabled)', category: 'System' },
    'webrtc-policy-balanced': { label: 'Set WebRTC Policy to Balanced', category: 'System' },
    'webrtc-policy-strict': { label: 'Set WebRTC Policy to Strict', category: 'System' },
    'webrtc-policy-disabled': { label: 'Set WebRTC Policy to Disabled', category: 'System' },
    'webrtc-policy-permissive': { label: 'Set WebRTC Policy to Permissive', category: 'System' },
    'inspect-webrtc-status': { label: 'View WebRTC Protection Posture', category: 'System' },
    'toggle-split': { label: 'Toggle Dual-Split View (Side-by-Side)', category: 'Navigation & Workspaces' },
    'switch-split-focus': { label: 'Switch Split Pane Focus (Pane 1 / Pane 2)', category: 'Navigation & Workspaces' },
    'swap-split-panes': { label: 'Swap Split Panes (Left / Right)', category: 'Navigation & Workspaces' },
    'toggle-dark-reader': { label: 'Toggle Dark Reader on Active Tab', category: 'Web Interaction' },
    'toggle-tui-mode': { label: 'Toggle TUI Mode on Active Tab', category: 'Web Interaction' },
    'toggle-reader-view': { label: 'Toggle Reader View on Active Tab', category: 'Web Interaction' },
    'toggle-pin-tab': { label: 'Pin / Unpin Active Tab', category: 'Navigation & Workspaces' },
    'export-reader-to-notes': { label: 'Export Reader View to Quick Notes', category: 'Web Interaction' },
    'save-selection-to-notes': { label: 'Save Selected Text to New Note', category: 'Web Interaction' },
    'export-reader-to-external': { label: 'Export Reader View to External App', category: 'Web Interaction' },
    'open-notes-external': { label: 'Open Quick Notes in External Application', category: 'Web Interaction' },
    'play-in-mpv': { label: 'Play Active Video in mpv (Media Offload)', category: 'Web Interaction' },
    'send-to-mobile': { label: 'Send Page to Mobile (QR Code)', category: 'Web Interaction' },
    'zoom-in': { label: 'Zoom In', category: 'Web Interaction' },
    'zoom-out': { label: 'Zoom Out', category: 'Web Interaction' },
    'zoom-reset': { label: 'Reset Zoom (100%)', category: 'Web Interaction' },
    'toggle-task-manager': { label: 'Toggle Task Manager (Tab Resource Inspector)', category: 'System' },
    'inspect-site-certificate': { label: 'Verify Site Certificate / Inspect TLS', category: 'System' }
};

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);
const FUNCTION_KEY_RE = /^f\d{1,2}$/i;

let activeKeybinds = { ...DEFAULT_KEYBINDS };
let compiledState = compileKeymapState(activeKeybinds);

function normalizeKeyCombination(str) {
    if (!str || typeof str !== 'string') return '';
    const parts = str.endsWith('++')
        ? [...str.slice(0, -2).split('+').map(p => p.trim()).filter(Boolean), 'Plus']
        : str.split('+').map(p => p.trim()).filter(Boolean);
    let ctrl = false;
    let alt = false;
    let shift = false;
    let meta = false;
    let mainKey = '';

    for (const part of parts) {
        const lower = part.toLowerCase();
        if (lower === 'ctrl' || lower === 'control') ctrl = true;
        else if (lower === 'alt' || lower === 'option') alt = true;
        else if (lower === 'shift') shift = true;
        else if (lower === 'meta' || lower === 'super' || lower === 'cmd' || lower === 'command') meta = true;
        else mainKey = part;
    }

    if (!mainKey) return '';

    const lowerKey = mainKey.toLowerCase();
    let normalized = mainKey;
    if (/^f\d{1,2}$/i.test(mainKey)) normalized = mainKey.toUpperCase();
    else if (lowerKey === 'esc' || lowerKey === 'escape') normalized = 'Escape';
    else if (lowerKey === 'enter' || lowerKey === 'return') normalized = 'Enter';
    else if (lowerKey === 'del' || lowerKey === 'delete') normalized = 'Delete';
    else if (lowerKey === 'tab') normalized = 'Tab';
    else if (lowerKey === 'space') normalized = 'Space';
    else if (lowerKey === 'plus' || mainKey === '+') normalized = 'Plus';
    else if (mainKey.length === 1) normalized = mainKey.toUpperCase();

    const res = [];
    if (ctrl) res.push('Ctrl');
    if (alt) res.push('Alt');
    if (shift) res.push('Shift');
    if (meta) res.push('Meta');
    res.push(normalized);
    return res.join('+');
}

function inputEventToKeyCombination(input) {
    if (!input || input.type !== 'keyDown') return '';
    const key = input.key;
    if (typeof key !== 'string' || !key || MODIFIER_KEYS.has(key)) return '';

    const parts = [];
    if (input.control) parts.push('Ctrl');
    if (input.alt) parts.push('Alt');
    if (input.shift) parts.push('Shift');
    if (input.meta) parts.push('Meta');

    let normalizedKey = key;
    if (/^f\d{1,2}$/i.test(key)) {
        normalizedKey = key.toUpperCase();
    } else if (key.toLowerCase() === 'escape') {
        normalizedKey = 'Escape';
    } else if (key.toLowerCase() === 'enter') {
        normalizedKey = 'Enter';
    } else if (key.toLowerCase() === 'delete') {
        normalizedKey = 'Delete';
    } else if (key.toLowerCase() === 'tab') {
        normalizedKey = 'Tab';
    } else if (key === ' ') {
        normalizedKey = 'Space';
    } else if (key === '+' || input.code === 'NumpadAdd') {
        normalizedKey = 'Plus';
    } else if (input.code === 'NumpadSubtract') {
        normalizedKey = '-';
    } else if (/^[a-z]$/i.test(key)) {
        normalizedKey = key.toUpperCase();
    } else if (input.code && input.code.startsWith('Digit') && input.code.length === 6) {
        normalizedKey = input.code.slice(5);
    } else if (input.code && input.code.startsWith('Key') && input.code.length === 4) {
        normalizedKey = input.code.slice(3).toUpperCase();
    } else if (key.length === 1) {
        normalizedKey = key.toUpperCase();
    }

    parts.push(normalizedKey);
    return parts.join('+');
}

function compileKeymapState(binds) {
    const map = new Map();
    const unmodifiedMap = new Map();
    let hasUnmodifiedNonFunctionKey = false;
    let hasShiftOnlyBinding = false;

    for (const [action, binding] of Object.entries(binds)) {
        if (!binding) continue;
        const list = Array.isArray(binding) ? binding : [binding];
        for (const item of list) {
            const normalized = normalizeKeyCombination(item);
            if (!normalized) continue;
            map.set(normalized, action);
            if (!normalized.includes('+')) {
                unmodifiedMap.set(normalized, action);
                if (!FUNCTION_KEY_RE.test(normalized)) {
                    hasUnmodifiedNonFunctionKey = true;
                }
            } else if (normalized.startsWith('Shift+')) {
                hasShiftOnlyBinding = true;
            }
        }
    }
    return { map, unmodifiedMap, hasUnmodifiedNonFunctionKey, hasShiftOnlyBinding };
}

function cloneKeybindsMap(map) {
    const cloned = {};
    if (!map || typeof map !== 'object') return cloned;
    for (const [action, binding] of Object.entries(map)) {
        cloned[action] = Array.isArray(binding) ? [...binding] : binding;
    }
    return cloned;
}

function mergeKeybinds(defaults, userBinds) {
    const result = cloneKeybindsMap(defaults);
    if (!userBinds || typeof userBinds !== 'object') return result;

    for (const [action, defBinding] of Object.entries(defaults)) {
        if (Object.hasOwn(userBinds, action) && userBinds[action] !== undefined) {
            const userVal = userBinds[action];
            if (Array.isArray(defBinding)) {
                if (userVal === '' || userVal === null) {
                    result[action] = [];
                } else if (Array.isArray(userVal)) {
                    result[action] = [...userVal];
                } else if (typeof userVal === 'string') {
                    const defPrimary = defBinding[0];
                    if (userVal === defPrimary) {
                        result[action] = [...defBinding];
                    } else {
                        result[action] = [userVal, ...defBinding.slice(1)];
                    }
                }
            } else if (userVal === null) {
                result[action] = '';
            } else if (Array.isArray(userVal)) {
                result[action] = [...userVal];
            } else if (typeof userVal === 'string') {
                result[action] = userVal;
            }
        }
    }
    for (const [action, userVal] of Object.entries(userBinds)) {
        if (!Object.hasOwn(result, action) && userVal !== undefined) {
            if (Array.isArray(userVal)) {
                if (userVal.length > 0) result[action] = [...userVal];
            } else if (typeof userVal === 'string' && userVal) {
                result[action] = userVal;
            }
        }
    }
    return result;
}

function sanitiseKeybindsPayload(rawBinds) {
    if (!rawBinds || typeof rawBinds !== 'object' || Array.isArray(rawBinds)) {
        return null;
    }

    const sanitised = {};
    for (const [action, val] of Object.entries(rawBinds)) {
        if (action === '__proto__' || action === 'constructor' || action === 'prototype') continue;
        if (!Object.hasOwn(ACTION_METADATA, action) && !Object.hasOwn(DEFAULT_KEYBINDS, action)) {
            continue;
        }

        const isArrayDefault = Array.isArray(DEFAULT_KEYBINDS[action]);
        if (val === '' || val === null) {
            sanitised[action] = isArrayDefault ? [] : '';
            continue;
        }

        if (typeof val === 'string') {
            if (val.length > 64) continue;
            const normalised = normalizeKeyCombination(val);
            sanitised[action] = normalised || (isArrayDefault ? [] : '');
            continue;
        }

        if (Array.isArray(val)) {
            const seen = new Set();
            const list = [];
            for (const item of val) {
                if (typeof item !== 'string' || item.length > 64) continue;
                const normalised = normalizeKeyCombination(item);
                if (!normalised) continue;
                const lower = normalised.toLowerCase();
                if (seen.has(lower)) continue;
                seen.add(lower);
                list.push(normalised);
                if (list.length >= 8) break;
            }
            if (isArrayDefault || list.length !== 1) {
                sanitised[action] = list;
            } else {
                sanitised[action] = list[0];
            }
        }
    }
    return sanitised;
}

function initializeKeybinds(configDir) {
    const keybindsPath = path.join(configDir, 'keybinds.json');
    try {
        if (!fs.existsSync(configDir)) fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
        if (!fs.existsSync(keybindsPath)) {
            atomicWriteFileSync(keybindsPath, JSON.stringify(DEFAULT_KEYBINDS, null, 4), { mode: 0o600 });
            activeKeybinds = cloneKeybindsMap(DEFAULT_KEYBINDS);
        } else {
            const raw = fs.readFileSync(keybindsPath, 'utf8');
            const parsed = JSON.parse(raw);
            activeKeybinds = mergeKeybinds(DEFAULT_KEYBINDS, parsed);
        }
    } catch (err) {
        console.error('Failed to initialise keybinds configuration, using defaults:', err);
        activeKeybinds = cloneKeybindsMap(DEFAULT_KEYBINDS);
    }
    compiledState = compileKeymapState(activeKeybinds);
    return cloneKeybindsMap(activeKeybinds);
}

function saveKeybinds(configDir, newBinds) {
    const sanitised = sanitiseKeybindsPayload(newBinds);
    if (!sanitised) return false;

    const keybindsPath = path.join(configDir, 'keybinds.json');
    try {
        if (!fs.existsSync(configDir)) fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
        activeKeybinds = mergeKeybinds(DEFAULT_KEYBINDS, sanitised);
        atomicWriteFileSync(keybindsPath, JSON.stringify(activeKeybinds, null, 4), { mode: 0o600 });
        compiledState = compileKeymapState(activeKeybinds);
        return true;
    } catch (err) {
        console.error('Failed to save keybinds configuration:', err);
        return false;
    }
}

function getActionForInput(input) {
    if (!input || input.type !== 'keyDown') return null;

    if (!input.control && !input.alt && !input.meta) {
        if (input.shift) {
            if (!compiledState.hasShiftOnlyBinding) return null;
        } else {
            if (compiledState.unmodifiedMap.size === 0) return null;
            if (!compiledState.hasUnmodifiedNonFunctionKey) {
                const key = input.key;
                if (typeof key !== 'string' || key.length < 2) return null;
                const firstCode = key.charCodeAt(0);
                if (firstCode !== 70 && firstCode !== 102) return null;
                return compiledState.unmodifiedMap.get(key)
                    ?? compiledState.unmodifiedMap.get(key.toUpperCase())
                    ?? null;
            }
        }
    }

    const combo = inputEventToKeyCombination(input);
    if (!combo) return null;
    return compiledState.map.get(combo) || null;
}

function getKeybinds() {
    return cloneKeybindsMap(activeKeybinds);
}

function getDefaultKeybinds() {
    return cloneKeybindsMap(DEFAULT_KEYBINDS);
}

function getActionMetadata() {
    return { ...ACTION_METADATA };
}

module.exports = {
    DEFAULT_KEYBINDS,
    ACTION_METADATA,
    initializeKeybinds,
    saveKeybinds,
    sanitiseKeybindsPayload,
    getActionForInput,
    getKeybinds,
    getDefaultKeybinds,
    getActionMetadata,
    normalizeKeyCombination,
    inputEventToKeyCombination
};
