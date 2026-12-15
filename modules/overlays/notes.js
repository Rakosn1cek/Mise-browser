import { state } from '../state.js';
import { escapeHtml, focusActiveWebview, getActiveWebview, isSafeTabUrl, showNotificationToast } from '../utils.js';
import { spawnTabWithUrl, switchTabFocus } from '../webview.js';
import { ensureOverlayMounted, mountOverlaySync } from '../templateLoader.js';
import { setTargetUrl } from '../statusBar.js';
import {
    parseMarkdownToHtml,
    updateWordCountBadge,
    formatArticleToMarkdown,
    formatSelectionToMarkdown,
    clearNoteAutosave,
    renderNotesEditorView,
    openNewNoteEditor,
    openExistingNoteEditor,
    openNoteTitleModal,
    closeNoteTitleModal,
    submitNoteTitleModal,
    saveActiveNote,
    scheduleNoteAutosave
} from './notesEditor.js';
import {
    getFilteredReminders,
    renderRemindersList,
    openCreateReminderModal,
    openEditReminderModal,
    closeReminderModal,
    submitReminderModal
} from './remindersView.js';

export {
    parseMarkdownToHtml,
    updateWordCountBadge,
    formatArticleToMarkdown,
    formatSelectionToMarkdown
};

let globalKeyListenerRegistered = false;
let pendingDeleteTarget = null;

function notifyStatus(msg, duration = 2500) {
    if (typeof window !== 'undefined' && typeof window.setTargetUrl === 'function') {
        window.setTargetUrl(msg, duration);
    } else if (typeof setTargetUrl === 'function') {
        setTargetUrl(msg, duration);
    }
}

function formatNoteDate(ms) {
    if (!ms) return '';
    try {
        return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
    } catch (_) {
        return new Date(ms).toLocaleDateString();
    }
}

export function getFilteredNotes() {
    const query = (state.notesSearchQuery || '').trim().toLowerCase();
    const list = Array.isArray(state.notesListCache) ? state.notesListCache : [];
    if (!query) return list;
    return list.filter((note) => {
        const title = (note.title || '').toLowerCase();
        const filename = (note.filename || '').toLowerCase();
        const preview = (note.preview || '').toLowerCase();
        return title.includes(query) || filename.includes(query) || preview.includes(query);
    });
}

export function updateSummaryBanner() {
    if (typeof document === 'undefined') return;
    const summaryEl = document.getElementById('NotesSummaryText');
    const overduePill = document.getElementById('NotesOverduePill');
    const notesCountEl = document.getElementById('NotesTabCount');
    const remCountEl = document.getElementById('RemindersTabCount');
    const dirHintEl = document.getElementById('NotesDirHint');

    const notes = Array.isArray(state.notesListCache) ? state.notesListCache : [];
    const reminders = Array.isArray(state.remindersListCache) ? state.remindersListCache : [];
    const upcomingCount = reminders.filter((r) => r.status === 'pending').length;
    const overdueCount = reminders.filter((r) => r.status === 'overdue').length;

    const noteWord = notes.length === 1 ? 'note' : 'notes';
    const remWord = upcomingCount === 1 ? 'upcoming reminder' : 'upcoming reminders';
    if (summaryEl) {
        summaryEl.textContent = `Local-first workspace: ${notes.length} ${noteWord} · ${upcomingCount} ${remWord}`;
    }
    if (overduePill) {
        if (overdueCount > 0) {
            overduePill.textContent = `${overdueCount} overdue`;
            overduePill.style.display = 'inline-flex';
        } else {
            overduePill.style.display = 'none';
        }
    }
    if (notesCountEl) notesCountEl.textContent = String(notes.length);
    if (remCountEl) remCountEl.textContent = String(upcomingCount + overdueCount);
    if (dirHintEl) {
        dirHintEl.textContent = state.notesActiveTab === 'reminders'
            ? '~/.config/mise-browser/reminders/'
            : '~/.config/mise-browser/notes/';
    }
}

