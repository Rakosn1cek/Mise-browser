import { state } from './state.js';
import { escapeHtml, focusActiveWebview, getActiveWebview, isPdfUrl, getPdfViewerUrl, showNotificationToast, isTerminalCommand, prepareTerminalCommand, isNewTabUrl, getCustomTabTitle, buildTabTooltip } from './utils.js';
import { renderWorkspaceUI, switchTabFocus, spawnTabWithUrl, spawnNewBlankTab, handleTabRemoval, wakeTab } from './webview.js';
import { formatSearchUrl, resolveSearchAliasUrl, getEffectiveSearchAliases } from './overlays/searchEngine.js';
import { evaluateMathExpression } from './calculator.js';
import { setTargetUrl, updateStatusBarFromActiveView, isStatusBarVisible } from './statusBar.js';

const checkIsNewTabUrl = (url) => (
    typeof isNewTabUrl === 'function'
        ? isNewTabUrl(url)
        : (!url || url === 'about:blank' || ((url.startsWith('file:') || url.startsWith('/')) && url.includes('newtab.html')))
);

export const ADDRESS_BAR_POSITIONS = ['bottom', 'top', 'sidebar'];

const ADDRESS_BAR_POSITION_LABELS = {
    bottom: 'Bottom (Status Bar)',
    top: 'Top',
    sidebar: 'Sidebar'
};

export function normalizeAddressBarPosition(pos) {
    return ADDRESS_BAR_POSITIONS.includes(pos) ? pos : 'bottom';
}

export function getAddressBarPosition() {
    return normalizeAddressBarPosition(state.addressBarPosition);
}

function restoreTemporarySidebarExpansion(sidebar) {
    if (sidebar && sidebar.dataset && sidebar.dataset.temporarilyExpandedForAddress === 'true') {
        sidebar.classList?.remove('expanded');
        delete sidebar.dataset.temporarilyExpandedForAddress;
    }
}

export function applyAddressBarPosition(position) {
    const pos = normalizeAddressBarPosition(position);
    state.addressBarPosition = pos;

    if (typeof document === 'undefined') return pos;

    const container = document.getElementById('AddressBarContainer');
    for (const candidate of ADDRESS_BAR_POSITIONS) {
        const cls = `address-bar-pos-${candidate}`;
        const active = candidate === pos;
        document.body?.classList?.toggle(cls, active);
        container?.classList?.toggle(cls, active);
    }

    const topSlot = document.getElementById('TopAddressBar');
    const sidebarSlot = document.getElementById('SidebarAddressBarSlot');
    const statusCenter = typeof document.querySelector === 'function'
        ? document.querySelector('#StatusBar .status-bar-center')
        : null;
    const statusBarVisible = typeof isStatusBarVisible === 'function' ? isStatusBarVisible() : true;

    if (topSlot?.style) topSlot.style.display = (pos === 'top' && statusBarVisible) ? 'flex' : 'none';
    if (sidebarSlot?.style) sidebarSlot.style.display = pos === 'sidebar' ? 'flex' : 'none';

    const targetMount = pos === 'top' ? topSlot : (pos === 'sidebar' ? sidebarSlot : statusCenter);
    if (container && targetMount && container.parentNode !== targetMount && typeof targetMount.appendChild === 'function') {
        targetMount.appendChild(container);
    }

    if (pos !== 'top' && topSlot?.dataset?.temporarilyRevealed === 'true') {
        delete topSlot.dataset.temporarilyRevealed;
    }
    if (pos !== 'sidebar') {
        restoreTemporarySidebarExpansion(document.getElementById('Sidebar'));
    }
    if (pos !== 'bottom') {
        const statusBar = document.getElementById('StatusBar');
        if (statusBar && statusBar.dataset && statusBar.dataset.temporarilyRevealed === 'true') {
            if (statusBar.style) statusBar.style.display = 'none';
            delete statusBar.dataset.temporarilyRevealed;
        }
    }

    const prefSelect = document.getElementById('setting-address-bar-position');
    if (prefSelect) prefSelect.value = pos;

    return pos;
}

