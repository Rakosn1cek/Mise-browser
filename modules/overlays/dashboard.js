import { state, clearClosedTabsForWorkspace, migrateClosedTabsWorkspace } from '../state.js';
import { focusActiveWebview, getWorkspacePartition, isReservedWorkspaceName, getDisplayTabTitle } from '../utils.js';
import { renderWorkspaceUI, switchTabFocus, spawnTabWithUrl, spawnNewBlankTab, handleTabRemoval, moveTabState, destroyGuestWebview } from '../webview.js';
import { transferTab } from '../tabTransfer.js';
import { ensureOverlayMounted, mountOverlaySync } from '../templateLoader.js';
import { setupWorkspaceListeners, fetchWorkspaceCookieCounts, purgeWorkspaceCookies } from '../renderer/workspaceController.js';
import { resolveWorkspaceVisual, validateAccentColor, sanitizeGlyph, TOKYO_NIGHT_PALETTE, DEFAULT_ACCENT_COLOR } from '../workspaceVisuals.js';
import { syncSentinelStatusBadge } from '../statusBar.js';

let currentDialogMode = 'create';
let renameTargetWorkspace = '';
let selectedVisualColor = DEFAULT_ACCENT_COLOR;

export function toggleDashboardView() {
    if (state.paletteActive && typeof window.toggleCommandPaletteView === 'function') {
        window.toggleCommandPaletteView();
    }
    if (state.preferencesActive && typeof window.togglePreferencesView === 'function') {
        window.togglePreferencesView();
    }
    
    let overlay = document.getElementById('DashboardOverlay');
    if (!overlay && typeof mountOverlaySync === 'function') {
        overlay = mountOverlaySync('DashboardOverlay', 'dashboard', '#webview-container');
        if (overlay) setupWorkspaceListeners();
    }
    if (!overlay) return;

    state.dashboardActive = !state.dashboardActive;

    if (state.dashboardActive) {
        buildDashboardTree();
        overlay.style.display = 'flex';
        overlay.focus();
        const allWebviews = document.getElementById('webview-container').querySelectorAll('webview');
        allWebviews.forEach((wv) => wv.style.display = 'none');
    } else {
        overlay.style.display = 'none';
        const currentWS = state.sessionState.current_workspace;
        const activeListItem = document.querySelector('#TabList li.selected');
        let currentIdx = activeListItem ? Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem) : -1;
        if (currentIdx < 0) {
            const savedTab = state.sessionState.active_tabs?.[currentWS];
            const urls = state.sessionState.workspaces?.[currentWS] || [];
            currentIdx = (typeof savedTab === 'number' && savedTab >= 0 && savedTab < urls.length) ? savedTab : 0;
        }
        switchTabFocus(currentIdx);
    }
}

export function isWorkspaceExpanded(wsName) {
    if (!state.dashboardExpandedWorkspaces || typeof state.dashboardExpandedWorkspaces !== 'object') {
        state.dashboardExpandedWorkspaces = {};
    }
    if (Object.prototype.hasOwnProperty.call(state.dashboardExpandedWorkspaces, wsName)) {
        return Boolean(state.dashboardExpandedWorkspaces[wsName]);
    }
    return wsName === state.sessionState?.current_workspace;
}

export function setWorkspaceExpanded(wsName, expanded) {
    if (!wsName) return;
    if (!state.dashboardExpandedWorkspaces || typeof state.dashboardExpandedWorkspaces !== 'object') {
        state.dashboardExpandedWorkspaces = {};
    }
    state.dashboardExpandedWorkspaces[wsName] = Boolean(expanded);
}

export function toggleWorkspaceExpansion(wsName) {
    if (!wsName) return false;
    const nextState = !isWorkspaceExpanded(wsName);
    setWorkspaceExpanded(wsName, nextState);
    buildDashboardTree(wsName);
    return nextState;
}

