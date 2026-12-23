// modules/overlays/sidebarButtonsEditor.js
// Preferences editor for customising Top and Bottom sidebar navigation strips

import { escapeHtml } from '../utils.js';
import {
    SIDEBAR_BUTTON_CATALOG,
    DEFAULT_SIDEBAR_BUTTONS,
    normaliseSidebarButtons,
    getSidebarButtonsLayout,
    getSidebarButtonMeta,
    applySidebarButtonsLayout
} from '../renderer/sidebarButtons.js';

let activeSelection = { zone: 'available', id: null };
let activeRightZone = 'top';
let draggedButtonId = null;
let listenersBound = false;

/** Return ordered list of button IDs not assigned to top or bottom strips. */
export function getAvailableSidebarButtons(layout) {
    const norm = normaliseSidebarButtons(layout);
    const assigned = new Set([...norm.top, ...norm.bottom]);
    return SIDEBAR_BUTTON_CATALOG.filter((item) => !assigned.has(item.id)).map((item) => item.id);
}

/** Return true when the Preferences gear button is hidden from both sidebar strips. */
export function isPreferencesButtonHidden(layout) {
    const norm = normaliseSidebarButtons(layout);
    return !norm.top.includes('preferences') && !norm.bottom.includes('preferences');
}

/** Move a button ID to a target zone ('available' | 'top' | 'bottom') at an optional index. */
export function moveSidebarButton(layout, buttonId, targetZone, targetIndex = null) {
    const norm = normaliseSidebarButtons(layout);
    const meta = getSidebarButtonMeta(buttonId);
    if (!meta) return norm;

    const top = norm.top.filter((id) => id !== buttonId);
    const bottom = norm.bottom.filter((id) => id !== buttonId);

    if (targetZone === 'top') {
        const idx = (typeof targetIndex === 'number' && Number.isFinite(targetIndex))
            ? Math.max(0, Math.min(top.length, Math.round(targetIndex)))
            : top.length;
        top.splice(idx, 0, buttonId);
    } else if (targetZone === 'bottom') {
        const idx = (typeof targetIndex === 'number' && Number.isFinite(targetIndex))
            ? Math.max(0, Math.min(bottom.length, Math.round(targetIndex)))
            : bottom.length;
        bottom.splice(idx, 0, buttonId);
    }

    return normaliseSidebarButtons({ top, bottom });
}

/** Reorder a button within 'top' or 'bottom', crossing between strips at the boundary. */
export function reorderSidebarButton(layout, zone, index, delta) {
    const norm = normaliseSidebarButtons(layout);
    if (zone !== 'top' && zone !== 'bottom') return { layout: norm, zone, index };

    const list = norm[zone];
    if (index < 0 || index >= list.length) return { layout: norm, zone, index };

    const buttonId = list[index];
    const nextIdx = index + delta;

    if (nextIdx >= 0 && nextIdx < list.length) {
        const updated = [...list];
        updated.splice(index, 1);
        updated.splice(nextIdx, 0, buttonId);
        return {
            layout: normaliseSidebarButtons({ ...norm, [zone]: updated }),
            zone,
            index: nextIdx
        };
    }

    if (zone === 'top' && delta > 0) {
        const nextLayout = moveSidebarButton(norm, buttonId, 'bottom', 0);
        return { layout: nextLayout, zone: 'bottom', index: 0 };
    }

    if (zone === 'bottom' && delta < 0) {
        const nextLayout = moveSidebarButton(norm, buttonId, 'top', norm.top.length);
        return { layout: nextLayout, zone: 'top', index: nextLayout.top.length - 1 };
    }

    return { layout: norm, zone, index };
}

function getZoneItems(layout, zone) {
    if (zone === 'available') return getAvailableSidebarButtons(layout);
    return zone === 'top' ? [...layout.top] : [...layout.bottom];
}