export async function setAddressBarPosition(position, { persist = true, notify = false } = {}) {
    const pos = applyAddressBarPosition(position);
    if (persist && typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        try {
            await window.miseAPI.updateBrowserSettings({ address_bar_position: pos });
        } catch (_) {}
    }
    if (notify) {
        const label = ADDRESS_BAR_POSITION_LABELS[pos] || pos;
        if (typeof showNotificationToast === 'function') {
            showNotificationToast(`Address bar placement: ${label}`, 'fa-location-crosshairs');
        }
        if (typeof setTargetUrl === 'function') {
            setTargetUrl(`Address bar: ${label}`, 2500);
        }
    }
    return pos;
}

export async function cycleAddressBarPosition() {
    const current = getAddressBarPosition();
    const nextIdx = (ADDRESS_BAR_POSITIONS.indexOf(current) + 1) % ADDRESS_BAR_POSITIONS.length;
    return setAddressBarPosition(ADDRESS_BAR_POSITIONS[nextIdx], { persist: true, notify: true });
}

export const POPULAR_BANGS = {
    '!w': 'Wikipedia',
    '!g': 'Google',
    '!gh': 'GitHub',
    '!yt': 'YouTube',
    '!a': 'ArchWiki',
    '!aw': 'ArchWiki',
    '!aur': 'Arch User Repository',
    '!r': 'Reddit',
    '!so': 'Stack Overflow',
    '!ddg': 'DuckDuckGo',
    '!d': 'DuckDuckGo',
    '!b': 'Brave Search',
    '!k': 'Kagi',
    '!sp': 'Startpage',
    '!m': 'MDN Web Docs',
    '!mdn': 'MDN Web Docs',
    '!wikt': 'Wiktionary',
    '!osm': 'OpenStreetMap',
    '!npm': 'npm Registry',
    '!p': 'Python Docs',
    '!py': 'Python Docs',
    '!rust': 'Rust Docs',
    '!cpp': 'C++ Reference',
    '!imdb': 'IMDb',
    '!tr': 'Google Translate',
    '!eb': 'eBay',
    '!am': 'Amazon',
    '!maps': 'Google Maps',
    '!tw': 'Twitter / X',
    '!x': 'Twitter / X',
    '!v': 'Vimeo',
    '!arch': 'Arch Linux Packages'
};

export function extractDdgBang(query) {
    if (!query || typeof query !== 'string') return null;
    const trimmed = query.trim();
    const match = trimmed.match(/(?:^|\s)!([a-zA-Z0-9]+)(?:\s|$)/);
    if (match) {
        const bang = '!' + match[1].toLowerCase();
        const cleanQuery = trimmed.replace(new RegExp('(?:^|\\s)!' + match[1] + '(?:\\s|$)', 'i'), ' ').trim();
        return {
            bang,
            cleanQuery,
            fullQuery: trimmed
        };
    }
    return null;
}

export function dismissAddressBar(addressBar) {
    if (!addressBar) addressBar = document.getElementById('WideAddressBar');
    if (addressBar) {
        if (typeof addressBar.blur === 'function') addressBar.blur();
        if (addressBar.style && addressBar.style.display === 'block') {
            addressBar.style.display = 'none';
        }
    }
    hideSuggestions();
    const statusBar = document.getElementById('StatusBar');
    if (statusBar && statusBar.dataset && statusBar.dataset.temporarilyRevealed === 'true') {
        statusBar.style.display = 'none';
        delete statusBar.dataset.temporarilyRevealed;
    }
    const topBar = document.getElementById('TopAddressBar');
    if (topBar && topBar.dataset && topBar.dataset.temporarilyRevealed === 'true') {
        topBar.style.display = 'none';
        delete topBar.dataset.temporarilyRevealed;
    }
    restoreTemporarySidebarExpansion(typeof document !== 'undefined' ? document.getElementById('Sidebar') : null);
}

function applyTargetUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return;

    if ((targetUrl.startsWith('file:') || targetUrl.startsWith('/')) && !isPdfUrl(targetUrl)) {
        let isAllowed = false;
        if (window.miseAPI && typeof window.miseAPI.isAllowedLocalDocumentUrl === 'function') {
            try {
                isAllowed = window.miseAPI.isAllowedLocalDocumentUrl(targetUrl);
            } catch (_) {}
        }
        if (!isAllowed) {
            if (typeof setTargetUrl === 'function') {
                setTargetUrl('Local file access restricted to PDF documents.', 4000);
            }
            const addressBar = document.getElementById('WideAddressBar');
            dismissAddressBar(addressBar);
            focusActiveWebview();
            return;
        }
    }

    const currentWS = state.sessionState.current_workspace;
    const activeListItem = document.querySelector('#TabList li.selected');
    if (!activeListItem) {
        if (typeof spawnTabWithUrl === 'function') {
            spawnTabWithUrl(targetUrl);
        }
        const addressBar = document.getElementById('WideAddressBar');
        dismissAddressBar(addressBar);
        focusActiveWebview();
        return;
    }

    const currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);

    state.sessionState.workspaces[currentWS][currentIdx] = targetUrl;
    window.miseAPI.saveSession(state.sessionState);

    const customTitle = typeof getCustomTabTitle === 'function' ? getCustomTabTitle(currentWS, currentIdx) : null;
    const hasRenameInput = typeof activeListItem.querySelector === 'function' && Boolean(activeListItem.querySelector('.tab-rename-input'));
    const titleSpan = typeof activeListItem.querySelector === 'function' ? activeListItem.querySelector('.tab-title') : null;
    if (titleSpan && !customTitle && !hasRenameInput) {
        try {
            const parsed = new URL(targetUrl);
            titleSpan.textContent = parsed.hostname || targetUrl;
        } catch (e) {
            titleSpan.textContent = targetUrl;
        }
    }
    activeListItem.title = (customTitle && typeof buildTabTooltip === 'function')
        ? buildTabTooltip(customTitle, '', targetUrl, checkIsNewTabUrl(targetUrl))
        : `Loading...\n${targetUrl}`;

    const effectiveLoadUrl = isPdfUrl(targetUrl) ? getPdfViewerUrl(targetUrl) : targetUrl;

    if (state.activeViewsCache[currentWS] && state.activeViewsCache[currentWS][currentIdx]) {
        const wv = state.activeViewsCache[currentWS][currentIdx];
        if (typeof wv.loadURL === 'function') {
            wv.loadURL(effectiveLoadUrl).catch(() => {});
        } else if (typeof wv.setAttribute === 'function') {
            wv.setAttribute('src', effectiveLoadUrl);
        }
    } else {
        wakeTab(currentWS, currentIdx);
    }

    const addressBar = document.getElementById('WideAddressBar');
    dismissAddressBar(addressBar);
    focusActiveWebview();
}

