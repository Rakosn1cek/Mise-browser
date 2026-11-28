// modules/overlays/certificateModal.js
// Site Certificate Verification and TLS Inspector modal controller

import { state } from '../state.js';
import { escapeHtml, focusActiveWebview, getWorkspacePartition, showNotificationToast, extractOriginalUrl } from '../utils.js';
import { setTargetUrl, updateSecurityStatus, updateSecurityBadgeActiveState } from '../statusBar.js';
import { mountOverlaySync, ensureOverlayMounted } from '../templateLoader.js';

let activeKeyListener = null;
let copyFeedbackTimer = null;
let currentReport = null;
let currentInspectionTarget = null;

export function isCertificateModalActive() {
    if (typeof document === 'undefined') return false;
    const overlay = document.getElementById('CertificateModalOverlay');
    return !!(overlay && overlay.style.display !== 'none');
}

function resolveActiveTabContext() {
    const currentWS = state?.sessionState?.current_workspace || 'Workspace 1';
    let currentIdx = 0;

    if (typeof document !== 'undefined') {
        const activeListItem = document.querySelector('#TabList li.selected');
        if (activeListItem) {
            currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
            if (currentIdx < 0) currentIdx = 0;
        }
    }

    const activeWv = state?.activeViewsCache?.[currentWS]?.[currentIdx] || null;
    let rawUrl = '';
    if (activeWv && typeof activeWv.getURL === 'function') {
        try {
            rawUrl = activeWv.getURL() || '';
        } catch (_) {}
    }
    if (!rawUrl) {
        rawUrl = state?.sessionState?.workspaces?.[currentWS]?.[currentIdx] || '';
    }

    const resolvedUrl = typeof extractOriginalUrl === 'function' ? extractOriginalUrl(rawUrl) : rawUrl;
    const isPrivate = currentWS === 'Private' || getWorkspacePartition(currentWS) === 'MisePrivateProfile' || Boolean(state?.globalPrivateModeActive);
    const partition = isPrivate ? 'MisePrivateProfile' : getWorkspacePartition(currentWS);

    let webContentsId = null;
    if (activeWv && typeof activeWv.getWebContentsId === 'function') {
        try {
            const id = activeWv.getWebContentsId();
            if (Number.isInteger(id) && id > 0) webContentsId = id;
        } catch (_) {}
    }

    return {
        url: resolvedUrl || '',
        partition,
        isPrivate,
        webContentsId,
        activeWv
    };
}

function getVerdictPresentation(report) {
    const verdict = report?.verdict || 'neutral';
    switch (verdict) {
        case 'verified':
            return { cls: 'verdict-secure', icon: 'fa-solid fa-lock', title: 'Connection Verified & Trusted' };
        case 'local-tls':
            return { cls: 'verdict-local', icon: 'fa-solid fa-shield-halved', title: 'Local Self-Signed TLS' };
        case 'exception-active':
            return { cls: 'verdict-warning', icon: 'fa-solid fa-triangle-exclamation', title: 'TLS Exception Active' };
        case 'custom-root':
            return { cls: 'verdict-warning', icon: 'fa-solid fa-building-shield', title: 'Custom / Local Root CA Detected' };
        case 'untrusted':
        case 'probe-failed':
            return { cls: 'verdict-insecure', icon: 'fa-solid fa-triangle-exclamation', title: 'Certificate Verification Warning' };
        case 'insecure-http':
            return { cls: 'verdict-insecure', icon: 'fa-solid fa-lock-open', title: 'Unencrypted HTTP Connection' };
        case 'local-file':
            return { cls: 'verdict-local', icon: 'fa-solid fa-file-code', title: 'Local File Document' };
        case 'cache-miss-private':
            return { cls: 'verdict-neutral', icon: 'fa-solid fa-user-secret', title: 'Private Profile Verification Prompt' };
        default:
            return { cls: 'verdict-neutral', icon: 'fa-solid fa-circle-info', title: 'Internal or Blank Page' };
    }
}

