// modules/overlays/userContentManager.js
// Dedicated keyboard-driven User Scripts and Styles Manager overlay

import { state } from '../state.js';
import { escapeHtml, focusActiveWebview, getActiveWebview, getWorkspacePartition } from '../utils.js';
import { reapplyActiveUserStyles } from '../webview.js';
import { updateUserContentBadge, updateUserContentBadgeActiveState } from '../statusBar.js';
import { togglePreferencesView } from './preferences.js';

let activeFilter = 'all';
let searchQuery = '';
let selectedIndex = 0;
let cachedSummary = null;
let lastActiveUrl = '';
let lastIsPrivate = false;
let currentView = 'list';
let createKind = 'script';
let createStarterCode = '';
let pendingReview = null;
let openedForPrompt = false;

function getActiveTabContext() {
    const currentWS = state.sessionState && state.sessionState.current_workspace;
    const isPrivate = currentWS === 'Private'
        || (currentWS && getWorkspacePartition(currentWS) === 'MisePrivateProfile')
        || Boolean(state.globalPrivateModeActive);
    const activeLi = typeof document !== 'undefined' ? document.querySelector('#TabList li.selected') : null;
    const allTabs = typeof document !== 'undefined' ? Array.from(document.querySelectorAll('#TabList li')) : [];
    const idx = activeLi ? allTabs.indexOf(activeLi) : 0;
    const urls = (state.sessionState && state.sessionState.workspaces && currentWS && state.sessionState.workspaces[currentWS]) || [];
    const activeUrl = urls[idx] || '';
    return { activeUrl, isPrivate };
}

function buildFlatItems(summary, isPrivate) {
    if (!summary) return [];
    const scripts = Array.isArray(summary.scripts) ? summary.scripts : [];
    const styles = Array.isArray(summary.styles) ? summary.styles : [];
    const items = [];
    for (const s of scripts) {
        items.push({
            ...s,
            kind: 'script',
            effectiveActive: Boolean(s.activeOnUrl && !isPrivate)
        });
    }
    for (const s of styles) {
        items.push({
            ...s,
            kind: 'style',
            effectiveActive: Boolean(s.activeOnUrl)
        });
    }
    return items;
}

function filterItems(items) {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
        if (activeFilter === 'active' && !item.effectiveActive) return false;
        if (activeFilter === 'scripts' && item.kind !== 'script') return false;
        if (activeFilter === 'styles' && item.kind !== 'style') return false;
        if (!q) return true;
        const haystack = [
            item.name || '',
            item.filename || '',
            item.description || '',
            ...(Array.isArray(item.matches) ? item.matches : [])
        ].join(' ').toLowerCase();
        return haystack.includes(q);
    });
}

function updateFilterChipsAndSummary(allItems) {
    const counts = {
        all: allItems.length,
        active: allItems.filter(i => i.effectiveActive).length,
        scripts: allItems.filter(i => i.kind === 'script').length,
        styles: allItems.filter(i => i.kind === 'style').length
    };

    document.querySelectorAll('.user-content-filter-chip').forEach((chip) => {
        const key = chip.getAttribute('data-filter');
        const isActive = key === activeFilter;
        chip.classList.toggle('active', isActive);
        chip.setAttribute('aria-selected', isActive ? 'true' : 'false');
        const countEl = chip.querySelector('.user-content-chip-count');
        if (countEl && key in counts) {
            countEl.textContent = String(counts[key]);
        }
    });

    const activePill = document.getElementById('UserContentActiveSummary');
    if (activePill) {
        if (counts.active > 0) {
            activePill.textContent = `${counts.active} active on tab`;
            activePill.style.display = 'inline-flex';
        } else {
            activePill.style.display = 'none';
        }
    }

    const privateBanner = document.getElementById('UserContentPrivateBanner');
    if (privateBanner) {
        privateBanner.style.display = lastIsPrivate ? 'flex' : 'none';
    }
}

