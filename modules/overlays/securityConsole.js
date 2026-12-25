// modules/overlays/securityConsole.js
// Mise Sentinel Security Console, Quarantine Manager, and Preferences controller (100% textContent)

import { state } from '../state.js';
import { focusActiveWebview } from '../utils.js';
import { ensureOverlayMounted } from '../templateLoader.js';
import { cancelSentinelPreclickPreview } from './sentinelPreview.js';
import { dismissSocialGuardCard } from './sentinelSocialGuard.js';
import { syncSentinelStatusBadge, cycleActiveWorkspaceSentinelPosture } from '../statusBar.js';

const SEVERITY_WEIGHTS = { Critical: 60, High: 25, Medium: 10, Low: 5 };
const CLEAN_MSG = 'No known threats or suspicious patterns detected.';

let currentReport = null;
let selectedFindingIdx = 0;
let showDecodedLayers = false;
let activeTab = 'scanner';
let mutedRulesSet = new Set();
let lastCandidateResult = null;

function recomputeReportScore(report) {
    if (!report || !Array.isArray(report.findings)) return report;
    let score = 0;
    let hasCritical = false;
    let hasHigh = false;
    let suppressedCount = 0;
    for (let i = 0; i < report.findings.length; i += 1) {
        const f = report.findings[i];
        if (f.ruleId && mutedRulesSet.has(f.ruleId)) {
            f.suppressed = true;
            suppressedCount += 1;
            continue;
        }
        f.suppressed = false;
        score += SEVERITY_WEIGHTS[f.severity] || 0;
        if (f.severity === 'Critical') hasCritical = true;
        if (f.severity === 'High') hasHigh = true;
    }
    const capped = Math.min(100, score);
    let verdict = 'clean';
    if (capped > 60 || hasCritical) verdict = 'danger';
    else if (capped >= 21 || hasHigh) verdict = 'caution';
    report.score = capped;
    report.verdict = verdict;
    if (verdict === 'clean') {
        report.verdictMessage = CLEAN_MSG;
    } else {
        const stageNote = Array.isArray(report.stages) && report.stages.length > 0
            ? ` (stages: ${report.stages.join(', ')})`
            : '';
        const filterNote = suppressedCount > 0 ? ` [${suppressedCount} suppressed]` : '';
        report.verdictMessage = `${verdict.toUpperCase()}: score ${capped}/100${stageNote}${filterNote}`;
    }
    return report;
}

function clearElement(el) {
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);
}

function makeTextEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
}

function focusOverlayContainer(overlay) {
    if (!overlay) return;
    if (document.activeElement && !overlay.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
    }
    if (typeof overlay.focus === 'function') {
        overlay.focus({ preventScroll: true });
    }
}

function switchTab(tabName) {
    activeTab = tabName;
    const tabs = ['scanner', 'report', 'quarantine', 'feeds'];
    for (let i = 0; i < tabs.length; i += 1) {
        const t = tabs[i];
        const cap = t.charAt(0).toUpperCase() + t.slice(1);
        const btn = document.getElementById(`SentinelTabBtn${cap}`);
        const panel = document.getElementById(`SentinelPanel${cap}`);
        const isActive = t === tabName;
        if (btn) {
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        }
        if (panel) {
            panel.style.display = isActive ? 'flex' : 'none';
        }
    }
    if (tabName === 'quarantine') {
        refreshQuarantineList().catch(() => {});
    } else if (tabName === 'feeds') {
        refreshFeedAudit().catch(() => {});
    }
    if (tabName !== 'scanner') {
        focusOverlayContainer(document.getElementById('SecurityConsoleOverlay'));
    }
}

function renderFindingDetail() {
    const detailEl = document.getElementById('SentinelFindingDetail');
    if (!detailEl) return;
    clearElement(detailEl);

    if (!currentReport || !Array.isArray(currentReport.findings) || currentReport.findings.length === 0) {
        detailEl.appendChild(makeTextEl('p', 'sentinel-status-text', CLEAN_MSG));
        return;
    }

    const f = currentReport.findings[selectedFindingIdx] || currentReport.findings[0];
    const metaParts = [
        `${f.ruleId || 'RULE'} (${f.severity || 'Medium'})`,
        f.category ? `Category: ${f.category}` : '',
        f.stage ? `Stage: ${f.stage}` : '',
        f.line ? `Line ${f.line}` : ''
    ].filter(Boolean);
    detailEl.appendChild(makeTextEl('h4', '', metaParts.join(' | ')));
    detailEl.appendChild(makeTextEl('div', 'sentinel-detail-section-label', 'Summary'));
    detailEl.appendChild(makeTextEl('p', '', f.name || 'Finding'));
    if (f.explanation) {
        detailEl.appendChild(makeTextEl('div', 'sentinel-detail-section-label', 'What Was Detected'));
        detailEl.appendChild(makeTextEl('p', 'sentinel-status-text', f.explanation));
    }
    if (f.mitigation) {
        detailEl.appendChild(makeTextEl('div', 'sentinel-detail-section-label', 'Recommended Action'));
        detailEl.appendChild(makeTextEl('p', 'sentinel-status-text', f.mitigation));
    }
    if (f.snippet) {
        detailEl.appendChild(makeTextEl('div', 'sentinel-detail-section-label', 'Matched Evidence'));
        detailEl.appendChild(makeTextEl('pre', 'sentinel-input', f.snippet));
    }
    detailEl.appendChild(makeTextEl('p', 'sentinel-status-text', 'Press "s" to mute/unmute this rule, or "l" to inspect decoded payload layers.'));
}