export function renderNotesFileList() {
    if (typeof document === 'undefined') return;
    const container = document.getElementById('NotesFileList');
    if (!container) return;

    const filtered = getFilteredNotes();
    if (filtered.length === 0) {
        const hasAny = (state.notesListCache || []).length > 0;
        container.innerHTML = `
            <div class="notes-empty-state">
                <i class="fa-regular fa-note-sticky"></i>
                <strong>${hasAny ? 'No matching notes' : 'No Markdown notes yet'}</strong>
                <span>${hasAny ? 'Try a different search filter.' : 'Click Create Note to start writing locally.'}</span>
            </div>
        `;
        return;
    }

    if (state.notesSelectionIdx >= filtered.length) {
        state.notesSelectionIdx = filtered.length - 1;
    }
    if (state.notesSelectionIdx < 0) {
        state.notesSelectionIdx = 0;
    }

    container.innerHTML = filtered.map((note, idx) => {
        const selectedClass = idx === state.notesSelectionIdx ? ' selected' : '';
        const previewHtml = note.preview ? `<div class="notes-row-preview">${escapeHtml(note.preview)}</div>` : '';
        const wordsLabel = `${note.wordCount || 0} word${note.wordCount === 1 ? '' : 's'}`;
        return `
            <div class="notes-list-row${selectedClass}" role="option" aria-selected="${idx === state.notesSelectionIdx}" data-index="${idx}" data-filename="${escapeHtml(note.filename)}">
                <div class="notes-row-main">
                    <div class="notes-row-title-line">
                        <i class="fa-regular fa-file-lines notes-row-icon"></i>
                        <span class="notes-row-title">${escapeHtml(note.title)}</span>
                        <span class="notes-row-ext">.md</span>
                    </div>
                    ${previewHtml}
                    <div class="notes-row-meta">
                        <span>${escapeHtml(wordsLabel)}</span>
                        <span>Updated ${escapeHtml(formatNoteDate(note.updatedAt))}</span>
                    </div>
                </div>
                <div class="notes-row-actions">
                    <button class="notes-row-btn" data-action="open" title="Open note"><i class="fa-regular fa-folder-open"></i> Open</button>
                    <button class="notes-row-btn" data-action="rename" title="Rename note"><i class="fa-solid fa-i-cursor"></i></button>
                    <button class="notes-row-btn" data-action="external" title="Open in External App"><i class="fa-solid fa-arrow-up-right-from-square"></i></button>
                    <button class="notes-row-btn danger" data-action="delete" title="Delete note"><i class="fa-regular fa-trash-can"></i></button>
                </div>
            </div>
        `;
    }).join('');

    container.querySelectorAll('.notes-list-row').forEach((row) => {
        row.addEventListener('click', (e) => {
            const idx = Number(row.getAttribute('data-index'));
            const note = filtered[idx];
            if (!note) return;
            const actionBtn = e.target.closest('button[data-action]');
            if (actionBtn) {
                e.stopPropagation();
                const action = actionBtn.getAttribute('data-action');
                if (action === 'open') openNoteFromManager(note.filename);
                if (action === 'rename') openNoteTitleModal('rename', note.title, note.filename);
                if (action === 'external') openNotesInExternalApp(note.filename);
                if (action === 'delete') openDeleteConfirmModal('note', note);
                return;
            }
            state.notesSelectionIdx = idx;
            renderNotesFileList();
        });

        row.addEventListener('dblclick', () => {
            const idx = Number(row.getAttribute('data-index'));
            const note = filtered[idx];
            if (note) openNoteFromManager(note.filename);
        });
    });
}

export function renderActiveNotesScreen() {
    if (typeof document === 'undefined') return;
    const managerView = document.getElementById('NotesManagerView');
    const editorView = document.getElementById('NotesEditorView');
    const notesList = document.getElementById('NotesFileList');
    const remindersList = document.getElementById('RemindersFileList');
    const notesTabBtn = document.getElementById('NotesTabBtn');
    const remTabBtn = document.getElementById('RemindersTabBtn');
    const keyHint = document.getElementById('NotesKeyHint');

    updateSummaryBanner();

    if (state.notesViewMode === 'editor') {
        if (managerView) managerView.style.display = 'none';
        if (editorView) editorView.style.display = 'flex';
        if (keyHint) keyHint.textContent = 'Esc back to list · e to edit · Ctrl+S to save';
        renderNotesEditorView();
        return;
    }

    if (editorView) editorView.style.display = 'none';
    if (managerView) managerView.style.display = 'flex';
    if (keyHint) keyHint.textContent = 'Esc to close · / to search · n to create';

    const isReminders = state.notesActiveTab === 'reminders';
    if (notesTabBtn) {
        notesTabBtn.classList.toggle('active', !isReminders);
        notesTabBtn.setAttribute('aria-selected', String(!isReminders));
    }
    if (remTabBtn) {
        remTabBtn.classList.toggle('active', isReminders);
        remTabBtn.setAttribute('aria-selected', String(isReminders));
    }

    if (notesList) notesList.style.display = isReminders ? 'none' : 'flex';
    if (remindersList) remindersList.style.display = isReminders ? 'flex' : 'none';

    if (isReminders) {
        renderRemindersList({
            onSelect: () => renderActiveNotesScreen(),
            onEdit: (rem) => openEditReminderModal(rem),
            onMarkDone: async (rem) => {
                if (window.miseAPI?.markReminderDone) {
                    await window.miseAPI.markReminderDone(rem.id);
                    await refreshNotesAndRemindersData();
                }
            },
            onDelete: (rem) => openDeleteConfirmModal('reminder', rem)
        });
    } else {
        renderNotesFileList();
    }
}

