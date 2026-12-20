// tests/theming.test.js
// Automated verification for theme palettes, mode-aware accent presets, and dynamic chrome colouring

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise theming and accent colour regression tests...');

// 1. Verify DEFAULT_THEME_COLORS in main.js and modules/theme.js
{
    const configPath = path.join(__dirname, '../main/config.js');
    const mainSource = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
    const themeSource = fs.readFileSync(path.join(__dirname, '../modules/theme.js'), 'utf8');

    // Extract DEFAULT_THEME_COLORS from main process configuration
    const mainMatch = mainSource.match(/const DEFAULT_THEME_COLORS = ({[\s\S]*?\n};)/);
    assert(mainMatch, 'DEFAULT_THEME_COLORS must be defined in main process configuration');
    const mainDefaults = new Function(`return ${mainMatch[1]}`)();

    // Extract DEFAULT_THEME_COLORS from modules/theme.js
    const themeMatch = themeSource.match(/export const DEFAULT_THEME_COLORS = ({[\s\S]*?\n};)/);
    assert(themeMatch, 'DEFAULT_THEME_COLORS must be exported from modules/theme.js');
    const themeDefaults = new Function(`return ${themeMatch[1]}`)();

    assert.deepEqual(mainDefaults, themeDefaults, 'DEFAULT_THEME_COLORS in main.js and theme.js must match');
    assert.equal(mainDefaults.dark.accent, '#7aa2f7', 'Dark theme default accent must be Tokyo Blue (#7aa2f7)');
    assert.equal(mainDefaults.light.accent, '#6d3b09', 'Light theme default accent must be Amber Chestnut brown (#6d3b09)');
    assert.equal(mainDefaults.light.bg_main, '#e5e5e5', 'Light theme bg_main must be #e5e5e5');
    assert.equal(mainDefaults.light.bg_sidebar, '#d4d4d4', 'Light theme bg_sidebar must be #d4d4d4');
    assert.equal(mainDefaults.dark.bg_overlay, '#16161e', 'Dark theme bg_overlay must be #16161e');
    assert.equal(mainDefaults.light.bg_overlay, '#d4d4d4', 'Light theme bg_overlay must be #d4d4d4');
    assert.equal(mainDefaults.dark.sidebar_blur, true, 'Dark theme sidebar_blur must default to true');
    assert.equal(mainDefaults.dark.overlay_blur, true, 'Dark theme overlay_blur must default to true');
    assert.equal(mainDefaults.light.sidebar_blur, true, 'Light theme sidebar_blur must default to true');
    assert.equal(mainDefaults.light.overlay_blur, true, 'Light theme overlay_blur must default to true');
    assert(mainSource.includes("new Set(['accent', 'bg_main', 'bg_sidebar', 'bg_overlay', 'text'])"), 'THEME_COLOR_KEYS must include bg_overlay');
    assert(mainSource.includes("new Set(['sidebar_blur', 'overlay_blur'])"), 'THEME_BOOL_KEYS must include sidebar_blur and overlay_blur');

    console.log('✓ DEFAULT_THEME_COLORS synchronised between main process and theme module');
}