function renderReportMeta(report) {
    const metaEl = document.getElementById('SentinelReportMeta');
    if (!metaEl) return;
    clearElement(metaEl);
    if (!report) return;

    const counts = { Critical: 0, High: 0, Medium: 0, Low: 0 };
    const findings = Array.isArray(report.findings) ? report.findings : [];
    for (let i = 0; i < findings.length; i += 1) {
        if (findings[i].suppressed) continue;
        const sev = findings[i].severity || 'Medium';
        if (Object.hasOwn(counts, sev)) counts[sev] += 1;
    }

    const items = [
        `Target: ${report.fileName || 'snippet'}`,
        `Format: ${report.format || 'unknown'}`,
        report.metadata && typeof report.metadata.sizeBytes === 'number' ? `Size: ${report.metadata.sizeBytes} B` : '',
        typeof report.elapsedMs === 'number' ? `Scan Time: ${report.elapsedMs.toFixed(1)} ms` : '',
        report.sha256 ? `SHA-256: ${report.sha256.slice(0, 16)}...` : '',
        `Severity: ${counts.Critical} Critical, ${counts.High} High, ${counts.Medium} Medium, ${counts.Low} Low`,
        Array.isArray(report.stages) && report.stages.length > 0 ? `Kill-Chain Stages: ${report.stages.join(' -> ')}` : '',
        Array.isArray(report.decodedLayers) ? `Decoded Layers: ${report.decodedLayers.length}` : ''
    ].filter(Boolean);

    for (let i = 0; i < items.length; i += 1) {
        metaEl.appendChild(makeTextEl('span', '', items[i]));
    }
}

function jumpToFinding(ruleId, line) {
    if (!currentReport || !Array.isArray(currentReport.findings)) return;
    let idx = currentReport.findings.findIndex(
        (f) => f && f.ruleId === ruleId && (line === undefined || line === null || Number(f.line || 1) === Number(line))
    );
    if (idx === -1) {
        idx = currentReport.findings.findIndex((f) => f && f.ruleId === ruleId);
    }
    if (idx >= 0) {
        selectedFindingIdx = idx;
        renderReport();
        const selectedRow = document.querySelector('#SentinelFindingsList .sentinel-finding-row.selected');
        if (selectedRow && typeof selectedRow.scrollIntoView === 'function') {
            selectedRow.scrollIntoView({ block: 'nearest' });
        }
    }
}

function renderNarrativeCard(report) {
    const cardEl = document.getElementById('SentinelNarrativeCard');
    if (!cardEl) return;
    clearElement(cardEl);

    const narrative = report && report.narrative ? report.narrative : null;
    const steps = narrative && Array.isArray(narrative.steps) ? narrative.steps : [];
    const decodedSteps = narrative && narrative.decodedStory && Array.isArray(narrative.decodedStory.steps)
        ? narrative.decodedStory.steps
        : [];

    if (!narrative || (steps.length === 0 && decodedSteps.length === 0)) {
        cardEl.style.display = 'none';
        return;
    }

    const header = makeTextEl('div', 'sentinel-narrative-header');
    header.appendChild(makeTextEl('span', 'sentinel-narrative-title', 'Attack Narrative'));
    if (narrative.hasKillChain) {
        header.appendChild(makeTextEl('span', 'sentinel-narrative-kc-badge', 'Kill-Chain'));
    }
    cardEl.appendChild(header);

    if (steps.length > 0) {
        const stepsEl = makeTextEl('div', 'sentinel-narrative-steps');
        for (let i = 0; i < steps.length; i += 1) {
            const step = steps[i];
            const row = makeTextEl('div', 'sentinel-narrative-step');
            row.appendChild(makeTextEl('span', 'sentinel-narrative-phase', `${i + 1}. ${step.phase}`));
            row.appendChild(makeTextEl('span', 'sentinel-narrative-summary', step.summary));

            const evList = Array.isArray(step.evidence) ? step.evidence : [];
            if (evList.length > 0) {
                const evRow = makeTextEl('div', 'sentinel-narrative-evidence');
                for (let j = 0; j < evList.length; j += 1) {
                    const ev = evList[j];
                    const shortId = String(ev.ruleId || 'RULE').replace(/^SENTINEL-/, '');
                    const loc = ev.offset !== null && ev.offset !== undefined ? `@${ev.offset}` : `L${ev.line || 1}`;
                    const btn = makeTextEl('button', 'sentinel-evidence-badge', `${shortId} ${loc}`);
                    btn.type = 'button';
                    btn.title = ev.snippet ? `${ev.ruleId}: ${ev.snippet}` : String(ev.ruleId || '');
                    btn.addEventListener('click', () => jumpToFinding(ev.ruleId, ev.line));
                    evRow.appendChild(btn);
                }
                row.appendChild(evRow);
            }
            stepsEl.appendChild(row);
        }
        cardEl.appendChild(stepsEl);
    }

    if (decodedSteps.length > 0) {
        const storyEl = makeTextEl('div', 'sentinel-decoded-story');
        storyEl.appendChild(makeTextEl('span', 'sentinel-detail-section-label', 'Decoded Layers Story'));
        const listEl = makeTextEl('div', 'sentinel-decoded-story-list');
        for (let i = 0; i < decodedSteps.length; i += 1) {
            const dStep = decodedSteps[i];
            const isNested = Number(dStep.depth) > 1;
            const itemText = isNested ? `-> ${dStep.summary}` : dStep.summary;
            listEl.appendChild(
                makeTextEl('div', `sentinel-decoded-story-item${isNested ? ' nested' : ''}`, itemText)
            );
        }
        storyEl.appendChild(listEl);
        cardEl.appendChild(storyEl);
    }

    cardEl.style.display = 'flex';
}

