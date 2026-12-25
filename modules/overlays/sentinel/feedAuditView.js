// modules/overlays/sentinel/feedAuditView.js
// Signed Feed Audit list and PII-scrubbed Rule Candidate builder (100% textContent)

import { state } from '../../state.js';
import { clearElement, makeTextEl } from './domUtils.js';

let lastCandidateResult = null;

export async function refreshFeedAudit() {
    const listEl = document.getElementById('SentinelFeedRulesList');
    const statusEl = document.getElementById('SentinelFeedStatus');
    if (!listEl) return;
    clearElement(listEl);

    if (!window.miseAPI || typeof window.miseAPI.sentinelGetFeedAudit !== 'function') {
        listEl.appendChild(makeTextEl('p', 'sentinel-status-text', 'Feed audit API unavailable.'));
        return;
    }

    try {
        const audit = await window.miseAPI.sentinelGetFeedAudit();
        const rules = Array.isArray(audit.rules) ? audit.rules : [];
        if (statusEl) {
            statusEl.textContent = audit.installed
                ? `Installed feed v${audit.version} (${rules.length} rule(s), signed feeds ${audit.signedFeeds ? 'enabled' : 'disabled'}).`
                : `No external feed installed locally (signed feeds ${audit.signedFeeds ? 'enabled' : 'disabled'}).`;
        }
        if (rules.length === 0) {
            listEl.appendChild(makeTextEl('p', 'sentinel-status-text', 'No community feed rules installed.'));
            return;
        }
        for (let i = 0; i < rules.length; i += 1) {
            const r = rules[i];
            const item = makeTextEl('div', 'sentinel-quarantine-item');
            const info = makeTextEl('div', '');
            info.appendChild(makeTextEl('div', 'sentinel-narrative-phase', `${r.id} [${r.category}] by ${r.author} (${r.createdAt})`));
            info.appendChild(makeTextEl('div', 'sentinel-status-text', r.description));
            if (r.falsePositiveNotes) {
                info.appendChild(makeTextEl('div', 'sentinel-status-text', `FP notes: ${r.falsePositiveNotes}`));
            }
            const vecCount = Array.isArray(r.testVectors)
                ? r.testVectors.length
                : (r.testVectors && Array.isArray(r.testVectors.malicious) ? r.testVectors.malicious.length : 0);
            info.appendChild(makeTextEl('div', 'sentinel-status-text', `Test vectors: ${vecCount} | Ed25519 sig: ${String(r.signature || '').slice(0, 16)}...`));
            item.appendChild(info);
            listEl.appendChild(item);
        }
    } catch (err) {
        listEl.appendChild(makeTextEl('p', 'sentinel-status-text', err && err.message ? err.message : 'Failed to load feed audit.'));
    }
}

export async function previewRuleCandidate({ getCurrentReport } = {}) {
    const descEl = document.getElementById('SentinelCandidateDesc');
    const sampleEl = document.getElementById('SentinelCandidateSample');
    const statusEl = document.getElementById('SentinelCandidateStatus');
    const previewEl = document.getElementById('SentinelCandidatePreview');
    const copyBtn = document.getElementById('SentinelCopyCandidateBtn');
    const issueBtn = document.getElementById('SentinelOpenIssueBtn');
    if (!window.miseAPI || typeof window.miseAPI.sentinelBuildRuleCandidate !== 'function') return;

    const isPrivate = Boolean(state.globalPrivateModeActive || state.sessionState?.current_workspace === 'Private');
    if (isPrivate) {
        if (statusEl) statusEl.textContent = 'Candidate submission is disabled in Private Mode.';
        return;
    }

    const currentReport = typeof getCurrentReport === 'function' ? getCurrentReport() : null;

    try {
        const res = await window.miseAPI.sentinelBuildRuleCandidate({
            title: currentReport && currentReport.fileName ? `Candidate from ${currentReport.fileName}` : 'Community Rule Candidate',
            description: descEl ? descEl.value.trim() : '',
            category: 'obfuscation',
            sampleSnippet: sampleEl ? sampleEl.value : '',
            findings: currentReport && Array.isArray(currentReport.findings) ? currentReport.findings : [],
            isPrivate: false
        });
        if (!res || !res.allowed) {
            if (statusEl) statusEl.textContent = res && res.reason === 'PRIVATE_MODE' ? 'Blocked in Private Mode.' : 'Unable to generate candidate.';
            return;
        }
        lastCandidateResult = res;
        if (previewEl) {
            previewEl.textContent = res.json;
            previewEl.style.display = 'block';
        }
        if (statusEl) {
            statusEl.textContent = `Scrubbed ${res.redactions.count} sensitive item(s) locally.`;
        }
        if (copyBtn) copyBtn.disabled = false;
        if (issueBtn) issueBtn.disabled = false;
    } catch (err) {
        if (statusEl) statusEl.textContent = err && err.message ? err.message : 'Failed to scrub candidate.';
    }
}

export function copyLastRuleCandidate() {
    if (lastCandidateResult && lastCandidateResult.json && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(lastCandidateResult.json).catch(() => {});
    }
}

export function openLastRuleCandidateIssue() {
    if (lastCandidateResult && lastCandidateResult.issueUrl && window.miseAPI && typeof window.miseAPI.openExternal === 'function') {
        window.miseAPI.openExternal(lastCandidateResult.issueUrl);
    }
}