function setSubpanelView(view) {
    currentView = view;
    const toolbar = document.querySelector('.user-content-toolbar');
    const listEl = document.getElementById('UserContentList');
    const emptyEl = document.getElementById('UserContentEmptyState');
    const createPanel = document.getElementById('UserContentCreatePanel');
    const reviewPanel = document.getElementById('UserContentReviewPanel');
    const privateBanner = document.getElementById('UserContentPrivateBanner');

    if (view === 'list') {
        if (toolbar) toolbar.style.display = 'flex';
        if (createPanel) createPanel.style.display = 'none';
        if (reviewPanel) reviewPanel.style.display = 'none';
        renderList();
        return;
    }

    if (toolbar) toolbar.style.display = 'none';
    if (listEl) listEl.style.display = 'none';
    if (emptyEl) emptyEl.style.display = 'none';
    if (privateBanner) privateBanner.style.display = 'none';
    if (createPanel) createPanel.style.display = view === 'create' ? 'flex' : 'none';
    if (reviewPanel) reviewPanel.style.display = view === 'review' ? 'flex' : 'none';
}

function showInlineError(elId, msg) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (msg) {
        el.textContent = msg;
        el.style.display = 'block';
    } else {
        el.textContent = '';
        el.style.display = 'none';
    }
}

async function openCreateSubpanel(kind = 'script') {
    createKind = kind === 'style' ? 'style' : 'script';
    showInlineError('UserContentCreateError', '');
    document.querySelectorAll('[data-create-kind]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-create-kind') === createKind);
    });
    const filenameInput = document.getElementById('UserContentCreateFilename');
    const codeInput = document.getElementById('UserContentCreateCode');
    if (filenameInput) {
        filenameInput.value = '';
        filenameInput.placeholder = createKind === 'style' ? 'my-style.user.css' : 'my-script.user.js';
    }
    if (codeInput && window.miseAPI && typeof window.miseAPI.getUserContentStarter === 'function') {
        createStarterCode = await window.miseAPI.getUserContentStarter(createKind).catch(() => '');
        codeInput.value = createStarterCode;
    }
    setSubpanelView('create');
    if (filenameInput) filenameInput.focus();
}

