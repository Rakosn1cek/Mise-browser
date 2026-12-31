// modules/overlays/preferences.js
// Dedicated controller for the Preferences modal overlay (#PreferencesOverlay)

import { state } from '../state.js';
import { focusActiveWebview, escapeHtml } from '../utils.js';
import { spawnTabWithUrl } from '../webview.js';
import { syncVisualSettingsInputs, setupVisualSettingsListeners } from '../theme.js';
import { setSeasonalTheme } from '../seasonal.js';
import { renderSearchAliasesUI, setupSearchEnginePreferencesListeners } from './searchEngine.js';
import { ensureOverlayMounted } from '../templateLoader.js';
import { normalizeEmailHandler, launchEmailComposer } from '../emailHandler.js';
import { initKeybindEditor } from './keybindEditor.js';
import { renderSidebarButtonsEditor, setupSidebarButtonsEditorListeners } from './sidebarButtonsEditor.js';
import { setupPermissionVaultListeners } from './permissions.js';
import { syncTranslationPreferencesUI, setupTranslationPreferencesListeners } from './translationPrefs.js';
import { syncThreatShieldPreferencesUI, setupThreatShieldPreferencesListeners } from './threatShieldPrefs.js';
import { syncBlockedDomainsPreferencesUI, setupBlockedDomainsPreferencesListeners } from './blockedDomainsPrefs.js';
import { syncSentinelPreferencesUI, setupSentinelPreferenceControls } from './securityConsole.js';
import { syncPolicyAndLockUI, setupPreferencesLockListeners } from './preferencesLockUi.js';
import { syncMobileSyncPreferencesUI, setupMobileSyncPreferencesListeners } from './mobileSync.js';
import { syncProxyPreferencesUI, initProxyPreferencesListeners } from './proxyPrefs.js';
export { syncVisualSettingsInputs };

let preferencesActive = false;

export function returnFocusToWebview() {
    const shareModal = document.getElementById('ShareModalOverlay');
    if (shareModal && shareModal.style.display === 'flex') return;
    const qrModal = document.getElementById('QrModalOverlay');
    if ((qrModal && qrModal.style.display === 'flex') || state.qrModalActive) return;
    const certModal = document.getElementById('CertificateModalOverlay');
    if ((certModal && certModal.style.display === 'flex') || state.certificateModalActive) return;
    if (
        state.paletteActive || state.dashboardActive || state.preferencesActive ||
        state.historyActive || state.notesActive || state.bookmarksActive ||
        state.diagnosticsActive || state.notificationsActive || state.taskManagerActive ||
        state.securityConsoleActive || state.blockedDomainModalActive
    ) {
        return;
    }
    window.miseAllowWebviewFocus = true;
    focusActiveWebview();
}

async function syncVersionBadge() {
    const badge = document.getElementById('MiseVersionBadge');
    if (!badge) return;
    if (window.__miseVersionFullText) {
        badge.textContent = window.__miseVersionFullText;
        return;
    }
    if (window.miseAPI && typeof window.miseAPI.getAppVersion === 'function') {
        try {
            const info = await window.miseAPI.getAppVersion();
            const appVer = typeof info === 'object' ? info.version : info;
            const electronVer = typeof info === 'object' ? info.electron : '';
            const chromeVer = typeof info === 'object' ? info.chrome : '';
            let text = `Mise v${appVer}`;
            if (electronVer && chromeVer) {
                text += ` · Electron ${electronVer} · Chromium ${chromeVer}`;
            }
            badge.textContent = text;
            window.__miseVersionFullText = text;
        } catch (_) {}
    }
}

function setCheckboxState(id, checked) {
    const el = document.getElementById(id);
    if (el) el.checked = checked;
}

function setFieldValue(id, value) {
    const el = document.getElementById(id);
    if (el) el.value = value;
}

export function syncShortcutReferenceBadges(keybinds) {
    if (!keybinds || typeof keybinds !== 'object') return;
    document.querySelectorAll('.shortcut-row[data-action]').forEach((row) => {
        const action = row.getAttribute('data-action');
        if (!action || !Object.hasOwn(keybinds, action)) return;
        const keySpan = row.querySelector('.shortcut-key');
        if (!keySpan) return;

        const binding = keybinds[action];
        let list = (Array.isArray(binding) ? binding : [binding]).filter(Boolean);
        if (list.length === 0) {
            keySpan.innerHTML = '<kbd class="shortcut-badge shortcut-badge-unbound">Unbound</kbd>';
            return;
        }
        if (action === 'zoom-in') {
            list = !list.includes('Ctrl+=') ? list.slice(0, 2) : ['Ctrl+=', 'Ctrl+WheelUp'];
        } else if (action === 'zoom-out') {
            list = !list.includes('Ctrl+-') ? list.slice(0, 2) : ['Ctrl+-', 'Ctrl+WheelDown'];
        } else if (list.length > 2) {
            list = list.slice(0, 2);
        }
        keySpan.innerHTML = list.map((b) => {
            let text = String(b).replace(/\+/g, ' + ');
            if (action === 'set-quickmark' || action === 'jump-quickmark') text += ' [key]';
            return `<kbd class="shortcut-badge">${escapeHtml(text)}</kbd>`;
        }).join('<span class="shortcut-sep">/</span>');
    });
}

