import { state } from '../state.js';
import { escapeHtml, isSafeTabUrl } from '../utils.js';
import { setTargetUrl } from '../statusBar.js';

function notifyStatus(msg, duration = 2500) {
    if (typeof window !== 'undefined' && typeof window.setTargetUrl === 'function') {
        window.setTargetUrl(msg, duration);
    } else if (typeof setTargetUrl === 'function') {
        setTargetUrl(msg, duration);
    }
}

let notesSaveTimeout = null;
let titleModalState = {
    mode: 'save',
    targetFilename: null,
    confirmOverwriteFor: null
};

// Lightweight inline markdown parser with strict web URL sanitisation
export function parseMarkdownToHtml(text) {
    if (!text) return '';

    let html = escapeHtml(text);

    // Block elements: headers and dividers
    html = html.replace(/^(\*{3,}|_{3,})$/gim, '<hr>');
    html = html.replace(/^### (.*$)/gim, '<h3>$1</h3>');
    html = html.replace(/^## (.*$)/gim, '<h2>$1</h2>');
    html = html.replace(/^# (.*$)/gim, '<h1>$1</h1>');

    // Inline styling
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
    html = html.replace(/`(.*?)`/g, '<code>$1</code>');

    // Blockquotes and lists
    html = html.replace(/^\&gt\; (.*$)/gim, '<blockquote>$1</blockquote>');
    html = html.replace(/^> (.*$)/gim, '<blockquote>$1</blockquote>');
    html = html.replace(/^\- (.*$)/gim, '<li>$1</li>');

    // Hyperlinks [label](url): strictly allow safe http and https schemes
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label, rawUrl) => {
        const trimmed = (rawUrl || '').trim();
        if (/^https?:\/\//i.test(trimmed) && isSafeTabUrl(trimmed)) {
            return `<a href="${trimmed}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        }
        return label;
    });

    html = html.replace(/\n/g, '<br>');
    html = html.replace(/<\/blockquote><br><blockquote>/g, '<br>');

    return html;
}

export function updateWordCountBadge(text) {
    if (typeof document === 'undefined') return;
    const badge = document.getElementById('NotesWordCount');
    if (!badge) return;
    const trimmed = (text || '').trim();
    if (!trimmed) {
        badge.textContent = '0 words';
        badge.title = '0 words, 0 characters';
        return;
    }
    const words = trimmed.split(/\s+/).filter(Boolean).length;
    const chars = trimmed.length;
    badge.textContent = `${words} word${words === 1 ? '' : 's'}`;
    badge.title = `${words} words, ${chars} characters`;
}

// Convert distilled article or web clipping into clean Markdown
export function formatArticleToMarkdown(articleData) {
    const title = (articleData.title || 'Untitled Article').trim();
    const url = (articleData.url || '').trim();
    const byline = (articleData.byline || '').trim();
    const site = (articleData.siteName || '').trim();
    const dateStr = new Date().toISOString().replace('T', ' ').slice(0, 16);

    const metaParts = [];
    if (site) metaParts.push(`*Source:* ${site}`);
    if (url) metaParts.push(`[Original Link](${url})`);
    metaParts.push(`*Captured:* ${dateStr}`);
    if (byline) metaParts.push(`*Author:* ${byline}`);

    let md = `\n\n***\n\n## [${title}](${url || '#'})\n`;
    if (metaParts.length > 0) {
        md += `${metaParts.join(' · ')}\n\n`;
    }

    if (articleData.excerpt) {
        md += `> ${articleData.excerpt.trim()}\n\n`;
    }

    if (articleData.textContent) {
        const paragraphs = articleData.textContent
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter((p) => p.length > 0);
        md += paragraphs.join('\n\n') + '\n';
    }

    return md;
}

// Convert highlighted snippet or quote into clean Markdown
export function formatSelectionToMarkdown(selectionData) {
    if (!selectionData || !selectionData.text) return '';
    const text = selectionData.text.trim();
    if (!text) return '';

    const title = (selectionData.title || 'Web clipping').trim();
    const url = (selectionData.url || '').trim();
    const dateStr = new Date().toISOString().replace('T', ' ').slice(0, 16);

    let md = `\n\n***\n\n`;
    if (url) {
        md += `### [${title}](${url})\n`;
    } else {
        md += `### ${title}\n`;
    }
    md += `*Captured: ${dateStr}*\n\n`;

    const quoteLines = text
        .split('\n')
        .map((line) => (line.trim() ? `> ${line.trim()}` : '>'))
        .join('\n');

    md += `${quoteLines}\n`;
    return md;
}

export function clearNoteAutosave() {
    clearTimeout(notesSaveTimeout);
    notesSaveTimeout = null;
}

export function renderNotesEditorView() {
    if (typeof document === 'undefined') return;
    const textarea = document.getElementById('NotesTextArea');
    const mdView = document.getElementById('NotesMarkdownView');
    const editBtn = document.getElementById('ToggleEditNotesBtn');
    const titleLabel = document.getElementById('ActiveNoteTitleLabel');
    const renameBtn = document.getElementById('RenameActiveNoteBtn');
    const deleteBtn = document.getElementById('DeleteActiveNoteBtn');
    const externalBtn = document.getElementById('OpenExternalNotesBtn');

    if (!textarea || !mdView) return;

    const isNamed = Boolean(state.activeNoteFilename);
    if (titleLabel) {
        titleLabel.textContent = isNamed ? state.activeNoteFilename : 'Untitled Note (.md)';
    }
    if (renameBtn) renameBtn.style.display = isNamed ? 'inline-flex' : 'none';
    if (deleteBtn) deleteBtn.style.display = isNamed ? 'inline-flex' : 'none';
    if (externalBtn) externalBtn.style.display = isNamed ? 'inline-flex' : 'none';

    updateWordCountBadge(textarea.value);

    if (state.isEditingNotes) {
        textarea.style.display = 'block';
        mdView.style.display = 'none';
        if (editBtn) editBtn.innerHTML = '<i class="fa-solid fa-eye"></i> Preview';
        setTimeout(() => {
            textarea.focus();
            const len = textarea.value.length;
            if (typeof textarea.setSelectionRange === 'function') {
                textarea.setSelectionRange(len, len);
            }
        }, 30);
    } else {
        mdView.innerHTML = parseMarkdownToHtml(textarea.value);
        textarea.style.display = 'none';
        mdView.style.display = 'block';
        if (editBtn) editBtn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Edit';
        setTimeout(() => {
            mdView.focus();
        }, 30);
    }
}

export function openNewNoteEditor(initialContent = '') {
    clearNoteAutosave();
    state.notesViewMode = 'editor';
    state.activeNoteFilename = null;
    state.isEditingNotes = true;
    const textarea = typeof document !== 'undefined' ? document.getElementById('NotesTextArea') : null;
    if (textarea) {
        textarea.value = typeof initialContent === 'string' ? initialContent : '';
    }
}

export function openExistingNoteEditor(filename, content) {
    clearNoteAutosave();
    state.notesViewMode = 'editor';
    state.activeNoteFilename = filename;
    state.isEditingNotes = false;
    const textarea = typeof document !== 'undefined' ? document.getElementById('NotesTextArea') : null;
    if (textarea) {
        textarea.value = typeof content === 'string' ? content : '';
    }
}

export function openNoteTitleModal(mode = 'save', initialTitle = '', targetFilename = null) {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('NoteTitleModal');
    const heading = document.getElementById('NoteTitleModalHeading');
    const input = document.getElementById('NoteTitleInput');
    const errEl = document.getElementById('NoteTitleError');
    const confirmBtn = document.getElementById('NoteTitleConfirmBtn');
    if (!modal || !input) return;

    titleModalState = {
        mode,
        targetFilename,
        confirmOverwriteFor: null
    };
    state.notesSubModal = 'note-title';

    if (heading) heading.textContent = mode === 'rename' ? 'Rename Note' : 'Save Note';
    if (confirmBtn) confirmBtn.textContent = mode === 'rename' ? 'Rename' : 'Save Note';

    const cleanInitial = String(initialTitle || '').replace(/\.md$/i, '');
    input.value = cleanInitial;
    if (errEl) {
        errEl.style.display = 'none';
        errEl.textContent = '';
    }
    modal.style.display = 'flex';
    setTimeout(() => {
        input.focus();
        if (typeof input.select === 'function') input.select();
    }, 20);
}

export function closeNoteTitleModal() {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('NoteTitleModal');
    if (modal) modal.style.display = 'none';
    if (state.notesSubModal === 'note-title') {
        state.notesSubModal = null;
    }
    titleModalState.confirmOverwriteFor = null;
}

export async function submitNoteTitleModal(onSaved) {
    if (typeof document === 'undefined') return false;
    const input = document.getElementById('NoteTitleInput');
    const errEl = document.getElementById('NoteTitleError');
    const textarea = document.getElementById('NotesTextArea');
    if (!input) return false;

    const rawTitle = input.value.trim();
    const showErr = (msg) => {
        if (errEl) {
            errEl.textContent = msg;
            errEl.style.display = 'block';
        }
    };

    if (!rawTitle) {
        showErr('Please enter a note name.');
        input.focus();
        return false;
    }

    if (titleModalState.mode === 'rename') {
        if (!window.miseAPI?.renameNoteFile) return false;
        const res = await window.miseAPI.renameNoteFile(titleModalState.targetFilename, rawTitle);
        if (!res || !res.success) {
            showErr(res?.error || 'Could not rename note.');
            input.focus();
            return false;
        }
        if (state.activeNoteFilename === titleModalState.targetFilename) {
            state.activeNoteFilename = res.filename;
        }
        closeNoteTitleModal();
        notifyStatus(`Renamed note to ${res.filename}`, 2500);
        if (typeof onSaved === 'function') await onSaved(res);
        return true;
    }

    const content = textarea ? textarea.value : '';
    const allowOverwrite = titleModalState.confirmOverwriteFor === rawTitle.toLowerCase();
    if (!window.miseAPI?.saveNoteFile) return false;

    const res = await window.miseAPI.saveNoteFile({
        filename: rawTitle,
        content,
        allowOverwrite
    });

    if (!res || !res.success) {
        if (res?.exists && !allowOverwrite) {
            titleModalState.confirmOverwriteFor = rawTitle.toLowerCase();
            showErr('A note with this name already exists. Click Save Note again to overwrite it.');
        } else {
            showErr(res?.error || 'Could not save note.');
        }
        input.focus();
        return false;
    }

    state.activeNoteFilename = res.filename;
    closeNoteTitleModal();
    notifyStatus(`Saved ${res.filename}`, 2500);
    if (typeof onSaved === 'function') await onSaved(res);
    return true;
}

export async function saveActiveNote({ promptIfUntitled = true, onSaved } = {}) {
    if (typeof document === 'undefined') return false;
    const textarea = document.getElementById('NotesTextArea');
    if (!textarea) return false;

    if (!state.activeNoteFilename) {
        if (promptIfUntitled) {
            openNoteTitleModal('save', '');
        }
        return false;
    }

    if (window.miseAPI?.saveNoteFile) {
        const res = await window.miseAPI.saveNoteFile({
            filename: state.activeNoteFilename,
            content: textarea.value,
            allowOverwrite: true
        });
        if (res && res.success) {
            notifyStatus(`Saved ${res.filename}`, 2000);
            if (typeof onSaved === 'function') await onSaved(res);
            return true;
        }
        notifyStatus(res?.error || 'Failed to save note', 2500);
        return false;
    }

    if (window.miseAPI?.saveNotes) {
        await window.miseAPI.saveNotes(textarea.value);
        return true;
    }
    return false;
}

export function scheduleNoteAutosave(onSaved) {
    clearNoteAutosave();
    if (!state.activeNoteFilename) return;
    notesSaveTimeout = setTimeout(() => {
        saveActiveNote({ promptIfUntitled: false, onSaved });
    }, 400);
}