export function renameWorkspace(oldName, newName, visual = null) {
    if (String(oldName).trim().toLowerCase() === 'private') return;
    if (isReservedWorkspaceName(oldName)) return;
    const trimmed = newName ? newName.trim() : '';
    if (!trimmed || trimmed.toLowerCase() === 'private' || isReservedWorkspaceName(trimmed) || trimmed === oldName || state.sessionState.workspaces[trimmed]) return;

    // Migrate workspace tabs and references
    state.sessionState.workspaces[trimmed] = state.sessionState.workspaces[oldName];
    delete state.sessionState.workspaces[oldName];

    // Dispose cached webviews so they are re-created with the new container partition
    if (state.activeViewsCache[oldName]) {
        state.activeViewsCache[oldName].forEach(wv => destroyGuestWebview(wv));
        delete state.activeViewsCache[oldName];
    }

    if (state.activeTitlesCache[oldName]) {
        state.activeTitlesCache[trimmed] = state.activeTitlesCache[oldName];
        delete state.activeTitlesCache[oldName];
    }

    if (state.tabSleepStates[oldName]) {
        state.tabSleepStates[trimmed] = state.tabSleepStates[oldName];
        delete state.tabSleepStates[oldName];
    }
    if (state.tabActivityTimestamps[oldName]) {
        state.tabActivityTimestamps[trimmed] = state.tabActivityTimestamps[oldName];
        delete state.tabActivityTimestamps[oldName];
    }
    if (state.tabMediaAudible[oldName]) {
        state.tabMediaAudible[trimmed] = state.tabMediaAudible[oldName];
        delete state.tabMediaAudible[oldName];
    }
    if (state.tabPinned[oldName]) {
        state.tabPinned[trimmed] = state.tabPinned[oldName];
        delete state.tabPinned[oldName];
    }
    if (state.tabCustomTitles?.[oldName]) {
        state.tabCustomTitles[trimmed] = state.tabCustomTitles[oldName];
        delete state.tabCustomTitles[oldName];
    }
    if (state.tabAudioMuted[oldName]) {
        state.tabAudioMuted[trimmed] = state.tabAudioMuted[oldName];
        delete state.tabAudioMuted[oldName];
    }
    if (state.sessionState.tab_pinned?.[oldName]) {
        state.sessionState.tab_pinned[trimmed] = state.sessionState.tab_pinned[oldName];
        delete state.sessionState.tab_pinned[oldName];
    }
    if (state.sessionState.tab_titles?.[oldName]) {
        state.sessionState.tab_titles[trimmed] = state.sessionState.tab_titles[oldName];
        delete state.sessionState.tab_titles[oldName];
    }
    if (state.sessionState.tab_custom_titles?.[oldName]) {
        state.sessionState.tab_custom_titles[trimmed] = state.sessionState.tab_custom_titles[oldName];
        delete state.sessionState.tab_custom_titles[oldName];
    }
    if (state.sessionState.tab_sleep_states?.[oldName]) {
        state.sessionState.tab_sleep_states[trimmed] = state.sessionState.tab_sleep_states[oldName];
        delete state.sessionState.tab_sleep_states[oldName];
    }

    if (!state.sessionState.workspace_visuals) state.sessionState.workspace_visuals = {};
    if (visual) {
        state.sessionState.workspace_visuals[trimmed] = visual;
        if (trimmed !== oldName) delete state.sessionState.workspace_visuals[oldName];
    } else if (state.sessionState.workspace_visuals[oldName]) {
        state.sessionState.workspace_visuals[trimmed] = state.sessionState.workspace_visuals[oldName];
        delete state.sessionState.workspace_visuals[oldName];
    }

    if (state.sessionState.active_tabs?.[oldName] !== undefined) {
        state.sessionState.active_tabs[trimmed] = state.sessionState.active_tabs[oldName];
        delete state.sessionState.active_tabs[oldName];
    }

    if (state.dashboardExpandedWorkspaces && Object.prototype.hasOwnProperty.call(state.dashboardExpandedWorkspaces, oldName)) {
        state.dashboardExpandedWorkspaces[trimmed] = state.dashboardExpandedWorkspaces[oldName];
        delete state.dashboardExpandedWorkspaces[oldName];
    }

    migrateClosedTabsWorkspace(oldName, trimmed);

    if (state.sessionState.current_workspace === oldName) {
        state.sessionState.current_workspace = trimmed;
    }

    window.miseAPI.saveSession(state.sessionState);
    const targetWs = state.sessionState.current_workspace;
    const targetTab = (state.sessionState.active_tabs && typeof state.sessionState.active_tabs[targetWs] === 'number')
        ? state.sessionState.active_tabs[targetWs]
        : 0;
    renderWorkspaceUI(targetTab);
    buildDashboardTree();
}

