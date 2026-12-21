// modules/tui/recipeRegistry.js
// Hostname matcher and registry for Tier 2 site-specific TUI recipes

import { redditRecipe } from './recipes/reddit.js';
import { xRecipe } from './recipes/x.js';
import { whatsappRecipe } from './recipes/whatsapp.js';

export const BUILT_IN_TUI_RECIPES = [
    redditRecipe,
    xRecipe,
    whatsappRecipe
];

export function matchHostnamePattern(hostname, pattern) {
    if (!hostname || !pattern || typeof hostname !== 'string' || typeof pattern !== 'string') {
        return false;
    }
    const cleanHost = hostname.trim().toLowerCase().replace(/\.$/, '');
    const cleanPattern = pattern.trim().toLowerCase().replace(/\.$/, '');
    if (!cleanHost || !cleanPattern) return false;

    if (cleanPattern.startsWith('*.')) {
        const suffix = cleanPattern.slice(2);
        return cleanHost === suffix || cleanHost.endsWith(`.${suffix}`);
    }
    return cleanHost === cleanPattern;
}

export function getMatchingTuiRecipe(urlString) {
    if (!urlString || typeof urlString !== 'string') return null;
    let parsed;
    try {
        parsed = new URL(urlString);
    } catch (_) {
        return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
    }

    const host = parsed.hostname;
    for (const recipe of BUILT_IN_TUI_RECIPES) {
        if (!Array.isArray(recipe.matches)) continue;
        if (recipe.matches.some((pattern) => matchHostnamePattern(host, pattern))) {
            return recipe;
        }
    }
    return null;
}
