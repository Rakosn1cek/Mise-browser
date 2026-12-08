// main/security/localDocuments.js
// Local filesystem document path validation, symlink canonicalisation, and policy flags

const fs = require('node:fs');
const path = require('node:path');
const { fileUrlToFsPath } = require('../urlUtils');

let allowLocalDocuments = false;

const ALLOWED_LOCAL_DOCUMENT_EXTENSIONS = new Set([
    '.html',
    '.htm',
    '.xhtml',
    '.txt',
    '.svg',
    '.pdf'
]);

const FORBIDDEN_SYSTEM_PATHS = [
    '/etc',
    '/proc',
    '/sys',
    '/dev',
    '/boot',
    '/root',
    '/bin',
    '/sbin',
    '/lib',
    '/lib64',
    '/run',
    '/var/run',
    '/var/log',
    '/var/lib',
    '/lost+found'
];

const FORBIDDEN_USR_PATHS = [
    '/usr/bin',
    '/usr/sbin',
    '/usr/lib',
    '/usr/libexec',
    '/usr/local/bin',
    '/usr/local/sbin'
];

const FORBIDDEN_CREDENTIAL_SEGMENTS = new Set([
    '.ssh',
    '.gnupg',
    '.gpg',
    '.aws',
    '.azure',
    '.kube',
    '.docker',
    '.password-store',
    '.pki',
    '.git',
    'keyrings'
]);

const MAX_LOCAL_DOCUMENT_SIZE = 100 * 1024 * 1024;

function isPdfExtension(targetPath) {
    if (!targetPath || typeof targetPath !== 'string') return false;
    try {
        const cleanPath = targetPath.split('?')[0].split('#')[0];
        const ext = path.extname(cleanPath).toLowerCase();
        return ext === '.pdf';
    } catch (e) {
        return false;
    }
}

function setAllowLocalDocuments(enabled) {
    allowLocalDocuments = enabled === true;
}

function getAllowLocalDocuments() {
    return allowLocalDocuments;
}

