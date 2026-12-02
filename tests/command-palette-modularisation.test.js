// tests/command-palette-modularisation.test.js
// Verification for Command Palette & Preferences subsystem modularisation, facade contract, and runtime ESM parity

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise Command Palette & Preferences modularisation regression tests...');

const rootDir = path.resolve(__dirname, '..');

const moduleBudgets = [
    ['modules/emailHandler.js', 200],
    ['modules/webrtcController.js', 120],
    ['modules/overlays/commandCatalog.js', 100],
    ['modules/overlays/commands/navigationCommands.js', 550],
    ['modules/overlays/commands/toolsCommands.js', 550],
    ['modules/overlays/commands/systemCommands.js', 550],
    ['modules/overlays/preferences.js', 950],
    ['modules/overlays/commandPalette.js', 400]
];

// 1. Verify existence and strict line budgets of all 5 modular files
{
    for (const [relPath, limit] of moduleBudgets) {
        const filePath = path.join(rootDir, relPath);
        assert(fs.existsSync(filePath), `${relPath} must exist on disk`);
        const content = fs.readFileSync(filePath, 'utf8');
        const lineCount = content.trimEnd().split('\n').length;
        assert(lineCount < limit, `${relPath} must stay strictly under ${limit} lines (currently ${lineCount})`);
    }
    console.log('✓ All 8 modularised Command Palette & Preferences files exist within strict line budgets');
}

// 2. Verify zero circular imports back into commandPalette.js
{
    const commandModules = [
        'modules/overlays/commands/navigationCommands.js',
        'modules/overlays/commands/toolsCommands.js',
        'modules/overlays/commands/systemCommands.js'
    ];
    const extractedModules = [
        'modules/emailHandler.js',
        'modules/webrtcController.js',
        'modules/overlays/commandCatalog.js',
        'modules/overlays/preferences.js',
        ...commandModules
    ];
    for (const relPath of extractedModules) {
        const content = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
        assert(!content.includes('commandPalette.js'), `${relPath} must not import commandPalette.js`);
    }
    for (const relPath of commandModules) {
        const content = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
        assert(!content.includes('commandCatalog.js'), `${relPath} must not import commandCatalog.js`);
    }
    console.log('✓ Zero circular imports verified across all extracted modules');
}

// 3. Verify project line budgets and comment style rules (no em dashes or double dashes)
{
    const projectBudgets = [
        ['renderer.js', 250],
        ['index.html', 260],
        ['main.js', 550]
    ];
    for (const [relPath, limit] of projectBudgets) {
        const lines = fs.readFileSync(path.join(rootDir, relPath), 'utf8').trimEnd().split('\n').length;
        assert(lines <= limit, `${relPath} must stay within ${limit} lines (currently ${lines})`);
    }

    const doubleDash = '-'.repeat(2);
    for (const [relPath] of moduleBudgets) {
        const lines = fs.readFileSync(path.join(rootDir, relPath), 'utf8').split('\n');
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            assert(!line.includes('\u2014'), `${relPath}:${i + 1} must not contain em dashes`);
            if (/^\s*\/\//.test(line)) {
                assert(!line.includes(doubleDash), `${relPath}:${i + 1} comment must not contain double dashes`);
            }
        }
    }
    console.log('✓ Project line budgets and comment style rules verified');
}

