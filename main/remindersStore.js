const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const config = require('./config');
const { atomicWriteFileSync, readJsonFileOrBackup } = require('./atomicFile');

const MAX_REMINDER_FILES = 200;
const MAX_REMINDER_TITLE = 140;
const MAX_REMINDER_MESSAGE = 1000;
const VALID_STATUSES = new Set(['pending', 'overdue', 'done']);
const REMINDER_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const CONTROL_CHAR_SINGLE_LINE_RE = /[\x00-\x1f\x7f]/g;
const CONTROL_CHAR_MULTILINE_RE = /[\x00-\x09\x0b-\x1f\x7f]/g;
const BIDI_CHAR_RE = /[\u202a-\u202e\u2066-\u2069]/g;

function getRemindersDir(configDir = config.CONFIG_DIR) {
    return path.join(configDir, 'reminders');
}

function ensureRemindersDirectory(configDir = config.CONFIG_DIR) {
    const remindersDir = getRemindersDir(configDir);
    if (!fs.existsSync(remindersDir)) {
        fs.mkdirSync(remindersDir, { recursive: true, mode: 0o700 });
    }
    return remindersDir;
}

function resolveContainedReminderPath(id, configDir = config.CONFIG_DIR) {
    if (typeof id !== 'string' || !REMINDER_ID_RE.test(id)) {
        return null;
    }
    const remindersDir = path.resolve(getRemindersDir(configDir));
    const filename = `rem_${id}.json`;
    const targetPath = path.resolve(remindersDir, filename);
    if (!targetPath.startsWith(remindersDir + path.sep) || path.dirname(targetPath) !== remindersDir) {
        return null;
    }
    return { targetPath, filename, id };
}

function stripSingleLine(text, maxLen) {
    if (typeof text !== 'string') return '';
    return text
        .replace(CONTROL_CHAR_SINGLE_LINE_RE, ' ')
        .replace(BIDI_CHAR_RE, '')
        .trim()
        .slice(0, maxLen);
}

function stripMultiLine(text, maxLen) {
    if (typeof text !== 'string') return '';
    return text
        .replace(CONTROL_CHAR_MULTILINE_RE, '')
        .replace(BIDI_CHAR_RE, '')
        .trim()
        .slice(0, maxLen);
}

function sanitiseReminderRecord(raw, existing = null, nowMs = Date.now()) {
    if (!raw || typeof raw !== 'object') {
        return { valid: false, error: 'Invalid reminder payload.' };
    }

    const title = raw.title !== undefined
        ? stripSingleLine(raw.title, MAX_REMINDER_TITLE)
        : (existing ? existing.title : '');
    if (!title) {
        return { valid: false, error: 'Please enter a reminder name.' };
    }

    const message = raw.message !== undefined
        ? stripMultiLine(raw.message, MAX_REMINDER_MESSAGE)
        : (existing ? existing.message : '');

    const rawTrigger = raw.triggerAt !== undefined ? raw.triggerAt : (existing ? existing.triggerAt : '');
    const parsedTriggerMs = Date.parse(String(rawTrigger));
    if (!Number.isFinite(parsedTriggerMs)) {
        return { valid: false, error: 'Please enter a valid date and time.' };
    }
    const triggerAt = new Date(parsedTriggerMs).toISOString();

    let status = existing ? existing.status : 'pending';
    let triggeredAt = existing ? existing.triggeredAt : null;

    if (raw.status && VALID_STATUSES.has(raw.status)) {
        status = raw.status;
    } else if (existing && raw.triggerAt !== undefined && parsedTriggerMs > nowMs) {
        // Rescheduling to a future time resets completed or overdue state back to pending
        status = 'pending';
        triggeredAt = null;
    }

    const nowIso = new Date(nowMs).toISOString();
    const parseIsoOrFallback = (val, fallback) => {
        if (typeof val !== 'string' || val.length > 64) return fallback;
        const ms = Date.parse(val);
        return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
    };
    const createdAt = existing
        ? existing.createdAt
        : parseIsoOrFallback(raw.createdAt, nowIso);
    const nextTriggeredAt = status === 'pending'
        ? null
        : parseIsoOrFallback(triggeredAt || raw.triggeredAt, nowIso);

    return {
        valid: true,
        record: {
            id: existing ? existing.id : raw.id,
            title,
            message,
            triggerAt,
            status,
            createdAt,
            updatedAt: nowIso,
            triggeredAt: nextTriggeredAt
        }
    };
}

function isValidStoredReminder(obj) {
    return Boolean(
        obj &&
        typeof obj === 'object' &&
        typeof obj.id === 'string' &&
        REMINDER_ID_RE.test(obj.id) &&
        typeof obj.title === 'string' &&
        obj.title.trim().length > 0 &&
        Number.isFinite(Date.parse(obj.triggerAt)) &&
        VALID_STATUSES.has(obj.status)
    );
}