/** Handle keyboard selection and move/reorder actions inside the Sidebar Buttons editor. */
export function handleSidebarButtonsKeyAction(layout, selection, event) {
    const norm = normaliseSidebarButtons(layout);
    const key = event?.key || '';
    const shift = Boolean(event?.shiftKey);
    const lower = key.toLowerCase();
    const zone = selection?.zone || 'available';
    const items = getZoneItems(norm, zone);
    const currentIdx = Math.max(0, items.indexOf(selection?.id));
    const currentId = items[currentIdx] || null;
    const preferredRight = selection?.preferredRight === 'bottom' ? 'bottom' : 'top';

    const isUp = key === 'ArrowUp' || lower === 'k';
    const isDown = key === 'ArrowDown' || lower === 'j';
    const isLeft = key === 'ArrowLeft' || lower === 'h';
    const isRight = key === 'ArrowRight' || lower === 'l';
    const isRemove = key === 'Delete' || key === 'Backspace';
    const isActivate = key === 'Enter' || key === ' ';

    if (!currentId && !isLeft && !isRight) {
        return { layout: norm, selection, changed: false, announcement: '' };
    }

    if (shift && (isUp || isDown) && (zone === 'top' || zone === 'bottom')) {
        const delta = isUp ? -1 : 1;
        const res = reorderSidebarButton(norm, zone, currentIdx, delta);
        const changed = JSON.stringify(res.layout) !== JSON.stringify(norm);
        const label = getSidebarButtonMeta(currentId)?.label || currentId;
        return {
            layout: res.layout,
            selection: { zone: res.zone, id: currentId, preferredRight: res.zone },
            changed,
            announcement: changed ? `Moved ${label} in ${res.zone === 'top' ? 'Top' : 'Bottom'} strip.` : ''
        };
    }

    if (shift && isRight && zone === 'available' && currentId) {
        const nextLayout = moveSidebarButton(norm, currentId, preferredRight);
        const label = getSidebarButtonMeta(currentId)?.label || currentId;
        return {
            layout: nextLayout,
            selection: { zone: preferredRight, id: currentId, preferredRight },
            changed: true,
            announcement: `Added ${label} to ${preferredRight === 'top' ? 'Top' : 'Bottom'} strip.`
        };
    }

    if ((shift && isLeft || isRemove) && (zone === 'top' || zone === 'bottom') && currentId) {
        const nextLayout = moveSidebarButton(norm, currentId, 'available');
        const label = getSidebarButtonMeta(currentId)?.label || currentId;
        return {
            layout: nextLayout,
            selection: { zone: 'available', id: currentId, preferredRight: zone },
            changed: true,
            announcement: `Hid ${label} from sidebar.`
        };
    }

    if (!shift && isActivate && zone === 'available' && currentId) {
        const nextLayout = moveSidebarButton(norm, currentId, preferredRight);
        const label = getSidebarButtonMeta(currentId)?.label || currentId;
        return {
            layout: nextLayout,
            selection: { zone: preferredRight, id: currentId, preferredRight },
            changed: true,
            announcement: `Added ${label} to ${preferredRight === 'top' ? 'Top' : 'Bottom'} strip.`
        };
    }

    if (!shift && isDown) {
        if (currentIdx < items.length - 1) {
            return { layout: norm, selection: { zone, id: items[currentIdx + 1], preferredRight }, changed: false, announcement: '' };
        }
        if (zone === 'top') {
            const bottomItems = getZoneItems(norm, 'bottom');
            if (bottomItems.length > 0) {
                return { layout: norm, selection: { zone: 'bottom', id: bottomItems[0], preferredRight: 'bottom' }, changed: false, announcement: '' };
            }
        }
    }

    if (!shift && isUp) {
        if (currentIdx > 0) {
            return { layout: norm, selection: { zone, id: items[currentIdx - 1], preferredRight }, changed: false, announcement: '' };
        }
        if (zone === 'bottom') {
            const topItems = getZoneItems(norm, 'top');
            if (topItems.length > 0) {
                return { layout: norm, selection: { zone: 'top', id: topItems[topItems.length - 1], preferredRight: 'top' }, changed: false, announcement: '' };
            }
        }
    }

    if (!shift && isRight && zone === 'available') {
        const rightItems = getZoneItems(norm, preferredRight);
        const fallbackZone = rightItems.length > 0 ? preferredRight : (preferredRight === 'top' ? 'bottom' : 'top');
        const targetItems = getZoneItems(norm, fallbackZone);
        if (targetItems.length > 0) {
            return { layout: norm, selection: { zone: fallbackZone, id: targetItems[0], preferredRight: fallbackZone }, changed: false, announcement: '' };
        }
    }

    if (!shift && isLeft && (zone === 'top' || zone === 'bottom')) {
        const availItems = getZoneItems(norm, 'available');
        if (availItems.length > 0) {
            return { layout: norm, selection: { zone: 'available', id: availItems[0], preferredRight: zone }, changed: false, announcement: '' };
        }
    }

    return { layout: norm, selection, changed: false, announcement: '' };
}

