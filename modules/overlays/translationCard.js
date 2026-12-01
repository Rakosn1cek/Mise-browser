// modules/overlays/translationCard.js
// Selection-anchored Tokyo Night popover card for selection translation results

import { state } from '../state.js';
import { focusActiveWebview, showNotificationToast } from '../utils.js';
import { setTargetUrl } from '../statusBar.js';
import { ensureOverlayMounted } from '../templateLoader.js';
import { appendSelectionToNotes } from './notes.js';
import { computeTranslationCardPosition, resolveSelectionAnchor, positionTranslationCard } from './translationPosition.js';

export { computeTranslationCardPosition };

let currentTranslation = '';
let currentMeta = { url: '', title: '' };
let outsideClickListener = null;
let keydownListener = null;
let copyFeedbackTimer = null;

/** Checks whether the selection translation card is currently visible. */
export function isTranslationCardActive() {
    if (typeof document === 'undefined') return false;
    const el = document.getElementById('TranslationCardOverlay');
    return !!(el && el.style.display !== 'none');
}

/** Dismisses the selection translation card and restores focus to the active webview. */
export function closeTranslationCard() {
    const overlay = document.getElementById('TranslationCardOverlay');
    if (overlay) overlay.style.display = 'none';
    state.translationCardActive = false;
    if (outsideClickListener && typeof document !== 'undefined') {
        document.removeEventListener('mousedown', outsideClickListener, true);
        outsideClickListener = null;
    }
    if (keydownListener && typeof window !== 'undefined') {
        window.removeEventListener('keydown', keydownListener, true);
        keydownListener = null;
    }
    if (copyFeedbackTimer) { clearTimeout(copyFeedbackTimer); copyFeedbackTimer = null; }
    const copyLabel = document.getElementById('TranslationCardCopyLabel');
    if (copyLabel) copyLabel.textContent = 'Copy';
    currentTranslation = '';
    focusActiveWebview();
}

function bindTranslationCardListeners() {
    document.getElementById('TranslationCardCloseBtn')?.addEventListener('click', closeTranslationCard);
    document.getElementById('TranslationCardCopyBtn')?.addEventListener('click', () => {
        if (!currentTranslation) return;
        navigator.clipboard?.writeText?.(currentTranslation).catch(() => {});
        const label = document.getElementById('TranslationCardCopyLabel');
        if (label) {
            label.textContent = 'Copied!';
            if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
            copyFeedbackTimer = setTimeout(() => {
                const target = document.getElementById('TranslationCardCopyLabel');
                if (target) target.textContent = 'Copy';
                copyFeedbackTimer = null;
            }, 1800);
        }
        if (typeof showNotificationToast === 'function') showNotificationToast('Translation copied to clipboard', 'fa-language');
    });
    document.getElementById('TranslationCardSaveNotesBtn')?.addEventListener('click', async () => {
        if (!currentTranslation) return;
        const noteTitle = currentMeta.title ? `Translation: ${currentMeta.title}` : 'Translation';
        const payload = { text: currentTranslation, title: noteTitle, url: currentMeta.url || '' };
        closeTranslationCard();
        await appendSelectionToNotes(payload);
    });
}

function attachDismissListeners(overlay) {
    if (!outsideClickListener && typeof document !== 'undefined') {
        outsideClickListener = (e) => {
            if (!overlay || overlay.style.display === 'none') return;
            if (!overlay.contains(e.target)) closeTranslationCard();
        };
        document.addEventListener('mousedown', outsideClickListener, true);
    }
    if (!keydownListener && typeof window !== 'undefined') {
        keydownListener = (e) => {
            if (e.key === 'Escape' && isTranslationCardActive()) { e.preventDefault(); e.stopPropagation(); closeTranslationCard(); }
        };
        window.addEventListener('keydown', keydownListener, true);
    }
}

/** Opens the selection-anchored translation card and translates the highlighted snippet. */
export async function openSelectionTranslation(payload) {
    const rawText = payload && typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!rawText || !window.miseAPI || typeof window.miseAPI.translateText !== 'function') return;

    const overlay = await ensureOverlayMounted('TranslationCardOverlay', 'translation-card', 'body', bindTranslationCardListeners);
    if (!overlay) return;

    const { anchor, bounds } = await resolveSelectionAnchor(payload);
    currentTranslation = '';
    currentMeta = { url: payload.url || '', title: payload.title || '' };

    const statusEl = document.getElementById('TranslationCardStatus');
    const textEl = document.getElementById('TranslationCardText');
    const errorEl = document.getElementById('TranslationCardError');
    const langPill = document.getElementById('TranslationCardLangPill');
    const providerPill = document.getElementById('TranslationCardProvider');
    const copyBtn = document.getElementById('TranslationCardCopyBtn');
    const notesBtn = document.getElementById('TranslationCardSaveNotesBtn');

    if (statusEl) { statusEl.textContent = 'Translating...'; statusEl.style.display = 'block'; }
    if (textEl) textEl.textContent = '';
    if (errorEl) { errorEl.textContent = ''; errorEl.style.display = 'none'; }
    if (langPill) langPill.textContent = 'AUTO -> ...';
    if (providerPill) providerPill.textContent = '';
    if (copyBtn) copyBtn.disabled = true;
    if (notesBtn) notesBtn.disabled = true;

    overlay.style.display = 'flex';
    state.translationCardActive = true;
    positionTranslationCard(overlay, anchor, bounds);
    attachDismissListeners(overlay);

    const res = await window.miseAPI.translateText(rawText);
    if (!isTranslationCardActive()) return;
    if (res && res.disabled) {
        closeTranslationCard();
        if (typeof showNotificationToast === 'function') showNotificationToast('Translation is disabled in Preferences.', 'fa-language');
        setTargetUrl('Translation is disabled in Preferences.', 3000);
        return;
    }

    if (statusEl) statusEl.style.display = 'none';
    if (res && res.ok && typeof res.translatedText === 'string') {
        currentTranslation = res.translatedText;
        if (textEl) textEl.textContent = res.translatedText;
        const src = (res.detectedSourceLanguage || 'auto').toUpperCase();
        const tgt = (res.targetLanguage || 'en').toUpperCase();
        if (langPill) langPill.textContent = `${src} -> ${tgt}`;
        const providerLabels = { google_scrubbed: 'Google (Scrubbed)', mozhi: 'Mozhi', lingva: 'Lingva', custom: 'Custom' };
        if (providerPill) providerPill.textContent = providerLabels[res.provider] || 'LibreTranslate';
        if (copyBtn) copyBtn.disabled = false;
        if (notesBtn) notesBtn.disabled = false;
    } else if (errorEl) {
        errorEl.textContent = (res && res.error) ? res.error : 'Translation failed.';
        errorEl.style.display = 'block';
    }
    positionTranslationCard(overlay, anchor, bounds);
}
