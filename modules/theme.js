// modules/theme.js
// Custom visual palette and opacity controller for Mise Browser

import { openColorPickerPopover, closeColorPickerPopover, syncColorPickerPopover } from './colorPickerPopover.js';

export const DEFAULT_THEME_COLORS = {
    dark: {
        accent: '#7aa2f7',
        bg_main: '#1a1b26',
        bg_sidebar: '#16161e',
        bg_overlay: '#16161e',
        text: '#c0caf5',
        sidebar_opacity: 100,
        overlay_opacity: 100,
        sidebar_blur: true,
        overlay_blur: true
    },
    light: {
        accent: '#6d3b09',
        bg_main: '#e5e5e5',
        bg_sidebar: '#d4d4d4',
        bg_overlay: '#d4d4d4',
        text: '#1a1a1a',
        sidebar_opacity: 100,
        overlay_opacity: 100,
        sidebar_blur: true,
        overlay_blur: true
    }
};

export const ACCENT_PRESETS = {
    dark: [
        { name: 'Tokyo Blue', color: '#7aa2f7' },
        { name: 'Chalk White', color: '#e0e2ea' },
        { name: 'Ash Grey', color: '#d5d6db' },
        { name: 'Emerald Green', color: '#9ece6a' },
        { name: 'Amber Gold', color: '#e0af68' },
        { name: 'Roasted Mocha', color: '#c48b71' },
        { name: 'Warm Terracotta', color: '#e07a5f' },
        { name: 'Coral Rose', color: '#f7768e' },
        { name: 'Amethyst Purple', color: '#bb9af7' },
        { name: 'Marine Cyan', color: '#7dcfff' },
        { name: 'Electric Teal', color: '#2ac3de' },
        { name: 'Tangerine Orange', color: '#ff9e64' }
    ],
    light: [
        { name: 'Amber Chestnut', color: '#6d3b09' },
        { name: 'Obsidian Black', color: '#18181b' },
        { name: 'Tokyo Charcoal', color: '#1f2335' },
        { name: 'Warm Chestnut', color: '#7b3f28' },
        { name: 'Espresso Brown', color: '#5c3d2e' },
        { name: 'Terracotta Rust', color: '#a64b2a' },
        { name: 'Warm Bronze', color: '#854d0e' },
        { name: 'Forest Green', color: '#2d6a4f' },
        { name: 'Wine Burgundy', color: '#801a2a' },
        { name: 'Royal Sapphire', color: '#1e3a8a' },
        { name: 'Deep Amethyst', color: '#581c87' },
        { name: 'Slate Teal', color: '#134e4a' }
    ]
};

let cachedThemeConfig = null;
let saveDebounceTimer = null;
let pendingThemeMutators = [];

function getCurrentThemeMode() {
    return document.body.classList.contains('light-mode') ? 'light' : 'dark';
}

