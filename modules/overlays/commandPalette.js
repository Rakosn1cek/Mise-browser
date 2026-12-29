// modules/overlays/commandPalette.js
// Dedicated controller for the Command Palette overlay (#CommandPaletteOverlay) with facade re-exports

import { state } from '../state.js';
import { escapeHtml, prepareTerminalCommand } from '../utils.js';
import { ensureOverlayMounted } from '../templateLoader.js';
import {
    COMMAND_DEFINITIONS, commandRegistry, loadDynamicKeybinds,
    getCommandShortcut, formatShortcutBadges, recordRecentCommand, getRecentCommands
} from './commandCatalog.js';
import { togglePreferencesView, returnFocusToWebview, isVisibleControl } from './preferences.js';
import { getActiveTabUserScriptCommands } from './userContentManager.js';

export { normalizeEmailHandler, buildEmailComposeUrl, launchEmailComposer } from '../emailHandler.js';
export {
    WEBRTC_LABELS, getWebRTCReadableLabel, setWebRTCPolicy,
    inspectWebRTCStatus, cycleWebRTCPolicy, toggleWebRTCProtection
} from '../webrtcController.js';
export {
    COMMAND_DEFINITIONS, commandRegistry, getCommandShortcut,
    formatShortcutBadges, recordRecentCommand, getRecentCommands
};
export {
    syncPreferencesUI, syncVisualSettingsInputs, switchPreferencesTab,
    setupPreferencesTabs, getPreferencesFocusableElements, setupPreferencesListeners, togglePreferencesView
} from './preferences.js';

let activeCategoryFilter = 'all';

export function closeCommandPalette() {
    if (!state.paletteActive) return;
    state.paletteActive = false;
    const overlay = document.getElementById('CommandPaletteOverlay');
    if (overlay) overlay.style.display = 'none';
    returnFocusToWebview();
}

export async function openCommandPalette() {
    let overlay = document.getElementById('CommandPaletteOverlay');
    if (!overlay) overlay = await ensureOverlayMounted('CommandPaletteOverlay', 'command-palette', '#webview-container', setupCommandPaletteOverlayListeners);
    const input = document.getElementById('PaletteInput');
    if (!overlay || !input) return;

    if (state.preferencesActive) togglePreferencesView();
    if (state.taskManagerActive && typeof window.closeTaskManagerOverlay === 'function') window.closeTaskManagerOverlay();
    if (state.dashboardActive) {
        state.dashboardActive = false;
        const dash = document.getElementById('DashboardOverlay');
        if (dash) dash.style.display = 'none';
    }
    await loadDynamicKeybinds();

    activeCategoryFilter = 'all';
    const filterContainer = document.getElementById('PaletteCategoryFilters');
    filterContainer?.querySelectorAll('.palette-filter-chip').forEach(chip => {
        const isAll = chip.dataset.category === 'all';
        chip.classList.toggle('active', isAll);
        chip.setAttribute('tabindex', isAll ? '0' : '-1');
    });

    state.paletteActive = true;
    overlay.style.display = 'flex';
    input.value = '';
    filterPaletteCommands('');
    input.focus();
}

export async function toggleCommandPaletteView() {
    if (state.paletteActive) closeCommandPalette();
    else await openCommandPalette();
}

function buildInspectorSection(label, contentHtml) {
    return `<div class="palette-inspector-section"><span class="palette-inspector-label">${label}</span>${contentHtml}</div>`;
}