export async function syncPreferencesUI(customConfig = null) {
    let cfg = customConfig;
    if (!cfg) {
        if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return;
        try {
            cfg = await window.miseAPI.getBrowserSettings();
        } catch (err) {
            cfg = null;
        }
    }

    try {
        if (cfg) {
            setCheckboxState('setting-gpu-toggle', !cfg.disable_gpu);
            setCheckboxState('setting-ignore-gpu-blocklist-toggle', cfg.ignore_gpu_blocklist === true);
            const ignoreBlocklistToggle = document.getElementById('setting-ignore-gpu-blocklist-toggle');
            if (ignoreBlocklistToggle) ignoreBlocklistToggle.disabled = !!cfg.disable_gpu;
            setCheckboxState('setting-throttling-toggle', !!cfg.background_throttling);
            setCheckboxState('setting-smooth-scrolling-toggle', !!cfg.smooth_scrolling);
            const limitVal = String(cfg.process_limit ?? 'auto');
            const processSelect = document.getElementById('setting-process-limit');
            if (processSelect && limitVal !== 'auto' && !Array.from(processSelect.options).some(o => o.value === limitVal)) {
                const opt = document.createElement('option');
                opt.value = limitVal;
                opt.textContent = `${limitVal} processes (Custom)`;
                processSelect.appendChild(opt);
            }
            setFieldValue('setting-process-limit', limitVal);
            if (window.miseAPI && typeof window.miseAPI.getAdaptiveEngineProfile === 'function') {
                try {
                    const profile = await window.miseAPI.getAdaptiveEngineProfile();
                    if (profile) {
                        const autoOpt = processSelect?.querySelector('option[value="auto"]');
                        if (autoOpt) autoOpt.textContent = `Auto (Adaptive: ${profile.defaultProcessLimit} processes)`;
                        const limitDesc = document.getElementById('setting-process-limit-desc');
                        if (limitDesc) limitDesc.textContent = `Detected ${profile.tier} profile: Auto uses ${profile.defaultProcessLimit} processes, ${profile.gpuMemMb} MB GPU budget, and ${Math.round(profile.diskCacheBytes / (1024 * 1024))} MB disk cache (requires restart).`;
                        const blocklistItem = document.getElementById('setting-ignore-gpu-blocklist-item');
                        if (blocklistItem) blocklistItem.style.display = (profile.platform && profile.platform !== 'linux') ? 'none' : '';
                    }
                } catch (err) {}
            }
            setFieldValue('setting-email-handler', normalizeEmailHandler(cfg.email_handler || 'system'));
            setFieldValue('setting-sleep-timeout', String(cfg.tab_sleep_timeout_minutes ?? 15));
            setCheckboxState('setting-sidebar-collapse-toggle', cfg.sidebar_auto_collapse !== false);
            setFieldValue('setting-startup-behavior', cfg.startup_behavior || 'restore');
            const switchLinkTab = cfg.switch_to_link_tab !== false;
            setCheckboxState('setting-switch-to-link-tab-toggle', switchLinkTab);
            state.switchToLinkTab = switchLinkTab;
            setFieldValue('setting-spellchecker-language', cfg.spellchecker_language || 'en-GB');

            const webrtcSelect = document.getElementById('setting-webrtc-policy');
            if (webrtcSelect) webrtcSelect.value = cfg.webrtc_policy || 'default_public_interface_only';

            const dohProvider = cfg.doh_provider || 'off';
            setFieldValue('setting-doh-provider', dohProvider);
            setFieldValue('setting-doh-custom-url', cfg.doh_custom_url || '');
            const dohCustomContainer = document.getElementById('setting-doh-custom-container');
            if (dohCustomContainer) {
                dohCustomContainer.style.display = dohProvider === 'custom' ? 'block' : 'none';
            }

            setCheckboxState('setting-status-bar-toggle', cfg.show_status_bar !== false);
            setFieldValue('setting-address-bar-position', cfg.address_bar_position || 'bottom');
            setFieldValue('setting-seasonal-theme', cfg.seasonal_theme || 'auto');
            setCheckboxState('setting-clock-toggle', cfg.show_clock !== false);
            setCheckboxState('setting-window-controls-toggle', !!cfg.show_window_controls);
            setCheckboxState('setting-diagnostics-toggle', !!cfg.enable_diagnostics);
            const trustedList = Array.isArray(cfg.trusted_domains) ? cfg.trusted_domains : [];
            state.trustedDomains = [...trustedList];
            state.trustedDomainsLoaded = true;
            setFieldValue('setting-trusted-domains', trustedList.join('\n'));
            if (cfg.search_engine) {
                state.searchEngine = cfg.search_engine;
                setFieldValue('SearchEngineSelect', cfg.search_engine);
            }
            setCheckboxState('setting-allow-local-certificates', cfg.allow_local_certificates !== false);

            const allowLocalDocsToggle = document.getElementById('setting-allow-local-documents');
            if (allowLocalDocsToggle) allowLocalDocsToggle.checked = !!cfg.allow_local_documents;

            await syncThreatShieldPreferencesUI(cfg);
            syncBlockedDomainsPreferencesUI(cfg);
            setCheckboxState('setting-url-tracking-protection', cfg.url_tracking_protection === true);
            setCheckboxState('setting-youtube-ad-mitigation', cfg.youtube_ad_mitigation === true);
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
            setCheckboxState('setting-keep-history-toggle', cfg.keep_history !== false);
            state.keepHistory = cfg.keep_history !== false;
            setCheckboxState('setting-clear-cache-on-close', cfg.clear_cache_on_close === true);
            syncTranslationPreferencesUI(cfg);
            syncSentinelPreferencesUI(cfg);
            await syncMobileSyncPreferencesUI(cfg);
            syncProxyPreferencesUI(cfg);

            setFieldValue('setting-trusted-certificates', Array.isArray(cfg.trusted_certificates) ? cfg.trusted_certificates.join('\n') : '');
            setFieldValue('setting-notes-command', cfg.external_notes_command || '');
            setCheckboxState('setting-media-offload-enable', cfg.media_offload_enabled !== false);
            setFieldValue('setting-media-offload-quality', cfg.media_offload_quality || '1080p');
            setCheckboxState('setting-media-offload-pause', cfg.media_offload_pause_tab !== false);

            const mediaBinaryStatusEl = document.getElementById('media-offload-binary-status');
            if (mediaBinaryStatusEl && window.miseAPI && typeof window.miseAPI.getMediaOffloadStatus === 'function') {
                window.miseAPI.getMediaOffloadStatus().then(status => {
                    if (!status) return;
                    const mpvLabel = status.mpvAvailable ? '<span style="color: #9ece6a;">mpv: Ready</span>' : '<span style="color: #f7768e;">mpv: Not found</span>';
                    const ytdlpLabel = status.ytdlpAvailable ? '<span style="color: #9ece6a;">yt-dlp: Ready</span>' : '<span style="color: #e0af68;">yt-dlp: Optional</span>';
                    mediaBinaryStatusEl.innerHTML = `${mpvLabel} | ${ytdlpLabel}`;
                }).catch(() => {});
            }

            if (cfg.custom_search_aliases && typeof cfg.custom_search_aliases === 'object') {
                state.customSearchAliases = { ...cfg.custom_search_aliases };
            }
            renderSearchAliasesUI();

            const filterLists = cfg.filter_lists || {};
            setCheckboxState('setting-filter-easylist', filterLists.easylist !== false);
            setCheckboxState('setting-filter-easyprivacy', filterLists.easyprivacy !== false);
            setCheckboxState('setting-filter-cookie-banners', !!filterLists.cookie_banners);
            setCheckboxState('setting-filter-annoyances', !!filterLists.annoyances);
            setCheckboxState('setting-filter-social', !!filterLists.social);
            setCheckboxState('setting-filter-quick-fixes', !!filterLists.quick_fixes);
            setFieldValue('setting-filter-custom-urls', Array.isArray(filterLists.custom_urls) ? filterLists.custom_urls.join('\n') : '');

            if (window.miseAPI && typeof window.miseAPI.getFilterListsStatus === 'function') {
                try {
                    const status = await window.miseAPI.getFilterListsStatus();
                    const badge = document.getElementById('setting-filters-rule-badge');
                    if (badge && status && typeof status.ruleCount === 'number') {
                        badge.textContent = `Active Rules: ${status.ruleCount.toLocaleString('en-GB')}`;
                    }
                } catch (_) {}
            }
        }
    } catch (err) {}

    setCheckboxState('setting-theme-toggle', document.body.classList.contains('dark-mode'));
    setCheckboxState('setting-private-toggle', state.sessionState?.current_workspace === 'Private');
    syncVisualSettingsInputs(cfg);
    if (cfg?.sidebar_buttons) renderSidebarButtonsEditor(cfg.sidebar_buttons);

    if (window.miseAPI && typeof window.miseAPI.getKeybinds === 'function') {
        try {
            const keybinds = await window.miseAPI.getKeybinds();
            if (keybinds) syncShortcutReferenceBadges(keybinds);
        } catch (err) {}
    }
    await syncVersionBadge();
    if (typeof window.renderPermissionsVaultView === 'function') window.renderPermissionsVaultView();
    await syncPolicyAndLockUI();
}
let activePreferencesTab = 'tab-performance';

