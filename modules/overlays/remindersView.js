import { state } from '../state.js';
import { escapeHtml, focusActiveWebview } from '../utils.js';
import { setTargetUrl } from '../statusBar.js';

let editingReminderId = null;
const pendingReminderAlerts = [];
let activeReminderAlert = null;
let alertKeyListener = null;

function notifyStatus(msg, duration = 2500) {
    if (typeof window !== 'undefined' && typeof window.setTargetUrl === 'function') {
        window.setTargetUrl(msg, duration);
    } else if (typeof setTargetUrl === 'function') {
        setTargetUrl(msg, duration);
    }
}

export function formatReminderDateTime(isoStr) {
    if (!isoStr) return 'No date set';
    const date = new Date(isoStr);
    if (Number.isNaN(date.getTime())) return 'Invalid date';
    try {
        return new Intl.DateTimeFormat(undefined, {
            dateStyle: 'medium',
            timeStyle: 'short'
        }).format(date);
    } catch (_) {
        return date.toLocaleString();
    }
}

export function toDateTimeLocalValue(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    const yyyy = date.getFullYear();
    const mm = pad(date.getMonth() + 1);
    const dd = pad(date.getDate());
    const hh = pad(date.getHours());
    const min = pad(date.getMinutes());
    return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function getFilteredReminders() {
    const query = (state.notesSearchQuery || '').trim().toLowerCase();
    const list = Array.isArray(state.remindersListCache) ? state.remindersListCache : [];
    if (!query) return list;
    return list.filter((rem) => {
        const title = (rem.title || '').toLowerCase();
        const msg = (rem.message || '').toLowerCase();
        const status = (rem.status || '').toLowerCase();
        return title.includes(query) || msg.includes(query) || status.includes(query);
    });
}

export function renderRemindersList({ onSelect, onEdit, onMarkDone, onDelete } = {}) {
    if (typeof document === 'undefined') return;
    const container = document.getElementById('RemindersFileList');
    if (!container) return;

    const filtered = getFilteredReminders();
    if (filtered.length === 0) {
        const hasAny = (state.remindersListCache || []).length > 0;
        container.innerHTML = `
            <div class="notes-empty-state">
                <i class="fa-regular fa-bell"></i>
                <strong>${hasAny ? 'No matching reminders' : 'No local reminders yet'}</strong>
                <span>${hasAny ? 'Try a different search filter.' : 'Click Create Reminder to schedule a local desktop notification.'}</span>
            </div>
        `;
        return;
    }

    if (state.remindersSelectionIdx >= filtered.length) {
        state.remindersSelectionIdx = filtered.length - 1;
    }
    if (state.remindersSelectionIdx < 0) {
        state.remindersSelectionIdx = 0;
    }

    container.innerHTML = filtered.map((rem, idx) => {
        const selectedClass = idx === state.remindersSelectionIdx ? ' selected' : '';
        const doneClass = rem.status === 'done' ? ' is-done' : '';
        const statusLabel = rem.status === 'overdue'
            ? 'Overdue'
            : (rem.status === 'done' ? 'Done' : 'Upcoming');
        const msgHtml = rem.message ? `<div class="notes-row-preview">${escapeHtml(rem.message)}</div>` : '';
        const doneBtn = rem.status !== 'done'
            ? `<button class="notes-row-btn" data-action="done" title="Mark reminder done"><i class="fa-solid fa-check"></i> Done</button>`
            : '';

        return `
            <div class="notes-list-row${selectedClass}${doneClass}" role="option" aria-selected="${idx === state.remindersSelectionIdx}" data-index="${idx}" data-id="${escapeHtml(rem.id)}">
                <div class="notes-row-main">
                    <div class="notes-row-title-line">
                        <span class="reminder-status-badge ${escapeHtml(rem.status)}">${statusLabel}</span>
                        <span class="notes-row-title">${escapeHtml(rem.title)}</span>
                    </div>
                    ${msgHtml}
                    <div class="notes-row-meta">
                        <span><i class="fa-regular fa-clock"></i> ${escapeHtml(formatReminderDateTime(rem.triggerAt))}</span>
                    </div>
                </div>
                <div class="notes-row-actions">
                    ${doneBtn}
                    <button class="notes-row-btn" data-action="edit" title="Edit reminder"><i class="fa-solid fa-pen"></i> Edit</button>
                    <button class="notes-row-btn danger" data-action="delete" title="Delete reminder"><i class="fa-regular fa-trash-can"></i></button>
                </div>
            </div>
        `;
    }).join('');

    container.querySelectorAll('.notes-list-row').forEach((row) => {
        row.addEventListener('click', (e) => {
            const idx = Number(row.getAttribute('data-index'));
            const reminder = filtered[idx];
            if (!reminder) return;
            const actionBtn = e.target.closest('button[data-action]');
            if (actionBtn) {
                e.stopPropagation();
                const action = actionBtn.getAttribute('data-action');
                if (action === 'done' && typeof onMarkDone === 'function') onMarkDone(reminder);
                if (action === 'edit' && typeof onEdit === 'function') onEdit(reminder);
                if (action === 'delete' && typeof onDelete === 'function') onDelete(reminder);
                return;
            }
            state.remindersSelectionIdx = idx;
            if (typeof onSelect === 'function') onSelect(idx);
        });

        row.addEventListener('dblclick', () => {
            const idx = Number(row.getAttribute('data-index'));
            const reminder = filtered[idx];
            if (reminder && typeof onEdit === 'function') {
                onEdit(reminder);
            }
        });
    });
}

export function openCreateReminderModal() {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('ReminderModal');
    const heading = document.getElementById('ReminderModalHeading');
    const nameInput = document.getElementById('ReminderNameInput');
    const msgInput = document.getElementById('ReminderMessageInput');
    const dtInput = document.getElementById('ReminderDateTimeInput');
    const errEl = document.getElementById('ReminderModalError');
    const saveBtn = document.getElementById('ReminderSaveBtn');
    if (!modal || !nameInput || !dtInput) return;

    editingReminderId = null;
    state.notesSubModal = 'reminder';

    if (heading) heading.textContent = 'Create Reminder';
    if (saveBtn) saveBtn.textContent = 'Save Reminder';
    nameInput.value = '';
    if (msgInput) msgInput.value = '';
    dtInput.value = toDateTimeLocalValue(new Date(Date.now() + 60 * 60 * 1000));
    if (errEl) {
        errEl.style.display = 'none';
        errEl.textContent = '';
    }

    modal.style.display = 'flex';
    setTimeout(() => nameInput.focus(), 20);
}

export function openEditReminderModal(reminder) {
    if (typeof document === 'undefined' || !reminder) return;
    const modal = document.getElementById('ReminderModal');
    const heading = document.getElementById('ReminderModalHeading');
    const nameInput = document.getElementById('ReminderNameInput');
    const msgInput = document.getElementById('ReminderMessageInput');
    const dtInput = document.getElementById('ReminderDateTimeInput');
    const errEl = document.getElementById('ReminderModalError');
    const saveBtn = document.getElementById('ReminderSaveBtn');
    if (!modal || !nameInput || !dtInput) return;

    editingReminderId = reminder.id;
    state.notesSubModal = 'reminder';

    if (heading) heading.textContent = 'Edit Reminder';
    if (saveBtn) saveBtn.textContent = 'Update Reminder';
    nameInput.value = reminder.title || '';
    if (msgInput) msgInput.value = reminder.message || '';
    const parsed = new Date(reminder.triggerAt);
    dtInput.value = Number.isNaN(parsed.getTime())
        ? toDateTimeLocalValue(new Date(Date.now() + 60 * 60 * 1000))
        : toDateTimeLocalValue(parsed);
    if (errEl) {
        errEl.style.display = 'none';
        errEl.textContent = '';
    }

    modal.style.display = 'flex';
    setTimeout(() => nameInput.focus(), 20);
}

export function closeReminderModal() {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('ReminderModal');
    if (modal) modal.style.display = 'none';
    if (state.notesSubModal === 'reminder') {
        state.notesSubModal = null;
    }
    editingReminderId = null;
}

export async function submitReminderModal(onSaved) {
    if (typeof document === 'undefined') return false;
    const nameInput = document.getElementById('ReminderNameInput');
    const msgInput = document.getElementById('ReminderMessageInput');
    const dtInput = document.getElementById('ReminderDateTimeInput');
    const errEl = document.getElementById('ReminderModalError');
    if (!nameInput || !dtInput) return false;

    const showErr = (msg) => {
        if (errEl) {
            errEl.textContent = msg;
            errEl.style.display = 'block';
        }
    };

    const title = nameInput.value.trim();
    const message = msgInput ? msgInput.value.trim() : '';
    const dtValue = dtInput.value;
    if (!title) {
        showErr('Please enter a reminder name.');
        nameInput.focus();
        return false;
    }

    const parsedDate = new Date(dtValue);
    if (!dtValue || Number.isNaN(parsedDate.getTime())) {
        showErr('Please choose a valid date and time.');
        dtInput.focus();
        return false;
    }

    const payload = {
        title,
        message,
        triggerAt: parsedDate.toISOString()
    };

    let res;
    if (editingReminderId && window.miseAPI?.updateReminder) {
        res = await window.miseAPI.updateReminder(editingReminderId, payload);
    } else if (window.miseAPI?.saveReminder) {
        res = await window.miseAPI.saveReminder(payload);
    }

    if (!res || !res.success) {
        showErr(res?.error || 'Could not save reminder.');
        return false;
    }

    const wasEdit = Boolean(editingReminderId);
    closeReminderModal();
    notifyStatus(wasEdit ? `Updated reminder "${res.reminder.title}"` : `Scheduled reminder "${res.reminder.title}"`, 2500);
    if (typeof onSaved === 'function') await onSaved(res.reminder);
    return true;
}

function ensureReminderAlertElement() {
    if (typeof document === 'undefined' || !document.body) return null;
    let overlay = document.getElementById('ReminderAlertOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'ReminderAlertOverlay';
    overlay.className = 'reminder-alert-overlay';
    overlay.style.display = 'none';
    overlay.setAttribute('tabindex', '-1');
    overlay.innerHTML = `
        <div id="ReminderAlertCard" class="reminder-alert-card" role="alertdialog" aria-modal="true" aria-labelledby="ReminderAlertHeading" aria-describedby="ReminderAlertMessage">
            <div class="reminder-alert-header">
                <div class="reminder-alert-badge-group">
                    <span id="ReminderAlertIcon" class="reminder-alert-icon"><i class="fa-regular fa-bell"></i></span>
                    <span id="ReminderAlertHeading" class="reminder-alert-heading">Scheduled Reminder</span>
                    <span id="ReminderAlertQueueBadge" class="reminder-alert-queue" style="display: none;"></span>
                </div>
                <button id="ReminderAlertCloseBtn" class="close-btn" title="Dismiss (Esc)" aria-label="Dismiss reminder">&times;</button>
            </div>
            <div class="reminder-alert-body">
                <div id="ReminderAlertTitle" class="reminder-alert-title"></div>
                <div id="ReminderAlertTime" class="reminder-alert-time"></div>
                <div id="ReminderAlertMessage" class="reminder-alert-message"></div>
            </div>
            <div class="reminder-alert-actions">
                <button id="ReminderAlertOpenBtn" class="notes-mode-btn"><i class="fa-regular fa-folder-open"></i> Open Reminders</button>
                <button id="ReminderAlertDismissBtn" class="notes-primary-btn">Dismiss</button>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);
    return overlay;
}

function detachAlertKeyListener() {
    if (alertKeyListener && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', alertKeyListener, true);
    }
    alertKeyListener = null;
}

function renderActiveReminderAlert(openRemindersCallback) {
    if (typeof document === 'undefined') return;
    const overlay = ensureReminderAlertElement();
    if (!overlay || !activeReminderAlert) return;

    const { reminder, overdue } = activeReminderAlert;
    const card = document.getElementById('ReminderAlertCard');
    const iconEl = document.getElementById('ReminderAlertIcon');
    const headingEl = document.getElementById('ReminderAlertHeading');
    const queueEl = document.getElementById('ReminderAlertQueueBadge');
    const titleEl = document.getElementById('ReminderAlertTitle');
    const timeEl = document.getElementById('ReminderAlertTime');
    const msgEl = document.getElementById('ReminderAlertMessage');
    const openBtn = document.getElementById('ReminderAlertOpenBtn');
    const dismissBtn = document.getElementById('ReminderAlertDismissBtn');
    const closeBtn = document.getElementById('ReminderAlertCloseBtn');

    if (card) card.classList.toggle('is-overdue', Boolean(overdue));
    if (iconEl) {
        iconEl.innerHTML = overdue
            ? '<i class="fa-solid fa-triangle-exclamation"></i>'
            : '<i class="fa-regular fa-bell"></i>';
    }
    if (headingEl) headingEl.textContent = overdue ? 'Overdue Reminder' : 'Scheduled Reminder';
    if (queueEl) {
        const total = pendingReminderAlerts.length + 1;
        if (total > 1) {
            queueEl.textContent = `1 of ${total}`;
            queueEl.style.display = 'inline-flex';
        } else {
            queueEl.style.display = 'none';
        }
    }
    if (titleEl) titleEl.textContent = reminder.title || 'Reminder';
    if (timeEl) timeEl.textContent = `Scheduled for ${formatReminderDateTime(reminder.triggerAt)}`;
    if (msgEl) {
        const cleanMsg = (reminder.message || '').trim();
        msgEl.textContent = cleanMsg || 'No additional message provided.';
        msgEl.classList.toggle('is-empty', !cleanMsg);
    }
    if (dismissBtn) {
        dismissBtn.textContent = pendingReminderAlerts.length > 0 ? 'Next Reminder' : 'Dismiss';
    }

    state.reminderAlertActive = true;
    overlay.style.display = 'block';

    if (closeBtn) closeBtn.onclick = () => dismissCurrentReminderAlert();
    if (dismissBtn) dismissBtn.onclick = () => dismissCurrentReminderAlert();
    if (openBtn) {
        openBtn.onclick = () => {
            pendingReminderAlerts.length = 0;
            dismissCurrentReminderAlert(false);
            if (typeof openRemindersCallback === 'function') {
                openRemindersCallback('reminders');
            } else if (typeof window !== 'undefined' && typeof window.openNotesOverlayToTab === 'function') {
                window.openNotesOverlayToTab('reminders');
            }
        };
    }

    detachAlertKeyListener();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        alertKeyListener = (e) => {
            if (!state.reminderAlertActive) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                dismissCurrentReminderAlert();
                return;
            }
            if (e.key === 'Tab') {
                const focusables = [openBtn, dismissBtn, closeBtn].filter(Boolean);
                if (focusables.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    const idx = focusables.indexOf(document.activeElement);
                    const nextIdx = e.shiftKey
                        ? (idx <= 0 ? focusables.length - 1 : idx - 1)
                        : (idx === -1 || idx >= focusables.length - 1 ? 0 : idx + 1);
                    focusables[nextIdx].focus();
                }
            }
        };
        window.addEventListener('keydown', alertKeyListener, true);
    }

    if (dismissBtn && typeof dismissBtn.focus === 'function') {
        dismissBtn.focus();
    }
}

export function isReminderAlertActive() {
    if (typeof document === 'undefined') return Boolean(state.reminderAlertActive);
    const overlay = document.getElementById('ReminderAlertOverlay');
    return Boolean(state.reminderAlertActive && overlay && overlay.style.display !== 'none');
}

export function showReminderAlertModal(payload, deps = {}) {
    if (!payload || !payload.reminder) return;
    const remId = payload.reminder.id;
    const alreadyActive = activeReminderAlert && activeReminderAlert.reminder?.id === remId;
    const alreadyQueued = pendingReminderAlerts.some((item) => item.reminder?.id === remId);
    if (alreadyActive || alreadyQueued) return;

    const entry = {
        reminder: payload.reminder,
        overdue: Boolean(payload.overdue),
        openRemindersCallback: deps.openNotesOverlayToTab || null
    };

    if (!activeReminderAlert) {
        activeReminderAlert = entry;
        renderActiveReminderAlert(entry.openRemindersCallback);
    } else {
        pendingReminderAlerts.push(entry);
        renderActiveReminderAlert(activeReminderAlert.openRemindersCallback);
    }
}

export function dismissCurrentReminderAlert(restoreFocus = true) {
    if (pendingReminderAlerts.length > 0) {
        activeReminderAlert = pendingReminderAlerts.shift();
        renderActiveReminderAlert(activeReminderAlert.openRemindersCallback);
        return true;
    }

    activeReminderAlert = null;
    state.reminderAlertActive = false;
    detachAlertKeyListener();

    if (typeof document !== 'undefined') {
        const overlay = document.getElementById('ReminderAlertOverlay');
        if (overlay) overlay.style.display = 'none';
    }

    if (restoreFocus && !state.notesActive && !state.dashboardActive && !state.bookmarksActive && !state.historyActive && !state.paletteActive) {
        if (typeof focusActiveWebview === 'function') {
            focusActiveWebview();
        }
    }
    return false;
}

export function resetReminderAlertState() {
    pendingReminderAlerts.length = 0;
    activeReminderAlert = null;
    state.reminderAlertActive = false;
    detachAlertKeyListener();
    if (typeof document !== 'undefined') {
        const overlay = document.getElementById('ReminderAlertOverlay');
        if (overlay) overlay.style.display = 'none';
    }
}

export function handleReminderTriggeredEvent(payload, deps = {}) {
    if (!payload || !payload.reminder) return;
    const { reminder, overdue } = payload;
    const { addNotificationItem, openNotesOverlayToTab, onRefresh } = deps;

    if (typeof addNotificationItem === 'function') {
        addNotificationItem({
            id: `reminder-${reminder.id}-${reminder.triggeredAt || Date.now()}`,
            category: 'system',
            title: overdue ? `Overdue Reminder: ${reminder.title}` : `Reminder: ${reminder.title}`,
            message: reminder.message || formatReminderDateTime(reminder.triggerAt),
            details: `Scheduled for ${formatReminderDateTime(reminder.triggerAt)}`,
            timestamp: Date.now(),
            icon: overdue ? 'fa-solid fa-triangle-exclamation' : 'fa-regular fa-bell',
            actionLabel: 'Open',
            actionType: 'open-reminders',
            actionPayload: reminder.id,
            action: () => {
                if (typeof openNotesOverlayToTab === 'function') {
                    openNotesOverlayToTab('reminders');
                }
            }
        });
    }

    showReminderAlertModal(payload, { openNotesOverlayToTab });

    if (state.notesActive && typeof onRefresh === 'function') {
        onRefresh();
    }
}
