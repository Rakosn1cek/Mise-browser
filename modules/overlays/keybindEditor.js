// modules/overlays/keybindEditor.js
// In-app Keybind Editor controller for Preferences (#tab-keybinds)

import { escapeHtml } from '../utils.js';
import { loadDynamicKeybinds } from './commandCatalog.js';

const CATEGORY_ORDER = [
    'Navigation & Workspaces',
    'Workspaces & Dashboard',
    'Web Interaction',
    'System'
];

const IGNORED_CAPTURE_KEYS = new Set([
    'Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph',
    'CapsLock', 'NumLock', 'ScrollLock', 'Dead', 'Process', 'Unidentified'
]);

const EDITING_CHORD_WARNINGS = new Set(['ctrl+c', 'ctrl+v', 'ctrl+a', 'ctrl+z']);

let activeKeybinds = {};
let defaultKeybinds = {};
let actionMetadata = {};
let searchQuery = '';
let activeCategory = 'all';
let captureSession = null;
let pendingConflict = null;
let pendingResetAll = false;
let bannerState = null;
let bannerTimer = null;

/** Convert a DOM KeyboardEvent to Mise's canonical shortcut chord string. */
export function keyboardEventToCombo(e) {
    if (!e || typeof e.key !== 'string') return '';
    if (IGNORED_CAPTURE_KEYS.has(e.key)) return '';

    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Meta');

    const key = e.key;
    const code = typeof e.code === 'string' ? e.code : '';
    let normalisedKey = key;

    if (/^f\d{1,2}$/i.test(key)) {
        normalisedKey = key.toUpperCase();
    } else if (key.toLowerCase() === 'escape') {
        normalisedKey = 'Escape';
    } else if (key.toLowerCase() === 'enter') {
        normalisedKey = 'Enter';
    } else if (key.toLowerCase() === 'delete') {
        normalisedKey = 'Delete';
    } else if (key.toLowerCase() === 'tab') {
        normalisedKey = 'Tab';
    } else if (key === ' ') {
        normalisedKey = 'Space';
    } else if (key === '+' || code === 'NumpadAdd') {
        normalisedKey = 'Plus';
    } else if (code === 'NumpadSubtract') {
        normalisedKey = '-';
    } else if (/^[a-z]$/i.test(key)) {
        normalisedKey = key.toUpperCase();
    } else if (code.startsWith('Digit') && code.length === 6) {
        normalisedKey = code.slice(5);
    } else if (code.startsWith('Key') && code.length === 4) {
        normalisedKey = code.slice(3).toUpperCase();
    } else if (key.length === 1) {
        normalisedKey = key.toUpperCase();
    }

    parts.push(normalisedKey);
    return parts.join('+');
}

/** Normalise a binding string or array into a deduplicated array of chords. */
export function normaliseBindingsList(binding) {
    if (!binding) return [];
    const rawList = Array.isArray(binding) ? binding : [binding];
    const seen = new Set();
    const result = [];
    for (const item of rawList) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        result.push(trimmed);
        if (result.length >= 8) break;
    }
    return result;
}

/** Format a canonical chord string for display inside shortcut badges. */
export function formatComboDisplay(combo) {
    return String(combo || '').replace(/\+/g, ' + ');
}

/** Compare two keybind values case-insensitively after normalisation. */
export function bindingsEqual(a, b) {
    const listA = normaliseBindingsList(a);
    const listB = normaliseBindingsList(b);
    if (listA.length !== listB.length) return false;
    return listA.every((item, idx) => item.toLowerCase() === listB[idx].toLowerCase());
}

