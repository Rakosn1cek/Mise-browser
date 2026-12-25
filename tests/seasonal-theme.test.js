// tests/seasonal-theme.test.js
// Verification for seasonal_theme config validation, date resolver, and CSS gating

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

console.log('Running Mise seasonal theme regression tests...');

const rootDir = path.resolve(__dirname, '..');

// 1. Config schema, validation, and fallback verification
{
    const mockElectron = {
        app: {
            getPath: () => os.tmpdir(),
            relaunch: () => {},
            quit: () => {}
        },
        dialog: { showMessageBox: async () => ({ response: 0 }) }
    };

    const origLoad = Module._load;
    Module._load = function (request) {
        if (request === 'electron') return mockElectron;
        return origLoad.apply(this, arguments);
    };

    let configMod;
    try {
        configMod = require('../main/config');
    } finally {
        Module._load = origLoad;
    }

    assert.equal(configMod.DEFAULT_CONFIG.seasonal_theme, 'auto', 'Default seasonal_theme must be auto');

    for (const valid of ['auto', 'christmas', 'off']) {
        const { clean, rejected } = configMod.validateConfigPatch({ seasonal_theme: valid });
        assert.equal(clean.seasonal_theme, valid, `validateConfigPatch must accept ${valid}`);
        assert.equal(rejected.length, 0);
    }

    for (const invalid of ['halloween', 'summer', '', null, 123, {}]) {
        const { clean, rejected } = configMod.validateConfigPatch({ seasonal_theme: invalid });
        assert.equal(clean.seasonal_theme, undefined, `validateConfigPatch must reject ${String(invalid)}`);
        assert.ok(rejected.includes('seasonal_theme'));
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-seasonal-'));
    const tmpCfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(tmpCfgPath, JSON.stringify({ seasonal_theme: 'invalid_season' }), 'utf8');
    const loadedInvalid = configMod.loadBrowserConfig(tmpDir, tmpCfgPath);
    assert.equal(loadedInvalid.seasonal_theme, 'auto', 'Invalid persisted seasonal_theme must fall back to auto');

    fs.writeFileSync(tmpCfgPath, JSON.stringify({ seasonal_theme: 'off' }), 'utf8');
    const loadedOff = configMod.loadBrowserConfig(tmpDir, tmpCfgPath);
    assert.equal(loadedOff.seasonal_theme, 'off', 'Valid persisted seasonal_theme must be preserved');

    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log('✓ Config schema, validation, and fallback verified');
}

// 2. Date-window resolver, DOM application, and CSS wiring verification
async function runRuntimeTests() {
    const seasonalMod = await import(pathToFileURL(path.join(rootDir, 'modules', 'seasonal.js')).href);

    assert.equal(seasonalMod.resolveSeason('auto', new Date(2026, 11, 1)), 'christmas', '1 Dec must resolve to christmas');
    assert.equal(seasonalMod.resolveSeason('auto', new Date(2026, 11, 25)), 'christmas', '25 Dec must resolve to christmas');
    assert.equal(seasonalMod.resolveSeason('auto', new Date(2027, 0, 6)), 'christmas', '6 Jan must resolve to christmas');
    assert.equal(seasonalMod.resolveSeason('auto', new Date(2027, 0, 7)), null, '7 Jan must resolve to null');
    assert.equal(seasonalMod.resolveSeason('auto', new Date(2026, 6, 15)), null, '15 Jul must resolve to null');
    assert.equal(seasonalMod.resolveSeason('christmas', new Date(2026, 6, 15)), 'christmas', 'Manual christmas override must apply year-round');
    assert.equal(seasonalMod.resolveSeason('off', new Date(2026, 11, 25)), null, 'Off setting must disable seasonal visuals on 25 Dec');

    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    const savedPatches = [];

    globalThis.document = {
        body: {
            dataset: {}
        }
    };
    globalThis.window = {
        miseAPI: {
            updateBrowserSettings: async (patch) => {
                savedPatches.push(patch);
                return patch;
            }
        }
    };

    try {
        seasonalMod.applySeasonalTheme('auto', new Date(2026, 11, 23));
        assert.equal(globalThis.document.body.dataset.season, 'christmas', 'applySeasonalTheme must set body.dataset.season');

        seasonalMod.applySeasonalTheme('off', new Date(2026, 11, 23));
        assert.equal(globalThis.document.body.dataset.season, undefined, 'applySeasonalTheme("off") must clear body.dataset.season');

        await seasonalMod.setSeasonalTheme('christmas', { persist: true, now: new Date(2026, 6, 15) });
        assert.equal(globalThis.document.body.dataset.season, 'christmas');
        assert.deepEqual(savedPatches, [{ seasonal_theme: 'christmas' }]);
    } finally {
        globalThis.document = prevDocument;
        globalThis.window = prevWindow;
    }

    const styleCss = fs.readFileSync(path.join(rootDir, 'style.css'), 'utf8');
    assert.match(styleCss, /@import\s+['"]\.\/styles\/seasonal\.css['"];/, 'style.css must import styles/seasonal.css');

    const seasonalCss = fs.readFileSync(path.join(rootDir, 'styles', 'seasonal.css'), 'utf8');
    assert.match(seasonalCss, /body\[data-season="christmas"\]\s+#Sidebar::before/, 'seasonal.css must style #Sidebar::before for christmas');
    assert.match(seasonalCss, /Mise-logo256-christmas\.png/, 'seasonal.css must reference Mise-logo256-christmas.png');
    assert.match(seasonalCss, /body\[data-season="christmas"\]\.sidebar-alpha\s+#Sidebar::after/, 'seasonal.css must gate snowflakes on .sidebar-alpha');
    assert.doesNotMatch(seasonalCss, /@keyframes|animation:/, 'seasonal.css must stay static with zero continuous animations for idle CPU efficiency');
    assert.doesNotMatch(seasonalCss, /background-position/, 'seasonal.css must not animate background-position');

    const christmasLogoPath = path.join(rootDir, 'assets', 'icons', 'Mise-logo256-christmas.png');
    assert.ok(fs.existsSync(christmasLogoPath), 'Composite Christmas logo PNG must exist');

    console.log('✓ Date resolver, DOM state, and CSS gating verified');
}

runRuntimeTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