function safeVal(val, fallback = 'Unavailable') {
    const str = val === undefined || val === null ? '' : String(val).trim();
    return escapeHtml(str || fallback);
}

function renderValidityPill(validity = {}) {
    if (validity.isExpired) {
        return '<span class="cert-expiry-pill expired">Expired</span>';
    }
    if (validity.isNotYetValid) {
        return '<span class="cert-expiry-pill expired">Not yet valid</span>';
    }
    if (typeof validity.daysRemaining === 'number') {
        const cls = validity.daysRemaining <= 14 ? 'soon' : 'ok';
        return `<span class="cert-expiry-pill ${cls}">${validity.daysRemaining}d remaining</span>`;
    }
    return '';
}

export function renderCertificateReport(report) {
    const verdictEl = document.getElementById('CertModalVerdict');
    const verdictIconEl = document.getElementById('CertModalVerdictIcon');
    const verdictTitleEl = document.getElementById('CertModalVerdictTitle');
    const verdictSubtitleEl = document.getElementById('CertModalVerdictSubtitle');
    const sourceBadgeEl = document.getElementById('CertModalSourceBadge');
    const tlsMetaEl = document.getElementById('CertModalTlsMeta');
    const bodyEl = document.getElementById('CertModalBody');
    const reverifyBtn = document.getElementById('CertModalReverifyBtn');
    const copyShaBtn = document.getElementById('CertModalCopyShaBtn');
    const copyPemBtn = document.getElementById('CertModalCopyPemBtn');
    const revokeBtn = document.getElementById('CertModalRevokeBtn');

    if (!bodyEl) return;

    const pres = getVerdictPresentation(report);
    if (verdictEl) verdictEl.className = `cert-modal-verdict ${pres.cls}`;
    if (verdictIconEl) verdictIconEl.className = pres.icon;
    if (verdictTitleEl) verdictTitleEl.textContent = pres.title;
    if (verdictSubtitleEl) {
        const hostPrefix = report?.host ? `${report.host} - ` : '';
        verdictSubtitleEl.textContent = `${hostPrefix}${report?.summary || ''}`;
    }

    if (sourceBadgeEl) {
        if (report?.source === 'live-tls') {
            sourceBadgeEl.textContent = 'Live TLS';
            sourceBadgeEl.style.display = 'inline-block';
        } else if (report?.source === 'chromium-session' || report?.source === 'chromium-error') {
            sourceBadgeEl.textContent = 'Chromium Session';
            sourceBadgeEl.style.display = 'inline-block';
        } else {
            sourceBadgeEl.style.display = 'none';
        }
    }

    if (tlsMetaEl) {
        if (report?.tlsProtocol || report?.tlsCipher) {
            const pills = [];
            if (report.tlsProtocol) pills.push(`<span class="cert-tls-pill">${escapeHtml(report.tlsProtocol)}</span>`);
            if (report.tlsCipher) pills.push(`<span class="cert-tls-pill">${escapeHtml(report.tlsCipher)}</span>`);
            tlsMetaEl.innerHTML = pills.join('');
            tlsMetaEl.style.display = 'flex';
        } else {
            tlsMetaEl.innerHTML = '';
            tlsMetaEl.style.display = 'none';
        }
    }

    const isHttps = report?.scheme === 'https';
    if (reverifyBtn) reverifyBtn.style.display = isHttps ? 'inline-flex' : 'none';
    if (copyShaBtn) copyShaBtn.style.display = report?.crypto?.fingerprint256 ? 'inline-flex' : 'none';
    if (copyPemBtn) copyPemBtn.style.display = report?.pem ? 'inline-flex' : 'none';
    if (revokeBtn) revokeBtn.style.display = report?.isTrustedException ? 'inline-flex' : 'none';

    if (!isHttps || !report?.subject) {
        const extraNote = report?.needsLiveVerification
            ? 'Private Profile never opens background sockets outside Chromium without your explicit request. Click <strong>Re-verify Live</strong> below to inspect the live TLS handshake.'
            : (report?.error ? escapeHtml(report.error) : escapeHtml(report?.summary || 'No TLS certificate is associated with this page.'));
        bodyEl.innerHTML = `<div class="cert-section"><div class="cert-empty-note">${extraNote}</div></div>`;
        return;
    }

    const subj = report.subject || {};
    const iss = report.issuer || {};
    const val = report.validity || {};
    const cry = report.crypto || {};
    const sans = Array.isArray(report.subjectAltNames) ? report.subjectAltNames : [];
    const chain = Array.isArray(report.chain) ? report.chain : [];

    const sanMarkup = sans.length > 0
        ? `<details style="margin-top: 8px;"><summary class="cert-details-toggle">Subject Alternative Names (${sans.length})</summary><div class="cert-san-list">${sans.map(s => `<span class="cert-san-chip">${escapeHtml(s)}</span>`).join('')}</div></details>`
        : '';

    const knownRootLabel = report.isIssuedByKnownRoot === true
        ? 'Yes (Standard Public Root)'
        : (report.isIssuedByKnownRoot === false ? 'No (Local or Custom Root CA)' : 'Not reported');

    const chainMarkup = chain.length > 0
        ? `<div class="cert-section"><details><summary class="cert-details-toggle">Certificate Chain (${chain.length})</summary><div class="cert-chain-list">${chain.map(node => `
            <div class="cert-chain-item">
                <div><span class="cert-chain-role">${escapeHtml(node.role)}</span><strong>${safeVal(node.subjectName)}</strong></div>
                <div class="cert-label" style="margin-top: 2px;">Issued by: ${safeVal(node.issuerName)}</div>
                ${node.fingerprint256 ? `<div class="cert-mono" style="margin-top: 2px; opacity: 0.75;">SHA-256: ${escapeHtml(node.fingerprint256)}</div>` : ''}
            </div>`).join('')}</div></details></div>`
        : '';

    const algoDisplay = [cry.publicKeyAlgorithm, cry.keySize].filter(Boolean).join(' ') || 'Unavailable';

    bodyEl.innerHTML = `
        <div class="cert-section">
            <div class="cert-section-title">Issued To (Subject)</div>
            <div class="cert-grid">
                <span class="cert-label">Common Name</span><span class="cert-value cert-mono">${safeVal(subj.commonName)}</span>
                <span class="cert-label">Organisation</span><span class="cert-value">${safeVal(subj.organization, 'Not specified')}</span>
                ${subj.organizationalUnit ? `<span class="cert-label">Unit</span><span class="cert-value">${escapeHtml(subj.organizationalUnit)}</span>` : ''}
            </div>
            ${sanMarkup}
        </div>
        <div class="cert-section">
            <div class="cert-section-title">Issued By (Issuer)</div>
            <div class="cert-grid">
                <span class="cert-label">Common Name</span><span class="cert-value">${safeVal(iss.commonName)}</span>
                <span class="cert-label">Organisation</span><span class="cert-value">${safeVal(iss.organization, 'Not specified')}</span>
                <span class="cert-label">Known Root CA</span><span class="cert-value">${escapeHtml(knownRootLabel)}</span>
            </div>
        </div>
        <div class="cert-section">
            <div class="cert-section-title">Validity &amp; Cryptography</div>
            <div class="cert-grid">
                <span class="cert-label">Issued On</span><span class="cert-value">${safeVal(val.validFrom)}</span>
                <span class="cert-label">Expires On</span><span class="cert-value">${safeVal(val.validTo)} ${renderValidityPill(val)}</span>
                <span class="cert-label">Public Key</span><span class="cert-value">${escapeHtml(algoDisplay)}</span>
                <span class="cert-label">Serial Number</span><span class="cert-value cert-mono">${safeVal(cry.serialNumber)}</span>
                <span class="cert-label">SHA-256</span><span class="cert-value cert-mono">${safeVal(cry.fingerprint256)}</span>
            </div>
        </div>
        ${chainMarkup}
    `;
}