export function renderPaletteInspector(cmd) {
    const card = document.getElementById('PaletteInspectorCard');
    if (!card) return;

    if (!cmd) {
        card.innerHTML = `<div class="palette-inspector-empty"><i class="fa-solid fa-magnifying-glass" style="font-size: 32px; opacity: 0.35;"></i><p>Select or hover over a command to view detailed feature documentation, usage guidelines, and keyboard shortcuts.</p></div>`;
        return;
    }

    if (cmd.id === 'terminal-fallback') {
        card.innerHTML = `<div class="palette-inspector-hero"><div class="palette-inspector-icon"><i class="fa-solid fa-terminal"></i></div><div class="palette-inspector-heading"><h2 class="palette-inspector-title">Terminal Handshake</h2><span class="palette-inspector-badge">Air-Gapped Shell</span></div></div>${buildInspectorSection('Command', `<p class="palette-inspector-text">${escapeHtml(cmd.title)}</p>`)}${buildInspectorSection('Architecture', `<p class="palette-inspector-text">${escapeHtml(cmd.details || cmd.desc)}</p>`)}${buildInspectorSection('Workflow Tip', `<div class="palette-inspector-tip">${escapeHtml(cmd.tip || 'Press Enter to execute in external terminal.')}</div>`)}<button type="button" class="palette-inspector-execute-btn" id="PaletteInspectorExecuteBtn"><i class="fa-solid fa-play"></i><span>Execute Terminal Command</span></button>`;
    } else {
        const shortcutHtml = formatShortcutBadges(getCommandShortcut(cmd));
        const categoryName = cmd.category || cmd.displayCategory || 'General';
        const keysMarkup = shortcutHtml || '<span style="opacity: 0.5; font-size: 11px;">No shortcut assigned</span>';
        const actionBadge = cmd.actionId ? `<span class="palette-inspector-key-action">${escapeHtml(cmd.actionId)}</span>` : '';
        const tipSection = cmd.tip ? buildInspectorSection('Workflow Tip', `<div class="palette-inspector-tip">${escapeHtml(cmd.tip)}</div>`) : '';
        card.innerHTML = `<div class="palette-inspector-hero"><div class="palette-inspector-icon"><i class="${cmd.icon}"></i></div><div class="palette-inspector-heading"><h2 class="palette-inspector-title">${escapeHtml(cmd.title)}</h2><span class="palette-inspector-badge">${escapeHtml(categoryName)}</span></div></div>${buildInspectorSection('Keyboard Shortcut', `<div class="palette-inspector-shortcut-row"><div class="palette-inspector-keys">${keysMarkup}</div>${actionBadge}</div>`)}${buildInspectorSection('Feature Overview', `<p class="palette-inspector-text">${escapeHtml(cmd.details || cmd.desc || 'No additional details available.')}</p>`)}${tipSection}<button type="button" class="palette-inspector-execute-btn" id="PaletteInspectorExecuteBtn"><i class="fa-solid fa-play"></i><span>Execute Action</span></button>`;
    }

    const execBtn = document.getElementById('PaletteInspectorExecuteBtn');
    if (execBtn) {
        execBtn.onclick = (e) => {
            e.preventDefault();
            executePaletteSelection(document.getElementById('PaletteInput')?.value.trim() || '');
        };
    }
}

