// tests/security-egress-doc.test.js
// Drift-guard tests ensuring all hardcoded outbound endpoints remain documented in SECURITY.md and docs

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise security egress documentation drift-guard tests...');

const rootDir = path.resolve(__dirname, '..');
const securityMd = fs.readFileSync(path.join(rootDir, 'SECURITY.md'), 'utf8');
const docsSecurityMd = fs.readFileSync(path.join(rootDir, 'docs', 'guide', 'security-policy.md'), 'utf8');

const EGRESS_SECTION_HEADING = 'Network Egress & External Endpoints';
const ZERO_EGRESS_PHRASE = 'zero telemetry';

// 1. Both documents include the Network Egress section and zero-egress confirmation
for (const [label, content] of [
    ['SECURITY.md', securityMd],
    ['docs/guide/security-policy.md', docsSecurityMd]
]) {
    assert(content.includes(EGRESS_SECTION_HEADING), `${label} must include "${EGRESS_SECTION_HEADING}"`);
    assert(content.toLowerCase().includes(ZERO_EGRESS_PHRASE), `${label} must include zero-egress confirmation`);

    const sectionStart = content.indexOf(EGRESS_SECTION_HEADING);
    const nextRule = content.indexOf('***', sectionStart);
    const egressSection = nextRule === -1 ? content.slice(sectionStart) : content.slice(sectionStart, nextRule);
    const egressWithoutTableSep = egressSection.replace(/^\s*\|[\s:|-]+\|\s*$/gm, '');
    assert(!egressWithoutTableSep.includes('—') && !egressWithoutTableSep.includes('--'), `${label} egress section must not contain double dashes`);
}
console.log('✓ SECURITY.md and docs/guide/security-policy.md contain the Network Egress section without double dashes');

// 2. Scan source files for hardcoded https:// hostnames and verify documentation coverage
const sourceFiles = [
    'main/threatShield.js',
    'main/dohResolver.js',
    'main/translationProviders.js',
    'main/updater.js',
    'adblocker-build.js',
    'main/sentinel/intel.js',
    'main/sentinel/supplyChain/registryCheck.js',
    'main/sentinel/remote.js',
    'main/security/sponsorBlock.js'
];

const discoveredHosts = new Set(['api.github.com']);
const urlRegex = /https:\/\/([a-z0-9.-]+)/gi;

for (const relPath of sourceFiles) {
    const src = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
    let match;
    while ((match = urlRegex.exec(src)) !== null) {
        discoveredHosts.add(match[1].toLowerCase());
    }
}

assert(discoveredHosts.size >= 15, `Expected at least 15 outbound hosts, found ${discoveredHosts.size}`);

for (const host of discoveredHosts) {
    assert(securityMd.includes(host), `SECURITY.md must document outbound host "${host}"`);
    assert(docsSecurityMd.includes(host), `docs/guide/security-policy.md must document outbound host "${host}"`);
}
console.log(`✓ All ${discoveredHosts.size} hardcoded outbound hosts are documented in SECURITY.md and docs/guide/security-policy.md`);