/** Validate a captured chord so users cannot accidentally lock out typing. */
export function validateCapturedCombo(combo) {
    if (!combo || typeof combo !== 'string') {
        return { valid: false, reason: 'Press a valid key combination.' };
    }

    const parts = combo.split('+').filter(Boolean);
    if (parts.length === 0) {
        return { valid: false, reason: 'Press a valid key combination.' };
    }

    const mainKey = parts[parts.length - 1];
    const modifiers = parts.slice(0, -1);

    if (mainKey === 'Escape' && modifiers.length === 0) {
        return { valid: false, reason: 'Recording cancelled.' };
    }

    const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey);
    const hasPrimaryModifier = modifiers.includes('Ctrl') || modifiers.includes('Alt') || modifiers.includes('Meta');

    if (!isFunctionKey && !hasPrimaryModifier) {
        return {
            valid: false,
            reason: 'Shortcuts require Ctrl, Meta, Alt, or a Function key (F1 to F12) to avoid blocking normal typing.'
        };
    }

    let warning = '';
    if (modifiers.includes('Alt')) {
        warning = 'Note: Alt chords may be intercepted by Linux tiling window managers.';
    } else if (EDITING_CHORD_WARNINGS.has(combo.toLowerCase())) {
        warning = `Note: ${formatComboDisplay(combo)} is a standard editing shortcut and may override text-field actions.`;
    }

    return { valid: true, warning };
}

/** Find another action already using the given normalised chord. */
export function findConflict(bindsMap, combo, excludeAction = '') {
    const target = String(combo || '').trim().toLowerCase();
    if (!target || !bindsMap || typeof bindsMap !== 'object') return null;

    for (const [action, binding] of Object.entries(bindsMap)) {
        if (action === excludeAction) continue;
        const list = normaliseBindingsList(binding);
        const matchIdx = list.findIndex((item) => item.toLowerCase() === target);
        if (matchIdx !== -1) {
            return { action, combo: list[matchIdx], slotIndex: matchIdx };
        }
    }
    return null;
}

/** Compute the updated binding value for an action after replace, add, or remove. */
export function computeUpdatedBindingsForAction(currentBindings, slotIndex, newCombo, defaultBinding) {
    const list = normaliseBindingsList(currentBindings);
    const isArrayDefault = Array.isArray(defaultBinding);

    if (newCombo === null) {
        if (slotIndex >= 0 && slotIndex < list.length) {
            list.splice(slotIndex, 1);
        }
    } else if (slotIndex >= 0 && slotIndex < list.length) {
        list[slotIndex] = newCombo;
    } else if (list.length < 8) {
        list.push(newCombo);
    }

    const deduped = normaliseBindingsList(list);
    if (deduped.length === 0) {
        return isArrayDefault ? [] : '';
    }
    if (isArrayDefault || deduped.length > 1) {
        return deduped;
    }
    return deduped[0];
}

function cloneBinds(map) {
    const out = {};
    if (!map || typeof map !== 'object') return out;
    for (const [key, val] of Object.entries(map)) {
        out[key] = Array.isArray(val) ? [...val] : val;
    }
    return out;
}

function getActionLabel(action) {
    return actionMetadata[action]?.label || action;
}

function clearBannerTimer() {
    if (bannerTimer) {
        clearTimeout(bannerTimer);
        bannerTimer = null;
    }
}

function setBanner(nextState, autoHideMs = 0) {
    clearBannerTimer();
    bannerState = nextState;
    renderBanner();
    if (nextState && autoHideMs > 0) {
        bannerTimer = setTimeout(() => {
            bannerState = null;
            renderBanner();
        }, autoHideMs);
        if (typeof bannerTimer.unref === 'function') bannerTimer.unref();
    }
}