export function deleteWorkspace(wsName) {
    if (String(wsName).trim().toLowerCase() === 'private') return;
    if (isReservedWorkspaceName(wsName)) return;
    const totalWorkspaces = Object.keys(state.sessionState.workspaces || {});
    const nonPrivateWorkspaces = totalWorkspaces.filter(k => k !== 'Private' && !isReservedWorkspaceName(k));
    if (nonPrivateWorkspaces.length <= 1) return;

    if (wsName === state.sessionState.current_workspace) {
        const sortedNonPrivate = nonPrivateWorkspaces.sort((a, b) => a.localeCompare(b));
        const currentIdx = sortedNonPrivate.indexOf(wsName);
        let fallbackWS = 'Default';
        if (currentIdx > 0) {
            fallbackWS = sortedNonPrivate[currentIdx - 1];
        } else if (sortedNonPrivate.length > 1) {
            fallbackWS = sortedNonPrivate[1];
        } else {
            fallbackWS = totalWorkspaces.find(k => k !== wsName) || 'Default';
        }
        state.sessionState.current_workspace = fallbackWS;
    }

    if (state.activeViewsCache[wsName]) {
        state.activeViewsCache[wsName].forEach(wv => destroyGuestWebview(wv));
        delete state.activeViewsCache[wsName];
    }
    delete state.activeTitlesCache[wsName];
    delete state.tabSleepStates[wsName];
    delete state.tabActivityTimestamps[wsName];
    delete state.tabMediaAudible[wsName];
    delete state.tabPinned[wsName];
    delete state.tabCustomTitles?.[wsName];
    delete state.tabAudioMuted[wsName];
    if (state.sessionState.tab_pinned?.[wsName]) delete state.sessionState.tab_pinned[wsName];
    if (state.sessionState.tab_titles?.[wsName]) delete state.sessionState.tab_titles[wsName];
    if (state.sessionState.tab_custom_titles?.[wsName]) delete state.sessionState.tab_custom_titles[wsName];
    if (state.sessionState.tab_sleep_states?.[wsName]) delete state.sessionState.tab_sleep_states[wsName];
    if (state.sessionState.active_tabs?.[wsName] !== undefined) delete state.sessionState.active_tabs[wsName];
    if (state.sessionState.workspace_visuals?.[wsName]) delete state.sessionState.workspace_visuals[wsName];
    if (state.dashboardExpandedWorkspaces) delete state.dashboardExpandedWorkspaces[wsName];
    clearClosedTabsForWorkspace(wsName);
    delete state.sessionState.workspaces[wsName];
    
    window.miseAPI.saveSession(state.sessionState);
    const targetWs = state.sessionState.current_workspace;
    const targetTab = (state.sessionState.active_tabs && typeof state.sessionState.active_tabs[targetWs] === 'number')
        ? state.sessionState.active_tabs[targetWs]
        : 0;
    renderWorkspaceUI(targetTab);
    if (state.dashboardActive) {
        buildDashboardTree();
        const overlay = document.getElementById('DashboardOverlay');
        if (overlay) overlay.focus();
    }
}