// Backwards-compatible wrapper used by existing callers and tests
export function renderNotesView() {
    if (state.notesViewMode === 'editor') {
        renderNotesEditorView();
    } else {
        renderActiveNotesScreen();
    }
}

export async function refreshNotesAndRemindersData() {
    if (typeof window === 'undefined' || !window.miseAPI) return;
    try {
        const [notesRes, remRes] = await Promise.all([
            typeof window.miseAPI.listNotes === 'function' ? window.miseAPI.listNotes() : Promise.resolve(null),
            typeof window.miseAPI.listReminders === 'function' ? window.miseAPI.listReminders() : Promise.resolve(null)
        ]);
        if (notesRes && notesRes.success && Array.isArray(notesRes.notes)) {
            state.notesListCache = notesRes.notes;
        }
        if (remRes && remRes.success && Array.isArray(remRes.reminders)) {
            state.remindersListCache = remRes.reminders;
        }
    } catch (err) {
        console.error('Failed to refresh notes and reminders:', err);
    }
    if (state.notesActive) {
        if (state.notesViewMode === 'editor') {
            updateSummaryBanner();
        } else {
            renderActiveNotesScreen();
        }
    }
}

export function switchNotesTab(tab) {
    state.notesActiveTab = tab === 'reminders' ? 'reminders' : 'notes';
    state.notesViewMode = 'manager';
    renderActiveNotesScreen();
    if (typeof document !== 'undefined') {
        const listEl = document.getElementById(state.notesActiveTab === 'reminders' ? 'RemindersFileList' : 'NotesFileList');
        if (listEl) listEl.focus();
    }
}

export async function openNoteFromManager(filename) {
    if (!filename) return;
    if (window.miseAPI?.readNoteFile) {
        const res = await window.miseAPI.readNoteFile(filename);
        if (!res || !res.success) {
            notifyStatus(res?.error || 'Could not open note', 2500);
            return;
        }
        openExistingNoteEditor(res.filename, res.content);
        renderActiveNotesScreen();
        return;
    }
    openExistingNoteEditor(filename, '');
    renderActiveNotesScreen();
}

export function returnToNotesManager() {
    clearNoteAutosave();
    if (state.activeNoteFilename) {
        saveActiveNote({ promptIfUntitled: false });
    }
    state.notesViewMode = 'manager';
    state.isEditingNotes = false;
    refreshNotesAndRemindersData();
    if (typeof document !== 'undefined') {
        const listEl = document.getElementById(state.notesActiveTab === 'reminders' ? 'RemindersFileList' : 'NotesFileList');
        if (listEl) setTimeout(() => listEl.focus(), 20);
    }
}

export function openDeleteConfirmModal(kind, target) {
    if (typeof document === 'undefined' || !target) return;
    const modal = document.getElementById('NotesDeleteModal');
    const msgEl = document.getElementById('NotesDeleteMessage');
    const cancelBtn = document.getElementById('NotesDeleteCancelBtn');
    if (!modal || !msgEl) return;

    pendingDeleteTarget = { kind, target };
    state.notesSubModal = 'delete';
    const label = kind === 'reminder' ? target.title : target.filename;
    msgEl.textContent = `Delete "${label}" permanently from your local drive?`;
    modal.style.display = 'flex';
    if (cancelBtn) setTimeout(() => cancelBtn.focus(), 20);
}

export function closeDeleteConfirmModal() {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('NotesDeleteModal');
    if (modal) modal.style.display = 'none';
    if (state.notesSubModal === 'delete') {
        state.notesSubModal = null;
    }
    pendingDeleteTarget = null;
}

export async function confirmDeleteModal() {
    if (!pendingDeleteTarget) return;
    const { kind, target } = pendingDeleteTarget;
    closeDeleteConfirmModal();

    if (kind === 'reminder' && window.miseAPI?.deleteReminder) {
        await window.miseAPI.deleteReminder(target.id);
    } else if (kind === 'note' && window.miseAPI?.deleteNoteFile) {
        await window.miseAPI.deleteNoteFile(target.filename);
        if (state.activeNoteFilename === target.filename) {
            state.activeNoteFilename = null;
            state.notesViewMode = 'manager';
        }
    }
    await refreshNotesAndRemindersData();
}