async function runCertificateInspection(forceLive = false) {
    const target = resolveActiveTabContext();
    currentInspectionTarget = target;

    const verdictTitleEl = document.getElementById('CertModalVerdictTitle');
    const verdictSubtitleEl = document.getElementById('CertModalVerdictSubtitle');
    const bodyEl = document.getElementById('CertModalBody');
    if (verdictTitleEl) verdictTitleEl.textContent = forceLive ? 'Performing Live TLS Handshake...' : 'Inspecting Certificate...';
    if (verdictSubtitleEl) verdictSubtitleEl.textContent = target.url || 'Active tab';
    if (bodyEl && forceLive) {
        bodyEl.innerHTML = '<div class="cert-section"><div class="cert-empty-note"><i class="fa-solid fa-circle-notch fa-spin"></i> Verifying live TLS peer certificate...</div></div>';
    }

    if (!window.miseAPI || typeof window.miseAPI.inspectSiteCertificate !== 'function') {
        renderCertificateReport({ ok: false, scheme: 'unknown', verdict: 'probe-failed', error: 'Certificate inspector API unavailable' });
        return;
    }

    try {
        const report = await window.miseAPI.inspectSiteCertificate({
            url: target.url,
            partition: target.partition,
            webContentsId: target.webContentsId,
            isPrivate: target.isPrivate,
            forceLive
        });
        currentReport = report;
        renderCertificateReport(report);
    } catch (err) {
        renderCertificateReport({
            ok: false,
            scheme: 'https',
            verdict: 'probe-failed',
            error: err?.message || 'Certificate inspection failed'
        });
    }
}