function renderReport() {
    const banner = document.getElementById('SentinelVerdictBanner');
    const badge = document.getElementById('SentinelVerdictBadge');
    const msg = document.getElementById('SentinelVerdictMessage');
    const scoreEl = document.getElementById('SentinelVerdictScore');
    const listEl = document.getElementById('SentinelFindingsList');
    const layersEl = document.getElementById('SentinelDecodedLayers');

    if (!banner || !listEl) return;
    clearElement(listEl);

    if (!currentReport) {
        banner.className = 'sentinel-verdict-banner clean';
        if (badge) badge.textContent = 'IDLE';
        if (msg) msg.textContent = 'No scan report loaded yet.';
        if (scoreEl) scoreEl.textContent = '0 / 100';
        renderReportMeta(null);
        renderNarrativeCard(null);
        renderFindingDetail();
        return;
    }

    const updated = recomputeReportScore(currentReport);
    banner.className = `sentinel-verdict-banner ${updated.verdict || 'clean'}`;
    if (badge) badge.textContent = String(updated.verdict || 'clean').toUpperCase();
    if (msg) msg.textContent = updated.verdictMessage || CLEAN_MSG;
    if (scoreEl) scoreEl.textContent = `${updated.score || 0} / 100`;
    renderReportMeta(updated);
    renderNarrativeCard(updated);

    const findings = Array.isArray(updated.findings) ? updated.findings : [];
    if (selectedFindingIdx >= findings.length) selectedFindingIdx = Math.max(0, findings.length - 1);

    if (findings.length === 0) {
        listEl.appendChild(makeTextEl('p', 'sentinel-status-text', CLEAN_MSG));
    } else {
        for (let i = 0; i < findings.length; i += 1) {
            const f = findings[i];
            const lineLabel = f.line ? `[L${f.line}] ` : '';
            const row = makeTextEl(
                'div',
                `sentinel-finding-row${i === selectedFindingIdx ? ' selected' : ''}${f.suppressed ? ' suppressed' : ''}`,
                `${lineLabel}[${f.severity || 'Medium'}] ${f.ruleId || ''} : ${f.name || ''}`
            );
            row.addEventListener('click', () => {
                selectedFindingIdx = i;
                renderReport();
            });
            listEl.appendChild(row);
        }
    }

    renderFindingDetail();

    if (layersEl) {
        clearElement(layersEl);
        const layers = Array.isArray(updated.decodedLayers) ? updated.decodedLayers : [];
        layersEl.style.display = showDecodedLayers ? 'block' : 'none';
        if (showDecodedLayers) {
            if (layers.length === 0) {
                layersEl.appendChild(makeTextEl('p', 'sentinel-status-text', 'No decoded obfuscation layers in this payload.'));
            } else {
                const decodedSteps = updated.narrative && updated.narrative.decodedStory && Array.isArray(updated.narrative.decodedStory.steps)
                    ? updated.narrative.decodedStory.steps
                    : [];
                for (let i = 0; i < layers.length; i += 1) {
                    const layer = layers[i];
                    const label = decodedSteps[i] && decodedSteps[i].summary
                        ? decodedSteps[i].summary
                        : `Layer ${layer.depth || i + 1} (${layer.method || 'decoded'}):`;
                    layersEl.appendChild(makeTextEl('div', 'sentinel-status-text', label));
                    layersEl.appendChild(makeTextEl('pre', 'sentinel-input', String(layer.text || '').slice(0, 2000)));
                }
            }
        }
    }
}