export function buildDashboardTree(anchorWsName = null) {
    const container = document.getElementById('DashboardTreeContainer');
    container.innerHTML = '';
    state.dashboardItems = [];

    if (!state.sessionState.workspaces) state.sessionState.workspaces = {};
    if (!state.sessionState.workspaces['Private']) {
        state.sessionState.workspaces['Private'] = [];
    }

    const wsKeys = Object.keys(state.sessionState.workspaces).sort((a, b) => {
        if (a === 'Private') return -1;
        if (b === 'Private') return 1;
        return a.localeCompare(b);
    });

    wsKeys.forEach((wsName) => {
        const isPrivate = wsName === 'Private';
        const urls = state.sessionState.workspaces[wsName] || [];
        const isExpanded = isWorkspaceExpanded(wsName);
        const node = document.createElement('div');
        node.className = 'workspace-tree-node';
        if (!isExpanded) node.classList.add('collapsed');
        node.dataset.ws = wsName;
        node.dataset.expanded = isExpanded ? 'true' : 'false';

        const headerContainer = document.createElement('div');
        headerContainer.className = 'workspace-tree-header';
        headerContainer.style.display = 'flex';
        headerContainer.style.alignItems = 'center';
        headerContainer.style.justifyContent = 'space-between';

        const wsBadgeSpan = document.createElement('span');
        wsBadgeSpan.className = 'dashboard-ws-badge';
        if (isPrivate) {
            wsBadgeSpan.textContent = 'PR';
            wsBadgeSpan.style.borderColor = '#f7768e';
            wsBadgeSpan.style.color = '#f7768e';
            wsBadgeSpan.style.backgroundColor = 'color-mix(in srgb, #f7768e 18%, #16161e)';
        } else {
            const visual = resolveWorkspaceVisual(wsName, state.sessionState);
            wsBadgeSpan.textContent = visual.glyph;
            wsBadgeSpan.style.borderColor = visual.color;
            wsBadgeSpan.style.color = visual.color;
            wsBadgeSpan.style.backgroundColor = `color-mix(in srgb, ${visual.color} 18%, #16161e)`;
        }

        const titleSpan = document.createElement('span');
        if (isPrivate) {
            titleSpan.innerHTML = '<i class="fa-solid fa-shield-halved" style="margin-right: 6px; color: #f7768e;"></i>Private' + (wsName === state.sessionState.current_workspace ? ' (Active)' : '');
        } else {
            titleSpan.textContent = wsName + (wsName === state.sessionState.current_workspace ? ' (Active)' : '');
        }
        titleSpan.style.flex = '1';
        titleSpan.style.cursor = 'pointer';

        const actionsDiv = document.createElement('div');
        actionsDiv.style.display = 'flex';
        actionsDiv.style.gap = '6px';

        if (!isPrivate) {
            const postureSelect = document.createElement('select');
            postureSelect.className = 'dashboard-posture-select';
            postureSelect.title = 'Mise Sentinel Security Posture';
            postureSelect.setAttribute('aria-label', `Sentinel posture for ${wsName}`);
            postureSelect.style.background = 'var(--bg-main)';
            postureSelect.style.color = 'var(--text)';
            postureSelect.style.border = '1px solid var(--border)';
            postureSelect.style.borderRadius = '4px';
            postureSelect.style.fontSize = '11px';
            postureSelect.style.padding = '1px 4px';
            const postureChoices = [
                ['standard', 'STD'],
                ['hardened', 'HARD'],
                ['research', 'TRIAGE'],
                ['engineering', 'ENG']
            ];
            const currentPosture = (state.sentinelWorkspacePostures && state.sentinelWorkspacePostures[wsName]) || 'standard';
            for (let pi = 0; pi < postureChoices.length; pi += 1) {
                const opt = document.createElement('option');
                opt.value = postureChoices[pi][0];
                opt.textContent = postureChoices[pi][1];
                if (postureChoices[pi][0] === currentPosture) opt.selected = true;
                postureSelect.appendChild(opt);
            }
            postureSelect.addEventListener('click', (e) => e.stopPropagation());
            postureSelect.addEventListener('mousedown', (e) => e.stopPropagation());
            postureSelect.addEventListener('keydown', (e) => {
                if (e.key !== 'Escape') e.stopPropagation();
            });
            postureSelect.addEventListener('change', async () => {
                const nextPosture = postureSelect.value;
                if (window.miseAPI && typeof window.miseAPI.sentinelSetWorkspacePosture === 'function') {
                    const res = await window.miseAPI.sentinelSetWorkspacePosture({ workspace: wsName, posture: nextPosture });
                    if (res && res.success) {
                        if (!state.sentinelWorkspacePostures) state.sentinelWorkspacePostures = {};
                        state.sentinelWorkspacePostures[wsName] = res.posture;
                        if (wsName === state.sessionState.current_workspace) {
                            syncSentinelStatusBadge(wsName, false);
                        }
                    } else {
                        postureSelect.value = currentPosture;
                    }
                }
            });
            actionsDiv.appendChild(postureSelect);

            // Trigger inline edit mode
            const activateRenameMode = () => {
                const input = document.createElement('input');
                input.type = 'text';
                input.value = wsName;
                input.className = 'dashboard-rename-input';
                input.style.flex = '1';
                input.style.background = 'var(--bg-main)';
                input.style.color = 'var(--text)';
                input.style.border = '1px solid var(--accent)';
                input.style.borderRadius = '3px';
                input.style.padding = '2px 6px';
                input.style.fontSize = '14px';
                input.style.outline = 'none';

                let saved = false;
                const submitRename = () => {
                    if (saved) return;
                    saved = true;
                    const val = input.value.trim();
                    if (val && val !== wsName) {
                        renameWorkspace(wsName, val);
                    } else {
                        buildDashboardTree();
                    }
                };

                input.addEventListener('keydown', (ie) => {
                    ie.stopPropagation();
                    if (ie.key === 'Enter') {
                        submitRename();
                    } else if (ie.key === 'Escape') {
                        saved = true;
                        buildDashboardTree();
                    }
                });

                input.addEventListener('blur', submitRename);

                headerContainer.replaceChild(input, titleSpan);
                input.focus();
                input.select();
            };

            // Dedicated Rename Button
            const renameBtn = document.createElement('button');
            renameBtn.className = 'nav-icon-button';
            renameBtn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i>';
            renameBtn.title = 'Rename Workspace';
            renameBtn.style.width = '24px';
            renameBtn.style.height = '24px';
            renameBtn.style.fontSize = '11px';
            renameBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                activateRenameMode();
            });
            actionsDiv.appendChild(renameBtn);

            // Dedicated Palette Button
            const paletteBtn = document.createElement('button');
            paletteBtn.className = 'nav-icon-button';
            paletteBtn.innerHTML = '<i class="fa-solid fa-palette"></i>';
            paletteBtn.title = 'Customise Workspace Visual Identity';
            paletteBtn.style.width = '24px';
            paletteBtn.style.height = '24px';
            paletteBtn.style.fontSize = '11px';
            paletteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                showWorkspaceInputDialog('visual', wsName);
            });
            actionsDiv.appendChild(paletteBtn);

            // Dedicated Delete Button
            const nonPrivateCount = wsKeys.filter(k => k !== 'Private' && !isReservedWorkspaceName(k)).length;
            if (nonPrivateCount > 1) {
                const deleteBtn = document.createElement('button');
                deleteBtn.className = 'nav-icon-button';
                deleteBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
                deleteBtn.title = 'Delete Workspace';
                deleteBtn.style.width = '24px';
                deleteBtn.style.height = '24px';
                deleteBtn.style.fontSize = '11px';
                deleteBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    confirmWorkspaceDeletion(wsName);
                });
                actionsDiv.appendChild(deleteBtn);
            }
        }

        // Dedicated Cookie Purge Button
        const purgeCookiesBtn = document.createElement('button');
        purgeCookiesBtn.type = 'button';
        purgeCookiesBtn.className = 'nav-icon-button workspace-purge-btn';
        purgeCookiesBtn.innerHTML = '<i class="fa-solid fa-cookie-bite"></i>';
        purgeCookiesBtn.title = `Purge stored cookies for ${wsName}`;
        purgeCookiesBtn.style.width = '24px';
        purgeCookiesBtn.style.height = '24px';
        purgeCookiesBtn.style.fontSize = '11px';
        purgeCookiesBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            try {
                const purged = await purgeWorkspaceCookies(wsName);
                if (purged) {
                    await updateDashboardCookieCounts();
                }
            } finally {
                purgeCookiesBtn.blur();
                const overlay = document.getElementById('DashboardOverlay');
                if (overlay && state.dashboardActive) {
                    overlay.focus();
                }
            }
        });
        actionsDiv.appendChild(purgeCookiesBtn);

        const expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'nav-icon-button workspace-toggle-btn';
        expandBtn.dataset.ws = wsName;
        expandBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        expandBtn.innerHTML = isExpanded
            ? '<i class="fa-solid fa-chevron-up"></i>'
            : '<i class="fa-solid fa-chevron-down"></i>';
        expandBtn.title = isExpanded ? `Shrink ${wsName} tabs` : `Expand ${wsName} tabs`;
        expandBtn.style.width = '24px';
        expandBtn.style.height = '24px';
        expandBtn.style.fontSize = '11px';
        expandBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleWorkspaceExpansion(wsName);
        });
        actionsDiv.appendChild(expandBtn);

        const tabCountBadge = document.createElement('span');
        tabCountBadge.className = 'workspace-tab-count-tag';
        tabCountBadge.dataset.ws = wsName;
        tabCountBadge.textContent = `${urls.length} ${urls.length === 1 ? 'tab' : 'tabs'}`;
        tabCountBadge.title = isExpanded
            ? `${urls.length} open ${urls.length === 1 ? 'tab' : 'tabs'} (expanded)`
            : `${urls.length} open ${urls.length === 1 ? 'tab' : 'tabs'} (collapsed)`;

        const containerTag = document.createElement('span');
        containerTag.className = 'workspace-container-tag';
        const partitionName = getWorkspacePartition(wsName);
        containerTag.textContent = isPrivate ? 'volatile' : partitionName.replace('persist:', '');
        containerTag.style.fontSize = '11px';
        containerTag.style.fontFamily = 'monospace';
        containerTag.style.color = isPrivate ? '#f7768e' : 'var(--accent)';
        containerTag.style.background = isPrivate ? 'rgba(247, 118, 142, 0.12)' : 'rgba(255,255,255,0.06)';
        containerTag.style.padding = '1px 6px';
        containerTag.style.borderRadius = '3px';
        containerTag.style.marginRight = '8px';
        containerTag.title = isPrivate ? 'Volatile partition: MisePrivateProfile' : `Container Partition: ${partitionName}`;

        const cookieBadge = document.createElement('span');
        cookieBadge.className = 'workspace-cookie-tag';
        cookieBadge.dataset.ws = wsName;
        cookieBadge.style.fontSize = '11px';
        cookieBadge.style.fontFamily = 'monospace';
        cookieBadge.style.color = isPrivate ? '#f7768e' : 'var(--accent)';
        cookieBadge.style.background = isPrivate ? 'rgba(247, 118, 142, 0.12)' : 'rgba(255,255,255,0.06)';
        cookieBadge.style.padding = '1px 6px';
        cookieBadge.style.borderRadius = '3px';
        cookieBadge.style.marginRight = '8px';
        cookieBadge.title = isPrivate ? 'Volatile partition: in-memory cookies only' : `Stored cookies in ${partitionName}`;
        cookieBadge.innerHTML = '<i class="fa-solid fa-cookie-bite" style="margin-right: 4px;"></i><span class="cookie-count-val">0 cookies</span>';

        headerContainer.appendChild(wsBadgeSpan);
        headerContainer.appendChild(titleSpan);
        headerContainer.appendChild(tabCountBadge);
        headerContainer.appendChild(containerTag);
        headerContainer.appendChild(cookieBadge);
        headerContainer.appendChild(actionsDiv);
        
        const wsPayload = ['workspace', wsName, null];
        const wsItemRef = { element: headerContainer, payload: wsPayload };
        state.dashboardItems.push(wsItemRef);

        titleSpan.addEventListener('click', () => {
            executeDashboardItemActivation(wsPayload);
        });

        headerContainer.addEventListener('dragover', (e) => e.preventDefault());
        headerContainer.addEventListener('drop', (e) => {
            e.preventDefault();
            try {
                const data = JSON.parse(e.dataTransfer.getData('text/plain'));
                const sourceWS = data.workspace;
                const sourceIdx = data.index;
                const targetWS = wsName;

                transferTab(state, sourceWS, sourceIdx, targetWS);
                window.miseAPI.saveSession(state.sessionState);
                renderWorkspaceUI();
                buildDashboardTree();
            } catch (err) {
                console.error("Workspace drop failed:", err);
            }
        });

        node.appendChild(headerContainer);

        if (isExpanded) {
            urls.forEach((url, idx) => {
                const tabItem = document.createElement('div');
                tabItem.className = 'dashboard-tab-item';
                const fallbackTitle = (state.activeTitlesCache[wsName] && state.activeTitlesCache[wsName][idx]) || url;
                const cachedTitle = getDisplayTabTitle(wsName, idx, fallbackTitle);
                const isSleeping = state.tabSleepStates[wsName] && state.tabSleepStates[wsName][idx];
                const isPinned = !!state.tabPinned?.[wsName]?.[idx];
                const pinBadge = isPinned ? ' 📌' : '';
                const sleepBadge = isSleeping ? ' 🌙' : '';
                tabItem.textContent = `- ${cachedTitle}${pinBadge}${sleepBadge}`;
                
                tabItem.setAttribute('draggable', 'true');

                tabItem.addEventListener('dragstart', (e) => {
                    e.dataTransfer.setData('text/plain', JSON.stringify({ workspace: wsName, index: idx }));
                    e.stopPropagation();
                });

                tabItem.addEventListener('dragover', (e) => e.preventDefault());

                tabItem.addEventListener('drop', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    try {
                        const data = JSON.parse(e.dataTransfer.getData('text/plain'));
                        const sourceWS = data.workspace;
                        const sourceIdx = data.index;
                        const targetWS = wsName;

                        if (sourceWS === targetWS && sourceIdx === idx) return;

                        let targetIdx = idx;
                        if (sourceWS === targetWS && sourceIdx < idx) {
                            targetIdx--;
                        }

                        if (sourceWS === targetWS) {
                            moveTabState(sourceWS, sourceIdx, targetIdx);
                            window.miseAPI.saveSession(state.sessionState);
                            renderWorkspaceUI();
                            buildDashboardTree();
                            return;
                        }

                        transferTab(state, sourceWS, sourceIdx, targetWS, targetIdx);
                        window.miseAPI.saveSession(state.sessionState);
                        renderWorkspaceUI();
                        buildDashboardTree();
                    } catch (err) {
                        console.error("Tab reorder/move drop failed:", err);
                    }
                });

                const tabPayload = ['tab', wsName, idx];
                const tabItemRef = { element: tabItem, payload: tabPayload };
                state.dashboardItems.push(tabItemRef);

                tabItem.addEventListener('click', () => {
                    executeDashboardItemActivation(tabPayload);
                });

                node.appendChild(tabItem);
            });
        }

        container.appendChild(node);
    });

    const targetAnchorWs = anchorWsName || state.sessionState.current_workspace;
    const activeWsIdx = state.dashboardItems.findIndex(item => item.payload[0] === 'workspace' && item.payload[1] === targetAnchorWs);
    if (activeWsIdx >= 0) {
        state.dashboardSelectionIdx = activeWsIdx;
    } else {
        state.dashboardSelectionIdx = Math.min(state.dashboardSelectionIdx, state.dashboardItems.length - 1);
        if (state.dashboardSelectionIdx < 0) state.dashboardSelectionIdx = 0;
    }
    updateDashboardVisualSelection();

    const overlay = document.getElementById('DashboardOverlay');
    if (state.dashboardActive && overlay) {
        overlay.focus();
    }

    updateDashboardCookieCounts();
}

