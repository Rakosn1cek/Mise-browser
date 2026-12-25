// scripts/check-codeql-sarif.js
// Evaluates CodeQL SARIF output and fails the workflow if any findings are present

'use strict';

const fs = require('node:fs');
const path = require('node:path');

function escapeMarkdownCell(value) {
    return String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, ' ');
}

/**
 * Parse all SARIF files in a directory and return normalised findings.
 * @param {string} sarifDir
 * @returns {{ files: string[], findings: Array<{ ruleId: string, level: string, file: string, line: number, message: string }> }}
 */
function parseSarifFiles(sarifDir) {
    const resolvedDir = path.resolve(sarifDir);
    if (!fs.existsSync(resolvedDir)) {
        throw new Error(`SARIF directory not found: ${resolvedDir}`);
    }

    const files = fs.readdirSync(resolvedDir)
        .filter((name) => name.endsWith('.sarif'))
        .sort();

    if (files.length === 0) {
        throw new Error(`No .sarif files found in ${resolvedDir}`);
    }

    const findings = [];
    for (let i = 0; i < files.length; i += 1) {
        const fullPath = path.join(resolvedDir, files[i]);
        const sarif = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        const runs = Array.isArray(sarif.runs) ? sarif.runs : [];

        for (let r = 0; r < runs.length; r += 1) {
            const results = Array.isArray(runs[r].results) ? runs[r].results : [];
            for (let j = 0; j < results.length; j += 1) {
                const res = results[j] || {};
                const loc = Array.isArray(res.locations) && res.locations[0]
                    ? res.locations[0].physicalLocation || {}
                    : {};
                const file = loc.artifactLocation && loc.artifactLocation.uri
                    ? String(loc.artifactLocation.uri)
                    : 'unknown';
                const line = loc.region && Number.isInteger(loc.region.startLine)
                    ? loc.region.startLine
                    : 1;
                findings.push({
                    ruleId: String(res.ruleId || 'unknown-rule'),
                    level: String(res.level || 'warning'),
                    file,
                    line,
                    message: String((res.message && res.message.text) || 'CodeQL finding detected')
                });
            }
        }
    }

    return { files, findings };
}

/**
 * Render a Markdown summary table for GitHub Actions step summaries.
 * @param {Array<{ ruleId: string, level: string, file: string, line: number, message: string }>} findings
 * @param {string[]} files
 * @returns {string}
 */
function formatSarifSummary(findings, files) {
    const lines = [
        '### CodeQL Pre-Merge Security Scan',
        '',
        `- **SARIF files analysed**: ${files.length}`,
        `- **Findings**: ${findings.length}`
    ];

    if (findings.length === 0) {
        lines.push('', 'No CodeQL security findings detected.');
        return lines.join('\n');
    }

    lines.push(
        '',
        '| Rule | Level | Location | Message |',
        '| :--- | :--- | :--- | :--- |'
    );

    for (let i = 0; i < findings.length; i += 1) {
        const f = findings[i];
        const location = `${f.file}:${f.line}`;
        lines.push(
            `| ${escapeMarkdownCell(f.ruleId)} | ${escapeMarkdownCell(f.level)} | ${escapeMarkdownCell(location)} | ${escapeMarkdownCell(f.message)} |`
        );
    }

    return lines.join('\n');
}

function parseDirArg(argv) {
    let dir = '.tmp-codeql-sarif';
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--dir' && argv[i + 1]) {
            dir = argv[i + 1];
            i += 1;
        }
    }
    return dir;
}

function main() {
    const sarifDir = parseDirArg(process.argv.slice(2));
    const { files, findings } = parseSarifFiles(sarifDir);
    const summary = formatSarifSummary(findings, files);

    if (process.env.GITHUB_STEP_SUMMARY) {
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`, 'utf8');
    }

    console.log(`CodeQL SARIF check: ${files.length} file(s), ${findings.length} finding(s).`);

    for (let i = 0; i < findings.length; i += 1) {
        const f = findings[i];
        const cleanMsg = f.message.replace(/\r?\n/g, ' ');
        console.log(`::error file=${f.file},line=${f.line}::[${f.ruleId}] ${cleanMsg}`);
    }

    if (findings.length > 0) {
        process.exitCode = 1;
    }
}

if (require.main === module) {
    try {
        main();
    } catch (err) {
        console.error(err?.message || String(err));
        process.exitCode = 1;
    }
}

module.exports = {
    parseSarifFiles,
    formatSarifSummary
};