export function toggleExpandNotesOverlay() {
    if (typeof document === 'undefined') {
        state.isNotesExpanded = !state.isNotesExpanded;
        return;
    }
    const content = document.getElementById('NotesContent');
    const expandBtn = document.getElementById('ToggleExpandNotesBtn');
    if (!content) return;

    state.isNotesExpanded = !state.isNotesExpanded;
    content.classList.toggle('notes-expanded', state.isNotesExpanded);

    if (expandBtn) {
        expandBtn.innerHTML = state.isNotesExpanded
            ? '<i class="fa-solid fa-compress"></i>'
            : '<i class="fa-solid fa-expand"></i>';
        expandBtn.title = state.isNotesExpanded ? 'Restore Normal Size' : 'Expand / Fullscreen';
    }
}

export async function openNotesInExternalApp(filename = null) {
    if (typeof window === 'undefined' || !window.miseAPI) return;
    const targetFilename = filename || (state.notesViewMode === 'editor' ? state.activeNoteFilename : null);
    if (state.notesViewMode === 'editor' && state.activeNoteFilename) {
        await saveActiveNote({ promptIfUntitled: false });
    }

    let res;
    if (typeof window.miseAPI.openNoteFileExternal === 'function') {
        res = await window.miseAPI.openNoteFileExternal(targetFilename || 'Quick Notes.md');
    } else if (typeof window.miseAPI.openNotesInExternalApp === 'function') {
        res = await window.miseAPI.openNotesInExternalApp();
    }

    if (res && res.success) {
        const appName = res.app === 'system-default' ? 'default Markdown editor' : res.app;
        notifyStatus(`Opened ${res.filename || 'Quick Notes'} in ${appName}`, 3000);
    } else {
        notifyStatus(`Failed to open notes in external app: ${res?.error || 'Unknown error'}`, 3000);
    }
}

// Export article clipping as a new standalone Markdown file in notes/
export async function exportArticleToNotes(articleData) {
    if (!articleData) return;
    const rawMarkdown = formatArticleToMarkdown(articleData);
    const cleanMarkdown = `${rawMarkdown.replace(/^\s*\*{3,}\s*/, '').trim()}\n`;
    const title = (articleData.title || 'Untitled Article').trim() || 'Untitled Article';
    const shortTitle = title.length > 35 ? `${title.slice(0, 32)}...` : title;

    if (window.miseAPI && typeof window.miseAPI.createUniqueNoteFile === 'function') {
        const res = await window.miseAPI.createUniqueNoteFile({
            title,
            content: cleanMarkdown
        });
        if (state.notesActive) {
            refreshNotesAndRemindersData();
        }
        if (res && res.success) {
            notifyStatus(`Exported "${shortTitle}" to notes/${res.filename}`, 3500);
        } else {
            notifyStatus(`Failed to export article: ${res?.error || 'Unknown error'}`, 3500);
        }
        return res;
    }

    if (window.miseAPI && typeof window.miseAPI.saveNotes === 'function') {
        const current = typeof window.miseAPI.readNotes === 'function' ? ((await window.miseAPI.readNotes()) || '') : '';
        const newContent = current.trim() ? `${current.trim()}${rawMarkdown}` : cleanMarkdown.trim();
        await window.miseAPI.saveNotes(newContent);
    }

    if (state.notesActive) {
        refreshNotesAndRemindersData();
    }

    notifyStatus(`Exported "${shortTitle}" to notes`, 3500);
}

// Export clipping to standalone file in external note-taking tool
export async function exportArticleToExternalApp(articleData) {
    if (!articleData) return;
    const markdownSnippet = formatArticleToMarkdown(articleData);
    if (window.miseAPI && typeof window.miseAPI.exportArticleToExternal === 'function') {
        const res = await window.miseAPI.exportArticleToExternal({
            title: articleData.title || 'Article',
            markdown: markdownSnippet.trim()
        });
        const appName = res && res.app === 'system-default' ? 'default Markdown editor' : res?.app || 'external editor';
        notifyStatus(`Exported clipping to ${appName}`, 3500);
    }
}

const SELECTION_EXTRACT_SCRIPT = `(function() {
    var selected = '';
    var reader = document.getElementById('mise-reader-overlay');
    if (reader && reader.shadowRoot && typeof reader.shadowRoot.getSelection === 'function') {
        selected = (reader.shadowRoot.getSelection().toString() || '').trim();
    }
    if (!selected && window.getSelection) {
        selected = (window.getSelection().toString() || '').trim();
    }
    if (!selected) {
        var el = document.activeElement;
        if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') && typeof el.selectionStart === 'number' && el.selectionEnd > el.selectionStart) {
            selected = (el.value || '').slice(el.selectionStart, el.selectionEnd).trim();
        }
    }
    return {
        text: selected,
        title: document.title || 'Web clipping',
        url: window.location.href || ''
    };
})()`;