function sortRemindersList(reminders) {
    const rank = { overdue: 0, pending: 1, done: 2 };
    return reminders.sort((a, b) => {
        const ra = rank[a.status] ?? 3;
        const rb = rank[b.status] ?? 3;
        if (ra !== rb) return ra - rb;
        if (a.status === 'done') {
            return Date.parse(b.updatedAt || b.triggerAt) - Date.parse(a.updatedAt || a.triggerAt);
        }
        return Date.parse(a.triggerAt) - Date.parse(b.triggerAt);
    });
}

const reminderCacheByDir = new Map();
const activeSchedulersByDir = new Map();

function notifySchedulersForDir(configDir) {
    const dirKey = path.resolve(configDir || config.CONFIG_DIR);
    reminderCacheByDir.delete(dirKey);
    const set = activeSchedulersByDir.get(dirKey);
    if (set) {
        for (const fn of set) {
            try { fn(); } catch (_) {}
        }
    }
}

function listReminders(configDir = config.CONFIG_DIR) {
    try {
        const dirKey = path.resolve(configDir);
        const cached = reminderCacheByDir.get(dirKey);
        if (cached) {
            return { success: true, reminders: cached.reminders.map((r) => ({ ...r })), directory: cached.directory };
        }
        const remindersDir = ensureRemindersDirectory(configDir);
        const files = fs.readdirSync(remindersDir);
        const reminders = [];

        for (const name of files) {
            if (!name.startsWith('rem_') || !name.endsWith('.json')) continue;
            const id = name.slice(4, -5);
            const resolved = resolveContainedReminderPath(id, configDir);
            if (!resolved) continue;

            try {
                const st = fs.lstatSync(resolved.targetPath);
                if (!st.isFile() || st.isSymbolicLink() || st.size > 65536) continue;
                const parsed = readJsonFileOrBackup(resolved.targetPath, isValidStoredReminder, () => null);
                if (parsed) {
                    reminders.push(parsed);
                }
            } catch (_) {}
        }

        sortRemindersList(reminders);
        reminderCacheByDir.set(dirKey, { reminders, directory: remindersDir });
        return { success: true, reminders: reminders.map((r) => ({ ...r })), directory: remindersDir };
    } catch (err) {
        return { success: false, reminders: [], error: err.message };
    }
}