function renderReviewSubpanel(review) {
    pendingReview = review;
    showInlineError('UserContentReviewError', '');
    const isReadOnly = Boolean(review && review.readOnly);
    const kindBadge = document.getElementById('UserContentReviewKindBadge');
    const titleEl = document.getElementById('UserContentReviewTitle');
    const sourceEl = document.getElementById('UserContentReviewSource');
    const filenameRow = document.querySelector('.user-content-review-filename-row');
    const filenameInput = document.getElementById('UserContentReviewFilename');
    const overwriteEl = document.getElementById('UserContentReviewOverwrite');
    const metaEl = document.getElementById('UserContentReviewMeta');
    const sentinelEl = document.getElementById('UserContentReviewSentinel');
    const previewEl = document.getElementById('UserContentReviewPreview');
    const cancelBtn = document.getElementById('UserContentReviewCancelBtn');
    const confirmBtn = document.getElementById('UserContentReviewConfirmBtn');

    const isStyle = review.kind === 'style';
    if (kindBadge) {
        kindBadge.className = `user-content-type-badge ${isStyle ? 'style' : 'script'}`;
        kindBadge.textContent = isStyle ? 'CSS' : 'JS';
    }
    if (titleEl) {
        titleEl.textContent = (review.meta && review.meta.name) ? review.meta.name : review.filename;
    }
    if (sourceEl) {
        if (review.sourceUrl) {
            sourceEl.textContent = `Source: ${review.sourceUrl}`;
            sourceEl.style.display = 'block';
        } else {
            sourceEl.textContent = '';
            sourceEl.style.display = 'none';
        }
    }
    if (filenameRow) filenameRow.style.display = isReadOnly ? 'none' : 'flex';
    if (filenameInput) filenameInput.value = review.filename || '';
    if (overwriteEl) overwriteEl.style.display = (!isReadOnly && review.willOverwrite) ? 'flex' : 'none';
    if (confirmBtn) confirmBtn.style.display = isReadOnly ? 'none' : '';
    if (cancelBtn) cancelBtn.textContent = isReadOnly ? 'Close' : 'Cancel';

    if (metaEl) {
        const meta = review.meta || {};
        const listText = (arr, fallback) => (Array.isArray(arr) && arr.length > 0 ? arr.join(', ') : fallback);
        const rows = [
            ['@match', listText(meta.matches, meta.hasMozDoc ? '@-moz-document rules' : 'None (fail-closed)')],
            ['@exclude', listText(meta.excludes, 'None')]
        ];
        if (!isStyle) {
            rows.push(['@grant', listText(meta.grants, 'none')]);
            rows.push(['@connect', listText(meta.connects, 'None')]);
            rows.push(['@run-at', meta.runAt || 'document-end']);
            const reqCount = Array.isArray(meta.requires) ? meta.requires.length : 0;
            const resCount = Array.isArray(meta.resources) ? meta.resources.length : 0;
            if (reqCount > 0 || resCount > 0) {
                rows.push(['Pinned Deps', `${reqCount} @require, ${resCount} @resource`]);
            }
        }
        metaEl.innerHTML = rows.map(([label, val]) =>
            `<div class="user-content-review-meta-item"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(String(val))}</span></div>`
        ).join('');
    }

    if (sentinelEl) {
        if (review.sentinelAudit) {
            const verdict = String(review.sentinelAudit.verdict || review.sentinelAudit.severity || 'clean');
            const lowerVerdict = verdict.toLowerCase();
            let verdictClass = '';
            if (lowerVerdict === 'danger' || lowerVerdict === 'high' || lowerVerdict === 'critical' || lowerVerdict === 'malicious') {
                verdictClass = 'warn';
            } else if (lowerVerdict === 'caution' || lowerVerdict === 'medium' || lowerVerdict === 'suspicious') {
                verdictClass = 'caution';
            }
            sentinelEl.className = 'user-content-review-sentinel' + (verdictClass ? ' ' + verdictClass : '');
            const findings = Array.isArray(review.auditFindings) ? review.auditFindings : [];
            const count = typeof review.sentinelAudit.findingCount === 'number'
                ? review.sentinelAudit.findingCount
                : findings.length;
            const headHtml = `<div class="user-content-review-sentinel-head">Mise Sentinel Audit: ${escapeHtml(verdict.toUpperCase())} (${count} finding${count === 1 ? '' : 's'})</div>`;
            const itemsHtml = findings.map((f) => {
                const sev = f && f.severity ? `[${escapeHtml(String(f.severity))}] ` : '';
                const label = escapeHtml(String((f && (f.name || f.ruleId)) || 'Suspicious pattern'));
                const lineTag = f && Number.isInteger(f.line) && f.line > 0 ? ` (Line ${f.line})` : '';
                const explain = f && f.explanation
                    ? `<span class="user-content-review-sentinel-explain">${escapeHtml(String(f.explanation))}</span>`
                    : '';
                return `<li class="user-content-review-sentinel-item">${sev}<strong>${label}</strong>${lineTag}${explain}</li>`;
            });
            const listHtml = itemsHtml.length > 0
                ? `<ul class="user-content-review-sentinel-list">${itemsHtml.join('')}</ul>`
                : '';
            let guidanceText = '';
            const itemLabel = isStyle ? 'style' : 'script';
            if (verdictClass === 'warn') {
                guidanceText = isReadOnly
                    ? `Recommendation: Disable or remove this ${itemLabel} unless you wrote or thoroughly audited every flagged line.`
                    : `Recommendation: Do not install this ${itemLabel} unless you wrote or thoroughly audited every flagged line.`;
            } else if (verdictClass === 'caution') {
                guidanceText = isReadOnly
                    ? `Recommendation: Inspect the flagged line(s) in the preview below and disable this ${itemLabel} if you do not trust the source.`
                    : `Recommendation: Inspect the flagged line(s) in the preview below and only install if you trust the source.`;
            }
            const guidanceHtml = guidanceText
                ? `<div class="user-content-review-sentinel-guidance">${escapeHtml(guidanceText)}</div>`
                : '';
            sentinelEl.innerHTML = `${headHtml}${listHtml}${guidanceHtml}`;
            sentinelEl.style.display = 'block';
        } else {
            sentinelEl.style.display = 'none';
        }
    }

    if (previewEl) {
        const baseText = review.diffPreview
            ? `--- Update Diff Preview ---\n${review.diffPreview}`
            : ((review.preview || review.code || '') + (review.truncated ? '\n\n/* Preview truncated */' : ''));
        previewEl.textContent = baseText;
    }

    setSubpanelView('review');
    (isReadOnly ? cancelBtn : confirmBtn)?.focus();
}

