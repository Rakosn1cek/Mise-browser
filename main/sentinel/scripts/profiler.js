// engine/scripts/profiler.js
// Language profile detection via extension, shebang, and syntax heuristics

'use strict';

const path = require('node:path');

const PROFILES = {
    javascript: {
        name: 'javascript',
        entropyThreshold: 5.2,
        minEntropyBytes: 64,
        skipMinifiedLength: 1000
    },
    html: {
        name: 'html',
        entropyThreshold: 5.4,
        minEntropyBytes: 96,
        skipMinifiedLength: 1000
    },
    shell: {
        name: 'shell',
        entropyThreshold: 5.2,
        minEntropyBytes: 64,
        skipMinifiedLength: 0
    },
    powershell: {
        name: 'powershell',
        entropyThreshold: 5.2,
        minEntropyBytes: 64,
        skipMinifiedLength: 0
    },
    python: {
        name: 'python',
        entropyThreshold: 5.2,
        minEntropyBytes: 64,
        skipMinifiedLength: 0
    },
    batch: {
        name: 'batch',
        entropyThreshold: 5.2,
        minEntropyBytes: 64,
        skipMinifiedLength: 0
    },
    macos: {
        name: 'macos',
        entropyThreshold: 5.2,
        minEntropyBytes: 64,
        skipMinifiedLength: 0
    },
    generic: {
        name: 'generic',
        entropyThreshold: 5.5,
        minEntropyBytes: 64,
        skipMinifiedLength: 0
    }
};

const EXT_TO_PROFILE = {
    '.js': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.ts': 'javascript',
    '.jsx': 'javascript',
    '.html': 'html',
    '.htm': 'html',
    '.xhtml': 'html',
    '.svg': 'html',
    '.hta': 'html',
    '.sh': 'shell',
    '.bash': 'shell',
    '.zsh': 'shell',
    '.fish': 'shell',
    '.install': 'shell',
    '.ps1': 'powershell',
    '.psm1': 'powershell',
    '.psd1': 'powershell',
    '.py': 'python',
    '.pyw': 'python',
    '.bat': 'batch',
    '.cmd': 'batch',
    '.vbs': 'batch',
    '.wsf': 'batch',
    '.command': 'macos',
    '.applescript': 'macos',
    '.scpt': 'macos',
    '.plist': 'macos'
};

function detectProfile(text, fileName = '') {
    const base = path.basename(String(fileName || ''));
    const lowerBase = base.toLowerCase();

    if (lowerBase === 'pkgbuild') return 'shell';

    const ext = path.extname(lowerBase);
    if (ext && EXT_TO_PROFILE[ext]) {
        return EXT_TO_PROFILE[ext];
    }

    const head = String(text || '').slice(0, 512);
    if (head.startsWith('#!')) {
        const firstLine = head.split(/\r?\n/, 1)[0].toLowerCase();
        if (/\b(bash|sh|zsh|dash|ksh|fish|ash)\b/.test(firstLine)) return 'shell';
        if (/\bpython[23]?\b/.test(firstLine)) return 'python';
        if (/\b(node|deno|bun)\b/.test(firstLine)) return 'javascript';
        if (/\b(pwsh|powershell)\b/.test(firstLine)) return 'powershell';
        if (/\bosascript\b/.test(firstLine)) return 'macos';
    }

    const trimmed = head.trimStart().toLowerCase();
    if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html') || trimmed.includes('<script')) {
        return 'html';
    }
    if (/\b(invoke-expression|invoke-webrequest|set-mppreference|-encodedcommand)\b/i.test(head)) {
        return 'powershell';
    }
    if (/^\s*(import\s+[a-z0-9_]+|from\s+[a-z0-9_.]+\s+import\s+|def\s+[a-z0-9_]+\s*\()/m.test(head)) {
        return 'python';
    }
    if (/^\s*(const|let|var|export|import)\s+|^#!\/usr\/bin\/env\s+node/m.test(head)) {
        return 'javascript';
    }
    if (/^\s*(@echo\s+off|setlocal\b)/im.test(head) || /\b(?:createobject\s*\(|wscript\.shell|msxml2\.xmlhttp|strreverse\s*\()/i.test(head) || /(?:[A-Za-z0-9]\^){3,}[A-Za-z0-9]/.test(head)) {
        return 'batch';
    }
    if (/\bdo\s+shell\s+script\b|\bdisplay\s+dialog\b[^\n]*\bwith\s+hidden\s+answer\b|\bxattr\s+[^\n]*com\.apple\.quarantine\b/i.test(head)) {
        return 'macos';
    }

    return 'generic';
}

module.exports = {
    PROFILES,
    detectProfile
};
