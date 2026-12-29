// Pure merge and snapshot builders for Mise Mobile zero-cloud sync

const { sha256Hex } = require('./crypto');
const { scrubSensitiveUrl } = require('../urlUtils');

const MAX_SYNC_HISTORY_ITEMS = 500;
const MAX_NOTE_SIZE = 1024 * 1024;
const VALID_REMINDER_STATUSES = new Set(['pending', 'overdue', 'done']);
const REMINDER_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const BIDI_CHAR_RE = /[\u202a-\u202e\u2066-\u2069]/;

function canonicaliseBookmarkUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
    try {
        const parsed = new URL(rawUrl.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return null;
        }
        parsed.username = '';
        parsed.password = '';
        return parsed.toString();
    } catch (_) {
        return null;
    }
}

function toIntMs(val, fallback = 0) {
    const n = Number(val);
    return Number.isFinite(n) ? Math.floor(n) : fallback;
}

function normaliseBookmarkEntry(item) {
    if (!item || typeof item !== 'object') return null;
    const url = canonicaliseBookmarkUrl(item.url);
    if (!url) return null;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 300) : '';
    const updatedAt = toIntMs(item.updatedAt, 0);
    const createdAt = toIntMs(item.createdAt, updatedAt);
    return {
        url,
        title: title || url,
        createdAt,
        updatedAt
    };
}

function normaliseTombstoneTimestamp(entry) {
    if (typeof entry === 'number' && Number.isFinite(entry)) return Math.floor(entry);
    if (entry && typeof entry === 'object' && Number.isFinite(Number(entry.deletedAt))) {
        return Math.floor(Number(entry.deletedAt));
    }
    return 0;
}

function mergeBookmarks({
    desktopBookmarks = [],
    mobileBookmarks = [],
    desktopTombstones = {},
    mobileTombstones = {}
} = {}) {
    const byUrl = new Map();

    for (const raw of [...desktopBookmarks, ...mobileBookmarks]) {
        const item = normaliseBookmarkEntry(raw);
        if (!item) continue;
        const existing = byUrl.get(item.url);
        if (!existing || item.updatedAt >= existing.updatedAt) {
            byUrl.set(item.url, item);
        }
    }

    const tombstones = {};
    const allTombstoneUrls = new Set([
        ...Object.keys(desktopTombstones || {}),
        ...Object.keys(mobileTombstones || {})
    ]);

    for (const rawUrl of allTombstoneUrls) {
        const url = canonicaliseBookmarkUrl(rawUrl);
        if (!url) continue;
        const deletedAt = Math.max(
            normaliseTombstoneTimestamp(desktopTombstones[rawUrl]),
            normaliseTombstoneTimestamp(mobileTombstones[rawUrl])
        );
        if (deletedAt <= 0) continue;

        const surviving = byUrl.get(url);
        if (surviving && surviving.updatedAt > deletedAt) {
            // Item was re-added or updated after deletion
            continue;
        }
        if (surviving) {
            byUrl.delete(url);
        }
        tombstones[url] = deletedAt;
    }

    const merged = Array.from(byUrl.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    return { merged, tombstones, changed: true };
}

function isValidFlatNoteFilename(filename) {
    if (typeof filename !== 'string' || !filename) return false;
    if (CONTROL_CHAR_RE.test(filename) || BIDI_CHAR_RE.test(filename)) return false;
    if (filename.startsWith('.')) return false;
    if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) return false;
    if (!/\.md$/i.test(filename)) return false;
    return filename.length <= 128;
}

function normaliseNoteEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (!isValidFlatNoteFilename(raw.filename)) return null;
    if (typeof raw.content !== 'string') return null;
    if (Buffer.byteLength(raw.content, 'utf8') > MAX_NOTE_SIZE) return null;

    const mtimeMs = toIntMs(raw.mtimeMs, 0);
    const contentHash = sha256Hex(raw.content);
    const baseSha256 = typeof raw.baseSha256 === 'string' && raw.baseSha256 ? raw.baseSha256 : null;

    return {
        filename: raw.filename,
        content: raw.content,
        mtimeMs,
        sha256: contentHash,
        baseSha256
    };
}

function normaliseNoteTombstone(entry) {
    if (typeof entry === 'number' && Number.isFinite(entry)) {
        return { deletedAt: Math.floor(entry), sha256: null };
    }
    if (entry && typeof entry === 'object' && Number.isFinite(Number(entry.deletedAt))) {
        return {
            deletedAt: Math.floor(Number(entry.deletedAt)),
            sha256: typeof entry.sha256 === 'string' ? entry.sha256 : null
        };
    }
    return null;
}

