// scripts/triage-sentinel-candidate.js
// Automated triage validator for Mise Sentinel community rule candidate issues

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { scrubPiiText } = require('../main/sentinel/feeds');
const {
    DEFAULT_BENIGN_CORPUS_PATH,
    loadBenignCorpus,
    validateFeedRules
} = require('./build-sentinel-feed');

const FENCED_JSON_RE = /```json\s*\r?\n([\s\S]*?)```/i;

/**
 * Extract the first fenced JSON code block from an issue body.
 * @param {string} issueBody
 * @returns {string | null}
 */
function extractFencedJson(issueBody) {
    const match = FENCED_JSON_RE.exec(String(issueBody || ''));
    return match ? match[1].trim() : null;
}

/**
 * Validate a community Sentinel rule candidate issue body and build a Markdown report.
 * @param {string} issueBody
 * @param {object} [options]
 * @returns {{ passed: boolean, kind: string, checks: Array<{ name: string, status: string, detail: string }>, warnings: string[], errors: string[], reportMarkdown: string }}
 */
function triageCandidateIssue(issueBody, { benignCorpusPath = DEFAULT_BENIGN_CORPUS_PATH } = {}) {
    const bodyText = String(issueBody || '');
    const checks = [];
    const warnings = [];
    const errors = [];
    let kind = 'unknown';

    const bodyPii = scrubPiiText(bodyText);
    if (bodyPii.redactionCount > 0) {
        warnings.push(`Potential unredacted PII detected in issue body (${bodyPii.categories.join(', ')}).`);
        checks.push({
            name: 'PII Scrub Check',
            status: 'WARN',
            detail: `Detected ${bodyPii.redactionCount} unredacted item(s): ${bodyPii.categories.join(', ')}`
        });
    } else {
        checks.push({
            name: 'PII Scrub Check',
            status: 'PASS',
            detail: 'No unredacted secrets, emails, or personal paths detected.'
        });
    }

    const rawJson = extractFencedJson(bodyText);
    if (!rawJson) {
        errors.push('Missing fenced ```json ... ``` payload block in issue body.');
        checks.push({
            name: 'JSON Payload Extraction',
            status: 'FAIL',
            detail: 'No fenced ```json block found.'
        });
        return buildResult({ passed: false, kind, checks, warnings, errors });
    }

    let payload;
    try {
        payload = JSON.parse(rawJson);
    } catch (err) {
        errors.push(`Invalid JSON payload: ${err.message}`);
        checks.push({
            name: 'JSON Payload Extraction',
            status: 'FAIL',
            detail: `JSON parse error: ${err.message}`
        });
        return buildResult({ passed: false, kind, checks, warnings, errors });
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        errors.push('Candidate JSON payload must be an object.');
        checks.push({
            name: 'JSON Payload Extraction',
            status: 'FAIL',
            detail: 'Payload is not a JSON object.'
        });
        return buildResult({ passed: false, kind, checks, warnings, errors });
    }

    checks.push({
        name: 'JSON Payload Extraction',
        status: 'PASS',
        detail: 'Parsed fenced JSON object successfully.'
    });

    const jsonPii = scrubPiiText(rawJson);
    if (jsonPii.redactionCount > 0 && bodyPii.redactionCount === 0) {
        warnings.push(`Potential unredacted PII detected in JSON payload (${jsonPii.categories.join(', ')}).`);
    }

    const candidateRule = (payload.rule && typeof payload.rule === 'object' && !Array.isArray(payload.rule))
        ? payload.rule
        : payload;

    const isDeclarativeRule = Boolean(
        candidateRule &&
        typeof candidateRule === 'object' &&
        candidateRule.strings !== undefined &&
        candidateRule.condition !== undefined
    );

    if (payload.schema === 'mise-sentinel-rule-candidate-v1' && !isDeclarativeRule) {
        kind = 'observation-bundle';
        const missing = [];
        if (typeof payload.title !== 'string' || !payload.title.trim()) missing.push('title');
        if (typeof payload.category !== 'string' || !payload.category.trim()) missing.push('category');
        if (typeof payload.sampleSnippet !== 'string' || !payload.sampleSnippet.trim()) missing.push('sampleSnippet');

        if (missing.length > 0) {
            errors.push(`Observation bundle missing required field(s): ${missing.join(', ')}`);
            checks.push({
                name: 'Observation Bundle Schema',
                status: 'FAIL',
                detail: `Missing field(s): ${missing.join(', ')}`
            });
        } else {
            checks.push({
                name: 'Observation Bundle Schema',
                status: 'PASS',
                detail: `Valid observation bundle (${payload.category}). Ready for rule authoring.`
            });
        }
        return buildResult({ passed: errors.length === 0, kind, checks, warnings, errors });
    }

    if (isDeclarativeRule) {
        kind = 'yara-rule';
        const benignCorpus = loadBenignCorpus(benignCorpusPath);
        const gate = validateFeedRules([candidateRule], {
            benignCorpus,
            requireProvenance: true
        });

        if (gate.valid) {
            checks.push({
                name: 'Provenance, YARA & Benign Corpus Gate',
                status: 'PASS',
                detail: `Rule ${candidateRule.id} compiled, matched all testVectors, and passed ${benignCorpus.length} benign corpus checks.`
            });
        } else {
            for (let i = 0; i < gate.errors.length; i += 1) {
                const err = gate.errors[i];
                errors.push(`[${err.stage}] ${err.ruleId}: ${err.message}`);
            }
            checks.push({
                name: 'Provenance, YARA & Benign Corpus Gate',
                status: 'FAIL',
                detail: `${gate.errors.length} validation failure(s).`
            });
        }
        return buildResult({ passed: errors.length === 0, kind, checks, warnings, errors });
    }

    errors.push('Payload is neither a valid mise-sentinel-rule-candidate-v1 bundle nor a declarative YARA rule (missing strings/condition).');
    checks.push({
        name: 'Candidate Type Check',
        status: 'FAIL',
        detail: 'Unrecognised candidate payload schema.'
    });
    return buildResult({ passed: false, kind, checks, warnings, errors });
}

