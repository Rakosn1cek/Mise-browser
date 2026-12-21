// modules/overlays/threatShieldPrefs.js
// Preferences UI controller for Malware & Phishing Protection (Threat Shield)

export function formatThreatRelativeTime(updatedAt) {
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return '';
    const diffSec = Math.round((updatedAt - Date.now()) / 1000);
    const rtf = new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' });
    if (Math.abs(diffSec) < 60) return rtf.format(diffSec, 'second');
    const diffMin = Math.round(diffSec / 60);
    if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute');
    const diffHours = Math.round(diffMin / 60);
    if (Math.abs(diffHours) < 24) return rtf.format(diffHours, 'hour');
    return rtf.format(Math.round(diffHours / 24), 'day');
}

function setRefreshButtonState(btn, { visible, disabled, label }) {
    if (!btn) return;
    btn.style.display = visible ? '' : 'none';
    btn.disabled = Boolean(disabled);
    if (label) btn.textContent = label;
}

function formatFeedHealthSuffix(status) {
    if (!status || !Array.isArray(status.feeds) || status.feeds.length <= 1) return '';
    const okCount = status.feeds.filter((f) => f && f.ok).length;
    return ` (${okCount}/${status.feeds.length} feeds)`;
}

function formatTransferLabel(transferType) {
    if (transferType === 'not-modified') return 'Not modified';
    if (transferType === 'delta') return 'Delta';
    if (transferType === 'full') return 'Full';
    return '';
}

export function formatThreatStatusNote(status) {
    if (!status) return 'Downloading threat feed...';
    if (status.refreshing) return 'Refreshing threat feed...';
    if (!status.ready) {
        return status.lastError
            ? 'Threat feed unavailable (last refresh failed)'
            : 'Downloading threat feed...';
    }

    const rel = formatThreatRelativeTime(status.updatedAt);
    const count = typeof status.ruleCount === 'number' ? status.ruleCount.toLocaleString('en-GB') : '0';
    const feedHealth = formatFeedHealthSuffix(status);
    const isDegraded = Boolean(status.lastError || status.stale || status.criticallyStale);

    let headline = '';
    if (isDegraded) {
        headline = rel
            ? `Last good: ${rel}, ${count} threat rules${feedHealth}`
            : `Last good: ${count} threat rules${feedHealth}`;
    } else {
        headline = rel
            ? `Updated ${rel}, ${count} threat rules${feedHealth}`
            : `${count} threat rules${feedHealth}`;
    }

    const parts = [headline];
    if (typeof status.checkedAt === 'number' && Number.isFinite(status.checkedAt)) {
        const diffFromUpdate = typeof status.updatedAt === 'number' ? Math.abs(status.checkedAt - status.updatedAt) : Infinity;
        if (diffFromUpdate >= 60_000) {
            const checkedRel = formatThreatRelativeTime(status.checkedAt);
            if (checkedRel) parts.push(`Checked ${checkedRel}`);
        }
    }

    const upstreamTs = status.manifestIssuedAt || status.upstreamUpdatedAt;
    if (typeof upstreamTs === 'number' && Number.isFinite(upstreamTs)) {
        const upstreamRel = formatThreatRelativeTime(upstreamTs);
        if (upstreamRel) parts.push(`Feed ${upstreamRel}`);
    }

    if (status.manifestVerified && status.manifestVersion) {
        parts.push(`v${status.manifestVersion}`);
        parts.push('Signed');
    }

    const transferLabel = formatTransferLabel(status.lastTransferType);
    if (transferLabel) parts.push(transferLabel);

    if (status.lastError) {
        parts.push(status.lastError);
    } else if (status.criticallyStale) {
        parts.push('Critically stale (>7 days), refresh recommended');
    } else if (status.stale) {
        parts.push('Feed stale, refresh recommended');
    }

    return parts.join(' · ');
}