export function switchPreferencesTab(targetTabId) {
    if (!targetTabId) return;
    if (typeof window.cancelKeybindCapture === 'function') {
        window.cancelKeybindCapture({ silent: true });
    }
    const tabButtons = document.querySelectorAll('#SettingsTabs .settings-tab-btn');
    const sections = document.querySelectorAll('#PreferencesOverlay .settings-section[role="tabpanel"]');
    if (!tabButtons.length || !sections.length) return;

    let targetSection = document.getElementById(targetTabId);
    if (!targetSection) {
        targetSection = document.getElementById(`tab-${targetTabId}`);
    }
    if (!targetSection) return;

    activePreferencesTab = targetSection.id;

    sections.forEach((sec) => {
        sec.style.display = sec.id === activePreferencesTab ? 'flex' : 'none';
    });

    tabButtons.forEach((btn) => {
        const isSelected = btn.dataset.tab === activePreferencesTab;
        btn.classList.toggle('active', isSelected);
        btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        btn.tabIndex = isSelected ? 0 : -1;
    });

    const overlay = document.getElementById('PreferencesOverlay');
    if (overlay && overlay.scrollTop !== 0) overlay.scrollTop = 0;

    if (activePreferencesTab === 'tab-permissions' && typeof window.renderPermissionsVaultView === 'function') {
        window.renderPermissionsVaultView();
    } else if (activePreferencesTab === 'tab-keybinds' && typeof window.renderKeybindEditorView === 'function') {
        window.renderKeybindEditorView();
    } else if (activePreferencesTab === 'tab-sidebar-buttons') {
        renderSidebarButtonsEditor();
    } else if (activePreferencesTab === 'tab-user-content' && typeof window.renderUserContentTabView === 'function') {
        window.renderUserContentTabView();
    }
}