export function parseColorToHex(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const clean = raw.trim();
    const hex6 = clean.match(/^#?([0-9a-fA-F]{6})$/);
    if (hex6) return `#${hex6[1].toLowerCase()}`;

    const hex3 = clean.match(/^#?([0-9a-fA-F]{3})$/);
    if (hex3) {
        const [r, g, b] = hex3[1].toLowerCase().split('');
        return `#${r}${r}${g}${g}${b}${b}`;
    }

    const rgb = clean.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i);
    if (rgb) {
        const toHex = (n) => Math.max(0, Math.min(255, Number.parseInt(n, 10))).toString(16).padStart(2, '0');
        return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
    }

    return null;
}

function normalizeHexColor(val, fallback) {
    if (!val || typeof val !== 'string') return fallback;
    const clean = val.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean.toLowerCase();
    return fallback;
}

export function getActiveThemeColors(cfg, modeOverride = null) {
    const mode = modeOverride || getCurrentThemeMode();
    const defaults = DEFAULT_THEME_COLORS[mode];
    const userTheme = cfg?.theme_colors?.[mode] || {};

    const rawSidebarOpacity = Number.parseInt(userTheme.sidebar_opacity ?? defaults.sidebar_opacity, 10);
    const rawOverlayOpacity = Number.parseInt(userTheme.overlay_opacity ?? defaults.overlay_opacity, 10);

    return {
        accent: normalizeHexColor(userTheme.accent, defaults.accent),
        bg_main: normalizeHexColor(userTheme.bg_main, defaults.bg_main),
        bg_sidebar: normalizeHexColor(userTheme.bg_sidebar, defaults.bg_sidebar),
        bg_overlay: normalizeHexColor(userTheme.bg_overlay, defaults.bg_overlay),
        text: normalizeHexColor(userTheme.text, defaults.text),
        sidebar_opacity: Math.max(5, Math.min(100, Number.isFinite(rawSidebarOpacity) ? rawSidebarOpacity : defaults.sidebar_opacity)),
        overlay_opacity: Math.max(5, Math.min(100, Number.isFinite(rawOverlayOpacity) ? rawOverlayOpacity : defaults.overlay_opacity)),
        sidebar_blur: typeof userTheme.sidebar_blur === 'boolean' ? userTheme.sidebar_blur : defaults.sidebar_blur,
        overlay_blur: typeof userTheme.overlay_blur === 'boolean' ? userTheme.overlay_blur : defaults.overlay_blur
    };
}

function setVisualProperty(prop, value) {
    document.documentElement.style.setProperty(prop, value);
    if (document.body) {
        document.body.style.setProperty(prop, value);
    }
}

function updateOverlayTranslucencyClass(opacity, blurEnabled = true) {
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
        document.body.classList.toggle('overlay-translucent', Boolean(blurEnabled) && Number(opacity) < 100);
    }
}

function updateSidebarTranslucencyClass(opacity, blurEnabled = true) {
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
        document.body.classList.toggle('sidebar-translucent', Boolean(blurEnabled) && Number(opacity) < 100);
    }
}

function updateSidebarAlphaClass(opacity) {
    const isAlpha = Number(opacity) < 100;
    if (typeof document !== 'undefined') {
        document.documentElement?.classList?.toggle?.('sidebar-alpha', isAlpha);
        document.body?.classList?.toggle?.('sidebar-alpha', isAlpha);
    }
}

function updateGpuCompositingClass(disableGpu) {
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
        document.body.classList.toggle('no-gpu', Boolean(disableGpu));
    }
}

export function renderAccentSwatches(modeOverride = null, activeAccentOverride = null) {
    const swatchesContainer = document.getElementById('accent-preset-swatches');
    if (!swatchesContainer) return;

    const mode = modeOverride || getCurrentThemeMode();
    const presets = ACCENT_PRESETS[mode] || ACCENT_PRESETS.dark;
    const currentAccent = (activeAccentOverride || getActiveThemeColors(cachedThemeConfig, mode).accent || '').toLowerCase();

    swatchesContainer.innerHTML = presets.map((preset) => {
        const isActive = preset.color.toLowerCase() === currentAccent;
        return `<button type="button" class="swatch-btn${isActive ? ' active' : ''}" data-color="${preset.color}" style="background:${preset.color}" title="${preset.name}"></button>`;
    }).join('');
}

export function applyThemeVisuals(cfg = null, modeOverride = null) {
    if (cfg) cachedThemeConfig = cfg;
    const mode = modeOverride || getCurrentThemeMode();
    const colors = getActiveThemeColors(cfg || cachedThemeConfig, mode);

    setVisualProperty('--accent', colors.accent);
    setVisualProperty('--bg-main', colors.bg_main);
    setVisualProperty('--bg-sidebar', colors.bg_sidebar);
    setVisualProperty('--bg-overlay', colors.bg_overlay);
    setVisualProperty('--text', colors.text);
    setVisualProperty('--sidebar-opacity', `${colors.sidebar_opacity}%`);
    setVisualProperty('--overlay-opacity', `${colors.overlay_opacity}%`);
    updateSidebarTranslucencyClass(colors.sidebar_opacity, colors.sidebar_blur);
    updateSidebarAlphaClass(colors.sidebar_opacity);
    updateOverlayTranslucencyClass(colors.overlay_opacity, colors.overlay_blur);
    updateGpuCompositingClass(Boolean((cfg || cachedThemeConfig)?.disable_gpu));

    renderAccentSwatches(mode, colors.accent);
    highlightActiveSwatch(colors.accent);
}

