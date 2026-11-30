// tests/notes-keyboard-navigation.test.js
// Verification for Notes and Reminders overlay keyboard navigation, focus trap, and layered Escape

const assert = require('assert');

console.log('Running Mise Notes and Reminders keyboard navigation regression tests...');

class MockElement {
    constructor(id = '', tagName = 'div') {
        this.id = id;
        this.tagName = tagName.toUpperCase();
        this.style = {};
        this.classList = {
            classes: new Set(),
            add: (c) => this.classList.classes.add(c),
            remove: (c) => this.classList.classes.delete(c),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (this.classList.classes.has(c)) this.classList.classes.delete(c);
                    else this.classList.classes.add(c);
                } else if (force) {
                    this.classList.classes.add(c);
                } else {
                    this.classList.classes.delete(c);
                }
            },
            contains: (c) => this.classList.classes.has(c)
        };
        this.children = [];
        this.innerHTML = '';
        this.textContent = '';
        this.value = '';
        this._listeners = {};
        this.scrolledBy = [];
    }
    addEventListener(event, fn) {
        if (!this._listeners[event]) this._listeners[event] = [];
        this._listeners[event].push(fn);
    }
    removeEventListener(event, fn) {
        if (!this._listeners[event]) return;
        this._listeners[event] = this._listeners[event].filter((cb) => cb !== fn);
    }
    focus() {
        global.document.activeElement = this;
    }
    contains() { return false; }
    scrollBy(options) { this.scrolledBy.push(options); }
    setSelectionRange() {}
    select() {}
    scrollTo() {}
    setAttribute() {}
    getAttribute() { return null; }
    appendChild(child) { this.children.push(child); }
    querySelectorAll(selector) {
        if (selector === 'webview') return this.children;
        if (selector === 'a') return this.children.filter((c) => c.tagName === 'A');
        return [];
    }
    querySelector() { return null; }
}

const notesOverlay = new MockElement('NotesOverlay');
const notesManagerView = new MockElement('NotesManagerView');
const notesEditorView = new MockElement('NotesEditorView');
const notesFileList = new MockElement('NotesFileList');
const remindersFileList = new MockElement('RemindersFileList');
const notesTabBtn = new MockElement('NotesTabBtn', 'button');
const remindersTabBtn = new MockElement('RemindersTabBtn', 'button');
const notesSearchInput = new MockElement('NotesSearchInput', 'input');
const createNoteBtn = new MockElement('CreateNoteBtn', 'button');
const createReminderBtn = new MockElement('CreateReminderBtn', 'button');
const openNotesFolderBtn = new MockElement('OpenNotesFolderBtn', 'button');
const toggleExpandNotesBtn = new MockElement('ToggleExpandNotesBtn', 'button');
const closeNotesBtn = new MockElement('CloseNotesBtn', 'button');

const backToNotesListBtn = new MockElement('BackToNotesListBtn', 'button');
const toggleEditNotesBtn = new MockElement('ToggleEditNotesBtn', 'button');
const saveNoteBtn = new MockElement('SaveNoteBtn', 'button');
const renameActiveNoteBtn = new MockElement('RenameActiveNoteBtn', 'button');
const openExternalNotesBtn = new MockElement('OpenExternalNotesBtn', 'button');
const deleteActiveNoteBtn = new MockElement('DeleteActiveNoteBtn', 'button');
const notesTextArea = new MockElement('NotesTextArea', 'textarea');
const notesMarkdownView = new MockElement('NotesMarkdownView');

const noteTitleModal = new MockElement('NoteTitleModal');
const noteTitleInput = new MockElement('NoteTitleInput', 'input');
const reminderModal = new MockElement('ReminderModal');
const notesDeleteModal = new MockElement('NotesDeleteModal');

const webviewContainer = new MockElement('webview-container');
const webview1 = new MockElement('wv1', 'webview');
const webview2 = new MockElement('wv2', 'webview');
webviewContainer.children = [webview1, webview2];