export function setupPreferencesTabs() {
    const tabNav = document.getElementById('SettingsTabs');
    if (!tabNav) return;

    const tabButtons = Array.from(tabNav.querySelectorAll('.settings-tab-btn'));
    tabButtons.forEach((btn) => {
        btn.onclick = (e) => {
            e.preventDefault();
            switchPreferencesTab(btn.dataset.tab);
        };
    });

    tabNav.onkeydown = (e) => {
        const currentActive = tabNav.querySelector('.settings-tab-btn.active');
        const currentIndex = tabButtons.indexOf(currentActive);
        if (currentIndex === -1) return;

        let nextIndex = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            nextIndex = (currentIndex + 1) % tabButtons.length;
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            nextIndex = (currentIndex - 1 + tabButtons.length) % tabButtons.length;
        } else if (e.key === 'Home') {
            nextIndex = 0;
        } else if (e.key === 'End') {
            nextIndex = tabButtons.length - 1;
        }

        if (nextIndex !== null) {
            e.preventDefault();
            const targetBtn = tabButtons[nextIndex];
            switchPreferencesTab(targetBtn.dataset.tab);
            targetBtn.focus();
        }
    };

    if (typeof window !== 'undefined') {
        window.switchPreferencesTab = switchPreferencesTab;
    }

    switchPreferencesTab(activePreferencesTab);
}

export function isVisibleControl(el) {
    if (!el) return false;
    if (el.style && el.style.display === 'none') return false;
    if (el.hidden) return false;
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) {
        if (el.offsetParent === null && el.style?.position !== 'fixed') return false;
    }
    return true;
}

export function getPreferencesFocusableElements() {
    const overlay = document.getElementById('PreferencesOverlay');
    if (!overlay) return [];

    const closeBtn = document.getElementById('CloseSettingsBtn');
    const activeTabBtn = document.querySelector('#SettingsTabs .settings-tab-btn.active');
    const activePanel = document.getElementById(activePreferencesTab);

    const elements = [];
    if (closeBtn && isVisibleControl(closeBtn)) {
        elements.push(closeBtn);
    }
    if (activeTabBtn && isVisibleControl(activeTabBtn)) {
        elements.push(activeTabBtn);
    }
    if (activePanel) {
        const controls = Array.from(activePanel.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'
        )).filter(el => isVisibleControl(el) && !el.hasAttribute('disabled'));
        elements.push(...controls);
    }
    return elements;
}