export async function updateDashboardCookieCounts() {
    const wsKeys = Object.keys(state.sessionState.workspaces || {});
    if (wsKeys.length === 0) return;
    try {
        const counts = await fetchWorkspaceCookieCounts(wsKeys);
        if (!counts || typeof counts !== 'object') return;
        const badges = document.querySelectorAll('.workspace-cookie-tag');
        badges.forEach((b) => {
            const ws = b.dataset.ws;
            if (ws && Object.prototype.hasOwnProperty.call(counts, ws)) {
                const count = counts[ws] || 0;
                const valEl = b.querySelector('.cookie-count-val');
                if (valEl) {
                    valEl.textContent = `${count} ${count === 1 ? 'cookie' : 'cookies'}`;
                }
            }
        });
    } catch (_) {}
}

export function updateDashboardVisualSelection() {
    state.dashboardItems.forEach((item, idx) => {
        if (idx === state.dashboardSelectionIdx) {
            item.element.classList.add('dashboard-selected');
            item.element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        } else {
            item.element.classList.remove('dashboard-selected');
        }
    });
}

export function executeDashboardItemActivation(payload) {
    const [type, wsName, idx] = payload;
    state.sessionState.current_workspace = wsName;
    window.miseAPI.saveSession(state.sessionState);
    
    const container = document.getElementById('webview-container');
    const allWebviews = container.querySelectorAll('webview');
    allWebviews.forEach(wv => wv.style.display = 'none');

    state.dashboardActive = false;
    document.getElementById('DashboardOverlay').style.display = 'none';

    if (type === 'tab') {
        renderWorkspaceUI(idx);
    } else {
        const lastActive = state.sessionState.active_tabs?.[wsName] ?? 0;
        renderWorkspaceUI(lastActive);
    }
}

