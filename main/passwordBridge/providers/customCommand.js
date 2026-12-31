// main/passwordBridge/providers/customCommand.js
// Opt-in custom local command adapter for 1Password (op), pass, gopass, or Proton Pass CLI

const { execFile } = require('node:child_process');

const EXEC_TIMEOUT_MS = 5000;
const EXEC_MAX_BUFFER = 1024 * 1024;
const MAX_ENTRIES = 10;

function parseCommandArgs(rawCommand) {
    const input = String(rawCommand || '').trim();
    if (!input || input.length > 512 || /[\r\n\0]/.test(input)) {
        return null;
    }

    const tokens = [];
    let current = '';
    let quote = null;

    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (quote) {
            if (ch === quote) {
                quote = null;
            } else if (ch === '\\' && quote === '"' && i + 1 < input.length) {
                current += input[++i];
            } else {
                current += ch;
            }
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (/\s/.test(ch)) {
            if (current.length > 0) {
                tokens.push(current);
                current = '';
            }
        } else if (ch === '\\' && i + 1 < input.length) {
            current += input[++i];
        } else {
            current += ch;
        }
    }

    if (quote) return null;
    if (current.length > 0) tokens.push(current);
    if (tokens.length === 0) return null;

    return {
        bin: tokens[0],
        args: tokens.slice(1)
    };
}

function substituteTokens(args, target) {
    return args.map(arg =>
        arg
            .replaceAll('{origin}', target.origin)
            .replaceAll('{host}', target.hostname)
    );
}

function runCustomBinary(bin, args, options = {}) {
    const execImpl = typeof options.execFileImpl === 'function' ? options.execFileImpl : execFile;
    return new Promise((resolve) => {
        execImpl(
            bin,
            args,
            {
                shell: false,
                timeout: EXEC_TIMEOUT_MS,
                maxBuffer: EXEC_MAX_BUFFER,
                windowsHide: true
            },
            (err, stdout, stderr) => {
                resolve({
                    ok: !err,
                    enoent: Boolean(err && err.code === 'ENOENT'),
                    stdout: String(stdout || ''),
                    stderr: String(stderr || '')
                });
            }
        );
    });
}

function parseEntriesPayload(stdout, fallbackLabel) {
    let parsed;
    try {
        parsed = JSON.parse(String(stdout || ''));
    } catch (_) {
        return { ok: false, entries: [], error: 'Custom command did not return valid JSON.' };
    }

    const rawList = Array.isArray(parsed)
        ? parsed
        : (parsed && Array.isArray(parsed.entries) ? parsed.entries : null);

    if (!rawList) {
        return { ok: false, entries: [], error: 'Expected JSON array or { entries: [...] }.' };
    }

    const entries = [];
    for (const item of rawList) {
        if (entries.length >= MAX_ENTRIES) break;
        if (!item || typeof item !== 'object') continue;
        const password = typeof item.password === 'string' ? item.password : '';
        const username = typeof item.username === 'string' ? item.username : '';
        if (!password) continue;
        entries.push({
            id: String(item.id || entries.length),
            label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : fallbackLabel,
            username,
            password
        });
    }

    return { ok: true, entries };
}

async function testConnection(cfg, options = {}) {
    const parsed = parseCommandArgs(cfg?.password_bridge_custom_command);
    if (!parsed) {
        return { ok: false, message: 'Custom command is empty or invalid.' };
    }
    const probe = await runCustomBinary(parsed.bin, ['--version'], options);
    if (probe.enoent) {
        return { ok: false, message: `Executable "${parsed.bin}" was not found.` };
    }
    return {
        ok: true,
        message: `Executable "${parsed.bin}" is available.`
    };
}

async function lookup(target, cfg, options = {}) {
    const parsed = parseCommandArgs(cfg?.password_bridge_custom_command);
    if (!parsed) {
        return { ok: false, entries: [], error: 'Custom command is not configured.' };
    }

    const args = substituteTokens(parsed.args, target);
    const res = await runCustomBinary(parsed.bin, args, options);
    if (res.enoent) {
        return { ok: false, entries: [], error: `Executable "${parsed.bin}" was not found.` };
    }
    if (!res.ok) {
        return { ok: false, entries: [], error: 'Custom password command exited with an error.' };
    }

    return parseEntriesPayload(res.stdout, target.hostname);
}

module.exports = {
    parseCommandArgs,
    substituteTokens,
    parseEntriesPayload,
    testConnection,
    lookup
};