function escapeMarkdownCell(value) {
    return String(value)
        .replace(/\\/g, '\\\\')
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, ' ');
}

function buildResult({ passed, kind, checks, warnings, errors }) {
    const badge = passed ? 'PASS' : 'FAIL';
    const lines = [
        `### Mise Sentinel Candidate Triage: ${badge}`,
        '',
        `- **Candidate Type**: \`${kind}\``,
        '',
        '| Check | Status | Details |',
        '| :--- | :--- | :--- |'
    ];

    for (let i = 0; i < checks.length; i += 1) {
        const c = checks[i];
        lines.push(`| ${escapeMarkdownCell(c.name)} | ${escapeMarkdownCell(c.status)} | ${escapeMarkdownCell(c.detail)} |`);
    }

    if (warnings.length > 0) {
        lines.push('', '#### Warnings');
        for (let i = 0; i < warnings.length; i += 1) {
            lines.push(`- ${warnings[i]}`);
        }
    }

    if (errors.length > 0) {
        lines.push('', '#### Errors');
        for (let i = 0; i < errors.length; i += 1) {
            lines.push(`- ${errors[i]}`);
        }
    }

    return {
        passed,
        kind,
        checks,
        warnings,
        errors,
        reportMarkdown: lines.join('\n')
    };
}

function parseCliArgs(argv) {
    const flags = {};
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg.startsWith('--')) {
            const key = arg.slice(2);
            const next = argv[i + 1];
            if (!next || next.startsWith('--')) {
                throw new Error(`Missing value for argument: ${arg}`);
            }
            flags[key] = next;
            i += 1;
        }
    }
    return flags;
}

function main() {
    const flags = parseCliArgs(process.argv.slice(2));
    let issueBody = '';
    if (flags['body-env']) {
        issueBody = process.env[flags['body-env']] || '';
    } else if (flags.in) {
        issueBody = fs.readFileSync(path.resolve(flags.in), 'utf8');
    } else {
        throw new Error('Usage: node scripts/triage-sentinel-candidate.js <--body-env ENV | --in file> [--out-report file] [--benign-corpus file]');
    }

    const res = triageCandidateIssue(issueBody, {
        benignCorpusPath: flags['benign-corpus'] || DEFAULT_BENIGN_CORPUS_PATH
    });

    if (flags['out-report']) {
        fs.writeFileSync(path.resolve(flags['out-report']), `${res.reportMarkdown}\n`, 'utf8');
    } else {
        console.log(res.reportMarkdown);
    }

    if (!res.passed) {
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
    extractFencedJson,
    triageCandidateIssue
};
