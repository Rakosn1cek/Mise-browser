import { state } from '../state.js';
import { 
    focusActiveWebview, 
    getWorkspacePartition, 
    isTargetPrivateDomain 
} from '../utils.js';
import { 
    renderWorkspaceUI, 
    spawnTabWithUrl, 
    handleTabRemoval 
} from '../webview.js';
import { setTargetUrl } from '../statusBar.js';
import { 
    toggleDashboardView, 
    updateDashboardVisualSelection, 
    executeDashboardItemActivation, 
    showWorkspaceInputDialog, 
    hideWorkspaceInputDialog, 
    processWorkspaceCreation,
    buildDashboardTree,
    isWorkspaceExpanded,
    setWorkspaceExpanded,
    toggleWorkspaceExpansion
} from '../overlays/dashboard.js';
import { closePeekModal, isPeekModalActive } from '../overlays/peekModal.js';

let previousNonPrivateWorkspace = 'Workspace 1';

export function togglePrivateWorkspace() {
    if (isPeekModalActive()) closePeekModal();
    if (!state.sessionState.workspaces) state.sessionState.workspaces = {};
    if (!state.sessionState.workspaces['Private']) {
        state.sessionState.workspaces['Private'] = [];
    }

    const currentWS = state.sessionState.current_workspace;
    if (currentWS === 'Private') {
        const target = (previousNonPrivateWorkspace && previousNonPrivateWorkspace !== 'Private' && state.sessionState.workspaces[previousNonPrivateWorkspace])
            ? previousNonPrivateWorkspace
            : Object.keys(state.sessionState.workspaces).find(k => k !== 'Private') || 'Workspace 1';
        state.sessionState.current_workspace = target;
    } else {
        previousNonPrivateWorkspace = currentWS;
        state.sessionState.current_workspace = 'Private';
    }

    if (window.miseAPI && typeof window.miseAPI.saveSession === 'function') {
        window.miseAPI.saveSession(state.sessionState);
    }

    const container = document.getElementById('webview-container');
    if (container) {
        const allWebviews = container.querySelectorAll('webview');
        allWebviews.forEach(wv => wv.style.display = 'none');
    }
    const targetActiveTab = state.sessionState.active_tabs?.[state.sessionState.current_workspace] ?? 0;
    renderWorkspaceUI(targetActiveTab);
}

export function handlePrivateBrowsingStateShift() {
    togglePrivateWorkspace();
}

export async function executeSurgicalCookieWipe() {
    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    if (!activeListItem) return;

    const currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
    const urlStr = state.sessionState.workspaces[currentWS]?.[currentIdx] || '';

    const isTargetPrivate = currentWS === 'Private' || getWorkspacePartition(currentWS) === 'MisePrivateProfile' || state.globalPrivateModeActive || isTargetPrivateDomain(urlStr);
    if (window.miseAPI && typeof window.miseAPI.clearDomainCookies === 'function') {
        await window.miseAPI.clearDomainCookies({ urlStr, isPrivate: isTargetPrivate, workspace: currentWS });
    }

    window.miseAllowWebviewFocus = true;
    focusActiveWebview();
}

export async function executeGlobalCacheWipe() {
    const currentWS = state.sessionState.current_workspace;
    const isTargetPrivate = currentWS === 'Private' || getWorkspacePartition(currentWS) === 'MisePrivateProfile' || state.globalPrivateModeActive;
    if (window.miseAPI && typeof window.miseAPI.clearActiveCache === 'function') {
        await window.miseAPI.clearActiveCache({ isPrivate: isTargetPrivate, workspace: currentWS });
    }

    window.miseAllowWebviewFocus = true;
    focusActiveWebview();
}

export async function fetchWorkspaceCookieCounts(workspaces) {
    if (!window.miseAPI || typeof window.miseAPI.getWorkspaceCookieCounts !== 'function') {
        return {};
    }
    try {
        return await window.miseAPI.getWorkspaceCookieCounts(workspaces);
    } catch (_) {
        return {};
    }
}