// 2. Verify ACCENT_PRESETS diversity and dark earth tones for light theme
{
    const themeSource = fs.readFileSync(path.join(__dirname, '../modules/theme.js'), 'utf8');
    const presetMatch = themeSource.match(/export const ACCENT_PRESETS = ({[\s\S]*?\n};)/);
    assert(presetMatch, 'ACCENT_PRESETS must be exported from modules/theme.js');

    const presets = new Function(`return ${presetMatch[1]}`)();
    assert(Array.isArray(presets.dark) && presets.dark.length >= 8, 'Dark presets array must have at least 8 entries');
    assert(Array.isArray(presets.light) && presets.light.length >= 8, 'Light presets array must have at least 8 entries');

    // Verify dark palette contains distinct hues and neutral options
    const darkColors = presets.dark.map(p => p.color.toLowerCase());
    assert(darkColors.includes('#7aa2f7'), 'Dark presets must include Tokyo Blue (#7aa2f7)');
    assert(darkColors.includes('#e0e2ea'), 'Dark presets must include Chalk White (#e0e2ea)');
    assert(darkColors.includes('#d5d6db'), 'Dark presets must include Ash Grey (#d5d6db)');
    assert(darkColors.includes('#9ece6a'), 'Dark presets must include Emerald Green (#9ece6a)');
    assert(darkColors.includes('#e0af68'), 'Dark presets must include Amber Gold (#e0af68)');
    assert(darkColors.includes('#c48b71'), 'Dark presets must include Roasted Mocha (#c48b71)');
    assert(darkColors.includes('#e07a5f'), 'Dark presets must include Warm Terracotta (#e07a5f)');

    // Verify light palette prominently features dark neutrals and earth tones
    const lightColors = presets.light.map(p => p.color.toLowerCase());
    assert(lightColors.includes('#6d3b09'), 'Light presets must include Amber Chestnut (#6d3b09)');
    assert(lightColors.includes('#18181b'), 'Light presets must include Obsidian Black (#18181b)');
    assert(lightColors.includes('#1f2335'), 'Light presets must include Tokyo Charcoal (#1f2335)');
    assert(lightColors.includes('#7b3f28'), 'Light presets must include Warm Chestnut (#7b3f28)');
    assert(lightColors.includes('#5c3d2e'), 'Light presets must include Espresso Brown (#5c3d2e)');
    assert(lightColors.includes('#a64b2a'), 'Light presets must include Terracotta Rust (#a64b2a)');
    assert(lightColors.includes('#854d0e'), 'Light presets must include Warm Bronze (#854d0e)');
    assert(lightColors.includes('#2d6a4f'), 'Light presets must include Forest Green (#2d6a4f)');
    assert(lightColors.includes('#801a2a'), 'Light presets must include Wine Burgundy (#801a2a)');

    // Ensure all presets have valid hex and descriptive labels
    for (const mode of ['dark', 'light']) {
        for (const item of presets[mode]) {
            assert(/^#[0-9a-fA-F]{6}$/.test(item.color), `Preset ${item.name} must have valid 6-char hex code`);
            assert(typeof item.name === 'string' && item.name.length > 0, 'Preset must have a descriptive label');
        }
    }

    console.log('✓ Curated preset palettes provide rich colour diversity and dark earth tones for light mode');
}

// 3. Verify renderAccentSwatches generates mode-aware DOM buttons
{
    const themeSource = fs.readFileSync(path.join(__dirname, '../modules/theme.js'), 'utf8');
    assert(themeSource.includes('export function renderAccentSwatches('), 'renderAccentSwatches must be exported');

    let containerHtml = '';
    const mockContainer = {
        get innerHTML() { return containerHtml; },
        set innerHTML(val) { containerHtml = val; }
    };

    const mockDocument = {
        getElementById: id => (id === 'accent-preset-swatches' ? mockContainer : null),
        body: { classList: { contains: () => false } }
    };

    // Extract function and run in test harness
    const renderFnStart = themeSource.indexOf('export function renderAccentSwatches(');
    const renderFnEnd = themeSource.indexOf('\nexport function applyThemeVisuals(');
    assert(renderFnStart !== -1 && renderFnEnd !== -1, 'renderAccentSwatches block must exist');

    const fnCode = themeSource.slice(renderFnStart, renderFnEnd).replace('export function renderAccentSwatches', 'function renderAccentSwatches');
    const presetsMatch = themeSource.match(/export const ACCENT_PRESETS = ({[\s\S]*?\n};)/);
    const presetsCode = `const ACCENT_PRESETS = ${presetsMatch[1]};`;

    const runner = new Function('document', 'getCurrentThemeMode', 'getActiveThemeColors', 'cachedThemeConfig', `
        ${presetsCode}
        ${fnCode}
        return renderAccentSwatches;
    `);

    const renderFn = runner(
        mockDocument,
        () => 'light',
        () => ({ accent: '#6d3b09' }),
        null
    );

    // Test light mode rendering
    renderFn('light', '#6d3b09');
    assert(containerHtml.includes('data-color="#6d3b09"'), 'Light mode swatches must render Amber Chestnut');
    assert(containerHtml.includes('class="swatch-btn active"'), 'Active swatch must have active class');
    assert(containerHtml.includes('data-color="#18181b"'), 'Light mode swatches must render Obsidian Black');
    assert(containerHtml.includes('title="Tokyo Charcoal"'), 'Light mode swatches must render Tokyo Charcoal');
    assert(containerHtml.includes('data-color="#7b3f28"'), 'Light mode swatches must render Warm Chestnut');
    assert(containerHtml.includes('title="Espresso Brown"'), 'Light mode swatches must render Espresso Brown');

    // Test dark mode rendering
    renderFn('dark', '#7aa2f7');
    assert(containerHtml.includes('data-color="#7aa2f7"'), 'Dark mode swatches must render Tokyo Blue');
    assert(containerHtml.includes('data-color="#e0e2ea"'), 'Dark mode swatches must render Chalk White');
    assert(containerHtml.includes('data-color="#d5d6db"'), 'Dark mode swatches must render Ash Grey');
    assert(containerHtml.includes('data-color="#9ece6a"'), 'Dark mode swatches must render Emerald Green');
    assert(containerHtml.includes('data-color="#c48b71"'), 'Dark mode swatches must render Roasted Mocha');

    console.log('✓ renderAccentSwatches dynamically constructs mode-tailored swatch buttons');
}

// 4. Verify style.css dynamic color-mix and absence of hardcoded blue leakage
{
    function readCss(filePath) {
        const content = fs.readFileSync(filePath, 'utf8');
        return content.replace(/@import\s+['"]([^'"]+)['"];/g, (_, importPath) => {
            const resolved = path.resolve(path.dirname(filePath), importPath);
            return readCss(resolved);
        });
    }

    const css = readCss(path.join(__dirname, '../style.css'));

    // Selected variable uses color-mix
    assert.match(css, /--selected:\s*color-mix\(in srgb,\s*var\(--accent\)\s*26%,\s*var\(--bg-sidebar\)\);/, 'Root --selected must derive from accent and sidebar using color-mix');
    assert.match(css, /body\.light-mode\s*\{[\s\S]*?--selected:\s*color-mix\(in srgb,\s*var\(--accent\)\s*20%,\s*var\(--bg-sidebar\)\);/, 'Light mode --selected must derive from accent and sidebar using color-mix');

    // Verify absence of legacy hardcoded blue colors in interactive states
    assert(!css.includes('rgba(122, 162, 247'), 'style.css must not contain hardcoded rgba(122, 162, 247');
    assert(!css.includes('rgba(54, 74, 133'), 'style.css must not contain hardcoded rgba(54, 74, 133');
    assert(!css.includes('#2b59c3'), 'style.css must not contain hardcoded #2b59c3');
    assert(!css.includes('#364a85'), 'style.css must not contain hardcoded #364a85');
    assert(!css.includes('#b8cbf2'), 'style.css must not contain hardcoded #b8cbf2');

    // Verify key interactive controls use color-mix with var(--accent)
    assert.match(css, /#TabList\s+li:hover\s*\{[^}]*background-color:\s*color-mix\(in srgb,\s*var\(--accent\)\s*15%,\s*transparent\);/, 'Tab hover must use color-mix with accent');
    assert.match(css, /#TabList\s+li:focus:not\(\.selected\)\s*\{[^}]*background-color:\s*color-mix\(in srgb,\s*var\(--accent\)\s*16%,\s*transparent\);/, 'Tab non-selected focus must use color-mix with accent');
    assert.match(css, /\.settings-tab-btn\.active[^}]*background-color:\s*var\(--accent\);/, 'Active settings tab button must use solid var(--accent) pill background');
    assert.match(css, /\.status-badge-mode\.mode-normal\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--accent\)\s*15%,\s*transparent\);/, 'Normal mode badge must use color-mix with accent');
    assert.match(css, /body\.light-mode\s+\.status-badge-mode\.mode-normal\s*\{[^}]*color:\s*var\(--accent\);/, 'Light mode normal badge must use var(--accent)');

    // Verify overlay background colour is decoupled from sidebar background
    assert(css.includes('--bg-overlay: #16161e;'), 'styles/base.css must define --bg-overlay');
    const overlaysDir = path.join(__dirname, '../styles/overlays');
    for (const file of fs.readdirSync(overlaysDir)) {
        if (!file.endsWith('.css')) continue;
        const overlayCss = fs.readFileSync(path.join(overlaysDir, file), 'utf8');
        assert(!overlayCss.includes('--bg-sidebar'), `${file} must use --bg-overlay instead of --bg-sidebar`);
    }

    const prefsHtml = fs.readFileSync(path.join(__dirname, '../templates/preferences.html'), 'utf8');
    assert(prefsHtml.includes('id="setting-bg-overlay-picker"'), 'preferences.html must include #setting-bg-overlay-picker');
    assert(prefsHtml.includes('id="setting-bg-overlay-text"'), 'preferences.html must include #setting-bg-overlay-text');
    assert(prefsHtml.includes('id="setting-sidebar-opacity-slider" min="5"'), 'preferences.html sidebar opacity slider must allow min="5"');
    assert(prefsHtml.includes('id="setting-overlay-opacity-slider" min="5"'), 'preferences.html overlay opacity slider must allow min="5"');
    assert(prefsHtml.includes('id="setting-sidebar-blur-toggle"'), 'preferences.html must include #setting-sidebar-blur-toggle');
    assert(prefsHtml.includes('id="setting-overlay-blur-toggle"'), 'preferences.html must include #setting-overlay-blur-toggle');

    const themeSource = fs.readFileSync(path.join(__dirname, '../modules/theme.js'), 'utf8');
    assert(themeSource.includes("setVisualProperty('--bg-overlay', colors.bg_overlay)"), 'theme.js must apply --bg-overlay');
    assert(themeSource.includes("bindColorPair('setting-bg-overlay-picker', 'setting-bg-overlay-text', '--bg-overlay', 'bg_overlay')"), 'theme.js must bind bg_overlay colour inputs');

    console.log('✓ style.css eliminated hardcoded blue values and applies dynamic color-mix highlights');
}

// 5. Verify colour picker change/blur sync, text selection, and hex/rgb paste
async function runColorPickerTests() {
    const { pathToFileURL } = require('node:url');
    const prefsCss = fs.readFileSync(path.join(__dirname, '../styles/overlays/preferences.css'), 'utf8');
    assert.match(prefsCss, /\.theme-color-text\s*\{[^}]*user-select:\s*text;/s, '.theme-color-text must allow text selection for hex copy/paste');

    const themeSource = fs.readFileSync(path.join(__dirname, '../modules/theme.js'), 'utf8');
    assert(themeSource.includes("picker.addEventListener('change', handlePickerUpdate)"), 'theme.js must listen to change on colour pickers');
    assert(themeSource.includes("picker.addEventListener('blur', handlePickerUpdate)"), 'theme.js must listen to blur on colour pickers');
    assert(themeSource.includes("text.addEventListener('paste'"), 'theme.js must handle paste on hex text inputs');

    const createColorInput = (id, initialValue) => {
        const listeners = new Map();
        return {
            id,
            value: initialValue,
            dataset: {},
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            },
            dispatchEvent(event) {
                const fns = listeners.get(event.type) || [];
                for (const fn of fns) fn(event);
            }
        };
    };

    const createStyleTarget = () => {
        const props = new Map();
        return {
            props,
            setProperty(k, v) { props.set(k, v); },
            getPropertyValue(k) { return props.get(k) || ''; }
        };
    };

    const picker = createColorInput('setting-bg-sidebar-picker', '#16161e');
    const text = createColorInput('setting-bg-sidebar-text', '#16161E');
    const elements = {
        'setting-bg-sidebar-picker': picker,
        'setting-bg-sidebar-text': text
    };

    const docStyle = createStyleTarget();
    const bodyStyle = createStyleTarget();
    const bodyClasses = new Set();
    const docClasses = new Set();
    global.window = {};
    global.document = {
        documentElement: {
            style: docStyle,
            classList: {
                contains: (cls) => docClasses.has(cls),
                toggle(cls, force) {
                    if (force === undefined) {
                        if (docClasses.has(cls)) { docClasses.delete(cls); return false; }
                        docClasses.add(cls); return true;
                    }
                    if (force) { docClasses.add(cls); return true; }
                    docClasses.delete(cls); return false;
                }
            }
        },
        body: {
            style: bodyStyle,
            classList: {
                contains: (cls) => bodyClasses.has(cls),
                toggle(cls, force) {
                    if (force === undefined) {
                        if (bodyClasses.has(cls)) { bodyClasses.delete(cls); return false; }
                        bodyClasses.add(cls); return true;
                    }
                    if (force) { bodyClasses.add(cls); return true; }
                    bodyClasses.delete(cls); return false;
                }
            }
        },
        getElementById(id) { return elements[id] || null; },
        querySelectorAll() { return []; }
    };

    const themeUrl = pathToFileURL(path.join(__dirname, '../modules/theme.js')).href;
    const { parseColorToHex, setupVisualSettingsListeners, getActiveThemeColors, applyThemeVisuals } = await import(themeUrl);

    assert.equal(parseColorToHex('#1a2b3c'), '#1a2b3c');
    assert.equal(parseColorToHex('1a2b3c'), '#1a2b3c');
    assert.equal(parseColorToHex('  #abc  '), '#aabbcc');
    assert.equal(parseColorToHex('rgb(18, 52, 86)'), '#123456');
    assert.equal(parseColorToHex('not-a-color'), null);

    setupVisualSettingsListeners();

    // Picker 'change' alone (common on Linux/Wayland colour dialogs) must update hex text and CSS
    picker.value = '#334455';
    picker.dispatchEvent({ type: 'change', target: picker });
    assert.equal(text.value, '#334455');
    assert.equal(docStyle.getPropertyValue('--bg-sidebar'), '#334455');

    // Picker 'blur' after dialog close must also sync
    picker.value = '#667788';
    picker.dispatchEvent({ type: 'blur', target: picker });
    assert.equal(text.value, '#667788');
    assert.equal(docStyle.getPropertyValue('--bg-sidebar'), '#667788');

    // Paste 3-digit hex with whitespace
    let prevented = false;
    text.dispatchEvent({
        type: 'paste',
        clipboardData: { getData: () => '  #abc  ' },
        preventDefault() { prevented = true; }
    });
    assert.equal(prevented, true, 'paste of valid colour must call preventDefault');
    assert.equal(text.value, '#AABBCC');
    assert.equal(picker.value, '#aabbcc');
    assert.equal(docStyle.getPropertyValue('--bg-sidebar'), '#aabbcc');

    // Paste rgb(...) value
    text.dispatchEvent({
        type: 'paste',
        clipboardData: { getData: () => 'rgb(18, 52, 86)' },
        preventDefault() {}
    });
    assert.equal(text.value, '#123456');
    assert.equal(picker.value, '#123456');
    assert.equal(docStyle.getPropertyValue('--bg-sidebar'), '#123456');

    // Paste non-colour clipboard text must be blocked and leave value unchanged
    let nonColorPrevented = false;
    text.dispatchEvent({
        type: 'paste',
        clipboardData: { getData: () => 'Decoupled overlay, modal, and popover backgrounds' },
        preventDefault() { nonColorPrevented = true; }
    });
    assert.equal(nonColorPrevented, true, 'paste of non-colour text must call preventDefault');
    assert.equal(text.value, '#123456', 'non-colour paste must not overwrite hex input');

    // Clicking picker must suppress native OS dialog
    let clickPrevented = false;
    picker.dispatchEvent({
        type: 'click',
        preventDefault() { clickPrevented = true; }
    });
    assert.equal(clickPrevented, true, 'clicking colour picker must suppress native dialog');

    // Inline HSV colour picker popover checks
    const popoverSrc = fs.readFileSync(path.join(__dirname, '../modules/colorPickerPopover.js'), 'utf8');
    assert(!popoverSrc.includes('innerHTML'), 'colorPickerPopover.js must never use innerHTML');
    assert(prefsCss.includes('.mise-color-picker-popover'), 'preferences.css must style .mise-color-picker-popover');
    assert(prefsCss.includes('.mise-cp-sv'), 'preferences.css must style .mise-cp-sv');
    assert(prefsCss.includes('.mise-cp-hue'), 'preferences.css must style .mise-cp-hue');

    const popoverUrl = pathToFileURL(path.join(__dirname, '../modules/colorPickerPopover.js')).href;
    const { hexToHsv, hsvToHex } = await import(popoverUrl);
    for (const sample of ['#7aa2f7', '#16161e', '#ffffff', '#000000', '#ff0000']) {
        const hsv = hexToHsv(sample);
        assert.equal(hsvToHex(hsv.h, hsv.s, hsv.v), sample, `hexToHsv/hsvToHex round-trip must preserve ${sample}`);
    }

    // Opacity clamping to 5% and optional blur gating
    const clampedLow = getActiveThemeColors({
        theme_colors: {
            dark: { sidebar_opacity: 0, overlay_opacity: 2, sidebar_blur: false, overlay_blur: false }
        }
    }, 'dark');
    assert.equal(clampedLow.sidebar_opacity, 5, 'sidebar_opacity must clamp down to 5');
    assert.equal(clampedLow.overlay_opacity, 5, 'overlay_opacity must clamp down to 5');
    assert.equal(clampedLow.sidebar_blur, false, 'sidebar_blur false must be preserved');
    assert.equal(clampedLow.overlay_blur, false, 'overlay_blur false must be preserved');

    applyThemeVisuals({
        theme_colors: {
            dark: { sidebar_opacity: 5, overlay_opacity: 5, sidebar_blur: false, overlay_blur: false }
        }
    }, 'dark');
    assert.equal(docStyle.getPropertyValue('--sidebar-opacity'), '5%');
    assert.equal(docStyle.getPropertyValue('--overlay-opacity'), '5%');
    assert.equal(bodyClasses.has('sidebar-translucent'), false, 'sidebar-translucent must stay off when sidebar_blur is false');
    assert.equal(bodyClasses.has('overlay-translucent'), false, 'overlay-translucent must stay off when overlay_blur is false');
    assert.equal(bodyClasses.has('sidebar-alpha'), true, 'sidebar-alpha must activate on body when sidebar_opacity < 100 even if blur is false');
    assert.equal(docClasses.has('sidebar-alpha'), true, 'sidebar-alpha must activate on html when sidebar_opacity < 100');

    applyThemeVisuals({
        theme_colors: {
            dark: { sidebar_opacity: 100, overlay_opacity: 100, sidebar_blur: true, overlay_blur: true }
        }
    }, 'dark');
    assert.equal(bodyClasses.has('sidebar-alpha'), false, 'sidebar-alpha must clear at 100% sidebar opacity');
    assert.equal(docClasses.has('sidebar-alpha'), false, 'sidebar-alpha must clear on html at 100% sidebar opacity');

    const layoutCss = fs.readFileSync(path.join(__dirname, '../styles/layout.css'), 'utf8');
    assert.match(layoutCss, /html\.sidebar-alpha,\s*body\.sidebar-alpha\s*\{[^}]*background-color:\s*transparent\s*!important;/s, 'styles/layout.css must clear html/body background under sidebar-alpha');

    const configSrc = fs.readFileSync(path.join(__dirname, '../main/config.js'), 'utf8');
    const winMgrSrc = fs.readFileSync(path.join(__dirname, '../main/windowManager.js'), 'utf8');
    assert(configSrc.includes('function shouldEnableTransparentWindow('), 'main/config.js must define shouldEnableTransparentWindow');
    assert(winMgrSrc.includes('shouldEnableTransparentWindow(cfg)'), 'main/windowManager.js must use shouldEnableTransparentWindow(cfg)');
    assert(winMgrSrc.includes('transparent: transparentWindow'), 'main/windowManager.js must set BrowserWindow transparent option');
    assert(winMgrSrc.includes('frame: !transparentWindow'), 'main/windowManager.js must toggle BrowserWindow frame option');

    // Verify shouldEnableTransparentWindow helper behaviour
    const Module = require('node:module');
    const os = require('node:os');
    const origLoad = Module._load;
    Module._load = function (request) {
        if (request === 'electron') {
            return { app: { getPath: () => os.tmpdir() }, dialog: {} };
        }
        return origLoad.apply(this, arguments);
    };
    try {
        const cfgMod = require(path.join(__dirname, '../main/config.js'));
        assert.equal(cfgMod.shouldEnableTransparentWindow({}), false, 'shouldEnableTransparentWindow must default to false');
        assert.equal(cfgMod.shouldEnableTransparentWindow({ theme_colors: { dark: { sidebar_opacity: 5 } } }), true, 'shouldEnableTransparentWindow must return true when dark sidebar_opacity < 100');
        assert.equal(cfgMod.shouldEnableTransparentWindow({ theme_colors: { light: { sidebar_opacity: 80 } } }), true, 'shouldEnableTransparentWindow must return true when light sidebar_opacity < 100');
    } finally {
        Module._load = origLoad;
    }

    applyThemeVisuals({
        theme_colors: {
            dark: { sidebar_opacity: 5, overlay_opacity: 5, sidebar_blur: true, overlay_blur: true }
        }
    }, 'dark');
    assert.equal(bodyClasses.has('sidebar-translucent'), true, 'sidebar-translucent must activate when opacity < 100 and sidebar_blur is true');
    assert.equal(bodyClasses.has('overlay-translucent'), true, 'overlay-translucent must activate when opacity < 100 and overlay_blur is true');

    const statusbarCss = fs.readFileSync(path.join(__dirname, '../styles/statusbar.css'), 'utf8');
    assert.doesNotMatch(
        statusbarCss,
        /body\.sidebar-translucent:not\(\.no-gpu\)\s*\.status-bar\s*\{[^}]*\}\s*\}/s,
        'styles/statusbar.css must not have a stray closing brace after .status-bar blur rule'
    );

    const themeModuleSrc = fs.readFileSync(path.join(__dirname, '../modules/theme.js'), 'utf8');
    assert(themeModuleSrc.includes('pendingThemeMutators'), 'modules/theme.js must queue pendingThemeMutators across debounced writes');

    console.log('✓ Colour picker popover, change/blur sync, text selection, safe hex/rgb paste, 5% opacity, and optional blur verified');
}

runColorPickerTests().then(() => {
    console.log('All theming and accent colour regression tests passed successfully!');
}).catch((err) => {
    console.error(err);
    process.exit(1);
});
