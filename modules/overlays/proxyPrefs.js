// modules/overlays/proxyPrefs.js
// Preferences UI controller for per-partition Proxy and PAC routing

import { state } from '../state.js';
import { getWorkspacePartition, escapeHtml } from '../utils.js';
import { refreshPartitionProxyIndicator } from '../statusBar.js';

let proxySettingsState = {
    default: { mode: 'system', proxy_rules: '', proxy_bypass_rules: '<local>', pac_url: '', pac_rules: [] },
    partitions: {}
};

function cloneProfile(raw, fallbackMode = 'system') {
    const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    return {
        mode: typeof src.mode === 'string' ? src.mode : fallbackMode,
        proxy_rules: typeof src.proxy_rules === 'string' ? src.proxy_rules : '',
        proxy_bypass_rules: typeof src.proxy_bypass_rules === 'string' ? src.proxy_bypass_rules : '<local>',
        pac_url: typeof src.pac_url === 'string' ? src.pac_url : '',
        pac_rules: Array.isArray(src.pac_rules)
            ? src.pac_rules.map(r => ({ host_pattern: String(r.host_pattern || ''), proxy: String(r.proxy || '') }))
            : []
    };
}

function getSelectedScopeKey() {
    const scopeEl = document.getElementById('setting-proxy-scope');
    return scopeEl ? scopeEl.value : 'default';
}

function getEditableProfileForScope(scopeKey) {
    if (scopeKey === 'default') {
        return cloneProfile(proxySettingsState.default, 'system');
    }
    const existing = proxySettingsState.partitions && proxySettingsState.partitions[scopeKey];
    return existing ? cloneProfile(existing, 'inherit') : cloneProfile({ mode: 'inherit' }, 'inherit');
}

function populateScopeSelector() {
    const scopeEl = document.getElementById('setting-proxy-scope');
    if (!scopeEl) return;
    const prev = scopeEl.value || 'default';
    const options = [
        { value: 'default', label: 'Default (All Workspaces)' },
        { value: 'MisePrivateProfile', label: 'Private Profile (MisePrivateProfile)' }
    ];
    const seen = new Set(['default', 'MisePrivateProfile']);

    const workspaces = Array.isArray(state.sessionState?.workspaces) ? state.sessionState.workspaces : [];
    for (const ws of workspaces) {
        if (!ws || ws === 'Private') continue;
        const part = getWorkspacePartition(ws);
        if (part && !seen.has(part)) {
            seen.add(part);
            options.push({ value: part, label: `${ws} (${part})` });
        }
    }

    if (proxySettingsState.partitions && typeof proxySettingsState.partitions === 'object') {
        for (const part of Object.keys(proxySettingsState.partitions)) {
            if (!seen.has(part)) {
                seen.add(part);
                options.push({ value: part, label: part });
            }
        }
    }

    scopeEl.innerHTML = options.map(opt => `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`).join('');
    scopeEl.value = seen.has(prev) ? prev : 'default';
}

function renderPacRulesList(rules) {
    const listEl = document.getElementById('setting-proxy-pac-rules-list');
    if (!listEl) return;
    if (!Array.isArray(rules) || rules.length === 0) {
        listEl.innerHTML = '<div class="setting-desc" style="font-size: 12px; color: var(--text); opacity: 0.8;">No domain rules configured. Traffic falls back to the PAC URL above or DIRECT.</div>';
        return;
    }

    listEl.innerHTML = rules.map((rule, idx) => `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 4px 8px; background: var(--bg-main); color: var(--text); border: 1px solid var(--border); border-radius: 4px; font-size: 12px;">
            <span><code>${escapeHtml(rule.host_pattern)}</code> &rarr; <code>${escapeHtml(rule.proxy)}</code></span>
            <button type="button" class="settings-action-btn proxy-pac-rule-remove-btn" data-index="${idx}" style="padding: 2px 8px; font-size: 11px;">Remove</button>
        </div>
    `).join('');
}