export function setupPreferencesListeners() {
    setupPreferencesTabs();

    const closeBtn = document.getElementById('CloseSettingsBtn');
    if (closeBtn) {
        closeBtn.onclick = (e) => {
            e.preventDefault();
            togglePreferencesView();
        };
    }

    const overlay = document.getElementById('PreferencesOverlay');
    if (overlay) {
        overlay.onkeydown = (e) => {
            if (typeof window.isKeybindCapturing === 'function' && window.isKeybindCapturing()) {
                return;
            }
            if (e.key === 'Escape') {
                const transModal = document.getElementById('TranslationWarningModal');
                const lockModal = document.getElementById('PreferencesLockModal');
                if ((transModal && transModal.style.display === 'flex') || (lockModal && lockModal.style.display === 'flex')) return;
                e.preventDefault();
                togglePreferencesView();
                return;
            }

            if (e.key === 'Enter') {
                const currentActive = document.activeElement;
                if (currentActive && currentActive.type === 'checkbox' && overlay.contains(currentActive)) {
                    e.preventDefault();
                    currentActive.checked = !currentActive.checked;
                    currentActive.dispatchEvent(new Event('change', { bubbles: true }));
                    return;
                }
            }

            if (e.key === 'F6' || (e.ctrlKey && e.key === 'ArrowUp')) {
                const activeTabBtn = document.querySelector('#SettingsTabs .settings-tab-btn.active');
                if (activeTabBtn) {
                    e.preventDefault();
                    activeTabBtn.focus();
                    return;
                }
            }

            if (e.key === 'Tab') {
                const focusables = getPreferencesFocusableElements();
                if (focusables.length === 0) return;

                const firstEl = focusables[0];
                const lastEl = focusables[focusables.length - 1];
                const currentActive = document.activeElement;

                if (!e.shiftKey) {
                    if (currentActive === overlay) {
                        e.preventDefault();
                        const activeTabBtn = document.querySelector('#SettingsTabs .settings-tab-btn.active');
                        (activeTabBtn || firstEl).focus();
                        return;
                    }
                    if (currentActive === lastEl || !overlay.contains(currentActive)) {
                        e.preventDefault();
                        firstEl.focus();
                    }
                } else {
                    if (currentActive === overlay || currentActive === firstEl || !overlay.contains(currentActive)) {
                        e.preventDefault();
                        lastEl.focus();
                    }
                }
            }
        };
    }

    const themeToggle = document.getElementById('setting-theme-toggle');
    if (themeToggle) {
        themeToggle.onchange = () => {
            if (window.toggleInterfaceTheme) window.toggleInterfaceTheme();
        };
    }

    if (typeof syncVersionBadge === 'function') syncVersionBadge();

    const whatsNewBtn = document.getElementById('WhatsNewOpenBtn');
    if (whatsNewBtn) {
        whatsNewBtn.onclick = () => {
            if (typeof window.openWhatsNewTab === 'function') {
                window.openWhatsNewTab();
                if (typeof window.togglePreferencesView === 'function') {
                    window.togglePreferencesView();
                }
            }
        };
    }

    const checkUpdatesBtn = document.getElementById('CheckForUpdatesBtn');
    if (checkUpdatesBtn) {
        checkUpdatesBtn.onclick = () => {
            if (typeof window.checkForUpdates === 'function') {
                window.checkForUpdates(true);
            }
        };
    }

    const helpEmailBtn = document.getElementById('HelpEmailFeedbackBtn');
    if (helpEmailBtn) {
        helpEmailBtn.onclick = () => {
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
            launchEmailComposer();
        };
    }

    const helpDiscordBtn = document.getElementById('HelpDiscordCommunityBtn');
    if (helpDiscordBtn) {
        helpDiscordBtn.onclick = () => {
            spawnTabWithUrl('https://discord.gg/zR4H7PNWJu');
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
        };
    }

    const helpGithubBtn = document.getElementById('HelpGithubIssuesBtn');
    if (helpGithubBtn) {
        helpGithubBtn.onclick = () => {
            spawnTabWithUrl('https://github.com/Rakosn1cek/Mise-browser/issues');
            if (typeof window.togglePreferencesView === 'function') {
                window.togglePreferencesView();
            }
        };
    }

    setupVisualSettingsListeners();
    if (typeof window !== 'undefined') window.syncShortcutReferenceBadges = syncShortcutReferenceBadges;
    initKeybindEditor();
    setupSidebarButtonsEditorListeners();
    setupSearchEnginePreferencesListeners();
    setupPermissionVaultListeners();
    setupTranslationPreferencesListeners();
    setupSentinelPreferenceControls();
    setupPreferencesLockListeners(() => syncPreferencesUI());

    const bindMergedSetting = (id, key, getVal) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg[key] = getVal(el);
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    };

    const bindPartialSetting = (id, key, getVal, onUpdate = null) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.onchange = async () => {
            const val = getVal(el);
            if (typeof onUpdate === 'function') onUpdate(val);
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ [key]: val });
            }
        };
    };

    const gpuToggleEl = document.getElementById('setting-gpu-toggle');
    if (gpuToggleEl) {
        gpuToggleEl.onchange = () => {
            const blocklistToggle = document.getElementById('setting-ignore-gpu-blocklist-toggle');
            if (blocklistToggle) blocklistToggle.disabled = !gpuToggleEl.checked;
        };
    }

    const saveBtn = document.getElementById('setting-save-config-btn');
    if (saveBtn) {
        saveBtn.onclick = async () => {
            const el = (id) => document.getElementById(id);
            const procVal = el('setting-process-limit')?.value;
            const parsedProc = procVal && procVal !== 'auto' ? parseInt(procVal, 10) : NaN;
            const newCfg = {
                disable_gpu: el('setting-gpu-toggle') ? !el('setting-gpu-toggle').checked : false,
                ignore_gpu_blocklist: el('setting-ignore-gpu-blocklist-toggle')?.checked ?? false,
                background_throttling: el('setting-throttling-toggle')?.checked ?? true,
                smooth_scrolling: el('setting-smooth-scrolling-toggle')?.checked ?? false,
                process_limit: Number.isInteger(parsedProc) ? parsedProc : 'auto',
                tab_sleep_timeout_minutes: el('setting-sleep-timeout') ? parseInt(el('setting-sleep-timeout').value, 10) : 15,
                sidebar_auto_collapse: el('setting-sidebar-collapse-toggle')?.checked ?? true,
                startup_behavior: el('setting-startup-behavior')?.value ?? 'restore',
                address_bar_position: el('setting-address-bar-position')?.value ?? 'bottom',
                seasonal_theme: el('setting-seasonal-theme')?.value ?? 'auto',
                switch_to_link_tab: el('setting-switch-to-link-tab-toggle')?.checked ?? true,
                email_handler: el('setting-email-handler')?.value ?? 'system',
                spellchecker_language: el('setting-spellchecker-language')?.value ?? 'en-GB',
                webrtc_policy: el('setting-webrtc-policy')?.value ?? 'default_public_interface_only',
                doh_provider: el('setting-doh-provider')?.value ?? 'off',
                doh_custom_url: el('setting-doh-custom-url')?.value.trim() ?? '',
                show_window_controls: el('setting-window-controls-toggle')?.checked ?? false,
                external_notes_command: el('setting-notes-command')?.value.trim() ?? '',
                media_offload_enabled: el('setting-media-offload-enable')?.checked ?? true,
                media_offload_quality: el('setting-media-offload-quality')?.value ?? '1080p',
                media_offload_pause_tab: el('setting-media-offload-pause')?.checked ?? true,
                keep_history: el('setting-keep-history-toggle')?.checked ?? true,
                custom_search_aliases: state.customSearchAliases || {}
            };

            if (window.miseAPI && typeof window.miseAPI.saveBrowserSettings === 'function') {
                await window.miseAPI.saveBrowserSettings(newCfg);
            }
        };
    }

    bindMergedSetting('setting-notes-command', 'external_notes_command', el => el.value.trim());
    bindPartialSetting('setting-media-offload-enable', 'media_offload_enabled', el => el.checked);
    bindPartialSetting('setting-media-offload-quality', 'media_offload_quality', el => el.value);
    bindPartialSetting('setting-media-offload-pause', 'media_offload_pause_tab', el => el.checked);
    bindPartialSetting('setting-switch-to-link-tab-toggle', 'switch_to_link_tab', el => el.checked, val => { state.switchToLinkTab = val; });

    const sidebarToggle = document.getElementById('setting-sidebar-collapse-toggle');
    if (sidebarToggle) {
        sidebarToggle.onchange = async () => {
            const isAuto = sidebarToggle.checked;
            if (window.applySidebarMode) window.applySidebarMode(isAuto);
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.sidebar_auto_collapse = isAuto;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const statusBarToggle = document.getElementById('setting-status-bar-toggle');
    if (statusBarToggle) statusBarToggle.onchange = () => { if (typeof window.toggleStatusBar === 'function') window.toggleStatusBar(statusBarToggle.checked); };
    const addressBarPosSelect = document.getElementById('setting-address-bar-position');
    if (addressBarPosSelect) {
        addressBarPosSelect.onchange = async () => {
            const pos = addressBarPosSelect.value;
            if (typeof window.setAddressBarPosition === 'function') {
                await window.setAddressBarPosition(pos, { persist: true });
            } else if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({ address_bar_position: pos });
            }
        };
    }
    const seasonalThemeSelect = document.getElementById('setting-seasonal-theme');
    if (seasonalThemeSelect) seasonalThemeSelect.onchange = () => setSeasonalTheme(seasonalThemeSelect.value, { persist: true });
    const clockToggle = document.getElementById('setting-clock-toggle');
    if (clockToggle) clockToggle.onchange = () => { if (typeof window.toggleClock === 'function') window.toggleClock(clockToggle.checked); };
    const windowControlsToggle = document.getElementById('setting-window-controls-toggle');
    if (windowControlsToggle) {
        windowControlsToggle.onchange = () => {
            if (typeof window.toggleWindowControls === 'function') {
                window.toggleWindowControls(windowControlsToggle.checked);
            }
        };
    }
    const privateToggle = document.getElementById('setting-private-toggle');
    if (privateToggle) {
        privateToggle.onchange = () => {
            if (typeof window.togglePrivateWorkspace === 'function') {
                window.togglePrivateWorkspace();
            } else if (typeof window.handlePrivateBrowsingStateShift === 'function') {
                window.handlePrivateBrowsingStateShift();
            }
        };
    }

    bindMergedSetting('setting-sleep-timeout', 'tab_sleep_timeout_minutes', el => parseInt(el.value, 10));
    bindMergedSetting('setting-spellchecker-language', 'spellchecker_language', el => el.value);
    bindMergedSetting('setting-email-handler', 'email_handler', el => el.value);
    bindMergedSetting('setting-startup-behavior', 'startup_behavior', el => el.value);

    const liveWebRTCSelect = document.getElementById('setting-webrtc-policy');
    if (liveWebRTCSelect) {
        liveWebRTCSelect.onchange = async () => {
            const policy = liveWebRTCSelect.value;
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.webrtc_policy = policy;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    const liveDoHProviderSelect = document.getElementById('setting-doh-provider');
    const liveDoHCustomContainer = document.getElementById('setting-doh-custom-container');
    const liveDoHCustomInput = document.getElementById('setting-doh-custom-url');

    if (liveDoHProviderSelect) {
        liveDoHProviderSelect.onchange = async () => {
            const provider = liveDoHProviderSelect.value;
            if (liveDoHCustomContainer) {
                liveDoHCustomContainer.style.display = provider === 'custom' ? 'block' : 'none';
            }
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.doh_provider = provider;
                if (provider === 'custom' && liveDoHCustomInput) {
                    cfg.doh_custom_url = liveDoHCustomInput.value.trim();
                }
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
    }

    if (liveDoHCustomInput) {
        const handleCustomUrlChange = async () => {
            const customUrl = liveDoHCustomInput.value.trim();
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                const cfg = (await window.miseAPI.getBrowserSettings()) || {};
                cfg.doh_custom_url = customUrl;
                await window.miseAPI.updateBrowserSettings(cfg);
            }
        };
        liveDoHCustomInput.onchange = handleCustomUrlChange;
        liveDoHCustomInput.onblur = handleCustomUrlChange;
    }

    const clearCookiesBtn = document.getElementById('setting-clear-cookies-btn');
    if (clearCookiesBtn) clearCookiesBtn.onclick = () => { if (window.executeSurgicalCookieWipe) window.executeSurgicalCookieWipe(); };
    const clearCacheBtn = document.getElementById('setting-clear-cache-btn');
    if (clearCacheBtn) clearCacheBtn.onclick = () => { if (window.executeGlobalCacheWipe) window.executeGlobalCacheWipe(); };

    const saveTrustedDomainsBtn = document.getElementById('setting-save-trusted-domains-btn');
    if (saveTrustedDomainsBtn) {
        saveTrustedDomainsBtn.onclick = async () => {
            const field = document.getElementById('setting-trusted-domains');
            const note = document.getElementById('setting-trusted-domains-note');
            if (!field || !window.miseAPI || typeof window.miseAPI.updateBrowserSettings !== 'function') return;

            const trustedDomains = field.value
                .split(/[\n,]/)
                .map(d => {
                    let domain = d.trim().toLowerCase();
                    if (domain.startsWith('http://') || domain.startsWith('https://')) {
                        try {
                            domain = new URL(domain).hostname;
                        } catch (e) {}
                    }
                    if (domain.endsWith('.')) {
                        domain = domain.slice(0, -1);
                    }
                    return domain;
                })
                .filter(Boolean);

            try {
                const currentCfg = (typeof window.miseAPI.getBrowserSettings === 'function')
                    ? (await window.miseAPI.getBrowserSettings()) || {}
                    : {};
                const mergedCfg = { ...currentCfg, trusted_domains: trustedDomains };
                await window.miseAPI.updateBrowserSettings(mergedCfg);
                state.trustedDomains = [...trustedDomains];
                state.trustedDomainsLoaded = true;

                if (note) {
                    note.textContent = 'Saved: applied immediately, no restart needed.';
                    note.classList.add('visible');
                    setTimeout(() => note.classList.remove('visible'), 2500);
                }
            } catch (err) {
                if (note) {
                    note.textContent = 'Failed to save trusted sites.';
                    note.classList.add('visible');
                }
            }
        };
    }

    bindPartialSetting('setting-allow-local-certificates', 'allow_local_certificates', el => el.checked);
    bindPartialSetting('setting-url-tracking-protection', 'url_tracking_protection', el => el.checked);
    bindPartialSetting('setting-youtube-ad-mitigation', 'youtube_ad_mitigation', el => el.checked);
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
    bindPartialSetting('setting-clear-cache-on-close', 'clear_cache_on_close', el => el.checked);

    const allowLocalDocsToggle = document.getElementById('setting-allow-local-documents');
    if (allowLocalDocsToggle) {
        allowLocalDocsToggle.onchange = async () => {
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({
                    allow_local_documents: allowLocalDocsToggle.checked
                });
            }
        };
    }

    setupThreatShieldPreferencesListeners();
    setupBlockedDomainsPreferencesListeners();
    initProxyPreferencesListeners();

    const keepHistoryToggle = document.getElementById('setting-keep-history-toggle');
    if (keepHistoryToggle) {
        keepHistoryToggle.onchange = async () => {
            state.keepHistory = keepHistoryToggle.checked;
            if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                await window.miseAPI.updateBrowserSettings({
                    keep_history: keepHistoryToggle.checked
                });
            }
        };
    }

    const saveTrustedCertsBtn = document.getElementById('setting-save-trusted-certificates-btn');
    if (saveTrustedCertsBtn) {
        saveTrustedCertsBtn.onclick = async () => {
            const field = document.getElementById('setting-trusted-certificates');
            const note = document.getElementById('setting-trusted-certificates-note');
            if (!field || !window.miseAPI || typeof window.miseAPI.updateBrowserSettings !== 'function') return;

            const trustedCerts = field.value
                .split(/[\n,]/)
                .map(d => d.trim().toLowerCase())
                .filter(Boolean);

            try {
                await window.miseAPI.updateBrowserSettings({ trusted_certificates: trustedCerts });
                if (note) {
                    note.textContent = 'Saved: certificate exceptions updated.';
                    note.classList.add('visible');
                    setTimeout(() => note.classList.remove('visible'), 2500);
                }
            } catch (err) {
                if (note) {
                    note.textContent = 'Failed to save certificate exceptions.';
                    note.classList.add('visible');
                }
            }
        };
    }

    const applyFiltersBtn = document.getElementById('setting-apply-filters-btn');
    if (applyFiltersBtn) {
        applyFiltersBtn.onclick = async () => {
            const note = document.getElementById('setting-filters-note');
            const badge = document.getElementById('setting-filters-rule-badge');
            const easylist = document.getElementById('setting-filter-easylist')?.checked !== false;
            const easyprivacy = document.getElementById('setting-filter-easyprivacy')?.checked !== false;
            const cookie_banners = !!document.getElementById('setting-filter-cookie-banners')?.checked;
            const annoyances = !!document.getElementById('setting-filter-annoyances')?.checked;
            const social = !!document.getElementById('setting-filter-social')?.checked;
            const quick_fixes = !!document.getElementById('setting-filter-quick-fixes')?.checked;
            const customUrlsVal = document.getElementById('setting-filter-custom-urls')?.value || '';

            const customUrls = customUrlsVal
                .split(/[\n,]/)
                .map(u => u.trim())
                .filter(u => u.length > 0 && u.startsWith('https://'));

            const filterLists = { easylist, easyprivacy, cookie_banners, annoyances, social, quick_fixes, custom_urls: customUrls };

            if (note) {
                note.textContent = 'Compiling and hot-swapping filters in worker thread...';
                note.classList.add('visible');
            }

            try {
                if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
                    const currentCfg = (typeof window.miseAPI.getBrowserSettings === 'function')
                        ? (await window.miseAPI.getBrowserSettings()) || {}
                        : {};
                    await window.miseAPI.updateBrowserSettings({
                        ...currentCfg,
                        filter_lists: filterLists
                    });
                }

                if (window.miseAPI && typeof window.miseAPI.refreshFilterLists === 'function') {
                    const res = await window.miseAPI.refreshFilterLists();
                    if (badge && res && typeof res.ruleCount === 'number') {
                        badge.textContent = `Active Rules: ${res.ruleCount.toLocaleString('en-GB')}`;
                    }
                }

                if (note) {
                    note.textContent = 'Filters updated and hot-swapped successfully.';
                    setTimeout(() => note.classList.remove('visible'), 3000);
                }
            } catch (err) {
                if (note) {
                    note.textContent = 'Failed to compile or update filter lists.';
                }
            }
        };

        ['setting-filter-easylist', 'setting-filter-easyprivacy', 'setting-filter-cookie-banners', 'setting-filter-annoyances', 'setting-filter-social', 'setting-filter-quick-fixes'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.onchange = () => applyFiltersBtn.click();
        });
    }

    const diagToggle = document.getElementById('setting-diagnostics-toggle');
    if (diagToggle) diagToggle.onchange = async () => { if (window.toggleDiagnosticsRecording) await window.toggleDiagnosticsRecording(diagToggle.checked); };
    const openDiagBtn = document.getElementById('setting-open-diagnostics-btn');
    if (openDiagBtn) openDiagBtn.onclick = () => { togglePreferencesView(); if (window.toggleDiagnosticsView) window.toggleDiagnosticsView(); };
    setupMobileSyncPreferencesListeners();
}