function renderBanner() {
    const bannerEl = document.getElementById('keybinds-banner');
    if (!bannerEl) return;

    if (!bannerState) {
        bannerEl.style.display = 'none';
        bannerEl.className = 'keybinds-banner';
        bannerEl.innerHTML = '';
        return;
    }

    const kind = bannerState.kind || 'info';
    bannerEl.className = `keybinds-banner is-${kind}`;
    bannerEl.style.display = 'flex';

    if (kind === 'conflict' && pendingConflict) {
        const targetLabel = escapeHtml(getActionLabel(pendingConflict.targetAction));
        const conflictLabel = escapeHtml(getActionLabel(pendingConflict.conflictAction));
        const chordText = escapeHtml(formatComboDisplay(pendingConflict.combo));
        bannerEl.innerHTML = `
            <span class="keybinds-banner-msg">
                <i class="fa-solid fa-triangle-exclamation"></i>
                <span><strong>${chordText}</strong> is already assigned to <strong>${conflictLabel}</strong> (<code>${escapeHtml(pendingConflict.conflictAction)}</code>). Reassign to <strong>${targetLabel}</strong>?</span>
            </span>
            <div class="keybinds-banner-actions">
                <button type="button" id="keybinds-conflict-confirm-btn" class="keybinds-banner-btn is-primary">Reassign</button>
                <button type="button" id="keybinds-conflict-cancel-btn" class="keybinds-banner-btn">Cancel</button>
            </div>
        `;
        const confirmBtn = document.getElementById('keybinds-conflict-confirm-btn');
        const cancelBtn = document.getElementById('keybinds-conflict-cancel-btn');
        if (confirmBtn) confirmBtn.onclick = () => resolvePendingConflict(true);
        if (cancelBtn) cancelBtn.onclick = () => resolvePendingConflict(false);
        return;
    }

    if (kind === 'reset-confirm' && pendingResetAll) {
        bannerEl.innerHTML = `
            <span class="keybinds-banner-msg">
                <i class="fa-solid fa-rotate-left"></i>
                <span>Restore all keyboard shortcuts to factory defaults? Customised bindings will be overwritten.</span>
            </span>
            <div class="keybinds-banner-actions">
                <button type="button" id="keybinds-reset-confirm-btn" class="keybinds-banner-btn is-danger">Confirm Reset</button>
                <button type="button" id="keybinds-reset-cancel-btn" class="keybinds-banner-btn">Cancel</button>
            </div>
        `;
        const confirmBtn = document.getElementById('keybinds-reset-confirm-btn');
        const cancelBtn = document.getElementById('keybinds-reset-cancel-btn');
        if (confirmBtn) confirmBtn.onclick = () => executeResetAll();
        if (cancelBtn) cancelBtn.onclick = () => {
            pendingResetAll = false;
            setBanner(null);
        };
        return;
    }

    const iconClass = kind === 'error'
        ? 'fa-circle-exclamation'
        : kind === 'warning'
            ? 'fa-triangle-exclamation'
            : 'fa-circle-check';

    bannerEl.innerHTML = `
        <span class="keybinds-banner-msg">
            <i class="fa-solid ${iconClass}"></i>
            <span>${escapeHtml(bannerState.message || '')}</span>
        </span>
    `;
}

function handleWindowBlur() {
    if (captureSession) {
        cancelKeybindCapture();
    }
}

function detachCaptureListeners() {
    if (typeof window === 'undefined' || typeof window.removeEventListener !== 'function') return;
    window.removeEventListener('keydown', handleCaptureKeyDown, true);
    window.removeEventListener('blur', handleWindowBlur);
}

/** Return true while a shortcut capture prompt is actively listening. */
export function isKeybindCapturing() {
    return Boolean(captureSession);
}

/** Cancel active shortcut capture and re-enable main-process global keybinds. */
export function cancelKeybindCapture(options = {}) {
    if (!captureSession) return;
    captureSession = null;
    detachCaptureListeners();
    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.setKeybindCaptureActive === 'function') {
        window.miseAPI.setKeybindCaptureActive(false);
    }
    if (!options.silent) {
        renderKeybindRows();
    }
}

async function persistKeybinds(nextBinds, successMessage, level = 'info') {
    if (!window.miseAPI || typeof window.miseAPI.saveKeybinds !== 'function') {
        setBanner({ kind: 'error', message: 'Keybind persistence API is unavailable.' });
        return false;
    }

    try {
        const saved = await window.miseAPI.saveKeybinds(nextBinds);
        if (!saved) {
            setBanner({ kind: 'error', message: 'Failed to save keybinds to disk.' });
            return false;
        }

        if (typeof window.miseAPI.getKeybinds === 'function') {
            activeKeybinds = (await window.miseAPI.getKeybinds()) || cloneBinds(nextBinds);
        } else {
            activeKeybinds = cloneBinds(nextBinds);
        }

        await loadDynamicKeybinds();
        if (typeof window.syncShortcutReferenceBadges === 'function') {
            window.syncShortcutReferenceBadges(activeKeybinds);
        }
        renderKeybindRows();
        setBanner({ kind: level, message: successMessage }, level === 'warning' ? 5000 : 3200);
        return true;
    } catch (_) {
        setBanner({ kind: 'error', message: 'Failed to save keybinds to disk.' });
        return false;
    }
}