function highlightActiveSwatch(activeAccent) {
    const swatches = document.querySelectorAll('#accent-preset-swatches .swatch-btn');
    swatches.forEach(btn => {
        const swatchColor = btn.getAttribute('data-color')?.toLowerCase();
        if (swatchColor && swatchColor === activeAccent.toLowerCase()) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
}

function persistThemeConfig(mutator) {
    if (!window.miseAPI || typeof window.miseAPI.getBrowserSettings !== 'function') return;

    pendingThemeMutators.push(mutator);
    if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(async () => {
        saveDebounceTimer = null;
        const mutators = pendingThemeMutators.splice(0);
        try {
            const cfg = (await window.miseAPI.getBrowserSettings()) || {};
            if (!cfg.theme_colors) {
                cfg.theme_colors = {
                    dark: { ...DEFAULT_THEME_COLORS.dark },
                    light: { ...DEFAULT_THEME_COLORS.light }
                };
            }
            const mode = getCurrentThemeMode();
            if (!cfg.theme_colors[mode]) {
                cfg.theme_colors[mode] = { ...DEFAULT_THEME_COLORS[mode] };
            }

            for (const fn of mutators) {
                fn(cfg.theme_colors[mode], mode, cfg);
            }
            cachedThemeConfig = cfg;
            await window.miseAPI.updateBrowserSettings(cfg);
        } catch (err) {
            console.error('Failed to persist custom visuals:', err);
        }
    }, 200);
}

export function syncVisualSettingsInputs(cfg = null) {
    if (cfg) cachedThemeConfig = cfg;
    const mode = getCurrentThemeMode();
    const colors = getActiveThemeColors(cfg || cachedThemeConfig, mode);

    renderAccentSwatches(mode, colors.accent);

    const accentPicker = document.getElementById('setting-accent-color-picker');
    const accentText = document.getElementById('setting-accent-color-text');
    if (accentPicker) accentPicker.value = colors.accent;
    if (accentText) accentText.value = colors.accent.toUpperCase();

    const bgSidebarPicker = document.getElementById('setting-bg-sidebar-picker');
    const bgSidebarText = document.getElementById('setting-bg-sidebar-text');
    if (bgSidebarPicker) bgSidebarPicker.value = colors.bg_sidebar;
    if (bgSidebarText) bgSidebarText.value = colors.bg_sidebar.toUpperCase();

    const bgOverlayPicker = document.getElementById('setting-bg-overlay-picker');
    const bgOverlayText = document.getElementById('setting-bg-overlay-text');
    if (bgOverlayPicker) bgOverlayPicker.value = colors.bg_overlay;
    if (bgOverlayText) bgOverlayText.value = colors.bg_overlay.toUpperCase();

    const bgMainPicker = document.getElementById('setting-bg-main-picker');
    const bgMainText = document.getElementById('setting-bg-main-text');
    if (bgMainPicker) bgMainPicker.value = colors.bg_main;
    if (bgMainText) bgMainText.value = colors.bg_main.toUpperCase();

    const textPicker = document.getElementById('setting-text-color-picker');
    const textText = document.getElementById('setting-text-color-text');
    if (textPicker) textPicker.value = colors.text;
    if (textText) textText.value = colors.text.toUpperCase();

    const sidebarSlider = document.getElementById('setting-sidebar-opacity-slider');
    const sidebarVal = document.getElementById('setting-sidebar-opacity-val');
    if (sidebarSlider) sidebarSlider.value = colors.sidebar_opacity;
    if (sidebarVal) sidebarVal.textContent = `${colors.sidebar_opacity}%`;

    const sidebarBlurToggle = document.getElementById('setting-sidebar-blur-toggle');
    if (sidebarBlurToggle) sidebarBlurToggle.checked = colors.sidebar_blur;

    const overlaySlider = document.getElementById('setting-overlay-opacity-slider');
    const overlayVal = document.getElementById('setting-overlay-opacity-val');
    if (overlaySlider) overlaySlider.value = colors.overlay_opacity;
    if (overlayVal) overlayVal.textContent = `${colors.overlay_opacity}%`;

    const overlayBlurToggle = document.getElementById('setting-overlay-blur-toggle');
    if (overlayBlurToggle) overlayBlurToggle.checked = colors.overlay_blur;

    highlightActiveSwatch(colors.accent);
}

export function setupVisualSettingsListeners() {
    function bindColorPair(pickerId, textId, cssVar, configKey) {
        const picker = document.getElementById(pickerId);
        const text = document.getElementById(textId);
        if (!picker || !text) return;
        if (picker.dataset && picker.dataset.colorPairBound === 'true') return;
        if (picker.dataset) picker.dataset.colorPairBound = 'true';

        let lastAppliedHex = parseColorToHex(picker.value) || parseColorToHex(text.value) || '';

        const applyHex = (hex, { syncPicker = true, syncText = true } = {}) => {
            if (!hex) return;
            const lower = hex.toLowerCase();
            if (syncPicker && picker.value !== lower) picker.value = lower;
            if (syncText && text.value !== lower.toUpperCase()) text.value = lower.toUpperCase();

            const currentProp = document.documentElement?.style?.getPropertyValue?.(cssVar)?.trim().toLowerCase() || '';
            if (lower === lastAppliedHex && currentProp === lower) return;

            lastAppliedHex = lower;
            setVisualProperty(cssVar, lower);
            if (configKey === 'accent') highlightActiveSwatch(lower);
            persistThemeConfig((modeConfig) => {
                modeConfig[configKey] = lower;
            });
        };

        const handlePickerUpdate = (e) => {
            const hex = parseColorToHex(e?.target?.value ?? picker.value);
            if (hex) applyHex(hex, { syncPicker: false, syncText: true });
        };

        const openPopover = (e) => {
            e.preventDefault?.();
            const currentHex = parseColorToHex(picker.value) || parseColorToHex(text.value) || '#16161e';
            openColorPickerPopover(picker, currentHex, (hex) => {
                applyHex(hex, { syncPicker: true, syncText: true });
            });
        };

        picker.addEventListener('click', openPopover);
        picker.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') openPopover(e);
        });
        picker.addEventListener('input', handlePickerUpdate);
        picker.addEventListener('change', handlePickerUpdate);
        picker.addEventListener('blur', handlePickerUpdate);

        text.addEventListener('input', (e) => {
            const hex = parseColorToHex(e?.target?.value ?? text.value);
            if (hex) {
                applyHex(hex, { syncPicker: true, syncText: false });
                syncColorPickerPopover(picker, hex);
            }
        });

        text.addEventListener('change', (e) => {
            const hex = parseColorToHex(e?.target?.value ?? text.value);
            if (hex) {
                applyHex(hex, { syncPicker: true, syncText: true });
                syncColorPickerPopover(picker, hex);
            }
        });

        text.addEventListener('blur', () => {
            const hex = parseColorToHex(text.value);
            if (hex) {
                applyHex(hex, { syncPicker: true, syncText: true });
            } else if (lastAppliedHex) {
                text.value = lastAppliedHex.toUpperCase();
            }
        });

        text.addEventListener('paste', (e) => {
            const pasted = e?.clipboardData?.getData?.('text');
            if (typeof pasted !== 'string' || pasted.length === 0) return;
            e.preventDefault?.();
            const hex = parseColorToHex(pasted);
            if (hex) {
                applyHex(hex, { syncPicker: true, syncText: true });
                syncColorPickerPopover(picker, hex);
            }
        });
    }

    bindColorPair('setting-accent-color-picker', 'setting-accent-color-text', '--accent', 'accent');
    bindColorPair('setting-bg-sidebar-picker', 'setting-bg-sidebar-text', '--bg-sidebar', 'bg_sidebar');
    bindColorPair('setting-bg-overlay-picker', 'setting-bg-overlay-text', '--bg-overlay', 'bg_overlay');
    bindColorPair('setting-bg-main-picker', 'setting-bg-main-text', '--bg-main', 'bg_main');
    bindColorPair('setting-text-color-picker', 'setting-text-color-text', '--text', 'text');

    const swatchesContainer = document.getElementById('accent-preset-swatches');
    if (swatchesContainer) {
        swatchesContainer.addEventListener('click', (e) => {
            const btn = e.target.closest('.swatch-btn');
            if (!btn) return;
            const chosen = btn.getAttribute('data-color');
            if (!chosen) return;

            const accentPicker = document.getElementById('setting-accent-color-picker');
            const accentText = document.getElementById('setting-accent-color-text');
            if (accentPicker) accentPicker.value = chosen;
            if (accentText) accentText.value = chosen.toUpperCase();

            setVisualProperty('--accent', chosen);
            highlightActiveSwatch(chosen);

            persistThemeConfig((modeConfig) => {
                modeConfig.accent = chosen.toLowerCase();
            });
        });
    }

    const sidebarSlider = document.getElementById('setting-sidebar-opacity-slider');
    const sidebarVal = document.getElementById('setting-sidebar-opacity-val');
    const sidebarBlurToggle = document.getElementById('setting-sidebar-blur-toggle');
    if (sidebarSlider) {
        sidebarSlider.addEventListener('input', (e) => {
            const val = parseInt(e.target.value, 10);
            if (sidebarVal) sidebarVal.textContent = `${val}%`;
            setVisualProperty('--sidebar-opacity', `${val}%`);
            updateSidebarTranslucencyClass(val, sidebarBlurToggle ? sidebarBlurToggle.checked : true);
            updateSidebarAlphaClass(val);
            persistThemeConfig((modeConfig) => {
                modeConfig.sidebar_opacity = val;
            });
        });
    }
    if (sidebarBlurToggle) {
        sidebarBlurToggle.addEventListener('change', (e) => {
            const enabled = Boolean(e.target.checked);
            const currentOpacity = parseInt(sidebarSlider?.value ?? '100', 10);
            updateSidebarTranslucencyClass(currentOpacity, enabled);
            persistThemeConfig((modeConfig) => {
                modeConfig.sidebar_blur = enabled;
            });
        });
    }

    const overlaySlider = document.getElementById('setting-overlay-opacity-slider');
    const overlayVal = document.getElementById('setting-overlay-opacity-val');
    const overlayBlurToggle = document.getElementById('setting-overlay-blur-toggle');
    if (overlaySlider) {
        overlaySlider.addEventListener('input', (e) => {
            const val = parseInt(e.target.value, 10);
            if (overlayVal) overlayVal.textContent = `${val}%`;
            setVisualProperty('--overlay-opacity', `${val}%`);
            updateOverlayTranslucencyClass(val, overlayBlurToggle ? overlayBlurToggle.checked : true);
            persistThemeConfig((modeConfig) => {
                modeConfig.overlay_opacity = val;
            });
        });
    }
    if (overlayBlurToggle) {
        overlayBlurToggle.addEventListener('change', (e) => {
            const enabled = Boolean(e.target.checked);
            const currentOpacity = parseInt(overlaySlider?.value ?? '100', 10);
            updateOverlayTranslucencyClass(currentOpacity, enabled);
            persistThemeConfig((modeConfig) => {
                modeConfig.overlay_blur = enabled;
            });
        });
    }

    const resetBtn = document.getElementById('setting-reset-theme-btn');
    if (resetBtn) {
        resetBtn.addEventListener('click', async () => {
            closeColorPickerPopover();
            const mode = getCurrentThemeMode();
            const defaults = DEFAULT_THEME_COLORS[mode];

            setVisualProperty('--accent', defaults.accent);
            setVisualProperty('--bg-main', defaults.bg_main);
            setVisualProperty('--bg-sidebar', defaults.bg_sidebar);
            setVisualProperty('--bg-overlay', defaults.bg_overlay);
            setVisualProperty('--text', defaults.text);
            setVisualProperty('--sidebar-opacity', `${defaults.sidebar_opacity}%`);
            setVisualProperty('--overlay-opacity', `${defaults.overlay_opacity}%`);
            updateSidebarTranslucencyClass(defaults.sidebar_opacity, defaults.sidebar_blur);
            updateSidebarAlphaClass(defaults.sidebar_opacity);
            updateOverlayTranslucencyClass(defaults.overlay_opacity, defaults.overlay_blur);

            if (!cachedThemeConfig) {
                cachedThemeConfig = { theme_colors: {} };
            }
            if (!cachedThemeConfig.theme_colors) {
                cachedThemeConfig.theme_colors = {};
            }
            cachedThemeConfig.theme_colors[mode] = { ...defaults };
            syncVisualSettingsInputs(cachedThemeConfig);

            persistThemeConfig((modeConfig) => {
                Object.assign(modeConfig, defaults);
            });
        });
    }
}
