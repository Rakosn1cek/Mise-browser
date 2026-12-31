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
    'inspect-site-certificate': 'Ctrl+Shift+K',
    'autofill-credentials': 'Ctrl+Shift+L'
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
    'toggle-zen-mode': { label: 'Toggle Zen Mode (Hide / Show Sidebar)', category: 'Navigation & Workspaces' },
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
    'inspect-site-certificate': { label: 'Verify Site Certificate / Inspect TLS', category: 'System' },
    'autofill-credentials': { label: 'Autofill Credentials (Password Bridge)', category: 'Tools & Notes' }
};

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);
const FUNCTION_KEY_RE = /^f\d{1,2}$/i;
const VIM_SEQUENCE_TIMEOUT_MS = 500;
const VIM_BINDING_RE = /^[\x21-\x7e]{1,2}$/;

const DEFAULT_VIM_KEYBINDS = {
    'scroll-down': 'j',
    'scroll-up': 'k',
    'scroll-left': 'h',
    'scroll-right': 'l',
    'scroll-top': 'gg',
    'scroll-bottom': 'G',
    'enter-insert': 'i',
    'spawn-tab': 't',
    'remove-tab': 'x',
    'restore-closed-tab': 'u',
    'toggle-address': 'o',
    'reload-tab': 'r',
    'force-reload-tab': 'R',
    'history-back': 'H',
    'history-forward': 'L',
    'toggle-pin-tab': 'p',
    'yank-url': 'y',
    'toggle-find': '/',
    'find-next': 'n',
    'find-previous': 'N',
    'trigger-hints': 'f',
    'trigger-glance-hints': 'gh',
    'toggle-dark-reader': 'd',
    'toggle-reader-view': 'e',
    'toggle-tui-mode': 'q',
    'toggle-dashboard': 'w',
    'focus-sidebar': 's',
    'toggle-zen-mode': 'z',
    'toggle-tab-audio-mute': 'm',
    'toggle-global-audio-mute': 'M',
    'toggle-help': '?'
};

const VIM_ACTION_METADATA = {
    'scroll-down': { label: 'Scroll Down', category: 'Scrolling' },
    'scroll-up': { label: 'Scroll Up', category: 'Scrolling' },
    'scroll-left': { label: 'Scroll Left', category: 'Scrolling' },
    'scroll-right': { label: 'Scroll Right', category: 'Scrolling' },
    'scroll-top': { label: 'Scroll to Top', category: 'Scrolling' },
    'scroll-bottom': { label: 'Scroll to Bottom', category: 'Scrolling' },
    'enter-insert': { label: 'Enter Insert Mode', category: 'Modes' },
    'spawn-tab': { label: 'New Blank Tab', category: 'Navigation & Tabs' },
    'remove-tab': { label: 'Close Current Tab', category: 'Navigation & Tabs' },
    'restore-closed-tab': { label: 'Restore Last Closed Tab', category: 'Navigation & Tabs' },
    'toggle-address': { label: 'Focus Address Bar', category: 'Navigation & Tabs' },
    'reload-tab': { label: 'Reload Tab', category: 'Navigation & Tabs' },
    'force-reload-tab': { label: 'Force Reload Tab (Bypass Cache)', category: 'Navigation & Tabs' },
    'history-back': { label: 'History Back', category: 'Navigation & Tabs' },
    'history-forward': { label: 'History Forward', category: 'Navigation & Tabs' },
    'toggle-pin-tab': { label: 'Pin / Unpin Tab', category: 'Navigation & Tabs' },
    'yank-url': { label: 'Yank (Copy) Current URL', category: 'Navigation & Tabs' },
    'toggle-find': { label: 'Find In Page', category: 'Page Interaction' },
    'find-next': { label: 'Find Next Match', category: 'Page Interaction' },
    'find-previous': { label: 'Find Previous Match', category: 'Page Interaction' },
    'trigger-hints': { label: 'Trigger Link Hints', category: 'Page Interaction' },
    'trigger-glance-hints': { label: 'Trigger Glance Link Hints', category: 'Page Interaction' },
    'toggle-dark-reader': { label: 'Toggle Dark Reader', category: 'Page Interaction' },
    'toggle-reader-view': { label: 'Toggle Reader View', category: 'Page Interaction' },
    'toggle-tui-mode': { label: 'Toggle Interactive TUI Mode', category: 'Page Interaction' },
    'toggle-dashboard': { label: 'Toggle Workspace Dashboard', category: 'UI & Audio' },
    'focus-sidebar': { label: 'Focus Sidebar Tab List', category: 'UI & Audio' },
    'toggle-zen-mode': { label: 'Toggle Zen Mode', category: 'UI & Audio' },
    'toggle-tab-audio-mute': { label: 'Toggle Tab Audio Mute', category: 'UI & Audio' },
    'toggle-global-audio-mute': { label: 'Toggle Global Audio Mute', category: 'UI & Audio' },
    'toggle-help': { label: 'Toggle Preferences / Help', category: 'UI & Audio' }
};