async function applyChordAssignment(action, slotIndex, combo, warning = '') {
    const nextBinds = cloneBinds(activeKeybinds);
    nextBinds[action] = computeUpdatedBindingsForAction(
        nextBinds[action],
        slotIndex,
        combo,
        defaultKeybinds[action]
    );
    const label = getActionLabel(action);
    const display = formatComboDisplay(combo);
    const msg = warning
        ? `Saved "${display}" for ${label}. ${warning}`
        : `Saved "${display}" for ${label}.`;
    await persistKeybinds(nextBinds, msg, warning ? 'warning' : 'info');
}

async function resolvePendingConflict(confirmed) {
    const conflictData = pendingConflict;
    pendingConflict = null;
    if (!confirmed || !conflictData) {
        setBanner(null);
        return;
    }

    const nextBinds = cloneBinds(activeKeybinds);
    nextBinds[conflictData.conflictAction] = computeUpdatedBindingsForAction(
        nextBinds[conflictData.conflictAction],
        conflictData.conflictSlotIndex,
        null,
        defaultKeybinds[conflictData.conflictAction]
    );
    nextBinds[conflictData.targetAction] = computeUpdatedBindingsForAction(
        nextBinds[conflictData.targetAction],
        conflictData.slotIndex,
        conflictData.combo,
        defaultKeybinds[conflictData.targetAction]
    );

    const display = formatComboDisplay(conflictData.combo);
    const targetLabel = getActionLabel(conflictData.targetAction);
    const msg = conflictData.warning
        ? `Reassigned "${display}" to ${targetLabel}. ${conflictData.warning}`
        : `Reassigned "${display}" to ${targetLabel}.`;
    await persistKeybinds(nextBinds, msg, conflictData.warning ? 'warning' : 'info');
}

function updateLiveCapturePill(e) {
    const pill = document.querySelector('#keybinds-editor-list .keybinds-capture-pill');
    if (!pill) return;
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Meta');
    pill.textContent = mods.length > 0
        ? `${mods.join(' + ')} + ... (Esc to cancel)`
        : 'Press shortcut... (Esc to cancel)';
}

function handleCaptureKeyDown(e) {
    if (!captureSession) return;
    e.preventDefault();
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        cancelKeybindCapture();
        setBanner(null);
        return;
    }

    if (IGNORED_CAPTURE_KEYS.has(e.key)) {
        updateLiveCapturePill(e);
        return;
    }

    const combo = keyboardEventToCombo(e);
    const validation = validateCapturedCombo(combo);
    if (!validation.valid) {
        setBanner({ kind: 'error', message: validation.reason });
        return;
    }

    const { action, slotIndex } = captureSession;
    const existingList = normaliseBindingsList(activeKeybinds[action]);
    const duplicateIdx = existingList.findIndex((item) => item.toLowerCase() === combo.toLowerCase());
    if (duplicateIdx !== -1 && duplicateIdx !== slotIndex) {
        cancelKeybindCapture();
        setBanner({
            kind: 'info',
            message: `"${formatComboDisplay(combo)}" is already bound to ${getActionLabel(action)}.`
        }, 3000);
        return;
    }

    const conflict = findConflict(activeKeybinds, combo, action);
    cancelKeybindCapture();

    if (conflict) {
        pendingResetAll = false;
        pendingConflict = {
            targetAction: action,
            slotIndex,
            combo,
            conflictAction: conflict.action,
            conflictSlotIndex: conflict.slotIndex,
            warning: validation.warning || ''
        };
        setBanner({ kind: 'conflict' });
        document.getElementById('keybinds-conflict-confirm-btn')?.focus();
        return;
    }

    applyChordAssignment(action, slotIndex, combo, validation.warning || '');
}

/** Begin recording a shortcut chord for an action slot (-1 appends a new slot). */
export function startKeybindCapture(action, slotIndex = -1) {
    if (!action) return;
    pendingConflict = null;
    pendingResetAll = false;
    setBanner(null);

    if (captureSession) {
        cancelKeybindCapture({ silent: true });
    }

    captureSession = { action, slotIndex };
    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.setKeybindCaptureActive === 'function') {
        window.miseAPI.setKeybindCaptureActive(true);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('keydown', handleCaptureKeyDown, true);
        window.addEventListener('blur', handleWindowBlur);
    }
    renderKeybindRows();
}