export function renderPaletteSwatches(activeColor = DEFAULT_ACCENT_COLOR) {
    const container = document.getElementById('WorkspacePaletteSwatches');
    if (!container) return;
    container.innerHTML = '';
    selectedVisualColor = validateAccentColor(activeColor);

    TOKYO_NIGHT_PALETTE.forEach(p => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'palette-swatch-btn';
        if (p.hex.toLowerCase() === selectedVisualColor.toLowerCase()) {
            btn.classList.add('selected');
        }
        btn.style.backgroundColor = p.hex;
        btn.title = `${p.name} (${p.hex})`;
        btn.addEventListener('click', () => {
            selectedVisualColor = p.hex;
            const customInput = document.getElementById('WorkspaceCustomColorInput');
            if (customInput) customInput.value = p.hex;
            container.querySelectorAll('.palette-swatch-btn').forEach(b => b.classList.remove('selected'));
            btn.classList.add('selected');
        });
        container.appendChild(btn);
    });

    const customInput = document.getElementById('WorkspaceCustomColorInput');
    if (customInput) {
        customInput.value = selectedVisualColor;
        if (!customInput._hasListener) {
            customInput._hasListener = true;
            customInput.addEventListener('input', () => {
                const val = customInput.value.trim();
                if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val)) {
                    selectedVisualColor = val.toLowerCase();
                    container.querySelectorAll('.palette-swatch-btn').forEach(b => {
                        b.classList.toggle('selected', b.title.toLowerCase().includes(selectedVisualColor));
                    });
                }
            });
        }
    }
}

