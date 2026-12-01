// modules/overlays/translationPrefs.js
// Controller for Privacy & Protection translation settings and operational security confirmation modal

const DEFAULT_LIBRE_ENDPOINT = 'http://localhost:5000';

function isValidEndpointInput(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return true;
    if (trimmed.length > 512) return false;
    try {
        const parsed = new URL(trimmed);
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
    } catch (_) {
        return false;
    }
}

function updateProviderUiState(provider, endpointEl) {
    const endpointRow = document.getElementById('setting-translation-endpoint-row');
    if (endpointRow) {
        endpointRow.style.display = provider === 'google_scrubbed' ? 'none' : '';
    }
    const apiKeyRow = document.getElementById('setting-translation-apikey-row');
    if (apiKeyRow) {
        apiKeyRow.style.display = (provider === 'lingva' || provider === 'mozhi' || provider === 'google_scrubbed') ? 'none' : '';
    }
    if (endpointEl) {
        if (provider === 'lingva') endpointEl.placeholder = 'https://your-lingva-instance.example';
        else if (provider === 'mozhi') endpointEl.placeholder = 'https://your-mozhi-instance.example';
        else endpointEl.placeholder = DEFAULT_LIBRE_ENDPOINT;
    }
}

function showTranslationNote(message, isError = false) {
    const note = document.getElementById('setting-translation-note');
    if (!note) return;
    note.textContent = message;
    note.style.color = isError ? '#f7768e' : '';
    if (message) {
        note.classList.add('visible');
        if (!isError) {
            setTimeout(() => note.classList.remove('visible'), 2500);
        }
    } else {
        note.classList.remove('visible');
    }
}

/** Syncs translation preference controls inside #tab-privacy from browser configuration. */
export function syncTranslationPreferencesUI(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    const enabledToggle = document.getElementById('setting-translation-enabled');
    const providerSelect = document.getElementById('setting-translation-provider');
    const endpointInput = document.getElementById('setting-translation-endpoint');
    const apiKeyInput = document.getElementById('setting-translation-api-key');
    const targetLangSelect = document.getElementById('setting-translation-target-language');

    const provider = cfg.translation_provider || 'libretranslate';
    if (enabledToggle) enabledToggle.checked = cfg.translation_enabled === true;
    if (providerSelect) providerSelect.value = provider;
    if (endpointInput) endpointInput.value = cfg.translation_endpoint ?? DEFAULT_LIBRE_ENDPOINT;
    if (apiKeyInput) apiKeyInput.value = cfg.translation_api_key || '';
    if (targetLangSelect) targetLangSelect.value = cfg.translation_target_language || 'en';
    updateProviderUiState(provider, endpointInput);
    showTranslationNote('');
}

/** Attaches listeners for translation preferences and the opt-in operational warning modal. */
export function setupTranslationPreferencesListeners() {
    const enabledToggle = document.getElementById('setting-translation-enabled');
    const providerSelect = document.getElementById('setting-translation-provider');
    const endpointInput = document.getElementById('setting-translation-endpoint');
    const apiKeyInput = document.getElementById('setting-translation-api-key');
    const targetLangSelect = document.getElementById('setting-translation-target-language');
    const modal = document.getElementById('TranslationWarningModal');
    const modalEndpointEl = document.getElementById('TranslationWarningEndpoint');
    const cancelBtn = document.getElementById('TranslationWarningCancelBtn');
    const confirmBtn = document.getElementById('TranslationWarningConfirmBtn');

    if (!enabledToggle || enabledToggle.dataset.translationWired === 'true') return;
    enabledToggle.dataset.translationWired = 'true';

    const savePatch = async (patch) => {
        if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
            return window.miseAPI.updateBrowserSettings(patch);
        }
        return false;
    };

    const closeModal = () => {
        if (modal) modal.style.display = 'none';
        enabledToggle.focus();
    };

    const openWarningModal = () => {
        if (!modal) return;
        const endpointText = providerSelect?.value === 'google_scrubbed'
            ? 'https://translate.googleapis.com (cookie-less, scrubbed)'
            : ((endpointInput?.value || '').trim() || 'Not configured');
        if (modalEndpointEl) modalEndpointEl.textContent = endpointText;
        modal.style.display = 'flex';
        if (cancelBtn) cancelBtn.focus();
    };

    enabledToggle.onchange = async () => {
        if (enabledToggle.checked) {
            enabledToggle.checked = false;
            openWarningModal();
        } else {
            await savePatch({ translation_enabled: false });
        }
    };

    if (cancelBtn) {
        cancelBtn.onclick = () => {
            enabledToggle.checked = false;
            closeModal();
        };
    }

    if (confirmBtn) {
        confirmBtn.onclick = async () => {
            enabledToggle.checked = true;
            if (modal) modal.style.display = 'none';
            await savePatch({ translation_enabled: true, translation_warning_acknowledged: true });
            enabledToggle.focus();
        };
    }

    if (modal) {
        modal.onclick = (e) => {
            if (e.target === modal) {
                enabledToggle.checked = false;
                closeModal();
            }
        };
        modal.onkeydown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                enabledToggle.checked = false;
                closeModal();
            }
        };
    }

    if (providerSelect) {
        providerSelect.onchange = async () => {
            const provider = providerSelect.value;
            let nextEndpoint = (endpointInput?.value || '').trim();
            if ((provider === 'lingva' || provider === 'mozhi') && nextEndpoint === DEFAULT_LIBRE_ENDPOINT) {
                nextEndpoint = '';
                if (endpointInput) endpointInput.value = '';
            } else if (provider === 'libretranslate' && !nextEndpoint) {
                nextEndpoint = DEFAULT_LIBRE_ENDPOINT;
                if (endpointInput) endpointInput.value = nextEndpoint;
            }
            updateProviderUiState(provider, endpointInput);
            await savePatch({ translation_provider: provider, translation_endpoint: nextEndpoint });
        };
    }

    if (endpointInput) {
        const commitEndpoint = async () => {
            const raw = endpointInput.value.trim();
            if (!isValidEndpointInput(raw)) {
                showTranslationNote('Invalid endpoint URL: must start with http:// or https:// without credentials.', true);
                return;
            }
            const cleaned = raw ? raw.replace(/\/+$/, '') : '';
            endpointInput.value = cleaned;
            const ok = await savePatch({ translation_endpoint: cleaned });
            showTranslationNote(ok ? 'Translation endpoint updated.' : 'Failed to save translation endpoint.', !ok);
        };
        endpointInput.onchange = commitEndpoint;
        endpointInput.onblur = commitEndpoint;
    }

    if (apiKeyInput) {
        const commitApiKey = async () => {
            await savePatch({ translation_api_key: apiKeyInput.value.trim() });
        };
        apiKeyInput.onchange = commitApiKey;
        apiKeyInput.onblur = commitApiKey;
    }

    if (targetLangSelect) {
        targetLangSelect.onchange = async () => {
            await savePatch({ translation_target_language: targetLangSelect.value });
        };
    }
}