export function displayAddressOverlay() {
    const addressBar = document.getElementById('WideAddressBar');
    if (!addressBar) return;

    const pos = getAddressBarPosition();
    const statusBar = document.getElementById('StatusBar');
    const topBar = document.getElementById('TopAddressBar');
    if (pos === 'bottom' && statusBar && statusBar.style && statusBar.style.display === 'none') {
        statusBar.style.display = 'flex';
        if (statusBar.dataset) {
            statusBar.dataset.temporarilyRevealed = 'true';
        }
    } else if (pos === 'top' && topBar && topBar.style && topBar.style.display === 'none') {
        topBar.style.display = 'flex';
        if (topBar.dataset) {
            topBar.dataset.temporarilyRevealed = 'true';
        }
    }

    if (document.activeElement === addressBar || addressBar.style.display === 'block') {
        dismissAddressBar(addressBar);
        focusActiveWebview();
    } else {
        if (pos === 'sidebar' && document.body?.classList?.contains('sidebar-auto-collapse')) {
            const sidebar = document.getElementById('Sidebar');
            if (sidebar && sidebar.classList && !sidebar.classList.contains('expanded')) {
                sidebar.classList.add('expanded');
                if (sidebar.dataset) {
                    sidebar.dataset.temporarilyExpandedForAddress = 'true';
                }
            }
        }
        const currentWS = state.sessionState.current_workspace;
        const activeListItem = document.querySelector('#TabList li.selected');
        if (activeListItem) {
            const currentIdx = Array.from(document.querySelectorAll('#TabList li')).indexOf(activeListItem);
            if (state.sessionState.workspaces[currentWS] && state.sessionState.workspaces[currentWS][currentIdx]) {
                const currentTabUrl = state.sessionState.workspaces[currentWS][currentIdx];
                addressBar.value = checkIsNewTabUrl(currentTabUrl) ? '' : currentTabUrl;
            }
        }
        
        requestAnimationFrame(() => {
            addressBar.focus();
            if (typeof addressBar.select === 'function') {
                addressBar.select();
            }
        });
    }
}

function executeAddressBarTerminalCommand(rawInput) {
    if (!rawInput) return;
    const prepared = typeof prepareTerminalCommand === 'function' ? prepareTerminalCommand(rawInput) : '';
    if (!prepared) return;

    if (typeof window !== 'undefined' && window.miseAPI && typeof window.miseAPI.executeTerminalCommand === 'function') {
        window.miseAPI.executeTerminalCommand(prepared);
    }

    if (typeof setTargetUrl === 'function') {
        setTargetUrl(`Terminal: Copied "${prepared}" to clipboard`, 4000);
    }

    if (typeof showNotificationToast === 'function') {
        showNotificationToast('Command copied to clipboard. Paste in terminal to run.', 'fa-terminal');
    }

    const addressBar = typeof document !== 'undefined' ? document.getElementById('WideAddressBar') : null;
    dismissAddressBar(addressBar);
    if (typeof focusActiveWebview === 'function') {
        focusActiveWebview();
    }
}

