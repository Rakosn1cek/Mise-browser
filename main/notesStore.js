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
const { atomicWriteFile, atomicWriteFileSync } = require('./atomicFile');

const MAX_NOTE_METADATA_CACHE = 1000;
const noteMetadataCache = new Map();
const pendingNoteWrites = new Map();
const noteWriteChains = new Map();

const DEFAULT_NOTE_FILENAME = 'Quick Notes.md';
const MAX_NOTE_SIZE = 1024 * 1024;
const MAX_NOTE_FILES = 500;
const MAX_TITLE_LENGTH = 120;
const MAX_AUTO_TITLE_LENGTH = MAX_TITLE_LENGTH - 12;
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

// Convert arbitrary article or page titles into a safe note filename stem
function deriveSafeNoteTitle(rawTitle, fallback = 'Untitled Article') {
    const source = typeof rawTitle === 'string' ? rawTitle : '';
    let cleaned = source
        .replace(/[\x00-\x1f\x7f]/g, ' ')
        .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
        .replace(/[:*?"<>|/\\]+/g, ' - ')
        .replace(/\.\.+/g, '.')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\.+/, '')
        .replace(/\.md$/i, '')
        .replace(/^[-\s]+|[-\s]+$/g, '')
        .trim();

    if (!cleaned) {
        cleaned = fallback;
    }
    if (cleaned.length > MAX_AUTO_TITLE_LENGTH) {
        cleaned = cleaned.slice(0, MAX_AUTO_TITLE_LENGTH).trim().replace(/[-\s]+$/g, '');
    }
    if (!cleaned || cleaned.startsWith('.')) {
        cleaned = fallback;
    }
    if (RESERVED_WINDOWS_NAME_RE.test(cleaned)) {
        cleaned = `${cleaned} Note`;
    }

    const check = sanitiseNoteFilename(cleaned);
    return check.valid ? check.title : fallback;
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

function setNoteMetadataCacheEntry(targetPath, mtimeMs, size, content) {
    const resolved = path.resolve(targetPath);
    if (noteMetadataCache.size >= MAX_NOTE_METADATA_CACHE && !noteMetadataCache.has(resolved)) {
        const oldestKey = noteMetadataCache.keys().next().value;
        if (oldestKey !== undefined) noteMetadataCache.delete(oldestKey);
    }
    noteMetadataCache.set(resolved, {
        mtimeMs,
        size,
        wordCount: countWords(content),
        preview: extractNotePreview(content)
    });
}

function flushPendingNoteWritesSync(targetPath) {
    if (targetPath !== undefined) {
        const resolved = path.resolve(targetPath);
        const entry = pendingNoteWrites.get(resolved);
        if (!entry) return true;
        if (entry.timer) clearTimeout(entry.timer);
        pendingNoteWrites.delete(resolved);
        try {
            if (!fs.existsSync(entry.notesDir)) {
                fs.mkdirSync(entry.notesDir, { recursive: true, mode: 0o700 });
            }
            atomicWriteFileSync(resolved, entry.content);
            try {
                const st = fs.lstatSync(resolved);
                setNoteMetadataCacheEntry(resolved, st.mtimeMs, st.size, entry.content);
            } catch (_) {}
            return true;
        } catch (_) {
            return false;
        }
    }
    let allOk = true;
    for (const [resolved, entry] of Array.from(pendingNoteWrites.entries())) {
        if (entry.timer) clearTimeout(entry.timer);
        pendingNoteWrites.delete(resolved);
        try {
            if (!fs.existsSync(entry.notesDir)) {
                fs.mkdirSync(entry.notesDir, { recursive: true, mode: 0o700 });
            }
            atomicWriteFileSync(resolved, entry.content);
            try {
                const st = fs.lstatSync(resolved);
                setNoteMetadataCacheEntry(resolved, st.mtimeMs, st.size, entry.content);
            } catch (_) {}
        } catch (_) {
            allOk = false;
        }
    }
    return allOk;
}

function listNotes(configDir = config.CONFIG_DIR) {
    try {
        const notesDir = ensureNotesDirectory(configDir);
        const resolvedNotesDir = path.resolve(notesDir);
        const entries = fs.readdirSync(notesDir);
        const notesByFilename = new Map();
        const activePaths = new Set();

        for (const name of entries) {
            if (!name.toLowerCase().endsWith('.md') || name.startsWith('.')) continue;
            const resolved = resolveContainedNotePath(name, configDir);
            if (!resolved) continue;
            const resolvedPath = path.resolve(resolved.targetPath);
            activePaths.add(resolvedPath);
            try {
                const st = fs.lstatSync(resolvedPath);
                if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_NOTE_SIZE) continue;

                const cached = noteMetadataCache.get(resolvedPath);
                let wordCount;
                let preview;
                if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
                    wordCount = cached.wordCount;
                    preview = cached.preview;
                } else {
                    const content = fs.readFileSync(resolvedPath, 'utf8');
                    wordCount = countWords(content);
                    preview = extractNotePreview(content);
                    setNoteMetadataCacheEntry(resolvedPath, st.mtimeMs, st.size, content);
                }

                notesByFilename.set(resolved.filename, {
                    filename: resolved.filename,
                    title: resolved.title,
                    updatedAt: st.mtimeMs,
                    sizeBytes: st.size,
                    wordCount,
                    preview
                });
            } catch (_) {}
        }

        // Prune deleted files in this notesDir from metadata cache
        const dirPrefix = resolvedNotesDir + path.sep;
        for (const cachedPath of noteMetadataCache.keys()) {
            if (cachedPath.startsWith(dirPrefix) && !activePaths.has(cachedPath)) {
                noteMetadataCache.delete(cachedPath);
            }
        }

        // Overlay any pending debounced writes so UI sees unsaved-to-disk edits immediately
        for (const [pendingPath, entry] of pendingNoteWrites.entries()) {
            if (path.resolve(entry.notesDir) !== resolvedNotesDir) continue;
            notesByFilename.set(entry.filename, {
                filename: entry.filename,
                title: entry.title,
                updatedAt: entry.updatedAt,
                sizeBytes: entry.sizeBytes,
                wordCount: entry.wordCount,
                preview: entry.preview
            });
        }

        const notes = Array.from(notesByFilename.values());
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
        const pending = pendingNoteWrites.get(path.resolve(resolved.targetPath));
        if (pending) {
            return {
                success: true,
                filename: resolved.filename,
                title: resolved.title,
                content: pending.content,
                updatedAt: pending.updatedAt
            };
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

function validateNoteSavePayload({ filename, content, allowOverwrite = true } = {}, configDir = config.CONFIG_DIR) {
    if (typeof content !== 'string') {
        return { valid: false, error: 'Note content must be text.' };
    }
    const sizeBytes = Buffer.byteLength(content, 'utf8');
    if (sizeBytes > MAX_NOTE_SIZE) {
        return { valid: false, error: 'Note content exceeds 1 MB limit.' };
    }

    const notesDir = ensureNotesDirectory(configDir);
    const resolved = resolveContainedNotePath(filename, configDir);
    if (!resolved) {
        const check = sanitiseNoteFilename(filename);
        return { valid: false, error: check.error || 'Invalid note filename.' };
    }

    const resolvedPath = path.resolve(resolved.targetPath);
    const alreadyExists = fs.existsSync(resolvedPath) || pendingNoteWrites.has(resolvedPath);
    if (!allowOverwrite && alreadyExists) {
        return { valid: false, exists: true, error: 'A note with this name already exists.' };
    }
    if (!alreadyExists) {
        const diskNames = new Set(fs.readdirSync(notesDir).filter((n) => n.toLowerCase().endsWith('.md')));
        const resolvedNotesDir = path.resolve(notesDir);
        for (const entry of pendingNoteWrites.values()) {
            if (path.resolve(entry.notesDir) === resolvedNotesDir) {
                diskNames.add(entry.filename);
            }
        }
        if (diskNames.size >= MAX_NOTE_FILES) {
            return { valid: false, error: `Notes directory file limit reached (${MAX_NOTE_FILES} files maximum).` };
        }
    }

    return { valid: true, notesDir, resolved, resolvedPath, sizeBytes };
}

function saveNoteFile({ filename, content, allowOverwrite = true } = {}, configDir = config.CONFIG_DIR) {
    try {
        const check = validateNoteSavePayload({ filename, content, allowOverwrite }, configDir);
        if (!check.valid) {
            return { success: false, ...(check.exists ? { exists: true } : {}), error: check.error };
        }

        const existingPending = pendingNoteWrites.get(check.resolvedPath);
        if (existingPending && existingPending.timer) {
            clearTimeout(existingPending.timer);
        }
        pendingNoteWrites.delete(check.resolvedPath);

        atomicWriteFileSync(check.resolvedPath, content);
        try {
            const st = fs.lstatSync(check.resolvedPath);
            setNoteMetadataCacheEntry(check.resolvedPath, st.mtimeMs, st.size, content);
        } catch (_) {}

        return {
            success: true,
            filename: check.resolved.filename,
            title: check.resolved.title,
            updatedAt: Date.now()
        };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function scheduleNoteFileSave({ filename, content, allowOverwrite = true } = {}, configDir = config.CONFIG_DIR, delayMs = 300) {
    try {
        const check = validateNoteSavePayload({ filename, content, allowOverwrite }, configDir);
        if (!check.valid) {
            return { success: false, ...(check.exists ? { exists: true } : {}), error: check.error };
        }

        const resolvedPath = check.resolvedPath;
        const prev = pendingNoteWrites.get(resolvedPath);
        if (prev && prev.timer) {
            clearTimeout(prev.timer);
        }

        const rev = (prev ? prev.rev : 0) + 1;
        const updatedAt = Date.now();
        const entry = {
            notesDir: check.notesDir,
            filename: check.resolved.filename,
            title: check.resolved.title,
            content,
            updatedAt,
            sizeBytes: check.sizeBytes,
            wordCount: countWords(content),
            preview: extractNotePreview(content),
            rev,
            timer: null
        };

        entry.timer = setTimeout(() => {
            entry.timer = null;
            const prevChain = noteWriteChains.get(resolvedPath) || Promise.resolve();
            const nextChain = prevChain
                .then(() => atomicWriteFile(resolvedPath, entry.content))
                .then(async () => {
                    try {
                        const st = await fs.promises.lstat(resolvedPath);
                        setNoteMetadataCacheEntry(resolvedPath, st.mtimeMs, st.size, entry.content);
                    } catch (_) {}
                    const current = pendingNoteWrites.get(resolvedPath);
                    if (current && current.rev === rev) {
                        pendingNoteWrites.delete(resolvedPath);
                    }
                })
                .catch(() => {});
            noteWriteChains.set(resolvedPath, nextChain);
        }, delayMs);
        if (entry.timer && typeof entry.timer.unref === 'function') {
            entry.timer.unref();
        }

        pendingNoteWrites.set(resolvedPath, entry);
        return {
            success: true,
            filename: check.resolved.filename,
            title: check.resolved.title,
            updatedAt
        };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function renameNoteFile(oldFilename, newRawName, configDir = config.CONFIG_DIR) {
    try {
        ensureNotesDirectory(configDir);
        const oldResolved = resolveContainedNotePath(oldFilename, configDir);
        if (!oldResolved) {
            return { success: false, error: 'Source note could not be found.' };
        }
        const oldPath = path.resolve(oldResolved.targetPath);
        flushPendingNoteWritesSync(oldPath);
        if (!fs.existsSync(oldPath)) {
            return { success: false, error: 'Source note could not be found.' };
        }
        const oldStat = fs.lstatSync(oldPath);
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
        const newPath = path.resolve(newResolved.targetPath);

        if (oldResolved.filename === newResolved.filename) {
            return { success: true, filename: newResolved.filename, title: newResolved.title };
        }
        if (fs.existsSync(newPath) || pendingNoteWrites.has(newPath)) {
            return { success: false, exists: true, error: 'A note with that name already exists.' };
        }

        fs.renameSync(oldPath, newPath);
        const oldCache = noteMetadataCache.get(oldPath);
        noteMetadataCache.delete(oldPath);
        if (oldCache) {
            noteMetadataCache.set(newPath, oldCache);
        }
        return { success: true, filename: newResolved.filename, title: newResolved.title };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function deleteNoteFile(filename, configDir = config.CONFIG_DIR) {
    try {
        ensureNotesDirectory(configDir);
        const resolved = resolveContainedNotePath(filename, configDir);
        if (!resolved) {
            return { success: false, error: 'Note file not found.' };
        }
        const resolvedPath = path.resolve(resolved.targetPath);
        const pending = pendingNoteWrites.get(resolvedPath);
        if (pending) {
            if (pending.timer) clearTimeout(pending.timer);
            pendingNoteWrites.delete(resolvedPath);
        }
        noteMetadataCache.delete(resolvedPath);

        if (!fs.existsSync(resolvedPath)) {
            if (pending) {
                return { success: true, filename: resolved.filename };
            }
            return { success: false, error: 'Note file not found.' };
        }
        const st = fs.lstatSync(resolvedPath);
        if (!st.isFile() || st.isSymbolicLink()) {
            return { success: false, error: 'Cannot delete non-regular file.' };
        }
        fs.unlinkSync(resolvedPath);
        return { success: true, filename: resolved.filename };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function createUniqueNoteFile({ title, content } = {}, configDir = config.CONFIG_DIR) {
    try {
        if (typeof content !== 'string' || !content.trim()) {
            return { success: false, error: 'Empty note content.' };
        }
        const sizeBytes = Buffer.byteLength(content, 'utf8');
        if (sizeBytes > MAX_NOTE_SIZE) {
            return { success: false, error: 'Note content exceeds 1 MB limit.' };
        }

        const notesDir = ensureNotesDirectory(configDir);
        const resolvedNotesDir = path.resolve(notesDir);

        const diskNames = new Set(fs.readdirSync(notesDir).filter((n) => n.toLowerCase().endsWith('.md')));
        for (const entry of pendingNoteWrites.values()) {
            if (path.resolve(entry.notesDir) === resolvedNotesDir) {
                diskNames.add(entry.filename);
            }
        }
        if (diskNames.size >= MAX_NOTE_FILES) {
            return { success: false, error: `Notes directory file limit reached (${MAX_NOTE_FILES} files maximum).` };
        }

        const baseTitle = deriveSafeNoteTitle(title, 'Untitled Article');
        let chosen = null;

        for (let suffix = 1; suffix <= 999; suffix++) {
            const candidateTitle = suffix === 1 ? baseTitle : `${baseTitle} (${suffix})`;
            const resolved = resolveContainedNotePath(candidateTitle, configDir);
            if (!resolved) continue;
            const resolvedPath = path.resolve(resolved.targetPath);
            if (!fs.existsSync(resolvedPath) && !pendingNoteWrites.has(resolvedPath)) {
                chosen = { resolved, resolvedPath };
                break;
            }
        }

        if (!chosen) {
            const fallbackTitle = `${baseTitle.slice(0, MAX_TITLE_LENGTH - 16).trim() || 'Article'} ${Date.now()}`;
            const resolved = resolveContainedNotePath(fallbackTitle, configDir);
            if (!resolved) {
                return { success: false, error: 'Could not determine a unique note filename.' };
            }
            chosen = { resolved, resolvedPath: path.resolve(resolved.targetPath) };
        }

        atomicWriteFileSync(chosen.resolvedPath, content);
        let updatedAt = Date.now();
        try {
            const st = fs.lstatSync(chosen.resolvedPath);
            updatedAt = st.mtimeMs;
            setNoteMetadataCacheEntry(chosen.resolvedPath, st.mtimeMs, st.size, content);
        } catch (_) {}

        return {
            success: true,
            filename: chosen.resolved.filename,
            title: chosen.resolved.title,
            updatedAt
        };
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
        const resolvedPath = path.resolve(resolved.targetPath);
        flushPendingNoteWritesSync(resolvedPath);

        let current = '';
        if (fs.existsSync(resolvedPath)) {
            const st = fs.lstatSync(resolvedPath);
            if (!st.isFile() || st.isSymbolicLink()) {
                return { success: false, error: 'Cannot read non-regular note file.' };
            }
            if (st.size > MAX_NOTE_SIZE) {
                return { success: false, error: 'Quick Notes.md exceeds 1 MB limit.' };
            }
            current = fs.readFileSync(resolvedPath, 'utf8');
        }
        const newContent = current.trim()
            ? `${current.trim()}${markdownSnippet}`
            : markdownSnippet.trim();

        if (Buffer.byteLength(newContent, 'utf8') > MAX_NOTE_SIZE) {
            return { success: false, error: 'Quick Notes.md exceeds 1 MB limit.' };
        }

        atomicWriteFileSync(resolvedPath, newContent);
        try {
            const st = fs.lstatSync(resolvedPath);
            setNoteMetadataCacheEntry(resolvedPath, st.mtimeMs, st.size, newContent);
        } catch (_) {}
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
        flushPendingNoteWritesSync(path.resolve(resolved.targetPath));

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
    deriveSafeNoteTitle,
    resolveContainedNotePath,
    listNotes,
    readNoteFile,
    saveNoteFile,
    createUniqueNoteFile,
    scheduleNoteFileSave,
    flushPendingNoteWritesSync,
    renameNoteFile,
    deleteNoteFile,
    appendToDefaultNote,
    openNoteFileExternal,
    openNotesFolderExternal
};
