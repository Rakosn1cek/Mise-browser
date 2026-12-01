// tests/reader-view-translation.test.js
// Verification for Reader View translation button, trusted click gating, and in-memory toggle

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

console.log('Running Mise Reader View translation regression tests...');

(async () => {
    // 1. Static verification of readerDistiller.js and webview-preload.js
    {
        const distillerSource = fs.readFileSync(path.join(__dirname, '../modules/readerDistiller.js'), 'utf8');
        assert(distillerSource.includes('translate-reader-btn'), 'readerDistiller.js must render .translate-reader-btn');
        assert(distillerSource.includes('reader-toast'), 'readerDistiller.js must include .reader-toast');
        assert.doesNotThrow(() => new vm.Script(distillerSource), 'readerDistiller.js must compile cleanly');

        const preloadSource = fs.readFileSync(path.join(__dirname, '../webview-preload.js'), 'utf8');
        assert(preloadSource.includes('translate-reader-btn'), 'webview-preload.js must detect .translate-reader-btn');
        assert(preloadSource.includes("'reader-translate-request'"), 'webview-preload.js must dispatch reader-translate-request');
        assert(preloadSource.includes('e.isTrusted'), 'webview-preload.js must gate reader clicks on e.isTrusted');

        console.log('✓ readerDistiller.js and webview-preload.js contracts verified');
    }

    // 2. Functional verification of handleReaderTranslateRequest
    {
        let currentTitle = 'Original Title';
        let currentParagraphs = ['First paragraph.', 'Second paragraph.', 'Third paragraph.'];
        let currentBtnText = '🌐 Translate';
        let lastToast = '';
        let translateCalls = 0;
        let enabledState = false;

        global.document = {
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => []
        };
        global.window = {
            miseAPI: {
                getTranslationConfig: async () => ({ enabled: enabledState, targetLanguage: 'en' }),
                translateText: async (items) => {
                    translateCalls += 1;
                    return {
                        ok: true,
                        translatedTexts: items.map((s) => `[TR] ${s}`),
                        detectedSourceLanguage: 'de',
                        targetLanguage: 'en',
                        provider: 'libretranslate'
                    };
                }
            }
        };

        const { handleReaderTranslateRequest } = await import('../modules/webview/tabLifecycle.js');

        const mockWebview = {
            __miseReaderActive: true,
            executeJavaScript: async (script) => {
                if (script.includes('var blocks = []')) {
                    return { title: currentTitle, blocks: [...currentParagraphs] };
                }
                if (script.includes('toast.textContent =')) {
                    const match = script.match(/toast\.textContent = (".*?");/);
                    if (match) lastToast = JSON.parse(match[1]);
                    return true;
                }
                if (script.includes('titleEl.textContent =')) {
                    const titleCheck = script.match(/if \(titleEl && (true|false)\)/);
                    const titleVal = script.match(/titleEl\.textContent = (".*?");/);
                    const blocksVal = script.match(/var blocksData = (\[.*?\]|null);/);
                    const btnVal = script.match(/btn\.textContent = (".*?");/);
                    if (titleCheck && titleCheck[1] === 'true' && titleVal) {
                        currentTitle = JSON.parse(titleVal[1]);
                    }
                    if (blocksVal) {
                        const parsed = JSON.parse(blocksVal[1]);
                        if (Array.isArray(parsed)) {
                            assert.strictEqual(parsed.length, 3, 'Paragraph count must remain preserved');
                            currentParagraphs = parsed;
                        }
                    }
                    if (btnVal) currentBtnText = JSON.parse(btnVal[1]);
                    return true;
                }
                return null;
            }
        };

        // Case A: Disabled in Preferences -> toast shown, 0 translation calls
        enabledState = false;
        await handleReaderTranslateRequest(mockWebview);
        assert.strictEqual(translateCalls, 0, 'Must not call translateText when disabled');
        assert.strictEqual(lastToast, 'Translation is disabled in Preferences.');

        // Case B: Enabled -> translates title + 3 paragraphs, updates button to Original
        enabledState = true;
        await handleReaderTranslateRequest(mockWebview);
        assert.strictEqual(translateCalls, 1, 'Must call translateText once on initial translation');
        assert.strictEqual(currentTitle, '[TR] Original Title');
        assert.deepStrictEqual(currentParagraphs, ['[TR] First paragraph.', '[TR] Second paragraph.', '[TR] Third paragraph.']);
        assert.strictEqual(currentBtnText, '✓ Original');

        // Case C: Toggle back to Original -> restores text from memory with 0 extra network calls
        await handleReaderTranslateRequest(mockWebview);
        assert.strictEqual(translateCalls, 1, 'Toggling back to Original must make zero network calls');
        assert.strictEqual(currentTitle, 'Original Title');
        assert.deepStrictEqual(currentParagraphs, ['First paragraph.', 'Second paragraph.', 'Third paragraph.']);
        assert.strictEqual(currentBtnText, '🌐 Translate');

        // Case D: Toggle back to Translated -> restores cached translation with 0 extra network calls
        await handleReaderTranslateRequest(mockWebview);
        assert.strictEqual(translateCalls, 1, 'Re-applying cached translation must make zero network calls');
        assert.strictEqual(currentTitle, '[TR] Original Title');
        assert.strictEqual(currentBtnText, '✓ Original');

        console.log('✓ Reader View disabled guard, paragraph preservation, and in-memory toggle verified');
    }

    console.log('All Reader View translation regression tests passed successfully!');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
