// modules/overlays/sentinelOnboarding.js
// Lazy-mounted 3-tier Mise Sentinel protection selector for first-run trials and on-demand configuration

import { state } from '../state.js';
import { focusActiveWebview } from '../utils.js';
import { ensureOverlayMounted } from '../templateLoader.js';
import { syncSentinelStatusBadge, setTargetUrl } from '../statusBar.js';

export const SENTINEL_PROTECTION_TIERS = Object.freeze({
    minimal: Object.freeze({
        label: 'Minimal / Off',
        patch: Object.freeze({
            sentinel_enabled: false,
            sentinel_onboarding_seen: true
        })
    }),
    balanced: Object.freeze({
        label: 'Balanced Guard',
        patch: Object.freeze({
            sentinel_enabled: true,
            sentinel_social_guard: true,
            sentinel_auto_quarantine: false,
            sentinel_preclick_preview: false,
            sentinel_onboarding_seen: true
        })
    }),
    full: Object.freeze({
        label: 'Full Sentinel',
        patch: Object.freeze({
            sentinel_enabled: true,
            sentinel_social_guard: true,
            sentinel_auto_quarantine: true,
            sentinel_preclick_preview: true,
            sentinel_onboarding_seen: true
        })
    })
});

let listenersBound = false;

export async function closeSentinelOnboarding({ markSeen = false } = {}) {
    const overlay = document.getElementById('SentinelOnboardingOverlay');
    if (overlay) {
        overlay.style.display = 'none';
    }
    if (markSeen && typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        try {
            await window.miseAPI.updateBrowserSettings({ sentinel_onboarding_seen: true });
        } catch {
            // Ignore persistence failures during close
        }
    }
    focusActiveWebview();
}

export async function applyProtectionTier(tierId) {
    if (!Object.prototype.hasOwnProperty.call(SENTINEL_PROTECTION_TIERS, tierId)) {
        return false;
    }
    const tier = SENTINEL_PROTECTION_TIERS[tierId];
    const patch = { ...tier.patch };

    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        await window.miseAPI.updateBrowserSettings(patch);
    }

    state.sentinelEnabled = patch.sentinel_enabled === true;
    if (Object.hasOwn(patch, 'sentinel_social_guard')) {
        state.sentinelSocialGuard = patch.sentinel_social_guard === true;
    } else if (!state.sentinelEnabled) {
        state.sentinelSocialGuard = false;
    }
    if (Object.hasOwn(patch, 'sentinel_preclick_preview')) {
        state.sentinelPreclickPreview = patch.sentinel_preclick_preview === true;
    } else if (!state.sentinelEnabled) {
        state.sentinelPreclickPreview = false;
    }

    await syncSentinelStatusBadge();
    setTargetUrl(`Mise Sentinel set to: ${tier.label}`, 3000);
    await closeSentinelOnboarding({ markSeen: false });
    return true;
}

function bindOnboardingListeners(overlay) {
    if (listenersBound || !overlay) return;
    listenersBound = true;

    const closeBtn = overlay.querySelector('#SentinelOnboardingCloseBtn');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            closeSentinelOnboarding({ markSeen: true });
        });
    }

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            closeSentinelOnboarding({ markSeen: true });
        }
    });

    overlay.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeSentinelOnboarding({ markSeen: true });
        }
    });

    const cards = overlay.querySelectorAll('.sentinel-tier-card[data-tier]');
    for (let i = 0; i < cards.length; i += 1) {
        const card = cards[i];
        card.addEventListener('click', () => {
            const tierId = card.getAttribute('data-tier') || '';
            applyProtectionTier(tierId);
        });
    }
}

export async function openSentinelOnboarding() {
    const overlay = await ensureOverlayMounted('SentinelOnboardingOverlay', 'sentinel-onboarding', '#webview-container');
    if (!overlay) return null;
    bindOnboardingListeners(overlay);
    overlay.style.display = 'flex';
    const recommended = overlay.querySelector('.sentinel-tier-card[data-tier="balanced"]');
    if (recommended && typeof recommended.focus === 'function') {
        recommended.focus();
    }
    return overlay;
}

export function maybePromptSentinelOnboarding(initialCfg = {}) {
    if (!initialCfg || initialCfg.sentinel_onboarding_seen === true) {
        return false;
    }
    const platform = (typeof navigator !== 'undefined' && typeof navigator.platform === 'string')
        ? navigator.platform
        : '';
    if (!/Mac|Win/i.test(platform)) {
        return false;
    }
    setTimeout(() => {
        openSentinelOnboarding().catch(() => {});
    }, 350);
    return true;
}
