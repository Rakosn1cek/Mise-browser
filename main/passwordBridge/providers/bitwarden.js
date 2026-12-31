// main/passwordBridge/providers/bitwarden.js
// Bitwarden CLI provider supporting rbw (auto-detected first) and official bw CLI

const { execFile } = require('node:child_process');
const { entryMatchesHost } = require('../originUtils');

const EXEC_TIMEOUT_MS = 5000;
const EXEC_MAX_BUFFER = 1024 * 1024;
const MAX_ENTRIES = 10;

function runBinary(bin, args, options = {}) {
    const execImpl = typeof options.execFileImpl === 'function' ? options.execFileImpl : execFile;
    return new Promise((resolve) => {
        execImpl(
            bin,
            args,
            {
                shell: false,
                timeout: EXEC_TIMEOUT_MS,
                maxBuffer: EXEC_MAX_BUFFER,
                windowsHide: true,
                env: options.env || process.env
            },
            (err, stdout, stderr) => {
                resolve({
                    ok: !err,
                    code: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0),
                    enoent: Boolean(err && err.code === 'ENOENT'),
                    stdout: String(stdout || ''),
                    stderr: String(stderr || '')
                });
            }
        );
    });
}

async function detectBackend(options = {}) {
    const rbwCheck = await runBinary('rbw', ['unlocked'], options);
    if (!rbwCheck.enoent) {
        return {
            backend: 'rbw',
            unlocked: rbwCheck.ok,
            raw: rbwCheck
        };
    }

    const bwCheck = await runBinary('bw', ['status'], options);
    if (!bwCheck.enoent) {
        let unlocked = false;
        let statusText = 'locked';
        try {
            const parsed = JSON.parse(bwCheck.stdout || '{}');
            statusText = String(parsed.status || 'locked');
            unlocked = statusText === 'unlocked';
        } catch (_) {}
        return {
            backend: 'bw',
            unlocked,
            statusText,
            raw: bwCheck
        };
    }

    return { backend: null, unlocked: false };
}

async function testConnection(options = {}) {
    const detected = await detectBackend(options);
    if (!detected.backend) {
        return {
            ok: false,
            backend: null,
            message: 'Neither rbw nor bw CLI was found in PATH.'
        };
    }
    if (!detected.unlocked) {
        const hint = detected.backend === 'rbw'
            ? 'rbw is locked. Run "rbw unlock" in a terminal.'
            : 'bw is locked. Unlock with "bw unlock" and set BW_SESSION.';
        return {
            ok: false,
            backend: detected.backend,
            message: hint
        };
    }
    return {
        ok: true,
        backend: detected.backend,
        message: `Connected to ${detected.backend} (vault unlocked).`
    };
}

function parseRbwListOutput(stdout) {
    const lines = String(stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const items = [];
    for (const line of lines) {
        const parts = line.split('\t');
        const id = (parts[0] || '').trim();
        const name = (parts[1] || '').trim();
        const user = (parts[2] || '').trim();
        if (id || name) {
            items.push({ id, name, user });
        }
    }
    return items;
}

function extractRbwPassword(rawStdout) {
    const text = String(rawStdout || '');
    if (!text) return '';
    try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.data && typeof parsed.data.password === 'string') {
            return parsed.data.password;
        }
        if (parsed && typeof parsed.password === 'string') {
            return parsed.password;
        }
    } catch (_) {}
    return text.replace(/\r?\n$/, '');
}

async function lookupWithRbw(target, options = {}) {
    const listRes = await runBinary('rbw', ['list', '--fields', 'id,name,user'], options);
    if (!listRes.ok) {
        return { ok: false, entries: [], error: 'rbw vault is locked or unavailable.' };
    }

    const candidates = parseRbwListOutput(listRes.stdout).filter(item => {
        if (entryMatchesHost(item.name, target.hostname)) return true;
        const lowerName = item.name.toLowerCase();
        return lowerName === target.hostname || lowerName.includes(target.hostname);
    });

    const entries = [];
    for (const item of candidates.slice(0, MAX_ENTRIES)) {
        const args = item.id ? ['get', '--raw', item.id] : ['get', '--raw', item.name];
        const detail = await runBinary('rbw', args, options);
        if (!detail.ok) continue;

        let username = item.user;
        let password = '';
        try {
            const parsed = JSON.parse(detail.stdout || '{}');
            const uris = Array.isArray(parsed?.data?.uris) ? parsed.data.uris : [];
            if (uris.length > 0 && !uris.some(u => entryMatchesHost(u?.uri || u, target.hostname))) {
                continue;
            }
            username = typeof parsed?.data?.username === 'string' ? parsed.data.username : username;
            password = typeof parsed?.data?.password === 'string' ? parsed.data.password : '';
        } catch (_) {
            password = extractRbwPassword(detail.stdout);
        }

        if (password) {
            entries.push({
                id: String(item.id || entries.length),
                label: item.name || target.hostname,
                username: String(username || ''),
                password
            });
        }
    }

    return { ok: true, entries };
}

async function lookupWithBw(target, options = {}) {
    const listRes = await runBinary('bw', ['list', 'items', '--url', target.origin], options);
    if (!listRes.ok) {
        return { ok: false, entries: [], error: 'bw vault is locked or unavailable.' };
    }

    let parsed = [];
    try {
        parsed = JSON.parse(listRes.stdout || '[]');
    } catch (_) {
        return { ok: false, entries: [], error: 'Failed to parse bw response.' };
    }
    if (!Array.isArray(parsed)) return { ok: true, entries: [] };

    const entries = [];
    for (const item of parsed) {
        if (entries.length >= MAX_ENTRIES) break;
        const login = item && item.login ? item.login : null;
        if (!login || typeof login.password !== 'string' || !login.password) continue;

        const uris = Array.isArray(login.uris) ? login.uris : [];
        if (uris.length > 0 && !uris.some(u => entryMatchesHost(u?.uri || '', target.hostname))) {
            continue;
        }

        entries.push({
            id: String(item.id || entries.length),
            label: String(item.name || target.hostname),
            username: String(login.username || ''),
            password: login.password
        });
    }

    return { ok: true, entries };
}

async function lookup(target, options = {}) {
    const detected = await detectBackend(options);
    if (!detected.backend) {
        return { ok: false, entries: [], error: 'Neither rbw nor bw CLI was found in PATH.' };
    }
    if (!detected.unlocked) {
        return { ok: false, entries: [], error: `${detected.backend} vault is locked.` };
    }
    if (detected.backend === 'rbw') {
        return lookupWithRbw(target, options);
    }
    return lookupWithBw(target, options);
}

module.exports = {
    testConnection,
    lookup,
    detectBackend
};