export async function updateThreatProtectionNote(enabled, overrideStatus = null) {
    const note = document.getElementById('setting-threat-protection-note');
    const dohSelect = document.getElementById('setting-doh-provider');
    if (dohSelect && dohSelect.dataset.quad9HintBound !== '1') {
        dohSelect.dataset.quad9HintBound = '1';
        dohSelect.addEventListener('change', () => {
            syncDohQuad9Hint(dohSelect.value);
        });
    }

    const useQuad9Btn = document.getElementById('setting-doh-enable-quad9-btn');
    if (useQuad9Btn) {
        useQuad9Btn.onclick = async () => {
            if (dohSelect) dohSelect.value = 'quad9';
            const customContainer = document.getElementById('setting-doh-custom-container');
            if (customContainer) customContainer.style.display = 'none';
            syncDohQuad9Hint('quad9');
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ doh_provider: 'quad9' });
            }
        };
    }

    const refreshBtn = document.getElementById('setting-threat-refresh-btn');
    const tierRow = document.getElementById('setting-threat-tier-row');
    if (tierRow) tierRow.style.display = enabled ? 'flex' : 'none';
    if (!note) return;

    if (!enabled) {
        note.textContent = '';
        note.classList.remove('visible');
        setRefreshButtonState(refreshBtn, { visible: false, disabled: false, label: 'Refresh Now' });
        return;
    }

    setRefreshButtonState(refreshBtn, { visible: true, disabled: false, label: 'Refresh Now' });
    if (!overrideStatus && (!window.miseAPI || typeof window.miseAPI.getThreatShieldStatus !== 'function')) {
        return;
    }

    try {
        const status = overrideStatus || await window.miseAPI.getThreatShieldStatus();
        note.textContent = formatThreatStatusNote(status);
        if (status && status.refreshing) {
            setRefreshButtonState(refreshBtn, { visible: true, disabled: true, label: 'Refreshing...' });
        }
        note.classList.add('visible');
    } catch (_) {
        note.textContent = '';
        note.classList.remove('visible');
    }
}

export function syncDohQuad9Hint(provider) {
    const hint = document.getElementById('setting-doh-quad9-hint');
    if (!hint) return;
    hint.style.display = (!provider || provider === 'off') ? 'flex' : 'none';
}

export async function syncThreatShieldPreferencesUI(cfg) {
    const threatToggle = document.getElementById('setting-threat-protection');
    const tierSelect = document.getElementById('setting-threat-tier');
    const enabled = Boolean(cfg && cfg.threat_protection === true);
    if (threatToggle) threatToggle.checked = enabled;
    if (tierSelect) tierSelect.value = cfg && cfg.threat_shield_tier === 'strict' ? 'strict' : 'standard';
    syncDohQuad9Hint(cfg && cfg.doh_provider);
    await updateThreatProtectionNote(enabled);
}

export function setupThreatShieldPreferencesListeners() {
    const threatToggle = document.getElementById('setting-threat-protection');
    if (threatToggle) {
        threatToggle.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ threat_protection: threatToggle.checked });
            }
            await updateThreatProtectionNote(threatToggle.checked);
        };
    }

    const tierSelect = document.getElementById('setting-threat-tier');
    if (tierSelect) {
        tierSelect.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ threat_shield_tier: tierSelect.value });
            }
            await updateThreatProtectionNote(Boolean(threatToggle && threatToggle.checked));
        };
    }

    const dohSelect = document.getElementById('setting-doh-provider');
    if (dohSelect && dohSelect.dataset.quad9HintBound !== '1') {
        dohSelect.dataset.quad9HintBound = '1';
        dohSelect.addEventListener('change', () => {
            syncDohQuad9Hint(dohSelect.value);
        });
    }

    const useQuad9Btn = document.getElementById('setting-doh-enable-quad9-btn');
    if (useQuad9Btn) {
        useQuad9Btn.onclick = async () => {
            if (dohSelect) dohSelect.value = 'quad9';
            const customContainer = document.getElementById('setting-doh-custom-container');
            if (customContainer) customContainer.style.display = 'none';
            syncDohQuad9Hint('quad9');
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ doh_provider: 'quad9' });
            }
        };
    }

    const refreshBtn = document.getElementById('setting-threat-refresh-btn');
    if (refreshBtn) {
        refreshBtn.onclick = async () => {
            if (!window.miseAPI || typeof window.miseAPI.refreshThreatShield !== 'function') return;
            const note = document.getElementById('setting-threat-protection-note');
            setRefreshButtonState(refreshBtn, { visible: true, disabled: true, label: 'Refreshing...' });
            if (note) {
                note.textContent = 'Refreshing threat feed...';
                note.classList.add('visible');
            }
            try {
                const res = await window.miseAPI.refreshThreatShield();
                await updateThreatProtectionNote(
                    Boolean(threatToggle && threatToggle.checked),
                    res && res.status ? res.status : null
                );
            } catch (_) {
                await updateThreatProtectionNote(Boolean(threatToggle && threatToggle.checked));
            } finally {
                setRefreshButtonState(refreshBtn, {
                    visible: Boolean(threatToggle && threatToggle.checked),
                    disabled: false,
                    label: 'Refresh Now'
                });
            }
        };
    }
}