function validateLocalDocumentPath(inputPath) {
    if (!inputPath || typeof inputPath !== 'string' || inputPath.length === 0 || inputPath.length > 4096) {
        return { allowed: false, reason: 'invalid_input' };
    }
    if (inputPath.includes('\0') || inputPath.includes('%00')) {
        return { allowed: false, reason: 'null_byte' };
    }

    let filePath = inputPath.trim();
    if (/^file:\/\//i.test(filePath)) {
        const converted = fileUrlToFsPath(filePath);
        if (converted !== null) {
            filePath = converted;
        } else {
            try {
                filePath = new URL(filePath).pathname;
            } catch (_) {
                filePath = filePath.replace(/^file:\/\//i, '');
            }
        }
    }
    if (process.platform !== 'win32') {
        filePath = filePath.replace(/\\/g, '/');
    }

    // Decode URL encoding iteratively to neutralise multi-level percent encoding
    let prevPath = '';
    let decodeAttempts = 0;
    while (filePath !== prevPath && decodeAttempts < 3) {
        prevPath = filePath;
        try {
            filePath = decodeURIComponent(filePath);
        } catch (_) {
            break;
        }
        decodeAttempts++;
    }

    // Extension validation
    const cleanPath = filePath.split('?')[0].split('#')[0];
    const ext = path.extname(cleanPath).toLowerCase();
    if (!ALLOWED_LOCAL_DOCUMENT_EXTENSIONS.has(ext)) {
        return { allowed: false, reason: 'unsupported_extension' };
    }

    // Path resolution and symlink canonicalisation
    let resolvedPath = path.resolve(cleanPath);
    if (fs.existsSync(resolvedPath)) {
        try {
            resolvedPath = fs.realpathSync(resolvedPath);
        } catch (_) {
            return { allowed: false, reason: 'unresolvable_path' };
        }

        const resolvedExt = path.extname(resolvedPath).toLowerCase();
        if (!ALLOWED_LOCAL_DOCUMENT_EXTENSIONS.has(resolvedExt)) {
            return { allowed: false, reason: 'unsupported_extension' };
        }

        try {
            const stats = fs.statSync(resolvedPath);
            if (!stats.isFile()) {
                return { allowed: false, reason: 'not_a_file' };
            }
            if (stats.size > MAX_LOCAL_DOCUMENT_SIZE) {
                return { allowed: false, reason: 'file_too_large' };
            }
            if (stats.size > 0) {
                let fd;
                try {
                    fd = fs.openSync(resolvedPath, 'r');
                    const buf = Buffer.alloc(4);
                    const bytesRead = fs.readSync(fd, buf, 0, 4, 0);
                    if (bytesRead >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
                        return { allowed: false, reason: 'executable_binary' };
                    }
                    if (bytesRead >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) {
                        return { allowed: false, reason: 'executable_binary' };
                    }
                } finally {
                    if (fd !== undefined) fs.closeSync(fd);
                }
            }
        } catch (_) {
            return { allowed: false, reason: 'stat_failed' };
        }
    }

    // Reject hidden files
    const basename = path.basename(resolvedPath);
    if (basename.startsWith('.')) {
        return { allowed: false, reason: 'hidden_file' };
    }

    // Reject forbidden system root paths
    for (const sysPrefix of FORBIDDEN_SYSTEM_PATHS) {
        if (resolvedPath === sysPrefix || resolvedPath.startsWith(sysPrefix + path.sep)) {
            return { allowed: false, reason: 'forbidden_system_path' };
        }
    }

    // Reject forbidden executable directories under /usr
    for (const usrPrefix of FORBIDDEN_USR_PATHS) {
        if (resolvedPath === usrPrefix || resolvedPath.startsWith(usrPrefix + path.sep)) {
            return { allowed: false, reason: 'forbidden_system_path' };
        }
    }

    // Reject sensitive credential and configuration segments
    const normalised = path.normalize(resolvedPath);
    const segments = normalised.split(path.sep).filter(Boolean);
    for (const seg of segments) {
        if (FORBIDDEN_CREDENTIAL_SEGMENTS.has(seg.toLowerCase())) {
            return { allowed: false, reason: 'forbidden_credential_store' };
        }
    }

    // Reject browser configuration and storage directories across any user profile
    for (let i = 0; i < segments.length - 1; i++) {
        if (segments[i] === '.config') {
            const nextSeg = segments[i + 1].toLowerCase();
            if (['mise-browser', 'google-chrome', 'chromium', 'bravesoftware', 'librewolf'].includes(nextSeg)) {
                return { allowed: false, reason: 'forbidden_browser_config' };
            }
        }
        if (segments[i] === '.local' && segments[i + 1] === 'share' && i + 2 < segments.length && segments[i + 2] === 'keyrings') {
            return { allowed: false, reason: 'forbidden_credential_store' };
        }
    }
    if (segments.some(s => s.toLowerCase() === '.mozilla')) {
        return { allowed: false, reason: 'forbidden_browser_store' };
    }

    try {
        const home = process.env.HOME || process.env.USERPROFILE || '';
        if (home) {
            const browserConfig = path.join(home, '.config', 'mise-browser');
            if (resolvedPath === browserConfig || resolvedPath.startsWith(browserConfig + path.sep)) {
                return { allowed: false, reason: 'forbidden_browser_config' };
            }
        }
    } catch (_) {}

    return { allowed: true, reason: '', resolvedPath };
}

function isAllowedLocalDocumentUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim();
    const cleanLower = trimmed.toLowerCase();
    if (!cleanLower.startsWith('file:') && !trimmed.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(trimmed)) return false;

    // PDFs are permissible local documents via built-in PDF viewer
    if (isPdfExtension(url)) {
        const val = validateLocalDocumentPath(url);
        return val.allowed && isPdfExtension(val.resolvedPath);
    }

    if (!allowLocalDocuments) return false;
    const val = validateLocalDocumentPath(url);
    return val.allowed;
}

async function preflightLocalDocument(filePath, opts = {}) {
    const val = validateLocalDocumentPath(filePath);
    if (!val.allowed) return { allowed: false, reason: val.reason };
    const cfg = typeof opts.loadBrowserConfig === 'function' ? opts.loadBrowserConfig() : {};
    if (!cfg || cfg.sentinel_enabled !== true) {
        return { allowed: true, skipped: true, resolvedPath: val.resolvedPath };
    }
    const hooks = require('../sentinel/hooks');
    return hooks.preflightLocalDocument(filePath, {
        ...opts,
        validateLocalDocumentPath,
        getAllowLocalDocuments
    });
}

module.exports = {
    ALLOWED_LOCAL_DOCUMENT_EXTENSIONS,
    isPdfExtension,
    setAllowLocalDocuments,
    getAllowLocalDocuments,
    validateLocalDocumentPath,
    isAllowedLocalDocumentUrl,
    preflightLocalDocument
};