async function removeChordSlot(action, slotIndex) {
    cancelKeybindCapture({ silent: true });
    pendingConflict = null;
    pendingResetAll = false;

    const nextBinds = cloneBinds(activeKeybinds);
    nextBinds[action] = computeUpdatedBindingsForAction(
        nextBinds[action],
        slotIndex,
        null,
        defaultKeybinds[action]
    );
    await persistKeybinds(nextBinds, `Removed shortcut from ${getActionLabel(action)}.`);
}

async function resetSingleAction(action) {
    cancelKeybindCapture({ silent: true });
    pendingConflict = null;
    pendingResetAll = false;

    const nextBinds = cloneBinds(activeKeybinds);
    if (Object.hasOwn(defaultKeybinds, action)) {
        const defVal = defaultKeybinds[action];
        nextBinds[action] = Array.isArray(defVal) ? [...defVal] : defVal;
    } else {
        nextBinds[action] = '';
    }
    await persistKeybinds(nextBinds, `Reset ${getActionLabel(action)} to default.`);
}

async function executeResetAll() {
    pendingResetAll = false;
    pendingConflict = null;
    cancelKeybindCapture({ silent: true });
    await persistKeybinds(cloneBinds(defaultKeybinds), 'Restored all shortcuts to factory defaults.');
}

async function reloadFromDisk() {
    cancelKeybindCapture({ silent: true });
    pendingConflict = null;
    pendingResetAll = false;

    if (!window.miseAPI || typeof window.miseAPI.reloadKeybinds !== 'function') {
        setBanner({ kind: 'error', message: 'Reload API is unavailable.' });
        return;
    }

    try {
        const reloaded = await window.miseAPI.reloadKeybinds();
        if (reloaded && typeof reloaded === 'object') {
            activeKeybinds = cloneBinds(reloaded);
        }
        await loadDynamicKeybinds();
        if (typeof window.syncShortcutReferenceBadges === 'function') {
            window.syncShortcutReferenceBadges(activeKeybinds);
        }
        renderKeybindRows();
        setBanner({ kind: 'info', message: 'Reloaded keybinds.json from disk.' }, 3200);
    } catch (_) {
        setBanner({ kind: 'error', message: 'Failed to reload keybinds.json from disk.' });
    }
}

function getAllKnownActions() {
    const ordered = new Set([
        ...Object.keys(actionMetadata || {}),
        ...Object.keys(defaultKeybinds || {}),
        ...Object.keys(activeKeybinds || {})
    ]);
    return Array.from(ordered);
}

function isActionCustomised(action) {
    const current = activeKeybinds[action];
    const defVal = Object.hasOwn(defaultKeybinds, action) ? defaultKeybinds[action] : '';
    return !bindingsEqual(current, defVal);
}