function isPreferencesLocked() {
    const overlay = document.getElementById('PreferencesOverlay');
    return Boolean(overlay?.classList?.contains('preferences-locked'));
}

async function commitSidebarButtonsLayout(nextLayout, announcement = '', focusSelection = null) {
    if (isPreferencesLocked()) return;

    const applied = applySidebarButtonsLayout(nextLayout);
    if (focusSelection) {
        activeSelection = { zone: focusSelection.zone, id: focusSelection.id };
        if (focusSelection.preferredRight) {
            activeRightZone = focusSelection.preferredRight;
        }
    }

    renderSidebarButtonsEditor(applied);

    if (focusSelection?.id) {
        const card = document.querySelector(`#tab-sidebar-buttons .sidebar-button-card[data-button-id="${focusSelection.id}"]`);
        card?.focus?.();
    }

    const liveEl = document.getElementById('sidebar-buttons-live-status');
    if (liveEl && announcement) {
        liveEl.textContent = announcement;
    }

    if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        try {
            await window.miseAPI.updateBrowserSettings({ sidebar_buttons: applied });
        } catch (_) {}
    }
}

function buildCardElement(id, zone, index, total, isTabStop) {
    const meta = getSidebarButtonMeta(id);
    if (!meta) return null;

    const card = document.createElement('div');
    card.className = 'sidebar-button-card';
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', isTabStop ? 'true' : 'false');
    card.setAttribute('data-button-id', id);
    card.setAttribute('data-zone', zone);
    card.setAttribute('data-index', String(index));
    card.draggable = !isPreferencesLocked();
    card.tabIndex = isTabStop ? 0 : -1;

    const tagHtml = meta.autoHidesWhenRead
        ? '<span class="sidebar-button-tag">Auto-hides when read</span>'
        : '';

    const actionButtonsHtml = zone === 'available'
        ? `<button type="button" class="sidebar-button-mini-btn" data-action="add-top" title="Add to Top Strip"><i class="fa-solid fa-arrow-up"></i></button>
           <button type="button" class="sidebar-button-mini-btn" data-action="add-bottom" title="Add to Bottom Strip"><i class="fa-solid fa-arrow-down"></i></button>`
        : `<button type="button" class="sidebar-button-mini-btn" data-action="move-up" title="Move Up" ${zone === 'top' && index === 0 ? 'disabled' : ''}><i class="fa-solid fa-angle-up"></i></button>
           <button type="button" class="sidebar-button-mini-btn" data-action="move-down" title="Move Down" ${zone === 'bottom' && index === total - 1 ? 'disabled' : ''}><i class="fa-solid fa-angle-down"></i></button>
           <button type="button" class="sidebar-button-mini-btn" data-action="remove" title="Hide Button"><i class="fa-solid fa-xmark"></i></button>`;

    card.innerHTML = `
        <i class="fa-solid fa-grip-vertical sidebar-button-grip" aria-hidden="true"></i>
        <span class="sidebar-button-icon" aria-hidden="true"><i class="${escapeHtml(meta.icon)}"></i></span>
        <div class="sidebar-button-meta">
            <span class="sidebar-button-label">${escapeHtml(meta.label)}</span>
            ${tagHtml}
        </div>
        <div class="sidebar-button-actions">${actionButtonsHtml}</div>
    `;

    card.addEventListener('focus', () => {
        activeSelection = { zone, id };
        if (zone === 'top' || zone === 'bottom') activeRightZone = zone;
    });

    card.addEventListener('dragstart', (e) => {
        if (isPreferencesLocked()) {
            e.preventDefault();
            return;
        }
        draggedButtonId = id;
        card.classList.add('dragging');
        if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', id);
        }
    });

    card.addEventListener('dragend', () => {
        draggedButtonId = null;
        card.classList.remove('dragging');
        document.querySelectorAll('#tab-sidebar-buttons .drag-over, #tab-sidebar-buttons .drop-before').forEach((el) => {
            el.classList.remove('drag-over', 'drop-before');
        });
    });

    card.addEventListener('dragover', (e) => {
        if (!draggedButtonId || draggedButtonId === id || isPreferencesLocked()) return;
        if (zone === 'top' || zone === 'bottom') {
            e.preventDefault();
            card.classList.add('drop-before');
        }
    });

    card.addEventListener('dragleave', () => {
        card.classList.remove('drop-before');
    });

    card.addEventListener('drop', (e) => {
        if (!draggedButtonId || isPreferencesLocked()) return;
        e.preventDefault();
        e.stopPropagation();
        card.classList.remove('drop-before');
        const nextLayout = moveSidebarButton(getSidebarButtonsLayout(), draggedButtonId, zone, index);
        const label = getSidebarButtonMeta(draggedButtonId)?.label || draggedButtonId;
        commitSidebarButtonsLayout(nextLayout, `Moved ${label}.`, { zone, id: draggedButtonId, preferredRight: zone === 'available' ? activeRightZone : zone });
    });

    card.querySelectorAll('.sidebar-button-mini-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (isPreferencesLocked()) return;
            const action = btn.getAttribute('data-action');
            const current = getSidebarButtonsLayout();
            if (action === 'add-top') {
                commitSidebarButtonsLayout(moveSidebarButton(current, id, 'top'), `Added ${meta.label} to Top strip.`, { zone: 'top', id, preferredRight: 'top' });
            } else if (action === 'add-bottom') {
                commitSidebarButtonsLayout(moveSidebarButton(current, id, 'bottom'), `Added ${meta.label} to Bottom strip.`, { zone: 'bottom', id, preferredRight: 'bottom' });
            } else if (action === 'move-up') {
                const res = reorderSidebarButton(current, zone, index, -1);
                commitSidebarButtonsLayout(res.layout, `Moved ${meta.label}.`, { zone: res.zone, id, preferredRight: res.zone });
            } else if (action === 'move-down') {
                const res = reorderSidebarButton(current, zone, index, 1);
                commitSidebarButtonsLayout(res.layout, `Moved ${meta.label}.`, { zone: res.zone, id, preferredRight: res.zone });
            } else if (action === 'remove') {
                commitSidebarButtonsLayout(moveSidebarButton(current, id, 'available'), `Hid ${meta.label} from sidebar.`, { zone: 'available', id, preferredRight: zone });
            }
        });
    });

    card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        const current = getSidebarButtonsLayout();
        const result = handleSidebarButtonsKeyAction(
            current,
            { zone, id, preferredRight: activeRightZone },
            e
        );
        if (result.changed) {
            e.preventDefault();
            commitSidebarButtonsLayout(result.layout, result.announcement, result.selection);
        } else if (result.selection.id && (result.selection.id !== id || result.selection.zone !== zone)) {
            e.preventDefault();
            activeSelection = { zone: result.selection.zone, id: result.selection.id };
            if (result.selection.preferredRight) activeRightZone = result.selection.preferredRight;
            renderSidebarButtonsEditor(current);
            const targetCard = document.querySelector(`#tab-sidebar-buttons .sidebar-button-card[data-button-id="${result.selection.id}"]`);
            targetCard?.focus?.();
        }
    });

    return card;
}

