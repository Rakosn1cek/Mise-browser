// tests/release-signing-workflow.test.js
// Regression tests verifying Linux keyless signing, SLSA provenance, SBOM workflow, and docs

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise release signing and SBOM workflow tests...');

const rootDir = path.resolve(__dirname, '..');
const releaseYml = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'release.yml'), 'utf8');
const securityMd = fs.readFileSync(path.join(rootDir, 'SECURITY.md'), 'utf8');
const docsSecurityMd = fs.readFileSync(path.join(rootDir, 'docs', 'guide', 'security-policy.md'), 'utf8');
const docsDownloadsMd = fs.readFileSync(path.join(rootDir, 'docs', 'downloads.md'), 'utf8');

// 1. Workflow permissions and signing/attestation/SBOM steps
const publishIdx = releaseYml.indexOf('\n  publish:');
assert(publishIdx !== -1, 'release.yml must define a publish job');
const publishJob = releaseYml.slice(publishIdx);

assert(publishJob.includes('id-token: write'), 'publish job must grant id-token: write');
assert(publishJob.includes('attestations: write'), 'publish job must grant attestations: write');
assert(publishJob.includes('anchore/sbom-action'), 'publish job must generate an SBOM via anchore/sbom-action');
assert(publishJob.includes('mise-browser-sbom.spdx.json'), 'publish job must emit mise-browser-sbom.spdx.json');
assert(publishJob.includes('sigstore/cosign-installer'), 'publish job must install Cosign');
assert(publishJob.includes('cosign sign-blob --yes --bundle'), 'publish job must sign artefacts with keyless Cosign bundles');
assert(publishJob.includes('actions/attest-build-provenance'), 'publish job must attest build provenance');
assert(publishJob.includes('release-assets/*.AppImage'), 'provenance attestation must cover .AppImage');
assert(publishJob.includes('release-assets/*.tar.gz'), 'provenance attestation must cover .tar.gz');
assert(publishJob.includes('release-assets/SHA256SUMS.txt'), 'provenance attestation must cover SHA256SUMS.txt');

assert(!releaseYml.includes('RELEASE_GPG_PRIVATE_KEY'), 'release.yml must not use CI-hosted GPG private keys');
assert(!/\bgpg\b/i.test(releaseYml), 'release.yml must not invoke gpg');
console.log('✓ release.yml permissions, Cosign, SLSA provenance, SBOM, and no-GPG checks passed');

// 2. Documentation synchronisation checks
for (const [label, content] of [
    ['SECURITY.md', securityMd],
    ['docs/guide/security-policy.md', docsSecurityMd],
    ['docs/downloads.md', docsDownloadsMd]
]) {
    assert(content.includes('gh attestation verify'), `${label} must document gh attestation verify`);
    assert(content.includes('cosign verify-blob'), `${label} must document cosign verify-blob`);
    assert(content.includes('mise-browser-sbom.spdx.json'), `${label} must document mise-browser-sbom.spdx.json`);
    assert(!content.includes('—'), `${label} must not contain em-dashes`);
}
console.log('✓ SECURITY.md, docs/guide/security-policy.md, and docs/downloads.md verification docs passed');
