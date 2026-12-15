// tests/notes-and-reminders.test.js
// Comprehensive verification for Local-First Notes & Reminders storage, security, scheduler, and UI modules

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

console.log('Running Mise Local-First Notes & Reminders regression tests...');

const notesStore = require('../main/notesStore.js');
const remindersStore = require('../main/remindersStore.js');
const storage = require('../main/storage.js');
const ipcGuard = require('../main/ipcGuard.js');

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-notes-rem-'));

(async () => {
    try {
        // 1. Legacy notes.md migration into notes/Quick Notes.md
        {
            const legacyPath = path.join(testDir, 'notes.md');
            fs.writeFileSync(legacyPath, '# Legacy Scratchpad\nSaved before refactor.', 'utf8');

            const listed = notesStore.listNotes(testDir);
            assert.equal(listed.success, true);
            assert.equal(listed.notes.length, 1);
            assert.equal(listed.notes[0].filename, 'Quick Notes.md');
            assert.equal(listed.notes[0].title, 'Quick Notes');

            const readBack = notesStore.readNoteFile('Quick Notes.md', testDir);
            assert.equal(readBack.success, true);
            assert.equal(readBack.content, '# Legacy Scratchpad\nSaved before refactor.');
            assert.equal(fs.existsSync(legacyPath), true, 'Legacy notes.md must remain intact during migration');

            console.log('✓ Legacy notes.md automatically migrated into notes/Quick Notes.md');
        }

        // 2. Filename sanitisation & path containment guards
        {
            const unsafeInputs = [
                '',
                '   ',
                '.hidden',
                '.',
                '..',
                '../escape',
                'sub/note',
                'sub\\note',
                'bad\x00name',
                'bidi\u202ename',
                'CON',
                'NUL',
                'bad:colon',
                'x'.repeat(121)
            ];
            for (const bad of unsafeInputs) {
                const check = notesStore.sanitiseNoteFilename(bad);
                assert.equal(check.valid, false, `Filename ${JSON.stringify(bad)} must be rejected`);
                assert.equal(notesStore.resolveContainedNotePath(bad, testDir), null);
            }

            const validCheck = notesStore.sanitiseNoteFilename('  Project   Plan  ');
            assert.equal(validCheck.valid, true);
            assert.equal(validCheck.title, 'Project Plan');
            assert.equal(validCheck.filename, 'Project Plan.md');

            const escapedTarget = path.join(testDir, 'escaped.md');
            const extRes = await notesStore.openNoteFileExternal('../escaped.md', testDir, {
                shell: { openPath: async () => null }
            });
            assert.equal(extRes.success, false, 'Traversal in openNoteFileExternal must fail safely');
            assert.equal(fs.existsSync(escapedTarget), false, 'Must never create files outside notes directory');

            console.log('✓ Filename sanitisation and directory containment verified');
        }

        // 3. Notes CRUD, overwrite guard, 1 MB cap, and appendToDefaultNote
        {
            const save1 = notesStore.saveNoteFile({
                filename: 'Sprint Notes',
                content: '# Sprint\nInitial body',
                allowOverwrite: false
            }, testDir);
            assert.equal(save1.success, true);
            assert.equal(save1.filename, 'Sprint Notes.md');

            const dup = notesStore.saveNoteFile({
                filename: 'Sprint Notes',
                content: 'Overwrite attempt',
                allowOverwrite: false
            }, testDir);
            assert.equal(dup.success, false);
            assert.equal(dup.exists, true, 'Duplicate save with allowOverwrite=false must signal exists');

            const oversized = notesStore.saveNoteFile({
                filename: 'Huge',
                content: 'a'.repeat(notesStore.MAX_NOTE_SIZE + 1),
                allowOverwrite: true
            }, testDir);
            assert.equal(oversized.success, false);

            const renamed = notesStore.renameNoteFile('Sprint Notes.md', 'Sprint Summary', testDir);
            assert.equal(renamed.success, true);
            assert.equal(renamed.filename, 'Sprint Summary.md');

            const appendRes = notesStore.appendToDefaultNote('\n\n***\n\n> Clipped text', testDir);
            assert.equal(appendRes.success, true);
            assert(appendRes.content.includes('> Clipped text'));

            const delRes = notesStore.deleteNoteFile('Sprint Summary.md', testDir);
            assert.equal(delRes.success, true);
            assert.equal(notesStore.readNoteFile('Sprint Summary.md', testDir).success, false);

            // Unique standalone note creation for Reader View article exports
            const quickBefore = notesStore.readNoteFile('Quick Notes.md', testDir).content;
            const export1 = notesStore.createUniqueNoteFile({
                title: 'How to Fix: A Guide | Blog?',
                content: '## [How to Fix: A Guide | Blog?](https://example.com)\n\nBody text.\n'
            }, testDir);
            assert.equal(export1.success, true);
            assert.equal(export1.filename, 'How to Fix - A Guide - Blog.md');

            const export2 = notesStore.createUniqueNoteFile({
                title: 'How to Fix: A Guide | Blog?',
                content: '## Second export\n'
            }, testDir);
            assert.equal(export2.success, true);
            assert.equal(export2.filename, 'How to Fix - A Guide - Blog (2).md');

            const fallbackExport = notesStore.createUniqueNoteFile({
                title: '   :::///   ',
                content: '## Fallback title\n'
            }, testDir);
            assert.equal(fallbackExport.success, true);
            assert.equal(fallbackExport.filename, 'Untitled Article.md');

            const reservedExport = notesStore.createUniqueNoteFile({
                title: 'CON',
                content: '## Reserved name\n'
            }, testDir);
            assert.equal(reservedExport.success, true);
            assert.equal(reservedExport.filename, 'CON Note.md');

            const quickAfter = notesStore.readNoteFile('Quick Notes.md', testDir).content;
            assert.equal(quickAfter, quickBefore, 'Standalone article export must not modify Quick Notes.md');

            console.log('✓ Notes CRUD, overwrite protection, size caps, Quick Notes clipping, and unique article export verified');
        }

        // 4. Reminders CRUD, sorting, rescheduling, and scheduler sweeps
        {
            const now = 1_800_000_000_000;
            const past = new Date(now - 60_000).toISOString();
            const soon = new Date(now + 120_000).toISOString();
            const later = new Date(now + 360_000).toISOString();

            const badRem = remindersStore.saveReminder({ title: '   ', triggerAt: soon }, testDir, now);
            assert.equal(badRem.success, false);

            const rPast = remindersStore.saveReminder({ title: 'Missed Task', message: 'Check logs', triggerAt: past }, testDir, now);
            const rLater = remindersStore.saveReminder({ title: 'Later Task', message: 'Review PR', triggerAt: later }, testDir, now);
            const rSoon = remindersStore.saveReminder({ title: 'Soon Task', message: 'Standup', triggerAt: soon }, testDir, now);
            assert.equal(rPast.success, true);
            assert.equal(rLater.success, true);
            assert.equal(rSoon.success, true);

            // Startup sweep marks past-due pending reminders as overdue and fires once
            const startupNotifs = [];
            const startupEvents = [];
            const sweep = remindersStore.checkDueReminders({
                configDir: testDir,
                nowMs: now,
                isStartupSweep: true,
                sendNotification: (title, body) => startupNotifs.push({ title, body }),
                onTriggered: (payload) => startupEvents.push(payload)
            });
            assert.equal(sweep.triggered.length, 1);
            assert.equal(sweep.triggered[0].overdue, true);
            assert.equal(sweep.triggered[0].reminder.status, 'overdue');
            assert.equal(startupNotifs.length, 1);
            assert(startupNotifs[0].title.startsWith('Overdue Reminder:'));

            // Second sweep must not re-fire already overdue reminder
            const secondSweep = remindersStore.checkDueReminders({
                configDir: testDir,
                nowMs: now + 10_000,
                isStartupSweep: true,
                sendNotification: () => { throw new Error('Should not re-fire overdue reminder'); }
            });
            assert.equal(secondSweep.triggered.length, 0);

            // Live tick transitions due pending reminder to done
            const liveEvents = [];
            const liveTick = remindersStore.checkDueReminders({
                configDir: testDir,
                nowMs: now + 150_000,
                isStartupSweep: false,
                sendNotification: () => {},
                onTriggered: (payload) => liveEvents.push(payload)
            });
            assert.equal(liveTick.triggered.length, 1);
            assert.equal(liveTick.triggered[0].overdue, false);
            assert.equal(liveTick.triggered[0].reminder.status, 'done');

            // Verify list sort order: overdue -> pending -> done
            const listRes = remindersStore.listReminders(testDir);
            assert.equal(listRes.success, true);
            assert.deepEqual(
                listRes.reminders.map((r) => r.status),
                ['overdue', 'pending', 'done']
            );

            // Rescheduling a done reminder to future resets status back to pending
            const futureAgain = new Date(now + 600_000).toISOString();
            const resched = remindersStore.updateReminder(rSoon.reminder.id, { triggerAt: futureAgain }, testDir, now + 150_000);
            assert.equal(resched.success, true);
            assert.equal(resched.reminder.status, 'pending');

            const markDone = remindersStore.markReminderDone(rPast.reminder.id, testDir, now + 160_000);
            assert.equal(markDone.success, true);
            assert.equal(markDone.reminder.status, 'done');

            const delRem = remindersStore.deleteReminder(rLater.reminder.id, testDir);
            assert.equal(delRem.success, true);

            console.log('✓ Reminders CRUD, sort ordering, startup overdue sweep, and live scheduler verified');
        }

        // 5. Security boundary: GUEST_CHANNELS excludes notes & reminders, and notification hydration works
        {
            const forbiddenGuestChannels = [
                'notes-list', 'notes-read-file', 'notes-save-file', 'notes-create-unique-file', 'notes-rename-file',
                'notes-delete-file', 'notes-append-default', 'notes-open-file-external',
                'notes-open-folder-external', 'reminders-list', 'reminders-save',
                'reminders-update', 'reminders-delete', 'reminders-mark-done', 'reminders-check-overdue'
            ];
            for (const ch of forbiddenGuestChannels) {
                assert.equal(ipcGuard.GUEST_CHANNELS.includes(ch), false, `${ch} must stay host-only`);
            }

            const sanitisedNotif = storage.sanitiseNotificationRecord({
                id: 'rem-notif-1',
                category: 'system',
                title: 'Reminder: Test',
                message: 'Check item',
                timestamp: Date.now(),
                actionType: 'open-reminders',
                actionPayload: 'rem_123'
            });
            assert.ok(sanitisedNotif, 'open-reminders notification actionType must persist');
            assert.equal(sanitisedNotif.actionType, 'open-reminders');

            let openedTab = null;
            global.window = {
                openNotesOverlayToTab: (tab) => { openedTab = tab; }
            };
            const { addNotificationItem, getNotificationFeed, resetNotificationState } = require('../modules/overlays/notifications.js');
            const { handleReminderTriggeredEvent } = require('../modules/overlays/remindersView.js');

            resetNotificationState();
            handleReminderTriggeredEvent(
                {
                    reminder: { id: 'rem_abc', title: 'Deploy Check', message: 'Verify logs', triggerAt: new Date().toISOString() },
                    overdue: false
                },
                { addNotificationItem, openNotesOverlayToTab: global.window.openNotesOverlayToTab }
            );
            const items = getNotificationFeed();
            assert.equal(items.length, 1);
            assert.equal(items[0].actionType, 'open-reminders');
            items[0].action();
            assert.equal(openedTab, 'reminders');
            resetNotificationState();

            console.log('✓ Host-only IPC boundaries and Notifications Overlay reminder hydration verified');
        }

        // 6. Verify Ctrl+Shift+C keybind, Save to Notes new-note flow, and persistent centred reminder alert modal
        {
            const keybinds = require('../keybinds.js');
            assert.equal(keybinds.DEFAULT_KEYBINDS['save-selection-to-notes'], 'Ctrl+Shift+C');
            assert.ok(keybinds.getActionMetadata()['save-selection-to-notes']);

            const comboCounts = new Map();
            for (const [act, bind] of Object.entries(keybinds.DEFAULT_KEYBINDS)) {
                const list = Array.isArray(bind) ? bind : [bind];
                for (const item of list) {
                    const norm = keybinds.normalizeKeyCombination(item);
                    assert.ok(!comboCounts.has(norm), `Duplicate default keybind ${norm} for ${act}`);
                    comboCounts.set(norm, act);
                }
            }

            const makeEl = (id, tag = 'div') => ({
                id,
                tagName: tag.toUpperCase(),
                style: {},
                value: '',
                innerHTML: '',
                textContent: '',
                children: [],
                classList: {
                    classes: new Set(),
                    add: function (c) { this.classes.add(c); },
                    remove: function (c) { this.classes.delete(c); },
                    toggle: function (c, force) {
                        if (force === undefined) {
                            if (this.classes.has(c)) this.classes.delete(c);
                            else this.classes.add(c);
                        } else if (force) this.classes.add(c);
                        else this.classes.delete(c);
                    },
                    contains: function (c) { return this.classes.has(c); }
                },
                appendChild: function (child) { this.children.push(child); },
                setAttribute: () => {},
                getAttribute: () => null,
                focus: () => {},
                setSelectionRange: () => {},
                querySelectorAll: () => [],
                querySelector: () => null,
                addEventListener: () => {}
            });

            const domElements = {
                NotesOverlay: makeEl('NotesOverlay'),
                NotesManagerView: makeEl('NotesManagerView'),
                NotesEditorView: makeEl('NotesEditorView'),
                NotesTextArea: makeEl('NotesTextArea', 'textarea'),
                NotesMarkdownView: makeEl('NotesMarkdownView'),
                NotesWordCount: makeEl('NotesWordCount', 'span'),
                ActiveNoteTitleLabel: makeEl('ActiveNoteTitleLabel', 'span'),
                NotesSummaryText: makeEl('NotesSummaryText', 'span'),
                NotesOverduePill: makeEl('NotesOverduePill', 'span'),
                NotesTabCount: makeEl('NotesTabCount', 'span'),
                RemindersTabCount: makeEl('RemindersTabCount', 'span'),
                NotesDirHint: makeEl('NotesDirHint', 'span'),
                NotesKeyHint: makeEl('NotesKeyHint', 'span'),
                NoteTitleModal: makeEl('NoteTitleModal'),
                ReminderModal: makeEl('ReminderModal'),
                NotesDeleteModal: makeEl('NotesDeleteModal'),
                'webview-container': makeEl('webview-container'),
                TabList: makeEl('TabList')
            };

            const keyListeners = [];
            const prevDocument = global.document;
            const prevWindow = global.window;

            const bodyEl = makeEl('body', 'body');
            global.document = {
                activeElement: null,
                body: bodyEl,
                createElement: (tag) => {
                    const el = makeEl('', tag);
                    let htmlVal = '';
                    Object.defineProperty(el, 'innerHTML', {
                        get: () => htmlVal,
                        set: (val) => {
                            htmlVal = val;
                            if (typeof val === 'string' && val.includes('ReminderAlertCard')) {
                                ['ReminderAlertCard', 'ReminderAlertIcon', 'ReminderAlertHeading', 'ReminderAlertQueueBadge',
                                    'ReminderAlertCloseBtn', 'ReminderAlertTitle', 'ReminderAlertTime', 'ReminderAlertMessage',
                                    'ReminderAlertOpenBtn', 'ReminderAlertDismissBtn'].forEach((cid) => {
                                    domElements[cid] = makeEl(cid, cid.endsWith('Btn') ? 'button' : 'div');
                                });
                            }
                        }
                    });
                    return el;
                },
                getElementById: (id) => {
                    if (id === 'ReminderAlertOverlay' && bodyEl.children.length > 0) {
                        return bodyEl.children.find((c) => c.id === 'ReminderAlertOverlay') || null;
                    }
                    return domElements[id] || null;
                },
                querySelector: () => null,
                querySelectorAll: () => []
            };
            global.window = {
                addEventListener: (evt, fn) => { if (evt === 'keydown') keyListeners.push(fn); },
                removeEventListener: (evt, fn) => {
                    if (evt === 'keydown') {
                        const idx = keyListeners.indexOf(fn);
                        if (idx !== -1) keyListeners.splice(idx, 1);
                    }
                },
                setTargetUrl: () => {},
                miseAPI: {
                    listNotes: async () => ({ success: true, notes: [] }),
                    listReminders: async () => ({ success: true, reminders: [] })
                }
            };

            try {
                const { state } = require('../modules/state.js');
                const { appendSelectionToNotes } = require('../modules/overlays/notes.js');
                const {
                    showReminderAlertModal,
                    dismissCurrentReminderAlert,
                    isReminderAlertActive,
                    resetReminderAlertState
                } = require('../modules/overlays/remindersView.js');

                state.notesActive = false;
                state.notesViewMode = 'manager';
                state.activeNoteFilename = 'Old Note.md';

                const opened = await appendSelectionToNotes({
                    text: 'Important passage from page',
                    title: 'Research Article',
                    url: 'https://example.org/research'
                });
                assert.equal(opened, true);
                assert.equal(state.notesActive, true);
                assert.equal(state.notesViewMode, 'editor');
                assert.equal(state.activeNoteFilename, null);
                assert.equal(state.isEditingNotes, true);
                assert.equal(domElements.NotesOverlay.style.display, 'flex');
                assert(domElements.NotesTextArea.value.includes('### [Research Article](https://example.org/research)'));
                assert(domElements.NotesTextArea.value.includes('> Important passage from page'));

                resetReminderAlertState();
                let openedRemindersTab = null;
                showReminderAlertModal(
                    { reminder: { id: 'r1', title: 'Standup Meeting', message: 'Join room 2', triggerAt: new Date().toISOString() }, overdue: false },
                    { openNotesOverlayToTab: (t) => { openedRemindersTab = t; } }
                );
                showReminderAlertModal(
                    { reminder: { id: 'r2', title: 'Overdue Task', message: 'Send report', triggerAt: new Date(Date.now() - 60000).toISOString() }, overdue: true },
                    { openNotesOverlayToTab: (t) => { openedRemindersTab = t; } }
                );
                assert.equal(isReminderAlertActive(), true);
                assert.equal(domElements.ReminderAlertTitle.textContent, 'Standup Meeting');
                assert.equal(domElements.ReminderAlertQueueBadge.textContent, '1 of 2');

                const hasMore = dismissCurrentReminderAlert();
                assert.equal(hasMore, true);
                assert.equal(domElements.ReminderAlertTitle.textContent, 'Overdue Task');
                assert.equal(domElements.ReminderAlertCard.classList.contains('is-overdue'), true);

                // Escape closes final queued reminder alert
                const escEvt = { key: 'Escape', preventDefault: () => {}, stopPropagation: () => {}, stopImmediatePropagation: () => {} };
                keyListeners.forEach((fn) => fn(escEvt));
                assert.equal(isReminderAlertActive(), false);

                // Clicking Open Reminders triggers tab callback
                showReminderAlertModal(
                    { reminder: { id: 'r3', title: 'Check Build', message: '', triggerAt: new Date().toISOString() }, overdue: false },
                    { openNotesOverlayToTab: (t) => { openedRemindersTab = t; } }
                );
                domElements.ReminderAlertOpenBtn.onclick();
                assert.equal(openedRemindersTab, 'reminders');
                assert.equal(isReminderAlertActive(), false);
                resetReminderAlertState();
            } finally {
                global.document = prevDocument;
                global.window = prevWindow;
            }

            console.log('✓ Ctrl+Shift+C keybind, Save to Notes new-note flow, and centred persistent reminder modal verified');
        }
    } finally {
        try {
            fs.rmSync(testDir, { recursive: true, force: true });
        } catch (_) {}
    }

    console.log('All Local-First Notes & Reminders regression tests passed successfully!');
})();
