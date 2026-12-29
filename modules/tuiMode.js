// modules/tuiMode.js
// Two-tier Interactive TUI Mode orchestrator for Mise Browser

import { state, scheduleSessionSave } from './state.js';
import { getActiveWebview } from './utils.js';
import { isSplitActive, getSplitState } from './splitView.js';
import { setTargetUrl } from './statusBar.js';
import { isWebviewDarkReaderActive, setWebviewDarkReader } from './darkReader.js';
import { buildUniversalTuiCSS } from './tui/universalStyle.js';
import { buildTuiMediaGuardScript, buildTuiCleanupScript } from './tui/mediaGuard.js';
import { getMatchingTuiRecipe } from './tui/recipeRegistry.js';

function isLightInterfaceActive() {
    if (typeof document === 'undefined') return false;
    const container = document.getElementById('webview-container');
    if (container?.classList?.contains('theme-light')) return true;
    if (container?.classList?.contains('theme-dark')) return false;
    return Boolean(document.body?.classList?.contains('light-mode'));
}

async function removeTuiInsertedCss(wv) {
    if (!wv) return;
    const keys = Array.isArray(wv.__miseTuiCssKeys) ? wv.__miseTuiCssKeys.splice(0) : [];
    if (typeof wv.removeInsertedCSS !== 'function') return;
    for (const key of keys) {
        if (key) {
            try { await wv.removeInsertedCSS(key); } catch (_) {}
        }
    }
}

export function isWebviewTuiModeActive(wv) {
    return Boolean(wv && wv.__miseTuiModeEnabled);
}

export function getWebviewTuiRecipeName(wv) {
    return (wv && wv.__miseTuiRecipeName) ? wv.__miseTuiRecipeName : null;
}

export function updateTuiStatusBadgeUI(wv) {
    if (typeof document === 'undefined') return;
    const badge = document.getElementById('StatusBarTui');
    if (!badge) return;

    if (!isWebviewTuiModeActive(wv)) {
        badge.style.display = 'none';
        badge.classList.remove('active');
        return;
    }

    const recipeName = getWebviewTuiRecipeName(wv);
    const labelEl = badge.querySelector('.status-badge-text');
    if (labelEl) {
        labelEl.textContent = recipeName ? `TUI: ${recipeName}` : 'TUI';
    }
    badge.title = recipeName
        ? `TUI Mode Active (${recipeName} recipe) - Click, F8, or q to exit`
        : 'TUI Mode Active (Universal) - Click, F8, or q to exit';
    badge.classList.add('active');
    badge.style.display = 'inline-flex';
}

