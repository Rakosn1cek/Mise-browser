// modules/overlays/commandCatalog.js
// Facade assembling modular Command Palette definitions, compiled registry, shortcut formatting, and recent history

import { escapeHtml } from '../utils.js';
import { NAVIGATION_COMMANDS } from './commands/navigationCommands.js';
import { TOOLS_COMMANDS } from './commands/toolsCommands.js';
import { SYSTEM_COMMANDS } from './commands/systemCommands.js';

export const COMMAND_DEFINITIONS = [
    ...NAVIGATION_COMMANDS,
    ...TOOLS_COMMANDS,
    ...SYSTEM_COMMANDS
];

export const commandRegistry = {};
COMMAND_DEFINITIONS.forEach(cmd => {
    commandRegistry[cmd.title] = cmd.action;
    commandRegistry[cmd.id] = cmd.action;
});

let dynamicKeybinds = {};

export async function loadDynamicKeybinds() {
    if (typeof window.miseAPI?.getKeybinds !== 'function') return;
    try { dynamicKeybinds = (await window.miseAPI.getKeybinds()) || {}; } catch (e) {}
}

export function getCommandShortcut(cmd) {
    if (cmd && cmd.actionId && Object.hasOwn(dynamicKeybinds, cmd.actionId)) {
        return dynamicKeybinds[cmd.actionId];
    }
    return (cmd && cmd.shortcut) || '';
}

export function formatShortcutBadges(shortcut) {
    if (!shortcut) return '';
    const list = Array.isArray(shortcut) ? shortcut : [shortcut];
    return list.map(b => `<kbd class="shortcut-badge">${escapeHtml(String(b).replace(/\+/g, ' + '))}</kbd>`)
        .join('<span class="shortcut-sep">/</span>');
}

export function recordRecentCommand(cmdId) {
    if (!cmdId) return;
    try {
        const stored = JSON.parse(localStorage.getItem('mise_recent_commands') || '[]');
        localStorage.setItem('mise_recent_commands', JSON.stringify([cmdId, ...stored.filter(id => id !== cmdId)].slice(0, 4)));
    } catch (e) {}
}

export function getRecentCommands() {
    try {
        const stored = JSON.parse(localStorage.getItem('mise_recent_commands') || '[]');
        return stored.map(id => COMMAND_DEFINITIONS.find(c => c.id === id)).filter(Boolean);
    } catch (e) {
        return [];
    }
}