let activeKeybinds = { ...DEFAULT_KEYBINDS };
let compiledState = compileKeymapState(activeKeybinds);
let activeVimKeybinds = { ...DEFAULT_VIM_KEYBINDS };
let compiledVimState = compileVimKeybinds(activeVimKeybinds);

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
        if (action === 'vim') continue;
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
        if (action === '__proto__' || action === 'constructor' || action === 'prototype' || action === 'vim') continue;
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

function cloneVimKeybinds(map) {
    const cloned = {};
    if (!map || typeof map !== 'object') return cloned;
    for (const action of Object.keys(DEFAULT_VIM_KEYBINDS)) {
        cloned[action] = typeof map[action] === 'string' ? map[action] : DEFAULT_VIM_KEYBINDS[action];
    }
    return cloned;
}

function isValidVimBinding(binding) {
    if (typeof binding !== 'string') return false;
    if (binding === '') return true;
    return VIM_BINDING_RE.test(binding);
}

function validateVimKeybindsMap(vimMap) {
    if (!vimMap || typeof vimMap !== 'object' || Array.isArray(vimMap)) {
        return { valid: false, reason: 'Invalid Vim keybinds map.' };
    }

    const singleOwners = new Map();
    const sequenceOwners = new Map();
    const prefixOwners = new Map();

    for (const [action, rawVal] of Object.entries(vimMap)) {
        if (!Object.hasOwn(DEFAULT_VIM_KEYBINDS, action)) continue;
        if (!isValidVimBinding(rawVal)) {
            return {
                valid: false,
                reason: `Invalid Vim binding for ${action}. Use 1 or 2 printable characters or leave unbound.`,
                action
            };
        }
        if (!rawVal) continue;

        if (rawVal.length === 1) {
            if (singleOwners.has(rawVal)) {
                return {
                    valid: false,
                    reason: `"${rawVal}" is already assigned to ${singleOwners.get(rawVal)}.`,
                    action,
                    conflictAction: singleOwners.get(rawVal)
                };
            }
            if (prefixOwners.has(rawVal)) {
                const seqAction = prefixOwners.get(rawVal);
                return {
                    valid: false,
                    reason: `Prefix collision: "${rawVal}" conflicts with sequence "${vimMap[seqAction]}" (${seqAction}).`,
                    action,
                    conflictAction: seqAction
                };
            }
            singleOwners.set(rawVal, action);
        } else {
            if (sequenceOwners.has(rawVal)) {
                return {
                    valid: false,
                    reason: `"${rawVal}" is already assigned to ${sequenceOwners.get(rawVal)}.`,
                    action,
                    conflictAction: sequenceOwners.get(rawVal)
                };
            }
            const prefix = rawVal[0];
            if (singleOwners.has(prefix)) {
                const singleAction = singleOwners.get(prefix);
                return {
                    valid: false,
                    reason: `Prefix collision: "${rawVal}" conflicts with single key "${prefix}" (${singleAction}).`,
                    action,
                    conflictAction: singleAction
                };
            }
            sequenceOwners.set(rawVal, action);
            if (!prefixOwners.has(prefix)) {
                prefixOwners.set(prefix, action);
            }
        }
    }

    return { valid: true };
}