async function captureActiveWebviewSelection() {
    const activeWv = typeof getActiveWebview === 'function' ? getActiveWebview() : null;
    if (!activeWv || typeof activeWv.executeJavaScript !== 'function') {
        return null;
    }
    try {
        const data = await activeWv.executeJavaScript(SELECTION_EXTRACT_SCRIPT, false);
        if (data && typeof data.text === 'string' && data.text.trim()) {
            return data;
        }
    } catch (_) {}
    return null;
}

// Open Notes overlay with a new unsaved note containing the selected text
export async function appendSelectionToNotes(selectionData) {
    try {
        let resolved = selectionData;
        if (!resolved || typeof resolved.text !== 'string' || !resolved.text.trim()) {
            resolved = await captureActiveWebviewSelection();
        }
        if (!resolved || typeof resolved.text !== 'string' || !resolved.text.trim()) {
            if (typeof showNotificationToast === 'function') {
                showNotificationToast('Select text on the page first to save to a new note', 'fa-regular fa-note-sticky');
            }
            notifyStatus('No text selected on page', 2500);
            return false;
        }

        const formatted = formatSelectionToMarkdown(resolved).replace(/^\s*\*{3,}\s*/, '').trim();
        if (!formatted) return false;

        const overlay = await ensureOverlayMountedAsync();
        if (!overlay) return false;

        if (!state.notesActive) {
            state.notesActive = true;
            showNotesOverlayInternal();
            overlay.style.display = 'flex';
        }

        closeNoteTitleModal();
        closeReminderModal();
        closeDeleteConfirmModal();

        openNewNoteEditor(formatted);
        renderActiveNotesScreen();
        refreshNotesAndRemindersData();

        notifyStatus('Opened selected text in a new note (Ctrl+S to save)', 3000);
        return true;
    } catch (err) {
        console.error('Failed to open selected text in new note:', err);
        return false;
    }
}

function getFocusableElementsInActiveLayer() {
    if (typeof document === 'undefined') return [];
    if (state.notesSubModal === 'note-title') {
        return ['NoteTitleInput', 'NoteTitleCancelBtn', 'NoteTitleConfirmBtn']
            .map((id) => document.getElementById(id))
            .filter(Boolean);
    }
    if (state.notesSubModal === 'reminder') {
        return ['ReminderNameInput', 'ReminderMessageInput', 'ReminderDateTimeInput', 'ReminderCancelBtn', 'ReminderSaveBtn']
            .map((id) => document.getElementById(id))
            .filter(Boolean);
    }
    if (state.notesSubModal === 'delete') {
        return ['NotesDeleteCancelBtn', 'NotesDeleteConfirmBtn']
            .map((id) => document.getElementById(id))
            .filter(Boolean);
    }

    if (state.notesViewMode === 'editor') {
        const contentEl = state.isEditingNotes
            ? document.getElementById('NotesTextArea')
            : document.getElementById('NotesMarkdownView');
        const links = (!state.isEditingNotes && contentEl)
            ? Array.from(contentEl.querySelectorAll('a'))
            : [];
        const ids = [
            'BackToNotesListBtn',
            'ToggleEditNotesBtn',
            'SaveNoteBtn',
            state.activeNoteFilename ? 'RenameActiveNoteBtn' : null,
            state.activeNoteFilename ? 'OpenExternalNotesBtn' : null,
            state.activeNoteFilename ? 'DeleteActiveNoteBtn' : null,
            'ToggleExpandNotesBtn',
            'CloseNotesBtn'
        ].filter(Boolean);
        return [contentEl, ...links, ...ids.map((id) => document.getElementById(id))].filter(Boolean);
    }

    const listEl = document.getElementById(state.notesActiveTab === 'reminders' ? 'RemindersFileList' : 'NotesFileList');
    const managerIds = [
        'NotesTabBtn',
        'RemindersTabBtn',
        'NotesSearchInput',
        'CreateNoteBtn',
        'CreateReminderBtn',
        'OpenNotesFolderBtn',
        'ToggleExpandNotesBtn',
        'CloseNotesBtn'
    ];
    return [listEl, ...managerIds.map((id) => document.getElementById(id))].filter(Boolean);
}