function saveReminder(payload, configDir = config.CONFIG_DIR, nowMs = Date.now()) {
    try {
        const remindersDir = ensureRemindersDirectory(configDir);
        const existingFiles = fs.readdirSync(remindersDir).filter((n) => n.startsWith('rem_') && n.endsWith('.json'));
        if (existingFiles.length >= MAX_REMINDER_FILES) {
            return { success: false, error: `Reminders limit reached (${MAX_REMINDER_FILES} maximum).` };
        }

        const id = `${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
        const sanitised = sanitiseReminderRecord({ ...payload, id }, null, nowMs);
        if (!sanitised.valid) {
            return { success: false, error: sanitised.error };
        }

        const resolved = resolveContainedReminderPath(id, configDir);
        if (!resolved) {
            return { success: false, error: 'Could not resolve reminder storage path.' };
        }

        atomicWriteFileSync(resolved.targetPath, JSON.stringify(sanitised.record, null, 2));
        notifySchedulersForDir(configDir);
        return { success: true, reminder: sanitised.record };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function updateReminder(id, patch, configDir = config.CONFIG_DIR, nowMs = Date.now()) {
    try {
        ensureRemindersDirectory(configDir);
        const resolved = resolveContainedReminderPath(id, configDir);
        if (!resolved || !fs.existsSync(resolved.targetPath)) {
            return { success: false, error: 'Reminder not found.' };
        }
        const st = fs.lstatSync(resolved.targetPath);
        if (!st.isFile() || st.isSymbolicLink() || st.size > 65536) {
            return { success: false, error: 'Reminder record is invalid or oversized.' };
        }

        const existing = readJsonFileOrBackup(resolved.targetPath, isValidStoredReminder, () => null);
        if (!existing) {
            return { success: false, error: 'Reminder record is unreadable.' };
        }

        const sanitised = sanitiseReminderRecord(patch, existing, nowMs);
        if (!sanitised.valid) {
            return { success: false, error: sanitised.error };
        }

        atomicWriteFileSync(resolved.targetPath, JSON.stringify(sanitised.record, null, 2));
        notifySchedulersForDir(configDir);
        return { success: true, reminder: sanitised.record };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function markReminderDone(id, configDir = config.CONFIG_DIR, nowMs = Date.now()) {
    return updateReminder(id, { status: 'done', triggeredAt: new Date(nowMs).toISOString() }, configDir, nowMs);
}

function deleteReminder(id, configDir = config.CONFIG_DIR) {
    try {
        ensureRemindersDirectory(configDir);
        const resolved = resolveContainedReminderPath(id, configDir);
        if (!resolved || !fs.existsSync(resolved.targetPath)) {
            return { success: false, error: 'Reminder not found.' };
        }
        const st = fs.lstatSync(resolved.targetPath);
        if (!st.isFile() || st.isSymbolicLink()) {
            return { success: false, error: 'Invalid reminder file type.' };
        }
        fs.unlinkSync(resolved.targetPath);
        notifySchedulersForDir(configDir);
        return { success: true, id };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

function checkDueReminders({
    configDir = config.CONFIG_DIR,
    nowMs = Date.now(),
    isStartupSweep = false,
    sendNotification,
    onTriggered
} = {}) {
    const listed = listReminders(configDir);
    if (!listed.success) return { triggered: [] };

    const triggered = [];
    for (const reminder of listed.reminders) {
        if (reminder.status !== 'pending') continue;
        const triggerMs = Date.parse(reminder.triggerAt);
        if (!Number.isFinite(triggerMs) || triggerMs > nowMs) continue;

        const nextStatus = isStartupSweep ? 'overdue' : 'done';
        const nowIso = new Date(nowMs).toISOString();
        const updatedRes = updateReminder(
            reminder.id,
            { status: nextStatus, triggeredAt: nowIso },
            configDir,
            nowMs
        );
        if (!updatedRes.success) continue;

        const updated = updatedRes.reminder;
        const notifyTitle = isStartupSweep
            ? `Overdue Reminder: ${updated.title}`
            : `Reminder: ${updated.title}`;
        const notifyBody = updated.message || (isStartupSweep ? 'Scheduled reminder was missed.' : 'Scheduled reminder.');

        if (typeof sendNotification === 'function') {
            try {
                sendNotification(notifyTitle, notifyBody);
            } catch (_) {}
        }

        const payload = { reminder: updated, overdue: isStartupSweep };
        triggered.push(payload);
        if (typeof onTriggered === 'function') {
            try {
                onTriggered(payload);
            } catch (_) {}
        }
    }

    return { triggered };
}

function startReminderScheduler({
    configDir = config.CONFIG_DIR,
    getMainWindow,
    sendNotification
} = {}) {
    const dirKey = path.resolve(configDir);
    let timer = null;
    let stopped = false;

    const dispatchTriggered = (payload) => {
        if (typeof getMainWindow !== 'function') return;
        try {
            const win = getMainWindow();
            if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
                win.webContents.send('reminder-triggered', payload);
            }
        } catch (_) {}
    };

    const clearScheduledTimer = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
    };

    const scheduleNext = () => {
        clearScheduledTimer();
        if (stopped) return;
        const listed = listReminders(configDir);
        if (!listed.success || !Array.isArray(listed.reminders)) return;
        let nextMs = Infinity;
        for (const r of listed.reminders) {
            if (r.status !== 'pending') continue;
            const ms = Date.parse(r.triggerAt);
            if (Number.isFinite(ms) && ms < nextMs) {
                nextMs = ms;
            }
        }
        if (!Number.isFinite(nextMs)) {
            return;
        }
        const delayMs = Math.max(1000, Math.min(nextMs - Date.now(), 24 * 60 * 60 * 1000));
        timer = setTimeout(() => {
            timer = null;
            runCheck(false);
        }, delayMs);
        if (typeof timer.unref === 'function') {
            timer.unref();
        }
    };

    const runCheck = (isStartupSweep = false) => {
        const res = checkDueReminders({
            configDir,
            isStartupSweep,
            sendNotification,
            onTriggered: dispatchTriggered
        });
        scheduleNext();
        return res;
    };

    if (!activeSchedulersByDir.has(dirKey)) {
        activeSchedulersByDir.set(dirKey, new Set());
    }
    activeSchedulersByDir.get(dirKey).add(scheduleNext);
    scheduleNext();

    return {
        runStartupSweep: () => runCheck(true),
        checkNow: () => runCheck(false),
        reschedule: () => scheduleNext(),
        hasActiveTimer: () => timer !== null,
        stop: () => {
            stopped = true;
            clearScheduledTimer();
            const set = activeSchedulersByDir.get(dirKey);
            if (set) {
                set.delete(scheduleNext);
                if (set.size === 0) activeSchedulersByDir.delete(dirKey);
            }
        }
    };
}

module.exports = {
    MAX_REMINDER_FILES,
    MAX_REMINDER_TITLE,
    MAX_REMINDER_MESSAGE,
    getRemindersDir,
    ensureRemindersDirectory,
    resolveContainedReminderPath,
    sanitiseReminderRecord,
    listReminders,
    saveReminder,
    updateReminder,
    markReminderDone,
    deleteReminder,
    checkDueReminders,
    startReminderScheduler
};