function compileVimKeybinds(vimMap) {
    const singleKeys = Object.create(null);
    const sequences = Object.create(null);
    const prefixSet = new Set();

    for (const action of Object.keys(DEFAULT_VIM_KEYBINDS)) {
        const binding = vimMap && typeof vimMap[action] === 'string' ? vimMap[action] : '';
        if (!binding) continue;
        if (binding.length === 1) {
            singleKeys[binding] = action;
        } else if (binding.length === 2) {
            sequences[binding] = action;
            prefixSet.add(binding[0]);
        }
    }

    return {
        singleKeys: { ...singleKeys },
        sequences: { ...sequences },
        sequencePrefixes: Array.from(prefixSet),
        sequenceTimeoutMs: VIM_SEQUENCE_TIMEOUT_MS
    };
}

function hasCustomVimKeybinds() {
    for (const [action, defBinding] of Object.entries(DEFAULT_VIM_KEYBINDS)) {
        if (activeVimKeybinds[action] !== defBinding) return true;
    }
    return false;
}

function mergeVimKeybinds(rawVim) {
    const merged = cloneVimKeybinds(DEFAULT_VIM_KEYBINDS);
    if (!rawVim || typeof rawVim !== 'object' || Array.isArray(rawVim)) {
        return merged;
    }
    for (const action of Object.keys(DEFAULT_VIM_KEYBINDS)) {
        if (Object.hasOwn(rawVim, action) && typeof rawVim[action] === 'string') {
            merged[action] = rawVim[action];
        }
    }
    return merged;
}

function writeKeybindsFile(configDir) {
    const keybindsPath = path.join(configDir, 'keybinds.json');
    if (!fs.existsSync(configDir)) fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    const payload = cloneKeybindsMap(activeKeybinds);
    if (hasCustomVimKeybinds()) {
        payload.vim = cloneVimKeybinds(activeVimKeybinds);
    }
    atomicWriteFileSync(keybindsPath, JSON.stringify(payload, null, 4), { mode: 0o600 });
}

function initializeKeybinds(configDir) {
    const keybindsPath = path.join(configDir, 'keybinds.json');
    try {
        if (!fs.existsSync(configDir)) fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
        if (!fs.existsSync(keybindsPath)) {
            activeKeybinds = cloneKeybindsMap(DEFAULT_KEYBINDS);
            activeVimKeybinds = cloneVimKeybinds(DEFAULT_VIM_KEYBINDS);
            atomicWriteFileSync(keybindsPath, JSON.stringify(DEFAULT_KEYBINDS, null, 4), { mode: 0o600 });
        } else {
            const raw = fs.readFileSync(keybindsPath, 'utf8');
            const parsed = JSON.parse(raw);
            activeKeybinds = mergeKeybinds(DEFAULT_KEYBINDS, parsed);
            const mergedVim = mergeVimKeybinds(parsed && parsed.vim);
            const validation = validateVimKeybindsMap(mergedVim);
            activeVimKeybinds = validation.valid ? mergedVim : cloneVimKeybinds(DEFAULT_VIM_KEYBINDS);
        }
    } catch (err) {
        console.error('Failed to initialise keybinds configuration, using defaults:', err);
        activeKeybinds = cloneKeybindsMap(DEFAULT_KEYBINDS);
        activeVimKeybinds = cloneVimKeybinds(DEFAULT_VIM_KEYBINDS);
    }
    compiledState = compileKeymapState(activeKeybinds);
    compiledVimState = compileVimKeybinds(activeVimKeybinds);
    return cloneKeybindsMap(activeKeybinds);
}

function saveKeybinds(configDir, newBinds) {
    const sanitised = sanitiseKeybindsPayload(newBinds);
    if (!sanitised) return false;

    try {
        activeKeybinds = mergeKeybinds(DEFAULT_KEYBINDS, sanitised);
        writeKeybindsFile(configDir);
        compiledState = compileKeymapState(activeKeybinds);
        return true;
    } catch (err) {
        console.error('Failed to save keybinds configuration:', err);
        return false;
    }
}

