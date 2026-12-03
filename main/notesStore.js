const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

let electronModule;
try {
    electronModule = require('electron');
} catch (_) {
    electronModule = {};
}
const defaultShell = (electronModule && electronModule.shell) ? electronModule.shell : {
    openPath: async () => null
};

const config = require('./config');
const { atomicWriteFileSync } = require('./atomicFile');

const DEFAULT_NOTE_FILENAME = 'Quick Notes.md';
const MAX_NOTE_SIZE = 1024 * 1024;
const MAX_NOTE_FILES = 500;
const MAX_TITLE_LENGTH = 120;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const BIDI_CHAR_RE = /[\u202a-\u202e\u2066-\u2069]/;
const FORBIDDEN_FILENAME_RE = /[:*?"<>|/\\]/;
const RESERVED_WINDOWS_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function getNotesDir(configDir = config.CONFIG_DIR) {
    return path.join(configDir, 'notes');
}

// Create notes directory and migrate legacy notes.md idempotently
function ensureNotesDirectory(configDir = config.CONFIG_DIR) {
    const notesDir = getNotesDir(configDir);
    if (!fs.existsSync(notesDir)) {
        fs.mkdirSync(notesDir, { recursive: true, mode: 0o700 });
    }

    const legacyNotesPath = path.join(configDir, 'notes.md');
    const migratedNotesPath = path.join(notesDir, DEFAULT_NOTE_FILENAME);
    try {
        if (fs.existsSync(legacyNotesPath) && !fs.existsSync(migratedNotesPath)) {
            const st = fs.lstatSync(legacyNotesPath);
            if (st.isFile() && !st.isSymbolicLink()) {
                const legacyContent = fs.readFileSync(legacyNotesPath, 'utf8');
                if (legacyContent.trim().length > 0 && Buffer.byteLength(legacyContent, 'utf8') <= MAX_NOTE_SIZE) {
                    atomicWriteFileSync(migratedNotesPath, legacyContent);
                }
            }
        }
    } catch (_) {}

    return notesDir;
}

function sanitiseNoteFilename(rawName) {
    if (typeof rawName !== 'string') {
        return { valid: false, error: 'Note name must be text.' };
    }
    if (CONTROL_CHAR_RE.test(rawName) || BIDI_CHAR_RE.test(rawName)) {
        return { valid: false, error: 'Note name contains invalid control characters.' };
    }

    let trimmed = rawName.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
        return { valid: false, error: 'Please enter a note name.' };
    }
    if (trimmed.startsWith('.')) {
        return { valid: false, error: 'Hidden dotfiles are not permitted.' };
    }
    if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
        return { valid: false, error: 'Path separators and parent references are not permitted.' };
    }

    if (/\.md$/i.test(trimmed)) {
        trimmed = trimmed.slice(0, -3).trim();
    }
    if (!trimmed || trimmed.startsWith('.')) {
        return { valid: false, error: 'Please enter a valid note title.' };
    }
    if (FORBIDDEN_FILENAME_RE.test(trimmed)) {
        return { valid: false, error: 'Note name contains unsupported characters.' };
    }
    if (RESERVED_WINDOWS_NAME_RE.test(trimmed)) {
        return { valid: false, error: 'Note name uses a reserved system name.' };
    }
    if (trimmed.length > MAX_TITLE_LENGTH) {
        return { valid: false, error: `Note name must be at most ${MAX_TITLE_LENGTH} characters.` };
    }

    return {
        valid: true,
        title: trimmed,
        filename: `${trimmed}.md`
    };
}

function resolveContainedNotePath(filename, configDir = config.CONFIG_DIR) {
    const check = sanitiseNoteFilename(filename);
    if (!check.valid) return null;

    const notesDir = path.resolve(getNotesDir(configDir));
    const targetPath = path.resolve(notesDir, check.filename);
    if (!targetPath.startsWith(notesDir + path.sep) || path.dirname(targetPath) !== notesDir) {
        return null;
    }

    return {
        targetPath,
        filename: check.filename,
        title: check.title
    };
}

function countWords(text) {
    const trimmed = (text || '').trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).filter(Boolean).length;
}

