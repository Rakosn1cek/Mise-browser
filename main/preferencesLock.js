// main/preferencesLock.js
// Local password-lockable Preferences state, scryptSync hashing, and session unlock guard

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { atomicWriteFileSync } = require('./atomicFile');

const LOCKABLE_SECTIONS = Object.freeze(['privacy', 'permissions']);

const PRIVACY_LOCKED_KEYS = new Set([
    'blocked_domains',
    'trusted_domains',
    'threat_protection',
    'threat_shield_tier',
    'doh_provider',
    'doh_custom_url',
    'webrtc_policy',
    'allow_local_certificates',
    'allow_local_documents',
    'trusted_certificates',
    'filter_lists',
    'translation_enabled',
    'mobile_sync_enabled',
    'mobile_sync_bind_address',
    'mobile_sync_history',
    'mobile_sync_inbox_mode',
    'proxy_settings'
]);

const PERMISSIONS_LOCKED_KEYS = new Set([
    'global_notifications_enabled'
]);

const SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1 });
const SCRYPT_KEYLEN = 64;
const PASSWORD_MIN_LEN = 4;
const PASSWORD_MAX_LEN = 256;
const IDLE_TIMEOUT_MIN = 0;
const IDLE_TIMEOUT_MAX = 120;

let lockPathOverride = null;
let sessionUnlocked = false;
let idleTimer = null;

function resolveConfigDir() {
    try {
        const electron = require('electron');
        if (electron && electron.app && typeof electron.app.getPath === 'function') {
            return path.join(electron.app.getPath('home'), '.config', 'mise-browser');
        }
    } catch (_) {}
    const home = process.env.HOME || process.env.USERPROFILE || '';
    return path.join(home, '.config', 'mise-browser');
}

function getLockFilePath() {
    if (typeof lockPathOverride === 'string' && lockPathOverride.trim()) {
        return lockPathOverride.trim();
    }
    return path.join(resolveConfigDir(), 'preferences-lock.json');
}

function isValidPasswordInput(password) {
    return typeof password === 'string' &&
        password.length >= PASSWORD_MIN_LEN &&
        password.length <= PASSWORD_MAX_LEN;
}

function normalizeSections(sections) {
    const src = (sections && typeof sections === 'object' && !Array.isArray(sections)) ? sections : {};
    return {
        privacy: src.privacy !== undefined ? Boolean(src.privacy) : true,
        permissions: src.permissions !== undefined ? Boolean(src.permissions) : true
    };
}

function normalizeIdleTimeout(minutes) {
    if (minutes === undefined || minutes === null || minutes === '') return 15;
    const num = Number(minutes);
    if (!Number.isFinite(num)) return 15;
    return Math.max(IDLE_TIMEOUT_MIN, Math.min(IDLE_TIMEOUT_MAX, Math.round(num)));
}

function hashPassword(password, saltHex = crypto.randomBytes(16).toString('hex')) {
    const derived = crypto.scryptSync(password, saltHex, SCRYPT_KEYLEN, SCRYPT_PARAMS);
    return {
        salt: saltHex,
        hash: derived.toString('hex'),
        scrypt: { ...SCRYPT_PARAMS }
    };
}

function verifyPassword(password, record) {
    if (typeof password !== 'string' || !record || typeof record !== 'object') return false;
    if (typeof record.salt !== 'string' || typeof record.hash !== 'string' || !record.salt || !record.hash) {
        return false;
    }
    const params = (record.scrypt && typeof record.scrypt === 'object') ? record.scrypt : SCRYPT_PARAMS;
    const N = Number.isInteger(params.N) ? params.N : SCRYPT_PARAMS.N;
    const r = Number.isInteger(params.r) ? params.r : SCRYPT_PARAMS.r;
    const p = Number.isInteger(params.p) ? params.p : SCRYPT_PARAMS.p;

    let expectedBuf;
    let actualBuf;
    try {
        expectedBuf = Buffer.from(record.hash, 'hex');
        if (expectedBuf.length === 0) return false;
        actualBuf = crypto.scryptSync(password, record.salt, expectedBuf.length, { N, r, p });
    } catch (_) {
        return false;
    }

    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function readLockRecord(targetPath = getLockFilePath()) {
    try {
        if (!fs.existsSync(targetPath)) return null;
        const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        if (parsed.version !== 1 || parsed.enabled !== true) return null;
        if (typeof parsed.salt !== 'string' || typeof parsed.hash !== 'string') return null;
        return {
            version: 1,
            enabled: true,
            salt: parsed.salt,
            hash: parsed.hash,
            scrypt: parsed.scrypt || { ...SCRYPT_PARAMS },
            sections: normalizeSections(parsed.sections),
            idleTimeoutMinutes: normalizeIdleTimeout(parsed.idleTimeoutMinutes),
            updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now()
        };
    } catch (_) {
        return null;
    }
}

function writeLockRecord(record, targetPath = getLockFilePath()) {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    atomicWriteFileSync(targetPath, JSON.stringify(record, null, 2), { mode: 0o600 });
}

function clearIdleTimer() {
    if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
    }
}