function copyTextWithFeedback(text, btnTextId, defaultLabel, toastMsg) {
    if (!text) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        Promise.resolve(navigator.clipboard.writeText(text)).catch(() => {});
    }
    const labelEl = document.getElementById(btnTextId);
    if (labelEl) {
        labelEl.textContent = 'Copied!';
        if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = setTimeout(() => {
            const el = document.getElementById(btnTextId);
            if (el) el.textContent = defaultLabel;
            copyFeedbackTimer = null;
        }, 1600);
    }
    if (typeof showNotificationToast === 'function') {
        showNotificationToast(toastMsg, 'fa-certificate');
    }
    if (typeof setTargetUrl === 'function') {
        setTargetUrl(toastMsg, 2500);
    }
}

export function closeCertificateModal() {
    const overlay = document.getElementById('CertificateModalOverlay');
    if (overlay) {
        overlay.style.display = 'none';
    }
    if (state) {
        state.certificateModalActive = false;
    }
    if (typeof updateSecurityBadgeActiveState === 'function') {
        updateSecurityBadgeActiveState(false);
    }
    if (activeKeyListener && typeof window !== 'undefined') {
        window.removeEventListener('keydown', activeKeyListener, true);
        activeKeyListener = null;
    }
    if (copyFeedbackTimer) {
        clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = null;
    }
    currentReport = null;
    currentInspectionTarget = null;
    if (typeof focusActiveWebview === 'function') {
        focusActiveWebview();
    }
}