function formatConflictFilename(filename, existingNames, nowMs) {
    const stem = filename.replace(/\.md$/i, '');
    const dateStr = new Date(nowMs).toISOString().slice(0, 10);
    let candidate = `${stem} (Mobile Conflict ${dateStr}).md`;
    let counter = 2;
    while (existingNames.has(candidate)) {
        candidate = `${stem} (Mobile Conflict ${dateStr} ${counter}).md`;
        counter += 1;
    }
    return candidate;
}

function resolveNoteDeletion(note, tombstone) {
    if (!tombstone) return { deleted: false, clearTombstone: false };
    // Edit wins over deletion: delete only when hash matches and mtime is not newer than deletion
    if (tombstone.sha256 && tombstone.sha256 === note.sha256 && note.mtimeMs <= tombstone.deletedAt) {
        return { deleted: true, clearTombstone: false };
    }
    return { deleted: false, clearTombstone: true };
}

function mergeNotes({
    desktopNotes = [],
    mobileNotes = [],
    desktopTombstones = {},
    mobileTombstones = {},
    nowMs = Date.now()
} = {}) {
    const desktopMap = new Map();
    const mobileMap = new Map();

    for (const raw of desktopNotes) {
        const note = normaliseNoteEntry(raw);
        if (note) desktopMap.set(note.filename, note);
    }
    for (const raw of mobileNotes) {
        const note = normaliseNoteEntry(raw);
        if (note) mobileMap.set(note.filename, note);
    }

    const tombstoneMap = new Map();
    const allTombstoneNames = new Set([
        ...Object.keys(desktopTombstones || {}),
        ...Object.keys(mobileTombstones || {})
    ]);
    for (const name of allTombstoneNames) {
        if (!isValidFlatNoteFilename(name)) continue;
        const tD = normaliseNoteTombstone(desktopTombstones[name]);
        const tM = normaliseNoteTombstone(mobileTombstones[name]);
        const chosen = (!tD || (tM && tM.deletedAt >= tD.deletedAt)) ? tM : tD;
        if (chosen) tombstoneMap.set(name, chosen);
    }

    const mergedMap = new Map();
    const conflictsCreated = [];
    const outTombstones = {};
    const allNames = new Set([...desktopMap.keys(), ...mobileMap.keys()]);

    for (const filename of allNames) {
        const dNote = desktopMap.get(filename) || null;
        const mNote = mobileMap.get(filename) || null;
        const tomb = tombstoneMap.get(filename) || null;

        if (dNote && !mNote) {
            const res = resolveNoteDeletion(dNote, tomb);
            if (res.deleted) {
                outTombstones[filename] = tomb;
            } else {
                mergedMap.set(filename, dNote);
            }
            continue;
        }

        if (!dNote && mNote) {
            const res = resolveNoteDeletion(mNote, tomb);
            if (res.deleted) {
                outTombstones[filename] = tomb;
            } else {
                mergedMap.set(filename, mNote);
            }
            continue;
        }

        // Both sides have a note for filename
        if (dNote.sha256 === mNote.sha256) {
            mergedMap.set(filename, dNote.mtimeMs >= mNote.mtimeMs ? dNote : mNote);
            continue;
        }

        // Check fast-forward via baseSha256
        if (mNote.baseSha256 && mNote.baseSha256 === dNote.sha256) {
            mergedMap.set(filename, mNote);
            continue;
        }
        if (dNote.baseSha256 && dNote.baseSha256 === mNote.sha256) {
            mergedMap.set(filename, dNote);
            continue;
        }

        // Concurrent dual edits: keep Desktop primary and preserve Mobile copy
        mergedMap.set(filename, dNote);
        const existingNames = new Set([...allNames, ...mergedMap.keys()]);
        const conflictFilename = formatConflictFilename(filename, existingNames, nowMs);
        const conflictNote = {
            filename: conflictFilename,
            content: mNote.content,
            mtimeMs: toIntMs(mNote.mtimeMs || nowMs, 0),
            sha256: mNote.sha256,
            baseSha256: null
        };
        mergedMap.set(conflictFilename, conflictNote);
        conflictsCreated.push(conflictFilename);
    }

    for (const [filename, tomb] of tombstoneMap.entries()) {
        if (!allNames.has(filename)) {
            outTombstones[filename] = tomb;
        }
    }

    const merged = Array.from(mergedMap.values()).sort((a, b) => a.filename.localeCompare(b.filename));
    return { merged, conflictsCreated, tombstones: outTombstones, changed: true };
}

function normaliseReminderEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (typeof raw.id !== 'string' || !REMINDER_ID_RE.test(raw.id)) return null;
    if (typeof raw.title !== 'string' || !raw.title.trim()) return null;

    const status = VALID_REMINDER_STATUSES.has(raw.status) ? raw.status : 'pending';
    const triggerMs = Date.parse(String(raw.triggerAt || ''));
    if (!Number.isFinite(triggerMs)) return null;

    const updatedMs = Date.parse(String(raw.updatedAt || raw.createdAt || ''));
    const validUpdatedMs = Number.isFinite(updatedMs) ? updatedMs : 0;

    return {
        id: raw.id,
        title: raw.title.trim().slice(0, 140),
        message: typeof raw.message === 'string' ? raw.message.slice(0, 1000) : '',
        triggerAt: new Date(triggerMs).toISOString(),
        status,
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date(validUpdatedMs || Date.now()).toISOString(),
        updatedAt: new Date(validUpdatedMs).toISOString(),
        triggeredAt: typeof raw.triggeredAt === 'string' ? raw.triggeredAt : null,
        _updatedMs: validUpdatedMs
    };
}

function stripReminderInternal(rem) {
    const { _updatedMs, ...clean } = rem;
    return clean;
}

function mergeReminders({
    desktopReminders = [],
    mobileReminders = [],
    desktopTombstones = {},
    mobileTombstones = {}
} = {}) {
    const byId = new Map();

    for (const raw of [...desktopReminders, ...mobileReminders]) {
        const rem = normaliseReminderEntry(raw);
        if (!rem) continue;
        const existing = byId.get(rem.id);
        if (!existing || rem._updatedMs >= existing._updatedMs) {
            byId.set(rem.id, rem);
        }
    }

    const tombstones = {};
    const allTombstoneIds = new Set([
        ...Object.keys(desktopTombstones || {}),
        ...Object.keys(mobileTombstones || {})
    ]);

    for (const id of allTombstoneIds) {
        if (!REMINDER_ID_RE.test(id)) continue;
        const deletedAt = Math.max(
            normaliseTombstoneTimestamp(desktopTombstones[id]),
            normaliseTombstoneTimestamp(mobileTombstones[id])
        );
        if (deletedAt <= 0) continue;

        const surviving = byId.get(id);
        if (surviving && surviving._updatedMs > deletedAt) {
            continue;
        }
        if (surviving) {
            byId.delete(id);
        }
        tombstones[id] = deletedAt;
    }

    const merged = Array.from(byId.values())
        .map(stripReminderInternal)
        .sort((a, b) => Date.parse(a.triggerAt) - Date.parse(b.triggerAt));

    return { merged, tombstones, changed: true };
}

function buildDesktopTabsSnapshot(sessionData) {
    if (!sessionData || typeof sessionData !== 'object') return [];
    const workspaces = (sessionData.workspaces && typeof sessionData.workspaces === 'object')
        ? sessionData.workspaces
        : {};
    const tabTitles = (sessionData.tab_titles && typeof sessionData.tab_titles === 'object')
        ? sessionData.tab_titles
        : {};
    const tabCustomTitles = (sessionData.tab_custom_titles && typeof sessionData.tab_custom_titles === 'object')
        ? sessionData.tab_custom_titles
        : {};
    const workspaceVisuals = (sessionData.workspace_visuals && typeof sessionData.workspace_visuals === 'object')
        ? sessionData.workspace_visuals
        : {};

    const snapshot = [];
    for (const [name, urls] of Object.entries(workspaces)) {
        if (typeof name !== 'string' || name.trim().toLowerCase() === 'private') {
            continue;
        }
        if (!Array.isArray(urls)) continue;

        const titlesArr = Array.isArray(tabTitles[name]) ? tabTitles[name] : [];
        const customArr = Array.isArray(tabCustomTitles[name]) ? tabCustomTitles[name] : [];
        const tabs = [];

        for (let i = 0; i < urls.length; i += 1) {
            const rawUrl = urls[i];
            if (typeof rawUrl !== 'string') continue;
            const cleanUrl = canonicaliseBookmarkUrl(scrubSensitiveUrl(rawUrl));
            if (!cleanUrl) continue;

            const title = typeof titlesArr[i] === 'string' && titlesArr[i].trim()
                ? titlesArr[i].trim()
                : cleanUrl;
            const customTitle = typeof customArr[i] === 'string' && customArr[i].trim()
                ? customArr[i].trim()
                : null;

            tabs.push({ url: cleanUrl, title, customTitle });
        }

        const visual = workspaceVisuals[name] && typeof workspaceVisuals[name] === 'object'
            ? {
                color: typeof workspaceVisuals[name].color === 'string' ? workspaceVisuals[name].color : null,
                glyph: typeof workspaceVisuals[name].glyph === 'string' ? workspaceVisuals[name].glyph : null
            }
            : null;

        snapshot.push({ name, visual, tabs });
    }
    return snapshot;
}

