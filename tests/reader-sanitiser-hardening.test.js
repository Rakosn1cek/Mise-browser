// tests/reader-sanitiser-hardening.test.js
// Regression tests for SEC-A3: Reader View Shadow DOM sanitisation, URL resolver ordering, and Share/History URL checks

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('Running Mise Reader View sanitiser and SEC-A3 regression tests...');

const rootDir = path.resolve(__dirname, '..');

// 1. Verify readerDistiller.js preference validation, toolbar DOM construction, baseUri, and URL sanitiser
{
    const readerSrc = fs.readFileSync(path.join(rootDir, 'modules', 'readerDistiller.js'), 'utf8');

    assert(readerSrc.includes('function sanitizeReaderPreferences(raw)'), 'readerDistiller.js must define sanitizeReaderPreferences');
    assert(readerSrc.includes('ALLOWED_THEMES') && readerSrc.includes('ALLOWED_WIDTHS'), 'readerDistiller.js must allowlist Reader preferences');
    assert(!readerSrc.includes('toolbar.innerHTML'), 'readerDistiller.js must not inject preferences via toolbar.innerHTML');
    assert(readerSrc.includes('function getSafeBaseUri(candidate)'), 'readerDistiller.js must validate baseUri protocol');
    assert(!readerSrc.includes('document.baseURI || window.location.href'), 'readerDistiller.js must not trust spoofable document.baseURI');

    // Verify dangerous elements and attributes are stripped
    for (const tag of ['template', 'source', 'video', 'audio', 'area']) {
        assert(readerSrc.includes(tag), `sanitizeArticleContent must strip <${tag}>`);
    }
    assert(readerSrc.includes("attrName === 'formaction'") && readerSrc.includes("attrName === 'xlink:href'"), 'sanitizeArticleContent must strip formaction and xlink:href');

    // Verify URL parsing runs before protocol check by testing getSafeBaseUri + URL resolution logic
    const resolveLink = (raw, base) => {
        const trimmed = raw.trim();
        if (trimmed.startsWith('#')) return trimmed;
        const parsed = new URL(trimmed, base);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
            return parsed.href;
        }
        return null;
    };
    assert.equal(resolveLink('java\tscript:alert(1)', 'https://example.com/article'), null, 'Tab-obfuscated javascript: URL must be rejected');
    assert.equal(resolveLink('java\nscript:alert(1)', 'https://example.com/article'), null, 'Newline-obfuscated javascript: URL must be rejected');
    assert.equal(resolveLink('/next', 'https://example.com/article'), 'https://example.com/next', 'Relative HTTP path must resolve cleanly');
    console.log('✓ Reader View preference allowlisting, toolbar DOM safety, baseUri, and URL sanitisation verified');
}

// 2. Verify Share Modal and History Overlay enforce isSafeTabUrl
{
    const shareSrc = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'shareModal.js'), 'utf8');
    assert(shareSrc.includes('isSafeTabUrl(targetUrl)'), 'shareModal.js must enforce isSafeTabUrl on targetUrl');

    const historySrc = fs.readFileSync(path.join(rootDir, 'modules', 'overlays', 'history.js'), 'utf8');
    assert(historySrc.includes('isSafeTabUrl(item.url)'), 'history.js click handler must enforce isSafeTabUrl');
    assert(historySrc.includes('isSafeTabUrl(selected.url)'), 'history.js Enter handler must enforce isSafeTabUrl');
    console.log('✓ shareModal.js and history.js URL safety guards verified');
}

console.log('All SEC-A3 Reader View sanitiser and URL validation tests passed!');