export async function purgeWorkspaceCookies(workspaceName) {
    if (!workspaceName) return false;
    const isPrivate = workspaceName === 'Private';
    const message = isPrivate
        ? 'Purge volatile cookies for Private profile? Active sessions in Private will be signed out.'
        : `Purge all stored cookies for workspace "${workspaceName}"? Active sessions in this workspace will be signed out.`;

    if (typeof window.confirm === 'function' && !window.confirm(message)) {
        return false;
    }

    if (window.miseAPI && typeof window.miseAPI.clearWorkspaceCookies === 'function') {
        const success = await window.miseAPI.clearWorkspaceCookies(workspaceName);
        if (success) {
            setTargetUrl(`Cookies purged for workspace: ${workspaceName}`, 3000);
            return true;
        }
    }
    return false;
}

export async function testCleanGoogleSignIn() {
    try {
        if (window.miseAPI && typeof window.miseAPI.clearGoogleAuthCookies === 'function') {
            await window.miseAPI.clearGoogleAuthCookies('MisePrivateProfile');
        }
        setTargetUrl('Opening clean Google sign-in test in volatile partition...', 3500);
        spawnTabWithUrl('https://accounts.google.com/ServiceLogin?mise_test_auth=1');
    } catch (err) {
        console.error('Failed to launch clean Google sign-in test:', err);
    }
}

export function setupWorkspaceListeners() {
    document.getElementById('add-ws-btn')?.addEventListener('click', showWorkspaceInputDialog);
    document.getElementById('submit-ws-btn')?.addEventListener('click', processWorkspaceCreation);
    document.getElementById('cancel-ws-btn')?.addEventListener('click', hideWorkspaceInputDialog);

    const handleInputKeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
            e.preventDefault();
            processWorkspaceCreation();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            hideWorkspaceInputDialog();
        }
    };

    document.getElementById('NewWorkspaceTitleInput')?.addEventListener('keydown', handleInputKeydown);
    document.getElementById('WorkspaceGlyphInput')?.addEventListener('keydown', handleInputKeydown);
    document.getElementById('WorkspaceCustomColorInput')?.addEventListener('keydown', handleInputKeydown);

    const overlay = document.getElementById('DashboardOverlay');
    if (overlay) {
        overlay.addEventListener('keydown', (e) => {
            if (!state.dashboardActive) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                toggleDashboardView();
                return;
            }

            if (
                document.activeElement === document.getElementById('NewWorkspaceTitleInput') ||
                document.activeElement === document.getElementById('WorkspaceGlyphInput') ||
                document.activeElement === document.getElementById('WorkspaceCustomColorInput') ||
                document.activeElement?.classList.contains('dashboard-rename-input')
            ) return;

            if ((e.key === 'Enter' || e.key === ' ') && document.activeElement && document.activeElement.tagName === 'BUTTON') {
                e.preventDefault();
                document.activeElement.click();
                return;
            }

            if (state.dashboardItems.length === 0) return;

            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (document.activeElement && document.activeElement.tagName === 'BUTTON') {
                    document.activeElement.blur();
                    overlay.focus();
                }
                state.dashboardSelectionIdx = (state.dashboardSelectionIdx + 1) % state.dashboardItems.length;
                updateDashboardVisualSelection();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (document.activeElement && document.activeElement.tagName === 'BUTTON') {
                    document.activeElement.blur();
                    overlay.focus();
                }
                state.dashboardSelectionIdx = (state.dashboardSelectionIdx - 1 + state.dashboardItems.length) % state.dashboardItems.length;
                updateDashboardVisualSelection();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const targetItem = state.dashboardItems[state.dashboardSelectionIdx];
                if (targetItem) executeDashboardItemActivation(targetItem.payload);
            } else if (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                const targetItem = state.dashboardItems[state.dashboardSelectionIdx];
                if (!targetItem) return;
                const [itemType, wsName] = targetItem.payload;
                if (e.key === ' ' && itemType === 'workspace') {
                    e.preventDefault();
                    toggleWorkspaceExpansion(wsName);
                } else if (e.key === 'ArrowRight' && itemType === 'workspace' && !isWorkspaceExpanded(wsName)) {
                    e.preventDefault();
                    setWorkspaceExpanded(wsName, true);
                    buildDashboardTree(wsName);
                } else if (e.key === 'ArrowLeft' && (itemType === 'tab' || isWorkspaceExpanded(wsName))) {
                    e.preventDefault();
                    setWorkspaceExpanded(wsName, false);
                    buildDashboardTree(wsName);
                }
            } else if (e.key === 'Delete') {
                e.preventDefault();
                handleTabRemoval();
            }
        });
    }
}