function renderKeybindRows() {
    const listEl = document.getElementById('keybinds-editor-list');
    if (!listEl) return;

    const allActions = getAllKnownActions();
    let customCount = 0;
    for (const act of allActions) {
        if (isActionCustomised(act)) customCount += 1;
    }

    const statsBadge = document.getElementById('keybinds-stats-badge');
    if (statsBadge) {
        statsBadge.textContent = `${allActions.length} actions | ${customCount} customised`;
    }

    const query = searchQuery.trim().toLowerCase();
    const grouped = new Map();

    for (const action of allActions) {
        const meta = actionMetadata[action] || {};
        const label = meta.label || action;
        const category = meta.category || 'System';
        const chords = normaliseBindingsList(activeKeybinds[action]);
        const modified = isActionCustomised(action);

        if (activeCategory === 'customised' && !modified) continue;
        if (activeCategory !== 'all' && activeCategory !== 'customised' && category !== activeCategory) continue;

        if (query) {
            const matchesText = label.toLowerCase().includes(query)
                || action.toLowerCase().includes(query)
                || category.toLowerCase().includes(query)
                || chords.some((c) => c.toLowerCase().includes(query) || formatComboDisplay(c).toLowerCase().includes(query));
            if (!matchesText) continue;
        }

        if (!grouped.has(category)) grouped.set(category, []);
        grouped.get(category).push({ action, label, category, chords, modified });
    }

    if (grouped.size === 0) {
        listEl.innerHTML = `
            <div class="keybinds-empty-state">
                <i class="fa-solid fa-keyboard" style="font-size: 26px; opacity: 0.35; margin-bottom: 8px;"></i>
                <p>No keybind actions match the current filter.</p>
            </div>
        `;
        return;
    }

    const categories = [
        ...CATEGORY_ORDER.filter((cat) => grouped.has(cat)),
        ...Array.from(grouped.keys()).filter((cat) => !CATEGORY_ORDER.includes(cat))
    ];

    let html = '';
    for (const category of categories) {
        const rows = grouped.get(category) || [];
        let rowsHtml = '';
        for (const item of rows) {
            const safeAction = escapeHtml(item.action);
            const isRowCapturing = Boolean(captureSession && captureSession.action === item.action);
            const capturingSlot = isRowCapturing ? captureSession.slotIndex : null;

            let chipsHtml = '';
            item.chords.forEach((chord, idx) => {
                if (isRowCapturing && capturingSlot === idx) {
                    chipsHtml += `<span class="keybinds-capture-pill">Press shortcut... (Esc to cancel)</span>`;
                } else {
                    const safeDisplay = escapeHtml(formatComboDisplay(chord));
                    chipsHtml += `
                        <span class="keybinds-chip">
                            <button type="button" class="keybinds-chip-key" data-kb-op="replace" data-action="${safeAction}" data-slot="${idx}" title="Click to replace shortcut">${safeDisplay}</button>
                            <button type="button" class="keybinds-chip-remove" data-kb-op="remove" data-action="${safeAction}" data-slot="${idx}" title="Remove shortcut" aria-label="Remove ${safeDisplay}"><i class="fa-solid fa-xmark"></i></button>
                        </span>
                    `;
                }
            });

            if (isRowCapturing && capturingSlot === -1) {
                chipsHtml += `<span class="keybinds-capture-pill">Press shortcut... (Esc to cancel)</span>`;
            } else if (item.chords.length === 0) {
                chipsHtml += `<span class="keybinds-unbound-badge">Unbound</span>`;
            }

            const addLabel = item.chords.length === 0 ? 'Bind' : '+';
            const addDisabled = (isRowCapturing || item.chords.length >= 8) ? ' disabled' : '';
            const resetDisabled = (!item.modified || isRowCapturing) ? ' disabled' : '';

            rowsHtml += `
                <div class="keybinds-row${item.modified ? ' is-modified' : ''}${isRowCapturing ? ' is-capturing' : ''}" data-action="${safeAction}">
                    <div class="keybinds-action-meta">
                        <div class="keybinds-action-title-row">
                            <span class="keybinds-action-label">${escapeHtml(item.label)}</span>
                            ${item.modified ? '<span class="keybinds-modified-pill">Modified</span>' : ''}
                        </div>
                        <span class="keybinds-action-id">${safeAction}</span>
                    </div>
                    <div class="keybinds-row-controls">
                        <div class="keybinds-bindings-group">${chipsHtml}</div>
                        <div class="keybinds-row-actions">
                            <button type="button" class="keybinds-icon-btn" data-kb-op="add" data-action="${safeAction}" title="Bind additional shortcut"${addDisabled}>
                                <i class="fa-solid fa-plus"></i><span>${addLabel === '+' ? 'Add' : addLabel}</span>
                            </button>
                            <button type="button" class="keybinds-icon-btn" data-kb-op="reset" data-action="${safeAction}" title="Reset to default"${resetDisabled}>
                                <i class="fa-solid fa-rotate-left"></i><span>Reset</span>
                            </button>
                        </div>
                    </div>
                </div>
            `;
        }

        html += `
            <div class="keybinds-category-group">
                <h3 class="keybinds-category-heading">${escapeHtml(category)}</h3>
                ${rowsHtml}
            </div>
        `;
    }

    listEl.innerHTML = html;
}