export function filterPaletteCommands(filterText) {
    const search = String(filterText || '').toLowerCase().trim();
    const listContainer = document.getElementById('PaletteList');
    const countBadge = document.getElementById('PaletteMatchesCount');
    if (!listContainer) return;

    listContainer.innerHTML = '';

    const visibleCommands = [...COMMAND_DEFINITIONS, ...getActiveTabUserScriptCommands()].filter(cmd => typeof cmd.isVisible !== 'function' || cmd.isVisible());
    const candidateCommands = activeCategoryFilter === 'all'
        ? visibleCommands
        : visibleCommands.filter(cmd => cmd.category === activeCategoryFilter);

    const matches = [];
    if (!search) {
        if (activeCategoryFilter === 'all') {
            getRecentCommands().forEach(cmd => matches.push({ ...cmd, displayCategory: 'Recently Used' }));
        }
        candidateCommands.forEach(cmd => matches.push({ ...cmd, displayCategory: cmd.category }));
    } else {
        candidateCommands.forEach(cmd => {
            const sc = getCommandShortcut(cmd);
            const matchShortcut = Array.isArray(sc)
                ? sc.some(s => s.toLowerCase().includes(search))
                : (typeof sc === 'string' && sc.toLowerCase().includes(search));
            const matchKeywords = Array.isArray(cmd.keywords) && cmd.keywords.some(k => k.toLowerCase().includes(search));
            if (
                cmd.title.toLowerCase().includes(search) ||
                cmd.desc.toLowerCase().includes(search) ||
                (cmd.details || '').toLowerCase().includes(search) ||
                cmd.category.toLowerCase().includes(search) ||
                matchKeywords ||
                matchShortcut
            ) {
                matches.push({ ...cmd, displayCategory: cmd.category });
            }
        });

        if (matches.length === 0 && search) {
            matches.push({
                id: 'terminal-fallback',
                title: `Run in terminal: "${filterText}"`,
                desc: 'Pass command to air-gapped terminal protocol on Enter',
                details: 'Executes this input string in your external desktop terminal via the air-gapped clipboard handshake.',
                tip: 'Press Enter or click Execute to copy and invoke the terminal command.',
                displayCategory: 'Terminal Handshake',
                category: 'Terminal',
                icon: 'fa-solid fa-terminal',
                shortcut: 'Enter',
                action: () => executeTerminalFallback(filterText)
            });
        }
    }

    state.paletteMatches = matches;
    if (countBadge) {
        countBadge.textContent = !search
            ? `${matches.length} commands`
            : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`;
    }

    if (matches.length === 0) {
        renderPaletteInspector(null);
        return;
    }

    let currentCategory = '';
    let itemIndex = 0;

    matches.forEach((cmd) => {
        if (cmd.displayCategory !== currentCategory) {
            currentCategory = cmd.displayCategory;
            const header = document.createElement('li');
            header.className = 'palette-category-header';
            header.textContent = currentCategory;
            listContainer.appendChild(header);
        }

        const li = document.createElement('li');
        li.className = 'palette-item';
        li.dataset.idx = String(itemIndex);
        const shortcutHtml = formatShortcutBadges(getCommandShortcut(cmd));
        li.innerHTML = `<div class="palette-item-icon"><i class="${cmd.icon}"></i></div><span class="palette-item-title">${escapeHtml(cmd.title)}</span><div class="palette-item-meta"><span class="palette-item-category">${escapeHtml(cmd.category || cmd.displayCategory)}</span><span class="palette-item-shortcut">${shortcutHtml}</span></div>`;

        const capturedIdx = itemIndex;
        li.addEventListener('mouseenter', () => {
            state.paletteSelectionIdx = capturedIdx;
            updatePaletteVisualSelection(false);
        });
        li.addEventListener('click', () => {
            state.paletteSelectionIdx = capturedIdx;
            executePaletteSelection(document.getElementById('PaletteInput').value.trim());
        });

        listContainer.appendChild(li);
        itemIndex++;
    });

    state.paletteSelectionIdx = 0;
    updatePaletteVisualSelection(true);
}

export function updatePaletteVisualSelection(scrollIntoView = true) {
    const items = document.querySelectorAll('#PaletteList .palette-item');
    items.forEach((item, idx) => {
        if (idx === state.paletteSelectionIdx) {
            item.classList.add('selected');
            if (scrollIntoView) item.scrollIntoView({ block: 'nearest' });
        } else {
            item.classList.remove('selected');
        }
    });
    renderPaletteInspector(state.paletteMatches[state.paletteSelectionIdx]);
}

export function getCommandPaletteFocusableElements() {
    const overlay = document.getElementById('CommandPaletteOverlay');
    if (!overlay) return [];
    const candidates = [
        document.getElementById('PaletteInput'),
        document.querySelector('#PaletteCategoryFilters .palette-filter-chip.active'),
        document.getElementById('PaletteList'),
        document.getElementById('PaletteInspectorExecuteBtn'),
        document.getElementById('ClosePaletteBtn')
    ];
    return candidates.filter(el => el && isVisibleControl(el));
}

export function cyclePaletteCategory(direction = 1) {
    const filterContainer = document.getElementById('PaletteCategoryFilters');
    if (!filterContainer) return;
    const chips = Array.from(filterContainer.querySelectorAll('.palette-filter-chip'));
    if (chips.length === 0) return;

    const currentActive = filterContainer.querySelector('.palette-filter-chip.active');
    const currentIndex = currentActive ? chips.indexOf(currentActive) : 0;
    const nextChip = chips[(currentIndex + direction + chips.length) % chips.length];

    chips.forEach(c => {
        const isMatch = c === nextChip;
        c.classList.toggle('active', isMatch);
        c.setAttribute('tabindex', isMatch ? '0' : '-1');
    });
    activeCategoryFilter = nextChip.dataset.category || 'all';

    const input = document.getElementById('PaletteInput');
    filterPaletteCommands(input ? input.value : '');
    if (document.activeElement && document.activeElement.classList.contains('palette-filter-chip')) nextChip.focus();
}

if (typeof window !== 'undefined') {
    window.cyclePaletteCategory = cyclePaletteCategory;
}

let lastHandledPaletteEvent = null;

export function handlePaletteInputNavigation(e) {
    if (!e || e === lastHandledPaletteEvent) return;
    lastHandledPaletteEvent = e;

    const total = (state.paletteMatches && state.paletteMatches.length) || 0;
    const input = document.getElementById('PaletteInput');
    const isInputFocused = document.activeElement === input;

    if (e.key === 'Tab') {
        const focusables = getCommandPaletteFocusableElements();
        if (focusables.length === 0) return;
        e.preventDefault();
        const currentIndex = focusables.indexOf(document.activeElement);
        const nextIndex = !e.shiftKey
            ? (currentIndex === -1 || currentIndex === focusables.length - 1 ? 0 : currentIndex + 1)
            : (currentIndex <= 0 ? focusables.length - 1 : currentIndex - 1);
        focusables[nextIndex].focus();
        return;
    }

    if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeCommandPalette();
        return;
    }

    const moveSelection = (nextIdx) => {
        e.preventDefault();
        if (total > 0) {
            state.paletteSelectionIdx = nextIdx;
            updatePaletteVisualSelection(true);
        }
    };

    if (e.key === 'ArrowDown') return moveSelection((state.paletteSelectionIdx + 1) % total);
    if (e.key === 'ArrowUp') return moveSelection((state.paletteSelectionIdx - 1 + total) % total);
    if (e.key === 'PageDown') return moveSelection(Math.min(total - 1, state.paletteSelectionIdx + 5));
    if (e.key === 'PageUp') return moveSelection(Math.max(0, state.paletteSelectionIdx - 5));
    if (e.key === 'Home') { if (!isInputFocused) moveSelection(0); return; }
    if (e.key === 'End') { if (!isInputFocused) moveSelection(total - 1); return; }

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (!isInputFocused) {
            e.preventDefault();
            cyclePaletteCategory(e.key === 'ArrowRight' ? 1 : -1);
        }
        return;
    }

    if (e.key === 'Enter') {
        const closeBtn = document.getElementById('ClosePaletteBtn');
        if (document.activeElement === closeBtn) {
            e.preventDefault();
            closeCommandPalette();
            return;
        }
        e.preventDefault();
        executePaletteSelection(input ? input.value.trim() : '');
    }
}

function executeTerminalFallback(rawInputText) {
    if (!rawInputText) return;
    const finalCommandToCopy = prepareTerminalCommand(rawInputText);
    if (!finalCommandToCopy) return;
    if (window.miseAPI && typeof window.miseAPI.executeTerminalCommand === 'function') {
        window.miseAPI.executeTerminalCommand(finalCommandToCopy);
    }
}

export function executePaletteSelection(rawInputText) {
    const targetCommand = state.paletteMatches[state.paletteSelectionIdx];
    closeCommandPalette();

    if (targetCommand) {
        if (targetCommand.id !== 'terminal-fallback') recordRecentCommand(targetCommand.id);
        if (typeof targetCommand.action === 'function') {
            targetCommand.action();
            returnFocusToWebview();
            return;
        }
        if (typeof targetCommand === 'string' && commandRegistry[targetCommand]) {
            commandRegistry[targetCommand]();
            returnFocusToWebview();
            return;
        }
    }

    if (rawInputText) executeTerminalFallback(rawInputText);
    returnFocusToWebview();
}

export function setupCommandPaletteOverlayListeners() {
    const overlay = document.getElementById('CommandPaletteOverlay');
    if (overlay) {
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeCommandPalette(); });
        overlay.addEventListener('keydown', handlePaletteInputNavigation);
        overlay.onkeydown = handlePaletteInputNavigation;
    }

    const input = document.getElementById('PaletteInput');
    if (input) input.addEventListener('input', () => filterPaletteCommands(input.value));

    const closeBtn = document.getElementById('ClosePaletteBtn');
    if (closeBtn) {
        closeBtn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); closeCommandPalette(); };
    }

    const filterContainer = document.getElementById('PaletteCategoryFilters');
    if (filterContainer) {
        filterContainer.addEventListener('click', (e) => {
            const chip = e.target.closest('.palette-filter-chip');
            if (!chip) return;
            activeCategoryFilter = chip.dataset.category || 'all';
            filterContainer.querySelectorAll('.palette-filter-chip').forEach(c => {
                const isMatch = c === chip;
                c.classList.toggle('active', isMatch);
                c.setAttribute('tabindex', isMatch ? '0' : '-1');
            });
            const inputEl = document.getElementById('PaletteInput');
            filterPaletteCommands(inputEl ? inputEl.value : '');
            if (inputEl) inputEl.focus();
        });
    }
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupCommandPaletteOverlayListeners);
    else setupCommandPaletteOverlayListeners();
}