function renderList() {
    const listEl = document.getElementById('UserContentList');
    const emptyEl = document.getElementById('UserContentEmptyState');
    if (!listEl || !emptyEl) return;

    const allItems = buildFlatItems(cachedSummary, lastIsPrivate);
    updateFilterChipsAndSummary(allItems);

    const visibleItems = filterItems(allItems);
    if (visibleItems.length === 0) {
        listEl.innerHTML = '';
        listEl.style.display = 'none';
        emptyEl.style.display = 'block';
        selectedIndex = 0;
        return;
    }

    listEl.style.display = 'flex';
    emptyEl.style.display = 'none';
    if (selectedIndex >= visibleItems.length) selectedIndex = visibleItems.length - 1;
    if (selectedIndex < 0) selectedIndex = 0;

    listEl.innerHTML = visibleItems.map((item, idx) => {
        const isSelected = idx === selectedIndex;
        const typeLabel = item.kind === 'script' ? 'JS' : 'CSS';
        const matchesSummary = Array.isArray(item.matches) && item.matches.length > 0
            ? item.matches.slice(0, 2).join(', ') + (item.matches.length > 2 ? ` (+${item.matches.length - 2})` : '')
            : (item.hasMozDoc ? '@-moz-document rules' : 'No @match rules');
        const auditVerdict = item.sentinelAudit ? String(item.sentinelAudit.verdict || item.sentinelAudit.severity || '') : '';
        const lowerAuditVerdict = auditVerdict.toLowerCase();
        const isHighAudit = lowerAuditVerdict === 'danger'
            || lowerAuditVerdict === 'high'
            || lowerAuditVerdict === 'critical'
            || lowerAuditVerdict === 'malicious';
        const auditBadge = auditVerdict && lowerAuditVerdict !== 'clean' && lowerAuditVerdict !== 'benign'
            ? `<button type="button" class="user-content-badge-audit ${isHighAudit ? 'high' : ''}" data-action="inspect" title="Inspect Sentinel audit (i)">Sentinel: ${escapeHtml(auditVerdict)}</button>`
            : '';

        const updateBtn = item.kind === 'script' && (item.updateUrl || item.downloadUrl)
            ? '<button class="user-content-icon-btn" data-action="update" title="Check for updates"><i class="fa-solid fa-cloud-arrow-down"></i></button>'
            : '';

        return `
            <div class="user-content-row ${isSelected ? 'selected' : ''} ${item.enabled ? '' : 'disabled'}" data-index="${idx}" data-kind="${escapeHtml(item.kind)}" data-filename="${escapeHtml(item.filename)}">
                <div class="user-content-row-main">
                    <div class="user-content-row-title-line">
                        <span class="user-content-type-badge ${escapeHtml(item.kind)}">${typeLabel}</span>
                        <span class="user-content-item-name">${escapeHtml(item.name || item.filename)}</span>
                        <span class="user-content-item-version">v${escapeHtml(item.version || '1.0')}</span>
                        ${item.effectiveActive ? '<span class="user-content-badge-active">ACTIVE</span>' : ''}
                        ${auditBadge}
                    </div>
                    <div class="user-content-row-meta">${escapeHtml(item.filename)} · ${escapeHtml(matchesSummary)}</div>
                </div>
                <div class="user-content-row-actions">
                    <button class="user-content-toggle-btn ${item.enabled ? '' : 'off'}" data-action="toggle" title="${item.enabled ? 'Disable' : 'Enable'}">${item.enabled ? 'Enabled' : 'Disabled'}</button>
                    <button class="user-content-icon-btn" data-action="inspect" title="Inspect Sentinel audit (i)"><i class="fa-solid fa-shield-halved"></i></button>
                    ${updateBtn}
                    <button class="user-content-icon-btn" data-action="open" title="Open in external editor (o)"><i class="fa-solid fa-pen-to-square"></i></button>
                    <button class="user-content-icon-btn danger" data-action="delete" title="Delete file (x)"><i class="fa-solid fa-trash"></i></button>
                </div>
            </div>
        `;
    }).join('');
}