async function toggleSuppressSelected() {
    if (!currentReport || !Array.isArray(currentReport.findings) || currentReport.findings.length === 0) return;
    const f = currentReport.findings[selectedFindingIdx];
    if (!f || !f.ruleId) return;

    if (mutedRulesSet.has(f.ruleId)) {
        mutedRulesSet.delete(f.ruleId);
    } else {
        mutedRulesSet.add(f.ruleId);
    }
    if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        await window.miseAPI.updateBrowserSettings({ sentinel_muted_rules: Array.from(mutedRulesSet) });
    }
    renderReport();
}

async function exportCurrentAuditReceipt(format) {
    const statusEl = document.getElementById('SentinelReceiptStatus');
    if (!currentReport) {
        if (statusEl) statusEl.textContent = 'Run a scan before exporting a receipt.';
        return;
    }
    if (!window.miseAPI || typeof window.miseAPI.sentinelExportAuditReceipt !== 'function') {
        if (statusEl) statusEl.textContent = 'Receipt export API unavailable.';
        return;
    }

    const workspace = state.sessionState?.current_workspace || 'Workspace 1';
    const isPrivate = Boolean(state.globalPrivateModeActive || workspace === 'Private');

    try {
        const res = await window.miseAPI.sentinelExportAuditReceipt({
            report: currentReport,
            format,
            workspace,
            isPrivate
        });
        if (!res || !res.allowed || typeof res.content !== 'string') {
            if (statusEl) statusEl.textContent = 'Unable to build audit receipt.';
            return;
        }

        const redactedCount = res.redactions && typeof res.redactions.count === 'number' ? res.redactions.count : 0;
        if (format === 'json' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
            const blob = new Blob([res.content], { type: 'application/json' });
            const objUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = objUrl;
            link.download = res.suggestedFileName || 'sentinel-receipt.json';
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
            if (statusEl) statusEl.textContent = `Exported JSON receipt (${redactedCount} PII item(s) scrubbed).`;
            return;
        }

        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(res.content);
            if (statusEl) statusEl.textContent = `Copied ${format.toUpperCase()} receipt (${redactedCount} PII item(s) scrubbed).`;
        } else if (statusEl) {
            statusEl.textContent = `Prepared ${format.toUpperCase()} receipt (${redactedCount} PII item(s) scrubbed).`;
        }
    } catch (err) {
        if (statusEl) statusEl.textContent = err && err.message ? err.message : 'Receipt export failed.';
    }
}

async function refreshQuarantineList() {
    const listEl = document.getElementById('SentinelQuarantineList');
    const statusEl = document.getElementById('SentinelQuarantineStatus');
    if (!listEl) return;
    clearElement(listEl);

    if (!window.miseAPI || typeof window.miseAPI.sentinelListQuarantine !== 'function') {
        listEl.appendChild(makeTextEl('p', 'sentinel-status-text', 'Quarantine API unavailable.'));
        return;
    }

    try {
        const items = await window.miseAPI.sentinelListQuarantine();
        if (statusEl) statusEl.textContent = `${items.length} item(s) in Quarantine Vault (0o600).`;
        if (items.length === 0) {
            listEl.appendChild(makeTextEl('p', 'sentinel-status-text', 'Quarantine Vault is empty.'));
            return;
        }

        for (let i = 0; i < items.length; i += 1) {
            const rec = items[i];
            const row = document.createElement('div');
            row.className = 'sentinel-quarantine-item';

            const info = makeTextEl('div', '', `${rec.originalName || rec.id} (${String(rec.verdict || 'danger').toUpperCase()}, ${rec.score || 0}/100)`);
            const actions = document.createElement('div');
            actions.className = 'sentinel-quarantine-actions';

            const inspectBtn = makeTextEl('button', 'sentinel-btn', 'Inspect Report');
            inspectBtn.type = 'button';
            inspectBtn.addEventListener('click', () => {
                currentReport = {
                    verdict: rec.verdict || 'danger',
                    score: rec.score || 0,
                    verdictMessage: `Quarantined file: ${rec.originalName || rec.id}`,
                    findings: rec.findings || [],
                    decodedLayers: []
                };
                selectedFindingIdx = 0;
                switchTab('report');
                renderReport();
            });

            const restoreBtn = makeTextEl('button', 'sentinel-btn', 'Restore to Downloads');
            restoreBtn.type = 'button';
            restoreBtn.addEventListener('click', async () => {
                const ok = typeof window.confirm === 'function'
                    ? window.confirm(`Restore "${rec.originalName || rec.id}" to ${rec.originalPath || 'Downloads'}?`)
                    : true;
                if (!ok) return;
                await window.miseAPI.sentinelRestoreQuarantine({ id: rec.id, destPath: rec.originalPath, confirmed: true });
                await refreshQuarantineList();
            });

            if (
                /\.(?:jpe?g|png|webp|svg|pdf)$/i.test(rec.originalName || rec.originalPath || '') &&
                typeof window.miseAPI.sentinelSanitiseFile === 'function'
            ) {
                const sanitiseBtn = makeTextEl('button', 'sentinel-btn', 'Sanitise Clean Copy');
                sanitiseBtn.type = 'button';
                sanitiseBtn.addEventListener('click', async () => {
                    const isPrivate = Boolean(state.globalPrivateModeActive || state.sessionState?.current_workspace === 'Private');
                    const res = await window.miseAPI.sentinelSanitiseFile({
                        quarantineId: rec.id,
                        isPrivate,
                        confirmed: true
                    });
                    if (statusEl) {
                        const stripped = Array.isArray(res && res.removedItems) ? res.removedItems.length : 0;
                        statusEl.textContent = res && res.saved
                            ? `Saved clean copy to ${res.destPath} (${stripped} item(s) stripped).`
                            : 'Unable to sanitise quarantined item.';
                    }
                });
                actions.appendChild(sanitiseBtn);
            }

            const deleteBtn = makeTextEl('button', 'sentinel-btn', 'Delete Permanently');
            deleteBtn.type = 'button';
            deleteBtn.addEventListener('click', async () => {
                await window.miseAPI.sentinelDeleteQuarantine({ id: rec.id });
                await refreshQuarantineList();
            });

            actions.appendChild(inspectBtn);
            actions.appendChild(restoreBtn);
            actions.appendChild(deleteBtn);
            row.appendChild(info);
            row.appendChild(actions);
            listEl.appendChild(row);
        }
    } catch (err) {
        listEl.appendChild(makeTextEl('p', 'sentinel-status-text', err && err.message ? err.message : 'Failed to load vault.'));
    }
}

