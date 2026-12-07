// engine/osAv.js
// Opt-in OS antivirus second-opinion runner via execFile argument arrays (never a shell)

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');

const DEFAULT_OSAV_TIMEOUT_MS = 60000;

function checkCommandExists(cmd, execFileImpl) {
    return new Promise((resolve) => {
        execFileImpl(cmd, ['--version'], { timeout: 3000, shell: false }, (err) => {
            if (err && err.code === 'ENOENT') {
                resolve(false);
                return;
            }
            resolve(true);
        });
    });
}

async function detectOsAv({
    platform = process.platform,
    execFileImpl = childProcess.execFile,
    existsSync = fs.existsSync
} = {}) {
    if (platform === 'linux') {
        const hasSocket =
            existsSync('/run/clamav/clamd.ctl') ||
            existsSync('/var/run/clamav/clamd.ctl');
        if (hasSocket && await checkCommandExists('clamdscan', execFileImpl)) {
            return { available: true, engine: 'clamdscan', command: 'clamdscan' };
        }
        if (await checkCommandExists('clamscan', execFileImpl)) {
            return { available: true, engine: 'clamscan', command: 'clamscan' };
        }
        return { available: false, engine: null, command: null };
    }

    if (platform === 'win32') {
        const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
        const defenderPath = path.join(programFiles, 'Windows Defender', 'MpCmdRun.exe');
        if (existsSync(defenderPath)) {
            return { available: true, engine: 'defender', command: defenderPath };
        }
        return { available: false, engine: null, command: null };
    }

    if (platform === 'darwin') {
        if (existsSync('/usr/sbin/spctl')) {
            return { available: true, engine: 'spctl', command: '/usr/sbin/spctl' };
        }
        return { available: false, engine: null, command: null };
    }

    return { available: false, engine: null, command: null };
}

function buildScanArgs(engine, filePath) {
    if (engine === 'clamdscan') {
        return ['--no-summary', '--fdpass', filePath];
    }
    if (engine === 'clamscan') {
        return ['--no-summary', filePath];
    }
    if (engine === 'defender') {
        return ['-Scan', '-ScanType', '3', '-File', filePath, '-DisableRemediation'];
    }
    if (engine === 'spctl') {
        return ['--assess', '--type', 'execute', filePath];
    }
    return [filePath];
}

async function runOsAvScan(filePath, {
    enabled = false,
    timeoutMs = DEFAULT_OSAV_TIMEOUT_MS,
    platform = process.platform,
    execFileImpl = childProcess.execFile,
    existsSync = fs.existsSync
} = {}) {
    if (enabled !== true) {
        return { executed: false, infected: false, engine: null, reason: 'disabled', output: '' };
    }

    const detected = await detectOsAv({ platform, execFileImpl, existsSync });
    if (!detected.available) {
        return { executed: false, infected: false, engine: null, reason: 'unavailable', output: '' };
    }

    const args = buildScanArgs(detected.engine, filePath);

    return new Promise((resolve) => {
        execFileImpl(detected.command, args, { timeout: timeoutMs, shell: false }, (err, stdout, stderr) => {
            const output = `${stdout || ''}\n${stderr || ''}`.trim();
            if (!err) {
                resolve({
                    executed: true,
                    infected: false,
                    engine: detected.engine,
                    exitCode: 0,
                    output
                });
                return;
            }

            // ClamAV exit code 1 = virus found; Defender exit code 2 = threat found; spctl exit != 0 = rejected
            const exitCode = typeof err.code === 'number' ? err.code : -1;
            const infected =
                (detected.engine === 'clamscan' || detected.engine === 'clamdscan') ? exitCode === 1 :
                (detected.engine === 'defender') ? exitCode === 2 :
                (detected.engine === 'spctl') ? exitCode !== 0 :
                false;

            resolve({
                executed: true,
                infected,
                engine: detected.engine,
                exitCode,
                output: output || err.message
            });
        });
    });
}

module.exports = {
    DEFAULT_OSAV_TIMEOUT_MS,
    detectOsAv,
    buildScanArgs,
    runOsAvScan
};
