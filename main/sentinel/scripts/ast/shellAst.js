// engine/scripts/ast/shellAst.js
// Pure-JS POSIX/Bash/Zsh lexer and command-pipeline AST analyser

'use strict';

const { shannonEntropy } = require('../entropy');

const SHELL_SINKS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'fish', 'python', 'python3', 'perl', 'ruby', 'node']);
const FETCH_CMDS = new Set(['curl', 'wget', 'fetch', 'lwp-request']);
const DECODE_CMDS = new Set(['base64', 'xxd', 'openssl']);
const SHELL_LARGE_THRESHOLD = 65536;
const SHELL_TRIGGER_RE = /\||curl|wget|fetch|lwp-request|base64|xxd|openssl|eval|printenv|env\s*\||nslookup|dig\b|tar\b|google-chrome|mozilla|PRIVATE KEY|\/dev\/tcp\/|\/dev\/shm|\/tmp\/|\/root\/|\/boot\/|\$0|touch|mkfifo|chmod|crontab|launchctl|\/etc\/cron|\/etc\/systemd\/system|\/etc\/ld\.so\.preload|LaunchAgents|LaunchDaemons|\.bashrc|\.zshrc|\.profile|xattr|history|HISTFILE|\/var\/log\/|\.ssh|\.gnupg|\.aws\/credentials|\/etc\/shadow|\/etc\/gshadow|\.sh\b/i;

function tokeniseShell(text) {
    const tokens = [];
    let i = 0;
    let line = 1;
    const len = text.length;

    while (i < len) {
        const ch = text[i];

        if (ch === '\n') {
            tokens.push({ type: 'sep', value: '\n', line });
            line += 1;
            i += 1;
            continue;
        }
        if (ch === ' ' || ch === '\t' || ch === '\r') {
            i += 1;
            continue;
        }

        // Line continuation
        if (ch === '\\' && text[i + 1] === '\n') {
            line += 1;
            i += 2;
            continue;
        }

        // Comment until end of line (only at start or after whitespace/operator)
        if (ch === '#') {
            while (i < len && text[i] !== '\n') i += 1;
            continue;
        }

        // Operators
        if (ch === '|') {
            if (text[i + 1] === '|') {
                tokens.push({ type: 'sep', value: '||', line });
                i += 2;
            } else {
                tokens.push({ type: 'pipe', value: '|', line });
                i += 1;
            }
            continue;
        }
        if (ch === '&') {
            if (text[i + 1] === '&') {
                tokens.push({ type: 'sep', value: '&&', line });
                i += 2;
            } else {
                tokens.push({ type: 'sep', value: '&', line });
                i += 1;
            }
            continue;
        }
        if (ch === ';') {
            tokens.push({ type: 'sep', value: ';', line });
            i += 1;
            continue;
        }

        // Word / quoted token using slice ranges to avoid per-char concatenation
        let word = '';
        const startLine = line;
        while (i < len) {
            const c = text[i];
            if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '|' || c === '&' || c === ';') {
                break;
            }
            if (c === "'") {
                i += 1;
                const qStart = i;
                while (i < len && text[i] !== "'") {
                    if (text[i] === '\n') line += 1;
                    i += 1;
                }
                word += text.slice(qStart, i);
                if (i < len) i += 1;
                continue;
            }
            if (c === '"') {
                i += 1;
                let segStart = i;
                while (i < len && text[i] !== '"') {
                    if (text[i] === '\\' && i + 1 < len) {
                        word += text.slice(segStart, i);
                        if (text[i + 1] === '\n') {
                            line += 1;
                            i += 2;
                        } else {
                            word += text[i + 1];
                            i += 2;
                        }
                        segStart = i;
                        continue;
                    }
                    if (text[i] === '\n') line += 1;
                    i += 1;
                }
                word += text.slice(segStart, i);
                if (i < len) i += 1;
                continue;
            }
            if (c === '\\' && i + 1 < len) {
                if (text[i + 1] === '\n') {
                    line += 1;
                    i += 2;
                    continue;
                }
                word += text[i + 1];
                i += 2;
                continue;
            }
            const uStart = i;
            while (i < len) {
                const uc = text[i];
                if (uc === ' ' || uc === '\t' || uc === '\r' || uc === '\n' || uc === '|' || uc === '&' || uc === ';' || uc === "'" || uc === '"' || uc === '\\') {
                    break;
                }
                i += 1;
            }
            word += text.slice(uStart, i);
        }

        if (word.length > 0) {
            tokens.push({ type: 'word', value: word, line: startLine });
        }
    }

    return tokens;
}