/** Render all three Sidebar Buttons lists from the current or provided layout. */
export function renderSidebarButtonsEditor(customLayout = null) {
    if (typeof document === 'undefined') return;
    const layout = customLayout ? normaliseSidebarButtons(customLayout) : getSidebarButtonsLayout();
    const available = getAvailableSidebarButtons(layout);

    const zones = {
        available,
        top: layout.top,
        bottom: layout.bottom
    };

    const allIds = [...available, ...layout.top, ...layout.bottom];
    if (!activeSelection.id || !allIds.includes(activeSelection.id)) {
        if (available.length > 0) {
            activeSelection = { zone: 'available', id: available[0] };
        } else if (layout.top.length > 0) {
            activeSelection = { zone: 'top', id: layout.top[0] };
        } else if (layout.bottom.length > 0) {
            activeSelection = { zone: 'bottom', id: layout.bottom[0] };
        }
    }

    const statsBadge = document.getElementById('sidebar-buttons-stats-badge');
    if (statsBadge) {
        statsBadge.textContent = `Top ${layout.top.length} · Bottom ${layout.bottom.length}`;
    }

    const hiddenHint = document.getElementById('sidebar-buttons-prefs-hidden-hint');
    if (hiddenHint) {
        hiddenHint.style.display = isPreferencesButtonHidden(layout) ? 'flex' : 'none';
    }

    const countMap = {
        available: document.getElementById('sidebar-buttons-count-available'),
        top: document.getElementById('sidebar-buttons-count-top'),
        bottom: document.getElementById('sidebar-buttons-count-bottom')
    };

    for (const zoneName of ['available', 'top', 'bottom']) {
        const listEl = document.getElementById(`sidebar-buttons-list-${zoneName}`);
        const items = zones[zoneName];
        if (countMap[zoneName]) countMap[zoneName].textContent = String(items.length);
        if (!listEl) continue;

        listEl.innerHTML = '';
        if (items.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'sidebar-buttons-empty-msg';
            empty.textContent = zoneName === 'available'
                ? 'All buttons are currently placed in the sidebar.'
                : 'Drop buttons here or press Shift + Arrow to add.';
            listEl.appendChild(empty);
            continue;
        }

        items.forEach((id, index) => {
            const isTabStop = activeSelection.id === id;
            const card = buildCardElement(id, zoneName, index, items.length, isTabStop);
            if (card) listEl.appendChild(card);
        });
    }
}