export function showWorkspaceInputDialog(mode = 'create', targetWs = '') {
    const container = document.getElementById('WorkspaceInputBox');
    const input = document.getElementById('NewWorkspaceTitleInput');
    const glyphInput = document.getElementById('WorkspaceGlyphInput');
    const submitBtn = document.getElementById('submit-ws-btn');
    if (container && input) {
        currentDialogMode = mode;
        renameTargetWorkspace = targetWs;
        container.style.display = 'flex';

        let initialColor = DEFAULT_ACCENT_COLOR;
        let initialGlyph = '';

        if (mode === 'rename' || mode === 'visual') {
            input.value = targetWs;
            input.placeholder = 'Workspace name...';
            const currentVisual = resolveWorkspaceVisual(targetWs, state.sessionState);
            initialColor = currentVisual.color;
            initialGlyph = currentVisual.glyph;
            if (submitBtn) submitBtn.textContent = mode === 'visual' ? 'Apply' : 'Rename';
        } else {
            input.value = '';
            input.placeholder = 'Workspace name...';
            if (submitBtn) submitBtn.textContent = 'Save';
        }

        if (glyphInput) {
            glyphInput.value = initialGlyph;
        }

        renderPaletteSwatches(initialColor);

        const targetFocus = mode === 'visual' ? (glyphInput || input) : input;
        targetFocus.focus();
        if (targetFocus.select) targetFocus.select();
        setTimeout(() => {
            if (document.activeElement !== targetFocus) {
                targetFocus.focus();
                if (targetFocus.select) targetFocus.select();
            }
        }, 50);
    }
}