// 4. Runtime ESM API parity verification across facade and extracted modules
async function run() {
    const emailApi = await import('../modules/emailHandler.js');
    for (const fn of ['normalizeEmailHandler', 'buildEmailComposeUrl', 'launchEmailComposer']) {
        assert.equal(typeof emailApi[fn], 'function', `modules/emailHandler.js must export function ${fn}`);
    }

    const webrtcApi = await import('../modules/webrtcController.js');
    assert.equal(typeof webrtcApi.WEBRTC_LABELS, 'object', 'modules/webrtcController.js must export WEBRTC_LABELS');
    for (const fn of ['getWebRTCReadableLabel', 'setWebRTCPolicy', 'inspectWebRTCStatus', 'cycleWebRTCPolicy', 'toggleWebRTCProtection']) {
        assert.equal(typeof webrtcApi[fn], 'function', `modules/webrtcController.js must export function ${fn}`);
    }

    const catalogApi = await import('../modules/overlays/commandCatalog.js');
    const navMod = await import('../modules/overlays/commands/navigationCommands.js');
    const toolsMod = await import('../modules/overlays/commands/toolsCommands.js');
    const systemMod = await import('../modules/overlays/commands/systemCommands.js');
    assert(Array.isArray(navMod.NAVIGATION_COMMANDS), 'navigationCommands.js must export NAVIGATION_COMMANDS');
    assert(Array.isArray(toolsMod.TOOLS_COMMANDS), 'toolsCommands.js must export TOOLS_COMMANDS');
    assert(Array.isArray(systemMod.SYSTEM_COMMANDS), 'systemCommands.js must export SYSTEM_COMMANDS');

    assert(Array.isArray(catalogApi.COMMAND_DEFINITIONS) && catalogApi.COMMAND_DEFINITIONS.length >= 60, 'COMMAND_DEFINITIONS must be a populated array');
    assert.equal(
        catalogApi.COMMAND_DEFINITIONS.length,
        navMod.NAVIGATION_COMMANDS.length + toolsMod.TOOLS_COMMANDS.length + systemMod.SYSTEM_COMMANDS.length,
        'COMMAND_DEFINITIONS must equal the sum of NAVIGATION_COMMANDS, TOOLS_COMMANDS, and SYSTEM_COMMANDS'
    );

    const seenIds = new Set();
    const categoryOrder = [];
    for (const cmd of catalogApi.COMMAND_DEFINITIONS) {
        assert(!seenIds.has(cmd.id), `Duplicate command id detected: ${cmd.id}`);
        seenIds.add(cmd.id);
        if (categoryOrder.length === 0 || categoryOrder[categoryOrder.length - 1] !== cmd.category) {
            categoryOrder.push(cmd.category);
        }
    }
    assert.equal(categoryOrder.length, new Set(categoryOrder).size, `Categories must remain contiguous without duplicates: ${categoryOrder.join(', ')}`);
    assert(!seenIds.has('reset-zoom'), 'Legacy duplicate reset-zoom must be removed');
    assert(!seenIds.has('mute-tab'), 'Legacy duplicate mute-tab must be removed');
    assert(seenIds.has('zoom-reset'), 'Canonical zoom-reset command must remain registered');
    assert(seenIds.has('toggle-tab-audio-mute'), 'Canonical toggle-tab-audio-mute command must remain registered');

    assert.equal(typeof catalogApi.commandRegistry, 'object', 'commandCatalog.js must export commandRegistry');
    for (const fn of ['loadDynamicKeybinds', 'getCommandShortcut', 'formatShortcutBadges', 'recordRecentCommand', 'getRecentCommands']) {
        assert.equal(typeof catalogApi[fn], 'function', `modules/overlays/commandCatalog.js must export function ${fn}`);
    }

    const prefsApi = await import('../modules/overlays/preferences.js');
    for (const fn of [
        'returnFocusToWebview', 'isVisibleControl', 'syncPreferencesUI', 'syncVisualSettingsInputs',
        'switchPreferencesTab', 'setupPreferencesTabs', 'getPreferencesFocusableElements',
        'setupPreferencesListeners', 'togglePreferencesView'
    ]) {
        assert.equal(typeof prefsApi[fn], 'function', `modules/overlays/preferences.js must export function ${fn}`);
    }

    const paletteApi = await import('../modules/overlays/commandPalette.js');
    const expectedFacadeFunctions = [
        'normalizeEmailHandler', 'buildEmailComposeUrl', 'launchEmailComposer',
        'getWebRTCReadableLabel', 'setWebRTCPolicy', 'inspectWebRTCStatus', 'cycleWebRTCPolicy', 'toggleWebRTCProtection',
        'getCommandShortcut', 'formatShortcutBadges', 'recordRecentCommand', 'getRecentCommands',
        'syncPreferencesUI', 'syncVisualSettingsInputs', 'switchPreferencesTab', 'setupPreferencesTabs',
        'getPreferencesFocusableElements', 'setupPreferencesListeners', 'togglePreferencesView',
        'closeCommandPalette', 'openCommandPalette', 'toggleCommandPaletteView', 'renderPaletteInspector',
        'filterPaletteCommands', 'updatePaletteVisualSelection', 'getCommandPaletteFocusableElements',
        'cyclePaletteCategory', 'handlePaletteInputNavigation', 'executePaletteSelection',
        'setupCommandPaletteOverlayListeners'
    ];
    for (const fn of expectedFacadeFunctions) {
        assert.equal(typeof paletteApi[fn], 'function', `modules/overlays/commandPalette.js must export function ${fn}`);
    }
    assert.equal(paletteApi.COMMAND_DEFINITIONS, catalogApi.COMMAND_DEFINITIONS, 'commandPalette.js must re-export COMMAND_DEFINITIONS');
    assert.equal(paletteApi.commandRegistry, catalogApi.commandRegistry, 'commandPalette.js must re-export commandRegistry');
    assert.equal(paletteApi.WEBRTC_LABELS, webrtcApi.WEBRTC_LABELS, 'commandPalette.js must re-export WEBRTC_LABELS');

    console.log(`✓ Runtime ESM import verified all ${Object.keys(paletteApi).length} commandPalette.js facade exports`);
    console.log('All Mise Command Palette & Preferences modularisation tests passed successfully!');
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