async function handleCheckUpdateItem(item) {
    if (!item || !window.miseAPI || typeof window.miseAPI.checkUserScriptUpdate !== 'function') return;
    try {
        const res = await window.miseAPI.checkUserScriptUpdate(item.filename);
        if (res && res.review) {
            openedForPrompt = false;
            renderReviewSubpanel(res.review);
        }
    } catch (err) {
        showInlineError('UserContentCreateError', err && err.message ? err.message : 'Update check failed');
    }
}

async function handleToggleItem(item) {
    if (!item || !window.miseAPI || typeof window.miseAPI.setUserContentEnabled !== 'function') return;
    await window.miseAPI.setUserContentEnabled(item.kind, item.filename, !item.enabled);
    if (item.kind === 'style') {
        await reapplyActiveUserStyles();
    }
    await refreshUserContentManager();
    updateUserContentBadge(lastActiveUrl, lastIsPrivate);
}

async function handleOpenItem(item) {
    if (!item || !window.miseAPI || typeof window.miseAPI.openUserContentFile !== 'function') return;
    await window.miseAPI.openUserContentFile(item.kind, item.filename);
}

async function handleInspectItem(item) {
    if (!item || !window.miseAPI || typeof window.miseAPI.inspectUserContentItem !== 'function') return;
    try {
        showInlineError('UserContentCreateError', '');
        const review = await window.miseAPI.inspectUserContentItem(item.kind, item.filename);
        if (review) {
            openedForPrompt = false;
            renderReviewSubpanel(review);
        }
    } catch (err) {
        showInlineError('UserContentCreateError', err && err.message ? err.message : 'Failed to inspect item');
    }
}

async function handleDeleteItem(item) {
    if (!item || !window.miseAPI || typeof window.miseAPI.deleteUserContentItem !== 'function') return;
    const confirmed = typeof window.confirm === 'function'
        ? window.confirm(`Delete "${item.filename}" permanently from disk?`)
        : true;
    if (!confirmed) return;
    await window.miseAPI.deleteUserContentItem(item.kind, item.filename);
    if (item.kind === 'style') {
        await reapplyActiveUserStyles();
    }
    await refreshUserContentManager();
    updateUserContentBadge(lastActiveUrl, lastIsPrivate);
}

async function handleReloadAll() {
    if (!window.miseAPI || typeof window.miseAPI.reloadUserContent !== 'function') return;
    await window.miseAPI.reloadUserContent();
    await reapplyActiveUserStyles();
    await refreshUserContentManager();
    updateUserContentBadge(lastActiveUrl, lastIsPrivate);
}