export function hideWorkspaceInputDialog() {
    const container = document.getElementById('WorkspaceInputBox');
    if (container) container.style.display = 'none';
    currentDialogMode = 'create';
    renameTargetWorkspace = '';
    const overlay = document.getElementById('DashboardOverlay');
    if (overlay && state.dashboardActive) overlay.focus();
}

export function processWorkspaceCreation() {
    const input = document.getElementById('NewWorkspaceTitleInput');
    const glyphInput = document.getElementById('WorkspaceGlyphInput');
    const customColorInput = document.getElementById('WorkspaceCustomColorInput');

    const name = input ? input.value.trim() : '';
    if (!name || name.toLowerCase() === 'private' || isReservedWorkspaceName(name)) {
        hideWorkspaceInputDialog();
        return;
    }

    const rawColor = customColorInput ? customColorInput.value : selectedVisualColor;
    const color = validateAccentColor(rawColor || selectedVisualColor);
    const rawGlyph = glyphInput ? glyphInput.value : '';
    const glyph = sanitizeGlyph(rawGlyph, name);

    if (!state.sessionState.workspace_visuals) {
        state.sessionState.workspace_visuals = {};
    }

    if (currentDialogMode === 'visual' && renameTargetWorkspace) {
        state.sessionState.workspace_visuals[renameTargetWorkspace] = { color, glyph };
        window.miseAPI.saveSession(state.sessionState);
        hideWorkspaceInputDialog();
        renderWorkspaceUI();
        buildDashboardTree();
        return;
    }

    if (currentDialogMode === 'rename' && renameTargetWorkspace) {
        renameWorkspace(renameTargetWorkspace, name, { color, glyph });
        hideWorkspaceInputDialog();
        return;
    }

    if (!state.sessionState.workspaces[name]) {
        state.sessionState.workspaces[name] = [];
        state.sessionState.workspace_visuals[name] = { color, glyph };
        state.sessionState.current_workspace = name;
        window.miseAPI.saveSession(state.sessionState);
        hideWorkspaceInputDialog();
        
        const overlay = document.getElementById('DashboardOverlay');
        state.dashboardActive = false;
        if (overlay) overlay.style.display = 'none';
        renderWorkspaceUI();
    } else {
        hideWorkspaceInputDialog();
    }
}

export function promptWorkspaceCreation() {
    if (!state.dashboardActive) toggleDashboardView();
    showWorkspaceInputDialog('create');
}

export function promptWorkspaceRename(wsName) {
    const targetWs = wsName || state.sessionState.current_workspace;
    if (String(targetWs).trim().toLowerCase() === 'private' || isReservedWorkspaceName(targetWs)) {
        return;
    }
    if (!state.dashboardActive) toggleDashboardView();
    showWorkspaceInputDialog('rename', targetWs);
}

export function confirmWorkspaceDeletion(wsName) {
    const targetWs = wsName || state.sessionState.current_workspace;
    if (String(targetWs).trim().toLowerCase() === 'private' || isReservedWorkspaceName(targetWs)) {
        return false;
    }
    const totalWorkspaces = Object.keys(state.sessionState.workspaces || {});
    const nonPrivateWorkspaces = totalWorkspaces.filter(k => k !== 'Private' && !isReservedWorkspaceName(k));
    if (nonPrivateWorkspaces.length <= 1) {
        return false;
    }

    const tabCount = state.sessionState.workspaces[targetWs]?.length || 0;
    if (tabCount > 0) {
        const confirmed = window.confirm(`Workspace "${targetWs}" has ${tabCount} open tab(s). Are you sure you want to delete it?`);
        if (!confirmed) {
            const overlay = document.getElementById('DashboardOverlay');
            if (overlay && state.dashboardActive) overlay.focus();
            return false;
        }
    }

    deleteWorkspace(targetWs);
    return true;
}