function handleManagerKeyDown(e) {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const isInputFocused = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
    const isButtonFocused = activeEl && activeEl.tagName === 'BUTTON';

    if (isInputFocused) {
        if (e.key === 'ArrowDown' || e.key === 'Enter') {
            e.preventDefault();
            const listEl = document.getElementById(state.notesActiveTab === 'reminders' ? 'RemindersFileList' : 'NotesFileList');
            if (listEl) listEl.focus();
        }
        return;
    }

    if (e.key === '/') {
        e.preventDefault();
        document.getElementById('NotesSearchInput')?.focus();
        return;
    }
    if (e.key === '1') {
        e.preventDefault();
        switchNotesTab('notes');
        return;
    }
    if (e.key === '2') {
        e.preventDefault();
        switchNotesTab('reminders');
        return;
    }
    if (e.key === 'f' && !isButtonFocused) {
        e.preventDefault();
        toggleExpandNotesOverlay();
        return;
    }
    if (e.key === 'n' && !isButtonFocused) {
        e.preventDefault();
        if (state.notesActiveTab === 'reminders') {
            openCreateReminderModal();
        } else {
            openNewNoteEditor();
            renderActiveNotesScreen();
        }
        return;
    }

    const isReminders = state.notesActiveTab === 'reminders';
    const items = isReminders ? getFilteredReminders() : getFilteredNotes();
    if (items.length === 0) return;

    const currentIdx = isReminders ? state.remindersSelectionIdx : state.notesSelectionIdx;
    if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = (currentIdx + 1) % items.length;
        if (isReminders) state.remindersSelectionIdx = nextIdx;
        else state.notesSelectionIdx = nextIdx;
        renderActiveNotesScreen();
        return;
    }
    if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx = (currentIdx - 1 + items.length) % items.length;
        if (isReminders) state.remindersSelectionIdx = prevIdx;
        else state.notesSelectionIdx = prevIdx;
        renderActiveNotesScreen();
        return;
    }
    if (e.key === 'Enter' && !isButtonFocused) {
        e.preventDefault();
        const item = items[currentIdx];
        if (!item) return;
        if (isReminders) openEditReminderModal(item);
        else openNoteFromManager(item.filename);
        return;
    }
    if (e.key === 'r' && !isReminders && !isButtonFocused) {
        e.preventDefault();
        const note = items[currentIdx];
        if (note) openNoteTitleModal('rename', note.title, note.filename);
        return;
    }
    if ((e.key === 'x' || e.key === 'Delete') && !isButtonFocused) {
        e.preventDefault();
        const item = items[currentIdx];
        if (item) openDeleteConfirmModal(isReminders ? 'reminder' : 'note', item);
    }
}

function handleEditorKeyDown(e) {
    if (!state.isEditingNotes) {
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        const isInteractiveControl = activeEl && (
            activeEl.tagName === 'BUTTON' ||
            activeEl.tagName === 'A' ||
            activeEl.id === 'CloseNotesBtn'
        );

        if (!isInteractiveControl && (e.key === 'e' || e.key === 'i' || e.key === 'Enter')) {
            e.preventDefault();
            e.stopPropagation();
            state.isEditingNotes = true;
            renderNotesEditorView();
            return;
        }
        if (e.key === 'f' && !isInteractiveControl) {
            e.preventDefault();
            e.stopPropagation();
            toggleExpandNotesOverlay();
            return;
        }

        const mdView = typeof document !== 'undefined' ? document.getElementById('NotesMarkdownView') : null;
        if (mdView) {
            if (e.key === 'j' || e.key === 'ArrowDown') {
                e.preventDefault();
                mdView.scrollBy({ top: 60, behavior: 'smooth' });
            } else if (e.key === 'k' || e.key === 'ArrowUp') {
                e.preventDefault();
                mdView.scrollBy({ top: -60, behavior: 'smooth' });
            } else if (e.key === 'PageDown' || e.key === ' ') {
                e.preventDefault();
                mdView.scrollBy({ top: 320, behavior: 'smooth' });
            } else if (e.key === 'PageUp') {
                e.preventDefault();
                mdView.scrollBy({ top: -320, behavior: 'smooth' });
            } else if (e.key === 'Home') {
                e.preventDefault();
                mdView.scrollTo({ top: 0, behavior: 'smooth' });
            } else if (e.key === 'End') {
                e.preventDefault();
                mdView.scrollTo({ top: mdView.scrollHeight, behavior: 'smooth' });
            }
        }
        return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        e.stopPropagation();
        state.isEditingNotes = false;
        renderNotesEditorView();
        return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        saveActiveNote({ promptIfUntitled: true, onSaved: () => refreshNotesAndRemindersData() });
    }
}

