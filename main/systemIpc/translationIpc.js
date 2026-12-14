const config = require('../config');

let translationModule = null;
function getTranslation() {
    if (!translationModule) translationModule = require('../translation');
    return translationModule;
}

function registerTranslationIpc(ipcMain) {
    ipcMain.handle('mise:get-translation-config', async () => {
        const cfg = config.loadBrowserConfig();
        return {
            enabled: cfg.translation_enabled === true,
            provider: cfg.translation_provider || 'libretranslate',
            endpoint: cfg.translation_endpoint || '',
            targetLanguage: cfg.translation_target_language || 'en',
            warningAcknowledged: cfg.translation_warning_acknowledged === true
        };
    });

    ipcMain.handle('mise:translate-text', async (event, payload) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return { ok: false, error: 'Invalid translation payload.' };
        }
        const cfg = config.loadBrowserConfig();
        if (cfg.translation_enabled !== true) {
            return { ok: false, disabled: true, error: 'Translation is disabled in Preferences.' };
        }
        const targetLang = typeof payload.targetLang === 'string' ? payload.targetLang : undefined;
        return getTranslation().translateText(payload.text, { targetLang, config: cfg });
    });
}

module.exports = {
    registerTranslationIpc
};