export async function togglePreferencesView(options = {}) {
    let overlay = document.getElementById('PreferencesOverlay');
    if (!overlay) {
        overlay = await ensureOverlayMounted('PreferencesOverlay', 'preferences', '#webview-container', () => {
            setupPreferencesListeners();
            if (typeof window.renderPermissionsVaultView === 'function') {
                window.renderPermissionsVaultView();
            }
        });
    }
    if (!overlay) return;

    const targetTab = (options && typeof options.tab === 'string') ? options.tab : null;
    const isCurrentlyVisible = preferencesActive && overlay.style.display !== 'none';
    if (targetTab && isCurrentlyVisible) {
        switchPreferencesTab(targetTab);
        await syncPreferencesUI();
        if (options.focusSelector) {
            document.querySelector(options.focusSelector)?.focus();
        }
        return;
    }

    preferencesActive = !isCurrentlyVisible;
    state.preferencesActive = preferencesActive;
    const prefsBtn = document.getElementById('preferences-btn');
    if (prefsBtn) {
        prefsBtn.classList.toggle('active', preferencesActive);
        prefsBtn.setAttribute('aria-expanded', preferencesActive ? 'true' : 'false');
    }
    if (preferencesActive) {
        if (state.paletteActive && typeof window.toggleCommandPaletteView === 'function') {
            window.toggleCommandPaletteView();
        }
        if (state.taskManagerActive && typeof window.closeTaskManagerOverlay === 'function') window.closeTaskManagerOverlay();
        if (state.securityConsoleActive && typeof window.closeSecurityConsole === 'function') window.closeSecurityConsole({ restoreFocus: false });
        const dash = document.getElementById('DashboardOverlay');
        if (state.dashboardActive && dash) dash.style.display = 'none';

        overlay.style.display = 'block';
        switchPreferencesTab(targetTab || activePreferencesTab);
        await syncPreferencesUI();
        if (options && options.focusSelector) {
            const focusEl = document.querySelector(options.focusSelector);
            if (focusEl) {
                focusEl.focus();
                return;
            }
        }
        const activeTabBtn = document.querySelector('#SettingsTabs .settings-tab-btn.active');
        if (activeTabBtn) {
            activeTabBtn.focus();
        } else {
            overlay.focus();
        }
    } else {
        if (typeof window.cancelKeybindCapture === 'function') {
            window.cancelKeybindCapture({ silent: true });
        }
        overlay.style.display = 'none';
        returnFocusToWebview();
    }
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupPreferencesListeners);
    } else {
        setupPreferencesListeners();
    }
}
