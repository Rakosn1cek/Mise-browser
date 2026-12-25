// engine/quarantine.js
// Atomic 0o600 quarantine vault with POSIX exec-bit stripping and Private Mode isolation

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { scrubSensitiveUrl } = require('./urlSafety');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertValidUuid(id) {
    if (typeof id !== 'string' || !UUID_RE.test(id)) {
        const err = new Error('Invalid quarantine entry identifier.');
        err.code = 'INVALID_QUARANTINE_ID';
        throw err;
    }
}

async function stripExecBits(filePath) {
    if (process.platform === 'win32') return;
    const st = await fs.promises.stat(filePath);
    const nextMode = st.mode & ~0o111;
    if (nextMode !== st.mode) {
        await fs.promises.chmod(filePath, nextMode);
    }
}

async function moveFileAtomic0o600(srcPath, destPath) {
    try {
        await fs.promises.rename(srcPath, destPath);
        if (process.platform !== 'win32') {
            await fs.promises.chmod(destPath, 0o600);
        }
    } catch (err) {
        if (!err || err.code !== 'EXDEV') throw err;
        const tmpPath = `${destPath}.tmp-${process.pid}`;
        await fs.promises.copyFile(srcPath, tmpPath);
        const fh = await fs.promises.open(tmpPath, 'r+');
        try {
            await fh.sync();
        } finally {
            await fh.close();
        }
        if (process.platform !== 'win32') {
            await fs.promises.chmod(tmpPath, 0o600);
        }
        await fs.promises.rename(tmpPath, destPath);
        await fs.promises.unlink(srcPath);
    }
}

async function writeAtomicJson0o600(filePath, data) {
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    const body = JSON.stringify(data, null, 2);
    const fh = await fs.promises.open(tmpPath, 'w', 0o600);
    try {
        await fh.writeFile(body, 'utf8');
        await fh.sync();
    } finally {
        await fh.close();
    }
    if (process.platform !== 'win32') {
        await fs.promises.chmod(tmpPath, 0o600);
    }
    await fs.promises.rename(tmpPath, filePath);
}

function createQuarantineVault({
    vaultDir = path.join(os.homedir(), '.config', 'mise-browser', 'quarantine')
} = {}) {
    async function ensureVaultDir() {
        await fs.promises.mkdir(vaultDir, { recursive: true, mode: 0o700 });
        if (process.platform !== 'win32') {
            await fs.promises.chmod(vaultDir, 0o700);
        }
    }

    async function quarantineFile(srcPath, {
        fileName = '',
        originUrl = '',
        sha256 = '',
        verdict = 'danger',
        score = 100,
        findings = [],
        isPrivate = false
    } = {}) {
        const originalName = fileName || path.basename(srcPath);
        const scrubbedUrl = scrubSensitiveUrl(originUrl);
        const id = crypto.randomUUID();

        if (srcPath) {
            try {
                await stripExecBits(srcPath);
            } catch {
                // Ignore if source was already removed
            }
        }

        if (isPrivate === true) {
            return {
                id,
                inMemoryOnly: true,
                originalName,
                originUrl: scrubbedUrl,
                sha256,
                verdict,
                score,
                quarantinedAt: new Date().toISOString()
            };
        }

        await ensureVaultDir();

        const qPath = path.join(vaultDir, `${id}.quarantine`);
        const metaPath = path.join(vaultDir, `${id}.meta.json`);

        await moveFileAtomic0o600(srcPath, qPath);

        const compactFindings = Array.isArray(findings)
            ? findings.slice(0, 25).map((f) => ({
                ruleId: f.ruleId || '',
                name: f.name || '',
                severity: f.severity || 'Medium',
                category: f.category || ''
            }))
            : [];

        const record = {
            id,
            inMemoryOnly: false,
            originalName,
            originalPath: srcPath,
            originUrl: scrubbedUrl,
            sha256,
            verdict,
            score,
            quarantinedAt: new Date().toISOString(),
            findings: compactFindings
        };

        await writeAtomicJson0o600(metaPath, record);
        return record;
    }

    async function getQuarantineRecord(id) {
        assertValidUuid(id);
        const metaPath = path.join(vaultDir, `${id}.meta.json`);
        const raw = await fs.promises.readFile(metaPath, 'utf8');
        return JSON.parse(raw);
    }

    async function listQuarantined() {
        let names;
        try {
            names = await fs.promises.readdir(vaultDir);
        } catch (err) {
            if (err && err.code === 'ENOENT') return [];
            throw err;
        }

        const records = [];
        for (let i = 0; i < names.length; i += 1) {
            if (!names[i].endsWith('.meta.json')) continue;
            const id = names[i].slice(0, -'.meta.json'.length);
            if (!UUID_RE.test(id)) continue;
            try {
                const rec = await getQuarantineRecord(id);
                records.push(rec);
            } catch {
                // Skip unreadable or partial metadata
            }
        }
        records.sort((a, b) => String(b.quarantinedAt).localeCompare(String(a.quarantinedAt)));
        return records;
    }

    async function restoreQuarantined(id, { destPath = '', confirmed = false } = {}) {
        assertValidUuid(id);
        if (confirmed !== true) {
            const err = new Error('Explicit user confirmation is required to restore a quarantined file.');
            err.code = 'CONFIRMATION_REQUIRED';
            throw err;
        }

        const record = await getQuarantineRecord(id);
        const qPath = path.join(vaultDir, `${id}.quarantine`);
        const metaPath = path.join(vaultDir, `${id}.meta.json`);
        const target = destPath || record.originalPath;

        if (!target) {
            const err = new Error('Destination path is required to restore quarantined file.');
            err.code = 'MISSING_DEST_PATH';
            throw err;
        }

        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await moveFileAtomic0o600(qPath, target);
        await stripExecBits(target);
        await fs.promises.unlink(metaPath).catch(() => {});

        return {
            restored: true,
            id,
            destPath: target
        };
    }

    async function getQuarantineFilePath(id) {
        assertValidUuid(id);
        const record = await getQuarantineRecord(id);
        return {
            qPath: path.join(vaultDir, `${id}.quarantine`),
            record
        };
    }

    async function deleteQuarantined(id) {
        assertValidUuid(id);
        const qPath = path.join(vaultDir, `${id}.quarantine`);
        const metaPath = path.join(vaultDir, `${id}.meta.json`);
        await Promise.all([
            fs.promises.unlink(qPath).catch(() => {}),
            fs.promises.unlink(metaPath).catch(() => {})
        ]);
        return { deleted: true, id };
    }

    return {
        vaultDir,
        quarantineFile,
        listQuarantined,
        getQuarantineRecord,
        getQuarantineFilePath,
        restoreQuarantined,
        deleteQuarantined
    };
}

module.exports = {
    createQuarantineVault,
    stripExecBits
};
