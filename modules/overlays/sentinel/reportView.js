// modules/overlays/sentinel/reportView.js
// Security Console scan report, Attack Narrative, and Audit Receipt view (100% textContent)

import { state } from '../../state.js';
import { clearElement, makeTextEl } from './domUtils.js';

const SEVERITY_WEIGHTS = { Critical: 60, High: 25, Medium: 10, Low: 5 };
const CLEAN_MSG = 'No known threats or suspicious patterns detected.';

let currentReport = null;
let selectedFindingIdx = 0;
let showDecodedLayers = false;
let mutedRulesSet = new Set();

export function getCurrentReport() {
    return currentReport;
}

export function setCurrentReport(report) {
    currentReport = report || null;
    selectedFindingIdx = 0;
}

export function setMutedRules(rules) {
    mutedRulesSet = new Set(Array.isArray(rules) ? rules : []);
}

export function toggleDecodedLayers() {
    showDecodedLayers = !showDecodedLayers;
    renderReport();
}

export function stepSelectedFinding(delta) {
    const len = currentReport && Array.isArray(currentReport.findings) ? currentReport.findings.length : 0;
    if (len <= 0) return false;
    selectedFindingIdx = Math.max(0, Math.min(len - 1, selectedFindingIdx + delta));
    renderReport();
    return true;
}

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

    if (report.aurMeta) {
        metaEl.appendChild(makeTextEl('span', '', `AUR Maintainer: ${report.aurMeta.maintainer || 'Orphaned'}`));
        if (report.aurMeta.outOfDate) {
            metaEl.appendChild(makeTextEl('span', '', `Out-of-Date: ${report.aurMeta.outOfDate}`));
        }
        if (report.aurMeta.commitLogUrl) {
            const logBtn = makeTextEl('button', 'sentinel-evidence-badge', 'AUR Commit Log');
            logBtn.type = 'button';
            logBtn.title = report.aurMeta.commitLogUrl;
            logBtn.addEventListener('click', () => {
                if (typeof window.spawnTabWithUrl === 'function') {
                    window.spawnTabWithUrl(report.aurMeta.commitLogUrl);
                } else if (window.miseAPI && typeof window.miseAPI.openExternal === 'function') {
                    window.miseAPI.openExternal(report.aurMeta.commitLogUrl);
                }
            });
            metaEl.appendChild(logBtn);
        }
    }
}

export function jumpToFinding(ruleId, line) {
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

export function renderNarrativeCard(report) {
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

export function renderReport() {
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

export async function toggleSuppressSelected() {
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

export async function exportCurrentAuditReceipt(format) {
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