function scheduleIdleTimer(minutes) {
    clearIdleTimer();
    const mins = normalizeIdleTimeout(minutes);
    if (!sessionUnlocked || mins <= 0) return;
    idleTimer = setTimeout(() => {
        sessionUnlocked = false;
        idleTimer = null;
    }, mins * 60 * 1000);
    if (idleTimer && typeof idleTimer.unref === 'function') {
        idleTimer.unref();
    }
}

function touchActivity() {
    if (!sessionUnlocked) return;
    const record = readLockRecord();
    if (!record) {
        sessionUnlocked = false;
        clearIdleTimer();
        return;
    }
    scheduleIdleTimer(record.idleTimeoutMinutes);
}

function isLockEnabled() {
    return readLockRecord() !== null;
}

function getLockStatus() {
    const record = readLockRecord();
    if (!record) {
        sessionUnlocked = false;
        clearIdleTimer();
        return {
            enabled: false,
            unlocked: true,
            sections: { privacy: false, permissions: false },
            idleTimeoutMinutes: 15
        };
    }
    return {
        enabled: true,
        unlocked: Boolean(sessionUnlocked),
        sections: { ...record.sections },
        idleTimeoutMinutes: record.idleTimeoutMinutes
    };
}

function isSectionLocked(section) {
    if (!LOCKABLE_SECTIONS.includes(section)) return false;
    const record = readLockRecord();
    if (!record) return false;
    if (!record.sections[section]) return false;
    return !sessionUnlocked;
}

function isConfigKeyLocked(key) {
    if (typeof key !== 'string') return false;
    if (PRIVACY_LOCKED_KEYS.has(key)) {
        return isSectionLocked('privacy');
    }
    if (PERMISSIONS_LOCKED_KEYS.has(key)) {
        return isSectionLocked('permissions');
    }
    return false;
}

function setupLock({ password, sections, idleTimeoutMinutes } = {}) {
    if (readLockRecord() !== null) {
        return { success: false, error: 'Preferences lock is already enabled.' };
    }
    if (!isValidPasswordInput(password)) {
        return { success: false, error: `Password must be between ${PASSWORD_MIN_LEN} and ${PASSWORD_MAX_LEN} characters.` };
    }
    const cleanSections = normalizeSections(sections);
    if (!cleanSections.privacy && !cleanSections.permissions) {
        return { success: false, error: 'Select at least one section to lock.' };
    }

    const { salt, hash, scrypt } = hashPassword(password);
    const record = {
        version: 1,
        enabled: true,
        salt,
        hash,
        scrypt,
        sections: cleanSections,
        idleTimeoutMinutes: normalizeIdleTimeout(idleTimeoutMinutes),
        updatedAt: Date.now()
    };

    try {
        writeLockRecord(record);
    } catch (err) {
        return { success: false, error: err && err.message ? err.message : 'Failed to save lock configuration.' };
    }

    sessionUnlocked = false;
    clearIdleTimer();
    return { success: true, status: getLockStatus() };
}

function unlock(password) {
    const record = readLockRecord();
    if (!record) {
        return { success: true, status: getLockStatus() };
    }
    if (!verifyPassword(password, record)) {
        return { success: false, error: 'Incorrect password.' };
    }
    sessionUnlocked = true;
    scheduleIdleTimer(record.idleTimeoutMinutes);
    return { success: true, status: getLockStatus() };
}