/** Fetch active keybinds, defaults, and metadata and render the editor UI. */
export async function renderKeybindEditorView() {
    if (!window.miseAPI) return;
    try {
        const [binds, defaults, metadata] = await Promise.all([
            typeof window.miseAPI.getKeybinds === 'function' ? window.miseAPI.getKeybinds() : Promise.resolve({}),
            typeof window.miseAPI.getDefaultKeybinds === 'function' ? window.miseAPI.getDefaultKeybinds() : Promise.resolve({}),
            typeof window.miseAPI.getActionMetadata === 'function' ? window.miseAPI.getActionMetadata() : Promise.resolve({})
        ]);
        activeKeybinds = cloneBinds(binds);
        defaultKeybinds = cloneBinds(defaults);
        actionMetadata = metadata && typeof metadata === 'object' ? { ...metadata } : {};
    } catch (_) {
        setBanner({ kind: 'error', message: 'Failed to load keybinds from main process.' });
    }
    renderKeybindRows();
    renderBanner();
}

/** Initialise DOM listeners and global hooks for the Keybinds Editor tab. */
export function initKeybindEditor() {
    const searchInput = document.getElementById('keybinds-search-input');
    if (searchInput && !searchInput._kbBound) {
        searchInput._kbBound = true;
        searchInput.addEventListener('input', (e) => {
            searchQuery = e.target.value || '';
            renderKeybindRows();
        });
    }

    const filterChips = document.getElementById('keybinds-filter-chips');
    if (filterChips && !filterChips._kbBound) {
        filterChips._kbBound = true;
        filterChips.addEventListener('click', (e) => {
            const btn = e.target.closest ? e.target.closest('[data-kb-category]') : null;
            if (!btn) return;
            const nextCat = btn.dataset?.kbCategory ?? btn.getAttribute?.('data-kb-category');
            if (!nextCat || nextCat === activeCategory) return;
            activeCategory = nextCat;
            filterChips.querySelectorAll('[data-kb-category]').forEach((chip) => {
                const chipCat = chip.dataset?.kbCategory ?? chip.getAttribute?.('data-kb-category');
                chip.classList.toggle('active', chipCat === activeCategory);
            });
            renderKeybindRows();
        });
    }

    const reloadBtn = document.getElementById('keybinds-reload-btn');
    if (reloadBtn && !reloadBtn._kbBound) {
        reloadBtn._kbBound = true;
        reloadBtn.addEventListener('click', () => reloadFromDisk());
    }

    const resetAllBtn = document.getElementById('keybinds-reset-all-btn');
    if (resetAllBtn && !resetAllBtn._kbBound) {
        resetAllBtn._kbBound = true;
        resetAllBtn.addEventListener('click', () => {
            cancelKeybindCapture({ silent: true });
            pendingConflict = null;
            pendingResetAll = true;
            setBanner({ kind: 'reset-confirm' });
            document.getElementById('keybinds-reset-confirm-btn')?.focus();
        });
    }

    const helpEditBtn = document.getElementById('HelpOpenKeybindEditorBtn');
    if (helpEditBtn && !helpEditBtn._kbBound) {
        helpEditBtn._kbBound = true;
        helpEditBtn.addEventListener('click', () => {
            if (typeof window.switchPreferencesTab === 'function') {
                window.switchPreferencesTab('tab-keybinds');
            }
        });
    }

    const listEl = document.getElementById('keybinds-editor-list');
    if (listEl && !listEl._kbBound) {
        listEl._kbBound = true;
        listEl.addEventListener('click', (e) => {
            const btn = e.target.closest ? e.target.closest('[data-kb-op]') : null;
            if (!btn) return;
            const op = btn.dataset?.kbOp ?? btn.getAttribute?.('data-kb-op');
            const action = btn.dataset?.action ?? btn.getAttribute?.('data-action');
            const slotStr = btn.dataset?.slot ?? btn.getAttribute?.('data-slot');
            const slotIndex = slotStr !== null && slotStr !== undefined ? parseInt(slotStr, 10) : -1;
            if (!action) return;

            if (op === 'replace') {
                startKeybindCapture(action, Number.isNaN(slotIndex) ? 0 : slotIndex);
            } else if (op === 'add') {
                startKeybindCapture(action, -1);
            } else if (op === 'remove' && !Number.isNaN(slotIndex)) {
                removeChordSlot(action, slotIndex);
            } else if (op === 'reset') {
                resetSingleAction(action);
            }
        });
    }

    if (typeof window !== 'undefined') {
        window.renderKeybindEditorView = renderKeybindEditorView;
        window.cancelKeybindCapture = cancelKeybindCapture;
        window.isKeybindCapturing = isKeybindCapturing;
    }
}
