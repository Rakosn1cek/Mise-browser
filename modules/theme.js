// modules/theme.js
// Custom visual palette and opacity controller for Mise Browser

export const DEFAULT_THEME_COLORS = {
    dark: {
        accent: '#7aa2f7',
        bg_main: '#1a1b26',
        bg_sidebar: '#16161e',
        text: '#c0caf5',
        sidebar_opacity: 100,
        overlay_opacity: 100
    },
    light: {
        accent: '#6d3b09',
        bg_main: '#e5e5e5',
        bg_sidebar: '#d4d4d4',
        text: '#1a1a1a',
        sidebar_opacity: 100,
        overlay_opacity: 100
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

function getCurrentThemeMode() {
    return document.body.classList.contains('light-mode') ? 'light' : 'dark';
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

    return {
        accent: normalizeHexColor(userTheme.accent, defaults.accent),
        bg_main: normalizeHexColor(userTheme.bg_main, defaults.bg_main),
        bg_sidebar: normalizeHexColor(userTheme.bg_sidebar, defaults.bg_sidebar),
        text: normalizeHexColor(userTheme.text, defaults.text),
        sidebar_opacity: Math.max(40, Math.min(100, parseInt(userTheme.sidebar_opacity ?? defaults.sidebar_opacity, 10))),
        overlay_opacity: Math.max(40, Math.min(100, parseInt(userTheme.overlay_opacity ?? defaults.overlay_opacity, 10)))
    };
}

function setVisualProperty(prop, value) {
    document.documentElement.style.setProperty(prop, value);
    if (document.body) {
        document.body.style.setProperty(prop, value);
    }
}

function updateOverlayTranslucencyClass(opacity) {
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
        document.body.classList.toggle('overlay-translucent', Number(opacity) < 100);
    }
}

function updateSidebarTranslucencyClass(opacity) {
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
        document.body.classList.toggle('sidebar-translucent', Number(opacity) < 100);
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
    setVisualProperty('--text', colors.text);
    setVisualProperty('--sidebar-opacity', `${colors.sidebar_opacity}%`);
    setVisualProperty('--overlay-opacity', `${colors.overlay_opacity}%`);
    updateSidebarTranslucencyClass(colors.sidebar_opacity);
    updateOverlayTranslucencyClass(colors.overlay_opacity);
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

    if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(async () => {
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

            mutator(cfg.theme_colors[mode], mode, cfg);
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

    const overlaySlider = document.getElementById('setting-overlay-opacity-slider');
    const overlayVal = document.getElementById('setting-overlay-opacity-val');
    if (overlaySlider) overlaySlider.value = colors.overlay_opacity;
    if (overlayVal) overlayVal.textContent = `${colors.overlay_opacity}%`;

    highlightActiveSwatch(colors.accent);
}

export function setupVisualSettingsListeners() {
    function bindColorPair(pickerId, textId, cssVar, configKey) {
        const picker = document.getElementById(pickerId);
        const text = document.getElementById(textId);
        if (!picker || !text) return;

        picker.addEventListener('input', (e) => {
            const hex = e.target.value.toLowerCase();
            text.value = hex.toUpperCase();
            setVisualProperty(cssVar, hex);
            if (configKey === 'accent') highlightActiveSwatch(hex);
            persistThemeConfig((modeConfig) => {
                modeConfig[configKey] = hex;
            });
        });

        text.addEventListener('input', (e) => {
            let val = e.target.value.trim();
            if (!val.startsWith('#')) val = '#' + val;
            if (/^#[0-9a-fA-F]{6}$/.test(val)) {
                picker.value = val;
                setVisualProperty(cssVar, val);
                if (configKey === 'accent') highlightActiveSwatch(val);
                persistThemeConfig((modeConfig) => {
                    modeConfig[configKey] = val.toLowerCase();
                });
            }
        });
    }

    bindColorPair('setting-accent-color-picker', 'setting-accent-color-text', '--accent', 'accent');
    bindColorPair('setting-bg-sidebar-picker', 'setting-bg-sidebar-text', '--bg-sidebar', 'bg_sidebar');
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
    if (sidebarSlider) {
        sidebarSlider.addEventListener('input', (e) => {
            const val = parseInt(e.target.value, 10);
            if (sidebarVal) sidebarVal.textContent = `${val}%`;
            setVisualProperty('--sidebar-opacity', `${val}%`);
            persistThemeConfig((modeConfig) => {
                modeConfig.sidebar_opacity = val;
            });
        });
    }

    const overlaySlider = document.getElementById('setting-overlay-opacity-slider');
    const overlayVal = document.getElementById('setting-overlay-opacity-val');
    if (overlaySlider) {
        overlaySlider.addEventListener('input', (e) => {
            const val = parseInt(e.target.value, 10);
            if (overlayVal) overlayVal.textContent = `${val}%`;
            setVisualProperty('--overlay-opacity', `${val}%`);
            updateOverlayTranslucencyClass(val);
            persistThemeConfig((modeConfig) => {
                modeConfig.overlay_opacity = val;
            });
        });
    }

    const resetBtn = document.getElementById('setting-reset-theme-btn');
    if (resetBtn) {
        resetBtn.addEventListener('click', async () => {
            const mode = getCurrentThemeMode();
            const defaults = DEFAULT_THEME_COLORS[mode];

            setVisualProperty('--accent', defaults.accent);
            setVisualProperty('--bg-main', defaults.bg_main);
            setVisualProperty('--bg-sidebar', defaults.bg_sidebar);
            setVisualProperty('--text', defaults.text);
            setVisualProperty('--sidebar-opacity', `${defaults.sidebar_opacity}%`);
            setVisualProperty('--overlay-opacity', `${defaults.overlay_opacity}%`);
            updateOverlayTranslucencyClass(defaults.overlay_opacity);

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
