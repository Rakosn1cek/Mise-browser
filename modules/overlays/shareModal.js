import { state } from '../state.js';
import { getWorkspacePartition, isSafeTabUrl } from '../utils.js';
import { destroyGuestWebview } from '../webview.js';
import { mountOverlaySync, ensureOverlayMounted } from '../templateLoader.js';

export function openTransientShareModal(targetUrl) {
    if (!targetUrl || !isSafeTabUrl(targetUrl)) return;
    let overlay = document.getElementById('ShareModalOverlay');
    if (!overlay) {
        if (typeof mountOverlaySync === 'function') {
            overlay = mountOverlaySync('ShareModalOverlay', 'share-modal', 'body');
        }
        if (!overlay && typeof ensureOverlayMounted === 'function') {
            ensureOverlayMounted('ShareModalOverlay', 'share-modal', 'body').then((mounted) => {
                if (mounted && targetUrl) {
                    openTransientShareModal(targetUrl);
                }
            }).catch((err) => {
                console.error('[ShareModal] Failed to mount ShareModalOverlay:', err);
            });
            return;
        }
    }
    const container = document.getElementById('ShareModalWebviewContainer');
    if (!overlay || !container || !targetUrl) return;

    const existingWebview = container.querySelector('webview');
    if (existingWebview) {
        destroyGuestWebview(existingWebview);
    }
    container.innerHTML = '';

    const webview = document.createElement('webview');
    webview.setAttribute('src', targetUrl);
    webview.setAttribute('allowpopups', 'true');
    webview.style.width = '100%';
    webview.style.height = '100%';
    webview.style.display = 'flex';
    webview.style.flex = '1';

    if (state && state.globalPrivateModeActive) {
        webview.setAttribute('partition', 'MisePrivateProfile');
    } else {
        const currentWS = state?.sessionState?.current_workspace;
        webview.setAttribute('partition', getWorkspacePartition(currentWS));
    }

    if (window.miseAPI && typeof window.miseAPI.getWebviewPreloadPath === 'function') {
        const preloadPath = window.miseAPI.getWebviewPreloadPath();
        if (preloadPath) {
            webview.setAttribute('preload', preloadPath);
        }
    }

    if (window.miseAPI && typeof window.miseAPI.markNextWebviewEphemeral === 'function') {
        window.miseAPI.markNextWebviewEphemeral(targetUrl);
    }
    container.appendChild(webview);
    overlay.style.display = 'flex';

    const closeModal = () => {
        overlay.style.display = 'none';
        const modalWebview = container.querySelector('webview') || webview;
        if (modalWebview) {
            destroyGuestWebview(modalWebview);
        }
        container.innerHTML = '';
        window.removeEventListener('keydown', handleEsc);
    };

    const handleEsc = (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeModal();
        }
    };

    const closeBtn = document.getElementById('CloseShareModalBtn');
    if (closeBtn) {
        closeBtn.onclick = closeModal;
    }

    window.addEventListener('keydown', handleEsc);
}
