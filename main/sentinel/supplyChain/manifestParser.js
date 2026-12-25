// main/sentinel/supplyChain/manifestParser.js
// Pure-JS supply-chain parsers for package.json, requirements.txt, and Cargo.toml

'use strict';

const path = require('node:path');
const { analyseScript } = require('../scripts/index');
const { scanPackagesForTyposquats } = require('./typosquat');
const { analysePkgbuild, analyseAurInstall } = require('./pkgbuildParser');

const LIFECYCLE_HOOKS = [
    'preinstall',
    'install',
    'postinstall',
    'prepare',
    'preuninstall',
    'prepublish',
    'prepublishOnly'
];

const BENIGN_HOOK_RE = /^(?:husky(?:\s+install)?|patch-package|tsc(?:\s|$)|node-gyp\s+rebuild|electron-builder\s+install-app-deps|prisma\s+generate|npm\s+run\s+build|yarn\s+build|pnpm\s+build|svelte-kit\s+sync|nuxt\s+prepare|next\s+telemetry\s+disable|lerna\s+bootstrap|is-ci\s+\|\|\s+husky)(?:\s|$)/i;
const INLINE_EXEC_RE = /\b(?:node\s+-[ep]|python[23]?\s+-c|perl\s+-e|ruby\s+-e|sh\s+-c|bash\s+-c|powershell(?:\.exe)?|pwsh|cmd(?:\.exe)?\s+\/c)\b/i;
const REMOTE_URL_RE = /https?:\/\/[^\s'"]+/i;
const REMOTE_DEP_RE = /^(?:https?:\/\/|git\+https?:\/\/|git\+ssh:\/\/|git:\/\/|github:|gitlab:|bitbucket:)/i;
const ARCHIVE_DEP_RE = /\.(?:tgz|tar\.gz)(?:$|[?#])/i;
const LOCAL_DEP_RE = /^(?:file:|link:)/i;

const TRUSTED_PYPI_HOSTS = new Set(['pypi.org', 'files.pythonhosted.org', 'pypi.python.org']);

function getCleanBasename(fileName) {
    const raw = String(fileName || '');
    const lastSegment = raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1) : raw;
    return path.basename(lastSegment).toLowerCase();
}

function detectManifestType(text, fileName = '') {
    const base = getCleanBasename(fileName);
    if (base === 'package.json') return 'package.json';
    if (base === 'cargo.toml') return 'Cargo.toml';
    if (base === 'requirements.txt' || base === 'constraints.txt' || /requirements.*\.txt$/.test(base)) {
        return 'requirements.txt';
    }
    if (base === 'pkgbuild') return 'PKGBUILD';
    if (base.endsWith('.install')) return 'aur-install';

    if (typeof text === 'string' && (!base || base === 'snippet.txt' || base === 'snippet.sh')) {
        const trimmed = text.trim();
        if (trimmed.startsWith('{') && /"(?:dependencies|devDependencies|scripts)"\s*:/.test(trimmed)) {
            return 'package.json';
        }
        if (/^\s*\[package\]/m.test(trimmed) && /^\s*\[(?:dev-|build-)?dependencies\]/m.test(trimmed)) {
            return 'Cargo.toml';
        }
        if (/^\s*pkgname=/m.test(trimmed) && /^\s*pkgver=/m.test(trimmed) && (/^\s*source(?:_[A-Za-z0-9_]+)?=\(/m.test(trimmed) || /^\s*package(?:_[A-Za-z0-9_]+)?\s*\(\)/m.test(trimmed))) {
            return 'PKGBUILD';
        }
        if (/^\s*(?:pre|post)_(?:install|upgrade|remove)\s*\(\)/m.test(trimmed)) {
            return 'aur-install';
        }
    }

    return null;
}

function mergeLayers(target, layers) {
    if (!Array.isArray(layers)) return;
    for (let i = 0; i < layers.length; i += 1) {
        target.push(layers[i]);
    }
}

function analysePackageJson(text, { fileName = 'package.json' } = {}) {
    const findings = [];
    const decodedLayers = [];
    const packages = [];

    let pkg;
    try {
        pkg = JSON.parse(String(text || ''));
    } catch {
        return { manifestType: 'package.json', findings, decodedLayers, packages };
    }
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
        return { manifestType: 'package.json', findings, decodedLayers, packages };
    }

    const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
    for (let i = 0; i < LIFECYCLE_HOOKS.length; i += 1) {
        const hook = LIFECYCLE_HOOKS[i];
        const cmd = scripts[hook];
        if (typeof cmd !== 'string' || !cmd.trim()) continue;

        const trimmedCmd = cmd.trim();
        const isBenign = BENIGN_HOOK_RE.test(trimmedCmd);
        const shellRes = analyseScript(trimmedCmd, {
            profile: 'shell',
            fileName: `${fileName}:scripts.${hook}`
        });

        for (let k = 0; k < shellRes.findings.length; k += 1) {
            findings.push(shellRes.findings[k]);
        }
        mergeLayers(decodedLayers, shellRes.decodedLayers);

        if (shellRes.findings.length > 0) {
            findings.push({
                ruleId: 'SENTINEL-SC-001',
                name: `Malicious npm Lifecycle Script (${hook})`,
                category: 'supply-chain',
                severity: 'High',
                stage: 'execution',
                line: 1,
                explanation: `package.json "${hook}" hook runs a suspicious shell command flagged by AST analysis.`,
                snippet: `${hook}: ${trimmedCmd.slice(0, 120)}`
            });
        } else if (!isBenign && (INLINE_EXEC_RE.test(trimmedCmd) || REMOTE_URL_RE.test(trimmedCmd))) {
            findings.push({
                ruleId: 'SENTINEL-SC-002',
                name: `Suspicious npm Lifecycle Script (${hook})`,
                category: 'supply-chain',
                severity: 'Medium',
                stage: 'execution',
                line: 1,
                explanation: `package.json "${hook}" hook invokes inline code execution or references a remote URL on install.`,
                snippet: `${hook}: ${trimmedCmd.slice(0, 120)}`
            });
        }

        if (/(?:^|\s)\.\.[/\\]/.test(trimmedCmd) || /(?:^|\s)\.[\\/]\./.test(trimmedCmd)) {
            findings.push({
                ruleId: 'SENTINEL-SC-004',
                name: `Hidden or Traversal Path in npm Script (${hook})`,
                category: 'supply-chain',
                severity: 'Medium',
                stage: 'staging',
                line: 1,
                explanation: `package.json "${hook}" hook references a parent traversal or hidden dotfile path.`,
                snippet: `${hook}: ${trimmedCmd.slice(0, 120)}`
            });
        }
    }

    const depSections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
    for (let s = 0; s < depSections.length; s += 1) {
        const secName = depSections[s];
        const sec = pkg[secName];
        if (!sec || typeof sec !== 'object' || Array.isArray(sec)) continue;

        for (const [depName, spec] of Object.entries(sec)) {
            packages.push({ ecosystem: 'npm', name: depName, line: 1 });
            if (typeof spec !== 'string') continue;
            const trimmedSpec = spec.trim();
            if (REMOTE_DEP_RE.test(trimmedSpec) || ARCHIVE_DEP_RE.test(trimmedSpec)) {
                findings.push({
                    ruleId: 'SENTINEL-SC-003',
                    name: `Direct URL or VCS Dependency (${depName})`,
                    category: 'supply-chain',
                    severity: 'High',
                    stage: 'staging',
                    line: 1,
                    explanation: `Dependency "${depName}" in ${secName} resolves from an external URL or VCS repository instead of a versioned registry.`,
                    snippet: `"${depName}": "${trimmedSpec.slice(0, 120)}"`
                });
            } else if (LOCAL_DEP_RE.test(trimmedSpec)) {
                findings.push({
                    ruleId: 'SENTINEL-SC-003',
                    name: `Local Path Dependency (${depName})`,
                    category: 'supply-chain',
                    severity: 'Medium',
                    stage: 'staging',
                    line: 1,
                    explanation: `Dependency "${depName}" in ${secName} resolves from a local filesystem path.`,
                    snippet: `"${depName}": "${trimmedSpec.slice(0, 120)}"`
                });
            }
        }
    }

    for (const overrideKey of ['overrides', 'resolutions']) {
        const map = pkg[overrideKey];
        if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
        for (const [depName, spec] of Object.entries(map)) {
            if (typeof spec === 'string' && REMOTE_DEP_RE.test(spec.trim())) {
                findings.push({
                    ruleId: 'SENTINEL-SC-004',
                    name: `Remote URL in Dependency ${overrideKey} (${depName})`,
                    category: 'supply-chain',
                    severity: 'Medium',
                    stage: 'staging',
                    line: 1,
                    explanation: `${overrideKey} redirects "${depName}" to an external URL or VCS source.`,
                    snippet: `"${depName}": "${spec.trim().slice(0, 120)}"`
                });
            }
        }
    }

    const typoFindings = scanPackagesForTyposquats(packages, { fileName });
    for (let i = 0; i < typoFindings.length; i += 1) {
        findings.push(typoFindings[i]);
    }

    return { manifestType: 'package.json', findings, decodedLayers, packages };
}

function isTrustedPyPiUrl(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        return parsed.protocol === 'https:' && TRUSTED_PYPI_HOSTS.has(parsed.hostname.toLowerCase());
    } catch {
        return false;
    }
}

function analyseRequirementsTxt(text, { fileName = 'requirements.txt' } = {}) {
    const findings = [];
    const packages = [];
    const rawLines = String(text || '').split(/\r?\n/);

    const logicalLines = [];
    let buf = '';
    let startLine = 1;
    for (let i = 0; i < rawLines.length; i += 1) {
        const stripped = rawLines[i].replace(/(?:^|\s)#.*$/, '').trim();
        if (!buf) startLine = i + 1;
        if (!stripped) {
            if (buf) {
                logicalLines.push({ text: buf.trim(), line: startLine });
                buf = '';
            }
            continue;
        }
        if (stripped.endsWith('\\')) {
            buf += `${stripped.slice(0, -1)} `;
        } else {
            buf += stripped;
            logicalLines.push({ text: buf.trim(), line: startLine });
            buf = '';
        }
    }
    if (buf.trim()) {
        logicalLines.push({ text: buf.trim(), line: startLine });
    }

    for (let i = 0; i < logicalLines.length; i += 1) {
        const { text: entry, line } = logicalLines[i];

        const indexMatch = /^(?:--index-url|-i|--extra-index-url|--find-links|-f)\s*=?\s*(\S+)/i.exec(entry);
        if (indexMatch) {
            const target = indexMatch[1];
            if (!isTrustedPyPiUrl(target)) {
                findings.push({
                    ruleId: 'SENTINEL-SC-007',
                    name: 'Custom Python Package Index Override',
                    category: 'supply-chain',
                    severity: 'High',
                    stage: 'staging',
                    line,
                    explanation: `requirements.txt specifies a non-PyPI index or link source (${target}), enabling dependency confusion hijacking.`,
                    snippet: entry.slice(0, 120)
                });
            }
            continue;
        }

        if (/^--trusted-host\b/i.test(entry)) {
            findings.push({
                ruleId: 'SENTINEL-SC-007',
                name: 'Insecure Python Trusted Host Flag',
                category: 'supply-chain',
                severity: 'High',
                stage: 'staging',
                line,
                explanation: 'requirements.txt disables TLS verification for a package host via --trusted-host.',
                snippet: entry.slice(0, 120)
            });
            continue;
        }

        const editableMatch = /^(?:-e|--editable)\s+(.+)$/i.exec(entry);
        if (editableMatch) {
            const target = editableMatch[1].trim();
            const isRemote = /^(?:https?:\/\/|git\+|hg\+|svn\+|bzr\+)/i.test(target);
            findings.push({
                ruleId: isRemote ? 'SENTINEL-SC-005' : 'SENTINEL-SC-006',
                name: isRemote ? 'Editable VCS/URL Python Requirement' : 'Editable Local Path Python Requirement',
                category: 'supply-chain',
                severity: isRemote ? 'High' : 'Medium',
                stage: 'staging',
                line,
                explanation: `Editable requirement "${target}" executes setup.py or build hooks from an unpinned source.`,
                snippet: entry.slice(0, 120)
            });
            continue;
        }

        if (/^(?:-r|--requirement|-c|--constraint)\b/i.test(entry)) {
            continue;
        }

        if (
            /^(?:https?:\/\/|git\+|hg\+|svn\+|bzr\+)/i.test(entry) ||
            /@\s*(?:https?:\/\/|git\+|hg\+|svn\+|bzr\+)/i.test(entry)
        ) {
            findings.push({
                ruleId: 'SENTINEL-SC-005',
                name: 'Direct URL or VCS Python Requirement',
                category: 'supply-chain',
                severity: 'High',
                stage: 'staging',
                line,
                explanation: 'Requirement fetches Python code directly from a URL or VCS repository rather than PyPI.',
                snippet: entry.slice(0, 120)
            });
            continue;
        }

        if (/^(?:file:\/\/|\.\.?\/|\/)/i.test(entry) || /@\s*file:\/\//i.test(entry)) {
            findings.push({
                ruleId: 'SENTINEL-SC-006',
                name: 'Local Filesystem Python Requirement',
                category: 'supply-chain',
                severity: 'Medium',
                stage: 'staging',
                line,
                explanation: 'Requirement points to a local filesystem path instead of a PyPI package.',
                snippet: entry.slice(0, 120)
            });
            continue;
        }

        if (entry.startsWith('-')) continue;

        const cleanSpec = entry.split(';')[0].replace(/\s+--hash=\S+/g, '').trim();
        const nameMatch = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(cleanSpec);
        if (nameMatch) {
            packages.push({ ecosystem: 'PyPI', name: nameMatch[1], line });
        }
    }

    const typoFindings = scanPackagesForTyposquats(packages, { fileName });
    for (let i = 0; i < typoFindings.length; i += 1) {
        findings.push(typoFindings[i]);
    }

    return { manifestType: 'requirements.txt', findings, decodedLayers: [], packages };
}

function analyseCargoToml(text, { fileName = 'Cargo.toml' } = {}) {
    const findings = [];
    const packages = [];
    const lines = String(text || '').split(/\r?\n/);

    let currentSection = '';
    for (let i = 0; i < lines.length; i += 1) {
        const lineNo = i + 1;
        const clean = lines[i].replace(/(?:^|\s)#.*$/, '').trim();
        if (!clean) continue;

        const secMatch = /^\[([^\]]+)\]$/.exec(clean);
        if (secMatch) {
            currentSection = secMatch[1].trim().toLowerCase();
            const subDepMatch = /^(?:(?:dev|build|workspace)-)?dependencies\.([A-Za-z0-9_-]+)$/.exec(currentSection);
            if (subDepMatch) {
                packages.push({ ecosystem: 'crates.io', name: subDepMatch[1], line: lineNo });
            }
            continue;
        }

        if (currentSection === 'package') {
            const buildMatch = /^build\s*=\s*["']([^"']+)["']/.exec(clean);
            if (buildMatch && buildMatch[1].trim()) {
                findings.push({
                    ruleId: 'SENTINEL-SC-009',
                    name: `Custom Cargo Build Script (${buildMatch[1].trim()})`,
                    category: 'supply-chain',
                    severity: 'Medium',
                    stage: 'execution',
                    line: lineNo,
                    explanation: `Cargo.toml defines a custom build script "${buildMatch[1].trim()}" that compiles and executes during cargo build.`,
                    snippet: clean.slice(0, 120)
                });
            }
            continue;
        }

        const isDepSection =
            currentSection === 'dependencies' ||
            currentSection === 'dev-dependencies' ||
            currentSection === 'build-dependencies' ||
            currentSection === 'workspace.dependencies' ||
            /^target\.[^.]+\.(?:dev-|build-)?dependencies/.test(currentSection) ||
            /^patch\./.test(currentSection) ||
            /^(?:(?:dev|build|workspace)-)?dependencies\.[A-Za-z0-9_-]+$/.test(currentSection);

        if (!isDepSection) continue;

        const kvMatch = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(clean);
        if (!kvMatch) continue;
        const key = kvMatch[1];
        const rhs = kvMatch[2].trim();

        const isSubTable = /^(?:(?:dev|build|workspace)-)?dependencies\.[A-Za-z0-9_-]+$/.test(currentSection);
        const crateName = isSubTable
            ? currentSection.split('.').pop()
            : key;

        if (!isSubTable) {
            packages.push({ ecosystem: 'crates.io', name: crateName, line: lineNo });
        }

        const gitMatch = /\bgit\s*=\s*["']([^"']+)["']/.exec(clean);
        if (gitMatch) {
            const gitUrl = gitMatch[1];
            const isInsecureHttp = gitUrl.toLowerCase().startsWith('http://');
            findings.push({
                ruleId: 'SENTINEL-SC-008',
                name: `External Git Cargo Dependency (${crateName})`,
                category: 'supply-chain',
                severity: isInsecureHttp ? 'High' : 'Medium',
                stage: 'staging',
                line: lineNo,
                explanation: `Crate "${crateName}" resolves from an external Git URL (${gitUrl}) instead of crates.io.`,
                snippet: clean.slice(0, 120)
            });
        }

        const pathMatch = /\bpath\s*=\s*["']([^"']+)["']/.exec(clean);
        if (pathMatch) {
            const localPath = pathMatch[1];
            const isAbsoluteOrTraversal = localPath.startsWith('/') || /^[A-Za-z]:/.test(localPath) || localPath.startsWith('../../');
            if (isAbsoluteOrTraversal) {
                findings.push({
                    ruleId: 'SENTINEL-SC-008',
                    name: `External Filesystem Cargo Dependency (${crateName})`,
                    category: 'supply-chain',
                    severity: 'Medium',
                    stage: 'staging',
                    line: lineNo,
                    explanation: `Crate "${crateName}" resolves from an external filesystem path (${localPath}).`,
                    snippet: clean.slice(0, 120)
                });
            }
        }
    }

    const typoFindings = scanPackagesForTyposquats(packages, { fileName });
    for (let i = 0; i < typoFindings.length; i += 1) {
        findings.push(typoFindings[i]);
    }

    return { manifestType: 'Cargo.toml', findings, decodedLayers: [], packages };
}

function analyseManifest(text, { fileName = '' } = {}) {
    const manifestType = detectManifestType(text, fileName);
    if (manifestType === 'package.json') {
        return analysePackageJson(text, { fileName: fileName || 'package.json' });
    }
    if (manifestType === 'requirements.txt') {
        return analyseRequirementsTxt(text, { fileName: fileName || 'requirements.txt' });
    }
    if (manifestType === 'Cargo.toml') {
        return analyseCargoToml(text, { fileName: fileName || 'Cargo.toml' });
    }
    if (manifestType === 'PKGBUILD') {
        return analysePkgbuild(text, { fileName: fileName || 'PKGBUILD' });
    }
    if (manifestType === 'aur-install') {
        return analyseAurInstall(text, { fileName: fileName || 'package.install' });
    }
    return { manifestType: null, findings: [], decodedLayers: [], packages: [] };
}

module.exports = {
    LIFECYCLE_HOOKS,
    detectManifestType,
    analysePackageJson,
    analyseRequirementsTxt,
    analyseCargoToml,
    analyseManifest
};