async function refreshFeedAudit() {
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

async function previewRuleCandidate() {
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

async function runScriptScanFromUI() {
    const scriptEl = document.getElementById('SentinelScriptInput');
    const nameEl = document.getElementById('SentinelFileNameInput');
    const statusEl = document.getElementById('SentinelScannerStatus');
    if (!scriptEl || !window.miseAPI || typeof window.miseAPI.sentinelScanText !== 'function') return;

    const text = scriptEl.value || '';
    if (!text.trim()) return;
    if (statusEl) statusEl.textContent = 'Scanning script...';

    try {
        currentReport = await window.miseAPI.sentinelScanText({
            text,
            fileName: (nameEl && nameEl.value.trim()) || 'snippet.sh'
        });
        selectedFindingIdx = 0;
        if (statusEl) statusEl.textContent = '';
        switchTab('report');
        renderReport();
    } catch (err) {
        if (statusEl) statusEl.textContent = err && err.message ? err.message : 'Scan failed.';
    }
}

async function runDetonationFromUI() {
    const scriptEl = document.getElementById('SentinelScriptInput');
    const nameEl = document.getElementById('SentinelFileNameInput');
    const statusEl = document.getElementById('SentinelScannerStatus');
    if (!scriptEl || !window.miseAPI || typeof window.miseAPI.sentinelDetonateText !== 'function') return;

    const text = scriptEl.value || '';
    if (!text.trim()) return;
    if (statusEl) statusEl.textContent = 'Detonating payload inside disposable sandbox (1.5 s max)...';

    try {
        currentReport = await window.miseAPI.sentinelDetonateText({
            text,
            fileName: (nameEl && nameEl.value.trim()) || 'payload.js'
        });
        selectedFindingIdx = 0;
        if (statusEl) statusEl.textContent = '';
        switchTab('report');
        renderReport();
    } catch (err) {
        if (statusEl) statusEl.textContent = err && err.message ? err.message : 'Sandbox detonation failed.';
    }
}

async function runUrlScanFromUI() {
    const urlEl = document.getElementById('SentinelRemoteUrlInput');
    const statusEl = document.getElementById('SentinelScannerStatus');
    if (!urlEl || !window.miseAPI || typeof window.miseAPI.sentinelScanRemoteUrl !== 'function') return;

    const url = urlEl.value.trim();
    if (!url) return;
    if (statusEl) statusEl.textContent = 'Fetching and scanning remote script...';

    try {
        currentReport = await window.miseAPI.sentinelScanRemoteUrl({ url });
        selectedFindingIdx = 0;
        if (statusEl) statusEl.textContent = '';
        switchTab('report');
        renderReport();
    } catch (err) {
        if (statusEl) statusEl.textContent = err && err.message ? err.message : 'Remote scan failed.';
    }
}

function handleOverlayKeydown(e) {
    const overlay = document.getElementById('SecurityConsoleOverlay');
    if (!overlay || overlay.style.display === 'none') return;

    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    const isEditing = tag === 'input' || tag === 'textarea';

    if (e.key === 'Escape' || (!isEditing && e.key === 'q')) {
        e.preventDefault();
        closeSecurityConsole();
        return;
    }

    if (isEditing && e.key === 'Enter' && e.ctrlKey) {
        e.preventDefault();
        runScriptScanFromUI();
        return;
    }

    if (activeTab === 'report' && !isEditing) {
        const len = currentReport && Array.isArray(currentReport.findings) ? currentReport.findings.length : 0;
        if ((e.key === 'j' || e.key === 'ArrowDown') && len > 0) {
            e.preventDefault();
            selectedFindingIdx = Math.min(len - 1, selectedFindingIdx + 1);
            renderReport();
        } else if ((e.key === 'k' || e.key === 'ArrowUp') && len > 0) {
            e.preventDefault();
            selectedFindingIdx = Math.max(0, selectedFindingIdx - 1);
            renderReport();
        } else if (e.key === 's') {
            e.preventDefault();
            toggleSuppressSelected().catch(() => {});
        } else if (e.key === 'l') {
            e.preventDefault();
            showDecodedLayers = !showDecodedLayers;
            renderReport();
        }
    }
}

function initSecurityConsole() {
    document.getElementById('SentinelCloseBtn')?.addEventListener('click', closeSecurityConsole);
    document.getElementById('SentinelTabBtnScanner')?.addEventListener('click', () => switchTab('scanner'));
    document.getElementById('SentinelTabBtnReport')?.addEventListener('click', () => {
        switchTab('report');
        renderReport();
    });
    document.getElementById('SentinelTabBtnQuarantine')?.addEventListener('click', () => switchTab('quarantine'));
    document.getElementById('SentinelTabBtnFeeds')?.addEventListener('click', () => switchTab('feeds'));
    document.getElementById('SentinelScanScriptBtn')?.addEventListener('click', runScriptScanFromUI);
    document.getElementById('SentinelDetonateBtn')?.addEventListener('click', runDetonationFromUI);
    document.getElementById('SentinelScanUrlBtn')?.addEventListener('click', runUrlScanFromUI);
    document.getElementById('SentinelToggleLayersBtn')?.addEventListener('click', () => {
        showDecodedLayers = !showDecodedLayers;
        renderReport();
    });
    document.getElementById('SentinelCopyReceiptMdBtn')?.addEventListener('click', () => exportCurrentAuditReceipt('markdown').catch(() => {}));
    document.getElementById('SentinelExportReceiptJsonBtn')?.addEventListener('click', () => exportCurrentAuditReceipt('json').catch(() => {}));
    document.getElementById('SentinelRefreshQuarantineBtn')?.addEventListener('click', () => refreshQuarantineList().catch(() => {}));
    document.getElementById('SentinelRefreshFeedsBtn')?.addEventListener('click', () => refreshFeedAudit().catch(() => {}));
    document.getElementById('SentinelPreviewCandidateBtn')?.addEventListener('click', () => previewRuleCandidate().catch(() => {}));
    document.getElementById('SentinelCopyCandidateBtn')?.addEventListener('click', () => {
        if (lastCandidateResult && lastCandidateResult.json && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(lastCandidateResult.json).catch(() => {});
        }
    });
    document.getElementById('SentinelOpenIssueBtn')?.addEventListener('click', () => {
        if (lastCandidateResult && lastCandidateResult.issueUrl && window.miseAPI && typeof window.miseAPI.openExternal === 'function') {
            window.miseAPI.openExternal(lastCandidateResult.issueUrl);
        }
    });
    document.getElementById('SentinelRemoteUrlInput')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            runUrlScanFromUI();
        }
    });
    document.addEventListener('keydown', handleOverlayKeydown);
}