function extractNotePreview(content) {
    if (!content || typeof content !== 'string') return '';
    const lines = content.split(/\r?\n/);
    for (const line of lines) {
        const cleaned = line
            .replace(/^#{1,6}\s+/, '')
            .replace(/^>\s*/, '')
            .replace(/^[-*]\s+/, '')
            .trim();
        if (cleaned && !/^(\*{3,}|-{3,}|_{3,})$/.test(cleaned)) {
            return cleaned.length > 100 ? `${cleaned.slice(0, 97)}...` : cleaned;
        }
    }
    return '';
}

function listNotes(configDir = config.CONFIG_DIR) {
    try {
        const notesDir = ensureNotesDirectory(configDir);
        const entries = fs.readdirSync(notesDir);
        const notes = [];

        for (const name of entries) {
            if (!name.toLowerCase().endsWith('.md') || name.startsWith('.')) continue;
            const resolved = resolveContainedNotePath(name, configDir);
            if (!resolved) continue;
            try {
                const st = fs.lstatSync(resolved.targetPath);
                if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_NOTE_SIZE) continue;
                const content = fs.readFileSync(resolved.targetPath, 'utf8');
                notes.push({
                    filename: resolved.filename,
                    title: resolved.title,
                    updatedAt: st.mtimeMs,
                    sizeBytes: st.size,
                    wordCount: countWords(content),
                    preview: extractNotePreview(content)
                });
            } catch (_) {}
        }

        notes.sort((a, b) => {
            if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
            return a.title.localeCompare(b.title);
        });

        return { success: true, notes, directory: notesDir };
    } catch (err) {
        return { success: false, notes: [], error: err.message };
    }
}

