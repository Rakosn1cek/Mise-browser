// tests/sentinel-cdr-sanitiser.test.js
// Regression tests for SVG CDR attribute and URI sanitisation

'use strict';

const assert = require('node:assert/strict');
const { sanitiseBuffer } = require('../main/sentinel/cdr/sanitiser');

function sanitiseSvgString(svg) {
    const res = sanitiseBuffer(Buffer.from(svg, 'utf8'), { fileName: 'sample.svg' });
    return {
        ...res,
        text: res.cleanBuffer.toString('utf8')
    };
}

// 1. Clean SVG passes through unchanged
const cleanSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24"><rect x="2" y="2" width="20" height="20" /></svg>';
const cleanRes = sanitiseSvgString(cleanSvg);
assert.equal(cleanRes.supported, true);
assert.equal(cleanRes.changed, false);
assert.equal(cleanRes.removedItems.length, 0);
assert.equal(cleanRes.text, cleanSvg);

// 2. Inline event handlers and nested re-assembly attempts are stripped
const eventSvg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect onclick=\'alert(2)\' on onclick="alert(3)"="x" width="10" /></svg>';
const eventRes = sanitiseSvgString(eventSvg);
assert.equal(eventRes.changed, true);
assert.ok(eventRes.removedItems.includes('svg:inline-event'));
assert.equal(/\bon[a-z]+\s*=/i.test(eventRes.text), false);
assert.ok(eventRes.text.includes('width="10"'));
assert.ok(eventRes.text.includes('/>'));

// 3. Dangerous URIs across javascript:, vbscript:, all data: subtypes, and HTML entities are stripped
const uriSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
    '<a href="javascript:alert(1)">a</a>',
    '<a xlink:href="vbscript:msgbox(1)">b</a>',
    '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">c</a>',
    '<a href="data:application/xhtml+xml;base64,PGh0bWwvPg==">d</a>',
    '<image href="data:text/javascript,alert(1)" />',
    '<image src="&#x64;ata:image/svg+xml;base64,PHN2Zy8+" />',
    '<style>.a { background: url(data:image/svg+xml;base64,PHN2Zy8+); }</style>',
    '</svg>'
].join('');
const uriRes = sanitiseSvgString(uriSvg);
assert.equal(uriRes.changed, true);
assert.ok(uriRes.removedItems.includes('svg:dangerous-uri'));
assert.ok(uriRes.removedItems.includes('svg:style-uri'));
assert.equal(/javascript:|vbscript:|data:/i.test(uriRes.text), false);

// 4. Safe attributes and safe HTTPS links are preserved
const safeAttrSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><a href="https://example.org" title="onload note"><circle cx="5" cy="5" r="4" /></a></svg>';
const safeAttrRes = sanitiseSvgString(safeAttrSvg);
assert.equal(safeAttrRes.changed, false);
assert.equal(safeAttrRes.text, safeAttrSvg);

console.log('✓ Mise Sentinel CDR sanitiser tests verified');