function restoreWebviewFocusIfIdle() {
    if (
        state.paletteActive || state.dashboardActive || state.preferencesActive ||
        state.historyActive || state.notesActive || state.bookmarksActive ||
        state.diagnosticsActive || state.notificationsActive || state.taskManagerActive ||
        state.securityConsoleActive
    ) {
        return;
    }
    if (typeof focusActiveWebview === 'function') {
        focusActiveWebview();
    }
}

export async function openSecurityConsole(options = {}) {
    const overlay = await ensureOverlayMounted('SecurityConsoleOverlay', 'security-console', '#webview-container', initSecurityConsole);
    if (!overlay) return;

    if (state.preferencesActive && typeof window.togglePreferencesView === 'function') {
        await window.togglePreferencesView();
    }

    if (window.miseAPI && typeof window.miseAPI.sentinelGetStatus === 'function') {
        try {
            const st = await window.miseAPI.sentinelGetStatus();
            mutedRulesSet = new Set(Array.isArray(st.mutedRules) ? st.mutedRules : []);
        } catch {
            // Ignore status read errors
        }
    }

    state.securityConsoleActive = true;
    overlay.style.display = 'flex';
    focusOverlayContainer(overlay);

    if (options.report) {
        currentReport = options.report;
        selectedFindingIdx = 0;
        switchTab('report');
        renderReport();
    } else if (options.remoteUrl) {
        switchTab('scanner');
        const urlEl = document.getElementById('SentinelRemoteUrlInput');
        if (urlEl) urlEl.value = options.remoteUrl;
        await runUrlScanFromUI();
    } else if (options.text) {
        switchTab('scanner');
        const scriptEl = document.getElementById('SentinelScriptInput');
        if (scriptEl) scriptEl.value = options.text;
        await runScriptScanFromUI();
    } else {
        switchTab(options.tab || 'scanner');
    }
}