function getSelectedVisibleItem() {
    const visible = filterItems(buildFlatItems(cachedSummary, lastIsPrivate));
    return visible[selectedIndex] || null;
}

function ensureSectionListeners(section) {
    if (!section || (section.dataset && section.dataset.ucInitialised === '1')) return;
    if (section.dataset) section.dataset.ucInitialised = '1';

    document.getElementById('UserContentCreateBtn')?.addEventListener('click', () => {
        openedForPrompt = false;
        openCreateSubpanel('script');
    });
    document.getElementById('UserContentImportBtn')?.addEventListener('click', async () => {
        if (!window.miseAPI || typeof window.miseAPI.importUserContentFile !== 'function') return;
        try {
            const res = await window.miseAPI.importUserContentFile();
            if (res && !res.canceled && res.review) {
                openedForPrompt = false;
                renderReviewSubpanel(res.review);
            }
        } catch (err) {
            showInlineError('UserContentCreateError', err && err.message ? err.message : 'Failed to import file');
        }
    });
    document.getElementById('UserContentReloadBtn')?.addEventListener('click', handleReloadAll);
    document.getElementById('UserContentOpenScriptsBtn')?.addEventListener('click', () => window.miseAPI?.openUserScriptsDir?.());
    document.getElementById('UserContentOpenStylesBtn')?.addEventListener('click', () => window.miseAPI?.openUserStylesDir?.());
    document.getElementById('UserContentOpenStorageBtn')?.addEventListener('click', () => window.miseAPI?.openUserScriptStorageDir?.());

    document.querySelectorAll('[data-create-kind]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const nextKind = btn.getAttribute('data-create-kind') === 'style' ? 'style' : 'script';
            if (nextKind === createKind) return;
            createKind = nextKind;
            document.querySelectorAll('[data-create-kind]').forEach((b) => {
                b.classList.toggle('active', b.getAttribute('data-create-kind') === createKind);
            });
            const filenameInput = document.getElementById('UserContentCreateFilename');
            const codeInput = document.getElementById('UserContentCreateCode');
            if (filenameInput) {
                filenameInput.placeholder = createKind === 'style' ? 'my-style.user.css' : 'my-script.user.js';
            }
            if (codeInput && (!codeInput.value.trim() || codeInput.value === createStarterCode)) {
                createStarterCode = await window.miseAPI?.getUserContentStarter?.(createKind).catch(() => '') || '';
                codeInput.value = createStarterCode;
            }
        });
    });

    document.getElementById('UserContentCreateCancelBtn')?.addEventListener('click', () => {
        setSubpanelView('list');
    });

    document.getElementById('UserContentCreateReviewBtn')?.addEventListener('click', async () => {
        if (!window.miseAPI || typeof window.miseAPI.prepareUserContentReview !== 'function') return;
        const filename = document.getElementById('UserContentCreateFilename')?.value || '';
        const code = document.getElementById('UserContentCreateCode')?.value || '';
        try {
            showInlineError('UserContentCreateError', '');
            const review = await window.miseAPI.prepareUserContentReview({ kind: createKind, filename, code });
            openedForPrompt = false;
            renderReviewSubpanel(review);
        } catch (err) {
            showInlineError('UserContentCreateError', err && err.message ? err.message : 'Invalid user content');
        }
    });

    document.getElementById('UserContentReviewCancelBtn')?.addEventListener('click', () => {
        pendingReview = null;
        if (openedForPrompt) {
            openedForPrompt = false;
            closeUserContentManager();
        } else {
            setSubpanelView('list');
        }
    });

    document.getElementById('UserContentReviewConfirmBtn')?.addEventListener('click', async () => {
        if (!pendingReview || !window.miseAPI || typeof window.miseAPI.installUserContent !== 'function') return;
        const filenameInput = document.getElementById('UserContentReviewFilename');
        const targetFilename = (filenameInput && filenameInput.value.trim()) || pendingReview.filename;
        try {
            showInlineError('UserContentReviewError', '');
            await window.miseAPI.installUserContent({
                kind: pendingReview.kind,
                filename: targetFilename,
                code: pendingReview.code
            });
            if (pendingReview.kind === 'style') {
                await reapplyActiveUserStyles();
            }
            pendingReview = null;
            const wasPrompt = openedForPrompt;
            openedForPrompt = false;
            await refreshUserContentManager();
            updateUserContentBadge(lastActiveUrl, lastIsPrivate);
            if (wasPrompt) {
                closeUserContentManager();
            } else {
                setSubpanelView('list');
            }
        } catch (err) {
            showInlineError('UserContentReviewError', err && err.message ? err.message : 'Failed to install user content');
        }
    });

    document.querySelectorAll('.user-content-filter-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
            activeFilter = chip.getAttribute('data-filter') || 'all';
            selectedIndex = 0;
            renderList();
        });
    });

    const searchInput = document.getElementById('UserContentSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', () => {
            searchQuery = searchInput.value || '';
            selectedIndex = 0;
            renderList();
        });
    }

    const listEl = document.getElementById('UserContentList');
    if (listEl) {
        listEl.addEventListener('click', async (e) => {
            const row = e.target.closest('.user-content-row');
            if (!row) return;
            const idx = Number(row.getAttribute('data-index'));
            if (!Number.isNaN(idx)) {
                selectedIndex = idx;
                renderList();
            }
            const actionBtn = e.target.closest('[data-action]');
            const item = getSelectedVisibleItem();
            if (!item || !actionBtn) return;
            const action = actionBtn.getAttribute('data-action');
            if (action === 'toggle') await handleToggleItem(item);
            else if (action === 'inspect') await handleInspectItem(item);
            else if (action === 'update') await handleCheckUpdateItem(item);
            else if (action === 'open') await handleOpenItem(item);
            else if (action === 'delete') await handleDeleteItem(item);
        });
    }

    section.addEventListener('keydown', async (e) => {
        if (e.key === 'Escape') {
            if (currentView === 'create' || (currentView === 'review' && !openedForPrompt)) {
                e.preventDefault();
                e.stopPropagation();
                pendingReview = null;
                setSubpanelView('list');
                document.getElementById('UserContentList')?.focus();
            }
            return;
        }

        if (currentView !== 'list') {
            return;
        }

        const activeTag = document.activeElement ? document.activeElement.tagName : '';
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
            if (e.key === 'ArrowDown' && document.activeElement.id === 'UserContentSearchInput') {
                e.preventDefault();
                document.getElementById('UserContentList')?.focus();
            }
            return;
        }

        const visible = filterItems(buildFlatItems(cachedSummary, lastIsPrivate));
        if (e.key === 'ArrowDown' || e.key === 'j') {
            e.preventDefault();
            if (visible.length > 0) {
                selectedIndex = (selectedIndex + 1) % visible.length;
                renderList();
            }
        } else if (e.key === 'ArrowUp' || e.key === 'k') {
            e.preventDefault();
            if (visible.length > 0) {
                selectedIndex = (selectedIndex - 1 + visible.length) % visible.length;
                renderList();
            }
        } else if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
            e.preventDefault();
            const map = { '1': 'all', '2': 'active', '3': 'scripts', '4': 'styles' };
            activeFilter = map[e.key];
            selectedIndex = 0;
            renderList();
        } else if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            const item = getSelectedVisibleItem();
            if (item) await handleToggleItem(item);
        } else if (e.key === 'o') {
            e.preventDefault();
            const item = getSelectedVisibleItem();
            if (item) await handleOpenItem(item);
        } else if (e.key === 'i') {
            e.preventDefault();
            const item = getSelectedVisibleItem();
            if (item) await handleInspectItem(item);
        } else if (e.key === 'x' || e.key === 'Delete') {
            e.preventDefault();
            const item = getSelectedVisibleItem();
            if (item) await handleDeleteItem(item);
        } else if (e.key === 'r') {
            e.preventDefault();
            await handleReloadAll();
        }
    });
}

