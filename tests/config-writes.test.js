// tests/config-writes.test.js
// Verifies atomic config.json persistence, default schema hydration, and corrupt backup recovery

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const config = require('../main/config');

console.log('Running Mise atomic configuration write tests...');

const rootDir = path.join(__dirname, '..');
const mainCode = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
const configCode = fs.readFileSync(path.join(rootDir, 'main', 'config.js'), 'utf8');
const atomicCode = fs.readFileSync(path.join(rootDir, 'main', 'atomicFile.js'), 'utf8');

// 1. Ensure config.json writes route exclusively through writeConfigFile and atomicWriteFileSync
assert.equal((mainCode + configCode).match(/(writeFileSync|writeFile)\(CONFIG_PATH/g), null);
assert.match(configCode, /function writeConfigFile\(cfg[\s\S]*?atomicWriteFileSync\(targetPath/);
assert.match(atomicCode, /function atomicWriteFileSync\(targetPath[\s\S]*?renameSync\(tmpPath, targetPath\)/);
console.log('✓ Atomic config write routing verified');

// 2. Round-trip atomic write and schema defaults in an isolated temp directory
{
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-cfg-rw-'));
    const cfgPath = path.join(tmpDir, 'config.json');
    try {
        config.writeConfigFile({ theme: 'light', tab_sleep_timeout_minutes: 20 }, cfgPath);
        assert.equal(fs.existsSync(cfgPath), true);

        const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        assert.equal(raw.theme, 'light');
        assert.equal(raw.tab_sleep_timeout_minutes, 20);

        const hydrated = config.loadBrowserConfig(tmpDir, cfgPath);
        assert.equal(hydrated.theme, 'light');
        assert.equal(hydrated.spellchecker_language, 'en-GB');
        assert.ok(hydrated.theme_colors.dark.accent);
        console.log('✓ Atomic write round-trip and default schema hydration verified');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

// 3. Corrupt config recovery preserves a single backup and restores defaults
{
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-cfg-corrupt-'));
    const cfgPath = path.join(tmpDir, 'config.json');
    try {
        fs.writeFileSync(cfgPath, '{invalid-json', 'utf8');
        const recovered = config.loadBrowserConfig(tmpDir, cfgPath);
        assert.equal(recovered.theme, 'dark');
        assert.equal(recovered.spellchecker_language, 'en-GB');

        const backups = fs.readdirSync(tmpDir).filter((n) => n.startsWith('config.json.corrupt-'));
        assert.equal(backups.length, 1);
        assert.equal(fs.readFileSync(path.join(tmpDir, backups[0]), 'utf8'), '{invalid-json');

        config.loadBrowserConfig(tmpDir, cfgPath);
        const backupsAfter = fs.readdirSync(tmpDir).filter((n) => n.startsWith('config.json.corrupt-'));
        assert.equal(backupsAfter.length, 1);
        console.log('✓ Corrupt config backup preservation verified');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

console.log('All Mise atomic configuration write tests passed.');