function readNoteFile(filename, configDir = config.CONFIG_DIR) {
    try {
        ensureNotesDirectory(configDir);
        const resolved = resolveContainedNotePath(filename, configDir);
        if (!resolved) {
            return { success: false, error: 'Invalid note filename.' };
        }
        if (!fs.existsSync(resolved.targetPath)) {
            return { success: false, error: 'Note file not found.' };
        }
        const st = fs.lstatSync(resolved.targetPath);
        if (!st.isFile() || st.isSymbolicLink()) {
            return { success: false, error: 'Invalid note file type.' };
        }
        if (st.size > MAX_NOTE_SIZE) {
            return { success: false, error: 'Note file exceeds 1 MB limit.' };
        }
        const content = fs.readFileSync(resolved.targetPath, 'utf8');
        return {
            success: true,
            filename: resolved.filename,
            title: resolved.title,
            content,
            updatedAt: st.mtimeMs
        };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function saveNoteFile({ filename, content, allowOverwrite = true } = {}, configDir = config.CONFIG_DIR) {
    try {
        if (typeof content !== 'string') {
            return { success: false, error: 'Note content must be text.' };
        }
        if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_SIZE) {
            return { success: false, error: 'Note content exceeds 1 MB limit.' };
        }

        const notesDir = ensureNotesDirectory(configDir);
        const resolved = resolveContainedNotePath(filename, configDir);
        if (!resolved) {
            const check = sanitiseNoteFilename(filename);
            return { success: false, error: check.error || 'Invalid note filename.' };
        }

        const alreadyExists = fs.existsSync(resolved.targetPath);
        if (!allowOverwrite && alreadyExists) {
            return { success: false, exists: true, error: 'A note with this name already exists.' };
        }
        if (!alreadyExists) {
            const existingCount = fs.readdirSync(notesDir).filter((n) => n.toLowerCase().endsWith('.md')).length;
            if (existingCount >= MAX_NOTE_FILES) {
                return { success: false, error: `Notes directory file limit reached (${MAX_NOTE_FILES} files maximum).` };
            }
        }

        atomicWriteFileSync(resolved.targetPath, content);
        return {
            success: true,
            filename: resolved.filename,
            title: resolved.title,
            updatedAt: Date.now()
        };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function renameNoteFile(oldFilename, newRawName, configDir = config.CONFIG_DIR) {
    try {
        ensureNotesDirectory(configDir);
        const oldResolved = resolveContainedNotePath(oldFilename, configDir);
        if (!oldResolved || !fs.existsSync(oldResolved.targetPath)) {
            return { success: false, error: 'Source note could not be found.' };
        }
        const oldStat = fs.lstatSync(oldResolved.targetPath);
        if (!oldStat.isFile() || oldStat.isSymbolicLink()) {
            return { success: false, error: 'Cannot rename non-regular file.' };
        }

        const newCheck = sanitiseNoteFilename(newRawName);
        if (!newCheck.valid) {
            return { success: false, error: newCheck.error };
        }
        const newResolved = resolveContainedNotePath(newCheck.filename, configDir);
        if (!newResolved) {
            return { success: false, error: 'Invalid target note name.' };
        }

        if (oldResolved.filename === newResolved.filename) {
            return { success: true, filename: newResolved.filename, title: newResolved.title };
        }
        if (fs.existsSync(newResolved.targetPath)) {
            return { success: false, exists: true, error: 'A note with that name already exists.' };
        }

        fs.renameSync(oldResolved.targetPath, newResolved.targetPath);
        return { success: true, filename: newResolved.filename, title: newResolved.title };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function deleteNoteFile(filename, configDir = config.CONFIG_DIR) {
    try {
        ensureNotesDirectory(configDir);
        const resolved = resolveContainedNotePath(filename, configDir);
        if (!resolved || !fs.existsSync(resolved.targetPath)) {
            return { success: false, error: 'Note file not found.' };
        }
        const st = fs.lstatSync(resolved.targetPath);
        if (!st.isFile() || st.isSymbolicLink()) {
            return { success: false, error: 'Cannot delete non-regular file.' };
        }
        fs.unlinkSync(resolved.targetPath);
        return { success: true, filename: resolved.filename };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function appendToDefaultNote(markdownSnippet, configDir = config.CONFIG_DIR) {
    try {
        if (typeof markdownSnippet !== 'string' || !markdownSnippet.trim()) {
            return { success: false, error: 'Empty note clipping.' };
        }
        ensureNotesDirectory(configDir);
        const resolved = resolveContainedNotePath(DEFAULT_NOTE_FILENAME, configDir);
        if (!resolved) {
            return { success: false, error: 'Could not resolve default note path.' };
        }

        let current = '';
        if (fs.existsSync(resolved.targetPath)) {
            const st = fs.lstatSync(resolved.targetPath);
            if (!st.isFile() || st.isSymbolicLink()) {
                return { success: false, error: 'Cannot read non-regular note file.' };
            }
            if (st.size > MAX_NOTE_SIZE) {
                return { success: false, error: 'Quick Notes.md exceeds 1 MB limit.' };
            }
            current = fs.readFileSync(resolved.targetPath, 'utf8');
        }
        const newContent = current.trim()
            ? `${current.trim()}${markdownSnippet}`
            : markdownSnippet.trim();

        if (Buffer.byteLength(newContent, 'utf8') > MAX_NOTE_SIZE) {
            return { success: false, error: 'Quick Notes.md exceeds 1 MB limit.' };
        }

        atomicWriteFileSync(resolved.targetPath, newContent);
        return {
            success: true,
            filename: resolved.filename,
            title: resolved.title,
            content: newContent
        };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

async function openNoteFileExternal(filename, configDir = config.CONFIG_DIR, hooks = {}) {
    try {
        ensureNotesDirectory(configDir);
        const requested = (typeof filename === 'string' && filename.trim()) ? filename : DEFAULT_NOTE_FILENAME;
        const resolved = resolveContainedNotePath(requested, configDir);
        if (!resolved) {
            return { success: false, error: 'Invalid note filename.' };
        }

        if (!fs.existsSync(resolved.targetPath)) {
            if (resolved.filename === DEFAULT_NOTE_FILENAME) {
                atomicWriteFileSync(resolved.targetPath, '');
            } else {
                return { success: false, error: 'Note file not found.' };
            }
        } else {
            const st = fs.lstatSync(resolved.targetPath);
            if (!st.isFile() || st.isSymbolicLink()) {
                return { success: false, error: 'Cannot open non-regular note file.' };
            }
        }

        const cfg = config.loadBrowserConfig(configDir, path.join(configDir, 'config.json'));
        const cmd = (cfg.external_notes_command || '').trim();
        if (cmd) {
            const tokens = cmd.split(/\s+/);
            const proc = spawn(tokens[0], [...tokens.slice(1), resolved.targetPath], {
                detached: true,
                stdio: 'ignore'
            });
            proc.on('error', () => {});
            proc.unref();
            return { success: true, app: tokens[0], filename: resolved.filename };
        }

        const shellRef = hooks.shell || defaultShell;
        const err = await shellRef.openPath(resolved.targetPath);
        return { success: !err, error: err || null, app: 'system-default', filename: resolved.filename };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

async function openNotesFolderExternal(configDir = config.CONFIG_DIR, hooks = {}) {
    try {
        const notesDir = ensureNotesDirectory(configDir);
        const shellRef = hooks.shell || defaultShell;
        const err = await shellRef.openPath(notesDir);
        return { success: !err, error: err || null, directory: notesDir };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

module.exports = {
    DEFAULT_NOTE_FILENAME,
    MAX_NOTE_SIZE,
    MAX_NOTE_FILES,
    MAX_TITLE_LENGTH,
    getNotesDir,
    ensureNotesDirectory,
    sanitiseNoteFilename,
    resolveContainedNotePath,
    listNotes,
    readNoteFile,
    saveNoteFile,
    renameNoteFile,
    deleteNoteFile,
    appendToDefaultNote,
    openNoteFileExternal,
    openNotesFolderExternal
};
