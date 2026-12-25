// modules/seasonal.js
// Date-based seasonal visual resolver and DOM attribute controller

export const SEASON_WINDOWS = [
    // Month is 1-indexed (1 = Jan, 12 = Dec); supports year wrap when start > end
    { id: 'christmas', startMonth: 12, startDay: 1, endMonth: 1, endDay: 6 }
];

export const VALID_SEASONAL_SETTINGS = new Set(['auto', 'christmas', 'off']);

export function isDateInWindow(now, win) {
    const date = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
    const cur = (date.getMonth() + 1) * 100 + date.getDate();
    const start = win.startMonth * 100 + win.startDay;
    const end = win.endMonth * 100 + win.endDay;

    if (start <= end) {
        return cur >= start && cur <= end;
    }
    return cur >= start || cur <= end;
}

export function resolveSeason(setting = 'auto', now = new Date()) {
    const normalised = VALID_SEASONAL_SETTINGS.has(setting) ? setting : 'auto';
    if (normalised === 'off') return null;

    if (normalised === 'auto') {
        const match = SEASON_WINDOWS.find((win) => isDateInWindow(now, win));
        return match ? match.id : null;
    }

    return normalised;
}

export function applySeasonalTheme(setting = 'auto', now = new Date()) {
    const season = resolveSeason(setting, now);
    if (typeof document !== 'undefined' && document.body && document.body.dataset) {
        if (season) {
            document.body.dataset.season = season;
        } else {
            delete document.body.dataset.season;
        }
    }
    return season;
}

export async function setSeasonalTheme(setting = 'auto', { persist = true, now = new Date() } = {}) {
    const normalised = VALID_SEASONAL_SETTINGS.has(setting) ? setting : 'auto';
    const season = applySeasonalTheme(normalised, now);

    if (persist && typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        await window.miseAPI.updateBrowserSettings({ seasonal_theme: normalised });
    }

    return season;
}