export function closeSecurityConsole(options = {}) {
    const overlay = document.getElementById('SecurityConsoleOverlay');
    if (document.activeElement && overlay && overlay.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
    }
    if (overlay) overlay.style.display = 'none';
    state.securityConsoleActive = false;
    if (options.restoreFocus !== false) {
        restoreWebviewFocusIfIdle();
    }
}

export function toggleSecurityConsole() {
    const overlay = document.getElementById('SecurityConsoleOverlay');
    if (overlay && overlay.style.display !== 'none') {
        closeSecurityConsole();
    } else {
        openSecurityConsole();
    }
}

export function openQuarantineVault() {
    return openSecurityConsole({ tab: 'quarantine' });
}

const SENTINEL_CHILD_TOGGLES = [
    ['setting-sentinel-auto-quarantine', 'sentinel_auto_quarantine'],
    ['setting-sentinel-os-av', 'sentinel_os_av_enabled'],
    ['setting-sentinel-hash-reputation', 'sentinel_hash_reputation'],
    ['setting-sentinel-pkg-intel', 'sentinel_pkg_intel'],
    ['setting-sentinel-signed-feeds', 'sentinel_signed_feeds'],
    ['setting-sentinel-preclick-preview', 'sentinel_preclick_preview'],
    ['setting-sentinel-social-guard', 'sentinel_social_guard']
];

const POSTURE_DESCRIPTIONS = {
    standard: 'Balanced local protection inheriting global Preferences.',
    hardened: 'Forces Social Guard and Auto-Quarantine; disables outbound Sentinel lookups.',
    research: 'Forces Social Guard and Pre-Click Preview; keeps downloads unmoved for manual triage.',
    engineering: 'Prioritises package manifest auditing and code-host Pre-Click Risk Previews.'
};

function syncWorkspacePostureControl(enabled) {
    const ws = state.sessionState?.current_workspace || 'Workspace 1';
    const isPrivate = Boolean(ws === 'Private' || state.globalPrivateModeActive);
    const rawPosture = (state.sentinelWorkspacePostures && state.sentinelWorkspacePostures[ws]) || state.sentinelActivePosture || 'standard';
    const posture = (!isPrivate && Object.hasOwn(POSTURE_DESCRIPTIONS, rawPosture)) ? rawPosture : 'standard';

    const wsBadge = document.getElementById('setting-sentinel-posture-workspace');
    if (wsBadge) wsBadge.textContent = isPrivate ? 'Private (Local-Only)' : ws;

    const selectEl = document.getElementById('setting-sentinel-workspace-posture');
    const cycleBtn = document.getElementById('setting-sentinel-cycle-posture-btn');
    const descEl = document.getElementById('setting-sentinel-posture-desc');

    if (selectEl) {
        selectEl.value = posture;
        selectEl.disabled = !enabled || isPrivate;
    }
    if (cycleBtn) {
        cycleBtn.disabled = !enabled || isPrivate;
    }
    if (descEl) {
        descEl.textContent = isPrivate
            ? 'Private Mode posture is fixed to local-only protection.'
            : POSTURE_DESCRIPTIONS[posture];
    }
}

export function syncSentinelPreferencesUI(cfg = {}) {
    const enabled = cfg.sentinel_enabled === true;
    state.sentinelEnabled = enabled;
    state.sentinelStatusBadge = cfg.sentinel_status_badge !== false;
    state.sentinelPreclickPreview = cfg.sentinel_preclick_preview === true;
    state.sentinelSocialGuard = cfg.sentinel_social_guard === true;
    if (cfg.sentinel_workspace_postures && typeof cfg.sentinel_workspace_postures === 'object' && !Array.isArray(cfg.sentinel_workspace_postures)) {
        state.sentinelWorkspacePostures = { ...cfg.sentinel_workspace_postures };
    }
    const master = document.getElementById('setting-sentinel-enabled');
    if (master) master.checked = enabled;
    const badgeToggle = document.getElementById('setting-sentinel-status-badge');
    if (badgeToggle) badgeToggle.checked = state.sentinelStatusBadge;

    for (let i = 0; i < SENTINEL_CHILD_TOGGLES.length; i += 1) {
        const [domId, key] = SENTINEL_CHILD_TOGGLES[i];
        const el = document.getElementById(domId);
        if (!el) continue;
        el.checked = cfg[key] === true;
        el.disabled = !enabled;
    }

    syncWorkspacePostureControl(enabled);

    const openConsoleBtn = document.getElementById('setting-sentinel-open-console-btn');
    const openVaultBtn = document.getElementById('setting-sentinel-open-vault-btn');
    if (openConsoleBtn) openConsoleBtn.disabled = !enabled;
    if (openVaultBtn) openVaultBtn.disabled = !enabled;
}