export async function handleNavigation(input) {
    if (!input) return;
    
    const trimmedInput = input.trim();

    if (trimmedInput.toLowerCase().startsWith('ws:') || trimmedInput.toLowerCase().startsWith('ws ')) {
        const targetWs = trimmedInput.replace(/^ws[:\s]+/i, '').trim();
        const availableWorkspaces = Object.keys(state.sessionState.workspaces);
        const matchedWs = availableWorkspaces.find(ws => ws.toLowerCase() === targetWs.toLowerCase());

        if (matchedWs) {
            state.sessionState.current_workspace = matchedWs;
            window.miseAPI.saveSession(state.sessionState);
            const lastActive = state.sessionState.active_tabs?.[matchedWs] ?? 0;
            renderWorkspaceUI(lastActive);
        } else {
            alert(`Workspace "${targetWs}" does not exist.`);
        }

        dismissAddressBar();
        return;
    }

    // Direct arithmetic evaluation
    const calcResult = evaluateMathExpression(trimmedInput);
    if (calcResult !== null) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(String(calcResult)).catch(() => {});
        }
        setTargetUrl(`Calculator: Copied ${calcResult} to clipboard`, 3500);
        const addressBar = document.getElementById('WideAddressBar');
        if (addressBar) {
            addressBar.value = String(calcResult);
        }
        dismissAddressBar(addressBar);
        focusActiveWebview();
        return;
    }

    // DuckDuckGo bang redirection
    const bangMatch = extractDdgBang(trimmedInput);
    if (bangMatch) {
        const targetUrl = `https://duckduckgo.com/?q=${encodeURIComponent(trimmedInput)}`;
        applyTargetUrl(targetUrl);
        return;
    }

    // Terminal command execution
    if (typeof isTerminalCommand === 'function' && isTerminalCommand(trimmedInput)) {
        executeAddressBarTerminalCommand(trimmedInput);
        return;
    }

    const parts = trimmedInput.split(' ');
    const aliasCandidate = parts[0].toLowerCase();
    const aliasQuery = parts.slice(1).join(' ').trim();

    let targetUrl = null;
    if (aliasQuery) {
        targetUrl = resolveSearchAliasUrl(aliasCandidate, aliasQuery, state.customSearchAliases);
    }

    if (!targetUrl) {
        if (trimmedInput.startsWith('/') || trimmedInput.startsWith('file://')) {
            const candidateUrl = trimmedInput.startsWith('/') ? 'file://' + trimmedInput : trimmedInput;
            let allowLocalDocs = false;
            if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                try {
                    const cfg = await window.miseAPI.getBrowserSettings();
                    allowLocalDocs = !!(cfg && cfg.allow_local_documents);
                } catch (e) {}
            }
            if (isPdfUrl(candidateUrl)) {
                targetUrl = candidateUrl;
            } else if (allowLocalDocs) {
                const validation = (window.miseAPI && typeof window.miseAPI.validateLocalDocumentPath === 'function')
                    ? window.miseAPI.validateLocalDocumentPath(candidateUrl)
                    : { allowed: false, reason: 'api_unavailable' };
                if (validation && validation.allowed) {
                    targetUrl = candidateUrl;
                } else {
                    if (typeof setTargetUrl === 'function') {
                        setTargetUrl('Local document rejected: invalid type or sensitive path.', 4000);
                    }
                    if (typeof showNotificationToast === 'function') {
                        showNotificationToast('Local document rejected: invalid type or sensitive path.', 'fa-triangle-exclamation');
                    }
                    const addressBar = document.getElementById('WideAddressBar');
                    dismissAddressBar(addressBar);
                    focusActiveWebview();
                    return;
                }
            } else {
                if (typeof setTargetUrl === 'function') {
                    setTargetUrl('Local file access restricted to PDF documents.', 4000);
                }
                if (typeof showNotificationToast === 'function') {
                    showNotificationToast('Local document access disabled. Enable in Preferences.', 'fa-shield-halved');
                }
                const addressBar = document.getElementById('WideAddressBar');
                dismissAddressBar(addressBar);
                focusActiveWebview();
                return;
            }
        } else if (!trimmedInput.startsWith('http://') && !trimmedInput.startsWith('https://')) {
            if (trimmedInput.includes('.') && !trimmedInput.includes(' ')) {
                targetUrl = `https://${trimmedInput}`;
            } else {
                let searchTemplate = 'https://duckduckgo.com/?q=%s';
                if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
                    try {
                        const cfg = await window.miseAPI.getBrowserSettings();
                        if (cfg && cfg.search_engine) {
                            searchTemplate = cfg.search_engine;
                        }
                    } catch (e) {}
                }
                targetUrl = formatSearchUrl(trimmedInput, searchTemplate);
            }
        } else {
            targetUrl = trimmedInput;
        }
    }

    applyTargetUrl(targetUrl);
}

let autocompleteTimer = null;
let autocompleteRequestId = 0;