function saveVimKeybinds(configDir, rawVimBinds) {
    if (!rawVimBinds || typeof rawVimBinds !== 'object' || Array.isArray(rawVimBinds)) {
        return { ok: false, error: 'Invalid Vim keybinds payload.' };
    }

    const candidate = cloneVimKeybinds(DEFAULT_VIM_KEYBINDS);
    for (const [action, val] of Object.entries(rawVimBinds)) {
        if (action === '__proto__' || action === 'constructor' || action === 'prototype') continue;
        if (!Object.hasOwn(DEFAULT_VIM_KEYBINDS, action)) continue;
        if (typeof val !== 'string') {
            return { ok: false, error: `Invalid Vim binding value for ${action}.`, action };
        }
        candidate[action] = val;
    }

    const validation = validateVimKeybindsMap(candidate);
    if (!validation.valid) {
        return { ok: false, error: validation.reason, action: validation.action, conflictAction: validation.conflictAction };
    }

    try {
        activeVimKeybinds = candidate;
        compiledVimState = compileVimKeybinds(activeVimKeybinds);
        writeKeybindsFile(configDir);
        return {
            ok: true,
            vimKeybinds: getVimKeybinds(),
            compiled: getCompiledVimKeybinds()
        };
    } catch (err) {
        console.error('Failed to save Vim keybinds configuration:', err);
        return { ok: false, error: 'Failed to save Vim keybinds to disk.' };
    }
}

function resetVimKeybinds(configDir) {
    try {
        activeVimKeybinds = cloneVimKeybinds(DEFAULT_VIM_KEYBINDS);
        compiledVimState = compileVimKeybinds(activeVimKeybinds);
        writeKeybindsFile(configDir);
        return {
            ok: true,
            vimKeybinds: getVimKeybinds(),
            compiled: getCompiledVimKeybinds()
        };
    } catch (err) {
        console.error('Failed to reset Vim keybinds configuration:', err);
        return { ok: false, error: 'Failed to reset Vim keybinds.' };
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

function getVimKeybinds() {
    return cloneVimKeybinds(activeVimKeybinds);
}

function getDefaultVimKeybinds() {
    return cloneVimKeybinds(DEFAULT_VIM_KEYBINDS);
}

function getVimActionMetadata() {
    return { ...VIM_ACTION_METADATA };
}

function getCompiledVimKeybinds() {
    return {
        singleKeys: { ...compiledVimState.singleKeys },
        sequences: { ...compiledVimState.sequences },
        sequencePrefixes: [...compiledVimState.sequencePrefixes],
        sequenceTimeoutMs: compiledVimState.sequenceTimeoutMs
    };
}

function broadcastVimKeybindsToGuests(webContentsModule) {
    if (!webContentsModule || typeof webContentsModule.getAllWebContents !== 'function') return;
    const compiled = getCompiledVimKeybinds();
    for (const wc of webContentsModule.getAllWebContents()) {
        if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) continue;
        if (typeof wc.getType === 'function' && wc.getType() !== 'webview') continue;
        try {
            wc.send('vim-keybinds-updated', compiled);
        } catch (_) {}
    }
}

function registerVimKeybindIpc(ipcMain, configDir, webContentsModule) {
    ipcMain.handle('get-vim-keybinds', async () => getVimKeybinds());
    ipcMain.handle('get-default-vim-keybinds', async () => getDefaultVimKeybinds());
    ipcMain.handle('get-vim-action-metadata', async () => getVimActionMetadata());
    ipcMain.handle('save-vim-keybinds', async (_event, binds) => {
        const result = saveVimKeybinds(configDir, binds);
        if (result.ok) {
            broadcastVimKeybindsToGuests(webContentsModule);
        }
        return result;
    });
    ipcMain.handle('reset-vim-keybinds', async () => {
        const result = resetVimKeybinds(configDir);
        if (result.ok) {
            broadcastVimKeybindsToGuests(webContentsModule);
        }
        return result;
    });
}

module.exports = {
    DEFAULT_KEYBINDS,
    ACTION_METADATA,
    DEFAULT_VIM_KEYBINDS,
    VIM_ACTION_METADATA,
    VIM_SEQUENCE_TIMEOUT_MS,
    initializeKeybinds,
    saveKeybinds,
    sanitiseKeybindsPayload,
    getActionForInput,
    getKeybinds,
    getDefaultKeybinds,
    getActionMetadata,
    normalizeKeyCombination,
    inputEventToKeyCombination,
    isValidVimBinding,
    validateVimKeybindsMap,
    compileVimKeybinds,
    saveVimKeybinds,
    resetVimKeybinds,
    getVimKeybinds,
    getDefaultVimKeybinds,
    getVimActionMetadata,
    getCompiledVimKeybinds,
    broadcastVimKeybindsToGuests,
    registerVimKeybindIpc
};
