// modules/overlays/passwordBridgePrefs.js
// Preferences UI wiring for External Password Manager Bridge and SponsorBlock

export function syncSponsorBlockPreferencesUI(cfg, setCheckboxState) {
    const sponsorBlockEnabled = cfg.sponsorblock_enabled === true;
    setCheckboxState('setting-sponsorblock-enabled', sponsorBlockEnabled);
    const sbCategoriesWrap = document.getElementById('setting-sponsorblock-categories-wrap');
    if (sbCategoriesWrap) sbCategoriesWrap.style.display = sponsorBlockEnabled ? '' : 'none';
    const activeSbCats = new Set(Array.isArray(cfg.sponsorblock_categories)
        ? cfg.sponsorblock_categories
        : ['sponsor', 'selfpromo', 'interaction']);
    document.querySelectorAll('.sponsorblock-category-cb').forEach(cb => {
        cb.checked = activeSbCats.has(cb.dataset.category);
    });
}

export function setupSponsorBlockPreferencesListeners() {
    const sbToggle = document.getElementById('setting-sponsorblock-enabled');
    if (sbToggle) {
        sbToggle.onchange = async () => {
            const sbCategoriesWrap = document.getElementById('setting-sponsorblock-categories-wrap');
            if (sbCategoriesWrap) sbCategoriesWrap.style.display = sbToggle.checked ? '' : 'none';
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ sponsorblock_enabled: sbToggle.checked });
            }
        };
    }
    document.querySelectorAll('.sponsorblock-category-cb').forEach(cb => {
        cb.onchange = async () => {
            const categories = Array.from(document.querySelectorAll('.sponsorblock-category-cb'))
                .filter(el => el.checked && el.dataset.category)
                .map(el => el.dataset.category);
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ sponsorblock_categories: categories });
            }
        };
    });
}

export function syncPasswordBridgePreferencesUI(cfg, setCheckboxState, setFieldValue) {
    setCheckboxState('setting-password-bridge-enabled', cfg.password_bridge_enabled === true);
    setFieldValue('setting-password-bridge-provider', cfg.password_bridge_provider || 'bitwarden');
    setFieldValue('setting-password-bridge-custom-command', cfg.password_bridge_custom_command || '');
    const pbCustomWrap = document.getElementById('setting-password-bridge-custom-wrap');
    if (pbCustomWrap) {
        pbCustomWrap.style.display = (cfg.password_bridge_provider === 'custom') ? '' : 'none';
    }
}

export function setupPasswordBridgePreferencesListeners(bindPartialSetting) {
    bindPartialSetting('setting-password-bridge-enabled', 'password_bridge_enabled', el => el.checked);
    const pbProviderEl = document.getElementById('setting-password-bridge-provider');
    if (pbProviderEl) {
        pbProviderEl.onchange = async () => {
            const pbCustomWrap = document.getElementById('setting-password-bridge-custom-wrap');
            if (pbCustomWrap) pbCustomWrap.style.display = pbProviderEl.value === 'custom' ? '' : 'none';
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ password_bridge_provider: pbProviderEl.value });
            }
        };
    }
    bindPartialSetting('setting-password-bridge-custom-command', 'password_bridge_custom_command', el => el.value.trim());
    const pbTestBtn = document.getElementById('setting-password-bridge-test-btn');
    if (pbTestBtn) {
        pbTestBtn.onclick = async () => {
            const statusEl = document.getElementById('setting-password-bridge-status');
            if (statusEl) statusEl.textContent = 'Testing connection...';
            try {
                if (window.miseAPI && typeof window.miseAPI.passwordBridgeTestConnection === 'function') {
                    const res = await window.miseAPI.passwordBridgeTestConnection({
                        password_bridge_provider: document.getElementById('setting-password-bridge-provider')?.value || 'bitwarden',
                        password_bridge_custom_command: document.getElementById('setting-password-bridge-custom-command')?.value.trim() || ''
                    });
                    if (statusEl) {
                        statusEl.textContent = res?.message || (res?.ok ? 'Connected.' : 'Connection failed.');
                    }
                }
            } catch (_) {
                if (statusEl) statusEl.textContent = 'Connection test failed.';
            }
        };
    }
}