function updateProxyModeVisibility(mode, scopeKey) {
    const modeEl = document.getElementById('setting-proxy-mode');
    if (modeEl) {
        const inheritOpt = modeEl.querySelector('option[value="inherit"]');
        if (inheritOpt) {
            inheritOpt.style.display = scopeKey === 'default' ? 'none' : '';
            inheritOpt.disabled = scopeKey === 'default';
        }
    }
    const fixedContainer = document.getElementById('setting-proxy-fixed-container');
    const pacContainer = document.getElementById('setting-proxy-pac-container');
    if (fixedContainer) fixedContainer.style.display = mode === 'fixed_servers' ? 'flex' : 'none';
    if (pacContainer) pacContainer.style.display = mode === 'pac_script' ? 'flex' : 'none';
}

function renderScopeFields() {
    const scopeKey = getSelectedScopeKey();
    const profile = getEditableProfileForScope(scopeKey);
    const effectiveMode = (scopeKey === 'default' && profile.mode === 'inherit') ? 'system' : profile.mode;

    const modeEl = document.getElementById('setting-proxy-mode');
    const rulesEl = document.getElementById('setting-proxy-rules');
    const bypassEl = document.getElementById('setting-proxy-bypass');
    const pacUrlEl = document.getElementById('setting-proxy-pac-url');

    if (modeEl) modeEl.value = effectiveMode;
    if (rulesEl) rulesEl.value = profile.proxy_rules;
    if (bypassEl) bypassEl.value = profile.proxy_bypass_rules || '<local>';
    if (pacUrlEl) pacUrlEl.value = profile.pac_url;

    updateProxyModeVisibility(effectiveMode, scopeKey);
    renderPacRulesList(profile.pac_rules);
}

function collectDraftFromInputs(existingRules) {
    const modeEl = document.getElementById('setting-proxy-mode');
    const rulesEl = document.getElementById('setting-proxy-rules');
    const bypassEl = document.getElementById('setting-proxy-bypass');
    const pacUrlEl = document.getElementById('setting-proxy-pac-url');

    return {
        mode: modeEl ? modeEl.value : 'system',
        proxy_rules: rulesEl ? rulesEl.value.trim() : '',
        proxy_bypass_rules: bypassEl ? bypassEl.value.trim() : '<local>',
        pac_url: pacUrlEl ? pacUrlEl.value.trim() : '',
        pac_rules: Array.isArray(existingRules) ? existingRules : []
    };
}

function setProxyStatusNote(msg, isError = false) {
    const noteEl = document.getElementById('setting-proxy-status-note');
    if (!noteEl) return;
    noteEl.textContent = msg;
    noteEl.style.color = isError ? '#f7768e' : '';
    noteEl.classList.add('visible');
    if (!isError) {
        setTimeout(() => noteEl.classList.remove('visible'), 2500);
    }
}

export function syncProxyPreferencesUI(cfg) {
    const raw = cfg && cfg.proxy_settings ? cfg.proxy_settings : {};
    proxySettingsState = {
        default: cloneProfile(raw.default, 'system'),
        partitions: {}
    };
    if (raw.partitions && typeof raw.partitions === 'object' && !Array.isArray(raw.partitions)) {
        for (const [k, v] of Object.entries(raw.partitions)) {
            proxySettingsState.partitions[k] = cloneProfile(v, 'inherit');
        }
    }
    populateScopeSelector();
    renderScopeFields();
}

