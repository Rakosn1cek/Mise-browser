// main/sentinel/receipts.js
// PII-scrubbed Markdown and JSON Audit & Incident Receipt generator

'use strict';

const path = require('node:path');
const { scrubPiiText } = require('./feeds');
const { scrubSensitiveUrl } = require('./urlSafety');

const RECEIPT_SCHEMA = 'mise-sentinel-audit-receipt-v1';

function buildAuditReceipt(report = {}, options = {}) {
    const rawFormat = String(options.format || 'markdown').trim().toLowerCase();
    const format = rawFormat === 'json' ? 'json' : 'markdown';
    const isPrivate = options.isPrivate === true;
    const scrubOpts = {
        username: options.username,
        homeDir: options.homeDir
    };

    let totalRedactions = 0;
    const redactionCategories = new Set();

    function scrubField(value, maxLen) {
        const str = String(value || '');
        const sliced = typeof maxLen === 'number' ? str.slice(0, maxLen) : str;
        const res = scrubPiiText(sliced, scrubOpts);
        totalRedactions += res.redactionCount;
        for (let i = 0; i < res.categories.length; i += 1) {
            redactionCategories.add(res.categories[i]);
        }
        return res.scrubbed;
    }

    const rawFileName = String((report && report.fileName) || 'snippet');
    const cleanFileName = scrubField(path.basename(rawFileName), 160) || 'snippet';

    let cleanRemoteUrl = '';
    if (!isPrivate && report && typeof report.remoteUrl === 'string' && report.remoteUrl.trim()) {
        cleanRemoteUrl = scrubField(scrubSensitiveUrl(report.remoteUrl.trim()), 300);
    }
    let cleanAurCommitLog = '';
    if (!isPrivate && report && report.aurMeta && typeof report.aurMeta.commitLogUrl === 'string' && report.aurMeta.commitLogUrl.trim()) {
        cleanAurCommitLog = scrubField(scrubSensitiveUrl(report.aurMeta.commitLogUrl.trim()), 300);
    }

    const rawVerdict = String((report && report.verdict) || 'clean').toLowerCase();
    const rawScore = Number(report && report.score) || 0;
    const cleanVerdictMessage = scrubField((report && report.verdictMessage) || '', 240);

    const rawFindings = Array.isArray(report && report.findings) ? report.findings.slice(0, 50) : [];
    const findings = rawFindings.map((f) => ({
        ruleId: String((f && f.ruleId) || ''),
        name: scrubField((f && f.name) || 'Finding', 160),
        severity: String((f && f.severity) || 'Medium'),
        category: String((f && f.category) || ''),
        stage: String((f && f.stage) || ''),
        line: Number(f && f.line) || 1,
        suppressed: Boolean(f && f.suppressed),
        explanation: scrubField((f && f.explanation) || '', 300),
        mitigation: scrubField((f && f.mitigation) || '', 240),
        snippet: scrubField((f && f.snippet) || '', 200)
    }));

    const narrativeObj = report && report.narrative && typeof report.narrative === 'object'
        ? report.narrative
        : null;
    const rawSteps = narrativeObj && Array.isArray(narrativeObj.steps)
        ? narrativeObj.steps.slice(0, 12)
        : [];
    const attackNarrative = {
        hasKillChain: Boolean(narrativeObj && narrativeObj.hasKillChain),
        steps: rawSteps.map((s) => ({
            phase: String((s && s.phase) || 'Stage'),
            summary: scrubField((s && s.summary) || '', 260)
        }))
    };

    const cdrInput = options.cdrSummary && typeof options.cdrSummary === 'object'
        ? options.cdrSummary
        : (report && report.cdr && typeof report.cdr === 'object' ? report.cdr : null);
    const cdr = cdrInput
        ? {
            format: String(cdrInput.format || ''),
            changed: Boolean(cdrInput.changed),
            removedItems: Array.isArray(cdrInput.removedItems)
                ? cdrInput.removedItems.slice(0, 25).map((item) => String(item))
                : [],
            bytesIn: typeof cdrInput.bytesIn === 'number' ? cdrInput.bytesIn : null,
            bytesOut: typeof cdrInput.bytesOut === 'number' ? cdrInput.bytesOut : null
        }
        : null;

    const generatedAt = new Date().toISOString();
    const workspaceLabel = isPrivate ? 'Private' : scrubField(options.workspace || 'Workspace 1', 80);
    const postureLabel = String(options.posture || 'standard');

    const receipt = {
        schema: RECEIPT_SCHEMA,
        generatedAt,
        appVersion: String(options.appVersion || ''),
        context: {
            workspace: workspaceLabel,
            posture: postureLabel,
            isPrivate
        },
        target: {
            fileName: cleanFileName,
            format: String((report && report.format) || 'unknown'),
            sha256: String((report && report.sha256) || ''),
            sizeBytes: report && report.metadata && typeof report.metadata.sizeBytes === 'number'
                ? report.metadata.sizeBytes
                : null,
            remoteUrl: cleanRemoteUrl,
            aurCommitLog: cleanAurCommitLog
        },
        verdict: {
            status: rawVerdict,
            score: rawScore,
            message: cleanVerdictMessage,
            stages: Array.isArray(report && report.stages) ? report.stages.map((s) => String(s)) : []
        },
        attackNarrative,
        findings,
        cdr,
        redactions: {
            count: totalRedactions,
            categories: Array.from(redactionCategories)
        }
    };

    const safeStem = cleanFileName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 48) || 'scan';
    const ext = format === 'json' ? 'json' : 'md';
    const suggestedFileName = `sentinel-receipt-${safeStem}.${ext}`;

    const content = format === 'json'
        ? JSON.stringify(receipt, null, 2)
        : formatMarkdownReceipt(receipt);

    return {
        allowed: true,
        format,
        suggestedFileName,
        content,
        receipt,
        redactions: receipt.redactions
    };
}