const elements = {
    NotesOverlay: notesOverlay,
    NotesContent: new MockElement('NotesContent'),
    NotesSummaryText: new MockElement('NotesSummaryText', 'span'),
    NotesOverduePill: new MockElement('NotesOverduePill', 'span'),
    NotesTabCount: new MockElement('NotesTabCount', 'span'),
    RemindersTabCount: new MockElement('RemindersTabCount', 'span'),
    NotesDirHint: new MockElement('NotesDirHint', 'span'),
    NotesKeyHint: new MockElement('NotesKeyHint', 'span'),
    NotesManagerView: notesManagerView,
    NotesEditorView: notesEditorView,
    NotesFileList: notesFileList,
    RemindersFileList: remindersFileList,
    NotesTabBtn: notesTabBtn,
    RemindersTabBtn: remindersTabBtn,
    NotesSearchInput: notesSearchInput,
    CreateNoteBtn: createNoteBtn,
    CreateReminderBtn: createReminderBtn,
    OpenNotesFolderBtn: openNotesFolderBtn,
    ToggleExpandNotesBtn: toggleExpandNotesBtn,
    CloseNotesBtn: closeNotesBtn,
    BackToNotesListBtn: backToNotesListBtn,
    ActiveNoteTitleLabel: new MockElement('ActiveNoteTitleLabel', 'span'),
    NotesWordCount: new MockElement('NotesWordCount', 'span'),
    ToggleEditNotesBtn: toggleEditNotesBtn,
    SaveNoteBtn: saveNoteBtn,
    RenameActiveNoteBtn: renameActiveNoteBtn,
    OpenExternalNotesBtn: openExternalNotesBtn,
    DeleteActiveNoteBtn: deleteActiveNoteBtn,
    NotesTextArea: notesTextArea,
    NotesMarkdownView: notesMarkdownView,
    NoteTitleModal: noteTitleModal,
    NoteTitleInput: noteTitleInput,
    ReminderModal: reminderModal,
    NotesDeleteModal: notesDeleteModal,
    'webview-container': webviewContainer,
    TabList: new MockElement('TabList'),
    Sidebar: new MockElement('Sidebar'),
    WideAddressBar: new MockElement('WideAddressBar')
};

global.document = {
    activeElement: null,
    createElement: (tag) => new MockElement('', tag),
    getElementById: (id) => elements[id] || null,
    querySelector: (sel) => {
        if (sel === '#TabList li.selected') return new MockElement('selected-tab', 'li');
        return null;
    },
    querySelectorAll: (sel) => {
        if (sel === '#TabList li') return [new MockElement('tab-0', 'li')];
        return [];
    }
};

global.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    miseAPI: {
        listNotes: async () => ({
            success: true,
            notes: [
                { filename: 'Quick Notes.md', title: 'Quick Notes', updatedAt: Date.now(), wordCount: 4, preview: 'Hello' },
                { filename: 'Meeting.md', title: 'Meeting', updatedAt: Date.now() - 1000, wordCount: 2, preview: 'Agenda' }
            ]
        }),
        readNoteFile: async (filename) => ({ success: true, filename, title: filename.replace(/\.md$/, ''), content: '# Note' }),
        saveNoteFile: async ({ filename }) => ({ success: true, filename: `${filename}.md`, title: filename }),
        listReminders: async () => ({
            success: true,
            reminders: [
                { id: 'rem1', title: 'Standup', message: 'Daily sync', triggerAt: new Date(Date.now() + 60000).toISOString(), status: 'pending' }
            ]
        }),
        saveNotes: async () => true,
        saveSession: () => {},
        getWebviewPreloadPath: () => '/fake/preload.js'
    }
};

const { state } = require('../modules/state.js');
const {
    toggleNotesOverlay,
    handleNotesGlobalKeyDown,
    switchNotesTab
} = require('../modules/overlays/notes.js');