export function openCertificateModal() {
    let overlay = document.getElementById('CertificateModalOverlay');
    if (!overlay) {
        if (typeof mountOverlaySync === 'function') {
            overlay = mountOverlaySync('CertificateModalOverlay', 'certificate-modal', 'body');
        }
        if (!overlay && typeof ensureOverlayMounted === 'function') {
            ensureOverlayMounted('CertificateModalOverlay', 'certificate-modal', 'body').then((mounted) => {
                if (mounted) openCertificateModal();
            }).catch((err) => {
                console.error('[CertificateModal] Failed to mount overlay:', err);
            });
            return false;
        }
    }
    if (!overlay) return false;

    overlay.style.display = 'flex';
    if (state) {
        state.certificateModalActive = true;
    }
    if (typeof updateSecurityBadgeActiveState === 'function') {
        updateSecurityBadgeActiveState(true);
    }

    const closeBtn = document.getElementById('CloseCertificateModalBtn');
    const reverifyBtn = document.getElementById('CertModalReverifyBtn');
    const copyShaBtn = document.getElementById('CertModalCopyShaBtn');
    const copyPemBtn = document.getElementById('CertModalCopyPemBtn');
    const revokeBtn = document.getElementById('CertModalRevokeBtn');

    if (closeBtn) closeBtn.onclick = () => closeCertificateModal();
    if (reverifyBtn) reverifyBtn.onclick = () => { runCertificateInspection(true); };
    if (copyShaBtn) {
        copyShaBtn.onclick = () => copyTextWithFeedback(
            currentReport?.crypto?.fingerprint256,
            'CertModalCopyShaText',
            'Copy SHA-256',
            'Certificate SHA-256 fingerprint copied'
        );
    }
    if (copyPemBtn) {
        copyPemBtn.onclick = () => copyTextWithFeedback(
            currentReport?.pem,
            'CertModalCopyPemText',
            'Copy PEM',
            'Certificate PEM copied to clipboard'
        );
    }
    if (revokeBtn) {
        revokeBtn.onclick = async () => {
            const targetHost = currentReport?.host || currentReport?.hostname;
            if (!targetHost || !window.miseAPI?.revokeCertificateHost) return;
            const res = await window.miseAPI.revokeCertificateHost(targetHost);
            if (res && res.success) {
                if (typeof showNotificationToast === 'function') {
                    showNotificationToast(`Revoked TLS exception for ${targetHost}`, 'fa-ban');
                }
                if (currentInspectionTarget?.url) {
                    updateSecurityStatus(currentInspectionTarget.url, { force: true });
                }
                if (currentInspectionTarget?.activeWv && typeof currentInspectionTarget.activeWv.reload === 'function') {
                    currentInspectionTarget.activeWv.reload();
                }
                closeCertificateModal();
            }
        };
    }

    overlay.onclick = (e) => {
        if (e.target === overlay) closeCertificateModal();
    };

    if (activeKeyListener && typeof window !== 'undefined') {
        window.removeEventListener('keydown', activeKeyListener, true);
    }
    activeKeyListener = (e) => {
        if (!isCertificateModalActive()) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeCertificateModal();
        } else if (e.key === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (currentReport?.scheme === 'https') {
                e.preventDefault();
                e.stopPropagation();
                runCertificateInspection(true);
            }
        } else if (e.key === 'c' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (currentReport?.crypto?.fingerprint256) {
                e.preventDefault();
                e.stopPropagation();
                copyTextWithFeedback(
                    currentReport.crypto.fingerprint256,
                    'CertModalCopyShaText',
                    'Copy SHA-256',
                    'Certificate SHA-256 fingerprint copied'
                );
            }
        } else if (e.key === 'Tab') {
            const focusables = [reverifyBtn, copyShaBtn, copyPemBtn, revokeBtn, closeBtn]
                .filter(btn => btn && btn.style.display !== 'none');
            if (focusables.length > 0) {
                e.preventDefault();
                const currentIdx = focusables.indexOf(document.activeElement);
                const dir = e.shiftKey ? -1 : 1;
                const nextIdx = currentIdx === -1 ? 0 : (currentIdx + dir + focusables.length) % focusables.length;
                focusables[nextIdx].focus();
            }
        }
    };
    if (typeof window !== 'undefined') {
        window.addEventListener('keydown', activeKeyListener, true);
    }

    runCertificateInspection(false);
    if (closeBtn && typeof closeBtn.focus === 'function') {
        closeBtn.focus();
    } else if (typeof overlay.focus === 'function') {
        overlay.focus();
    }
    return true;
}

export function toggleCertificateModal() {
    if (isCertificateModalActive()) {
        closeCertificateModal();
        return false;
    }
    return openCertificateModal();
}