export async function refreshUserContentManager() {
    if (!window.miseAPI || typeof window.miseAPI.getUserContentSummary !== 'function') return;
    const ctx = getActiveTabContext();
    lastActiveUrl = ctx.activeUrl;
    lastIsPrivate = ctx.isPrivate;
    const currentWS = (state.sessionState && state.sessionState.current_workspace) || '';
    cachedSummary = await window.miseAPI.getUserContentSummary(lastActiveUrl, currentWS).catch(() => null);
    renderList();
}

export function getActiveTabUserScriptCommands() {
    const currentWS = state.sessionState && state.sessionState.current_workspace;
    if (currentWS === 'Private' || state.globalPrivateModeActive) return [];
    const activeWv = typeof getActiveWebview === 'function' ? getActiveWebview() : null;
    if (!activeWv || !Array.isArray(activeWv.__miseMenuCommands) || activeWv.__miseMenuCommands.length === 0) {
        return [];
    }
    return activeWv.__miseMenuCommands.map((cmd) => ({
        id: `gm-menu-${cmd.key}`,
        title: cmd.caption,
        desc: `User Script command (${cmd.scriptId})`,
        details: `Registered via GM_registerMenuCommand by ${cmd.scriptId}.`,
        category: 'User Script Commands',
        icon: 'fa-solid fa-terminal',
        keywords: ['userscript', 'gm', cmd.scriptId, cmd.caption],
        shortcut: cmd.accessKey || '',
        action: () => {
            if (typeof activeWv.executeJavaScript === 'function') {
                activeWv.executeJavaScript(
                    `try { var m = window[Symbol.for('__miseMenuCommands__')]; var fn = m && m.get(${JSON.stringify(cmd.key)}); if (typeof fn === 'function') fn(); } catch (_) {}`,
                    false
                ).catch(() => {});
            }
        }
    }));
}