function buildPipelines(tokens) {
    const pipelines = [];
    let currentPipeline = [];
    let currentCmd = [];

    const flushCmd = () => {
        if (currentCmd.length > 0) {
            currentPipeline.push({
                name: currentCmd[0].value,
                args: currentCmd.slice(1).map((t) => t.value),
                raw: currentCmd.map((t) => t.value).join(' '),
                line: currentCmd[0].line
            });
            currentCmd = [];
        }
    };

    const flushPipeline = () => {
        flushCmd();
        if (currentPipeline.length > 0) {
            pipelines.push(currentPipeline);
            currentPipeline = [];
        }
    };

    for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i];
        if (tok.type === 'pipe') {
            flushCmd();
        } else if (tok.type === 'sep') {
            flushPipeline();
        } else {
            currentCmd.push(tok);
        }
    }
    flushPipeline();
    return pipelines;
}

function baseCmdName(cmd) {
    const slash = cmd.lastIndexOf('/');
    const base = slash === -1 ? cmd : cmd.slice(slash + 1);
    return base.toLowerCase();
}

function hasPersistenceText(s) {
    return (
        s.includes('/etc/cron') ||
        s.includes('/etc/systemd/system') ||
        s.includes('/etc/ld.so.preload') ||
        s.includes('LaunchAgents') ||
        s.includes('LaunchDaemons') ||
        s.includes('.bashrc') ||
        s.includes('.zshrc') ||
        s.includes('.profile')
    );
}

function hasExfilText(s) {
    return (
        s.includes('.ssh/id_') ||
        s.includes('.gnupg') ||
        s.includes('.aws/credentials') ||
        s.includes('/etc/shadow')
    );
}

function formatPipeSnippet(pipeCmds) {
    const parts = [];
    for (let i = 0; i < pipeCmds.length; i += 1) {
        parts.push(pipeCmds[i].join(' '));
    }
    return parts.join(' | ').slice(0, 120);
}

