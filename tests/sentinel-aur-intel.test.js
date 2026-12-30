// tests/sentinel-aur-intel.test.js
// Regression tests for AUR package intelligence (orphaned, out-of-date, recent adoption) and receipts

'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

async function runTests() {
    const { createIntelClient, RECENT_ADOPTION_DAYS } = require('../main/sentinel/intel');
    const { buildAuditReceipt } = require('../main/sentinel/receipts');

    assert.strictEqual(RECENT_ADOPTION_DAYS, 14);

    const fixedNowMs = Date.UTC(2026, 11, 30, 12, 0, 0);
    const threeDaysAgoSec = Math.floor((fixedNowMs - 3 * 24 * 60 * 60 * 1000) / 1000);
    const sixtyDaysAgoSec = Math.floor((fixedNowMs - 60 * 24 * 60 * 60 * 1000) / 1000);
    const outOfDateSec = Math.floor(Date.UTC(2026, 11, 20, 0, 0, 0) / 1000);

    // 1. Orphaned + Out-of-Date package
    {
        const client = createIntelClient({
            now: () => fixedNowMs,
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    results: [{
                        Name: 'orphan-pkg',
                        PackageBase: 'orphan-pkg',
                        Maintainer: null,
                        Submitter: 'alice',
                        OutOfDate: outOfDateSec,
                        LastModified: sixtyDaysAgoSec
                    }]
                })
            })
        });
        const res = await client.checkPackageIntel([{ ecosystem: 'AUR', name: 'orphan-pkg' }], {
            enabled: true,
            isPrivate: false
        });
        assert.strictEqual(res.executed, true);
        assert.strictEqual(res.aurMeta.maintainer, null);
        assert.strictEqual(res.aurMeta.outOfDate, '2026-12-20');
        assert.strictEqual(res.aurMeta.commitLogUrl, 'https://aur.archlinux.org/cgit/aur.git/log/?h=orphan-pkg');
        assert.ok(res.findings.some((f) => f.ruleId === 'SENTINEL-INTEL-AUR-001' && f.severity === 'Medium'));
        assert.ok(res.findings.some((f) => f.ruleId === 'SENTINEL-INTEL-AUR-002' && f.severity === 'Low' && f.explanation.includes('2026-12-20')));
        assert.strictEqual(res.findings.some((f) => f.ruleId === 'SENTINEL-INTEL-AUR-003'), false);
    }

    // 2. Recently adopted package (Maintainer !== Submitter and LastModified <= 14 days)
    {
        const client = createIntelClient({
            now: () => fixedNowMs,
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    results: [{
                        Name: 'adopted-pkg',
                        PackageBase: 'adopted-pkg-base',
                        Maintainer: 'bob',
                        Submitter: 'alice',
                        OutOfDate: null,
                        LastModified: threeDaysAgoSec
                    }]
                })
            })
        });
        const res = await client.checkPackageIntel([{ ecosystem: 'AUR', name: 'adopted-pkg' }], {
            enabled: true,
            isPrivate: false
        });
        const adoption = res.findings.find((f) => f.ruleId === 'SENTINEL-INTEL-AUR-003');
        assert.ok(adoption, 'Recent maintainer adoption must emit SENTINEL-INTEL-AUR-003');
        assert.strictEqual(adoption.severity, 'Low');
        assert.ok(adoption.explanation.includes('https://aur.archlinux.org/cgit/aur.git/log/?h=adopted-pkg-base'));
        assert.strictEqual(res.aurMeta.commitLogUrl, 'https://aur.archlinux.org/cgit/aur.git/log/?h=adopted-pkg-base');
    }

    // 3. Old adoption (Maintainer !== Submitter, LastModified > 14 days) should NOT trigger SENTINEL-INTEL-AUR-003
    {
        const client = createIntelClient({
            now: () => fixedNowMs,
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    results: [{
                        Name: 'mature-pkg',
                        PackageBase: 'mature-pkg',
                        Maintainer: 'bob',
                        Submitter: 'alice',
                        OutOfDate: null,
                        LastModified: sixtyDaysAgoSec
                    }]
                })
            })
        });
        const res = await client.checkPackageIntel([{ ecosystem: 'AUR', name: 'mature-pkg' }], {
            enabled: true,
            isPrivate: false
        });
        assert.strictEqual(res.findings.length, 0);
        assert.strictEqual(res.aurMeta.maintainer, 'bob');
    }

    // 4. Private Mode blocks outbound AUR RPC calls completely
    {
        let called = false;
        const client = createIntelClient({
            now: () => fixedNowMs,
            fetchImpl: async () => {
                called = true;
                return { ok: true, status: 200, json: async () => ({ results: [] }) };
            }
        });
        const res = await client.checkPackageIntel([{ ecosystem: 'AUR', name: 'yay-bin' }], {
            enabled: true,
            isPrivate: true
        });
        assert.strictEqual(called, false, 'Private Mode must not invoke fetchImpl');
        assert.strictEqual(res.executed, false);
        assert.strictEqual(res.aurMeta, null);
    }

    // 5. Audit Receipt includes AUR Commit Log when not Private, and omits in Private Mode
    {
        const sampleReport = {
            fileName: 'PKGBUILD',
            format: 'PKGBUILD',
            verdict: 'clean',
            score: 0,
            findings: [],
            aurMeta: {
                commitLogUrl: 'https://aur.archlinux.org/cgit/aur.git/log/?h=adopted-pkg'
            }
        };
        const standardReceipt = buildAuditReceipt(sampleReport, { isPrivate: false });
        assert.ok(standardReceipt.content.includes('| AUR Commit Log | `https://aur.archlinux.org/cgit/aur.git/log/?h=adopted-pkg` |'));

        const privateReceipt = buildAuditReceipt(sampleReport, { isPrivate: true });
        assert.strictEqual(privateReceipt.content.includes('AUR Commit Log'), false);
    }

    // 6. Line budgets
    const countLines = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/).length;
    assert.ok(countLines('main/sentinel/index.js') < 150, 'main/sentinel/index.js exceeded 150-line budget');
    assert.ok(countLines('main.js') < 600, 'main.js exceeded 600-line budget');
    assert.ok(countLines('renderer.js') < 280, 'renderer.js exceeded 280-line budget');
    assert.ok(countLines('index.html') < 260, 'index.html exceeded 260-line budget');

    console.log('All sentinel-aur-intel checks passed.');
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