(async () => {
    // 1. Verify webviews are hidden and overlay opens in manager view
    webview1.style.display = 'flex';
    webview2.style.display = 'flex';
    state.notesActive = false;
    state.notesActiveTab = 'notes';
    state.notesListCache = [
        { filename: 'Quick Notes.md', title: 'Quick Notes', updatedAt: Date.now(), wordCount: 4, preview: 'Hello' },
        { filename: 'Meeting.md', title: 'Meeting', updatedAt: Date.now() - 1000, wordCount: 2, preview: 'Agenda' }
    ];

    toggleNotesOverlay();

    assert.strictEqual(state.notesActive, true, 'notesActive must be true after toggle');
    assert.strictEqual(state.notesViewMode, 'manager', 'Overlay must open into file manager view');
    assert.strictEqual(notesOverlay.style.display, 'flex', 'NotesOverlay display must be flex immediately');
    assert.strictEqual(webview1.style.display, 'none', 'Underlying webview1 must be hidden');
    assert.strictEqual(webview2.style.display, 'none', 'Underlying webview2 must be hidden');
    assert.strictEqual(global.document.activeElement, notesFileList, 'Notes file list must be focused on open');
    console.log('✓ Webviews safely hidden and file manager focused on open');

    // 2. Verify manager Tab focus trap cycles cleanly
    global.document.activeElement = notesFileList;
    const tabEvt = { key: 'Tab', shiftKey: false, preventDefault: () => {}, stopPropagation: () => {} };
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, notesTabBtn);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, remindersTabBtn);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, notesSearchInput);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, createNoteBtn);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, createReminderBtn);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, openNotesFolderBtn);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, toggleExpandNotesBtn);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, closeNotesBtn);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, notesFileList, 'Tab must wrap back to file list');
    console.log('✓ Manager Tab focus trap cycles through all controls');

    // 3. Verify 1/2 tab switching and j/k row selection
    global.document.activeElement = notesFileList;
    handleNotesGlobalKeyDown({ key: '2', preventDefault: () => {}, stopPropagation: () => {} });
    assert.strictEqual(state.notesActiveTab, 'reminders', 'Pressing 2 must switch to Reminders tab');
    assert.strictEqual(global.document.activeElement, remindersFileList, 'Reminders list must receive focus');

    switchNotesTab('notes');
    assert.strictEqual(state.notesSelectionIdx, 0);
    handleNotesGlobalKeyDown({ key: 'j', preventDefault: () => {}, stopPropagation: () => {} });
    assert.strictEqual(state.notesSelectionIdx, 1, 'Pressing j must advance selection');
    handleNotesGlobalKeyDown({ key: 'k', preventDefault: () => {}, stopPropagation: () => {} });
    assert.strictEqual(state.notesSelectionIdx, 0, 'Pressing k must move selection up');
    console.log('✓ Tab switching (1/2) and row navigation (j/k) verified');

    // 4. Verify Enter opens selected note into editor view and editor Tab trap works
    handleNotesGlobalKeyDown({ key: 'Enter', preventDefault: () => {}, stopPropagation: () => {} });
    await new Promise((r) => setTimeout(r, 40));
    assert.strictEqual(state.notesViewMode, 'editor', 'Enter on selected note must open editor view');
    assert.strictEqual(state.activeNoteFilename, 'Quick Notes.md');
    assert.strictEqual(state.isEditingNotes, false, 'Existing note must open in preview mode');
    assert.strictEqual(global.document.activeElement, notesMarkdownView, 'Markdown view must focus in preview mode');

    global.document.activeElement = notesMarkdownView;
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, backToNotesListBtn);
    handleNotesGlobalKeyDown(tabEvt);
    assert.strictEqual(global.document.activeElement, toggleEditNotesBtn);
    console.log('✓ Enter opens note into editor and editor Tab trap cycles cleanly');

    // 5. Verify Enter on Markdown view switches to edit mode, while Enter on button does not
    global.document.activeElement = toggleExpandNotesBtn;
    let prevented = false;
    handleNotesGlobalKeyDown({ key: 'Enter', preventDefault: () => { prevented = true; }, stopPropagation: () => {} });
    assert.strictEqual(prevented, false);
    assert.strictEqual(state.isEditingNotes, false);

    global.document.activeElement = notesMarkdownView;
    handleNotesGlobalKeyDown({ key: 'Enter', preventDefault: () => {}, stopPropagation: () => {} });
    assert.strictEqual(state.isEditingNotes, true, 'Enter on Markdown view must enter edit mode');
    console.log('✓ Editor Enter key semantics verified');

    // 6. Verify layered Escape: submodal -> editor to manager -> close overlay
    state.notesSubModal = 'note-title';
    noteTitleModal.style.display = 'flex';
    const escEvent = { key: 'Escape', preventDefault: () => {}, stopPropagation: () => {}, stopImmediatePropagation: () => {} };

    handleNotesGlobalKeyDown(escEvent);
    assert.strictEqual(state.notesSubModal, null, 'First Escape must close submodal');
    assert.strictEqual(state.notesViewMode, 'editor', 'Editor view must remain open after closing submodal');

    handleNotesGlobalKeyDown(escEvent);
    assert.strictEqual(state.notesViewMode, 'manager', 'Second Escape must return from editor to manager list');
    assert.strictEqual(state.notesActive, true, 'Overlay must remain open when returning to manager list');

    handleNotesGlobalKeyDown(escEvent);
    assert.strictEqual(state.notesActive, false, 'Third Escape must close overlay');
    assert.strictEqual(notesOverlay.style.display, 'none');
    console.log('✓ Layered Escape dismissal verified');

    console.log('All Notes and Reminders keyboard navigation regression tests passed successfully!');
})();