function analyseShellAst(code) {
    if (typeof code !== 'string' || !code.trim()) {
        return { parsed: false, findings: [], extractedPayloads: [], stages: new Set() };
    }
    if (code.length > SHELL_LARGE_THRESHOLD && !SHELL_TRIGGER_RE.test(code)) {
        return { parsed: true, findings: [], extractedPayloads: [], stages: new Set() };
    }

    const findings = [];
    const extractedPayloads = [];
    const stages = new Set();
    const taintedVars = new Set();

    const addFinding = (f) => {
        findings.push(f);
        if (f.stage) stages.add(f.stage);
    };

    // Detect tainted variable assignments from decoded or remote command substitutions
    const rawLines = code.split(/\r?\n/);
    for (let li = 0; li < rawLines.length; li += 1) {
        const trimmedLine = rawLines[li].trim();
        if (!trimmedLine || trimmedLine.startsWith('#')) continue;
        const tMatch = /^([A-Za-z_][A-Za-z0-9_]*)=\$\(([^)]+)\)/.exec(trimmedLine);
        if (tMatch && /\b(base64|xxd|openssl|curl|wget)\b/i.test(tMatch[2])) {
            taintedVars.add(tMatch[1]);
            addFinding({
                ruleId: 'SENTINEL-SH-014',
                name: 'Variable Assigned from Decoded or Remote Command',
                category: 'obfuscation',
                severity: 'High',
                stage: 'evasion',
                line: li + 1,
                explanation: `Assigns variable "${tMatch[1]}" from an obfuscated or remote command substitution.`,
                snippet: trimmedLine.slice(0, 120)
            });
            const hexArg = /["']([0-9a-fA-F]{16,})["']/.exec(tMatch[2]);
            const b64Arg = /["']([A-Za-z0-9+/=]{16,})["']/.exec(tMatch[2]);
            if (hexArg && hexArg[1].length % 2 === 0) {
                extractedPayloads.push({ method: 'hex', raw: hexArg[1], line: li + 1 });
            } else if (b64Arg) {
                extractedPayloads.push({ method: 'base64', raw: b64Arg[1], line: li + 1 });
            }
        }
    }

    const evaluatePipeline = (pipeCmds, pipeLines, isBackground = false) => {
        if (pipeCmds.length === 0) return;

        let hasFetch = false;
        let hasShellSink = false;
        let hasDecode = false;
        let hasEval = false;
        let hasMkfifo = false;
        let hasNc = false;
        let hasBase64 = false;
        let hasDevTcp = false;

        const baseNames = new Array(pipeCmds.length);
        for (let cIdx = 0; cIdx < pipeCmds.length; cIdx += 1) {
            const words = pipeCmds[cIdx];
            const bName = baseCmdName(words[0]);
            baseNames[cIdx] = bName;

            if (FETCH_CMDS.has(bName)) hasFetch = true;
            if (cIdx > 0 && (SHELL_SINKS.has(bName) || bName === 'eval')) hasShellSink = true;
            if (bName === 'eval') hasEval = true;
            if (bName === 'mkfifo') hasMkfifo = true;
            if (bName === 'nc' || bName === 'ncat') hasNc = true;
            if (bName === 'base64') hasBase64 = true;

            if (DECODE_CMDS.has(bName)) {
                for (let a = 1; a < words.length; a += 1) {
                    const arg = words[a];
                    if (arg === '-d' || arg === '--decode' || arg === '-r' || arg === '--revert') {
                        hasDecode = true;
                        break;
                    }
                }
            }

            if (!hasDevTcp) {
                for (let a = 0; a < words.length; a += 1) {
                    if (words[a].includes('/dev/tcp/')) {
                        hasDevTcp = true;
                        break;
                    }
                }
            }
        }

        const firstLine = pipeLines[0];

        if (hasFetch && hasShellSink) {
            addFinding({
                ruleId: 'SENTINEL-SH-001',
                name: 'Remote Script Piped to Shell',
                category: 'downloader',
                severity: 'High',
                stage: 'staging',
                line: firstLine,
                explanation: 'Downloads a remote payload and pipes it directly into a shell or script interpreter.',
                snippet: formatPipeSnippet(pipeCmds)
            });
            stages.add('execution');
        }

        if (hasDecode && (hasShellSink || hasEval)) {
            addFinding({
                ruleId: 'SENTINEL-SH-002',
                name: 'Encoded Payload Piped to Execution',
                category: 'obfuscation',
                severity: 'Critical',
                stage: 'evasion',
                line: firstLine,
                explanation: 'Decodes an obfuscated payload and executes it directly via a shell or eval.',
                snippet: formatPipeSnippet(pipeCmds)
            });
            stages.add('execution');

            for (let cIdx = 0; cIdx < pipeCmds.length; cIdx += 1) {
                const words = pipeCmds[cIdx];
                const cmdLine = pipeLines[cIdx];
                for (let a = 1; a < words.length; a += 1) {
                    const arg = words[a];
                    if (/^[0-9a-fA-F]{16,}$/.test(arg) && arg.length % 2 === 0) {
                        extractedPayloads.push({ method: 'hex', raw: arg, line: cmdLine });
                    } else if (/^[A-Za-z0-9+/=]{16,}$/.test(arg)) {
                        extractedPayloads.push({ method: 'base64', raw: arg, line: cmdLine });
                    }
                }
            }
        }

        if (hasDevTcp || (hasMkfifo && hasNc)) {
            addFinding({
                ruleId: 'SENTINEL-SH-003',
                name: 'Shell Reverse Shell Construct',
                category: 'reverse-shell',
                severity: 'Critical',
                stage: 'execution',
                line: firstLine,
                explanation: 'Constructs a network socket shell redirection or FIFO netcat reverse shell.',
                snippet: formatPipeSnippet(pipeCmds)
            });
        }

        // Env/printenv piped into grep/awk for secret harvesting
        if (pipeCmds.length >= 2 && (baseNames[0] === 'env' || baseNames[0] === 'printenv')) {
            for (let cIdx = 1; cIdx < pipeCmds.length; cIdx += 1) {
                const b = baseNames[cIdx];
                if (b === 'grep' || b === 'egrep' || b === 'rg' || b === 'awk') {
                    const joined = pipeCmds[cIdx].join(' ');
                    if (/\b(key|token|secret|password|passwd|credential|api_key)\b/i.test(joined)) {
                        addFinding({
                            ruleId: 'SENTINEL-SH-017',
                            name: 'Environment Secret Harvesting Pipeline',
                            category: 'credential-access',
                            severity: 'High',
                            stage: 'exfiltration',
                            line: firstLine,
                            explanation: 'Dumps process environment variables and filters for keys, tokens, secrets, or passwords.',
                            snippet: formatPipeSnippet(pipeCmds)
                        });
                        break;
                    }
                }
            }
        }

        for (let cIdx = 0; cIdx < pipeCmds.length; cIdx += 1) {
            const words = pipeCmds[cIdx];
            const bName = baseNames[cIdx];
            const cmdLine = pipeLines[cIdx];

            const isChmod = bName === 'chmod';
            const isXattr = bName === 'xattr';
            const isHistory = bName === 'history';
            const isUnset = bName === 'unset';
            const isFetchCmd = FETCH_CMDS.has(bName);
            const isRmCmd = bName === 'rm' || bName === 'shred' || bName === 'unlink';
            const isFsModifyCmd = isRmCmd || bName === 'touch' || bName === 'cp' || bName === 'mv' || bName === 'tee' || bName === 'install' || isChmod || bName === 'chown';
            let persistHit = bName === 'crontab' || bName === 'launchctl';
            let chmodHit = false;
            let evasionHit = false;
            let exfilHit = false;
            let stagedTempFetchHit = false;
            let hiddenDotFetchHit = false;
            let fetchOutputFlag = false;
            let fetchUploadHit = false;
            let selfDeleteHit = false;
            let rootPathHit = false;
            let shadowReadHit = false;
            let browserStoreHit = false;
            let sshCredHit = false;
            let dnsExfilHit = false;
            let archiveStageHit = false;
            let droppedScriptTarget = '';

            const varExecMatch = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(words[0]);
            if (varExecMatch && taintedVars.has(varExecMatch[1])) {
                addFinding({
                    ruleId: 'SENTINEL-SH-015',
                    name: 'Indirect Execution of Tainted Variable',
                    category: 'execution',
                    severity: 'Critical',
                    stage: 'execution',
                    line: cmdLine,
                    explanation: `Executes variable "${words[0]}" populated by an earlier decoded or remote command.`,
                    snippet: words.join(' ').slice(0, 120)
                });
            }

            const assignMatch = /^[A-Za-z_][A-Za-z0-9_]*=([A-Za-z0-9+/=]{40,})$/.exec(words[0]);
            if (assignMatch && shannonEntropy(assignMatch[1]) >= 4.7) {
                addFinding({
                    ruleId: 'SENTINEL-SH-011',
                    name: 'High-Entropy Encoded Variable Payload',
                    category: 'obfuscation',
                    severity: 'Medium',
                    stage: 'evasion',
                    line: cmdLine,
                    explanation: 'Assigns a high-entropy base64-like payload to a shell variable.',
                    snippet: words[0].slice(0, 120)
                });
                extractedPayloads.push({ method: 'base64', raw: assignMatch[1], line: cmdLine });
            }

            if (words[0].startsWith('/dev/shm/') || words[0].startsWith('/tmp/') || words[0].startsWith('/var/tmp/')) {
                addFinding({
                    ruleId: 'SENTINEL-SH-009',
                    name: 'Execution from Volatile or Temporary Path',
                    category: 'execution',
                    severity: 'High',
                    stage: 'execution',
                    line: cmdLine,
                    explanation: 'Executes a binary or script directly from /dev/shm or temporary storage.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }

            for (let a = 0; a < words.length; a += 1) {
                const w = words[a];
                if (isChmod && a > 0 && !chmodHit && (w.includes('+x') || w.includes('777') || w.includes('755'))) {
                    chmodHit = true;
                }
                if (isFetchCmd && a > 0) {
                    if (w === '-o' || w === '-O' || w === '--output') fetchOutputFlag = true;
                    if (
                        w === '-d' || w === '--data' || w === '--data-binary' || w === '--data-raw' ||
                        w === '--data-urlencode' || w === '-F' || w === '--form' ||
                        w === '-T' || w === '--upload-file' || w === '--post-data' || w === '--post-file' ||
                        (w === 'POST' && words[a - 1] === '-X')
                    ) {
                        fetchUploadHit = true;
                    }
                    if (w.includes('/dev/shm/') || w.includes('/tmp/') || w.includes('/var/tmp/')) {
                        stagedTempFetchHit = true;
                    }
                    const baseTarget = w.split('/').pop();
                    if (baseTarget && baseTarget.length > 1 && baseTarget.startsWith('.') && baseTarget !== '..' && !w.startsWith('-')) {
                        hiddenDotFetchHit = true;
                    }
                }
                if (w.includes('/etc/shadow') || w.includes('/etc/gshadow')) {
                    shadowReadHit = true;
                }
                if (
                    /\.(?:config\/google-chrome|config\/chromium|mozilla\/firefox|config\/BraveSoftware)/i.test(w) ||
                    ((bName === 'find' || bName === 'grep' || bName === 'ls' || bName === 'cat' || bName === 'cp' || bName === 'sqlite3') &&
                        /cookies|login data|key4\.db|logins\.json/i.test(w))
                ) {
                    if (
                        words.some((x) => /google-chrome|chromium|mozilla|BraveSoftware/i.test(x)) &&
                        words.some((x) => /cookies|login data|key4\.db|logins\.json/i.test(x))
                    ) {
                        browserStoreHit = true;
                    }
                }
                if (
                    w.includes('/.ssh') || w.includes('~/.ssh') ||
                    w.includes('PRIVATE KEY') || w.includes('/.gnupg') || w.includes('/.aws/credentials')
                ) {
                    sshCredHit = true;
                }
                if ((bName === 'nslookup' || bName === 'dig' || bName === 'host') && a > 0 && /\$[A-Za-z_{]/.test(w)) {
                    dnsExfilHit = true;
                }
                if (isFsModifyCmd && a > 0 && (w.startsWith('/root/') || w === '/root' || w.startsWith('/boot/'))) {
                    rootPathHit = true;
                }
                if ((w === '>' || w === '>>') && a + 1 < words.length) {
                    const target = words[a + 1];
                    if (target.startsWith('/root/') || target.startsWith('/boot/')) rootPathHit = true;
                    if (/\.(?:sh|bash|zsh|py|ps1)$/i.test(target)) droppedScriptTarget = target;
                }
                if (isRmCmd && a > 0 && (w === '$0' || w === '${0}')) {
                    selfDeleteHit = true;
                }
                if (!persistHit && hasPersistenceText(w)) {
                    persistHit = true;
                }
                if (!evasionHit) {
                    if (
                        (isXattr && a > 0 && w.includes('com.apple.quarantine')) ||
                        (isHistory && a > 0 && w === '-c') ||
                        (isUnset && a > 0 && w === 'HISTFILE') ||
                        w.includes('HISTFILE=/dev/null') ||
                        w.includes('/var/log/')
                    ) {
                        evasionHit = true;
                    }
                }
                if ((hasFetch || hasNc || hasBase64) && !exfilHit && hasExfilText(w)) {
                    exfilHit = true;
                }
            }

            if (chmodHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-004',
                    name: 'Executable Permission Modification (chmod)',
                    category: 'execution',
                    severity: 'Low',
                    stage: 'execution',
                    line: cmdLine,
                    explanation: 'Marks a file as executable via chmod.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (persistHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-005',
                    name: 'System or Shell Persistence Mechanism',
                    category: 'persistence',
                    severity: 'High',
                    stage: 'persistence',
                    line: cmdLine,
                    explanation: 'Modifies scheduled tasks, startup services, preload libraries, or shell profiles for persistence.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (evasionHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-006',
                    name: 'Defence Evasion or Anti-Forensics Command',
                    category: 'defence-evasion',
                    severity: 'High',
                    stage: 'evasion',
                    line: cmdLine,
                    explanation: 'Strips quarantine attributes or clears shell history/system logs.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (exfilHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-007',
                    name: 'Sensitive Credential Path Exfiltration',
                    category: 'exfiltration',
                    severity: 'High',
                    stage: 'exfiltration',
                    line: cmdLine,
                    explanation: 'Accesses sensitive SSH, GPG, cloud, or shadow credential files alongside transfer/encoding commands.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if ((bName === 'tar' || bName === 'zip') &&
                words.some((x) => /(?:^|\/)(?:tmp|dev\/shm)\//i.test(x)) &&
                words.some((x) => /(?:~\/|\$HOME\/)?(?:Documents|Desktop|Downloads|\.ssh|\.gnupg)\b/i.test(x))
            ) {
                archiveStageHit = true;
            }
            if (shadowReadHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-018',
                    name: 'Privileged Shadow Credential Access',
                    category: 'credential-access',
                    severity: 'High',
                    stage: 'exfiltration',
                    line: cmdLine,
                    explanation: 'Attempts to read /etc/shadow or /etc/gshadow password hashes.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (browserStoreHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-019',
                    name: 'Browser Credential or Cookie Store Reconnaissance',
                    category: 'credential-access',
                    severity: 'High',
                    stage: 'exfiltration',
                    line: cmdLine,
                    explanation: 'Searches or reads browser profile cookie, login, or key database files.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (sshCredHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-020',
                    name: 'SSH or Cloud Private Key Access',
                    category: 'credential-access',
                    severity: 'High',
                    stage: 'exfiltration',
                    line: cmdLine,
                    explanation: 'Reads or searches SSH, GPG, or cloud credential stores for private keys.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (isFetchCmd && fetchUploadHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-021',
                    name: 'Outbound HTTP Data Exfiltration (POST/Upload)',
                    category: 'exfiltration',
                    severity: 'High',
                    stage: 'exfiltration',
                    line: cmdLine,
                    explanation: 'Transmits local data or files to an external endpoint via HTTP POST/PUT.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (dnsExfilHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-022',
                    name: 'DNS Tunnelling Data Exfiltration',
                    category: 'exfiltration',
                    severity: 'High',
                    stage: 'exfiltration',
                    line: cmdLine,
                    explanation: 'Embeds dynamic variable data inside an outbound DNS lookup hostname.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (archiveStageHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-023',
                    name: 'Bulk User Directory Archiving to Temporary Storage',
                    category: 'collection',
                    severity: 'High',
                    stage: 'staging',
                    line: cmdLine,
                    explanation: 'Compresses sensitive user directories into /tmp or /dev/shm for collection staging.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (isFetchCmd && !hasShellSink) {
                if (stagedTempFetchHit) {
                    addFinding({
                        ruleId: 'SENTINEL-SH-008',
                        name: 'Remote Payload Staged to Temporary/Memory Path',
                        category: 'downloader',
                        severity: 'High',
                        stage: 'staging',
                        line: cmdLine,
                        explanation: 'Downloads a remote payload directly into /dev/shm or a temporary directory.',
                        snippet: words.join(' ').slice(0, 120)
                    });
                } else if (isBackground || hiddenDotFetchHit) {
                    addFinding({
                        ruleId: 'SENTINEL-SH-012',
                        name: 'Hidden or Background Remote Payload Fetch',
                        category: 'downloader',
                        severity: 'Medium',
                        stage: 'staging',
                        line: cmdLine,
                        explanation: 'Downloads a remote file in the background or saves it to a hidden dotfile.',
                        snippet: words.join(' ').slice(0, 120)
                    });
                } else if (fetchOutputFlag) {
                    addFinding({
                        ruleId: 'SENTINEL-SH-024',
                        name: 'Remote File Download (curl/wget)',
                        category: 'downloader',
                        severity: 'Low',
                        stage: 'staging',
                        line: cmdLine,
                        explanation: 'Downloads a remote file to a local path using curl or wget.',
                        snippet: words.join(' ').slice(0, 120)
                    });
                }
            }
            if (rootPathHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-013',
                    name: 'Sensitive Root or Boot Path Modification',
                    category: 'persistence',
                    severity: 'High',
                    stage: 'persistence',
                    line: cmdLine,
                    explanation: 'Modifies or writes files inside /root or /boot.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (droppedScriptTarget) {
                addFinding({
                    ruleId: 'SENTINEL-SH-016',
                    name: 'Script File Dropped via Redirection',
                    category: 'downloader',
                    severity: 'Medium',
                    stage: 'staging',
                    line: cmdLine,
                    explanation: `Writes executable script content to "${droppedScriptTarget}".`,
                    snippet: words.join(' ').slice(0, 120)
                });
            }
            if (selfDeleteHit) {
                addFinding({
                    ruleId: 'SENTINEL-SH-010',
                    name: 'Anti-Forensics Script Self-Deletion',
                    category: 'defence-evasion',
                    severity: 'High',
                    stage: 'evasion',
                    line: cmdLine,
                    explanation: 'Deletes the running script ($0) to evade forensic inspection.',
                    snippet: words.join(' ').slice(0, 120)
                });
            }
        }
    };

    // Single-pass streaming lexer + pipeline dispatcher with reusable arrays
    const pipeCmds = [];
    const pipeLines = [];
    let currentCmd = [];
    let currentCmdLine = 1;
    let i = 0;
    let line = 1;
    const len = code.length;

    const flushCmd = () => {
        if (currentCmd.length > 0) {
            pipeCmds.push(currentCmd);
            pipeLines.push(currentCmdLine);
            currentCmd = [];
        }
    };

    const flushPipe = (isBackground = false) => {
        flushCmd();
        if (pipeCmds.length > 0) {
            evaluatePipeline(pipeCmds, pipeLines, isBackground);
            pipeCmds.length = 0;
            pipeLines.length = 0;
        }
    };

    while (i < len) {
        const ch = code.charCodeAt(i);

        if (ch === 10) {
            flushPipe();
            line += 1;
            i += 1;
            continue;
        }
        if (ch === 32 || ch === 9 || ch === 13) {
            i += 1;
            continue;
        }
        if (ch === 92 && code.charCodeAt(i + 1) === 10) {
            line += 1;
            i += 2;
            continue;
        }
        if (ch === 35) {
            while (i < len && code.charCodeAt(i) !== 10) i += 1;
            continue;
        }
        if (ch === 124) {
            if (code.charCodeAt(i + 1) === 124) {
                flushPipe();
                i += 2;
            } else {
                flushCmd();
                i += 1;
            }
            continue;
        }
        if (ch === 38) {
            const isDoubleAmp = code.charCodeAt(i + 1) === 38;
            flushPipe(!isDoubleAmp);
            i += isDoubleAmp ? 2 : 1;
            continue;
        }
        if (ch === 59) {
            flushPipe();
            i += 1;
            continue;
        }

        let word = '';
        const wordLine = line;
        while (i < len) {
            const c = code.charCodeAt(i);
            if (c === 32 || c === 9 || c === 13 || c === 10 || c === 124 || c === 38 || c === 59) {
                break;
            }
            if (c === 39) {
                i += 1;
                const qStart = i;
                while (i < len && code.charCodeAt(i) !== 39) {
                    if (code.charCodeAt(i) === 10) line += 1;
                    i += 1;
                }
                word += code.slice(qStart, i);
                if (i < len) i += 1;
                continue;
            }
            if (c === 34) {
                i += 1;
                let segStart = i;
                while (i < len && code.charCodeAt(i) !== 34) {
                    const dc = code.charCodeAt(i);
                    if (dc === 92 && i + 1 < len) {
                        word += code.slice(segStart, i);
                        if (code.charCodeAt(i + 1) === 10) {
                            line += 1;
                            i += 2;
                        } else {
                            word += code[i + 1];
                            i += 2;
                        }
                        segStart = i;
                        continue;
                    }
                    if (dc === 10) line += 1;
                    i += 1;
                }
                word += code.slice(segStart, i);
                if (i < len) i += 1;
                continue;
            }
            if (c === 92 && i + 1 < len) {
                if (code.charCodeAt(i + 1) === 10) {
                    line += 1;
                    i += 2;
                    continue;
                }
                word += code[i + 1];
                i += 2;
                continue;
            }
            const uStart = i;
            while (i < len) {
                const uc = code.charCodeAt(i);
                if (uc === 32 || uc === 9 || uc === 13 || uc === 10 || uc === 124 || uc === 38 || uc === 59 || uc === 39 || uc === 34 || uc === 92) {
                    break;
                }
                i += 1;
            }
            word += code.slice(uStart, i);
        }

        if (word.length > 0) {
            if (currentCmd.length === 0) currentCmdLine = wordLine;
            currentCmd.push(word);
        }
    }

    flushPipe();
    return { parsed: true, findings, extractedPayloads, stages };
}

module.exports = {
    tokeniseShell,
    buildPipelines,
    analyseShellAst
};