export function handleNotesGlobalKeyDown(e) {
    if (!state.notesActive) return;

    if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

        if (state.notesSubModal === 'note-title') {
            closeNoteTitleModal();
            return;
        }
        if (state.notesSubModal === 'reminder') {
            closeReminderModal();
            return;
        }
        if (state.notesSubModal === 'delete') {
            closeDeleteConfirmModal();
            return;
        }
        if (state.notesViewMode === 'editor') {
            returnToNotesManager();
            return;
        }
        toggleNotesOverlay();
        return;
    }

    if (e.key === 'Tab' && typeof document !== 'undefined') {
        const focusable = getFocusableElementsInActiveLayer();
        if (focusable.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            const currentIdx = focusable.indexOf(document.activeElement);
            if (e.shiftKey) {
                const prevIdx = (currentIdx <= 0) ? focusable.length - 1 : currentIdx - 1;
                focusable[prevIdx].focus();
            } else {
                const nextIdx = (currentIdx === -1 || currentIdx >= focusable.length - 1) ? 0 : currentIdx + 1;
                focusable[nextIdx].focus();
            }
        }
        return;
    }

    if (state.notesSubModal) {
        if (e.key === 'Enter' && e.target && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') {
            if (state.notesSubModal === 'note-title') {
                e.preventDefault();
                submitNoteTitleModal(() => {
                    renderNotesEditorView();
                    refreshNotesAndRemindersData();
                });
            } else if (state.notesSubModal === 'reminder') {
                e.preventDefault();
                submitReminderModal(() => refreshNotesAndRemindersData());
            }
        }
        return;
    }

    if (state.notesViewMode === 'editor') {
        handleEditorKeyDown(e);
    } else {
        handleManagerKeyDown(e);
    }
}

function ensureOverlayMountedAndReady() {
    if (typeof document === 'undefined') return null;
    let overlay = document.getElementById('NotesOverlay');
    if (!overlay && typeof mountOverlaySync === 'function') {
        overlay = mountOverlaySync('NotesOverlay', 'notes', 'body');
        if (overlay) setupNotesListeners();
    }
    return overlay;
}

async function ensureOverlayMountedAsync() {
    let overlay = ensureOverlayMountedAndReady();
    if (!overlay && typeof ensureOverlayMounted === 'function') {
        overlay = await ensureOverlayMounted('NotesOverlay', 'notes', 'body', setupNotesListeners);
    }
    return overlay;
}

function showNotesOverlayInternal() {
    if (state.paletteActive && typeof window.toggleCommandPaletteView === 'function') {
        window.toggleCommandPaletteView();
    }
    if (state.helpActive && typeof window.toggleHelpMenuWindow === 'function') {
        window.toggleHelpMenuWindow();
    }
    if (state.dashboardActive && typeof window.toggleDashboardView === 'function') {
        window.toggleDashboardView();
    }
    if (state.historyActive && typeof window.toggleHistoryOverlay === 'function') {
        window.toggleHistoryOverlay();
    }
    if (state.bookmarksActive && typeof window.toggleBookmarksOverlay === 'function') {
        window.toggleBookmarksOverlay();
    }

    const container = document.getElementById('webview-container');
    if (container) {
        container.querySelectorAll('webview').forEach((wv) => { wv.style.display = 'none'; });
    }
}

export function toggleNotesOverlay() {
    if (typeof document === 'undefined') {
        state.notesActive = !state.notesActive;
        return;
    }
    const overlay = ensureOverlayMountedAndReady();
    if (!overlay) {
        ensureOverlayMountedAsync().then((mounted) => {
            if (mounted && !state.notesActive) toggleNotesOverlay();
        }).catch(() => {});
        return;
    }

    state.notesActive = !state.notesActive;

    if (state.notesActive) {
        showNotesOverlayInternal();
        state.notesViewMode = 'manager';
        state.notesSubModal = null;
        overlay.style.display = 'flex';
        renderActiveNotesScreen();

        const listEl = document.getElementById(state.notesActiveTab === 'reminders' ? 'RemindersFileList' : 'NotesFileList');
        if (listEl) listEl.focus();

        refreshNotesAndRemindersData();
    } else {
        clearNoteAutosave();
        if (state.notesViewMode === 'editor' && state.activeNoteFilename) {
            saveActiveNote({ promptIfUntitled: false });
        }
        closeNoteTitleModal();
        closeReminderModal();
        closeDeleteConfirmModal();
        overlay.style.display = 'none';

        if (!state.dashboardActive && !state.bookmarksActive && !state.historyActive && !state.paletteActive) {
            const activeListItem = document.querySelector('#TabList li.selected');
            const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : 0;
            if (typeof switchTabFocus === 'function') {
                switchTabFocus(currentIdx);
            } else {
                focusActiveWebview();
            }
        }
    }
}

export function openNotesOverlayToTab(tab = 'notes') {
    state.notesActiveTab = tab === 'reminders' ? 'reminders' : 'notes';
    state.notesViewMode = 'manager';
    if (!state.notesActive) {
        toggleNotesOverlay();
    } else {
        renderActiveNotesScreen();
        refreshNotesAndRemindersData();
    }
}

