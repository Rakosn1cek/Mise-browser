// tests/fanless-compositing-and-timers.test.js
// Regression tests for Phase 3: gated backdrop-filter, compositor-only animations, idle timers, and adaptive Chromium switches

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');

console.log('Running Mise Phase 3 fanless compositing, idle timers, and adaptive engine tests...');

const rootDir = path.resolve(__dirname, '..');

// 1. Verify backdrop-filter is gated behind translucency classes and animations use opacity
{
    const overlayCssFiles = [
        'styles/overlays/commandPalette.css',
        'styles/overlays/history.css',
        'styles/overlays/dashboard.css',
        'styles/overlays/notes.css',
        'styles/overlays/preferences.css',
        'styles/overlays/translationCard.css',
        'styles/overlays/diagnostics.css',
        'styles/overlays/notifications.css',
        'styles/overlays/certificateModal.css',
        'styles/overlays/bookmarks.css',
        'styles/overlays/taskManager.css'
    ];

    for (const rel of overlayCssFiles) {
        const css = fs.readFileSync(path.join(rootDir, rel), 'utf8');
        const rules = css.split('}');
        for (const rule of rules) {
            if (rule.includes('backdrop-filter:') && !rule.includes('backdrop-filter: none')) {
                assert(
                    rule.includes('body.overlay-translucent'),
                    `${rel} must gate backdrop-filter behind body.overlay-translucent`
                );
            }
        }
    }

    const sidebarCss = fs.readFileSync(path.join(rootDir, 'styles/sidebar.css'), 'utf8');
    const statusbarCss = fs.readFileSync(path.join(rootDir, 'styles/statusbar.css'), 'utf8');
    assert(sidebarCss.includes('body.sidebar-translucent:not(.no-gpu) #Sidebar'), 'sidebar.css must gate backdrop-filter');
    assert(statusbarCss.includes('body.sidebar-translucent:not(.no-gpu) .status-bar'), 'statusbar.css must gate backdrop-filter');
    assert(!sidebarCss.includes('box-shadow: 0 0 0 4px'), 'updatePulse must animate opacity, not box-shadow');
    assert(sidebarCss.includes('prefers-reduced-motion'), 'sidebar.css must honour prefers-reduced-motion');

    const keybindCss = fs.readFileSync(path.join(rootDir, 'styles/overlays/keybindEditor.css'), 'utf8');
    assert(!keybindCss.includes('box-shadow: 0 0 0 4px'), 'keybindPulse must animate opacity, not box-shadow');
    assert(keybindCss.includes('prefers-reduced-motion'), 'keybindEditor.css must honour prefers-reduced-motion');

    const themeSrc = fs.readFileSync(path.join(rootDir, 'modules/theme.js'), 'utf8');
    assert(themeSrc.includes("classList.toggle('sidebar-translucent'"), 'theme.js must toggle sidebar-translucent');
    assert(themeSrc.includes("classList.toggle('no-gpu'"), 'theme.js must toggle no-gpu');

    const factorySrc = fs.readFileSync(path.join(rootDir, 'modules/webview/factory.js'), 'utf8');
    assert(factorySrc.includes('webview.__miseDarkReaderEnabled && !webview.__miseDarkKey'), 'did-navigate-in-page must skip redundant Dark Reader CSS re-injection');
    console.log('✓ Gated backdrop-filter, opacity-only animations, and SPA Dark Reader guard verified');
}