function buildDesktopHistorySnapshot(historyItems, config) {
    if (!config || config.mobile_sync_history !== true || config.keep_history === false) {
        return [];
    }
    if (!Array.isArray(historyItems)) return [];

    const valid = [];
    for (const item of historyItems) {
        if (!item || typeof item !== 'object') continue;
        const cleanUrl = canonicaliseBookmarkUrl(scrubSensitiveUrl(item.url));
        if (!cleanUrl) continue;
        const timestamp = toIntMs(item.timestamp, 0);
        const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 300) : cleanUrl;
        valid.push({ url: cleanUrl, title, timestamp });
    }

    valid.sort((a, b) => b.timestamp - a.timestamp);
    return valid.slice(0, MAX_SYNC_HISTORY_ITEMS);
}

function buildDesktopBlockedSitesSnapshot(config) {
    if (!config || !Array.isArray(config.blocked_domains)) return [];
    const seen = new Set();
    const out = [];
    for (const domain of config.blocked_domains) {
        if (typeof domain !== 'string') continue;
        const clean = domain.trim().toLowerCase();
        if (clean && !seen.has(clean)) {
            seen.add(clean);
            out.push(clean);
        }
    }
    return out;
}

function buildSearchConfigSnapshot(config) {
    if (!config || typeof config !== 'object') {
        return { search_engine: 'https://duckduckgo.com/?q=%s', custom_search_aliases: {} };
    }
    return {
        search_engine: typeof config.search_engine === 'string' && config.search_engine
            ? config.search_engine
            : 'https://duckduckgo.com/?q=%s',
        custom_search_aliases: (config.custom_search_aliases && typeof config.custom_search_aliases === 'object' && !Array.isArray(config.custom_search_aliases))
            ? { ...config.custom_search_aliases }
            : {}
    };
}

function mergeSyncPayload({
    desktopState = {},
    mobilePayload = {},
    desktopTombstones = {},
    config = {},
    nowMs = Date.now()
} = {}) {
    const mobileTombstones = (mobilePayload.tombstones && typeof mobilePayload.tombstones === 'object')
        ? mobilePayload.tombstones
        : {};

    const bookmarksRes = mergeBookmarks({
        desktopBookmarks: desktopState.bookmarks || [],
        mobileBookmarks: mobilePayload.bookmarks || [],
        desktopTombstones: desktopTombstones.bookmark || {},
        mobileTombstones: mobileTombstones.bookmark || {}
    });

    const notesRes = mergeNotes({
        desktopNotes: desktopState.notes || [],
        mobileNotes: mobilePayload.notes || [],
        desktopTombstones: desktopTombstones.note || {},
        mobileTombstones: mobileTombstones.note || {},
        nowMs
    });

    const remindersRes = mergeReminders({
        desktopReminders: desktopState.reminders || [],
        mobileReminders: mobilePayload.reminders || [],
        desktopTombstones: desktopTombstones.reminder || {},
        mobileTombstones: mobileTombstones.reminder || {}
    });

    const desktopTabs = buildDesktopTabsSnapshot(desktopState.sessionData || {});
    const blockedSites = buildDesktopBlockedSitesSnapshot(config);
    const searchConfig = buildSearchConfigSnapshot(config);
    const history = buildDesktopHistorySnapshot(desktopState.history || [], config);
    const quickmarks = (desktopState.quickmarks && typeof desktopState.quickmarks === 'object' && !Array.isArray(desktopState.quickmarks))
        ? { ...desktopState.quickmarks }
        : {};

    const tombstones = {
        bookmark: bookmarksRes.tombstones,
        note: notesRes.tombstones,
        reminder: remindersRes.tombstones
    };

    return {
        desktopUpdates: {
            bookmarks: bookmarksRes.merged,
            notes: notesRes.merged,
            notesConflicts: notesRes.conflictsCreated,
            reminders: remindersRes.merged
        },
        responsePayload: {
            v: 1,
            syncedAt: toIntMs(nowMs, Date.now()),
            bookmarks: bookmarksRes.merged,
            quickmarks,
            notes: notesRes.merged.map(({ filename, content, mtimeMs, sha256 }) => ({
                filename,
                content,
                mtimeMs,
                sha256
            })),
            reminders: remindersRes.merged,
            desktopTabs,
            blockedSites,
            history,
            searchConfig,
            tombstones
        },
        tombstones
    };
}

module.exports = {
    MAX_SYNC_HISTORY_ITEMS,
    MAX_NOTE_SIZE,
    VALID_REMINDER_STATUSES,
    REMINDER_ID_RE,
    canonicaliseBookmarkUrl,
    mergeBookmarks,
    mergeNotes,
    mergeReminders,
    buildDesktopTabsSnapshot,
    buildDesktopHistorySnapshot,
    buildDesktopBlockedSitesSnapshot,
    buildSearchConfigSnapshot,
    mergeSyncPayload
};