export function openCreateNoteFromOutside() {
    if (!state.notesActive) {
        toggleNotesOverlay();
    }
    openNewNoteEditor();
    renderActiveNotesScreen();
}

export function openCreateReminderFromOutside() {
    state.notesActiveTab = 'reminders';
    if (!state.notesActive) {
        toggleNotesOverlay();
    } else {
        renderActiveNotesScreen();
    }
    openCreateReminderModal();
}

export function setupNotesListeners() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const overlay = document.getElementById('NotesOverlay');
    const textarea = document.getElementById('NotesTextArea');
    const mdView = document.getElementById('NotesMarkdownView');

    if (!globalKeyListenerRegistered) {
        window.addEventListener('keydown', handleNotesGlobalKeyDown, true);
        globalKeyListenerRegistered = true;
    }

    if (overlay) {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) toggleNotesOverlay();
        });
    }

    document.getElementById('CloseNotesBtn')?.addEventListener('click', toggleNotesOverlay);
    document.getElementById('ToggleExpandNotesBtn')?.addEventListener('click', toggleExpandNotesOverlay);
    document.getElementById('OpenNotesFolderBtn')?.addEventListener('click', () => {
        window.miseAPI?.openNotesFolderExternal?.();
    });

    document.getElementById('NotesOverduePill')?.addEventListener('click', () => {
        switchNotesTab('reminders');
    });

    document.getElementById('NotesTabBtn')?.addEventListener('click', () => switchNotesTab('notes'));
    document.getElementById('RemindersTabBtn')?.addEventListener('click', () => switchNotesTab('reminders'));

    document.getElementById('NotesSearchInput')?.addEventListener('input', (e) => {
        state.notesSearchQuery = e.target.value || '';
        state.notesSelectionIdx = 0;
        state.remindersSelectionIdx = 0;
        renderActiveNotesScreen();
    });

    document.getElementById('CreateNoteBtn')?.addEventListener('click', () => {
        openNewNoteEditor();
        renderActiveNotesScreen();
    });

    document.getElementById('CreateReminderBtn')?.addEventListener('click', () => {
        state.notesActiveTab = 'reminders';
        renderActiveNotesScreen();
        openCreateReminderModal();
    });

    document.getElementById('BackToNotesListBtn')?.addEventListener('click', returnToNotesManager);
    document.getElementById('ToggleEditNotesBtn')?.addEventListener('click', () => {
        state.isEditingNotes = !state.isEditingNotes;
        renderNotesEditorView();
    });
    document.getElementById('SaveNoteBtn')?.addEventListener('click', () => {
        saveActiveNote({ promptIfUntitled: true, onSaved: () => refreshNotesAndRemindersData() });
    });
    document.getElementById('RenameActiveNoteBtn')?.addEventListener('click', () => {
        if (state.activeNoteFilename) {
            openNoteTitleModal('rename', state.activeNoteFilename, state.activeNoteFilename);
        }
    });
    document.getElementById('OpenExternalNotesBtn')?.addEventListener('click', () => openNotesInExternalApp());
    document.getElementById('DeleteActiveNoteBtn')?.addEventListener('click', () => {
        if (state.activeNoteFilename) {
            openDeleteConfirmModal('note', { filename: state.activeNoteFilename });
        }
    });

    document.getElementById('NoteTitleCancelBtn')?.addEventListener('click', closeNoteTitleModal);
    document.getElementById('NoteTitleConfirmBtn')?.addEventListener('click', () => {
        submitNoteTitleModal(() => {
            renderNotesEditorView();
            refreshNotesAndRemindersData();
        });
    });

    document.getElementById('ReminderCancelBtn')?.addEventListener('click', closeReminderModal);
    document.getElementById('ReminderSaveBtn')?.addEventListener('click', () => {
        submitReminderModal(() => refreshNotesAndRemindersData());
    });

    document.getElementById('NotesDeleteCancelBtn')?.addEventListener('click', closeDeleteConfirmModal);
    document.getElementById('NotesDeleteConfirmBtn')?.addEventListener('click', confirmDeleteModal);

    if (mdView) {
        mdView.addEventListener('click', (e) => {
            const link = e.target.closest('a');
            if (link && link.href) {
                e.preventDefault();
                if (isSafeTabUrl(link.href)) {
                    spawnTabWithUrl(link.href);
                    toggleNotesOverlay();
                }
            } else {
                mdView.focus();
            }
        });
    }

    if (textarea) {
        textarea.addEventListener('input', (e) => {
            updateWordCountBadge(e.target.value);
            scheduleNoteAutosave(() => refreshNotesAndRemindersData());
        });
    }
}