export async function renderUserContentTabView() {
    const section = typeof document !== 'undefined' ? document.getElementById('tab-user-content') : null;
    if (!section) return;
    ensureSectionListeners(section);
    await refreshUserContentManager();
    if (currentView === 'list' || (!openedForPrompt && !pendingReview)) {
        setSubpanelView('list');
    }
}

export function isUserContentManagerOpen() {
    if (typeof document === 'undefined' || !state.preferencesActive) return false;
    const section = document.getElementById('tab-user-content');
    return Boolean(section && section.style.display !== 'none');
}

export async function openUserContentManager() {
    openedForPrompt = false;
    pendingReview = null;
    await togglePreferencesView({ tab: 'tab-user-content' });
    updateUserContentBadgeActiveState(true);
    await renderUserContentTabView();
}

export async function openUserContentInstallReview(reviewPayload) {
    if (!reviewPayload) return;
    openedForPrompt = true;
    pendingReview = reviewPayload;
    await togglePreferencesView({ tab: 'tab-user-content' });
    const section = document.getElementById('tab-user-content');
    if (section) ensureSectionListeners(section);
    updateUserContentBadgeActiveState(true);
    await refreshUserContentManager();
    renderReviewSubpanel(reviewPayload);
}

export function closeUserContentManager() {
    openedForPrompt = false;
    pendingReview = null;
    currentView = 'list';
    updateUserContentBadgeActiveState(false);
    if (state.preferencesActive) {
        togglePreferencesView();
    } else {
        focusActiveWebview();
    }
}

export function toggleUserContentManager() {
    if (isUserContentManagerOpen()) {
        closeUserContentManager();
    } else {
        openUserContentManager();
    }
}
