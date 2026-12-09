// modules/overlays/sentinelSocialGuard.js
// Trusted host-chrome coaching card for Mise Sentinel v3 Social Guard (100% textContent)

import { openSecurityConsole } from './securityConsole.js';

function clearElement(el) {
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);
}

function makeTextEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
}

export function createSocialGuardCardController(deps = {}) {
    const doc = deps.doc !== undefined ? deps.doc : (typeof document !== 'undefined' ? document : null);
    const getContainer = deps.getContainer || (() => (doc ? doc.getElementById('webview-container') : null));
    const openConsole = deps.openConsole || ((opts) => openSecurityConsole(opts));
    const allowCopy = deps.allowCopy || ((token) => {
        if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.sentinelAllowClipboardCopy === 'function') {
            return window.miseAPI.sentinelAllowClipboardCopy({ token });
        }
        return Promise.resolve({ copied: false });
    });
    const allowOrigin = deps.allowOrigin || ((origin) => {
        if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.sentinelAllowSocialOrigin === 'function') {
            return window.miseAPI.sentinelAllowSocialOrigin({ origin });
        }
        return Promise.resolve({ allowed: false });
    });

    let cardEl = null;
    let keyListenerBound = false;

    function dismiss() {
        if (cardEl) {
            cardEl.style.display = 'none';
            clearElement(cardEl);
        }
    }

    function ensureCard() {
        if (!doc) return null;
        if (cardEl && cardEl.isConnected) return cardEl;
        const container = getContainer();
        if (!container) return null;

        let existing = doc.getElementById('SentinelSocialGuardCard');
        if (!existing) {
            existing = doc.createElement('div');
            existing.id = 'SentinelSocialGuardCard';
            existing.className = 'sentinel-social-guard-card';
            existing.setAttribute('role', 'alertdialog');
            existing.setAttribute('aria-modal', 'false');
            existing.setAttribute('aria-label', 'Mise Sentinel Social Guard Alert');
            container.appendChild(existing);
        }
        cardEl = existing;

        if (!keyListenerBound) {
            keyListenerBound = true;
            doc.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && cardEl && cardEl.style.display !== 'none') {
                    dismiss();
                }
            });
        }
        return cardEl;
    }

    function show(result = {}, actions = {}) {
        const card = ensureCard();
        if (!card) return;
        clearElement(card);

        const isCleared = result.action === 'cleared';
        const isNotice = result.action === 'notice' || result.status === 'notice';
        const severityClass = isCleared ? 'blocked' : (isNotice ? 'notice' : 'warning');
        const badgeText = result.badgeLabel || (isCleared ? 'CLICKFIX BLOCKED' : (isNotice ? 'NOTICE' : 'CLIPBOARD WARNING'));
        card.className = `sentinel-social-guard-card ${severityClass}`;

        const header = doc.createElement('div');
        header.className = 'sentinel-sg-header';
        header.appendChild(makeTextEl('span', `sentinel-sg-badge ${severityClass}`, badgeText));
        header.appendChild(makeTextEl('span', 'sentinel-sg-origin', result.origin || 'Untrusted Page'));

        const closeBtn = makeTextEl('button', 'sentinel-sg-close', '×');
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', 'Dismiss alert');
        closeBtn.addEventListener('click', () => dismiss());
        header.appendChild(closeBtn);
        card.appendChild(header);

        card.appendChild(makeTextEl('div', 'sentinel-sg-summary', result.summary || 'Suspicious command copied to your clipboard.'));

        const findings = Array.isArray(result.findings) ? result.findings : [];
        const seRules = findings.filter((f) => f && typeof f.ruleId === 'string' && f.ruleId.startsWith('SENTINEL-SE-'));
        if (seRules.length > 0) {
            const rulesRow = doc.createElement('div');
            rulesRow.className = 'sentinel-sg-rules';
            for (let i = 0; i < seRules.length; i += 1) {
                rulesRow.appendChild(makeTextEl('span', 'sentinel-sg-rule-tag', seRules[i].ruleId));
            }
            card.appendChild(rulesRow);
        }

        if (result.commandPreview) {
            const pre = makeTextEl('pre', 'sentinel-sg-preview', result.commandPreview);
            card.appendChild(pre);
        }

        const statusLine = makeTextEl('div', 'sentinel-sg-status', '');
        statusLine.style.display = 'none';
        card.appendChild(statusLine);

        const btnRow = doc.createElement('div');
        btnRow.className = 'sentinel-sg-actions';

        const primaryLabel = result.escapeAction ? 'Exit Fullscreen & Close Tab' : 'Leave Safely';
        const leaveBtn = makeTextEl('button', 'sentinel-sg-btn primary', primaryLabel);
        leaveBtn.type = 'button';
        leaveBtn.addEventListener('click', () => {
            dismiss();
            if (result.escapeAction && typeof actions.onEscape === 'function') {
                actions.onEscape();
            } else if (typeof actions.onLeave === 'function') {
                actions.onLeave();
            }
        });
        btnRow.appendChild(leaveBtn);

        if (result.overrideToken) {
            const copyAnywayBtn = makeTextEl('button', 'sentinel-sg-btn', 'Copy Anyway');
            copyAnywayBtn.type = 'button';
            copyAnywayBtn.addEventListener('click', async () => {
                copyAnywayBtn.disabled = true;
                const res = await allowCopy(result.overrideToken);
                statusLine.style.display = 'block';
                if (res && res.copied) {
                    statusLine.textContent = 'Original command restored to clipboard.';
                } else {
                    statusLine.textContent = 'Override expired. Copy from page again if needed.';
                }
            });
            btnRow.appendChild(copyAnywayBtn);
        }

        if (result.allowOriginOption && result.origin) {
            const allowSiteBtn = makeTextEl('button', 'sentinel-sg-btn', 'Allow for this site');
            allowSiteBtn.type = 'button';
            allowSiteBtn.addEventListener('click', async () => {
                allowSiteBtn.disabled = true;
                await allowOrigin(result.origin);
                dismiss();
            });
            btnRow.appendChild(allowSiteBtn);
        }

        if (result.report) {
            const inspectBtn = makeTextEl('button', 'sentinel-sg-btn', 'Inspect');
            inspectBtn.type = 'button';
            inspectBtn.addEventListener('click', () => {
                dismiss();
                openConsole({ report: result.report, tab: 'report' });
            });
            btnRow.appendChild(inspectBtn);
        }

        const dismissBtn = makeTextEl('button', 'sentinel-sg-btn', 'Dismiss');
        dismissBtn.type = 'button';
        dismissBtn.addEventListener('click', () => dismiss());
        btnRow.appendChild(dismissBtn);

        card.appendChild(btnRow);
        card.style.display = 'flex';
        leaveBtn.focus();
    }

    return {
        show,
        dismiss
    };
}

let defaultController = null;

function getDefaultController() {
    if (!defaultController) defaultController = createSocialGuardCardController();
    return defaultController;
}

export function showSocialGuardCard(result, actions) {
    return getDefaultController().show(result, actions);
}

export function dismissSocialGuardCard() {
    if (defaultController) defaultController.dismiss();
}