// 2. Verify remindersStore uses zero idle timers when 0 pending reminders exist
{
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-rem-timer-'));
    const Module = require('node:module');
    const origRequire = Module.prototype.require;
    Module.prototype.require = function(id) {
        if (id === 'electron') {
            return { app: { getPath: () => tmpDir }, ipcMain: { handle: () => {}, on: () => {} } };
        }
        return origRequire.apply(this, arguments);
    };
    try {
        const remindersStore = require('../main/remindersStore.js');
        const scheduler = remindersStore.startReminderScheduler({ configDir: tmpDir });
        assert.equal(scheduler.hasActiveTimer(), false, 'Scheduler must have zero active timers when no pending reminders exist');

        const futureIso = new Date(Date.now() + 300_000).toISOString();
        const saved = remindersStore.saveReminder({ title: 'Test', triggerAt: futureIso }, tmpDir);
        assert.equal(saved.success, true);
        assert.equal(scheduler.hasActiveTimer(), true, 'Scheduler must arm event-driven timer when a pending reminder is saved');

        remindersStore.deleteReminder(saved.reminder.id, tmpDir);
        assert.equal(scheduler.hasActiveTimer(), false, 'Scheduler must disarm timer when last pending reminder is deleted');
        scheduler.stop();
        console.log('✓ Event-driven reminders scheduler zero-idle-timer behaviour verified');
    } finally {
        Module.prototype.require = origRequire;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

// 3. Verify clock.js schedules minute-aligned ticks in datetime mode and pauses when hidden/disabled
{
    const scheduledDelays = [];
    const ctx = {
        Date,
        document: {
            hidden: false,
            getElementById: () => null,
            addEventListener: () => {}
        },
        window: {},
        setTimeout: (_fn, ms) => { scheduledDelays.push(ms); return scheduledDelays.length; },
        clearTimeout: () => {}
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(rootDir, 'modules/clock.js'), 'utf8').replace(/export /g, ''), ctx);

    ctx.initClock();
    assert(scheduledDelays.length === 1 && scheduledDelays[0] <= 60000, 'initClock in datetime mode must schedule minute-aligned timeout');
    ctx.setClockVisibility(false, { persist: false });
    const countWhenDisabled = scheduledDelays.length;
    ctx.updateClockUI();
    assert.equal(scheduledDelays.length, countWhenDisabled, 'Disabled clock must not schedule timers');
    console.log('✓ Minute-aligned and visibility-aware clock scheduling verified');
}

// 4. Verify memoryWatcher per-PID cooldown prevents 60s global.gc() loops
{
    const { initializeMemoryWatcher } = require('../main/systemIpc.js');
    const origSetInterval = global.setInterval;
    let tickFn = null;
    global.setInterval = (fn) => { tickFn = fn; return { unref: () => {} }; };
    let sends = 0;
    try {
        initializeMemoryWatcher({
            getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: () => { sends += 1; } } }),
            app: { getAppMetrics: () => [{ pid: 9001, type: 'Tab', memory: { residentSet: 300 * 1024 } }] },
            webContents: {
                getAllWebContents: () => [
                    { isDestroyed: () => false, getType: () => 'webview', isFocused: () => true, getOSProcessId: () => 9000 },
                    { isDestroyed: () => false, getType: () => 'webview', isFocused: () => false, getOSProcessId: () => 9001 }
                ]
            },
            config: { loadBrowserConfig: () => ({ tab_sleep_timeout_minutes: 15 }) },
            pidCooldownMs: 600_000
        });
        tickFn();
        tickFn();
        tickFn();
        assert.equal(sends, 1, 'Memory watcher must enforce per-PID cooldown instead of firing every tick');
        console.log('✓ Memory watcher per-PID cooldown verified');
    } finally {
        global.setInterval = origSetInterval;
    }
}