/** Bind drop-zone and Reset to Defaults listeners once Preferences template is mounted. */
export function setupSidebarButtonsEditorListeners() {
    if (typeof document === 'undefined' || listenersBound) return;
    const section = document.getElementById('tab-sidebar-buttons');
    if (!section) return;
    listenersBound = true;

    const resetBtn = document.getElementById('sidebar-buttons-reset-btn');
    if (resetBtn) {
        resetBtn.addEventListener('click', () => {
            if (isPreferencesLocked()) return;
            commitSidebarButtonsLayout(DEFAULT_SIDEBAR_BUTTONS, 'Sidebar buttons reset to defaults.');
        });
    }

    section.querySelectorAll('.sidebar-buttons-zone').forEach((zoneEl) => {
        const zone = zoneEl.getAttribute('data-zone');
        if (!zone) return;

        zoneEl.addEventListener('dragover', (e) => {
            if (!draggedButtonId || isPreferencesLocked()) return;
            e.preventDefault();
            zoneEl.classList.add('drag-over');
        });

        zoneEl.addEventListener('dragleave', (e) => {
            if (!zoneEl.contains(e.relatedTarget)) {
                zoneEl.classList.remove('drag-over');
            }
        });

        zoneEl.addEventListener('drop', (e) => {
            if (!draggedButtonId || isPreferencesLocked()) return;
            e.preventDefault();
            zoneEl.classList.remove('drag-over');
            const nextLayout = moveSidebarButton(getSidebarButtonsLayout(), draggedButtonId, zone);
            const label = getSidebarButtonMeta(draggedButtonId)?.label || draggedButtonId;
            commitSidebarButtonsLayout(nextLayout, `Moved ${label}.`, {
                zone,
                id: draggedButtonId,
                preferredRight: zone === 'available' ? activeRightZone : zone
            });
        });
    });

    if (typeof window !== 'undefined') {
        window.renderSidebarButtonsEditor = renderSidebarButtonsEditor;
    }
}