export function setupAddressBarAutocomplete() {
    const addressBar = document.getElementById('WideAddressBar');
    if (!addressBar) return;
    const suggestionsList = document.getElementById('AddressSuggestions');

    const runAutocomplete = async (query, reqId) => {
        if (!suggestionsList || reqId !== autocompleteRequestId) return;

        if (query.toLowerCase().startsWith('ws ')) {
            const wsQuery = query.slice(3).toLowerCase();
            const matchingWorkspaces = Object.keys(state.sessionState.workspaces)
                .filter(ws => ws.toLowerCase().includes(wsQuery))
                .map(ws => ({ title: `Switch to Workspace: ${ws}`, value: `ws:${ws}`, type: 'Workspace' }));

            renderSuggestions(matchingWorkspaces);
            return;
        }

        const matches = [];

        // 1. Calculator evaluation
        const calcVal = evaluateMathExpression(query);
        if (calcVal !== null) {
            matches.push({
                title: `= ${calcVal}`,
                value: String(calcVal),
                type: 'Calculator',
                isCalc: true,
                expr: query
            });
            matches.push({
                title: `Search web for "${query}"`,
                value: query,
                type: 'Search',
                forceSearch: true
            });
        }

        // 2. DuckDuckGo Bang detection
        const bangInfo = extractDdgBang(query);
        if (bangInfo) {
            const bangDesc = POPULAR_BANGS[bangInfo.bang];
            let bangTitle = '';
            if (bangDesc) {
                bangTitle = bangInfo.cleanQuery 
                    ? `${bangDesc}: ${bangInfo.cleanQuery} (${bangInfo.bang})`
                    : `${bangDesc} (${bangInfo.bang})`;
            } else {
                bangTitle = `DuckDuckGo Bang: ${query}`;
            }

            matches.push({
                title: bangTitle,
                value: `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
                type: 'Bang',
                isBang: true
            });
        }

        // 3. Search Alias detection (built-in + custom)
        const queryParts = query.split(' ');
        const rawAliasCandidate = queryParts[0].toLowerCase();
        const aliasCandidate = rawAliasCandidate.replace(/^@/, '');
        const aliasSearch = queryParts.slice(1).join(' ').trim();
        const effectiveAliases = getEffectiveSearchAliases(state.customSearchAliases);
        const aliasEntry = effectiveAliases[aliasCandidate];

        if (aliasEntry) {
            const aliasTitle = aliasSearch
                ? `Search ${aliasEntry.name}: "${aliasSearch}" (${aliasCandidate})`
                : `Search ${aliasEntry.name} (${aliasCandidate})`;
            const resolvedUrl = aliasSearch
                ? resolveSearchAliasUrl(aliasCandidate, aliasSearch, state.customSearchAliases)
                : (aliasEntry.url.includes('%s') ? aliasEntry.url.replace('%s', '') : aliasEntry.url);

            matches.push({
                title: aliasTitle,
                value: resolvedUrl || query,
                type: 'Search',
                isAlias: true
            });
        }

        Object.keys(state.sessionState.workspaces).forEach(wsName => {
            state.sessionState.workspaces[wsName].forEach((url, idx) => {
                const title = (state.activeTitlesCache[wsName] && state.activeTitlesCache[wsName][idx]) || url;
                if (title.toLowerCase().includes(query.toLowerCase()) || url.toLowerCase().includes(query.toLowerCase())) {
                    matches.push({ title: `${title} (${wsName})`, value: url, type: 'Tab' });
                }
            });
        });

        if (window.miseAPI && typeof window.miseAPI.searchHistory === 'function') {
            try {
                const historyMatches = await window.miseAPI.searchHistory(query);
                if (reqId !== autocompleteRequestId) return;
                historyMatches.slice(0, 5).forEach(item => {
                    matches.push({ title: item.title, value: item.url, type: 'History' });
                });
            } catch (err) {}
        }
        if (reqId !== autocompleteRequestId) return;

        state.bookmarks.forEach(bm => {
            if (bm.title.toLowerCase().includes(query.toLowerCase()) || bm.url.toLowerCase().includes(query.toLowerCase())) {
                matches.push({ title: bm.title, value: bm.url, type: 'Bookmark' });
            }
        });

        // 4. Terminal command suggestion
        const cleanTermCmd = query.replace(/^[$>]\s*/, '').replace(/^:(sh|term|terminal)\s+/i, '').replace(/^(term|terminal)\s+/i, '').trim();
        if (cleanTermCmd && !query.toLowerCase().startsWith('http://') && !query.toLowerCase().startsWith('https://')) {
            const isExplicit = typeof isTerminalCommand === 'function' && isTerminalCommand(query);
            const termItem = {
                title: `Run in terminal: "${cleanTermCmd}"`,
                value: query,
                type: 'Terminal',
                isTerminal: true,
                command: cleanTermCmd
            };
            if (isExplicit) {
                matches.unshift(termItem);
            } else {
                matches.push(termItem);
            }
        }

        renderSuggestions(matches);
    };

    addressBar.addEventListener('input', (e) => {
        if (!suggestionsList) return;
        const query = e.target.value.trim();
        if (!query) {
            hideSuggestions();
            return;
        }
        const reqId = ++autocompleteRequestId;
        if (autocompleteTimer !== null) {
            clearTimeout(autocompleteTimer);
        }
        autocompleteTimer = setTimeout(() => {
            autocompleteTimer = null;
            runAutocomplete(query, reqId);
        }, 120);
    });

    addressBar.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (state.addressSelectionIdx >= 0 && state.addressSuggestions[state.addressSelectionIdx]) {
                await selectSuggestion(state.addressSuggestions[state.addressSelectionIdx]);
            } else if (addressBar.value.trim()) {
                await handleNavigation(addressBar.value.trim());
            } else {
                dismissAddressBar(addressBar);
                if (typeof updateStatusBarFromActiveView === 'function') {
                    updateStatusBarFromActiveView();
                }
                if (typeof focusActiveWebview === 'function') {
                    focusActiveWebview();
                }
            }
            return;
        }

        if (e.key === 'Escape') {
            e.preventDefault();
            dismissAddressBar(addressBar);
            if (typeof updateStatusBarFromActiveView === 'function') {
                updateStatusBarFromActiveView();
            }
            if (typeof focusActiveWebview === 'function') {
                focusActiveWebview();
            }
            return;
        }

        if (!suggestionsList || suggestionsList.style.display === 'none') return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (state.addressSuggestions.length > 0) {
                state.addressSelectionIdx = (state.addressSelectionIdx + 1) % state.addressSuggestions.length;
                updateSuggestionHighlight();
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (state.addressSuggestions.length > 0) {
                state.addressSelectionIdx = (state.addressSelectionIdx - 1 + state.addressSuggestions.length) % state.addressSuggestions.length;
                updateSuggestionHighlight();
            }
        } else if (e.key === 'Tab') {
            e.preventDefault();
            const idx = state.addressSelectionIdx >= 0 ? state.addressSelectionIdx : 0;
            if (state.addressSuggestions[idx]) {
                state.addressSelectionIdx = idx;
                updateSuggestionHighlight();
            }
        }
    });

    addressBar.addEventListener('focus', () => {
        requestAnimationFrame(() => {
            if (typeof addressBar.select === 'function') {
                addressBar.select();
            }
        });
    });

    addressBar.addEventListener('blur', () => {
        setTimeout(() => {
            hideSuggestions();
            const statusBar = document.getElementById('StatusBar');
            if (statusBar && statusBar.dataset && statusBar.dataset.temporarilyRevealed === 'true') {
                statusBar.style.display = 'none';
                delete statusBar.dataset.temporarilyRevealed;
            }
            const topBar = document.getElementById('TopAddressBar');
            if (topBar && topBar.dataset && topBar.dataset.temporarilyRevealed === 'true' && document.activeElement !== addressBar) {
                topBar.style.display = 'none';
                delete topBar.dataset.temporarilyRevealed;
            }
            const sidebar = document.getElementById('Sidebar');
            if (sidebar && sidebar.dataset && sidebar.dataset.temporarilyExpandedForAddress === 'true' && document.activeElement !== addressBar) {
                restoreTemporarySidebarExpansion(sidebar);
            }
            if (typeof updateStatusBarFromActiveView === 'function') {
                updateStatusBarFromActiveView();
            }
        }, 150);
    });

    addressBar.addEventListener('mouseup', (e) => {
        if (document.activeElement === addressBar && addressBar.selectionStart !== addressBar.selectionEnd) {
            e.preventDefault();
        }
    });
}

export function renderSuggestions(items) {
    const suggestionsList = document.getElementById('AddressSuggestions');
    suggestionsList.innerHTML = '';
    state.addressSuggestions = items;
    state.addressSelectionIdx = -1;

    if (items.length === 0) {
        hideSuggestions();
        return;
    }

    items.forEach((item) => {
        const li = document.createElement('li');
        li.className = 'suggestion-item';

        let typeClass = 'suggestion-type';
        if (item.type === 'Calculator') typeClass += ' calculator';
        else if (item.type === 'Bang') typeClass += ' bang';
        else if (item.type === 'Terminal') typeClass += ' terminal';

        const titleHtml = item.type === 'Calculator'
            ? `<strong>${escapeHtml(item.title)}</strong>`
            : escapeHtml(item.title);

        li.innerHTML = `<span>${titleHtml}</span><span class="${typeClass}">${escapeHtml(item.type)}</span>`;
        
        li.addEventListener('click', () => {
            selectSuggestion(item);
        });

        suggestionsList.appendChild(li);
    });

    suggestionsList.style.display = 'block';
}

export function updateSuggestionHighlight() {
    const items = document.querySelectorAll('#AddressSuggestions .suggestion-item');
    items.forEach((item, idx) => {
        if (idx === state.addressSelectionIdx) {
            item.classList.add('selected');
            item.scrollIntoView({ block: 'nearest' });
            if (state.addressSuggestions[idx]) {
                document.getElementById('WideAddressBar').value = state.addressSuggestions[idx].value;
            }
        } else {
            item.classList.remove('selected');
        }
    });
}

export async function selectSuggestion(item) {
    if (!item) return;

    if (item.value.startsWith('ws:')) {
        const targetWs = item.value.split('ws:')[1];
        state.sessionState.current_workspace = targetWs;
        window.miseAPI.saveSession(state.sessionState);
        const lastActive = state.sessionState.active_tabs?.[targetWs] ?? 0;
        renderWorkspaceUI(lastActive);
        const addressBar = document.getElementById('WideAddressBar');
        dismissAddressBar(addressBar);
        focusActiveWebview();
        return;
    }

    if (item.isCalc || item.type === 'Calculator') {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(String(item.value)).catch(() => {});
        }
        setTargetUrl(`Calculator: Copied ${item.value} to clipboard`, 3500);
        const addressBar = document.getElementById('WideAddressBar');
        if (addressBar) {
            addressBar.value = String(item.value);
        }
        dismissAddressBar(addressBar);
        focusActiveWebview();
        return;
    }

    if (item.isTerminal || item.type === 'Terminal') {
        executeAddressBarTerminalCommand(item.command || item.value);
        return;
    }

    if (item.forceSearch) {
        let searchTemplate = 'https://duckduckgo.com/?q=%s';
        if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
            try {
                const cfg = await window.miseAPI.getBrowserSettings();
                if (cfg && cfg.search_engine) {
                    searchTemplate = cfg.search_engine;
                }
            } catch (e) {}
        }
        const targetUrl = formatSearchUrl(item.value, searchTemplate);
        applyTargetUrl(targetUrl);
        return;
    }

    handleNavigation(item.value);
    hideSuggestions();
}

export function hideSuggestions() {
    if (autocompleteTimer !== null) {
        clearTimeout(autocompleteTimer);
        autocompleteTimer = null;
    }
    autocompleteRequestId += 1;
    const suggestionsList = document.getElementById('AddressSuggestions');
    if (suggestionsList) suggestionsList.style.display = 'none';
    state.addressSuggestions = [];
    state.addressSelectionIdx = -1;
}