export async function setWebviewTuiMode(wv, enable) {
    if (!wv) return false;
    const willEnable = Boolean(enable);
    const opEpoch = (wv.__miseTuiOpEpoch = (wv.__miseTuiOpEpoch || 0) + 1);
    if (!Array.isArray(wv.__miseTuiCssKeys)) wv.__miseTuiCssKeys = [];

    if (willEnable) {
        // Suspend Dark Reader whilst TUI Mode is active to prevent double inversion
        if (isWebviewDarkReaderActive(wv)) {
            wv.__miseDarkReaderSuspendedByTui = true;
            await setWebviewDarkReader(wv, false);
        }

        // Close Reader View if active so the two modes never overlap
        if (wv.__miseReaderActive && typeof wv.executeJavaScript === 'function') {
            await wv.executeJavaScript(
                `var o = document.getElementById('mise-reader-overlay'); if (o) { o.remove(); window.dispatchEvent(new CustomEvent('mise-reader-closed')); }`,
                false
            ).catch(() => {});
            wv.__miseReaderActive = false;
        }

        if (wv.__miseTuiOpEpoch !== opEpoch) return false;

        wv.__miseTuiModeEnabled = true;
        const currentUrl = typeof wv.getURL === 'function' ? (wv.getURL() || '') : '';
        const recipe = getMatchingTuiRecipe(currentUrl);
        wv.__miseTuiRecipeName = recipe ? recipe.name : null;

        await removeTuiInsertedCss(wv);
        if (wv.__miseTuiOpEpoch !== opEpoch || !wv.__miseTuiModeEnabled) return false;

        const isLight = isLightInterfaceActive();
        if (typeof wv.insertCSS === 'function') {
            try {
                const universalKey = await wv.insertCSS(buildUniversalTuiCSS(isLight));
                if (universalKey) wv.__miseTuiCssKeys.push(universalKey);
                if (wv.__miseTuiOpEpoch !== opEpoch || !wv.__miseTuiModeEnabled) {
                    await removeTuiInsertedCss(wv);
                    return false;
                }
                if (recipe && typeof recipe.css === 'function') {
                    const recipeKey = await wv.insertCSS(recipe.css(isLight));
                    if (recipeKey) wv.__miseTuiCssKeys.push(recipeKey);
                    if (wv.__miseTuiOpEpoch !== opEpoch || !wv.__miseTuiModeEnabled) {
                        await removeTuiInsertedCss(wv);
                        return false;
                    }
                }
            } catch (err) {
                console.error('Failed to apply TUI Mode CSS:', err);
            }
        }

        if (wv.__miseTuiOpEpoch !== opEpoch || !wv.__miseTuiModeEnabled) return false;

        if (typeof wv.executeJavaScript === 'function') {
            const guardScript = buildTuiMediaGuardScript({
                mediaSelectors: recipe?.mediaSelectors || [],
                itemSelector: recipe?.itemSelector || '',
                searchSelector: recipe?.searchSelector || '',
                isLightMode: isLight
            });
            await wv.executeJavaScript(guardScript, false).catch(() => {});
        }
        return true;
    }

    wv.__miseTuiModeEnabled = false;
    wv.__miseTuiRecipeName = null;
    await removeTuiInsertedCss(wv);

    if (typeof wv.executeJavaScript === 'function') {
        await wv.executeJavaScript(buildTuiCleanupScript(), false).catch(() => {});
    }

    if (wv.__miseDarkReaderSuspendedByTui) {
        wv.__miseDarkReaderSuspendedByTui = false;
        await setWebviewDarkReader(wv, true);
    }
    return false;
}

export async function reapplyWebviewTuiMode(wv) {
    if (!wv || !wv.__miseTuiModeEnabled) return;
    await setWebviewTuiMode(wv, true);
}

export async function toggleTuiModeOnActiveTab() {
    const currentWS = state.sessionState.current_workspace;
    const activeWv = getActiveWebview();
    if (!activeWv) return;

    const willEnable = !isWebviewTuiModeActive(activeWv);
    await setWebviewTuiMode(activeWv, willEnable);

    const activeListItem = document.querySelector('#TabList li.selected');
    const currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : -1;
    if (currentIdx >= 0) {
        if (!state.tabTuiStates) state.tabTuiStates = {};
        if (!state.tabTuiStates[currentWS]) state.tabTuiStates[currentWS] = [];
        state.tabTuiStates[currentWS][currentIdx] = willEnable;
    }

    if (isSplitActive(currentWS)) {
        const split = getSplitState(currentWS);
        const views = state.activeViewsCache[currentWS] || [];
        const otherIdx = (split.activePane === 'primary') ? split.secondaryIdx : split.primaryIdx;
        const otherWv = views[otherIdx];
        if (otherWv) {
            await setWebviewTuiMode(otherWv, willEnable);
            if (otherIdx >= 0) {
                if (!state.tabTuiStates) state.tabTuiStates = {};
                if (!state.tabTuiStates[currentWS]) state.tabTuiStates[currentWS] = [];
                state.tabTuiStates[currentWS][otherIdx] = willEnable;
            }
        }
    }

    state.sessionState.tab_tui_mode = state.tabTuiStates;
    scheduleSessionSave();

    updateTuiStatusBadgeUI(activeWv);
    const recipeName = getWebviewTuiRecipeName(activeWv);
    if (willEnable) {
        setTargetUrl(recipeName ? `TUI Mode: On (${recipeName})` : 'TUI Mode: On', 1800);
    } else {
        setTargetUrl('TUI Mode: Off', 1500);
    }
}