export function setupSentinelPreferenceControls() {
    const openConsoleBtn = document.getElementById('setting-sentinel-open-console-btn');
    const openVaultBtn = document.getElementById('setting-sentinel-open-vault-btn');
    const master = document.getElementById('setting-sentinel-enabled');

    if (master) {
        master.onchange = async () => {
            const enabled = master.checked;
            state.sentinelEnabled = enabled;
            if (!enabled) {
                cancelSentinelPreclickPreview();
                dismissSocialGuardCard();
            }
            for (let i = 0; i < SENTINEL_CHILD_TOGGLES.length; i += 1) {
                const el = document.getElementById(SENTINEL_CHILD_TOGGLES[i][0]);
                if (el) el.disabled = !enabled;
            }
            syncWorkspacePostureControl(enabled);
            if (openConsoleBtn) openConsoleBtn.disabled = !enabled;
            if (openVaultBtn) openVaultBtn.disabled = !enabled;
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ sentinel_enabled: enabled });
            }
            syncSentinelStatusBadge();
        };
    }

    const postureSelect = document.getElementById('setting-sentinel-workspace-posture');
    const cyclePostureBtn = document.getElementById('setting-sentinel-cycle-posture-btn');
    const postureDesc = document.getElementById('setting-sentinel-posture-desc');

    if (postureSelect) {
        postureSelect.onchange = async () => {
            const ws = state.sessionState?.current_workspace || 'Workspace 1';
            if (ws === 'Private' || state.globalPrivateModeActive) {
                syncWorkspacePostureControl(state.sentinelEnabled);
                return;
            }
            const prevPosture = (state.sentinelWorkspacePostures && state.sentinelWorkspacePostures[ws]) || state.sentinelActivePosture || 'standard';
            const nextPosture = postureSelect.value;
            if (window.miseAPI && typeof window.miseAPI.sentinelSetWorkspacePosture === 'function') {
                try {
                    const res = await window.miseAPI.sentinelSetWorkspacePosture({ workspace: ws, posture: nextPosture });
                    if (!res || res.success !== true) {
                        postureSelect.value = Object.hasOwn(POSTURE_DESCRIPTIONS, prevPosture) ? prevPosture : 'standard';
                        if (postureDesc && res?.reason === 'MANAGED_BY_POLICY') {
                            postureDesc.textContent = 'Managed by system policy.';
                        }
                        return;
                    }
                    if (!state.sentinelWorkspacePostures) state.sentinelWorkspacePostures = {};
                    state.sentinelWorkspacePostures[ws] = res.posture;
                    state.sentinelActivePosture = res.posture;
                    syncWorkspacePostureControl(state.sentinelEnabled);
                    syncSentinelStatusBadge(ws, false);
                } catch {
                    postureSelect.value = Object.hasOwn(POSTURE_DESCRIPTIONS, prevPosture) ? prevPosture : 'standard';
                }
            }
        };
    }

    if (cyclePostureBtn) {
        cyclePostureBtn.onclick = async () => {
            const res = await cycleActiveWorkspaceSentinelPosture();
            if (res && res.reason === 'MANAGED_BY_POLICY') {
                if (postureDesc) postureDesc.textContent = 'Managed by system policy.';
                return;
            }
            syncWorkspacePostureControl(state.sentinelEnabled);
        };
    }

    const badgeToggle = document.getElementById('setting-sentinel-status-badge');
    if (badgeToggle) {
        badgeToggle.onchange = async () => {
            state.sentinelStatusBadge = badgeToggle.checked;
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ sentinel_status_badge: badgeToggle.checked });
            }
            syncSentinelStatusBadge();
        };
    }

    if (openConsoleBtn) {
        openConsoleBtn.onclick = async () => {
            if (state.preferencesActive && typeof window.togglePreferencesView === 'function') {
                await window.togglePreferencesView();
            }
            openSecurityConsole({ tab: 'scanner' });
        };
    }

    if (openVaultBtn) {
        openVaultBtn.onclick = async () => {
            if (state.preferencesActive && typeof window.togglePreferencesView === 'function') {
                await window.togglePreferencesView();
            }
            openQuarantineVault();
        };
    }

    for (let i = 0; i < SENTINEL_CHILD_TOGGLES.length; i += 1) {
        const [domId, key] = SENTINEL_CHILD_TOGGLES[i];
        const el = document.getElementById(domId);
        if (!el) continue;
        el.onchange = async () => {
            if (key === 'sentinel_preclick_preview') {
                state.sentinelPreclickPreview = el.checked;
                if (!el.checked) {
                    cancelSentinelPreclickPreview();
                }
            } else if (key === 'sentinel_social_guard') {
                state.sentinelSocialGuard = el.checked;
                if (!el.checked) {
                    dismissSocialGuardCard();
                }
            }
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ [key]: el.checked });
            }
        };
    }
}