export function initProxyPreferencesListeners() {
    const scopeEl = document.getElementById('setting-proxy-scope');
    const modeEl = document.getElementById('setting-proxy-mode');
    const addRuleBtn = document.getElementById('setting-proxy-pac-rule-add-btn');
    const rulesListEl = document.getElementById('setting-proxy-pac-rules-list');
    const saveBtn = document.getElementById('setting-proxy-save-btn');
    const testBtn = document.getElementById('setting-proxy-test-btn');

    if (scopeEl) {
        scopeEl.onchange = () => renderScopeFields();
    }

    if (modeEl) {
        modeEl.onchange = () => {
            updateProxyModeVisibility(modeEl.value, getSelectedScopeKey());
        };
    }

    if (addRuleBtn) {
        addRuleBtn.onclick = () => {
            const hostInput = document.getElementById('setting-proxy-pac-rule-host');
            const proxyInput = document.getElementById('setting-proxy-pac-rule-proxy');
            const hostPattern = hostInput ? hostInput.value.trim().toLowerCase() : '';
            const proxyDirective = proxyInput ? proxyInput.value.trim() : '';
            if (!hostPattern || !proxyDirective) {
                setProxyStatusNote('Enter both a host pattern and a PAC proxy directive.', true);
                return;
            }
            const scopeKey = getSelectedScopeKey();
            const current = getEditableProfileForScope(scopeKey);
            const nextRules = [...current.pac_rules, { host_pattern: hostPattern, proxy: proxyDirective }];
            const updated = collectDraftFromInputs(nextRules);
            if (scopeKey === 'default') {
                proxySettingsState.default = updated;
            } else {
                proxySettingsState.partitions[scopeKey] = updated;
            }
            if (hostInput) hostInput.value = '';
            if (proxyInput) proxyInput.value = '';
            renderPacRulesList(nextRules);
        };
    }

    if (rulesListEl) {
        rulesListEl.onclick = (e) => {
            const btn = e.target.closest('.proxy-pac-rule-remove-btn');
            if (!btn) return;
            const idx = Number(btn.dataset.index);
            const scopeKey = getSelectedScopeKey();
            const current = getEditableProfileForScope(scopeKey);
            if (!Number.isInteger(idx) || idx < 0 || idx >= current.pac_rules.length) return;
            const nextRules = current.pac_rules.filter((_, i) => i !== idx);
            const updated = collectDraftFromInputs(nextRules);
            if (scopeKey === 'default') {
                proxySettingsState.default = updated;
            } else {
                proxySettingsState.partitions[scopeKey] = updated;
            }
            renderPacRulesList(nextRules);
        };
    }

    if (saveBtn) {
        saveBtn.onclick = async () => {
            const scopeKey = getSelectedScopeKey();
            const current = getEditableProfileForScope(scopeKey);
            const updated = collectDraftFromInputs(current.pac_rules);
            const nextState = {
                default: cloneProfile(proxySettingsState.default, 'system'),
                partitions: { ...proxySettingsState.partitions }
            };

            if (scopeKey === 'default') {
                nextState.default = updated;
            } else if (updated.mode === 'inherit' && !updated.proxy_rules && !updated.pac_url && updated.pac_rules.length === 0) {
                delete nextState.partitions[scopeKey];
            } else {
                nextState.partitions[scopeKey] = updated;
            }

            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                const ok = await window.miseAPI.updateBrowserSettings({ proxy_settings: nextState });
                if (ok) {
                    proxySettingsState = nextState;
                    setProxyStatusNote('Proxy routing saved and applied.');
                    refreshPartitionProxyIndicator();
                } else {
                    setProxyStatusNote('Invalid proxy or PAC configuration. Check rules and paths.', true);
                }
            }
        };
    }

    if (testBtn) {
        testBtn.onclick = async () => {
            const urlInput = document.getElementById('setting-proxy-test-url');
            const resultEl = document.getElementById('setting-proxy-test-result');
            const rawUrl = urlInput ? urlInput.value.trim() : '';
            const scopeKey = getSelectedScopeKey();
            const partition = scopeKey === 'default'
                ? (state.globalPrivateModeActive ? 'MisePrivateProfile' : getWorkspacePartition(state.sessionState?.current_workspace || 'Workspace 1'))
                : scopeKey;

            if (!window.miseAPI || typeof window.miseAPI.resolveProxyUrl !== 'function') return;
            const res = await window.miseAPI.resolveProxyUrl({ partition, url: rawUrl });
            if (resultEl) {
                if (res && res.ok) {
                    resultEl.textContent = `Resolved (${partition}): ${res.result}`;
                    resultEl.style.color = '#9ece6a';
                } else {
                    resultEl.textContent = (res && res.error) || 'Failed to resolve URL.';
                    resultEl.style.color = '#f7768e';
                }
            }
        };
    }
}
