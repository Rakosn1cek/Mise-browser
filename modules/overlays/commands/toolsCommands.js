// modules/overlays/commands/toolsCommands.js
// Command Palette definitions for Tools & Notes and User Scripts & Styles

import { state } from '../../state.js';
import { toggleBookmarksOverlay, promptQuickmark, addCurrentPageToBookmarks } from '../bookmarks.js';

export const TOOLS_COMMANDS = [
    // Tools & Notes
    {
        id: 'toggle-notes',
        title: 'Toggle Notes & Reminders',
        desc: 'Open local-first Notes and Reminders manager (~/.config/mise-browser/notes/)',
        details: 'Opens an integrated local file manager for Markdown notes and scheduled reminders stored strictly on your device.',
        tip: 'Press Ctrl+N to browse notes, write Markdown, or schedule local reminders.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-note-sticky',
        actionId: 'toggle-notes',
        shortcut: 'Ctrl+N',
        keywords: ['notes', 'reminders', 'scratchpad', 'markdown', 'memo', 'write', 'schedule'],
        action: () => window.toggleNotesOverlay && window.toggleNotesOverlay()
    },
    {
        id: 'create-new-note',
        title: 'Create New Note',
        desc: 'Open an empty Markdown note in Notes and Reminders',
        details: 'Opens the integrated Markdown editor with a blank document and prompts for a file name on save.',
        tip: 'Ideal for starting a standalone .md note inside ~/.config/mise-browser/notes/.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-file-circle-plus',
        keywords: ['note', 'create', 'new', 'markdown', 'write'],
        action: () => window.openCreateNoteFromOutside && window.openCreateNoteFromOutside()
    },
    {
        id: 'create-new-reminder',
        title: 'Create New Reminder',
        desc: 'Schedule a local-first reminder with desktop notification',
        details: 'Opens the Create Reminder modal to set a reminder name, message, and local date and time.',
        tip: 'Reminders stay 100% local and fire native notifications plus Notifications Overlay entries.',
        category: 'Tools & Notes',
        icon: 'fa-regular fa-bell',
        keywords: ['reminder', 'create', 'new', 'schedule', 'notification', 'alarm'],
        action: () => window.openCreateReminderFromOutside && window.openCreateReminderFromOutside()
    },
    {
        id: 'save-selection-to-notes',
        title: 'Save Selected Text to New Note',
        desc: 'Open Notes and Reminders with selected page text in a new note',
        details: 'Captures highlighted text on the active tab and opens it inside a new Markdown note ready for editing and saving.',
        tip: 'Select any text and press Ctrl+Shift+C or right-click Save to Notes.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-highlighter',
        actionId: 'save-selection-to-notes',
        shortcut: 'Ctrl+Shift+C',
        keywords: ['save', 'selection', 'clipping', 'quote', 'note', 'highlight'],
        action: () => window.appendSelectionToNotes && window.appendSelectionToNotes()
    },
    {
        id: 'export-reader-to-notes',
        title: 'Export Article to Notes',
        desc: 'Save active Reader View article or page clipping as a new Markdown note in notes/',
        details: 'Distils the active article into clean Markdown and saves it as a standalone titled file inside your local notes/ directory with citation details.',
        tip: 'Press Ctrl+Shift+E while reading an article to save it as a separate note without leaving the page.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-file-export',
        actionId: 'export-reader-to-notes',
        shortcut: 'Ctrl+Shift+E',
        keywords: ['notes', 'export', 'reader', 'article', 'save', 'markdown', 'clipping'],
        action: () => window.exportActiveTabToNotes && window.exportActiveTabToNotes()
    },
    {
        id: 'export-reader-to-external',
        title: 'Export Article to External Note App',
        desc: 'Save active article as standalone Markdown file and open in your preferred notes tool',
        details: 'Exports the active article into ~/.config/mise-browser/clippings/ and launches your configured external note application (Obsidian, Logseq, Neovim, etc.).',
        tip: 'Configure your external note command in Preferences to open clippings directly in your favourite editor.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-arrow-up-right-from-square',
        actionId: 'export-reader-to-external',
        keywords: ['export', 'external', 'obsidian', 'logseq', 'nvim', 'notes', 'clipping'],
        action: () => window.exportActiveTabToExternal && window.exportActiveTabToExternal()
    },
    {
        id: 'open-notes-external',
        title: 'Open Quick Notes in External Application',
        desc: 'Open notes/Quick Notes.md in your preferred notes app or system editor',
        details: 'Launches your configured external note command or system default Markdown editor with notes/Quick Notes.md.',
        tip: 'Allows editing your notes in Obsidian, Neovim, VS Code, or your desktop Markdown editor.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-arrow-up-right-from-square',
        actionId: 'open-notes-external',
        keywords: ['notes', 'external', 'obsidian', 'open', 'editor', 'markdown'],
        action: () => window.openNotesInExternalApp && window.openNotesInExternalApp()
    },
    {
        id: 'toggle-bookmarks',
        title: 'Bookmarks & Quickmarks Manager',
        desc: 'Open bookmarks manager and single-key jump quickmarks',
        details: 'Displays your saved bookmarks ledger and configured quickmarks with real-time filtering, editing, and deletion controls.',
        tip: 'Press Ctrl+Shift+B to open, or use Ctrl+J followed by a single key to jump to marked sites.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-bookmark',
        actionId: 'toggle-bookmarks',
        shortcut: 'Ctrl+Shift+B',
        keywords: ['bookmarks', 'quickmarks', 'saved', 'favorites'],
        action: () => toggleBookmarksOverlay()
    },
    {
        id: 'add-bookmark',
        title: 'Bookmark Current Page',
        desc: 'Save active webpage title and URL into bookmarks collection',
        details: 'Captures the active tab title and canonical URL, storing it in ~/.config/mise-browser/bookmarks.json for instant recall.',
        tip: 'Press Ctrl+Shift+A to bookmark important reference pages with one keypress.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-star',
        actionId: 'add-bookmark',
        shortcut: 'Ctrl+Shift+A',
        keywords: ['bookmark', 'save', 'favorite', 'page', 'add'],
        action: () => addCurrentPageToBookmarks()
    },
    {
        id: 'set-quickmark',
        title: 'Set Quickmark',
        desc: 'Assign active webpage to a single alphanumeric shortcut key',
        details: 'Associates the active URL with a single keyboard character (e.g. g for GitHub), enabling instant one-key navigation.',
        tip: 'Press Ctrl+Shift+Q, then tap any letter or number key to create an instant jump target.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-bolt-lightning',
        actionId: 'set-quickmark',
        shortcut: 'Ctrl+Shift+Q',
        keywords: ['quickmark', 'shortcut', 'letter', 'mark', 'set'],
        action: () => promptQuickmark('set')
    },
    {
        id: 'jump-quickmark',
        title: 'Jump to Quickmark',
        desc: 'Navigate instantly to a designated quickmark key',
        details: 'Prompts for a quickmark identifier key and immediately routes the active webview to the associated URL.',
        tip: 'Press Ctrl+J followed by your assigned character to jump without searching.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-location-arrow',
        actionId: 'jump-quickmark',
        shortcut: 'Ctrl+J',
        keywords: ['quickmark', 'jump', 'go', 'navigate', 'key'],
        action: () => promptQuickmark('jump')
    },
    {
        id: 'toggle-downloads',
        title: 'Toggle Downloads Shelf',
        desc: 'Slide out bottom downloads drawer with speed and file links',
        details: 'Opens the download shelf showing real-time progress bars, transfer rates, destination paths, and file opening actions.',
        tip: 'Press Ctrl+Shift+D to track active downloads without switching workspaces.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-download',
        actionId: 'toggle-downloads',
        shortcut: 'Ctrl+Shift+D',
        keywords: ['downloads', 'files', 'shelf', 'drawer'],
        action: () => window.toggleDownloadShelf && window.toggleDownloadShelf()
    },
    {
        id: 'toggle-notifications',
        title: 'Toggle Notifications & Activity',
        desc: 'Open central activity feed for downloads, alerts, and system events',
        details: 'Displays the Notifications & Activity overlay with filterable feeds for downloads, system alerts, permissions, and web notifications.',
        tip: 'Press Ctrl+Shift+N to open notifications or navigate with arrow keys.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-bell',
        actionId: 'toggle-notifications',
        shortcut: 'Ctrl+Shift+N',
        keywords: ['notifications', 'activity', 'alerts', 'downloads', 'feed', 'events'],
        action: () => window.toggleNotificationsOverlay && window.toggleNotificationsOverlay()
    },
    {
        id: 'toggle-devtools',
        title: 'Toggle Active Webview DevTools',
        desc: 'Inspect webpage DOM elements, console logs, and network traffic',
        details: 'Opens Chrome Developer Tools docked or detached for the active webview guest frame to inspect elements and debug scripts.',
        tip: 'Press F12 or Ctrl+Shift+I to audit network payloads and debug user scripts.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-bug',
        actionId: 'toggle-devtools',
        shortcut: ['Ctrl+Shift+I', 'F12'],
        keywords: ['devtools', 'inspect', 'console', 'debug', 'elements'],
        action: () => window.toggleActiveDevTools && window.toggleActiveDevTools()
    },
    {
        id: 'toggle-global-media',
        title: 'Toggle Global Media Playback',
        desc: 'Play or pause audio and video streams across all workspaces',
        details: 'Broadcasts a play/pause toggle signal to media elements across all active webviews, allowing background audio control.',
        tip: 'Press F10 to pause music or podcasts whilst focusing elsewhere.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-play',
        actionId: 'toggle-global-media',
        shortcut: 'F10',
        keywords: ['media', 'play', 'pause', 'music', 'video', 'stream'],
        action: () => window.toggleGlobalMediaPlayback && window.toggleGlobalMediaPlayback()
    },
    {
        id: 'play-in-mpv',
        title: 'Play Video in mpv (Low-Resource Offload)',
        desc: 'Offload video stream to native mpv and yt-dlp player',
        details: 'Launches the active video or YouTube stream in an external mpv window with native hardware acceleration, saving CPU cycles and RAM.',
        tip: 'Press Ctrl+Shift+Y or click MPV in the status bar to offload playback.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-tv',
        actionId: 'play-in-mpv',
        shortcut: 'Ctrl+Shift+Y',
        keywords: ['mpv', 'ytdlp', 'youtube', 'video', 'offload', 'hardware', 'stream', 'media', 'player'],
        action: () => typeof window.triggerMediaOffloadForActiveTab === 'function' && window.triggerMediaOffloadForActiveTab()
    },
    {
        id: 'send-to-mobile',
        title: 'Send to Mobile (Zero-Cloud QR Code)',
        desc: 'Generate a local SVG QR code for the active URL to scan with your phone camera',
        details: 'Renders an instant, high-contrast SVG QR code locally in the browser without any cloud relay or external network request.',
        tip: 'Press Ctrl+Shift+M or click the QR badge in the status bar to transfer pages to your phone.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-qrcode',
        actionId: 'send-to-mobile',
        shortcut: 'Ctrl+Shift+M',
        keywords: ['qr', 'mobile', 'phone', 'send', 'share', 'transfer', 'scan', 'camera'],
        action: () => typeof window.toggleQrModal === 'function' && window.toggleQrModal()
    },
    {
        id: 'inspect-site-certificate',
        title: 'Verify Site Certificate / Inspect TLS',
        desc: 'Inspect the active page TLS certificate, issuer chain, validity, and fingerprint',
        details: 'Displays the Chromium-observed X.509 certificate details, Subject Alternative Names, cryptographic algorithm, and certificate chain, with an option to run a live TLS verification handshake.',
        tip: 'Press Ctrl+Shift+K or click the security badge in the status bar to inspect the site certificate.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-certificate',
        actionId: 'inspect-site-certificate',
        shortcut: 'Ctrl+Shift+K',
        keywords: ['certificate', 'tls', 'ssl', 'https', 'verify', 'issuer', 'fingerprint', 'x509', 'security'],
        action: () => typeof window.toggleCertificateModal === 'function' && window.toggleCertificateModal()
    },
    {
        id: 'toggle-tab-audio-mute',
        title: 'Toggle Tab Audio Mute',
        desc: 'Mute or unmute audio output for the active tab',
        details: 'Toggles audio mute state for the active tab without pausing video or audio playback.',
        tip: 'Press Ctrl+M or m in NORMAL mode to toggle tab audio mute instantly.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-volume-xmark',
        actionId: 'toggle-tab-audio-mute',
        shortcut: 'Ctrl+M',
        keywords: ['mute', 'audio', 'sound', 'volume', 'silence', 'unmute', 'speaker'],
        action: () => window.toggleActiveTabAudioMute && window.toggleActiveTabAudioMute()
    },
    {
        id: 'toggle-global-audio-mute',
        title: 'Toggle Global Audio Mute',
        desc: 'Mute or unmute audio output across all tabs and workspaces',
        details: 'Silences all web audio and media output across all open tabs simultaneously.',
        tip: 'Press M in NORMAL mode to toggle global audio mute.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-volume-xmark',
        actionId: 'toggle-global-audio-mute',
        keywords: ['mute', 'audio', 'sound', 'volume', 'silence', 'global', 'all', 'panictab'],
        action: () => window.toggleGlobalAudioMute && window.toggleGlobalAudioMute()
    },
    {
        id: 'toggle-dark-reader',
        title: 'Toggle Dark Reader on Active Tab',
        desc: 'Invert web page colours into high-contrast dark theme preserving media',
        details: 'Applies zero-dependency GPU-accelerated dark styling to the active tab and split panes.',
        tip: 'Press Ctrl+D or d in NORMAL mode to toggle Dark Reader instantly.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-circle-half-stroke',
        actionId: 'toggle-dark-reader',
        keywords: ['dark', 'reader', 'mode', 'invert', 'contrast', 'night'],
        action: () => window.toggleDarkReaderOnActiveTab && window.toggleDarkReaderOnActiveTab()
    },
    {
        id: 'toggle-tui-mode',
        title: 'Toggle TUI Mode on Active Tab',
        desc: 'Strip animations and heavy chrome into a clean terminal-style view',
        details: 'Applies Tier 1 monospace styling with autoplay disabled whilst preserving images and video thumbnails, plus Tier 2 recipes for Reddit, X, and WhatsApp.',
        tip: 'Press F8 or q in NORMAL mode to toggle TUI Mode instantly.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-terminal',
        actionId: 'toggle-tui-mode',
        keywords: ['tui', 'terminal', 'minimal', 'autoplay', 'reddit', 'whatsapp', 'twitter'],
        action: () => window.toggleTuiModeOnActiveTab && window.toggleTuiModeOnActiveTab()
    },
    {
        id: 'toggle-reader-view',
        title: 'Toggle Reader View on Active Tab',
        desc: 'Distil web article into clean, distraction-free reading layout',
        details: 'Extracts article text, byline, and media using in-engine Mozilla Readability with custom themes and typography.',
        tip: 'Press F9 or e in NORMAL mode to toggle Reader View instantly.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-book-open',
        actionId: 'toggle-reader-view',
        keywords: ['reader', 'view', 'read', 'article', 'distill', 'clean', 'typography', 'book'],
        action: () => window.toggleReaderViewOnActiveTab && window.toggleReaderViewOnActiveTab()
    },
    {
        id: 'open-security-console',
        title: 'Open Mise Sentinel Security Console',
        desc: 'Inspect scripts, remote URLs, AST reports, and Quarantine Vault',
        details: 'Opens the Mise Sentinel terminal-style Security Console for on-demand script analysis and report inspection.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-shield-halved',
        keywords: ['sentinel', 'security', 'antivirus', 'scan', 'ast', 'console'],
        isVisible: () => Boolean(state.sentinelEnabled),
        action: () => window.openSecurityConsole && window.openSecurityConsole({ tab: 'scanner' })
    },
    {
        id: 'open-quarantine-vault',
        title: 'Open Mise Sentinel Quarantine Vault',
        desc: 'Inspect, restore, or permanently delete quarantined downloads',
        details: 'Opens the Quarantine Vault tab inside the Mise Sentinel Security Console.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-vault',
        keywords: ['sentinel', 'quarantine', 'vault', 'restore', 'delete'],
        isVisible: () => Boolean(state.sentinelEnabled),
        action: () => window.openQuarantineVault && window.openQuarantineVault()
    },
    {
        id: 'scan-clipboard-sentinel',
        title: 'Scan Clipboard with Mise Sentinel',
        desc: 'Run AST script analysis on current clipboard contents',
        details: 'Reads clipboard text and opens the Mise Sentinel Security Console with the AST and deobfuscation report.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-clipboard-check',
        keywords: ['sentinel', 'clipboard', 'pastejacking', 'scan'],
        isVisible: () => Boolean(state.sentinelEnabled),
        action: async () => {
            if (navigator.clipboard && typeof navigator.clipboard.readText === 'function' && window.openSecurityConsole) {
                const text = await navigator.clipboard.readText().catch(() => '');
                window.openSecurityConsole({ text });
            }
        }
    },
    {
        id: 'cycle-workspace-sentinel-posture',
        title: 'Cycle Active Workspace Sentinel Posture',
        desc: 'Switch active workspace between Standard, Hardened, Research, and Engineering postures',
        details: 'Cycles the Mise Sentinel security posture bound to the current container workspace.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-shield-halved',
        keywords: ['sentinel', 'posture', 'workspace', 'hardened', 'security', 'triage', 'engineering'],
        isVisible: () => Boolean(state.sentinelEnabled),
        action: () => window.cycleActiveWorkspaceSentinelPosture && window.cycleActiveWorkspaceSentinelPosture()
    },
    {
        id: 'configure-sentinel-protection-tier',
        title: 'Configure Mise Sentinel Protection Level',
        desc: 'Choose Minimal / Off, Balanced Guard, or Full Sentinel protection',
        details: 'Opens the 3-tier Mise Sentinel protection selector to enable, tune, or disable Sentinel.',
        category: 'Tools & Notes',
        icon: 'fa-solid fa-shield-halved',
        keywords: ['sentinel', 'onboarding', 'protection', 'minimal', 'balanced', 'full', 'enable', 'disable'],
        action: () => window.openSentinelOnboarding && window.openSentinelOnboarding()
    },

    // User Scripts & Styles
    {
        id: 'open-user-content-manager',
        title: 'Manage User Scripts and Styles',
        desc: 'Inspect, toggle, edit, and delete installed .user.js scripts and .user.css styles',
        details: 'Opens the User Scripts and Styles Manager overlay showing active injections on the current tab, Sentinel audit results, and quick enable/disable toggles.',
        tip: 'Click the code badge in the status bar to jump directly to active scripts and styles.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-code',
        keywords: ['userscript', 'userstyle', 'manager', 'scripts', 'styles', 'toggle', 'violentmonkey', 'stylus'],
        action: () => window.openUserContentManager && window.openUserContentManager()
    },
    {
        id: 'open-scripts-dir',
        title: 'Open User Scripts Directory',
        desc: 'Browse local ~/.config/mise-browser/scripts in file manager',
        details: 'Launches your system file manager in the local user scripts directory where Tampermonkey-compatible scripts reside.',
        tip: 'Drop .user.js files here to automate page behaviours and customise web applications.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-file-code',
        keywords: ['scripts', 'userscript', 'tampermonkey', 'js', 'javascript', 'folder', 'directory'],
        action: () => window.miseAPI && window.miseAPI.openUserScriptsDir && window.miseAPI.openUserScriptsDir()
    },
    {
        id: 'open-styles-dir',
        title: 'Open User Styles Directory',
        desc: 'Browse local ~/.config/mise-browser/styles in file manager',
        details: 'Opens the user styles directory in your file manager for injecting custom CSS stylesheets into matched domains.',
        tip: 'Drop .user.css files here to create dark themes or tweak styling for any website.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-paintbrush',
        keywords: ['styles', 'userstyle', 'stylish', 'css', 'folder', 'directory', 'theme'],
        action: () => window.miseAPI && window.miseAPI.openUserStylesDir && window.miseAPI.openUserStylesDir()
    },
    {
        id: 'open-script-storage-dir',
        title: 'Open User Script Storage Directory',
        desc: 'Browse local ~/.config/mise-browser/script-storage in file manager',
        details: 'Opens the directory containing persistent JSON key-value stores used by GM_setValue and GM_getValue in user scripts.',
        tip: 'Each script stores its isolated state as an individual JSON file here.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-database',
        keywords: ['storage', 'gm', 'userscript', 'values', 'database', 'json', 'folder', 'directory'],
        action: () => window.miseAPI && window.miseAPI.openUserScriptStorageDir && window.miseAPI.openUserScriptStorageDir()
    },
    {
        id: 'reload-user-content',
        title: 'Reload User Scripts and Styles',
        desc: 'Hot-reload all custom user scripts and stylesheet injections',
        details: 'Clears the in-memory script cache and re-scans the user directory, hot-reloading scripts and styles across active webviews.',
        tip: 'Run this command immediately after saving CSS or JS changes to preview them live.',
        category: 'User Scripts & Styles',
        icon: 'fa-solid fa-rotate',
        keywords: ['reload', 'refresh', 'inject', 'userscripts', 'userstyles'],
        action: () => window.miseAPI && window.miseAPI.reloadUserContent && window.miseAPI.reloadUserContent()
    }
];
