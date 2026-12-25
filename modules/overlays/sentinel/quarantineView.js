// modules/overlays/sentinel/quarantineView.js
// Quarantine Vault list, CDR clean-copy, restore, and delete controls (100% textContent)

import { state } from '../../state.js';
import { clearElement, makeTextEl } from './domUtils.js';

export async function refreshQuarantineList({ onInspectReport } = {}) {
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
                const report = {
                    verdict: rec.verdict || 'danger',
                    score: rec.score || 0,
                    verdictMessage: `Quarantined file: ${rec.originalName || rec.id}`,
                    findings: rec.findings || [],
                    decodedLayers: []
                };
                if (typeof onInspectReport === 'function') {
                    onInspectReport(report);
                }
            });

            const restoreBtn = makeTextEl('button', 'sentinel-btn', 'Restore to Downloads');
            restoreBtn.type = 'button';
            restoreBtn.addEventListener('click', async () => {
                const ok = typeof window.confirm === 'function'
                    ? window.confirm(`Restore "${rec.originalName || rec.id}" to ${rec.originalPath || 'Downloads'}?`)
                    : true;
                if (!ok) return;
                await window.miseAPI.sentinelRestoreQuarantine({ id: rec.id, destPath: rec.originalPath, confirmed: true });
                await refreshQuarantineList({ onInspectReport });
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
                await refreshQuarantineList({ onInspectReport });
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
