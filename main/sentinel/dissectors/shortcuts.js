// main/sentinel/dissectors/shortcuts.js
// Pure-JS dissector for .desktop and Windows .lnk shortcut files

'use strict';

const { analyseScript } = require('../scripts/index');

const LOLBIN_RE = /\b(powershell(?:\.exe)?|pwsh(?:\.exe)?|cmd(?:\.exe)?|mshta(?:\.exe)?|wscript(?:\.exe)?|cscript(?:\.exe)?|certutil(?:\.exe)?|bitsadmin(?:\.exe)?|regsvr32(?:\.exe)?|rundll32(?:\.exe)?|bash|sh)\b/i;

const LNK_CLSID = [
    0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
    0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46
];

const REMOTE_UNC_OR_WEBDAV_RE = /(?:\\\\[^\s\\]+\\[^\s\\]+|https?:\/\/[^\s"']+)/i;
const SPOOFED_ICON_RE = /(?:shell32|imageres|acrobat|pdf|winword|excel)\.(?:dll|exe|ico)/i;
const PADDING_ARG_RE = /\s{40,}/;

function readAsciiZ(buf, offset, maxLen) {
    if (offset < 0 || offset >= buf.length) return '';
    const endLimit = Math.min(buf.length, offset + maxLen);
    let end = offset;
    while (end < endLimit && buf[end] !== 0) end += 1;
    return buf.toString('utf8', offset, end);
}

function parseDesktopFile(buf, fileName) {
    const findings = [];
    const decodedLayers = [];
    const execLines = [];

    const text = buf.subarray(0, Math.min(buf.length, 262144)).toString('utf8');
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        const match = /^(?:Exec|TryExec)\s*=\s*(.+)$/i.exec(trimmed);
        if (!match) continue;

        const rawCmd = match[1].trim();
        const cleanCmd = rawCmd.replace(/%[fFuUdDnNickvm]/g, '').trim();
        if (!cleanCmd) continue;

        execLines.push(rawCmd);
        const cmdsToAnalyse = [cleanCmd];
        const shC = /^(?:\/(?:usr\/)?bin\/)?(?:sh|bash|zsh|dash)\s+-c\s+(['"])([\s\S]+)\1$/i.exec(cleanCmd);
        if (shC && shC[2]) {
            cmdsToAnalyse.push(shC[2]);
        }

        for (let c = 0; c < cmdsToAnalyse.length; c += 1) {
            const res = analyseScript(cmdsToAnalyse[c], {
                profile: 'shell',
                fileName: `${fileName || 'entry.desktop'}:Exec`
            });
            for (let k = 0; k < res.findings.length; k += 1) {
                findings.push({ ...res.findings[k], line: i + 1 });
            }
            for (let k = 0; k < res.decodedLayers.length; k += 1) {
                decodedLayers.push(res.decodedLayers[k]);
            }
        }
    }

    return { findings, decodedLayers, execLines };
}

function isLnkBuffer(buf) {
    if (buf.length < 76) return false;
    if (buf.readUInt32LE(0) !== 0x4C) return false;
    for (let i = 0; i < 16; i += 1) {
        if (buf[4 + i] !== LNK_CLSID[i]) return false;
    }
    return true;
}

function readLnkStringData(buf, offset, isUnicode) {
    if (offset + 2 > buf.length) return { value: '', nextOffset: buf.length };
    const count = buf.readUInt16LE(offset);
    const byteLen = isUnicode ? count * 2 : count;
    const dataStart = offset + 2;
    const dataEnd = Math.min(buf.length, dataStart + byteLen);
    const value = buf.toString(isUnicode ? 'utf16le' : 'latin1', dataStart, dataEnd);
    return { value, nextOffset: dataStart + byteLen };
}

function parseLnkFile(buf, fileName) {
    const findings = [];
    const decodedLayers = [];
    const showCommand = buf.length >= 0x40 ? buf.readUInt32LE(0x3C) : 1;
    const lnk = {
        targetPath: '',
        relativePath: '',
        workingDir: '',
        arguments: '',
        iconLocation: '',
        showCommand
    };

    if (!isLnkBuffer(buf)) {
        return { findings, decodedLayers, lnk };
    }

    const linkFlags = buf.readUInt32LE(0x14);
    const hasTargetIdList = (linkFlags & 0x01) !== 0;
    const hasLinkInfo = (linkFlags & 0x02) !== 0;
    const hasName = (linkFlags & 0x04) !== 0;
    const hasRelPath = (linkFlags & 0x08) !== 0;
    const hasWorkingDir = (linkFlags & 0x10) !== 0;
    const hasArguments = (linkFlags & 0x20) !== 0;
    const hasIconLocation = (linkFlags & 0x40) !== 0;
    const isUnicode = (linkFlags & 0x80) !== 0;

    let offset = 76;

    if (hasTargetIdList && offset + 2 <= buf.length) {
        const idListSize = buf.readUInt16LE(offset);
        offset += 2 + idListSize;
    }

    if (hasLinkInfo && offset + 28 <= buf.length) {
        const linkInfoSize = buf.readUInt32LE(offset);
        const linkInfoFlags = buf.readUInt32LE(offset + 8);
        const localBasePathOff = buf.readUInt32LE(offset + 16);
        if ((linkInfoFlags & 0x01) !== 0 && localBasePathOff > 0 && offset + localBasePathOff < buf.length) {
            lnk.targetPath = readAsciiZ(buf, offset + localBasePathOff, 512);
        }
        offset += linkInfoSize;
    }

    if (hasName) {
        const res = readLnkStringData(buf, offset, isUnicode);
        offset = res.nextOffset;
    }
    if (hasRelPath) {
        const res = readLnkStringData(buf, offset, isUnicode);
        lnk.relativePath = res.value;
        offset = res.nextOffset;
    }
    if (hasWorkingDir) {
        const res = readLnkStringData(buf, offset, isUnicode);
        lnk.workingDir = res.value;
        offset = res.nextOffset;
    }
    if (hasArguments) {
        const res = readLnkStringData(buf, offset, isUnicode);
        lnk.arguments = res.value;
        offset = res.nextOffset;
    }
    if (hasIconLocation) {
        const res = readLnkStringData(buf, offset, isUnicode);
        lnk.iconLocation = res.value;
        offset = res.nextOffset;
    }

    const combinedCmd = [lnk.targetPath || lnk.relativePath, lnk.arguments].filter(Boolean).join(' ').trim();
    const hasLolbin = Boolean(combinedCmd && LOLBIN_RE.test(combinedCmd));
    if (hasLolbin) {
        const isPs = /\b(powershell|pwsh)\b/i.test(combinedCmd) || /-(?:enc|encodedcommand)\b/i.test(combinedCmd);
        const profile = isPs ? 'powershell' : 'shell';
        const res = analyseScript(combinedCmd, {
            profile,
            fileName: `${fileName || 'shortcut.lnk'}:command`
        });

        let hasEncodedOrCradle = /-(?:enc|encodedcommand|w\s+hidden|windowstyle\s+hidden)\b/i.test(combinedCmd);
        for (let i = 0; i < res.findings.length; i += 1) {
            findings.push(res.findings[i]);
            if (res.findings[i].severity === 'Critical' || res.findings[i].severity === 'High') {
                hasEncodedOrCradle = true;
            }
        }
        for (let i = 0; i < res.decodedLayers.length; i += 1) {
            decodedLayers.push(res.decodedLayers[i]);
        }

        findings.push({
            ruleId: 'SENTINEL-LNK-001',
            name: 'Suspicious Windows Shortcut Command Execution',
            category: 'shortcut-execution',
            severity: hasEncodedOrCradle ? 'Critical' : 'High',
            stage: 'execution',
            line: 1,
            explanation: 'Windows .lnk shortcut invokes a script interpreter or living-off-the-land binary.',
            snippet: combinedCmd.slice(0, 140)
        });
    }

    const remotePaths = [lnk.targetPath, lnk.relativePath, lnk.workingDir, lnk.arguments, lnk.iconLocation]
        .find((val) => val && REMOTE_UNC_OR_WEBDAV_RE.test(val));
    if (remotePaths) {
        findings.push({
            ruleId: 'SENTINEL-WIN-004',
            name: 'Windows Shortcut References Remote UNC or WebDAV Path',
            category: 'shortcut-execution',
            severity: 'High',
            stage: 'staging',
            line: 1,
            explanation: 'Windows .lnk shortcut points to a remote SMB/UNC share or HTTP WebDAV resource.',
            snippet: remotePaths.slice(0, 140)
        });
    }

    if ((hasLolbin && (showCommand === 7 || showCommand === 0)) || PADDING_ARG_RE.test(lnk.arguments)) {
        findings.push({
            ruleId: 'SENTINEL-WIN-005',
            name: 'Hidden Window or Argument-Padded Windows Shortcut',
            category: 'defence-evasion',
            severity: 'High',
            stage: 'evasion',
            line: 1,
            explanation: 'Windows .lnk shortcut uses a hidden/minimised ShowCommand or excessive whitespace argument padding to conceal its command.',
            snippet: `showCommand=${showCommand} ${combinedCmd.slice(0, 100)}`.trim()
        });
    }

    if (hasLolbin && lnk.iconLocation && SPOOFED_ICON_RE.test(lnk.iconLocation)) {
        findings.push({
            ruleId: 'SENTINEL-WIN-006',
            name: 'Windows Shortcut Masquerading with Document or System Icon',
            category: 'spoofing',
            severity: 'Medium',
            stage: 'evasion',
            line: 1,
            explanation: 'Windows .lnk shortcut executes a LOLBin whilst displaying a document or system folder icon.',
            snippet: lnk.iconLocation.slice(0, 140)
        });
    }

    return { findings, decodedLayers, lnk };
}

module.exports = {
    isLnkBuffer,
    parseDesktopFile,
    parseLnkFile
};