function lock() {
    sessionUnlocked = false;
    clearIdleTimer();
    return { success: true, status: getLockStatus() };
}

function updateLockSettings({ currentPassword, newPassword, sections, idleTimeoutMinutes } = {}) {
    const record = readLockRecord();
    if (!record) {
        return { success: false, error: 'Preferences lock is not enabled.' };
    }
    if (!verifyPassword(currentPassword, record)) {
        return { success: false, error: 'Incorrect current password.' };
    }

    const nextSections = sections !== undefined ? normalizeSections(sections) : { ...record.sections };
    if (!nextSections.privacy && !nextSections.permissions) {
        return { success: false, error: 'Select at least one section to lock.' };
    }

    let nextSalt = record.salt;
    let nextHash = record.hash;
    let nextScrypt = record.scrypt;

    if (typeof newPassword === 'string' && newPassword.length > 0) {
        if (!isValidPasswordInput(newPassword)) {
            return { success: false, error: `Password must be between ${PASSWORD_MIN_LEN} and ${PASSWORD_MAX_LEN} characters.` };
        }
        const hashed = hashPassword(newPassword);
        nextSalt = hashed.salt;
        nextHash = hashed.hash;
        nextScrypt = hashed.scrypt;
    }

    const nextIdle = idleTimeoutMinutes !== undefined
        ? normalizeIdleTimeout(idleTimeoutMinutes)
        : record.idleTimeoutMinutes;

    const updated = {
        version: 1,
        enabled: true,
        salt: nextSalt,
        hash: nextHash,
        scrypt: nextScrypt,
        sections: nextSections,
        idleTimeoutMinutes: nextIdle,
        updatedAt: Date.now()
    };

    try {
        writeLockRecord(updated);
    } catch (err) {
        return { success: false, error: err && err.message ? err.message : 'Failed to update lock configuration.' };
    }

    if (sessionUnlocked) {
        scheduleIdleTimer(nextIdle);
    }
    return { success: true, status: getLockStatus() };
}

function disableLock(currentPassword) {
    const record = readLockRecord();
    if (!record) {
        sessionUnlocked = false;
        clearIdleTimer();
        return { success: true, status: getLockStatus() };
    }
    if (!verifyPassword(currentPassword, record)) {
        return { success: false, error: 'Incorrect password.' };
    }

    const targetPath = getLockFilePath();
    try {
        if (fs.existsSync(targetPath)) {
            fs.unlinkSync(targetPath);
        }
    } catch (err) {
        return { success: false, error: err && err.message ? err.message : 'Failed to remove lock configuration.' };
    }

    sessionUnlocked = false;
    clearIdleTimer();
    return { success: true, status: getLockStatus() };
}

function registerPreferencesLockIpc(ipcMain) {
    ipcMain.handle('preferences-lock:get-status', async () => {
        return getLockStatus();
    });

    ipcMain.handle('preferences-lock:setup', async (_event, payload) => {
        return setupLock(payload || {});
    });

    ipcMain.handle('preferences-lock:update', async (_event, payload) => {
        return updateLockSettings(payload || {});
    });

    ipcMain.handle('preferences-lock:disable', async (_event, currentPassword) => {
        return disableLock(currentPassword);
    });

    ipcMain.handle('preferences-lock:unlock', async (_event, password) => {
        return unlock(password);
    });

    ipcMain.handle('preferences-lock:lock', async () => {
        return lock();
    });
}

function setLockPathForTesting(customPath) {
    lockPathOverride = (typeof customPath === 'string' && customPath.trim()) ? customPath.trim() : null;
    sessionUnlocked = false;
    clearIdleTimer();
}

function resetLockStateForTesting() {
    sessionUnlocked = false;
    clearIdleTimer();
}

module.exports = {
    LOCKABLE_SECTIONS,
    PRIVACY_LOCKED_KEYS,
    PERMISSIONS_LOCKED_KEYS,
    hashPassword,
    verifyPassword,
    isLockEnabled,
    getLockStatus,
    isSectionLocked,
    isConfigKeyLocked,
    setupLock,
    unlock,
    lock,
    touchActivity,
    updateLockSettings,
    disableLock,
    registerPreferencesLockIpc,
    setLockPathForTesting,
    resetLockStateForTesting
};
