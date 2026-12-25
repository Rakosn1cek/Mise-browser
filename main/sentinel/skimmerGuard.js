// main/sentinel/skimmerGuard.js
// Local zero-telemetry live form-skimmer (Magecart) heuristic for Mise Sentinel v4.2

'use strict';

const { extractRegistrableDomain } = require('./domainGuard');

const MAX_EXFIL_WINDOW_MS = 2500;
const EXFIL_METHODS = new Set(['POST', 'PUT', 'PATCH', 'BEACON']);

const KNOWN_PAYMENT_PROCESSORS = new Set([
    'stripe.com',
    'paypal.com',
    'adyen.com',
    'braintreegateway.com',
    'squareup.com',
    'square.com',
    'checkout.com',
    'klarna.com',
    'gocardless.com',
    'apple.com',
    'google.com'
]);

function extractHostname(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
    try {
        const parsed = new URL(rawUrl.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
        return parsed.hostname.toLowerCase().replace(/\.$/, '');
    } catch {
        return '';
    }
}

/**
 * Evaluate whether an outbound request immediately after sensitive input looks like form-skimming.
 * @param {object} payload
 */
function evaluateFormSkimmerSignal(payload = {}) {
    if (payload.hasPasswordOrPaymentInput !== true) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const elapsedMs = Number(payload.elapsedMs);
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > MAX_EXFIL_WINDOW_MS) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const pageHost = extractHostname(payload.origin || payload.pageOrigin || payload.url);
    const targetHost = extractHostname(payload.targetUrl);
    if (!pageHost || !targetHost) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const pageReg = extractRegistrableDomain(pageHost);
    const targetReg = extractRegistrableDomain(targetHost);
    if (!pageReg || !targetReg || pageReg === targetReg || KNOWN_PAYMENT_PROCESSORS.has(targetReg)) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const method = String(payload.method || 'GET').trim().toUpperCase();
    const isMutatingOrBeacon = EXFIL_METHODS.has(method);
    const isSensitiveGet = method === 'GET' && payload.hasSensitivePayloadHint === true;
    if (!isMutatingOrBeacon && !isSensitiveGet) {
        return { status: 'clean', action: 'allow', findings: [] };
    }

    const finding = {
        ruleId: 'SENTINEL-SE-013',
        name: 'Suspected Live Form-Skimmer (Magecart) Cross-Origin Dispatch',
        category: 'form-skimmer',
        severity: 'Critical',
        stage: 'exfiltration',
        line: 1,
        explanation: `Page at ${pageHost} dispatched a ${method} request to unrelated third-party host ${targetHost} ${Math.round(elapsedMs)} ms after password or payment input.`,
        snippet: `${method} -> ${targetHost}`,
        suppressed: false
    };

    return {
        status: 'warning',
        action: 'warn',
        origin: pageHost,
        targetHost,
        findings: [finding],
        summary: `Suspected form-skimmer on ${pageHost}: ${method} to ${targetHost} immediately after sensitive input.`
    };
}

module.exports = {
    MAX_EXFIL_WINDOW_MS,
    KNOWN_PAYMENT_PROCESSORS,
    evaluateFormSkimmerSignal
};