// 5. Verify cross-platform hardware-adaptive Chromium profile, manual overrides, and UI alignment
{
    const { DEFAULT_CONFIG, validateConfigPatch, computeAdaptiveEngineProfile } = require('../main/config.js');
    const mainSrc = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');

    assert(!mainSrc.includes("'disable-battery-saver'"), 'main.js must not disable battery saver unconditionally');
    assert(!mainSrc.includes("'add-delay-to-background-timer-tasks'"), 'main.js must not pass invalid Chromium switch');

    assert.equal(DEFAULT_CONFIG.process_limit, 'auto', 'Default process_limit must be auto');
    const autoPatch = validateConfigPatch({ process_limit: 'auto' });
    assert.deepStrictEqual(autoPatch.rejected, [], 'process_limit auto must be accepted');
    assert.equal(autoPatch.clean.process_limit, 'auto');

    const low = computeAdaptiveEngineProfile({ totalMemBytes: 4 * 1024 ** 3, cpuCount: 2, platform: 'linux', cfg: { process_limit: 'auto' } });
    const mid = computeAdaptiveEngineProfile({ totalMemBytes: 8 * 1024 ** 3, cpuCount: 4, platform: 'win32', cfg: { process_limit: 'auto' } });
    const high = computeAdaptiveEngineProfile({ totalMemBytes: 32 * 1024 ** 3, cpuCount: 16, platform: 'darwin', cfg: { process_limit: 'auto' } });
    const manualFourLow = computeAdaptiveEngineProfile({ totalMemBytes: 4 * 1024 ** 3, cpuCount: 2, platform: 'linux', cfg: { process_limit: 4 } });
    const manualFourHigh = computeAdaptiveEngineProfile({ totalMemBytes: 32 * 1024 ** 3, cpuCount: 16, platform: 'linux', cfg: { process_limit: 4 } });
    const customSix = computeAdaptiveEngineProfile({ totalMemBytes: 4 * 1024 ** 3, cpuCount: 2, platform: 'linux', cfg: { process_limit: 6 } });

    assert.equal(low.tier, 'low');
    assert.equal(low.gpuMemMb, 256);
    assert.equal(low.processLimit, 2);
    assert.equal(mid.tier, 'balanced');
    assert.equal(mid.gpuMemMb, 512);
    assert.equal(mid.processLimit, 4);
    assert.equal(high.tier, 'high');
    assert.equal(high.gpuMemMb, 1024);
    assert.equal(high.processLimit, 8);
    assert.equal(manualFourLow.processLimit, 4, 'Manual process_limit 4 must not be overridden on low RAM');
    assert.equal(manualFourHigh.processLimit, 4, 'Manual process_limit 4 must not be overridden on high RAM');
    assert.equal(customSix.processLimit, 6, 'Explicit user process_limit must be respected');

    const Module = require('node:module');
    const origRequire = Module.prototype.require;
    Module.prototype.require = function(id) {
        if (id === 'electron') {
            return {
                app: { getPath: () => os.tmpdir() },
                dialog: {},
                Menu: { buildFromTemplate: (t) => t },
                MenuItem: function() {},
                shell: {},
                clipboard: {},
                session: {}
            };
        }
        return origRequire.apply(this, arguments);
    };
    try {
        delete require.cache[require.resolve('../main/contextMenus.js')];
        const { buildSettingsSubmenu } = require('../main/contextMenus.js');

        const autoMenu = buildSettingsSubmenu({ process_limit: 'auto', disable_gpu: false, ignore_gpu_blocklist: false });
        const autoProcItem = autoMenu.find(item => item.label === 'Renderer Process Limit');
        assert(autoProcItem && Array.isArray(autoProcItem.submenu), 'F1 Quick Settings must include Renderer Process Limit submenu');
        const autoRadio = autoProcItem.submenu.find(item => item.label && item.label.startsWith('Auto (Adaptive:'));
        assert(autoRadio && autoRadio.checked === true, 'F1 Quick Settings must check Auto when process_limit is auto');

        for (const num of [1, 2, 3, 4, 5, 6, 8]) {
            assert(autoProcItem.submenu.some(item => item.label && item.label.startsWith(`Limit to ${num} `)), `F1 Quick Settings must expose limit ${num}`);
        }

        const menuFour = buildSettingsSubmenu({ process_limit: 4, disable_gpu: false });
        const procFour = menuFour.find(item => item.label === 'Renderer Process Limit').submenu;
        assert.equal(procFour.find(item => item.label === 'Limit to 4 processes').checked, true, 'F1 Quick Settings must check 4 when process_limit is 4');

        const menuEight = buildSettingsSubmenu({ process_limit: 8, disable_gpu: false });
        const procEight = menuEight.find(item => item.label === 'Renderer Process Limit').submenu;
        assert.equal(procEight.find(item => item.label === 'Limit to 8 processes').checked, true, 'F1 Quick Settings must check 8 when process_limit is 8');
    } finally {
        Module.prototype.require = origRequire;
    }

    const prefsHtml = fs.readFileSync(path.join(rootDir, 'templates/preferences.html'), 'utf8');
    const prefsJs = fs.readFileSync(path.join(rootDir, 'modules/overlays/preferences.js'), 'utf8');
    assert(prefsHtml.includes('value="auto"'), 'preferences.html must include Auto option');
    assert(prefsHtml.includes('value="6"') && prefsHtml.includes('value="8"'), 'preferences.html must include 6 and 8 process options');
    assert(prefsHtml.includes('setting-ignore-gpu-blocklist-toggle'), 'preferences.html must include GPU blocklist override toggle');
    assert(prefsJs.includes('setting-ignore-gpu-blocklist-toggle'), 'preferences.js must wire GPU blocklist override toggle');
    assert(prefsJs.includes('getAdaptiveEngineProfile'), 'preferences.js must query adaptive engine profile');

    console.log('✓ Cross-platform adaptive Chromium profile, manual overrides, and UI alignment verified');
}

console.log('All Phase 3 fanless compositing and timer optimisation tests passed!');