function formatMarkdownReceipt(receipt) {
    const lines = [
        '# Mise Sentinel Audit Receipt',
        '',
        `| Field | Value |`,
        `| :--- | :--- |`,
        `| Generated At | ${receipt.generatedAt} |`,
        `| Workspace | ${receipt.context.workspace} (${receipt.context.posture}) |`,
        `| Target | \`${receipt.target.fileName}\` (${receipt.target.format}) |`,
        `| Verdict | **${receipt.verdict.status.toUpperCase()}** (${receipt.verdict.score}/100) |`
    ];

    if (receipt.target.sha256) {
        lines.push(`| SHA-256 | \`${receipt.target.sha256}\` |`);
    }
    if (receipt.target.remoteUrl) {
        lines.push(`| Remote URL | \`${receipt.target.remoteUrl}\` |`);
    }
    if (receipt.target.aurCommitLog) {
        lines.push(`| AUR Commit Log | \`${receipt.target.aurCommitLog}\` |`);
    }
    if (receipt.verdict.message) {
        lines.push('', `> ${receipt.verdict.message}`);
    }

    if (receipt.attackNarrative.steps.length > 0) {
        lines.push('', '## Attack Narrative', '');
        for (let i = 0; i < receipt.attackNarrative.steps.length; i += 1) {
            const step = receipt.attackNarrative.steps[i];
            lines.push(`${i + 1}. **${step.phase}**: ${step.summary}`);
        }
    }

    lines.push('', `## Findings (${receipt.findings.length})`, '');
    if (receipt.findings.length === 0) {
        lines.push('No known threats or suspicious patterns detected.');
    } else {
        for (let i = 0; i < receipt.findings.length; i += 1) {
            const f = receipt.findings[i];
            const mutedNote = f.suppressed ? ' [suppressed]' : '';
            lines.push(`- **[${f.severity}] ${f.ruleId || 'RULE'}**: ${f.name} (L${f.line})${mutedNote}`);
            if (f.explanation) {
                lines.push(`  - Explanation: ${f.explanation}`);
            }
            if (f.mitigation) {
                lines.push(`  - Mitigation: ${f.mitigation}`);
            }
        }
    }

    if (receipt.cdr) {
        lines.push('', '## Local CDR Sanitisation', '');
        lines.push(`- Format: ${receipt.cdr.format || 'unknown'}`);
        lines.push(`- Changed: ${receipt.cdr.changed ? 'Yes' : 'No'}`);
        if (receipt.cdr.removedItems.length > 0) {
            lines.push(`- Stripped Elements: ${receipt.cdr.removedItems.join(', ')}`);
        }
    }

    lines.push(
        '',
        '---',
        `PII Redactions Applied: ${receipt.redactions.count}` +
        (receipt.redactions.categories.length > 0 ? ` (${receipt.redactions.categories.join(', ')})` : '')
    );

    return lines.join('\n');
}

module.exports = {
    RECEIPT_SCHEMA,
    buildAuditReceipt
};
